// The configured suite's shard plan: every spec on exactly one runner, the heavy live-behaviour
// files spread rather than stacked, a file that always fails still weighed, and no history at all
// split by file count rather than onto one runner.
import assert from 'node:assert/strict';
import test from 'node:test';

import { ALONE, CONFIGURED_SHARDS, configuredMinutes, configuredSpecFiles, newestAttempts, planConfigured } from './configured-shards.mjs';

const done = (m) => ({ status: 'expected', expectedStatus: 'passed', results: [{ duration: m * 60_000 }] });
const failed = (m) => ({ status: 'unexpected', expectedStatus: 'passed', results: [{ duration: m * 60_000 }] });
const unreached = { status: 'skipped', expectedStatus: 'passed', results: [] };
const run = (files) => ({
  suites: Object.entries(files).map(([file, tests]) => ({
    file,
    specs: tests.map((t) => ({ ok: t.status !== 'unexpected', tests: [t] })),
  })),
});

test('every configured spec on disk lands in exactly one bin, two bins to each of the four runners and one for what runs alone', () => {
  const suite = configuredSpecFiles();
  assert.ok(suite.length > 0);
  const plan = planConfigured({ suite });
  assert.equal(plan.shardSpecs.length, 2 * CONFIGURED_SHARDS + 1);
  assert.deepEqual(plan.shardSpecs.at(-1), [ALONE.file]);
  assert.deepEqual(plan.shardSpecs.slice(0, -1).flat().sort(), suite);
  assert.deepEqual(plan.matrix, { shardIndex: [1, 2, 3, 4], shardTotal: [4] });
});

test('the long live-behaviour files are spread across runners, not stacked in file order', () => {
  const suite = ['a-live.spec.ts', 'b-live.spec.ts', 'c-live.spec.ts', 'd-live.spec.ts', ...'efghijkl'.split('').map((c) => `${c}.spec.ts`)];
  const minutes = Object.fromEntries(suite.map((f) => [f, [done(f.includes('live') ? 1.5 : 0.2)]]));
  const plan = planConfigured({ suite, reports: [run(minutes)] });
  for (const bin of plan.shardSpecs) assert.equal(bin.filter((f) => f.includes('live')).length, 1, JSON.stringify(plan.shardSpecs));
});

test('a file that failed in every report keeps its finished minutes; an unfinished one does not', () => {
  const reports = [
    run({ 'quarantined.spec.ts': [failed(2)], 'cut.spec.ts': [done(0.1), unreached], 'clean.spec.ts': [done(0.5)] }),
    run({ 'quarantined.spec.ts': [failed(1.8)], 'clean.spec.ts': [done(0.7)] }),
  ];
  assert.deepEqual(configuredMinutes(reports), { 'quarantined.spec.ts': 2, 'clean.spec.ts': 0.7 });
});

test('with no earlier report the split is by file count', () => {
  const suite = Array.from({ length: 9 }, (_, i) => `s${i}.spec.ts`);
  const plan = planConfigured({ suite });
  assert.deepEqual(plan.shardSpecs.map((b) => b.length).sort(), [2, 2, 2, 3]);
});

test('a second stack is used only when it ends the runner sooner', () => {
  const plan = (files) => planConfigured({ suite: Object.keys(files), reports: [run(Object.fromEntries(Object.entries(files).map(([f, m]) => [f, [done(m)]])))], shards: 1 });
  assert.equal(plan({ 'a.spec.ts': 4, 'b.spec.ts': 4 }).shardSpecs.length, 2);
  assert.deepEqual(plan({ 'a.spec.ts': 4, 'b.spec.ts': 4 }).matrix, { shardIndex: [1], shardTotal: [1] });
  assert.equal(plan({ 'a.spec.ts': 1, 'b.spec.ts': 1 }).shardSpecs.length, 1);
  assert.equal(plan({ 'a.spec.ts': 9, 'b.spec.ts': 1 }).shardSpecs.length, 1);
  assert.equal(plan({ 'a.spec.ts': 9 }).shardSpecs.length, 1);
});

test('the test that runs alone gets the last bin, and the runner that takes it the two shortest others', () => {
  const files = { 'a.spec.ts': 9, 'b.spec.ts': 8, 'c.spec.ts': 7, [ALONE.file]: 6 };
  const plan = (suite) => planConfigured({ suite, reports: [run(Object.fromEntries(suite.map((f) => [f, [done(files[f])]])))], shards: 2 });
  assert.deepEqual(plan(Object.keys(files)).shardSpecs, [[ALONE.file], ['b.spec.ts'], ['c.spec.ts'], ['a.spec.ts'], [ALONE.file]]);
  // One stack per runner already runs every test alone, so nothing is set apart.
  assert.equal(plan([ALONE.file, 'a.spec.ts']).shardSpecs.length, 2);
});

test('after a re-run the verdict reads each shard\'s newest report, whatever order the download names them in', () => {
  assert.deepEqual(newestAttempts(['configured-selected-blob-1-3', 'configured-selected-blob-1-1', 'configured-selected-blob-2-1']), ['configured-selected-blob-1-3', 'configured-selected-blob-2-1']);
  assert.deepEqual(newestAttempts(['configured-blob-1-9', 'configured-blob-1-10', 'configured-blob-10-1']), ['configured-blob-1-10', 'configured-blob-10-1']);
  assert.deepEqual(newestAttempts([]), []);
});
