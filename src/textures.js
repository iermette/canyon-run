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
// and `_decor2.png` (and `_decor3.png`) are all loaded and returned as an array
// so the caller can pick one variant per placement.
async function biomeImages(biome) {
  const srcs = [
    'assets/biomes/' + biome + '_grass.png',
    'assets/biomes/' + biome + '_road.png',
    'assets/biomes/' + biome + '_decor.png',
    'assets/biomes/' + biome + '_decor2.png',
    'assets/biomes/' + biome + '_decor3.png',
  ];
  const [grass, road, d0, d1, d2] = await Promise.all(srcs.map(load));
  return { grass, road, decors: [d0, d1, d2].filter(Boolean) };
}

// Call once with the game's 2d context. Resolves when all tiles are loaded
// (or failed). Safe to call more than once; it just re-loads and re-builds.
export async function loadTextures(ctx) {
  const [grass, road, ...treeImgs] = await Promise.all([
    load('assets/grass_tile.png'),
    load('assets/road_tile.png'),
    ...TREE_SOURCES.map(load),
  ]);
  if (grass) state.grass = ctx.createPattern(downscale(grass, TILE_PX), 'repeat');
  if (road) state.road = ctx.createPattern(downscale(road, TILE_PX), 'repeat');
  state.trees = treeImgs.filter(Boolean).map(bakeTree);

  // biome tiles + decor
  for (const biome of BIOME_NAMES) {
    const { grass: g, road: r, decors: ds } = await biomeImages(biome);
    if (g) state.biomeGrass[biome] = ctx.createPattern(downscale(g, TILE_PX), 'repeat');
    if (r) state.biomeRoad[biome] = ctx.createPattern(downscale(r, TILE_PX), 'repeat');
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
