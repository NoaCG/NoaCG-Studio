// The set door (api/_lib/me/graphicSets.ts) with no network: a set arrives whole or not at all,
// and sending it again - after a failure, a lost answer or a restart that rebuilt the records -
// never adds a second copy. The store's set call stands for migration 0093's one transaction; the
// SQL itself is exercised by that migration's own self-check (created, replayed, conflict, and a
// failing second record leaving nothing) and by e2e/configured/agent-access.spec.ts.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { canonicalJson, createGraphicSetsHandler, MAX_SET_GRAPHICS, payloadHash, type SetResponse } from './graphicSets.js';
import { createDeliveriesHandler } from './deliveries.js';
import { createGraphicsHandler } from './graphics.js';
import type { DeliveryReceipt } from './deliveryReceipt.js';
import { memoryAgentAccessStore } from '../agentAccessStore.js';
import { sha256 } from '../http.js';
import { newGraphicDoc } from '../../../src/model/graphicDoc.js';
import { AGENT_KEY_PREFIX } from '../../../src/entitlements/permissions.js';
import type { SpxTemplate } from '../../../src/model/types.js';

const ENV = ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'AGENT_SAVE_RATE_MAX', 'AGENT_SAVE_USER_RATE_MAX', 'AGENT_DELIVERIES_RATE_MAX'] as const;
const original = new Map(ENV.map((name) => [name, process.env[name]]));
beforeEach(() => {
  for (const name of ENV) delete process.env[name];
  process.env.AGENT_SAVE_RATE_MAX = '1000';
  process.env.AGENT_SAVE_USER_RATE_MAX = '1000';
  process.env.AGENT_DELIVERIES_RATE_MAX = '1000';
});
afterEach(() => {
  for (const [name, value] of original) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const ORIGIN = 'https://noacg.test';
const USER = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const KEY = `${AGENT_KEY_PREFIX}${'ab'.repeat(32)}`;
const SECOND_KEY = `${AGENT_KEY_PREFIX}${'cd'.repeat(32)}`;
const READ_ONLY_KEY = `${AGENT_KEY_PREFIX}${'ef'.repeat(32)}`;
const PRODUCTION_KEY = `${AGENT_KEY_PREFIX}${'01'.repeat(32)}`;
const EDIT_KEY = `${AGENT_KEY_PREFIX}${'02'.repeat(32)}`;
const OP = '0b7c3d4e-5f60-4a71-8b92-a3b4c5d6e7f8';
const OTHER_OP = '1c8d4e5f-6071-4b82-9ca3-b4c5d6e7f809';

function template(name: string): SpxTemplate {
  return {
    name,
    type: 'lower-third',
    resolution: { width: 1920, height: 1080, label: '1920×1080' },
    fps: 50,
    html: '<!doctype html><html><body><script>window.SPXGCTemplateDefinition = { DataFields: [] };</script><div id="f0"></div></body></html>',
    css: '',
    js: 'function play(){} function stop(){} function update(d){} function next(){}',
    fields: [{ field: 'f0', ftype: 'textfield', title: 'Name', value: name }],
    settings: { playserver: 'OVERLAY' },
    assets: [],
    layers: [],
  } as unknown as SpxTemplate;
}

/** The three records the bridge would build - built afresh on every call, with new client ids and
 *  timestamps, exactly as a restarted CLI would build them again. */
const NAMES = ['Strap', 'Score', 'Clock'];
const threeRecords = (names = NAMES) => names.map((name) => newGraphicDoc(template(name), { name, origin: { tool: 'noacg-cli', version: '0.12.0' } }));

let clientCounter = 0;
function req(path: string, init: { token?: string | null; body?: unknown; op?: string | null; raw?: string } = {}): Request {
  clientCounter += 1;
  const headers: Record<string, string> = { 'x-forwarded-for': `10.9.${Math.floor(clientCounter / 250)}.${clientCounter % 250}`, 'content-type': 'application/json' };
  if (init.token !== null) headers.authorization = `Bearer ${init.token ?? KEY}`;
  if (init.op !== null) headers['x-noacg-operation'] = init.op ?? OP;
  const body = init.raw ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined);
  return new Request(`${ORIGIN}${path}`, { method: body !== undefined ? 'POST' : 'GET', headers, body });
}

async function world() {
  const store = memoryAgentAccessStore();
  await store.createKey({ userId: USER, name: 'Claude Code', keyHash: sha256(KEY), prefix: 'a', scopes: ['graphics:create'] });
  await store.createKey({ userId: USER, name: 'Codex', keyHash: sha256(SECOND_KEY), prefix: 'b', scopes: ['graphics:create'] });
  await store.createKey({ userId: USER, name: 'read only', keyHash: sha256(READ_ONLY_KEY), prefix: 'c', scopes: ['graphics:read'] });
  await store.createKey({ userId: USER, name: 'Claude Code, productions', keyHash: sha256(PRODUCTION_KEY), prefix: 'd', scopes: ['graphics:create', 'productions:create'] });
  await store.createKey({ userId: USER, name: 'Claude Code, productions and adds', keyHash: sha256(EDIT_KEY), prefix: 'e', scopes: ['graphics:create', 'productions:create', 'productions:edit'] });
  store.emails.set(USER, 'maker@example.test');
  const deps = { store, configured: () => true };
  const sets = createGraphicSetsHandler(deps);
  const deliveries = createDeliveriesHandler(deps);
  return {
    store,
    graphics: createGraphicsHandler(deps),
    send: (records: unknown[], init: { token?: string | null; op?: string | null; production?: unknown } = {}) =>
      sets.fetch(req('/api/me/graphic-sets', { body: { graphics: records, ...(init.production !== undefined ? { production: init.production } : {}) }, ...init })),
    sendRaw: (raw: string) => sets.fetch(req('/api/me/graphic-sets', { raw })),
    readBack: async (id: string): Promise<{ status: number; receipt?: DeliveryReceipt }> => {
      const res = await deliveries.fetch(req(`/api/me/deliveries?id=${id}`));
      return { status: res.status, ...(res.status === 200 ? ((await res.json()) as { receipt: DeliveryReceipt }) : {}) };
    },
  };
}

/** Everything the set may have written, to show that a refusal or a failure wrote none of it. */
const footprint = (w: Awaited<ReturnType<typeof world>>) => ({ graphics: w.store.graphics.length, receipts: w.store.deliveries.length, claims: w.store.operations.size });
const NOTHING = { graphics: 0, receipts: 0, claims: 0 };

test('three validated graphics arrive as three library items, with every exact link, verified by readback', async () => {
  const w = await world();
  const res = await w.send(threeRecords());
  assert.equal(res.status, 201);
  const body = (await res.json()) as SetResponse;
  assert.equal(body.operationId, OP);
  assert.equal(body.replayed, false);
  assert.deepEqual(body.graphics.map((g) => g.name), NAMES, 'answered in the order sent');
  for (const g of body.graphics) assert.equal(g.url, `${ORIGIN}/app#/graphic/${g.id}`);
  assert.deepEqual(footprint(w), { graphics: 3, receipts: 3, claims: 1 });
  assert.ok(w.store.graphics.every((g) => g.userId === USER), 'all three are the account\'s own');
  assert.deepEqual(new Set(w.store.graphics.map((g) => g.doc.id)), new Set(body.graphics.map((g) => g.id)), 'the server minted the ids it stored');
  assert.equal(body.receipt.state, 'saved');
  assert.equal(body.receipt.destination, 'library');
  assert.equal(body.receipt.verified, false, 'the write\'s own answer is acceptance, not verification');
  assert.deepEqual(body.receipt.account, { id: USER, email: 'maker@example.test' });

  // The Phase 2 readback, by the operation: all three, in order, verified.
  const back = await w.readBack(OP);
  assert.equal(back.status, 200);
  assert.equal(back.receipt!.verified, true);
  assert.equal(back.receipt!.state, 'saved');
  assert.deepEqual(back.receipt!.resources.map((r) => [r.id, r.state, r.link]), body.graphics.map((g) => [g.id, 'saved', g.url]));
  // And by each resource.
  for (const g of body.graphics) assert.equal((await w.readBack(g.id)).receipt?.operationId, OP);
});

test('one invalid record refuses the whole set before anything is written', async () => {
  const w = await world();
  const records: unknown[] = threeRecords();
  records[1] = { ...(records[1] as object), template: { ...(records[1] as { template: object }).template, html: '<p>no definition</p>' } };
  const res = await w.send(records);
  assert.equal(res.status, 400);
  const { error } = (await res.json()) as { error: { message: string } };
  assert.match(error.message, /^Graphic 2 \("Score"\): .*SPXGCTemplateDefinition.* Nothing was saved\.$/);
  assert.deepEqual(footprint(w), NOTHING);
});

test('an interrupted write leaves nothing, and the same request then delivers the set exactly once', async () => {
  const w = await world();
  w.store.failSetAt = 2; // the third record's insert fails, after the first two were staged
  const failed = await w.send(threeRecords());
  assert.equal(failed.status, 500);
  assert.match(((await failed.json()) as { error: { message: string } }).error.message, /send the same request again; it is never saved twice/);
  assert.deepEqual(footprint(w), NOTHING, 'no partial set: no record, no receipt, no claim');
  assert.equal((await w.readBack(OP)).status, 404, 'and the readback says nothing arrived');

  w.store.failSetAt = null;
  const retried = await w.send(threeRecords());
  assert.equal(retried.status, 201);
  const first = (await retried.json()) as SetResponse;
  assert.deepEqual(footprint(w), { graphics: 3, receipts: 3, claims: 1 });

  // A lost answer, a timeout, a restarted CLI: the same operation, the records built afresh.
  for (let i = 0; i < 3; i += 1) {
    const again = await w.send(threeRecords());
    assert.equal(again.status, 200);
    const replay = (await again.json()) as SetResponse;
    assert.equal(replay.replayed, true);
    assert.deepEqual(replay.graphics, first.graphics, 'the same ids and links, in the same order');
    assert.equal(replay.receipt.state, 'saved');
  }
  assert.deepEqual(footprint(w), { graphics: 3, receipts: 3, claims: 1 }, 'the counts never move');
});

test('a different payload, or another credential, under a used operation is refused and writes nothing', async () => {
  const w = await world();
  assert.equal((await w.send(threeRecords())).status, 201);
  const before = footprint(w);

  const changed = await w.send(threeRecords(['Strap', 'Score', 'Clock 2']));
  assert.equal(changed.status, 409);
  const { error } = (await changed.json()) as { error: { code: string; message: string } };
  assert.equal(error.code, 'conflict');
  assert.match(error.message, new RegExp(`noacg status ${OP}`));
  assert.equal((await w.send(threeRecords().slice(0, 2))).status, 409, 'a subset is a different payload too');
  assert.equal((await w.send(threeRecords(), { token: SECOND_KEY })).status, 409, 'another key cannot replay this key\'s operation');
  assert.deepEqual(footprint(w), before);

  // An operation id a single save already used is not a set's to claim.
  assert.equal((await w.graphics.fetch(req('/api/me/graphics', { body: threeRecords()[0], op: OTHER_OP }))).status, 201);
  const reused = await w.send(threeRecords(), { op: OTHER_OP });
  assert.equal(reused.status, 409);
});

test('a database without 0093 answers as a deployment without the set door, having written nothing', async () => {
  const w = await world();
  w.store.noSetFunction = true;
  const res = await w.send(threeRecords());
  assert.equal(res.status, 404, 'the CLI saving one graphic then uses the single save door');
  assert.deepEqual(footprint(w), NOTHING);
});

test('a single save that reuses the operation of a set does not change what the set replays', async () => {
  const w = await world();
  const first = (await (await w.send(threeRecords())).json()) as SetResponse;
  assert.equal((await w.graphics.fetch(req('/api/me/graphics', { body: threeRecords()[0] }))).status, 201, 'the single door records its receipt under OP too');
  const replay = (await (await w.send(threeRecords())).json()) as SetResponse;
  assert.deepEqual(replay.graphics, first.graphics, 'still the three of the set, in order');
});

test('a replay says what is there now: a graphic deleted since reads missing', async () => {
  const w = await world();
  const first = (await (await w.send(threeRecords())).json()) as SetResponse;
  w.store.deletedGraphics.add(first.graphics[1].id);
  const replay = (await (await w.send(threeRecords())).json()) as SetResponse;
  assert.deepEqual(replay.receipt.resources.map((r) => r.state), ['saved', 'missing', 'saved']);
  assert.equal(replay.receipt.state, 'missing');
  assert.equal(w.store.graphics.length, 3, 'and it is not quietly saved again');
});

test('the set door refuses what it cannot make idempotent or bounded, before any write', async () => {
  const w = await world();
  assert.equal((await w.send(threeRecords(), { op: null })).status, 400, 'no operation id');
  assert.equal((await w.send(threeRecords(), { op: 'x,resource_id.neq.0' })).status, 400, 'an operation id that is not a uuid');
  assert.equal((await w.send([])).status, 400, 'an empty set');
  const many = Array.from({ length: MAX_SET_GRAPHICS + 1 }, (_, i) => `G${i}`);
  assert.equal((await w.send(threeRecords(many))).status, 400, `more than ${MAX_SET_GRAPHICS}`);
  assert.equal((await w.sendRaw('{"graphics": [')).status, 400, 'not JSON');
  const huge = threeRecords();
  huge[0].template.assets = [{ path: 'a.png', data: `data:image/png;base64,${'A'.repeat(2_000_000)}` }];
  huge[1].template.assets = [{ path: 'b.png', data: `data:image/png;base64,${'A'.repeat(2_100_000)}` }];
  assert.equal((await w.send(huge)).status, 413, 'the whole set shares the save door\'s 4 MB');
  assert.equal((await w.send(threeRecords(), { token: null })).status, 401);
  assert.equal((await w.send(threeRecords(), { token: READ_ONLY_KEY })).status, 403, 'it rides graphics:create and nothing else');
  assert.deepEqual(footprint(w), NOTHING);
});

test('the payload hash is the content: key order, ids and timestamps do not change it, a value does', () => {
  assert.equal(canonicalJson({ b: 1, a: [{ d: 2, c: undefined }, null] }), '{"a":[{"d":2},null],"b":1}');
  const [a, b] = [threeRecords(), threeRecords()];
  assert.notEqual(a[0].id, b[0].id);
  assert.equal(payloadHash(a), payloadHash(b), 'rebuilt records are the same payload');
  assert.notEqual(payloadHash(a), payloadHash([a[1], a[0], a[2]]), 'the order is part of the set');
  assert.notEqual(payloadHash(a), payloadHash(threeRecords(['Strap', 'Score', 'Clock!'])));
  assert.match(payloadHash(a), /^[0-9a-f]{64}$/, 'the shape 0093\'s check constraint accepts');
  // A production joins the payload; a library-only set hashes exactly as before it existed.
  assert.equal(payloadHash(a, undefined), payloadHash(a));
  assert.notEqual(payloadHash(a, { name: 'News' }), payloadHash(a));
  assert.notEqual(payloadHash(a, { name: 'News' }), payloadHash(a, { name: 'News 2' }));
  assert.equal(payloadHash(a, { name: 'News' }), payloadHash(b, { name: 'News' }));
});

// ── The production destination (docs/AGENT_SAVE.md §11, migration 0094) ─────────────────────

const RUNDOWN = {
  name: 'Evening news',
  cues: [
    { graphic: 'Score', label: 'Kick-off', values: { f0: '0-0' } },
    { graphic: 'Strap', label: 'Anna Andersson' },
    { graphic: 'Score', label: 'Half time', values: { f0: '1-0' } },
  ],
};
const madeProductions = (w: Awaited<ReturnType<typeof world>>) => w.store.productions.length;

test('a set with a production destination arrives as its graphics and a ready production, verified by readback', async () => {
  const w = await world();
  const res = await w.send(threeRecords(), { token: PRODUCTION_KEY, production: RUNDOWN });
  assert.equal(res.status, 201, await res.clone().text());
  const body = (await res.json()) as SetResponse;
  assert.deepEqual(footprint(w), { graphics: 3, receipts: 3, claims: 1 });
  assert.equal(madeProductions(w), 1);
  const made = w.store.productions[0];
  assert.equal(made.userId, USER, 'in the account of the key that delivered it');
  assert.deepEqual(body.production, { id: made.id, name: 'Evening news', url: `${ORIGIN}/app#/production/${made.id}` });
  // The record: the set's graphics pooled by their library ids, the rundown in the order sent, and
  // the graphic the rundown never named still reachable at the end.
  assert.equal(made.body.id, made.id);
  assert.deepEqual(made.body.graphics.map((g) => g.graphicId), body.graphics.map((g) => g.id));
  const pool = new Map(made.body.graphics.map((g) => [g.id, g.name]));
  assert.deepEqual(made.body.cues.map((c) => [pool.get(c.sourceId), c.label, c.values.f0]), [
    ['Score', 'Kick-off', '0-0'],
    ['Strap', 'Anna Andersson', 'Strap'],
    ['Score', 'Half time', '1-0'],
    ['Clock', 'Clock', 'Clock'],
  ]);
  // The receipt opens the production, and lists it after the graphics.
  assert.equal(body.receipt.destination, 'production');
  assert.equal(body.receipt.link, body.production!.url);
  assert.deepEqual(body.receipt.resources.map((r) => [r.kind, r.state]), [['graphic', 'saved'], ['graphic', 'saved'], ['graphic', 'saved'], ['production', 'saved']]);

  // Readback by the operation, and by the production's own id, verifies the same delivery.
  for (const id of [OP, made.id]) {
    const back = await (async () => {
      const r = await createDeliveriesHandler({ store: w.store, configured: () => true }).fetch(req(`/api/me/deliveries?id=${id}`, { token: PRODUCTION_KEY }));
      return (await r.json()) as { receipt: DeliveryReceipt };
    })();
    assert.equal(back.receipt.verified, true);
    assert.equal(back.receipt.operationId, OP);
    assert.equal(back.receipt.link, body.production!.url);
  }
});

test('device cues and clips arrive locked or waiting, with the devices they send to, and again as the same production', async () => {
  const w = await world();
  const production = {
    name: 'Gala', devices: [{ name: 'Desk', host: '192.168.1.40' }],
    cues: [{ label: 'Lights', osc: { device: 'Desk', address: '/cue/go' } }, { graphic: 'Strap', label: 'Anna' }, { label: 'Film', clip: { name: 'Film', kind: 'clip' } }],
  };
  for (const status of [201, 200]) {
    const res = await w.send(threeRecords(), { token: PRODUCTION_KEY, production });
    assert.equal(res.status, status, await res.clone().text());
  }
  assert.equal(madeProductions(w), 1);
  const { cues, oscDestinations } = w.store.productions[0].body;
  assert.deepEqual(oscDestinations?.map((d) => [d.name, d.host, d.port]), [['Desk', '192.168.1.40', 8000]]);
  assert.deepEqual(cues.map((c) => c.label), ['Lights', 'Anna', 'Film', 'Score', 'Clock']);
  assert.deepEqual(cues[0].control, { v: 1, kind: 'held', message: { v: 1, kind: 'osc', destinationId: oscDestinations![0].id, address: '/cue/go', args: [] } });
  assert.deepEqual(cues[2].control, { v: 1, kind: 'wanted', file: 'clip', name: 'Film' });
});

test('the same production delivery again answers the same production; another production under it is refused', async () => {
  const w = await world();
  const first = (await (await w.send(threeRecords(), { token: PRODUCTION_KEY, production: RUNDOWN })).json()) as SetResponse;
  for (let i = 0; i < 3; i += 1) {
    const again = await w.send(threeRecords(), { token: PRODUCTION_KEY, production: RUNDOWN });
    assert.equal(again.status, 200);
    const replay = (await again.json()) as SetResponse;
    assert.equal(replay.replayed, true);
    assert.deepEqual(replay.graphics, first.graphics);
    assert.deepEqual(replay.production, first.production, 'the same production, not a second one');
  }
  assert.equal((await w.send(threeRecords(), { token: PRODUCTION_KEY, production: { ...RUNDOWN, name: 'Late news' } })).status, 409);
  assert.equal((await w.send(threeRecords(), { token: PRODUCTION_KEY })).status, 409, 'the same graphics without the production are another delivery');
  assert.deepEqual(footprint(w), { graphics: 3, receipts: 3, claims: 1 });
  assert.equal(madeProductions(w), 1);

  // Deleted since: the replay says so rather than claiming a production that is gone.
  w.store.deletedProductions.add(first.production!.id);
  const gone = (await (await w.send(threeRecords(), { token: PRODUCTION_KEY, production: RUNDOWN })).json()) as SetResponse;
  assert.equal(gone.receipt.resources[gone.receipt.resources.length - 1].state, 'missing');
  assert.equal(gone.receipt.state, 'missing');
});

test('a library-only set stays library-only, whatever the key may do', async () => {
  const w = await world();
  const res = await w.send(threeRecords(), { token: PRODUCTION_KEY });
  assert.equal(res.status, 201);
  const body = (await res.json()) as SetResponse;
  assert.equal(body.production, undefined);
  assert.equal(body.receipt.destination, 'library');
  assert.ok(body.receipt.resources.every((r) => r.kind === 'graphic'));
  assert.equal(madeProductions(w), 0);
});

test('a graphics-only key is refused a production clearly, and nothing is written', async () => {
  const w = await world();
  const res = await w.send(threeRecords(), { production: RUNDOWN });
  assert.equal(res.status, 403);
  const { error } = (await res.json()) as { error: { message: string } };
  assert.match(error.message, /not make productions\. Nothing was saved\./);
  assert.match(error.message, /noacg login/);
  assert.match(error.message, /library only/);
  assert.deepEqual(footprint(w), NOTHING);
  assert.equal(madeProductions(w), 0);
  assert.equal((await w.readBack(OP)).status, 404);
});

test('a production that fails to write leaves nothing, and the same request then makes it once', async () => {
  const w = await world();
  w.store.failSetAt = 3; // after the three records, the production's insert fails
  assert.equal((await w.send(threeRecords(), { token: PRODUCTION_KEY, production: RUNDOWN })).status, 500);
  assert.deepEqual(footprint(w), NOTHING, 'no record, receipt or claim survives a failed production');
  assert.equal(madeProductions(w), 0);
  w.store.failSetAt = null;
  assert.equal((await w.send(threeRecords(), { token: PRODUCTION_KEY, production: RUNDOWN })).status, 201);
  assert.equal((await w.send(threeRecords(), { token: PRODUCTION_KEY, production: RUNDOWN })).status, 200);
  assert.equal(madeProductions(w), 1);

  // A database without 0094 says it cannot make a production, having written nothing.
  const old = await world();
  old.store.noProductionFunction = true;
  const res = await old.send(threeRecords(), { token: PRODUCTION_KEY, production: RUNDOWN });
  assert.equal(res.status, 404);
  assert.match(((await res.json()) as { error: { message: string } }).error.message, /cannot make a production in a delivery yet/);
  assert.deepEqual(footprint(old), NOTHING);
});

test('a production request it cannot build is refused before any write', async () => {
  const w = await world();
  const refused = async (production: unknown, records = threeRecords()) => {
    const res = await w.send(records, { token: PRODUCTION_KEY, production });
    assert.equal(res.status, 400, JSON.stringify(production));
    return ((await res.json()) as { error: { message: string } }).error.message;
  };
  assert.match(await refused({ name: '  ' }), /production\.name/);
  assert.match(await refused('Evening news'), /must be an object/);
  assert.match(await refused({ name: 'x', cues: [{ graphic: 'Nope', label: 'a' }] }), /"Nope", which is not a graphic in this set/);
  assert.match(await refused({ name: 'x', cues: [{ graphic: 'Strap' }] }), /label/);
  assert.match(await refused({ name: 'x', cues: [{ graphic: 'Strap', label: 'a', duration: '0:30' }] }), /cue 1: `duration`/);
  // Rows that are no graphic: only a message or a wanted file, and never one that says it is unlocked.
  const film = { label: 'Film', clip: { name: 'Film' } };
  assert.match(await refused({ name: 'x', cues: [{ ...film, graphic: 'Strap' }] }), /cue 1 holds `graphic` and `clip`/);
  assert.match(await refused({ name: 'x', cues: [{ clip: { name: 'Film' } }] }), /cue 1.*label/);
  assert.match(await refused({ name: 'x', cues: [film, { label: 'Go', osc: { device: 'Desk', address: '/go' } }] }), /cue 2 \("Go"\) `osc` names the device "Desk"/);
  for (const key of ['control', 'held', 'sent', 'source']) {
    assert.match(await refused({ name: 'x', cues: [{ graphic: 'Strap', label: 'a', [key]: 'control' }] }), new RegExp(`\`${key}\` is written by the studio only`));
  }
  assert.match(await refused({ name: 'x', oscDestinations: [] }), /has no `oscDestinations`/);
  assert.match(await refused({ name: 'x', devices: [{ name: 'Desk', host: 'a b' }] }), /Device "Desk"/);
  assert.match(await refused({ name: 'x', sheets: [{ name: 'Results', link: 'https://example.com', shape: 'values' }] }), /Sheet "Results"/);
  assert.match(await refused({ name: 'x', layers: [0] }), /layers/);
  assert.match(await refused({ name: 'x', layers: [20, 21, 22, 23] }), /layers/);
  assert.match(await refused({ name: 'x' }, threeRecords(['Strap', 'Strap', 'Clock'])), /both named "Strap"/);
  assert.deepEqual(footprint(w), NOTHING);
  assert.equal(madeProductions(w), 0);
});

// ── Folders and pins handed over (show-control-surfaces AC-6) ─────────────────────────────────

const HANDED_OVER = {
  ...RUNDOWN,
  folders: [{ name: 'Scores', cues: ['Kick-off', 'Half time'], mode: 'together' }],
  pins: [{ cue: 'Anna Andersson' }, { folder: 'Scores' }],
};

test('a production delivered with folders and pins opens with them: the folder gathered, the pins by id, nothing collapsed', async () => {
  const w = await world();
  const res = await w.send(threeRecords(), { token: PRODUCTION_KEY, production: HANDED_OVER });
  assert.equal(res.status, 201, await res.clone().text());
  const made = w.store.productions[0].body as unknown as {
    cues: Array<{ id: string; label: string; folderId?: string }>;
    folders: Array<Record<string, unknown>>;
    profile: { pinnedItems: Array<{ kind: string; id: string }> };
  };
  const [folder] = made.folders;
  assert.deepEqual(made.folders, [{ id: folder.id, name: 'Scores', mode: 'together' }]);
  assert.deepEqual(made.cues.map((c) => [c.label, c.folderId === folder.id]), [['Kick-off', true], ['Half time', true], ['Anna Andersson', false], ['Clock', false]]);
  const anna = made.cues.find((c) => c.label === 'Anna Andersson')!;
  assert.deepEqual(made.profile, { v: 1, arrange: {}, pinnedItems: [{ kind: 'cue', id: anna.id }, { kind: 'folder', id: folder.id }] });
});

test('a pin or folder naming a missing or shared label is refused by name, and nothing is written', async () => {
  const w = await world();
  const refused = async (production: unknown) => {
    const res = await w.send(threeRecords(), { token: PRODUCTION_KEY, production });
    assert.equal(res.status, 400, JSON.stringify(production));
    return ((await res.json()) as { error: { message: string } }).error.message;
  };
  assert.match(await refused({ ...RUNDOWN, pins: [{ cue: 'Weather' }] }), /A pin names the cue "Weather", and no cue is labelled that\./);
  const shared = { name: 'x', cues: [{ graphic: 'Strap', label: 'Sponsor' }, { graphic: 'Score', label: 'Sponsor' }], pins: [{ cue: 'Sponsor' }] };
  assert.match(await refused(shared), /which 2 cues share: row 1 \(Strap\) and row 2 \(Score\)/);
  assert.match(await refused({ ...RUNDOWN, pins: [{ folder: 'Scores' }] }), /no folder is named that/);
  assert.match(await refused({ name: 'x', pins: [{ cue: 'Clock' }] }), /need the rundown \(`cues`\)/);
  assert.match(await refused({ ...RUNDOWN, folders: [{ name: 'A', cues: ['Kick-off'], mode: 'through' }] }), /Play through/);
  assert.deepEqual(footprint(w), NOTHING);
  assert.equal(madeProductions(w), 0);
});

test('shared data and its bindings arrive on the new production, are refused by name when they match nothing, and join the hash only when given', async () => {
  const w = await world();
  const shared = { data: { match: { score: 0 } }, bindings: { Strap: { f0: 'match.score' } } };
  const wrong = await w.send(threeRecords(), { token: PRODUCTION_KEY, production: { name: 'Match', ...shared, bindings: { Strap: { f7: 'match.score' } } } });
  assert.equal(wrong.status, 400);
  assert.match(((await wrong.json()) as { error: { message: string } }).error.message, /"Strap" has no field "f7"/);
  assert.deepEqual(footprint(w), NOTHING);
  assert.equal((await w.send(threeRecords(), { token: PRODUCTION_KEY, production: { name: 'Match', ...shared } })).status, 201);
  const { data, bindings } = w.store.productions[0].body;
  assert.deepEqual({ data, bindings }, shared);
  const docs = threeRecords();
  assert.notEqual(payloadHash(docs, { name: 'Match', ...shared } as never), payloadHash(docs, { name: 'Match' }));
});

test('folders and pins join the hash only when given, so every request journaled before them hashes as it did', () => {
  const a = threeRecords();
  assert.equal(payloadHash(a, { name: 'News' }), payloadHash(a, { name: 'News', folders: undefined, pins: undefined } as never));
  assert.notEqual(payloadHash(a, RUNDOWN), payloadHash(a, HANDED_OVER as never));
});

// ── Added to an existing production (#3429, migration 0144) ──────────────────────────────────

const LIVE_ID = '7d1e2f30-4a5b-4c6d-8e7f-90a1b2c3d4e5';
const OTHER_USER = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

/** A production the account already runs, published, with what the live path reads of it. */
function liveProduction(extra: Record<string, unknown> = {}) {
  return {
    id: LIVE_ID, name: 'Morning Show', version: 2, updatedAt: '2026-12-01T10:00:00.000Z',
    hostedSlug: 'morning-show', outputSlug: 'morning-out', publishedAt: '2026-12-01T09:00:00.000Z', publishedRecord: { digest: 'abc' },
    outputSetup: { v: 1, destinations: [{ kind: 'caspar' }] },
    graphics: [{ id: 'pool-host', name: 'Strap', layer: 20, graphicId: 'lib-host' }],
    cues: [{ id: 'cue-host', sourceId: 'pool-host', label: 'Host', values: { f0: 'Host' } }],
    ...extra,
  };
}

async function withLive(extra: Record<string, unknown> = {}) {
  const w = await world();
  w.store.productions.push({ userId: USER, id: LIVE_ID, name: 'Morning Show', body: liveProduction(extra) as never });
  const stored = () => w.store.productions.find((p) => p.id === LIVE_ID)!.body as unknown as ReturnType<typeof liveProduction> & { cues: Array<{ id: string; sourceId: string; label: string }>; graphics: Array<{ id: string; name: string; layer: number; graphicId: string; designAt?: string; savedAt?: string }> };
  return { ...w, stored };
}

const errorOf = async (res: Response) => ((await res.json()) as { error: { message: string } }).error.message;

test('one save adds a graphic to an existing production by name: the last cue, Off, and nothing else of the record moves', async () => {
  const w = await withLive();
  const before = JSON.parse(JSON.stringify(w.stored()));
  const res = await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: '  morning   show ' } });
  assert.equal(res.status, 201, await res.clone().text());
  const body = (await res.json()) as SetResponse;
  assert.deepEqual(body.production, { id: LIVE_ID, name: 'Morning Show', url: `${ORIGIN}/app#/production/${LIVE_ID}`, added: true });
  assert.equal(madeProductions(w), 1, 'no second production');
  const after = w.stored();
  // The pool and the rundown grew by one each, at the end; the cue is the graphic's, seeded.
  assert.deepEqual(after.graphics.slice(0, 1), before.graphics);
  assert.deepEqual(after.cues.slice(0, 1), before.cues);
  const pooled = after.graphics[1];
  assert.deepEqual([pooled.name, pooled.layer, pooled.graphicId], ['Lower third', 21, body.graphics[0].id]);
  assert.equal(pooled.designAt, pooled.savedAt, 'the copy is stamped as the studio stamps an add');
  assert.deepEqual(after.cues.map((c) => [c.sourceId, c.label]), [['pool-host', 'Host'], [pooled.id, 'Lower third']]);
  assert.ok(after.updatedAt > before.updatedAt, 'a new revision stamp, after the stored one');
  // NOTHING ON AIR CHANGES: the publication bookkeeping and the output set-up are exactly as they
  // were; only the pool, the rundown and the stamp moved. A cue has no on-air state in the record,
  // so a new one is Off; the live path's own rows (control_*) are never written by this door.
  const untouched = (r: Record<string, unknown>) => { const { graphics: _g, cues: _c, updatedAt: _u, ...rest } = r; return rest; };
  assert.deepEqual(untouched(after as never), untouched(before));
  assert.equal('live' in (after as object) || 'onAir' in (after as object), false);
  // The receipt names the production as an add, here and on readback.
  assert.deepEqual(body.receipt.resources[body.receipt.resources.length - 1], { kind: 'production', id: LIVE_ID, state: 'saved', link: body.production!.url, added: true });
  const back = await createDeliveriesHandler({ store: w.store, configured: () => true }).fetch(req(`/api/me/deliveries?id=${OP}`, { token: EDIT_KEY }));
  const readBack = ((await back.json()) as { receipt: DeliveryReceipt }).receipt.resources;
  assert.equal(readBack[readBack.length - 1]?.added, true);
});

