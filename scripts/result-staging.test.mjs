// guards: src/control/voteCountWords.ts
// guards: src/control/resultStaging.ts
// guards: src/model/resultCues.ts
// guards: src/model/teamShowMerge.ts
// guards: src/model/quizCues.ts
//
// RESULTS TO THE RUNDOWN (docs/work-specs/interaction/spec.md AC-9; the Rules S1 to S16 in its
// phase 3 notes), in Node. The planner and the staging function run against a fake store that
// applies the plan the way model/shows.ts `stageShowResult` does (model/shows.ts is not importable
// in Node). Pinned: the first press adds one cue on the remembered graphic and maps it; a second
// press, a reload (a new page over the stored record) and another tab update that cue; a deleted
// cue or a graphic without the fields gets a new cue with a note; nothing is picked without a
// choice; Change then a pick moves the result to a new cue; Stop finalises only an existing cue
// and never adds one; staging writes only the result fields; a refused write says so; a team merge
// keeps both questions' links; the graphic's Language choice writes its <html lang> and nothing
// else (#3489); a rating fills its Average, its board takes only ratings and is remembered apart
// from the vote's (audience-question-types AC-2, D6); a quiz's answer reaches its cue only once its
// closed count is revealed, read from the record written, and is scrubbed off every cue of a quiz
// not revealed (AC-3, AC-4); and the staging module imports nothing that
// can send to an output.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { mapResultCue, planResultCue, voteCueIds, voteCueKey, writeOtherVoteCues } = await import('../src/model/resultCues.ts');
const { fitsVote, isRatingRound, pollFieldMap, rememberedResultTarget, resultDestinationOf, resultCueSaysOpen, roundsToFinalise, resultDestinations, stageResults, tallyValues, RESULT_BOARDS } = await import('../src/control/resultStaging.ts');
const { mergeTeamShow } = await import('../src/model/teamShowMerge.ts');
const { GRAPHIC_LANGUAGES, graphicLanguage, languageChoice, setGraphicLanguage, voteCountLine } = await import('../src/control/voteCountWords.ts');

const f = (field, title) => ({ field, title, ftype: 'textfield' });
const graphic = (id, name, fields) => ({ id, name, type: 'x', savedAt: '', template: { name, fields } });
const board = (id, name = 'House Vote') => graphic(id, name, [f('f0', 'Question'), f('f1', 'Options'), f('f2', 'Vote count'), f('f3', 'Sponsor')]);
const strap = graphic('g-strap', 'Hairline', [f('f0', 'Name'), f('f1', 'Title')]);

const round = { question: 'Who wins?', options: ['Home', 'Away'] };
const tally = (a, b) => ({ counts: [a, b], total: a + b });

/** A fake production store applying a plan as model/shows.ts `stageShowResult` does: rebased on
 *  the stored record at write time, refused when `refuse` is set. */
function store(initial) {
  const s = { record: structuredClone(initial), refuse: null, writes: 0 };
  let n = 0;
  s.stage = (showId, questionId, opts) => {
    const show = structuredClone(s.record);
    const takes = (fields) => opts.valuesFor(fields, undefined, show) !== null;
    const plan = planResultCue(show, questionId, takes, opts.chosen, opts.target);
    if (plan.kind === 'choose' || (opts.closeOnly && plan.kind !== 'update')) return { shows: [s.record], error: null, outcome: () => ({ plan, cueId: null }) };
    if (s.refuse) return { shows: [s.record], error: s.refuse, outcome: () => ({ plan: null, cueId: null }) };
    const g = show.graphics.find((x) => x.id === plan.graphicId);
    const values = opts.valuesFor(g.template.fields, g.template.html, show);
    let cue = plan.kind === 'update' ? show.cues.find((c) => c.id === plan.cueId) : undefined;
    if (!cue && opts.adopt) cue = show.cues.find((c) => c.id === opts.adopt);
    if (opts.adopt && cue?.id !== opts.adopt) show.cues = show.cues.filter((c) => c.id !== opts.adopt);
    if (cue) cue.values = { ...cue.values, ...values };
    else {
      cue = { id: `cue-${++n}`, sourceId: g.id, label: opts.label, values };
      show.cues.push(cue);
    }
    mapResultCue(show, questionId, cue.id, opts.target);
    writeOtherVoteCues(show, questionId, cue.id, (fields, html) => opts.valuesFor(fields, html, show), opts.target);
    if (opts.chosen && show.graphics.some((x) => x.id === opts.chosen && takes(x.template.fields))) show[opts.target ?? 'resultTarget'] = opts.chosen;
    s.record = show;
    s.writes++;
    const id = cue.id;
    return { shows: [show], error: null, outcome: () => ({ plan, cueId: id }) };
  };
  s.deps = { stage: s.stage, commit: async () => null, setShows: () => {}, reread: () => [s.record] };
  return s;
}

const press = (s, input = {}) =>
  stageResults(s.record, { questionId: 'q1', round, tally: tally(2, 1), closed: false, liveFigures: false, label: 'Vote: Who wins?', ...input }, s.deps);

test('the field contract: Question and Options by title, the last match wins, a strap is not a board', () => {
  assert.equal(pollFieldMap(strap.template.fields), null);
  const map = pollFieldMap([f('f0', 'Question'), f('f1', 'Options'), f('f9', 'Question'), f('f2', 'Vote count'), f('f3', 'Vote status'), f('f4', 'Live figures')]);
  assert.deepEqual(map, { question: 'f9', options: 'f1', count: 'f2', status: 'f3', live: 'f4', average: null, correct: null, right: null });
  const v = tallyValues(round, tally(3, 1), map, true, true);
  assert.deepEqual(v, { f9: 'Who wins?', f1: 'Home | 3\nAway | 1', f2: '4 votes · voting closed', f3: 'closed', f4: 'live' });
  assert.deepEqual(RESULT_BOARDS.map((b) => b.id), ['pl01', 'pl02', 'pl03', 'pl04', 'pl05', 'pl06', 'pl07', 'pl08', 'pl09', 'pl10', 'pl11', 'pl12', 'pl13', 'pl14', 'pl15', 'pl16', 'pl17', 'pl18']);
});

