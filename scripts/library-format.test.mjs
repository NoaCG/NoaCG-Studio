// guards: src/model/durableStore.ts, src/model/recordStore.ts, src/model/templateSet.ts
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
const faults = { refuse: false, refusePut: null, aborts: null };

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
    get: (key) => ask(() => values.get(key)),
    getKey: (key) => ask(() => named(key)[0]),
    getAll: (key) => ask(() => named(key).map((name) => values.get(name))),
    getAllKeys: (key) => ask(() => named(key)),
    put(value, key) {
      usable();
      if (faults.refuse || faults.refusePut?.(key, value)) throw Object.assign(new Error('No room'), { name: 'QuotaExceededError' });
      return ask(() => { values.set(key, value); });
    },
    delete: (key) => ask(() => { for (const name of named(key)) values.delete(name); }),
    openCursor() {
      const names = [...values.keys()].sort(), request = ask(() => next());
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
      request.result = run();
      request.readyState = 'done';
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
async function bundled(name, more = '') {
  const input = join(folder, name);
  writeFileSync(input, `export * from ${JSON.stringify(join(model, 'durableStore.ts'))};\nexport * from ${JSON.stringify(join(model, 'heldRecords.ts'))};\n${more}`);
  const bundle = await rolldown({ input, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
  const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
  await bundle.close();
  return output[0].code;
}
const code = await bundled('entry.ts');
/** The same with the functions that save a set of graphics as a production. */
const setCode = await bundled('set-entry.ts', ['shows', 'library', 'templateSet'].map((name) => `export * as ${name} from ${JSON.stringify(join(model, `${name}.ts`))};\n`).join(''));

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
  Object.assign(faults, { refuse: false, refusePut: null, aborts: null });
  data.set('__migrated-from-localstorage', 'done');
  data.set(SHOWS, JSON.stringify([{ id: 'x', name: 'X', graphics: [] }, { id: 'y', name: 'Y', graphics: [] }]));
});

for (const form of ['text', 'records']) {
  test(`an undo a newer edit cancels says so, stored as ${form}`, async () => {
    const a = await tab();
    if (form === 'records') await a.store.storeLibraryByRecord();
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
      if (form === 'records') await a.store.storeLibraryByRecord();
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
  await a.store.storeLibraryByRecord();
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
  await a.store.storeLibraryByRecord();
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
  await a.store.storeLibraryByRecord();
  b.edit('x', to('First'));
  b.guarded('x', add(' and second'));
  await settled(b);
  assert.deepEqual(b.shows(), { x: 'First and second', y: 'Y' });
  assert.deepEqual(await stored(), b.shows());
  assert.ok(b.store.libraryStoredByRecord(), 'the tab follows the new form');
  // The text it stored on the way is its own, and no older build's.
  const next = await tab();
  await next.store.settleLibraryFormat(() => true, copyOf);
  await settled(next);
  assert.deepEqual(next.shows(), b.shows());
});

test('an edit by a tab still on the text that finds no room takes back only itself', async () => {
  const a = await tab(), b = await tab();
  b.deafen();
  await a.store.storeLibraryByRecord();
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
  await a.store.storeLibraryByRecord();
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
  await b.store.settleLibraryFormat(() => true, copyOf);
  await a.store.storeLibraryByRecord();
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
    if (form === 'records') await a.store.storeLibraryByRecord();
    a.guarded('x', to('Paused'));
    assert.deepEqual((await dropped(a)).shows, { x: 'Paused', y: 'Y' });
  });

  test(`a cue's text and an edit on top of it leave no closing note, stored as ${form}`, async () => {
    const a = await tab();
    if (form === 'records') await a.store.storeLibraryByRecord();
    a.guarded('x', to('Typed'), cueText);
    a.guarded('x', add(' and paused'));
    assert.deepEqual(await dropped(a), { note: null, shows: { x: 'X', y: 'Y' } });
  });

  test(`an edit made before a cue's text is noted without that text, stored as ${form}`, async () => {
    const a = await tab();
    if (form === 'records') await a.store.storeLibraryByRecord();
    a.guarded('x', to('Paused'));
    a.guarded('x', add(' and typed'), cueText);
    assert.deepEqual((await dropped(a)).shows, { x: 'Paused', y: 'Y' });
  });

  for (const edit of ['edit', 'guarded']) test(`a save refused after the page is shown again does not come back at the next start: ${edit}, stored as ${form}`, async () => {
    const a = await tab();
    if (form === 'records') await a.store.storeLibraryByRecord();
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
  await a.store.storeLibraryByRecord();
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
  await c.store.settleLibraryFormat(() => true, copyOf);
  await settled(c);
  assert.deepEqual(c.shows(), { x: 'Edited', y: 'Y', new: 'From A' });
});

test('an index that does not read costs no record', async () => {
  const a = await tab();
  await a.store.storeLibraryByRecord();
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
  assert.equal(await a.store.storeLibraryByRecord(() => ++asked < 2), false);
  assert.equal(data.has('spx-gfx-graphics//index'), true);
  assert.equal(data.has(`${SHOWS}//index`), false);
  assert.deepEqual(await stored(), { x: 'X', y: 'Y' });
  assert.deepEqual(['spx-gfx-graphics', SHOWS].map(a.store.libraryStoredByRecord), [true, false], 'the productions are still one text');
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
    if (form === 'records') await a.store.storeLibraryByRecord();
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
    if (form === 'records') await a.store.storeLibraryByRecord();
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
