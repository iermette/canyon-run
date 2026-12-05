// Capture the README screenshots with headless Chromium (Playwright).
// Usage: node tools/shoot_readme.mjs [baseURL]   (needs playwright resolvable)
// Writes docs/screens/{title,fairness,garage,lobby,race,drift}.png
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
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });

async function shot(page, name) {
  await page.screenshot({ path: path.join(OUT, name + '.png') });
  console.log('shot', name);
}

// intro title -> name screen -> fairness draw roulette -> garage picker
async function toGarage(page, name) {
  await page.goto(BASE);
  await page.waitForTimeout(2000);            // intro title screen
  await page.keyboard.press('Enter');         // any key/click also works
  await page.waitForTimeout(600);             // name screen
  if (name) await page.keyboard.type(name);
  await page.keyboard.press('Enter');         // confirm name -> roulette spins
  await page.waitForTimeout(2600);            // let the fairness draw settle
  await page.keyboard.press('Enter');         // accept family -> garage picker
  await page.waitForTimeout(800);
}

// --- player 1: solo-ish flow, captures title/fairness/garage ---
const p1 = await ctx.newPage();
await p1.goto(BASE);
await p1.waitForTimeout(2000);
await shot(p1, 'title');                      // POWER DRIFT intro
await p1.keyboard.press('Enter');
await p1.waitForTimeout(600);
await p1.keyboard.type('TOF');
await p1.keyboard.press('Enter');
await p1.waitForTimeout(1200);                 // roulette mid-spin
await shot(p1, 'fairness');                    // FAIRNESS DRAW wheel
await p1.waitForTimeout(1600);
await p1.keyboard.press('Enter');               // -> garage picker
await p1.waitForTimeout(800);
await shot(p1, 'garage');                       // vehicle picker + sprites

// --- player 2 joins: lobby with two players ---
const p2 = await ctx.newPage();
await toGarage(p2, 'FRIEND');
await p1.waitForTimeout(600);
await shot(p1, 'lobby');                         // MP garage/lobby, 2 players

// --- both ready -> shared countdown -> race with two cars ---
// On the picker, keystrokes land in the canvas search field, so Enter never
// reaches the game handler: click the READY/START button by coordinates instead.
const BTN = { x: 640, y: 637 };                 // READY / START FOR ALL centre @1280x720
// Two-stage button: first click readies you, once everyone is ready the label
// becomes START FOR ALL and a second click launches the shared countdown.
for (const pg of [p1, p2]) {
  await pg.mouse.click(BTN.x, BTN.y);
  await pg.waitForTimeout(500);
  await pg.mouse.click(BTN.x, BTN.y);
  await pg.waitForTimeout(300);
}
// MP round start opens the circuit-config menu for the designated master
// (p1); confirm it so the shared countdown begins.
await p1.waitForTimeout(800);
await p1.mouse.click(827, 659);                  // CONFIRMER ✓
await p1.keyboard.press('Enter');                 // belt & braces
await p1.waitForTimeout(6500);                  // COUNTDOWN_MS=5000 + go
await p1.keyboard.down('w');
await p2.keyboard.down('w');
await p1.waitForTimeout(3500);                  // build speed side by side
await shot(p1, 'race');                          // hero shot: two cars on the road
await p1.keyboard.down('a');                     // steer hard at speed -> drift
await p1.waitForTimeout(1300);
await shot(p1, 'drift');                         // skid marks + smoke
await p1.keyboard.up('a');
await p1.waitForTimeout(2000);
await p1.keyboard.up('w');
await p2.keyboard.up('w');

await browser.close();
console.log('done ->', OUT);