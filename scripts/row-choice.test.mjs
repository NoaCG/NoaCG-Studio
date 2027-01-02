// guards: src/model/rowChoice.ts, src/control/choiceNotice.ts, src/model/teamShowMerge.ts, src/model/datasetFields.ts, src/model/fieldDescriptors.ts
//
// A ROW CHOSEN FROM A TABLE STAYS WHOLE WHEN TWO SAVES ARE MERGED (#5372): the numbers in the names are the
// failure cases of the rule in the issue's comment. Two computers: `ours` merges onto what `theirs` saved.

import test from 'node:test';
import assert from 'node:assert/strict';

const { mergeTeamShow } = await import('../src/model/teamShowMerge.ts');
const { mergeSyncedShow } = await import('../src/model/showSyncMerge.ts');
const { createChoiceNotice, OWN_EDIT_MS } = await import('../src/control/choiceNotice.ts');
const { rowChosen, rowsRead, rowsChosen, asAired, rowsTurned, settleRows, CHOICE_STANDS_MS } = await import('../src/model/rowChoice.ts');
const { createAirCorrections } = await import('../src/control/airCorrections.ts');
const { cueFieldsKey } = await import('../src/model/rundownHistory.ts');

const AT = '2027-01-01T12:00:00.000Z';
const field = (id, title, ftype = 'textfield') => ({ field: id, title, ftype, value: '' });
const graphic = (id, fields) => ({ id, name: id, layer: 20, template: { name: id, fields } });
const GRAPHICS = [
  graphic('Topic', [field('f0', 'District'), field('f9', 'Above')]),
  graphic('Score', [field('f1', 'Name 1'), field('f2', 'Points 1', 'number'), field('f3', 'Name 2'), field('f4', 'Points 2', 'number'), field('f5', 'Place')]),
  graphic('Turnout', [field('f6', 'Voted', 'number')]),
];
const table = (rows, id = 't') => ({
  id, name: 'Districts', kind: 'generic',
  columns: ['District', 'Name 1', 'Points 1', 'Name 2', 'Points 2', 'Voted'].map((label, i) => ({ key: `c${i}`, label })),
  rows: rows.map((cells, i) => ({ id: `${id}${i}`, values: Object.fromEntries(cells.map((v, c) => [`c${c}`, v])) })),
});
const COUNTED = [['Old Town', 'Vaino', '67', 'Mia', '52', '80'], ['Harbour', 'Aino', '41', 'Tomas', '38', '61'], ['Castle', 'Hugo', '12', 'Ella', '11', '61']];
const ZERO = COUNTED.map(([d, a, , b]) => [d, a, '0', b, '0', '0']);
const PARTIES = ['Old Town', 'Harbour', 'Castle'].map((d) => [d, 'Reds', '0', 'Blues', '0', '0']);
const list = (cues, id = 'l', target = 't', option) => ({ id, kind: 'list', target, cues, ...(option ? { option } : {}) });
const pages = (...buttons) => [{ id: 'p', name: '', groups: [{ id: 'g', name: '', size: 'm', buttons }] }];

/** A show whose cues hold these rows: `of` is a row's number for all three, or one for each. */
const show = (rows, of, extra = {}) => {
  const [a, b, c] = [of].flat().length === 1 ? [of, of, of].flat() : of;
  const cue = (id, values) => ({ id: id.toLowerCase(), sourceId: id, label: id, values });
  return {
    id: 's', name: 'Show', updatedAt: AT, graphics: GRAPHICS, datasets: [table(rows)], dashboardPages: pages(list(['topic', 'score', 'turnout'])),
    cues: [
      cue('Topic', { f0: rows[a][0], f9: 'Next' }),
      cue('Score', { f1: rows[b][1], f2: rows[b][2], f3: rows[b][3], f4: rows[b][4], f5: 'Top' }),
      cue('Turnout', { f6: rows[c][5] }),
    ],
    ...extra,
  };
};
const put = (s, id, values, rest = {}) => ({ ...s, cues: s.cues.map((c) => (c.id === id ? { ...c, ...rest, values: { ...c.values, ...values } } : c)) });
const line = (s) => s.cues.map((c) => Object.values(c.values).join(' ')).join(' | ');
const merge = (base, ours, theirs, ...more) => mergeTeamShow(base, ours, theirs, AT, ...more);
const ALL = ['topic', 'score', 'turnout'];
/** Our page chose this just now. */
const now = (s = show(ZERO, 1), was = show(ZERO, 0), at = Date.now()) => rowChosen('s', s.cues.map((c) => [c.id, c.values]), was.cues, at);
const old = (s, was) => now(s, was, Date.now() - CHOICE_STANDS_MS - 1);

