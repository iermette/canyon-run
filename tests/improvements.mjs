// Tests des améliorations (update_amelioration.md, idées 1→10). Tout est pur /
// headless : pas de navigateur, pas de canvas réel (mock Proxy pour l'aiguille).
import { createWorld, pointAt } from '../src/world.js';
import { GameState, State, MANUAL_RESPAWN_PENALTY } from '../src/gameState.js';
import { Car, MAX_SLIP } from '../src/car.js';
import { VEHICLES } from '../src/vehicles.js';
import { Remotes } from '../src/remotes.js';
import { nearMissHits, pickupsHit } from '../src/collision.js';
import { Camera, ZOOM_SPEED_OUT } from '../src/camera.js';
import { SpeedFX } from '../src/speedfx.js';
import { draftTarget, DRAFT_MIN_GAP, DRAFT_MAX_GAP, DRAFT_RANGE, DRAFT_DRAG_MULT } from '../src/draft.js';
import { eventForSeed, EVENTS } from '../src/events.js';
import { DriftScore, NEAR_MISS_POINTS, NOS_PER_SCORE, MAX_NOS_BONUS, COMBO_STEP, CHAIN_GRACE } from '../src/driftscore.js';
import { GhostRecorder, ghostPoseAt, GhostStore, SAMPLE_HZ } from '../src/ghost.js';
import { drawDashboard, resetNeedles, debugNeedles, engineRpm } from '../src/speedometer.js';
import { fadeAlpha, closestPointOnSegment } from '../src/utils.js';
import { CountdownRevs, EngineAudio, REV_IDLE, REV_CEIL, squealGain, beepHz, SQUEAL_SLIP, SQUEAL_MIX } from '../src/engineaudio.js';
import { Input, mapGamepad } from '../src/input.js';
import { Pause, PauseMenu } from '../src/pause.js';
import { TitleMusic } from '../src/titlemusic.js';
import { SettingsStore, SettingsMenu, SETTINGS_ITEMS, SETTINGS_STEP, SETTINGS_DEFAULTS, SETTINGS_KEY, playItemSample, settingsZones, SETTINGS_SECTIONS, sectionOf } from '../src/settings.js';
import { minimapBox, fitProjection, nextCheckpointS, arrowFor, drawMinimap } from '../src/minimap.js';
import { RecordsStore, vehicleKey, circuitKey, fmtDelta, starRow, circuitLabel, recordsRows, circuitKeyLabel } from '../src/records.js';
import { HELP_GROUPS, helpFlatRows, helpLayout, helpMaxScroll } from '../src/help.js';                       // H10 : AIDE pure (contrôles groupés + layout)
import { HubMenu, hubItems, hubZones, hubGesture, HUB_ITEMS } from '../src/hub.js';                          // H1 : hub du titre (menu pur + zones + geste)
import { Garage, chipVehicleShort } from '../src/garage.js';
import { CircuitMenu } from '../src/circuitmenu.js';
import { shouldRepeat, RepeatTracker, holdSteps } from '../src/repeat.js';
import { FavoritesStore, FAVORITES_KEY } from '../src/favorites.js';
import { ToastQueue, recordToastText, garageRandomToastText, garageFavToastText, circuitRandomToastText, mpLeftToastText, settingsResetToastText } from '../src/toasts.js';
import { NavStack, backTarget } from '../src/navstack.js';                 // H6 : pile d'overlays (retour unifié)
import { FAMILIES } from '../src/families.js';                             // H6 : familles de la roue du garage

let fails = 0;
function ok(cond, msg) {
  console.log(`${cond ? '  ok  ' : ' FAIL '}${msg}`);
  if (!cond) fails++;
  return !!cond;
}

const world = createWorld(0); // classique : seed 0 → événement neutre
const sports = VEHICLES.find((v) => v.id === 'mclaren-f1');

// ---------------------------------------------------------------------------
console.log('\n-- idée 1 : score style + combo + bonus NOS --');
{
  const ds = new DriftScore();
  const drifting = { slip: 0.3, speed: 300 };
  for (let i = 0; i < Math.round(COMBO_STEP * 2.5 * 60); i++) ds.update(drifting, 1 / 60);
  ok(ds.score > 0, `le drift accumule des points (${ds.score.toFixed(0)})`);
  ok(ds.combo >= 3, `la chaîne continue fait monter le combo (×${ds.combo})`);
  const scoreAfterDrift = ds.score;
  const stopped = { slip: 0, speed: 300 };
  for (let i = 0; i < Math.round((CHAIN_GRACE + 0.5) * 60); i++) ds.update(stopped, 1 / 60);
  ok(ds.combo === 1, 'chaîne interrompue → combo retombe à ×1');
  ok(ds.score >= scoreAfterDrift, 'les points acquis ne se perdent pas');
  const before = ds.score;
  ds.addNearMiss();
  ok(Math.abs(ds.score - before - NEAR_MISS_POINTS) < 1e-9, `near-miss donne +${NEAR_MISS_POINTS} flat`);
  ok(ds.nearMisses === 1, 'compteur de near-miss');
  ds.score = 3 * NOS_PER_SCORE;
  ok(ds.nosBonus() === Math.min(MAX_NOS_BONUS, 3), `nosBonus plafonné à ${MAX_NOS_BONUS} (score=${ds.score})`);
  ds.score = NOS_PER_SCORE - 1;
  ok(ds.nosBonus() === 0, 'pas de charge sous le seuil');
  ds.reset();
  ok(ds.score === 0 && ds.combo === 1 && ds.nearMisses === 0, 'reset remise à zéro');
}

// ---------------------------------------------------------------------------
console.log('\n-- idée 2 : near-miss (collision.js) --');
{
  const fakeCar = { colliders: () => [{ x: 0, y: 0, r: 20 }] };
  const circle = (x, y, r = 15) => ({ shape: 'circle', x, y, r });
  // frôlé : écart entre 0 et NEAR_MISS_PAD au-delà du contact
  ok(nearMissHits(fakeCar, [circle(65, 0)]).length === 1, 'cercle frôlé (gap < pad) → détecté');
  ok(nearMissHits(fakeCar, [circle(200, 0)]).length === 0, 'cercle loin → rien');
  ok(nearMissHits(fakeCar, [circle(30, 0)]).length === 0, 'cercle en contact (collision) → pas un near-miss');
  // boîte orientée : même géométrie que le cercle équivalent
  const box = (cx, cy, hx, hy, angle = 0) => ({ shape: 'box', cx, cy, hx, hy, angle });
  ok(nearMissHits(fakeCar, [box(80, 0, 30, 10)]).length === 1, 'boîte frôlée → détectée');
  ok(nearMissHits(fakeCar, [box(120, 0, 30, 10)]).length === 0, 'boîte loin → rien');
  // invariance par rotation : cercle placé sur l'axe local de la boîte tournée.
  // Local (-80,0) → écart au bord = 80−hx = 50, identique au cas axial ci-dessus.
  const th = Math.PI / 4;
  const cx = 80 - 80 * Math.cos(th), cy = -80 * Math.sin(th);
  const rotated = nearMissHits({ colliders: () => [{ x: cx, y: cy, r: 20 }] }, [box(80, 0, 30, 10, th)]);
  ok(rotated.length === 1, `boîte à π/4 avec cercle sur son axe local → frôlé (écart invariant par rotation)`);
  // plusieurs obstacles : seuls les frôlés remontent, par index
  const hits = nearMissHits(fakeCar, [circle(200, 0), circle(65, 0), circle(300, 300)]);
  ok(hits.length === 1 && hits[0] === 1, "seul l'obstacle frôlé est listé (index correct)");
  ok(nearMissHits(fakeCar, []).length === 0 && nearMissHits(fakeCar, null).length === 0, 'liste vide/null → rien');
}

// ---------------------------------------------------------------------------
console.log('\n-- idée 3 : slipstream / draft --');
{
  const car = new Car(world, sports);
  const startS = world.trackInfoAt(car.x, car.y).s;
  function aheadRemote(ahead, veh = 'mclaren-f1', perp = 0) {
    const remotes = new Remotes();
    remotes.setMeta('A', { name: 'A', color: '#fff', vehicleId: veh });
    const p = pointAt(world.cl, startS + ahead);
    let x = p.x, y = p.y;
    if (perp) { x += -Math.sin(p.angle) * perp; y += Math.cos(p.angle) * perp; }
    remotes.update('A', { x, y, a: p.angle, s: startS + ahead });
    return remotes;
  }
  const now = performance.now();
  ok(draftTarget(world, car, aheadRemote(150), now) !== null, 'rival à 150 devant → aspiration active');
  ok(draftTarget(world, car, aheadRemote(DRAFT_MIN_GAP - 25), now) === null, `rival trop près (< ${DRAFT_MIN_GAP}) → rien`);
  ok(draftTarget(world, car, aheadRemote(DRAFT_MAX_GAP + 100), now) === null, `rival trop loin (> ${DRAFT_MAX_GAP}) → rien`);
  ok(draftTarget(world, car, aheadRemote(-150), now) === null, 'rival derrière → rien');
  ok(draftTarget(world, car, aheadRemote(150, 'mclaren-f1', DRAFT_RANGE + 100), now) === null, `séparation latérale > ${DRAFT_RANGE} → rien`);
  const frozen = aheadRemote(150);
  frozen.cars.get('A').frozen = true;
  ok(draftTarget(world, car, frozen, now) === null, 'rival figé (arrivé) → pas de sillage');
  ok(draftTarget(world, car, new Remotes(), now) === null, 'solo (aucun distant) → rien');
  // la traînée réduite ralentit moins en roue libre
  const a = new Car(world, sports); a.speed = 300;
  const b = new Car(world, sports); b.speed = 300;
  for (let i = 0; i < 60; i++) {
    a.update(1 / 60, { throttle: 0, steer: 0, mods: { dragMult: DRAFT_DRAG_MULT } }, 'track');
    b.update(1 / 60, { throttle: 0, steer: 0 }, 'track');
  }
  ok(a.speed > b.speed, `drag ×${DRAFT_DRAG_MULT} ralentit moins en roue libre (${a.speed.toFixed(1)} vs ${b.speed.toFixed(1)})`);
}

// ---------------------------------------------------------------------------
console.log('\n-- idée 4 : modificateur de manche par seed --');
{
  ok(eventForSeed(0).id === 'none', 'seed 0 (classique) → événement neutre');
  ok(eventForSeed(12345).id === eventForSeed(12345).id, 'déterministe : même seed → même événement');
  const ids = new Set();
  for (let s = 1; s <= 200; s++) ids.add(eventForSeed(s).id);
  ok(ids.size >= 4, `variété sur 200 seeds (${ids.size} événements distincts : ${[...ids].join(',')})`);
  let allFinite = true;
  for (const ev of EVENTS) for (const [k, v] of Object.entries(ev.mods)) if (!Number.isFinite(v)) allFinite = false;
  ok(allFinite, 'tous les mods sont finis');
  const wet = EVENTS.find((e) => e.id === 'wet'), grippy = EVENTS.find((e) => e.id === 'grippy');
  ok(wet.mods.gripMult < 1 && grippy.mods.gripMult > 1, 'mods à bon sens : mouillé réduit le grip, prise max le augmente');
}

// ---------------------------------------------------------------------------
console.log('\n-- idée 5 : fantôme du record perso --');
{
  const rec = new GhostRecorder();
  const mover = { x: 0, y: 0, angle: 0 };
  for (let i = 0; i < 120; i++) { mover.x += 1; rec.sample(1 / 60, mover); }
  const samples = rec.finish();
  ok(Math.abs(samples.length - Math.round(2 * SAMPLE_HZ)) <= 1, `échantillonnage ~${SAMPLE_HZ} Hz (${samples.length} en 2 s)`);
  let monotone = true;
  for (let i = 1; i < samples.length; i++) if (samples[i][0] <= samples[i - 1][0]) monotone = false;
  ok(monotone, 'horloge des échantillons monotone');
  // interpolation linéaire + figeage aux extrémités
  const s2 = [[0, 0, 0, 0], [1, 100, 0, 0]];
  const mid = ghostPoseAt(s2, 0.5);
  ok(mid && Math.abs(mid.x - 50) < 1e-6, 'pose interpolée entre deux échantillons');
  ok(ghostPoseAt(s2, -1).x === 0 && ghostPoseAt(s2, 5).x === 100, 'avant/après : pose figée');
  ok(ghostPoseAt([], 0) === null && ghostPoseAt(null, 0) === null, 'pas échantillons → null');
  // angle sur le plus court arc (pas de saut ±2π au passage de ±π)
  const wrap = [[0, 0, 0, 3.0], [1, 0, 0, -3.0]];
  const wp = ghostPoseAt(wrap, 0.5);
  ok(Math.abs(Math.abs(wp.a) - Math.PI) < 0.2, `interpolation d'angle par le plus court arc (a=${wp.a.toFixed(2)} ≈ ±π)`);
  // store : ne garde que le meilleur temps, survit au JSON
  const mem = new Map();
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v) };
  const store = new GhostStore(storage);
  ok(store.saveBest('c1', { time: 30, vehicleId: 'x', samples: s2 }) === true, 'premier ghost écrit');
  ok(store.saveBest('c1', { time: 40, vehicleId: 'x', samples: s2 }) === false, 'temps plus lent refusé');
  ok(store.saveBest('c1', { time: 25, vehicleId: 'y', samples: s2 }) === true, 'temps meilleur accepté');
  ok(store.get('c1').time === 25 && store.get('c1').vehicleId === 'y', 'le record stocké est le meilleur');
  const reloaded = new GhostStore(storage);
  ok(reloaded.get('c1') && reloaded.get('c1').time === 25, 'rechargement depuis le storage (JSON)');
  ok(new GhostStore(null).get('c1') === null, 'store mémoire vide au démarrage');
}

// ---------------------------------------------------------------------------
console.log('\n-- idées 6+7 : zoom dynamique + screen shake --');
{
  const cam = new Camera();
  const fakeCar = { x: 0, y: 0, angle: 0, dirX: 1, dirY: 0, speed: 0, vehicle: { stats: { topSpeed: 400 } } };
  for (let i = 0; i < 240; i++) cam.update(1 / 60, fakeCar); // 4 s à l'arrêt
  ok(Math.abs(cam.zoom - 1) < 0.01, `zoom de repos ≈ 1 (${cam.zoom.toFixed(3)})`);
  fakeCar.speed = 400; // pleine vitesse : f = 1
  for (let i = 0; i < 240; i++) cam.update(1 / 60, fakeCar);
  ok(Math.abs(cam.zoom - (1 - ZOOM_SPEED_OUT)) < 0.01, `pleins phares → zoom ${(1 - ZOOM_SPEED_OUT).toFixed(2)} (${cam.zoom.toFixed(3)})`);
  fakeCar.speed = 0;
  for (let i = 0; i < 240; i++) cam.update(1 / 60, fakeCar);
  ok(Math.abs(cam.zoom - 1) < 0.01, 'au repos le zoom revient à 1');
  // shake : capped, décroissant, effacé par snapTo
  cam.shake(30);
  ok(cam.shakeAmt === 24, `shake plafonné (${cam.shakeAmt})`);
  cam.shake(5);
  ok(cam.shakeAmt === 24, 'un kick plus faible ne remonte pas un kick fort');
  for (let i = 0; i < 120; i++) cam.update(1 / 60, fakeCar); // 2 s
  ok(cam.shakeAmt === 0, `le shake s'éteint (~${(Math.log(24 / 0.2) / 5).toFixed(2)} s théoriques)`);
  cam.shake(10);
  cam.snapTo(5, 5);
  ok(cam.shakeAmt === 0, 'snapTo efface le shake résiduel');
}

