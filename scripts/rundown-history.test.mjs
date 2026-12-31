// guards: src/model/rundownHistory.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { rundownSlice, replaceRundown, sameRundown, sliceKey, RundownHistory, liveRundownRefusal, typedCueUnchanged, cueTextKey } from '../src/model/rundownHistory.ts';
const show = { id: 'p', version: 2, name: 'Keep this name', data: { score: 7 }, graphics: [{ id: 'g', name: 'Graphic', template: {} }], cues: [{ id: 'c', sourceId: 'g', label: 'First', values: { name: 'Ada' }, folderId: 'f' }], folders: [{ id: 'f', name: 'Guests', mode: 'manual', collapsed: true }] };
test('inverse preserves metadata/collapse and restores exact source, cue, folder and value ids', () => {
  const before = rundownSlice(show), deleted = { ...show, cues: [], graphics: [], folders: [] };
  const restored = replaceRundown({ ...deleted, name: 'Renamed', data: { score: 9 } }, rundownSlice(deleted), before).show;
  assert.equal(restored.name, 'Renamed'); assert.deepEqual(restored.data, { score: 9 });
  assert.deepEqual(rundownSlice(restored), before); assert.equal(restored.folders[0].collapsed, undefined);
  const next = { ...show, name: 'Changed', folders: [{ ...show.folders[0], collapsed: false }] };
  assert.equal(sameRundown(rundownSlice(next), before), true);
  assert.equal(replaceRundown(next, before, before).show.folders[0].collapsed, false);
});
test('semantic change refuses inverse; orphan, duplicate and split folders are rejected', () => {
  const before = rundownSlice(show);
  assert.ok(replaceRundown({ ...show, cues: [] }, before, before).refused);
  for (const bad of [
    { ...before, graphics: [] },
    { ...before, cues: [before.cues[0], before.cues[0]] },
    { ...before, cues: [{ ...before.cues[0], folderId: 'gone' }] },
    { ...before, cues: [before.cues[0], { ...before.cues[0], id: 'middle', folderId: 'other' }, { ...before.cues[0], id: 'last' }], folders: [...before.folders, { id: 'other', name: 'Other', mode: 'manual' }] },
  ]) assert.ok(replaceRundown(show, before, bad).refused);
  // A folder no cue names is refused, unless it was made empty and waits for its first (#3382).
  assert.ok(replaceRundown(show, before, { ...before, folders: [...before.folders, { id: 'x', name: 'X', mode: 'manual' }] }).refused);
  assert.equal(replaceRundown(show, before, { ...before, folders: [...before.folders, { id: 'x', name: 'X', mode: 'manual', empty: true }] }).refused, null);
});
test('50 steps retain adjacent shared slices; exact redo and new edit clears redo', () => {
  const h = new RundownHistory(); let before = rundownSlice(show);
  for (let i = 0; i < 51; i++) { const after = structuredClone(before); after.cues[0].label = String(i); h.record(before, after, 'Edit cue'); before = after; }
  assert.equal(h.undo.length, 50); assert.equal(h.undo[0].after, h.undo[1].before);
  const entry = h.peek('undo'); h.accepted('undo', entry); assert.equal(h.redo[0], entry);
  assert.equal(h.record(entry.before, entry.before, 'No-op'), 'unchanged'); assert.equal(h.redo.length, 1);
  h.accepted('redo', entry); assert.equal(h.peek('undo'), entry);
  h.accepted('undo', entry); h.record(entry.before, entry.after, 'New edit'); assert.equal(h.redo.length, 0);
});
test('asset-heavy operation evicts history without rejecting the saved edit', () => {
  const h = new RundownHistory(50, 2000), before = rundownSlice(show), after = structuredClone(before);
  after.graphics[0].template = { image: 'a'.repeat(3000) };
  assert.equal(h.record(before, after, 'Delete'), 'too-large'); assert.equal(h.bytes(), 0);
});

