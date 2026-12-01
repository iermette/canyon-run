// Per-circuit records: the circuit identity key, shared formatting, and the
// record store itself. Pure (no DOM, no fs) so the browser (solo, backed by
// localStorage) and the Node server (mp, in-memory) share one implementation —
// "the same circuit" means exactly the same thing on every side.
//
// A record is keyed by the FULL circuit config (seed + length + biome chain +
// density + difficulty): two configs that differ in any knob are different
// circuits with separate record lists. Every entry keeps the pilot's name,
// their best time (seconds) and the date it was set (YYYY-MM-DD).
import { BIOME_SHORT } from './circuitgen.js';

// 'classic' for the hand-crafted track; otherwise the full config.
export function circuitKey(config) {
  if (!config) return 'classic';
  return [config.seed >>> 0, config.length, (config.biomes || []).join('+'), config.density, config.difficulty].join(':');
}

// Human label for the circuit menu / scoreboard header.
export function circuitLabel(config) {
  if (!config) return 'Circuit classique';
  const chain = (config.biomes || []).map((b) => BIOME_SHORT[b] || b).join(' → ');
  const l = config.length;
  const len = l < 8500 ? 'court' : l < 11500 ? 'moyen' : 'long';
  return `#${config.seed} · ${chain} · ${len}`;
}

// 42.5 -> '42.50s'
export function fmtTime(t) { return t == null ? '—' : Number(t).toFixed(2) + 's'; }

export function dateStr(d = new Date()) { return d.toISOString().slice(0, 10); }

// Entry: { name, time (s), date (YYYY-MM-DD) }. Names match case-insensitively
// (one record per pilot per circuit; a better time replaces the old one).
const MAX_PER_CIRCUIT = 32; // pilots kept per circuit (worst time evicted)
const MAX_CIRCUITS = 500;   // circuits kept total (oldest evicted)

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
}
