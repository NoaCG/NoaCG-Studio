// The media door (media.ts) with no network: a file arrives in parts and is stored once, whole and
// under its own content name, or not at all; the account's ceiling holds; and a delivery may refer to
// the account's own stored files and to nothing else. Storage itself is exercised by
// e2e/configured/agent-access.spec.ts.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createMediaHandler, mediaReference, PART_BYTES, type MediaAnswer } from './media.js';
import { MAX_FILE_BYTES, memoryMediaStore } from './mediaStore.js';
import { createGraphicSetsHandler } from './graphicSets.js';
import { createGraphicReplaceHandler } from './graphicReplace.js';
import { createGraphicsHandler } from './graphics.js';
import { createDeliveryPlanHandler, type PlanResponse } from './deliveryPlan.js';
import { designStamp, sameDesign, shortHash } from './designStamp.js';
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
const TEAM = 'c1d2e3f4-a5b6-4c7d-8e9f-a0b1c2d3e4f5';
const KEY = `${AGENT_KEY_PREFIX}${'ab'.repeat(32)}`;
const NOTHING = `${AGENT_KEY_PREFIX}${'cd'.repeat(32)}`;
const NEW_ONLY = `${AGENT_KEY_PREFIX}${'9c'.repeat(16)}`;

const bytesOf = (size: number, seed = 1) => Buffer.alloc(size, Buffer.from([seed, 7, 250, 13, 99]));
const dataUrl = (bytes: Buffer, type = 'video/mp4') => `data:${type};base64,${bytes.toString('base64')}`;
const fileOf = (bytes: Buffer, type = 'video/mp4') => ({ file: sha256(dataUrl(bytes, type)), type, bytes: bytes.byteLength });

let calls = 0;
const headers = (token: string | null) => {
  calls += 1;
  return { 'x-noacg-operation': `00000000-0000-4000-9000-${String(calls).padStart(12, '0')}`, 'x-forwarded-for': `10.6.0.${calls % 250}`, ...(token ? { authorization: `Bearer ${token}` } : {}) };
};