test('by the production id, the readback answers the latest delivery into it: the add, not the make', async () => {
  const w = await world();
  let tick = Date.parse('2026-12-01T10:00:00.000Z');
  w.store.now = () => new Date((tick += 1000)).toISOString();
  const made = (await (await w.send(threeRecords(), { token: EDIT_KEY, production: RUNDOWN })).json()) as SetResponse;
  const productionId = made.production!.id;
  const add = await w.send(threeRecords(['Extra']), { token: EDIT_KEY, op: OTHER_OP, production: { name: 'Evening news' } });
  assert.equal(add.status, 201, await add.clone().text());
  const added = (await add.json()) as SetResponse;
  assert.equal(added.production?.added, true);
  const read = (id: string) => createDeliveriesHandler({ store: w.store, configured: () => true }).fetch(req(`/api/me/deliveries?id=${id}`, { token: EDIT_KEY }));

  const byProduction = ((await (await read(productionId)).json()) as { receipt: DeliveryReceipt }).receipt;
  assert.equal(byProduction.operationId, OTHER_OP, 'the add, made later, is the answer');
  assert.deepEqual(byProduction.resources.map((r) => [r.kind, r.id, r.added ?? false]), [
    ['graphic', added.graphics[0].id, false],
    ['production', productionId, true],
  ]);
  assert.equal(byProduction.link, `${ORIGIN}/app#/production/${productionId}`);
  // By the operation or the graphic, each delivery still answers as itself.
  assert.equal(((await (await read(OP)).json()) as { receipt: DeliveryReceipt }).receipt.resources.length, 4, 'the make: three graphics and the production');
  assert.equal(((await (await read(made.graphics[0].id)).json()) as { receipt: DeliveryReceipt }).receipt.operationId, OP);
  assert.equal(((await (await read(added.graphics[0].id)).json()) as { receipt: DeliveryReceipt }).receipt.operationId, OTHER_OP);
});

