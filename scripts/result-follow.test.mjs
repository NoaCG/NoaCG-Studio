// guards: src/control/resultFollow.ts
// guards: src/control/voteCountWords.ts
// guards: src/control/livePath.ts
//
// A VOTE'S COUNTS FOLLOW IT (issue #3423), in Node. Pinned: a question that has never gone live gets
// its result cue with every option at 0 (the staging rule, through the same `stageResults`); while
// its vote is open the cue's Options and Vote count follow the provider's counts as live figures
// (never the Question, the status or the live switch, and never a write to the saved cue); on air,
// each changed reading goes out once, an unchanged one sends nothing, a send that did not land is
// tried again, and only the page that airs sends; off air nothing is sent, and a Take airs the
// reading laid over the cue; a closed vote keeps its final counts over the cue until the saved cue says closed; a
// vote with no result cue and a failed read leave nothing following; readings never overlap.

import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { createFollowLead, createResultFollow, followSends, followValues, followTarget, FOLLOW_LIVE_MS, FOLLOW_IDLE_MS } = await import('../src/control/resultFollow.ts');
const { readLiveEntry } = await import('../src/control/livePath.ts');
const { stageResults, tallyValues, pollFieldMap } = await import('../src/control/resultStaging.ts');

const f = (field, title) => ({ field, title, ftype: 'textfield' });
const boardFields = [f('f0', 'Question'), f('f1', 'Options'), f('f2', 'Vote count'), f('f3', 'Vote status'), f('f4', 'Live figures')];
const show = () => ({
  graphics: [{ id: 'g1', name: 'House Vote', type: 'x', savedAt: '', template: { name: 'House Vote', fields: boardFields } }],
  cues: [{ id: 'c1', sourceId: 'g1', label: 'Vote — Who wins?', values: { f0: 'Who wins?', f1: 'Home | 0\nAway | 0', f2: '0 votes · voting open' } }],
  resultCues: { q1: 'c1' },
});
const open = (over = {}) => ({ id: 'r1', kind: 'poll', questionId: 'q1', revision: 1, question: 'Who wins?', options: ['Home', 'Away'], correctOption: null, closedAt: null, ...over });
const tally = (a, b) => ({ roundId: 'r1', counts: [a, b], total: a + b });

/** A follow over a scripted provider and a hand-cranked clock. */
function rig({ rounds = [open()], counts = tally(0, 0), onAir = null, aired = null, airs = true, landed = true, record = show(), bound = [] } = {}) {
  const state = { rounds, counts, onAir, aired, airs, landed, record, sent: [], marks: [], order: [], timers: [], reads: 0, inFlight: 0, maxInFlight: 0 };
  const follow = createResultFollow({
    rounds: async () => {
      state.reads += 1;
      state.inFlight += 1;
      state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
      await null;
      state.inFlight -= 1;
      if (state.rounds instanceof Error) throw state.rounds;
      return state.rounds;
    },
    tally: async () => {
      if (state.counts instanceof Error) throw state.counts;
      return state.counts;
    },
    show: () => state.record,
    onAir: (cueId) => ([state.onAir].flat().includes(cueId) ? 'House Vote' : null),
    // The page's record: the Take's own figures, then each count at its press, landed or not.
    airing: () => state.aired,
    airs: () => state.airs,
    air: async (cueId, values, mark) => {
      state.sent.push({ cueId, values });
      state.aired = { ...state.aired, ...Object.fromEntries(Object.entries(values).filter(([k]) => !bound.includes(k))) };
      state.marks.push(mark);
      state.order.push('air');
      return typeof state.landed === 'function' ? state.landed(cueId) : state.landed;
    },
    read: () => state.order.push('read'),
    setTimeout: (run, ms) => {
      const t = { run, ms };
      state.timers.push(t);
      return t;
    },
    clearTimeout: (t) => {
      state.timers = state.timers.filter((x) => x !== t);
    },
  });
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await null;
  };
  /** Fire the pending timer, as the clock would. */
  const tick = async () => {
    const t = state.timers.shift();
    assert.ok(t, 'a reading is scheduled');
    t.run();
    await settle();
    return t.ms;
  };
  return { follow, state, settle, tick };
}

