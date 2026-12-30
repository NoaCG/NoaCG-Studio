// guards: src/control/outputRecovery.ts, src/control/airState.ts, src/output/main.ts, src/control/hostedReceiver.ts
//
// TYPED OGRAF DATA THROUGH A RELOAD (docs/work-specs/playout-ograf-contract/spec.md, E1.2b), in
// Node. The browser halves are e2e/output-typed-recovery.spec.ts (the real /output renderer: the
// typed baseline, the log below the reports, the renderer's round trip and the refusals) and
// e2e/hosted-control.spec.ts (the exported receiver refusing a typed row, #1761).
//   - AC-2, output replay and baseline: a report of typed data carries its envelope and steps; a
//     graphic no report banks is replayed from below the reports when its data on air is typed
//     (#1762), on as many tail pages as that takes; PROGRAM is rebuilt from the same baseline;
//   - AC-3, mixed versions: native recovery reads nothing new and replays nothing more;
//   - every limit pinned, and linear on hostile input.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './lib/tsResolve.mjs';

const {
  TYPED_STEPS_MAX, mayAirTyped, monitorBelowPages, monitorRecovery, monitorReplay, planOutputRecovery, rowsPastHold, reportedSteps, reportedTyped, stepsAfter, stepsBack, unreportedPages, unreportedRows, unreportedTypedRows,
} = await import('../src/control/outputRecovery.ts');
const { OGRAF_STANDARD, TYPED_VERSION, typedOutputGate } = await import('../src/model/ografTyped.ts');
const { airAtRequest, claimAndApply, moveLiveCue, restoreItems, seedFromResolve } = await import('../src/control/airState.ts');
const { createAppliedOnce } = await import('../src/control/commandRoads.ts');
const { NO_AIR } = await import('../src/control/playoutSession.ts');
const { CONTROL_TAIL_PAGE } = await import('../src/control/logFollow.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (file) => readFileSync(path.join(root, file), 'utf8');
const envelope = (values = { title: 'Results', round: 2, live: true }, v = TYPED_VERSION) => ({ v, kind: 'values', standard: OGRAF_STANDARD.commit, schema: 'hash', values });
const row = (seq, graphic, msg) => ({ id: seq, seq, graphic, msg });
const specs = { clocks: new Map(), pairs: new Map() };

test('a report says a graphic\'s typed data: its envelope as it came, and its steps from 0 to TYPED_STEPS_MAX', () => {
  assert.equal(TYPED_STEPS_MAX, 64);
  assert.equal(reportedTyped(null), null);
  assert.equal(reportedTyped({ data: { f0: 'x' }, state: { groups: { main: 'in' } } }), null, 'a native report says nothing');
  assert.equal(reportedTyped({ state: null }), null);
  const env = envelope();
  assert.deepEqual(reportedTyped({ state: { typed: env, steps: 3 } }), { typed: env, steps: 3, on: false });
  assert.deepEqual(reportedTyped({ state: { typed: env, steps: 64, on: true } }), { typed: env, steps: 64, on: true });
  assert.equal(reportedTyped({ state: { typed: env, on: 'yes' } }).on, false, 'only true is on');
  for (const steps of [65, -1, 1.5, '2', null, undefined, Number.NaN]) assert.equal(reportedTyped({ state: { typed: env, steps } }).steps, 0, String(steps));
  // An envelope that does not read is still reported as it came: the output's gate refuses it.
  assert.deepEqual(reportedTyped({ state: { typed: 'garbage' } }), { typed: 'garbage', steps: 0, on: false });
});

test('steps since an entrance: a play or a pose starts at 0, a next adds one up to the cap, a stop forgets', () => {
  assert.equal(stepsAfter(undefined, { t: 'play' }), 0);
  assert.equal(stepsAfter(5, { t: 'snap' }), 0);
  assert.equal(stepsAfter(0, { t: 'next' }), 1);
  assert.equal(stepsAfter(undefined, { t: 'next' }), undefined, 'no entrance seen, no count');
  assert.equal(stepsAfter(2, { t: 'update' }), 2);
  assert.equal(stepsAfter(2, { t: 'event' }), 2);
  assert.equal(stepsAfter(2, { t: 'stop' }), undefined);
  let steps = 0;
  for (let i = 0; i < 100; i += 1) steps = stepsAfter(steps, { t: 'next' });
  assert.equal(steps, TYPED_STEPS_MAX);
});

test('a graphic with no pose is rebuilt at the step it stood on: the output and PROGRAM read the steps its report counts', () => {
  assert.equal(reportedSteps({ state: { steps: 2 } }), 2);
  assert.equal(reportedSteps({ state: { groups: { main: 'in' }, steps: 2 } }), undefined, 'a pose holds the step');
  for (const report of [null, { state: null }, { state: {} }, { state: { steps: 65 } }, { state: { steps: '2' } }]) assert.equal(reportedSteps(report), 0, JSON.stringify(report));
  // Each step waits for the motion before it, all of them together at most this long.
  assert.deepEqual([stepsBack(0), stepsBack(1), stepsBack(3)], [[], [{ t: 'next', after: 3000 }], Array(3).fill({ t: 'next', after: 3000 })]);
  const cues = [{ id: 'match', values: { f0: 'Winter Open' } }];
  const moves = (air, states = {}, missed = undefined) => restoreItems(air, states, specs, undefined, missed).items.map((item) => item.msg.t);
  const boot = (state, rows = []) => {
    const live = { Match: { data: { f0: 'Winter Open' }, state, event: 10 } };
    const start = { ...NO_AIR, reports: live };
    return seedFromResolve(start, { liveCue: { Match: 'match' }, live }, rows, airAtRequest(start), cues, specs);
  };
  const next = { graphic: 'Match', msg: { t: 'next' } };
  assert.deepEqual(moves(boot({ steps: 1 })), ['update', 'play', 'update', 'next'], 'the page opens on the maps, as air shows them');
  assert.deepEqual(moves(boot({ steps: 1 }, [next])), ['update', 'play', 'update', 'next', 'next'], 'a step after the report follows it, once');
  assert.deepEqual(moves(boot(null)), ['update', 'play', 'update'], 'a report from an older output counts none');
  // The entrance is among the rows after the report: its own steps are the only ones.
  assert.deepEqual(moves(boot({ steps: 3 }, [{ graphic: 'Match', msg: { t: 'play' } }, next])), ['update', 'update', 'play', 'next']);
  assert.deepEqual(moves(boot({ groups: { main: 'maps' }, steps: 3 }), { Match: { groups: { main: 'maps' } } }), ['update', 'snap', 'update'], 'a pose is not stepped past');
  // Commands applied here, then a new PROGRAM stage: every step since the entrance, those no stage took once.
  let air = moveLiveCue(NO_AIR, { Match: 'match' }, ['Match']);
  for (const t of ['play', 'next', 'next']) air = claimAndApply(air, [{ graphic: 'Match', msg: { t } }], createAppliedOnce(), specs, 0).air;
  assert.deepEqual(moves(air, {}, new Map([['Match', [next]]])).filter((t) => t !== 'update'), ['play', 'next', 'next']);
  air = claimAndApply(air, [{ graphic: 'Match', msg: { t: 'stop' } }], createAppliedOnce(), specs, 0).air;
  assert.deepEqual(air.steps, {}, 'an exit forgets them');
});

test('#1762: a graphic on air that no report banks, with typed data on air, gets its commands from below the reports', () => {
  const typedTake = { t: 'update', data: {}, typed: envelope() };
  // First Take ever typed, then 1200 rows of another graphic, which reported at the end.
  const rows = [row(1, 'Strap', typedTake), row(2, 'Strap', { t: 'play' }), row(3, 'Strap', { t: 'next' }), row(4, 'Strap', { t: 'live', data: {} })];
  for (let seq = 5; seq <= 1204; seq += 1) rows.push(row(seq, 'Bug', { t: 'update', data: { f0: String(seq) } }));
  const plan = planOutputRecovery(['Strap', 'Bug'], { Bug: { data: {}, event: 1204 } });
  assert.equal(plan.followFrom, 1204, 'the replay starts above the Take: the defect');
  assert.deepEqual(unreportedTypedRows(['Strap'], rows).map((r) => r.seq), [1, 2, 3], 'its commands, never its status rows');
  // A data road's text leaves it typed; an operator's native update ends it, as on the output.
  assert.deepEqual(unreportedTypedRows(['Strap'], [...rows, row(1205, 'Strap', { t: 'update', data: { f0: 'x' }, src: 'api' })]).length, 4);
  assert.deepEqual(unreportedTypedRows(['Strap'], [...rows, row(1205, 'Strap', { t: 'update', data: { f0: 'x' } })]), []);
  // An envelope this build cannot read replays too: the output refuses and holds it again.
  assert.equal(unreportedTypedRows(['Strap'], [row(1, 'Strap', { t: 'update', data: {}, typed: envelope({}, 9) })]).length, 1);
  // A graphic not asked about, or a native one, gets nothing: native recovery is unchanged.
  assert.deepEqual(unreportedTypedRows(['Bug'], rows), []);
  assert.deepEqual(unreportedTypedRows([], rows), []);
});

test('#1769: PROGRAM reads below the reports as the output does: a typed first Take, then a native graphic that reported', () => {
  const env = envelope();
  const rows = [
    row(1, 'Strap', { t: 'update', data: {}, typed: env }),
    row(2, 'Strap', { t: 'play' }),
    row(3, 'Strap', { t: 'live', data: {} }),
    row(4, 'Bug', { t: 'update', data: { f0: 'B' } }),
    row(5, 'Bug', { t: 'play' }),
    row(6, 'Bug', { t: 'next' }),
  ];
  const live = { Bug: { data: { f0: 'B' }, state: { groups: { main: 'in' } }, event: 5 } };
  const onAir = ['Strap', 'Bug'];
  const { followFrom, snapshotAt } = planOutputRecovery(onAir, live);
  assert.equal(followFrom, 5);
  const below = rows.filter((r) => r.id <= followFrom);
  const above = rows.filter((r) => r.id > followFrom);
  const replay = monitorRecovery(onAir, live, below, above);
  // The output's own rule for the log below the reports, then the rows after them.
  assert.deepEqual(replay.map((item) => item.msg), [...unreportedRows(['Strap'], below), ...above].map((r) => r.msg));
  const cues = [{ id: 'strap', values: { f0: 'native' } }, { id: 'bug', values: {} }];
  const rebuild = (sinceReports) => {
    const boot = { ...NO_AIR, reports: live };
    const seeded = seedFromResolve(boot, { liveCue: { Strap: 'strap', Bug: 'bug' }, live }, sinceReports, airAtRequest(boot), cues, specs);
    return restoreItems(seeded, {}, specs, seeded.bootLive).items.filter((item) => item.graphic === 'Strap');
  };
  // Before: the rows after the reports alone, and Strap came back on its native cue values.
  assert.deepEqual(rebuild(monitorReplay(onAir, snapshotAt, above)).map((item) => item.msg.typed), [undefined, undefined, undefined]);
  // Now PROGRAM airs the envelope the output airs, with its entrance.
  assert.deepEqual(rebuild(replay), [
    { graphic: 'Strap', msg: { t: 'update', data: {}, typed: env } },
    { graphic: 'Strap', msg: { t: 'play', settled: true } },
  ]);
  // Typed, Out, then a native Take below the reports: the native data airs, on the output and here.
  const retaken = [...below.slice(0, 2), row(3, 'Strap', { t: 'stop' }), row(4, 'Strap', { t: 'update', data: { f0: 'N' } }), row(5, 'Strap', { t: 'play' })];
  assert.deepEqual(unreportedTypedRows(['Strap'], retaken), [], 'the output reads it native');
  const native = rebuild(monitorRecovery(onAir, live, retaken, above));
  assert.deepEqual(native.map((item) => [item.msg.t, item.msg.typed, item.msg.data?.f0]), [['update', undefined, 'N'], ['play', undefined, undefined], ['update', undefined, 'N']]);
  // The monitor reads below where the output does: from every report's seq baseline, on or off
  // air, within the same ceiling, and never off the numbered log or with no seq baseline at all.
  const below40 = (reports, numbered = true) => monitorBelowPages(reports, numbered, CONTROL_TAIL_PAGE, 40);
  assert.equal(below40({ Bug: { event: 9, seq: 1203 } }), unreportedPages(1203, true, CONTROL_TAIL_PAGE, 40));
  assert.equal(below40({ Bug: { event: 9, seq: 25_000 } }), 0, 'past the ceiling, none, as on the output');
  assert.equal(below40({ Bug: { event: 9, seq: 25_000 }, Off: { event: 2, seq: 100 } }), 1, 'an off-air report counts, as the output plans from it');
  assert.equal(below40({ Bug: { event: 9, seq: 1203 } }, false), 0);
  assert.equal(below40({ Bug: { event: 9 } }), 0);
  // A graphic its report banks reads nothing below, and nothing below changes a log with no unreported layer.
  assert.deepEqual(monitorRecovery(['Bug'], live, below, above).map((item) => item.msg), above.map((r) => r.msg));
});

test('the read below the reports takes every page up to followFrom within the catch-up ceiling, or none, and nothing by row id', () => {
  assert.equal(CONTROL_TAIL_PAGE, 500);
  const main = source('src/output/main.ts');
  // The ceiling lives with the rule, so the output and a PROGRAM monitor (#1769) read the same one.
  const ceiling = Number(/export const MAX_CATCH_UP_PAGES = (\d+);/.exec(source('src/control/outputRecovery.ts'))[1]);
  assert.match(main, /\n {2}MAX_CATCH_UP_PAGES,\n[^}]*\} from '\.\.\/control\/outputRecovery';/);
  assert.doesNotMatch(main, /const MAX_CATCH_UP_PAGES/);
  assert.equal(ceiling, 40);
  const pages = (followFrom, seq = true) => unreportedPages(followFrom, seq, CONTROL_TAIL_PAGE, ceiling);
  assert.equal(pages(1203), 3);
  assert.equal(pages(499), 1);
  assert.equal(pages(500), 2);
  assert.equal(pages(19_999), 40, 'up to the ceiling, every page');
  assert.equal(pages(20_000), 0, 'past it none: never half a history, never a longer wait than the catch-up');
  assert.equal(pages(0), 0, 'nothing below the start');
  assert.equal(pages(1203, false), 0, 'protocol 1 has no head to say what is on air');
  assert.match(main, /unreportedPages\(followFrom, !!seqMode, CONTROL_TAIL_PAGE, MAX_CATCH_UP_PAGES\)/);
  // The output asks it for every graphic on air (the head) with no report, typed or not (G2
  // section 4: a Take no output ran, then a reload, brings back its values), puts their rows first,
  // and leaves a read it could not finish out whole.
  assert.match(main, /\(key\) => !resolved\.live\[key\] && headOn\.get\(key\) === true,\n/);
  assert.match(main, /const unreportedTyped = unreportedRows\(unreported, below\);/);
  assert.match(main, /if \(!tail\.ok \|\| tail\.value\.reset\) \{\n\s+below = \[\];/, 'a failed page or a republish leaves the whole read out');
  assert.match(main, /missed = unreportedTyped\.concat\(missed\);/);
  // A typed cue is never published, so a published cue on air is native: nothing more is read.
  const published = new Set(['native-cue']);
  assert.equal(mayAirTyped('native-cue', published), false);
  assert.equal(mayAirTyped('typed-cue', published), true);
  assert.equal(mayAirTyped(null, published), true, 'a direct trigger may carry typed data');
  assert.equal(mayAirTyped(undefined, published), true);
  assert.match(source('src/model/productionData.ts'), /export const preparedCue = \(cue: \{ selection\?: unknown; typed\?: unknown \}\): boolean => cue\.selection === undefined && cue\.typed === undefined;/);
});

