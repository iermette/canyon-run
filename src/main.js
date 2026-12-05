import { createWorld, pointAt, placeOnTrack } from './world.js';
import { Car } from './car.js';
import { DriftFX } from './driftfx.js';
import { Camera } from './camera.js';
import { Input } from './input.js';
import { getHitObstacle, isOffTrack, waterContact } from './collision.js';
import { GameState, State } from './gameState.js';
import { chaseTarget } from './turbo.js';
import { contactBump, PUSHER_SLOWDOWN, vehicleById } from './bump.js';
import { resolveCarOverlap } from './solidity.js';
import { Garage } from './garage.js';
import { CircuitMenu } from './circuitmenu.js';
import { Net } from './net.js';
import { Remotes } from './remotes.js';
import { loadTextures } from './textures.js';
import { drawSpeedometer } from './speedometer.js';
import { makeConfig } from './circuitgen.js';
import { RecordsStore, circuitKey, fmtTime } from './records.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

let dpr = 1;
function resize() {
  dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(window.innerWidth * dpr);
  canvas.height = Math.floor(window.innerHeight * dpr);
}
window.addEventListener('resize', resize);
resize();

// 8-bit tiles: load grass + asphalt and turn them into repeating patterns.
// Fire-and-forget — drawScene falls back to the flat colors until they're in.
loadTextures(ctx);

// ---- multiplayer wiring -------------------------------------------------------
const playerName = new URLSearchParams(location.search).get('name') || '';
const net = new Net();
const remotes = new Remotes();
let mode = 'solo';            // 'mp' once the room connection is up
let wasMp = false;            // ever connected to a room (for the CONN LOST hint)
let myId = null;              // my player id in the room
let finishedTimes = new Map();// remote id -> finish time (for the position label)
let bumpCooldowns = new Map(); // remote id -> last rear-end shove (ms)
let lastS = 0;                // my arc-length on the track (snapshots + ranking)
let snapAccum = 0;
let finishSent = false;

const garage = new Garage();
garage.shareUrl = location.href.split('#')[0];
garage.draftName = playerName; // prefill the name screen from ?name=... if present
const circuitMenu = new CircuitMenu();

// Per-circuit records: solo keeps a browser store (localStorage, survives
// restarts); mp keeps the in-memory server store (shared across rooms, dies
// with the process) — the server records every finish, the client displays.
const soloRecords = new RecordsStore(typeof localStorage !== 'undefined' ? localStorage : null);
let soloConfig = null;        // config of the circuit being raced (solo)
let soloNewRecord = false;    // this race set a new record (finish-screen star)
let soloRecordLogged = false; // one record per race (transition to FINISHED)

function tryConnect() { net.connect(playerName); }
net.on('connect', () => { mode = 'mp'; wasMp = true; garage.mode = 'mp'; });
net.on('fail', () => setTimeout(tryConnect, 5000)); // server down / room full: retry
net.on('disconnect', () => {
  // Keep racing locally; remote cars fade out via snapshot staleness.
  mode = 'solo';
  garage.mode = 'solo';
  setTimeout(tryConnect, 3000);
});

net.on('lobby', (m) => {
  if (phase === 'scoring') { phase = 'garage'; scoreData = null; } // "next": back to the menu
  if (phase !== 'garage' && phase !== 'intro') return; // ignore lobby updates mid-round
  myId = m.you;
  finishedTimes.clear();
  remotes.clear();
  bumpCooldowns.clear();
  garage.setLobby(m.players, m.you, m.family);
  garage.raceInProgress = m.phase !== 'lobby';
  if (m.phase === 'lobby') {
    // Preview the track everyone will race on. The road widens with the
    // number of connected players (same formula as server/room.js).
    const wf = Math.min(1 + (m.players.length - 1) * 0.09, 2.3);
    world = createWorld(m.seed, { widthFactor: wf });
    car.world = world;
    car.reset();
    camera.snapTo(car.x, car.y);
    gameState.reset();
  }
});

net.on('family', (m) => {
  // Shared family draw (point 1): the server drew ONE family for the whole room.
  // Apply it — spins the wheel to it, locks the picker, and stops re-requesting.
  if ((phase !== 'garage' && phase !== 'intro') || typeof m.id !== 'number') return;
  garage.applyFamily(m.id);
});

