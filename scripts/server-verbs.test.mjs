// guards: src/control/serverVerbs.ts
//
// ONE VERB ON THE PLAYOUT SERVER AND ITS FOLD, run in Node with the Bridge faked (docs/BRIDGE.md §5,
// docs/CLIP_PLAYBACK_PLAN.md §6.6): the refusal said at the press, the settings and the store read
// at the press, the draft saved after the verb (live-publishing W1), a Play-through folder's stray copies taken off first,
// each accepted action folded, and the server read again once. The order is pinned, since the page's
// verbs depend on it. Moved out of ProductionPage in the production-page refactor's phase 5; what
// each action looks like is scripts/server-playout.test.mjs, and the browser half is
// e2e/playout-cues.spec.ts, e2e/playout-clock.spec.ts and e2e/playout-folders.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { changeEnding, changesEndingOnAir, changeVmixEnding, finishVmixAllOut, outVmixTake, outVmixUnnamed, runAndRecord, runVmixAndRecord } = await import('../src/control/serverVerbs.ts');
const { slotAddress } = await import('../src/control/playoutSlots.ts');
const { stoppedOutcome, serverTakesOut } = await import('../src/control/serverTakesOut.ts');
const { throughPlaces } = await import('../src/control/serverPlayout.ts');
const { rundownView } = await import('../src/model/rundownRows.ts');
const { createFolderPlayout } = await import('../src/control/folderPlayout.ts');
const { createPlayoutSession } = await import('../src/control/playoutSession.ts');
const { createServerPlayoutStore } = await import('../src/control/serverPlayoutStore.ts');
const { applyReading, applyVmixReading, NO_OWNERSHIP, vmixCueUnsure, vmixWithoutCue } = await import('../src/control/serverState.ts');

const slot = (channel, layer) => ({ adapter: 'casparcg', channel, layer });
const SETTINGS = { channel: 1, layer: 20, clipChannel: 2 };
const SLOTS = {
  itemSlot: (s, item) => slot(item.channel ?? s.channel, item.layer),
  folderSlot: (s, folder) => slot(folder.slot?.channel ?? s.clipChannel, folder.slot?.layer ?? 10),
};
const vt = (id, extra = {}) => ({ id, adapter: 'casparcg', kind: 'media', name: id.toUpperCase(), layer: 10, channel: 2, mediaKind: 'movie', frames: 250, fps: 25, ...extra });
const strap = { id: 's', adapter: 'casparcg', kind: 'template', name: 'STRAP', layer: 21, channel: 1 };
const cue = (id, sourceId, extra = {}) => ({ id, sourceId, source: 'playout', label: id.toUpperCase(), values: {}, ...extra });
const tick = () => new Promise((resolve) => setImmediate(resolve));

function rundownOf(cues, items, folders = []) {
  const { members } = rundownView({ cues, folders });
  return { cues, items, folders, members, places: throughPlaces(cues, items, folders), itemOf: (c) => items.find((i) => i.id === c.sourceId) ?? null, slots: SLOTS };
}

/** The page's io with every call written to `log`, in order. `states` script the Bridge's answers. */
function harness({ states = [], flush, settings = () => SETTINGS, values = () => ({ f0: 'Anna' }), onAir = {} } = {}) {
  const log = [];
  const sent = [];
  let generation = 0;
  let clock = 1000;
  const store = createServerPlayoutStore();
  store.apply((parts) => ({ ...parts, ownership: { ...NO_OWNERSHIP, onAir } }));
  const apply = store.apply;
  const recorded = {
    ownership: store.ownership,
    timing: store.timing,
    apply: (fold) => {
      log.push('fold');
      apply(fold);
    },
  };
  const io = {
    act: async (s, action) => {
      log.push(`act ${action.verb} ${action.slot.channel}-${action.slot.layer}`);
      sent.push({ settings: s, action });
      const state = states.shift() ?? 'ok';
      if (state !== 'ok') return { state, detail: `refused (${state})`, ...(state === 'replaced' ? { state: 'server', replaced: true } : {}) };
      generation += 1;
      return { state, detail: 'connected', generation, session: 's1', ...(action.verb === 'take' || action.verb === 'sequence' ? { instance: `s1.${generation}` } : {}) };
    },
    loadSettings: () => {
      log.push('settings');
      return settings();
    },
    now: () => {
      log.push('now');
      return (clock += 1);
    },
    wake: () => log.push('wake'),
    flush: () => {
      log.push('flush');
      return flush ? flush() : Promise.resolve();
    },
    cueView: (c) => {
      log.push(`view ${c.id}`);
      return { values: values() };
    },
  };
  return { store, recorded, io, log, sent };
}

const intentOf = (rundown, c, verb, extra = {}) => ({ cue: c, item: rundown.itemOf(c), verb, label: 'Take', blocked: null, readable: true, rundown, ...extra });

test('a refused Take is said at once: nothing saved, read, sent, folded or woken', async () => {
  const r = rundownOf([cue('a', 'a')], [vt('a')]);
  const h = harness();
  const outcome = await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[0], 'take', { blocked: 'CasparCG is off for this production.' }));
  assert.deepEqual(outcome, { ok: false, note: 'Take was not sent: CasparCG is off for this production.', accepted: [] });
  assert.deepEqual(h.log, []);
});

test('the refusal holds up only a Take: Out goes whatever it says', async () => {
  const r = rundownOf([cue('a', 'a')], [vt('a')]);
  const h = harness({ onAir: { a: { cueId: 'a', slot: slot(2, 10) } } });
  const outcome = await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[0], 'out', { label: 'Out', blocked: 'CasparCG is off for this production.' }));
  assert.equal(outcome.ok, true);
  assert.deepEqual(h.sent.map((s) => s.action.verb), ['out']);
});

test('an Out given a place goes there also when its item is marked elsewhere, and leaves that mark (fix-4919.md M1)', async () => {
  const onAir = { a: { cueId: 'a', slot: slot(2, 10), instance: 's1.0' } };
  const h = harness({ onAir });
  const r = rundownOf([cue('a', 'a')], [vt('a')]);
  assert.equal((await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[0], 'out', { label: 'Out', options: { at: slot(3, 40) } }))).ok, true);
  assert.deepEqual(h.sent.map(({ action }) => [action.slot.layer, action.expectedInstance, action.expectedCue]), [[40, undefined, 'a']]);
  assert.deepEqual(h.recorded.ownership.get().onAir, onAir);
  // Another cue of the same item is marked there: this one's Out never carries that one's name.
  const two = harness({ onAir });
  const same = rundownOf([cue('a', 'a'), cue('a2', 'a')], [vt('a')]);
  assert.equal((await runAndRecord(two.recorded, two.io, intentOf(same, same.cues[1], 'out', { label: 'Out', options: { at: slot(2, 10) } }))).ok, true);
  assert.deepEqual(two.sent.map(({ action }) => [action.expectedInstance, action.expectedCue]), [[undefined, 'a2']]);
});

test('an Out owed to a Take that may still air goes where that Take went; a Take never moves by it (#2811)', async () => {
  const r = rundownOf([cue('a', 'a')], [vt('a')]);
  const h = harness();
  assert.equal((await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[0], 'out', { label: 'Out', options: { at: slot(3, 40) } }))).ok, true);
  assert.equal((await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[0], 'take', { options: { at: slot(3, 40) } }))).ok, true);
  assert.deepEqual(h.sent.map((s) => `${s.action.verb} ${s.action.slot.channel}-${s.action.slot.layer}`), ['out 3-40', 'take 2-10']);
});

test('the order (W1): settings read at the press, the action built and sent, folded, the server woken, then the save', async () => {
  const r = rundownOf([cue('s', 's')], [strap]);
  const h = harness();
  const outcome = await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[0], 'take'));
  assert.equal(outcome.ok, true);
  assert.equal(outcome.note, '✓ Take: STRAP on 1-21');
  assert.deepEqual(h.log, ['settings', 'view s', 'act take 1-21', 'fold', 'now', 'wake', 'flush']);
});

test('W1: a save that never ends, or fails, holds nothing up: the action goes with the values as typed at the press', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const r = rundownOf([cue('s', 's')], [strap]);
  const h = harness({ flush: () => new Promise(() => {}), values: () => ({ f0: 'typed, not saved' }) });
  const pending = runAndRecord(h.recorded, h.io, intentOf(r, r.cues[0], 'take'));
  await tick();
  assert.equal(h.sent.length, 1, 'sent with no time passing, the save still running');
  assert.deepEqual(h.sent[0].action.data, { f0: 'typed, not saved' }, 'the draft as typed, from memory');
  assert.equal((await pending).ok, true);
  assert.equal(h.log.indexOf('flush'), h.log.length - 1, 'the save starts once the verb is answered');

  // A save that fails: the Take goes the same way.
  const failed = harness({ flush: () => Promise.reject(new Error('offline')) });
  assert.equal((await runAndRecord(failed.recorded, failed.io, intentOf(r, r.cues[0], 'take'))).ok, true);
  // Out goes where the store says the take went, read at the press.
  const r2 = rundownOf([cue('a', 'a')], [vt('a')]);
  const h2 = harness({ flush: () => new Promise(() => {}), onAir: { a: { cueId: 'a', slot: slot(2, 7) } } });
  await runAndRecord(h2.recorded, h2.io, intentOf(r2, r2.cues[0], 'out', { label: 'Out' }));
  assert.deepEqual(h2.sent.map((s) => s.action.slot), [slot(2, 7)]);
});

test('an accepted take is folded with the page\'s clock, the clip\'s length and what the Bridge said', async () => {
  const r = rundownOf([cue('a', 'a', { playback: { end: 'loop' } })], [vt('a')]);
  const h = harness();
  await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[0], 'take'));
  assert.deepEqual(h.store.ownership.get().onAir, { a: { cueId: 'a', slot: slot(2, 10), instance: 's1.1', takenAt: 1001, end: 'loop' } });
  assert.deepEqual(h.store.ownership.get().generations, { '2-10': { generation: 1, session: 's1' } });
  assert.deepEqual(h.store.timing.get()['2-10'], { segment: { start: 0, length: 10 }, position: 0, paused: false, loop: true, at: 1001, source: 'estimate', provisional: true });

  // A Bridge that cannot read the server: the estimate is not provisional. A stamped take keeps its stamp.
  const blind = harness();
  await runAndRecord(blind.recorded, blind.io, intentOf(r, r.cues[0], 'take', { readable: false, options: { takenAt: 42 } }));
  assert.equal(blind.store.timing.get()['2-10'].provisional, undefined);
  assert.equal(blind.store.ownership.get().onAir.a.takenAt, 42);
});

test('a refused action folds nothing and wakes nothing; its sentence is the Bridge\'s', async () => {
  const r = rundownOf([cue('a', 'a')], [vt('a')]);
  const h = harness({ states: ['server'] });
  const outcome = await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[0], 'take'));
  assert.deepEqual(outcome, { ok: false, note: 'Take failed: refused (server)', accepted: [] });
  assert.equal(h.log.includes('fold'), false);
  assert.equal(h.log.includes('wake'), false);
  assert.deepEqual(h.store.ownership.get().onAir, {});
});

test('a re-take after a move folds the Out and then the Take, in that order, and wakes the server once', async () => {
  const r = rundownOf([cue('a', 'a')], [vt('a')]);
  const h = harness({ onAir: { a: { cueId: 'a', slot: slot(2, 7) } } });
  const outcome = await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[0], 'take'));
  assert.deepEqual(outcome.accepted.map((a) => a.verb), ['out', 'take']);
  assert.deepEqual(h.log, ['settings', 'act out 2-7', 'view a', 'act take 2-10', 'fold', 'now', 'fold', 'now', 'wake', 'flush']);
  assert.deepEqual(h.store.ownership.get().onAir, { a: { cueId: 'a', slot: slot(2, 10), instance: 's1.2', takenAt: 1002, end: 'hold' } });
});

