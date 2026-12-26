import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { buildUpdates } from '../scripts/updates.mjs';

const season = JSON.parse(readFileSync(new URL('../site/data/season.json', import.meta.url)));
const SITE = 'https://site.test', SELF = 'https://mail.test', HOUR = 3600000, DAY = 24 * HOUR, T0 = Date.UTC(2026, 11, 26, 12);

/** Enough of Cloudflare's D1 for the Worker, on SQLite. */
function d1() {
  const db = new DatabaseSync(':memory:');
  const prepare = sql => {
    let args = [];
    const run = () => db.prepare(sql).all(...args);
    return { bind(...a) { args = a; return this; }, run: async () => ({ results: run() }), all: async () => ({ results: run() }), first: async () => run()[0] ?? null };
  };
  return { prepare, batch: async list => { const out = []; for (const s of list) out.push(await s.run()); return out; }, raw: db };
}

let n = 0;
async function setup({ daily = '100' } = {}) {
  const { handle, deliver, refreshScores } = await import(`../worker/src/index.js?${n++}`);
  const mail = [], calls = [], world = { news: buildUpdates(season), answer: () => Response.json({ data: [] }), limited: false };
  globalThis.fetch = async (url, init) => {
    if (url === `${SITE}/data/updates.json`) return Response.json({ id: world.news.id, next: world.news.next, teams: Object.fromEntries(Object.entries(world.news.teams).map(([t, m]) => [t, m.name])) });
    const file = url.match(/^https:\/\/site\.test\/data\/updates\/(.+)\/(...)\.json$/);
    if (file) { assert.equal(file[1], world.news.id); const { name, ...m } = world.news.teams[file[2]]; return Response.json(m); }
    const body = JSON.parse(init.body);
    calls.push({ url, init, body });
    const res = world.answer(calls.at(-1));
    if (res.ok) mail.push(...[body].flat());
    return res;
  };
  const env = { SITE, SELF, FROM: 'Belt <b@site.test>', DAILY_LIMIT: daily, RESEND_API_KEY: 'k', DB: d1(), LIMIT: { limit: async () => ({ success: !world.limited }) } };
  const sub = (email, team = 'BOS', { now = T0, origin = SITE, ...more } = {}) => handle(new Request(`${SELF}/subscribe`, { method: 'POST', headers: { Origin: origin }, body: JSON.stringify({ email, team, ...more }) }), env, now);
  const open = (link, method = 'GET', now = T0) => handle(new Request(link, { method }), env, now);
  const linkIn = m => m.text.match(/https:\/\/mail\.test\S+/)[0];
  const join = async (email, team, now = T0) => { await sub(email, team, { now }); await open(linkIn(mail.at(-1)), 'POST', now); };
  const people = () => env.DB.raw.prepare('SELECT * FROM subscribers ORDER BY id').all();
  return { env, mail, calls, world, sub, open, linkIn, join, people, deliver: now => deliver(env, now), refresh: now => refreshScores(env, now), next: id => { world.news = { ...world.news, id }; } };
}

