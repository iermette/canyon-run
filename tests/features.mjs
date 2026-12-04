// Feature tests (points 1, 2, 5 of the spec): NOS state machine, the drift
// (slip-angle) model, and the vehicle-family partition + roulette. Pure modules
// — no DOM; the drift test drives a Car against a minimal mock world.
// Deterministic (rng is injected where it matters).
import { NOS, NOS_CHARGES, NOS_DURATION } from '../src/nos.js';
import { Car, surfaceFriction, BRAKE_GRIP_MULT } from '../src/car.js';
import {
  FAMILY_COUNT, FAMILIES, familyOf, pickFamilyIndex, Roulette,
} from '../src/families.js';
import { VEHICLES } from '../src/vehicles.js';
import { circuitKey, circuitLabel, fmtTime, RecordsStore } from '../src/records.js';
import { CircuitMenu } from '../src/circuitmenu.js';

let fails = 0;
function ok(cond, msg) {
  console.log(`${cond ? '  ok  ' : ' FAIL '}${msg}`);
  if (!cond) fails++;
  return !!cond;
}

// ---- NOS (point 2): two charges, no refusal, then exhausted ----
{
  const nos = new NOS();
  ok(nos.charges === NOS_CHARGES && NOS_CHARGES === 2, `starts with 2 charges (got ${nos.charges})`);
  ok(!nos.active && !nos.exhausted, 'fresh NOS is not firing and not exhausted');

  ok(nos.activate() === true, 'first injection fires');
  ok(nos.charges === 1, 'one charge consumed');
  ok(nos.active === true, 'injection is active');
  ok(nos.activate() === false, 'no double-fire while one is already firing');
  ok(nos.charges === 1, 'no charge consumed by the rejected re-fire');

  for (let t = 0; t < NOS_DURATION; t += 0.01) nos.update(0.01); // let it end
  ok(nos.active === false, 'injection ends after its duration');
  ok(nos.exhausted === false, 'one charge left: still usable, not exhausted');

  ok(nos.activate() === true, 'second injection fires');
  ok(nos.charges === 0, 'both charges now spent');
  for (let t = 0; t < NOS_DURATION; t += 0.01) nos.update(0.01);
  ok(nos.active === false && nos.exhausted === true, 'after both end, NOS is exhausted');
  ok(nos.activate() === false, 'no third injection: exhausted is final');
}

// ---- Drift (point 5): the rear breaks loose as a slip angle; the front stays
//      steerable, the throttle doses the slide, and it re-grips when you lift off.
{
  const world = { carStart: () => ({ x: 0, y: 0, angle: 0 }) };
  const lo = VEHICLES.reduce((a, b) => (b.stats.grip < a.stats.grip ? b : a));
  const hi = VEHICLES.reduce((a, b) => (b.stats.grip > a.stats.grip ? b : a));

  // Steady-state slip angle (rad) holding `speed` with a given throttle/steer.
  function steadySlip(vehicle, speed, throttle, steer, steps = 900) {
    const car = new Car(world, vehicle);
    car.angle = 0; car.velAngle = 0; car.x = 0; car.y = 0;
    const dt = 0.016;
    for (let i = 0; i < steps; i++) { car.update(dt, { throttle, steer }); car.speed = speed; }
    let slip = car.angle - car.velAngle;
    while (slip > Math.PI) slip -= 2 * Math.PI;
    while (slip < -Math.PI) slip += 2 * Math.PI;
    return Math.abs(slip);
  }
  const deg = (r) => (r * 180 / Math.PI).toFixed(1) + '°';

  ok(steadySlip(lo, 200, 1, 0) < 0.02, 'no steering -> no slide');
  ok(steadySlip(lo, 60, 1, 1) < steadySlip(lo, 200, 1, 1), 'slower -> less slide (low-speed grip ramp)');

  // The grip stat, not the top speed, decides how much the rear lets go.
  // Reference speed is above the low-grip car's clean->drift threshold (the
  // threshold tracks A_MAX in car.js), so the low-grip car is genuinely
  // breaking loose here while the high-grip one still holds.
  const loSlip = steadySlip(lo, 280, 0, 1);
  const hiSlip = steadySlip(hi, 280, 0, 1);
  ok(loSlip > hiSlip, `low-grip slides more than high-grip (${deg(loSlip)} > ${deg(hiSlip)})`);

  // Throttle doses the slide: more power -> more rear break.
  const coast = steadySlip(lo, 280, 0, 1);
  const power = steadySlip(lo, 280, 1, 1);
  ok(power > coast, `throttle doses the slide (power ${deg(power)} > coast ${deg(coast)})`);

  // Re-grip: rear out, then lift off + straighten -> the slip decays (controllable).
  const car = new Car(world, lo);
  car.speed = 200; car.angle = 0.3; car.velAngle = 0;
  for (let i = 0; i < 90; i++) { car.update(0.016, { throttle: 0, steer: 0 }); car.speed = 200; }
  let s = car.angle - car.velAngle; while (s > Math.PI) s -= 2 * Math.PI; while (s < -Math.PI) s += 2 * Math.PI;
  ok(Math.abs(s) < 0.15, `re-grips when you lift off (0.3 rad -> ${deg(Math.abs(s))})`);
}

