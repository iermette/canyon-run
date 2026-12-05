// Tire smoke + skid marks for the player's car — world-space visual feedback
// that makes the break-loose point readable (a drift you can SEE is a drift you
// can master). Local only: remote cars don't emit FX (no network state for it).

const SMOKE_MAX = 240;        // particle cap
const MARK_MAX = 600;         // skid-segment cap (oldest dropped)
const MARK_LIFE = 6.0;        // seconds until a mark has fully faded
const DRIFT_MIN = 0.12;       // car.drift threshold before tires smoke/marker
const SPEED_MIN = 45;         // no marks when nearly stopped

export class DriftFX {
  constructor() { this.reset(); }

  reset() {
    this.smoke = [];          // {x, y, vx, vy, r, age, life}
    this.marks = [];          // {x1, y1, x2, y2, age} — chronological order
    this._spawnAcc = 0;
    this._lastRear = null;    // rear-wheel contact points from the previous frame
  }

  update(car, dt) {
    if (!(dt > 0)) return;
    const drifting = car.drift > DRIFT_MIN && Math.abs(car.speed) > SPEED_MIN;
    const rear = car.rearWheels(); // [{x,y} ×2: RL, RR] — the rear axle pair

    // ---- skid marks: one segment per rear wheel while sliding ----
    if (drifting && this._lastRear) {
      for (const i of [0, 1]) {
        const a = this._lastRear[i], b = rear[i];
        const dx = b.x - a.x, dy = b.y - a.y;
        if (dx * dx + dy * dy > 4) { // skip sub-2px jitter segments
          this.marks.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, age: 0 });
        }
      }
      while (this.marks.length > MARK_MAX) this.marks.shift();
    }
    this._lastRear = drifting ? rear : null;

    // ---- smoke: spawn rate proportional to the slide amount ----
    if (drifting) {
      this._spawnAcc += car.drift * 70 * dt; // particles/s at full drift
      const dir = car.velAngle;               // where the car actually moves
      const bx = Math.cos(dir), by = Math.sin(dir);
      while (this._spawnAcc >= 1) {
        this._spawnAcc -= 1;
        if (this.smoke.length >= SMOKE_MAX) break;
        const w = rear[(Math.random() * 2) | 0]; // one of the two rear wheels
        const sp = 15 + Math.random() * 35;            // drifts back along travel
        this.smoke.push({
          x: w.x + (Math.random() - 0.5) * 8,
          y: w.y + (Math.random() - 0.5) * 8,
          vx: -bx * sp + (Math.random() - 0.5) * 30,
          vy: -by * sp + (Math.random() - 0.5) * 30,
          r: 3 + Math.random() * 4,
          age: 0,
          life: 0.5 + Math.random() * 0.5,
        });
      }
    } else {
      this._spawnAcc = 0;
    }

    // ---- age everything in place (no per-frame allocation) ----
    let w = 0;
    for (let i = 0; i < this.marks.length; i++) {
      const m = this.marks[i];
      m.age += dt;
      if (m.age < MARK_LIFE) this.marks[w++] = m;
    }
    this.marks.length = w;

    w = 0;
    for (let i = 0; i < this.smoke.length; i++) {
      const p = this.smoke[i];
      p.age += dt;
      if (p.age >= p.life) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - Math.min(1, 2.5 * dt); // smoke hangs, then fades
      p.vy *= 1 - Math.min(1, 2.5 * dt);
      this.smoke[w++] = p;
    }
    this.smoke.length = w;
  }

  // Dark rubber lines on the road — drawn UNDER the cars.
  drawMarks(ctx) {
    const n = this.marks.length;
    if (!n) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = '#171210'; // rubber: dark lines on the road
    for (let i = 0; i < n; i++) {
      const m = this.marks[i];
      const a = 1 - m.age / MARK_LIFE;
      if (a <= 0) continue;
      ctx.globalAlpha = a * 0.65;
      ctx.beginPath();
      ctx.moveTo(m.x1, m.y1);
      ctx.lineTo(m.x2, m.y2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Billowing tire smoke — drawn OVER the car so it reads as depth.
  drawSmoke(ctx) {
    const n = this.smoke.length;
    if (!n) return;
    ctx.save();
    ctx.fillStyle = '#cfc9c2'; // warm light gray on dark asphalt
    for (let i = 0; i < n; i++) {
      const p = this.smoke[i];
      const t = p.age / p.life; // 0..1
      ctx.globalAlpha = (1 - t) * 0.38;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (1 + 2.4 * t), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
