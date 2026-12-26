import { replay, teamStats, outlook, ratings, reignNights, opponentOf, winnerOf, daysBetween, titleGames, teamForm, homeWinChance, milesBetween } from './belt.js';
import { SCOREBOARD, gameFrom, previewFrom, mergePreview, lineChance } from './espn.js';
import { land, borders, neighbors, cities } from './map.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const fmtDate = (d, o = { month: 'short', day: 'numeric' }) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
const withDay = d => fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' });
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const pct = p => (p >= 0.9995 ? '100%' : p < 0.01 ? '<1%' : p > 0.99 ? '>99%' : Math.round(p * 100) + '%');
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());

let season, belt, elo, today, team, showAll = false, sort = { key: 'nights', dir: -1 };
const cache = new Map();
const look = t => { if (!cache.has(t)) cache.set(t, outlook(season, belt, t, elo)); return cache.get(t); };
const city = t => { const x = season.teams[t]; return t === 'LAL' ? 'LA Lakers' : t === 'LAC' ? 'LA Clippers' : x.city; };
const nick = t => season.teams[t].name;
const full = t => `${season.teams[t].city} ${nick(t)}`;
const the = t => `the ${nick(t)}`;
const The = t => `The ${nick(t)}`;
const vs = (g, t) => `${g.home === t ? 'vs.' : 'at'} ${city(opponentOf(g, t))}`;
const score = g => `${Math.max(g.hs, g.as)}–${Math.min(g.hs, g.as)}`;
const teamBtn = t => `<button type="button" data-team="${esc(t)}">${esc(city(t))}</button>`;

/* ---------- the belt ---------- */

function plateSvg(kind) {
  const main = kind === 'main', R = 100, pts = [];
  const lobes = main ? 16 : 10, n = 240;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = R * (main ? 0.955 : 0.93) + R * (main ? 0.04 : 0.055) * Math.abs(Math.cos((a * lobes) / 2));
    pts.push(`${(r * Math.cos(a)).toFixed(1)},${(r * Math.sin(a)).toFixed(1)}`);
  }
  const studs = main ? Array.from({ length: 32 }, (_, i) => {
    const a = (i / 32) * Math.PI * 2;
    return `<circle cx="${(86 * Math.cos(a)).toFixed(1)}" cy="${(86 * Math.sin(a)).toFixed(1)}" r="${i % 4 ? 1.7 : 3.6}" fill="${i % 4 ? '#7d5410' : i % 8 ? '#1c46b4' : '#d0202b'}" stroke="#7d5410" stroke-width=".8"/>`;
  }).join('') : '';
  // Seams of a basketball, faintly engraved behind the lettering.
  const ball = main ? `<g fill="none" stroke="#a87416" stroke-width="1.6" opacity=".45"><circle r="74"/><path d="M-74 0H74M0-74V74M-52-52Q-14 0-52 52M52-52Q14 0 52 52"/></g>` : '';
  return `<svg viewBox="-102 -102 204 204" aria-hidden="true">
  <polygon points="${pts.join(' ')}" fill="url(#gold)" stroke="#7d5410" stroke-width="2.5"/><circle r="${main ? 78 : 80}" fill="#f6d274" stroke="#7d5410" stroke-width="${main ? 1.5 : 2}"/>${ball}${studs}</svg>`;
}

