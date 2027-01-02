// guards: src/control/listButton.ts, src/control/cueData.ts
//
// A LIST OF THE DASHBOARD in Node (docs/work-specs/dashboard-pages/list-rules.md): which rows it has and what they
// fill, which one its cues hold, what waits, and when a press of Update asks first.

import test from 'node:test';
import assert from 'node:assert/strict';

const { choiceAired, choiceBack, chosenAgain, chosenRow, createListAsk, CUES_GONE, listOffers, listRows, listState, rowValues, stagedFields, TABLE_GONE } = await import('../src/control/listButton.ts');

const row = (id, name, votes, turnout) => ({ id, values: { c1: name, c2: votes, c3: turnout } });
const table = (rows, columns = ['Name', 'Votes', 'Turnout']) => ({ id: 't1', name: 'Districts', kind: 'generic', columns: columns.map((label, i) => ({ key: `c${i + 1}`, label })), rows });
const districts = table([row('a', 'North', '40', '61'), row('b', 'South', '90', '58'), row('c', 'East', '7', '44')]);
const NAME = { key: 'f0', label: 'Name' };
const VOTES = { key: 'f1', label: 'Votes' };
const TURNOUT = { key: 'f2', label: 'Turnout' };
const cue = (id, values, extra = {}) => ({ id, label: id.toUpperCase(), graphic: `G-${id}`, fields: [NAME, VOTES], others: {}, figures: new Set(['f1']), typed: false, values, live: false, aired: null, ...extra });
const up = (id, values, aired, extra = {}) => cue(id, values, { live: true, aired, ...extra });
const north = { f0: 'North', f1: '40' };
const south = { f0: 'South', f1: '90' };
const state = (cues, { t = districts, side, known = true, choice } = {}) => listState(t, cues, side, known, choice);

test('a row fills every field that a column names, an empty cell included, and nothing that is not its own', () => {
  const t = table([row('a', 'North', '40', '61'), { id: 'n', values: { c1: 'New' } }]);
  const cues = [cue('x', {}), cue('y', {}, { fields: [NAME, TURNOUT, { key: 'f9', label: 'Heading' }], figures: new Set() })];
  assert.deepEqual([...rowValues(t, cues, undefined, 'a')], [['x', north], ['y', { f0: 'North', f2: '61' }]]);
  assert.deepEqual([...rowValues(t, cues, undefined, 'n')], [['x', { f0: 'New', f1: '' }], ['y', { f0: 'New', f2: '' }]]);
  // Connected, from a vote or a candidate; typed data; a cue with nothing left to fill.
  const others = [cue('x', {}, { others: { f1: 'votes.north' } }), cue('y', {}, { typed: true }), cue('z', {}, { others: { f0: 1, f1: 1 } })];
  assert.deepEqual([...rowValues(t, others, undefined, 'a')], [['x', { f0: 'North' }]]);
  assert.equal(rowValues(t, cues, undefined, 'gone'), null);
  assert.equal(rowValues(undefined, cues, undefined, 'a'), null);
});

test('one side of a two-sided graphic, and a table offered once for each', () => {
  const teams = table([{ id: 'h', values: { c1: 'Hawks', c2: '3' } }], ['Team', 'Score']);
  const board = cue('s', {}, { fields: [{ key: 'f0', label: 'Team A' }, { key: 'f1', label: 'Score A' }, { key: 'f2', label: 'Team B' }, { key: 'f3', label: 'Score B' }] });
  assert.deepEqual(rowValues(teams, [board], 'B', 'h').get('s'), { f2: 'Hawks', f3: '3' });
  assert.deepEqual(listOffers([teams, districts], [board, cue('x', {})]), [
    { table: 't1', name: 'Districts', option: 'A', cues: ['s'] },
    { table: 't1', name: 'Districts', option: 'B', cues: ['s'] },
    { table: 't1', name: 'Districts', cues: ['x'] },
  ]);
});

