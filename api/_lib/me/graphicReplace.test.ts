// The replace door (api/_lib/me/graphicReplace.ts) with no network: a new version of a library graphic
// changes the graphic in place and the copies of it in the caller's own productions, keeps every cue
// as it was, makes no second library record, and refuses a graphic that is not the caller's. The
// store's call stands for migration 0145's one transaction; the SQL is exercised by that migration's
// own self-check and by e2e/configured/agent-access.spec.ts.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createGraphicReplaceHandler, type ReplaceResponse } from './graphicReplace.js';
import { memoryAgentAccessStore, supabaseAgentAccessStore, type AgentAccessStore } from '../agentAccessStore.js';
import { sha256 } from '../http.js';
import { newGraphicDoc } from '../../../src/model/graphicDoc.js';
import { AGENT_KEY_PREFIX } from '../../../src/entitlements/permissions.js';
import type { SpxTemplate } from '../../../src/model/types.js';
import type { DeliveredShow } from '../../../src/model/productionDelivery.js';

const ENV = ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'AGENT_SAVE_RATE_MAX', 'AGENT_SAVE_USER_RATE_MAX'] as const;
const original = new Map(ENV.map((name) => [name, process.env[name]]));
beforeEach(() => {
  for (const name of ENV) delete process.env[name];
  process.env.AGENT_SAVE_RATE_MAX = '1000';
  process.env.AGENT_SAVE_USER_RATE_MAX = '1000';
});
afterEach(() => {
  for (const [name, value] of original) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const ORIGIN = 'https://noacg.test';
const USER = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const OTHER_USER = '9a1b2c3d-4e5f-4a61-8b72-c3d4e5f6a7b8';
const KEY = `${AGENT_KEY_PREFIX}${'ab'.repeat(32)}`;
const OLD_KEY = `${AGENT_KEY_PREFIX}${'cd'.repeat(32)}`;
const OP = '0b7c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8';
const OTHER_OP = '1c8d4e5f-6071-4b82-9ca3-b4c5d6e7f809';
const GRAPHIC = '2d9e5f60-7182-4c93-8db4-c5d6e7f8091a';
const FOREIGN = '3e0f6071-8293-4da4-9ec5-d6e7f8091a2b';
const SHOW = '4f107182-93a4-4eb5-afd6-e7f8091a2b3c';
const TEAM_SHOW = '50218293-a4b5-4fc6-b0e7-f8091a2b3c4d';

function template(name: string, html = '<p>v1</p>', type = 'lower-third'): SpxTemplate {
  return {
    name,
    type,
    resolution: { width: 1920, height: 1080, label: '1920×1080' },
    fps: 50,
    html: `<!doctype html><html><body><script>window.SPXGCTemplateDefinition = { DataFields: [] };</script><div id="f0">${html}</div></body></html>`,
    css: '',
    js: 'function play(){} function stop(){} function update(d){} function next(){}',
    fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: name }],
    settings: { playserver: 'OVERLAY' },
    assets: [],
    layers: [],
  } as unknown as SpxTemplate;
}

const show = (id: string, graphicId: string): DeliveredShow => ({
  id,
  name: 'Evening',
  version: 2,
  graphics: [
    { id: 'pool-1', name: 'Lower strap', type: 'lower-third', savedAt: '2026-12-01T10:00:00.000Z', template: template('Lower strap'), graphicId, layer: 21 },
    { id: 'pool-2', name: 'Clock', type: 'lower-third', savedAt: '2026-12-01T10:00:00.000Z', template: template('Clock'), graphicId: 'someone-else', layer: 20 },
  ],
  cues: [{ id: 'cue-1', sourceId: 'pool-1', label: 'Guest', values: { f0: 'Kept value' } }],
  outputSetup: { v: 1, destinations: [] },
  updatedAt: '2026-12-01T11:00:00.000Z',
});

