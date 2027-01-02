// guards: src/backend/sync.ts, src/model/accountScope.ts
// A start whose browser database did not answer runs on a small reserve copy of the library in
// localStorage, and still syncs. Its passes may not touch what the library in the database still owes
// the cloud (#5367): they wrote over those notes, and the next good start then pulled the cloud's older
// version over an edit nobody had sent. Here both copies, the cloud and the shared localStorage are
// plain maps, a page is its own copy of the engine, and `older` is the engine as it was before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const compiled = (file) => ts.transpileModule(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const SCOPE = compiled('model/accountScope.ts'), ENGINE = compiled('backend/sync.ts');
const NOTES = 'spx-gfx-sync@me', RESERVE = 'spx-gfx-reserve-sync@me';
const SINGLE = ['brand', 'project', 'profile'];

const now = async () => { await new Promise((resolve) => setTimeout(resolve, 3)); return new Date().toISOString(); };
const rec = async (kind, id, name, more = {}) => ({ kind, id, updatedAt: await now(), deleted: false, body: { id, name }, ...more });
const rows = (...records) => new Map(records.map((r) => [SINGLE.includes(r.kind) ? r.kind : r.id, r]));
const names = (side) => [...side.values()].filter((r) => !r.deleted).map((r) => r.body.name).sort();

/** One browser of one account. */
function browser(account = 'me', storage = new Map()) {
  storage.set('spx-gfx-account', account);
  const b = { storage, library: new Map(), reserve: new Map(), cloud: new Map(), room: true, offline: false, refusePulls: false };
  const localStorage = {
    getItem: (k) => storage.get(k) ?? null, removeItem: (k) => storage.delete(k), key: (i) => [...storage.keys()][i] ?? null, get length() { return storage.size; },
    setItem: (k, v) => storage.set(k, v),
  };
  const load = (code, given = {}) => {
    const exports = {};
    vm.runInNewContext(code, { exports, localStorage, Date, JSON, AbortController, require: (name) => { assert.ok(name in given, `unexpected dependency: ${name}`); return given[name]; } });
    return exports;
  };
  const side = (held, cloud) => {
    const at = (r) => (SINGLE.includes(r.kind) ? r.kind : r.id);
    const own = {
      list: async (kind) => {
        if (cloud && b.offline) throw new Error('Failed to fetch');
        return [...held.values()].filter((r) => r.kind === kind);
      },
      get: async (kind, id) => held.get(SINGLE.includes(kind) ? kind : id) ?? null,
      put: async (r, over) => {
        if (cloud && b.refusePushes) throw new Error('The cloud did not answer.');
        if (cloud && over !== undefined && ![over, r.updatedAt].includes(held.get(at(r))?.updatedAt)) throw Object.assign(new Error('stale'), { putStale: true });
        held.set(at(r), r);
      },
    };
    if (!cloud) own.putMany = async (records) => {
      if (b.refusePulls || (held === b.reserve && !b.room)) throw new Error('Browser storage is full');
      for (const r of records) held.set(at(r), r);
    };
    return own;
  };
  /** Open a page on the library (`reserve`: on the reserve copy; `older`: a build from before #5367). */
  b.page = ({ reserve = false, older = false } = {}) => {
    const scope = load(SCOPE);
    if (reserve && !older) scope.enterReserveCopy();
    const engine = load(ENGINE, {
      './assets': { hasStorageSentinel: () => false },
      './storage': { isPutDenied: () => false, isPutStale: (e) => e?.putStale === true, isSingleton: (kind) => SINGLE.includes(kind) },
      '../model/id': { uuid: () => crypto.randomUUID() },
      '../model/accountScope': scope,
      '../model/copySettle': { needsSettle: () => false, settleGraphics: (graphics) => ({ graphics, changed: false }) },
    });
    const sync = async () => {
      await now();
      const result = await engine.runSync(side(reserve ? b.reserve : b.library), side(b.cloud, true));
      // An older build wrote no version into its notes.
      if (older) { const notes = JSON.parse(storage.get(NOTES)); delete notes.version; storage.set(NOTES, JSON.stringify(notes)); }
      await now();
      return result;
    };
    return { sync, arrived: engine.libraryHasArrived };
  };
  b.pass = (how) => b.page(how).sync();
  return b;
}
/** A browser in step with its account, holding `records`. */
async function inStep(records, how) {
  const b = browser();
  b.library = rows(...records);
  await b.pass(how);
  return b;
}