test('the chosen row: whole, changed, two alike, different, none', () => {
  const chosen = (cues, t) => { const { rows, name, word } = state(cues, { t }).chosen; return [[...rows], name, word]; };
  assert.deepEqual(chosen([cue('x', north), cue('y', north)]), [['a'], 'North', '']);
  assert.deepEqual(chosen([cue('x', { ...north, f1: '41' }), cue('y', north)]), [['a'], 'North', 'Changed']);
  assert.deepEqual(chosen([cue('x', north), cue('y', south)]), [[], 'Different rows', '']);
  assert.deepEqual(chosen([cue('x', { f0: 'Sample', f1: '1' })]), [[], 'Nothing chosen', '']);
  const twins = table([row('a', 'North', '40'), row('b', 'North', '40'), row('c', 'North', '50')]);
  assert.deepEqual(chosen([cue('x', north)], twins), [['a', 'b'], 'North', '']);
  assert.deepEqual(chosen([cue('x', { f0: 'North', f1: '60' })], twins), [['a', 'b', 'c'], 'North', 'Changed']);
  // A row that was just added has no figures yet.
  const fresh = table([{ id: 'n', values: { c1: 'New' } }]);
  assert.deepEqual(chosen([cue('x', { f0: 'New', f1: '' })], fresh), [['n'], 'New', '']);
});

test('one cue that shows the name is enough: the other is of that row, unless it holds what another row has', () => {
  const turnout = (value, extra = {}) => cue('t', { f2: value }, { fields: [TURNOUT], figures: new Set(), ...extra });
  const said = (cues) => { const { chosen, question } = state(cues); return [chosen.name, chosen.word, question]; };
  assert.deepEqual(said([cue('x', north), turnout('61')]), ['North', '', null]);
  assert.deepEqual(said([cue('x', north), turnout('60')]), ['North', 'Changed', null]);
  assert.equal(said([cue('x', north), turnout('58')])[0], 'Different rows');
  // On air, the graphic with the name says which row it is.
  assert.deepEqual([...state([up('x', north, north), turnout('61', { live: true, aired: { f2: '58' } })]).air.keys()], ['a']);
  assert.deepEqual([...state([cue('x', north), turnout('61', { live: true, aired: { f2: '58' } })]).air.keys()], ['b']);
});

test('without a column that names it, only a whole match is a choice', () => {
  const cues = [cue('x', { f1: '40' }, { fields: [VOTES] })];
  assert.deepEqual([...state(cues).chosen.rows], ['a']);
  assert.equal(state([cue('x', { f1: '41' }, { fields: [VOTES] })]).chosen.name, 'Nothing chosen');
});

test('what waits is only the list’s own fields that differ, of the cues on air', () => {
  const s = state([up('x', { ...south, f9: 'typed' }, { ...north, f9: 'old' }), up('y', south, south), cue('z', south)]);
  assert.deepEqual(s.waits, [{ graphic: 'G-x', cueId: 'x', label: 'X', texts: { f0: 'South', f1: '90' }, same: [] }]);
  const even = state([up('x', { f0: 'South', f1: '40' }, north), up('y', { f1: '40' }, { f1: '40' }, { fields: [VOTES] }), cue('z', north)]);
  assert.deepEqual([even.waits.map((w) => [w.texts, w.same]), even.beside.map((w) => [w.graphic, w.texts, w.same])], [[[{ f0: 'South' }, ['f1']]], [['G-y', {}, ['f1']]]]);
  assert.deepEqual([s.count, s.refused, s.question, [...s.air.keys()]], [1, null, null, ['a', 'b']]);
});

test('why a press does nothing', () => {
  assert.equal(state([up('x', north, north)]).refused, 'Nothing waits to be sent.');
  assert.equal(state([cue('x', north)]).refused, 'None of these is on air.');
  const blind = state([up('x', south, north)], { known: false });
  assert.deepEqual([blind.refused, blind.count, blind.air.size], ['Cannot see what is on air.', null, 0]);
  assert.equal(listState(undefined, [cue('x', north)], undefined, true).refused, TABLE_GONE);
  assert.equal(state([]).refused, CUES_GONE);
  // The table lost the columns that filled it.
  assert.equal(state([cue('x', north)], { t: table([row('a', 'North')], ['Heading']) }).refused, CUES_GONE);
});

