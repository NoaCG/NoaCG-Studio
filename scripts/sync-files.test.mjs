// guards: src/backend/sync.ts, src/backend/assets.ts, src/backend/supabaseProvider.ts
//
// THE FILES OF A PASS (#5182). A fresh device pulls everything an account keeps, and the same few
// pictures and fonts are in most of it. Each is asked for once, a few at a time, and fills every record
// that uses it, from the bodies already fetched. What must hold beside the speed: a file that could not
// be read never reads as blank, a record is never written unfinished, and only its own pull waits.
//
// THE RECORDS THEMSELVES come in batches, a few at once (#5218), and one the answer lacks is owed (#5219).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import './lib/tsResolve.mjs';
import { fakeIndexedDb } from './lib/fakeIndexedDb.mjs';

// The store of sounds this device has.
globalThis.window = new EventTarget();
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };
globalThis.indexedDB = fakeIndexedDb().indexedDB;
globalThis.BroadcastChannel = undefined;
const assets = await import('../src/backend/assets.ts');
const { rehydrateMany, FILES_AT_ONCE, STORAGE_SENTINEL } = assets;

const NO_ANSWER = 'Cloud get(asset) failed: The cloud did not answer.';
const stopsRead = (error) => error instanceof Error && error.message.includes('did not answer');
const later = (ms = 1) => new Promise((resolve) => setTimeout(resolve, ms));
const file = (key) => ({ path: `${key}.png`, data: `${STORAGE_SENTINEL}u/${key}` });
const sound = (letter) => ({ hash: letter.repeat(64), name: `${letter}.wav`, bytes: 4, mime: 'audio/wav', storageKey: `u/audio-${letter}` });
const bytes = (key) => `data:image/png;base64,${key.replace(/\W/g, '')}`;
const noTurn = async () => {};
/** A file store that answers after a moment, and notes what it was asked and how much at once. */
function bucket(answer = bytes) {
  const b = { asked: [], most: 0, now: 0 };
  b.download = async (key) => {
    b.asked.push(key);
    b.now += 1;
    b.most = Math.max(b.most, b.now);
    try {
      await later();
      return await answer(key);
    } finally {
      b.now -= 1;
    }
  };
  return b;
}

test('each different file is asked for once, never more than six at a time, and fills every place that uses it', async () => {
  const bodies = Array.from({ length: 30 }, (_, i) => ({ n: i, assets: [file('font'), file(`p${i % 10}`), file('font')] }));
  const b = bucket();
  let turns = 0;
  const filled = await rehydrateMany(bodies, b.download, stopsRead, async () => { turns += 1; });
  assert.equal(b.asked.length, 11);
  assert.equal(b.most, FILES_AT_ONCE);
  assert.equal(turns, 30, 'the page gets a turn between two records');
  filled.forEach(({ body }, i) => assert.deepEqual(body.assets.map((a) => a.data), [bytes('u/font'), bytes(`u/p${i % 10}`), bytes('u/font')]));
  assert.ok(bodies[0].assets[0].data.startsWith(STORAGE_SENTINEL), 'the fetched body is left as it was');
});

test('a file that failed fails each record that uses it and no other; one that is gone reads as blank', async () => {
  const b = bucket((key) => { if (key === 'u/bad') throw new Error('503'); return key === 'u/gone' ? null : bytes(key); });
  const [one, two, three, four] = await rehydrateMany([{ a: file('bad') }, { a: file('ok') }, { a: file('gone') }, { a: file('ok'), b: file('bad') }], b.download, stopsRead, noTurn);
  assert.match(one.error.message, /503/);
  assert.equal(two.body.a.data, bytes('u/ok'));
  assert.equal(three.body.a.data, '');
  assert.match(four.error.message, /503/);
  assert.equal(b.asked.filter((k) => k === 'u/bad').length, 2, 'asked for once more, not once for each record');
});

test('a file that failed only for a moment fails no record', async () => {
  let first = true;
  const b = bucket((key) => { if (key === 'u/p1' && first) { first = false; throw new Error('503'); } return bytes(key); });
  const filled = await rehydrateMany([{ a: file('p1') }, { a: file('p1') }], b.download, stopsRead, noTurn);
  assert.deepEqual(filled.map((f) => f.body?.a.data), [bytes('u/p1'), bytes('u/p1')]);
  assert.equal(b.asked.length, 2);
});

