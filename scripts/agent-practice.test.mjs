// guards: src/control/agentPractice.ts, src/control/agentOperate.ts, src/control/practiceList.ts
//
// AN AGENT IN A PRACTICE (docs/work-specs/practice-run/spec.md Q16 to Q18): it plays every cue and folder by the
// page's own ways, an ordinary page has no such ways and refuses a press made for a practice, and what it
// reads names what is not ready and holds no key. Pure, run here in Node.

import './lib/tsResolve.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { agentState, runAgentPress } = await import('../src/control/agentOperate.ts');
const { practiceDoor } = await import('../src/control/agentPractice.ts');
const { createPracticeList, deviceRow } = await import('../src/control/practiceList.ts');
const { practiceProof } = await import('../src/control/practiceSeal.ts');

const anna = { id: 'c1', sourceId: 'g1', label: 'Anna', values: { f0: 'Anna' } };
const clip = { id: 'c2', sourceId: 'i1', source: 'playout', label: 'Intro', values: {}, folderId: 'f1' };
const board = { id: 'c3', sourceId: 'i2', source: 'ograf', label: 'Board', values: {}, folderId: 'f1' };
const http = { id: 'c4', sourceId: '', source: 'control', label: 'Lights', values: {}, control: { v: 1, kind: 'http', method: 'POST', url: 'http://10.0.0.9/api/go?token=SECRET', body: 'SECRET' } };
const items = { i1: { id: 'i1', kind: 'media', name: 'INTRO', layer: 10 }, i2: { id: 'i2', kind: 'template', adapter: 'ograf', name: 'board', layer: 0 } };
const byOne = { id: 'f1', name: 'Opening', mode: 'manual' };

const REHEARSAL = { air: false, limit: new AbortController().signal };

function rig(over = {}) {
  const calls = [];
  const given = [];
  const on = new Set();
  let at;
  const list = createPracticeList(() => Date.UTC(2026, 11, 25, 12));
  const did = (name, after) => async (what) => { calls.push([name, what?.id]); await after?.(what); return { ok: true, note: '✓ done' }; };
  const ways = {
    folders: [byOne],
    membersOf: () => [clip, board],
    itemOf: (c) => items[c.sourceId] ?? null,
    up: (c) => on.has(c.id),
    stepOf: () => ({ kind: 'take', cueId: 'c2', off: [] }),
    busy: () => false, owes: () => false,
    take: did('take', (c) => on.add(c.id)),
    out: did('out', (c) => on.delete(c.id)),
    server: async (c, verb) => { calls.push([verb, c.id]); return { ok: true, note: '' }; },
    takeFolder: did('takeFolder'), stepFolder: did('stepFolder', () => { at = 'c2'; }), outFolder: did('outFolder', () => on.clear()),
    allOut: did('allOut', () => on.clear()),
    keeps: () => false,
    stepAt: () => at, missed: () => undefined, said: () => '',
    list,
    fixed: () => ['f8'],
    give: (id, values) => { given.push([id, values]); page.cues = page.cues.map((c) => (c.id === id ? { ...c, values: { ...c.values, ...values } } : c)); },
    open: () => ({ locked: ['c4'], files: ['c2'], devices: [{ name: 'Desk', cueId: 'c4' }], outputs: [] }),
    ...over,
  };
  const page = {
    published: false, movedBy: () => '', cues: [anna, clip, board, http], liveCue: {}, aired: {}, typedAired: () => false, boundNow: () => ({}), unread: () => [], fieldsOf: () => null,
    graphicOf: (c) => (c.sourceId === 'g1' ? 'Name' : null), typing: () => false,
    offer: { list: () => ({ graphics: [] }), act: async () => ({ outcome: 'accepted' }) },
    allOutKeeps: new Set(),
    verbs: { takeGraphic: async (c) => { calls.push(['graphic', c.id, c.values.f0]); return { ok: true, note: '' }; } },
    practice: { ...ways, proof: {} },
  };
  const read = () => agentState(page);
  const press = (verb, target = '', extra = {}) => {
    const state = read();
    const rev = [...state.cues, ...(state.practice?.folders ?? [])].find((c) => c.id === target)?.rev;
    return runAgentPress({ n: 1, verb, target, rev, practice: true, ...extra }, () => page, REHEARSAL);
  };
  return { page, press, read, calls, on, list, given };
}