test('an add by id, first, replays as it was made, and never adds twice', async () => {
  const w = await withLive();
  const ask = { name: LIVE_ID.toUpperCase(), first: true };
  const first = (await (await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: ask })).json()) as SetResponse;
  assert.equal(first.production?.added, true);
  assert.deepEqual(w.stored().cues.map((c) => c.label), ['Lower third', 'Host']);
  for (let i = 0; i < 2; i += 1) {
    const again = await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: ask });
    assert.equal(again.status, 200);
    const replay = (await again.json()) as SetResponse;
    assert.equal(replay.replayed, true);
    assert.deepEqual(replay.production, first.production);
  }
  assert.equal(w.stored().cues.length, 2, 'the same request again adds nothing');
  assert.deepEqual(footprint(w), { graphics: 1, receipts: 1, claims: 1 });
});

test('a resent create replays the production it made, even though a production of that name now exists', async () => {
  const w = await world();
  const made = (await (await w.send(threeRecords(), { token: PRODUCTION_KEY, production: RUNDOWN })).json()) as SetResponse;
  // The same request again from a key that may not add: still the replay of the create, not an add.
  const again = await w.send(threeRecords(), { token: PRODUCTION_KEY, production: RUNDOWN });
  assert.equal(again.status, 200, await again.clone().text());
  assert.deepEqual(((await again.json()) as SetResponse).production, made.production);
  // A NEW delivery naming it now adds to it - and needs the add line.
  const add = await w.send(threeRecords(['Extra']), { token: PRODUCTION_KEY, op: OTHER_OP, production: { name: 'Evening news' } });
  assert.equal(add.status, 403);
  assert.match(await errorOf(add), /may not add graphics to an existing production\. Nothing was saved\. Run `noacg login` again/);
  assert.equal(madeProductions(w), 1);
});

