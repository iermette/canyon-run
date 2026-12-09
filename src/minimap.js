// Idée 3 — Minimap + flèche de retour.
// Écran HUD dans le coin haut droit : le centreline du monde projeté en espace
// écran (échelle uniforme, bbox centrée dans le panneau), zone d'eau, joueur +
// rivaux. Hors piste, une flèche ambre mène au prochain checkpoint — les
// checkpoints du monde sont des valeurs d'arc (comme world.checkpoints), donc
// la cible est convertie en pose via pointAt avant d'être projetée.
// Pur/testable : minimapBox, fitProjection, nextCheckpointS et arrowFor sont des
// fonctions pures ; drawMinimap ne fait que peindre ce que les pures décident.

import { pointAt } from './world.js';
import { isOffTrack } from './collision.js';
import { roundRectPath } from './utils.js';

export const MINIMAP_MARGIN = 12;   // distance du panneau aux bords de l'écran
export const MINIMAP_MAX = 170;     // taille max du panneau (px)
export const MINIMAP_FRAC = 0.24;   // part max de l'écran (petits écrans)
export const MINIMAP_PAD = 8;       // marge interne autour de la piste projetée

// Boîte du panneau : carrée, coin haut droit, bornée par la fraction de l'écran.
export function minimapBox(w, h) {
  const size = Math.max(60, Math.min(MINIMAP_MAX, w * MINIMAP_FRAC, h * MINIMAP_FRAC));
  return { x: w - size - MINIMAP_MARGIN, y: MINIMAP_MARGIN, size };
}

// Projection du centreline : bbox des points → zone utile du panneau, échelle
// uniforme (x et y au même rapport, la forme n'est pas déformée), bbox centrée.
// Renvoie { scale, project(x, y) }.
export function fitProjection(pts, box, pad = MINIMAP_PAD) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const bw = Math.max(1e-6, maxX - minX);
  const bh = Math.max(1e-6, maxY - minY);
  const inner = box.size - 2 * pad;
  const scale = Math.min(inner / bw, inner / bh);
  const ox = box.x + pad + (inner - bw * scale) / 2;
  const oy = box.y + pad + (inner - bh * scale) / 2;
  return {
    scale,
    project(x, y) {
      return { x: ox + (x - minX) * scale, y: oy + (y - minY) * scale };
    },
  };
}

// Prochain checkpoint en valeur d'arc : le premier strictement devant la voiture.
// Après le dernier, la piste boucle → le premier. Liste vide → null.
export function nextCheckpointS(checkpoints, s) {
  if (!checkpoints || !checkpoints.length) return null;
  for (const c of checkpoints) if (c > s + 1e-9) return c;
  return checkpoints[0];
}

// Cible de la flèche (espace monde) : { from: pose voiture, to: pose du prochain
// checkpoint }. null dans la piste, sans checkpoints, ou sans centreline.
export function arrowFor(world, car, info) {
  if (!world || !info || !isOffTrack(info) || !world.cl) return null;
  const cpS = nextCheckpointS(world.checkpoints, info.s);
  if (cpS === null) return null;
  return { from: { x: car.x, y: car.y }, to: pointAt(world.cl, cpS) };
}

// Peinture : panneau sombre arrondi, eau, piste projetée, rivaux, joueur, puis
// la flèche ambre hors piste. L'appelant décide où la dessiner (coin haut droit
// en course) ; tout est clippé au panneau pour que l'eau ne déborde pas.
export function drawMinimap(ctx, w, h, { world, car, remotes, now, info }) {
  if (!world || !world.cl || !world.cl.pts || !world.cl.pts.length) return;
  const box = minimapBox(w, h);
  const proj = fitProjection(world.cl.pts, box);
  ctx.save();
  // Panneau : fond sombre translucide + liseré ambre discret (identité du HUD).
  roundRectPath(ctx, box.x, box.y, box.size, box.size, 10);
  ctx.fillStyle = 'rgba(6,8,12,0.55)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(245,166,35,0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.size, box.size);
  ctx.clip();

  // Eau : rectangle du plan d'eau sous la piste (même bleu que le warning HUD).
  if (world.water) {
    const a = proj.project(world.water.x, world.water.y);
    const b = proj.project(world.water.x + world.water.w, world.water.y + world.water.h);
    ctx.fillStyle = 'rgba(95,216,255,0.28)';
    ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
  }

  // Piste : polyline du centreline projeté — tous les points, la forme réelle du
  // circuit (quelques centaines de points, trivial à peindre chaque frame).
  const pts = world.cl.pts;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const p = proj.project(pts[i].x, pts[i].y);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.strokeStyle = 'rgba(207,214,230,0.85)'; // #cfd6e6 — gris du HUD
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Rivaux : points à leur couleur de lobby (remotes), échantillonnés comme le HUD.
  if (remotes) {
    for (const c of remotes.cars.values()) {
      const pos = remotes.sampleAt(c.id, now);
      if (!pos) continue;
      const p = proj.project(pos.x, pos.y);
      ctx.fillStyle = c.color || '#ffffff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Joueur : point ambre cerclé de noir (lisible sur la piste comme sur l'eau).
  const pp = proj.project(car.x, car.y);
  ctx.beginPath();
  ctx.arc(pp.x, pp.y, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#ffd23e';
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.7)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Flèche de retour : hors piste seulement, de la voiture vers le prochain
  // checkpoint (ambre #f5a623, la teinte d'accent du jeu).
  const arrow = arrowFor(world, car, info);
  if (arrow) {
    const a = proj.project(arrow.from.x, arrow.from.y);
    const t = proj.project(arrow.to.x, arrow.to.y);
    const ang = Math.atan2(t.y - a.y, t.x - a.x);
    ctx.strokeStyle = '#f5a623';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(t.x, t.y);
    ctx.stroke();
    const hs = 7; // tête de flèche
    ctx.fillStyle = '#f5a623';
    ctx.beginPath();
    ctx.moveTo(t.x, t.y);
    ctx.lineTo(t.x - hs * Math.cos(ang - 0.5), t.y - hs * Math.sin(ang - 0.5));
    ctx.lineTo(t.x - hs * Math.cos(ang + 0.5), t.y - hs * Math.sin(ang + 0.5));
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}