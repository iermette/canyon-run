// Feature tests (points 1, 2, 5 of the spec): NOS state machine, the drift
// (slip-angle) model, and the vehicle-family partition + roulette. Pure modules
// — no DOM; the drift test drives a Car against a minimal mock world.
// Deterministic (rng is injected where it matters).
import { NOS, NOS_CHARGES, NOS_DURATION } from '../src/nos.js';
import { Car } from '../src/car.js';
import {
  FAMILY_COUNT, FAMILIES, familyOf, pickFamilyIndex, Roulette,
} from '../src/families.js';
import { VEHICLES } from '../src/vehicles.js';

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

if (fails) { console.log(`\nFEATURES: ${fails} checks failed`); process.exit(1); }
console.log('\nFEATURES: all checks passed');
