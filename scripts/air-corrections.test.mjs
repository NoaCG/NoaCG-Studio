// guards: src/control/airCorrections.ts
//
// ANOTHER PAGE'S CORRECTION HEARD ON AIR BEFORE ITS SAVE (#3990): which fields an Update keeps as
// they are on air, and what ends that. The Update around it is scripts/graphic-verbs.test.mjs's.

import test from 'node:test';
import assert from 'node:assert/strict';

const { createAirCorrections, CORRECTION_KEPT_MS } = await import('../src/control/airCorrections.ts');

/** One graphic, Strap, airing cue c1 as this page holds it. */
function rig() {
  const at = { live: 'c1', aired: { f0: 'Older', f1: 'Host' }, saved: { f0: 'Older', f1: 'Host' }, draft: null, now: 0 };
  const corrections = createAirCorrections({
    liveCue: () => at.live,
    aired: () => at.aired,
    values: (cue) => (cue === 'c1' ? { ...at.saved, ...at.draft } : undefined),
    saved: (cue) => (cue === 'c1' ? at.saved : undefined),
    now: () => at.now,
  });
  /** Another page's Update, Take or press: heard, then applied to air's record. */
  const hear = (figures) => {
    corrections.heard('Strap', figures);
    at.aired = { ...at.aired, ...figures };
  };
  const type = (values) => {
    at.draft = { ...at.saved, ...at.draft, ...values };
    corrections.typing({ cueId: 'c1', values: at.draft });
  };
  /** The draft saved, then this page's whole value set sent: an Update keeps what is held. */
  const update = () => {
    if (at.draft) save(at.draft);
    const { kept } = corrections.held('Strap', 'c1');
    const figures = { ...at.saved, ...kept };
    corrections.sent('Strap', 'c1', figures);
    at.aired = { ...at.aired, ...figures };
    return figures.f0;
  };
  /** A Re-take here, which keeps nothing. */
  const retake = () => {
    corrections.sent('Strap', 'c1', at.saved);
    at.aired = { ...at.aired, ...at.saved };
  };
  /** The cue's record as this page now has it. */
  const save = (values) => {
    at.saved = { ...at.saved, ...values };
    at.draft = null;
    corrections.typing(null);
    corrections.read();
  };
  const held = (cue = 'c1') => corrections.held('Strap', cue);
  /** Typed and pressed, applied here first as the page does, and the server refused it: `during`
   *  runs before the answer. */
  const refused = (during = () => {}) => {
    save(at.draft ?? {});
    const undo = corrections.sent('Strap', 'c1', at.saved);
    at.aired = { ...at.aired, ...at.saved };
    during();
    undo();
  };
  return { at, refused, hear, type, save, update, retake, held, kept: (cue) => held(cue).kept };
}

test('a corrected field is kept as it is on air, and only that field', () => {
  const r = rig();
  assert.deepEqual(r.kept(), {});
  r.hear({ f0: 'Corrected', f1: 'Host' });
  assert.deepEqual(r.kept(), { f0: 'Corrected' });
  assert.deepEqual(r.kept('c2'), {}, 'another cue is not corrected');
  assert.equal(r.update(), 'Corrected');
  assert.equal(r.update(), 'Corrected', 'pressed twice');
});

test('a save older than what is on air does not end it: a second correction, or text saved half typed', () => {
  const twice = rig();
  twice.hear({ f0: 'First' });
  twice.hear({ f0: 'Second' });
  twice.save({ f0: 'First' });
  assert.equal(twice.update(), 'Second');
  const slow = rig();
  slow.save({ f0: 'Correc' });
  slow.hear({ f0: 'Corrected' });
  assert.equal(slow.update(), 'Corrected');
  const back = rig();
  for (const f0 of ['First', 'Second', 'First']) back.hear({ f0 });
  assert.equal(back.update(), 'First', 'the other page went back to its first correction');
});

test('once the save arrived, a later save and typing are what goes out', () => {
  const r = rig();
  r.hear({ f0: 'Corrected' });
  r.save({ f0: 'Corrected' });
  assert.deepEqual(r.kept(), {});
  r.save({ f0: 'Next' });
  assert.equal(r.update(), 'Next');
  r.type({ f0: 'Older' });
  assert.equal(r.update(), 'Older', 'the older text typed whole');
});

