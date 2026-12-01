// Circuit generation descriptor: one coherent source of truth for a circuit's
// biome set, seed, length, decoration density and difficulty, plus the knobs
// that map difficulty onto the track generator. Pure data + math, no DOM.
//
// A circuit is built from 1 biome (short) or 2–3 chained biomes (long). The
// difficulty knob (0..1) drives tension (how hard the walk turns), the
// minimum corner radius, and the obstacle density.

export const BIOMES = ['foret', 'desert', 'ville', 'montagne', 'cote'];

export const BIOME_NAMES = {
  foret: 'Forêt / Vallée',
  desert: 'Désert / Sables',
  ville: 'Ville / Urbain',
  montagne: 'Montagne / Alpages',
  cote: 'Côte / Mer',
};

export const BIOME_SHORT = {
  foret: 'Forêt', desert: 'Désert', ville: 'Ville', montagne: 'Alpes', cote: 'Côte',
};

// Lengths in world units. 'short' = 7000, 'medium' = 9500, 'long' = 13000.
export const LENGTHS = { short: 7000, medium: 9500, long: 13000 };

// Map a 0..1 difficulty onto the generator's knobs.
// tension (0..1) -> max corner angle per segment; cornerRadius -> min radius.
export function difficultyParams(difficulty) {
  const d = clamp(difficulty, 0, 1);
  return {
    // higher difficulty = tighter corners + more aggressive turns
    tension: 0.25 + 0.75 * d,                 // 0.25 .. 1.0
    minRadius: lerp(520, 300, d),             // tighter corners at high difficulty
    cornerAngle: lerp(0.55, 1.15, d),         // rad of curvature allowed per step
    obstacleDensity: lerp(0.6, 1.6, d),       // obstacle count multiplier
    lengthScale: lerp(0.9, 1.15, d),          // longer circuits on hard difficulty
  };
}

export function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
export function lerp(a, b, t) { return a + (b - a) * clamp(t, 0, 1); }

// Deterministic integer hash of a numeric seed (same shape as trackgen).
function hashSeed(seed) {
  let a = (seed >>> 0) || 1;
  a = Math.imul(a ^ (a >>> 15), 0x2c1b3c6d) >>> 0;
  a = Math.imul(a ^ (a >>> 12), 0x297a2d39) >>> 0;
  return (a ^ (a >>> 15)) >>> 0;
}

// Derive the biome chain for a length + seed (fully deterministic).
// Short circuits use one biome; medium chains two; long chains two or three.
// Two distinct other biomes, deterministically chosen from the seed.
function otherBiomes(idx, n, h, count) {
  const out = [];
  const off = h % n;
  for (let i = 1; i < n && out.length < count; i++) {
    const j = (idx + i + off) % n;
    if (j === idx) continue;
    if (out.includes(j)) continue;
    out.push(j);
  }
  return out;
}

export function chainBiomes(length, seed) {
  const n = BIOMES.length;
  const h = hashSeed(seed);
  const idx = h % n;
  if (length < 8500) return [BIOMES[idx]];
  if (length < 11500) {
    const other = otherBiomes(idx, n, h, 1)[0];
    return [BIOMES[idx], BIOMES[other]];
  }
  const others = otherBiomes(idx, n, h, 2);
  return [BIOMES[idx], BIOMES[others[0]], BIOMES[others[1]]];
}

// Which biome owns arc-length s. Long circuits chain 2-3 biomes in equal
// arc-length ranges; short circuits hold a single biome for the whole walk.
export function biomeAt(biomes, s, total) {
  if (!biomes || !biomes.length) return null;
  if (biomes.length === 1) return biomes[0];
  const idx = Math.min(biomes.length - 1, Math.max(0, Math.floor((s / total) * biomes.length)));
  return biomes[idx];
}

// The equal arc-length ranges of a biome chain: [{ biome, s0, s1 }, ...].
export function chainRanges(biomes, total) {
  if (!biomes || !biomes.length) return [];
  if (biomes.length === 1) return [{ biome: biomes[0], s0: 0, s1: total }];
  const step = total / biomes.length;
  const out = [];
  for (let i = 0; i < biomes.length; i++) {
    out.push({ biome: biomes[i], s0: i * step, s1: (i + 1) * step });
  }
  return out;
}

// Resolve the trackgen knob for the walk: how much it may turn per step.
export function cornerParams(difficulty) {
  const d = difficultyParams(difficulty);
  return {
    minRadius: d.minRadius,
    maxTurnScale: d.cornerAngle,        // fraction of the old maxTurn ceiling
    tension: d.tension,
  };
}

// A full circuit config. `length` is the total length in world units; `seed`
// is the determinism handle; `density` 0..1 drives decor density; `difficulty`
// 0..1 drives the corner/obstacle knobs.
export function makeConfig({ seed, length = 9500, biomes = null, density = 0.5, difficulty = 0.5 }) {
  return {
    seed: seed >>> 0,
    length,
    biomes: biomes || chainBiomes(length, seed),
    density: clamp(density, 0, 1),
    difficulty: clamp(difficulty, 0, 1),
  };
}

// Random config for the MP timeout (and the solo "randomize" button).
export function randomConfig(rnd) {
  const length = lerp(7000, 13000, rnd());
  const difficulty = rnd();
  const density = 0.3 + 0.7 * rnd();
  const seed = (rnd() * 0x7fffffff) | 0;
  return makeConfig({ seed, length, density, difficulty });
}
