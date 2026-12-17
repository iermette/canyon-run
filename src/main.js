import { createWorld, pointAt, placeOnTrack, SECTION_FR } from './world.js';
import { Car } from './car.js';
import { DriftFX } from './driftfx.js';
import { Camera } from './camera.js';
import { Input } from './input.js';
import { TouchControls } from './touch.js';
import { getHitObstacle, isOffTrack, waterContact, nearMissHits, pickupsHit } from './collision.js';
import { GameState, State, MANUAL_RESPAWN_PENALTY } from './gameState.js';
import { chaseTarget } from './turbo.js';
import { contactBump, PUSHER_SLOWDOWN, vehicleById } from './bump.js';
import { resolveCarOverlap } from './solidity.js';
import { Garage } from './garage.js';
import { CircuitMenu } from './circuitmenu.js';
import { Net } from './net.js';
import { Remotes } from './remotes.js';
import { loadTextures } from './textures.js';
import { drawDashboard, resetNeedles, engineRpm } from './speedometer.js';
import { makeConfig } from './circuitgen.js';
import { RecordsStore, circuitKey, circuitLabel, fmtTime, fmtDelta, starRow, recordsRows } from './records.js';
import { TitleMusic } from './titlemusic.js';
// ---- improvement backlog (update_amelioration.md) ---------------------------------
import { DriftScore, NEAR_MISS_POINTS } from './driftscore.js';    // idées 1+2 : score style + near-miss
import { eventForSeed } from './events.js';                         // idée 4 : modificateur de manche par seed
import { draftTarget, DRAFT_DRAG_MULT } from './draft.js';            // idée 3 : slipstream (MP)
import { GhostRecorder, ghostPoseAt, GhostStore } from './ghost.js';  // idée 5 : fantôme du record perso
import { SpeedFX } from './speedfx.js';                               // idée 8 : particules de vitesse
import { fadeAlpha, roundRectPath } from './utils.js';                                // idée 10 : fondu de transition
import { Pause, PauseMenu } from './pause.js';                                     // idée 1 : pause (Échap/P) — machine à états testable
import { SettingsStore, SettingsMenu, playItemSample, settingsZones, SETTINGS_SECTIONS, SETTINGS_ITEMS } from './settings.js';           // idée 2 : réglages — volumes, shake, flash (persistance localStorage)
import { FavoritesStore } from './favorites.js';                       // M4 : favoris du garage (étoiles, persistés localStorage)
import { NavStack, backTarget } from './navstack.js';                            // H6 : pile d'overlays — retour unifié (Échap/B pop avant tout contrat module)
import { EngineAudio, CountdownRevs } from './engineaudio.js';           // bruit moteur calé sur le régime + réving sur place
import { soundFor } from './engineSounds.js';                           // mapping véhicule → enregistrement d'échappement
import { drawMinimap } from './minimap.js';                              // idée 3 : minimap + flèche de retour (coin haut droit)
import { ToastQueue, recordToastText, garageRandomToastText, garageFavToastText, circuitRandomToastText, mpLeftToastText, settingsResetToastText } from './toasts.js'; // M10 : toasts screen-space (feedback transitoire des actions de menu)
import { HELP_GROUPS, helpFlatRows, helpLayout, helpMaxScroll } from './help.js'; // H10 : écran AIDE/CONTRÔLES — données pures + géométrie (module pur testable)
import { HubMenu, hubItems, hubZones, hubGesture } from './hub.js'; // H1 : hub du titre — menu pur (curseur, zones dessin↔hit-test, premier geste) testable

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

let dpr = 1;
function resize() {
  dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(window.innerWidth * dpr);
  canvas.height = Math.floor(window.innerHeight * dpr);
  // Mobile zoom-out: on small screens (phones/tablets) draw the world slightly
  // smaller so obstacles appear earlier — more reaction time. Threshold at 700px
  // CSS width; below that we scale down to ~0.78, clamped so it never gets tiny.
  const w = window.innerWidth;
  if (w < 700) {
    camera.setMobileZoom(Math.max(0.72, Math.min(1, w / 900)));
  } else {
    camera.setMobileZoom(1);
  }
}
// Best-effort landscape fullscreen (Android Chrome): requestFullscreen() needs a
// user gesture, so we piggyback on the first tap while in landscape. iOS Safari
// refuses it for normal pages — silently ignored there; the PWA "Add to Home
// Screen" route remains the only true fullscreen on iPhone.
let fsTried = false;
function tryLandscapeFullscreen() {
  if (fsTried) return;
  if (window.innerWidth <= window.innerHeight) return; // still portrait: wait for rotation
  const el = document.documentElement;
  if (document.fullscreenElement || document.webkitFullscreenElement) { fsTried = true; return; }
  fsTried = true;
  try {
    const p = el.requestFullscreen ? el.requestFullscreen() : null;
    if (p && p.catch) p.catch(() => {}); // rejection (iOS / permissions): ignore
  } catch (_) { /* not supported: ignore */ }
}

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

// M4 : le store de favoris du garage vit dans localStorage (même garde que
// RecordsStore/GhostStore/SettingsStore plus bas — undefined en test headless).
const garage = new Garage(new FavoritesStore(typeof localStorage !== 'undefined' ? localStorage : null));
garage.shareUrl = location.href.split('#')[0];
garage.draftName = playerName; // prefill the name screen from ?name=... if present
const circuitMenu = new CircuitMenu();
const toasts = new ToastQueue(); // M10 : file de toasts screen-space (purement visuels)

// Per-circuit records: solo keeps a browser store (localStorage, survives
// restarts); mp keeps the in-memory server store (shared across rooms, dies
// with the process) — the server records every finish, the client displays.
const soloRecords = new RecordsStore(typeof localStorage !== 'undefined' ? localStorage : null);
let soloConfig = null;        // config of the circuit being raced (solo)
let soloNewRecord = false;    // this race set a new record (finish-screen star)
let soloRecordLogged = false; // one record per race (transition to FINISHED)
let finishVehicleId = null;   // idée 5 : car raced at the last solo finish (per-vehicle best on the finish screen)
let mpRaceConfig = null;        // M5 : circuit raced in mp (countdown payload) — key of the per-vehicle record
let mpNewVehicleRecord = false; // M5 : this mp finish beat the player's own best with this car (scoreboard ★)
// idée 5 : per-vehicle best time, read live by the garage preview panel
// (last raced circuit — null config maps to the 'classic' key; solo only,
// main.js blanks bestCircuit in mp where records live server-side).
garage.bestFor = (id) => soloRecords.bestForVehicle(circuitKey(soloConfig), id);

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
  garage.setLobby(m.players, m.you, m.family, m.confirmUntil);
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
  mpRaceConfig = m.circuit || null; // M5 : circuit raced in mp — per-vehicle record key
  mpNewVehicleRecord = false;       // M5 : ★ re-armed each round
  remotes.clear(); finishedTimes.clear(); bumpCooldowns.clear();
  for (const pl of m.players) {
    if (pl.id !== myId) remotes.setMeta(pl.id, { name: pl.name, color: pl.color, vehicleId: pl.vehicleId });
  }
  // Own car uses the vehicle id the server broadcast, so everyone's windows
  // show the same sprite for every player (startRace() only covers solo).
  const me = m.players.find((pl) => pl.id === myId);
  const ownVehicle = vehicleById(me ? me.vehicleId : garage.selected.id);
  car.setVehicle(ownVehicle);
  engineAudio.setVoice(soundFor(ownVehicle)); // MP: charge l'enregistrement du véhicule diffusé par le serveur
  car.resetNOS(); // fresh NOS packs each race (point 2)
  if (pendingNosBonus > 0) { car.nos.addCharges(pendingNosBonus); pendingNosBonus = 0; } // idée 1 : bonus de la manche précédente
  driftScore.reset(); ghostRec.reset(); speedFX.reset(); nearMissSeen.clear(); popups.length = 0; draftActive = false; prevTurboOn = false; hitStopUntil = 0; // idée 10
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
net.on('left', (m) => {
  remotes.remove(m.id); finishedTimes.delete(m.id);
  // M10 : toast de départ d'un joueur (seulement si le nom est broadcasté).
  const leftText = mpLeftToastText(m.name);
  if (leftText) toasts.push(leftText);
});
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
resize(); // re-run now that camera exists (sets mobile zoom)
// Keep the canvas backing store in sync with the viewport. Without this, rotating
// a phone leaves the old bitmap stretched by CSS into the new aspect ratio:
// distorted rendering AND hit rects drawn in stale coordinates (the user's
// "ratio pas pris en compte" on Android landscape). resize fires on rotation;
// orientationchange is the legacy belt-and-braces for older WebViews, delayed a
// tick so innerWidth/innerHeight have settled.
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 80));
const input = new Input();
// Mobile touch layer: on-screen buttons feed the very same Input codes as the
// keyboard (see src/touch.js). Dragging the garage list scrolls it; in mp a
// changed selection re-syncs the room exactly like the keyboard path does.
const touch = new TouchControls(canvas, input);
touch.onListDrag = (dy) => {
  if (helpOpen) { // H10 : glisser dans la liste d'aide fait défiler (dy > 0 = doigt vers le haut → lignes suivantes)
    const z = helpLayout(canvas.width / dpr, canvas.height / dpr);
    helpScroll = Math.max(0, Math.min(helpScrollMax(), helpScroll + Math.round(dy / z.rowH)));
    return;
  }
  if (!garage.dragScroll(dy)) return;
  if (mode === 'mp' && net.connected) { garage.localReady = false; net.send({ t: 'vehicle', vehicleId: garage.selected.id }); }
};
// Soft-keyboard sink for the name screen (phones have no physical keyboard).
// index.html ships it, but a stale cached page might not — create it here as a
// fallback so the soft keyboard works even with an old index.html in cache.
function ensureKeyboardSink() {
  let el = document.getElementById('mobile-kbd');
  if (el) return el;
  el = document.createElement('input');
  el.id = 'mobile-kbd';
  el.type = 'text';
  el.maxLength = 16;
  el.autocomplete = 'off';
  el.setAttribute('autocorrect', 'off');
  el.spellcheck = false;
  el.enterKeyHint = 'go';
  el.setAttribute('aria-label', 'Pilot name');
  el.style.cssText = 'position:fixed;left:50%;top:70%;width:1px;height:1px;opacity:0;border:0;padding:0;margin:0;background:transparent;color:transparent;caret-color:transparent;font-size:16px;';
  document.body.appendChild(el);
  return el;
}
const mobileKbd = ensureKeyboardSink();
const gameState = new GameState(car);

// Intro screen (Power Drift key art, generated with ComfyUI): shown on load
// until any key or click. Falls back to a plain dark screen if the PNG is missing.
const introImg = new Image();
introImg.src = 'assets/intro.png';