test('the count line is worded in the graphic\u2019s language, its number grouped that way (#3419)', () => {
  const map = pollFieldMap([f('f0', 'Question'), f('f1', 'Options'), f('f2', 'Vote count')]);
  const line = (a, b, closed, lang, notYet = false) => tallyValues(round, tally(a, b), map, closed, false, notYet, lang).f2;
  // No language and English keep today's text exactly, ungrouped.
  for (const lang of ['', 'en']) {
    assert.equal(line(1000, 96, true, lang), '1096 votes · voting closed');
    assert.equal(line(1, 0, false, lang), '1 vote · voting open');
    assert.equal(line(0, 0, false, lang, true), '0 votes');
  }
  // Finnish: one and many, open and closed, grouped as Finnish writes it (a no-break space).
  const fi = new Intl.NumberFormat('fi').format(1096);
  assert.notEqual(fi, '1096');
  assert.equal(line(1000, 96, true, 'fi'), `${fi} ääntä · äänestys suljettu`);
  assert.equal(line(1000, 96, false, 'fi'), `${fi} ääntä · äänestys auki`);
  assert.equal(line(1, 0, true, 'fi'), '1 ääni · äänestys suljettu');
  assert.equal(line(1, 0, false, 'fi'), '1 ääni · äänestys auki');
  assert.equal(line(2, 1, false, 'fi', true), '3 ääntä');
  // The Options lines stay plain figures, which the boards read with parseFloat.
  assert.equal(tallyValues(round, tally(1000, 96), map, true, false, false, 'fi').f1, 'Home | 1000\nAway | 96');
  assert.equal(voteCountLine(1096, 'de', 'closed'), '1.096 Stimmen · Abstimmung geschlossen');
  // A language not in the table keeps today's English.
  assert.equal(voteCountLine(1096, 'ja', 'open'), '1096 votes · voting open');
  // The declaration is the document's own <html lang>, region and quotes aside.
  assert.equal(graphicLanguage('<!DOCTYPE html>\n<html lang="en">'), 'en');
  assert.equal(graphicLanguage("<html class='x' lang='fi-FI'>"), 'fi-fi');
  assert.equal(graphicLanguage('<html data-lang="fi" xml:lang="de" lang="en">'), 'en');
  assert.equal(graphicLanguage('<!-- <html lang="fi"> -->\n<html lang="en">'), 'en');
  assert.equal(graphicLanguage('<!-- a -->\n<!-- <html lang="fi"> -->\n<html lang="de">'), 'de');
  assert.equal(graphicLanguage('<!-- <html lang="fi">'), '');
  // A region keeps its own grouping and plurals; the words come from the language.
  assert.equal(voteCountLine(0, 'pt-pt', null), `0 votos`);
  assert.equal(voteCountLine(1096, 'fi-fi', 'closed'), line(1000, 96, true, 'fi'));
  assert.equal(voteCountLine(1096, 'en-gb', 'open'), '1096 votes · voting open');
  assert.equal(graphicLanguage('<html LANG=sv>'), 'sv');
  assert.equal(graphicLanguage('<div lang="fi"></div>'), '');
  assert.equal(graphicLanguage(undefined), '');
});

test('a press on a Finnish graphic stages Finnish; its cue reads open, then closed, without a status field (#3419)', async () => {
  const fiBoard = { ...board('g-fi'), template: { ...board('g-fi').template, html: '<!DOCTYPE html>\n<html lang="fi">\n<body></body></html>' } };
  const s = store({ id: 's', graphics: [fiBoard], cues: [], resultTarget: 'g-fi' });
  assert.equal((await press(s, { tally: tally(1, 0) })).ok, true);
  const cue = s.record.cues[0];
  assert.equal(cue.values.f2, '1 ääni · äänestys auki');
  assert.equal(resultCueSaysOpen(s.record, 'q1'), true);
  await press(s, { tally: tally(1000, 96), closed: true });
  assert.equal(s.record.cues[0].values.f2, `${new Intl.NumberFormat('fi').format(1096)} ääntä · äänestys suljettu`);
  assert.equal(resultCueSaysOpen(s.record, 'q1'), false);
});

test('nothing is picked without a choice; the choice is remembered (S5)', async () => {
  const s = store({ id: 's', graphics: [strap, board('g-a')], cues: [] });
  assert.equal(rememberedResultTarget(s.record), null);
  assert.deepEqual(resultDestinations(s.record).map((d) => d.graphicId), ['g-a']);
  const first = await press(s);
  assert.equal(first.ok, false);
  assert.equal(first.choose, true);
  assert.equal(s.writes, 0);
  const picked = await press(s, { chosen: 'g-a' });
  assert.equal(picked.ok, true);
  assert.equal(picked.kind, 'added');
  assert.equal(s.record.resultTarget, 'g-a');
  assert.equal(rememberedResultTarget(s.record).name, 'House Vote');
});

test('one cue per question: a second press, a reload and another tab update the same cue (S1, S2, S4)', async () => {
  const s = store({ id: 's', graphics: [board('g-a')], cues: [{ id: 'other', sourceId: 'g-a', label: 'Kept', values: { f0: 'x' } }], resultTarget: 'g-a' });
  const first = await press(s);
  assert.equal(first.kind, 'added');
  const cueId = first.cueId;
  assert.deepEqual(s.record.resultCues, { q1: cueId });
  // A second press, from a page holding the record as it was BEFORE the first write (a stale tab):
  // the write is decided on the stored record, so it updates, and the note says so (S15).
  const stalePage = { id: 's', graphics: [board('g-a')] };
  const second = await stageResults(stalePage, { questionId: 'q1', round, tally: tally(5, 1), closed: false, liveFigures: false, label: 'Vote: Who wins?' }, s.deps);
  assert.equal(second.kind, 'updated');
  assert.equal(second.cueId, cueId);
  assert.match(second.message, /Updated the result cue on “House Vote” with 6 votes/);
  assert.equal(s.record.cues.length, 2);
  assert.equal(s.record.cues.find((c) => c.id === cueId).values.f1, 'Home | 5\nAway | 1');
  // The unrelated cue on the same graphic is untouched.
  assert.deepEqual(s.record.cues.find((c) => c.id === 'other').values, { f0: 'x' });
});

test('staging writes only the result fields; the cue keeps its other values (S9)', async () => {
  const s = store({ id: 's', graphics: [board('g-a')], cues: [{ id: 'c1', sourceId: 'g-a', label: 'Mine', values: { f3: 'Brought to you by X' } }], resultTarget: 'g-a', resultCues: { q1: 'c1' } });
  await press(s);
  assert.deepEqual(s.record.cues[0].values, { f3: 'Brought to you by X', f0: 'Who wins?', f1: 'Home | 2\nAway | 1', f2: '3 votes · voting open' });
  assert.equal(s.record.cues[0].label, 'Mine');
});

