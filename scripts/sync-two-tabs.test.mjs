// guards: src/backend/sync.ts
// Two tabs syncing one library each run their own pass, and the pass that ends last writes the
// whole sync meta, so a debt the other tab recorded meanwhile (a push or pull that failed, a
// conflicted copy not yet written) is gone from it (#2926). That may cost a false conflicted
// copy, never a silent overwrite: the last pass reads the library again before it sets its
// bookmark, so an edit it did not push is carried by its own pendingLocal or is newer than its
// bookmark, and a cloud save it did not pull differs from the cloud version it names. These
// tests hold one tab's pass at each point where the other tab's whole pass can run, record a
// debt there, and check that both edits survive what comes after. The last tests hold no debt: a
// version one tab pushed is no save made elsewhere to the other (#3374), so it makes no copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const compiled = ts.transpileModule(readFileSync(new URL('../src/backend/sync.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

/** One tab: its own copy of the engine, over the localStorage every tab of the browser shares. `seen`
 *  is what the tab reads of it, where another tab's write has not reached it yet. */
function tab(storage, seen = () => storage) {
  const exports = {};
  const stubs = {
    './assets': { hasStorageSentinel: (body) => body.stored === true },
    './storage': { isPutDenied: () => false, isPutStale: (e) => e?.putStale === true, isSingleton: () => false },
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
    localStorage: {
      getItem: (k) => seen().get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k),
      key: (i) => [...seen().keys()][i] ?? null, get length() { return seen().size; },
    },
    Date,
    JSON,
    AbortController,
  });
  return exports;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 3));
/** A fresh timestamp, strictly later than the last one taken. */
async function now() {
  await tick();
  return new Date().toISOString();
}
const graphic = (id, name, updatedAt) => ({ kind: 'graphic', id, updatedAt, deleted: false, body: { id, name, updatedAt, deleted: false } });
const names = (rows) => [...rows.values()].map((r) => r.body.name).sort();

/** One tab's access to a side both tabs share (`rows`): the library, or the cloud, which lists
 *  summaries as Supabase does. `onList[n]` runs once the n-th graphics listing is taken, `onPut`
 *  inside the first put; `refuse(record)` fails a put. A put naming the version it read lands only
 *  while the cloud holds it or the record's own, as SupabaseProvider's does. */
function access(rows, { cloud = false } = {}) {
  return {
    onList: {},
    onPut: null,
    refuse: () => false,
    refusePutMany: false,
    lists: 0,
    async list(kind) {
      const listed = [...rows.values()].filter((r) => r.kind === kind)
        .map((r) => (cloud ? { kind: r.kind, id: r.id, updatedAt: r.updatedAt, deleted: r.deleted, body: {}, summary: true } : r));
      if (kind === 'graphic') await this.onList[++this.lists]?.();
      return listed;
    },
    async getMany(kind, ids) { return ids.map((id) => rows.get(id)).filter(Boolean); },
    async get(kind, id) { return rows.get(id) ?? null; },
    async put(record, over) {
      const hook = this.onPut;
      this.onPut = null;
      await hook?.();
      if (this.refuse(record)) throw new Error('The cloud did not answer.');
      if (over !== undefined && ![over, record.updatedAt].includes(rows.get(record.id)?.updatedAt)) {
        throw Object.assign(new Error('Cloud put(graphic) not made: it was saved elsewhere meanwhile.'), { putStale: true });
      }
      rows.set(record.id, record);
    },
    async putMany(records) {
      if (this.refusePutMany) throw new Error('The library refused the write.');
      for (const r of records) rows.set(r.id, r);
    },
  };
}

/** Where tab B's pass is held while tab A runs a whole pass. */
const HOLDS = ['after it lists the library', 'after it lists the cloud', 'inside its own push', 'after its last read of the library'];

/** Both tabs on one synced library holding `shared` and `other`; tab B's pass is started and held
 *  at `hold`. `run(B)` releases it and waits for it to end. */
