// guards: src/model/teamShowMerge.ts, src/model/showFolders.ts
//
// The three-way merge a refused team save goes through (docs/TEAMS_PLAN.md §7 stage 4). It is pure,
// so these run it directly: Node strips the module's types on import, and its only import is a type.
//
// The case that earned this file: two members each add a graphic from the same base. Each add takes
// the lowest free layer, so both land on one number, and two graphics on one layer replace each
// other on air. The three-member walk in e2e/configured/teams.spec.ts found it.

import test from 'node:test';
import assert from 'node:assert/strict';

const { answerFromAir, guardMergedCueDrafts, mergeTeamShow, putOver } = await import('../src/model/teamShowMerge.ts');
const { cueTextKey } = await import('../src/model/rundownHistory.ts');

const AT = '2026-09-27T00:00:00.000Z';
const graphic = (id, layer) => ({ id, name: id, layer });
const show = (graphics, extra = {}) => ({ id: 'show', name: 'Show', graphics, updatedAt: '2026-09-26T00:00:00.000Z', ...extra });

test('two graphics added from the same base on one layer end up on two layers, theirs unmoved', () => {
  const base = show([graphic('anna', 20)]);
  const theirs = show([graphic('anna', 20), graphic('ben', 21)]);
  const ours = show([graphic('anna', 20), graphic('cleo', 21)]);
  const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
  const layers = Object.fromEntries(doc.graphics.map((g) => [g.id, g.layer]));
  assert.deepEqual(layers, { anna: 20, ben: 21, cleo: 22 });
  assert.deepEqual(lost, []);
});

test('one page publishing while another takes up the publication is no edit lost', () => {
  const base = show([graphic('anna', 20)]);
  const at = (minute, record) => ({ hostedSlug: 'abc', outputSlug: 'def', publishedAt: `2026-09-26T00:0${minute}:00.000Z`, publishedRecord: record });
  const { doc, lost } = mergeTeamShow(base, show(base.graphics, at(1, '2:mine')), show(base.graphics, at(2, '2:theirs')), AT);
  assert.deepEqual([doc.publishedAt, doc.publishedRecord, lost], ['2026-09-26T00:02:00.000Z', '2:theirs', []]);
});

test('the moved graphic skips every layer already in use', () => {
  const base = show([graphic('anna', 20), graphic('dan', 22)]);
  const theirs = show([graphic('anna', 20), graphic('dan', 22), graphic('ben', 21)]);
  const ours = show([graphic('anna', 20), graphic('dan', 22), graphic('cleo', 21)]);
  const { doc } = mergeTeamShow(base, ours, theirs, AT);
  assert.equal(doc.graphics.find((g) => g.id === 'cleo').layer, 23);
});

test('the moved graphic follows the add rule: a missing layer counts as 20, and a full top wraps below it', () => {
  // `anna` has no layer and so airs on 20; layers 21-100 are all taken; both new graphics picked 19.
  const taken = Array.from({ length: 80 }, (_, i) => graphic(`t${i + 21}`, i + 21));
  const base = show([graphic('anna', undefined), ...taken]);
  const theirs = show([...base.graphics, graphic('ben', 19)]);
  const ours = show([...base.graphics, graphic('cleo', 19)]);
  const { doc } = mergeTeamShow(base, ours, theirs, AT);
  assert.equal(doc.graphics.find((g) => g.id === 'ben').layer, 19);
  assert.equal(doc.graphics.find((g) => g.id === 'cleo').layer, 1);
});

test('a layer shared with a graphic from before is somebody’s choice and is left alone', () => {
  // Ours puts the new graphic on anna's layer on purpose; theirs adds one elsewhere.
  const base = show([graphic('anna', 20)]);
  const theirs = show([graphic('anna', 20), graphic('ben', 21)]);
  const ours = show([graphic('anna', 20), graphic('cleo', 20)]);
  const { doc } = mergeTeamShow(base, ours, theirs, AT);
  assert.equal(doc.graphics.find((g) => g.id === 'cleo').layer, 20);
});

test('both new graphics are kept, and the other lists still merge per item', () => {
  const base = show([graphic('anna', 20)], { cues: [{ id: 'c-anna', sourceId: 'anna', label: 'Anna', values: {} }] });
  const theirs = show([graphic('anna', 20), graphic('ben', 21)], {
    cues: [
      { id: 'c-anna', sourceId: 'anna', label: 'Anna', values: {} },
      { id: 'c-ben', sourceId: 'ben', label: 'Ben', values: { f0: 'Ben' } },
    ],
  });
  const ours = show([graphic('anna', 20), graphic('cleo', 21)], {
    cues: [
      { id: 'c-anna', sourceId: 'anna', label: 'Anna', values: {} },
      { id: 'c-cleo', sourceId: 'cleo', label: 'Cleo', values: { f0: 'Cleo' } },
    ],
  });
  const { doc } = mergeTeamShow(base, ours, theirs, AT);
  assert.deepEqual(doc.graphics.map((g) => g.id).sort(), ['anna', 'ben', 'cleo']);
  assert.deepEqual(doc.cues.map((c) => c.id).sort(), ['c-anna', 'c-ben', 'c-cleo']);
  assert.equal(doc.updatedAt, AT);
});

// ── FOLDERS (docs/CLIP_PLAYBACK_PLAN.md §7 and §18 case 21). A folder's cues stand together in the
// flat list. The merge can tear them apart, empty a folder, or leave a cue naming a folder that is
// gone; whatever it did, the result is settled, and a settle is reported as GATHERED - never as a
// change of ours that theirs replaced, which it is not.

const cue = (id, folderId) => ({ id, sourceId: 'g', label: id, values: {}, ...(folderId ? { folderId } : {}) });
const folder = (id, extra = {}) => ({ id, name: id, mode: 'manual', ...extra });
const rundown = (cues, folders) => show([graphic('g', 20)], { cues, ...(folders ? { folders } : {}) });
/** The rundown as `A(F) C B(F)`: each cue, and its folder in brackets. */
const order = (doc) => doc.cues.map((c) => (c.folderId ? `${c.id}(${c.folderId})` : c.id)).join(' ');

test('text and settings of one cue merge, with or without a checked draft', () => {
  const original = { ...cue('A'), values: { f0: 'Original', f1: 'Untouched' } };
  const base = rundown([original, cue('B')]);
  const edited = { ...original, label: 'Local', values: { ...original.values, f0: 'Draft' } };
  const ours = rundown([edited, cue('B')]);
  const meta = { ...original, folderId: 'F' };
  const theirs = rundown([meta, cue('B', 'F')], [folder('F')]);
  const draft = { cueId: 'A', before: cueTextKey(base, 'A'), after: cueTextKey(ours, 'A') };
  const accepted = mergeTeamShow(base, ours, theirs, AT, [draft]);
  assert.deepEqual(accepted.doc.cues[0], { ...edited, folderId: 'F' });
  assert.deepEqual(accepted.lost, []);

  for (const proof of [[], [{ ...draft, after: draft.before }]]) {
    const ordinary = mergeTeamShow(base, ours, theirs, AT, proof);
    assert.deepEqual(ordinary.doc.cues[0], { ...edited, folderId: 'F' });
    assert.deepEqual(ordinary.lost, []);
  }
  // Another field of the same cue: both kept (#4125). The same field: theirs stands.
  const beside = { ...meta, values: { ...meta.values, f1: 'Teammate' } };
  const kept = mergeTeamShow(base, ours, { ...theirs, cues: [beside, cue('B', 'F')] }, AT, [draft]);
  assert.deepEqual(kept.doc.cues[0], { ...beside, label: 'Local', values: { f0: 'Draft', f1: 'Teammate' } });
  assert.deepEqual(kept.lost, []);
  const conflict = { ...meta, values: { ...meta.values, f0: 'Teammate' } };
  const remoteEdit = mergeTeamShow(base, ours, { ...theirs, cues: [conflict, cue('B', 'F')] }, AT, [draft]);
  assert.deepEqual(remoteEdit.doc.cues[0], conflict);
  assert.deepEqual(remoteEdit.lost, ['the name and “f0” in the cue “A”']);
  const removed = mergeTeamShow(base, ours, rundown([cue('B')]), AT, [draft]);
  assert.deepEqual(removed.doc.cues.map(c => c.id), ['B']);
});

