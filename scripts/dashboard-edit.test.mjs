// guards: src/model/dashboardEdit.ts, src/model/dashboardPages.ts, src/model/dashboardDrag.ts
//
// ARRANGING THE PAGES OF BUTTONS (docs/work-specs/dashboard-pages/board-rules.md B3, B5, B6). A page is
// written as text here: `first: g1[a b] g2[c]` is one page of two groups.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const E = await import('../src/model/dashboardEdit.ts');
const { landAmong, landButton } = await import('../src/model/dashboardDrag.ts');
const { FIRST_PAGE_ID, mergeDashboardPages, previewsFirst, toPreview } = await import('../src/model/dashboardPages.ts');

const pages = (...lines) => lines.map((line) => {
  const [id, rest] = line.split(':');
  const groups = [...rest.matchAll(/(\w+)\[([^\]]*)\]/g)].map(([, group, held]) => ({
    id: group, name: group, size: 'N', buttons: held.split(' ').filter(Boolean).map((b) => ({ id: b, kind: 'cue', target: `cue-${b}` })),
  }));
  return { id, name: id, groups };
});
const said = (list) => list && list.map((p) => `${p.id}:${p.groups.map((g) => ` ${g.id}[${g.buttons.map((b) => b.id).join(' ')}]`).join('')}`);
const ids = (prefix = 'new') => { let n = 0; return () => `${prefix}${(n += 1)}`; };
const find = (list, id) => list.flatMap((p) => [p, ...p.groups.flatMap((g) => [g, ...g.buttons])]).find((x) => x.id === id);
const BASE = pages('p1: g1[a b] g2[c]', 'p2: g3[d]');
const is = (edit, ...wanted) => {
  const before = structuredClone(BASE);
  assert.deepEqual(said(edit(BASE)), wanted);
  assert.deepEqual(BASE, before, 'the pages it was given are left as they were');
};

test('each edit changes its own thing, and every id stays', () => {
  is(E.addPage('p1', 'x', ids()), 'p1: g1[a b] g2[c]', 'x: new1[]', 'p2: g3[d]');
  is(E.stepPage('p2', -1), 'p2: g3[d]', 'p1: g1[a b] g2[c]');
  is(E.removePage('p1'), 'p2: g3[d]');
  is(E.addGroup('p1', 'x'), 'p1: g1[a b] g2[c] x[]', 'p2: g3[d]');
  is(E.stepGroup('g1', 1), 'p1: g2[c] g1[a b]', 'p2: g3[d]');
  is(E.removeGroup('g1', ids()), 'p1: g2[c]', 'p2: g3[d]');
  is(E.groupToPage('g1', 'p2', ids()), 'p1: g2[c]', 'p2: g3[d] g1[a b]');
  is(E.addButton('g2', { kind: 'cue', target: 'cue' }, 'x'), 'p1: g1[a b] g2[c x]', 'p2: g3[d]');
  is(E.stepButton('b', -1), 'p1: g1[b a] g2[c]', 'p2: g3[d]');
  is(E.removeButton('a'), 'p1: g1[b] g2[c]', 'p2: g3[d]');
  is(E.buttonToPage('a', 'p2'), 'p1: g1[b] g2[c]', 'p2: g3[d a]');
  assert.equal(find(E.renamePage('p1', 'Show')(BASE), 'p1').name, 'Show');
  assert.deepEqual(find(E.addButton('g2', { kind: 'cue', target: 'cue-9' }, 'x')(BASE), 'x'), { id: 'x', kind: 'cue', target: 'cue-9' });
});

