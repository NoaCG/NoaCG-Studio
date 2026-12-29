// guards: src/control/cueShare.ts
//
// ONE SET OF VALUES ACROSS PRODUCTION PAGES (#783): a page announces each save of its own that
// reached the server, at most once a second, and pulls when another page announces one. Reveal
// waiting for that pull is in scripts/graphic-verbs.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';

const { createCueShare, createSaveWatch, cuesHash, SHARE_GRAPHIC, ANNOUNCE_GAP_MS, PRESS_WAIT_MS, PULL_GIVE_UP_MS, TRY_MS, LOOK_AGAIN_MS, NEW_LOG_WAIT_MS } = await import('../src/control/cueShare.ts');

const settle = () => new Promise((resolve) => setImmediate(resolve));

function rig({ published = true, team = false } = {}) {
  let now = 0;
  const timers = [];
  const staged = [];
  const pulls = [];
  let renders = 0;
  const cues = { hash: 'h0' };
  // `readAt`: when the newest read that brought the production in started, whoever asked for it.
  const world = { published, unsaved: false, readAt: -Infinity, stage: () => Promise.resolve(), unsaid: 0 };
  const share = createCueShare('me', {
    hash: () => cues.hash,
    stage: (data) => (world.published ? (staged.push(data), world.stage()) : null),
    readSince: (at) => world.readAt >= at,
    mayLookAgain: () => !team && !world.unsaved,
    unsaid: () => world.unsaid++,
    random: () => 0.5,
    pull: () => {
      let resolve;
      const p = new Promise((r) => (resolve = r));
      const at = now;
      pulls.push((outcome = 'read') => {
        if (outcome === 'read') world.readAt = Math.max(world.readAt, at);
        resolve(outcome);
      });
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
  return { share, staged, pulls, advance, cues, world, renders: () => renders };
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
  assert.equal(now, false, 'a press no longer waits, and says that it goes without the save');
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

// ── A READ OR AN ANNOUNCEMENT THAT FAILS IS TRIED AGAIN (#5059) ──

const from = (by, n, hash) => ({ t: 'staged', data: { '@by': by, '@rev': `${by}:${n}`, ...(hash ? { '@hash': hash } : {}) } });
/** What a press gets at once, or 'waits'. */
const press = async (r) => {
  const got = { now: 'waits' };
  void r.share.settled().then((v) => (got.now = v));
  await settle();
  return got;
};
const answer = async (r, n, outcome) => {
  r.pulls[n](outcome);
  await settle();
};
const refusal = () => Promise.reject(new Error('made up'));

test('a refused read is tried again after each wait, and the cues it brings end it', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  await answer(r, 0, 'refused');
  r.advance(TRY_MS[0] - 1);
  assert.equal(r.pulls.length, 1);
  r.advance(1);
  assert.equal(r.pulls.length, 2, 'a try 1 s after the first refusal');
  await answer(r, 1, 'refused');
  r.advance(TRY_MS[1] - 1);
  assert.equal(r.pulls.length, 2, 'the next counts from the end of that one');
  r.advance(1);
  r.cues.hash = 'h1';
  await answer(r, 2);
  r.advance(60_000);
  assert.equal(r.pulls.length, 3);
  assert.equal((await press(r)).now, true);
});

test('a read refused every time stops after three tries, and every later press says it goes without the save', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  for (let i = 0; i <= TRY_MS.length; i++) {
    await answer(r, i, 'refused');
    r.advance(TRY_MS[i] ?? 60_000);
  }
  assert.equal(r.pulls.length, 1 + TRY_MS.length);
  assert.equal((await press(r)).now, false);
  assert.equal((await press(r)).now, false, 'and at once, each time');
  // A read somebody else made since brought the production in, though these cues hash otherwise.
  r.world.readAt = Infinity;
  assert.equal((await press(r)).now, true);
});

test('a read that something else repeats gets no try here; a press goes at once and says so', async () => {
  const r = rig();
  r.advance(100);
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  await answer(r, 0, 'away');
  r.advance(60_000);
  assert.equal(r.pulls.length, 1);
  assert.equal((await press(r)).now, false);
  r.world.readAt = 99;
  assert.equal((await press(r)).now, false, 'a read that started before the announcement may lack the save');
  r.world.readAt = 100;
  assert.equal((await press(r)).now, true, 'the poll or the retry has read it');
});

test('an answered read without the announced cues is followed by one more, and presses do not wait for that', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  await answer(r, 0);
  assert.equal((await press(r)).now, true);
  r.advance(LOOK_AGAIN_MS);
  assert.equal(r.pulls.length, 2);
  await answer(r, 1);
  r.advance(60_000);
  assert.equal(r.pulls.length, 2, 'two pages whose hashes never agree cost one extra read');
});

test('no second look for a team production, over an unsaved edit, for an announcement without a hash, or once the cues are here', async () => {
  for (const [why, r, hash] of [['team', rig({ team: true }), 'h1'], ['unsaved', rig(), 'h1'], ['no hash', rig(), undefined], ['rendered late', rig(), 'h1']]) {
    r.world.unsaved = why === 'unsaved';
    r.share.heard(SHARE_GRAPHIC, from('phone', 1, hash));
    await answer(r, 0);
    if (why === 'rendered late') r.cues.hash = 'h1';
    r.advance(60_000);
    assert.equal(r.pulls.length, 1, why);
  }
});

test('a try compares first: what a focus pass brought meanwhile is not read again', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  await answer(r, 0, 'refused');
  r.cues.hash = 'h1';
  r.advance(60_000);
  assert.equal(r.pulls.length, 1);
});

