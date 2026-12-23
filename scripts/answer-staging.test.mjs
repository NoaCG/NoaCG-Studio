// guards: src/control/answerStaging.ts
// guards: src/model/resultCues.ts
//
// AN OPEN QUESTION'S ANSWERS ON AIR (issue #3425), in Node: only approved answers are ever written,
// a step moves within them, one question keeps one lower-third cue that records which answer it
// holds, and the rewrite after a reject empties it. The staging function runs against a fake store
// that applies the plan the way model/shows.ts `stageShowResult` does (model/shows.ts is not
// importable in Node), as scripts/result-staging.test.mjs does.

import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { approvedAnswers, clearedQuestions, staleStrips, staleWalls, wallRewrite, stageAnswerStrip, stageAnswerWall, stepAnswer, stripAnswerId, stripDestinationOf, stripKey, stripValues, wallDestinationOf, wallFields, wallKey, wallLines, wallRoundOf, WALL_MAX, ANSWER_WALLS } = await import('../src/control/answerStaging.ts');
const { messageFields } = await import('../src/control/messageStaging.ts');
const { pollFieldMap } = await import('../src/control/resultStaging.ts');
const { wordCloudFields } = await import('../src/model/wordCloud.ts');
const { planResultCue, readResultCues } = await import('../src/model/resultCues.ts');

const card = (id, name = 'House Q&A') => ({
  id,
  name,
  template: {
    fields: [
      { field: 'f0', title: 'Label', value: 'AUDIENCE Q&A' },
      { field: 'f1', title: 'Question', value: 'Sample question' },
      { field: 'f2', title: 'Answer', value: 'Sample answer' },
      { field: 'f3', title: 'Asked by', value: 'Sample name' },
      { field: 'f4', title: 'Source', value: 'Zoom Q&A' },
    ],
  },
});
const board = (id) => ({ id, name: 'House Vote', template: { fields: [{ field: 'f0', title: 'Question' }, { field: 'f1', title: 'Options' }] } });
const cloud = (id) => ({ id, name: 'House Word Cloud', template: { fields: [{ field: 'f0', title: 'Label' }, { field: 'f1', title: 'Question' }, { field: 'f2', title: 'Words' }] } });
const quiz = (id) => ({ id, name: 'Quiz', template: { fields: [{ field: 'f0', title: 'Question' }, { field: 'f1', title: 'Correct answer' }] } });

/** A fake production store applying a plan as `stageShowResult` does, receipt included. */
function store(initial) {
  const s = { record: structuredClone(initial), refuse: null };
  s.stage = (_showId, key, opts) => {
    if (s.refuse) return { shows: [s.record], error: s.refuse, outcome: () => ({ plan: null, cueId: null }) };
    const show = structuredClone(s.record);
    const takes = (fields) => opts.valuesFor(fields) !== null;
    const plan = planResultCue(show, key, takes, opts.chosen, opts.target);
    if (plan.kind === 'choose' || (opts.closeOnly && plan.kind !== 'update')) return { shows: [s.record], error: null, outcome: () => ({ plan, cueId: null }) };
    if (opts.holding !== undefined && show.cues.find((c) => c.id === plan.cueId)?.stagedFrom?.candidateId !== opts.holding) {
      return { shows: [s.record], error: null, outcome: () => ({ plan: { kind: 'choose', replaced: null }, cueId: null }) };
    }
    const graphic = show.graphics.find((g) => g.id === plan.graphicId);
    const values = opts.valuesFor(graphic.template.fields);
    let cue = plan.kind === 'update' ? show.cues.find((c) => c.id === plan.cueId) : undefined;
    if (cue) cue.values = { ...cue.values, ...values };
    else {
      cue = { id: `cue-${show.cues.length + 1}`, sourceId: graphic.id, label: opts.label, values };
      show.cues.push(cue);
    }
    if (opts.stagedFrom) {
      const receipt = opts.stagedFrom(graphic.template.fields);
      if (receipt) cue.stagedFrom = receipt;
      else delete cue.stagedFrom;
    }
    show.resultCues = { ...readResultCues(show.resultCues), [key]: cue.id };
    if (opts.chosen && takes(show.graphics.find((g) => g.id === opts.chosen)?.template.fields ?? [])) show[opts.target] = opts.chosen;
    s.record = show;
    const id = cue.id;
    return { shows: [show], error: null, outcome: () => ({ plan, cueId: id }) };
  };
  s.deps = { stage: s.stage, commit: async () => null, setShows: () => {}, reread: () => [s.record] };
  return s;
}

/** Five answers to one Open question, as the provider holds them: two approved, two waiting, one
 *  rejected, and one approved answer to another question. */
