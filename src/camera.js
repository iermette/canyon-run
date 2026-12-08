import { lerp } from './utils.js';

// Idea 6: how much the camera pulls back at top speed (fraction of zoom lost).
export const ZOOM_SPEED_OUT = 0.12;

// Smoothly follows the car, keeping it centered with a look-ahead in the
// direction of travel (so the road ahead stays visible while driving fast).
export class Camera {
  constructor() {
    this.x = 0;
    this.y = 0;
    this.zoom = 1;
    // Mobile zoom-out: on small/touch screens the world is drawn slightly
    // smaller so obstacles become visible earlier (more reaction time).
    this.mobileZoom = 1;
    // Idea 7: screen shake — decays exponentially after a kick.
    this.shakeAmt = 0;
  }

  // Called from main.js resize(): zoom out a touch on phones/tablets.
  setMobileZoom(z) {
    this.mobileZoom = z > 0 ? z : 1;
  }

  snapTo(x, y) {
    this.x = x;
    this.y = y;
    this.shakeAmt = 0; // a teleport is not an impact: no residual shake
  }

  // Idea 7: kick the world (turbo launch, NOS injection, GO). Capped so it can
  // never become nauseating; repeated kicks take the max, they don't stack.
  shake(amp) {
    this.shakeAmt = Math.min(24, Math.max(this.shakeAmt, amp));
  }

  update(dt, car) {
    const lead = Math.max(-120, Math.min(320, car.speed)) * 0.4;
    const tx = car.x + car.dirX * lead;
    const ty = car.y + car.dirY * lead;
    // teleport if the car was reset far away
    if (Math.hypot(tx - this.x, ty - this.y) > 900) {
      this.snapTo(tx, ty);
      return;
    }
    const k = 1 - Math.exp(-5 * dt); // frame-rate independent smoothing
    this.x = lerp(this.x, tx, k);
    this.y = lerp(this.y, ty, k);
    // Idea 6: dynamic zoom — the faster you go, the further back the camera
    // pulls. Eased exponentially so gear changes never snap.
    const top = (car.vehicle && car.vehicle.stats.topSpeed) || 400;
    const f = Math.min(1, Math.abs(car.speed) / Math.max(1, top));
    this.zoom += ((1 - ZOOM_SPEED_OUT * f) - this.zoom) * (1 - Math.exp(-3 * dt));
    // Idea 7: shake decays exponentially (~0.6s to settle).
    if (this.shakeAmt > 0) {
      this.shakeAmt *= Math.exp(-5 * dt);
      if (this.shakeAmt < 0.2) this.shakeAmt = 0;
    }
  }

  apply(ctx, width, height) {
    const z = this.zoom * this.mobileZoom;
    ctx.save();
    let ox = 0, oy = 0;
    if (this.shakeAmt > 0) { // idea 7: the whole world jitters on impacts
      ox = (Math.random() * 2 - 1) * this.shakeAmt;
      oy = (Math.random() * 2 - 1) * this.shakeAmt;
    }
    ctx.translate(width / 2 + ox, height / 2 + oy);
    ctx.scale(z, z);
    ctx.translate(-this.x, -this.y);
  }

  restore(ctx) {
    ctx.restore();
  }
}
