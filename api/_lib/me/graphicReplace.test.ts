// The replace door (api/_lib/me/graphicReplace.ts) with no network: a new version of a library graphic
// changes the graphic in place and the copies of it in the caller's own productions, keeps every cue
// as it was, makes no second library record, and refuses a graphic that is not the caller's. The
// store's call stands for migration 0145's one transaction; the SQL is exercised by that migration's
// own self-check and by e2e/configured/agent-access.spec.ts.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createGraphicReplaceHandler, type ReplaceResponse } from './graphicReplace.js';
import { memoryAgentAccessStore } from '../agentAccessStore.js';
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

async function world() {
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
  const handler = createGraphicReplaceHandler({ store, configured: () => true, now: () => new Date('2026-12-01T10:30:00.000Z') });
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
