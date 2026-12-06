// Dev-only: screenshot the MP scoreboard (podium) with synthetic data to review
// readability/overlap after layout changes. Usage: node tools/_shot_scoreboard.mjs
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://localhost:8199';
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-gpu'],
});
const ctx = await browser.newContext({ viewport: { width: 1024, height: 576 } });
const page = await ctx.newPage();
await page.goto(BASE);
await page.waitForTimeout(1500);

await page.evaluate(() => {
  const data = {
    round: 3, family: 'Hypercars',
    results: [
      { id: 'p1', name: 'TOF', order: 1, vehicleId: 'bugatti-chiron', time: 42.31, points: 10, dnf: false },
      { id: 'p2', name: 'FRIEND', order: 2, vehicleId: 'aston-valour', time: 43.02, points: 8, dnf: false },
      { id: 'p3', name: 'VERYLONGPLAYERNAME', order: 3, vehicleId: 'audi-rs4-b7', time: 44.5, points: 6, dnf: false },
      { id: 'p4', name: 'ZEBRA', order: 0, vehicleId: 'honda-s2000', time: null, points: 0, dnf: true },
      { id: 'p5', name: 'QUOKKA', order: 5, vehicleId: 'mazda-rx7-fd', time: 51.87, points: 2, dnf: false },
    ],
    totals: {},
    records: [
      { name: 'TOF', time: 41.2 }, { name: 'FRIEND', time: 43.9 }, { name: 'ZEBRA', time: 47.0 },
    ],
    newRecords: ['TOF'],
  };
  window.__canyonRun.showScoreboard(data);
});
await page.waitForTimeout(500);
await page.screenshot({ path: '/tmp/opencode/podium_1024.png' });
console.log('shot podium_1024');

await page.setViewportSize({ width: 900, height: 420 });
await page.waitForTimeout(300);
await page.screenshot({ path: '/tmp/opencode/podium_short.png' });
console.log('shot podium_short');

await browser.close();