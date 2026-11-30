// On-demand car-sprite loader with caching.
//
// Baked sprites live at assets/car_<id>.png (body-only, no wheels, nose to the
// right, centred on a CANVAS_W x CANVAS_H canvas with the body long axis
// SPRITE_BODY_PX wide — see tools/bake_car.py). The painter in vehicles.js is
// the fallback: a car draws with its parametric 8-bit body until its sprite has
// finished loading, then swaps to the sprite with no visual gap.
//
// Nothing is loaded at startup: a sprite request starts the fetch and returns
// null until it lands, so the first frames of a race are always painted.

export const SPRITE_BODY_PX = 200;   // must match tools/bake_car.py
export const SPRITE_W = 256;        // baked canvas size
export const SPRITE_H = 128;

const cache = new Map();            // id -> HTMLImageElement (loaded)
const inflight = new Set();         // ids with a load in flight

// Returns the decoded image for `id`, or null while it is still loading (or if
// it is missing — the painter stays the fallback forever in that case).
export function carSprite(id) {
  return cache.get(id) || null;
}

// Kick off the load for `id` if it has not already started. Idempotent.
// In a non-browser context (Node tests) there is no Image constructor and no
// asset server, so this is a no-op and the painter stays the renderer.
export function loadCarSprite(id) {
  if (typeof Image === "undefined") return;
  if (!id || cache.has(id) || inflight.has(id)) return;
  inflight.add(id);
  const img = new Image();
  img.decoding = "async";
  img.onload = () => { cache.set(id, img); inflight.delete(id); };
  img.onerror = () => inflight.delete(id);   // keep the painter fallback
  img.src = `assets/car_${id}.png`;
}