test('live cue/source removal or replacement and running folder changes are refused, prepared values stay editable', () => {
  const before = rundownSlice(show), live = { cues: new Set(['c']), sources: new Set(['g']), folders: new Set(['f']), unidentifiedServer: false };
  const values = structuredClone(before); values.cues[0].values.name = 'Grace';
  assert.equal(liveRundownRefusal(before, values, live), null);
  for (const bad of [
    { ...before, cues: [] }, { ...before, graphics: [] },
    { ...before, graphics: [{ ...before.graphics[0], template: { changed: true } }] },
    { ...before, folders: [{ ...before.folders[0], mode: 'together' }] },
    { ...before, cues: [{ ...before.cues[0], folderId: undefined }] },
  ]) assert.ok(liveRundownRefusal(before, bad, live));
  assert.equal(liveRundownRefusal({ ...before, cues: [], graphics: [], folders: [] }, before, { cues: new Set(), sources: new Set(), folders: new Set(), unidentifiedServer: false }), null);
});

test('unidentified server output refuses source changes without blocking unrelated graphic preparation', () => {
  const before = rundownSlice(show), after = { ...before, playoutItems: [{ id: 'item', name: 'Clip' }] };
  const live = { cues: new Set(), sources: new Set(), folders: new Set(), unidentifiedServer: true };
  assert.ok(liveRundownRefusal(before, after, live));
  assert.equal(liveRundownRefusal(before, before, live), null);
});

test('the typed cue is as it was unless its own text changed or it went (#2572, D1, D3)', () => {
  const two = { ...show, cues: [...show.cues, { id: 'd', sourceId: 'g', label: 'Second', values: { name: 'Bo' } }] };
  const expected = rundownSlice(two);
  const change = (cue) => rundownSlice({ ...two, cues: two.cues.map((c) => (c.id === 'c' ? cue(c) : c)) });
  const elsewhere = [
    ['another cue renamed', rundownSlice({ ...two, cues: two.cues.map((c) => (c.id === 'd' ? { ...c, label: 'Teammate' } : c)) })],
    ['a move', rundownSlice({ ...two, cues: [...two.cues].reverse() })],
    ['a folder change', change((c) => ({ ...c, folderId: undefined }))],
    ['a graphic renamed', rundownSlice({ ...two, graphics: [{ ...two.graphics[0], name: 'Renamed graphic' }] })],
    ['a note cleared that was never there', change((c) => ({ ...c, note: '' }))],
  ];
  for (const [what, now] of elsewhere) assert.equal(typedCueUnchanged('c', now, expected), true, what);
  const itself = [
    ['its label', change((c) => ({ ...c, label: 'Changed' }))],
    ['its note', change((c) => ({ ...c, note: 'A note' }))],
    ['a value nobody typed into', change((c) => ({ ...c, values: { ...c.values, extra: 'x' } }))],
    ['its typed value', change((c) => ({ ...c, values: { name: 'Eve' } }))],
    ['its removal', rundownSlice({ ...two, cues: two.cues.filter((c) => c.id !== 'c') })],
  ];
  for (const [what, now] of itself) assert.equal(typedCueUnchanged('c', now, expected), false, what);
  assert.equal(typedCueUnchanged('missing', expected, expected), false, 'a cue the history never held');
  // The key itself, which the hook compares: null once the cue is gone, equal across a move.
  assert.equal(cueTextKey(rundownSlice({ ...two, cues: two.cues.filter((c) => c.id !== 'c') }), 'c'), null);
  assert.equal(cueTextKey(rundownSlice({ ...two, cues: [...two.cues].reverse() }), 'c'), cueTextKey(expected, 'c'));
  assert.notEqual(cueTextKey(change((c) => ({ ...c, note: 'A note' })), 'c'), cueTextKey(expected, 'c'));
});

