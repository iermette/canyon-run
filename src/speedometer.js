// Dashboard instruments (point 4): analog needle gauges + digital readout,
// drawn on pure canvas. During a race they form the bottom instrument pod
// (drawDashboard): tachometer left, speedometer right, digital km/h between.
//
// Graduations follow real instrument clusters:
//   · tachometer 0–8 (×1000 rpm), minor ticks every 500, red zone from ~6.8k;
//   · speedometer scaled per car — dial max = the car's top speed + 20 km/h of
//     headroom, major ticks every 100 (or 200 on big dials), minor ticks in
//     between. Real clusters do this: each model gets its own range ending
//     just past its top speed, and the steps are round numbers.
//
// Engine rpm is a simple 6-speed gearbox model (engineRpm): the needle sweeps
// low→high through each gear's band of road speed, idles at 800 when stopped,
// and pins on the 8k limiter under NOS/turbo over-rev.
//
// Palette is the game's own (dark face, amber accent #f5a623, red redline),
// NOT a modern-web palette.

const TAU = Math.PI * 2;
const START = (135 * Math.PI) / 180; // lower-left
const SWEEP = (270 * Math.PI) / 180; // sweep clockwise through the top
const AMBER = '#f5a623';
const RED = '#ff5a4e';
const FAINT = 'rgba(232,237,244,0.55)';

// ---- engine model: road speed -> rpm (6-speed gearbox) -----------------------
const RPM_IDLE = 800;    // stopped, engine idling
const RPM_LOW = 2200;    // just after a shift
const RPM_HIGH = 7600;   // shift point at the end of each gear
const RPM_MAX = 8000;    // dial max — NOS pins the needle here (limiter)
const RPM_REDLINE = 6800;
const GEARS = 6;

// Road speed as a fraction of the car's stock top speed maps onto the gearbox:
// gear g covers [g/6, (g+1)/6] of that range, rpm sweeping LOW→HIGH within it.
// Past the stock top (NOS/turbo) the last gear over-revs and the limiter holds
// the needle at 8 — exactly how a real tach behaves past redline.
export function engineRpm(speedKmh, topKmh) {
  if (!(topKmh > 0)) return RPM_IDLE;
  const f = Math.max(0, speedKmh) / topKmh;
  if (f <= 0.0005) return RPM_IDLE;
  const g = Math.min(GEARS - 1, Math.floor(f * GEARS));
  const within = f * GEARS - g; // 0..1 through the gear (>1 past top speed)
  return Math.min(RPM_MAX, RPM_LOW + (RPM_HIGH - RPM_LOW) * within);
}

// ---- needle inertia ---------------------------------------------------------
// A real gauge has mass: its needle lags the engine/roadspeed instead of snapping
// to it every frame. The physics speed can jitter (drag equilibrium, slip scrub,
// gear-shift sawtooth); showing it raw reads as an erratic needle.
//   · tachometer (idea 9): underdamped spring — the needle overshoots a shift and
//     settles back, like a real gauge with mass. Semi-implicit Euler; stable for
//     dt ≤ 0.05 (main.js clamps dt to that).
//   · speedometer: exponential ease (a touch slower than the tach used to be).
// State is module-level: one dashboard on screen at a time, and both self-correct
// after any jump (new race/car via resetNeedles).
let _rpmShown = RPM_IDLE;
let _speedShown = 0;
let _rpmVel = 0;      // idea 9: needle velocity (spring)
let _vibPhase = 0;    // idea 9: redline vibration phase
const SPEED_LAG = 6;   // 1/s — speedometer damping
const RPM_SPRING_K = 120;        // stiffness — the tach has mass
const RPM_DAMP_RATIO = 0.55;     // underdamped: visible overshoot on shifts
const RPM_DAMP = 2 * Math.sqrt(RPM_SPRING_K) * RPM_DAMP_RATIO;

// Reset the needles (call on race start so a new run doesn't ease from stale values).
export function resetNeedles() {
  _rpmShown = RPM_IDLE;
  _speedShown = 0;
  _rpmVel = 0;
  _vibPhase = 0;
}

// Test hook (idées 9) : état brut des aiguilles — pas utilisé par le jeu lui-même.
export function debugNeedles() { return { rpm: _rpmShown, vel: _rpmVel }; }

// Idea 9: past the redline the needle shivers around its pin, like a real tach
// hitting its rev limiter. Amplitude grows with the over-rev.
function redlineJitter(rpm, dt) {
  if (rpm <= RPM_REDLINE) return rpm;
  _vibPhase += dt * 46; // ~7 Hz shiver
  const over = Math.min(1, (rpm - RPM_REDLINE) / (RPM_MAX - RPM_REDLINE));
  return rpm + Math.sin(_vibPhase) * 130 * over;
}

