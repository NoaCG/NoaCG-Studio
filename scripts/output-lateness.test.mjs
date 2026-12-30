// guards: src/output/lateness.ts
//
// Which rows of the log are late on an output page that was hidden (#4619), or that stayed visible
// and lost its connection (#5017), and when they were sent, with the clock faked. What the graphic
// draws is e2e/output-first-paint.spec.ts and e2e/output-typed-recovery.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';

const { catchUpTimes, createLateness, NOW } = await import('../src/output/lateness.ts');

const START = Date.parse('2026-12-27T12:00:00Z');
/** `ahead`: how far this computer's clock is ahead of the server's. */
function rig(ahead = 0, shown = true) {
  let t = START;
  let steady = 0;
  const late = createLateness(shown, () => t, () => steady);
  return {
    late,
    pass: (ms) => void ((t += ms), (steady += ms)),
    /** Somebody sets this computer's clock: the server's time does not move with it. */
    setClock: (ms) => void ((t += ms), (ahead += ms)),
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

// ── A page that stayed visible (#5017) ──

/** `rows`: [graphic, command, sent this many ms ago]. */
function timesOf(r, rows, { live = false, onAir = [], packages = [] } = {}) {
  const log = rows.map(([graphic, t, ago], i) => ({ id: 0, seq: i + 1, graphic, msg: { t }, created_at: r.sent(ago) }));
  const times = catchUpTimes(log, live, r.late, { onAir: (g) => onAir.includes(g), isPackage: (g) => packages.includes(g) }, r.now);
  return times.map((at) => (at === null || at === NOW ? at : r.now() - at));
}
/** Level with the log, one live row seen, then the connection gone for `ms`. */
function gone(ms, ahead = 0) {
  const r = rig(ahead);
  r.late.live(r.sent(0));
  r.readToEnd();
  r.pass(ms);
  r.late.reading();
  return r;
}

test('a missed goal is over with the score that follows it; other graphics, and commands without an event, are as they were', () => {
  assert.deepEqual(
    timesOf(gone(60_000), [['Score', 'event', 30_000], ['Bug', 'play', 25_000], ['Score', 'update', 4_000], ['Strap', 'stop', 20_000]], { onAir: ['Score', 'Strap'] }),
    [30_000, null, 4_000, null],
  );
});

test('a goal at most five seconds old plays', () => {
  const r = gone(60_000);
  assert.deepEqual(timesOf(r, [['Score', 'event', 5_000]], { onAir: ['Score'] }), [null]);
  assert.deepEqual(timesOf(r, [['Score', 'event', 5_001]], { onAir: ['Score'] }), [5_001]);
  assert.deepEqual(timesOf(r, [['Score', 'event', 30_000], ['Score', 'event', 1_000]], { onAir: ['Score'] }), [30_000, NOW]);
});

test('what comes after the old goal animates, in one task with it: an Out, or a Take of another cue', () => {
  const r = gone(60_000);
  assert.deepEqual(timesOf(r, [['Score', 'event', 30_000], ['Score', 'stop', 20_000]], { onAir: ['Score'] }), [30_000, NOW]);
  assert.deepEqual(
    timesOf(r, [['Card', 'play', 40_000], ['Card', 'event', 30_000], ['Card', 'update', 21_000], ['Card', 'play', 20_000]]),
    [40_000, 30_000, 21_000, NOW],
  );
});

test('taken, goal and out while it was gone: a graphic that was off air is not drawn', () => {
  const r = gone(60_000);
  const rows = [['Card', 'play', 40_000], ['Card', 'event', 30_000], ['Card', 'stop', 20_000]];
  assert.deepEqual(timesOf(r, rows), [40_000, 30_000, 20_000]);
  assert.deepEqual(timesOf(r, rows, { onAir: ['Card'] }), [40_000, 30_000, NOW]);
});

test('a package, and a status row, are left as they were', () => {
  assert.deepEqual(timesOf(gone(60_000), [['Pack', 'event', 30_000], ['Score', 'cue', 30_000], ['Score', 'event', 30_000]], { packages: ['Pack'] }), [null, null, 30_000]);
});

test('a page just shown again keeps the time of what was sent before, and an event after it that is not old plays', () => {
  const r = gone(60_000);
  r.late.visible(false);
  r.pass(60_000);
  r.late.visible(true);
  r.pass(1_000);
  assert.deepEqual(timesOf(r, [['Score', 'play', 3_000], ['Score', 'event', 2_000], ['Score', 'event', 500]]), [3_000, 2_000, null]);
});

for (const ahead of [8_000, -8_000]) {
  test(`a goal is judged with this computer's clock ${ahead} ms off, once a live row has shown it`, () => {
    const r = gone(60_000, ahead);
    assert.deepEqual(timesOf(r, [['Score', 'event', 2_000]]), [null]);
    assert.deepEqual(timesOf(r, [['Score', 'event', 30_000]]), [30_000]);
  });
}

test('a goal is no older than the last read that reached the end, but the opening of the page is no such read', () => {
  const r = rig(3_600_000);
  r.pass(20_000);
  r.readToEnd();
  r.pass(3_000);
  assert.deepEqual(timesOf(r, [['Score', 'event', 1_000]]), [null]);
  const opened = rig();
  opened.pass(3_000);
  assert.deepEqual(timesOf(opened, [['Score', 'event', 600_000]]), [600_000]);
});

test('old rows that a stalled connection lets go are over, however many, and teach nothing', () => {
  const r = gone(60_000);
  for (let i = 0; i < 40; i += 1) {
    assert.deepEqual(timesOf(r, [['Score', 'event', 50_000 - i * 1_000]], { live: true, onAir: ['Score'] })[0] !== null, 50_000 - i * 1_000 > 5_000);
    r.late.live(r.sent(50_000 - i * 1_000));
  }
  assert.deepEqual(timesOf(r, [['Score', 'event', 100]], { live: true }), [null]);
});

test('a live goal plays when nothing recent says that it is old: the first row, after ten quiet minutes, and after the clock was set', () => {
  assert.deepEqual(timesOf(rig(60_000), [['Score', 'event', 0]], { live: true }), [null]);
  const quiet = gone(700_000);
  assert.deepEqual(timesOf(quiet, [['Score', 'event', 9_000]], { live: true }), [null]);
  const set = gone(60_000);
  set.setClock(3_600_000);
  assert.deepEqual(timesOf(set, [['Score', 'event', 100]], { live: true }), [null]);
  set.late.live(set.sent(100));
  assert.deepEqual(timesOf(set, [['Score', 'event', 200]], { live: true }), [null]);
  assert.deepEqual(timesOf(set, [['Score', 'event', 30_000]]), [29_900], 'and a read one is judged by the new clock');
});
