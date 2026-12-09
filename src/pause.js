// Pause de course (idée 1 du plan d'action). Logique de décision pure, testable
// headless : main.js possède le gel de simulation et l'overlay ; ce module possède
// la machine à états — quand la pause s'active, se désactive, et ce qu'elle gèle.
//
// Design : la pause ne vit que pendant la phase 'racing'. La garde anti-fuite
// (guard) la relâche dès que la phase change, pour qu'elle ne se propage jamais à
// la manche suivante. La reprise (Échap/P) est toujours permitte ; l'entrée en
// pause exige une voiture vivante en course. L'abandon (G) ne marche qu'en pause.

export class Pause {
  constructor() {
    this.on = false; // pause active ?
  }

  // En pause : Échap/P reprend — toujours, même si la voiture n'est plus « vivante ».
  // Renvoie true si la pause vient d'être levée.
  resume(escOrP) {
    if (this.on && escOrP) { this.on = false; return true; }
    return false;
  }

  // Hors pause : Échap/P entre en pause, seulement en 'racing' avec une voiture
  // vivante. Renvoie true si la pause vient de s'activer.
  hold(phase, playing, escOrP) {
    if (!this.on && escOrP && phase === 'racing' && playing) { this.on = true; return true; }
    return false;
  }

  // G pendant la pause : abandon de la manche. Renvoie true si on était en pause.
  abandon() {
    const was = this.on;
    this.on = false;
    return was;
  }

  // La simulation (physique, chrono, snapshots réseau) n'avance que hors pause.
  get steps() { return !this.on; }

  // Relâche la pause sans condition (changement de manche / retour garage).
  reset() { this.on = false; }

  // Garde anti-fuite : la pause ne survit pas hors de 'racing'. Renvoie true si
  // elle vient d'être relâchée.
  guard(phase) {
    if (this.on && phase !== 'racing') { this.on = false; return true; }
    return false;
  }
}

// Idée M1 : menu pause navigable au curseur (moule SettingsMenu). La machine à
// états (Pause) ci-dessus reste la référence pour on/off/guard/steps ; ce module
// ajoute la navigation (curseur ↑↓, validation Entrée/Space) et résout l'action
// de l'item focalisé. Échap/P reste « reprendre » direct, G/O restent des
// raccourcis quitte/options — la sim reste gelée tant que Pause.on est vrai.
export const PAUSE_ITEMS = {
  solo: [
    { action: 'resume', label: 'REPRENDRE' },
    { action: 'options', label: 'OPTIONS' },
    { action: 'quit', label: 'QUITTER VERS LE GARAGE' },
  ],
  mp: [
    { action: 'resume', label: 'REPRENDRE' },
    { action: 'options', label: 'OPTIONS' },
    { action: 'quit', label: 'ABANDONNER LA MANCHE' },
  ],
};

export class PauseMenu {
  constructor(mode = 'solo') {
    this.mode = mode; // 'solo' | 'mp' — seul le libellé de l'item « quitter » change
    this.cursor = 0;
  }

  get items() { return PAUSE_ITEMS[this.mode] || PAUSE_ITEMS.solo; }

  reset() { this.cursor = 0; }

  get item() { return this.items[this.cursor]; }

  move(dy) {
    const n = this.items.length;
    this.cursor = (this.cursor + dy + n) % n;
  }

  // Une frame de navigation : ↑ ↓ déplacent le curseur, Entrée/Space valide l'item
  // focalisé, Échap/P reprend direct, G quitte, O ouvre les options. Renvoie
  // l'action ('resume' | 'options' | 'quit') ou null si aucune touche active.
  update(input) {
    if (input.wasPressed('ArrowUp')) this.move(-1);
    if (input.wasPressed('ArrowDown')) this.move(1);
    if (input.wasPressed('Enter') || input.wasPressed('Space')) return this.item.action;
    if (input.wasPressed('Escape') || input.wasPressed('KeyP')) return 'resume';
    if (input.wasPressed('KeyG')) return 'quit';
    if (input.wasPressed('KeyO')) return 'options';
    return null;
  }
}
