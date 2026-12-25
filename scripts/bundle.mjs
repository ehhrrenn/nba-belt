// Packs the site into one self-contained HTML file: dist/nba-belt.html
import { readFile, writeFile, mkdir } from 'node:fs/promises';
const root = new URL('../site/', import.meta.url);
const read = (f, enc = 'utf8') => readFile(new URL(f, root), enc);
let css = await read('style.css');
for (const f of ['alfa-slab-one', 'archivo']) css = css.replace(`url(fonts/${f}.woff2)`, `url(data:font/woff2;base64,${await read(`fonts/${f}.woff2`, 'base64')})`);
const engine = (await read('belt.js')).replace(/^export /gm, '');
const espn = (await read('espn.js')).replace(/^export /gm, '');
const map = (await read('map.js')).replace(/^export /gm, '');
const app = (await read('app.js')).replace(/^import .*\n/gm, '');
const data = JSON.stringify(JSON.parse(await read('data/season.json'))).replace(/</g, '\\u003c');
const html = (await read('index.html'))
  .replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${css}</style>`)
  .replace('<script type="module" src="app.js"></script>', () => `<script type="module">\nglobalThis.BELT_SEASON = ${data};\n{${engine}\n${espn}\n${map}\n${app}}</script>`);
await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
await writeFile(new URL('../dist/nba-belt.html', import.meta.url), html);