test('a deleted cue or a graphic without the fields gets a new cue with a note (S3)', async () => {
  const s = store({ id: 's', graphics: [board('g-a'), strap], cues: [], resultTarget: 'g-a', resultCues: { q1: 'gone' } });
  const deleted = await press(s);
  assert.equal(deleted.kind, 'added');
  assert.match(deleted.message, /earlier result cue was deleted/);
  assert.equal(s.record.cues.length, 1);

  const t = store({ id: 's', graphics: [board('g-a'), strap], cues: [{ id: 'c-strap', sourceId: 'g-strap', label: 'x', values: {} }], resultTarget: 'g-a', resultCues: { q1: 'c-strap' } });
  const noFields = await press(t);
  assert.equal(noFields.kind, 'added');
  assert.match(noFields.message, /no longer has the result fields/);
  assert.notEqual(noFields.cueId, 'c-strap');
  assert.deepEqual(t.record.cues.find((c) => c.id === 'c-strap').values, {});
});

test('Change then a pick moves the result to a new cue; the old one stays and follows too (S16, #4093)', async () => {
  const s = store({ id: 's', graphics: [board('g-a'), board('g-b', 'Sport Vote')], cues: [], resultTarget: 'g-a' });
  const first = await press(s);
  const moved = await press(s, { chosen: 'g-b' });
  assert.equal(moved.kind, 'added');
  assert.match(moved.message, /stays in the rundown and follows the vote too/);
  assert.equal(s.record.cues.length, 2);
  assert.equal(s.record.resultCues.q1, moved.cueId);
  assert.ok(s.record.cues.some((c) => c.id === first.cueId));
  // Picking the graphic the cue is already on is not a move.
  const same = await press(s, { chosen: 'g-b' });
  assert.equal(same.kind, 'updated');
  // Both are the question's, the picked one first; back to the first graphic adds no third cue.
  assert.deepEqual(voteCueIds(s.record, 'q1'), [moved.cueId, first.cueId]);
  const back = await press(s, { chosen: 'g-a' });
  assert.equal(back.kind, 'updated');
  assert.equal(back.cueId, first.cueId);
  assert.equal(s.record.cues.length, 2);
  assert.deepEqual(s.record.resultCues, { q1: first.cueId });
});

test('a vote on two graphics has its final counts written on both, whichever is still there (#4093)', async () => {
  const s = store({ id: 's', graphics: [board('g-a'), board('g-b', 'Sport Vote')], cues: [], resultTarget: 'g-a' });
  const lower = await press(s);
  const full = await press(s, { chosen: 'g-b' });
  const value = (id, field) => s.record.cues.find((c) => c.id === id).values[field];
  assert.equal(resultCueSaysOpen(s.record, 'q1'), true);
  await press(s, { tally: tally(4, 1), closed: true, closeOnly: true });
  for (const id of [lower.cueId, full.cueId]) assert.equal(value(id, 'f2'), '5 votes · voting closed');
  assert.equal(resultCueSaysOpen(s.record, 'q1'), false);
  // Either one left saying open asks for the closing write.
  s.record.cues.find((c) => c.id === lower.cueId).values = { f2: '1 vote · voting open' };
  assert.equal(resultCueSaysOpen(s.record, 'q1'), true);
  // The one the next press goes to is deleted: Stop still finalises the other, and adds none.
  s.record.cues = s.record.cues.filter((c) => c.id !== full.cueId);
  const closed = await press(s, { tally: tally(6, 1), closed: true, closeOnly: true });
  assert.equal(closed.kind, 'updated');
  assert.equal(value(lower.cueId, 'f2'), '7 votes · voting closed');
  assert.equal(s.record.cues.length, 1);
});

test('a word cloud, an answer or a board of questions keeps one cue: Change leaves the old one unlinked', () => {
  const show = { graphics: [], cues: [{ id: 'a' }, { id: 'b' }], resultCues: { w1: 'a' } };
  for (const target of ['wordTarget', 'messageTarget', 'wallTarget', 'questionTarget', 'questionBoardTarget']) {
    const record = structuredClone(show);
    mapResultCue(record, 'w1', 'b', target);
    assert.deepEqual([record.resultCues, record.voteCues], [{ w1: 'b' }, undefined]);
  }
});

test('a press keeps the Question an operator shortened on another graphic, and rewords one they did not (#4093)', async () => {
  const s = store({ id: 's', graphics: [board('g-a'), board('g-b', 'Sport Vote')], cues: [], resultTarget: 'g-a' });
  const lower = (await press(s)).cueId;
  const cue = (id) => s.record.cues.find((c) => c.id === id);
  cue(lower).values.f0 = 'Winner?';
  const full = (await press(s, { chosen: 'g-b' })).cueId;
  await press(s, { tally: tally(4, 1), closed: true, closeOnly: true });
  assert.deepEqual([cue(lower).values.f0, cue(lower).values.f1], ['Winner?', 'Home | 4\nAway | 1']);
  assert.equal(cue(full).values.f0, 'Who wins?');
  // Untouched on both, a reworded question reaches both.
  cue(lower).values.f0 = 'Who wins?';
  await press(s, { round: { ...round, question: 'Who takes it?' } });
  assert.deepEqual([cue(lower).values.f0, cue(full).values.f0], ['Who takes it?', 'Who takes it?']);
  // Corrected first, then Change: the cue it leaves is corrected in the same press.
  await press(s, { chosen: 'g-a', round: { ...round, question: 'Who wins it?' } });
  assert.deepEqual([cue(lower).values.f0, cue(full).values.f0], ['Who wins it?', 'Who wins it?']);
});

test('a shortened Question is kept under each title a vote board may give it', async () => {
  for (const title of ['Poll question', 'Prompt']) {
    const own = board('g-a');
    own.template.fields.find((x) => x.title === 'Question').title = title;
    const s = store({ id: 's', graphics: [own, board('g-b', 'Sport Vote')], cues: [], resultTarget: 'g-a' });
    const lower = (await press(s)).cueId;
    const cue = s.record.cues.find((c) => c.id === lower);
    cue.values.f0 = 'Winner?';
    await press(s, { chosen: 'g-b' });
    await press(s, { tally: tally(4, 1), closed: true, closeOnly: true });
    const after = s.record.cues.find((c) => c.id === lower).values;
    assert.deepEqual([after.f0, after.f1], ['Winner?', 'Home | 4\nAway | 1'], title);
  }
});

