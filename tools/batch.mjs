// Batch car-sprite pipeline: build prompts, submit to ComfyUI queue (parallel),
// poll to completion, download, bake (tools/bake_car.py), install into assets/.
//
// Usage:
//   node batch.mjs <id1,id2,...>     # generate a specific list
//   node batch.mjs --all             # all 267 (resumes: skips ids already in assets)
//   node batch.mjs --list N          # next N not yet generated (by catalog order)
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";

const BASE = "http://192.168.0.90:8189";
const ROOT = "/home/tof/2dgame driving";
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "tools", "catalog.json"), "utf8"));
const byId = Object.fromEntries(CATALOG.map((c) => [c.id, c]));
const WORK = "/tmp/opencode/gen";
fs.mkdirSync(WORK, { recursive: true });

// Photoreal recipe (docs/VEHICLES.md §4): the negative must NOT ban
// 3d render / photograph / shading / reflection — that is what flattened the
// old sprites to 8-bit. Only structure and background are banned.
const NEG =
  "side view, profile, 3/4 view, perspective, tilted, wheels, tires, rims, " +
  "undercarriage, suspension, harsh shadow, ground, road, asphalt, text, watermark, " +
  "logo, brand, lowres, blurry, deformed, extra parts, missing parts, " +
  "white background, gradient background, clutter, green car";

const ARCH_DESC = {
  HY: "a low-slung mid-engine hypercar with very wide rear haunches and aggressive aerodynamics",
  SC: "a two-door sports coupe with balanced, muscular proportions",
  MU: "a long-hood two-door muscle car with a wide, flat body",
  RR: "a mid-engine sports car with a rear-mounted engine and broad rear end",
  CU: "a compact two-door sports car, short and nimble",
  RT: "a compact roadster with rounded fenders and a short deck",
  HA: "a compact five-door hatchback with a tall, upright greenhouse",
  SD: "a four-door sedan with a long, formal roofline",
  WA: "a four-door estate wagon with a long roof and boxy tail",
  SV: "a tall, boxy SUV with a high roofline and short overhangs",
};

// Metallic paint words for the photoreal recipe (guide §4 block 3) — the old
// "flat solid" wording was part of what made the renders 8-bit.
const COLOR = {
  "#c8281e": "deep metallic racing red", "#1a1a1a": "deep glossy black",
  "#2456a8": "deep metallic blue", "#a8b0b8": "brushed metallic silver",
  "#e8e8e8": "glossy pearl white", "#e8b923": "metallic yellow",
  "#1e5c34": "deep metallic green", "#232323": "deep glossy near-black",
  "#d96a1e": "metallic orange", "#7a828c": "metallic grey",
};

