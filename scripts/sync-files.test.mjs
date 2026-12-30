// guards: src/backend/sync.ts, src/backend/assets.ts, src/backend/supabaseProvider.ts
//
// THE FILES OF A PASS (#5182). A fresh device pulls everything an account keeps, and the same few
// pictures and fonts are in most of it. Each is asked for once, a few at a time, and fills every record
// that uses it, from the bodies already fetched. What must hold beside the speed: a file that could not
// be read never reads as blank, a record is never written unfinished, and only its own pull waits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import './lib/tsResolve.mjs';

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
  assert.equal(b.asked.filter((k) => k === 'u/bad').length, 1);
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
    './assets': assets,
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

test('"not found" blanks nothing when the session lapsed, came back, changed account, or was refreshed meanwhile', async () => {
  for (const [before, after] of [
    [null, null],
    [held('t1'), null],
    // The refresh failed as the request left, so it went out unsigned, and worked a moment later.
    [null, held('t2')],
    [held('t1'), held('t2')],
    [held('x', 'somebody else'), held('x', 'somebody else')],
  ]) {
    let answered = false;
    const p = provider({ answer: () => { answered = true; return NOT_FOUND; }, session: () => (answered ? after : before) });
    const [filled] = await p.withFiles([record('g', { a: file('x') })]);
    assert.match(String(filled.error?.message), /session changed/, JSON.stringify([before, after]));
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
    '../model/accountScope': { accountKey: (key) => `${key}:${account.key}` },
    '../model/copySettle': { needsSettle: () => false, settleGraphics: (graphics) => ({ graphics, changed: false }) },
  };
  vm.runInNewContext(compiled, {
    exports, Date, JSON, Error,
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
  assert.deepEqual(b.asked.sort(), ['u/bad', 'u/ok']);
  broken = false;
  const second = await e.runSync(local, remote);
  assert.deepEqual({ pulled: second.pulled, conflicts: second.conflicts }, { pulled: 1, conflicts: 0 });
  assert.equal(local.all.get('b').body.f.data, bytes('u/bad'));
  assert.equal([...local.all.keys()].length, 4, 'no copy was made');
});

test('a conflict whose winner cannot be completed waits whole, beside a plain pull of the same file', async () => {
  const e = engine();
  const b = bucket(() => { throw new Error('503'); });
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
  assert.equal(b.asked.length, 1);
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
