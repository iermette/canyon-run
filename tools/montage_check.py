#!/usr/bin/env python3
"""Build a labeled contact sheet of candidate sprites for visual orientation check."""
import sys, os, glob
from PIL import Image, ImageDraw

ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets")
ids = sys.argv[1:]
cols = 4
cell_w, cell_h = 280, 170
rows = (len(ids) + cols - 1) // cols
sheet = Image.new("RGBA", (cols * cell_w, rows * cell_h), (20, 20, 24, 255))
draw = ImageDraw.Draw(sheet)
for i, cid in enumerate(ids):
    p = os.path.join(ASSETS, f"car_{cid}.png")
    im = Image.open(p).convert("RGBA")
    # fit into cell, checkerboard-free: paste centered on dark bg
    im.thumbnail((cell_w - 20, cell_h - 40))
    x = (i % cols) * cell_w + (cell_w - im.width) // 2
    y = (i // cols) * cell_h + 30 + (cell_h - 40 - im.height) // 2
    sheet.alpha_composite(im, (x, y))
    draw.text(((i % cols) * cell_w + 8, (i // cols) * cell_h + 8), cid, fill=(255, 200, 60, 255))
out = "/tmp/opencode/orientation_sheet.png"
os.makedirs(os.path.dirname(out), exist_ok=True)
sheet.convert("RGB").save(out)
print(out, sheet.size)
