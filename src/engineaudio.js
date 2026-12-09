// Engine sound: real exhaust recordings (sathyaram/exhaustnotes, CC-BY-4.0) played at variable speed.
// The TMRpcm principle: playbackRate IS the engine speed — rate = rpm × 1.35 / redline maps
// the tachometer to pitch+tempo together. Each vehicle gets its own recording via soundFor().
// Fallback ONLY: oscillator synthesis when no recording is available (EVs, missing files).
// When a real voice layer is playing, the synth bus is muted — never both at once.
// The AudioContext can only be created inside a user gesture (autoplay policy),
// so main.js calls unlock() from introGesture(); every method is a safe no-op
// when there is no audio device or we are running under Node (tests).
//
// Idée 9 (ressenti sonore) : trois couches ajoutées par-dessus le moteur —
// screech de dérapage (bandpass sur bruit blanc, fréquence+pitch sur la dose de
// glisse), whoosh de l'injection NOS, bips de décompte (3-2-1-GO). Le screech
// contourne le master (sa propre gain) pour rester audible même moteur au
// ralenti ; les bips contournent tout (osc court + envelope) et n'utilisent
// aucun asset.
import { playbackRate as clipPlaybackRate } from './engineSounds.js';
import { MAX_SLIP } from './car.js';

export const REV_IDLE = 800;   // dial idle — mirrors speedometer's RPM_IDLE
export const REV_CEIL = 7900;  // rev ceiling while stationary (just under the 8000 pin)
// Régime de référence de assets/engine_loop.wav (généré par tools/gen_engine_wav.py).
// Le sample est calé sur ce régime ; playbackRate = rpm / ENGINE_BASE_RPM le fait
// monter en pitch ET tempo avec le compte-tours — le principe de TMRpcm (WAV lu en
// vitesse variable), transposé en Web Audio.
// Rétonage global pour la synthèse oscillateurs (fallback uniquement).
// Les vrais enregistrements utilisent leur propre redline par clip.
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

// ---- idée 9 : crissement de pneus, whoosh NOS, bips de décompte ----
// Dose de crissement pure (testable sans Web Audio) : sous SQUEAL_SLIP le pneu
// ne crie pas (seuil dur), la dose monte en s^1.3 avec la glisse au-delà du
// seuil et se module par la fraction de vitesse ; sous 16 % de la pointe on
// coupe — à basse dose le crissement ne doit pas devenir un mur sonique.
// squealGain() retourne 0..1 ; setSqueal() la multiplie par SQUEAL_MIX.
export const SQUEAL_SLIP = 0.06;  // rad — seuil dur : en dessous, aucun crissement
export const SQUEAL_MIX = 0.22;   // gain max du nœud de crissement (sous le moteur)
const SQUEAL_CUT = 0.16;          // sous 16 % de la pointe → coupe
const BEEP_BASE = 520;            // Hz des chiffres 3-2-1 — même ton pour tous
const BEEP_GO = 1240;             // Hz du bip de GO — plus aigu, le départ explose
const WHOOSH_GAIN = 1.1;          // pointe du whoosh NOS (enveloppe courte)

export function squealGain(slip, speedFrac) {
  const s = Math.max(0, Math.min(1, (Math.abs(slip) - SQUEAL_SLIP) / (MAX_SLIP - SQUEAL_SLIP)));
  const v = Math.max(0, Math.min(1, speedFrac));
  const dose = Math.pow(s, 1.3) * v;
  return dose < SQUEAL_CUT ? 0 : dose;
}

// Bip de décompte : même ton pour tous les chiffres (3-2-1), plus aigu pour le GO.
export function beepHz(digit) {
  return digit <= 0 ? BEEP_GO : BEEP_BASE;
}