test('Play next sends the chain and the clock counts the clips ahead', async () => {
  const r = rundownOf([cue('p', 'p', { playback: { end: 'next' } }), cue('q', 'q')], [vt('p'), vt('q')]);
  const h = harness();
  await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[0], 'take'));
  assert.equal(h.sent[0].action.verb, 'sequence');
  assert.deepEqual(h.sent[0].action.entries.map((e) => e.cueId), ['p', 'q']);
  assert.deepEqual(h.store.ownership.get().sequences['2-10'].next.map((e) => e.cueId), ['q']);
  // Triggered directly, the cue plays alone.
  const direct = harness();
  await runAndRecord(direct.recorded, direct.io, intentOf(r, r.cues[0], 'take', { options: { direct: true } }));
  assert.equal(direct.sent[0].action.verb, 'take');
  assert.equal(direct.store.ownership.get().sequences['2-10'], undefined);
});

test('All out cuts: the cue\'s fade out is not sent', async () => {
  const r = rundownOf([cue('a', 'a', { playback: { fadeOut: 'long' } })], [vt('a')]);
  const faded = harness({ onAir: { a: { cueId: 'a', slot: slot(2, 10) } } });
  await runAndRecord(faded.recorded, faded.io, intentOf(r, r.cues[0], 'out'));
  assert.equal(faded.sent[0].action.fadeOut, 1);
  const cut = harness({ onAir: { a: { cueId: 'a', slot: slot(2, 10) } } });
  await runAndRecord(cut.recorded, cut.io, intentOf(r, r.cues[0], 'out', { options: { cut: true } }));
  assert.equal(cut.sent[0].action.fadeOut, undefined);
  assert.deepEqual(cut.store.ownership.get().onAir, {});
});

// ── A Play-through folder moved while it plays (docs/CLIP_PLAYBACK_PLAN.md §6.6) ──────────────────

const T = { id: 'T', name: 'Opening', mode: 'through' };
const folderRundown = () => rundownOf([cue('a', 'a', { folderId: 'T', playback: { fadeOut: 'long' } }), cue('b', 'b', { folderId: 'T' }), cue('x', 'a')], [vt('a'), vt('b')], [T]);

test('a folder moved while it plays: its clip on the old slot is cut first and folded, then the run goes', async () => {
  const r = folderRundown();
  const h = harness({ onAir: { a: { cueId: 'a', slot: slot(3, 10) } } });
  const outcome = await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[1], 'take', { label: 'Take of Opening' }));
  assert.equal(outcome.ok, true);
  assert.deepEqual(h.log, ['settings', 'act out 3-10', 'fold', 'now', 'view b', 'act take 2-10', 'fold', 'now', 'wake', 'flush']);
  assert.deepEqual(h.sent[0].action, { verb: 'out', slot: slot(3, 10), item: { kind: 'media', name: 'A' }, expectedCue: 'a' }, 'a cut: no fade out');
  assert.deepEqual(h.store.ownership.get().onAir, { b: { cueId: 'b', slot: slot(2, 10), instance: 's1.2', takenAt: 1002, end: 'hold' } });
});

test('the move-off refused: the run does not go, and the sentence is the Out\'s', async () => {
  const r = folderRundown();
  const h = harness({ states: ['server'], onAir: { a: { cueId: 'a', slot: slot(3, 10) } } });
  const outcome = await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[1], 'take', { label: 'Take of Opening' }));
  assert.deepEqual(outcome, { ok: false, note: 'Take of Opening failed: refused (server)', accepted: [] });
  assert.equal(h.sent.length, 1);
  assert.equal(h.log.includes('wake'), false);
});

const upA = (at = slot(2, 10)) => ({ a: { cueId: 'a', slot: at, instance: 's1.0' } });
const plain = () => rundownOf([cue('a', 'a', { playback: { fadeOut: 'long' } }), cue('b', 'b')], [vt('a'), vt('b')]);

test('an Out on CasparCG names the playback it means, and All out names nothing (#4863)', async () => {
  const r = plain();
  const named = harness({ onAir: upA() });
  await runAndRecord(named.recorded, named.io, intentOf(r, r.cues[0], 'out'));
  assert.deepEqual([named.sent[0].action.expectedInstance, named.sent[0].action.expectedCue], ['s1.0', 'a']);
  // A Take that was not answered left no mark: the cue goes alone.
  const unanswered = harness();
  await runAndRecord(unanswered.recorded, unanswered.io, intentOf(r, r.cues[0], 'out', { options: { at: slot(2, 10) } }));
  assert.deepEqual([unanswered.sent[0].action.expectedInstance, unanswered.sent[0].action.expectedCue], [undefined, 'a']);
  const cut = harness({ onAir: upA() });
  await runAndRecord(cut.recorded, cut.io, intentOf(r, r.cues[0], 'out', { options: { cut: true } }));
  assert.deepEqual(Object.keys(cut.sent[0].action).sort(), ['item', 'slot', 'verb']);
});

test('an Out the Bridge did not send, because another clip is there, drops the mark and says so (#4863)', async () => {
  const r = plain();
  const h = harness({ states: ['replaced'], onAir: upA() });
  const outcome = await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[0], 'out', { label: 'Out of A' }));
  assert.deepEqual(outcome, { ok: false, note: 'Out of A was not sent. refused (replaced)', accepted: [], unheld: true, gone: true });
  assert.deepEqual(h.store.ownership.get().onAir, {});
  assert.ok(h.log.includes('wake'), 'the server is read at once');
});

test('a mark that moved while the Out was on its way stands (#4863)', async () => {
  const r = plain();
  const h = harness({ states: ['replaced'], onAir: upA() });
  const send = h.io.act;
  h.io.act = async (...args) => {
    const answer = await send(...args);
    h.store.apply((parts) => ({ ...parts, ownership: { ...parts.ownership, onAir: { a: { cueId: 'a', slot: slot(2, 10), instance: 's1.9' } } } }));
    return answer;
  };
  assert.equal((await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[0], 'out'))).gone, true);
  assert.equal(h.store.ownership.get().onAir.a.instance, 's1.9');
});

test('what an Out makes way for goes on when its clip was already gone (#4863)', async () => {
  // A Re-take after the cue moved to another layer.
  const r = plain();
  const moved = harness({ states: ['replaced'], onAir: upA(slot(3, 10)) });
  assert.equal((await runAndRecord(moved.recorded, moved.io, intentOf(r, r.cues[0], 'take'))).ok, true);
  assert.deepEqual(moved.sent.map((s) => [s.action.verb, s.action.slot.channel]), [['out', 3], ['take', 2]]);
  assert.deepEqual(moved.store.ownership.get().onAir.a.slot, slot(2, 10));
  // The Take that follows fails: nothing of the clip is on air any more.
  const failed = harness({ states: ['replaced', 'server'], onAir: upA(slot(3, 10)) });
  assert.equal((await runAndRecord(failed.recorded, failed.io, intentOf(r, r.cues[0], 'take'))).ok, false);
  assert.deepEqual(failed.store.ownership.get().onAir, {});
  // A Play-through folder that moved while it played.
  const f = folderRundown();
  const folder = harness({ states: ['replaced'], onAir: { a: { cueId: 'a', slot: slot(3, 10) } } });
  assert.equal((await runAndRecord(folder.recorded, folder.io, intentOf(f, f.cues[1], 'take'))).ok, true);
  assert.deepEqual(folder.sent.map((s) => s.action.verb), ['out', 'take']);
  assert.deepEqual(Object.keys(folder.store.ownership.get().onAir), ['b']);
});

test('an Out whose clip a fresh reading shows gone is not sent; whatever is not known sends it (#4863)', async () => {
  const r = rundownOf([cue('a', 'a'), cue('b', 'b')], [vt('a'), vt('b')]);
  const on = (file, more = {}) => [{ layer: 10, producer: file ? 'video' : 'html', ...(file ? { file } : {}), paused: false, loop: false, generation: 0, ...more }];
  const own = (id) => on(id.toUpperCase(), { instance: `s1.${id}`, cueId: id });
  /** Out of A after the page read these, one after another, each `[session, slots]` or the slots at `s1`. */
  const run = async (readings, { readAt = 1000, ...extra } = {}) => {
    const h = harness();
    for (const reading of readings) {
      const [session, slots] = typeof reading[0] === 'string' ? reading : ['s1', reading];
      h.store.apply((parts) => applyReading(parts, { ok: true, channel: 2, session, observedAt: 0, slots }, { channel: 2, now: 1000, cues: r.cues, items: r.items, slotOf: (item) => slot(2, item.layer) }));
    }
    if (readAt !== null) h.store.noteRead(2, readAt);
    const outcome = await runAndRecord({ ...h.recorded, readAt: h.store.readAt }, h.io, intentOf(r, r.cues[0], 'out', { label: 'Out', ...extra }));
    return { sent: h.sent.length, outcome };
  };
  const other = on('OTHER');
  assert.deepEqual(await run([own('a'), own('b')]), { sent: 0, outcome: { ok: false, note: 'Out was not sent: A is no longer on 2-10.', accepted: [], unheld: true, gone: true } });
  const sent = async (...args) => (await run(...args)).sent;
  assert.equal(await sent([own('a'), other]), 0, 'another file took its place');
  assert.equal(await sent([own('b'), other]), 0);
  assert.equal(await sent([own('a'), []]), 0, 'the layer is empty');
  // Its file is on, or one the server does not name, whatever the page had there before.
  assert.equal(await sent([own('a')]), 1, 'the page has it on air');
  for (const now of [on('A'), on()]) {
    assert.equal(await sent([now]), 1);
    assert.equal(await sent([own('a'), now]), 1, 'its own mark was replaced');
    assert.equal(await sent([own('b'), now]), 1, 'another cue was up here');
    assert.equal(await sent([own('a'), other, now]), 1, 'it came back');
    assert.equal(await sent([own('a'), ['s2', now]]), 1, 'the Bridge restarted');
    assert.equal(await sent([own('b'), other, ['s2', now]]), 1);
  }
  // Not known well enough.
  assert.equal(await sent([other], { readAt: null }), 1, 'no reading');
  assert.equal(await sent([other], { readAt: -7000 }), 1, 'an old reading');
  assert.equal(await sent([other], { readable: false }), 1, 'a server that cannot be read');
  assert.equal(await sent([other], { mayBeOn: () => true }), 1, 'a Take that may still land');
  assert.equal(await sent([other], { options: { at: slot(2, 10) } }), 1, 'the Out was given a place');
  assert.equal(await sent([other], { options: { cut: true } }), 1, 'All out');
});

test('no move-off for a clip already on the folder\'s slot, one up by another cue, or a direct trigger', async () => {
  const r = folderRundown();
  const here = harness({ onAir: { a: { cueId: 'a', slot: slot(2, 10) } } });
  await runAndRecord(here.recorded, here.io, intentOf(r, r.cues[1], 'take'));
  assert.deepEqual(here.sent.map((s) => s.action.verb), ['take']);

  const other = harness({ onAir: { a: { cueId: 'x', slot: slot(3, 10) } } });
  await runAndRecord(other.recorded, other.io, intentOf(r, r.cues[1], 'take'));
  assert.deepEqual(other.sent.map((s) => s.action.verb), ['take']);

  const direct = harness({ onAir: { a: { cueId: 'a', slot: slot(3, 10) } } });
  await runAndRecord(direct.recorded, direct.io, intentOf(r, r.cues[1], 'take', { options: { direct: true } }));
  assert.deepEqual(direct.sent.map((s) => s.action.verb), ['take']);
});

test('a Play-through folder plays from the clip taken, on the folder\'s own slot, and loops when it is set to', async () => {
  const loop = { ...T, end: 'loop', slot: { channel: 4, layer: 12 } };
  const r = rundownOf([cue('a', 'a', { folderId: 'T' }), cue('b', 'b', { folderId: 'T' })], [vt('a'), vt('b')], [loop]);
  const h = harness();
  await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[1], 'take'));
  assert.equal(h.sent[0].action.verb, 'sequence');
  assert.deepEqual(h.sent[0].action.slot, slot(4, 12), 'on the folder\'s own slot, not the clip\'s');
  assert.deepEqual(h.sent[0].action.entries.map((e) => e.cueId), ['b', 'a']);
  assert.equal(h.sent[0].action.loop, true);
  assert.deepEqual(h.store.ownership.get().sequences['4-12'], { next: h.sent[0].action.entries.slice(1), loop: true });
});

