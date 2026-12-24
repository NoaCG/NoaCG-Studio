// guards: src/backend/supabaseProvider.ts
// A sync push names the cloud version its pass read, and the whole write lands only while the row
// still holds that version or the record's own: a save made elsewhere in between is never replaced
// (#2925). A production's patch takes the same care: it never goes onto a base of another version.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const EPOCH = '1970-01-01T00:00:00.000Z';

/** The real provider over a client that records every call of each request and answers it from
 *  `answer(calls)`. `parts` turns saves in parts (live-publishing G4) on. */
function provider(answer, { parts = false } = {}) {
  const requests = [];
  const builder = (calls) => {
    const b = { then: (resolve, reject) => Promise.resolve(answer(calls)).then(resolve, reject) };
    for (const name of ['select', 'upsert', 'update', 'eq', 'in', 'single', 'maybeSingle']) {
      b[name] = (...args) => { calls.push([name, ...args]); return b; };
    }
    return b;
  };
  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: 'me' } }, error: null }),
      getSession: async () => ({ data: { session: { user: { id: 'me' } } } }),
    },
    from: (table) => {
      assert.equal(table, 'documents');
      const calls = [];
      requests.push(calls);
      return builder(calls);
    },
    rpc: (name, args) => {
      const calls = [['rpc', name, args]];
      requests.push(calls);
      return Promise.resolve(answer(calls));
    },
  };
  const bodyUpdatedAt = (body) => (typeof body?.updatedAt === 'string' ? body.updatedAt : EPOCH);
  const stubs = {
    './supabase': { getSupabase: async () => client, isNotAnswered: () => false },
    './storage': {
      bodyUpdatedAt,
      isSingleton: () => false,
      markPutDenied: (e) => Object.assign(e, { putDenied: true }),
      markPutStale: (e) => Object.assign(e, { putStale: true }),
      markPutDeferred: (e) => Object.assign(e, { putDeferred: true }),
      toStoredRecord: (kind, id, body) => ({ kind, id, updatedAt: bodyUpdatedAt(body), deleted: Boolean(body?.deleted), body }),
    },
    './assets': { externalizeAssets: async (body) => body, StoredKeys: Set },
    '../model/id': {},
    './partialWrites': { partialWritesOn: async () => parts, unitPace: async () => {}, noteWritten: () => {} },
    './unitPatch': { diff: async () => ({ map: { m: 1 }, ops: [{ set: 'x' }] }), storedMap: (units) => units?.m ?? null },
  };
  const exports = {};
  const compiled = ts.transpileModule(readFileSync(new URL('../src/backend/supabaseProvider.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(compiled, { exports, require: (name) => stubs[name], console, Date, Map, Promise, JSON });
  return { p: new exports.SupabaseProvider(), requests };
}

const graphic = (updatedAt) => ({ kind: 'graphic', id: 'g1', updatedAt, deleted: false, body: { id: 'g1', name: 'One', updatedAt } });
const plain = (x) => JSON.parse(JSON.stringify(x));

test('a push naming the version it read updates the row only while it holds that version or its own', async () => {
  const { p, requests } = provider(() => ({ data: { body: { updatedAt: 'v2' } }, error: null }));
  await p.put(graphic('v2'), 'v1');
  const [write] = plain(requests);
  assert.deepEqual(write.map(([name]) => name), ['update', 'eq', 'in', 'select', 'maybeSingle']);
  assert.deepEqual(write[1], ['eq', 'id', 'g1']);
  assert.deepEqual(write[2], ['in', 'body->>updatedAt', ['v1', 'v2']]);
  assert.equal('id' in write[0][1] || 'user_id' in write[0][1], false, 'the key columns are not rewritten');
  assert.equal(write[0][1].body.name, 'One');
});

test('a profile the database refuses by its kind check (0155 not applied) is deferred, not failed; another kind is not', async () => {
  const refused = () => ({ data: null, error: { code: '23514', message: 'new row for relation "documents" violates check constraint "documents_kind_check"' } });
  const profile = { kind: 'profile', id: 'p1', updatedAt: 'v1', deleted: false, body: { version: 1, id: 'p1', favourites: [], updatedAt: 'v1' } };
  await assert.rejects(provider(refused).p.put(profile), (e) => e.putDeferred === true);
  await assert.rejects(provider(refused).p.put(graphic('v1')), (e) => e.putDeferred === undefined && /check constraint/.test(e.message));
});

test('a row holding another version is left as it is, and the push is refused as stale', async () => {
  const { p } = provider(() => ({ data: null, error: null }));
  await assert.rejects(p.put(graphic('v2'), 'v1'), (e) => e.putStale === true && /saved elsewhere/.test(e.message));
});

test('a row that still holds the version the push read, yet was not updated, was refused, not saved elsewhere', async () => {
  // Row security hides a row from an update (a suspended account) where an upsert reports 42501.
  const { p, requests } = provider((calls) => (calls[0][0] === 'select' ? { data: { updatedAt: 'v1' }, error: null } : { data: null, error: null }));
  await assert.rejects(p.put(graphic('v2'), 'v1'), (e) => e.putDenied === true && e.putStale !== true);
  assert.deepEqual(plain(requests)[1].slice(0, 2), [['select', 'updatedAt:body->updatedAt'], ['eq', 'id', 'g1']]);
});

test('a record the listing did not show, or showed with no version of its own, is written as before', async () => {
  for (const over of [undefined, EPOCH]) {
    const { p, requests } = provider(() => ({ data: { body: { updatedAt: 'v2' } }, error: null }));
    await p.put(graphic('v2'), over);
    assert.deepEqual(plain(requests)[0].map(([name]) => name), ['upsert', 'select', 'single']);
  }
});

const show = (updatedAt) => ({ kind: 'show', id: 's1', updatedAt, deleted: false, body: { id: 's1', name: 'Show', updatedAt } });
/** A production whose base is read fresh from the row: `at` is the version that row holds. */
const partsAnswer = (at, landed) => (calls) => {
  const [first] = calls;
  if (first[0] === 'select') return { data: { rev: 5, body_units: { rev: 5, m: { m: 1 } }, body_updated_at: at }, error: null };
  if (first[0] === 'rpc' && first[1] === 'documents_show_patch') return { data: { rev: 6, updated_at: 'v2', units: true }, error: null };
  if (first[0] === 'rpc') return { data: null, error: null };
  return { data: landed ? { body_updated_at: 'v2', rev: 6 } : null, error: null };
};

test('a production is patched onto a base of the version the push read', async () => {
  const { p, requests } = provider(partsAnswer('v1', true), { parts: true });
  await p.put(show('v2'), 'v1');
  assert.deepEqual(plain(requests).map((calls) => calls[0][0] === 'rpc' ? calls[0][1] : calls[0][0]), ['select', 'documents_show_patch']);
});

test('a production whose row holds a save made elsewhere is neither patched nor written over it', async () => {
  const { p, requests } = provider(partsAnswer('w', false), { parts: true });
  await assert.rejects(p.put(show('v2'), 'v1'), (e) => e.putStale === true);
  assert.deepEqual(plain(requests).map((calls) => calls[0][0]), ['select'], 'refused on the base it read, before any upload or write');
});

test('a production whose kept base is of another version is not patched, and goes up whole only over the version read', async () => {
  let elsewhere = false;
  const { p, requests } = provider((calls) => (elsewhere && calls[0][0] !== 'select' ? { data: null, error: null } : partsAnswer('v1', true)(calls)), { parts: true });
  await p.put(show('v2'), 'v1');
  // This page keeps the version it wrote as its base; another device's save then moves the row on.
  elsewhere = true;
  requests.length = 0;
  await assert.rejects(p.put(show('v3'), 'w'), (e) => e.putStale === true);
  const asked = plain(requests).map((calls) => calls.map(([name, ...args]) => (name === 'rpc' ? args[0] : name)));
  assert.equal(asked.flat().includes('documents_show_patch'), false);
  assert.deepEqual(asked[0], ['update', 'eq', 'in', 'select', 'maybeSingle']);
});
