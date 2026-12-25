// guards: api/data/**, api/output/**, api/me/**, api/events.ts, api/_lib/**, src/control/**, src/backend/**, src/model/productionData.ts, scripts/live-requests.json, scripts/live-tool-requests.json, scripts/live-paths.json, scripts/live-paths.mjs, scripts/cleanup-proof.mjs, vercel.json
//
// THE REQUESTS AN OPEN PAGE SENDS ARE ANSWERED AS BEFORE (#756; docs/work-specs/live-safe-migrations/
// spec.md L11 and AC-14).
//
// A page open for a show keeps its own code, but its `/api` requests go to the newest deploy.
// scripts/live-requests.json records each request such a page sends and what it reads in the answer.
// Here every one is sent to this branch's own route, with the database and the network stubbed.
//
// - `request` and `answer` are the promise: once on main they are never edited. A new kind of request
//   is a new entry beside the old one. An answer may gain fields; a text between slashes is a pattern.
// - The usage counts and the file of an OGraf package are not sent by code this test can run, so a change
//   to what a page sends there is recorded by hand.
// - `database` (by function, table or storage name), `upstream` and `reaches` (what the route must
//   pass on to the database) describe the server, so they follow the routes when those change.
//
// TO REMOVE A REQUEST: stop sending it, land that, wait 14 days, then move it to `removed` as
// `{ "path": "<its name>", "unusedSince": "<commit on main>" }`. The build asks the same proof as for a
// path (scripts/live-paths.mjs). When its whole path is removed there, the entry just goes.
//
// THE INSTALLED COMMAND LINE TOOL (#4435) asks `/api/me` the same way, from any version ever released.
// scripts/live-tool-requests.json has each request the released versions send, by the versions that send
// it. Nothing tells us which versions are still installed, so those entries never leave.
// cli/test/live-requests.test.mjs refuses a request of today's tool that is not in it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import './lib/tsResolve.mjs';
import { mainRecord, newRemovals, readPathRecord, removalProblems } from './live-paths.mjs';

const RECORD = 'scripts/live-requests.json';
const TOOL_RECORD = 'scripts/live-tool-requests.json';
const KEY = '55555555-5555-4555-8555-555555555555';
const EMPTY = { requests: [], removed: [] };
const record = JSON.parse(readFileSync(RECORD, 'utf8'));
const tool = JSON.parse(readFileSync(TOOL_RECORD, 'utf8'));
/** The tool's requests, each with the account they share and a key allowed what that version's login asks for. */
const toolRequests = tool.requests.map(({ scopes, ...r }) => ({ ...r, database: { ...tool.database, agent_key_resolve: { id: KEY, user_id: tool.database.users.id, scopes }, ...r.database } }));
const SITE = 'https://noacg.test';
const DATABASE = 'http://127.0.0.1:9';
const paths = readPathRecord().paths;
const pathOf = (entry) => entry.request.url.split('?')[0];
const named = (name) => record.requests.find((r) => r.name === name);

/** Where `got` lacks what `want` says, as a path; null when it has it all. */
function lacks(want, got, at = 'the answer') {
  if (typeof want === 'string' && /^\/.+\/$/.test(want)) return typeof got === 'string' && new RegExp(want.slice(1, -1)).test(got) ? null : at;
  if (want === null || typeof want !== 'object') return isDeepStrictEqual(want, got) ? null : at;
  if (got === null || typeof got !== 'object' || Array.isArray(want) !== Array.isArray(got)) return at;
  if (Array.isArray(want) && want.length !== got.length) return at;
  return Object.keys(want).map((k) => lacks(want[k], got[k], `${at}.${k}`)).find(Boolean) ?? null;
}

/** What an entry holds for good; only what the server's own side holds may follow the server. */
const kept = (r) => [r.request, r.answer, r.scopes];

/** What main promises that `mine` no longer does. */
function broken(mine, main, livePaths) {
  const gone = new Set(mine.removed.map((r) => r.path));
  return main.requests
    .filter((r) => !gone.has(r.name) && livePaths.includes(pathOf(r)))
    .filter((r) => !mine.requests.some((m) => m.name === r.name && isDeepStrictEqual(kept(m), kept(r))))
    .map((r) => r.name);
}

/** The same for the tool, whose entries never leave. */
const brokenTool = (mine, main) => broken({ requests: mine.requests, removed: [] }, main, main.requests.map(pathOf));

// ── The routes, with the database stubbed ─────────────────────────────────────

const environment = { ...process.env };
let routes;
let entry;
let reached;
let client = 0;