test('a folder whose run cannot be played is not sent, and says why', async () => {
  const r = rundownOf([cue('a', 'a', { folderId: 'T' }), cue('b', 'b', { folderId: 'T' })], [vt('a'), vt('b', { frames: undefined })], [T]);
  const h = harness();
  const outcome = await runAndRecord(h.recorded, h.io, intentOf(r, r.cues[0], 'take', { label: 'Take of Opening' }));
  assert.equal(outcome.ok, false);
  assert.match(outcome.note, /^Take of Opening was not sent: .+/);
  assert.deepEqual(h.sent, []);
  assert.deepEqual(h.log, ['settings', 'flush']);
});

const vmixSlot = player => ({ adapter: 'vmix', player });

function vmixRig() {
  const clips = vt('clip', { adapter: 'vmix', name: 'clip.mov' });
  const audio = vt('audio', { adapter: 'vmix', name: 'audio.wav', mediaKind: 'audio' });
  const a = cue('a', clips.id);
  const b = cue('b', clips.id);
  const sound = cue('sound', audio.id);
  const rundown = rundownOf([a, b, sound], [clips, audio]);
  rundown.slots = { ...SLOTS, itemSlot: (_, item) => vmixSlot(item.mediaKind === 'audio' ? 'audio' : 'clips') };
  const h = harness();
  h.store.bindVmix('paired');
  const press = (c, verb) => {
    const binding = h.store.vmixBinding();
    return runVmixAndRecord(h.store, h.io, intentOf(rundown, c, verb), () => h.store.vmixBinding() === binding);
  };
  // Independent reference state. The mixer verbs affect its current selection by player.
  // The expected call list and accepted page ownership are checked separately.
  const selected = new Map();
  const sent = [];
  let count = 0;
  const accept = action => {
    sent.push([action.slot.player, action.verb, action.cueId]);
    if (action.verb === 'take') selected.set(action.slot.player, action.cueId);
    if (action.verb === 'out') selected.delete(action.slot.player);
    return { state: 'ok', detail: 'accepted', generation: ++count, session: 'mix', instance: 'mix.' + count };
  };
  h.io.act = async (_, action) => accept(action);
  return { h, a, b, sound, clips, audio, rundown, press, accept, selected, sent };
}

test('vMix keeps the old player for explicit guarded Out when the configured route moved', async () => {
  const r = vmixRig();
  await r.press(r.a, 'take');
  const old = r.h.store.ownership.get().onAir[r.clips.id];
  r.clips.mediaKind = 'audio';
  assert.match((await r.press(r.a, 'take')).note, /previous vMix player/);
  assert.equal(r.sent.length, 1);
  let out;
  r.h.io.act = async (_, action) => { out = action; return r.accept(action); };
  assert.equal((await r.press(r.a, 'out')).ok, true);
  assert.deepEqual(out.slot, vmixSlot('clips'));
  assert.equal(out.expectedPlayerInstance, old.instance);
});

test('a vMix reply cannot keep earlier authority when its cue is rebound in flight', async () => {
  for (const resultKind of ['accepted', 'uncertain']) {
    const r = vmixRig();
    await r.press(r.a, 'take');
    let current = true;
    const entered = Promise.withResolvers();
    const pending = Promise.withResolvers();
    r.h.io.act = async (_, action, canSend) => {
      assert.equal(canSend(), true);
      entered.resolve();
      await pending.promise;
      const accepted = r.accept(action);
      return resultKind === 'accepted' ? accepted : { state: 'server', detail: 'reply lost', playerUncertain: true };
    };
    const scope = () => current;
    const take = runVmixAndRecord(r.h.store, r.h.io, intentOf(r.rundown, r.b, 'take'), scope, 'show');
    await entered.promise;
    current = false;
    pending.resolve();
    assert.equal((await take).ok, false);
    assert.deepEqual(r.h.store.ownership.get().onAir, {});
    assert.equal((await r.press(r.a, 'out')).ok, false);
  }
});

test('vMix transport for an old cue sends nothing after a pending Take replaces its player', async () => {
  for (const verb of ['out', 'pause', 'resume']) {
    const r = vmixRig();
    assert.equal((await r.press(r.a, 'take')).ok, true);
    const started = Promise.withResolvers();
    const reply = Promise.withResolvers();
    r.h.io.act = async (_, action) => {
      if (action.cueId === 'b') {
        started.resolve();
        await reply.promise;
      }
      return r.accept(action);
    };
    const replacing = r.press(r.b, 'take');
    await started.promise;
    const stale = r.press(r.a, verb);
    assert.equal((await r.press(r.sound, 'take')).ok, true, 'the audio player has a separate turn');
    reply.resolve();
    assert.equal((await replacing).ok, true);
    assert.equal((await stale).ok, false, verb);
    assert.deepEqual(r.sent, [['clips', 'take', 'a'], ['audio', 'take', 'sound'], ['clips', 'take', 'b']]);
    assert.deepEqual([...r.selected].sort(), [['audio', 'sound'], ['clips', 'b']]);
    assert.equal(r.h.store.ownership.get().onAir[r.clips.id].cueId, 'b');
    assert.equal(r.h.store.ownership.get().onAir[r.audio.id].cueId, 'sound');
  }
});

test('vMix discards old playback ownership after a partial failure or pairing change', async () => {
  const r = vmixRig();
  await r.press(r.a, 'take');
  await r.press(r.sound, 'take');
  r.h.io.act = async (_, action) => {
    r.accept(action);
    return { state: 'server', detail: 'cleanup was refused after the new clip started', playerUncertain: true };
  };
  assert.equal((await r.press(r.b, 'take')).ok, false);
  assert.equal(r.selected.get('clips'), 'b', 'the failed request changed the fake mixer');
  assert.deepEqual(Object.keys(r.h.store.ownership.get().onAir), [r.audio.id]);
  assert.equal((await r.press(r.a, 'out')).ok, false);
  assert.equal(r.sent.length, 3);
  const started = Promise.withResolvers();
  const reply = Promise.withResolvers();
  r.h.io.act = async (_, action) => {
    const result = r.accept(action);
    started.resolve();
    await reply.promise;
    return result;
  };
  const old = r.press(r.b, 'take');
  await started.promise;
  r.h.store.bindVmix('another pairing');
  r.h.store.bindVmix('paired');
  reply.resolve();
  assert.equal((await old).ok, false);
  assert.deepEqual(r.h.store.ownership.get().onAir, {});
});

test('a vMix pairing change after the reply guard and before the ownership fold drops acceptance', async () => {
  const r = vmixRig();
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  r.h.io.act = (_, action) => {
    r.accept(action);
    started.resolve();
    return response.promise;
  };
  const pending = r.press(r.a, 'take');
  await started.promise;
  response.resolve({ state: 'ok', detail: 'played', generation: 1, session: 'mix', instance: 'mix.1' });
  queueMicrotask(() => r.h.store.bindVmix('new pairing'));
  const result = await pending;
  assert.equal(result.ok, false);
  assert.deepEqual(result.accepted, []);
  assert.deepEqual(r.h.store.ownership.get().onAir, {});
});

test('queued vMix transport cannot reach a replacement after a malformed authorization reply', async (t) => {
  const { actVmixMedia, PLAYOUT_DEFAULTS } = await import('../src/control/playoutLink.ts');
  for (const status of [401, 403]) {
    await t.test('HTTP ' + status, async (t) => {
      const rig = vmixRig();
      const entered = Promise.withResolvers();
      const reply = Promise.withResolvers();
      const settings = { ...PLAYOUT_DEFAULTS, agentToken: 'fixture-token' };
      let loseReply = true;
      t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (new URL(url).pathname === '/health') {
          return Response.json({ ok: true, agent: 'noacg-bridge', v: 2, version: '0.11.0', adapters: ['vmix'], features: ['vmix-media'] });
        }
        const { action } = JSON.parse(options.body);
        const result = rig.accept(action);
        if (loseReply && action.cueId === rig.b.id && action.verb === 'take') {
          entered.resolve();
          await reply.promise;
          return new Response('{', { status });
        }
        return Response.json({ v: 2, ok: true, raw: 'FUNCTION OK', generation: result.generation, session: result.session, instance: result.instance });
      });
      rig.h.io.act = (_, action) => actVmixMedia(settings, action, () => true);
      assert.equal((await rig.press(rig.a, 'take')).ok, true);
      assert.equal((await rig.press(rig.sound, 'take')).ok, true);
      const replacement = rig.press(rig.b, 'take');
      await entered.promise;
      const stale = ['pause', 'resume', 'out'].map(verb => rig.press(rig.a, verb));
      reply.resolve();
      assert.equal((await replacement).ok, false);
      assert.deepEqual((await Promise.all(stale)).map(result => result.ok), [false, false, false]);
      assert.deepEqual(rig.sent, [['clips', 'take', 'a'], ['audio', 'take', 'sound'], ['clips', 'take', 'b']]);
      assert.equal(rig.selected.get('clips'), 'b');
      assert.equal(rig.h.store.ownership.get().onAir[rig.clips.id], undefined);
      assert.equal(rig.h.store.ownership.get().onAir[rig.audio.id].cueId, rig.sound.id);
      loseReply = false;
      assert.equal((await rig.press(rig.b, 'take')).ok, true);
      assert.equal((await rig.press(rig.b, 'pause')).ok, true);
      assert.equal(rig.h.store.ownership.get().onAir[rig.clips.id].cueId, rig.b.id);
    });
  }
});

/** `vmixRig` with `a` on air and its Re-take sent and held; `answer` lets it go with what it is given. */
async function vmixRetaking(verb = 'take') {
  const r = vmixRig();
  await r.press(r.a, verb);
  const actions = [];
  const entered = Promise.withResolvers();
  const reply = Promise.withResolvers();
  let first = true;
  r.h.io.act = async (_, action, canSend) => {
    if (canSend && !canSend()) return { state: 'config', detail: 'cancelled' };
    actions.push(action);
    if (!first) return r.accept(action);
    first = false;
    entered.resolve();
    const answer = await reply.promise;
    return answer ?? r.accept(action);
  };
  const retake = r.press(r.a, 'take');
  await entered.promise;
  return { ...r, actions, retake, answer: reply.resolve, before: 'mix.1', up: () => r.h.store.ownership.get().onAir[r.clips.id] };
}

test('Out, Pause and Resume pressed while this page\'s Re-take is out reach the playback it starts (#4692)', async () => {
  for (const verb of ['out', 'pause', 'resume']) {
    const r = await vmixRetaking();
    const pressed = r.press(r.a, verb);
    r.answer();
    assert.equal((await r.retake).ok, true);
    const outcome = await pressed;
    assert.equal(outcome.ok, true, outcome.note);
    assert.deepEqual(r.actions.map(a => [a.verb, a.expectedPlayerInstance]), [['take', undefined], [verb, 'mix.2']]);
    assert.equal(r.selected.get('clips'), verb === 'out' ? undefined : 'a');
  }
  // A first Take too: nothing of the cue was on air at the press.
  const first = vmixRig();
  const [taken, out] = await Promise.all([first.press(first.a, 'take'), first.press(first.a, 'out')]);
  assert.deepEqual([taken.ok, out.ok, first.selected.size], [true, true, 0]);
});

