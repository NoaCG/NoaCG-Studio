// guards: src/validation/stressValues.ts, src/validation/runtimeBench.ts, src/bridge/bridgeApi.ts
//
// One source for the stress values (#3086). `noacg validate`'s bench-stress pass and the stress
// frame (`noacg screenshot --state stress`) read the same data, so a frame that looks clean is
// the frame the gate judged. The bench used to put a 60-character name in the FIRST text field
// whatever its title: a scorebug whose first field is a three-letter tag failed bench-stress over
// a value that cannot occur, and its second name field was only doubled.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { benchValues, defaultData, stressData } from '../src/validation/stressValues.ts';

const template = (fields) => ({ fields });
const scorebug = template([
  { field: 'f0', ftype: 'textfield', title: 'Team tag', value: 'HOM' },
  { field: 'f1', ftype: 'textfield', title: 'Player name', value: 'Alex' },
  { field: 'f2', ftype: 'textfield', title: 'Away team', value: 'AWAY' },
  { field: 'f3', ftype: 'number', title: 'Score', value: '0' },
  { field: 'f4', ftype: 'button', title: 'Go', value: '' },
]);

test('a tag first and a name second: the long name goes in the name, never the tag', () => {
  const v = benchValues(scorebug, 'stress');
  assert.equal(v.f0, 'HOM HOM');
  assert.equal(v.f1, 'Alexandra Konstantopoulos-Vandermeulen');
  // A short all-caps name gets the long one in its own case.
  assert.equal(v.f2, 'BORUSSIA MÖNCHENGLADBACH');
  assert.equal(v.f3, '188');
});

test('the bench and the stress frame stress with the same values', () => {
  assert.deepEqual(benchValues(scorebug, 'stress'), stressData(scorebug));
});

test('both doors take the recipe from this module, not a copy of their own', () => {
  const bench = readFileSync(new URL('../src/validation/runtimeBench.ts', import.meta.url), 'utf8');
  const bridge = readFileSync(new URL('../src/bridge/bridgeApi.ts', import.meta.url), 'utf8');
  assert.match(bench, /benchValues\(template, 'stress'\)/);
  assert.match(bridge, /\bstressData\b[^;]*from '\.\.\/validation\/stressValues'/);
  assert.doesNotMatch(bridge, /function stressData/);
});

test('a non-name field is doubled, a number gains a digit, a list shows its longest option', () => {
  const v = stressData(template([
    { field: 'h', ftype: 'textfield', title: 'Headline', value: 'Breaking' },
    { field: 'n', ftype: 'number', title: 'Raised', value: '124213' },
    { field: 'l', ftype: 'textarea', title: 'Names', value: '# Cast\nOne\n\nTwo' },
    { field: 'e', ftype: 'textarea', title: 'Rows', value: '' },
    { field: 'd', ftype: 'dropdown', title: 'Answers shown', value: '2', items: [{ text: '2', value: '2' }, { text: '4', value: '4' }] },
  ]));
  assert.deepEqual(v, {
    h: 'Breaking Breaking',
    n: '1888888',
    l: '# Cast Cast\nOne One\n\nTwo Two',
    e: 'Stress line one\nStress line two\nStress line three',
    d: '4',
  });
});

test('the other bench passes keep their values; controls are left out of the frame data', () => {
  assert.deepEqual(benchValues(scorebug, 'marker').f0, 'Bench f0 marker');
  assert.equal(benchValues(scorebug, 'default').f3, '0');
  assert.equal('f4' in defaultData(scorebug), false);
});

test('a list line doubles its last cell, never its markup', () => {
  const v = stressData(template([
    { field: 'r', ftype: 'textarea', title: 'Rows', value: '# Cast\r\nProducer | Jane Doe\r\n18:00 | News\r\nBREAKING\tStorm warning' },
  ]));
  assert.equal(v.r, '# Cast Cast\nProducer | Jane Doe Jane Doe\n18:00 | News News\nBREAKING\tStorm warning Storm warning');
});
