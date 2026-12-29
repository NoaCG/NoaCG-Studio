// guards: src/control/seqSend.ts
//
// The protocol-2 send (Phase 6 Step 2, migration 0071): what a page tells control_send_seq about
// each press (its id, press number, epoch and the revisions it had seen when the operator pressed),
// what it learns from answers and frames, what it does with each answer, and the one-send-in-flight
// queue per graphic that keeps two Nexts from arriving in the wrong order. Run in Node. The wiring
// is sendControlVerb in src/control/hostedControl.ts; the server half is 0071's own self-check.

import test from 'node:test';
import assert from 'node:assert/strict';

const {
  createGraphicFifo,
  createPressBook,
  createSeqSession,
  hearRows,
  isStale,
  learnHead,
  readSendAnswer,
  senderBody,
  settleAnswer,
  standingOver,
  staleNotice,
  staleSentence,
} = await import('../src/control/seqSend.ts');

test('a session learns the resolve, then only ever raises a revision within one epoch', () => {
  const s = createSeqSession('E1', { A: { rev: 3 }, B: { cue: 'x' } });
  assert.deepEqual([...s.revs], [['A', 3]], 'a graphic with no revision yet is not guessed at');
  learnHead(s, 'E1', { A: { rev: 5 } });
  learnHead(s, 'E1', { A: { rev: 4 } });
  assert.equal(s.revs.get('A'), 5, 'a frame that arrives after a newer answer cannot pull it back');
});

test('another epoch forgets every revision; a first epoch after none keeps them', () => {
  const s = createSeqSession(null, {});
  learnHead(s, null, { A: { rev: 1 } });
  learnHead(s, 'E1', { B: { rev: 2 } });
  assert.deepEqual(Object.fromEntries(s.revs), { A: 1, B: 2 });
  learnHead(s, 'E2', { B: { rev: 1 } });
  assert.equal(s.epoch, 'E2');
  assert.deepEqual(Object.fromEntries(s.revs), { B: 1 }, 'a republished production is a new log');
});

test('the sender body carries what the page saw at press time, and marks All out', () => {
  const s = createSeqSession('E1', { A: { rev: 7 } });
  assert.deepEqual(senderBody(s, 'id-1', 12, ['A', 'B'], false), { id: 'id-1', press: 12, epoch: 'E1', base: { A: 7, B: 0 } });
  assert.equal(senderBody(s, 'id-1', 13, ['A'], true).all_out, true);
});

test('answers are read defensively: only the two refusals and ok are answers at all', () => {
  assert.deepEqual(readSendAnswer({ ok: true, epoch: 'E', head: { graphics: { A: { rev: 2 } } } }), {
    ok: true,
    duplicate: false,
    epoch: 'E',
    graphics: { A: { rev: 2 } },
    skipped: [],
    allOutOnce: false,
  });
  assert.equal(readSendAnswer({ ok: true, duplicate: true, epoch: 'E', head: {} }).duplicate, true);
  // #2656: the server's word that it answers a covered copy of an All out as a duplicate.
  assert.equal(readSendAnswer({ ok: true, epoch: 'E', head: {}, all_out_once: true }).allOutOnce, true);
  assert.equal(readSendAnswer({ ok: false, refused: 'superseded', epoch: 'E', graphics: {}, all_out_once: true }).allOutOnce, true);
  assert.equal(readSendAnswer({ ok: true, epoch: 'E', head: {}, all_out_once: 'yes' }).allOutOnce, false);
  assert.equal(readSendAnswer({ ok: false, refused: 'stale', epoch: 'E', graphics: {} }).refused, 'stale');
  assert.deepEqual(readSendAnswer({ ok: true, epoch: 'E', head: {}, skipped: ['X', 3] }).skipped, ['X']);
  const epochRefusal = readSendAnswer({ ok: false, refused: 'stale', why: 'epoch', epoch: 'E', graphics: {}, stale: ['A'] });
  assert.equal(epochRefusal.epochChanged, true);
  assert.deepEqual(epochRefusal.stale, ['A']);
  assert.equal(readSendAnswer({ ok: false, refused: 'maybe' }), null);
  assert.equal(readSendAnswer(null), null);
  assert.equal(readSendAnswer('ok'), null);
});

test('landed and duplicate both land; a landed answer teaches the page the new revision', () => {
  const s = createSeqSession('E1', { A: { rev: 1 } });
  assert.deepEqual(settleAnswer(s, readSendAnswer({ ok: true, epoch: 'E1', head: { graphics: { A: { rev: 3 } } } }), ['A'], 'me'), {
    outcome: 'landed',
    skipped: [],
  });
  assert.equal(s.revs.get('A'), 3);
  assert.equal(settleAnswer(s, readSendAnswer({ ok: true, duplicate: true, epoch: 'E1', head: { graphics: {} } }), ['A'], 'me').outcome, 'landed');
});