const rows = [
  { id: 'a1', roundId: 'r1', status: 'new', createdAt: '2026-12-01T10:00:01Z', author: 'Ana', body: 'Waiting one' },
  { id: 'a2', roundId: 'r1', status: 'approved', createdAt: '2026-12-01T10:00:02Z', author: 'Ben', body: 'Approved two' },
  { id: 'a3', roundId: 'r1', status: 'rejected', createdAt: '2026-12-01T10:00:03Z', author: 'Cy', body: 'Rejected three' },
  { id: 'a5', roundId: 'r1', status: 'approved', createdAt: '2026-12-01T10:00:05Z', author: 'Eve', body: 'Approved five' },
  { id: 'a4', roundId: 'r1', status: 'new', createdAt: '2026-12-01T10:00:04Z', author: 'Dan', body: 'Waiting four' },
  { id: 'b1', roundId: 'r2', status: 'approved', createdAt: '2026-12-01T09:00:00Z', author: 'Zed', body: 'Another question' },
];
const air = (r) => ({ id: r.id, air: { author: r.author, body: r.body } });
const input = (answer, extra = {}) => ({ questionId: 'q1', answer, label: 'Answer: Ask us', at: '2026-12-01T10:01:00Z', ...extra });

test('only the round’s approved answers pass, oldest first: never a waiting or a rejected one', () => {
  assert.deepEqual(approvedAnswers(rows, 'r1').map((r) => r.id), ['a2', 'a5']);
  assert.deepEqual(approvedAnswers(rows, null), []);
});

test('a step moves within the approved answers, clamped, never wrapping', () => {
  const ok = approvedAnswers(rows, 'r1');
  assert.equal(stepAnswer(ok, 'a2', 1).id, 'a5');
  assert.equal(stepAnswer(ok, 'a5', 1).id, 'a5');
  assert.equal(stepAnswer(ok, 'a2', -1).id, 'a2');
  // The held answer is no longer approved (or none is held): the first approved one.
  assert.equal(stepAnswer(ok, 'a3', 1).id, 'a2');
  assert.equal(stepAnswer([], 'a2', 1), null);
});

test('the answer fills the body and the name; the card’s own Answer and Source are emptied; vote boards, word clouds and quiz boards take none', () => {
  const fields = card('g').template.fields;
  assert.deepEqual(stripValues(fields, { author: 'Ben', body: 'Approved two' }), { f1: 'Approved two', f2: '', f3: 'Ben', f4: '' });
  assert.deepEqual(stripValues(fields, null), { f1: '', f2: '', f3: '', f4: '' });
  assert.equal(stripValues(board('b').template.fields, { author: 'x', body: 'y' }), null);
  assert.equal(stripValues(cloud('c').template.fields, { author: 'x', body: 'y' }), null);
  assert.equal(stripValues(quiz('z').template.fields, { author: 'x', body: 'y' }), null);
});

test('the first press asks; a pick adds one cue recording its answer and is remembered as where messages go; a step updates that cue', async () => {
  const s = store({ id: 's', graphics: [board('g-vote'), card('g-card')], cues: [], resultCues: { q1: 'vote-cue' } });
  let out = await stageAnswerStrip(s.record, input(air(rows[1])), s.deps);
  assert.equal(out.ok, false);
  assert.equal(out.choose, true);
  assert.equal(s.record.cues.length, 0);

  out = await stageAnswerStrip(s.record, input(air(rows[1]), { chosen: 'g-card' }), s.deps);
  assert.equal(out.kind, 'added');
  assert.equal(s.record.messageTarget, 'g-card');
  assert.equal(s.record.cues[0].values.f1, 'Approved two');
  assert.equal(stripAnswerId(s.record, 'q1'), 'a2');
  assert.deepEqual(s.record.cues[0].stagedFrom.fields, ['f1', 'f3']);
  assert.deepEqual(stripDestinationOf(s.record, 'q1'), { graphicId: 'g-card', name: 'House Q&A' });
  // The question's own result key is left alone: the lower third has a key of its own.
  assert.equal(s.record.resultCues.q1, 'vote-cue');
  assert.equal(s.record.resultCues[stripKey('q1')], 'cue-1');

  const next = stepAnswer(approvedAnswers(rows, 'r1'), stripAnswerId(s.record, 'q1'), 1);
  out = await stageAnswerStrip(s.record, input(air(next)), s.deps);
  assert.equal(out.kind, 'updated');
  assert.equal(s.record.cues.length, 1);
  assert.equal(s.record.cues[0].values.f1, 'Approved five');
  assert.equal(stripAnswerId(s.record, 'q1'), 'a5');
});

test('a reject rewrites the cue empty and forgets its answer; with no cue the rewrite adds none', async () => {
  const s = store({ id: 's', graphics: [card('g-card')], cues: [], messageTarget: 'g-card' });
  let out = await stageAnswerStrip(s.record, input(air(rows[1]), { closeOnly: true }), s.deps);
  assert.equal(out.kind, 'none');
  assert.equal(s.record.cues.length, 0);

  await stageAnswerStrip(s.record, input(air(rows[1])), s.deps);
  out = await stageAnswerStrip(s.record, input(null, { closeOnly: true }), s.deps);
  assert.equal(out.ok, true);
  assert.equal(s.record.cues[0].values.f1, '');
  assert.equal(s.record.cues[0].values.f3, '');
  assert.equal(stripAnswerId(s.record, 'q1'), null);
  assert.match(out.message, /empty now/);
});

