// Which files each runner's lanes run, and that two lanes share nothing.
// guards: scripts/configured-lanes.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { laneEnv, lanesOf, STACK_ENV } from './configured-lanes.mjs';

const stack = (n) => Object.fromEntries(STACK_ENV.map((k) => [k, `${k}-${n}`]));

test('every bin runs on exactly one runner, and two runners never share one', () => {
  const bins = Array.from({ length: 7 }, (_, i) => [`s${i + 1}.spec.ts`]);
  const ran = [1, 2, 3, 4].flatMap((i) => lanesOf(bins, i, 4).map((l) => l.bin));
  assert.deepEqual([...ran].sort(), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(lanesOf(bins, 1, 4).map((l) => [l.lane, l.bin]), [[1, 1], [2, 5]]);
  assert.deepEqual(lanesOf(bins, 4, 4).map((l) => l.bin), [4]);
});

test('a runner with no files is refused, never run as the whole suite', () => {
  assert.throws(() => lanesOf([], 1, 1), /no spec files/);
  assert.throws(() => lanesOf([['a.spec.ts']], 2, 2), /no spec files/);
  assert.throws(() => lanesOf([['a.spec.ts'], []], 1, 1), /no spec files/);
  assert.throws(() => lanesOf([['a.spec.ts']], NaN, NaN), /no spec files/);
});

test('two lanes share no stack, port, cache or report folder', () => {
  const [a, b] = lanesOf([['a.spec.ts'], ['b.spec.ts']], 1, 1).map((l) => laneEnv(l, stack(l.lane), { ...stack('job'), PATH: '/bin' }));
  for (const key of [...STACK_ENV, 'DEV_PORT', 'NOACG_VITE_CACHE_DIR', 'PLAYWRIGHT_BLOB_OUTPUT_DIR', 'NOACG_E2E_EXPECTED_SPECS']) {
    assert.ok(a[key] && b[key], key);
    assert.notEqual(a[key], b[key], key);
  }
  assert.equal(b.VITE_SUPABASE_URL, 'VITE_SUPABASE_URL-2');
  assert.equal(b.PATH, '/bin');
});

test('a stack that was not saved whole is refused', () => {
  assert.throws(() => laneEnv({ lane: 2, bin: 2, files: ['a.spec.ts'] }, { ...stack(2), SUPABASE_DB_URL: '' }, {}), /lane 2's stack has no SUPABASE_DB_URL/);
});