// ---------------------------------------------------------------------------
console.log('\n-- idée 8 : particules de vitesse --');
{
  const fx = new SpeedFX();
  for (let i = 0; i < 60; i++) fx.update(1.0, false, 1 / 60, null); // pleine vitesse, sur route
  ok(fx.streaks.length > 5, `streaks naissent à grande vitesse (${fx.streaks.length})`);
  for (let i = 0; i < 180; i++) fx.update(0.1, false, 1 / 60, null); // mou : plus de streaks
  ok(fx.streaks.length === 0, 'les streaks expirent quand on ralentit');
  const wheels = [{ x: 0, y: 0 }, { x: 10, y: 5 }];
  for (let i = 0; i < 60; i++) fx.update(1.0, true, 1 / 60, wheels); // hors-piste
  ok(fx.dust.length > 5, `la poussière pousse hors-piste (${fx.dust.length})`);
  let finite = true;
  for (const p of fx.dust) if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) finite = false;
  ok(finite, 'particules de poussière finies');
  for (let i = 0; i < 180; i++) fx.update(0, true, 1 / 60, wheels);
  ok(fx.dust.length === 0, 'la poussière expire à larrêt');
  fx.reset();
  ok(fx.streaks.length === 0 && fx.dust.length === 0, 'reset vide tout');
}

// ---------------------------------------------------------------------------
console.log('\n-- idée 9 : aiguille compteur à masse (spring) --');
{
  // mock canvas : toute méthode est un no-op appelable, toute propriété settable
  const fn = function () { return proxy; };
  const proxy = new Proxy(fn, {
    get(_t, key) { if (key === Symbol.toPrimitive) return () => 0; return fn; },
    set() { return true; },
    apply() { return proxy; },
  });
  resetNeedles();
  ok(debugNeedles().rpm === engineRpm(0, 400), 'reset : aiguille au ralenti');
  ok(debugNeedles().vel === 0, 'reset : vélocité nulle');
  let maxRpm = 0;
  for (let i = 0; i < 240; i++) { // 4 s à pleine vitesse (400 km/h affiché)
    drawDashboard(proxy, 800, 600, { speedKmh: 400, topKmh: 400, dt: 1 / 60 });
    maxRpm = Math.max(maxRpm, debugNeedles().rpm);
  }
  const target = engineRpm(400, 400); // 7600 : point de passage des rapports
  ok(maxRpm > target + 100, `le spring dépasse la cible (overshoot ${maxRpm.toFixed(0)} > ${target})`);
  ok(Math.abs(debugNeedles().rpm - target) < 25, `l'aiguille se stabilise sur sa cible (${debugNeedles().rpm.toFixed(0)})`);
  // marche : le spring suit les à-coups sans diverger
  let stable = true;
  for (let i = 0; i < 600; i++) {
    drawDashboard(proxy, 800, 600, { speedKmh: (i % 2) * 400, topKmh: 400, dt: 1 / 60 });
    const d = debugNeedles();
    if (!Number.isFinite(d.rpm) || !Number.isFinite(d.vel)) stable = false;
  }
  ok(stable, 'spring stable sur une marche carrée (pas de NaN/divergence)');
  resetNeedles();
}

// ---------------------------------------------------------------------------
console.log('\n-- idée 10 : fondu de transition --');
{
  ok(fadeAlpha(0, 260) === 1, 'début du fondu : opaque');
  ok(Math.abs(fadeAlpha(130, 260) - 0.5) < 1e-9, 'mi-durée : 50%');
  ok(fadeAlpha(260, 260) === 0 && fadeAlpha(5000, 260) === 0, 'fin de fondu : transparent (et stay)');
  ok(fadeAlpha(100, 0) === 0 && fadeAlpha(100, -5) === 0, 'durée nulle/négative → pas de fondu');
  let mono = true;
  for (let t = 0; t <= 260; t += 13) if (fadeAlpha(t + 13, 260) > fadeAlpha(t, 260)) mono = false;
  ok(mono, 'alpha décroissant monotone');
}

// ---------------------------------------------------------------------------
console.log('\n-- bonus : bruit moteur + réving sur place --');
{
  // Réving sur place : la pédale enfoncée fait monter le régime, relâchée il retombe.
  const revs = new CountdownRevs();
  ok(revs.rpm === REV_IDLE, `départ au ralenti (${revs.rpm} tr/min)`);
  for (let i = 0; i < 120; i++) revs.update(1 / 60, 1); // 2 s pleine pédale
  ok(revs.rpm === REV_CEIL, `pleine pédale 2 s → plafond de réving (${revs.rpm})`);
  for (let i = 0; i < 300; i++) revs.update(1 / 60, 0); // 5 s relâché
  ok(revs.rpm === REV_IDLE, 'pédale relâchée → retour au ralenti');
  revs.reset();
  for (let i = 0; i < 10; i++) revs.update(1 / 60, -1); // frein : pas de montée
  ok(revs.rpm === REV_IDLE, 'frein/pédale arrière ne fait pas monter le régime');
  let mono = true;
  const r2 = new CountdownRevs();
  for (let i = 0; i < 60; i++) { const before = r2.rpm; r2.update(1 / 60, 1); if (r2.rpm < before) mono = false; }
  ok(mono && r2.rpm > REV_IDLE, 'montée monotone tant que la pédale est enfoncée');

  // EngineAudio sous Node : pas d'AudioContext → tout doit être un no-op sûr.
  const eng = new EngineAudio();
  let threw = false;
  try { eng.unlock(); eng.setRpm(4000, 1); eng.setRpm(NaN, -2); eng.silence(); } catch { threw = true; }
  ok(!threw && eng.dead === true, 'EngineAudio headless : unlock/setRpm/silence sans Plantage, marque dead');
}

// ---------------------------------------------------------------------------
console.log('\n-- vague 2 / idée 8 : support manette (gamepad) --');
{
  // Faux gamepad : buttons = [{pressed, value}], axes = [].
  const pad = (btnVals = {}, axes = [0, 0]) => {
    const buttons = [];
    for (let i = 0; i < 17; i++) {
      const v = btnVals[i] || 0;
      buttons.push({ pressed: v > 0.5, value: v });
    }
    return { connected: true, buttons, axes };
  };
  // Mapping pur : LB (4) → NOS, RT (7) − LT (6) → throttle, stick gauche → steer.
  let m = mapGamepad(pad({ 4: 1 }));
  ok(m.held.has('KeyF'), 'LB → KeyF (NOS)');
  ok(m.steer === 0 && m.throttle === 0, 'ni stick ni trigger → steer/throttle 0');
  m = mapGamepad(pad({ 7: 1, 6: 0.25 }, [0.6, 0]));
  ok(Math.abs(m.throttle - 0.75) < 1e-9, `RT−LT → throttle analogique (${m.throttle})`);
  ok(Math.abs(m.steer - 0.6) < 1e-9, `stick gauche X → steer analogique (${m.steer})`);
  m = mapGamepad(pad({}, [0.1, 0]));
  ok(m.steer === 0, 'stick dans la deadzone → steer 0');
  m = mapGamepad(pad({ 0: 1, 12: 1, 2: 1, 3: 1, 1: 1, 5: 1 }));
  ok(m.held.has('Enter') && m.held.has('ArrowUp') && m.held.has('KeyX') && m.held.has('KeyC') && m.held.has('KeyV') && m.held.has('Space'),
    'A→Enter, D-pad haut→ArrowUp, X→KeyX, Y→KeyC, B→KeyV, RB→Space');
  ok(mapGamepad(null).held.size === 0 && mapGamepad({ connected: false }).held.size === 0, 'null/déconnecté → vide');

  // pollGamepad : détection de front (wasPressed une seule fois), isDown continu, getPads injectable.
  const input = new Input(); // headless (pas de window) ne doit pas lancer
  let current = pad({});
  input.pollGamepad(() => [current]);
  ok(!input.wasPressed('KeyF') && !input.isDown('KeyF'), 'LB relâché → rien');
  current = pad({ 4: 1 });
  input.pollGamepad(() => [current]);
  ok(input.wasPressed('KeyF'), 'LB enfoncé → front wasPressed');
  ok(input.isDown('KeyF'), 'LB maintenu → isDown');
  input.endFrame();
  input.pollGamepad(() => [current]);
  ok(!input.wasPressed('KeyF') && input.isDown('KeyF'), 'toujours maintenu → pas de répétition, isDown persiste');
  current = pad({});
  input.pollGamepad(() => [current]);
  ok(!input.isDown('KeyF'), 'LB relâché → isDown faux');
  // Turbo (RB→Space, hold) + drive analogique via readDrive.
  current = pad({ 5: 1 });
  current.buttons[7].value = 1; current.buttons[7].pressed = true; // RT gaz
  input.pollGamepad(() => [current]);
  ok(input.isDown('Space'), 'RB → Space (turbo, hold)');
  ok(input.readDrive().throttle === 1, `readDrive fusionne RT → throttle 1 (${input.readDrive().throttle})`);
  input.endFrame();
  // Repli numérique clavier quand la manette est neutre.
  current = pad({});
  input.pollGamepad(() => [current]); // gpThrottle/gpSteer à 0
  input.setVirtual('ArrowUp', true);
  ok(input.readDrive().throttle === 1, 'repli clavier : ArrowUp → throttle 1');
  input.setVirtual('ArrowUp', false);
}

// ---------------------------------------------------------------------------
console.log('\n-- vague 2 / idée 1 : pause (Échap/P) --');
{
  const p = new Pause();
  ok(p.on === false && p.steps === true, 'pause au repos : steps (sim avance)');
  ok(!p.hold('garage', true, true), 'Échap en garage → pas de pause');
  ok(!p.hold('racing', false, true), 'Échap en course mais voiture pas PLAYING → pas de pause');
  ok(p.hold('racing', true, true) === true, 'Échap en course + voiture PLAYING → pause');
  ok(p.on === true && p.steps === false, 'en pause : sim gelée (steps faux)');
  ok(!p.resume(false), 'relâcher Échap ne fait rien, toujours en pause');
  ok(p.resume(true) === true && p.on === false && p.steps === true, 'Échap en pause → reprise');
  ok(!p.resume(true), 'reprise hors pause → no-op');
  p.hold('racing', true, true);
  ok(p.abandon() === true && p.on === false, 'G en pause → abandon, pause levée');
  ok(!p.abandon(), 'G hors pause → no-op');
  // Anti-fuite : la pause ne survit pas à un changement de phase.
  p.hold('racing', true, true);
  ok(!p.guard('racing') && p.on === true, 'guard en racing → pause maintenue');
  ok(p.guard('garage') === true && p.on === false, 'guard hors racing → pause relâchée');
  // Scénario complet : manche → pause → fin de manche (guard) → manche suivante au repos.
  const q = new Pause();
  q.hold('racing', true, true);
  q.guard('ending');
  q.reset();
  ok(q.on === false && q.steps === true, 'manche suivante : jamais en pause (reset + guard)');
}

// ---------------------------------------------------------------------------
console.log('\n-- vague 2 / idée 2 : réglages (volumes, shake, flash) --');
{
  // Fake localStorage : Map + getItem/setItem.
  const fakeStorage = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
  };

  // Store : défauts, clamp, persistance, JSON corrompu, storage null (headless).
  const s = new SettingsStore(fakeStorage());
  ok(s.get('titleVolume') === 100 && s.get('engineVolume') === 100 && s.get('shakeScale') === 100 && s.get('flashScale') === 100,
    'défauts à 100 %');
  s.set('engineVolume', 40);
  ok(s.get('engineVolume') === 40, 'set écrit la valeur');
  s.set('shakeScale', 150); ok(s.get('shakeScale') === 100, 'clamp haut à 100');
  s.set('shakeScale', -20); ok(s.get('shakeScale') === 0, 'clamp bas à 0');
  s.set('flashScale', 'poubelle'); ok(s.get('flashScale') === 0, 'valeur poubelle → 0');
  s.set('inconnu', 50); ok(!('inconnu' in s.values), 'clé inconnue ignorée');
  const st = fakeStorage();
  new SettingsStore(st).set('titleVolume', 30);
  const s3 = new SettingsStore(st);
  ok(s3.get('titleVolume') === 30 && s3.get('engineVolume') === 100, 'persistance : un nouveau store relit le même stockage');
  const bad = { getItem: () => '{pas du json', setItem: () => {} };
  ok(new SettingsStore(bad).get('shakeScale') === 100, 'JSON corrompu → défauts');
  const s4 = new SettingsStore(null);
  s4.set('engineVolume', 10);
  ok(s4.get('engineVolume') === 10, 'storage null (headless) : pas de crash, valeur en mémoire');

  // adjust : ±SETTINGS_STEP par appel, borné 0..100.
  const s5 = new SettingsStore(null);
  s5.set('flashScale', 50);
  s5.adjust('flashScale', 1); ok(s5.get('flashScale') === 50 + SETTINGS_STEP, `adjust +1 → +${SETTINGS_STEP} %`);
  s5.adjust('flashScale', -1); ok(s5.get('flashScale') === 50, 'adjust −1 → retour');
  s5.set('flashScale', 0); s5.adjust('flashScale', -1);
  ok(s5.get('flashScale') === 0, 'adjust borné à 0');

  // Menu : curseur, rows(), update() avec un input factice.
  const menu = new SettingsMenu(s5);
  s5.set('engineVolume', 50);
  ok(menu.cursor === 0 && menu.item.key === 'titleVolume', 'curseur démarre sur le premier item');
  menu.move(1); menu.move(1);
  ok(menu.item.key === 'engineVolume' && menu.cursor === 1, 'move vers le bas → 2e item AUDIO (borné section, H4)');
  menu.move(-1); menu.move(-1); menu.move(-1);
  ok(menu.item.key === 'titleVolume' && menu.cursor === 0, 'move vers le haut borné en haut (plus d\'enveloppe, H4)');
  const rows = menu.rows();
  ok(rows.length === 2 && rows[0].label === 'Volume musique' && rows[0].value === '100%',
    'rows() : lignes de la section courante (AUDIO) — labels + valeurs formatées en %');
  const fake = (codes) => ({ wasPressed: (c) => codes.includes(c) });
  menu.cursor = 0;
  ok(menu.update(fake([])) === null, 'aucune touche → null');
  menu.update(fake(['ArrowDown']));
  ok(menu.cursor === 1, 'ArrowDown déplace le curseur');
  menu.update(fake(['ArrowRight']));
  ok(s5.get('engineVolume') === 50 + SETTINGS_STEP, 'ArrowRight règle la valeur sous le curseur');
  menu.update(fake(['ArrowLeft']));
  ok(s5.get('engineVolume') === 50, 'ArrowLeft → −1 pas');
  ok(menu.update(fake(['Escape'])) === 'back', 'Escape → back');
  ok(menu.update(fake(['Enter'])) === 'sample', 'Enter sur un item volume → sample (échantillon, M9)');
  const inert = new SettingsMenu();
  inert.update(fake(['ArrowRight']));
  ok(inert.value() === null, 'menu sans store → value() null, pas de crash');

  // Caméra : le shakeScale scale le kick ; 0 = plus de shake + résiduel effacé.
  const cam = new Camera();
  cam.shake(16);
  ok(cam.shakeAmt === 16, 'shakeScale 100 par défaut : kick entier');
  cam.setShakeScale(50);
  cam.shakeAmt = 0;
  cam.shake(16);
  ok(cam.shakeAmt === 8, 'shakeScale 50 % : kick divisé par deux');
  cam.setShakeScale(0);
  ok(cam.shakeAmt === 0, 'shakeScale 0 : résiduel effacé aussitôt');
  cam.shake(16);
  ok(cam.shakeAmt === 0, 'shakeScale 0 : plus aucun shake');

  // Audio moteur : setVolume % → volumeScale 0..1, clampé (constructeur headless-safe).
  const ea = new EngineAudio();
  ea.setVolume(50); ok(ea.volumeScale === 0.5, 'volume moteur 50 % → scale 0.5');
  ea.setVolume(0); ok(ea.volumeScale === 0, 'volume moteur 0 → silence');
  ea.setVolume(150); ok(ea.volumeScale === 1, 'volume moteur clampé à 100 %');
  ea.setVolume('poubelle'); ok(ea.volumeScale === 0, 'volume moteur poubelle → 0');
  // Musique titre : même logique sans DOM (prototype + faux nœud audio).
  const tm = Object.create(TitleMusic.prototype);
  tm.audio = { volume: 1 }; tm.volume = 1; tm._fadeTimer = null;
  tm.setVolume(40);
  ok(tm.volume === 0.4 && tm.audio.volume === 0.4, 'volume titre 40 % → audio.volume 0.4');
}

