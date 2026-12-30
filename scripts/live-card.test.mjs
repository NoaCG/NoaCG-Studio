// guards: src/control/liveCard.ts, src/control/cardWords.ts
//
// THE LIVE CARD'S LAYOUT (#4685): which buttons and figures stand beside which team's name, what a
// button says there, and what a name and a figure read. The same layout over every catalog graphic and
// starter pack is scripts/live-controls-catalog.test.mjs.

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import './lib/tsResolve.mjs';

const { cardShape, liveCardLayout } = await import('../src/control/liveCard.ts');
const words = await import('../src/control/cardWords.ts');
const { arrangeControls } = await import('../src/control/controlModel.ts');

const field = (key, label, kind = 'text') => ({ key, label, kind, defaultValue: '' });
/** As `machineControls` gives it: a label that names a field also reads with the field's fallback. */
const button = (event, label, section, extra = {}) => ({ event, label: label.replace(/\{\w+\|([^}]*)\}/g, '$1'), ...(label.includes('{') ? { labelTemplate: label } : {}), section, ...extra });
const HOCKEY = [field('f0', 'Short name 1'), field('f1', 'Score 1', 'number'), field('f2', 'Short name 2'), field('f3', 'Score 2', 'number'), field('f4', 'Period')];
const goal = (n, name, score) => button(`goal${n}`, `Goal {${name}|${n}}`, 'Goals', { adjust: { [score]: 1 } });
const PRESSES = [button('start', 'Start clock', 'Clock'), goal(1, 'f0', 'f1'), goal(2, 'f2', 'f3')];

const numbersOf = (fields) => fields.filter((f) => f.kind === 'number');
const layout = (buttons, fields, config, pick) => liveCardLayout(arrangeControls(buttons, config, pick), numbersOf(fields), fields);
const said = (sections) => sections.map((s) => `${s.caption ? `${s.caption}: ` : ''}${s.controls.map((c) => c.words).join(', ')}`);
const rows = (l) => l.teams.map((t) => [t.nameField, t.numbers.map((n) => n.field.key).join(), ...said(t.sections)]);

test('a button and a figure stand beside the team they are about, without repeating its name', () => {
  const l = layout(PRESSES, HOCKEY);
  assert.deepEqual(rows(l), [['f0', 'f1', 'Goal'], ['f2', 'f3', 'Goal']]);
  assert.deepEqual(said(l.sections), ['Start clock'], 'a caption its buttons already say is left out');
  assert.equal(l.teams[0].numbers[0].words, null, 'a team\'s only figure needs no word');
});

test('teams made alike share their headings, and the press that raises a figure is told from the rest', () => {
  const team = (n, name, score) => [goal(n, name, score), button(`undo${n}`, `-1 {${name}|${n}}`, 'Goals', { adjust: { [score]: -1 } }), button(`pen${n}`, `2:00 {${name}|${n}}`, 'Penalty'), button(`end${n}`, `end {${name}|${n}}`, 'Penalty')];
  const l = layout([...team(1, 'f0', 'f1'), ...team(2, 'f2', 'f3')], HOCKEY);
  assert.deepEqual(l.columns, [null, null, 'Penalty']);
  assert.deepEqual(l.teams[1].sections.map((s) => s.controls.map((c) => !!c.raises)), [[true, false], [false, false]]);
  assert.equal(layout([...team(1, 'f0', 'f1'), ...team(2, 'f2', 'f3').slice(0, 2)], HOCKEY).columns, null, 'one team has a group the other has not');
  assert.equal(layout(PRESSES.slice(0, 2), HOCKEY).columns, null, 'no teams, no headings');
});

test('teams named only by the labels are rows too, with the figure their buttons move', () => {
  const fields = [field('f0', 'Home'), field('f1', 'Goals for home', 'number'), field('f2', 'Visitors'), field('f3', 'Their goals', 'number')];
  const l = layout(PRESSES, fields);
  assert.deepEqual(rows(l), [['f0', 'f1', 'Goal'], ['f2', 'f3', 'Goal']]);
  assert.equal(l.teams[0].numbers[0].words, 'Goals for home', 'only its button says it is this team\'s, so it says what it is');
});

test('two names in one band are two teams in one row, so nothing is grouped', () => {
  const matches = [1, 2, 3].flatMap((n) => [field(`h${n}`, `Match ${n}: home`), field(`hs${n}`, `Match ${n}: home score`, 'number'), field(`a${n}`, `Match ${n}: away`), field(`as${n}`, `Match ${n}: away score`, 'number')]);
  const goals = [1, 2, 3].flatMap((n) => [button(`gh${n}`, `Goal {h${n}}`, 'Goals', { adjust: { [`hs${n}`]: 1 } }), button(`ga${n}`, `Goal {a${n}}`, 'Goals', { adjust: { [`as${n}`]: 1 } })]);
  assert.deepEqual(layout(goals, matches).teams, []);
  assert.deepEqual(layout([], matches).teams, [], 'nor under the home side\'s name alone');
  // The scorer beside the team: a booking names the player, never the row.
  const scorers = ['A', 'B'].flatMap((s) => [field(`t${s}`, `Team ${s}`), field(`s${s}`, `Score ${s}`, 'number'), field(`p${s}`, `Scorer ${s}`)]);
  const presses = ['A', 'B'].flatMap((s) => [button(`g${s}`, `Goal {t${s}}`, 'Goals', { adjust: { [`s${s}`]: 1 } }), button(`b${s}`, `Booking {p${s}}`, 'Cards')]);
  assert.deepEqual(layout(presses, scorers).teams, []);
  assert.deepEqual(rows(layout(presses.filter((b) => b.event[0] === 'g'), scorers)).map(([name]) => name), ['tA', 'tB']);
});