let clientCounter = 0;
function req(body: unknown, init: { token?: string; op?: string | null } = {}): Request {
  clientCounter += 1;
  const headers: Record<string, string> = { 'x-forwarded-for': `10.8.${Math.floor(clientCounter / 250)}.${clientCounter % 250}`, 'content-type': 'application/json', authorization: `Bearer ${init.token ?? KEY}` };
  if (init.op !== null) headers['x-noacg-operation'] = init.op ?? OP;
  return new Request(`${ORIGIN}/api/me/graphic-replace`, { method: 'POST', headers, body: JSON.stringify(body) });
}

async function world(between: () => void = () => {}) {
  const store = memoryAgentAccessStore();
  await store.createKey({ userId: USER, name: 'Claude Code', keyHash: sha256(KEY), prefix: 'a', scopes: ['graphics:create', 'productions:create', 'productions:edit', 'graphics:update'] });
  await store.createKey({ userId: USER, name: 'Earlier login', keyHash: sha256(OLD_KEY), prefix: 'b', scopes: ['graphics:create', 'productions:create', 'productions:edit'] });
  const lib = newGraphicDoc(template('Strap'), { name: 'Strap', id: GRAPHIC, now: '2026-12-01T09:00:00.000Z', folder: 'Shows', origin: { tool: 'noacg-cli', version: '0.12.0' } });
  lib.entries = [{ id: 'e1', label: 'Saved entry', values: { f0: 'Entry' }, updatedAt: '2026-12-01T09:00:00.000Z' }];
  lib.updatedAt = '2026-12-01T10:00:00.000Z';
  store.graphics.push({ userId: USER, doc: lib });
  store.graphics.push({ userId: OTHER_USER, doc: newGraphicDoc(template('Theirs'), { name: 'Theirs', id: FOREIGN }) });
  store.productions.push({ userId: USER, id: SHOW, name: 'Evening', body: show(SHOW, GRAPHIC) });
  store.productions.push({ userId: USER, id: TEAM_SHOW, name: 'Team night', body: show(TEAM_SHOW, GRAPHIC) });
  store.teamProductions.push({ id: TEAM_SHOW, name: 'Team night', members: [USER] });
  // `between` runs after the door's look and just before the database's write.
  const raced: AgentAccessStore = { ...store, replaceGraphic: async (r) => (between(), store.replaceGraphic(r)) };
  const handler = createGraphicReplaceHandler({ store: raced, configured: () => true, now: () => new Date('2026-12-01T10:30:00.000Z') });
  const fixed = () => newGraphicDoc(template('Strap v2', '<p>v2 fixed</p>'), { name: 'Strap v2', origin: { tool: 'noacg-cli', version: '0.13.0' } });
  return { store, send: (body: unknown, init?: { token?: string; op?: string | null }) => handler.fetch(req(body, init)), fixed };
}

test('a new version replaces the graphic in place and its copy in the production, cues untouched', async () => {
  const { store, send, fixed } = await world();
  const before = structuredClone(store.productions[0].body);
  const res = await send({ replace: GRAPHIC, graphic: fixed() });
  assert.equal(res.status, 201);
  const body = (await res.json()) as ReplaceResponse;
  assert.equal(body.replayed, false);
  assert.deepEqual(body.graphic, { id: GRAPHIC, name: 'Strap', url: `${ORIGIN}/app#/graphic/${GRAPHIC}` });
  assert.deepEqual(body.productions.map((p) => p.id), [SHOW], 'the team production is not written');

  assert.equal(store.graphics.filter((g) => g.userId === USER).length, 1, 'no second library record');
  const lib = store.graphics[0].doc;
  assert.match(lib.template.html, /v2 fixed/);
  assert.equal(lib.template.name, 'Strap', 'the template takes the library name, not the build name');
  assert.equal(lib.name, 'Strap');
  assert.equal(lib.folder, 'Shows');
  assert.deepEqual(lib.entries.map((e) => e.id), ['e1']);
  assert.equal(lib.origin?.version, '0.13.0');
  // The production's stamp was ahead of the API's clock: the new stamp moves past both.
  assert.equal(lib.updatedAt, '2026-12-01T11:00:00.001Z');

  const after = store.productions[0].body;
  assert.deepEqual(after.cues, before.cues, 'every cue keeps its id, values and place');
  const copy = after.graphics[0] as (typeof after.graphics)[number] & { designAt?: string };
  assert.match(copy.template.html, /v2 fixed/);
  assert.equal(copy.template.name, 'Lower strap', 'the pool name stays');
  assert.equal(copy.layer, 21);
  assert.equal(copy.savedAt, lib.updatedAt);
  assert.equal(copy.designAt, lib.updatedAt, 'stamped, so the send-time settle keeps it');
  assert.deepEqual(after.graphics[1], before.graphics[1], 'another graphic is untouched');
  assert.equal(after.updatedAt, lib.updatedAt);
  assert.deepEqual(body.dropped, [], 'the new version keeps the one field');
  assert.doesNotMatch(store.productions[1].body.graphics[0].template.html, /v2 fixed/, 'the team production keeps its copy');
});

