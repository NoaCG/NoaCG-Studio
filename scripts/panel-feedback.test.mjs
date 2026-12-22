// guards: src/control/panelFeedback.ts, src/control/workerTicker.ts, src/control/panelActions.ts, src/model/rundownRows.ts, supabase/migrations/0103_panel_graphic_actions.sql, src/templates/importedDesign/behaviour.ts, src/templates/behaviours/score.ts
//
// HARDWARE PANELS, THE PAGE'S CHECKS (docs/work-specs/hardware-panel-control/spec.md AC-4, AC-7;
// protocol.md §6.2 and §8): a relayed press is judged against what the page shows now and what its
// key showed, a press id runs once, and the state a panel draws from changes only when something a
// key shows changed. Pure, run here in Node.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadWizardModule } from './wizard-load.mjs';

const { judgePress, panelClip, snapshotChanged, rowsChanged, readPress, PressMemory, PressOrder, PRESS_HOLD_MS, PRESS_DRAW_MS, SnapshotRing, wireState, wireRows, rundownPanelRows, PANEL_ROWS_MAX, SHARED_PANEL_VERBS } =
  await import('../src/control/panelFeedback.ts');
const { rundownView } = await import('../src/model/rundownRows.ts');

const allowed = (over = {}) => Object.fromEntries(SHARED_PANEL_VERBS.map((v) => [v, over[v] ?? true]));
const snap = (over = {}) => ({
  title: 'Friday match',
  selected: 'cue_a',
  space: 'take',
  live: [],
  allowed: allowed(),
  blocked: [],
  clip: null,
  bridge: 'off',
  rows: [
    { id: 'cue_a', label: 'Anna', kind: 'cue', source: 'graphic' },
    { id: 'cue_b', label: 'Ben', kind: 'cue', source: 'graphic' },
  ],
  ...over,
});
const press = (over = {}) => ({ verb: 'take', target: 'cue_a', seen: 1, pressId: 'abcdef:1', claim: 3, panel: { id: 'k', label: 'Desk' }, ...over });
const ALL = new Set(['take', 'retake', 'update', 'next', 'out', 'select-prev', 'select-next', 'pause', 'resume', 'pause-toggle', 'all-out', 'select-cue', 'take-cue']);

test('a press on the row its key showed runs', () => {
  assert.equal(judgePress(press(), snap(), snap(), ALL), null);
  assert.equal(judgePress(press({ verb: 'out' }), snap(), snap(), ALL), null);
});

test('a press whose selection moved is refused stale, and says so', () => {
  const v = judgePress(press(), snap({ selected: 'cue_b' }), snap(), ALL);
  assert.deepEqual(v, { outcome: 'stale', note: 'the selection moved' });
  assert.equal(judgePress(press({ verb: 'update' }), snap({ selected: 'cue_b' }), snap(), ALL).outcome, 'stale');
});

test("Take refuses when the toggle's direction changed since the key was drawn, or the key is too old", () => {
  // The key said TAKE; the cue went on air from another screen, so SPACE would now take it off.
  assert.equal(judgePress(press(), snap({ space: 'take-off', live: ['cue_a'] }), snap(), ALL).outcome, 'stale');
  assert.equal(judgePress(press(), snap(), undefined, ALL).outcome, 'stale');
  // A held One-by-one folder: its key named the cue a press takes next, so another next cue is stale (#2156).
  const at = (cue) => snap({ selected: 'fold', step: { next: { cue, label: cue }, started: true, up: true } });
  assert.equal(judgePress(press({ target: 'fold' }), at('cue_b'), at('cue_b'), ALL), null);
  assert.deepEqual(judgePress(press({ target: 'fold' }), at('cue_c'), at('cue_b'), ALL), { outcome: 'stale', note: 'what Take does changed' });
});

test('walking the rundown and All out are never stale', () => {
  for (const verb of ['select-prev', 'select-next', 'all-out']) {
    assert.equal(judgePress(press({ verb, target: '' }), snap({ selected: 'cue_b' }), undefined, ALL), null, verb);
  }
});

test('Take a cue: a cue gone from the rundown, or one that went on or off air since, is stale', () => {
  assert.equal(judgePress(press({ verb: 'take-cue', target: 'cue_b' }), snap(), snap(), ALL), null);
  assert.equal(judgePress(press({ verb: 'take-cue', target: 'gone' }), snap(), snap(), ALL).outcome, 'stale');
  assert.equal(judgePress(press({ verb: 'take-cue', target: 'cue_b' }), snap({ live: ['cue_b'] }), snap(), ALL).outcome, 'stale');
  assert.equal(judgePress(press({ verb: 'take-cue', target: 'cue_b' }), snap({ live: ['cue_b'] }), snap({ live: ['cue_b'] }), ALL), null, 'taking it off as the key showed');
  assert.equal(judgePress(press({ verb: 'select-cue', target: 'gone' }), snap(), snap(), ALL).outcome, 'stale');
});

test('pause-toggle refuses when the clip, or whether it is paused, changed', () => {
  const clip = (phase) => ({ cue: 'vt', label: 'VT', phase, start: null, end: 1, remaining: 5, estimated: false, next: null });
  const p = press({ verb: 'pause-toggle', target: 'vt' });
  assert.equal(judgePress(p, snap({ clip: clip('counting') }), snap({ clip: clip('counting') }), ALL), null);
  assert.equal(judgePress(p, snap({ clip: clip('paused') }), snap({ clip: clip('counting') }), ALL).outcome, 'stale');
  assert.equal(judgePress(p, snap({ clip: null }), snap({ clip: clip('counting') }), ALL).outcome, 'stale');
});

test('a greyed verb or a blocked cue is not allowed; a verb this page does not run is not here', () => {
  assert.deepEqual(judgePress(press({ verb: 'out' }), snap({ allowed: allowed({ out: false }) }), snap(), ALL), { outcome: 'not-allowed', note: 'Out is not allowed right now' });
  assert.equal(judgePress(press({ verb: 'take-cue', target: 'cue_b' }), snap({ blocked: ['cue_b'] }), snap(), ALL).outcome, 'not-allowed');
  assert.equal(judgePress(press({ verb: 'pause', target: 'cue_a' }), snap(), snap(), new Set(['take'])).outcome, 'not-here');
});

test('Play now is judged by its own list when the page gives one; Take a cue keeps `blocked` (#2835)', () => {
  const runs = new Set([...ALL, 'trigger-cue']);
  const onAir = snap({ live: ['cue_b'], playBlocked: ['cue_b'] });
  assert.deepEqual(judgePress(press({ verb: 'trigger-cue', target: 'cue_b' }), onAir, onAir, runs), { outcome: 'not-allowed', note: 'Play now, keep selection is not allowed right now' });
  assert.equal(judgePress(press({ verb: 'take-cue', target: 'cue_b' }), onAir, onAir, runs), null);
  // Without the list (another page's snapshot), `blocked` answers for both.
  assert.equal(judgePress(press({ verb: 'trigger-cue', target: 'cue_b' }), snap({ blocked: ['cue_b'] }), snap(), runs).outcome, 'not-allowed');
  assert.equal(judgePress(press({ verb: 'trigger-cue', target: 'cue_b' }), snap(), snap(), runs), null);
  // The list is not on the wire, so a change of it alone republishes nothing.
  assert.equal(snapshotChanged(snap(), snap({ playBlocked: ['cue_b'] })), false);
});

