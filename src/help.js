// H10 — écran AIDE / CONTRÔLES du hub : toutes les commandes groupées en un seul
// endroit. Module pur (aucun DOM, aucun canvas, aucun import de jeu) : données +
// géométrie partagées entre le rendu et le hit-test (même convention que
// settingsZones / recordsLayout). Les groupes reprennent le tableau des contrôles
// du README : CONDUITE / COURSE / MENU. Colonnes : action / clavier / tactile /
// manette ; '—' = non applicable sur cet appareil.

export const HELP_GROUPS = [
  { title: 'CONDUITE', lines: [
    { action: 'Accélérer', kb: 'W / ↑', touch: 'GAS', pad: 'RT' },
    { action: 'Freiner / reculer', kb: 'S / ↓', touch: 'BRAKE', pad: 'LT' },
    { action: 'Tourner', kb: 'A / D ou ← / →', touch: '◀ ▶', pad: 'stick G' },
    { action: 'Turbo (rival devant)', kb: 'Espace', touch: 'TURBO', pad: 'RB' },
    { action: 'NOS (2 charges)', kb: 'F', touch: 'NOS', pad: 'LB' },
    { action: 'Appel de phares', kb: 'C', touch: '—', pad: 'Y' },
    { action: 'Clignotant gauche', kb: 'X', touch: '—', pad: 'X' },
    { action: 'Clignotant droit', kb: 'V', touch: '—', pad: 'B' },
  ] },
  { title: 'COURSE', lines: [
    { action: 'Respawn manuel (+3 s)', kb: 'R', touch: '—', pad: '—' },
    { action: 'Retour garage', kb: 'G', touch: 'GARAGE', pad: '—' },
    { action: 'Rejouer (revanche)', kb: 'R', touch: "'Revanche'", pad: '—' },
    { action: 'Lobby suivant', kb: '—', touch: 'tape', pad: 'A' },
    { action: 'Piste aléatoire (solo)', kb: 'N', touch: '—', pad: '—' },
    { action: 'Piste classique (solo)', kb: 'T', touch: '—', pad: '—' },
  ] },
  { title: 'MENU', lines: [
    { action: 'Options', kb: 'O', touch: '—', pad: '—' },
    { action: 'Records', kb: 'L', touch: '—', pad: '—' },
    { action: 'Aide', kb: 'H', touch: '—', pad: '—' },
    { action: 'Pause / reprendre', kb: 'Échap / P', touch: '—', pad: '—' },
    { action: 'Retour (overlays)', kb: 'Échap', touch: 'RETOUR', pad: 'B' },
    { action: 'Naviguer', kb: '↑ ↓', touch: 'tape · glisse', pad: 'D-pad' },
    { action: 'Filtrer (saisie)', kb: 'lettres / chiffres', touch: 'clavier', pad: '—' },
    { action: 'Région', kb: '[ / ]', touch: 'carte', pad: '—' },
    { action: 'Voiture au sort', kb: 'R', touch: 'roulette', pad: '—' },
    { action: 'Valider / lancer', kb: 'Entrée', touch: 'tape', pad: 'A' },
    { action: 'Titre : commencer', kb: '—', touch: 'tape', pad: 'A' },
  ] },
];

// Liste aplatie : en-têtes de groupe entrelacés ({ title }), puis lignes de contrôle.
export function helpFlatRows(groups = HELP_GROUPS) {
  const rows = [];
  for (const g of groups) {
    rows.push({ title: g.title });
    for (const l of g.lines) rows.push(l);
  }
  return rows;
}

// Scroll borné : lignes totales moins les lignes visibles, jamais négatif.
export function helpMaxScroll(groups = HELP_GROUPS, opts = {}) {
  const view = opts.view > 0 ? opts.view : Infinity;
  return Math.max(0, helpFlatRows(groups).length - view);
}

// Géométrie du panneau : 4 colonnes en large, bloc replié en étroit (phone).
// return : { fs, narrow, panel, rowH, rowsTop, rowsBottom, list, back, cols, view }
export function helpLayout(w, h) {
  const fs = Math.max(13, Math.min(24, Math.round(h * 0.046))); // taille de police de tout l'écran
  const narrow = w < 640; // phone : les 4 colonnes n'y tiennent pas → bloc replié
  const pw = narrow ? w - 28 : Math.max(300, Math.min(1100, w * 0.72, w - 40));
  const ph = Math.min(Math.max(260, Math.min(760, h * (narrow ? 0.88 : 0.8))), h - 56);
  const px = (w - pw) / 2;
  const py = Math.max(48, (h - ph) / 2); // le titre se pose AU-DESSUS du panneau
  const pad = fs * 0.5;
  const rowH = fs * 1.75;
  const rowsTop = py + fs * 2.2;
  const listBottom = py + ph - fs * 2.9; // laisse la place à RETOUR + marge + bas
  const list = { x: px + pad, y: rowsTop, w: pw - pad * 2, h: Math.max(rowH, listBottom - rowsTop) };
  const back = { w: Math.max(150, pw * 0.55), h: fs * 1.7 };
  back.x = w / 2 - back.w / 2;
  back.y = list.y + list.h + fs * 0.5;
  let cols = null;
  if (!narrow) {
    const gap = fs * 0.4; // 3 inter-colonnes
    const inner = list.w - gap * 3;
    const wa = inner * 0.34;
    const wk = inner * 0.27;
    const wt = inner * 0.2;
    const wp = inner - wa - wk - wt; // reste à la colonne manette
    cols = {
      action: { x: list.x, w: wa },
      kb: { x: list.x + wa + gap, w: wk },
      touch: { x: list.x + wa + wk + gap * 2, w: wt },
      pad: { x: list.x + wa + wk + wt + gap * 3, w: wp },
    };
  }
  const view = Math.max(1, Math.floor(list.h / rowH));
  return { fs, narrow, panel: { x: px, y: py, w: pw, h: ph }, rowH, rowsTop, rowsBottom: list.y + list.h, list, back, cols, view };
}