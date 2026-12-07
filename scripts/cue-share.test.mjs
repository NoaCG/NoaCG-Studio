// guards: src/control/cueShare.ts
//
// ONE SET OF VALUES ACROSS PRODUCTION PAGES (#783): a page announces each save of its own that
// reached the server, at most once a second, and pulls when another page announces one. Reveal
// waiting for that pull is in scripts/graphic-verbs.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';

const { createCueShare, SHARE_GRAPHIC, ANNOUNCE_GAP_MS, PRESS_WAIT_MS } = await import('../src/control/cueShare.ts');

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
  let first = false;
  void r.share.settled().then(() => (first = true));
  await settle();
  assert.equal(first, true);
  r.share.heard(SHARE_GRAPHIC, row('phone', 'phone:1'));
  let done = false;
  void r.share.settled().then(() => (done = true));
  r.advance(PRESS_WAIT_MS - 1);
  await settle();
  assert.equal(done, false);
  r.advance(1);
  await settle();
  assert.equal(done, true);
});

test('dispose drops an announcement still waiting for its gap', () => {
  const r = rig();
  r.share.saved();
  r.share.saved();
  r.share.dispose();
  r.advance(ANNOUNCE_GAP_MS);
  assert.equal(r.staged.length, 1);
});
