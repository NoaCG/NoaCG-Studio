// guards: src/control/quickControls.ts
//
// WHICH OF A GRAPHIC'S CONTROLS CAN BE BUTTONS OF A PAGE (docs/work-specs/dashboard-pages/quick-rules.md Q1, Q2, Q7).

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { controlsOffAir, graphicControls } = await import('../src/control/panelActions.ts');
const { addedAtOnce, filledIn, findQuick, quickControls, quickPoint, stepAction, stepOfButton } = await import('../src/control/quickControls.ts');

const text = (key, label) => ({ key, label, kind: 'text', defaultValue: '' });
const number = (key, label) => ({ key, label, kind: 'number', defaultValue: 0 });
const press = (event, label, over = {}) => ({ event, label, section: 'Match', order: 1, ...over });
const BUG = {
  fields: [text('f0', 'Team A'), number('f1', 'Score A'), text('f2', 'Team B'), number('f3', 'Score B')],
  buttons: [press('goalA', 'Goal', { labelTemplate: 'Goal {f0|A}', section: 'Goal', adjust: { f1: 1 } }), press('goalB', 'Goal', { labelTemplate: 'Goal {f2|B}', section: 'Goal', adjust: { f3: 1 } }), press('start', 'Start clock')],
};
const list = ({ fields, buttons }, { values = null, next = false, arrange } = {}) => {
  const sel = { selectedGraphic: 'BUG', selectedLayerLive: true, editingIsLive: true, airCue: { id: 'c', label: 'c' } };
  const machine = { buttons, descriptors: fields, path: new Set(), legality: {} };
  return quickControls(graphicControls({ graphic: 'BUG', machine, sel, live: 'c', state: null, aired: values, arrange, candidate: [] }), { fields, buttons, values, next });
};
const said = (l) => l.map((c) => `${c.control}${c.option === undefined ? '' : `=${c.option}`} ${c.name}`);

test('a scorebug offers its figures by the teams names, then its actions, then Next', () => {
  assert.deepEqual(said(list(BUG, { values: { f0: 'FALCONS', f2: 'BEARS', f1: '2', f3: '0' }, next: true })), [
    'step:f1 FALCONS', 'step:f3 BEARS', 'event:goalA Goal FALCONS', 'event:goalB Goal BEARS', 'event:start Start clock', 'next Next',
  ]);
  assert.deepEqual(said(list(BUG)).slice(0, 2), ['step:f1 Team A', 'step:f3 Team B']);
});

test('Add all leaves out an action that a plus already is, and it can still be found', () => {
  const all = list(BUG);
  assert.deepEqual(addedAtOnce(all).map((c) => c.control), ['step:f1', 'step:f3', 'event:start']);
  assert.equal(findQuick(all, { control: 'event:goalA' }).counts, true);
  assert.equal(findQuick(all, { control: 'event:gone' }), null);
  assert.deepEqual(quickPoint('g1', all[0]), { kind: 'control', target: 'g1', control: 'step:f1' });
});

test('plus is the action that moves exactly this step of this figure and nothing else', () => {
  const buttons = [
    press('both', 'x', { adjust: { f1: 1, f3: 1 } }), press('typed', 'x', { adjust: { f1: 1 }, typed: true }), press('read', 'x', { adjust: { f1: 1 }, payload: ['f0'] }),
    press('three', '+3', { adjust: { f1: 3 } }), press('goal', 'Goal', { adjust: { f1: 1 } }), press('undo', 'x', { adjust: { f1: -1 }, destructive: true }),
  ];
  assert.equal(stepAction(buttons, 'f1', 1).event, 'goal');
  assert.equal(stepAction(buttons, 'f1', 3).event, 'three');
  assert.equal(stepAction(buttons, 'f1', -1), null);
  assert.equal(stepAction(buttons, 'f3', 1), null);
});

test('a choice is one button for each option, and one that is too long is one action', () => {
  const pick = (n) => ({ fields: [{ key: 'f5', label: 'Team', kind: 'select', defaultValue: '', options: [{ label: '—', value: '' }, ...Array.from({ length: n }, (_, i) => ({ label: `Team ${i + 1}`, value: `t${i + 1}` }))] }], buttons: [press('pick', 'Winner', { payload: ['f5'] })] });
  const [first, ...rest] = list(pick(8));
  assert.deepEqual([first.option, first.name, first.of, first.button.set, first.sets, first.counts], ['t1', 'Team 1', 'Winner', { f5: 't1' }, { field: 'f5', value: 't1' }, false]);
  assert.equal(rest.length, 7);
  assert.deepEqual(said(list(pick(9))), ['event:pick Winner']);
});

test('alike words are told apart by their section, and a hidden control is offered all the same', () => {
  const quiz = { fields: [], buttons: [press('a', '+1', { section: 'Ann' }), press('b', '+1', { section: 'Ben' }), press('c', 'Reveal', { section: 'Show' })] };
  assert.deepEqual(said(list(quiz)), ['event:a Ann +1', 'event:b Ben +1', 'event:c Reveal']);
  assert.deepEqual(said(list(quiz, { arrange: { c: { hidden: true } } })).sort(), ['event:a Ann +1', 'event:b Ben +1', 'event:c Reveal']);
});

test('a saved step is a whole number from 1 to 99, or 1', () => {
  assert.deepEqual([3, 99, 100, 0, -2, 1.5, '3', undefined].map(stepOfButton), [3, 99, 1, 1, 1, 1, 1, 1]);
});

test('filling takes a graphic with an action, a choice or a score, and no percentage of a results board', () => {
  const only = (...fields) => filledIn(list({ fields, buttons: [] }, { next: true }));
  assert.equal(filledIn(list(BUG)), true);
  assert.equal(only(number('f1', 'Home'), number('f2', 'Away')), true);
  assert.equal(only(number('f1', 'Candidate votes')), false);
  assert.equal(only({ ...number('f1', 'Counted (%)'), defaultValue: 64.3 }, number('f2', 'Seats')), false);
  assert.equal(only(text('f0', 'Name')), false);
});

test('off air a control has the words that the next Take gives it, and on air its own', () => {
  const sel = { selectedGraphic: 'BUG', selectedLayerLive: false, editingIsLive: false, airCue: null };
  const machine = { buttons: BUG.buttons, descriptors: BUG.fields, path: new Set(), legality: {} };
  const words = (live, values) => {
    const g = graphicControls({ graphic: 'BUG', machine, sel, live, state: null, aired: live ? { f0: 'FALCONS', f2: 'BEARS' } : null, candidate: [] });
    return JSON.stringify(controlsOffAir(g, machine, values, undefined).arranged);
  };
  assert.match(words(null, { f0: 'FALCONS', f2: 'BEARS' }), /Goal FALCONS/);
  assert.match(words(null, null), /Goal A/);
  assert.match(words('c', { f0: 'OTHER' }), /Goal FALCONS/);
});
