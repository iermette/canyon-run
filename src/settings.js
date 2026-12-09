// Idée 2 (réglages) : valeurs persistées + modèle de menu pur.
import { RepeatTracker, holdSteps } from './repeat.js';
// Le store suit le motif de RecordsStore : stockage injectable (localStorage
// dans le navigateur, null en test headless), JSON + clamp, save à chaque set.
// Toutes les valeurs sont des pourcentages 0..100. shakeScale = 0 supprime le
// tremblement caméra, flashScale = 0 supprime les flashs (WCAG 2.3.1).
export const SETTINGS_KEY = 'canyon.settings.v1';
export const SETTINGS_STEP = 10; // % par appui sur ← / →
export const SETTINGS_DEFAULTS = { titleVolume: 100, engineVolume: 100, shakeScale: 100, flashScale: 100 };
export const SETTINGS_ITEMS = [
  { key: 'titleVolume', label: 'Volume musique' },
  { key: 'engineVolume', label: 'Volume moteur' },
  { key: 'shakeScale', label: 'Tremblement caméra' },
  { key: 'flashScale', label: 'Flashs (accessibilité)' },
  // M9 : 5e item — une action (pas un réglage %). Entrée dessus → reset aux défauts.
  { key: 'reset', label: 'Réinitialiser les réglages', action: 'reset' },
];

const clampPct = (v) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));

export class SettingsStore {
  constructor(storage = null, key = SETTINGS_KEY) {
    this.storage = storage;
    this.key = key;
    this.values = { ...SETTINGS_DEFAULTS };
    this._load();
  }

  _load() {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return;
      const saved = JSON.parse(raw);
      for (const { key } of SETTINGS_ITEMS) {
        if (saved && key in saved) this.values[key] = clampPct(saved[key]);
      }
    } catch { /* JSON corrompu : on garde les valeurs par défaut */ }
  }

  _save() {
    if (!this.storage) return;
    try { this.storage.setItem(this.key, JSON.stringify(this.values)); } catch { /* quota / mode privé */ }
  }

  get(k) { return this.values[k]; }

  set(k, v) {
    if (!(k in this.values)) return;
    this.values[k] = clampPct(v);
    this._save();
  }

  // dir : +1 / −1 — un pas sur la valeur courante, borné 0..100.
  adjust(k, dir) { this.set(k, this.values[k] + dir * SETTINGS_STEP); }

  // M9 : retour aux défauts — réécrit SETTINGS_DEFAULTS dans les valeurs ET la
  // persistance, pour que le menu relise/affiche aussitôt l'état remis à zéro.
  resetValues() {
    for (const k of Object.keys(SETTINGS_DEFAULTS)) this.values[k] = SETTINGS_DEFAULTS[k];
    this._save();
  }
}

// Modèle de menu pur : curseur sur SETTINGS_ITEMS, ←/→ règle la valeur de
// l'item courant (via le store si fourni — sinon le menu est inerte en écriture).
// update(input) consomme les fronts clavier/gamepad d'une frame (l'Input du jeu
// ou un fake {wasPressed} en test) et retourne 'back' (fermer), 'reset' (M9 :
// item « Réinitialiser ») ou 'sample' (M9 : échantillon d'un item volume).
export class SettingsMenu {
  constructor(store = null) {
    this.store = store;
    this.cursor = 0;
    // M2 : auto-répétition — curseur (↑/↓) et valeur (←/→).
    this._repCursorUp = new RepeatTracker();
    this._repCursorDown = new RepeatTracker();
    this._repAdjustL = new RepeatTracker();
    this._repAdjustR = new RepeatTracker();
  }

  reset() { this.cursor = 0; }

  get item() { return SETTINGS_ITEMS[this.cursor]; }

  move(dy) {
    const n = SETTINGS_ITEMS.length;
    // Formule robuste : dy peut dépasser ±n (burst de repeat) sans modulo négatif.
    this.cursor = ((this.cursor + dy) % n + n) % n;
  }

  adjust(dir) {
    if (this.store) this.store.adjust(this.item.key, dir);
  }

  value() { return this.store ? this.store.get(this.item.key) : null; }

  // Lignes pour le rendu : [{label, value}] — la valeur formatée en % (l'overlay
  // de main.js n'a qu'à dessiner, pas recalculer).
  rows() {
    // M9 : l'item « Réinitialiser » est une action, pas un réglage — pas de valeur %.
    return SETTINGS_ITEMS.map((it) => ({
      label: it.label,
      value: it.action ? '' : `${this.store ? this.store.get(it.key) : 0}%`,
    }));
  }

  // Une frame de navigation : ↑ ↓ déplacent le curseur, ← → règlent la valeur de
  // l'item sous le curseur. Échap ferme ; Entrée est contextuelle (M9 — voir plus bas).
  update(input, now = performance.now()) {
    // M2 : auto-répétition — tenir ↑/↓ déplace le curseur, ←/→ règle la valeur.
    // Le front `wasPressed` reste inchangé ; `isDown` (défensif) alimente le repeat.
    const upSteps = holdSteps(this._repCursorUp, input, now, ['ArrowUp']);
    const downSteps = holdSteps(this._repCursorDown, input, now, ['ArrowDown']);
    const leftSteps = holdSteps(this._repAdjustL, input, now, ['ArrowLeft']);
    const rightSteps = holdSteps(this._repAdjustR, input, now, ['ArrowRight']);
    if (upSteps > 0) this.move(-upSteps);
    if (downSteps > 0) this.move(downSteps);
    if (leftSteps > 0) this.adjust(-leftSteps);
    if (rightSteps > 0) this.adjust(rightSteps);
    // M9 : Entrée contextuelle. La manette n'a pas de bouton retour (A = confirmer),
    // donc Entrée/A reste la voie de sortie par défaut : sur un item sans action
    // dédiée elle ferme ; sur « Réinitialiser » elle reset ; sur un volume elle joue
    // un échantillon (~1 s) via le chemin audio existant.
    if (input.wasPressed('Escape')) return 'back';
    if (input.wasPressed('Enter')) {
      const it = this.item;
      if (it && it.action === 'reset') return 'reset';
      if (it && (it.key === 'titleVolume' || it.key === 'engineVolume')) return 'sample';
      return 'back';
    }
    return null;
  }
}
// M9 : échantillon de test (~1 s) d'un item volume via le chemin audio existant.
// `bundle` = { engine, music } — EngineAudio / TitleMusic réels côté jeu, ou un
// faux à `playSample()` espion en test. Logique pure : elle ne fait que router
// vers le bon canal, sans importer le WebAudio (le module reste testable headless).
export function playItemSample(item, bundle) {
  if (!item || !bundle) return false;
  if (item.key === 'engineVolume') {
    if (bundle.engine) { bundle.engine.playSample(); return true; }
    return false;
  }
  if (item.key === 'titleVolume') {
    if (bundle.music) { bundle.music.playSample(); return true; }
    return false;
  }
  return false; // shake/flash/reset : pas d'échantillon
}