test('a button or group goes before another one, on its page or another, and last where that one is gone', () => {
  is(E.moveButton('a', 'g1', null), 'p1: g1[b a] g2[c]', 'p2: g3[d]');
  is(E.moveButton('b', 'g1', 'a'), 'p1: g1[b a] g2[c]', 'p2: g3[d]');
  is(E.moveButton('a', 'g2', 'c'), 'p1: g1[b] g2[a c]', 'p2: g3[d]');
  is(E.moveButton('a', 'g3', 'd'), 'p1: g1[b] g2[c]', 'p2: g3[a d]');
  is(E.moveButton('a', 'g2', 'gone'), 'p1: g1[b] g2[c a]', 'p2: g3[d]');
  is(E.moveGroup('g2', 'p1', 'g1', ids()), 'p1: g2[c] g1[a b]', 'p2: g3[d]');
  is(E.moveGroup('g1', 'p1', null, ids()), 'p1: g2[c] g1[a b]', 'p2: g3[d]');
  is(E.moveGroup('g1', 'p2', 'g3', ids()), 'p1: g2[c]', 'p2: g1[a b] g3[d]');
  is(E.moveGroup('g3', 'p1', 'gone', ids()), 'p1: g1[a b] g2[c] g3[d]', 'p2: new1[]');
  is(E.moveGroup('g3', 'p2', null, ids()), 'p1: g1[a b] g2[c]', 'p2: g3[d]');
  // Case 5: what it is, or where it goes, was removed on another screen meanwhile.
  for (const edit of [E.moveButton('x', 'g1', null), E.moveButton('a', 'x', null), E.moveGroup('x', 'p1', null, ids()), E.moveGroup('g1', 'x', null, ids())]) assert.equal(edit(BASE), null);
  const large = E.patchButton('a', { color: 'blue', size: 'L' })(BASE);
  assert.deepEqual(find(E.moveButton('a', 'g3', null)(large), 'a'), find(large, 'a'), 'its colour and size go with it');
});

test('where a dragged thing lands: before or after the nearest in its row, and nowhere where it would stay', () => {
  // Two rows of 100 x 50 with 10 between: a b c, then d e.
  const box = (col, row) => ({ left: col * 110, top: row * 60, right: col * 110 + 100, bottom: row * 60 + 50 });
  const items = [['a', 0, 0], ['b', 1, 0], ['c', 2, 0], ['d', 0, 1], ['e', 1, 1]].map(([id, col, row]) => ({ id, box: box(col, row) }));
  const at = (x, y, dragged = 'x') => { const to = landAmong({ x, y }, items, dragged); return to && [to.before, to.line.x, to.line.top]; };
  assert.deepEqual(at(20, 20), ['a', -5, 0]);
  assert.deepEqual(at(80, 20), ['b', 105, 0]);
  assert.deepEqual(at(400, 20), ['d', 325, 0], 'after the last of a row is before the first of the next, shown where the hand is');
  assert.deepEqual(at(20, 70), ['d', -5, 60]);
  assert.deepEqual(at(400, 500), [null, 215, 60]);
  assert.deepEqual([at(20, 20, 'a'), at(80, 20, 'a'), at(20, 20, 'b'), at(400, 500, 'e')], [null, null, ['a', -5, 0], null]);
  assert.equal(landAmong({ x: 0, y: 0 }, [], 'x'), null);
  const groups = [{ id: 'g1', box: { left: 0, top: 0, right: 330, bottom: 110 }, buttons: items }, { id: 'g2', box: { left: 340, top: 0, right: 480, bottom: 80 }, buttons: [] }];
  const land = (x, y) => { const to = landButton({ x, y }, groups, 'a'); return to && [to.group, to.before]; };
  assert.deepEqual([land(300, 20), land(338, 20), land(400, 40), land(600, 40), land(400, 95)], [['g1', 'd'], ['g2', null], ['g2', null], null, null]);
});

test('a page always has a group', () => {
  is(E.removeGroup('g3', ids()), 'p1: g1[a b] g2[c]', 'p2: new1[]');
  is(E.groupToPage('g3', 'p1', ids()), 'p1: g1[a b] g2[c] g3[d]', 'p2: new1[]');
});

test('an own colour or size is taken away again, and nothing is saved for it', () => {
  const blue = E.patchButton('a', { color: 'blue', size: 'L' })(BASE);
  assert.deepEqual(find(blue, 'a'), { id: 'a', kind: 'cue', target: 'cue-a', color: 'blue', size: 'L' });
  assert.deepEqual(E.patchButton('a', { color: undefined, size: undefined })(blue), BASE);
  assert.deepEqual(E.sameSize('g1')(E.patchButton('b', { size: 'S' })(BASE)), BASE);
  assert.deepEqual(E.patchGroup('g1', { color: undefined })(E.patchGroup('g1', { color: 'teal' })(BASE)), BASE);
});