test('the output banks typed data in its report, rebuilds it through the gate, and native reports are as they were', () => {
  const main = source('src/output/main.ts');
  // The report: native data unchanged; a typed graphic's data empty, its envelope and steps in state.
  assert.match(main, /const data = airingTyped \? \{\} : \(mergedData\.get\(graphic\) \?\? \{\}\);/);
  assert.match(main, /const typedState = airingTyped \? \{ \.\.\.\(withLook \?\? \{\}\), typed: typedEnvelope\.get\(graphic\), steps: stepsSince\.get\(graphic\) \?\? 0, on: liveGraphics\.has\(graphic\) \} : stepped;/);
  // An imported OGraf package's answers ride beside it (E3.2a), never in place of it.
  assert.match(main, /const withOgraf = ograf \? \{ \.\.\.\(typedState \?\? \{\}\), ograf \} : typedState;/);
  // What the output has run (G2 section 1) rides beside both, by sequence only.
  assert.match(main, /const state = seqMode \? \{ \.\.\.\(withOgraf \?\? \{\}\), run: runNow\(\) \} : withOgraf;/);
  // By row id there is no head: a typed report's own `on` puts a graphic with no pose back on air.
  assert.match(main, /\(headOn\.get\(key\) === true \|\| \(!seqMode && reportedTyped\(reports\[key\]\)\?\.on === true\)\) &&/);
  // Only a held graphic keeps its bank where it is.
  assert.match(main, /if \(typedRefused\.has\(graphic\)\) \{\n\s+forcedReports\.delete\(graphic\);/);
  assert.match(main, /if \(seq <= at \|\| typedRefused\.has\(graphic\)\) continue;/);
  // The boot: the baseline goes through the same gate a command does.
  assert.match(main, /const gate = typedOutputGate\(typed, key, msg\);/);
  // A baseline that does not read is held, with its reason, and airs nothing.
  const state = { held: new Map(), airing: new Set() };
  assert.deepEqual(typedOutputGate(state, 'Strap', { t: 'update', data: {}, typed: envelope({ f0: 'x' }, 2) }), { apply: false, changed: true });
  assert.match(state.held.get('Strap'), /cannot read this command/);
});

test('PROGRAM is rebuilt from a typed report: its envelope and look, its pose or steps, then the rows after it', () => {
  const look = { v: 1, frame: { dx: 10, dy: 0, s: 1, ox: 0, oy: 0 } };
  const env = envelope();
  const live = { Board: { data: {}, state: { typed: env, steps: 2, appearance: look }, event: 10 } };
  const boot = { ...NO_AIR, reports: live };
  const after = [{ graphic: 'Board', msg: { t: 'next' } }];
  const seeded = seedFromResolve(boot, { liveCue: { Board: 'c1' }, live }, after, airAtRequest(boot), [{ id: 'c1', values: { round: '1' } }], specs);
  assert.deepEqual(seeded.typedAired, { Board: env });
  assert.deepEqual(seeded.typedSteps, { Board: [{ t: 'next' }, { t: 'next' }, { t: 'next' }] });
  assert.deepEqual(restoreItems(seeded, {}, specs).items, [
    { graphic: 'Board', msg: { t: 'update', data: {}, typed: env, appearance: look } },
    { graphic: 'Board', msg: { t: 'play', settled: true } },
    { graphic: 'Board', msg: { t: 'next', settled: true } },
    { graphic: 'Board', msg: { t: 'next', settled: true } },
    { graphic: 'Board', msg: { t: 'next' } },
  ]);
  // A chosen step this page aired is put back without its animation too (#5019).
  const jumped = { ...NO_AIR, liveCue: { Board: 'c1' }, typedAired: { Board: env }, typedSteps: { Board: [{ t: 'play' }, { t: 'step', step: { goto: 2 } }] } };
  assert.deepEqual(restoreItems(jumped, {}, specs).items.slice(1).map((item) => item.msg), [{ t: 'play', settled: true }, { t: 'step', step: { goto: 2, skipAnimation: true } }]);
  // With a pose, the pose is the step.
  const posed = { Board: { data: {}, state: { typed: env, steps: 0, groups: { main: 'in' } }, event: 10 } };
  const withPose = seedFromResolve({ ...NO_AIR, reports: posed }, { liveCue: { Board: 'c1' }, live: posed }, after, airAtRequest(NO_AIR), [], specs);
  assert.deepEqual(restoreItems(withPose, {}, specs).items.map((item) => item.msg.t), ['update', 'snap', 'update', 'next'], 'the data again after the pose');
  // A later native report ends an envelope the page held from before.
  const nativeNow = { Board: { data: { f0: 'B' }, state: null, event: 20 } };
  const ended = seedFromResolve({ ...seeded, reports: nativeNow }, { liveCue: { Board: 'c1' }, live: nativeNow }, [], airAtRequest(seeded), [], specs);
  assert.deepEqual([ended.typedAired, ended.typedSteps], [{}, {}]);
  // At boot, a report whose envelope does not read is a graphic the output holds: PROGRAM rebuilds
  // nothing from it, never its empty native data, and replays only the rows after it, so a native
  // Take there airs it again, as on the output.
  const unreadable = { Board: { data: {}, state: { typed: envelope({}, 9), steps: 1 }, event: 10 } };
  const nativeTake = [{ graphic: 'Board', msg: { t: 'update', data: { f0: 'NEW' } } }, { graphic: 'Board', msg: { t: 'play' } }];
  // Its Take is drawn settled: a rebuild is no press (#5019).
  const atRest = (rows) => rows.map((item) => (item.msg.t === 'play' ? { ...item, msg: { ...item.msg, settled: true } } : item));
  // Rows before such an update stay held, as on the output: a stop goes, a play or a step does not.
  const heldFirst = [{ graphic: 'Board', msg: { t: 'play' } }, { graphic: 'Board', msg: { t: 'next' } }, { graphic: 'Board', msg: { t: 'stop' } }, ...nativeTake];
  // A typed update this build reads releases it with no entrance, as on the output and the hosted page.
  const typedAfterHeld = [{ graphic: 'Board', msg: { t: 'play' } }, { graphic: 'Board', msg: { t: 'update', data: {}, typed: env } }];
  for (const [rows, expected] of [[[], []], [nativeTake, nativeTake], [heldFirst, [heldFirst[2], ...nativeTake]], [typedAfterHeld, [typedAfterHeld[1]]]]) {
    const held = seedFromResolve({ ...NO_AIR, reports: unreadable }, { liveCue: { Board: 'c1' }, live: unreadable }, rows, airAtRequest(NO_AIR), [{ id: 'c1', values: { f0: 'x' } }], specs);
    assert.deepEqual(restoreItems(held, {}, specs).items, atRest(expected));
  }
  // A native Take of it while the read was out (#2162) releases it: a fresh stage later rebuilds what
  // the Take aired, not the hold.
  const marked = moveLiveCue({ ...NO_AIR, reports: unreadable }, { Board: 'c2' }, ['Board']);
  const taken = claimAndApply(marked, nativeTake.map((item) => ({ ...item, msg: { ...item.msg, oid: 't1' } })), createAppliedOnce(), specs, 0).air;
  const released = seedFromResolve(taken, { liveCue: { Board: 'c1' }, live: unreadable }, [], airAtRequest({ ...NO_AIR, reports: unreadable }), [], specs);
  assert.deepEqual(restoreItems(released, {}, specs).items.map((item) => item.msg.t), ['update', 'play', 'update']);
  // Its place and size still go back first (rule 4), as the output puts them back on the graphic it holds.
  const heldLook = { Board: { data: {}, state: { typed: envelope({}, 9), appearance: look }, event: 10 } };
  const withLook = seedFromResolve({ ...NO_AIR, reports: heldLook }, { liveCue: { Board: 'c1' }, live: heldLook }, nativeTake, airAtRequest(NO_AIR), [], specs);
  assert.deepEqual(restoreItems(withLook, {}, specs).items, [{ graphic: 'Board', msg: { t: 'update', data: {}, appearance: look } }, ...atRest(nativeTake)]);
  // A command the output ignores while it holds, applied here while the read was out, keeps the
  // hold: the seed keeps the report, and the boot recovery rebuilds its look and nothing else.
  const atHeld = { ...NO_AIR, reports: heldLook };
  for (const during of [[{ t: 'next' }], [{ t: 'event', event: 'go', payload: { f0: 'y' } }], [{ t: 'play' }], [{ t: 'update', data: {}, typed: envelope({}, 9) }]]) {
    const commanded = claimAndApply(atHeld, during.map((msg, i) => ({ graphic: 'Board', msg: { ...msg, oid: `h${i}` } })), createAppliedOnce(), specs, 0).air;
    const kept = seedFromResolve(commanded, { liveCue: { Board: 'c1' }, live: heldLook }, [], airAtRequest(atHeld), [{ id: 'c1', values: { f0: 'x' } }], specs);
    assert.deepEqual(kept.reports, heldLook, `${during[0].t}: the report stays`);
    assert.deepEqual(restoreItems(kept, {}, specs, kept.bootLive).items, [{ graphic: 'Board', msg: { t: 'update', data: {}, appearance: look } }], `${during[0].t}: held`);
  }
  // A native update there ends the hold, as on the output: PROGRAM rebuilds what this page aired.
  const update = claimAndApply(atHeld, [{ graphic: 'Board', msg: { t: 'update', data: { f0: 'NEW' }, oid: 'u1' } }], createAppliedOnce(), specs, 0).air;
  const freed = seedFromResolve(update, { liveCue: { Board: 'c1' }, live: heldLook }, [], airAtRequest(atHeld), [{ id: 'c1', values: { f0: 'x' } }], specs);
  assert.equal(freed.reports.Board, undefined);
  assert.deepEqual(restoreItems(freed, {}, specs, freed.bootLive).items.map((item) => item.msg.t), ['update', 'play', 'update']);
  // The last command that decides it counts: an unreadable envelope after that update holds it again.
  const reheld = claimAndApply(update, [{ graphic: 'Board', msg: { t: 'update', data: {}, typed: envelope({}, 9), oid: 'u2' } }], createAppliedOnce(), specs, 0).air;
  const heldAgain = seedFromResolve(reheld, { liveCue: { Board: 'c1' }, live: heldLook }, [], airAtRequest(atHeld), [{ id: 'c1', values: { f0: 'x' } }], specs);
  assert.deepEqual(heldAgain.reports, heldLook);
  // With no such command here, the rows after the report decide: one that ended the hold on air still
  // releases a graphic stepped here meanwhile, whose rows the seed no longer replays.
  const next = claimAndApply(atHeld, [{ graphic: 'Board', msg: { t: 'next', oid: 'n1' } }], createAppliedOnce(), specs, 0).air;
  const airedAfterReport = seedFromResolve(next, { liveCue: { Board: 'c1' }, live: heldLook }, nativeTake, airAtRequest(atHeld), [{ id: 'c1', values: { f0: 'x' } }], specs);
  assert.equal(airedAfterReport.reports.Board, undefined);
  assert.deepEqual(restoreItems(airedAfterReport, {}, specs, airedAfterReport.bootLive).items.map((item) => item.msg.t), ['update', 'play', 'update']);
  // A report whose envelope does not read rebuilds nothing typed from it.
  const later = { Board: { data: {}, state: { typed: envelope({}, 9), steps: 1 }, event: 10 } };
  const unread = seedFromResolve({ ...NO_AIR, reports: later }, { liveCue: { Board: 'c1' }, live: later }, [], airAtRequest(NO_AIR), [], specs);
  assert.deepEqual(unread.typedAired, {});
  // A native report rebuilds exactly as before.
  const native = { Board: { data: { f0: 'A' }, state: { groups: { main: 'in' } }, event: 10 } };
  const nativeAir = seedFromResolve({ ...NO_AIR, reports: native }, { liveCue: { Board: 'c1' }, live: native }, after, airAtRequest(NO_AIR), [], specs);
  assert.deepEqual(nativeAir.typedAired, {});
  assert.deepEqual(restoreItems(nativeAir, {}, specs).items, [
    { graphic: 'Board', msg: { t: 'update', data: { f0: 'A' } } },
    { graphic: 'Board', msg: { t: 'snap', snap: { main: 'in' } } },
    { graphic: 'Board', msg: { t: 'update', data: { f0: 'A' } } },
    { graphic: 'Board', msg: { t: 'next' } },
  ]);
  // A PROGRAM monitor holds the rows past a typed hold through the shared helper.
  assert.deepEqual(rowsPastHold([{ msg: { t: 'update', data: {}, typed: envelope({}, 9) } }, { msg: { t: 'play' } }]), [], 'an unreadable envelope keeps the hold');
});

test('the exported receiver refuses a typed row whole and holds, in ES5', () => {
  // The block is generated text an export embeds; its typed rule is read from the source here (the
  // module imports the app's backend config) and walked in a browser by e2e/hosted-control.spec.ts.
  const text = source('src/control/hostedReceiver.ts');
  const rule = text.slice(text.indexOf("  var refused = '';"), text.indexOf('  // Apply one command through'));
  assert.match(rule, /function held\(m\)/);
  assert.match(text, / {4}if \(held\(m\)\) return;\n/);
  // Chromium 71 (CasparCG 2.3) parses it: no syntax past ES5.
  const es5 = rule.replace('${JSON.stringify(RECEIVER_TYPED_REFUSAL)}', '"refused"');
  new Function(`${es5}; return held;`);
  assert.doesNotMatch(es5, /=>|\?\.|\?\?|\blet\b|\bconst\b|`/);
});

test('linear on hostile input: the steps, the rows below the reports and an envelope as large as the bounds allow', () => {
  const started = performance.now();
  for (const steps of [1e308, -1e308, 2 ** 53]) assert.equal(reportedTyped({ state: { typed: null, steps } }).steps, 0);
  const rows = Array.from({ length: 200_000 }, (_, i) => row(i, i % 2 ? 'Strap' : 'Bug', i % 3 ? { t: 'update', data: {}, typed: {} } : { t: 'next' }));
  assert.equal(unreportedTypedRows(['Strap'], rows).length, 100_000);
  let deep = 'x';
  for (let i = 0; i < 100_000; i += 1) deep = [deep];
  const state = { held: new Map(), airing: new Set() };
  assert.equal(typedOutputGate(state, 'Strap', { t: 'update', data: {}, typed: envelope({ deep }) }).apply, false);
  assert.ok(performance.now() - started < 1500, `${performance.now() - started} ms`);
});
