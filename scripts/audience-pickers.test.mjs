// guards: src/control/audiencePickers.ts
// guards: src/model/joinCues.ts
// guards: src/control/messageStaging.ts
// guards: src/model/seedCue.ts
// guards: src/control/resultStaging.ts
//
// THE AUDIENCE PICKERS (docs/work-specs/svg-template-library/spec.md D6, "Pickers and targets";
// phase TL1, AC-4, AC-9, AC-10), in Node. Pinned: the order (production, saved, built-in); a saved
// design offered only where staging would take it, and once (its production copy stands for it);
// every accessible name distinct; a saved design copied in under a free name and reused by
// identity; the seeded cue a pick fills; the Join card choice (none: the picker with both built-ins;
// one, several, remembered, deleted, replaced, synced) with one Join cue per card holding the
// current link; the cues a renamed link left behind, counted and moved (#2320); and the message
// rule that leaves quiz boards out while a remembered choice keeps working.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';
import './lib/tsResolve.mjs';

const { pickerItems, fitsPicker, savedCopyPlan, seededCue, linkedCopy, copySeededCue, catalogLeftover, joinPress } = await import('../src/control/audiencePickers.ts');
const { planResultCue } = await import('../src/model/resultCues.ts');
const { pollFieldMap, drawsScores } = await import('../src/control/resultStaging.ts');
const { planJoinCue, joinCardOf, joinLinkField, joinCuesWithName, relinkJoinCues, joinQuestionField, QA_NAME_TITLES } = await import('../src/model/joinCues.ts');
const { messageDestinations, destinationRefusal, rememberedDestination, takesMessages, NAME_TITLES } = await import('../src/control/messageStaging.ts');

const f = (field, title) => ({ field, title, ftype: 'textfield' });
const graphic = (id, name, fields, extra = {}) => ({ id, name, type: 'x', savedAt: '', template: { name, fields }, ...extra });
const saved = (id, name, fields, extra = {}) => ({ id, name, template: { name, fields }, ...extra });

const JOIN = [f('f0', 'Instructions'), f('f1', 'Join link')];
const VOTE = [f('f0', 'Question'), f('f1', 'Options'), f('f2', 'Vote count'), f('f3', 'Vote status'), f('f4', 'Live figures')];
const MESSAGE = [f('f0', 'Message'), f('f1', 'Name')];
const QUIZ = [f('f0', 'Question'), f('f1', 'Answer A'), f('f2', 'Correct answer'), f('f3', 'Selected answer')];
const WORDS = [f('f0', 'Question'), f('f1', 'Words')];

test('each picker lists the production first, then saved designs, then built-ins', () => {
  const show = { graphics: [graphic('p1', 'Results band', VOTE), graphic('p2', 'Lower third', [f('f0', 'Name')])] };
  const library = [saved('s1', 'Vote results', VOTE), saved('s2', 'Message', MESSAGE), saved('s3', 'Join card', JOIN)];
  const results = pickerItems(show, library, 'results');
  assert.deepEqual(results.slice(0, 3).map((i) => [i.group, i.id]), [['production', 'p1'], ['saved', 's1'], ['built-in', 'pl01']]);
  assert.deepEqual(new Set(results.map((i) => i.group)), new Set(['production', 'saved', 'built-in']));
  assert.deepEqual(pickerItems(show, library, 'message').filter((i) => i.group !== 'built-in').map((i) => i.id), ['s2']);
  assert.deepEqual(pickerItems(show, library, 'join').map((i) => [i.group, i.id]), [['saved', 's3'], ['built-in', 'jc01'], ['built-in', 'jc02']]);
  assert.deepEqual(pickerItems(show, [saved('w', 'Cloud', WORDS)], 'words').map((i) => i.group), ['saved', 'built-in']);
});

test('a saved design is offered where staging takes it, never a deleted one, a quiz or one already in the production', () => {
  assert.equal(fitsPicker('message', QUIZ), false, 'a quiz board has a Question but is not a message destination');
  assert.equal(fitsPicker('message', [f('f0', 'Question')]), true, 'a Question-only card still is');
  assert.equal(fitsPicker('message', VOTE), false);
  assert.equal(fitsPicker('results', MESSAGE), false);
  assert.equal(fitsPicker('join', VOTE), false);
  const show = { graphics: [graphic('p1', 'My results', VOTE, { graphicId: 's1' })] };
  const library = [saved('s1', 'Vote results', VOTE), saved('s2', 'Gone', VOTE, { deleted: true }), saved('s3', 'Quiz', QUIZ)];
  const items = pickerItems(show, library, 'results');
  assert.deepEqual(items.filter((i) => i.group !== 'built-in').map((i) => [i.group, i.id]), [['production', 'p1']], 'its copy stands for it, once');
  assert.equal(pickerItems(show, library, 'message').some((i) => i.group === 'saved'), false);
});

