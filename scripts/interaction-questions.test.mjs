// guards: src/model/questions.ts
// guards: src/app/router.ts
//
// THE QUESTION LIST (docs/work-specs/interaction/spec.md AC-1, AC-2; the Rules R8, R10, R11, R17 in
// its phase 1 notes), in Node over the pure list model. Pinned: questions are added, edited,
// reordered, duplicated and deleted without touching the list they came from; a duplicate gets a
// new id right after the original; a live or answered question keeps its words, and no edit
// changes a type; a newer build's question type is kept whole and read-only; and the Interaction
// view keeps its persisted key, `audience`, so a saved link or tab opens the same view. A rating
// (audience-question-types AC-1) is made, edited and read as a vote over numbered options, and the
// model as deployed before it (scripts/fixtures/questions-before-rating.ts) writes one back unchanged.
// A quiz (AC-3) keeps its correct option on the question alone: it goes live without it, its reveal
// is of one count, and a copy or an edit is never revealed.

import assert from 'node:assert/strict';
import test from 'node:test';

const q = await import('../src/model/questions.ts');
// The question model as deployed before the Rating type, frozen (scripts/fixtures).
const older = await import('./fixtures/questions-before-rating.ts');
const { parseRoute, routeHash } = await import('../src/app/router.ts');
const { LOCAL_INBOX_KEY } = await import('../src/audience/localAudience.ts');

const made = (id, type, text, options) => {
  const out = q.makeQuestion(id, type, text, options);
  assert.ok('question' in out, out.error);
  return out.question;
};

test('Open and Multiple choice questions are made with their caps, and refused without their words', () => {
  assert.deepEqual(made('a', 'open', '  Ask the guest  '), { id: 'a', type: 'open', text: 'Ask the guest' });
  assert.deepEqual(made('b', 'choice', 'Who wins?', [' Home ', '', 'Away']), { id: 'b', type: 'choice', text: 'Who wins?', options: ['Home', 'Away'] });
  assert.equal(q.makeQuestion('c', 'open', '   ').error, 'Write the question first.');
  assert.equal(q.makeQuestion('d', 'choice', 'Only one?', ['Yes']).error, 'A vote needs two options at least.');
  assert.ok('error' in q.makeQuestion('not ok!', 'open', 'Bad id'));
  const long = made('e', 'choice', 'x'.repeat(300), Array.from({ length: 12 }, (_, i) => `${i}`.repeat(80)));
  assert.equal(long.text.length, q.QUESTION_LIMITS.text);
  assert.equal(long.options.length, q.QUESTION_LIMITS.maxOptions);
  assert.ok(long.options.every((o) => o.length === q.QUESTION_LIMITS.option));
});

test('add, edit, reorder, duplicate and delete return new lists and leave the old one alone', () => {
  const one = made('q1', 'open', 'First');
  const two = made('q2', 'choice', 'Second', ['A', 'B']);
  const three = made('q3', 'open', 'Third');
  let list = q.addQuestion(q.addQuestion(q.addQuestion([], one), two), three);
  const before = JSON.stringify(list);
  assert.deepEqual(list.map((x) => x.id), ['q1', 'q2', 'q3']);
  assert.deepEqual(q.addQuestion(list, one).map((x) => x.id), ['q1', 'q2', 'q3'], 'an id is in the list once');

  const edited = q.editQuestion(list, 'q2', { text: 'Second, reworded', options: ['A', 'B', 'C'] }, false);
  assert.deepEqual(edited.list[1], { id: 'q2', type: 'choice', text: 'Second, reworded', options: ['A', 'B', 'C'] });
  assert.equal(JSON.stringify(list), before, 'the edit made a new list');

  assert.deepEqual(q.moveQuestion(list, 'q3', 0).map((x) => x.id), ['q3', 'q1', 'q2']);
  assert.deepEqual(q.moveQuestion(list, 'q1', 99).map((x) => x.id), ['q2', 'q3', 'q1'], 'moves clamp');
  assert.deepEqual(q.moveQuestion(list, 'q1', -1).map((x) => x.id), ['q1', 'q2', 'q3']);

  const dup = q.duplicateQuestion(list, 'q2', 'q2-copy');
  assert.deepEqual(dup.map((x) => x.id), ['q1', 'q2', 'q2-copy', 'q3'], 'the copy sits right after its original');
  assert.deepEqual({ ...dup[2], id: 'q2' }, list[1], 'same words and type');
  assert.notEqual(dup[2].options, list[1].options, 'its options are its own');
  assert.deepEqual(q.duplicateQuestion(list, 'q2', 'q1').map((x) => x.id), ['q1', 'q2', 'q3'], 'never under an id in use');

  list = q.removeQuestion(list, 'q2');
  assert.deepEqual(list.map((x) => x.id), ['q1', 'q3']);
});