test('a key without the add line is refused an existing production, naming the fix, and nothing is written', async () => {
  const w = await withLive();
  const before = JSON.stringify(w.stored());
  const res = await w.send(threeRecords(['Lower third']), { token: PRODUCTION_KEY, production: { name: 'Morning Show' } });
  assert.equal(res.status, 403);
  assert.match(await errorOf(res), /noacg login/);
  assert.deepEqual(footprint(w), NOTHING);
  assert.equal(JSON.stringify(w.stored()), before);
  // A graphics-only key is refused before any production is looked up, as it always was.
  assert.equal((await w.send(threeRecords(['Lower third']), { production: { name: 'Morning Show' } })).status, 403);
});

test('an add is refused, with nothing written, for an unknown id, a shared name, a team production, or a timed cue before it', async () => {
  const w = await withLive();
  const refused = async (production: unknown, status = 400) => {
    const res = await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production });
    assert.equal(res.status, status, JSON.stringify(production));
    return errorOf(res);
  };
  assert.match(await refused({ name: '9e8d7c6b-5a49-4382-9716-a5b4c3d2e1f0' }), /No production of yours has the id/);
  assert.match(await refused({ name: 'No such show', first: true }), /`first` places cues in an existing production/);
  assert.match(await refused({ name: 'Morning Show', layers: [20] }), /Layer 20 is already taken/);
  // Another account's production of the same id is not the caller's.
  w.store.productions.push({ userId: OTHER_USER, id: '9e8d7c6b-5a49-4382-9716-a5b4c3d2e1f0', name: 'Theirs', body: liveProduction({ id: 'x' }) as never });
  assert.match(await refused({ name: '9e8d7c6b-5a49-4382-9716-a5b4c3d2e1f0' }), /No production of yours has the id/);
  w.store.productions.push({ userId: USER, id: 'b0c1d2e3-f4a5-4b6c-8d7e-8f9a0b1c2d3e', name: 'morning show', body: liveProduction({ id: 'y' }) as never });
  assert.match(await refused({ name: 'Morning Show' }), /2 of your productions are named "Morning Show" \(.*\)\. Name the one to add to by its id/);
  // A team production of a team the caller is not in (#3451: a member adds to it, below).
  w.store.teamProductions.push({ id: 'c1d2e3f4-a5b6-4c7d-8e9f-a0b1c2d3e4f5', name: 'Team night', members: [OTHER_USER] });
  assert.match(await refused({ name: 'c1d2e3f4-a5b6-4c7d-8e9f-a0b1c2d3e4f5' }), /No production of yours has the id/);
  assert.deepEqual(footprint(w), NOTHING);

  const timed = await withLive({ cues: [{ id: 'cue-host', sourceId: 'pool-host', label: 'Host', values: {}, auto: { after: 10, then: 'next' } }] });
  const res = await timed.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Morning Show' } });
  assert.equal(res.status, 400);
  assert.match(await errorOf(res), /takes the next cue by itself when its timer ends/);
  assert.deepEqual(footprint(timed), NOTHING);
  assert.equal((await timed.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Morning Show', first: true } })).status, 201);
});

