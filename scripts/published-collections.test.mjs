// guards: src/control/publishedCollections.ts, src/control/publishParts.ts, src/control/publishRevision.ts, src/control/hostedControl.ts, src/components/home/ProductionPage.tsx, supabase/migrations/0138_collections_cap.sql
//
// THE PUBLISHED COLLECTIONS' SIZE CAP (#1737). `control_shows.collections` is held to 256 KiB of
// its jsonb text, by the page before it writes and by migration 0138's trigger. The cap is pinned
// here on both sides: changing it in either place alone goes red. Over the cap, the page leaves the
// value out of every write (the row keeps its own) and says so, so nothing else is held back. The
// page measures the value as Postgres prints it (the expected sizes below are
// octet_length(x::jsonb::text) read off Postgres 16), so a value the page lets through is one the
// database accepts. The database half (the exact
// edge accepted, a byte over refused, a stored row over the cap still writable while its
// collections do not change) is 0138's own self-check, run by every push.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import './lib/tsResolve.mjs';

const cap = await import('../src/control/publishedCollections.ts');

// The sources writers, bundled as scripts/all-out-resend.test.mjs bundles them, over a stand-in
// backend that records each update and answers it with `globalThis.__capAnswers`.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'published-collections-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const standInClient = {
  name: 'stand-in-supabase',
  resolveId: (source) => (/(^|\/)backend\/supabase(\.ts)?$/.test(source) ? '\0stand-in-supabase' : null),
  load: (id) => (id === '\0stand-in-supabase' ? { code: 'export const getSupabase = async () => globalThis.__capBackend ?? null; export const getSignedInSupabase = getSupabase;', moduleType: 'js' } : null),
};
const entry = path.join(dir, 'entry.ts');
writeFileSync(entry, `export { writePublishedSources, firstPublishedSources } from ${JSON.stringify(path.join(root, 'src/control/hostedControl.ts'))};`);
const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix, standInClient], logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
writeFileSync(`${entry}.mjs`, output[0].code);
const { writePublishedSources, firstPublishedSources } = await import(pathToFileURL(`${entry}.mjs`).href);

/** A backend that records each update's columns and answers with the next of `answers`. */
function backend(answers) {
  const updates = [];
  globalThis.__capBackend = {
    from: () => {
      const chain = new Proxy({}, {
        get(_, name) {
          if (name === 'then') return (resolve) => resolve(answers.shift() ?? { data: [{ id: 'p' }], error: null });
          return (...args) => {
            if (name === 'update') updates.push(Object.keys(args[0]).sort());
            return chain;
          };
        },
      });
      return chain;
    },
  };
  return updates;
}

const MIGRATION = readFileSync(new URL('../supabase/migrations/0138_collections_cap.sql', import.meta.url), 'utf8');
// [{"pad": ""}] is 13 bytes of jsonb text around the padding.
const padded = (bytes) => [{ pad: 'x'.repeat(bytes - 13) }];

test('the cap is 256 KiB, on the page and in migration 0138', () => {
  assert.equal(cap.MAX_COLLECTIONS_BYTES, 262144);
  const limits = [...MIGRATION.matchAll(/octet_length\(new\.collections::text\) > (\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(limits, [cap.MAX_COLLECTIONS_BYTES]);
  assert.match(MIGRATION, new RegExp(`raise exception 'collections over ${cap.MAX_COLLECTIONS_BYTES} bytes' using errcode = '23514'`));
});

test('a value of exactly the cap fits and one byte more is refused', () => {
  assert.equal(cap.collectionsBytes(padded(262144)), 262144);
  assert.equal(cap.collectionsRefusal(padded(262144)), null);
  assert.equal(cap.collectionsRefusal(padded(262145)), cap.COLLECTIONS_TOO_LARGE);
  // Nothing written yet, or an empty list, is never over.
  assert.equal(cap.collectionsRefusal(undefined), null);
  assert.equal(cap.collectionsRefusal(null), null);
  assert.equal(cap.collectionsRefusal([]), null);
  assert.equal(cap.COLLECTIONS_TOO_LARGE, 'The collections are over 256 KiB. Remove some to publish them.');
});

test('the page measures the value as Postgres prints jsonb', () => {
  const cases = [
    [[], 2],
    [{}, 2],
    [[{ a: 1, b: [true, null, 'x'] }], 34], // [{"a": 1, "b": [true, null, "x"]}]
    [['ä'], 6], // non-ASCII is raw UTF-8
    [['a\nb"'], 10], // ["a\nb\""]
    [1e21, 22], // 1000000000000000000000
    [1e-7, 9], // 0.0000001
    [1.5e-25, 28],
    [-2.5e30, 32],
    [1.23e22, 23],
    [0.1, 3],
  ];
  for (const [value, bytes] of cases) assert.equal(cap.collectionsBytes(value), bytes, JSON.stringify(value));
});

test('the database refusal is recognised, nothing else is', () => {
  assert.equal(cap.isCollectionsOver({ code: '23514', message: 'collections over 262144 bytes' }), true);
  assert.equal(cap.isCollectionsOver({ code: '23514', message: 'new row violates check constraint' }), false);
  assert.equal(cap.isCollectionsOver({ code: 'P0001', message: 'collections over 262144 bytes' }), false);
  assert.equal(cap.isCollectionsOver(null), false);
});

test('a value over the cap is left out of the write and said; everything else still goes', async () => {
  const show = { bindings: { G: { f: 'a' } }, sources: [{ id: 's' }] };
  // Under the cap: all three columns in one write, nothing to say.
  let updates = backend([]);
  assert.equal(await writePublishedSources('p', { ...show, collections: padded(262144) }), null);
  assert.deepEqual(updates, [['bindings', 'collections', 'sources']]);
  // Over: bindings and sources (a Connect, a Pause) still land, the refusal is answered.
  updates = backend([]);
  assert.equal(await writePublishedSources('p', { ...show, collections: padded(262145) }), cap.COLLECTIONS_TOO_LARGE);
  assert.deepEqual(updates, [['bindings', 'sources']]);
  // The database refusing what the page let through (0138): the rest is written again without them.
  updates = backend([{ data: null, error: { code: '23514', message: 'collections over 262144 bytes' } }]);
  assert.equal(await writePublishedSources('p', { ...show, collections: [] }), cap.COLLECTIONS_TOO_LARGE);
  assert.deepEqual(updates, [['bindings', 'collections', 'sources'], ['bindings', 'sources']]);
  // A row's first sources: never with collections over the cap, and no late write of them.
  updates = backend([{ data: [], error: null }]);
  assert.equal(await firstPublishedSources('p', { ...show, collections: padded(262145) }), false);
  assert.deepEqual(updates, [['bindings', 'sources']]);
  // A publish leaves them out the same way (publishRevision, publishControlShow).
  assert.deepEqual(cap.fittingCollections({ title: 'T', collections: padded(262145) }), { columns: { title: 'T' }, refusal: cap.COLLECTIONS_TOO_LARGE });
  const fits = { title: 'T', collections: padded(262144) };
  assert.deepEqual(cap.fittingCollections(fits), { columns: fits, refusal: null });
  delete globalThis.__capBackend;
});