// Circuit selection window (mp): the server designates a decider; everyone
// else follows read-only. The decider's live values are relayed as
// 'circuitValue' messages and mirrored here for the spectators.
net.on('circuit', (m) => {
  // The window opens server-side: everyone (including spectators, who never
  // pressed Enter) transitions to the circuit phase. The finalized broadcast
  // (done) is ignored — the countdown message follows and drives the transition.
  if (!m || m.done) return;
  if (phase !== 'garage' && phase !== 'circuit') return; // stale broadcast
  phase = 'circuit';
  circuitMenu.setMode('mp');
  circuitMenu.setDecider(m.deciderId === myId, m.deadline);
  // The decider broadcasts their starting config once so spectators mirror it
  // immediately (they only see live edits afterwards).
  if (m.deciderId === myId) net.send({ t: 'circuitValue', config: circuitMenu.config });
  refreshCircuitRecords();
});
net.on('circuitValue', (m) => {
  if (phase !== 'circuit') return;
  if (!m || m.deciderId === myId) return; // never trust our own echo
  circuitMenu.setConfig(m.config);
  refreshCircuitRecords(); // the circuit changed under the card: refresh it
});

net.on('countdown', (m) => {
  const slot = m.slots.find((s) => s.id === myId);
  if (!slot) return; // not in this round (joined mid-race): wait for the next one
  world = createWorld(m.seed, { widthFactor: m.widthFactor, startLineS: m.startLineS, config: m.circuit });
  car.world = world;
  const p = pointAt(world.cl, slot.s);
  const pos = placeOnTrack(world.cl, slot.s, slot.off);
  car.x = pos.x; car.y = pos.y; car.angle = p.angle; car.speed = 0;
  lastS = slot.s; finishSent = false; snapAccum = 0;
  remotes.clear(); finishedTimes.clear(); bumpCooldowns.clear();
  for (const pl of m.players) {
    if (pl.id !== myId) remotes.setMeta(pl.id, { name: pl.name, color: pl.color, vehicleId: pl.vehicleId });
  }
  // Own car uses the vehicle id the server broadcast, so everyone's windows
  // show the same sprite for every player (startRace() only covers solo).
  const me = m.players.find((pl) => pl.id === myId);
  car.setVehicle(vehicleById(me ? me.vehicleId : garage.selected.id));
  car.resetNOS(); // fresh NOS packs each race (point 2)
  phase = 'countdown';
  gameState.beginCountdown(m.duration / 1000, true); // synced: the server's 'go' ends it
  camera.snapTo(car.x, car.y);
});

net.on('go', () => {
  if (phase !== 'countdown') return;
  phase = 'racing';
  gameState.go();
});

net.on('snap', (m) => remotes.update(m.id, m));
net.on('finished', (m) => {
  finishedTimes.set(m.id, m.time);
  const rc = remotes.cars.get(m.id); // keep their car frozen at the finish line
  if (rc) rc.frozen = true;
});
net.on('left', (m) => { remotes.remove(m.id); finishedTimes.delete(m.id); });
net.on('splash', (m) => remotes.splash(m.id)); // another racer went into the drink
net.on('push', (m) => {
  // Someone rear-ended us: get shoved along their collision vector.
  if (typeof m.dx === 'number' && typeof m.dy === 'number' && m.v > 0) {
    car.applyKnock(m.dx, m.dy, m.v);
  }
});

// ---- synchronized round end (mp) -------------------------------------------------
// The first car across the line starts a 15s grace (late racers can still cross),
// then a synchronized 3-2-1 ends the round for EVERY screen at once, and the
// shared scoreboard is revealed. "Suivant" (or Enter) sends 'next' to everyone.
net.on('raceEnding', (m) => {
  raceEndingUntil = m.graceUntil; // HUD countdown; the race keeps going for stragglers
});
net.on('ending', (m) => {
  endingAt = m.endsAt;
  raceEndingUntil = 0;
  phase = 'ending'; // the synchronized 3-2-1 (car frozen, waiting for the scoreboard)
});
net.on('scoreboard', (m) => {
  scoreData = { round: m.round, family: m.family, results: m.results, totals: m.totals,
    circuit: m.circuit, records: m.records || [], newRecords: m.newRecords || [] };
  phase = 'scoring'; // the shared scoreboard is up for everyone
});
net.on('records', (m) => {
  // Answer to a 'records' query: the server's (in-memory) records for the
  // queried config — feeds the circuit menu's card.
  if (phase !== 'circuit') return;
  circuitMenu.setRecords(m.entries || []);
});