test('an edit of a thing that somebody else removed, and a step off the end, change nothing', () => {
  const gone = [
    E.renamePage('no', 'x'), E.stepPage('no', 1), E.removePage('no'), E.addGroup('no', 'x'), E.patchGroup('no', { size: 'L' }), E.sameSize('no'), E.stepGroup('no', 1),
    E.removeGroup('no', ids()), E.groupToPage('no', 'p1', ids()), E.groupToPage('g1', 'no', ids()), E.addButton('no', { kind: 'cue', target: 'c' }, 'x'), E.patchButton('no', { size: 'L' }),
    E.stepButton('no', 1), E.removeButton('no'), E.buttonToPage('no', 'p2'), E.buttonToPage('a', 'no'),
    E.stepPage('p1', -1), E.stepPage('p2', 1), E.stepGroup('g3', 1), E.stepButton('a', -1),
  ];
  for (const edit of gone) assert.equal(edit(BASE), null);
});

test('a new page gets a free name, and the first of all its fixed id', () => {
  assert.deepEqual(E.addPage(null, 'x', ids())([]).map((p) => [p.id, p.name]), [[FIRST_PAGE_ID, 'Page 1']]);
  const three = E.addPage('p2', 'x', ids())(BASE);
  assert.equal(three[2].name, 'Page 3');
  assert.equal(E.addPage(null, 'y', ids())(three.slice(1))[2].name, 'Page 4', 'Page 3 is taken');
});

test('case 8: the page nearest to one that was deleted', () => {
  const was = ['p1', 'p2', 'p3'];
  const left = (...names) => names.map((id) => ({ id, name: id, groups: [] }));
  assert.equal(E.nearestPage(left('p1', 'p2', 'p3'), 'p2', was), 'p2');
  assert.equal(E.nearestPage(left('p1', 'p3'), 'p2', was), 'p3');
  assert.equal(E.nearestPage(left('p1'), 'p3', was), 'p1');
  assert.equal(E.nearestPage(left('x', 'p1'), 'p3', was), 'p1');
  assert.equal(E.nearestPage(left('p1', 'p2'), 'never heard of', was), 'p1');
  assert.equal(E.nearestPage(left('p1'), null, []), 'p1');
  assert.equal(E.nearestPage([], 'p1', was), null);
});

const CUES = [
  { id: 'c1', sourceId: 'g', label: 'One', values: {} },
  { id: 'c2', sourceId: 'g', label: 'Two', values: {}, folderId: 'f1' },
  { id: 'c3', source: 'playout', sourceId: 'i', label: 'Film', values: {}, folderId: 'f1' },
  { id: 'c4', sourceId: 'g', label: 'Four', values: {}, folderId: 'f1' },
  { id: 'c5', source: 'playout', sourceId: 'i', label: 'Film 2', values: {}, folderId: 'f2' },
  { id: 'c6', source: 'control', sourceId: '', label: 'Lights', values: {}, control: { v: 1, kind: 'osc', destinationId: 'd', address: '/go', args: [] } },
];
const UNREADABLE = { id: 'c7', source: 'control', sourceId: '', label: 'From a later version', values: {}, control: { v: 9, kind: 'laser' } };
const FOLDERS = [{ id: 'f1', name: 'Opening' }, { id: 'f2', name: 'Only films' }];

