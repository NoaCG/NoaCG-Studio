// guards: src/control/mixedRows.ts, src/control/mixGate.ts, src/control/sampleName.ts
//
// A Take that would put two rows of one table on air asks once (#5387): what is a mix, and how long a yes stands.

import assert from 'node:assert/strict';
import test from 'node:test';

const { createMixAsks, mixesOf } = await import('../src/control/mixedRows.ts');
const { answerHeld, createMixGate } = await import('../src/control/mixGate.ts');
const { createFirstAsks } = await import('../src/control/askFirst.ts');

const NAME = { key: 'f0', label: 'Name' };
const VOTES = { key: 'f1', label: 'Votes', kind: 'number' };
const PARTY = { key: 'f2', label: 'Party' };
const tableOf = (...rows) => ({
  id: 't', name: 'Districts', kind: 'generic', columns: ['Name', 'Votes', 'Party'].map((label, i) => ({ key: `c${i}`, label })),
  rows: rows.map((cells, i) => ({ id: `r${i}`, values: Object.fromEntries(cells.map((v, c) => [`c${c}`, v])) })),
});
const districts = tableOf(['Old Town', '67', 'Reds'], ['Harbour', '41', 'Reds'], ['Castle', '12', 'Blues']);
const [OLD, HARBOUR, CASTLE] = districts.rows.map((r) => ({ f0: r.values.c0, f1: r.values.c1 }));
const cue = (id, values, extra = {}) => ({ id, label: id[0].toUpperCase() + id.slice(1), graphic: id, fields: [NAME, VOTES], others: {}, figures: new Set(['f1']), typed: false, values, live: false, aired: null, ...extra });
const up = (id, values, aired = values, extra = {}) => cue(id, values, { live: true, aired, ...extra });
const list = { id: 'l', target: 't', cues: ['topic', 'score', 'map'] };
const facts = (cues, table = districts, side) => () => [table, cues, side];
/** What a press that sends these cues would ask, as the lines say it. */
const mix = (cues, sends, { table, choice, side } = {}) => mixesOf([list], facts(cues, table, side), () => choice, [sends].flat()).map((m) => m.text);
const SPLIT = 'Topic has Harbour, Score has Old Town.';

test('two cues of a list that hold different rows are a mix, whichever of them is sent', () => {
  const cues = [cue('topic', HARBOUR), cue('score', OLD)];
  assert.deepEqual(mix(cues, 'topic'), [SPLIT]);
  assert.deepEqual(mix(cues, 'score'), [SPLIT]);
  assert.deepEqual(mix(cues, ['topic', 'score']), [SPLIT], 'a folder takes both');
  assert.deepEqual(mix(cues, 'other'), [], 'a cue of no list');
  assert.deepEqual(mix([cue('topic', HARBOUR), cue('score', HARBOUR)], 'topic'), []);
  assert.deepEqual(mix([cue('topic', HARBOUR)], 'topic'), []);
  assert.deepEqual(mix(cues, 'topic', { table: null }), [], 'the table is gone');
});

test('only a mix that the press itself makes', () => {
  // The two others differ, and a cue that says nothing of a row is sent.
  const cues = [cue('topic', HARBOUR), cue('score', OLD), cue('map', { f0: 'Somewhere', f1: '1' })];
  assert.deepEqual(mix(cues, 'map'), []);
  assert.deepEqual(mix([...cues.slice(0, 2), cue('map', CASTLE)], 'map'), ['Topic has Harbour, Map has Castle.']);
});