test('a duplicate answer does not teach the page a revision another screen wrote since', () => {
  const s = createSeqSession('E1', { A: { rev: 3 } });
  const answer = readSendAnswer({ ok: true, duplicate: true, epoch: 'E1', head: { graphics: { A: { rev: 5, by: 'other', press: 1 }, B: { rev: 4, on: false, by: 'me', press: 2 } } } });
  assert.equal(settleAnswer(s, answer, ['A'], 'me').outcome, 'landed');
  assert.equal(s.revs.get('A'), 3);
  // Its own write is learnt: an All out answered as a duplicate still knows B is off.
  assert.equal(s.revs.get('B'), 4);
  assert.equal(s.on.get('B'), false);
});

test('an All out hands back what it left alone, so a page does not mark those graphics off', () => {
  const s = createSeqSession('E1', {});
  const answer = readSendAnswer({ ok: true, epoch: 'E1', head: { graphics: {} }, skipped: ['X'] });
  assert.deepEqual(settleAnswer(s, answer, ['X', 'Y'], 'me').skipped, ['X']);
});

test('a duplicate leaves alone what was pressed over the press since it landed; any other answer leaves nothing (#2656)', () => {
  const me = { id: 'me', press: 7 };
  const head = { A: { rev: 3, on: false, by: 'me', press: 7 }, B: { rev: 4, on: true, by: 'them', press: 2 }, C: { rev: 5, on: true, by: 'me', press: 9 } };
  const duplicate = readSendAnswer({ ok: true, duplicate: true, epoch: 'E1', head: { graphics: head } });
  assert.deepEqual(standingOver(duplicate, ['A', 'B', 'C', 'D'], me), ['B', 'C', 'D']);
  assert.deepEqual(standingOver(readSendAnswer({ ok: true, epoch: 'E1', head: { graphics: head } }), ['A', 'B'], me), []);
  assert.deepEqual(standingOver(null, ['A'], me), []);
});

test('superseded says nothing: the page\'s own later press is what stands on air', () => {
  const s = createSeqSession('E1', {});
  const answer = readSendAnswer({ ok: false, refused: 'superseded', epoch: 'E1', graphics: { A: { rev: 9, by: 'me', press: 8 }, B: { rev: 6, by: 'other', press: 1 } } });
  assert.equal(settleAnswer(s, answer, ['A', 'B'], 'me').outcome, 'superseded');
  assert.equal(s.revs.get('A'), 9);
  // Another screen's write since is not learnt from it: the next press on B must not pass as having seen it.
  assert.equal(s.revs.get('B'), undefined);
});

/** The error `settleAnswer` throws for this answer. */
function staleThrown(session, raw, graphics) {
  try {
    settleAnswer(session, readSendAnswer(raw), graphics, 'me');
  } catch (e) {
    return e;
  }
  return null;
}

test('stale throws the plain sentence and still teaches the page what is on air now', () => {
  const s = createSeqSession('E1', { A: { rev: 1 } });
  const thrown = staleThrown(s, { ok: false, refused: 'stale', epoch: 'E1', graphics: { A: { rev: 4 } }, stale: ['A'] }, ['A']);
  assert.ok(isStale(thrown));
  assert.equal(thrown.message, 'A was changed from another screen, so air did not change.');
  assert.equal(s.revs.get('A'), 4, 'the next press is made on what is on air now, so it lands');
  assert.deepEqual(thrown.graphics, ['A'], 'it names the graphics another screen changed (live candidates there stop following)');
  const unreadable = staleThrown(s, null, ['A']);
  assert.equal(unreadable.unread, true, 'an answer this page cannot read may follow a press the server applied');
  assert.doesNotMatch(staleSentence(thrown), /monitor/, 'a press that did not move this monitor says nothing about it');
  thrown.aired = true;
  assert.match(staleSentence(thrown), /on this monitor only\. Press again if you still want it\.$/);
  assert.equal(staleNotice(['A', 'B']), 'A and B were changed from another screen, so air did not change.');
  assert.doesNotMatch(staleNotice(['A', 'B', 'C']), /—/);
});

