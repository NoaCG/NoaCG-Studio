// guards: src/control/messageStaging.ts
// guards: src/audience/localAudience.ts
//
// PREPARING A MESSAGE (docs/work-specs/data-sources/spec.md C0; audience-flow AC-1, AC-2, AC-6,
// AC-8), run in Node against fake stores. What is pinned: a message goes only where it fits
// (a scoreboard-only pool has no destination, so the cards are offered; a vote board is never
// one; a bound body or name field is refused; nothing is picked without a choice); the cue gets
// the broadcast name and body by field title and nothing else (Source and Reference never reach
// a field); one press makes one cue, a used message needs "Prepare again", and a refused save
// marks nothing used. The refusal of a later binding inside `setFieldBinding` and
// `setFieldBindings` runs in the browser (e2e/production-audience.spec.ts): model/shows.ts is not
// importable in Node (production-page spec §5.2). The last test reads the audience backend
// interface and finds no method that could air anything.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const { cueFieldsKey, RUNDOWN_CHANGED } = await import('../src/model/rundownHistory.ts');
const { mergeTeamShow } = await import('../src/model/teamShowMerge.ts');
const {
  MESSAGE_CARDS,
  destinationRefusal,
  messageDestinations,
  messageFields,
  messageValues,
  rememberedDestination,
  stageMessage,
} = await import('../src/control/messageStaging.ts');

const f = (field, title, value) => ({ field, title, ftype: 'textfield', ...(value === undefined ? {} : { value }) });
const graphic = (id, name, fields) => ({ id, name, type: 'x', savedAt: '', template: { name, fields } });

const scoreboard = graphic('g-score', 'Scoreboard', [f('f0', 'Team A'), f('f1', 'Team B'), f('f2', 'Score A'), f('f3', 'Score B')]);
// The card's own defaults are the catalog samples, as a House Q&A added from the catalog has them.
const SAMPLE_ANSWER = 'Say yes to the unglamorous jobs — that is where the craft is learned.';
const qa = graphic('g-qa', 'House Q&A', [
  f('f0', 'Label', 'AUDIENCE Q&A'),
  f('f1', 'Question', 'What advice would you give someone starting out today?'),
  f('f2', 'Answer', SAMPLE_ANSWER),
  f('f3', 'Asked by', 'Marcus T.'),
  f('f4', 'Source', 'Zoom Q&A'),
]);
const vote = graphic('g-vote', 'House Vote', [f('f0', 'Question'), f('f1', 'Options'), f('f2', 'Vote count')]);
const chat = graphic('g-chat', 'Chat card', [f('f0', 'Handle'), f('f1', 'Comment')]);

const show = (graphics, extra = {}) => ({ id: 'show', name: 'Show', graphics, cues: [], ...extra });

test('a scoreboard-only pool has no destination, and MESSAGE_CARDS names the four Q&A cards (#1313)', () => {
  const s = show([scoreboard]);
  assert.deepEqual(messageDestinations(s), []);
  assert.equal(messageFields(scoreboard.template.fields), null);
  assert.match(destinationRefusal(s, 'g-score'), /no message field/);
  assert.deepEqual([...MESSAGE_CARDS], ['House Q&A', 'Sport Q&A', 'Glass Q&A', 'Clean Q&A']);
});

test('a vote board is never a destination, even though its Question answers to a message title', () => {
  const s = show([vote]);
  assert.equal(messageFields(vote.template.fields), null);
  assert.deepEqual(messageDestinations(s), []);
  assert.deepEqual(messageDestinations(show([vote, qa])).map((d) => d.graphicId), ['g-qa']);
});

test('a graphic whose body or name field is bound is refused, with the separate-card offer', () => {
  const body = show([qa], { bindings: { 'House Q&A': { f1: 'feed.question' } } });
  assert.deepEqual(messageDestinations(body), []);
  assert.match(destinationRefusal(body, 'g-qa'), /separate card/);
  const name = show([qa], { bindings: { 'House Q&A': { f3: 'feed.name' } } });
  assert.deepEqual(messageDestinations(name), []);
  // A binding on an unrelated field (the Label) leaves it a destination.
  const label = show([qa], { bindings: { 'House Q&A': { f0: 'show.title' } } });
  assert.deepEqual(messageDestinations(label).map((d) => d.graphicId), ['g-qa']);
});

test('nothing is picked without a choice: one compatible graphic is still not remembered', () => {
  assert.equal(rememberedDestination(show([scoreboard, qa])), null);
  assert.equal(rememberedDestination(show([qa], { messageTarget: 'g-qa' })).graphicId, 'g-qa');
  // A remembered graphic that became incompatible is asked again, never replaced by a guess.
  assert.equal(rememberedDestination(show([qa, chat], { messageTarget: 'g-qa', bindings: { 'House Q&A': { f1: 'x' } } })), null);
});

test('values go by title: body and name only; Source and Reference never reach a field', () => {
  const [dest] = messageDestinations(show([qa]));
  const values = messageValues(dest, { author: 'Marcus', body: 'What next?' });
  assert.deepEqual(values, { f1: 'What next?', f3: 'Marcus' });
  assert.equal('f4' in values, false, "the card's own Source field is never written");
  const [onChat] = messageDestinations(show([chat]));
  assert.deepEqual(messageValues(onChat, { author: 'kim', body: 'hello' }), { f1: 'hello', f0: 'kim' });
});

