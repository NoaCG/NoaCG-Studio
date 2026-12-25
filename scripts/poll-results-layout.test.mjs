// guards: src/templates/poll/results.ts
// The result boards pin one figures column, the widest figures, so every track has the same
// length (pollLayout). Measured while the face is still loading, that width is the fallback's,
// and the tracks would depend on how fast the face arrived (issue #2962): the layout runs again
// once the faces land. The real layout is covered by e2e/catalog-baseline.spec.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/templates/poll/results.ts', import.meta.url), 'utf8');
const start = source.indexOf('const WATCH_JS = `') + 'const WATCH_JS = `'.length;
const runtime = source.slice(start, source.indexOf('`;', start)).replace(/\$\{[^}]+\}/g, '1');

/** A board of rows whose figures measure `fallback` px wide until the faces load, `face` after,
 *  for the final share; a shorter text that a count-up shows measures narrower. */
function board({ loading, hidden = false, fallback = 64.2, face = 93.4 }) {
  let settle, observed = null;
  const fonts = { status: loading ? 'loading' : 'loaded', ready: loading ? new Promise((r) => { settle = r; }) : Promise.resolve() };
  const style = new Map();
  let measures = 0;
  const value = { textContent: '43.2%', getAttribute: (k) => (k === 'data-target' ? '43.2%' : null) };
  const figure = {
    getBoundingClientRect: () => ({ width: hidden ? 0 : (fonts.status === 'loaded' ? face : fallback) * (value.textContent.length / 5) }),
  };
  const host = {
    attrs: {},
    style: { setProperty: (k, v) => style.set(k, v), removeProperty: (k) => { measures++; style.delete(k); } },
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = v; },
    querySelectorAll: (sel) => ({ '.poll-row': [{}, {}], '.poll-row-figures': [figure, figure], '.poll-row-value, .poll-row-count': [value] })[sel] ?? [],
  };
  const document = {
    readyState: 'complete',
    fonts,
    getElementById: (id) => (id === 'poll-rows' ? host : null),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  class ResizeObserver {
    constructor(run) { this.run = run; }
    observe() { observed = this.run; }
    disconnect() { observed = null; }
  }
  const context = {
    document, ResizeObserver,
    pollRebuild() {}, pollBarsGrow() {}, pollPaintState() {}, pollResetBoard() {}, motionSpeed: () => 1,
  };
  vm.runInNewContext(runtime, context);
  const land = async () => { fonts.status = 'loaded'; settle(); await fonts.ready; await null; };
  const show = () => { hidden = false; observed(); };
  return { show, observing: () => observed !== null, column: () => style.get('--poll-fig-w'), measures: () => measures, land, context, value };
}

test('a column measured while the face loads is measured again in the face', async () => {
  const b = board({ loading: true });
  assert.equal(b.column(), '65px'); // the fallback's figures, for now
  await b.land();
  assert.equal(b.column(), '94px');
});

test('rebuilds while the face loads wait for it once', async () => {
  const b = board({ loading: true });
  b.context.pollRebuild();
  b.context.pollRebuild();
  const before = b.measures();
  await b.land();
  assert.equal(b.measures(), before + 1);
  assert.equal(b.column(), '94px');
});

test('with the faces already in, the board lays out once', async () => {
  const b = board({ loading: false });
  assert.equal(b.column(), '94px');
  await null; await null;
  assert.equal(b.measures(), 1);
});

test('a face landing mid count-up measures the final share, and leaves the count where it was', async () => {
  const b = board({ loading: true });
  b.value.textContent = '9%';
  await b.land();
  assert.equal(b.column(), '94px');
  assert.equal(b.value.textContent, '9%');
});

test('a board loaded before it is shown is measured once it is on the page', () => {
  const b = board({ loading: false, hidden: true });
  assert.equal(b.column(), undefined);
  b.context.pollRebuild();
  assert.equal(b.observing(), true);
  b.show();
  assert.equal(b.column(), '94px');
  assert.equal(b.observing(), false);
});