test('Fill: a group for each folder, then the others; a cue this version cannot read is counted', () => {
  const fill = E.fillFromRundown([...CUES, UNREADABLE], FOLDERS, null, ids());
  const made = fill.edit([]);
  assert.equal(fill.left, 1);
  assert.deepEqual(made.map((p) => p.id), [FIRST_PAGE_ID]);
  assert.deepEqual(made[0].groups.map((g) => [g.name, g.buttons.map((b) => b.target)]), [['Opening', ['c2', 'c3', 'c4']], ['Only films', ['c5']], ['Other cues', ['c1', 'c6']]]);
  const all = made.flatMap((p) => p.groups.flatMap((g) => [g.id, ...g.buttons.map((b) => b.id)]));
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(E.fillFromRundown(CUES.slice(0, 1), undefined, null, ids()).edit([])[0].groups.map((g) => g.name), ['Cues']);
  const empty = pages('p1: g1[]', 'p2: g2[]');
  assert.deepEqual(E.fillFromRundown(CUES, FOLDERS, 'p2', ids()).edit(empty).map((p) => p.groups.length), [1, 3], 'the open page is the one filled');
  assert.equal(E.fillFromRundown([UNREADABLE], FOLDERS, null, ids()).edit([]), null, 'nothing to fill with');
});

test('a folder that plays as one gets a button, first in its group; a One-by-one folder gets none', () => {
  const folders = [{ id: 'f1', name: 'Opening', mode: 'together' }, { id: 'f2', name: 'Films', mode: 'through' }];
  const buttons = (list) => E.fillFromRundown(CUES, list, null, ids()).edit([])[0].groups.map((g) => g.buttons.map((b) => `${b.kind} ${b.target}`));
  assert.deepEqual(buttons(folders).slice(0, 2), [['folder f1', 'cue c2', 'cue c3', 'cue c4'], ['folder f2', 'cue c5']]);
  assert.deepEqual(buttons([{ ...folders[0], mode: 'manual' }]).slice(0, 1), [['cue c2', 'cue c3', 'cue c4']]);
  const added = E.addButton('g1', { kind: 'folder', target: 'f1' }, 'new')(pages('p1: g1[]'));
  assert.deepEqual(added[0].groups[0].buttons, [{ id: 'new', kind: 'folder', target: 'f1' }]);
});

test('case 12: Fill changes nothing where there is a button, and two at one moment leave one page', () => {
  assert.equal(E.fillFromRundown(CUES, FOLDERS, null, ids()).edit(BASE), null);
  const [mine, theirs] = ['m', 't'].map((who) => E.fillFromRundown(CUES, FOLDERS, null, ids(who)).edit([]));
  assert.deepEqual(mergeDashboardPages([], mine, theirs).pages, theirs);
});

test('case 12: Undo and Redo take back the own step only, and say what they could not', () => {
  const run = (list, edit) => ({ was: list, now: edit(list) });
  const step = run(BASE, E.patchGroup('g1', { size: 'L' }));
  // Somebody else adds a button there, and changes something else, before the Undo.
  const theirs = E.renamePage('p2', 'Hers')(E.addButton('g1', { kind: 'cue', target: 'cue-x' }, 'x')(step.now));
  const undo = E.takeBack(step);
  const undone = undo.edit(theirs);
  assert.deepEqual([find(undone, 'g1').size, said(undone), find(undone, 'p2').name, undo.lost()], ['N', ['p1: g1[a b x] g2[c]', 'p2: g3[d]'], 'Hers', false]);
  const redo = E.takeBack({ was: theirs, now: undone });
  assert.deepEqual(redo.edit(undone), theirs);
  // They changed the very same thing: theirs stays.
  const clash = E.takeBack(step);
  assert.equal(find(clash.edit(E.patchGroup('g1', { size: 'S' })(step.now)), 'g1').size, 'S');
  assert.equal(clash.lost(), true);
  // A page taken away comes back whole, and one they have put a button on is not taken away.
  const removed = run(BASE, E.removePage('p1'));
  assert.deepEqual(said(E.takeBack(removed).edit(removed.now)), said(BASE));
  const added = run(BASE, E.addPage('p2', 'x', ids()));
  const used = E.takeBack(added);
  assert.deepEqual(said(used.edit(E.addButton('new1', { kind: 'cue', target: 'c' }, 'y')(added.now))), [...said(BASE), 'x: new1[y]']);
  assert.equal(used.lost(), true);
});

