// guards: src/control/airCorrections.ts
//
// ANOTHER PAGE'S CORRECTION HEARD ON AIR BEFORE ITS SAVE (#3990): which fields an Update keeps as
// they are on air, and what ends that. The Update around it is scripts/graphic-verbs.test.mjs's.

import test from 'node:test';
import assert from 'node:assert/strict';

const { createAirCorrections, CORRECTION_KEPT_MS, COUNTING_KEEPS_MS, COUNT_PROOF_MS, TYPING_PAUSE_MS } = await import('../src/control/airCorrections.ts');

/** One graphic, Strap, airing cue c1 as this page holds it. */
function rig() {
  const at = { live: 'c1', aired: { f0: 'Older', f1: 'Host' }, saved: { f0: 'Older', f1: 'Host' }, draft: null, now: 0 };
  const corrections = createAirCorrections({
    liveCue: () => at.live,
    aired: (_graphic, key) => at.aired[key],
    shown: (cue, key) => (cue === 'c1' ? { ...at.saved, ...at.draft }[key] : undefined),
    saved: (cue) => (cue === 'c1' ? at.saved : undefined),
    now: () => at.now,
  });
  /** Another page's Update, Take or press: heard, then applied to air's record. */
  const hear = (figures, alone, counts) => {
    corrections.heard('Strap', 'c1', figures, alone ? Object.keys(figures) : [], counts ? Object.keys(figures) : []);
    at.live = 'c1';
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
  /** This page's own copy sent whole, nothing kept. */
  const retake = () => {
    corrections.sent('Strap', 'c1', at.saved);
    at.aired = { ...at.aired, ...at.saved };
  };
  /** The cue's record as this page now has it. */
  const save = (values) => {
    at.saved = { ...at.saved, ...values };
    at.draft = null;
    corrections.typing(null);
    corrections.read([{ id: 'c1', values: at.saved }]);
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
  const out = () => void (at.live = null);
  corrections.read([{ id: 'c1', values: at.saved }]);
  return { corrections, at, out, edited: (keys) => corrections.edited('c1', keys), take: (cue, figures, moved) => corrections.sent('Strap', cue, figures, moved), refused, hear, type, save, update, retake, held, kept: (cue) => held(cue).kept };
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
  assert.deepEqual(r.held(), { kept: { f0: 'Corrected' }, lapsed: false, keys: ['f0'] });
  r.at.now = CORRECTION_KEPT_MS;
  assert.deepEqual(r.held(), { kept: {}, lapsed: true, keys: ['f0'] });
  assert.equal(r.update(), 'Older');
  assert.deepEqual(r.held(), { kept: {}, lapsed: false, keys: [] });
});

test('another cue on the layer keeps nothing', () => {
  const r = rig();
  r.hear({ f0: 'Corrected' });
  r.at.live = 'c2';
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

test('a figure moved alone is on purpose, back to an earlier value too (#3998)', () => {
  const r = rig();
  r.save({ f0: '1' });
  r.at.aired = { f0: '1', f1: 'Host' };
  r.hear({ f0: '2' }, true);
  r.save({ f0: '2' });
  r.hear({ f0: '1' }, true);
  assert.equal(r.update(), '1');
});

test('a corrected cue another page takes fresh is held, one that page holds an older copy of is not (#3998)', () => {
  const r = rig();
  r.out();
  r.at.aired = {};
  r.hear({ f0: 'Corrected', f1: 'Host' });
  assert.equal(r.update(), 'Corrected');
  const prepared = rig();
  prepared.out();
  prepared.type({ f0: 'Mine' });
  prepared.save({ f0: 'Mine' });
  prepared.hear({ f0: 'Corrected' });
  assert.equal(prepared.update(), 'Corrected', 'text prepared and saved here, corrected there');
  const typing = rig();
  typing.out();
  typing.type({ f0: 'Mine' });
  typing.hear({ f0: 'Corrected' });
  assert.equal(typing.update(), 'Mine', 'still being typed here');
  const nudged = rig();
  nudged.out();
  nudged.edited(['f0']);
  nudged.hear({ f0: 'Theirs' });
  assert.equal(nudged.update(), 'Older', 'edited here a moment ago');
  const earlier = rig();
  earlier.out();
  earlier.edited(['f0']);
  earlier.at.now = CORRECTION_KEPT_MS;
  earlier.hear({ f0: 'Theirs' });
  assert.equal(earlier.update(), 'Theirs', 'edited here long enough ago to have reached the other page');
  const stale = rig();
  stale.out();
  stale.save({ f0: 'Saved elsewhere since' });
  stale.hear({ f0: 'Older' });
  assert.equal(stale.update(), 'Saved elsewhere since');
  const typedOver = rig();
  typedOver.out();
  typedOver.type({ f0: 'Mine' });
  typedOver.save({ f0: 'Mine' });
  typedOver.hear({ f0: 'Older' });
  assert.equal(typedOver.update(), 'Mine');
});

test('a correction stands through an Out and the Take that puts the cue back up, not through another cue (#3998)', () => {
  const r = rig();
  r.hear({ f0: 'Corrected' });
  r.out();
  assert.deepEqual(r.kept(), { f0: 'Corrected' });
  r.take('c1', { f0: 'Corrected', f1: 'Host' });
  r.at.live = 'c1';
  assert.deepEqual(r.kept(), { f0: 'Corrected' });
  r.out();
  const refused = r.take('c2', { f0: 'Other' });
  assert.deepEqual(r.kept(), {});
  // Refused, with c2's values left in air's record: they are never sent as c1's correction.
  r.at.aired = { f0: 'Other' };
  refused();
  r.at.live = 'c1';
  assert.deepEqual(r.kept(), {});
});

test('what was edited here outside the draft is this page\'s own until it is sent (#3998)', () => {
  const r = rig();
  r.hear({ f0: 'Corrected' });
  r.save({ f0: 'Undone' });
  r.edited(['f0']);
  assert.deepEqual(r.kept(), {});
  r.hear({ f0: 'Theirs' });
  assert.equal(r.update(), 'Undone');
  r.hear({ f0: 'Theirs again' });
  assert.equal(r.update(), 'Theirs again');
});

test('of two figures presses put on air the later is newer, and nothing else decides (#4187)', () => {
  const r = rig();
  const newer = (base, ours, theirs) => r.corrections.newer('Strap', 'c1', 'f0', base, ours, theirs);
  r.save({ f0: '1' });
  r.at.aired = { f0: '1', f1: 'Host' };
  assert.equal(newer('0', '1', '9'), null, 'no press');
  r.hear({ f0: '2' }, true, true);
  r.hear({ f0: '3' }, true, true);
  assert.equal(newer('1', '3', '2'), 'ours');
  assert.equal(newer('1', '2', '3'), 'theirs');
  assert.equal(newer('1', '4', '3'), null, 'this page\'s own is not on air');
  r.hear({ f0: '4' }, true, true);
  assert.equal(newer('3', '4', '2'), null, 'set back to a figure from before the save both changed');
  assert.equal(newer('1', '2', '3'), 'theirs', 'both behind air: the later one');
  r.type({ f0: '2' });
  assert.equal(newer('1', '4', '3'), null, 'typed here and not sent');
});

test('a press that never reached the output does not decide, once later ones have (#4187)', () => {
  const r = rig();
  const newer = (base, ours, theirs) => r.corrections.newer('Strap', 'c1', 'f0', base, ours, theirs);
  r.save({ f0: '0' });
  r.at.aired = { f0: '0', f1: 'Host' };
  r.hear({ f0: '1' }, true, true);
  r.hear({ f0: '2' }, true, true);
  assert.equal(newer('0', '2', '1'), 'ours');
  const undo = r.corrections.sent('Strap', 'c1', { f0: '1' }, { f0: '1' });
  undo();
  r.hear({ f0: '3' }, true, true);
  assert.equal(newer('0', '2', '1'), 'ours', 'the 2 came after the 1 that was on air');
});

test('text an Update put on air never decides, before or after a press (#4187)', () => {
  const r = rig();
  const newer = (base, ours, theirs) => r.corrections.newer('Strap', 'c1', 'f0', base, ours, theirs);
  r.at.aired = { f0: 'Guest', f1: 'Host' };
  r.hear({ f0: 'Ann' });
  r.hear({ f0: 'Bob' });
  assert.equal(newer('Guest', 'Bob', 'Ann'), null);
  r.hear({ f0: '7' }, true, true);
  r.hear({ f0: '8' }, true, true);
  assert.equal(newer('6', '8', '7'), 'ours');
  r.out();
  assert.equal(newer('6', '8', '7'), 'ours', 'off air the last one still stands');
  r.at.live = 'c1';
  r.hear({ f0: '9' });
  assert.equal(newer('6', '8', '7'), null, 'an Update ended the run of presses');
});

/** A figure in f0 that both pages hold as 2, and another page that counts it up on air. */
function countRig() {
  const r = rig();
  r.save({ f0: '2' });
  r.at.aired = { f0: '2', f1: 'Host' };
  const count = (...figures) => {
    for (const f0 of figures) {
      r.corrections.heard('Strap', 'c1', { f0 }, ['f0'], ['f0']);
      r.at.aired = { ...r.at.aired, f0 };
    }
  };
  const choose = (f0) => {
    r.save({ f0 });
    r.edited(['f0']);
    r.corrections.chosen('c1', { f0 });
  };
  /** Typed by somebody, where the rig's `type` alone is a draft that moved. */
  const carry = r.type;
  const type = (values) => {
    r.corrections.typedIn('c1', values);
    carry(values);
  };
  const stands = (ours, theirs, base = '2') => r.corrections.counted('c1', 'f0', base, ours, theirs);
  return { ...r, count, choose, type, carry, stands, over: (...of) => stands(...of) === 'ours' };
}

test('an edit made over a count heard before it is the newer, until another page is heard again (#5305)', () => {
  for (const edit of ['choose', 'type']) {
    const r = countRig();
    r.count('3', '4', '5');
    if (edit === 'type') {
      for (const f0 of ['7', '71']) r.type({ f0 });
      r.save({ f0: '71' });
    } else r.choose('71');
    assert.equal(r.over('71', '5'), true);
    assert.equal(r.over('71', '4'), true, 'an earlier count was the one saved');
    assert.equal(r.over('71', '6'), false, 'a figure never heard');
    assert.equal(r.over('70', '5'), false, 'another tab wrote what the cue holds');
    r.out();
    assert.equal(r.over('71', '5'), true, 'off air');
    r.at.live = 'c1';
    r.retake();
    assert.equal(r.over('71', '5'), true, 'sent from here');
    r.count('5');
    assert.equal(r.over('71', '5'), false, 'put back on purpose');
  }
});

test('an edit begun before the count was heard is not the newer (#5305)', () => {
  const chosen = countRig();
  chosen.choose('71');
  chosen.count('3');
  assert.equal(chosen.over('71', '3'), false);
  const typing = countRig();
  typing.type({ f0: '7' });
  typing.count('3');
  typing.type({ f0: '71' });
  assert.equal(typing.over('71', '3'), false, 'the count came in the middle of the typing');
  typing.at.now += TYPING_PAUSE_MS + 1;
  typing.type({ f0: '72' });
  assert.equal(typing.over('72', '3'), true, 'typed on with the count in view');
  const retyped = countRig();
  retyped.count('5');
  for (const f0 of ['', '2', '25']) retyped.type({ f0 });
  assert.equal(retyped.over('25', '5'), true, 'a figure that begins as the old one');
  const paused = countRig();
  paused.count('3');
  paused.type({ f0: '7' });
  paused.save({ f0: '7' });
  paused.type({ f0: '71' });
  assert.equal(paused.over('7', '3'), true, 'the merge can meet the half that was saved');
  assert.equal(paused.over('71', '3'), true);
});

test('what proves no order: a text, an Undo, a figure from before the common one, and a count of long ago (#5305)', () => {
  const text = countRig();
  text.hear({ f0: '5' }, true);
  text.choose('71');
  assert.equal(text.over('71', '5'), false, 'on air, but no count');
  const undone = countRig();
  undone.count('5');
  undone.save({ f0: '71' });
  undone.edited(['f0']);
  assert.equal(undone.over('71', '5'), false);
  const before = countRig();
  before.count('3', '4', '5');
  before.choose('71');
  assert.equal(before.over('71', '4', '5'), false, 'the other page went back from the 5 both had');
  const read = countRig();
  read.count('5');
  read.save({ f0: '9' });
  read.choose('71');
  assert.equal(read.over('71', '5', '9'), false, 'both had a 9 that was never on air');
  const slow = countRig();
  slow.count('3', '4', '5');
  slow.save({ f0: '3' });
  slow.choose('71');
  assert.equal(slow.over('71', '5', '3'), true, 'the save of an earlier count arrived late');
  const back = countRig();
  back.count('3', '5');
  back.save({ f0: '5' });
  back.save({ f0: '3' });
  back.choose('71');
  assert.equal(back.over('71', '5', '3'), false, 'set back to 3, and read here');
  const old = countRig();
  old.count('5');
  old.choose('71');
  old.at.now += COUNT_PROOF_MS - 1;
  assert.equal(old.over('71', '5'), true);
  old.at.now += 1;
  assert.equal(old.over('71', '5'), false);
});

test('what is carried into the open editor is no typing, and a press made on the edit is as new as the edit (#5305)', () => {
  const pressed = countRig();
  pressed.type({ f1: 'Guest' });
  for (const f0 of ['3', '4']) {
    pressed.take('c1', { f0 }, { f0 });
    pressed.at.aired = { ...pressed.at.aired, f0 };
  }
  pressed.count('5');
  for (const f0 of ['3', '4']) pressed.carry({ f0 });
  assert.equal(pressed.stands('4', '5'), null, 'two presses of this page, written late');
  const saved = countRig();
  saved.type({ f1: 'Guest' });
  saved.count('5', '6');
  saved.carry({ f0: '5' });
  assert.equal(saved.stands('5', '6', '5'), 'theirs', 'the other page\'s save');
  const on = countRig();
  on.count('5');
  on.choose('71');
  on.retake();
  on.take('c1', { f0: '72' }, { f0: '72' });
  assert.equal(on.over('72', '5'), true);
});

test('a text that is the common one is an edit too where it was typed or chosen last (#5305)', () => {
  const r = countRig();
  r.count('5');
  assert.equal(r.stands('2', '5'), 'theirs', 'nobody edited it here');
  r.choose('2');
  assert.equal(r.stands('2', '5'), 'ours', 'the chosen row has the same figure');
  r.count('6');
  assert.equal(r.stands('2', '6'), null, 'counted after the choice');
  r.at.now += COUNT_PROOF_MS;
  r.count('7');
  assert.equal(r.stands('2', '7'), 'theirs', 'chosen long ago');
  const retyped = countRig();
  retyped.count('5');
  retyped.type({ f0: '72' });
  retyped.choose('71');
  retyped.save({ f0: '72' });
  assert.equal(retyped.over('72', '5'), true, 'the edit before the choice taken back stands');
  assert.equal(retyped.over('71', '5'), false);
  const undone = countRig();
  undone.count('5');
  for (const f0 of ['2', '25']) undone.type({ f0 });
  undone.save({ f0: '2' });
  assert.equal(undone.stands('2', '5'), null, 'an Undo');
});

test('a count decides nothing once both hold an edit made after it (#5305)', () => {
  const r = countRig();
  r.count('5');
  r.choose('71');
  assert.equal(r.over('71', '5'), true);
  r.type({ f0: '72' });
  assert.equal(r.stands('72', '5', '71'), null, 'put back to 5 over the 71 that both had');
});

test('a command of this page heard back is neither a count nor another page (#5305)', () => {
  const r = countRig();
  r.count('5');
  r.choose('71');
  r.corrections.heard('Strap', 'c1', { f0: '71' }, ['f0'], null);
  assert.equal(r.over('71', '5'), true);
});

// ── A row of a table chosen after the count (#5468) ─────────────────────────────────────────────────

/** A strap (Topic) with a name and votes, and a board (Score) with votes only, as another page sees them. */
function rows() {
  const cues = { Topic: 't', Score: 's' };
  const at = { now: 0, live: { ...cues }, aired: { Topic: { name: 'North', votes: '40' }, Score: { votes: '40' } }, saved: { t: { name: 'North', votes: '40' }, s: { votes: '40' } } };
  const c = createAirCorrections({
    liveCue: (graphic) => at.live[graphic],
    aired: (graphic, key) => at.aired[graphic]?.[key],
    shown: (cue, key) => at.saved[cue]?.[key],
    saved: (cue) => at.saved[cue],
    now: () => at.now,
  });
  const read = () => c.read(Object.entries(at.saved).map(([id, values]) => ({ id, values })));
  read();
  const air = (graphic, figures, counted) => {
    c.heard(graphic, cues[graphic], figures, counted, counted);
    at.aired[graphic] = { ...at.aired[graphic], ...figures };
  };
  const r = {
    c, at,
    count: (graphic, votes) => air(graphic, { votes: String(votes) }, ['votes']),
    sends: (graphic, figures) => air(graphic, figures, []),
    /** The other page's save arrives: what its cues hold, and the ones that came to hold another row. */
    save: (saved, chose = []) => {
      for (const [id, values] of Object.entries(saved)) at.saved[id] = { ...at.saved[id], ...values };
      read();
      for (const graphic of chose) c.rowCame(graphic, cues[graphic], Object.keys(at.aired[graphic]));
    },
    kept: (graphic) => c.held(graphic, cues[graphic]).kept,
  };
  return r;
}
const SOUTH = { t: { name: 'South', votes: '90' }, s: { votes: '90' } };
const BOTH = ['Topic', 'Score'];

test('a row that a save brings after a count is never covered by that count, nor by the next ones (#5468)', () => {
  const r = rows();
  for (const graphic of BOTH) r.count(graphic, 41);
  assert.deepEqual(BOTH.map(r.kept), [{ votes: '41' }, { votes: '41' }]);
  r.save(SOUTH, BOTH);
  assert.deepEqual(BOTH.map(r.kept), [{}, {}]);
  for (const graphic of BOTH) r.count(graphic, 42);
  assert.deepEqual(BOTH.map(r.kept), [{}, {}], 'North goes on being counted');
  // Sent over there, then counted: South's own count stands over the cue.
  r.sends('Topic', { name: 'South', votes: '90' });
  r.sends('Score', { votes: '90' });
  for (const graphic of BOTH) r.count(graphic, 91);
  assert.deepEqual(BOTH.map(r.kept), [{ votes: '91' }, { votes: '91' }]);
});

test('a save of the row that is on air already ends no count made on it (#5468)', () => {
  const r = rows();
  r.sends('Topic', { name: 'South', votes: '90' });
  r.sends('Score', { votes: '90' });
  for (const graphic of BOTH) r.count(graphic, 91);
  r.save(SOUTH, BOTH);
  assert.deepEqual(BOTH.map(r.kept), [{ votes: '91' }, { votes: '91' }]);
});

test('the next row chosen over one just sent: the one chosen last stands, and a late save of an older one does not (#5468)', () => {
  const r = rows();
  r.sends('Topic', { name: 'South', votes: '90' });
  r.save({ t: { name: 'East', votes: '7' } }, ['Topic']);
  assert.deepEqual(r.kept('Topic'), {});
  const late = rows();
  late.sends('Topic', { name: 'South', votes: '90' });
  late.sends('Topic', { name: 'East', votes: '7' });
  late.save({ t: SOUTH.t }, ['Topic']);
  assert.deepEqual(late.kept('Topic'), { name: 'East', votes: '7' });
  // North was on air before, and is chosen again while South was on air for long.
  const again = rows();
  again.sends('Topic', { name: 'South', votes: '90' });
  again.save({ t: SOUTH.t }, ['Topic']);
  again.count('Topic', 91);
  again.save({ t: { name: 'North', votes: '40' } }, ['Topic']);
  assert.deepEqual(again.kept('Topic'), {});
});

test('a graphic with figures only: a value that was never on air is the new row\'s (#5468)', () => {
  const r = rows();
  r.count('Score', 41);
  r.save({ s: { votes: '90' } }, ['Score']);
  r.count('Score', 42);
  assert.deepEqual(r.kept('Score'), {});
  const same = rows();
  same.count('Score', 41);
  same.c.rowCame('Score', 's', ['votes']);
  assert.deepEqual(same.kept('Score'), { votes: '41' }, 'a late save of 40');
});

test('the next counts are kept again once the row is on air, was taken back, or another one was sent over it (#5468)', () => {
  const other = rows();
  other.save({ t: SOUTH.t }, ['Topic']);
  other.sends('Topic', { name: 'East', votes: '7' });
  other.count('Topic', 8);
  assert.deepEqual(other.kept('Topic'), { name: 'East', votes: '8' });
  // A list's Update of one figure looks like a count.
  const sent = rows();
  sent.save(SOUTH, BOTH);
  sent.count('Score', 90);
  sent.count('Score', 91);
  assert.deepEqual(sent.kept('Score'), { votes: '91' });
  const undone = rows();
  undone.save({ t: SOUTH.t }, ['Topic']);
  undone.count('Topic', 41);
  undone.save({ t: { name: 'North', votes: '40' } }, ['Topic']);
  undone.count('Topic', 42);
  assert.deepEqual(undone.kept('Topic'), { votes: '42' });
});

test('only the fields of the row: another field that was corrected stays as it is on air (#5468)', () => {
  const r = rows();
  r.at.aired.Topic.note = r.at.saved.t.note = 'Old';
  r.sends('Topic', { note: 'New' });
  r.count('Topic', 41);
  r.save({ t: SOUTH.t });
  r.c.rowCame('Topic', 't', ['name', 'votes']);
  assert.deepEqual(r.kept('Topic'), { note: 'New' });
});

test('a row chosen while the graphic is off, and one sent from here: the count ends, and a send that failed gives it back (#5468)', () => {
  const r = rows();
  r.count('Topic', 41);
  r.at.live.Topic = null;
  r.save({ t: SOUTH.t }, ['Topic']);
  assert.deepEqual(r.kept('Topic'), {});
  const late = rows();
  late.count('Score', 41);
  late.at.live.Score = null;
  late.c.rowCame('Score', 's', ['votes']);
  assert.deepEqual(late.kept('Score'), { votes: '41' });
  const here = rows();
  here.save(SOUTH, BOTH);
  const undo = here.c.sent('Topic', 't', SOUTH.t);
  undo();
  here.count('Topic', 42);
  assert.deepEqual(here.kept('Topic'), {}, 'not sent after all');
  // A plus pressed here counts the row on air, and sends nothing of the next one.
  here.c.sent('Topic', 't', { votes: '43' }, { votes: '43' });
  here.at.aired.Topic.votes = '43';
  here.count('Topic', 44);
  assert.deepEqual(here.kept('Topic'), {});
  here.c.sent('Topic', 't', SOUTH.t);
  here.at.aired.Topic = { ...SOUTH.t };
  here.count('Topic', 91);
  assert.deepEqual(here.kept('Topic'), { votes: '91' });
});

test('while the other page counts anything, what it sent before goes on waiting for the same save (#5463)', () => {
  const r = rows();
  r.sends('Topic', { name: 'South', votes: '90' });
  for (let i = 1; i <= 30; i += 1) {
    r.at.now += 2_000;
    r.count('Score', 40 + i);
  }
  assert.deepEqual(r.kept('Topic'), { name: 'South', votes: '90' });
  r.at.now += CORRECTION_KEPT_MS;
  assert.deepEqual([r.c.held('Topic', 't'), r.c.held('Score', 's')], [{ kept: {}, lapsed: true, keys: ['name', 'votes'] }, { kept: {}, lapsed: true, keys: ['votes'] }]);
  // Too late to be kept by a count that starts again.
  r.count('Score', 90);
  assert.deepEqual(r.c.held('Topic', 't'), { kept: {}, lapsed: true, keys: ['name', 'votes'] });
});

test('a save that turns out to be a late one gives back what was counted over it (#5468)', () => {
  // This page was reloaded with North in its cue while South is on air: North is taken for a newer choice.
  const r = rows();
  for (const graphic of BOTH) r.at.aired[graphic] = { ...r.at.aired[graphic], ...(graphic === 'Topic' ? SOUTH.t : SOUTH.s) };
  r.c.rowCame('Topic', 't', ['name', 'votes']);
  r.count('Topic', 91);
  r.count('Topic', 92);
  assert.deepEqual(r.kept('Topic'), {});
  r.save({ t: SOUTH.t }, ['Topic']);
  assert.deepEqual(r.kept('Topic'), { votes: '92' });
  // The other person takes the choice back, and the count goes on.
  const undone = rows();
  undone.save({ t: SOUTH.t }, ['Topic']);
  undone.count('Topic', 41);
  undone.save({ t: { name: 'North', votes: '40' } }, ['Topic']);
  assert.deepEqual(undone.kept('Topic'), { votes: '41' });
  // Another row chosen instead: the count is of neither.
  const next = rows();
  next.save({ t: SOUTH.t }, ['Topic']);
  next.count('Topic', 41);
  next.save({ t: { name: 'East', votes: '7' } }, ['Topic']);
  assert.deepEqual(next.kept('Topic'), {});
  next.save({ t: { name: 'North', votes: '40' } }, ['Topic']);
  assert.deepEqual(next.kept('Topic'), { votes: '41' });
  // Typed back here, which no save tells.
  const typed = rows();
  typed.save({ t: SOUTH.t }, ['Topic']);
  typed.at.saved.t = { name: 'North', votes: '40' };
  typed.count('Topic', 41);
  assert.deepEqual(typed.kept('Topic'), { votes: '41' });
  // Another cue went on that graphic meanwhile, and what was heard for it stays.
  const off = rows();
  off.save({ t: SOUTH.t }, ['Topic']);
  off.count('Topic', 41);
  off.at.saved.x = { name: 'Guest', votes: '1' };
  off.at.live.Topic = 'x';
  off.at.aired.Topic = { ...off.at.saved.x };
  off.c.heard('Topic', 'x', { votes: '2' }, ['votes'], ['votes']);
  off.at.aired.Topic.votes = '2';
  off.save({ t: { name: 'North', votes: '40' } });
  off.at.live.Topic = null;
  off.at.aired.Topic = { name: 'North', votes: '40' };
  off.c.rowCame('Topic', 't', ['name', 'votes']);
  off.at.live.Topic = 'x';
  off.at.aired.Topic = { name: 'Guest', votes: '2' };
  assert.deepEqual(off.c.held('Topic', 'x').kept, { votes: '2' });
});

test('figures only: the row is sent and counted in one go, or put right before it is sent (#5468)', () => {
  const r = rows();
  r.save(SOUTH, BOTH);
  // Both commands are heard before either is on air here.
  for (const votes of ['90', '91']) r.c.heard('Score', 's', { votes }, ['votes'], ['votes']);
  r.at.aired.Score.votes = '91';
  r.count('Score', 92);
  assert.deepEqual(r.kept('Score'), { votes: '92' });
  const right = rows();
  right.save(SOUTH, BOTH);
  right.count('Score', 95);
  right.count('Score', 96);
  assert.deepEqual(right.kept('Score'), { votes: '96' });
});

test('a text that is the same in every row says nothing about which row is on air (#5468)', () => {
  const REDS = { name: 'Reds', votes: '90' };
  for (const [votes, next] of [['90', '91'], ['5', '6']]) {
    const r = rows();
    r.at.aired.Topic = { name: 'Reds', votes: '40' };
    r.save({ t: REDS }, ['Topic']);
    r.count('Topic', 41);
    assert.deepEqual(r.kept('Topic'), {});
    r.sends('Topic', { name: 'Reds', votes });
    r.count('Topic', next);
    assert.deepEqual(r.kept('Topic'), { votes: next });
  }
});

test('the row on air sent once more is no new row (#5468)', () => {
  const r = rows();
  r.save({ t: SOUTH.t }, ['Topic']);
  r.sends('Topic', { name: 'North', votes: '40' });
  r.count('Topic', 42);
  assert.deepEqual(r.kept('Topic'), {});
  r.sends('Topic', { name: 'North', votes: '50' });
  assert.deepEqual(r.kept('Topic'), {}, 'nor with another figure');
  r.c.sent('Topic', 't', { name: 'North', votes: '50' });
  r.count('Topic', 51);
  assert.deepEqual(r.kept('Topic'), {}, 'nor sent from here');
});

test('two figures and no name: a count that comes near the next row\'s figure is still of the row on air (#5468)', () => {
  const r = rows();
  r.at.aired.Score = { votes: '41', other: '50' };
  r.at.saved.s = { votes: '40', other: '50' };
  r.save({ s: { votes: '43', other: '10' } }, ['Score']);
  r.count('Score', 44);
  assert.deepEqual(r.kept('Score'), {});
});

test('the row went on air while this page had no connection: counts are kept again (#5468)', () => {
  const r = rows();
  r.save({ t: SOUTH.t }, ['Topic']);
  r.at.aired.Topic = { name: 'South', votes: '92' };
  r.count('Topic', 93);
  assert.deepEqual(r.kept('Topic'), { votes: '93' });
});

test('counting on one graphic keeps its whole row (#5463)', () => {
  const r = rows();
  r.sends('Topic', { name: 'South', votes: '90' });
  for (let i = 0; i < 400; i += 1, r.at.now += 2_000) r.count('Topic', 91 + i);
  assert.deepEqual(r.kept('Topic'), { name: 'South', votes: '490' });
  // And on another one it lapses whole.
  const other = rows();
  other.sends('Topic', { name: 'South', votes: '90' });
  other.at.now += 10_000;
  other.count('Topic', 91);
  for (; other.at.now < COUNTING_KEEPS_MS + CORRECTION_KEPT_MS; other.at.now += 2_000) {
    other.count('Score', 1_000 + other.at.now / 1_000);
    assert.notEqual(Object.keys(other.kept('Topic')).length, 1);
  }
  assert.deepEqual(other.kept('Topic'), {});
});

test('counting keeps what it did not count for five minutes at most (#5463)', () => {
  const r = rows();
  r.sends('Topic', { name: 'South', votes: '90' });
  for (; r.at.now < COUNTING_KEEPS_MS + CORRECTION_KEPT_MS; r.at.now += 2_000) r.count('Score', 1_000 + r.at.now / 1_000);
  assert.deepEqual(r.c.held('Topic', 't'), { kept: {}, lapsed: true, keys: ['name', 'votes'] });
  assert.equal(r.c.held('Score', 's').lapsed, false);
});

/** Another page put a name and 50 on air, and this page's cue has neither. Then a count here makes it 51. */
function counted({ press = true } = {}) {
  const r = rig();
  r.save({ votes: '10' });
  r.at.aired.votes = '10';
  r.hear({ f0: 'Newer', votes: '50' });
  r.count = (figure) => {
    const undo = r.take('c1', { votes: figure }, { votes: 1 });
    r.at.aired.votes = figure;
    return undo;
  };
  r.due = (staged = []) => r.corrections.due('Strap', 'c1', staged);
  r.landed = (votes = '51') => r.corrections.landed('Strap', 'c1', { votes });
  if (press) r.undo = r.count('51');
  return r;
}

test('a count over another page\'s newer row is kept, and goes into the cue once the cue has that row (#5507)', () => {
  const r = counted();
  assert.deepEqual(r.kept(), { f0: 'Newer', votes: '51' });
  const older = counted();
  older.count('52');
  older.landed('51');
  older.save({ f0: 'Newer', votes: '50' });
  assert.deepEqual(older.due(), {}, 'the answer of the press before says nothing of this one');
  r.landed();
  assert.deepEqual(r.due(), {}, 'the cue still holds the row before');
  r.save({ f0: 'Newer', votes: '50' });
  assert.deepEqual(r.due(['votes']), {}, 'a next row that was chosen and not sent');
  assert.deepEqual(r.due(), { votes: '51' });
  r.at.live = null;
  assert.deepEqual(r.due(), { votes: '51' }, 'also once the graphic is off air');
});

test('it goes in too where that row\'s name was put right on air since (#5507)', () => {
  const r = counted();
  r.landed();
  r.hear({ f0: 'Put right' });
  r.save({ f0: 'Put right', votes: '50' });
  assert.deepEqual(r.due(), { votes: '51' });
});

test('a figure that the row never had on air is somebody\'s edit: the count is not written over it, nor kept on air (#5507)', () => {
  const r = counted();
  r.landed();
  r.save({ f0: 'Newer', votes: '300' });
  assert.deepEqual(r.due(), {});
  assert.deepEqual(r.kept(), {});
});

test('a count is over with another figure on air, and with one typed or chosen here (#5507)', () => {
  const ends = {
    'heard': (r) => r.hear({ votes: '60' }),
    'sent from here': (r) => { r.take('c1', { votes: '60' }); r.at.aired.votes = '60'; },
    'typed': (r) => r.type({ votes: '60' }),
    'chosen': (r) => r.edited(['votes']),
  };
  for (const [what, end] of Object.entries(ends)) {
    const r = counted();
    r.landed();
    assert.ok(r.corrections.missed('c1', 'votes'));
    end(r);
    assert.ok(!r.corrections.missed('c1', 'votes'), what);
  }
  const unheard = counted();
  unheard.landed();
  unheard.at.aired.votes = '60';
  unheard.save({ f0: 'Newer', votes: '50' });
  assert.deepEqual(unheard.due(), {}, 'changed on air while this page had no connection');
});

test('a count made over a figure typed here, or over a row chosen here, holds nothing back (#5507)', () => {
  const typed = counted({ press: false });
  typed.type({ votes: '77' });
  typed.count('51');
  assert.deepEqual(typed.kept(), { f0: 'Newer' }, 'what was typed still goes');
  const chosen = rig();
  chosen.save({ votes: '10' });
  chosen.at.aired.votes = '10';
  chosen.hear({ f1: 'Guest' });
  chosen.save({ f0: 'Chosen', votes: '20' });
  chosen.corrections.rowCame('Strap', 'c1', ['f0', 'votes']);
  chosen.take('c1', { votes: '11' }, { votes: 1 });
  chosen.at.aired.votes = '11';
  assert.deepEqual(chosen.kept(), { f1: 'Guest' });
});

test('a press that did not go gives back what was held, and one heard after all is held again (#5507)', () => {
  const r = counted();
  r.undo();
  r.at.aired.votes = '50';
  assert.deepEqual(r.kept(), { f0: 'Newer', votes: '50' });
  assert.deepEqual(r.due(), {});
  const back = r.at.now += 14_000;
  r.at.now = back + 1_000;
  assert.ok(r.held().lapsed, 'the time of what was held is not renewed by it');
  const heard = rig();
  heard.save({ votes: '10' });
  heard.at.aired.votes = '10';
  heard.hear({ f0: 'Newer' });
  const undo = heard.take('c1', { votes: '11' }, { votes: 1 });
  heard.at.aired.votes = '11';
  undo();
  assert.deepEqual(heard.kept(), { f0: 'Newer' });
  heard.corrections.landed('Strap', 'c1', { votes: '11' });
  assert.deepEqual(heard.kept(), { f0: 'Newer', votes: '11' });
});

test('a count that makes the cue\'s old figure by chance is held while its row is not saved, and no longer (#5507)', () => {
  const r = counted({ press: false });
  r.hear({ votes: '9' });
  r.count('10');
  assert.deepEqual(r.kept(), { f0: 'Newer', votes: '10' });
  r.save({ f0: 'Newer', votes: '9' });
  assert.deepEqual(r.kept(), { votes: '10' });
  r.save({ votes: '10' });
  r.at.now += CORRECTION_KEPT_MS;
  assert.deepEqual(r.held(), { kept: {}, lapsed: false, keys: [] });
});

test('a figure that only counts moved on is newer than the cue\'s, until something else changes it (L13)', () => {
  const made = () => {
    const r = rig();
    r.save({ votes: '10' });
    r.at.aired.votes = '10';
    r.by = (votes, counted = true) => { r.corrections.heard('Strap', 'c1', { votes }, ['votes'], counted ? ['votes'] : []); r.at.aired.votes = votes; };
    r.on = () => r.corrections.countedOn('Strap', 'c1', 'votes');
    r.by('11');
    r.by('12');
    return r;
  };
  const r = made();
  r.at.now += 60_000;
  assert.equal(r.on(), '12');
  r.at.live = null;
  assert.equal(r.on(), '12', 'off air');
  r.take('c1', { votes: '12' });
  r.at.live = 'c1';
  assert.equal(r.on(), '12', 'taken again');
  r.save({ votes: '12' });
  assert.equal(r.on(), null, 'the cue has it');
  r.save({ votes: '9' });
  assert.equal(r.on(), null, 'never on air: somebody put it there');
  const other = made();
  other.by('30', false);
  assert.equal(other.on(), null, 'another figure altogether');
  const typed = made();
  typed.type({ votes: '11' });
  assert.equal(typed.on(), null, 'typed back here');
  const mine = made();
  const undo = mine.take('c1', { votes: '13' }, { votes: 1 });
  mine.at.aired.votes = '13';
  assert.equal(mine.on(), '13');
  undo();
  assert.equal(mine.on(), null, 'a press that did not go');
  const next = made();
  next.save({ f0: 'Next', votes: '11' });
  next.corrections.rowCame('Strap', 'c1', ['f0', 'votes']);
  assert.equal(next.on(), null, 'the next row, saved and not sent');
  const over = counted();
  over.undo();
  over.save({ f0: 'Newer', votes: '50' });
  assert.equal(over.corrections.countedOn('Strap', 'c1', 'votes'), null, 'nor one over another page\'s row');
});

test('the order of the counts on air: a figure met again, refused presses, this page\'s own row heard back (L13)', () => {
  const made = (...figures) => {
    const r = rig();
    r.save({ votes: '1' });
    r.at.aired.votes = '1';
    r.by = (votes, counted = ['votes']) => { r.corrections.heard('Strap', 'c1', { votes }, ['votes'], counted); r.at.aired.votes = votes; };
    r.newer = (base, ours, theirs) => r.corrections.newer('Strap', 'c1', 'votes', base, ours, theirs);
    r.on = () => r.corrections.countedOn('Strap', 'c1', 'votes');
    for (const figure of figures) r.by(figure);
    return r;
  };
  const back = made('2', '3', '2');
  assert.equal(back.newer('1', '2', '3'), 'ours', 'down again to the 2');
  assert.equal(made('2', '3').newer('1', '3', '1'), 'ours', 'theirs is as it was');
  assert.equal(made('2', '3').newer('2', '1', '2'), null, 'ours is from before it');
  const r = made('2');
  const first = r.take('c1', { votes: '3' }, { votes: 1 });
  r.at.aired.votes = '3';
  r.take('c1', { votes: '4' }, { votes: 1 });
  r.at.aired.votes = '4';
  first();
  r.take('c1', { votes: '5' }, { votes: 1 });
  r.at.aired.votes = '5';
  assert.equal(r.newer('1', '5', '3'), null, 'the 3 never reached the output');
  assert.equal(r.newer('1', '5', '4'), 'ours', 'and the 4 did');
  const words = made('2');
  for (const votes of ['A', 'B']) {
    words.take('c1', { votes }, { votes: 1 });
    words.at.aired.votes = votes;
  }
  assert.equal(words.newer('2', 'B', 'A'), null, 'a text that an action puts on air is no count');
  const apart = made();
  apart.save({ votes: '50' });
  apart.by('2');
  apart.save({ votes: '60' });
  assert.deepEqual(apart.corrections.held('Strap', 'c1').kept, { votes: '2' }, 'a cue that never held a figure of these');
  const own = made('2', '3');
  own.by('2', null);
  assert.equal(own.on(), '2', 'a count of this page, heard back late, is a count still');
  const edited = made('2', '3');
  assert.equal(edited.on(), '3');
  edited.corrections.edited('c1', ['votes']);
  assert.equal(edited.on(), null, 'changed here in another way than by typing');
});

test('what a graphic had last is known after its Out, an older copy too, and a count over a hold that ended (L13)', () => {
  const r = rig();
  r.hear({ f0: 'Newer' });
  r.save({ f0: 'Newer' });
  r.hear({ f0: 'Older' });
  assert.equal(r.corrections.lastAired('c1', 'f0'), 'Older');
  const late = counted({ press: false });
  late.at.now += CORRECTION_KEPT_MS;
  late.hear({ votes: '51' });
  late.count('52');
  late.out();
  assert.deepEqual(late.kept(), {}, 'not the figure before the count');
});
