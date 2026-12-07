// guards: src/templates/shared/textFit.ts, src/blocks/animMigration.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { parse } from 'acorn';
import { TEXT_FIT_RUNTIME_JS, preparePlacedTextOutput } from '../src/templates/shared/textFit.ts';

const old = readFileSync(new URL('../e2e/fixtures/editor-projects/placed-text-fit-v1.txt', import.meta.url), 'utf8');
// The bisecting fitter as emitted from 2026-11-13, before the late-face refit (#775).
const v2 = readFileSync(new URL('../e2e/fixtures/editor-projects/placed-text-fit-v2.txt', import.meta.url), 'utf8');
// The layout-space fitter with the first late-face refit, which listened only from ready on (#3034).
const v3 = readFileSync(new URL('../e2e/fixtures/editor-projects/placed-text-fit-v3.txt', import.meta.url), 'utf8');

test('only one complete known old emitted block is prepared, with surrounding bytes intact', () => {
  assert.equal(createHash('sha256').update(old).digest('hex'), 'e98eadc644f079d5287996ffacf8fff8cca8a871ce0ecb1488623d1d19314592');
  assert.equal(createHash('sha256').update(v2).digest('hex'), 'd2a302a04eac45c7f5d26241550919c74841f6f372a491f2e47ce106b7b08e57');
  assert.equal(createHash('sha256').update(v3).digest('hex'), '851dc9b6f78a57a181b2cc8f677aa63c4bb7d7122f70299dd3dc61a9a7d594ff');
  for (const known of [old, v2, v3]) for (const newline of ['\n', '\r\n']) {
    const saved = known.replace(/\n/g, newline), live = TEXT_FIT_RUNTIME_JS.replace(/\n/g, newline);
    const before = '// Author $& and mixed line endings\r\nvar privateData = "keep";\n';
    const after = '\r\n// source/animation/field sentinels $` $\'\n';
    assert.equal(preparePlacedTextOutput(before + saved + after), before + live + after);
    assert.equal(preparePlacedTextOutput(before + live + after), before + live + after);
  }
});

test('the current runtime refits when a face lands after ready, listening from the start (#775, #3034)', () => {
  const heard = [], readies = [];
  const context = { document: { readyState: 'loading', addEventListener() {}, querySelectorAll: () => [],
    fonts: { ready: { then: settled => readies.push(settled) }, addEventListener: (type, fn) => heard.push([type, fn]) } } };
  runInNewContext(TEXT_FIT_RUNTIME_JS, context);
  // Added at once, so a renderer that disposes the graphic before ready can remove it.
  assert.deepEqual(heard.map(([type]) => type), ['loadingdone']);
  const order = [];
  context.stretchDesignWidth = () => order.push('stretch');
  context.fitPlacedText = () => order.push('fit');
  heard[0][1]();
  assert.deepEqual(order, [], 'faces that load with the page are the ready pass\'s');
  for (const settled of readies) settled();
  heard[0][1]();
  assert.deepEqual(order, ['stretch', 'fit'], 'a late face refits as it lands, as update() does: widen, then shrink');
});

test('custom, partial, duplicate, newer, unknown and SVG runtimes stay byte-identical', () => {
  for (const js of [old.replace('var FIT_MIN_RATIO = 0.55;', 'var FIT_MIN_RATIO = 0.6;'), old.slice(30), old + '\n' + old,
    old + '\n' + TEXT_FIT_RUNTIME_JS, v2.replace('settle < 12', 'settle < 20'), v2 + '\n' + v2,
    v3.replace('fitPlacedText();\n    });', 'myRefit();\n    });'), v3 + '\n' + v3,
    v2 + TEXT_FIT_RUNTIME_JS.slice(TEXT_FIT_RUNTIME_JS.indexOf('\n\n// …and whenever')).replace('fitPlacedText();\n    });', 'myRefit();\n    });'), TEXT_FIT_RUNTIME_JS, 'function fitPlacedText() { /* mine */ }',
    'function fitSvgText() {}\n' + old, 'function update(data) { return data; }\r\n']) assert.equal(preparePlacedTextOutput(js), js);
});

// Independent renderer oracle: hinted widths are quantized, not proportional to size.
// The contract is containment or the legibility floor, never the fitter's own formula.
function model(runtime, { room = 1043, width = size => Math.round(size) * 22.25, design = 48 } = {}) {
  let reads = 0;
  const size = () => parseFloat(el.style.fontSize) || design;
  // Old runtimes read screen boxes, the current one layout widths; both count as geometry reads.
  const slot = { nodeType: 1, getBoundingClientRect: () => { reads++; return { width: room }; } };
  const el = { style: { fontSize: '' }, parentNode: slot, getBoundingClientRect: () => { reads++; return { width: width(size()) }; } };
  const style = node => ({ fontSize: String(size()), boxSizing: 'content-box', paddingLeft: '0px', paddingRight: '0px',
    borderLeftWidth: '0px', borderRightWidth: '0px', get width() { reads++; return (node === slot ? room : width(size())) + 'px'; } });
  const context = { document: { readyState: 'loading', addEventListener() {}, querySelectorAll: () => [el] },
    window: { getComputedStyle: style } };
  runInNewContext(runtime, context);
  const fit = () => { reads = 0; context.fitPlacedText(); return { size: size(), width: width(size()), reads }; };
  return { fit, room, design };
}

test('the old runtime fails a hinted-width control; the bounded solver fits and refits deterministically', () => {
  assert.ok(model(old).fit().width > 1043, 'the independent control exposes the original defect');
  const m = model(TEXT_FIT_RUNTIME_JS), first = m.fit();
  assert.ok(first.width <= m.room);
  assert.ok(first.size >= m.design * .55 && first.size <= m.design);
  assert.ok(first.reads <= 18);
  assert.ok(Math.round(first.size + .01) * 22.25 > m.room, 'does not over-shrink past the observed bracket');
  assert.deepEqual(m.fit(), first);
});

test('unfittable content retains the floor, short content the design size; emitted JS stays ES5', () => {
  for (const width of [size => size * 1000, size => size * 2]) {
    const m = model(TEXT_FIT_RUNTIME_JS, { width }), fitted = m.fit();
    assert.ok(fitted.reads <= 18);
    assert.equal(fitted.size, fitted.width > m.room ? m.design * .55 : m.design);
  }
  assert.doesNotThrow(() => parse(TEXT_FIT_RUNTIME_JS, { ecmaVersion: 5 }));
});
