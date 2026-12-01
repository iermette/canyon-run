#!/usr/bin/env python3
"""Bake a raw biome decor sprite into the game's normalized transparent sprite.

Pipeline: chroma-key the flat green background -> despill the edges -> crop to
the opaque bounding box -> normalize so the longest axis maps to SPRITE_PX,
center on a fixed transparent canvas. Stats/lights are not painted; the game
composites shadow + sprite. Dev-only PIL/numpy script.

Usage:
  bake_decor.py <raw.png> <out.png>
"""
import argparse
import numpy as np
from PIL import Image, ImageFilter

SPRITE_PX = 256                  # longest axis after bake (px)
CANVAS = 320                     # fixed output canvas, square, transparent


def detect_bg(rgb):
    """Dominant colour of the flat border (the chroma background)."""
    border = np.concatenate([
        rgb[0].reshape(-1, 3), rgb[-1].reshape(-1, 3),
        rgb[:, 0].reshape(-1, 3), rgb[:, -1].reshape(-1, 3),
    ])
    return np.median(border, axis=0).astype(np.float32)


def chroma_key(rgb, bg):
    rgb = rgb.astype(np.float32)
    dist = np.linalg.norm(rgb - bg, axis=-1)
    lo, hi = 42.0, 95.0
    alpha = np.clip((dist - lo) / (hi - lo), 0.0, 1.0)
    cdom = int(np.argmax(bg))
    mean = rgb.mean(axis=-1)
    edge = (alpha > 0.02) & (alpha < 0.98)
    capped = np.minimum(rgb[..., cdom], mean * 1.06)
    rgb[..., cdom] = np.where(edge, capped, rgb[..., cdom])
    rgba = np.dstack([rgb, alpha * 255.0])
    rgba[..., :3] = np.clip(rgba[..., :3], 0, 255)
    rgba[..., 3] = np.clip(rgba[..., 3], 0, 255)
    return rgba.astype(np.uint8)


def clean_alpha(im):
    a = im.getchannel("A")
    a = a.filter(ImageFilter.MedianFilter(3))
    a = a.point(lambda v: 0 if v < 16 else v)
    im.putalpha(a)
    return im


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("raw")
    ap.add_argument("out")
    args = ap.parse_args()

    im = Image.open(args.raw).convert("RGBA")
    rgb = np.asarray(im)[..., :3]
    rgba = chroma_key(rgb, detect_bg(rgb))
    im = Image.fromarray(rgba, "RGBA")
    im = clean_alpha(im)

    bbox = im.getchannel("A").getbbox()
    if bbox is None:
        raise SystemExit("no opaque content found — chroma key failed?")
    im = im.crop(bbox)

    w, h = im.size
    scale = SPRITE_PX / float(max(w, h))
    new_w, new_h = int(round(w * scale)), int(round(h * scale))
    im = im.resize((new_w, new_h), Image.LANCZOS)

    canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    canvas.paste(im, ((CANVAS - new_w) // 2, (CANVAS - new_h) // 2), im)
    canvas.save(args.out)
    print(f"baked {args.out}: {new_w}x{new_h}")


if __name__ == "__main__":
    main()