test('a page that follows the log learns another screen\'s change from the log, never from a refusal', () => {
  const s = createSeqSession('E1', { A: { rev: 1, on: true }, B: { rev: 1 } });
  const raw = { ok: false, refused: 'stale', epoch: 'E1', graphics: { A: { rev: 4, on: true, by: 'other', press: 1 }, B: { rev: 2, by: 'me', press: 3 } }, stale: ['A'] };
  assert.throws(() => settleAnswer(s, readSendAnswer(raw), ['A', 'B'], 'me', undefined, true), (e) => isStale(e));
  assert.equal(s.revs.get('A'), 1, 'an Out pressed again before the replacement is drawn is still refused');
  assert.equal(s.revs.get('B'), 2, 'its own write is learnt');
  // The log's rows arrive, and the head with them: the press goes now.
  learnHead(s, 'E1', { A: { rev: 4, on: true } });
  assert.equal(senderBody(s, 'me', 9, ['A'], false).base.A, 4);
});

test('the sentence names only the graphics another screen changed, not every one in the press', () => {
  const s = createSeqSession('E1', {});
  const thrown = staleThrown(s, { ok: false, refused: 'stale', epoch: 'E1', graphics: {}, stale: ['A'] }, ['A', 'B']);
  assert.equal(thrown.message, 'A was changed from another screen, so air did not change.');
});

test('a press made against a republished production says that, not "another screen"', () => {
  const s = createSeqSession('E1', {});
  const thrown = staleThrown(s, { ok: false, refused: 'stale', why: 'epoch', epoch: 'E2', graphics: {}, stale: ['A'] }, ['A']);
  assert.ok(isStale(thrown));
  assert.equal(thrown.message, 'This production was published again while this page was open, so air did not change.');
  assert.equal(s.epoch, 'E2', 'and the page now follows the new log');
});

test('an answer the page cannot read is an error, never a silent success', () => {
  assert.throws(() => settleAnswer(createSeqSession('E1', {}), null, ['A'], 'me'), /cannot read/);
});

/** A send that answers when told to. */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

test('one send in flight per graphic: the next leaves when the previous answers', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fifo = createGraphicFifo(1500);
  const started = [];
  const first = deferred();
  const second = deferred();
  const a = fifo.run(['A'], () => (started.push(1), first.promise));
  const b = fifo.run(['A'], () => (started.push(2), second.promise));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, [1]);
  first.resolve('one');
  await a;
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, [1, 2]);
  second.resolve('two');
  assert.equal(await b, 'two');
  // Nothing is left queued: the next send of the graphic leaves at once.
  const third = fifo.run(['A'], () => (started.push(3), Promise.resolve()));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, [1, 2, 3]);
  await third;
});

test('a stalled send releases the next at its attempt deadline, not when it finally answers', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fifo = createGraphicFifo(1500);
  const started = [];
  const hung = deferred();
  void fifo.run(['A'], () => (started.push('take'), hung.promise));
  void fifo.run(['A'], () => (started.push('out'), Promise.resolve()));
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(1499);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, ['take']);
  t.mock.timers.tick(1);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, ['take', 'out']);
  hung.resolve();
});

test('a failed send releases the queue too, and its failure reaches its own caller', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fifo = createGraphicFifo(1500);
  const a = fifo.run(['A'], () => Promise.reject(new Error('refused')));
  const b = fifo.run(['A'], () => Promise.resolve('next'));
  await assert.rejects(a, /refused/);
  assert.equal(await b, 'next');
});

test('different graphics do not wait for each other; a payload on two waits for both', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fifo = createGraphicFifo(1500);
  const started = [];
  const onA = deferred();
  const onB = deferred();
  void fifo.run(['A'], () => (started.push('A'), onA.promise));
  void fifo.run(['B'], () => (started.push('B'), onB.promise));
  const both = fifo.run(['A', 'B'], () => (started.push('AB'), Promise.resolve()));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, ['A', 'B']);
  onA.resolve();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, ['A', 'B'], 'still waiting for B');
  onB.resolve();
  await both;
  assert.deepEqual(started, ['A', 'B', 'AB']);
});

// Issue #914, as hosted staging ran it: Out, then a Take of the same graphic pressed while the Out
// was still on its way, then All out while the Take was. Each answer arrives after the next press.
test('an answer names the graphics pressed again since, so the page leaves the later press standing', () => {
  const book = createPressBook();
  const session = createSeqSession('E1', { H: { rev: 2, on: true } });
  const press = (n, graphics, allOut = false) => {
    const body = senderBody(session, 'page', n, graphics, allOut);
    book.pressed('show', body);
    return body;
  };
  const out = press(3, ['H']);
  const take = press(4, ['H']);
  assert.deepEqual(book.since('show', out), ['H'], 'the Out landed, and the Take pressed after it is what stands');
  assert.deepEqual(book.since('show', take), [], 'nothing came after the Take yet');
  const allOut = press(5, ['H'], true);
  assert.deepEqual(book.since('show', take), ['H'], 'the Take answering after All out must not mark H on');
  assert.deepEqual(book.since('show', allOut), [], 'the newest press writes what it did');
  // Per production and per graphic: another show's press, or another graphic's, changes nothing.
  book.pressed('other', senderBody(session, 'page', 6, ['H'], false));
  book.pressed('show', senderBody(session, 'page', 7, ['B'], false));
  assert.deepEqual(book.since('show', allOut), []);
  assert.deepEqual(book.since('show', senderBody(session, 'page', 5, ['H', 'B'], false)), ['B']);
});

