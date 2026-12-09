import { circleVsCircle, circleVsBox, clamp } from './utils.js';

// Returns the first obstacle hit by any of the vehicle's collision circles, or null.
export function getHitObstacle(car, obstacles) {
  const hits = car.colliders();
  for (const ob of obstacles) {
    for (const c of hits) {
      if (ob.shape === 'circle') {
        if (circleVsCircle(c.x, c.y, c.r, ob.x, ob.y, ob.r)) return ob;
      } else { // oriented box (barrier aligned with the track)
        if (circleVsBox(ob.cx, ob.cy, ob.hx, ob.hy, ob.angle, c.x, c.y, c.r)) return ob;
      }
    }
  }
  return null;
}

// True when the car is off the drivable road surface.
export function isOffTrack(info) {
  return info.dist > info.section.width / 2 + 10;
}

const DRY = Object.freeze({ wet: 0, sunk: false });

// Water rule: how many of the four wheels touch the drink, and whether the car
// is sunk. One wheel over the shoulder is survivable (you can claw back onto
// the deck); two diagonally opposite ones means the car went in — plouf!
// Near-miss detection (idea 2): obstacles grazed WITHOUT being touched — the
// gap between the obstacle and the car's hitbox is within NEAR_MISS_PAD. Handles
// both obstacle shapes (circle, oriented box). Returns the list of obstacle
// indices grazed this frame; main.js turns each into style points with a
// per-obstacle cooldown.
export const NEAR_MISS_PAD = 46; // extra reach beyond the collision radius (u)
export function nearMissHits(car, obstacles) {
  const hits = [];
  if (!obstacles || !obstacles.length) return hits;
  const cols = car.colliders();
  for (let i = 0; i < obstacles.length; i++) {
    const ob = obstacles[i];
    let grazed = false;
    if (ob.shape === 'circle') {
      // Cheap reject first: bounding box of the car's colliders + pad.
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const c of cols) {
        if (c.x - c.r < minX) minX = c.x - c.r;
        if (c.y - c.r < minY) minY = c.y - c.r;
        if (c.x + c.r > maxX) maxX = c.x + c.r;
        if (c.y + c.r > maxY) maxY = c.y + c.r;
      }
      const pad = NEAR_MISS_PAD + ob.r;
      if (ob.x < minX - pad || ob.x > maxX + pad || ob.y < minY - pad || ob.y > maxY + pad) continue;
      for (const c of cols) {
        const d = Math.hypot(ob.x - c.x, ob.y - c.y);
        if (d <= c.r + ob.r + NEAR_MISS_PAD && d > c.r + ob.r) { grazed = true; break; }
      }
    } else {
      // Oriented box barrier: distance from each collider's centre to the box.
      const cos = Math.cos(-ob.angle), sin = Math.sin(-ob.angle);
      for (const c of cols) {
        const dx = c.x - ob.cx, dy = c.y - ob.cy;
        const lx = dx * cos - dy * sin, ly = dx * sin + dy * cos; // box-local
        const qx = clamp(lx, -ob.hx, ob.hx), qy = clamp(ly, -ob.hy, ob.hy);
        const d = Math.hypot(lx - qx, ly - qy); // centre → point le plus proche de la boîte
        if (d <= c.r + NEAR_MISS_PAD && d > c.r) { grazed = true; break; }
      }
    }
    if (grazed) hits.push(i);
  }
  return hits;
}

// Idée 7 : canettes NOS ramassées au passage — renvoie les indices des canettes
// touchées par un des cercles de collision du véhicule. Les canettes déjà
// ramassées sont ignorées ; le flag taken est posé par main.js (+1 charge,
// popup). Pur : aucun effet de bord.
export function pickupsHit(pickups, car) {
  const hits = [];
  if (!pickups || !pickups.length) return hits;
  const cols = car.colliders();
  for (let i = 0; i < pickups.length; i++) {
    const p = pickups[i];
    if (p.taken) continue;
    for (const c of cols) {
      if (circleVsCircle(c.x, c.y, c.r, p.x, p.y, p.r)) { hits.push(i); break; }
    }
  }
  return hits;
}

export function waterContact(car, world) {
  const w = world.water;
  const reach = 80; // wider than any vehicle: skip the point tests when far away
  if (car.x < w.x - reach || car.x > w.x + w.w + reach ||
      car.y < w.y - reach || car.y > w.y + w.h + reach) return DRY;

  const wet = car.wheelContacts().map((p) => world.inWater(p.x, p.y));
  return {
    wet: wet.filter(Boolean).length,
    sunk: (wet[0] && wet[3]) || (wet[1] && wet[2]), // front-left & rear-right, or front-right & rear-left
  };
}