// Per-car distinctive features (silhouette + what sets it apart). Curated from
// knowledge of each car; the arch/era/color carry the rest.
const FEAT = {
  "ferrari-288-gto": "a compact mid-engine 2-seater, small single-element rear wing, short overhangs, pop-up headlights",
  "ferrari-testarossa": "a wide wedge with prominent side strakes and a flat rear wing, scissor-door proportions",
  "ferrari-f40": "a mid-engine supercar with a tall rear wing, sharp wedge, large rear intakes",
  "porsche-959": "a boxy slab-sided 80s supercoupe with nearly parallel body sides, a full-width integrated rear spoiler blade across the tail, wide flared rear fenders, a low flat nose with slim horizontal headlight covers, and an upright boxy greenhouse with a rear side-window kink",
  "lamborghini-countach": "a flat low wedge with a long flat deck, scissor-door proportions, a small rear wing",
  "lamborghini-jalpa": "a compact wedge with a flat deck and a rear engine cover",
  "porsche-911-964": "the classic 911 silhouette: rounded front, sloping fastback roof, wide rear, rear engine",
  "honda-nsx": "a mid-engine sports car with a smooth fastback, dihedral-door proportions, a low nose",
  "mclaren-f1": "an extreme mid-engine hypercar, very low nose, huge rear wing, wide rear haunches",
  "ferrari-enzo": "a mid-engine hypercar with a massive rear wing, sharp wedge, large front splitter",
  "bugatti-veyron": "a wide rounded hypercar with a large horseshoe front, low rear wing",
  "pagani-zonda-f": "a long-tail mid-engine car with a huge rear wing and exposed engine cover",
  "koenigsegg-ccx": "a smooth rounded mid-engine hypercar with a low nose and a single rear wing",
  "lamborghini-diablo": "a wide mid-engine wedge with a low nose and a rear wing",
  "lamborghini-murcielago": "a wide angular V12 supercar with sharp edges and a small rear wing",
  "lamborghini-gallardo": "a compact angular supercar with sharp, clean lines",
  "audi-r8-v10": "a mid-engine coupe with a wide trapezoidal grille, clean modern lines, a subtle rear lip",
  "nissan-skyline-r34": "a 90s four-door sedan with a small rear wing and rounded body",
  "toyota-supra-a80": "a long-hood 90s coupe with a small rear wing and rounded body",
  "mazda-rx7-fd": "a mid-engine roadster with pop-up headlights and a long low deck",
  "toyota-mr2-w20": "a tiny mid-engine roadster, very short and compact",
  "mazda-mx5-na": "a small lightweight roadster, short and rounded",
  "honda-s2000": "a long-hood mid-engine roadster, very low and compact",
  "bmw-m3-e36": "a 90s four-door hatchback coupe with a compact roof",
  "subaru-impreza-gc8": "a 90s four-door rally sedan with a roof scoop and small rear wing",
  "venturi-coupe-200": "a smooth mid-engine prototype supercar, rounded body, low nose",
  "venturi-400gt": "a smooth mid-engine prototype supercar, rounded body",
  "hommell-berlinette": "a rounded 90s sports coupe, compact and smooth",
  "tvr-griffith": "a long-hood V8 roadster, low and stretched",
  "tvr-chimaera": "a long-hood V8 roadster, compact and muscular",
  "tvr-cerbera": "a wide V8 hypercar, rounded body, small rear wing",
  "vector-w8": "a wide angular 90s supercar, sharp edges, large rear wing",
  "vector-m12": "a wide angular 90s supercar, sharp edges, large rear wing",
  "saleen-s351": "a compact V8 coupe based on the Mustang, small rear wing",
  "plymouth-prowler": "a long-hood retro muscle car, rounded 90s body",
  "jaguar-xj220": "a wide mid-engine supercar, smooth 90s body, large rear wing",
  "lotus-else": "a tiny lightweight roadster, very short and rounded",
  "lotus-exige-v6": "a tiny lightweight roadster, short and low",
  "gordon-murray-t50": "a long-tail mid-engine supercar, very low nose, huge rear wing, long deck",
  "gordon-murray-t33": "a long-tail mid-engine supercar, very low nose, large rear wing",
  "yangwang-u9": "an angular electric hypercar, sharp modern lines, large rear wing",
  "czinger-21c": "a compact angular electric supercar, sharp modern lines, a central rear wing",
  "lucid-air": "a long sleek electric sedan, smooth aerodynamic body",
  "xiaomi-su7-ultra": "a sleek electric sedan, smooth aerodynamic body",
  "hennessey-venom-f5": "an extreme low hypercar, very wide, large rear wing",
  "hennessey-venom-gt": "an extreme low hypercar, very wide, large rear wing",
  "ssc-tuatara": "a smooth low hypercar, wide, large rear wing",
  "bmw-i8": "a futuristic two-door coupe, very low, large side intakes, a split rear",
  "mb-sls": "a long-hood V12 grand tourer, very long nose, sleek body",
  "pagani-huayra": "a smooth rounded hypercar with a distinctive curved front and rear wing",
  "mclaren-p1": "a mid-engine hypercar, low nose, large rear wing, wide rear haunches",
  "mclaren-720s": "a mid-engine supercar, smooth body, a distinctive split rear wing",
  "mclaren-senna": "an extreme track supercar, huge rear wing, wide body",
  "bugatti-chiron": "a wide rounded hypercar, a large horseshoe front, low rear wing",
  "pagani-utopia": "a smooth rounded hypercar with a distinctive curved front and rear wing",
  "koenigsegg-agera-rs": "a smooth rounded hypercar, low nose, a single rear wing",
  "koenigsegg-jesko": "a smooth rounded hypercar, very wide rear, a distinctive active rear wing",
  "koenigsegg-gemera": "a sleek hypercar GT, long body, smooth lines",
  "aston-valkyrie": "an extreme hypercar, very low nose, a large active rear wing, exposed aero",
  "lamborghini-aventador": "a wide angular V12 supercar, sharp edges, a small rear wing",
  "lamborghini-huracan": "a compact angular supercar, sharp clean lines",
  "lamborghini-temerario": "a compact angular supercar, sharp modern lines",
  "ferrari-sf90": "a mid-engine hypercar, low nose, a single rear wing, wide rear haunches",
  "ferrari-488": "a mid-engine supercar, smooth body, a small rear wing",
  "ferrari-f12": "a long-hood V12 grand tourer, very long nose, sleek body",
  "ferrari-812": "a long-hood V12 grand tourer, very long nose, sleek body",
  "porsche-918": "a mid-engine hypercar, smooth body, a small rear wing, wide rear",
  "porsche-taycan": "a sleek electric four-door sedan, smooth aerodynamic body",
  "nissan-gtr-nismo": "a wide four-door GT coupe, rounded 90s-2000s body, a large rear wing",
  "honda-civic-fl5": "a compact five-door hatchback, sporty, a small rear wing",
  "tesla-roadster": "a sleek two-door electric roadster, smooth body",
  "corvette-c8": "a mid-engine sports car, low nose, a sleek rear with a small wing",
  "lotus-evija": "an extreme electric hypercar, very low nose, a large active rear wing",
  "rimac-nevera": "a sleek electric hypercar, smooth modern body, a small rear wing",
  "maserati-mc20": "a mid-engine supercar, smooth body, a single rear wing",
  "alfa-4c": "a tiny mid-engine roadster, very short and compact",
  "alpine-a110": "a compact mid-engine roadster, smooth rounded body, low nose",
};