test('walking every answer and every step, no unapproved answer ever reaches a cue value', async () => {
  const s = store({ id: 's', graphics: [card('g-card')], cues: [], messageTarget: 'g-card' });
  const seen = new Set();
  const ok = approvedAnswers(rows, 'r1');
  let at = null;
  for (const by of [0, 1, 1, -1, -1, 1, 1, 1]) {
    const pick = stepAnswer(ok, at, by);
    await stageAnswerStrip(s.record, input(air(pick)), s.deps);
    at = stripAnswerId(s.record, 'q1');
    for (const v of Object.values(s.record.cues[0].values)) seen.add(v);
  }
  for (const r of rows.filter((x) => x.status !== 'approved' || x.roundId !== 'r1')) assert.ok(![...seen].some((v) => v.includes(r.body)), `${r.body} reached a cue`);
  assert.ok(seen.has('Approved two') && seen.has('Approved five'));
});

test('a refused write says so and records nothing', async () => {
  const s = store({ id: 's', graphics: [card('g-card')], cues: [], messageTarget: 'g-card' });
  s.refuse = 'storage is full';
  const out = await stageAnswerStrip(s.record, input(air(rows[1])), s.deps);
  assert.equal(out.ok, false);
  assert.match(out.message, /storage is full/);
  assert.equal(s.record.cues.length, 0);
});

// ── The answer wall ─────────────────────────────────────────────────────────────────────────

const wall = (id) => ({ id, name: 'House Answer Wall', template: { fields: [{ field: 'f0', title: 'Label' }, { field: 'f1', title: 'Heading' }, { field: 'f2', title: 'Answer cards' }] } });

test('a wall takes Heading and Answer cards; it is no vote board, word cloud or message card, and none of those is a wall', () => {
  const fields = wall('w').template.fields;
  assert.deepEqual(wallFields(fields), { heading: 'f1', cards: 'f2' });
  assert.equal(pollFieldMap(fields), null);
  assert.equal(wordCloudFields(fields), null);
  assert.equal(messageFields(fields), null);
  for (const other of [card('c'), board('b'), cloud('w2'), quiz('z')]) assert.equal(wallFields(other.template.fields), null);
  assert.deepEqual(ANSWER_WALLS.map((w) => w.id), ['ow01']);
});

test('the cards are one `answer | name` line each, at most twelve; a line break or a `|` in a name cannot split a card', () => {
  assert.equal(wallLines([{ body: 'Two\nlines', author: 'A|B' }, { body: 'x | y', author: 'C' }]), 'Two lines | A/B\nx | y | C');
  const many = Array.from({ length: 15 }, (_, i) => ({ body: `A${i}`, author: 'N' }));
  assert.equal(wallLines(many).split('\n').length, WALL_MAX);
});

test('the wall is written from the approved answers only, onto its own key; a second press updates the same cue; the rewrite adds none', async () => {
  const s = store({ id: 's', graphics: [card('g-card'), wall('g-wall')], cues: [], resultCues: {} });
  const approved = approvedAnswers(rows, 'r1').map((r) => ({ author: r.author, body: r.body }));
  const input = (extra = {}) => ({ questionId: 'q1', roundId: 'r1', question: 'Ask us', answers: approved, label: 'Answers: Ask us', at: '2026-12-01T10:02:00Z', ...extra });
  let out = await stageAnswerWall(s.record, input({ closeOnly: true }), s.deps);
  assert.equal(out.kind, 'none');
  out = await stageAnswerWall(s.record, input(), s.deps);
  assert.equal(out.choose, true);
  out = await stageAnswerWall(s.record, input({ chosen: 'g-wall' }), s.deps);
  assert.equal(out.kind, 'added');
  assert.equal(s.record.wallTarget, 'g-wall');
  assert.equal(s.record.messageTarget, undefined, 'a wall is not where messages go');
  assert.deepEqual(s.record.cues[0].values, { f1: 'Ask us', f2: 'Approved two | Ben\nApproved five | Eve' });
  for (const r of rows.filter((x) => x.status !== 'approved')) assert.ok(!s.record.cues[0].values.f2.includes(r.body));
  assert.equal(s.record.resultCues[wallKey('q1')], 'cue-1');
  assert.equal(s.record.resultCues.q1, undefined);
  // Its receipt names its two fields, so a binding on them is refused like a prepared message's.
  assert.deepEqual(s.record.cues[0].stagedFrom.fields, ['f1', 'f2']);
  // ...and the round it was written from, so a later rewrite keeps to that round.
  assert.equal(wallRoundOf(s.record, 'q1'), 'r1');
  assert.equal(wallRoundOf(s.record, 'q2'), null);
  assert.deepEqual(wallDestinationOf(s.record, 'q1'), { graphicId: 'g-wall', name: 'House Answer Wall' });
  // A reject of Ben's answer: the rewrite holds the rest.
  out = await stageAnswerWall(s.record, input({ answers: approved.slice(1), closeOnly: true }), s.deps);
  assert.equal(s.record.cues.length, 1);
  assert.equal(s.record.cues[0].values.f2, 'Approved five | Eve');
  assert.match(out.message, /now holds 1 approved answer/);
});

