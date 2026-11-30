// Install pre-generated ComfyUI car sprites: download the raw outputs from the
// VM, bake them (tools/bake_car.py, nose detection via tools/nose_dir.py), and
// install into assets/car_<id>.png.
//
// Unlike tools/batch.mjs this never re-generates: every file is downloaded and
// baked straight from the VM output folder — generation already happened.
// Already-installed assets are never overwritten.
//
// Usage:
//   node tools/install_existing.mjs           # install all missing ids
//   node tools/install_existing.mjs id1,id2   # install a subset
//   node tools/install_existing.mjs --list N  # install the N first missing ids
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";

const BASE = "http://192.168.0.90:8189";
const VM_OUTPUT_DIR = "/home/tof/ComfyUI-Shared/output/";
const ROOT = "/home/tof/2dgame driving";
const ASSETS = path.join(ROOT, "assets");
const WORK = "/tmp/opencode/gen";
const SSH = ["sshpass", "-p", "220180", "ssh", "-o", "StrictHostKeyChecking=no", "-o", "ConnectTimeout=15", "tof@192.168.0.90"];

fs.mkdirSync(WORK, { recursive: true });

const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "tools", "catalog.json"), "utf8"));
const byId = Object.fromEntries(CATALOG.map((c) => [c.id, c]));

// aspect (w/h) gates from docs/VEHICLES.md §8 / guide: 1.8–3.0 ok, >3.0 side view, <1.8 bad crop
const ASPECT_MIN = 1.8, ASPECT_MAX = 3.0;
// prefer the aspect closest to the reference (Mazda RX-7 FD recadrée: 2.15)
const ASPECT_TARGET = 2.15;
// guide docs/VEHICLES.md §1: the reference Mazda is the 00002 file — force it
const PREFERRED_FILE = { "mazda-rx7-fd": "car_mazda-rx7-fd_00002_.png" };

function installed(id) { return fs.existsSync(path.join(ASSETS, `car_${id}.png`)); }

function listVmOutputs() {
  const out = execFileSync(SSH[0], ["-p", "220180", "ssh", "-o", "StrictHostKeyChecking=no", "-o", "ConnectTimeout=15", "tof@192.168.0.90", `ls "${VM_OUTPUT_DIR}"`], { encoding: "utf8" });
  return out.split("\n").map((s) => s.trim()).filter((f) => f.startsWith("car_") && f.endsWith(".png"));
}

const VM_FILES = listVmOutputs();

function candidates(id) {
  const re = new RegExp(`^car_${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}_\\d+_\\.png$`);
  return VM_FILES.filter((f) => re.test(f)).sort();
}

async function download(file) {
  const url = `${BASE}/view?filename=${encodeURIComponent(file)}&subfolder=&type=output`;
  const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
  const p = path.join(WORK, `raw_${file}`);
  fs.writeFileSync(p, buf);
  return p;
}

// bake one raw file; returns { ok, aspect?, reason? }. Installs nothing.
function bakeValidate(raw, id) {
  let flip = false;
  try {
    flip = execFileSync("python3", [path.join(ROOT, "tools", "nose_dir.py"), raw], { encoding: "utf8" }).trim() === "L";
  } catch { /* detector failed → bake unflipped, check visually */ }
  const tmp = path.join(ASSETS, `.tmp_${id}_${process.pid}.png`);
  let stdout = "";
  try {
    stdout = execFileSync("python3", [path.join(ROOT, "tools", "bake_car.py"), raw, tmp, ...(flip ? ["--flip"] : [])], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  } catch (e) {
    return { ok: false, reason: "bake failed: " + ((e.stderr || "") + " " + e.message).slice(0, 160) };
  }
  const m = /body (\d+)x(\d+)/.exec(stdout);
  if (!m) return { ok: false, reason: "bake output unparseable: " + stdout.slice(0, 120) };
  const w = +m[1], h = +m[2];
  const aspect = w / h;
  if (aspect < ASPECT_MIN || aspect > ASPECT_MAX) {
    fs.rmSync(tmp, { force: true });
    return { ok: false, reason: `aspect ${aspect.toFixed(2)} out of [${ASPECT_MIN}, ${ASPECT_MAX}]` };
  }
  return { ok: true, aspect, tmp, flip };
}

const args = process.argv.slice(2);
let ids = [];
if (args[0] === "--list") {
  const n = Number(args[1] || 10);
  ids = CATALOG.map((c) => c.id).filter((id) => !installed(id)).slice(0, n);
} else if (args.length) {
  ids = args.flatMap((x) => x.split(",")).map((s) => s.trim()).filter((x) => x && byId[x]);
} else {
  ids = CATALOG.map((c) => c.id).filter((id) => !installed(id));
}
console.log("installing", ids.length, "cars (already-installed skipped)");

let installedCount = 0;
const rejected = [];
for (const id of ids) {
  const files = candidates(id);
  if (!files.length) { rejected.push({ id, reason: "no VM output" }); console.log("NO-OUTPUT", id); continue; }
  const results = [];
  for (const f of files) {
    try {
      const raw = await download(f);
      const r = bakeValidate(raw, id);
      results.push({ file: f, ...r });
    } catch (e) {
      results.push({ file: f, ok: false, reason: e.message.slice(0, 160) });
    }
  }
  const ok = results.filter((r) => r.ok);
  if (!ok.length) {
    rejected.push({ id, reason: results.map((r) => `${r.file}: ${r.reason || "?"}`).join(" | ") });
    console.log("REJECT", id, results.map((r) => `${r.file}: ${r.reason || "?"}`).join(" | "));
    continue;
  }
  // pick the passing candidate closest to the reference aspect
  const pref = PREFERRED_FILE[id];
  const prefOk = pref ? ok.find((r) => r.file === pref) : null;
  if (prefOk) {
    const best = prefOk;
    fs.renameSync(best.tmp, path.join(ASSETS, `car_${id}.png`));
    for (const r of results) if (r.tmp && r !== best) try { fs.rmSync(r.tmp, { force: true }); } catch {}
    installedCount++;
    console.log("OK", id, `aspect ${best.aspect.toFixed(2)} (${best.file}${best.flip ? ", flipped" : ""}) [preferred]`);
    continue;
  }
  ok.sort((a, b) => Math.abs(a.aspect - ASPECT_TARGET) - Math.abs(b.aspect - ASPECT_TARGET));
  const best = ok[0];
  fs.renameSync(best.tmp, path.join(ASSETS, `car_${id}.png`));
  for (const r of results) if (r.tmp && r !== best) try { fs.rmSync(r.tmp, { force: true }); } catch {}
  installedCount++;
  console.log("OK", id, `aspect ${best.aspect.toFixed(2)} (${best.file}${best.flip ? ", flipped" : ""})`);
}

console.log(`\nDONE: ${installedCount}/${ids.length} installed, ${rejected.length} rejected`);
if (rejected.length) {
  console.log("REJECTED ids:");
  for (const r of rejected) console.log("  -", r.id, "→", r.reason);
}