// A RATING (audience-question-types D6): a board with an Average is offered only for a rating,
// first among the built-ins; every vote board is offered for both.
test('results: a rating board is offered for a rating only, and a rating is offered every vote board too', () => {
  const RATING = [...VOTE, f('f5', 'Average')];
  const show = { graphics: [graphic('p1', 'Results band', VOTE), graphic('p2', 'Rating band', RATING)] };
  const library = [saved('s1', 'Saved rating', RATING), saved('s2', 'Saved vote', VOTE)];
  assert.equal(fitsPicker('results', RATING), false);
  assert.equal(fitsPicker('results', RATING, { kind: 'rating' }), true);
  assert.equal(fitsPicker('results', VOTE, { kind: 'rating' }), true);
  const vote = pickerItems(show, library, 'results');
  assert.deepEqual(vote.filter((i) => i.group !== 'built-in').map((i) => i.id), ['p1', 's2']);
  assert.equal(vote.some((i) => i.id === 'pl15' || i.id === 'pl16'), false);
  const rating = pickerItems(show, library, 'results', { kind: 'rating' });
  assert.deepEqual(rating.filter((i) => i.group !== 'built-in').map((i) => i.id), ['p1', 'p2', 's1', 's2']);
  assert.deepEqual(rating.filter((i) => i.group === 'built-in').slice(0, 3).map((i) => i.id), ['pl15', 'pl16', 'pl01']);
});

// A QUIZ (audience-question-types AC-4, D6): its own boards first, then the catalog quiz boards
// with rows for its options, then every vote board; neither quiz kind is offered for another vote.
test('results: a quiz is offered its own boards and the catalog quiz boards that fit its options; a vote never is', () => {
  const QUIZ = [...VOTE, f('f5', 'Correct answer'), f('f6', 'Correct')];
  const show = { graphics: [graphic('p1', 'Results band', VOTE), graphic('p2', 'Quiz band', QUIZ)] };
  assert.equal(fitsPicker('results', QUIZ), false);
  assert.equal(fitsPicker('results', QUIZ, { kind: 'rating' }), false);
  assert.equal(fitsPicker('results', QUIZ, { kind: 'quiz' }), true);
  const vote = pickerItems(show, [], 'results');
  assert.equal(vote.some((i) => /^(pl17|pl18|qz)/.test(i.id) || i.id === 'p2'), false);
  const built = (n) => pickerItems(show, [], 'results', { kind: 'quiz', options: n }).filter((i) => i.group === 'built-in').map((i) => i.id);
  assert.deepEqual(built(4).slice(0, 9), ['pl17', 'pl18', 'qz01', 'qz02', 'qz03', 'qz04', 'qz13', 'qz14', 'qz15']);
  assert.deepEqual(built(3).slice(0, 9), ['pl17', 'pl18', 'qz09', 'qz10', 'qz11', 'qz12', 'qz13', 'qz14', 'qz15']);
  assert.deepEqual(built(6).slice(0, 3), ['pl17', 'pl18', 'pl01']);
  assert.deepEqual(pickerItems(show, [], 'results', { kind: 'quiz', options: 4 }).filter((i) => i.group === 'production').map((i) => i.id), ['p1', 'p2']);
});

// #3426: a card with a Question layer and Option layers takes the vote's fields but draws no
// counts. Imported artwork carries each bound layer's vote role, so the picker can tell.
test('a results design that draws no counts is offered, marked, and named so; one with bars, figures or percentages is not marked', () => {
  const stamp = (roles) => `<svg><text id="f0" data-noacg-role="question">Q</text>${roles.map((r) => `<g data-noacg-role="${r}">x</g>`).join('')}</svg>`;
  const card = stamp(['option/1', 'option/2']);
  assert.equal(drawsScores(card), false, 'options only');
  assert.equal(drawsScores(stamp(['option/1', 'bar/1'])), true, 'a bar');
  assert.equal(drawsScores(stamp(['option/1', 'percent/1 winner/1'])), true, 'a percentage sharing its layer');
  assert.equal(drawsScores(stamp(['option/1', 'count/1'])), true, 'a figure');
  assert.equal(drawsScores(stamp(['option/1', 'total'])), false, 'a total line alone is no score');
  assert.equal(drawsScores('<div id="f1"></div>'), null, 'hand-made HTML is trusted by its titles');
  assert.equal(drawsScores(undefined), null);

  const show = { graphics: [graphic('p1', 'Vote board', VOTE, { template: { name: 'Vote board', fields: VOTE, html: stamp(['option/1', 'bar/1']) } }), graphic('p2', 'Question card', VOTE, { template: { name: 'Question card', fields: VOTE, html: card } })] };
  const items = pickerItems(show, [saved('s1', 'Saved card', VOTE, { template: { name: 'Saved card', fields: VOTE, html: card } })], 'results');
  const mine = items.filter((i) => i.group !== 'built-in');
  assert.deepEqual(mine.map((i) => [i.id, i.noScores ?? false]), [['p1', false], ['p2', true], ['s1', true]], 'warned, not excluded');
  assert.equal(mine[1].label, 'Results on Question card, in this production, shows no scores');
  assert.ok(items.filter((i) => i.group === 'built-in').every((i) => !i.noScores), 'every built-in board draws its counts');
  // Only Results asks: the same card is an ordinary Join card.
  const joinShow = { graphics: [graphic('p2', 'Question card', [...VOTE, f('f5', 'Join link')], { template: { name: 'Question card', fields: [...VOTE, f('f5', 'Join link')], html: card } })] };
  assert.ok(pickerItems(joinShow, [], 'join').every((i) => !i.noScores));
});