test('a press id is remembered with its answer, for ten minutes and the last 256', () => {
  const m = new PressMemory(3, 1000);
  m.remember('a:1', { outcome: 'ran' }, 0);
  assert.deepEqual(m.get('a:1', 500), { outcome: 'ran' });
  assert.equal(m.get('a:1', 1000), null);
  for (const id of ['a:2', 'a:3', 'a:4', 'a:5']) m.remember(id, { outcome: 'ran' }, 0);
  assert.equal(m.get('a:2', 1), null, 'the oldest falls out');
  assert.deepEqual(m.get('a:5', 1), { outcome: 'ran' });
});

test('the ring keeps the last states by version', () => {
  const r = new SnapshotRing(2);
  r.put(1, snap());
  r.put(2, snap({ selected: 'cue_b' }));
  r.put(3, snap());
  assert.equal(r.get(1), undefined);
  assert.equal(r.get(2).selected, 'cue_b');
});

test('a state changes for what a key shows, never for the clock drifting between renders', () => {
  const clip = (end, remaining = 20) => ({ cue: 'vt', label: 'VT', phase: 'counting', start: null, end, remaining, estimated: false, next: null });
  assert.equal(snapshotChanged(null, snap()), true);
  assert.equal(snapshotChanged(snap(), snap()), false);
  assert.equal(snapshotChanged(snap(), snap({ live: ['cue_a'] })), true);
  assert.equal(snapshotChanged(snap({ clip: clip(10_000) }), snap({ clip: clip(10_120, 19.1) })), false);
  assert.equal(snapshotChanged(snap({ clip: clip(10_000) }), snap({ clip: clip(13_000) })), true, 'a seek or a new clip');
  assert.equal(snapshotChanged(snap({ clip: clip(10_000) }), snap({ clip: clip(null) })), true);
  assert.equal(rowsChanged(null, snap().rows), true);
  assert.equal(rowsChanged(snap().rows, snap().rows), false);
});

test("the clip clock goes out as an end in the page's clock; paused and holding say so", () => {
  const clock = (over) => ({ slot: '1-10', itemId: 'i', cueId: 'vt', label: 'Opening VT', file: 'vt.mp4', end: 'hold', phase: 'counting', remaining: 30, over: 0, estimated: false, ...over });
  assert.deepEqual(panelClip(clock({}), 1_000), { cue: 'vt', label: 'Opening VT', phase: 'counting', start: null, end: 31_000, remaining: 30, estimated: false, next: null });
  assert.equal(panelClip(clock({ phase: 'warning', remaining: 8 }), 0).phase, 'counting', 'the module works out the warnings itself');
  assert.equal(panelClip(clock({ toStudio: 50, next: { label: 'VT 2', length: 20 } }), 0).end, 50_000, 'TO STUDIO when a clip follows');
  assert.equal(panelClip(clock({ phase: 'paused', remaining: 12 }), 0).end, null);
  assert.equal(panelClip(clock({ phase: 'holding', remaining: 0, over: 3 }), 10_000).end, 7_000);
  assert.equal(panelClip(null, 0), null);
});

test('a press reads only from a well-formed payload with press_id, never Realtime\'s own id', () => {
  const p = { v: 1, id: 'realtime-uuid', verb: 'take', target: 'cue_a', seen: 4, press_id: 'abc123:7', claim: 2, panel: { id: 'k', label: 'Desk' } };
  assert.equal(readPress(p).pressId, 'abc123:7');
  assert.equal(readPress({ ...p, verb: 'paste' }), null);
  assert.equal(readPress({ ...p, press_id: undefined }), null);
});

test('the wire state and rows carry what protocol §8 names, rows capped', () => {
  const s = wireState(snap(), { ver: 4, rowsVer: 1, page: 'p', claim: 2, where: 'control', label: 'Phone', at: 9 });
  assert.deepEqual(Object.keys(s).sort(), ['allowed', 'at', 'blocked', 'bridge', 'claim', 'clip', 'label', 'live', 'page', 'rowsVer', 'selected', 'space', 'step', 'title', 'v', 'ver', 'warn', 'where'].sort());
  assert.deepEqual(s.warn, [10, 5]);
  // No folder step: null on the wire, never absent (#2156).
  assert.equal(s.step, null);
  const step = { next: { cue: 'cue_b', label: 'Ben' }, started: true, up: true };
  assert.deepEqual(wireState(snap({ step }), { ver: 4, rowsVer: 1, page: 'p', claim: 2, where: 'production', label: 'Desk', at: 9 }).step, step);
  const many = Array.from({ length: PANEL_ROWS_MAX + 5 }, (_, i) => ({ id: `c${i}`, label: `${i}`, kind: 'cue', source: 'graphic' }));
  const r = wireRows(many, 3);
  assert.equal(r.rows.length, PANEL_ROWS_MAX);
  assert.equal(r.more, true);
});

test("the production page's rows go to a panel as drawn, with a collapsed folder's cues under its header", () => {
  const cues = [
    { id: 'a', sourceId: 'g', label: 'Anna', values: {} },
    { id: 'vt', sourceId: 'i', source: 'playout', label: 'Opening VT', values: {}, folderId: 'f' },
    { id: 'b', sourceId: 'g', label: 'Ben', values: {}, folderId: 'f' },
    { id: 'c', sourceId: 'g', label: 'Cleo', values: {}, folderId: 'shut' },
  ];
  const folders = [
    { id: 'f', name: 'Opening', mode: 'manual' },
    { id: 'shut', name: ' ', mode: 'manual', collapsed: true },
  ];
  const rows = rundownPanelRows(rundownView({ cues, folders }).rows);
  assert.deepEqual(rows, [
    { id: 'a', label: 'Anna', kind: 'cue', source: 'graphic' },
    { id: 'folder:f', label: 'Opening', kind: 'folder', source: null },
    { id: 'vt', label: 'Opening VT', kind: 'cue', source: 'server', folder: 'f' },
    { id: 'b', label: 'Ben', kind: 'cue', source: 'graphic', folder: 'f' },
    // Collapsed: the header is the drawn row, and its cue still gets a key.
    { id: 'folder:shut', label: 'Untitled folder', kind: 'folder', source: null },
    { id: 'c', label: 'Cleo', kind: 'cue', source: 'graphic', folder: 'shut' },
  ]);
  // A take-cue for a hidden cue is judged against these rows, so it is a row and not stale.
  assert.equal(judgePress(press({ verb: 'take-cue', target: 'c' }), snap({ rows }), snap({ rows }), ALL), null);
});

test('an OSC cue reaches the panel as a plain cue row, never as a graphic (docs/work-specs/osc-control-cues AC-8)', () => {
  const cues = [{ id: 'lx', sourceId: '', source: 'control', label: 'Lights', values: {}, control: { v: 1, kind: 'osc', destinationId: 'desk', address: '/go', args: [] } }];
  assert.deepEqual(rundownPanelRows(rundownView({ cues, folders: [] }).rows), [{ id: 'lx', label: 'Lights', kind: 'cue', source: null }]);
});