test('an empty answer draws no card and is not counted', async () => {
  const s = store({ id: 's', graphics: [wall('g-wall')], cues: [], wallTarget: 'g-wall' });
  const out = await stageAnswerWall(s.record, { questionId: 'q1', roundId: 'r1', question: 'Q', answers: [{ body: ' ', author: 'A' }, { body: 'Real', author: 'B' }], label: 'L', at: 'now' }, s.deps);
  assert.equal(s.record.cues[0].values.f2, 'Real | B');
  assert.match(out.message, /with 1 approved answer\./);
});

test('a late rewrite for a rejected answer leaves an answer shown meanwhile alone', async () => {
  const s = store({ id: 's', graphics: [card('g-card')], cues: [], messageTarget: 'g-card' });
  await stageAnswerStrip(s.record, input(air(rows[1])), s.deps); // A (Ben) shown
  await stageAnswerStrip(s.record, input(air(rows[3])), s.deps); // then B (Eve) shown
  const out = await stageAnswerStrip(s.record, input(null, { closeOnly: true, holding: 'a2' }), s.deps); // A's late rewrite
  assert.equal(out.kind, 'none');
  assert.equal(s.record.cues[0].values.f1, 'Approved five');
  assert.equal(stripAnswerId(s.record, 'q1'), 'a5');
});

// A reject or an anonymise made elsewhere reaches the page only as a refreshed answer list (#3448):
// which readings rewrite a lower third that holds the answer, and which leave it.
test('staleStrips: a refreshed reading rewrites a held cue only for a reject, an anonymise or a moved wording', () => {
  const sub = (p = {}) => ({ id: 'a1', roundId: 'r1', status: 'approved', createdAt: '1', anonymize: false, broadcastAuthor: 'Ana', broadcastBody: 'Hello', ...p });
  const air = (r) => ({ author: r.anonymize ? 'Anonymous' : r.broadcastAuthor.trim() || 'Anonymous', body: r.broadcastBody.trim() });
  const held = (values, fields = ['f2', 'f3']) => ({
    cues: [{ id: 'c1', sourceId: 'g1', label: 'Answer: Q', values, stagedFrom: { candidateId: 'a1', fields, at: '1' } }],
    resultCues: { 'q1#strip': 'c1', 'q1#wall': 'c9' },
  });
  const show = held({ f2: 'Hello', f3: 'Ana' });
  const stale = [{ questionId: 'q1', answerId: 'a1' }];
  const ids = (list) => list.map(({ questionId, answerId }) => ({ questionId, answerId }));

  // Unchanged: nothing. Rejected or back to waiting: rewritten, on the first reading too.
  assert.deepEqual(ids(staleStrips(show, [sub()], [sub()], air)), []);
  assert.deepEqual(ids(staleStrips(show, [sub()], [sub({ status: 'rejected' })], air)), stale);
  assert.deepEqual(ids(staleStrips(show, null, [sub({ status: 'rejected' })], air)), stale);
  assert.deepEqual(ids(staleStrips(show, [sub()], [sub({ status: 'new' })], air)), stale);
  // Missing from the reading (a server caps it at a page): left alone.
  assert.deepEqual(ids(staleStrips(show, [sub()], [], air)), []);
  // Anonymised while the cue shows the real name: rewritten, the first reading included.
  assert.deepEqual(ids(staleStrips(show, [sub()], [sub({ anonymize: true })], air)), stale);
  assert.deepEqual(ids(staleStrips(show, null, [sub({ anonymize: true })], air)), stale);
  // A wording moved since the last reading: rewritten; the cue already showing it: not twice.
  assert.deepEqual(ids(staleStrips(show, [sub()], [sub({ broadcastBody: 'Hello there' })], air)), stale);
  assert.deepEqual(ids(staleStrips(held({ f2: 'Hello there', f3: 'Ana' }), [sub()], [sub({ broadcastBody: 'Hello there' })], air)), []);
  // The operator's own edit of the cue's words is not undone by a reading that did not move.
  assert.deepEqual(ids(staleStrips(held({ f2: 'Hello, tidied', f3: 'Ana' }), [sub()], [sub()], air)), []);
  assert.deepEqual(ids(staleStrips(held({ f2: 'Hello, tidied', f3: 'Ana' }), null, [sub()], air)), []);
  // A graphic with no name field compares the body alone.
  assert.deepEqual(ids(staleStrips(held({ f2: 'Hello' }, ['f2']), [sub()], [sub({ broadcastAuthor: 'Ben' })], air)), []);
  assert.deepEqual(ids(staleStrips(held({ f2: 'Hello' }, ['f2']), [sub()], [sub({ status: 'rejected' })], air)), stale);
  // An answer this page is about to follow itself (an edit being typed) is skipped.
  assert.deepEqual(ids(staleStrips(show, [sub()], [sub({ status: 'rejected' })], air, new Set(['a1']))), []);
  // An empty cue (no receipt) and another answer's change leave it.
  assert.deepEqual(ids(staleStrips({ ...show, cues: [{ ...show.cues[0], stagedFrom: undefined }] }, [sub()], [sub({ status: 'rejected' })], air)), []);
  assert.deepEqual(ids(staleStrips(show, [sub(), sub({ id: 'a2' })], [sub(), sub({ id: 'a2', status: 'rejected' })], air)), []);
});