// ---- game objects -------------------------------------------------------------
let world = createWorld(); // fresh random track on load (createWorld(0) = classic)
const car = new Car(world);
const driftFX = new DriftFX(); // tire smoke + skid marks (local player only)
const camera = new Camera();
camera.snapTo(car.x, car.y);
const input = new Input();
const gameState = new GameState(car);

// Intro screen (Power Drift key art, generated with ComfyUI): shown on load
// until any key or click. Falls back to a plain dark screen if the PNG is missing.
const introImg = new Image();
introImg.src = 'assets/intro.png';

let phase = 'intro'; // intro -> garage -> countdown -> racing -> ending -> scoring
let waterWarn = false; // one wheel is already in the drink (HUD hint)
let turboState = null; // null | 'ready' | 'on' (HUD hint, see turbo.js)
// Synchronized round end (mp): grace deadline, 3-2-1 deadline, scoreboard data.
let raceEndingUntil = 0; // first finish -> 15s grace for the late racers to cross
let endingAt = 0;        // the synchronized 3-2-1 deadline (the server's 'ending')
let scoreData = null;    // { round, family, results, totals } from the 'scoreboard'
tryConnect();

// Mouse picking in the garage: the canvas is fullscreen, so client coords are
// already the screen-space coords the garage draws its cards in.
canvas.addEventListener('click', (e) => {
  if (phase === 'intro') { dismissIntro(); return; }
  if (phase === 'scoring') { net.send({ t: 'next' }); return; } // "Suivant": back to the menu
  if (phase === 'circuit') { dispatchCircuitAction(circuitMenu.handleClick(e.clientX, e.clientY)); return; }
  if (phase !== 'garage' || !garage.nameDone) return;
  const action = garage.handleClick(e.clientX, e.clientY);
  if (action === 'select' && mode === 'mp') {
    garage.localReady = false; // new selection: my 'ready' is stale
    net.send({ t: 'vehicle', vehicleId: garage.selected.id });
  } else if (action === 'confirm') {
    if (mode === 'solo') openCircuitMenuSolo();
    else if (!garage.localReady) { garage.localReady = true; net.send({ t: 'ready', vehicleId: garage.selected.id }); }
    else { openCircuitMenuMp(); net.send({ t: 'start' }); }
  }
});

// Circuit-selection window: entry, actions, andsolo/mp confirmation.
// Keep the circuit menu's records card in sync with the config being shown:
// solo reads the localStorage store directly; mp asks the in-memory server store.
function refreshCircuitRecords() {
  if (mode === 'mp' && net.connected) net.send({ t: 'records', config: circuitMenu.config });
  else circuitMenu.setRecords(soloRecords.get(circuitKey(circuitMenu.config)));
}
function openCircuitMenuSolo() {
  phase = 'circuit';
  circuitMenu.setMode('solo');
  circuitMenu.setDecider(true, 0);
  refreshCircuitRecords();
}
function openCircuitMenuMp() {
  phase = 'circuit';
  circuitMenu.setMode('mp');
  circuitMenu.setDecider(false, 0); // until the server broadcasts the real decider
  refreshCircuitRecords();
}
function confirmCircuitSolo() {
  const config = circuitMenu.config;
  soloConfig = config; // the circuit this race's record will key off
  switchWorld(createWorld(config.seed, { config }));
  startRace();
}
function dispatchCircuitAction(action) {
  if (action === 'back') {
    if (mode === 'solo') phase = 'garage'; // mp: the window is server-side
    return;
  }
  if (action === 'confirm') {
    if (mode === 'solo') confirmCircuitSolo();
    else net.send({ t: 'circuit', config: circuitMenu.config });
    return;
  }
  if (action === 'randomize') {
    circuitMenu.randomize();
    refreshCircuitRecords();
    if (mode === 'mp' && circuitMenu.editable) net.send({ t: 'circuitValue', config: circuitMenu.config });
    return;
  }
  if (action === 'edited') {
    refreshCircuitRecords();
    if (mode === 'mp' && circuitMenu.editable) net.send({ t: 'circuitValue', config: circuitMenu.config });
  }
}

