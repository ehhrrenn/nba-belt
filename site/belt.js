// The belt engine. Pure functions, no DOM: used by the page and by the tests.
//
// Rules: last season's champion starts with the belt. Whoever beats the holder
// takes it. That continues through the last regular-season game.

const DAY = 86400000;
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/** Straight-line miles between two cities, each with a `lonlat`. */
export function milesBetween(a, b) {
  const [x1, y1, x2, y2] = [...a.lonlat, ...b.lonlat].map(v => (v * Math.PI) / 180);
  return 7918 * Math.asin(Math.sqrt(Math.sin((y2 - y1) / 2) ** 2 + Math.cos(y1) * Math.cos(y2) * Math.sin((x2 - x1) / 2) ** 2));
}

const isFinal = g => g.hs != null && g.as != null;
const involves = (g, t) => g.home === t || g.away === t;
export const winnerOf = g => (g.hs > g.as ? g.home : g.away);
export const opponentOf = (g, t) => (g.home === t ? g.away : g.home);
const byTip = (a, b) => (a.tip < b.tip ? -1 : a.tip > b.tip ? 1 : a.id < b.id ? -1 : 1);

/** Replay the season. Returns every belt game, every reign and what is left to play. */
export function replay(season) {
  const games = [...season.games].sort(byTip);
  let holder = season.champion;
  const bouts = [];
  const reigns = [{ team: holder, from: games[0].date, wonFrom: null, wonIn: null, defenses: [], to: null, lostTo: null, lostIn: null }];
  let next = games.length;
  for (let i = 0; i < games.length; i++) {
    const g = games[i];
    if (!involves(g, holder)) continue;
    // Nobody knows who has the belt past an unfinished belt game.
    if (!isFinal(g)) { next = i; break; }
    const challenger = opponentOf(g, holder);
    const winner = winnerOf(g);
    const changed = winner !== holder;
    const bout = { game: g, holder, challenger, winner, changed };
    bouts.push(bout);
    const reign = reigns[reigns.length - 1];
    if (changed) {
      Object.assign(reign, { to: g.date, lostTo: winner, lostIn: g });
      reigns.push({ team: winner, from: g.date, wonFrom: holder, wonIn: g, defenses: [], to: null, lostTo: null, lostIn: null });
      holder = winner;
    } else {
      reign.defenses.push(bout);
    }
  }
  return { games, holder, bouts, reigns, remaining: games.slice(next), lastDate: games[games.length - 1].date };
}

export function reignNights(reign, today) {
  return Math.max(0, daysBetween(reign.from, reign.to ?? today));
}