test('a newer announcement during a wait reads at once and has its own tries', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  await answer(r, 0, 'refused');
  r.share.heard(SHARE_GRAPHIC, from('phone', 2, 'h2'));
  assert.equal(r.pulls.length, 2);
  r.advance(TRY_MS[0]);
  assert.equal(r.pulls.length, 2, 'the older try is gone');
  await answer(r, 1, 'refused');
  r.advance(TRY_MS[0]);
  assert.equal(r.pulls.length, 3);
  // Back to what this page holds: nothing is missing, and nothing more is read.
  r.share.heard(SHARE_GRAPHIC, from('phone', 3, 'h0'));
  await answer(r, 2, 'refused');
  r.advance(60_000);
  assert.equal(r.pulls.length, 3);
  assert.equal((await press(r)).now, true);
});

test('a press while a try waits starts it, presses share it, and it says what came', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  await answer(r, 0, 'refused');
  const [one, two] = [await press(r), await press(r)];
  assert.equal(r.pulls.length, 2, 'one read for both, now');
  assert.deepEqual([one.now, two.now], ['waits', 'waits']);
  await answer(r, 1, 'refused');
  assert.deepEqual([one.now, two.now], [false, false], 'refused again: they go, and say so');
  r.advance(TRY_MS[1]);
  const third = await press(r);
  assert.equal(third.now, 'waits', 'a press joins a try that is out');
  assert.equal(r.pulls.length, 3);
  r.cues.hash = 'h1';
  await answer(r, 2);
  assert.equal(third.now, true);
});

test('once a read has failed, one press waits in full for its announcement and the next ones go at once, until a newer one', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  await answer(r, 0, 'refused');
  const first = await press(r);
  assert.deepEqual([first.now, r.pulls.length], ['waits', 2], 'its try starts now');
  r.advance(PRESS_WAIT_MS);
  await settle();
  assert.equal(first.now, false);
  assert.equal((await press(r)).now, false, 'while the try is out');
  await answer(r, 1, 'refused');
  assert.equal((await press(r)).now, false, 'nor for the next try');
  assert.equal(r.pulls.length, 2, 'which keeps its time');
  r.share.heard(SHARE_GRAPHIC, from('phone', 2, 'h2'));
  assert.equal((await press(r)).now, 'waits');
});