console.log('\n-- vague 2 / idée 6 : respawn manuel (+3 s) --');
{
  ok(MANUAL_RESPAWN_PENALTY === 3, 'pénalité = 3 s');

  // Faux voiture : GameState ne touche que x/y/angle/respawnAt.
  const fakeCar = () => ({
    x: 0, y: 0, angle: 0,
    respawnAt(pose) { this.x = pose.x; this.y = pose.y; this.angle = pose.angle; },
  });
  // Faux monde : pose arbitraire décalée de +1 en x — facile à vérifier.
  const fakeWorld = { respawnAt: (x, y) => ({ x: x + 1, y, angle: 0 }) };

  // Hors PLAYING : aucun respawn, aucune pénalité.
  for (const st of [State.COUNTDOWN, State.CRASHED, State.FINISHED]) {
    const gs = new GameState(fakeCar());
    gs.state = st;
    ok(gs.manualRespawn(fakeWorld) === null, `hors PLAYING (${st}) : pas de respawn`);
    ok(gs.time === 0, `hors PLAYING (${st}) : chrono intact`);
  }

  // Monde sans respawnAt (défensif) : pas de pénalité gratuite.
  const gsNoWorld = new GameState(fakeCar());
  gsNoWorld.state = State.PLAYING;
  ok(gsNoWorld.manualRespawn({}) === null, 'world sans respawnAt : rien ne bouge');
  ok(gsNoWorld.time === 0, 'world sans respawnAt : chrono intact');

  // PLAYING : respawn sur la pose + pénalité ; deux appuis = deux pénalités.
  const gsPlay = new GameState(fakeCar());
  gsPlay.state = State.PLAYING;
  const pose = gsPlay.manualRespawn(fakeWorld);
  ok(pose !== null && gsPlay.car.x === 1 && gsPlay.car.y === 0, 'PLAYING : voiture posée sur la pose retournée');
  ok(gsPlay.time === MANUAL_RESPAWN_PENALTY, 'PLAYING : +3 s au chrono');
  gsPlay.manualRespawn(fakeWorld);
  ok(gsPlay.time === 2 * MANUAL_RESPAWN_PENALTY, 'deux appuis = deux pénalités');

  // world.checkpoints : valeurs d'arc-length triées (grille + limites de sections).
  const cps = world.checkpoints;
  ok(Array.isArray(cps) && cps.length >= 2 && cps.every((c, i) => i === 0 || c > cps[i - 1]),
    'world.checkpoints : valeurs d\'arc triées et croissantes');

  // Critère « jamais plus loin que le dernier checkpoint franchi » : sur le vrai
  // monde (seed 0), une voiture entre cps[0] et cps[1] repart de cps[0] — pas
  // du suivant. cps[0] = 1200 (grille ; bornes de sections à 2900/4300/6800).
  const sCar = (cps[0] + cps[1]) / 2; // strictement entre deux checkpoints
  const pCar = pointAt(world.cl, sCar);
  const pExpect = pointAt(world.cl, cps[0]);
  const gsReal = new GameState(fakeCar());
  gsReal.state = State.PLAYING;
  gsReal.car.x = pCar.x;
  gsReal.car.y = pCar.y;
  const pR = gsReal.manualRespawn(world);
  ok(!!pR && pR.x === pExpect.x && pR.y === pExpect.y && pR.angle === pExpect.angle,
    'intégration : retour au dernier checkpoint franchi (jamais au-delà)');
  ok(gsReal.car.x === pExpect.x && gsReal.car.y === pExpect.y, 'intégration : voiture posée sur le checkpoint');
  ok(gsReal.time === MANUAL_RESPAWN_PENALTY, 'intégration : +3 s au chrono');

  // Avant le premier checkpoint (s=30 < 1200) : retour au point de spawn, pénalité comprise.
  const pStart = world.carStart();
  const gsFirst = new GameState(fakeCar());
  gsFirst.state = State.PLAYING;
  gsFirst.car.x = pStart.x;
  gsFirst.car.y = pStart.y;
  const pF = gsFirst.manualRespawn(world);
  ok(!!pF && pF.x === pStart.x && pF.y === pStart.y, 'avant le premier checkpoint : retour au point de spawn');
}

console.log('\n-- vague 2 / idée 3 : minimap + flèche de retour --');
{
  // Boîte du panneau : carrée, coin haut droit, bornée par la fraction de l'écran.
  const box = minimapBox(1280, 720);
  ok(box.size === 170 && box.x === 1280 - 170 - 12 && box.y === 12,
    'boîte : coin haut droit, taille plafonnée à 170');
  const small = minimapBox(400, 300);
  ok(small.size < 170 && small.x >= 0 && small.y >= 0,
    'petit écran : boîte bornée (fraction de l\'écran), jamais hors écran');

  // Projection depuis le vrai centreline (seed 0) : tout tient dans le panneau.
  const proj = fitProjection(world.cl.pts, box);
  ok(proj.scale > 0, 'projection : échelle positive');
  let inside = true;
  for (const p of world.cl.pts) {
    const q = proj.project(p.x, p.y);
    if (q.x < box.x - 0.01 || q.x > box.x + box.size + 0.01 ||
        q.y < box.y - 0.01 || q.y > box.y + box.size + 0.01) inside = false;
  }
  ok(inside, 'projection : tous les points du centreline dans le panneau');
  // Échelle uniforme : x et y au même rapport (la forme n'est pas déformée).
  const dx = proj.project(100, 0).x - proj.project(0, 0).x;
  const dy = proj.project(0, 300).y - proj.project(0, 0).y;
  ok(Math.abs(dx / 100 - dy / 300) < 1e-9, 'projection : échelle uniforme (x = y)');
  // Détermination : la même entrée donne la même sortie.
  const proj2 = fitProjection(world.cl.pts, box);
  ok(proj.project(123, 456).x === proj2.project(123, 456).x &&
     proj.project(123, 456).y === proj2.project(123, 456).y, 'projection : déterministe');

  // Prochain checkpoint : avant le premier → cps[0] ; entre → le suivant ;
  // debout sur un cp → strictement le suivant ; après le dernier → boucle.
  const cps = world.checkpoints;
  ok(nextCheckpointS(cps, 30) === cps[0], 'avant le premier checkpoint : cible = cps[0]');
  ok(nextCheckpointS(cps, (cps[0] + cps[1]) / 2) === cps[1], 'entre cps[0] et cps[1] : cible = cps[1]');
  ok(nextCheckpointS(cps, cps[0]) === cps[1], 'debout sur un checkpoint : strictement devant → le suivant');
  ok(nextCheckpointS(cps, cps[cps.length - 1] + 500) === cps[0], 'après le dernier : la piste boucle → cps[0]');
  ok(nextCheckpointS([], 100) === null, 'liste vide : null');

  // Flèche : hors piste uniquement, de la voiture vers la pose du prochain cp.
  const onS = cps[0] + 100;
  const onPose = pointAt(world.cl, onS);
  const onInfo = world.trackInfoAt(onPose.x, onPose.y);
  ok(arrowFor(world, { x: onPose.x, y: onPose.y }, onInfo) === null, 'dans la piste : pas de flèche');
  const offPose = pointAt(world.cl, (cps[0] + cps[1]) / 2);
  const offCar = { x: offPose.x + 5000, y: offPose.y + 5000 }; // hors piste garantie
  const offInfo = world.trackInfoAt(offCar.x, offCar.y);
  const arrow = arrowFor(world, offCar, offInfo);
  ok(!!arrow, 'hors piste : flèche présente');
  // La cible est le cp calculé depuis le s réel de la voiture (pas supposé
  // géométriquement) : strictement devant, ou boucle en fin de piste.
  const cpS = nextCheckpointS(cps, offInfo.s);
  const expect = pointAt(world.cl, cpS);
  ok(!!arrow && arrow.to.x === expect.x && arrow.to.y === expect.y,
    'flèche : cible = pose du prochain checkpoint devant la voiture');
  ok(!!cpS && (cpS > offInfo.s + 1e-9 || cpS === cps[0]),
    'flèche : cible strictement devant (ou boucle en fin de piste)');
  ok(!!arrow && arrow.from.x === offCar.x && arrow.from.y === offCar.y, 'flèche : part de la voiture');
  ok(arrowFor({ cl: world.cl, checkpoints: [] }, offCar, offInfo) === null,
    'monde sans checkpoints : pas de flèche');

  // Peinture : ne jette pas avec un ctx mock (motif aiguille), avec et sans rivaux.
  const fn = function () { return proxy; };
  const proxy = new Proxy(fn, {
    get(_t, key) { if (key === Symbol.toPrimitive) return () => 0; return fn; },
    set() { return true; },
    apply() { return proxy; },
  });
  const fakeRemotes = new Remotes();
  fakeRemotes.setMeta('p2', { name: 'P2', color: '#ff0000', vehicleId: 'ae86' });
  fakeRemotes.update('p2', { x: offPose.x, y: offPose.y, a: 0, s: 1500 });
  let threw = false;
  try {
    drawMinimap(proxy, 1280, 720, { world, car: offCar, remotes: fakeRemotes, now: performance.now(), info: offInfo });
    drawMinimap(proxy, 1280, 720, { world, car: onPose, remotes: null, now: performance.now(), info: onInfo });
  } catch (_e) { threw = true; }
  ok(!threw, 'drawMinimap : peint sans jeter (ctx mock, avec/sans rivaux)');
}

console.log('\n-- idée 5 : meilleur temps par (circuit, voiture) --');
{
  // Store pur en mémoire (storage null) — même contrat que le navigateur.
  const store = new RecordsStore(null);

  // Isolation : même circuit, deux voitures → deux listes indépendantes.
  store.recordForVehicle('Circuit A', 'ae86', 'Pilot', 40);
  store.recordForVehicle('Circuit A', 'rx7', 'Pilot', 38);
  ok(store.bestForVehicle('Circuit A', 'ae86').time === 40, 'par voiture : ae86 garde son temps (40s)');
  ok(store.bestForVehicle('Circuit A', 'rx7').time === 38, 'par voiture : rx7 a sa propre liste (38s)');

  // Remplace seulement si meilleur — même sémantique que le record circuit.
  store.recordForVehicle('Circuit A', 'ae86', 'Pilot', 45);
  ok(store.bestForVehicle('Circuit A', 'ae86').time === 40, 'par voiture : un pire temps ne remplace pas');
  store.recordForVehicle('Circuit A', 'ae86', 'Pilot', 36);
  ok(store.bestForVehicle('Circuit A', 'ae86').time === 36, 'par voiture : un meilleur temps remplace');

  // Rétro-compat : les listes circuit-seul (ancien format) ne sont jamais touchées.
  const before = store.get('Circuit A').length;
  store.record('Circuit A', 'Pilot', 39); // record circuit-seul, clé distincte
  store.recordForVehicle('Circuit A', 'ae86', 'Pilot', 37);
  ok(store.get('Circuit A').length === before + 1, 'record circuit-seul : écrit dans SA liste (intacte par ailleurs)');
  ok(store.bestForVehicle('Circuit A', 'ae86').time === 36, 'écriture par voiture : liste circuit-seul inchangée');

  // Voiture/circuit sans temps → null (le garage n'affiche simplement rien).
  ok(store.bestForVehicle('Circuit A', 'inconnue') === null, 'voiture sans temps : null');
  ok(store.bestForVehicle('Circuit Z', 'ae86') === null, 'circuit sans temps : null');

  // Forme de clé : circuit::voiture — aucune collision avec les clés circuit.
  ok(vehicleKey('Circuit A', 'ae86') === 'Circuit A::ae86', 'clé = circuit::voiture');

  // Persistance : un temps par voiture survit au rebuild du store.
  const mem = new Map();
  const fake = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  const s1 = new RecordsStore(fake);
  s1.recordForVehicle('Circuit B', 'ae86', 'Pilot', 30);
  const s2 = new RecordsStore(fake);
  const back = s2.bestForVehicle('Circuit B', 'ae86');
  ok(back !== null && back.time === 30, 'persistance : le temps par voiture survit au rebuild du store');
}