test('the batches of one press are not pressed again by each other, only by a later press', () => {
  const book = createPressBook();
  const session = createSeqSession('E1', {});
  // A timed cue's end on a lower third whose next cue shares it: Out of H, then the next Take of H.
  const batches = [senderBody(session, 'page', 1, ['H'], false), senderBody(session, 'page', 2, ['H', 'B'], false)];
  for (const body of batches) book.pressed('show', body);
  assert.deepEqual(book.since('show', ...batches), []);
  book.pressed('show', senderBody(session, 'page', 3, ['B'], false));
  assert.deepEqual(book.since('show', ...batches), ['B']);
});

// playout-workflow-simplification D11: the page keeps what each head says is on, for All out.
test('a session keeps each graphic\'s on flag with the revision it came with', () => {
  const s = createSeqSession('E1', { A: { rev: 2, on: true }, B: { rev: 1, on: false } });
  assert.deepEqual(Object.fromEntries(s.on), { A: true, B: false });
  learnHead(s, 'E1', { A: { rev: 3, on: false } });
  learnHead(s, 'E1', { A: { rev: 2, on: true } });
  assert.equal(s.on.get('A'), false, 'an older frame cannot put a stopped graphic back on');
  learnHead(s, 'E2', {});
  assert.equal(s.on.size, 0, 'a republished production is a new log');
});

// ── #2655 (docs/work-specs/live-publishing/evidence/fix-2655.md) ──────────────────────────────

const seq = await import('../src/control/seqSend.ts');

test('R1: which presses are sent until they land', () => {
  const take = [
    { graphic: 'S', msg: { t: 'update', data: {} } },
    { graphic: 'S', msg: { t: 'play' } },
    { graphic: 'S', msg: { t: 'cue', cue: 'c1' } },
  ];
  const out = [{ graphic: 'S', msg: { t: 'stop' } }, { graphic: 'S', msg: { t: 'cue', cue: null } }];
  assert.equal(seq.heldPress(take, 'E1', false), true, 'a Take');
  assert.equal(seq.heldPress(out, 'E1', false), true, 'an Out');
  assert.equal(seq.heldPress([{ graphic: 'S', msg: { t: 'next' } }], 'E1', false), true, 'a Next');
  assert.equal(seq.heldPress([{ graphic: 'S', msg: { t: 'step', step: { goto: 1 } } }], 'E1', false), true, 'a step: 0166 counts it in the revision');
  assert.equal(seq.heldPress(out, 'E1', true), false, 'All out, before the server said all_out_once: the 4 s window');
  assert.equal(seq.heldPress(out, 'E1', true, true), true, 'All out, on a server that answers a covered copy as a duplicate (#2656)');
  assert.equal(seq.heldPress(out, null, true, true), false, 'All out with no epoch: the 4 s window');
  assert.equal(seq.heldPress(take, null, false), false, 'no epoch yet: the 4 s window');
  assert.equal(seq.heldPress([{ graphic: 'S', msg: { t: 'cue', cue: 'c1' } }], 'E1', false), false, 'a cue moves no revision');
  assert.equal(seq.heldPress([...take, { graphic: 'T', msg: { t: 'cue', cue: null } }], 'E1', false), false, 'every graphic needs a revision command');
  assert.equal(seq.heldPress([{ graphic: 'S', msg: { t: 'update', data: {}, src: 'api' } }], 'E1', false), false, 'a data row is not a revision');
});

test('R7: a Take and an Out replace their graphic; an Update, Next, event and Back or Reset only modify it', () => {
  assert.equal(seq.replacesGraphic([{ graphic: 'S', msg: { t: 'update' } }, { graphic: 'S', msg: { t: 'play' } }], 'S'), true);
  assert.equal(seq.replacesGraphic([{ graphic: 'S', msg: { t: 'stop' } }], 'S'), true);
  for (const t of ['update', 'next', 'step', 'event', 'snap', 'cue']) assert.equal(seq.replacesGraphic([{ graphic: 'S', msg: { t } }], 'S'), false, t);
  assert.equal(seq.replacesGraphic([{ graphic: 'T', msg: { t: 'stop' } }], 'S'), false, 'per graphic');
});