test('a question that has never gone live gets its result cue with every option at 0, saying neither open nor closed', async () => {
  const writes = [];
  const record = { id: 's1', graphics: show().graphics, cues: [], resultCues: {} };
  const result = await stageResults(
    record,
    { questionId: 'q1', round: { question: 'Who wins?', options: ['Home', 'Away', 'Draw'] }, tally: { counts: [0, 0, 0], total: 0 }, closed: false, liveFigures: false, label: 'Vote — Who wins?', chosen: 'g1', notYet: true },
    {
      stage: (_id, questionId, opts) => {
        const values = opts.valuesFor(boardFields);
        writes.push({ questionId, values });
        return { shows: [record], error: null, outcome: () => ({ plan: { kind: 'add', graphicId: 'g1' }, cueId: 'c-new' }) };
      },
      commit: async () => null,
      setShows: () => {},
      reread: () => [record],
    },
  );
  assert.equal(result.ok, true);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].questionId, 'q1');
  assert.deepEqual(writes[0].values, { f0: 'Who wins?', f1: 'Home | 0\nAway | 0\nDraw | 0', f2: '0 votes', f3: '', f4: '' });
  // Its closing write, should the vote open and close while it is out, says closed as any other does.
  assert.equal(tallyValues({ question: 'Q', options: ['A'] }, { counts: [3], total: 3 }, pollFieldMap(boardFields), true, false, false).f2, '3 votes · voting closed');
});

test('the live figures are the Options and Vote count lines, worded as the saved cue is', () => {
  const values = followValues(open(), tally(3, 1), boardFields);
  assert.deepEqual(values, { f1: 'Home | 3\nAway | 1', f2: '4 votes · voting open' });
  const saved = tallyValues(open(), tally(3, 1), pollFieldMap(boardFields), false, false);
  assert.equal(values.f1, saved.f1);
  assert.equal(values.f2, saved.f2);
  assert.equal(followValues(open(), tally(1, 0), [f('f0', 'Name')]), null);
  // A board with no count line follows its Options alone.
  assert.deepEqual(followValues(open(), tally(1, 0), [f('f0', 'Question'), f('f1', 'Options')]), { f1: 'Home | 1\nAway | 0' });
});

test('a rating\u2019s Average follows with its counts (audience-question-types AC-2)', () => {
  const scale = { question: 'Rate it', options: ['1 · Poor', '2', '3 · Great'] };
  const fields = [f('f0', 'Question'), f('f1', 'Options'), f('f2', 'Vote count'), f('f5', 'Average')];
  assert.deepEqual(followValues(scale, { counts: [1, 0, 3], total: 4 }, fields), { f1: '1 · Poor | 1\n2 | 0\n3 · Great | 3', f2: '4 votes · voting open', f5: '2.5' });
});

test('a quiz on a catalog answer board follows with its audience shares, and nothing else of it moves (audience-question-types AC-4)', () => {
  const quiz = { question: 'Largest planet?', options: ['Mars', 'Jupiter', 'Saturn'] };
  const answerBoard = [f('f0', 'Question'), f('f1', 'Answer A'), f('f2', 'Answer B'), f('f3', 'Answer C'), f('f4', 'Correct answer'), f('f5', 'Selected answer'), f('f6', 'Audience results')];
  assert.deepEqual(followValues(quiz, { counts: [1, 6, 3], total: 10 }, answerBoard), { f6: '10 | 60 | 30' });
  // An answer board without the audience line has nothing that follows.
  assert.equal(followValues(quiz, { counts: [1, 6, 3], total: 10 }, answerBoard.slice(0, 6)), null);
  const s = show();
  s.graphics[0].template.fields = answerBoard;
  assert.equal(followTarget(s, [open({ question: quiz.question, options: quiz.options })]).cues[0].cueId, 'c1');
});

test('only an open vote with a result cue on a result graphic follows', () => {
  assert.deepEqual(followTarget(show(), [open()]).cues.map((c) => c.cueId), ['c1']);
  assert.equal(followTarget(show(), [open({ closedAt: '2026-01-01T00:00:00Z' })]), null);
  assert.equal(followTarget(show(), [open({ kind: 'word' })]), null);
  assert.equal(followTarget(show(), [open({ questionId: 'q2' })]), null);
  const gone = show();
  gone.cues = [];
  assert.equal(followTarget(gone, [open()]), null);
  const strap = show();
  strap.graphics[0].template.fields = [f('f0', 'Name')];
  assert.equal(followTarget(strap, [open()]), null);
  assert.equal(followTarget(null, [open()]), null);
});

