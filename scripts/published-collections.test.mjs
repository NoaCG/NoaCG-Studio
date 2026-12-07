// guards: src/control/publishedCollections.ts, src/control/publishRevision.ts, src/control/hostedControl.ts, supabase/migrations/0138_collections_cap.sql
//
// THE PUBLISHED COLLECTIONS' SIZE CAP (#1737). `control_shows.collections` is held to 256 KiB of
// its jsonb text, by the page before it writes and by migration 0138's trigger. The cap is pinned
// here on both sides: changing it in either place alone goes red. The page measures the value as
// Postgres prints it (the expected sizes below are octet_length(x::jsonb::text) read off Postgres
// 16), so a value the page lets through is one the database accepts. The database half (the exact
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

// The writers, bundled as scripts/publish-write.test.mjs bundles them (their imports need the bundler).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'published-collections-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const entry = path.join(dir, 'entry.ts');
writeFileSync(
  entry,
  `export { publishRevision } from ${JSON.stringify(path.join(root, 'src/control/publishRevision.ts'))};\n` +
    `export { writePublishedSources, firstPublishedSources } from ${JSON.stringify(path.join(root, 'src/control/hostedControl.ts'))};`,
);
const bundle = await rolldown({ input: entry, platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
writeFileSync(`${entry}.mjs`, output[0].code);
const { publishRevision, writePublishedSources, firstPublishedSources } = await import(pathToFileURL(`${entry}.mjs`).href);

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
  assert.equal(cap.COLLECTIONS_TOO_LARGE, 'The collections are over 256 KiB. Remove some and the next save publishes.');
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

test('every writer of the column refuses an oversized value before it writes', async () => {
  const show = { id: 'p', name: 'P', graphics: [], cues: [], bindings: {}, sources: [], collections: padded(262145) };
  assert.deepEqual(await publishRevision(show, 1), { kind: 'refused', refusal: 'gate', reason: cap.COLLECTIONS_TOO_LARGE });
  await assert.rejects(writePublishedSources('p', show), { message: cap.COLLECTIONS_TOO_LARGE });
  await assert.rejects(firstPublishedSources('p', show), { message: cap.COLLECTIONS_TOO_LARGE });
  // A value at the cap goes on to the backend (which this test has none of), never refused.
  assert.notEqual((await publishRevision({ ...show, collections: padded(262144) }, 1)).kind, 'refused');
});
