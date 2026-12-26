// Writes the email about the latest Belt Game, once for each team, laid out like the site.
// site/data/updates.json says which game is latest; site/data/updates/<game>/<team>.json holds each email.
// The mail service in worker/ picks them up from the live site and sends them.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { replay, titleGames, milesBetween, teamStats, teamForm, reignNights, daysBetween, ratings, homeWinChance, outlook, opponentOf } from '../site/belt.js';
import { cities } from '../site/map.js';
import { lineChance } from '../site/espn.js';

const SITE = 'https://playforthebelt.com';
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pct = p => (p >= 0.9995 ? '100%' : p < 0.01 ? 'under 1%' : p > 0.99 ? 'over 99%' : Math.round(p * 100) + '%');
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const short = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
const day = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
const when = tip => new Date(tip).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const list = a => a.join(', ').replace(/, ([^,]*)$/, ' and $1');
const signed = n => (n > 0 ? '+' + n : n === 0 ? 'Even' : String(n).replace('-', '−'));
const score = g => `${Math.max(g.hs, g.as)}–${Math.min(g.hs, g.as)}`;

// The site's own palette (site/style.css, light mode).
const C = { ink: '#1b1620', soft: '#625b68', line: '#dcd7de', band: '#f1eef2', ring: '#1c46b4', champ: '#c01c27', red: '#d0202b', gold: '#e2ae3a', dark: '#1f0b07' };
const COLUMN = 640;
// Carries the strap in the belt picture out to both edges. The stops match where it sits in that picture.
const STRAP = `linear-gradient(${C.ring} 25.85%,#1f0b07 25.85%,#1f0b07 27.97%,#c79a6a 27.97%,#c79a6a 28.81%,#35160f 28.81%,#35160f 71.19%,#c79a6a 71.19%,#c79a6a 72.03%,#1f0b07 72.03%,#1f0b07 74.15%,${C.ring} 74.15%)`;
const SLAB = `'Alfa Slab One',Rockwell,'Arial Black',Georgia,serif`, SANS = `Archivo,Arial,Helvetica,sans-serif`;