test('every button in a picker has its own accessible name, naming the design and where it comes from', () => {
  const show = { graphics: [graphic('p1', 'House Vote', VOTE)] };
  const library = [saved('s1', 'House Vote', VOTE), saved('s2', 'House Vote', VOTE)];
  const items = pickerItems(show, library, 'results');
  const labels = items.map((i) => i.label);
  assert.equal(new Set(labels).size, labels.length, labels.join(' / '));
  assert.equal(items[0].label, 'Results on House Vote, in this production');
  assert.equal(items[1].label, 'Results on House Vote, saved design');
  assert.equal(items[2].label, 'Results on House Vote, saved design 2');
  assert.ok(items.some((i) => i.label === 'Results on House Vote, built-in'));
});

test('a saved design is copied under a free name and reused by identity, never by name', () => {
  const show = { graphics: [graphic('p1', 'Vote results', VOTE), graphic('p2', 'Vote results 2', MESSAGE)] };
  assert.deepEqual(savedCopyPlan(show, { id: 's1', name: 'Vote results' }), { name: 'Vote results 3' });
  assert.deepEqual(savedCopyPlan(show, { id: 's1', name: 'Fresh' }), { name: 'Fresh' });
  const linked = { graphics: [...show.graphics, graphic('p3', 'Renamed in the pool', VOTE, { graphicId: 's1' })] };
  assert.deepEqual(savedCopyPlan(linked, { id: 's1', name: 'Vote results' }), { reuse: 'p3' });
  // An OBS scene's copy shares the link but is not the production's copy.
  assert.equal(linkedCopy({ graphics: [graphic('c', 'x', VOTE, { graphicId: 's1', sceneCopyOf: 'p' })] }, 's1'), null);
});

test('a pick fills the one seeded cue of a design just brought in, and nothing an operator touched', () => {
  const seed = { f0: '', f1: 'Yes | 0' };
  const cue = (id, values, sourceId = 'g') => ({ id, sourceId, label: 'x', values });
  assert.equal(seededCue({ cues: [cue('c1', { ...seed })] }, 'g', seed), 'c1');
  assert.equal(seededCue({ cues: [cue('c1', { f0: 'typed', f1: 'Yes | 0' })] }, 'g', seed), null, 'edited');
  assert.equal(seededCue({ cues: [cue('c1', seed), cue('c2', seed)] }, 'g', seed), null, 'two cues: none is the seed');
  assert.equal(seededCue({ cues: [cue('c1', seed)], resultCues: { q1: 'c1' } }, 'g', seed), null, 'a result cue');
  assert.equal(seededCue({ cues: [cue('c1', seed, 'other')] }, 'g', seed), null);
});

test('Join: none offers the picker, one is used, several ask once and the pick is remembered', () => {
  const card = (id, name = id) => graphic(id, name, JOIN);
  assert.equal(joinLinkField(JOIN), 'f1');
  assert.deepEqual(planJoinCue({ graphics: [graphic('v', 'Vote', VOTE)], cues: [] }), { kind: 'none' });
  const one = { graphics: [card('j1')], cues: [{ id: 'c1', sourceId: 'j1', values: {} }] };
  assert.deepEqual(planJoinCue(one), { kind: 'update', cueId: 'c1', graphicId: 'j1' }, 'one Join cue per card: updated, never a second');
  assert.deepEqual(planJoinCue({ graphics: [card('j1')], cues: [] }), { kind: 'add', graphicId: 'j1' });
  const several = { graphics: [card('j1'), card('j2')], cues: [{ id: 'c2', sourceId: 'j2', values: {} }] };
  assert.deepEqual(planJoinCue(several), { kind: 'choose' });
  assert.deepEqual(planJoinCue(several, 'j2'), { kind: 'update', cueId: 'c2', graphicId: 'j2' });
  // Reload or another operator's synced record: the remembered card decides, no question.
  assert.deepEqual(planJoinCue({ ...several, joinTarget: 'j2' }), { kind: 'update', cueId: 'c2', graphicId: 'j2' });
  // A just-copied design's seeded cue is the one filled.
  assert.deepEqual(planJoinCue({ graphics: [card('j1')], cues: [{ id: 'a', sourceId: 'j1' }, { id: 'b', sourceId: 'j1' }] }, 'j1', 'b'), { kind: 'update', cueId: 'b', graphicId: 'j1' });
});

