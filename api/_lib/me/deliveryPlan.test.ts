// The plan door (deliveryPlan.ts) with no network: what a save with a production would do, answered
// under the save's own rules, and nothing written. The rules themselves are the pure module's
// (scripts/delivery-plan.test.mjs); here is what the door adds - who may ask, what it reads of the
// account, and whether a delivered graphic was edited since.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createDeliveryPlanHandler, type PlanResponse } from './deliveryPlan.js';
import { createGraphicSetsHandler } from './graphicSets.js';
import { createGraphicReplaceHandler } from './graphicReplace.js';
import { designStamp, sameDesign } from './designStamp.js';
import { memoryAgentAccessStore } from '../agentAccessStore.js';
import { sha256 } from '../http.js';
import { newGraphicDoc } from '../../../src/model/graphicDoc.js';
import { AGENT_KEY_PREFIX } from '../../../src/entitlements/permissions.js';
import type { SpxTemplate } from '../../../src/model/types.js';

const CAPS = ['AGENT_SAVE_RATE_MAX', 'AGENT_SAVE_USER_RATE_MAX', 'AGENT_DELIVERIES_RATE_MAX'] as const;
const original = new Map(CAPS.map((name) => [name, process.env[name]]));
beforeEach(() => { for (const name of CAPS) process.env[name] = '1000'; });
afterEach(() => {
  for (const [name, value] of original) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const ORIGIN = 'https://noacg.test';
const USER = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const OTHER = '9a1b2c3d-4e5f-4a61-8b72-c3d4e5f6a7b8';
const key = (n: string) => `${AGENT_KEY_PREFIX}${n.repeat(32)}`;
const FULL = key('ab');
const LIBRARY = key('cd');
const NEW_ONLY = key('ef');
const STRANGER = key('01');
const ADD_ONLY = key('23');
const ITEM = 'a'.repeat(64);
const NEXT_ITEM = 'b'.repeat(64);

const template = (name: string, mark = 'v1'): SpxTemplate => ({
  name, type: 'lower-third', resolution: { width: 1920, height: 1080, label: '1920×1080' }, fps: 50,
  html: `<!doctype html><script>window.SPXGCTemplateDefinition = { DataFields: [] };</script><div id="f0">${mark}</div>`,
  css: '', js: 'function play(){} function stop(){} function update(d){} function next(){}',
  fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: name }], settings: { playserver: 'OVERLAY' },
  assets: [{ path: 'img/logo.png', data: 'data:image/png;base64,aGVsbG8=' }], layers: [],
} as unknown as SpxTemplate);
const record = (item = ITEM, mark = 'v1') => newGraphicDoc(template('Strap', mark), { name: 'Strap', origin: { tool: 'noacg-cli', version: '0.13.0', item } });

