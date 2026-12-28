// Which files each runner's lanes run, and that two lanes share nothing.
// guards: scripts/configured-lanes.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { laneEnv, lanesOf, STACK_ENV, testFilter } from './configured-lanes.mjs';
import { ALONE, configuredSpecFiles } from './configured-shards.mjs';
import { KEY_VARS } from './configured-target.mjs';

const urlOf = (n) => `http://127.0.0.1:${54321 + 100 * n}`;
const stack = (n) => ({ ...Object.fromEntries([...STACK_ENV, ...KEY_VARS].map((k) => [k, `${k}-${n}`])), VITE_SUPABASE_URL: urlOf(n) });

test('every bin runs on exactly one runner, and two runners never share one', () => {
  const bins = Array.from({ length: 7 }, (_, i) => [`s${i + 1}.spec.ts`]);
  const ran = [1, 2, 3, 4].flatMap((i) => lanesOf(bins, i, 4).map((l) => l.bin));
  assert.deepEqual([...ran].sort(), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(lanesOf(bins, 1, 4).map((l) => [l.lane, l.bin]), [[1, 1], [2, 5]]);
  assert.deepEqual(lanesOf(bins, 4, 4).map((l) => l.bin), [4]);
});

test('a bin past the second runs alone, on the first stack, after the others', () => {
  const bins = [['a.spec.ts'], ['b.spec.ts'], ['c.spec.ts'], ['d.spec.ts'], ['e.spec.ts']];
  assert.deepEqual(lanesOf(bins, 1, 2).map((l) => [l.lane, l.bin, l.alone]), [[1, 1, false], [2, 3, false], [1, 5, true]]);
  assert.deepEqual(lanesOf(bins, 2, 2).map((l) => [l.lane, l.bin, l.alone]), [[1, 2, false], [2, 4, false]]);
  const [first, , last] = lanesOf(bins, 1, 2).map((l) => laneEnv(l, stack(l.lane), {}));
  assert.equal(last.VITE_SUPABASE_URL, first.VITE_SUPABASE_URL);
  assert.equal(last.NOACG_E2E_DIST, first.NOACG_E2E_DIST, 'it serves the build made for that stack');
  assert.notEqual(last.PLAYWRIGHT_BLOB_OUTPUT_DIR, first.PLAYWRIGHT_BLOB_OUTPUT_DIR);
});

test('what runs alone is left out elsewhere only when it has a bin of its own', () => {
  const bins = [['a.spec.ts'], ['b.spec.ts'], [ALONE.file]];
  assert.deepEqual(lanesOf(bins, 1, 1).map((l) => testFilter(bins, 1, l)), [['--grep-invert', ALONE.title], ['--grep-invert', ALONE.title], ['--grep', ALONE.title]]);
  assert.deepEqual(testFilter(bins.slice(0, 2), 1, { alone: false }), []);
  // The title names exactly one test, in the file the plan gives it.
  const named = configuredSpecFiles().filter((f) => readFileSync(new URL(`../e2e/configured/${f}`, import.meta.url), 'utf8').includes(`test('${ALONE.title}`));
  assert.deepEqual(named, [ALONE.file]);
});

test('a runner with no files is refused, never run as the whole suite', () => {
  assert.throws(() => lanesOf([], 1, 1), /no spec files/);
  assert.throws(() => lanesOf([['a.spec.ts']], 2, 2), /no spec files/);
  assert.throws(() => lanesOf([['a.spec.ts'], []], 1, 1), /no spec files/);
  assert.throws(() => lanesOf([['a.spec.ts']], NaN, NaN), /no spec files/);
});

test('two lanes share no stack, port, cache or report folder', () => {
  const [a, b] = lanesOf([['a.spec.ts'], ['b.spec.ts']], 1, 1).map((l) => laneEnv(l, stack(l.lane), { ...stack(9), PATH: '/bin' }));
  for (const key of [...STACK_ENV, ...KEY_VARS, 'DEV_PORT', 'NOACG_VITE_CACHE_DIR', 'NOACG_E2E_DIST', 'PLAYWRIGHT_BLOB_OUTPUT_DIR', 'NOACG_E2E_EXPECTED_SPECS']) {
    assert.ok(a[key] && b[key], key);
    assert.notEqual(a[key], b[key], key);
  }
  assert.equal(b.VITE_SUPABASE_URL, urlOf(2));
  assert.equal(b.PATH, '/bin');
  // The built app, never the dev server: the slowest runners could not drive the five-person walk on it.
  assert.equal(a.NOACG_E2E_ON_BUILD, '1');
});

test('a stack that was not saved whole, or is not local, is refused', () => {
  assert.throws(() => laneEnv({ lane: 2, bin: 2, files: ['a.spec.ts'] }, { ...stack(2), SUPABASE_DB_URL: '' }, {}), /lane 2's stack has no SUPABASE_DB_URL/);
  const keyless = Object.fromEntries(Object.entries(stack(2)).filter(([k]) => !KEY_VARS.includes(k)));
  assert.throws(() => laneEnv({ lane: 2, bin: 2, files: ['a.spec.ts'] }, keyless, {}), /no admin key/);
  assert.throws(() => laneEnv({ lane: 2, bin: 2, files: ['a.spec.ts'] }, { ...stack(2), VITE_SUPABASE_URL: 'https://x.supabase.co' }, {}), /not a local one/);
});
