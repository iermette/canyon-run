// Touch controls for mobile play (iOS / Android). The game is 100% canvas with
// keyboard-only input, so this layer maps on-screen buttons onto the very same
// Input codes the keyboard uses — car.js, main.js and the HUD need no changes.
//
// Layout (landscape): steering ◀ ▶ bottom-left, GAS / BRAKE bottom-right,
// NOS + TURBO pills above them, a GARAGE pill top-right. Everything follows the
// safe-area insets so the buttons stay reachable around the notch. Pointer events
// cover touch and mouse alike; multi-touch is tracked per pointerId, and every
// hold is released on blur / pointercancel — a virtual key that is never
// released stays "held" forever (the synthetic-keydown rule).

import { roundRectPath } from './utils.js';
import { dashPodH } from './speedometer.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Button name -> Input code. The GARAGE pill's code is dynamic (KeyG while
// racing, KeyR once finished) and read at hit-test time, never stored by name.
const BUTTON_CODE = {
  left: 'ArrowLeft', right: 'ArrowRight',
  gas: 'ArrowUp', brake: 'ArrowDown',
  nos: 'KeyF', turbo: 'Space',
};

export class TouchControls {
  constructor(canvas, input) {
    this.canvas = canvas;
    this.input = input;
    // Enabled on coarse pointers / touch screens; also flips on at the first
    // touch pointerdown (hybrid laptops report neither reliably).
    this.enabled = (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) || ('ontouchstart' in window);

    // --- set by main.js ----------------------------------------------------
    this.buttonsVisible = false; // driving buttons drawn + hit-tested (race phases)
    this.pillCode = 'KeyG';      // code the top-right GARAGE pill taps
    this.listRect = null;         // garage list viewport rect: drag-scroll zone
    this.onListDrag = null;       // (dyPx > 0 when the finger moves up) => void

    // --- internals -----------------------------------------------------------
    this._pointers = new Map();   // pointerId -> Input code, or 'list' for drags
    this._dragStartY = 0;
    this._dragY = 0;
    this._dragMoved = false;
    this._draggedFlag = false;    // consumed by main.js to swallow the trailing click
    this._insets = { top: 0, right: 0, bottom: 0, left: 0 };
    this._layout = null;          // cache keyed by canvas CSS size

    this._readInsets();
    const onResize = () => { this._readInsets(); this._layout = null; };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    // A hold must never survive losing focus (un-released keys stick forever).
    window.addEventListener('blur', () => this._releaseAll());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this._releaseAll(); });

    canvas.addEventListener('pointerdown', (e) => this._down(e));
    canvas.addEventListener('pointermove', (e) => this._move(e));
    canvas.addEventListener('pointerup', (e) => this._up(e));
    canvas.addEventListener('pointercancel', (e) => this._up(e));
  }

  // True once after a drag-scroll gesture, so the click that follows it is not
  // mistaken for a tap (row select / menu confirm).
  consumeDrag() { const d = this._draggedFlag; this._draggedFlag = false; return d; }

  _releaseAll() {
    for (const code of this._pointers.values()) if (code !== 'list') this.input.setVirtual(code, false);
    this._pointers.clear();
  }

  // Safe-area insets via a hidden probe (env() is only readable from CSS).
  _readInsets() {
    try {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
        'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);';
      document.body.appendChild(probe);
      const cs = getComputedStyle(probe);
      this._insets = {
        top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0,
        bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0,
      };
      probe.remove();
    } catch (_) { /* keep zeros — buttons just sit flush against the edges */ }
  }

  // Button geometry in screen (CSS px) space; cached per canvas size.
  _layoutFor(w, h) {
    if (this._layout && this._layout.w === w && this._layout.h === h) return this._layout.btns;
    const ins = this._insets, m = 16;
    const r = clamp(Math.min(w, h) * 0.085, 30, 56); // steering button radius
    const rGas = r * 1.25, rBrake = r * 0.85;
    const gap = Math.max(12, r * 0.45);
    // Portrait: the instrument strip owns the bottom of the screen, so the driving
    // buttons sit just above it instead of on top of it.
    const podH = h > w * 1.15 ? dashPodH(w, h) : 0;
    const L = ins.left + m, R = w - ins.right - m, B = h - ins.bottom - m - podH;
    const pillW = clamp(r * 2.2, 86, 132), pillH = Math.max(26, r * 0.75);
    const pillCy = B - 2 * rGas - 12 - pillH / 2; // row above the gas/brake circles
    const garageW = clamp(r * 2.6, 84, 120), garageH = 30;
    const btns = {
      left:  { cx: L + r, cy: B - r, r },
      right: { cx: L + 2 * r + gap, cy: B - r, r },
      gas:   { cx: R - rGas, cy: B - rGas, r: rGas },
      brake: { cx: R - 2 * rGas - gap - rBrake, cy: B - rBrake, r: rBrake },
      nos:   { cx: R - pillW - 10 - pillW / 2, cy: pillCy, w: pillW, h: pillH },
      turbo: { cx: R - pillW / 2, cy: pillCy, w: pillW, h: pillH },
      pill:  { cx: R - garageW / 2, cy: ins.top + m + garageH / 2, w: garageW, h: garageH },
    };
    this._layout = { w, h, btns };
    return btns;
  }

  // Which button (as an Input code) is under the point, or null. Only while the
  // race buttons are visible — menus use plain taps/clicks instead.
  _hitButton(x, y) {
    if (!this.enabled || !this.buttonsVisible) return null;
    const btns = this._layoutFor(window.innerWidth, window.innerHeight);
    for (const [name, b] of Object.entries(btns)) {
      const code = name === 'pill' ? this.pillCode : BUTTON_CODE[name];
      if (b.r !== undefined) {
        if ((x - b.cx) ** 2 + (y - b.cy) ** 2 <= (b.r + 6) ** 2) return code; // slight slop for thumbs
      } else if (x >= b.cx - b.w / 2 && x <= b.cx + b.w / 2 && y >= b.cy - b.h / 2 && y <= b.cy + b.h / 2) {
        return code;
      }
    }
    return null;
  }

  _down(e) {
    if (!this.enabled && e.pointerType === 'touch') this.enabled = true;
    this._draggedFlag = false; // a new gesture starts clean
    const x = e.clientX, y = e.clientY;
    let code = this._hitButton(x, y);
    if (!code && this.listRect) {
      const r = this.listRect;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) code = 'list';
    }
    if (!code) return;
    this._pointers.set(e.pointerId, code);
    try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { /* capture is a nicety */ }
    if (code === 'list') { this._dragStartY = y; this._dragY = y; this._dragMoved = false; }
    else this.input.setVirtual(code, true);
  }

  _move(e) {
    const code = this._pointers.get(e.pointerId);
    if (!code) return;
    if (code === 'list') {
      // Drag-scroll the garage list once past the tap threshold. dy > 0 when the
      // finger moves up = content scrolls down, same sign as scrollTarget.
      if (!this._dragMoved) {
        if (Math.abs(e.clientY - this._dragStartY) <= 8) return;
        this._dragMoved = true;
      }
      const dy = this._dragY - e.clientY;
      this._dragY = e.clientY;
      if (dy && this.onListDrag) this.onListDrag(dy);
      return;
    }
    // Button slide: dragging the finger onto another button swaps the press,
    // so GAS -> BRAKE works without lifting.
    const over = this._hitButton(e.clientX, e.clientY);
    if (over !== code) {
      this.input.setVirtual(code, false);
      if (over && over !== 'list') this._pointers.set(e.pointerId, over);
      else this._pointers.delete(e.pointerId);
    }
  }

  _up(e) {
    const code = this._pointers.get(e.pointerId);
    if (!code) return;
    this._pointers.delete(e.pointerId);
    if (code === 'list') { if (this._dragMoved) this._draggedFlag = true; return; }
    this.input.setVirtual(code, false);
  }

  // On-screen driving buttons (screen space). Called by main.js during the race
  // phases only; semi-transparent so the track stays readable underneath.
  draw(ctx, w, h) {
    if (!this.enabled || !this.buttonsVisible) return;
    const btns = this._layoutFor(w, h);
    const active = new Set(this._pointers.values());
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [name, b] of Object.entries(btns)) {
      const code = name === 'pill' ? this.pillCode : BUTTON_CODE[name];
      const on = active.has(code);
      if (b.r !== undefined) {
        ctx.beginPath();
        ctx.arc(b.cx, b.cy, b.r, 0, Math.PI * 2);
        ctx.fillStyle = on ? 'rgba(245,166,35,0.32)' : 'rgba(14,18,26,0.5)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = on ? '#f5a623' : 'rgba(245,166,35,0.45)';
        ctx.stroke();
      } else {
        roundRectPath(ctx, b.cx - b.w / 2, b.cy - b.h / 2, b.w, b.h, b.h / 2);
        ctx.fillStyle = on ? 'rgba(245,166,35,0.32)' : 'rgba(14,18,26,0.5)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = on ? '#f5a623' : 'rgba(245,166,35,0.45)';
        ctx.stroke();
      }
      // glyph / label
      let glyph = null, font = null;
      if (name === 'left') { glyph = '◀'; font = `700 ${Math.round(b.r * 0.8)}px system-ui, sans-serif`; }
      else if (name === 'right') { glyph = '▶'; font = `700 ${Math.round(b.r * 0.8)}px system-ui, sans-serif`; }
      else if (name === 'gas') { glyph = 'GAS'; font = `800 ${Math.round(Math.min(b.r * 0.5, 17))}px system-ui, sans-serif`; }
      else if (name === 'brake') { glyph = 'BRAKE'; font = `800 ${Math.round(Math.min(b.r * 0.42, 13))}px system-ui, sans-serif`; }
      else if (name === 'nos') { glyph = 'NOS'; font = '800 13px system-ui, sans-serif'; }
      else if (name === 'turbo') { glyph = 'TURBO'; font = '800 13px system-ui, sans-serif'; }
      else { glyph = 'GARAGE'; font = '800 12px system-ui, sans-serif'; }
      ctx.font = font;
      ctx.fillStyle = on ? '#ffd9a0' : 'rgba(232,237,244,0.85)';
      ctx.fillText(glyph, b.cx, b.cy + 1);
    }
    ctx.restore();
  }
}