test('while the vote is open the cue follows the counts, and the saved cue is never written', async () => {
  const { follow, state, settle, tick } = rig();
  const before = JSON.stringify(state.record);
  await settle();
  assert.deepEqual(follow.figures.get(), { c1: { f1: 'Home | 0\nAway | 0', f2: '0 votes · voting open' } });
  state.counts = tally(2, 1);
  assert.equal(await tick(), FOLLOW_LIVE_MS);
  assert.deepEqual(follow.figures.get(), { c1: { f1: 'Home | 2\nAway | 1', f2: '3 votes · voting open' } });
  // An unchanged reading keeps the same object, so nothing redraws.
  const held = follow.figures.get();
  await tick();
  assert.equal(follow.figures.get(), held);
  assert.equal(JSON.stringify(state.record), before);
  assert.deepEqual(state.sent, [], 'off air nothing is sent');
  follow.dispose();
});

test('on air each changed reading goes out once; a send that did not land goes again', async () => {
  const { follow, state, settle, tick } = rig({ onAir: 'c1', counts: tally(1, 0) });
  await settle();
  assert.deepEqual(state.sent, [{ cueId: 'c1', values: { f1: 'Home | 1\nAway | 0', f2: '1 vote · voting open' } }]);
  await tick();
  assert.equal(state.sent.length, 1, 'an unchanged reading sends nothing');
  state.counts = tally(1, 1);
  state.landed = false;
  await tick();
  assert.equal(state.sent.length, 2);
  await tick();
  assert.equal(state.sent.length, 3, 'not landed, so it goes again');
  state.landed = true;
  await tick();
  assert.equal(state.sent.length, 4);
  await tick();
  assert.equal(state.sent.length, 4);
  // Off air, then taken: the Take aired the reading laid over the cue, so only a newer one goes.
  state.onAir = null;
  await tick();
  state.onAir = 'c1';
  state.aired = { f0: 'Who wins?', f1: 'Home | 1\nAway | 1', f2: '2 votes \u00b7 voting open' };
  await tick();
  assert.equal(state.sent.length, 4);
  state.counts = tally(2, 1);
  await tick();
  assert.equal(state.sent.length, 5);
  follow.dispose();
});

test('a page that reads a vote before it knows the graphic is on air sends it once it does (#4096, #4188)', async () => {
  // The Take, this page's or another operator's, or the air a reloaded page finds, holds 5 votes.
  const { state, settle, tick } = rig({ counts: tally(3, 2) });
  await settle();
  // The sixth arrives while the graphic still reads as off air here.
  state.counts = tally(3, 3);
  await tick();
  assert.deepEqual(state.sent, []);
  state.onAir = 'c1';
  state.aired = { f0: 'Who wins?', f1: 'Home | 3\nAway | 2', f2: '5 votes \u00b7 voting open' };
  await tick();
  assert.deepEqual(state.sent.map((s) => s.values.f2), ['6 votes \u00b7 voting open']);
  await tick();
  assert.equal(state.sent.length, 1, 'and once');
});

test('the first count after a Take that did not land goes again, though the page has recorded it (#4188)', async () => {
  const { state, settle, tick } = rig({ onAir: 'c1', counts: tally(3, 3), landed: false, aired: { f1: 'Home | 3\nAway | 2', f2: '5 votes \u00b7 voting open' } });
  await settle();
  assert.equal(state.sent.length, 1);
  state.landed = true;
  await tick();
  assert.equal(state.sent.length, 2, 'not landed, so it goes again');
  await tick();
  assert.equal(state.sent.length, 2);
});