test('a production a device saves in between is read again and added to once; one that keeps moving is refused', async () => {
  const w = await withLive();
  w.store.movesBeforeAdd = 2;
  const res = await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Morning Show' } });
  assert.equal(res.status, 201, await res.clone().text());
  assert.equal(w.stored().cues.length, 2);
  assert.deepEqual(footprint(w), { graphics: 1, receipts: 1, claims: 1 });

  const busy = await withLive();
  busy.store.movesBeforeAdd = 5;
  const refused = await busy.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Morning Show' } });
  assert.equal(refused.status, 503, 'retryable: the CLI resends the same operation by itself');
  assert.match(await errorOf(refused), /kept changing.*Send the same request again/);
  assert.deepEqual(footprint(busy), NOTHING);
  assert.equal(busy.stored().cues.length, 1);

  // A name that matches nothing still makes a new production, as before.
  const fresh = await busy.send(threeRecords(['Lower third']), { token: EDIT_KEY, op: OTHER_OP, production: { name: 'Night Show' } });
  assert.equal(fresh.status, 201);
  assert.equal(((await fresh.json()) as SetResponse).production?.added, undefined);

  // A database without 0144 says it cannot add yet, and never makes a production instead.
  const old = await withLive();
  old.store.noAddFunction = true;
  const missing = await old.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Morning Show' } });
  assert.equal(missing.status, 404);
  assert.match(await errorOf(missing), /cannot add graphics to an existing production yet/);
  assert.deepEqual(footprint(old), NOTHING);
  assert.equal(madeProductions(old), 1);
});