function colorWord(hex) {
  return COLOR[hex.toLowerCase()] || "glossy metallic " + hex;
}

// The 5-block photoreal recipe from docs/VEHICLES.md §4. The view is stated in
// blocks 1 and 5 — golden rule #3 of the guide (top-down repeated 2-3 times).
function prompt(car) {
  const feat = FEAT[car.id] ? ", " + FEAT[car.id] : "";
  const name = `${car.maker} ${car.model}`;
  const stripe =
    car.stripe === "twin"
      ? " Twin racing stripes run along the centreline, from the hood over the roof to the rear deck."
      : car.stripe === "side"
        ? " A contrasting racing stripe runs lengthwise along each side of the body."
        : "";
  return (
    `Top-down aerial view, camera positioned directly above looking straight down at the ground plane, the full top surface of the car visible: hood, roof, rear deck. ` +
    `${name} from the ${car.era}, ${ARCH_DESC[car.arch] || ""}${feat}. ` +
    `The body is painted ${colorWord(car.body)}, with a ${colorWord(car.roof)} roof.${stripe} ` +
    `High-detail photorealistic render, glossy metallic paint with realistic soft studio highlights and subtle reflections, clean sharp edges, realistic dark tinted glass for the windshield and side windows. ` +
    `The car is seen from directly above, centered in frame, the entire car fits with clean margins around it, its front nose pointing toward the right edge of the image. NO wheels, NO tires, NO rims visible - only the body seen from above. Isolated on a solid uniform bright green screen background, even soft studio lighting, no harsh cast shadows, no ground, no other objects, no text, no watermark.`
  );
}

function makeWf(car, seed) {
  return {
    "3": { class_type: "UNETLoader", inputs: { unet_name: "minimax_h3_image_pruned_int8_convrot.safetensors", weight_dtype: "default" } },
    "4": { class_type: "CLIPLoader", inputs: { clip_name: "qwen3vl_32b_minimax_h3_int8_convrot.safetensors", type: "minimax" } },
    "5": { class_type: "VAELoader", inputs: { vae_name: "minimax_h3_image_vae_fp16.safetensors" } },
    "6": { class_type: "CLIPTextEncode", inputs: { text: prompt(car), clip: ["4", 0] } },
    "7": { class_type: "CLIPTextEncode", inputs: { text: NEG, clip: ["4", 0] } },
    "8": { class_type: "EmptyLatentImage", inputs: { width: 1024, height: 512, batch_size: 1 } },
    "9": { class_type: "KSampler", inputs: { seed, steps: 20, cfg: 4, sampler_name: "euler", scheduler: "simple", denoise: 1, model: ["3", 0], positive: ["6", 0], negative: ["7", 0], latent_image: ["8", 0] } },
    "10": { class_type: "VAEDecode", inputs: { samples: ["9", 0], vae: ["5", 0] } },
    "11": { class_type: "SaveImage", inputs: { filename_prefix: `car_${car.id}`, images: ["10", 0] } },
  };
}

async function j(r) { if (!r.ok) throw new Error("HTTP " + r.status + " " + (await r.text()).slice(0, 200)); return r.json(); }

