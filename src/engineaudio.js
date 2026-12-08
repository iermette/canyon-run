// Engine sound synthesised from the tachometer reading (Web Audio, zero deps).
// Two detuned oscillators (saw fundamental + square sub-octave) through a
// lowpass whose cutoff and gain follow rpm/load — the pitch IS the engine:
//   firing frequency ≈ rpm/60 × 2 fires per revolution = rpm/30 Hz.
// The AudioContext can only be created inside a user gesture (autoplay policy),
// so main.js calls unlock() from introGesture(); every method is a safe no-op
// when there is no audio device or we are running under Node (tests).

export const REV_IDLE = 800;   // dial idle — mirrors speedometer's RPM_IDLE
export const REV_CEIL = 7900;  // rev ceiling while stationary (just under the 8000 pin)
// Régime de référence de assets/engine_loop.wav (généré par tools/gen_engine_wav.py).
// Le sample est calé sur ce régime ; playbackRate = rpm / ENGINE_BASE_RPM le fait
// monter en pitch ET tempo avec le compte-tours — le principe de TMRpcm (WAV lu en
// vitesse variable), transposé en Web Audio.
export const ENGINE_BASE_RPM = 2000;
// Rétonage global : tout est joué à rpm×PITCH (sample ET oscillateurs ensemble,
// sinon les deux couches battent entre elles). 0.6 ≈ 5 demi-tons sous le réel :
// demande utilisateur « trop aigu ». C'est LE knob de hauteur — une seule valeur.
export const ENGINE_PITCH = 0.6;
const ENGINE_WAV = 'assets/engine_loop.wav';
const RISE_RATE = 5200;        // rpm/s while the throttle is held on the grid
const FALL_RATE = 3400;        // rpm/s back to idle when released

// Pure countdown-rev dynamics: hold the throttle before GO and the engine winds
// up in place (sound + needle), release and it falls back to idle. No physics —
// the car stays frozen on the grid; this is theatre, and good theatre.
export class CountdownRevs {
  constructor() { this.rpm = REV_IDLE; }
  reset() { this.rpm = REV_IDLE; }
  // throttle: drive.throttle (-1..1). Only positive throttle winds up.
  update(dt, throttle) {
    if (!(dt > 0)) return this.rpm;
    if (throttle > 0) this.rpm = Math.min(REV_CEIL, this.rpm + RISE_RATE * dt);
    else this.rpm = Math.max(REV_IDLE, this.rpm - FALL_RATE * dt);
    return this.rpm;
  }
}

export class EngineAudio {
  constructor() {
    this.ctx = null;
    this.dead = false;      // no Web Audio (old browser / Node): stay silent forever
    this.master = null;     // load-scaled gain node
    this.osc1 = null;       // saw, fundamental
    this.osc2 = null;       // square, sub-octave (thump)
    this.filter = null;
  }

  // Must be called synchronously inside a user gesture (first key/click).
  unlock() {
    if (this.dead) return;
    try {
      const AC = typeof AudioContext !== 'undefined' ? AudioContext
        : (typeof webkitAudioContext !== 'undefined' ? webkitAudioContext : null);
      if (!AC) { this.dead = true; return; }
      if (this.ctx) {
        if (this.ctx.state === 'suspended') {
          const p = this.ctx.resume();
          if (p && p.catch) p.catch(() => {}); // resume outside a gesture can reject
        }
        return;
      }
      const ctx = new AC();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 0; // silent until setRpm winds it up
      // Compression douce : les réglages par défaut (ratio 12) écrasaient le dynamisme
      // et assourdissaient — seuil haut, ratio bas, genou large.
      const comp = ctx.createDynamicsCompressor(); // safety: no clipping on rev spikes
      comp.threshold.value = -14; comp.ratio.value = 3.5; comp.knee.value = 18;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 400;
      filter.Q.value = 1.2;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = REV_IDLE * ENGINE_PITCH / 30;
      const g1 = ctx.createGain(); g1.gain.value = 0.5;
      const osc2 = ctx.createOscillator();
      osc2.type = 'square';
      osc2.frequency.value = REV_IDLE * ENGINE_PITCH / 60; // sub-octave: body under the saw
      const g2 = ctx.createGain(); g2.gain.value = 0.35;

      osc1.connect(g1).connect(filter);
      osc2.connect(g2).connect(filter);
      filter.connect(comp).connect(master).connect(ctx.destination);
      osc1.start(); osc2.start();

      this.master = master; this.filter = filter;
      this.osc1 = osc1; this.osc2 = osc2;
      this.sampleGain = ctx.createGain();
      this.sampleGain.gain.value = 0.9;
      this.sampleGain.connect(filter); // le sample passe par le même shaping
      this.loadSample(ctx);
    } catch {
      this.dead = true; // no audio device — the game stays silent, never crashes
    }
  }

  // TMRpcm-style sample layer : fetch + decode assets/engine_loop.wav once, then
  // a looping AudioBufferSourceNode whose playbackRate IS the engine speed.
  // Missing file / decode failure → oscillators alone still sound (graceful).
  loadSample(ctx) {
    if (typeof fetch !== 'function') return;
    fetch(ENGINE_WAV)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((ab) => ctx.decodeAudioData(ab))
      .then((buf) => {
        if (!this.ctx || this.dead) return;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        // Rate initial : idle. setRpm() le pilote ensuite via setTargetAtTime.
        src.playbackRate.value = REV_IDLE / ENGINE_BASE_RPM;
        src.connect(this.sampleGain);
        src.start();
        this.sampleSrc = src;
      })
      .catch(() => { /* pas de sample : la synthèse oscillateurs suffit */ });
  }

  // rpm: engine speed (dial units); load01: 0..1 throttle-ish weight for gain/brightness.
  setRpm(rpm, load01 = 1) {
    if (!this.ctx || this.dead) return;
    try {
      const t = this.ctx.currentTime;
      const r = Math.max(200, Math.min(9000, rpm));
      // Tout est rétoné d'un même facteur : fundamental ET sample suivent rp/30.
      const rp = r * ENGINE_PITCH;
      const f = Math.max(16, rp / 30); // firing frequency — the pitch of the engine
      const load = Math.max(0, Math.min(1, load01));
      this.osc1.frequency.setTargetAtTime(f, t, 0.03);
      this.osc2.frequency.setTargetAtTime(f / 2, t, 0.03);
      // Brighter + louder under load; the lowpass opens with revs so top-end screams.
      // Plafond relevé (6000→11000) et coefficients plus hauts : l'assourdissement
      // venait du filtre trop fermé + compresseur serré, pas de la hauteur seule.
      this.filter.frequency.setTargetAtTime(Math.min(11000, 250 + f * (8 + 14 * load)), t, 0.05);
      const vol = 0.03 + 0.15 * load; // idle is a murmur, full throttle roars
      this.master.gain.setTargetAtTime(vol, t, 0.06);
      if (this.sampleSrc) {
        // Cœur du principe TMRpcm : la vitesse de lecture du WAV EST le régime,
        // rétonée par ENGINE_PITCH comme les oscillateurs.
        const rate = Math.max(0.12, Math.min(6, rp / ENGINE_BASE_RPM));
        this.sampleSrc.playbackRate.setTargetAtTime(rate, t, 0.03);
      }
    } catch { /* device went away mid-race: stay silent */ }
  }

  // Fade the engine out when leaving the race phases (garage/menu/scoreboard).
  silence() {
    if (!this.ctx || this.dead) return;
    try { this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08); } catch {}
  }
}
