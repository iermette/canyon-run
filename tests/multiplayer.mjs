// End-to-end multiplayer test: boots the real server (static + WebSocket room)
// on an ephemeral port, connects simulated players with Node's built-in
// WebSocket, and verifies the full round flow:
//   lobby -> start -> synced countdown (~5s) -> go -> snapshot relay
//   -> finish xN -> back to lobby (new seed), plus road-width scaling.
import http from 'node:http';
import net from 'node:net';
import wsserverMod from '../server/wsserver.js';
import roomMod from '../server/room.js';

const { WsServer } = wsserverMod;
const { Room, COUNTDOWN_MS, ENDING_MS } = roomMod;

let failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok   ${label}`);
  else { failures++; console.error(`  FAIL ${label}`); }
}

// ---- boot the real server on an ephemeral port -------------------------------
const server = http.createServer((_req, res) => res.end('ok'));
const room = new Room();
// Short liveness timers so the ghost-cleanup check below stays fast.
new WsServer(server, (conn, req) => {
  const query = new URL(req.url, 'http://localhost').searchParams;
  const p = room.join(conn, query.get('name'));
  if (!p) { conn.onmessage = () => {}; conn.close(); return; }
  conn.onmessage = (text) => { try { room.message(p, JSON.parse(text)); } catch {} };
  conn.onclose = () => room.leave(p);
}, { pingIntervalMs: 200, pongTimeoutMs: 400 });
await new Promise((r) => server.listen(0, r));
const port = server.address().port;

// ---- tiny client helper -------------------------------------------------------
class Client {
  constructor(name) {
    this.name = name;
    this.id = null;
    this.msgs = [];
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/?name=${encodeURIComponent(name)}`);
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.t === 'lobby') this.id = m.you;
      this.msgs.push(m);
    };
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  clear() { this.msgs.length = 0; } // drop stale messages before the next phase
  // Wait until a message matching pred() arrives (scanning from the front).
  async next(pred, timeoutMs = 8000) {
    const t0 = Date.now();
    for (;;) {
      const i = this.msgs.findIndex(pred);
      if (i !== -1) return this.msgs.splice(0, i + 1)[i]; // consume up to it
      if (Date.now() - t0 > timeoutMs) throw new Error(`${this.name}: timed out waiting for message`);
      await new Promise((r) => setTimeout(r, 25));
    }
  }
  close() { this.ws.close(); }
}

const A = new Client('Alice');
await A.next((m) => m.t === 'lobby' && m.players.length === 1);
check(true, 'player joins -> lobby with 1 player');
check(room.widthFactor === 1, `room.widthFactor == 1 with 1 player (got ${room.widthFactor})`);

const B = new Client('Bob');
await B.next((m) => m.t === 'lobby' && m.players.length === 2);
const C = new Client('Carol');
await C.next((m) => m.t === 'lobby' && m.players.length === 3);
check(Math.abs(room.widthFactor - (1 + 2 * 0.09)) < 1e-9, `road widens with players: widthFactor == ${room.widthFactor} for 3`);

// ---- shared family draw (point 1) ---------------------------------------------
// One server-authorized draw per room: every player lands on the same family,
// the wheel is just the reveal. The server is the single source of truth.
[A, B, C].forEach((c) => c.clear()); // drop join chatter
A.send({ t: 'draw' });
const famA = await A.next((m) => m.t === 'family');
const famB = await B.next((m) => m.t === 'family');
const famC = await C.next((m) => m.t === 'family');
check(famA.id === famB.id && famB.id === famC.id, `all players receive the same drawn family (${famA.id})`);
check(Number.isInteger(famA.id) && famA.id >= 0 && famA.id <= 4, `drawn family is a valid index (${famA.id})`);
check(room.family === famA.id, `room.family holds the shared draw (${room.family})`);
await B.next((m) => m.t === 'lobby' && m.family === famA.id);
check(true, 'lobby payload carries the shared family');
// Re-requesting is idempotent: the family does not change.
A.clear(); B.clear();
A.send({ t: 'draw' });
const famA2 = await A.next((m) => m.t === 'family');
check(famA2.id === famA.id, `re-requesting keeps the same family (${famA2.id})`);
// A late joiner inherits the already-drawn family via the lobby payload.
const D = new Client('Dave');
const dLobby = await D.next((m) => m.t === 'lobby' && m.players.length === 4);
check(dLobby.family === famA.id, 'late joiner inherits the shared family');
A.clear(); // drop the stale 3-player lobby from the re-draw so we match Dave's leave
D.close();
await A.next((m) => m.t === 'lobby' && m.players.length === 3, 4000); // Dave left