// ---- Drift feel: the mastery loop — a drift costs speed, the slide has inertia,
//      and counter-steer catches it (then hands off to an opposite slide).
{
  const world = { carStart: () => ({ x: 0, y: 0, angle: 0 }) };
  const lo = VEHICLES.reduce((a, b) => (b.stats.grip < a.stats.grip ? b : a));
  const dt = 0.016;

  // A drift costs momentum: same power from the same speed, holding full steer
  // ends slower than going straight (the slip scrubs speed).
  function runSpeed(steer, steps) {
    const car = new Car(world, lo);
    car.angle = 0; car.velAngle = 0; car.speed = 280;
    for (let i = 0; i < steps; i++) car.update(dt, { throttle: 1, steer });
    return Math.abs(car.speed);
  }
  const vStraight = runSpeed(0, 30);
  const vDrift = runSpeed(1, 30);
  ok(vDrift < vStraight * 0.98,
     `drifting costs speed (${vDrift.toFixed(1)} < straight ${vStraight.toFixed(1)})`);

  // Build a steady slide at full power, then compare the decay: passive release
  // vs counter-steer — opposite lock must catch it faster.
  function buildSlip(steps) {
    const car = new Car(world, lo);
    car.angle = 0; car.velAngle = 0;
    for (let i = 0; i < steps; i++) { car.update(dt, { throttle: 1, steer: 1 }); car.speed = 280; }
    return car;
  }
  const passive = buildSlip(300);
  const countered = buildSlip(300);
  for (let i = 0; i < 15; i++) { passive.update(dt, { throttle: 0, steer: 0 }); passive.speed = 280; }
  for (let i = 0; i < 15; i++) { countered.update(dt, { throttle: 0, steer: -1 }); countered.speed = 280; }
  ok(Math.abs(countered.slip) < Math.abs(passive.slip) * 0.8,
     `counter-steer catches faster (${Math.abs(countered.slip).toFixed(3)} < ${Math.abs(passive.slip).toFixed(3)})`);

  // Hand-off: holding opposite lock long enough flips the slide to the other side
  // — catching a drift is what lets you lead the car into a new one.
  for (let i = 0; i < 150; i++) { countered.update(dt, { throttle: 1, steer: -1 }); countered.speed = 280; }
  ok(countered.slip < -0.15,
     `opposite lock hands off to an opposite slide (${countered.slip.toFixed(3)} rad)`);
}

