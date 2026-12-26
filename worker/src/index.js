// Email sign-ups and belt updates for playforthebelt.com. Runs on Cloudflare Workers.
//
// Nobody gets updates until they press the button linked from their confirmation email.
// Unsubscribing deletes the address.
//
// It also starts the site's score updates, because GitHub's own schedule can't be relied on.

const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const BATCH = 25;          // emails per run, which keeps each run inside the free plan's limits
const CONFIRMS_A_DAY = 30; // so a flood of sign-ups can't use up the day's emails
const STALE = 3 * DAY;     // older news than this isn't worth sending

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const today = now => new Date(now).toISOString().slice(0, 10);

let ready;
const tables = db => (ready ??= db.batch([
  `CREATE TABLE IF NOT EXISTS subscribers (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE, team TEXT, wants TEXT NOT NULL, asked_at INTEGER NOT NULL, confirmed_at INTEGER, last_sent TEXT)`,
  `CREATE TABLE IF NOT EXISTS updates (id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL, send INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sent (day TEXT PRIMARY KEY, confirms INTEGER NOT NULL DEFAULT 0, updates INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS refreshes (id INTEGER PRIMARY KEY CHECK (id = 1), at INTEGER NOT NULL)`,
].map(q => db.prepare(q))).catch(e => { ready = null; throw e; }));

const sentOn = async (db, day) => (await db.prepare('SELECT confirms, updates FROM sent WHERE day = ?').bind(day).first()) ?? { confirms: 0, updates: 0 };
const count = (db, day, confirms, updates) => db.prepare('INSERT INTO sent (day, confirms, updates) VALUES (?1, ?2, ?3) ON CONFLICT (day) DO UPDATE SET confirms = confirms + ?2, updates = updates + ?3').bind(day, confirms, updates);

async function read(env, file) {
  const res = await fetch(`${env.SITE}/data/${file}`);
  if (!res.ok) throw new Error(`${file} answered ${res.status}`);
  return res.text();
}
const latest = async env => JSON.parse(await read(env, 'updates.json'));

const resend = (env, path, body, headers = {}) => fetch(`https://api.resend.com${path}`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

/* ---------- web requests ---------- */

const json = (env, status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': env.SITE, 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' },
});

const page = (env, title, body, status = 200) => new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>body{margin:0;background:#1c46b4;color:#fff;font:18px/1.5 Arial,sans-serif}main{max-width:34rem;margin:12vh auto 0;padding:28px 24px;border-top:6px solid #e2ae3a}h1{font:bold 32px/1.15 Rockwell,Georgia,serif;margin:0 0 14px}p{margin:0 0 18px}a{color:#fff}button{font:bold 18px Arial,sans-serif;padding:13px 20px;border:0;background:#e2ae3a;color:#2f1c02;cursor:pointer}:focus-visible{outline:3px solid #fff;outline-offset:3px}</style></head><body><main><h1>${esc(title)}</h1>${body}<p><a href="${env.SITE}">Go to the NBA Belt</a></p></main></body></html>`, {
  status,
  headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' },
});

async function subscribe(request, env, now) {
  if (request.headers.get('Origin') !== env.SITE) return json(env, 403, { error: 'Sign up from playforthebelt.com.' });
  if (!env.RESEND_API_KEY) return json(env, 503, { error: 'Sign-ups aren’t open yet.' });
  const { success } = await env.LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' });
  if (!success) return json(env, 429, { error: 'That’s a lot of tries. Wait a minute, then try again.' });

  const body = await request.json().catch(() => null);
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[a-z0-9-]{2,}$/.test(email)) return json(env, 400, { error: 'Check the email address. It should look like name@example.com.' });
  const teams = (await latest(env))?.teams ?? {}, team = body.team;
  if (typeof team !== 'string' || !Object.hasOwn(teams, team)) return json(env, 400, { error: 'Pick a team from the list.' });
  if (body.website) return json(env, 200, { ok: true }); // only bots fill in the hidden field

  const db = env.DB, day = today(now);
  // The reply never says whether an address was already on the list.
  const old = await db.prepare('SELECT token, team, asked_at FROM subscribers WHERE email = ?').bind(email).first();
  if (old && now - old.asked_at < HOUR) {
    // They already have a fresh link, and it confirms whichever team was picked last.
    await db.prepare('UPDATE subscribers SET wants = ? WHERE email = ?').bind(team, email).run();
    return json(env, 200, { ok: true });
  }
  const n = await sentOn(db, day);
  if (n.confirms >= CONFIRMS_A_DAY || n.confirms + n.updates >= Number(env.DAILY_LIMIT)) return json(env, 503, { error: 'Sign-ups are full for today. Try again tomorrow.' });

  const token = old?.token ?? crypto.randomUUID(), name = teams[team], link = `${env.SELF}/confirm?t=${token}`;
  const res = await resend(env, '/emails', {
    from: env.FROM, to: [email], subject: `Confirm your ${name} belt updates`,
    text: `Confirm that you want an email about the ${name} after every NBA Belt Game:\n${link}\n\nIf you didn’t ask for this, ignore it and you won’t hear from us again.`,
    html: `<div style="font:16px/1.5 Arial,sans-serif;color:#1b1620;max-width:560px"><p>Confirm that you want an email about the ${esc(name)} after every NBA Belt Game.</p><p><a href="${link}" style="display:inline-block;background:#1c46b4;color:#ffffff;padding:12px 18px;font-weight:bold;text-decoration:none">Confirm my updates</a></p><p style="color:#625b68;font-size:14px">If you didn’t ask for this, ignore it and you won’t hear from us again.</p></div>`,
  });
  if (!res.ok) {
    console.error('Confirmation not sent:', res.status, (await res.json().catch(() => null))?.name);
    return json(env, 502, { error: 'The confirmation email didn’t send. Try again in a few minutes.' });
  }
  await db.batch([
    db.prepare('INSERT INTO subscribers (email, token, wants, asked_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (email) DO UPDATE SET wants = ?3, asked_at = ?4').bind(email, token, team, now),
    count(db, day, 1, 0),
  ]);
  return json(env, 200, { ok: true });
}

