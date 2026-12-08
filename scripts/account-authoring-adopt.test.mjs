// guards: src/model/durableStore.ts, src/components/AccountAuthoringGate.tsx
// Adopting the signed-out library moves it to an account in place (#2901). While account editing
// is paused, that move turns canAuthorAccount() from true to false, so the readers of
// `noacg-account-authoring` (useAccountAuthoring, AccountAuthoringGate) must hear about it, or a
// gated control looks usable while every write is refused. A move that changes nothing about
// authoring stays quiet: the rundown undo history clears on that event.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'account-authoring-adopt-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const entry = path.join(dir, 'entry.ts');
writeFileSync(entry, `export * from ${JSON.stringify(path.join(root, 'src/model/durableStore.ts').replaceAll('\\', '/'))};\n`);
const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
const code = output[0].code;
// Node's own BroadcastChannel would keep the test process alive; one tab needs none.
globalThis.BroadcastChannel = undefined;

/**
 * Just enough IndexedDB for the durable store: one object store, transactions that complete on a
 * later task, and a switch that makes the next library move's transaction abort.
 */
function fakeIndexedDb() {
  const data = new Map();
  const control = { failNextMove: false, data };
  const later = (fn) => setTimeout(fn, 0);
  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => {},
    close: () => {},
    transaction: () => {
      const writes = [];
      let aborted = false, cursorRequested = false;
      const tx = {
        error: null,
        abort: () => { aborted = true; },
        objectStore: () => ({
          get: (key) => {
            const request = { result: undefined };
            later(() => { request.result = data.get(key); request.onsuccess?.(); });
            return request;
          },
          put: (value, key) => { writes.push([key, value]); },
          delete: (key) => { writes.push([key, undefined]); },
          openCursor: () => {
            cursorRequested = true;
            const request = { result: null };
            later(() => request.onsuccess?.());
            return request;
          },
        }),
      };
      later(() => later(() => {
        if (cursorRequested && control.failNextMove) {
          control.failNextMove = false;
          aborted = true;
        }
        if (aborted) { tx.error = new Error('aborted'); tx.onabort?.(); return; }
        for (const [key, value] of writes) value === undefined ? data.delete(key) : data.set(key, value);
        tx.oncomplete?.();
      }));
      return tx;
    },
  };
  const indexedDB = {
    open: () => {
      const request = { result: db };
      later(() => { request.onupgradeneeded?.(); request.onsuccess?.(); });
      return request;
    },
  };
  return { indexedDB, control };
}

/** A fresh page with a signed-out library and its own store, over IndexedDB when given one. */
async function page(name, idb) {
  const window = new EventTarget();
  const kept = new Map([['spx-gfx-shows', '[]']]);
  globalThis.window = window;
  globalThis.localStorage = {
    getItem: (k) => kept.get(k) ?? null,
    setItem: (k, v) => kept.set(k, String(v)),
    removeItem: (k) => kept.delete(k),
    key: (i) => [...kept.keys()][i] ?? null,
    get length() { return kept.size; },
  };
  const file = path.join(dir, `${name}.mjs`);
  writeFileSync(file, code);
  if (idb) globalThis.indexedDB = idb.indexedDB;
  else delete globalThis.indexedDB;
  const store = await import(pathToFileURL(file).href);
  if (idb) {
    await store.hydrateDurableStore();
    assert.equal(store.isDurableStoreActive(), true, 'the store runs on the IndexedDB stand-in');
  }
  const heard = [];
  window.addEventListener('noacg-account-authoring', () => heard.push(store.canAuthorAccount()));
  return { store, heard, kept };
}

test('adopting the signed-out library while editing is paused tells the authoring readers', async () => {
  const { store, heard, kept } = await page('paused');
  store.setAccountAuthoringEnabled(false);
  assert.deepEqual(heard, [true], 'signed out, a pause leaves authoring open');
  heard.length = 0;

  assert.equal(await store.adoptSignedOutLibrary('acct'), true);
  assert.equal(store.libraryInUse(), 'acct');
  assert.equal(store.canAuthorAccount(), false);
  assert.deepEqual(heard, [false], 'the readers re-read canAuthorAccount() and see the pause');
  assert.equal(kept.get('spx-gfx-shows@acct'), '[]');
  assert.equal(kept.has('spx-gfx-shows'), false);
});

test('adopting while editing is allowed sends no authoring event', async () => {
  const { store, heard } = await page('open');
  assert.equal(await store.adoptSignedOutLibrary('acct'), true);
  assert.equal(store.canAuthorAccount(), true);
  assert.deepEqual(heard, []);
});

test('over IndexedDB, the move tells the readers as it starts', async () => {
  const idb = fakeIndexedDb();
  const { store, heard } = await page('idb-paused', idb);
  store.setAccountAuthoringEnabled(false);
  heard.length = 0;

  const adopted = store.adoptSignedOutLibrary('acct');
  assert.deepEqual(heard, [false], 'told as the move starts, before it lands');
  assert.equal(await adopted, true);
  assert.deepEqual(heard, [false]);
  assert.equal(idb.control.data.get('spx-gfx-shows@acct'), '[]');
  assert.equal(idb.control.data.has('spx-gfx-shows'), false);
});

test('over IndexedDB, a failed move back to the signed-out library tells the readers again', async () => {
  const idb = fakeIndexedDb();
  const { store, heard } = await page('idb-failed', idb);
  store.setAccountAuthoringEnabled(false);
  heard.length = 0;

  idb.control.failNextMove = true;
  assert.equal(await store.adoptSignedOutLibrary('acct'), false);
  assert.equal(store.libraryInUse(), null);
  assert.equal(store.canAuthorAccount(), true);
  assert.deepEqual(heard, [false, true], 'the pause, then the signed-out library open again');
  assert.equal(idb.control.data.get('spx-gfx-shows'), '[]');
  assert.equal(idb.control.data.has('spx-gfx-shows@acct'), false);
});