test('Q16: every cue and folder runs by the page\'s own ways, and a graphic as in any rehearsal', async () => {
  const { press, calls } = rig();
  for (const [verb, target] of [['take', 'c1'], ['take', 'c2'], ['retake', 'c2'], ['take', 'c3'], ['update', 'c3'], ['next', 'c3'], ['out', 'c2'], ['take', 'c4'], ['next', 'f1'], ['out', 'f1'], ['all-out', '']]) {
    const r = await press(verb, target);
    assert.equal(r.outcome, 'ran', `${verb} ${target}: ${r.note}`);
  }
  assert.deepEqual(calls.map((c) => c[0]), ['graphic', 'take', 'take', 'take', 'update', 'next', 'out', 'take', 'stepFolder', 'outFolder', 'allOut']);
});

test('Q16: a press that would do something else than it says is refused with a reason', async () => {
  const { page, press, calls, on } = rig();
  on.add('c2');
  const refused = async (verb, target, why, extra) => {
    const r = await press(verb, target, extra);
    assert.deepEqual([r.outcome, why.test(r.note)], ['refused', true], `${verb} ${target}: ${r.note}`);
  };
  await refused('take', 'c2', /already on/);
  await refused('next', 'c2', /clip has no such press/);
  await refused('out', 'c3', /not on/);
  await refused('retake', 'c4', /only take and out/);
  await refused('take', 'c3', /edited since/, { rev: 'old' });
  await refused('take', 'f1', /edited since/, { rev: 'old' });
  page.practice.stepOf = () => ({ kind: 'top', off: [] });
  await refused('take', 'f1', /last cue/);
  page.practice.folders = [{ ...byOne, mode: 'together' }];
  await refused('take', 'f1', /already on/);
  await refused('next', 'f1', /One by one/);
  page.typing = (id) => id === 'c3';
  await refused('take', 'c3', /typing/);
  await refused('next', 'f1', /typing/);
  page.published = true;
  await refused('take', 'c4', /published/);
  assert.deepEqual(calls, []);
});

test('Q17, R6: an ordinary page has none of these ways and refuses every press made for a practice', async () => {
  assert.equal(practiceProof(), null, 'no seal held here');
  assert.deepEqual(practiceDoor(practiceProof(), () => assert.fail('the ways are not even made')), {});
  const { page, calls } = rig();
  delete page.practice;
  const state = agentState(page);
  assert.equal(state.practice, undefined);
  assert.equal(state.cues.find((c) => c.id === 'c4').rev, undefined);
  for (const [verb, target] of [['take', 'c1'], ['take', 'c2'], ['take', 'c4'], ['out', 'f1'], ['all-out', '']]) {
    const r = await runAgentPress({ n: 1, verb, target, practice: true }, () => page, REHEARSAL);
    assert.deepEqual([r.outcome, /made for a practice/.test(r.note)], ['refused', true]);
  }
  // Nor one that does not say so.
  assert.match((await runAgentPress({ n: 1, verb: 'take', target: 'c4' }, () => page, REHEARSAL)).note, /graphics only/);
  assert.deepEqual(calls, []);
});

test('what a folder or All out could not do is in the answer', async () => {
  const { page, press, list, on } = rig();
  page.practice.stepFolder = async () => { list.add({ cueIds: ['c2'], cue: 'Intro', to: '', what: '', refused: 'no file.', notes: [] }); };
  assert.deepEqual(await press('next', 'f1'), { n: 1, outcome: 'refused', note: 'Intro: no file.', label: 'Opening' });
  on.add('c3');
  page.practice.allOut = async () => { setTimeout(() => on.delete('c3'), 150); };
  assert.equal((await press('all-out')).outcome, 'ran', 'a server that clears beside the rest is waited for');
  on.add('c3');
  page.practice.allOut = async () => {};
  assert.deepEqual(await press('all-out'), { n: 1, outcome: 'failed', note: 'Still on: Board', label: '' });
});