for (const room of [true, false]) for (const tried of [true, false]) {
  test(`an edit never sent survives a start on a reserve copy ${room ? 'with' : 'without'} room for the account, its push ${tried ? 'failed' : 'never tried'}`, async () => {
    const b = await inStep([await rec('graphic', 'a', 'Old'), await rec('show', 's', 'Show')]);
    b.library.set('a', await rec('graphic', 'a', 'Edit here'));
    b.library.set('b', await rec('graphic', 'b', 'New here'));
    if (tried) { b.refusePushes = true; await b.pass(); b.refusePushes = false; }
    const notes = b.storage.get(NOTES);
    b.room = room;
    for (let i = 0; i < 2; i++) await b.pass({ reserve: true });
    assert.equal(b.storage.get(NOTES), notes, "the library's own notes are as they were");
    await b.pass();
    assert.deepEqual(names(b.library), ['Edit here', 'New here', 'Show']);
    assert.deepEqual(names(b.cloud), ['Edit here', 'New here', 'Show']);
  });
}

test('a save made elsewhere meanwhile is a conflict, as it is without the start between', async () => {
  const b = await inStep([await rec('graphic', 'a', 'Old')]);
  b.library.set('a', await rec('graphic', 'a', 'Edit here'));
  b.cloud.set('a', await rec('graphic', 'a', 'Edit there'));
  await b.pass({ reserve: true });
  await b.pass();
  assert.deepEqual(names(b.library), ['Edit here (conflicted copy)', 'Edit there']);
});

test('work made on the reserve copy reaches the account and, from there, the library', async () => {
  const b = await inStep([await rec('graphic', 'a', 'Old')]);
  await b.pass({ reserve: true });
  b.reserve.set('a', await rec('graphic', 'a', 'Edited on the reserve'));
  b.reserve.set('n', await rec('graphic', 'n', 'Made on the reserve'));
  await b.pass({ reserve: true });
  await b.pass();
  assert.deepEqual(names(b.library), ['Edited on the reserve', 'Made on the reserve']);
});

test('a page on each copy: an edit in the library and one on the reserve are both kept', async () => {
  const b = await inStep([await rec('graphic', 'a', 'Old')]);
  const library = b.page(), reserve = b.page({ reserve: true });
  await reserve.sync();
  b.library.set('a', await rec('graphic', 'a', 'Edit in the library'));
  b.reserve.set('a', await rec('graphic', 'a', 'Edit on the reserve'));
  await reserve.sync();
  b.library.set('a', { ...b.library.get('a'), updatedAt: await now() });
  await library.sync();
  assert.deepEqual(names(b.library), ['Edit in the library (conflicted copy)', 'Edit on the reserve']);
});

test('the working draft of the account is neither brought to the reserve copy nor replaced from it', async () => {
  const b = await inStep([await rec('project', 'd', 'Real draft')]);
  b.room = false;
  await b.pass({ reserve: true });
  b.reserve.set('project', await rec('project', 'other', 'Draft on the reserve'));
  await b.pass({ reserve: true });
  await b.pass();
  assert.deepEqual([names(b.library), names(b.cloud)], [['Real draft'], ['Real draft']]);
});

test('on an empty reserve copy the library has not arrived until a pass brought it', async () => {
  const b = await inStep([await rec('graphic', 'a', 'Old')]);
  const page = b.page({ reserve: true });
  assert.equal(page.arrived(), false);
  b.room = false;
  await page.sync();
  assert.equal(page.arrived(), false);
  b.room = true;
  await page.sync();
  assert.equal(page.arrived(), true);
});

test('two accounts on one browser keep four sets of notes', async () => {
  const b = await inStep([await rec('graphic', 'a', 'Mine')]);
  await b.pass({ reserve: true });
  const other = browser('you', b.storage);
  other.library = rows(await rec('graphic', 'z', 'Yours'));
  await other.pass();
  await other.pass({ reserve: true });
  assert.deepEqual([...b.storage.keys()].filter((key) => /-sync@/.test(key)).sort(), [RESERVE, 'spx-gfx-reserve-sync@you', NOTES, 'spx-gfx-sync@you']);
});

// ── Notes an older build has already written over ──────────────────────────────

for (const room of [true, false]) {
  test(`notes an older build wrote over on a reserve copy ${room ? 'with' : 'without'} room cost a copy at most, and only once`, async () => {
    const b = await inStep([await rec('graphic', 'a', 'Old A'), await rec('graphic', 'b', 'Old B'), await rec('graphic', 'c', 'Same')], { older: true });
    const newer = await rec('graphic', 'a', 'Edit here, later');
    b.library.set('b', await rec('graphic', 'b', 'Edit here, earlier'));
    b.cloud.set('b', await rec('graphic', 'b', 'Edit there'));
    b.library.set('a', newer);
    b.room = room;
    await b.pass({ reserve: true, older: true });
    b.room = true;
    for (let i = 0; i < 3; i++) await b.pass();
    const kept = names(b.library);
    for (const edit of ['Edit here, later', 'Edit here, earlier']) assert.ok(kept.some((name) => name.startsWith(edit)), `${edit}: ${kept}`);
    assert.ok(kept.includes('Edit there') && kept.length <= 5, `${kept}`);
    assert.deepEqual(names(b.cloud), kept);
  });
}