test('the same new version sent again replays and writes nothing; another under its operation is a conflict', async () => {
  const { store, send, fixed } = await world();
  assert.equal((await send({ replace: GRAPHIC, graphic: fixed() })).status, 201);
  const once = structuredClone({ g: store.graphics, p: store.productions });
  const again = await send({ replace: GRAPHIC, graphic: fixed() });
  assert.equal(again.status, 200);
  const body = (await again.json()) as ReplaceResponse;
  assert.equal(body.replayed, true);
  assert.deepEqual(body.productions.map((p) => p.id), [SHOW]);
  assert.deepEqual({ g: store.graphics, p: store.productions }, once);
  const other = newGraphicDoc(template('Strap', '<p>v3</p>'), { name: 'Strap' });
  assert.equal((await send({ replace: GRAPHIC, graphic: other })).status, 409);
  assert.equal((await send({ replace: GRAPHIC, graphic: other }, { op: OTHER_OP })).status, 201);
  // Deleted since: the first operation's resend is refused, not answered as there.
  store.deletedGraphics.add(GRAPHIC);
  assert.equal((await send({ replace: GRAPHIC, graphic: fixed() })).status, 400);
});

test('the answer names the fields the new version drops', async () => {
  const { send } = await world();
  const renamed = newGraphicDoc({ ...template('Strap', '<p>v2</p>'), fields: [{ field: 'f1', ftype: 'textfield', title: 'Name', value: '' }] } as SpxTemplate, { name: 'Strap' });
  const body = (await (await send({ replace: GRAPHIC, graphic: renamed })).json()) as ReplaceResponse;
  assert.deepEqual(body.dropped, ['f0']);
});

test('a graphic the account does not own, a deleted one, or no graphic at all is refused with nothing written', async () => {
  const { store, send, fixed } = await world();
  const before = JSON.stringify({ g: store.graphics, p: store.productions });
  for (const id of [FOREIGN, SHOW]) {
    const res = await send({ replace: id, graphic: fixed() }, { op: crypto.randomUUID() });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: { message: string } }).error.message, /No graphic in your library has that id.*Nothing was saved/);
  }
  store.deletedGraphics.add(GRAPHIC);
  assert.equal((await send({ replace: GRAPHIC, graphic: fixed() }, { op: crypto.randomUUID() })).status, 400);
  assert.equal(JSON.stringify({ g: store.graphics, p: store.productions }), before);
  assert.equal(store.operations.size, 0, 'a refusal leaves no claim');
});

test('a pack graphic, another type, a key without the line, a bad id and a missing operation are refused', async () => {
  const { store, send, fixed } = await world();
  const typed = newGraphicDoc(template('Strap', '<p>v2</p>', 'fullscreen'), { name: 'Strap' });
  assert.match(((await (await send({ replace: GRAPHIC, graphic: typed })).json()) as { error: { message: string } }).error.message, /another type/);
  const noLine = await send({ replace: GRAPHIC, graphic: fixed() }, { token: OLD_KEY });
  assert.equal(noLine.status, 403);
  assert.match(((await noLine.json()) as { error: { message: string } }).error.message, /noacg login/);
  assert.equal((await send({ replace: 'not-an-id', graphic: fixed() })).status, 400);
  assert.equal((await send({ replace: GRAPHIC, graphic: fixed() }, { op: null })).status, 400);
  assert.equal((await send({ replace: GRAPHIC, graphic: { name: 'nothing' } })).status, 400);
  (store.graphics[0].doc as { fromPack?: unknown }).fromPack = { id: 'pack', version: 1 };
  assert.match(((await (await send({ replace: GRAPHIC, graphic: fixed() })).json()) as { error: { message: string } }).error.message, /community pack/);
  assert.doesNotMatch(store.graphics[0].doc.template.html, /v2/);
});