test('counting, a name put right by hand, equal rows and empty cues never ask', () => {
  assert.deepEqual(mix([cue('topic', HARBOUR), cue('score', { ...HARBOUR, f1: '67' })], 'score'), [], 'a figure of another row');
  assert.deepEqual(mix([cue('topic', HARBOUR), cue('score', { f0: 'Harbor', f1: '41' })], 'score'), []);
  assert.deepEqual(mix([cue('topic', HARBOUR), cue('score', { f0: '', f1: '' })], 'score'), []);
  assert.deepEqual(mix([cue('topic', HARBOUR), cue('score', {})], 'score'), []);
  const twins = tableOf(['North', '1', 'Reds'], ['North', '2', 'Blues']);
  assert.deepEqual(mix([cue('topic', { f0: 'North', f1: '1' }), cue('score', { f0: 'North', f1: '2' })], 'score', { table: twins }), []);
  // A number that no press moves is a figure too.
  assert.deepEqual(mix([cue('topic', HARBOUR), cue('score', { f1: '67' }, { fields: [VOTES], figures: new Set() })], 'score'), []);
  assert.deepEqual(mix([cue('topic', HARBOUR), cue('score', { f0: 'Old Town' }, { typed: true })], 'score'), []);
  assert.deepEqual(mix([cue('topic', HARBOUR), cue('score', OLD, { others: { f0: 'districts.name' } })], 'score'), [], 'its name is connected');
});

test('a cue without the name counts by what it shows', () => {
  const party = (text) => cue('score', { f2: text }, { fields: [PARTY] });
  assert.deepEqual(mix([cue('topic', HARBOUR), party('Reds')], 'score'), [], 'one of the two rows');
  assert.deepEqual(mix([cue('topic', HARBOUR), party('Blues')], 'score'), ['Topic has Harbour, Score has Castle.']);
  assert.deepEqual(mix([cue('topic', CASTLE), party('Reds')], 'score'), ['Topic has Castle, Score has another row.'], 'two rows fit');
});

test('another graphic on air counts with what it was last sent', () => {
  assert.deepEqual(mix([up('topic', HARBOUR, OLD), cue('score', HARBOUR)], 'score'), ['Topic has Old Town on air, Score has Harbour.']);
  assert.deepEqual(mix([up('topic', HARBOUR, OLD), cue('score', OLD)], 'score'), [], 'as it is on air');
  assert.deepEqual(mix([up('topic', HARBOUR, null), cue('score', OLD)], 'score'), [], 'nobody knows what it shows');
});

test('what the press replaces is no longer on air after it', () => {
  // Two cues of one graphic, or of two on one layer: the first still shows Old Town, and goes as the second comes.
  const cues = [up('topic', HARBOUR, OLD), cue('score', HARBOUR)];
  const ask = (now, replaced) => mixesOf([list], facts(now), () => undefined, ['score'], new Set(replaced)).map((m) => m.text);
  assert.deepEqual(ask(cues, ['score', 'topic']), []);
  assert.deepEqual(ask(cues, ['score']), ['Topic has Old Town on air, Score has Harbour.']);
  assert.deepEqual(ask([up('topic', OLD, HARBOUR), cue('score', HARBOUR)], ['topic']), ['Topic has Old Town, Score has Harbour.'], 'its next Take would');
});

test('the next district is taken graphic by graphic where this page chose it', () => {
  const choice = (...ids) => ({ was: new Map(), aired: new Map(), wrote: new Map(ids.map((id) => [id, HARBOUR])) });
  const cues = [up('topic', HARBOUR, OLD), cue('score', HARBOUR)];
  assert.deepEqual(mix(cues, 'score', { choice: choice('topic', 'score') }), []);
  const counted = [up('topic', HARBOUR, OLD), cue('score', { ...HARBOUR, f1: '44' })];
  assert.deepEqual(mix(counted, 'score', { choice: choice('topic', 'score') }), [], 'counted since');
  const named = [up('topic', HARBOUR, OLD), cue('score', { f0: 'Harbor', f1: '41' }), cue('map', HARBOUR)];
  assert.deepEqual(mix(named, 'map', { choice: choice('topic', 'score', 'map') }), [], 'a name put right since');
  // Another computer, or a *Load row*, moved one of them since.
  assert.deepEqual(mix([cue('topic', HARBOUR), cue('score', OLD)], 'score', { choice: choice('topic', 'score') }), [SPLIT]);
  assert.deepEqual(mix([up('topic', CASTLE, CASTLE), cue('score', CASTLE), up('map', CASTLE, OLD)], 'score', { choice: choice('topic', 'score', 'map') }), ['Score has Castle, Map has Old Town on air.']);
});