test('a practice that tries a locked cue says that the show itself would refuse the press', async () => {
  const { page, press, list } = rig();
  const locked = () => list.add({ cueIds: ['c4'], cue: 'Lights', to: 'Desk', what: '/go', notes: ['Locked in the show'] });
  page.practice.take = async () => { locked(); return { ok: true, note: '✓ Lights: OSC tried on Desk.' }; };
  assert.deepEqual(await press('take', 'c4'), { n: 1, outcome: 'ran', note: 'Lights: OSC tried on Desk. Outside a practice this press is refused until a person tests or allows Lights.', label: 'Lights' });
  page.practice.folders = [{ ...byOne, mode: 'together' }];
  page.practice.takeFolder = async () => locked();
  assert.equal((await press('take', 'f1')).note, 'Outside a practice this press is refused until a person tests or allows Lights.');
});

test('a folder press whose graphic was not taken says so, though no row of the list does', async () => {
  const { page, press, on } = rig();
  const ways = page.practice;
  ways.membersOf = () => [anna, clip];
  ways.stepOf = () => ({ kind: 'take', cueId: 'c1', off: [] });
  ways.stepFolder = async () => {};
  ways.said = () => 'Anna shares a layer with a graphic of another scene.';
  assert.deepEqual(await press('next', 'f1'), { n: 1, outcome: 'failed', note: 'Anna shares a layer with a graphic of another scene.', label: 'Opening' });
  // Taken: the folder stands at it and it is up.
  ways.stepAt = () => 'c1';
  assert.equal((await press('next', 'f1')).outcome, 'failed', 'it stands there, and nothing is up');
  ways.stepFolder = async () => { on.add('c1'); };
  assert.deepEqual(await press('next', 'f1'), { n: 1, outcome: 'ran', note: 'It took Anna.', label: 'Opening' });
  on.clear();
  ways.folders = [{ ...byOne, mode: 'together' }];
  ways.takeFolder = async () => { on.add('c2'); };
  ways.missed = (c) => (c.id === 'c1' ? 'Anna has no output.' : undefined);
  assert.deepEqual(await press('take', 'f1'), { n: 1, outcome: 'failed', note: 'Anna has no output.', label: 'Opening' });
});

test('Q18: it reads the newest rows, what is not ready by name, and which cues are untried', () => {
  const { read, list } = rig();
  for (let i = 0; i < 60; i += 1) list.add({ cueIds: ['c2'], cue: `Row ${i}`, to: 'CasparCG', what: 'Play INTRO', notes: [] });
  const { practice } = read();
  assert.deepEqual([practice.rows.length, practice.rows[0].cue, practice.rows.at(-1).cue], [50, 'Row 10', 'Row 59']);
  assert.deepEqual(practice.open, ['Lights is locked until a person tests or allows it', 'Intro has no file', 'Desk has no address']);
  assert.deepEqual(practice.untried, ['c1', 'c3', 'c4']);
  assert.deepEqual(practice.folders.map((f) => [f.label, f.mode, f.next, f.cues]), [['Opening', 'manual', 'c2', ['c2', 'c3']]]);
});

test('Q18: of an HTTP request the agent reads the method and the host, never its path, query or body', () => {
  const { page, read, list } = rig();
  list.add(deviceRow(http, 'take', undefined, false, { ok: true, note: '' }));
  assert.match(list.rows.get()[0].to, /SECRET/, 'the person still reads all of it on the page');
  const state = read();
  assert.deepEqual([state.practice.rows[0].to, state.practice.rows[0].what], ['10.0.0.9', 'POST']);
  assert.doesNotMatch(JSON.stringify(state), /SECRET|api\/go/);
  assert.ok(page);
});