test('a database without migration 0145 answers 404, which a CLI never reads as leave to save a copy', async () => {
  const { store, send, fixed } = await world();
  store.noReplaceFunction = true;
  const res = await send({ replace: GRAPHIC, graphic: fixed() });
  assert.equal(res.status, 404);
  assert.match(((await res.json()) as { error: { message: string } }).error.message, /cannot save a new version/);
  assert.equal(store.graphics.filter((g) => g.userId === USER).length, 1);
});

// #4537: an update (`unedited`) is written only over what the door looked at. The locks themselves are
// the database's: e2e/configured/agent-access.spec.ts runs them on two connections.
type World = Awaited<ReturnType<typeof world>>;

/** A world whose graphic a delivery of today stored, so an unedited update is taken, with `edit`
 *  made between the look and the write of the first `times` tries. */
async function delivered(edit: (w: World) => void, times = 1) {
  let tries = 0;
  const w = await world(() => {
    tries += 1;
    if (tries <= times) edit(w);
  });
  const lib = w.store.graphics[0].doc;
  lib.createdAt = lib.updatedAt;
  w.store.productions[0].body.graphics[0].template = template('Strap');
  return { ...w, tries: () => tries, update: (op = OP) => w.send({ replace: GRAPHIC, graphic: w.fixed(), unedited: true }, { op }) };
}
let clock = 0;
const later = () => new Date(Date.parse('2026-12-01T12:00:00.000Z') + (clock += 1)).toISOString();
const message = async (res: Response) => ((await res.json()) as { error: { code: string; message: string } }).error;

test('a design edited in the studio between the look and the write is kept, in the library and in a production', async () => {
  const edits: Array<[string, (w: World) => void]> = [
    ['the library graphic', ({ store }) => {
      Object.assign(store.graphics[0].doc.template, { css: '.by-hand{}' });
      store.graphics[0].doc.updatedAt = later();
    }],
    ['a copy in a production', ({ store }) => {
      Object.assign(store.productions[0].body.graphics[0].template, { css: '.by-hand{}' });
      store.productions[0].body.updatedAt = later();
    }],
    ['a production that takes the graphic just then', ({ store }) => {
      const added = show('60718293-a4b5-4fc6-b0e7-f8091a2b3c4d', GRAPHIC);
      Object.assign(added.graphics[0].template, { css: '.by-hand{}' });
      store.productions.push({ userId: USER, id: added.id, name: 'Late', body: added });
    }],
  ];
  for (const [what, edit] of edits) {
    const w = await delivered(edit);
    const res = await w.update();
    assert.equal(res.status, 400, what);
    assert.match((await message(res)).message, /was edited in the studio since it was delivered/, what);
    const stored = JSON.stringify({ g: w.store.graphics, p: w.store.productions });
    assert.match(stored, /by-hand/, `${what}: the edit is kept`);
    assert.doesNotMatch(stored, /v2 fixed/, `${what}: nothing was written anywhere`);
    assert.equal(w.store.operations.size, 0, `${what}: no claim is left`);
  }
});

test('a cue typed between the look and the write is kept, and the update still lands', async () => {
  const w = await delivered(({ store }) => {
    store.productions[0].body.cues[0].values = { f0: 'Typed just now' };
    store.productions[0].body.updatedAt = later();
  });
  assert.equal((await w.update()).status, 201);
  assert.equal(w.tries(), 2, 'looked at again, then written');
  assert.deepEqual(w.store.productions[0].body.cues[0].values, { f0: 'Typed just now' });
  assert.match(w.store.productions[0].body.graphics[0].template.html, /v2 fixed/);
});