test('a teammate mapping a connected field blocks a draft edit to that field', () => {
  const original = { ...cue('A'), values: { f0: 'Existing' }, selection: { v: 1, recipe: 'cands', key: ['D1', 7] } };
  const recipe = { v: 1, id: 'cands', fields: {} };
  const base = { ...rundown([original]), collections: [recipe] };
  const ours = { ...base, cues: [{ ...original, values: { f0: 'Draft' } }] };
  const theirs = { ...base, collections: [{ ...recipe, fields: { f0: { from: 'name' } } }] };
  const draft = { cueId: 'A', before: cueTextKey(base, 'A'), after: cueTextKey(ours, 'A') };
  const { doc, lost } = mergeTeamShow(base, ours, theirs, AT, [draft]);
  assert.deepEqual(doc.cues[0], original);
  assert.deepEqual(doc.collections, theirs.collections);
  assert.deepEqual(lost, ['“f0” in the cue “A”']);

  // A later local edit can attach the mapping after the first merge accepted the text.
  const later = { ...ours, collections: theirs.collections };
  const newer = { ...ours, cues: [{ ...original, values: { f0: 'Newer draft' } }] };
  const newerProof = { ...draft, after: cueTextKey(newer, 'A') };
  assert.deepEqual(guardMergedCueDrafts(later, base, [draft, newerProof]), ['“f0” in the cue “A”']);
  assert.deepEqual(later.cues[0], original);
  assert.deepEqual(later.collections, theirs.collections);
});

test('one teammate folders A and B while the other orders A, C, B, D: the folder is gathered and reported', () => {
  const base = rundown([cue('A'), cue('B'), cue('C'), cue('D')]);
  const ours = rundown([cue('A', 'F'), cue('B', 'F'), cue('C'), cue('D')], [folder('F')]);
  const theirs = rundown([cue('A'), cue('C'), cue('B'), cue('D')]);
  const { doc, lost, gathered } = mergeTeamShow(base, ours, theirs, AT);
  // Without the gathering this is A(F) C B(F) D: one folder in two runs.
  assert.equal(order(doc), 'A(F) B(F) C D');
  assert.deepEqual(doc.folders.map((f) => f.id), ['F']);
  assert.deepEqual([lost, gathered], [[], true]);
});

test('two teammates adding folders at once keep both, and nothing is reported', () => {
  const base = rundown([cue('A'), cue('B'), cue('C'), cue('D')]);
  const ours = rundown([cue('A', 'F'), cue('B', 'F'), cue('C'), cue('D')], [folder('F')]);
  const theirs = rundown([cue('A'), cue('B'), cue('C', 'G'), cue('D', 'G')], [folder('G', { mode: 'together' })]);
  const { doc, lost, gathered } = mergeTeamShow(base, ours, theirs, AT);
  assert.equal(order(doc), 'A(F) B(F) C(G) D(G)');
  assert.deepEqual(doc.folders.map((f) => [f.id, f.mode]), [['G', 'together'], ['F', 'manual']]);
  assert.deepEqual([lost, gathered], [[], false]);
});

test('a folder one teammate made empty (#3382) survives the other adding a cue, and its first cue clears the mark', () => {
  const base = rundown([cue('A'), cue('B')]);
  const ours = rundown([cue('A'), cue('B')], [folder('E', { empty: true })]);
  const theirs = rundown([cue('A'), cue('B'), cue('C')]);
  const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
  assert.equal(order(doc), 'A B C');
  assert.deepEqual(doc.folders.map((f) => [f.id, f.empty]), [['E', true]]);
  assert.deepEqual(lost, []);
  // Theirs moved a cue into it while ours made another empty folder: it is in it, unmarked, and
  // ours stays waiting.
  const both = rundown([cue('A'), cue('B')], [folder('E', { empty: true }), folder('G', { empty: true })]);
  const filled = mergeTeamShow(ours, both, rundown([cue('A'), cue('B', 'E')], [folder('E')]), AT).doc;
  assert.equal(order(filled), 'A B(E)');
  assert.deepEqual(filled.folders.map((f) => [f.id, f.empty]), [['E', undefined], ['G', true]]);
});

test('a split that came whole from one side is gathered too, however the lists merged', () => {
  // Ours only renamed the folder; theirs (an older build) moved C into the middle of it by one swap.
  // The cues come from theirs whole, without any per-item merge, and still land gathered.
  const base = rundown([cue('A', 'F'), cue('B', 'F'), cue('C')], [folder('F')]);
  const ours = rundown([cue('A', 'F'), cue('B', 'F'), cue('C')], [folder('F', { name: 'Round 1' })]);
  const theirs = rundown([cue('A', 'F'), cue('C'), cue('B', 'F')], [folder('F')]);
  const { doc, lost, gathered } = mergeTeamShow(base, ours, theirs, AT);
  assert.equal(order(doc), 'A(F) B(F) C');
  assert.equal(doc.folders[0].name, 'Round 1');
  assert.deepEqual([lost, gathered], [[], true]);
});

test('a folder the merge leaves with no cues goes, and a cue naming a removed folder is in none', () => {
  // Ours removed folder F (its cues stay, in no folder); theirs put a new cue E into F meanwhile.
  const base = rundown([cue('A', 'F'), cue('B', 'F'), cue('C')], [folder('F')]);
  const ours = rundown([cue('A'), cue('B'), cue('C')]);
  const theirs = rundown([cue('A', 'F'), cue('B', 'F'), cue('E', 'F'), cue('C')], [folder('F')]);
  const { doc, lost, gathered } = mergeTeamShow(base, ours, theirs, AT);
  assert.equal(order(doc), 'A B E C');
  assert.equal(doc.folders, undefined);
  assert.deepEqual([lost, gathered], [[], true]);
  // Theirs removed both cues of the folder ours made: no folder is left with nothing in it.
  const b2 = rundown([cue('A'), cue('B'), cue('C')]);
  const o2 = rundown([cue('A', 'F'), cue('B', 'F'), cue('C')], [folder('F')]);
  const t2 = rundown([cue('C')]);
  const merged = mergeTeamShow(b2, o2, t2, AT).doc;
  assert.equal(order(merged), 'C');
  assert.equal(merged.folders, undefined);
});

test('a merge that keeps every folder whole reports nothing, and settling is idempotent', () => {
  const base = rundown([cue('A', 'F'), cue('B', 'F'), cue('C')], [folder('F')]);
  const ours = rundown([cue('A', 'F'), cue('B', 'F'), cue('C'), cue('D')], [folder('F')]);
  const theirs = rundown([cue('C'), cue('A', 'F'), cue('B', 'F')], [folder('F')]);
  const { doc, lost, gathered } = mergeTeamShow(base, ours, theirs, AT);
  assert.equal(gathered, false);
  // Our D goes after C, the cue it followed on our side (the merge's own rule), clear of the folder.
  assert.equal(order(doc), 'C D A(F) B(F)');
  assert.deepEqual(lost, []);
  const again = mergeTeamShow(doc, doc, doc, AT);
  assert.deepEqual(again.doc, doc);
  assert.deepEqual(again.lost, []);
});

// A PREPARED MESSAGE AND A BINDING ON ITS FIELD, made from one base by two members (audience-flow
// AC-6). Each side passed the rule on its own copy, and the per-field merge would keep both: a live
// route into the cue's approved text. The prepared cue owns its values, so the binding goes.
const qa = { id: 'qa', name: 'House Q&A', layer: 20 };
const prepared = { id: 'c2', sourceId: 'qa', label: 'Hi', values: { f1: 'Hi' }, stagedFrom: { candidateId: 'm1', fields: ['f1'], at: AT } };

test('our prepared message and their binding on its field: the binding is dropped and reported', () => {
  const base = show([qa], { cues: [] });
  const ours = show([qa], { cues: [prepared] });
  const theirs = show([qa], { cues: [], bindings: { 'House Q&A': { f1: 'feed.question', f2: 'feed.name' } } });
  const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
  assert.deepEqual(doc.cues, [prepared]);
  assert.deepEqual(doc.bindings, { 'House Q&A': { f2: 'feed.name' } });
  assert.deepEqual(lost, ['the data connection of “House Q&A”']);
});

test('their prepared message and our binding on its field: the binding is dropped and reported', () => {
  const base = show([qa], { cues: [] });
  const ours = show([qa], { cues: [], bindings: { 'House Q&A': { f1: 'feed.question' } } });
  const theirs = show([qa], { cues: [prepared] });
  const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
  assert.deepEqual(doc.cues, [prepared]);
  assert.equal(doc.bindings, undefined);
  assert.deepEqual(lost, ['the data connection of “House Q&A”']);
});

