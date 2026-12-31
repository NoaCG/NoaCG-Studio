// guards: src/control/pinChips.ts
//
// THE PIN STRIP'S CHIPS (docs/work-specs/show-control-surfaces/spec.md AC-1, AC-2, D2, D3): which
// presses each pinned cue or folder offers, its name and on-air state read from the rundown as it
// stands, and the greyed chip of a gone target. The presses themselves are the rundown's own paths,
// proved in e2e/dashboard-operator-walk.spec.ts and e2e/playout-folders.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';

const { cardPlays, pinnedCues, pinChips, pinState, playedCues, folderPlayRefusal, CUE_GONE, FOLDER_GONE, FOLDER_UP, PLAY_UP, TAKE_NOT_ANSWERED, TAKE_STILL_OUT } = await import('../src/control/pinChips.ts');

const cues = [
  { id: 'sponsor', sourceId: 'g-sponsor', label: 'Sponsor', values: {} },
  { id: 'clip', sourceId: 'p-clip', label: 'Opener clip', values: {}, source: 'server' },
  { id: 'osc', sourceId: '', label: 'Lights', values: {}, source: 'osc' },
];
const folders = [
  { id: 'all', name: 'Results', mode: 'together' },
  { id: 'run', name: 'Clips', mode: 'through' },
  { id: 'one', name: 'Straps', mode: 'manual' },
  { id: 'new', name: 'From a newer build', mode: 'carousel' },
];
const input = (over = {}) => ({
  cues,
  folders,
  isGraphic: (c) => !c.source,
  cueOnAir: (c) => c.id === 'sponsor',
  folderOnAir: (f) => f.id === 'all',
  folderOwesOut: () => false,
  mayBeUp: () => false,
  playRefusal: () => null,
  folderRefusal: () => null,
  ...over,
});
const shape = (chips) => chips.map((c) => `${c.kind}:${c.name}|${c.play ? 'play' : ''}|${c.out ? 'out' : ''}|${c.live ? 'live' : ''}|${c.gone ?? ''}|${c.refused ?? ''}`);

test('a graphic cue offers Play and Out; a server or OSC cue offers Play only; in pin order with current names', () => {
  const chips = pinChips([{ kind: 'cue', id: 'osc' }, { kind: 'cue', id: 'sponsor' }, { kind: 'cue', id: 'clip' }], input());
  assert.deepEqual(shape(chips), ['cue:Lights|play||||', 'cue:Sponsor|play|out|live||', 'cue:Opener clip|play||||']);
  assert.deepEqual(chips.map((c) => c.id), ['osc', 'sponsor', 'clip']);
});

test('All together and Play through folders offer Play and Out; One by one, and a mode this build does not know, Out only', () => {
  const chips = pinChips(folders.map((f) => ({ kind: 'folder', id: f.id })), input());
  assert.deepEqual(shape(chips), ['folder:Results|play|out|live||', 'folder:Clips|play|out|||', 'folder:Straps||out|||', 'folder:From a newer build||out|||']);
});

test('a gone cue or folder is greyed with its reason and offers nothing to send (D3)', () => {
  const chips = pinChips([{ kind: 'cue', id: 'deleted' }, { kind: 'folder', id: 'removed' }], input());
  assert.deepEqual(shape(chips), [`cue:${CUE_GONE}||||${CUE_GONE}|`, `folder:${FOLDER_GONE}||||${FOLDER_GONE}|`]);
  assert.equal(CUE_GONE, 'This cue was deleted');
});

test('a refused Play is said on the chip, and its Out stays offered', () => {
  const [chip] = pinChips([{ kind: 'cue', id: 'sponsor' }], input({ playRefusal: () => 'NoaCG Bridge is not connected.' }));
  assert.equal(chip.refused, 'NoaCG Bridge is not connected.');
  assert.ok(chip.play && chip.out);
});

test('a cue and a folder sharing an id resolve each to its own kind', () => {
  const chips = pinChips([{ kind: 'folder', id: 'sponsor' }, { kind: 'cue', id: 'sponsor' }], input());
  assert.deepEqual(chips.map((c) => c.name), [FOLDER_GONE, 'Sponsor']);
});