for (const [name, rows] of [['with votes', COUNTED], ['all at 0', ZERO], ['the same parties everywhere', PARTIES]]) {
  test(`1: a choice beside a count stands whole, whoever saved first: ${name}`, () => {
    const base = show(rows, 0), chose = show(rows, 1), counted = put(base, 'score', { f2: '70' });
    now(chose, base);
    const late = merge(base, chose, counted);
    assert.equal(line(late.doc), line(chose));
    assert.deepEqual(late.lost, []);
    const early = merge(base, counted, chose);
    assert.equal(line(early.doc), line(chose));
    assert.deepEqual(early.lost, ['“Points 1” in the cue “Score”']);
    assert.equal(line(mergeSyncedShow(base, chose, counted, AT).doc), line(chose), 'a personal production');
  });
}

test('2: a count in one, in two and in all the cues of the list', () => {
  const base = show(COUNTED, 0), chose = show(COUNTED, 1);
  for (const counted of [put(base, 'turnout', { f6: '81' }), put(put(base, 'turnout', { f6: '81' }), 'score', { f4: '53' }), put(put(put(base, 'turnout', { f6: '81' }), 'score', { f4: '53' }), 'topic', { f0: 'The Old Town' })]) {
    now();
    assert.equal(line(merge(base, chose, counted).doc), line(chose));
    assert.equal(line(merge(base, counted, chose).doc), line(chose));
  }
});

test('fields outside the row, names, notes and settings merge as before', () => {
  const base = show(ZERO, 0);
  now();
  const ours = put(show(ZERO, 1), 'score', {}, { label: 'Mine', note: 'n' });
  const theirs = put(put(base, 'score', { f2: '3', f5: 'Bottom' }, { label: 'Theirs', accentColor: '#fff' }), 'topic', { f9: 'Now' });
  const { doc, lost } = merge(base, ours, theirs);
  const score = doc.cues[1];
  assert.deepEqual(score.values, { ...show(ZERO, 1).cues[1].values, f5: 'Bottom' });
  assert.deepEqual([score.label, score.note, score.accentColor, doc.cues[0].values.f9, doc.cues[0].values.f0], ['Theirs', 'n', '#fff', 'Now', 'Harbour']);
  assert.deepEqual(lost, ['the name in the cue “Theirs”'], 'only the name, and the row stands all the same');
});

test('3: two choices over one list, over lists that share a cue, and over lists that share none', () => {
  const base = show(COUNTED, 0);
  now();
  // Turnout is the same in both rows, so neither side seems to have changed it against the other.
  const both = merge(base, show(COUNTED, 1), show(COUNTED, 2));
  assert.equal(line(both.doc), line(show(COUNTED, 2)));
  assert.match(both.lost.join(), /“District” in the cue “Topic”/);
  const lists = { dashboardPages: pages(list(['topic', 'score'], 'a'), list(['score', 'turnout'], 'b')) };
  const shared = merge(show(COUNTED, 0, lists), show(COUNTED, [1, 1, 0], lists), show(COUNTED, [0, 2, 2], lists));
  assert.equal(line(shared.doc), line(show(COUNTED, [0, 2, 2])), 'ours goes back in Topic too');
  const apart = { dashboardPages: pages(list(['topic'], 'a'), list(['score', 'turnout'], 'b')) };
  assert.equal(line(merge(show(COUNTED, 0, apart), show(COUNTED, [1, 0, 0], apart), show(COUNTED, [0, 2, 2], apart)).doc), line(show(COUNTED, [1, 2, 2])));
  // List A, then list B, then a count that was made on the first row.
  const counted = put(show(COUNTED, 0, lists), 'score', { f2: '68' });
  assert.equal(line(merge(show(COUNTED, 0, lists), show(COUNTED, [1, 2, 2], lists), counted).doc), line(show(COUNTED, [1, 2, 2])));
  const same = merge(base, show(COUNTED, 1), put(show(COUNTED, 1), 'score', { f2: '42' }));
  assert.equal(line(same.doc), line(put(show(COUNTED, 1), 'score', { f2: '42' })), 'the same row chosen twice, and counted');
});