test('a stamp that is not a string still guards the add: it matches only itself', async () => {
  const w = await withLive({ updatedAt: 1733000000000 });
  const res = await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Morning Show' } });
  assert.equal(res.status, 201, await res.clone().text());
  assert.equal(w.stored().cues.length, 2);
});

test('folders and pins on an existing production are refused, and its record is untouched', async () => {
  const w = await withLive();
  const before = JSON.parse(JSON.stringify(w.stored()));
  const res = await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Morning Show', cues: [{ graphic: 'Lower third', label: 'Guest' }], pins: [{ cue: 'Guest' }] } });
  assert.equal(res.status, 400);
  assert.match(await errorOf(res), /folders and pins come with a new production/);
  assert.deepEqual(w.stored(), before);
});

test('first joins the hash only when true, so every request journaled before it hashes as it did', () => {
  const a = threeRecords();
  assert.equal(payloadHash(a, { name: 'News' }), payloadHash(a, { name: 'News', first: undefined } as never));
  assert.notEqual(payloadHash(a, { name: 'News' }), payloadHash(a, { name: 'News', first: true }));
});

// ── A team production (#3451, migration 0146) ────────────────────────────────────────────────────

const TEAM_ID = 'd2e3f4a5-b6c7-4d8e-9f0a-1b2c3d4e5f60';
/** Microseconds, as Postgres stores a token: a Date round trip would lose them and never match. */
const TOKEN = '2026-12-01T10:00:00.123456+00:00';

async function withTeam(extra: Record<string, unknown> = {}, members = [USER]) {
  const w = await world();
  w.store.teamProductions.push({ id: TEAM_ID, name: 'Team Night', members, body: { ...liveProduction(extra), id: TEAM_ID, name: 'Team Night' } as never, token: TOKEN });
  const row = () => w.store.teamProductions.find((t) => t.id === TEAM_ID)!;
  const stored = () => row().body as unknown as ReturnType<typeof liveProduction> & { cues: Array<{ id: string; sourceId: string; label: string }>; graphics: Array<{ id: string; name: string; layer: number; graphicId: string }> };
  return { ...w, row, stored };
}