// Opening theme (assets/Checkpoint Alpha.mp3, deposited track): loops under the
// title screen. Autoplay may be refused by the browser policy — then the first key/click
// enables it (see introGesture); the gesture that unlocks sound is consumed so the theme
// is actually heard before entering the garage.
const titleMusic = new TitleMusic('assets/Checkpoint Alpha.mp3');
const engineAudio = new EngineAudio();   // synthèse Web Audio : le pitch suit le compte-tours
const countdownRevs = new CountdownRevs(); // réving sur place avant le GO (pas de physique)
let lastCountdownDigit = null; // idée 9 : bip à chaque chiffre nouveau du décompte (re-set à l'entrée en phase)
titleMusic.start(); // best-effort: resolves false when blocked, no side effect

// Finish-line assets (ComfyUI-generated, tools/gen_finish.mjs): checkered flag +
// trophy cup shown on the MP scoreboard podium. Missing files degrade gracefully.
const finishFlagImg = new Image();
finishFlagImg.src = 'assets/finish/flag.png';
const finishTrophyImg = new Image();
finishTrophyImg.src = 'assets/finish/trophy.png';

let phase = 'intro'; // intro -> garage -> countdown -> racing -> ending -> scoring
let waterWarn = false; // one wheel is already in the drink (HUD hint)
let turboState = null; // null | 'ready' | 'on' (HUD hint, see turbo.js)
// Synchronized round end (mp): grace deadline, 3-2-1 deadline, scoreboard data.
let raceEndingUntil = 0; // first finish -> 15s grace for the late racers to cross
let endingAt = 0;        // the synchronized 3-2-1 deadline (the server's 'ending')
let scoreData = null;    // { round, family, results, totals } from the 'scoreboard'
// ---- improvement backlog wiring (update_amelioration.md) ---------------------------
const driftScore = new DriftScore();     // idée 1 : score style + chaîne de combo
let pendingNosBonus = 0;                 // idée 1 : charges NOS gagnées pour la manche suivante
const ghostRec = new GhostRecorder();    // idée 5 : enregistre la trajectoire du record perso
const ghostStore = new GhostStore(typeof localStorage !== 'undefined' ? localStorage : null);
const speedFX = new SpeedFX();            // idée 8 : streaks radiaux + poussière hors-piste
let currentEvent = { id: 'none', name: '', desc: '', mods: {} }; // idée 4 : dérivé du seed
let goFlashUntil = 0;                     // idée 7 : flash ambré au GO (horloge rAF)
let prevTurboOn = false;                   // idée 7 : déclenche le shake à l'activation turbo
let hitStopUntil = 0;                      // idée 10 : gel simulé à l'impact (horloge rAF)
const pause = new Pause();                   // idée 1 : machine pause (Échap/P) — fige la sim pendant la course
const pauseMenu = new PauseMenu(mode);       // M1 : menu curseur du menu pause — logique pure, testable
// Idée 2 : réglages — volumes moteur/thème, shake caméra, flash GO (accessibilité,
// WCAG 2.3.1). Persistance localStorage ; le menu est un modal ouvert depuis le
// garage ou la pause (KeyO), pas une phase — la machine à phases reste intacte.
const settings = new SettingsStore(typeof localStorage !== 'undefined' ? localStorage : null);
const settingsMenu = new SettingsMenu(settings); // curseur du menu — logique pure, testable
let settingsOpen = false;                        // modal ouvert ?
// H6 : pile d'overlays — les options d'abord, mais records/aide/menu global
// (H9/H10/H5) suivront. La pile décide qui reprend la main au retour (Échap/B) ;
// le focus est capturé au push pour être restitué au pop.
const nav = new NavStack('base');
function openSettings() {
  settingsOpen = true;
  settingsMenu.reset(); // entrée propre, curseur en tête
  nav.push('settings', { from: pause.on ? 'pause' : phase });
}
function closeSettings() {
  if (backTarget(nav) !== 'overlay') return; // la pile décide : rien à pop, rien à fermer
  settingsOpen = false;
  nav.pop();
  applySettings();
}
applySettings();                                 // appliquer les valeurs persistées dès le démarrage
// H9 : écran RECORDS — lecture seule (records perso soloRecords + marqueurs
// fantômes ghostStore). Empilé comme settings : la pile H6 décide du retour ;
// l'entrée est provisoire (KeyL depuis garage/picker) jusqu'au hub H1. Les
// lignes sont figées à l'ouverture — l'écran n'écrit jamais (critère lecture
// seule) ; le short voiture passe par un résolveur injecté (records.js reste pur).
let recordsOpen = false;
let recordsCursor = 0;
let recordsList = [];
function openRecords() {
  recordsOpen = true;
  recordsList = recordsRows(soloRecords, ghostStore, (id) => { const v = vehicleById(id); return v ? v.short : '?'; });
  recordsCursor = 0;
  nav.push('records', { from: phase });
}
function closeRecords() {
  if (!nav.isTop('records')) return; // la pile décide : seul un records AU SOMMET se referme
  recordsOpen = false;
  recordsList = [];
  nav.pop();
}
// H10 : écran AIDE / CONTRÔLES — lecture seule (données pures HELP_GROUPS de src/help.js).
// Empilé comme settings/records : la pile H6 décide du retour. Entrée provisoire (KeyH
// depuis garage/circuit, même fenêtre) jusqu'au hub (H1). Défilement borné par helpMaxScroll.
let helpOpen = false;
let helpScroll = 0; // ligne d'ancrage du défilement (recadrée à l'affichage, bornée via helpScrollMax)
function helpScrollMax() {
  return helpMaxScroll(HELP_GROUPS, { view: helpLayout(canvas.width / dpr, canvas.height / dpr).view });
}
function openHelp() {
  helpOpen = true;
  helpScroll = 0;
  nav.push('help', { from: phase });
}
function closeHelp() {
  if (!nav.isTop('help')) return; // la pile décide : seul un écran AIDE AU SOMMET se referme
  helpOpen = false;
  helpScroll = 0;
  nav.pop();
}
// H1 : hub du titre — « appuie sur une touche » devient une vraie liste (JOUER SOLO /
// MULTIJOUER / OPTIONS / RECORDS / AIDE). Logique pure dans src/hub.js (HubMenu,
// hubItems, hubZones, hubGesture) ; ici seulement le câblage. hubReady : la première
// interaction est consumée par le déblocage audio + thème, les suivantes naviguent.
const hubInit = hubItems(mode);
const hub = new HubMenu(hubInit.items, hubInit.cursor);
let hubReady = false;
let draftActive = false;                   // idée 3 : aspiration active cette frame
const nearMissSeen = new Map();             // idée 2 : index d'obstacle -> dernier bonus (ms)
const popups = [];                          // idée 2 : textes "+150 FRÔLÉ" flottants (espace monde)
let lastPhase = phase;                      // idées 7+10 : détection de changement de phase
let phaseChangedAt = -1e9;                  // idée 10 : début du fondu
const NEAR_MISS_COOLDOWN_MS = 1500;         // un bonus par obstacle et par fenêtre
const GO_FLASH_MS = 420;                    // idée 7 : durée du flash au GO
const FADE_MS = 260;                        // idée 10 : fondu de transition de phase
const HITSTOP_CRASH_MS = 110;               // idée 10 : accrochage → gel court
const HITSTOP_SPLASH_MS = 80;               // idée 10 : plouf → gel plus court
tryConnect();

// H3 : route une action du menu options (zones pures de settings.js) vers ses effets —
// adjust/set appliquent en live (applySettings), reset repasse par le toast M9, back pop
// la pile (H6), sample joue l'échantillon du volume cliqué, section change d'onglet.
function dispatchSettingsAction(act) {
  if (!act) return;
  if (act.type === 'section') { settingsMenu.setSection(act.index); return; }
  if (act.type === 'adjust') { settings.adjust(act.key, act.dir); applySettings(); return; }
  if (act.type === 'set') { settings.set(act.key, act.value); applySettings(); return; }
  if (act.type === 'reset') { settings.resetValues(); applySettings(); toasts.push(settingsResetToastText()); return; }
  if (act.type === 'sample') {
    const it = SETTINGS_ITEMS.find((x) => x.key === act.key);
    playItemSample(it, { engine: engineAudio, music: titleMusic });
    return;
  }
  if (act.type === 'back') closeSettings();
}

