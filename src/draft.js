// Slipstream / draft (idée 3 de update_amelioration.md, MP uniquement) : se
// coller au train d'un rival réduit la traînée — l'aspiration dans sillage basse
// pression tracte la voiture. Géometrie pure sur le circuit (même approche que
// turbo.js chaseTarget : longueur d'arc des capots), testable headless.
//
// Un candidat est un distant dont le capot est DEVANT le mien de
// DRAFT_MIN_GAP..DRAFT_MAX_GAP unités le long du track ET à moins de
// DRAFT_RANGE en distance euclidienne (épingle : même arc mais loin latéralement
// = pas de sillage). La traînée réduite est appliquée par car.js via
// drive.draft ; DRAFT_DRAG_MULT est le multiplicateur de rate de traînée.

import { noseS } from './turbo.js';
import { VEHICLES } from './vehicles.js';

export const DRAFT_MIN_GAP = 40;    // plus près = on frotte déjà, pas d'aspiration
export const DRAFT_MAX_GAP = 320;   // au-delà, le sillage ne porte plus
export const DRAFT_RANGE = 300;     // distance max centre-à-centre pour sentir le train
export const DRAFT_DRAG_MULT = 0.55; // rate de traînée multiplié quand on est aspiré

// Meilleur candidat de draft : { id, delta } — le rival le plus proche dans la
// fenêtre d'aspiration, ou null (solo, personne devant, trop loin…).
export function draftTarget(world, me, remotes, now) {
  const mine = noseS(world, me.x, me.y, me.angle, me.vehicle);
  let best = null;
  for (const c of remotes.cars.values()) {
    if (c.frozen) continue; // arrêté sur la ligne : décor statique, pas de sillage
    const pos = remotes.sampleAt(c.id, now);
    if (!pos) continue;
    const vehicle = VEHICLES.find((v) => v.id === c.vehicleId) || VEHICLES[0];
    const delta = noseS(world, pos.x, pos.y, pos.a, vehicle) - mine;
    if (delta < DRAFT_MIN_GAP || delta > DRAFT_MAX_GAP) continue; // derrière / hors fenêtre
    const d = Math.hypot(pos.x - me.x, pos.y - me.y);
    if (d > DRAFT_RANGE) continue; // épingle : même arc mais séparés latéralement
    if (best === null || delta < best.delta) best = { id: c.id, delta };
  }
  return best;
}
