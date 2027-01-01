// A graphic's endless loop is stopped in a preview, and a loop that ends runs as it did
// (src/preview/guardLoops.ts, #5444).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { guardLoops, guardScript } from '../src/preview/guardLoops.ts';

/** The value `js` leaves in `out`, and how often the check was called. */
function run(js) {
  const box = { out: [], calls: 0, setTimeout };
  box.__noacgLoop = () => { box.calls += 1; if (box.calls > 5000) throw new Error('stopped'); };
  vm.runInNewContext(js, box);
  return box;
}

const ENDING = {
  'while': 'let i = 0; while (i < 3) out.push(i++);',
  'do while without braces': 'let i = 0; do out.push(i++); while (i < 3)',
  'for': 'for (let i = 0, n = 3; i < n; i++) out.push(i);',
  'for with an empty test': 'for (let i = 0; /* ; */ ; i++) { if (i > 2) break; out.push(i); }',
  'for with nothing': 'let i = 0; for (;;) { if (i > 2) break; out.push(i++); }',
  'for with a bracketed start': 'let i; for ((i = 0);; i++) { if (i > 2) break; out.push(i); }',
  'for of without braces, nested': 'for (const a of [1, 2]) for (const b of [3, 4]) out.push(a * b);',
  'for in, inside if and else': 'if (out) for (const k in { a: 1, b: 2 }) out.push(k); else out.push(9);',
  'labels': 'outer: for (const a of [1, 2, 3]) { let n = 0; while (true) { if (++n > a) continue outer; if (a > 2) break outer; out.push([a, n].join()); } }',
  'for with brackets in comments': 'let i = 0; for /* ( */ ( /* ; */ ;; ) { if (i > 2) break; out.push(i++); }',
  'comma and arrow in the test': 'let i = 0; while (out.length, ((x) => x < 3)(i)) out.push(i++);',
  'generator': 'function* g() { let i = 0; while (true) yield i++; } for (const v of g()) { if (v > 2) break; out.push(v); }',
  'words in text, patterns and comments': 'const s = "while (1) for (;;)"; /* while (x) */ out.push(s, /while \\(for/.test("while (for")); for (const c of `a${"b"}`) out.push(c);',
};

for (const [name, js] of Object.entries(ENDING)) {
  test(`a loop that ends gives the same: ${name}`, () => {
    const safe = guardScript(js);
    const guarded = run(safe);
    assert.ok(guarded.calls > 0, 'the check is called');
    assert.equal(JSON.stringify(guarded.out), JSON.stringify(run(js).out));
    assert.equal(safe.split('\n').length, js.split('\n').length);
  });
}

for (const js of ['while (true);', 'for (;;);', 'do {} while (1)', 'const a = [1]; for (const x of a) a.push(x);', 'while (true) { try { while (true) {} } catch {} }']) {
  test(`an endless loop is stopped: ${js}`, () => assert.throws(() => run(guardScript(js)), /stopped/));
}

test('a script that does not parse, or has no loop, stays as it is', () => {
  for (const js of ['while (', 'let whiles = 1;', '', 'gsap.to("#a", { x: 1 })']) assert.equal(guardScript(js), js);
});

const doc = (inner) => `<!DOCTYPE html><html><head><script id="spx-gsap">for (;;) {}</script>${inner}</head><body></body></html>`;

test('only the graphic\'s own running scripts are changed, and the check stands before the first', () => {
  const untouched = doc('<script type="application/json">{"a":"for (;;)"}</script><script src="x.js"></script><script>var a = 1</script>');
  assert.equal(guardLoops(untouched), untouched);
  const own = guardLoops(doc('<script>"use strict"; for (;;) {}</script><script id="spx-template-js">while (1) {}</script>'));
  assert.match(own, /^<!DOCTYPE html><html><head><script id="spx-gsap">for \(;;\) \{\}<\/script><script id="spx-loop-guard">/);
  assert.equal(own.split('id="spx-loop-guard"').length, 2);
  assert.match(own, /<script>"use strict"; for \(;typeof __noacgLoop/);
  assert.match(own, /<script id="spx-template-js">while \(typeof __noacgLoop/);
  assert.match(guardLoops(doc('<script type="module">import "x"; while (await f()) {}</script>')), /while \(typeof __noacgLoop/);
});

test('a script that does not run holds no check, and the check stands where it runs', () => {
  const made = guardLoops(doc('<!-- <script>for (;;) {}</script> --><template><script>for (;;) {}</script></template><style>/* <!-- */</style><script>while (1) {}</script>'));
  assert.match(made, /<!-- <script>for \(;;\) \{\}<\/script> --><template><script>for \(;;\) \{\}<\/script><\/template>/);
  assert.match(made, /<\/style><script id="spx-loop-guard">/);
});

/** The check as a document gets it, on a clock the test moves. `turn` ends the running task. */
function installed(made = doc('<script>while (x) {}</script>')) {
  const js = /<script id="spx-loop-guard">([\s\S]*?)<\/script>/.exec(guardLoops(made))[1];
  const said = [];
  let now = 0;
  let reset = () => {};
  const box = { performance: { now: () => now }, setTimeout: () => 0, parent: { postMessage: (m) => said.push(m) }, document: { currentScript: { remove() {} } } };
  box.MessageChannel = class { constructor() { this.port1 = { set onmessage(f) { reset = f; } }; this.port2 = { postMessage() {} }; } };
  box.window = box;
  vm.runInNewContext(js, box);
  /** Loops with `step` milliseconds a round until it is stopped; answers how long that took. */
  const loop = (step, most = Infinity) => {
    const from = now;
    try { for (let i = 0; i < most; i += 1) { box.__noacgLoop(); now += step; } } catch { return now - from; }
    return null;
  };
  return { loop, said, turn: () => reset(), sleep: (ms) => { now += ms; } };
}

test('a loop is stopped after 3 seconds of one task, whether its rounds are quick or slow, and the page hears it once', () => {
  for (const step of [0.01, 1, 200, 900]) {
    const { loop, said } = installed();
    const took = loop(step);
    assert.ok(took >= 3000 && took <= 4000, `${step} ms a round: stopped after ${took}`);
    assert.equal(said.length, 1);
    const second = loop(0.01);
    assert.ok(second <= 30, `the next one after ${second}`);
    assert.equal(loop(0.01), 0, 'and then none at all');
    assert.equal(said.length, 1);
  }
});

test('tasks are not added up, and a computer that slept did not loop', () => {
  const { loop, turn, sleep, said } = installed();
  for (let i = 0; i < 20; i += 1) { assert.equal(loop(10, 200), null); turn(); }
  loop(1, 100);
  sleep(3_600_000);
  assert.equal(loop(1, 100), null);
  assert.equal(said.length, 0);
});

test('the same document is guarded to the same text, so its frame is not loaded again', () => {
  const made = doc('<script>while (x) {}</script>');
  assert.equal(guardLoops(made), guardLoops(made));
});
