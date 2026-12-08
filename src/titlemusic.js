// Title-screen opening theme (src passed in by main.js, currently assets/Checkpoint Alpha.mp3 —
// loops on the title screen regardless of length).
//
// Browser autoplay policy decides when we can hear it:
//   - allowed (repeat visitor / permissive policy): tryStart() on load plays it
//     right away, looping under the title screen.
//   - blocked (first visit, phones): play() rejects; main.js then routes the first
//     key/click through unlock(), which is called synchronously inside the user
//     event — the one context every browser accepts. That gesture is consumed (the
//     title stays up) so the theme is actually heard before entering the garage.
export class TitleMusic {
  constructor(src) {
    this.audio = new Audio(src);
    this.audio.loop = true;          // attract mode: loop while the title screen is up
    this.audio.preload = 'auto';
    this.playing = false;
    this.blocked = false;            // autoplay refused: first gesture must unlock
    this._fails = 0;                 // give up after repeated failures (no audio device?)
    this._fadeTimer = null;
  }

  // Attempt playback. Resolves true when audible, false when the browser refuses
  // (NotAllowedError) or the file cannot play. Safe to call from a user gesture.
  start() {
    const p = this.audio.play();
    if (!p || !p.catch) return Promise.resolve(true); // ancient browsers: assume OK
    return p.then(
      () => { this.playing = true; this.blocked = false; this._fails = 0; return true; },
      () => { this._fails++; return false; },
    );
  }

  // True while the first gesture should enable sound instead of dismissing.
  canUnlock() { return !this.playing && this._fails < 2; }

  // Fade out over fadeMs, then pause — called when leaving the title screen.
  stop(fadeMs = 900) {
    if (this._fadeTimer !== null) clearInterval(this._fadeTimer);
    if (!this.playing) return;
    const a = this.audio;
    const v0 = a.volume;
    const t0 = performance.now();
    this._fadeTimer = setInterval(() => {
      const k = Math.min(1, (performance.now() - t0) / fadeMs);
      a.volume = v0 * (1 - k);
      if (k >= 1) {
        clearInterval(this._fadeTimer);
        this._fadeTimer = null;
        a.pause();
        a.currentTime = 0;
        a.volume = v0; // restore for the next visit
      }
    }, 50);
  }
}