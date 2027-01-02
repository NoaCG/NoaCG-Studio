// guards: src/control/agentOperate.ts, src/control/agentSession.ts, src/model/controlCue.ts, src/backend/agentPass.ts
//
// AN AGENT'S PRESS ON THE PRODUCTION PAGE (docs/work-specs/agent-operation/spec.md AC-3, AC-4, AC-5):
// what may run, that nothing but a graphic of an unpublished production is ever touched, that an old
// view is refused, and that nothing starts after Stop. Pure, run here in Node.

import './lib/tsResolve.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { agentState, cueRevision, runAgentPress } = await import('../src/control/agentOperate.ts');
const { createAgentSession, LATE_MS, LOOK_MS, PRESS_MS, practicePageId } = await import('../src/control/agentSession.ts');
const { readRecord } = await import('../src/backend/agentPass.ts');

// ── The judgement ───────────────────────────────────────────────────────────────────────────────

const anna = { id: 'c1', sourceId: 'g1', label: 'Anna', values: { f0: 'Anna' } };
const ben = { id: 'c2', sourceId: 'g1', label: 'Ben', values: { f0: 'Ben' }, auto: { after: 5, then: 'out-next' } };
const clip = { id: 'c3', sourceId: 'i1', source: 'playout', label: 'Intro', values: {} };
const place = { id: 'c4', sourceId: 'i2', source: 'ograf', label: 'Place', values: {} };
const device = { id: 'c5', sourceId: '', source: 'control', label: 'Lights', values: {}, control: { v: 1, kind: 'osc' } };
const goal = { id: 'event:goal', kind: 'event', label: 'Goal', place: 'pinned', args: null, allowed: true, invocable: true };
const pick = { ...goal, id: 'event:pick', label: 'Pick', args: { path: '', type: 'object', closed: true, properties: [{ key: 'option', required: true, node: { path: 'option', type: 'string', enum: ['a', 'b'] } }] }, options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] };
const barred = { ...goal, id: 'event:undo', label: 'Undo', allowed: false, note: 'Undo cannot fire now' };

function rig(over = {}) {
  const calls = [];
  const ok = (name) => async (...args) => {
    calls.push([name, ...args.map((a) => a?.id ?? a?.airCue?.id ?? a?.cap?.id ?? a)]);
    return name === 'update' || name === 'next' || name === 'act' ? { outcome: 'accepted' } : { ok: true, note: '' };
  };
  const page = {
    published: false,
    movedBy: () => 'x0',
    cues: [anna, ben, clip, place, device],
    liveCue: {},
    graphicOf: (c) => (c.sourceId === 'g1' ? 'Name' : null),
    typing: () => false,
    offer: { list: () => ({ graphics: page.liveCue.Name ? [{ graphic: 'Name', pinned: false, live: page.liveCue.Name, cue: 'x', caps: [goal, pick, barred] }] : [] }), act: ok('act') },
    allOutKeeps: new Set(),
    endAsks: () => { page.askedAt = calls.length; },
    aired: {},
    typedAired: () => false, boundNow: () => ({}), unread: () => [],
    fieldsOf: (name) => (name === 'Name' ? [{ key: 'f0', label: 'Full name' }] : null),
    verbs: { allOutPressed: () => { page.pressedAt = calls.length; return 7; }, takeGraphic: ok('take'), outGraphic: (graphic, _say, made) => { (page.made ??= []).push(made); return ok('out')(graphic); }, update: ok('update'), next: ok('next'), under: (limit, run) => { page.limited = limit; return run(); } },
    ...over,
  };
  const pass = { air: false, limit: new AbortController().signal };
  const press = (verb, target = '', extra = {}) => runAgentPress({ n: 1, verb, target, ...extra }, () => page, pass);
  return { page, press, calls, pass };
}

/** The same page of a published production, with a pass for air. */
function onAir(over = {}) {
  const r = rig({ published: true, ...over });
  const up = new AbortController();
  Object.assign(r.pass, { air: true, limit: up.signal });
  const moved = { Name: 'x0' };
  const now = { known: true, output: true, sending: false, stops: 0, allOut: [] };
  r.page.movedBy = (graphic) => moved[graphic];
  r.page.air = { known: () => now.known, output: () => now.output, sending: () => now.sending, stops: () => now.stops, allOut: () => now.allOut };
  return { ...r, now, moved, giveUp: () => up.abort() };
}

test('take, retake, update, next and out reach the graphic verbs, direct, and say the cue', async () => {
  const { page, press, calls } = rig();
  assert.deepEqual(await press('take', 'c1', { rev: cueRevision(anna) }), { n: 1, outcome: 'ran', note: '', label: 'Anna' });
  page.liveCue = { Name: 'c1' };
  for (const verb of ['retake', 'update']) assert.equal((await press(verb, 'c1', { rev: cueRevision(anna) })).outcome, 'ran');
  for (const verb of ['next', 'out']) assert.equal((await press(verb, 'c1')).outcome, 'ran');
  // Direct (the third argument): a timed cue goes off by itself and never starts the one after it.
  assert.deepEqual(calls, [['take', 'c1', 'Take', true], ['take', 'c1', 'Re-take', true], ['update', 'c1'], ['next', 'c1'], ['out', 'Name']]);
});