test('while a slow first read has not failed, every press has its own wait and gets what it brings', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  const update = await press(r);
  r.advance(PRESS_WAIT_MS);
  await settle();
  assert.equal(update.now, false);
  const reveal = await press(r);
  assert.equal(reveal.now, 'waits');
  r.cues.hash = 'h1';
  await answer(r, 0);
  assert.equal(reveal.now, true);
});

test('the second look holds no press and says nothing untrue: a read has brought the production in', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  await press(r);
  r.advance(PRESS_WAIT_MS);
  await answer(r, 0);
  r.advance(LOOK_AGAIN_MS);
  assert.equal(r.pulls.length, 2, 'the second look is out');
  assert.equal((await press(r)).now, true);
  await answer(r, 1, 'refused');
  assert.equal((await press(r)).now, true, 'nor when it fails');
});

test('a press while the read is out waits for nothing once the page holds the announced cues', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  r.cues.hash = 'h1';
  assert.equal((await press(r)).now, true);
  assert.equal((await press(r)).now, true, 'the second one too');
  // The same after an announcement of what this page already holds.
  const back = rig();
  back.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  back.share.heard(SHARE_GRAPHIC, from('phone', 2, 'h0'));
  assert.equal((await press(back)).now, true);
});

test('another read that finishes while a try is out does not let a press go before the page shows it', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  await answer(r, 0, 'refused');
  const first = await press(r);
  r.world.readAt = Infinity;
  assert.equal((await press(r)).now, 'waits');
  await answer(r, 1);
  assert.equal(first.now, true);
});

test('an edit begun before the second look is due keeps it from reading', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  await answer(r, 0);
  r.world.unsaved = true;
  r.advance(LOOK_AGAIN_MS);
  assert.equal(r.pulls.length, 1);
});

test('a read given up counts for what it comes to in the end, unless a newer one is out', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  r.advance(PULL_GIVE_UP_MS);
  await settle();
  r.advance(60_000);
  assert.equal(r.pulls.length, 1, 'still out: no second read beside it');
  assert.equal((await press(r)).now, false);
  await answer(r, 0, 'refused');
  r.advance(TRY_MS[0]);
  assert.equal(r.pulls.length, 2, 'refused after all: tried again');

  const late = rig();
  late.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  late.advance(PULL_GIVE_UP_MS);
  await settle();
  late.share.heard(SHARE_GRAPHIC, from('phone', 2, 'h2'));
  await answer(late, 0);
  assert.equal((await press(late)).now, 'waits', 'an older read brought nothing newer');
  await answer(late, 1, 'refused');
  late.advance(TRY_MS[0]);
  assert.equal(late.pulls.length, 3, 'the newer read decides');
});

test('a refused announcement goes again with its number, and after the last try the page says so once', async () => {
  const r = rig();
  r.world.stage = refusal;
  r.cues.hash = 'h1';
  r.share.saved();
  for (const wait of TRY_MS) {
    await settle();
    r.advance(wait - 1);
    const before = r.staged.length;
    r.advance(1);
    assert.equal(r.staged.length, before + 1);
  }
  await settle();
  r.advance(60_000);
  assert.equal(r.staged.length, 1 + TRY_MS.length);
  assert.ok(r.staged.every((d) => d['@rev'] === 'me:1' && d['@hash'] === 'h1'));
  assert.equal(r.world.unsaid, 1);
  // Forgotten: the next confirmed save of the same cues is announced.
  r.world.stage = () => Promise.resolve();
  r.share.saved();
  assert.equal(r.staged.at(-1)['@rev'], 'me:2');
});

test('an announcement that failed is not taken for made: h1 refused, h2 typed, back to h1; and h1 whose answer was lost, back to h0', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h0'));
  r.world.stage = refusal;
  r.cues.hash = 'h1';
  r.share.saved();
  await settle();
  r.world.stage = () => Promise.resolve();
  r.cues.hash = 'h2';
  r.advance(TRY_MS[0]);
  assert.equal(r.staged.length, 1, 'cues changed since: their own save announces them');
  for (const back of ['h1', 'h0']) {
    r.cues.hash = back;
    r.advance(ANNOUNCE_GAP_MS);
    r.share.saved();
    assert.equal(r.staged.at(-1)['@hash'], back);
  }
});