async function world(limit?: number) {
  const store = memoryAgentAccessStore();
  await store.createKey({ userId: USER, name: 'k', keyHash: sha256(KEY), prefix: 'a', scopes: ['graphics:create', 'graphics:update', 'productions:create', 'productions:edit'] as never });
  await store.createKey({ userId: USER, name: 'k', keyHash: sha256(NOTHING), prefix: 'a', scopes: ['graphics:read'] as never });
  const clock = { at: new Date('2026-12-01T10:00:00.000Z') };
  const media = memoryMediaStore(limit, () => clock.at);
  const deps = { store, media, configured: () => true, now: () => clock.at };
  const door = createMediaHandler(deps);
  const post = (handler: { fetch(r: Request): Promise<Response> }, body: unknown, token: string | null = KEY) =>
    handler.fetch(new Request(`${ORIGIN}/api/me/x`, { method: 'POST', headers: { ...headers(token), 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  const ask = async (files: unknown[], token: string | null = KEY) => post(door, { files }, token);
  const part = (f: { file: string; type: string; bytes: number }, n: number, bytes: Buffer) =>
    door.fetch(new Request(`${ORIGIN}/api/me/media?file=${f.file}&type=${encodeURIComponent(f.type)}&bytes=${f.bytes}&part=${n}`, { method: 'POST', headers: { ...headers(KEY), 'content-type': 'application/octet-stream' }, body: new Uint8Array(bytes) }));
  const send = async (bytes: Buffer) => {
    const f = fileOf(bytes);
    const answer = (await (await ask([f])).json()) as MediaAnswer;
    for (const n of answer.files[0].missing) assert.ok((await part(f, n, bytes.subarray(n * PART_BYTES, (n + 1) * PART_BYTES))).status < 300);
    return answer.files[0].data;
  };
  return { store, media, clock, ask, part, send, post, sets: createGraphicSetsHandler(deps), replace: createGraphicReplaceHandler(deps), single: createGraphicsHandler(deps), plan: createDeliveryPlanHandler(deps) };
}

const names = (w: Awaited<ReturnType<typeof world>>) => [...w.media.files.keys()].map((k) => k.replace(/[0-9a-f]{64}/, 'X'));
const reasonOf = async (r: Response) => ((await r.json()) as { error: { message: string } }).error.message;

test('a large file arrives in parts, goes on where it stopped, and is stored once under its content name', async () => {
  const w = await world();
  const bytes = bytesOf(PART_BYTES * 2 + 11);
  const f = fileOf(bytes);
  const chunk = (n: number) => bytes.subarray(n * PART_BYTES, (n + 1) * PART_BYTES);
  const first = (await (await w.ask([f])).json()) as MediaAnswer;
  assert.deepEqual(first.files, [{ file: f.file, data: mediaReference(USER, f.file), missing: [0, 1, 2] }]);
  assert.deepEqual(await (await w.part(f, 0, chunk(0))).json(), { stored: false });
  assert.deepEqual(await (await w.part(f, 2, chunk(2))).json(), { stored: false });
  // The run stopped here; the next one is told what is left.
  assert.deepEqual(((await (await w.ask([f])).json()) as MediaAnswer).files[0].missing, [1]);
  assert.deepEqual(await (await w.part(f, 1, chunk(1))).json(), { stored: true });
  const stored = w.media.files.get(`${USER}/s256-${f.file}`)!;
  assert.ok(Buffer.from(stored.bytes).equals(bytes));
  assert.deepEqual([stored.type, stored.short], ['video/mp4', shortHash(dataUrl(bytes))]);
  assert.deepEqual(names(w), [`${USER}/s256-X`], 'the parts are gone');
  const again = (await (await w.ask([f])).json()) as MediaAnswer;
  assert.deepEqual([again.files[0].missing, again.storage.used], [[], bytes.byteLength]);
  assert.deepEqual(await (await w.part(f, 1, chunk(1))).json(), { stored: true }, 'a part sent again after a lost answer');
});

test('a file that is not what its name says is not stored, and its parts are dropped', async () => {
  const w = await world();
  const bytes = bytesOf(PART_BYTES + 5);
  const f = fileOf(bytes);
  await w.part(f, 0, bytesOf(PART_BYTES, 2));
  const r = await w.part(f, 1, bytes.subarray(PART_BYTES));
  assert.equal(r.status, 400);
  assert.match(await reasonOf(r), /does not match its name/);
  assert.deepEqual(names(w), []);
});

test('the limits stay: one file, one part, the account\'s storage, and who may write', async () => {
  const w = await world(PART_BYTES);
  const small = bytesOf(1000);
  await w.send(small);
  const f = fileOf(bytesOf(PART_BYTES));
  for (const r of [await w.ask([f]), await w.part(f, 0, bytesOf(PART_BYTES))]) {
    assert.equal(r.status, 413);
    assert.match(await reasonOf(r), /storage holds 0\.0 of 3\.8 MB/);
  }
  assert.equal((await w.ask([{ ...f, bytes: MAX_FILE_BYTES + 1 }])).status, 400);
  assert.equal((await w.part({ ...f, bytes: PART_BYTES * 2 }, 0, bytesOf(PART_BYTES + 1))).status, 413);
  assert.equal((await w.part(fileOf(small), 0, bytesOf(999))).status, 400);
  for (const bad of [{ ...f, file: '../x' }, { ...f, type: 'a b' }, { ...f, bytes: 0 }, null]) assert.equal((await w.ask([bad])).status, 400);
  assert.equal((await w.ask([f], null)).status, 401);
  assert.equal((await w.ask([f], NOTHING)).status, 403);
  assert.deepEqual(names(w), [`${USER}/s256-X`]);
  w.media.accountLimit = async () => { throw new Error('no answer'); };
  assert.equal((await w.part(fileOf(bytesOf(10, 3)), 0, bytesOf(10, 3))).status, 500, 'a ceiling that cannot be read refuses');
  assert.deepEqual(names(w), [`${USER}/s256-X`]);
});

test('only the parts of an upload nobody finished for a day are cleaned up', async () => {
  const w = await world();
  const f = fileOf(bytesOf(PART_BYTES + 1));
  const kept = [`${USER}/audio-${'a'.repeat(64)}`, `${USER}/0a1b2c3d`, `${USER}/part-notes`, `${OTHER}/part-${'b'.repeat(64)}-0`];
  for (const key of kept) await w.media.write(key, bytesOf(3), 'x/y');
  await w.part(f, 0, bytesOf(PART_BYTES));
  w.clock.at = new Date('2026-12-02T09:59:00.000Z');
  await w.ask([fileOf(bytesOf(9))]);
  assert.equal(w.media.files.size, 5);
  w.clock.at = new Date('2026-12-02T10:01:00.000Z');
  await w.ask([fileOf(bytesOf(9))]);
  assert.deepEqual([...w.media.files.keys()].sort(), [...kept].sort());
});

const template = (data: string): SpxTemplate => ({
  name: 'Bug', type: 'bug', resolution: { width: 1920, height: 1080, label: '1920×1080' }, fps: 50,
  html: '<!doctype html><script>window.SPXGCTemplateDefinition = { DataFields: [] };</script>', css: '', js: '',
  fields: [], settings: { playserver: 'OVERLAY' }, assets: [{ path: 'videos/loop.mp4', data }], layers: [],
} as unknown as SpxTemplate);
const record = (data: string) => newGraphicDoc(template(data), { name: 'Bug', origin: { tool: 'noacg-cli' } });

test('a delivery refers to the account\'s own stored files and to nothing else', async () => {
  const w = await world();
  const bytes = bytesOf(5000);
  const data = await w.send(bytes);
  const r = await w.post(w.sets, { graphics: [record(data)], production: { name: 'Match' } });
  assert.equal(r.status, 201, await r.clone().text());
  const show = w.store.productions[0].body as unknown as { graphics: Array<{ template: SpxTemplate }> };
  assert.equal(show.graphics[0].template.assets[0].data, data);
  // The studio may store the file again under its short name: still the same design.
  const design = w.store.graphics[0].doc.origin!.design!;
  assert.deepEqual(design, designStamp(template(dataUrl(bytes))));
  assert.ok(sameDesign(template(`spx-storage:${USER}/${shortHash(dataUrl(bytes))}`), design));

  const id = ((await r.json()) as { graphics: Array<{ id: string }> }).graphics[0].id;
  assert.equal((await w.post(w.replace, { replace: id, graphic: record(data) })).status, 201);
  const before = w.media.files.size;
  for (const [bad, why] of [
    [data.replace(USER, OTHER), /must be inlined/],
    [`spx-storage:${USER}/../${OTHER}/s256-${'a'.repeat(64)}`, /must be inlined/],
    [mediaReference(USER, 'a'.repeat(64)), /"videos\/loop\.mp4" is not in the account's storage/],
  ] as const) {
    for (const answer of [await w.post(w.sets, { graphics: [record(bad)] }), await w.post(w.replace, { replace: id, graphic: record(bad) })]) {
      assert.equal(answer.status, 400);
      assert.match(await reasonOf(answer), why);
    }
  }
  assert.equal((await w.post(w.single, record(data))).status, 400, 'the single door takes no references');
  assert.equal(w.media.files.size, before);
});

test('a team\'s production gets its own copy of the file, once', async () => {
  const w = await world();
  const data = await w.send(bytesOf(5000));
  w.store.teamProductions.push({ id: TEAM, name: 'Team night', members: [USER], body: { id: TEAM, name: 'Team night', graphics: [], cues: [], updatedAt: '2026-12-01T09:00:00.000Z' } as never, token: '2026-12-01T09:00:00.123456+00:00' });
  for (let n = 0; n < 2; n += 1) {
    const r = await w.post(w.sets, { graphics: [record(data)], production: { name: 'Team night' } });
    assert.equal(r.status, 201, await r.clone().text());
  }
  const pool = (w.store.teamProductions[0].body as unknown as { graphics: Array<{ template: SpxTemplate }> }).graphics;
  const file = data.split('/s256-')[1];
  for (const g of pool) assert.equal(g.template.assets[0].data, `spx-storage:team/${TEAM}/s256-${file}`);
  assert.deepEqual([...w.media.files.keys()], [`${USER}/s256-${file}`, `team/${TEAM}/s256-${file}`]);
});

test('a set that is refused leaves no copy in the team\'s storage', async () => {
  const w = await world();
  const data = await w.send(bytesOf(5000));
  await w.store.createKey({ userId: USER, name: 'k', keyHash: sha256(NEW_ONLY), prefix: 'a', scopes: ['graphics:create', 'productions:create'] as never });
  w.store.teamProductions.push({ id: TEAM, name: 'Team night', members: [USER], body: { id: TEAM, name: 'Team night', graphics: [], cues: [], updatedAt: '2026-12-01T09:00:00.000Z' } as never, token: '2026-12-01T09:00:00.123456+00:00' });
  assert.equal((await w.post(w.sets, { graphics: [record(data)], production: { name: 'Team night' } }, NEW_ONLY)).status, 403);
  const cues = [{ graphic: 'Bug', label: 'A' }];
  assert.equal((await w.post(w.sets, { graphics: [record(data)], production: { name: 'Team night', cues, pins: [{ cue: 'A' }] } })).status, 400);
  assert.equal(w.media.files.size, 1);
});

test('the plan says what the storage holds and what the files add', async () => {
  const w = await world();
  await w.send(bytesOf(5000));
  const files = [fileOf(bytesOf(5000)), fileOf(bytesOf(300)), fileOf(bytesOf(300))].map(({ file, bytes }) => ({ file, bytes }));
  const ask = async (extra: object) => ((await (await w.post(w.plan, { graphics: [{ name: 'Bug', type: 'bug' }], production: { name: 'Match' }, ...extra })).json()) as PlanResponse).storage;
  assert.deepEqual(await ask({ files }), { used: 5000, limit: 50 * 1024 * 1024, adds: 300 });
  assert.equal(await ask({}), undefined);
  w.media.list = async () => { throw new Error('no answer'); };
  assert.equal(await ask({ files }), undefined, 'a plan is never lost to the storage line');
});