test('a long list stays inside what the database takes, the newest rows first', () => {
  const { read, list } = rig();
  for (let i = 0; i < 80; i += 1) list.add({ cueIds: [], cue: '中'.repeat(400), to: '中'.repeat(400), what: '中'.repeat(400), notes: [`${i}`] });
  const { practice } = read();
  assert.ok(practice.rows.length > 5 && practice.rows.at(-1).notes[0] === '79');
  assert.ok(new TextEncoder().encode(JSON.stringify(practice)).length < 50_000);
});

// ── Q19: values with a press ─────────────────────────────────────────────────────────────────────

const FIELDS = [
  { key: 'f0', label: 'Name', kind: 'text' }, { key: 'f1', label: 'Points', kind: 'number' }, { key: 'f2', label: 'Out', kind: 'toggle' },
  { key: 'f3', label: 'Side', kind: 'select', options: [{ value: 'home' }, { value: 'away' }] }, { key: 'f4', label: 'Logo', kind: 'image' }, { key: 'f5', label: 'Shade', kind: 'color' }, { key: 'f8', label: 'Score', kind: 'number' },
];
const giving = (over) => {
  const r = rig(over);
  r.page.fieldsOf = () => FIELDS;
  return r;
};

test('Q19: a value given with a take is in the cue before the graphic goes up, and the state says that the page takes them', async () => {
  const { press, given, calls, read } = giving();
  assert.equal(read().practice.values, true);
  assert.deepEqual(await press('take', 'c1', { values: { f0: 'Nalle', f1: '38,42', f3: 'home', f5: '#0b6e6e' } }), { n: 1, outcome: 'ran', note: '', label: 'Anna' });
  assert.deepEqual(given, [['c1', { f0: 'Nalle', f1: '38.42', f3: 'home', f5: '#0b6e6e' }]]);
  assert.deepEqual(calls, [['graphic', 'c1', 'Nalle']]);
});

test('Q19: what cannot be given is refused before anything is written, and no refusal quotes a value', async () => {
  const { page, press, given, calls } = giving();
  for (const [values, why] of [
    [{ f0: 'SECRET', f9: 'SECRET' }, /no such field.*f0, f1/], [{ f0: 'SECRET', f8: '1' }, /f8 comes from/], [{ f1: 'SECRET' }, /number/], [{ f2: 'SECRET' }, /switch/],
    [{ f3: 'SECRET' }, /home, away/], [{ f4: 'SECRET' }, /picture/], [{ f5: 'SECRET' }, /colour/], [{ f0: 7 }, /cannot hold/], [{}, /not ones/], ['SECRET', /not ones/], [null, /not ones/],
  ]) {
    const r = await press('take', 'c1', { values });
    assert.equal(r.outcome, 'refused');
    assert.match(r.note, why);
    assert.doesNotMatch(r.note, /SECRET/);
  }
  const values = { f0: 'Nalle' };
  for (const [verb, target] of [['next', 'c1'], ['out', 'c1'], ['all-out', ''], ['action', 'Name'], ['take', 'f1'], ['take', 'c2'], ['take', 'c4']]) assert.equal((await press(verb, target, { values })).outcome, 'refused', `${verb} ${target}`);
  assert.match((await press('take', 'c1', { values, rev: 'old' })).note, /edited since/);
  assert.match((await press('update', 'c1', { values })).note, /not on/);
  page.typing = () => true;
  assert.match((await press('take', 'c1', { values })).note, /typing/);
  assert.deepEqual([given, calls], [[], []]);
});

test('Q19: only a practice takes values, from a press made for one, and never a page on air', async () => {
  const { page, press, given, calls } = giving();
  const values = { f0: 'Nalle' };
  assert.match((await press('take', 'c1', { values, practice: undefined })).note, /only in a practice/);
  const { practice } = page;
  delete page.practice;
  assert.match((await press('take', 'c1', { values })).note, /only in a practice/);
  page.practice = practice;
  page.published = true;
  const onAir = await runAgentPress({ n: 1, verb: 'take', target: 'c1', values, practice: true }, () => page, { ...REHEARSAL, air: true });
  assert.match(onAir.note, /only in a practice/);
  assert.deepEqual([given, calls], [[], []]);
});