test('a Take of our own sample name is not held, and its answer says what aired (#5073)', async () => {
  const { press, calls } = rig({ sampleOf: (cue) => (cue.id === 'c1' ? 'Alexandra Riva' : null) });
  assert.deepEqual(await press('take', 'c1', { rev: cueRevision(anna) }), { n: 1, outcome: 'ran', note: 'On air with our sample name, “Alexandra Riva”.', label: 'Anna' });
  assert.equal(calls.length, 1);
});

test('a cue that would show another row than its list is left to a person, and the note names no row (#5387)', async () => {
  const { page, press, calls } = rig({ mixes: (cue) => cue.id === 'c1' });
  const rev = cueRevision(anna);
  for (const verb of ['take', 'retake', 'update']) {
    page.liveCue = verb === 'take' ? {} : { Name: 'c1' };
    assert.deepEqual(await press(verb, 'c1', { rev }), { n: 1, outcome: 'refused', note: 'It would show another row than the other graphics of its list. A person takes this cue.', label: 'Anna' });
  }
  assert.equal((await press('out', 'c1')).outcome, 'ran');
  assert.deepEqual(calls, [['out', 'Name']]);
});

test('AC-4: every server and device cue is refused by name, and a published production altogether', async () => {
  const { page, press, calls } = rig();
  for (const cue of [clip, place, device]) {
    for (const verb of ['take', 'retake', 'update', 'next', 'out']) {
      const r = await press(verb, cue.id, { rev: cueRevision(cue) });
      assert.equal(r.outcome, 'refused');
      assert.match(r.note, /graphics only/);
    }
  }
  page.published = true;
  page.liveCue = { Name: 'c1' };
  for (const verb of ['take', 'out', 'action', 'all-out']) assert.equal((await press(verb, 'c1', { rev: cueRevision(anna) })).outcome, 'refused');
  assert.deepEqual(calls, []);
});

test('AC-4: All out takes off each graphic that is up, leaves the scene graphics, and calls nothing else', async () => {
  const { page, press, calls } = rig();
  page.liveCue = { Name: 'c1' };
  await press('take', 'c2', { rev: cueRevision(ben) });
  assert.equal(page.askedAt, undefined);
  page.liveCue = {};
  calls.length = 0;
  // A Take that the user holds, or has not said yes to, ends with it, also when nothing is up.
  assert.equal((await press('all-out')).note, 'No graphic was up.');
  assert.equal(page.askedAt, 0);
  page.liveCue = { Name: 'c1', Score: 'c9', Bug: 'c8', Gone: null };
  page.allOutKeeps = new Set(['Bug']);
  assert.equal((await press('all-out')).outcome, 'ran');
  assert.deepEqual(calls, [['out', 'Name'], ['out', 'Score']]);
});

test('AC-5: a cue edited, taken, taken off, being typed in or removed since is refused, and nothing is sent', async () => {
  const { page, press, calls } = rig();
  const rev = cueRevision(anna);
  assert.match((await press('take', 'c1')).note, /Read it again/, 'a press with no revision at all');
  page.cues = [{ ...anna, values: { f0: 'Anne' } }];
  assert.match((await press('take', 'c1', { rev })).note, /Read it again/);
  page.cues = [anna];
  page.typing = (id) => id === 'c1';
  assert.match((await press('take', 'c1', { rev })).note, /typing/);
  page.typing = () => false;
  assert.equal((await press('out', 'c1')).note, 'It is not on.');
  page.liveCue = { Name: 'c1' };
  assert.match((await press('take', 'c1', { rev })).note, /already on/);
  page.liveCue = { Name: 'c2' };
  assert.equal((await press('update', 'c1', { rev })).note, 'It is not on.');
  assert.equal((await press('take', 'nope', { rev })).note, 'That cue is no longer in the rundown.');
  assert.deepEqual(calls, []);
});

test('a label, a note or a folder is not an edit; what the cue would air is', () => {
  const rev = cueRevision(anna);
  assert.equal(cueRevision({ ...anna, label: 'A', note: 'n', folderId: 'f', values: { f0: 'Anna' } }), rev);
  for (const edit of [{ values: { f0: 'B' } }, { adjust: { x: 1 } }, { typed: { v: 1 } }, { selection: { v: 1 } }, { auto: { after: 1 } }, { sourceId: 'g2' }]) {
    assert.notEqual(cueRevision({ ...anna, ...edit }), rev);
  }
});