/** Fake stores: the record, every write, and a commit that can be made to refuse. */
function harness(s, { refuse = false } = {}) {
  const state = { show: structuredClone(s), used: [], commits: 0, refuse };
  let n = 0;
  const deps = {
    addCue: (showId, sourceId, seed) => {
      // Seeded from the graphic's field defaults first, as model/shows.ts addShowCue does.
      const fields = state.show.graphics.find((g) => g.id === sourceId)?.template.fields ?? [];
      const defaults = Object.fromEntries(fields.map((x) => [x.field, x.value ?? '']));
      const cue = { id: `c${++n}`, sourceId, label: seed.label, values: { ...defaults, ...seed.values }, stagedFrom: seed.stagedFrom };
      if (!state.refuse) state.show.cues.push(cue);
      return { shows: [state.show], cueId: cue.id, error: null };
    },
    updateCue: (showId, cueId, patch, expected) => {
      const cue = state.show.cues.find((c) => c.id === cueId);
      // As model/shows.ts updateShowCueChecked: the expected text is compared on the record written.
      if (expected !== undefined && cueFieldsKey(cue) !== expected) return { shows: [state.show], error: RUNDOWN_CHANGED };
      Object.assign(cue.values, patch.values);
      cue.stagedFrom = patch.stagedFrom;
      if (patch.label) cue.label = patch.label;
      return { shows: [state.show], error: null };
    },
    commit: async () => {
      state.commits += 1;
      await new Promise((r) => setTimeout(r, 5));
      return state.refuse ? 'The browser refused the save.' : null;
    },
    markUsed: async (id) => {
      state.used.push(id);
    },
    storedCue: (showId, cueId) => state.show.cues.find((c) => c.id === cueId),
    setShows: () => {},
    now: () => '2026-10-20T12:00:00.000Z',
  };
  return { state, deps };
}

const candidate = (id, extra = {}) => ({ id, usedAt: null, air: { author: 'Sam', body: 'How did you prepare?' }, ...extra });

test('one press makes one cue: a double press while saving is refused, and the cue carries its receipt', async () => {
  const { state, deps } = harness(show([qa], { messageTarget: 'g-qa' }));
  const [first, second] = await Promise.all([
    stageMessage(state.show, candidate('m1'), { graphicId: 'g-qa' }, deps),
    stageMessage(state.show, candidate('m1'), { graphicId: 'g-qa' }, deps),
  ]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'pending');
  assert.equal(state.show.cues.length, 1);
  assert.deepEqual(state.show.cues[0].values, { f0: 'AUDIENCE Q&A', f1: 'How did you prepare?', f2: '', f3: 'Sam', f4: '' });
  assert.deepEqual(state.show.cues[0].stagedFrom, { candidateId: 'm1', fields: ['f1', 'f3'], at: '2026-10-20T12:00:00.000Z' });
  assert.deepEqual(state.used, ['m1']);
});

test('a used message is refused unless Prepare again asks for the deliberate second cue', async () => {
  const { state, deps } = harness(show([qa]));
  const used = candidate('m2', { usedAt: '2026-10-20T11:00:00.000Z' });
  const refused = await stageMessage(state.show, used, { graphicId: 'g-qa' }, deps);
  assert.equal(refused.reason, 'used');
  assert.equal(state.show.cues.length, 0);
  const again = await stageMessage(state.show, used, { graphicId: 'g-qa', again: true }, deps);
  assert.equal(again.ok, true);
  assert.equal(state.show.cues.length, 1);
});

test('a refused save marks nothing used, and the retry makes exactly one cue', async () => {
  const { state, deps } = harness(show([qa]), { refuse: true });
  const failed = await stageMessage(state.show, candidate('m3'), { graphicId: 'g-qa' }, deps);
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, 'save');
  assert.deepEqual(state.used, []);
  state.refuse = false;
  const retried = await stageMessage(state.show, candidate('m3'), { graphicId: 'g-qa' }, deps);
  assert.equal(retried.ok, true);
  assert.equal(state.show.cues.length, 1);
  assert.deepEqual(state.used, ['m3']);
});

test('staging refuses a vote board, a scoreboard and a bound card, writing nothing', async () => {
  for (const [s, id] of [
    [show([vote]), 'g-vote'],
    [show([scoreboard]), 'g-score'],
    [show([qa], { bindings: { 'House Q&A': { f1: 'x' } } }), 'g-qa'],
  ]) {
    const { state, deps } = harness(s);
    const result = await stageMessage(state.show, candidate('m4'), { graphicId: id }, deps);
    assert.equal(result.reason, 'refused');
    assert.equal(state.show.cues.length, 0);
    assert.equal(state.commits, 0);
  }
});

test('the cue editor door fills the edited cue in place and keeps its name unless asked', async () => {
  const base = show([qa]);
  base.cues.push({ id: 'existing', sourceId: 'g-qa', label: 'Opening question', values: { f0: 'AUDIENCE Q&A', f1: 'old' } });
  const { state, deps } = harness(base);
  const result = await stageMessage(state.show, candidate('m5'), { graphicId: 'g-qa', cueId: 'existing' }, deps);
  assert.equal(result.ok, true);
  assert.equal(state.show.cues.length, 1);
  assert.equal(state.show.cues[0].label, 'Opening question');
  assert.deepEqual(state.show.cues[0].values, { f0: 'AUDIENCE Q&A', f1: 'How did you prepare?', f2: '', f3: 'Sam', f4: '' });
});

