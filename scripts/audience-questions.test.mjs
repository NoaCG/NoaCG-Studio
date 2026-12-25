// guards: src/model/questionOrder.ts
// guards: src/model/questions.ts
// guards: src/audience/localAudience.ts
// guards: src/control/hiddenQuestions.ts
// guards: src/control/questionStaging.ts
// guards: src/model/questionRows.ts
//
// QUESTIONS AND ANSWERS (docs/work-specs/audience-question-types/spec.md AC-5), in Node: the result
// is the approved questions by upvotes, or in the operator's order with upvotes off; the switch is
// stored only when off and survives an older build; the rehearsal provider answers as migration 0173
// does, so a waiting or hidden question never reaches a phone and one phone upvotes a question once.
// On air (AC-6): the board's fields are filled by title, best first, and a hidden question leaves its rows.

import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { movedOrder, rankQuestions } = await import('../src/model/questionOrder.ts');
const { duplicateQuestion, editQuestion, makeQuestion, readQuestions, setQuestionOrder, setUpvotes, toLive } = await import('../src/model/questions.ts');
const { stillHidden } = await import('../src/control/hiddenQuestions.ts');
const { createLocalAudience } = await import('../src/audience/localAudience.ts');

const { boardFields, boardIds, boardKey, boardValues, stageQuestionBoard, takesQuestion } = await import('../src/control/questionStaging.ts');
const { stripValues, upvotesField } = await import('../src/control/answerStaging.ts');
const { dropRows, rewordRow } = await import('../src/model/questionRows.ts');
const { planResultCue } = await import('../src/model/resultCues.ts');

/** A graphic's fields from their titles, f0 on. */
const titled = (...titles) => titles.map((title, i) => ({ field: `f${i}`, title }));
const BOARD = titled('Label', 'Heading', 'Question 1', 'Upvotes 1', 'Question 2', 'Upvotes 2', 'Question 3', 'Upvotes 3');
const LOWER = titled('Label', 'Question', 'Asked by', 'Upvotes');
const asked = (id, body, upvotes = '1') => ({ id, body, upvotes });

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

test('the board is filled by title: best first, as many as it has rows, the rest empty', () => {
  assert.deepEqual(boardValues(BOARD, 'Ask her', [asked('a', 'One\nline', '9'), asked('b', '  '), asked('c', 'Two', '')]), {
    f1: 'Ask her', f2: 'One line', f3: '9', f4: 'Two', f5: '', f6: '', f7: '',
  });
  const four = boardValues(BOARD, 'H', ['a', 'b', 'c', 'd'].map((id) => asked(id, id)));
  assert.deepEqual([four.f2, four.f4, four.f6], ['a', 'b', 'c']);
  assert.equal(boardFields(LOWER), null);
  assert.equal(boardFields(titled('Question 1', 'Votes 1')), null);
});

test('the lower third takes a question and its upvotes, and only a graphic that shows them is offered', () => {
  assert.equal(takesQuestion(LOWER), true);
  assert.equal(takesQuestion(titled('Label', 'Question', 'Asked by', 'Source')), false);
  assert.equal(takesQuestion(BOARD), false);
  assert.equal(upvotesField(LOWER), 'f3');
  const air = { author: 'Ana', body: 'Why?' };
  const values = stripValues(LOWER, air, '12');
  assert.deepEqual([values.f1, values.f2, values.f3], ['Why?', 'Ana', '12']);
  // None yet, or upvotes off: the count is written empty, never left at the graphic's sample.
  assert.deepEqual([stripValues(LOWER, null).f1, stripValues(LOWER, null).f3, stripValues(LOWER, air).f3], ['', '', '']);
});

