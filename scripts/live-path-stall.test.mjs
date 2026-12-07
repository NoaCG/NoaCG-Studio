// The figures scripts/live-path-stall.mjs reports for #756 are only as good as the arithmetic that
// folds the presses into them, and its one safety line is that it never reaches a hosted project.
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertLocal, fileFigures, percentile, takeOutcome, windowFigures } from './live-path-stall.mjs';

test('only a URL on this machine is accepted', () => {
  assert.equal(assertLocal('http://127.0.0.1:54321'), 'http://127.0.0.1:54321');
  assert.equal(assertLocal('postgresql://postgres:postgres@localhost:54322/postgres'), 'postgresql://postgres:postgres@localhost:54322/postgres');
  assert.throws(() => assertLocal('https://abcdefghijklmnop.supabase.co'), /not this machine/);
  assert.throws(() => assertLocal('postgresql://postgres:x@db.abcdefghijklmnop.supabase.co:5432/postgres'), /not this machine/);
  assert.throws(() => assertLocal('http://127.0.0.1.example.com:54321'), /not this machine/);
});

test('the percentile is the nearest rank', () => {
  assert.equal(percentile([], 95), null);
  assert.equal(percentile([5], 95), 5);
  const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(hundred, 95), 95);
  assert.equal(percentile(hundred.reverse(), 100), 100);
});

test('a press counts for a window when it was in flight at any moment of it', () => {
  const presses = [
    { at: 0, done: 5, ok: true }, // before the window
    { at: 90, done: 400, ok: true, resent: true }, // sent before, landed inside: the stall it met
    { at: 150, done: 160, ok: true },
    { at: 190, done: null, ok: false }, // still out: failed, with no delay to count yet
    { at: 500, done: 505, ok: true }, // after the window
  ];
  assert.deepEqual(windowFigures(presses, 100, 200), { presses: 3, failed: 1, resent: 1, maxMs: 310, p95Ms: 310 });
  // A press that gave up is at least as late as its wait, so a stall that fails every press reads
  // as that stall, never as no delay.
  assert.deepEqual(windowFigures([{ at: 100, done: 10_100, ok: false }], 0, 200), { presses: 1, failed: 1, resent: 0, maxMs: 10_000, p95Ms: 10_000 });
  assert.deepEqual(windowFigures([], 0, 1), { presses: 0, failed: 0, resent: 0, maxMs: null, p95Ms: null });
});

test("a file's figures are its worst run, and its counts are summed", () => {
  const run = (over) => ({ baselineMaxMs: 10, windowMaxMs: 40, windowP95Ms: 12, addedMs: 30, heartbeatMaxMs: 20, applyMs: 60, failed: 0, resent: 0, lostFrames: 0, ...over });
  assert.deepEqual(fileFigures([run({}), run({ windowMaxMs: 90, addedMs: 75, failed: 1, lostFrames: 2 })]), {
    runs: 2,
    baselineMaxMs: 10,
    windowMaxMs: 90,
    windowP95Ms: 12,
    addedMs: 75,
    heartbeatMaxMs: 20,
    applyMaxMs: 60,
    failed: 1,
    heartbeatsFailed: 0,
    resent: 0,
    lostFrames: 2,
    missingRows: 0,
  });
  // A figure no run has stays null rather than reading as 0 ms.
  assert.equal(fileFigures([run({ windowMaxMs: null })]).windowMaxMs, null);
});

test('a refusal answered with 200 is not a landed press', () => {
  assert.deepEqual(takeOutcome({ ok: true, seq_from: 4, seq_to: 4 }), { landed: true, wrote: true });
  assert.deepEqual(takeOutcome({ ok: true, duplicate: true }), { landed: true, wrote: false });
  assert.deepEqual(takeOutcome({ ok: true, skipped: ['G'] }), { landed: true, wrote: false });
  assert.deepEqual(takeOutcome({ ok: false, refused: 'stale', stale: ['G'] }), { landed: false, wrote: false, why: 'refused stale' });
  assert.equal(takeOutcome(null).landed, false);
  assert.equal(takeOutcome('ok').landed, false);
});
