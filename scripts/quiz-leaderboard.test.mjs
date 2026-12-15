// guards: src/model/leaderboard.ts
// guards: src/control/leaderboardStaging.ts
// guards: src/audience/localAudience.ts
//
// THE QUIZ LEADERBOARD (docs/work-specs/audience-question-types/spec.md AC-8), in Node: points come
// only from revealed quiz questions, one per correct phone, a reveal counted once however often it
// is listed; the board is ordered by points with ties sharing a place and cut to the graphic's rows;
// before the first reveal it has no rows; only an approved nickname ever reaches a row, and a phone
// whose newest nickname is pending, rejected or anonymous is unnamed; the rehearsal provider answers
// as migration 0159 does; a press adds the cue and every later follow only rewrites one.

import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { leaderboardKey, leaderboardMap, leaderboardValues, placeRows, revealedAnswers, isLeaderboardKey } = await import('../src/model/leaderboard.ts');
const { leaderboardGraphics, restageLeaderboards, stageLeaderboard, takesLeaderboard } = await import('../src/control/leaderboardStaging.ts');
const { createLocalAudience } = await import('../src/audience/localAudience.ts');
const { clampProvenance, isNickname } = await import('../src/audience/audienceTypes.ts');

test('only a revealed quiz question gives answers, with its own count and correct option', () => {
  const questions = [
    { id: 'q1', type: 'quiz', text: 'Largest?', options: ['Mars', 'Jupiter'], correct: 1, revealed: 'r1' },
    { id: 'q2', type: 'quiz', text: 'Smallest?', options: ['Mercury', 'Mars'], correct: 0 },
    { id: 'q3', type: 'choice', text: 'Best?', options: ['A', 'B'] },
  ];
  assert.deepEqual(revealedAnswers(questions), [{ roundId: 'r1', option: 1 }]);
  assert.deepEqual(revealedAnswers(undefined), []);
});

test('ordered by points then name, ties share a place, cut to the rows there are', () => {
  const rows = placeRows([
    { name: 'Cara', points: 1 },
    { name: 'Ben', points: 2 },
    { name: 'Ana', points: 2 },
    { name: 'Dev', points: 3 },
    { name: '  ', points: 9 },
    { name: 'Zero', points: 0 },
  ]);
  assert.deepEqual(rows, [
    { name: 'Dev', points: 3, place: 1 },
    { name: 'Ana', points: 2, place: 2 },
    { name: 'Ben', points: 2, place: 2 },
    { name: 'Cara', points: 1, place: 4 },
  ]);
  assert.deepEqual(placeRows([{ name: 'A', points: 1 }, { name: 'B', points: 1 }], 1), [{ name: 'A', points: 1, place: 1 }]);
});

test('a graphic takes it by the ranking titles, and every row past the board is emptied', () => {
  const fields = [
    { field: 'f0', title: 'Title' },
    { field: 'f1', title: 'Name 1' },
    { field: 'f2', title: 'Points 1' },
    { field: 'f3', title: 'Name 2' },
    { field: 'f4', title: 'Points 2' },
    { field: 'f5', title: 'Name 4' },
    { field: 'f6', title: 'Points 4' },
  ];
  // Row 3 is missing, so the board has two rows.
  assert.deepEqual(leaderboardMap(fields), [{ name: 'f1', points: 'f2' }, { name: 'f3', points: 'f4' }]);
  assert.equal(takesLeaderboard(fields), true);
  assert.equal(takesLeaderboard([{ field: 'f0', title: 'Options' }]), false);
  assert.deepEqual(leaderboardValues(leaderboardMap(fields), [{ name: 'Ana', points: 2 }, { name: 'Ben', points: 3 }, { name: 'Cara', points: 1 }]), {
    f1: 'Ben', f2: '3', f3: 'Ana', f4: '2',
  });
  // Before the first reveal: no rows.
  assert.deepEqual(leaderboardValues(leaderboardMap(fields), []), { f1: '', f2: '', f3: '', f4: '' });
});

