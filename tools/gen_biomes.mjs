// Biome sprite generator: builds a per-biome set of photorealistic top-down
// tiles + decor sprites via ComfyUI (same workflow family the car sprites use),
// and saves them into assets/biomes/. Dev-only. Usage:
//   node tools/gen_biomes.mjs            # all biome assets (tiles + decor)
//   node tools/gen_biomes.mjs tile       # grass/road tiles only
//   node tools/gen_biomes.mjs decor      # decor sprites only
//
// Tiles (grass, road) are seamless flat photorealistic textures saved directly.
// Decor sprites are photorealistic top-down objects on a solid green background;
// run `python3 tools/bake_decor.py assets/biomes/<name>.png` afterwards to
// chroma-key them into transparent-background sprites (like the car pipeline).
import fs from "fs";
import path from "path";

const BASE = "http://192.168.0.90:8189";
const ROOT = "/home/tof/2dgame driving";
const OUT = path.join(ROOT, "assets", "biomes");
fs.mkdirSync(OUT, { recursive: true });

const NEG = "side view, profile, perspective, tilted, text, watermark, logo, 3d render, cartoon, anime";

// Tiles: flat, seamless, uniform (no shadows) so the game can repeat them.
const TILES = {
  grass_forest:   "photorealistic top-down aerial view of a lush green forest valley meadow grass, fine blades and sparse dirt patches, warm sunlight, seamless tileable texture, perfectly flat, no shadows, no objects, uniform lighting",
  grass_desert:   "photorealistic top-down aerial view of a warm sandy desert dune texture, fine sand grains and subtle ripples, golden ochre tones, seamless tileable texture, perfectly flat, no shadows, no objects, uniform lighting",
  grass_city:     "photorealistic top-down aerial view of a worn city plaza pavement, grey concrete slabs with faint cracks and grime, seamless tileable texture, perfectly flat, no shadows, no objects, uniform lighting",
  grass_mountain: "photorealistic top-down aerial view of a dry alpine meadow grass, muted olive-green with tiny rocky speckles and faint gravel, seamless tileable texture, perfectly flat, no shadows, no objects, uniform lighting",
  grass_coast:    "photorealistic top-down aerial view of a light warm beach grass and sand texture, pale dunes with sparse green tufts, seamless tileable texture, perfectly flat, no shadows, no objects, uniform lighting",
  road_forest:    "photorealistic top-down aerial view of a country asphalt road, warm grey-brown compacted tarmac with pebbles and faint tire lines, seamless tileable road texture, perfectly flat, no objects, no grass, uniform lighting",
  road_desert:    "photorealistic top-down aerial view of a desert asphalt road, pale sandy tarmac with fine cracks and dry-dust tones, seamless tileable road texture, perfectly flat, no objects, no grass, uniform lighting",
  road_city:      "photorealistic top-down aerial view of an urban asphalt road, dark grey smooth asphalt with subtle tar seams, seamless tileable road texture, perfectly flat, no objects, no grass, uniform lighting",
  road_mountain:  "photorealistic top-down aerial view of a mountain gravel road, grey-brown crushed stone with faint wheel ruts, seamless tileable road texture, perfectly flat, no objects, no grass, uniform lighting",
  road_coast:     "photorealistic top-down aerial view of a coastal gravel road, pale warm sand-dust gravel with faint tire lines, seamless tileable road texture, perfectly flat, no objects, no water, uniform lighting",
};