test("a prepared message never keeps the card's sample Answer or Source; an answer typed into the cue stays (#2334)", async () => {
  const base = show([qa]);
  // The card added from the catalog for this message: its seeded cue holds the samples.
  base.cues.push({ id: 'seeded', sourceId: 'g-qa', label: 'House Q&A', values: Object.fromEntries(qa.template.fields.map((x) => [x.field, x.value])) });
  // A cue whose answer and source the operator wrote before filling the question.
  base.cues.push({ id: 'typed', sourceId: 'g-qa', label: 'Typed', values: { f0: 'AUDIENCE Q&A', f2: 'We rehearse every week.', f4: 'Room mic' } });
  // A cue fed by a collection keeps every value its source gave it.
  base.cues.push({ id: 'live', sourceId: 'g-qa', label: 'Live', selection: { v: 1 }, values: { f2: SAMPLE_ANSWER } });
  const { state, deps } = harness(base);
  const cue = (id) => state.show.cues.find((c) => c.id === id).values;

  assert.equal((await stageMessage(state.show, candidate('q1'), { graphicId: 'g-qa', cueId: 'seeded', sample: true }, deps)).ok, true);
  assert.deepEqual(cue('seeded'), { f0: 'AUDIENCE Q&A', f1: 'How did you prepare?', f2: '', f3: 'Sam', f4: '' });

  assert.equal((await stageMessage(state.show, candidate('q2'), { graphicId: 'g-qa', cueId: 'typed' }, deps)).ok, true);
  assert.deepEqual(cue('typed'), { f0: 'AUDIENCE Q&A', f1: 'How did you prepare?', f2: 'We rehearse every week.', f3: 'Sam', f4: 'Room mic' });

  assert.equal((await stageMessage(state.show, candidate('q3'), { graphicId: 'g-qa', cueId: 'live' }, deps)).ok, true);
  assert.equal(cue('live').f2, SAMPLE_ANSWER);

  // A new cue on the card: the seed's samples are overwritten, the Label is the card's.
  const made = await stageMessage(state.show, candidate('q4'), { graphicId: 'g-qa' }, deps);
  assert.deepEqual(cue(made.cueId), { f0: 'AUDIENCE Q&A', f1: 'How did you prepare?', f2: '', f3: 'Sam', f4: '' });
  // The receipt still names only the message's own fields.
  assert.deepEqual(state.show.cues.find((c) => c.id === made.cueId).stagedFrom.fields, ['f1', 'f3']);
});

test("a message filled into a cue never keeps the previous question's upvotes (audience-question-types AC-6)", async () => {
  const lower = { id: 'g-up', name: 'Upvoted', template: { fields: [{ field: 'f0', title: 'Question', value: 'Sample' }, { field: 'f1', title: 'Upvotes', value: '48' }] } };
  const base = show([lower]);
  base.cues.push({ id: 'shown', sourceId: 'g-up', label: 'Q', values: { f0: 'Earlier question', f1: '12' } });
  const { state, deps } = harness(base);
  assert.equal((await stageMessage(state.show, candidate('q1'), { graphicId: 'g-up', cueId: 'shown' }, deps)).ok, true);
  assert.deepEqual(state.show.cues.find((c) => c.id === 'shown').values, { f0: 'How did you prepare?', f1: '' });
});

test('a prepare never overwrites a sample cue edited elsewhere after the pick read it: a new cue holds the message (#2996)', async () => {
  const seeded = () => ({ id: 'seeded', sourceId: 'g-qa', label: 'House Q&A', values: Object.fromEntries(qa.template.fields.map((x) => [x.field, x.value])) });
  const theirs = { label: 'Their cue', values: { f1: 'Their question', f3: 'Ana' } };
  const edit = (cue) => Object.assign(cue, { label: theirs.label, values: { ...cue.values, ...theirs.values } });
  const prepared = { f0: 'AUDIENCE Q&A', f1: 'How did you prepare?', f2: '', f3: 'Sam', f4: '' };
  const check = (state, result) => {
    assert.equal(result.ok, true);
    const kept = state.show.cues.find((c) => c.id === 'seeded');
    assert.equal(kept.label, 'Their cue');
    assert.equal(kept.values.f1, 'Their question');
    assert.equal(kept.values.f3, 'Ana');
    assert.equal(kept.stagedFrom, undefined);
    assert.notEqual(result.cueId, 'seeded');
    const added = state.show.cues.find((c) => c.id === result.cueId);
    assert.deepEqual(added.values, prepared);
    assert.equal(added.label, 'How did you prepare?');
    assert.equal(state.show.cues.length, 2);
  };
  // `relabel` is what the prepare passed before #2996; `sample` is what it passes now.
  const target = { graphicId: 'g-qa', cueId: 'seeded', sample: true, relabel: true };

  // Another tab edited the sample while the destination choice was saving: the press still holds
  // the record it read, the store holds their edit.
  const base = show([qa], { cues: [seeded()] });
  const one = harness(base);
  edit(one.state.show.cues[0]);
  check(one.state, await stageMessage(base, candidate('s1'), target, one.deps));

  // Their edit lands between the re-check and the write: the write's own comparison refuses it.
  const two = harness(base);
  const storedCue = two.deps.storedCue;
  let read = false;
  two.deps.storedCue = (...args) => {
    const answer = structuredClone(storedCue(...args));
    if (!read) edit(two.state.show.cues[0]);
    read = true;
    return answer;
  };
  check(two.state, await stageMessage(base, candidate('s2'), target, two.deps));

  // Their edit is only in the stored record: the write is refused when it lands, and rolled back.
  const three = harness(base);
  const commit = three.deps.commit;
  let landed = false;
  three.deps.commit = async () => {
    if (landed) return commit();
    landed = true;
    three.state.show.cues[0] = edit(seeded());
    return RUNDOWN_CHANGED;
  };
  check(three.state, await stageMessage(base, candidate('s3'), target, three.deps));

  // A colour another tab gave the sample makes it theirs too, though its text is unchanged.
  const coloured = harness(base);
  coloured.state.show.cues[0].color = 'red';
  const kept = await stageMessage(base, candidate('s5'), target, coloured.deps);
  assert.notEqual(kept.cueId, 'seeded');
  assert.equal(coloured.state.show.cues[0].label, 'House Q&A');
  assert.equal(coloured.state.show.cues.length, 2);

  // A refusal the commit reports from ANOTHER write does not make a second cue: this one landed.
  const other = harness(base);
  const otherCommit = other.deps.commit;
  other.deps.commit = async () => (await otherCommit(), RUNDOWN_CHANGED);
  const once = await stageMessage(base, candidate('s6'), target, other.deps);
  assert.equal(once.ok, true);
  assert.equal(once.cueId, 'seeded');
  assert.equal(other.state.show.cues.length, 1);

  // Another cue added on the graphic leaves the sample untouched: it is still the one filled.
  const added = harness(base);
  added.state.show.cues.push({ id: 'later', sourceId: 'g-qa', label: 'Later', values: {} });
  assert.equal((await stageMessage(base, candidate('s7'), target, added.deps)).cueId, 'seeded');

  // Still untouched: the prepare fills and renames the sample, and adds nothing.
  const four = harness(base);
  const filled = await stageMessage(base, candidate('s4'), target, four.deps);
  assert.equal(filled.cueId, 'seeded');
  assert.equal(four.state.show.cues.length, 1);
  assert.deepEqual(four.state.show.cues[0].values, prepared);
  assert.equal(four.state.show.cues[0].label, 'How did you prepare?');
});