test('stopped Sheet readers merge by name: an added stop is never lost to a teammate clearing another', () => {
  const base = show([graphic('G', 20), graphic('H', 21)], { hostedSlug: 'slug', ownReaderStops: ['G'] });
  // Ours stops H; theirs cleared G on evidence and saved first.
  const ours = show(base.graphics, { hostedSlug: 'slug', ownReaderStops: ['G', 'H'] });
  const theirs = show(base.graphics, { hostedSlug: 'slug' });
  const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
  assert.deepEqual(doc.ownReaderStops, ['H']);
  assert.deepEqual(lost, []);
  // The other way round: theirs added H, ours cleared G.
  const swapped = mergeTeamShow(base, theirs, ours, AT);
  assert.deepEqual(swapped.doc.ownReaderStops, ['H']);
  // Both cleared everything: none left.
  assert.equal(mergeTeamShow(base, theirs, theirs, AT).doc.ownReaderStops, undefined);
});

test("two teammates deleting different Questions and answers keep both rounds", () => {
  const base = show([], { pastQaRounds: ['r0'] });
  const { doc, lost } = mergeTeamShow(base, show([], { pastQaRounds: ['r0', 'r1'] }), show([], { pastQaRounds: ['r0', 'r2'] }), AT);
  assert.deepEqual([...doc.pastQaRounds].sort(), ['r0', 'r1', 'r2']);
  assert.deepEqual(lost, []);
});

test('a binding the merge leaves on a stopped graphic is dropped and reported', () => {
  const base = show([graphic('G', 20)], { hostedSlug: 'slug' });
  const ours = show(base.graphics, { hostedSlug: 'slug', bindings: { G: { f0: 'guest.name' } } });
  const theirs = show(base.graphics, { hostedSlug: 'slug', ownReaderStops: ['G'] });
  const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
  assert.deepEqual(doc.ownReaderStops, ['G']);
  assert.equal(doc.bindings, undefined);
  assert.deepEqual(lost, ['the data connection of “G”']);
  // Unpublished, a stop holds nothing and the binding stays.
  const quiet = (extra) => show(base.graphics, extra);
  const kept = mergeTeamShow(quiet({}), quiet({ bindings: { G: { f0: 'guest.name' } } }), quiet({ ownReaderStops: ['G'] }), AT);
  assert.deepEqual(kept.doc.bindings, { G: { f0: 'guest.name' } });
});

// CONNECT DATA by two people at once (#4219).
const live = { id: 'live', name: 'House Live', layer: 20 };
const strap = { id: 'strap', name: 'House Strap', layer: 21 };
const sheetOf = (id, extra = {}) => ({ id, kind: 'sheet', label: id, config: { tab: id }, ...extra });

test('two people who connect two graphics at once keep both connections and both sources', () => {
  const base = show([live, strap]);
  const theirs = show([live, strap], { bindings: { 'House Live': { f0: 'api.home' } } });
  const ours = show([live, strap], { bindings: { 'House Strap': { f0: 'sheet.s1.n' } }, sources: [sheetOf('s1')] });
  for (const [mine, stored] of [[ours, theirs], [theirs, ours]]) {
    const { doc, lost } = mergeTeamShow(base, mine, stored, AT);
    assert.deepEqual(doc.bindings, { 'House Live': { f0: 'api.home' }, 'House Strap': { f0: 'sheet.s1.n' } });
    assert.deepEqual(doc.sources, [sheetOf('s1')]);
    assert.deepEqual(lost, []);
  }
});

test('different fields of one graphic keep both connections, and a disconnected field stays disconnected', () => {
  const base = show([live], { bindings: { 'House Live': { f0: 'api.a', f1: 'api.b' } } });
  const theirs = show([live], { bindings: { 'House Live': { f0: 'api.a', f1: 'api.b', f2: 'api.c' } } });
  const ours = show([live], { bindings: { 'House Live': { f1: 'api.x' } } });
  const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
  assert.deepEqual(doc.bindings, { 'House Live': { f1: 'api.x', f2: 'api.c' } });
  assert.deepEqual(lost, []);
});

test('one field connected by both: theirs stands for that graphic, the notice names it, the other graphic is kept', () => {
  const base = show([live, strap]);
  const theirs = show([live, strap], { bindings: { 'House Live': { f0: 'api.home' } } });
  const ours = show([live, strap], { bindings: { 'House Live': { f0: 'api.away', f1: 'api.clock' }, 'House Strap': { f0: 'api.n' } } });
  const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
  assert.deepEqual(doc.bindings, { 'House Live': { f0: 'api.home' }, 'House Strap': { f0: 'api.n' } });
  assert.deepEqual(lost, ['the data connection of “House Live”']);
  // The same connection made twice is no loss.
  assert.deepEqual(mergeTeamShow(base, theirs, theirs, AT).lost, []);
});

test('a source one side dropped with its last field stays when the other just connected to it', () => {
  const base = show([live, strap], { bindings: { 'House Live': { f0: 'sheet.s1.a' } }, sources: [sheetOf('s1')] });
  const left = show([live, strap]);
  const joined = show([live, strap], { bindings: { 'House Live': { f0: 'sheet.s1.a' }, 'House Strap': { f0: 'sheet.s1.b' } }, sources: [sheetOf('s1')] });
  for (const [ours, theirs] of [[left, joined], [joined, left]]) {
    const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
    assert.deepEqual(doc.bindings, { 'House Strap': { f0: 'sheet.s1.b' } });
    assert.deepEqual(doc.sources, [sheetOf('s1')]);
    assert.deepEqual(lost, []);
  }
});

test('a source whose last two fields were disconnected on two sides goes, one that feeds Messages stays', () => {
  const both = { 'House Live': { f0: 'sheet.s1.a', f1: 'sheet.s2.a' }, 'House Strap': { f0: 'sheet.s1.b', f1: 'sheet.s2.b' } };
  const sources = [sheetOf('s1'), sheetOf('s2', { inbox: true })];
  const base = show([live, strap], { bindings: both, sources });
  const ours = show([live, strap], { bindings: { 'House Strap': both['House Strap'] }, sources });
  const theirs = show([live, strap], { bindings: { 'House Live': both['House Live'] }, sources });
  const { doc } = mergeTeamShow(base, ours, theirs, AT);
  assert.equal(doc.bindings, undefined);
  assert.deepEqual(doc.sources, [sources[1]]);
});

test('a record the database handed back with its keys in another order is no change of theirs', () => {
  const stored = { label: 's1', config: { tab: 's1' }, kind: 'sheet', id: 's1' };
  const base = show([live], { bindings: { 'House Live': { f0: 'sheet.s1.a' } }, sources: [sheetOf('s1')] });
  const { doc, lost } = mergeTeamShow(base, show([live]), show([live], { ...base, name: 'Renamed', sources: [stored] }), AT);
  assert.equal(doc.sources, undefined);
  assert.equal(doc.name, 'Renamed');
  assert.deepEqual(lost, []);
});

test('a removed connector a teammate just connected to stays, and the removal is reported', () => {
  const agent = { id: 'e1', kind: 'external', label: 'Results', config: { v: 1, configRevision: 1, endpoint: 'x' }, registered: true };
  const base = show([live], { sources: [agent] });
  const theirs = show([live], { sources: [agent], bindings: { 'House Live': { f0: 'external.e1.score' } } });
  const { doc, lost } = mergeTeamShow(base, show([live]), theirs, AT);
  assert.deepEqual(doc.sources, [agent]);
  assert.deepEqual(lost, ['the data sources']);
});

test('one connector set up again on both sides: our connection goes with our settings and is named', () => {
  const agent = (configRevision, outputs) => ({ id: 'e1', kind: 'external', label: 'Results', config: { v: 1, configRevision, endpoint: 'x', mapping: { v: 1, sourceId: 'e1', configRevision, outputs } } });
  const base = show([live, strap], { sources: [agent(1, {})], bindings: { 'House Live': { f1: 'external.e1.team' } } });
  const theirs = show([live, strap], { ...base, sources: [agent(2, { score: { from: 'a' } })], bindings: { 'House Live': { f1: 'external.e1.team', f0: 'external.e1.score' } } });
  const ours = show([live, strap], { ...base, sources: [agent(2, { place: { from: 'b' } })], bindings: { ...base.bindings, 'House Strap': { f0: 'external.e1.place' } } });
  const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
  assert.deepEqual(doc.sources, theirs.sources);
  assert.deepEqual(doc.bindings, theirs.bindings);
  assert.deepEqual(lost, ['the data sources', 'the data connection of “House Strap”']);
  // A field connected to our settings while the save was out goes the same way.
  const later = { ...ours, bindings: { ...ours.bindings, 'House Live': { f1: 'external.e1.team', f2: 'external.e1.place' } } };
  assert.deepEqual(mergedTwice(base, ours, theirs, later).doc.bindings, theirs.bindings);
});

// AN EDIT MADE WHILE THE REFUSED SAVE WAS OUT is merged on top of the first result.
const mergedTwice = (base, sent, theirs, now) => {
  const first = mergeTeamShow(base, sent, theirs, AT);
  return mergeTeamShow(sent, now, first.doc, AT, [], [], first.textLost, first.connections);
};

