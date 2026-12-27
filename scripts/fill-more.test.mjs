// covers: src/control/fillMore.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillMatches as matches } from '../src/control/fillMore.ts';

const holds = (field, text) => field.kind !== 'number' || Number.isFinite(Number(text));
const fillMatches = (graphics, offered, bindings, refuses) => matches(graphics.map((g) => ({ cues: [], ...g })), offered, bindings, refuses, holds);

const field = (key, label, kind = 'text') => ({ key, label, kind });
const offered = [
  { path: 'sheet.s1.values.Home', label: 'Home', sample: 'Ann', key: 'f7' },
  { path: 'sheet.s1.values.Away', label: 'Away', sample: 'Bo' },
  { path: 'sheet.s1.values.Score', label: 'Score', sample: 'abc' },
  { path: 'sheet.s1.values.Title', label: 'Title', sample: 'Cup' },
];
const none = () => false;
const names = (found) => found.map((m) => [m.graphic, m.entries.map((e) => `${e.fieldId}=${e.path.split('.').pop()}`).join(' '), m.of, m.clear]);

test('a graphic is matched by the names of its fields, and ticked when most of it is named', () => {
  assert.deepEqual(names(fillMatches([
    { name: 'Versus', fields: [field('f0', 'Home'), field('f1', 'away'), field('f2', 'Logo', 'image')] },
    { name: 'Host', fields: [field('f0', 'Name'), field('f1', 'Title')] },
    { name: 'Card', fields: [field('f0', 'Title')] },
    { name: 'Ticker', fields: [field('f7', 'News')] },
  ], offered, undefined, none)), [
    ['Versus', 'f0=Home f1=Away', 2, true],
    ['Host', 'f1=Title', 2, false],
    ['Card', 'f0=Title', 1, false],
  ]);
});

test('a graphic that follows anything is left alone, and so is a refused field or a value that does not fit', () => {
  const versus = { name: 'Versus', fields: [field('f0', 'Home'), field('f1', 'Away'), field('f2', 'Score', 'number')] };
  assert.deepEqual(fillMatches([versus], offered, { Versus: { f9: 'match.x' } }, none), []);
  assert.deepEqual(names(fillMatches([versus], offered, {}, (graphic, key) => graphic === 'Versus' && key === 'f1')), [['Versus', 'f0=Home', 2, false]]);
});

test('two rows of one name are never guessed between', () => {
  const twice = [...offered, { path: 'sheet.s1.values.B home', label: 'Home', sample: 'Cy' }];
  assert.deepEqual(fillMatches([{ name: 'One', fields: [field('f0', 'Home')] }], twice, {}, none), []);
});

test('a graphic whose cues differ, or that would show one row twice, is offered and not ticked', () => {
  const guest = { name: 'Guest', fields: [field('f0', 'Home'), field('f1', 'Away')] };
  const clear = (cues, fields = guest.fields) => fillMatches([{ ...guest, fields, cues }], offered, {}, none).map((m) => [m.differs, m.clear]);
  assert.deepEqual(clear([{ f0: 'Ann', f1: 'Bo' }, { f0: 'Ann', f1: 'Bo' }]), [[false, true]]);
  assert.deepEqual(clear([{ f0: 'Ann', f1: 'Bo' }, { f0: 'Cy', f1: 'Bo' }]), [[true, false]]);
  assert.deepEqual(clear([], [field('f0', 'Home'), field('f1', 'Home')]), [[false, false]]);
});