// ---- rename ---------------------------------------------------------------------
A.send({ t: 'name', name: 'Zoe' });
await B.next((m) => m.t === 'lobby' && m.players.find((p) => p.id === A.id)?.name === 'Zoe');
check(true, 'rename broadcast to other players (Alice -> Zoe)');

// ---- start the round -----------------------------------------------------------
[A, B, C].forEach((c) => c.clear()); // drop lobby chatter from the joins
A.send({ t: 'ready', vehicleId: 'mclaren-f1' });
await B.next((m) => m.t === 'lobby' && m.players.find((p) => p.id === A.id)?.vehicleId === 'mclaren-f1');
check(true, 'ready message updates the lobby (Alice -> tank)');
C.send({ t: 'vehicle', vehicleId: 'dodge-viper' }); // changed pick without re-readying
await B.next((m) => m.t === 'lobby' && m.players.find((p) => p.id === C.id)?.vehicleId === 'dodge-viper');
check(true, 'vehicle change without ready updates the lobby (Carol -> bus)');

// ---- confirmation is per-player and honest (idea 4) ----------------------------
// Alice confirmed above (first ready of the round -> confirm window open,
// confirmUntil visible to everyone). Changing the pick must invalidate that
// confirmation: the lobby chip ✓ is driven by the server's per-player `ready`,
// so a stale true would show ✓ for a car the player never confirmed — and the
// everyone-confirmed fast start would count it. Every client path already drops
// localReady on a selection change; the server must broadcast the same truth.
B.clear(); // drop stale lobbies before waiting for the fresh one
A.send({ t: 'vehicle', vehicleId: 'ae86' });
const lobVeh = await B.next((m) => m.t === 'lobby' && m.players.find((p) => p.id === A.id)?.ready === false);
check(lobVeh.players.find((p) => p.id === A.id)?.vehicleId === 'ae86',
  'pick change after ready shows the new car in the lobby');
check(lobVeh.players.find((p) => p.id === A.id)?.ready === false,
  'pick change invalidates the confirmation (chip ✓ drops, server ready=false)');
check(lobVeh.confirmUntil > 0, 'confirm countdown stays visible while the window is open');
// Picking the old car back does NOT re-arm the confirmation — the player must
// press confirm again. Re-confirming works.
B.clear();
A.send({ t: 'vehicle', vehicleId: 'mclaren-f1' });
await B.next((m) => m.t === 'lobby' && m.players.find((p) => p.id === A.id)?.vehicleId === 'mclaren-f1'
  && m.players.find((p) => p.id === A.id)?.ready === false);
check(true, 'picking the old car back does not re-arm ready');
B.clear();
A.send({ t: 'ready' });
await B.next((m) => m.t === 'lobby' && m.players.find((p) => p.id === A.id)?.ready === true);
check(true, 're-confirmation after a pick change re-arms ready');

[A, B, C].forEach((c) => c.clear()); // only round messages from here on

A.send({ t: 'start' });
// 'start' opens the circuit-selection window instead of starting the countdown:
// the server designates a decider who must confirm (or the window times out).
const circ = await Promise.all([A.next((m) => m.t === 'circuit' && !m.done), B.next((m) => m.t === 'circuit' && !m.done), C.next((m) => m.t === 'circuit' && !m.done)]);
const deciderId = circ[0].deciderId;
check(circ.every((m) => m.deciderId === deciderId), `circuit window opened (decider ${deciderId})`);
const decider = deciderId === A.id ? A : deciderId === B.id ? B : C;
decider.send({ t: 'circuit', config: { seed: 1234, length: 9500, density: 0.5, difficulty: 0.5 } });
const cd = await Promise.all([A.next((m) => m.t === 'countdown'), B.next((m) => m.t === 'countdown'), C.next((m) => m.t === 'countdown')]);
check(cd.every((m) => m.seed > 0 && m.slots.length === 3), `countdown broadcast to all with 3 grid slots (seed ${cd[0].seed})`);
check(cd.every((m) => m.players.find((p) => p.id === A.id)?.name === 'Zoe'), 'renamed player keeps the new name in the countdown payload');
check(cd.every((m) => m.players.find((p) => p.id === A.id)?.vehicleId === 'mclaren-f1'
  && m.players.find((p) => p.id === C.id)?.vehicleId === 'dodge-viper'), "countdown payload carries every player's current vehicle");
