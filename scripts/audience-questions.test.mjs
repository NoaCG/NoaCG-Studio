// guards: src/model/questionOrder.ts
// guards: src/model/questions.ts
// guards: src/audience/localAudience.ts
// guards: src/control/hiddenQuestions.ts
//
// QUESTIONS AND ANSWERS (docs/work-specs/audience-question-types/spec.md AC-5), in Node: the result
// is the approved questions by upvotes, or in the operator's order with upvotes off; the switch is
// stored only when off and survives an older build; the rehearsal provider answers as migration 0173
// does, so a waiting or hidden question never reaches a phone and one phone upvotes a question once.

import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { movedOrder, rankQuestions } = await import('../src/model/questionOrder.ts');
const { duplicateQuestion, editQuestion, makeQuestion, readQuestions, setQuestionOrder, setUpvotes, toLive } = await import('../src/model/questions.ts');
const { stillHidden } = await import('../src/control/hiddenQuestions.ts');
const { createLocalAudience } = await import('../src/audience/localAudience.ts');

const row = (id, minute, status = 'approved', roundId = 'r1') => ({ id, roundId, status, createdAt: `2026-12-23T10:0${minute}:00.000Z` });
const ids = (rows) => rows.map((r) => r.id);

test('by upvotes: most first, equal counts oldest first, and only approved questions of the round', () => {
  const rows = [row('d', 4), row('b', 2), row('a', 1), row('c', 3), row('new', 0, 'new'), row('hidden', 0, 'rejected'), row('other', 0, 'approved', 'r2')];
  const counts = { c: 3, d: 1, b: 1, new: 9, hidden: 9, other: 9 };
  assert.deepEqual(ids(rankQuestions(rows, 'r1', { upvotes: true, counts })), ['c', 'b', 'd', 'a']);
  assert.deepEqual(ids(rankQuestions(rows, 'r1', { upvotes: true })), ['a', 'b', 'c', 'd']);
  assert.deepEqual(rankQuestions(rows, null, { upvotes: true, counts }), []);
});

test("upvotes off: the operator's order whatever the counts, one it does not name after it, oldest first", () => {
  const rows = [row('d', 4), row('b', 2), row('a', 1), row('c', 3)];
  const by = { upvotes: false, counts: { a: 9 }, order: ['c', 'gone', 'b'] };
  const ranked = rankQuestions(rows, 'r1', by);
  assert.deepEqual(ids(ranked), ['c', 'b', 'a', 'd']);
  assert.deepEqual(movedOrder(ranked, 'a', -1), ['c', 'a', 'b', 'd']);
  assert.deepEqual(movedOrder(ranked, 'c', -1), ['c', 'b', 'a', 'd']);
  assert.deepEqual(ids(rankQuestions(rows, 'r1', { ...by, order: movedOrder(ranked, 'd', -3) })), ['d', 'c', 'b', 'a']);
});

test('the Upvotes switch is on by default, stored only when off, and rides with Go live as an Open question', () => {
  const { question } = makeQuestion('q1', 'qa', ' Ask the guest ');
  assert.deepEqual(question, { id: 'q1', type: 'qa', text: 'Ask the guest' });
  assert.deepEqual(toLive(question), { id: 'q1', type: 'open', text: 'Ask the guest', upvotes: true });
  const off = setQuestionOrder(setUpvotes([question], 'q1', false), 'q1', ['m2', 'm1']);
  assert.deepEqual(off, [{ id: 'q1', type: 'qa', text: 'Ask the guest', upvotes: false, order: ['m2', 'm1'] }]);
  assert.equal(toLive(off[0]).upvotes, false);
  assert.deepEqual(readQuestions(JSON.parse(JSON.stringify(off))), off);
  assert.equal('upvotes' in setUpvotes(off, 'q1', true)[0], false);
  // An edit keeps both; a copy keeps the switch but not an order of the original's messages.
  assert.deepEqual(editQuestion(off, 'q1', { text: 'Ask her' }, false).list[0], { ...off[0], text: 'Ask her' });
  assert.deepEqual(duplicateQuestion(off, 'q1', 'q2')[1], { id: 'q2', type: 'qa', text: 'Ask the guest', upvotes: false });
  // Any other type is left alone, and carries no switch to the phones.
  const open = { id: 'o', type: 'open', text: 'Thoughts?' };
  assert.deepEqual(setUpvotes([open], 'o', false), [open]);
  assert.equal('upvotes' in toLive(open), false);
});

