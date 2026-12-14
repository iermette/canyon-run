// Idée 2 (réglages) + H3/H4 (PLAN_HUB) : valeurs persistées + modèle pur d'un menu
// graphique sectionné (AUDIO / VISUEL / JEU) — sliders cliquables, boutons −/+,
// vrais boutons « Réinitialiser » / « Retour ».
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

// H4 : les 5 items existants portés dans 3 sections — ordre dans une section =
// ordre dans SETTINGS_ITEMS. JEU : reset seul, place pour les futures options
// de jeu (fantôme, minimap, aides de conduite…).
export const SETTINGS_SECTIONS = [
  { id: 'audio', label: 'AUDIO', items: ['titleVolume', 'engineVolume'] },
  { id: 'visuel', label: 'VISUEL', items: ['shakeScale', 'flashScale'] },
  { id: 'jeu', label: 'JEU', items: ['reset'] },
];

// H4 : à quelle section appartient une clé (fonction pure — tests + menu).
export function sectionOf(key) {
  return SETTINGS_SECTIONS.find((s) => s.items.includes(key)) || null;
}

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

// H3 : zones cliquables de l'overlay options — géométrie pure partagée entre le
// rendu (main.js dessine aux mêmes coordonnées) et le hit-test
// (SettingsMenu.handleClick). Coordonnées logiques du canvas (pixels CSS — même
// convention que circuitmenu.js). Chaque ligne = ligne label/valeur puis une
// ligne de contrôle [−] [piste] [+] [valeur %] ; onglets en haut (H4),
// « Retour » toujours en bas du panneau, « Réinitialiser » seulement en JEU.
export function settingsZones(w, h, sectionIdx = 0) {
  const sec = SETTINGS_SECTIONS[sectionIdx] || SETTINGS_SECTIONS[0];
  const pw = Math.min(w * 0.92, 560); // largeur du panneau
  const px = (w - pw) / 2;
  const py = h * 0.2;
  const ph = h * 0.66;
  const pad = Math.min(pw * 0.05, 20);
  const tabH = Math.max(30, h * 0.055);
  const tabGap = Math.min(pw * 0.03, 12);
  const tabW = (pw - pad * 2 - tabGap * (SETTINGS_SECTIONS.length - 1)) / SETTINGS_SECTIONS.length;
  const tabs = SETTINGS_SECTIONS.map((s, i) => ({
    x: px + pad + i * (tabW + tabGap), y: py + pad * 0.7, w: tabW, h: tabH, section: i,
  }));
  const fs = Math.max(13, Math.min(w * 0.028, h * 0.034)); // même fs que l'overlay actuel
  const labelH = Math.round(fs * 1.5);
  const btn = Math.max(30, Math.min(h * 0.06, 38));
  const rowH = labelH + btn + Math.min(h * 0.02, 10);
  const rowTop = py + pad * 0.7 + tabH + Math.min(h * 0.03, 16);
  const valW = Math.min(pw * 0.16, 72);
  const plusX = px + pw - pad - valW - 10 - btn;
  const trackX = px + pad + btn + 10;
  const trackW = plusX - 10 - trackX;
  const hasReset = sec.items.some((k) => {
    const it = SETTINGS_ITEMS.find((x) => x.key === k);
    return it && it.action === 'reset';
  });
  const rows = sec.items.map((key, i) => {
    const it = SETTINGS_ITEMS.find((x) => x.key === key);
    const y = rowTop + i * rowH;
    return {
      key, label: it ? it.label : key, y,
      // H3 : ligne label (haut de la ligne) — clic = échantillon pour les items volume.
      labelRect: { x: px + pad, y: y, w: pw - pad * 2, h: labelH },
      minus: { x: px + pad, y: y + labelH, w: btn, h: btn },
      // piste : zone de tap pleine hauteur (ergo tactile) ; le trait fin est dessiné centré.
      track: { x: trackX, y: y + labelH, w: trackW, h: btn },
      plus: { x: plusX, y: y + labelH, w: btn, h: btn },
      value: { x: px + pw - pad - valW, y: y + labelH, w: valW, h: btn },
    };
  });
  const btnH = Math.max(34, btn);
  const resetY = rowTop + sec.items.length * rowH + 6;
  const reset = hasReset ? { x: px + pad, y: resetY, w: pw - pad * 2, h: btnH } : null;
  const back = { x: px + pad, y: py + ph - pad - btnH, w: pw - pad * 2, h: btnH };
  return { panel: { x: px, y: py, w: pw, h: ph }, tabs, rows, reset, back, hasReset };
}