test('Join: with no Join card the press opens the picker, both built-ins in it; with one card it stages there', () => {
  const none = { graphics: [graphic('v', 'Vote', VOTE)] };
  const items = pickerItems(none, [], 'join');
  assert.deepEqual(items.map((i) => [i.group, i.id, i.name]), [['built-in', 'jc01', 'House Join Card'], ['built-in', 'jc02', 'Join QR Code']]);
  assert.equal(joinPress(joinCardOf(none), items), 'choose', 'two designs to add: the operator picks, nothing is added unasked');
  assert.equal(joinPress(joinCardOf(none), pickerItems(none, [saved('s3', 'Join card', JOIN)], 'join')), 'choose');
  // One design to add is added straight away: one press, one card, one cue.
  assert.deepEqual(joinPress(null, items.slice(0, 1)), { board: 'jc01' });
  assert.deepEqual(joinPress(null, pickerItems(none, [saved('s3', 'Join card', JOIN)], 'join').slice(0, 1)), { saved: 's3' });
  // A card already in the production is the target, and several still ask once.
  const one = { graphics: [graphic('j1', 'Join QR Code', JOIN)] };
  assert.equal(joinPress(joinCardOf(one), pickerItems(one, [], 'join')), null);
  const several = { graphics: [graphic('j1', 'a', JOIN), graphic('j2', 'b', JOIN)] };
  assert.equal(joinPress(joinCardOf(several), pickerItems(several, [], 'join')), 'choose');
  assert.equal(joinPress(joinCardOf({ ...several, joinTarget: 'j2' }), pickerItems(several, [], 'join')), null);
});

test('Join: the Join cue is the one this press made or one with no link yet; other cues keep their values', () => {
  const card = graphic('j1', 'Card', JOIN);
  const cue = (id, label, link) => ({ id, sourceId: 'j1', label, values: { f1: link } });
  // An operator's own cue holding another link is never overwritten: the press adds the Join cue.
  assert.deepEqual(planJoinCue({ graphics: [card], cues: [cue('mine', 'Sponsor link', 'https://example.org')] }), { kind: 'add', graphicId: 'j1' });
  // The cue labelled Join card is found again, whatever its link (a renamed production link).
  assert.deepEqual(planJoinCue({ graphics: [card], cues: [cue('mine', 'Sponsor link', 'x'), cue('join', 'Join card', 'old')] }), { kind: 'update', cueId: 'join', graphicId: 'j1' });
  // A seeded cue with no link yet is filled.
  assert.deepEqual(planJoinCue({ graphics: [card], cues: [cue('seed', 'Card', '')] }), { kind: 'update', cueId: 'seed', graphicId: 'j1' });
});

test('Join: after a rename, the cues still leading to the old name are counted and moved, nothing else (#2320)', () => {
  const OLD = 'https://noacg.studio/j/old-name';
  const NEW = 'https://noacg.studio/j/new-name';
  const cue = (id, sourceId, values, extra = {}) => ({ id, sourceId, label: id, values, ...extra });
  const show = () => ({
    graphics: [graphic('j1', 'Card', JOIN), graphic('j2', 'QR', [f('a', 'Join link')]), graphic('m', 'Strap', MESSAGE)],
    cues: [
      cue('staged', 'j1', { f0: 'Scan me', f1: OLD }),
      cue('other-origin', 'j2', { a: ' http://localhost:5173/j/old-name ' }),
      cue('readable-form', 'j1', { f1: 'https://preview.example/join/old-name/' }),
      cue('current', 'j1', { f1: NEW }),
      cue('longer-name', 'j1', { f1: 'https://noacg.studio/j/old-namex' }),
      cue('sponsor', 'j1', { f1: 'https://example.org/old-name' }),
      cue('sponsor-query', 'j1', { f1: 'https://shop.example/sale?p=old-name' }),
      cue('no-scheme', 'j1', { f1: 'noacg.studio/j/old-name' }),
      cue('query-form', 'j1', { f1: 'https://noacg.studio/join?p=older-name' }),
      cue('empty', 'j1', { f1: '' }),
      cue('not-a-card', 'm', { f0: OLD }),
      cue('wrong-field', 'j1', { f0: OLD }),
      cue('live-candidate', 'j1', { f1: OLD }, { selection: { v: 1 } }),
      cue('typed', 'j1', { f1: OLD }, { typed: { v: 1 } }),
    ],
  });
  const moving = ['staged', 'other-origin', 'readable-form', 'no-scheme'];
  assert.deepEqual(joinCuesWithName(show(), ['old-name']), moving);
  assert.deepEqual(joinCuesWithName(show(), []), [], 'no old name, nothing counted');
  assert.deepEqual(joinCuesWithName(show(), ['']), []);
  assert.deepEqual(joinCuesWithName(show(), ['Old-Name']), [], 'names compare exactly, as the database does');
  // Renamed twice before the press: every name given up counts.
  assert.deepEqual(joinCuesWithName(show(), ['older-name', 'old-name']), [...moving, 'query-form']);

  const s = show();
  const before = structuredClone(s);
  assert.equal(relinkJoinCues(s, ['old-name'], NEW), 4);
  for (const c of s.cues) {
    const was = before.cues.find((b) => b.id === c.id);
    const field = c.sourceId === 'j2' ? 'a' : 'f1';
    if (moving.includes(c.id)) assert.deepEqual(c.values, { ...was.values, [field]: NEW }, `${c.id}: only its Join link changes`);
    else assert.deepEqual(c, was, `${c.id} keeps every byte`);
    assert.equal(c.label, was.label);
  }
  assert.deepEqual(joinCuesWithName(s, ['old-name']), [], 'the offer has nothing left to count');
  assert.equal(relinkJoinCues(s, ['old-name'], NEW), 0, 'a second press changes nothing');
  // Renamed back: the cues on the current link are the old ones now, and move as such.
  assert.deepEqual(joinCuesWithName(s, ['new-name']), ['staged', 'other-origin', 'readable-form', 'current', 'no-scheme']);
});

