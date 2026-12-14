// Per-circuit records: the circuit identity key, shared formatting, and the
// record store itself. Pure (no DOM, no fs) so the browser (solo, backed by
// localStorage) and the Node server (mp, in-memory) share one implementation —
// "the same circuit" means exactly the same thing on every side.
//
// A record is keyed by the FULL circuit config (seed + length + biome chain +
// density + difficulty): two configs that differ in any knob are different
// circuits with separate record lists. Per-vehicle records (idée 5) add a
// second key shape: `circuit::vehicleId` — same circuit, different car, its
// own list. The two shapes never collide; old keys keep working untouched. Every entry keeps the pilot's name,
// their best time (seconds) and the date it was set (YYYY-MM-DD).
import { BIOME_SHORT } from './circuitgen.js';

// 'classic' for the hand-crafted track; otherwise the full config.
export function circuitKey(config) {
  if (!config) return 'classic';
  return [config.seed >>> 0, config.length, (config.biomes || []).join('+'), config.density, config.difficulty].join(':');
}

// Per-vehicle record key (idée 5): the circuit-only key and the
// circuit::vehicle key are separate lists — writing one never touches the
// other, so legacy circuit-only records need no migration.
export function vehicleKey(circuit, vehicleId) {
  return `${circuit}::${vehicleId}`;
}

// Human label for the circuit menu / scoreboard header.
export function circuitLabel(config) {
  if (!config) return 'Circuit classique';
  const chain = (config.biomes || []).map((b) => BIOME_SHORT[b] || b).join(' → ');
  const l = config.length;
  const len = l < 8500 ? 'court' : l < 11500 ? 'moyen' : 'long';
  return `#${config.seed} · ${chain} · ${len}`;
}

// H9 : libellé humain d'une CLÉ de circuit déjà stockée (l'écran records lit le
// store, pas les configs). 'classic' → label classique ; clé 'seed:length:biomes:
// density:difficulty' reconstruite en config factice → circuitLabel ; toute autre
// forme (seed/coupe corrompus, nombre de segments inattendu) → la clé brute.
// Ne crash jamais — un store localStorage peut contenir n'importe quoi.
export function circuitKeyLabel(key) {
  if (key == null) return '';
  const k = String(key);
  if (!k) return '';
  if (k === 'classic') return 'Circuit classique';
  const parts = k.split(':');
  if (parts.length === 5) {
    const seed = Number(parts[0]);
    const length = Number(parts[1]);
    const density = Number(parts[3]);
    const difficulty = Number(parts[4]);
    if (Number.isFinite(seed) && Number.isFinite(length) && Number.isFinite(density) && Number.isFinite(difficulty)) {
      const biomes = parts[2] ? parts[2].split('+') : [];
      return circuitLabel({ seed, length, biomes, density, difficulty });
    }
  }
  return k;
}

// H9 : lignes de l'écran RECORDS — lecture seule, purge corruptions, tri et
// numérotation. PUR : aucun DOM, aucun import lourd — le serveur partage ce
// module et vehicles.js tire les sprites, donc le short voiture arrive par
// résolveur injecté (`vehicleShort(id)`, défaut : l'id brut). `ghosts` = un
// GhostStore (ou tout objet { get(key) }) ou null : la ligne porte 👻 quand un
// fantôme existe pour ce circuit.
// Retour : [{ rank, key, circuit, vehicleId, vehicle, name, time, date, ghost }]
// triées meilleur temps d'abord ; [] si store vide/corrompu.
export function recordsRows(store, ghosts = null, vehicleShort = null) {
  if (!store || !store.data || typeof store.data !== 'object') return [];
  const rows = [];
  for (const [key, e] of Object.entries(store.data)) {
    if (!e || !e.byName || typeof e.byName !== 'object') continue; // section corrompue → ignorée
    const ks = String(key);
    const sep = ks.indexOf('::');
    const circuitPart = sep === -1 ? ks : ks.slice(0, sep);
    const vehicleId = sep === -1 ? '' : ks.slice(sep + 2);
    const circuit = circuitKeyLabel(circuitPart);
    const ghost = !!(ghosts && typeof ghosts.get === 'function' && ghosts.get(circuitPart));
    for (const entry of Object.values(e.byName)) {
      if (!entry) continue; // entrée nulle → ignorée
      const time = Number(entry.time);
      if (!Number.isFinite(time)) continue; // temps corrompu → ligne ignorée
      rows.push({
        key: ks,
        circuit,
        vehicleId: vehicleId || null,
        vehicle: vehicleId ? (vehicleShort ? vehicleShort(vehicleId) : vehicleId) : null,
        name: entry.name || 'Pilot',
        time,
        date: entry.date || '—',
        ghost,
      });
    }
  }
  rows.sort((a, b) => a.time - b.time);
  return rows.map((r, i) => ({ rank: i + 1, ...r }));
}