test('a button that ran names the fields it sent and the empty ones first, never a value (#4894)', async () => {
  const { page, press } = rig();
  page.liveCue = { Name: 'c1' };
  const sending = async (done) => {
    page.offer = { ...page.offer, act: async () => done };
    const { rev } = agentState(page).controls.find((c) => c.id === 'event:goal');
    return press('action', 'Name', { control: 'event:goal', cue: 'c1', rev });
  };
  const said = async (sent) => (await sending({ outcome: 'accepted', sent })).note;
  assert.deepEqual(await sending({ outcome: 'accepted', sent: { f0: ' ' } }), { n: 1, outcome: 'ran', note: 'It sent f0 Full name (empty).', label: 'Name: Goal' });
  assert.equal(await said({ f1: 'Secret', f0: '' }), 'It sent f0 Full name (empty), f1.');
  assert.equal(await said({}), '');
  assert.equal(await said(undefined), '');
  assert.equal(await said({ a: '1', b: '1', c: '1', d: '1', e: '1', f: '' }), 'It sent f (empty), a, b, c and 2 more.');
  page.fieldsOf = () => Array.from({ length: 6 }, (_, i) => ({ key: `f${i}`, label: 'Very long '.repeat(40) }));
  assert.ok((await said(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`f${i}`, ''])))).length <= 300, 'inside what the record keeps');
  // One that did not go says why, and names nothing as sent.
  assert.equal((await sending({ outcome: 'refused', note: 'A later press replaced it.', sent: { f0: '' } })).note, 'A later press replaced it.');
});

test('a control runs for the cue it was read on, with the arguments it declares, and as it was declared', async () => {
  const { page, press, calls } = rig();
  page.liveCue = { Name: 'c1' };
  const of = (id) => agentState(page).controls.find((c) => c.id === id);
  const send = (id, extra = {}) => press('action', 'Name', { control: id, cue: 'c1', rev: of(id)?.rev, ...extra });
  assert.deepEqual(await send('event:goal'), { n: 1, outcome: 'ran', note: '', label: 'Name: Goal' });
  assert.equal((await send('event:pick', { args: { option: 'b' } })).outcome, 'ran');
  assert.equal(calls.length, 2);
  for (const [id, extra] of [['event:pick', { args: { option: 'z' } }], ['event:pick', {}], ['event:goal', { cue: 'c2' }], ['event:goal', { rev: 'old' }], ['event:undo', {}], ['event:none', {}], [null, {}]]) {
    const r = await send(id, extra);
    assert.equal(r.outcome, 'refused', `${id} ${JSON.stringify(extra)}`);
    assert.ok(r.note);
  }
  assert.equal(calls.length, 2);
});

test('what the agent reads names cues, what is on and the controls', () => {
  const { page } = rig();
  page.cues = [anna, ben, clip];
  page.liveCue = { Name: 'c1' };
  const state = agentState(page);
  assert.deepEqual(state.onAir, [{ graphic: 'Name', cue: 'c1', texts: {} }]);
  assert.deepEqual(state.cues.map((c) => [c.label, c.kind ?? c.graphic, !!c.on, !!c.timed]), [['Anna', 'Name', true, false], ['Ben', 'Name', false, true], ['Intro', 'server item', false, false]]);
  assert.deepEqual(state.controls.find((c) => c.id === 'event:pick').options, ['a', 'b']);
  assert.equal(state.controls.find((c) => c.id === 'event:undo').blocked, 'Undo cannot fire now');
});

test('it reads a cue\'s texts as they are now, and what is up as it was last sent', () => {
  const { page } = rig();
  page.cues = [{ ...anna, values: { f0: 'Anna Lind', f9: '' } }, { ...ben, values: { f0: `${'x\n'.repeat(118)}\u{1F600}\n`.repeat(3), f1: 'data:image/png;base64,AAAA' } }, { ...anna, id: 'c6', typed: { v: 1 } }, { ...anna, id: 'c7', selection: { v: 1 } }, clip];
  page.liveCue = { Name: 'c1' };
  page.aired = { Name: { f0: 'Anna Berg' }, Gone: { f0: 'old' } };
  const state = agentState(page);
  assert.deepEqual(state.cues[0].texts, { 'f0 Full name': 'Anna Lind', f9: '' });
  assert.deepEqual(state.onAir, [{ graphic: 'Name', cue: 'c1', texts: { 'f0 Full name': 'Anna Berg' } }]);
  // Short, on one line, and never a file's own bytes.
  assert.match(state.cues[1].texts['f0 Full name'], /^x x .*…$/);
  assert.equal([...state.cues[1].texts['f0 Full name']].length, 120);
  assert.equal(state.cues[1].texts.f1, '(a file)');
  // Typed data or live data airs instead of these, so the state says to look elsewhere.
  assert.deepEqual(state.cues.slice(2).map((c) => [c.texts, c.untold]), [[undefined, 'typed'], [undefined, 'live'], [undefined, undefined]]);
  // A typed Take leaves the plain texts of the cue before it in `aired`.
  page.typedAired = () => true;
  assert.deepEqual(agentState(page).onAir, [{ graphic: 'Name', cue: 'c1', untold: 'typed' }]);
});

test('a cue connected to a sheet reads as what a Take would show, not as the text saved in it', () => {
  const { page } = rig();
  page.cues = [{ ...anna, values: { f0: 'Sample', f1: 'Own' } }];
  const rev = agentState(page).cues[0].rev;
  page.boundNow = (graphic) => (graphic === 'Name' ? { f0: 'From the sheet' } : {});
  const [cue] = agentState(page).cues;
  assert.deepEqual(cue.texts, { 'f0 Full name': 'From the sheet', f1: 'Own' });
  // A sheet that moves does not refuse the agent's next Take.
  assert.equal(cue.rev, rev);
  // Nothing from the sheet yet: a Take is refused, so the saved text is not what would go up.
  page.boundNow = () => ({});
  page.unread = () => ['f0'];
  assert.deepEqual(agentState(page).cues[0].texts, { 'f0 Full name': '(nothing from its source yet)', f1: 'Own' });
});