// Mouse / touch picking: the canvas is fullscreen, so client coords are already
// the screen-space coords every menu draws its hit rects in. On phones this same
// listener doubles as the tap surface — there is no keyboard there.
canvas.addEventListener('click', (e) => {
  tryLandscapeFullscreen();
  if (settingsOpen) { // H3 : le modal route les clics vers ses zones — plus de clic avalé (tap = un pas)
    dispatchSettingsAction(settingsMenu.handleClick(e.clientX, e.clientY, canvas.width / dpr, canvas.height / dpr));
    return;
  }
  if (recordsOpen) { // H9 : lecture seule — seul le bouton RETOUR répond ; une ligne clicée = rien
    const b = recordsLayout(canvas.width / dpr, canvas.height / dpr).back;
    if (e.clientX >= b.x && e.clientX <= b.x + b.w && e.clientY >= b.y && e.clientY <= b.y + b.h) closeRecords();
    return;
  }
  if (helpOpen) { // H10 : lecture seule — seul RETOUR répond ; la liste défile au glisser (onListDrag)
    const b = helpLayout(canvas.width / dpr, canvas.height / dpr).back;
    if (e.clientX >= b.x && e.clientX <= b.x + b.w && e.clientY >= b.y && e.clientY <= b.y + b.h) closeHelp();
    return;
  }
  if (touch.consumeDrag()) return; // a list drag-scroll just ended — not a tap
  if (phase === 'intro') { hubClick(e.clientX, e.clientY); return; } // H1 : tap/clic sur une ligne du hub
  if (phase === 'scoring') {
    // Two exits (idea 6): the "Revanche" button replays the same category,
    // anywhere else on the board is "Suivant" -> the server sends the next lobby.
    const btn = scoreButtons(canvas.width / dpr, canvas.height / dpr).rematch;
    if (e.clientX >= btn.x && e.clientX <= btn.x + btn.w
      && e.clientY >= btn.y && e.clientY <= btn.y + btn.h) net.send({ t: 'rematch' });
    else net.send({ t: 'next' });
    return;
  }
  if (phase === 'circuit') { dispatchCircuitAction(circuitMenu.handleClick(e.clientX, e.clientY)); return; }
  if (phase === 'racing') {
    // No keyboard on a phone: tapping anywhere after finishing goes to the garage.
    if (gameState.state === State.FINISHED) input.virtualTap('KeyR');
    return;
  }
  if (phase !== 'garage') return;
  if (!garage.nameDone) {
    if (mobileKbd) mobileKbd.focus(); // soft keyboard for name entry (inside the tap gesture — iOS requirement)
    return;
  }
  if (!garage.wheelDone) { input.virtualTap('Enter'); return; } // tap confirms the family roulette
  const action = garage.handleClick(e.clientX, e.clientY);
  // M10 : bascule d'étoile favori — la sélection (et donc le 'ready' MP) ne
  // change pas, pas de renvoi serveur ; on affiche juste le toast de confirmation.
  if (action && action.type === 'fav') {
    const favVeh = vehicleById(action.id);
    const favText = garageFavToastText(action, favVeh);
    if (favText) toasts.push(favText);
    return;
  }
  // M10 : tirage aléatoire du garage — renvoi distinct de 'select' pour toaster
  // sans spammer à chaque clic de ligne ; la sélection change quand même (resync MP).
  if (action === 'random') {
    const randText = garageRandomToastText(garage.selected);
    if (randText) toasts.push(randText);
    if (mode === 'mp') { garage.localReady = false; net.send({ t: 'vehicle', vehicleId: garage.selected.id }); }
  } else if (action === 'select' && mode === 'mp') {
    garage.localReady = false; // new selection: my 'ready' is stale
    net.send({ t: 'vehicle', vehicleId: garage.selected.id });
  } else if (action === 'confirm') {
    if (mode === 'solo') openCircuitMenuSolo();
    // MP: confirming is per-player — the server starts the round when everyone
    // has confirmed (or the window expires). Already confirmed? Nothing to do.
    else if (!garage.localReady) { garage.localReady = true; net.send({ t: 'ready', vehicleId: garage.selected.id }); }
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
    // M10 : toast de tirage aléatoire du circuit (feedback transitoire).
    const circText = circuitRandomToastText(circuitMenu.config);
    if (circText) toasts.push(circText);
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
  finishVehicleId = null; // idée 5 : per-vehicle best resets with the finish state
  car.setVehicle(garage.selected);
  engineAudio.setVoice(soundFor(garage.selected)); // charge l'enregistrement d'échappement du véhicule
  car.resetNOS(); // fresh NOS packs each race (point 2)
  if (pendingNosBonus > 0) { car.nos.addCharges(pendingNosBonus); pendingNosBonus = 0; } // idée 1 : bonus style
  driftScore.reset();   // idée 1 : nouveau score de manche
  ghostRec.reset();     // idée 5 : on enregistre la prochaine tentative de record
  speedFX.reset();      // idée 8
  nearMissSeen.clear(); popups.length = 0; draftActive = false; prevTurboOn = false; // idées 2+3+7
  hitStopUntil = 0; // idée 10 : pas de gel résiduel entre deux manches
  pause.reset();    // idée 1 : nouvelle manche = jamais en pause
  driftFX.reset();
  resetNeedles(); // gauge needles start from idle/0, not the last race's values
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
  driftScore.reset(); ghostRec.reset(); speedFX.reset(); nearMissSeen.clear(); popups.length = 0; draftActive = false; prevTurboOn = false; hitStopUntil = 0; // idée 10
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
  get garage() { return garage; },
  get circuitMenu() { return circuitMenu; },
  get mode() { return mode; },
  // Dev-only: force the MP scoreboard phase with synthetic data (used by the
  // screenshot harness to review podium readability without a full round).
  showScoreboard(data) { phase = 'scoring'; scoreData = data; },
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
  toasts.update(dt); // M10 : les toasts vieillissent même en pause/réglages (feedback transitoire)
  // idée 8 : manette — poll avant toute lecture clavier/touch. H6 : en contexte
  // menu (intro, garage, circuit, pause, options, score) B devient le retour
  // générique mappé sur Escape ; en course il reste le clignotant droit.
  const menuCtx = settingsOpen || pause.on || phase !== 'racing';
  input.pollGamepad(undefined, menuCtx ? 'menu' : 'race');
  // Idée 1 : pause — Échap/P fige la simulation pendant la course. La pause ne vit
  // que pendant 'racing' : si la phase change (fin de manche, garage…), on la relâche
  // pour ne pas la propager à la manche suivante.
  pause.guard(phase); // anti-fuite : la pause ne survit pas hors de 'racing'
  const escP = input.wasPressed('Escape') || input.wasPressed('KeyP');
  if (settingsOpen) {
    // Idée 2 : le menu réglages a la main — il consomme la navigation lui-même.
    // M9 : ENTRÉE est contextuelle — RESET aux défauts (appliqué en live + toast),
    // ÉCHANTILLON de test du volume focalisé, ou fermeture (item RETOUR / sans action).
    // Échap/P ferment aussi. La pause, si elle était là, reste.
    const settingsAct = settingsMenu.update(input);
    if (settingsAct === 'back') closeSettings(); // H6 : pop la pile — l'écran couvert (pause, picker…) reprend la main, curseurs préservés
    else if (settingsAct === 'reset') { settings.resetValues(); applySettings(); toasts.push(settingsResetToastText()); }
    else if (settingsAct === 'sample') playItemSample(settingsMenu.item, { engine: engineAudio, music: titleMusic });
  } else if (recordsOpen) {
    // H9 : écran lecture seule — ↑↓ curseur borné aux lignes, Échap/P/B retour (pile H6).
    if (input.wasPressed('ArrowUp')) recordsCursor = Math.max(0, recordsCursor - 1);
    if (input.wasPressed('ArrowDown') && recordsList.length) recordsCursor = Math.min(recordsList.length - 1, recordsCursor + 1);
    if (escP) closeRecords();
  } else if (helpOpen) {
    // H10 : écran lecture seule — ↑↓ font défiler la liste (borné), Échap/P/B/H retournent (pile H6).
    if (input.wasPressed('ArrowUp')) helpScroll = Math.max(0, helpScroll - 1);
    if (input.wasPressed('ArrowDown')) helpScroll = Math.min(helpScrollMax(), helpScroll + 1);
    if (escP || input.wasPressed('KeyH')) closeHelp();
  } else if (pause.on) {
    // M1 : menu pause navigable — le curseur pilote la reprise/options/quitter ;
    // Échap/P restent la reprise directe, G/O restent des raccourcis.
    const act = pauseMenu.update(input);
    if (act === 'resume') { pause.resume(true); /* reprendre */ }
    else if (act === 'quit') { // quitter : solo → garage, mp → abandon de la manche
      if (mode === 'mp' && net.connected) net.send({ t: 'quit' });
      pause.reset();
      toGarage();
    } else if (act === 'options') openSettings(); // idée 2 : options depuis la pause — H6 : la pile retient « pause »
  } else if (input.wasPressed('KeyO') && (phase === 'garage' || phase === 'circuit') && !garage.textActive) {
    openSettings(); // idée 2 : options depuis le picker — H6 : la pile retient la phase
  } else if (input.wasPressed('KeyL') && (phase === 'garage' || phase === 'circuit') && !garage.textActive) {
    openRecords(); // H9 : écran RECORDS — entrée provisoire jusqu'au hub (H1) ; même fenêtre que les options
  } else if (input.wasPressed('KeyH') && (phase === 'garage' || phase === 'circuit') && !garage.textActive) {
    openHelp(); // H10 : écran AIDE/CONTRÔLES — même fenêtre provisoire jusqu'au hub (H1) ; B (manette menu) = retour
    // NB : garage.textActive garde O/L/H pour l'utilisateur qui tape (nom ou
    // recherche) ; dans le picker les options/records/aide restent accessibles
    // depuis le hub (avant partie) et le menu pause (options, via Échap).
  } else if (pause.hold(phase, gameState.state === State.PLAYING, escP)) {
    // M1 : à l'ouverture du menu, curseur remis en tête pour une entrée propre.
    pauseMenu.reset();
    engineAudio.silence(); // couper le moteur pendant la pause
  }
  // Idée 4 : modificateur de manche dérivé du seed — même seed = même événement
  // sur tous les écrans, sans changement de protocole.
  currentEvent = eventForSeed(world.seed);
  // Idées 7+10 : détection de changement de phase → flash/shake au GO + fondu.
  if (phase !== lastPhase) {
    // Idée 2 : la phase a changé sous le modal (départ MP serveur, fin de manche) —
    // on le referme : il ne vit que depuis garage/circuit, ou une pause en course.
    if (settingsOpen && phase !== 'garage' && phase !== 'circuit') { settingsOpen = false; nav.clear(); } // H6 : aucun overlay ne survit au changement de phase
    if (recordsOpen && phase !== 'garage' && phase !== 'circuit') { recordsOpen = false; nav.clear(); } // H9 : idem pour l'écran records
    if (helpOpen && phase !== 'garage' && phase !== 'circuit') { helpOpen = false; nav.clear(); } // H10 : idem pour l'écran aide
    if (phase === 'racing') { goFlashUntil = now + GO_FLASH_MS; camera.shake(16); engineAudio.countdownBeep(0); } // idée 9 : bip aigu au GO (solo et MP)
    if (phase === 'countdown') { countdownRevs.reset(); lastCountdownDigit = null; } // nouveau décompte : régime au ralenti + bips à venir
    if (phase !== 'countdown' && phase !== 'racing') engineAudio.silence(); // garage/menu/tableau : plus de moteur
    lastPhase = phase;
    phaseChangedAt = now;
  }
  // ---- update ----
  if (settingsOpen || recordsOpen || helpOpen) {
    // idée 2 / H9 / H10 : le modal, l'écran records ou l'écran aide a la main — aucune autre mise à jour de phase ce tour-ci
  } else if (phase === 'intro') {
    // H1 : plus « any key skips » — le hub navigue (↑↓ en boucle, Entrée/A active).
    hubUpdate(input);
  } else if (phase === 'garage') {
    // The name screen borrows the phone's soft keyboard via a hidden input; once
    // the name is confirmed, drop focus so it stops covering the picker.
    if (mobileKbd && garage.nameDone && document.activeElement === mobileKbd) mobileKbd.blur();
    const action = garage.update(input);
    if (action === 'name') {
      // Tell the room our name so other players see it (queued until connected).
      net.send({ t: 'name', name: garage.name });
    } else if (action === 'confirm' && mode === 'solo') openCircuitMenuSolo();
    else if (mode === 'mp' && action === 'ready') net.send({ t: 'ready', vehicleId: garage.selected.id });
    else if (mode === 'mp' && action === 'vehicle') net.send({ t: 'vehicle', vehicleId: garage.selected.id });
    // MP round start is server-driven now: each player confirms their own car and
    // the room begins once everyone has (or the 50s window expires).
    else if (mode === 'mp' && action === 'draw') net.send({ t: 'draw' });
    else if (action === 'back') garage.backToWheel(); // H6 : Échap/B sans filtre sur le picker → la roue posée, famille conservée
  } else if (phase === 'circuit') {
    dispatchCircuitAction(circuitMenu.update(input));
  } else if (phase === 'countdown') {
    gameState.update(dt, world); // checkered countdown display
    // Idée 9 : bip à chaque changement de chiffre — même formule que le panneau
    // d'affichage (Math.ceil du décompte), donc son et chiffre restent calés.
    const digit = Math.ceil(gameState.countdown);
    if (digit !== lastCountdownDigit && digit >= 1) {
      lastCountdownDigit = digit;
      engineAudio.countdownBeep(digit);
    }
    // Réving sur place : la pédale enfoncée fait monter le régime (son + aiguille),
    // relâchée il retombe au ralenti. La voiture reste figée — pas de physique ici.
    const thr = input.readDrive().throttle;
    engineAudio.setRpm(countdownRevs.update(dt, thr), thr > 0 ? 1 : 0.25);
    if (gameState.state !== State.COUNTDOWN) phase = 'racing'; // solo GO (mp waits for the server's 'go')
  } else if (phase === 'racing' && pause.steps) { // idée 1 : en pause, la simulation est gelée
    waterWarn = false;
    turboState = null;
    draftActive = false; // idée 3 : recalculé plus bas si un rival est dans la fenêtre
    // Idée 10 : hit-stop — l'impact gèle la simulation ~0.1s (caméra et shake
    // continuent en temps réel). hitStopUntil est un horodatage max : seule la
    // dernière invocation compte, pas de pile à dépiler.
    const sdt = now < hitStopUntil ? 0 : dt;
    if (gameState.state !== State.PLAYING) engineAudio.silence(); // course finie / crash-restart : on coupe le moteur
    // Signals + headlight (point 3): X left, C flash, V right. Held keys are
    // set every frame; the headlight flash is a single press.
    car.turnLeft = input.isDown('KeyX');
    car.turnRight = input.isDown('KeyV');
    if (input.wasPressed('KeyC')) car.flashHeadlights();
    // NOS (point 2): F fires one of two packs; steering near-locked while it
    // fires, so it's only safe on a straight. Player's call, no refusal.
    if (gameState.state === State.PLAYING && input.wasPressed('KeyF') && car.nos.activate()) {
      camera.shake(12); // idée 7 : l'injection NOS secoue le monde
      engineAudio.nosWhoosh(); // idée 9 : whoosh de l'injection
    }
    if (gameState.state === State.PLAYING) {
      // Idée 6 : respawn manuel — R en course (pendant PLAYING) : retour au
      // dernier checkpoint franchi, +3 s au chrono, popup de feedback. La clé est
      // libre ici : FINISHED (rejouer) et circuit (éditer) la consomment ailleurs.
      if (input.wasPressed('KeyR')) {
        const pose = gameState.manualRespawn(world);
        if (pose) popups.push({ x: pose.x, y: pose.y - 30, text: `+${MANUAL_RESPAWN_PENALTY} s CHECKPOINT`, until: now + 900 });
      }
      // Turbo: hold Space while a car is ahead on the track; it cuts off
      // when our nose comes level with theirs (chaseTarget goes null).
      const chase = chaseTarget(world, car, remotes, now);
      const turbo = chase !== null && input.isDown('Space');
      turboState = chase === null ? null : (turbo ? 'on' : 'ready');
      if (turbo && !prevTurboOn) camera.shake(7); // idée 7 : l'activation turbo secoue le monde
      prevTurboOn = turbo;
      // Surface for friction (car.update Option B): in-water beats the road
      // classification, off-track grass is the only other non-road surface.
      const surfInfo = world.trackInfoAt(car.x, car.y);
      const preDrink = waterContact(car, world);
      const surface = preDrink.wet > 0 ? 'water' : (isOffTrack(surfInfo) ? 'grass' : 'track');
      // Idée 3 (MP) : slipstream — se coller au train d'un rival réduit la traînée.
      draftActive = mode === 'mp' && net.connected && draftTarget(world, car, remotes, now) !== null;
      const raceMods = currentEvent.mods || {};
      const driveNow = input.readDrive();
      car.update(sdt, { ...driveNow, turbo, mods: draftActive ? { ...raceMods, dragMult: DRAFT_DRAG_MULT } : raceMods }, surface);
      // Bruit moteur calé sur le régime : le pitch suit le compte-tours (boîte 6 rapports).
      {
        const stv = car.vehicle && car.vehicle.stats;
        const kmhF = stv && stv.kmhPerUnit ? stv.kmhPerUnit : 1;
        engineAudio.setRpm(engineRpm(car.speed * kmhF, stv ? (stv.topSpeed || stv.maxSpeed || 0) * kmhF : 0),
          Math.max(0.25, driveNow.throttle));
      }
      driftFX.update(car, sdt); // smoke + skid marks follow the slide (gelés pendant le hit-stop)
      // Idée 9 : crissement de pneus — le glissement (car.slip) pilote le gain,
      // la vitesse normalisée par la pointe le coupe à l'arrêt.
      const topU = (car.vehicle.stats && car.vehicle.stats.topSpeed) || 1;
      engineAudio.setSqueal(car.slip, Math.abs(car.speed) / topU);
      const hit = getHitObstacle(car, world.obstacles);
      const drink = hit ? { wet: 0, sunk: false } : waterContact(car, world);
      if (hit) {
        gameState.crash({ x: car.x, y: car.y });
        // idée 10 : l'accrochage gèle la simulation et secoue le monde (trauma)
        hitStopUntil = Math.max(hitStopUntil, now + HITSTOP_CRASH_MS);
        camera.shake(20);
      } else if (drink.sunk) {
        // Two opposite wheels in the water: plouf! and back to the start line.
        gameState.splash({ x: car.x, y: car.y });
        hitStopUntil = Math.max(hitStopUntil, now + HITSTOP_SPLASH_MS); // idée 10
        camera.shake(12); // idée 10 : le plouf secoue aussi, moins fort qu'un accrochage
        if (mode === 'mp' && net.connected) net.send({ t: 'splash' });
      } else {
        waterWarn = drink.wet > 0; // a wheel over the edge is still survivable
        const info = world.trackInfoAt(car.x, car.y);
        if (isOffTrack(info)) car.applyOffRoad(sdt); // grass/water slows the car down
      }

      // Idée 1 : score style — des points s'accumulent tant que la queue glisse.
      driftScore.update(car, sdt);
      // Idée 2 : near-miss — frôler un obstacle sans le toucher → bonus + popup.
      if (Math.abs(car.speed) > 80) {
        for (const idx of nearMissHits(car, world.obstacles)) {
          if (now - (nearMissSeen.get(idx) || -1e9) >= NEAR_MISS_COOLDOWN_MS) {
            nearMissSeen.set(idx, now);
            driftScore.addNearMiss();
            popups.push({ x: car.x, y: car.y - 30, text: `+${NEAR_MISS_POINTS} FRÔLÉ`, until: now + 900 });
          }
        }
      }
      // Idée 7 : canettes NOS sur la piste — au passage : +1 charge + popup.
      // Le monde est reconstruit à chaque manche (countdown MP / confirm solo) :
      // les flags taken sont donc remis à zéro naturellement.
      for (const i of pickupsHit(world.pickups, car)) {
        const p = world.pickups[i];
        p.taken = true;
        car.nos.addCharges(1);
        popups.push({ x: p.x, y: p.y - 30, text: '+1 NOS', until: now + 900 });
      }

      // Idée 5 : enregistre la trajectoire du record personnel pendant la course.
      ghostRec.sample(sdt, car);
      // Idée 8 : particules de vitesse (streaks radiaux + poussière hors-piste).
      speedFX.update(Math.abs(car.speed) / topU, surface !== 'track', sdt, car.rearWheels());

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
      resolveCarOverlap(car, remotes, now, sdt);
    }

    gameState.update(sdt, world); // timer, win check, crash -> reset countdown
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
        // M5 : per-vehicle personal record in mp — browser store only (circuit
        // records stay server-side, shown in the scoreboard band above). The
        // scoreboard ★ reads isNew through mpNewVehicleRecord (reset each round).
        if (mpRaceConfig && car.vehicle) {
          const vrec = soloRecords.recordForVehicle(circuitKey(mpRaceConfig), car.vehicle.id, garage.name || 'Pilot', gameState.time);
          mpNewVehicleRecord = vrec.isNew;
        }
      }
    } else if (gameState.state === State.FINISHED && !soloRecordLogged) {
      // Per-circuit record, solo: the moment the line is crossed, log the time
      // to the browser store (once per race). In mp the server does the same
      // on its side (room.js) — the client only displays the shared scoreboard.
      soloRecordLogged = true;
      const rec = soloRecords.record(circuitKey(soloConfig), garage.name || 'Pilot', gameState.time);
      soloNewRecord = rec.isNew;
      // idée 5 : per-vehicle record (circuit × car), additive — written under
      // its own circuit::vehicle key, the circuit-only list above untouched.
      finishVehicleId = garage.selected.id;
      soloRecords.recordForVehicle(circuitKey(soloConfig), garage.selected.id, garage.name || 'Pilot', gameState.time);
      // Idée 1 : le score style se convertit en charges NOS pour la manche suivante.
      pendingNosBonus = driftScore.nosBonus();
      // Idée 5 : nouveau record perso → on garde la trajectoire du fantôme (solo).
      if (rec.isNew) {
        const samples = ghostRec.finish();
        if (samples.length > 1) ghostStore.saveBest(circuitKey(soloConfig), { time: gameState.time, vehicleId: garage.selected.id, samples });
        // M10 : toast de record perso (feedback transitoire, purement visuel).
        const recVeh = vehicleById(finishVehicleId);
        const recText = recordToastText(gameState.time, recVeh ? recVeh.short : null);
        if (recText) toasts.push(recText);
      }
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
    // R (or the "Revanche" click) replays the SAME category with a fresh seed.
    if (input.wasPressed('KeyR')) {
      net.send({ t: 'rematch' });
    } else if (input.wasPressed('Enter') || input.wasPressed('Space') || input.wasPressed('KeyN')) {
      net.send({ t: 'next' });
    }
  }

  camera.update(dt, car);

  // ---- render ----
  const w = canvas.width / dpr;
  const h = canvas.height / dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // Touch layer state for this frame (see src/touch.js).
  touch.buttonsVisible = (phase === 'countdown' || phase === 'racing') && pause.steps;
  touch.listRect = helpOpen ? helpLayout(w, h).list // H10 : la liste d'aide défile au glisser (dy par ligne)
    : (phase === 'garage' && garage.wheelDone) ? garage.listPanelRect : null;

  if (phase === 'intro') {
    // H1 : le hub vit sur le key art ; les overlays ouverts depuis le hub
    // (options/records/aide) se superposent via la même queue de rendu.
    drawIntroScreen(ctx, w, h, now);
    drawOverlayStack(ctx, w, h, now);
    return;
  }

  camera.apply(ctx, w, h); // world space: car stays (near) centered
  world.draw(ctx, w, h);
  driftFX.drawMarks(ctx); // rubber lines UNDER the cars
  speedFX.drawDust(ctx);  // idée 8 : bouffées de poussière hors-piste (espace monde)
  if (mode !== 'mp' && gameState.state === State.PLAYING) drawGhostCar(ctx); // idée 5 : replay du record perso
  if (phase !== 'garage' && phase !== 'circuit') remotes.draw(ctx, now);
  car.draw(ctx);
  driftFX.drawSmoke(ctx); // smoke OVER the car, for depth
  gameState.drawImpactFx(ctx, now); // crash ring, or the plouf! over the sinking car
  drawPopups(ctx, now);   // idée 2 : "+150 FRÔLÉ" flottant (espace monde)
  camera.restore(ctx);     // back to screen space

  if (phase === 'garage') {
    // idée 5 : garage shows the best time with the picked car on the last
    // raced circuit (blank label hides the line in mp — server scoreboard).
    garage.bestCircuit = mode === 'mp' ? '' : circuitLabel(soloConfig);
    garage.draw(ctx, w, h);
  } else if (phase === 'circuit') {
    circuitMenu.draw(ctx, w, h);
  } else if (phase === 'ending') {
    drawEndingOverlay(ctx, w, h, endingAt, now);
  } else if (phase === 'scoring') {
    drawScoreboard(ctx, w, h, scoreData, myId);
  } else {
    speedFX.drawStreaks(ctx, w, h); // idée 8 : streaks radiaux à grande vitesse (espace écran)
    if (goFlashUntil > now) drawGoFlash(ctx, w, h, goFlashUntil, now); // idée 7 : flash ambré au GO
    drawRaceOverlays(ctx, w);        // idées 1+2+3+4 : bannière d'événement / score style / aspiration
    const info = world.trackInfoAt(car.x, car.y);
    let trackLabel = world.seed === 0 ? 'CLASSIC' : '#' + world.seed;
    if (wasMp && !net.connected) trackLabel += ' · CONN LOST'; // was mp, dropped mid-race
    gameState.drawHUD(ctx, w, h, SECTION_FR[info.section.name] || info.section.name, isOffTrack(info),
      trackLabel, car.vehicle.short, myPositionLabel(), waterWarn, turboState, touch.enabled);
    // idée 3 : minimap + flèche de retour dans le coin haut droit — pas en mode
    // tactile (pill GARAGE en haut à droite + boutons à l'écran, space déjà compté).
    if (!touch.enabled) drawMinimap(ctx, w, h, { world, car, remotes, now, info });
    // Dashboard (point 4): bottom instrument pod — tachometer + speedometer
    // with realistic graduations scaled to the selected car.
    const st = car.vehicle && car.vehicle.stats;
    const kmh = st && st.kmhPerUnit ? st.kmhPerUnit : 1; // physics units/s → honest km/h
    drawDashboard(ctx, w, h, {
      speedKmh: car.speed * kmh,
      topKmh: st ? (st.topSpeed || st.maxSpeed || 0) * kmh : 0,
      dt,
      compact: touch.enabled, // phones: no black pod, small semi-transparent cluster
      rpmOverride: phase === 'countdown' ? countdownRevs.rpm : undefined, // réving sur place avant le GO
    });
    // Grace countdown: the first car crossed the line; late racers can still cross.
    if (raceEndingUntil > 0) drawGraceOverlay(ctx, w, raceEndingUntil, now);
    // Solo finish: the circuit's records (localStorage) with a new-record star.
    // In mp the equivalent lives on the shared scoreboard.
    if (mode !== 'mp' && gameState.state === State.FINISHED) {
      // idée 5 : + best time with the car raced this round (circuit × vehicle).
      const vehBest = finishVehicleId ? soloRecords.bestForVehicle(circuitKey(soloConfig), finishVehicleId) : null;
      drawSoloRecords(ctx, w, h, soloRecords.get(circuitKey(soloConfig)), soloNewRecord, vehBest);
    }
    touch.draw(ctx, w, h); // on-screen driving buttons: topmost layer of the race screen
    if (pause.on) drawPauseMenu(ctx, w, h, pauseMenu, now); // M1 : menu pause navigable sur la scène gelée
  }

  // Idée 10 : transition de phase animée — fondu noir rapide (~250 ms).
  const fade = fadeAlpha(now - phaseChangedAt, FADE_MS);
  if (fade > 0.004) {
    ctx.save();
    ctx.fillStyle = `rgba(6,8,12,${fade.toFixed(3)})`;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
  drawOverlayStack(ctx, w, h, now);
}

// H1 : queue de rendu partagée — toasts + overlays (options/records/aide) au-dessus
// de tout. Le chemin normal l'appelle après le fondu de phase ; la branche intro
// l'appelle aussi : les overlays ouverts depuis le hub se superposent au key art.
function drawOverlayStack(ctx, w, h, now) {
  // M10 : toasts screen-space — au-dessus de la scène et du fondu de phase, sous
  // le modal réglages (qui reste « au-dessus de tout »).
  toasts.draw(ctx, w, h);
  // Idée 2 : menu réglages — au-dessus de tout (garage, pause, scène gelée).
  if (settingsOpen) drawSettingsOverlay(ctx, w, h, settingsMenu, now);
  // H9 : écran RECORDS — au-dessus de tout, comme les options (lecture seule).
  if (recordsOpen) drawRecordsOverlay(ctx, w, h, recordsList, recordsCursor, now);
  // H10 : écran AIDE — au-dessus de tout, comme les options (lecture seule).
  if (helpOpen) drawHelpOverlay(ctx, w, h, now);
}

// ---- improvement backlog overlays (update_amelioration.md) ----------------------------

// Idée 5 : replay semi-transparent de la trajectoire du record personnel (solo).
function drawGhostCar(ctx) {
  const g = ghostStore.get(circuitKey(soloConfig));
  if (!g || !g.samples || !g.samples.length) return;
  const pose = ghostPoseAt(g.samples, gameState.time);
  if (!pose) return;
  const v = vehicleById(g.vehicleId) || car.vehicle;
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.translate(pose.x, pose.y);
  ctx.rotate(pose.a);
  v.draw(ctx, {}, performance.now());
  ctx.restore();
}

// Idée 2 : texte de bonus flottant ("+150 FRÔLÉ"), espace monde — monte en s'effaçant.
function drawPopups(ctx, now) {
  if (!popups.length) return;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i];
    if (now >= p.until) { popups.splice(i, 1); continue; }
    const t = 1 - (p.until - now) / 900; // 0 → 1 sur la durée de vie
    ctx.font = 'bold 20px "Courier New", monospace';
    ctx.fillStyle = `rgba(255,210,62,${(1 - t).toFixed(3)})`;
    ctx.fillText(p.text, p.x, p.y - 50 * t); // monte en s'effaçant
  }
  ctx.restore();
}