test('records that keep moving are left alone after the third look', async () => {
  const w = await delivered(({ store }) => { store.productions[0].body.updatedAt = later(); }, Infinity);
  const res = await w.update();
  assert.equal(res.status, 409);
  const { code, message: said } = await message(res);
  assert.equal(code, 'conflict', 'the code whose message a released CLI prints as it is');
  assert.match(said, /Nothing was saved\. Run the same command again\./);
  assert.equal(w.tries(), 3);
  assert.equal(w.store.operations.size, 0);
  assert.doesNotMatch(w.store.graphics[0].doc.template.html, /v2 fixed/);
});

test('an update sent again after it landed is answered, a hand edit since included, and the edit is kept', async () => {
  const w = await delivered(() => {});
  assert.equal((await w.update()).status, 201);
  Object.assign(w.store.graphics[0].doc.template, { css: '.by-hand{}' });
  w.store.graphics[0].doc.updatedAt = later();
  const again = await w.update();
  assert.equal(again.status, 200);
  assert.equal(((await again.json()) as ReplaceResponse).replayed, true);
  assert.equal(w.store.graphics[0].doc.template.css, '.by-hand{}');
  assert.equal((await w.update(OTHER_OP)).status, 400, 'another operation is a new update, and the design is edited');
});

test('a personal row left behind by a production that moved to a team blocks no update', async () => {
  const w = await delivered(({ store }) => { store.productions[1].body.updatedAt = later(); });
  assert.equal((await w.update()).status, 201);
  assert.equal(w.tries(), 1);
  // That row keeps the first version, which is no edit: the next update lands too.
  assert.match(w.store.productions[1].body.graphics[0].template.html, /v1/);
  assert.equal((await w.update(OTHER_OP)).status, 201);
});

test('a save that names the graphic itself replaces it whatever changed, as before', async () => {
  const w = await delivered(({ store }) => {
    Object.assign(store.graphics[0].doc.template, { css: '.by-hand{}' });
    store.graphics[0].doc.updatedAt = later();
  });
  assert.equal((await w.send({ replace: GRAPHIC, graphic: w.fixed() })).status, 201);
  assert.match(w.store.graphics[0].doc.template.html, /v2 fixed/);
});

test('the version replaced is kept, one only; a replay, a refusal and the same design leave it', async () => {
  const { store, send, fixed } = await world();
  const doc = store.graphics[0].doc;
  const v1 = structuredClone({ template: doc.template, origin: doc.origin });
  const next = (html: string) => ({ ...fixed(), template: template('Built', html) });
  assert.equal((await send({ replace: GRAPHIC, graphic: next('<p>v2</p>') })).status, 201);
  const kept = structuredClone(doc.previous);
  assert.deepEqual(kept, { template: v1.template, origin: v1.origin, replacedAt: doc.updatedAt });

  assert.equal((await send({ replace: GRAPHIC, graphic: next('<p>v2</p>') })).status, 200, 'a replay');
  assert.equal((await send({ replace: GRAPHIC, graphic: { ...fixed(), template: template('Built', '<p>v3</p>', 'fullscreen') } }, { op: OTHER_OP })).status, 400);
  assert.equal((await send({ replace: GRAPHIC, graphic: next('<p>v2</p>') }, { op: crypto.randomUUID() })).status, 201, 'the same design again');
  assert.deepEqual(doc.previous, { ...kept, replacedAt: doc.updatedAt });

  // Saves in a row keep the version before the first of them.
  assert.equal((await send({ replace: GRAPHIC, graphic: next('<p>try</p>') }, { op: crypto.randomUUID() })).status, 201);
  assert.deepEqual(doc.previous, { ...kept, replacedAt: doc.updatedAt });
  // Somebody touched it since: what they left is the version kept.
  doc.template.html = '<p>v2</p>';
  doc.updatedAt = new Date(Date.parse(doc.updatedAt) + 1).toISOString();

  assert.equal((await send({ replace: GRAPHIC, graphic: next('<p>v3</p>') }, { op: crypto.randomUUID() })).status, 201);
  assert.match(doc.previous!.template.html, /v2/);
  assert.equal('previous' in doc.previous!, false, 'one copy, never a chain');
  // A Restore leaves the two stamps equal and the design stamp gone: the version restored is kept.
  delete doc.origin!.design;
  assert.equal((await send({ replace: GRAPHIC, graphic: next('<p>after</p>') }, { op: crypto.randomUUID() })).status, 201);
  assert.match(doc.previous!.template.html, /v3/);
  // An hour later the save before counts as the version in use.
  doc.updatedAt = doc.previous!.replacedAt = new Date(Date.parse(doc.updatedAt) - 3_600_000).toISOString();
  assert.equal((await send({ replace: GRAPHIC, graphic: next('<p>v4</p>') }, { op: crypto.randomUUID() })).status, 201);
  assert.match(doc.previous!.template.html, /after/);
  assert.doesNotMatch(JSON.stringify(store.productions), /"previous"/);
});

