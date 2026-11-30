// Headless playability test: a simple pursuit AI drives each generated track
// at full throttle, dodging obstacles reactively; crashes respawn the car on
// the centerline (like the in-game reset). Verifies every curve is drivable.
import { createWorld, pointAt } from '../src/world.js';
import { Car } from '../src/car.js';
import { getHitObstacle, isOffTrack } from '../src/collision.js';
import { circleVsCircle, circleVsBox } from '../src/utils.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function drive(seed, maxTime = 150) {
  const world = createWorld(seed);
  const car = new Car(world);
  const dt = 1 / 240;
  let t = 0, crashes = 0, offAccum = 0, curOff = 0, maxOffStreak = 0, steerSm = 0;
  let progress = 0; // furthest furthest-s reached — self-intersecting courses
  // make the local closest-point fall backwards (car on the wrong branch),
  // so the pursuit target anchors to this monotonic floor instead.

  while (t < maxTime) {
    const info = world.trackInfoAt(car.x, car.y);
    if (info.s >= world.finishS - 1) return { seed, ok: true, t, crashes };
    progress = Math.max(progress, info.s);

    // Pursuit target: a point ahead on the centerline...
    let tp = pointAt(world.cl, Math.min(progress + 260, world.finishS - 5));

    // ...shifted toward the free side of the nearest obstacle dead ahead —
    // the road is wide enough to pass on the far side, so aim there instead
    // of sliding along the rock's edge.
    const carR = Math.max(...car.colliders().map((c) => c.r));
    let bestD = Infinity, bestOb = null;
    for (const ob of world.obstacles) {
      const ox = ob.shape === 'circle' ? ob.x : ob.cx;
      const oy = ob.shape === 'circle' ? ob.y : ob.cy;
      const dx = ox - car.x, dy = oy - car.y;
      const d = Math.hypot(dx, dy);
      if (d < 260 && d > 0.001 && (dx * car.dirX + dy * car.dirY) / d > 0.1) {
        if (d < bestD) { bestD = d; bestOb = { ob, dx, dy, d }; }
      }
    }
    if (bestOb) {
      const { ob, dx, dy, d } = bestOb;
      // Lateral offset of the obstacle relative to the car's heading
      // (screen coords: heading angle a, perpendicular (-sin a, cos a)).
      const perpX = -Math.sin(car.angle), perpY = Math.cos(car.angle);
      const obstacleLateral = dx * perpX + dy * perpY;
      const halfW = info.section.width / 2 - carR - 10;
      const targetLateral = -Math.sign(obstacleLateral || 1) * halfW;
      // Shift the target point laterally along the car's heading.
      const tpAhead = Math.min(info.s + 120, world.finishS - 5);
      const tpBase = pointAt(world.cl, tpAhead);
      const tpPerp = { x: -Math.sin(tpBase.angle), y: Math.cos(tpBase.angle) };
      tp = {
        x: tpBase.x + tpPerp.x * targetLateral,
        y: tpBase.y + tpPerp.y * targetLateral,
        angle: tpBase.angle,
      };
    }

    let da = Math.atan2(tp.y - car.y, tp.x - car.x) - car.angle;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    // Smooth the steer command: a raw proportional gain on a fast-yawing
    // car oscillates and makes the pursuit loop unsettleable. Low-pass it so
    // the AI tracks the centerline cleanly instead of hunting around it.
    const steerTarget = clamp(da * 1.6, -1, 1);
    steerSm += (steerTarget - steerSm) * Math.min(1, dt * 6);
    const steer = steerSm;

    // A human brakes for a tight corner; an AI that floors the throttle
    // everywhere can never hold one — slow down when facing a sharp turn.
    const throttle = Math.abs(da) < 0.25 ? 1 : 0.3;

    car.update(dt, { throttle, steer });

    if (getHitObstacle(car, world.obstacles)) {
      crashes++;
      // Respawn on the centerline ahead of the crash. If that spot would land
      // inside an obstacle hitbox, skip further ahead — a centerline respawn
      // must never immediately re-crash into the obstacle just hit.
      const carR = Math.max(...car.colliders().map((c) => c.r));
      let rs = Math.min(info.s + 40, world.finishS - 5);
      let rp = pointAt(world.cl, rs);
      for (let i = 0; i < 6; i++) {
        const hit = world.obstacles.some((ob) => ob.shape === 'circle'
          ? circleVsCircle(ob.x, ob.y, ob.r, rp.x, rp.y, carR)
          : circleVsBox(ob.cx, ob.cy, ob.hx, ob.hy, ob.angle, rp.x, rp.y, carR));
        if (!hit) break;
        rs = Math.min(rs + 60, world.finishS - 5);
        rp = pointAt(world.cl, rs);
      }
      car.x = rp.x; car.y = rp.y; car.angle = rp.angle; car.speed = 120;
    }

    const inf2 = world.trackInfoAt(car.x, car.y);
    if (isOffTrack(inf2)) {
      car.applyOffRoad(dt);
      curOff += dt; offAccum += dt; maxOffStreak = Math.max(maxOffStreak, curOff);
    } else curOff = 0;

    t += dt;
  }
  return { seed, ok: false, t, crashes, reason: 'timeout', s: world.trackInfoAt(car.x, car.y).s };
}

const seeds = [42, 165, 203, 222, 274]; // previously problematic
for (let i = 1; i <= 35; i++) if (!seeds.includes(i)) seeds.push(i);

let fails = 0;
const times = [];
for (const seed of seeds) {
  const r = drive(seed);
  if (r.ok) {
    times.push(r.t);
    console.log(`seed ${String(seed).padEnd(4)} OK   t=${r.t.toFixed(1)}s crashes=${r.crashes}`);
  } else {
    fails++;
    console.log(`seed ${String(seed).padEnd(4)} FAIL ${r.reason} at s=${(r.s ?? 0).toFixed(0)}/${createWorld(seed).finishS} crashes=${r.crashes}`);
  }
}
times.sort((a, b) => a - b);
console.log(`\n${seeds.length - fails}/${seeds.length} completed; time p50=${times[Math.floor(times.length / 2)]?.toFixed(1)}s max=${times[times.length - 1]?.toFixed(1)}s`);