test('another computer’s point on air is asked about; the row chosen here is not', () => {
  const cues = [up('x', north, { ...north, f1: '41' })];
  assert.equal(state(cues).question, 'X: Votes is 41 on air and 40 in the cue. Press again to send 40.');
  // New figures of the row on air, chosen here while 41 was on air.
  const choice = { was: new Map(), wrote: new Map([['x', north]]), aired: new Map([['x', { ...north, f1: '41' }]]) };
  assert.equal(state(cues, { choice }).question, null);
  // One more point since.
  assert.match(state([up('x', north, { ...north, f1: '42' })], { choice }).question, /42 on air/);
});

test('what another computer moved on air last does not wait here (#5463)', () => {
  const newer = (...keys) => ({ newer: new Set(keys) });
  const counted = state([up('x', north, { ...north, f1: '41' }, newer('f1'))]);
  assert.deepEqual([counted.count, counted.question, counted.refused, counted.beside[0].same], [0, null, 'Nothing waits to be sent.', ['f0']]);
  // A whole row that it just sent.
  assert.equal(state([up('x', north, south, newer('f0', 'f1'))]).count, 0);
  // A name put right here goes alone.
  // A figure typed here under a row that another computer sent, and a name that is no longer held: half a row never goes.
  assert.equal(state([up('x', { ...north, f1: '45' }, south, newer('f0'))]).count, 0);
  assert.equal(state([up('x', north, south, newer('f1'))]).count, 0);
  const named = state([up('x', { f0: 'Norht', f1: '40' }, { ...north, f1: '41' }, newer('f1'))]);
  assert.deepEqual(named.waits.map((w) => [w.texts, w.same]), [[{ f0: 'Norht' }, []]]);
  assert.equal(named.question, 'X: Norht is not in the table. Press again to send it instead of North.');
  // One of two figures.
  const two = state([up('x', { f1: '40', f2: '61' }, { f1: '41', f2: '60' }, { fields: [VOTES, TURNOUT], figures: new Set(['f1', 'f2']), ...newer('f1') })]);
  assert.deepEqual(two.waits.map((w) => w.texts), [{ f2: '61' }]);
});

test('a question names every figure that would go over another one, whatever it asks about (#5463)', () => {
  const score = (values, aired) => up('s', values, aired, { label: 'Score', fields: [VOTES, TURNOUT], figures: new Set(['f1', 'f2']) });
  const asks = (...cues) => state(cues).question;
  assert.equal(asks(up('x', north, north), score({ f1: '96', f2: '60' }, { f1: '98', f2: '61' })),
    'Score does not hold what the table has for North. Score: Votes is 98 on air and 96 in the cue, Turnout is 61 on air and 60 in the cue. Press again to send it as it is.');
  assert.equal(asks(up('x', north, north), score({ f1: '40', f2: '61' }, { f1: '98', f2: '62' })),
    'Score: Votes is 98 on air and 40 in the cue, Turnout is 62 on air and 61 in the cue. Press again to send 40 and 61.');
  assert.equal(asks(up('x', north, north), score({ f1: '90', f2: '58' }, { f1: '98', f2: '58' })),
    'These hold different rows. Score: Votes is 98 on air and 90 in the cue. Press again to send them as they are.');
  assert.equal(asks(up('y', north, null), score({ f1: '40', f2: '61' }, { f1: '98', f2: '61' })),
    'This page has not seen what Y shows. Score: Votes is 98 on air and 40 in the cue. Press again to send it.');
  const many = state(['a', 'b', 'c', 'd', 'e'].map((id) => up(id, north, { ...north, f1: '98' }))).question;
  assert.match(many, /D: Votes is 98 on air and 40 in the cue, and 1 more\. Press again to send what the cues hold\.$/);
  // One more point between the two presses is another question.
  const ask = createListAsk();
  const at98 = state([up('x', north, { ...north, f1: '98' })]), at99 = state([up('x', north, { ...north, f1: '99' })]);
  assert.ok(ask.press('l', at98, 0));
  assert.ok(ask.press('l', at99, 1000));
  assert.equal(ask.press('l', at99, 2000), null);
});