test('a Re-take and an Update ask only where they change a text on air', () => {
  assert.deepEqual(mix([cue('topic', HARBOUR), up('score', OLD)], 'score'), [], 'the same again');
  assert.deepEqual(mix([cue('topic', HARBOUR), up('score', { ...OLD, f1: '99' }, OLD)], 'score'), [], 'a figure');
  assert.deepEqual(mix([up('topic', HARBOUR), up('score', OLD, HARBOUR)], 'score'), ['Topic has Harbour on air, Score has Old Town.']);
  assert.deepEqual(mix([up('topic', HARBOUR), up('score', OLD, null)], 'score'), ['Topic has Harbour on air, Score has Old Town.'], 'nobody knows what it shows');
});

test('a list for one side is judged for its side', () => {
  const sides = [{ key: 'a', label: 'Name A' }, { key: 'b', label: 'Name B' }];
  const board = (id, a, b) => cue(id, { a, b }, { fields: sides, figures: new Set() });
  const cues = [board('topic', 'Harbour', 'Old Town'), board('score', 'Harbour', 'Castle')];
  assert.deepEqual(mix(cues, 'score', { side: 'A' }), []);
  assert.deepEqual(mix(cues, 'score', { side: 'B' }), ['Topic has Old Town, Score has Castle.']);
});

/** A page with one list, pressed as a person presses it. */
function page(cues) {
  const asks = createMixAsks();
  const at = { standing: null, cues, now: 0 };
  const io = () => ({
    show: 's', standing: at.standing, set: (ask) => { at.standing = ask; }, alone: () => {},
    named: (ids) => mixesOf([list], facts(at.cues), () => undefined, ids).filter((m) => asks.unanswered(m.list, m.held)).map((m) => ({ cueId: m.list, name: m.held })),
  });
  const press = (id, later = 1000) => {
    at.now += later;
    const did = asks.press(io(), { kind: 'take', id, cueIds: [id] }, at.now);
    if (at.standing) asks.drew(at.now);
    return did;
  };
  const read = (next) => { at.cues = next; asks.settle(() => facts(at.cues)()); };
  return { press, read, asks, io, at };
}
const split = () => [cue('topic', HARBOUR), cue('score', OLD)];

test('a press asks once and the second one goes; a double click is no answer', () => {
  const p = page(split());
  assert.equal(p.press('topic'), 'held');
  assert.equal(p.press('topic', 200), 'held', 'a double click');
  assert.equal(p.press('topic'), 'yes');
  assert.equal(p.at.standing, null);
  // The yes is to the list, so the other graphic goes at once, and what differs on purpose asks once.
  assert.equal(p.press('score'), 'go');
  assert.equal(p.press('topic'), 'go');
});

test('Take in the line is the same yes', () => {
  const p = page(split());
  p.press('score');
  assert.deepEqual(p.asks.answer(p.io(), { what: 'Score', takes: ['score'], refused: null }), { send: true, note: null });
  assert.equal(p.press('score'), 'go');
});

test('a yes ends with the rows it was about', () => {
  const yes = () => { const p = page(split()); p.press('topic'); p.press('topic'); return p; };
  const counted = yes();
  counted.read([cue('topic', HARBOUR), cue('score', { ...OLD, f1: '70' })]);
  assert.equal(counted.press('score'), 'go', 'a count changes no row');
  const other = yes();
  other.read([cue('topic', HARBOUR), cue('score', CASTLE)]);
  assert.equal(other.press('score'), 'held', 'another row');
  const whole = yes();
  whole.read([cue('topic', HARBOUR), cue('score', HARBOUR)]);
  assert.equal(whole.press('score'), 'go');
  whole.read(split());
  assert.equal(whole.press('score'), 'held', 'apart again');
  const onAir = yes();
  onAir.read([up('topic', HARBOUR), cue('score', OLD)]);
  assert.equal(onAir.press('score'), 'go', 'the first of them is up');
  const gone = yes();
  gone.asks.settle(() => null);
  assert.equal(gone.press('score'), 'held');
});