test('a member adds to a team production through its compare-and-swap: the last cue, Off, nothing else moves, no personal row', async () => {
  const w = await withTeam();
  const before = JSON.parse(JSON.stringify(w.stored()));
  const res = await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'team night' } });
  assert.equal(res.status, 201, await res.clone().text());
  const body = (await res.json()) as SetResponse;
  assert.deepEqual(body.production, { id: TEAM_ID, name: 'Team Night', url: `${ORIGIN}/app#/production/${TEAM_ID}`, added: true });
  // Written to the team record, by its token, with the caller as author; never a personal row.
  assert.equal(w.store.productions.length, 0, 'no personal production was made or written');
  assert.notEqual(w.row().token, TOKEN, 'the team token moved');
  assert.equal(w.row().updatedBy, USER);
  const after = w.stored();
  assert.deepEqual(after.graphics.slice(0, 1), before.graphics);
  assert.deepEqual(after.cues.map((c) => c.label), ['Host', 'Lower third']);
  assert.deepEqual([after.graphics[1].layer, after.graphics[1].graphicId], [21, body.graphics[0].id]);
  const untouched = (r: Record<string, unknown>) => { const { graphics: _g, cues: _c, updatedAt: _u, ...rest } = r; return rest; };
  assert.deepEqual(untouched(after as never), untouched(before));
  assert.deepEqual(body.receipt.resources[body.receipt.resources.length - 1], { kind: 'production', id: TEAM_ID, state: 'saved', link: body.production!.url, added: true });
});

test('a team add replays as it was made, with the same name, even asked by id; it never adds twice', async () => {
  const w = await withTeam();
  const ask = { name: TEAM_ID, first: true };
  const first = (await (await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: ask })).json()) as SetResponse;
  assert.deepEqual(first.production, { id: TEAM_ID, name: 'Team Night', url: `${ORIGIN}/app#/production/${TEAM_ID}`, added: true });
  assert.deepEqual(w.stored().cues.map((c) => c.label), ['Lower third', 'Host']);
  const again = await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: ask });
  assert.equal(again.status, 200);
  const replay = (await again.json()) as SetResponse;
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.production, first.production, 'the name the first answer gave, not the id asked by');
  assert.equal(w.stored().cues.length, 2);
  assert.deepEqual(footprint(w), { graphics: 1, receipts: 1, claims: 1 });
  // After the caller leaves the team, a replay says the production is no longer theirs to see.
  w.row().members = [OTHER_USER];
  const gone = (await (await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: ask })).json()) as SetResponse;
  assert.equal(gone.receipt.resources.find((r) => r.kind === 'production')?.state, 'missing');
});

test('a team add refuses a taken layer, a timed cue before it, a non-member and a suspended member, writing nothing', async () => {
  const w = await withTeam();
  const send = (production: unknown) => w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production });
  let res = await send({ name: 'Team Night', layers: [20] });
  assert.equal(res.status, 400);
  assert.match(await errorOf(res), /Layer 20 is already taken/);

  const timed = await withTeam({ cues: [{ id: 'cue-host', sourceId: 'pool-host', label: 'Host', values: {}, auto: { after: 10, then: 'next' } }] });
  res = await timed.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Team Night' } });
  assert.equal(res.status, 400);
  assert.match(await errorOf(res), /takes the next cue by itself when its timer ends/);
  assert.deepEqual(footprint(timed), NOTHING);

  const outside = await withTeam({}, [OTHER_USER]);
  res = await outside.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: TEAM_ID } });
  assert.equal(res.status, 400, 'to an outsider, as in the studio, it is no production of theirs');
  assert.match(await errorOf(res), /No production of yours has the id/);
  // By name it is not even found: a new production of that name is made, as for any free name.
  assert.equal((await outside.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Team Night' } })).status, 201);
  assert.equal(outside.stored().cues.length, 1, 'the team record was never written');

  w.store.suspended.add(USER);
  res = await send({ name: 'Team Night' });
  assert.equal(res.status, 403);
  assert.match(await errorOf(res), /may not save there/);
  w.store.suspended.clear();

  // A key without the add line is refused a team production as it is a personal one.
  assert.equal((await w.send(threeRecords(['Lower third']), { token: PRODUCTION_KEY, production: { name: 'Team Night' } })).status, 403);
  assert.deepEqual(footprint(w), NOTHING);
});

/** A team record kept split (0126): every pool entry names its design, the design stored apart. */
async function withSplitTeam() {
  const w = await withTeam();
  const row = w.row();
  row.split = true;
  row.designs = { 'design-host': { name: 'Host', html: '<p>host</p>' } };
  const pool = (row.body as unknown as { graphics: Array<Record<string, unknown>> }).graphics;
  for (const g of pool) { delete g.template; g.designRef = 'design-host'; }
  return w;
}

test('a member adds to a split team record (#3545): each design stored once under its name, the entry naming it, through the same compare-and-swap', async () => {
  const w = await withSplitTeam();
  const before = JSON.parse(JSON.stringify(w.stored()));
  const res = await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Team Night' } });
  assert.equal(res.status, 201, await res.clone().text());
  const body = (await res.json()) as SetResponse;
  assert.deepEqual(body.production, { id: TEAM_ID, name: 'Team Night', url: `${ORIGIN}/app#/production/${TEAM_ID}`, added: true });
  assert.notEqual(w.row().token, TOKEN, 'the team token moved');
  assert.equal(w.row().updatedBy, USER);
  assert.equal(w.store.productions.length, 0, 'no personal production was made or written');
  const after = w.stored() as unknown as { graphics: Array<Record<string, unknown>>; cues: Array<{ label: string }> };
  assert.deepEqual(after.graphics.slice(0, 1), before.graphics, 'the record\'s own entries as they were');
  const added = after.graphics[1];
  assert.equal('template' in added, false, 'a split record carries no design');
  assert.equal(typeof added.designRef, 'string');
  assert.deepEqual([added.layer, added.graphicId, added.name], [21, body.graphics[0].id, 'Lower third']);
  const design = w.row().designs![added.designRef as string] as { name?: string; html?: string };
  assert.equal(design?.name, 'Lower third', 'the design is stored under the name the entry carries');
  assert.deepEqual(after.cues.map((c) => c.label), ['Host', 'Lower third']);
  assert.deepEqual(footprint(w), { graphics: 1, receipts: 1, claims: 1 });
});

test('a split team record that moves is read again and added to once; one the server will not write is refused, writing nothing', async () => {
  const w = await withSplitTeam();
  w.store.movesBeforeAdd = 1;
  const res = await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Team Night' } });
  assert.equal(res.status, 201, await res.clone().text());
  assert.equal(w.stored().cues.length, 2);
  assert.equal(Object.keys(w.row().designs!).length, 2, 'one design added, once');

  const busy = await withSplitTeam();
  busy.store.movesBeforeAdd = 5;
  const refused = await busy.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Team Night' } });
  assert.equal(refused.status, 503);
  assert.deepEqual(footprint(busy), NOTHING);
  assert.deepEqual(Object.keys(busy.row().designs!), ['design-host'], 'no design is left from a refused add');

  // A form the database cannot add to (its designs switch off, or a newer form): refused by name.
  const off = await withSplitTeam();
  off.row().unwritable = true;
  const no = await off.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Team Night' } });
  assert.equal(no.status, 400);
  assert.match(await errorOf(no), /cannot add to this team production.*add the graphics in the studio/);
  assert.deepEqual(footprint(off), NOTHING);
  assert.equal(off.row().token, TOKEN, 'the team record was never written');
});

test('a team record a teammate saves in between is read again and added to once; one that keeps moving is refused', async () => {
  const w = await withTeam();
  w.store.movesBeforeAdd = 2;
  const res = await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Team Night' } });
  assert.equal(res.status, 201, await res.clone().text());
  assert.equal(w.stored().cues.length, 2);
  assert.deepEqual(footprint(w), { graphics: 1, receipts: 1, claims: 1 });

  const busy = await withTeam();
  busy.store.movesBeforeAdd = 5;
  const refused = await busy.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Team Night' } });
  assert.equal(refused.status, 503);
  assert.match(await errorOf(refused), /kept changing.*Send the same request again/);
  assert.deepEqual(footprint(busy), NOTHING);
  assert.equal(busy.stored().cues.length, 1, 'never an overwrite');

  // A database without 0146 says it cannot add yet, and writes nothing.
  const old = await withTeam();
  old.store.noTeamAddFunction = true;
  const missing = await old.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Team Night' } });
  assert.equal(missing.status, 404);
  assert.match(await errorOf(missing), /cannot add graphics to an existing production yet/);
  assert.deepEqual(footprint(old), NOTHING);
});

