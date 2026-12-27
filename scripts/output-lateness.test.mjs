// guards: src/output/lateness.ts
//
// Which rows of the log are late on an output page that was hidden (#4619), and when they were
// sent, with the clock faked. What the graphic draws is e2e/output-first-paint.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';

const { createLateness } = await import('../src/output/lateness.ts');

const START = Date.parse('2026-12-27T12:00:00Z');
/** `ahead`: how far this computer's clock is ahead of the server's. */
function rig(ahead = 0, shown = true) {
  let t = START;
  const late = createLateness(shown, () => t);
  return {
    late,
    pass: (ms) => void (t += ms),
    now: () => t,
    /** The server's time of something sent `ago` ms ago. */
    sent: (ago = 0) => new Date(t - ahead - ago).toISOString(),
    readToEnd: () => { late.reading(); late.level(); },
  };
}

test('a page that was never hidden has no late rows', () => {
  const r = rig();
  r.pass(60_000);
  assert.equal(r.late.sentAt(r.sent(30_000)), null);
});

test('sent before the return is late, sent after it is not', () => {
  const r = rig();
  r.late.visible(false);
  r.pass(60_000);
  r.late.visible(true);
  r.pass(500);
  assert.equal(r.late.sentAt(r.sent(20_500)), r.now() - 20_500);
  assert.equal(r.late.sentAt(r.sent(100)), null);
});

test('a failed read, and one that began before the return, leave the rows late; a read to the end since then does not', () => {
  const r = rig();
  r.late.visible(false);
  r.pass(60_000);
  r.late.reading();
  r.pass(100);
  r.late.visible(true);
  r.late.level();
  const old = r.sent(100);
  assert.notEqual(r.late.sentAt(old), null, 'the read that was already out');
  r.late.reading();
  r.pass(5_000);
  assert.notEqual(r.late.sentAt(r.sent(6_000)), null, 'the read that failed');
  r.readToEnd();
  assert.equal(r.late.sentAt(old), null);
});

test('two returns during one slow read: the second counts', () => {
  const r = rig();
  r.late.visible(false);
  r.pass(10_000);
  r.late.visible(true);
  r.late.reading();
  r.pass(1_000);
  r.late.visible(false);
  r.pass(10_000);
  r.late.visible(true);
  r.late.level();
  assert.notEqual(r.late.sentAt(r.sent(5_000)), null);
});

test('while the page is hidden every row read runs at its own time', () => {
  const r = rig(0, false);
  r.pass(30_000);
  assert.equal(r.late.sentAt(r.sent(20_000)), r.now() - 20_000);
  r.late.visible(true);
  assert.notEqual(r.late.sentAt(r.sent(20_000)), null, 'a page that opened hidden');
});

for (const ahead of [5_000, -5_000]) {
  test(`this computer's clock ${ahead} ms off: a live row shows it, so a new Take is not old and an old Out is`, () => {
    const r = rig(ahead);
    r.late.live(r.sent(80));
    r.late.live(r.sent(300));
    r.late.visible(false);
    r.pass(60_000);
    r.late.visible(true);
    r.pass(400);
    assert.equal(r.late.sentAt(r.sent(200)), null, 'sent after the return');
    assert.equal(r.late.sentAt(r.sent(3_000)), r.now() - 2_920);
  });
}

test('a row is never older than the last read that reached the end, nor from the future', () => {
  const r = rig(3_600_000);
  r.pass(20_000);
  r.readToEnd();
  r.late.visible(false);
  r.pass(10_000);
  assert.equal(r.late.sentAt(new Date(r.now() - 9e6).toISOString()), r.now() - 10_000);
  assert.equal(r.late.sentAt(new Date(r.now() + 9e6).toISOString()), r.now());
});

test('a row with no time, or one that cannot be read, is not late', () => {
  const r = rig(0, false);
  r.late.live(undefined);
  r.late.live('never');
  assert.equal(r.late.sentAt(undefined), null);
  assert.equal(r.late.sentAt('never'), null);
});

test('a clock that is behind shows in the rows a read brings, before any live one', () => {
  const r = rig(-5_000);
  r.late.visible(false);
  r.pass(60_000);
  r.late.visible(true);
  r.pass(1_000);
  r.late.read(r.sent(50_000));
  assert.equal(r.late.sentAt(r.sent(3_000)), null, 'nothing shows it yet');
  r.late.read(r.sent(100));
  assert.equal(r.late.sentAt(r.sent(3_000)), r.now() - 2_900);
});
