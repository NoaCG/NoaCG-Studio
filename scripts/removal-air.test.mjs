// guards: src/control/removalAir.ts
//
// WHAT A DELETE TAKES OFF AIR, AND WHAT IT ASKS (issue #4924). The page's half, its question and the order
// of the Outs, is e2e/delete-on-air.spec.ts and e2e/configured/delete-on-air.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { answerStands, askedOf, mayWrite, removalLeaves, removalQuestion, stillUp } = await import('../src/control/removalAir.ts');

const cue = (id, sourceId, label = id, extra = {}) => ({ id, sourceId, label, values: {}, ...extra });
const clip = (id, adapter = 'casparcg') => ({ id, adapter, kind: 'media', name: id.toUpperCase(), layer: 10 });
const slot = (layer = 10) => ({ adapter: 'casparcg', channel: 1, layer });

/** Strap has two cues, Bug one; a clip and an OGraf graphic play on a server. All published, nothing up. */
const air = (over = {}) => ({
  cues: [cue('anna', 'strap', 'Anna'), cue('ben', 'strap', 'Ben'), cue('bug', 'bug', 'Logo'), cue('c-clip', 'clip', 'Intro', { source: 'playout' }), cue('c-og', 'og', 'Table', { source: 'playout' })],
  items: [clip('clip'), { ...clip('og', 'ograf'), kind: 'ograf' }],
  graphicNames: new Map([['strap', 'Strap'], ['bug', 'Bug']]),
  liveCue: {},
  onAir: {},
  takingGraphic: () => undefined,
  takingCue: () => false,
  known: true,
  published: true,
  practice: false,
  ...over,
});
const del = (...cueIds) => ({ cueIds });
const said = (removal, state) => removalLeaves(removal, state).map((l) => `${l.how} ${l.name}`);
const ask = (removal, state, more = {}) => ({ ...removal, showId: 's', leaves: askedOf(removalLeaves(removal, state)), ...more });

test('a delete that takes nothing off air asks nothing', () => {
  assert.deepEqual(said(del('anna', 'ben', 'bug', 'c-clip', 'c-og'), air()), []);
  // Another graphic is up, and this one is not.
  assert.deepEqual(said(del('bug'), air({ liveCue: { Strap: 'anna' } })), []);
});

test('a graphic goes off with the cue that is up, or with its last cue (#5007)', () => {
  const up = air({ liveCue: { Strap: 'anna' } });
  assert.deepEqual(said(del('anna'), up), ['air Anna'], 'Ben stays, and nothing would show that Anna is up');
  assert.equal(removalLeaves(del('anna'), up)[0].row, 'anna');
  assert.deepEqual(said(del('ben'), up), [], 'the strap stays up for Anna');
  assert.deepEqual(said(del('anna', 'bug'), up), ['air Anna']);
  assert.deepEqual(said(del('anna'), air({ liveCue: { Strap: 'anna' }, published: false })), ['quiet Anna']);
  assert.deepEqual(said(del('anna'), air({ liveCue: { Strap: 'anna' }, known: false })), ['air Anna'], 'what it last heard counts');
  assert.deepEqual(said(del('anna', 'ben'), up), ['air Anna']);
  assert.deepEqual(said({ cueIds: [], sourceId: 'strap' }, up), ['air Anna']);
});

test('the layer decides, not a row: the cue that is up may be deleted already', () => {
  const state = air({ liveCue: { Strap: 'anna' } });
  state.cues = state.cues.filter((c) => c.id !== 'anna');
  assert.deepEqual(said(del('ben'), state), ['air Strap']);
});

test('a graphic whose Take is on its way, or was never answered, may be on air', () => {
  for (const out of ['sending', 'unanswered']) {
    assert.deepEqual(said(del('bug'), air({ takingGraphic: (g) => (g === 'Bug' ? out : undefined) })), ['maybe Logo']);
  }
});

test('of a graphic that keeps a cue, a Take counts for the cue it is of', () => {
  const state = air({ takingGraphic: (g) => (g === 'Strap' ? 'unanswered' : undefined), takingCue: (id) => id === 'anna' });
  assert.deepEqual(said(del('anna'), state), ['maybe Anna']);
  assert.deepEqual(said(del('ben'), state), []);
  assert.deepEqual(said(del('anna', 'ben'), state), ['maybe Anna']);
  // Ben is up and stays, whatever became of Anna: the answer to one question does not hold for the other.
  assert.equal(answerStands(ask(del('anna'), state), removalLeaves(del('anna'), air({ liveCue: { Strap: 'ben' } })), air().cues), true);
  assert.deepEqual(stillUp(del('anna'), air({ liveCue: { Strap: 'ben' } })), []);
});