function drawBelt() {
  const h = belt.holder, now = belt.reigns.at(-1);
  const past = belt.reigns.slice(-3, -1);
  const next = belt.remaining.filter(g => g.home === h || g.away === h).slice(0, 2);
  const side = (t, line, label, far) => `<button type="button" class="plate side${far ? ' far' : ''}" data-team="${esc(t)}" aria-label="${esc(label)}">${plateSvg('side')}<span><b>${esc(t)}</b>${esc(line)}</span></button>`;
  // The gradient lives in its own SVG so it still works when a plate is hidden on phones.
  $('belt').innerHTML = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><linearGradient id="gold" x1="0" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="#ffe9a6"/><stop offset=".45" stop-color="#e8b540"/><stop offset=".7" stop-color="#f7d57c"/><stop offset="1" stop-color="#bb8420"/></linearGradient></defs></svg>` +
    past.map((r, i) => side(r.team, 'lost ' + fmtDate(r.to), `Previous holder: ${full(r.team)}, lost it ${fmtDate(r.to)}`, past.length === 2 && i === 0)).join('') +
    `<button type="button" class="plate main" data-team="${esc(h)}" aria-label="Current holder: ${esc(full(h))}">${plateSvg('main')}<span>${esc(season.teams[h].city)}<b style="${nick(h).length > 9 ? 'font-size:clamp(19px,2.6vw,31px)' : ''}">${esc(nick(h))}</b>since ${fmtDate(now.from)}</span></button>` +
    next.map((g, i) => side(opponentOf(g, h), fmtDate(g.date), `${i ? 'After that' : 'Next challenger'}: ${full(opponentOf(g, h))}, ${fmtDate(g.date)}`, i === 1)).join('');

  const won = now.wonFrom ? `${The(h)} took it from ${the(now.wonFrom)} on ${fmtDate(now.from)}` : `${The(h)} have had it since opening night`;
  $('status').textContent = won + (now.defenses.length ? ` and have defended it ${plural(now.defenses.length, 'time')}. ` : '. ') +
    (next.length ? '' : 'The regular season is over, so they keep it.');
}

/* ---------- next Belt Game ---------- */

const list = a => a.join(', ').replace(/, ([^,]*)$/, ' and $1');
const signed = n => (n > 0 ? '+' + n : n === 0 ? 'Even' : String(n).replace('-', '−'));
const when = g => new Date(g.tip).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });

function tvText(p, g) {
  const tv = p?.tv, all = tv ? [...tv.national, ...tv.home, ...tv.away] : [];
  if (!all.length) return '<b>TV not announced yet</b>';
  if (tv.national.length) return `<b>On national TV: ${esc(list(tv.national))}</b>`;
  const local = [[g.home, tv.home], [g.away, tv.away]].filter(x => x[1].length).map(([t, n]) => `${list(n)} (${city(t)})`);
  return `<b>Not on national TV.</b> Local: ${esc(local.join(', '))}`;
}

function drawBout() {
  const t = titleGames(belt);
  $('bout').hidden = !t;
  document.querySelector('#menu a[href="#bout"]').hidden = !t;
  if (!t) return;
  const { next: g, challenger: c } = t, h = belt.holder, p = season.preview?.[g.id], odds = p?.odds;
  const homeP = homeWinChance(g, elo), keep = g.home === h ? homeP : 1 - homeP;
  // Round once so the two sides always add up to 100%.
  const kp = Math.min(99, Math.max(1, Math.round(keep * 100)));
  $('bout-when').textContent = `${when(g)}${p?.venue ? `, at ${p.venue} in ${p.city}` : `, in ${city(g.home)}`}`;
  $('bout-tv').innerHTML = tvText(p, g);
  $('bout-live').hidden = !p?.live;
  if (p?.live) $('bout-live').textContent = `Live, ${p.live.clock}: ${nick(g.away)} ${p.live.away}, ${nick(g.home)} ${p.live.home}`;

  const F = { [h]: teamForm(season, h), [c]: teamForm(season, c) };
  const corner = (tm, role, n, verb) => `<div class="corner"><p>${role}</p><button type="button" data-team="${esc(tm)}">${esc(nick(tm))}</button><p>${esc(city(tm))}, ${F[tm].record}</p><p class="pc">${n}%</p><p>${verb}</p></div>`;
  $('corners').innerHTML = corner(h, 'Has the belt', kp, 'chance to keep it') + corner(c, 'Challenger', 100 - kp, 'chance to take it');
  $('odds-bar').innerHTML = `<i style="width:${kp}%"></i><i style="width:${100 - kp}%"></i>`;
  $('bout-source').textContent = g.line != null
    ? `Chances ${p?.live ? 'before tipoff, ' : ''}from the ${odds.book} moneyline, with the bookmaker’s cut taken out.`
    : 'Chances from this site’s team ratings. They’ll switch to the betting line once one is posted.';

  const S = { [h]: teamStats(belt, h, today), [c]: teamStats(belt, c, today) };
  const rows = [
    ['Record', x => F[x].record],
    ['At home / away', x => `${F[x].home} / ${F[x].away}`],
    ['Last 10', x => F[x].last10],
    ['Streak', x => F[x].streak],
    ['Points scored', x => F[x].scored.toFixed(1)],
    ['Points allowed', x => F[x].allowed.toFixed(1)],
    ['Nights with the belt', x => S[x].nights],
    ['Challenges won', x => `${S[x].shotsWon} of ${S[x].shots.length}`],
  ];
  $('versus').innerHTML = `<thead><tr><th scope="col">${esc(nick(h))}</th><td></td><th scope="col">${esc(nick(c))}</th></tr></thead><tbody>${rows.map(([l, f]) => `<tr><td>${esc(f(h))}</td><th scope="row">${l}</th><td>${esc(f(c))}</td></tr>`).join('')}</tbody>`;

  if (odds) {
    const side = x => (x === g.home ? 'home' : 'away');
    const ml = x => (odds[side(x)] == null ? 'Not posted' : signed(odds[side(x)]));
    const sp = x => (odds.spread == null ? 'Not posted' : odds.spread === 0 ? 'Pick’em' : signed(x === g.home ? odds.spread : -odds.spread));
    $('lines').innerHTML = `<table class="versus"><thead><tr><th scope="col">${esc(nick(h))}</th><td></td><th scope="col">${esc(nick(c))}</th></tr></thead><tbody>
      <tr><td>${esc(ml(h))}</td><th scope="row">Moneyline</th><td>${esc(ml(c))}</td></tr>
      <tr><td>${esc(sp(h))}</td><th scope="row">Spread</th><td>${esc(sp(c))}</td></tr>
      <tr><td colspan="3">${odds.total == null ? 'Over/under not posted' : `Over/under ${esc(odds.total)}`}</td></tr></tbody></table><p class="note" style="margin-top:8px">Lines from ${esc(odds.book)}, via ESPN.</p>`;
  } else {
    $('lines').innerHTML = '<p>No line yet. The moneyline, spread and over/under usually show up on game day, and this page picks them up on its own.</p>';
  }

  const met = season.games.filter(x => x.hs != null && [x.home, x.away].includes(h) && [x.home, x.away].includes(c));
  $('met').innerHTML = met.length ? `<ol class="list">${met.map(x => `<li><strong><b>${fmtDate(x.date)}: ${esc(The(winnerOf(x)))} won ${score(x)}</b></strong><span>In ${esc(city(x.home))}${belt.bouts.some(b => b.game === x) ? ', for the belt' : ''}</span></li>`).join('')}</ol>` : '<p>This is their first meeting.</p>';

  const branch = [[h, t.ifKept, kp, 'keep it'], [c, t.ifTaken, 100 - kp, 'take it']].filter(b => b[1]).sort((a, b) => b[2] - a[2]);
  const tvShort = x => tvText(season.preview?.[x.id], x);
  if (branch.length === 2 && branch[0][1] === branch[1][1]) {
    $('after-h').textContent = 'The Belt Game after that';
    $('after').innerHTML = `<div class="card"><p>They play again next, so this one’s for the belt whoever wins:</p><p class="big">${esc(withDay(branch[0][1].date))} in ${esc(city(branch[0][1].home))}</p><p>${tvShort(branch[0][1])}</p></div>`;
  } else {
    $('after-h').textContent = branch.length ? 'The Belt Game after that' : '';
    $('after').innerHTML = branch.map(([w, x, n, verb], i) => `<div class="card${i ? ' alt' : ''}"><h3>${i ? 'Otherwise' : 'Most likely'}, ${n}%</h3><p class="big">${esc(nick(x.away))} at ${esc(nick(x.home))}, ${esc(withDay(x.date))}</p><p>If ${esc(the(w))} ${verb}. ${tvShort(x)}</p></div>`).join('');
  }
}

/* ---------- timeline ---------- */

const chartEnd = () => (belt.remaining.length ? (today > belt.bouts.at(-1)?.game.date ? today : belt.bouts.at(-1)?.game.date ?? today) : belt.lastDate);

function drawPath() {
  const start = belt.games[0].date, end = chartEnd();
  const lanes = [...new Set(belt.reigns.map(r => r.team))];
  const challengers = new Set(belt.bouts.map(b => b.challenger).filter(t => !lanes.includes(t)));
  const holders = lanes.length;
  if (!lanes.includes(team)) lanes.push(team);
  const days = Math.max(1, daysBetween(start, end));
  const LH = 34, NAME = 116, PAD = 16, TOP = 26;
  const W = Math.max($('chart').clientWidth - NAME, globalThis.BELT_FIT ? 0 : days * 11 + PAD * 2); // BELT_FIT: see scripts/pictures.mjs
  const H = TOP + lanes.length * LH + 8;
  const x = d => PAD + (daysBetween(start, d) / days) * (W - PAD * 2);
  const y = t => TOP + lanes.indexOf(t) * LH + LH / 2;

  let s = `<rect class="row" x="0" y="${y(team) - LH / 2}" width="${W}" height="${LH}"/>`;
  let lastX = -99;
  for (let i = 0; i <= days; i++) {
    const d = new Date(Date.parse(start) + i * 864e5).toISOString().slice(0, 10);
    const first = d.endsWith('-01');
    if (i && !first) continue;
    if (x(d) - lastX > 52 || first) s += `<text x="${x(d)}" y="14">${fmtDate(d)}</text>`;
    s += `<line class="wk" x1="${x(d)}" x2="${x(d)}" y1="${TOP - 5}" y2="${H}"/>`;
    lastX = x(d);
  }
  for (const t of lanes) s += `<line class="lane" x1="0" x2="${W}" y1="${y(t)}" y2="${y(t)}"/>`;
  for (const r of belt.reigns) if (r.lostTo) s += `<line class="hop" x1="${x(r.to)}" x2="${x(r.to)}" y1="${y(r.team)}" y2="${y(r.lostTo)}"/>`;
  belt.reigns.forEach((r, i) => {
    const to = r.to ?? end;
    s += `<line class="reign${r.team === team ? ' on' : ''}" x1="${x(r.from)}" x2="${x(to)}" y1="${y(r.team)}" y2="${y(r.team)}"/>`;
    for (const b of r.defenses) s += `<circle class="def" cx="${x(b.game.date)}" cy="${y(r.team)}" r="2.6"/>`;
    s += `<circle class="gold" cx="${x(r.from)}" cy="${y(r.team)}" r="7"/>`;
  });
  for (const b of belt.bouts) if (b.challenger === team && !b.changed) {
    const cx = x(b.game.date), cy = y(team);
    s += `<path class="miss" d="M${cx - 5} ${cy - 5}l10 10m0-10l-10 10"/>`;
  }
  // Hover targets sit on top and are larger than the marks.
  belt.reigns.forEach((r, i) => {
    const a = x(r.from) - 9, b = x(r.to ?? end) + 9;
    s += `<rect class="hit" data-reign="${i}" x="${a}" y="${y(r.team) - LH / 2}" width="${b - a}" height="${LH}"/>`;
  });
  belt.bouts.forEach((b, i) => {
    if (b.challenger === team && !b.changed) s += `<rect class="hit" data-bout="${i}" x="${x(b.game.date) - 12}" y="${y(team) - LH / 2}" width="24" height="${LH}"/>`;
  });
  const names = lanes.map(t => `<text class="lab${t === team ? ' sel' : ''}" data-team="${t}" x="0" y="${y(t) + 4.5}">${esc(city(t))}</text>`).join('');
  $('chart').innerHTML = `<svg class="names" width="${NAME}" height="${H}" aria-hidden="true"><rect class="row" x="0" y="${y(team) - LH / 2}" width="${NAME}" height="${LH}"/>${names}</svg><svg width="${W}" height="${H}" aria-hidden="true">${s}</svg>`;

  const changes = belt.reigns.length - 1;
  const longest = belt.reigns.reduce((m, r) => (reignNights(r, today) > reignNights(m, today) ? r : m));
  $('path-lede').textContent = `${plural(belt.bouts.length, 'Belt Game')}, ${plural(changes, 'belt change')}, ${plural(holders, 'different holder')}. ` +
    `The longest reign is ${the(longest.team)}’${nick(longest.team).endsWith('s') ? '' : 's'} ${plural(reignNights(longest, today), 'night')} starting ${fmtDate(longest.from)}. ` +
    `${plural(challengers.size, 'team')} challenged and lost; ${plural(30 - holders - challengers.size, 'team')} ${30 - holders - challengers.size === 1 ? 'hasn’t' : 'haven’t'} challenged yet.`;
  const ic = b => `<svg width="22" height="16" viewBox="0 0 22 16" aria-hidden="true">${b}</svg>`;
  $('key').innerHTML = `<span>${ic('<circle class="gold" cx="11" cy="8" r="6.5"/>')}Won the belt</span>
    <span>${ic('<line class="reign" x1="6" x2="16" y1="8" y2="8"/><circle class="def" cx="11" cy="8" r="2.6"/>')}Holding it (each dot is a defense)</span>
    <span>${ic('<line class="reign on" x1="6" x2="16" y1="8" y2="8"/>')}${esc(nick(team))} holding it</span>
    <span>${ic('<path class="miss" d="M6 3l10 10m0-10l-10 10"/>')}${esc(nick(team))} lost a challenge</span>`;
}

function reignText(r) {
  const n = plural(reignNights(r, today), 'night');
  return `<b>${esc(full(r.team))}</b><br>${fmtDate(r.from)} to ${r.to ? fmtDate(r.to) : 'now'}, ${n}<br>` +
    (r.wonFrom ? `Beat ${esc(the(r.wonFrom))} ${score(r.wonIn)}` : 'Started with it as champions') + `<br>${plural(r.defenses.length, 'defense')}` +
    (r.lostTo ? `<br>Lost to ${esc(the(r.lostTo))} ${score(r.lostIn)}` : '');
}

function drawLog() {
  $('log').innerHTML = `<thead><tr><th>Date</th><th>Holder</th><th>Challenger</th><th>Result</th></tr></thead><tbody>` +
    [...belt.bouts].reverse().map(b => `<tr class="${b.holder === team || b.challenger === team ? 'on' : ''}"><td>${withDay(b.game.date)}</td><td>${teamBtn(b.holder)}</td><td>${teamBtn(b.challenger)}</td><td>${b.changed ? `<b>${esc(city(b.winner))} takes it</b>` : 'Defended'}, ${score(b.game)}</td></tr>`).join('') + '</tbody>';
}

/* ---------- map ---------- */

// Where the map is in the season, counted in reigns. 3.4 is partway from the fourth reign to the fifth; null is the latest.
let step = null, playing = false, frame = 0, mapBase = '';
const TRAVEL = 0.68; // share of each step spent moving; the rest is the new holder's circle growing
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = t => t * t * (3 - 2 * t);
// Which side of its circle each label sits on, so neighbors don't collide.
const LABEL = { NYK: 'tr', BKN: 'r', PHI: 'r', WAS: 'b', BOS: 'r', CHA: 'r', MIA: 'r', ORL: 'r', TOR: 't', CLE: 'b', DET: 'l', ATL: 'b', IND: 'b', LAL: 't', LAC: 'b', SAC: 't', MIL: 't' };
const miles = (a, b) => milesBetween(cities[a], cities[b]);

function drawMap() {
  const all = belt.reigns, last = all.length - 1, spot = Math.min(step ?? last, last);
  // `at` is the reign being shown or arriving, `gone` how far the belt has traveled to it, `grown` how much of it has passed.
  const at = Math.ceil(spot - 1e-6), part = at - spot > 1e-6 ? 1 - (at - spot) : 1;
  const gone = ease(Math.min(1, part / TRAVEL)), grown = Math.max(0, (part - TRAVEL) / (1 - TRAVEL)), moving = gone < 1;
  const seen = all.slice(0, moving ? at : at + 1), now = all[at];
  const nights = r => reignNights(r, today);
  const sum = new Map();
  seen.forEach((r, i) => { const s = sum.get(r.team) ?? { nights: 0, times: 0 }; s.nights += nights(r) * (i === at ? grown : 1); s.times++; sum.set(r.team, s); });

  // Frame every city the belt has reached this season, whatever step is showing, so the map holds still.
  const W = $('map').clientWidth, small = W < 620, H = Math.round(small ? W * 1.12 : Math.min(660, W * 0.62));
  const held = [...new Set(all.map(r => r.team))], pts = held.map(t => cities[t].at);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const padX = small ? 60 : 130, padY = small ? 34 : 56;
  const k = Math.min((W - 2 * padX) / Math.max(200, x1 - x0), (H - 2 * padY) / Math.max(200, y1 - y0));
  const ox = W / 2 - (k * (x0 + x1)) / 2, oy = H / 2 - (k * (y0 + y1)) / 2;
  const pos = t => {
    const [x, y] = cities[t].at, n = { NYK: [-3, -4], BKN: [6, 6], LAL: [4, -5], LAC: [-4, 6] }[t] ?? [0, 0];
    return [ox + x * k + n[0], oy + y * k + n[1]];
  };
  const most = Math.max(1, ...held.map(t => all.filter(r => r.team === t).reduce((n, r) => n + nights(r), 0)));
  const lo = small ? 8 : 10, hi = small ? 17 : 27;
  const radius = t => {
    const full = Math.sqrt(lo * lo + (hi * hi - lo * lo) * (sum.get(t).nights / most));
    // A first-time holder's circle opens up from its dot.
    return t === now.team && !moving && sum.get(t).times === 1 ? 3 + (full - 3) * Math.min(1, grown * 2.5) : full;
  };

  // One curve per direction between two cities; it gets thicker each time the belt makes that trip.
  const trips = new Map();
  seen.forEach((r, i) => { if (r.wonFrom) { const id = r.wonFrom + r.team; const x = trips.get(id) ?? { from: r.wonFrom, to: r.team, on: [] }; x.on.push(i); trips.set(id, x); } });
  const curve = (from, to) => {
    const [ax, ay] = pos(from), [bx, by] = pos(to), dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
    const bend = Math.max(10, len * 0.2), cx = (ax + bx) / 2 - (dy / len) * bend, cy = (ay + by) / 2 + (dx / len) * bend;
    return { ax, ay, bx, by, cx, cy, dx, dy };
  };
  let lines = '';
  for (const x of trips.values()) {
    const { ax, ay, bx, by, cx, cy, dx, dy } = curve(x.from, x.to);
    // The arrowhead sits at the middle of the curve and points the way the belt went.
    const mx = (ax + 2 * cx + bx) / 4, my = (ay + 2 * cy + by) / 4, ang = (Math.atan2(dy, dx) * 180) / Math.PI;
    const cur = step != null && !moving && x.on.includes(at), w = 1.6 + 1.6 * (x.on.length - 1), a = 4 + w;
    const d = `M${ax.toFixed(1)} ${ay.toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`;
    lines += `<g class="trip${cur ? ' now' : ''}"><path d="${d}" stroke-width="${cur ? w + 1.5 : w}"/><path class="head" transform="translate(${mx.toFixed(1)} ${my.toFixed(1)}) rotate(${ang.toFixed(1)})" d="M${a} 0L${-a * 0.7} ${-a * 0.75}V${a * 0.75}z"/><path class="hit trip-hit" data-trip="${x.on.join(' ')}" d="${d}"/></g>`;
  }

  let traveler = '';
  if (moving) {
    // The part of the curve covered so far, with the belt at its tip.
    const { ax, ay, bx, by, cx, cy } = curve(now.wonFrom, now.team), t = gone, mix = (a, b) => a + (b - a) * t;
    const qx = mix(ax, cx), qy = mix(ay, cy), px = mix(qx, mix(cx, bx)), py = mix(qy, mix(cy, by)), z = small ? 0.8 : 1.1;
    lines += `<g class="trip now"><path stroke-width="3.5" d="M${ax.toFixed(1)} ${ay.toFixed(1)}Q${qx.toFixed(1)} ${qy.toFixed(1)} ${px.toFixed(1)} ${py.toFixed(1)}"/></g>`;
    traveler = `<g class="traveler" transform="translate(${px.toFixed(1)} ${py.toFixed(1)}) scale(${z})"><rect x="-23" y="-6" width="46" height="12" rx="3"/><circle cx="-15" r="5"/><circle cx="15" r="5"/><circle r="10"/></g>`;
  }

  let dots = '';
  for (const t of Object.keys(cities)) if (!sum.has(t)) {
    const [x, y] = pos(t);
    dots += `<circle class="spot${t === team ? ' on' : ''}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${t === team ? 5 : 3}"/><circle class="hit" data-spot="${t}" data-team="${t}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9"/>`;
  }
  let labels = '';
  for (const t of [...sum.keys()].sort((a, b) => radius(b) - radius(a))) {
    const [x, y] = pos(t), r = radius(t), s = sum.get(t), side = LABEL[t] ?? 'l';
    dots += `<g class="city${t === team ? ' on' : ''}">${t === now.team && !moving ? `<circle class="has" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(r + 4).toFixed(1)}"/>` : ''}<circle class="held" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}"/><text x="${x.toFixed(1)}" y="${(y + 4.6).toFixed(1)}" text-anchor="middle">${s.times}</text></g><circle class="hit" data-city="${t}" data-team="${t}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${Math.max(r, 12).toFixed(1)}"/>`;
    const gap = r + (t === now.team && !moving ? 9 : 6), lines2 = small ? [t] : [city(t), plural(Math.round(s.nights), 'night')];
    const right = side === 'r' || side === 'tr', tx = right ? x + gap : side === 'l' ? x - gap : x, anchor = right ? 'start' : side === 'l' ? 'end' : 'middle';
    const ty = side === 't' ? y - gap - (lines2.length - 1) * 15 : side === 'b' ? y + gap + 11 : y + 4.5 - (lines2.length - 1) * 7.5 - (side === 'tr' ? 10 : 0);
    labels += `<text class="name${t === team ? ' on' : ''}" x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}">${lines2.map((l, i) => `<tspan x="${tx.toFixed(1)}" dy="${i ? 15 : 0}"${i ? ' class="sub"' : ''}>${esc(l)}</tspan>`).join('')}</text>`;
  }
  // The outlines are heavy and hold still, so only redraw them when the frame changes.
  const place = `translate(${ox.toFixed(1)} ${oy.toFixed(1)}) scale(${k.toFixed(4)})`, base = `${W} ${H} ${place}`;
  if (base !== mapBase) {
    mapBase = base;
    $('map').innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of the belt’s path between team cities. The same handoffs are listed in Every Belt Game above."><g transform="${place}"><path class="abroad" d="${neighbors}"/><path class="land" d="${land}"/><path class="border" d="${borders}"/></g><g id="map-live"></g></svg>`;
  }
  $('map-live').innerHTML = lines + dots + labels + traveler;

  const far = seen.reduce((n, r) => n + (r.wonFrom ? miles(r.wonFrom, r.team) : 0), 0) + (moving ? gone * miles(now.wonFrom, now.team) : 0);
  const total = all.reduce((n, r) => n + (r.wonFrom ? miles(r.wonFrom, r.team) : 0), 0);
  const hops = all.filter(r => r.wonFrom).sort((a, b) => miles(b.wonFrom, b.team) - miles(a.wonFrom, a.team));
  const round = n => (Math.round(n / 10) * 10).toLocaleString('en-US');
  $('map-lede').textContent = hops.length ? `Measured from team city to team city, the belt has gone about ${round(total)} miles this season. Its longest trip was ${city(hops[0].wonFrom)} to ${city(hops[0].team)}, about ${round(miles(hops[0].wonFrom, hops[0].team))} miles.` : 'The belt hasn’t left home yet this season.';
  $('step').max = last; $('step').value = spot;
  const text = `${fmtDate(now.from)}: ${now.wonFrom ? `${The(now.team)} take it from ${the(now.wonFrom)}` : `${The(now.team)} start with it as champions`}, and ${now.to ? `keep it ${plural(nights(now), 'night')}` : `still have it after ${plural(nights(now), 'night')}`}. About ${round(far)} miles so far.`;
  $('step-text').textContent = text;
  if (!moving) $('step').setAttribute('aria-valuetext', text);
  $('play').textContent = playing ? 'Pause' : 'Play the path';
}

