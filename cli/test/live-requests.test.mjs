// Every request this tool sends is recorded in scripts/live-tool-requests.json (#4435).
//
// An installed tool stays as it is while the website under it changes, so each deploy is tested against
// the requests of every released version (scripts/live-requests.test.mjs). Here the commands run against
// that record: it answers them, and a request it does not have fails. Then add a new entry beside the old
// one, with `sentBy` the version it ships in; an entry on main is never edited.
//
// `noacg login`'s browser half and the Bridge do not ask `/api/me`. Run `npm run build` first.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { getAsAgent, redeemCode, storeKey } from '../dist/auth.js';
import { cliVersion } from '../dist/config.js';
import { runLogout } from '../dist/commands/logout.js';
import { runOperate } from '../dist/commands/operate.js';
import { makePack } from '../dist/commands/pack.js';
import { runProductions } from '../dist/commands/productions.js';
import { runProfile } from '../dist/commands/profile.js';
import { savePackages } from '../dist/commands/save.js';
import { runStatus } from '../dist/commands/status.js';
import { runWhoami } from '../dist/commands/whoami.js';

const { requests } = JSON.parse(readFileSync(new URL('../../scripts/live-tool-requests.json', import.meta.url), 'utf8'));
const named = (name) => requests.find((r) => r.name === name);
const SITE = 'https://noacg.test';
const KEY = named('log out').request.token;
const GRAPHIC = named('save a new version of a graphic').request.body.replace;
const PRODUCTION = named('stop operating').request.body.production;
const OPERATION = named('save graphics').request.headers['x-noacg-operation'];

