// guards: src/control/quickButton.ts
//
// WHAT A BUTTON THAT IS A GRAPHIC'S OWN CONTROL SHOWS AND PRESSES (docs/work-specs/dashboard-pages/quick-rules.md Q1, Q2, Q5).

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { CONTROL_GONE, GRAPHIC_GONE, groupWord, ownAction, quickPart, quickState, quickWords } = await import('../src/control/quickButton.ts');

const goal = { event: 'goal', label: 'Goal', section: '', order: 1, adjust: { f1: 1 } };
const start = { event: 'start', label: 'Start clock', section: '', order: 2 };
const LIST = [
  { kind: 'figure', control: 'step:f1', name: 'FALCONS', field: { key: 'f1', label: 'Score', kind: 'number', defaultValue: 0 } },
  { kind: 'action', control: 'event:goal', name: 'Goal', button: goal, counts: true, covered: true },
  { kind: 'action', control: 'event:start', name: 'Start clock', button: start, counts: false, covered: false },
  { kind: 'action', control: 'event:win', option: 'a', of: 'Winner', name: 'FALCONS', button: { ...start, event: 'win', set: { f5: 'a' } }, counts: false, covered: false, sets: { field: 'f5', value: 'a' } },
  { kind: 'next', control: 'next', name: 'Next' },
];
const graphic = (over = {}) => ({
  name: 'BUG', list: LIST, buttons: [goal, start], live: 'c1', known: true, held: true, typed: false, cue: 'c1', cues: 1, values: { f1: '3', f5: 'a' },
  bound: {}, shared: {}, fixed: () => false, legal: () => true, showing: () => false, first: () => undefined, settled: true, advances: true, ...over,
});
const point = (control, over = {}) => ({ kind: 'control', target: 'g1', control, ...over });
const SCORE = point('step:f1');
const pressed = async (g, b, half = 0) => { const runs = []; await quickPart(g, b, half, async (what) => { runs.push(what); return { outcome: 'accepted' }; }).run(); return runs; };

test('a figure shows what is on air, and off air what the next Take would show', () => {
  const on = quickState(graphic(), SCORE);
  assert.deepEqual([on.kind, on.name, on.figure.value, on.word, on.refused], ['figure', 'FALCONS', '3', '', null]);
  const off = quickState(graphic({ live: null }), SCORE);
  assert.deepEqual([off.figure.value, off.word, off.refused], ['3', 'Off air', null]);
});

test('a figure nobody can say is a dash and says why it does not count; a shared one counts all the same', () => {
  const dash = (over) => { const s = quickState(graphic(over), SCORE); return [s.figure.value, s.refused]; };
  assert.deepEqual(dash({ known: false }), ['–', 'Checking what is on air.']);
  assert.match(dash({ live: null, cues: 2, values: null })[1], /Several cues use BUG/);
  assert.match(dash({ live: null, cues: 0, values: null })[1], /No cue uses BUG/);
  assert.match(dash({ fixed: () => true })[1], /its source/);
  assert.match(dash({ typed: true, values: null })[1], /typed data/);
  assert.notEqual(dash({ held: false })[1], null);
  assert.match(dash({ bound: { f1: 'sheet.s1.home' }, shared: { f1: '7' } })[1], /its source/);
  const shared = { bound: { f1: 'match.home' } };
  assert.deepEqual(dash({ ...shared, shared: null, known: false, live: null, cues: 3 }), ['–', null]);
  assert.deepEqual(dash({ ...shared, shared: { f1: '7' }, live: null, cues: 3 }), ['7', null]);
  assert.deepEqual(dash({ ...shared, shared: {} }), ['0', null]);
});

test('a half presses its figure by the button\'s own step', async () => {
  assert.deepEqual(await pressed(graphic(), SCORE, 1), [{ is: 'count', field: 'f1', delta: 1 }]);
  assert.deepEqual(await pressed(graphic(), { ...SCORE, by: 3 }, -1), [{ is: 'count', field: 'f1', delta: -3 }]);
});

test('plus is the graphic\'s own action only for exactly that step, and where it would go now', () => {
  assert.equal(ownAction(graphic(), 'f1', 1), goal);
  for (const delta of [-1, 3]) assert.equal(ownAction(graphic(), 'f1', delta), null);
  for (const over of [{ legal: () => false }, { settled: false }, { live: null }]) assert.equal(ownAction(graphic(over), 'f1', 1), null);
  assert.equal(ownAction(graphic({ bound: { f1: 'match.home' }, shared: null }), 'f1', 1), null, 'its action would wait for the shared data');
  assert.equal(ownAction(graphic({ bound: { f1: 'match.home' } }), 'f1', 1), goal);
});

test('an action, an option and Next go only on air, and an option that is on does nothing', async () => {
  for (const b of [point('event:start'), point('event:win', { option: 'a' }), point('next')]) {
    assert.equal(quickState(graphic({ live: null }), b).refused, 'BUG is off air');
    assert.equal(quickState(graphic({ known: false }), b).refused, 'Checking what is on air.');
  }
  assert.deepEqual(await pressed(graphic(), point('event:start')), [{ is: 'event', button: start }]);
  assert.deepEqual(await pressed(graphic(), point('next')), [{ is: 'next' }]);
  const win = point('event:win', { option: 'a' });
  assert.equal(quickState(graphic(), win).on, true);
  assert.deepEqual(await pressed(graphic(), win), []);
  const typed = (b) => quickState(graphic({ typed: true }), b).refused;
  assert.deepEqual([typed(point('next')), typed(point('event:start'))], [null, 'Live controls do not reach typed data yet.'], 'Next carries no figure');
  assert.equal(quickState(graphic({ settled: false }), win).on, false);
  assert.equal((await pressed(graphic({ settled: false }), win)).length, 1);
  assert.match(quickState(graphic({ advances: false }), point('next')).refused, /last step/);
  assert.match(quickState(graphic({ legal: () => false, first: () => 'Show' }), point('event:start')).refused, /Press Show first/);
});