test("another operator's Take that carries an older count is put right on the next reading, once (#4281)", async () => {
  const { state, settle, tick } = rig({ onAir: 'c1', counts: tally(3, 3), aired: { f1: 'Home | 0\nAway | 0', f2: '0 votes \u00b7 voting open' } });
  await settle();
  assert.equal(state.sent.length, 1);
  // Off and on again between two readings: this page never read it off air.
  state.aired = { f0: 'Who wins?', f1: 'Home | 3\nAway | 2', f2: '5 votes \u00b7 voting open' };
  await tick();
  assert.deepEqual(state.sent.map((s) => s.values.f2), ['6 votes \u00b7 voting open', '6 votes \u00b7 voting open']);
  await tick();
  assert.equal(state.sent.length, 2, 'and once');
  // The page that does not send says nothing, and sends it once it is the one that does.
  state.airs = false;
  state.aired = { ...state.aired, f1: 'Home | 3\nAway | 2' };
  await tick();
  assert.equal(state.sent.length, 2);
  state.airs = true;
  await tick();
  assert.equal(state.sent.length, 3);
});

test("a graphic taken off before its count's answer, and on again with an older one, gets the newest (#4281)", async () => {
  let answer;
  const { state, settle, tick } = rig({ onAir: 'c1', counts: tally(3, 3), landed: () => new Promise((resolve) => (answer = resolve)) });
  await settle();
  state.onAir = null;
  state.aired = null;
  answer(true);
  await settle();
  state.landed = true;
  state.onAir = 'c1';
  state.aired = { f1: 'Home | 3\nAway | 2', f2: '5 votes \u00b7 voting open' };
  await tick();
  assert.equal(state.sent.length, 2);
  await tick();
  assert.equal(state.sent.length, 2);
});

test('a field bound to other data, which the send leaves out, is not taken for a replaced count (#4281)', async () => {
  const { state, settle, tick } = rig({ onAir: 'c1', counts: tally(3, 3), bound: ['f2'], aired: { f2: 'Tonight' } });
  await settle();
  assert.equal(state.sent.length, 1);
  for (const words of ['Tonight', 'Now', 'Later']) {
    state.aired = { ...state.aired, f2: words };
    await tick();
  }
  assert.equal(state.sent.length, 1);
});

test('a vote on a lower third and a full screen follows on both, each on air by its own send (#4093)', async () => {
  const record = show();
  record.graphics.push({ ...record.graphics[0], id: 'g2', name: 'Sport Vote', template: { name: 'Sport Vote', fields: [f('f0', 'Question'), f('f7', 'Options')] } });
  record.cues.push({ id: 'c2', sourceId: 'g2', label: 'Vote — Who wins?', values: { f0: 'Who wins?', f7: 'Home | 0\nAway | 0' } });
  record.resultCues = { q1: 'c2' };
  record.voteCues = { 'q1#c2': 'Who wins?', 'q1#c1': '', 'q1#gone': '', 'q10#c9': '' };
  const { follow, state, settle, tick } = rig({ record, onAir: ['c1', 'c2'], counts: tally(1, 0) });
  await settle();
  assert.deepEqual(state.sent, [
    { cueId: 'c2', values: { f7: 'Home | 1\nAway | 0' } },
    { cueId: 'c1', values: { f1: 'Home | 1\nAway | 0', f2: '1 vote · voting open' } },
  ]);
  assert.deepEqual(Object.keys(follow.figures.get()).sort(), ['c1', 'c2']);
  // One that did not land goes again alone.
  state.counts = tally(2, 0);
  state.landed = (cueId) => cueId === 'c2';
  await tick();
  assert.equal(state.sent.length, 4);
  state.landed = true;
  await tick();
  assert.deepEqual(state.sent.slice(4).map((s) => s.cueId), ['c1']);
  // One layer's send that is slow to answer keeps only that layer's next counts waiting.
  state.counts = tally(3, 0);
  let answer;
  state.landed = (cueId) => (cueId === 'c1' ? new Promise((resolve) => (answer = resolve)) : true);
  await tick();
  state.counts = tally(4, 0);
  await tick();
  assert.deepEqual(state.sent.slice(5).map((s) => s.cueId), ['c2', 'c1', 'c2']);
  answer(true);
  state.landed = true;
  await tick();
  assert.deepEqual(state.sent.slice(8), [{ cueId: 'c1', values: { f1: 'Home | 4\nAway | 0', f2: '4 votes · voting open' } }]);
  // Closed: the final counts stay over each cue until that cue holds them.
  state.rounds = [open({ closedAt: '2026-01-01T00:00:00Z' })];
  await tick();
  assert.equal(follow.figures.get().c1.f2, '4 votes · voting closed');
  record.cues[0].values = { ...record.cues[0].values, f1: 'Home | 4\nAway | 0', f2: '4 votes · voting closed' };
  await tick();
  assert.equal(follow.figures.get().c1, undefined);
  follow.dispose();
});