/** A request as the record has it: with no version, and the operation id every entry uses. */
function plain({ method, url, token, headers = {}, body }) {
  const { 'x-noacg-operation': operation, 'x-noacg-cli-version': version, ...others } = headers;
  const text = JSON.stringify({ method, url, token, headers: { ...others, ...(version && { version: true }), ...(operation && { operation: true }) }, body });
  return JSON.parse(text.replace(/("origin":\{"tool":"noacg-cli","version":)"[^"]*"/g, '$1"any"').replace(/(deliveries\?id=)[0-9a-f-]{36}/, `$1${OPERATION}`));
}

let sent = [];
let unrecorded = [];
/** Whether the production page is running a practice, not a rehearsal. */
let practice = false;
/** Whether the production is published, and the agent operates it on air. */
let onAir = false;
let files;
const environment = { ...process.env };
const realFetch = globalThis.fetch;

/** The website, answering what the record says it answers. */
async function website(url, init = {}) {
  assert.ok(String(url).startsWith(`${SITE}/api/`), `no request may leave the test: ${url}`);
  const headers = Object.fromEntries(new Headers(init.headers));
  const { authorization, 'content-type': _type, ...rest } = headers;
  if (rest['x-noacg-cli-version']) assert.equal(rest['x-noacg-cli-version'], cliVersion());
  const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body && { bytes: init.body.length };
  const request = plain({ method: init.method ?? 'GET', url: String(url).slice(SITE.length), token: authorization?.replace('Bearer ', ''), headers: rest, body });
  const recorded = requests.filter((r) => isDeepStrictEqual(plain(r.request), request));
  const entry = recorded.find((r) => (r.answer.body.air === true) === onAir) ?? recorded[0];
  if (!entry) {
    unrecorded.push(request);
    // A refusal, so the command stops instead of sending it again.
    return Response.json({ error: { code: 'invalid', message: 'not recorded' } }, { status: 400 });
  }
  sent.push(entry.name);
  const answer = JSON.stringify(entry.answer.body, (key, value) => (key === 'practice' && !practice ? undefined : value)).replace('"/^noacg_ak_[0-9a-f]{64}$/"', JSON.stringify(KEY));
  const operation = rest['x-noacg-operation'] ?? /deliveries\?id=(.+)/.exec(url)?.[1];
  return new Response(operation ? answer.replaceAll(OPERATION, operation) : answer, { status: entry.answer.status });
}

before(async () => {
  files = await mkdtemp(path.join(os.tmpdir(), 'noacg-requests-'));
  await mkdir(path.join(files, 'Strap'));
  await writeFile(path.join(files, 'Strap', 'strap.html'), '<p></p>');
  for (const mark of ['CLAUDECODE', 'CODEX_THREAD_ID', 'ANTIGRAVITY_AGENT', 'AGENT']) delete process.env[mark];
  Object.assign(process.env, { NOACG_URL: SITE, NOACG_AGENT_KEY: KEY, NOACG_CREDENTIALS_DIR: path.join(files, 'config') });
  globalThis.fetch = website;
});
after(async () => {
  globalThis.fetch = realFetch;
  process.env = environment;
  await rm(files, { recursive: true, force: true });
});

/** Run `act` and say which recorded requests it sent, reading a delivery back left out. */
async function sends(act) {
  sent = [];
  unrecorded = [];
  const outcome = await act();
  assert.deepEqual(unrecorded, [], 'add these to scripts/live-tool-requests.json as new entries');
  return { outcome, names: sent.filter((name) => name !== 'read a delivery back') };
}

/** Run a command, which must have understood every answer. */
async function command(run, ...words) {
  const said = [];
  const out = { result: () => {}, say: (line) => said.push(line), log: () => {} };
  const flags = Object.fromEntries(words.filter((w) => w.startsWith('--')).map((w) => [w.slice(2), true]));
  const { outcome, names } = await sends(() => run({ _: words.filter((w) => !w.startsWith('--')), flags }, out));
  assert.equal(outcome, 0, said.join('\n'));
  return names;
}

test('the account, reading and operating commands send what is recorded', async () => {
  assert.deepEqual((await sends(() => redeemCode(SITE, 'code', 'verifier'))).names, ['log in']);
  assert.deepEqual(await command(runWhoami, 'whoami'), ['read the key and its account']);
  await command(runStatus, 'status', OPERATION);
  assert.deepEqual(sent, ['read a delivery back']);
  assert.deepEqual(await command(runProfile, 'profile'), ['read the profile']);
  // Asked for here as the command does: it goes on to write a package, in a browser.
  assert.deepEqual((await sends(() => getAsAgent(SITE, KEY, `profile?favourite=${encodeURIComponent('My look')}`))).names, ['copy a favourite graphic']);
  assert.deepEqual(await command(runProductions, 'productions'), ['list the productions']);
  assert.deepEqual(await command(runProductions, 'productions', PRODUCTION), ['read one production']);

  const read = 'read how operating stands, knowing of shows on air';
  const press = 'read what came of a press, knowing of shows on air';
  for (const where of ['', ' in a practice']) {
    practice = where !== '';
    assert.deepEqual(await command(runOperate, 'operate', 'ask', 'News'), ['ask to operate a production', read]);
    assert.deepEqual(await command(runOperate, 'operate', 'take', 'Anna'), [`press a cue${where}`, press]);
    assert.deepEqual(await command(runOperate, 'operate', 'action', 'Score', 'Home', '1'), [`press a control${where}`, press]);
    assert.deepEqual(await command(runOperate, 'operate', 'all-out'), [`take everything out${where}`, press]);
  }
  onAir = true;
  const ran = 'read what came of a press on air';
  assert.deepEqual(await command(runOperate, 'operate', 'ask', 'News', '--on-air'), ['ask to operate a show on air', 'read how operating a show on air stands']);
  assert.deepEqual(await command(runOperate, 'operate', 'take', 'Anna'), ['press a cue on air', ran]);
  assert.deepEqual(await command(runOperate, 'operate', 'next', 'Anna'), ['press next on air', ran]);
  assert.deepEqual(await command(runOperate, 'operate', 'action', 'Score', 'Home', '1'), ['press a control on air', ran]);
  assert.deepEqual(await command(runOperate, 'operate', 'all-out'), ['take everything out on air', ran]);
  process.env.CODEX_THREAD_ID = 'x';
  assert.deepEqual(await command(runOperate, 'operate', 'ask', 'News', '--on-air'), ['ask to operate a show on air, saying which agent', 'read how operating a show on air stands']);
  onAir = false;
  practice = false;
  assert.deepEqual(await command(runOperate, 'operate', 'ask', 'News'), ['ask to operate a production, saying which agent', read]);
  delete process.env.CODEX_THREAD_ID;
  assert.deepEqual(await command(runOperate, 'operate', 'stop'), ['stop operating']);

  await storeKey(SITE, { key: KEY, prefix: 'noacg_ak_', name: 'Laptop', createdAt: '' });
  delete process.env.NOACG_AGENT_KEY;
  assert.deepEqual(await command(runLogout, 'logout'), ['log out']);
  process.env.NOACG_AGENT_KEY = KEY;
});

test('saving and packing send what is recorded', async () => {
  const doc = named('save graphics').request.body.graphics[0];
  let template = doc.template;
  const bridge = {
    readPackage: async () => ({ imported: { template } }),
    normalize: async () => ({ template }),
    validate: async () => ({ ok: true, merged: { errors: [], warnings: [] } }),
    graphicDoc: async (_template, { name, folder, origin }) => {
      const { folder: _folder, ...rest } = doc;
      return { ...rest, name, template, ...(folder ? { folder } : {}), origin };
    },
    packEntry: async (_template, options) => ({ name: template.name, type: template.type, ...options, html: template.html, css: '', js: '', resolution: template.resolution, fps: template.fps }),
    communityCheck: async () => [],
    timesCues: async () => true,
    rundownTakes: async () => ['osc', 'clip', 'devices', 'sheets'],
    sheetFields: async () => ({ f0: ['values'] }),
  };
  const input = [path.join(files, 'Strap')];
  const production = (name) => named(name).request.body.production;
  const save = async (options) => {
    const { outcome, names } = await sends(() => savePackages(input, { bench: false, ...options }, bridge, () => {}));
    assert.ok(outcome.ok, outcome.error);
    return names;
  };
  assert.deepEqual(await save({ folder: 'Sports' }), ['save graphics']);
  assert.deepEqual(await save({ production: production('save graphics as a new production') }), ['plan a save into a new production', 'save graphics as a new production']);
  assert.deepEqual(await save({ production: production('add graphics to a production'), repeat: 'add' }), ['add graphics to a production']);
  assert.deepEqual(await save({ production: production('save a whole show'), brief: 'A news show' }), ['plan a save of a whole show', 'save a whole show']);
  assert.deepEqual(await save({ production: { name: 'News' }, repeat: 'update' }), ['plan an update of a production', 'save a new version of an unedited graphic']);
  assert.deepEqual(await save({ replace: GRAPHIC }), ['save a new version of a graphic']);

  const pack = async (options) => {
    const { outcome, names } = await sends(() => makePack(input, { name: 'News pack', description: 'One graphic for news', save: true, bench: false, layers: [20], rundown: [{ graphic: 'Strap', label: 'Anna', values: { f0: 'Anna' } }], ...options }, bridge, () => {}));
    assert.ok(outcome.ok, outcome.error);
    return names;
  };
  assert.deepEqual(await pack({}), ['send a package']);
  assert.deepEqual(await pack({ share: { license: 'cc-by-4.0', shownAs: 'Maker', description: 'One graphic for news' } }), ['share a package for review', 'send a package']);

  // A picture too large for one request goes ahead of it.
  template = { ...template, assets: [{ path: 'images/a.png', data: `data:image/png;base64,${'A'.repeat(4_000_000)}` }] };
  assert.deepEqual(await save({}), ['ask which files to send', 'send a file', 'save a graphic with a sent file']);
});

test('no command asks a route that is not recorded', () => {
  const dist = fileURLToPath(new URL('../dist', import.meta.url));
  const asked = readdirSync(dist, { recursive: true })
    .filter((file) => file.endsWith('.js'))
    .flatMap((file) => [...readFileSync(path.join(dist, file), 'utf8').matchAll(/(?:AsAgent\([^,()]+, [^,()]+, ['`]|\}\/api\/me\/)([\w-]+)/g)].map((m) => m[1]));
  const recorded = new Set(requests.map((r) => r.request.url.split(/[/?]/)[3]));
  assert.ok(asked.length > 10, 'the calls are still found');
  assert.deepEqual([...new Set(asked)].filter((route) => !recorded.has(route)), [], 'add its requests to scripts/live-tool-requests.json, and its command above');
});