/** The database, answering as the entry being sent says. */
async function database(url, init) {
  const { pathname, search, searchParams } = new URL(url instanceof Request ? url.url : url);
  const name = /^\/rest\/v1\/(?:rpc\/)?(\w+)/.exec(pathname)?.[1] ?? /^\/(?:storage|auth)\/v1\/(?:admin\/|object\/(?=list|info))?(\w+)/.exec(pathname)?.[1];
  assert.ok(String(url).startsWith(DATABASE) && name, `no request may leave the test: ${url}`);
  reached.push({ name, sent: decodeURIComponent(search) });
  if (typeof init?.body === 'string') reached.push({ name, sent: JSON.parse(init.body) });
  const known = entry.database?.[name] ?? null;
  // Of a list of rows, those the request asks for, by the columns the entry gives them.
  const asked = [...searchParams].filter(([, v]) => v.startsWith('eq.'));
  const answer = Array.isArray(known) ? known.filter((row) => asked.every(([column, v]) => row?.[column] === undefined || String(row[column]) === v.slice(3))) : known;
  // A table read asks for a list; one object is a list of one.
  const rows = !pathname.includes('/rpc/') && pathname.startsWith('/rest/') && !Array.isArray(answer) ? (answer === null ? [] : [answer]) : answer;
  const single = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object');
  return Response.json(single ? answer : rows);
}

before(async () => {
  Object.assign(process.env, { SUPABASE_URL: DATABASE, SUPABASE_SECRET_KEY: 'sb_secret_test' });
  const { feedNetwork } = await import('../api/_lib/feedFetch.ts');
  feedNetwork.current = {
    lookup: async () => [{ address: '93.184.215.14', family: 4 }],
    request: async () => ({ status: 200, headers: { 'content-type': 'application/json' }, body: (async function* () { yield new TextEncoder().encode(JSON.stringify(entry.upstream)); })(), cancel: () => {} }),
  };
  routes = {
    '/api/data/': (await import('../api/data/[...path].ts')).default,
    '/api/output/assets': (await import('../api/output/assets.ts')).default,
    '/api/events': (await import('../api/events.ts')).default,
    '/api/me/': (await import('../api/me/[...path].ts')).default,
  };
});
after(() => {
  process.env = environment;
});

/** Run `act` with `fetch` answered by `stub`, and only then: the removal proof asks the real network. */
async function withFetch(stub, act) {
  const real = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    return await act();
  } finally {
    globalThis.fetch = real;
  }
}