function stopMap() { cancelAnimationFrame(frame); clearTimeout(frame); playing = false; }

/** Glide to a point in the season, `pace` milliseconds per reign. */
function glide(to, pace, done) {
  cancelAnimationFrame(frame);
  if (calm()) { step = to; drawMap(); done?.(); return; }
  let before = performance.now();
  const tick = t => {
    const by = Math.min(t - before, 100) / pace, gap = to - step;
    before = t;
    step = Math.abs(gap) <= by ? to : step + Math.sign(gap) * by;
    if (step === to) { drawMap(); done?.(); } else { drawMap(); frame = requestAnimationFrame(tick); }
  };
  frame = requestAnimationFrame(tick);
}

function play() {
  const last = belt.reigns.length - 1;
  playing = true;
  const finish = () => { playing = false; drawMap(); };
  if (step == null || step >= last) step = 0;
  drawMap();
  if (!last) return finish();
  if (!calm()) return glide(last, 1500, finish);
  // With reduced motion, show one handoff at a time instead.
  const next = () => { step = Math.floor(step) + 1; if (step >= last) return finish(); drawMap(); frame = setTimeout(next, 1300); };
  frame = setTimeout(next, 1300);
}

function wireMap() {
  const ic = (w, b) => `<svg width="${w}" height="20" viewBox="0 0 ${w} 20" aria-hidden="true">${b}</svg>`;
  $('map-key').innerHTML = `<span class="city">${ic(20, '<circle class="held" cx="10" cy="10" r="9"/><text x="10" y="14.5" text-anchor="middle">3</text>')}Times they’ve had the belt</span>
    <span class="city">${ic(46, '<circle class="held" cx="7" cy="10" r="5"/><circle class="held" cx="31" cy="10" r="9.5"/>')}Bigger circle, more nights</span>
    <span class="trip">${ic(34, '<path d="M1 14Q17 2 33 14" stroke-width="1.6"/><path class="head" d="M23 8L14 3.5V12.5z"/>')}Belt changed hands (thicker if it happened again)</span>
    <span class="city">${ic(22, '<circle class="has" cx="11" cy="10" r="8.5"/>')}Has it at this point</span>`;
  const slider = $('step');
  slider.addEventListener('input', () => { stopMap(); step = Number(slider.value); drawMap(); });
  // Letting go mid-trip finishes the nearest one.
  slider.addEventListener('change', () => { if (step != null && step % 1) glide(Math.round(step), 700); });
  slider.addEventListener('keydown', e => {
    const last = belt.reigns.length - 1, here = step ?? last;
    const to = { ArrowRight: Math.floor(here) + 1, ArrowUp: Math.floor(here) + 1, ArrowLeft: Math.ceil(here) - 1, ArrowDown: Math.ceil(here) - 1, PageUp: Math.floor(here) + 4, PageDown: Math.ceil(here) - 4, Home: 0, End: last }[e.key];
    if (to == null) return;
    e.preventDefault();
    stopMap();
    const end = Math.max(0, Math.min(last, to));
    step = here;
    if (Math.abs(end - here) <= 1) glide(end, 900); else { step = end; drawMap(); }
  });
  $('play').addEventListener('click', () => { if (playing) { stopMap(); drawMap(); } else { stopMap(); play(); } });
}

