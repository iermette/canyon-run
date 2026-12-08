// Style score (idées 1+2 de update_amelioration.md) : chaînes de drift avec
// multiplicateur de combo + bonus near-miss. Machine à états pure — testable
// headless comme le reste (dt injecté, aucun DOM ni timer).
//
// Drift : tant que la queue glisse (|slip| au-dessus du seuil, voiture en
// mouvement), des points s'accumulent à BASE_RATE × combo. Plus la chaîne de
// glissades est continue, plus le combo monte (+1 tous les COMBO_STEP secondes,
// plafonné à MAX_COMBO). Chaîne interrompue (grip retrouvée pendant
// CHAIN_GRACE secondes) → le combo retombe à ×1.
// Near-miss : frôler un obstacle sans le toucher donne un bonus flat.
// En fin de course, le score se convertit en charges NOS pour la manche
// suivante (NOS_PER_SCORE points = +1 charge, plafonné à MAX_NOS_BONUS).

export const SLIP_MIN = 0.10;        // rad — en dessous, les pneus gripent, pas de glisse
export const SPEED_MIN = 60;         // u/s — aucun point au trot
export const BASE_RATE = 260;        // pts/s à combo ×1 et glisse pleine
export const COMBO_STEP = 1.6;       // secondes de drift continu par +1 de combo
export const MAX_COMBO = 8;
export const CHAIN_GRACE = 1.1;      // s sans glisse avant que la chaîne ne casse
export const NEAR_MISS_POINTS = 150; // bonus flat par obstacle frôlé
export const NOS_PER_SCORE = 4000;   // pts → +1 charge NOS pour la manche suivante
export const MAX_NOS_BONUS = 2;

export class DriftScore {
  constructor() { this.reset(); }

  reset() {
    this.score = 0;        // points de style cumulés sur la manche
    this.combo = 1;        // multiplicateur de chaîne courant
    this.bestCombo = 1;    // meilleur multiplicateur de la manche
    this.chainTime = 0;    // durée de glisse continue dans la chaîne courante
    this.gapTime = 0;      // s depuis la dernière glisse (minuteur de rupture)
    this.nearMisses = 0;   // obstacles frôlés sur la manche
    this.sliding = false;  // la queue glissait-elle à la dernière mise à jour ?
  }

  // Appeler chaque frame pendant la course. `car` fournit slip + speed.
  update(car, dt) {
    if (!(dt > 0)) return;
    const sliding = Math.abs(car.slip) > SLIP_MIN && Math.abs(car.speed) > SPEED_MIN;
    this.sliding = sliding;
    if (sliding) {
      this.chainTime += dt;
      this.gapTime = 0;
      this.combo = Math.min(MAX_COMBO, 1 + Math.floor(this.chainTime / COMBO_STEP));
      // Le taux suit l'ampleur de la glisse et la vitesse : un gros drift rapide
      // rapporte plus qu'un patinage mou.
      const slideF = Math.min(1, Math.abs(car.slip) / 0.35); // 0..MAX_SLIP-ish
      const spdF = 0.5 + 0.5 * Math.min(1.5, Math.abs(car.speed) / 400);
      this.score += BASE_RATE * this.combo * (0.35 + 0.65 * slideF) * spdF * dt;
    } else if (this.chainTime > 0) {
      // Chaîne interrompue : après le délai de grâce, le combo retombe à ×1.
      this.gapTime += dt;
      if (this.gapTime >= CHAIN_GRACE) {
        this.chainTime = 0;
        this.combo = 1;
        this.gapTime = 0;
      }
    }
    if (this.combo > this.bestCombo) this.bestCombo = this.combo;
  }

  // Bonus near-miss (idée 2) : points flat, comptés un par passage.
  addNearMiss() {
    this.score += NEAR_MISS_POINTS;
    this.nearMisses += 1;
  }

  // Charges NOS gagnées en fin de manche pour la suivante (idée 1).
  nosBonus() {
    return Math.min(MAX_NOS_BONUS, Math.floor(this.score / NOS_PER_SCORE));
  }
}
