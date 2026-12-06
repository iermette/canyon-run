// Capture the README screenshots with headless Chromium (Playwright).
// Usage: node tools/shoot_readme.mjs [baseURL]   (needs playwright resolvable)
// Writes docs/screens/{title,fairness,garage,lobby,race,drift}.png
//
// State-driven: every wait polls the real game state exposed by window.__canyonRun
// instead of fixed sleeps. The MP flow has server-gated stages (the shared fairness
// draw fires on the first name confirm; the circuit-confirm window picks a RANDOM
// decider), so timers always miss one of them under load. reducedMotion:'reduce'
// makes list rows render at full alpha immediately — the fade-in stagger is
// dt-driven and can lag behind real time in headless.
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const BASE = process.argv[2] || 'http://localhost:8199';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'screens');

// The globally installed playwright may not match its pinned browser build;
// drive the system Chrome instead (zero download).
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-gpu'],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });

async function shot(page, name) {
  await page.screenshot({ path: path.join(OUT, name + '.png') });
  console.log('shot', name);
}

// Poll a predicate against the page's __canyonRun debug hook. Fails loudly with
// the stage name so a stall points straight at the gate that never opened.
const H = 'window.__canyonRun';
function waitState(page, expr, what, timeout = 60000) {
  return page.waitForFunction(expr, null, { timeout, polling: 100 })
    .catch(() => { throw new Error(`timeout waiting for ${what}`); });
}

// intro -> name screen -> type name -> shared fairness wheel -> vehicle picker.
// The MP wheel is a two-Enter state machine: Enter#1 confirms the name (server
// draws the room family, the wheel spins on its own and lands), then Enter#2
// accepts the landed draw (wheelDone). Returns once the picker is up.
async function toPicker(page, name) {
  await page.goto(BASE);
  await waitState(page, `${H} && ${H}.phase === 'intro'`, 'intro');
  await page.keyboard.press('Enter'); // dismiss intro -> name screen
  if (name) {
    // Wait until the name screen is the live phase BEFORE typing: keys that land
    // in the same frame as the intro dismissal are consumed by endFrame() before
    // updateNameScreen can drain them.
    await waitState(page, `${H}.phase === 'garage'`, 'name screen', 10000);
    await page.keyboard.type(name);
    await waitState(page, `${H}.garage.draftName.length > 0`, 'typed name', 15000);
  }
  await page.keyboard.press('Enter'); // confirm name -> server draws the family
  await waitState(page, `${H}.garage.spinDone === true`, 'wheel landed', 30000);
  await page.keyboard.press('Enter'); // accept the drawn family -> picker
  await waitState(page, `${H}.garage.wheelDone === true`, 'family accepted');
}

// --- p1: title / fairness captures on the way to the picker ---
const p1 = await ctx.newPage();
await p1.goto(BASE);
await waitState(p1, `${H} && ${H}.phase === 'intro'`, 'p1 intro');
await p1.waitForTimeout(600); // let fonts + first sprites settle
await shot(p1, 'title');      // POWER DRIFT intro (FR)
await p1.keyboard.press('Enter'); // dismiss intro -> name screen
await waitState(p1, `${H}.phase === 'garage'`, 'p1 name screen', 10000);
await p1.keyboard.type('TOF');
await waitState(p1, `${H}.garage.draftName.length > 0`, 'p1 typed name', 15000);
await p1.keyboard.press('Enter'); // confirm name -> server draws the room family
await waitState(p1, `${H}.garage.spinDone === true`, 'p1 wheel landed', 30000);
await shot(p1, 'fairness');   // landed draw: "TU AS TIRÉ : …" + hint
await p1.keyboard.press('Enter'); // accept family -> vehicle picker
await waitState(p1, `${H}.garage.wheelDone === true`, 'p1 family accepted');

// --- p2 joins: lobby chips with two players ---
const p2 = await ctx.newPage();
await toPicker(p2, 'FRIEND');
await waitState(p1, `${H}.garage.players.length >= 2`, 'p2 in lobby', 30000);
await shot(p1, 'lobby');      // MP garage/lobby, two players

// --- both confirm their car -> server opens the circuit window (RANDOM decider) ---
await p1.keyboard.press('Enter'); // {t:'ready'}
await p2.keyboard.press('Enter'); // {t:'ready'} -> everyone ready -> window opens
await waitState(p1, `${H}.phase === 'circuit'`, 'circuit window open', 45000);
// The decider is random: Enter confirms on whichever page owns the menu; the
// other page's Enter is a no-op (non-decider menus ignore it).
await p1.keyboard.press('Enter');
await p2.keyboard.press('Enter');

// --- shared countdown -> race with two cars ---
await waitState(p1, `${H}.phase === 'racing'`, 'race start', 45000);
await p1.keyboard.down('w');
await p2.keyboard.down('w');
// Capture EARLY: the track is a random walk that curves within ~2-3s of
// flat-out driving, so at 3.5s both cars are already in the grass. At ~1.8s
// they are still on the start straight, side by side, speed climbing.
await p1.waitForTimeout(1800);
await shot(p1, 'race');        // hero shot: two cars on the road
await p1.keyboard.down('a');    // steer hard at speed -> drift
await p1.waitForTimeout(800);   // catch the slide while still near asphalt
await shot(p1, 'drift');       // skid marks + smoke
await p1.keyboard.up('a');
await p1.waitForTimeout(2000);
await p1.keyboard.up('w');
await p2.keyboard.up('w');

await browser.close();
console.log('done ->', OUT);