/* ---------- selected team ---------- */

function drawTeam() {
  const s = teamStats(belt, team, today), T = The(team);
  $('team-h').textContent = full(team);
  $('team').value = team;
  if (!signupTouched) $('signup-team').value = team;
  $('team-emails').textContent = `Email me ${nick(team)} updates`;
  $('menu-team').textContent = `${nick(team)} history`;
  $('menu-next').textContent = belt.holder === team ? `How ${the(team)} keep it` : `When ${the(team)} can win it`;
  let l;
  if (s.isHolder) l = `${T} have the belt right now. This is ${s.reigns.length === 1 ? 'their first reign' : `reign number ${s.reigns.length}`} of the season.`;
  else if (s.reigns.length) l = `${T} last held the belt on ${fmtDate(s.reigns.at(-1).to)}, ${plural(s.nightsSince, 'night')} ago, when ${the(s.reigns.at(-1).lostTo)} took it.`;
  else if (s.shots.length) l = `${T} have challenged for the belt ${s.shots.length === 1 ? 'once' : `${s.shots.length} times`} this season and haven’t won it yet.`;
  else l = `${T} haven’t held the belt or played for it this season.`;
  $('team-lede').textContent = l;

  const total = Math.max(1, daysBetween(belt.games[0].date, chartEnd()));
  const top = list => list.length ? list.filter(x => x[1] === list[0][1]).map(x => nick(x[0])).join(', ') : '';
  const tiles = [
    [s.nights, 'nights held', s.nights ? `${pct(s.nights / total)} of the season so far` : ''],
    [s.reigns.length, s.reigns.length === 1 ? 'reign' : 'reigns', s.reigns.length ? `longest ${plural(s.longest, 'night')}` : ''],
    [s.defenses, s.defenses === 1 ? 'successful defense' : 'successful defenses', s.defenses ? `most in one reign: ${s.mostDefenses}` : ''],
    [`${s.shotsWon}/${s.shots.length}`, 'challenges won', s.shots.length > s.shotsWon ? `${s.shots.length - s.shotsWon} lost` : ''],
  ];
  if (s.wonFrom.length) tiles.push([s.wonFrom[0][1] + '×', 'took it most from', top(s.wonFrom)]);
  if (s.lostTo.length) tiles.push([s.lostTo[0][1] + '×', 'lost it most to', top(s.lostTo)]);
  $('tape').innerHTML = tiles.map(([n, k, sub]) => `<div><dt>${esc(k)}${sub ? `<small>${esc(sub)}</small>` : ''}</dt><dd>${esc(n)}</dd></div>`).join('');

  $('reigns').innerHTML = s.reigns.length ? `<ol class="list">${[...s.reigns].reverse().map(r => `<li><strong><b>${fmtDate(r.from)} to ${r.to ? fmtDate(r.to) : 'now'}</b><b>${plural(reignNights(r, today), 'night')}</b></strong><span>${
    r.wonFrom ? `Beat ${esc(the(r.wonFrom))} ${score(r.wonIn)} to win it. ` : 'Started the season with it as champions. '}${
    r.defenses.length ? `Defended it against ${esc(r.defenses.map(b => the(b.challenger)).join(', ').replace(/, ([^,]*)$/, ' and $1'))}. ` : 'No defenses. '}${
    r.lostTo ? `Lost it to ${esc(the(r.lostTo))} ${score(r.lostIn)}.` : 'Still holding it.'}</span></li>`).join('')}</ol>` : '<p class="note">No reigns yet this season.</p>';
  $('shots').innerHTML = s.shots.length ? `<ol class="list">${[...s.shots].reverse().map(b => `<li><strong><b>${fmtDate(b.game.date)} ${esc(vs(b.game, team))}</b><b>${b.changed ? 'Won the belt' : 'Lost'}</b></strong><span>${score(b.game)}. ${esc(The(b.holder))} were holding it.</span></li>`).join('')}</ol>` : '<p class="note">They haven’t played the belt holder yet.</p>';
}