test('Q19: a Stop, typing or an edit while the page draws the values wins over the press', async () => {
  const meanwhile = async (change) => {
    const stop = new AbortController();
    const r = giving({ give: (id, values) => { setTimeout(() => {
      r.page.cues = r.page.cues.map((c) => (c.id === id ? { ...c, values: { ...c.values, ...values } } : c));
      change(r.page, stop);
    }, 30); } });
    const rev = r.read().cues[0].rev;
    const done = await runAgentPress({ n: 1, verb: 'take', target: 'c1', rev, values: { f0: 'Nalle' }, practice: true }, () => r.page, { air: false, limit: stop.signal });
    return [done.outcome, done.note, r.calls];
  };
  const said = 'The values stay in the cue until the practice ends.';
  assert.deepEqual(await meanwhile(() => {}), ['ran', '', [['graphic', 'c1', 'Nalle']]]);
  assert.deepEqual(await meanwhile((_, stop) => stop.abort()), ['refused', `It was stopped before it was pressed. ${said}`, []]);
  assert.deepEqual(await meanwhile((page) => { page.typing = () => true; }), ['refused', `Somebody is typing in this cue. ${said}`, []]);
  assert.deepEqual(await meanwhile((page) => { page.cues = page.cues.map((c) => ({ ...c, values: { ...c.values, f1: '9' } })); }), ['refused', `The cue was edited since you read it. Read it again. ${said}`, []]);
  assert.deepEqual(await meanwhile((page) => { delete page.practice; }), ['refused', 'The practice has ended.', []]);
});

test('Q19: a page that never shows the values is not pressed, and one drawn late in a covered window is', async () => {
  const never = giving({ give: () => {} });
  const r = await never.press('take', 'c1', { values: { f0: 'Nalle' } });
  assert.match(r.note, /did not show the values in time/);
  assert.deepEqual(never.calls, []);
  // One timer that comes long after the limit finds the cue drawn.
  const late = giving({ give: (id, values) => {
    const real = Date.now;
    setTimeout(() => { late.page.cues = late.page.cues.map((c) => (c.id === id ? { ...c, values: { ...c.values, ...values } } : c)); const at = real() + 5_000; Date.now = () => at; }, 1);
    setTimeout(() => { Date.now = real; }, 200);
  } });
  assert.equal((await late.press('take', 'c1', { values: { f0: 'Nalle' } })).outcome, 'ran');
});

test('a cue outside the folder\'s order: up, it does not stop the folder\'s take, and out reaches it; with only such cues there is no take', async () => {
  const goal = { ...board, id: 'c9', onlyPressed: true };
  const { press, on, calls, page } = rig({ folders: [{ ...byOne, mode: 'together' }], membersOf: () => [clip, goal], stepOf: () => null });
  on.add('c9');
  assert.equal((await press('take', 'f1')).outcome, 'ran');
  assert.equal((await press('out', 'f1')).outcome, 'ran');
  assert.deepEqual(calls.map(([name]) => name), ['takeFolder', 'outFolder']);
  page.practice.membersOf = () => [goal];
  const alone = await press('take', 'f1');
  assert.deepEqual([alone.outcome, alone.note], ['refused', 'Its cues go up only when they are pressed.'], 'in a practice nothing goes on air');
});

test('a cue that asks first is a person\'s to take: the agent is refused, on the cue and on a folder with it, and its out goes', async () => {
  const locked = { ...clip, askFirst: true };
  const { press, on, calls, page } = rig({ folders: [{ ...byOne, mode: 'together' }], membersOf: () => [locked], stepOf: () => null });
  page.cues = page.cues.map((c) => (c.id === clip.id ? locked : c));
  for (const [verb, id] of [['take', clip.id], ['retake', clip.id], ['take', 'f1']]) {
    const done = await press(verb, id);
    assert.deepEqual([done.outcome, done.note], ['refused', 'A person takes this cue.'], `${verb} ${id}`);
  }
  assert.equal(calls.length, 0);
  on.add(clip.id);
  assert.equal((await press('out', clip.id)).outcome, 'ran');
});