test('a team production and a personal one of the same name are refused as ambiguous; a moved personal row is the team one', async () => {
  const w = await withTeam();
  w.store.productions.push({ userId: USER, id: LIVE_ID, name: 'Team Night', body: liveProduction({ name: 'Team Night' }) as never });
  const res = await w.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Team Night' } });
  assert.equal(res.status, 400);
  assert.match(await errorOf(res), new RegExp(`2 of your productions are named "Team Night" \\(${LIVE_ID}, ${TEAM_ID}\\)`));
  assert.deepEqual(footprint(w), NOTHING);

  // The personal row of a production moved into the team (not yet synced away) is not a second match.
  const moved = await withTeam();
  moved.store.productions.push({ userId: USER, id: TEAM_ID, name: 'Team Night', body: liveProduction({ id: TEAM_ID, name: 'Team Night' }) as never });
  const added = await moved.send(threeRecords(['Lower third']), { token: EDIT_KEY, production: { name: 'Team Night' } });
  assert.equal(added.status, 201, await added.clone().text());
  assert.equal(moved.stored().cues.length, 2);
  assert.equal((moved.store.productions[0].body as unknown as { cues: unknown[] }).cues.length, 1, 'the stale personal row is not written');

  // That stale row, once the caller has left the team, is refused as gone: never a second production.
  moved.row().members = [OTHER_USER];
  const left = await moved.send(threeRecords(['Lower third']), { token: EDIT_KEY, op: OTHER_OP, production: { name: 'Team Night' } });
  assert.equal(left.status, 400, await left.clone().text());
  assert.match(await errorOf(left), /no longer one you can add to/);
  assert.equal(moved.store.productions.length, 1);
});

// THE BRIEF (#3436, AC-2 of docs/work-specs/consent-and-review/spec.md): kept as one review item only
// for an account whose "Allow NoaCG to use my data to improve NoaCG" is on, only by the call that
// made the delivery, and never part of what a resent request means. The memory store drops an item
// as migration 0158's trigger does; that trigger is proven by the migration's own self-check.
test('a brief is kept only with the setting on, never on a replay, and never changes what a resend means', async () => {
  const w = await world();
  const sets = createGraphicSetsHandler({ store: w.store, configured: () => true });
  const send = (op: string, brief: unknown, records = threeRecords()) =>
    sets.fetch(req('/api/me/graphic-sets', { op, body: { graphics: records, brief } }));
  const ops = ['2d9e5f60-7182-4c93-8db4-c5d6e7f8091a', '3eaf6071-8293-4da4-9ec5-d6e7f8091a2b', '4fb07182-93a4-4eb5-8fd6-e7f8091a2b3c'];

  // Off (the default): the graphics are saved, the brief is not, and the answer says so.
  const off = await send(ops[0], 'A lower third for a school football match');
  assert.equal(off.status, 201);
  assert.equal(((await off.json()) as SetResponse).brief, 'not kept');
  assert.equal(w.store.graphics.length, 3, 'the save itself is untouched');
  assert.equal(w.store.reviewItems.length, 0);

  // Turned on: a replay of the delivery made while it was off still gains no item.
  w.store.consent.set(USER, true);
  const replay = await send(ops[0], 'A lower third for a school football match');
  assert.equal(replay.status, 200);
  const replayed = (await replay.json()) as SetResponse;
  assert.equal(replayed.replayed, true, 'a different brief is not a different payload');
  assert.equal(replayed.brief, undefined, 'a replay says nothing about the brief: the first answer did');
  assert.equal(w.store.reviewItems.length, 0, 'a graphic saved before the switch never appears');

  // On: a new delivery keeps one item, shortened to one line, naming its graphics.
  const on = await send(ops[1], `  A scorebug\n\nfor the   final, ${'x'.repeat(3000)}`);
  assert.equal(on.status, 201);
  const kept = (await on.json()) as SetResponse;
  assert.equal(kept.brief, 'kept');
  assert.equal(w.store.reviewItems.length, 1);
  const [item] = w.store.reviewItems;
  assert.equal(item.userId, USER);
  assert.equal(item.operationId, ops[1]);
  assert.deepEqual(item.documentIds, kept.graphics.map((g) => g.id));
  assert.ok(item.brief.startsWith('A scorebug for the final, x'));
  assert.equal(item.brief.length, 2000);
  // Cut on whole characters: an emoji at the edge is kept whole or left out, never halved.
  const emoji = await send('6bd293a4-b5c6-4ad7-8bf8-091a2b3c4d5e', `${'y'.repeat(1999)}😀😀`);
  assert.equal(((await emoji.json()) as SetResponse).brief, 'kept');
  assert.equal(w.store.reviewItems[1].brief, `${'y'.repeat(1999)}😀`);
  w.store.reviewItems.pop();
  // Resent with another brief: the first answer again, and still one item.
  const again = await send(ops[1], 'something else');
  assert.equal(again.status, 200);
  assert.equal(((await again.json()) as SetResponse).brief, undefined, 'a lost answer resent never reads as "not kept"');
  assert.equal(w.store.reviewItems.length, 1);

  // No brief, or an empty one: nothing is said and nothing is kept.
  const none = (await (await send(ops[2], '   ')).json()) as SetResponse;
  assert.equal(none.brief, undefined);
  assert.equal(w.store.reviewItems.length, 1);

  // Turned off again: a brief sent anyway is dropped.
  w.store.consent.set(USER, false);
  const dropped = (await (await send('5ac18293-a4b5-4fc6-9ae7-f8091a2b3c4d', 'a ticker')).json()) as SetResponse;
  assert.equal(dropped.brief, 'not kept');
  assert.equal(w.store.reviewItems.length, 1);
});

test('a brief sent while the setting was off is not kept, even if it is turned on before the item is written', async () => {
  const w = await world();
  const deliver = w.store.deliverGraphicSet.bind(w.store);
  w.store.deliverGraphicSet = async (set) => {
    const done = await deliver(set);
    w.store.consent.set(USER, true); // turned on while the delivery commits
    return done;
  };
  const sets = createGraphicSetsHandler({ store: w.store, configured: () => true });
  const res = await sets.fetch(req('/api/me/graphic-sets', { body: { graphics: threeRecords(), brief: 'a lower third' } }));
  assert.equal(res.status, 201);
  assert.equal(((await res.json()) as SetResponse).brief, 'not kept');
  assert.equal(w.store.reviewItems.length, 0);
});

test('a failure keeping the brief never fails the save', async () => {
  const w = await world();
  w.store.consent.set(USER, true);
  w.store.recordReviewItem = async () => { throw new Error('relation "public.agent_review_items" does not exist'); };
  const sets = createGraphicSetsHandler({ store: w.store, configured: () => true });
  const res = await sets.fetch(req('/api/me/graphic-sets', { body: { graphics: threeRecords(), brief: 'a lower third' } }));
  assert.equal(res.status, 201);
  assert.equal(((await res.json()) as SetResponse).brief, 'not kept');
  assert.equal(w.store.graphics.length, 3);
});