test('a corrected name keeps the question; another row of the table needs none', () => {
  const anne = table([row('a', 'Anne', '40'), row('b', 'South', '90')]);
  assert.match(state([up('x', { f0: 'Anne', f1: '40' }, { f0: 'Anna', f1: '41' })], { t: anne }).question, /Votes is 41/);
  // Corrected by hand, the table still has the old one.
  assert.equal(state([up('x', { f0: 'Norht', f1: '40' }, north)]).question, 'X: Norht is not in the table. Press again to send it instead of North.');
  assert.equal(state([up('x', { f0: 'Norht', f1: '40' }, { f0: 'North', f1: '41' })]).question, 'X: Norht is not in the table. X: Votes is 41 on air and 40 in the cue. Press again to send them.');
  assert.equal(state([up('x', south, { ...north, f1: '41' })]).question, null);
});

test('different rows and a graphic nobody has seen are asked about', () => {
  assert.equal(state([up('x', south, north), up('y', north, south)]).question, 'These hold different rows. Press again to send them as they are.');
  const s = state([up('x', south, null)]);
  assert.equal(s.question, 'This page has not seen what X shows. Press again to send it.');
  assert.deepEqual(s.waits[0].texts, south);
});

test('a cue holds another row than air: read from the cue, and never for a name put right by hand', () => {
  const staged = (c, { t = districts, choice } = {}) => stagedFields(t, [c], undefined, c.id, choice);
  assert.deepEqual(staged(up('x', south, north)), ['f0', 'f1']);
  assert.deepEqual(staged(up('x', north, { ...north, f1: '41' })), [], 'a figure alone is the same row');
  assert.deepEqual(staged(up('x', south, null)), ['f0', 'f1'], 'no record of air');
  assert.deepEqual(staged(up('x', { f0: 'Norht', f1: '40' }, north)), [], 'put right by hand');
  // The row on air was deleted, or the chosen one was, after it was chosen here.
  assert.deepEqual(staged(up('x', south, { f0: 'West', f1: '4' })), ['f0', 'f1']);
  const choice = { was: new Map(), wrote: new Map([['x', { f0: 'West', f1: '4' }]]), aired: new Map() };
  assert.deepEqual(staged(up('x', { f0: 'West', f1: '4' }, north), { choice }), ['f0', 'f1']);
});

test('Undo puts back what the cues held, but not over what was typed since', () => {
  const choice = { was: new Map([['x', north], ['y', north], ['gone', north]]), wrote: new Map([['x', south], ['y', south], ['gone', south]]), aired: new Map() };
  assert.deepEqual([...choiceBack(choice, [cue('x', south), cue('y', { f0: 'Typed', f1: '90' })])], [['x', north], ['y', { f1: '40' }]]);
  assert.equal(choiceBack(choice, [cue('x', north)]), null);
  assert.equal(choiceBack(undefined, [cue('x', north)]), null);
});

test('Find looks in every cell, keeps the order and draws 200', () => {
  assert.deepEqual(listRows(districts, [cue('x', {})], undefined, ' 9'), { rows: [{ id: 'b', name: 'South', more: '90 · 58' }], more: 0 });
  const many = table(Array.from({ length: 500 }, (_, i) => row(`r${i}`, `District ${i}`, String(i))));
  const { rows, more } = listRows(many, [cue('x', {})], undefined, '');
  assert.deepEqual([rows.length, more, rows[0].name], [200, 300, 'District 0']);
});

test('a chosen row stays another row until it is on air, whatever is typed over it (second look, 1)', () => {
  const choice = () => ({ was: new Map([['x', north]]), wrote: new Map([['x', south]]), aired: new Map([['x', north]]) });
  const staged = (values, aired, c = choice()) => stagedFields(districts, [up('x', values, aired)], undefined, 'x', c).length > 0;
  assert.equal(staged({ ...south, f0: 'South East' }, north), true, 'corrected by hand');
  assert.equal(staged({ ...south, f0: 'North' }, north), true, 'the old name over the new figures');
  assert.equal(staged({ ...south, f0: 'South East' }, { ...north, f1: '41' }), true, 'a point meanwhile');
  // Put back whole, or on air: over, and it does not come again.
  for (const [values, aired] of [[north, { ...north, f1: '41' }], [south, south]]) {
    const c = choice();
    assert.equal(staged(values, aired, c), false);
    assert.equal(staged({ ...values, f1: '1' }, { ...values, f1: '2' }, c), false);
  }
  // Newer figures of the row on air, chosen again: they wait too, until they are sent, and then a point counts.
  const newer = { was: new Map(), wrote: new Map([['x', { ...north, f1: '50' }]]), aired: new Map([['x', north]]) };
  assert.equal(staged({ ...north, f1: '50' }, north, newer), true);
  assert.equal(staged({ ...north, f1: '50' }, { ...north, f1: '50' }, newer), false);
  assert.equal(staged({ ...north, f1: '50' }, { ...north, f1: '51' }, newer), false);
});

