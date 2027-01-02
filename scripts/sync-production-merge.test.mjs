// guards: src/backend/sync.ts, src/model/showSyncMerge.ts
//
// AN EDIT AFTER ANOTHER DEVICE'S EDIT STAYS IN THE PRODUCTION (#2562). Two devices on one account:
// the other device saves a cue to the cloud, this device, not having pulled it, edits another cue.
// The pass sees the production changed on both sides. It used to keep this device's edit as a
// "(conflicted copy)" and take the cloud's record, so the edit left the production and never
// reached its outputs. A production is now merged from the version both last held (the merge
// base the local side keeps), and the merged record is written here and pushed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const { mergeSyncedShow } = await import('../src/model/showSyncMerge.ts');

/** sync.ts with its imports stubbed; `meta` is its localStorage, shared across loads like a reload. */
function loadSync(meta = new Map()) {
  const exports = {};
  const compiled = ts.transpileModule(readFileSync(new URL('../src/backend/sync.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const stubs = {
    './assets': { hasStorageSentinel: () => false },
    './storage': { isPutDenied: () => false, isPutStale: () => false, isSingleton: (kind) => kind === 'brand' || kind === 'project' },
    '../model/id': { uuid: () => crypto.randomUUID() },
    '../model/accountScope': { accountKey: (key) => `${key}@owner`, onReserveCopy: () => false, SYNC_NOTES_KEY: 'spx-gfx-sync', RESERVE_SYNC_NOTES_KEY: 'spx-gfx-reserve-sync' },
    '../model/copySettle': { needsSettle: () => false, settleGraphics: (graphics) => ({ graphics, changed: false }) },
  };
  vm.runInNewContext(compiled, {
    exports,
    require: (name) => {
      assert.ok(name in stubs, `unexpected dependency: ${name}`);
      return stubs[name];
    },
    localStorage: { getItem: (k) => meta.get(k) ?? null, setItem: (k, v) => meta.set(k, v) },
    Date,
    JSON,
    AbortController,
  });
  return { ...exports, meta };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 3));
/** A fresh timestamp, strictly later than the last one taken. */
async function now() {
  await tick();
  return new Date().toISOString();
}

const cue = (id, label) => ({ id, label, graphicId: 'g1' });
const production = (updatedAt, cues, extra = {}) => ({
  kind: 'show', id: 'p1', updatedAt, deleted: false,
  body: { id: 'p1', name: 'Finals', version: 2, updatedAt, hostedSlug: 'slug-1', graphics: [{ id: 'g1', name: 'Strap', layer: 20 }], cues, ...extra },
});

/** One side of the sync. `merges` gives it the local provider's merge base and production merge, as
 *  LocalStorageProvider has them (storage.ts). */
function side(records = [], { merges = false } = {}) {
  const rows = new Map(records.map((r) => [r.id, r]));
  const bases = new Map();
  const provider = {
    rows,
    bases,
    async list(kind) { return [...rows.values()].filter((r) => r.kind === kind); },
    async getMany(kind, ids) { return ids.map((id) => rows.get(id)).filter(Boolean); },
    async get(kind, id) { return rows.get(id) ?? null; },
    async put(record) { rows.set(record.id, record); },
    async putMany(records) { for (const r of records) rows.set(r.id, r); },
  };
  if (!merges) return provider;
  return Object.assign(provider, {
    async readBase(kind, id) { return bases.get(`${kind}:${id}`) ?? null; },
    async keepBase(record) {
      if (record.deleted) bases.delete(`${record.kind}:${record.id}`);
      else bases.set(`${record.kind}:${record.id}`, structuredClone(record));
    },
    mergeConflict(base, ours, theirs) {
      if (ours.kind !== 'show') return null;
      const merged = mergeSyncedShow(base.body, ours.body, theirs.body, new Date().toISOString());
      const said = { lost: merged.lost, gathered: merged.gathered };
      if (merged.theirs) return { record: theirs, ...said };
      return { record: { kind: 'show', id: ours.id, updatedAt: merged.doc.updatedAt, deleted: false, body: merged.doc }, ...said };
    },
  });
}

/** What each merge lost, as plain arrays (the engine runs in its own realm). */
const lostOf = (result) => JSON.parse(JSON.stringify((result.merged ?? []).map((m) => m.lost)));
const labels = (record) => Object.fromEntries(record.body.cues.map((c) => [c.id, c.label]));
const copies = (provider) => [...provider.rows.values()].filter((r) => String(r.body?.name).includes('(conflicted copy)'));

test('#2562: after another device edits one cue, this device\'s edit of another cue goes into the production, not a copy', async () => {
  const { runSync } = loadSync();
  const T0 = await now();
  const remote = side([production(T0, [cue('a', 'A'), cue('b', 'B')])]);
  const local = side([production(T0, [cue('a', 'A'), cue('b', 'B')])], { merges: true });
  await runSync(local, remote);

  // The other device saves cue a; this device, which has not pulled it, then edits cue b.
  remote.rows.set('p1', production(await now(), [cue('a', 'A by the other device'), cue('b', 'B')]));
  local.rows.set('p1', production(await now(), [cue('a', 'A'), cue('b', 'B by this device')]));
  const result = await runSync(local, remote);

  assert.deepEqual(copies(local), [], 'no conflicted copy on this device');
  assert.deepEqual(copies(remote), [], 'no conflicted copy in the cloud');
  const both = { a: 'A by the other device', b: 'B by this device' };
  assert.deepEqual(labels(remote.rows.get('p1')), both, 'the cloud record holds both edits');
  assert.deepEqual(labels(local.rows.get('p1')), both, 'this device holds both edits');
  assert.deepEqual(local.rows.get('p1'), remote.rows.get('p1'), 'both sides hold one version');
  assert.equal(remote.rows.get('p1').body.hostedSlug, 'slug-1', 'it is still the published production');
  assert.equal(result.conflicts, 0);
  assert.deepEqual(lostOf(result), [[]], 'the merge lost nothing');

  // Settled: the next pass finds nothing to do, and the next edit is an ordinary push.
  const again = await runSync(local, remote);
  assert.deepEqual({ pushed: again.pushed, pulled: again.pulled, conflicts: again.conflicts }, { pushed: 0, pulled: 0, conflicts: 0 });
});

test('the same cue edited on both: the cloud\'s version stands and the result names the loss; still no copy', async () => {
  const { runSync } = loadSync();
  const T0 = await now();
  const remote = side([production(T0, [cue('a', 'A'), cue('b', 'B')])]);
  const local = side([production(T0, [cue('a', 'A'), cue('b', 'B')])], { merges: true });
  await runSync(local, remote);
  remote.rows.set('p1', production(await now(), [cue('a', 'A there'), cue('b', 'B')]));
  local.rows.set('p1', production(await now(), [cue('a', 'A here'), cue('b', 'B')]));
  const result = await runSync(local, remote);
  assert.deepEqual(copies(local), []);
  assert.equal(labels(local.rows.get('p1')).a, 'A there');
  assert.equal(labels(remote.rows.get('p1')).a, 'A there');
  assert.deepEqual(lostOf(result), [['the name in the cue “A there”']]);
  assert.equal(result.pushed, 0, 'the merge is the cloud\'s version: nothing new goes up');
});

test('an edit here while the merge is made is not written over: the next pass merges it (#4822)', async () => {
  const { runSync } = loadSync();
  const T0 = await now();
  const remote = side([production(T0, [cue('a', 'A'), cue('b', 'B')])]);
  const local = side([production(T0, [cue('a', 'A'), cue('b', 'B')])], { merges: true });
  await runSync(local, remote);
  remote.rows.set('p1', production(await now(), [cue('a', 'A there'), cue('b', 'B')]));
  local.rows.set('p1', production(await now(), [cue('a', 'A'), cue('b', 'B here')]));
  const readBase = local.readBase;
  local.readBase = async (...args) => {
    local.readBase = readBase;
    local.rows.set('p1', production(await now(), [cue('a', 'A'), cue('b', 'B later')]));
    return readBase(...args);
  };
  await runSync(local, remote);
  assert.equal(labels(local.rows.get('p1')).b, 'B later');
  await runSync(local, remote);
  assert.deepEqual(labels(local.rows.get('p1')), { a: 'A there', b: 'B later' });
  assert.deepEqual(labels(remote.rows.get('p1')), { a: 'A there', b: 'B later' });
  assert.deepEqual(copies(local), []);
});

test('the base is the version last held alike, kept across a reload, and moves with every pull', async () => {
  const meta = new Map();
  const T0 = await now();
  const remote = side([production(T0, [cue('a', 'A'), cue('b', 'B')])]);
  const local = side([production(T0, [cue('a', 'A'), cue('b', 'B')])], { merges: true });
  await loadSync(meta).runSync(local, remote);
  // The other device adds cue x; this device pulls it.
  remote.rows.set('p1', production(await now(), [cue('a', 'A'), cue('b', 'B'), cue('x', 'X')]));
  await loadSync(meta).runSync(local, remote);
  assert.equal(local.bases.get('show:p1').body.cues.length, 3, 'the pulled version is the base');
  // The other device then deletes cue x, while this device, after a reload, edits cue b.
  remote.rows.set('p1', production(await now(), [cue('a', 'A'), cue('b', 'B')]));
  local.rows.set('p1', production(await now(), [cue('a', 'A'), cue('b', 'B here'), cue('x', 'X')]));
  await loadSync(meta).runSync(local, remote);
  assert.deepEqual(labels(remote.rows.get('p1')), { a: 'A', b: 'B here' }, 'the delete stands; the edit goes up');
  assert.deepEqual(copies(local), []);
});

test('a merge whose push failed keeps the cloud version under it as the base: a later delete there stands', async () => {
  const { runSync } = loadSync();
  const T0 = await now();
  const remote = side([production(T0, [cue('a', 'A'), cue('b', 'B')])]);
  const local = side([production(T0, [cue('a', 'A'), cue('b', 'B')])], { merges: true });
  await runSync(local, remote);
  // The other device adds cue x; this device edits cue b; the merged push does not get through.
  remote.rows.set('p1', production(await now(), [cue('a', 'A'), cue('b', 'B'), cue('x', 'X')]));
  local.rows.set('p1', production(await now(), [cue('a', 'A'), cue('b', 'B here')]));
  const put = remote.put;
  remote.put = async () => { throw new Error('did not answer'); };
  await runSync(local, remote);
  remote.put = put;
  // The other device then deletes cue x.
  remote.rows.set('p1', production(await now(), [cue('a', 'A'), cue('b', 'B')]));
  await runSync(local, remote);
  assert.deepEqual(labels(remote.rows.get('p1')), { a: 'A', b: 'B here' }, 'x stays deleted; the edit goes up');
  assert.deepEqual(copies(local), []);
});

test('a sound\'s storage key, which only the cloud copy carries, is no edit of either side', async () => {
  const { runSync } = loadSync();
  const T0 = await now();
  const hash = 'a'.repeat(64);
  const graphics = (storageKey) => [{ id: 'g1', name: 'Strap', layer: 20, sounds: [{ hash, name: 'hit.wav', mime: 'audio/wav', bytes: 10, ...(storageKey ? { storageKey } : {}) }] }];
  const remote = side([production(T0, [cue('a', 'A')], { graphics: graphics('owner/audio-' + hash) })]);
  const local = side([production(T0, [cue('a', 'A')], { graphics: graphics() })], { merges: true });
  // One version on both sides, as after this device's own push: only the cloud's copy has the key.
  await runSync(local, remote);
  assert.equal(local.bases.get('show:p1').body.graphics[0].sounds[0].storageKey, undefined, 'the base is this device\'s form');
  remote.rows.set('p1', production(await now(), [cue('a', 'A there')], { graphics: graphics('owner/audio-' + hash) }));
  local.rows.set('p1', production(await now(), [cue('a', 'A')], { graphics: [{ ...graphics()[0], layer: 31 }] }));
  const result = await runSync(local, remote);
  const stored = remote.rows.get('p1').body;
  assert.equal(stored.graphics[0].layer, 31, 'this device\'s layer edit stands');
  assert.equal(stored.cues[0].label, 'A there', 'the other device\'s cue edit stands');
  assert.equal(stored.graphics[0].sounds[0].storageKey, 'owner/audio-' + hash, 'the key comes back');
  assert.deepEqual(lostOf(result), [[]]);
});

test('without a kept base the copy is made, as before', async () => {
  const { runSync } = loadSync();
  const T0 = await now();
  const remote = side([production(T0, [cue('a', 'A')])]);
  const local = side([production(T0, [cue('a', 'A')])]);
  await runSync(local, remote);
  remote.rows.set('p1', production(await now(), [cue('a', 'A there')]));
  local.rows.set('p1', production(await now(), [cue('a', 'A here')]));
  const result = await runSync(local, remote);
  assert.equal(result.conflicts, 1);
  assert.equal(copies(local).length, 1);
});

for (const retried of [false, true]) test(`a merge one tab pushed${retried ? ', at the second try,' : ''} is merged again with another tab's edit made without it, not pushed over (#3374)`, async () => {
  const meta = new Map();
  const T0 = await now();
  const before = [cue('a', 'A'), cue('b', 'B')];
  const remote = side([production(T0, before)]);
  const local = side([production(T0, before)], { merges: true });
  await loadSync(meta).runSync(local, remote);
  // The other device edits cue a, and this tab, whose pass merges the two, cue b.
  remote.rows.set('p1', production(await now(), [cue('a', 'A there'), cue('b', 'B')]));
  local.rows.set('p1', production(await now(), [cue('a', 'A'), cue('b', 'B here')]));
  // A second tab has read the meta. Its page never held the merge, and saves its own whole record.
  const second = Object.assign(side([], { merges: true }), { rows: local.rows, bases: local.bases });
  let waited = false;
  second.list = async (kind) => {
    if (!waited) {
      waited = true;
      if (retried) {
        const put = remote.put;
        remote.put = async () => { throw new Error('did not answer'); };
        await loadSync(meta).runSync(local, remote);
        remote.put = put;
      }
      await loadSync(meta).runSync(local, remote);
      local.rows.set('p1', production(await now(), [cue('a', 'A'), cue('b', 'B second tab')]));
    }
    return local.list(kind);
  };
  for (const method of ['get', 'put', 'putMany', 'readBase', 'keepBase']) second[method] = local[method];
  await loadSync(meta).runSync(second, remote);
  const kept = [...remote.rows.values()].flatMap((r) => Object.values(labels(r)));
  assert.ok(kept.includes('A there'), `the other device's edit is kept: ${kept}`);
});

for (const known of [false, true]) {
  test(`two tabs fetch one production at once and the first closes before its round ends, ${known ? 'known' : 'new'} here: the next edit goes up (#5159)`, async () => {
    const meta = new Map();
    const first = loadSync(meta);
    const second = loadSync(meta);
    const remote = side(known ? [production(await now(), [cue('a', 'Before')])] : []);
    const local = side([], { merges: true });
    await first.runSync(local, remote);
    remote.rows.set('p1', production(await now(), [cue('a', 'Older name')]));
    // The second tab has listed its library. The first one now stores the version and is gone, so its
    // round saves no notes and keeps no base.
    const result = await second.runSync(local, { ...remote, async list(kind) {
      const listed = await remote.list(kind);
      if (kind === 'show') {
        await new Promise((stored) => {
          void first.runSync({ ...local, async putMany(records) { await local.putMany(records); stored(); return new Promise(() => {}); } }, remote);
        });
      }
      return listed;
    } });
    assert.equal(result.failures.length, 0);

    local.rows.set('p1', production(await now(), [cue('a', 'Corrected name')]));
    const next = await second.runSync(local, remote);
    assert.deepEqual([copies(local), copies(remote), lostOf(next)], [[], [], []], 'no copy, nothing lost');
    assert.deepEqual(labels(remote.rows.get('p1')), { a: 'Corrected name' }, 'the correction is in the production');
  });
}