test('a text cut inside an emoji leaves nothing the database refuses', () => {
  const { page } = rig();
  for (let lead = 110; lead < 125; lead += 1) {
    page.cues = [{ ...anna, values: { f0: `${'a'.repeat(lead)}${'\u{1F600}'.repeat(400)}`, f1: 'a\ud83d' } }];
    const { texts } = agentState(page).cues[0];
    assert.doesNotMatch(Object.values(texts).join(''), /[\ud800-\udfff]/u);
    assert.equal([...texts['f0 Full name']].length, 120);
  }
});

test('a long rundown keeps its state inside what the database takes, with what is up first', () => {
  const { page } = rig();
  const values = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`f${i}`, '\u4e2d'.repeat(500)]));
  page.cues = Array.from({ length: 300 }, (_, i) => ({ ...anna, id: `c${i}`, values }));
  page.liveCue = { Name: 'c299' };
  page.aired = { Name: values };
  const state = agentState(page);
  assert.ok(new TextEncoder().encode(JSON.stringify(state)).length < 262_144);
  assert.ok(state.onAir[0].texts && state.cues[0].texts);
  assert.equal(state.cues[299].untold, 'room');
  assert.ok(state.cues[299].rev, 'it can still be taken');
});

test('a verb that throws, or that nobody answered, is not known', async () => {
  const { page, press } = rig();
  page.verbs.takeGraphic = async () => { throw new Error('x'); };
  assert.equal((await press('take', 'c1', { rev: cueRevision(anna) })).outcome, 'unknown');
  page.verbs.takeGraphic = async () => ({ ok: false, note: 'no answer', uncertain: true });
  assert.equal((await press('take', 'c1', { rev: cueRevision(anna) })).outcome, 'unknown');
});

// ── On air (AC-9) ───────────────────────────────────────────────────────────────────────────────

test('AC-9: on air the graphic verbs run under the limit, and server and device cues stay refused', async () => {
  const { page, press, calls, pass } = onAir();
  assert.equal((await press('take', 'c1', { rev: cueRevision(anna) })).outcome, 'ran');
  assert.equal(page.limited, pass.limit);
  for (const cue of [clip, place, device]) assert.match((await press('take', cue.id, { rev: cueRevision(cue) })).note, /graphics only/);
  assert.deepEqual(calls, [['take', 'c1', 'Take', true]]);
});

test('AC-9: a pass for a rehearsal never presses on air, nor one for air off it', async () => {
  const a = onAir();
  a.pass.air = false;
  assert.equal((await a.press('all-out')).note, 'The production is published.');
  const b = onAir({ published: false });
  assert.equal((await b.press('all-out')).note, 'The production is no longer published.');
  assert.deepEqual([...a.calls, ...b.calls], []);
});

test('AC-9: until the page knows what is on air only Out and All out run, and Out goes to the cue\'s graphic', async () => {
  const { page, press, calls, now } = onAir();
  now.known = false;
  page.liveCue = { Name: 'c1' };
  for (const verb of ['take', 'retake', 'update', 'next', 'action']) assert.match((await press(verb, 'c1', { rev: cueRevision(anna), step: 'x0' })).note, /still reading/);
  assert.deepEqual(calls, []);
  page.liveCue = {};
  assert.equal((await press('out', 'c1')).outcome, 'ran');
  // Nothing known to be up is not nothing up.
  assert.equal((await press('all-out')).outcome, 'unknown');
  now.allOut = ['Name', 'Score'];
  assert.equal((await press('all-out')).outcome, 'ran');
  assert.deepEqual(calls, [['out', 'Name'], ['out', 'Name'], ['out', 'Score']]);
  assert.deepEqual(agentState(page).air, { known: false, output: true });
});

test('AC-9: a press waits for a person\'s that is still being sent, then is refused, and All out does not wait', async () => {
  const { page, press, calls, now } = onAir();
  now.sending = true;
  setTimeout(() => { now.sending = false; page.liveCue = { Name: 'c1' }; }, 150);
  assert.match((await press('take', 'c1', { rev: cueRevision(anna) })).note, /already on/, 'judged on the page as it is after the wait');
  now.sending = true;
  now.allOut = ['Name'];
  assert.equal((await press('all-out')).outcome, 'ran');
  const from = Date.now();
  assert.match((await press('out', 'c1')).note, /still being sent/);
  assert.ok(Date.now() - from < 3_000);
  assert.deepEqual(calls, [['out', 'Name']]);
});