test('Join: an explicit pick that is no longer a Join card asks again rather than writing to another card', () => {
  const show = { graphics: [graphic('j1', 'A', JOIN), graphic('j2', 'B', MESSAGE)], cues: [], joinTarget: 'j1' };
  assert.deepEqual(planJoinCue(show, 'j2'), { kind: 'choose' });
  assert.deepEqual(planJoinCue(show, 'gone'), { kind: 'choose' });
});

test('Join: a deleted remembered card falls back, a replaced card keeps its id and stays the target', () => {
  const card = (id) => graphic(id, id, JOIN);
  // Deleted: the remembered id is gone, so the only card left is used; with two left, it asks.
  assert.equal(joinCardOf({ graphics: [card('j1')], joinTarget: 'gone' }), 'j1');
  assert.equal(joinCardOf({ graphics: [card('j1'), card('j2')], joinTarget: 'gone' }), 'choose');
  // Replaced by name keeps the pool id (model/shows.ts addGraphicToShow), so it stays the target...
  assert.equal(joinCardOf({ graphics: [card('j1'), graphic('j2', 'j2', JOIN)], joinTarget: 'j2' }), 'j2');
  // ...unless the new design dropped its Join link: then it is not a Join card any more.
  assert.equal(joinCardOf({ graphics: [card('j1'), graphic('j2', 'j2', MESSAGE)], joinTarget: 'j2' }), 'j1');
});

test('Message: a quiz board is no destination, a Question-only card is, and a remembered choice survives', () => {
  const pool = [graphic('quiz', 'Quiz', QUIZ), graphic('ask', 'Ask', [f('f0', 'Question')])];
  assert.deepEqual(messageDestinations({ graphics: pool }).map((d) => d.graphicId), ['ask']);
  assert.match(destinationRefusal({ graphics: pool }, 'quiz'), /no message field/);
  assert.equal(takesMessages(QUIZ), false);
  // Saved before this rule: the operator chose the quiz board, and it keeps working.
  const remembered = { graphics: pool, messageTarget: 'quiz' };
  assert.deepEqual(messageDestinations(remembered).map((d) => d.graphicId), ['quiz', 'ask']);
  assert.equal(rememberedDestination(remembered)?.graphicId, 'quiz');
  assert.equal(destinationRefusal(remembered, 'quiz'), null);
});

test('a retry after a failed staging write fills the copy\'s leftover seeded cue, by every road to the destination (R2)', () => {
  // The first pick copied the saved Vote results in (its one seeded cue), then the stage failed.
  const seed = (fields) => Object.fromEntries((fields ?? []).map((f) => [f.field, '']));
  const copy = graphic('copy', 'Vote results', VOTE, { graphicId: 's1' });
  const show = { graphics: [copy], cues: [{ id: 'seed', sourceId: 'copy', label: 'Vote results', values: seed(VOTE) }], resultCues: {}, resultTarget: 'copy' };
  const takes = (fields) => pollFieldMap(fields) !== null;
  // Picked again from the production group, or reached through the remembered target: both find the seed.
  const adopt = copySeededCue(show, 'copy', seed);
  assert.equal(adopt, 'seed');
  assert.deepEqual(planResultCue(show, 'q1', takes, 'copy'), { kind: 'add', graphicId: 'copy', replaced: null });
  assert.deepEqual(planResultCue(show, 'q1', takes, null), { kind: 'add', graphicId: 'copy', replaced: null });
  // stageShowResult fills `adopt` on an add (model/shows.ts), so the production ends with one cue on the copy.
  // A graphic that is not a saved design's copy is left to the old road; a touched seed is never taken.
  assert.equal(copySeededCue({ ...show, graphics: [graphic('copy', 'House Vote', VOTE)] }, 'copy', seed), undefined);
  assert.equal(copySeededCue({ ...show, cues: [{ id: 'seed', sourceId: 'copy', label: 'x', values: { ...seed(VOTE), f0: 'typed' } }] }, 'copy', seed), null);
  assert.equal(copySeededCue({ ...show, resultCues: { q0: 'seed' } }, 'copy', seed), null, 'a result cue already in use');
  // An OBS scene's copy carries the link along, but its cues are the scene's own.
  assert.equal(copySeededCue({ ...show, graphics: [{ ...copy, sceneCopyOf: 'other' }] }, 'copy', seed), undefined);
  // A seed cue the operator renamed, noted or coloured is theirs now, even with its values untouched.
  for (const touched of [{ label: 'Mine' }, { note: 'keep' }, { accentColor: '#f00' }]) {
    assert.equal(copySeededCue({ ...show, cues: [{ ...show.cues[0], ...touched }] }, 'copy', seed), null, JSON.stringify(touched));
  }
});

