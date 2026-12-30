// guards: src/components/home/firstTour.ts
//
// THE FIRST-TIME TOUR (#5178): who gets it by itself, when it ends or only hides, and where its card stands.
// The walk itself is e2e/first-tour.spec.ts, and a show on air e2e/configured/first-tour-on-air.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import { firstNote, placeCard, tourNow, tourStarts } from '../src/components/home/firstTour.ts';

const quiet = { onPlayout: true, up: false, unknown: false, reaches: false };
const first = { ...quiet, note: 'new', productions: 1, cues: 1, team: false, arriving: false };

test('it opens by itself only for a first production with a cue, off air and reaching nobody', () => {
  assert.equal(tourStarts(first), true);
  for (const [why, change] of Object.entries({
    'seen before': { note: 'done' }, 'no note': { note: null }, 'a dock or a sub-page': { onPlayout: false },
    'something is up': { up: true }, 'unknown': { unknown: true }, 'a Take reaches others': { reaches: true },
    'a second production': { productions: 2 }, 'an empty rundown': { cues: 0 }, 'a team': { team: true }, 'a library still arriving': { arriving: true },
  })) assert.equal(tourStarts({ ...first, ...change }), false, why);
});

test('somebody with productions is never new, and an arriving library is not judged', () => {
  assert.equal(firstNote({ note: null, productions: 0, arriving: false }), 'new');
  assert.equal(firstNote({ note: null, productions: 0, arriving: true }), null);
  assert.equal(firstNote({ note: null, productions: 3, arriving: true }), 'done');
  assert.equal(firstNote({ note: 'new', productions: 3, arriving: false }), null);
});

test('it ends when others see something on air, stays in a rehearsal, and only hides while that is unknown', () => {
  assert.equal(tourNow(quiet), 'show');
  assert.equal(tourNow({ ...quiet, up: true }), 'show');
  assert.equal(tourNow({ ...quiet, reaches: true }), 'show');
  assert.equal(tourNow({ ...quiet, up: true, reaches: true }), 'end');
  assert.equal(tourNow({ ...quiet, unknown: true }), 'hide');
  // The first draws after a publish still carry the rehearsal's marks.
  assert.equal(tourNow({ ...quiet, up: true, reaches: true, unknown: true }), 'hide');
  assert.equal(tourNow({ ...quiet, onPlayout: false, unknown: true }), 'end');
});

const view = { width: 1000, height: 800 };
const card = { width: 300, height: 140 };
const box = (left, top, right, bottom) => ({ left, top, right, bottom });
const covers = (at, o) => at.left < o.right && at.left + card.width > o.left && at.top < o.bottom && at.top + card.height > o.top;

test('the card stands beside its target, in the window, and never over what sends to air', () => {
  const target = box(400, 100, 600, 140);
  assert.deepEqual(placeCard(target, card, view, []), { left: 350, top: 154 });
  const verbs = box(400, 150, 700, 400);
  const at = placeCard(target, card, view, [verbs]);
  assert.ok(!covers(at, verbs) && !covers(at, target));
  // A target that fills the screen: inside it, clear of the bar at its foot.
  const inside = placeCard(box(0, 0, 1000, 800), card, view, [box(0, 600, 1000, 800)]);
  assert.ok(inside.top + card.height <= 600);
  assert.equal(placeCard(target, card, view, [box(0, 0, 1000, 800)]), null);
});