// Idée 7 : flash ambré au GO — s'estompe sur GO_FLASH_MS.
// Idée 2 : appliquer les réglages persistés aux systèmes vivants (caméra, audio).
// Appelée au démarrage et à chaque fermeture du menu. shakeScale/flashScale vivent
// dans settings (lus par camera.js et drawGoFlash) ; les volumes vont aux AudioNodes.
function applySettings() {
  camera.setShakeScale(settings.get('shakeScale'));
  engineAudio.setVolume(settings.get('engineVolume'));
  titleMusic.setVolume(settings.get('titleVolume'));
}

function drawGoFlash(ctx, w, h, until, now) {
  const t = Math.max(0, (until - now) / GO_FLASH_MS); // 1 → 0
  ctx.save();
  // Idée 2 : flashScale réduit le flash (accessibilité, WCAG 2.3.1 — 0 % = pas de flash).
  ctx.fillStyle = `rgba(245,166,35,${(0.38 * t * settings.get('flashScale') / 100).toFixed(3)})`;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

// Idées 1+2+3+4 : bannière du modificateur de manche + score style/combo (centre
// haut) + hint d'aspiration. Le HUD existant reste ancré à gauche : pas de chevauchement.
function drawRaceOverlays(ctx, w) {
  if (currentEvent.id !== 'none') {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = 'bold 15px "Courier New", monospace';
    ctx.fillStyle = '#f5a623';
    ctx.fillText(`MANCHE : ${currentEvent.name} — ${currentEvent.desc}`, w / 2, 8);
    ctx.restore();
  }
  if (driftScore.score > 0 || driftScore.combo > 1 || draftActive) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const pulse = driftScore.sliding ? 1 + 0.06 * Math.sin(performance.now() / 80) : 1;
    ctx.font = `bold ${Math.round(22 * pulse)}px "Courier New", monospace`;
    ctx.fillStyle = '#f5a623';
    const comboTxt = driftScore.combo > 1 ? `  ×${driftScore.combo}` : '';
    ctx.fillText(`STYLE ${Math.floor(driftScore.score)}${comboTxt}`, w / 2, currentEvent.id !== 'none' ? 30 : 8);
    if (draftActive) {
      ctx.font = 'bold 14px "Courier New", monospace';
      ctx.fillStyle = '#5fd8ff';
      ctx.fillText('ASPIRANCE', w / 2, currentEvent.id !== 'none' ? 56 : 34);
    }
    ctx.restore();
  }
}

