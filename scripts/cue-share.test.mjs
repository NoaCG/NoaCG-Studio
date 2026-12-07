// guards: src/control/cueShare.ts
//
// ONE SET OF VALUES ACROSS PRODUCTION PAGES (#783): a page announces each save of its own that
// reached the server, at most once a second, and pulls when another page announces one. Reveal
// waiting for that pull is in scripts/graphic-verbs.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';

const { createCueShare, createSaveWatch, SHARE_GRAPHIC, ANNOUNCE_GAP_MS, PRESS_WAIT_MS, PULL_GIVE_UP_MS } = await import('../src/control/cueShare.ts');

const settle = () => new Promise((resolve) => setImmediate(resolve));

function rig({ published = true } = {}) {
  let now = 0;
  const timers = [];
  const staged = [];
  const pulls = [];
  let renders = 0;
  const share = createCueShare('me', {
    stage: (data) => (published ? (staged.push(data), Promise.resolve()) : null),
    pull: () => {
      let resolve;
      const p = new Promise((r) => (resolve = r));
      pulls.push(resolve);
      return p;
    },
    rendered: () => (renders++, Promise.resolve()),
    setTimeout: (fn, ms) => {
      const t = { fn, at: now + ms, done: false };
      timers.push(t);
      return t;
    },
    clearTimeout: (t) => t && (t.done = true),
    now: () => now,
  });
  const advance = (ms) => {
    now += ms;
    for (const t of timers) if (!t.done && t.at <= now) (t.done = true), t.fn();
  };
  return { share, staged, pulls, advance, renders: () => renders };
}

const row = (by, rev) => ({ t: 'staged', data: { '@by': by, '@rev': rev } });

test('a save of its own is announced under its page, at most once a second, the last one trailing', () => {
  const r = rig();
  r.share.saved();
  assert.deepEqual(r.staged, [{ '@by': 'me', '@rev': 'me:1' }]);
  r.share.saved();
  r.share.saved();
  assert.equal(r.staged.length, 1, 'saves inside the gap wait');
  r.advance(ANNOUNCE_GAP_MS);
  assert.deepEqual(r.staged, [{ '@by': 'me', '@rev': 'me:1' }, { '@by': 'me', '@rev': 'me:2' }], 'and go as one');
});

test('an unpublished production announces nothing and does not fail', () => {
  const r = rig({ published: false });
  r.share.saved();
  assert.deepEqual(r.staged, []);
});

test('another page\'s announcement pulls once; its own echo, a repeat and another graphic\'s row do not', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, row('me', 'me:1'));
  r.share.heard('Score', row('phone', 'phone:1'));
  r.share.heard(SHARE_GRAPHIC, { t: 'update', data: { '@by': 'phone', '@rev': 'phone:1' } });
  assert.equal(r.pulls.length, 0);
  r.share.heard(SHARE_GRAPHIC, row('phone', 'phone:1'));
  r.share.heard(SHARE_GRAPHIC, row('phone', 'phone:1'));
  assert.equal(r.pulls.length, 1);
  r.pulls[0]();
  await settle();
  assert.equal(r.renders(), 1, 'the pull counts once the page rendered it');
});

test('an announcement heard during a pull pulls again after it, since the first may have read too early', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, row('phone', 'phone:1'));
  r.share.heard(SHARE_GRAPHIC, row('phone', 'phone:2'));
  r.share.heard(SHARE_GRAPHIC, row('tablet', 'tablet:1'));
  assert.equal(r.pulls.length, 1);
  let done = false;
  void r.share.settled().then(() => (done = true));
  r.pulls[0]();
  await settle();
  assert.equal(r.pulls.length, 2, 'one more pull for both');
  assert.equal(done, false, 'a press still waits');
  r.pulls[1]();
  await settle();
  assert.equal(done, true);
});

test('with nothing owed a press goes at once; an owed pull that never answers holds it at most PRESS_WAIT_MS', async () => {
  const r = rig();
  let first;
  void r.share.settled().then((v) => (first = v));
  await settle();
  assert.equal(first, true);
  r.share.heard(SHARE_GRAPHIC, row('phone', 'phone:1'));
  let done;
  void r.share.settled().then((v) => (done = v));
  r.advance(PRESS_WAIT_MS - 1);
  await settle();
  assert.equal(done, undefined);
  r.advance(1);
  await settle();
  assert.equal(done, false, 'it went without the pull, and says so');
});

test('a pull that never answers is given up, and the next announcement pulls afresh', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, row('phone', 'phone:1'));
  assert.equal(r.pulls.length, 1);
  r.advance(PULL_GIVE_UP_MS);
  await settle();
  await settle();
  let now;
  void r.share.settled().then((v) => (now = v));
  await settle();
  assert.equal(now, true, 'nothing owed any more');
  r.share.heard(SHARE_GRAPHIC, row('phone', 'phone:2'));
  assert.equal(r.pulls.length, 2);
});

test('own saves: a team save that cleared, or any personal write confirmed by a later pass; never a pull-only pass', () => {
  let landed = 0;
  let record = 'v1';
  const w = createSaveWatch(() => landed++, () => record);
  // A pass that only pulled, the boot pass, and a write to something else announce nothing.
  w.syncPhase('syncing');
  w.syncPhase('synced');
  w.wrote();
  w.syncPhase('pending');
  w.syncPhase('synced');
  assert.equal(landed, 0);
  // A write that is not typing (a Stop's result, an accepted live value, an undo): it counts.
  record = 'v2';
  w.wrote();
  w.syncPhase('synced');
  assert.equal(landed, 0, 'the pass already ending is not the one that carried it');
  w.syncPhase('pending');
  w.syncPhase('syncing');
  w.syncPhase('synced');
  assert.equal(landed, 1);
  w.syncPhase('syncing');
  w.syncPhase('synced');
  assert.equal(landed, 1, 'once per write');
  // What this page's own pull brings in is not this page's save.
  w.pullStarted();
  record = 'v3-from-the-phone';
  w.wrote();
  w.pullEnded();
  w.syncPhase('pending');
  w.syncPhase('synced');
  assert.equal(landed, 1);
  // Team: pending then cleared; a failed save is not a landing.
  w.teamSaving('pending');
  w.teamSaving('failed');
  w.teamSaving(undefined);
  assert.equal(landed, 1);
  w.teamSaving('pending');
  w.teamSaving(undefined);
  assert.equal(landed, 2);
  w.teamSaving(undefined);
  assert.equal(landed, 2);
});

test('dispose drops an announcement still waiting for its gap', () => {
  const r = rig();
  r.share.saved();
  r.share.saved();
  r.share.dispose();
  r.advance(ANNOUNCE_GAP_MS);
  assert.equal(r.staged.length, 1);
});