test('one question keeps one board cue, which records the message behind each row', async () => {
  const show = { id: 's', graphics: [{ id: 'g', name: 'Top', template: { fields: BOARD } }], cues: [], resultCues: {} };
  const deps = {
    stage: (_id, key, opts) => {
      const plan = planResultCue(show, key, (fields) => opts.valuesFor(fields) !== null, opts.chosen, opts.target);
      if (plan.kind === 'choose') return { shows: [show], error: null, outcome: () => ({ plan, cueId: null }) };
      let cue = show.cues.find((c) => c.id === plan.cueId);
      if (!cue) show.cues.push((cue = { id: `c${show.cues.length}`, sourceId: 'g', label: opts.label, values: {} }));
      Object.assign(cue.values, opts.valuesFor(BOARD));
      cue.stagedFrom = opts.stagedFrom(BOARD);
      show.resultCues[key] = cue.id;
      show[opts.target] = plan.graphicId;
      return { shows: [show], error: null, outcome: () => ({ plan, cueId: cue.id }) };
    },
    commit: async () => null,
    reread: () => [show],
    setShows: () => {},
  };
  const press = (questions, chosen) => stageQuestionBoard(show, { questionId: 'q1', roundId: 'r1', heading: 'Ask', questions, label: 'Top', at: 'now', chosen }, deps);
  assert.equal((await press([])).choose, true, 'the first press asks where');
  const empty = await press([], 'g');
  assert.equal(empty.kind, 'added');
  assert.match(empty.message, /no questions yet/);
  const filled = await press(['a', 'b', 'c', 'd'].map((id) => asked(id, id)));
  assert.equal(filled.kind, 'updated');
  assert.match(filled.message, /holds 3 questions/);
  assert.equal(show.cues.length, 1);
  assert.deepEqual(boardIds(show, 'q1', 'r1'), ['a', 'b', 'c']);
  assert.deepEqual([boardIds(show, 'q1', 'r'), boardIds(show, 'q2')], [[], []]);
  // A copy keeps what it was copied with after the board is written again.
  show.cues.push({ ...structuredClone(show.cues[0]), id: 'copy' });
  await press([asked('d', 'd')]);
  assert.deepEqual(boardIds(show, 'q1'), ['d', 'a', 'b', 'c']);
  show.cues.pop();
  assert.deepEqual(Object.keys(show.resultCues), [boardKey('q1')]);
});

test('a hidden question leaves its row and the rows below move up; a reworded one is reworded once', () => {
  const cue = () => ({
    values: { f1: 'Ask', f2: 'A', f3: '3', f4: 'B', f5: '2', f6: 'C', f7: '1' },
    stagedFrom: { candidateId: 'k', fields: ['f2', 'f3', 'f4', 'f5', 'f6', 'f7'], at: 'now', rows: ['A', 'B', 'C'].map((text) => ({ id: text.toLowerCase(), text })) },
  });
  const one = cue();
  assert.equal(dropRows(one, new Set(['b'])), true);
  assert.deepEqual(one.values, { f1: 'Ask', f2: 'A', f3: '3', f4: 'C', f5: '1', f6: '', f7: '' });
  assert.equal(dropRows(one, new Set(['b'])), false, 'already gone');
  assert.equal(dropRows(one, new Set(['a', 'c'])), true);
  assert.deepEqual(one.values, { f1: 'Ask', f2: '', f3: '', f4: '', f5: '', f6: '', f7: '' });

  // The operator swapped the first two and typed over the third: each still leaves by its message.
  const moved = cue();
  Object.assign(moved.values, { f2: 'B', f3: '2', f4: 'A', f5: '3', f6: 'C, tidied' });
  dropRows(moved, new Set(['b', 'c']));
  assert.deepEqual([moved.values.f2, moved.values.f3, moved.values.f4, moved.values.f6], ['A', '3', '', '']);

  // Moved and typed over: which row A is can no longer be told, so the unknown one goes with it.
  const guessed = cue();
  Object.assign(guessed.values, { f2: 'B', f3: '2', f4: 'A tidied', f5: '3' });
  assert.equal(dropRows(guessed, new Set(['a'])), true);
  assert.deepEqual([guessed.values.f2, guessed.values.f4, guessed.values.f6], ['B', 'C', '']);

  // Hiding another question first does not forget it.
  const twice = cue();
  Object.assign(twice.values, { f2: 'B', f3: '2', f4: 'A tidied', f5: '3' });
  dropRows(twice, new Set(['b']));
  assert.deepEqual([twice.values.f2, twice.values.f4, twice.values.f6], ['A tidied', 'C', '']);
  assert.equal(dropRows(twice, new Set(['a'])), true);
  assert.deepEqual([twice.values.f2, twice.values.f4], ['C', '']);

  const worded = cue();
  assert.equal(rewordRow(worded, 'b', 'B, better'), true);
  assert.equal(worded.values.f4, 'B, better');
  worded.values.f4 = 'Typed on the cue';
  assert.equal(rewordRow(worded, 'b', 'Again'), false, "the operator's own words stay");
  assert.equal(dropRows(worded, new Set(['b'])), true);
  assert.equal(worded.values.f4, 'C');

  // Two alike: each keeps its own row and count. One left with no words leaves the board.
  const twins = cue();
  Object.assign(twins.values, { f4: 'A' });
  twins.stagedFrom.rows[1].text = 'A';
  assert.equal(rewordRow(twins, 'b', 'Doors?'), true);
  assert.deepEqual([twins.values.f2, twins.values.f4, twins.values.f5], ['A', 'Doors?', '2']);
  assert.equal(rewordRow(twins, 'a', '  '), true);
  assert.deepEqual([twins.values.f2, twins.values.f3, twins.values.f4], ['Doors?', '2', 'C']);
});