/* ---------- what's next ---------- */

function routeHtml(o) {
  const steps = [];
  let holds = 0;
  const flush = (h, before) => { if (holds) { steps.push(`${The(h)} defend it ${holds === 1 ? 'once' : holds === 2 ? 'twice' : `${holds} times`}${before}`); holds = 0; } };
  for (const b of o.route) {
    if (!b.changed) { holds++; continue; }
    flush(b.holder, '.');
    steps.push(`${The(b.winner)} beat ${the(b.holder)} on ${withDay(b.game.date)}.`);
  }
  flush(o.opponent, ' and still have it.');
  steps.push(`${The(team)} beat ${the(o.opponent)} on ${withDay(o.game.date)} and take the belt.`);
  if (steps.length > 6) return '<p class="note" style="margin-top:12px">The belt could get there many ways, and no single route stands out this far ahead.</p>';
  return `<h4>Likeliest route</h4><ol class="route">${steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol>`;
}

function card(title, o, alt) {
  return `<div class="card${alt ? ' alt' : ''}"><h3>${esc(title)}</h3><p class="big">${esc(withDay(o.game.date))} ${esc(vs(o.game, team))}</p>
    <p>${o.chance >= 0.9995 ? `${esc(The(o.opponent))} have the belt, so this one is definitely for it.` : `Chance ${esc(the(o.opponent))} have the belt by then: ${pct(o.chance)}.`} Chance ${esc(the(team))} win the game: ${pct(o.win)}.</p>${routeHtml(o)}</div>`;
}