let calls = 0;
function post(door: string, token: string | null, body: unknown): Request {
  calls += 1;
  const op = `00000000-0000-4000-9000-${String(calls).padStart(12, '0')}`;
  return new Request(`${ORIGIN}/api/me/${door}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-noacg-operation': op, 'x-forwarded-for': `10.7.0.${calls % 250}`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

async function world() {
  const store = memoryAgentAccessStore();
  const grant = (token: string, userId: string, scopes: string[]) => store.createKey({ userId, name: 'k', keyHash: sha256(token), prefix: 'a', scopes: scopes as never });
  await grant(FULL, USER, ['graphics:create', 'graphics:update', 'productions:create', 'productions:edit']);
  await grant(LIBRARY, USER, ['graphics:create']);
  await grant(NEW_ONLY, USER, ['graphics:create', 'productions:create']);
  await grant(ADD_ONLY, USER, ['graphics:create', 'productions:create', 'productions:edit']);
  await grant(STRANGER, OTHER, ['graphics:create', 'productions:create', 'productions:edit']);
  const deps = { store, configured: () => true };
  const plan = createDeliveryPlanHandler(deps);
  const sets = createGraphicSetsHandler(deps);
  const replace = createGraphicReplaceHandler(deps);
  return {
    store,
    save: async (item = ITEM) => {
      const res = await sets.fetch(post('graphic-sets', FULL, { graphics: [record(item)], production: { name: 'News' } }));
      assert.equal(res.status, 201);
      return (await res.json()) as { graphics: Array<{ id: string }>; production: { id: string } };
    },
    update: async (id: string) => replace.fetch(post('graphic-replace', FULL, { replace: id, graphic: record(NEXT_ITEM, 'v2'), unedited: true })),
    replace: async (id: string, item: string, mark: string) => assert.equal((await replace.fetch(post('graphic-replace', FULL, { replace: id, graphic: record(item, mark) }))).status, 201),
    ask: (over: { token?: string | null; item?: string; repeat?: string; production?: unknown; graphics?: unknown } = {}) =>
      plan.fetch(post('delivery-plan', over.token === undefined ? FULL : over.token, {
        graphics: over.graphics ?? [{ name: 'Strap', type: 'lower-third', item: over.item ?? ITEM }],
        production: over.production ?? { name: 'news' },
        ...(over.repeat ? { repeat: over.repeat } : {}),
      })),
  };
}
const read = async (res: Response): Promise<PlanResponse> => {
  assert.equal(res.status, 200);
  return (await res.json()) as PlanResponse;
};

test('a plan names the destination and writes nothing, before the production exists and after', async () => {
  const w = await world();
  const fresh = await read(await w.ask());
  assert.deepEqual([fresh.production, fresh.graphics[0].action, fresh.graphics[0].layer], [{ name: 'news', isNew: true }, 'add', 20]);
  assert.deepEqual([w.store.graphics.length, w.store.productions.length, w.store.operations.size], [0, 0, 0]);

  const saved = await w.save();
  Object.assign(w.store.productions[0].body, { outputSlug: 'news-1' });
  const before = JSON.stringify([w.store.graphics, w.store.productions, w.store.deliveries]);
  const there = await read(await w.ask());
  assert.deepEqual(there.production, { id: saved.production.id, url: `${ORIGIN}/app#/production/${saved.production.id}`, name: 'News', isNew: false, published: true });
  assert.deepEqual([there.graphics[0].action, there.graphics[0].url], ['ask', `${ORIGIN}/app#/graphic/${saved.graphics[0].id}`]);
  assert.match(there.refused!, /already from an earlier delivery/);
  assert.equal(JSON.stringify([w.store.graphics, w.store.productions, w.store.deliveries]), before);
});

test('it asks for exactly what the save asks for, and another account learns nothing', async () => {
  const w = await world();
  await w.save();
  assert.equal((await w.ask({ token: null })).status, 401);
  assert.equal((await w.ask({ token: LIBRARY })).status, 403);
  assert.equal((await w.ask({ token: NEW_ONLY })).status, 403, 'an existing production needs the add line');
  assert.equal((await w.ask({ token: NEW_ONLY, production: { name: 'Another' } })).status, 200);
  const stranger = await read(await w.ask({ token: STRANGER }));
  assert.deepEqual([stranger.production.isNew, stranger.graphics[0].action], [true, 'add']);
  const byId = await w.ask({ token: STRANGER, production: { name: w.store.productions[0].id } });
  assert.equal(byId.status, 400);
  for (const bad of [{ graphics: [] }, { graphics: [{ name: 'Strap', type: 'nope' }] }, { graphics: [{ name: 'Strap', type: 'lower-third', item: 'x' }] }, { repeat: 'replace' }, { production: {} }]) {
    assert.equal((await w.ask(bad)).status, 400, JSON.stringify(bad));
  }
});

