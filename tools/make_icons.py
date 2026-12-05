#!/usr/bin/env python3
"""Generate PWA icons (assets/icon-192.png, icon-512.png) from intro.png.

Dev-only helper: center-crops the source art to a square, resizes with LANCZOS
and writes the sizes referenced by manifest.webmanifest / index.html. The game
runtime stays zero-dependency; this script is not loaded by the browser.
"""
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "assets", "intro.png")
OUT_DIR = os.path.join(ROOT, "assets")


def main():
    img = Image.open(SRC).convert("RGB")
    w, h = img.size
    side = min(w, h)
    left, top = (w - side) // 2, (h - side) // 2
    img = img.crop((left, top, left + side, top + side))
    os.makedirs(OUT_DIR, exist_ok=True)
    for size in (192, 512):
        out = img.resize((size, size), Image.LANCZOS)
        path = os.path.join(OUT_DIR, f"icon-{size}.png")
        out.save(path, optimize=True)
        print(f"wrote {path} ({out.size[0]}x{out.size[1]})")


if __name__ == "__main__":
    main()