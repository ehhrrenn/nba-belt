// Fetches the full NBA schedule with scores and writes site/data/season.json.
// Source: ESPN's public scoreboard.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { replay, titleGames } from '../site/belt.js';
import { SCOREBOARD, gameFrom, previewFrom, mergePreview } from '../site/espn.js';

// Who starts each season with the belt: the previous season's champion.
export const CHAMPIONS = { '2026-27': 'NYK' };

const OUT = new URL('../site/data/season.json', import.meta.url);

export const TEAMS = {
  ATL: ['Atlanta', 'Hawks', 'E'], BOS: ['Boston', 'Celtics', 'E'], BKN: ['Brooklyn', 'Nets', 'E'],
  CHA: ['Charlotte', 'Hornets', 'E'], CHI: ['Chicago', 'Bulls', 'E'], CLE: ['Cleveland', 'Cavaliers', 'E'],
  DAL: ['Dallas', 'Mavericks', 'W'], DEN: ['Denver', 'Nuggets', 'W'], DET: ['Detroit', 'Pistons', 'E'],
  GSW: ['Golden State', 'Warriors', 'W'], HOU: ['Houston', 'Rockets', 'W'], IND: ['Indiana', 'Pacers', 'E'],
  LAC: ['LA', 'Clippers', 'W'], LAL: ['Los Angeles', 'Lakers', 'W'], MEM: ['Memphis', 'Grizzlies', 'W'],
  MIA: ['Miami', 'Heat', 'E'], MIL: ['Milwaukee', 'Bucks', 'E'], MIN: ['Minnesota', 'Timberwolves', 'W'],
  NOP: ['New Orleans', 'Pelicans', 'W'], NYK: ['New York', 'Knicks', 'E'], OKC: ['Oklahoma City', 'Thunder', 'W'],
  ORL: ['Orlando', 'Magic', 'E'], PHI: ['Philadelphia', '76ers', 'E'], PHX: ['Phoenix', 'Suns', 'W'],
  POR: ['Portland', 'Trail Blazers', 'W'], SAC: ['Sacramento', 'Kings', 'W'], SAS: ['San Antonio', 'Spurs', 'W'],
  TOR: ['Toronto', 'Raptors', 'E'], UTA: ['Utah', 'Jazz', 'W'], WAS: ['Washington', 'Wizards', 'E'],
};

const easternDate = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso));

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
}

async function fromEspn() {
  const [y, m] = easternDate(new Date()).split('-').map(Number);
  const start = m >= 8 ? y : y - 1;
  const months = [[start, 10], [start, 11], [start, 12], [start + 1, 1], [start + 1, 2], [start + 1, 3], [start + 1, 4]];
  const events = new Map();
  // ESPN takes a whole month (YYYYMM) but rejects date ranges.
  const pages = await Promise.all(months.map(([yy, mm]) => getJson(`${SCOREBOARD}?limit=1000&dates=${yy}${String(mm).padStart(2, '0')}`)));
  for (const page of pages) for (const e of page.events) events.set(e.id, e);
  const games = [...events.values()].map(gameFrom).filter(g => g && TEAMS[g.home] && TEAMS[g.away]);
  return { season: `${start}-${String(start + 1).slice(2)}`, games, events };
}

async function main() {
  const data = await fromEspn(), source = 'ESPN';
  const champion = CHAMPIONS[data.season];
  if (!champion) throw new Error(`No champion set for ${data.season}. Add last season's champion to CHAMPIONS in scripts/update-data.mjs.`);
  if (data.games.length < 1100) throw new Error(`Only ${data.games.length} games from ${source}; refusing to overwrite good data.`);
  data.games.sort((a, b) => (a.tip + a.id < b.tip + b.id ? -1 : 1));
  const teams = Object.fromEntries(Object.entries(TEAMS).map(([k, [city, name, conf]]) => [k, { city, name, conf }]));

  const old = await readFile(OUT, 'utf8').then(JSON.parse, () => null);
  // Preview details for the next belt game and the two that could follow it.
  const t = titleGames(replay({ champion, games: data.games }));
  const preview = {};
  for (const g of t ? [t.next, t.ifKept, t.ifTaken] : []) {
    if (g) preview[g.id] = mergePreview(old?.preview?.[g.id], previewFrom(data.events.get(g.id)));
    delete preview[g?.id]?.live; // the page fetches live scores itself
  }
  const same = k => JSON.stringify(old?.[k]) === JSON.stringify({ games: data.games, preview }[k]);
  if (same('games') && same('preview')) return console.log('No changes.');
  const head = JSON.stringify({ season: data.season, champion, source, updatedAt: new Date().toISOString(), teams, preview }, null, 1);
  // One game per line keeps the daily diffs readable.
  const body = data.games.map(g => '  ' + JSON.stringify(g)).join(',\n');
  await writeFile(OUT, head.slice(0, -2) + `,\n "games": [\n${body}\n ]\n}\n`);
  const done = data.games.filter(g => g.hs != null).length;
  console.log(`${source}: ${data.games.length} games, ${done} final.`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
