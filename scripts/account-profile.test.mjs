// guards: src/model/accountProfile.ts, src/model/accountProfileShape.ts, src/backend/sync.ts, src/backend/storage.ts
// The account profile (docs/work-specs/account-style-profile/spec.md AC-1, #3435): its shape, its
// field-by-field merge, and that two browsers syncing it through the real sync engine end with
// the same profile and lose nothing, including a new browser that writes before its first pull.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const compile = (file) => ts.transpileModule(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

/** One browser: its own localStorage, the profile model and the sync engine over it. */
function browser({ clockAheadMs = 0 } = {}) {
  const store = new Map();
  // A device whose clock runs ahead: every Date it makes is shifted, as on a real machine.
  const SkewedDate = clockAheadMs === 0 ? Date : class extends Date {
    constructor(...args) { super(...(args.length ? args : [Date.now() + clockAheadMs])); }
    static now() { return Date.now() + clockAheadMs; }
  };
  const localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const accountScope = { accountKey: (key) => `${key}@owner`, onReserveCopy: () => false, SYNC_NOTES_KEY: 'spx-gfx-sync', RESERVE_SYNC_NOTES_KEY: 'spx-gfx-reserve-sync' };
  const load = (file, stubs) => {
    const exports = {};
    vm.runInNewContext(compile(file), {
      exports,
      require: (name) => {
        assert.ok(name in stubs, `unexpected dependency of ${file}: ${name}`);
        return stubs[name];
      },
      localStorage,
      crypto,
      Date: SkewedDate,
      JSON,
      AbortController,
    });
    return exports;
  };
  const shape = load('model/accountProfileShape.ts', {});
  const profile = load('model/accountProfile.ts', { './accountScope': accountScope, './accountProfileShape': shape });
  const engine = load('backend/sync.ts', {
    './assets': { hasStorageSentinel: () => false },
    './storage': { isPutDenied: () => false, isPutStale: () => false, isSingleton: (kind) => ['brand', 'project', 'profile'].includes(kind) },
    '../model/id': { uuid: () => crypto.randomUUID() },
    '../model/accountScope': accountScope,
    '../model/copySettle': { needsSettle: () => false, settleGraphics: (graphics) => ({ graphics, changed: false }) },
  });
  // The 'profile' half of LocalStorageProvider (backend/storage.ts), over this browser's storage:
  // list reads loadProfile, put is applyPulledProfile.
  const side = {
    async list(kind) {
      const p = kind === 'profile' ? profile.loadProfile() : null;
      return p ? [{ kind: 'profile', id: p.id, updatedAt: p.updatedAt, deleted: false, body: p }] : [];
    },
    async get(kind) { return (await this.list(kind))[0] ?? null; },
    // LocalStorageProvider.put's profile branch is exactly this call.
    async put(record) { profile.applyPulledProfile(record.body); },
    async remove() { profile.clearProfile(); },
  };
  return { store, profile, side, sync: (cloud) => engine.runSync(side, cloud) };
}

/** The cloud, listing summaries and fetched whole, with one row per account for a singleton. */
function cloud() {
  const rows = new Map();
  return {
    rows,
    async list(kind) {
      const r = rows.get(kind);
      return r ? [{ kind, id: r.id, updatedAt: r.updatedAt, deleted: false, body: { updatedAt: r.updatedAt }, summary: true }] : [];
    },
    async getMany(kind) { return rows.has(kind) ? [rows.get(kind)] : []; },
    async get(kind) { return rows.get(kind) ?? null; },
    async put(record) { rows.set(record.kind, { ...record, id: 'cloud-row' }); },
    async remove(kind) { rows.delete(kind); },
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 3));
const plain = (v) => JSON.parse(JSON.stringify(v));
const starred = (b) => plain(b.profile.favouritesOf(b.profile.loadProfile()).map((f) => `${f.graphicId}:${f.note}`));

test('a stored profile is read back as written, and a record that is not one is dropped', () => {
  const b = browser();
  b.profile.setWorkingMode('interview');
  b.profile.setFavourite('g1', '  the winner card:\n keep the gold edge ');
  const p = b.profile.loadProfile();
  assert.equal(p.version, 1);
  assert.equal(p.mode, 'interview');
  assert.deepEqual(starred(b), ['g1:the winner card: keep the gold edge']);
  assert.equal(b.profile.normalizeProfile({ version: 1, mode: 'shout', favourites: [{ graphicId: '' }, 'x'] }).mode, undefined);
  assert.deepEqual(plain(b.profile.normalizeProfile({ version: 1, favourites: [{ graphicId: '' }, 'x'] }).favourites), []);
  assert.equal(b.profile.normalizeProfile({ version: 2 }), null);
  assert.equal(b.profile.normalizeProfile('profile'), null);
});