test('4: what the chooser counted or corrected before the save stays with the choice', () => {
  const base = show(ZERO, 0), counted = put(base, 'score', { f2: '3' });
  for (const values of [{ f2: '5' }, { f1: 'Aino K' }]) {
    now();
    const ours = put(show(ZERO, 1), 'score', values);
    assert.equal(line(merge(base, ours, counted).doc), line(ours));
  }
});

test('5: an Undo is a choice of the row before', () => {
  const base = show(ZERO, 1), undone = show(ZERO, 0), counted = put(base, 'score', { f2: '3' });
  now(undone, base);
  assert.equal(line(merge(base, undone, counted).doc), line(undone));
  assert.equal(line(merge(base, counted, undone).doc), line(undone));
});

test('6: the same row chosen again leaves the other count, also with a name put right in the table', () => {
  const base = put(show(COUNTED, 0), 'score', { f1: 'Vaino K' });
  const fixed = [['Old Town', 'Väinö', '67', 'Mia', '52', '80'], ...COUNTED.slice(1)];
  now();
  const { doc } = merge(base, show(fixed, 0), put(base, 'score', { f2: '70' }));
  assert.deepEqual([doc.cues[1].values.f1, doc.cues[1].values.f2], ['Väinö', '70']);
});

test('7: a cue that is gone, connected, or given a message on the other computer', () => {
  const base = show(ZERO, 0), chose = show(ZERO, 1);
  now();
  const counted = put(base, 'score', { f2: '3' });
  const gone = merge(base, chose, { ...counted, cues: counted.cues.filter((c) => c.id !== 'turnout') });
  assert.equal(line(gone.doc), line({ cues: chose.cues.slice(0, 2) }));
  const message = put(base, 'score', { f1: 'A viewer' }, { stagedFrom: { id: 'm', fields: ['f1'] } });
  const whole = merge(base, chose, message);
  assert.equal(line(whole.doc), line(message), 'one cue can only be theirs, so all of it is');
  assert.match(whole.lost.join(), /“District”/);
  const connected = { ...counted, bindings: { Score: { f2: 'src.a' } } };
  const kept = merge(base, chose, connected).doc;
  assert.deepEqual([kept.cues[0].values.f0, kept.cues[1].values.f1], ['Harbour', 'Aino'], 'the connected figure is its source’s');
});

test('8: one save merged twice: a choice before or after the first merge, and a quick Undo between', () => {
  const base = show(ZERO, 0), chose = show(ZERO, 1), counted = put(base, 'score', { f2: '3' });
  const twice = (sent, later, theirs) => {
    const first = merge(base, sent, theirs);
    return merge(sent, later, first.doc, [], [], first.textLost, first.connections, { first: { base, theirs, rows: first.rows } });
  };
  now();
  assert.equal(line(twice(chose, base, counted).doc), line(counted), 'the count is back with its row');
  assert.equal(line(twice(chose, put(chose, 'score', { f2: '1' }), counted).doc), line(put(chose, 'score', { f2: '1' })));
  assert.equal(line(twice(put(base, 'topic', {}, { note: 'x' }), chose, counted).doc), line(chose));
  // A name typed in Score lost in the first merge; the choice after it is whole.
  const typed = put(base, 'score', { f1: 'Me' });
  now(chose, typed);
  assert.equal(line(twice(typed, chose, put(base, 'score', { f1: 'You' })).doc), line(chose));
});