test('on a team production a prepare racing a teammate edit of the sample keeps both: the message takes a new cue (#3124)', async () => {
  const seeded = { id: 'seeded', sourceId: 'g-qa', label: 'House Q&A', values: Object.fromEntries(qa.template.fields.map((x) => [x.field, x.value])) };
  const base = show([qa], { teamId: 'team', cues: [seeded] });
  // The teammate's edit of the sample reaches the server first; this tab has not seen it yet.
  const theirs = structuredClone(base);
  Object.assign(theirs.cues[0], { label: 'Their cue', values: { ...seeded.values, f1: 'Their question', f3: 'Ana' } });
  const { state, deps } = harness(base);
  // The team save takes no compare: it is refused and merged onto theirs (backend/teamProductions.ts).
  deps.commit = async () => {
    state.show = mergeTeamShow(base, state.show, theirs, '2026-10-20T12:00:01.000Z').doc;
    return null;
  };
  const result = await stageMessage(base, candidate('t1'), { graphicId: 'g-qa', cueId: 'seeded', sample: true }, deps);
  assert.equal(result.ok, true);
  const kept = state.show.cues.find((c) => c.id === 'seeded');
  assert.equal(kept.label, 'Their cue', "the teammate's edit is kept");
  assert.equal(kept.values.f1, 'Their question');
  // The message marked used is really in a cue: the one the result names.
  assert.deepEqual(state.used, ['t1']);
  assert.notEqual(result.cueId, 'seeded');
  const landed = state.show.cues.find((c) => c.id === result.cueId);
  assert.equal(landed?.values.f1, 'How did you prepare?');
  assert.equal(landed.stagedFrom.candidateId, 't1');
});

/** A team production holding the cue an operator is editing, and the teammate's edit of it. */
function teamFill() {
  const open = { id: 'open', sourceId: 'g-qa', label: 'Opening question', values: { f0: 'AUDIENCE Q&A', f1: 'old', f3: '' } };
  const base = show([qa], { teamId: 'team', cues: [open] });
  const theirs = structuredClone(base);
  Object.assign(theirs.cues[0], { label: 'Their question', values: { ...open.values, f1: 'Their question', f3: 'Ana' } });
  return { base, theirs, ...harness(base) };
}

test("on a team production a fill that a teammate's edit of the same cue beat stays unused, and the note names the cue (#3176)", async () => {
  const { base, theirs, state, deps } = teamFill();
  // The server already holds their edit: the save is merged onto it and their cue wins whole.
  deps.teamSave = async () => {
    state.show = mergeTeamShow(base, state.show, theirs, '2026-10-20T12:00:01.000Z').doc;
    return null;
  };
  const result = await stageMessage(base, candidate('tf1'), { graphicId: 'g-qa', cueId: 'open' }, deps);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'save');
  assert.match(result.message, /“Opening question”/);
  assert.match(result.message, /still unused/);
  assert.deepEqual(state.used, [], 'a message on no cue is not marked used');
  assert.equal(state.show.cues.find((c) => c.id === 'open').values.f1, 'Their question');
  // Still offered: a second Fill is not refused as already used.
  deps.teamSave = async () => null;
  const again = await stageMessage(state.show, candidate('tf1'), { graphicId: 'g-qa', cueId: 'open' }, deps);
  assert.equal(again.ok, true);
  assert.deepEqual(state.used, ['tf1']);
});

test('on a team production a fill the team confirmed is used; an unconfirmed save is not (#3176)', async () => {
  const landed = teamFill();
  let saves = 0;
  landed.deps.teamSave = async () => {
    saves += 1;
    return null;
  };
  const result = await stageMessage(landed.base, candidate('tf2'), { graphicId: 'g-qa', cueId: 'open' }, landed.deps);
  assert.equal(result.ok, true);
  assert.equal(saves, 1, 'the fill waits for the team save');
  assert.deepEqual(landed.state.used, ['tf2']);
  assert.equal(landed.state.show.cues[0].values.f1, 'How did you prepare?');

  const waiting = teamFill();
  waiting.deps.teamSave = async () => 'Saving is not yet confirmed. Pending work is preserved.';
  const unconfirmed = await stageMessage(waiting.base, candidate('tf3'), { graphicId: 'g-qa', cueId: 'open' }, waiting.deps);
  assert.equal(unconfirmed.ok, false);
  assert.match(unconfirmed.message, /“Opening question”/);
  assert.deepEqual(waiting.state.used, []);

  // A personal production is not a team's: the fill is used as soon as it is stored, as before.
  const personal = harness(show([qa], { cues: [structuredClone(landed.base.cues[0])] }));
  personal.deps.teamSave = () => null;
  const mine = await stageMessage(personal.state.show, candidate('tf4'), { graphicId: 'g-qa', cueId: 'open' }, personal.deps);
  assert.equal(mine.ok, true);
  assert.deepEqual(personal.state.used, ['tf4']);
});