test('what is gone says so and sends nothing', async () => {
  assert.equal(quickState(undefined, SCORE).word, GRAPHIC_GONE);
  assert.equal(quickState(graphic(), point('event:old')).word, CONTROL_GONE);
  assert.equal(quickState(graphic(), point('event:win', { option: 'z' })).word, CONTROL_GONE);
  assert.deepEqual(await pressed(undefined, SCORE, 1), []);
  assert.notEqual(quickPart(graphic(), point('event:old'), 0, async () => ({ outcome: 'accepted' })).refused, null);
  // A half of a button that is a whole one by now.
  assert.deepEqual(await pressed(graphic(), point('event:start'), 1), []);
});

test('what a press is about: the shared place, or the cue on air, or that there is none; and its step', () => {
  const of = (g, b, half) => { const p = quickPart(g, b, half, async () => ({ outcome: 'accepted' })); return [p.about, p.set, p.counts]; };
  assert.deepEqual(of(graphic(), SCORE, 1), ['c1', 1, true]);
  assert.deepEqual(of(graphic({ live: null }), { ...SCORE, by: 2 }, 1), ['c1', 2, true], 'the same figure, on air or off');
  assert.deepEqual(of(graphic({ live: null }), point('event:goal'), 0)[0], null);
  assert.deepEqual(of(graphic({ live: null, bound: { f1: 'match.home' } }), SCORE, 1), ['=match.home', 1, true]);
  assert.deepEqual(of(graphic(), point('event:goal'), 0), ['c1', undefined, true]);
  assert.deepEqual(of(graphic(), point('next'), 0), ['c1', undefined, false]);
});

test('a group\'s name line says that its one graphic is off air, for its Small buttons (Q10)', () => {
  const group = (size, ...buttons) => ({ size, buttons: buttons.map((b, i) => ({ id: `b${i}`, ...b })) });
  const word = (g, over = { live: null }) => groupWord(g, () => over && graphic(over));
  const one = group('S', SCORE, point('next'));
  assert.deepEqual([word(one), word(one, { known: false, live: null }), word(one, {}), word(one, null)], ['Off air', 'Checking', '', '']);
  assert.equal(word(group('N', SCORE, point('next'))), '', 'Normal ones say it themselves');
  assert.equal(word(group('N', SCORE, { ...point('next'), size: 'S' })), 'Off air');
  assert.equal(word(group('S', { ...SCORE, size: 'L' })), '');
  assert.equal(word(group('S', SCORE, { ...SCORE, target: 'g2' })), '', 'two graphics');
  assert.equal(word(group('S', SCORE, { kind: 'cue', target: 'g1' })), '', 'a cue');
  assert.equal(word(group('S')), '');
});

test('a reset and a destructive action have an outline of their own (Q10)', () => {
  const button = (over) => quickState(graphic({ live: null, list: [{ ...LIST[2], button: { ...start, ...over } }] }), point('event:start')).resets;
  assert.deepEqual([button({}), button({ destructive: true }), button({ event: 'clockReset' })], [false, true, true]);
});

test('waiting-rules.md S1: a figure that goes to PREVIEW says so to the page, and a choice from a newer version counts nowhere', async () => {
  const first = { ...SCORE, counts: 'preview' };
  assert.deepEqual(await pressed(graphic(), first, 1), [{ is: 'count', field: 'f1', delta: 1, to: 'preview' }]);
  assert.deepEqual(await pressed(graphic({ live: null }), first, -1), [{ is: 'count', field: 'f1', delta: -1, to: 'preview' }]);
  const later = { ...SCORE, counts: 'later' };
  assert.match(quickState(graphic(), later).refused, /Reload the page/);
  const part = (b) => quickPart(graphic(), b, 1, async () => ({ outcome: 'accepted' }));
  assert.match(part(later).refused, /Reload the page/);
  assert.notEqual(part(first).set, part(SCORE).set, 'a choice changed under the finger is another button');
  assert.deepEqual([part(first).picks, part(SCORE).picks], [true, undefined]);
});

test('waiting-rules.md S1: a figure that cannot wait refuses and does not go to air, and a cue\'s own old choice says nothing', async () => {
  const first = { ...SCORE, counts: 'preview' };
  const why = (over) => quickState(graphic(over), first).refused;
  assert.match(why({ bound: { f1: 'match.home' }, shared: { f1: '7' } }), /shared data/);
  assert.match(why({ fixed: () => true }), /its source/);
  assert.match(why({ typed: true, values: null }), /typed data/);
  assert.deepEqual(await pressed(graphic(), { ...SCORE, press: 'preview' }, 1), [{ is: 'count', field: 'f1', delta: 1 }]);
});

test('waiting-rules.md S3: the button shows what Update would send while it differs from air', () => {
  const first = { ...SCORE, counts: 'preview' };
  const waits = (over, b = first) => quickState(graphic(over), b).waits;
  assert.deepEqual(waits({ waits: { f1: '5' } }), { to: '5', unsure: false });
  assert.deepEqual(waits({ waits: { f1: '3' } }), { to: null, unsure: false });
  assert.deepEqual(waits({ waits: { f1: '5' }, live: null }), { to: null, unsure: false }, 'off air nothing waits');
  assert.equal(waits({ waits: { f1: '5' } }, SCORE), undefined, 'a straight one looks as it did');
  const unsure = quickState(graphic({ waits: { f1: '3' }, unsure: () => true }), first);
  assert.equal(quickWords(unsure, null).value, '3 ?');
});