/** Everything a team has done with, or to, the belt. */
export function teamStats(belt, team, today) {
  const reigns = belt.reigns.filter(r => r.team === team);
  const shots = belt.bouts.filter(b => b.challenger === team);
  const defended = belt.bouts.filter(b => b.holder === team);
  const nights = reigns.map(r => reignNights(r, today));
  const count = list => {
    const m = new Map();
    for (const t of list) if (t) m.set(t, (m.get(t) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  };
  const last = reigns[reigns.length - 1];
  return {
    team, reigns, shots,
    isHolder: belt.holder === team,
    nights: nights.reduce((a, b) => a + b, 0),
    longest: reigns.length ? Math.max(...nights) : 0,
    defenses: defended.filter(b => !b.changed).length,
    mostDefenses: Math.max(0, ...reigns.map(r => r.defenses.length)),
    losses: defended.filter(b => b.changed).length,
    shotsWon: shots.filter(b => b.changed).length,
    wonFrom: count(reigns.map(r => r.wonFrom)),
    lostTo: count(reigns.map(r => r.lostTo)),
    nightsSince: last?.to ? Math.max(0, daysBetween(last.to, today)) : null,
  };
}

/** The next belt game, and the belt game that follows it for each possible winner. */
export function titleGames(belt) {
  const after = (t, i) => belt.remaining.slice(i).find(g => involves(g, t) && !isFinal(g)) ?? null;
  const next = after(belt.holder, 0);
  if (!next) return null;
  const challenger = opponentOf(next, belt.holder), i = belt.remaining.indexOf(next) + 1;
  return { next, challenger, ifKept: after(belt.holder, i), ifTaken: after(challenger, i) };
}

/** Record, form and scoring for one team. */
export function teamForm(season, team) {
  const played = [...season.games].sort(byTip).filter(g => involves(g, team) && isFinal(g));
  const won = g => winnerOf(g) === team;
  const record = list => { const w = list.filter(won).length; return `${w}–${list.length - w}`; };
  let run = 0;
  while (run < played.length && won(played.at(-1 - run)) === won(played.at(-1))) run++;
  const mean = f => (played.length ? played.reduce((n, g) => n + f(g), 0) / played.length : 0);
  return {
    record: record(played), last10: record(played.slice(-10)),
    home: record(played.filter(g => g.home === team)), away: record(played.filter(g => g.away === team)),
    streak: run ? `${won(played.at(-1)) ? 'Won' : 'Lost'} ${run}` : 'None',
    scored: mean(g => (g.home === team ? g.hs : g.as)), allowed: mean(g => (g.home === team ? g.as : g.hs)),
  };
}

// Tuned on the 2021-22 through 2025-26 seasons; values are Elo points.
const HOME_EDGE = 40;
const TIRED = 60; // cost of playing the second night of a back-to-back
const K = 20;
const CARRY = 0.6; // share of a team's edge that lasts into the next season
const expected = d => 1 / (1 + 10 ** (-d / 400));

/** Rating gap in the home team's favor, with home court and tired legs counted. */
const edge = (g, r) => r[g.home] - r[g.away] + (g.neutral ? 0 : HOME_EDGE) + TIRED * (g.rest ?? 0);

/** Marks games where exactly one team played the night before: 1 helps the home team, -1 the visitors. */
function markRest(games) {
  const last = {};
  for (const g of games) {
    const tired = t => last[t] != null && daysBetween(last[t], g.date) === 1;
    g.rest = tired(g.away) - tired(g.home);
    last[g.home] = last[g.away] = g.date;
  }
}

/** Where teams start a season, given their ratings at the end of the last one. */
export const carryOver = r => Object.fromEntries(Object.entries(r).map(([t, v]) => [t, Math.round(1500 + CARRY * (v - 1500))]));

/** Elo strength: last season's carried over, then updated by every result so far. */
export function ratings(season) {
  const r = Object.fromEntries(Object.keys(season.teams).map(t => [t, season.start?.[t] ?? 1500]));
  const games = [...season.games].sort(byTip);
  markRest(games);
  for (const g of games) {
    if (!isFinal(g)) continue;
    const d = edge(g, r);
    const homeWon = g.hs > g.as;
    // Blowouts count for more, damped when the favorite was expected to run away with it.
    const margin = Math.abs(g.hs - g.as);
    const mult = ((margin + 3) ** 0.8) / (7.5 + 0.006 * (homeWon ? d : -d));
    const shift = K * mult * ((homeWon ? 1 : 0) - expected(d));
    r[g.home] += shift;
    r[g.away] -= shift;
  }
  return r;
}

export function homeWinChance(g, r) {
  if (isFinal(g)) return g.hs > g.as ? 1 : 0;
  if (g.line != null) return g.line; // a betting line, where there is one, knows about injuries
  return expected(edge(g, r));
}

/**
 * Where the belt can go from here, seen from one team.
 *
 * Exactly one team holds the belt at any time, so walking the schedule once and
 * splitting each game's combined holding chance between its two teams gives exact
 * odds (for the given win chances), with no simulation needed.
 *
 * `opportunities` are the team's games in which the opponent could be the holder.
 * `route` is the likeliest chain of belt games that puts the belt there without
 * the team itself having won it back first.
 */
export function outlook(season, belt, team, r = ratings(season)) {
  const chance = { [belt.holder]: 1 }; // P(team holds the belt right now)
  const fresh = { [belt.holder]: 1 };  // same, but the belt vanishes once `team` wins it
  const best = { [belt.holder]: { p: 1, steps: null } }; // likeliest route, as a linked list
  const opportunities = [];
  const defenses = [];
  let winsIt = 0;

  for (const g of belt.remaining) {
    const { home, away } = g;
    const pHome = homeWinChance(g, r);
    const pool = (chance[home] ?? 0) + (chance[away] ?? 0);

    if (involves(g, team) && !isFinal(g)) {
      const opp = opponentOf(g, team);
      const win = team === home ? pHome : 1 - pHome;
      if (chance[opp] > 0 && best[opp]) {
        const steps = [];
        for (let n = best[opp].steps; n; n = n.prev) steps.unshift(n.bout);
        opportunities.push({ game: g, opponent: opp, chance: chance[opp], win, route: steps });
      }
      if (chance[team] > 0) defenses.push({ game: g, opponent: opp, chance: chance[team], win });
    }

    if (pool > 0) {
      chance[home] = pool * pHome;
      chance[away] = pool * (1 - pHome);
    }

    const fh = fresh[home] ?? 0, fa = fresh[away] ?? 0;
    if (fh + fa > 0) {
      fresh[home] = (fh + fa) * pHome;
      fresh[away] = (fh + fa) * (1 - pHome);
      if (involves(g, team)) {
        const held = team === home ? fh : fa; // only ever the opening reign
        const challenged = team === home ? fa : fh;
        const win = team === home ? pHome : 1 - pHome;
        winsIt += challenged * win;
        fresh[team] = held * win;
      }
    }

    const bh = best[home], ba = best[away];
    if (bh || ba) {
      const extend = (from, holder, winner, p) => from && p > 0 && {
        p: from.p * p,
        steps: { prev: from.steps, bout: { game: g, holder, challenger: opponentOf(g, holder), winner, changed: holder !== winner } },
      };
      const pick = (winner, p) => {
        const loser = opponentOf(g, winner);
        const kept = extend(best[winner], winner, winner, p);
        const took = winner === team ? null : extend(best[loser], loser, winner, p);
        if (!kept) return took || undefined;
        return took && took.p > kept.p ? took : kept;
      };
      const h = pick(home, pHome), a = pick(away, 1 - pHome);
      best[home] = h; best[away] = a;
    }
  }
  return {
    opportunities, defenses, winsIt,
    earliest: opportunities[0] ?? null,
    finishes: chance[team] ?? 0,
  };
}
