# 🏁 POWER DRIFT

**A top-down 2D drift racer — vanilla JavaScript, zero dependencies, up to 15 players online.**

[![MIT License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![No dependencies](https://img.shields.io/badge/dependencies-zero-brightgreen)](package.json)
[![Node](https://img.shields.io/badge/node-%E2%89%A5%2018-339933)](server.js)
[![JavaScript](https://img.shields.io/badge/JS-vanilla%20ES%20modules-f7df1e?logo=javascript&logoColor=000)](src/)

![Power Drift — drift, nitro, canyon](docs/screens/title.png)

Break traction at speed and hold the slide through a procedurally generated
canyon: an **open** stretch, a dark narrow **tunnel**, and a **bridge** over
water. Every car is drawn from scratch in top-down view, every road is grown
from a seed, and every multiplayer round is one shared race — same countdown,
same circuit, same scoreboard.

## Features

- 🎡 **Fairness draw** — before each race a wheel picks one of five speed
  classes (Éco → Sportives → GT → Supers → Hypercars) and only that family is
  selectable. In multiplayer the whole room spins the *same* class, so nobody
  buys their way to victory with hypercars against eco cars.
- 🚗 **267 vehicles** — photorealistic top-down sprites generated per real car
  (a ComfyUI bake pipeline), each with its own speed / acceleration / grip
  spread: from an AE86 to a McLaren F1, Bugatti Veyron included.
- 💨 **A drift model you can feel** — slip-angle physics: the front stays
  steerable while the rear breaks loose past the grip limit; counter-steer and
  the slide snaps back. Skid marks burn onto the road and smoke rolls off the
  tires, and a long drift *costs momentum* — speed is the currency of mastery.
- 🔥 **NOS & turbo catch-up** — two nitro charges per race (violent boost,
  steering locked: use them on straights), plus a chase turbo that arms only
  while another racer is ahead of you and cuts off once your noses are level.
- 🎲 **Procedural circuits** — every track is a seeded random walk with bounded
  curvature (always drivable, no self-crossings). In multiplayer one designated
  player becomes the round's circuit master: biome, seed + length, decoration
  density and difficulty on a 30-second timer — timeout picks everything at
  random. Everyone else sees the choices live under a synced countdown.
- 👥 **Multiplayer, up to 15 players** — one shared room over WebSocket: lobby,
  synchronized checkered countdown, ~15 position snapshots/second relayed and
  interpolated client-side, rear-end shoves that travel through the server, solid
  cars that never overlap. When everyone finishes, a synced 3-2-1 ends the round
  with a per-round scoreboard and cumulative totals; the next round draws a fresh
  class from the pool (the raced one is eliminated) and a fresh circuit seed.
- 🏆 **Circuit records** — finish times are kept per circuit; be the first on the
  board or stay anonymous forever.
- 📱 **Touch controls** — virtual keys for phones and tablets, same input layer
  as the keyboard.
- 🕹️ **No engine, no framework, no build step** — flat shapes and generated
  sprites drawn on an HTML Canvas, arcade physics, a hand-rolled RFC 6455
  WebSocket server. `npm install` is literally a no-op.
- ✅ **Tested** — regression suite with a virtual driver: 300 generated seeds are
  validated drivable, AI-run tracks must finish crash-free, and multiplayer e2e
  tests cover lobby → countdown → race → scoreboard plus drift, bump, solidity
  and water physics.

## The garage & the fairness draw

Pick your ride before every race. A roulette first draws the round's speed class;
then filter by country or search the catalog, preview stats live, and ready up —
in multiplayer the garage doubles as the lobby with everyone's name and choice on
screen, plus the exact URL to share.

![Fairness draw — one class per round](docs/screens/fairness.png)

![Garage — 267 cars, filter by country or search](docs/screens/garage.png)

![Multiplayer lobby — everyone ready, shared URL at the bottom](docs/screens/lobby.png)

## On the road

Hold a fast corner and the rear steps out: slip angle grows with excess grip
demand, marks and smoke follow, counter-steer catches it. Leave the road and you
bog down in grass or splash into water; touch an obstacle and you respawn at the
start — the race clock never stops for your mistakes.

![Drift — skid marks, smoke, 259 km/h](docs/screens/drift.png)

![Race HUD — speedo, tach, position over rivals](docs/screens/race.png)

## Run it

The game uses ES modules, so it must be served over HTTP (opening `index.html`
via `file://` will not work). There are **no dependencies** — a tiny zero-dep
Node static server is included:

```bash
./launch.sh        # quick start: launches the server and opens the browser
                   # (close the window to stop; ./launch.sh stop as fallback)
npm run dev        # or simply: node server.js
# At startup the server asks which network interface to use for multiplayer:
# pick a line (1 = all, 2 = localhost, or a name/IP) — Enter takes the last choice.
node server.js --host local        # non-interactive: localhost only
node server.js --host eno1         # or an interface name, an IPv4, or "all"
HOST=192.168.1.42 node server.js   # or via the HOST environment variable
# then open http://localhost:8123  (PORT=3000 npm run dev to change port)
```

Alternative with any static server you already have: `npx serve .`
(works in solo mode; multiplayer needs the WebSocket-capable `server.js`).

## Multiplayer (up to 15 players)

The included `server.js` serves the game **and** hosts one shared room on the
same port. To play with friends:

1. Start the server as usual (`./launch.sh` or `node server.js`) — at startup pick the interface to bind (Enter = last choice, or all interfaces).
2. Share your address: `http://localhost:8123` works for you; players on the
   same network use your LAN IP, e.g. `http://192.168.1.42:8123`
   (the server prints it at startup). The garage screen shows the exact URL
   to share.
3. Everyone lands in the garage (lobby) with their name and vehicle choice. Press
   `ENTER` to ready up, then `ENTER` again to start — the server runs one
   shared 5-second checkered countdown for all connected players (the sync
   point), places everyone on a starting grid behind the line, and lights it
   green at the same instant.
4. Positions are relayed as ~15 snapshots/second through the server and
   interpolated client-side; your live position (`POS k/n`) is shown in the HUD.
   When everyone finishes (or quits), a synced 3-2-1 closes the round with the
   scoreboard, then the room returns to the lobby: new class drawn from the pool,
   new circuit seed, fresh grid.

The road width scales with the number of connected players (+9% per extra
player, capped) so 15 cars can line up side by side. If the WebSocket can't be
reached (e.g. you're on a static-only server), the game silently stays in solo
mode and keeps retrying.

## Controls

| Key | Action |
| --- | ------ |
| `W` / `Up` | accelerate |
| `S` / `Down` | brake / reverse — the tail lights come on while held |
| `A`, `D` or `Left`, `Right` | steer |
| `Space` (held, mid-race) | turbo while behind another racer — cuts off when your noses are level |
| `F` | NOS injection — 2 per race, a violent short boost that locks steering (use on straights!) |
| `X` / `V` | left / right turn signal |
| `C` | headlight flash (appel de phare) |
| Rear-end contact | shove the racer you hit along the collision vector (multiplayer) |
| `R` or `Space` | back to the garage (after finishing) |
| `G` | back to the garage (mid-race; in mp you leave the round alone) |
| `N` | new random track (solo only — in mp the track is shared) |
| `T` | classic hand-crafted track (solo only) |

On touch screens a virtual key layer appears automatically. In the **garage**:
arrows/WASD move the selection, typing searches the catalog, clicking the country
map filters by region, `R` picks a random vehicle, and `ENTER` readies up /
starts for everyone (multiplayer) or starts solo.

## Rules

- Reach the checkered **finish line** to win — your time is shown and recorded
  per circuit.
- Touching any obstacle (cone, barrel, rock, barrier) = crash: after a short
  delay you respawn at the start and the timer keeps running.
- Leaving the road (grass or water) heavily slows the car down; it is not an
  instant crash.
- The tunnel is narrow — one side is blocked by a rock, use the other half.
- Drifting costs speed: every meter of slide scrubs momentum off your exit speed.
  Clean laps are fast laps; stylish ones are just stylish.
- Rear-ending another car shoves it along the collision vector (the shove fades
  in ~0.35 s) and slows the pusher slightly; side and head-on touches do nothing.
  Solo races have no shoving — there is nobody to push.
- Cars are solid: you cannot overlap, pass through or drive over another car.

## Tests

```bash
npm test   # track stress (300 seeds) + virtual driver (40 tracks) + multiplayer e2e + turbo, bump, solidity & water checks + interface selection (unit + smoke)
```

## Project structure

```
index.html      Canvas + page shell, loads src/main.js as an ES module
server.js       Zero-dependency Node server: static files + the multiplayer room.
                At startup asks which interface to bind (--host / HOST / --iface
                for non-interactive launches); prints the URL to share.
package.json    Only scripts — no dependencies
manifest.webmanifest, assets/icon-*   PWA icons/manifest
docs/screens/   Screenshots used in this README (tools/shoot_readme.mjs)
src/
  main.js       Entry point: canvas setup, requestAnimationFrame loop, wires
                world + car + camera + input + gameState together
  world.js      Track/world from a centerline: sections (OPEN -> TUNNEL ->
                BRIDGE -> FINISH), widths/colors, water, scenery, obstacles
  trackgen.js   Seeded PRNG (mulberry32) + constrained random walk producing
                the centerline waypoints for a seed
  circuitgen.js Circuit-level generation: biome, length, decoration density
  circuitmenu.js The round's circuit-config screen (master player, 30 s timer)
  car.js        Arcade car physics with slip-angle drift: accel, braking, drag,
                speed-scaled steering, off-road slowdown; draws the car sprite
  carSprites.js Generated top-down body sprites for the 267-car catalog
  vehicles.js   Vehicle catalog: per-vehicle physics stats + draw metadata
  vehicleData.js Raw data-sheet stats behind the catalog
  families.js   The five speed classes used by the fairness draw
  input.js      Keyboard state (held + edge-triggered) and touch virtual keys,
                mapped to {throttle, steer} drive commands
  touch.js      Virtual on-screen controls for touch devices
  camera.js     Viewport logic: smooth follow with look-ahead; world->screen
  collision.js  Car vs obstacles, off-track check, water contact
  gameState.js  States (countdown / playing / crashed / finished), timer, win
                condition, crash respawn flow, HUD and countdown panel
  garage.js     Pre-race vehicle selection overlay; doubles as the MP lobby
  net.js        Thin WebSocket client for the room; falls back to solo
  remotes.js    Other players' cars: snapshot buffer + interpolation ~120 ms
                behind real time, name tags, staleness handling
  turbo.js      Turbo chase logic: nose-to-nose arc gap on the road
  nos.js        NOS charges and activation rules
  bump.js       Rear-end shoves: nose-vs-tail contact, per-pair cooldown
  solidity.js   Car-vs-car solidity: eject out of overlap, kill approach speed
  driftfx.js    Tire smoke particles + fading skid marks (local player)
  speedometer.js Speedo/tach HUD pod (shared with touch controls)
  textures.js   Procedural road/ground textures
  effects.js    Splash particles and crash FX
  utils.js      Shared math helpers (clamp/lerp, closest point, collisions)
server/
  netif.js      Interface selection: IPv4 listing, host resolution, prompt
  wsserver.js   Minimal RFC 6455 WebSocket server (zero dependencies)
  room.js       The game room: lobby -> countdown -> race -> grace -> ending ->
                scoreboard; relays snapshots and pushes; scales road width
tests/          Regression suite: track stress, virtual driver, multiplayer e2e,
                turbo chase, rear-end bump, car solidity, water physics, netif
tools/          Dev-only pipelines (not needed at runtime): ComfyUI sprite bake
                (bake_car.py), orientation audit/review (check_orientation.py,
                orient_review.py), biome & finish generators, README captures
                (shoot_readme.mjs)
```

### How a frame flows

1. `main.js` computes `dt`, reads input and calls `car.update()` **only** in the
   `playing` state.
2. `collision.js` checks the car against obstacles (crash) or the road surface
   (off-track slowdown).
3. `gameState.update()` advances the timer, detects crossing the finish line
   (win), and after a crash delay respawns the car at the start.
4. `camera.update()` eases toward the car with look-ahead; rendering then draws
   world -> remote cars -> car in camera space, and finally the HUD (or the
   garage overlay) in screen space.

### Multiplayer flow

1. On load the client opens a WebSocket to the same host/port (`?name=...`).
2. The server's `Room` puts everyone in a lobby; each player picks a vehicle
   and readies up. One `start` message flips the room into a 5-second countdown —
   one shared `setTimeout` on the server is the sync point, then a single `go`
   broadcast releases every car at once. The round's circuit master configures
   biome/seed/density/difficulty under a synced 30 s timer before it starts.
3. During the race each client sends ~15 position snapshots/second; the server
   relays them to everyone else and clients interpolate ~120 ms behind real
   time so motion stays smooth.
4. Finishing (or quitting) is broadcast; a grace period lets late racers cross,
   then `checkRoundEnd` closes the round with the synced 3-2-1 and scoreboard,
   resets everyone to the lobby with a fresh class draw and circuit seed.

## Contributing

Issues and pull requests are welcome — see the structure above to find the
right module, and run `npm test` before submitting.

## License

Released under the [MIT License](LICENSE) — free to use, modify and redistribute.