test('AC-9: Next and a control are refused once somebody else moved the graphic', async () => {
  const { page, press, calls, moved } = onAir();
  page.liveCue = { Name: 'c1' };
  const seen = agentState(page);
  const goalSeen = seen.controls.find((c) => c.id === 'event:goal');
  assert.equal(seen.onAir[0].step, 'x0');
  const control = { control: 'event:goal', cue: 'c1', rev: goalSeen.rev };
  assert.equal((await press('next', 'c1', { step: 'x0' })).outcome, 'ran');
  assert.equal((await press('action', 'Name', control)).outcome, 'ran');
  moved.Name = 'x1';
  assert.match((await press('next', 'c1', { step: 'x0' })).note, /Somebody else moved/);
  assert.match((await press('next', 'c1')).note, /have not read Name since it went on/, 'a command that does not say accuses nobody');
  assert.match((await press('action', 'Name', control)).note, /somebody else moved/);
  assert.equal(calls.length, 2);
});

test('AC-9: a press that waited while the user pressed All out never goes up after it', async () => {
  const { press, calls, now } = onAir();
  now.sending = true;
  setTimeout(() => { now.stops += 1; now.sending = false; }, 150);
  assert.match((await press('take', 'c1', { rev: cueRevision(anna) })).note, /pressed All out/);
  assert.deepEqual(calls, []);
});

test('AC-9: a press that waited while the page lost its live link is refused, and an Out still goes', async () => {
  const { page, press, calls, now } = onAir();
  const lose = () => { now.known = true; now.sending = true; setTimeout(() => { now.known = false; now.sending = false; }, 150); };
  lose();
  assert.match((await press('take', 'c1', { rev: cueRevision(anna) })).note, /lost its live link/);
  assert.deepEqual(calls, []);
  page.liveCue = { Name: 'c1' };
  lose();
  assert.equal((await press('out', 'c1')).outcome, 'ran');
  assert.deepEqual(calls, [['out', 'Name']]);
});

test('AC-9: All out of many graphics leaves in the page\'s own waves', async (t) => {
  const { press, calls, now } = onAir();
  now.allOut = Array.from({ length: 26 }, (_, i) => `G${i}`);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pressing = press('all-out');
  await new Promise(setImmediate);
  assert.equal(calls.length, 20);
  t.mock.timers.tick(5_000);
  assert.equal((await pressing).outcome, 'ran');
  assert.equal(calls.length, 26);
});

test('#4862: All out ends the folders of every page in one press with what is up, also with nothing up', async () => {
  const { page, press, calls, now, giveUp } = onAir();
  const ending = { graphics: ['Late'], ends: { of: 'all', id: 'p1' }, missed() {} };
  const asked = [];
  page.air.endFolders = (up) => (asked.push([...up]), ending);
  page.verbs.outAll = async (up, made) => (calls.push([[...up], made === ending]), { ok: true, note: '' });
  assert.deepEqual(await press('all-out').then((r) => [r.outcome, r.note]), ['ran', 'No graphic was up.']);
  now.allOut = ['Name'];
  assert.equal((await press('all-out')).outcome, 'ran');
  assert.deepEqual(calls, [[[], true], [['Name'], true]]);
  assert.deepEqual(asked, [[], ['Name']]);
  page.verbs.outAll = async () => ({ ok: false, note: 'offline' });
  assert.equal((await press('all-out')).outcome, 'failed', 'a message that did not go is not a press that ran');
  page.verbs.outAll = () => new Promise(() => {});
  const waiting = press('all-out');
  await new Promise(setImmediate);
  giveUp();
  assert.equal((await waiting).outcome, 'unknown', 'it goes on being sent, and the agent is answered');
});

test('AC-9: a press given up is not known, and one given up before it was judged never leaves', async () => {
  const { page, press, calls, giveUp } = onAir();
  page.verbs.takeGraphic = async () => { giveUp(); return { ok: false, note: 'stopped' }; };
  assert.equal((await press('take', 'c1', { rev: cueRevision(anna) })).outcome, 'unknown');
  assert.equal((await press('all-out')).outcome, 'refused');
  assert.deepEqual(calls, []);
});

// ── The page's session with the database ────────────────────────────────────────────────────────

/** A page on a made-up database: `answers` is what each beat brings, in turn. */
function session({ air = false, seen = { id: 'p1', agent: 'Codex', allowed: true, page: 'me', answered: true }, answers = [], stops = [], me = 'me' } = {}) {
  let now = 1_000_000;
  let kept = stops;
  const w = { seen, answers, calls: [], ran: [], views: [], late: 0, down: false, hold: null, held: null };
  const reach = () => { if (w.down) throw new Error('offline'); };
  w.advance = (ms) => { now += ms; };
  w.stops = () => kept;
  w.session = createAgentSession({
    door: w.door = {
      look: async (_, forAir) => { reach(); assert.equal(forAir, air); w.calls.push(['look']); const seen = w.seen; if (w.hold) await w.hold; return seen; },
      allow: async (id, page, forAir) => {
        assert.equal(forAir, air);
        w.calls.push(['allow', id, page]);
        if (w.hold) await w.hold;
        // As the database does: the first page to allow is the one that answers.
        if (w.seen && !w.seen.allowed && w.allows !== false) w.seen = { ...w.seen, allowed: true, page, answered: true };
        return w.allows ?? true;
      },
      end: async (id, reason) => { reach(); w.calls.push(['end', id, reason]); },
      beat: async (id, page, had, state, result) => {
        reach();
        w.calls.push(['beat', had, result?.outcome ?? null]);
        const answer = w.answers.shift() ?? {};
        if (w.hold) await w.hold;
        now += w.late;
        return answer;
      },
    },
    production: 's1', air, page: me, now: () => now,
    run: async (press, limit) => { w.ran.push(press.n); w.limit = limit; if (w.held) await w.held; return { n: press.n, outcome: 'ran', note: '', label: 'Anna' }; },
    state: () => ({ v: 1, cues: [], onAir: [], controls: [] }),
    stops: { read: () => kept, write: (ids) => { kept = ids; } },
    unavailable: (e) => e.message === 'none',
    changed: (v) => w.views.push(v.at),
  });
  return w;
}
const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { wait, open }; };