// Decor: a single object, centered, on a solid bright-green background.
const DECOR = {
  bush_forest:     "photorealistic top-down aerial view of a dense leafy green bush cluster with visible foliage texture, centered on a uniform solid bright green background, no other objects, flat lighting, no shadows",
  log_forest:      "photorealistic top-down aerial view of a single fallen wooden tree trunk with rough bark and stubby root spikes, centered on a uniform solid bright green background, no other objects, flat lighting, no shadows",
  dune_desert:     "photorealistic top-down aerial view of a single smooth sand dune ridge curving gently, warm tan tones, centered on a uniform solid bright green background, no other objects, flat lighting, no cast shadows",
  cactus_desert:   "photorealistic top-down aerial view of a single cluster of tall green saguaro cacti, centered on a uniform solid bright green background, no other objects, flat lighting, no cast shadows",
  building_city:   "photorealistic top-down aerial view of a single apartment block rooftop with a window grid and a small AC unit, muted grey and warm tones, centered on a uniform solid bright green background, no other objects, flat lighting, no shadows",
  lamppost_city:   "photorealistic top-down aerial view of a single slim grey street lamp post seen from above, centered on a uniform solid bright green background, no other objects, flat lighting, no cast shadows",
  rock_mountain:   "photorealistic top-down aerial view of a single jagged grey boulder cluster with rocky facets, centered on a uniform solid bright green background, no other objects, flat lighting, no cast shadows",
  snowpeak_mountain: "photorealistic top-down aerial view of a single snow-capped mountain peak with rocky grey facets and a white snow summit, centered on a uniform solid bright green background, no other objects, flat lighting, no cast shadows",
  wave_coast:      "photorealistic top-down aerial view of a single crest wave band of white foam over turquoise shallow water, soft curved shoreline, centered on a uniform solid bright green background, no other objects, flat lighting, no cast shadows",
  palm_coast:      "photorealistic top-down aerial view of a single palm tree viewed from above, spreading fronds with a small trunk, centered on a uniform solid bright green background, no other objects, flat lighting, no cast shadows",
};

function makeWf(prompt, seed, w, h) {
  return {
    "3": { class_type: "UNETLoader", inputs: { unet_name: "minimax_h3_image_pruned_int8_convrot.safetensors", weight_dtype: "default" } },
    "4": { class_type: "CLIPLoader", inputs: { clip_name: "qwen3vl_32b_minimax_h3_int8_convrot.safetensors", type: "minimax" } },
    "5": { class_type: "VAELoader", inputs: { vae_name: "minimax_h3_image_vae_fp16.safetensors" } },
    "6": { class_type: "CLIPTextEncode", inputs: { text: prompt, clip: ["4", 0] } },
    "7": { class_type: "CLIPTextEncode", inputs: { text: NEG, clip: ["4", 0] } },
    "8": { class_type: "EmptyLatentImage", inputs: { width: w, height: h, batch_size: 1 } },
    "9": { class_type: "KSampler", inputs: { seed, steps: 22, cfg: 4, sampler_name: "euler", scheduler: "simple", denoise: 1, model: ["3", 0], positive: ["6", 0], negative: ["7", 0], latent_image: ["8", 0] } },
    "10": { class_type: "VAEDecode", inputs: { samples: ["9", 0], vae: ["5", 0] } },
    "11": { class_type: "SaveImage", inputs: { filename_prefix: "biome_x", images: ["10", 0] } },
  };
}

async function j(r) { if (!r.ok) throw new Error("HTTP " + r.status + " " + (await r.text()).slice(0, 200)); return r.json(); }

async function submit(prompt, seed, w, h) {
  const r = await fetch(BASE + "/prompt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: makeWf(prompt, seed, w, h), client_id: "biomegen" }) }).then(j);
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

const mode = process.argv[2] || "all";
const isDecor = mode === "decor";
const set = mode === "decor" ? DECOR : (mode === "tile" ? TILES : { ...TILES, ...DECOR });
const names = Object.keys(set);
console.log("generating", names.length, "biome assets:", names.join(", "));
const pids = {};
for (const name of names) {
  const [w, h] = name.startsWith("road_") || name.startsWith("grass_") ? [512, 512] : [1024, 1024];
  try { pids[name] = await submit(set[name], 1000 + names.indexOf(name) * 7919, w, h); }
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