// ---- Surface friction + braking load transfer (Sornette, exotype60) ----
// Option B: a per-surface traction coefficient f scales accel, braking and
// lateral grip. Option A: braking transfers weight forward and unloads the
// rear — the lateral grip drops, so the rear breaks loose in the turn.
{
  const world = { carStart: () => ({ x: 0, y: 0, angle: 0 }) };
  const lowGrip = VEHICLES.reduce((a, b) => (b.stats.grip < a.stats.grip ? b : a));
  const deg = (r) => (r * 180 / Math.PI).toFixed(1) + '°';

  const steadySlip = (vehicle, speed, drive, surface, steps = 900) => {
    const c = new Car(world, vehicle);
    c.angle = 0; c.velAngle = 0; c.x = 0; c.y = 0;
    for (let i = 0; i < steps; i++) { c.update(0.016, drive, surface); c.speed = speed; }
    let slip = c.angle - c.velAngle;
    while (slip > Math.PI) slip -= 2 * Math.PI;
    while (slip < -Math.PI) slip += 2 * Math.PI;
    return Math.abs(slip);
  };

  // --- Option B: the table + the fallback ---
  ok(surfaceFriction('track') === 1.0 && surfaceFriction('grass') === 0.75 && surfaceFriction('water') === 0.5,
     'friction table (track 1.0 / grass 0.75 / water 0.5)');
  ok(surfaceFriction('sand') === 1.0, 'unknown surface falls back to 1.0');

  // --- Option B: longitudinal forces scale with friction ---
  const accelOf = (surface) => {
    const c = new Car(world, lowGrip);
    c.angle = 0; c.x = 0; c.y = 0; c.speed = 0;
    for (let i = 0; i < 60; i++) c.update(0.016, { throttle: 1, steer: 0 }, surface);
    return c.speed;
  };
  const aTrack = accelOf('track'), aGrass = accelOf('grass');
  ok(aGrass < aTrack, `grass accel (${aGrass.toFixed(1)} u/s) < track (${aTrack.toFixed(1)} u/s)`);

  const brakeOf = (surface) => {
    const c = new Car(world, lowGrip);
    c.angle = 0; c.x = 0; c.y = 0; c.speed = 300;
    for (let i = 0; i < 60; i++) c.update(0.016, { throttle: -1, steer: 0 }, surface);
    return c.speed;
  };
  const bTrack = brakeOf('track'), bGrass = brakeOf('grass');
  ok(bGrass > bTrack, `braking weaker on grass (${bGrass.toFixed(1)} u/s > track ${bTrack.toFixed(1)} u/s)`);

  // --- Option B: lateral grip on grass loosens the rear ---
  const sTrack = steadySlip(lowGrip, 280, { throttle: 0, steer: 1 }, 'track');
  const sGrass = steadySlip(lowGrip, 280, { throttle: 0, steer: 1 }, 'grass');
  ok(sGrass > sTrack, `grass slides more than track (${deg(sGrass)} > ${deg(sTrack)})`);

  // --- Option A: braking unloads the rear — more slip in a turn than coasting ---
  const sCoast = steadySlip(lowGrip, 280, { throttle: 0, steer: 1 }, 'track');
  const sBrake = steadySlip(lowGrip, 280, { throttle: -1, steer: 1 }, 'track');
  ok(sBrake > sCoast, `braking slides more than coasting (${deg(sBrake)} > ${deg(sCoast)})`);
}

// ---- Families (point 1): five speed bands, a partition of the catalog ----
{
  ok(FAMILY_COUNT === 5 && FAMILIES.length === 5, `five families (got ${FAMILIES.length})`);

  const seen = new Set();
  let total = 0;
  for (const f of FAMILIES) {
    total += f.vehicles.length;
    for (const v of f.vehicles) {
      if (seen.has(v.id)) ok(false, `vehicle ${v.id} appears in two families`);
      seen.add(v.id);
    }
  }
  ok(total === VEHICLES.length, `split covers the whole catalog (${total}/${VEHICLES.length})`);
  ok(seen.size === VEHICLES.length, 'every car belongs to exactly one family (no dupes/losses)');

  // Contiguous by speed: each band's fastest car is at most the next band's slowest.
  let ordered = true;
  for (let f = 0; f < FAMILIES.length - 1; f++) {
    if (FAMILIES[f].max > FAMILIES[f + 1].min) ordered = false;
  }
  ok(ordered, 'bands are contiguous, slowest to fastest');

  // familyOf agrees with the partition.
  const sample = VEHICLES[0];
  const expected = FAMILIES.findIndex((f) => f.vehicles.some((v) => v.id === sample.id));
  ok(familyOf(sample.id) === expected && expected >= 0, `familyOf(${sample.id}) -> family ${expected}`);
  ok(familyOf('not-a-real-car') === -1, 'unknown vehicle -> -1');
}

// ---- Roulette: a spin lands on the family it was drawn for ----
{
  const r = new Roulette();
  ok(r.current() === 0, 'pointer at 12 o\'clock sits on family 0');

  const target = 3;
  r.spin(target, { dur: 1, rng: () => 0.5 }); // rng 0.5 => zero jitter, deterministic
  let landed = null;
  for (let i = 0; i < 300 && landed === null; i++) landed = r.update(1 / 60);
  ok(landed === target, `spin drawn to family ${target} lands on ${target}`);

  // pickFamilyIndex stays in range and respects the injected rng.
  ok(pickFamilyIndex(() => 0) === 0, 'pickFamilyIndex(0) -> 0');
  ok(pickFamilyIndex(() => 0.999) === 4, 'pickFamilyIndex(0.999) -> 4');
  const mid = pickFamilyIndex(() => 0.5);
  ok(mid >= 0 && mid < FAMILY_COUNT, `pickFamilyIndex(0.5) in range (${mid})`);
}