test('a name put right by hand stays the same row through a point, only where nothing else differed', () => {
  const seen = new Map();
  const staged = (values, aired, same = seen) => stagedFields(districts, [up('x', values, aired)], undefined, 'x', undefined, same).length > 0;
  const fixed = { f0: 'Norht', f1: '40' };
  assert.equal(staged(fixed, { ...north, f1: '41' }), true, 'not seen before the point');
  assert.equal(staged(fixed, north), false);
  assert.equal(staged(fixed, { ...north, f1: '41' }), false);
  assert.equal(staged({ ...fixed, f0: 'Other' }, { ...north, f1: '41' }), true, 'another name');
  // The other computer: a chosen row that was renamed in the table.
  assert.equal(staged({ f0: 'West', f1: '90' }, north, new Map()), true);
});

test('what was only counted on air tells no other row where it is a figure, and does where it is a text (#5507)', () => {
  const t = table([['North', '40', 'Mia'], ['South', '90', 'Ella'], ['East', '7', 'Mia']].map((cells, i) => row(`r${i}`, ...cells)), ['Name', 'Votes', 'Rival']);
  const staged = (rival, counted) => stagedFields(t, [up('s', { f0: 'Norht', f1: '40', f2: 'Mia' }, { f0: 'North', f1: '41', f2: rival }, { fields: [NAME, VOTES, { key: 'f2', label: 'Rival' }], counted: new Set(counted) })], undefined, 's', undefined, new Map());
  assert.deepEqual(staged('Mia', ['f1']), []);
  assert.deepEqual(staged('Mia', []), ['f0', 'f1', 'f2']);
  assert.deepEqual(staged('Ella', ['f1', 'f2']), ['f0', 'f1', 'f2']);
});