async function submit(car, seed) {
  const r = await fetch(BASE + "/prompt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: makeWf(car, seed), client_id: "batchgen" }) }).then(j);
  if (r.error) throw new Error("submit " + car.id + ": " + JSON.stringify(r));
  return r.prompt_id;
}

async function pollDone(pid) {
  const h = await fetch(BASE + "/history/" + pid).then(j);
  const node = h[pid];
  if (node && node.outputs && node.outputs["11"] && node.outputs["11"].images && node.outputs["11"].images.length)
    return node.outputs["11"].images[0];
  return null;
}

async function download(id, im) {
  const url = `${BASE}/view?filename=${encodeURIComponent(im.filename)}&subfolder=${encodeURIComponent(im.subfolder)}&type=${im.type}`;
  const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
  const p = path.join(WORK, `raw_${id}.png`);
  fs.writeFileSync(p, buf);
  return p;
}

function installed(id) { return fs.existsSync(path.join(ROOT, "assets", `car_${id}.png`)); }

// A top-down car sprite has aspect (w/h) ~1.8-2.7. A side view is ~3.5+. Reject side views.
function bakeValidate(id, raw) {
  const out = path.join(ROOT, "assets", `car_${id}.png`);
  // Orientation gate (guide §7): the game requires the nose pointing right;
  // bake with a horizontal flip when the generator drew it nose-left.
  let flip = false;
  try {
    flip = execFileSync("python3", [path.join(ROOT, "tools/nose_dir.py"), raw], { encoding: "utf8" }).trim() === "L";
  } catch { /* detector failed → bake unflipped, check visually */ }
  let stderr = "";
  try {
    stderr = execFileSync("python3", [path.join(ROOT, "tools/bake_car.py"), raw, out, ...(flip ? ["--flip"] : [])], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  } catch (e) { stderr = (e.stderr || "") + " " + e.message; }
  const m = /body (\d+)x(\d+)/.exec(stderr);
  if (!m) return { id, ok: false, reason: "bake failed: " + stderr.slice(0, 120) };
  const w = +m[1], h = +m[2];
  const aspect = w / h;
  if (aspect > 2.9) { fs.rmSync(out, { force: true }); return { id, ok: false, reason: `side view (aspect ${aspect.toFixed(2)})` }; }
  if (aspect < 1.5) { fs.rmSync(out, { force: true }); return { id, ok: false, reason: `weird aspect ${aspect.toFixed(2)}` }; }
  return { id, ok: true, aspect: +aspect.toFixed(2) };
}

function pickIds() {
  const a = process.argv.slice(2);
  if (a[0] === "--all") return CATALOG.map((c) => c.id);
  if (a[0] === "--list") { const n = Number(a[1] || 10); return CATALOG.map((c) => c.id).filter((id) => !installed(id)).slice(0, n); }
  return a.flatMap((x) => x.split(",")).map((s) => s.trim()).filter((x) => x && x.includes("-"));
}

const ids = pickIds().filter((id) => byId[id]);
console.log("batch of", ids.length, "cars:", ids.join(", "));
const t0 = Date.now();
const jobs = await Promise.all(ids.map((id, i) => submit(byId[id], 1000 + i * 7919).then((pid) => [id, pid]).catch((e) => [id, e])));
const pids = {}; const failed = [];
for (const [id, pid] of jobs) { if (pid instanceof Error) { failed.push(id); console.log("SUBMIT FAIL", id, pid.message); } else pids[id] = pid; }

// poll all in parallel until done (cap 15 min)
const tPoll = Date.now();
const results = {};
while (Object.keys(results).length < Object.keys(pids).length) {
  await Promise.all(Object.entries(pids).map(async ([id, pid]) => {
    if (results[id]) return;
    const im = await pollDone(pid).catch(() => null);
    if (im) { const p = await download(id, im); results[id] = p; console.log("ready", id, Math.round((Date.now() - tPoll) / 1000) + "s"); }
  }));
  // Per-batch cap: each queued job (~6 min on the single 3060 Ti) needs its own budget,
  // otherwise the last jobs of a big batch time out before they are ever baked.
  if (Date.now() - tPoll > 900000 + 420000 * Object.keys(pids).length) { console.log("TIMEOUT, pending:", Object.keys(pids).filter((k) => !results[k])); break; }
  await new Promise((r) => setTimeout(r, 3000));
}
console.log("wall-clock", Math.round((Date.now() - t0) / 1000) + "s for", Object.keys(results).length, "images");

// bake + install the ones that finished
let ok = 0, rejected = [];
for (const [id, raw] of Object.entries(results)) {
  const r = bakeValidate(id, raw);
  if (r.ok) { ok++; console.log("baked+installed", id, `aspect ${r.aspect}`); }
  else { rejected.push(id); console.log("REJECT", id, r.reason); }
}
if (rejected.length) console.log("REJECTED (side view / bad aspect):", rejected.join(", ")); 
console.log(`DONE ${ok}/${ids.length} baked, ${rejected.length} rejected, ${failed.length} submit-failed`);