async function twoTabs(hold) {
  const storage = new Map();
  const library = new Map([graphic('shared', 'Shared', await now()), graphic('other', 'Other', await now())].map((r) => [r.id, r]));
  const cloud = new Map();
  const A = tab(storage);
  const B = tab(storage);
  const syncA = (setUp = () => {}) => {
    const here = access(library);
    const there = access(cloud, { cloud: true });
    setUp(here, there);
    return A.runSync(here, there);
  };
  await syncA();
  // B has a push of its own to make, so it can be held inside one.
  if (hold === 'inside its own push') library.set('other', graphic('other', 'Other edited', await now()));
  const here = access(library);
  const there = access(cloud, { cloud: true });
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const reached = new Promise((resolve) => {
    const wait = async () => { resolve(); await held; };
    if (hold === 'after it lists the library') here.onList[1] = wait;
    if (hold === 'after it lists the cloud') there.onList[1] = wait;
    if (hold === 'inside its own push') there.onPut = wait;
    if (hold === 'after its last read of the library') here.onList[2] = wait;
  });
  const passB = B.runSync(here, there);
  await reached;
  return { library, cloud, syncA, endB: async () => { release(); await passB; } };
}

for (const hold of HOLDS) {
  test(`a push tab A could not make survives tab B's pass held ${hold}`, async () => {
    const { library, cloud, syncA, endB } = await twoTabs(hold);
    library.set('shared', graphic('shared', 'Edit here', await now()));
    const a = await syncA((here, there) => (there.refuse = (r) => r.id === 'shared'));
    assert.deepEqual(Array.from(a.failures, (f) => f.op), ['push']);
    await endB();
    cloud.set('shared', graphic('shared', 'Edit there', await now()));
    await syncA();
    assert.ok(names(library).includes('Edit here (conflicted copy)'), `this device's edit is kept: ${names(library)}`);
    assert.equal(library.get('shared').body.name, 'Edit there', 'the cloud wins as canonical');
  });

  test(`a push the cloud refused as stale in tab A survives tab B's pass held ${hold}`, async () => {
    const { library, cloud, syncA, endB } = await twoTabs(hold);
    library.set('shared', graphic('shared', 'Edit here', await now()));
    const a = await syncA((here, there) => (there.onPut = async () => cloud.set('shared', graphic('shared', 'Edit there', await now()))));
    assert.equal(a.stale, 1);
    await endB();
    await syncA();
    assert.ok(names(library).includes('Edit here (conflicted copy)'), `this device's edit is kept: ${names(library)}`);
    assert.equal(library.get('shared').body.name, 'Edit there', 'the cloud wins as canonical');
  });

  test(`a pull tab A could not land survives tab B's pass held ${hold}`, async () => {
    const { library, cloud, syncA, endB } = await twoTabs(hold);
    cloud.set('shared', graphic('shared', 'Edit there', await now()));
    const a = await syncA((here) => (here.refusePutMany = true));
    assert.deepEqual(Array.from(a.failures, (f) => f.op), ['pull']);
    await endB();
    // Tab B may have pulled the save itself; an edit after that is a later edit, not a concurrent one.
    const pulledByB = library.get('shared').body.name === 'Edit there';
    library.set('shared', graphic('shared', 'Edit here', await now()));
    await syncA();
    if (pulledByB) assert.equal(cloud.get('shared').body.name, 'Edit here', 'an edit of the pulled version is pushed');
    else {
      assert.ok(names(library).includes('Edit here (conflicted copy)'), `this device's edit is kept: ${names(library)}`);
      assert.equal(library.get('shared').body.name, 'Edit there', 'the cloud wins as canonical');
    }
  });

  test(`a conflicted copy tab A could not write survives tab B's pass held ${hold}`, async () => {
    const { library, cloud, syncA, endB } = await twoTabs(hold);
    library.set('shared', graphic('shared', 'Edit here', await now()));
    cloud.set('shared', graphic('shared', 'Edit there', await now()));
    const a = await syncA((here) => {
      const put = here.put.bind(here);
      here.put = (record, over) => (record.id === 'shared' ? put(record, over) : Promise.reject(new Error('The library refused the write.')));
    });
    assert.deepEqual(Array.from(a.failures, (f) => f.op), ['conflict-copy']);
    await endB();
    await syncA();
    await syncA();
    assert.deepEqual(names(library).filter((n) => n.startsWith('Edit')), ['Edit here (conflicted copy)', 'Edit there']);
    assert.equal(library.get('shared').body.name, 'Edit there', 'the cloud wins as canonical');
  });
}