// ---- shared dial pieces ----------------------------------------------------
function face(ctx, cx, cy, r) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fillStyle = '#10141c';
  ctx.fill();
  ctx.lineWidth = Math.max(2, r * 0.06);
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.stroke();
}

function needle(ctx, cx, cy, r, frac) {
  const na = START + SWEEP * Math.max(0, Math.min(1, frac));
  const px = (a, rad) => cx + Math.cos(a) * rad;
  const py = (a, rad) => cy + Math.sin(a) * rad;
  ctx.beginPath();
  ctx.moveTo(px(na + Math.PI, r * 0.14), py(na + Math.PI, r * 0.14));
  ctx.lineTo(px(na, r * 0.80), py(na, r * 0.80));
  ctx.lineWidth = Math.max(2.5, r * 0.06);
  ctx.lineCap = 'round';
  ctx.strokeStyle = AMBER;
  ctx.stroke();
  // hub
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.12, 0, TAU);
  ctx.fillStyle = AMBER;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.05, 0, TAU);
  ctx.fillStyle = '#10141c';
  ctx.fill();
}

// ---- tachometer: 0–8 (×1000 rpm), red zone from the redline -------------------
export function drawTachometer(ctx, cx, cy, r, rpm) {
  const frac = Math.max(0, Math.min(1, rpm / RPM_MAX));
  const ang = (v) => START + SWEEP * (v / RPM_MAX);
  const px = (a, rad) => cx + Math.cos(a) * rad;
  const py = (a, rad) => cy + Math.sin(a) * rad;

  face(ctx, cx, cy, r);

  // redline band along the rim (6.8k → 8), like a real cluster
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.81, ang(RPM_REDLINE), ang(RPM_MAX));
  ctx.lineWidth = Math.max(2, r * 0.12);
  ctx.strokeStyle = RED;
  ctx.stroke();

  // ticks: major every 1000 rpm (labelled 0–8), minor every 500
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let v = 0; v <= RPM_MAX; v += 500) {
    const a = ang(v);
    const major = v % 1000 === 0;
    ctx.beginPath();
    ctx.moveTo(px(a, major ? r * 0.72 : r * 0.78), py(a, major ? r * 0.72 : r * 0.78));
    ctx.lineTo(px(a, r * 0.88), py(a, r * 0.88));
    ctx.lineWidth = Math.max(1.5, r * (major ? 0.035 : 0.02));
    ctx.strokeStyle = v >= RPM_REDLINE ? RED : FAINT;
    ctx.stroke();
    if (major && r > 40) {
      ctx.font = `700 ${Math.max(8, r * 0.16)}px system-ui, sans-serif`;
      ctx.fillStyle = v >= RPM_REDLINE ? RED : 'rgba(232,237,244,0.8)';
      ctx.fillText(String(v / 1000), px(a, r * 0.54), py(a, r * 0.54));
    }
  }

  needle(ctx, cx, cy, r, frac);

  if (r > 30) {
    ctx.font = `600 ${Math.max(8, r * 0.13)}px system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(232,237,244,0.6)';
    ctx.fillText('RPM ×1000', cx, cy + r * 0.45);
  }
}

// ---- speedometer: round steps, dial max scaled to the car ----------------------
export function drawSpeedometer(ctx, cx, cy, r, speedKmh, opts = {}) {
  const maxKmh = Math.max(100, opts.maxKmh || 400);
  const label = opts.label || 'km/h';
  // Real clusters use round steps: labels every 100 km/h (every 200 when the
  // dial is tall, to keep the numbers from crowding), minors in between.
  const labelStep = maxKmh > 600 ? 200 : 100;
  const minorStep = labelStep / 2;
  const frac = Math.max(0, Math.min(1, speedKmh / maxKmh));
  const ang = (v) => START + SWEEP * (v / maxKmh);
  const px = (a, rad) => cx + Math.cos(a) * rad;
  const py = (a, rad) => cy + Math.sin(a) * rad;

  face(ctx, cx, cy, r);

  // ticks: majors on the label step (long + numbered), minors between (short)
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let v = 0; v <= maxKmh; v += minorStep) {
    const a = ang(v);
    const major = v % labelStep === 0;
    ctx.beginPath();
    ctx.moveTo(px(a, major ? r * 0.72 : r * 0.79), py(a, major ? r * 0.72 : r * 0.79));
    ctx.lineTo(px(a, r * 0.88), py(a, r * 0.88));
    ctx.lineWidth = Math.max(1.5, r * (major ? 0.035 : 0.02));
    ctx.strokeStyle = major ? FAINT : 'rgba(232,237,244,0.3)';
    ctx.stroke();
    if (major && r > 40) {
      ctx.font = `700 ${Math.max(8, r * 0.15)}px system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(232,237,244,0.8)';
      ctx.fillText(String(v), px(a, r * 0.54), py(a, r * 0.54));
    }
  }

  needle(ctx, cx, cy, r, frac);

  if (r > 30) {
    ctx.font = `600 ${Math.max(8, r * 0.14)}px system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(232,237,244,0.6)';
    ctx.fillText(label, cx, cy + r * 0.45);
  }
}

// ---- the bottom instrument pod (race HUD) ------------------------------------
// Pod height: a slim full-width strip on portrait phones (the touch buttons sit
// above it), the roomy centered pod on landscape/desktop. Shared with touch.js so
// both agree on where the strip ends.
export function dashPodH(w, h) {
  return h > w * 1.15 ? Math.min(h * 0.16, 132) : Math.min(h * 0.30, 200);
}

export function drawDashboard(ctx, w, h, opts = {}) {
  const speedKmh = Math.max(0, opts.speedKmh || 0);
  const topKmh = opts.topKmh > 0 ? opts.topKmh : 0;
  // Dial range follows the car: stock top + 20 km/h of headroom, so a
  // full-throttle needle sits near the end of the dial like a real cluster
  // (fixed 400 when no vehicle stats are available). NOS/turbo overshoot pins
  // the needle at max, the same limiter feel the tach already has past top.
  const maxKmh = topKmh > 0 ? topKmh + 20 : 400;

  // Needle inertia: the tach is a spring (idea 9), the speedo eases exponentially.
  // The digital readout follows the eased speed so number and needle stay in sync.
  const dt = Math.max(0, opts.dt || 1 / 60);
  // rpmOverride : pendant le compte à rebours, main.js pilote le régime à la main
  // (réving sur place — la voiture est figée, mais le moteur tourne).
  const targetRpm = Number.isFinite(opts.rpmOverride) ? opts.rpmOverride : engineRpm(speedKmh, topKmh);
  _rpmVel += (RPM_SPRING_K * (targetRpm - _rpmShown) - RPM_DAMP * _rpmVel) * dt;
  _rpmShown += _rpmVel * dt;
  _speedShown += (speedKmh - _speedShown) * Math.min(1, SPEED_LAG * dt);
  const vibRpm = redlineJitter(_rpmShown, dt);

  // Mobile compact mode: no panel background at all — a small semi-transparent
  // cluster (tach | digital km/h | speedo) sitting close together at the bottom
  // centre, so the instruments stop eating screen real estate on phones.
  if (opts.compact) {
    ctx.save();
    ctx.globalAlpha = 0.62;
    const r = Math.min(h * 0.10, w * 0.125, 50);
    const cy = h - r - 8;
    // Tight cluster: the two dials nearly touch, digital readout in the gap.
    drawTachometer(ctx, w / 2 - r * 1.45, cy, r, vibRpm);
    drawSpeedometer(ctx, w / 2 + r * 1.45, cy, r, _speedShown, { maxKmh, label: 'km/h' });
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const ds = Math.min(r * 0.72, 34);
    ctx.font = `700 ${ds}px "Courier New", monospace`;
    ctx.fillStyle = AMBER;
    ctx.fillText(String(Math.round(_speedShown)), w / 2, cy - ds * 0.16);
    ctx.font = `600 ${Math.max(9, ds * 0.3)}px system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(232,237,244,0.6)';
    ctx.fillText('KM/H', w / 2, cy + ds * 0.58);
    ctx.restore();
    return;
  }

  // Pod: rounded-top panel flush with the bottom of the screen.
  const portrait = h > w * 1.15;
  const ph = dashPodH(w, h);
  const pw = portrait ? w : Math.min(w * 0.7, 820);
  const x0 = (w - pw) / 2, y0 = h - ph;
  ctx.save();
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x0, y0, pw, ph + 24, [16, 16, 0, 0]);
  else ctx.rect(x0, y0, pw, ph + 24);
  const grad = ctx.createLinearGradient(0, y0, 0, h);
  grad.addColorStop(0, 'rgba(18,22,32,0.94)');
  grad.addColorStop(1, 'rgba(8,10,16,0.97)');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(245,166,35,0.35)'; // amber hairline along the pod
  ctx.stroke();

  // Instruments: tach left, speedometer right, digital readout between.
  const r = Math.min(ph * 0.36, pw * 0.15);
  const cy = y0 + ph * 0.52;
  drawTachometer(ctx, x0 + pw * 0.17, cy, r, vibRpm);
  drawSpeedometer(ctx, x0 + pw * 0.83, cy, r, _speedShown, { maxKmh, label: 'km/h' });

  // Digital km/h (follows the eased needle so both agree).
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const ds = Math.min(ph * 0.34, 64);
  ctx.font = `700 ${ds}px "Courier New", monospace`;
  ctx.fillStyle = AMBER;
  ctx.fillText(String(Math.round(_speedShown)), w / 2, cy - ds * 0.16);
  ctx.font = `600 ${Math.max(10, ds * 0.26)}px system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(232,237,244,0.6)';
  ctx.fillText('KM/H', w / 2, cy + ds * 0.58);
  ctx.restore();
}