test('8: a typed draft in one of the cues goes with the row', () => {
  const draft = (from, to) => [{ cueId: 'score', before: cueFieldsKey(from.cues[1]), after: cueFieldsKey(to.cues[1]) }];
  const base = show(PARTIES, 0);
  // Their choice leaves the text of this cue as it was.
  const typed = put(base, 'score', { f2: '3' });
  const theirs = merge(base, typed, show(PARTIES, 1), draft(base, typed));
  assert.equal(line(theirs.doc), line(show(PARTIES, 1)));
  assert.deepEqual(theirs.lost, ['“Points 1” in the cue “Score”']);
  const zero = show(ZERO, 0), ours = show(ZERO, 1);
  now();
  assert.equal(line(merge(zero, ours, put(zero, 'turnout', { f6: '9' }), draft(zero, ours)).doc), line(ours), 'ours stands');
  const back = put(show(ZERO, [2, 0, 0]), 'turnout', { f6: '9' });
  assert.equal(line(merge(zero, ours, { ...back, dashboardPages: pages(list(['topic'], 'x')) }, draft(zero, ours)).doc), line(back), 'ours goes back, its draft too');
});

test('8: a save without an answer does not undo what somebody chose after it', () => {
  const base = show(ZERO, 0), again = put(show(ZERO, 0), 'score', { f2: '4' });
  now();
  assert.equal(line(merge(base, show(ZERO, 1), again, [], [], [], undefined, { inDoubt: true }).doc), line(again));
});

test('9: an old choice goes back where its fields were changed, and only there', () => {
  const base = show(ZERO, 0), chose = show(ZERO, 1), counted = put(base, 'score', { f2: '3' });
  old();
  const { doc, lost } = merge(base, chose, counted);
  assert.equal(line(doc), line(counted));
  assert.match(lost.join(), /“District” in the cue “Topic”/);
  assert.equal(line(merge(base, chose, put(base, 'topic', { f9: 'Now' })).doc), line(put(chose, 'topic', { f9: 'Now' })));
});

test('9: a name typed back to the table’s is no choice', () => {
  const base = put(show(COUNTED, 0), 'score', { f1: 'Vaino K', f2: '68' });
  const only = { dashboardPages: undefined };
  const { doc, lost } = merge({ ...base, ...only }, { ...put(base, 'score', { f1: 'Vaino' }), ...only }, { ...put(base, 'score', { f2: '70' }), ...only });
  assert.deepEqual([doc.cues[1].values.f1, doc.cues[1].values.f2, lost], ['Vaino', '70', []]);
});

test('10: Load row without a list; straps that are meant to differ; rows with equal names; an empty row', () => {
  const none = { dashboardPages: undefined };
  const base = show(ZERO, 0, none), loaded = show(ZERO, [0, 1, 0], none), counted = put(base, 'score', { f2: '3' });
  now();
  assert.equal(line(merge(base, loaded, counted).doc), line(loaded));
  assert.equal(line(merge(base, counted, loaded).doc), line(loaded));

  const people = { id: 't', name: 'Guests', kind: 'generic', columns: [{ key: 'n', label: 'Name' }, { key: 'r', label: 'Role' }], rows: [['Ann', 'Host'], ['Bo', 'Guest'], ['Cy', 'Guest'], ['', ''], ['Bo', 'Guest']].map(([n, r], i) => ({ id: `r${i}`, values: { n, r } })) };
  const strap = (id, [n, r]) => ({ id, sourceId: 'Strap', label: id, values: { f0: n, f1: r } });
  const straps = (a, b, c) => ({ id: 's', name: 'S', updatedAt: AT, graphics: [graphic('Strap', [field('f0', 'Name'), field('f1', 'Role')])], datasets: [people], dashboardPages: pages(list(['a', 'b', 'c'])), cues: [strap('a', a), strap('b', b), strap('c', c)] });
  const [ann, bo, cy] = [['Ann', 'Host'], ['Bo', 'Guest'], ['Cy', 'Guest']];
  const start = straps(ann, bo, cy);
  rowChosen('s', [['a', { f0: 'Cy', f1: 'Guest' }]], start.cues);
  const two = merge(start, straps(cy, bo, cy), straps(ann, ['Bo K', 'Guest'], cy));
  assert.deepEqual([line(two.doc), two.lost], [line(straps(cy, ['Bo K', 'Guest'], cy)), []], 'another strap is another matter');
  rowChosen('s', [['a', { f0: 'Ann', f1: 'Host' }]], start.cues);
  const cleared = merge(start, straps(['', ''], bo, cy), straps(['Ann', 'Anchor'], bo, cy));
  assert.equal(cleared.doc.cues[0].values.f1, 'Anchor', 'clearing a name chooses no row');
  // Ann was chosen here, is saved, and is put right by hand: no new choice, so the other strap keeps its name.
  for (const [mine, other] of [[straps(['Ann K', 'Host'], bo, cy), straps(ann, ['Bo L', 'Guest'], cy)], [straps(ann, ['Bo L', 'Guest'], cy), straps(['Ann K', 'Host'], bo, cy)]]) {
    const { doc, lost } = merge(start, mine, other);
    assert.deepEqual([line(doc), lost], [line(straps(['Ann K', 'Host'], ['Bo L', 'Guest'], cy)), []]);
  }
  // Bo chosen for the first strap is nothing to the one that showed Bo already.
  rowChosen('s', [['a', { f0: 'Bo', f1: 'Guest' }]], start.cues);
  const [loaded2, chair] = [straps(bo, bo, cy), straps(ann, ['Bo', 'Chair'], cy)];
  for (const [mine, other] of [[loaded2, chair], [chair, loaded2]]) {
    const { doc, lost } = merge(start, mine, other);
    assert.deepEqual([line(doc), lost], [line(straps(bo, ['Bo', 'Chair'], cy)), []]);
  }
});

