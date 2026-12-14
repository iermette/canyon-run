const PREVENT_DEFAULT_KEYS = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space',
]);

// Soft keyboards (iOS/Android on-screen keys) often report an empty or
// 'Unidentified' e.code; derive a stable code from e.key so held/pressed
// lookups behave exactly like physical keys.
function eventCode(e) {
  let code = '';
  if (e.code && e.code !== 'Unidentified') code = e.code;
  else if (e.key === 'Enter') code = 'Enter';
  else if (e.key === 'Backspace') code = 'BackSpace';
  else if (e.key && e.key.length === 1) code = 'Key' + e.key.toUpperCase();
  // Physical keyboards report the backspace key as e.code === 'Backspace'
  // (lowercase s); the game's codes use 'BackSpace'. Normalize so that
  // wasPressed('BackSpace') matches — otherwise text can never be corrected.
  if (code === 'Backspace') return 'BackSpace';
  return code;
}

// Gamepad button value: the standard API gives {pressed, value} but some
// stubs/legacy report a bare number. Normalize to 0..1.
function gpValue(b) {
  if (!b) return 0;
  if (typeof b === 'number') return b;
  if (b.value != null) return b.value;
  return b.pressed ? 1 : 0;
}

// Pure, testable mapping of one Gamepad to the game's key codes. Returns
// { steer, throttle, held } where `held` is the set of codes whose button is
// currently down (edge detection is the caller's job, via pollGamepad).
//
// Layout (Xbox-standard): left stick X = steer (analog), RT/LT = gas/brake
// (analog throttle), LB = NOS, RB = turbo, X/B = blinkers, Y = headlight
// flash, A = confirm, D-pad = arrows (menus).
//
// H6 : `context` bascule le bouton B (index 1). En course il est le clignotant
// droit ; dans un menu (`'menu'`) il devient le retour générique, mappé sur
// Échap — la même touche que le clavier. Une seule résolution de « retour »
// donc, quel que soit l'appareil : les écrans n'ont rien à connaître de la
// manette. A (index 0) reste la validation partout.
const GP_DEADZONE = 0.15;
export function mapGamepad(gp, context = 'race') {
  const out = { steer: 0, throttle: 0, held: new Set() };
  if (!gp || gp.connected === false) return out;
  const val = (i) => gpValue(gp.buttons && gp.buttons[i]);
  const down = (i) => val(i) > 0.5;
  // Left stick X -> analog steering.
  const ax = gp.axes && gp.axes.length ? gp.axes[0] : 0;
  out.steer = Math.abs(ax) > GP_DEADZONE ? ax : 0;
  // Triggers -> analog throttle (RT gas minus LT brake).
  out.throttle = val(7) - val(6);
  // Bumpers -> NOS (edge) / turbo (hold).
  if (down(4)) out.held.add('KeyF');    // LB
  if (down(5)) out.held.add('Space');   // RB
  // Face buttons -> blinkers (hold) / flash (edge) / confirm (edge).
  if (down(2)) out.held.add('KeyX');    // X  left blinker
  if (down(3)) out.held.add('KeyC');    // Y  headlight flash
  // B : clignotant droit en course, retour (Échap) dans les menus (H6).
  if (down(1)) out.held.add(context === 'menu' ? 'Escape' : 'KeyV');
  if (down(0)) out.held.add('Enter');   // A  confirm
  // D-pad -> arrows (menu navigation).
  if (down(12)) out.held.add('ArrowUp');
  if (down(13)) out.held.add('ArrowDown');
  if (down(14)) out.held.add('ArrowLeft');
  if (down(15)) out.held.add('ArrowRight');
  return out;
}

