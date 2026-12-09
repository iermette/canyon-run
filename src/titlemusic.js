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
    this.volume = 1;                 // idée 2 (réglages) : volume de base 0..1, posé par setVolume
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

  // Idée 2 (réglages) : volume musique en % (0..100, défaut 100). Appliqué
  // aussitôt si la lecture tourne (pas de fondu en cours) ; le fondu de stop()
  // restaure this.volume à la fin.
  setVolume(pct) {
    this.volume = Math.max(0, Math.min(100, Number(pct) || 0)) / 100;
    if (this._fadeTimer === null) this.audio.volume = this.volume;
  }

  // M9 : échantillon de test (~1 s) pour entendre le volume musique tel qu'il est
  // réglé. Joué sur un élément Audio séparé — `this.audio` (la musique en cours)
  // n'est jamais touché, donc rien n'est coupé (le navigateur mixture les pistes).
  // Pas de fichier d'échantillon dédié : on prélève le thème lui-même.
  playSample() {
    try {
      const src = this.audio.currentSrc || this.audio.src;
      if (!src) return;
      const s = new Audio(src);
      s.volume = this.volume; // le volume réglé (0..1)
      const p = s.play();
      if (p && p.catch) p.catch(() => {}); // autoplay refusé : silencieux, jamais de crash
      if (this._sampleTimer) clearTimeout(this._sampleTimer);
      this._sampleTimer = setTimeout(() => { try { s.pause(); } catch { /* déjà arrêté */ } }, 1000);
    } catch { /* pas d'API Audio (headless) : échantillon sauté */ }
  }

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
        a.volume = this.volume; // restore la base (idée 2) pour la prochaine visite
      }
    }, 50);
  }
}