test('any run of edits, then as many Undos, gives the first pages again; as many Redos the last', () => {
  let seed = 7;
  const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const newId = ids('r');
  const any = (list) => list[random(list.length)];
  for (let round = 0; round < 200; round += 1) {
    let now = structuredClone(BASE);
    const steps = [];
    for (let i = 0; i < 12; i += 1) {
      const groups = now.flatMap((p) => p.groups);
      const buttons = groups.flatMap((g) => g.buttons);
      const [p, g, b] = [now, groups, buttons].map((list) => (list.length ? any(list).id : 'none'));
      const edit = any([
        E.addPage(p, newId(), newId), E.stepPage(p, any([-1, 1])), E.removePage(p), E.addGroup(p, newId()), E.patchGroup(g, { size: any(['S', 'N', 'L']), color: any([undefined, 'blue']) }),
        E.stepGroup(g, any([-1, 1])), E.removeGroup(g, newId), E.groupToPage(g, p, newId), E.addButton(g, { kind: 'cue', target: 'cue' }, newId()), E.stepButton(b, any([-1, 1])), E.removeButton(b), E.buttonToPage(b, p),
        E.patchButton(b, { size: any([undefined, 'L']) }), E.sameSize(g),
      ]);
      const next = edit(now);
      if (!next) continue;
      assert.ok(next.every((x) => x.groups.length > 0));
      const held = next.flatMap((x) => [x.id, ...x.groups.flatMap((y) => [y.id, ...y.buttons.map((z) => z.id)])]);
      assert.equal(new Set(held).size, held.length);
      steps.push({ was: now, now: next });
      now = next;
    }
    const last = now;
    const redos = [];
    for (const step of steps.reverse()) {
      const back = E.takeBack(step).edit(now);
      redos.push({ was: now, now: back });
      now = back;
    }
    assert.deepEqual(now, BASE);
    for (const step of redos.reverse()) now = E.takeBack(step).edit(now);
    assert.deepEqual(now, last);
  }
});

// ── A graphic's own controls (quick-rules.md) ───────────────────────────────────────────────────

test('a group of controls lands in one step, in the empty group it is aimed at or as a new one', () => {
  const points = [{ kind: 'control', target: 'bug', control: 'step:f1' }, { kind: 'control', target: 'bug', control: 'event:vote', option: 'B' }];
  const made = E.addGroupOf('p1', { name: 'Scores', points }, null, ids())(BASE);
  assert.deepEqual(said(made), ['p1: g1[a b] g2[c] new3[new1 new2]', 'p2: g3[d]']);
  assert.deepEqual(find(made, 'new2'), { id: 'new2', ...points[1] });
  const empty = E.addGroup('p1', 'e')(BASE);
  assert.deepEqual(said(E.addGroupOf('p1', { name: 'Scores', points }, 'e', ids())(empty)), ['p1: g1[a b] g2[c] e[new1 new2]', 'p2: g3[d]']);
  assert.equal(find(E.addGroupOf('p1', { name: 'Scores', points }, 'e', ids())(empty), 'e').name, 'Scores');
  // Aimed at one with buttons, it takes no place from them.
  assert.deepEqual(said(E.addGroupOf('p1', { name: 'Scores', points }, 'g1', ids())(BASE)), ['p1: g1[a b] g2[c] new3[new1 new2]', 'p2: g3[d]']);
  assert.deepEqual(said(E.putGroup('p2', { name: 'Scores', points }, ids())(BASE)), ['p1: g1[a b] g2[c]', 'p2: g3[d] new3[new1 new2]']);
  assert.deepEqual(said(E.putGroup(null, { name: 'Scores', points }, ids())([])), ['first: new3[new1 new2]'], 'a first page where there is none');
  const filled = E.fillFromRundown(CUES.slice(0, 1), undefined, null, ids(), [{ name: 'Scores', points }]).edit([])[0].groups;
  assert.deepEqual(filled.map((g) => [g.name, g.buttons.length]), [['Cues', 1], ['Scores', 2]]);
  assert.equal(E.addGroupOf('gone', { name: 'Scores', points }, null, ids())(BASE), null);
});