// M1 : menu pause navigable au curseur — voile sombre sur la scène gelée, titre
// PAUSE, items du menu (focus ambré pulsé, autres gris), contexte (mp : la manche
// continue côté serveur ; solo : record du circuit) et pied de navigation.
function drawPauseMenu(ctx, w, h, menu, now) {
  ctx.save();
  ctx.fillStyle = 'rgba(6,8,12,0.74)';
  ctx.fillRect(0, 0, w, h);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Titre « PAUSE » — accent ambré du jeu, contour noir pour la lisibilité.
  const ts = Math.min(w * 0.16, h * 0.2, 92);
  ctx.font = `bold ${ts}px "Courier New", monospace`;
  ctx.lineWidth = Math.max(3, ts * 0.05);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(0,0,0,0.7)';
  ctx.strokeText('PAUSE', w / 2, h * 0.2);
  ctx.fillStyle = '#f5a623';
  ctx.fillText('PAUSE', w / 2, h * 0.2);
  const lineH = Math.max(26, h * 0.055);
  const fs = Math.max(15, Math.min(w * 0.03, h * 0.032));
  let y = h * 0.34;
  // Contexte : mp la manche continue côté serveur, solo le record du circuit.
  ctx.font = `bold ${Math.round(fs * 0.85)}px "Courier New", monospace`;
  ctx.fillStyle = '#8fa3bf';
  if (mode === 'mp') {
    ctx.fillText('La manche continue côté serveur…', w / 2, y);
  } else {
    const recs = soloRecords.get(circuitKey(soloConfig));
    ctx.fillText(recs.length ? `Record : ${fmtTime(recs[0].time)} — ${recs[0].name}` : 'Aucun record sur ce circuit', w / 2, y);
  }
  y += lineH * 1.7;
  // Items du menu : focus ambré pulsé, autres en gris.
  menu.items.forEach((it, i) => {
    const sel = i === menu.cursor;
    ctx.font = `bold ${fs}px "Courier New", monospace`;
    ctx.globalAlpha = sel ? 0.62 + 0.38 * Math.sin(now / 300) : 1;
    ctx.fillStyle = sel ? '#ffd23e' : '#8fa3bf';
    ctx.fillText(it.label, w / 2, y);
    ctx.globalAlpha = 1;
    y += lineH * 1.5;
  });
  // Pied : navigation + rappel de la reprise (même motif pulse que les overlays).
  ctx.font = `bold ${Math.round(fs * 0.8)}px "Courier New", monospace`;
  ctx.fillStyle = '#8fa3bf';
  ctx.fillText('↑ ↓ naviguer · Entrée valider · Échap reprendre', w / 2, y + lineH * 0.2);
  ctx.restore();
}