test('its own echo proves that an announcement arrived, before the error or during the wait', async () => {
  for (const echoFirst of [true, false]) {
    const r = rig();
    let fail;
    r.world.stage = () => new Promise((_, no) => (fail = no));
    r.cues.hash = 'h1';
    r.share.saved();
    const echo = () => r.share.heard(SHARE_GRAPHIC, from('me', 1, 'h1'));
    if (echoFirst) echo();
    fail(new Error('answer lost'));
    await settle();
    if (!echoFirst) echo();
    r.advance(60_000);
    r.share.saved();
    assert.equal(r.staged.length, 1);
    assert.equal(r.world.unsaid, 0);
    assert.equal(r.pulls.length, 0);
  }
});

test('only the newest announcement counts: number 1 failing or heard after number 2 went, the same cues or not', async () => {
  for (const second of ['h2', 'h1']) {
    const r = rig();
    const fails = [];
    r.world.stage = () => new Promise((_, no) => fails.push(no));
    r.cues.hash = 'h1';
    r.share.saved();
    if (second === 'h1') {
      // h1, h2, h1: both the first and the third carry the same cues.
      r.cues.hash = 'h2';
      r.advance(ANNOUNCE_GAP_MS);
      r.share.saved();
    }
    r.cues.hash = second;
    r.advance(ANNOUNCE_GAP_MS);
    r.share.saved();
    const sent = r.staged.length;
    fails[0](new Error('late'));
    await settle();
    r.advance(60_000);
    assert.equal(r.staged.length, sent, 'the late failure tries nothing');
    fails.at(-1)(new Error('refused'));
    await settle();
    r.share.heard(SHARE_GRAPHIC, from('me', 1, 'h1'));
    r.advance(TRY_MS[0]);
    assert.equal(r.staged.length, sent + 1, 'nor does its echo stop the newest');
    assert.equal(r.staged.at(-1)['@rev'], `me:${sent}`);
  }
});

test("another page's announcement does not cancel a waiting one: it waits for the read and then looks", async () => {
  for (const [ours, brought] of [[false, 'h1'], [true, 'both']]) {
    const r = rig();
    r.world.stage = refusal;
    r.cues.hash = 'h1';
    r.share.saved();
    await settle();
    r.world.stage = () => Promise.resolve();
    r.share.heard(SHARE_GRAPHIC, from('phone', 1, ours ? 'both' : 'theirs'));
    r.advance(TRY_MS[0]);
    assert.equal(r.staged.length, 1, 'the read is still out');
    r.cues.hash = brought;
    await answer(r, 0);
    await settle();
    assert.equal(r.staged.length, ours ? 1 : 2, ours ? 'theirs holds this save too' : 'theirs did not: said again');
  }
});

test('unpublished or closed during a wait, nothing more goes out', async () => {
  for (const end of ['unpublish', 'close']) {
    const r = rig();
    r.world.stage = refusal;
    r.cues.hash = 'h1';
    r.share.saved();
    await settle();
    r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h2'));
    await answer(r, 0, 'refused');
    if (end === 'close') r.share.dispose();
    else r.world.published = false;
    r.advance(TRY_MS[0]);
    r.advance(60_000);
    assert.equal(r.staged.length, 1, end);
    if (end === 'close') assert.equal(r.pulls.length, 1);
  }
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  r.share.dispose();
  await answer(r, 0, 'refused');
  r.advance(60_000);
  assert.equal(r.pulls.length, 1, 'a read that ends after the page is gone starts none');
  // The page came back to it (React's development remount): it tries again as before.
  r.share.heard(SHARE_GRAPHIC, from('phone', 2, 'h2'));
  await answer(r, 1, 'refused');
  r.advance(TRY_MS[0]);
  assert.equal(r.pulls.length, 3);
  await answer(r, 2);
  r.world.stage = refusal;
  r.cues.hash = 'h3';
  r.share.saved();
  await settle();
  r.advance(TRY_MS[0]);
  assert.equal(r.staged.length, 2);
});