test('10: a two-sided graphic: a row for one side leaves the other side’s count', () => {
  const teams = { id: 't', name: 'Teams', kind: 'teams', columns: [{ key: 'n', label: 'Team' }, { key: 's', label: 'Score' }], rows: [['Reds', '0'], ['Blues', '0'], ['Greens', '0'], ['Yellows', '0']].map(([n, s], i) => ({ id: `r${i}`, values: { n, s } })) };
  const fields = [field('f0', 'Team A'), field('f1', 'Score A', 'number'), field('f2', 'Team B'), field('f3', 'Score B', 'number')];
  const match = (a, x, b, y) => ({ id: 's', name: 'S', updatedAt: AT, graphics: [graphic('Board', fields)], datasets: [teams], dashboardPages: pages(list(['m'], 'a', 't', 'A'), list(['m'], 'b', 't', 'B')), cues: [{ id: 'm', sourceId: 'Board', label: 'Match', values: { f0: a, f1: x, f2: b, f3: y } }] });
  rowChosen('s', [['m', { f0: 'Greens', f1: '0' }]], match('Reds', '0', 'Blues', '0').cues);
  const base = match('Reds', '0', 'Blues', '0');
  assert.equal(line(merge(base, match('Greens', '0', 'Blues', '0'), match('Reds', '2', 'Blues', '1')).doc), 'Greens 0 Blues 1');
  // Then the other side too: both choices of the one cue are known, each against a count for the row it replaced.
  rowChosen('s', [['m', { f2: 'Yellows', f3: '0' }]], match('Greens', '0', 'Blues', '0').cues);
  const chose = match('Greens', '0', 'Yellows', '0');
  rowsRead(chose);
  for (const [x, y] of [['1', '0'], ['0', '1'], ['2', '1']]) assert.equal(line(merge(base, chose, match('Reds', x, 'Blues', y)).doc), line(chose));
  // One of them taken back: the other still stands.
  rowsRead(match('Greens', '0', 'Blues', '0'));
  assert.equal(line(merge(base, match('Greens', '0', 'Blues', '0'), match('Reds', '1', 'Blues', '3')).doc), 'Greens 0 Blues 3');
});

test('10: a table removed or edited meanwhile, and a list added by the chooser', () => {
  const base = show(ZERO, 0, { dashboardPages: undefined }), ours = show(ZERO, 1), counted = put(base, 'score', { f2: '3' });
  now();
  assert.equal(line(merge(base, ours, counted).doc), line(ours), 'the list is only ours');
  assert.equal(line(merge(base, ours, { ...counted, datasets: [] }).doc), line(ours));
  assert.equal(line(merge(base, ours, { ...counted, datasets: [table([...ZERO, ['New', 'X', '0', 'Y', '0', '0']])] }).doc), line(ours));
});

