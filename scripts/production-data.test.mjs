// guards: src/model/productionData.ts
//
// Unit tests for the production-data contract (src/model/productionData.ts).
//
// These run in the BUILD GATE rather than in Playwright because there is no browser in the
// question: paths in, values out. The module imports nothing, which is what makes one
// `transpileModule` call enough (the csv.test.mjs pattern).
//
// MERGE_PATCH_CONFORMANCE below is the important half. The hosted ingress planned in
// docs/PRODUCTION_DATA_PLAN.md §4 performs the same merge in plpgsql, for write atomicity, and
// two implementations of one semantic is exactly how a system develops two opinions quietly.
// The table is therefore written as DATA, not as prose: when the SQL twin lands, its own
// migration test walks this same list and must agree case for case.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
// The rules live in ONE place, because they are implemented twice - here against the real
// TypeScript module, and in 0048's self-check against the real plpgsql body.
import { MERGE_PATCH_CONFORMANCE } from './merge-patch-conformance.mjs';
import * as rules from './rules.mjs';

const source = readFileSync(fileURLToPath(new URL('../src/model/productionData.ts', import.meta.url)), 'utf8');

// The module stays self-contained: no imports (type-only ones included), no DOM, no storage.
// Checked here, before the transpile, because a real import would otherwise fail the data: URL
// load below with a resolution error that names neither the file nor the reason.
const SELF_CONTAINED = rules.text('model/imports-nothing-touches-dom-storage-deliberate');
assert.doesNotMatch(source, /^\s*import\b|\bimport\s*\(|^\s*export\b[^;\n]*\bfrom\s+['"]|^\s*\}\s*from\s+['"]/m, SELF_CONTAINED);
assert.doesNotMatch(source, /\b(document|window|localStorage|sessionStorage|indexedDB|navigator)\b/, SELF_CONTAINED);

const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
const {
  addressedPatch,
  applyPatch,
  deletePath,
  diffResolved,
  flattenLeaves,
  formatValue,
  getPath,
  chosenPath,
  mappingEntries,
  mergePatch,
  parseLiteral,
  parsePath,
  patchForPath,
  proposeMapping,
  sourcePaths,
  reparseLeaf,
  replacementPatch,
  resolveBindings,
  retypeLeaf,
  setPath,
  splitBoundWrites,
  suggestPath,
  withBindings,
  withTreeWrites,
} = mod;

test('merge-patch conformance table (TypeScript side)', () => {
  for (const c of MERGE_PATCH_CONFORMANCE) {
    const frozen = JSON.parse(JSON.stringify(c.base));
    assert.deepEqual(applyPatch(c.base, c.patch), c.expect, c.name);
    // Immutability is part of the contract: React state and the undo story both assume the
    // input tree was not edited underneath them.
    assert.deepEqual(c.base, frozen, `${c.name} - the base must not be mutated`);
  }
});

test('mergePatch at a non-object root replaces, per the RFC', () => {
  assert.equal(mergePatch({ a: 1 }, 'scalar'), 'scalar');
  assert.deepEqual(mergePatch(undefined, { a: 1 }), { a: 1 });
  assert.deepEqual(mergePatch('was a string', { a: 1 }), { a: 1 });
});

test('paths parse, or refuse', () => {
  assert.deepEqual(parsePath('match.home.score'), ['match', 'home', 'score']);
  assert.deepEqual(parsePath('drivers.0.gap'), ['drivers', '0', 'gap']);
  assert.equal(parsePath(''), null);
  assert.equal(parsePath('  '), null);
  assert.equal(parsePath('a..b'), null);
  assert.equal(parsePath('a.'), null);
});

test('getPath walks objects and array indices, and gives up honestly', () => {
  const data = { match: { home: { score: 3 } }, drivers: [{ name: 'A' }, { name: 'B' }] };
  assert.equal(getPath(data, 'match.home.score'), 3);
  assert.equal(getPath(data, 'drivers.1.name'), 'B');
  assert.equal(getPath(data, 'match.away.score'), undefined);
  assert.equal(getPath(data, 'match.home.score.deeper'), undefined);
  assert.equal(getPath(data, 'drivers.9.name'), undefined);
  assert.equal(getPath(data, ''), undefined);
});

test('setPath builds missing branches and edits array elements in place', () => {
  assert.deepEqual(setPath({}, 'match.home.score', 4), { match: { home: { score: 4 } } });
  const withList = { drivers: [{ gap: 'LEADER' }, { gap: '+1.2' }] };
  assert.deepEqual(setPath(withList, 'drivers.1.gap', '+0.9'), {
    drivers: [{ gap: 'LEADER' }, { gap: '+0.9' }],
  });
  // The array survives as an array - the whole reason setPath exists beside mergePatch.
  assert.ok(Array.isArray(setPath(withList, 'drivers.0.gap', 'X').drivers));
  const base = { a: { b: 1 } };
  setPath(base, 'a.c', 2);
  assert.deepEqual(base, { a: { b: 1 } }, 'setPath must not mutate its input');
});

test('deletePath removes a key, splices an array element, and ignores misses', () => {
  assert.deepEqual(deletePath({ a: { b: 1, c: 2 } }, 'a.b'), { a: { c: 2 } });
  assert.deepEqual(deletePath({ rows: [1, 2, 3] }, 'rows.1'), { rows: [1, 3] });
  assert.deepEqual(deletePath({ a: 1 }, 'nope.deep'), { a: 1 });
});

test('patchForPath refuses array indices, which merge-patch cannot express', () => {
  assert.deepEqual(patchForPath('match.home.score', 4), { match: { home: { score: 4 } } });
  assert.equal(patchForPath('drivers.0.gap', 'x'), null);
});

test('formatValue writes strings, or writes nothing at all', () => {
  assert.equal(formatValue('Finland'), 'Finland');
  assert.equal(formatValue(3), '3');
  assert.equal(formatValue(17.4), '17.4');
  assert.equal(formatValue(0), '0');
  assert.equal(formatValue(true), 'true');
  assert.equal(formatValue(false), 'false');
  assert.equal(formatValue(['Yes', 'No']), 'Yes\nNo');
  assert.equal(formatValue([1, 2]), '1\n2');
  // The three "write nothing" cases - a live field keeps its last good value.
  assert.equal(formatValue(undefined), null);
  assert.equal(formatValue(null), null);
  assert.equal(formatValue({ a: 1 }), null);
  assert.equal(formatValue([{ a: 1 }]), null);
  assert.equal(formatValue(NaN), null);
});

test('flattenLeaves finds every bindable leaf, including through arrays of objects', () => {
  const data = {
    match: { home: { name: 'Finland', score: 3 } },
    poll: { open: true, options: [{ label: 'Yes', votes: 72 }] },
    headlines: ['one', 'two'],
  };
  const paths = flattenLeaves(data).map((l) => l.path);
  assert.deepEqual(paths, [
    'match.home.name',
    'match.home.score',
    'poll.open',
    'poll.options.0.label',
    'poll.options.0.votes',
    'headlines',
  ]);
  // A scalar array is ONE leaf (a `lines` field takes it whole), not one leaf per element.
  assert.equal(flattenLeaves(data).find((l) => l.path === 'headlines').text, 'one\ntwo');
});

test('resolveBindings skips what it cannot write, and never invents a blank', () => {
  const data = { match: { home: { score: 3 } }, obj: { deep: { a: 1 } } };
  const bindings = {
    Scorebug: { f1: 'match.home.score', f2: 'match.away.score', f3: 'obj.deep' },
    Ticker: { f0: 'nothing.here' },
  };
  assert.deepEqual(resolveBindings(data, bindings), { Scorebug: { f1: '3' } });
  assert.deepEqual(resolveBindings(data, undefined), {});
});

test('diffResolved sends only what changed, and never a disappearance', () => {
  const before = { A: { f1: '1', f2: 'x' }, B: { f0: 'same' } };
  const after = { A: { f1: '2', f2: 'x' }, B: { f0: 'same' } };
  assert.deepEqual(diffResolved(before, after), { A: { f1: '2' } });
  // A path that vanished is absent from `after`, so nothing is sent - the field keeps its last
  // value rather than going blank on air.
  assert.deepEqual(diffResolved(before, { A: { f2: 'x' }, B: { f0: 'same' } }), {});
  // A cold start reconciles everything once.
  assert.deepEqual(diffResolved({}, after), after);
});

test('suggestPath binds an unambiguous name and refuses a contested one', () => {
  const leaves = flattenLeaves({
    match: { home: { scoreA: 1 }, clock: '12:31' },
    other: { name: 'x' },
    team: { name: 'y' },
  });
  assert.equal(suggestPath('Score A', leaves), 'match.home.scoreA');
  assert.equal(suggestPath('match.clock', leaves), 'match.clock');
  // Two leaves end in `name`: bind nothing rather than guess (the API's `ambiguous` doctrine).
  assert.equal(suggestPath('Name', leaves), null);
  assert.equal(suggestPath('nothing like this', leaves), null);
  assert.equal(suggestPath('', leaves), null);
});

test('parseLiteral reads the value box the way an operator means it', () => {
  assert.equal(parseLiteral('4'), 4);
  assert.equal(parseLiteral('17.4'), 17.4);
  assert.equal(parseLiteral('-2'), -2);
  assert.equal(parseLiteral('true'), true);
  assert.equal(parseLiteral('false'), false);
  assert.equal(parseLiteral('null'), null);
  assert.deepEqual(parseLiteral('[1,2]'), [1, 2]);
  assert.deepEqual(parseLiteral('{"a":1}'), { a: 1 });
  assert.equal(parseLiteral('Finland'), 'Finland');
  // Quoting is how an operator says "the TEXT four".
  assert.equal(parseLiteral('"4"'), '4');
  // Malformed JSON stays the text that was typed rather than throwing into an edit.
  assert.equal(parseLiteral('{not json'), '{not json');
  assert.equal(parseLiteral(''), '');
});

test('reparseLeaf keeps a list a list when its box is edited', () => {
  // The row editor renders a scalar array as newline-joined text. Reading it back with
  // parseLiteral alone would turn ["a","b"] into the single string "a\nb" - the graphic would
  // look identical and the TYPE would have changed under every future consumer.
  assert.deepEqual(reparseLeaf(['a', 'b'], 'a\nb\nc'), ['a', 'b', 'c']);
  assert.deepEqual(reparseLeaf([1, 2], '3\n4'), [3, 4]);
  assert.deepEqual(reparseLeaf(['a'], ''), []);
  // Anything that was NOT a list reads as an ordinary literal.
  assert.equal(reparseLeaf('text', '42'), 42);
  // A figure held as text stays text, so its zeros stay (#5378). The box saves while it is typed in.
  const typed = (from, ...texts) => texts.reduce((leaf, text) => reparseLeaf(leaf, text), from);
  assert.equal(typed('19.30', '2', '22', '22.3', '22.30'), '22.30');
  assert.equal(typed('13.50', '13', '14', '14.50'), '14.50');
  assert.deepEqual(typed(['9.50', '10'], '9.40\n10', '9.40\n10.50'), ['9.40', '10.50']);
  assert.equal(typed('', '12.50'), '12.50');
  // A number stays a number, which is all a typed graphic's number takes.
  assert.equal(typed(12.5, '2.0', '2.05', '12.50'), 12.5);
  assert.equal(reparseLeaf(3, '4'), 4);
  assert.equal(reparseLeaf(undefined, 'Finland'), 'Finland');
});

test('replacementPatch turns before into after EXACTLY, removals included', () => {
  // The round trip is the property that matters: applying the patch must reproduce `after`,
  // because the hosted path can only accept patches and a surface that replaces a whole tree
  // (Reset, Clear, Raw JSON) has to say the removals out loud.
  const cases = [
    [{ a: 1, b: 2 }, { a: 1 }],
    [{ a: { b: 1, c: 2 } }, { a: { b: 1 } }],
    [{ a: 1 }, {}],
    [{}, { a: { b: 1 } }],
    [{ match: { home: { score: 1 } }, weather: { t: 4 } }, { match: { home: { score: 2 } } }],
    [{ rows: [1, 2] }, { rows: [3] }],
    [{ a: { b: 1 } }, { a: 'scalar' }],
  ];
  for (const [before, after] of cases) {
    const patch = replacementPatch(before, after);
    assert.deepEqual(applyPatch(before, patch), after, `${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
  }
});

/** The heart of what the server does with an addressed edit: the merge patch, then each write set
 *  on the STORED tree, skipped where the stored list no longer holds the element. The rest of its
 *  rules (index 1000, malformed writes) are migration 0149's self-check. */
function applyAddressed(stored, { patch, writes }) {
  let tree = applyPatch(stored, patch);
  for (const w of writes) {
    const at = w.path.split('.');
    const parent = getPath(tree, at.slice(0, -1).join('.')) ?? (at.length === 1 ? tree : undefined);
    const last = at[at.length - 1];
    if (Array.isArray(parent) ? Number(last) < parent.length : parent && typeof parent === 'object') tree = setPath(tree, w.path, w.value);
  }
  return tree;
}

test('#885: a stale page editing drivers.0.gap no longer writes back the feed\'s drivers.2.gap', () => {
  const stale = { drivers: [{ name: 'Ada', gap: '+0.1' }, { name: 'Ben', gap: '+0.5' }, { name: 'Cy', gap: '+1.0' }] };
  // The feed moved drivers.2.gap after this page last read the tree.
  const stored = setPath(stale, 'drivers.2.gap', '+1.5');
  const edited = setPath(stale, 'drivers.0.gap', '+0.2');
  // The whole-list patch the page sent before #885 puts +1.0 back on air.
  assert.equal(getPath(applyPatch(stored, replacementPatch(stale, edited)), 'drivers.2.gap'), '+1.0');
  const addressed = addressedPatch(stale, edited);
  assert.deepEqual(addressed, { patch: {}, writes: [{ path: 'drivers.0.gap', value: '+0.2' }] });
  const after = applyAddressed(stored, addressed);
  assert.equal(getPath(after, 'drivers.0.gap'), '+0.2');
  assert.equal(getPath(after, 'drivers.2.gap'), '+1.5');
});

test('addressedPatch: an edit with no list leaf in it is replacementPatch, unchanged', () => {
  for (const [before, after] of [
    [{ match: { home: { score: 1 } }, t: 'a' }, { match: { home: { score: 2 } } }],
    [{ a: 1 }, { a: 1, b: { c: 2 } }],
    [{ rows: [1, 2] }, { rows: [3] }],
    [{ called: ['K7', 'B2'] }, { called: ['K7', 'B3'] }],
  ]) {
    assert.deepEqual(addressedPatch(before, after), { patch: replacementPatch(before, after), writes: [] }, JSON.stringify(after));
  }
});

test('addressedPatch: a list that changes length, a list of plain values and a reshaped element go whole', () => {
  // A row added is a structural edit: the list goes whole, as before.
  assert.deepEqual(addressedPatch({ d: [{ g: 1 }] }, { d: [{ g: 1 }, { g: 2 }] }), { patch: { d: [{ g: 1 }, { g: 2 }] }, writes: [] });
  // A list of plain values inside a row is one field value.
  assert.deepEqual(addressedPatch({ d: [{ tags: ['a', 'b'] }] }, { d: [{ tags: ['a', 'c'] }] }).writes, [{ path: 'd.0.tags', value: ['a', 'c'] }]);
  // A key removed from a row writes that row whole; the list is never sent.
  assert.deepEqual(addressedPatch({ d: [{ g: 1, x: 2 }, { g: 3 }] }, { d: [{ g: 1 }, { g: 3 }] }), { patch: {}, writes: [{ path: 'd.0', value: { g: 1 } }] });
  // A row turned into something else is written whole too.
  assert.deepEqual(addressedPatch({ d: [{ g: 1 }, 'x'] }, { d: [{ g: 1 }, { g: 2 }] }).writes, [{ path: 'd.1', value: { g: 2 } }]);
  // A key that a path cannot spell (a dot in it) writes its row whole; an edit too sweeping to
  // address goes whole, as before.
  assert.deepEqual(addressedPatch({ d: [{ 'a.b': 1 }] }, { d: [{ 'a.b': 2 }] }), { patch: {}, writes: [{ path: 'd.0', value: { 'a.b': 2 } }] });
  // A list under a key a path cannot spell goes whole: its leaves have no path to be sent at.
  for (const key of ['team.home', '']) {
    const was = { [key]: { players: [{ g: 1 }] } };
    const now = { [key]: { players: [{ g: 2 }] } };
    assert.deepEqual(addressedPatch(was, now), { patch: replacementPatch(was, now), writes: [] }, JSON.stringify(key));
  }
  // A row past index 1000 is past the place the server sets, so that edit goes whole too.
  const long = Array.from({ length: 1002 }, (_, i) => ({ g: i }));
  const longer = long.map((r, i) => (i === 1001 ? { g: -1 } : r));
  assert.deepEqual(addressedPatch({ long }, { long: longer }), { patch: { long: longer }, writes: [] });
  assert.deepEqual(addressedPatch({ long }, { long: long.map((r, i) => (i === 1000 ? { g: -1 } : r)) }).writes, [{ path: 'long.1000.g', value: -1 }]);
  const rows = Array.from({ length: 120 }, (_, i) => ({ g: i }));
  assert.deepEqual(addressedPatch({ rows }, { rows: rows.map((r) => ({ g: r.g + 1 })) }).writes, []);
});

test('addressedPatch turns before into after EXACTLY, the merge patch then each write', () => {
  const cases = [
    [{ d: [{ g: 1, n: 'A' }, { g: 2 }], t: 1 }, { d: [{ g: 9, n: 'A', new: true }, { g: 2 }], u: 2 }],
    [{ d: [[1, { a: 1 }], [2]] }, { d: [[1, { a: 2 }], [3]] }],
    [{ m: { d: [{ g: null }] }, x: 1 }, { m: { d: [{ g: 0 }] } }],
    [{ d: [{ g: 1 }] }, { d: 'gone' }],
    [{ d: [{ g: 1 }, { g: 2 }] }, { d: [{ g: 1 }, null] }],
  ];
  for (const [before, after] of cases) {
    const { patch, writes } = addressedPatch(before, after);
    let tree = applyPatch(before, patch);
    for (const w of writes) tree = setPath(tree, w.path, w.value);
    assert.deepEqual(tree, after, `${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
  }
});

test('replacementPatch names only what changed', () => {
  // A patch carrying untouched branches would be bigger than the edit and, on the wire, would
  // re-send values a feed may have moved in the meantime.
  assert.deepEqual(replacementPatch({ a: { b: 1 }, c: 2 }, { a: { b: 1 }, c: 3 }), { c: 3 });
  assert.deepEqual(replacementPatch({ a: { b: 1 } }, { a: { b: 1 } }), {});
  assert.deepEqual(replacementPatch({ a: { b: 1, c: 2 } }, { a: { b: 9, c: 2 } }), { a: { b: 9 } });
});

test('a clock string is never mistaken for a number', () => {
  // 12:31 must survive as text; a value box that "helpfully" parsed it would air 12.
  assert.equal(parseLiteral('12:31'), '12:31');
  assert.equal(parseLiteral('+1.231'), '+1.231');
});

// ── The press boundary: a control surface writing BACK into the tree (§2.9's Phase 3) ────

test('retypeLeaf keeps the type the leaf already had', () => {
  // The press hands over a STRING because that is what a field holds. What lands in the tree has
  // to be what a feed would have written, or the shape of `control_shows.data` depends on who
  // moved the value last.
  assert.equal(retypeLeaf(4, '5', 'adjust'), 5);
  assert.equal(retypeLeaf('4', '5', 'adjust'), '5');
  assert.equal(retypeLeaf(true, 'false', 'set'), false);
  assert.deepEqual(retypeLeaf(['a', 'b'], 'a\nb\nc', 'list'), ['a', 'b', 'c']);
  assert.deepEqual(retypeLeaf([1, 2], '1\n2\n3', 'list'), [1, 2, 3]);
  assert.deepEqual(retypeLeaf(['a'], '', 'list'), []);
});

test('an EMPTY list is still a list, which is the state a list starts a show in', () => {
  // `isLeafValue([])` is false on purpose - an empty array writes nothing into a field, which is
  // what stops a board going blank - and reading that "no" as "not an array" turned the FIRST
  // press on a bingo board's `called` from [] into the string "K7". Every press after that
  // appended to a string, and only a tree that never started empty stayed an array.
  assert.deepEqual(retypeLeaf([], 'K7', 'list'), ['K7']);
  assert.deepEqual(withTreeWrites({ called: [] }, [{ path: 'called', text: 'K7', verb: 'list' }]), { called: ['K7'] });
  assert.deepEqual(withTreeWrites({ called: ['K7'] }, [{ path: 'called', text: 'K7\nB2', verb: 'list' }]), {
    called: ['K7', 'B2'],
  });
});

test('a jersey number stays text, because the TEXT is not where the type comes from', () => {
  // reparseLeaf reads the type out of the text, which is right for a value box (the operator is
  // saying what they mean) and wrong for a press (the type is already known). 07 + 1 must not
  // silently become the number 8 on a path a feed writes as a string.
  assert.equal(retypeLeaf('07', '8', 'adjust'), '8');
  assert.equal(reparseLeaf('07', '8'), 8);
});

test('a leaf that is not there yet takes the type the PRESS implies', () => {
  assert.equal(retypeLeaf(undefined, '1', 'adjust'), 1);
  assert.equal(retypeLeaf(undefined, 'Final', 'set'), 'Final');
  assert.deepEqual(retypeLeaf(undefined, 'K7', 'list'), ['K7']);
  // Arithmetic that did not produce a number stays text rather than becoming NaN, which is not
  // JSON at all.
  assert.equal(retypeLeaf(undefined, 'x', 'adjust'), 'x');
});

test('withTreeWrites applies in order, so one press can move a path twice', () => {
  const tree = { match: { home: { score: 4 } } };
  const next = withTreeWrites(tree, [
    { path: 'match.home.score', text: '5', verb: 'adjust' },
    { path: 'match.home.score', text: '6', verb: 'adjust' },
  ]);
  assert.deepEqual(next, { match: { home: { score: 6 } } });
  assert.deepEqual(tree, { match: { home: { score: 4 } } }, 'the tree handed in must not be mutated');
});

test('withTreeWrites reaches an ARRAY ELEMENT, which a merge patch cannot address', () => {
  // `drivers.0.gap` is the plan's own example of a binding. patchForPath answers null for it by
  // design, so a press that built its patch that way would silently do nothing.
  assert.equal(patchForPath('drivers.0.gap', 'LEADER'), null);
  assert.deepEqual(
    withTreeWrites({ drivers: [{ gap: 'x' }, { gap: 'y' }] }, [{ path: 'drivers.1.gap', text: '+1.2', verb: 'set' }]),
    { drivers: [{ gap: 'x' }, { gap: '+1.2' }] },
  );
});

test('splitBoundWrites sends a bound key to the tree and leaves every other key alone', () => {
  const split = splitBoundWrites(
    { f1: '5', f2: 'Finland', f3: 'a\nb' },
    { f1: 'match.home.score', f3: 'headlines' },
    (key) => (key === 'f1' ? 'adjust' : 'list'),
  );
  assert.deepEqual(split.fields, { f2: 'Finland' });
  assert.deepEqual(split.tree, [
    { path: 'match.home.score', text: '5', verb: 'adjust' },
    { path: 'headlines', text: 'a\nb', verb: 'list' },
  ]);
});

test('a production that has bound nothing splits nothing - the old road, exactly', () => {
  const values = { f1: '5', f2: '3' };
  for (const paths of [undefined, {}]) {
    const split = splitBoundWrites(values, paths, () => 'adjust');
    assert.deepEqual(split.fields, values);
    assert.deepEqual(split.tree, []);
  }
  // A graphic name or a field id is somebody's typed text: an inherited key is not a binding.
  assert.deepEqual(splitBoundWrites({ constructor: '5' }, {}, () => 'adjust').fields, { constructor: '5' });
});

// ── Connect data: the mapping proposal and its one confirmation (data-sources C1b, AC-2/12/13) ──

const scoreFields = [
  { key: 'f0', label: 'Team A' },
  { key: 'f1', label: 'Score A' },
  { key: 'f2', label: 'Team B' },
  { key: 'f3', label: 'Score B' },
  { key: 'f4', label: 'Name' },
];
const never = () => false;

test('the proposal prefers a supplied key, then one name match; two names are ambiguous and nothing is guessed', () => {
  const offered = [
    { path: 'sheet.s1.values.f0', label: 'Home', sample: 'HOME', key: 'f0' },
    { path: 'sheet.s1.values.Score A', label: 'Score A', sample: '3' },
    { path: 'sheet.s1.values.Name', label: 'Name', sample: 'Ann' },
    { path: 'sheet.s1.values.name', label: 'NAME', sample: 'Bo' },
  ];
  const rows = proposeMapping(scoreFields, offered, {}, never);
  const by = Object.fromEntries(rows.map((r) => [r.fieldId, r]));
  assert.equal(by.f0.status, 'key');
  assert.equal(by.f0.path, 'sheet.s1.values.f0', 'a Field ID wins although the label says Home, not Team A');
  assert.equal(by.f1.status, 'name');
  assert.equal(by.f1.path, 'sheet.s1.values.Score A');
  assert.equal(by.f2.status, 'unmatched');
  assert.equal(by.f4.status, 'ambiguous');
  assert.equal(by.f4.path, null);
  assert.deepEqual(by.f4.candidates.sort(), ['sheet.s1.values.Name', 'sheet.s1.values.name']);
});

test('a field prepared messages use is refused in the proposal, and the one binding write refuses it too', () => {
  const offered = [{ path: 'sheet.s1.values.Name', label: 'Name', sample: 'Ann' }];
  const rows = proposeMapping(scoreFields, offered, {}, (f) => f === 'f4');
  assert.equal(rows.find((r) => r.fieldId === 'f4').status, 'refused');
  assert.deepEqual(mappingEntries('Card', rows, { f4: 'sheet.s1.values.Name' }), [], 'not even by an explicit choice');
  const { bindings, refused } = withBindings({}, [{ graphic: 'Card', fieldId: 'f4', path: 'sheet.s1.values.Name' }, { graphic: 'Card', fieldId: 'f1', path: 'p' }], (g, f) => f === 'f4');
  assert.deepEqual(bindings, { Card: { f1: 'p' } });
  assert.deepEqual(refused, [{ graphic: 'Card', fieldId: 'f4', path: 'sheet.s1.values.Name' }]);
  // Unbinding is always allowed.
  assert.deepEqual(withBindings({ Card: { f4: 'x' } }, [{ graphic: 'Card', fieldId: 'f4', path: null }], () => true).bindings, {});
});

test('one confirmation binds every matched field of ONE graphic; an existing binding needs review; repair and "not connected" are choices', () => {
  const offered = [
    { path: 'sheet.s1.values.f1', label: 'Score A', sample: '3', key: 'f1' },
    { path: 'sheet.s1.values.f3', label: 'Score B', sample: '1', key: 'f3' },
    { path: 'sheet.s1.values.Away name', label: 'Away name', sample: 'AWAY' },
  ];
  const current = { f3: 'match.away.score' };
  const rows = proposeMapping(scoreFields, offered, current, never);
  // Unreviewed: f1 binds; f3 keeps its existing binding until the operator replaces it.
  assert.deepEqual(mappingEntries('Board', rows, {}), [{ graphic: 'Board', fieldId: 'f1', path: 'sheet.s1.values.f1' }]);
  // Reviewed: replace f3, repair the unmatched f2 by hand, and leave f1 out.
  const reviewed = mappingEntries('Board', rows, { f3: 'sheet.s1.values.f3', f2: 'sheet.s1.values.Away name', f1: null });
  assert.deepEqual(reviewed, [
    { graphic: 'Board', fieldId: 'f2', path: 'sheet.s1.values.Away name' },
    { graphic: 'Board', fieldId: 'f3', path: 'sheet.s1.values.f3' },
  ]);
  // Applied once, they touch this graphic only: another graphic with the same titles is untouched.
  const before = { Other: { f1: 'match.home.score' }, Board: { f3: 'match.away.score' } };
  const { bindings } = withBindings(before, reviewed, never);
  assert.deepEqual(bindings, { Other: { f1: 'match.home.score' }, Board: { f2: 'sheet.s1.values.Away name', f3: 'sheet.s1.values.f3' } });
  // Cancel is no call at all; a confirmation that changes nothing returns the same object.
  assert.equal(withBindings(bindings, [], never).bindings, bindings);
  assert.equal(withBindings(bindings, reviewed, never).bindings, bindings, 'the same review again writes nothing');
});

test('a value the field cannot hold is never proposed, and the review and the confirmation read one choice rule', () => {
  const offered = [{ path: 'sheet.s1.values.Score A', label: 'Score A', sample: 'abc' }];
  const rows = proposeMapping(scoreFields, offered, {}, never, (field, text) => field !== 'f1' || Number.isFinite(Number(text)));
  const f1 = rows.find((r) => r.fieldId === 'f1');
  assert.equal(f1.status, 'unmatched');
  assert.equal(chosenPath(f1, {}), null);
  assert.equal(chosenPath({ ...f1, current: 'x' }, {}), 'x', 'a current binding stands until a choice');
  assert.equal(chosenPath({ ...f1, current: 'x' }, { f1: null }), null);
  assert.deepEqual(sourcePaths({ A: { f0: 'sheet.s1.lines', f1: 'sheet.s10.lines' }, B: { f2: 'match.x' } }, 's1'), [{ graphic: 'A', fieldId: 'f0', path: 'sheet.s1.lines' }]);
});