// A log ends with its publication, and publishing again starts an empty one (#5070).
const stop = (r) => { r.world.published = false; r.share.logEnded(); };
const hashes = (r) => r.staged.map((d) => d['@hash']);

test('saves made while the production is not published are announced once, after Publish', async () => {
  const r = rig();
  r.cues.hash = 'h1';
  r.share.saved();
  stop(r);
  for (const hash of ['h2', 'h3']) {
    r.advance(ANNOUNCE_GAP_MS);
    r.cues.hash = hash;
    r.share.saved();
  }
  assert.deepEqual(hashes(r), ['h1']);
  r.world.published = true;
  // The save of the publication itself: no second to wait for, since nothing was sent.
  r.share.saved();
  assert.deepEqual(hashes(r), ['h1', 'h3']);
  r.advance(ANNOUNCE_GAP_MS);
  r.share.saved();
  assert.equal(r.staged.length, 2);

  // The first publish of a production that was edited before is the same.
  const first = rig({ published: false });
  first.cues.hash = 'h1';
  first.share.saved();
  first.world.published = true;
  first.share.saved();
  assert.deepEqual(hashes(first), ['h1']);
});

test('the new log has seen nothing: the same cues, and an edit taken back while stopped, are announced again', async () => {
  for (const between of [[], ['h2', 'h1']]) {
    const r = rig();
    r.cues.hash = 'h1';
    r.share.saved();
    r.share.heard(SHARE_GRAPHIC, from('me', 1, 'h1'));
    stop(r);
    // Its echo again, late: it speaks of the log that is gone.
    r.share.heard(SHARE_GRAPHIC, from('me', 1, 'h1'));
    for (const hash of between) {
      r.cues.hash = hash;
      r.share.saved();
    }
    r.world.published = true;
    r.advance(ANNOUNCE_GAP_MS);
    r.share.saved();
    assert.deepEqual(hashes(r), ['h1', 'h1']);
  }
});

test('stopped while an announcement waits for its second or for a try: it goes after Publish', async () => {
  const gap = rig();
  gap.cues.hash = 'h1';
  gap.share.saved();
  gap.cues.hash = 'h2';
  gap.share.saved();
  stop(gap);
  gap.advance(ANNOUNCE_GAP_MS);
  assert.deepEqual(hashes(gap), ['h1']);
  gap.world.published = true;
  gap.share.saved();
  assert.deepEqual(hashes(gap), ['h1', 'h2']);

  const tried = rig();
  tried.world.stage = refusal;
  tried.cues.hash = 'h1';
  tried.share.saved();
  await settle();
  stop(tried);
  tried.advance(TRY_MS[0]);
  assert.equal(tried.staged.length, 1);
  tried.world.stage = () => Promise.resolve();
  tried.world.published = true;
  tried.share.saved();
  assert.deepEqual(hashes(tried), ['h1', 'h1']);
});

test('a page whose log was replaced waits for the announcement, then reads once by itself, and tries again when that fails', async () => {
  const r = rig();
  r.share.logReplaced();
  r.advance(NEW_LOG_WAIT_MS - 1);
  assert.equal(r.pulls.length, 0);
  r.advance(1);
  await answer(r, 0, 'refused');
  r.advance(TRY_MS[0]);
  assert.equal(r.pulls.length, 2);
  await answer(r, 1);
  assert.equal((await press(r)).now, true);
  r.advance(60_000);
  assert.equal(r.pulls.length, 2, 'no second look: what was saved meanwhile is not known');
});