test('a field connected while the save was out follows our graphic to its new name, never theirs', () => {
  const mine = { id: 'ben', name: 'Lower third', layer: 21 };
  const theirs = show([{ id: 'anna', name: 'Lower third', layer: 20 }], { bindings: { 'Lower third': { f0: 'api.anna' } } });
  for (const bindings of [{ 'Lower third': { f0: 'api.ben' } }, undefined]) {
    const sent = show([mine], bindings ? { bindings } : {});
    const now = show([mine], { bindings: { 'Lower third': { ...bindings?.['Lower third'], f1: 'api.title' } } });
    const { doc, lost } = mergedTwice(show([]), sent, theirs, now);
    assert.deepEqual(doc.bindings, { 'Lower third': { f0: 'api.anna' }, 'Lower third 2': { ...bindings?.['Lower third'], f1: 'api.title' } });
    assert.deepEqual(lost, []);
  }
});

// THE PRODUCTION'S OWN PICTURE GRAPHIC MOVES ASIDE for a library graphic of its name (#4223).
const pic = (name, extra = {}) => ({ id: 'pic', name, layer: 20, ...extra });
const logo = { id: 'new', name: 'Logo', layer: 21 };

test('a connection made while the graphic moved aside goes with it on either side, never to the new graphic', () => {
  const base = show([pic('Logo')], { bindings: { Logo: { f0: 'api.a' } } });
  const aside = show([pic('Logo 2'), logo], { bindings: { 'Logo 2': { f0: 'api.a' } } });
  const joined = show([pic('Logo')], { bindings: { Logo: { f0: 'api.a', f1: 'api.b' } } });
  for (const [ours, theirs] of [[aside, joined], [joined, aside]]) {
    const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
    assert.deepEqual(doc.graphics.map((g) => [g.id, g.name]), [['pic', 'Logo 2'], ['new', 'Logo']]);
    assert.deepEqual(doc.bindings, { 'Logo 2': { f0: 'api.a', f1: 'api.b' } });
    assert.deepEqual(lost, []);
    assert.equal(mergeTeamShow(base, show([pic('Logo')]), aside, AT).doc.bindings, undefined);
  }
  // The first connection of all, and the new graphic's own, made in the same moment.
  const own = show([pic('Logo 2'), logo], { bindings: { Logo: { f0: 'api.new' } } });
  for (const [ours, theirs] of [[own, base], [base, own]]) {
    assert.deepEqual(mergeTeamShow(show([pic('Logo')]), ours, theirs, AT).doc.bindings, { Logo: { f0: 'api.new' }, 'Logo 2': { f0: 'api.a' } });
  }
});

test('a graphic whose new name did not stand keeps its connections, and ours takes a name of its own', () => {
  const base = show([pic('Logo')], { bindings: { Logo: { f0: 'api.a' } } });
  const ours = show([pic('Logo 2'), logo], { bindings: { 'Logo 2': { f0: 'api.a' }, Logo: { f0: 'api.new' } } });
  const theirs = show([pic('Logo', { layer: 30 })], { bindings: base.bindings });
  const { doc } = mergeTeamShow(base, ours, theirs, AT);
  assert.deepEqual(doc.graphics.map((g) => [g.id, g.name]), [['pic', 'Logo'], ['new', 'Logo 2']]);
  assert.deepEqual(doc.bindings, { Logo: { f0: 'api.a' }, 'Logo 2': { f0: 'api.new' } });
});

test('what a removed graphic left under the new name never hides a connection made at that moment', () => {
  const base = show([pic('Logo')], { bindings: { 'Logo 2': { f0: 'api.old' }, Logo: { f0: 'api.a' } } });
  const aside = show([pic('Logo 2'), logo], { bindings: { 'Logo 2': { f0: 'api.a' } } });
  const joined = show([pic('Logo')], { bindings: { 'Logo 2': { f0: 'api.old' }, Logo: { f0: 'api.c', f1: 'api.b' } } });
  for (const [ours, theirs] of [[aside, joined], [joined, aside]]) {
    const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
    assert.deepEqual(doc.bindings, { 'Logo 2': { f0: 'api.c', f1: 'api.b' } });
    assert.deepEqual(lost, []);
  }
});

test('a graphic moved aside and disconnected still takes a connection made at that moment', () => {
  const base = show([pic('Logo')], { bindings: { Logo: { f0: 'api.a' } } });
  const aside = show([pic('Logo 2'), logo]);
  const joined = show([pic('Logo')], { bindings: { Logo: { f0: 'api.a', f1: 'api.b' } } });
  for (const [ours, theirs] of [[aside, joined], [joined, aside]]) {
    assert.deepEqual(mergeTeamShow(base, ours, theirs, AT).doc.bindings, { 'Logo 2': { f1: 'api.b' } });
  }
});

test('a graphic moved aside to the name of a new graphic of theirs takes the next free one, with its connection', () => {
  const base = show([pic('Logo')], { bindings: { Logo: { f0: 'api.a' } } });
  const ours = show([pic('Logo 2'), logo], { bindings: { 'Logo 2': { f0: 'api.a' } } });
  const theirs = show([pic('Logo'), { id: 'bens', name: 'Logo 2', layer: 22 }], { bindings: { Logo: { f0: 'api.a' }, 'Logo 2': { f0: 'api.ben' } } });
  const want = { 'Logo 3': { f0: 'api.a' }, 'Logo 2': { f0: 'api.ben' } };
  const { doc } = mergeTeamShow(base, ours, theirs, AT);
  assert.deepEqual(Object.fromEntries(doc.graphics.map((g) => [g.id, g.name])), { pic: 'Logo 3', bens: 'Logo 2', new: 'Logo' });
  assert.deepEqual(doc.bindings, want);
  // An edit made while that save was out follows it there.
  const now = { ...ours, bindings: { 'Logo 2': { f0: 'api.a', f1: 'api.late' } } };
  assert.deepEqual(mergedTwice(base, ours, theirs, now).doc.bindings, { ...want, 'Logo 3': { f0: 'api.a', f1: 'api.late' } });
});

test('a pin made while a graphic moved aside is kept beside its own', () => {
  const pins = (...names) => ({ profile: { v: 1, arrange: {}, pinnedGraphics: names } });
  const base = show([pic('Logo'), live], pins('Logo'));
  const aside = show([pic('Logo 2'), live, logo], pins('Logo 2'));
  const pinned = show([pic('Logo'), live], pins('Logo', 'House Live'));
  for (const [ours, theirs] of [[aside, pinned], [pinned, aside]]) {
    const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
    assert.deepEqual(doc.profile.pinnedGraphics, ['Logo 2', 'House Live']);
    assert.deepEqual(lost, []);
  }
});

test('two people pinning and arranging buttons at once keep both, and only one graphic arranged by both is lost', () => {
  // The database hands keys back in another order, which is no member of a newer build.
  const cue = (id) => (id === 'b' ? { id, kind: 'cue' } : { kind: 'cue', id });
  const with_ = (profile) => show([live, logo], profile ? { profile: { v: 1, arrange: {}, ...profile } } : {});
  const both = (base, a, b, want, lost = []) => {
    for (const [ours, theirs, expected] of [[a, b, want[0]], [b, a, want[1] ?? want[0]]]) {
      const merged = mergeTeamShow(with_(base), with_(ours), with_(theirs), AT);
      assert.deepEqual(merged.doc.profile, expected && { v: 1, arrange: {}, ...expected });
      assert.deepEqual(merged.lost, lost);
    }
  };
  // The first two pins ever, each a cue with its graphic: the later save's stand last.
  both(null, { pinnedItems: [cue('a')], pinnedGraphics: ['Logo'] }, { pinnedItems: [cue('b')], pinnedGraphics: ['House Live'] }, [
    { pinnedItems: [cue('b'), cue('a')], pinnedGraphics: ['House Live', 'Logo'] },
    { pinnedItems: [cue('a'), cue('b')], pinnedGraphics: ['Logo', 'House Live'] },
  ]);
  // One unpins while the other pins, and both unpin the last pins there were.
  both({ pinnedItems: [cue('a'), cue('b')] }, { pinnedItems: [cue('b')] }, { pinnedItems: [cue('a'), cue('b'), { kind: 'folder', id: 'a' }] }, [{ pinnedItems: [cue('b'), { kind: 'folder', id: 'a' }] }]);
  both({ pinnedItems: [cue('a'), cue('b')] }, { pinnedItems: [cue('b')] }, { pinnedItems: [cue('a')] }, [undefined]);
  // Buttons of two graphics, a pin beside them, and one graphic both arranged: the saved one stands.
  const named = (name) => ({ goal: { name } });
  both(null, { arrange: { Logo: named('Mine') } }, { arrange: { 'House Live': named('Theirs') }, pinnedGraphics: ['Logo'] }, [
    { arrange: { 'House Live': named('Theirs'), Logo: named('Mine') }, pinnedGraphics: ['Logo'] },
  ]);
  both(null, { arrange: { Logo: named('Mine') } }, { arrange: { Logo: named('Theirs') }, pinnedItems: [cue('b')] }, [
    { arrange: { Logo: named('Theirs') }, pinnedItems: [cue('b')] },
    { arrange: { Logo: named('Mine') }, pinnedItems: [cue('b')] },
  ], ['the control panel layout']);
});

