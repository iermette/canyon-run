// M2 : auto-répétition « maintien » pour les surfaces de navigation (garage,
// circuitmenu, settings). Tenir une touche enchaîne les pas au lieu de masher.
//
// Contrat (PLAN_MENU.md M2) : un appui simple = exactement 1 pas (front
// `wasPressed`, inchangé) ; un maintien d'1 s ≈ 7 pas (1 initial + 6
// répétitifs). Le premier répétitif tombe après `delay` ms, puis un pas tous
// les `rate` ms.
//
// `input.isDown` est appelé de façon défensive : les faux inputs des tests
// n'exposent que `wasPressed` (pas `isDown`), donc sans la méthode on retombe
// sur le seul front (pas de repeat). L'`Input` réel possède `isDown`, donc le
// jeu répète réellement.

export const REPEAT_DELAY = 350; // ms tenus avant le 1er répétitif
export const REPEAT_RATE = 110;  // ms entre deux répétitifs ensuite

// Fonction pure : combien de répétitions sont dues après un maintien de
// `tenuMs`. 0 avant le premier répétitif, puis 1 + ⌊(tenu − delay) / rate⌋.
// tenu=350 → 1 ; tenu=460 → 2 ; tenu=1000 → 6 (soit 6 repeats + 1 initial = 7).
export function shouldRepeat(tenuMs, delay = REPEAT_DELAY, rate = REPEAT_RATE) {
  if (tenuMs < delay) return 0;
  return 1 + Math.floor((tenuMs - delay) / rate);
}

// Suit le maintien d'UNE action de nav (un ou plusieurs codes). `step(now, down)`
// est appelé chaque frame : il démarre le Chrono au 1er frame tenu (et rend 0 —
// le pas initial vient du front `wasPressed`), puis rend le nombre de NOUVEAUX
// répétitifs dus depuis le dernier appel. Relâcher remet à zéro.
export class RepeatTracker {
  constructor() {
    this.active = false; // l'action est-elle tenue actuellement ?
    this.since = 0;      // instant du 1er frame tenu (ms)
    this.emitted = 0;    // répétitions déjà rendues pour ce maintien
  }

  step(now, down) {
    if (!down) { this.active = false; this.emitted = 0; return 0; }
    if (!this.active) { this.active = true; this.since = now; this.emitted = 0; return 0; }
    const total = shouldRepeat(now - this.since);
    const fresh = total - this.emitted;
    this.emitted = total;
    return fresh > 0 ? fresh : 0;
  }

  reset() { this.active = false; this.since = 0; this.emitted = 0; }
}

// Un pas de nav = front (1er appui, `wasPressed`) + répétitions (`isDown`).
// `codes` = les touches qui déclenchent l'action (ex. ['ArrowDown', 'KeyS']).
// Rend le nombre total de pas à émettre ce tour-ci (0 = rien). Le front est
// compté une fois même si plusieurs codes sont pressés (moule de l'ancienne
// chaîne `wasPressed(a) || wasPressed(b)`).
export function holdSteps(tracker, input, now, codes) {
  let front = 0;
  for (const c of codes) { if (input.wasPressed(c)) { front = 1; break; } }
  let down = false;
  if (input.isDown) { for (const c of codes) { if (input.isDown(c)) { down = true; break; } } }
  return front + tracker.step(now, down);
}