const copies = (rows) => names(rows).filter((n) => n.includes('(conflicted copy)'));

test('an edit after tab A pushed the last one is pushed by tab B, not copied (#3374)', async () => {
  // Tab B has read the meta, which still names the version before both edits.
  const { library, cloud, syncA, endB } = await twoTabs('after it lists the library');
  library.set('shared', graphic('shared', 'Before publishing', await now()));
  await syncA();
  library.set('shared', graphic('shared', 'Published', await now()));
  await endB();
  await syncA();
  assert.deepEqual(copies(library), []);
  assert.equal(library.get('shared').body.name, 'Published');
  assert.equal(cloud.get('shared').body.name, 'Published');
});

test('an edit made before tab B listed the library beats the older version tab A pushed (#3374)', async () => {
  const storage = new Map(), library = new Map(), cloud = new Map();
  const A = tab(storage), B = tab(storage);
  library.set('shared', graphic('shared', 'Shared', await now()));
  await A.runSync(access(library), access(cloud, { cloud: true }));
  library.set('shared', graphic('shared', 'Before publishing', await now()));
  // Tab A's push lands while tab B, which lists the published version, waits for the cloud's list.
  const here = access(library), aThere = access(cloud, { cloud: true });
  let releaseA;
  const reachedPut = new Promise((reached) => { aThere.onPut = () => { reached(); return new Promise((done) => (releaseA = done)); }; });
  const passA = A.runSync(access(library), aThere);
  await reachedPut;
  library.set('shared', graphic('shared', 'Published', await now()));
  here.onList[1] = async () => { releaseA(); await passA; };
  const b = await B.runSync(here, access(cloud, { cloud: true }));
  assert.equal(b.conflicts, 0);
  assert.deepEqual(copies(library), []);
  assert.equal(library.get('shared').body.name, 'Published');
  assert.equal(cloud.get('shared').body.name, 'Published');
});

test('tab B never puts a new record\'s first version back over the one tab A pushed since (#3374)', async () => {
  const storage = new Map(), library = new Map([graphic('new', 'First', await now())].map((r) => [r.id, r])), cloud = new Map();
  const A = tab(storage), B = tab(storage), there = access(cloud, { cloud: true });
  there.onList[1] = async () => {
    await A.runSync(access(library), access(cloud, { cloud: true }));
    library.set('new', graphic('new', 'Second', await now()));
    await A.runSync(access(library), access(cloud, { cloud: true }));
  };
  const b = await B.runSync(access(library), there);
  assert.equal(cloud.get('new').body.name, 'Second');
  assert.equal(b.failures.length, 0);
  // Tab B's meta, written last, still lets the next edit through once the notes of what was pushed are gone.
  for (const key of [...storage.keys()]) if (key.startsWith('spx-gfx-sync-sent')) storage.delete(key);
  library.set('new', graphic('new', 'Third', await now()));
  await A.runSync(access(library), access(cloud, { cloud: true }));
  assert.deepEqual(copies(library), []);
  assert.equal(cloud.get('new').body.name, 'Third');
});

test('a save made on another device is still a conflict after this browser\'s own push (#3374)', async () => {
  const { library, cloud, syncA, endB } = await twoTabs('after it lists the library');
  library.set('shared', graphic('shared', 'Pushed here', await now()));
  await syncA();
  cloud.set('shared', graphic('shared', 'Edit there', await now()));
  library.set('shared', graphic('shared', 'Edit here', await now()));
  await endB();
  await syncA();
  assert.deepEqual(copies(library), ['Edit here (conflicted copy)']);
  assert.equal(library.get('shared').body.name, 'Edit there', 'the cloud wins as canonical');
});