test('a control panel layout this build cannot read whole is kept as it was saved', () => {
  const base = show([live], { profile: { v: 1, arrange: {} } });
  const ours = show([live], { profile: { v: 1, arrange: {}, pinnedGraphics: ['House Live'] } });
  for (const profile of [
    { v: 2, layout: ['x'] },
    { v: 1, arrange: {}, pinnedLater: ['x'] },
    { v: 1, arrange: {}, pinnedItems: [{ kind: 'scene', id: 'z' }] },
    { v: 1, arrange: {}, pinnedItems: [{ kind: 'cue', id: 'z', size: 'big' }] },
    { v: 1, arrange: { 'House Live': { goal: { name: 'x', colour: 'red' } } } },
  ]) {
    const { doc, lost } = mergeTeamShow(base, ours, show([live], { profile }), AT);
    assert.deepEqual(doc.profile, profile);
    assert.deepEqual(lost, ['the control panel layout']);
  }
});

test('a pin of a new graphic follows it to the name it gets, and never lands on another graphic', () => {
  const pins = (...names) => ({ profile: { v: 1, arrange: {}, pinnedGraphics: names } });
  const pinned = ({ doc, lost }) => {
    assert.deepEqual(lost, []);
    return doc.profile.pinnedGraphics.map((name) => doc.graphics.find((g) => g.name === name)?.id);
  };
  const lib = (id, name = 'Logo') => ({ ...logo, id, name });
  const mine = (name) => ({ ...pic(name), id: 'mine' });
  assert.deepEqual(pinned(mergeTeamShow(show([pic('Logo')], pins('Logo')), show([pic('Logo 2'), lib('my')], pins('Logo 2', 'Logo')), show([pic('Logo 2'), lib('ben')], pins('Logo 2')), AT)), ['pic', 'my']);
  assert.deepEqual(pinned(mergeTeamShow(show([pic('Logo')]), show([pic('Logo'), mine('Logo 2')], pins('Logo 2')), show([pic('Logo 2'), lib('ben')]), AT)), ['mine']);
  assert.deepEqual(pinned(mergedTwice(show([]), show([mine('Bug')], pins('Bug')), show([lib('ben', 'Bug')]), show([mine('Bug 2'), lib('later', 'Bug')], pins('Bug 2')))), ['mine']);
});

test('a graphic an older page renamed keeps its connection where that page left it', () => {
  const base = show([pic('Logo')], { bindings: { Logo: { f0: 'api.a' } } });
  const theirs = show([pic('Logo 2'), logo], { bindings: base.bindings });
  assert.equal(mergeTeamShow(base, show([pic('Logo')]), theirs, AT).doc.bindings, undefined);
  assert.deepEqual(mergeTeamShow(base, show([pic('Logo')], { bindings: { Logo: { f0: 'api.b' } } }), theirs, AT).doc.bindings, { Logo: { f0: 'api.b' } });
});

test('a graphic whose connections went to theirs takes no more of ours while the save was out', () => {
  const theirs = show([live], { bindings: { 'House Live': { f0: 'api.home' } } });
  const sent = show([live], { bindings: { 'House Live': { f0: 'sheet.s1.a' } }, sources: [sheetOf('s1')] });
  const now = { ...sent, bindings: { 'House Live': { f0: 'sheet.s1.a', f1: 'sheet.s1.b' } } };
  const { doc, lost } = mergedTwice(show([live]), sent, theirs, now);
  assert.deepEqual(doc.bindings, theirs.bindings);
  assert.equal(doc.sources, undefined); // Nothing follows our file any more.
  assert.deepEqual(lost, ['the data connection of “House Live”']);
});

test('a connector we set up again and connected stays when they disconnected its last field, with no loss', () => {
  const agent = (endpoint) => ({ id: 'e1', kind: 'external', label: 'Results', config: { v: 1, configRevision: 1, endpoint } });
  const base = show([live, strap], { sources: [agent('x')], bindings: { 'House Live': { f0: 'external.e1.a' } } });
  const ours = show([live, strap], { sources: [agent('y')], bindings: { ...base.bindings, 'House Strap': { f0: 'external.e1.b' } } });
  const { doc, lost } = mergeTeamShow(base, ours, show([live, strap]), AT);
  assert.deepEqual(doc.sources, [agent('y')]);
  assert.deepEqual(doc.bindings, { 'House Strap': { f0: 'external.e1.b' } });
  assert.deepEqual(lost, []);
});

test('our live candidate recipe moves with our renamed graphic and leaves their connection alone', () => {
  const recipe = { v: 1, id: 'r', sourceId: 'e1', schemaRevision: 1, graphic: 'Lower third', from: 'items', key: ['id'], fields: { f0: { from: 'name' } } };
  const theirs = show([{ id: 'anna', name: 'Lower third', layer: 20 }], { bindings: { 'Lower third': { f0: 'api.anna' } } });
  const { doc, lost } = mergeTeamShow(show([]), show([{ id: 'ben', name: 'Lower third', layer: 20 }], { collections: [recipe] }), theirs, AT);
  assert.deepEqual(doc.bindings, theirs.bindings);
  assert.equal(doc.collections[0].graphic, 'Lower third 2');
  assert.deepEqual(lost, []);
});

test('our connection on a field their live candidate recipe fills is dropped and reported', () => {
  const base = show([live]);
  const recipe = { v: 1, id: 'r', sourceId: 'e1', schemaRevision: 1, graphic: 'House Live', from: 'items', key: ['id'], fields: { f0: { from: 'name' } } };
  const theirs = show([live], { collections: [recipe] });
  const ours = show([live], { bindings: { 'House Live': { f0: 'api.home', f1: 'api.clock' } } });
  const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
  assert.deepEqual(doc.bindings, { 'House Live': { f1: 'api.clock' } });
  assert.deepEqual(lost, ['the data connection of “House Live”']);
});

test('host page ticks merge graphic by graphic, and one both sides changed stands as theirs', () => {
  const graphics = [graphic('strap', 20), graphic('quiz', 21), graphic('card', 22)];
  const base = show(graphics, { hostPicks: { card: false } });
  const theirs = show(graphics, { hostPicks: { quiz: false } });
  const ours = show(graphics, { hostPicks: { card: false, strap: true } });
  const { doc, lost } = mergeTeamShow(base, ours, theirs, AT);
  assert.deepEqual(doc.hostPicks, { quiz: false, strap: true });
  assert.deepEqual(lost, []);
});

test('one member’s newer definition of an OGraf graphic carries the other’s edited cue with it (#790)', async () => {
  const { ografCarried, ografStartValues } = await import('../src/model/ografItem.ts');
  const manifest = (keys) => ({ id: 'strap', name: 'Strap', main: 'm.mjs', supportsRealTime: true, stepCount: 1, schema: { type: 'object', properties: Object.fromEntries(keys.map((k) => [k, { type: 'string', default: `${k}!` }])) } });
  const item = (keys) => ({ id: 'g', adapter: 'ograf', kind: 'template', name: 'strap', layer: -1, ograf: { manifest: manifest(keys) } });
  const cue = (typed, label = 'C') => ({ id: 'c', sourceId: 'g', source: 'ograf', label, values: {}, typed });
  const old = ografStartValues(item(['name', 'team']));
  const base = show([], { playoutItems: [item(['name', 'team'])], cues: [cue(old)] });
  const ours = show([], { playoutItems: [item(['name', 'title'])], cues: [cue(ografCarried(old, item(['name', 'title'])))] });
  const edited = { ...old, values: { name: 'Grace', team: 'Home' } };
  const theirs = show([], { playoutItems: base.playoutItems, cues: [cue(edited, 'Theirs')] });
  const { doc } = mergeTeamShow(base, ours, theirs, AT);
  assert.deepEqual(Object.keys(doc.playoutItems[0].ograf.manifest.schema.properties), ['name', 'title']);
  assert.deepEqual(doc.cues[0].typed, { ...ografStartValues(item(['name', 'title'])), values: { name: 'Grace', title: 'title!' } });
  assert.deepEqual(theirs.cues[0].typed, edited, 'their own document is left as it was');
  const wider = show([], { playoutItems: [item(['name', 'team', 'title'])], cues: [cue(old)] });
  const without = show([], { playoutItems: base.playoutItems, cues: [cue({ ...old, values: { name: 'Grace' } }, 'Theirs')] });
  assert.deepEqual(mergeTeamShow(base, wider, without, AT).doc.cues[0].typed.values, { name: 'Grace', title: 'title!' }, 'a value they left out stays out');
});