test('a database without migration 0206 saves as before it, keeping no version', async (t) => {
  process.env.SUPABASE_URL = 'https://db.noacg.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
  for (const unedited of [false, true]) {
    const w = await delivered(() => {});
    const asked: string[] = [];
    const mocked = t.mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
      const fn = String(url).split('/rpc/')[1];
      if (!fn) return Response.json([]);
      asked.push(fn);
      return fn === 'agent_replace_graphic_kept'
        ? Response.json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 })
        : Response.json({ outcome: 'replaced', name: 'Strap', updatedAt: '2026-12-01T12:00:00.000Z', productions: [], dropped: [] });
    });
    const warned = t.mock.method(console, 'warn', () => {});
    const store: AgentAccessStore = { ...w.store, replaceGraphic: supabaseAgentAccessStore().replaceGraphic };
    const res = await createGraphicReplaceHandler({ store, configured: () => true }).fetch(req({ replace: GRAPHIC, graphic: w.fixed(), ...(unedited ? { unedited } : {}) }));
    assert.equal(res.status, 201);
    assert.deepEqual(asked, ['agent_replace_graphic_kept', unedited ? 'agent_replace_graphic_seen' : 'agent_replace_graphic']);
    assert.match(String(warned.mock.calls[0].arguments[0]), /version before is not kept/);
    mocked.mock.restore();
    warned.mock.restore();
  }
});

test('a database without migration 0203 writes the update as before, and says so in the log', async (t) => {
  process.env.SUPABASE_URL = 'https://db.noacg.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
  const w = await delivered(() => {});
  const asked: Array<[string, Record<string, unknown>]> = [];
  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, init?: RequestInit) => {
    const fn = String(url).split('/rpc/')[1];
    if (!fn) return Response.json([]);
    asked.push([fn, JSON.parse(String(init?.body)) as Record<string, unknown>]);
    return fn === 'agent_replace_graphic'
      ? Response.json({ outcome: 'replaced', name: 'Strap', updatedAt: '2026-12-01T12:00:00.000Z', productions: [], dropped: [] })
      : Response.json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 });
  });
  const warned = t.mock.method(console, 'warn', () => {});
  const store: AgentAccessStore = { ...w.store, replaceGraphic: supabaseAgentAccessStore().replaceGraphic };
  const res = await createGraphicReplaceHandler({ store, configured: () => true }).fetch(req({ replace: GRAPHIC, graphic: w.fixed(), unedited: true }));
  assert.equal(res.status, 201);
  assert.deepEqual(asked.map(([fn]) => fn), ['agent_replace_graphic_kept', 'agent_replace_graphic_seen', 'agent_replace_graphic']);
  const { p_seen, ...same } = asked[1][1];
  assert.ok(p_seen);
  assert.deepEqual(asked[0][1], asked[1][1]);
  assert.deepEqual(asked[2][1], same);
  assert.match(String(warned.mock.calls[1].arguments[0]), /without comparing/);
});