test('R6a: after an unanswered attempt, a refusal is read against the head it carries', () => {
  const s = createSeqSession('E1', {});
  const stale = (graphics) => readSendAnswer({ ok: false, refused: 'stale', epoch: 'E1', stale: ['A'], graphics });
  // Every graphic shows this page's press or a later one of it: it landed.
  assert.equal(settleAnswer(s, stale({ A: { rev: 4, by: 'me', press: 7 }, B: { rev: 2, by: 'me', press: 9 } }), ['A', 'B'], 'me', { press: 7 }).outcome, 'landed');
  // Another screen's change on one of them: nobody can tell, so never "did not change".
  assert.throws(
    () => settleAnswer(s, stale({ A: { rev: 5, by: 'them', press: 1 }, B: { rev: 2, by: 'me', press: 7 } }), ['A', 'B'], 'me', { press: 7 }),
    (e) => e.maybeLanded === true && e.unread === true && !isStale(e),
  );
  // Superseded the same way.
  const superseded = readSendAnswer({ ok: false, refused: 'superseded', epoch: 'E1', graphics: { A: { rev: 3, by: 'me', press: 6 } } });
  assert.throws(() => settleAnswer(s, superseded, ['A'], 'me', { press: 7 }), (e) => e.maybeLanded === true);
  // With no unanswered attempt before it, a stale refusal reads exactly as today.
  assert.throws(() => settleAnswer(s, stale({ A: { rev: 5, by: 'them' } }), ['A'], 'me'), (e) => isStale(e));
});

test('R7: a modifying press waits behind a held press for as long as it is out', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fifo = createGraphicFifo(1500);
  const started = [];
  const take = deferred();
  void fifo.run(['p:S'], () => (started.push('take'), take.promise), { held: true });
  void fifo.run(['p:S'], () => (started.push('update'), Promise.resolve()));
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(60_000);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, ['take'], 'a minute later the Update still waits for the Take');
  take.resolve();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, ['take', 'update']);
});

test('R7: a replacing press behind a held press leaves after 1.5 s; the press it replaces does not make it a slow one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fifo = createGraphicFifo(1500);
  const started = [];
  void fifo.run(['p:S'], () => (started.push('take'), new Promise(() => {})), { held: true });
  let lane = null;
  void fifo.run(['p:S'], (l) => ((lane = l), started.push('out'), Promise.resolve()), { held: true, replaces: () => true });
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(1499);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, ['take']);
  t.mock.timers.tick(1);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, ['take', 'out']);
  // The caller ends the press it replaces (hostedControl.ts `laneEnders`), so nothing behind the
  // Out has to wait for the Take's whole send.
  assert.equal(lane.waitedBehindHeld, false);
});

test('R7b: a press that is not held, waiting behind a held one, is told so (its window then starts when it leaves)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fifo = createGraphicFifo(1500);
  const take = deferred();
  void fifo.run(['p:S'], () => take.promise, { held: true });
  let lane = null;
  const cue = fifo.run(['p:S'], (l) => ((lane = l), Promise.resolve()));
  take.resolve();
  await cue;
  assert.equal(lane.waitedBehindHeld, true);
});

test('R6: Stop sending ends a press waiting in its lane, and the lane moves on', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fifo = createGraphicFifo(1500);
  const take = deferred();
  const stop = new AbortController();
  void fifo.run(['p:S'], () => take.promise, { held: true });
  const update = fifo.run(['p:S'], () => Promise.resolve('sent'), { stop: stop.signal });
  stop.abort(new Error('sending stopped'));
  await assert.rejects(update, /sending stopped/);
  take.resolve();
  assert.equal(await fifo.run(['p:S'], () => Promise.resolve('next')), 'next');
});

test('a page keeps the last row it heard and the smallest delay of a live one; a new log starts over (#5092)', () => {
  const s = createSeqSession('E1', {});
  assert.deepEqual([s.heard, s.offset], [null, null]);
  const at = (ms) => new Date(ms).toISOString();
  hearRows(s, [{ seq: 4, created_at: at(1_000) }], false, 9_000);
  assert.deepEqual([s.heard, s.offset], [4, null], 'a row read back says nothing of the clocks');
  hearRows(s, [{ seq: 5, created_at: at(9_000) }, { seq: 6, created_at: at(9_900) }], true, 10_000);
  assert.deepEqual([s.heard, s.offset], [6, 100]);
  learnHead(s, 'E2', {});
  assert.deepEqual([s.heard, s.offset], [null, 100]);
});