test('a page that does not air never sends, though its cue still follows', async () => {
  const { follow, state, settle } = rig({ onAir: 'c1', airs: false, counts: tally(4, 0) });
  await settle();
  assert.deepEqual(state.sent, []);
  assert.equal(follow.figures.get().c1.f2, '4 votes · voting open');
  follow.dispose();
});

test('a reading with fewer votes than one already shown is neither shown nor sent; a new round starts over (#3467)', async () => {
  const { follow, state, settle, tick } = rig({ onAir: 'c1', counts: tally(5, 3) });
  await settle();
  assert.equal(state.sent.length, 1);
  // A slower read comes back with an older count.
  state.counts = tally(4, 3);
  await tick();
  assert.equal(state.sent.length, 1, 'an older reading is not sent');
  assert.equal(follow.figures.get().c1.f2, '8 votes · voting open', 'nor shown');
  state.counts = tally(6, 3);
  await tick();
  assert.equal(state.sent.length, 2);
  assert.equal(state.sent[1].values.f2, '9 votes · voting open');
  // The question goes live again: a new round counts from zero, on the same cue.
  state.rounds = [open({ id: 'r2' })];
  state.counts = tally(1, 0);
  await tick();
  assert.equal(state.sent.length, 3);
  assert.equal(state.sent[2].values.f2, '1 vote · voting open');
  follow.dispose();
});

test('after Stop, Clear results and reopening the same round, the smaller new count follows on air: the mark names the revision (#3531 review)', async () => {
  const { follow, state, settle, tick } = rig({ onAir: 'c1', counts: tally(5, 3) });
  await settle();
  assert.equal(state.sent.length, 1);
  // Stop, then Clear results: the provider keeps the round id and moves its revision on.
  state.rounds = [open({ closedAt: '2026-01-01T10:00:00Z' })];
  await tick();
  state.rounds = [open({ revision: 2 })];
  state.counts = tally(1, 0);
  await tick();
  assert.equal(state.sent.length, 2, 'the new count goes');
  assert.equal(state.sent[1].values.f2, '1 vote · voting open');
  // The verbs and the log compare marks by round: the cleared vote is another one.
  assert.notEqual(state.marks[1].round, state.marks[0].round);
  follow.dispose();
});

test('one page sends across browsers: the lowest offering page in view, else a lock holder while nobody offers (#3467)', () => {
  const page = (id, fol, surface = 'production') => ({ id, surface, ...(fol ? { fol: 1 } : {}) });
  // No lock in this browser: never.
  assert.equal(followSends({ id: 'b', holds: false, offers: false }, []), false);
  // Alone, or Presence not joined: the browser's holder sends, as before.
  assert.equal(followSends({ id: 'b', holds: true, offers: true }, []), true);
  assert.equal(followSends({ id: 'b', holds: true, offers: false }, []), true);
  // Two operators in view: the lower id sends, and each page reaches the same answer.
  assert.equal(followSends({ id: 'b', holds: true, offers: true }, [page('a', true)]), false);
  assert.equal(followSends({ id: 'a', holds: true, offers: true }, [page('b', true)]), true);
  // A page in view wins over one out of view, whatever their ids.
  assert.equal(followSends({ id: 'a', holds: true, offers: false }, [page('b', true)]), false);
  assert.equal(followSends({ id: 'b', holds: true, offers: true }, [page('a', false)]), true);
  // Every operator out of view: no page offers, so each holder sends rather than none.
  assert.equal(followSends({ id: 'b', holds: true, offers: false }, [page('a', false)]), true);
  // The offer rides the page's Presence entry, read off the wire like any other field.
  assert.equal(readLiveEntry({ kind: 'operator', id: 'a', surface: 'production', fol: 1 }).fol, 1);
  assert.equal(readLiveEntry({ kind: 'operator', id: 'a', surface: 'production', fol: 'yes' }).fol, undefined);
  assert.deepEqual([1, 2, 0, true, undefined].map((dash) => readLiveEntry({ kind: 'operator', id: 'a', surface: 'production', dash }).dash), [1, 2, undefined, undefined, undefined], 'and so does what its dashboard reads');
  // The hosted control page and this page's own entry do not count.
  assert.equal(followSends({ id: 'b', holds: true, offers: true }, [page('a', true, 'hosted'), page('b', true)]), true);
});

