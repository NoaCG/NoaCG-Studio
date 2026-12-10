// guards: src/backend/recordFollow.ts
//
// THE LIVE DOCK FOLLOWS ITS RECORD (#3377): when a read of the record's stored identity asks the
// page to catch up. Only on a server move past this page's copy, so a stuck edit of its own never
// turns the read into a pass on every tick. Pure, in Node; the dock following a mark saved in
// another browser is e2e/configured/live-ready.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { catchUpDue } = await import('../src/backend/recordFollow.ts');

const T1 = '2026-12-10T18:00:00.000Z';
const T2 = '2026-12-10T18:00:05.000Z';
const T3 = '2026-12-10T18:00:09.000Z';

test('a personal record: the server ahead of this page catches up, once per move', () => {
  assert.equal(catchUpDue(undefined, T2, T1, false), true, 'the first read finds the server ahead');
  assert.equal(catchUpDue(T2, T2, T1, false), false, 'the same server version is not asked twice');
  assert.equal(catchUpDue(T2, T3, T1, false), true, 'the server moved again');
});

test('a personal record: in step, or this page ahead with its own unsent edit, asks nothing', () => {
  assert.equal(catchUpDue(undefined, T1, T1, false), false);
  assert.equal(catchUpDue(undefined, T1, T2, false), false);
  assert.equal(catchUpDue(T1, T2, T3, false), false, 'a server move behind a newer local edit: the push pass merges it');
});

test('a personal record this page does not hold is brought up', () => {
  assert.equal(catchUpDue(undefined, T1, null, false), true);
});

test('a team record: compared as instants, and nothing while this page owes an edit', () => {
  assert.equal(catchUpDue(undefined, '2026-12-10T18:00:05+00:00', T1, true), true);
  assert.equal(catchUpDue(undefined, '2026-12-10T18:00:00+00:00', T1, true), false, 'the same instant spelled otherwise');
  assert.equal(catchUpDue(undefined, T2, null, true), false, 'its own save brings the record up');
});

test('an unreadable identity asks nothing', () => {
  assert.equal(catchUpDue(undefined, null, T1, false), false);
  assert.equal(catchUpDue(undefined, 'not a time', T1, false), false);
});
