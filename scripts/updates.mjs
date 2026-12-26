// Writes site/data/updates.json: the email about the latest belt game, once for each team.
// The mail service in worker/ picks it up from the live site and sends it.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { replay, titleGames, teamStats, reignNights, ratings, homeWinChance, outlook, opponentOf } from '../site/belt.js';
import { lineChance } from '../site/espn.js';

const SITE = 'https://playforthebelt.com';
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pct = p => (p >= 0.9995 ? '100%' : p < 0.01 ? 'under 1%' : p > 0.99 ? 'over 99%' : Math.round(p * 100) + '%');
const a = p => { const x = typeof p === 'number' ? p + '%' : p; return `${/^(8|11%|18%)/.test(x) ? 'an' : 'a'} ${x}`; };
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const day = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
const when = tip => new Date(tip).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const list = a => a.join(', ').replace(/, ([^,]*)$/, ' and $1');
const score = g => `${Math.max(g.hs, g.as)}–${Math.min(g.hs, g.as)}`;

/** The latest belt game as an email for every team, or null before the first one. */
export function buildUpdates(season) {
  const games = season.games.map(g => {
    const line = lineChance(season.preview?.[g.id]?.odds);
    return line == null ? { ...g } : { ...g, line };
  });
  season = { ...season, games };
  const belt = replay(season), bout = belt.bouts.at(-1);
  if (!bout) return null;

  const { game, winner, changed } = bout, loser = opponentOf(game, winner), date = game.date;
  const the = t => `the ${season.teams[t].name}`, The = t => `The ${season.teams[t].name}`;
  const city = t => (t === 'LAL' ? 'LA Lakers' : t === 'LAC' ? 'LA Clippers' : season.teams[t].city);
  const vs = (g, t) => `${g.home === t ? 'vs.' : 'at'} ${city(opponentOf(g, t))}`;

  // The same season as it stood before tipoff, to show what the result changed.
  const past = { ...season, games: games.map(g => (g.tip >= game.tip ? { ...g, hs: null, as: null } : g)) };
  const beltBefore = replay(past), eloBefore = ratings(past), elo = ratings(season);

  const headline = changed ? `${The(winner)} took the belt from ${the(loser)}` : `${The(winner)} kept the belt against ${the(loser)}`;
  const result = `${The(winner)} won ${score(game)} in ${city(game.home)} on ${day(date)}.`;

  const t = titleGames(belt), next = [];
  if (t) {
    const g = t.next, p = season.preview?.[g.id], home = homeWinChance(g, elo), keep = g.home === belt.holder ? home : 1 - home;
    const kp = Math.min(99, Math.max(1, Math.round(keep * 100)));
    next.push(`${city(g.away)} at ${city(g.home)}, ${when(g.tip)}.`);
    next.push(`${The(belt.holder)} have ${a(kp)} chance to keep the belt. ${The(t.challenger)} have ${a(100 - kp)} chance to take it.`);
    if (p?.tv?.national.length) next.push(`On national TV: ${list(p.tv.national)}.`);
    else if (p?.tv && [...p.tv.home, ...p.tv.away].length) next.push('Not on national TV.');
  } else next.push(`That was the last belt game of the season. ${The(winner)} finish with the belt.`);

  const teams = {};
  for (const team of Object.keys(season.teams)) {
    const s = teamStats(belt, team, date), o = outlook(season, belt, team, elo), was = outlook(past, beltBefore, team, eloBefore);
    const reign = s.reigns.at(-1), yours = [];

    if (winner === team && changed) yours.push(s.reigns.length === 1 ? 'They have the belt for the first time this season.' : `They have the belt again. This is reign number ${s.reigns.length} of the season.`);
    else if (winner === team) yours.push(`That’s ${plural(reign.defenses.length, 'defense')} in this reign, now ${plural(reignNights(reign, date), 'night')} long.`);
    else if (loser === team && changed) yours.push(`They lost the belt after ${plural(reignNights(reign, date), 'night')}.`);
    else if (loser === team) yours.push(`They missed their shot at the belt. They’ve now won ${s.shotsWon} of ${plural(s.shots.length, 'title shot')} this season.`);
    else if (reign) yours.push(`They last had the belt on ${day(reign.to)}, when ${the(reign.lostTo)} took it.`);
    else if (s.shots.length) yours.push(`They’ve had ${plural(s.shots.length, 'shot')} at the belt this season and haven’t won it yet.`);
    else yours.push('They haven’t played for the belt yet this season.');

    if (t) {
      const holds = winner === team, now = holds ? o.finishes : o.winsIt, then = holds ? was.finishes : was.winsIt;
      // A team that just lost the belt had nothing to win before, so there is nothing to compare.
      const to = pct(now), from = pct(then), moved = (bout.holder === team && !holds) || to === from ? '' : `, ${now > then ? 'up' : 'down'} from ${from} before this game`;
      yours.push(`Chance they ${holds ? 'finish the season with the belt' : `win the belt${loser === team && changed ? ' back' : ''} this season`}: ${to}${moved}.`);
      if (holds) {
        const d = o.defenses[0];
        if (d) yours.push(`Next defense: ${day(d.game.date)} ${vs(d.game, team)}.`);
      } else if (o.earliest) {
        const e = o.earliest, best = o.opportunities.slice(1).reduce((m, x) => (!m || x.chance > m.chance ? x : m), null);
        yours.push(`Soonest shot: ${day(e.game.date)} ${vs(e.game, team)}. ${e.chance >= 0.9995 ? 'That one is definitely for the belt.' : `There’s ${a(pct(e.chance))} chance ${the(e.opponent)} have the belt by then.`}`);
        if (best && best.chance > e.chance) yours.push(`Most likely shot: ${day(best.game.date)} ${vs(best.game, team)}, with ${a(pct(best.chance))} chance it’s for the belt.`);
      } else yours.push('They have no games left where they could play for it.');
    }
    if (s.reigns.length) yours.push(`Season so far: ${plural(s.nights, 'night')} with the belt over ${plural(s.reigns.length, 'reign')}.`);

    teams[team] = { name: season.teams[team].name, subject: headline, ...layout({ headline, result, yours, next, team, title: `What it means for ${the(team)}` }) };
  }
  return { id: game.id, date, teams };
}