test('7: a cue that only one side has keeps its figure', () => {
  const of = (...cues) => ({ dashboardPages: pages(list(cues)) });
  const two = (s) => ({ ...s, cues: s.cues.slice(0, 2), ...of('topic', 'score') });
  const base = two(show(ZERO, 0)), chose = two(show(ZERO, 1));
  const added = { ...put(show(ZERO, 0), 'score', { f2: '3' }), ...of(...ALL) };
  added.cues[2].values.f6 = '80';
  now();
  for (const [ours, theirs] of [[chose, added], [added, chose]]) {
    const { doc, lost } = merge(base, ours, theirs);
    assert.equal(line(doc), `${line(chose)} | 80`);
    assert.doesNotMatch(lost.join(), /Voted/);
  }
  const all = show(ZERO, 0), without = two(show(ZERO, 1)), counted = put(all, 'turnout', { f6: '81' }, { note: 'x' });
  for (const [ours, theirs] of [[without, counted], [counted, without]]) {
    const { doc, lost } = merge(all, ours, theirs);
    const kept = doc.cues.find((c) => c.id === 'turnout');
    assert.ok(kept ? kept.values.f6 === '81' : lost.join().includes('Turnout'), 'kept as it is, or said');
  }
});

test('1: the same parties everywhere, and a district name that is not in the table', () => {
  const chose = show(PARTIES, 1);
  for (const f0 of ['Old Town (prel.)', '']) {
    const base = put(show(PARTIES, 0), 'topic', { f0 }), counted = put(base, 'score', { f2: '3' });
    now(chose, base);
    assert.equal(line(merge(base, chose, counted).doc), line(chose), 'this page knows that it chose');
    const onTop = put(chose, 'score', { f2: '1' });
    assert.equal(line(merge(base, onTop, counted).doc), line(onTop), 'and counted');
    const early = merge(base, counted, chose);
    assert.equal(line(early.doc), line(chose));
    assert.deepEqual(early.lost, ['“Points 1” in the cue “Score”']);
    old(chose, base);
    assert.equal(line(merge(base, chose, counted).doc), line(counted));
    assert.equal(rowsChosen(base, chose)[0].name, 'Harbour');
  }
  // The name put right and a vote counted in one save.
  const base = show(PARTIES, 0), both = put(put(base, 'topic', { f0: 'Old Town (prel.)' }), 'score', { f2: '3' });
  const late = merge(base, both, chose);
  assert.equal(line(late.doc), line(chose));
  assert.match(late.lost.join(), /District.*Points 1/);
  now(chose, base);
  assert.equal(line(merge(base, chose, both).doc), line(chose));
});

test('a cue that the choice left alone keeps the other count', () => {
  const only = { dashboardPages: pages(list(['score', 'turnout'])) };
  const base = show(COUNTED, 0, only), loaded = show(COUNTED, [0, 1, 0], only), counted = put(base, 'turnout', { f6: '81' });
  const want = put(loaded, 'turnout', { f6: '81' });
  const lists = { dashboardPages: pages(list(['topic', 'score'], 'a'), list(['score', 'turnout'], 'b')) };
  for (const [from, chose, whole] of [[base, loaded, want], [show(COUNTED, 0, lists), show(COUNTED, [1, 1, 0], lists), put(show(COUNTED, [1, 1, 0]), 'turnout', { f6: '81' })]]) {
    const other = { ...counted, dashboardPages: from.dashboardPages };
    rowChosen('s', chose.cues.slice(0, 2).map((c) => [c.id, c.values]), from.cues);
    for (const [ours, theirs] of [[chose, other], [other, chose]]) {
      const { doc, lost } = merge(from, ours, theirs);
      assert.deepEqual([line(doc), lost], [line(whole), []]);
    }
  }
});

test('a choice that somebody answered is over; one of several in a row counts from the first', () => {
  const base = show(ZERO, 0), castle = show(ZERO, 2);
  now(show(ZERO, 1), base);
  // Harbour was saved, they chose Castle over it. A name put right here now is no choice of Harbour.
  const mine = put(castle, 'topic', { f0: 'Castle K' }), counted = put(castle, 'score', { f2: '3' });
  assert.equal(line(merge(castle, mine, counted).doc), line(put(mine, 'score', { f2: '3' })));
  now(show(ZERO, 1), base);
  now(castle, show(ZERO, 1));
  assert.equal(line(merge(base, castle, put(base, 'score', { f2: '3' })).doc), line(castle));
});