function drawNext() {
  const o = look(team), isHolder = belt.holder === team, ops = o.opportunities;
  $('next-h').textContent = isHolder ? `How ${the(team)} keep it, or get it back` : `When ${the(team)} can win it`;
  const none = !ops.length;
  for (const id of ['bars-h', 'bars-note', 'bars', 'future']) $(id).hidden = none;
  let l;
  if (isHolder && o.defenses.length) {
    const d = o.defenses[0];
    l = `The next defense is ${withDay(d.game.date)} ${vs(d.game, team)}, and the chance ${the(team)} win it is ${pct(d.win)}. The chance they have the belt when the regular season ends is ${pct(o.finishes)}.`;
  } else if (none) l = `There are no games left where ${the(team)} could play for the belt this season.`;
  else l = `The chance ${the(team)} win the belt at some point before the regular season ends on ${fmtDate(belt.lastDate)} is ${pct(o.winsIt)}. The chance they finish with it is ${pct(o.finishes)}.`;
  $('next-lede').textContent = l;

  let cards = '';
  if (isHolder && o.defenses.length) {
    let p = 1; // chance of getting through the coming defenses in a row
    cards += `<div class="card"><h3>Next defenses</h3><ol class="list" style="margin-top:12px">${o.defenses.slice(0, 5).map(d => { p *= d.win; return `<li><strong><b>${esc(withDay(d.game.date))} ${esc(vs(d.game, team))}</b><b>${pct(d.win)}</b></strong><span>${pct(p)} chance this reign survives it</span></li>`; }).join('')}</ol></div>`;
  }
  if (!none) {
    cards += card(isHolder ? 'Earliest chance to win it back' : 'Earliest chance', o.earliest, isHolder);
    const second = ops.slice(1).reduce((m, x) => (!m || x.chance > m.chance ? x : m), null);
    if (second && !isHolder) cards += card(second.chance > o.earliest.chance ? 'Most likely chance' : 'Next best chance', second, true);
  }
  $('cards').innerHTML = cards;
  if (none) { $('more').hidden = true; $('bars').innerHTML = ''; return; }

  $('bars-h').textContent = 'Every game that could be for the belt';
  $('bars-note').textContent = `How likely it is that the opponent has the belt when they play ${the(team)}.`;
  drawBars(ops);
  const rows = showAll ? ops : ops.slice(0, 10);
  $('future').innerHTML = `<thead><tr><th class="name">Game</th><th class="n">For the belt</th><th class="n">${esc(nick(team))} win</th><th class="n">Take the belt</th></tr></thead><tbody>${rows.map(p => `<tr><td class="name">${withDay(p.game.date)} ${esc(vs(p.game, team))}</td><td class="n">${pct(p.chance)}</td><td class="n">${pct(p.win)}</td><td class="n">${pct(p.chance * p.win)}</td></tr>`).join('')}</tbody>`;
  $('more').hidden = ops.length <= 10;
  $('more').textContent = showAll ? 'Show the next 10' : `Show all ${ops.length} games`;
}