test('an ask is shown, a press of Allow names this page, and only then does the page answer', async () => {
  const w = session({ seen: { id: 'p1', agent: 'Codex', allowed: false, page: null, answered: false } });
  await w.session.look();
  assert.deepEqual(w.session.view(), { at: 'asked', agent: 'Codex' });
  await w.session.tick();
  assert.deepEqual(w.calls, [['look']], 'no beat, and no second look within 15 seconds');
  w.advance(LOOK_MS + 1);
  await w.session.tick();
  assert.equal(w.calls.length, 2);
  await w.session.allow();
  assert.deepEqual(w.calls.slice(-2), [['allow', 'p1', 'me'], ['look']], 'and it reads back that the pass is its own');
  assert.equal(w.session.view().at, 'on');
  await w.session.tick();
  assert.equal(w.calls.at(-1)[0], 'beat');
});

test('a press runs once, its outcome goes back, and a number the page has had is dropped', async () => {
  const w = session({ answers: [{ press: { n: 1, verb: 'take' } }, {}, { press: { n: 1, verb: 'take' } }] });
  await w.session.look();
  await w.session.tick();
  await new Promise(setImmediate);
  await w.session.tick();
  await w.session.tick();
  assert.deepEqual(w.ran, [1]);
  assert.ok(w.calls.some((c) => c[0] === 'beat' && c[1] === 1 && c[2] === 'ran'), JSON.stringify(w.calls));
  assert.equal(w.session.view().last.label, 'Anna');
});

test('AC-3: a press that a call brings back after Stop never runs, and is answered as not run', async () => {
  const hold = gate();
  const w = session({ answers: [{ press: { n: 1, verb: 'take' } }] });
  await w.session.look();
  w.hold = hold.wait;
  const beat = w.session.tick();
  await w.session.stop();
  w.hold = null;
  hold.open();
  await beat;
  assert.deepEqual(w.ran, []);
  assert.deepEqual(w.calls.filter((c) => c[0] === 'end'), [['end', 'p1', 'stopped']]);
  assert.deepEqual(w.calls.at(-1), ['beat', 1, 'refused']);
  assert.deepEqual(w.stops(), []);
  await w.session.tick();
  assert.deepEqual(w.ran, []);
});

test('AC-3: a press that a call brings back after the page let go, as at a sign-out, never runs', async () => {
  const hold = gate();
  const w = session({ answers: [{ press: { n: 1, verb: 'all-out' } }] });
  await w.session.look();
  w.hold = hold.wait;
  const beat = w.session.tick();
  w.session.close();
  w.hold = null;
  hold.open();
  await beat;
  assert.deepEqual(w.ran, []);
  assert.deepEqual(w.calls.at(-1), ['beat', 1, 'refused']);
  assert.deepEqual(w.calls.filter((c) => c[0] === 'end'), [], 'the pass itself is not ended by a page that closes');
});

test('AC-3: a Stop the server never heard is kept through a reload, told again, and never answered as a pass', async () => {
  const w = session();
  await w.session.look();
  w.down = true;
  await w.session.stop();
  assert.equal(w.session.view().at, 'ended');
  assert.deepEqual(w.stops(), ['p1']);
  const reloaded = session({ stops: ['p1'], answers: [{ press: { n: 1, verb: 'take' } }] });
  await reloaded.session.look();
  assert.deepEqual(reloaded.calls, [['end', 'p1', 'stopped'], ['look']]);
  assert.equal(reloaded.session.view().at, 'none');
  await reloaded.session.tick();
  assert.deepEqual(reloaded.ran, []);
});

test('Q17: a Stop pressed in a practice holds in the next practice, and End practice waits for one on its way', async () => {
  const hold = gate();
  const w = session({ me: practicePageId('0123456789abcdef') });
  await w.session.look();
  const real = w.door.end;
  w.door.end = async (...args) => { await hold.wait; return real(...args); };
  const first = w.session.stop();
  let told = false;
  const again = w.session.stop().then(() => { told = true; });
  await new Promise(setImmediate);
  assert.equal(told, false);
  hold.open();
  await Promise.all([first, again]);
  assert.equal(told, true);
  const next = session({ me: practicePageId('zzzzzzzzzzzzzzzz'), stops: ['p1'], seen: { id: 'p1', agent: 'Codex', allowed: true, page: practicePageId('0123456789abcdef'), answered: false } });
  await next.session.look();
  assert.equal(next.session.view().at, 'none');
  assert.ok(!next.calls.some((c) => c[0] === 'beat'));
});

