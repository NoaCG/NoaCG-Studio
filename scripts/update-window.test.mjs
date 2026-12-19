// guards: scripts/db-push.mjs, api/_lib/updateWindow.ts, api/data/[...path].ts, vercel.json, .github/workflows/held-retry.yml
//
// THE DAILY UPDATE WINDOW (docs/work-specs/live-safe-migrations/spec.md, "The daily update window",
// W-1 to W-5). What is pinned: the window is 04:45 to 04:50 Helsinki and follows the time zone;
// inside it an open, idle output no longer holds a live-path file, while a production with an
// operator command in the last 15 minutes still does; outside it the quiet window is read with the
// same query and decides as before; the skip switch, set or unreadable, gives the usual rule; the
// push and the trigger route compute the same window; the route dispatches held-retry.yml on main
// only inside the window and only with the cron secret; and both triggers are configured.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { buildApiRuntime } from './api-runtime-build.mjs';
import {
  heldRecordSql,
  liveHold,
  QUIET_WINDOW_SQL,
  readQuietWindow,
  updateWindow,
  WINDOW_QUIET_SQL,
  WINDOW_SKIP_SQL,
} from './db-push.mjs';

const WINTER_WINDOW = Date.parse('2026-12-20T02:46:00Z'); // 04:46 Helsinki (EET)
const SUMMER_WINDOW = Date.parse('2027-07-01T01:46:00Z'); // 04:46 Helsinki (EEST)
const NOON = Date.parse('2026-12-20T10:00:00Z');

let built;
let route;
let windowLib;

before(async () => {
  built = await buildApiRuntime(['api/data/[...path].ts']);
  const load = (file) => import(pathToFileURL(path.join(built.outputDir, file)).href);
  route = (await load('api/data/[...path].js')).default;
  windowLib = await load('api/_lib/updateWindow.js');
});
after(async () => {
  await built?.cleanup();
});

/**
 * A production database as the two quiet queries see it. Each production: `output` (checking in),
 * `graphicOn`, and `events`, each `{ minutesAgo, t, src }`. The two queries are answered by their
 * rules in plain JavaScript; the SQL text itself is pinned below.
 */
function database(productions, { skip = null, skipFails = false, fails = false } = {}) {
  const asked = [];
  const read = async (sql) => {
    asked.push(sql);
    if (sql === WINDOW_SKIP_SQL) {
      if (skipFails) throw new Error('management API answered 503');
      return skip ? [{ date: skip }] : [];
    }
    if (fails) throw new Error('fetch failed');
    const rows = [];
    for (const [id, p] of Object.entries(productions)) {
      const commanded = (minutes, operatorOnly) => (p.events ?? []).some((e) => e.minutesAgo < minutes && !e.src && (!operatorOnly || e.t !== 'live'));
      if (sql === WINDOW_QUIET_SQL) {
        if (commanded(15, true)) rows.push({ id, why: 'recent command' });
      } else if (sql === QUIET_WINDOW_SQL) {
        if (p.output && (p.graphicOn || commanded(10, false))) rows.push({ id, why: p.graphicOn ? 'graphic on air' : 'recent command' });
      } else throw new Error(`unexpected query: ${sql.slice(0, 40)}`);
    }
    return rows;
  };
  return { read, asked };
}

const parked = { output: true, graphicOn: true, events: [{ minutesAgo: 600, t: 'play' }] };
const pending = [{ version: '0160', livePath: { is: true } }, { version: '0161', livePath: { is: false } }];
const versions = (list) => list.map((m) => m.version);

test('W-5: the window is 04:45 to 04:50 in Helsinki and follows the time zone', () => {
  const at = (iso) => updateWindow(Date.parse(iso));
  assert.deepEqual(at('2026-12-20T02:45:00Z'), { open: true, date: '2026-12-20' }, '02:45 UTC on a winter day');
  assert.equal(at('2026-12-20T02:49:59Z').open, true);
  assert.equal(at('2026-12-20T02:50:00Z').open, false, 'five minutes, not more');
  assert.equal(at('2026-12-20T02:44:59Z').open, false);
  assert.equal(at('2026-12-20T01:45:00Z').open, false, '01:45 UTC is 03:45 in a Helsinki winter');
  assert.deepEqual(at('2027-07-01T01:45:00Z'), { open: true, date: '2027-07-01' }, '01:45 UTC on a summer day');
  assert.equal(at('2027-07-01T02:45:00Z').open, false, '02:45 UTC is 05:45 in a Helsinki summer');
  // The last Sunday of March and of October, the days the clocks change.
  assert.equal(at('2027-03-28T01:45:00Z').open, true, 'after the spring change');
  assert.equal(at('2027-10-31T02:45:00Z').open, true, 'after the autumn change');
});

test('W-5: the push and the trigger route agree on the window, minute by minute across a year', () => {
  for (let t = Date.parse('2026-12-01T00:00:00Z'); t < Date.parse('2027-12-01T00:00:00Z'); t += 15 * 60_000) {
    // Every quarter hour, and each minute around the two cron times.
    for (const step of [0, 60_000, 4 * 60_000, 5 * 60_000]) {
      assert.equal(windowLib.inUpdateWindow(t + step), updateWindow(t + step).open, new Date(t + step).toISOString());
    }
  }
});