test('an edit dated before this browser\'s last push, its clock corrected since, still goes up (#3374)', async () => {
  const storage = new Map(), cloud = new Map(), A = tab(storage);
  const library = new Map([graphic('g', 'Clock an hour fast', new Date(Date.now() + 3_600_000).toISOString())].map((r) => [r.id, r]));
  const pass = () => A.runSync(access(library), access(cloud, { cloud: true }));
  await pass();
  await pass();
  library.set('g', graphic('g', 'Clock corrected', await now()));
  await pass();
  assert.equal(cloud.get('g').body.name, 'Clock corrected');
});

test('a version from a device whose clock runs ahead is not pushed over the edit tab A sent (#3374)', async () => {
  const { library, cloud, syncA, endB } = await twoTabs('after it lists the library');
  await endB();
  cloud.set('shared', graphic('shared', 'From a fast clock', new Date(Date.now() + 3_600_000).toISOString()));
  await syncA();
  // One tab lists the pulled version, and the other pushes the next edit, dated before it, meanwhile.
  await syncA((here) => (here.onList[1] = async () => {
    library.set('shared', graphic('shared', 'Edit here', await now()));
    await syncA();
  }));
  assert.equal(cloud.get('shared').body.name, 'Edit here');
  assert.equal(library.get('shared').body.name, 'Edit here');
  assert.deepEqual(copies(library), []);
});

test('a pushed edit another tab wrote its older library over comes back from the cloud (#3374)', async () => {
  const { library, cloud, syncA, endB } = await twoTabs('after it lists the library');
  const older = library.get('shared');
  library.set('shared', graphic('shared', 'Pushed', await now()));
  await syncA();
  library.set('shared', older);
  await endB();
  assert.equal(library.get('shared').body.name, 'Pushed');
  assert.equal(cloud.get('shared').body.name, 'Pushed');
});

test('an edit made during a pass does not hold back the push of the one before it (#3374)', async () => {
  const storage = new Map(), cloud = new Map(), A = tab(storage);
  const library = new Map([graphic('a', 'A0', await now()), graphic('g', 'G0', await now())].map((r) => [r.id, r]));
  await A.runSync(access(library), access(cloud, { cloud: true }));
  library.set('a', graphic('a', 'A1', await now()));
  library.set('g', graphic('g', 'G1', await now()));
  const there = access(cloud, { cloud: true });
  let edited = false;
  there.onPut = async () => {
    if (edited) return;
    edited = true;
    library.set('g', graphic('g', 'G2', await now()));
  };
  await A.runSync(access(library), there);
  assert.equal(cloud.get('g').body.name, 'G1');
  await A.runSync(access(library), access(cloud, { cloud: true }));
  assert.equal(cloud.get('g').body.name, 'G2');
  assert.deepEqual(copies(library), []);
});

test('an edit after the cloud refused one tab\'s push still counts as this browser\'s own', async () => {
  const storage = new Map(), library = new Map(), cloud = new Map();
  const A = tab(storage), B = tab(storage);
  const pass = (which, there = access(cloud, { cloud: true })) => which.runSync(access(library), there);
  library.set('shared', graphic('shared', 'Shared', await now()));
  await pass(A);
  // Both tabs push at once: tab A's push lands first, so the cloud refuses tab B's.
  library.set('shared', graphic('shared', 'One', await now()));
  const bThere = access(cloud, { cloud: true });
  bThere.onList[1] = async () => {
    await pass(A);
    library.set('shared', graphic('shared', 'Two', await now()));
    await pass(A);
  };
  assert.equal((await pass(B, bThere)).stale, 1);
  // Tab A's push of the next edit lands while tab B, which lists the one after it, waits for the cloud.
  library.set('shared', graphic('shared', 'Three', await now()));
  const aThere = access(cloud, { cloud: true });
  let releaseA;
  const reachedPut = new Promise((reached) => { aThere.onPut = () => { reached(); return new Promise((done) => (releaseA = done)); }; });
  const passA = pass(A, aThere);
  await reachedPut;
  library.set('shared', graphic('shared', 'Four', await now()));
  const here = access(library);
  here.onList[1] = async () => { releaseA(); await passA; };
  assert.equal((await B.runSync(here, access(cloud, { cloud: true }))).conflicts, 0);
  await pass(A);
  assert.deepEqual(copies(library), []);
  assert.equal(library.get('shared').body.name, 'Four');
  assert.equal(cloud.get('shared').body.name, 'Four');
});