test('the cue key is never a question id', () => {
  assert.equal(isLeaderboardKey(leaderboardKey('g1')), true);
  assert.equal(leaderboardKey('g1').includes('#'), true);
  assert.deepEqual(leaderboardGraphics({ resultCues: { q1: 'c1', 'q1#strip': 'c2', [leaderboardKey('g1')]: 'c3' } }), ['g1']);
});

test('an import or a paste can never pass for a nickname', () => {
  assert.equal(clampProvenance({ source: 'nickname' }).source, null);
  assert.equal(clampProvenance({ source: 'YouTube' }).source, 'YouTube');
  assert.equal(isNickname({ source: 'Nickname', roundId: null }), true);
  assert.equal(isNickname({ source: 'Nickname', roundId: 'r1' }), false);
});

/** A rehearsal room with one quiz question asked, two phones voting, then stopped. */
async function quizRoom() {
  const b = createLocalAudience({ productionName: 'Quiz Night' });
  await b.askNicknames();
  const round = await b.goLive({ id: 'q1', type: 'choice', text: 'Largest?', options: ['Mars', 'Jupiter'] });
  assert.equal((await b.vote('phone-ana', round.id, 1, round.revision)).ok, true);
  assert.equal((await b.vote('phone-ben', round.id, 1, round.revision)).ok, true);
  assert.equal((await b.vote('phone-cy', round.id, 0, round.revision)).ok, true);
  return { b, round };
}

test('rehearsal: points only for approved nicknames, each closed round once, a newer pending name unnames', async () => {
  const { b, round } = await quizRoom();
  assert.equal((await b.joinView('phone-ana')).state.nicknames, true);
  assert.equal((await b.nickname('phone-ana', 'Ana')).ok, true);
  assert.equal((await b.nickname('phone-ana', 'Ana')).ok, true);
  assert.equal((await b.nickname('phone-ben', 'Ben')).ok, true);
  assert.equal((await b.nickname('phone-cy', 'x'.repeat(25))).ok, false);
  const names = (await b.list()).filter(isNickname);
  assert.equal(names.length, 2, 'the same name twice is one row');
  assert.deepEqual((await b.joinView('phone-ana')).mine.map((m) => m.nickname), [true]);

  const answers = [{ roundId: round.id, option: 1 }, { roundId: round.id, option: 1 }];
  // Still open: nothing counts.
  assert.deepEqual(await b.quizPoints(answers), []);
  await b.stop(round.id);
  // Closed, nobody approved: nothing leaves.
  assert.deepEqual(await b.quizPoints(answers), []);
  await b.update(names.find((n) => n.body === 'Ana').id, { status: 'approved' });
  await b.update(names.find((n) => n.body === 'Ben').id, { status: 'rejected' });
  assert.deepEqual(await b.quizPoints(answers), [{ name: 'Ana', points: 1 }]);
  // Made anonymous: unnamed.
  await b.update(names.find((n) => n.body === 'Ana').id, { anonymize: true });
  assert.deepEqual(await b.quizPoints(answers), []);
  await b.update(names.find((n) => n.body === 'Ana').id, { anonymize: false });
  // A newer nickname waiting for approval unnames the phone.
  await b.nickname('phone-ana', 'Ana B');
  assert.deepEqual(await b.quizPoints(answers), []);
});

test('rehearsal: no nickname before a quiz asked for one', async () => {
  const b = createLocalAudience({ productionName: 'Show' });
  assert.equal((await b.joinView('phone-1')).state.nicknames, false);
  assert.equal((await b.nickname('phone-1', 'Ana')).ok, false);
});

/** A fake of model/shows.ts `stageShowResult` over one record: update the mapped cue, or add one
 *  when not close-only. */