export class EngineAudio {
  constructor() {
    this.ctx = null;
    this.dead = false;      // no Web Audio (old browser / Node): stay silent forever
    this.master = null;     // load-scaled gain node
    this.osc1 = null;       // saw, fundamental (fallback synthesis)
    this.osc2 = null;       // square, sub-octave (thump)
    this.filter = null;
    this.voiceClipId = null; // current vehicle's exhaust recording
    this.voiceSrc = null;    // AudioBufferSourceNode for the real recording
    this.voiceGain = null;   // gain node for the voice layer
    this.synthBus = null;    // gain node gating ALL synthesis (osc + loop sample)
    this.volumeScale = 1;    // idée 2 (réglages) : multiplicateur de volume moteur
    // idée 9 : screech (bruit blanc → bandpass → sa propre gain, bypass master),
    // whoosh NOS (même chaîne, buffer différent), bips (osc + envelope courts).
    this.squealSrc = null;
    this.squealGain = null;
    this.squealFilter = null;
    this.noiseBuf = null;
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

      // Crissement de pneus : bruit blanc en boucle → bandpass → gain propre.
      // Créé en PREMIER (chaîne indépendante du moteur) : le gain part de 0 et
      // n'est piloté que par setSqueal() ; la chaîne court DIRECTEMENT vers
      // ctx.destination (contournement du master) : le crissement doit rester
      // audible même moteur coupé (ralenti, pause, fin de manche).
      const squealSrc = ctx.createBufferSource();
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2), ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      squealSrc.buffer = buf;
      squealSrc.loop = true;
      const squealFilter = ctx.createBiquadFilter();
      squealFilter.type = 'bandpass';
      squealFilter.frequency.value = 1400;
      squealFilter.Q.value = 1.1;
      const squealGain = ctx.createGain();
      squealGain.gain.value = 0; // silencieux jusqu'au premier setSqueal
      squealSrc.connect(squealFilter);
      squealFilter.connect(squealGain);
      squealGain.connect(ctx.destination);
      squealSrc.start();
      this.noiseBuf = buf;
      this.squealSrc = squealSrc;
      this.squealGain = squealGain;
      this.squealFilter = squealFilter;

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
      // Synth bus : tout ce qui est synthèse (osc + sample généré) passe par ici.
      // Mis à 0 dès qu'une voix réelle joue — jamais les deux couches à la fois.
      this.synthBus = ctx.createGain();
      this.synthBus.gain.value = 1;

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
      filter.connect(this.synthBus);
      this.synthBus.connect(comp); // la synthèse est gated par synthBus
      comp.connect(master).connect(ctx.destination);

      osc1.start(); osc2.start();