test('a second pass allowed on the same page starts from its first press, and is sent the page again', async () => {
  const w = session({ answers: [{ press: { n: 1, verb: 'take' } }] });
  await w.session.look();
  await w.session.tick();
  await new Promise(setImmediate);
  await w.session.stop();
  w.seen = { id: 'p2', agent: 'Codex', allowed: false, page: null, answered: false };
  w.advance(LOOK_MS + 1);
  await w.session.look();
  assert.equal(w.session.view().at, 'asked');
  w.answers.push({ press: { n: 1, verb: 'take' } });
  await w.session.allow();
  const beats = w.calls.length;
  await w.session.tick();
  await new Promise(setImmediate);
  assert.deepEqual(w.calls.slice(beats).find((c) => c[0] === 'beat'), ['beat', 0, null]);
  assert.deepEqual(w.ran, [1, 1]);
});

test('AC-5: a press that took over 3 seconds to arrive is not run, and says so', async () => {
  const w = session({ answers: [{ press: { n: 1, verb: 'take' } }] });
  await w.session.look();
  w.late = LATE_MS + 1;
  await w.session.tick();
  w.late = 0;
  await w.session.tick();
  assert.deepEqual(w.ran, []);
  assert.ok(w.calls.some((c) => c[0] === 'beat' && c[2] === 'refused'));
});

test('AC-4: Publish ends the pass and waits for the press that is running', async () => {
  const held = gate();
  const w = session({ answers: [{ press: { n: 1, verb: 'take' } }] });
  await w.session.look();
  w.held = held.wait;
  await w.session.tick();
  let published = false;
  const wait = w.session.beforePublish().then(() => { published = true; });
  await new Promise(setImmediate);
  assert.equal(published, false);
  assert.deepEqual(w.calls.find((c) => c[0] === 'end'), ['end', 'p1', 'published']);
  held.open();
  await wait;
  assert.deepEqual(w.ran, [1]);
});

test('another page that answers keeps the pass; once it is gone this one takes over', async () => {
  const w = session({ seen: { id: 'p1', agent: 'Codex', allowed: true, page: 'other', answered: true } });
  await w.session.look();
  assert.equal(w.session.view().here, false);
  await w.session.tick();
  assert.deepEqual(w.calls, [['look']]);
  w.seen = { ...w.seen, answered: false };
  w.advance(LOOK_MS + 1);
  await w.session.tick();
  assert.equal(w.session.view().here, true);
  await w.session.tick();
  assert.equal(w.calls.at(-1)[0], 'beat');
});

test('Q17: a pass allowed in a practice is never continued by an ordinary page, nor the other way round', async () => {
  const practice = practicePageId('0123456789abcdef');
  assert.match(practice, /^[a-z0-9]{16}$/, 'an id the database takes');
  for (const [me, theirs] of [['me', practice], [practice, 'other']]) {
    const w = session({ me, seen: { id: 'p1', agent: 'Codex', allowed: true, page: theirs, answered: false }, answers: [{ press: { n: 1, verb: 'take' } }] });
    await w.session.look();
    assert.equal(w.session.view().here, false, 'it is said, with Stop, and not answered');
    w.advance(LOOK_MS + 1);
    await w.session.tick();
    assert.deepEqual(w.calls, [['look'], ['look']]);
    assert.deepEqual(w.ran, []);
  }
  // A practice opened again carries on with its own.
  const again = session({ me: practicePageId('zzzzzzzzzzzzzzzz'), seen: { id: 'p1', agent: 'Codex', allowed: true, page: practice, answered: false } });
  await again.session.look();
  assert.equal(again.session.view().here, true);
  // Allowed in a practice while this page still showed the ask, and the practice gone since.
  const late = session({ seen: { id: 'p1', agent: 'Codex', allowed: false, page: null, answered: false } });
  await late.session.look();
  late.seen = { id: 'p1', agent: 'Codex', allowed: true, page: practice, answered: false };
  await late.session.allow();
  assert.equal(late.session.view().here, false);
  await late.session.tick();
  assert.ok(!late.calls.some((c) => c[0] === 'beat'));
});

test('AC-9: on air only the page where Allow was pressed answers; another says so, with Stop', async () => {
  const w = session({ air: true, seen: { id: 'p1', agent: 'Codex', allowed: true, page: 'other', answered: false }, answers: [{ press: { n: 1, verb: 'take' } }] });
  await w.session.look();
  assert.deepEqual([w.session.view().here, w.session.view().away], [false, true]);
  w.advance(LOOK_MS + 1);
  await w.session.tick();
  assert.deepEqual([w.calls, w.ran], [[['look'], ['look']], []]);
  await w.session.stop();
  assert.deepEqual(w.calls.at(-1), ['end', 'p1', 'stopped']);
  // Its own tab goes on after a reload.
  const again = session({ air: true, seen: { id: 'p1', agent: 'Codex', allowed: true, page: 'me', answered: false } });
  await again.session.look();
  assert.equal(again.session.view().here, true);
});