function fakeStore(graphics) {
  const show = { id: 's1', graphics, cues: [], resultCues: {} };
  const calls = [];
  const stage = (_showId, key, opts) => {
    calls.push({ key, closeOnly: !!opts.closeOnly, remember: opts.remember });
    const mapped = show.resultCues[key];
    let cue = show.cues.find((c) => c.id === mapped);
    const g = graphics.find((x) => x.id === opts.chosen);
    const values = g ? opts.valuesFor(g.template.fields) : null;
    if (!cue && (opts.closeOnly || !values)) return { shows: [show], error: null, outcome: () => ({ plan: null, cueId: null }) };
    if (!cue) {
      cue = { id: `c${show.cues.length + 1}`, sourceId: g.id, label: opts.label, values: {} };
      show.cues.push(cue);
      show.resultCues[key] = cue.id;
    }
    cue.values = { ...cue.values, ...values };
    return { shows: [show], error: null, outcome: () => ({ plan: { kind: 'update' }, cueId: cue.id }) };
  };
  const deps = { stage, commit: async () => null, setShows: () => {}, reread: () => [show] };
  return { show, calls, deps };
}

test('the press adds the cue; every follow rewrites it and never adds one or remembers a target', async () => {
  const board = { id: 'g1', name: 'Leaderboard Lower', template: { fields: [{ field: 'f1', title: 'Name 1' }, { field: 'f2', title: 'Points 1' }] } };
  const { show, calls, deps } = fakeStore([board]);
  // Nothing mapped yet: a follow adds nothing.
  assert.equal(await restageLeaderboards(show, [{ name: 'Ana', points: 1 }], deps), null);
  assert.equal(show.cues.length, 0);
  const first = await stageLeaderboard('s1', { graphicId: 'g1', scores: [], label: 'Quiz leaderboard', add: true }, deps);
  assert.equal(first.ok, true);
  assert.deepEqual(show.cues[0].values, { f1: '', f2: '' });
  await restageLeaderboards(show, [{ name: 'Ana', points: 2 }], deps);
  assert.deepEqual(show.cues[0].values, { f1: 'Ana', f2: '2' });
  assert.equal(show.cues.length, 1);
  assert.deepEqual(calls.map((c) => [c.key, c.closeOnly, c.remember]), [
    [leaderboardKey('g1'), false, false],
    [leaderboardKey('g1'), true, false],
  ]);
});

test('follows run one after another, each reading when its turn comes, so an older reading never lands last', async () => {
  const { leaderboardFollower } = await import('../src/control/leaderboardStaging.ts');
  let server = 'Ana';
  const written = [];
  const delays = [30, 0];
  const follow = leaderboardFollower(async () => {
    const reading = server; // the points as read at the start of this follow
    await new Promise((r) => setTimeout(r, delays.shift()));
    written.push(reading);
    return null;
  });
  const first = follow(); // Ana approved: a slow reading
  server = ''; // rejected meanwhile
  const second = follow();
  await Promise.all([first, second]);
  assert.equal(written.at(-1), '', 'the rejection is written last');
});

test('a server without the points function reads as no rows and says so, not as a failure', async () => {
  const { readPoints, LEADERBOARD_UNAVAILABLE } = await import('../src/control/leaderboardStaging.ts');
  assert.deepEqual(await readPoints(async () => [{ name: 'Ana', points: 1 }]), { scores: [{ name: 'Ana', points: 1 }], note: null });
  const missing = await readPoints(async () => {
    throw new Error('Could not find the function public.audience_quiz_points(p_answers, p_slug) in the schema cache');
  });
  assert.deepEqual(missing, { scores: [], note: LEADERBOARD_UNAVAILABLE });
  assert.equal(await readPoints(async () => { throw new Error('Failed to fetch'); }), null);
});

test('an add runs on the follows\' queue, so a nickname change during a slow add still wins', async () => {
  const { leaderboardFollower } = await import('../src/control/leaderboardStaging.ts');
  let server = 'Ana';
  const written = [];
  const follow = leaderboardFollower(async () => {
    written.push(`follow:${server}`);
    return null;
  });
  const add = follow(async () => {
    const reading = server; // the add reads Ana, then is slow to stage
    await new Promise((r) => setTimeout(r, 30));
    written.push(`add:${reading}`);
    return null;
  });
  await new Promise((r) => setTimeout(r, 5));
  server = ''; // rejected while the add is in flight
  const after = follow();
  await Promise.all([add, after]);
  assert.deepEqual(written, ['add:Ana', 'follow:'], 'the follow runs after the add and writes the newest reading');
});