test('a press never reaches a Take made after it, nor another cue\'s (#4692)', async () => {
  // Out, then Re-take: the Out ends the first playback and the Re-take stays.
  const later = await vmixRetaking();
  const out = later.press(later.a, 'out');
  const again = later.press(later.a, 'take');
  const second = later.press(later.b, 'take');
  const stale = later.press(later.a, 'out');
  later.answer();
  assert.deepEqual((await Promise.all([out, again, second])).map(o => o.ok), [true, true, true]);
  assert.deepEqual([(await stale).ok, (await stale).unheld], [false, true]);
  assert.deepEqual(later.actions.map(a => a.expectedPlayerInstance ?? `${a.verb} ${a.cueId}`), ['take a', 'mix.2', 'take a', 'take b']);
  assert.equal(later.selected.get('clips'), 'b');

  // An Out whose Take was refused, and a Take pressed after it: that one is not the Out's.
  const r = await vmixRetaking();
  const lost = r.press(r.a, 'out');
  const fresh = r.press(r.a, 'take');
  r.answer({ state: 'server', detail: 'reply lost', playerUncertain: true });
  assert.equal((await lost).ok, false);
  assert.equal((await fresh).ok, true);
  assert.deepEqual([r.actions.map(a => a.verb), r.selected.get('clips')], [['take', 'take'], 'a']);

  // Another cue's Take refused before it was sent holds nothing up.
  const h = await vmixRetaking();
  const other = runVmixAndRecord(h.h.store, h.h.io, intentOf(h.rundown, h.b, 'take', { blocked: 'MEDIA OFFLINE' }), () => true);
  const off = h.press(h.a, 'out');
  h.answer();
  assert.deepEqual([(await other).ok, (await off).ok, h.selected.size], [false, true, 0]);
});

test('Out behind a Re-take that failed: the first playback when it stands, nothing when the player is not known (#4692)', async () => {
  // Refused for its key: nothing changed on the player.
  const kept = await vmixRetaking();
  const off = kept.press(kept.a, 'out');
  kept.answer({ state: 'refused', detail: 'The Bridge did not accept its key.' });
  assert.equal((await kept.retake).ok, false);
  assert.equal((await off).ok, true);
  assert.deepEqual(kept.actions.map(a => [a.verb, a.expectedPlayerInstance]), [['take', undefined], ['out', kept.before]]);

  // Any other failure, a lost answer, or an answer that does not hold.
  for (const answer of [
    { state: 'server', detail: 'vMix refused', playerUncertain: true },
    { state: 'bridge', detail: 'no answer', playerUncertain: true, unknownAction: true },
    { state: 'ok', detail: 'accepted', generation: 9, instance: 'mix.9' },
  ]) {
    const r = await vmixRetaking();
    const out = r.press(r.a, 'out');
    r.answer(answer);
    assert.equal((await r.retake).ok, false);
    const outcome = await out;
    if (answer.state === 'ok') assert.notEqual(r.actions[1]?.expectedPlayerInstance, 'mix.9', 'never the raw reply\'s instance');
    else assert.deepEqual([outcome.ok, r.actions.length], [false, 1]);
  }

  const moved = await vmixRetaking();
  const waiting = moved.press(moved.a, 'out');
  moved.h.store.bindVmix('another pairing');
  moved.h.store.bindVmix('paired');
  moved.answer();
  assert.deepEqual([(await moved.retake).ok, (await waiting).ok, moved.actions.length], [false, false, 1]);
});

test('All out reaches the Re-takes that were out at its press, however long an earlier cut takes, and none made after it (#4692)', async () => {
  for (const after of [false, true]) {
    const r = await vmixRetaking();
    assert.equal((await r.press(r.sound, 'take')).ok, true);
    const audioCut = Promise.withResolvers();
    const cutting = Promise.withResolvers();
    const act = r.h.io.act;
    r.h.io.act = async (settings, action, canSend) => {
      if (action.verb === 'out' && action.slot.player === 'audio') { cutting.resolve(); await audioCut.promise; }
      return act(settings, action, canSend);
    };
    const results = [];
    const done = allOutAsPage(r, [r.sound, r.a], results);
    await cutting.promise;
    r.answer();
    assert.equal((await r.retake).ok, true);
    const { instance } = r.up();
    if (after) assert.equal((await r.press(r.a, 'take')).ok, true);
    audioCut.resolve();
    await done;
    assert.deepEqual(results.map(o => o.ok), [true, !after]);
    assert.equal(r.selected.get('clips'), after ? 'a' : undefined);
    if (!after) assert.equal(r.actions.at(-1).expectedPlayerInstance, instance);
  }
});

/** All out as the page sends it: each cut is checked before it queues and again before it is sent. */
const allOutAsPage = (r, cues, results, watch = () => () => {}) => finishVmixAllOut(r.h.store, SETTINGS, watch,
  async cut => { for (const c of cues) results.push(await cut(c)); },
  async (c, vmixCut) => vmixCut.current() && vmixCut.owns()
    ? runVmixAndRecord(r.h.store, { ...r.h.io, act: (s, a, can) => r.h.io.act(s, a, () => can() && vmixCut.owns()) }, intentOf(r.rundown, c, 'out', { label: 'All out', options: { cut: true, vmixCut } }), vmixCut.current)
    : null);

test('Out, Re-take, then All out: the Re-take still out when its cut begins is taken off too (#4692)', async () => {
  for (const ends of ['accepted', 'refused', 'pairing']) {
    const r = vmixRig();
    await r.press(r.a, 'take');
    await r.press(r.sound, 'take');
    const held = { audio: Promise.withResolvers(), out: Promise.withResolvers(), retake: Promise.withResolvers() };
    const actions = [];
    r.h.io.act = async (_, action, canSend) => {
      if (!canSend()) return { state: 'config', detail: 'cancelled' };
      actions.push(`${action.slot.player} ${action.verb} ${action.expectedPlayerInstance ?? ''}`.trim());
      if (action.slot.player === 'audio') await held.audio.promise;
      else if (action.verb === 'take') { if (await held.retake.promise === 'refused') return { state: 'refused', detail: 'its key' }; }
      else if (actions.filter(a => a.startsWith('clips out')).length === 1) await held.out.promise;
      return r.accept(action);
    };
    const out = r.press(r.a, 'out');
    const retake = r.press(r.a, 'take');
    let changed;
    const results = [];
    const done = allOutAsPage(r, [r.sound, r.a], results, stop => { changed = stop; return () => {}; });
    held.out.resolve();
    assert.equal((await out).ok, true);
    held.audio.resolve();
    for (let i = 0; i < 50 && !results.length; i += 1) await tick();
    await tick();
    // The first cut is over and the Re-take is still out: nothing of the cue is on air now.
    assert.equal(r.h.store.ownership.get().onAir[r.clips.id], undefined);
    if (ends === 'pairing') changed();
    held.retake.resolve(ends);
    await retake;
    await done;
    assert.deepEqual(actions, ['clips out mix.1', 'clips take', 'audio out mix.2', ...(ends === 'accepted' ? ['clips out mix.5'] : [])]
      .sort((a, b) => actions.indexOf(a) - actions.indexOf(b)));
    assert.equal(results[1].ok, ends === 'accepted');
    assert.equal(r.selected.get('clips'), ends === 'pairing' ? 'a' : undefined);
  }
});

/** `vmixRig` with the page's list of Takes out (./server-takes-out.test.mjs): `hold` keeps the next Take's
 *  answer back, and `allOut` is the page's, its Takes stopped first. */
function vmixTaking() {
  const r = vmixRig();
  // The page draws an answer when a test says so.
  const takes = serverTakesOut(() => false, () => () => {});
  let reply;
  r.h.io.act = async (_, action, canSend) => {
    if (canSend && !canSend()) return { state: 'config', detail: 'cancelled' };
    const held = action.verb === 'take' ? reply : undefined;
    reply = undefined;
    return (await held?.promise) ?? r.accept(action);
  };
  const take = async (c, current = () => true) => {
    const item = c === r.sound ? r.audio : r.clips;
    const out = takes.begin(c, item);
    const io = { ...r.h.io, act: async (s, action, can) => {
      const result = await r.h.io.act(s, action, () => can() && takes.mayLeave(out, action.slot, s));
      takes.answered(out, result.detail === 'cancelled' ? null : result);
      return result;
    } };
    const outcome = await runVmixAndRecord(r.h.store, io, intentOf(r.rundown, c, 'take'), current);
    takes.end(out, outcome);
    return stoppedOutcome(out, outcome, c.label) ?? outcome;
  };
  const allOut = async (cues, watch = () => () => {}, unnamed = []) => {
    const notes = [];
    const cuts = [];
    const taken = takes.stop();
    await finishVmixAllOut(r.h.store, SETTINGS, watch,
      async cut => { for (const c of cues) cuts.push(await cut(c)); },
      async (c, vmixCut) => vmixCut.current() && vmixCut.owns()
        ? runVmixAndRecord(r.h.store, { ...r.h.io, act: (s, a, can) => r.h.io.act(s, a, () => can() && vmixCut.owns()) }, intentOf(r.rundown, c, 'out', { label: 'All out', options: { cut: true, vmixCut } }), vmixCut.current)
        : null,
      { held: unnamed, cut: (held, { current, before }) => {
        const io = { ...r.h.io, act: (s, a, can) => r.h.io.act(s, a, () => can() && current()) };
        return 'cue' in held ? outVmixTake(r.h.store, io, held, current, before) : outVmixUnnamed(r.h.store, io, held, current);
      } },
      note => notes.push(note), taken);
    return { notes, cuts };
  };
  return { ...r, takes, take, allOut, drawn: takes.drawn, hold: () => (reply = Promise.withResolvers()) };
}

test('All out cuts a vMix Take still out by the playback its answer names, ahead of any later Take (#4694)', async () => {
  for (const later of [null, 'a', 'b']) {
    const r = vmixTaking();
    const held = r.hold();
    const first = r.take(r.a);
    await tick();
    // Behind it in the player's queue, and so never sent.
    const waiting = r.take(r.b);
    const clearing = r.allOut([]);
    const again = later && r.take(r[later]);
    held.resolve();
    assert.deepEqual([(await first).note, (await waiting).note], ['A: All out was pressed after it.', 'B was not sent: All out was pressed after it.']);
    assert.deepEqual((await clearing).notes, []);
    if (again) assert.equal((await again).ok, true);
    assert.deepEqual(r.sent.map(s => s.slice(1)), [['take', 'a'], ['out', undefined], ...(later ? [['take', later]] : [])]);
    assert.equal(r.selected.get('clips'), later ?? undefined);
  }
});

test('All out over a vMix clip with another Take out: everything is off and nothing is said to have failed (#4694)', async () => {
  const lost = { state: 'bridge', detail: 'no answer', unknownAction: true, playerUncertain: true };
  for (const [answer, note, plays] of [
    [undefined, [], undefined],
    // Refused before the Bridge acted on it: the ordinary cut takes the clip that was up.
    [{ state: 'refused', detail: 'its key' }, [], undefined],
    // Refused by vMix, after which the page no longer knows the player: the clip that was up goes too.
    [{ state: 'server', detail: 'file missing', playerUncertain: true }, [], undefined],
    [lost, ['All out: clip.mov may still be on NoaCG Clips: its Take was not confirmed. Check the output.'], undefined],
  ]) {
    const r = vmixTaking();
    assert.equal((await r.take(r.a)).ok, true);
    r.drawn();
    assert.equal(r.takes.part.get(), false);
    const held = r.hold();
    const take = r.take(r.b);
    await tick();
    const clearing = r.allOut([r.a]);
    held.resolve(answer);
    await take;
    const { notes, cuts } = await clearing;
    assert.deepEqual([notes, cuts.filter(c => c && !c.ok), r.selected.get('clips')], [note, [], plays]);
  }
});

test('All out takes off a vMix clip whose cue is gone under a refused Take (#4694)', async () => {
  for (const answer of [{ state: 'refused', detail: 'its key' }, { state: 'server', detail: 'file missing', playerUncertain: true }]) {
    const r = vmixTaking();
    await r.take(r.a);
    r.drawn();
    const { slot, instance } = r.h.store.ownership.get().onAir[r.a.sourceId];
    const gone = { slot, instance, file: 'clip.mov' };
    // As the next reading files it once its cue has left the rundown.
    r.h.store.apply(parts => ({ ...parts, ownership: { ...parts.ownership, onAir: {}, vmixUnnamed: { [slotAddress(slot)]: gone } } }));
    const held = r.hold();
    const take = r.take(r.b);
    await tick();
    const clearing = r.allOut([], undefined, [gone]);
    held.resolve(answer);
    await take;
    assert.deepEqual([(await clearing).notes, r.sent.map(s => s[1]), r.selected.get('clips')], [[], ['take', 'out'], undefined]);
  }
});