test('a press on a replaced log waits for the announcement and what it brings, and starts no read of its own', async () => {
  const r = rig();
  r.share.logReplaced();
  const first = await press(r);
  assert.deepEqual([first.now, r.pulls.length], ['waits', 0]);
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  await settle();
  assert.equal(first.now, 'waits', 'now for the read');
  r.cues.hash = 'h1';
  await answer(r, 0);
  assert.equal(first.now, true);

  const same = rig();
  same.share.logReplaced();
  const held = await press(same);
  same.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h0'));
  await settle();
  assert.equal(held.now, true, 'the cues it holds: at once');

  // Nobody announces: it goes after the usual wait and says so, the next one at once.
  const alone = rig();
  alone.share.logReplaced();
  const late = await press(alone);
  alone.advance(PRESS_WAIT_MS);
  await settle();
  assert.equal(late.now, false);
  assert.equal((await press(alone)).now, false);
  alone.advance(NEW_LOG_WAIT_MS);
  assert.equal(alone.pulls.length, 1, 'and the page reads by itself');
  await answer(alone, 0, 'refused');
  alone.advance(TRY_MS[0]);
  await answer(alone, 1);
  assert.equal((await press(alone)).now, true);
});

test('a press after the first read on a replaced log failed starts its next try', async () => {
  const r = rig();
  r.share.logReplaced();
  r.advance(NEW_LOG_WAIT_MS);
  await answer(r, 0, 'refused');
  assert.equal((await press(r)).now, 'waits');
  assert.equal(r.pulls.length, 2);
});

test('the announcement on a replaced log decides: a read at once, or none for cues this page holds; a read made by anybody else does too', async () => {
  for (const [hash, reads] of [['h0', 0], ['h1', 1]]) {
    const r = rig();
    r.share.logReplaced();
    r.share.heard(SHARE_GRAPHIC, from('phone', 1, hash));
    assert.equal(r.pulls.length, reads, hash);
    r.pulls[0]?.();
    r.cues.hash = hash;
    await settle();
    r.advance(60_000);
    assert.equal(r.pulls.length, reads, hash);
  }
  const focus = rig();
  focus.share.logReplaced();
  focus.advance(1);
  focus.world.readAt = 1;
  assert.equal((await press(focus)).now, true);
  focus.advance(60_000);
  assert.equal(focus.pulls.length, 0);
});

test('a read begun before the log was replaced settles nothing, however late it ends', async () => {
  for (const givenUp of [false, true]) {
    const r = rig();
    r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
    if (givenUp) {
      r.advance(PULL_GIVE_UP_MS);
      await settle();
    }
    r.advance(1);
    r.share.logReplaced();
    const first = await press(r);
    await answer(r, 0);
    assert.equal(first.now, 'waits', 'for the announcement');
    r.advance(PRESS_WAIT_MS);
    await settle();
    assert.equal(first.now, false);
    assert.equal(r.pulls.length, 1);
    r.advance(NEW_LOG_WAIT_MS);
    assert.equal(r.pulls.length, 2, 'the page still reads by itself');
  }
});

test('a read queued before the log was replaced is dropped with the one before it', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  r.share.heard(SHARE_GRAPHIC, from('phone', 2, 'h2'));
  r.advance(1);
  r.share.logReplaced();
  await answer(r, 0);
  assert.equal(r.pulls.length, 1);
  r.advance(NEW_LOG_WAIT_MS);
  assert.equal(r.pulls.length, 2, 'the page still reads by itself');
});

test('a page whose log was replaced announces its next save there, the cues the old log had seen too', () => {
  const r = rig();
  r.cues.hash = 'h1';
  r.share.saved();
  r.share.logReplaced();
  r.advance(ANNOUNCE_GAP_MS);
  r.share.saved();
  assert.deepEqual(hashes(r), ['h1', 'h1']);
});

test('a press at the end of its wait says what is true then: the cues came meanwhile', async () => {
  const r = rig();
  r.share.heard(SHARE_GRAPHIC, from('phone', 1, 'h1'));
  const first = await press(r);
  r.cues.hash = 'h1';
  r.advance(PRESS_WAIT_MS);
  await settle();
  assert.equal(first.now, true);
});

test('a save that a page tried to announce between two logs reaches the new one', async () => {
  const r = rig();
  r.world.stage = refusal;
  r.cues.hash = 'h1';
  r.share.saved();
  await settle();
  r.world.stage = () => Promise.resolve();
  r.share.logReplaced();
  r.advance(TRY_MS[0]);
  assert.deepEqual(hashes(r), ['h1', 'h1']);
});
