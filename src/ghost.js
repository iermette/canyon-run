// Ghost du record personnel (idée 5 de update_amelioration.md, solo) : on
// enregistre la trajectoire du joueur pendant une course, on garde le meilleur
// temps par circuit dans localStorage, et on rejoue la voiture semi-transparente
// dans les courses suivantes sur ce circuit. Pur + storage injectable (même motif
// que RecordsStore), testable headless.
//
// Un ghost est { time, vehicleId, samples } avec samples = [[t,x,y,a],…] échantilloné
// à SAMPLE_HZ. Le replay interpole linéairement entre deux échantillons et
// interpolate l'angle sur le plus court arc (pas de saut de ±2π aux tours).

export const GHOST_KEY = 'canyon.ghost.v1';
export const SAMPLE_HZ = 10;          // fréquence d'échantillonnage de la trajectoire
export const MAX_CIRCUITS = 24;        // ghosts conservés (le plus ancien est évicté)
const MAX_SAMPLES = 6000;             // ~10 min à 10 Hz — garde-fou mémoire

// Quantification pour garder le JSON stocké petit : t en centièmes, x/y entiers,
// angle en millièmes de radian.
function quant(t, x, y, a) {
  return [Math.round(t * 100) / 100, Math.round(x), Math.round(y), Math.round(a * 1000) / 1000];
}

export class GhostRecorder {
  constructor() { this.reset(); }

  reset() {
    this.samples = [];
    this._clock = 0;   // horloge propre : monotone, sans doublons même si une
                       // frame avale plusieurs pas d'échantillonnage
    this._acc = 0;
  }

  // Appeler chaque frame pendant que la course tourne (état PLAYING).
  sample(dt, car) {
    if (!(dt > 0)) return;
    this._acc += dt;
    const step = 1 / SAMPLE_HZ;
    while (this._acc >= step && this.samples.length < MAX_SAMPLES) {
      this._acc -= step;
      this._clock += step;
      this.samples.push(quant(this._clock, car.x, car.y, car.angle));
    }
  }

  // La trajectoire quantifiée, dans l'ordre — à stocker avec le temps du record.
  finish() { return this.samples; }
}

// Pose du ghost au temps de course t : {x, y, a} ou null sans échantillons.
// Avant le premier échantillon / après le dernier, la pose reste figée (le ghost
// attend sur la ligne / est garé à son arrivée).
export function ghostPoseAt(samples, t) {
  if (!samples || samples.length === 0) return null;
  const first = samples[0];
  if (t <= first[0]) return { x: first[1], y: first[2], a: first[3] };
  const last = samples[samples.length - 1];
  if (t >= last[0]) return { x: last[1], y: last[2], a: last[3] };
  // Recherche binaire : les échantillons sont monotones en t.
  let lo = 0, hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid][0] <= t) lo = mid; else hi = mid;
  }
  const p = samples[lo], q = samples[hi];
  const f = (t - p[0]) / ((q[0] - p[0]) || 1e-9);
  // Angle sur le plus court arc : pas de tour complet parasite au passage ±π.
  let da = q[3] - p[3];
  while (da > Math.PI) da -= 2 * Math.PI;
  while (da < -Math.PI) da += 2 * Math.PI;
  return { x: p[1] + (q[1] - p[1]) * f, y: p[2] + (q[2] - p[2]) * f, a: p[3] + da * f };
}

export class GhostStore {
  // `storage` : quoi que ce soit avec getItem/setItem (localStorage du navigateur) ;
  // null = store purement mémoire (tests, serveur).
  constructor(storage = null, key = GHOST_KEY) {
    this.storage = storage;
    this.key = key;
    this.data = this._load(); // { [circuitKey]: { time, vehicleId, date, updatedAt, samples } }
  }

  _load() {
    if (!this.storage) return {};
    try { const raw = this.storage.getItem(this.key); return raw ? JSON.parse(raw) : {}; } catch { return {}; }
  }

  _save() {
    if (!this.storage) return;
    try { this.storage.setItem(this.key, JSON.stringify(this.data)); } catch {}
  }

  get(circuit) { return this.data[circuit] || null; }

  // Ne garde le ghost que s'il bat le temps stocké (ou s'il n'y en a pas).
  // Retourne true quand le ghost a été écrit.
  saveBest(circuit, rec) {
    const ex = this.data[circuit];
    if (ex && !(rec.time < ex.time)) return false;
    this.data[circuit] = { ...rec, date: new Date().toISOString().slice(0, 10), updatedAt: Date.now() };
    // Garde-fou : on évicte le ghost le moins récemment mis à jour.
    const keys = Object.keys(this.data);
    if (keys.length > MAX_CIRCUITS) {
      let oldest = keys[0];
      for (const k of keys) if ((this.data[k].updatedAt || 0) < (this.data[oldest].updatedAt || 0)) oldest = k;
      delete this.data[oldest];
    }
    this._save();
    return true;
  }
}