test('a refused write is said, and a cue removed meanwhile is refused, marking nothing used', async () => {
  const { state, deps } = harness(show([qa]));
  deps.addCue = () => ({ shows: [state.show], cueId: 'c9', error: 'Account editing is paused.' });
  const refused = await stageMessage(state.show, candidate('m6'), { graphicId: 'g-qa' }, deps);
  assert.equal(refused.reason, 'save');
  assert.match(refused.message, /Account editing is paused/);
  const gone = await stageMessage(state.show, candidate('m6'), { graphicId: 'g-qa', cueId: 'deleted' }, deps);
  assert.equal(gone.reason, 'refused');
  assert.deepEqual(state.used, []);
  assert.equal(state.commits, 0);
});

test('a cue that landed while marking the message used failed is reported ready, and a retry makes no second cue', async () => {
  const { state, deps } = harness(show([qa]));
  deps.markUsed = async () => {
    throw new Error('network');
  };
  const first = await stageMessage(state.show, candidate('m7'), { graphicId: 'g-qa' }, deps);
  assert.equal(first.ok, true);
  assert.match(first.warning, /could not be marked as used: network/);
  const retry = await stageMessage(state.show, candidate('m7'), { graphicId: 'g-qa' }, deps);
  assert.equal(retry.reason, 'used');
  assert.equal(state.show.cues.length, 1);
  const again = await stageMessage(state.show, candidate('m7'), { graphicId: 'g-qa', again: true }, deps);
  assert.equal(again.ok, true);
  assert.equal(state.show.cues.length, 2);
});

// ── The local inbox's stored format (src/audience/localAudience.ts) ──

/** A localStorage stand-in, installed for one test. */
function withStorage(initial) {
  const map = new Map(initial === undefined ? [] : [['spx-gfx-audience-inbox', initial]]);
  globalThis.localStorage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
  return { raw: () => map.get('spx-gfx-audience-inbox'), restore: () => delete globalThis.localStorage };
}

const local = await import('../src/audience/localAudience.ts');

test('kept messages are stored versioned, damaged rows are skipped, and a newer store is never rewritten', async () => {
  const store = withStorage();
  try {
    const inbox = local.createLocalAudience({ productionName: 'P', showId: 's1' });
    await inbox.addCandidates([{ author: 'Ana', body: 'Kept', source: 'Pasted' }]);
    assert.equal(JSON.parse(store.raw()).v, local.LOCAL_INBOX_VERSION);
    assert.deepEqual((await inbox.list()).map((r) => r.body), ['Kept']);

    // A damaged row is skipped, not handed to the view.
    const saved = JSON.parse(store.raw());
    saved.inbox.s1.push({ id: 'bad', body: 3 });
    withStorage(JSON.stringify(saved));
    assert.deepEqual((await local.createLocalAudience({ productionName: 'P', showId: 's1' }).list()).map((r) => r.body), ['Kept']);

    // A store from a newer build: read where it can be, never overwritten.
    const newer = JSON.stringify({ v: local.LOCAL_INBOX_VERSION + 1, inbox: saved.inbox });
    const later = withStorage(newer);
    const readOnly = local.createLocalAudience({ productionName: 'P', showId: 's1' });
    assert.deepEqual((await readOnly.list()).map((r) => r.body), ['Kept']);
    await assert.rejects(readOnly.addCandidates([{ body: 'More' }]), /refused/);
    assert.equal(later.raw(), newer);
  } finally {
    store.restore();
  }
});

test('publishing moves kept messages into the published inbox once, with their edits and use', async () => {
  const store = withStorage();
  try {
    const inbox = local.createLocalAudience({ productionName: 'P', showId: 's2' });
    const [a] = await inbox.addCandidates([{ author: 'Ana', body: 'First', source: 'Pasted' }]);
    await inbox.addCandidates([{ author: 'Ben', body: 'Second', source: 'Pasted' }]);
    await inbox.update(a.id, { broadcastBody: 'First, tidied', status: 'approved', usedAt: '2026-10-20T12:00:00.000Z' });

    const published = local.createLocalAudience({ productionName: 'P' }); // memory only, as a server
    await local.moveKeptMessages('s2', published);
    await local.moveKeptMessages('s2', published); // a second open adds nothing twice
    const rows = await published.list();
    assert.deepEqual(rows.map((r) => r.body), ['First', 'Second']);
    assert.equal(rows[0].broadcastBody, 'First, tidied');
    assert.equal(rows[0].usedAt, '2026-10-20T12:00:00.000Z');
    assert.equal(rows[0].source, 'Pasted');
    assert.deepEqual(await inbox.list(), [], 'moved rows are forgotten locally');
  } finally {
    store.restore();
  }
});

/** Both audience stores, inbox and room, in one fake localStorage. */
function withStores() {
  const map = new Map();
  globalThis.localStorage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
  return { map, restore: () => delete globalThis.localStorage };
}

const keptIds = () => Object.keys(local.readInbox().store).sort();
const roomIds = () => Object.keys(JSON.parse(globalThis.localStorage.getItem(local.LOCAL_ROOM_KEY) ?? '{"rooms":{}}').rooms).sort();

/** A rehearsal room per production, as the room store keeps them. */
const roomsFor = (...ids) =>
  globalThis.localStorage.setItem(local.LOCAL_ROOM_KEY, JSON.stringify({ v: local.LOCAL_ROOM_VERSION, rooms: Object.fromEntries(ids.map((id) => [id, { name: id }])) }));