test('All out pressed twice over a vMix clip under a refused Take takes it off once and says nothing failed (#4694)', async () => {
  for (const answer of [{ state: 'refused', detail: 'its key' }, { state: 'server', detail: 'file missing', playerUncertain: true }]) {
    const r = vmixTaking();
    await r.take(r.a);
    r.drawn();
    const held = r.hold();
    const take = r.take(r.b);
    await tick();
    const clearing = [r.allOut([r.a]), r.allOut([r.a])];
    held.resolve(answer);
    await take;
    assert.deepEqual((await Promise.all(clearing)).flatMap(c => c.notes), []);
    assert.deepEqual([r.sent.map(s => s[1]), r.selected.get('clips')], [['take', 'out'], undefined]);
  }
});

test('a vMix cut goes on when the production is left, once however often All out is pressed, and not on another pairing (#4694)', async () => {
  const left = vmixTaking();
  const held = left.hold();
  let here = true;
  const take = left.take(left.a, () => here);
  await tick();
  const clearing = [left.allOut([]), left.allOut([])];
  here = false;
  held.resolve();
  assert.equal((await take).ok, false);
  await Promise.all(clearing);
  assert.deepEqual([left.sent.map(s => s[1]), left.selected.size], [['take', 'out'], 0]);

  const moved = vmixTaking();
  const waits = moved.hold();
  const taking = moved.take(moved.a);
  await tick();
  let changed;
  const cut = moved.allOut([], stop => { changed = stop; return () => {}; });
  changed();
  waits.resolve();
  await taking;
  assert.equal((await cut).notes.length, 1, 'said, not sent');
  assert.deepEqual(moved.sent.map(s => s[1]), ['take']);
});

test('accepted vMix All out keeps its player instances until the final cut and refuses revoked ownership', async t => {
  for (const change of ['none', 'pairing', 'replacement']) await t.test(change, async () => {
    const store = createServerPlayoutStore();
    store.bindVmix('pairing');
    const clip = cue('clip', 'clip-item');
    const audio = cue('audio', 'audio-item');
    const owner = (selected, player, instance) => ({
      cueId: selected.id, slot: { adapter: 'vmix', player }, instance,
    });
    const clips = owner(clip, 'clips', 'session.clip');
    const sound = owner(audio, 'audio', 'session.audio');
    store.apply(parts => ({ ...parts, ownership: { ...parts.ownership, onAir: { [clip.sourceId]: clips, [audio.sourceId]: sound } } }));
    const release = Promise.withResolvers();
    let changed;
    const observed = [];
    const run = finishVmixAllOut(store, SETTINGS,
      listener => { changed = listener; return () => { changed = undefined; }; },
      async cut => { await cut(audio); await cut(clip); },
      async (selected, scope) => {
        if (!scope.current() || !scope.owns()) return null;
        observed.push([selected.id, scope.instance]);
        if (selected === audio) await release.promise;
        return { ok: scope.current(), note: 'All out', accepted: [] };
      });
    assert.equal(typeof changed, 'function');
    assert.deepEqual(observed, [['audio', 'session.audio']]);
    if (change === 'pairing') changed();
    if (change === 'replacement') store.apply(parts => ({ ...parts, ownership: { ...parts.ownership,
      onAir: { ...parts.ownership.onAir, [clip.sourceId]: owner(clip, 'clips', 'session.replacement') },
    } }));
    release.resolve();
    await run;
    assert.deepEqual(observed, change === 'none'
      ? [['audio', 'session.audio'], ['clip', 'session.clip']]
      : [['audio', 'session.audio']]);
    assert.equal(changed, undefined);
  });
});

test('a guarded All out reports the Bridge deadline after retiring local ownership', async t => {
  const { actVmixMedia, forgetBridges, PLAYOUT_DEFAULTS } = await import('../src/control/playoutLink.ts');
  const r = vmixRig();
  await r.press(r.a, 'take');
  const settings = { ...PLAYOUT_DEFAULTS, agentToken: 'fixture-token' };
  const detail = 'The player command reached its deadline.';
  forgetBridges();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (new URL(url).pathname === '/health') return Response.json({
      ok: true, v: 2, agent: 'noacg-bridge', version: '0.11.0', adapters: ['vmix'], features: ['vmix-media', 'vmix-player-out-guard'],
    });
    assert.equal(JSON.parse(options.body).action.verb, 'out-player-instance');
    return Response.json({ ok: false, v: 2, error: { hop: 'agent', code: 'unreachable', detail } });
  });
  let outcome;
  await finishVmixAllOut(r.h.store, settings, () => () => {},
    async cut => { await cut(r.a); },
    async (selected, scope) => {
      const io = { ...r.h.io, loadSettings: () => settings,
        act: (config, action) => actVmixMedia(config, { ...action, expectedPlayerInstance: scope.instance },
          () => scope.current() && scope.owns()),
      };
      outcome = await runVmixAndRecord(r.h.store, io, intentOf(r.rundown, selected, 'out', { label: 'All out', options: { cut: true } }), scope.current);
      return outcome;
    });
  assert.equal(outcome.ok, false);
  assert.ok(outcome.note.includes(detail), outcome.note);
  assert.equal(r.h.store.ownership.get().onAir[r.clips.id], undefined);
});

const TIMED = { adapter: 'vmix', state: 'ok', features: ['vmix-media', 'vmix-player-timed'], capabilities: ['state', 'end', 'fade', 'trim', 'level'] };

/** `clip` on air through the rig, with the verb that changes its ending. */
async function vmixOnAir() {
  const r = vmixRig();
  await r.press(r.a, 'take');
  const instance = r.h.store.ownership.get().onAir[r.clips.id].instance;
  const actions = [];
  let count = 10;
  r.h.io.act = async (_, action) => {
    actions.push(action);
    return { state: 'ok', detail: 'accepted', generation: ++count, session: 'mix', ...(action.verb === 'out' && action.fadeOut === undefined ? {} : { instance: action.expectedPlayerInstance ?? 'mix.' + count }) };
  };
  const ending = (end, extra = {}, current = () => true) => changeVmixEnding(r.h.store, r.h.io,
    { cue: { ...r.a, playback: { end, ...extra } }, item: r.clips, label: 'CLIP', rundown: r.rundown, ability: TIMED }, current);
  const live = () => r.h.store.ownership.get().onAir[r.clips.id];
  return { r, instance, actions, ending, live };
}

test('a vMix clip\'s ending changes on air on the playback it was pressed for, and Out still reaches it', async () => {
  const { r, instance, actions, ending, live } = await vmixOnAir();
  const queued = [ending('clear', { fadeOut: 'short' }), ending('loop'), r.press(r.a, 'out')];
  const outcomes = await Promise.all(queued);
  assert.deepEqual(outcomes.map(o => o.ok), [true, true, true], JSON.stringify(outcomes));
  assert.equal(outcomes[0].note, '✓ CLIP clears at its end');
  const item = { kind: 'media', name: 'clip.mov' };
  assert.deepEqual(actions, [
    { verb: 'ending', slot: vmixSlot('clips'), item, playback: { end: 'clear', fadeOut: 0.5 }, expectedPlayerInstance: instance },
    { verb: 'ending', slot: vmixSlot('clips'), item, playback: { end: 'loop' }, expectedPlayerInstance: instance },
    { verb: 'out', slot: vmixSlot('clips'), item, expectedPlayerInstance: instance },
  ]);
  assert.equal(live(), undefined);
});

test('a vMix ending keeps its clip and says its new end; the same one again carries its new fade', async () => {
  const { instance, actions, ending, live } = await vmixOnAir();
  await ending('clear');
  assert.deepEqual([live().instance, live().end], [instance, 'clear']);
  await ending('clear', { fadeOut: 'long' });
  assert.deepEqual(actions.map(a => a.playback), [{ end: 'clear' }, { end: 'clear', fadeOut: 1 }]);
});

/** Three vMix clips on air as one sequence, as the page sent it, with the reading of its file `at`. */
async function vmixSequence() {
  const items = ['one', 'two', 'three'].map(id => vt(id, { adapter: 'vmix', name: id + '.mov' }));
  const cues = items.map((item, i) => cue('c' + (i + 1), item.id, i < 2 ? { playback: { end: 'next' } } : { playback: { end: 'clear' } }));
  const rundown = rundownOf(cues, items);
  rundown.slots = { ...SLOTS, itemSlot: () => vmixSlot('clips') };
  const h = harness();
  h.store.bindVmix('paired');
  const sent = [];
  let generation = 0;
  h.io.act = async (_, action, canSend) => {
    if (!canSend()) return { state: 'config', detail: 'cancelled' };
    sent.push(action);
    return { state: 'ok', detail: 'accepted', generation: ++generation, session: 'mix', ...(action.verb === 'out' ? {} : { instance: action.expectedPlayerInstance ?? 'mix.' + generation }) };
  };
  const press = (c, verb, options) => runVmixAndRecord(h.store, h.io, intentOf(rundown, c, verb, { options }), () => true, 'show');
  const outcome = await press(cues[0], 'take');
  const entries = sent[0]?.entries;
  const read = (at, instance = 'mix.1') => h.store.apply(parts => applyVmixReading(parts, {
    player: 'clips', layer: 0, producer: 'video', generation, paused: false, loop: false, file: items[at].name, playerSource: items[at].name,
    instance, cueId: entries[at].cueId, position: 1, segment: { start: 0, length: 10 },
    ...(at < 2 ? { sequence: { next: entries.slice(at + 1) } } : {}),
  }, 'mix', { showId: 'show', cues, items, slotOf: () => vmixSlot('clips'), now: 2000 + at }));
  return { h, rundown, cues, items, sent, press, outcome, entries, read, own: () => h.store.ownership.get() };
}

test('Play next on vMix goes as one sequence, and ON AIR follows its files under the one instance', async () => {
  const r = await vmixSequence();
  assert.equal(r.outcome.ok, true, r.outcome.note);
  assert.deepEqual(r.sent, [{ verb: 'sequence', slot: vmixSlot('clips'), entries: r.items.map((item, i) => ({
    item: { kind: 'media', name: item.name }, cueId: `vmix:["show","c${i + 1}","${item.id}"]`,
    ...(i === 2 ? { playback: { end: 'clear' } } : {}), media: { kind: 'movie', seconds: 10 },
  })) }]);
  const ahead = () => r.own().sequences['NoaCG Clips']?.next.map(e => e.cueId);
  assert.deepEqual(ahead(), ['c2', 'c3']);
  const takenAt = r.own().onAir.one.takenAt;
  r.read(0);
  const before = r.own();
  r.read(0);
  assert.equal(r.own(), before, 'a reading that says nothing new moves nothing');
  r.read(1);
  assert.deepEqual(r.own().onAir, { two: { cueId: 'c2', slot: vmixSlot('clips'), instance: 'mix.1', takenAt, end: 'hold' } });
  assert.deepEqual(ahead(), ['c3']);
  r.read(2);
  assert.deepEqual([Object.keys(r.own().onAir), r.own().onAir.three.end, ahead()], [['three'], 'clear', undefined]);
  // A file whose cue has left the rundown keeps the last one on air, so Out still reaches the player.
  const gone = await vmixSequence();
  gone.cues.splice(1, 1);
  gone.read(1);
  assert.deepEqual([Object.keys(gone.own().onAir), gone.own().replaced], [['one'], {}]);
});