// Keyboard state. `held` tracks keys currently down, `pressed` tracks
// keys that went down this frame (edge detection, cleared by endFrame).
// Gamepad state lives in parallel (`gpHeld`/`gpPressed`) so a physical key
// and a gamepad button never un-hold each other; isDown/wasPressed merge both.
export class Input {
  constructor() {
    this.held = new Set();
    this.pressed = new Set();
    this.chars = []; // printable characters typed since the last drain (text fields)
    // Gamepad mirror state (idea 8). gpSteer/gpThrottle are analog drive axes.
    this.gpHeld = new Set();
    this.gpPressed = new Set();
    this._gpPrevHeld = new Set();
    this.gpSteer = 0;
    this.gpThrottle = 0;
    // Guarded so Input is constructible in a headless test (no window).
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', (e) => {
        const code = eventCode(e);
        if (PREVENT_DEFAULT_KEYS.has(code)) e.preventDefault();
        if (!e.repeat) this.pressed.add(code);
        this.held.add(code);
        // Single printable characters (letters, digits, space...) for text input.
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          this.chars.push(e.key);
        }
      });
      window.addEventListener('keyup', (e) => this.held.delete(eventCode(e)));
      window.addEventListener('blur', () => { this.held.clear(); this.gpHeld.clear(); this.gpPressed.clear(); });
    }
  }

  isDown(code) { return this.held.has(code) || this.gpHeld.has(code); }
  wasPressed(code) { return this.pressed.has(code) || this.gpPressed.has(code); }

  // Poll the Gamepad API once per frame (call before reading input). `getPads`
  // is injectable for tests; defaults to navigator.getGamepads(). Recomputes
  // gpHeld from the live button state and derives gpPressed as the set of codes
  // that went down since the last poll (edge), so wasPressed fires once per press.
  // `context` ('race' | 'menu') est passé tel quel à mapGamepad — voir H6.
  pollGamepad(getPads, context = 'race') {
    let pads;
    try {
      if (typeof getPads === 'function') pads = getPads();
      else if (typeof navigator !== 'undefined' && navigator.getGamepads) pads = navigator.getGamepads();
      else pads = [];
    } catch (_) { pads = []; }
    let gp = null;
    for (const p of pads || []) { if (p && p.connected !== false) { gp = p; break; } }
    const m = mapGamepad(gp, context);
    this.gpSteer = m.steer;
    this.gpThrottle = m.throttle;
    const prev = this._gpPrevHeld;
    const edge = new Set();
    for (const c of m.held) if (!prev.has(c)) edge.add(c);
    this.gpPressed = edge;
    this.gpHeld = m.held;
    this._gpPrevHeld = new Set(m.held);
  }

  // Virtual keys (touch controls, see src/touch.js): the same held/pressed
  // semantics as physical keys. setVirtual manages a hold; virtualTap is
  // edge-only and never touches `held`, so it cannot get stuck.
  setVirtual(code, down) {
    if (down) { this.pressed.add(code); this.held.add(code); }
    else this.held.delete(code);
  }
  virtualTap(code) { this.pressed.add(code); }

  // Characters typed since the last call (empty string when none).
  drainChars() {
    const text = this.chars.join('');
    this.chars.length = 0;
    return text;
  }

  endFrame() {
    this.pressed.clear();
    this.gpPressed.clear();
    this.chars.length = 0; // undrained characters are dropped each frame
  }

  // Returns {throttle: -1..1, steer: -1 (left)..1 (right)} for the car.
  // Analog gamepad axes win when active; keyboard/D-pad digital fills the rest.
  readDrive() {
    let steer = this.gpSteer;
    let throttle = this.gpThrottle;
    if (!steer) {
      const left = this.isDown('ArrowLeft') || this.isDown('KeyA');
      const right = this.isDown('ArrowRight') || this.isDown('KeyD');
      steer = (right ? 1 : 0) - (left ? 1 : 0);
    }
    if (!throttle) {
      const up = this.isDown('ArrowUp') || this.isDown('KeyW');
      const down = this.isDown('ArrowDown') || this.isDown('KeyS');
      throttle = (up ? 1 : 0) - (down ? 1 : 0);
    }
    return { throttle, steer };
  }
}
