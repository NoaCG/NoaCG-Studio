// covers: src/control/airDesign.ts
// PROGRAM says when a graphic on air has another design on the outputs (issue #4172).
import test from 'node:test';
import assert from 'node:assert/strict';
import { otherDesigns } from '../src/control/airDesign.ts';

const v1 = { n: 1, h: 'one' };
const v2 = { n: 2, h: 'two' };
const ready = (v, chg) => ({ n: 2, of: 2, v, is: [], ...(chg ? { chg: { of: 1, n: 1, v: v2, ...chg } } : {}) });
const ask = (over) => otherDesigns({ edited: [], published: v2, outputs: [], before: [], ...over });

test('an edit that is not published differs', () => {
  assert.deepEqual(ask({ edited: ['Quiz'] }), ['Quiz']);
  assert.deepEqual(ask({ edited: ['Quiz'], published: null }), []);
});

test('through a publish it stays said until the graphic is taken again', () => {
  const before = ['Quiz'];
  assert.deepEqual(ask({ before, outputs: [ready(v1)] }), before);
  assert.deepEqual(ask({ before, outputs: [ready(v1, { s: 'preparing', w: [] })] }), before);
  assert.deepEqual(ask({ before, outputs: [ready(v1, { s: 'waiting', air: 1 })] }), before, 'a reload of the whole output names no graphic');
  assert.deepEqual(ask({ before, outputs: [ready(v1, { s: 'waiting', w: ['Quiz'] })] }), before);
  assert.deepEqual(ask({ before, outputs: [ready(v2)] }), []);
});

test('a page opened while the design waits says it too, and one taken of two is dropped', () => {
  const outputs = [ready(v1, { s: 'waiting', w: ['Score'] })];
  assert.deepEqual(ask({ outputs }), ['Score']);
  assert.deepEqual(ask({ outputs, before: ['Quiz', 'Score'] }), ['Score']);
});

test('a change that did not prepare leaves the old design on air', () => {
  assert.deepEqual(ask({ outputs: [ready(v1, { s: 'failed', w: [], is: [{ k: 'script', g: 'Quiz' }] })] }), ['Quiz']);
});

test('a report about an older publish says nothing about this one', () => {
  assert.deepEqual(ask({ outputs: [ready(v2, { s: 'waiting', v: v1, w: ['Quiz'] })] }), []);
});

test('a graphic whose change is still being built airs its old design if it is taken now', () => {
  assert.deepEqual(ask({ outputs: [ready(v1, { s: 'preparing', w: [], b: ['Quiz'] })] }), ['Quiz']);
});