test('a choice taken back is over, and a count between two choices breaks nothing', () => {
  for (const rows of [ZERO, PARTIES]) {
    const base = show(rows, 0), chose = show(rows, 1);
    now(chose, base);
    for (const s of [base, chose, base]) rowsRead(s);
    const mine = put(base, 'topic', { f0: 'Old Town K' }), counted = put(base, 'score', { f2: '3' });
    const { doc, lost } = merge(base, mine, counted);
    assert.deepEqual([line(doc), lost], [line(put(mine, 'score', { f2: '3' })), []]);
  }
  const none = { dashboardPages: undefined };
  const base = show(ZERO, 0, none), castle = show(ZERO, [0, 2, 0], none), counted = show(ZERO, [0, 1, 0], none);
  now(counted, base);
  rowsRead(counted);
  const plus = put(counted, 'score', { f2: '1' });
  rowsRead(plus);
  now(castle, plus);
  assert.equal(line(merge(base, castle, put(base, 'score', { f2: '3' })).doc), line(castle));
});

test('a cue that held the chosen row already keeps the count made on it', () => {
  const base = show(ZERO, [0, 1, 1]), chose = show(ZERO, 1), counted = put(base, 'score', { f2: '3' });
  now(chose, base);
  for (const [ours, theirs] of [[chose, counted], [counted, chose]]) {
    const { doc, lost } = merge(base, ours, theirs);
    assert.deepEqual([line(doc), lost], [line(put(chose, 'score', { f2: '3' })), []]);
  }
});

test('4: this page chose and put the name right before the save, with the same parties everywhere', () => {
  const base = show(PARTIES, 0), chose = show(PARTIES, 1), ours = put(chose, 'topic', { f0: 'Harbour (prel.)' });
  now(chose, base);
  assert.equal(line(merge(base, ours, put(base, 'score', { f2: '3' })).doc), line(ours));
});

test('a table or a page of another shape stops no save', () => {
  const odd = [
    { datasets: [{ ...table(ZERO), rows: [{ id: 'x' }] }] }, { datasets: [{ id: 't', name: 'T', rows: [] }] },
    { datasets: [{ ...table(ZERO), columns: [{ key: 'c0' }, { key: 'c1', label: 7 }] }] }, { datasets: [null] },
    { dashboardPages: pages(null, list(ALL)) }, { dashboardPages: { p: 1 } },
    { graphics: [{ ...GRAPHICS[0], template: { fields: [{ field: 'f0', title: 5, ftype: 'textfield' }] } }, ...GRAPHICS.slice(1)] },
  ];
  for (const extra of odd) {
    now();
    const base = show(ZERO, 0, extra);
    for (const at of [settleRows, rowsChosen]) {
      assert.doesNotThrow(() => at === rowsChosen ? rowsChosen(base, show(ZERO, 1, extra))
        : settleRows({ base, ours: show(ZERO, 1, extra), theirs: put(base, 'score', { f2: '3' }) }, { back: new Set() }), JSON.stringify(extra).slice(0, 80));
    }
  }
});

test('a show without tables merges as before', () => {
  const plain = (s) => ({ ...s, datasets: undefined, dashboardPages: undefined });
  const base = plain(show(ZERO, 0));
  const { doc, rows } = merge(base, plain(show(ZERO, 1)), plain(put(base, 'score', { f2: '3' })));
  assert.deepEqual([doc.cues[1].values.f1, doc.cues[1].values.f2, rows], ['Aino', '3', []]);
});