/** A page whose press is held by the gate, and what it sends. */
function gated(cues) {
  const gate = createMixGate();
  const sent = [];
  const notes = [];
  const now = { ask: null, cues, folders: ['f'], edited: null, quiet: false, show: 's', passed: null, at: 0 };
  const io = () => {
    const known = {
      show: now.show, edited: now.edited, quiet: now.quiet, folder: (id) => now.folders.includes(id),
      up: (id) => now.cues.find((c) => c.id === id)?.live ?? null,
      named: (ids) => mixesOf([list], facts(now.cues), () => undefined, ids).filter((m) => gate.unanswered(m.list, m.held)).map((m) => ({ cueId: m.list, name: m.held })),
    };
    now.ask = gate.stands(now.ask, known);
    return { ...known, standing: now.ask, set: (ask) => { now.ask = ask; }, alone: () => {}, passed: () => now.passed };
  };
  const drawn = (did) => { if (now.ask) gate.drew(now.at); return did; };
  return {
    now, sent, notes, stands: () => io().standing !== null,
    press: (kind, id, { later = 1000, again, cueIds = [id] } = {}) => { now.at += later; return drawn(gate.press(io(), { kind, id, cueIds }, now.at, again)); },
    update: (later = 1000) => { now.at += later; return drawn(gate.update(io(), now.at)); },
    answer: (extra = {}, first = createFirstAsks()) => {
      const here = io();
      const ask = here.standing;
      const cue = now.cues.find((c) => c.id === ask?.id);
      const firstIo = { show: 's', cue: (id) => now.cues.find((c) => c.id === id), up: (c) => c.live, seen: (c) => c.values, hold: () => false, set: () => {}, note: (text) => notes.push(text), alone: () => {} };
      answerHeld(ask && { kind: ask.kind, what: cue?.label ?? ask.id, takes: ask.cueIds, refused: () => null, target: { kind: 'take', id: ask.id, cueIds: ask.cueIds }, run: () => (ask.again ?? (() => sent.push(`${ask.kind} ${ask.id}`)))(), ...extra }, (so) => gate.answer(here, so), first, firstIo, ask?.first ?? null);
      return sent;
    },
  };
}

test('the question ends with its cue, its folder, its show, or a press that is no longer the same', () => {
  const ends = (change, kind = 'take', id = 'topic', from = split()) => {
    const p = gated(from);
    if (kind === 'update') p.now.edited = id;
    assert.equal(kind === 'update' ? p.update() : p.press(kind, id, { cueIds: ['topic'] }), 'held');
    assert.equal(p.stands(), true);
    change(p.now);
    assert.equal(p.stands(), false);
    assert.deepEqual(p.answer(), [], 'an ended question sends nothing');
  };
  const onAir = () => [up('topic', HARBOUR, OLD), up('score', OLD)];
  ends((now) => { now.cues = [cue('score', OLD)]; });
  ends((now) => { now.cues = [up('topic', HARBOUR), cue('score', OLD)]; });
  ends((now) => { now.cues = [cue('topic', HARBOUR), up('score', OLD)]; }, 'retake', 'topic', onAir());
  ends((now) => { now.cues = [cue('topic', OLD), cue('score', OLD)]; });
  ends((now) => { now.show = 'other'; });
  ends((now) => { now.quiet = true; });
  ends((now) => { now.folders = []; }, 'folder', 'f');
  ends((now) => { now.edited = 'score'; }, 'update', 'topic', onAir());
  ends((now) => { now.edited = null; }, 'update', 'topic', onAir());
});