test('#2683: a retry after a failed stage on a built-in fills the sample cue that pick added, and no cue the operator made', () => {
  // The first pick added House Vote from the catalog with its one sample cue, then the counts
  // could not be read (or the save was refused), so the sample cue stayed.
  const seed = (fields) => Object.fromEntries((fields ?? []).map((f) => [f.field, '']));
  const board = graphic('hv', 'House Vote', VOTE, { pickSeed: { cue: 'seed', catalog: 'vb01' } });
  const sample = { id: 'seed', sourceId: 'hv', label: 'House Vote', values: seed(VOTE) };
  const show = { graphics: [board], cues: [sample], resultCues: {} };
  // Picked again from the production group, or reached through the remembered target: the sample is filled.
  assert.equal(copySeededCue(show, 'hv', seed), 'seed');
  // Picked again from the built-ins: the leftover board and its sample are reused, not a second board.
  assert.deepEqual(catalogLeftover(show, 'vb01', seed), { graphicId: 'hv', cueId: 'seed' });
  assert.equal(catalogLeftover(show, 'vb02', seed), null, 'another built-in');
  // Never a cue the operator made or touched, never one a question already uses.
  const own = { id: 'mine', sourceId: 'hv', label: 'House Vote', values: seed(VOTE) };
  const after = { ...show, cues: [own] };
  assert.equal(copySeededCue(after, 'hv', seed), null, 'the sample went and the operator pressed + cue: identical, but theirs');
  assert.equal(catalogLeftover(after, 'vb01', seed), null);
  assert.equal(copySeededCue({ ...show, cues: [{ ...sample, values: { ...sample.values, f0: 'typed' } }] }, 'hv', seed), null, 'edited values');
  assert.equal(copySeededCue({ ...show, cues: [{ ...sample, label: 'Mine' }] }, 'hv', seed), null, 'renamed');
  assert.equal(copySeededCue({ ...show, cues: [sample, own] }, 'hv', seed), null, 'a second cue beside it');
  assert.equal(copySeededCue({ ...show, resultCues: { q1: 'seed' } }, 'hv', seed), null, 'a result cue in use');
  assert.equal(catalogLeftover({ ...show, resultCues: { q1: 'seed' } }, 'vb01', seed), null);
  // An OBS scene copy of the board carries the marker along, and is never the leftover.
  const scene = { ...board, id: 'hv2', sceneCopyOf: 'hv' };
  const scened = { graphics: [scene], cues: [{ ...sample, sourceId: 'hv2' }], resultCues: {} };
  assert.equal(copySeededCue(scened, 'hv2', seed), undefined);
  assert.equal(catalogLeftover(scened, 'vb01', seed), null);
  // A graphic with no marker (added before this, or another way) keeps the old road.
  assert.equal(copySeededCue({ ...show, graphics: [graphic('hv', 'House Vote', VOTE)] }, 'hv', seed), undefined);
});