function startRace() {
  soloNewRecord = false;
  soloRecordLogged = false;
  car.setVehicle(garage.selected);
  car.resetNOS(); // fresh NOS packs each race (point 2)
  driftFX.reset();
  phase = 'countdown';
  gameState.reset(); // local checkered countdown, then GO
  camera.snapTo(car.x, car.y);
}

function toGarage() {
  phase = 'garage';
  car.reset();
  driftFX.reset();
  gameState.reset();
  camera.snapTo(car.x, car.y);
}

// Replace the current track: new world, respawn the car, recenter the camera.
function switchWorld(next) {
  world = next;
  car.world = next;
  car.reset();
  driftFX.reset(); // marks live in the old track's coordinates
  camera.snapTo(car.x, car.y);
  gameState.reset();
}

// "POS k/n" for multiplayer: count racers ahead of me (finished ones always are).
function myPositionLabel() {
  const n = 1 + remotes.cars.size;
  if (n <= 1) return null;
  let ahead = 0;
  const iAmFinished = gameState.state === State.FINISHED;
  for (const id of remotes.cars.keys()) {
    const finT = finishedTimes.get(id);
    if (iAmFinished) {
      if (finT !== undefined && finT < gameState.time) ahead++;
    } else if (finT !== undefined || (remotes.cars.get(id)?.s ?? 0) > lastS) {
      ahead++;
    }
  }
  return `POS ${ahead + 1}/${n}`;
}

// Small debug hook (used by browser tests; harmless in production).
window.__canyonRun = {
  get world() { return world; },
  get car() { return car; },
  get remotes() { return remotes; },
  get phase() { return phase; },
  get gsState() { return gameState.state; },
  get driftFX() { return driftFX; },
};

let last = performance.now();

// Game loop: a throw inside a screen's update/render must not freeze the whole
// game — a dead RAF chain means nothing (not even the keyboard) ever responds
// again. The body is guarded: the error is logged and the loop keeps running.
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); // clamp big hitches
  last = now;
  try {
    frameBody(now, dt);
  } catch (err) {
    console.error('[Canyon Run] frame error:', err);
  } finally {
    input.endFrame(); // consume this frame's keys even when the body threw
  }
  requestAnimationFrame(frame);
}