/** Send a recorded request to this branch's route: what is wrong with the answer, or null. */
const send = (recorded) => withFetch(database, () => answered(recorded));
async function answered(recorded) {
  entry = recorded;
  reached = [];
  const { method, url, token, headers, body } = recorded.request;
  const file = body?.bytes && new Uint8Array(body.bytes);
  const route = Object.entries(routes).find(([path]) => url.startsWith(path))?.[1];
  assert.ok(route, `this test does not run the route of ${url}: add it to \`routes\``);
  const response = await route.fetch(new Request(SITE + url, {
    method,
    headers: { 'x-forwarded-for': `203.0.113.${++client}`, ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': file ? 'application/octet-stream' : 'application/json' } : {}) },
    body: file || (body && JSON.stringify(body)),
  }));
  const text = await response.text();
  if (response.status !== recorded.answer.status) return `it answers ${response.status}, not ${recorded.answer.status}: ${text}`;
  if (recorded.answer.text !== undefined && text !== recorded.answer.text) return 'its text changed';
  const missing = recorded.answer.body && lacks(recorded.answer.body, JSON.parse(text));
  if (missing) return `${missing} changed: ${text}`;
  for (const [name, want] of Object.entries(recorded.reaches ?? {})) {
    const got = reached.filter((r) => r.name === name).map((r) => r.sent);
    if (!got.some((sent) => (typeof want === 'string' ? String(sent).includes(want) : !lacks(want, sent)))) return `${name} is no longer given ${JSON.stringify(want)}, but ${JSON.stringify(got)}`;
  }
  return null;
}

test('this branch answers every request an open page or an installed tool may send as it was answered before', async () => {
  for (const recorded of [...record.requests, ...toolRequests]) assert.equal(await send(recorded), null, `${recorded.name} (${recorded.request.method} ${recorded.request.url})`);
});

test('a request or answer on main is never edited, and leaves only with its proof', async () => {
  const main = mainRecord(RECORD, EMPTY);
  assert.deepEqual(broken(record, main, paths), [], `${RECORD} edits or lacks what main records: add a new entry, or see the top of this file to remove one`);
  assert.deepEqual(await removalProblems(newRemovals(record, main)), []);
  assert.deepEqual(brokenTool(tool, mainRecord(TOOL_RECORD, EMPTY)), [], `${TOOL_RECORD} edits or lacks what main records: an installed tool still sends it, so add a new entry`);
});

test('the stubbed database is gone once a request is sent, so a removal proof reads the real network', async () => {
  const real = globalThis.fetch;
  await send(record.requests[0]);
  assert.equal(globalThis.fetch, real);
});

test('every route a live page asks is here', () => {
  assert.deepEqual(paths.filter((p) => p.startsWith('/api/') && !record.requests.some((r) => pathOf(r) === p)), [], `add its requests to ${RECORD}`);
});

// ── What today's pages send ───────────────────────────────────────────────────

test('what a page sends today is recorded', async () => {
  const [data, sound, ograf, feed, json, connect] = await Promise.all(
    ['control/productionDataApi', 'backend/productionAudio', 'backend/productionOgraf', 'control/feedSource', 'control/jsonSource', 'control/connectorReview'].map((f) => import(`../src/${f}.ts`)),
  );
  const { request: loadSound } = named('load a sound');
  const { request: openPackage } = named('open an OGraf package');
  const address = 'https://scores.example/live';
  let sent = [];
  const answers = [];
  const page = async (url, init = {}) => {
    sent.push({ method: init.method ?? 'GET', url: String(url), ...(new Headers(init.headers).get('authorization') ? { token: new Headers(init.headers).get('authorization').replace('Bearer ', '') } : {}), ...(init.body ? { body: JSON.parse(init.body) } : {}) });
    return Response.json(answers.shift() ?? {});
  };
  const sample = (key) => connect.readConnectorSample({ fetcher: page, endpoint: address, key, sourceId: key && 'scores', wait: async () => {}, now: () => 0 });
  const asked = named("read the agent's sample").request.body.asked;
  await withFetch(page, async () => {
    for (const [names, act] of [
      [["read the production's data"], () => data.fetchProductionData('key')],
      [["write the production's data"], () => data.patchProductionData('key', named("write the production's data").request.body)],
      [['load a sound'], () => sound.publishedSoundLoader('slug', loadSound.body.version)({ hash: loadSound.body.hash }).catch(() => {})],
      [['open an OGraf package'], () => ograf.publishedOgrafBase('slug', openPackage.body.version)(openPackage.body.revision)],
      [['read a news feed'], () => page(feed.feedRouteUrl(address))],
      [['read a JSON address'], () => page(json.jsonRouteUrl(address))],
      [['sample a JSON address'], () => sample(null)],
      [['ask an agent for a sample', "read the agent's sample"], () => { answers.push({ waiting: true, asked }, { ok: true, sample: 1 }); return sample('key'); }],
    ]) {
      sent = [];
      await act();
      assert.deepEqual(sent, names.map((name) => named(name).request), `a page's request changed: keep the old entry in ${RECORD} and add the new one`);
    }
  });
});

// ── Each way to break it ──────────────────────────────────────────────────────

test('a route that refuses, drops or renames is caught', async () => {
  const patch = named("write the production's data");
  assert.match(await send({ ...patch, request: { ...patch.request, method: 'PUT' } }), /answers 405, not 200/);
  assert.match(await send({ ...patch, answer: { status: 200, body: { tree: {} } } }), /the answer\.tree changed/);
  assert.match(await send({ ...patch, reaches: { control_data_patch: { p_other: 1 } } }), /control_data_patch is no longer given/);
  const save = toolRequests.find((r) => r.name === 'save graphics');
  assert.match(await send({ ...save, request: { ...save.request, headers: {} } }), /answers 400, not 201/);
});

test('an entry edited or dropped is refused, unless it is declared or its path is gone', () => {
  const [first, ...rest] = record.requests;
  const edited = { ...record, requests: [{ ...first, answer: { status: 204 } }, ...rest] };
  assert.deepEqual(broken(edited, record, paths), [first.name]);
  assert.deepEqual(broken({ ...record, requests: rest }, record, paths), [first.name]);
  assert.deepEqual(broken({ ...record, requests: [{ ...first, database: {} }, ...rest] }, record, paths), []);
  assert.deepEqual(broken({ requests: rest, removed: [{ path: first.name, unusedSince: 'abc1234' }] }, record, paths), []);
  assert.deepEqual(broken({ ...record, requests: rest }, record, paths.filter((p) => p !== pathOf(first))), []);
  assert.deepEqual(brokenTool({ requests: tool.requests.slice(1), removed: [{ path: tool.requests[0].name }] }, tool), [tool.requests[0].name]);
  // An installed tool's key was never allowed more than its login asked for.
  const [asked, ...others] = tool.requests;
  assert.deepEqual(brokenTool({ requests: [{ ...asked, scopes: [...(asked.scopes ?? []), 'another:scope'] }, ...others] }, tool), [asked.name]);
});