test('W-1: inside the window, an open output with a graphic on and no command for 15 minutes holds nothing', async () => {
  const db = database({ p1: parked, p2: { output: true, graphicOn: false, events: [{ minutesAgo: 2, t: 'live' }, { minutesAgo: 1, t: 'patch', src: 'feed' }] } });
  const quiet = await readQuietWindow(db.read, { now: WINTER_WINDOW });
  assert.deepEqual(quiet, { ok: true, shows: [], why: {}, rule: 'window' });
  assert.deepEqual(db.asked, [WINDOW_SKIP_SQL, WINDOW_QUIET_SQL]);
  const hold = liveHold(pending, { window: quiet });
  assert.deepEqual(versions(hold.apply), ['0160', '0161']);
  assert.deepEqual(hold.held, []);
  // The same production in summer time.
  assert.deepEqual(versions(liveHold(pending, { window: await readQuietWindow(db.read, { now: SUMMER_WINDOW }) }).apply), ['0160', '0161']);
});

test('W-2: inside the window, an operator command in the last 15 minutes still holds it, for every production', async () => {
  for (const t of ['play', 'stop', 'update', 'event', 'snap', 'staged', 'ping']) {
    const db = database({ p1: parked, p2: { output: false, events: [{ minutesAgo: 14, t }] } });
    const quiet = await readQuietWindow(db.read, { now: WINTER_WINDOW });
    assert.deepEqual(quiet.shows, ['p2'], `a ${t} 14 minutes ago holds, output open or not`);
    const hold = liveHold(pending, { window: quiet });
    assert.deepEqual(versions(hold.held), ['0160', '0161'], `${t}: the live-path file and what was not read wait`);
  }
  const old = database({ p1: { output: true, events: [{ minutesAgo: 16, t: 'play' }] } });
  assert.deepEqual((await readQuietWindow(old.read, { now: WINTER_WINDOW })).shows, [], 'a command 16 minutes ago does not');
});

test('W-2: the window query counts operator rows in the last 15 minutes, never a renderer report or a feed', () => {
  assert.match(WINDOW_QUIET_SQL, /e\.created_at > now\(\) - interval '15 minutes'/);
  assert.match(WINDOW_QUIET_SQL, /and not \(e\.msg \? 'src'\) and coalesce\(e\.msg->>'t', ''\) <> 'live'\)/);
  assert.doesNotMatch(WINDOW_QUIET_SQL, /output_seen_at|graphics|live_cue|control_heads/, 'nothing that says an output is open or a graphic is on');
  assert.doesNotMatch(WINDOW_QUIET_SQL, /title|name/, 'a CI log gets production ids, never titles');
  assert.equal(WINDOW_SKIP_SQL, "select value->>'date' as date from public.system_settings where key = 'update_window_skip'");
});

test('W-3: outside the window, the quiet window is read with the same query and decides as before', async () => {
  const db = database({ p1: parked });
  const quiet = await readQuietWindow(db.read, { now: NOON });
  assert.deepEqual(db.asked, [QUIET_WINDOW_SQL], 'no skip read, the usual query');
  assert.deepEqual(quiet, { ok: true, shows: ['p1'], why: { p1: 'graphic on air' }, rule: 'normal' });
  assert.deepEqual(versions(liveHold(pending, { window: quiet }).held), ['0160', '0161'], 'a parked output still holds outside the window');
  for (const now of [Date.parse('2026-12-20T02:44:00Z'), Date.parse('2026-12-20T02:50:00Z'), Date.parse('2027-07-01T02:46:00Z')]) {
    const edge = database({ p1: parked });
    assert.equal((await readQuietWindow(edge.read, { now })).rule, 'normal', new Date(now).toISOString());
  }
  // A failed read holds, inside the window as outside it.
  for (const now of [NOON, WINTER_WINDOW]) {
    const broken = database({}, { fails: true });
    const q = await readQuietWindow(broken.read, { now });
    assert.equal(q.ok, false);
    assert.deepEqual(liveHold(pending, { window: q }).apply, []);
  }
});

test('W-4: the skip switch set to today, or unreadable, gives the usual rule; another day\'s does not', async () => {
  const today = database({ p1: parked }, { skip: '2026-12-20' });
  const skipped = await readQuietWindow(today.read, { now: WINTER_WINDOW });
  assert.deepEqual(today.asked, [WINDOW_SKIP_SQL, QUIET_WINDOW_SQL]);
  assert.deepEqual({ rule: skipped.rule, skip: skipped.skip, shows: skipped.shows }, { rule: 'normal', skip: 'skipped', shows: ['p1'] });
  assert.deepEqual(versions(liveHold(pending, { window: skipped }).held), ['0160', '0161'], 'skipped: the parked output holds again');

  const unreadable = database({ p1: parked }, { skipFails: true });
  const unsure = await readQuietWindow(unreadable.read, { now: WINTER_WINDOW });
  assert.deepEqual({ rule: unsure.rule, skip: unsure.skip }, { rule: 'normal', skip: 'unreadable' });
  assert.deepEqual(liveHold(pending, { window: unsure }).apply, [], 'a switch nobody could read does not open the window');

  const yesterday = database({ p1: parked }, { skip: '2026-12-19' });
  assert.equal((await readQuietWindow(yesterday.read, { now: WINTER_WINDOW })).rule, 'window', 'yesterday\'s skip is spent');
});