function frameBody(now, dt) {
  // ---- update ----
  if (phase === 'intro') {
    if (input.pressed.size > 0) dismissIntro(); // any key skips the intro
  } else if (phase === 'garage') {
    const action = garage.update(input);
    if (action === 'name') {
      // Tell the room our name so other players see it (queued until connected).
      net.send({ t: 'name', name: garage.name });
    } else if (action === 'confirm' && mode === 'solo') openCircuitMenuSolo();
    else if (mode === 'mp' && action === 'ready') net.send({ t: 'ready', vehicleId: garage.selected.id });
    else if (mode === 'mp' && action === 'vehicle') net.send({ t: 'vehicle', vehicleId: garage.selected.id });
    else if (mode === 'mp' && action === 'start') { openCircuitMenuMp(); net.send({ t: 'start' }); }
    else if (mode === 'mp' && action === 'draw') net.send({ t: 'draw' });
  } else if (phase === 'circuit') {
    dispatchCircuitAction(circuitMenu.update(input));
  } else if (phase === 'countdown') {
    gameState.update(dt, world); // checkered countdown display
    if (gameState.state !== State.COUNTDOWN) phase = 'racing'; // solo GO (mp waits for the server's 'go')
  } else if (phase === 'racing') {
    waterWarn = false;
    turboState = null;
    // Signals + headlight (point 3): X left, C flash, V right. Held keys are
    // set every frame; the headlight flash is a single press.
    car.turnLeft = input.isDown('KeyX');
    car.turnRight = input.isDown('KeyV');
    if (input.wasPressed('KeyC')) car.flashHeadlights();
    // NOS (point 2): F fires one of two packs; steering near-locked while it
    // fires, so it's only safe on a straight. Player's call, no refusal.
    if (gameState.state === State.PLAYING && input.wasPressed('KeyF')) car.nos.activate();
    if (gameState.state === State.PLAYING) {
      // Turbo: hold Space while a car is ahead on the track; it cuts off
      // when our nose comes level with theirs (chaseTarget goes null).
      const chase = chaseTarget(world, car, remotes, now);
      const turbo = chase !== null && input.isDown('Space');
      turboState = chase === null ? null : (turbo ? 'on' : 'ready');
      // Surface for friction (car.update Option B): in-water beats the road
      // classification, off-track grass is the only other non-road surface.
      const surfInfo = world.trackInfoAt(car.x, car.y);
      const preDrink = waterContact(car, world);
      const surface = preDrink.wet > 0 ? 'water' : (isOffTrack(surfInfo) ? 'grass' : 'track');
      car.update(dt, { ...input.readDrive(), turbo }, surface);
      driftFX.update(car, dt); // smoke + skid marks follow the slide
      const hit = getHitObstacle(car, world.obstacles);
      const drink = hit ? { wet: 0, sunk: false } : waterContact(car, world);
      if (hit) {
        gameState.crash({ x: car.x, y: car.y });
      } else if (drink.sunk) {
        // Two opposite wheels in the water: plouf! and back to the start line.
        gameState.splash({ x: car.x, y: car.y });
        if (mode === 'mp' && net.connected) net.send({ t: 'splash' });
      } else {
        waterWarn = drink.wet > 0; // a wheel over the edge is still survivable
        const info = world.trackInfoAt(car.x, car.y);
        if (isOffTrack(info)) car.applyOffRoad(dt); // grass/water slows the car down
      }

      // Rear-end shove: my nose in contact with another racer's tail pushes
      // them along the collision vector — the server relays it, they apply
      // the knockback to their own car (see server/room.js 'push').
      if (mode === 'mp' && net.connected) {
        for (const c of remotes.cars.values()) {
          if (c.frozen) continue; // parked at the finish line: solid decor
          const pos = remotes.sampleAt(c.id, now);
          if (!pos) continue;
          const bump = contactBump(car, { id: c.id, ...pos }, vehicleById(c.vehicleId), now, bumpCooldowns);
          if (bump) {
            net.send({ t: 'push', id: c.id, dx: bump.dirX, dy: bump.dirY, v: bump.v });
            car.speed *= PUSHER_SLOWDOWN; // the impact costs me some momentum
          }
        }
      }

      // Solidity: eject our car out of any overlap with another car, so two
      // sprites can never ride on top of each other (see solidity.js).
      resolveCarOverlap(car, remotes, now, dt);
    }

    gameState.update(dt, world); // timer, win check, crash -> reset countdown
    lastS = world.trackInfoAt(car.x, car.y).s;

    if (mode === 'mp' && net.connected) {
      snapAccum += dt;
      if (snapAccum >= 1 / 15) { // ~15 position updates per second
        snapAccum = 0;
        net.send({ t: 'snap', x: car.x, y: car.y, a: car.angle, s: lastS });
      }
      if (gameState.state === State.FINISHED && !finishSent) {
        finishSent = true;
        net.send({ t: 'finish', time: gameState.time });
      }
    } else if (gameState.state === State.FINISHED && !soloRecordLogged) {
      // Per-circuit record, solo: the moment the line is crossed, log the time
      // to the browser store (once per race). In mp the server does the same
      // on its side (room.js) — the client only displays the shared scoreboard.
      soloRecordLogged = true;
      const rec = soloRecords.record(circuitKey(soloConfig), garage.name || 'Pilot', gameState.time);
      soloNewRecord = rec.isNew;
    }

    // R/Space after finishing -> back to the garage. In mp the server already
    // removed us from the race, so we simply wait for the next lobby.
    if (gameState.state === State.FINISHED && (input.wasPressed('KeyR') || input.wasPressed('Space'))) {
      toGarage();
    }

    // N/C: solo only — in mp the track is shared and server-assigned.
    if (mode !== 'mp') {
      if (input.wasPressed('KeyN')) { switchWorld(createWorld()); soloConfig = makeConfig({ seed: world.seed }); }
      else if (input.wasPressed('KeyT')) { switchWorld(createWorld(0)); soloConfig = null; } // classic
    }

    // G: back to the garage. In mp this abandons the race for me only.
    if (gameState.state !== State.FINISHED && input.wasPressed('KeyG')) {
      if (mode === 'mp' && net.connected) net.send({ t: 'quit' });
      toGarage();
    }
  } else if (phase === 'ending') {
    // The synchronized 3-2-1 is up: the car is frozen and we wait for the
    // server's 'scoreboard' (it arrives when the 3-2-1 hits zero).
  } else if (phase === 'scoring') {
    // The shared scoreboard is up: Enter/Space/N (or the "Suivant" click)
    // ends the round for everyone -> the server sends the next lobby.
    if (input.wasPressed('Enter') || input.wasPressed('Space') || input.wasPressed('KeyN')) {
      net.send({ t: 'next' });
    }
  }

  camera.update(dt, car);

  // ---- render ----
  const w = canvas.width / dpr;
  const h = canvas.height / dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  if (phase === 'intro') { drawIntroScreen(ctx, w, h, now); return; }

  camera.apply(ctx, w, h); // world space: car stays (near) centered
  world.draw(ctx, w, h);
  driftFX.drawMarks(ctx); // rubber lines UNDER the cars
  if (phase !== 'garage' && phase !== 'circuit') remotes.draw(ctx, now);
  car.draw(ctx);
  driftFX.drawSmoke(ctx); // smoke OVER the car, for depth
  gameState.drawImpactFx(ctx, now); // crash ring, or the plouf! over the sinking car
  camera.restore(ctx);     // back to screen space

  if (phase === 'garage') {
    garage.draw(ctx, w, h);
  } else if (phase === 'circuit') {
    circuitMenu.draw(ctx, w, h);
  } else if (phase === 'ending') {
    drawEndingOverlay(ctx, w, h, endingAt, now);
  } else if (phase === 'scoring') {
    drawScoreboard(ctx, w, h, scoreData, myId);
  } else {
    const info = world.trackInfoAt(car.x, car.y);
    let trackLabel = world.seed === 0 ? 'CLASSIC' : '#' + world.seed;
    if (wasMp && !net.connected) trackLabel += ' · CONN LOST'; // was mp, dropped mid-race
    gameState.drawHUD(ctx, w, h, info.section.name, isOffTrack(info),
      trackLabel, car.vehicle.short, myPositionLabel(), waterWarn, turboState);
    // Speedometer (point 4): needle gauge, top-right, on every screen.
    const gR = Math.min(56, Math.max(42, h * 0.11));
    drawSpeedometer(ctx, w - gR - 22, gR + 22, gR, car.speed, { maxKmh: 900, label: 'km/h' });
    // Grace countdown: the first car crossed the line; late racers can still cross.
    if (raceEndingUntil > 0) drawGraceOverlay(ctx, w, raceEndingUntil, now);
    // Solo finish: the circuit's records (localStorage) with a new-record star.
    // In mp the equivalent lives on the shared scoreboard.
    if (mode !== 'mp' && gameState.state === State.FINISHED) {
      drawSoloRecords(ctx, w, h, soloRecords.get(circuitKey(soloConfig)), soloNewRecord);
    }
  }
}

