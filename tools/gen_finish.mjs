// Finish-line assets generator (point: end-of-race podium overlay). Generates a
// checkered flag and a trophy cup via ComfyUI (MiniMax H3 workflow, same family
// as gen_biomes.mjs) and saves them into assets/finish/. Dev-only. Usage:
//   node tools/gen_finish.mjs
import fs from "fs";
import path from "path";

const BASE = "http://192.168.0.90:8189";
const ROOT = "/home/tof/2dgame driving";
const OUT = path.join(ROOT, "assets", "finish");
fs.mkdirSync(OUT, { recursive: true });

const NEG = "text, words, letters, numbers, watermark, logo, cartoon, anime, low quality, blurry";

// Dark charcoal background (#0a0c10-ish) so the sprites blend into the game's
// dark overlay panels; amber rim light ties them to the HUD identity.
const ASSETS = {
  flag: "a dramatic black and white checkered racing flag waving on a pole, dynamic cloth motion folds, warm amber golden rim lighting from one side, deep charcoal near-black background, cinematic moody studio lighting, photorealistic, centered composition",
  trophy: "a gleaming gold trophy cup award with two handles on a dark pedestal, warm amber golden reflections, dramatic spotlight from above, deep charcoal near-black background, cinematic product photography, photorealistic, centered composition",
};

function makeWf(prompt, seed) {
  return {
    "3": { class_type: "UNETLoader", inputs: { unet_name: "minimax_h3_image_pruned_int8_convrot.safetensors", weight_dtype: "default" } },
    "4": { class_type: "CLIPLoader", inputs: { clip_name: "qwen3vl_32b_minimax_h3_int8_convrot.safetensors", type: "minimax" } },
    "5": { class_type: "VAELoader", inputs: { vae_name: "minimax_h3_image_vae_fp16.safetensors" } },
    "6": { class_type: "CLIPTextEncode", inputs: { text: prompt, clip: ["4", 0] } },
    "7": { class_type: "CLIPTextEncode", inputs: { text: NEG, clip: ["4", 0] } },
    "8": { class_type: "EmptyLatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } },
    "9": { class_type: "KSampler", inputs: { seed, steps: 24, cfg: 4.5, sampler_name: "euler", scheduler: "simple", denoise: 1, model: ["3", 0], positive: ["6", 0], negative: ["7", 0], latent_image: ["8", 0] } },
    "10": { class_type: "VAEDecode", inputs: { samples: ["9", 0], vae: ["5", 0] } },
    "11": { class_type: "SaveImage", inputs: { filename_prefix: "finish_x", images: ["10", 0] } },
  };
}

async function j(r) { if (!r.ok) throw new Error("HTTP " + r.status + " " + (await r.text()).slice(0, 200)); return r.json(); }

async function submit(prompt, seed) {
  const r = await fetch(BASE + "/prompt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: makeWf(prompt, seed), client_id: "finishgen" }) }).then(j);
  if (r.error) throw new Error("submit: " + JSON.stringify(r));
  return r.prompt_id;
}

async function pollDone(pid) {
  const h = await fetch(BASE + "/history/" + pid).then(j);
  const node = h[pid];
  if (node && node.outputs && node.outputs["11"] && node.outputs["11"].images && node.outputs["11"].images.length) return node.outputs["11"].images[0];
  return null;
}

async function download(pid, name) {
  const im = await pollDone(pid);
  if (!im) return null;
  const url = `${BASE}/view?filename=${encodeURIComponent(im.filename)}&subfolder=${encodeURIComponent(im.subfolder)}&type=${im.type}`;
  const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
  const p = path.join(OUT, `${name}.png`);
  fs.writeFileSync(p, buf);
  return p;
}

const names = Object.keys(ASSETS);
console.log("generating", names.length, "finish assets:", names.join(", "));
const pids = {};
for (const name of names) {
  try { pids[name] = await submit(ASSETS[name], 2000 + names.indexOf(name) * 7919); }
  catch (e) { console.log("SUBMIT FAIL", name, e.message); }
}
const t0 = Date.now();
for (const name of names) {
  const pid = pids[name];
  if (!pid) { console.log("SKIP", name); continue; }
  let done = null;
  for (let i = 0; i < 240 && !done; i++) { await new Promise((r) => setTimeout(r, 3000)); done = await pollDone(pid).catch(() => null); }
  if (done) { const p = await download(pid, name); console.log("OK", name, p ? "saved" : "download failed", Math.round((Date.now() - t0) / 1000) + "s"); }
  else console.log("TIMEOUT", name);
}
console.log("DONE", Math.round((Date.now() - t0) / 1000) + "s");