// ── ONE CUE, TWO PEOPLE (#4125). Two people in one cue who changed different fields both keep their
// edit; the same field is a conflict that names the cue and the field.

const titled = { ...graphic('g', 20), template: { fields: [{ field: 'f0', title: 'Title' }, { field: 'f1', title: 'Kicker' }, { field: 'f2', title: 'Place' }] } };
const guest = { ...cue('c'), label: 'Anna', values: { f0: 'Anna', f1: 'Host', f2: 'Oslo' } };
/** Our change and theirs to one cue, merged from the same base. */
const both = (ours, theirs, base = guest) => {
  const of = (c) => show([titled], { cues: [c] });
  const { doc, lost } = mergeTeamShow(of(base), of({ ...base, ...ours }), of({ ...base, ...theirs }), AT);
  return { cue: doc.cues[0], lost };
};
const typed = (values) => ({ values: { ...guest.values, ...values } });

test('two fields of one cue changed by two people are both kept (#4125)', () => {
  const { cue: merged, lost } = both(typed({ f0: 'Ben' }), typed({ f1: 'Guest' }));
  assert.deepEqual(merged.values, { f0: 'Ben', f1: 'Guest', f2: 'Oslo' });
  assert.deepEqual(lost, []);
  const renamed = both({ label: 'Ben' }, { note: 'late', ...typed({ f2: 'Rome' }) });
  assert.deepEqual([renamed.cue.label, renamed.cue.note, renamed.cue.values.f2], ['Ben', 'late', 'Rome']);
  assert.deepEqual(renamed.lost, []);
});

test('one field changed by both: their name and values stand whole, and the cue and our fields are named', () => {
  // Two guests filled into one cue: never their name with our title.
  const { cue: merged, lost } = both(typed({ f0: 'Ben', f1: 'Guest' }), typed({ f0: 'Cleo' }));
  assert.deepEqual(merged.values, { f0: 'Cleo', f1: 'Host', f2: 'Oslo' });
  assert.deepEqual(lost, ['“Title” and “Kicker” in the cue “Anna”']);
  // The same change on both sides is no conflict.
  assert.deepEqual(both(typed({ f0: 'Ben', f1: 'Guest' }), typed({ f0: 'Ben' })).lost, []);
  // A note both wrote is its own loss, and our text beside it is kept.
  const noted = both({ note: 'mine', ...typed({ f0: 'Ben' }) }, { note: 'theirs' });
  assert.deepEqual([noted.cue.note, noted.cue.values.f0], ['theirs', 'Ben']);
  assert.deepEqual(noted.lost, ['the note in the cue “Anna”']);
});

test('a cue\'s settings merge beside its text; how it runs goes together', () => {
  const kept = both({ accentColor: '#6600CC', adjust: { v: 1, place: 'br' } }, { hotkey: 'v', ...typed({ f0: 'Ben' }) });
  assert.deepEqual([kept.cue.accentColor, kept.cue.adjust, kept.cue.hotkey, kept.cue.values.f0], ['#6600CC', { v: 1, place: 'br' }, 'v', 'Ben']);
  assert.deepEqual(kept.lost, []);
  const run = both({ auto: { after: 5, then: 'out' }, ...typed({ f1: 'Guest' }) }, { delayMs: 200 });
  assert.deepEqual([run.cue.auto, run.cue.delayMs, run.cue.values.f1], [undefined, 200, 'Guest']);
  assert.deepEqual(run.lost, ['the settings in the cue “Anna”']);
  // Whose order a list keeps is a setting too (#4568): it never costs the text typed beside it.
  const byHand = both({ handOrdered: ['f3'] }, typed({ f0: 'Ben' }));
  assert.deepEqual([byHand.cue.handOrdered, byHand.cue.values.f0, byHand.lost], [['f3'], 'Ben', []]);
  assert.deepEqual(both({ handOrdered: ['f3'] }, { handOrdered: ['f1'] }).lost, ['the settings in the cue “Anna”']);
  // Text and settings both lost: both are said.
  const all = both({ accentColor: '#111111', ...typed({ f0: 'Ben' }) }, { accentColor: '#222222', ...typed({ f0: 'Cleo' }) });
  assert.deepEqual(all.lost, ['“Title” and the settings in the cue “Anna”']);
});

test('text typed after a save was sent never stands beside the teammate\'s text that save lost to', () => {
  const of = (c) => show([titled], { cues: [{ ...guest, ...c }] });
  const sent = of(typed({ f0: 'Ben' }));
  const first = mergeTeamShow(of({}), sent, of(typed({ f0: 'Cleo' })), AT);
  const again = mergeTeamShow(sent, of(typed({ f0: 'Ben', f2: 'Rome' })), first.doc, AT, [], [], first.textLost);
  assert.deepEqual(again.doc.cues[0].values, { f0: 'Cleo', f1: 'Host', f2: 'Oslo' });
  assert.deepEqual(again.lost, ['“Place” in the cue “Anna”']);
});

test('a template field may be called label or note', () => {
  const odd = { ...guest, values: { label: 'x', note: 'n', b: 'y' } };
  const { cue: merged, lost } = both({ values: { ...odd.values, label: 'mine', note: 'mine' } }, { values: { ...odd.values, b: 'theirs' } }, odd);
  assert.deepEqual([merged.label, merged.note, merged.values], ['Anna', undefined, { label: 'mine', note: 'mine', b: 'theirs' }]);
  assert.deepEqual(lost, []);
});

test('a cue whose message, candidate or source changed is still taken whole', () => {
  const receipt = { stagedFrom: { candidateId: 'm1', fields: ['f0'], at: AT }, ...typed({ f0: 'A message' }) };
  const filledThere = both(typed({ f1: 'Guest' }), receipt);
  assert.deepEqual(filledThere.cue, { ...guest, ...receipt });
  assert.deepEqual(filledThere.lost, ['the cue “Anna”']);
  // Our fill never lands on a cue a teammate typed in: the message would be counted as used (#3176).
  const filledHere = both(receipt, typed({ f1: 'Guest' }));
  assert.equal(filledHere.cue.stagedFrom, undefined);
  assert.equal(filledHere.cue.values.f0, 'Anna');
  for (const member of [{ selection: { v: 1, recipe: 'r', key: ['D', 1] } }, { typed: { v: 1 } }, { later: 1 }]) {
    assert.deepEqual(both(typed({ f1: 'Guest' }), member).cue, { ...guest, ...member });
  }
  // The same member, only stored in another order, is no change.
  const stored = { ...guest, stagedFrom: { candidateId: 'm1', at: AT, fields: ['f0'] } };
  assert.equal(both(typed({ f1: 'Guest' }), { ...typed({ f2: 'Rome' }), stagedFrom: { at: AT, fields: ['f0'], candidateId: 'm1' } }, stored).cue.values.f1, 'Guest');
});

test('a question\'s result cue never holds the results of one save beside the text of another', () => {
  const of = (c) => show([titled], { cues: [{ ...guest, ...c }], resultCues: { q1: 'c' } });
  const { doc, lost } = mergeTeamShow(of({}), of(typed({ f0: '45%' })), of(typed({ f1: '60%', f2: 'Next' })), AT);
  assert.deepEqual(doc.cues[0].values, { f0: 'Anna', f1: '60%', f2: 'Next' });
  assert.deepEqual(lost, ['“Title” in the cue “Anna”']);
});

test('many lost cues are counted, and an order both changed is its own loss', () => {
  const cues = ['A', 'B', 'C', 'D'].map((id) => cue(id));
  const as = (word) => rundown(cues.map((c) => ({ ...c, label: `${c.id} ${word}` })));
  assert.deepEqual(mergeTeamShow(rundown(cues), as('mine'), as('theirs'), AT).lost, ['4 cues in the rundown']);
  const [a, b, c, d] = cues;
  assert.deepEqual(mergeTeamShow(rundown(cues), rundown([b, a, c, d]), rundown([a, b, d, c]), AT).lost, ['the order of the rundown']);
});