test('a graphic\'s controls start a Small group, and nobody\'s choice of size is changed (Q10)', () => {
  const points = [{ kind: 'control', target: 'bug', control: 'step:f1' }, { kind: 'control', target: 'bug', control: 'next' }];
  const size = (pages, id) => pages.flatMap((p) => p.groups).find((g) => g.id === id).size;
  const scores = { name: 'Scores', points };
  assert.equal(size(E.addGroupOf('p1', scores, null, ids())(BASE), 'new3'), 'S');
  assert.equal(size(E.putGroup(null, scores, ids())([]), 'new3'), 'S');
  assert.deepEqual(E.fillFromRundown(CUES.slice(0, 1), undefined, null, ids(), [scores]).edit([])[0].groups.map((g) => g.size), ['N', 'S'], 'cues stay Normal');
  const empty = E.addGroup('p1', 'e')(BASE);
  const ways = [E.addGroupOf('p1', scores, 'e', ids()), E.addButton('e', points[0], 'x')];
  for (const way of ways) {
    assert.equal(size(way(empty), 'e'), 'S');
    assert.equal(size(way(E.patchGroup('e', { size: 'L' })(empty)), 'e'), 'L', 'Large was chosen');
    const now = way(empty);
    assert.deepEqual(E.takeBack({ was: empty, now }).edit(now), empty, 'Undo takes back the size too');
  }
  assert.equal(size(E.addButton('e', { kind: 'cue', target: 'cue-a' }, 'x')(empty), 'e'), 'N');
  assert.equal(size(E.addButton('g1', points[0], 'x')(BASE), 'g1'), 'N', 'a group with buttons keeps its size');
});

test('pointing a button at something else keeps its place, size and colour, and leaves nothing of what it was', () => {
  const plus3 = E.patchButton('a', { size: 'L', color: 'teal' })(E.pointButton('a', { kind: 'control', target: 'bug', control: 'step:f1', by: 3 })(BASE));
  assert.deepEqual(find(plus3, 'a'), { id: 'a', kind: 'control', target: 'bug', control: 'step:f1', by: 3, size: 'L', color: 'teal' });
  assert.deepEqual(find(E.pointButton('a', { kind: 'cue', target: 'cue-9' })(plus3), 'a'), { id: 'a', kind: 'cue', target: 'cue-9', size: 'L', color: 'teal' });
});

test('case 10: two people change one button at once: one whole choice stands, and the other hears of it', () => {
  const at = (point) => E.pointButton('a', { kind: 'control', target: 'bug', ...point })(BASE);
  const base = at({ control: 'step:f1' });
  const point = (list) => { const { kind, target, control, option, by } = find(list, 'a'); return { kind, target, control, option, by }; };
  for (const [ours, theirs] of [
    [at({ control: 'step:f1', by: 3 }), at({ control: 'step:f3' })],
    [at({ control: 'event:vote', option: 'A' }), at({ control: 'event:vote', option: 'B' })],
    [E.pointButton('a', { kind: 'cue', target: 'cue-9' })(base), at({ control: 'step:f1', by: 2 })],
  ]) {
    const merged = mergeDashboardPages(base, ours, theirs);
    assert.deepEqual([point(merged.pages), merged.lost], [point(theirs), true]);
    assert.deepEqual([point(mergeDashboardPages(base, ours, base).pages), point(mergeDashboardPages(base, base, theirs).pages)], [point(ours), point(theirs)]);
    // Colouring it is no change of what it is for.
    assert.deepEqual(point(mergeDashboardPages(base, E.patchButton('a', { color: 'blue' })(base), theirs).pages), point(theirs));
  }
});

test('two people change one list at once: one whole list stands, with its own table, side and cues', () => {
  const list = (over) => E.pointButton('a', { kind: 'list', target: 't1', cues: ['c1', 'c2'], ...over })(BASE);
  const base = list({});
  const [ours, theirs] = [list({ cues: ['c1'] }), list({ target: 't2', option: 'B' })];
  const { pages: merged, lost } = mergeDashboardPages(base, ours, theirs);
  const { kind, target, option, cues } = find(merged, 'a');
  assert.deepEqual([kind, target, option, cues, lost], ['list', 't2', 'B', ['c1', 'c2'], true]);
  assert.deepEqual(find(E.pointButton('a', { kind: 'cue', target: 'cue-9' })(base), 'a').cues, undefined);
});