test('#2683: the record a pick writes marks its sample cue, and a write fills it only while it is still untouched', async () => {
  // model/shows.ts as the app runs it, over an in-memory localStorage.
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dir = mkdtempSync(path.join(tmpdir(), 'audience-pickers-'));
  const previous = globalThis.localStorage;
  try {
    const bundle = await rolldown({ input: path.join(root, 'src/model/shows.ts'), platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
    const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
    await bundle.close();
    const file = path.join(dir, 'shows.mjs');
    writeFileSync(file, output[0].code);
    const kept = new Map();
    globalThis.localStorage = {
      getItem: (k) => kept.get(k) ?? null,
      setItem: (k, v) => kept.set(k, String(v)),
      removeItem: (k) => kept.delete(k),
      key: (i) => [...kept.keys()][i] ?? null,
      get length() {
        return kept.size;
      },
    };
    const shows = await import(pathToFileURL(file).href);
    const template = { name: 'House Vote', type: 'poll', resolution: { width: 1920, height: 1080, label: '1080p' }, fps: 50, html: '<div></div>', css: '', js: '', fields: VOTE.map((x) => ({ ...x, value: '' })), settings: {}, assets: [], layers: [] };
    const show = shows.createShowNamed('Derby night');
    const read = () => shows.loadShows().find((x) => x.id === show.id);
    const stage = (adopt, chosen) =>
      shows.stageShowResult(show.id, 'q1', { valuesFor: () => ({ f0: 'Who wins?' }), label: 'Vote: Who wins?', chosen, adopt });

    // The pick adds the board with its sample cue, and the graphic records that cue.
    assert.equal(shows.addGraphicToShow(show.id, template, { pick: { catalog: 'vb01' } }).error, null);
    const board = read().graphics[0];
    const sample = read().cues[0];
    assert.deepEqual(board.pickSeed, { cue: sample.id, catalog: 'vb01' });
    assert.deepEqual(catalogLeftover(read(), 'vb01', shows.seedValues), { graphicId: board.id, cueId: sample.id });

    // Edited in another tab between the press and its write: never filled over, never removed.
    shows.updateShowCue(show.id, sample.id, { note: 'mine' });
    assert.equal(stage(sample.id, board.id).error, null);
    assert.equal(read().cues.length, 2, 'the edited cue stays and the result gets its own');
    assert.equal(read().cues.find((c) => c.id === sample.id).values.f0, '');

    // Untouched at write time: the sample becomes the result cue, and no second cue appears.
    const other = shows.createShowNamed('Cup night');
    shows.addGraphicToShow(other.id, template, { pick: { catalog: 'vb01' } });
    const otherSample = shows.loadShows().find((x) => x.id === other.id).cues[0];
    const staged = shows.stageShowResult(other.id, 'q1', { valuesFor: () => ({ f0: 'Who wins?' }), label: 'Vote: Who wins?', chosen: otherSample.sourceId, adopt: otherSample.id });
    assert.equal(staged.outcome().cueId, otherSample.id);
    assert.deepEqual(shows.loadShows().find((x) => x.id === other.id).cues.map((c) => c.id), [otherSample.id]);

    // A design added again by name is replaced, and loses the mark: its cues are no pick's sample.
    shows.addGraphicToShow(show.id, template);
    assert.equal(read().graphics[0].pickSeed, undefined);
    // A graphic added any other way carries no mark.
    shows.addGraphicToShow(show.id, { ...template, name: 'Plain board' });
    assert.equal(read().graphics[1].pickSeed, undefined);
  } finally {
    globalThis.localStorage = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('#3422: a question and its link on one cue - a vote board with a QR layer, a Join card with a Question field, a plain Join card', async () => {
  // model/shows.ts as the app runs it, over an in-memory localStorage.
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dir = mkdtempSync(path.join(tmpdir(), 'audience-pickers-'));
  const previous = globalThis.localStorage;
  try {
    const bundle = await rolldown({ input: path.join(root, 'src/model/shows.ts'), platform: 'node', plugins: [rawSuffix], logLevel: 'silent' });
    const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
    await bundle.close();
    const file = path.join(dir, 'shows.mjs');
    writeFileSync(file, output[0].code);
    const kept = new Map();
    globalThis.localStorage = {
      getItem: (k) => kept.get(k) ?? null,
      setItem: (k, v) => kept.set(k, String(v)),
      removeItem: (k) => kept.delete(k),
      key: (i) => [...kept.keys()][i] ?? null,
      get length() {
        return kept.size;
      },
    };
    const shows = await import(pathToFileURL(file).href);
    const tpl = (name, fields) => ({ name, type: 'x', resolution: { width: 1920, height: 1080, label: '1080p' }, fps: 50, html: '<div></div>', css: '', js: '', fields: fields.map((x) => ({ ...x, value: '' })), settings: {}, assets: [], layers: [] });
    const QR_VOTE = [...VOTE, f('f5', 'Join link')];
    const ASKS = [f('f0', 'Question'), f('f1', 'Join link')];
    const linkFor = (slug) => `https://noacg.studio/j/${slug}`;
    const values = (id, show) => shows.loadShows().find((x) => x.id === show.id).cues.find((c) => c.id === id).values;
    const vote = (fields) => {
      const map = pollFieldMap(fields);
      return map ? { [map.question]: 'Who wins?', [map.options]: 'Home | 0\nAway | 0' } : null;
    };

    // A VOTE BOARD WITH A QR LAYER: the Add results press puts question, options and the link for
    // the join name AS STORED into the one result cue.
    const show = shows.createShowNamed('Derby night');
    shows.addGraphicToShow(show.id, tpl('Vote with code', QR_VOTE));
    const board = shows.loadShows().find((x) => x.id === show.id).graphics[0];
    const unpublished = shows.stageShowResult(show.id, 'q1', { valuesFor: vote, label: 'Vote: Who wins?', chosen: board.id, joinLink: linkFor });
    const cueId = unpublished.outcome().cueId;
    assert.equal(values(cueId, show).f5, '', 'unpublished: no link, and the field is left as it is');
    shows.setShowAudienceSlugs(show.id, { joinSlug: 'derby' });
    shows.stageShowResult(show.id, 'q1', { valuesFor: vote, label: 'Vote: Who wins?', joinLink: linkFor });
    assert.deepEqual(values(cueId, show), { ...values(cueId, show), f0: 'Who wins?', f1: 'Home | 0\nAway | 0', f5: linkFor('derby') });
    // The closing write and the follow pass no link: a renamed link moves only by the relink.
    shows.setShowAudienceSlugs(show.id, { joinSlug: 'derby-2' });
    shows.stageShowResult(show.id, 'q1', { valuesFor: vote, label: 'Vote: Who wins?', closeOnly: true });
    assert.equal(values(cueId, show).f5, linkFor('derby'));
    const moved = shows.relinkShowJoinCues(show.id, ['derby'], 'derby-2', linkFor('derby-2'));
    assert.equal(moved.outcome(), 1, 'the renamed link moves the result cue');
    assert.equal(values(cueId, show).f5, linkFor('derby-2'));
    assert.equal(values(cueId, show).f1, 'Home | 0\nAway | 0', 'only its link changes');

    // Add Join card on the same board never takes the result cue over: it gets its own Join cue,
    // and leaves the vote's question to the result press.
    const join = shows.stageShowJoin(show.id, linkFor('derby-2'), { question: 'Who wins?' });
    const joinCue = join.outcome().cueId;
    assert.notEqual(joinCue, cueId);
    assert.equal(shows.loadShows().find((x) => x.id === show.id).cues.find((c) => c.id === cueId).label, 'Vote: Who wins?');
    assert.equal(values(joinCue, show).f0, '', 'a vote board takes its question from Add results');
    assert.equal(planJoinCue(shows.loadShows().find((x) => x.id === show.id)).cueId, joinCue, 'the next press finds the same Join cue');

    // A JOIN CARD WITH A QUESTION FIELD: the selected question and the link on its one Join cue.
    const asks = shows.createShowNamed('Quiz night');
    shows.addGraphicToShow(asks.id, tpl('Question with code', ASKS));
    shows.setShowAudienceSlugs(asks.id, { joinSlug: 'quiz' });
    const first = shows.stageShowJoin(asks.id, linkFor('quiz'), { question: 'One word for tonight?' });
    const asked = first.outcome().cueId;
    assert.deepEqual(values(asked, asks), { f0: 'One word for tonight?', f1: linkFor('quiz') });
    assert.equal(first.outcome().question, 'One word for tonight?', 'the note names the question written');
    const second = shows.stageShowJoin(asks.id, linkFor('quiz'), { question: 'Who wins?' });
    assert.equal(second.outcome().cueId, asked, 'a second press updates the same cue');
    assert.equal(values(asked, asks).f0, 'Who wins?');
    shows.stageShowJoin(asks.id, linkFor('quiz'), { question: null });
    assert.equal(values(asked, asks).f0, 'Who wins?', 'no question selected: the question stays');
    shows.setShowAudienceSlugs(asks.id, { joinSlug: 'quiz-2' });
    assert.equal(shows.relinkShowJoinCues(asks.id, ['quiz'], 'quiz-2', linkFor('quiz-2')).outcome(), 1);
    assert.deepEqual(values(asked, asks), { f0: 'Who wins?', f1: linkFor('quiz-2') });

    // A cue the operator prepared on the card, found by its empty link, keeps its own question.
    const prepared = shows.createShowNamed('Prepared night');
    shows.addGraphicToShow(prepared.id, tpl('Question with code', ASKS));
    const theirs = shows.loadShows().find((x) => x.id === prepared.id).cues[0].id;
    shows.updateShowCue(prepared.id, theirs, { label: 'Halftime ask', values: { f0: 'Best goal?', f1: '' } });
    const onTheirs = shows.stageShowJoin(prepared.id, linkFor('prep'), { question: 'Who wins?' });
    assert.equal(onTheirs.outcome().cueId, theirs);
    assert.equal(onTheirs.outcome().question, null, 'the note names no question the cue does not hold');
    assert.deepEqual(values(theirs, prepared), { f0: 'Best goal?', f1: linkFor('prep') });

    // A PLAIN JOIN CARD: the link only, as before, whatever question is selected.
    const plain = shows.createShowNamed('Plain night');
    shows.addGraphicToShow(plain.id, tpl('House Join Card', JOIN));
    const p = shows.stageShowJoin(plain.id, linkFor('plain'), { question: 'Who wins?' });
    assert.deepEqual(values(p.outcome().cueId, plain), { f0: '', f1: linkFor('plain') });
    assert.equal(p.outcome().question, null);
  } finally {
    globalThis.localStorage = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('#3422: which Join cards show a question, and a result cue is never the Join cue', () => {
  assert.equal(joinQuestionField([f('f0', 'Question'), f('f1', 'Join link')]), 'f0');
  assert.equal(joinQuestionField([f('f0', 'Question'), f('f1', 'Options'), f('f2', 'Join link')]), null, 'a vote board: its question comes with its result');
  assert.equal(joinQuestionField(JOIN), null);
  assert.equal(joinQuestionField([f('f0', 'Question')]), null, 'not a Join card');
  assert.equal(joinQuestionField([f('f0', 'Question'), f('f1', 'Words'), f('f2', 'Join link')]), null, 'a word cloud: its heading comes with its words');
  assert.equal(joinQuestionField([f('f0', 'Question'), f('f1', 'Asked by'), f('f2', 'Join link')]), null, 'a Q&A card: its Question is a message');
  assert.deepEqual([...QA_NAME_TITLES], [...NAME_TITLES], 'the model keeps the message name titles');
  // The result cue on a board with a QR layer has no link yet: Add Join card still leaves it alone.
  const show = { graphics: [graphic('b', 'Vote with code', [...VOTE, f('f5', 'Join link')])], cues: [{ id: 'r', sourceId: 'b', label: 'Vote', values: { f5: '' } }], resultCues: { q1: 'r' } };
  assert.deepEqual(planJoinCue(show), { kind: 'add', graphicId: 'b' });
});