// H3/H4 : options 100 % graphiques — rendu du modal sectionné (AUDIO / VISUEL / JEU)
// aux MÊMES zones pures que le hit-test (settingsZones de src/settings.js) : onglets
// cliquables, lignes label/valeur avec [−] [piste] [+], boutons RÉINITIALISER (JEU)
// et RETOUR. La souris et le tactile pilotent tout par coordonnées ; le clavier et
// la manette restent un bonus (SettingsMenu.update, inchangé).
function drawSettingsOverlay(ctx, w, h, menu, now) {
  const z = settingsZones(w, h, menu.section);
  ctx.save();
  // Voile sombre — même motif que la pause (identité 8-bit canyon).
  ctx.fillStyle = 'rgba(6,8,12,0.78)';
  ctx.fillRect(0, 0, w, h);
  // Titre au-dessus du panneau.
  const fs = Math.max(13, Math.min(w * 0.028, h * 0.034)); // même fs que settingsZones
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(fs * 1.4)}px "Courier New", monospace`;
  ctx.fillStyle = '#f5a623';
  ctx.fillText('OPTIONS', w / 2, z.panel.y - fs * 1.15);
  // Panneau.
  roundRectPath(ctx, z.panel.x, z.panel.y, z.panel.w, z.panel.h, 14);
  ctx.fillStyle = 'rgba(10,12,16,0.96)';
  ctx.fill();
  ctx.strokeStyle = '#f5a623';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Onglets (H4) — section active en ambré plein, autres en gris contouré.
  for (const tab of z.tabs) {
    const active = tab.section === menu.section;
    roundRectPath(ctx, tab.x, tab.y, tab.w, tab.h, 8);
    ctx.fillStyle = active ? '#f5a623' : 'rgba(255,255,255,0.05)';
    ctx.fill();
    if (!active) { ctx.strokeStyle = '#8fa3bf'; ctx.lineWidth = 1; ctx.stroke(); }
    ctx.font = `bold ${Math.round(fs)}px "Courier New", monospace`;
    ctx.fillStyle = active ? '#10131a' : '#8fa3bf';
    ctx.fillText(SETTINGS_SECTIONS[tab.section].label, tab.x + tab.w / 2, tab.y + tab.h / 2 + 1);
  }
  // Lignes de la section courante.
  const rows = menu.rows();
  for (let i = 0; i < z.rows.length; i++) {
    const r = z.rows[i];
    const row = rows[i] || { label: r.key, value: '' };
    const focused = i === menu.cursor;
    const labelH = r.minus.y - r.y;
    const it = SETTINGS_ITEMS.find((x) => x.key === r.key);
    const isAction = !!(it && it.action);
    // Ligne label (haut) : texte à gauche.
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${Math.round(fs)}px "Courier New", monospace`;
    ctx.fillStyle = focused ? '#ffd23e' : '#cfd6e6';
    ctx.fillText(row.label, r.minus.x, r.y + labelH / 2);
    if (isAction) continue; // ligne action (reset) : pas de sliders — le bouton du pied suffit
    // Boutons [−] et [+] carrés.
    drawSettingButton(ctx, r.minus, '-', focused);
    drawSettingButton(ctx, r.plus, '+', focused);
    // Piste : trait de fond + remplissage proportionnel à la valeur + poignée.
    const pct = Math.max(0, Math.min(100, menu.store ? menu.store.get(r.key) : 0));
    const track = r.track;
    const cy = track.y + track.h / 2;
    const fillW = track.w * (pct / 100);
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(track.x, cy);
    ctx.lineTo(track.x + track.w, cy);
    ctx.stroke();
    if (fillW > 0) {
      ctx.strokeStyle = focused ? '#ffd23e' : '#f5a623';
      ctx.beginPath();
      ctx.moveTo(track.x, cy);
      ctx.lineTo(track.x + fillW, cy);
      ctx.stroke();
    }
    ctx.fillStyle = focused ? '#ffd23e' : '#f5a623';
    ctx.beginPath();
    ctx.arc(track.x + fillW, cy, Math.max(6, track.h * 0.2), 0, Math.PI * 2);
    ctx.fill();
    // Valeur (rectangle à droite, après le +) — c'est aussi la zone tap « échantillon ».
    ctx.textAlign = 'center';
    ctx.font = `bold ${Math.round(fs * 0.95)}px "Courier New", monospace`;
    ctx.fillStyle = focused ? '#ffd23e' : '#cfd6e6';
    ctx.fillText(row.value, r.value.x + r.value.w / 2, r.value.y + r.value.h / 2 + 1);
  }
  // Boutons du pied : RÉINITIALISER (JEU seulement) puis RETOUR.
  if (z.reset) drawSettingButton(ctx, z.reset, 'RÉINITIALISER', false, true);
  drawSettingButton(ctx, z.back, 'RETOUR', false, true);
  // Pied : rappel clavier (souris/tactile n'en ont pas besoin ; H7 suivra avec les glyphes).
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${Math.round(fs * 0.82)}px "Courier New", monospace`;
  ctx.fillStyle = '#8fa3bf';
  ctx.fillText('↑↓ ligne · ←→ valeur · Q/D onglet · Échap retour', w / 2, z.panel.y + z.panel.h + fs * 1.3);
  ctx.restore();
}

// H3 : bouton arrondi des contrôles options — carré pour [−]/[+], large pour les
// boutons du pied (RÉINITIALISER / RETOUR). focused = ligne sous le curseur clavier.
function drawSettingButton(ctx, rect, label, focused, wide) {
  roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, wide ? 10 : 8);
  ctx.fillStyle = focused ? 'rgba(245,166,35,0.16)' : 'rgba(255,255,255,0.06)';
  ctx.fill();
  ctx.strokeStyle = focused ? '#ffd23e' : '#8fa3bf';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(wide ? rect.h * 0.4 : rect.h * 0.58)}px "Courier New", monospace`;
  ctx.fillStyle = focused ? '#ffd23e' : '#e6ebf5';
  ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 1);
}

// H9 : géométrie de l'écran RECORDS — même famille que settingsZones (panneau
// ambré, boutons du pied) mais la liste est de hauteur variable : la géométrie
// vit ici, partagée entre le rendu et le hit-test du clic (convention
// scoreButtons de main.js). Pur : w/h en entrée, rectangles en sortie.
function recordsLayout(w, h) {
  const fs = Math.max(13, Math.min(w * 0.028, h * 0.034)); // même échelle que settingsZones
  const pw = Math.min(w * 0.92, 640);
  const ph = Math.min(h * 0.82, 540);
  const px = (w - pw) / 2;
  const py = (h - ph) / 2;
  const rowH = fs * 1.9;
  const rowsTop = py + fs * 3.2;          // sous le titre du panneau
  const rowsBottom = py + ph - fs * 5.8;  // laisse la place à l'indicateur de position + RETOUR
  const view = Math.max(1, Math.floor((rowsBottom - rowsTop) / rowH));
  const bw = Math.min(pw * 0.6, 220);
  const bh = fs * 1.9;
  return {
    fs, rowH, view, rowsTop, rowsBottom,
    panel: { x: px, y: py, w: pw, h: ph },
    back: { x: px + (pw - bw) / 2, y: py + ph - bh - fs * 1.2, w: bw, h: bh },
  };
}