test('another cue that no longer takes the result is left alone, and never asks for a closing write again (#4093)', async () => {
  const s = store({ id: 's', graphics: [board('g-a'), board('g-b', 'Sport Vote')], cues: [], resultTarget: 'g-a' });
  const first = (await press(s)).cueId;
  const second = (await press(s, { chosen: 'g-b' })).cueId;
  // Typed data keeps its bytes: the write would be refused whole if it touched them.
  const cue = s.record.cues.find((c) => c.id === first);
  cue.typed = { v: 9 };
  const before = structuredClone(cue);
  await press(s, { closed: true, closeOnly: true });
  assert.deepEqual(s.record.cues.find((c) => c.id === first), before);
  assert.equal(resultCueSaysOpen(s.record, 'q1'), false);
  // Without typed data, on a graphic that became a quiz's board, the same.
  delete s.record.cues.find((c) => c.id === first).typed;
  assert.equal(resultCueSaysOpen(s.record, 'q1'), true);
  s.record.graphics.find((g) => g.id === 'g-a').template.fields.push(f('f8', 'Correct answer'));
  assert.equal(resultCueSaysOpen(s.record, 'q1'), false);
  // The current one gone, an ordinary press goes to the cue that is left.
  s.record.graphics.find((g) => g.id === 'g-a').template.fields.pop();
  s.record.cues = s.record.cues.filter((c) => c.id !== second);
  assert.equal(resultDestinationOf(s.record, 'q1').graphicId, 'g-a');
  assert.equal((await press(s)).cueId, first);
});

test('two operators pressing Change at once lose none of the vote\u2019s cues in the merge (#4093)', () => {
  const cues = ['a', 'b', 'c'].map((id) => ({ id, sourceId: `g-${id}`, label: id, values: {} }));
  const base = { id: 's', name: 'S', graphics: [], cues, resultCues: { q1: 'b' }, voteCues: { [voteCueKey('q1', 'a')]: '', [voteCueKey('q1', 'b')]: '' } };
  const [ours, theirs] = ['a', 'c'].map((id) => {
    const record = structuredClone(base);
    mapResultCue(record, 'q1', id);
    return record;
  });
  for (const [mine, other] of [[ours, theirs], [theirs, ours]]) assert.deepEqual(voteCueIds(mergeTeamShow(base, mine, other, 'z').doc, 'q1').sort(), ['a', 'b', 'c']);
});

test('a catalog board picked under S5 adopts its seeded cue as the result cue', async () => {
  const s = store({ id: 's', graphics: [board('g-new')], cues: [{ id: 'seeded', sourceId: 'g-new', label: 'House Vote', values: { f0: 'sample' } }] });
  const made = await press(s, { chosen: 'g-new', adopt: 'seeded' });
  assert.equal(made.cueId, 'seeded');
  assert.equal(s.record.cues.length, 1);
  assert.equal(s.record.cues[0].values.f0, 'Who wins?');
});

test('Stop finalises an existing result cue and never adds one (S7)', async () => {
  const s = store({ id: 's', graphics: [board('g-a')], cues: [], resultTarget: 'g-a' });
  const none = await press(s, { closed: true, closeOnly: true });
  assert.equal(none.kind, 'none');
  assert.equal(s.record.cues.length, 0);
  await press(s);
  const closed = await press(s, { closed: true, closeOnly: true });
  assert.equal(closed.kind, 'updated');
  assert.equal(s.record.cues[0].values.f2, '3 votes · voting closed');
  // A deleted result cue is not brought back by Stop.
  s.record.cues = [];
  const gone = await press(s, { closed: true, closeOnly: true });
  assert.equal(gone.kind, 'none');
  assert.equal(s.record.cues.length, 0);
});

test('a refused write says so and records nothing (S6)', async () => {
  const s = store({ id: 's', graphics: [board('g-a')], cues: [], resultTarget: 'g-a' });
  s.refuse = 'Storage is full.';
  const refused = await press(s);
  assert.equal(refused.ok, false);
  assert.match(refused.message, /Storage is full/);
  assert.doesNotMatch(refused.message, /✓/);
  assert.equal(s.record.cues.length, 0);
  assert.equal(s.record.resultCues, undefined);
  // A write accepted but not landed is said as such too.
  s.refuse = null;
  s.deps.commit = async () => 'The disk refused the write.';
  const unlanded = await press(s);
  assert.equal(unlanded.ok, false);
  assert.match(unlanded.message, /No result cue was added/);
});

test('a team merge keeps both questions links, and theirs on a true clash (S12)', () => {
  const base = { id: 's', name: 'S', graphics: [], cues: [], updatedAt: 'a' };
  const ours = { ...base, resultCues: { q1: 'c1' } };
  const theirs = { ...base, resultCues: { q2: 'c2' } };
  assert.deepEqual(mergeTeamShow(base, ours, theirs, 'z').doc.resultCues, { q1: 'c1', q2: 'c2' });
  const clash = mergeTeamShow(base, { ...base, resultCues: { q1: 'mine' } }, { ...base, resultCues: { q1: 'theirs' } }, 'z');
  assert.deepEqual(clash.doc.resultCues, { q1: 'theirs' });
});

test('staging cannot reach an output: it imports nothing that sends (S8)', async () => {
  for (const file of ['src/control/resultStaging.ts', 'src/model/resultCues.ts']) {
    const src = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
    const imports = [...src.matchAll(/^import[^;]*from '([^']+)'/gm)].map((m) => m[1]);
    for (const spec of imports) assert.doesNotMatch(spec, /graphicVerbs|hostedControl|playoutSession|serverVerbs|bridge|output/i, `${file} imports ${spec}`);
  }
});

test('the note reports what the stored write did, not this tab’s guess (S4, S15)', async () => {
  // This tab's copy has no link yet, so its run plans an add; the stored record (another tab
  // staged meanwhile) makes the rebased run update that cue. The note follows the stored run.
  let last = { plan: { kind: 'add', graphicId: 'g-a', replaced: null }, cueId: 'phantom' };
  const record = { id: 's', graphics: [board('g-a')], cues: [{ id: 'theirs', sourceId: 'g-a', label: 'Vote', values: {} }], resultTarget: 'g-a', resultCues: { q1: 'theirs' } };
  let shown = null;
  const deps = {
    stage: () => ({ shows: [record], error: null, outcome: () => last }),
    commit: async () => {
      last = { plan: { kind: 'update', cueId: 'theirs', graphicId: 'g-a' }, cueId: 'theirs' };
      return null;
    },
    setShows: (shows) => (shown = shows),
    reread: () => [record],
  };
  const out = await stageResults(record, { questionId: 'q1', round, tally: tally(1, 1), closed: false, liveFigures: false, label: 'Vote' }, deps);
  assert.equal(out.kind, 'updated');
  assert.equal(out.cueId, 'theirs');
  assert.match(out.message, /Updated the result cue/);
  // The page shows the stored productions, not its own phantom cue.
  assert.deepEqual(shown, [record]);
});