test('the held list for the dashboard is one upsert of the versions and the time', () => {
  const sql = heldRecordSql([{ version: '0160' }, { version: '0161' }], Date.parse('2026-12-20T02:46:00Z'));
  assert.equal(sql, "insert into public.system_settings (key, value) values ('held_migrations', '{\"at\":\"2026-12-20T02:46:00.000Z\",\"held\":[\"0160\",\"0161\"]}'::jsonb) on conflict (key) do update set value = excluded.value, updated_at = now()");
  assert.match(heldRecordSql([]), /"held":\[\]/, 'an empty hold clears the list');
});

// ── The trigger route ────────────────────────────────────────────────────────────────────────

async function withWorld({ env, now, github = () => new Response(null, { status: 204 }) }, body) {
  const saved = {};
  for (const key of Object.keys(env)) {
    saved[key] = process.env[key];
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  const realFetch = globalThis.fetch;
  const realNow = Date.now;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return github(String(url), init);
  };
  Date.now = () => now;
  try {
    return await body(requests);
  } finally {
    globalThis.fetch = realFetch;
    Date.now = realNow;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const call = (authorization) =>
  route.fetch(new Request('https://noacg.test/api/data/update-window', authorization === undefined ? {} : { headers: { authorization } }));
const ENV = { CRON_SECRET: 'test-cron-secret', GITHUB_DISPATCH_TOKEN: 'ghp_test', VERCEL_GIT_REPO_OWNER: undefined, VERCEL_GIT_REPO_SLUG: undefined };

test('W-5: the route answers 401 without the exact cron Bearer, and calls nothing', async () => {
  await withWorld({ env: ENV, now: WINTER_WINDOW }, async (requests) => {
    for (const authorization of [undefined, '', 'test-cron-secret', 'Bearer ', 'Bearer test-cron-secreT', 'bearer test-cron-secret']) {
      assert.equal((await call(authorization)).status, 401, JSON.stringify(authorization));
    }
    assert.deepEqual(requests, []);
  });
  assert.equal((await route.fetch(new Request('https://noacg.test/api/data/update-window', { method: 'POST' }))).status, 405);
});

test('W-5: outside the window the route does nothing; inside it, it dispatches held-retry.yml on main once', async () => {
  for (const now of [NOON, Date.parse('2026-12-20T01:45:00Z'), Date.parse('2027-07-01T02:45:00Z')]) {
    await withWorld({ env: ENV, now }, async (requests) => {
      const response = await call('Bearer test-cron-secret');
      assert.deepEqual(await response.json(), { ok: true, dispatched: false }, new Date(now).toISOString());
      assert.deepEqual(requests, []);
    });
  }
  for (const now of [Date.parse('2026-12-20T02:45:00Z'), Date.parse('2027-07-01T01:45:00Z')]) {
    await withWorld({ env: ENV, now }, async (requests) => {
      const response = await call('Bearer test-cron-secret');
      assert.deepEqual(await response.json(), { ok: true, dispatched: true });
      assert.equal(requests.length, 1);
      assert.equal(requests[0].url, 'https://api.github.com/repos/NoaCG/NoaCG-Studio/actions/workflows/held-retry.yml/dispatches');
      assert.equal(requests[0].init.method, 'POST');
      assert.equal(requests[0].init.headers.Authorization, 'Bearer ghp_test');
      assert.deepEqual(JSON.parse(requests[0].init.body), { ref: 'main' });
    });
  }
});

test('the route says so when it has no token or GitHub refuses, so the miss shows in the logs', async () => {
  const quietLog = console.error;
  console.error = () => {};
  try {
    await withWorld({ env: { ...ENV, GITHUB_DISPATCH_TOKEN: undefined }, now: WINTER_WINDOW }, async (requests) => {
      assert.equal((await call('Bearer test-cron-secret')).status, 503);
      assert.deepEqual(requests, []);
    });
    await withWorld({ env: ENV, now: WINTER_WINDOW, github: () => new Response('{}', { status: 403 }) }, async () => {
      assert.equal((await call('Bearer test-cron-secret')).status, 502);
    });
  } finally {
    console.error = quietLog;
  }
});

test('both triggers are configured: Vercel\'s cron at 01:45 and 02:45 UTC, and held-retry.yml\'s best-effort tick', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.deepEqual(config.crons.filter((c) => c.path === '/api/data/update-window'), [{ path: '/api/data/update-window', schedule: '45 1,2 * * *' }]);
  const workflow = readFileSync(new URL('../.github/workflows/held-retry.yml', import.meta.url), 'utf8');
  assert.match(workflow, /- cron: '45 1,2 \* \* \*'/);
  assert.match(workflow, /workflow_dispatch: \{\}/);
});