test('a cloud that stops answering is asked nothing more: what waited fails with the same error, what came is kept', async () => {
  const b = bucket(async (key) => { if (key === 'u/p1') throw new Error(NO_ANSWER); await later(5); return bytes(key); });
  const filled = await rehydrateMany([...Array.from({ length: 20 }, (_, i) => ({ a: file(`p${i}`) })), { s: sound('a'), a: file('p0') }], b.download, stopsRead, noTurn);
  assert.equal(b.asked.length, FILES_AT_ONCE, 'the queue stops with the request that found out');
  assert.equal(filled[0].body.a.data, bytes('u/p0'), 'on its way already: it may finish');
  assert.equal(filled[1].error.message, NO_ANSWER);
  assert.equal(filled[19].error.message, NO_ANSWER);
  assert.equal(filled[20].error.message, NO_ANSWER, 'a sound that was never asked for is no damaged sound');
});

test('sounds count in the six; a damaged one keeps its reference and its record is whole', async () => {
  const b = bucket();
  const letters = [...'abcdef0123'];
  const [{ body }] = await rehydrateMany([{ sounds: letters.map(sound), a: file('ok') }], b.download, stopsRead, noTurn);
  assert.equal(b.most, FILES_AT_ONCE);
  assert.equal(b.asked.length, 11);
  assert.equal(body.sounds[0].storageKey, 'u/audio-a');
  assert.equal(body.a.data, bytes('u/ok'));
});

test('the version kept behind a graphic fetches nothing and keeps its references', async () => {
  const b = bucket();
  const [{ body }] = await rehydrateMany([{ template: { assets: [file('now')] }, previous: { template: { assets: [file('before')] } } }], b.download, stopsRead, noTurn);
  assert.deepEqual(b.asked, ['u/now']);
  assert.equal(body.previous.template.assets[0].data, `${STORAGE_SENTINEL}u/before`);
});

// ── The provider: "not found" counts only while one session was held ────────────────────────────