test('a live or answered question keeps its words, and no edit changes a type (R8)', () => {
  const vote = made('v', 'choice', 'Which?', ['A', 'B']);
  assert.equal(q.questionLocked(vote, { live: true, answers: 0 }), true, 'locked while live, even with no answers');
  assert.equal(q.questionLocked(vote, { live: false, answers: 1 }), true, 'locked once it has answers');
  assert.equal(q.questionLocked(vote, { live: false, answers: 0 }), false);
  const refused = q.editQuestion([vote], 'v', { text: 'Which now?' }, true);
  assert.match(refused.error, /Duplicate it/);
  // There is no way to ask for a type: the edit keeps the original's.
  const kept = q.editQuestion([vote], 'v', { text: 'Which now?', type: 'open' }, false);
  assert.equal(kept.list[0].type, 'choice');
});

test('a stored list is read safely: damaged entries drop, a newer type is kept whole and read-only', () => {
  const stored = [
    { id: 'ok', type: 'open', text: 'Fine' },
    { id: 'ok', type: 'open', text: 'Duplicate id' },
    { type: 'open', text: 'No id' },
    // Word and Rating are known types now, so the newer type here is one no build has yet.
    { id: 'w', type: 'qanda', text: 'Ask it', upvotes: false },
    { id: 'c', type: 'choice', text: 'Vote', options: ['A', 3, 'B'] },
    null,
  ];
  const read = q.readQuestions(stored);
  assert.deepEqual(read.map((x) => x.id), ['ok', 'w', 'c']);
  assert.deepEqual(read[1], { id: 'w', type: 'qanda', text: 'Ask it', upvotes: false }, 'a newer build keeps what it wrote');
  assert.deepEqual(read[2].options, ['A', 'B']);
  assert.equal(q.questionLocked(read[1], { live: false, answers: 0 }), true);
  assert.ok('error' in q.editQuestion(read, 'w', { text: 'Changed' }, false));
  assert.deepEqual(q.readQuestions(undefined), []);
  // An additive field a newer build put on a known type survives reading and an edit.
  const later = q.readQuestions([{ id: 'x', type: 'open', text: 'Kept', resultTarget: 'g1' }]);
  assert.equal(later[0].resultTarget, 'g1');
  assert.equal(q.editQuestion(later, 'x', { text: 'Edited' }, false).list[0].resultTarget, 'g1');
});

test('the Interaction view keeps its persisted key and its inbox key (AC-1, R17)', () => {
  // The view is called Interaction on screen; its route, saved in links and open tabs, is still
  // `audience`, and the kept inbox is still under its old storage key.
  assert.deepEqual(parseRoute('#/production/p1/audience'), { view: 'production', id: 'p1', sub: 'audience' });
  assert.equal(routeHash({ view: 'production', id: 'p1', sub: 'audience' }), '#/production/p1/audience');
  assert.deepEqual(parseRoute('#/production/p1/obs'), { view: 'production', id: 'p1', obs: true });
  assert.equal(routeHash({ view: 'production', id: 'p1', obs: true }), '#/production/p1/obs');
  assert.deepEqual(parseRoute('#/production/p1/interaction'), { view: 'production', id: 'p1' }, 'no second key');
  assert.equal(LOCAL_INBOX_KEY, 'spx-gfx-audience-inbox');
});