test('rehearsal: a question reaches phones only once approved, takes one upvote per phone, and leaves when hidden', async () => {
  const room = createLocalAudience({ productionName: 'QA' });
  const round = await room.goLive({ id: 'q1', type: 'open', text: 'Ask', upvotes: true });
  const target = { roundId: round.id, revision: round.revision };
  const seen = async (device) => (await room.joinView(device)).state.questions;
  assert.equal((await room.submit('phone-ana', 'Ana', 'First', target)).ok, true);
  assert.equal((await room.submit('phone-ben', 'Ben', 'Second', target)).ok, true);
  assert.deepEqual(await seen('phone-ben'), []);
  const [first, second] = await room.list();
  assert.equal((await room.upvote('phone-ben', first.id)).ok, false, 'an unapproved question takes no upvote');

  await room.update(first.id, { status: 'approved', broadcastBody: 'First, tidied' });
  assert.deepEqual(await seen('phone-ben'), [{ id: first.id, body: 'First, tidied', upvoted: false }]);
  assert.equal((await room.upvote('phone-ben', first.id)).ok, true);
  assert.equal((await room.upvote('phone-ben', first.id)).ok, false, 'one upvote per phone');
  assert.equal((await room.upvote('phone-ana', first.id)).ok, true);
  assert.deepEqual(await room.questionUpvotes(round.id), { [first.id]: 2 });
  assert.equal((await seen('phone-ben'))[0].upvoted, true);

  await room.setUpvotes(round.id, false);
  assert.equal((await room.joinView('phone-cy')).state.round.upvotes, false);
  assert.equal((await room.upvote('phone-cy', first.id)).ok, false, 'switched off');
  // Going live again without a switch keeps it.
  assert.equal((await room.goLive({ id: 'q1', type: 'open', text: 'Ask' })).upvotes, false);

  await room.update(first.id, { status: 'rejected' });
  assert.deepEqual(await seen('phone-ben'), []);
  await room.setUpvotes(round.id, true);
  assert.equal((await room.upvote('phone-cy', first.id)).ok, false, 'hidden');

  await room.update(second.id, { status: 'approved' });
  await room.stop(round.id);
  assert.equal(await seen('phone-ben'), undefined);
  assert.equal((await room.upvote('phone-cy', second.id)).ok, false, 'stopped');
  await room.clearResults('q1');
  assert.deepEqual(await room.questionUpvotes(round.id), {});
});

test('a question leaves its cue only on a fresh reading no prepare ran beside', async () => {
  const ids = new Set(['a', 'b']);
  const said = (a) => [{ id: 'a', status: a }, { id: 'b', status: 'approved' }, { id: 'c', status: 'rejected' }];
  assert.deepEqual([...(await stillHidden(ids, async () => said('rejected'), { now: null, done: 0 }))], ['a']);
  // Hidden in the page's old reading, approved again since.
  assert.equal((await stillHidden(ids, async () => said('approved'), { now: null, done: 0 })).size, 0);
  // Being prepared again now, or unreadable: nothing is emptied.
  assert.equal((await stillHidden(ids, async () => said('rejected'), { now: 'a', done: 0 })).size, 0);
  assert.equal((await stillHidden(ids, async () => Promise.reject(new Error('offline')), { now: null, done: 0 })).size, 0);
  // A prepare that finished during the first reading: that reading is thrown away and asked again.
  const prepares = { now: null, done: 0 };
  let reads = 0;
  const list = async () => {
    reads += 1;
    if (reads > 1) return said('approved');
    prepares.done += 1;
    return said('rejected');
  };
  assert.equal((await stillHidden(ids, list, prepares)).size, 0);
  assert.equal(reads, 2);
});

test('an ordinary Open question shows phones nothing anyone sent, approved or not', async () => {
  const room = createLocalAudience({ productionName: 'Open' });
  const round = await room.goLive({ id: 'q1', type: 'open', text: 'Thoughts?' });
  await room.submit('phone-ana', 'Ana', 'Mine', { roundId: round.id, revision: round.revision });
  const [answer] = await room.list();
  await room.update(answer.id, { status: 'approved' });
  assert.equal((await room.joinView('phone-ben')).state.questions, undefined);
  assert.equal((await room.upvote('phone-ben', answer.id)).ok, false);
  await assert.rejects(room.setUpvotes(round.id, true));
});