check(cd.every((m) => Math.abs(m.widthFactor - room.widthFactor) < 1e-9), 'all clients get the same width factor');
const s = cd[0].slots.map((x) => x.s).sort((a, b) => a - b);
check(s.every((v) => v >= 5 && v <= cd[0].startLineS), `grid sits behind the start line (s=${s.join(',')} line=${cd[0].startLineS})`);

// ---- per-circuit records: the in-memory server store --------------------------
// Keyed by the full circuit config, shared across rooms, reset on restart.
// The decider just finalized the round's config (the countdown is out), so the
// query below hits the exact circuit this race will be run on: empty for now.
A.clear();
A.send({ t: 'records', config: room.circuitConfig });
const recEmpty = await A.next((m) => m.t === 'records');
check(Array.isArray(recEmpty.entries) && recEmpty.entries.length === 0, 'records for the round\'s circuit start empty (in-memory store)');
A.clear();

// The countdown must last ~COUNTDOWN_MS before 'go' — that is the sync point.
const tGo = Date.now();
await Promise.all([A.next((m) => m.t === 'go', COUNTDOWN_MS + 4000), B.next((m) => m.t === 'go'), C.next((m) => m.t === 'go')]);
check(Date.now() - tGo >= COUNTDOWN_MS - 150, `countdown lasted ~${COUNTDOWN_MS}ms before go`);

// ---- snapshot relay -------------------------------------------------------------
A.send({ t: 'snap', x: 12.5, y: -3, a: 0.4, s: 90 });
const gotB = await B.next((m) => m.t === 'snap' && m.id === A.id);
check(gotB.x === 12.5 && gotB.s === 90, `snapshot relayed to Bob (x=${gotB.x}, s=${gotB.s})`);
await C.next((m) => m.t === 'snap' && m.id === A.id);
check(true, 'snapshot relayed to Carol too');

// ---- rear-end push relay -----------------------------------------------------------
A.send({ t: 'push', id: B.id, dx: 0.98, dy: 0.17, v: 180 });
const gotPush = await B.next((m) => m.t === 'push');
check(gotPush.dx === 0.98 && gotPush.dy === 0.17 && gotPush.v === 180, `push relayed to the victim only (v=${gotPush.v})`);
await new Promise((r) => setTimeout(r, 150)); // the pusher must not get a push back
check(!A.msgs.some((m) => m.t === 'push') && !C.msgs.some((m) => m.t === 'push'), 'push reaches only the hit player');
A.send({ t: 'push', id: B.id, dx: 1, dy: 0, v: 1e9 });
const gotClamped = await B.next((m) => m.t === 'push');
check(gotClamped.v === 500, `absurd push velocity clamped by the server (v=${gotClamped.v})`);

// ---- finishes -> synchronized round end -> shared scoreboard -------------------
[A, B, C].forEach((c) => c.clear());
A.send({ t: 'finish', time: 42.5 });
const finB = await B.next((m) => m.t === 'finished' && m.id === A.id);
check(finB.time === 42.5 && finB.order === 1 && finB.points === 10, `1st finish broadcast (time=${finB.time}, order=${finB.order}, points=${finB.points})`);
// The first crossing starts the synchronized 15s grace on every screen.
const endingMsg = await A.next((m) => m.t === 'raceEnding');
check(endingMsg.graceUntil > Date.now(), 'first finish starts the grace period (raceEnding)');

