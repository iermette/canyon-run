// H1 (PLAN_HUB) — hub du titre : vrai menu principal (JOUER SOLO / MULTIJOUER /
// OPTIONS / RECORDS / AIDE) à la place de « appuie sur une touche ». Module PUR
// (aucun DOM, aucun canvas, aucun import) : la classe HubMenu (curseur + move/activate),
// hubItems(mode) (liste + curseur initial), hubZones(w, h) (géométrie partagée
// dessin↔hit-test, même convention que settingsZones — pixels CSS logiques) et
// hubGesture (règle du premier geste). main.js ne fait que le câblage.

// Items du hub — id = contrat d'activation (main.js mappe id → garage solo, garage
// mp, pile options, pile records, pile aide).
export const HUB_ITEMS = [
  { id: 'solo', label: 'JOUER SOLO' },
  { id: 'mp', label: 'MULTIJOUER' },
  { id: 'options', label: 'OPTIONS' },
  { id: 'records', label: 'RECORDS' },
  { id: 'help', label: 'AIDE' },
];

// Liste du hub pour un mode : curseur initial sur JOUER SOLO, ou sur MULTIJOUER
// quand le mode courant est déjà 'mp' (revenir au titre en mp garde le contexte).
// Les items sont des COPIES — muter la liste du hub ne touche jamais HUB_ITEMS.
export function hubItems(mode = 'solo') {
  return { items: HUB_ITEMS.map((it) => ({ ...it })), cursor: mode === 'mp' ? 1 : 0 };
}

// Classe pure : curseur du menu. move(±1) en BOUCLE (enveloppe : le dernier item
// passe au premier et inversement — un menu titre se parcourt sans fond de liste),
// setCursor borné par modulo, activate() → id de l'item sous le curseur (null si
// liste vide — garde défensive, le hub a toujours ses 5 items).
export class HubMenu {
  constructor(items = HUB_ITEMS.map((it) => ({ ...it })), cursor = 0) {
    this.items = items;
    this.cursor = this._clamp(cursor);
  }

  // Modulo enveloppe : accepte -1, n, 2n+1… et reste dans [0, n-1].
  _clamp(c) {
    const n = this.items.length;
    if (!n) return 0;
    return ((Math.round(c) % n) + n) % n;
  }

  get current() { return this.items[this.cursor] || null; }

  move(dir) {
    const n = this.items.length;
    if (!n) return this.cursor;
    this.cursor = ((this.cursor + Math.sign(dir)) % n + n) % n;
    return this.cursor;
  }

  setCursor(i) { this.cursor = this._clamp(i); return this.cursor; }

  activate() { return this.current ? this.current.id : null; }
}

// Géométrie de la liste — PUR, partagée par le rendu (drawIntroScreen) et le
// hit-test (hubClick) : un seul calcul, donc dessin et clic ne peuvent pas diverger.
// La liste s'ancre en BAS de l'écran (là où vivait « APPUIE SUR UNE TOUCHE »), sous
// le bloc titre+tagline ; sur les écrans courts (paysage téléphone) hauteur de ligne
// et interligne se compressent proportionnellement pour tenir.
export function hubZones(w, h) {
  const n = HUB_ITEMS.length;
  const fs = Math.max(11, Math.min(w * 0.026, h * 0.042, 22));
  const bottom = h - Math.max(12, h * 0.035); // marge basse — même esprit que l'ancien indice
  // Plafond : sous le bloc titre+tagline de drawIntroScreen (mêmes métriques :
  // ts = min(w*0.115, h*0.24, 150), tagline à h*0.40 + ts*0.78, corps max(14, ts*0.17))
  // — garder synchronisé si le titre change.
  const ts = Math.min(w * 0.115, h * 0.24, 150);
  const tagBottom = h * 0.40 + ts * 0.78 + Math.max(14, ts * 0.17) * 0.75;
  const top = Math.max(h * 0.55, tagBottom + fs * 0.4);
  const pw = Math.min(w * 0.94, 480);
  const px = (w - pw) / 2;
  // Géométrie confortable, puis compression proportionnelle si la liste ne tient
  // pas entre top et bottom (écrans courts).
  const rowH0 = fs * 1.7, gap0 = fs * 0.35;
  const total0 = n * rowH0 + (n - 1) * gap0;
  const avail = Math.max(0, bottom - top);
  const k = total0 > avail ? avail / total0 : 1;
  const rowH = Math.max(14, Math.floor(rowH0 * k));
  const gap = Math.max(2, Math.floor(gap0 * k));
  const total = n * rowH + (n - 1) * gap;
  const y0 = Math.max(top, bottom - total); // ancré en bas si ça tient, sinon collé au plafond
  const pad = Math.round(fs * 0.5);
  const rows = HUB_ITEMS.map((it, i) => ({
    id: it.id, label: it.label, x: px, y: y0 + i * (rowH + gap), w: pw, h: rowH,
  }));
  return {
    fs, rowH, gap, rows, top, bottom,
    panel: { x: px, y: y0 - pad, w: pw, h: total + 2 * pad },
  };
}

// Règle du PREMIER geste du titre (critère H1) : tant que le thème peut encore
// démarrer, le geste est CONSOMMÉ par engineAudio.unlock() + titleMusic.start()
// (le titre reste une beat de plus — inchangé) ; une fois prêt — ou si le thème ne
// peut jamais jouer (pas de périphérique audio) — le geste navigue dans le hub.
// Pur : main.js applique les effets de bord (unlock, start, navigation).
export function hubGesture({ canUnlock, ready }) {
  if (ready) return { consume: false, ready: true };     // déjà prêt → navigue
  if (canUnlock) return { consume: true, ready: false }; // première fois : le thème l'avale
  return { consume: false, ready: true };                // thème impossible → navigue tout de suite
}