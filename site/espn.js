// Reads ESPN's public scoreboard. Shared by the data script and the page.

export const SCOREBOARD = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard';
const CODES = { GS: 'GSW', NO: 'NOP', NY: 'NYK', SA: 'SAS', UTAH: 'UTA', WSH: 'WAS' };
const code = t => CODES[t.abbreviation] ?? t.abbreviation;
const easternDate = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso));
const sides = e => {
  const all = e.competitions[0].competitors;
  return { h: all.find(x => x.homeAway === 'home'), a: all.find(x => x.homeAway === 'away') };
};

/** A schedule entry, or null for anything that isn't a playable regular-season game. */
export function gameFrom(e) {
  const c = e.competitions[0], { h, a } = sides(e);
  if (e.season?.type !== 2 || c.status.type.name === 'STATUS_POSTPONED') return null;
  if (/championship/i.test(c.notes?.[0]?.headline ?? '')) return null; // NBA Cup final
  const final = c.status.type.completed;
  return {
    id: String(e.id), date: easternDate(e.date), tip: new Date(e.date).toISOString(), home: code(h.team), away: code(a.team),
    hs: final ? Number(h.score) : null, as: final ? Number(a.score) : null,
    ...(c.neutralSite ? { neutral: true } : {}),
  };
}

const american = v => {
  if (/^even$/i.test(v ?? '')) return 100;
  const n = Number(v);
  return v != null && Number.isFinite(n) && Math.abs(n) >= 100 ? n : null;
};
const implied = ml => (ml < 0 ? -ml / (-ml + 100) : 100 / (ml + 100));

/** Venue, TV, betting line and live score for one game. */
export function previewFrom(e) {
  const c = e.competitions[0], { h, a } = sides(e), o = c.odds?.find(Boolean), type = c.status.type;
  const tv = { national: [], home: [], away: [] };
  for (const b of c.geoBroadcasts ?? []) {
    if (/radio/i.test(b.type?.shortName ?? '')) continue;
    const list = tv[(b.market?.type ?? '').toLowerCase()], name = b.media?.shortName;
    if (list && name && !list.includes(name)) list.push(name);
  }
  const ml = { home: american(o?.moneyline?.home?.close?.odds), away: american(o?.moneyline?.away?.close?.odds) };
  const odds = o && (ml.home != null || o.overUnder != null || o.spread != null) ? {
    book: o.provider?.displayName ?? o.provider?.name ?? 'the sportsbook',
    home: ml.home, away: ml.away, spread: o.spread ?? null, total: o.overUnder ?? null,
  } : null;
  return {
    venue: c.venue?.fullName ?? null, city: c.venue?.address?.city ?? null, tv, odds,
    ...(type.state === 'in' ? { live: { clock: type.shortDetail, home: Number(h.score), away: Number(a.score) } } : {}),
  };
}

/** Chance the home team wins according to the moneyline, with the bookmaker's cut taken out. */
export function lineChance(odds) {
  if (odds?.home == null || odds.away == null) return null;
  const h = implied(odds.home), a = implied(odds.away);
  return h / (h + a);
}

/** Books pull their lines at tipoff, so hold on to the last one seen. */
export const mergePreview = (old, now) => ({ ...now, odds: now.odds ?? old?.odds ?? null });