test('a note is one line of at most 200 characters, and unstarring hides the favourite', async () => {
  const b = browser();
  b.profile.setFavourite('g1', 'x'.repeat(500));
  assert.equal(b.profile.favouriteOf(b.profile.loadProfile(), 'g1').note.length, b.profile.FAVOURITE_NOTE_MAX);
  await tick();
  b.profile.removeFavourite('g1');
  assert.deepEqual(starred(b), []);
  assert.equal(b.profile.loadProfile().favourites.length, 1, 'the removal is kept, dated, for the merge');
});

test('a default brand chosen before the profile existed is carried into the profile on its first write', () => {
  const b = browser();
  b.store.set('spx-gfx-default-brand@owner', 'look-1');
  b.profile.setFavourite('g1');
  assert.equal(b.profile.loadProfile().defaultBrandId, 'look-1');
  assert.equal(b.profile.loadProfile().defaultBrandAt, '1970-01-01T00:00:00.000Z', 'dated oldest, so any choice made since wins');
});

test('a stored profile from a newer build is left alone, read-only', () => {
  const b = browser();
  b.store.set('spx-gfx-profile@owner', JSON.stringify({ version: 2, future: true }));
  assert.equal(b.profile.loadProfile(), null);
  b.profile.setWorkingMode('interview');
  assert.equal(b.profile.setProfileDefaultBrand('look-1'), false);
  assert.deepEqual(JSON.parse(b.store.get('spx-gfx-profile@owner')), { version: 2, future: true });
});

test('a merge keeps the newer value of each field and each favourite, and a later unstar beats an older star', async () => {
  const a = browser();
  const b = browser();
  a.profile.setWorkingMode('interview');
  a.profile.setFavourite('g1', 'from a');
  await tick();
  b.profile.setFavourite('g2', 'from b');
  b.profile.setProfileDefaultBrand('look-b');
  await tick();
  a.profile.removeFavourite('g1');
  const merged = a.profile.mergeProfiles(a.profile.loadProfile(), b.profile.loadProfile());
  assert.equal(merged.mode, 'interview');
  assert.equal(merged.defaultBrandId, 'look-b');
  assert.deepEqual(plain(a.profile.favouritesOf(merged).map((f) => f.graphicId)), ['g2']);
  assert.ok(merged.updatedAt > a.profile.loadProfile().updatedAt && merged.updatedAt > b.profile.loadProfile().updatedAt);
  const theirs = b.profile.loadProfile();
  assert.equal(a.profile.mergeProfiles(theirs, theirs), theirs, 'nothing to add: their version as it is');
});

test('two browsers end with the same profile, and a new browser writing before its first pull loses nothing', async () => {
  const account = cloud();
  const first = browser();
  first.profile.setProfileDefaultBrand('look-1');
  first.profile.setFavourite('winner', 'keep the gold edge');
  await first.sync(account);
  assert.ok(account.rows.has('profile'), 'the profile reached the account');

  // A second browser, signed in to the same account, picks a mode before it has synced at all:
  // its profile is newer than the account's and holds no favourite.
  await tick();
  const second = browser();
  second.profile.setWorkingMode('a-few-questions');
  for (let i = 0; i < 3; i++) await second.sync(account);
  for (let i = 0; i < 2; i++) await first.sync(account);

  for (const b of [first, second]) {
    const p = b.profile.loadProfile();
    assert.equal(p.mode, 'a-few-questions');
    assert.equal(p.defaultBrandId, 'look-1');
    assert.deepEqual(starred(b), ['winner:keep the gold edge']);
  }
  assert.equal(first.profile.loadProfile().updatedAt, second.profile.loadProfile().updatedAt);
  assert.equal(account.rows.get('profile').updatedAt, first.profile.loadProfile().updatedAt);
  const settled = await second.sync(account);
  assert.deepEqual({ pushed: settled.pushed, pulled: settled.pulled }, { pushed: 0, pulled: 0 }, 'converged: nothing moves');
});

test('an edit on each browser between passes survives on both', async () => {
  const account = cloud();
  const a = browser();
  const b = browser();
  a.profile.setFavourite('g1');
  await a.sync(account);
  await b.sync(account);
  await tick();
  a.profile.setFavourite('g2', 'from a');
  await tick();
  b.profile.setWorkingMode('interview');
  b.profile.removeFavourite('g1');
  for (let i = 0; i < 3; i++) {
    await a.sync(account);
    await b.sync(account);
  }
  for (const x of [a, b]) {
    assert.deepEqual(starred(x), ['g2:from a']);
    assert.equal(x.profile.loadProfile().mode, 'interview');
  }
});

test('two browsers that each kept a different old default agree on one, and stop syncing', async () => {
  const account = cloud();
  const a = browser();
  const b = browser();
  a.store.set('spx-gfx-default-brand@owner', 'look-x');
  b.store.set('spx-gfx-default-brand@owner', 'look-y');
  a.profile.setWorkingMode('interview');
  await tick();
  b.profile.setFavourite('g1');
  for (let i = 0; i < 4; i++) {
    await a.sync(account);
    await b.sync(account);
  }
  assert.equal(a.profile.loadProfile().defaultBrandId, b.profile.loadProfile().defaultBrandId, 'a tie goes the same way on both sides');
  const quiet = [await a.sync(account), await b.sync(account)].map((r) => r.pushed + r.pulled);
  assert.deepEqual(quiet, [0, 0], 'converged: no browser keeps pushing its own value');
});

