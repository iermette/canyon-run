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

const cache = new Map();       // id -> HTMLImageElement (loaded)
const content = new Map();     // id -> { w, h } actual opaque content size (canvas px)
const inflight = new Set();

// Returns the decoded image for `id`, or null while it is still loading (or if
// it is missing — the painter stays the fallback forever in that case).
export function carSprite(id) {
  return cache.get(id) || null;
}

// Returns the actual opaque content box of a loaded sprite, in canvas px
// ({ w, h }, e.g. { w: 200, h: 89 } for the Valkyrie), or null while loading
// or if the sprite is missing. The bake normalizes only the long axis to
// SPRITE_BODY_PX, so the content height varies per sprite and is NOT the
// nominal painter width — callers must not assume it.
export function spriteContent(id) {
  return content.get(id) || null;
}

// Walk the loaded image's alpha channel once (256x128 = 32k px, cheap) to
// measure the actual content box. Only available in the browser.
function computeContent(img) {
  if (typeof document === "undefined") return null;
  try {
    const c = document.createElement("canvas");
    c.width = SPRITE_W; c.height = SPRITE_H;
    const cx = c.getContext("2d");
    cx.drawImage(img, 0, 0);
    const d = cx.getImageData(0, 0, SPRITE_W, SPRITE_H).data;
    let minX = SPRITE_W, maxX = -1, minY = SPRITE_H, maxY = -1;
    for (let y = 0; y < SPRITE_H; y++) {
      for (let x = 0; x < SPRITE_W; x++) {
        if (d[(y * SPRITE_W + x) * 4 + 3] > 10) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null;
    return { w: maxX - minX + 1, h: maxY - minY + 1 };
  } catch (e) {
    return null;
  }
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
  img.onload = () => {
    cache.set(id, img);
    content.set(id, computeContent(img));
    inflight.delete(id);
  };
  img.onerror = () => inflight.delete(id);   // keep the painter fallback
  img.src = `assets/car_${id}.png`;
}