test('a pick is remembered even when it lands on the cue already there; an unused seeded cue goes (S5, S16)', async () => {
  const s = store({ id: 's', graphics: [board('g-a'), board('g-b', 'Sport Vote')], cues: [], resultTarget: 'g-a' });
  await press(s);
  delete s.record.resultTarget;
  const same = await press(s, { chosen: 'g-a' });
  assert.equal(same.kind, 'updated');
  assert.equal(s.record.resultTarget, 'g-a');
  // A board added for this pick whose seeded cue the write does not use: the seed goes.
  s.record.cues.push({ id: 'seed', sourceId: 'g-a', label: 'House Vote', values: {} });
  const again = await press(s, { chosen: 'g-a', adopt: 'seed' });
  assert.equal(again.kind, 'updated');
  assert.equal(s.record.cues.some((c) => c.id === 'seed'), false);
  assert.equal(s.record.cues.length, 1);
});

/** Deps whose first (tab) pass says one thing and whose stored pass, after commit, another. */
function twoPass(tabPlan, storedPlan, storedCue) {
  let last = { plan: tabPlan, cueId: null };
  const record = { id: 's', graphics: [board('g-a')], cues: [] };
  return {
    record,
    deps: {
      stage: () => ({ shows: [record], error: null, outcome: () => last }),
      commit: async () => {
        last = { plan: storedPlan, cueId: storedCue };
        return null;
      },
      setShows: () => {},
      reread: () => [record],
    },
  };
}

test('Stop from a tab that has not heard of the link still finalises the stored cue (S13)', async () => {
  const { record, deps } = twoPass({ kind: 'choose', replaced: null }, { kind: 'update', cueId: 'theirs', graphicId: 'g-a' }, 'theirs');
  const out = await stageResults(record, { questionId: 'q1', round, tally: tally(3, 1), closed: true, liveFigures: false, label: 'Vote', closeOnly: true }, deps);
  assert.equal(out.kind, 'updated');
  assert.equal(out.cueId, 'theirs');
  assert.match(out.message, /now carries the final 4 votes/);
});

test('a stored pass with nowhere to write is reported as such, never as the tab’s success (S15)', async () => {
  const { record, deps } = twoPass({ kind: 'update', cueId: 'c1', graphicId: 'g-a' }, { kind: 'choose', replaced: 'no-fields' }, null);
  const out = await stageResults(record, { questionId: 'q1', round, tally: tally(1, 1), closed: false, liveFigures: false, label: 'Vote' }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.choose, true);
  assert.match(out.message, /no longer has the result fields/);
  assert.doesNotMatch(out.message, /✓/);
  // Stop's version of the same: nothing to finalise, said as nothing.
  const t = twoPass({ kind: 'update', cueId: 'c1', graphicId: 'g-a' }, { kind: 'choose', replaced: 'deleted' }, null);
  const stop = await stageResults(t.record, { questionId: 'q1', round, tally: tally(1, 1), closed: true, liveFigures: false, label: 'Vote', closeOnly: true }, t.deps);
  assert.equal(stop.kind, 'none');
});

test('the button names where this question\u2019s press would write: its cue first, then the remembered graphic', () => {
  const show = { id: 's', graphics: [board('g-a'), board('g-b', 'Sport Vote'), strap], cues: [{ id: 'c1', sourceId: 'g-a', label: 'Vote', values: {} }], resultTarget: 'g-b', resultCues: { q1: 'c1' } };
  assert.equal(resultDestinationOf(show, 'q1').name, 'House Vote');
  assert.equal(resultDestinationOf(show, 'q2').name, 'Sport Vote');
  assert.equal(resultDestinationOf({ ...show, resultTarget: undefined }, 'q2'), null);
  // A cue whose graphic lost its fields: the next press adds on the remembered graphic, so that is named.
  assert.equal(resultDestinationOf({ ...show, cues: [{ id: 'c1', sourceId: 'g-strap', label: 'x', values: {} }] }, 'q1').name, 'Sport Vote');
});

test('the closing sweep finds every closed poll round whose cue still says open, whatever closed it (S26)', () => {
  const r = (id, questionId, closedAt = null, kind = 'poll') => ({ id, questionId, closedAt, kind });
  const show = {
    id: 's',
    graphics: [board('g-a'), graphic('g-st', 'Imported', [f('f0', 'Question'), f('f1', 'Options'), f('f2', 'Vote status')])],
    cues: [
      { id: 'c1', sourceId: 'g-a', label: 'V', values: { f2: '3 votes · voting open' } },
      { id: 'c2', sourceId: 'g-a', label: 'V', values: { f2: '3 votes · voting closed' } },
      { id: 'c3', sourceId: 'g-st', label: 'V', values: { f2: 'open' } },
    ],
    resultCues: { q1: 'c1', q2: 'c2', q3: 'c3', q5: 'gone' },
  };
  assert.equal(resultCueSaysOpen(show, 'q1'), true);
  assert.equal(resultCueSaysOpen(show, 'q2'), false);
  assert.equal(resultCueSaysOpen(show, 'q3'), true);
  assert.equal(resultCueSaysOpen(show, 'q4'), false);
  assert.equal(resultCueSaysOpen(show, 'q5'), false);
  // The page saw Q1 live; another operator opened Q2 then this tab opened Q3 (r3 just opened):
  // the sweep takes what the provider says now, not what the page saw.
  const after = [r('r1', 'q1', 'then'), r('r2', 'q2', 'now'), r('r3', 'q3', null), r('r4', 'q4', 'now', 'open')];
  const before = [r('r1', 'q1', 'then'), r('r2', 'q2', 'now'), r('r4', 'q4', null, 'open')];
  assert.deepEqual(roundsToFinalise(show, before, after, 'r3').map((x) => x.id), ['r1']);
  // Q3's cue says open but its round is the one just opened, or still open: left alone.
  assert.deepEqual(roundsToFinalise(show, null, [r('r3', 'q3', 'x')], 'r3'), []);
  assert.deepEqual(roundsToFinalise(show, null, [r('r3', 'q3', null)], null), []);
  // A REOPENED question: its cue still says "closed" from an earlier Stop, but this call closed the
  // round again (Stop names it; Go live changed its closed time), so its new counts are written.
  assert.deepEqual(roundsToFinalise(show, null, [r('r2', 'q2', 'again')], null, 'r2').map((x) => x.id), ['r2']);
  assert.deepEqual(roundsToFinalise(show, [r('r2', 'q2', null)], [r('r2', 'q2', 'again'), r('r5', 'q5', null)], 'r5').map((x) => x.id), ['r2']);
  assert.deepEqual(roundsToFinalise(show, [r('r2', 'q2', 'first')], [r('r2', 'q2', 'second')], 'r5').map((x) => x.id), ['r2']);
  // Closed long ago, untouched by this call, cue already closed: left alone.
  assert.deepEqual(roundsToFinalise(show, [r('r2', 'q2', 'now')], [r('r2', 'q2', 'now')], 'r5'), []);
});