// A caller tries each key once (#3448): a reject, a re-approve, the same answer shown again and a
// second reject is a new attempt, because the key holds the cue's staging.
test('staleStrips: the key changes when the answer is staged on the cue again', () => {
  const sub = (p = {}) => ({ id: 'a1', roundId: 'r1', status: 'approved', createdAt: '1', anonymize: false, broadcastAuthor: 'Ana', broadcastBody: 'Hello', ...p });
  const air = (r) => ({ author: r.anonymize ? 'Anonymous' : r.broadcastAuthor, body: r.broadcastBody });
  const staged = (at) => ({ cues: [{ id: 'c1', values: { f2: 'Hello', f3: 'Ana' }, stagedFrom: { candidateId: 'a1', fields: ['f2', 'f3'], at } }], resultCues: { 'q1#strip': 'c1' } });
  const [first] = staleStrips(staged('t1'), [sub()], [sub({ status: 'rejected' })], air);
  const [again] = staleStrips(staged('t1'), [sub({ status: 'rejected' })], [sub({ status: 'rejected' })], air);
  const [second] = staleStrips(staged('t2'), [sub()], [sub({ status: 'rejected' })], air);
  assert.equal(again.key, first.key); // the same cue and change: tried once
  assert.notEqual(second.key, first.key); // shown again, then rejected again: tried again
  const [named] = staleStrips(staged('t1'), [sub()], [sub({ anonymize: true })], air);
  assert.notEqual(named.key, first.key);
});

// The answer wall's half (#3499): a reject, anonymise or rewording made elsewhere rewrites the wall
// written from that answer's round, judged by what the wall shows; a clear is the revision moving on.
test('staleWalls: a refreshed reading rewrites a wall only for a card it shows that is no longer approved or no longer right', () => {
  const sub = (p = {}) => ({ id: 'a1', roundId: 'r1', status: 'approved', createdAt: '1', anonymize: false, broadcastAuthor: 'Ana', broadcastBody: 'Hello', ...p });
  const air = (r) => ({ author: r.anonymize ? 'Anonymous' : r.broadcastAuthor.trim() || 'Anonymous', body: r.broadcastBody.trim() });
  const wall = (cards, round = 'r1') => ({
    cues: [{ id: 'c9', sourceId: 'g2', label: 'Answers: Q', values: { h: 'Q', w: cards }, stagedFrom: { candidateId: `q1#wall@${round}`, fields: ['h', 'w'], at: '1' } }],
    resultCues: { 'q1#wall': 'c9' },
  });
  const show = wall('Hello | Ana\nOther | Ben');
  const ids = (out) => out.map((w) => w.questionId);

  assert.deepEqual(staleWalls(show, [sub()], [sub()], air), []);
  // Rejected or back to waiting while its card is on the wall: rewritten, the first reading too.
  assert.deepEqual(ids(staleWalls(show, [sub()], [sub({ status: 'rejected' })], air)), ['q1']);
  assert.deepEqual(ids(staleWalls(show, null, [sub({ status: 'rejected' })], air)), ['q1']);
  assert.deepEqual(ids(staleWalls(show, [sub()], [sub({ status: 'new' })], air)), ['q1']);
  // Rejected and reworded at once: its old card is still found.
  assert.deepEqual(ids(staleWalls(show, [sub()], [sub({ status: 'rejected', broadcastBody: 'Changed' })], air)), ['q1']);
  // Missing from the reading (capped at a page): left alone.
  assert.deepEqual(staleWalls(show, [sub()], [], air), []);
  // Anonymised while its card carries the real name: rewritten; already anonymous: not again.
  assert.deepEqual(ids(staleWalls(show, null, [sub({ anonymize: true })], air)), ['q1']);
  assert.deepEqual(staleWalls(wall('Hello | Anonymous'), null, [sub({ anonymize: true })], air), []);
  // Reworded since the last reading: rewritten; the wall already showing it: not twice.
  assert.deepEqual(ids(staleWalls(show, [sub()], [sub({ broadcastBody: 'Hello there' })], air)), ['q1']);
  assert.deepEqual(staleWalls(wall('Hello there | Ana'), [sub()], [sub({ broadcastBody: 'Hello there' })], air), []);
  // A wall that records no cards cannot tell whose a retyped card is: a refresh leaves it.
  assert.deepEqual(staleWalls(wall('Hello, tidied | Ana'), [sub()], [sub({ status: 'rejected' })], air), []);
  assert.deepEqual(staleWalls(wall('Hello, tidied | Ana'), [sub()], [sub({ broadcastBody: 'Hello there' })], air), []);
  // An answer of another round, one being typed here, and a reject never on the wall: left alone.
  assert.deepEqual(staleWalls(wall('Hello | Ana', 'r0'), [sub()], [sub({ status: 'rejected' })], air), []);
  assert.deepEqual(staleWalls(show, [sub()], [sub({ status: 'rejected' })], air, new Set(['a1'])), []);
  assert.deepEqual(staleWalls(show, [sub({ id: 'a3', broadcastBody: 'Never shown' })], [sub({ id: 'a3', broadcastBody: 'Never shown', status: 'rejected' })], air), []);
  // A rejected answer that was not approved at the last reading was never on the wall, whatever its words.
  assert.deepEqual(staleWalls(show, [sub({ status: 'new' })], [sub({ status: 'rejected' })], air), []);
  // The key moves with the change, so a caller trying each key once tries a new change again.
  const k1 = staleWalls(show, null, [sub({ status: 'rejected' })], air)[0].key;
  const k2 = staleWalls(show, null, [sub({ status: 'new' })], air)[0].key;
  assert.notEqual(k1, k2);
});

