// Particules de vitesse (idée 8 de update_amelioration.md) : streaks radiaux à
// grande vitesse (espace écran, autour du centre de la caméra) + bouffées de
// poussière hors-piste (espace monde, derrière les roues arrière). Logique de
// mise à jour pure — testable headless ; le dessin est du canvas pur.
//
// Les streaks naissent quand |speed| dépasse STREAK_SPEED_MIN × la vitesse de
// pointe d'origine : plus on va vite, plus ils sont nombreux et longs. La
// poussière ne pousse que hors route (herbe/eau), émise par les roues arrière.

const STREAK_MAX = 90;      // particules écran simultanées
const DUST_MAX = 140;       // bouffées monde simultanées
const STREAK_SPEED_MIN = 0.5; // fraction de la pointe d'origine avant streaks
const DUST_RATE = 30;       // bouffées/s à pleine vitesse hors-piste

export class SpeedFX {
  constructor() { this.reset(); }

  reset() {
    this.streaks = []; // { ang, r0, age, life } — polaires autour du centre écran
    this.dust = [];    // { x, y, vx, vy, r, age, life } — espace monde
    this._streakAcc = 0;
    this._dustAcc = 0;
  }

  // speedFrac : |speed| / vitesse de pointe d'origine (peut dépasser 1 en NOS/turbo).
  // offRoad : vrai quand la voiture est sur l'herbe/l'eau. rearWheels : [{x,y}×2] ou null.
  update(speedFrac, offRoad, dt, rearWheels) {
    if (!(dt > 0)) return;

    // ---- streaks : lignes radiales qui filent vers l'extérieur ----
    const over = Math.max(0, speedFrac - STREAK_SPEED_MIN);
    this._streakAcc += over * 160 * dt;
    while (this._streakAcc >= 1) {
      this._streakAcc -= 1;
      if (this.streaks.length < STREAK_MAX) {
        this.streaks.push({ ang: Math.random() * Math.PI * 2, r0: 0.16 + Math.random() * 0.34, age: 0, life: 0.22 + Math.random() * 0.3 });
      }
    }
    for (let i = this.streaks.length - 1; i >= 0; i--) {
      const s = this.streaks[i];
      s.age += dt;
      if (s.age >= s.life) this.streaks.splice(i, 1);
    }

    // ---- poussière : bouffées hors-piste derrière les roues arrière ----
    if (offRoad && rearWheels && speedFrac > 0.05) {
      this._dustAcc += DUST_RATE * Math.min(1, speedFrac) * dt;
      while (this._dustAcc >= 1) {
        this._dustAcc -= 1;
        if (this.dust.length < DUST_MAX) {
          const w = rearWheels[(Math.random() * rearWheels.length) | 0];
          const a = Math.random() * Math.PI * 2;
          const sp = 20 + Math.random() * 60;
          this.dust.push({ x: w.x, y: w.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 3 + Math.random() * 5, age: 0, life: 0.5 + Math.random() * 0.6 });
        }
      }
    }
    const damp = Math.exp(-3 * dt); // amorti indépendant du framerate
    for (let i = this.dust.length - 1; i >= 0; i--) {
      const p = this.dust[i];
      p.age += dt;
      if (p.age >= p.life) { this.dust.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= damp;
      p.vy *= damp;
    }
  }

  // Streaks en espace écran (appeler après camera.restore). w/h = taille du canvas.
  drawStreaks(ctx, w, h) {
    if (!this.streaks.length) return;
    const cx = w / 2, cy = h / 2;
    const maxR = Math.hypot(w, h) / 2;
    ctx.save();
    ctx.lineCap = 'round';
    for (const s of this.streaks) {
      const t = s.age / s.life;
      const r1 = (s.r0 + (1.25 - s.r0) * t) * maxR; // file vers l'extérieur
      const len = Math.min(90, 30 + 60 * t);          // s'allonge en filant
      const ca = Math.cos(s.ang), sa = Math.sin(s.ang);
      ctx.strokeStyle = `rgba(255,244,214,${(0.38 * (1 - t)).toFixed(3)})`;
      ctx.lineWidth = 1 + 2 * (1 - t);
      ctx.beginPath();
      ctx.moveTo(cx + ca * r1, cy + sa * r1);
      ctx.lineTo(cx + ca * (r1 + len), cy + sa * (r1 + len));
      ctx.stroke();
    }
    ctx.restore();
  }

  // Poussière en espace monde (appeler dans le bloc camera.apply).
  drawDust(ctx) {
    if (!this.dust.length) return;
    ctx.save();
    for (const p of this.dust) {
      const t = p.age / p.life;
      ctx.fillStyle = `rgba(138,115,85,${(0.4 * (1 - t)).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (1 + 1.6 * t), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
