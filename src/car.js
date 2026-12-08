import { clamp } from './utils.js';
import { VEHICLES } from './vehicles.js';
import { TURBO_MAX_MULT, TURBO_ACCEL_MULT } from './turbo.js';
import { KNOCK_TAU } from './bump.js';
import { NOS, NOS_ACCEL_MULT, NOS_STEER_MULT } from './nos.js';


const DRAG = 1.4;           // proportional drag under power/brake, per second
// Lift-off inertia: releasing the throttle must NOT engine-brake the car. A
// light coast drag (~DRAG/4) + light rolling resistance let momentum carry the
// car on, so shedding speed is the brake's job. Full DRAG stays under power to
// keep the tuned accel/drag equilibrium at the ceiling (speed ladder, #335).
const COAST_DRAG = 0.35;
const ROLL_FRICTION = 30;   // rolling resistance while coasting, units/s^2
const GRIP_SPEED = 140;     // steering starts biting at this speed (low-speed ramp)
// ---- slip-angle drift (point 5) ----
// The car keeps steering its FRONT — the heading is always controllable, there
// is no "steering loss". The slide is the REAR breaking loose: the velocity
// direction (velAngle) lags the heading. Clean turning first — the velocity
// follows the nose while the turn's lateral force is below the car's grip —
// then, when a sustained fast turn pushes the centrifugal force past that grip,
// the rear breaks loose and the slip angle grows with the excess. Throttle
// lowers the grip (more power, more slide); lifting off restores it and the
// car re-grips. A low-grip car hits the limit sooner and slides wide.
const ALIGN_BASE = 14;      // snap-back rate (1/s) at full grip — snappy, competition pace
const GRIP_HOLD  = 200;     // above this speed the car starts to lose lateral grip
const A_MAX      = 360;     // lateral-grip limit (u/s²) for a full-grip car —
                            // set so a mid-grip car turns clean (front wheels) up to
                            // ~80% of its top speed, then the rear breaks on flat-out turns
const MAX_SLIP   = 0.35;    // slip angle (rad) per unit of excess lateral force
// ---- drift feel: the mastery loop ----
// Scrub: sliding bleeds speed proportional to the slip angle, so a drift costs
// momentum — manage it with throttle/counter-steer instead of getting it free.
const SLIP_SCRUB   = 0.6;   // fraction of speed lost per second at full MAX_SLIP
// Recovery asymmetry: decay toward a smaller slip is slower than the breakaway
// build-up, so once the rear lets go the slide persists with inertia (heavy,
// not icy) until the player manages it.
const RECOVER_MULT  = 0.75;
// Counter-steer catch: steering against the slide bleeds it off COUNTER_CATCH×
// faster — opposite lock is the drift-control skill, not a no-op.
const COUNTER_CATCH = 3.0;
// Below this |slip| the counter rule stops applying, so normal dynamics take
// over and a fresh slide can build in the steered direction (the hand-off).
const SLIP_CATCH_EPS = 0.05;
export { GRIP_SPEED, ALIGN_BASE, GRIP_HOLD, A_MAX, MAX_SLIP, SLIP_SCRUB, RECOVER_MULT, COUNTER_CATCH, SLIP_CATCH_EPS };

// ---- surface friction + braking load transfer (Sornette, exotype60) ----
// Option B: a traction coefficient f per surface. It scales ALL forces that
// stand on grip — accel, brake and the lateral grip. Low-f surfaces (grass,
// water) are grabbed less hard, harder to hold corners and harder to hold
// speed. Default 'track' = 1.0.
export const SURFACE_FRICTION = Object.freeze({ track: 1.0, grass: 0.75, water: 0.5 });
export function surfaceFriction(surface) { return SURFACE_FRICTION[surface] ?? 1.0; }

// Option A: under braking, weight transfers FORWARD, unloading the rear — the
// classic brake-in-turn slide. The available lateral grip drops by this
// factor, so the rear breaks loose earlier exactly where a driver struggles.
export const BRAKE_GRIP_MULT = 0.8;

