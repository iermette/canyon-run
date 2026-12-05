#!/usr/bin/env python3
"""Audit installed car sprites (assets/car_<id>.png) for orientation.

The game requires the nose pointing RIGHT (see tools/bake_car.py / guide §7).
These baked assets have a transparent background (chroma already keyed), so we
use the alpha channel as the silhouette mask instead of border colour.

Signal: red taillight pixels cluster at the REAR. Red-heavy on the LEFT ->
rear left -> nose RIGHT -> OK. Red-heavy on the RIGHT -> nose LEFT -> BAD.
Fallback (no clear red): taper heuristic — the narrower end is the nose.

Usage:
  python3 tools/check_orientation.py            # audit all, print BAD ids
  python3 tools/check_orientation.py --fix      # flip BAD ones in place
"""
import sys
import os
import glob
import numpy as np
from PIL import Image

ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets")


def classify(path, verbose=False, cid=""):
    """Return 'ok' (nose right), 'bad' (nose left) or 'unknown'."""
    im = Image.open(path).convert("RGBA")
    a = np.asarray(im)[..., 3]
    mask = a > 40
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return "unknown"
    x0, x1 = xs.min(), xs.max()
    cx = (x0 + x1) / 2.0

    rgb = np.asarray(im.convert("RGB")).astype(np.float32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    red = (r > 150) & (g < 110) & (b < 110) & mask
    rx = np.where(red)[1]
    if len(rx) > 8:
        span = x1 - x0
        outer = (rx < x0 + 0.22 * span) | (rx > x1 - 0.22 * span)
        rx = rx[outer]
        if len(rx) > 8:
            c_red = rx.mean()
            # red (rear) on left -> nose right -> ok; on right -> nose left -> bad
            if verbose:
                print(f"  {cid}: red c_red={c_red:.0f} cx={cx:.0f}")
            return "ok" if c_red < cx else "bad"

    # fallback: taper — narrower end is the nose
    def thickness(xf):
        col = int(round(x0 + xf * (x1 - x0)))
        colmask = mask[:, max(0, col - 3):col + 4]
        rows = np.where(colmask.any(axis=1))[0]
        return (rows.max() - rows.min()) if len(rows) else 0

    tl, tr = thickness(0.06), thickness(0.94)
    if verbose:
        print(f"  {cid}: taper tl={tl} tr={tr}")
    if tl == tr:
        return "unknown"
    # narrower end is the nose: left narrow -> nose left -> bad
    return "bad" if tl < tr else "ok"


def main():
    fix = "--fix" in sys.argv
    files = sorted(glob.glob(os.path.join(ASSETS, "car_*.png")))
    bad, unknown = [], []
    for f in files:
        cid = os.path.basename(f)[4:-4]
        try:
            verdict = classify(f, verbose="--verbose" in sys.argv, cid=cid)
        except Exception as e:  # noqa: BLE001
            verdict = "unknown"
            print("ERROR", cid, e)
        if verdict == "bad":
            bad.append((f, cid))
        elif verdict == "unknown":
            unknown.append(cid)

    print(f"audited {len(files)} sprites: {len(bad)} nose-left (BAD), {len(unknown)} unknown")
    for _, cid in bad:
        print("  BAD", cid)
    if unknown:
        print("  UNKNOWN:", ", ".join(unknown))

    if fix and bad:
        for f, cid in bad:
            im = Image.open(f).convert("RGBA")
            im = im.transpose(Image.FLIP_LEFT_RIGHT)
            im.save(f)
            print("  FIXED", cid)
        print(f"fixed {len(bad)} sprites (horizontal mirror)")


if __name__ == "__main__":
    main()