test('a yes sends the press that was held, once', () => {
  const p = gated(split());
  p.press('play', 'topic');
  assert.deepEqual(p.answer(), ['play topic']);
  assert.deepEqual(p.answer(), ['play topic'], 'no question, nothing more');
  const refused = gated(split());
  refused.press('take', 'topic');
  assert.deepEqual(refused.answer({ refused: () => 'its clip is missing.' }), []);
  assert.deepEqual(refused.notes, ['Take was not sent: its clip is missing.']);
  const gone = gated(split());
  gone.press('folder', 'f', { cueIds: ['topic'] });
  assert.deepEqual(gone.answer({ what: 'Opening', takes: ['score'] }), []);
  assert.match(gone.notes[0], /^Take was not sent: Opening has changed/);
});

test('an Update asks for the cue it sends, and goes on as the same Update', () => {
  const onAir = () => [up('topic', HARBOUR, OLD), up('score', OLD)];
  const idle = gated(onAir());
  assert.equal(idle.update(), 'go', 'no cue that is up is edited');
  const own = gated(onAir());
  own.now.edited = 'topic';
  assert.equal(own.update(), 'held');
  assert.equal(own.update(200), 'held', 'too early to answer');
  assert.equal(own.stands(), true);
  assert.deepEqual(own.answer({ refused: () => 'it is on air.' }), ['update topic'], 'what refuses a Take is not asked');
  assert.equal(own.update(), 'go');
  // The phone's button names its own cue, whatever the page edits.
  const phone = gated(onAir());
  phone.now.edited = 'score';
  assert.equal(phone.press('update', 'topic', { again: () => phone.sent.push('phone') }), 'held');
  phone.now.edited = null;
  assert.deepEqual(phone.answer(), ['phone']);
});

test('a cue that asked first is not asked about again', () => {
  const passed = [];
  const first = { resume: (io, key, target, run) => { passed.push(key); run(); } };
  const p = gated(split());
  p.now.passed = 'its key';
  p.press('take', 'topic');
  p.now.passed = null;
  const own = p.now.ask;
  assert.equal(p.press('take', 'topic', { later: 200 }), 'held');
  assert.equal(p.now.ask, own, 'a press too early leaves what the question holds');
  assert.deepEqual(p.answer({}, first), ['take topic']);
  assert.deepEqual(passed, ['its key']);
});

test('a question whose rows change while it is answered asks again about the same held press', () => {
  const p = gated([up('topic', HARBOUR, OLD), up('score', OLD)]);
  p.now.passed = 'its key';
  p.press('update', 'topic', { again: () => p.sent.push('phone') });
  const asked = p.now.ask;
  p.now.passed = null;
  // The page reads the new rows only as the answer is judged.
  const rows = [up('topic', CASTLE, OLD), up('score', OLD)];
  assert.deepEqual(p.answer({ get takes() { p.now.cues = rows; return asked.cueIds; } }), []);
  const { up: wasUp, first, again } = p.now.ask;
  assert.deepEqual([wasUp, first, again], [true, 'its key', asked.again]);
  assert.notEqual(p.now.ask.named[0].name, asked.named[0].name);
  assert.deepEqual(p.answer(), ['phone']);
});

test('a Re-take and an Update are not refused as a Take, and an Update never asks first', () => {
  const resumed = [];
  const first = { resume: (io, key, target, run) => { resumed.push(target.id); run(); } };
  const sends = (kind) => {
    const p = gated([up('topic', HARBOUR, OLD), up('score', OLD)]);
    p.now.edited = 'topic';
    p.press(kind, 'topic');
    return p.answer({ refused: () => 'it is on air.' }, first);
  };
  assert.deepEqual(sends('retake'), ['retake topic']);
  assert.deepEqual(resumed, ['topic']);
  assert.deepEqual(sends('update'), ['update topic']);
  assert.deepEqual(resumed, ['topic']);
});