test('a staging write that read "open" closes the cue itself when the round closed before it landed (S29)', async () => {
  // A Stop elsewhere found no cue yet (close-only, nothing to do); this press wrote "open" after.
  const s = store({ id: 's', graphics: [board('g-a')], cues: [], resultTarget: 'g-a' });
  s.deps.recheck = async () => ({ closed: true, tally: tally(4, 2) });
  const out = await press(s);
  assert.equal(out.ok, true);
  assert.match(out.message, /Voting closed meanwhile/);
  assert.equal(s.record.cues.length, 1);
  assert.equal(s.record.cues[0].values.f2, '6 votes · voting closed');
  assert.equal(s.record.cues[0].values.f1, 'Home | 4\nAway | 2');
  // Still open on the re-read: the open values stand.
  const t = store({ id: 's', graphics: [board('g-a')], cues: [], resultTarget: 'g-a' });
  t.deps.recheck = async () => ({ closed: false, tally: tally(9, 9) });
  await press(t);
  assert.equal(t.record.cues[0].values.f2, '3 votes · voting open');
  // The re-read fails: nothing more is written, and the open write is reported as it landed.
  const u = store({ id: 's', graphics: [board('g-a')], cues: [], resultTarget: 'g-a' });
  u.deps.recheck = async () => null;
  const quiet = await press(u);
  assert.equal(quiet.kind, 'added');
});

test('#3422: the operator press hands the stored-link reader to the write; the closing write never does', async () => {
  const s = store({ id: 's', graphics: [board('g-a')], cues: [], resultTarget: 'g-a' });
  const seen = [];
  const stage = s.deps.stage;
  s.deps.stage = (showId, questionId, opts) => {
    seen.push({ closeOnly: opts.closeOnly === true, joinLink: typeof opts.joinLink });
    return stage(showId, questionId, opts);
  };
  s.deps.recheck = async () => ({ closed: true, tally: tally(4, 2) });
  const linkFor = (slug) => `https://noacg.studio/j/${slug}`;
  await press(s, { joinLink: linkFor });
  assert.deepEqual(seen, [
    { closeOnly: false, joinLink: 'function' },
    { closeOnly: true, joinLink: 'undefined' },
  ]);
});

test("a graphic's Language choice writes its <html lang> and nothing else (#3489)", () => {
  // The choices: English first, then every language the count line has words for.
  assert.equal(GRAPHIC_LANGUAGES[0].code, 'en');
  for (const { code } of GRAPHIC_LANGUAGES.slice(1)) assert.notEqual(voteCountLine(2, code, 'open'), '2 votes · voting open', code);
  assert.ok(GRAPHIC_LANGUAGES.some((l) => l.code === 'fi' && l.name === 'Suomi'));

  const doc = '<!DOCTYPE html>\n<!-- <html lang="de"> -->\n<html lang="en">\n<head><meta lang="en"></head><body lang="en"><p>lang="en"</p></body>\n</html>';
  const fi = setGraphicLanguage(doc, 'fi');
  assert.equal(fi, doc.replace('<html lang="en">', '<html lang="fi">'));
  assert.equal(graphicLanguage(fi), 'fi');
  assert.equal(voteCountLine(1096, graphicLanguage(fi), 'open'), `${new Intl.NumberFormat('fi').format(1096)} ääntä · äänestys auki`);
  // Back to English is the document it started as.
  assert.equal(setGraphicLanguage(fi, 'en'), doc);
  // Other quotings and spacing: only the value changes; a root with no lang gains one.
  assert.equal(setGraphicLanguage("<html class='x' lang='en-GB' dir=ltr>", 'sv'), '<html class=\'x\' lang="sv" dir=ltr>');
  assert.equal(setGraphicLanguage('<html LANG=en>', 'de'), '<html lang="de">');
  assert.equal(setGraphicLanguage('<html data-lang="x" xml:lang="y" class="a">', 'fi'), '<html lang="fi" data-lang="x" xml:lang="y" class="a">');
  // No root tag: nothing to write, and the choice is not offered.
  assert.equal(setGraphicLanguage('<div lang="en"></div>', 'fi'), '<div lang="en"></div>');
  assert.equal(languageChoice('<div></div>'), null);
  // What the choice shows: none or English is English, a region is its language, an unlisted one
  // is shown as written.
  assert.equal(languageChoice('<html>'), 'en');
  assert.equal(languageChoice('<html lang="en-US">'), 'en');
  assert.equal(languageChoice('<html lang="fi-FI">'), 'fi');
  assert.equal(languageChoice('<html lang="nn">'), 'nb');
  assert.equal(languageChoice('<html lang="ja">'), 'ja');
});

// A RATING (docs/work-specs/audience-question-types/spec.md, AC-2, D2, D5, D6): a vote over numbered
// options, its average in the field titled Average, its board taking only ratings and remembered
// apart from the vote's.
const ratingRound = { question: 'How was the show?', options: ['1 · Poor', '2', '3', '4', '5 · Great'] };
const rated = (counts) => ({ counts, total: counts.reduce((a, b) => a + b, 0) });
const ratingBoard = (id, name = 'Rating Lower') => graphic(id, name, [f('f0', 'Question'), f('f1', 'Options'), f('f2', 'Vote count'), f('f3', 'Vote badge'), f('f5', 'Average'), f('f6', 'Average label')]);

test('a rating fills its Average to one decimal, empty before any vote; a vote has none (AC-2, D2)', () => {
  const map = pollFieldMap(ratingBoard('g').template.fields);
  assert.equal(map.average, 'f5');
  const v = tallyValues(ratingRound, rated([1, 0, 2, 4, 3]), map, false, false);
  assert.equal(v.f1, '1 · Poor | 1\n2 | 0\n3 | 2\n4 | 4\n5 · Great | 3');
  assert.equal(v.f5, '3.8'); // (1 + 6 + 16 + 15) / 10
  assert.equal(v.f6, undefined, 'the word for the average is the graphic\u2019s own');
  // Before Go live the scale is at 0 and the average says nothing.
  const before = tallyValues(ratingRound, rated([0, 0, 0, 0, 0]), map, false, false, true);
  assert.equal(before.f1, '1 · Poor | 0\n2 | 0\n3 | 0\n4 | 0\n5 · Great | 0');
  assert.equal(before.f2, '0 votes');
  assert.equal(before.f5, '');
  assert.equal(isRatingRound(ratingRound), true);
  assert.equal(isRatingRound(round), false);
});

