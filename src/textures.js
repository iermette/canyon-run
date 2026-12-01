// 8-bit texture tiles (assets/) -> repeating canvas patterns.
//
// Node-safe: nothing touches the DOM at import time, so the headless test
// suites (which import world.js -> this module) still run. loadTextures(ctx)
// is called once from the browser entry (main.js). Until the tiles are in,
// the drawing code falls back to the old flat colors, so the game always runs.
//
// Biome tiles: each biome (assets/biomes/<biome>_grass.png / _road.png) is
// downscaled step-by-step to TILE_PX and cached per biome. The classic tiles
// (grass_tile.png / road_tile.png) back the default scene. Decor sprites
// (assets/biomes/<biome>_decor*.png) are baked to SPRITE_PX and returned per
// biome. Until the files are loaded, biome drawing falls back to flat colors
// / flat shapes, so the game always runs.

export const TILE_PX = 512; // on-screen size of one repeated tile
export const SPRITE_PX = 128; // baked tree sprite size

const TREE_SOURCES = ['assets/tree_pine.png', 'assets/tree_oak.png', 'assets/tree_juniper.png'];

const BIOME_NAMES = ['foret', 'desert', 'ville', 'montagne', 'cote'];

const state = {
  grass: null, road: null, trees: [],            // classic
  biomeGrass: {}, biomeRoad: {}, biomeDecor: {}, // per biome: array of baked sprites
};

function downscale(img, target) {
  let src = img;
  let size = Math.min(src.width, src.height);
  while (size > target) {
    const next = Math.max(target, Math.floor(size / 2));
    const c = document.createElement('canvas');
    c.width = next;
    c.height = next;
    const t = c.getContext('2d');
    t.imageSmoothingEnabled = true;
    t.imageSmoothingQuality = 'high';
    t.drawImage(src, 0, 0, next, next);
    src = c;
    size = next;
  }
  return src;
}

// Generated ground tiles have mismatched edges: tiled as a repeating pattern
// they show hard seams. Cross-fade each edge into its mirrored opposite edge
// over a 25% band so left≈right and top≈bottom at the borders — adjacent tiles
// then meet with a smooth, seamless transition (organic textures tolerate
// this; no asset re-generation needed). Run once at bake time, per tile.
function makeSeamless(img) {
  const canvas = asCanvas(img);
  const t = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const id = t.getImageData(0, 0, w, h);
  const d = id.data;
  const band = Math.max(8, (Math.min(w, h) / 4) | 0);
  const smooth = (i) => { const x = i / band; return x * x * (3 - 2 * x); };
  const blend = (x, y, mx, my, a) => {
    const i = (y * w + x) * 4, j = (my * w + mx) * 4;
    for (let c = 0; c < 3; c++) d[i + c] = Math.round(d[i + c] * a + d[j + c] * (1 - a));
  };
  for (let y = 0; y < h; y++) {
    for (let i = 0; i < band; i++) {
      const a = smooth(i);
      blend(i, y, w - 1 - i, y, a);   // left edge  <- right edge
      blend(w - 1 - i, y, i, y, a);   // right edge <- left edge
    }
  }
  for (let x = 0; x < w; x++) {
    for (let i = 0; i < band; i++) {
      const a = smooth(i);
      blend(x, i, x, h - 1 - i, a);   // top edge    <- bottom edge
      blend(x, h - 1 - i, x, i, a);   // bottom edge <- top edge
    }
  }
  t.putImageData(id, 0, 0);
  return canvas;
}

// Some generated road tiles bake a double-yellow center line into the frame.
// Drawn as a pattern across a 160px-wide road stroke, that baked line lands at
// arbitrary offsets (not on the road's center), so it reads as a misaligned
// yellow stripe. Detect the narrow column cluster of yellow pixels (>30% of a
// column) and repaint it with the local asphalt average.
function asCanvas(img) {
  if (img instanceof HTMLCanvasElement) return img;
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  c.getContext('2d').drawImage(img, 0, 0);
  return c;
}

function stripBakedCenterLine(img) {
  const canvas = asCanvas(img);
  const t = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const id = t.getImageData(0, 0, w, h);
  const d = id.data;
  const isYellow = (r, g, b) => r > 150 && g > 110 && b < 110;
  const colFrac = new Float64Array(w);
  for (let x = 0; x < w; x++) {
    let count = 0;
    for (let y = 0; y < h; y++) {
      const i = (y * w + x) * 4;
      if (isYellow(d[i], d[i + 1], d[i + 2])) count++;
    }
    colFrac[x] = count / h;
  }
  const band = new Set();
  let x = 0;
  while (x < w) {
    if (colFrac[x] > 0.3) {
      while (x < w && colFrac[x] > 0.3) { band.add(x); x++; }
    } else x++;
  }
  if (band.size === 0) return;
  const sorted = [...band].sort((a, b) => a - b);
  const first = sorted[0], last = sorted[sorted.length - 1];
  const leftCols = [];
  for (let cx = Math.max(0, first - 6); cx < first; cx++) leftCols.push(cx);
  const rightCols = [];
  for (let cx = last + 1; cx <= Math.min(w - 1, last + 6); cx++) rightCols.push(cx);
  const source = leftCols.length ? leftCols : rightCols;
  if (!source.length) return;
  let ar = 0, ag = 0, ab = 0, n = 0;
  for (const cx of source) {
    for (let y = 0; y < h; y++) {
      const i = (y * w + cx) * 4;
      ar += d[i]; ag += d[i + 1]; ab += d[i + 2]; n++;
    }
  }
  const avgR = Math.round(ar / n), avgG = Math.round(ag / n), avgB = Math.round(ab / n);
  for (const cx of band) {
    for (let y = 0; y < h; y++) {
      const i = (y * w + cx) * 4;
      if (isYellow(d[i], d[i + 1], d[i + 2])) {
        d[i] = avgR; d[i + 1] = avgG; d[i + 2] = avgB;
      }
    }
  }
  t.putImageData(id, 0, 0);
}