test('preview-rules.md P1: a new page does with a press what the page beside it does, and two people change that and a button at once', () => {
  const first = BASE.map((p) => (p.id === 'p1' ? { ...p, press: 'preview' } : p));
  assert.equal(E.addPage('p1', 'new', ids())(first)[1].press, 'preview');
  assert.ok(!('press' in E.addPage('p2', 'new', ids())(first)[2]));
  assert.deepEqual([previewsFirst(first[0]), previewsFirst(first[1]), previewsFirst({ press: 'later' })], [true, false, true]);
  for (const [ours, theirs] of [[first, E.patchButton('a', { color: 'blue' })(BASE)], [E.patchButton('a', { color: 'blue' })(BASE), first]]) {
    const { pages, lost } = mergeDashboardPages(BASE, ours, theirs);
    assert.deepEqual([pages[0].press, find(pages, 'a').color, lost], ['preview', 'blue', false]);
  }
  assert.ok(!('press' in mergeDashboardPages(first, BASE, first).pages[0]), 'and back');
});

test('preview-rules.md P6: the page\'s choice changes the buttons that follow it, adds nothing, and one Undo takes it back', () => {
  const own = E.patchButton('a', { press: 'air' })(BASE);
  const on = E.setPress('p1', true)(own);
  assert.equal(on[0].press, 'preview');
  assert.deepEqual(on[0].groups, own[0].groups);
  assert.deepEqual(['a', 'b'].map((id) => toPreview(on[0], find(on, id))), [false, true]);
  assert.equal(E.setPress('p1', true)(on), null, 'on already');
  assert.deepEqual(E.setPress('p1', false)(on), own);
  const { edit, lost } = E.takeBack({ was: own, now: on });
  assert.deepEqual(edit(on), own);
  assert.equal(lost(), false);
  assert.ok(!('press' in find(E.patchButton('a', { press: undefined })(own), 'a')), 'as the page again');
});

test('preview-rules.md P1, case 18: what each pair of the page\'s and the button\'s choice does', () => {
  const does = (page, press, kind = 'cue') => toPreview({ press: page }, { kind, press });
  assert.deepEqual([undefined, 'air', 'preview', 'later'].map((own) => [does(undefined, own), does('preview', own)]), [[false, true], [false, false], [true, true], [true, true]]);
  assert.ok(does(undefined, 'preview', 'folder'));
  // A score, a clock, a list and a verb act at once, whatever is written on them.
  for (const kind of ['control', 'list', 'verb', 'newer']) assert.ok(!does('preview', 'preview', kind));
});

test('preview-rules.md case 24: a choice made for one cue never lands on another that somebody pointed the button at', () => {
  const set = (press) => (pages) => pages.map((p) => ({ ...p, groups: p.groups.map((g) => ({ ...g, buttons: g.buttons.map((b) => (b.id === 'a' ? { ...b, press } : b)) })) }));
  const [chose, pointed] = [set('air')(BASE), E.pointButton('a', { kind: 'cue', target: 'cue-z' })(BASE)];
  for (const [ours, theirs] of [[chose, pointed], [pointed, chose]]) {
    const { pages, lost } = mergeDashboardPages(BASE, ours, theirs);
    const { target, press } = find(pages, 'a');
    assert.ok(target === 'cue-z' ? press === undefined : press === 'air', `${target} ${press}`);
    assert.ok(lost);
  }
  assert.equal(find(E.pointButton('a', { kind: 'cue', target: 'cue-z' })(chose), 'a').press, 'air', 'one person: it stays');
  const both = mergeDashboardPages(BASE, chose, E.patchButton('a', { color: 'blue' })(BASE));
  assert.deepEqual([find(both.pages, 'a').press, find(both.pages, 'a').color, both.lost], ['air', 'blue', false]);
});