test('Out and All out still take a vMix sequence off when it plays its next file on the way', async () => {
  const pressed = await vmixSequence();
  const out = pressed.press(pressed.cues[0], 'out');
  pressed.read(1);
  assert.equal((await out).ok, true);
  assert.deepEqual([pressed.sent.at(-1).verb, pressed.sent.at(-1).expectedPlayerInstance, pressed.own().onAir], ['out', 'mix.1', {}]);

  const r = await vmixSequence();
  let outcome;
  await finishVmixAllOut(r.h.store, SETTINGS, () => () => {},
    async cut => { r.read(1); outcome = await cut(r.cues[0]); },
    (selected, vmixCut) => vmixCut.owns() ? r.press(selected, 'out', { cut: true, vmixCut }) : null);
  assert.equal(outcome.ok, true, outcome.note);
  assert.deepEqual([r.sent.at(-1).verb, r.sent.at(-1).expectedPlayerInstance, r.own().onAir], ['out', 'mix.1', {}]);

  // Another Take in between is another playback: nothing of the old press reaches it.
  const replaced = await vmixSequence();
  const retake = replaced.press(replaced.cues[2], 'take');
  const stale = replaced.press(replaced.cues[0], 'out');
  await retake;
  assert.equal((await stale).ok, false);
  assert.deepEqual(replaced.sent.map(a => a.verb), ['sequence', 'take']);

  // Taken again (#4692): Out reaches the new run, and All out does once that plays its next file.
  for (const all of [false, true]) {
    const again = await vmixSequence();
    const instance = 'mix.2';
    const run = again.press(again.cues[0], 'take');
    let result;
    const off = all
      ? finishVmixAllOut(again.h.store, SETTINGS, () => () => {},
        async cut => { await run; again.read(1, instance); result = await cut(again.cues[0]); },
        (selected, vmixCut) => vmixCut.owns() ? again.press(selected, 'out', { cut: true, vmixCut }) : null)
      : again.press(again.cues[0], 'out').then(o => { result = o; });
    await off;
    assert.equal(result.ok, true, result.note);
    assert.deepEqual([again.sent.at(-1).verb, again.sent.at(-1).expectedPlayerInstance, again.own().onAir], ['out', instance, {}]);
  }
  // Pause and Resume too, when the run they were pressed on is replaced by its Re-take.
  for (const verb of ['pause', 'resume']) {
    const again = await vmixSequence();
    const run = again.press(again.cues[0], 'take');
    const pressed = again.press(again.cues[0], verb);
    await run;
    assert.equal((await pressed).ok, true);
    assert.deepEqual([again.sent.at(-1).verb, again.sent.at(-1).expectedPlayerInstance], [verb, 'mix.2']);
  }
  // On air at its second file and taken again from the first: an Out of the second is not the new run's.
  const second = await vmixSequence();
  second.read(1);
  const fromFirst = second.press(second.cues[0], 'take');
  const ofSecond = second.press(second.cues[1], 'out');
  assert.deepEqual([(await fromFirst).ok, (await ofSecond).ok], [true, false]);
  assert.deepEqual(second.sent.map(a => a.verb), ['sequence', 'sequence']);
});

test('a Play-through folder on vMix taken again, then Out or All out: one Out is sent and nothing is refused (#4692)', async () => {
  for (const stop of ['out', 'all-out']) {
    const T = { id: 'T', name: 'Opening', mode: 'through' };
    const items = ['one', 'two'].map(id => vt(id, { adapter: 'vmix', name: id + '.mov' }));
    const cues = items.map(item => cue(item.id, item.id, { folderId: 'T' }));
    const rundown = rundownOf(cues, items, [T]);
    rundown.slots = { itemSlot: () => vmixSlot('clips'), folderSlot: () => vmixSlot('clips') };
    const h = harness();
    h.store.bindVmix('paired');
    const sent = [];
    let held = Promise.resolve();
    let generation = 0;
    h.io.act = async (_, action, canSend) => {
      if (!canSend()) return { state: 'config', detail: 'cancelled' };
      sent.push(`${action.verb} ${action.expectedPlayerInstance ?? ''}`.trim());
      await held;
      await tick();
      const count = ++generation;
      return { state: 'ok', detail: 'accepted', generation: count, session: 'mix', instance: 'mix.' + count };
    };
    const outcomes = [];
    const serverVerb = async (c, verb, label, options) => {
      const outcome = await runVmixAndRecord(h.store, h.io, intentOf(rundown, c, verb, { label, options }), () => true, 'show');
      outcomes.push([verb, !!options?.late, outcome.ok, !!outcome.unheld]);
      return outcome;
    };
    const notes = [];
    const folders = createFolderPlayout(createPlayoutSession('show'), { now: () => 1000 }, () => ({
      cues, items, folders: new Map([['T', T]]), members: new Map([['T', cues]]), itemOf: rundown.itemOf, graphicOf: () => null,
      folderSteps: {}, stepMembers: () => [], folderName: f => f.name, takeBlocker: () => null, stepBlocker: () => null,
      ownership: () => h.store.ownership.get(), openTakes: () => [], unmarked: () => [], airsAt: () => null, liveCueOf: () => ({}), owedTakes: () => ({}), onLayer: () => null, setLiveCue: () => {},
      serverVerb, flush: async () => {}, note: text => notes.push(text), noteOver: () => {},
    }));
    await folders.take(T);
    const answer = Promise.withResolvers();
    held = answer.promise;
    const again = folders.take(T);
    for (let i = 0; i < 50 && sent.length < 2; i += 1) await tick();
    const results = [];
    const off = stop === 'out' ? folders.out(T)
      : Promise.all([folders.stopAll('all-out'), allOutAsPage({ h, rundown }, [cues[0]], results)]);
    answer.resolve();
    await Promise.all([again, off]);
    assert.deepEqual(sent, ['sequence', 'sequence', 'out mix.2']);
    assert.deepEqual(h.store.ownership.get().onAir, {});
    assert.deepEqual(outcomes.at(-1), ['out', true, false, true], 'the late Out found the clip already let go');
    if (stop === 'out') assert.equal(notes.at(-1), '✓ Out: Opening');
    else assert.deepEqual([notes.length, results.map(o => o.ok)], [1, [true]]);
  }
});

/** A folder of two clips on one vMix player, on its page's own verbs: its first clip is up, a Take or step of it is
 *  waiting for its answer, and `press` stops it. `up` is the clip on air by then, or none; `take` and `out` are what the
 *  player says to that Take and to the late Out, and `second` to any other Take. */
async function vmixFolderStopped({ mode = 'through', up = 'two', take, out, second, press = (r) => r.folders.out(r.T) }) {
  const T = { id: 'T', name: 'Opening', mode };
  const items = ['one', 'two'].map(id => vt(id, { adapter: 'vmix', name: id + '.mov' }));
  const cues = items.map(item => cue(item.id, item.id, { folderId: 'T' }));
  const rundown = rundownOf(cues, items, [T]);
  rundown.slots = { itemSlot: () => vmixSlot('clips'), folderSlot: () => vmixSlot('clips') };
  const h = harness();
  h.store.bindVmix('paired');
  const sent = [];
  const notes = [];
  const answers = [];
  let held = Promise.resolve();
  let generation = 0;
  h.io.act = async (_, action, canSend) => {
    if (!canSend()) return { state: 'config', detail: 'cancelled' };
    sent.push(`${action.verb} ${action.expectedPlayerInstance ?? ''}`.trim());
    await held;
    const said = answers.length && (action.verb === 'out' ? out : sent.length > 1 ? second : take);
    if (said) return said;
    const count = ++generation;
    return { state: 'ok', detail: 'accepted', generation: count, session: 'mix', instance: 'mix.' + count };
  };
  const serverVerb = (c, verb, label, options) =>
    // The page answers a late cut itself: All out sends its own (ProductionPage.tsx).
    options?.late && options.cut ? Promise.resolve(null) : runVmixAndRecord(h.store, h.io, intentOf(rundown, c, verb, { label, options }), () => true, 'show');
  let step = 0;
  const folders = createFolderPlayout(createPlayoutSession('show'), { now: () => 1000 }, () => ({
    cues, items, folders: new Map([['T', T]]), members: new Map([['T', cues]]), itemOf: rundown.itemOf, graphicOf: () => null,
    folderSteps: step ? { T: cues[step - 1].id } : {}, stepMembers: () => cues.map(c => ({ id: c.id, graphic: false, replaces: 'item:' + c.sourceId })), folderName: f => f.name, takeBlocker: () => null, stepBlocker: () => null,
    ownership: () => h.store.ownership.get(), openTakes: () => [], unmarked: () => [], airsAt: () => null, liveCueOf: () => ({}), owedTakes: () => ({}), onLayer: () => null, setLiveCue: () => {},
    serverVerb, stepOuts: () => async () => ({ ok: true, skipped: [], superseded: [], pressedAgain: [] }), isUp: () => false, takeCue: async c => { const said = await serverVerb(c, 'take', 'Take'); if (said.ok) folders.noteStep(c); else notes.push(said.note); },
    flush: async () => {}, note: text => notes.push(text), noteOver: (shown, text) => { if (notes.at(-1) === shown) notes.push(text); },
  }));
  const go = () => mode === 'manual' ? folders.step(T) : folders.take(T);
  if (up) await go();
  step = up ? 1 : 0;
  if (up === 'two') h.store.apply(parts => applyVmixReading(parts, {
    player: 'clips', layer: 0, producer: 'video', generation, paused: false, loop: false, file: 'two.mov', playerSource: 'two.mov',
    instance: 'mix.1', cueId: 'vmix:["show","two","two"]', position: 1, segment: { start: 0, length: 10 },
  }, 'mix', { showId: 'show', cues, items, slotOf: () => vmixSlot('clips'), now: 2000 }));
  assert.deepEqual(Object.keys(h.store.ownership.get().onAir), up ? [up] : []);
  sent.length = notes.length = 0;
  answers.push('now');
  const answer = Promise.withResolvers();
  held = answer.promise;
  const again = go();
  for (let i = 0; i < 50 && !sent.length; i += 1) await tick();
  const pressed = press({ folders, T, takeTwo: () => serverVerb(cues[1], 'take', 'Take') });
  await tick();
  answer.resolve();
  await Promise.all([again, pressed]);
  const read = (row) => h.store.apply(parts => applyVmixReading(parts, { player: 'clips', layer: 0, generation, paused: false, loop: false, ...row }, 'mix', { showId: 'show', cues, items, slotOf: () => vmixSlot('clips'), now: 3000 }));
  return { sent, notes, onAir: Object.keys(h.store.ownership.get().onAir), folders, T, h, read, cues, serverVerb };
}

test('Out of a vMix folder whose next Take is on its way says what its late Out came to (#4697)', async () => {
  const OFF = '✓ Out: Opening';
  const WAIT = 'Out: Opening. Waiting for its Take to end.';
  const GONE = /did not take all of it off\..* This cue is no longer on its vMix player\.$/;
  const lost = { state: 'unreachable', detail: 'vMix did not answer', playerUncertain: true, uncertain: true };
  for (const [mode, up] of [['through', 'two'], ['manual', 'one']]) {
    const verb = mode === 'manual' ? 'take' : 'sequence';
    const off = await vmixFolderStopped({ mode, up });
    assert.deepEqual([off.sent, off.notes, off.onAir], [[verb, 'out mix.2'], [WAIT, OFF], []], mode);

    // The late Out failed: its own reason, and not that the first one found its clip gone.
    const failed = await vmixFolderStopped({ mode, up, out: { state: 'refused', detail: 'vMix said no' } });
    assert.match(failed.notes.at(-1), /^Out: Opening did not take all of it off\..*vMix said no/, mode);
    assert.doesNotMatch(failed.notes.at(-1), GONE);
    assert.equal(failed.onAir.length, 1);

    // The Take was not confirmed, so its clip may play and no late Out can name it: never a tick.
    const unsure = await vmixFolderStopped({ mode, up, take: lost });
    assert.deepEqual(unsure.sent, [verb], mode);
    assert.match(unsure.notes.at(-1), /^Out: Opening did not take all of it off\. It may still be on NoaCG Clips\. .*vMix did not answer$/);
    assert.ok(!unsure.notes.includes(OFF));

    // Refused before it was sent: the clip from before still plays, and the Out itself takes it off.
    const stood = await vmixFolderStopped({ mode, up, take: { state: 'refused', detail: 'no' } });
    assert.deepEqual([stood.sent, stood.notes.at(-1), stood.onAir], [[verb, 'out mix.1'], OFF, []], mode);
  }
});

