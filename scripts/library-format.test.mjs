// guards: src/model/durableStore.ts, src/model/listLimit.ts, src/model/recordStore.ts, src/model/templateSet.ts
//
// Orders of events between tabs that a browser test cannot hold still: a write refused while the next
// one reads, a tab that writes before it has read another tab's edit, a page that closes. Several
// copies of the durable store run over one small IndexedDB, which runs one transaction after another
// and rolls an aborted one back. The same rules in a real browser: e2e/library-format.spec.ts.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const SHOWS = 'spx-gfx-shows';
const tick = () => new Promise((resolve) => setImmediate(resolve));
/** Everything a page does after an event, before the database's next one. */
const page = async () => { for (let i = 0; i < 30; i++) await null; };

// ── One database, shared by every tab ─────────────────────────────────────────
const data = new Map();
/** `refuse`: every put throws. `refusePut(key, value)`: this one does. `aborts(request)`: abort the transaction this request belongs to. */
const faults = { refuse: false, refusePut: null, aborts: null, late: false };
/** A stored value whose file is gone: asking for it fails, and with it the transaction. */
const LOST = Symbol('lost');

class Range {
  constructor(from, to) { this.from = from; this.to = to; }
  has(key) { return key >= this.from && key < this.to; }
}
const waiting = [];
let running = false;
async function runAll() {
  if (running) return;
  running = true;
  while (waiting.length) await waiting.shift()();
  running = false;
}

function transaction() {
  const requests = [];
  let state = 'active', closing = false, values = new Map(data);
  const usable = () => { if (state !== 'active' || closing) throw Object.assign(new Error('The transaction is not active.'), { name: 'TransactionInactiveError' }); };
  const ask = (run) => {
    usable();
    const request = { result: undefined, error: null, readyState: 'pending' };
    requests.push([request, run]);
    return request;
  };
  const named = (key) => [...values.keys()].sort().filter((name) => (key instanceof Range ? key.has(name) : name === key));
  const store = {
    get: (key) => ask(() => {
      if (values.get(key) === LOST) throw Object.assign(new Error('Data lost due to missing file.'), { name: 'NotReadableError' });
      return values.get(key);
    }),
    getKey: (key) => ask(() => named(key)[0]),
    getAll: (key) => ask(() => named(key).map((name) => values.get(name))),
    getAllKeys: (key) => ask(() => named(key)),
    put(value, key) {
      usable();
      if (faults.refuse || faults.refusePut?.(key, value)) throw Object.assign(new Error('No room'), { name: 'QuotaExceededError' });
      // Chromium's limit for one value. The put ends the transaction there and then and tells no request, or
      // (`late`) fails as a request does, whose error event comes before `tx.error` is there. Both were seen.
      if (typeof value === 'string' && value.length * 2 > LIMIT && value.length * (/[\u0100-\uffff]/.test(value) ? 2 : 1) > LIMIT - 40) {
        const why = Object.assign(new Error('The serialized keys and/or value are too large'), { name: 'UnknownError' });
        if (faults.late) return ask(() => { throw why; });
        tx.error = why;
        state = 'aborted';
        return { result: undefined, error: null, readyState: 'pending' };
      }
      return ask(() => { values.set(key, value); });
    },
    delete: (key) => ask(() => { for (const name of named(key)) values.delete(name); }),
    openCursor() {
      let names;
      const request = ask(() => { names = [...values.keys()].sort(); return next(); });
      const next = () => {
        const key = names.shift();
        return key === undefined ? null : { key, value: values.get(key), delete: () => values.delete(key), continue: () => { requests.push([request, next]); } };
      };
      return request;
    },
  };
  const tx = {
    error: null, oncomplete: null, onabort: null, onerror: null,
    objectStore: () => store,
    abort() { if (state !== 'active' || closing) throw new Error('InvalidStateError'); state = 'aborted'; },
    commit() { usable(); closing = true; },
  };
  store.transaction = tx;
  waiting.push(async () => {
    values = new Map(data);
    await tick();
    while (requests.length && state === 'active') {
      await tick();
      if (state !== 'active') break;
      const [request, run] = requests.shift();
      request.readyState = 'done';
      try { request.result = run(); }
      catch (error) {
        request.error = error;
        request.onerror?.();
        tx.onerror?.();
        await page();
        tx.error = error;
        state = 'aborted';
        break;
      }
      if (faults.aborts?.(request)) { faults.aborts = null; state = 'aborted'; break; }
      request.onsuccess?.();
      await page();
    }
    if (state === 'aborted') {
      for (const [request] of requests) {
        request.readyState = 'done';
        request.error = Object.assign(new Error('Aborted'), { name: 'AbortError' });
        request.onerror?.();
        await page();
        tx.onerror?.();
      }
      tx.onabort?.();
    } else {
      state = 'done';
      data.clear();
      for (const [key, value] of values) data.set(key, value);
      tx.oncomplete?.();
    }
    await page();
    await tick();
  });
  setImmediate(runAll);
  return tx;
}

const channels = [];
const settings = new Map();
Object.assign(globalThis, {
  IDBKeyRange: { bound: (from, to) => new Range(from, to) },
  indexedDB: { open() { const request = { result: { objectStoreNames: { contains: () => true }, close() {}, transaction } }; setImmediate(() => request.onsuccess()); return request; } },
  localStorage: {
    getItem: (key) => settings.get(key) ?? null, setItem: (key, value) => settings.set(key, value), removeItem: (key) => settings.delete(key),
    key: (at) => [...settings.keys()][at] ?? null, get length() { return settings.size; },
  },
  BroadcastChannel: class {
    constructor() { channels.push(this); }
    postMessage(message) { for (const other of channels) if (other !== this) setImmediate(() => other.onmessage?.({ data: structuredClone(message) })); }
  },
});
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { locks: { request: (_name, _options, run) => run({}) }, storage: { estimate: async () => ({ usage: 0, quota: 1e12 }) } },
});

