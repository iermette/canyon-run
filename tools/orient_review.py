#!/usr/bin/env python3
"""Interactive orientation review: browse car sprites, mark the inverted ones.

Controls:
  Left / Right (or Up / Down) : previous / next car
  Space or click on image     : toggle "inverted" mark for the current car
  q / Escape                  : quit

Marks are written live to tools/orient_marks.txt (one id per line, sorted).
The status line also shows what tools/check_orientation.py thinks of each car.
"""
import os
import sys
import glob
import tkinter as tk
from PIL import Image, ImageTk

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "assets")
MARKS = os.path.join(HERE, "orient_marks.txt")
BOX_W, BOX_H = 760, 430

sys.path.insert(0, HERE)
try:
    import check_orientation as co
except Exception:
    co = None


class App:
    def __init__(self):
        self.files = sorted(glob.glob(os.path.join(ASSETS, "car_*.png")))
        self.ids = [os.path.basename(f)[4:-4] for f in self.files]
        self.marks = set()
        if os.path.exists(MARKS):
            with open(MARKS) as fh:
                self.marks = {ln.strip() for ln in fh if ln.strip()}
        self.i = 0
        self.photo = None

        self.root = tk.Tk()
        self.root.title("Car orientation review")
        self.root.configure(bg="#141418")
        self.canvas = tk.Canvas(self.root, width=BOX_W, height=BOX_H,
                                bg="#141418", highlightthickness=0)
        self.canvas.pack(fill="both", expand=True)
        self.status = tk.Label(self.root, anchor="w", fg="#f5a623",
                               bg="#141418", font=("Monospace", 12))
        self.status.pack(fill="x")
        self.hint = tk.Label(self.root, anchor="w", fg="#888890",
                             bg="#141418", font=("Monospace", 9))
        self.hint.pack(fill="x")

        self.root.bind("<Left>", lambda e: self.go(-1))
        self.root.bind("<Right>", lambda e: self.go(1))
        self.root.bind("<Up>", lambda e: self.go(-1))
        self.root.bind("<Down>", lambda e: self.go(1))
        self.root.bind("<space>", lambda e: self.toggle())
        self.canvas.bind("<Button-1>", lambda e: self.toggle())
        self.root.bind("q", lambda e: self.quit())
        self.root.bind("<Escape>", lambda e: self.quit())

        self.show()
        self.hint.config(text="fleches = defiler | espace/clic = cocher a l'envers | q = quitter")

    def save_marks(self):
        with open(MARKS, "w") as fh:
            for cid in sorted(self.marks):
                fh.write(cid + "\n")

    def toggle(self):
        cid = self.ids[self.i]
        if cid in self.marks:
            self.marks.discard(cid)
        else:
            self.marks.add(cid)
        self.save_marks()
        self.show()

    def go(self, step):
        self.i = (self.i + step) % len(self.ids)
        self.show()

    def show(self):
        cid = self.ids[self.i]
        im = Image.open(os.path.join(ASSETS, f"car_{cid}.png")).convert("RGBA")
        w, h = im.size
        factor = min(BOX_W / w, BOX_H / h)
        if factor < 1:
            nw, nh = max(1, int(w * factor)), max(1, int(h * factor))
            im = im.resize((nw, nh), Image.LANCZOS)
        self.photo = ImageTk.PhotoImage(im)
        self.canvas.delete("all")
        cx, cy = BOX_W // 2, BOX_H // 2
        self.canvas.create_image(cx, cy, image=self.photo)
        marked = cid in self.marks
        if marked:
            nw, nh = im.size
            self.canvas.create_rectangle(cx - nw / 2 - 3, cy - nh / 2 - 3,
                                        cx + nw / 2 + 3, cy + nh / 2 + 3,
                                        outline="#ff4444", width=3)
        verdict = "?" if co is None else co.classify(os.path.join(ASSETS, f"car_{cid}.png"))
        state = "MARQUE INVERSE" if marked else "ok"
        self.status.config(fg="#ff4444" if marked else "#7dff7d",
                           text=f"{self.i + 1}/{len(self.ids)}  {cid}  [{state}]  detecteur: {verdict}  marques: {len(self.marks)}")

    def quit(self):
        self.save_marks()
        self.root.destroy()


if __name__ == "__main__":
    App().root.mainloop()