// Links in emails open a page with a button. Mail scanners follow links, but don't press buttons.
async function linked(request, env, url, now) {
  const token = url.searchParams.get('t') ?? '', post = request.method === 'POST', db = env.DB;
  const who = await db.prepare('SELECT id, team, wants, confirmed_at FROM subscribers WHERE token = ?').bind(token).first();
  const button = label => `<form method="post"><button>${esc(label)}</button></form><p></p>`;

  if (url.pathname === '/unsubscribe') {
    if (post && who) await db.prepare('DELETE FROM subscribers WHERE id = ?').bind(who.id).run();
    if (post || !who) return page(env, 'You’re unsubscribed', '<p>Your email address has been deleted. You can sign up again any time.</p>');
    return page(env, 'Stop belt updates?', `<p>This deletes your email address from the list.</p>${button('Unsubscribe')}`);
  }
  if (!who) return page(env, 'This link has expired', '<p>Sign up again to get a new one.</p>', 404);
  const name = (await latest(env))?.teams?.[who.wants] ?? who.wants;
  if (!post) return page(env, `Get ${name} belt updates?`, `<p>You’ll get one email after every Belt Game. Every email has an unsubscribe link.</p>${button('Yes, send me updates')}`);
  await db.prepare('UPDATE subscribers SET team = wants, confirmed_at = COALESCE(confirmed_at, ?) WHERE id = ?').bind(now, who.id).run();
  return page(env, 'You’re in', `<p>Your first ${esc(name)} update arrives after the next Belt Game.</p>`);
}

export async function handle(request, env, now = Date.now()) {
  const url = new URL(request.url), route = `${request.method} ${url.pathname}`;
  if (route === 'GET /status') return json(env, 200, { open: Boolean(env.RESEND_API_KEY) });
  if (route === 'OPTIONS /subscribe') return json(env, 200, {});
  try {
    await tables(env.DB);
    if (route === 'POST /subscribe') return await subscribe(request, env, now);
    if (/^(GET|POST) \/(confirm|unsubscribe)$/.test(route)) return await linked(request, env, url, now);
  } catch (e) {
    console.error(route, e);
    return url.pathname === '/subscribe' ? json(env, 500, { error: 'Something went wrong on our side. Try again in a few minutes.' }) : page(env, 'That didn’t work', '<p>Something went wrong on our side. Try the link again in a few minutes.</p>', 500);
  }
  return Response.redirect(env.SITE, 302);
}

/* ---------- sending ---------- */