test('a table\'s rows are teams, with a word for each figure where a row has several', () => {
  const fields = [1, 2, 3].flatMap((n) => [field(`n${n}`, `Team ${n}: name`), field(`p${n}`, `Team ${n}: points`, 'number'), field(`w${n}`, `Team ${n}: wins`, 'number')]);
  const l = layout([], fields);
  assert.deepEqual(rows(l), [['n1', 'p1,w1'], ['n2', 'p2,w2'], ['n3', 'p3,w3']]);
  assert.deepEqual(l.teams[0].numbers.map((n) => n.words), ['Points', 'Wins']);
  assert.deepEqual(l.numbers, []);
});

test('a press about two teams, and one whose label names two, stay in their section', () => {
  const swap = button('swap', 'Swap ends', 'Match', { set: { f1: '0', f3: '0' } });
  const versus = button('versus', '{f0|1} against {f2|2}', 'Match');
  const crossed = button('own', 'Own goal {f0|1}', 'Goals', { adjust: { f3: 1 } });
  const l = layout([...PRESSES, swap, versus, crossed], HOCKEY);
  assert.deepEqual(rows(l), [['f0', 'f1', 'Goal'], ['f2', 'f3', 'Goal']]);
  assert.deepEqual(l.sections.flatMap((s) => s.controls.map((c) => c.control.button.event)).sort(), ['own', 'start', 'swap', 'versus']);
});

test('a button that names a figure, not a team, heads no row and stays in its section', () => {
  const undo = (n, score) => button(`undo${n}`, `Undo {${score}|0}`, 'Goals', { adjust: { [score]: -1 } });
  const l = layout([...PRESSES, undo(1, 'f1'), undo(2, 'f3')], HOCKEY);
  assert.deepEqual(rows(l).map(([name]) => name), ['f0', 'f2']);
  assert.deepEqual(said(l.sections), ['Start clock', 'Goals: Undo 0, Undo 0']);
});

test('unless every team has enough for a row, nothing is grouped', () => {
  const oneSided = layout([PRESSES[0], PRESSES[1]], HOCKEY.slice(0, 2));
  assert.deepEqual(oneSided.teams, []);
  assert.deepEqual(oneSided.sections.flatMap((s) => s.controls.map((c) => c.words)), ['Start clock', 'Goal 1'], 'the whole label');
  assert.deepEqual(oneSided.numbers.map((n) => n.words), ['Score 1']);
  // A row of one button and no figure says less than the section it left.
  assert.deepEqual(layout(PRESSES, HOCKEY.map((f) => ({ ...f, kind: 'text' }))).teams, []);
});

test('the production\'s arrangement stays: its word, its order, what it lifted and what it put under More', () => {
  const config = { goal1: { name: 'Home scores' }, goal2: { pinned: true }, start: { hidden: true } };
  const l = layout([...PRESSES, button('less1', '-1 {f0|1}', 'Goals', { adjust: { f1: -1 } })], HOCKEY, config);
  assert.deepEqual(l.lifted.map((c) => c.button.event), ['goal2']);
  assert.deepEqual(l.more.map((c) => c.button.event), ['start']);
  assert.deepEqual(rows(l)[0], ['f0', 'f1', 'Goals: Home scores, -1']);
});

test('a one-press pick stays whole in its section', () => {
  const pick = { field: 'f1', options: [{ value: '1', label: '1' }, { value: '2', label: '2' }] };
  const l = layout(PRESSES, HOCKEY, undefined, (b) => (b.event === 'goal1' ? pick : null));
  assert.deepEqual(l.sections.flatMap((s) => s.controls.map((c) => c.control.button.event)).sort(), ['goal1', 'start']);
});

/** The words as the production page has them, as the exported controller's page script declares them, and as
 *  that script comes out of the production build (Vite's own rolldown, minified), in a bare context. */
const fromPage = (js) => {
  const context = vm.createContext({});
  vm.runInContext(js, context);
  // Back into this realm, where deepEqual knows its arrays.
  const own = (fn) => (...args) => JSON.parse(JSON.stringify(fn(...args)));
  return Object.fromEntries(Object.entries(context.cardWords).map(([k, fn]) => [k, own(fn)]));
};
async function builtWords() {
  const root = new URL('..', import.meta.url);
  const fromVite = createRequire(createRequire(fileURLToPath(new URL('package.json', root))).resolve('vite'));
  const { rolldown } = await import(pathToFileURL(fromVite.resolve('rolldown')).href);
  const bundle = await rolldown({ input: fileURLToPath(new URL('src/control/cardWords.ts', root)), transform: { target: 'es2017' } });
  const { output } = await bundle.generate({ format: 'es', minify: true });
  await bundle.close();
  return import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);
}