test('two people score for one team at once: the figure pressed last stands, whoever saved first, and nothing is called lost (#4187)', (t) => {
  const cue = (values) => ({ id: 'c1', sourceId: 'anna', label: 'Score', values });
  const at = (values, extra) => show([graphic('anna', 20)], { cues: [cue(values)], ...extra });
  const base = at({ home: '6', away: '0', period: '1' });
  const seven = at({ home: '7', away: '0', period: '1' });
  const eight = at({ home: '8', away: '0', period: '1' });
  const values = (merged) => merged.doc.cues[0].values;

  assert.equal(values(mergeTeamShow(base, eight, seven, AT)).home, '7', 'air says nothing: theirs, as before');
  const asked = [];
  const stop = answerFromAir('show', (cueId, field, was, ours, theirs) => {
    asked.push([cueId, field, was]);
    return field !== 'home' ? null : ours === '8' ? 'ours' : theirs === '8' ? 'theirs' : null;
  });
  t.after(stop);
  const mine = mergeTeamShow(base, eight, seven, AT);
  assert.equal(values(mine).home, '8');
  assert.deepEqual([mine.lost, mine.textLost], [[], []]);
  const their = mergeTeamShow(base, seven, eight, AT);
  assert.equal(values(their).home, '8');
  assert.deepEqual(their.lost, []);
  assert.deepEqual(asked, [['c1', 'home', '6'], ['c1', 'home', '6']], 'asked only about a field both changed');

  // Another field each: both kept beside the figure. A field air does not settle keeps the old rule.
  assert.deepEqual(values(mergeTeamShow(base, at({ home: '7', away: '0', period: '2' }), at({ home: '8', away: '1', period: '1' }), AT)), { home: '8', away: '1', period: '2' });
  const typed = mergeTeamShow(base, at({ home: '8', away: '0', period: '2' }), at({ home: '7', away: '0', period: '3' }), AT);
  assert.deepEqual(values(typed), { home: '7', away: '0', period: '3' });
  assert.equal(typed.lost.length, 1);
  // A question's result cue is written whole.
  const result = { resultCues: { q1: 'c1' } };
  assert.equal(values(mergeTeamShow({ ...base, ...result }, { ...eight, ...result }, { ...seven, ...result }, AT)).home, '7');
  stop();
  assert.equal(values(mergeTeamShow(base, eight, seven, AT)).home, '7');
});

test('one name put right by two people keeps the votes counted here under it (#5512)', (t) => {
  const at = (values, label = 'Score') => show([graphic('anna', 20)], { cues: [{ id: 'c1', sourceId: 'anna', label, values }] });
  const before = { name: 'Vaino', rival: 'Mia', votes: '67', against: '52' };
  const base = at(before), theirs = { ...before, name: 'Väinö' }, ours = { ...before, name: 'Vainö', votes: '69' };
  const merge = (mine, other) => mergeTeamShow(base, at(mine), at(other), AT).doc.cues[0].values;
  assert.deepEqual(merge(ours, theirs), theirs, 'air says nothing: one of them whole');
  t.after(answerFromAir('show', (_cue, field, _was, mine) => (field === 'votes' && mine === '69' ? 'ours' : null)));
  assert.deepEqual(merge(ours, theirs), { ...theirs, votes: '69' });
  assert.deepEqual(merge({ ...ours, against: '60' }, theirs), { ...theirs, votes: '69' }, 'a typed figure goes with its name');
  assert.deepEqual(merge({ ...ours, name: 'Vaino', against: '53' }, { ...before, against: '54' }), { ...before, against: '54' }, 'no name apart: as before');
  const next = { name: 'Aino', rival: 'Tomas', votes: '67', against: '52' };
  assert.deepEqual(merge(ours, next), next, 'another row');
  assert.deepEqual(merge({ ...ours, name: 'Vaino', against: '53' }, { ...before, name: 'Aino', against: '38' }), { ...before, name: 'Aino', against: '38' }, 'a name that only they changed');
  const start = { ...before, votes: '0', against: '0' }, guest = { ...start, name: 'Aino' };
  assert.deepEqual(mergeTeamShow(at(start), at({ ...start, name: 'Vainö', votes: '69' }), at(guest), AT).doc.cues[0].values, guest, 'from 0 it can be the next guest');
  const blank = { ...start, votes: '' }, blankGuest = { ...guest, votes: '' };
  assert.deepEqual(mergeTeamShow(at(blank), at({ ...blank, name: 'Vainö', votes: '69' }), at(blankGuest), AT).doc.cues[0].values, blankGuest, 'and so it can from an empty figure');
  const labelled = mergeTeamShow(base, at(ours, 'Mine'), at(theirs, 'Theirs'), AT).doc.cues[0];
  assert.deepEqual([labelled.label, labelled.values.votes], ['Theirs', '69']);
  const result = (doc) => ({ ...doc, resultCues: { q1: 'c1' } });
  assert.deepEqual(mergeTeamShow(result(base), result(at(ours)), result(at(theirs)), AT).doc.cues[0].values, theirs, 'a result cue is written whole');
});

test('an edit made over a count heard before it stands, but only where such counts are all the other side changed (#5305)', (t) => {
  const at = (values, extra, label = 'Result') => show([graphic('anna', 20)], { cues: [{ id: 'c1', sourceId: 'anna', label, values }], ...extra });
  const base = at({ name: 'Al', home: '2', away: '0' });
  const row = at({ name: 'Bea', home: '71', away: '0' });
  const counted = { home: '5', away: '1' };
  /** What was typed or chosen here after the counts, and before one. */
  const made = { home: ['71'] }, early = {};
  t.after(answerFromAir('show', () => null, (_cue, field, was, ours, theirs) =>
    counted[field] !== theirs ? null : made[field]?.includes(ours) ? 'ours' : ours === was && !early[field] ? 'theirs' : null));
  const merged = (ours, theirs, from = base) => {
    const { doc, lost, textLost } = mergeTeamShow(from, ours, theirs, AT);
    return [doc.cues[0].values, lost.length, textLost.length];
  };
  assert.deepEqual(merged(row, at({ name: 'Al', home: '5', away: '0' })), [{ name: 'Bea', home: '71', away: '0' }, 0, 0]);
  const both = at({ name: 'Al', home: '5', away: '1' });
  assert.deepEqual(merged(at({ name: 'Al', home: '71', away: '0' }), both), [{ name: 'Al', home: '71', away: '1' }, 0, 0], 'home typed alone: the other team\'s count stays');
  made.away = ['0'];
  assert.deepEqual(merged(row, both), [{ name: 'Bea', home: '71', away: '0' }, 0, 0], 'the chosen row is whole, its unchanged figure too');
  assert.deepEqual(merged(at({ name: 'Bea', home: '2', away: '0' }), at({ name: 'Al', home: '2', away: '1' })), [{ name: 'Bea', home: '2', away: '0' }, 0, 0]);
  delete made.away;
  early.away = true;
  assert.deepEqual(merged(row, both), [both.cues[0].values, 1, 1], 'the other team was counted after the choice');
  delete early.away;
  const [figure, renamed] = [at({ name: 'Al', home: '71', away: '0' }), { name: 'Ann', home: '5', away: '0' }];
  assert.deepEqual(merged(figure, at(renamed)), [renamed, 1, 1], 'a new name never gets the figure typed for the old one');
  assert.deepEqual(merged(row, at(renamed)), [renamed, 1, 1]);
  assert.deepEqual(merged(figure, at({ name: 'Al', home: '5', away: '0' }, {}, 'Renamed')), [{ name: 'Al', home: '5', away: '0' }, 1, 1]);
  assert.deepEqual(merged(at({ name: 'Bea', home: '70', away: '0' }), at({ name: 'Al', home: '5', away: '0' })), [{ name: 'Al', home: '5', away: '0' }, 1, 1]);
  const result = { resultCues: { q1: 'c1' } };
  const five = at({ name: 'Al', home: '5', away: '0' }, result);
  assert.deepEqual(merged({ ...row, ...result }, five, { ...base, ...result })[0], five.cues[0].values, 'a result cue is written whole');

  // A row chosen while the save of something else was out: the second merge of that save keeps it too.
  const sent = at({ name: 'Al', home: '2', away: '0' }, { name: 'Renamed show' });
  const first = mergeTeamShow(base, sent, at({ name: 'Al', home: '5', away: '0' }), AT);
  const again = mergeTeamShow(sent, { ...row, name: 'Renamed show' }, first.doc, AT, [], [], first.textLost, first.connections);
  assert.deepEqual([again.doc.cues[0].values, again.lost], [{ name: 'Bea', home: '71', away: '0' }, []]);
});