test('a candidate put right by hand leaves the counts coming, and waits itself (#5407)', () => {
  const labels = ['Name', 'Name 1', 'Party 1', 'Points 1', 'Name 2', 'Party 2', 'Points 2'];
  const t = table([['North', 'Aino', 'SDP', '31', 'Mia', 'KOK', '38'], ['South', 'Hugo', 'SDP', '31', 'Ella', 'KOK', '11'], ['East', 'Hugo', 'VAS', '5', 'Noa', 'SDP', '1']]
    .map((cells, i) => ({ id: `r${i}`, values: Object.fromEntries(cells.map((v, c) => [`c${c + 1}`, v])) })), labels);
  const score = (one, points1, two, points2 = '38', [party1, party2] = ['SDP', 'KOK']) => ({ f1: one, f2: party1, f3: points1, f4: two, f5: party2, f6: points2 });
  const aired = score('Aino', '31', 'Mia');
  const staged = (values, { air = aired, choice, alone, district } = {}) => {
    const names = (v, name) => (district ? { ...v, f0: name } : v);
    const s = up('s', names(values, district), names(air, 'North'), { fields: labels.map((label, i) => ({ key: `f${i}`, label })).slice(district ? 0 : 1), figures: new Set(['f3', 'f6']) });
    return stagedFields(t, [...(alone || district ? [] : [cue('y', { f0: 'North' }, { fields: [NAME] })]), s], undefined, 's', choice, new Map());
  };
  const all = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6'];
  // The score alone in its list, or beside a graphic that names the district: the votes go on, the text waits for its Update.
  for (const alone of [false, true]) {
    assert.deepEqual(staged(score('Aino Edit', '31', 'Mia'), { alone }), ['f1']);
    assert.deepEqual(staged(score('Aino Edit', '31', 'Mia'), { alone, air: score('Aino', '33', 'Mia') }), ['f1'], 'a vote in the same moment');
    assert.deepEqual(staged(score('Aino', '31', 'Mia Edit'), { alone, air: score('Aino', '33', 'Mia') }), ['f4']);
    assert.deepEqual(staged(score('Aino Edit', '31', 'Mia Edit'), { alone, air: score('Aino Edit', '33', 'Mia') }), all, 'one corrected and sent, then the other: no text of the row is left');
    assert.deepEqual(staged(score('Aino E', '31', 'Mia'), { alone, air: score('Aino Edit', '33', 'Mia') }), ['f1'], 'sent, and corrected again');
    assert.deepEqual(staged(score('Hugo', '31', 'Mia'), { alone }), all, 'a candidate of other rows');
    assert.deepEqual(staged(score('Hugo', '31', 'Ella', '11'), { alone }), all, 'another row');
    assert.deepEqual(staged(score('Olli', '31', 'Ida'), { alone }), all, 'two others: the next ones, whose parties are those of every row');
  }
  // The district stands in the cue: both may be put right.
  assert.deepEqual(staged(score('Aino Edit', '31', 'Mia Edit'), { district: 'North', air: score('Aino', '33', 'Mia') }), ['f1', 'f4']);
  assert.deepEqual(staged(score('Aino Edit', '31', 'Mia'), { district: 'South' }), ['f0', ...all]);
  // The same correction made in the table too.
  const fixed = { ...t, rows: t.rows.map((x, i) => (i ? x : { ...x, values: { ...x.values, c2: 'Aino Edit' } })) };
  assert.deepEqual(stagedFields(fixed, [up('s', score('Aino Edit', '31', 'Mia'), score('Aino', '33', 'Mia'), { fields: labels.map((label, i) => ({ key: `f${i}`, label })).slice(1), figures: new Set(['f3', 'f6']) })], undefined, 's', undefined), ['f1']);
  // This page chose another row, and then put its name right.
  const east = score('Hugo', '5', 'Noa', '1', ['VAS', 'SDP']);
  const choice = { was: new Map(), wrote: new Map([['s', east]]), aired: new Map([['s', aired]]) };
  assert.deepEqual(staged(east, { choice }), all);
  assert.deepEqual(staged(score('Aino Edit', '31', 'Mia'), { choice }), all);
});

test('a graphic without the name that holds a counted figure is asked about before it stands beside another name (second look, 2)', () => {
  const votes = (values, aired) => up('v', values, aired, { fields: [VOTES] });
  const cues = [up('x', south, north), votes({ f1: '41' }, { f1: '41' })];
  assert.equal(state(cues).question, 'V does not hold what the table has for South. Press again to send it as it is.');
  const choice = { was: new Map(), wrote: new Map([['x', south], ['v', { f1: '90' }]]), aired: new Map([['x', north], ['v', { f1: '41' }]]) };
  assert.equal(state([cues[0], votes({ f1: '90' }, { f1: '41' })], { choice }).question, null);
});

test('Undo to the row on air takes in what was counted there meanwhile (second look, 3)', () => {
  const choice = { was: new Map([['x', north]]), wrote: new Map([['x', south]]), aired: new Map([['x', north]]) };
  assert.deepEqual([...choiceBack(choice, [up('x', south, { ...north, f1: '41' })])], [['x', { f0: 'North', f1: '41' }]]);
  // A figure that waited before the choice goes on waiting.
  const waited = { ...choice, was: new Map([['x', { ...north, f1: '55' }]]) };
  assert.deepEqual([...choiceBack(waited, [up('x', south, north)])], [['x', { f0: 'North', f1: '55' }]]);
  // Both rows had nothing yet, and a point came.
  const zero = { was: new Map([['x', { f0: 'North', f1: '0' }]]), wrote: new Map([['x', { f0: 'South', f1: '0' }]]), aired: new Map([['x', { f0: 'North', f1: '0' }]]) };
  assert.deepEqual([...choiceBack(zero, [up('x', { f0: 'South', f1: '0' }, { f0: 'North', f1: '1' })])], [['x', { f0: 'North', f1: '1' }]]);
  // Sent, and then taken back: the old row as it was.
  assert.deepEqual([...choiceBack({ ...choice, sent: new Set(['x']) }, [up('x', south, south)])], [['x', north]]);
});