test('M5: who counted or typed is told what went with another computer’s choice, once', () => {
  const air = { f: undefined }, aired = () => air.f;
  const base = show(ZERO, 0), counted = put(base, 'score', { f2: '3' });
  const page = (...wrote) => {
    const notice = createChoiceNotice();
    notice.read(base, aired);
    for (const [cue, values, at] of wrote) notice.wrote(cue, values, at);
    assert.equal(notice.read(counted, aired), null, 'its own count is no news');
    return notice;
  };
  const line = 'Harbour was chosen on another computer. Your 3 for Points 1 in Score is gone, made for Old Town.';
  const mine = page(['score', { f2: '3' }]);
  assert.equal(mine.read(show(ZERO, 1), aired), line);
  assert.equal(mine.read(show(ZERO, 2), aired), null);
  assert.equal(page().read(show(ZERO, 1), aired), null, 'nothing was counted here');
  assert.equal(page(['score', { f2: '3' }, Date.now() - OWN_EDIT_MS - 1]).read(show(ZERO, 1), aired), null, 'long ago');
  air.f = '3';
  assert.equal(page(['score', { f2: '3' }]).read(show(ZERO, 1), aired), null, 'it was on air');
  air.f = undefined;
  const here = page(['score', { f2: '3' }]);
  here.chose('score', { f1: '', f2: '' });
  assert.equal(here.read(show(ZERO, 1), aired), null, 'chosen on this page');
  assert.equal(page(['score', { f2: '3' }]).read(put(counted, 'score', { f2: '9' }), aired), null, 'another count is no choice');
});

test('the cues that came to hold another row between two reads, and never a count (#5468)', () => {
  const base = show(COUNTED, 0);
  const turned = (now, was = base) => [...new Set(rowsTurned(was, now).map(([id, fields]) => `${id} ${fields.join(' ')}`))];
  assert.deepEqual(turned(show(COUNTED, 1)), ['topic f0', 'score f1 f2 f3 f4', 'turnout f6']);
  assert.deepEqual(turned(put(base, 'score', { f2: '70' })), []);
  assert.deepEqual(turned(put(base, 'score', { f1: 'Vainö' })), [], 'a name put right by hand');
  assert.deepEqual(turned(put(base, 'topic', { f9: 'Later' })), [], 'a field that no row fills');
  // Load row of one cue, with no list on the dashboard.
  const loose = { ...base, dashboardPages: undefined };
  assert.deepEqual(turned(put(loose, 'score', { f1: 'Aino', f2: '41', f3: 'Tomas', f4: '38' }), loose), ['score f1 f2 f3 f4']);
  assert.deepEqual(rowsTurned(base, base), []);
});

test('a cue that two tables fill, on a page that was reloaded while the other one counts (#5468)', () => {
  const two = (score) => ({ ...show(COUNTED, 0), cues: [{ id: 'score', sourceId: 'Score', label: 'Score', values: score }],
    datasets: [
      { id: 'a', name: 'Results', kind: 'generic', columns: [{ key: 'n', label: 'Name 1' }, { key: 'v', label: 'Points 1' }], rows: [['Vaino', '67'], ['Aino', '41']].map(([n, v], i) => ({ id: `a${i}`, values: { n, v } })) },
      { id: 'b', name: 'Places', kind: 'generic', columns: [{ key: 'n', label: 'Name 1' }, { key: 'v', label: 'Points 2' }], rows: [['Vaino', '1'], ['Aino', '2']].map(([n, v], i) => ({ id: `b${i}`, values: { n, v } })) },
    ], dashboardPages: undefined });
  const OLD = { f1: 'Vaino', f2: '67', f4: '1' }, NEW = { f1: 'Aino', f2: '41', f4: '2' };
  assert.deepEqual(rowsTurned(two(OLD), two(NEW)).map(([id, fields]) => [id, [...fields].sort()]), [['score', ['f1', 'f2', 'f4']]]);
  for (const reloaded of [false, true]) {
    let now = two(reloaded ? NEW : OLD), aired = OLD;
    const values = () => now.cues[0].values;
    const c = createAirCorrections({ liveCue: () => 'score', aired: (_, key) => aired[key], shown: (_, key) => values()[key], saved: values, now: () => 0 });
    const count = (f2) => { c.heard('Score', 'score', { f2 }, ['f2'], ['f2']); aired = { ...aired, f2 }; };
    const came = (was) => { for (const [id, fields] of rowsTurned(was, now)) c.rowCame('Score', id, fields); };
    if (!reloaded) {
      count('68');
      assert.deepEqual(c.held('Score', 'score').kept, { f2: '68' });
      const was = now;
      now = two(NEW);
      came(was);
    } else came(asAired(now, new Map([['score', aired]])));
    count('69');
    assert.deepEqual(c.held('Score', 'score').kept, {});
  }
  const same = two({ ...OLD, f2: '60' });
  assert.deepEqual(rowsTurned(asAired(same, new Map([['score', OLD]])), same), [], 'an older figure is no row');
});
