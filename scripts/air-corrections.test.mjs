// guards: src/control/airCorrections.ts
//
// ANOTHER PAGE'S CORRECTION HEARD ON AIR BEFORE ITS SAVE (#3990): which fields an Update keeps as
// they are on air, and what ends that. The Update around it is scripts/graphic-verbs.test.mjs's.

import test from 'node:test';
import assert from 'node:assert/strict';

const { createAirCorrections, CORRECTION_KEPT_MS } = await import('../src/control/airCorrections.ts');

/** One graphic, Strap, airing cue c1 as this page holds it. */
function rig() {
  const at = { live: 'c1', aired: { f0: 'Older', f1: 'Host' }, saved: { f0: 'Older', f1: 'Host' }, draft: {}, now: 0 };
  const corrections = createAirCorrections({
    liveCue: () => at.live,
    aired: () => at.aired,
    values: (cue) => (cue === 'c1' ? { ...at.saved, ...at.draft } : undefined),
    saved: (cue) => (cue === 'c1' ? at.saved : undefined),
    now: () => at.now,
  });
  /** Another page's Update: heard, then applied to air's record. */
  const hear = (figures) => {
    corrections.heard('Strap', figures);
    at.aired = { ...at.aired, ...figures };
  };
  const type = (values) => {
    at.draft = { ...at.draft, ...values };
    corrections.typed();
  };
  return { at, hear, type, kept: (cue = 'c1') => corrections.kept('Strap', cue) };
}

test('a corrected field is kept as it is on air, and only that field', () => {
  const r = rig();
  assert.deepEqual(r.kept(), {});
  r.hear({ f0: 'Corrected', f1: 'Host' });
  assert.deepEqual(r.kept(), { f0: 'Corrected' });
  r.hear({ f0: 'Corrected again' });
  assert.deepEqual(r.kept(), { f0: 'Corrected again' }, 'a second correction before the first save');
  assert.deepEqual(r.kept('c2'), {}, 'another cue is not corrected');
});

test('the save arriving ends it, also when this page then types the older text whole', () => {
  const r = rig();
  r.hear({ f0: 'Corrected' });
  r.at.saved = { f0: 'Corrected', f1: 'Host' };
  r.type({ f0: 'Older' });
  assert.deepEqual(r.kept(), {});
});

test('typing in the field makes it this page\'s again, typing in another does not', () => {
  const r = rig();
  r.hear({ f0: 'Corrected' });
  r.type({ f1: 'Guest' });
  assert.deepEqual(r.kept(), { f0: 'Corrected' });
  r.type({ f0: 'Olde' });
  r.type({ f0: 'Older' });
  assert.deepEqual(r.kept(), {});
});

test('text unsent here when the correction came is this page\'s own edit', () => {
  const r = rig();
  r.type({ f0: 'Mine' });
  r.hear({ f0: 'Corrected' });
  assert.deepEqual(r.kept(), {});
});

test('a save that never arrives holds the older text back for a bounded time', () => {
  const r = rig();
  r.hear({ f0: 'Corrected' });
  r.at.now = CORRECTION_KEPT_MS - 1;
  assert.deepEqual(r.kept(), { f0: 'Corrected' });
  r.at.now = CORRECTION_KEPT_MS;
  assert.deepEqual(r.kept(), {});
});

test('another cue on the layer, or a graphic taken off, keeps nothing', () => {
  const r = rig();
  r.hear({ f0: 'Corrected' });
  r.at.live = 'c2';
  assert.deepEqual(r.kept(), {});
  r.at.live = null;
  r.hear({ f0: 'x' });
  r.at.live = 'c1';
  assert.deepEqual(r.kept(), {});
});