test('wallRewrite and staleWalls: a reject or an anonymise rebuilds only the cards whose answers changed; a retyped card for an untouched answer keeps its text (#3513)', async () => {
  const sub = (p = {}) => ({ id: 'a1', roundId: 'r1', status: 'approved', createdAt: '1', anonymize: false, broadcastAuthor: 'Ana', broadcastBody: 'Hello', ...p });
  const ben = (p = {}) => sub({ id: 'a2', createdAt: '2', broadcastAuthor: 'Ben', broadcastBody: 'Second', ...p });
  const cy = (p = {}) => sub({ id: 'a3', createdAt: '1.5', broadcastAuthor: '', broadcastBody: 'Third', ...p });
  const air = (r) => ({ author: r.anonymize ? 'Anonymous' : r.broadcastAuthor.trim() || 'Anonymous', body: r.broadcastBody.trim() });
  // The wall written from Ana's and Ben's answers, the cue's receipt recording them, as the write does.
  const s = store({ id: 's', graphics: [wall('g-wall')], cues: [], wallTarget: 'g-wall' });
  const write = (cards) => stageAnswerWall(s.record, { questionId: 'q1', roundId: 'r1', question: 'Q', answers: cards, label: 'Answers: Q', at: '1' }, s.deps);
  await write([sub(), ben()].map((r) => ({ ...air(r), id: r.id })));
  assert.deepEqual(s.record.cues[0].stagedFrom.cards, [{ id: 'a1', card: 'Hello | Ana' }, { id: 'a2', card: 'Second | Ben' }]);
  const retype = (from, to) => (s.record.cues[0].values.f2 = s.record.cues[0].values.f2.replace(from, to));
  retype('Hello | Ana', 'Hello, tidied | Ana');
  const tidied = structuredClone(s.record);
  const lines = (fresh, show = tidied) => wallLines(wallRewrite(show, 'q1', 'r1', fresh, null, air));
  const stale = (fresh, show = tidied) => staleWalls(show, null, fresh, air).map((w) => w.questionId);

  // The issue's example: Ben's reject, here or elsewhere, keeps Ana's tidied card.
  assert.equal(lines([sub(), ben({ status: 'rejected' })]), 'Hello, tidied | Ana');
  assert.deepEqual(stale([sub(), ben({ status: 'rejected' })]), ['q1']);
  // Nothing changed: the tidied card is no reason to rewrite.
  assert.deepEqual(stale([sub(), ben()]), []);
  assert.equal(lines([sub(), ben()]), 'Hello, tidied | Ana\nSecond | Ben');
  // Ana's own answer rejected: removing it wins over the tidied words.
  assert.equal(lines([sub({ status: 'rejected' }), ben()]), 'Second | Ben');
  assert.deepEqual(stale([sub({ status: 'rejected' }), ben()]), ['q1']);
  // Anonymised: Anonymous wins over the tidied words; Ben's anonymise keeps Ana's card.
  assert.equal(lines([sub({ anonymize: true }), ben()]), 'Hello | Anonymous\nSecond | Ben');
  assert.deepEqual(stale([sub({ anonymize: true }), ben()]), ['q1']);
  assert.equal(lines([sub(), ben({ anonymize: true })]), 'Hello, tidied | Ana\nSecond | Anonymous');
  // Reworded (here or elsewhere): rebuilt from the answer.
  assert.equal(lines([sub({ broadcastBody: 'Hi' }), ben()]), 'Hi | Ana\nSecond | Ben');
  assert.deepEqual(stale([sub({ broadcastBody: 'Hi' }), ben()]), ['q1']);
  // An answer approved since, anonymous or not, never takes the tidied card; it joins in its place.
  assert.equal(lines([sub(), cy(), ben({ status: 'rejected' })]), 'Hello, tidied | Ana\nThird | Anonymous');
  assert.deepEqual(stale([sub(), cy()]), []);
  // Ben's card retyped too, then rejected: his words go, whoever else is approved.
  retype('Second | Ben', 'Second, tidied | Ben');
  const both = structuredClone(s.record);
  assert.equal(lines([sub(), cy(), ben({ status: 'rejected' })], both), 'Hello, tidied | Ana\nThird | Anonymous');
  assert.deepEqual(stale([sub(), ben({ status: 'rejected' })], both), ['q1']);
  // The rewrite records the answers' own cards again, so the kept card stays kept next time.
  await stageAnswerWall(s.record, { questionId: 'q1', roundId: 'r1', question: 'Q', answers: wallRewrite(s.record, 'q1', 'r1', [sub(), ben({ status: 'rejected' })], null, air), label: 'Answers: Q', at: '2', closeOnly: true }, s.deps);
  assert.equal(s.record.cues[0].values.f2, 'Hello, tidied | Ana');
  assert.deepEqual(s.record.cues[0].stagedFrom.cards, [{ id: 'a1', card: 'Hello | Ana' }]);
  assert.equal(lines([sub()], s.record), 'Hello, tidied | Ana');
  // Two cards swapped by hand: each is matched by its own card, so Ben's anonymise cannot leave his
  // name under Ana's slot; an emptied line is not a card to keep.
  const swapped = structuredClone(tidied);
  swapped.cues[0].values.f2 = 'Second | Ben\nHello | Ana';
  assert.equal(lines([sub(), ben({ anonymize: true })], swapped), 'Hello | Ana\nSecond | Anonymous');
  assert.deepEqual(stale([sub(), ben({ anonymize: true })], swapped), ['q1']);
  // A retyped card moved past an untouched one: no place is trusted, so Ana's reject takes her words
  // off and Ben keeps his own card (#3522 review).
  const movedTidied = structuredClone(tidied);
  movedTidied.cues[0].values.f2 = 'Second | Ben\nHello, tidied | Ana';
  assert.equal(lines([sub({ status: 'rejected' }), ben()], movedTidied), 'Second | Ben');
  assert.equal(lines([sub(), ben({ status: 'rejected' })], movedTidied), 'Hello | Ana');
  // Two retyped cards swapped: a line is kept only under the name it carries, so a reject never
  // leaves the rejected answer's words under the other's.
  const swappedTidied = structuredClone(tidied);
  swappedTidied.cues[0].values.f2 = 'Second, tidied | Ben\nHello, tidied | Ana';
  assert.equal(lines([sub({ status: 'rejected' }), ben()], swappedTidied), 'Second | Ben');
  assert.equal(lines([sub(), ben({ status: 'rejected' })], swappedTidied), 'Hello | Ana');
  const emptied = structuredClone(tidied);
  emptied.cues[0].values.f2 = '\nSecond | Ben';
  assert.equal(lines([sub(), ben({ status: 'rejected' })], emptied), 'Hello | Ana');
  // Lines added by hand: the receipt no longer lines up, so only exact cards are matched.
  retype('Hello, tidied | Ana', 'Hello, tidied | Ana\nExtra | Zed');
  assert.equal(lines([sub()], s.record), 'Hello | Ana');
});