function layout({ headline, result, yours, next, team, title }) {
  const url = `${SITE}/#${team}`, foot = `You’re getting this because you signed up at playforthebelt.com. Replies aren’t read.`;
  const h2 = x => `<h2 style="margin:28px 0 8px;font-size:19px;line-height:1.3">${esc(x)}</h2>`;
  const p = x => `<p style="margin:0 0 10px">${esc(x)}</p>`;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(headline)}</title></head><body style="margin:0;background:#f1eef2;color:#1b1620;font:16px/1.5 Arial,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 10px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff"><tr><td style="background:#1c46b4;border-bottom:6px solid #e2ae3a;padding:24px;color:#ffffff"><h1 style="margin:0;font:bold 27px/1.2 Rockwell,Georgia,serif">${esc(headline)}</h1></td></tr><tr><td style="padding:22px 24px 28px">${p(result)}${h2(title)}${yours.map(p).join('')}${h2('Next title game')}${next.map(p).join('')}<p style="margin:26px 0 0"><a href="${url}" style="display:inline-block;background:#1c46b4;color:#ffffff;padding:12px 18px;font-weight:bold;text-decoration:none">See the belt’s path</a></p></td></tr></table><p style="max-width:560px;margin:16px auto 0;color:#625b68;font-size:13px">${esc(foot)} <a href="{{unsubscribe}}" style="color:#625b68">Unsubscribe</a></p></td></tr></table></body></html>`;
  const text = [headline, result, '', title, ...yours, '', 'Next title game', ...next, '', `See the belt’s path: ${url}`, '', foot, 'Unsubscribe: {{unsubscribe}}'].join('\n');
  return { html, text };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const season = JSON.parse(await readFile(new URL('../site/data/season.json', import.meta.url), 'utf8'));
  await writeFile(new URL('../site/data/updates.json', import.meta.url), JSON.stringify(buildUpdates(season)));
}