// H3/H4 : modèle pur du menu graphique sectionné. Le curseur est PAR SECTION
// (revenir sur un onglet restaure la position), move est borné à la section
// (pas d'enveloppe — H4), ←/→ règle toujours la valeur de l'item sous le
// curseur. update(input) consomme les fronts clavier/gamepad d'une frame et
// retourne 'back' (fermer), 'reset' (M9), 'sample' (M9) ou null ; Q/D changent
// d'onglet (front wasPressed seul — pas de repeat, règle projet #618).
export class SettingsMenu {
  constructor(store = null) {
    this.store = store;
    this.section = 0;
    this.cursors = SETTINGS_SECTIONS.map(() => 0); // curseur par section
    // M2 : auto-répétition — curseur (↑/↓) et valeur (←/→).
    this._repCursorUp = new RepeatTracker();
    this._repCursorDown = new RepeatTracker();
    this._repAdjustL = new RepeatTracker();
    this._repAdjustR = new RepeatTracker();
  }

  reset() { this.section = 0; this.cursors = SETTINGS_SECTIONS.map(() => 0); }

  get sectionId() { return (SETTINGS_SECTIONS[this.section] || SETTINGS_SECTIONS[0]).id; }
  get items() { return (SETTINGS_SECTIONS[this.section] || SETTINGS_SECTIONS[0]).items; }
  get cursor() { return this.cursors[this.section]; }
  set cursor(v) { this.cursors[this.section] = Math.max(0, Math.min(this.items.length - 1, v)); }
  get item() {
    const key = this.items[this.cursor];
    return SETTINGS_ITEMS.find((it) => it.key === key) || null;
  }

  // H4 : move borné à la section — le curseur ne quitte jamais l'onglet courant.
  move(dy) {
    const n = this.items.length;
    this.cursor = Math.max(0, Math.min(n - 1, this.cursor + dy));
  }

  // H4 : changement d'onglet — cyclique, curseur par section restauré au retour.
  setSection(i) {
    const n = SETTINGS_SECTIONS.length;
    this.section = ((i % n) + n) % n;
  }
  nextSection(dir) { this.setSection(this.section + dir); }

  adjust(dir) {
    if (this.store && this.item) this.store.adjust(this.item.key, dir);
  }

  // H3 : drag/track — valeur directe depuis un ratio 0..1 sur la piste.
  setValueRatio(key, ratio) {
    if (this.store) this.store.set(key, Math.max(0, Math.min(1, ratio)) * 100);
  }

  value() { return this.store && this.item ? this.store.get(this.item.key) : null; }

  // Lignes pour le rendu : [{label, value}] de la SECTION COURANTE uniquement —
  // la valeur formatée en % (l'overlay de main.js n'a qu'à dessiner).
  rows() {
    // M9 : l'item « Réinitialiser » est une action, pas un réglage — pas de valeur %.
    return this.items.map((key) => {
      const it = SETTINGS_ITEMS.find((x) => x.key === key);
      return {
        label: it ? it.label : key,
        value: it && it.action ? '' : `${this.store ? this.store.get(it.key) : 0}%`,
      };
    });
  }

  // Une frame de navigation : ↑ ↓ déplacent le curseur dans la section, ← →
  // règlent la valeur, Q/D changent d'onglet. Échap ferme ; Entrée contextuelle (M9).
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
    // H4 : Q/D — onglets (front wasPressed seul, jamais répété — #618).
    if (input.wasPressed('KeyQ')) this.nextSection(-1);
    if (input.wasPressed('KeyD')) this.nextSection(1);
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

  // H3 : hit-test pointeur/tactile sur l'overlay. (x, y) = coordonnées logiques
  // du canvas (même convention que circuitmenu.handleClick). Retourne l'action
  // exacte : {type:'section', index} | {type:'adjust', key, dir} |
  // {type:'set', key, value} | {type:'sample', key} | {type:'reset'} | {type:'back'} |
  // null (hors zone). Le clavier/la manette restent un bonus ; ces zones sont la
  // source du tactile.
  handleClick(x, y, w, h) {
    const z = settingsZones(w, h, this.section);
    const hit = (r) => r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    for (const tab of z.tabs) {
      if (hit(tab)) return { type: 'section', index: tab.section };
    }
    for (const row of z.rows) {
      const it = SETTINGS_ITEMS.find((s) => s.key === row.key);
      // H3 : ligne action (reset) — pas de zones fantôme ; seul le gros bouton du
      // pied (z.reset) compte pour elle.
      if (it && it.action) continue;
      if (hit(row.minus)) return { type: 'adjust', key: row.key, dir: -1 };
      if (hit(row.plus)) return { type: 'adjust', key: row.key, dir: 1 };
      if (hit(row.track)) {
        const ratio = (x - row.track.x) / row.track.w;
        return { type: 'set', key: row.key, value: Math.max(0, Math.min(100, Math.round(ratio * 100))) };
      }
      // H3 : ligne = échantillon — clic sur le label ou la valeur d'un item volume.
      if ((row.key === 'titleVolume' || row.key === 'engineVolume')
        && (hit(row.labelRect) || hit(row.value))) return { type: 'sample', key: row.key };
    }
    if (hit(z.reset)) return { type: 'reset' };
    if (hit(z.back)) return { type: 'back' };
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