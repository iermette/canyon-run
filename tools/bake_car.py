#!/usr/bin/env python3
"""Bake a ComfyUI car sprite into the game's normalized body-only sprite.

Pipeline: chroma-key the flat background -> despill the edges -> crop to the
opaque bounding box -> optional horizontal flip (if the nose came out left) ->
normalize the body length to SPRITE_BODY_PX -> center on a fixed canvas.

Usage:
  bake_car.py <raw.png> <out.png> [--flip]

The game draws the output centered and scaled so that SPRITE_BODY_PX maps to
the vehicle's `len`; wheels and lights are painted procedurally by the game.
"""
import argparse
import numpy as np
from PIL import Image, ImageFilter

SPRITE_BODY_PX = 200          # body length (long axis) after bake, in px
CANVAS_W, CANVAS_H = 256, 128  # fixed output canvas, body centered


def detect_bg(rgb):
    """Dominant colour of the flat border (the chroma background)."""
    border = np.concatenate([
        rgb[0].reshape(-1, 3), rgb[-1].reshape(-1, 3),
        rgb[:, 0].reshape(-1, 3), rgb[:, -1].reshape(-1, 3),
    ])
    return np.median(border, axis=0).astype(np.float32)


def chroma_key(rgb, bg):
    """Return (rgba float array, alpha 0..1) with a smooth edge and despill."""
    rgb = rgb.astype(np.float32)
    dist = np.linalg.norm(rgb - bg, axis=-1)          # H,W
    lo, hi = 42.0, 95.0                                # inside -> outside ramp
    alpha = np.clip((dist - lo) / (hi - lo), 0.0, 1.0)

    # despill: pull the dominant background channel down toward the local
    # average on the (anti-aliased) edge pixels, so no green/magenta fringe.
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
    """Drop specks: smooth the alpha, then hard-threshold small components."""
    a = im.getchannel("A")
    a = a.filter(ImageFilter.MedianFilter(3))
    a = a.point(lambda v: 0 if v < 16 else v)
    im.putalpha(a)
    return im


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("raw")
    ap.add_argument("out")
    ap.add_argument("--flip", action="store_true",
                    help="mirror horizontally (the nose came out pointing left)")
    args = ap.parse_args()

    im = Image.open(args.raw).convert("RGBA")
    rgb = np.asarray(im)[..., :3]
    rgba = chroma_key(rgb, detect_bg(rgb))
    im = Image.fromarray(rgba, "RGBA")
    im = clean_alpha(im)

    # crop to the opaque bounding box
    bbox = im.getchannel("A").getbbox()
    if bbox is None:
        raise SystemExit("no opaque content found — chroma key failed?")
    im = im.crop(bbox)
    if args.flip:
        im = im.transpose(Image.FLIP_LEFT_RIGHT)

    # normalize: long axis (width) -> SPRITE_BODY_PX, keep aspect
    w, h = im.size
    scale = SPRITE_BODY_PX / float(w)
    new_w, new_h = int(round(w * scale)), int(round(h * scale))
    if new_h > CANVAS_H:  # unusually wide car: fit by height instead
        scale = (CANVAS_H - 8) / float(h)
        new_w, new_h = int(round(w * scale)), int(round(h * scale))
    im = im.resize((new_w, new_h), Image.LANCZOS)

    # center on the fixed canvas
    canvas = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    canvas.paste(im, ((CANVAS_W - new_w) // 2, (CANVAS_H - new_h) // 2), im)
    canvas.save(args.out)
    print(f"baked {args.out}: body {new_w}x{new_h} (flip={args.flip})")


if __name__ == "__main__":
    main()