test('a choice is over once what the cue holds is on air, also with a figure corrected before the send (third look, 1)', () => {
  const choice = () => ({ was: new Map(), wrote: new Map([['x', { ...north, f1: '50' }]]), aired: new Map([['x', north]]) });
  const held = (c, value, aired) => stagedFields(districts, [up('x', { ...north, f1: value }, { ...north, f1: aired })], undefined, 'x', c).length > 0;
  const c = choice();
  assert.equal(held(c, '55', '40'), true);
  assert.equal(held(c, '55', '55'), false, 'Update');
  assert.equal(held(c, '55', '56'), false, 'and a goal goes into the cue');
});

test('a choice that a send is putting on air waits until the send is answered (third look, 2)', () => {
  const votes = (value, aired) => [up('v', { f1: value }, { f1: aired }, { fields: [VOTES] })];
  const c = { was: new Map(), wrote: new Map([['v', { f1: '90' }]]), aired: new Map([['v', { f1: '40' }]]) };
  const held = (aired, settled) => stagedFields(districts, votes('90', aired), undefined, 'v', c, undefined, settled).length > 0;
  assert.equal(held('90', false), true);
  assert.equal(held('40', true), true, 'taken back: it goes on waiting');
  assert.equal(held('90', true), false);
  assert.equal(held('91', true), false);
});

test('a row chosen while it is on air already never waits, unless a send of this page is out that can still fail (#5519)', () => {
  const votes = (value, aired) => [up('v', { f1: value }, aired && { f1: aired }, { fields: [VOTES] })];
  const held = (c, aired) => stagedFields(districts, votes('90', aired), undefined, 'v', c).length > 0;
  const chosen = (aired, settled) => chosenRow(votes('90', aired), new Map([['v', { f1: '90' }]]), () => settled);
  assert.equal(held(chosen('90', true), '91'), false, 'a point of another computer since');
  assert.equal(held(chosen('40', true), '41'), true);
  // The send of it was out, was taken back, and a point is counted on the row before.
  const unsure = chosen('90', false);
  assert.equal(held(unsure, '40'), true);
  // Another send that lands says nothing of the one taken back.
  choiceAired(unsure, 'v', { other: '1' }, { f1: '90' });
  assert.equal(held(unsure, '41'), true);
  choiceAired(unsure, 'v', { f1: '90' }, { f1: '90' });
  assert.equal(held(unsure, '91'), false);
});

test('a row chosen again is the same choice, but not once another row is on air (#5519)', () => {
  const votes = (value, aired) => [up('v', { f1: value }, { f1: aired }, { fields: [VOTES] })];
  const row = (value) => new Map([['v', { f1: value }]]);
  const first = chosenRow(votes('40', '40'), row('90'), () => true);
  assert.equal(chosenAgain(first, votes('90', '40'), row('90')), true);
  assert.equal(chosenAgain(first, votes('90', '40'), row('7')), false);
  assert.equal(chosenAgain(first, votes('91', '40'), row('90')), false, 'counted since');
  const over = chosenRow(votes('90', '90'), row('90'), () => true);
  assert.equal(chosenAgain(over, votes('90', '90'), row('90')), true);
  assert.equal(chosenAgain(over, votes('90', '7'), row('90')), false, 'another computer put the next row on air');
  const named = (aired) => [up('x', north, aired)], whole = new Map([['x', north]]), sent = chosenRow(named(north), whole, () => true);
  const counted = { counted: new Set(['f1']) };
  assert.equal(chosenAgain(sent, [up('x', north, { ...north, f1: '41' }, counted)], whole), true, 'a point of another computer');
  assert.equal(chosenAgain(sent, [up('x', north, south, counted)], whole), false);
  // A text that several rows share says nothing of the row.
  assert.equal(chosenAgain(sent, named({ ...north, f1: '41' }), whole), false);
});

test('a choice that a send of this page put on air is over, also with points counted before the page looks (#5519)', () => {
  const now = (aired) => [up('x', { ...north, f1: '50' }, aired)];
  const held = (values, aired = north) => {
    const c = chosenRow(now(aired), new Map([['x', { ...north, f1: '50' }]]), () => true);
    choiceAired(c, 'x', values, now(aired)[0].values);
    return stagedFields(districts, now({ ...aired, f1: '51' }), undefined, 'x', c).length > 0;
  };
  assert.equal(held({ f1: '50' }), false, 'a list sends only what waits');
  assert.equal(held({ ...north, f1: '50', other: 'x' }), false);
  assert.equal(held({ f1: '49' }), true, 'another figure');
  assert.equal(held({ ...north, f1: '49' }), true, 'also with the rest');
  assert.equal(held({ f1: '50' }, { ...north, f0: 'Elsewhere' }), true, 'its name is not on air');
});