test('AC-9: Stop, an end that comes back and leaving the page each give up the press that is running', async () => {
  for (const how of ['stop', 'close', 'ended']) {
    const held = gate();
    const w = session({ air: true, answers: [{ press: { n: 1, verb: 'take' } }] });
    await w.session.look();
    w.held = held.wait;
    await w.session.tick();
    assert.equal(w.limit.aborted, false);
    if (how === 'ended') { w.answers.push({ ended: 'unpublished' }); await w.session.tick(); }
    else void w.session[how]();
    assert.equal(w.limit.aborted, true, how);
    held.open();
  }
});

test('AC-9: a press is given up 8 seconds after the page asked for it, its time on the way counted', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const held = gate();
  const w = session({ air: true, answers: [{ press: { n: 1, verb: 'take' } }] });
  await w.session.look();
  w.held = held.wait;
  w.late = 2_000;
  await w.session.tick();
  t.mock.timers.tick(PRESS_MS - 2_000 - 1);
  assert.equal(w.limit.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(w.limit.aborted, true);
  held.open();
});

test('AC-9: publishing a published production again ends nothing', async () => {
  const w = session({ air: true });
  await w.session.look();
  await w.session.beforePublish();
  assert.equal(w.session.view().at, 'on');
});

test('the server ending the pass is shown, and a database without passes is asked once', async () => {
  const w = session({ answers: [{ ended: 'idle' }] });
  await w.session.look();
  await w.session.tick();
  assert.deepEqual(w.session.view(), { at: 'ended', agent: 'Codex', reason: 'idle' });
  let asked = 0;
  const old = createAgentSession({ door: { look: async () => { asked += 1; throw new Error('none'); } }, production: 's', page: 'me', now: () => asked * 1e6, stops: { read: () => [], write() {} }, unavailable: () => true, changed() {} });
  await old.look();
  await old.look();
  assert.equal(asked, 1);
});

test('Allow waits for a look on its way, and Don’t allow during it wins', async () => {
  const asked = { id: 'p1', agent: 'Codex', allowed: false, page: null, answered: false };
  const w = session({ seen: asked });
  await w.session.look();
  // The click that brings the window forward also starts a look.
  const look = gate();
  w.hold = look.wait;
  const looking = w.session.look();
  const allowing = w.session.allow();
  look.open();
  await Promise.all([looking, allowing]);
  assert.deepEqual(w.calls.map((c) => c[0]), ['look', 'look', 'allow', 'look']);
  assert.equal(w.session.view().at, 'on');

  const x = session({ seen: asked });
  await x.session.look();
  const slow = gate();
  x.hold = slow.wait;
  const going = x.session.allow();
  await Promise.resolve();
  await x.session.stop('refused');
  slow.open();
  await going;
  assert.equal(x.session.view().at, 'none');
});

test('a cue whose timer only takes the next one is not said to go off by itself', () => {
  const { page } = rig({ cues: [{ ...ben, auto: { after: 5, then: 'next' } }] });
  assert.equal(agentState(page).cues[0].timed, undefined);
});

// ── The record ──────────────────────────────────────────────────────────────────────────────────

test('the record reads on until every ask and every press is in it, newest first', async () => {
  // As agent_pass_record answers: 20 asks with 500 presses of each, behind an ask or behind a press.
  const count = (i) => (i === 3 ? 1200 : i === 7 ? 500 : 2);
  const asks = Array.from({ length: 45 }, (_, i) => ({ id: `p${i}`, presses: Array.from({ length: count(i) }, (_, k) => ({ n: count(i) - k })) }));
  const first = (ask, before = Infinity) => ({ ...ask, presses: ask.presses.filter((r) => r.n < before).slice(0, 500) });
  let reads = 0;
  const page = async (after, press) => {
    reads += 1;
    const at = asks.findIndex((a) => a.id === after);
    return press === undefined ? asks.slice(at + 1, at + 21).map((a) => first(a)) : [first(asks[at], press)];
  };
  assert.deepEqual(await readRecord(page), asks);
  assert.equal(reads, 6, 'three pages of asks, two more of the long one, one that finds the exact 500 ended');
  assert.deepEqual(await readRecord(async () => []), []);
});

test('#4878: an agent\'s All out counts from its press, with nothing up too, and its Outs, sent in waves, are that press', async () => {
  const { page, press, calls, now } = onAir();
  assert.equal((await press('all-out')).outcome, 'ran');
  assert.equal(page.pressedAt, 0, 'nothing is up, and a waiting Take ends');
  now.allOut = ['Name'];
  assert.equal((await press('all-out')).outcome, 'ran');
  assert.deepEqual([page.made, calls], [[7], [['out', 'Name']]]);
  assert.equal((await press('out', 'c1')).outcome, 'refused');
  page.verbs.outGraphic = async () => ({ ok: false, note: 'A later press replaced it.', replaced: true });
  assert.equal((await press('all-out')).outcome, 'ran', 'taken again since: nothing failed');
});