test('an edit of a merge whose push was refused is not taken for this browser\'s own by the other tab', async () => {
  const storage = new Map(), library = new Map(), cloud = new Map();
  const A = tab(storage), key = 'show:p';
  const show = (name, updatedAt) => ({ kind: 'show', id: 'p', updatedAt, deleted: false, body: { id: 'p', name, updatedAt, deleted: false } });
  const bases = new Map();
  const here = () => Object.assign(access(library), {
    keepBase: async (r) => void bases.set(r.id, r),
    readBase: async (_kind, id) => bases.get(id) ?? null,
    mergeConflict: (_base, ours, theirs) => ({ record: show(`${ours.body.name} + ${theirs.body.name}`, new Date().toISOString()), lost: [], gathered: false }),
  });
  const sentVersions = () => Object.keys(JSON.parse(storage.get('spx-gfx-sync-sent@owner') ?? '{}')[key] ?? {});
  library.set('p', show('Shared', await now()));
  await A.runSync(here(), access(cloud, { cloud: true }));
  library.set('p', show('Here', await now()));
  cloud.set('p', show('There', await now()));
  const there = access(cloud, { cloud: true });
  there.refuse = () => true;
  assert.equal((await A.runSync(here(), there)).failures.length, 1);
  assert.equal(library.get('p').body.name, 'Here + There');
  const edited = show('Here + There, edited', await now());
  library.set('p', edited);
  await A.runSync(here(), access(cloud, { cloud: true }));
  assert.equal(cloud.get('p').body.name, 'Here + There, edited');
  assert.ok(!sentVersions().includes(edited.updatedAt), 'it holds a save the other tab may not have seen');
  const next = show('The next edit', await now());
  library.set('p', next);
  await A.runSync(here(), access(cloud, { cloud: true }));
  assert.ok(sentVersions().includes(next.updatedAt), 'once one landed, the next is the browser\'s own');
  // An older build names no such pushes, so each one it still owes may hold a save made elsewhere.
  storage.set('spx-gfx-sync@owner', JSON.stringify({ ...JSON.parse(storage.get('spx-gfx-sync@owner')), pendingPush: [key], pendingJoined: undefined }));
  const owed = show('Owed by an older build', await now());
  library.set('p', owed);
  await A.runSync(here(), access(cloud, { cloud: true }));
  assert.ok(!sentVersions().includes(owed.updatedAt), 'a push an older build owes is not noted');
});

