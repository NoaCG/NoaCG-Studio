// guards: src/control/cueShare.ts
//
// ONE SET OF VALUES ACROSS PRODUCTION PAGES (#783): a page announces each save of its own that
// reached the server, at most once a second, and pulls when another page announces one. Reveal
// waiting for that pull is in scripts/graphic-verbs.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';

const { createCueShare, createSaveWatch, cuesHash, SHARE_GRAPHIC, ANNOUNCE_GAP_MS, PRESS_WAIT_MS, PULL_GIVE_UP_MS } = await import('../src/control/cueShare.ts');

const settle = () => new Promise((resolve) => setImmediate(resolve));

function rig({ published = true } = {}) {
  let now = 0;
  const timers = [];
  const staged = [];
  const pulls = [];
  let renders = 0;
  const cues = { hash: 'h0' };
  const share = createCueShare('me', {
    hash: () => cues.hash,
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
  return { share, staged, pulls, advance, cues, renders: () => renders };
}

const row = (by, rev) => ({ t: 'staged', data: { '@by': by, '@rev': rev } });

test('a confirmed save is announced with its cues hash, at most once a second, and only cues the log has not seen', () => {
  const r = rig();
  // A page that opened holding edits not yet pushed announces them once they confirm.
  r.cues.hash = 'h1';
  r.share.saved();
  assert.deepEqual(r.staged, [{ '@by': 'me', '@rev': 'me:1', '@hash': 'h1' }]);
  r.cues.hash = 'h2';
  r.share.saved();
  r.share.saved();
  assert.equal(r.staged.length, 1, 'saves inside the gap wait');
  r.advance(ANNOUNCE_GAP_MS);
  assert.deepEqual(r.staged[1], { '@by': 'me', '@rev': 'me:2', '@hash': 'h2' }, 'and go as one');
  r.advance(ANNOUNCE_GAP_MS);
  r.share.saved();
  assert.equal(r.staged.length, 2, 'the same cues are not announced twice');
});

test('a change this page pulled is not announced again, and a matching announcement pulls nothing', async () => {
  const r = rig();
  r.cues.hash = 'h0';
  // The phone announces h1; this page pulls it and its sync then confirms: no echo.
  r.share.heard(SHARE_GRAPHIC, { t: 'staged', data: { '@by': 'phone', '@rev': 'phone:1', '@hash': 'h1' } });
  assert.equal(r.pulls.length, 1);
  r.cues.hash = 'h1';
  r.pulls[0]();
  await settle();
  r.share.saved();
  assert.deepEqual(r.staged, []);
  // A tablet announces what this page already holds: nothing to pull.
  r.share.heard(SHARE_GRAPHIC, { t: 'staged', data: { '@by': 'tablet', '@rev': 'tablet:1', '@hash': 'h1' } });
  assert.equal(r.pulls.length, 1);
  // A write made here after that is news, even if a pull was out when it was made.
  r.cues.hash = 'h2';
  r.share.saved();
  assert.deepEqual(r.staged, [{ '@by': 'me', '@rev': 'me:1', '@hash': 'h2' }]);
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

test('two pages whose hashes never agree do not answer each other for ever', async () => {
  const r = rig();
  r.cues.hash = 'mine';
  r.share.saved();
  assert.equal(r.staged.length, 1);
  // The other page holds the same cues but hashes them as 'theirs'; it pulled and announced.
  r.share.heard(SHARE_GRAPHIC, { t: 'staged', data: { '@by': 'phone', '@rev': 'phone:1', '@hash': 'theirs' } });
  r.pulls[0]();
  await settle();
  r.advance(ANNOUNCE_GAP_MS);
  r.share.saved();
  assert.equal(r.staged.length, 1, 'cues unchanged since this page announced them: nothing new to say');
  // A real change after that is announced, even back to an earlier value.
  r.cues.hash = 'changed';
  r.share.saved();
  assert.equal(r.staged.length, 2);
  r.advance(ANNOUNCE_GAP_MS);
  r.share.heard(SHARE_GRAPHIC, { t: 'staged', data: { '@by': 'phone', '@rev': 'phone:2', '@hash': 'other' } });
  r.cues.hash = 'mine';
  r.share.saved();
  assert.equal(r.staged.length, 3);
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

test('the save watch: a team save that cleared, or the account sync confirming after it was unconfirmed', () => {
  let confirmed = 0;
  const w = createSaveWatch(() => confirmed++);
  w.syncPhase('synced');
  assert.equal(confirmed, 0, 'already confirmed when watched');
  w.syncPhase('pending');
  w.syncPhase('syncing');
  w.syncPhase('synced');
  assert.equal(confirmed, 1);
  w.syncPhase('synced');
  w.syncPhase('error');
  w.syncPhase('synced');
  assert.equal(confirmed, 1, 'an error is not a pending write');
  w.teamSaving('pending');
  w.teamSaving('failed');
  w.teamSaving(undefined);
  assert.equal(confirmed, 1, 'a failed save is not a landing');
  w.teamSaving('pending');
  w.teamSaving(undefined);
  assert.equal(confirmed, 2);
});

test('cuesHash is the same for the same cues whatever order their values were written in', () => {
  const a = cuesHash([{ id: 'q1', label: 'Q1', values: { correctAnswer: 'B', question: 'Red?' } }]);
  const b = cuesHash([{ id: 'q1', label: 'Q1', values: { question: 'Red?', correctAnswer: 'B' } }]);
  const c = cuesHash([{ id: 'q1', label: 'Q1', values: { question: 'Red?', correctAnswer: 'C' } }]);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{8}$/);
});

test('cuesHash moves with a cue\'s typed data and with a place or size, of the cue or its graphic (#3998)', () => {
  const cue = { id: 'q1', label: 'Q1', values: { f0: 'A' } };
  const plain = cuesHash([cue]);
  assert.equal(cuesHash([cue], [{ id: 'g1' }]), plain, 'nothing adjusted hashes as on an older page');
  const hashes = [plain, cuesHash([{ ...cue, adjust: { x: 1, y: 2 } }]), cuesHash([{ ...cue, typed: { values: { f1: 2 } } }]), cuesHash([cue], [{ id: 'g1', adjust: { x: 1 } }])];
  assert.equal(new Set(hashes).size, hashes.length);
  assert.equal(cuesHash([{ ...cue, adjust: { y: 2, x: 1 } }]), hashes[1]);
});

test('dispose drops an announcement still waiting for its gap', () => {
  const r = rig();
  r.cues.hash = 'h1';
  r.share.saved();
  r.cues.hash = 'h2';
  r.share.saved();
  r.share.dispose();
  r.advance(ANNOUNCE_GAP_MS);
  assert.equal(r.staged.length, 1);
});