for (const [name, cardWords] of [['the module', words.cardWords], ['the page script', fromPage(words.CARD_WORDS_PAGE_JS)], ['the built page script', fromPage((await builtWords()).CARD_WORDS_PAGE_JS)]]) {
  test(`${name}: a team reads its own name, its declared title when that is empty, and both when two are the same`, () => {
    const teams = [{ nameField: 'f0', title: 'Short name 1' }, { nameField: 'f2', title: 'Short name 2' }];
    assert.deepEqual(cardWords.teamNames(teams, { f0: ' NPI ', f2: 'TIM' }), ['NPI', 'TIM']);
    assert.deepEqual(cardWords.teamNames(teams, { f0: '', f2: 'TIM' }), ['Short name 1', 'TIM']);
    assert.deepEqual(cardWords.teamNames(teams, { f0: 'TIM', f2: 'tim' }), ['Short name 1: TIM', 'Short name 2: tim']);
    assert.deepEqual(cardWords.teamNames(teams, null), ['Short name 1', 'Short name 2']);
    assert.deepEqual(cardWords.teamNames([{ nameField: 'constructor', title: 'A' }], {}), ['A']);
  });

  test(`${name}: two names that begin alike are cut where they differ, at a word`, () => {
    const read = (...names) => cardWords.nameParts(names).map(({ start, end }) => [start, end]);
    assert.deepEqual(read('Northview Basketball Blue', 'Northview Basketball Gold', 'Harbour City'), [['Northview Basketball', ' Blue'], ['Northview Basketball', ' Gold'], ['Harbour City', '']]);
    assert.deepEqual(read('Northview Blue', 'Northview Blues'), [['Northview', ' Blue'], ['Northview', ' Blues']]);
    assert.deepEqual(read('Player 1: SAM', 'player 2: SAM'), [['Player', ' 1: SAM'], ['player', ' 2: SAM']]);
    assert.deepEqual(read('Mannheim-Red Eagles', 'Mannheim-Blue Eagles'), [['Mannheim-', 'Red Eagles'], ['Mannheim-', 'Blue Eagles']]);
    assert.deepEqual(read('Featherstonehaugh', 'Featherstonelow'), [['Featherstone', 'haugh'], ['Featherstone', 'low']]);
    assert.deepEqual(read('Team\u{1F534}', 'Team\u{1F535}'), [['Team', '\u{1F534}'], ['Team', '\u{1F535}']]);
    assert.deepEqual(read('Tigers', 'Timber', 'New York'), [['Tigers', ''], ['Timber', ''], ['New York', '']]);
    assert.deepEqual(read('Northview', 'Northview United'), [['Northview', ''], ['Northview', ' United']]);
    assert.deepEqual(read('Same Name', 'Same Name'), [['Same Name', ''], ['Same Name', '']]);
  });

  test(`${name}: a figure the page does not know is a dash, never a number`, () => {
    assert.equal(cardWords.figure('f1', { f1: '0' }), '0');
    for (const values of [null, {}, { f1: '' }]) assert.equal(cardWords.figure('f1', values), '–');
    assert.equal(cardWords.figure('toString', {}), '–');
    assert.deepEqual([cardWords.figureClass('0', '7'), cardWords.figureClass('0', '1500'), cardWords.figureClass('100000', '1234567')], ['', ' small', ' long tiny']);
  });
}

test('the card\'s shape comes from its layout alone', () => {
  const shape = (l, cues = {}) => cardShape(l, { namedPlays: false, namedCue: false, ...cues });
  const teams = layout(PRESSES, HOCKEY);
  assert.deepEqual(shape(teams), { shape: 'band', many: false, cells: false, columns: [null, null], bare: 2, beside: true });
  assert.equal(shape(teams, { namedPlays: true }).shape, 'stack');
  assert.equal(shape(teams, { namedCue: true }).shape, 'stack');
  const line = layout([1, 2, 3].map((n) => button(`e${n}`, `Go ${n}`, 'Steps')), [field('f0', 'Title')]);
  assert.deepEqual([shape(line).shape, shape(line).many, shape(line, { namedCue: true }).shape], ['line', false, 'line']);
  assert.equal(shape(layout([1, 2, 3, 4, 5, 6, 7].map((n) => button(`e${n}`, `Go ${n}`, 'Steps')), [field('f0', 'Title')])).many, true);
  const table = layout([], [1, 2].flatMap((n) => [field(`n${n}`, `Team ${n}: name`), field(`p${n}`, `Team ${n}: points`, 'number')]));
  assert.deepEqual([shape(table).cells, shape(table).columns], [true, null]);
});