test('a rating board takes only a rating; any vote board takes a rating too (D6)', async () => {
  const ratingMap = pollFieldMap(ratingBoard('g').template.fields);
  const voteMap = pollFieldMap(board('g').template.fields);
  assert.equal(fitsVote(ratingMap, 'rating'), true);
  assert.equal(fitsVote(ratingMap, 'choice'), false);
  assert.equal(fitsVote(voteMap, 'rating'), true);
  assert.equal(fitsVote(voteMap, 'choice'), true);
  const show = { id: 's', graphics: [board('g-vote'), ratingBoard('g-rate')], cues: [] };
  assert.deepEqual(resultDestinations(show).map((d) => d.graphicId), ['g-vote']);
  assert.deepEqual(resultDestinations(show, 'rating').map((d) => d.graphicId), ['g-vote', 'g-rate']);
  // A Multiple choice question picked onto the rating board is refused: the operator chooses again.
  const s = store(show);
  const refused = await press(s, { chosen: 'g-rate' });
  assert.equal(refused.ok, false);
  assert.equal(refused.choose, true);
  assert.equal(s.writes, 0);
});

test('a rating and a vote each remember their own board, never the other one\u2019s (D6)', async () => {
  const s = store({ id: 's', graphics: [board('g-vote'), ratingBoard('g-rate')], cues: [] });
  const vote = await press(s, { chosen: 'g-vote' });
  assert.equal(vote.ok, true);
  assert.equal(s.record.resultTarget, 'g-vote');
  // The rating's first press asks: the vote's board is not the rating's remembered one.
  const asks = await press(s, { questionId: 'q2', round: ratingRound, tally: rated([0, 1, 0, 0, 2]) });
  assert.equal(asks.ok, false);
  assert.equal(asks.choose, true);
  const rating = await press(s, { questionId: 'q2', round: ratingRound, tally: rated([0, 1, 0, 0, 2]), chosen: 'g-rate' });
  assert.equal(rating.ok, true);
  assert.equal(s.record.ratingTarget, 'g-rate');
  assert.equal(s.record.resultTarget, 'g-vote');
  assert.equal(s.record.cues.find((c) => c.id === rating.cueId).values.f5, '4.0'); // (2 + 10) / 3, one decimal kept
  // Each remembered target names its own board; the button never names the other's.
  assert.equal(rememberedResultTarget(s.record).graphicId, 'g-vote');
  assert.equal(rememberedResultTarget(s.record, 'rating').graphicId, 'g-rate');
  assert.equal(resultDestinationOf(s.record, 'q3', 'rating').graphicId, 'g-rate');
  assert.equal(resultDestinationOf(s.record, 'q3').graphicId, 'g-vote');
  // A third question of each kind lands on its own remembered board without asking.
  const next = await press(s, { questionId: 'q3', round: ratingRound, tally: rated([1, 0, 0, 0, 0]) });
  assert.equal(next.ok, true);
  assert.equal(s.record.cues.find((c) => c.id === next.cueId).sourceId, 'g-rate');
});

// ── Quiz (audience-question-types AC-3, AC-4) ───────────────────────────────────────────────────

const { fitsResult, quizBoardMap, rightLine, voteKindOf } = await import('../src/control/resultStaging.ts');
const { scrubUnrevealedQuiz } = await import('../src/model/quizCues.ts');

const quizBoard = (id, name = 'Quiz Lower') => graphic(id, name, [f('f0', 'Question'), f('f1', 'Options'), f('f2', 'Vote count'), f('f3', 'Vote badge'), f('f5', 'Correct answer'), f('f6', 'Correct')]);
/** A catalog quiz answer board (templates/quiz): four rows, optionally an Answers shown choice. */
const answerBoard = (id, rows = 4, shown = false) =>
  graphic(id, 'Arena Quiz', [
    f('f0', 'Question'),
    ...Array.from({ length: rows }, (_, i) => f(`f${i + 1}`, `Answer ${'ABCD'[i]}`)),
    f(`f${rows + 1}`, 'Correct answer'),
    f(`f${rows + 2}`, 'Selected answer'),
    f(`f${rows + 3}`, 'Audience results'),
    ...(shown ? [f(`f${rows + 4}`, 'Answers shown')] : []),
  ]);
const quizRound = { id: 'r1', question: 'Largest planet?', options: ['Mars', 'Jupiter', 'Saturn', 'Venus'] };
const quizTally = { counts: [1, 6, 2, 1], total: 10 };
const quizQ = (extra = {}) => ({ id: 'q1', type: 'quiz', text: 'Largest planet?', options: quizRound.options, correct: 1, ...extra });
const quizShow = (graphics, question = quizQ()) => ({ id: 's', graphics, cues: [], questions: [question] });
const quizPress = (s, input = {}) =>
  stageResults(s.record, { questionId: 'q1', round: quizRound, tally: quizTally, closed: true, liveFigures: false, label: 'Vote: Largest planet?', ...input }, s.deps);

test('a shortened Question is kept on an answer board that also has a Prompt', async () => {
  const own = answerBoard('g-a');
  own.template.fields.push(f('f9', 'Prompt'));
  const s = store(quizShow([own, quizBoard('g-b')]));
  const first = (await quizPress(s, { chosen: 'g-a' })).cueId;
  s.record.cues.find((c) => c.id === first).values.f0 = 'Largest?';
  await quizPress(s, { chosen: 'g-b' });
  assert.equal(s.record.cues.find((c) => c.id === first).values.f0, 'Largest?');
});