test('a page that cannot read what is on air says so, for a graphic that would lose its last cue', () => {
  const blind = air({ known: false });
  assert.deepEqual(said(del('bug'), blind), ['unseen Logo']);
  assert.deepEqual(said(del('anna'), blind), []);
  // What it last heard still counts as up.
  assert.deepEqual(said(del('bug'), air({ known: false, liveCue: { Bug: 'bug' } })), ['air Logo']);
  assert.deepEqual(said(del('bug'), air({ known: false, published: false })), []);
});

test('not published, a graphic goes off without a question, and a server clip still asks', () => {
  const local = air({ published: false, liveCue: { Bug: 'bug' }, onAir: { clip: { cueId: 'c-clip', slot: slot() } } });
  assert.deepEqual(said(del('bug', 'c-clip'), local), ['quiet Logo', 'air Intro']);
  assert.deepEqual(askedOf(removalLeaves(del('bug'), local)), []);
});

test('a server cue: up, on its way, not confirmed, and up in a scene nobody sees', () => {
  const live = (extra) => air({ onAir: { clip: { cueId: 'c-clip', slot: slot(), ...extra } } });
  assert.deepEqual(said(del('c-clip'), live()), ['air Intro']);
  assert.deepEqual(said(del('c-clip'), live({ offProgram: true })), ['hidden Intro']);
  assert.deepEqual(askedOf(removalLeaves(del('c-clip'), live({ offProgram: true }))), []);
  assert.deepEqual(said(del('c-clip'), air({ takingCue: (id) => id === 'c-clip' })), ['maybe Intro']);
  for (const state of ['loaded', 'unconfirmed']) {
    assert.deepEqual(said(del('c-og'), air({ onAir: { og: { cueId: 'c-og', slot: slot(), ograf: { state } } } })), ['maybe Table']);
  }
});

test('a practice asks nothing and still takes off what is up', () => {
  const state = air({ practice: true, liveCue: { Bug: 'bug' }, onAir: { clip: { cueId: 'c-clip', slot: slot() } } });
  assert.deepEqual(said(del('bug', 'c-clip'), state), ['quiet Logo', 'quiet Intro']);
});

test('an answer stands only for what the question named', () => {
  const was = air({ liveCue: { Bug: 'bug' } });
  const all = del('anna', 'ben', 'bug');
  const asked = ask(all, was);
  const stands = (state) => answerStands(asked, removalLeaves(all, state), state.cues);
  assert.equal(stands(was), true);
  assert.equal(stands(air()), true, 'it went off meanwhile');
  assert.equal(stands(air({ liveCue: { Bug: 'bug', Strap: 'ben' } })), false, 'the strap came on meanwhile');
  // Asked as "stays up if it is", and now known to be up: its Out would go, which was not said.
  const blind = ask(del('bug'), air({ known: false }));
  assert.equal(answerStands(blind, removalLeaves(del('bug'), was), was.cues), false);
  // After a missed Out it may read either way, and only what the question named is covered.
  const missed = ask(del('anna', 'ben', 'bug'), was, { missed: true });
  assert.equal(answerStands(missed, removalLeaves(all, air({ takingGraphic: (g) => (g === 'Bug' ? 'unanswered' : undefined) })), was.cues), true);
  assert.equal(answerStands(missed, removalLeaves(all, air({ liveCue: { Bug: 'bug', Strap: 'ben' } })), was.cues), false, 'the strap was taken again');
  // A colleague added a cue to the graphic being removed.
  const whole = { cueIds: ['anna', 'ben'], sourceId: 'strap' };
  const up = air({ liveCue: { Strap: 'anna' } });
  const grown = { ...up, cues: [...up.cues, cue('cleo', 'strap', 'Cleo')] };
  assert.equal(answerStands(ask(whole, up), removalLeaves(whole, up), up.cues), true);
  assert.equal(answerStands(ask(whole, up), removalLeaves(whole, grown), grown.cues), false);
});

test('after the Outs, a Take pressed meanwhile is still up, answered or not', () => {
  for (const state of ['sending', 'unanswered']) assert.equal(stillUp(del('bug'), air({ takingGraphic: () => state })).length, 1);
  assert.equal(stillUp(del('bug'), air({ liveCue: { Bug: 'bug' } })).length, 1);
  assert.equal(stillUp(del('c-clip'), air({ takingCue: () => true })).length, 1);
  assert.deepEqual(stillUp(del('bug'), air({ known: false })), []);
});

