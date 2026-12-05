// guards: src/control/markWaits.ts, src/control/graphicVerbs.ts
//
// WHEN A CHOICE'S ON-AIR MARK CAN BE TRUSTED (#2849): a marked button sends nothing, so a mark read
// between this page's send and the graphic's answer after it must never show, or a press on an
// option no longer on air would be swallowed. The wait starts on any send of this page, outlasts
// every send still on its way, and ends at the next answer or MARK_WAIT_MS after the last send left.
//
//   node --test scripts/mark-waits.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

const { createMarkWaits, MARK_WAIT_MS } = await import('../src/control/markWaits.ts');

/** Timers a test moves by hand. */
function clock() {
  let now = 0;
  let next = 1;
  const due = new Map();
  return {
    io: {
      setTimeout: (run, ms) => {
        const id = next++;
        due.set(id, { at: now + ms, run });
        return id;
      },
      clearTimeout: (id) => due.delete(id),
    },
    advance(ms) {
      now += ms;
      for (const [id, t] of [...due]) if (t.at <= now) { due.delete(id); t.run(); }
    },
    pending: () => due.size,
  };
}

test('a send hides the marks of the graphics it carries until the graphic answers', () => {
  const c = clock();
  const w = createMarkWaits(c.io);
  assert.equal(w.fresh('alert'), true, 'nothing sent: the answer stands');
  w.sent(['alert']);
  assert.equal(w.fresh('alert'), false);
  assert.equal(w.fresh('score'), true, 'another graphic is not waiting');
  w.answered('alert');
  assert.equal(w.fresh('alert'), true);
  assert.equal(c.pending(), 0, 'its timer is gone');
});

test('a send that changes nothing gets no answer: the wait ends after MARK_WAIT_MS', () => {
  const c = clock();
  const w = createMarkWaits(c.io);
  w.sent(['alert']);
  c.advance(MARK_WAIT_MS - 1);
  assert.equal(w.fresh('alert'), false);
  c.advance(1);
  assert.equal(w.fresh('alert'), true);
});

test('a send still on its way keeps the wait: an answer or a timeout before it left counts for nothing', () => {
  const c = clock();
  const w = createMarkWaits(c.io);
  w.sending(1);
  w.sent(['alert']);
  w.answered('alert');
  c.advance(MARK_WAIT_MS * 3);
  assert.equal(w.fresh('alert'), false, 'the answer predates the send');
  w.sending(-1);
  assert.equal(w.fresh('alert'), false, 'the send left: now its answer is awaited');
  c.advance(MARK_WAIT_MS);
  assert.equal(w.fresh('alert'), true, 'and its timeout counts from when it left');
  w.sending(1);
  w.sent(['alert']);
  w.sending(-1);
  w.answered('alert');
  assert.equal(w.fresh('alert'), true, 'an answer after it left ends the wait');
});

test('a second send restarts the wait, and the part tells subscribers only of a change', () => {
  const c = clock();
  const w = createMarkWaits(c.io);
  let heard = 0;
  w.part.subscribe(() => heard++);
  w.sent(['alert']);
  c.advance(MARK_WAIT_MS - 100);
  w.sent(['alert']);
  assert.equal(heard, 1, 'already waiting: no change to tell');
  c.advance(200);
  assert.equal(w.fresh('alert'), false, 'the second send restarted the wait');
  c.advance(MARK_WAIT_MS);
  assert.equal(w.fresh('alert'), true);
  assert.equal(heard, 2);
  w.sent(['a', 'b']);
  w.dispose();
  assert.equal(c.pending(), 0, 'dispose clears every timer');
});