// ---- intro screen -----------------------------------------------------------------

function dismissIntro() { phase = 'garage'; }

// Power Drift title screen: the ComfyUI key art (assets/intro.png) cover-fitted,
// darkened, with the game title over it. Any key or click dismisses it into the
// garage. If the image is missing the screen still works (dark bg + text).
function drawIntroScreen(ctx, w, h, now) {
  ctx.save();
  ctx.fillStyle = '#0a0c10';
  ctx.fillRect(0, 0, w, h);
  const img = introImg;
  if (img.complete && img.naturalWidth > 0) {
    // cover fit: scale to fill the viewport, center-crop the overflow
    const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }
  // dark scrim so the title reads on any art
  ctx.fillStyle = 'rgba(6,8,12,0.5)';
  ctx.fillRect(0, 0, w, h);
  const grad = ctx.createLinearGradient(0, h * 0.55, 0, h);
  grad.addColorStop(0, 'rgba(6,8,12,0)');
  grad.addColorStop(1, 'rgba(6,8,12,0.85)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, h * 0.55, w, h * 0.45);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Title: the game's amber accent (#f5a623), Courier identity like the HUD.
  const ts = Math.min(w * 0.115, h * 0.24, 150);
  ctx.font = `bold ${ts}px "Courier New", monospace`;
  ctx.lineWidth = Math.max(4, ts * 0.06);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(0,0,0,0.75)';
  ctx.strokeText('POWER DRIFT', w / 2, h * 0.40);
  ctx.fillStyle = '#f5a623';
  ctx.fillText('POWER DRIFT', w / 2, h * 0.40);
  // Tagline
  ctx.font = `bold ${Math.max(14, ts * 0.17)}px "Courier New", monospace`;
  ctx.fillStyle = '#cfd6e6';
  ctx.fillText('D R I F T   ·   N I T R O   ·   C A N Y O N', w / 2, h * 0.40 + ts * 0.78);
  // Pulsing hint
  ctx.globalAlpha = 0.55 + 0.45 * Math.sin(now / 320);
  ctx.font = `bold ${Math.max(13, ts * 0.15)}px "Courier New", monospace`;
  ctx.fillStyle = '#ffd23e';
  ctx.fillText('APPUIE SUR UNE TOUCHE OU CLIQUE POUR JOUER', w / 2, h - Math.max(48, h * 0.09));
  ctx.restore();
}

// ---- synchronized round end: overlays -----------------------------------------

// Grace countdown (phase 'racing', after the first finish): "la manche se termine
// dans Xs". Late racers can still cross the line before the 3-2-1.
function drawGraceOverlay(ctx, w, until, now) {
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  if (left <= 0) return;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(0, 0, w, 44);
  ctx.fillStyle = '#f5a623';
  ctx.font = 'bold 18px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`La manche se termine dans ${left}s — franchis la ligne !`, w / 2, 28);
  ctx.restore();
}

// The synchronized 3-2-1 (phase 'ending'): a big countdown that ends for everyone
// at the same instant (the server's 'scoreboard' arrives at zero).
function drawEndingOverlay(ctx, w, h, endingAt, now) {
  const remain = Math.max(0, endingAt - now);
  const n = Math.ceil(remain / 1000); // 3, 2, 1
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.72)';
  ctx.fillRect(0, 0, w, h);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f5a623';
  // Capped like the intro title: the digit must stay readable, not fill the screen.
  const fs = Math.min(Math.min(w, h) * 0.42, 150);
  ctx.font = `bold ${fs}px "Courier New", monospace`;
  ctx.fillText(n > 0 ? String(n) : 'GO !', w / 2, h / 2);
  ctx.font = 'bold 18px "Courier New", monospace';
  ctx.fillStyle = '#cfd6e6';
  ctx.fillText('La manche se termine…', w / 2, h / 2 + fs * 0.85);
  ctx.restore();
}

// The shared scoreboard (phase 'scoring'): results sorted by finish order +
// cumulative totals, for every racer in the room. "Suivant" ends the round.
function drawScoreboard(ctx, w, h, data, meId) {
  if (!data) return;
  const short = (id) => { const v = vehicleById(id); return v ? v.short : '?'; };
  ctx.save();
  ctx.fillStyle = 'rgba(8,10,14,0.94)';
  ctx.fillRect(0, 0, w, h);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#f5a623';
  ctx.font = 'bold 26px "Courier New", monospace';
  ctx.fillText(`${data.round === 1 ? 'MANCHE 1' : 'MANCHE ' + data.round} — CLASSEMENT`, w / 2, 52);
  ctx.fillStyle = '#8b93a7';
  ctx.font = '14px "Courier New", monospace';
  ctx.fillText('trié par ordre d\'arrivée · statistiques cumulées', w / 2, 76);

  // Per-circuit records (the server's in-memory store, shared across rooms):
  // one line under the title, records set during THIS round starred.
  const recs = data.records || [];
  if (recs.length > 0) {
    const newNames = new Set((data.newRecords || []).map((n) => String(n.name).toLowerCase()));
    const parts = recs.slice(0, 3).map((r, i) =>
      `${i + 1}. ${r.name || '?'}${newNames.has(String(r.name).toLowerCase()) ? ' ★' : ''} ${fmtTime(r.time)}`);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd23e';
    ctx.font = 'bold 13px "Courier New", monospace';
    ctx.fillText(`RECORDS CIRCUIT — ${parts.join('   ')}${recs.length > 3 ? ' …' : ''}`, w / 2, 98);
  }

  const rows = data.results || [];
  const top = 112;
  const rowH = 38;
  const maxRows = Math.max(1, Math.min(rows.length, Math.floor((h - top - 110) / rowH)));
  const cols = [
    { label: '', wFrac: 0.06 },
    { label: 'PILOTE', wFrac: 0.30 },
    { label: 'VOITURE', wFrac: 0.24 },
    { label: 'TEMPS', wFrac: 0.18 },
    { label: 'PTS', wFrac: 0.14 },
  ];
  const colX = [];
  let acc = 0.05;
  for (const c of cols) { colX.push(acc); acc += c.wFrac; }

  ctx.font = 'bold 13px "Courier New", monospace';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#8b93a7';
  cols.forEach((c, i) => { if (c.label) ctx.fillText(c.label, colX[i] * w, top - 8); });

  for (let i = 0; i < maxRows; i++) {
    const r = rows[i];
    const y = top + i * rowH + rowH / 2;
    const isMe = r.id === meId;
    ctx.fillStyle = isMe ? 'rgba(245,166,35,0.14)' : (i % 2 ? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.015)');
    ctx.fillRect(0.04 * w, top + i * rowH, 0.92 * w, rowH - 2);
    ctx.textAlign = 'left';
    ctx.fillStyle = r.order === 1 ? '#ffd166' : '#cfd6e6';
    ctx.font = 'bold 16px "Courier New", monospace';
    ctx.fillText(r.order > 0 ? String(r.order) : '·', colX[0] * w + 6, y + 6);
    ctx.fillStyle = isMe ? '#f5a623' : '#e6ebf5';
    ctx.font = (isMe ? 'bold ' : '') + '15px "Courier New", monospace';
    ctx.fillText((r.name || '?') + (isMe ? '  (toi)' : ''), colX[1] * w, y + 6);
    ctx.fillStyle = '#9aa3b7';
    ctx.font = '14px "Courier New", monospace';
    ctx.fillText(short(r.vehicleId), colX[2] * w, y + 6);
    ctx.fillStyle = r.dnf ? '#7a8093' : '#cfd6e6';
    ctx.fillText(r.time == null ? 'DNF' : r.time.toFixed(2) + 's', colX[3] * w, y + 6);
    ctx.fillStyle = '#9aa3b7';
    ctx.fillText(String(r.points), colX[4] * w, y + 6);
  }

  const me = data.totals ? data.totals[meId] : null;
  if (me) {
    ctx.fillStyle = '#8b93a7';
    ctx.font = '13px "Courier New", monospace';
    ctx.fillText(`Ton cumul : ${me.points} pts · ${me.wins} victoire(s) · ${me.races} course(s)`, 0.05 * w, top + maxRows * rowH + 24);
  }

  // "Suivant" button (any click / Enter also works).
  const bw = 200, bh = 46;
  const bx = w / 2 - bw / 2, by = h - bh - 30;
  ctx.fillStyle = '#f5a623';
  ctx.fillRect(bx, by, bw, bh);
  ctx.fillStyle = '#10131a';
  ctx.font = 'bold 18px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('SUIVANT', w / 2, by + bh / 2 + 7);
  ctx.fillStyle = '#8b93a7';
  ctx.font = '12px "Courier New", monospace';
  ctx.fillText('clique (ou Entrée) — la roue retire une catégorie', w / 2, by + bh + 20);
  ctx.restore();
}

// Solo finish screen: the records for the circuit just raced (browser store),
// best first, the new one starred. Sits under the FINISHED banner.
function drawSoloRecords(ctx, w, h, recs, isNew) {
  const baseY = h * 0.3 + 84;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  let y = baseY;
  if (isNew) {
    ctx.font = '800 26px system-ui, sans-serif';
    ctx.lineWidth = 6;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.strokeText('★ NOUVEAU RECORD !', w / 2, y);
    ctx.fillStyle = '#ffd23e';
    ctx.fillText('★ NOUVEAU RECORD !', w / 2, y);
    y += 34;
  }
  ctx.font = '600 15px system-ui, sans-serif';
  if (recs.length === 0) {
    ctx.fillStyle = '#8fa3bf';
    ctx.fillText('Aucun record pour ce circuit — c\'est fait maintenant.', w / 2, y);
  } else {
    for (let i = 0; i < Math.min(3, recs.length); i++) {
      const r = recs[i];
      const star = isNew && i === 0 ? ' ★' : '';
      ctx.fillStyle = i === 0 ? '#ffd23e' : '#cfd6e6';
      ctx.fillText(`${i + 1}. ${fmtTime(r.time)} — ${r.name} · ${r.date}${star}`, w / 2, y + i * 20);
    }
  }
  ctx.restore();
}

requestAnimationFrame(frame);