// ---------------------------------------------------------------------------
// Idée 7 — canettes NOS sur la piste : au passage +1 charge, reset par manche.
// ---------------------------------------------------------------------------
{
  // Les deux pistes ont des canettes : classique (posé à la main) + générées (seed).
  const wClassic = createWorld(0);
  ok(wClassic.pickups.length === 3, 'classique : 3 canettes sur la piste');
  for (const seed of [7, 42]) {
    const w = createWorld(seed);
    ok(w.pickups.length === 6, `seed ${seed} : générée, 6 canettes (4 OPEN + 2 approche arrivée)`);
  }

  // Chaque canette est sur la route : distance à la centreline ≤ moitié de la
  // largeur de sa section (projection indépendante, via closestPointOnSegment).
  const onRoad = (w, p) => {
    let best = { d2: Infinity, s: 0 };
    for (let i = 1; i < w.cl.pts.length; i++) {
      const a = w.cl.pts[i - 1], b = w.cl.pts[i];
      const c = closestPointOnSegment(p.x, p.y, a.x, a.y, b.x, b.y);
      const d2 = (c.x - p.x) ** 2 + (c.y - p.y) ** 2;
      if (d2 < best.d2) best = { d2, s: w.cl.cum[i - 1] + c.t * (w.cl.cum[i] - w.cl.cum[i - 1]) };
    }
    const sec = w.sections.find((s) => best.s < s.to) || w.sections[w.sections.length - 1];
    return Math.sqrt(best.d2) <= sec.width / 2;
  };
  for (const w of [wClassic, createWorld(7)]) {
    ok(w.pickups.every((p) => onRoad(w, p)), 'canettes : toutes sur la route (dans la largeur de section)');
  }

  // Déterminisme : même seed → mêmes canettes (disposition et taken=false).
  const a1 = createWorld(7).pickups, a2 = createWorld(7).pickups;
  ok(JSON.stringify(a1) === JSON.stringify(a2), 'déterminisme : même seed → mêmes canettes');

  // Reset par manche : des canettes ramassées ne traversent pas le monde suivant.
  const w = createWorld(7);
  for (const p of w.pickups) p.taken = true;
  ok(createWorld(7).pickups.every((p) => !p.taken), 'reset manche : monde neuf → canettes disponibles');

  // pickupsHit : test pur, voiture factice (contrat colliders()).
  // Monde neuf : le « reset manche » ci-dessus a marqué taken sur w.
  const w2 = createWorld(7);
  const can = w2.pickups[0];
  const onCan = { colliders: () => [{ x: can.x, y: can.y, r: 20 }] };
  ok(pickupsHit(w2.pickups, onCan).includes(0), 'ramassage : voiture sur la canette → hit');
  const far = { colliders: () => [{ x: 1e6, y: 1e6, r: 20 }] };
  ok(pickupsHit(w2.pickups, far).length === 0, 'ramassage : voiture loin → aucun hit');
  can.taken = true;
  ok(pickupsHit(w2.pickups, onCan).length === 0, 'ramassage : canette déjà prise → plus de hit');

  // Intégration voiture réelle : les colliders du véhicule touchent vraiment la canette.
  const car = new Car(wClassic, sports);
  car.x = wClassic.pickups[0].x;
  car.y = wClassic.pickups[0].y;
  ok(pickupsHit(wClassic.pickups, car).length === 1, 'voiture réelle : posée sur la canette → exactement 1 hit');
}

// ---------------------------------------------------------------------------
console.log('\n-- idée 9 : audio adaptatif (crissement slip, whoosh NOS, bips décompte) --');
{
  // Voix pures : le gain de crissement est une fonction de (slip, speed01).
  ok(squealGain(0, 1) === 0, 'squeal : droit → aucun crissement');
  ok(squealGain(SQUEAL_SLIP - 0.01, 1) === 0, 'squeal : sous le seuil de slip → 0');
  ok(squealGain(MAX_SLIP, 0) === 0, 'squeal : vitesse nulle → 0 même à plein slip');
  const gMid = squealGain((SQUEAL_SLIP + MAX_SLIP) / 2, 1);
  ok(gMid > 0 && gMid < 1, 'squeal : glissement partiel → gain intermédiaire');
  ok(squealGain(MAX_SLIP, 1) === 1, 'squeal : plein slip à pleine vitesse → gain saturé');
  ok(squealGain(-MAX_SLIP, 1) === squealGain(MAX_SLIP, 1), 'squeal : le sens du glissement ne compte pas');
  ok(squealGain(SQUEAL_SLIP + 0.02, 1) < squealGain(SQUEAL_SLIP + 0.08, 1), 'squeal : plus de glissement → plus de crissement');
  ok(squealGain(0.2, 0.1) === 0, 'squeal : sous 16 % de la pointe → coupe');

  // Bips : les chiffres partagent le ton, le GO est plus aigu.
  ok(beepHz(5) === beepHz(3) && beepHz(3) === beepHz(1), 'beep : tous les chiffres partagent le même ton');
  ok(beepHz(0) > beepHz(3), 'beep : le GO est plus aigu que les chiffres');

  // Headless : pas d'AudioContext → toutes les voix sont des no-op sans throwing.
  const headless = new EngineAudio();
  let headlessOk = true;
  try {
    headless.setSqueal(MAX_SLIP, 1);
    headless.nosWhoosh();
    headless.countdownBeep(3);
    headless.countdownBeep(0);
    headless.silence();
  } catch { headlessOk = false; }
  ok(headlessOk, 'headless : voix sans AudioContext → no-op sans throwing');

  // Voix créées avec un AudioContext mocké : le crissement est une source en
  // boucle dont le gain est piloté par setSqueal ; whoosh et bips créent des
  // sources one-shot. Tout est connecté à la destination (bypass du master).
  const nodes = { gains: [], oscs: [], srcs: [], filters: [] };
  const dest = { kind: 'destination' };
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime(v) { this.value = v; } });
  const node = (kind) => {
    const n = { kind, connect(t) { this.target = t; return t; }, start() { this.started = true; }, stop() {} };
    if (kind === 'gain') { n.gain = param(); nodes.gains.push(n); }
    if (kind === 'osc') { n.frequency = param(); nodes.oscs.push(n); }
    if (kind === 'src') { nodes.srcs.push(n); }
    if (kind === 'filter') { n.frequency = param(); n.Q = { value: 0 }; nodes.filters.push(n); }
    return n;
  };
  class MockAudioContext {
    constructor() { this.currentTime = 0; this.sampleRate = 44100; this.state = 'running'; this.destination = dest; }
    resume() {}
    createGain() { return node('gain'); }
    createOscillator() { return node('osc'); }
    createBufferSource() { return node('src'); }
    createBiquadFilter() { return node('filter'); }
    createBuffer(_ch, len) { return { getChannelData: () => new Float32Array(len) }; }
    createDynamicsCompressor() { const n = node('gain'); n.threshold = { value: 0 }; n.ratio = { value: 0 }; n.knee = { value: 0 }; return n; }
    decodeAudioData() { return Promise.reject(new Error('mock: pas de decode')); }
  }
  const savedAC = globalThis.AudioContext;
  globalThis.AudioContext = MockAudioContext;
  // Node ≥18 possède fetch : loadSample() ferait un fetch d'URL relative → échec.
  // Stubbed to reject : la promesse est catchée par le module, unlock() reste
  // propre et aucun réseau n'est touché en test.
  const savedFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.reject(new Error('mock: pas de fetch en test'));
  try {
    const ea = new EngineAudio();
    ea.unlock();
    const squealSrc = nodes.srcs[0];
    ok(!!squealSrc && squealSrc.loop === true && squealSrc.started === true, 'voix : le crissement est une source en boucle démarrée à unlock');
    const squealFilter = nodes.filters[0];
    const squealGainNode = squealFilter && squealFilter.target;
    ok(!!squealGainNode && squealGainNode.kind === 'gain' && squealGainNode.target === dest, 'voix : crissement → destination (bypass du master moteur)');
    ok(squealGainNode && squealGainNode.gain.value === 0, 'voix : crissement silencieux par défaut');
    ea.setSqueal(MAX_SLIP, 1);
    ok(squealGainNode.gain.value > 0, 'setSqueal : plein glissement → gain > 0');
    ok(Math.abs(squealGainNode.gain.value - SQUEAL_MIX) < 1e-9, 'setSqueal : gain plafonné au mix');
    ea.setSqueal(0, 1);
    ok(squealGainNode.gain.value === 0, 'setSqueal : droit → retour au silence');
    // Pause : le crissement bypasse le master → silence() doit le couper explicitement.
    ea.setSqueal(MAX_SLIP, 1);
    ea.silence();
    ok(squealGainNode.gain.value === 0, 'silence : le crissement est éteint (il bypasse le master)');
    // Whoosh + bips : sources one-shot dédiées, créées à la volée.
    const srcsBefore = nodes.srcs.length;
    ea.nosWhoosh();
    ok(nodes.srcs.length === srcsBefore + 1, 'whoosh NOS : une source one-shot dédiée');
    const oscsBefore = nodes.oscs.length;
    ea.countdownBeep(3);
    ea.countdownBeep(0);
    ok(nodes.oscs.length === oscsBefore + 2, 'bips : un oscillateur par bip (chiffre + GO)');
  } finally {
    if (savedAC === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = savedAC;
    globalThis.fetch = savedFetch;
  }
}