// ---- Per-circuit records (shared store, one implementation for solo + mp) ----
{
  const base = { seed: 7, length: 10000, biomes: ['foret', 'desert'], density: 0.6, difficulty: 0.4 };
  ok(circuitKey(null) === 'classic', 'no config -> the classic circuit key');
  ok(circuitKey(base) === circuitKey({ ...base }), 'same config -> same key');
  ok(circuitKey({ ...base, seed: 8 }) !== circuitKey(base), 'different seed -> different circuit');
  ok(circuitKey({ ...base, biomes: ['foret'] }) !== circuitKey(base), 'different biome chain -> different circuit');
  ok(circuitKey({ ...base, density: 0.9 }) !== circuitKey(base), 'different density -> different circuit');
  ok(circuitKey({ ...base, difficulty: 0.9 }) !== circuitKey(base), 'different difficulty -> different circuit');
  ok(typeof circuitLabel(base) === 'string' && circuitLabel(base).includes('7'), 'circuitLabel names the seed');
  ok(circuitLabel(null) === 'Circuit classique', 'circuitLabel handles the classic track');
  ok(fmtTime(42.5) === '42.50s' && fmtTime(null) === '—', 'fmtTime formatting');

  const store = new RecordsStore(null); // pure in-memory (the mp server shape)
  ok(store.get('k1').length === 0, 'fresh store: no records');

  let r = store.record('k1', 'Zoe', 42.5);
  ok(r.isNew && r.entries.length === 1 && r.entries[0].time === 42.5, 'first finish is a new record');
  r = store.record('k1', 'bob', 43.1);
  ok(r.isNew && r.entries.length === 2, 'second pilot adds an entry');
  r = store.record('k1', 'BOB', 44.0);
  ok(!r.isNew && r.entries.length === 2 && r.entries.find((e) => e.name.toLowerCase() === 'bob').time === 43.1,
    'worse time does not replace (names match case-insensitively)');
  r = store.record('k1', 'Bob', 40.2);
  ok(r.isNew && store.get('k1')[0].name.toLowerCase() === 'bob' && store.get('k1')[0].time === 40.2,
    'better time replaces and sorts to the top');

  ok(store.record('k2', 'Zoe', 99).entries.length === 1 && store.get('k1').length === 2,
    'records are isolated per circuit key');

  ok(store.record('k3', '   ', 10).entries[0].name === 'Pilot', 'blank name falls back to Pilot');
  const longEntry = store.record('k3', 'x'.repeat(40), 11).entries.find((e) => e.name.startsWith('x'));
  ok(longEntry && longEntry.name.length === 16, `long names are truncated (${longEntry?.name.length} chars)`);

  // Storage-backed (the solo localStorage shape): data survives a rebuild.
  const mem = {}; // minimal localStorage stand-in
  const shim = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
  const s1 = new RecordsStore(shim, 'test.key');
  s1.record('kc', 'Ann', 12.3);
  const s2 = new RecordsStore(shim, 'test.key');
  ok(s2.get('kc').length === 1 && s2.get('kc')[0].name === 'Ann' && s2.get('kc')[0].time === 12.3,
    'storage-backed store persists across rebuilds (localStorage shape)');
}

// ---- Circuit menu records render (regression: the 1-record freeze) ----
// After the first race on a circuit the menu opens with exactly 1 record. The
// records loop once indexed recs[0..1] unconditionally: recs[1] undefined ->
// throw in draw() -> dead RAF chain -> total game freeze. Every count 0..5
// must draw without throwing.
{
  const noop = () => {};
  const ctx = new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : noop),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const menu = new CircuitMenu();
  menu.setMode('solo');
  menu.setDecider(true, 0);
  for (const n of [0, 1, 2, 3, 5]) {
    menu.setRecords(Array.from({ length: n }, (_, i) => ({ name: `P${i}`, time: 10 + i, date: '2026-12-01' })));
    menu.draw(ctx, 1600, 900);
  }
  ok(true, 'circuit menu draws with 0..5 records (1-record regression)');
}

if (fails) { console.log(`\nFEATURES: ${fails} checks failed`); process.exit(1); }
console.log('\nFEATURES: all checks passed');