test('an update is offered while nobody has touched the design, a new version included, and never after a hand edit', async () => {
  const w = await world();
  const id = (await w.save()).graphics[0].id;
  const action = async () => (await read(await w.ask({ item: NEXT_ITEM, repeat: 'update' }))).graphics[0].action;
  assert.equal(await action(), 'update');
  const doc = w.store.graphics[0].doc;
  // Renamed and filed by hand, and synced by a device that put its picture in Storage: still the design.
  doc.folder = 'Sport';
  doc.updatedAt = '2027-01-01T00:00:00.000Z';
  const logo = doc.template.assets[0].data as string;
  doc.template.assets[0].data = `spx-storage:${USER}/s256-${sha256(logo)}`;
  assert.equal(await action(), 'update');
  await w.replace(id, 'c'.repeat(64), 'v2');
  assert.equal(await action(), 'update', 'a delivered new version is not a hand edit');
  const { template: stored } = w.store.graphics[0].doc;
  const html = stored.html;
  stored.html += '<!-- by hand -->';
  assert.equal(await action(), 'blocked');
  stored.html = html;
  assert.equal(await action(), 'update');
  // The production's own copy edited, the library's not.
  w.store.productions[0].body.graphics[0].template.css = 'p{}';
  assert.equal(await action(), 'blocked');
});

test('a record from before design stamps is untouched only while it still has the stamp it was made with', async () => {
  const w = await world();
  await w.save();
  const doc = w.store.graphics[0].doc;
  delete doc.origin!.design;
  const action = async () => (await read(await w.ask({ item: NEXT_ITEM, repeat: 'update' }))).graphics[0].action;
  assert.equal(await action(), 'update');
  const entry = w.store.productions[0].body.graphics[0];
  const copy = (entry.template = { ...entry.template });
  copy.css = 'p{}';
  assert.equal(await action(), 'blocked', 'edited only in the production');
  copy.css = '';
  assert.equal(await action(), 'update');
  doc.updatedAt = '2027-01-01T00:00:00.000Z';
  assert.equal(await action(), 'blocked');
});

test('an update looks again before it writes, so an edit made after its plan is kept', async () => {
  const w = await world();
  const id = (await w.save()).graphics[0].id;
  const entry = w.store.productions[0].body.graphics[0];
  entry.template = { ...entry.template, css: 'p{}' };
  const refused = await w.update(id);
  assert.equal(refused.status, 400);
  assert.match(await refused.text(), /was edited in the studio/);
  assert.equal(w.store.graphics[0].doc.template.html, template('Strap').html);
  entry.template = { ...entry.template, css: '' };
  assert.equal((await w.update(id)).status, 201);
});

test('an update names the other productions it reaches, stops at an edited copy there, and needs its own permission', async () => {
  const w = await world();
  await w.save();
  const news = w.store.productions[0];
  w.store.productions.push({ ...news, id: '00000000-0000-4000-9000-00000000aaaa', name: 'Late show', body: JSON.parse(JSON.stringify({ ...news.body, name: 'Late show' })) });
  const ask = (token = FULL) => w.ask({ token, item: NEXT_ITEM, repeat: 'update' });
  assert.deepEqual((await read(await ask())).graphics[0].alsoIn, ['Late show']);
  const refused = await ask(ADD_ONLY);
  assert.equal(refused.status, 403);
  assert.match(await refused.text(), /may not save new versions/);
  w.store.productions[1].body.graphics[0].template.css = 'p{}';
  const plan = await read(await ask());
  assert.equal(plan.graphics[0].action, 'blocked');
  assert.match(plan.refused ?? '', /"Late show"/);
});

test('a design is the same whichever way its files are stored, and another when a file or the code changes', () => {
  const t = template('Strap');
  const stamp = designStamp(t);
  const stored = (data: string) => ({ ...t, assets: [{ path: 'img/logo.png', data }] });
  assert.ok(sameDesign(t, stamp));
  // The short name a library record's synced files carry (src/backend/assets.ts `contentHash`).
  assert.ok(sameDesign(stored(`spx-storage:${USER}/${stamp.files[0][2]}`), stamp));
  assert.ok(!sameDesign(stored(`spx-storage:${USER}/${'0'.repeat(8)}`), stamp));
  assert.ok(!sameDesign(stored('data:image/png;base64,b3RoZXI='), stamp));
  assert.ok(!sameDesign({ ...t, assets: [] }, stamp));
  assert.ok(!sameDesign({ ...t, js: '' }, stamp));
});