// ── GRAPHIC ACTIONS (docs/work-specs/playout-companion-actions/spec.md E6.1, protocol.md §10) ──────

await import('./lib/tsResolve.mjs');
const { readFileSync } = await import('node:fs');
const {
  ACTIONS_PROTOCOL, ACTION_VERB, ACTION_ARGS_MAX_CHARS, ACTION_ARGS_MAX_DEPTH, ACTION_CAPS_MAX, ACTION_GRAPHICS_MAX, ACTION_OFFER_MAX_BYTES, CAP_ID,
  ActionsRing, capabilityPress, declaredForeign, foreignCapabilities, graphicCapabilities, judgeAction, panelGraphic, readActionPress, runCapability, wireActions,
} = await import('../src/control/panelActions.ts');
const { arrangeControls, fieldDescriptors } = await import('../src/control/controlModel.ts');
const { liveNumberFields, pickOptions } = await import('../src/control/liveControls.ts');
const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/ograf-typed/${name}.ograf.json`, import.meta.url), 'utf8'));
/** The stranger's package with an argument schema E1 does not carry. */
const strangerBad = () => {
  const bad = fixture('stranger');
  bad.customActions[0].schema.properties.team.oneOf = [{ maximum: 1 }, { minimum: 3 }];
  return bad;
};

/** A quiz-and-score graphic as the page reads it: a goal, a reveal, a pick off the default path,
 *  a hidden reset, and two number fields one of which the goal moves. */
const quizButtons = [
  { event: 'goal', label: 'Goal', adjust: { home: 1 } },
  { event: 'reveal', label: 'Reveal', section: 'Quiz' },
  { event: 'choose', label: 'Answer', payload: ['picked'] },
  { event: 'reset', label: 'Reset', set: { home: '0' } },
];
const quizFields = fieldDescriptors([
  { field: 'home', ftype: 'number', title: 'Home', value: '0' },
  { field: 'away', ftype: 'number', title: 'Away', value: '0' },
  { field: 'picked', ftype: 'dropdown', title: 'Picked', value: '', items: [{ text: '—', value: '' }, { text: 'Answer A', value: 'A' }, { text: 'Answer B', value: 'B' }] },
]);
const path = new Set(['reveal']);
const arrange = { goal: { name: '+1 HOME', pinned: true }, reset: { hidden: true } };
const controls = (over = {}) => ({
  graphic: 'Quiz',
  pinned: false,
  live: 'cue_q1',
  cue: 'Question 1',
  arranged: arrangeControls(quizButtons, arrange, (b) => pickOptions(b, quizFields, path, quizButtons)),
  numbers: liveNumberFields(quizFields, quizButtons),
  legal: (event) => event !== 'reveal',
  stepping: true,
  aired: { picked: 'B' },
  held: true,
  foreign: { caps: [], refused: [] },
  ...over,
});

test('a graphic advertises exactly the controls its live block draws: ids, labels, order, places, options and greying (AC-1)', () => {
  const caps = graphicCapabilities(controls());
  // The block's own order: pinned, the sections in first-seen order, More, then the ± numbers.
  assert.deepEqual(
    caps.map((c) => [c.id, c.label, c.place, c.section ?? null, c.allowed]),
    [
      ['event:goal', '+1 HOME', 'pinned', null, true],
      ['event:reveal', 'Reveal', 'section', 'Quiz', false],
      ['event:choose', 'Answer', 'section', 'Actions', true],
      ['event:reset', 'Reset', 'more', null, true],
      ['step:home', 'Home', 'section', null, true],
      ['step:away', 'Away', 'section', null, true],
    ],
  );
  // A field an event carries as payload gets no stepper: the page's own rule, not a copy of it.
  assert.equal(graphicCapabilities(controls({ numbers: liveNumberFields(quizFields, [...quizButtons, { event: 'show', label: 'Show', payload: ['away'] }]) })).some((c) => c.id === 'step:away'), false);
  const pick = caps.find((c) => c.id === 'event:choose');
  assert.deepEqual(pick.options, [{ value: 'A', label: 'Answer A' }, { value: 'B', label: 'Answer B' }]);
  assert.equal(pick.active, 'B');
  assert.deepEqual(pick.args.properties[0].node.enum, ['A', 'B']);
  assert.equal(caps.find((c) => c.id === 'event:reveal').note, "Reveal cannot fire in the graphic's state now");
  // Off air, everything is drawn and nothing may be pressed, saying why.
  const off = graphicCapabilities(controls({ live: null }));
  assert.ok(off.every((c) => !c.allowed && c.note === 'Quiz is off air'));
  // A layer airing a cue this page does not hold: controls follow `legal`, numbers do not step.
  assert.equal(graphicCapabilities(controls({ stepping: false })).find((c) => c.id === 'step:away').allowed, false);
});

test('a number says which of its steps one event already presses, so a panel needs no second key for them', () => {
  const caps = (buttons, numbers = ['f1']) => graphicCapabilities(controls({
    arranged: arrangeControls(buttons, undefined),
    numbers: numbers.map((key) => ({ key, label: key })),
  }));
  const covered = (buttons) => caps(buttons).find((c) => c.id === 'step:f1').covered;
  // A two-player score (templates/types/duelScore.ts): a point and its undo each move one figure.
  const duel = [{ event: 'pointA', label: '+1 P1', adjust: { f1: 1 } }, { event: 'undoA', label: '−1 P1', adjust: { f1: -1 } }, { event: 'newGame', label: 'Reset', set: { f1: '0' } }];
  assert.deepEqual(covered(duel), [1, -1]);
  // The football strip (templates/types/scoreboard.ts): a goal moves it up, and only the step corrects it down.
  assert.deepEqual(covered([{ event: 'goalA', label: 'Goal A', adjust: { f1: 1 } }]), [1]);
  // A press that does more or other than one step of this figure is a control of its own.
  assert.equal(covered([{ event: 'try', label: 'Try', adjust: { f1: 5 } }]), undefined);
  assert.equal(covered([{ event: 'swing', label: 'Swing', adjust: { f1: 1, f3: -1 } }]), undefined);
  assert.equal(covered([{ event: 'bonus', label: 'Bonus', adjust: { f1: 1 }, set: { f5: 'x' } }]), undefined);
  assert.equal(covered([{ event: 'other', label: 'Other', adjust: { f3: 1 } }]), undefined);
  // The event names no other figure, and the step stays on offer, pressable, for a key on a deck.
  const both = caps(duel, ['f1', 'f3']);
  assert.equal(both.find((c) => c.id === 'step:f3').covered, undefined);
  assert.deepEqual([both.find((c) => c.id === 'step:f1').allowed, both.find((c) => c.id === 'step:f1').invocable], [true, true]);
  assert.deepEqual(both.filter((c) => c.covered === undefined && c.kind === 'event').length, 3);
});

test('an imported score tracker, compiled for real, says its point presses cover its figures, and its row travels with a pinned control', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'panel-recipe-'));
  const entry = join(dir, 'entry.ts');
  const src = (file) => fileURLToPath(new URL(`../src/${file}`, import.meta.url)).replaceAll('\\', '/');
  writeFileSync(entry, [
    `export { compileBinding } from '${src('templates/importedDesign/behaviour.ts')}';`,
    `export { compileMachine } from '${src('templates/types/graphicType.ts')}';`,
  ].join('\n'));
  let compiler;
  try {
    compiler = await loadWizardModule(entry);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // The owner's banner (issue #2087): two players, each a name and a figure called "player N point".
  const art = [['f0', 'textfield', 'Player 1'], ['f1', 'number', 'Player 1 point'], ['f2', 'textfield', 'Player 2'], ['f3', 'number', 'Player 2 point']].map(([field, ftype, title]) => ({ field, ftype, title, value: '0' }));
  const type = compiler.compileBinding(art, { recipe: 'score', rows: ['1', '2'], fields: { team: { 1: 0, 2: 2 }, score: { 1: 1, 2: 3 } }, layers: {} }).type();
  const machine = compiler.compileMachine(type, { steps: [] }, { easeIn: 'power2.in', easeOut: 'power2.out' });
  const buttons = machine.controls;
  const caps = graphicCapabilities(controls({
    arranged: arrangeControls(buttons, { score2: { pinned: true } }),
    numbers: liveNumberFields(fieldDescriptors(art), buttons),
  }));
  assert.deepEqual(caps.filter((c) => c.kind === 'step').map((c) => [c.id, c.label, c.covered]), [
    ['step:f1', 'Player 1 point', [1, -1]],
    ['step:f3', 'Player 2 point', [1, -1]],
  ]);
  // Lifted above the fold, Player 2's +1 still names its row.
  const pinned = caps.find((c) => c.id === 'event:score2');
  assert.deepEqual([pinned.place, pinned.label, pinned.section], ['pinned', '+1', 'Player 2']);
  // A row the production renamed reads the same pinned as it does on the page.
  const renamed = graphicCapabilities(controls({ arranged: arrangeControls(buttons, { score2: { pinned: true, section: 'Away' } }), numbers: [] }));
  assert.equal(renamed.find((c) => c.id === 'event:score2').section, 'Away');
});

test('a graphic with nothing to press, or a name the relay cannot carry, is not offered', () => {
  assert.equal(panelGraphic(controls({ arranged: { pinned: [], sections: [], more: [] }, numbers: [] })), null);
  assert.equal(panelGraphic(controls({ graphic: 'x'.repeat(129) })), null);
  assert.equal(panelGraphic(controls({ graphic: 'x'.repeat(128) }))?.graphic.length, 128);
  const many = { pinned: Array.from({ length: ACTION_CAPS_MAX + 4 }, (_, i) => ({ button: { event: `e${i}`, label: `E${i}` }, label: `E${i}`, named: false })), sections: [], more: [] };
  assert.equal(graphicCapabilities(controls({ arranged: many, numbers: [] })).length, ACTION_CAPS_MAX);
  assert.deepEqual([ACTION_CAPS_MAX, ACTION_GRAPHICS_MAX], [48, 32]);
});

test('the actions event carries `av` and no `v`, so a module that predates it ignores it (AC-3)', () => {
  const graphics = Array.from({ length: ACTION_GRAPHICS_MAX + 1 }, (_, i) => ({ graphic: `G${i}`, pinned: false, live: null, cue: null, caps: [] }));
  const w = wireActions({ relay: true, graphics }, { actionsVer: 7_000_001, page: 'p', claim: 7 });
  assert.equal('v' in w, false);
  assert.equal(w.av, ACTIONS_PROTOCOL);
  assert.equal(w.graphics.length, ACTION_GRAPHICS_MAX);
  assert.equal(w.more, true);
});

test('an offer larger than a broadcast should carry is cut at a whole graphic by its UTF-8 bytes, and says more', () => {
  assert.equal(ACTION_OFFER_MAX_BYTES, 64 * 1024);
  const bytesOf = (g) => Buffer.byteLength(JSON.stringify(g)) + 1;
  // The largest the counts allow, labelled in a script of three bytes a character: what fits in
  // characters would not fit in bytes.
  const cap = (i) => ({ id: `event:e${i}`, kind: 'event', label: '得点'.repeat(30), place: 'section', section: '試合'.repeat(20), args: null, allowed: true, invocable: true });
  const big = Array.from({ length: ACTION_GRAPHICS_MAX }, (_, i) => ({ graphic: `Graphic ${i}`, pinned: false, live: 'cue', cue: 'Cue', caps: Array.from({ length: ACTION_CAPS_MAX }, (_, j) => cap(j)) }));
  const w = wireActions({ relay: true, graphics: big }, { actionsVer: 1, page: 'p', claim: 1 });
  const bytes = w.graphics.reduce((n, g) => n + bytesOf(g), 0);
  assert.ok(bytes <= ACTION_OFFER_MAX_BYTES, `${bytes}`);
  assert.ok(w.graphics.length > 0 && w.graphics.length < big.length);
  assert.equal(w.more, true);
  // One graphic more would have broken the cap: nothing is cut that fits.
  assert.ok(bytes + bytesOf(big[w.graphics.length]) > ACTION_OFFER_MAX_BYTES);
});

/** A relayed press as `panel_press` (0103) forwards it. */
const actionPress = (over = {}) => ({ v: 2, verb: ACTION_VERB, target: 'Quiz', seen: 4, press_id: 'deck01:1', claim: 7, panel: { id: 'k', label: 'Desk' }, cap: 'event:choose', instance: 'cue_q1', args: { option: 'A' }, ...over });
const offered = (over = {}) => ({ relay: true, graphics: [panelGraphic(controls(over))] });

test('a relayed press is read only within the relay\'s own bounds, each pinned at its edge; one past a bound is answered, never dropped', () => {
  const ok = (over) => {
    const r = readActionPress(actionPress(over));
    return !!r && !('invalid' in r);
  };
  const out = (over) => readActionPress(actionPress(over))?.invalid;
  assert.equal(readActionPress(actionPress()).cap, 'event:choose');
  // Not a graphic action, or nothing to answer it by: not this reader's.
  assert.equal(readActionPress(actionPress({ verb: 'take' })), null);
  assert.equal(readActionPress(actionPress({ press_id: 7 })), null);
  // Out of bounds: answered `invalid` with the bound, under the press's own id and claim.
  assert.deepEqual(readActionPress(actionPress({ v: 1 })), { invalid: 'a graphic action of another protocol', pressId: 'deck01:1', claim: 7, panel: { id: 'k', label: 'Desk' } });
  assert.equal(out({ target: '' }), 'target');
  assert.ok(ok({ target: 'x'.repeat(128) }));
  assert.equal(out({ target: 'x'.repeat(129) }), 'target');
  assert.ok(ok({ cap: `event:${'x'.repeat(96)}` }));
  assert.equal(out({ cap: `event:${'x'.repeat(97)}` }), 'cap');
  assert.equal(out({ cap: 'paste:x' }), 'cap');
  assert.equal(out({ cap: 'event:a\u0007' }), 'cap');
  assert.ok(ok({ instance: 'x'.repeat(128) }));
  assert.equal(out({ instance: 'x'.repeat(129) }), 'instance');
  assert.equal(out({ args: [1] }), 'args');
  // `{"t":"…"}` is the string and eight characters.
  assert.deepEqual([ACTION_ARGS_MAX_CHARS, ACTION_ARGS_MAX_DEPTH], [4096, 8]);
  assert.ok(ok({ args: { t: 'x'.repeat(4088) } }));
  assert.equal(out({ args: { t: 'x'.repeat(4089) } }), 'args-size');
  // Counted in characters as the relay counts them, not in UTF-16 units: 4088 emoji are 4096.
  assert.ok(ok({ args: { t: '\u{1F600}'.repeat(4088) } }));
  assert.equal(out({ args: { t: '\u{1F600}'.repeat(4089) } }), 'args-size');
  let deep = 1;
  for (let i = 0; i < 7; i++) deep = [deep];
  assert.ok(ok({ args: { d: deep } }), 'the object and seven more levels');
  assert.equal(out({ args: { d: [deep] } }), 'args: nested deeper than 8', 'one more is refused');
  // The relay's regular expressions say the same as the page's: one source of truth in the SQL.
  const sql = readFileSync(new URL('../supabase/migrations/0103_panel_graphic_actions.sql', import.meta.url), 'utf8');
  assert.match(sql, /length\(v_args::text\) > 4096/);
  assert.match(sql, /v_depth > 8/);
  assert.match(sql, /\^\(event\|step\|foreign\):\[\^\[:cntrl:\]\]\{1,96\}\$/);
  assert.ok(CAP_ID.test('step:home'));
});

test('hostile argument input is refused in time linear in its size (AC-3)', () => {
  const time = (args) => {
    const t = process.hrtime.bigint();
    assert.ok(readActionPress(actionPress({ args })).invalid);
    return Number(process.hrtime.bigint() - t) / 1e6;
  };
  // Deep nesting is refused at its depth, never followed (and never overflows the stack).
  let deep = {};
  for (let i = 0; i < 100_000; i++) deep = { d: deep };
  // Wide input is refused by the value count before its text is ever made.
  const wide = { list: Array.from({ length: 200_000 }, (_, i) => i) };
  // One long string is measured to its bound and no further.
  const long = { t: 'x'.repeat(5_000_000) };
  const ms = [time(deep), time(wide), time(long)];
  assert.ok(ms.every((m) => m < 500), `took ${ms.join(', ')} ms`);
});

test('a graphic action is judged by capability id, instance, arguments and greying, against what its key showed (AC-2)', () => {
  const now = offered();
  const ring = new ActionsRing();
  ring.put(4, now);
  const judge = (over, current = now) => judgeAction(readActionPress(actionPress(over)), current, ring.get(readActionPress(actionPress(over)).seen));
  assert.deepEqual(judge({}).run.args, { option: 'A' });
  assert.equal(judge({}).run.cap.id, 'event:choose');
  assert.deepEqual(judge({ seen: 3 }), { refused: 'stale', note: 'the key was drawn too long ago' });
  assert.deepEqual(judge({ target: 'Banner' }), { refused: 'stale', note: 'Banner is no longer in the production' });
  // A saved key is never rebound by label or position: an unknown id is stale.
  assert.deepEqual(judge({ cap: 'event:choose2' }), { refused: 'stale', note: 'that action is no longer on Quiz' });
  // The cue the key showed live is no longer the one on the layer: another question was taken.
  assert.deepEqual(judge({ instance: 'cue_q0' }), { refused: 'stale', note: 'the cue on Quiz changed' });
  assert.deepEqual(judge({ instance: 'cue_q1' }, offered({ live: null })), { refused: 'not-allowed', note: 'Quiz is off air' });
  assert.deepEqual(judge({ args: { option: 'C' } }), { refused: 'invalid', note: 'Answer: option "C" is not one of the declared values' });
  assert.deepEqual(judge({ args: {} }), { refused: 'invalid', note: 'Answer: option required' });
  assert.deepEqual(judge({ cap: 'event:goal', args: { extra: 1 } }), { refused: 'invalid', note: '+1 HOME: "event:goal" takes no arguments' });
  assert.equal(judge({ cap: 'event:goal', args: {} }).run.cap.id, 'event:goal');
  assert.deepEqual(judge({ cap: 'event:reveal', args: {} }), { refused: 'not-allowed', note: "Reveal cannot fire in the graphic's state now" });
  assert.deepEqual(judge({ cap: 'step:away', args: { delta: 2 } }), { refused: 'invalid', note: 'Away: delta 2 is not one of the declared values' });
  assert.equal(judge({ cap: 'step:away', args: { delta: -1 } }).run.cap.kind, 'step');
  // The declaration changed since the key was drawn (a package edit): stale, never re-read.
  const edited = offered();
  edited.graphics[0].caps.find((c) => c.id === 'event:choose').args.properties[0].node.enum = ['A', 'B', 'C'];
  assert.deepEqual(judge({}, edited), { refused: 'stale', note: 'Answer changed on Quiz since the key was drawn' });
});

test('a capability presses the graphic\'s own control: a pick as its option set, a number as its step', () => {
  const pickOf = (b) => pickOptions(b, quizFields, path, quizButtons);
  const run = (cap, args) => ({ graphic: 'Quiz', cap: graphicCapabilities(controls()).find((c) => c.id === cap), args });
  assert.deepEqual(capabilityPress(run('event:choose', { option: 'A' }), quizButtons, pickOf), { event: { event: 'choose', label: 'Answer', set: { picked: 'A' } } });
  assert.deepEqual(capabilityPress(run('event:goal', {}), quizButtons, pickOf), { event: quizButtons[0] });
  assert.deepEqual(capabilityPress(run('step:away', { delta: -1 }), quizButtons, pickOf), { step: 'away', delta: -1 });
  // A control the graphic no longer declares presses nothing.
  assert.equal(capabilityPress(run('event:goal', {}), quizButtons.slice(1), pickOf), null);
});

test('a page judges a press against its last 64 states and its last 64 offers (protocol §6.2, §10.4)', () => {
  for (const ring of [new SnapshotRing(), new ActionsRing()]) {
    for (let ver = 1; ver <= 65; ver++) ring.put(ver, { ver });
    assert.equal(ring.get(1), undefined, 'the 65th drops the first');
    assert.deepEqual(ring.get(2), { ver: 2 });
  }
});

test('a native press runs on the instance its key named, an event and a step alike', async () => {
  const calls = [];
  const verbs = {
    event: async (sel, button, named) => (calls.push([button.event, named]), { outcome: 'accepted' }),
    bump: async (sel, field, delta, named) => (calls.push([field, delta, named]), { outcome: 'accepted' }),
  };
  const machine = { buttons: quizButtons, descriptors: quizFields, path, legality: {} };
  const run = (cap, args) => runCapability({ graphic: 'Quiz', cap: graphicCapabilities(controls()).find((c) => c.id === cap), args, instance: 'cue_q1' }, machine, {}, verbs);
  await run('event:goal', {});
  await run('step:away', { delta: -1 });
  assert.deepEqual(calls, [['goal', 'cue_q1'], ['away', -1, 'cue_q1']]);
});

test("a foreign package's actions are typed descriptors from E1's model, validated against its fixtures", () => {
  const score = foreignCapabilities(fixture('ebu-scoreboard'));
  // Pressable once a block draws them on a live cue (`foreignCapability`); never allowed by themselves.
  assert.deepEqual(score.caps.map((c) => [c.id, c.label, c.args, c.invocable, c.allowed]), [
    ['foreign:goal-home', 'Goal (Home)', null, true, false],
    ['foreign:goal-away', 'Goal (Away)', null, true, false],
  ]);
  assert.deepEqual(score.refused, []);
  const stranger = foreignCapabilities(fixture('stranger'));
  const highlight = stranger.caps.find((c) => c.id === 'foreign:highlight');
  assert.deepEqual(highlight.args.properties.map((p) => [p.key, p.required, p.node.type]), [['team', true, 'integer'], ['colour', false, 'string'], ['pulse', false, 'object']]);
  assert.equal(highlight.args.properties[1].node.colour, 'rrggbbaa');
  assert.equal(foreignCapabilities(fixture('ebu-weather')).caps.length, 0);
  // An action whose arguments use something E1 does not carry is refused with E1's reason.
  const refused = foreignCapabilities(strangerBad());
  assert.deepEqual(refused.refused, [{ action: 'highlight', reason: 'this keyword is not supported' }]);
  assert.deepEqual(refused.caps.map((c) => c.id), ['foreign:reset']);
  // The kept declaration (`SpxTemplate.ograf`) is read through E1's gate: unreadable offers nothing.
  assert.deepEqual(declaredForeign({ v: 1, manifest: fixture('stranger') }).caps.map((c) => c.id), ['foreign:highlight', 'foreign:reset']);
  assert.deepEqual(declaredForeign({ v: 99, manifest: fixture('stranger') }), { caps: [], refused: [] });
  assert.deepEqual(declaredForeign(undefined), { caps: [], refused: [] });
});

// ── FOREIGN ACTIONS THROUGH A PANEL (E6.2) ─────────────────────────────────────────────────────────

/** A stranger's package as a pool graphic: its typed ⚡ buttons (control/ografContract.ts
 *  `typedActionButtons`), arranged as its block draws them. No machine: every machine legality is false. */
const foreignButtons = [
  { event: 'highlight', label: 'Highlight', typed: true },
  { event: 'reset', label: 'Reset', typed: true },
];
const foreignControls = (over = {}, declared = fixture('stranger')) => ({
  graphic: 'Results',
  live: 'cue_r1',
  cue: 'Results 1',
  arranged: arrangeControls(foreignButtons, { reset: { name: 'Clear', pinned: true } }, () => null),
  numbers: [],
  legal: () => false,
  stepping: false,
  aired: null,
  held: true,
  foreign: foreignCapabilities(declared),
  ...over,
});

test('a typed ⚡ button is offered as its foreign action under the block\'s label and place, never greyed by a machine (AC-1)', () => {
  const caps = graphicCapabilities(foreignControls());
  assert.deepEqual(caps.map((c) => [c.id, c.kind, c.label, c.place, c.allowed, c.invocable]), [
    ['foreign:reset', 'foreign', 'Clear', 'pinned', true, true],
    ['foreign:highlight', 'foreign', 'Highlight', 'section', true, true],
  ]);
  // Its argument form is the declared one, so the module draws the same form the cue editor does.
  assert.equal(caps[1].args.properties[0].key, 'team');
  // Off air, or a live cue this page does not hold (no arguments to send): drawn, not pressable.
  assert.deepEqual(graphicCapabilities(foreignControls({ live: null })).map((c) => [c.allowed, c.note]), [[false, 'Results is off air'], [false, 'Results is off air']]);
  const unheld = graphicCapabilities(foreignControls({ held: false }));
  assert.ok(unheld.every((c) => !c.allowed && c.invocable && /Results/.test(c.note)));
  // An action this version cannot carry stays visible and disabled, with E1's reason.
  const bad = graphicCapabilities(foreignControls({}, strangerBad())).find((c) => c.id === 'foreign:highlight');
  assert.deepEqual([bad.invocable, bad.allowed, bad.args, bad.note], [false, false, null, 'Highlight cannot be pressed from a panel: this keyword is not supported']);
  // A typed button never reaches a panel as a native event, nor a native one as foreign.
  assert.equal(graphicCapabilities(foreignControls()).some((c) => c.kind === 'event'), false);
});

test('a foreign press is judged like any graphic action and runs the typed button on the named instance, with the key\'s arguments or the cue\'s (AC-2)', async () => {
  const now = { relay: true, graphics: [panelGraphic(foreignControls())] };
  const ring = new ActionsRing();
  ring.put(4, now);
  const judge = (over, current = now) => {
    const p = readActionPress(actionPress({ target: 'Results', instance: 'cue_r1', cap: 'foreign:highlight', args: {}, ...over }));
    return judgeAction(p, current, ring.get(p.seen));
  };
  // No arguments of its own: the live cue's, validated when it is sent (E2.1's button).
  assert.equal(judge({}).run.cap.id, 'foreign:highlight');
  // Its own arguments: validated against the declaration here, at the page's boundary.
  assert.deepEqual(judge({ args: { team: 2 } }).run.args, { team: 2 });
  assert.deepEqual(judge({ args: { team: 'two' } }), { refused: 'invalid', note: 'Highlight: team a string is not a whole number' });
  assert.deepEqual(judge({ args: { colour: '#ff0000ff' } }), { refused: 'invalid', note: 'Highlight: team required' });
  // The program instance is explicit: a key drawn on another cue's instance is stale, never moved over.
  assert.deepEqual(judge({ instance: 'cue_r0' }), { refused: 'stale', note: 'the cue on Results changed' });
  assert.deepEqual(judge({}, { relay: true, graphics: [panelGraphic(foreignControls({ live: null }))] }), { refused: 'not-allowed', note: 'Results is off air' });
  const notCarried = { relay: true, graphics: [panelGraphic(foreignControls({}, strangerBad()))] };
  ring.put(5, notCarried);
  const p5 = readActionPress(actionPress({ target: 'Results', instance: 'cue_r1', cap: 'foreign:highlight', seen: 5, args: {} }));
  assert.equal(judgeAction(p5, notCarried, ring.get(5)).refused, 'not-here');
  // Run: the typed button, the instance the key named, and the arguments only when the key gave them.
  const calls = [];
  const verbs = {
    event: async (sel, button, named, args) => (calls.push([button.event, !!button.typed, named, args]), { outcome: 'accepted' }),
    bump: async () => ({ outcome: 'refused' }),
  };
  const machine = { buttons: [{ event: 'highlight', label: 'native namesake' }, ...foreignButtons], descriptors: [], path: new Set(), legality: {} };
  assert.deepEqual(await runCapability(judge({}).run, machine, {}, verbs), { outcome: 'accepted' });
  await runCapability(judge({ args: { team: 2 } }).run, machine, {}, verbs);
  assert.deepEqual(calls, [['highlight', true, 'cue_r1', undefined], ['highlight', true, 'cue_r1', { team: 2 }]]);
  // A package edit that drops the action presses nothing.
  assert.deepEqual(await runCapability(judge({}).run, { ...machine, buttons: [] }, {}, verbs), { outcome: 'refused', note: 'that action is no longer on Results' });
});

// ── THE TIMER BEHIND THE BEAT AND A HELD PRESS ────────────────────────────────────────────────────

const { workerInterval } = await import('../src/control/workerTicker.ts');

/** A stand-in for the browser's Worker, handed to the test as it is made. */
function stubWorker(t) {
  const made = [];
  globalThis.Worker = class {
    terminated = false;
    constructor() {
      made.push(this);
    }
    terminate() {
      this.terminated = true;
    }
  };
  t.after(() => delete globalThis.Worker);
  return made;
}

test('a worker ticks the timer until it is stopped, with no plain interval running', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const made = stubWorker(t);
  let ticks = 0;
  const stop = workerInterval(100, () => ticks++);
  made[0].onmessage();
  assert.equal(ticks, 1);
  t.mock.timers.tick(1000);
  assert.equal(ticks, 1);
  stop();
  assert.equal(made[0].terminated, true);
});

test('a worker that fails after it started hands over to a plain interval, which stopping also ends', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const made = stubWorker(t);
  let ticks = 0;
  const stop = workerInterval(100, () => ticks++);
  made[0].onerror();
  assert.equal(made[0].terminated, true);
  t.mock.timers.tick(100);
  assert.equal(ticks, 1);
  stop();
  t.mock.timers.tick(1000);
  assert.equal(ticks, 1);
});

// ── THE ORDER OF ONE PANEL'S PRESSES (protocol §6.2, issue #2109) ─────────────────────────────────

function pressOrder() {
  const c = { t: 0, timers: [], ran: [] };
  c.order = new PressOrder(
    (ms, fn) => {
      const timer = { at: c.t + ms, fn };
      c.timers.push(timer);
      return () => (c.timers = c.timers.filter((x) => x !== timer));
    },
    () => c.t,
  );
  c.hear = (id) => c.order.arrive(id, () => c.ran.push(id));
  c.advance = (ms) => {
    const end = c.t + ms;
    for (;;) {
      const due = c.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      c.timers = c.timers.filter((x) => x !== due);
      c.t = due.at;
      due.fn();
    }
    c.t = end;
  };
  return c;
}

test('a press in its turn, heard once the page has drawn the one before it, runs in the task that heard it, with no timer', () => {
  const c = pressOrder();
  for (const id of ['deck01:1', 'deck01:2', 'deck01:3']) {
    c.hear(id);
    assert.equal(c.ran.at(-1), id);
    assert.equal(c.timers.length, 0);
    c.advance(PRESS_DRAW_MS);
  }
});

test('a press in its turn heard before the page drew the one before it waits out the gap behind that one (issue #2144)', () => {
  const c = pressOrder();
  c.hear('deck01:1');
  c.advance(PRESS_DRAW_MS - 10);
  c.hear('deck01:2');
  assert.deepEqual(c.ran, ['deck01:1'], 'arrived in order, but closer than the page draws');
  c.advance(9);
  assert.deepEqual(c.ran, ['deck01:1']);
  c.advance(1);
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:2'], 'let go as the gap behind the first ends');
  c.advance(PRESS_DRAW_MS);
  assert.equal(c.timers.length, 0);
});

test('the first press heard from a panel sets its count and never waits', () => {
  const c = pressOrder();
  c.hear('deck01:57');
  assert.deepEqual(c.ran, ['deck01:57']);
  assert.equal(c.timers.length, 0);
  c.advance(PRESS_DRAW_MS);
  c.hear('deck01:58');
  assert.deepEqual(c.ran, ['deck01:57', 'deck01:58']);
  assert.equal(c.timers.length, 0);
});

test("the relay's last press of a panel starts its count, so the first pair this page hears runs in press order (issue #2140)", () => {
  const c = pressOrder();
  // Two keys naming one module start: the higher count holds.
  c.order.counted(['deck01:12', 'deck01:57', null, 'nonumber']);
  c.hear('deck01:59');
  assert.deepEqual(c.ran, [], 'the later press of the pair waits for the earlier');
  c.hear('deck01:58');
  assert.deepEqual(c.ran, ['deck01:58']);
  c.advance(PRESS_DRAW_MS);
  assert.deepEqual(c.ran, ['deck01:58', 'deck01:59']);
});

test('a press the relay took while the page joined leaves a gap the next press of that panel waits out once (issue #2140)', () => {
  const c = pressOrder();
  // The lease named deck01:57; deck01:58 went to the relay before the page's channel joined.
  c.order.counted(['deck01:57']);
  c.hear('deck01:59');
  c.advance(PRESS_HOLD_MS - 1);
  assert.deepEqual(c.ran, [], 'held for the press it never heard');
  c.advance(1);
  assert.deepEqual(c.ran, ['deck01:59'], 'given up on 58 at the bound');
  c.advance(PRESS_DRAW_MS);
  c.hear('deck01:60');
  assert.deepEqual(c.ran, ['deck01:59', 'deck01:60'], 'the next press runs at once');
});

test('a panel the relay named no count for sets its own with its first press, which never waits', () => {
  const c = pressOrder();
  // A key paired after this page answered, on a module that has pressed elsewhere before.
  c.order.counted(['deck01:57']);
  c.hear('deck02:42');
  assert.deepEqual(c.ran, ['deck02:42']);
  assert.equal(c.timers.length, 0);
});

test('a press ahead of its turn waits for the ones before it, then they run one gap apart', () => {
  const c = pressOrder();
  c.hear('deck01:1');
  c.advance(PRESS_DRAW_MS);
  c.hear('deck01:4');
  c.hear('deck01:3');
  assert.deepEqual(c.ran, ['deck01:1']);
  c.hear('deck01:2');
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:2'], 'the one that arrived runs in its task');
  c.advance(PRESS_DRAW_MS - 1);
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:2'], 'the next waits for the page to draw it');
  c.advance(1);
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:2', 'deck01:3']);
  c.advance(PRESS_DRAW_MS);
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:2', 'deck01:3', 'deck01:4']);
  assert.equal(c.timers.length, 0, 'nothing is held, so nothing is timed');
});

test('a press in its turn heard during a gap waits for the press held before it', () => {
  const c = pressOrder();
  c.hear('deck01:1');
  c.advance(PRESS_DRAW_MS);
  c.hear('deck01:3');
  c.hear('deck01:4');
  c.hear('deck01:2');
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:2']);
  c.hear('deck01:5');
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:2']);
  c.advance(PRESS_DRAW_MS * 3);
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:2', 'deck01:3', 'deck01:4', 'deck01:5']);
});

test('a press that never arrives is given up on at the bound, and everything held goes in order', () => {
  const c = pressOrder();
  c.hear('deck01:1');
  c.hear('deck01:5');
  c.advance(200);
  c.hear('deck01:3');
  c.advance(PRESS_HOLD_MS - 201);
  assert.deepEqual(c.ran, ['deck01:1'], 'one ms inside the bound of the press heard first');
  c.advance(1);
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:3'], 'press 3 is older, so it goes first');
  c.advance(PRESS_DRAW_MS);
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:3', 'deck01:5']);
  c.advance(PRESS_DRAW_MS);
  c.hear('deck01:6');
  assert.equal(c.ran.at(-1), 'deck01:6', 'in its turn again');
  c.advance(PRESS_DRAW_MS);
  assert.equal(c.timers.length, 0);
});

test('a press heard after the bound ran out, past another gap, has a bound of its own', () => {
  const c = pressOrder();
  c.hear('deck01:1');
  c.hear('deck01:3');
  c.hear('deck01:5');
  c.advance(PRESS_HOLD_MS);
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:3']);
  c.hear('deck01:7');
  c.advance(PRESS_DRAW_MS);
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:3', 'deck01:5']);
  c.advance(PRESS_HOLD_MS - 1);
  assert.equal(c.ran.length, 3, 'press 7 waits for press 6, from when press 5 ran');
  c.advance(1);
  assert.equal(c.ran.at(-1), 'deck01:7');
  c.advance(PRESS_DRAW_MS);
  assert.equal(c.timers.length, 0);
});

test('a late press runs at once, and the next in its turn waits for the page to draw it', () => {
  const c = pressOrder();
  c.hear('deck01:1');
  c.hear('deck01:3');
  c.advance(PRESS_HOLD_MS + PRESS_DRAW_MS);
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:3']);
  c.hear('deck01:2');
  c.hear('deck01:4');
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:3', 'deck01:2'], 'press 2, after its turn, has its one effect at once');
  c.advance(PRESS_DRAW_MS);
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:3', 'deck01:2', 'deck01:4']);
});

test('a repeat of a held press is dropped, and a late or repeated press goes on to its id check at once', () => {
  const c = pressOrder();
  c.hear('deck01:1');
  c.hear('deck01:3');
  c.hear('deck01:3');
  c.hear('deck01:1');
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:1'], "a repeat of a press that ran is the memory's to refuse");
  c.advance(PRESS_HOLD_MS);
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:1', 'deck01:3'], 'the held press ran once');
  c.hear('deck01:2');
  assert.equal(c.ran.at(-1), 'deck01:2', 'a press past the bound still has its effect');
});

test('a late or unnumbered press that runs during a gap starts a gap of its own, which the waiting press also waits out', () => {
  for (const between of ['deck01:1', 'nonumber']) {
    const c = pressOrder();
    c.hear('deck01:2');
    c.hear('deck01:3');
    c.advance(PRESS_DRAW_MS - 10);
    c.hear(between);
    assert.deepEqual(c.ran, ['deck01:2', between], 'it runs at once, inside the gap behind press 2');
    c.advance(10);
    assert.deepEqual(c.ran, ['deck01:2', between], `press 3 waits for the page to draw ${between} too`);
    c.advance(PRESS_DRAW_MS - 11);
    assert.equal(c.ran.length, 2);
    c.advance(1);
    assert.deepEqual(c.ran, ['deck01:2', between, 'deck01:3']);
    c.advance(PRESS_DRAW_MS);
    assert.equal(c.timers.length, 0);
  }
});

test("each panel has its own count, the draw gap is the page's, and an id with no number is never held", () => {
  const c = pressOrder();
  c.hear('deck01:1');
  c.hear('deck02:1');
  c.hear('deck01:3');
  c.hear('deck02:2');
  c.hear('nonumber');
  assert.deepEqual(c.ran, ['deck01:1', 'nonumber'], "another panel's press waits for the page to draw this one");
  c.advance(PRESS_DRAW_MS);
  assert.deepEqual(c.ran, ['deck01:1', 'nonumber', 'deck02:1']);
  c.advance(PRESS_DRAW_MS);
  assert.deepEqual(c.ran, ['deck01:1', 'nonumber', 'deck02:1', 'deck02:2'], 'and deck01 still waits for its press 2');
});

test('a panel with presses held keeps its count when many module starts pass', () => {
  const c = pressOrder();
  c.hear('deck01:1');
  c.hear('deck01:3');
  for (let i = 0; i < 100; i++) c.hear(`other${i}:1`);
  c.hear('deck01:2');
  // One press a gap, page-wide, in the order they started waiting: the hundred, then deck01's two.
  c.advance(PRESS_DRAW_MS * 103);
  assert.deepEqual(c.ran.filter((id) => id.startsWith('deck01')), ['deck01:1', 'deck01:2', 'deck01:3']);
  assert.equal(c.ran.length, 103);
});

test('panels waiting for the draw gap take it in turn, so a busy one cannot keep another waiting', () => {
  const c = pressOrder();
  c.hear('deckaa:1');
  c.hear('deckbb:1');
  for (let i = 2; i <= 40; i++) c.hear(`deckaa:${i}`);
  assert.deepEqual(c.ran, ['deckaa:1']);
  c.advance(PRESS_DRAW_MS);
  assert.deepEqual(c.ran, ['deckaa:1', 'deckbb:1'], 'deckbb waited first, so it goes first');
  c.advance(PRESS_DRAW_MS * 39);
  assert.equal(c.ran.length, 41);
  assert.deepEqual(c.ran.filter((id) => id.startsWith('deckaa')), Array.from({ length: 40 }, (_, i) => `deckaa:${i + 1}`));
});

test('stopping drops what is held and every timer', () => {
  const c = pressOrder();
  c.hear('deck01:1');
  c.advance(PRESS_DRAW_MS);
  c.hear('deck01:3');
  c.hear('deck01:4');
  c.hear('deck01:2');
  assert.equal(c.timers.length, 2, 'the bound and the gap');
  c.order.stop();
  assert.equal(c.timers.length, 0);
  c.advance(PRESS_HOLD_MS);
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:2']);
});

test("a press that throws does not strand another panel's press waiting behind it", () => {
  const c = pressOrder();
  c.hear('deckaa:1');
  c.order.arrive('deckbb:1', () => {
    throw new Error('the dispatcher threw');
  });
  c.hear('deckcc:1');
  assert.deepEqual(c.ran, ['deckaa:1']);
  assert.throws(() => c.advance(PRESS_DRAW_MS));
  c.advance(PRESS_DRAW_MS);
  assert.deepEqual(c.ran, ['deckaa:1', 'deckcc:1']);
});

test('a press that throws does not strand the ones behind it', () => {
  const c = pressOrder();
  c.hear('deck01:1');
  c.advance(PRESS_DRAW_MS);
  c.hear('deck01:3');
  assert.throws(() =>
    c.order.arrive('deck01:2', () => {
      throw new Error('the dispatcher threw');
    }),
  );
  c.advance(PRESS_DRAW_MS);
  assert.deepEqual(c.ran, ['deck01:1', 'deck01:3']);
});