export class Car {
  constructor(world, vehicle = VEHICLES[0]) {
    this.world = world;
    this.vehicle = vehicle;
    this.nos = new NOS();       // two charges per race (point 2)
    this.drift = 0;             // 0..1 current slide amount (point 5)
    this.velAngle = 0;          // velocity direction — where the car actually moves
    this.slip = 0;              // slip angle — the rear's break-loose (rad)
    this.braking = false;       // brake applied (rear lights) — point 6
    this.turnLeft = false;      // left turn signal held (X) — point 3
    this.turnRight = false;     // right turn signal held (V) — point 3
    this.flashTimer = 0;        // headlight flash remaining, s (C) — point 3
    this.reset();
  }

  setVehicle(vehicle) {
    this.vehicle = vehicle;
  }

  // Place the car at an arbitrary pose (checkpoint respawn after a crash).
  respawnAt(pose) {
    this.x = pose.x;
    this.y = pose.y;
    this.angle = pose.angle; // heading, radians (0 = +x)
    this.speed = 0;
    this.sinking = 0; // 0..1, set by the splash reset (the car slips under)
    this.knockX = 0;  // shove from a car bump (see bump.js), decays in update
    this.knockY = 0;
    this.drift = 0;
    this.slip = 0;
    this.velAngle = pose.angle; // velocity starts aligned with the heading
    this.braking = false;
    this.turnLeft = false;
    this.turnRight = false;
    this.flashTimer = 0;
  }

  reset() { this.respawnAt(this.world.carStart()); }

  // Restore the two NOS charges for a fresh race (called by main.js at start).
  resetNOS() { this.nos = new NOS(); }

  // Trigger the headlight flash for `duration` seconds (point 3, key C).
  flashHeadlights(duration = 1.2) { this.flashTimer = Math.max(this.flashTimer, duration); }

  get dirX() { return Math.cos(this.angle); }
  get dirY() { return Math.sin(this.angle); }

  // A rear-end shove (relayed 'push'): transient velocity along the collision
  // vector, added to the position integration and decaying exponentially.
  applyKnock(dirX, dirY, v) {
    this.knockX += dirX * v;
    this.knockY += dirY * v;
  }