// 42.5 -> '42.50s'
export function fmtTime(t) { return t == null ? '—' : Number(t).toFixed(2) + 's'; }

// M5: Δ column of the shared scoreboard — the gap of a row's time to a
// reference (the leader). Signed '+1.24s' / '-0.53s'; '—' when the row IS
// the reference (or there is none); 'DNF' when the row never finished.
export function fmtDelta(time, ref) {
  if (time == null || !Number.isFinite(Number(time))) return 'DNF';
  if (ref == null || !Number.isFinite(Number(ref))) return '—';
  const d = Number(time) - Number(ref);
  if (Math.abs(d) < 0.005) return '—'; // the leader carries no gap
  return (d > 0 ? '+' : '-') + Math.abs(d).toFixed(2) + 's';
}

// M5: ★ decision for a scoreboard row — own row only, finished row only, and
// only when this round's finish set a new per-vehicle personal best. Circuit
// records are a separate signal (the server band above the table) and never
// star a row.
export function starRow(isMe, row, newVehicleRecord) {
  return !!isMe && !!row && !row.dnf && row.time != null && !!newVehicleRecord;
}

export function dateStr(d = new Date()) { return d.toISOString().slice(0, 10); }

// Entry: { name, time (s), date (YYYY-MM-DD) }. Names match case-insensitively
// (one record per pilot per circuit; a better time replaces the old one).
const MAX_PER_CIRCUIT = 32; // pilots kept per circuit (worst time evicted)
const MAX_CIRCUITS = 500;   // stored keys total (circuit-only and circuit::vehicle, oldest evicted)

export class RecordsStore {
  // `storage` is anything with getItem/setItem (the browser's localStorage);
  // pass null for a pure in-memory store (the mp server — records die with it).
  constructor(storage = null, key = 'canyon.records.v1') {
    this.storage = storage;
    this.key = key;
    this.data = this._load(); // { [circuitKey]: { byName: { lower: entry }, updatedAt } }
  }

  _load() {
    if (!this.storage) return {};
    try {
      const raw = this.storage.getItem(this.key);
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  }

  _save() {
    if (!this.storage) return;
    try { this.storage.setItem(this.key, JSON.stringify(this.data)); } catch {}
  }

  // Sorted entries (best time first) for a circuit key, or [].
  get(circuit) {
    const e = this.data[circuit];
    if (!e) return [];
    return Object.values(e.byName).sort((a, b) => a.time - b.time);
  }

  // Record a finish: replaces the pilot's old time only when it's better.
  // Returns { isNew, entries } — isNew when this finish set a (new) record.
  record(circuit, name, time) {
    const n = String(name || '').trim().slice(0, 16) || 'Pilot';
    const k = n.toLowerCase();
    let e = this.data[circuit];
    if (!e) { e = { byName: {} }; this.data[circuit] = e; }
    e.updatedAt = Date.now();
    const ex = e.byName[k];
    let isNew = false;
    if (!ex) {
      e.byName[k] = { name: n, time, date: dateStr() };
      isNew = true;
    } else if (time < ex.time) {
      ex.time = time;
      ex.date = dateStr();
      isNew = true;
    }
    // Caps: one worst pilot per circuit, one oldest circuit overall.
    const names = Object.keys(e.byName);
    if (names.length > MAX_PER_CIRCUIT) {
      let worst = names[0];
      for (const x of names) if (e.byName[x].time > e.byName[worst].time) worst = x;
      delete e.byName[worst];
    }
    const keys = Object.keys(this.data);
    if (keys.length > MAX_CIRCUITS) {
      let oldest = keys[0];
      for (const x of keys) if (this.data[x].updatedAt < this.data[oldest].updatedAt) oldest = x;
      delete this.data[oldest];
    }
    this._save();
    return { isNew, entries: this.get(circuit) };
  }

  // Per-vehicle record (idée 5): best time with this car on this circuit.
  // Same replace-only-if-better semantics as record(); the pilot bookkeeping
  // is kept for symmetry (solo: one pilot per browser store anyway).
  recordForVehicle(circuit, vehicleId, name, time) {
    return this.record(vehicleKey(circuit, vehicleId), name, time);
  }

  // Best entry for (circuit, vehicle), or null when no time was ever set —
  // callers (garage, finish screen) simply show nothing in that case.
  bestForVehicle(circuit, vehicleId) {
    const list = this.get(vehicleKey(circuit, vehicleId));
    return list.length > 0 ? list[0] : null;
  }
}