for (const idle of [false, true]) test(`two tabs that push at the same moment both keep their note of it${idle ? ', after a day without a push' : ''}`, async () => {
  const storage = new Map(), library = new Map(), cloud = new Map();
  let late = null;
  const A = tab(storage), B = tab(storage, () => late ?? storage);
  const there = () => access(cloud, { cloud: true });
  library.set('shared', graphic('shared', 'Shared', await now()));
  await A.runSync(access(library), there());
  if (idle) for (const [key, notes] of storage) {
    if (key.startsWith('spx-gfx-sync-sent')) storage.set(key, notes.replace(/":\d+/g, '":1'));
  }
  // Tab A pushes and notes it; tab B, about to push too, has not seen that note when it adds its own.
  library.set('shared', graphic('shared', 'One', await now()));
  const bThere = there();
  bThere.onList[1] = async () => {
    late = new Map(storage);
    await A.runSync(access(library), there());
    library.set('shared', graphic('shared', 'Two', await now()));
    await A.runSync(access(library), there());
  };
  assert.equal((await B.runSync(access(library), bThere)).stale, 1);
  late = null;
  library.set('shared', graphic('shared', 'Three', await now()));
  assert.equal((await B.runSync(access(library), there())).conflicts, 0);
  assert.deepEqual(copies(library), []);
  assert.equal(library.get('shared').body.name, 'Three');
  assert.equal(cloud.get('shared').body.name, 'Three');
});

test('the notes of a tab that pushed nothing for a day are dropped, and another account\'s are left', async () => {
  const storage = new Map(), library = new Map([['g', graphic('g', 'G', await now())]]), cloud = new Map();
  const old = JSON.stringify({ 'graphic:g': { '2020-01-01T00:00:00.000Z': 1 } });
  storage.set('spx-gfx-sync-sent-gone@owner', old);
  storage.set('spx-gfx-sync-sent-gone@other', old);
  await tab(storage).runSync(access(library), access(cloud, { cloud: true }));
  assert.equal(storage.has('spx-gfx-sync-sent-gone@owner'), false);
  assert.equal(storage.has('spx-gfx-sync-sent-gone@other'), true);
});

// ANOTHER TAB BROUGHT THE SAME VERSION (#5159). Two tabs fetch one version saved elsewhere at once; the
// second to store it finds it there. Taken for an edit made here, that owed a clash, and the next real
// edit went into a conflicted copy.

/** `cloud` holds a version of `s` this browser does not have yet. Tab B stands before it writes, having
 *  fetched it, while tab A runs a whole pass and `meanwhile` happens; then B ends. `known`: the browser
 *  held an older version before. `batch`: B writes its pulls in one go. `also`: a second record there. */
async function bothFetch({ known = false, batch = true, meanwhile = () => {}, mine, setUpB = () => {}, deleted = false, also } = {}) {
  const storage = new Map();
  const library = new Map();
  const cloud = new Map();
  if (known) library.set('s', graphic('s', 'First', await now()));
  const A = tab(storage);
  const B = tab(storage);
  await A.runSync(access(library), access(cloud, { cloud: true }));
  if (mine) library.set('s', graphic('s', mine, await now()));
  cloud.set('s', { ...graphic('s', 'Saved elsewhere', await now()), deleted });
  if (also) cloud.set(also, graphic(also, 'Saved elsewhere too', await now()));
  const here = access(library);
  if (!batch) here.putMany = undefined;
  const there = access(cloud, { cloud: true });
  const wrote = [];
  for (const put of ['put', 'putMany'].filter((name) => here[name])) {
    const write = here[put].bind(here);
    here[put] = async (records) => { wrote.push(...[records].flat().map((r) => r.body.name)); return write(records); };
  }
  setUpB(here, there);
  const getMany = there.getMany;
  there.getMany = async (kind, ids) => {
    const rows = await getMany(kind, ids);
    if (kind !== 'graphic') return rows;
    await A.runSync(access(library), access(cloud, { cloud: true }));
    await meanwhile({ library, cloud });
    return rows;
  };
  const result = await B.runSync(here, there);
  const sync = () => B.runSync(access(library), access(cloud, { cloud: true }));
  return { storage, library, cloud, result, wrote, sync, meta: () => JSON.parse(storage.get('spx-gfx-sync@owner')) };
}

for (const known of [false, true]) {
  for (const batch of [true, false]) {
    test(`two tabs fetch one version at once, the record ${known ? 'known' : 'new'} here, pulls written ${batch ? 'in one go' : 'one by one'}: the next edit goes up (#5159)`, async () => {
      const { library, cloud, result, wrote, sync, meta } = await bothFetch({ known, batch });
      assert.equal(result.failures.length, 0, 'the version another tab brought is no failed pull');
      assert.deepEqual([meta().pendingConflict, meta().pendingPull, meta().pendingLocal, meta().pullsOwed], [[], [], {}, false]);
      assert.deepEqual(wrote, [], 'and it is not written again');
      library.set('s', graphic('s', 'The next edit', await now()));
      await sync();
      assert.deepEqual(names(cloud), ['The next edit']);
      assert.deepEqual(names(library), ['The next edit']);
    });
  }
}

test('an edit another tab made of the version both fetched, before this pass writes, is kept (#5159)', async () => {
  const { library, sync, cloud } = await bothFetch({ meanwhile: async ({ library }) => library.set('s', graphic('s', 'Edited at once', await now())) });
  assert.equal(library.get('s').body.name, 'Edited at once', 'not written over');
  await sync();
  assert.ok(names(cloud).some((name) => name.startsWith('Edited at once')), `it reaches the cloud: ${names(cloud)}`);
});

test('an edit another tab stored that this one has not read yet is not written over by the version both fetched (#5159)', async () => {
  let fetched;
  const { library, result } = await bothFetch({
    meanwhile: async ({ library }) => {
      fetched = library.get('s');
      library.set('s', graphic('s', 'Edited in the other tab', await now()));
    },
    // This tab's own copy of the library still holds the version both fetched.
    setUpB: (here) => (here.get = async () => fetched),
  });
  assert.equal(result.failures.length, 0);
  assert.equal(library.get('s').body.name, 'Edited in the other tab');
});

test('a save made on another device after both tabs fetched is still a clash with the next edit here (#5159)', async () => {
  const { library, cloud, sync } = await bothFetch();
  library.set('s', graphic('s', 'Edit here', await now()));
  cloud.set('s', graphic('s', 'Later save elsewhere', await now()));
  await sync();
  assert.deepEqual(names(cloud), ['Edit here (conflicted copy)', 'Later save elsewhere']);
});

test('two tabs that both meet a clash keep the losing edit and owe nothing after (#5159)', async () => {
  const { library, cloud, sync, meta } = await bothFetch({ known: true, mine: 'Edit here' });
  assert.equal(library.get('s').body.name, 'Saved elsewhere');
  assert.ok(names(library).includes('Edit here (conflicted copy)'));
  assert.deepEqual([meta().pendingConflict, meta().pendingPull], [[], []]);
  library.set('s', graphic('s', 'The next edit', await now()));
  await sync();
  assert.equal(cloud.get('s').body.name, 'The next edit');
});

test('another version than the one this tab fetched is still owed, and so is only that record (#5159)', async () => {
  const { result, meta } = await bothFetch({ meanwhile: async ({ library }) => library.set('s', graphic('s', 'Another version', await now())) });
  assert.deepEqual(Array.from(result.failures, (f) => f.op), ['pull']);
  assert.deepEqual([meta().pendingConflict, meta().pendingPull], [['graphic:s'], ['graphic:s']]);
});

test('a delete both tabs fetched is no clash (#5159)', async () => {
  const { library, result, meta } = await bothFetch({ known: true, deleted: true });
  assert.equal(library.get('s').deleted, true);
  assert.equal(result.failures.length, 0);
  assert.deepEqual(meta().pendingConflict, []);
});

test('the version with its stored files fetched again is the one compared (#5159)', async () => {
  let later;
  const { result, meta, cloud } = await bothFetch({
    setUpB: (_here, there) => {
      const getMany = there.getMany;
      // Its files are fetched again, and by then the cloud and the other tab hold a later version.
      there.getMany = async (kind, ids) => (await getMany(kind, ids)).map((r) => ({ ...r, body: { ...r.body, stored: true } }));
    },
    meanwhile: async ({ library, cloud }) => {
      later = graphic('s', 'Later version', await now());
      library.set('s', later);
      cloud.set('s', later);
    },
  });
  assert.equal(result.failures.length, 0);
  assert.equal(meta().cloud['graphic:s'], later.updatedAt);
  assert.deepEqual(names(cloud), ['Later version']);
});

test('a library that refuses this tab\'s writes owes only what no other tab brought (#5159)', async () => {
  const { result, meta } = await bothFetch({
    also: 't',
    setUpB: (here) => (here.refusePutMany = true),
    meanwhile: ({ library }) => library.delete('t'),
  });
  assert.deepEqual(Array.from(result.failures, (f) => f.id), ['t']);
  assert.deepEqual([meta().pendingPull, meta().pendingConflict], [['graphic:t'], []]);
});