test('after a missed Out the answer also covers what the page could not see', () => {
  const both = { cueIds: ['anna', 'ben', 'bug'] };
  const offline = air({ liveCue: { Strap: 'anna' }, known: false });
  const leaves = removalLeaves(both, offline);
  assert.deepEqual(said(both, offline), ['air Anna', 'unseen Logo']);
  const ask = { ...both, showId: 's', leaves, missed: true };
  assert.equal(answerStands(ask, leaves, offline.cues), true);
  assert.equal(mayWrite(both, offline, { leaves, missed: true }), true);
  assert.equal(answerStands({ ...ask, leaves: leaves.slice(0, 1) }, leaves, offline.cues), false);
  assert.equal(removalQuestion(ask), 'Out did not go through. “Anna” may still be on air. NoaCG cannot see what is on air now. If “Logo” is up, it stays up. Remove 3 cues anyway?');
  // Seen on air by then, it is asked about first: no Out was ever sent for it.
  const back = air({ liveCue: { Strap: 'anna', Bug: 'bug' } });
  assert.deepEqual(said(both, back), ['air Anna', 'air Logo']);
  assert.equal(answerStands(ask, removalLeaves(both, back), back.cues), false);
  assert.equal(mayWrite(both, back, { leaves, missed: true }), false);
  // Seen, and not up.
  assert.equal(mayWrite(both, air({ liveCue: { Strap: 'anna' } }), { leaves, missed: true }), true);
});

test('a delete that waited for a save is judged again as it is written', () => {
  const up = air({ liveCue: { Strap: 'anna' } });
  const none = { leaves: [] };
  assert.equal(mayWrite(del('ben'), up, none), true);
  // The graphic's other cue went meanwhile, so this one is its last.
  assert.equal(mayWrite(del('ben'), { ...up, cues: up.cues.filter((c) => c.id !== 'anna') }, none), false);
  // It was off, and its row was taken while the delete waited.
  assert.equal(mayWrite(del('bug'), air({ liveCue: { Bug: 'bug' } }), none), false);
  // On air again after its Out.
  const bug = air({ liveCue: { Bug: 'bug' } });
  assert.equal(mayWrite(del('bug'), bug, { leaves: removalLeaves(del('bug'), bug) }), false);
  // Answered for: what cannot be seen, what was missed, and what no viewer sees once its Out was sent.
  const blind = air({ known: false });
  assert.equal(mayWrite(del('bug'), blind, { leaves: removalLeaves(del('bug'), blind) }), true);
  assert.equal(mayWrite(del('bug'), bug, { leaves: removalLeaves(del('bug'), bug), missed: true }), true);
  const local = air({ published: false, liveCue: { Bug: 'bug' } });
  assert.equal(mayWrite(del('bug'), local, none), false, 'its Out was not sent yet');
  assert.equal(mayWrite(del('bug'), local, { leaves: removalLeaves(del('bug'), local) }), true);
});

test('the question names what goes, in few words', () => {
  const up = air({ liveCue: { Bug: 'bug', Strap: 'anna' }, onAir: { clip: { cueId: 'c-clip', slot: slot() } } });
  assert.equal(removalQuestion(ask(del('bug'), up)), '“Logo” is on air. Take it off air and remove it?');
  assert.equal(removalQuestion(ask(del('bug', 'c-clip'), up)), '“Logo” and “Intro” are on air. Take them off air and remove 2 cues?');
  assert.equal(removalQuestion(ask({ cueIds: ['anna', 'ben'], sourceId: 'strap' }, up), { graphic: 'Strap' }), '“Anna” is on air. Take it off air and remove “Strap” and its 2 cues?');
  assert.equal(removalQuestion(ask(del('bug'), up), { pictures: 3 }), '“Logo” is on air. Take it off air and remove it with 3 pictures?');
  assert.equal(removalQuestion(ask(del('bug'), air({ known: false }))), 'NoaCG cannot see what is on air now. If “Logo” is up, it stays up. Remove it?');
  assert.equal(removalQuestion(ask(del('bug'), up, { missed: true })), 'Out did not go through. “Logo” may still be on air. Remove it anyway?');
  assert.equal(removalQuestion({ cueIds: ['anna', 'ben'], sourceId: 'strap', showId: 's', leaves: [] }, { graphic: 'Strap' }), 'Remove “Strap” and its 2 cues?');
  const four = ['a', 'b', 'c', 'd'].map((name) => ({ how: 'air', name }));
  assert.equal(removalQuestion({ cueIds: ['1', '2', '3', '4'], showId: 's', leaves: four }), '“a”, “b” and 2 more are on air. Take them off air and remove 4 cues?');
  const long = removalQuestion({ cueIds: ['1'], showId: 's', leaves: [{ how: 'air', name: 'Professor Maximiliana Featherstonehaugh-Cholmondeley' }] });
  assert.ok(long.length < 80, long);
});