test('wallRewrite: a card whose answer a capped reading leaves out stays, in its place; a rejected or anonymised answer the reading shows still wins (#3521)', async () => {
  const sub = (p = {}) => ({ id: 'a1', roundId: 'r1', status: 'approved', createdAt: '1', anonymize: false, broadcastAuthor: 'Ana', broadcastBody: 'Hello', ...p });
  const ben = (p = {}) => sub({ id: 'a2', createdAt: '2', broadcastAuthor: 'Ben', broadcastBody: 'Second', ...p });
  const cy = (p = {}) => sub({ id: 'a3', createdAt: '3', broadcastAuthor: 'Cy', broadcastBody: 'Third', ...p });
  const air = (r) => ({ author: r.anonymize ? 'Anonymous' : r.broadcastAuthor.trim() || 'Anonymous', body: r.broadcastBody.trim() });
  const s = store({ id: 's', graphics: [wall('g-wall')], cues: [], wallTarget: 'g-wall' });
  await stageAnswerWall(s.record, { questionId: 'q1', roundId: 'r1', question: 'Q', answers: [sub(), ben(), cy()].map((r) => ({ ...air(r), id: r.id })), label: 'Answers: Q', at: '1' }, s.deps);
  const lines = (fresh, show = s.record, keep) => wallLines(wallRewrite(show, 'q1', 'r1', fresh, null, air, keep));

  // Ana's older answer is not in the reading; Ben's reject keeps her card, first as on the wall.
  assert.equal(lines([ben({ status: 'rejected' }), cy()]), 'Hello | Ana\nThird | Cy');
  // Missing from the reading entirely, Ben's card stays between the two.
  assert.equal(lines([sub(), cy()]), 'Hello | Ana\nSecond | Ben\nThird | Cy');
  // Shown rejected or anonymised, the reading wins.
  assert.equal(lines([sub({ status: 'rejected' }), cy()]), 'Second | Ben\nThird | Cy');
  assert.equal(lines([sub({ anonymize: true }), cy()]), 'Hello | Anonymous\nSecond | Ben\nThird | Cy');
  // The caller can say a missing answer is gone (a Clear, the answer it follows).
  assert.equal(lines([], s.record, () => false), '');
  assert.equal(lines([cy()], s.record, (id) => id !== 'a1'), 'Second | Ben\nThird | Cy');
  // A retyped line is kept as the wall holds it, and the receipt records its card again.
  s.record.cues[0].values.f2 = s.record.cues[0].values.f2.replace('Hello | Ana', 'Hello, tidied | Ana');
  const kept = wallRewrite(s.record, 'q1', 'r1', [ben({ status: 'rejected' }), cy()], null, air);
  assert.equal(wallLines(kept), 'Hello, tidied | Ana\nThird | Cy');
  await stageAnswerWall(s.record, { questionId: 'q1', roundId: 'r1', question: 'Q', answers: kept, label: 'Answers: Q', at: '2', closeOnly: true }, s.deps);
  assert.deepEqual(s.record.cues[0].stagedFrom.cards, [{ id: 'a1', card: 'Hello | Ana' }, { id: 'a3', card: 'Third | Cy' }]);
  assert.equal(lines([cy()]), 'Hello, tidied | Ana\nThird | Cy');
  // A retyped line that now carries another name, or an emptied one, is not kept under this answer.
  const renamed = structuredClone(s.record);
  renamed.cues[0].values.f2 = 'Hello | Cy\nThird | Cy';
  assert.equal(lines([cy()], renamed), 'Hello | Ana\nThird | Cy');
  const emptied = structuredClone(s.record);
  emptied.cues[0].values.f2 = '\nThird | Cy';
  assert.equal(lines([cy()], emptied), 'Hello | Ana\nThird | Cy');
  // Two cards swapped by hand: each missing card is still its own answer's, in its new place.
  const swapped = structuredClone(s.record);
  swapped.cues[0].values.f2 = 'Third | Cy\nHello | Ana';
  assert.equal(lines([cy({ anonymize: true })], swapped), 'Third | Anonymous\nHello | Ana');
  // A wall that records no cards keeps nothing it cannot attribute.
  const bare = structuredClone(s.record);
  delete bare.cues[0].stagedFrom.cards;
  assert.equal(lines([cy()], bare), 'Third | Cy');
  // staleWalls still leaves a missing answer alone.
  assert.deepEqual(staleWalls(s.record, null, [cy()], air), []);
});