test('two people choosing the quiet feed warning: the later start stands and nothing is reported; different times name it', () => {
  const base = show([]);
  const same = mergeTeamShow(base, show([], { feedQuietMs: 60_000, feedQuietSince: 5 }), show([], { feedQuietMs: 60_000, feedQuietSince: 9 }), AT);
  assert.deepEqual([same.doc.feedQuietMs, same.doc.feedQuietSince, same.lost], [60_000, 9, []]);
  const other = mergeTeamShow(base, show([], { feedQuietMs: 30_000, feedQuietSince: 5 }), show([], { feedQuietMs: 60_000, feedQuietSince: 4 }), AT);
  assert.deepEqual([other.doc.feedQuietMs, other.lost], [60_000, ['the quiet feed warning']]);
});

test('the look\'s logo being on merges beside another edit of the look, and theirs stands when both chose (#4758)', () => {
  const never = show([]);
  const base = { ...never, lookLogo: true };
  const beside = mergeTeamShow(base, { ...base, lookLogo: false }, { ...base, lookApplied: true }, AT);
  assert.deepEqual([beside.doc.lookLogo, beside.doc.lookApplied, beside.lost], [false, true, []]);
  const both = mergeTeamShow(never, { ...never, lookLogo: false }, { ...never, lookLogo: true }, AT);
  assert.deepEqual([both.doc.lookLogo, both.lost], [true, ['the look’s logo being on']]);
});

/** What a merge of the three puts over the teammate's version, by name (#4591). */
const over = (base, ours, theirs) => putOver(base, ours, theirs, mergeTeamShow(base, ours, theirs, AT).doc);
const bug = { ...graphic('g', 20), template: { name: 'g', fields: [{ field: 'f0', title: 'Score' }] } };
const rowOf = (id, extra = {}) => ({ id, sourceId: 'g', label: id, values: { f0: '1' }, ...extra });

test("what the merge put over a teammate's version is named as a lost change is (#4591)", () => {
  const base = show([bug], { cues: [rowOf('A'), rowOf('B')] });
  const edit = (change) => ({ ...base, ...change });
  const theirs = edit({ look: { name: 'Night' } });
  const named = (change, saved = theirs) => over(base, edit(change), saved);
  assert.deepEqual(named({ cues: [rowOf('A', { values: { f0: '2' } }), rowOf('B')] }), ['“Score” in the cue “A”']);
  assert.deepEqual(named({ cues: [rowOf('A', { accentColor: '#f00' }), rowOf('B')] }), ['the settings in the cue “A”']);
  assert.deepEqual(named({ cues: [rowOf('A', { note: 'x', label: 'C' }), rowOf('B')] }), ['the name and the note in the cue “C”']);
  assert.deepEqual(named({ cues: [rowOf('B'), rowOf('A')] }), ['the order of the rundown']);
  assert.deepEqual(named({ cues: [rowOf('B')] }), ['the cue “A”'], 'a cue removed here, still there');
  assert.deepEqual(named({ cues: [rowOf('A'), rowOf('B'), rowOf('N')] }), ['the cue “N”'], 'a cue added here, gone there');
  assert.deepEqual(named({ graphics: [{ ...bug, layer: 30 }] }), ['the graphics']);
  assert.deepEqual(named({ graphics: [{ ...bug, template: { ...bug.template, js: 'x' } }] }, edit({ graphics: [{ ...bug, name: 'Bug', template: { ...bug.template, name: 'Bug' } }] })), ['the graphics'], 'beside their rename');
  assert.deepEqual(named({ name: 'Finals' }), ['the name']);
  assert.deepEqual(named({ hostPicks: { g: 'on' } }), ['the production'], 'no raw member name');
  const inFolder = (label) => ({ folders: [{ id: 'f1', name: 'Opening' }], cues: [rowOf('A', { folderId: 'f1', label })] });
  assert.ok(!over(edit(inFolder('A')), edit({ cues: [], folders: [] }), edit(inFolder('X'))).some((n) => n.includes('cue')), 'a cue taken out here and kept for their edit is not ours');
  const pins = (...names) => ({ profile: { v: 1, arrange: {}, pinnedGraphics: names } });
  assert.deepEqual(over(edit(pins('g')), base, edit(pins('g', 'x'))), ['the control panel layout'], 'the last pin here taken out, beside a new one there');
});

test("only this side's own edit counts as put over a teammate's version (#4591)", () => {
  const base = show([bug], { cues: [rowOf('A'), rowOf('B')] });
  const mine = { ...base, cues: [rowOf('A', { values: { f0: '2' } }), rowOf('B')] };
  assert.deepEqual(over(base, mine, { ...mine, name: 'Theirs' }), [], 'both made the same change');
  assert.deepEqual(over(base, base, { ...base, name: 'Theirs' }), []);
  assert.deepEqual(over(base, mine, { ...base, cues: [rowOf('A', { values: { f0: '3' } }), rowOf('B')] }), [], 'theirs stands: that is `lost`');
  assert.deepEqual(over(base, { ...base, publishedAt: AT, updatedAt: AT }, { ...base, name: 'Theirs' }), [], 'bookkeeping');
  const two = show([bug], { folders: [{ id: 'f', name: 'F' }], cues: [rowOf('A', { folderId: 'f' }), rowOf('B', { folderId: 'f' })] });
  assert.deepEqual(over(two, { ...two, name: 'Mine' }, { ...two, cues: [two.cues[0], rowOf('N'), two.cues[1]] }), ['the name'], 'a folder the merge put together is not an edit');
});

test("an edit put back beside a teammate's own, or tidied on the way, is still named (#4591)", () => {
  const base = show([bug], { folders: [{ id: 'f', name: 'F' }], cues: [rowOf('A', { folderId: 'f' })] });
  const bare = show([bug], { cues: [rowOf('A')] });
  assert.deepEqual(over(base, { ...base, cues: [...base.cues, rowOf('N', { folderId: 'f' })] }, bare), ['the cue “N”'], 'the cue comes back without its folder');
  const at = (id) => ({ ...bug, id, name: id, template: { ...bug.template, name: id }, layer: 21 });
  assert.deepEqual(over(bare, { ...bare, graphics: [bug, at('mine')] }, { ...bare, graphics: [bug, at('hers')] }), ['the graphics'], 'on a layer of its own');
  for (const [key, mine, hers, name] of [
    ['datasets', [{ id: 'm' }], [{ id: 'h' }], 'the data tables'],
    ['hostPicks', { m: 'on' }, { h: 'on' }, 'the production'],
    ['ownReaderStops', ['m'], ['h'], 'the stopped Sheet readers'],
  ]) assert.deepEqual(over(bare, { ...bare, [key]: mine }, { ...bare, [key]: hers }), [name], key);
  assert.deepEqual(over(bare, { ...bare, feedQuietMs: 5, feedQuietSince: 9 }, { ...bare, name: 'Hers' }), ['the quiet feed warning'], 'once');
  assert.deepEqual(over(bare, { ...bare, graphics: [{ ...bug, savedAt: 'now', designAt: 'now' }] }, { ...bare, name: 'Hers' }), [], 'a stamp is no edit');
  const stops = { ...bare, ownReaderStops: ['x', 'y'] };
  assert.deepEqual(over(stops, { ...bare, ownReaderStops: ['y'] }, { ...bare, ownReaderStops: ['x', 'y', 'h'] }), ['the stopped Sheet readers'], 'one started here, stopped there again');
  const data = (version) => ({ ...bare, data: { version } });
  assert.deepEqual(over(data('1'), data('2'), { ...data('1'), name: 'Hers' }), ['the production data'], 'a value of the person\'s own, whatever its name');
  const two = show([bug], { datasets: [{ id: 'x' }, { id: 'y' }] });
  assert.deepEqual(over(two, { ...two, datasets: [{ id: 'y' }, { id: 'x' }] }, { ...two, datasets: [{ id: 'x', rows: 1 }, { id: 'y' }] }), ['the data tables'], 'an order');
});

for (const [words, key] of [['goes only when pressed', 'onlyPressed'], ['asks first', 'askFirst']]) test(`a cue that ${words} keeps that beside a teammate's edit of it, whichever side set it`, () => {
  const cue = (extra = {}) => ({ id: 'c', sourceId: 'anna', label: 'Anna', values: {}, ...extra });
  const of = (extra) => show([graphic('anna', 20)], { cues: [cue(extra)] });
  for (const [ours, theirs] of [[{ [key]: true }, { label: 'Theirs' }], [{ label: 'Theirs' }, { [key]: true }]]) {
    const { doc, lost } = mergeTeamShow(of(), of(ours), of(theirs), AT);
    assert.deepEqual([doc.cues[0][key], doc.cues[0].label, lost], [true, 'Theirs', []]);
  }
});