for (const room of [true, false]) test(`an edit is kept though another device saved the record after the older build wrote over the notes, ${room ? 'with' : 'without'} room`, async () => {
  const b = await inStep([await rec('graphic', 'a', 'Old')], { older: true });
  b.library.set('a', await rec('graphic', 'a', 'Edit here'));
  b.room = room;
  await b.pass({ reserve: true, older: true });
  b.cloud.set('a', await rec('graphic', 'a', 'Edit there'));
  await b.pass();
  assert.deepEqual(names(b.library), ['Edit here (conflicted copy)', 'Edit there']);
});

test('a save an older build sent from the reserve copy is not written over by a later edit in the library', async () => {
  const b = await inStep([await rec('graphic', 'a', 'Old'), await rec('graphic', 'b', 'Old B')], { older: true });
  b.library.set('b', await rec('graphic', 'b', 'Unsent B'));
  await b.pass({ reserve: true, older: true });
  b.reserve.set('a', await rec('graphic', 'a', 'Saved on the reserve'));
  await b.pass({ reserve: true, older: true });
  b.library.set('a', await rec('graphic', 'a', 'Edit in the library'));
  await b.pass();
  assert.deepEqual(names(b.library).filter((name) => !name.includes('B')), ['Edit in the library (conflicted copy)', 'Saved on the reserve']);
});

test('doubted notes bring no deleted record back, keep an unsent edit of one, and ask an unsent delete again', async () => {
  const b = await inStep([await rec('graphic', 'a', 'Deleted there'), await rec('graphic', 'b', 'Deleted here'), await rec('graphic', 'c', 'Old')], { older: true });
  b.library.set('c', await rec('graphic', 'c', 'Edit here'));
  b.library.set('b', await rec('graphic', 'b', 'Deleted here', { deleted: true }));
  b.room = false;
  await b.pass({ reserve: true, older: true });
  b.cloud.set('a', await rec('graphic', 'a', 'Deleted there', { deleted: true }));
  b.cloud.set('c', await rec('graphic', 'c', 'Old', { deleted: true }));
  await b.pass();
  assert.deepEqual(names(b.library), ['Deleted here', 'Edit here (conflicted copy)']);
});

test('doubted notes whose pull is refused again make no second copy', async () => {
  const b = await inStep([await rec('graphic', 'a', 'Old')], { older: true });
  b.library.set('a', await rec('graphic', 'a', 'Edit here'));
  b.room = false;
  await b.pass({ reserve: true, older: true });
  b.refusePulls = true;
  for (let i = 0; i < 3; i++) await b.pass();
  b.refusePulls = false;
  await b.pass();
  assert.deepEqual(names(b.library), ['Edit here (conflicted copy)', 'Old']);
});

test('an older build\'s notes that lost nothing are believed: no copies', async () => {
  const b = await inStep([await rec('graphic', 'a', 'Old'), await rec('graphic', 'b', 'Untouched')], { older: true });
  b.library.set('a', await rec('graphic', 'a', 'Edit here'));
  b.cloud.set('b', await rec('graphic', 'b', 'Edit there'));
  await b.pass();
  assert.deepEqual([names(b.library), names(b.cloud)], [['Edit here', 'Edit there'], ['Edit here', 'Edit there']]);
});

test('one pull an older build truly owes makes no copies of what only another device changed', async () => {
  const records = [];
  for (const id of 'abcdef') records.push(await rec('graphic', id, `Old ${id}`));
  const b = await inStep(records, { older: true });
  b.cloud.set('a', await rec('graphic', 'a', 'There a'));
  b.refusePulls = true;
  await b.pass({ older: true });
  b.refusePulls = false;
  for (const id of 'bcdef') b.cloud.set(id, await rec('graphic', id, `There ${id}`));
  await b.pass();
  assert.deepEqual(names(b.library).filter((name) => !name.startsWith('There')), ['Old a (conflicted copy)']);
});

test('a browser whose database never opens goes on with the notes it had, unsent edits and owed pulls included', async () => {
  const b = browser();
  b.reserve = rows(await rec('graphic', 'a', 'Old A'), await rec('graphic', 'b', 'Old B'), await rec('graphic', 'c', 'Old C'));
  await b.pass({ reserve: true, older: true });
  b.reserve.set('a', await rec('graphic', 'a', 'Edit here'));
  b.refusePushes = true;
  await b.pass({ reserve: true, older: true });
  b.refusePushes = false;
  b.cloud.set('a', await rec('graphic', 'a', 'Edit there'));
  b.cloud.set('b', await rec('graphic', 'b', 'B there'));
  for (let i = 0; i < 2; i++) await b.pass({ reserve: true });
  assert.deepEqual(names(b.reserve), ['B there', 'Edit here (conflicted copy)', 'Edit there', 'Old C']);
  assert.deepEqual(names(b.cloud), names(b.reserve));
});