// Bake a canopy into a small circular sprite: step-downscale to SPRITE_PX
// (same chunky pipeline as the tiles), then mask to a circle so the square
// corners of the generated frame never show.
function bakeTree(img) {
  const src = downscale(img, SPRITE_PX);
  const c = document.createElement('canvas');
  c.width = SPRITE_PX;
  c.height = SPRITE_PX;
  const t = c.getContext('2d');
  t.imageSmoothingEnabled = true;
  t.imageSmoothingQuality = 'high';
  t.save();
  t.beginPath();
  t.arc(SPRITE_PX / 2, SPRITE_PX / 2, SPRITE_PX / 2, 0, Math.PI * 2);
  t.clip();
  t.drawImage(src, 0, 0, SPRITE_PX, SPRITE_PX);
  t.restore();
  return c;
}

function decorSprite(img) {
  const src = downscale(img, SPRITE_PX);
  const c = document.createElement('canvas');
  c.width = SPRITE_PX;
  c.height = SPRITE_PX;
  const t = c.getContext('2d');
  t.imageSmoothingEnabled = true;
  t.imageSmoothingQuality = 'high';
  t.drawImage(src, 0, 0, SPRITE_PX, SPRITE_PX);
  return c;
}

function load(src) {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') return resolve(null); // headless
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

// A biome decor sprite can be a square tile-ish frame OR a transparent decor
// PNG; either way it is downscaled to SPRITE_PX and drawn at 2r. `_decor.png`
// and `_decor2.png` are all loaded and returned as an array so the caller can
// pick one variant per placement.
async function biomeImages(biome) {
  const srcs = [
    'assets/biomes/' + biome + '_grass.png',
    'assets/biomes/' + biome + '_road.png',
    'assets/biomes/' + biome + '_decor.png',
    'assets/biomes/' + biome + '_decor2.png',
  ];
  const [grass, road, d0, d1] = await Promise.all(srcs.map(load));
  return { grass, road, decors: [d0, d1].filter(Boolean) };
}

// Call once with the game's 2d context. Resolves when all tiles are loaded
// (or failed). Safe to call more than once; it just re-loads and re-builds.
export async function loadTextures(ctx) {
  const [grass, road, ...treeImgs] = await Promise.all([
    load('assets/grass_tile.png'),
    load('assets/road_tile.png'),
    ...TREE_SOURCES.map(load),
  ]);
  if (grass) state.grass = ctx.createPattern(makeSeamless(downscale(grass, TILE_PX)), 'repeat');
  if (road) state.road = ctx.createPattern(downscale(road, TILE_PX), 'repeat');
  state.trees = treeImgs.filter(Boolean).map(bakeTree);

  // biome tiles + decor
  for (const biome of BIOME_NAMES) {
    const { grass: g, road: r, decors: ds } = await biomeImages(biome);
    if (g) state.biomeGrass[biome] = ctx.createPattern(makeSeamless(downscale(g, TILE_PX)), 'repeat');
    if (r) {
      const stripped = downscale(r, TILE_PX);
      stripBakedCenterLine(stripped);
      state.biomeRoad[biome] = ctx.createPattern(stripped, 'repeat');
    }
    if (ds.length) state.biomeDecor[biome] = ds.map(decorSprite);
  }
  const loaded = Object.keys(state.biomeGrass).length;
  return {
    grass: !!state.grass, road: !!state.road, trees: state.trees.length,
    biomes: loaded,
  };
}

// Paint values for drawScene: the pattern, or the flat fallback color until
// the tile is loaded (and if the file is missing, the fallback stays).
export function grassStyle(fallback, biome) {
  if (biome && state.biomeGrass[biome]) return state.biomeGrass[biome];
  return state.grass || fallback;
}
export function roadStyle(fallback, biome) {
  if (biome && state.biomeRoad[biome]) return state.biomeRoad[biome];
  return state.road || fallback;
}

// Baked circular tree-canopy sprites (empty until loaded, and if a file is
// missing its slot just stays empty). drawTrees falls back to the flat
// circles while the list is empty, so the game always runs.
export function treeSprites() { return state.trees; }

// The biome's baked decor sprites (empty array until loaded). drawDecor falls
// back to the flat circle while the array is empty.
export function biomeDecorSprites(biome) {
  return (biome && state.biomeDecor[biome]) || [];
}
