// guards: src/control/unreadFields.ts
//
// A CONNECTED FIELD WITH NOTHING TO SHOW YET (#4119): which fields would air the graphic's own
// sample, and what the operator reads. That a Take is then refused, an Update and a Snap leave the field
// and a timed end does not take the cue are scripts/graphic-verbs.test.mjs, scripts/cue-arm-engine.test.mjs
// and scripts/cue-auto.test.mjs; the page's walk is e2e/production-data.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';

const { nativeSamples, typedSamples, unreadFields, unreadReason, valuesOnTheWay } = await import('../src/control/unreadFields.ts');

const field = (key, defaultValue, kind = 'text') => ({ key, label: key.toUpperCase(), kind, defaultValue });
const FIELDS = [field('f0', 'Coalition talks reach midnight deadline'), field('f1', 'BREAKING'), field('f2', ''), field('f3', '#ff0000', 'color'), field('n0', 0, 'number'), field('n1', 2, 'number')];
const bound = { f0: 'file.src1.values.f0', f1: 'show.label' };
const keys = (o) => unreadFields({ bound, tree: {}, values: {}, samples: () => nativeSamples(FIELDS), ...o }).map((f) => f.key);

test('a connected field whose path holds nothing counts while its cue holds the authored sample, or no value', () => {
  assert.deepEqual(keys({}), ['f0', 'f1']);
  assert.deepEqual(keys({ values: { f0: 'Coalition talks reach midnight deadline', f1: 'JUST IN' } }), ['f0'], 'text typed for a shared value may go');
  assert.deepEqual(keys({ values: { f0: 'The sample of an older copy', f1: 'JUST IN' } }), ['f0'], 'a field a source fills airs no text of its own');
  assert.deepEqual(keys({ values: { f0: '', f1: 'JUST IN' } }), [], 'blank is no sample');
  assert.deepEqual(keys({ tree: { file: { src1: { values: { f0: null } } } } }), ['f0', 'f1'], 'null is nothing');
});

test('a value that is there counts as read, an empty one included, and nothing else is looked at then', () => {
  const tree = { file: { src1: { values: { f0: '' } } }, show: { label: 'LIVE' } };
  assert.deepEqual(keys({ tree, samples: () => assert.fail('asked for the samples with every value there') }), []);
  assert.deepEqual(keys({ bound: undefined, samples: () => assert.fail('asked with nothing connected') }), []);
});

test('a field that is not connected, a blank default, a zero and a colour are not samples', () => {
  const all = { f2: 'a.b', f3: 'a.c', n0: 'a.d', n1: 'a.e' };
  assert.deepEqual(keys({ bound: all }), ['n1']);
  assert.deepEqual(keys({ bound: all, values: { n1: '2' } }), ['n1'], 'the text of the same number is still the sample');
});

test('typed OGraf data goes by the defaults its graphic declares', () => {
  const node = (extra) => ({ path: '', type: 'string', ...extra });
  const declared = { status: 'ok', fields: node({ type: 'object', properties: [
    { key: 'name', required: true, node: node({ title: 'Name', default: 'Jane Doe' }) },
    { key: 'side', required: true, node: node({ default: 'left', enum: ['left', 'right'] }) },
    { key: 'rows', required: false, node: node({ type: 'array', default: ['One'] }) },
    { key: 'plain', required: false, node: node({}) },
  ] }) };
  const of = (values, tree = {}) => unreadFields({ typed: true, bound: { name: 'a.n', side: 'a.s', rows: 'a.r' }, tree, values, samples: () => typedSamples(declared) }).map((f) => f.label);
  assert.deepEqual(of({ name: 'Jane Doe', side: 'left', rows: ['One'] }), ['Name', 'rows']);
  assert.deepEqual(of({ name: 'Aino', rows: ['One', 'Two'] }), []);
  assert.deepEqual(of({ name: null, rows: [] }), [], 'a null goes as null, never as the default');
  assert.deepEqual(of({ rows: ['One'] }, { a: { n: null, r: [{ name: 'Visitors', score: 7 }] } }), [], 'a list of objects and a null are values, sent as they are');
  assert.deepEqual(typedSamples({ status: 'absent' }), []);
});

test('the values are on their way only while a published page has a key to read them by', () => {
  assert.equal(valuesOnTheWay(true, { dataKey: undefined, treeRead: false }), true);
  assert.equal(valuesOnTheWay(true, { dataKey: 'k', treeRead: false }), true);
  assert.equal(valuesOnTheWay(true, { dataKey: null, treeRead: false }), false, 'signed out, for good');
  assert.equal(valuesOnTheWay(true, { dataKey: 'k', treeRead: true }), false);
  assert.equal(valuesOnTheWay(false, { dataKey: null, treeRead: false }), false);
});

test('the reason names the first field, how many more, and the source', () => {
  const [a, b] = nativeSamples(FIELDS);
  const sources = [{ id: 'src1', label: 'headlines.csv' }];
  assert.equal(unreadReason([], bound, sources), null);
  assert.equal(unreadReason([a], bound, sources), 'Not ready: “F0” has nothing from headlines.csv yet.');
  assert.equal(unreadReason([a, b], bound, sources), 'Not ready: “F0” and 1 more have nothing from headlines.csv yet.');
  assert.equal(unreadReason([b], bound, sources), 'Not ready: “F1” has no shared value yet.');
});