test('a folder whose Take would be refused says so on its Play; a One by one folder is never asked', () => {
  const asked = [];
  const chips = pinChips([{ kind: 'folder', id: 'all' }, { kind: 'folder', id: 'one' }], input({ folderRefusal: (f) => (asked.push(f.id), 'This folder has no cues yet.') }));
  assert.deepEqual(chips.map((c) => c.refused), ['This folder has no cues yet.', null]);
  assert.deepEqual(asked, ['all']);
  assert.ok(chips[0].out, 'its Out stays offered');
});

test('a folder\'s Play is refused while any of it is up, so a second press never sends it all again; then for no cues, its Take, and a server cue with NoaCG Bridge down', () => {
  const f = (over = {}) => folderPlayRefusal({ up: false, members: 3, takeBlocked: null, serverMembers: false, serverDown: false, ...over });
  assert.equal(f(), null);
  assert.equal(f({ up: true, takeBlocked: 'x' }), FOLDER_UP);
  assert.equal(f({ members: 0 }), 'This folder has no cues yet.');
  assert.equal(f({ takeBlocked: 'Strap B and Strap C both air on layer 21.' }), 'Strap B and Strap C both air on layer 21.');
  assert.equal(f({ serverMembers: true, serverDown: true }), 'NoaCG Bridge is not connected.');
  assert.equal(f({ serverMembers: false, serverDown: true }), null);
});

test('a folder that owes its OSC cues\' On Out messages keeps its Out ready while nothing of it is on air', () => {
  const [owing, idle] = pinChips([{ kind: 'folder', id: 'one' }, { kind: 'folder', id: 'run' }], input({ folderOwesOut: (f) => f.id === 'one' }));
  assert.deepEqual([owing.live, owing.outReady], [false, true], 'not on air, and Out still sends what it owes');
  assert.deepEqual([idle.live, idle.outReady], [false, false]);
  const [onAir] = pinChips([{ kind: 'folder', id: 'all' }], input());
  assert.equal(onAir.outReady, true);
  const [cue] = pinChips([{ kind: 'cue', id: 'sponsor' }], input());
  assert.equal(cue.outReady, true, 'a cue\'s Out is ready while it is on air');
});

// ── The live card's Play and the one Pin (#4685) ──

const halves = [
  { id: 'h1', label: 'First half', values: {} },
  { id: 'h2', label: 'Second half', values: {} },
  { id: 'h3', label: 'Overtime', values: {} },
];
const pin = (id, kind = 'cue') => ({ kind, id });

test('a card plays its pinned cues in pin order, else its only cue, and never guesses among several', () => {
  const ids = (cues, pins) => playedCues(cues, pins).map((c) => c.id);
  assert.deepEqual(ids(halves, [pin('h3'), pin('x'), pin('h1'), pin('h2', 'folder')]), ['h3', 'h1']);
  assert.deepEqual(ids(halves, [pin('x')]), []);
  assert.deepEqual(ids([halves[1]], []), ['h2']);
  assert.deepEqual(ids([], []), []);
});

test('a Play is greyed while its own cue is up or a Take of the graphic is out, never for another cue that is up', () => {
  const refused = (now) => cardPlays(halves.slice(0, 2), { several: true, up: null, out: undefined, refusal: () => null, ...now }).map((p) => p.refused);
  assert.deepEqual(refused({}), [null, null]);
  assert.deepEqual(refused({ up: 'h1' }), [PLAY_UP, null]);
  assert.deepEqual(refused({ out: 'sending' }), [TAKE_STILL_OUT, TAKE_STILL_OUT]);
  assert.deepEqual(refused({ up: 'h1', out: 'unanswered' }), [PLAY_UP, TAKE_NOT_ANSWERED]);
  assert.deepEqual(refused({ refusal: (c) => (c.id === 'h2' ? 'Offline.' : null) }), [null, 'Offline.']);
});

test('a Play names its cue whenever the graphic has several, also when only one of them is pinned', () => {
  const now = { several: true, up: null, out: undefined, refusal: () => null };
  assert.deepEqual(cardPlays([halves[0]], { ...now, several: false }).map((p) => p.name), [null]);
  assert.deepEqual(cardPlays([halves[0]], { ...now, up: 'h2' }).map((p) => p.name), ['First half']);
  assert.deepEqual(cardPlays(halves.slice(0, 2), now).map((p) => p.name), ['First half', 'Second half']);
});