test('a vote carries its change policy: on unless set off, stored only when off, locked with the words (owner, 2026-11-23)', () => {
  const free = made('f', 'choice', 'Which?', ['A', 'B']);
  assert.equal('allowChange' in free, false, 'the default is not stored');
  assert.equal(q.toLive(free).allowChange, true, 'Go live sends it, as on');
  const out = q.makeQuestion('x', 'choice', 'Which?', ['A', 'B'], false);
  assert.equal(out.question.allowChange, false);
  assert.equal(q.toLive(out.question).allowChange, false);
  assert.equal('allowChange' in q.makeQuestion('o', 'open', 'Ask', [], false).question, false, 'only a vote has one');
  assert.equal('allowChange' in q.toLive(made('o', 'open', 'Ask')), false);

  // An edit turns it off and back on; on again stores nothing, so no stale false survives.
  const off = q.editQuestion([free], 'f', { allowChange: false }, false).list[0];
  assert.equal(off.allowChange, false);
  const on = q.editQuestion([off], 'f', { allowChange: true }, false).list[0];
  assert.equal('allowChange' in on, false);
  // An edit of the words alone keeps it.
  assert.equal(q.editQuestion([off], 'f', { text: 'Which now?' }, false).list[0].allowChange, false);
  // Locked like the words: no edit while live or answered.
  assert.match(q.editQuestion([off], 'f', { allowChange: true }, true).error, /Duplicate it/);
  // A duplicate keeps the policy it was asked under.
  assert.equal(q.duplicateQuestion([off], 'f', 'g')[1].allowChange, false);

  // Read back: false is kept on a vote, anything else drops.
  const read = q.readQuestions([
    { id: 'a', type: 'choice', text: 'A?', options: ['1', '2'], allowChange: false },
    { id: 'b', type: 'choice', text: 'B?', options: ['1', '2'], allowChange: 'no' },
    { id: 'c', type: 'open', text: 'C?', allowChange: false },
  ]);
  assert.equal(read[0].allowChange, false);
  assert.equal('allowChange' in read[1], false);
  assert.equal('allowChange' in read[2], false);
});

