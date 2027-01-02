// The measuring frame (src/preview/measureDocument.ts) with a document of our own and a clock that
// the test moves: where a graphic's words are at each reading, and what the frame takes from them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../src/control/cueAdjust.ts';
import { measureDocument } from '../src/preview/measureDocument.ts';

const BOX = { y: 740, w: 200, h: 50 };
const PAINT = { x: 0, y: 740, w: 1920, h: 80 };

/** Measure a graphic whose words stand at `at(ms since the first reading)`, null for nothing to
 *  measure. `slip` delays a timer; answers come right after, in order, as the document sends them. */
async function measure(at, { qualify = A.MEASURE_QUALIFY, capMs = 5_000, slip = () => 0, paint = PAINT, played = true } = {}) {
  let now = 0;
  let timers = [];
  const reads = [];
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, window: globalThis.window, document: globalThis.document };
  let onMessage = null;
  let load = null;
  let answer;
  const contentWindow = {
    postMessage: (cmd) => {
      if (cmd.cmd !== 'settle' && cmd.cmd !== 'measure') return;
      reads.push(now);
      const x = at(now);
      if (x === null) return;
      queueMicrotask(() => onMessage?.({ source: contentWindow, data: { type: 'spx-preview-box', id: cmd.id, played, info: { x, ...BOX }, paint, minText: 40 } }));
    },
  };
  globalThis.setTimeout = (run, ms) => { const t = { at: now + ms + slip(ms), run }; timers.push(t); return t; };
  globalThis.clearTimeout = (t) => { timers = timers.filter((x) => x !== t); };
  globalThis.window = { addEventListener: (_, f) => { onMessage = f; }, removeEventListener: () => { onMessage = null; } };
  globalThis.document = {
    createElement: () => ({ setAttribute() {}, style: {}, contentWindow, remove() {}, addEventListener: (_, f) => { load = f; } }),
    body: { appendChild: () => {} },
  };
  try {
    const job = measureDocument({ srcdoc: '', size: { width: 1920, height: 1080 }, values: {}, style: null, capMs }, qualify);
    void job.then((m) => { answer = { m, ms: now, reads, left: timers.length }; });
    load();
    for (let i = 0; i < 200 && !answer; i += 1) {
      await null;
      await null;
      if (answer) break;
      const due = [...timers].sort((a, b) => a.at - b.at)[0];
      assert.ok(due, 'the measurement waits for nothing');
      timers = timers.filter((t) => t !== due);
      now = due.at;
      due.run();
    }
    return answer;
  } finally {
    Object.assign(globalThis, real);
  }
}

/** Words that swing `px` and back, `half` ms each way, the first reading `before` ms before a turn. */
const swing = (px, half, before) => (ms) => {
  const t = (ms + half - before) % (2 * half);
  return 30 + px * (t < half ? t / half : 2 - t / half);
};

test('words that swing are never taken as resting when two readings fall on both sides of a turn (#5246)', async () => {
  // The turn comes half a gap after each first reading: 250 ms later the words are back where they
  // were, every time.
  const words = swing(300, 250, 125);
  assert.ok(Math.abs(words(0) - words(250)) < 1e-9 && Math.abs(words(0) - words(90)) > 40);
  for (const [name, qualify] of Object.entries({ page: A.MEASURE_ON_PAGE, phone: A.MEASURE_PATIENTLY, output: A.MEASURE_QUALIFY })) {
    const { m } = await measure(words, { qualify });
    assert.equal(m.info, null, name);
    assert.deepEqual(m.paint, PAINT, `${name}: what rests still counts`);
  }
  // The same with nothing that rests: no measurement.
  assert.equal((await measure(words, { paint: null })).m, null);
});

test('the failed measurement of the browser test: 300 px in 0.9 s, 41 px from the turn', async () => {
  const words = swing(300, 900, 124);
  assert.ok(Math.abs(words(0) - words(250)) <= 1, 'two readings agree');
  assert.equal((await measure(words)).m.info, null);
});

test('a graphic at rest gets the same box, after the same time as with two readings', async () => {
  for (const qualify of [A.MEASURE_QUALIFY, A.MEASURE_ON_PAGE, A.MEASURE_PATIENTLY]) {
    const { m, ms, reads, left } = await measure(() => 140, { qualify });
    assert.deepEqual(m, { info: { x: 140, ...BOX }, paint: PAINT, minText: 40 });
    assert.equal(ms, A.QUALIFY_GAP_MS);
    assert.deepEqual(reads, [0, A.QUALIFY_MIDDLE_MS, A.QUALIFY_GAP_MS]);
    assert.equal(left, 0, 'no timer is left');
  }
});

test('words that come to rest are measured where they rest, as soon as a first and a next reading do', async () => {
  const sliding = (ms) => Math.min(140, -260 + ms); // at rest after 400 ms
  const { m, ms } = await measure(sliding, { paint: null });
  assert.equal(m.info.x, 140);
  assert.equal(ms, 3 * A.QUALIFY_GAP_MS);
});

test('all three must agree: words that drift by under a pixel from one reading to the next do not rest', async () => {
  const words = (ms) => 140 + (ms < 90 ? 0 : ms < 250 ? 0.8 : 1.6);
  assert.equal((await measure(words)).m.info, null);
});

test('a middle reading that is not answered leaves the two to decide, and costs no time', async () => {
  const { m, ms } = await measure((t) => (t === A.QUALIFY_MIDDLE_MS ? null : 140));
  assert.equal(m.info.x, 140);
  assert.equal(ms, A.QUALIFY_GAP_MS);
});

test('a page whose timers all run late still measures a graphic at rest', async () => {
  const { m, reads } = await measure(() => 140, { slip: (ms) => (ms === 5_000 ? 0 : 1_000 - ms) });
  assert.equal(m.info.x, 140);
  assert.deepEqual(reads, [0, 1_000, 1_000]);
});

test('the answer at the time limit follows the same rule', async () => {
  // A page is patient, so it has the two readings that agree by chance and waits for more.
  const words = swing(300, 250, 125);
  const { m, ms } = await measure(words, { qualify: A.MEASURE_ON_PAGE, capMs: 600 });
  assert.equal(ms, 600);
  assert.equal(m.info, null);
  assert.deepEqual(m.paint, PAINT);
  // Before the first two are in there is none.
  assert.equal((await measure(words, { capMs: 200 })).m, null);
});