// ---------------------------------------------------------------------------
// M3 (PLAN_MENU) — lobby MP : la voiture de chaque joueur sur les chips.
// ---------------------------------------------------------------------------
{
  // Helper pur : lookup direct dans VEHICLES, sans repli silencieux sur VEHICLES[0].
  const ae86 = VEHICLES.find((v) => v.id === 'toyota-ae86');
  ok(!!ae86 && chipVehicleShort('toyota-ae86') === ae86.short, 'chips : id connu → le short de cette voiture');
  ok(VEHICLES.every((v) => chipVehicleShort(v.id) === v.short), 'chips : tous les ids du catalogue résolvent leur propre short');
  ok(chipVehicleShort('nope-404') === '', 'chips : id inconnu → chaîne vide');
  ok(chipVehicleShort(undefined) === '' && chipVehicleShort(null) === '' && chipVehicleShort(42) === '', 'chips : id absent/non-string → chaîne vide');

  // Peinture : ctx enregistrement (measureText + fillText capturés), avec
  // vehicleId connu / inconnu / absent.
  const texts = [];
  const noop = () => {};
  const ctx = new Proxy({}, {
    get: (t, k) => {
      if (k === 'measureText') return (s) => ({ width: String(s).length * 7 });
      if (k === 'fillText') return (s) => { texts.push(String(s)); };
      return k in t ? t[k] : noop;
    },
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const g = new Garage();
  g.mode = 'mp';
  g.setLobby([
    { id: 1, name: 'Alice', vehicleId: 'toyota-ae86', ready: true, color: '#ffffff' },
    { id: 2, name: 'Bob', vehicleId: 'nope-404', ready: false, color: '#00ffff' },
    { id: 3, name: 'Carol', ready: false, color: '#ff00ff' }, // vehicleId absent
  ], 1, null, 0);
  let threw = false;
  try { g.drawLobbyChips(ctx, 1280, 100); } catch { threw = true; }
  ok(!threw, 'chips : peinture sans throwing (vehicleId connu/inconnu/absent)');
  ok(texts.some((s) => s === 'Alice (toi)'), 'chips : nom + (toi) pour soi-même');
  ok(texts.filter((s) => s.startsWith('· ')).length === 1 && texts.includes(`· ${ae86.short}`),
    'chips : seul le joueur à id valide a un short voiture');
  ok(!texts.some((s) => s.includes('nope-404')), 'chips : jamais de rendu de id brut');
}

// ---------------------------------------------------------------------------
console.log('\n-- M4 : tri + favoris persistés au garage --');
{
  // Storage factice (même moule que les autres stores : Map + getItem/setItem).
  const mem = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
  };

  // -- FavoritesStore pur --
  ok(FAVORITES_KEY === 'canyon.favorites.v1', 'store : clé versionnée canyon.favorites.v1');
  const s0 = new FavoritesStore(mem());
  ok(s0.size === 0 && s0.has('x') === false, 'store : neuf → vide');
  ok(s0.toggle('ae86') === true && s0.has('ae86') === true && s0.size === 1, 'store : toggle ajoute → true');
  ok(s0.toggle('ae86') === false && s0.has('ae86') === false && s0.size === 0, 'store : re-toggle retire → false');
  ok(s0.toggle('') === false && s0.toggle(42) === false && s0.toggle(null) === false && s0.size === 0,
    'store : ids vides/non-string → no-op false');
  s0.toggle('ae86'); s0.toggle('f40');
  const reloaded = new FavoritesStore(s0.storage);
  ok(reloaded.has('ae86') && reloaded.has('f40') && reloaded.size === 2,
    'store : persistance — un nouveau store relit les ids depuis le même storage');
  const broken = new FavoritesStore({ getItem: () => '{{{', setItem: () => {} });
  ok(broken.size === 0, 'store : JSON corrompu → ensemble vide, sans throw');
  const notArray = new FavoritesStore({ getItem: () => '{"a":1}', setItem: () => {} });
  ok(notArray.size === 0, 'store : JSON non-tableau → ensemble vide');
  const noStore = new FavoritesStore(null);
  noStore.toggle('ae86');
  ok(noStore.has('ae86'), 'store : storage null → mémoire seul, pas de crash');

  // -- Garage : ordre par défaut = nom (inchangé) --
  const g = new Garage();
  ok(g.sortIdx === 0 && g.favOnly === false, 'garage : départ tri Nom, sans filtre ★');
  ok(g.list.length === VEHICLES.length, 'garage : liste complète au départ (invariant rebuild constructeur)');
  const byName = g.list.every((v, i, a) => i === 0 || a[i - 1].name.localeCompare(v.name, 'fr') <= 0);
  ok(byName, 'garage : mode Nom → ordre alphabétique (localeCompare fr)');

  // -- Les 4 modes trient chacun, et le cycle boucle --
  const ERA = { '80s': 80, '90s': 90, '00s': 100, '10s': 110, '20s': 120 };
  g.cycleSort(1);
  const eras = g.list.map((v) => ERA[v.era] || 0);
  ok(eras.every((d, i) => i === 0 || eras[i - 1] <= d),
    'garage : mode Époque → décennies croissantes (map explicite, parseInt("00s") piégé)');
  g.cycleSort(1);
  const speeds = g.list.map((v) => v.stats.topSpeed);
  ok(speeds.every((s, i) => i === 0 || speeds[i - 1] >= s),
    'garage : mode Vitesse → topSpeed décroissant (mieux en tête)');
  g.cycleSort(1);
  const grips = g.list.map((v) => v.grip);
  ok(grips.every((s, i) => i === 0 || grips[i - 1] >= s),
    'garage : mode Grip → grip brut décroissant (colonne affichée)');
  g.cycleSort(1);
  ok(g.sortIdx === 0, 'garage : le cycle boucle après 4 modes → retour Nom');

  // -- Favoris TOUJOURS en tête, quel que soit le mode --
  g.cycleSort(1); g.cycleSort(1); // mode Vitesse
  const first = g.list[0].id, second = g.list[1].id;
  ok(g.toggleFav(second) === true, 'garage : toggleFav → true à l\'ajout');
  const ids = g.list.map((v) => v.id);
  const firstNonFav = ids.findIndex((id) => !g.favorites.has(id));
  const favFirst = g.list[0].id === second &&
    ids.slice(0, firstNonFav).every((id) => g.favorites.has(id)) &&
    ids.slice(firstNonFav).every((id) => !g.favorites.has(id));
  ok(favFirst, 'garage : favori en tête de liste même en mode Vitesse');
  ok(g.toggleFav(second) === false && g.list[0].id === first, 'garage : re-toggle retire → l\'ordre de tri reprend la main');

  // -- Clavier : ArrowRight/ArrowLeft cycles le tri (touches libres sur cet écran) --
  g.nameDone = true; g.wheelDone = true;
  const right = { wasPressed: (k) => k === 'ArrowRight', drainChars: () => '' };
  const before = g.sortIdx;
  ok(g.update(right) === null && g.sortIdx === (before + 1) % 4, 'garage : ArrowRight → cycle de tri +1');
  const left = { wasPressed: (k) => k === 'ArrowLeft', drainChars: () => '' };
  g.update(left);
  ok(g.sortIdx === before, 'garage : ArrowLeft → cycle de tri −1 (retour au mode de départ)');

  // -- Chip ★ : filtre + jamais de cul-de-sac --
  g.toggleFav('toyota-ae86'); g.toggleFav('ferrari-f40');
  g.favOnly = true; g.rebuild();
  ok(g.list.length === 2 && g.list.every((v) => g.favorites.has(v.id)),
    'garage : filtre ★ → seulement les favoris');
  g.favorites.clear(); g.rebuild();
  ok(g.list.length === 0, 'garage : ★ actif sans favori → liste vide');
  const esc = { wasPressed: (k) => k === 'Escape', drainChars: () => '' };
  g.update(esc);
  ok(g.favOnly === false && g.list.length === VEHICLES.length,
    'garage : liste vide + Échap → ★/filtre effacés, liste revenue (pas de cul-de-sac)');

  // -- Clic : zone étoile en fin de ligne, bouton ⇅, chip ★ --
  g.rowRects = [{ x: 100, y: 100, w: 300, h: 50, idx: 0 }];
  const rowId = g.list[0].id;
  const starOn = g.handleClick(390, 120); // x > 100+300−26 → zone étoile
  ok(starOn && starOn.type === 'fav' && starOn.id === rowId && starOn.on === true,
    'garage : clic zone étoile → {fav, id, on:true} (pas \'select\')');
  const starOff = g.handleClick(390, 120);
  ok(starOff && starOff.type === 'fav' && starOff.on === false, 'garage : re-clic étoile → on:false');
  ok(g.handleClick(150, 120) === 'select', 'garage : clic milieu de ligne → select (comportement existant)');
  g.rowRects = [];
  g.sortRect = { x: 0, y: 0, w: 30, h: 30 };
  const sBefore = g.sortIdx;
  ok(g.handleClick(15, 15) === 'select' && g.sortIdx === (sBefore + 1) % 4,
    'garage : clic bouton ⇅ → cycle de tri');
  g.sortRect = null;
  g.chipRects = [{ id: 'FAV', x: 0, y: 50, w: 40, h: 30 }];
  g.handleClick(20, 60);
  ok(g.favOnly === true, 'garage : clic chip ★ → favOnly activé');
  g.handleClick(20, 60);
  ok(g.favOnly === false, 'garage : re-clic chip ★ → désactivé');

  // -- Chips régionales : 5 chips dont ★, count = nb de favoris --
  const texts = [];
  const noop = () => {};
  const ctx = new Proxy({}, {
    get: (t, k) => {
      if (k === 'measureText') return (s) => ({ width: String(s).length * 7 });
      if (k === 'fillText') return (s) => { texts.push(String(s)); };
      return k in t ? t[k] : noop;
    },
    set: (t, k, v) => { t[k] = v; return true; },
  });
  g.chipRects = [];
  g.favorites.clear(); g.toggleFav('toyota-ae86');
  g.drawRegionChips(ctx, 0, 0, 500, 220, 10);
  ok(g.chipRects.length === 5 && g.chipRects[4].id === 'FAV', 'chips : 5 chips, ★ en 5e position');
  ok(texts.includes('★') && texts.includes('1'), 'chips : glyph ★ + count = nb de favoris');

  // -- Persistance bout-en-bout via le store injecté --
  const storage = mem();
  const store = new FavoritesStore(storage);
  const g2 = new Garage(store);
  g2.toggleFav('bmw-m3-e30');
  ok(store.has('bmw-m3-e30'), 'garage : toggle persisté dans le store injecté');
  const g3 = new Garage(new FavoritesStore(storage));
  ok(g3.favorites.has('bmw-m3-e30'), 'garage : un nouveau Garage relit les favoris depuis le même storage');
}

console.log('\n-- idée M5 : écart Δ au leader + ★ record perso (scoreboard partagé) --');
{
  // fmtDelta : the Δ cell — signed gap to the leader, '—' for the leader (or
  // no reference), 'DNF' when the row never finished.
  ok(fmtDelta(43.74, 42.5) === '+1.24s', 'Δ positif : +1.24s');
  ok(fmtDelta(41.97, 42.5) === '-0.53s', 'Δ négatif : -0.53s');
  ok(fmtDelta(42.5, 42.5) === '—', 'Δ du leader : —');
  ok(fmtDelta(null, 42.5) === 'DNF', 'ligne DNF : DNF');
  ok(fmtDelta(42.5, null) === '—', 'sans référence : —');
  ok(fmtDelta(NaN, 42.5) === 'DNF', 'temps non fini : DNF');

  // ★ logic : own row only, finished row only, and only when the finish set a
  // new per-vehicle personal best — the circuit-record signal never stars.
  ok(starRow(true, { dnf: false, time: 88.5 }, true) === true, '★ sur ma ligne terminée avec record perso battu');
  ok(starRow(false, { dnf: false, time: 88.5 }, true) === false, "★ jamais sur la ligne d'un autre joueur");
  ok(starRow(true, { dnf: true, time: null }, true) === false, '★ jamais sur une ligne DNF');
  ok(starRow(true, { dnf: false, time: 88.5 }, false) === false, '★ jamais sans record perso battu');

  // Record semantics behind the ★ (pure in-memory store): first time and
  // improvements set a personal best, a worse time does not, cars and
  // circuits stay independent.
  const store = new RecordsStore(null);
  ok(store.recordForVehicle('circ1', 'ae86', 'Pilot', 90.0).isNew === true, 'premier temps avec la voiture : record perso');
  ok(store.recordForVehicle('circ1', 'ae86', 'Pilot', 88.5).isNew === true, 'temps amélioré : record perso');
  ok(store.recordForVehicle('circ1', 'ae86', 'Pilot', 91.0).isNew === false, 'temps dégradé : pas de record perso');
  ok(store.bestForVehicle('circ1', 'ae86').time === 88.5, 'bestForVehicle garde le meilleur temps');
  ok(store.recordForVehicle('circ1', 'f40', 'Pilot', 95.0).isNew === true, 'autre voiture : liste indépendante');
  ok(store.bestForVehicle('circ2', 'ae86') === null, 'autre circuit : liste indépendante');
}

console.log('\n-- M10 : toasts screen-space (file transitoire) --');
{
  // -- Libellés testables (toasts.js) ---------------------------------------
  // fmtTime(88.5) → '88.50s' (Number.toFixed(2)+'s'), donc le libellé record
  // est pinné au caractère près (★ U+2605, tiret long U+2014).
  ok(recordToastText(88.5, 'F1') === '★ record perso 88.50s — F1',
    'libellé record : « ★ record perso 88.50s — F1 »');
  ok(recordToastText(88.5, null) === '★ record perso 88.50s',
    'libellé record sans voiture : pas de tiret ni de short');
  ok(garageRandomToastText({ short: 'F1' }) === 'voiture aléatoire : F1',
    'libellé tirage garage : « voiture aléatoire : F1 »');
  ok(garageRandomToastText(null) === 'voiture aléatoire',
    'libellé tirage garage sans voiture : repli nu');
  ok(garageFavToastText({ on: true }, { short: 'F1' }) === '★ F1 ajoutée aux favoris',
    'libellé favori ajouté : « ★ F1 ajoutée aux favoris »');
  ok(garageFavToastText({ on: false }, { short: 'F1' }) === 'F1 retirée des favoris',
    'libellé favori retiré : « F1 retirée des favoris »');
  // circuitLabel(config) → '#seed · chaîne · longueur'. On pinne d'abord que la
  // config test produit un label non vide (préfixe seed), puis l'habillage M10.
  const cfg = { seed: 12345, length: 9000, biomes: ['canyon'] };
  ok(circuitLabel(cfg).startsWith('#12345'), 'circuitLabel : la config test produit un label non vide');
  ok(circuitRandomToastText(cfg) === `circuit aléatoire : ${circuitLabel(cfg)}`,
    'libellé tirage circuit : « circuit aléatoire : » + circuitLabel(config)');
  ok(mpLeftToastText('Alice') === 'Alice a quitté la partie',
    'libellé départ MP : « Alice a quitté la partie »');
  ok(mpLeftToastText(null) === null,
    'libellé départ MP sans nom broadcasté : null (pas de toast)');

  // -- ToastQueue : pile, plafond 3, TTL ~2.5 s, fondu symétrique -----------
  const q = new ToastQueue();
  ok(q.items.length === 0, 'file : neuf → vide');
  q.push('un');
  ok(q.items.length === 1 && q.items[0].text === 'un', 'file : push → 1 toast');
  q.push('deux');
  q.push('trois');
  q.push('quatre');
  ok(q.items.length === 3, 'file : plafond 3 — le 4e toast pousse le plus ancien hors de la pile');
  ok(q.items.map((it) => it.text).join(',') === 'deux,trois,quatre',
    'file : les plus anciens sautent en tête (éviction FIFO)');

  // TTL : vieillissement en secondes, expiry strict à TTL.
  const qTtl = new ToastQueue();
  qTtl.push('vieux');
  qTtl.update(1.0);
  ok(qTtl.items.length === 1, 'TTL : age 1.0 s < 2.5 → toujours là');
  qTtl.update(1.6);
  ok(qTtl.items.length === 0, 'TTL : age cumulé 2.6 s ≥ 2.5 → expiré');
  qTtl.push('x');
  qTtl.update(NaN);
  ok(qTtl.items.length === 1, 'TTL : dt non fini (NaN) → pas de saut, age inchangé');

  // Fondu symétrique : montée à l'entrée, maintien, descente en sortie.
  const qA = new ToastQueue();
  qA.push('a');
  const itA = qA.items[0];
  ok(qA.alphaOf(itA) === 0, 'fondu : age 0 → alpha 0 (entrée)');
  itA.age = 0.25;
  ok(qA.alphaOf(itA) === 1, 'fondu : age = TOAST_FADE → alpha 1 (entrée pleine)');
  itA.age = 1.0;
  ok(qA.alphaOf(itA) === 1, 'fondu : milieu de vie → alpha 1 (maintien)');
  itA.age = 2.375;
  ok(qA.alphaOf(itA) === 0.5, 'fondu : age 2.375 (TTL−0.125) → alpha 0.5 (sortie mi-chemin)');

  // -- draw via ctx recorder (même moule que la peinture garage) ------------
  const texts = [];
  const noop = () => {};
  const ctx = new Proxy({}, {
    get: (t, k) => {
      if (k === 'measureText') return (s) => ({ width: String(s).length * 7 });
      if (k === 'fillText') return (s) => { texts.push(String(s)); };
      return k in t ? t[k] : noop;
    },
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const qDraw = new ToastQueue();
  qDraw.push('toast un');
  qDraw.push('toast deux');
  qDraw.push('toast trois');
  // age dans la zone « maintien » → alpha 1 → chaque toast peint (fillText).
  qDraw.items.forEach((it, i) => { it.age = 0.3 + i * 0.1; });
  let drew = true;
  try { qDraw.draw(ctx, 1280, 720); } catch { drew = false; }
  ok(drew, 'draw : file non vide → peinture sans throw via ctx recorder');
  ok(texts.includes('toast un') && texts.includes('toast deux') && texts.includes('toast trois'),
    'draw : chaque toast top-center peint (fillText capturé)');
  const qEmpty = new ToastQueue();
  let drewEmpty = true;
  try { qEmpty.draw(ctx, 1280, 720); } catch { drewEmpty = false; }
  ok(drewEmpty, 'draw : file vide → no-op sans throw');
}

console.log('\n-- M1 : menu pause navigable au curseur (PauseMenu) --');
{
  // Fake input : wasPressed ne répond vrai qu'aux codes passés (moule des sections).
  const tap = (...codes) => { const set = new Set(codes); return { wasPressed: (c) => set.has(c) }; };

  // Curseur : ↑↓ déplacent le focus, boucle aux extrémités.
  const m = new PauseMenu('solo');
  ok(m.cursor === 0 && m.item.action === 'resume', 'PauseMenu solo : curseur initial sur REPRENDRE');
  ok(m.items.length === 3, 'solo : 3 items [REPRENDRE, OPTIONS, quitter]');
  m.move(1);
  ok(m.cursor === 1 && m.item.action === 'options', 'move(+1) : curseur sur OPTIONS');
  m.move(1);
  ok(m.cursor === 2 && m.item.action === 'quit', 'move(+1) : curseur sur QUITTER');
  m.move(1);
  ok(m.cursor === 0, 'move(+1) depuis la queue : boucle en tête');
  m.move(-1);
  ok(m.cursor === 2, 'move(-1) depuis la tête : boucle en queue');

  // Validation Entrée/Space → action de l'item focalisé.
  ok(m.update(tap('Enter')) === 'quit', 'Entrée sur QUITTER → action quit');
  m.reset();
  ok(m.cursor === 0, 'reset : curseur remis en tête');
  ok(m.update(tap('Space')) === 'resume', 'Space sur REPRENDRE → action resume');

  // Échap/P → reprise directe, quel que soit le curseur (raccourci conservé).
  m.move(1); // focus OPTIONS
  ok(m.update(tap('Escape')) === 'resume', 'Échap : reprise directe même si le focus est sur OPTIONS');
  ok(m.update(tap('KeyP')) === 'resume', 'P : reprise directe');

  // Raccourcis G/O conservés indépendamment du curseur.
  ok(m.update(tap('KeyG')) === 'quit', 'G : raccourci quitter');
  ok(m.update(tap('KeyO')) === 'options', 'O : raccourci options');
  ok(m.update(tap()) === null, 'aucune touche active → null');

  // Garde mp/solo : seul l'item « quitter » change de libellé ; l'action reste quit.
  const solo = new PauseMenu('solo');
  const mp = new PauseMenu('mp');
  ok(solo.items[2].label === 'QUITTER VERS LE GARAGE', 'solo : item 3 « QUITTER VERS LE GARAGE »');
  ok(mp.items[2].label === 'ABANDONNER LA MANCHE', 'mp : item 3 « ABANDONNER LA MANCHE »');
  ok(solo.items[2].action === 'quit' && mp.items[2].action === 'quit', 'solo et mp : item 3 → action quit');
  ok(mp.items[0].label === 'REPRENDRE' && mp.items[1].label === 'OPTIONS', 'mp : items 1-2 identiques au solo');

  // Mode inconnu → repli sur la liste solo (pas de crash, 3 items).
  const repli = new PauseMenu('k7');
  ok(repli.items.length === 3 && repli.item.label === 'REPRENDRE', 'mode inconnu : repli solo, 3 items');
}

// ---------------------------------------------------------------------------
console.log('\n-- M2 : auto-répétition « maintien » (garage, circuit, settings) --');
{
  // Contrat observable : un appui simple = exactement 1 pas (front wasPressed) ;
  // un maintien d'1 s ≈ 7 pas (1 initial + 6 répétitifs). Le premier répétitif
  // tombe après REPEAT_DELAY (350 ms), puis un pas tous REPEAT_RATE (110 ms).
  ok(shouldRepeat(349) === 0, 'shouldRepeat(349) : avant le délai → 0');
  ok(shouldRepeat(350) === 1, 'shouldRepeat(350) : délai atteint → 1');
  ok(shouldRepeat(460) === 2, 'shouldRepeat(460) : 2e répétitif → 2');
  ok(shouldRepeat(1000) === 6, 'shouldRepeat(1000) : 6 répétitifs sur 1 s');

  // Instant du 1er frame tenu = chrono ; relâcher remet à zéro.
  const trk = new RepeatTracker();
  ok(trk.step(0, true) === 0, 'step(0, tenu) : 1er frame → 0 (le pas vient du front)');
  ok(trk.step(350, true) === 1, 'step(350, tenu) : 1er répétitif');
  ok(trk.step(460, true) === 1, 'step(460, tenu) : 2e répétitif');
  ok(trk.step(1000, true) === 4, 'step(1000, tenu) : 4 nouveaux (total 6)');
  ok(trk.step(9000, false) === 0, 'relâcher → 0 et remise à zéro');
  ok(trk.step(9000, true) === 0, 're-press → chrono repart à zéro');

  // holdSteps : le front wasPressed compte 1 même sans isDown (faux input des
  // tests existants) ; isDown alimente le repeat quand il existe.
  const trk2 = new RepeatTracker();
  const noDown = { wasPressed: (c) => c === 'ArrowDown', drainChars: () => '' };
  ok(holdSteps(trk2, noDown, 0, ['ArrowDown']) === 1, 'holdSteps sans isDown : front seul → 1 pas');
  ok(holdSteps(trk2, noDown, 350, ['ArrowDown']) === 1, 'holdSteps sans isDown : à t=350 toujours front seul, repeat absent');

  // Un maintien de 1 s émet exactement 7 pas : le front (t=0) + 6 répétitifs
  // aux instants 350/460/570/680/790/900 ms (1 initial + ⌊650/110⌋ = 6).
  const HOLD = [0, 350, 460, 570, 680, 790, 900];
  const holdInp = (code, front) => ({
    wasPressed: (c) => front && c === code,
    isDown: (c) => c === code,
    drainChars: () => '',
  });

  // Garage — liste : tenir ↓ déplace le curseur de 7 pas.
  const g = new Garage();
  g.nameDone = true;
  g.wheelDone = true;
  const gStart = g.cursor;
  for (let i = 0; i < HOLD.length; i++) g.update(holdInp('ArrowDown', i === 0), HOLD[i]);
  ok(g.cursor === (gStart + 7) % g.list.length, 'garage : maintien ↓ 1 s → 7 pas sur la liste');

  // Garage — maintien trop court (< délai) : toujours 1 pas (le front seul).
  const g2 = new Garage();
  g2.nameDone = true;
  g2.wheelDone = true;
  const g2Start = g2.cursor;
  g2.update(holdInp('ArrowDown', true), 0);
  g2.update(holdInp('ArrowDown', false), 200);
  ok(g2.cursor === (g2Start + 1) % g2.list.length, 'garage : maintien 200 ms < délai → 1 pas');

  // Garage — région : tenir ] cyclise REGION_ORDER 7 fois → ALL→NA→EU→JP→ALL→NA→EU→JP.
  const g3 = new Garage();
  g3.nameDone = true;
  g3.wheelDone = true;
  for (let i = 0; i < HOLD.length; i++) g3.update(holdInp('BracketRight', i === 0), HOLD[i]);
  ok(g3.region === 'JP', 'garage : maintien ] 1 s → 7 cycles de région → JP');

  // CircuitMenu — curseur : tenir ↓ déplace le curseur de 7 pas (mod 5 champs).
  const cm = new CircuitMenu();
  const cmStart = cm.cursor;
  for (let i = 0; i < HOLD.length; i++) cm.update(holdInp('ArrowDown', i === 0), HOLD[i]);
  ok(cm.cursor === (cmStart + 7) % 5, 'circuitmenu : maintien ↓ 1 s → 7 pas sur le curseur');

  // CircuitMenu — valeur : tenir → répète l'ajust du champ seed (index 2), +7919 par pas.
  const cm2 = new CircuitMenu();
  cm2.cursor = 2; // champ 'seed'
  const v0 = cm2.config.seed;
  for (let i = 0; i < HOLD.length; i++) cm2.update(holdInp('ArrowRight', i === 0), HOLD[i]);
  ok(cm2.config.seed === v0 + 7 * 7919, 'circuitmenu : maintien → 1 s → 7 ajusts de seed (+7·7919)');

  // Settings — curseur borné par section (H4) : tenir ↓ en AUDIO (2 items) → buté.
  const st = new SettingsMenu(new SettingsStore(null));
  for (let i = 0; i < HOLD.length; i++) st.update(holdInp('ArrowDown', i === 0), HOLD[i]);
  ok(st.cursor === 1, 'settings : maintien ↓ 1 s → borné à la section (AUDIO 2 items → 1)');

  // Settings — move() robuste : un grand dy négatif ne descend jamais sous 0 (borné, H4).
  const st2 = new SettingsMenu(new SettingsStore(null));
  st2.move(-7);
  ok(st2.cursor === 0, 'settings : move(-7) depuis 0 → 0 (borné par section, jamais négatif)');

  // Settings — valeur : tenir ← règle titleVolume (défaut 100) de 7 pas de 10 → 30.
  const st3 = new SettingsMenu(new SettingsStore(null));
  for (let i = 0; i < HOLD.length; i++) st3.update(holdInp('ArrowLeft', i === 0), HOLD[i]);
  ok(st3.store.get('titleVolume') === 30, 'settings : maintien ← 1 s → 7 pas de 10 → titleVolume 30');
}

console.log('\n-- M9 : menu options — reset aux défauts, échantillon, Entrée contextuelle --');
{
  // Fake localStorage + input factice (mêmes motifs que les blocs précédents).
  const fakeStorage = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
  };
  const fake = (codes) => ({ wasPressed: (c) => codes.includes(c) });

  // 5e item : « Réinitialiser » est une action, pas un réglage %.
  ok(SETTINGS_ITEMS.length === 5, 'M9 : le menu options a 5 items');
  const resetItem = SETTINGS_ITEMS[SETTINGS_ITEMS.length - 1];
  ok(resetItem.key === 'reset' && resetItem.action === 'reset', 'M9 : dernier item = reset (action)');
  ok(new SettingsStore(null).key === SETTINGS_KEY, 'M9 : le store persiste sous SETTINGS_KEY');

  // rows() par section (H4) : les réglages gardent leur %, l'action reset pas de %.
  const mMenu = new SettingsMenu(new SettingsStore(null));
  const mRowsA = mMenu.rows();
  ok(mRowsA.length === 2 && mRowsA[0].value === '100%', 'M9 : rows() AUDIO → 2 lignes avec %');
  mMenu.setSection(2);
  const mRowsJ = mMenu.rows();
  ok(mRowsJ.length === 1 && mRowsJ[0].value === '', "M9 : rows() JEU — le reset n'affiche pas de valeur %");

  // resetValues() : réécrit les défauts EN MÉMOIRE ET EN PERSISTANCE.
  const st = fakeStorage();
  const store = new SettingsStore(st);
  store.set('titleVolume', 20); store.set('engineVolume', 30);
  store.set('shakeScale', 40); store.set('flashScale', 50);
  ok(store.get('titleVolume') === 20, 'M9 : valeurs modifiées avant reset');
  store.resetValues();
  ok(store.get('titleVolume') === SETTINGS_DEFAULTS.titleVolume
    && store.get('engineVolume') === SETTINGS_DEFAULTS.engineVolume
    && store.get('shakeScale') === SETTINGS_DEFAULTS.shakeScale
    && store.get('flashScale') === SETTINGS_DEFAULTS.flashScale, 'M9 : resetValues → défauts en mémoire');
  const reloaded = new SettingsStore(st); // un nouveau store relit la persistance
  ok(reloaded.get('titleVolume') === 100 && reloaded.get('flashScale') === 100,
    'M9 : resetValues écrit aussi la persistance');

  // Toast de reset.
  ok(settingsResetToastText() === 'réglages réinitialisés', 'M9 : texte du toast de reset');

  // Entrée contextuelle : reset / sample / back selon l'item sous le curseur
  // (navigation par section, H4).
  const menu = new SettingsMenu(new SettingsStore(null));
  menu.setSection(2); // JEU → « Réinitialiser »
  ok(menu.update(fake(['Enter'])) === 'reset', 'M9 : Entrée sur « Réinitialiser » → reset');
  menu.setSection(0);
  menu.cursor = 0; // titleVolume
  ok(menu.update(fake(['Enter'])) === 'sample', 'M9 : Entrée sur un volume musique → sample');
  menu.cursor = 1; // engineVolume
  ok(menu.update(fake(['Enter'])) === 'sample', 'M9 : Entrée sur un volume moteur → sample');
  menu.setSection(1);
  menu.cursor = 0; // shakeScale : réglage sans échantillon dédié
  ok(menu.update(fake(['Enter'])) === 'back', 'M9 : Entrée sur un item sans action → back');
  ok(menu.update(fake(['Escape'])) === 'back', 'M9 : Échap → back (inchangé)');

  // Routage pur de l'échantillon : playItemSample → bon canal, false sinon.
  const calls = { engine: 0, music: 0 };
  const bundle = { engine: { playSample: () => { calls.engine++; } }, music: { playSample: () => { calls.music++; } } };
  ok(playItemSample(SETTINGS_ITEMS[1], bundle) === true && calls.engine === 1,
    'M9 : playItemSample(engineVolume) → engine.playSample');
  ok(playItemSample(SETTINGS_ITEMS[0], bundle) === true && calls.music === 1,
    'M9 : playItemSample(titleVolume) → music.playSample');
  ok(playItemSample(SETTINGS_ITEMS[2], bundle) === false, 'M9 : playItemSample(shake) → false');
  ok(playItemSample(SETTINGS_ITEMS[3], bundle) === false, 'M9 : playItemSample(flash) → false');
  ok(playItemSample(SETTINGS_ITEMS[4], bundle) === false, 'M9 : playItemSample(reset) → false');
  ok(playItemSample(SETTINGS_ITEMS[1], { engine: null }) === false,
    'M9 : playItemSample sans canal engine → false');

  // Modules audio headless-safe : playSample() ne crashe jamais sans API audio.
  const ea = new EngineAudio(); // headless : mort / sans contexte
  let threw = false;
  try { ea.playSample(); } catch { threw = true; }
  ok(!threw, 'M9 : EngineAudio.playSample() headless → no-op sûr');
  const tm = Object.create(TitleMusic.prototype);
  tm.audio = { currentSrc: '', src: '' }; tm.volume = 1; tm._sampleTimer = null;
  threw = false;
  try { tm.playSample(); } catch { threw = true; }
  ok(!threw, 'M9 : TitleMusic.playSample() sans thème → no-op sûr');
}

// ---------------------------------------------------------------------------
// H6 (PLAN_HUB) — pile d'overlays + retour unifié : le module pur NavStack,
// B→Échap en contexte menu (mapGamepad/pollGamepad) et le retour
// picker→roue au garage (famille conservée, pas de nouveau tirage).
// ---------------------------------------------------------------------------
{
  // -- NavStack pur --
  const nav = new NavStack('base');
  ok(nav.depth === 1 && nav.items.length === 0 && nav.screen === 'base', 'H6 pile : neuf → base, pile vide, depth 1');
  ok(!nav.isOpen('settings') && !nav.isTop('settings'), 'H6 pile : neuf → aucun overlay nommé');
  ok(backTarget(nav) === 'base', 'H6 pile : vide → backTarget base');
  nav.clear();
  ok(nav.depth === 1 && nav.screen === 'base', 'H6 pile : clear sur pile vide → no-op');
  nav.push('settings', { from: 'pause' });
  ok(nav.depth === 2 && nav.screen === 'settings' && nav.isOpen('settings') && nav.isTop('settings'), 'H6 pile : push → depth 2, screen settings, ouvert et au sommet');
  const topItem = nav.items[nav.items.length - 1];
  ok(topItem !== undefined && topItem.focus !== null && topItem.focus.from === 'pause', 'H6 pile : focus capturé au push');
  ok(backTarget(nav) === 'overlay', 'H6 pile : ouverte → backTarget overlay');
  nav.replace('records');
  ok(nav.depth === 2 && nav.screen === 'records' && !nav.isTop('settings') && nav.isTop('records'), 'H6 pile : replace → même profondeur, sommet remplacé');
  nav.push('help', null);
  ok(nav.depth === 3, 'H6 pile : 2e push → depth 3');
  const popped = nav.pop();
  ok(popped !== null && popped.screen === 'help' && popped.focus === null && nav.screen === 'records' && nav.depth === 2, 'H6 pile : pop → rend {screen, focus}, retour au screen précédent');
  const popped2 = nav.pop();
  ok(popped2 !== null && popped2.screen === 'records' && nav.depth === 1 && nav.screen === 'base' && nav.items.length === 0, 'H6 pile : dernier pop → base, pile vide');
  ok(nav.pop() === null, 'H6 pile : pop sur pile vide → null défensif');
  nav.push('a'); nav.push('b'); nav.clear();
  ok(nav.depth === 1 && nav.items.length === 0 && nav.screen === 'base', 'H6 pile : clear → vidage complet vers base');

  // -- B→Échap en contexte menu (mapGamepad + pollGamepad) --
  const pad = (btnVals = {}) => {
    const buttons = [];
    for (let i = 0; i < 17; i++) { const v = btnVals[i] || 0; buttons.push({ pressed: v > 0.5, value: v }); }
    return { connected: true, buttons, axes: [0, 0] };
  };
  let m = mapGamepad(pad({ 1: 1 }), 'menu');
  ok(m.held.has('Escape') && !m.held.has('KeyV'), 'H6 manette : contexte menu → B = Escape (retour générique)');
  m = mapGamepad(pad({ 1: 1 }), 'race');
  ok(m.held.has('KeyV') && !m.held.has('Escape'), 'H6 manette : contexte course → B = KeyV (clignotant, inchangé)');
  m = mapGamepad(pad({ 0: 1, 1: 1 }), 'menu');
  ok(m.held.has('Enter') && m.held.has('Escape'), 'H6 manette : menu → A valide ET B retour (simultanés)');
  const inp = new Input();
  inp.pollGamepad(() => [pad({ 1: 1 })], 'menu');
  ok(inp.wasPressed('Escape') && !inp.wasPressed('KeyV'), 'H6 pollGamepad : contexte menu → front sur Escape');
  inp.endFrame();
  inp.pollGamepad(() => [pad({ 1: 1 })]); // défaut = 'race' (compat avec l'appel existant)
  ok(inp.wasPressed('KeyV') && !inp.wasPressed('Escape'), 'H6 pollGamepad : défaut course → front sur KeyV');

  // -- Garage : retour picker → roue posée, famille conservée, pas de nouveau tirage --
  const g = new Garage();
  g.nameDone = true;
  g.wheelDone = false;
  g.spinStarted = true;
  g.spin.spin(2, { rng: () => 0.5 }); // cible la famille 2, jitter nul
  const enter = { wasPressed: (c) => c === 'Enter', isDown: () => false, drainChars: () => '' };
  const esc = { wasPressed: (c) => c === 'Escape', isDown: () => false, drainChars: () => '' };
  g.update(enter, 0); // Entrée pendant le spin → fast-forward → atterrissage
  ok(g.spinDone && g.drawnFamily === 2, 'H6 garage : spin accéléré → famille 2 tirée (drawnFamily=2)');
  g.update(enter, 1); // ENTRÉE sur la roue posée → picker
  ok(g.wheelDone && g.list.every((v) => FAMILIES[2].vehicles.some((x) => x.id === v.id)), 'H6 garage : picker limité à la famille tirée');
  ok(g.update(esc, 2) === 'back', 'H6 garage : Échap sans filtre sur le picker → back');
  g.backToWheel();
  ok(!g.wheelDone && g.spinStarted && g.spinDone && g.drawnFamily === 2,
    'H6 garage : backToWheel → roue posée, famille conservée, pas de re-spin');
  g.update(enter, 3); // un ENTRÉE relance le picker sur la même liste
  ok(g.wheelDone && g.drawnFamily === 2 && g.list.length === FAMILIES[2].vehicles.length, 'H6 garage : re-entrée picker → même famille, même liste');
  // Échap avec filtre actif : efface le filtre d'abord, pas de retour.
  g.query = 'ae'; g.rebuild();
  ok(g.update(esc, 4) === null && g.query === '', 'H6 garage : Échap avec filtre → filtre effacé, reste au picker');
  // En mp pendant une course, le garage reste affiché à côté : Échap ne ferme rien.
  g.mode = 'mp'; g.raceInProgress = true;
  ok(g.update(esc, 5) === null, 'H6 garage : mp course en cours → Échap sans effet (le garage reste affiché)');
  g.raceInProgress = false;
  ok(g.update(esc, 6) === 'back', 'H6 garage : mp sans course → Échap → back (retour roue)');
}

// ---------------------------------------------------------------------------
// H3/H4 (PLAN_HUB) — options 100 % graphiques : sections AUDIO/VISUEL/JEU,
// zones pures partagées rendu/hit-test (settingsZones), clics (onglets, −/+, 
// piste, échantillon, reset, retour) et curseur par section.
// ---------------------------------------------------------------------------
{
  // -- Structure des sections (H4) --
  ok(SETTINGS_SECTIONS.length === 3
    && SETTINGS_SECTIONS.map((s) => s.id).join(',') === 'audio,visuel,jeu'
    && SETTINGS_SECTIONS.map((s) => s.label).join(',') === 'AUDIO,VISUEL,JEU',
  'H4 sections : 3 onglets audio/visuel/jeu dans lordre');
  const allItems = SETTINGS_SECTIONS.flatMap((s) => s.items);
  ok(allItems.length === SETTINGS_ITEMS.length
    && new Set(allItems).size === allItems.length
    && SETTINGS_ITEMS.every((it) => allItems.includes(it.key)),
  'H4 sections : les 5 items sont répartis une fois, sans doublon ni oubli');
  ok(sectionOf('titleVolume') && sectionOf('titleVolume').id === 'audio'
    && sectionOf('shakeScale').id === 'visuel' && sectionOf('reset').id === 'jeu',
  'H4 sectionOf : chaque clé est findable dans sa section');
  ok(sectionOf('inconnu') === null, 'H4 sectionOf : clé inconnue → null');

  // -- Géométrie des zones (pure, partagée rendu/hit-test) --
  const W = 1280, H = 720;
  const zA = settingsZones(W, H, 0);
  ok(zA.panel.w === Math.min(W * 0.92, 560), 'H3 zones : panneau large min(92% w, 560)');
  ok(zA.tabs.length === 3 && zA.tabs.every((t, i) => t.section === i), 'H3 zones : 3 onglets indexés');
  ok(zA.rows.length === 2 && zA.rows.map((r) => r.key).join(',') === 'titleVolume,engineVolume',
    'H3 zones : AUDIO → 2 lignes volume');
  ok(zA.reset === null && !zA.hasReset && zA.back, 'H3 zones : AUDIO → pas de reset, retour présent');
  const zJ = settingsZones(W, H, 2);
  ok(zJ.rows.length === 1 && zJ.rows[0].key === 'reset' && zJ.hasReset && zJ.reset,
    'H3 zones : JEU → ligne reset + gros bouton reset');
  // Ordre dune ligne : label au-dessus, puis − piste + valeur de gauche à droite.
  const r0 = zA.rows[0];
  ok(r0.labelRect.y + r0.labelRect.h === r0.minus.y, 'H3 zones : label au-dessus de la ligne de contrôle');
  ok(r0.minus.x < r0.track.x && r0.track.x + r0.track.w < r0.plus.x && r0.plus.x + r0.plus.w <= r0.value.x,
    'H3 zones : ordre − piste + valeur de gauche à droite');
  ok(r0.minus.y + r0.minus.h <= zJ.back.y && zJ.back.y + zJ.back.h <= zJ.panel.y + zJ.panel.h,
    'H3 zones : lignes puis retour, tout dans le panneau');

  // -- Curseur par section + bornage (H4) --
  const store = new SettingsStore(null);
  const menu = new SettingsMenu(store);
  ok(menu.section === 0 && menu.cursor === 0 && menu.sectionId === 'audio', 'H4 menu : neuf → AUDIO, curseur 0');
  menu.move(1); ok(menu.cursor === 1, 'H4 menu : ↓ → curseur 1');
  menu.move(1); ok(menu.cursor === 1, 'H4 menu : ↓ borné en bas (pasDenveloppe, H4)');
  menu.move(-1); menu.move(-1); ok(menu.cursor === 0, 'H4 menu : ↑↑ borné en haut');
  menu.cursor = 1; // simulate user having moved
  menu.setSection(1); ok(menu.section === 1 && menu.cursor === 0, 'H4 menu : VISUEL → curseur propre à 0');
  menu.setSection(0); ok(menu.cursor === 1, 'H4 menu : retour AUDIO → curseur 1 restauré (par section)');
  menu.setSection(2); menu.nextSection(1); ok(menu.section === 0, 'H4 menu : onglets cycliques JEU→AUDIO');
  menu.nextSection(-1); ok(menu.section === 2, 'H4 menu : onglets cycliques AUDIO→JEU');
  menu.reset(); ok(menu.section === 0 && menu.cursor === 0, 'H4 menu : reset() → AUDIO curseur 0');

  // -- Lignes formatées --
  menu.setSection(0);
  ok(menu.rows()[0].label === 'Volume musique' && menu.rows()[0].value === '100%',
    'H3 rows : AUDIO → label + valeur 100% par défaut');
  menu.setSection(2);
  ok(menu.rows()[0].value === '', 'H3 rows : JEU → action sans valeur %');

  // -- Clics : hit-test exact (H3) --
  menu.setSection(0);
  const cx = (r) => r.x + r.w / 2, cy = (r) => r.y + r.h / 2;
  // Onglets
  const tabAct = menu.handleClick(cx(zA.tabs[2]), cy(zA.tabs[2]), W, H);
  ok(tabAct.type === 'section' && tabAct.index === 2, 'H3 clic : onglet JEU → {type:section, index:2}');
  // − / + sur la ligne volume
  const minusAct = menu.handleClick(cx(r0.minus), cy(r0.minus), W, H);
  ok(minusAct.type === 'adjust' && minusAct.key === 'titleVolume' && minusAct.dir === -1,
    'H3 clic : [−] → adjust titleVolume −1');
  store.adjust(minusAct.key, minusAct.dir);
  ok(store.get('titleVolume') === 100 - SETTINGS_STEP, 'H3 clic : apply adjust → 90');
  const plusAct = menu.handleClick(cx(r0.plus), cy(r0.plus), W, H);
  ok(plusAct.dir === 1, 'H3 clic : [+] → adjust +1');
  // Piste : ratio → valeur directe
  const midTrack = menu.handleClick(r0.track.x + r0.track.w * 0.3, cy(r0.track), W, H);
  ok(midTrack.type === 'set' && midTrack.key === 'titleVolume' && midTrack.value === 30,
    'H3 clic : piste à 30% → set 30');
  store.set(midTrack.key, midTrack.value);
  ok(store.get('titleVolume') === 30, 'H3 clic : apply set → 30');
  // Échantillon : label ou valeur dune ligne volume
  const labAct = menu.handleClick(cx(r0.labelRect), cy(r0.labelRect), W, H);
  ok(labAct.type === 'sample' && labAct.key === 'titleVolume', 'H3 clic : label volume → sample titleVolume');
  const r1 = zA.rows[1];
  const vAct = menu.handleClick(cx(r1.value), cy(r1.value), W, H);
  ok(vAct.type === 'sample' && vAct.key === 'engineVolume', 'H3 clic : valeur moteur → sample engineVolume');
  // Pas déchantillon sur une ligne non-volume (VISUEL)
  menu.setSection(1);
  const zV = settingsZones(W, H, 1);
  ok(menu.handleClick(cx(zV.rows[0].value), cy(zV.rows[0].value), W, H) === null,
    'H3 clic : valeur shake (non-volume) → null');
  // JEU : gros bouton reset, pas de zone fantôme sur la ligne action
  menu.setSection(2);
  const zJ2 = settingsZones(W, H, 2);
  const resetAct = menu.handleClick(cx(zJ2.reset), cy(zJ2.reset), W, H);
  ok(resetAct.type === 'reset', 'H3 clic : bouton RÉINITIALISER → reset');
  store.set('titleVolume', 30); store.resetValues();
  ok(store.get('titleVolume') === 100, 'H3 clic : resetValues → défauts 100');
  ok(menu.handleClick(cx(zJ2.rows[0].labelRect), cy(zJ2.rows[0].labelRect), W, H) === null,
    'H3 clic : ligne action (JEU) → pas de zone fantôme');
  // Retour + hors panneau
  ok(menu.handleClick(cx(zJ.back), cy(zJ.back), W, H).type === 'back', 'H3 clic : RETOUR → back');
  ok(menu.handleClick(5, 5, W, H) === null, 'H3 clic : hors panneau → null');
  // Les zones suivent la section courante du menu
  menu.setSection(2);
  ok(menu.handleClick(cx(zA.rows[0].minus), cy(zA.rows[0].minus), W, H) === null,
    'H3 clic : en JEU, ancienne zone AUDIO → null (zones recalculées par section)');
}

// ---------------------------------------------------------------------------
// H9 (PLAN_HUB) — écran RECORDS : helpers purs de src/records.js (recordsRows
// tri/meilleur temps dabord, libellé circuit dérivé de la clé, short voiture par
// résolveur injecté, 👻 fantôme, purge corruptions, lecture seule) +
// circuitKeyLabel. Le câblage main.js (pile, clic, rendu) suit la convention
// H6 — vérification navigateur au test conjoint de fin de chantier.
// ---------------------------------------------------------------------------
{
  const fake = { get: (k) => (k === 'classic' ? { samples: [{ x: 0 }] } : null) };

  // -- Store vide → [] (critère « aucun record ») --
  ok(recordsRows(new RecordsStore(null)).length === 0, 'H9 rows : store vide → aucune ligne');
  ok(recordsRows(null).length === 0 && recordsRows({}).length === 0, 'H9 rows : store null/vide → [] défensif');

  // -- circuitKeyLabel : classique, clé reconstruite, clés corrompues → brute --
  ok(circuitKeyLabel('classic') === 'Circuit classique', 'H9 libellé : classic → Circuit classique');
  const cfg7 = { seed: 7, length: 9000, biomes: ['canyon', 'forest'], density: 1, difficulty: 1 };
  ok(circuitKeyLabel(circuitKey(cfg7)) === circuitLabel(cfg7), 'H9 libellé : clé config → même libellé que circuitLabel(config)');
  ok(circuitKeyLabel('abc:9000:canyon:1:1') === 'abc:9000:canyon:1:1', 'H9 libellé : seed corrompu → clé brute (jamais crash)');
  ok(circuitKeyLabel('1:2:3') === '1:2:3' && circuitKeyLabel('') === '' && circuitKeyLabel(null) === '', 'H9 libellé : forme inattendue/vide → brute ou vide');

  // -- Tri, rangs, voitures, fantômes --
  const store = new RecordsStore(null);
  store.recordForVehicle('classic', 'ae86', 'Alice', 50);
  store.recordForVehicle('classic', 'ae86', 'Bob', 30);
  store.record('classic', 'Cara', 40);
  const rows = recordsRows(store, fake, (id) => id.toUpperCase());
  ok(rows.length === 3, 'H9 rows : 3 entrées → 3 lignes');
  ok(rows.map((r) => r.time).join(',') === '30,40,50', 'H9 rows : triées du meilleur temps au pire');
  ok(rows.map((r) => r.rank).join(',') === '1,2,3', 'H9 rows : rangs 1..n après tri');
  ok(rows[0].vehicleId === 'ae86' && rows[0].vehicle === 'AE86', 'H9 rows : short voiture via résolveur injecté');
  ok(rows[1].vehicleId === null && rows[1].vehicle === null, 'H9 rows : ligne circuit seul → pas de voiture');
  ok(rows[0].name === 'Bob' && rows[0].date === new Date().toISOString().slice(0, 10), 'H9 rows : nom + date du jour (recordForVehicle pose la date)');
  ok(rows.every((r) => r.circuit === 'Circuit classique'), 'H9 rows : circuit libellé sur chaque ligne');
  ok(rows.every((r) => r.ghost === true), 'H9 rows : 👻 quand un fantôme existe pour le circuit');
  ok(recordsRows(store, null).every((r) => r.ghost === false), 'H9 rows : sans ghosts → 👻 faux partout');
  ok(recordsRows(store, { get: () => null }).every((r) => r.ghost === false), 'H9 rows : ghosts sans marqueur → 👻 faux');
  ok(recordsRows(store)[0].vehicle === 'ae86', 'H9 rows : sans résolveur → short = id brut');

  // -- Lecture seule : le store nest pas muté --
  const snap = JSON.stringify(store.data);
  recordsRows(store, fake);
  ok(JSON.stringify(store.data) === snap, 'H9 rows : lecture seule — le store nest pas muté');

  // -- Clé config (non classic) : libellé parsé + voiture --
  const store2 = new RecordsStore(null);
  store2.recordForVehicle(circuitKey(cfg7), 'rx7', 'Zed', 55.5);
  const r2 = recordsRows(store2, null, (id) => id.toUpperCase());
  ok(r2.length === 1 && r2[0].circuit === circuitLabel(cfg7), 'H9 rows : clé config → libellé circuit parsé');
  ok(r2[0].vehicleId === 'rx7' && r2[0].vehicle === 'RX7' && r2[0].ghost === false, 'H9 rows : clé voiture → id + short, 👻 faux (circuit sans fantôme)');

  // -- Store corrompu : jamais crasher, seules les bonnes lignes survivent --
  const bad = new RecordsStore(null);
  bad.data = {
    'classic': { byName: {
      ok1: { name: 'Ok', time: 42.5, date: '2026-12-04' },
      nan: { name: 'Nan', time: 'pas un nombre', date: '2026-12-05' },
      null1: null,
    } },
    'casse': null,
    'vide': {},
  };
  const brows = recordsRows(bad, fake);
  ok(brows.length === 1 && brows[0].name === 'Ok', 'H9 corrompu : temps NaN, entrée nulle, section vide → ignorées');
  ok(brows[0].time === 42.5, 'H9 corrompu : temps numérique conservé tel quel (fmtTime reste au rendu)');
  bad.data['classic'].byName.str = { name: 'Str', time: '47.25', date: null };
  bad.data['classic'].byName.noname = { time: 41 };
  const brows2 = recordsRows(bad, fake);
  ok(brows2.length === 3, 'H9 corrompu : temps en chaîne numérique parsé (Number) → ligne conservée');
  const srow = brows2.find((r) => r.name === 'Str');
  ok(srow && srow.time === 47.25 && srow.date === '—', 'H9 corrompu : chaîne parsée + date manquante → « — »');
  const nrow = brows2.find((r) => r.time === 41);
  ok(nrow && nrow.name === 'Pilot', 'H9 corrompu : nom manquant → « Pilot »');
}

// ---------------------------------------------------------------------------
// H10 (PLAN_HUB) — écran AIDE / CONTRÔLES : src/help.js pur (données + layout).
// Critère : chaque contrôle du jeu y figure (4 colonnes non vides), groupes
// CONDUITE/COURSE/MENU, layout 4 colonnes en large / repli en étroit, scroll borné.
{
  const titles = HELP_GROUPS.map((g) => g.title);
  ok(titles.join(',') === 'CONDUITE,COURSE,MENU', 'H10 groupes : CONDUITE, COURSE, MENU (dans lordre)');

  // Chaque contrôle : 4 colonnes non vides ('—' compte non vide — pas.device absent).
  const all = HELP_GROUPS.flatMap((g) => g.lines);
  ok(all.every((l) => ['action', 'kb', 'touch', 'pad'].every((k) => typeof l[k] === 'string' && l[k].length > 0)), 'H10 colonnes : 4 colonnes non vides sur chaque ligne');

  const byAction = (a) => all.find((l) => l.action === a);
  ok(byAction('Accélérer')?.kb === 'W / ↑' && byAction('Accélérer')?.touch === 'GAS' && byAction('Accélérer')?.pad === 'RT', 'H10 conduite : accélérer W/↑ · GAS · RT');
  ok(byAction('Freiner / reculer')?.kb === 'S / ↓', 'H10 conduite : freiner S/↓');
  ok(byAction('Tourner')?.touch === '◀ ▶' && byAction('Tourner')?.pad === 'stick G', 'H10 conduite : tourner ◀▶ · stick G');
  ok(byAction('Turbo (rival devant)')?.kb === 'Espace' && byAction('Turbo (rival devant)')?.pad === 'RB', 'H10 conduite : turbo Espace · RB');
  ok(byAction('NOS (2 charges)')?.kb === 'F' && byAction('NOS (2 charges)')?.touch === 'NOS', 'H10 conduite : NOS F · NOS');
  ok(byAction('Appel de phares')?.kb === 'C' && byAction('Appel de phares')?.pad === 'Y', 'H10 conduite : appel de phares C · Y');
  ok(byAction('Clignotant gauche')?.kb === 'X' && byAction('Clignotant droit')?.kb === 'V', 'H10 conduite : clignotants X / V');
  ok(byAction('Respawn manuel (+3 s)')?.kb === 'R', 'H10 course : respawn manuel R');
  ok(byAction('Retour garage')?.touch === 'GARAGE', 'H10 course : retour garage pilule GARAGE');
  ok(byAction('Rejouer (revanche)')?.kb === 'R' && byAction('Rejouer (revanche)')?.touch === "'Revanche'", 'H10 course : rejouer R · Revanche');
  ok(byAction('Lobby suivant')?.pad === 'A', 'H10 course : lobby suivant · A');
  ok(byAction('Piste aléatoire (solo)')?.kb === 'N' && byAction('Piste classique (solo)')?.kb === 'T', 'H10 course : pistes solo N / T');
  ok(byAction('Options')?.kb === 'O' && byAction('Records')?.kb === 'L' && byAction('Aide')?.kb === 'H', 'H10 menus : options O · records L · aide H');
  ok(byAction('Pause / reprendre')?.kb === 'Échap / P', 'H10 menus : pause Échap / P');
  ok(byAction('Retour (overlays)')?.kb === 'Échap' && byAction('Retour (overlays)')?.touch === 'RETOUR' && byAction('Retour (overlays)')?.pad === 'B', 'H10 menus : retour Échap · RETOUR · B');
  ok(byAction('Naviguer')?.touch === 'tape · glisse', 'H10 menus : naviguer tape · glisse');
  ok(byAction('Filtrer (saisie)')?.kb === 'lettres / chiffres', 'H10 menus : filtrer lettres/chiffres');
  ok(byAction('Région')?.kb === '[ / ]' && byAction('Région')?.touch === 'carte', 'H10 menus : région [ ] · carte');
  ok(byAction('Voiture au sort')?.kb === 'R' && byAction('Voiture au sort')?.touch === 'roulette', 'H10 menus : voiture au sort R · roulette');
  ok(byAction('Valider / lancer')?.kb === 'Entrée' && byAction('Valider / lancer')?.pad === 'A', 'H10 menus : valider Entrée · A');
  ok(byAction('Titre : commencer')?.touch === 'tape', 'H10 menus : titre tape pour commencer');

  // Aplati pur : en-têtes entrelacés, lignes intactes.
  const flat = helpFlatRows();
  const total = HELP_GROUPS.reduce((n, g) => n + g.lines.length + 1, 0);
  ok(flat.length === total && total === all.length + HELP_GROUPS.length, 'H10 aplati : lignes = Σ(lignes) + en-têtes');
  ok(flat[0].title === 'CONDUITE' && !!flat[1].action, 'H10 aplati : première ligne = en-tête, puis contrôles');
  ok(flat[9].title === 'COURSE' && flat[16].title === 'MENU', 'H10 aplati : en-têtes après chaque bloc (8+1, 6+1)');

  // Scroll borné : total 28 lignes, vue 10 → 18 ; vue ≥ total → 0.
  ok(helpMaxScroll(HELP_GROUPS, { view: 10 }) === total - 10, 'H10 scroll : vue 10 → total - 10');
  ok(helpMaxScroll(HELP_GROUPS, { view: 99 }) === 0, 'H10 scroll : vue ≥ total → 0');

  // Layout large (desktop) : 4 colonnes positives, RETOUR dans le panneau, liste sans chevauchement.
  const zw = helpLayout(1200, 800);
  ok(zw.narrow === false && zw.cols && zw.cols.action.w > 0 && zw.cols.kb.w > 0 && zw.cols.touch.w > 0 && zw.cols.pad.w > 0, 'H10 layout large : 4 colonnes non vides');
  ok(zw.cols.action.x >= zw.panel.x && zw.cols.pad.x + zw.cols.pad.w <= zw.panel.x + zw.panel.w, 'H10 layout large : colonnes dans le panneau');
  ok(zw.back.y >= zw.rowsBottom && zw.back.x >= zw.panel.x && zw.back.y + zw.back.h <= zw.panel.y + zw.panel.h, 'H10 layout large : RETOUR sous les lignes, dans le panneau');
  ok(zw.view >= 1 && zw.rowH > 0, 'H10 layout large : lignes visibles ≥ 1');

  // Layout étroit (phone) : colonnes repliées, tout reste dans le panneau.
  const zn = helpLayout(390, 780);
  ok(zn.narrow === true && zn.cols === null, 'H10 layout étroit : colonnes repliées (cols null)');
  ok(zn.back.x >= zn.panel.x && zn.back.x + zn.back.w <= zn.panel.x + zn.panel.w && zn.back.y + zn.back.h <= zn.panel.y + zn.panel.h, 'H10 layout étroit : RETOUR dans le panneau');
  ok(zn.list.h > 0 && zn.view >= 1, 'H10 layout étroit : liste de hauteur positive');
}

// ---------------------------------------------------------------------------
// H1 (PLAN_HUB) — vrai menu principal (hub) : src/hub.js pur (items, curseur en
// boucle, zones partagées dessin↔hit-test, règle du premier geste). Critère : la
// première interaction est consumée par le thème (pas d'activation directe), les
// suivantes naviguent ; activate → ids exacts ; zéro clavier requis.
{
  // Items : 5 entrées, ids et libellés exacts (contrat d'activation de main.js).
  ok(HUB_ITEMS.map((i) => i.id).join(',') === 'solo,mp,options,records,help', 'H1 ids : solo, mp, options, records, help (dans lordre)');
  ok(HUB_ITEMS.map((i) => i.label).join(',') === 'JOUER SOLO,MULTIJOUER,OPTIONS,RECORDS,AIDE', 'H1 libellés : JOUER SOLO · MULTIJOUER · OPTIONS · RECORDS · AIDE');

  // hubItems(mode) : curseur initial — SOLO par défaut, MULTIJOUER si mode mp ;
  // les items sont des COPIES (muter la liste du hub ne touche pas HUB_ITEMS).
  ok(hubItems('solo').cursor === 0 && hubItems('mp').cursor === 1, 'H1 hubItems : curseur initial solo → 0, mp → 1');
  const hi = hubItems();
  hi.items[0].label = 'PIRATE';
  ok(HUB_ITEMS[0].label === 'JOUER SOLO', 'H1 hubItems : copie défensive (HUB_ITEMS intact)');

  // HubMenu : move en BOUCLE (enveloppe), setCursor borné par modulo, activate → id.
  const m = new HubMenu();
  ok(m.cursor === 0 && m.current.id === 'solo', 'H1 menu : curseur initial 0, courant solo');
  ok(m.move(-1) === 4 && m.current.id === 'help', 'H1 menu : move(-1) depuis le haut → dernier (boucle)');
  ok(m.move(1) === 0 && m.current.id === 'solo', 'H1 menu : move(1) depuis le bas → retour au premier (boucle)');
  m.move(1); m.move(1); m.move(1); // move() retourne le curseur (pas this) — pas de chaînage
  ok(m.cursor === 3, 'H1 menu : trois move(1) → index 3');
  ok(m.setCursor(7) === 2 && m.current.id === 'options', 'H1 menu : setCursor borné par modulo (7 → 2)');
  ok(m.setCursor(-1) === 4, 'H1 menu : setCursor(-1) → dernier (boucle)');
  m.setCursor(2);
  ok(m.activate() === 'options', 'H1 menu : activate → id exact sous le curseur');
  ok(new HubMenu([]).activate() === null, 'H1 menu : activate sur liste vide → null');

  // activate → ids exacts sur chaque index.
  const ids = [];
  for (let i = 0; i < HUB_ITEMS.length; i++) ids.push(new HubMenu(undefined, i).activate());
  ok(ids.join(',') === 'solo,mp,options,records,help', 'H1 activate : chaque curseur donne son id exact');

  // Zones : 5 lignes dans lordre, hit-test dedans/dehors (même géométrie que le
  // rendu — un seul calcul hubZones, dessin et clic ne peuvent pas diverger).
  const z = hubZones(1280, 720);
  ok(z.rows.length === 5 && z.rows.every((r, i) => r.id === HUB_ITEMS[i].id && r.label === HUB_ITEMS[i].label), 'H1 zones : 5 lignes, ids et libellés alignés sur les items');
  const hit = (zz, x, y) => zz.rows.findIndex((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
  ok(z.rows.every((r, i) => hit(z, r.x + r.w / 2, r.y + r.h / 2) === i), 'H1 zones : clic au centre dune ligne → cette ligne');
  ok(hit(z, 4, 4) === -1 && hit(z, 1276, 716) === -1, 'H1 zones : hors des lignes (coins) → -1');
  ok(z.rows[0].y > 720 * 0.4 && z.rows[4].y + z.rows[4].h <= 720, 'H1 zones : liste sous le titre, dans le bas de lécran');

  // Responsive : desktop, paysage téléphone, portrait, très petit — lignes
  // positives, ordonnées, non chevauchées, dans le canvas.
  for (const [tw, th] of [[1920, 1080], [844, 390], [390, 844], [568, 320]]) {
    const zz = hubZones(tw, th);
    const inside = zz.rows.every((r) => r.h >= 14 && r.x >= 0 && r.x + r.w <= tw && r.y >= 0 && r.y + r.h <= th);
    const sorted = zz.rows.every((r, i) => i === 0 || r.y >= zz.rows[i - 1].y + zz.rows[i - 1].h);
    ok(inside && sorted, `H1 zones ${tw}×${th} : lignes positives, ordonnées, dans le canvas`);
  }

  // Premier geste (critère H1) : thème jouable → le geste est CONSUMÉ (pas
  // d'activation directe) ; thème impossible ou déjà prêt → il navigue.
  ok(hubGesture({ canUnlock: true, ready: false }).consume === true, 'H1 geste : première interaction (thème jouable) → consumée');
  ok(hubGesture({ canUnlock: false, ready: false }).consume === false, 'H1 geste : thème impossible → navigue tout de suite');
  ok(hubGesture({ canUnlock: true, ready: true }).consume === false, 'H1 geste : thème déjà prêt → navigue');
}

// ---------------------------------------------------------------------------
// Régression « page de connexion figée » : les raccourcis globaux O/L/H
// (main.js) ne doivent pas voler les caractères des champs texte — l'écran
// nom et le picker (recherche) consomment chaque frappe.
console.log('\n-- textActive : saisie texte vs raccourcis globaux O/L/H --');
{
  const g = new Garage();
  ok(g.textActive === true, 'garage : écran nom actif → textActive true (raccourcis inhibés)');
  g.confirmName('michael');
  ok(g.textActive === false, 'garage : nom confirmé, roue pas encore posée → textActive false');
  g.wheelDone = true;
  ok(g.textActive === true, 'garage : picker (champ recherche) → textActive true');

  // L'écran nom avale o/l/h comme n'importe quel caractère : le draft les
  // contient au lieu qu'un overlay s'ouvre en plein milieu de la saisie.
  const g2 = new Garage();
  const inp = { drainChars: () => 'olh', wasPressed: () => false };
  g2.updateNameScreen(inp);
  ok(g2.draftName === 'olh', 'garage : o/l/h tapés restent dans le nom (pas de vol par raccourci)');
  ok(g2.textActive === true, 'garage : après frappe, écran nom toujours actif → raccourcis inhibés');
}

console.log(fails === 0 ? '\nTOUT PASSE ✓' : `\n${fails} ÉCHEC(S) ✗`);
process.exit(fails === 0 ? 0 : 1);