test('every team gets a complete email', () => {
  const u = buildUpdates(season, 'https://site.test/email/1');
  assert.equal(Object.keys(u.teams).length, 30);
  for (const [t, m] of Object.entries(u.teams)) {
    for (const body of [m.html, m.text]) {
      assert.equal(body.split('{{unsubscribe}}').length, 2, t);
      assert.doesNotMatch(body, /undefined|NaN|null|\[object/, t);
    }
    assert.ok(Buffer.byteLength(m.html) < 95000, `${t} is long enough for Gmail to cut off`);
    assert.equal(m.html.match(/<img /g).length, 3);
  }
});

test('emails hold up at every point in the season', () => {
  const last = season.games.filter(g => g.hs != null).at(-1).tip;
  for (const d of ['2026-10-22', '2026-11-05', '2026-11-29', '2026-12-15']) {
    const u = buildUpdates({ ...season, preview: {}, games: season.games.map(g => (g.date > d ? { ...g, hs: null, as: null } : g)) });
    if (u) for (const m of Object.values(u.teams)) assert.doesNotMatch(m.text, /undefined|NaN|null/);
  }
  const over = buildUpdates({ ...season, preview: {}, games: season.games.map(g => (g.hs == null || g.tip > last ? { ...g, hs: 101, as: 99 } : g)) });
  assert.match(over.teams.BOS.text, /last Belt Game of the season/);
  assert.equal(buildUpdates({ ...season, games: season.games.map(g => ({ ...g, hs: null, as: null })) }), null);
});

test('nobody is subscribed until they press the button', async () => {
  const x = await setup();
  assert.equal((await x.sub(' Fan@Example.com ')).status, 200);
  assert.deepEqual(x.mail[0].to, ['fan@example.com']);
  const link = x.linkIn(x.mail[0]);
  assert.match(await (await x.open(link)).text(), /Celtics/);
  assert.equal(x.people()[0].confirmed_at, null); // opening the link isn't enough
  await x.open(link, 'POST');
  assert.equal(x.people()[0].confirmed_at, T0);
  assert.equal(x.people()[0].team, 'BOS');
});

test('bad sign-ups are turned away', async () => {
  const x = await setup();
  for (const e of ['', 'nope', 'a@b', 'a b@c.com', 'a@b.com,c@d.com', 'A <a@b.com>', 'a@b.com\nBcc: c@d.com']) assert.equal((await x.sub(e)).status, 400, e);
  for (const t of ['XXX', 'constructor', '__proto__', 5]) assert.equal((await x.sub('a@b.com', t)).status, 400);
  assert.equal((await x.sub('a@b.com', 'BOS', { origin: 'https://evil.test' })).status, 403);
  assert.equal((await x.sub('a@b.com', 'BOS', { website: 'spam' })).status, 200);
  x.world.limited = true;
  assert.equal((await x.sub('a@b.com')).status, 429);
  assert.equal(x.calls.length, 0);
  assert.equal(x.people().length, 0);
});

test('a second sign-up changes the team only once confirmed, without a second email that hour', async () => {
  const x = await setup();
  await x.join('a@b.com', 'BOS');
  await x.sub('a@b.com', 'MIA', { now: T0 + 1000 });
  assert.equal(x.mail.length, 1);
  assert.equal(x.people()[0].team, 'BOS');
  await x.sub('a@b.com', 'LAL', { now: T0 + 2 * HOUR });
  assert.equal(x.mail.length, 2);
  await x.open(x.linkIn(x.mail[1]), 'POST');
  assert.equal(x.people()[0].team, 'LAL');
  assert.equal(x.people().length, 1);
});

test('each Belt Game is sent once, to people who had confirmed', async () => {
  const x = await setup();
  await x.join('a@b.com', 'BOS'); await x.join('c@d.com', 'LAL');
  await x.sub('waiting@b.com');
  assert.equal(await x.deliver(T0), 'nothing new'); // the game before launch
  x.next('g2'); x.mail.length = 0;
  assert.equal(await x.deliver(T0 + HOUR), 'sent 2');
  assert.deepEqual(x.mail.map(m => m.to[0]), ['a@b.com', 'c@d.com']);
  assert.match(x.mail[0].text, /Celtics/); assert.match(x.mail[1].text, /Lakers/);
  assert.match(x.mail[0].headers['List-Unsubscribe'], /^<https:\/\/mail\.test\/unsubscribe\?t=.+>$/);
  assert.doesNotMatch(x.mail[0].html + x.mail[0].text, /\{\{/);
  assert.equal(await x.deliver(T0 + HOUR), 'everyone has it');
  await x.join('late@b.com', 'BOS', T0 + 2 * HOUR); // the next game is their first
  assert.equal(await x.deliver(T0 + 2 * HOUR), 'everyone has it');
});

test('an old cached file is ignored', async () => {
  const x = await setup();
  await x.join('a@b.com', 'BOS'); await x.deliver(T0);
  const first = x.world.news.id;
  x.next('g2'); await x.deliver(T0 + HOUR);
  x.next(first);
  assert.equal(await x.deliver(T0 + 2 * HOUR), 'old copy');
});

test('failed sends are retried, and a repeat that already went through is not', async () => {
  const x = await setup();
  await x.join('a@b.com', 'BOS'); await x.deliver(T0); x.next('g2');
  x.world.answer = () => Response.json({ name: 'internal_server_error' }, { status: 500 });
  assert.equal(await x.deliver(T0 + HOUR), 'resend 500');
  x.world.answer = () => Response.json({ name: 'invalid_idempotent_request' }, { status: 409 });
  assert.equal(await x.deliver(T0 + HOUR), 'sent 1');
  assert.equal(x.calls.at(-1).init.headers['Idempotency-Key'], x.calls.at(-2).init.headers['Idempotency-Key']);
  assert.equal(await x.deliver(T0 + HOUR), 'everyone has it');
});

test('sending stops at the daily limit and finishes the next day', async () => {
  const x = await setup({ daily: '5' });
  await x.join('a@b.com', 'BOS', T0 - DAY); await x.join('b@b.com', 'BOS', T0 - DAY); await x.join('c@b.com', 'BOS', T0 - DAY);
  await x.deliver(T0 - DAY); x.next('g2');
  assert.equal(await x.deliver(T0 - DAY), 'sent 2');
  assert.equal(await x.deliver(T0 - DAY), 'daily limit');
  assert.equal((await x.sub('d@b.com', 'BOS', { now: T0 - DAY })).status, 503);
  assert.equal(await x.deliver(T0), 'sent 1');
});

test('unsubscribing deletes the address', async () => {
  const x = await setup();
  await x.join('a@b.com', 'BOS'); await x.deliver(T0); x.next('g2'); await x.deliver(T0 + HOUR);
  const link = x.mail.at(-1).headers['List-Unsubscribe'].slice(1, -1);
  await x.open(link);
  assert.equal(x.people().length, 1); // a scanner following the link changes nothing
  await x.open(link, 'POST');
  assert.equal(x.people().length, 0);
  assert.equal((await x.open(link, 'POST')).status, 200);
});

test('sign-ups never confirmed are deleted after a week', async () => {
  const x = await setup();
  await x.sub('a@b.com');
  await x.deliver(T0 + 6 * DAY); assert.equal(x.people().length, 1);
  await x.deliver(T0 + 8 * DAY); assert.equal(x.people().length, 0);
});

test('score updates start hourly on game nights and faster as a Belt Game ends', async () => {
  const x = await setup(), at = (h, m = 0, day = 28) => Date.UTC(2026, 11, day, h, m);
  assert.equal(await x.refresh(at(1)), 'no token');
  Object.assign(x.env, { GITHUB_TOKEN: 't', REPO: 'o/r' });
  x.world.answer = () => new Response(null, { status: 204 });
  x.world.news = { ...x.world.news, next: '2026-12-27T23:00Z' };
  assert.equal(await x.refresh(at(0, 0)), 'started');
  assert.equal(x.calls[0].url, 'https://api.github.com/repos/o/r/actions/workflows/site.yml/dispatches');
  assert.deepEqual(x.calls[0].body, { ref: 'main' });
  assert.equal(await x.refresh(at(0, 30)), 'not due');
  assert.equal(await x.refresh(at(1, 5)), 'started'); // two hours after tipoff
  assert.equal(await x.refresh(at(1, 10)), 'not due');
  assert.equal(await x.refresh(at(1, 15)), 'started');
  assert.equal(await x.refresh(at(9)), 'not due');
  assert.equal(await x.refresh(at(14)), 'started');
  x.world.answer = () => new Response(null, { status: 401 });
  assert.equal(await x.refresh(at(20)), 'github 401');
  assert.equal(await x.refresh(Date.UTC(2027, 6, 1, 1)), 'off-season');
});