test('clearedQuestions: a round whose revision moved on is a clear; nothing on the first reading or for another round', () => {
  const round = (p = {}) => ({ id: 'r1', questionId: 'q1', revision: 1, ...p });
  assert.deepEqual(clearedQuestions(null, [round({ revision: 2 })]), []);
  assert.deepEqual(clearedQuestions([round()], [round()]), []);
  assert.deepEqual(clearedQuestions([round()], [round({ revision: 2 })]), [{ questionId: 'q1', roundId: 'r1', revision: 2 }]);
  // A new count is a new round, not a clear of the old one; an earlier count has no question.
  assert.deepEqual(clearedQuestions([round()], [round({ id: 'r2' }), round({ questionId: null })]), []);
});

test("a question's upvotes are on its receipt, so live data is never connected over them, and are never read as its name (audience-question-types AC-6)", async () => {
  const lower = { id: 'g-up', name: 'Upvoted', template: { fields: [{ field: 'f0', title: 'Question', value: 'Sample' }, { field: 'f1', title: 'Upvotes', value: '48' }] } };
  const s = store({ id: 's', graphics: [lower], cues: [], resultCues: {} });
  const out = await stageAnswerStrip(s.record, input(air(rows[1]), { chosen: 'g-up', qa: { upvotes: '12' } }), s.deps);
  assert.equal(out.ok, true);
  const [cue] = s.record.cues;
  assert.deepEqual(cue.values, { f0: 'Approved two', f1: '12' });
  assert.deepEqual(cue.stagedFrom.fields, ['f0', 'f1']);
  const read = (body) => [{ ...rows[1], body, broadcastBody: body, broadcastAuthor: 'Ben' }];
  const onAir = (r) => ({ author: r.author, body: r.body });
  assert.deepEqual(staleStrips(s.record, read('Approved two'), read('Approved two'), onAir), []);
  assert.equal(staleStrips(s.record, read('Approved two'), read('Reworded'), onAir).length, 1);
  // A rewrite keeps the count it was shown with.
  await stageAnswerStrip(s.record, input({ id: 'a2', air: { author: 'Ben', body: 'Reworded' } }, { closeOnly: true }), s.deps);
  assert.deepEqual(s.record.cues[0].values, { f0: 'Reworded', f1: '12' });
});