// Zoe just crossed the line: the server recorded her lap in the shared store.
A.clear();
A.send({ t: 'records', config: room.circuitConfig });
const recMid = await A.next((m) => m.t === 'records');
check(recMid.entries.length === 1 && recMid.entries[0].name === 'Zoe' && recMid.entries[0].time === 42.5,
  `mid-round record stored server-side (${recMid.entries[0]?.name} @ ${recMid.entries[0]?.time}s)`);
A.clear();

B.send({ t: 'finish', time: 43.1 });
C.send({ t: 'quit' }); // Carol abandons instead of finishing
// Everyone done -> the synchronized 3-2-1 starts immediately (no waiting).
const endMsg = await A.next((m) => m.t === 'ending');
check(endMsg.endsAt > Date.now(), 'all-done triggers the synchronized 3-2-1 (ending)');

// Wait out the 3-2-1: the round ends for everyone at once -> shared scoreboard.
const board = await A.next((m) => m.t === 'scoreboard', ENDING_MS + 4000);
check(board.results.length === 3, `scoreboard lists all 3 racers (${board.results.length})`);
const byId = Object.fromEntries(board.results.map((r) => [r.id, r]));
check(byId[A.id].order === 1 && byId[B.id].order === 2, 'scoreboard sorted by finish order');
check(byId[C.id].dnf === true, 'abandoning racer marked DNF');
check(board.totals[A.id].points >= 10 && board.totals[A.id].wins === 1, 'cumulative totals updated for the winner');
// The scoreboard also carries this circuit's records (both finishers; Carol is DNF).
check((board.records || []).length === 2, `scoreboard carries this circuit's records (${board.records?.length} entries)`);
const newNames = (board.newRecords || []).map((n) => n.name).sort();
check(newNames.includes('Zoe') && newNames.includes('Bob'), `scoreboard stars the round's record setters (${newNames.join(', ')})`);
// B sees the SAME shared scoreboard.
const boardB = await B.next((m) => m.t === 'scoreboard');
check(JSON.stringify(boardB.results) === JSON.stringify(board.results), 'B sees the same shared scoreboard');

// ---- "next": everyone back to the menu, wheel removes a category ---------------
const prevFamily = room.family;
const prevSeed = room.seed;
const roundConfig = room.circuitConfig; // this round's circuit — its records must survive 'next'
A.send({ t: 'next' });
const lobbyA = await B.next((m) => m.t === 'lobby' && m.phase === 'lobby');
check(lobbyA.players.length === 3, 'everyone back in the lobby after "next"');
check(room.seed !== prevSeed, `next round gets a fresh seed (${prevSeed} -> ${room.seed})`);
check(lobbyA.players.every((p) => p.ready === false), 'ready flags reset for the next round');
check(lobbyA.family !== prevFamily, `wheel turned to a new category (${prevFamily} -> ${lobbyA.family})`);
// The client also receives a {t:'family'} message that re-spins the wheel to the new category.
const famNext = await B.next((m) => m.t === 'family');
check(famNext.id === lobbyA.family, `client gets the new family to re-spin the wheel (${famNext.id})`);
// Records live per circuit config: after 'next' (fresh config) the previous
// circuit's records are still there, untouched.
A.clear();
A.send({ t: 'records', config: roundConfig });
const recOld = await A.next((m) => m.t === 'records');
check(recOld.entries.length === 2
  && recOld.entries.some((e) => e.name === 'Zoe' && e.time === 42.5)
  && recOld.entries.some((e) => e.name === 'Bob' && e.time === 43.1),
  'records persist per-circuit after the round (in-memory store, shared)');
A.clear();