  update(dt, drive, surface = 'track') {
    const s = this.vehicle.stats;
    const turbo = !!drive.turbo; // catching a car ahead (see turbo.js)
    const nos = this.nos.active; // NOS injection firing (see nos.js)
    const braking = drive.throttle < 0 && this.speed > 5; // forward + brake
    const friction = surfaceFriction(surface);
    // Round modifiers (idea 4, events.js) + draft (idea 3): pure multipliers,
    // derived from the race seed / situation. Absent or non-finite = neutral.
    const mods = drive.mods || null;
    const gripMult = mods && Number.isFinite(mods.gripMult) ? mods.gripMult : 1;
    const accelEventMult = mods && Number.isFinite(mods.accelMult) ? mods.accelMult : 1;
    const capMult = mods && Number.isFinite(mods.capMult) ? mods.capMult : 1;
    const dragMult = mods && Number.isFinite(mods.dragMult) ? mods.dragMult : 1;
    // Callers may omit steer (tests, AI): normalize once so undefined/NaN can
    // never leak into the slip model or the speed scrub below.
    const steer = Number.isFinite(drive.steer) ? drive.steer : 0;

    // ---- longitudinal (NOS multiplies the acceleration, point 2) ----
    const accelMult = (turbo ? TURBO_ACCEL_MULT : 1) * (nos ? NOS_ACCEL_MULT : 1);
    if (drive.throttle > 0) this.speed += s.accel * accelMult * accelEventMult * friction * dt;
    else if (drive.throttle < 0) this.speed -= s.brake * friction * dt;
    else this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), ROLL_FRICTION * dt);

    // Drag always opposes motion — but only at full strength under power or
    // braking. On lift-off it eases to COAST_DRAG so the car coasts on inertia
    // instead of being engine-braked; the brake is what sheds speed.
    const coasting = !(drive.throttle > 0) && !(drive.throttle < 0);
    // dragMult: the draft halves the drag rate while tucked behind a rival (idea 3).
    this.speed -= this.speed * (coasting ? COAST_DRAG : DRAG) * dragMult * dt;

    // ---- ceiling: NOS > turbo > stock (hard clamp — never overshoots) ----
    // The stock top is the car's ceiling (rebalanced to the old NOS level), so
    // it must hard-hold: a soft ease would let the strong launch settle the car
    // above the cap (the drag equilibrium sits over it). Boost caps hard-hold
    // too. The NOS cut-off is a deliberate drop to the stock ceiling.
    // capMult: the 'limiter cassé' event raises every ceiling by its share (idea 4).
    const cap = (nos ? s.nosCap : turbo ? s.maxSpeed * TURBO_MAX_MULT : s.maxSpeed) * capMult;
    if (this.speed > cap) this.speed = cap;
    else this.speed = clamp(this.speed, s.reverseMax, cap);

    // Drift costs momentum: the slide scrubs speed proportional to the slip
    // angle. This is the mastery loop — hold a big drift and pay for it in
    // speed; lift or counter-steer to keep the angle cheap.
    if (this.speed !== 0) {
      const scrub = SLIP_SCRUB * Math.min(1, Math.abs(this.slip) / MAX_SLIP);
      this.speed -= this.speed * scrub * dt;
    }

    // ---- steering: the front is always controllable (point 5) ----
    // The heading rotates with the wheel. There is no "steering loss" — the
    // slide is the rear breaking loose (velAngle lagging the heading), not a
    // loss of front authority. The low-speed ramp makes steering bite as the
    // car picks up speed; NOS still locks the wheel for a straight boost line.
    const grip = clamp(Math.abs(this.speed) / GRIP_SPEED, 0, 1) * (this.speed < 0 ? -1 : 1);
    this.angle += steer * s.turnRate * grip * (nos ? NOS_STEER_MULT : 1) * dt;

    // ---- drift: clean turning first, then the centrifugal force breaks the rear ----
    // The lateral force the turn demands (speed × steering rate) is compared to
    // the car's lateral grip. Below the grip, the velocity follows the nose —
    // normal turning, no slide. Above it — the centrifugal force of a sustained,
    // fast turn — the rear breaks loose and the slip angle grows with the excess.
    // Three things the player can feel and manage:
    //   · the car's grip      — a low-grip car hits the limit sooner (slides wide)
    //   · the throttle        — more power lowers the grip (more slide)
    //   · the speed           — the faster you go, the more force the turn demands
    // Lift off and the grip is restored — the car re-grips and straightens.
    const throttle = Math.max(0, drive.throttle || 0);
    const steerRate = Math.abs(steer) * s.turnRate * Math.abs(grip);
    const aDemand = Math.abs(this.speed) * steerRate;                       // u/s² — centrifugal force
    // Option B: surface friction scales the grip; Option A: braking unloads the
    // rear, shrinking the lateral budget so the rear breaks loose in the turn.
    // gripMult: the wet-road event shrinks the lateral budget, the grippy one grows it.
    const aAvail = A_MAX * (s.grip || 0.7) * friction * gripMult * (1 - 0.4 * throttle) * (braking ? BRAKE_GRIP_MULT : 1);  // u/s² — lateral grip
    // Doseable: slip scales with the excess up to MAX_SLIP, then FLATS — the
    // slide never runs away past a controllable angle (the old min(3,…) let
    // low-grip cars pin at ~60° of slip = ice, uncontrollable).
    const excess = Math.min(1, Math.max(0, (aDemand - aAvail) / aAvail));  // 0 = clean, 1 = full slide
    let targetSlip = excess * MAX_SLIP * (steer >= 0 ? 1 : -1);
    // Counter-steer catch: opposite lock against a significant slide pulls the
    // slip toward straight at COUNTER_CATCH× rate — that is the drift-control
    // skill. Once caught (|slip| under SLIP_CATCH_EPS) normal dynamics take
    // over and a fresh slide can build in the steered direction.
    const counter = steer !== 0 && Math.abs(this.slip) > SLIP_CATCH_EPS && this.slip * steer < 0;
    if (counter) targetSlip = 0;
    let alignRate = ALIGN_BASE * (s.grip || 0.7) * clamp(GRIP_HOLD / Math.max(this.speed, 1), 0, 1);
    // Asymmetric feel: recovering toward a smaller slip is slower than the
    // breakaway build-up — the slide persists until the player manages it.
    if (Math.abs(targetSlip) < Math.abs(this.slip)) alignRate *= RECOVER_MULT;
    if (counter) alignRate *= COUNTER_CATCH;
    // The slip angle is a state variable: it eases toward the target. In clean
    // turning the target is 0, so the velocity tracks the nose exactly — no slide.
    // In drift the target is the excess-based slip, so the rear breaks out.
    this.slip += (targetSlip - this.slip) * Math.min(1, alignRate * dt);
    this.velAngle = this.angle - this.slip;
    // slide amount for the painter / HUD (0..1), from the slip angle itself
    this.drift = Math.min(1, Math.abs(this.slip) / 0.5);
    if (this.drift < 0.001) this.drift = 0;

    // ---- knockback decay + integrate (move along the velocity direction) ----
    const decay = Math.exp(-dt / KNOCK_TAU); // the shove fades out quickly
    this.knockX *= decay;
    this.knockY *= decay;
    this.x += (Math.cos(this.velAngle) * this.speed + this.knockX) * dt;
    this.y += (Math.sin(this.velAngle) * this.speed + this.knockY) * dt;

    // ---- timers + light state for the painter ----
    this.nos.update(dt);
    if (this.flashTimer > 0) this.flashTimer = Math.max(0, this.flashTimer - dt);
    this.braking = braking;
  }

  // Heavy slowdown when off the road surface (grass, water, tunnel walls).
  applyOffRoad(dt) {
    const cap = Math.sign(this.speed) * Math.min(Math.abs(this.speed), 80);
    this.speed += (cap - this.speed) * Math.min(1, 5 * dt);
  }

  // Collision circles in world space. Long vehicles use two small circles
  // (nose + tail) so the hitbox follows their shape instead of one big blob.
  colliders() {
    const cos = Math.cos(this.angle), sin = Math.sin(this.angle);
    return this.vehicle.colliders.map((c) => ({
      x: this.x + c.dx * cos - c.dy * sin,
      y: this.y + c.dx * sin + c.dy * cos,
      r: c.r,
    }));
  }

  // Wheel contact points in world space, ordered front-left, front-right,
  // rear-left, rear-right (so 0&3 and 1&2 are the diagonal pairs).
  wheelContacts() {
    const cos = Math.cos(this.angle), sin = Math.sin(this.angle);
    return this.vehicle.wheelPts.map((w) => ({
      x: this.x + w.dx * cos - w.dy * sin,
      y: this.y + w.dx * sin + w.dy * cos,
    }));
  }

  // Rear-wheel world positions — where the drift smoke is emitted from.
  rearWheels() {
    const pts = this.wheelContacts();
    return [pts[2], pts[3]];
  }

  draw(ctx, now = 0) {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.angle);
    if (this.sinking > 0) { // going under: shrink and fade behind the splash
      const k = 1 - 0.65 * this.sinking;
      ctx.globalAlpha = Math.max(0, 1 - 1.15 * this.sinking);
      ctx.scale(k, k);
    }
    this.vehicle.draw(ctx, {
      braking: this.braking,
      turnLeft: this.turnLeft,
      turnRight: this.turnRight,
      flash: this.flashTimer > 0,
      nos: this.nos.active,
    }, now);
    ctx.restore();
  }
}