test('Undo gives no cue the figure of a row it did not hold (third look, 3)', () => {
  const votes = (value, aired) => up('v', { f1: value }, { f1: aired }, { fields: [VOTES] });
  // North on air, South chosen, East chosen, a goal: back to South.
  const second = { was: new Map([['v', { f1: '90' }]]), wrote: new Map([['v', { f1: '7' }]]), aired: new Map([['v', { f1: '40' }]]) };
  assert.deepEqual([...choiceBack(second, [votes('7', '41')])], [['v', { f1: '90' }]]);
  const first = { was: new Map([['v', { f1: '40' }]]), wrote: new Map([['v', { f1: '90' }]]), aired: new Map([['v', { f1: '40' }]]) };
  assert.deepEqual([...choiceBack(first, [votes('90', '41')])], [['v', { f1: '41' }]]);
  assert.deepEqual([...choiceBack(first, [votes('90', '90')])], [['v', { f1: '40' }]], 'sent, then taken back');
  const waited = { was: new Map([['x', { ...north, f1: '55' }]]), wrote: new Map([['x', south]]), aired: new Map([['x', north]]) };
  assert.deepEqual([...choiceBack(waited, [up('x', south, { ...north, f1: '41' })])], [['x', { ...north, f1: '55' }]]);
});

test('a question is answered by the same press within ten seconds, and by nothing else', () => {
  const unsure = { waits: [{ graphic: 'G', cueId: 'x', label: 'X', texts: { f1: '40' }, same: ['f0'] }], question: 'Sure?' };
  const ask = createListAsk();
  assert.equal(ask.press('l1', unsure, 0), 'Sure?');
  assert.equal(ask.press('l1', unsure, 9_999), null, 'the second press sends');
  assert.equal(ask.press('l1', unsure, 10_000), 'Sure?', 'and the question is over with it');
  assert.equal(ask.press('l1', unsure, 20_000), 'Sure?', 'ten seconds later it is asked again');
  assert.equal(ask.press('l2', unsure, 20_001), 'Sure?', 'another list');
  const other = { ...unsure, waits: [{ ...unsure.waits[0], texts: { f1: '41' } }] };
  assert.equal(ask.press('l2', other, 20_002), 'Sure?', 'another figure');
  assert.equal(ask.press('l2', { ...other, question: null }, 20_003), null, 'nothing is unsure');
  assert.equal(ask.press('l2', other, 20_004), 'Sure?');
});

test('a row whose table changed while it is on air says what is on air (#5422)', () => {
  const marks = (cues, t) => Object.fromEntries(state(cues, { t }).air);
  assert.deepEqual(marks([up('x', north, north)]), { a: '' });
  assert.deepEqual(marks([up('x', north, { ...north, f1: '38' })]), { a: '38' });
  assert.deepEqual(marks([up('x', north, { f0: 'North', f1: '' })]), { a: 'empty' });
  // Only what a graphic with the name shows: another one can be of another row.
  const turnout = up('t', { f2: '61' }, { f2: '58' }, { fields: [TURNOUT], figures: new Set() });
  assert.deepEqual(marks([up('x', north, north), turnout]), { a: '' });
  assert.deepEqual(marks([turnout]), { b: '' });
  // Two graphics on two rows: each row is compared with its own.
  assert.deepEqual(marks([up('x', north, { ...north, f1: '38' }), up('y', south, south)]), { a: '38', b: '' });
  // Two graphics that show two things: both are said.
  assert.deepEqual(marks([up('x', north, { ...north, f1: '38' }), up('y', north, { ...north, f1: '39' })]), { a: '38 · 39' });
  const twins = table([row('a', 'North', '40'), row('b', 'North', '50')]);
  assert.deepEqual(marks([up('x', north, north)], twins), { a: '', b: '40' });
});
