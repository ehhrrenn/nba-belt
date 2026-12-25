import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { replay, teamStats, outlook, daysBetween, titleGames, teamForm, homeWinChance, ratings, carryOver } from '../site/belt.js';
import { previewFrom, lineChance, mergePreview, gameFrom } from '../site/espn.js';

const g = (date, away, home, as = null, hs = null) => ({ id: date + home, date, tip: date + 'T23:00:00Z', home, away, hs, as });
const teams = { A: {}, B: {}, C: {}, D: {} };
const mk = games => ({ champion: 'A', teams, games });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('belt moves only when the holder loses', () => {
  const b = replay(mk([g('2026-01-01', 'B', 'A', 90, 100), g('2026-01-02', 'C', 'D', 90, 100), g('2026-01-03', 'C', 'A', 101, 100), g('2026-01-05', 'B', 'C')]));
  assert.equal(b.holder, 'C');
  assert.equal(b.bouts.length, 2);
  const a = teamStats(b, 'A', '2026-01-05');
  assert.deepEqual([a.nights, a.defenses, a.losses, a.nightsSince], [2, 1, 1, 2]);
  const s = teamStats(b, 'B', '2026-01-05');
  assert.deepEqual([s.shots.length, s.shotsWon], [1, 0]);
});

test('replay stops at an unfinished belt game', () => {
  const b = replay(mk([g('2026-01-01', 'B', 'A'), g('2026-01-02', 'C', 'A', 101, 100)]));
  assert.equal(b.holder, 'A');
  assert.equal(b.remaining.length, 2);
});

test('odds follow every branch', () => {
  const s = mk([g('2026-01-01', 'B', 'A'), g('2026-01-03', 'C', 'B'), g('2026-01-05', 'D', 'C'), g('2026-01-07', 'D', 'A')].map(x => ({ ...x, neutral: true })));
  const o = outlook(s, replay(s), 'D'); // level teams on neutral courts: every game is 50/50
  assert.deepEqual(o.opportunities.map(x => x.opponent), ['C', 'A']);
  near(o.opportunities[0].chance, 0.25);
  near(o.opportunities[1].chance, 0.5);
  near(o.winsIt, 0.125 + 0.25);
  assert.deepEqual(o.earliest.route.map(x => x.winner), ['B', 'C']);
  const a = outlook(s, replay(s), 'A'); // the holder can only regain it from D
  near(a.opportunities[0].chance, 0.125);
  near(a.winsIt, 0.0625);
  near(a.defenses[0].chance, 1);
});

test('title games follow each possible winner', () => {
  const b = replay(mk([g('2026-01-01', 'B', 'A'), g('2026-01-02', 'C', 'D'), g('2026-01-03', 'C', 'B'), g('2026-01-04', 'D', 'A')]));
  const t = titleGames(b);
  assert.deepEqual([t.next.date, t.challenger, t.ifKept.date, t.ifTaken.date], ['2026-01-01', 'B', '2026-01-04', '2026-01-03']);
});

test('ratings carry over, and tired teams are worse', () => {
  assert.ok(carryOver({ A: 1600 }).A > 1500 && carryOver({ A: 1600 }).A < 1600);
  const s = mk([g('2026-01-01', 'B', 'C'), g('2026-01-02', 'B', 'A'), g('2026-01-05', 'B', 'A')]);
  const even = ratings(s), strong = ratings({ ...s, start: { A: 1600 } });
  const [, tired, rested] = s.games;
  assert.ok(homeWinChance(tired, even) > homeWinChance(rested, even)); // visitors on a back-to-back
  assert.ok(homeWinChance(rested, strong) > homeWinChance(rested, even));
});

test('team form', () => {
  const f = teamForm(mk([g('2026-01-01', 'B', 'A', 90, 100), g('2026-01-02', 'A', 'C', 90, 100), g('2026-01-03', 'A', 'D', 80, 100)]), 'A');
  assert.deepEqual([f.record, f.home, f.away, f.streak, f.scored, f.allowed], ['1–2', '1–0', '0–2', 'Lost 2', 90, (90 + 100 + 100) / 3]);
});

const event = (over = {}) => ({ id: 1, date: '2026-12-26T01:00Z', season: { type: 2 }, competitions: [{
  status: { type: { name: 'STATUS_SCHEDULED', state: 'pre', completed: false } }, venue: { fullName: 'Arena', address: { city: 'Oakland' } },
  competitors: [{ homeAway: 'home', team: { abbreviation: 'GS' }, score: '0' }, { homeAway: 'away', team: { abbreviation: 'PHI' }, score: '0' }],
  geoBroadcasts: [{ type: { shortName: 'TV' }, market: { type: 'National' }, media: { shortName: 'ABC' } }, { type: { shortName: 'Radio' }, market: { type: 'National' }, media: { shortName: 'ERADM' } }],
  odds: [{ provider: { displayName: 'DraftKings' }, spread: -1.5, overUnder: 218.5, moneyline: { home: { close: { odds: '-122' } }, away: { close: { odds: '+103' } } } }], ...over }] });

test('reads lines and TV from ESPN', () => {
  const p = previewFrom(event());
  assert.deepEqual(p.tv.national, ['ABC']); // radio left out
  assert.deepEqual(p.odds, { book: 'DraftKings', home: -122, away: 103, spread: -1.5, total: 218.5 });
  const h = 122 / 222, a = 100 / 203;
  near(lineChance(p.odds), h / (h + a));
  near(homeWinChance({ ...g('2026-01-01', 'B', 'A'), line: 0.7 }, {}), 0.7);
  assert.deepEqual([gameFrom(event()).home, gameFrom(event()).date], ['GSW', '2026-12-25']);
  const none = previewFrom(event({ odds: undefined, geoBroadcasts: undefined }));
  assert.equal(none.odds, null);
  assert.equal(lineChance(none.odds), null);
  assert.equal(mergePreview(p, none).odds, p.odds);
});

// Every belt game through Dec 22, 2026 as logged in the AFTER REVIEW column that introduced the belt.
const COLUMN = `10-20 PHI>NYK 10-22 PHI=CLE 10-24 PHI=MIL 10-25 DET>PHI 10-27 NYK>DET 10-28 NYK=CHI 10-30 PHI>NYK
10-31 PHI=CHA 11-02 PHI=CHI 11-04 PHI=DET 11-06 CLE>PHI 11-07 NYK>CLE 11-10 NYK=MIL 11-11 CLE>NYK 11-13 MIA>CLE
11-14 MIA=DET 11-16 MIA=HOU 11-18 MIA=MIL 11-22 MIA=OKC 11-25 PHI>MIA 11-27 PHI=IND 11-28 HOU>PHI 11-30 HOU=LAL
12-01 HOU=TOR 12-06 HOU=PHX 12-10 HOU=LAC 12-13 CHI>HOU 12-14 MIA>CHI 12-16 MEM>MIA 12-18 HOU>MEM 12-20 TOR>HOU 12-22 WAS>TOR`.split(/\s+/);

const file = new URL('../site/data/season.json', import.meta.url);
test('real data reproduces the published belt path', { skip: !existsSync(file) }, () => {
  const s = JSON.parse(readFileSync(file));
  if (s.season !== '2026-27') return;
  const log = replay(s).bouts.filter(b => b.game.date <= '2026-12-22')
    .flatMap(b => [b.game.date.slice(5), b.winner + (b.changed ? '>' : '=') + (b.changed ? b.holder : b.challenger)]);
  assert.deepEqual(log, COLUMN);
});

test('daysBetween ignores clock changes', () => assert.equal(daysBetween('2026-10-31', '2026-11-02'), 2));
