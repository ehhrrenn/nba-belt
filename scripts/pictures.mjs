// Photographs the belt, the timeline and the map from the real page, for the emails about the latest Belt Game.
// Saved once per game in site/email/<game>/ and kept, so pictures in old emails still load.
// Needs Playwright and Chrome. Run scripts/bundle.mjs first.
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { replay } from '../site/belt.js';

const belt = replay(JSON.parse(await readFile(new URL('../site/data/season.json', import.meta.url), 'utf8')));
const id = belt.bouts.at(-1)?.game.id, dir = fileURLToPath(new URL(`../site/email/${id}/`, import.meta.url));
if (!id || existsSync(`${dir}map.jpg`)) { console.log('Nothing to photograph.'); process.exit(); }

const { chromium } = createRequire(import.meta.url)('playwright-core');
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 480, height: 900 }, deviceScaleFactor: 2, colorScheme: 'light', reducedMotion: 'reduce' });
await page.addInitScript(() => { globalThis.BELT_FIT = true; }); // the whole season in one frame
await page.route(/^https?:/, r => r.abort()); // saved data only
await page.goto(new URL(`../dist/nba-belt.html#${belt.holder}`, import.meta.url).href);
await page.waitForSelector('#map-live');
await page.evaluate(() => document.fonts.ready);
await page.addStyleTag({ content: '.bar{position:static!important}.hero{padding-block:0!important}.belt{margin:0!important}.shot{background:#fff}' });
await page.evaluate(() => {
  for (const [name, ids] of [['path', ['key', 'chart']], ['map', ['map-key', 'map']]]) {
    const box = Object.assign(document.createElement('div'), { id: `shot-${name}`, className: 'shot' });
    document.getElementById(ids[0]).before(box);
    box.append(...ids.map(x => document.getElementById(x)));
  }
});
await mkdir(dir, { recursive: true });
for (const [name, el] of [['belt', '#belt'], ['path', '#shot-path'], ['map', '#shot-map']]) await page.locator(el).screenshot({ path: `${dir}${name}.jpg`, type: 'jpeg', quality: 80 });
await browser.close();
console.log(`Pictures saved for game ${id}.`);