async function keepFor(showId, body) {
  const inbox = local.createLocalAudience({ productionName: showId, showId });
  await inbox.addCandidates([{ author: 'Ana', body, source: 'Pasted', reference: '+358 40 000 0000' }]);
  return inbox;
}

test('a deleted production keeps its messages until its own tombstone is purged, then they go (#1555)', async () => {
  const store = withStores();
  try {
    await keepFor('gone', 'Theirs');
    await keepFor('other', 'Stays');
    roomsFor('gone', 'other');

    local.noteProductionDeleted('gone', '2026-01-01T00:00:00.000Z');
    // The tombstone is not final (a newer copy from another device restores it): nothing goes yet.
    assert.deepEqual(keptIds(), ['gone', 'other']);
    assert.deepEqual(roomIds(), ['gone', 'other']);

    await local.forgetPurgedAudience([{ id: 'gone', updatedAt: '2026-01-01T00:00:00.000Z' }]);
    assert.deepEqual(keptIds(), ['other'], "another production's messages stay");
    assert.deepEqual(roomIds(), ['other']);
    assert.deepEqual(local.readInbox().marks, {}, 'the mark goes with them');
  } finally {
    store.restore();
  }
});

test('a purge never takes messages a restore or a move still shows', async () => {
  const store = withStores();
  try {
    await keepFor('moved', 'Moved with it');
    await keepFor('restored', 'Came back');
    roomsFor('moved', 'restored');
    // A MOVE to a team leaves a tombstone nobody marked: its purge keeps the messages.
    await local.forgetPurgedAudience([{ id: 'moved', updatedAt: '2026-01-01T00:00:00.000Z' }]);
    // Deleted, restored by sync, then moved: the purged tombstone is a newer one than the delete's.
    local.noteProductionDeleted('restored', '2026-01-01T00:00:00.000Z');
    await local.forgetPurgedAudience([{ id: 'restored', updatedAt: '2026-02-01T00:00:00.000Z' }]);
    assert.deepEqual(keptIds(), ['moved', 'restored']);
    assert.deepEqual(roomIds(), ['moved', 'restored']);
    assert.deepEqual(local.readInbox().marks, {}, 'a stale mark is dropped with its purged tombstone');
    assert.deepEqual((await local.createLocalAudience({ productionName: 'P', showId: 'restored' }).list()).map((r) => r.body), ['Came back']);
  } finally {
    store.restore();
  }
});

test('a delete with nothing kept marks nothing, and a newer store is never rewritten by a delete', async () => {
  const store = withStores();
  try {
    local.noteProductionDeleted('empty', '2026-01-01T00:00:00.000Z');
    assert.equal(globalThis.localStorage.getItem(local.LOCAL_INBOX_KEY), null);

    await keepFor('s', 'Kept');
    const marked = JSON.parse(globalThis.localStorage.getItem(local.LOCAL_INBOX_KEY));
    const newer = JSON.stringify({ ...marked, v: local.LOCAL_INBOX_VERSION + 1, deleted: { s: '2026-01-01T00:00:00.000Z' } });
    globalThis.localStorage.setItem(local.LOCAL_INBOX_KEY, newer);
    await local.forgetKeptAudience(['s']);
    assert.equal(globalThis.localStorage.getItem(local.LOCAL_INBOX_KEY), newer);

    // A final delete (a team owner's, or a build with no sync) removes at once.
    globalThis.localStorage.setItem(local.LOCAL_INBOX_KEY, JSON.stringify(marked));
    await local.forgetKeptAudience(['s']);
    assert.deepEqual(keptIds(), []);
  } finally {
    store.restore();
  }
});

test("the backend's announcements reach the stores: a purge by its stamp, a team owner's delete at once", async () => {
  const store = withStores();
  globalThis.window = new EventTarget();
  const stop = local.followProductionsGone();
  try {
    await keepFor('purged', 'A');
    await keepFor('team', 'B');
    await keepFor('kept', 'C');
    local.noteProductionDeleted('purged', '2026-01-01T00:00:00.000Z');
    const gone = (detail) => globalThis.window.dispatchEvent(new CustomEvent(local.PRODUCTIONS_GONE_EVENT, { detail }));
    gone({ purged: [{ id: 'purged', updatedAt: '2026-01-01T00:00:00.000Z' }] });
    gone({ final: ['team'] });
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(keptIds(), ['kept']);
    // The backend may not import this plane, so it names the event itself: the same name.
    for (const file of ['syncController.ts', 'teamProductions.ts']) {
      const source = await readFile(new URL(`../src/backend/${file}`, import.meta.url), 'utf8');
      assert.ok(source.includes(`new CustomEvent('${local.PRODUCTIONS_GONE_EVENT}'`), file);
    }
  } finally {
    stop();
    delete globalThis.window;
    store.restore();
  }
});

const { setLibraryAccount } = await import('../src/model/accountScope.ts');

/** A production's kept message and room, written as the operator's page writes them. */
async function ownedEntry(showId, owner) {
  const inbox = local.createLocalAudience({ productionName: showId, showId, owner: owner === undefined ? undefined : () => owner });
  await inbox.addCandidates([{ author: 'Ana', body: `For ${showId}`, reference: 'ana@example.com' }]);
  // A question asked and stopped: the room is written, as an operator's first question writes it.
  const round = await inbox.goLive({ id: `q-${showId}`, type: 'choice', text: 'Which?', options: ['A', 'B'] });
  await inbox.stop(round.id);
}
const ownersIn = (key) => JSON.parse(globalThis.localStorage.getItem(key) ?? '{}').owners ?? {};
/** A day and a moment after every write so far. */
const later = () => Date.now() + local.SWEEP_AFTER_MS + 1000;