/** The real provider over a file store and a session that the test moves. */
function provider({ answer, session, account = 'me' }) {
  const exports = {};
  const compiled = ts.transpileModule(readFileSync(new URL('../src/backend/supabaseProvider.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const client = {
    auth: { getSession: async () => ({ data: { session: session() }, error: null }) },
    storage: { from: () => ({ download: async (key) => answer(key) }) },
  };
  const stubs = {
    './supabase': { getSupabase: async () => client, isNotAnswered: stopsRead },
    './storage': { toStoredRecord: (kind, id, body) => ({ kind, id, updatedAt: body.updatedAt, deleted: false, body }) },
    // Node has no FileReader.
    './assets': { ...assets, blobToDataUrl: async (blob) => `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}` },
    './partialWrites': { laterTask: noTurn },
    './unitPatch': {},
    '../model/id': {},
  };
  vm.runInNewContext(compiled, { exports, require: (name) => stubs[name], console, Error, Map, Promise });
  return new exports.SupabaseProvider({ onlyInto: () => account });
}
const NOT_FOUND = { data: null, error: { statusCode: '404', message: 'Object not found' } };
const record = (id, extra) => ({ kind: 'graphic', id, updatedAt: 'v1', deleted: false, body: { id, updatedAt: 'v1', ...extra } });
const held = (token, id = 'me') => ({ access_token: token, user: { id } });

test('a file that is gone reads as blank for the account that owns it', async () => {
  const [filled] = await provider({ answer: () => NOT_FOUND, session: () => held('t1') }).withFiles([record('g', { a: file('x') })]);
  assert.equal(filled.record.body.a.data, '');
  assert.equal(filled.record.updatedAt, 'v1');
});

test('"not found" blanks nothing when the session was not held throughout; a session that is back gets the file', async () => {
  for (const [before, after] of [
    [null, null],
    [held('t1'), null],
    // The refresh failed as the request left, so it went out unsigned, and worked a moment later.
    [null, held('t2')],
    [held('t1'), held('t2')],
    [held('x', 'somebody else'), held('x', 'somebody else')],
  ]) {
    let answered = 0;
    const signedIn = () => (answered ? after : before)?.user.id === 'me';
    const p = provider({
      answer: () => { const found = answered > 0 && signedIn(); answered += 1; return found ? { data: new Blob(['x'], { type: 'image/png' }), error: null } : NOT_FOUND; },
      session: () => (answered ? after : before),
    });
    const [filled] = await p.withFiles([record('g', { a: file('x') })]);
    const what = JSON.stringify([before, after]);
    if (after?.user.id === 'me') assert.equal(filled.record?.body.a.data, 'data:image/png;base64,eA==', what);
    else assert.match(String(filled.error?.message), /session changed/, what);
  }
});

// ── The pass ────────────────────────────────────────────────────────────────────────────────────

/** The real engine over a bookmark this test can read; `account.key` is the library in use. */
function engine() {
  const exports = {};
  const compiled = ts.transpileModule(readFileSync(new URL('../src/backend/sync.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const store = new Map();
  const account = { key: 'me' };
  const stubs = {
    './assets': assets,
    './storage': { isPutDenied: () => false, isPutStale: () => false, isSingleton: () => false },
    '../model/id': { uuid: () => crypto.randomUUID() },
    '../model/accountScope': { accountKey: (key) => `${key}:${account.key}`, onReserveCopy: () => false, SYNC_NOTES_KEY: 'spx-gfx-sync', RESERVE_SYNC_NOTES_KEY: 'spx-gfx-reserve-sync' },
    '../model/copySettle': { needsSettle: () => false, settleGraphics: (graphics) => ({ graphics, changed: false }) },
  };
  vm.runInNewContext(compiled, {
    exports, Date, JSON, Error, AbortController,
    require: (name) => stubs[name],
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
  });
  return { ...exports, account, meta: () => JSON.parse(store.get('spx-gfx-sync:me') ?? '{}') };
}
const at = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();
const graphic = (id, updatedAt, extra = {}) => ({ kind: 'graphic', id, updatedAt, deleted: false, body: { id, name: id, updatedAt, ...extra } });
function side(records, extra = {}) {
  const all = new Map(records.map((r) => [r.id, r]));
  return {
    all,
    list: async (kind) => (kind === 'graphic' ? [...all.values()] : []),
    get: async (_kind, id) => all.get(id) ?? null,
    put: async (r) => { all.set(r.id, r); },
    ...extra,
  };
}
/** A cloud with files: `withFiles` as the provider has it, and `get` that must not be used. */
function cloud(records, b, extra = {}) {
  return side(records, {
    stoppedAnswering: stopsRead,
    get: async () => { throw new Error('a record was read a second time'); },
    withFiles: async (asked) => (await rehydrateMany(asked.map((r) => r.body), b.download, stopsRead, noTurn))
      .map((f, i) => ('error' in f ? f : { record: { ...asked[i], body: f.body } })),
    ...extra,
  });
}

test('a pass fills its records without reading one twice, and owes only the ones whose file failed', async () => {
  const e = engine();
  let broken = true;
  const b = bucket((key) => { if (broken && key === 'u/bad') throw new Error('503'); return bytes(key); });
  const local = side([]);
  const remote = cloud([graphic('a', at(-9), { f: file('ok') }), graphic('b', at(-9), { f: file('bad') }), graphic('c', at(-9), { f: file('ok') }), graphic('d', at(-9))], b);
  const first = await e.runSync(local, remote);
  assert.equal(first.pulled, 3);
  assert.deepEqual([...local.all.keys()].sort(), ['a', 'c', 'd']);
  assert.equal(local.all.get('c').body.f.data, bytes('u/ok'));
  assert.deepEqual(e.meta().pendingPull, ['graphic:b']);
  assert.deepEqual(b.asked.sort(), ['u/bad', 'u/bad', 'u/ok']);
  broken = false;
  const second = await e.runSync(local, remote);
  assert.deepEqual({ pulled: second.pulled, conflicts: second.conflicts }, { pulled: 1, conflicts: 0 });
  assert.equal(local.all.get('b').body.f.data, bytes('u/bad'));
  assert.equal([...local.all.keys()].length, 4, 'no copy was made');
});

test('a conflict whose winner cannot be completed waits whole, beside a plain pull of the same file', async () => {
  const e = engine();
  let broken = true;
  const b = bucket((key) => { if (broken) throw new Error('503'); return bytes(key); });
  const local = side([graphic('g', at(-60))]);
  const remote = cloud([graphic('g', at(-60))], b);
  await e.runSync(local, remote);
  remote.all.set('g', graphic('g', at(1), { f: file('bad'), name: 'theirs' }));
  remote.all.set('p', graphic('p', at(1), { f: file('bad') }));
  local.all.set('g', graphic('g', at(2), { name: 'mine' }));
  const result = await e.runSync(local, remote);
  assert.equal(result.conflicts, 0);
  assert.deepEqual([...local.all.values()].map((r) => r.body.name), ['mine'], 'nothing written, no copy');
  assert.deepEqual([...e.meta().pendingPull].sort(), ['graphic:g', 'graphic:p']);
  assert.equal(b.asked.length, 2, 'the file they share, and once more');
  broken = false;
  const next = await e.runSync(local, remote);
  assert.equal(next.conflicts, 1);
  assert.deepEqual([...local.all.values()].map((r) => [r.body.name, r.body.f?.data]).sort(), [['mine (conflicted copy)', undefined], ['p', bytes('u/bad')], ['theirs', bytes('u/bad')]].sort(), 'both versions kept, once each');
  assert.deepEqual(e.meta().pendingPull ?? [], []);
});

test('a record deleted elsewhere after it was fetched is written as fetched, and the next pass takes it away, no copy', async () => {
  const e = engine();
  let remote;
  const b = bucket((key) => { remote.all.set('g', { ...graphic('g', at(5)), deleted: true }); return bytes(key); });
  const local = side([]);
  remote = cloud([graphic('g', at(-5), { f: file('x') })], b);
  await e.runSync(local, remote);
  assert.equal(local.all.get('g').deleted, false);
  const next = await e.runSync(local, remote);
  assert.deepEqual({ deleted: local.all.get('g').deleted, conflicts: next.conflicts, size: local.all.size }, { deleted: true, conflicts: 0, size: 1 });
});

test('an edit made after a file failed is kept beside the version that is still owed', async () => {
  const e = engine();
  let broken = true;
  const b = bucket((key) => { if (broken) throw new Error('503'); return bytes(key); });
  const local = side([graphic('g', at(-60))]);
  const remote = cloud([graphic('g', at(-60))], b);
  await e.runSync(local, remote);
  remote.all.set('g', graphic('g', at(1), { f: file('x'), name: 'theirs' }));
  await e.runSync(local, remote);
  local.all.set('g', graphic('g', at(2), { name: 'mine' }));
  broken = false;
  const next = await e.runSync(local, remote);
  assert.equal(next.conflicts, 1);
  assert.deepEqual([...local.all.values()].map((r) => r.body.name).sort(), ['mine (conflicted copy)', 'theirs']);
});

test('the version that was fetched is written, and a newer one saved meanwhile comes with the next pass, no copy', async () => {
  const e = engine();
  const newer = graphic('g', at(5), { f: file('new'), name: 'newer' });
  let remote;
  const b = bucket((key) => { if (key === 'u/old') remote.all.set('g', newer); return bytes(key); });
  const local = side([]);
  remote = cloud([graphic('g', at(-5), { f: file('old'), name: 'older' })], b);
  await e.runSync(local, remote);
  assert.equal(local.all.get('g').body.name, 'older');
  const next = await e.runSync(local, remote);
  assert.deepEqual({ name: local.all.get('g').body.name, conflicts: next.conflicts, pushed: next.pushed }, { name: 'newer', conflicts: 0, pushed: 0 });
});

test('an edit made here, or a change of account, while files are on their way is never written over', async () => {
  for (const change of ['edit', 'account']) {
    const e = engine();
    const local = side([graphic('g', at(-60))]);
    const b = bucket((key) => {
      if (change === 'edit') local.all.set('g', graphic('g', at(3), { name: 'made here' }));
      else e.account.key = 'somebody else';
      return bytes(key);
    });
    const remote = cloud([graphic('g', at(-30), { f: file('x'), name: 'theirs' })], b);
    const pass = e.runSync(local, remote);
    if (change === 'account') await assert.rejects(pass, /account changed/i);
    else await pass;
    assert.equal(local.all.get('g').body.name, change === 'edit' ? 'made here' : 'g');
  }
});

test('without `withFiles` a record is read whole, and one that is gone by then is owed, never written unfinished', async () => {
  const e = engine();
  const local = side([]);
  const remote = side([graphic('g', at(-5), { f: file('x') })], { get: async () => null });
  const result = await e.runSync(local, remote);
  assert.equal(result.pulled, 0);
  assert.equal(local.all.size, 0);
  assert.deepEqual(e.meta().pendingPull, ['graphic:g']);
});

test('a sound this device has is not fetched; a missing one is, and one that is gone or refused keeps its reference', async () => {
  const { rememberSound } = await import('../src/assets/soundAssets.ts');
  const here = await rememberSound({ path: 'goal.wav', data: new Blob(['goal'], { type: 'audio/wav' }) });
  const b = bucket((key) => { if (key === 'u/audio-b') throw new Error('403'); return null; });
  const [{ body }] = await rehydrateMany([{ sounds: [{ ...here, storageKey: 'u/goal' }, sound('a'), sound('b')] }], b.download, stopsRead, noTurn);
  assert.deepEqual(b.asked.sort(), ['u/audio-a', 'u/audio-b']);
  assert.deepEqual(body.sounds.map((s) => s.storageKey), ['u/goal', 'u/audio-a', 'u/audio-b']);
});

// ── The batches of records ──────────────────────────────────────────────────────────────────────

/** A cloud that lists summaries and answers each batch when `answer(n, signal)` settles. An ended
 *  request fails like the library's own. */
function batched(records, answer = () => later(), extra = {}) {
  const b = { asked: [], now: 0, most: 0, ended: 0 };
  const remote = side(records, {
    stoppedAnswering: stopsRead,
    list: async (kind) => [...remote.all.values()].filter((r) => r.kind === kind)
      .map((r) => ({ ...r, body: { updatedAt: r.updatedAt, deleted: r.deleted }, summary: true })),
    getMany: async (kind, ids, signal) => {
      const n = b.asked.push({ kind, ids }) - 1;
      b.now += 1;
      b.most = Math.max(b.most, b.now);
      try {
        await Promise.race([answer(n), new Promise((_, reject) => signal.addEventListener('abort', () => { b.ended += 1; reject(new Error('AbortError')); }))]);
        return ids.map((id) => [...remote.all.values()].find((r) => r.kind === kind && r.id === id)).filter(Boolean);
      } finally {
        b.now -= 1;
      }
    },
    ...extra,
  });
  return { b, remote };
}
const many = (n, name = 'r') => Array.from({ length: n }, (_, i) => graphic(`${name}${i}`, at(-9)));
const never = () => new Promise(() => {});

test('records come in batches of twenty of one kind, three at once, and all arrive whichever answers first', async () => {
  for (const [count, batches] of [[0, 0], [1, 1], [20, 1], [21, 2], [80, 4]]) {
    const { b, remote } = batched(many(count), (n) => later(10 - n * 2));
    const local = side([]);
    const result = await engine().runSync(local, remote);
    assert.deepEqual([result.pulled, local.all.size, b.asked.length, b.most], [count, count, batches, Math.min(batches, 3)]);
    assert.deepEqual([...local.all.keys()], [...remote.all.keys()], 'written in the order of the plan');
  }
});

test('one id under two kinds is two records, each asked for with its own kind', async () => {
  const wrote = [];
  const { b, remote } = batched([]);
  remote.all.set('1', graphic('x', at(-9)));
  remote.all.set('2', { ...graphic('x', at(-9), { name: 'the look' }), kind: 'look' });
  await engine().runSync(side([], { put: async (r) => { wrote.push([r.kind, r.body.name]); } }), remote);
  assert.deepEqual(b.asked.map((a) => a.kind).sort(), ['graphic', 'look']);
  assert.deepEqual(wrote.sort(), [['graphic', 'x'], ['look', 'the look']]);
});

test('a batch that fails fails the pass with its own error: nothing written, the others ended, no more asked, and the next pass brings all', { timeout: 20_000 }, async () => {
  for (const bad of [0, 3, 5]) {
    const e = engine();
    let broken = true;
    const { b, remote } = batched(many(120), async (n) => { await later(); if (broken && n === bad) throw new Error('503'); if (broken && n > bad) await never(); });
    const local = side([]);
    await assert.rejects(e.runSync(local, remote), /^Error: 503$/);
    assert.deepEqual([local.all.size, e.meta().lastSyncedAt, b.now], [0, undefined, 0], `batch ${bad}`);
    const asked = b.asked.length;
    assert.ok(asked <= bad + 3);
    // Started at once: nothing of the failed pass is on its way beside it.
    broken = false;
    b.most = 0;
    assert.equal((await e.runSync(local, remote)).pulled, 120);
    assert.deepEqual([b.asked.length - asked, b.most], [6, 3]);
  }
});

test('after a batch nobody answered this page asks for one at a time, and after no other failure', async () => {
  for (const [message, atOnce] of [[NO_ANSWER, 1], ['503', 3]]) {
    const e = engine();
    let broken = true;
    const { b, remote } = batched(many(80), async (n) => { await later(); if (broken && n === 1) throw new Error(message); });
    const local = side([]);
    await assert.rejects(e.runSync(local, remote), (error) => error.message === message);
    broken = false;
    b.most = 0;
    assert.equal((await e.runSync(local, remote)).pulled, 80);
    assert.equal(b.most, atOnce, message);
  }
});

test('a listed record the answer lacks is owed, the others arrive, and one that is gone is owed no more', async () => {
  const e = engine();
  const { remote } = batched(many(3));
  const { getMany } = remote;
  remote.getMany = async (...asked) => (await getMany(...asked)).filter((r) => r.id !== 'r1');
  const local = side([]);
  const result = await e.runSync(local, remote);
  assert.deepEqual([...local.all.keys()], ['r0', 'r2']);
  assert.equal(result.failures.length, 1);
  assert.deepEqual(e.meta().pendingPull, ['graphic:r1']);
  remote.all.delete('r1');
  assert.equal((await e.runSync(local, remote)).failures.length, 0);
  assert.deepEqual(e.meta().pendingPull ?? [], []);
});

test('a graphic changed on both sides, with an answer that came back empty: neither edit is lost (#5219)', async () => {
  const e = engine();
  const local = side([graphic('g', at(-60))]);
  const { remote } = batched([graphic('g', at(-60))]);
  await e.runSync(local, remote);
  remote.all.set('g', graphic('g', at(1), { name: 'theirs' }));
  local.all.set('g', graphic('g', at(2), { name: 'mine' }));
  const { getMany } = remote;
  remote.getMany = async () => [];
  const lapsed = await e.runSync(local, remote);
  assert.deepEqual([lapsed.conflicts, lapsed.pushed, local.all.size, remote.all.get('g').body.name], [0, 0, 1, 'theirs']);
  remote.getMany = getMany;
  assert.equal((await e.runSync(local, remote)).conflicts, 1);
  assert.deepEqual([...local.all.values()].map((r) => r.body.name).sort(), ['mine (conflicted copy)', 'theirs']);
  assert.equal(remote.all.get('g').body.name, 'theirs');
});

test('an edit made here, or a change of account, while batches are on their way is never written over', async () => {
  for (const change of ['edit', 'account']) {
    const e = engine();
    const local = side([graphic('r25', at(-60))]);
    const { remote } = batched(many(45), async (n) => {
      await later();
      if (n !== 2) return;
      if (change === 'edit') local.all.set('r25', graphic('r25', at(3), { name: 'made here' }));
      else e.account.key = 'somebody else';
    });
    const pass = e.runSync(local, remote);
    if (change === 'account') await assert.rejects(pass, /account changed/i);
    else await pass;
    assert.equal(local.all.get('r25').body.name, change === 'edit' ? 'made here' : 'r25');
    if (change === 'account') assert.equal(local.all.size, 1);
  }
});
