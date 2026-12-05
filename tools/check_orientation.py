#!/usr/bin/env python3
"""Audit installed car sprites (assets/car_<id>.png) for orientation.

The game requires the nose pointing RIGHT (see tools/bake_car.py / guide §7).
These baked assets have a transparent background (chroma already keyed), so we
use the alpha channel as the silhouette mask instead of border colour.

Three independent signals, strongest first:

1. MIRRORS (primary): side mirrors are lateral protrusions on the silhouette,
   located in the FRONT third of the car. We profile the silhouette width
   w(x) along the length axis; columns sticking out beyond a robust baseline
   are mirror tabs. Tabs clustered near one end => nose at that end.
2. TAILLIGHTS: red-heavy pixels cluster at the REAR. Red-heavy on the LEFT ->
   rear left -> nose RIGHT -> OK. Only trusted when the red pixels form small
   tight blobs at the extreme ends (a red BODY paint would pollute this signal,
   so large connected red regions are rejected).
3. TAPER (fallback): the narrower end is the nose.

Usage:
  python3 tools/check_orientation.py            # audit all, print BAD ids
  python3 tools/check_orientation.py --fix      # flip BAD ones in place
  python3 tools/check_orientation.py --verbose  # per-signal diagnostics
"""
import sys
import os
import glob
import numpy as np
from PIL import Image

ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets")


def _width_profile(mask):
    """Silhouette vertical extent per column, aligned to bbox x-range."""
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return None, 0, 0
    x0, x1 = xs.min(), xs.max()
    w = np.zeros(x1 - x0 + 1)
    for i, x in enumerate(range(x0, x1 + 1)):
        rows = np.where(mask[:, x])[0]
        w[i] = (rows.max() - rows.min() + 1) if len(rows) else 0
    return w, x0, x1


def _mirror_tabs(w):
    """Return list of (frac_start, frac_end) column groups sticking out laterally.

    Mirrors are small tabs on BOTH silhouette edges at the same x-range, so they
    show as local bumps in the width profile near one end of the car. We detect
    columns whose width exceeds a robust baseline by a margin, then keep only
    compact groups (>=2 px wide) away from the extreme ends (nose/tail taper is
    smooth, mirrors are abrupt).
    """
    pos = w[w > 0]
    if len(pos) == 0:
        return []
    base = np.median(pos)
    thr = base + max(4.0, 0.10 * base)
    n = len(w)
    prot = np.where(w > thr)[0]
    groups = []
    for i in prot:
        if groups and i - groups[-1][-1] <= 2:
            groups[-1].append(i)
        else:
            groups.append([i])
    tabs = []
    for g in groups:
        if len(g) >= 2:
            tabs.append((g[0] / max(1, n - 1), g[-1] / max(1, n - 1)))
    return tabs


def _mirror_verdict(tabs):
    """Nose end from mirror-tab position. Returns 'ok'/'bad'/None.

    Mirrors sit in the front third of the car, so their tab fraction-from-left is
    bimodal: ~0.25-0.45 => nose left (inverted), ~0.55-0.8 => nose right (ok).
    Cars with several tab groups (mirror + rear wing/fender bulge) straddle the
    middle; a centroid would then lie in the inconclusive band and mislabel a
    healthy car, so when groups disagree about which end is the nose we abstain
    (None) and let the other signals decide.
    """
    if not tabs:
        return None
    left = [t for t in tabs if (t[0] + t[1]) / 2 < 0.45]
    right = [t for t in tabs if (t[0] + t[1]) / 2 > 0.55]
    # unanimous groups near one end => that end is the nose
    if left and not right:
        return "bad"
    if right and not left:
        return "ok"
    return None  # mixed or middle-only: mirrors inconclusive


def _taillight_verdict(rgb, mask, x0, x1):
    """Red taillight blobs at the extreme ends => rear end known."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    red = (r > 150) & (g < 110) & (b < 110) & mask
    rx = np.where(red)[1]
    if len(rx) <= 8:
        return None
    span = x1 - x0
    outer = (rx < x0 + 0.22 * span) | (rx > x1 - 0.22 * span)
    rxo = rx[outer]
    if len(rxo) <= 8:
        return None
    # reject body-paint pollution: red must be a minority of the silhouette
    # in the outer bands, not the whole car colour.
    band_cols = np.concatenate([np.arange(x0, x0 + int(0.22 * span)),
                                np.arange(x1 - int(0.22 * span), x1 + 1)])
    band_cols = band_cols[(band_cols >= 0) & (band_cols < rgb.shape[1])]
    body_red_frac = red[:, band_cols].mean() if len(band_cols) else 1.0
    if body_red_frac > 0.5:
        return None  # whole bands are red paint => signal unreliable
    c_red = rxo.mean()
    cx = (x0 + x1) / 2.0
    return "ok" if c_red < cx else "bad"


def _taper_verdict(mask, x0, x1):
    def thickness(xf):
        col = int(round(x0 + xf * (x1 - x0)))
        colmask = mask[:, max(0, col - 3):col + 4]
        rows = np.where(colmask.any(axis=1))[0]
        return (rows.max() - rows.min()) if len(rows) else 0

    tl, tr = thickness(0.06), thickness(0.94)
    if tl == tr:
        return None
    return "bad" if tl < tr else "ok"


def classify(path, verbose=False, cid=""):
    """Return 'ok' (nose right), 'bad' (nose left) or 'unknown'."""
    im = Image.open(path).convert("RGBA")
    a = np.asarray(im)[..., 3]
    mask = a > 40
    w, x0, x1 = _width_profile(mask)
    if w is None:
        return "unknown"

    votes = []
    mv = _mirror_verdict(_mirror_tabs(w))
    if mv:
        votes.append(("mirrors", mv))
    rgb = np.asarray(im.convert("RGB")).astype(np.float32)
    tv = _taillight_verdict(rgb, mask, x0, x1)
    if tv:
        votes.append(("taillights", tv))
    pv = _taper_verdict(mask, x0, x1)
    if pv:
        votes.append(("taper", pv))

    if verbose and cid:
        print(f"  {cid}: " + (", ".join(f"{k}={v}" for k, v in votes) or "no signal"))

    if not votes:
        return "unknown"
    # mirrors win when present; otherwise majority of remaining signals
    mir = [v for k, v in votes if k == "mirrors"]
    if mir:
        return mir[0]
    ok = sum(1 for _, v in votes if v == "ok")
    bad = sum(1 for _, v in votes if v == "bad")
    if ok == bad:
        return "unknown"
    return "ok" if ok > bad else "bad"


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
            im = im.transpose(Image.ROTATE_180)
            im.save(f)
            print("  FIXED", cid)
        print(f"fixed {len(bad)} sprites (180° rotation)")


if __name__ == "__main__":
    main()