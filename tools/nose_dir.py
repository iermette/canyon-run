#!/usr/bin/env python3
"""Detect which way the nose points in a raw ComfyUI car sprite (top-down).

Signal: red taillight pixels cluster at the REAR. We find saturated red pixels
within the car silhouette, take their centroid, and compare to the bbox centre.
Red-heavy on the LEFT  -> rear left  -> nose RIGHT  -> print "R" (no flip).
Red-heavy on the RIGHT -> rear right -> nose LEFT   -> print "L" (flip).

Fallback (no clear red, e.g. red body or no taillights): the nose is the
tapered (narrower) end — compare silhouette thickness near each end.

Usage: nose_dir.py <raw.png>   -> prints "L" or "R"
"""
import sys
import numpy as np
from PIL import Image


def main(path):
    im = Image.open(path).convert("RGB")
    rgb = np.asarray(im).astype(np.float32)

    # car mask = pixels far from the flat border colour (the green key)
    border = np.concatenate([rgb[0].reshape(-1, 3), rgb[-1].reshape(-1, 3),
                             rgb[:, 0].reshape(-1, 3), rgb[:, -1].reshape(-1, 3)])
    bg = np.median(border, axis=0)
    dist = np.linalg.norm(rgb - bg, axis=-1)
    mask = dist > 60
    ys, xs = np.where(mask)
    if len(xs) == 0:
        print("R")
        return
    x0, x1 = xs.min(), xs.max()
    cx = (x0 + x1) / 2.0

    # red taillights: saturated red, and not part of a giant red body region.
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    red = (r > 150) & (g < 110) & (b < 110) & mask
    # keep only SMALL red clusters (taillights), drop large red body areas
    red_px = np.where(red)
    if len(red_px[0]) > 0:
        # crude cluster size via per-column density: a taillight is a tight blob.
        # We weight by distance from the extreme ends (taillights sit at corners).
        rx = red_px[1]
        # only count red pixels in the outer 22% of the bbox (corners)
        span = x1 - x0
        outer = (rx < x0 + 0.22 * span) | (rx > x1 - 0.22 * span)
        rx = rx[outer]
        if len(rx) > 8:
            c_red = rx.mean()
            if c_red < cx:
                print("R")  # red (rear) on left -> nose right
                return
            else:
                print("L")  # red (rear) on right -> nose left
                return

    # fallback: taper — narrower end is the nose. thickness = vertical extent
    def thickness(xf):
        col = int(round(x0 + xf * (x1 - x0)))
        colmask = mask[:, max(0, col - 3):col + 4]
        rows = np.where(colmask.any(axis=1))[0]
        return (rows.max() - rows.min()) if len(rows) else 0

    tl, tr = thickness(0.06), thickness(0.94)
    # narrower end is the nose
    print("L" if tl < tr else "R")


if __name__ == "__main__":
    main(sys.argv[1])