test('a browser with no profile yet merges its own old default into the first one it pulls', async () => {
  const account = cloud();
  const a = browser();
  a.profile.setWorkingMode('interview');
  await a.sync(account);
  const b = browser();
  b.store.set('spx-gfx-default-brand@owner', 'look-b');
  for (let i = 0; i < 2; i++) await b.sync(account);
  await a.sync(account);
  for (const x of [a, b]) {
    assert.equal(x.profile.loadProfile().defaultBrandId, 'look-b');
    assert.equal(x.profile.loadProfile().mode, 'interview');
  }
});

test("a newer build's profile in the cloud is never pushed over by this build", async () => {
  const account = cloud();
  const b = browser();
  b.profile.setWorkingMode('interview');
  await tick();
  const newer = { version: 2, id: 'future', updatedAt: new Date(Date.now() + 1000).toISOString(), future: true };
  account.rows.set('profile', { kind: 'profile', id: 'cloud-row', updatedAt: newer.updatedAt, deleted: false, body: newer });
  for (let i = 0; i < 3; i++) await b.sync(account);
  assert.deepEqual(plain(account.rows.get('profile').body), newer);
  assert.throws(() => b.profile.applyPulledProfile(newer), /newer NoaCG/);
});

test('while the cloud does not hold the profile kind yet, the profile stays here with no error, and goes up once it does', async () => {
  const account = cloud();
  let holdsKind = false;
  const put = account.put;
  account.put = async (record) => {
    if (record.kind === 'profile' && !holdsKind) {
      throw Object.assign(new Error('violates check constraint "documents_kind_check"'), { putDeferred: true });
    }
    return put(record);
  };
  const b = browser();
  b.profile.setFavourite('winner', 'keep the gold edge');
  for (let i = 0; i < 2; i++) {
    const pass = await b.sync(account);
    assert.deepEqual(plain(pass.failures), [], 'nothing is reported while the migration waits');
  }
  assert.equal(account.rows.has('profile'), false);
  assert.deepEqual(starred(b), ['winner:keep the gold edge'], 'kept on this device');
  holdsKind = true; // migration 0155 applied
  await b.sync(account);
  assert.deepEqual(plain(account.rows.get('profile').body.favourites.map((f) => f.graphicId)), ['winner']);
});

test('starring a graphic that is already starred keeps its note', async () => {
  const b = browser();
  b.profile.setFavourite('g1', 'keep the gold edge');
  await tick();
  b.profile.setFavourite('g1');
  assert.deepEqual(starred(b), ['g1:keep the gold edge']);
  b.profile.setFavourite('g1', '');
  assert.deepEqual(starred(b), ['g1:'], 'an empty note given on purpose clears it');
});

test("an edit after a pull from a device whose clock runs ahead still wins the merge", async () => {
  const account = cloud();
  const ahead = browser({ clockAheadMs: 60_000 });
  const here = browser();
  ahead.profile.setFavourite('g1', 'from the fast clock');
  await ahead.sync(account);
  await here.sync(account);
  assert.deepEqual(starred(here), ['g1:from the fast clock']);
  here.profile.removeFavourite('g1');
  here.profile.setWorkingMode('interview');
  for (let i = 0; i < 2; i++) {
    await here.sync(account);
    await ahead.sync(account);
  }
  for (const b of [here, ahead]) {
    assert.deepEqual(starred(b), [], 'the unstar made later, by a slower clock, is not lost');
    assert.equal(b.profile.loadProfile().mode, 'interview');
  }
});

for (const lapsed of [false, true]) test(`two different profiles that carry the same time still merge${lapsed ? ', also when the first answer came back empty (#5219)' : ''}`, async () => {
  const account = cloud();
  const a = browser();
  const b = browser();
  const at = '2026-12-15T10:00:00.000Z';
  const record = (graphicId) => JSON.stringify({ version: 1, id: graphicId, favourites: [{ graphicId, note: '', at }], updatedAt: at });
  a.store.set('spx-gfx-profile@owner', record('from-a'));
  b.store.set('spx-gfx-profile@owner', record('from-b'));
  await a.sync(account);
  if (lapsed) assert.equal((await b.sync({ ...account, getMany: async () => [] })).failures.length, 1);
  for (let i = 0; i < 2; i++) {
    await b.sync(account);
    await a.sync(account);
  }
  for (const x of [a, b]) assert.deepEqual(starred(x), ['from-a:', 'from-b:']);
  const quiet = [await a.sync(account), await b.sync(account)].map((r) => r.pushed + r.pulled);
  assert.deepEqual(quiet, [0, 0], 'once merged, a pass moves nothing');
});