test('a cue is marked pinned by its own pin, or by its graphic\'s where none of the graphic\'s cues has one', () => {
  const own = [...halves, { id: 'clip', label: 'Clip', values: {}, source: 'server' }];
  const marked = (pins, graphics = []) => [...pinnedCues(own, pins, graphics, (c) => (c.source ? null : 'Score'))].sort();
  assert.deepEqual(marked([]), []);
  assert.deepEqual(marked([pin('h1'), pin('clip')]), ['clip', 'h1']);
  assert.deepEqual(marked([], ['Score']), ['h1', 'h2', 'h3']);
  assert.deepEqual(marked([pin('h2')], ['Score']), ['h2']);
  assert.deepEqual(marked([pin('clip')], ['Score']), ['clip', 'h1', 'h2', 'h3']);
  // A pin of a deleted cue, or of a folder, is not one of the graphic's cues.
  assert.deepEqual(marked([pin('deleted'), pin('h1', 'folder')], ['Score']), ['h1', 'h2', 'h3']);
});

test('a chip says what is known: on air only for what surely airs, off air only when every cue is heard', () => {
  const m = (over = {}) => ({ up: false, known: true, ...over });
  const state = (members, live = members.some((x) => x.up)) => pinState({ live, gone: null }, members).words;
  assert.equal(state([m({ up: true })]), 'On air');
  assert.equal(state([m()]), 'Off air');
  assert.equal(state([m({ up: true, known: false })]), 'Last heard on air');
  assert.equal(state([m(), m({ known: false })]), 'Checking what is on air');
  // A page with no Bridge cannot say of a clip that another computer may be playing.
  assert.equal(state([m(), m({ known: false, unheard: true })]), 'Not known on this computer');
  // Up, and no viewer sees it for certain.
  assert.equal(state([m({ up: true, held: 'local' })]), 'Up, not live');
  assert.equal(state([m({ up: true, held: 'offProgram' })]), 'Scene not on program');
  assert.equal(state([m({ up: true, held: 'local' }), m({ up: true, held: 'unsure' })]), 'May be on air');
  assert.equal(state([m({ up: true, held: 'local' }), m({ up: true })]), 'On air', 'a clip airs beside a graphic that is not published');
  // On its way, or never answered.
  assert.equal(state([m({ taking: 'sending' })]), 'Sending');
  assert.equal(state([m()], true), 'Sending', "a folder's Take with nothing up yet");
  assert.equal(state([m({ taking: 'unanswered', known: false })]), 'Not answered yet');
  assert.equal(pinState({ live: false, gone: CUE_GONE }, []), null);
});

test('a folder\'s chip says what its row says: how much of it is on air, an owed Out, a Take that missed', () => {
  const m = (over = {}) => ({ up: false, known: true, ...over });
  const state = (members, folder, live = false) => { const s = pinState({ live, gone: null }, members, { part: null, owed: false, missed: false, ...folder }); return [s.kind, s.short, s.words]; };
  assert.deepEqual(state([m({ up: true }), m()], { part: '1 of 2' }), ['air', '1 of 2', '1 of 2 on air']);
  assert.deepEqual(state([m({ up: true })], { owed: true }), ['air', 'On air', 'On air']);
  assert.deepEqual(state([m()], { owed: true, missed: true }), ['up', 'Out owed', 'Its Out message is owed']);
  assert.deepEqual(state([m()], { missed: true }), ['off', 'Not taken', 'Its last Take did not put all of it on air']);
  assert.equal(state([m({ known: false })], { missed: true })[1], 'Checking');
  assert.equal(state([m()], { owed: true }, true)[1], 'Sending');
});

test('a pinned cue or folder whose Take may be on air keeps its Out ready, and is not said to be on air (#5078)', () => {
  const inDoubt = (of) => of.some((c) => c.id === 'sponsor');
  const all = cues.map((c) => (c.id === 'sponsor' ? { ...c, folderId: 'one' } : c));
  const chips = pinChips([{ kind: 'cue', id: 'sponsor' }, { kind: 'folder', id: 'one' }, { kind: 'folder', id: 'run' }], input({ cues: all, cueOnAir: () => false, mayBeUp: inDoubt }));
  assert.deepEqual(chips.map((c) => [c.outReady, c.live]), [[true, false], [true, false], [false, false]]);
});
