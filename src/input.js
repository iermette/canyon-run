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

// Keyboard state. `held` tracks keys currently down, `pressed` tracks
// keys that went down this frame (edge detection, cleared by endFrame).
export class Input {
  constructor() {
    this.held = new Set();
    this.pressed = new Set();
    this.chars = []; // printable characters typed since the last drain (text fields)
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
    window.addEventListener('blur', () => this.held.clear());
  }

  isDown(code) { return this.held.has(code); }
  wasPressed(code) { return this.pressed.has(code); }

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
    this.chars.length = 0; // undrained characters are dropped each frame
  }

  // Returns {throttle: -1..1, steer: -1 (left)..1 (right)} for the car.
  readDrive() {
    const up = this.isDown('ArrowUp') || this.isDown('KeyW');
    const down = this.isDown('ArrowDown') || this.isDown('KeyS');
    const left = this.isDown('ArrowLeft') || this.isDown('KeyA');
    const right = this.isDown('ArrowRight') || this.isDown('KeyD');
    return {
      throttle: (up ? 1 : 0) - (down ? 1 : 0),
      steer: (right ? 1 : 0) - (left ? 1 : 0),
    };
  }
}
