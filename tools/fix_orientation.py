#!/usr/bin/env python3
"""Fix car sprite orientation: rotate vertical sprites to horizontal (nose right).

The game expects top-down car sprites with the nose pointing RIGHT (horizontal),
but some were generated/baked as VERTICAL (nose up/down). This script rotates them
90° clockwise to convert vertical → horizontal.

Usage:
  python3 tools/fix_orientation.py           # fix all detected vertical sprites
  python3 tools/fix_orientation.py --dry-run # show what would be fixed
"""
import sys, os, glob
from PIL import Image

ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets")


def is_vertical(path):
    """Detect if sprite is vertical (taller than wide) vs horizontal (wider than tall)."""
    im = Image.open(path).convert("RGBA")
    w, h = im.size
    # If height > width * 1.2, it's likely vertical orientation
    return h > w * 1.2


def fix_sprite(path):
    """Rotate a vertical sprite 90° clockwise to make it horizontal."""
    im = Image.open(path).convert("RGBA")
    # Rotate 90° clockwise (transpose with ROTATE_270 gives 90° CW)
    im = im.transpose(Image.ROTATE_270)
    im.save(path)


def main():
    dry_run = "--dry-run" in sys.argv
    files = sorted(glob.glob(os.path.join(ASSETS, "car_*.png")))
    
    fixed = []
    for f in files:
        cid = os.path.basename(f)[4:-4]
        if is_vertical(f):
            print(f"VERTICAL: {cid}")
            if not dry_run:
                fix_sprite(f)
                fixed.append(cid)
    
    if dry_run:
        print(f"\nDRY-RUN: would fix {len(fixed)} sprites")
    else:
        print(f"\nFIXED: {len(fixed)} sprites rotated 90° CW")


if __name__ == "__main__":
    main()
