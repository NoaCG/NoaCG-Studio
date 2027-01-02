// guards: src/components/home/useRundownHistory.ts
// The history hook run for real over a fake store whose durable commits can be held, so the order
// of the authoring queue can be driven by hand (#2394).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as history from '../src/model/rundownHistory.ts';
import * as cuePress from '../src/model/cuePress.ts';
import * as heldRecords from '../src/model/heldRecords.ts';
import * as rowChoice from '../src/model/rowChoice.ts';
import * as draftSaveOrderModule from '../src/model/draftSaveOrder.ts';

const source = readFileSync(new URL('../src/components/home/useRundownHistory.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });

const deferred = () => Promise.withResolvers();
const tick = () => new Promise(done => setTimeout(done, 0));

function harness(extra = {}, carried = undefined) {
  let shows = [{ id: 'p', version: 2, name: 'Show', graphics: [{ id: 'g', name: 'G', template: {} }],
    cues: [{ id: 'a', sourceId: 'g', label: 'A', values: { name: 'one' } }, { id: 'b', sourceId: 'g', label: 'B', values: { name: 'one' } }], ...extra }];
  const recovery = deferred();
  const timers = [], holds = [], observers = new Set(), notes = [], cancelled = [], rebases = [], unsettled = new Set();
  /** Store reads: `count` every one, `whole` those of the whole store (`loadShows`), which parse every
   *  production in this browser; `loadEditableShow` reads the page's own production only (#3189).
   *  `slices`: the copies of a rundown the hook asked for. */
  const restoring = [], pressedInto = [];
  const reads = { count: 0, whole: 0, slices: 0 };
  /** What the held recovery writes once released, as `recoverPersonalCueDraft` answers it. */
  let recover = () => ({ settled: true });
  const put = next => {
    shows = next;
    const receipt = { sequence: 0, key: 'spx-gfx-shows', value: JSON.stringify(shows), account: 'me', hold: holds.shift() };
    // A held commit is a write still settling (`unsettledWrites`); its hold answers its error, if any.
    if (receipt.hold) {
      unsettled.add(receipt);
      receipt.settled = receipt.hold.then(error => { unsettled.delete(receipt); return error ?? null; });
    }
    for (const observe of observers) observe(receipt);
  };
  const stubs = {
    react: { useRef: value => ({ current: value }), useState: value => [typeof value === 'function' ? value() : value, () => {}], useEffect: run => { run(); } },
    '../../backend/teamProductions': { subscribeTeamState: () => () => {}, getTeamState: () => ({ saving: {}, heads: {} }) },
    '../../model/durableStore': {
      canAuthorAccount: () => true, isDurableStoreActive: () => true, libraryInUse: () => 'me', unsettledWrites: () => [...unsettled],
      captureDurableWrites: (key, write) => {
        const receipts = [], observe = receipt => { if (receipt.key === key) receipts.push(receipt); };
        observers.add(observe);
        try { return { result: write(), receipts }; } finally { observers.delete(observe); }
      },
      commitDurableReceipt: async receipt => (await receipt.hold) ?? null,
    },
    '../../model/shows': {
      loadShows: () => { reads.count += 1; reads.whole += 1; return structuredClone(shows); },
      loadEditableShow: (id, teamId) => { reads.count += 1; return JSON.parse(JSON.stringify(shows)).find(s => s.id === id && s.teamId === teamId); },
      recoverPersonalCueDraft: async () => { await recovery.promise; return recover(); },
      restorePersonalRundown: async (_id, expected, replacement) => {
        const { show, refused } = history.replaceRundown(shows[0], expected, replacement);
        if (refused) return { status: 'refused', error: refused };
        // A held Undo is judged again in its transaction, over what was written meanwhile.
        const held = restoring.shift();
        if (held) {
          await held;
          if (!history.sameRundown(history.rundownSlice(shows[0]), expected)) return { status: 'failed', error: 'changed' };
        }
        put([show]); return { status: 'saved' };
      },
    },
    '../../model/rundownHistory': { ...history, rundownSlice: show => { reads.slices += 1; return history.rundownSlice(show); } },
    '../../model/cuePress': cuePress,
    '../../model/heldRecords': heldRecords,
    '../../model/rowChoice': rowChoice,
    '../../model/draftSaveOrder': draftSaveOrderModule,
  };
  const module = { exports: {} }, events = {};
  vm.runInNewContext(outputText, {
    module, exports: module.exports, require: name => stubs[name], structuredClone, Promise, JSON, Set, Map, Error,
    setTimeout: run => { timers.push(run); },
    window: { addEventListener: (type, run) => { events[type] = run; }, removeEventListener() {} },
  });
  const hook = module.exports.useRundownHistory(shows[0], () => {}, message => notes.push(message), () => null, () => cancelled.push(true),
    (from, to) => rebases.push([from.id, from.values.name, to.values.name]), undefined, carried, (press, from, to) => pressedInto.push([from.values, to.values]));
  const cue = id => shows[0].cues.find(c => c.id === id);
  /** The checked writer `updateShowCueChecked` stands for: refuses a cue whose text moved. */
  const setName = (id, name) => expected => {
    if (history.cueFieldsKey(cue(id)) !== expected) return { shows, error: 'changed' };
    put([{ ...shows[0], cues: shows[0].cues.map(c => c.id === id ? { ...c, values: { name } } : c) }]);
    return { shows, error: null };
  };
  /** The recovery, once released, writes `name` into cue `id` (its owed text) and reports the change. */
  const recovers = (id, name, after = () => {}) => { recover = () => {
    const before = history.rundownSlice(shows[0]);
    put([{ ...shows[0], cues: shows[0].cues.map(c => c.id === id ? { ...c, values: { name } } : c) }]);
    const change = { before, after: history.rundownSlice(shows[0]) };
    after();
    return { settled: true, change };
  }; };
  /** The recovery commits `name` into cue `id` over the stored `base` while a later write of this
   *  page still holds the mirror: the mirror is left as it is, as `conditionalDurableWrite` leaves it. */
  const recoversUnderLaterWrite = (id, base, name) => { recover = () => {
    const at = value => history.rundownSlice({ ...shows[0], cues: shows[0].cues.map(c => c.id === id ? { ...c, values: { name: value } } : c) });
    return { settled: true, change: { before: at(base), after: at(name) } };
  }; };
  /** A goal of this page: the score is written into cue a outside the history's edits. */
  const goal = (score, id = 'a') => hook.cuePress([{ cueId: id, values: { score } }], () => {
    put([{ ...shows[0], cues: shows[0].cues.map(c => c.id === id ? { ...c, values: { ...c.values, score } } : c) }]);
    return shows;
  });
  const setValues = (id, values) => () => {
    put([{ ...shows[0], cues: shows[0].cues.map(c => c.id === id ? { ...c, values: { ...c.values, ...values } } : c) }]);
    return { shows, error: null };
  };
  /** A checked save that keeps the cue's other values, as the page's does. */
  const setLabel = (id, label) => () => {
    put([{ ...shows[0], cues: shows[0].cues.map(c => c.id === id ? { ...c, label } : c) }]);
    return { shows, error: null };
  };
  const setScore = (id, score, label = cue(id).label) => () => {
    put([{ ...shows[0], cues: shows[0].cues.map(c => c.id === id ? { ...c, label, values: { ...c.values, score } } : c) }]);
    return { shows, error: null };
  };
  return { hook, cue, goal, setValues, setLabel, setScore, shows: () => shows, restoring, pressedInto, timers, key: id => history.cueFieldsKey(cue(id)), setName, recovers, recoversUnderLaterWrite, holds,
    pause: () => events['noacg-account-authoring'](), dataChanged: () => events['spx-data-changed'](), reads, notes, cancelled, rebases, recovery,
    remove: id => () => { put([{ ...shows[0], cues: shows[0].cues.filter(c => c.id !== id) }]); return { shows, error: null }; },
    elsewhere: change => { shows = [change(structuredClone(shows[0]))]; } };
}

test('a group opened behind a queued draft write snapshots after it, so the new typing survives (#2394)', async () => {
  const h = harness();
  const stall = deferred();
  // An earlier write is stalled on its durable commit.
  h.holds.push(stall.promise);
  h.hook.beginGroup('a:name', h.cue('a'));
  const first = h.hook.writeDraft('a', h.setName('a', 'two'));
  await tick();
  // A later save of the same cue queues behind it (selecting another cue starts it).
  const second = h.hook.writeDraft('a', h.setName('a', 'three'));
  // Typing starts at once on another cue, while that save is still queued.
  h.hook.beginGroup('b:name', h.cue('b'));
  const typed = h.hook.writeDraft('b', h.setName('b', 'typed'));
  stall.resolve();
  assert.deepEqual(await Promise.all([first, second, typed]), [true, true, true]);
  await h.hook.closeGroup();
  await h.hook.settle();
  assert.equal(h.cue('b').values.name, 'typed', 'the new draft is stored');
  assert.equal(h.cue('a').values.name, 'three');
  assert.equal(h.cancelled.length, 0, 'the typing was never discarded');
  assert.ok(!h.notes.includes(history.RUNDOWN_CHANGED), 'the history was not cleared');
  // Both groups are steps: Undo takes the new typing back, then the earlier cue's edit.
  assert.equal(await h.hook.restore('undo'), true);
  assert.equal(h.cue('b').values.name, 'one');
  assert.equal(await h.hook.restore('undo'), true);
  assert.equal(h.cue('a').values.name, 'one');
});

test('a change made elsewhere while the queue was busy is not taken in as the new group\'s start (#2394)', async () => {
  const h = harness();
  assert.equal(await h.hook.write(() => h.setName('a', 'two')(h.key('a')), 'Edit cue'), true);
  // A recovery that checks nothing holds the queue; another tab renames cue a meanwhile.
  const recovered = h.hook.recoverDraft({}, () => true);
  await tick();
  h.hook.beginGroup('b:name', h.cue('b'));
  h.elsewhere(show => { show.cues[0].label = 'Renamed elsewhere'; return show; });
  h.recovery.resolve();
  await recovered;
  await h.hook.settle();
  assert.ok(h.notes.includes(history.RUNDOWN_CHANGED), 'the change is reported and the history cleared');
});

test('typing started on a cue while its recovery is queued is saved over the recovered text, undo kept (#2839)', async () => {
  const h = harness();
  h.recovers('a', 'owed');
  const recovered = h.hook.recoverDraft({ cueId: 'a' }, () => true);
  await tick();
  // The operator types on cue a from the record as the page still shows it, before the recovery lands.
  h.hook.beginGroup('a:name', h.cue('a'));
  const typed = h.hook.writeDraft('a', h.setName('a', 'typed'));
  h.recovery.resolve();
  assert.deepEqual(await Promise.all([recovered, typed]), [true, true]);
  await h.hook.closeGroup();
  await h.hook.settle();
  assert.equal(h.cue('a').values.name, 'typed', 'the typing is stored over the recovered text');
  assert.equal(h.cancelled.length, 0, 'the typing was never discarded');
  assert.ok(!h.notes.includes(history.RUNDOWN_CHANGED), 'the history was not cleared');
  assert.deepEqual(h.rebases, [['a', 'one', 'owed']], 'the cue draft is told its base moved (#2885)');
  // Undo takes the typing back to the recovered text, then the recovery back.
  assert.equal(await h.hook.restore('undo'), true);
  assert.equal(h.cue('a').values.name, 'owed');
  assert.equal(await h.hook.restore('undo'), true);
  assert.equal(h.cue('a').values.name, 'one');
});

test('a recovery that lands after typing made it no longer owed is still a step, so the history stays whole (#2839)', async () => {
  const h = harness();
  assert.equal(await h.hook.write(() => h.setName('b', 'two')(h.key('b')), 'Edit cue'), true);
  // The page stops owing the recovery once typing starts; this one was already past its check.
  let owed = true;
  h.recovers('a', 'owed');
  const recovered = h.hook.recoverDraft({ cueId: 'a' }, () => owed);
  await tick();
  owed = false;
  h.hook.beginGroup('a:name', h.cue('a'));
  const typed = h.hook.writeDraft('a', h.setName('a', 'typed'));
  h.recovery.resolve();
  assert.deepEqual(await Promise.all([recovered, typed]), [true, true]);
  await h.hook.closeGroup();
  await h.hook.settle();
  assert.equal(h.cue('a').values.name, 'typed');
  assert.equal(h.cancelled.length, 0, 'the typing was never discarded');
  assert.ok(!h.notes.includes(history.RUNDOWN_CHANGED), 'the history was not cleared');
  assert.equal(await h.hook.restore('undo'), true);
  assert.equal(h.cue('a').values.name, 'owed');
  assert.equal(await h.hook.restore('undo'), true);
  assert.equal(h.cue('a').values.name, 'one');
  assert.equal(await h.hook.restore('undo'), true);
  assert.equal(h.cue('b').values.name, 'one', 'the edit before the recovery is still a step');
});

test('typing on another cue while a recovery lands is untouched and the history kept (#2839)', async () => {
  const h = harness();
  h.recovers('a', 'owed');
  const recovered = h.hook.recoverDraft({ cueId: 'a' }, () => true);
  await tick();
  h.hook.beginGroup('b:name', h.cue('b'));
  const typed = h.hook.writeDraft('b', h.setName('b', 'typed'));
  h.recovery.resolve();
  assert.deepEqual(await Promise.all([recovered, typed]), [true, true]);
  await h.hook.closeGroup();
  await h.hook.settle();
  assert.equal(h.cue('a').values.name, 'owed');
  assert.equal(h.cue('b').values.name, 'typed');
  assert.equal(h.cancelled.length, 0);
  assert.ok(!h.notes.includes(history.RUNDOWN_CHANGED));
  assert.deepEqual(h.rebases, [], 'a typing on another cue keeps its base');
  assert.equal(await h.hook.restore('undo'), true);
  assert.equal(h.cue('b').values.name, 'one');
  assert.equal(await h.hook.restore('undo'), true);
  assert.equal(h.cue('a').values.name, 'one');
});

test('typing whose base is not the text the recovery replaced is not moved onto it (#2839)', async () => {
  const h = harness();
  h.recovers('a', 'owed');
  const recovered = h.hook.recoverDraft({ cueId: 'a' }, () => true);
  await tick();
  h.hook.beginGroup('a:name', { ...h.cue('a'), values: { name: 'other' } });
  const typed = h.hook.writeDraft('a', h.setName('a', 'typed'));
  h.recovery.resolve();
  assert.deepEqual(await Promise.all([recovered, typed]), [true, false]);
  await h.hook.settle();
  assert.equal(h.cue('a').values.name, 'owed', 'a typing from another text never overwrites the recovery');
  assert.ok(h.notes.includes(history.RUNDOWN_CHANGED), 'the drop is reported');
  assert.equal(h.cancelled.length, 1, 'the typing is discarded');
  assert.deepEqual(h.rebases, [], 'nor is its base moved');
  assert.equal(await h.hook.restore('undo'), false, 'nothing is left to undo');
});

test('a change elsewhere to another cue just after the recovery landed still keeps the typing on its cue (#2839)', async () => {
  const h = harness();
  h.recovers('a', 'owed', () => h.elsewhere(show => { show.cues[1].label = 'Renamed elsewhere'; return show; }));
  const recovered = h.hook.recoverDraft({ cueId: 'a' }, () => true);
  await tick();
  h.hook.beginGroup('a:name', h.cue('a'));
  const typed = h.hook.writeDraft('a', h.setName('a', 'typed'));
  h.recovery.resolve();
  assert.deepEqual(await Promise.all([recovered, typed]), [true, true]);
  await h.hook.closeGroup();
  await h.hook.settle();
  assert.equal(h.cue('a').values.name, 'typed', 'the typing is stored over the recovered text');
  assert.equal(h.cancelled.length, 0, 'the typing was never discarded');
  // The history had nothing to lose; the typing is still one step back to the recovered text.
  assert.equal(await h.hook.restore('undo'), true);
  assert.equal(h.cue('a').values.name, 'owed');
});

test('a change made elsewhere folded into the recovery is reported, never recorded as the start (#2839)', async () => {
  const h = harness();
  assert.equal(await h.hook.write(() => h.setName('b', 'two')(h.key('b')), 'Edit cue'), true);
  h.recovers('a', 'owed');
  const recovered = h.hook.recoverDraft({ cueId: 'a' }, () => true);
  await tick();
  h.hook.beginGroup('a:name', h.cue('a'));
  // Another tab renames cue b before the recovery reads the store.
  h.elsewhere(show => { show.cues[1].label = 'Renamed elsewhere'; return show; });
  const typed = h.hook.writeDraft('a', h.setName('a', 'typed'));
  h.recovery.resolve();
  assert.deepEqual(await Promise.all([recovered, typed]), [true, true]);
  await h.hook.closeGroup();
  await h.hook.settle();
  assert.ok(h.notes.includes(history.RUNDOWN_CHANGED), 'the change is reported and the history cleared');
  assert.equal(h.cue('a').values.name, 'typed', 'the typing is kept through the clear');
  assert.equal(h.cancelled.length, 0);
});

test('an untracked recovery written under typing on its cue moves the typing and tells the cue draft (#2885)', async () => {
  const h = harness();
  h.hook.beginGroup('a:name', h.cue('a'));
  // The page's recovery of an owed edit with no stream goes through the history as a save of its own.
  const recovered = h.hook.writeDraft('a', h.setName('a', 'owed'), structuredClone(h.cue('a')));
  const typed = h.hook.writeDraft('a', h.setName('a', 'typed'));
  assert.deepEqual(await Promise.all([recovered, typed]), [true, true]);
  await h.hook.settle();
  assert.equal(h.cue('a').values.name, 'typed');
  assert.deepEqual(h.rebases, [['a', 'one', 'owed']], 'only the recovery moved the base, not the typing\'s own save');
});

test('a typing\'s own saves never tell the cue draft its base moved (#2885)', async () => {
  const h = harness();
  h.hook.beginGroup('a:name', h.cue('a'));
  assert.equal(await h.hook.writeDraft('a', h.setName('a', 'two')), true);
  assert.equal(await h.hook.writeDraft('a', h.setName('a', 'three')), true);
  await h.hook.settle();
  assert.deepEqual(h.rebases, []);
});

test('a typing whose cue this page deleted goes with it, and its late save changes nothing', async () => {
  const h = harness();
  h.hook.beginGroup('a:name', h.cue('a'));
  await h.hook.closeGroup();
  assert.equal(await h.hook.write(h.remove('a'), 'Delete cue'), true);
  assert.equal(await h.hook.writeDraft('a', h.setName('a', 'typed')), false);
  await h.hook.settle();
  assert.ok(!h.notes.includes(history.RUNDOWN_CHANGED), 'the history was not cleared');
  assert.deepEqual(h.rebases, []);
  assert.equal(await h.hook.restore('undo'), true, 'the delete is still a step');
  assert.equal(h.cue('a').values.name, 'one');
});

/** #2885: typing starts on cue a while a recovery is out, and the page hides while the recovery's
 *  transaction is committing: the hide's save of the typing is in the mirror, unsettled, and the
 *  recovery commits behind it without touching the mirror. */
async function hideDuringRecoveryCommit() {
  const h = harness();
  h.recoversUnderLaterWrite('a', 'one', 'owed');
  const recovered = h.hook.recoverDraft({ cueId: 'a' }, () => true);
  await tick();
  h.hook.beginGroup('a:name', h.cue('a'));
  const refusal = deferred();
  h.holds.push(refusal.promise);
  const retained = h.hook.retainDraft('a', h.setName('a', 'typed'));
  assert.equal(h.cue('a').values.name, 'typed', 'the hide\'s save is in the mirror');
  h.recovery.resolve();
  await tick();
  /** The hide's save is refused in its transaction (the store holds the recovered text): the mirror
   *  rolls back to the store. */
  const refuse = () => {
    h.elsewhere(show => { show.cues[0].values = { name: 'owed' }; return show; });
    refusal.resolve(history.RUNDOWN_CHANGED);
  };
  return { h, recovered, retained, refuse };
}

test('a recovery that committed under a hide\'s save moves the typing once that save is refused (#2885)', async () => {
  const { h, recovered, retained, refuse } = await hideDuringRecoveryCommit();
  refuse();
  assert.deepEqual(await Promise.all([recovered, retained]), [true, false]);
  assert.deepEqual(h.rebases, [['a', 'one', 'owed']], 'the cue draft moves its base to the recovered text');
  // The typing stays owed after the refused hide save: its next save lands over the recovered text.
  assert.equal(await h.hook.writeDraft('a', h.setName('a', 'typed')), true);
  await h.hook.closeGroup();
  await h.hook.settle();
  assert.equal(h.cue('a').values.name, 'typed', 'the typing is not lost');
  assert.equal(h.cancelled.length, 0, 'the typing was never discarded');
  assert.ok(!h.notes.includes(history.RUNDOWN_CHANGED), 'the history was not cleared');
  assert.equal(await h.hook.restore('undo'), true);
  assert.equal(h.cue('a').values.name, 'owed', 'the recovered text is one Undo away');
  assert.equal(await h.hook.restore('undo'), true);
  assert.equal(h.cue('a').values.name, 'one');
});

test('a recovery waiting on a hide\'s save moves nothing once the editing session changed (#2885)', async () => {
  const { h, recovered, refuse } = await hideDuringRecoveryCommit();
  h.pause();
  refuse();
  assert.equal(await recovered, true);
  await h.hook.settle();
  assert.deepEqual(h.rebases, [], 'no base moves for a session that ended');
  assert.equal(await h.hook.restore('undo'), false, 'no step was recorded');
});

test('a store change with nothing to judge it against reads nothing, and one with a step still clears the history (#2509)', async () => {
  const h = harness();
  // Another writer edits a cue while this page holds no step, group or pending save: the write's
  // own task must not also parse and copy the whole store here, a Take pressed meanwhile waits on it.
  h.elsewhere(show => { show.cues[0].label = 'Edited elsewhere'; return show; });
  h.reads.count = 0;
  h.dataChanged();
  assert.equal(h.reads.count, 0, 'no whole-store read with an empty history');
  assert.ok(!h.notes.includes(history.RUNDOWN_CHANGED));
  // With a recorded step the same kind of change is still read, found and reported.
  assert.equal(await h.hook.write(() => h.setName('a', 'two')(h.key('a')), 'Edit cue'), true);
  await h.hook.settle();
  h.elsewhere(show => { show.cues[1].label = 'Edited elsewhere too'; return show; });
  h.reads.count = 0;
  h.dataChanged();
  assert.ok(h.reads.count > 0, 'a recorded step is judged against the store');
  assert.ok(h.notes.includes(history.RUNDOWN_CHANGED), 'the change elsewhere is reported and the history cleared');
});

test('with no step left but typing kept, a later change elsewhere is still read and reported (#2509)', async () => {
  const h = harness();
  h.hook.beginGroup('a:name', h.cue('a'));
  assert.equal(await h.hook.writeDraft('a', h.setName('a', 'typed')), true);
  await h.hook.closeGroup();
  await h.hook.settle();
  // A change elsewhere to another cue clears the history but keeps the typing on cue a: the
  // history now holds no step, only the slice the typing is kept at.
  h.elsewhere(show => { show.cues[1].label = 'Elsewhere one'; return show; });
  h.dataChanged();
  const reported = h.notes.filter(n => n === history.RUNDOWN_CHANGED).length;
  assert.equal(reported, 1);
  assert.equal(h.cancelled.length, 0, 'the typing is kept');
  assert.equal(await h.hook.restore('undo'), false, 'no step is left');
  // That kept slice is still something to judge against: the next change elsewhere is read.
  h.elsewhere(show => { show.cues[1].label = 'Elsewhere two'; return show; });
  h.reads.count = 0;
  h.dataChanged();
  assert.ok(h.reads.count > 0, 'the kept slice is judged against the store');
  assert.equal(h.notes.filter(n => n === history.RUNDOWN_CHANGED).length, reported + 1, 'and the change is reported');
});

test('a change elsewhere is judged without a whole-store read or a copy, with a step or a kept slice (#3189)', async () => {
  const h = harness();
  const clone = globalThis.structuredClone;
  /** Copies and whole-store reads made by one change elsewhere, and whether it was reported. */
  const judge = change => {
    const notes = h.notes.length;
    h.elsewhere(change);
    let copies = 0;
    globalThis.structuredClone = value => { copies += 1; return clone(value); };
    h.reads.count = 0; h.reads.whole = 0; h.reads.slices = 0;
    try { h.dataChanged(); } finally { globalThis.structuredClone = clone; }
    return { copies: copies + h.reads.slices, read: h.reads.count, whole: h.reads.whole, reported: h.notes.length > notes };
  };
  // One step, the typing on cue a: the first change elsewhere is read and clears the history.
  h.hook.beginGroup('a:name', h.cue('a'));
  assert.equal(await h.hook.writeDraft('a', h.setName('a', 'typed')), true);
  await h.hook.closeGroup();
  await h.hook.settle();
  assert.deepEqual(judge(show => { show.cues[1].label = 'Elsewhere one'; return show; }), { copies: 0, read: 1, whole: 0, reported: true });
  assert.equal(h.cancelled.length, 0, 'the typing on cue a is kept');
  // A kept slice: every later change elsewhere is read again, still without a copy.
  for (const label of ['Elsewhere two', 'Elsewhere three']) {
    assert.deepEqual(judge(show => { show.cues[1].label = label; return show; }), { copies: 0, read: 1, whole: 0, reported: true });
    assert.equal(h.cancelled.length, 0, 'the typing on cue a is still kept');
  }
  // The kept slice is what the store holds, so a change to the typed cue is still found.
  assert.deepEqual(judge(show => { show.cues[0].values = { name: 'other' }; return show; }), { copies: 0, read: 1, whole: 0, reported: true });
  assert.equal(h.cancelled.length, 1, 'the typing goes once its text changed elsewhere');
});

/** What cue a holds, in short. */
const held = h => `${h.cue('a').label} ${h.cue('a').values.score}`;
const told = h => h.notes.filter(note => note === history.RUNDOWN_CHANGED).length;

test('a goal of this page keeps the steps, and Undo and Redo never move the score (#4592)', async () => {
  const h = harness();
  h.goal('0');
  assert.equal(await h.hook.write(h.setLabel('a', 'Edited'), 'Edit cue'), true);
  await h.hook.settle();
  h.goal('1'); h.dataChanged(); h.goal('2'); h.dataChanged();
  assert.equal(told(h), 0);
  assert.equal(await h.hook.restore('undo'), true); assert.equal(held(h), 'A 2');
  h.goal('3'); h.dataChanged();
  assert.equal(await h.hook.restore('redo'), true); assert.equal(held(h), 'Edited 3');
  assert.equal(await h.hook.restore('undo'), true); assert.equal(held(h), 'A 3');
  assert.equal(told(h), 0);
});

test('a goal over a typed score leaves no step for it, and one about more keeps the rest (#4592)', async () => {
  const h = harness();
  h.goal('0');
  assert.equal(await h.hook.write(h.setLabel('b', 'Older'), 'Edit cue'), true);
  assert.equal(await h.hook.write(h.setScore('a', '5'), 'Edit cue'), true);
  await h.hook.settle();
  h.goal('6');
  assert.equal(await h.hook.restore('undo'), true, 'the older edit is next');
  assert.equal(h.cue('b').label, 'B'); assert.equal(held(h), 'A 6');
  assert.equal(await h.hook.write(h.setScore('a', '7', 'Named'), 'Edit cue'), true);
  await h.hook.settle();
  h.goal('8');
  assert.equal(await h.hook.restore('undo'), true); assert.equal(held(h), 'A 8');
  assert.equal(told(h), 0);
});

test('a goal while a save, or typing in the same or another cue, is under way belongs to it (#4592)', async () => {
  for (const id of ['a', 'b']) {
    const h = harness(), stall = deferred();
    h.goal('0');
    h.holds.push(stall.promise);
    h.hook.beginGroup(`${id}:label`, h.cue(id));
    const typed = h.hook.writeDraft(id, h.setLabel(id, 'Typed'));
    await tick();
    h.goal('1');
    const second = h.hook.writeDraft(id, h.setLabel(id, 'Typed on'));
    h.goal('2');
    stall.resolve();
    assert.deepEqual(await Promise.all([typed, second]), [true, true]);
    await h.hook.closeGroup(); await h.hook.settle();
    assert.equal(h.cue(id).label, 'Typed on'); assert.equal(h.cue('a').values.score, '2');
    assert.equal(h.cancelled.length, 0, 'the typing goes on');
    assert.equal(await h.hook.restore('undo'), true);
    assert.equal(h.cue(id).label, id.toUpperCase()); assert.equal(h.cue('a').values.score, '2');
    assert.equal(told(h), 0);
    assert.deepEqual(h.pressedInto.at(-1).map(values => values.score), ['1', '2']);
  }
});

test('a goal while an Undo is being stored stops nothing: the edit is undone and the score stays (#4592)', async () => {
  const h = harness(), stall = deferred();
  h.goal('0');
  assert.equal(await h.hook.write(h.setLabel('a', 'Edited'), 'Edit cue'), true);
  await h.hook.settle();
  h.restoring.push(stall.promise);
  const undone = h.hook.restore('undo');
  await tick();
  h.goal('1');
  stall.resolve();
  assert.equal(await undone, true); assert.equal(held(h), 'A 1');
  assert.equal(await h.hook.restore('redo'), true); assert.equal(held(h), 'Edited 1');
  assert.equal(told(h), 0);
});

test('a change made elsewhere before or after a goal is still found, and said once (#4592)', async () => {
  const theirs = show => { show.cues[1].label = 'Elsewhere'; return show; };
  for (const first of [true, false]) {
    const h = harness();
    h.goal('0');
    assert.equal(await h.hook.write(h.setLabel('a', 'Edited'), 'Edit cue'), true);
    await h.hook.settle();
    if (first) h.elsewhere(theirs);
    h.goal('1');
    if (!first) h.elsewhere(theirs);
    h.dataChanged(); h.dataChanged();
    assert.equal(told(h), 1);
    assert.equal(await h.hook.restore('undo'), false);
    assert.equal(held(h), 'Edited 1'); assert.equal(h.cue('b').label, 'Elsewhere');
  }
});

test('a goal that was not stored changes no step (#4592)', async () => {
  const h = harness();
  h.goal('0');
  assert.equal(await h.hook.write(h.setLabel('a', 'Edited'), 'Edit cue'), true);
  await h.hook.settle();
  h.hook.cuePress([{ cueId: 'a', values: { score: '1' } }], () => h.shows());
  h.dataChanged();
  assert.equal(await h.hook.restore('undo'), true); assert.equal(held(h), 'A 0');
  assert.equal(told(h), 0);
});

test('Undo waits for a goal on its way, for a limited time, and takes only the step it was pressed for (#4592)', async () => {
  const ready = async () => {
    const h = harness();
    h.goal('0');
    await h.hook.write(h.setLabel('a', 'Older'), 'Edit cue');
    await h.hook.write(h.setLabel('a', 'Edited'), 'Edit cue');
    await h.hook.settle(); await tick();
    return h;
  };
  const undo = h => h.hook.press('undo', async () => true);
  let h = await ready(), landed = h.hook.pressOut();
  assert.equal(undo(h), true); assert.equal(undo(h), true);
  await tick(); assert.equal(held(h), 'Edited 0', 'nothing moves before the goal is in');
  h.goal('1'); landed();
  await tick(); await tick(); await h.hook.settle();
  assert.equal(held(h), 'A 1', 'both presses, in their order');

  h = await ready(); landed = h.hook.pressOut();
  undo(h); h.timers.at(-1)(false);
  await tick(); assert.equal(held(h), 'Edited 0');
  assert.ok(h.notes.includes('A value is still on its way. Press Undo again.'));
  h.goal('1'); landed();
  undo(h);
  await tick(); await tick(); await h.hook.settle();
  assert.equal(held(h), 'Older 1', 'pressed again, it works');

  h = await ready(); landed = h.hook.pressOut();
  undo(h);
  await new Promise(done => setTimeout(done, 5));
  await h.hook.write(h.setLabel('a', 'Newer'), 'Edit cue');
  h.goal('1'); landed();
  await tick(); await tick(); await h.hook.settle();
  assert.equal(held(h), 'Newer 1', 'an edit made since is not the one that was meant');
});

test('a waiting Undo whose step the goal took does nothing, and the next one takes the step below (#4592)', async () => {
  // The score typed and saved as a step; and typed with its group still open, its save landed or held.
  for (const typed of ['step', 'open', 'saving']) {
    const h = harness(), landed = h.hook.pressOut(), stall = deferred();
    h.goal('0');
    await h.hook.write(h.setLabel('b', 'Older'), 'Edit cue');
    if (typed === 'step') await h.hook.write(h.setScore('a', '5'), 'Edit cue');
    else {
      if (typed === 'saving') h.holds.push(stall.promise);
      h.hook.beginGroup('a:score', h.cue('a'));
      const saved = h.hook.writeDraft('a', h.setScore('a', '5'));
      if (typed === 'open') await saved;
    }
    await tick();
    const undo = () => h.hook.press('undo', async () => true);
    undo(); await tick();
    h.goal('6'); stall.resolve(); landed();
    for (let i = 0; i < 4; i++) await tick();
    await h.hook.settle();
    assert.deepEqual([h.cue('b').label, h.cue('a').values.score], ['Older', '6'], typed);
    undo();
    for (let i = 0; i < 4; i++) await tick();
    await h.hook.settle();
    assert.deepEqual([h.cue('b').label, h.cue('a').values.score], ['B', '6'], typed);
    assert.equal(told(h), 0);
  }
});

test('typing begun while an Undo waits is kept, and the Undo asks to be pressed again (#4592)', async () => {
  // It waits for the goal, or for the write that the goal's turn is behind.
  for (const wait of ['press', 'write']) {
    const h = harness(), stall = deferred();
    h.goal('0');
    if (wait === 'write') h.holds.push(stall.promise);
    const edited = h.hook.write(h.setLabel('a', 'Edited'), 'Edit cue');
    if (wait === 'press') { await edited; await h.hook.settle(); }
    await tick();
    const landed = wait === 'press' ? h.hook.pressOut() : () => stall.resolve();
    h.hook.press('undo', async () => true);
    await tick(); await new Promise(done => setTimeout(done, 5));
    h.hook.beginGroup('b:label', h.cue('b'));
    landed();
    await tick(); await tick();
    assert.equal(await h.hook.writeDraft('b', h.setLabel('b', 'Typed')), true);
    await h.hook.settle();
    assert.equal(h.cue('b').label, 'Typed'); assert.equal(held(h), 'Edited 0');
    assert.equal(h.cancelled.length, 0);
    assert.ok(h.notes.includes('The rundown was edited meanwhile. Press Undo again.'));
    assert.equal(told(h), 0);
  }
});

test('an ordinary Undo still takes an edit asked for before it, however late that is written (#4592)', async () => {
  const later = () => new Promise(done => setTimeout(done, 5));
  const finish = async h => { for (let i = 0; i < 4; i++) await tick(); await h.hook.settle(); };
  // An action that waits for a typed text's save, with a goal on its way or without.
  for (const goal of [false, true]) {
    const h = harness(), stall = deferred();
    h.goal('0');
    await h.hook.write(h.setLabel('b', 'Older'), 'Edit cue');
    h.holds.push(stall.promise);
    h.hook.beginGroup('a:label', h.cue('a'));
    const at = Date.now(), typed = h.hook.writeDraft('a', h.setLabel('a', 'Typed'));
    const action = typed.then(() => h.hook.write(h.setLabel('b', 'Action'), 'Edit cue', 'Edit cue', at));
    await later();
    const landed = goal && h.hook.pressOut();
    h.hook.press('undo', async () => { await action; return true; });
    await later(); stall.resolve(); await action;
    if (goal) { h.goal('1'); landed(); }
    await finish(h);
    assert.deepEqual([h.cue('b').label, h.cue('a').label], ['Older', 'Typed']);
  }
  // An edit that the Undo's own flush writes, some milliseconds in.
  const h = harness();
  await h.hook.write(h.setLabel('b', 'Older'), 'Edit cue');
  h.hook.press('undo', () => { const from = Date.now(); while (Date.now() < from + 3); return h.hook.write(h.setLabel('b', 'Flushed'), 'Edit cue'); });
  await finish(h);
  assert.equal(h.cue('b').label, 'Older');
  assert.ok(!h.notes.some(note => note?.includes('edited meanwhile')));
});

test('a row chosen for two cues is one press: no step, and an older step undoes what it did and not the row', async () => {
  const h = harness();
  h.goal('0'); h.goal('0', 'b');
  assert.equal(await h.hook.write(h.setLabel('b', 'Edited'), 'Edit cue'), true);
  await h.hook.settle();
  let writes = 0;
  h.hook.cuePress([{ cueId: 'a', values: { score: '40' } }, { cueId: 'b', values: { score: '40' } }], () => {
    writes += 1;
    h.elsewhere((show) => { for (const cue of show.cues) if (cue.id !== 'c') cue.values = { ...cue.values, score: '40' }; return show; });
    return h.shows();
  }, true);
  h.dataChanged();
  assert.deepEqual([writes, told(h), h.pressedInto.length], [1, 0, 2], 'both cues are told, once each');
  assert.equal(await h.hook.restore('undo'), true);
  assert.deepEqual([h.cue('b').label, h.cue('b').values.score, h.cue('a').values.score], ['B', '40', '40']);
  assert.equal(await h.hook.restore('undo'), false, 'the row is no step');
});

test('typing goes with a row that somebody else chose, also where the cue looks the same; a note goes on (#5372)', async () => {
  const field = (id, title, ftype = 'textfield') => ({ field: id, title, ftype, value: '' });
  const rows = ['Old Town', 'Harbour'].map((district, i) => ({ id: `r${i}`, values: { d: district, n: 'Reds', p: '0' } }));
  const cue = (id, sourceId, values) => ({ id, sourceId, label: id, values });
  const extra = {
    graphics: [{ id: 't', name: 'T', template: { fields: [field('f0', 'District')] } }, { id: 's', name: 'S', template: { fields: [field('f1', 'Name'), field('f2', 'Points', 'number'), field('f3', 'Place')] } }],
    datasets: [{ id: 'd', name: 'D', kind: 'generic', columns: [{ key: 'd', label: 'District' }, { key: 'n', label: 'Name' }, { key: 'p', label: 'Points' }], rows }],
    dashboardPages: [{ id: 'p', name: '', groups: [{ id: 'g', name: '', size: 'm', buttons: [{ id: 'l', kind: 'list', target: 'd', cues: ['topic', 'score'] }] }] }],
    cues: [cue('topic', 't', { f0: 'Old Town' }), cue('score', 's', { f1: 'Reds', f2: '0', f3: 'Top' })],
  };
  const choose = show => { show.cues[0].values.f0 = 'Harbour'; return show; };
  for (const [typed, goesOn] of [[{ f2: '3' }, false], [{ f3: 'Bottom' }, true], [{}, true]]) {
    for (const before of ['the save', 'the next look']) {
      let mine;
      const h = harness(extra, (_id, from, to, oneText, rowFields) => !!history.carriedCueText(from, { ...mine, note: 'n' }, to, oneText, rowFields));
      mine = { label: 'score', note: null, values: { ...h.cue('score').values, ...typed } };
      h.hook.beginGroup('score:x', h.cue('score'));
      await h.hook.settle();
      h.elsewhere(choose);
      if (before === 'the next look') h.dataChanged();
      const saved = await h.hook.writeDraft('score', () => h.setScore('score', 'typed')());
      assert.equal(h.cue('score').values.score, goesOn ? 'typed' : undefined, `${JSON.stringify(typed)}, chosen before ${before}`);
      assert.equal(h.cancelled.length > 0, !goesOn);
      if (!goesOn) { assert.equal(saved, false); assert.ok(h.notes.includes(history.RUNDOWN_CHANGED), 'and it is said'); }
    }
  }
  // A row chosen on this page is its own.
  const h = harness(extra, () => false);
  h.hook.beginGroup('score:x', h.cue('score'));
  await h.hook.settle();
  h.hook.cuePress([{ cueId: 'topic', values: { f0: 'Harbour' } }], () => h.elsewhere(choose), true);
  h.dataChanged();
  assert.equal(h.cancelled.length, 0);
  // Nor is one that is being saved while somebody changes something else; a choice of theirs meanwhile is.
  for (const theirs of ['a note', 'a choice']) {
    const load = harness(extra, () => false), stall = deferred();
    const put = (id, values) => () => { load.elsewhere(show => { Object.assign(show.cues.find(c => c.id === id).values, values); return show; }); };
    load.holds.push(stall.promise);
    const loading = load.hook.write(() => load.setScore('score', 'x')() && (put('topic', { f0: 'Harbour' })(), { shows: load.shows(), error: null }), 'Load row');
    await tick();
    load.hook.beginGroup('score:x', load.cue('score'));
    const typed = load.hook.writeDraft('score', () => load.setScore('score', '5')());
    if (theirs === 'a note') load.elsewhere(show => { show.cues[0].note = 'theirs'; return show; });
    else put('topic', { f0: 'Old Town' })();
    stall.resolve();
    await Promise.all([loading, typed]);
    await load.hook.settle();
    assert.equal(load.cue('score').values.score, theirs === 'a note' ? '5' : 'x', theirs);
  }
  // A hidden page saves a row loaded here at once; typing goes on over it.
  const hidden = harness(extra, () => false);
  hidden.hook.beginGroup('topic:f0', hidden.cue('topic'));
  await hidden.hook.settle();
  await hidden.hook.retainDraft('topic', hidden.setValues('topic', { f0: 'Harbour' }));
  assert.equal(await hidden.hook.writeDraft('topic', hidden.setValues('topic', { f0: 'Harbour 1' })), true);
  assert.deepEqual([hidden.cue('topic').values.f0, hidden.cancelled.length], ['Harbour 1', 0]);
});

/** Typing in cue a of a production of one account: `type` gives the text, `save` hands it over as the page does. */
function typingAlone() {
  const text = cue => ({ label: cue.label, note: cue.note ?? null, values: { ...cue.values } });
  let mine, revision = 0;
  const h = harness({}, (_id, from, to, oneText, rowFields) => {
    const next = history.carriedCueText(from, mine, to, oneText, rowFields);
    if (next) mine = next;
    return !!next;
  });
  const type = (name, fresh = false) => {
    mine = { ...(fresh || !mine ? text(h.cue('a')) : mine) };
    mine.values = { ...mine.values, name };
    h.hook.beginGroup('a:name', fresh ? h.cue('a') : null);
  };
  const writes = [];
  /** The checked write of the text as it stood when it was asked for, with what was taken in since. */
  const write = () => {
    const fields = mine;
    return (expected, _options, carry) => {
      const next = carry ? carry(fields) : fields;
      writes.push(next?.values.name ?? null);
      if (!next || history.cueFieldsKey(h.cue('a')) !== expected) return { shows: h.shows(), error: history.RUNDOWN_CHANGED };
      return h.setValues('a', next.values)();
    };
  };
  const commit = () => ({ stream: 's', revision: ++revision });
  return { h, type, writes, text: () => mine,
    save: confirm => h.hook.writeDraft('a', write(), undefined, confirm, commit()),
    close: confirm => h.hook.retainDraft('a', write(), confirm, commit()),
    /** What another window stored in cue a, this page's refused write gone. */
    theirs: values => h.elsewhere(show => { show.cues[0].values = values; return show; }) };
}

test('one account: a save refused for a change elsewhere is made again over it, and Undo takes back the typing alone (#5476)', async () => {
  const t = typingAlone(), stalls = [deferred(), deferred()];
  t.h.holds.push(stalls[0].promise, stalls[1].promise);
  t.type('typed', true);
  const saved = t.save();
  // The editor goes on to another cue, and two changes come, one for each try.
  t.h.hook.beginGroup('b:name', t.h.cue('b'));
  for (const [at, score] of ['1', '2'].entries()) {
    await tick();
    t.theirs({ name: 'one', score });
    stalls[at].resolve(history.RUNDOWN_CHANGED);
  }
  assert.equal(await saved, true, 'the waiter gets the answer of the last try');
  assert.deepEqual(t.h.cue('a').values, { name: 'typed', score: '2' });
  assert.equal(t.writes.length, 3);
  await t.h.hook.closeGroup();
  await t.h.hook.settle();
  assert.equal(await t.h.hook.restore('undo'), true);
  assert.deepEqual(t.h.cue('a').values, { name: 'one', score: '2' });
});

test('one account: a store that fails, or the same field changed elsewhere, starts no further try (#5476)', async () => {
  for (const [error, name, kept] of [['storage is full', 'one', true], [history.RUNDOWN_CHANGED, 'theirs', false]]) {
    const t = typingAlone(), stall = deferred();
    t.h.holds.push(stall.promise);
    t.type('typed', true);
    const saved = t.save();
    await tick();
    t.theirs({ name });
    stall.resolve(error);
    assert.equal(await saved, false);
    assert.equal(t.writes.length, 1, error);
    assert.equal(t.h.cancelled.length, kept ? 0 : 1);
    assert.equal(t.h.cue('a').values.name, name);
  }
});

test('one account: a save that landed says so, whatever landed on top of it before the answer (#5476)', async () => {
  for (const [theirs, goesOn] of [[{ name: 'typed', score: '1' }, true], [{ name: 'theirs' }, false]]) {
    const t = typingAlone(), stall = deferred();
    t.h.holds.push(stall.promise);
    t.type('typed', true);
    const saved = t.save();
    await tick();
    t.type('typed on');
    t.theirs(theirs);
    stall.resolve();
    assert.equal(await saved, true);
    assert.equal(t.h.cancelled.length, goesOn ? 0 : 1);
    if (!goesOn) continue;
    assert.equal(await t.save(), true);
    assert.deepEqual(t.h.cue('a').values, { name: 'typed on', score: '1' });
  }
});

test('one account: this page\'s own closing save is no change elsewhere, and a refused one leaves the typing over theirs (#5476)', async () => {
  const t = typingAlone(), stall = deferred();
  t.h.holds.push(stall.promise);
  t.type('typed', true);
  await t.h.hook.settle();
  const closed = t.close();
  t.h.dataChanged();
  assert.deepEqual([t.h.cancelled.length, t.h.notes.length], [0, 0], 'its own text on the page');
  t.theirs({ name: 'one', score: '1' });
  stall.resolve(history.RUNDOWN_CHANGED);
  assert.equal(await closed, false);
  await tick();
  assert.deepEqual(t.text().values, { name: 'typed', score: '1' });
  assert.equal(t.h.cancelled.length, 0);
});

test('one account: after two closing saves with a save between them, a change elsewhere is still heard (#5476)', async () => {
  const t = typingAlone(), [first, second] = [deferred(), deferred()];
  t.h.holds.push(first.promise, second.promise);
  t.type('one page', true);
  await t.h.hook.settle();
  const closed = [t.close()];
  t.type('two pages');
  const saved = t.save();
  await tick();
  closed.push(t.close());
  first.resolve();
  await tick();
  second.resolve();
  await Promise.all([...closed, saved]);
  await t.h.hook.settle();
  t.type('two pages and on');
  const told = t.h.notes.length;
  t.theirs({ name: t.h.cue('a').values.name, score: '5' });
  t.h.dataChanged();
  assert.ok(t.h.notes.length > told, 'heard');
  assert.deepEqual(t.text().values, { name: 'two pages and on', score: '5' });
});