// ---- rematch (idea 6): same category, fresh seed ------------------------------------
// Two more full rounds. The first ends on a "rematch" request: the category
// must stick (no drawFamily — it stays in the pool), the seed must change and
// every ready flag must drop. The second ends on "Suivant": the rematched
// category is eliminated exactly like any raced one, so "Suivant" keeps its
// exact behaviour after a rematch.
const famSticky = room.family; // the category the 'next' above drew
async function raceOneRound(circuitSeed) {
  [A, B, C].forEach((c) => c.clear()); // drop the previous round's chatter
  A.send({ t: 'start' });
  const circ = await Promise.all([A.next((m) => m.t === 'circuit' && !m.done), B.next((m) => m.t === 'circuit' && !m.done), C.next((m) => m.t === 'circuit' && !m.done)]);
  const decider = circ[0].deciderId === A.id ? A : circ[0].deciderId === B.id ? B : C;
  decider.send({ t: 'circuit', config: { seed: circuitSeed, length: 9500, density: 0.5, difficulty: 0.5 } });
  await Promise.all([A.next((m) => m.t === 'countdown'), B.next((m) => m.t === 'countdown'), C.next((m) => m.t === 'countdown')]);
  await Promise.all([A.next((m) => m.t === 'go', COUNTDOWN_MS + 4000), B.next((m) => m.t === 'go'), C.next((m) => m.t === 'go')]);
  // First finish starts the grace; everyone done -> the synchronized ending.
  A.send({ t: 'finish', time: 50 });
  await B.next((m) => m.t === 'finished' && m.id === A.id);
  B.send({ t: 'finish', time: 51 });
  C.send({ t: 'quit' });
  await A.next((m) => m.t === 'ending');
  await A.next((m) => m.t === 'scoreboard', ENDING_MS + 4000);
}

await raceOneRound(555);
const seedBefore = room.seed;
A.clear(); B.clear(); C.clear(); // drop the round chatter before the rematch
A.send({ t: 'rematch' });
const lobR = await B.next((m) => m.t === 'lobby' && m.phase === 'lobby');
check(lobR.players.length === 3, 'rematch: everyone is back in the lobby');
check(lobR.family === famSticky, `rematch: the category sticks (${lobR.family} == ${famSticky})`);
check(room.family === famSticky, 'room.family unchanged by a rematch');
check(room.seed !== seedBefore, `rematch: fresh seed rolled (${seedBefore} -> ${room.seed})`);
check(lobR.players.every((p) => p.ready === false), 'rematch: every ready flag dropped');
const famR = await C.next((m) => m.t === 'family');
check(famR.id === famSticky, 'rematch: the family broadcast carries the same category');

// Race the rematched category again, then "Suivant" must still eliminate it.
await raceOneRound(666);
const seedBefore2 = room.seed;
A.clear(); B.clear(); C.clear();
A.send({ t: 'next' });
const lobN = await B.next((m) => m.t === 'lobby' && m.phase === 'lobby');
check(lobN.family !== famSticky, `Suivant after a rematch still eliminates the category (${famSticky} -> ${lobN.family})`);
check(room.seed !== seedBefore2, 'Suivant after a rematch: fresh seed as before');
check(lobN.players.every((p) => p.ready === false), 'Suivant after a rematch: ready flags dropped (unchanged behaviour)');
A.clear();

// ---- ghost cleanup (silent death) ---------------------------------------------------
// A peer that completes the WS handshake and then goes silent (killed browser):
// liveness must drop it so it doesn't linger as a ghost player.
const raw = net.connect(port, '127.0.0.1');
raw.on('error', () => {});
raw.write(
  'GET /?name=Ghost HTTP/1.1\r\n' +
  'Host: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
  'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n'
);
const before = room.players.size;
await new Promise((res) => {
  const iv = setInterval(() => { if (room.players.size === before + 1) { clearInterval(iv); res(); } }, 25);
});
check(true, 'ghost peer joins the room after a raw handshake');
const t0 = Date.now();
while (room.players.size > before && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 25));
check(room.players.size === before, `silent ghost dropped by liveness in ${Date.now() - t0}ms`);
raw.destroy();

// ---- leave mid-lobby --------------------------------------------------------------
B.close();
await A.next((m) => m.t === 'lobby' && m.players.length === 2, 4000);
check(Math.abs(room.widthFactor - (1 + 1 * 0.09)) < 1e-9, `road narrows again after Bob leaves (widthFactor ${room.widthFactor})`);

A.close(); C.close();
server.close();

console.log(failures === 0 ? '\nMULTIPLAYER: all checks passed' : `\nMULTIPLAYER: ${failures} check(s) FAILED`);
process.exit(failures === 0 ? 0 : 1);