test('a quiz result carries no answer until its closed count is revealed, read from the record written (AC-3)', async () => {
  const s = store(quizShow([quizBoard('g-quiz')]));
  // Before the reveal: the counts, and empty answer fields.
  const before = await quizPress(s, { chosen: 'g-quiz' });
  assert.equal(before.ok, true);
  const cue = () => s.record.cues.find((c) => c.id === before.cueId).values;
  assert.equal(cue().f1, 'Mars | 1\nJupiter | 6\nSaturn | 2\nVenus | 1');
  assert.equal(cue().f5, '');
  assert.equal(cue().f6, '');
  assert.equal(s.record.quizTarget, 'g-quiz');
  // The caller's copy saying revealed decides nothing: the record written does.
  const stale = { ...s.record, questions: [quizQ({ revealed: 'r1' })] };
  await stageResults(stale, { questionId: 'q1', round: quizRound, tally: quizTally, closed: true, liveFigures: false, label: 'x' }, s.deps);
  assert.equal(cue().f5, '');
  // Revealed on the record: the letter and the share right. Its note says the answer is in.
  s.record.questions = [quizQ({ revealed: 'r1' })];
  const after = await quizPress(s);
  assert.match(after.message, /and the answer/);
  assert.equal(cue().f5, 'B');
  assert.equal(cue().f6, '60% right');
  // A reveal of another count, or of this count while it is open, writes no answer.
  s.record.questions = [quizQ({ revealed: 'r0' })];
  await quizPress(s);
  assert.equal(cue().f5, '');
  s.record.questions = [quizQ({ revealed: 'r1' })];
  await quizPress(s, { closed: false });
  assert.equal(cue().f5, '');
  assert.equal(cue().f6, '');
  // Before Go live there is no count to reveal at all.
  await quizPress(s, { round: { question: quizRound.question, options: quizRound.options }, tally: { counts: [0, 0, 0, 0], total: 0 }, closed: false, notYet: true });
  assert.equal(cue().f5, '');
  assert.equal(rightLine({ counts: [0, 0], total: 0 }, 1), '');
});

test('a quiz board takes only a quiz, a catalog answer board only one whose options fit its rows (AC-4, D6)', async () => {
  assert.equal(fitsResult(quizBoard('g').template.fields, 'quiz'), true);
  assert.equal(fitsResult(quizBoard('g').template.fields, 'choice'), false);
  assert.equal(fitsResult(quizBoard('g').template.fields, 'rating'), false);
  assert.equal(fitsResult(board('g').template.fields, 'quiz'), true, 'a plain vote board shows a quiz’s counts');
  const four = answerBoard('g').template.fields;
  assert.equal(quizBoardMap(board('g').template.fields), null);
  assert.equal(fitsResult(four, 'quiz', 4), true);
  assert.equal(fitsResult(four, 'quiz', 3), false);
  assert.equal(fitsResult(four, 'choice', 4), false);
  assert.equal(fitsResult(answerBoard('g', 4, true).template.fields, 'quiz', 3), true);
  assert.equal(fitsResult(answerBoard('g', 4, true).template.fields, 'quiz', 5), false);
  // A Multiple choice question is never staged on a quiz board.
  const s = store({ id: 's', graphics: [quizBoard('g-quiz')], cues: [], questions: [{ id: 'q1', type: 'choice', text: 'Who wins?', options: ['Home', 'Away'] }] });
  const refused = await press(s, { chosen: 'g-quiz' });
  assert.equal(refused.choose, true);
  assert.equal(voteKindOf(s.record, 'q1', round), 'choice');
  assert.equal(voteKindOf(quizShow([]), 'q1', quizRound), 'quiz');
});

test('a board press carries the figures and, on a quiz board, the answer once revealed (AC-4)', async () => {
  const { resultFigureFields } = await import('../src/control/resultStaging.ts');
  assert.deepEqual(resultFigureFields(board('g').template.fields), ['f1', 'f2']);
  assert.deepEqual(resultFigureFields(quizBoard('g').template.fields), ['f1', 'f2', 'f5', 'f6']);
  // A catalog answer board: the answer key and the audience shares ride Continue and its events.
  assert.deepEqual(resultFigureFields(answerBoard('g').template.fields), ['f5', 'f7']);
  assert.deepEqual(resultFigureFields(strap.template.fields), []);
});

test('a catalog quiz board takes the question, its rows, the audience shares and the letter only after the reveal (AC-4)', async () => {
  const s = store(quizShow([answerBoard('g-qz', 4, true)], quizQ({ options: ['Mars', 'Jupiter', 'Saturn'] })));
  const three = { ...quizRound, options: ['Mars', 'Jupiter', 'Saturn'] };
  const first = await quizPress(s, { chosen: 'g-qz', round: three, tally: { counts: [1, 6, 3], total: 10 } });
  assert.equal(first.ok, true);
  const values = s.record.cues.find((c) => c.id === first.cueId).values;
  assert.deepEqual(values, { f0: 'Largest planet?', f1: 'Mars', f2: 'Jupiter', f3: 'Saturn', f4: '', f8: '3', f5: '', f7: '10 | 60 | 30' });
  s.record.questions = [quizQ({ options: ['Mars', 'Jupiter', 'Saturn'], revealed: 'r1' })];
  await quizPress(s, { round: three, tally: { counts: [1, 6, 3], total: 10 } });
  assert.equal(s.record.cues.find((c) => c.id === first.cueId).values.f5, 'B');
});

test('every write empties the answer from the cues of a quiz not revealed, its own and an unmapped copy (AC-3)', () => {
  const show = {
    graphics: [quizBoard('g-quiz'), answerBoard('g-qz'), board('g-vote')],
    questions: [quizQ(), { id: 'q2', type: 'quiz', text: 'Revealed one', options: ['A', 'B'], correct: 0, revealed: 'r9' }],
    resultCues: { q1: 'c1', q2: 'c2' },
    cues: [
      { id: 'c1', sourceId: 'g-quiz', values: { f0: 'Largest planet?', f5: 'B', f6: '60% right' } },
      { id: 'c2', sourceId: 'g-quiz', values: { f0: 'Revealed one', f5: 'A', f6: '50% right' } },
      // A copy of the first cue that no question maps, and a seeded catalog board holding its sample letter.
      { id: 'c3', sourceId: 'g-qz', values: { f0: 'Largest planet?', f5: 'B' } },
      { id: 'c4', sourceId: 'g-qz', values: { f0: 'Something else', f5: 'B' } },
      { id: 'c5', sourceId: 'g-vote', values: { f0: 'Largest planet?' } },
    ],
  };
  assert.equal(scrubUnrevealedQuiz(show), true);
  assert.deepEqual(show.cues.find((c) => c.id === 'c1').values, { f0: 'Largest planet?', f5: '', f6: '' });
  assert.equal(show.cues.find((c) => c.id === 'c2').values.f5, 'A', 'a revealed quiz keeps its answer');
  assert.equal(show.cues.find((c) => c.id === 'c3').values.f5, '');
  assert.equal(show.cues.find((c) => c.id === 'c4').values.f5, 'B', 'a cue of no quiz is left alone');
  assert.equal(scrubUnrevealedQuiz(show), false);
});