function drawBars(ops) {
  const W = $('bars').clientWidth, H = 190, L = 42, B = 26, T = 10;
  const start = today < ops[0].game.date ? today : ops[0].game.date, days = Math.max(1, daysBetween(start, belt.lastDate));
  const max = Math.max(0.05, ...ops.map(o => o.chance));
  const step = max > 0.5 ? 0.25 : max > 0.2 ? 0.1 : max > 0.1 ? 0.05 : 0.02;
  const top = Math.ceil(max / step - 1e-9) * step;
  const x = d => L + 8 + (daysBetween(start, d) / days) * (W - L - 20);
  const y = p => T + (1 - p / top) * (H - T - B);
  const bw = Math.max(3, Math.min(12, (W - L) / days * 1.3));
  let s = '';
  for (let p = 0; p <= top + 1e-9; p += step) s += `<line class="grid" x1="${L}" x2="${W}" y1="${y(p)}" y2="${y(p)}"/><text x="${L - 8}" y="${y(p) + 4}" text-anchor="end">${Math.round(p * 100)}%</text>`;
  for (let i = 0; i <= days; i++) {
    const d = new Date(Date.parse(start) + i * 864e5).toISOString().slice(0, 10);
    if (d.endsWith('-01')) s += `<text x="${x(d)}" y="${H - 6}">${fmtDate(d, { month: 'short' })}</text>`;
  }
  ops.forEach((o, i) => {
    const cx = x(o.game.date), yy = Math.min(y(o.chance), y(0) - 2), h = y(0) - yy, r = Math.min(3, bw / 2, h);
    s += `<path class="bar" data-i="${i}" d="M${cx - bw / 2} ${y(0)}v${-(h - r)}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}v${h - r}z"/>
      <rect class="hit" data-op="${i}" x="${cx - Math.max(bw, 9) / 2}" y="${T}" width="${Math.max(bw, 9)}" height="${H - T - B}"/>`;
  });
  $('bars').innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" aria-hidden="true">${s}</svg>`;
}

/* ---------- league table ---------- */

const COLS = [
  ['name', 'Team'], ['nights', 'Nights held'], ['reigns', 'Reigns'], ['defenses', 'Defenses'],
  ['shots', 'Belt challenges'], ['next', 'Earliest chance'], ['odds', 'Win it by season’s end'],
];
let allRows;
function drawAll() {
  allRows ??= Object.keys(season.teams).map(t => {
    const s = teamStats(belt, t, today), o = look(t), d = o.defenses[0];
    return { t, name: city(t), nights: s.nights, reigns: s.reigns.length, defenses: s.defenses, shots: s.shots.length, won: s.shotsWon, holder: s.isHolder,
      next: s.isHolder ? '' : o.earliest?.game.date ?? '9999', opp: o.earliest, odds: s.isHolder ? 2 : o.winsIt, def: d };
  });
  const { key, dir } = sort;
  allRows.sort((a, b) => (a[key] < b[key] ? -dir : a[key] > b[key] ? dir : b.nights - a.nights || b.defenses - a.defenses || b.shots - a.shots || (a.name < b.name ? -1 : 1)));
  $('all').innerHTML = `<thead><tr>${COLS.map(([k, l], i) => `<th class="${i ? i === 5 ? '' : 'n' : 'name'}"${k === key ? ` aria-sort="${dir < 0 ? 'descending' : 'ascending'}"` : ''}><button type="button" data-sort="${k}">${l}</button></th>`).join('')}</tr></thead><tbody>` +
    allRows.map(r => `<tr class="${r.t === team ? 'on' : ''}"><td class="name">${teamBtn(r.t)}</td><td class="n">${r.nights}</td><td class="n">${r.reigns}</td><td class="n">${r.defenses}</td><td class="n">${r.won}/${r.shots}</td><td>${r.holder ? 'Has it now' : r.opp ? `${fmtDate(r.next)} ${esc(vs(r.opp.game, r.t))}` : 'None left'}</td><td class="n">${r.holder ? 'Has it' : pct(r.odds)}</td></tr>`).join('') + '</tbody>';
}

/* ---------- wiring ---------- */

function render() { drawPath(); drawLog(); drawMap(); drawTeam(); drawNext(); drawAll(); }

function choose(t, { scroll = false, store = true } = {}) {
  if (!season.teams[t]) return;
  team = t; showAll = false;
  if (store) {
    try { localStorage.setItem('belt-team', t); } catch {}
    history.replaceState(null, '', '#' + t);
  }
  render();
  if (scroll) document.querySelector('.team').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

function tip(e, html) {
  const el = $('tip');
  if (!html) { el.hidden = true; return; }
  el.innerHTML = html; el.hidden = false;
  const b = el.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(e.clientX + 14, innerWidth - b.width - 8)) + 'px';
  el.style.top = (e.clientY - b.height - 14 < 8 ? e.clientY + 18 : e.clientY - b.height - 14) + 'px';
}

function hover(e) {
  const d = e.target.dataset ?? {};
  document.querySelectorAll('.bar.on').forEach(b => b.classList.remove('on'));
  if (d.reign) tip(e, reignText(belt.reigns[d.reign]));
  else if (d.bout) { const b = belt.bouts[d.bout]; tip(e, `<b>${esc(full(team))}</b><br>Lost a challenge ${esc(vs(b.game, team))}, ${score(b.game)}, on ${fmtDate(b.game.date)}`); }
  else if (d.city) {
    const s = teamStats(belt, d.city, today);
    tip(e, `<b>${esc(full(d.city))}</b><br>Had the belt ${s.reigns.length === 1 ? 'once' : `${s.reigns.length} times`} for ${plural(s.nights, 'night')}<br>${s.reigns.map(r => `${fmtDate(r.from)} to ${r.to ? fmtDate(r.to) : 'now'}`).join('<br>')}`);
  } else if (d.trip) {
    const rs = d.trip.split(' ').map(i => belt.reigns[i]);
    tip(e, `<b>${esc(city(rs[0].wonFrom))} to ${esc(city(rs[0].team))}</b><br>${rs.map(r => `${fmtDate(r.from)}, ${score(r.wonIn)}`).join('<br>')}<br>About ${Math.round(miles(rs[0].wonFrom, rs[0].team))} miles`);
  } else if (d.spot) tip(e, `<b>${esc(full(d.spot))}</b><br>Hasn’t had the belt ${step == null || step >= belt.reigns.length - 1 ? 'this season' : 'yet at this point'}`);
  else if (d.op) {
    const o = look(team).opportunities[d.op];
    document.querySelector(`.bar[data-i="${d.op}"]`)?.classList.add('on');
    tip(e, `<b>${esc(withDay(o.game.date))} ${esc(vs(o.game, team))}</b><br>${pct(o.chance)} chance it’s for the belt<br>${pct(o.win)} chance ${esc(the(team))} win`);
  } else tip(e, '');
}

function wireMenu() {
  const btn = $('menu-btn'), menu = $('menu'), links = [...menu.querySelectorAll('a')];
  const target = a => document.querySelector(a.getAttribute('href'));
  const toggle = open => {
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', open);
    if (!open) return;
    // Mark the section being read: the last one to have reached the header.
    const shown = links.filter(a => !a.hidden);
    const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
    const here = atEnd ? shown.at(-1) : shown.filter(a => target(a).getBoundingClientRect().top <= innerHeight * 0.3).at(-1);
    for (const a of links) a === here ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current');
  };
  btn.addEventListener('click', () => toggle(menu.hidden));
  menu.addEventListener('click', e => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault(); // the address bar's # holds the selected team
    toggle(false);
    const el = target(a), focus = el.querySelector('h2') ?? el;
    if (a.hash === '#top') scrollTo({ top: 0, behavior: 'instant' }); else el.scrollIntoView({ behavior: 'instant' });
    focus.tabIndex = -1;
    focus.focus({ preventScroll: true });
  });
  document.addEventListener('click', e => { if (!$('bar').contains(e.target)) toggle(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { toggle(false); btn.focus(); } });
  $('bar').addEventListener('focusout', e => { if (e.relatedTarget && !$('bar').contains(e.relatedTarget)) toggle(false); });
}