test('a Take vMix did not confirm is remembered on its player, so Out of its folder never ticks (#4715)', async () => {
  const lost = { state: 'unreachable', detail: 'vMix did not answer', playerUncertain: true, uncertain: true };
  const refused = { state: 'refused', detail: 'vMix said no', playerUncertain: true };
  const MAY = /^Out: Opening did not take all of it off\. It may still be on NoaCG Clips\. /;
  const OFF = '✓ Out: Opening';
  const again = async (r) => { await r.folders.out(r.T); return r.notes.at(-1); };
  for (const mode of ['through', 'manual']) {
    for (const up of [null, 'one']) for (const take of [lost, refused]) {
      const r = await vmixFolderStopped({ mode, up, take });
      assert.equal(r.sent.length, 1, 'no Out goes for a playback the page cannot name');
      assert.match(r.notes.at(-1), MAY, `${mode} ${up} ${take.state}`);
      assert.ok(!r.notes.includes(OFF));
    }
    // Refused before vMix was asked: nothing was on air, and nothing went up.
    assert.equal((await vmixFolderStopped({ mode, up: null, take: { state: 'refused', detail: 'no' } })).notes.at(-1), OFF);
    assert.deepEqual((await vmixFolderStopped({ mode, up: null })).sent.at(-1), 'out mix.1');
  }
  // What settles it, and what does not.
  const kept = [
    r => r.serverVerb(r.cues[1], 'take', 'Take'),
    r => r.read({ producer: 'video', file: 'someone.mov', playerSource: 'someone.mov', position: 1 }),
    r => r.h.store.bindVmix('another'),
  ];
  for (const event of kept) {
    const r = await vmixFolderStopped({ up: null, take: lost, second: lost });
    await event(r);
    assert.match(await again(r), MAY, String(event));
    // So a delete of that cue asks first (#4924).
    assert.equal(vmixCueUnsure(r.h.store.ownership.get(), 'one'), true, String(event));
  }
  const settled = [
    r => r.serverVerb(r.cues[1], 'take', 'Take'),
    r => r.read({ producer: 'empty' }),
    r => r.read({ producer: 'video', file: 'one.mov', playerSource: 'one.mov', instance: 'mix.9', cueId: 'vmix:["show","one","one"]', position: 1, segment: { start: 0, length: 10 } }),
  ];
  for (const event of settled) {
    const r = await vmixFolderStopped({ up: null, take: lost });
    await event(r);
    assert.equal(await again(r), OFF, String(event));
    assert.equal(vmixCueUnsure(r.h.store.ownership.get(), 'one'), false, String(event));
    assert.deepEqual([r.h.store.ownership.get().vmixUnsure, r.h.store.ownership.get().onAir], [undefined, {}]);
  }
  // A failed Take of a cue outside the folder hides nothing.
  const other = await vmixFolderStopped({ up: null, take: lost, second: lost });
  await other.serverVerb({ ...other.cues[1], id: 'elsewhere' }, 'take', 'Take');
  assert.match(await again(other), MAY);
});

test('Out of a vMix folder pressed twice, or followed by All out, says nothing false (#4697)', async () => {
  const twice = ({ folders, T }) => Promise.all([folders.out(T), folders.out(T)]);
  const r = await vmixFolderStopped({ press: twice });
  assert.deepEqual([r.sent, r.notes, r.onAir], [['sequence', 'out mix.2'], [...Array(2).fill('Out: Opening. Waiting for its Take to end.'), ...Array(2).fill('✓ Out: Opening')], []]);
  // A clip of the folder taken on its own between the two: the first Out's success says nothing of it.
  for (const second of [undefined, { state: 'unreachable', detail: 'vMix did not answer', playerUncertain: true, uncertain: true }]) {
    const between = await vmixFolderStopped({
      up: 'one', second,
      press: ({ folders, T, takeTwo }) => Promise.all([folders.out(T), takeTwo(), folders.out(T)]),
    });
    assert.deepEqual([between.sent, between.onAir], [['sequence', 'out mix.2', 'take'], second ? [] : ['two']]);
    assert.match(between.notes.at(-1), /did not take all of it off/);
  }
  // All out cuts it and says so itself; the folder's Out adds neither a tick nor a warning after it.
  const cut = await vmixFolderStopped({ press: ({ folders, T }) => { const out = folders.out(T); void folders.stopAll('all-out'); return out; } });
  assert.deepEqual([cut.sent, cut.notes], [['sequence'], []]);
});

test('a vMix folder that loops goes as one looping sequence on its player, from whichever clip is taken', async () => {
  const r = await vmixSequence();
  const folder = { id: 'f', name: 'Reel', mode: 'through', end: 'loop' };
  const cues = r.cues.map(c => ({ ...c, folderId: 'f' }));
  const rundown = rundownOf(cues, r.items, [folder]);
  rundown.slots = { itemSlot: () => vmixSlot('clips'), folderSlot: () => vmixSlot('clips') };
  const outcome = await runVmixAndRecord(r.h.store, r.h.io, intentOf(rundown, cues[1], 'take'), () => true, 'show');
  assert.equal(outcome.ok, true, outcome.note);
  const action = r.sent.at(-1);
  assert.deepEqual([action.verb, action.loop, action.slot, action.entries.map(e => e.item.name)], ['sequence', true, vmixSlot('clips'), ['two.mov', 'three.mov', 'one.mov']]);
  assert.equal(action.entries[0].cueId, 'vmix:["show","c2","two"]');
});

test('All out cuts a vMix playback whose cue has left the rundown, by its instance', async () => {
  const orphaned = async () => {
    const r = await vmixSequence();
    const row = { player: 'clips', layer: 0, producer: 'video', generation: 1, paused: false, loop: false, file: 'two.mov', playerSource: 'two.mov', instance: 'mix.1', cueId: r.entries[1].cueId, position: 1, segment: { start: 0, length: 10 } };
    r.h.store.apply(() => applyVmixReading({ ownership: NO_OWNERSHIP, timing: {} }, row, 'mix', { showId: 'show', cues: [r.cues[0], r.cues[2]], items: r.items, slotOf: () => vmixSlot('clips'), now: 2000 }));
    assert.deepEqual(r.own().onAir, {});
    return r;
  };
  const allOut = async (r, ofCues) => {
    const notes = [];
    await finishVmixAllOut(r.h.store, SETTINGS, () => () => {}, async (cut, report) => { if (ofCues) report(ofCues); }, () => null,
      { held: vmixWithoutCue(r.own(), [], r.items), cut: (held, { current }) => outVmixUnnamed(r.h.store, r.h.io, held, current) }, note => notes.push(note));
    return notes;
  };
  const r = await orphaned();
  assert.deepEqual(await allOut(r), []);
  assert.deepEqual([r.sent.at(-1).verb, r.sent.at(-1).expectedPlayerInstance, r.own().vmixUnnamed], ['out', 'mix.1', undefined]);

  // Pressed twice: the second finds it gone, and neither sends again nor says that it failed.
  const twice = await orphaned();
  assert.deepEqual(await Promise.all([allOut(twice), allOut(twice)]), [[], []]);
  assert.deepEqual(twice.sent.map(a => a.verb), ['sequence', 'out']);

  const refused = await orphaned();
  refused.h.io.act = async () => ({ state: 'refused', detail: 'The playback instance changed.' });
  const why = 'All out: NoaCG Clips did not clear: The playback instance changed.';
  assert.deepEqual(await allOut(refused), [why]);
  assert.equal((await allOut(refused, 'All out did not clear Lower third.')).at(-1), `All out did not clear Lower third. ${why}`, 'neither failure covers the other');
  assert.ok(refused.own().vmixUnnamed, 'still there until the player is read again');

  // The cue of a clip this page has on air goes, and All out is pressed before the next reading.
  const deleted = await vmixSequence();
  assert.deepEqual(vmixWithoutCue(deleted.own(), deleted.cues, deleted.items), [], 'its cue names it');
  assert.deepEqual(vmixWithoutCue(deleted.own(), [], deleted.items).map(u => u.file), ['one.mov']);
  assert.deepEqual(await allOut(deleted), []);
  assert.deepEqual([deleted.sent.at(-1).verb, deleted.sent.at(-1).expectedPlayerInstance, deleted.own().onAir], ['out', 'mix.1', {}]);
});

test('a playing vMix clip changed to Play next is told nothing, and the operator that it waits for a Take', async () => {
  const r = await vmixSequence();
  const ability = { ...TIMED, features: [...TIMED.features, 'sequence'], capabilities: [...TIMED.capabilities, 'sequence'] };
  const change = (c, playback) => changeVmixEnding(r.h.store, r.h.io, { cue: { ...c, playback }, item: r.items[r.cues.indexOf(c)], label: 'CLIP', rundown: r.rundown, ability }, () => true);
  assert.equal(await change(r.cues[0], { end: 'next' }), null, 'a run already going is left as it is');
  assert.equal((await change(r.cues[0], { end: 'hold' })).ok, true);
  assert.equal(r.own().sequences['NoaCG Clips'], undefined, 'another ending stops the run');
  const waits = await change(r.cues[0], { end: 'next' });
  assert.equal(waits.note, 'CLIP: the ending on air was not changed, it applies at the next Take: vMix starts Play next with a Take.');
  assert.deepEqual(r.sent.map(a => a.verb), ['sequence', 'ending']);
});

test('a vMix run that no longer matches the rundown, or that a refused ending may have stopped, says so', async () => {
  const ability = { ...TIMED, features: [...TIMED.features, 'sequence'], capabilities: [...TIMED.capabilities, 'sequence'] };
  const change = (r, end) => changeVmixEnding(r.h.store, r.h.io, { cue: { ...r.cues[0], playback: { end } }, item: r.items[0], label: 'CLIP', rundown: r.rundown, ability }, () => true);
  const moved = await vmixSequence();
  moved.rundown.cues = [moved.cues[0], moved.cues[2], moved.cues[1]];
  assert.match((await change(moved, 'next')).note, /applies at the next Take: vMix starts Play next with a Take\.$/);
  assert.deepEqual(moved.sent.map(a => a.verb), ['sequence']);

  const late = await vmixSequence();
  late.h.io.act = async () => ({ state: 'refused', detail: 'Another file plays.' });
  late.h.log.length = 0;
  assert.equal((await change(late, 'clear')).note, 'CLIP: the ending on air was not changed, and Play next may have stopped: Another file plays.');
  assert.ok(late.h.log.includes('wake'), 'the player is read again');
});

test('a vMix ending sends nothing once its clip was replaced or its production moved on', async () => {
  for (const change of ['replaced', 'moved on', 'paired anew']) {
    const { r, actions, ending } = await vmixOnAir();
    const replacing = change === 'replaced' ? r.press(r.b, 'take') : undefined;
    const pending = ending('clear', {}, () => change !== 'moved on');
    if (change === 'paired anew') r.h.store.bindVmix('another');
    await replacing;
    assert.equal((await pending).ok, false, change);
    assert.deepEqual(actions.filter(a => a.verb === 'ending'), [], change);
  }
});

test('a vMix ending with no clear answer is never said as unchanged, and the player is read again', async () => {
  const { r, ending, live } = await vmixOnAir();
  r.h.io.act = async () => ({ state: 'bridge', detail: 'The vMix action result is unknown.', unknownAction: true, playerUncertain: true });
  const outcome = await ending('clear');
  assert.equal(outcome.uncertain, true);
  assert.match(outcome.note, /sent but not confirmed/);
  assert.equal(live(), undefined);
  assert.ok(r.h.log.includes('wake'));
});

test('a faded vMix Out takes its cue off air at once', async () => {
  const { r, actions, live } = await vmixOnAir();
  r.a.playback = { fadeOut: 'long' };
  assert.equal((await r.press(r.a, 'out')).ok, true);
  assert.equal(actions[0].fadeOut, 1);
  assert.equal(live(), undefined);
});

test('a vMix clip offers a live ending only through a Bridge that times clips on a vMix that ends them', () => {
  const clip = { kind: 'media', adapter: 'vmix', mediaKind: 'movie' };
  assert.equal(changesEndingOnAir(TIMED, clip), true);
  assert.equal(changesEndingOnAir({ ...TIMED, features: ['ending', 'vmix-media'] }, clip), false);
  assert.equal(changesEndingOnAir({ ...TIMED, capabilities: ['state'] }, clip), false);
  assert.equal(changesEndingOnAir(TIMED, { ...clip, mediaKind: 'still' }), false);
});