test('sameRundown gives the verdict the ordered key comparison gave, on every field and every shape (#3189)', () => {
  const base = {
    cues: [
      { id: 'a', sourceId: 'g', label: 'A', note: 'n', values: { name: 'one', score: '2' }, folderId: 'f', steps: [1, 2] },
      { id: 'b', sourceId: 'i', label: 'B', values: {}, hidden: false, count: 0 },
    ],
    folders: [{ id: 'f', name: 'Guests', mode: 'manual' }],
    graphics: [{ id: 'g', name: 'G', template: { html: '<p>', fields: [{ field: 'name', ftype: 'textfield', value: '' }] }, assets: [{ name: 'p.png', data: 'data:image/png;base64,AAAA' }], adjust: { x: 0.5, y: null } }],
    playoutItems: [{ id: 'i', kind: 'clip', path: 'AMB', loop: true }],
  };
  const verdicts = [];
  const check = (label, change, from = base) => {
    const other = structuredClone(from);
    change(other);
    const was = sliceKey(from) === sliceKey(other);
    assert.equal(sameRundown(from, other), was, label);
    assert.equal(sameRundown(other, from), was, `${label}, reversed`);
    verdicts.push(was);
  };
  // Every leaf the key writes, changed and removed: a field the comparison skipped turns this red.
  const leaves = (value, path = []) => value && typeof value === 'object'
    ? Object.entries(value).flatMap(([k, v]) => leaves(v, [...path, Array.isArray(value) ? Number(k) : k]))
    : [path];
  const at = (root, path) => path.slice(0, -1).reduce((v, k) => v[k], root);
  for (const path of leaves(base)) {
    check(`${path.join('.')} changed`, s => { const o = at(s, path), k = path.at(-1); o[k] = typeof o[k] === 'string' ? `${o[k]}x` : typeof o[k] === 'number' ? o[k] + 1 : typeof o[k] === 'boolean' ? !o[k] : 'set'; });
    check(`${path.join('.')} to another type`, s => { const o = at(s, path), k = path.at(-1); o[k] = typeof o[k] === 'string' ? 1 : String(o[k]); });
    check(`${path.join('.')} removed`, s => { const o = at(s, path), k = path.at(-1); Array.isArray(o) ? o.splice(k, 1) : delete o[k]; });
  }
  // Shapes the key writes alike or apart.
  check('keys in another order', s => { s.cues[0] = Object.fromEntries(Object.entries(s.cues[0]).reverse()); });
  check('an undefined member added', s => { s.cues[0].extra = undefined; });
  check('a function member added', s => { s.cues[0].extra = () => 1; });
  check('a member undefined instead of missing on both sides', s => { s.cues[1].note = undefined; });
  check('a member null instead of missing', s => { s.cues[1].note = null; });
  check('undefined instead of null in a member', s => { s.graphics[0].adjust.y = undefined; });
  check('NaN instead of null', s => { s.graphics[0].adjust.y = NaN; });
  check('Infinity instead of null', s => { s.graphics[0].adjust.y = Infinity; });
  check('-0 instead of 0', s => { s.cues[1].count = -0; });
  check('undefined instead of a number in an array', s => { s.cues[0].steps[0] = undefined; });
  check('undefined and null in an array', s => { s.cues[0].steps = [undefined, 2]; }, { ...base, cues: [{ ...base.cues[0], steps: [null, 2] }, base.cues[1]] });
  check('a hole and null in an array', s => { s.cues[0].steps = [null, 2]; }, { ...base, cues: [{ ...base.cues[0], steps: Object.assign([], { 1: 2 }) }, base.cues[1]] });
  check('an array instead of an object', s => { s.cues[1].values = []; });
  check('an object with index keys instead of an array', s => { s.cues[0].steps = { 0: 1, 1: 2 }; });
  check('a key added', s => { s.cues[1].values.name = 'two'; });
  check('two cues swapped', s => { s.cues.reverse(); });
  check('an empty object instead of a date', s => { s.cues[1].values = new Date(0); });
  check('nothing changed', () => {});
  assert.ok(verdicts.includes(true) && verdicts.includes(false), 'the cases hold both verdicts');
});

for (const [words, key] of [['goes only when pressed', 'onlyPressed'], ['asks first', 'askFirst']]) test(`Undo and Redo carry the mark that a cue ${words}`, () => {
  const marked = { ...show, cues: [{ ...show.cues[0], [key]: true }] };
  const plain = rundownSlice(show), set = rundownSlice(marked);
  assert.equal(sameRundown(plain, set), false, 'it is an edit');
  assert.equal(replaceRundown(marked, set, plain).show.cues[0][key], undefined);
  assert.equal(replaceRundown(show, plain, set).show.cues[0][key], true);
});