/** The latest Belt Game as an email for every team, or null before the first one. `pictures` is the folder holding this game's images, if they exist. */
export function buildUpdates(season, pictures = null) {
  const games = season.games.map(g => {
    const line = lineChance(season.preview?.[g.id]?.odds);
    return line == null ? { ...g } : { ...g, line };
  });
  season = { ...season, games };
  const belt = replay(season), bout = belt.bouts.at(-1);
  if (!bout) return null;

  const { game, winner, changed } = bout, loser = opponentOf(game, winner), date = game.date;
  const nick = t => season.teams[t].name, the = t => `the ${nick(t)}`, The = t => `The ${nick(t)}`;
  const city = t => (t === 'LAL' ? 'LA Lakers' : t === 'LAC' ? 'LA Clippers' : season.teams[t].city);
  const vs = (g, t) => `${g.home === t ? 'vs.' : 'at'} ${city(opponentOf(g, t))}`;

  // The same season as it stood before tipoff, to show what the result changed.
  const past = { ...season, games: games.map(g => (g.tip >= game.tip ? { ...g, hs: null, as: null } : g)) };
  const beltBefore = replay(past), eloBefore = ratings(past), elo = ratings(season);

  const headline = changed ? `${The(winner)} took the belt from ${the(loser)}` : `${The(winner)} kept the belt against ${the(loser)}`;
  const result = `${The(winner)} won ${score(game)} in ${city(game.home)} on ${day(date)}.`;

  // Building blocks. Each adds the same words to the plain-text version.
  let text;
  const say = (...x) => { text.push(...x); };
  const p = (x, style = '') => { say(x); return `<p style="margin:0 0 10px;${style}">${esc(x)}</p>`; };
  const h2 = (x, style = '') => { say('', x.toUpperCase()); return `<h2 class="h2" style="margin:0 0 10px;font:bold 32px/1.08 ${SLAB};${style}">${esc(x)}</h2>`; };
  const h3 = x => { say('', x); return `<h3 style="margin:30px 0 10px;font:bold 19px/1.3 ${SANS}">${esc(x)}</h3>`; };
  const table = (rows, more = '') => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;${more}">${rows}</table>`;
  // Colors run edge to edge; what's in them stays in a readable column.
  const column = html => `<table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" style="max-width:${COLUMN}px;margin:0 auto;font:inherit;color:inherit"><tr><td>${html}</td></tr></table>`;
  const section = (html, bg = '#ffffff', style = '') => `<tr><td class="pad" bgcolor="${bg}" style="background:${bg};padding:38px 24px;${style}">${column(html)}</td></tr>`;
  const picture = (name, alt, style = '') => (pictures ? `<img src="${pictures}/${name}.jpg" width="640" alt="${esc(alt)}" style="display:block;width:100%;height:auto;border:0;${style}">` : '');
  const card = (color, title, big, lines) => {
    say('', title, big, ...lines);
    return `<div style="border-top:6px solid ${color};padding-top:14px;margin-top:26px"><h3 style="margin:0;font:bold 19px/1.3 ${SANS}">${esc(title)}</h3><p class="big" style="margin:3px 0 8px;font:bold 24px/1.2 ${SLAB}">${esc(big)}</p>${lines.map(x => `<p style="margin:0 0 6px">${esc(x)}</p>`).join('')}</div>`;
  };
  const items = list => table(list.map(([a, b, c]) => {
    say(`${a}${b ? ` (${b})` : ''}: ${c}`);
    return `<tr><td style="border-top:1px solid ${C.line};padding:11px 0 0;font-weight:bold">${esc(a)}</td><td align="right" style="border-top:1px solid ${C.line};padding:11px 0 0 12px;font-weight:bold;white-space:nowrap">${esc(b)}</td></tr><tr><td colspan="2" style="padding:0 0 11px;color:${C.soft};font-size:15px">${esc(c)}</td></tr>`;
  }).join(''));

  const t = titleGames(belt);
  const tv = g => {
    const x = season.preview?.[g.id]?.tv, all = x ? [...x.national, ...x.home, ...x.away] : [];
    if (!all.length) return 'TV not announced yet.';
    return x.national.length ? `On national TV: ${list(x.national)}.` : `Not on national TV. Local: ${list([[g.home, x.home], [g.away, x.away]].filter(y => y[1].length).map(([a, n]) => `${list(n)} (${city(a)})`))}.`;
  };

  function nextGame() {
    if (!t) return section(h2('The season is over', 'text-align:center') + p(`That was the last Belt Game of the season. ${The(winner)} finish with the belt.`, 'text-align:center;font-size:18px'));
    const g = t.next, h = belt.holder, c = t.challenger, info = season.preview?.[g.id], odds = info?.odds;
    const home = homeWinChance(g, elo), kp = Math.min(99, Math.max(1, Math.round((g.home === h ? home : 1 - home) * 100)));
    const F = { [h]: teamForm(season, h), [c]: teamForm(season, c) };
    let html = section(h2('Next Belt Game') + p(`${when(g.tip)}${info?.venue ? `, at ${info.venue} in ${info.city}` : `, in ${city(g.home)}`}`, 'font-size:18px') + p(tv(g), 'font-size:18px;margin-bottom:0;font-weight:bold'), '#ffffff', 'text-align:center;padding-bottom:28px');

    const corner = (x, role, n, verb, bg, align) => {
      say(`${role}: ${The(x)} (${F[x].record}), ${n}% ${verb}`);
      return `<td class="corner" width="50%" valign="top" align="${align}" bgcolor="${bg}" style="background:${bg};color:#ffffff;padding:24px 26px;font-weight:bold">${role}<div class="nick" style="font:bold 31px/1.1 ${SLAB};margin:4px 0 6px">${esc(nick(x))}</div>${esc(city(x))}, ${F[x].record}<div class="pc" style="font:bold 66px/1 ${SLAB};margin-top:16px">${n}%</div>${verb}</td>`;
    };
    html += `<tr><td>${table(`<tr>${corner(h, 'Has the belt', kp, 'chance to keep it', C.champ, 'right')}${corner(c, 'Challenger', 100 - kp, 'chance to take it', C.ring, 'left')}</tr>`)}${
      table(`<tr><td width="${kp}%" height="10" bgcolor="${C.champ}" style="font-size:0;line-height:10px;border-top:4px solid #ffffff;border-right:2px solid #ffffff">&nbsp;</td><td width="${100 - kp}%" height="10" bgcolor="${C.ring}" style="font-size:0;line-height:10px;border-top:4px solid #ffffff;border-left:2px solid #ffffff">&nbsp;</td></tr>`)}</td></tr>`;

    const source = g.line != null ? `Chances from the ${odds.book} moneyline, with the bookmaker’s cut taken out.` : 'Chances from the site’s team ratings. The site switches to the betting line once one is posted.';
    const versus = lines => {
      say(...lines.map(([l, a, b]) => `${l}: ${nick(h)} ${a}, ${nick(c)} ${b}`));
      const td = (x, more) => `<td align="center" style="border-bottom:1px solid ${C.line};padding:9px 4px;${more}">${esc(x)}</td>`;
      return table(`<tr>${td(nick(h), 'font-weight:bold')}${td('', '')}${td(nick(c), 'font-weight:bold')}</tr>${lines.map(([l, a, b]) => `<tr>${td(a, 'font-weight:bold;font-size:17px')}${td(l, `color:${C.soft};font-size:15px`)}${td(b, 'font-weight:bold;font-size:17px')}</tr>`).join('')}`, 'table-layout:fixed');
    };
    let body = p(source, `color:${C.soft};font-size:15px;text-align:center`);
    if (odds) {
      const side = x => (x === g.home ? 'home' : 'away'), none = 'Not posted';
      body += h3('Betting line') + versus([
        ['Moneyline', ...[h, c].map(x => (odds[side(x)] == null ? none : signed(odds[side(x)])))],
        ['Spread', ...[h, c].map(x => (odds.spread == null ? none : odds.spread === 0 ? 'Pick’em' : signed(x === g.home ? odds.spread : -odds.spread)))],
      ]) + p(`${odds.total == null ? 'Over/under not posted' : `Over/under ${odds.total}`}. Lines from ${odds.book}, via ESPN.`, `color:${C.soft};font-size:15px;margin:10px 0 0`);
    }
    const branch = [[h, t.ifKept, kp, 'keep it'], [c, t.ifTaken, 100 - kp, 'take it']].filter(b => b[1]).sort((a, b) => b[2] - a[2]);
    if (branch.length) {
      body += h3('The Belt Game after that');
      if (branch.length === 2 && branch[0][1] === branch[1][1]) body += card(C.gold, 'Whoever wins', `${day(branch[0][1].date)} in ${city(branch[0][1].home)}`, ['They play again next, so this one’s for the belt either way.', tv(branch[0][1])]);
      else body += branch.map(([w, x, n, verb], i) => card(i ? C.line : C.gold, `${i ? 'Otherwise' : 'Most likely'}, ${n}%`, `${nick(x.away)} at ${nick(x.home)}, ${day(x.date)}`, [`If ${the(w)} ${verb}. ${tv(x)}`])).join('');
    }
    return html + section(body, '#ffffff', 'padding-top:16px');
  }

  function pathSoFar() {
    const holders = new Set(belt.reigns.map(r => r.team)), missed = new Set(belt.bouts.map(b => b.challenger).filter(x => !holders.has(x))), waiting = 30 - holders.size - missed.size;
    const longest = belt.reigns.reduce((m, r) => (reignNights(r, date) > reignNights(m, date) ? r : m));
    let html = h2('The path so far') + p(`${plural(belt.bouts.length, 'Belt Game')}, ${plural(belt.reigns.length - 1, 'belt change')}, ${plural(holders.size, 'different holder')}. The longest reign is ${the(longest.team)}’${nick(longest.team).endsWith('s') ? '' : 's'} ${plural(reignNights(longest, date), 'night')} starting ${short(longest.from)}. ${plural(missed.size, 'team')} challenged and lost; ${plural(waiting, 'team')} ${waiting === 1 ? 'hasn’t' : 'haven’t'} challenged yet.`, 'font-size:18px') +
      picture('path', 'Timeline of every team that has held the belt this season', 'margin-top:18px');
    const trips = belt.reigns.slice(1).map(r => ({ from: r.wonFrom, to: r.team, n: milesBetween(cities[r.wonFrom], cities[r.team]) }));
    if (trips.length) {
      const far = trips.reduce((a, b) => (b.n > a.n ? b : a)), about = n => (Math.round(n / 10) * 10).toLocaleString('en-US');
      html += h3('City to city') + p(`Measured from team city to team city, the belt has gone about ${about(trips.reduce((a, b) => a + b.n, 0))} miles this season. Its longest trip was ${city(far.from)} to ${city(far.to)}, about ${about(far.n)} miles.`) + picture('map', 'Map of the belt’s path between team cities', 'margin-top:14px');
    }
    return section(html);
  }

  function history(team, s) {
    const last = s.reigns.at(-1), T = The(team);
    let html = h2(`${season.teams[team].city} ${nick(team)}`) + p(
      s.isHolder ? `${T} have the belt right now. This is ${s.reigns.length === 1 ? 'their first reign' : `reign number ${s.reigns.length}`} of the season.`
      : winner === team ? `${T} have the belt.`
      : loser === team && changed ? `${T} lost the belt after ${plural(reignNights(last, date), 'night')}.`
      : loser === team ? `${T} lost their challenge for the belt. They’ve now won ${s.shotsWon} of ${plural(s.shots.length, 'challenge')} this season.`
      : last ? `${T} last held the belt on ${short(last.to)}, when ${the(last.lostTo)} took it.`
      : s.shots.length ? `${T} have challenged for the belt ${s.shots.length === 1 ? 'once' : `${s.shots.length} times`} this season and haven’t won it yet.`
      : `${T} haven’t held the belt or played for it this season.`, 'font-size:18px');
    const total = Math.max(1, daysBetween(belt.games[0].date, date)), top = l => l.filter(x => x[1] === l[0][1]).map(x => nick(x[0])).join(', ');
    const tiles = [
      [s.nights, 'nights held', s.nights ? `${pct(s.nights / total)} of the season so far` : ''],
      [s.reigns.length, s.reigns.length === 1 ? 'reign' : 'reigns', s.reigns.length ? `longest ${plural(s.longest, 'night')}` : ''],
      [s.defenses, s.defenses === 1 ? 'successful defense' : 'successful defenses', s.defenses ? `most in one reign: ${s.mostDefenses}` : ''],
      [`${s.shotsWon}/${s.shots.length}`, 'challenges won', s.shots.length > s.shotsWon ? `${s.shots.length - s.shotsWon} lost` : ''],
    ];
    if (s.wonFrom.length) tiles.push([s.wonFrom[0][1] + '×', 'took it most from', top(s.wonFrom)]);
    if (s.lostTo.length) tiles.push([s.lostTo[0][1] + '×', 'lost it most to', top(s.lostTo)]);
    const across = tiles.length === 4 ? 2 : 3;
    say(...tiles.map(([n, k, sub]) => `${k}: ${n}${sub ? ` (${sub})` : ''}`));
    let rows = '';
    for (let i = 0; i < tiles.length; i += across) rows += `<tr>${Array.from({ length: across }, (_, j) => tiles[i + j]).map(x => `<td width="${Math.floor(100 / across)}%" valign="top" style="padding:16px 12px 6px 0">${x ? `<div class="stat" style="font:bold 38px/1.1 ${SLAB}">${esc(x[0])}</div><div style="font-weight:bold;line-height:1.3">${esc(x[1])}</div><div style="font-size:14px;line-height:1.35;color:${C.soft}">${esc(x[2])}</div>` : ''}</td>`).join('')}</tr>`;
    html += table(rows, 'table-layout:fixed');

    const recent = (l, n) => [l.slice(-n).reverse(), l.length > n ? ', latest 3' : ''];
    const [reigns, someReigns] = recent(s.reigns, 3), [shots, someShots] = recent(s.shots, 3);
    if (reigns.length) html += h3(`Reigns${someReigns}`) + items(reigns.map(r => [`${short(r.from)} to ${r.to ? short(r.to) : 'now'}`, plural(reignNights(r, date), 'night'),
      `${r.wonFrom ? `Beat ${the(r.wonFrom)} ${score(r.wonIn)} to win it. ` : 'Started the season with it as champions. '}${r.defenses.length ? `Defended it against ${list(r.defenses.map(b => the(b.challenger)))}. ` : 'No defenses. '}${r.lostTo ? `Lost it to ${the(r.lostTo)} ${score(r.lostIn)}.` : 'Still holding it.'}`]));
    if (shots.length) html += h3(`Belt challenges${someShots}`) + items(shots.map(b => [`${short(b.game.date)} ${vs(b.game, team)}`, b.changed ? 'Won the belt' : 'Lost', `${score(b.game)}. ${The(b.holder)} were holding it.`]));
    return section(html, C.band);
  }

  function ahead(team, o) {
    if (!t) return '';
    const holds = belt.holder === team;
    let html = h2(holds ? `How ${the(team)} keep it` : `When ${the(team)} can win it`) + p(holds ? `The chance they have the belt when the regular season ends on ${short(belt.lastDate)} is ${pct(o.finishes)}.` : `The chance ${the(team)} win the belt at some point before the regular season ends on ${short(belt.lastDate)} is ${pct(o.winsIt)}. The chance they finish with it is ${pct(o.finishes)}.`, 'font-size:18px');
    if (holds) {
      let q = 1; // chance of getting through the coming defenses in a row
      if (o.defenses.length) html += h3('Next defenses') + items(o.defenses.slice(0, 5).map(d => { q *= d.win; return [`${day(d.game.date)} ${vs(d.game, team)}`, pct(d.win), `${pct(q)} chance this reign survives it`]; }));
      return section(html);
    }
    const ops = o.opportunities;
    if (!ops.length) return section(html + p('They have no games left where they could play for it.'));
    const shot = (title, x, color) => card(color, title, `${day(x.game.date)} ${vs(x.game, team)}`, [`${x.chance >= 0.9995 ? `${The(x.opponent)} have the belt, so this one is definitely for it.` : `Chance ${the(x.opponent)} have the belt by then: ${pct(x.chance)}.`} Chance ${the(team)} win the game: ${pct(x.win)}.`]);
    const second = ops.slice(1).reduce((m, x) => (!m || x.chance > m.chance ? x : m), null);
    html += shot('Earliest chance', ops[0], C.red);
    if (second) html += shot(second.chance > ops[0].chance ? 'Most likely chance' : 'Next best chance', second, C.gold);
    const cell = (x, i, more = '') => `<td align="${i ? 'right' : 'left'}" style="border-bottom:1px solid ${C.line};padding:9px ${i === 3 ? 0 : 8}px 9px 0;font-size:15px;${more}">${esc(x)}</td>`;
    html += h3('Games that could be for the belt') + table(`<tr>${['Game', 'For the belt', `${nick(team)} win`, 'Take the belt'].map((x, i) => cell(x, i, `font-weight:bold;color:${C.soft}`)).join('')}</tr>${ops.slice(0, 5).map(x => {
      const row = [`${day(x.game.date)} ${vs(x.game, team)}`, pct(x.chance), pct(x.win), pct(x.chance * x.win)];
      say(`${row[0]}: ${row[1]} for the belt, ${row[2]} to win, ${row[3]} to take it`);
      return `<tr>${row.map((y, i) => cell(y.replace('under ', '<').replace('over ', '>'), i, i ? 'white-space:nowrap' : '')).join('')}</tr>`;
    }).join('')}`);
    return section(html);
  }

  const teams = {};
  for (const team of Object.keys(season.teams)) {
    const s = teamStats(belt, team, date), o = outlook(season, belt, team, elo), was = outlook(past, beltBefore, team, eloBefore);
    const holds = winner === team, url = `${SITE}/#${team}`;
    let chance = null;
    if (t) {
      const now = holds ? o.finishes : o.winsIt, then = holds ? was.finishes : was.winsIt, to = pct(now), from = pct(then);
      // A team that just lost the belt had nothing to win before, so there is nothing to compare.
      const moved = (bout.holder === team && !holds) || to === from ? '' : `, ${now > then ? 'up' : 'down'} from ${from} before this game`;
      chance = `The chance ${the(team)} ${holds ? 'finish the season with the belt' : `win the belt${loser === team && changed ? ' back' : ''} this season`} is ${to}${moved}.`;
    }
    text = [headline, result];
    if (chance) say(chance);
    const hero = `<tr><td bgcolor="${C.ring}" align="center" style="background:${C.ring};color:#ffffff;padding:26px 0 30px"><h1 class="h1" style="margin:0;padding:0 24px;font:bold 34px/1.1 ${SLAB}">${esc(headline)}</h1>${pictures ? `<div style="margin:16px 0;background-image:${STRAP}">${picture('belt', `The belt: ${The(belt.holder)} have it`, `max-width:${COLUMN}px;margin:0 auto`)}</div>` : ''}<p class="status" style="max-width:${COLUMN}px;margin:12px auto 0;padding:0 24px;font-size:19px;line-height:1.4">${esc(result)}${chance ? `<br>${esc(chance)}` : ''}</p></td></tr>`;
    const body = nextGame() + pathSoFar() + history(team, s) + ahead(team, o);
    const foot = 'You’re getting this because you signed up at playforthebelt.com. Replies aren’t read.';
    say('', `See it all on the site: ${url}`, '', foot, 'Unsubscribe: {{unsubscribe}}');
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(headline)}</title><style>@font-face{font-family:'Alfa Slab One';src:url(${SITE}/fonts/alfa-slab-one.woff2) format('woff2');font-weight:400 900}@font-face{font-family:Archivo;src:url(${SITE}/fonts/archivo.woff2) format('woff2');font-weight:100 900}:root{color-scheme:light only}@media(max-width:560px){.pad{padding:32px 18px!important}.h1{font-size:28px!important}.h2{font-size:28px!important}.status{font-size:17px!important}.corner{padding:18px 14px!important;font-size:14px!important}.nick{font-size:20px!important}.pc{font-size:48px!important}.stat{font-size:31px!important}.big{font-size:22px!important}}</style></head><body style="margin:0;padding:0;background:#ffffff;color:${C.ink}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff"><tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;color:${C.ink};font:16px/1.5 ${SANS}"><tr><td bgcolor="${C.dark}" style="background:${C.dark};padding:14px 24px">${column(table(`<tr><td style="color:#ffffff;font:bold 23px/1.2 ${SLAB}">The NBA Belt</td><td align="right"><a href="${url}" style="display:inline-block;color:#ffffff;border:2px solid #c79a6a;padding:7px 14px;font-weight:bold;text-decoration:none">Open the site</a></td></tr>`))}</td></tr>${hero}${body}<tr><td class="pad" style="border-top:1px solid ${C.line};padding:26px 24px 34px;font-size:14px;color:${C.soft}">${column(`${esc(foot)} <a href="{{unsubscribe}}" style="color:${C.soft}">Unsubscribe</a>`)}</td></tr></table></td></tr></table></body></html>`;
    teams[team] = { name: nick(team), subject: headline, html, text: text.join('\n') };
  }
  return { id: game.id, date, next: t?.next.tip ?? null, teams };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const site = new URL('../site/', import.meta.url), season = JSON.parse(await readFile(new URL('data/season.json', site), 'utf8'));
  const id = replay(season).bouts.at(-1)?.game.id, shots = ['belt', 'path', 'map'].every(n => existsSync(new URL(`email/${id}/${n}.jpg`, site)));
  const u = buildUpdates(season, shots ? `${SITE}/email/${id}` : null);
  await rm(new URL('data/updates/', site), { recursive: true, force: true });
  await writeFile(new URL('data/updates.json', site), JSON.stringify(u && { id: u.id, date: u.date, next: u.next, teams: Object.fromEntries(Object.entries(u.teams).map(([t, x]) => [t, x.name])) }));
  if (u) {
    await mkdir(new URL(`data/updates/${u.id}/`, site), { recursive: true });
    for (const [t, { subject, html, text }] of Object.entries(u.teams)) await writeFile(new URL(`data/updates/${u.id}/${t}.json`, site), JSON.stringify({ subject, html, text }));
  }
  console.log(u ? `Emails for game ${u.id}, ${shots ? 'with' : 'without'} pictures.` : 'No Belt Games yet.');
}