test('an entry records its owner when it is made, and only then (#3553)', async () => {
  const store = withStores();
  try {
    setLibraryAccount('acct-a');
    // The library the page loaded names it, not the stored account name, which changes first.
    assert.equal(local.ownerOfProduction(false, 'acct-a'), 'acct-a');
    assert.equal(local.ownerOfProduction(false, null), local.SIGNED_OUT_OWNER);
    assert.equal(local.ownerOfProduction(true, 'acct-a'), local.TEAM_OWNER);
    await ownedEntry('mine', 'acct-a');
    assert.equal(ownersIn(local.LOCAL_INBOX_KEY).mine.by, 'acct-a');
    assert.equal(ownersIn(local.LOCAL_ROOM_KEY).mine.by, 'acct-a');
    // Written before owners existed (or by an older build): it stays unowned when written again.
    const envelope = JSON.parse(globalThis.localStorage.getItem(local.LOCAL_INBOX_KEY));
    envelope.inbox.old = envelope.inbox.mine;
    globalThis.localStorage.setItem(local.LOCAL_INBOX_KEY, JSON.stringify(envelope));
    await ownedEntry('old', 'acct-a');
    assert.equal(ownersIn(local.LOCAL_INBOX_KEY).old, undefined);
    // A rehearsal phone names no owner and makes none.
    await ownedEntry('phone', undefined);
    assert.equal(ownersIn(local.LOCAL_INBOX_KEY).phone, undefined);
    // Moved into a team: later writes say so.
    await ownedEntry('moved', 'acct-a');
    await ownedEntry('moved', local.TEAM_OWNER);
    assert.equal(ownersIn(local.LOCAL_INBOX_KEY).moved.by, local.TEAM_OWNER);
    // Every other write carries the owners through: a delete mark, a removal of another entry.
    await ownedEntry('kept', 'acct-a');
    local.noteProductionDeleted('moved', '2026-01-01T00:00:00.000Z');
    await local.forgetKeptAudience(['phone']);
    assert.deepEqual(Object.keys(ownersIn(local.LOCAL_INBOX_KEY)).sort(), ['kept', 'mine', 'moved']);
    // Its room was made now, so the room has an owner.
    assert.deepEqual(Object.keys(ownersIn(local.LOCAL_ROOM_KEY)).sort(), ['kept', 'mine', 'moved', 'old']);
  } finally {
    setLibraryAccount(null);
    store.restore();
  }
});

test('the sweep takes only the loaded account\'s own entries of productions it no longer has (#3553)', async () => {
  const store = withStores();
  try {
    setLibraryAccount('acct-a');
    await ownedEntry('orphan', 'acct-a');
    await ownedEntry('unowned', undefined);
    await ownedEntry('theirs', 'acct-b');
    await ownedEntry('team', local.TEAM_OWNER);
    await ownedEntry('tombstoned', 'acct-a');
    await ownedEntry('signed-out', local.SIGNED_OUT_OWNER);
    await ownedEntry('fresh', 'acct-a');
    const all = ['orphan', 'unowned', 'theirs', 'team', 'tombstoned', 'signed-out', 'fresh'];
    // `tombstoned` is still in the library as a tombstone; nothing else is.
    const present = { personal: ['tombstoned'], team: [] };

    // Written moments ago: a production made in another tab may not have reached this one yet.
    assert.deepEqual(await local.sweepOrphanedAudience('acct-a', present), []);
    // Another library loaded here: nothing of this account is touched.
    assert.deepEqual(await local.sweepOrphanedAudience('acct-b', present, later()), []);
    assert.deepEqual(keptIds(), [...all].sort());

    assert.deepEqual(await local.sweepOrphanedAudience('acct-a', present, later()), ['orphan', 'fresh']);
    const left = all.filter((id) => id !== 'orphan' && id !== 'fresh').sort();
    assert.deepEqual(keptIds(), left);
    assert.deepEqual(roomIds(), left);
    // The tombstone's purge, not the sweep, decides the rest (#1555).
    assert.deepEqual(await local.sweepOrphanedAudience('acct-a', { personal: [], team: [] }, later()), ['tombstoned']);
  } finally {
    setLibraryAccount(null);
    store.restore();
  }
});

test('a production the account sees in a team becomes the team\'s, so leaving the team never sweeps it (#3553)', async () => {
  const store = withStores();
  try {
    setLibraryAccount('acct-a');
    await ownedEntry('moved', 'acct-a');
    assert.deepEqual(await local.sweepOrphanedAudience('acct-a', { personal: [], team: ['moved'] }, later()), []);
    assert.equal(ownersIn(local.LOCAL_INBOX_KEY).moved.by, local.TEAM_OWNER);
    assert.equal(ownersIn(local.LOCAL_ROOM_KEY).moved.by, local.TEAM_OWNER);
    // Removed from the team: no longer listed, still kept.
    assert.deepEqual(await local.sweepOrphanedAudience('acct-a', { personal: [], team: [] }, later()), []);
    assert.deepEqual(keptIds(), ['moved']);

    // A read without the personal list only adopts; a move made here adopts at once.
    await ownedEntry('listed', 'acct-a');
    await ownedEntry('unlisted', 'acct-a');
    await ownedEntry('moved-here', 'acct-a');
    assert.deepEqual(await local.sweepOrphanedAudience('acct-a', { team: ['listed'] }, later()), []);
    await local.adoptForTeam(['moved-here']);
    for (const key of [local.LOCAL_INBOX_KEY, local.LOCAL_ROOM_KEY]) {
      const owners = ownersIn(key);
      assert.deepEqual([owners.listed.by, owners.unlisted.by, owners['moved-here'].by], [local.TEAM_OWNER, 'acct-a', local.TEAM_OWNER], key);
    }
  } finally {
    setLibraryAccount(null);
    store.restore();
  }
});

