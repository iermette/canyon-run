// src/toasts.js — M10 : file de toasts screen-space.
//
// Un retour transitoire discret pour les actions de menu (contrairement aux
// popups world-space de gameplay). Purement visuel : n'intercepte aucun input,
// n'affecte aucune logique de jeu.
//
// TTL en SECONDES — le `dt` du frame loop (src/main.js `frame`) est déjà en
// secondes (delta d'epoch /1000, clampé à 0.05), donc les constantes ici sont
// en secondes, pas en millisecondes.

import { fmtTime, circuitLabel } from './records.js';

const TOAST_TTL = 2.5;    // durée de vie d'un toast (s) — spec M10 « ~2.5 s »
const TOAST_MAX = 3;      // plafond de toasts empilés — spec M10 « max 3 »
const TOAST_FADE = 0.25;  // durée du fondu entrée/sortie (s), symétrique

export class ToastQueue {
  constructor() { this.items = []; }

  // Empile un toast. Plafond : les plus anciens sautent dès que le quota saute.
  push(text) {
    if (text == null) return;
    const t = typeof text === 'string' ? text : String(text);
    if (!t) return;
    this.items.push({ text: t, age: 0 });
    while (this.items.length > TOAST_MAX) this.items.shift();
  }

  // Fait vieillir la file (dt en secondes) et retire les toasts expirés.
  update(dt) {
    if (!this.items.length) return;
    const step = Number.isFinite(dt) ? dt : 0;
    for (const it of this.items) it.age += step;
    this.items = this.items.filter(it => it.age < TOAST_TTL);
  }

  // Alpha d'un toast : montée à l'entrée, maintien, descente en sortie — un
  // fondu symétrique maison (fadeAlpha de utils.js ne produit qu'une sortie).
  alphaOf(it) {
    const inA = Math.min(1, it.age / TOAST_FADE);
    const outA = Math.min(1, (TOAST_TTL - it.age) / TOAST_FADE);
    return Math.max(0, Math.min(inA, outA));
  }

  // Dessine la file top-center. N'intercepte aucun input (pur rendu).
  draw(ctx, w, h) {
    if (!this.items.length) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 15px system-ui, sans-serif';
    let y = 64; // top-center, sous la marge haute
    for (const it of this.items) {
      const a = this.alphaOf(it);
      const tw = ctx.measureText(it.text).width;
      const bw = tw + 28, bh = 34;
      const bx = (w - bw) / 2, by = y;
      if (a > 0.004) {
        ctx.globalAlpha = a;
        ctx.fillStyle = 'rgba(8,10,14,0.85)';
        roundRect(ctx, bx, by, bw, bh, 8);
        ctx.fill();
        ctx.strokeStyle = 'rgba(245,166,35,0.55)'; // accent ambre #f5a623
        ctx.lineWidth = 1.5;
        roundRect(ctx, bx, by, bw, bh, 8);
        ctx.stroke();
        ctx.fillStyle = '#f2e9d8';
        ctx.fillText(it.text, w / 2, by + bh / 2);
        ctx.globalAlpha = 1;
      }
      y += bh + 8;
    }
    ctx.restore();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---- libellés des toasts (testables) ------------------------------------------------

// Record perso solo : « ★ record perso 88.50s — F1 » (fmtTime → toFixed(2)+'s').
export function recordToastText(time, vehicleShort) {
  const t = fmtTime(time);
  return vehicleShort ? `★ record perso ${t} — ${vehicleShort}` : `★ record perso ${t}`;
}

// Tirage aléatoire du garage : le bouton 🎲 a tiré une voiture.
export function garageRandomToastText(vehicle) {
  return vehicle && vehicle.short ? `voiture aléatoire : ${vehicle.short}` : 'voiture aléatoire';
}

// Bascule favori : action { on } + la voiture résolue depuis son id.
export function garageFavToastText(action, vehicle) {
  const name = vehicle && vehicle.short ? vehicle.short : 'voiture';
  return action && action.on ? `★ ${name} ajoutée aux favoris` : `${name} retirée des favoris`;
}

// Tirage aléatoire du circuit : circuitLabel(config) donne le libellé court.
export function circuitRandomToastText(config) {
  const label = circuitLabel(config);
  return label ? `circuit aléatoire : ${label}` : 'circuit aléatoire';
}

// Départ d'un joueur MP : seulement si le nom est broadcasté (sinon null).
export function mpLeftToastText(name) {
  return name ? `${name} a quitté la partie` : null;
}

// M9 : reset des réglages aux défauts (item « Réinitialiser » du menu options).
export function settingsResetToastText() {
  return 'réglages réinitialisés';
}