test("each send carries its round and total, and the reading's end (where the lock is handed on) comes after the send (#3467)", async () => {
  const { follow, state, settle } = rig({ onAir: 'c1', counts: tally(2, 1) });
  await settle();
  assert.deepEqual(state.marks, [{ round: 'r1@1', total: 3 }]);
  assert.deepEqual(state.order, ['air', 'read']);
  follow.dispose();
});

/** One browser's lock for the follow: granted in order, as Web Locks grant it. */
function fakeLocks() {
  const queue = [];
  const grant = () => {
    const next = queue.find((l) => !l.gone);
    if (next && !next.isHeld) {
      next.isHeld = true;
      next.granted();
    }
  };
  return {
    ask: (granted) => {
      const l = { granted, isHeld: false, gone: false };
      queue.push(l);
      grant();
      return {
        held: () => l.isHeld && !l.gone,
        release: () => {
          l.gone = true;
          queue.splice(queue.indexOf(l), 1);
          grant();
        },
        waiting: async () => queue.some((o) => o !== l && !o.gone && !o.isHeld),
      };
    },
  };
}

test('a knock while this tab\'s counts are on their way to air waits for the reading to end (#3532)', async () => {
  let knock = () => {};
  let released = 0;
  const lead = createFollowLead({
    ask: (granted) => {
      queueMicrotask(granted);
      let held = true;
      return { held: () => held, release: () => ((held = false), (released += 1)), waiting: async () => true, onKnock: (run) => (knock = run) };
    },
    hidden: () => true,
    onVisibility: () => () => {},
    id: () => 'p1',
    others: () => [],
    offered: () => {},
  });
  await null;
  assert.equal(lead.sends(), true, 'the reading sends');
  knock();
  for (let i = 0; i < 5; i += 1) await null;
  assert.equal(released, 0, 'not mid-send');
  lead.look();
  for (let i = 0; i < 5; i += 1) await null;
  assert.equal(released, 1, 'handed over once the reading is done');
  lead.dispose();
});

test('two tabs both out of view each still send at their reading, passing the lock between them; a tab in view keeps it (#3467)', async () => {
  const locks = fakeLocks();
  const tab = (hidden) => {
    const view = { hidden, offered: [] };
    const lead = createFollowLead({ ask: locks.ask, hidden: () => view.hidden, onVisibility: () => () => {}, id: () => 'p1', others: () => [], offered: (o) => view.offered.push(o) });
    return { view, lead };
  };
  const a = tab(true);
  const b = tab(true);
  const settle = async () => {
    for (let i = 0; i < 10; i += 1) await null;
  };
  // A's reading: it holds the lock, so it sends; then, B waiting, it hands the lock on.
  assert.equal(a.lead.sends(), true);
  a.lead.look();
  await settle();
  assert.equal(a.lead.sends(), false);
  // B's reading: it sends, then hands back.
  assert.equal(b.lead.sends(), true);
  b.lead.look();
  await settle();
  assert.equal(a.lead.sends(), true);
  // In view, A keeps it and offers.
  a.view.hidden = false;
  a.lead.look();
  await settle();
  assert.equal(a.lead.sends(), true);
  assert.equal(a.view.offered.at(-1), true);
  // The grant is announced when it arrives: B, out of view, does not offer; A closes and B holds.
  a.lead.dispose();
  assert.equal(a.view.offered.at(-1), false);
  assert.equal(b.lead.sends(), true);
  b.view.hidden = false;
  b.lead.look();
  assert.equal(b.view.offered.at(-1), true);
  b.lead.dispose();
});