test("a team owner's delete elsewhere clears a member's kept entries, once the server says so (#3553)", async () => {
  const store = withStores();
  globalThis.window = new EventTarget();
  const stop = local.followProductionsGone();
  const read = async (present) => {
    globalThis.window.dispatchEvent(new CustomEvent(local.PRODUCTIONS_GONE_EVENT, { detail: { present: { account: 'acct-a', ...present } } }));
    await new Promise((r) => setTimeout(r, 5));
  };
  const questions = [];
  const answers = (ids) => async (asked) => { questions.push(asked); return ids; };
  try {
    setLibraryAccount('acct-a');
    await ownedEntry('deleted', local.TEAM_OWNER);
    await ownedEntry('left', local.TEAM_OWNER);
    await ownedEntry('unseen', local.TEAM_OWNER);
    await ownedEntry('mine', 'acct-a');
    await ownedEntry('old', undefined);
    const all = ['deleted', 'left', 'mine', 'old', 'unseen'];
    // Listed: each records its team, and nothing is asked. A later write keeps the team.
    await read({ team: ['deleted', 'left', 'old'], teamOf: { deleted: 't1', left: 't2', old: 't1' }, memberOf: ['t1', 't2'], deleted: answers([]) });
    await ownedEntry('deleted', local.TEAM_OWNER);
    for (const key of [local.LOCAL_INBOX_KEY, local.LOCAL_ROOM_KEY]) {
      const owners = ownersIn(key);
      assert.deepEqual([owners.deleted.team, owners.left.team, owners.unseen.team, owners.old], ['t1', 't2', undefined, undefined], key);
    }
    assert.deepEqual(questions, []);

    // Neither is listed now, and this account left t2: only t1's is asked about.
    const now = { team: [], teamOf: {}, memberOf: ['t1'] };
    await read({ ...now, deleted: answers([]) });
    assert.deepEqual(questions, [[{ id: 'deleted', team: 't1' }]]);
    assert.deepEqual(keptIds(), all, 'not confirmed: kept');
    await read({ ...now, deleted: async () => { throw new Error('offline'); } });
    await read(now); // an answer without the question to ask
    assert.deepEqual(keptIds(), all, 'no answer: kept');
    assert.deepEqual(roomIds(), all);

    // An answer reaches no further than what was asked.
    await read({ ...now, deleted: answers(['deleted', 'left', 'mine']) });
    const left = all.filter((id) => id !== 'deleted');
    assert.deepEqual(keptIds(), left);
    assert.deepEqual(roomIds(), left);
    questions.length = 0;
    await read({ ...now, deleted: answers([]) });
    assert.deepEqual(questions, [], 'nothing left to ask about');
  } finally {
    stop();
    setLibraryAccount(null);
    delete globalThis.window;
    store.restore();
  }
});

test('an older build reads and rewrites a store with owners, and its rewrite leaves entries unowned', async () => {
  const store = withStores();
  try {
    setLibraryAccount('acct-a');
    await ownedEntry('s', 'acct-a');
    // What an older build's writeInbox does: read v1, write v1 with only the keys it knows.
    const stored = JSON.parse(globalThis.localStorage.getItem(local.LOCAL_INBOX_KEY));
    assert.equal(stored.v, local.LOCAL_INBOX_VERSION, 'the owner field is additive: the version stays');
    assert.equal(stored.inbox.s.length, 1);
    globalThis.localStorage.setItem(local.LOCAL_INBOX_KEY, JSON.stringify({ v: stored.v, inbox: stored.inbox }));
    assert.deepEqual(await local.sweepOrphanedAudience('acct-a', { personal: [], team: [] }, later()), ['s'], 'its room still had an owner');
    assert.deepEqual(keptIds(), ['s'], 'the unowned inbox entry stays');
  } finally {
    setLibraryAccount(null);
    store.restore();
  }
});

test('the audience backend interface has no method that airs anything', async () => {
  // AC-10's structural half: the operator surface can list, moderate, add candidates, settle an
  // imported source's rows (C3) and put a question live, stop it or clear its results (interaction
  // spec R16) - and reach neither the command log nor production values.
  const source = await readFile(new URL('../src/audience/audienceTypes.ts', import.meta.url), 'utf8');
  // The phone's vote is declared on JoinAudience (the join page's client), so read both.
  const backend = /export interface AudienceBackend \{([\s\S]*?)\n\}/.exec(source);
  const phone = /export interface JoinAudience extends [^{]*\{([\s\S]*?)\n\}/.exec(source);
  assert.ok(backend, 'AudienceBackend is where this test expects it');
  assert.ok(phone, 'JoinAudience is where this test expects it');
  const body = backend[1] + phone[1];
  // Optional methods count too: a provider without one is still an interface that names it.
  const methods = [...body.matchAll(/^\s+(\w+)\??\(/gm)].map((m) => m[1]).sort();
  assert.deepEqual(methods, [
    'addCandidates',
    'askNicknames',
    'chatVotes',
    'clearResults',
    'getState',
    'goLive',
    'joinView',
    'list',
    'nickname',
    // Questions and answers (audience-question-types AC-5, 0173): how many phones upvoted each
    // question (a read), and the Upvotes switch and a phone's upvote, which reach phones only.
    'questionUpvotes',
    // The quiz leaderboard's read (0159): approved nicknames and their points, nothing written.
    'quizPoints',
    'readPage',
    'rounds',
    'setPage',
    'setUpvotes',
    'settleImported',
    'stop',
    'submit',
    'tally',
    'update',
    'upvote',
    'vote',
    // A round's votes for the CSV (live-production-reliability P1 AC-3, 0127): a read.
    'votes',
    // A Word round's word counts (interaction phase 6, W1): a read.
    'wordCounts',
  ]);
  for (const words of ['control_events', 'control_data', 'runVerb', 'addShowCue', 'take(']) {
    assert.equal(body.includes(words), false, `the interface names ${words}`);
  }
});