// ── The tabs ──────────────────────────────────────────────────────────────────
const folder = mkdtempSync(join(tmpdir(), 'library-format-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
const model = fileURLToPath(new URL('../src/model/', import.meta.url));
/** Chromium's limit for one stored value a hundred times smaller, in the code too: a tab here is never let go,
 *  and at the real size they fill the memory. Real sizes are in scripts/list-limit.test.mjs and e2e/library-full.spec.ts. */
const LIMIT = 1_331_692;
async function bundled(name, more = '') {
  const input = join(folder, name);
  writeFileSync(input, `export * from ${JSON.stringify(join(model, 'durableStore.ts'))};\nexport * from ${JSON.stringify(join(model, 'heldRecords.ts'))};\nexport { onReserveCopy } from ${JSON.stringify(join(model, 'accountScope.ts'))};\n${more}`);
  const bundle = await rolldown({ input, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  return output[0].code.replace(/\b133_?169_?152\b/, String(LIMIT));
}
const code = await bundled('entry.ts');
/** The same with the functions that save a set of graphics as a production. */
const setCode = await bundled('set-entry.ts', ['shows', 'library', 'templateSet', 'packets', 'videoProject', 'teamShows', 'rundownHistory'].map((name) => `export * as ${name} from ${JSON.stringify(join(model, `${name}.ts`))};\n`).join(''));

let opened = 0;
/** A tab: its own copy of the store, which has read the library. */
async function tab(source = code) {
  const file = join(folder, `tab-${opened++}.mjs`);
  writeFileSync(file, source);
  const own = globalThis.window = new EventTarget();
  const store = await import(pathToFileURL(file).href);
  await store.hydrateDurableStore();
  const channel = channels.at(-1);
  const list = () => store.readHeld(SHOWS, store.durable.getItem(SHOWS) ?? '[]');
  return {
    store, channel, list,
    shows: () => Object.fromEntries(list().map((record) => [record.id, record.name])),
    deafen: () => { channel.onmessage = null; },
    close: () => own.dispatchEvent(new Event('pagehide')),
    showAgain: () => own.dispatchEvent(new Event('pageshow')),
    /** An ordinary edit: this tab's copy of the list, with the change. */
    edit(id, name) {
      const records = list(), record = records.find((r) => r.id === id);
      if (record) record.name = name(record.name);
      else records.push({ id, name: name(''), graphics: [] });
      store.durable.setItem(SHOWS, store.writeHeld(SHOWS, records));
    },
    /** A guarded edit: the change is made again on what is stored. */
    guarded(id, name, options) {
      const read = store.heldReader(SHOWS), records = list(), record = records.find((r) => r.id === id);
      record.name = name(record.name);
      store.rebasedDurableSet(SHOWS, store.writeHeld(SHOWS, records), (current) => {
        const stored = read(current ?? '[]');
        const own = stored.find((r) => r.id === id);
        own.name = name(own.name);
        return { value: store.writeHeld(SHOWS, stored) };
      }, options);
    },
  };
}
const to = (name) => () => name;
const add = (more) => (name) => name + more;
async function settled(...tabs) {
  for (let i = 0; i < 4; i++) {
    for (const each of tabs) await each.store.flushDurableStore();
    for (let n = 0; n < 60; n++) await tick();
  }
}
/** What a tab opened now reads. */
const stored = async () => (await tab()).shows();
const copyOf = (record) => ({ ...record, id: `copy-${record.id}` });

beforeEach(() => {
  data.clear();
  settings.clear();
  channels.length = 0;
  Object.assign(faults, { refuse: false, refusePut: null, aborts: null, late: false });
  data.set('__migrated-from-localstorage', 'done');
  data.set(SHOWS, JSON.stringify([{ id: 'x', name: 'X', graphics: [] }, { id: 'y', name: 'Y', graphics: [] }]));
});

for (const form of ['text', 'records']) {
  test(`an undo a newer edit cancels says so, stored as ${form}`, async () => {
    const a = await tab();
    if (form === 'records') await a.store.moveLibrary('records');
    const undo = a.store.conditionalDurableWrite(SHOWS, (current) => ({ value: current }), () => true);
    await page();
    await tick();
    a.edit('x', to('Newer'));
    assert.equal((await undo).error, 'A newer edit arrived. Undo was not saved.');
    await settled(a);
    assert.deepEqual(await stored(), { x: 'Newer', y: 'Y' });
  });

  for (let wait = 0; wait < 8; wait++) {
    test(`a refused edit stays taken back when the next one is saved, ${wait} steps later, stored as ${form}`, async () => {
      const a = await tab();
      if (form === 'records') await a.store.moveLibrary('records');
      faults.refuse = true;
      a.edit('x', to('Refused'));
      faults.refuse = false;
      for (let i = 0; i < wait; i++) await tick();
      a.guarded('y', to('Saved'));
      await settled(a);
      assert.deepEqual(a.shows(), { x: 'X', y: 'Saved' });
      assert.deepEqual(await stored(), a.shows());
    });
  }
}

test('a tab that edits before it has read another tab\'s edit reads it afterwards', async () => {
  const a = await tab();
  await a.store.moveLibrary('records');
  const b = await tab(), hear = a.channel.onmessage;
  a.channel.onmessage = (event) => { hear(event); a.channel.onmessage = hear; a.edit('y', to('From A')); };
  b.edit('x', to('From B'));
  await settled(b, a);
  assert.deepEqual(a.shows(), { x: 'From B', y: 'From A' });
  a.edit('x', add(', then A'));
  await settled(a);
  assert.deepEqual(await stored(), { x: 'From B, then A', y: 'From A' });
});

test('a tab that hears nothing reads what its own save found', async () => {
  const a = await tab();
  await a.store.moveLibrary('records');
  const b = await tab();
  a.deafen();
  b.edit('x', to('From B'));
  await settled(b);
  a.edit('y', to('From A'));
  await settled(a);
  assert.deepEqual(a.shows(), { x: 'From B', y: 'From A' });
});

test('two edits by a tab still on the text both reach the records, in order', async () => {
  const a = await tab(), b = await tab();
  b.deafen();
  await a.store.moveLibrary('records');
  b.edit('x', to('First'));
  b.guarded('x', add(' and second'));
  await settled(b);
  assert.deepEqual(b.shows(), { x: 'First and second', y: 'Y' });
  assert.deepEqual(await stored(), b.shows());
  assert.ok(b.store.libraryStoredByRecord(), 'the tab follows the new form');
  // The text it stored on the way is its own, and no older build's.
  const next = await tab();
  await next.store.settleLibrary(copyOf);
  await settled(next);
  assert.deepEqual(next.shows(), b.shows());
});

test('an edit by a tab still on the text that finds no room takes back only itself', async () => {
  const a = await tab(), b = await tab();
  b.deafen();
  await a.store.moveLibrary('records');
  a.edit('y', to('From A'));
  await settled(a);
  faults.refuse = true;
  b.edit('x', to('Refused'));
  faults.refuse = false;
  await settled(b);
  assert.deepEqual(b.shows(), { x: 'X', y: 'From A' });
  assert.deepEqual(await stored(), b.shows());
});

test('a page that saves as it closes takes no record from the tabs still open', async () => {
  const a = await tab();
  await a.store.moveLibrary('records');
  const b = await tab();
  a.deafen();
  b.edit('new', to('From B'));
  await settled(b);
  a.close();
  a.edit('y', to('While closing'));
  await settled(a, b);
  const all = { x: 'X', y: 'While closing', new: 'From B' };
  assert.deepEqual(b.shows(), all);
  b.guarded('new', add(', edited'));
  await settled(b);
  assert.deepEqual(b.shows(), { ...all, new: 'From B, edited' });
  assert.deepEqual(await stored(), b.shows());
});

test('a page shown again after it closed keeps what it saved, though the library was converted meanwhile', async () => {
  const a = await tab(), b = await tab();
  b.deafen();
  await b.store.settleLibrary(copyOf);
  await a.store.moveLibrary('records');
  b.close();
  b.edit('x', to('While closing'));
  await settled(b);
  b.showAgain();
  await settled(b);
  b.edit('y', to('Shown again'));
  await settled(b);
  assert.deepEqual(b.shows(), { x: 'While closing', y: 'Shown again' });
  assert.deepEqual(await stored(), b.shows());
});

for (const form of ['text', 'records']) {
  /** Close `a`, whose saves on the way the browser drops, and answer what a tab opened later reads. */
  const dropped = async (a) => {
    const before = new Map(data);
    a.close();
    const note = settings.get('spx-gfx-closing-saves') ?? null;
    a.deafen();
    await settled(a);
    data.clear();
    for (const [key, value] of before) data.set(key, value);
    const next = await tab();
    await settled(next);
    return { note, shows: next.shows() };
  };
  const cueText = { cueCommit: { showId: 'x', cueId: 'c', id: { stream: 's', revision: 1 }, submitted: {}, text: () => ({}) } };

  test(`a guarded edit dropped as the page closes is taken in by the next page, stored as ${form} (#3908)`, async () => {
    const a = await tab();
    if (form === 'records') await a.store.moveLibrary('records');
    a.guarded('x', to('Paused'));
    assert.deepEqual((await dropped(a)).shows, { x: 'Paused', y: 'Y' });
  });

  test(`a cue's text and an edit on top of it leave no closing note, stored as ${form}`, async () => {
    const a = await tab();
    if (form === 'records') await a.store.moveLibrary('records');
    a.guarded('x', to('Typed'), cueText);
    a.guarded('x', add(' and paused'));
    assert.deepEqual(await dropped(a), { note: null, shows: { x: 'X', y: 'Y' } });
  });

  test(`an edit made before a cue's text is noted without that text, stored as ${form}`, async () => {
    const a = await tab();
    if (form === 'records') await a.store.moveLibrary('records');
    a.guarded('x', to('Paused'));
    a.guarded('x', add(' and typed'), cueText);
    assert.deepEqual((await dropped(a)).shows, { x: 'Paused', y: 'Y' });
  });

  for (const edit of ['edit', 'guarded']) test(`a save refused after the page is shown again does not come back at the next start: ${edit}, stored as ${form}`, async () => {
    const a = await tab();
    if (form === 'records') await a.store.moveLibrary('records');
    faults.refuse = true;
    a[edit]('x', to('Refused'));
    a.close();
    assert.equal(settings.has('spx-gfx-closing-saves'), true);
    a.showAgain();
    await settled(a);
    faults.refuse = false;
    assert.deepEqual(a.shows(), { x: 'X', y: 'Y' });
    const next = await tab();
    await settled(next);
    assert.deepEqual(next.shows(), { x: 'X', y: 'Y' });
  });
}

test('a page shown again takes back its own closing note and no other page\'s', async () => {
  const a = await tab(), b = await tab();
  a.guarded('x', to('From A'));
  b.guarded('y', to('From B'));
  b.close();
  a.close();
  a.showAgain();
  assert.deepEqual(Object.keys(JSON.parse(settings.get('spx-gfx-closing-saves')).lists[SHOWS]), ['y']);
  await settled(a, b);
});

test('an account that could not take the workspace over leaves it as it was', async () => {
  const a = await tab();
  await a.store.moveLibrary('records');
  a.edit('x', to('Edited'));
  await settled(a);
  data.set(`${SHOWS}/broken`, '{not a record');
  const b = await tab();
  assert.equal(b.store.durableStoreHealth().unreadable, 1);
  b.deafen();
  a.edit('new', to('From A'));
  await settled(a);
  faults.aborts = (request) => typeof request.result?.continue === 'function';
  assert.equal(await b.store.adoptSignedOutLibrary('account'), false);
  await settled(b);
  assert.equal(data.get(`${SHOWS}/broken`), '{not a record', 'what did not read is kept');
  const c = await tab();
  await c.store.settleLibrary(copyOf);
  await settled(c);
  assert.deepEqual(c.shows(), { x: 'Edited', y: 'Y', new: 'From A' });
});

test('an index that does not read costs no record', async () => {
  const a = await tab();
  await a.store.moveLibrary('records');
  data.set(`${SHOWS}//index`, '{"v":1,"t":');
  const b = await tab();
  assert.equal(b.store.durableStoreHealth().degraded, null);
  assert.deepEqual(b.shows(), { x: 'X', y: 'Y' });
  b.edit('x', to('Edited'));
  await settled(b);
  assert.deepEqual(await stored(), { x: 'Edited', y: 'Y' });
});

test('a conversion stops between two lists once something may be on air', async () => {
  data.set('spx-gfx-graphics', JSON.stringify([{ id: 'g', name: 'G' }]));
  const a = await tab();
  let asked = 0;
  assert.equal(await a.store.moveLibrary('records', () => ++asked < 4), 'busy');
  assert.equal(data.has('spx-gfx-graphics//index'), true);
  assert.equal(data.has(`${SHOWS}//index`), false);
  assert.deepEqual(await stored(), { x: 'X', y: 'Y' });
  assert.deepEqual(['spx-gfx-graphics', SHOWS].map(a.store.libraryStoredByRecord), [true, false], 'the productions are still one text');
});

const quietly = async (tab) => { await tab.store.settleLibrary(copyOf); await settled(tab); };
/** Three productions with a design each, stored by record, open in `a` and in `b`, which hears nothing. */
async function twoOnRecords() {
  data.set(SHOWS, JSON.stringify(['x', 'y', 'z'].map((id) => ({ id, name: id.toUpperCase(), graphics: [{ id: `${id}-g`, html: `<b>${id}</b>` }] }))));
  const a = await tab();
  await quietly(a);
  assert.equal(await a.store.moveLibrary('records'), 'done');
  const b = await tab();
  await quietly(b);
  b.deafen();
  return [a, b];
}
const back = async (tab) => { const how = await tab.store.moveLibrary('text'); await settled(tab); return how; };
const designs = async () => Object.fromEntries((await tab()).list().map((show) => [show.id, show.graphics.map((g) => g.html)]));
const DESIGNS = { x: ['<b>x</b>'], y: ['<b>y</b>'], z: ['<b>z</b>'] };

// ── A design taken out of a production (#5265) ───────────────────────────────
/** Change a production as an ordinary edit does. */
const change = (tab, id, edit) => {
  const records = tab.list();
  edit(records.find((show) => show.id === id));
  tab.store.durable.setItem(SHOWS, tab.store.writeHeld(SHOWS, records));
};
const takeOut = (tab) => change(tab, 'x', (show) => { show.graphics = show.graphics.filter((g) => g.id !== 'x-2'); });
const partKeys = () => [...data.keys()].filter((key) => key.startsWith(`${SHOWS}/x/`)).sort();
async function withTwoDesigns() {
  const [a, b] = await twoOnRecords();
  change(a, 'x', (show) => { show.graphics.push({ id: 'x-2', html: '<b>two</b>' }); });
  await settled(a);
  const c = await tab();
  await quietly(c);
  c.deafen();
  return [a, c, b];
}

test('a tab that saves as it closes keeps the design another tab has just taken out', async () => {
  const [a, c] = await withTwoDesigns();
  takeOut(a);
  await settled(a);
  c.close();
  c.edit('x', to('X as C closed'));
  await settled(c, a);
  const next = await tab();
  await quietly(next);
  assert.equal(next.store.durableStoreHealth().unreadable, 0);
  assert.deepEqual(next.shows(), { x: 'X as C closed', y: 'Y', z: 'Z' });
  assert.deepEqual(next.list()[0].graphics.map((g) => g.id), ['x-g', 'x-2'], 'as in a library of text: the later save is the production');
  assert.deepEqual(await designs(), { ...DESIGNS, x: ['<b>x</b>', '<b>two</b>'] });
});

test('a design taken out is gone from the disk once a page starts, and nothing else is', async () => {
  const [a] = await withTwoDesigns();
  takeOut(a);
  await settled(a);
  const left = await designs(), before = new Set(data.keys());
  assert.deepEqual(partKeys(), [`${SHOWS}/x/x-2`, `${SHOWS}/x/x-g`]);
  await quietly(await tab());
  assert.deepEqual(partKeys(), [`${SHOWS}/x/x-g`]);
  assert.deepEqual([...before].filter((key) => !data.has(key)), [`${SHOWS}/x/x-2`]);
  assert.deepEqual(await designs(), left);
});

test('a starting page removes no design that another tab stores meanwhile', async () => {
  for (let wait = 0; wait < 30; wait += 2) {
    const [a] = await withTwoDesigns();
    const next = await tab(), sweeping = next.store.settleLibrary(copyOf);
    for (let i = 0; i < wait; i++) await tick();
    change(a, 'x', (show) => { show.graphics.push({ id: 'x-3', html: '<b>three</b>' }); });
    await sweeping;
    await settled(a, next);
    assert.deepEqual((await designs()).x, ['<b>x</b>', '<b>two</b>', '<b>three</b>'], `${wait} steps`);
    data.clear(); settings.clear(); channels.length = 0;
    data.set('__migrated-from-localstorage', 'done');
  }
});

test('a production that does not read is whole again once the account brings it back', async () => {
  const [a] = await withTwoDesigns();
  takeOut(a);
  await settled(a);
  const whole = JSON.stringify(a.list()[0]), named = data.get(`${SHOWS}/x`);
  // As an earlier build could leave it: it names a design that is not stored.
  data.set(`${SHOWS}/x`, JSON.stringify({ ...JSON.parse(named), r: 'closing', g: [['x-g', 'gone'], ['x-2', 'gone']] }));
  data.delete(`${SHOWS}/x/x-2`);
  const next = await tab();
  await quietly(next);
  assert.equal(next.store.durableStoreHealth().unreadable, 1);
  next.store.durable.setItem(SHOWS, next.store.writeHeld(SHOWS, [...next.list(), JSON.parse(whole)]));
  await settled(next);
  assert.deepEqual(await designs(), { ...DESIGNS, x: ['<b>x</b>'] });
  assert.equal((await tab()).store.durableStoreHealth().unreadable, 0);
});

// The index is one value, and a tab that saves as it closes stores the one it knew.
for (const what of ['production', 'design']) {
  test(`a starting page keeps a ${what} that a closing tab's index does not name`, async () => {
    const expected = { x: 'X', y: 'Y as C closed', z: 'Z', ...(what === 'production' ? { n: 'New' } : {}) };
    for (let at = 0; at < 60; at += 3) for (const gap of [0, 6, 40]) {
      const [a, c] = await withTwoDesigns();
      const add = () => what === 'production' ? a.edit('n', to('New')) : change(a, 'x', (show) => { show.graphics.push({ id: 'x-3', html: '<b>three</b>' }); });
      const next = await tab(), sweeping = next.store.settleLibrary(copyOf);
      for (let i = 0; i < at; i++) await tick();
      add();
      for (let i = 0; i < gap; i++) await tick();
      c.close();
      c.edit('y', to('Y as C closed'));
      await sweeping;
      await settled(a, c, next);
      await quietly(await tab());
      const last = await tab();
      assert.deepEqual(last.shows(), expected, `${at}, ${gap} steps`);
      assert.equal(last.store.durableStoreHealth().unreadable, 0);
      if (what === 'design') assert.deepEqual((await designs()).x, ['<b>x</b>', '<b>two</b>', '<b>three</b>'], `${at}, ${gap} steps`);
      data.clear(); settings.clear(); channels.length = 0;
      data.set('__migrated-from-localstorage', 'done');
    }
  });
}

test('while a production does not read, no design is removed', async () => {
  const [a] = await withTwoDesigns();
  takeOut(a);
  await settled(a);
  data.set(`${SHOWS}/y`, '{not a record');
  await quietly(await tab());
  assert.deepEqual(partKeys(), [`${SHOWS}/x/x-2`, `${SHOWS}/x/x-g`]);
});

// ── The way back to one text ─────────────────────────────────────────────────
for (const how of ['edit', 'guarded']) {
  test(`a tab that saves as it closes, after another wrote the library back, costs nothing: ${how}`, async () => {
    const [a, b] = await twoOnRecords();
    assert.equal(await back(a), 'done');
    a.edit('y', to('Y in the text'));
    await settled(a);
    b.close();
    b[how]('x', to('X as B closed'));
    await settled(b, a);
    const all = { x: 'X as B closed', y: 'Y in the text', z: 'Z' };
    a.edit('z', to('Z after'));
    await settled(a);
    assert.deepEqual(a.shows(), { ...all, z: 'Z after' });
    assert.deepEqual(await stored(), { ...all, z: 'Z after' });
    // Asked again, as at the next visit to Home.
    assert.equal(await back(a), how === 'edit' ? 'done' : null);
    assert.equal(data.has(`${SHOWS}//index`), false);
    assert.deepEqual(await stored(), { ...all, z: 'Z after' });
    assert.deepEqual(await designs(), DESIGNS);
    assert.deepEqual(JSON.parse(data.get(SHOWS)).map((show) => show.id).sort(), ['x', 'y', 'z']);
  });
}

test('the same, with no edit by the open tab before the library is written back again', async () => {
  const [a, b] = await twoOnRecords();
  await back(a);
  a.edit('y', to('Y in the text'));
  await settled(a);
  b.close();
  b.edit('x', to('X as B closed'));
  await settled(b, a);
  assert.equal(await back(a), 'done');
  assert.deepEqual(await stored(), { x: 'X as B closed', y: 'Y in the text', z: 'Z' });
  assert.deepEqual(await designs(), DESIGNS);
});

test('the same, when the closing tab saved in the middle of a second conversion', async () => {
  const [a, b] = await twoOnRecords();
  await back(a);
  a.edit('y', to('Y in the text'));
  await settled(a);
  // Refused after its first copy: some records are the new ones, some still from before.
  let puts = 0;
  faults.refusePut = (key) => key.startsWith(`${SHOWS}/`) && ++puts > 2;
  assert.equal(await a.store.moveLibrary('records'), 'no-room');
  faults.refusePut = null;
  b.close();
  b.edit('x', to('X as B closed'));
  await settled(b, a);
  const next = await tab();
  await quietly(next);
  assert.deepEqual(next.shows(), { x: 'X as B closed', y: 'Y in the text', z: 'Z' });
  assert.deepEqual(await designs(), DESIGNS);
});

test('the same record edited in the text and by the closing tab is kept twice, and once only', async () => {
  const [a, b] = await twoOnRecords();
  await back(a);
  a.edit('x', to('X in the text'));
  await settled(a);
  b.close();
  b.edit('x', to('X as B closed'));
  await settled(b, a);
  assert.equal(await back(a), 'done');
  const all = { x: 'X as B closed', 'copy-x': 'X in the text', y: 'Y', z: 'Z' };
  assert.deepEqual(await stored(), all);
  await a.store.moveLibrary('records');
  assert.equal(await back(a), 'done');
  assert.deepEqual(await stored(), all);
});

test('there and back again, with an edit in each form, keeps every edit and no leftover', async () => {
  const [a] = await twoOnRecords();
  for (let round = 0; round < 3; round++) {
    a.edit('x', add(` r${round}`));
    a.edit(`new${round}`, to(`New ${round}`));
    await settled(a);
    assert.equal(await back(a), 'done');
    a.edit('y', add(` t${round}`));
    await settled(a);
    assert.equal(await a.store.moveLibrary('records'), 'done');
  }
  const all = { x: 'X r0 r1 r2', y: 'Y t0 t1 t2', z: 'Z', new0: 'New 0', new1: 'New 1', new2: 'New 2' };
  assert.deepEqual(a.shows(), all);
  assert.deepEqual(await stored(), all);
  a.store.durable.setItem(SHOWS, a.store.writeHeld(SHOWS, a.list().filter((show) => show.id !== 'z')));
  await settled(a);
  await back(a);
  await a.store.moveLibrary('records');
  assert.deepEqual([...data.keys()].filter((key) => key.startsWith(`${SHOWS}/z`)), []);
});

test('what an older build wrote is merged as the library is written back', async () => {
  const [a] = await twoOnRecords();
  a.edit('y', to('Y ours'));
  await settled(a);
  const old = JSON.parse(data.get(SHOWS));
  old.find((show) => show.id === 'x').name = 'X theirs';
  data.set(SHOWS, JSON.stringify(old));
  assert.equal(await back(a), 'done');
  assert.deepEqual(a.shows(), { x: 'X theirs', y: 'Y ours', z: 'Z' });
  assert.deepEqual(await stored(), a.shows());
});

for (const added of [false, true]) test(`what a write back merged is still there when a tab closes after it: ${added ? 'a new record' : 'an edit'}`, async () => {
  const [a, b] = await twoOnRecords();
  const old = JSON.parse(data.get(SHOWS));
  if (added) old.push({ id: 'n', name: 'Theirs', graphics: [] });
  else old.find((show) => show.id === 'y').name = 'Theirs';
  data.set(SHOWS, JSON.stringify(old));
  assert.equal(await back(a), 'done');
  b.close();
  b.edit('x', to('X as B closed'));
  await settled(b, a);
  const all = { x: 'X as B closed', y: added ? 'Y' : 'Theirs', z: 'Z', ...(added ? { n: 'Theirs' } : {}) };
  assert.deepEqual(await stored(), all);
  assert.equal(await back(a), 'done');
  assert.deepEqual(await stored(), all);
});

test('two tabs that close one after the other, each after a write back, cost nothing', async () => {
  const [a, b] = await twoOnRecords(), c = await tab();
  await quietly(c);
  c.deafen();
  await back(a);
  a.edit('y', to('Y in the text'));
  await settled(a);
  b.close();
  b.edit('x', to('X as B closed'));
  await settled(b, a);
  await back(a);
  c.close();
  c.edit('z', to('Z as C closed'));
  await settled(c, a);
  const all = { x: 'X as B closed', y: 'Y in the text', z: 'Z as C closed' };
  assert.deepEqual(await stored(), all);
  assert.equal(await back(a), 'done');
  assert.deepEqual(await stored(), all);
});

for (const how of ['edit', 'guarded', 'undo']) test(`an edit made in the text is on screen again once its tab finds records: ${how}`, async () => {
  const [a, b] = await twoOnRecords();
  await back(a);
  a.edit('y', to('Y in the text'));
  await settled(a);
  settings.clear();
  b.close();
  const note = settings.get('spx-gfx-closing-saves');
  b.edit('x', to('X as B closed'));
  settings.delete('spx-gfx-closing-saves');
  await settled(b);
  assert.equal(note, undefined);
  if (how === 'undo') await a.store.conditionalDurableWrite(SHOWS, (current) => ({ value: current }), () => true);
  else a[how]('z', to('Z after'));
  await settled(a);
  assert.deepEqual(a.shows(), { x: 'X as B closed', y: 'Y in the text', z: how === 'undo' ? 'Z' : 'Z after' });
  a.edit('y', add(', again'));
  await settled(a);
  assert.deepEqual(await stored(), { ...a.shows(), y: 'Y in the text, again' });
});

test('a text that cannot be merged is not written over', async () => {
  const [a] = await twoOnRecords();
  data.set(SHOWS, '[{"id":"x","na');
  assert.equal(await back(a), 'cannot');
  assert.equal(data.get(SHOWS), '[{"id":"x","na');
  assert.deepEqual(await stored(), { x: 'X', y: 'Y', z: 'Z' });
});

test('a record that does not read keeps its list as it is, and holds up no other', async () => {
  data.set('spx-gfx-looks', JSON.stringify([{ id: 'l', name: 'L' }]));
  const [a] = await twoOnRecords();
  data.set(`${SHOWS}/y`, '{not a record');
  const b = await tab();
  await quietly(b);
  assert.equal(await back(b), 'cannot');
  assert.equal(data.get(`${SHOWS}/y`), '{not a record');
  assert.equal(data.has('spx-gfx-looks//index'), false, 'the looks went back');
  assert.equal(b.store.libraryStoredByRecord('spx-gfx-looks'), false);
  // Set aside because its name was used again, it stays there and back.
  b.edit('y', to('Made again'));
  await settled(b);
  const aside = `${SHOWS}//unread/y`;
  assert.equal(data.get(aside), '{not a record');
  const c = await tab();
  await quietly(c);
  assert.equal(await back(c), 'done');
  assert.equal(await c.store.moveLibrary('records'), 'done');
  assert.equal(data.get(aside), '{not a record');
  await settled(a);
});

test('a write back that is refused leaves the records, and is made later', async () => {
  const [a] = await twoOnRecords();
  faults.refusePut = (key) => key === SHOWS;
  assert.equal(await back(a), 'no-room');
  faults.refusePut = null;
  a.edit('x', to('Edited'));
  await settled(a);
  assert.equal(await back(a), 'done');
  assert.deepEqual(await stored(), { x: 'Edited', y: 'Y', z: 'Z' });
});

for (let wait = 0; wait < 40; wait += 3) test(`a workspace taken over ${wait} steps into a conversion leaves nothing under its old name`, async () => {
  const a = await tab();
  await quietly(a);
  const converting = a.store.moveLibrary('records');
  for (let i = 0; i < wait; i++) await tick();
  assert.equal(await a.store.adoptSignedOutLibrary('someone'), true);
  await converting;
  a.edit('x', to('Afterwards'));
  await settled(a);
  assert.deepEqual([...data.keys()].filter((key) => key === SHOWS || key.startsWith(`${SHOWS}/`)), []);
  assert.deepEqual(a.shows(), { x: 'Afterwards', y: 'Y' });
  settings.set('spx-gfx-account', 'someone');
  assert.deepEqual(await stored(), { x: 'Afterwards', y: 'Y' });
});

for (let wait = 0; wait < 40; wait += 3) test(`a workspace taken over by one tab ${wait} steps into another's conversion leaves nothing under its old name`, async () => {
  const a = await tab(), c = await tab();
  await quietly(a);
  const converting = c.store.moveLibrary('records');
  for (let i = 0; i < wait; i++) await tick();
  assert.equal(await a.store.adoptSignedOutLibrary('someone'), true);
  await converting;
  await settled(a, c);
  assert.deepEqual([...data.keys()].filter((key) => key === SHOWS || key.startsWith(`${SHOWS}/`)), []);
  settings.set('spx-gfx-account', 'someone');
  assert.deepEqual(await stored(), { x: 'X', y: 'Y' });
});

// ── A set of graphics saved as one production (#5006) ─────────────────────────
const template = (name) => ({ name, type: 'lower-third', html: '', css: '', js: '', assets: [], fields: [], resolution: { width: 1920, height: 1080 }, fps: 50 });
const kit = (tab, name, opts) => tab.store.templateSet.saveTemplateSetToProduction(['One', 'Two', 'Three'].map(template), 'Set', { kind: 'new', name }, undefined, opts);
const names = (tab) => tab.store.shows.loadShows().map((show) => [show.name, show.graphics.length]);
const graphics = (tab) => tab.store.library.loadGraphics().length;

for (const form of ['text', 'records']) {
  const start = async () => {
    data.set('spx-gfx-graphics', '[]');
    const a = await tab(setCode);
    if (form === 'records') await a.store.moveLibrary('records');
    return a;
  };

  test(`a kit is stored whole beside what another tab saved unheard, stored as ${form}`, async () => {
    const a = await start(), b = await tab(setCode);
    a.deafen();
    b.edit('x', to('From B'));
    await settled(b);
    const [first, second] = await Promise.all([kit(a, 'Evening'), kit(b, 'Morning')]);
    await settled(a, b);
    const next = await tab(setCode);
    assert.deepEqual(names(next).sort(), [['Evening', 3], ['From B', 0], ['Morning', 3], ['Y', 0]]);
    for (const show of [first, second]) assert.deepEqual(next.store.shows.loadShows().find((s) => s.id === show.id), JSON.parse(JSON.stringify(show)));
  });

  test(`a refused kit leaves the page and the storage as they were, stored as ${form}`, async () => {
    const a = await start();
    const going = kit(a, 'Evening', { finish: () => { faults.refuse = true; } });
    // The production's own write is the only one refused: the graphics can be taken back.
    const seen = assert.rejects(going, /storage is full[^.]*\.$/);
    while (!faults.refuse) await tick();
    for (let i = 0; i < 6; i++) await tick();
    faults.refuse = false;
    await seen;
    await settled(a);
    const next = await tab(setCode);
    for (const each of [a, next]) assert.deepEqual([names(each), graphics(each)], [[['X', 0], ['Y', 0]], 0]);
  });

  test(`a production edited in the same page while a kit lands keeps the edit, stored as ${form}`, async () => {
    const a = await start(), going = kit(a, 'Evening');
    while (!a.store.hasPendingShowsRebase()) await tick();
    a.edit('x', to('Mine'));
    await going;
    await settled(a);
    const next = await tab(setCode);
    for (const each of [a, next]) assert.deepEqual(names(each), [['Mine', 0], ['Y', 0], ['Evening', 3]]);
  });

  for (const how of ['edit', 'guarded']) {
    test(`a kit refused while the page edits another production (${how}) leaves no graphics, stored as ${form}`, async () => {
      const a = await start(), going = kit(a, 'Evening');
      const seen = assert.rejects(going, /storage is full[^.]*\.$/);
      while (!a.store.hasPendingShowsRebase()) await tick();
      // Refused where the database puts it; what is made behind it finds room.
      faults.refusePut = (key, value) => key.startsWith(SHOWS) && String(value).includes('Evening');
      a[how]('x', to('Mine'));
      await seen;
      await settled(a);
      const next = await tab(setCode);
      for (const each of [a, next]) assert.deepEqual([names(each).filter(([name]) => name === 'Evening'), graphics(each)], [[], 0]);
      assert.deepEqual(names(next), names(a));
    });
  }
}

test('editing paused between the two writes of a kit stores no production, and says what is left', async () => {
  settings.set('spx-gfx-account', 'u1');
  const a = await tab(setCode);
  const going = kit(a, 'Evening');
  a.store.setAccountAuthoringEnabled(false);
  await assert.rejects(going, /^Error: Account editing is paused.* New graphics still in the library: 3\.$/);
  await settled(a);
  const next = await tab(setCode);
  assert.deepEqual([names(next), graphics(next)], [[], 3]);
});

for (const form of ['text', 'records']) {
  for (const labels of [['What about schools?'], ['One', 'Two']]) test(`edits (${labels.length}) another tab stored from this page's closing note are not made again, stored as ${form} (#5032)`, async () => {
    const a = await tab(setCode), other = globalThis.window;
    if (form === 'records') await a.store.moveLibrary('records');
    const mine = a.store.shows.createShowNamed('Mine');
    a.store.shows.addGraphicToShow(mine.id, template('Card'));
    await settled(a);
    const b = await tab(setCode);
    b.deafen();
    b.close();
    // The other tab takes the note in before this page's own save has its turn.
    const { setItem } = localStorage;
    let taken = 0;
    localStorage.setItem = (key, newValue) => {
      setItem(key, newValue);
      if (key !== 'spx-gfx-closing-saves') return;
      taken++;
      other.dispatchEvent(Object.assign(new Event('storage'), { key, newValue }));
    };
    const made = [];
    try {
      const [card] = b.store.shows.loadShows().find((show) => show.id === mine.id).graphics;
      for (const label of labels) {
        made.push(b.store.shows.addShowCue(mine.id, card.id, { label, stagedFrom: { candidateId: label, fields: [], at: '2026-12-29T00:00:00.000Z' } }).cueId);
      }
      await settled(b, a);
    } finally { localStorage.setItem = setItem; }
    assert.ok(taken, 'the page noted its edit');
    const next = await tab(setCode);
    for (const each of [a, b, next]) {
      const cues = each.store.shows.loadShows().find((show) => show.id === mine.id).cues;
      assert.deepEqual(cues.map((cue) => cue.label), ['Card', ...labels]);
      assert.deepEqual(cues.slice(1).map((cue) => cue.id), made);
    }
  });
}

// ── Two tabs that save the same list at once (#5012) ──────────────────────────
const VIDEOS = 'spx-gfx-video-saved';
const put = (key, records) => data.set(key, JSON.stringify(records));
/** What a tab reads of a list, in its order. */
const namesIn = (each, key = SHOWS) => each.store.readHeld(key, each.store.durable.getItem(key) ?? '[]').map((record) => record.name);
/** A plain save of this tab's copy of the list, after `change`. */
const save = (each, key, change) => {
  const { store } = each, records = store.readHeld(key, store.durable.getItem(key) ?? '[]');
  store.durable.setItem(key, store.writeHeld(key, change(records) ?? records));
};
/** Two tabs, of which the second does not hear the first. */
async function twoTabs(form, source) {
  const a = await tab(source);
  if (form === 'records') await a.store.moveLibrary('records');
  const b = await tab(source);
  b.deafen();
  return [a, b];
}

for (const form of ['text', 'records']) {
  test(`two tabs that save at the same moment keep what both changed, stored as ${form}`, async () => {
    const [a, b] = await twoTabs(form);
    a.edit('x', to('From A'));
    b.edit('new', to('From B'));
    await settled(a, b);
    const all = { x: 'From A', y: 'Y', new: 'From B' };
    for (const shows of [a.shows(), b.shows(), await stored()]) assert.deepEqual(shows, all);
  });

  test(`three quick edits of a tab go onto what another tab stored, stored as ${form}`, async () => {
    const [a, b] = await twoTabs(form);
    a.edit('a', to('From A'));
    b.edit('b', to('One'));
    b.edit('b', add(', two'));
    b.edit('y', to('Three'));
    await settled(a, b);
    assert.deepEqual(b.shows(), { x: 'X', y: 'Three', a: 'From A', b: 'One, two' });
    assert.deepEqual(await stored(), b.shows());
  });

  test(`a delete and an edit in two tabs both stand, and of one record the later save wins, stored as ${form}`, async () => {
    const [a, b] = await twoTabs(form);
    a.edit('y', to('From A'));
    a.edit('x', to('From A'));
    await settled(a);
    save(b, SHOWS, (records) => { records.find((r) => r.id === 'x').name = 'Later'; });
    await settled(b);
    assert.deepEqual(await stored(), { x: 'Later', y: 'From A' });
    save(a, SHOWS, (records) => records.filter((r) => r.id !== 'x'));
    await settled(a);
    b.edit('y', to('B again'));
    await settled(b);
    assert.deepEqual(await stored(), { y: 'B again' });
    // An edit of the very record another tab removed brings it back.
    save(a, SHOWS, () => []);
    await settled(a);
    b.edit('y', to('Kept'));
    await settled(b);
    assert.deepEqual(await stored(), { y: 'Kept' });
  });

  test(`a delete goes onto what another tab stored, stored as ${form}`, async () => {
    const [a, b] = await twoTabs(form);
    a.edit('y', to('From A'));
    a.edit('new', to('New'));
    await settled(a);
    save(b, SHOWS, (records) => records.filter((r) => r.id !== 'x'));
    await settled(b);
    for (const shows of [b.shows(), await stored()]) assert.deepEqual(shows, { y: 'From A', new: 'New' });
  });

  test(`a set saved in each of two tabs at once is there twice over, stored as ${form}`, async () => {
    const [a, b] = await twoTabs(form, setCode);
    const [first, second] = [a, b].map((each, i) => each.store.library.createGraphics([1, 2, 3].map((n) => ({ template: template(`${i}-${n}`), name: `${i}-${n}` }))));
    a.store.shows.createShowNamed('Show A');
    b.store.shows.createShowNamed('Show B');
    await settled(a, b);
    const ids = [...first.docs, ...second.docs].map((doc) => doc.id).sort();
    for (const each of [b, await tab(setCode)]) {
      assert.deepEqual(each.store.library.loadGraphics().map((doc) => doc.id).sort(), ids);
      assert.deepEqual(namesIn(each), ['X', 'Y', 'Show A', 'Show B']);
    }
  });

  test(`a new record leaves an old one, stored without today's stamps, to the tab that edits it, stored as ${form}`, async () => {
    put('spx-gfx-graphics', [{ id: 'old', name: 'Old', type: 'custom', template: template('Old') }]);
    const [a, b] = await twoTabs(form, setCode);
    a.edit('x', to('From A'));
    a.store.library.updateGraphic('old', { name: 'From A' });
    await settled(a);
    b.store.shows.createShowNamed('From B');
    b.store.library.createGraphics([{ template: template('New'), name: 'From B' }]);
    await settled(b);
    const next = await tab(setCode);
    assert.deepEqual(namesIn(next), ['From A', 'Y', 'From B']);
    assert.deepEqual(next.store.library.loadGraphics().map((doc) => doc.name), ['From A', 'From B']);
  });

  test(`new records stay where each tab put them, first or last, stored as ${form}`, async () => {
    put(VIDEOS, [{ id: 'v', name: 'V' }]);
    const [a, b] = await twoTabs(form);
    save(a, VIDEOS, (records) => [{ id: 'a', name: 'A' }, ...records]);
    save(b, VIDEOS, (records) => [{ id: 'b', name: 'B' }, ...records]);
    a.edit('a', to('A'));
    b.edit('b', to('B'));
    await settled(a, b);
    const next = await tab();
    assert.deepEqual(namesIn(next, VIDEOS), ['B', 'A', 'V']);
    assert.deepEqual(namesIn(next), ['X', 'Y', 'A', 'B']);
  });

  test(`a refused new record is not carried along by the next save, stored as ${form}`, async () => {
    const [a, b] = await twoTabs(form);
    a.edit('a', to('From A'));
    await settled(a);
    faults.refuse = true;
    b.edit('refused', to('Refused'));
    faults.refuse = false;
    b.edit('y', to('Saved'));
    await settled(b);
    assert.deepEqual(b.shows(), { x: 'X', y: 'Saved', a: 'From A' });
    assert.deepEqual(await stored(), b.shows());
  });
}

test('a tab tells the page of what it found, as another tab\'s save', async () => {
  const [a, b] = await twoTabs('text');
  a.deafen(); // Every tab here speaks to the newest one's window.
  const told = [], win = globalThis.window;
  win.addEventListener('spx-data-changed', (event) => told.push([event.detail?.syncedElsewhere, b.shows().x]));
  a.edit('x', to('From A'));
  await settled(a);
  b.edit('y', to('From B'));
  await settled(b);
  assert.deepEqual(told, [[true, 'From A']]);
});

test('an edit made while a joined save lands never leaves the screen', async () => {
  const [a, b] = await twoTabs('text');
  a.deafen();
  const seen = [];
  globalThis.window.addEventListener('spx-data-changed', () => seen.push(b.shows()));
  a.edit('x', to('From A'));
  await settled(a);
  b.edit('y', to('One'));
  b.edit('y', to('Two'));
  await settled(b);
  assert.deepEqual(seen, [{ x: 'From A', y: 'Two' }]);
  assert.deepEqual(await stored(), seen[0]);
});

test('a library that moves to an account while a joined save lands is on screen as the account has it', async () => {
  const [a, b] = await twoTabs('text');
  a.edit('x', to('From A'));
  await settled(a);
  b.edit('y', to('From B'));
  assert.ok(await b.store.adoptSignedOutLibrary('u1'));
  await settled(b);
  settings.set('spx-gfx-account', 'u1');
  const moved = await stored();
  assert.equal(moved.y, 'From B');
  assert.deepEqual(b.shows(), moved);
});

test('a stored list the browser cannot read back any more is replaced by the next save', async () => {
  const a = await tab(), errors = [];
  globalThis.window.addEventListener('spx-storage-error', (event) => errors.push(event.detail.message));
  data.set(SHOWS, LOST);
  a.edit('x', to('Saved'));
  await settled(a);
  assert.deepEqual([a.shows(), await stored(), errors], [{ x: 'Saved', y: 'Y' }, { x: 'Saved', y: 'Y' }, []]);
  // Two at once: the newest holds both.
  data.set(SHOWS, LOST);
  a.edit('x', to('First'));
  a.edit('y', to('Second'));
  await settled(a);
  for (const shows of [a.shows(), await stored()]) assert.deepEqual(shows, { x: 'First', y: 'Second' });
  // No room either: refused, as ever.
  data.set(SHOWS, LOST);
  faults.refuse = true;
  a.edit('y', to('Refused'));
  await settled(a);
  faults.refuse = false;
  assert.deepEqual(a.shows(), { x: 'First', y: 'Second' });
});

test('a new graphic or production is saved where the stored value is no list of records', async () => {
  for (const [bad, others] of [['{}', []], ['null', []], ['7', []], ['{', []], ['[null,{"id":"x","name":"X","graphics":[]}]', ['X']]]) {
    data.set(SHOWS, bad);
    data.set('spx-gfx-graphics', bad.replace('"graphics":[]', '"type":"custom","template":{"fields":[]}'));
    const a = await tab(setCode);
    assert.equal(a.store.shows.createShowNamedChecked('New').error, null, bad);
    a.store.library.createGraphics([{ template: template('New'), name: 'New' }]);
    a.store.library.purgeOldGraphicTombstones('2020-01-01T00:00:00.000Z');
    await settled(a);
    for (const key of [SHOWS, 'spx-gfx-graphics']) assert.deepEqual(namesIn(await tab(), key), [...others, 'New'], `${key} ${bad}`);
  }
});

test('a joined save the browser has no room for leaves the other tab\'s, and only that', async () => {
  const [a, b] = await twoTabs('text');
  a.edit('x', to('From A'));
  await settled(a);
  // The edit's own text fits; the one with both does not.
  faults.refusePut = (key, value) => key === SHOWS && value.includes('From A') && value.includes('From B');
  b.edit('y', to('From B'));
  await settled(b);
  assert.deepEqual(b.shows(), { x: 'From A', y: 'Y' });
  assert.deepEqual(await stored(), b.shows());
});

for (const [what, raw] of [['text that does not read', '{"id'], ['a value that is no list', '{"a":1}']]) {
  test(`a production is saved over ${what}`, async () => {
    data.set(SHOWS, raw);
    const a = await tab(setCode);
    assert.equal(a.store.shows.upsertShows([oldShow('new')]), null);
    await settled(a);
    assert.deepEqual(JSON.parse(data.get(SHOWS)).map((show) => show.id), ['new']);
    assert.equal(a.store.shows.renameShowChecked('new', 'Named').error, null);
    await settled(a);
    assert.equal(JSON.parse(data.get(SHOWS)).find((show) => show.id === 'new').name, 'Named');
  });
}

test('a list whose records have no ids of their own, or that is gone or unreadable, is stored as the tab has it', async () => {
  const odd = [{ id: 'd', name: '1' }, { id: 'd', name: '2' }, { name: '3' }, { name: '4' }, { id: 'x', name: 'X' }];
  put(SHOWS, odd);
  const [a, b] = await twoTabs('text');
  save(a, SHOWS, (records) => { records[4].name = 'From A'; });
  await settled(a);
  save(b, SHOWS, (records) => { records.push({ id: 'n', name: 'New' }); });
  await settled(b);
  assert.deepEqual(namesIn(await tab()), ['1', '2', '3', '4', 'X', 'New']);
  for (const lost of [undefined, '{', '{}', 7]) {
    if (lost === undefined) data.delete(SHOWS);
    else data.set(SHOWS, lost);
    save(b, SHOWS, (records) => { records[5].name = `After ${lost}`; });
    await settled(b);
    assert.deepEqual(namesIn(await tab()), ['1', '2', '3', '4', 'X', `After ${lost}`]);
  }
});

test('a plain save made on top of a guarded one still under way is refused on screen, and nothing of the other tab is lost', async () => {
  const [a, b] = await twoTabs('text');
  a.edit('a', to('From A'));
  await settled(a);
  b.edit('x', to('Plain'));
  b.guarded('y', to('Guarded'));
  b.edit('x', add(', again'));
  await settled(b);
  assert.deepEqual(b.shows(), { x: 'Plain', y: 'Guarded', a: 'From A' });
  assert.deepEqual(await stored(), b.shows());
});

test('a tab still on the text after a conversion keeps to the text it stored, so no build takes it for an older one\'s', async () => {
  const [a, b] = await twoTabs('text');
  a.edit('x', to('From A'));
  await settled(a);
  await a.store.moveLibrary('records');
  b.edit('y', to('From B'));
  await settled(b);
  assert.deepEqual(b.shows(), { x: 'From A', y: 'From B' });
  const next = await tab();
  await next.store.settleLibrary(copyOf);
  await settled(next);
  assert.deepEqual(next.shows(), b.shows());
});

// ── A press in one tab, on a production another tab has stored since (#5479) ─
const ROWS = [['Ada', 'South', '10'], ['Ben', 'North', '20'], ['Cai', 'East', '30']];
/** Cue `c` shows the first row of the table: a name, a district and a count. `d` shows a note. */
const board = () => ({
  ...oldShow('x'), version: 2, updatedAt: '2026-01-01T00:00:00.000Z',
  graphics: ['1', '2'].map((n) => ({ id: `x${n}`, name: n, template: { ...template(n), fields: [['f0', 'Name'], ['f1', 'District'], ['f2', 'Votes']].map(([field, title]) => ({ field, title, ftype: field === 'f2' ? 'number' : 'textfield', value: '' })) } })),
  cues: [{ id: 'c', sourceId: 'x1', label: 'C', values: { f0: 'Ada', f1: 'South', f2: '10' } }, { id: 'd', sourceId: 'x2', label: 'D', values: { f0: 'Note' } }],
  datasets: [{ id: 't', name: 'Results', kind: 'generic', columns: [['n', 'Name'], ['d', 'District'], ['v', 'Votes']].map(([key, label]) => ({ key, label })),
    rows: ROWS.map(([n, d, v], i) => ({ id: `r${i}`, values: { n, d, v } })) }],
});
const press = (each, votes, cue = 'c') => each.store.shows.updateShowCuesChecked('x', new Map([[cue, { f2: votes }]]), 'figure');
const write = (each, values, cue = 'c') => each.store.shows.updateShowCueChecked('x', cue, { values });
const cuesIn = (each) => Object.fromEntries(each.store.shows.loadShows().find((show) => show.id === 'x').cues.map(({ id, values }) => [id, [values.f0, values.f1, values.f2].filter((v) => v !== undefined).join(' ')]));
const sent = (each) => each.store.shows.loadAllShows().find((show) => show.id === 'x').updatedAt;
/** What the writes of `run` ended in: null, or why each was refused. `queued`: once they are on their way. */
const kept = async (each, run, queued) => {
  const { receipts } = each.store.captureDurableWrites(SHOWS, run);
  queued?.();
  await settled(each);
  return Promise.all(receipts.map((receipt) => receipt.settled));
};

test('the sync can tell a press from typing (#5470)', async () => {
  put(SHOWS, [board(), oldShow('y')]);
  const each = await tab(setCode), told = [];
  globalThis.window.addEventListener('spx-data-changed', (event) => told.push(each.store.changeByPress(event)));
  press(each, '11'); write(each, { f0: 'Adele' }); press(each, '12');
  assert.ok(press(each, '12', 'gone').error !== undefined);
  write(each, { f0: 'Ada' });
  assert.deepEqual(told.slice(0, 3), [true, false, true]);
  assert.equal(told.at(-1), false);
  await settled(each);
});

for (const form of ['text', 'records']) {
  const boards = async () => {
    put(SHOWS, [board(), oldShow('y')]);
    return twoTabs(form, setCode);
  };
  /** Both tabs and one opened now say the same. */
  const all = async (a, b, cues) => {
    await settled(b, a);
    for (const each of [b, a, await tab(setCode)]) assert.deepEqual(cuesIn(each), cues);
  };

  for (const presses of [1, 3]) test(`a name another tab put right stays through ${presses} press(es), stored as ${form}`, async () => {
    const [a, b] = await boards();
    write(a, { f0: 'Adele', f2: '11' });
    await settled(a);
    a.deafen(); // Every tab here speaks to the newest one's window.
    const told = [];
    globalThis.window.addEventListener('spx-data-changed', (event) => told.push(event.detail?.syncedElsewhere));
    const ended = await kept(b, () => { for (let n = 1; n <= presses; n++) press(b, String(11 + n)); }, () => { told.length = 0; });
    assert.deepEqual(ended, Array(presses).fill(null));
    assert.ok(told.includes(false), 'the page is told, and the sync brings it from here');
    const next = await tab(setCode);
    for (const each of [b, next]) assert.deepEqual(cuesIn(each), { c: `Adele South ${11 + presses}`, d: 'Note' });
    assert.ok(sent(next) > sent(a), 'later than the other');
  });

  for (let wait = 0; wait < 40; wait += 3) test(`a press made ${wait} steps after one that met another tab's name keeps it too, stored as ${form}`, async () => {
    const [a, b] = await boards();
    write(a, { f0: 'Adele' });
    await settled(a);
    press(b, '11');
    for (let n = 0; n < wait; n++) await tick();
    press(b, '12');
    await all(a, b, { c: 'Adele South 12', d: 'Note' });
  });

  test(`a press and a name saved at the same moment are both kept, stored as ${form}`, async () => {
    const [a, b] = await boards();
    write(a, { f0: 'Adele' });
    press(b, '11');
    await all(a, b, { c: 'Adele South 11', d: 'Note' });
  });

  for (let wait = 0; wait < 40; wait += 3) test(`two presses ${wait} steps apart leave another cue, a graphic and a design another tab changed, stored as ${form}`, async () => {
    const [a, b] = await boards();
    write(a, { f0: 'Later' }, 'd');
    a.store.shows.addGraphicToShow('x', template('New'));
    a.store.shows.setShowGraphicLayer('x', 'x1', 7);
    await settled(a);
    const design = (each) => JSON.stringify(each.store.shows.loadShows().find((show) => show.id === 'x').graphics);
    const made = design(a);
    press(b, '11');
    for (let n = 0; n < wait; n++) await tick();
    press(b, '12');
    await settled(b, a);
    const next = await tab(setCode);
    for (const each of [b, next]) {
      assert.equal(design(each), made);
      assert.deepEqual([cuesIn(each).c, cuesIn(each).d], ['Ada South 12', 'Later']);
    }
  });

  test(`both change one figure: the later press stands, stored as ${form}`, async () => {
    const [a, b] = await boards();
    press(a, '11');
    await settled(a);
    press(b, '9');
    await all(a, b, { c: 'Ada South 9', d: 'Note' });
  });

  test(`a press stays out of a row another tab chose, and a row chosen here stands, stored as ${form}`, async () => {
    const [a, b] = await boards();
    const chosen = { f0: 'Ben', f1: 'North', f2: '20' };
    a.store.shows.updateShowCuesChecked('x', new Map([['c', chosen]]));
    await settled(a);
    const [refused] = await kept(b, () => press(b, '11'));
    assert.match(refused, /Another row was chosen/);
    await all(a, b, { c: 'Ben North 20', d: 'Note' });
    // And a row chosen here over another one, not heard of, that was chosen there.
    b.deafen();
    a.store.shows.updateShowCuesChecked('x', new Map([['c', { f0: 'Cai', f1: 'East', f2: '30' }]]));
    await settled(a);
    b.store.shows.updateShowCuesChecked('x', new Map([['c', { f0: 'Ada', f1: 'South', f2: '10' }], ['gone', { f0: 'Ada' }]]));
    await all(a, b, { c: 'Ada South 10', d: 'Note' });
  });

  test(`a press into a cue another tab removed is refused and brings nothing back, and of a row the rest is stored, stored as ${form}`, async () => {
    const [a, b] = await boards();
    a.store.shows.removeShowCue('x', 'c');
    await settled(a);
    const [refused] = await kept(b, () => press(b, '11'));
    assert.match(refused, /removed/);
    await all(a, b, { d: 'Note' });
    const [c, e] = await boards();
    c.store.shows.removeShowCue('x', 'c');
    await settled(c);
    assert.deepEqual(await kept(e, () => e.store.shows.updateShowCuesChecked('x', new Map([['c', { f0: 'Ben' }], ['d', { f0: 'Ben' }]]))), [null]);
    await all(c, e, { d: 'Ben' });
  });

  for (const way of ['deleted', 'removed for good']) test(`a press into a production another tab ${way} is refused, stored as ${form}`, async () => {
    const [a, b] = await boards();
    if (way === 'deleted') a.store.shows.deleteShow('x');
    else save(a, SHOWS, (records) => records.filter(({ id }) => id !== 'x'));
    await settled(a);
    const [refused] = await kept(b, () => press(b, '11'));
    assert.match(refused, /removed in another tab/);
    assert.deepEqual((await tab(setCode)).store.shows.loadShows().map((show) => show.id), ['y']);
  });

  test(`a press with no room leaves what the other tab stored, and the next one is kept, stored as ${form}`, async () => {
    const [a, b] = await boards();
    write(a, { f0: 'Adele' });
    await settled(a);
    faults.refuse = true;
    const ended = kept(b, () => press(b, '11'));
    await settled(b);
    faults.refuse = false;
    assert.match((await ended)[0], /full/i);
    assert.deepEqual(cuesIn(b).c, 'Adele South 10');
    press(b, '11');
    await all(a, b, { c: 'Adele South 11', d: 'Note' });
  });

  test(`an ordinary edit right after a press is not refused, stored as ${form}`, async () => {
    const [a, b] = await boards();
    assert.deepEqual(await kept(b, () => { press(b, '11'); b.store.shows.renameShowChecked('x', 'Renamed'); b.store.shows.renameShowChecked('y', 'Too'); }), [null, null, null]);
    await settled(a, b);
    assert.deepEqual(Object.values((await tab(setCode)).shows()), ['Renamed', 'Too']);
    await all(a, b, { c: 'Ada South 11', d: 'Note' });
  });

  test(`an edit of another production on top of a press that met a name leaves the sync to this page, stored as ${form}`, async () => {
    const [a, b] = await boards();
    write(a, { f0: 'Adele' });
    await settled(a);
    a.deafen();
    const told = [];
    globalThis.window.addEventListener('spx-data-changed', (event) => told.push(event.detail?.syncedElsewhere));
    await kept(b, () => { press(b, '11'); b.store.shows.renameShowChecked('y', 'Renamed'); }, () => { told.length = 0; });
    assert.ok(told.includes(false));
    assert.equal(cuesIn(await tab(setCode)).c, 'Adele South 11');
  });

  for (const taken of [true, false]) test(`a press while a typed save is on its way, which is ${taken ? 'taken' : 'refused'}, stored as ${form}`, async () => {
    const [a, b] = await boards();
    const { shows } = b.store;
    const cue = shows.loadShows().find((show) => show.id === 'x').cues[0];
    if (!taken) { write(a, { f1: 'East' }); await settled(a); }
    const typed = b.store.rundownHistory.cueFieldsKey(cue);
    const ended = await kept(b, () => {
      shows.updateShowCueChecked('x', 'c', { label: 'C', note: null, values: { ...cue.values, f0: 'Typed' } }, typed);
      press(b, '11');
    });
    assert.equal(ended[0] === null, taken);
    assert.equal(ended[1], null);
    await all(a, b, { c: taken ? 'Typed South 11' : 'Ada East 11', d: 'Note' });
  });

  for (const now of [9, 7]) test(`a press leaves a design that a closing page's record named in an older revision, which is ${now === 9 ? 'changed again' : 'left alone'} then, stored as ${form}`, async () => {
    const [a, c] = await boards();
    const layer = (each) => each.store.shows.loadShows().find((show) => show.id === 'x').graphics[0].layer;
    a.store.shows.setShowGraphicLayer('x', 'x1', 7);
    await settled(a);
    a.deafen();
    c.close();
    press(c, '11');
    await settled(c);
    settings.delete('spx-gfx-closing-saves'); // No page takes a note in, which would store the record again.
    const b = await tab(setCode);
    b.deafen();
    if (form === 'records') assert.equal(layer(b), 7);
    if (now === 9) a.store.shows.setShowGraphicLayer('x', 'x1', 9);
    await settled(a);
    press(b, '12');
    await settled(b);
    for (const each of [b, await tab(setCode)]) {
      assert.match(cuesIn(each).c, / 12$/);
      if (form === 'records') assert.equal(layer(each), now);
    }
  });

  test(`a press made as the page closes is stored at once, as before, stored as ${form}`, async () => {
    const [, b] = await boards();
    b.close();
    press(b, '11');
    await settled(b);
    assert.equal(cuesIn(await tab(setCode)).c, 'Ada South 11');
  });
}

for (const way of ['records', 'text']) test(`a press from a tab that has not heard the library is now stored as ${way}`, async () => {
  put(SHOWS, [board(), oldShow('y')]);
  const [a, b] = await twoTabs(way === 'text' ? 'records' : 'text', setCode);
  await a.store.moveLibrary(way);
  write(a, { f0: 'Adele' });
  await settled(a);
  press(b, '11');
  press(b, '12');
  await settled(b, a);
  for (const each of [b, a, await tab(setCode)]) assert.equal(cuesIn(each).c, 'Adele South 12');
  const next = await tab(setCode);
  await next.store.settleLibrary(copyOf);
  await settled(next);
  assert.equal(Object.keys(next.shows()).length, 2, 'no copy is made of it');
  assert.equal(cuesIn(next).c, 'Adele South 12');
});

test('a press replaces a stored text the browser cannot read back, as every save does', async () => {
  put(SHOWS, [board(), oldShow('y')]);
  const a = await tab(setCode);
  data.set(SHOWS, LOST);
  press(a, '11');
  await settled(a);
  assert.equal(cuesIn(await tab(setCode)).c, 'Ada South 11');
});

// ── A record an old build stored, beside the one that is saved (#5080) ────────
const LOOKS = 'spx-gfx-looks', PACKETS = 'spx-gfx-packets';
const oldShow = (id) => ({ id, name: id.toUpperCase(), graphics: ['1', '2'].map((n) => ({ id: `${id}${n}`, name: n, template: template(n) })) });
const ask = (list) => [...list, { id: 'q1', type: 'choice', text: 'Who?', options: ['A', 'B'] }];
const oldVideo = (id) => ({ id, name: id.toUpperCase(), updatedAt: '2026-01-01T00:00:00.000Z', project: { kind: 'video', id, name: id, tsx: '' } });
/** The stored text of each record of a list, by id, as a tab opened now holds it. */
const rawIn = async (key) => {
  const { store } = await tab();
  return Object.fromEntries(store.readHeld(key, store.durable.getItem(key) ?? '[]').map((record) => [record.id, record]));
};
const doors = {
  'a delete': ({ shows }) => shows.deleteShow('y'),
  'a duplicate': ({ shows }) => shows.duplicateShowChecked('y'),
  'a replace': ({ shows }) => shows.upsertShow({ ...oldShow('y'), name: 'Pulled', version: 2, updatedAt: '2026-12-01T00:00:00.000Z' }),
  'a move': ({ shows }) => shows.moveShowGraphic('y', 'y1', 1),
  'a layer': ({ shows }) => shows.setShowGraphicLayer('y', 'y1', 5),
  'a link': ({ shows }) => shows.setShowHostedSlug('y', 'slug'),
  'a copy from another library': ({ shows }) => shows.adoptShowChecked(oldShow('other'), new Map()),
  'a guarded save': ({ shows }) => shows.setShowQuestions('y', ask),
};

for (const form of ['text', 'records']) {
  for (const [name, change] of Object.entries(doors)) test(`${name} leaves another tab's change of an old production, stored as ${form}`, async () => {
    put(SHOWS, [oldShow('x'), oldShow('y')]);
    const [a, b] = await twoTabs(form, setCode);
    a.edit('x', to('From A'));
    // A guarded save makes its edit again where the production it edits has moved.
    if (name === 'a guarded save') a.edit('y', to('Y too'));
    await settled(a);
    const before = (await rawIn(SHOWS)).y;
    change(b.store);
    await settled(b);
    const after = await rawIn(SHOWS);
    assert.deepEqual(after.x, { ...oldShow('x'), name: 'From A' });
    if (name === 'a duplicate' || name.startsWith('a copy')) assert.equal(Object.keys(after).length, 3);
    else {
      assert.notDeepEqual(after.y, before, 'the save itself is stored');
      assert.equal(after.y.version, 2, 'in the shape of today');
      assert.ok(after.y.updatedAt);
    }
  });

  test(`a save of a look, a packet or a video leaves another tab's change of an old one, stored as ${form}`, async () => {
    for (const key of [LOOKS, PACKETS]) put(key, ['x', 'y', 'z'].map((id) => ({ id, name: id, graphics: [], brand: {} })));
    put(VIDEOS, ['x', 'y', 'z'].map(oldVideo));
    const [a, b] = await twoTabs(form, setCode);
    for (const key of [LOOKS, PACKETS, VIDEOS]) save(a, key, (records) => { records[0].name = 'From A'; });
    await settled(a);
    const { packets, videoProject } = b.store;
    packets.deleteLook('y');
    packets.createLook('New', {});
    packets.upsertPacket({ id: 'y', name: 'Changed', graphics: [], version: 2, updatedAt: '2026-12-01T00:00:00.000Z' });
    videoProject.deleteSavedVideoProject('y');
    videoProject.upsertSavedVideoProject({ kind: 'video', id: 'new', name: 'New', tsx: '' });
    await settled(b);
    for (const key of [LOOKS, PACKETS, VIDEOS]) {
      const { x, y, z } = await rawIn(key);
      assert.equal(x.name, 'From A', key);
      assert.ok(y.deleted || y.name === 'Changed', key);
      assert.equal('engine' in (z.project ?? {}) || (key !== VIDEOS && 'updatedAt' in z), false, `${key}: one nobody changed stays as it was`);
    }
  });

  test(`a save leaves another tab's change of a production whose cue still shows an answer, stored as ${form}`, async () => {
    const quiz = { ...oldShow('x'), version: 2, updatedAt: '2026-01-01T00:00:00.000Z', questions: [{ id: 'q1', type: 'quiz', text: 'Q', options: ['A', 'B'], correct: 0 }], resultCues: { q1: 'c' }, cues: [{ id: 'c', sourceId: 'x1', label: 'C', values: { f0: 'A' } }] };
    quiz.graphics[0].template = { ...template('1'), fields: [{ field: 'f0', title: 'Correct answer' }] };
    put(SHOWS, [quiz, oldShow('y')]);
    const [a, b] = await twoTabs(form, setCode);
    a.edit('x', to('From A'));
    await settled(a);
    b.store.shows.deleteShow('y');
    await settled(b);
    assert.deepEqual((await rawIn(SHOWS)).x, { ...quiz, name: 'From A' });
    // Its own next edit takes the answer off.
    b.store.shows.renameShowChecked('x', 'Mine');
    await settled(b);
    assert.equal((await rawIn(SHOWS)).x.cues[0].values.f0, '');
    // So do a copy of such a production and one that a sync brings, new here or not.
    put(SHOWS, [quiz]);
    const c = await tab(setCode);
    const { show } = c.store.shows.duplicateShowChecked('x');
    c.store.shows.upsertShows([{ ...quiz, name: 'Pulled' }, { ...quiz, id: 'z' }]);
    await settled(c);
    const after = await rawIn(SHOWS);
    assert.deepEqual(['x', 'z', show.id].map((id) => after[id].cues[0].values.f0), ['', '', '']);
  });

  test(`a save of productions that changes nothing writes nothing, stored as ${form}`, async () => {
    put(SHOWS, [oldShow('x'), oldShow('y')]);
    const [a] = await twoTabs(form, setCode);
    let puts = 0;
    faults.refusePut = (key) => { if (key.startsWith(SHOWS)) puts++; return false; };
    a.store.shows.deleteShow('none');
    a.store.shows.upsertShow(a.store.shows.loadAllShows()[0]);
    await settled(a);
    assert.equal(puts, 0);
  });

  test(`several cues of one graphic are one write, and all of them land or none, stored as ${form} (#5011)`, async () => {
    put(SHOWS, [oldShow('x'), oldShow('y')]);
    const [a] = await twoTabs(form, setCode);
    let puts = 0;
    faults.refusePut = (key) => { if (key.startsWith(SHOWS)) puts++; return false; };
    const seeds = ['One', 'Two', 'Three'].map((label) => ({ label, values: { f0: label } }));
    a.store.shows.addShowCues('x', 'x1', seeds);
    await settled(a);
    // By record: the production and the list of records.
    assert.equal(puts, form === 'text' ? 1 : 2);
    const cues = async () => ((await rawIn(SHOWS)).x.cues ?? []).map((cue) => [cue.sourceId, cue.label, cue.values.f0]);
    const landed = ['One', 'Two', 'Three'].map((label) => ['x1', label, label]);
    assert.deepEqual(await cues(), landed);
    faults.refusePut = null;
    assert.match(a.store.shows.addShowCues('x', 'x1', seeds, 'no such folder').error, /folder/i);
    faults.refuse = true;
    a.store.shows.addShowCues('x', 'x1', seeds);
    await settled(a);
    assert.deepEqual(await cues(), landed);
    assert.equal(a.store.shows.loadShows().find((show) => show.id === 'x').cues.length, 3);
  });

  test(`a closed page's note for an old production is taken in after another one was saved, stored as ${form}`, async () => {
    put(SHOWS, [oldShow('x'), oldShow('y')]);
    const [a, c] = await twoTabs(form, setCode), d = await tab(setCode);
    const before = new Map(data);
    c.edit('x', to('Noted'));
    c.close();
    await settled(c);
    data.clear();
    for (const [key, value] of before) data.set(key, value);
    // The page still open has not taken the note in when it saves, on top of a change it has not heard of.
    a.deafen();
    d.edit('y', to('From D'));
    await settled(d);
    a.store.shows.setShowQuestions('y', ask);
    await settled(a);
    const next = await tab(setCode);
    await settled(next);
    assert.equal((await rawIn(SHOWS)).x.name, 'Noted');
  });

  test(`a purge drops a deleted production without a date, and answers the date it reads as, stored as ${form}`, async () => {
    put(SHOWS, [oldShow('x'), { ...oldShow('y'), deleted: true }]);
    const [a] = await twoTabs(form, setCode);
    assert.deepEqual(a.store.shows.purgeOldShowTombstones('2020-01-01T00:00:00.000Z'), [{ id: 'y', updatedAt: '1970-01-01T00:00:00.000Z' }]);
    await settled(a);
    assert.deepEqual(await rawIn(SHOWS), { x: oldShow('x') });
  });

  test(`an old production behind a team's is carried as it is stored, stored as ${form}`, async () => {
    put(SHOWS, [oldShow('x'), oldShow('y')]);
    const [a] = await twoTabs(form, setCode);
    a.store.teamShows.applyServerTeamShow({ ...oldShow('x'), version: 2, updatedAt: '2026-01-01T00:00:00.000Z', teamId: 't' });
    a.store.shows.moveShowGraphic('y', 'y1', 1);
    await settled(a);
    assert.deepEqual((await rawIn(SHOWS)).x, oldShow('x'));
  });
}

test('a cue edit recovered from an earlier page leaves the other old productions as they are stored', async () => {
  const y = { ...oldShow('y'), cues: [{ id: 'c', sourceId: 'y1', label: 'C', values: {} }] };
  put(SHOWS, [oldShow('x'), y]);
  const a = await tab(setCode), before = { label: 'C', note: null, values: {} };
  const { settled: done } = await a.store.shows.recoverPersonalCueDraft('y', { cueId: 'c', bases: [before], fields: { ...before, label: 'Typed' }, commit: { stream: '00000000-0000-4000-8000-000000000004', revision: 1 } }, () => true);
  await settled(a);
  const after = await rawIn(SHOWS);
  assert.deepEqual([done, after.y.cues[0].label, after.y.version, after.x], [true, 'Typed', 2, oldShow('x')]);
});

test('an older build that deletes an old production is believed after another one was saved', async () => {
  put(SHOWS, [oldShow('x'), oldShow('y')]);
  const [b, a] = await twoTabs('records', setCode);
  b.edit('y', to('From B'));
  await settled(b);
  const text = JSON.parse(data.get(SHOWS));
  a.store.shows.setShowQuestions('y', ask);
  await settled(a);
  put(SHOWS, text.map((show) => (show.id === 'x' ? { ...show, deleted: true, graphics: [], updatedAt: '2026-12-29T00:00:00.000Z' } : show)));
  const next = await tab(setCode);
  await next.store.settleLibrary(copyOf);
  await settled(next);
  const [x] = next.store.shows.loadAllShows();
  assert.equal(x.deleted, true);
});

// ── The reserve copy in localStorage (#5367) ──────────────────────────────────
const NOTES = 'spx-gfx-sync', RESERVE = 'spx-gfx-reserve-sync';
/** Run `start` with a database whose `open` goes as `open` says. */
async function opening(open, start) {
  const real = indexedDB.open;
  indexedDB.open = open;
  try { return await start(); } finally { indexedDB.open = real; }
}
const refuses = () => { const request = { error: new Error('Connection to Indexed Database server lost') }; setImmediate(() => request.onerror()); return request; };

test('a start whose database does not open or never answers is on the reserve copy, and one without a database is not', async () => {
  assert.equal((await tab()).store.onReserveCopy(), false);
  assert.equal((await opening(refuses, () => tab())).store.onReserveCopy(), true);
  assert.equal((await opening(() => ({}), () => tab())).store.onReserveCopy(), true);
  const real = globalThis.indexedDB;
  delete globalThis.indexedDB;
  try { assert.equal((await tab()).store.onReserveCopy(), false); } finally { globalThis.indexedDB = real; }
});

test('on the reserve copy a save with no room says that the library did not open, and advises no deleting (#5406)', async () => {
  const set = localStorage.setItem;
  const refusals = async (start) => {
    const { store } = await start();
    localStorage.setItem = (key, value) => { if (key.startsWith('spx-gfx-')) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); set(key, value); };
    try {
      const at = { updatedAt: '2027-01-01T00:00:00.000Z' };
      store.rebasedDurableSet(SHOWS, '[]', () => ({ value: '[]' }));
      return [
        store.library.upsertGraphics([{ id: 'g', name: 'G', ...at }]), store.shows.upsertShows([{ id: 's', name: 'S', graphics: [], ...at }]),
        store.packets.upsertLooks([{ id: 'l', name: 'L', ...at }]), store.videoProject.upsertSavedVideoRecords([{ id: 'v', name: 'V', ...at }]),
        await store.commitDurableWrites(),
      ];
    } finally { localStorage.setItem = set; }
  };
  for (const words of await refusals(() => opening(refuses, () => tab(setCode)))) {
    assert.match(words, /library did not open.*not lost/);
    assert.doesNotMatch(words, /delete|remove|full/);
  }
  // With no database at all, localStorage is the library, and it is full.
  const real = globalThis.indexedDB;
  delete globalThis.indexedDB;
  try { for (const words of (await refusals(() => tab(setCode))).filter((w) => !/videos/.test(w))) assert.match(words, /storage is full/); } finally { globalThis.indexedDB = real; }
});

test('an edit a closed page noted is in the library once it is taken in, or the wait has an end (#5405)', async () => {
  const a = await tab();
  const noted = () => { a.edit('x', add('!')); a.close(); };
  // The save of the page that goes away never lands: its note is what is left.
  faults.aborts = () => true;
  noted();
  await settled(a);
  assert.ok(settings.has('spx-gfx-closing-saves'));
  const b = await tab();
  assert.equal(b.shows().x, 'X');
  await b.store.closingTaken();
  assert.equal(b.shows().x, 'X!');
  // Another tab holds the database: the pass goes on without it after a start's own limit.
  settings.set('spx-gfx-closing-saves', JSON.stringify({ v: 1, lists: { [SHOWS]: {} } }));
  const c = await tab();
  waiting.unshift(() => new Promise((resolve) => setTimeout(resolve, 5000)));
  const from = Date.now();
  await c.store.closingTaken();
  const waited = Date.now() - from;
  assert.ok(waited > 3000 && waited < 4900, `waited ${waited} ms`);
});

test('a library that moves from localStorage into the database takes its sync notes along, each account its own', async () => {
  data.clear();
  for (const at of ['', '@one', '@two']) {
    settings.set(SHOWS + at, JSON.stringify([{ id: at || 'plain', name: 'N', graphics: [] }]));
    settings.set(RESERVE + at, `reserve${at}`);
  }
  settings.set(`${NOTES}@one`, 'months old');
  settings.set(`${NOTES}@three`, 'another library');
  await tab();
  assert.deepEqual([...settings].sort(), [['spx-gfx-sync', 'reserve'], ['spx-gfx-sync@one', 'reserve@one'], ['spx-gfx-sync@three', 'another library'], ['spx-gfx-sync@two', 'reserve@two']]);
  assert.ok(data.has(`${SHOWS}@two`));
});

test('a move that outlasts the start leaves the page on the reserve, and the database a library with the notes it had then', async () => {
  data.clear();
  settings.set(SHOWS, JSON.stringify([{ id: 'a', name: 'A', graphics: [] }]));
  settings.set(RESERVE, 'then');
  const slow = (_stores, mode) => {
    if (mode === 'readwrite') waiting.push(() => new Promise((resolve) => setTimeout(resolve, 4500)));
    return transaction();
  };
  const open = () => { const request = { result: { objectStoreNames: { contains: () => true }, close() {}, transaction: slow } }; setImmediate(() => request.onsuccess()); return request; };
  const page = await opening(open, () => tab());
  assert.equal(page.store.onReserveCopy(), true);
  settings.set(RESERVE, 'later');
  page.edit('a', to('Edited on the reserve'));
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.deepEqual([settings.get(NOTES), settings.get(RESERVE)], ['then', 'later']);
  assert.deepEqual(await stored(), { a: 'A' });
  assert.equal(JSON.parse(settings.get(SHOWS))[0].name, 'Edited on the reserve');
});

test('notes that find no room before the library moves are written once it has', async () => {
  data.clear();
  settings.set(SHOWS, '[]');
  settings.set(RESERVE, 'reserve');
  const set = localStorage.setItem;
  localStorage.setItem = (key, value) => { if (settings.has(SHOWS)) throw new Error('QuotaExceededError'); set(key, value); };
  try { await tab(); } finally { localStorage.setItem = set; }
  assert.deepEqual([...settings], [[NOTES, 'reserve']]);
});

test('a database that has its library leaves the notes of both copies alone', async () => {
  settings.set(NOTES, 'library');
  settings.set(RESERVE, 'reserve');
  await tab();
  assert.deepEqual([...settings], [[NOTES, 'library'], [RESERVE, 'reserve']]);
});

// ── One stored text has a limit in Chromium (#5493) ───────────────────────────
const FULL = /^This browser can't hold more productions\. This change was not saved, everything before it was\./;
const PLAIN = 'Your work could not be saved to browser storage.';
const much = (letter) => letter.repeat(35e4);
/** `name` on a record, whichever path saves it. Twice 350,000 characters is too much once one is a dash. */
const grow = (t, id, name) => t.edit(id, to(name));

for (const [late, how] of [[false, ''], [true, ', told a moment later']]) {
  test(`a list too large for one value is refused in words that say so, and keeps everything from before${how}`, async () => {
    faults.late = late;
    const a = await tab();
    grow(a, 'x', `–${much('A')}`);
    assert.equal(await a.store.commitDurableWrites(), null);
    grow(a, 'y', much('B'));
    assert.match(await a.store.commitDurableWrites(), FULL);
    await settled(a);
    assert.equal(a.shows().y, 'Y');
    assert.equal((await stored()).x.length, 35e4 + 1);
    a.edit('y', to('Y2'));
    assert.equal(await a.store.commitDurableWrites(), null, 'a small edit still fits');
    a.store.durable.setItem(SHOWS, a.store.writeHeld(SHOWS, a.list().filter((r) => r.id !== 'x')));
    assert.equal(await a.store.commitDurableWrites(), null, 'and so does a deletion');
    grow(a, 'y', `–${much('B')}`);
    assert.equal(await a.store.commitDurableWrites(), null, 'which makes room');
  });

  test(`a save joined with another tab's is refused in the same words${how}`, async () => {
    faults.late = late;
    const a = await tab(), b = await tab();
    b.deafen();
    grow(a, 'x', `–${much('A')}`);
    await settled(a);
    grow(b, 'y', much('B'));
    assert.match(await b.store.commitDurableWrites(), FULL);
    assert.equal((await stored()).x.length, 35e4 + 1);
    // The same for a press, which is made again on what the other tab stored (#5479). Its own refusal keeps its words.
    const again = (onto) => b.store.durable.setItem(SHOWS, b.store.writeHeld(SHOWS, b.list().map((r) => (r.id === 'y' ? { ...r, name: 'Y2' } : r))), undefined, onto);
    await settled(b);
    grow(a, 'z', 'Z2');
    await settled(a);
    again((found) => { const list = JSON.parse(found); list.find((r) => r.id === 'y').name = much('B'); return { value: JSON.stringify(list) }; });
    assert.match(await b.store.commitDurableWrites(), FULL);
    await settled(b);
    grow(a, 'z', 'Z3');
    await settled(a);
    again(() => ({ refused: 'Gone.' }));
    assert.equal(await b.store.commitDurableWrites(), 'Gone.');
    assert.equal((await stored()).x.length, 35e4 + 1);
  });

  test(`a guarded edit, an undo and an edit of a list written back as text are refused in the same words${how}`, async () => {
    faults.late = late;
    const a = await tab();
    grow(a, 'x', `–${much('A')}`);
    await settled(a);
    a.guarded('y', to(much('B')));
    assert.match(await a.store.commitDurableWrites(), FULL);
    await settled(a);
    assert.equal(a.shows().y, 'Y');
    const undo = await a.store.conditionalDurableWrite(SHOWS, () => ({ value: a.store.writeHeld(SHOWS, a.list().map((r) => (r.id === 'y' ? { ...r, name: much('B') } : r))) }), () => true);
    assert.equal(undo.status, 'failed');
    assert.match(undo.error, FULL);
    assert.equal(a.shows().y, 'Y');
    // A typed cue puts its proof after the list, into a transaction that may have ended at the list.
    a.guarded('y', to(much('B')), { cueCommit: { showId: 'y', cueId: 'c', id: { stream: 's', revision: 1 }, submitted: {}, text: () => ({}) } });
    assert.match(await a.store.commitDurableWrites(), FULL);
    await settled(a);
    const typed = await a.store.conditionalDurableWrite(SHOWS, () => ({ value: a.store.writeHeld(SHOWS, a.list().map((r) => (r.id === 'y' ? { ...r, name: much('B') } : r))), receipt: {} }), () => true, { showId: 'y', stream: 's' });
    assert.equal(typed.status, 'failed');
    assert.match(typed.error, FULL);
    assert.equal(a.shows().y, 'Y');

    assert.equal(await a.store.moveLibrary('records'), 'done');
    const b = await tab();
    b.deafen();
    assert.equal(await a.store.moveLibrary('text'), 'done');
    grow(b, 'y', much('B'));
    assert.match(await b.store.commitDurableWrites(), FULL);
    assert.equal((await stored()).y, 'Y');
  });
}

test('by record the same list has room, and it is not made one text again', async () => {
  const a = await tab();
  assert.equal(await a.store.moveLibrary('records'), 'done');
  grow(a, 'x', `–${much('A')}`);
  grow(a, 'y', much('B'));
  assert.equal(await a.store.commitDurableWrites(), null);
  assert.equal(await a.store.moveLibrary('text'), 'failed');
  assert.deepEqual(Object.values(await stored()).map((name) => name.length), [35e4 + 1, 35e4]);
});

test('a small text refused under the same name, or another document, keeps the plain words', async () => {
  const a = await tab();
  faults.refusePut = (key) => { if (key === SHOWS) throw Object.assign(new Error('Internal error.'), { name: 'UnknownError' }); return false; };
  a.edit('y', to('Y2'));
  assert.equal(await a.store.commitDurableWrites(), PLAIN);
  faults.refusePut = null;
  await settled(a);
  a.store.durable.setItem('spx-gfx-project', `–${much('A')}${much('B')}`);
  assert.match(await a.store.commitDurableWrites(), /^The open graphics are too large for this browser to keep\. They are still open here\./);
  a.store.durable.setItem('spx-gfx-looks', `–${much('A')}${much('B')}`);
  assert.equal(await a.store.commitDurableWrites(), PLAIN);
});