export async function deliver(env, now = Date.now()) {
  const db = env.DB, day = today(now);
  await tables(db);
  await db.prepare('DELETE FROM subscribers WHERE confirmed_at IS NULL AND asked_at < ?').bind(now - 7 * DAY).run();
  if (!env.RESEND_API_KEY) return 'no key';

  const news = await latest(env);
  if (!news) return 'no Belt Games yet';
  let current = await db.prepare('SELECT id, seen_at, send FROM updates ORDER BY seen_at DESC, rowid DESC LIMIT 1').first();
  if (current?.id !== news.id) {
    if (await db.prepare('SELECT 1 FROM updates WHERE id = ?').bind(news.id).first()) return 'old copy'; // a cached file
    // On the very first run the latest game is already old news.
    const next = { id: news.id, seen_at: now, send: current ? 1 : 0 };
    await db.prepare('INSERT INTO updates (id, seen_at, send) VALUES (?, ?, ?)').bind(next.id, next.seen_at, next.send).run();
    current = next;
  }
  if (!current.send || now - current.seen_at > STALE) return 'nothing new';

  const n = await sentOn(db, day), room = Math.min(BATCH, Number(env.DAILY_LIMIT) - n.confirms - n.updates);
  if (room <= 0) return 'daily limit';
  const { results: people } = await db.prepare('SELECT id, email, token, team FROM subscribers WHERE confirmed_at <= ?1 AND (last_sent IS NULL OR last_sent <> ?2) ORDER BY id LIMIT ?3').bind(current.seen_at, current.id, room).all();
  if (!people.length) return 'everyone has it';

  const known = people.filter(p => Object.hasOwn(news.teams, p.team)), wanted = [...new Set(known.map(p => p.team))];
  const bodies = new Map(await Promise.all(wanted.map(async t => [t, await read(env, `updates/${news.id}/${t}.json`)])));
  // Each file is already a JSON object with the subject and both versions of the email. Adding
  // the address to it as text, rather than parsing it, saves most of the work.
  const emails = known.map(p => {
    const link = `${env.SELF}/unsubscribe?t=${p.token}`;
    const own = JSON.stringify({ from: env.FROM, to: [p.email], headers: { 'List-Unsubscribe': `<${link}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } });
    return `${own.slice(0, -1)},${bodies.get(p.team).replaceAll('{{unsubscribe}}', link).slice(1)}`;
  });
  // If a run dies after sending, the same key stops the retry from sending twice.
  const res = await resend(env, '/emails/batch', `[${emails.join(',')}]`, { 'Idempotency-Key': `${current.id}-${people[0].id}-${people.at(-1).id}-${people.length}`, 'x-batch-validation': 'permissive' });
  const reply = await res.json().catch(() => null);
  // "Same key, different email" also means the first try went through.
  if (!res.ok && reply?.name !== 'invalid_idempotent_request') {
    console.error('Updates not sent:', res.status, reply?.name);
    return `resend ${res.status}`;
  }
  if (reply?.errors?.length) console.error(`${reply.errors.length} addresses refused`);
  await db.batch([
    db.prepare('UPDATE subscribers SET last_sent = ?1 WHERE id IN (SELECT value FROM json_each(?2))').bind(current.id, JSON.stringify(people.map(p => p.id))),
    count(db, day, 0, emails.length),
  ]);
  return `sent ${emails.length}`;
}

/* ---------- score updates ---------- */

const MONTHS = [10, 11, 12, 1, 2, 3, 4], HOURS = [0, 1, 2, 3, 4, 5, 6, 7, 14, 20, 22]; // UTC: game nights, then a few daytime catch-ups

/** Ask GitHub to fetch scores: hourly on game nights, and every 10 minutes once a Belt Game should be ending. */
export async function refreshScores(env, now = Date.now()) {
  if (!env.GITHUB_TOKEN) return 'no token';
  const d = new Date(now);
  if (!MONTHS.includes(d.getUTCMonth() + 1)) return 'off-season';
  await tables(env.DB);
  const tip = Date.parse((await latest(env).catch(() => null))?.next ?? ''), ending = now > tip + 2 * HOUR && now < tip + 8 * HOUR;
  if (!ending && !HOURS.includes(d.getUTCHours())) return 'not due';
  const last = (await env.DB.prepare('SELECT at FROM refreshes').first())?.at ?? 0;
  if (now - last < (ending ? 9 : 55) * MINUTE) return 'not due';
  await env.DB.prepare('INSERT INTO refreshes (id, at) VALUES (1, ?1) ON CONFLICT (id) DO UPDATE SET at = ?1').bind(now).run();
  const res = await fetch(`https://api.github.com/repos/${env.REPO}/actions/workflows/site.yml/dispatches`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'belt-mail' },
    body: JSON.stringify({ ref: 'main' }),
  });
  if (!res.ok) console.error('Score update not started:', res.status);
  return res.ok ? 'started' : `github ${res.status}`;
}

export default {
  fetch: (request, env) => handle(request, env),
  // One failing shouldn't stop the other.
  scheduled: async (event, env) => {
    for (const job of [deliver, refreshScores]) await job(env).then(r => console.log(`${job.name}: ${r}`), e => console.error(job.name, e));
  },
};