// ── AN ENDING CHANGED WHILE THE CLIP PLAYS (issue #763) ──

/** OPENER looping on 2-10, taken by this page, SHOW after it; `run` sends OPENER's NEW ending `end`. */
function endingCase(end, { onAir, states, timing, sequences, warning, ability = { state: 'ok', features: ['playback', 'sequence', 'ending'], capabilities: ['end', 'fade', 'level', 'trim', 'sequence'] }, b = {} } = {}) {
  const r = rundownOf([cue('a', 'a', { playback: { end: 'loop' } }), cue('b', 'b', b)], [vt('a'), vt('b')]);
  const h = harness({ states, onAir: onAir ?? { a: { cueId: 'a', slot: slot(2, 10), end: 'loop' } } });
  if (sequences) h.store.apply((parts) => ({ ...parts, ownership: { ...parts.ownership, sequences } }));
  h.store.apply((parts) => ({ ...parts, timing: { '2-10': { segment: { start: 0, length: 10 }, position: 3, paused: false, loop: true, at: 0, source: 'server', ...timing } } }));
  // An action accepted with a warning: a line after the first did not go.
  const io = warning ? { ...h.io, act: async () => ({ state: 'ok', detail: 'connected', generation: 4, session: 's1', warning }) } : h.io;
  // A click choosing `end` on cue `at` (0: OPENER, 1: SHOW), as the page sends it.
  const ending = (end, at = 0) => ({ cue: { ...r.cues[at], playback: { end } }, item: vt(at ? 'b' : 'a'), label: at ? 'SHOW' : 'OPENER', rundown: r, ability });
  return { r, h, ending, run: () => changeEnding(h.recorded, io, ending(end)) };
}

test('Play next on a looping clip: the files after it go as `then` on its slot, read from the rundown with the NEW ending', async () => {
  const { h, run } = endingCase('next');
  const outcome = await run();
  assert.deepEqual(outcome, { ok: true, note: '✓ OPENER then plays B', accepted: [] });
  assert.deepEqual(h.sent.map((s) => s.action), [
    { verb: 'ending', slot: slot(2, 10), item: { kind: 'media', name: 'A' }, then: [{ item: { kind: 'media', name: 'B' }, cueId: 'b', media: { kind: 'movie', seconds: 10 } }] },
  ]);
  const own = h.store.ownership.get();
  assert.equal(own.onAir.a.end, 'next');
  assert.deepEqual(own.sequences['2-10'].next.map((e) => e.item.name), ['B']);
  assert.deepEqual(own.generations['2-10'], { generation: 1, session: 's1' });
  assert.equal(h.store.timing.get()['2-10'].loop, false);
  assert.ok(h.log.includes('wake'));
});

test('Hold on a looping clip sends the plain ending and takes the follower away', async () => {
  const { h, run } = endingCase('hold');
  assert.equal((await run()).note, '✓ OPENER holds its last frame at its end');
  assert.deepEqual(h.sent[0].action, { verb: 'ending', slot: slot(2, 10), item: { kind: 'media', name: 'A' } });
  assert.equal(h.store.ownership.get().sequences['2-10'], undefined);
});

test('a clip a Play next run reached is changed on the run\'s slot, not its own', async () => {
  const { h, run } = endingCase('hold', { onAir: { a: { cueId: 'a', slot: slot(2, 30), end: 'loop' } } });
  await run();
  assert.deepEqual(h.sent[0].action.slot, slot(2, 30));
});

test('nothing is sent when the cue is not the one up, the Bridge cannot change it, or the ending on air is the one asked for', async () => {
  for (const [end, opts] of [
    ['next', { ability: { state: 'ok', features: ['playback', 'sequence'] } }],
    ['next', { onAir: { a: { cueId: 'other', slot: slot(2, 10) } } }],
    ['next', { onAir: {} }],
    ['loop', {}],
  ]) {
    const { h, run } = endingCase(end, opts);
    assert.equal(await run(), null);
    assert.deepEqual(h.sent, []);
  }
});

test('a clip that has ended is said, not sent', async () => {
  const { h, run } = endingCase('next', { timing: { endedAt: 5 } });
  assert.deepEqual(await run(), { ok: false, note: 'OPENER has ended, so its new ending applies at the next Take.', accepted: [] });
  assert.deepEqual(h.sent, []);
});

test('Hold on a clip a Play next run reached is sent, though it reads as Hold: the run\'s next file still follows it', async () => {
  const { h, run } = endingCase('hold', { onAir: { a: { cueId: 'a', slot: slot(2, 10), end: 'hold' } }, sequences: { '2-10': { next: [{ item: { kind: 'media', name: 'C' } }] } } });
  assert.equal((await run()).ok, true);
  assert.deepEqual(h.sent.map((s) => s.action.verb), ['ending']);
  assert.equal(h.store.ownership.get().sequences['2-10'], undefined);
});

test('Play next is held to a Take\'s checks on the files it queues', async () => {
  const { h, run } = endingCase('next', { b: { playback: { fadeIn: 'short' } }, ability: { state: 'ok', features: ['playback', 'sequence', 'ending'], capabilities: ['end', 'sequence'] } });
  const outcome = await run();
  assert.equal(outcome.ok, false);
  assert.match(outcome.note, /^OPENER: the ending on air was not changed, it applies at the next Take: B, which this cue plays next: /);
  assert.deepEqual(h.sent, []);
});

test('Loop accepted with a warning still loops: the warning is said and the loop folded', async () => {
  const { h, run } = endingCase('loop', { onAir: { a: { cueId: 'a', slot: slot(2, 10), end: 'next' } }, warning: 'CasparCG refused LOADBG EMPTY.' });
  const outcome = await run();
  assert.equal(outcome.note, 'OPENER: CasparCG refused LOADBG EMPTY.');
  assert.equal(h.store.ownership.get().onAir.a.end, 'loop');
  assert.equal(h.store.timing.get()['2-10'].loop, true);
});

test('a refused ending changes nothing on air and says it applies at the next Take', async () => {
  const { h, run } = endingCase('next', { states: ['bridge'] });
  const outcome = await run();
  assert.equal(outcome.ok, false);
  assert.equal(outcome.note, 'OPENER: the ending on air was not changed, it applies at the next Take: refused (bridge)');
  assert.equal(h.store.ownership.get().onAir.a.end, 'loop');
  assert.equal(h.store.timing.get()['2-10'].loop, true);
});

test('an ending accepted with a warning says it, and folds no sequence the Bridge is not running', async () => {
  const { h, run } = endingCase('next', { warning: 'CasparCG refused LOOP 0.' });
  const outcome = await run();
  assert.deepEqual(outcome, { ok: true, note: 'OPENER: CasparCG refused LOOP 0.', accepted: [] });
  assert.equal(h.store.ownership.get().sequences['2-10'], undefined);
  assert.equal(h.store.ownership.get().onAir.a.end, 'loop');
});

/** An `act` that holds each ending open until the test lets it go, so a second click can come
 *  while the Bridge has not answered the first (issue #3032). */
function heldAct(h) {
  const held = [];
  const act = (s, action) => new Promise((resolve) => held.push(() => resolve(h.io.act(s, action))));
  return { io: { ...h.io, act }, held };
}

test('Hold then Loop within one round trip ends with Loop on air: the second waits for the first, then is judged against it (#3032)', async () => {
  const { h, ending } = endingCase('hold');
  const gate = heldAct(h);
  const hold = changeEnding(h.recorded, gate.io, ending('hold'));
  await tick();
  const loop = changeEnding(h.recorded, gate.io, ending('loop'));
  await tick();
  assert.equal(gate.held.length, 1, 'the second ending is not sent while the first is out');
  gate.held.shift()();
  assert.equal((await hold).note, '✓ OPENER holds its last frame at its end');
  await tick();
  assert.equal(gate.held.length, 1, 'the Loop goes once the Hold is answered');
  gate.held.shift()();
  assert.equal((await loop).note, '✓ OPENER loops until Out');
  assert.deepEqual(h.sent.map((s) => s.action.verb), ['ending', 'ending']);
  assert.equal(h.store.ownership.get().onAir.a.end, 'loop');
  assert.equal(h.store.timing.get()['2-10'].loop, true);
});

test('a second click on the ending already on its way sends nothing more (#3032)', async () => {
  const { h, ending } = endingCase('hold');
  const gate = heldAct(h);
  const intent = ending('hold');
  const first = changeEnding(h.recorded, gate.io, intent);
  await tick();
  const second = changeEnding(h.recorded, gate.io, intent);
  await tick();
  gate.held.shift()();
  assert.equal((await first).ok, true);
  assert.equal(await second, null);
  assert.equal(h.sent.length, 1);
});

test('a refused first ending does not stop the second: it is judged against what is on air (#3032)', async () => {
  const { h, ending } = endingCase('hold', { states: ['bridge'] });
  const gate = heldAct(h);
  const hold = changeEnding(h.recorded, gate.io, ending('hold'));
  await tick();
  const clear = changeEnding(h.recorded, gate.io, ending('clear'));
  await tick();
  gate.held.shift()();
  assert.equal((await hold).ok, false);
  await tick();
  gate.held.shift()();
  assert.equal((await clear).note, '✓ OPENER clears at its end');
  assert.equal(h.store.ownership.get().onAir.a.end, 'clear');
});

test('a clip a Play next run moves on to waits for the ending still out on its slot (#3032)', async () => {
  const { h, ending } = endingCase('hold');
  const gate = heldAct(h);
  const first = changeEnding(h.recorded, gate.io, ending('hold'));
  await tick();
  h.store.apply((parts) => ({ ...parts, ownership: { ...parts.ownership, onAir: { b: { cueId: 'b', slot: slot(2, 10), end: 'loop' } } } }));
  const second = changeEnding(h.recorded, gate.io, ending('hold', 1));
  await tick();
  assert.equal(gate.held.length, 1, 'one change out on 2-10 at a time');
  gate.held.shift()();
  await first;
  await tick();
  gate.held.shift()();
  assert.equal((await second).note, '✓ SHOW holds its last frame at its end');
  assert.equal(h.store.ownership.get().onAir.b.end, 'hold');
});

test('an ending not confirmed in time is said as sent, and a click waiting behind it is said, not sent (#3032)', async () => {
  const { h, ending } = endingCase('hold');
  const held = [];
  const io = { ...h.io, act: (s, action) => new Promise((resolve) => held.push(() => {
    h.sent.push({ settings: s, action });
    resolve({ state: 'server', detail: 'NoaCG Bridge did not answer in time.', uncertain: true });
  })) };
  const hold = changeEnding(h.recorded, io, ending('hold'));
  await tick();
  const loop = changeEnding(h.recorded, io, ending('loop'));
  const clear = changeEnding(h.recorded, io, ending('clear'));
  await tick();
  held.shift()();
  const first = await hold;
  assert.equal(first.uncertain, true);
  assert.equal(first.note, 'OPENER: the new ending was sent but not confirmed: NoaCG Bridge did not answer in time.');
  for (const later of [await loop, await clear]) {
    assert.equal(later.ok, false);
    assert.equal(later.note, 'OPENER: this ending was not sent, because the one before it was not confirmed. Check the output.');
  }
  assert.equal(h.sent.length, 1);
});

test('Play next clicked twice within one round trip sends it twice, in order (#3032)', async () => {
  const { h, ending } = endingCase('next');
  const gate = heldAct(h);
  const intent = ending('next');
  const first = changeEnding(h.recorded, gate.io, intent);
  await tick();
  const second = changeEnding(h.recorded, gate.io, intent);
  await tick();
  assert.equal(gate.held.length, 1);
  gate.held.shift()();
  await first;
  await tick();
  gate.held.shift()();
  assert.equal((await second).note, '✓ OPENER then plays B');
  assert.deepEqual(h.store.ownership.get().sequences['2-10'].next.map((e) => e.item.name), ['B']);
});
