import { lerp } from './utils.js';

// Idea 6: how much the camera pulls back at top speed (fraction of zoom lost).
export const ZOOM_SPEED_OUT = 0.12;

// Idée 10 (crash juice) : le shake n'est plus un jitter aléatoire par frame
// (un bourdonnement statique) mais une somme de sinusoïdes à fréquences
// incommensurables, amplitude façonnée en (shakeAmt/24)² — lisse, lisible,
// jamais nausea. shakeAmt garde sa sémantique historique : amplitude en px,
// plafonnée à 24, décroissance exponentielle.
const SHAKE_MAX = 24;
// Deux sinusoïdes par axe, fréquences sous 30 Hz (Nyquist à 60 fps) et
// incommensurables deux à deux : le motif ne se répète jamais visiblement.
const SHAKE_FREQS = [
  [13.7, 21.3], // x
  [17.9, 26.1], // y
];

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
    // Idée 2 (réglages) : multiplicateur global du shake (0..1, défaut 1).
    this.shakeScale = 1;
    // Idée 10 : horloge du shake + phases tirées au sort à chaque kick.
    this.shakeTime = 0;
    this._phases = SHAKE_FREQS.flat().map(() => Math.random() * Math.PI * 2);
  }

  // Called from main.js resize(): zoom out a touch on phones/tablets.
  setMobileZoom(z) {
    this.mobileZoom = z > 0 ? z : 1;
  }

  // Idée 2 (réglages) : intensité du shake en % (0..100, défaut 100).
  // 0 = plus aucun shake — le résiduel est aussi remis à zéro pour un retour
  // immédiat au lieu d'attendre la fin de la décroissance.
  setShakeScale(pct) {
    this.shakeScale = Math.max(0, Math.min(100, Number(pct) || 0)) / 100;
    if (this.shakeScale === 0) this.shakeAmt = 0;
  }

  snapTo(x, y) {
    this.x = x;
    this.y = y;
    this.shakeAmt = 0; // a teleport is not an impact: no residual shake
  }

  // Idea 7: kick the world (turbo launch, NOS injection, GO, crash). Capped so it can
  // never become nauseating; repeated kicks take the max, they don't stack.
  // Idée 10 : un kick qui remonte le shake tire de nouvelles phases — deux
  // impacts ne secouent jamais de la même façon.
  shake(amp) {
    const scaled = amp * this.shakeScale; // idée 2 : le réglage scale le kick
    const next = Math.min(SHAKE_MAX, Math.max(this.shakeAmt, scaled));
    if (next > this.shakeAmt) {
      this._phases = this._phases.map(() => Math.random() * Math.PI * 2);
    }
    this.shakeAmt = next;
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
      this.shakeTime += dt; // idée 10 : les sinusoïdes roulent sur cette horloge
    }
  }

  apply(ctx, width, height) {
    const z = this.zoom * this.mobileZoom;
    ctx.save();
    let ox = 0, oy = 0;
    if (this.shakeAmt > 0) { // idée 10 : shake sinusoïdal lisse, amplitude au carré
      const a = SHAKE_MAX * (this.shakeAmt / SHAKE_MAX) ** 2;
      const t = this.shakeTime;
      const [px0, px1, py0, py1] = this._phases;
      const [fx0, fx1] = SHAKE_FREQS[0];
      const [fy0, fy1] = SHAKE_FREQS[1];
      ox = a * (0.62 * Math.sin(t * fx0 + px0) + 0.38 * Math.sin(t * fx1 + px1));
      oy = a * (0.62 * Math.sin(t * fy0 + py0) + 0.38 * Math.sin(t * fy1 + py1));
    }
    ctx.translate(width / 2 + ox, height / 2 + oy);
    ctx.scale(z, z);
    ctx.translate(-this.x, -this.y);
  }

  restore(ctx) {
    ctx.restore();
  }
}