      this.master = master; this.filter = filter;
      this.osc1 = osc1; this.osc2 = osc2;
      this.sampleGain = ctx.createGain();
      this.sampleGain.gain.value = 0.9;
      this.sampleGain.connect(filter); // le sample de synthèse passe par le même shaping
      this.voiceGain = ctx.createGain();
      this.voiceGain.gain.value = 1.0;
      this.voiceGain.connect(comp); // la voix réelle bypass le filtre ET le synthBus (déjà équilibrée)
      this.loadSample(ctx);
      this.loadVoice(ctx);
    } catch {
      this.dead = true; // no audio device — the game stays silent, never crashes
    }
  }

  // TMRpcm-style synthesis fallback: fetch + decode assets/engine_loop.wav once.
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
        src.playbackRate.value = REV_IDLE / 2000; // ENGINE_BASE_RPM was 2000
        src.connect(this.sampleGain);
        src.start();
        this.sampleSrc = src;
      })
      .catch(() => { /* pas de sample : la synthèse oscillateurs suffit */ });
  }

  // Load the real exhaust recording for the current vehicle.
  loadVoice(ctx) {
    if (!this.voiceClipId || typeof fetch !== 'function') return;
    const path = `assets/engine_sounds/${this.voiceClipId}.wav`;
    fetch(path)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((ab) => ctx.decodeAudioData(ab))
      .then((buf) => {
        if (!this.ctx || this.dead) return;
        // Stop the previous voice source if any
        if (this.voiceSrc) {
          try { this.voiceSrc.stop(); } catch {}
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.playbackRate.value = 1.0; // setRpm() will drive it
        src.connect(this.voiceGain);
        src.start();
        this.voiceSrc = src;
        // La voix réelle est là : on coupe TOUTE la synthèse (osc + sample généré).
        if (this.synthBus) {
          try { this.synthBus.gain.setTargetAtTime(0, ctx.currentTime, 0.05); } catch {}
        }
      })
      .catch(() => { /* missing recording → synthesis fallback stays audible */ });
  }

  // Set the current vehicle's exhaust recording (null = EV/silent → synth fallback).
  setVoice(clipId) {
    if (this.dead || clipId === this.voiceClipId) return;
    this.voiceClipId = clipId;
    if (!this.ctx || this.dead) return;
    if (clipId) {
      this.loadVoice(this.ctx);
    } else {
      // EV / pas d'enregistrement : on arrête la voix et on rend la synthèse.
      if (this.voiceSrc) {
        try { this.voiceSrc.stop(); } catch {}
        this.voiceSrc = null;
      }
      if (this.synthBus) {
        try { this.synthBus.gain.setTargetAtTime(1, this.ctx.currentTime, 0.05); } catch {}
      }
    }
  }

  // rpm: engine speed (dial units); load01: 0..1 throttle-ish weight for gain/brightness.
  setRpm(rpm, load01 = 1) {
    if (!this.ctx || this.dead) return;
    try {
      const t = this.ctx.currentTime;
      const r = Math.max(200, Math.min(9000, rpm));
      const load = Math.max(0, Math.min(1, load01));
      
      // Real recording layer: playbackRate IS the engine speed.
      if (this.voiceSrc && this.voiceClipId) {
        const rate = clipPlaybackRate(r, this.voiceClipId);
        this.voiceSrc.playbackRate.setTargetAtTime(rate, t, 0.03);
      }
      
      // Synthesis fallback layer: oscillators + lowpass.
      const rp = r * ENGINE_PITCH;
      const f = Math.max(16, rp / 30); // firing frequency — the pitch of the engine
      this.osc1.frequency.setTargetAtTime(f, t, 0.03);
      this.osc2.frequency.setTargetAtTime(f / 2, t, 0.03);
      // Brighter + louder under load; the lowpass opens with revs so top-end screams.
      this.filter.frequency.setTargetAtTime(Math.min(11000, 250 + f * (8 + 14 * load)), t, 0.05);
      const vol = (0.03 + 0.15 * load) * this.volumeScale; // idle is a murmur, full throttle roars — idée 2 : scale du réglage
      this.master.gain.setTargetAtTime(vol, t, 0.06);
      if (this.sampleSrc) {
        // Cœur du principe TMRpcm : la vitesse de lecture du WAV EST le régime.
        const rate = Math.max(0.12, Math.min(6, rp / 2000));
        this.sampleSrc.playbackRate.setTargetAtTime(rate, t, 0.03);
      }
    } catch { /* device went away mid-race: stay silent */ }
  }

  // Idée 2 (réglages) : volume moteur en % (0..100, défaut 100). Le gain est
  // réappliqué au prochain setRpm — la course l'appelle chaque frame.
  setVolume(pct) {
    this.volumeScale = Math.max(0, Math.min(100, Number(pct) || 0)) / 100;
  }

  // M9 : échantillon de test moteur (~1 s) — un bref « régime » synthétisé (rampe
  // de montée puis de descente) audible au volume réglé (volumeScale). Routeé hors
  // master (qui est à 0 en menu) via sa propre gain, comme le screech. Mort ou
  // sans contexte : no-op sûr (jamais de crash, headless inclus).
  playSample() {
    if (this.dead || !this.ctx) return;
    try {
      const ctx = this.ctx;
      const t = ctx.currentTime;
      const dur = 1.0;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      const f0 = Math.max(40, REV_IDLE * ENGINE_PITCH / 30); // fréquence de ralenti
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(f0 * 4, t + dur * 0.5); // monte
      osc.frequency.exponentialRampToValueAtTime(f0, t + dur);           // redescend
      const gain = ctx.createGain();
      const peak = Math.max(0.0001, 0.25 * this.volumeScale); // au volume réglé
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(peak, t + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain);
      gain.connect(ctx.destination); // hors master (à 0 en menu), comme le screech
      osc.start(t);
      osc.stop(t + dur + 0.02);
      osc.onended = () => { try { osc.disconnect(); gain.disconnect(); } catch {} };
    } catch { /* échantillon manqué : jamais de crash */ }
  }

  // Fade the engine out when leaving the race phases (garage/menu/scoreboard).
  // Le screech est coupé ici aussi : il vit en dehors du master, sinon il
  // survivrait au garage/pause/tableau.
  silence() {
    if (!this.ctx || this.dead) return;
    try { this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08); } catch {}
    try {
      if (this.squealGain) this.squealGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
    } catch {}
  }

  // idée 9 : crissement de pneus. slip = dose de glisse (rad, saturée à MAX_SLIP
  // par car.js), speedFrac = |v|/topSpeed. La fréquence du bandpass monte avec la
  // vitesse ET la glisse (le pneu qui décroche change de voix), le gain =
  // squealGain() × SQUEAL_MIX. Appelé chaque frame par main.js.
  setSqueal(slip, speedFrac) {
    if (!this.ctx || this.dead || !this.squealGain) return;
    try {
      const t = this.ctx.currentTime;
      const v = Math.max(0, Math.min(1, speedFrac));
      const slipRatio = Math.max(0, Math.min(1, (Math.abs(slip) - SQUEAL_SLIP) / (MAX_SLIP - SQUEAL_SLIP)));
      const gain = squealGain(slip, v) * SQUEAL_MIX;
      const freq = 700 + 900 * v + 800 * slipRatio;
      this.squealGain.gain.setTargetAtTime(gain, t, 0.05);
      this.squealFilter.frequency.setTargetAtTime(freq, t, 0.04);
    } catch { /* device went away: le crissement se tait, jamais de crash */ }
  }

  // idée 9 : whoosh de l'injection NOS — rafale de bruit blanc filtrée passe-bas
  // (~0.45 s), déclenchée par main.js sur activate(). Décalée de 60 ms pour ne
  // pas écraser le craquement du relais.
  nosWhoosh() {
    if (!this.ctx || this.dead || !this.noiseBuf) return;
    try {
      const ctx = this.ctx;
      const t = ctx.currentTime + 0.06;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2400, t);
      filter.frequency.exponentialRampToValueAtTime(300, t + 0.4);
      filter.Q.value = 0.8;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(WHOOSH_GAIN * 0.5, t + 0.05);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      src.connect(filter);
      filter.connect(env);
      env.connect(ctx.destination);
      src.start(t);
      src.stop(t + 0.5);
      src.onended = () => { try { src.disconnect(); filter.disconnect(); env.disconnect(); } catch {} };
    } catch { /* pas de whoosh : la NOS reste audible via le moteur */ }
  }

  // idée 9 : bip de décompte. digit 3/2/1 = même blip court (beepHz), digit 0 =
  // le GO, plus aigu et plus long. Oscillateur jetable (start/stop + onended →
  // disconnect) : rien ne fuit.
  countdownBeep(digit) {
    if (!this.ctx || this.dead) return;
    try {
      const ctx = this.ctx;
      const t = ctx.currentTime + 0.02;
      const go = digit <= 0;
      const freq = beepHz(digit);
      const dur = go ? 0.3 : 0.12;
      const osc = ctx.createOscillator();
      osc.type = go ? 'square' : 'sine';
      osc.frequency.setValueAtTime(freq, t);
      if (go) osc.frequency.exponentialRampToValueAtTime(freq * 1.5, t + dur * 0.6);
      const env = ctx.createGain();
      const peak = go ? 0.5 : 0.32;
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(peak, t + 0.015);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(env);
      env.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
      osc.onended = () => { try { osc.disconnect(); env.disconnect(); } catch {} };
    } catch { /* bip manqué : le décompte reste visible */ }
  }
}