/* ---------- email sign-up ---------- */

const MAIL = 'https://mail.playforthebelt.com';
let signupTouched = false;

/** The form stays hidden unless the mail service answers that it's open. */
async function wireSignup() {
  const form = $('signup'), note = $('signup-note'), email = $('signup-email'), button = form.querySelector('button');
  try {
    const status = await fetch(`${MAIL}/status`, { signal: AbortSignal.timeout(10000) }).then(r => r.json());
    if (!status.open) return;
  } catch { return; }
  for (const id of ['emails', 'menu-emails', 'get-emails', 'team-emails']) $(id).hidden = false;
  const open = () => { $('emails').scrollIntoView({ behavior: 'instant' }); email.focus({ preventScroll: true }); };
  $('get-emails').addEventListener('click', open);
  $('team-emails').addEventListener('click', () => { signupTouched = false; $('signup-team').value = team; open(); });
  $('signup-team').addEventListener('change', () => { signupTouched = true; });
  const say = (text, bad) => { note.textContent = text; note.classList.toggle('bad', bad); email.toggleAttribute('aria-invalid', bad && !email.validity.valid); };
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!email.value.trim() || !email.validity.valid) { say('Check the email address. It should look like name@example.com.', true); email.focus(); return; }
    button.disabled = true;
    say('Signing you up…', false);
    try {
      const res = await fetch(`${MAIL}/subscribe`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData(form))), signal: AbortSignal.timeout(20000),
      });
      const reply = await res.json();
      if (res.ok) { say(`Check your inbox at ${email.value.trim()} and press the button in the email to start ${nick($('signup-team').value)} updates. If it isn’t there, look in spam.`, false); email.value = ''; }
      else say(reply.error, true);
    } catch { say('That didn’t go through. Check your connection and try again.', true); }
    button.disabled = false;
  });
}

/** Work everything out again from `season`. */
function setup() {
  for (const g of season.games) {
    const line = lineChance(season.preview?.[g.id]?.odds);
    if (line == null) delete g.line; else g.line = line;
  }
  belt = replay(season); elo = ratings(season);
  cache.clear(); allRows = null;
  today = todayET();
  if (today > belt.lastDate) today = belt.lastDate;
  if (today < belt.games[0].date) today = belt.games[0].date;
}

let lastCheck = null;
function showCheck(ok) {
  if (ok) lastCheck = new Date();
  const at = lastCheck?.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  $('checked').hidden = false;
  $('checked').textContent = ok ? `Live updates are working. Last checked ESPN ${at}.`
    : at ? `Last checked ESPN ${at}. The latest try didn’t go through, so this page will try again soon.`
    : 'Live updates aren’t working right now because ESPN didn’t answer. You’re seeing the saved scores and lines.';
}

/** Ask ESPN for fresh lines, TV and scores. Without it, the saved data still stands. */
async function refresh() {
  let changed = false, asked = false, ok = true;
  try {
    for (let pass = 0; pass < 6; pass++) {
      const t = titleGames(belt);
      if (!t) break;
      asked = true;
      const dates = [...new Set([t.next, t.ifKept, t.ifTaken].filter(Boolean).map(g => g.date))];
      const days = await Promise.all(dates.map(d => fetch(`${SCOREBOARD}?limit=100&dates=${d.replaceAll('-', '')}`).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })));
      const byId = new Map(season.games.map(g => [g.id, g]));
      season.preview ??= {};
      for (const e of days.flatMap(d => d.events)) {
        const g = byId.get(String(e.id)), now = g && gameFrom(e);
        if (!now) continue;
        season.preview[g.id] = mergePreview(season.preview[g.id], previewFrom(e));
        Object.assign(g, now);
      }
      changed = true;
      setup();
      if (titleGames(belt)?.next === t.next) break; // otherwise it just finished: follow the belt
    }
  } catch { ok = false; }
  if (asked) showCheck(ok);
  if (changed) { const y = $('chart').scrollLeft; drawBelt(); drawBout(); render(); $('chart').scrollLeft = y; }
  // Check every minute once the game has tipped off, otherwise every ten.
  const g = titleGames(belt)?.next;
  if (g) setTimeout(function again() { document.hidden ? setTimeout(again, 60000) : refresh(); }, Date.parse(g.tip) < Date.now() ? 60000 : 600000);
}

async function start() {
  try {
    season = globalThis.BELT_SEASON ?? await fetch('data/season.json', { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
  } catch {
    $('status').textContent = 'The season data didn’t load. Check your connection and reload the page.';
    return;
  }
  setup();
  $('team').innerHTML = Object.keys(season.teams).sort((a, b) => (full(a) < full(b) ? -1 : 1)).map(t => `<option value="${esc(t)}">${esc(full(t))}</option>`).join('');
  $('signup-team').innerHTML = $('team').innerHTML;
  $('updated').textContent = `${season.season} season. Schedule and scores from ${season.source}, updated ${new Date(season.updatedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`;
  $('main').hidden = false;
  wireMenu(); wireMap(); wireSignup();
  drawBelt(); drawBout();
  let saved; try { saved = localStorage.getItem('belt-team'); } catch {}
  const fromHash = () => location.hash.slice(1).toUpperCase();
  choose(season.teams[fromHash()] ? fromHash() : season.teams[saved] ? saved : belt.holder, { store: false });
  $('chart').scrollLeft = 1e6;

  refresh();

  addEventListener('hashchange', () => choose(fromHash()));
  $('team').addEventListener('change', e => choose(e.target.value));
  $('more').addEventListener('click', () => { showAll = !showAll; drawNext(); });
  document.addEventListener('click', e => {
    const t = e.target.closest?.('[data-team]'), k = e.target.closest?.('[data-sort]');
    if (t) choose(t.dataset.team, { scroll: !t.closest('#chart, #map') });
    if (k) {
      const key = k.dataset.sort;
      sort = { key, dir: sort.key === key ? -sort.dir : key === 'name' || key === 'next' ? 1 : -1 };
      drawAll();
      document.querySelector(`[data-sort="${key}"]`).focus();
    }
  });
  document.addEventListener('pointermove', hover);
  document.addEventListener('pointerdown', hover);
  addEventListener('scroll', () => tip(null, ''), { passive: true });
  let w = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== w) { w = innerWidth; drawPath(); drawMap(); drawNext(); } });
}
start();