// H9 : écran RECORDS — lecture seule. Lignes « #rang circuit · voiture · temps ·
// date 👻 », fenêtre de lignes suivant le curseur (scroll borné à l'écran),
// bouton RETOUR (clic/tactile) ; Échap/B pop la pile (câblage plus haut).
// Store vide → message « aucun record ». Même identité 8-bit canyon que les options.
function drawRecordsOverlay(ctx, w, h, rows, cursor, now) {
  const z = recordsLayout(w, h);
  ctx.save();
  ctx.fillStyle = 'rgba(6,8,12,0.78)';
  ctx.fillRect(0, 0, w, h);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Titre au-dessus du panneau (même motif que OPTIONS).
  ctx.font = `bold ${Math.round(z.fs * 1.4)}px "Courier New", monospace`;
  ctx.fillStyle = '#f5a623';
  ctx.fillText('RECORDS', w / 2, z.panel.y - z.fs * 1.15);
  // Panneau.
  roundRectPath(ctx, z.panel.x, z.panel.y, z.panel.w, z.panel.h, 14);
  ctx.fillStyle = 'rgba(10,12,16,0.96)';
  ctx.fill();
  ctx.strokeStyle = '#f5a623';
  ctx.lineWidth = 2;
  ctx.stroke();
  if (!rows.length) {
    // Critère H9 : store vide → message explicite, le RETOUR reste la seule issue.
    ctx.font = `bold ${Math.round(z.fs)}px "Courier New", monospace`;
    ctx.fillStyle = '#8fa3bf';
    ctx.fillText('AUCUN RECORD ENCORE', w / 2, z.rowsTop + z.fs * 2);
    ctx.font = `${Math.round(z.fs * 0.85)}px "Courier New", monospace`;
    ctx.fillText('Termine une manche solo pour inscrire un temps', w / 2, z.rowsTop + z.fs * 3.6);
  } else {
    // Fenêtre de lignes : centrée sur le curseur, bornée à l'écran.
    const start = Math.max(0, Math.min(rows.length - z.view, cursor - Math.floor(z.view / 2)));
    const visible = rows.slice(start, start + z.view);
    const pad = z.fs * 0.8;
    ctx.textBaseline = 'middle';
    visible.forEach((r, i) => {
      const gi = start + i;
      const y = z.rowsTop + z.rowH * (i + 0.5);
      const focused = gi === cursor;
      // Gauche : #rang circuit · voiture. Droite : temps · date 👻.
      const left = `#${r.rank} ${r.circuit}${r.vehicle ? ' · ' + r.vehicle : ''}`;
      const right = `${fmtTime(r.time)} · ${r.date}${r.ghost ? ' 👻' : ''}`;
      ctx.font = `bold ${Math.round(z.fs)}px "Courier New", monospace`;
      ctx.textAlign = 'left';
      ctx.fillStyle = focused ? '#ffd23e' : '#cfd6e6';
      ctx.fillText((focused ? '▸ ' : '  ') + left, z.panel.x + pad, y);
      ctx.textAlign = 'right';
      ctx.fillText(right, z.panel.x + z.panel.w - pad, y);
    });
    // Position dans la liste quand elle dépasse l'écran (scroll lisible).
    if (rows.length > z.view) {
      ctx.textAlign = 'right';
      ctx.font = `${Math.round(z.fs * 0.8)}px "Courier New", monospace`;
      ctx.fillStyle = '#8fa3bf';
      ctx.fillText(`${start + 1}–${Math.min(rows.length, start + z.view)} / ${rows.length}`, z.panel.x + z.panel.w - pad, z.rowsBottom + z.fs * 0.9);
    }
  }
  // Bouton RETOUR (même composant que les options) + rappel clavier/manette.
  drawSettingButton(ctx, z.back, 'RETOUR', false, true);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${Math.round(z.fs * 0.82)}px "Courier New", monospace`;
  ctx.fillStyle = '#8fa3bf';
  ctx.fillText('↑↓ ligne · Échap/B retour', w / 2, z.panel.y + z.panel.h + z.fs * 1.3);
  ctx.restore();
}

// H10 : écran AIDE / CONTRÔLES — lecture seule. Tableau 4 colonnes (action / clavier /
// tactile / manette) groupé CONDUITE / COURSE / MENU (données pures de src/help.js) ; en
// étroit (<640 px) les colonnes se replient en un bloc par ligne. Défilement borné par
// helpMaxScroll (↑↓ clavier/manette, glisser tactile via listRect), bouton RETOUR (même
// composant que les options), Échap/B/H pop la pile (câblage plus haut).
function drawHelpOverlay(ctx, w, h, now) {
  const z = helpLayout(w, h);
  const rows = helpFlatRows();
  const maxS = helpMaxScroll(HELP_GROUPS, { view: z.view });
  const start = Math.max(0, Math.min(maxS, helpScroll));
  ctx.save();
  ctx.fillStyle = 'rgba(6,8,12,0.78)';
  ctx.fillRect(0, 0, w, h);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Titre au-dessus du panneau (même motif que OPTIONS / RECORDS).
  ctx.font = `bold ${Math.round(z.fs * 1.4)}px "Courier New", monospace`;
  ctx.fillStyle = '#f5a623';
  ctx.fillText('AIDE / CONTRÔLES', w / 2, z.panel.y - z.fs * 1.15);
  // Panneau.
  roundRectPath(ctx, z.panel.x, z.panel.y, z.panel.w, z.panel.h, 14);
  ctx.fillStyle = 'rgba(10,12,16,0.96)';
  ctx.fill();
  ctx.strokeStyle = '#f5a623';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Liste défilante : clippée au rect list, en-têtes de groupe entrelacés.
  ctx.save();
  ctx.beginPath();
  ctx.rect(z.list.x, z.list.y, z.list.w, z.list.h);
  ctx.clip();
  for (let i = 0; i < rows.length; i++) {
    const gi = i - start;
    if (gi < 0 || gi >= z.view) continue;
    const r = rows[i];
    const y = z.rowsTop + z.rowH * (gi + 0.5);
    if (r.title) {
      // En-tête de groupe : ambré + trait séparateur.
      ctx.textAlign = 'left';
      ctx.font = `bold ${Math.round(z.fs)}px "Courier New", monospace`;
      ctx.fillStyle = '#f5a623';
      ctx.fillText(r.title, z.list.x, y);
      ctx.strokeStyle = 'rgba(245,166,35,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(z.list.x, y + z.rowH * 0.42);
      ctx.lineTo(z.list.x + z.list.w, y + z.rowH * 0.42);
      ctx.stroke();
      continue;
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = '#cfd6e6';
    if (z.cols) {
      // Large : 4 colonnes alignées sur la géométrie partagée.
      ctx.font = `${Math.round(z.fs * 0.95)}px "Courier New", monospace`;
      ctx.fillText(r.action, z.cols.action.x, y);
      ctx.fillText(r.kb, z.cols.kb.x, y);
      ctx.fillText(r.touch, z.cols.touch.x, y);
      ctx.fillText(r.pad, z.cols.pad.x, y);
    } else {
      // Phone : bloc replié — action à gauche, équivalents (≠ « — ») à droite.
      ctx.font = `bold ${Math.round(z.fs * 0.95)}px "Courier New", monospace`;
      ctx.fillText(r.action, z.list.x, y);
      ctx.textAlign = 'right';
      ctx.font = `${Math.round(z.fs * 0.85)}px "Courier New", monospace`;
      ctx.fillStyle = '#8fa3bf';
      const equiv = [r.kb, r.touch, r.pad].filter((v) => v && v !== '—').join(' · ');
      ctx.fillText(equiv || '—', z.list.x + z.list.w, y);
    }
  }
  ctx.restore(); // fin du clip
  // Bouton RETOUR (même composant que les options).
  drawSettingButton(ctx, z.back, 'RETOUR', false, true);
  // Pied : rappel clavier/manette + position dans la liste quand elle déborde.
  const footerY = z.panel.y + z.panel.h + z.fs * 1.3;
  if (footerY < h) {
    ctx.textAlign = 'center';
    ctx.font = `${Math.round(z.fs * 0.82)}px "Courier New", monospace`;
    ctx.fillStyle = '#8fa3bf';
    const pos = maxS > 0 ? `${start + 1}–${Math.min(rows.length, start + z.view)} / ${rows.length} · ` : '';
    ctx.fillText(`${pos}↑↓ défile · Échap/B/H retour`, w / 2, footerY);
  }
  ctx.restore();
}



// ---- intro screen -----------------------------------------------------------------

// First interaction with the title screen (H1) : when autoplay was blocked, this gesture
// enables the theme (engineAudio.unlock() creates the AudioContext inside the user gesture;
// titleMusic.start() begins the theme) and is CONSUMED by the hub (hubGesture, module pur) —
// le titre reste une beat de plus. Une fois le thème en marche — ou s'il ne peut jamais
// jouer (pas de périphérique audio) — le geste agit (navigation du hub).
function introGesture() {
  engineAudio.unlock(); // contexte audio créé dans le geste utilisateur (politique d'autoplay)
  const g = hubGesture({ canUnlock: titleMusic.canUnlock(), ready: hubReady });
  hubReady = g.ready;
  // RELANCE dans le geste : sans elle _fails ne bouge plus après le refus au chargement,
  // canUnlock() reste vrai à jamais et TOUS les gestes sont avalés (page « figée »).
  // Avec : refus ici → _fails atteint 2 au geste suivant → le thème est déclarée impossible
  // et le hub navigue. Succès ici → le thème tourne, le geste suivant navigue.
  if (g.consume) titleMusic.start();
  return !g.consume; // true = le geste navigue le hub ; false = consumé par le thème
}

function dismissIntro() {
  phase = 'garage';
  titleMusic.stop(900); // fade the opening theme out as we enter the garage
  // Still inside the user gesture: focus the soft-keyboard sink right away so
  // phones get the on-screen keyboard for the name screen without a second tap.
  // iOS only raises the keyboard from a focus() called synchronously in a tap
  // handler — never gate this on touch detection, some browsers report fine pointers.
  if (mobileKbd) mobileKbd.focus();
}

// H1 : activation du hub — id → transition. SOLO/MP passent par dismissIntro (même
// sortie : phase garage + fondu de phase + focus mobileKbd DANS le geste de tap,
// critère iOS) ; les trois autres ouvrent leur overlay via la pile H6.
function hubActivate(id = hub.activate()) {
  // garage.mode suit le hub : la roue solo lit ce drapeau pour lancer sa
  // rotation elle-même, sinon elle attend un tirage serveur ('draw') qui
  // n'arrivera jamais en solo.
  if (id === 'solo' || id === 'mp') { mode = id; garage.mode = id; dismissIntro(); return; }
  if (id === 'options') openSettings();
  else if (id === 'records') openRecords();
  else if (id === 'help') openHelp();
}

// H1 : clic/tap sur le hub — la ligne cliquée reçoit le curseur puis s'active
// (tap = sélection directe, zéro clavier). Hors des lignes : rien. Zones partagées
// avec le rendu (hubZones) — un seul calcul, dessin et hit-test ne divergent pas.
function hubClick(cx, cy) {
  if (!introGesture()) return; // première interaction : le thème l'avale
  const z = hubZones(canvas.width / dpr, canvas.height / dpr);
  const i = z.rows.findIndex((r) => cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h);
  if (i < 0) return;
  hub.setCursor(i);
  hubActivate(z.rows[i].id);
}

// H1 : clavier/manette sur le hub — ↑↓ (W/S) déplacent le curseur en boucle, Entrée
// active. La manette passe par wasPressed (gpPressed : D-pad déjà mappé vers ↑↓, A
// vers Entrée — contexte menu). Toute touche compte comme geste (déblocage audio)
// mais seule la navigation réagit.
function hubUpdate(input) {
  if (input.pressed.size === 0 && input.gpPressed.size === 0) return;
  if (!introGesture()) return; // première interaction : le thème l'avale
  if (input.wasPressed('ArrowUp') || input.wasPressed('KeyW')) hub.move(-1);
  else if (input.wasPressed('ArrowDown') || input.wasPressed('KeyS')) hub.move(1);
  if (input.wasPressed('Enter')) hubActivate();
}

// Power Drift title screen: the ComfyUI key art (assets/intro.png) cover-fitted,
// darkened, with the game title over it. H1 : le hub du titre (liste + curseur) occupe
// la place de « appuie sur une touche » — activation par clic/tap, ↑↓/Entrée ou manette
// (câblage plus haut : hubClick/hubUpdate). If the image is missing the screen still
// works (dark bg + text).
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
  // H1 : la liste du hub remplace « APPUIE SUR UNE TOUCHE ». Zones partagées avec le
  // hit-test (hubZones, module pur src/hub.js) : dessin et clic ne peuvent pas diverger.
  // Panneau sombre + liseré ambré (même motif que RECORDS) ; la ligne au curseur passe en
  // #ffd23e avec « ▸ » ancré à gauche, les autres restent en #cfd6e6 centré.
  const z = hubZones(w, h);
  roundRectPath(ctx, z.panel.x, z.panel.y, z.panel.w, z.panel.h, 14);
  ctx.fillStyle = 'rgba(10,12,16,0.88)';
  ctx.fill();
  ctx.strokeStyle = '#f5a623';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.font = `bold ${Math.round(z.fs)}px "Courier New", monospace`;
  z.rows.forEach((r, i) => {
    const focused = i === hub.cursor;
    ctx.fillStyle = focused ? '#ffd23e' : '#cfd6e6';
    ctx.fillText(r.label, r.x + r.w / 2, r.y + r.h / 2);
    if (focused) ctx.fillText('▸', r.x + z.fs * 0.9, r.y + r.h / 2);
  });
  ctx.restore();
}

// ---- synchronized round end: overlays -----------------------------------------

// Grace countdown (phase 'racing', after the first finish): "la manche se termine
// dans Xs". Late racers can still cross the line before the 3-2-1.
function drawGraceOverlay(ctx, w, until, now) {
  // 'until' is a SERVER epoch deadline (Date.now() + GRACE_MS): compare against
  // Date.now(), NOT the rAF timestamp (time since page load) — mixing them yields
  // a ~1.7-billion-second countdown.
  const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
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
  // Same clock rule as drawGraceOverlay: 'endingAt' is server epoch ms.
  const remain = Math.max(0, endingAt - Date.now());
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

// Podium strip height: scales with the viewport but stays compact so the table
// below still fits on short screens.
function podiumHeight(h) {
  return Math.max(112, Math.min(160, h * 0.2));
}

// Top-3 podium banner for the MP scoreboard: ComfyUI checkered flag as the strip
// background (darkened), trophy cup in a dedicated top zone over the winner,
// and three blocks labelled 1ER / 2E / 3E with pilot names. entries: [{order,...}].
function drawPodium(ctx, w, yTop, ph, entries) {
  ctx.save();
  // Strip background: flag art cover-fitted, then a dark scrim so text reads.
  const img = finishFlagImg;
  if (img.complete && img.naturalWidth > 0) {
    // Cover-fit CLIPPED to the strip: without the clip a mismatched aspect
    // overflows the banner and paints the flag over the whole scoreboard.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yTop, w, ph);
    ctx.clip();
    const s = Math.max(w / img.naturalWidth, ph / img.naturalHeight);
    const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
    ctx.drawImage(img, (w - dw) / 2, yTop + (ph - dh) / 2, dw, dh);
    ctx.restore();
  }
  ctx.fillStyle = 'rgba(8,10,14,0.62)';
  ctx.fillRect(0, yTop, w, ph);
  // Name-row band: pilot names sit on a solid dark strip instead of the flag
  // art's bottom edge (keeps them readable on any flag pattern).
  ctx.fillStyle = 'rgba(8,10,14,0.75)';
  ctx.fillRect(0, yTop + ph - 16, w, 16);

  // Layout: top zone for the trophy, bottom zone for the three blocks + name row.
  const th = Math.min(ph * 0.45, 72);            // trophy zone height
  const yBase = yTop + ph - 18;                  // block baseline (names below)
  const bhMax = Math.max(24, yBase - (yTop + th));
  const slots = [
    { order: 2, hFrac: 0.70, color: '#c9d2e3', label: '2E' },
    { order: 1, hFrac: 1.00, color: '#ffd23e', label: '1ER' },
    { order: 3, hFrac: 0.48, color: '#d9a06b', label: '3E' },
  ];
  const sw = Math.min(200, w * 0.24);
  const gap = Math.min(14, w * 0.02);

  // Trophy cup first (blocks are drawn over its lower part if space is tight).
  const win = entries.find((r) => r.order === 1);
  if (win && finishTrophyImg.complete && finishTrophyImg.naturalWidth > 0) {
    const ts = Math.min(th - 6, 90);
    ctx.drawImage(finishTrophyImg, w / 2 - ts / 2, yTop + 3, ts, ts);
  }

  // Blocks: classic order left→right [2E, 1ER, 3E], winner tallest in the middle.
  ctx.textAlign = 'center';
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    const e = entries.find((r) => r.order === s.order);
    if (!e) continue;
    const cx = w / 2 + (i - 1) * (sw + gap);
    const bh = Math.max(20, bhMax * s.hFrac);
    // Block face + border in the place colour.
    ctx.fillStyle = 'rgba(10,12,16,0.85)';
    ctx.fillRect(cx - sw / 2, yBase - bh, sw, bh);
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - sw / 2 + 1, yBase - bh + 1, sw - 2, bh - 2);
    // Place label on the block face.
    ctx.fillStyle = s.color;
    const fs = Math.min(28, Math.max(14, bh * 0.42));
    ctx.font = `bold ${fs}px "Courier New", monospace`;
    ctx.textBaseline = 'middle';
    ctx.fillText(s.label, cx, yBase - bh / 2);
    // Pilot name in the row under the baseline (truncated to fit the block).
    let nm = String(e.name || '?');
    ctx.font = 'bold 12px "Courier New", monospace';
    while (nm.length > 1 && ctx.measureText(nm + '…').width > sw - 8) nm = nm.slice(0, -1);
    if (nm !== String(e.name || '?')) nm += '…';
    ctx.fillStyle = '#e6ebf5';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(nm, cx, yTop + ph - 4);
  }
  ctx.restore();
}

// The scoreboard's two buttons (idea 6): "Suivant" keeps the series going (the
// wheel eliminates the raced category) and "Revanche" replays the SAME
// category with a fresh seed. Shared by drawScoreboard and the click handler
// so the hit-test can never drift from what is drawn.
function scoreButtons(w, h) {
  const gap = 16;
  const bw = Math.min(200, (w - 40 - gap) / 2);
  const x0 = (w - (2 * bw + gap)) / 2;
  const by = h - 46 - 30;
  return {
    bw, bh: 46, by,
    next: { x: x0, y: by, w: bw, h: 46 },
    rematch: { x: x0 + bw + gap, y: by, w: bw, h: 46 },
  };
}

// The shared scoreboard (phase 'scoring'): results sorted by finish order +
// cumulative totals, for every racer in the room. "Suivant" ends the round,
// "Revanche" replays the same category (idea 6).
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

  // Vertical flow with an explicit cursor: every text group gets its own band and
  // a guaranteed gap before the next one, so nothing ever lands on top of
  // anything else (the records line used to sit 6px above the column headers).
  let y = 90;
  const rows = data.results || [];
  const podEntries = rows.filter((r) => r.order >= 1 && r.order <= 3);

  // Per-circuit records (the server's in-memory store, shared across rooms):
  // one line under the title on its own translucent panel, records set during
  // THIS round starred.
  const recs = data.records || [];
  if (recs.length > 0) {
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0.04 * w, y, 0.92 * w, 24);
    const newNames = new Set((data.newRecords || []).map((n) => String(n.name).toLowerCase()));
    const parts = recs.slice(0, 3).map((r, i) =>
      `${i + 1}. ${r.name || '?'}${newNames.has(String(r.name).toLowerCase()) ? ' ★' : ''} ${fmtTime(r.time)}`);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd23e';
    ctx.font = 'bold 13px "Courier New", monospace';
    ctx.fillText(`RECORDS CIRCUIT — ${parts.join('   ')}${recs.length > 3 ? ' …' : ''}`, w / 2, y + 16);
    y += 30;
  }

  // Top-3 podium (flag + trophy, ComfyUI assets): banner strip under the records
  // band; the table below starts after it.
  if (podEntries.length > 0) {
    drawPodium(ctx, w, y, podiumHeight(h), podEntries);
    y += podiumHeight(h) + 8;
  }

  const top = y + 24; // first table row's top edge; the header band sits above it
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  ctx.fillRect(0.04 * w, top - 20, 0.92 * w, 18);
  const rowH = 38;
  const maxRows = Math.max(1, Math.min(rows.length, Math.floor((h - top - 110) / rowH)));
  const cols = [
    { label: '', wFrac: 0.06 },
    { label: 'PILOTE', wFrac: 0.25 },
    { label: 'VOITURE', wFrac: 0.20 },
    { label: 'TEMPS', wFrac: 0.15 },
    { label: 'Δ', wFrac: 0.14 },
    { label: 'PTS', wFrac: 0.12 },
  ];
  const colX = [];
  let acc = 0.05;
  for (const c of cols) { colX.push(acc); acc += c.wFrac; }

  ctx.font = 'bold 13px "Courier New", monospace';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#8b93a7';
  cols.forEach((c, i) => { if (c.label) ctx.fillText(c.label, colX[i] * w, top - 8); });

  // Δ reference (M5): the leader's time — fastest finished row. Results arrive
  // sorted with DNF last, but min-of-finished is robust to any order.
  let leaderTime = null;
  for (const r of rows) {
    if (!r.dnf && r.time != null && (leaderTime == null || r.time < leaderTime)) leaderTime = r.time;
  }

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
    const tStr = r.time == null ? 'DNF' : r.time.toFixed(2) + 's';
    ctx.fillStyle = r.dnf ? '#7a8093' : '#cfd6e6';
    ctx.fillText(tStr, colX[3] * w, y + 6);
    if (starRow(isMe, r, mpNewVehicleRecord)) {
      // ★ on the time cell: this finish beat the player's own best with this
      // car on this circuit. Per-vehicle store — circuit records stay in the
      // band above, and another player's row never carries the star.
      const tw = ctx.measureText(tStr).width;
      ctx.fillStyle = '#ffd23e';
      ctx.font = 'bold 13px "Courier New", monospace';
      ctx.fillText('★', colX[3] * w + tw + 5, y + 5);
    }
    // Δ column (M5): gap to the leader — '+1.24s' / '-0.53s', '—' for the
    // leader, 'DNF' when the row never finished.
    ctx.font = '14px "Courier New", monospace';
    ctx.fillStyle = r.dnf ? '#7a8093' : '#9aa3b7';
    ctx.fillText(fmtDelta(r.time, leaderTime), colX[4] * w, y + 6);
    ctx.fillStyle = '#9aa3b7';
    ctx.fillText(String(r.points), colX[5] * w, y + 6);
  }

  const me = data.totals ? data.totals[meId] : null;
  if (me) {
    // Clamped above the exit buttons so a long table can't push them off-screen.
    const cy = Math.min(top + maxRows * rowH + 24, h - 46 - 30 - 16);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0.04 * w, cy - 14, 0.92 * w, 20);
    ctx.fillStyle = '#8b93a7';
    ctx.font = '13px "Courier New", monospace';
    ctx.fillText(`Ton cumul : ${me.points} pts · ${me.wins} victoire(s) · ${me.races} course(s)`, 0.05 * w, cy);
  }

  // Two exits (idea 6), keyboard AND touch (skill: no keyboard-only action):
  // "Suivant" keeps the series going, "Revanche" replays the same category
  // with a fresh seed. Same geometry scoreButtons() hit-tests.
  const btn = scoreButtons(w, h);
  const by = btn.by;
  ctx.fillStyle = '#f5a623';
  ctx.fillRect(btn.next.x, by, btn.bw, btn.bh);
  ctx.fillStyle = '#10131a';
  ctx.font = 'bold 18px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('SUIVANT', btn.next.x + btn.bw / 2, by + btn.bh / 2 + 7);
  // Revanche: outlined amber — the secondary exit, one tap from Suivant.
  ctx.strokeStyle = '#f5a623';
  ctx.lineWidth = 2;
  ctx.strokeRect(btn.rematch.x + 1, by + 1, btn.bw - 2, btn.bh - 2);
  ctx.fillStyle = '#f5a623';
  ctx.fillText('REVANCHE', btn.rematch.x + btn.bw / 2, by + btn.bh / 2 + 7);
  // Per-button captions: which key drives which button.
  ctx.fillStyle = '#8b93a7';
  ctx.font = '12px "Courier New", monospace';
  ctx.fillText('Entrée : suivant', btn.next.x + btn.bw / 2, by + btn.bh + 20);
  ctx.fillText('R : revanche', btn.rematch.x + btn.bw / 2, by + btn.bh + 20);
  ctx.restore();
}

// Solo finish screen: the records for the circuit just raced (browser store),
// best first, the new one starred. Sits under the FINISHED banner.
function drawSoloRecords(ctx, w, h, recs, isNew, vehBest) {
  const baseY = h * 0.3 + 84;
  ctx.save();
  // Translucent backing panel so the list reads over whatever world is behind
  // it (the finish screen draws on top of the live scene). Height is measured
  // per row actually drawn (idée 5 : + the per-vehicle best line).
  const rows = Math.max(1, Math.min(3, recs.length)) * 20;
  const starH = isNew ? 34 : 0;
  const vehH = vehBest ? 28 : 0;
  const pw = Math.min(640, w - 40);
  ctx.fillStyle = 'rgba(8,10,14,0.72)';
  ctx.fillRect(w / 2 - pw / 2, baseY - 30, pw, starH + rows + vehH + 26);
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
  if (vehBest) { // idée 5 : best time with this car on this circuit
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.fillStyle = '#ffd23e';
    ctx.fillText(`MEILLEUR TEMPS · CETTE VOITURE : ${fmtTime(vehBest.time)}`, w / 2, y + rows + 8);
  }
  ctx.restore();
}

requestAnimationFrame(frame);
