// Modificateur d'événement par manche (idée 4 de update_amelioration.md) :
// dérivé DÉTERMINISTEMENT du seed de la manche, donc chaque client calcule le
// même événement sans aucun changement de protocole MP — le serveur diffuse déjà
// le seed dans son payload countdown, et le solo a un seed frais par circuit
// (touche N). Le circuit classique (seed 0) tourne toujours avec l'événement
// neutre : la manche historique reste la référence.
//
// Les mods sont des multiplicateurs purs appliqués par car.js (grip latéral,
// accélération, plafond de vitesse, traînée). Un événement inconnu = neutre.

export const EVENTS = [
  { id: 'none',     name: 'MANCHE CLASSIQUE',    desc: 'aucune modification',                    mods: {} },
  { id: 'wet',      name: 'ROUTE MOILLÉE',       desc: 'grip latéral ×0.72 — la route est détrempée', mods: { gripMult: 0.72 } },
  { id: 'grippy',   name: 'PRISE MAXIMALE',      desc: 'grip latéral ×1.18 — adhérence optimale',  mods: { gripMult: 1.18 } },
  { id: 'tuned',     name: 'MOTOR TUNED',         desc: 'accélération ×1.25',                      mods: { accelMult: 1.25 } },
  { id: 'limiter',   name: 'LIMITEUR CASSÉ',      desc: 'vmax ×1.10',                              mods: { capMult: 1.10 } },
  { id: 'freepipe',  name: 'ÉCHAPPEMENT LIBRE',   desc: 'grip ×0.9 · accélération ×1.12',           mods: { gripMult: 0.9, accelMult: 1.12 } },
];

// Hash déterministe du seed → index d'événement. Même seed = même événement sur
// tous les clients (et au rechargement de page). Murmur3-style finalizer :
// bien mélangé même pour des seeds séquentiels (circuitgen).
export function eventForSeed(seed) {
  const s = seed | 0;
  if (s === 0) return EVENTS[0]; // circuit classique : manche neutre
  let h = Math.imul(s ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return EVENTS[Math.abs(h) % EVENTS.length];
}