test('another page re-sending its older copy is not a correction: this page\'s newer text goes back on air', () => {
  const r = rig();
  r.type({ f0: 'First' });
  r.update();
  r.type({ f0: 'Mine' });
  r.update();
  for (const stale of ['Older', 'Older', 'First']) {
    r.hear({ f0: stale });
    assert.equal(r.update(), 'Mine', stale);
  }
  r.hear({ f0: 'Older' });
  r.hear({ f0: 'Theirs' });
  assert.equal(r.update(), 'Theirs', 'a new text after it is');
});

test('this page re-sending its own older copy does not make the correction older', () => {
  const r = rig();
  r.hear({ f0: 'Corrected' });
  r.retake();
  r.hear({ f0: 'Corrected' });
  assert.equal(r.update(), 'Corrected');
});

test('typing in the field makes it this page\'s again, typing in another does not', () => {
  const r = rig();
  r.hear({ f0: 'Corrected' });
  r.type({ f1: 'Guest' });
  assert.deepEqual(r.kept(), { f0: 'Corrected' });
  r.type({ f0: 'Olde' });
  r.type({ f0: 'Older' });
  assert.equal(r.update(), 'Older');
  const unsent = rig();
  unsent.type({ f0: 'Mine' });
  unsent.hear({ f0: 'Corrected' });
  assert.equal(unsent.update(), 'Mine', 'typed before the correction came and not sent');
});

test('a save that never arrives holds this page\'s text back for a bounded time, and the lapse is said', () => {
  const r = rig();
  r.hear({ f0: 'Corrected' });
  r.at.now = CORRECTION_KEPT_MS - 1;
  assert.deepEqual(r.held(), { kept: { f0: 'Corrected' }, lapsed: false });
  r.at.now = CORRECTION_KEPT_MS;
  assert.deepEqual(r.held(), { kept: {}, lapsed: true });
  assert.equal(r.update(), 'Older');
  assert.deepEqual(r.held(), { kept: {}, lapsed: false });
});

test('another cue on the layer, or a graphic taken off, keeps nothing', () => {
  const r = rig();
  r.hear({ f0: 'Corrected' });
  r.at.live = 'c2';
  assert.deepEqual(r.kept(), {});
  r.at.live = null;
  r.hear({ f0: 'x' });
  assert.deepEqual(r.kept(), {});
});

test('an older copy that was never on air is not a correction either', () => {
  const r = rig();
  r.at.live = null;
  r.at.aired = {};
  r.at.saved = { f0: 'Draft', f1: 'Host' };
  r.type({ f0: 'Final' });
  r.save({ f0: 'Final' });
  r.retake();
  r.at.live = 'c1';
  r.hear({ f0: 'Draft' });
  assert.equal(r.update(), 'Final');
});

test('figures that change nothing on air correct nothing', () => {
  const r = rig();
  r.save({ f0: 'Prepared elsewhere' });
  r.hear({ f0: 'Older', f1: 'Guest' });
  assert.deepEqual(r.kept(), { f1: 'Guest' });
});

test('text put back by Undo and sent is this page\'s newest', () => {
  const r = rig();
  r.type({ f0: 'Wrong' });
  r.update();
  r.save({ f0: 'Older' });
  r.update();
  r.hear({ f0: 'Wrong' });
  assert.equal(r.update(), 'Older');
});

test('an Update that did not land leaves its text unsent, whether the correction came before or after the answer', () => {
  const after = rig();
  after.type({ f0: 'Mine' });
  after.refused();
  after.hear({ f0: 'Corrected' });
  assert.equal(after.update(), 'Mine');
  const before = rig();
  before.type({ f0: 'Mine' });
  before.refused(() => before.hear({ f0: 'Corrected' }));
  assert.equal(before.update(), 'Mine');
  // Landed after all, by another page's hand: from then on its corrections are held again.
  const landed = rig();
  landed.type({ f0: 'Mine' });
  landed.refused();
  landed.hear({ f0: 'Mine' });
  landed.hear({ f0: 'Corrected' });
  assert.equal(landed.update(), 'Corrected');
});

test('text typed here and put on air by another page is sent: its corrections are held', () => {
  const r = rig();
  r.type({ f0: 'Mine' });
  r.save({ f0: 'Mine' });
  r.at.aired = { f0: 'Mine', f1: 'Host' };
  r.hear({ f0: 'Corrected' });
  r.hear({ f0: 'Corrected again' });
  assert.equal(r.update(), 'Corrected again');
});