test('a closed vote stops going on air; its final counts stay over the cue until the saved cue says closed', async () => {
  const { follow, state, settle, tick } = rig({ onAir: 'c1', counts: tally(2, 2) });
  await settle();
  assert.equal(state.sent.length, 1);
  state.rounds = [open({ closedAt: '2026-01-01T00:00:00Z' })];
  state.counts = tally(9, 9);
  assert.equal(await tick(), FOLLOW_LIVE_MS);
  // The saved cue still holds the zeros it was prepared with: a board press must not air them, so the
  // final counts, worded closed, stay over it until the sweep's write arrives.
  assert.deepEqual(follow.figures.get(), { c1: { f1: 'Home | 9\nAway | 9', f2: '18 votes · voting closed' } });
  assert.equal(state.sent.length, 1, 'nothing goes on air after the close');
  assert.equal(state.timers[0].ms, FOLLOW_LIVE_MS, 'it keeps looking for the sweep at the live rate');
  // The closing sweep's write lands: the saved cue shows.
  state.record = show();
  state.record.cues[0].values = { f0: 'Who wins?', f1: 'Home | 2\nAway | 2', f2: '4 votes · voting closed', f3: 'closed' };
  await tick();
  assert.deepEqual(follow.figures.get(), {});
  assert.equal(state.sent.length, 1);
  // Nothing is open, so it only asks now and then whether a vote has opened.
  assert.equal(state.timers[0].ms, FOLLOW_IDLE_MS);
  follow.dispose();
});

test('a reopened vote keeps its final counts over the cue after its second Stop until they are saved, not the first stop\u2019s (#3805)', async () => {
  const closedCue = (a, b) => {
    const s = show();
    s.cues[0].values = { f0: 'Who wins?', f1: `Home | ${a}\nAway | ${b}`, f2: `${a + b} votes · voting closed`, f3: 'closed' };
    return s;
  };
  // The first stop saved 3 and 1. [what is saved after the second stop, whether it is let go]
  for (const [saved, why] of [
    [closedCue(10, 2), 'the final counts are saved'],
    [closedCue(8, 4), 'a correction by hand is saved instead'],
  ]) {
    const { follow, state, settle, tick } = rig({ onAir: 'c1', counts: tally(9, 2), record: closedCue(3, 1) });
    await settle();
    state.rounds = [open({ closedAt: '2026-01-01T00:00:00Z' })];
    state.counts = new Error('offline');
    await tick();
    assert.equal(follow.figures.get().c1?.f1, 'Home | 9\nAway | 2', 'the last counts stay while the final ones cannot be read');
    state.counts = tally(10, 2);
    assert.equal(await tick(), FOLLOW_LIVE_MS);
    assert.deepEqual(follow.figures.get(), { c1: { f1: 'Home | 10\nAway | 2', f2: '12 votes · voting closed' } });
    assert.equal(state.sent.length, 1, 'nothing goes on air after the close');
    state.record = saved;
    await tick();
    assert.deepEqual(follow.figures.get(), {}, why);
    assert.equal(state.timers[0].ms, FOLLOW_IDLE_MS);
    follow.dispose();
  }
  // Reopened and stopped with no new votes: the first stop's counts are the final ones.
  const { follow, state, settle, tick } = rig({ counts: tally(3, 1), record: closedCue(3, 1) });
  await settle();
  state.rounds = [open({ closedAt: '2026-01-01T00:00:00Z' })];
  await tick();
  assert.deepEqual(follow.figures.get(), {});
  follow.dispose();
});

test('a catalog answer board keeps its final shares over the cue until the final write lands, however late it is (#3697)', async () => {
  const record = (audience) => {
    const s = show();
    s.graphics[0].template.fields = [f('f0', 'Question'), f('f1', 'Answer A'), f('f2', 'Answer B'), f('f3', 'Correct answer'), f('f4', 'Audience results')];
    s.cues[0].values = { f0: 'Who wins?', f1: 'Home', f2: 'Away', f3: '', f4: audience };
    return s;
  };
  const { follow, state, settle, tick } = rig({ onAir: 'c1', counts: tally(3, 1), record: record('0 | 0') });
  await settle();
  assert.deepEqual(follow.figures.get(), { c1: { f4: '75 | 25' } });
  // Stop, with the final write still out: the saved cue holds the shares it was prepared with.
  state.rounds = [open({ closedAt: '2026-01-01T00:00:00Z' })];
  state.counts = new Error('offline');
  await tick();
  assert.deepEqual(follow.figures.get(), { c1: { f4: '75 | 25' } }, 'the last shares stay while the final counts cannot be read');
  state.counts = tally(4, 1);
  await tick();
  assert.deepEqual(follow.figures.get(), { c1: { f4: '80 | 20' } }, 'the final shares');
  // An older press's write lands meanwhile: still not the final one.
  state.record = record('75 | 25');
  assert.equal(await tick(), FOLLOW_LIVE_MS);
  assert.deepEqual(follow.figures.get(), { c1: { f4: '80 | 20' } });
  assert.equal(state.sent.length, 1, 'nothing goes on air after the close');
  // The final write lands: the saved cue shows, and the follow goes back to asking now and then.
  state.record = record('80 | 20');
  await tick();
  assert.deepEqual(follow.figures.get(), {});
  assert.equal(state.timers[0].ms, FOLLOW_IDLE_MS);
  // The operator's own edit afterwards is not covered.
  state.record = record('50 | 50');
  await tick();
  assert.deepEqual(follow.figures.get(), {});
  follow.dispose();
});