test('the option rows: two to start, add and remove inside the limits, move, and a paste of several lines makes rows (P3)', () => {
  const { maxOptions, minOptions, option } = q.QUESTION_LIMITS;
  assert.deepEqual(q.startOptionRows(), ['', '']);
  assert.deepEqual(q.startOptionRows(['Yes']), ['Yes', '']);
  assert.deepEqual(q.startOptionRows(['A', 'B', 'C']), ['A', 'B', 'C']);
  assert.deepEqual([0, 1, 25].map(q.optionLetter), ['A', 'B', 'Z']);

  // Add goes after the row it is asked from; the limits refuse rather than trim.
  assert.deepEqual(q.addOptionRow(['A', 'B'], 0), ['A', '', 'B']);
  assert.deepEqual(q.addOptionRow(['A', 'B'], 1), ['A', 'B', '']);
  const full = Array.from({ length: maxOptions }, (_, i) => `o${i}`);
  assert.equal(q.addOptionRow(full, 3), null);
  assert.deepEqual(q.removeOptionRow(['A', 'B', 'C'], 1), ['A', 'C']);
  assert.equal(q.removeOptionRow(['A', 'B'], 0), null);
  assert.equal(minOptions, 2);

  // Move, clamped at both ends, never changing the list it was given.
  const rows = ['A', 'B', 'C'];
  assert.deepEqual(q.moveItem(rows, 2, 0), ['C', 'A', 'B']);
  assert.deepEqual(q.moveItem(rows, 0, 1), ['B', 'A', 'C']);
  assert.deepEqual(q.moveItem(rows, 0, -1), ['A', 'B', 'C']);
  assert.deepEqual(q.moveItem(rows, 2, 9), ['A', 'B', 'C']);
  assert.deepEqual(rows, ['A', 'B', 'C']);

  // A plain paste stays the field's own.
  assert.equal(q.pasteOptionRows(['', ''], 0, 'Just one'), null);
  // Several lines into the first of two empty rows: one row each, cleaned as cleanOptions cleans,
  // and the empty row that was room to type goes.
  assert.deepEqual(q.pasteOptionRows(['', ''], 0, ' Home \r\n\r\nAway\nDraw\n'), { rows: ['Home', 'Away', 'Draw'], focus: 2, dropped: 0 });
  // At its place among the others, which keep theirs; a long line is capped like a typed one.
  const long = 'x'.repeat(option + 5);
  assert.deepEqual(q.pasteOptionRows(['Red', 'Bl', '', 'Green'], 1, `Blue\n${long}`), { rows: ['Red', 'Blue', 'x'.repeat(option), 'Green'], focus: 2, dropped: 0 });
  // Past the most a vote takes, the options already written stay and the rest of the paste is dropped.
  const twelve = Array.from({ length: 12 }, (_, i) => `p${i}`).join('\n');
  const capped = q.pasteOptionRows(['First', '', 'Last'], 1, twelve);
  assert.equal(capped.rows.length, maxOptions);
  assert.deepEqual(capped.rows, ['First', 'p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'Last']);
  assert.equal(capped.dropped, 6);
  assert.equal(capped.focus, 6);
  // Only blank lines: the rows go back to two empty ones.
  assert.deepEqual(q.pasteOptionRows(['', ''], 0, '\n \n'), { rows: ['', ''], focus: 0, dropped: 0 });
  // Saved through cleanOptions, the rows are exactly the options written.
  assert.deepEqual(q.cleanOptions(capped.rows), capped.rows);
});

// A RATING (docs/work-specs/audience-question-types/spec.md AC-1, D2): a vote over numbered options.
test('a rating is made with a scale of 1 to 3 up to 1 to 8 and optional end labels, and goes live as a vote', () => {
  const made = q.makeQuestion('r', 'rating', '  How was it?  ', [], true, { scale: 5, low: ' Poor ', high: 'Great' });
  assert.deepEqual(made.question, { id: 'r', type: 'rating', text: 'How was it?', scale: 5, low: 'Poor', high: 'Great' });
  // The default scale, no labels, and the scale held inside 3 to 8.
  assert.deepEqual(q.makeQuestion('r', 'rating', 'Rate').question, { id: 'r', type: 'rating', text: 'Rate', scale: 5 });
  assert.equal(q.makeQuestion('r', 'rating', 'Rate', [], true, { scale: 12 }).question.scale, 8);
  assert.equal(q.makeQuestion('r', 'rating', 'Rate', [], true, { scale: 1 }).question.scale, 3);
  // A label is one line, never a result line's separator, and capped.
  assert.equal(q.makeQuestion('r', 'rating', 'Rate', [], true, { scale: 3, low: 'a|b\nc' }).question.low, 'a b c');
  assert.equal(q.makeQuestion('r', 'rating', 'Rate', [], true, { scale: 3, high: 'x'.repeat(50) }).question.high.length, q.RATING.label);
  assert.ok('error' in q.makeQuestion('r', 'rating', '   '));
  const final = q.makeQuestion('r', 'rating', 'Rate', [], false, { scale: 4 }).question;
  assert.equal(final.allowChange, false);
  assert.deepEqual(q.toLive(made.question), { id: 'r', type: 'choice', text: 'How was it?', options: ['1 · Poor', '2', '3', '4', '5 · Great'], allowChange: true });
  assert.deepEqual(q.toLive(final).options, ['1', '2', '3', '4']);
  assert.equal(q.toLive(final).allowChange, false);
  assert.equal(q.isVoteType('rating'), true);
  assert.equal(q.isVoteType('word'), false);
});

test('a scale is read back from the options it went live with, and nothing else reads as one', () => {
  assert.deepEqual(q.ratingScale(['1 · Poor', '2', '3', '4', '5 · Great']), { scale: 5, low: 'Poor', high: 'Great' });
  assert.deepEqual(q.ratingScale(['1', '2', '3']), { scale: 3, low: '', high: '' });
  assert.deepEqual(q.ratingScale(q.ratingOptions(8, '', 'Best · ever')), { scale: 8, low: '', high: 'Best · ever' });
  assert.equal(q.ratingScale(['Home', 'Away']), null);
  assert.equal(q.ratingScale(['1', '2']), null, 'two options are not a scale');
  assert.equal(q.ratingScale(['1', '2 · middle', '3']), null, 'only the ends carry a word');
  assert.equal(q.ratingScale(['1', '3', '2']), null);
  assert.equal(q.ratingScale(['1', '2', '3', '4', '5', '6', '7', '8', '9']), null);
  assert.deepEqual(q.ratingParts('5 · Great'), { number: '5', label: 'Great' });
  assert.deepEqual(q.ratingParts('3'), { number: '3', label: '' });
  // The average to one decimal; nothing with no votes or no scale.
  assert.equal(q.ratingAverage(['1', '2', '3', '4', '5'], [0, 0, 1, 1, 1]), '4.0');
  assert.equal(q.ratingAverage(['1', '2', '3'], [1, 1, 0]), '1.5');
  assert.equal(q.ratingAverage(['1', '2', '3'], [0, 0, 0]), '');
  assert.equal(q.ratingAverage(['Home', 'Away', 'Draw'], [3, 1, 1]), '');
});

test('a rating is edited, duplicated and read like a vote; its labels clear', () => {
  const list = [q.makeQuestion('r', 'rating', 'Rate', [], true, { scale: 5, low: 'Poor', high: 'Great' }).question];
  const edited = q.editQuestion(list, 'r', { rating: { scale: 7, low: 'Bad', high: '' } }, false).list[0];
  assert.deepEqual(edited, { id: 'r', type: 'rating', text: 'Rate', scale: 7, low: 'Bad' });
  assert.ok('error' in q.editQuestion(list, 'r', { rating: { scale: 7 } }, true), 'a live or answered rating keeps its scale');
  const copy = q.duplicateQuestion(list, 'r', 'r2')[1];
  assert.deepEqual(copy, { ...list[0], id: 'r2' });
  // Read back: scale held inside its limits, empty labels absent, newer fields kept.
  const read = q.readQuestions([{ id: 'r', type: 'rating', text: 'Rate', scale: 99, low: '', high: 'Top', allowChange: false, later: 1 }]);
  assert.deepEqual(read[0], { id: 'r', type: 'rating', text: 'Rate', scale: 8, high: 'Top', allowChange: false, later: 1 });
  assert.deepEqual(q.voteOptions(read[0]), ['1', '2', '3', '4', '5', '6', '7', '8 · Top']);
  assert.equal(q.questionLocked(read[0], { live: false, answers: 0 }), false);
});

test('an older build reads a rating and writes it back unchanged, and never asks it (AC-1)', () => {
  const rating = q.makeQuestion('r', 'rating', 'How was it?', [], false, { scale: 6, low: 'Poor', high: 'Great' }).question;
  const stored = JSON.parse(JSON.stringify([{ id: 'v', type: 'choice', text: 'Vote', options: ['A', 'B'] }, rating]));
  const read = older.readQuestions(stored);
  assert.deepEqual(read[1], rating, 'the older build keeps the rating whole');
  assert.equal(older.isKnownType('rating'), false);
  assert.equal(older.questionLocked(read[1], { live: false, answers: 0 }), true, 'shown, never edited or put live');
  // Its own edits to the list write the rating back exactly as it came.
  const moved = older.moveQuestion(read, 'r', 0);
  const edited = older.editQuestion(moved, 'v', { text: 'Vote now' }, false).list;
  assert.deepEqual(JSON.parse(JSON.stringify(edited)).find((x) => x.id === 'r'), rating);
  // And this build reads that list back to the same rating.
  assert.deepEqual(q.readQuestions(JSON.parse(JSON.stringify(edited))).find((x) => x.id === 'r'), rating);
});

test('a quiz needs its correct option, and goes live as a vote that carries no trace of it (AC-3)', () => {
  assert.equal(q.makeQuestion('z', 'quiz', 'Largest planet?', ['Mars', 'Jupiter']).error, 'Mark the correct option.');
  assert.equal(q.makeQuestion('z', 'quiz', 'Largest planet?', ['Mars', 'Jupiter'], true, undefined, 2).error, 'Mark the correct option.');
  const quiz = q.makeQuestion('z', 'quiz', 'Largest planet?', [' Mars ', '', 'Jupiter', 'Saturn'], false, undefined, 1).question;
  assert.deepEqual(quiz, { id: 'z', type: 'quiz', text: 'Largest planet?', options: ['Mars', 'Jupiter', 'Saturn'], correct: 1, allowChange: false });
  // Revealed or not, what goes live is a plain vote: no correct index, no reveal, nothing else.
  for (const asked of [quiz, { ...quiz, revealed: 'round-1' }]) {
    const live = q.toLive(asked);
    assert.deepEqual(live, { id: 'z', type: 'choice', text: 'Largest planet?', options: ['Mars', 'Jupiter', 'Saturn'], allowChange: false });
    assert.doesNotMatch(JSON.stringify(live), /correct|reveal/i);
  }
  assert.equal(q.isVoteType('quiz'), true);
  assert.equal(q.isKnownType('quiz'), true);
});

test('a quiz is read, revealed for one closed count, and never revealed as a copy or an edit (AC-3)', () => {
  const quiz = q.makeQuestion('z', 'quiz', 'Largest planet?', ['Mars', 'Jupiter'], true, undefined, 1).question;
  // A correct index that names no option is dropped on read, so the composer asks for one.
  assert.equal(q.readQuestions([{ ...quiz, correct: 5 }])[0].correct, undefined);
  let list = q.setQuizRevealed([quiz], 'z', 'round-1');
  assert.equal(list[0].revealed, 'round-1');
  assert.deepEqual(q.readQuestions(JSON.parse(JSON.stringify(list))), list);
  assert.equal(q.quizCorrectFor(list[0], { id: 'round-1', closed: true }), 1);
  assert.equal(q.quizCorrectFor(list[0], { id: 'round-1', closed: false }), null, 'an open count shows no answer');
  assert.equal(q.quizCorrectFor(list[0], { id: 'round-2', closed: true }), null, 'a new count is not revealed');
  assert.equal(q.quizCorrectFor(quiz, { id: 'round-1', closed: true }), null);
  assert.equal(q.quizCorrectFor({ ...quiz, type: 'choice' }, { id: 'round-1', closed: true }), null);
  const copied = q.duplicateQuestion(list, 'z', 'z2');
  assert.equal(copied[1].revealed, undefined);
  assert.equal(copied[1].correct, 1);
  const edited = q.editQuestion(list, 'z', { correct: 0 }, false).list;
  assert.deepEqual(edited[0], { ...quiz, correct: 0 });
  list = q.setQuizRevealed(list, 'z', null);
  assert.deepEqual(list[0], quiz);
  // An older build keeps a quiz whole and never asks it.
  const read = older.readQuestions(JSON.parse(JSON.stringify([{ ...quiz, revealed: 'round-1' }])));
  assert.deepEqual(read[0], { ...quiz, revealed: 'round-1' });
  assert.equal(older.questionLocked(read[0], { live: false, answers: 0 }), true);
});