test('a closed answer board that no final write can reach is let go: its cue deleted, or its rows not fitting the quiz (#3697)', async () => {
  const answerBoard = (...answers) => {
    const s = show();
    s.graphics[0].template.fields = [f('f0', 'Question'), ...answers.map((a, i) => f(`a${i}`, `Answer ${a}`)), f('f3', 'Correct answer'), f('f4', 'Audience results')];
    s.cues[0].values = { f4: '0 | 0' };
    return s;
  };
  const gone = { ...answerBoard('A', 'B'), cues: [] };
  for (const [before, after] of [[answerBoard('A', 'B'), gone], [answerBoard('A', 'B', 'C'), answerBoard('A', 'B', 'C')]]) {
    const { follow, state, settle, tick } = rig({ counts: tally(3, 1), record: before });
    await settle();
    assert.deepEqual(follow.figures.get(), { c1: { f4: '75 | 25' } });
    state.rounds = [open({ closedAt: '2026-01-01T00:00:00Z' })];
    state.record = after;
    await tick();
    assert.deepEqual(follow.figures.get(), {});
    assert.equal(state.timers[0].ms, FOLLOW_IDLE_MS);
    follow.dispose();
  }
});

test('a Finnish graphic follows in Finnish, open and then closed, as its saved cue is worded (#3419)', async () => {
  const record = show();
  record.graphics[0].template.html = '<!DOCTYPE html>\n<html lang="fi-FI">\n<body></body></html>';
  const { follow, state, settle, tick } = rig({ onAir: 'c1', counts: tally(1, 0), record });
  await settle();
  assert.deepEqual(state.sent[0].values, { f1: 'Home | 1\nAway | 0', f2: '1 ääni · äänestys auki' });
  state.counts = tally(1000, 96);
  await tick();
  const many = `${new Intl.NumberFormat('fi').format(1096)} ääntä`;
  assert.equal(state.sent[1].values.f2, `${many} · äänestys auki`);
  state.rounds = [open({ closedAt: '2026-01-01T00:00:00Z' })];
  await tick();
  assert.equal(follow.figures.get().c1.f2, `${many} · äänestys suljettu`);
  // The same words as the saved cue's: one module writes both.
  assert.equal(followValues(open(), tally(1000, 96), boardFields, true, 'fi').f2, tallyValues(open(), tally(1000, 96), pollFieldMap(boardFields), true, false, false, 'fi').f2);
  follow.dispose();
});

test('a failed read changes nothing and reads again', async () => {
  const { follow, state, settle, tick } = rig({ onAir: 'c1', counts: tally(1, 0) });
  await settle();
  const held = follow.figures.get();
  state.counts = new Error('offline');
  await tick();
  assert.equal(follow.figures.get(), held);
  state.rounds = new Error('offline');
  await tick();
  assert.equal(follow.figures.get(), held);
  assert.equal(state.sent.length, 1);
  follow.dispose();
});

test('readings never overlap: a poke during one runs once after it', async () => {
  const { follow, state, settle } = rig();
  follow.poke();
  follow.poke();
  follow.poke();
  await settle();
  assert.equal(state.maxInFlight, 1);
  assert.equal(state.reads, 2, 'the first reading, then one more for the pokes during it');
  assert.equal(state.timers.length, 1, 'one reading scheduled');
  follow.dispose();
  assert.equal(state.timers.length, 0);
  follow.poke();
  await settle();
  assert.equal(state.reads, 2, 'nothing after dispose');
});
