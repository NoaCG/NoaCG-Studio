// guards: src/control/serverTakesOut.ts, src/control/serverCueOut.ts
//
// ALL OUT AND THE SERVER TAKES STILL OUT (issue #4694), against a pretend Bridge that runs one slot's
// commands in the order they came, as the real one does (cli/src/playout/slots.ts `serial`). The page's
// half of the wiring is e2e/playout-folders.spec.ts and e2e/playout-cues.spec.ts; the vMix cut is
// scripts/server-verbs.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { cutTakes, stoppedOutcome, serverTakesOut, UNCERTAIN_TAKE_MS } = await import('../src/control/serverTakesOut.ts');
const { runAndRecord } = await import('../src/control/serverVerbs.ts');
const { throughPlaces } = await import('../src/control/serverPlayout.ts');
const { createServerPlayoutStore } = await import('../src/control/serverPlayoutStore.ts');

const SETTINGS = { channel: 2 };
const at = (layer) => ({ adapter: 'casparcg', channel: 2, layer });
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

function timers() {
  const set = [];
  return {
    after: (ms, fn) => { const t = { ms, fn, live: true }; set.push(t); return () => { t.live = false; }; },
    run: (ms) => { for (const t of set.filter((x) => x.live && x.ms === ms)) { t.live = false; t.fn(); } },
  };
}

/** Two clips on layer 10 and one on 11, taken as the page takes them (ProductionPage `sendServerVerb`). */
function rig() {
  const items = [['one', 10], ['two', 10], ['three', 11]].map(([id, layer]) => ({ id, adapter: 'casparcg', kind: 'media', name: id.toUpperCase(), layer, mediaKind: 'movie', frames: 250, fps: 25 }));
  const cues = items.map((item) => ({ id: `c-${item.id}`, sourceId: item.id, source: 'playout', label: item.name, values: {} }));
  const clock = timers();
  /** The page draws an answer when `takes.drawn` says so, unless a test draws at once. */
  const page = { drawn: false };
  const store = createServerPlayoutStore();
  const takes = serverTakesOut(() => page.drawn, clock.after);
  const sent = [];
  /** What plays on each layer, whatever the page believes. */
  const plays = {};
  const holds = {};
  const answers = {};
  const turns = {};
  let generation = 0;
  const bridge = (action) => {
    const { layer } = action.slot;
    const name = action.item?.name ?? '';
    sent.push(`${action.verb} ${layer}${name && ` ${name}`}`);
    const run = (turns[layer] ?? Promise.resolve()).then(async () => {
      const mine = (generation += 1);
      await holds[name || action.verb]?.promise;
      const answer = answers[name || action.verb];
      if (answer) return answer;
      if (action.verb === 'take') plays[layer] = name;
      else delete plays[layer];
      return { state: 'ok', detail: 'ok', generation: mine, session: 's', ...(action.verb === 'take' ? { instance: `s.${mine}` } : {}) };
    });
    turns[layer] = run.then(() => undefined);
    return run;
  };
  const rundown = {
    cues, items, folders: [], members: new Map(), places: throughPlaces(cues, items, []), itemOf: (c) => items.find((i) => i.id === c.sourceId) ?? null,
    slots: { itemSlot: (_, item) => at(item.layer), folderSlot: () => at(10) },
  };
  const io = (taking, health) => ({
    act: async (settings, action) => {
      await health;
      const starts = action.verb === 'take';
      const may = !taking || (starts ? takes.mayLeave(taking, action.slot, settings) : !taking.stopped);
      const result = may ? await bridge(action) : null;
      if (taking && starts) takes.answered(taking, result);
      return result ?? { state: 'config', detail: 'cancelled' };
    },
    loadSettings: () => SETTINGS, now: () => 1, wake: () => {}, flush: async () => {}, cueView: () => ({ values: {} }),
  });
  const press = async (id, verb = 'take', health = undefined) => {
    const item = items.find((i) => i.id === id);
    const cue = cues.find((c) => c.sourceId === id);
    const taking = verb === 'take' ? takes.begin(cue, item) : null;
    let passed = false;
    const outcome = await runAndRecord(store, io(taking, health), { cue, item, verb, label: item.name, blocked: null, readable: false, rundown }, (accepted) => {
      passed = !!taking?.again && accepted.length > 0;
      return passed ? 'All out was pressed after it.' : undefined;
    });
    for (const done of outcome.accepted) takes.replaced(done.slot);
    if (taking) takes.end(taking, outcome);
    return (taking && stoppedOutcome(taking, outcome, item.name, passed)) ?? outcome;
  };
  /** An Out of one cue as the page sends it, at a place a Take of it went to or by name. */
  const outPress = (item, slot) => runAndRecord(store, io(null), { cue: cues.find((c) => c.sourceId === item.id), item, verb: 'out', label: `Out of ${item.name}`, blocked: null, readable: false, rundown, options: slot ? { at: slot } : {} });
  const allOut = () => cutTakes(store, takes.stop(), { cut: (slot) => bridge({ verb: 'clear', slot }), cleared: takes.replaced, wake: () => {} });
  const up = () => Object.fromEntries(Object.entries(store.ownership.get().onAir).map(([id, live]) => [id, live.slot.layer]));
  return { items, clock, page, store, takes, sent, plays, holds, answers, press, outPress, allOut, up, hold: (name) => (holds[name] = Promise.withResolvers()) };
}

test('a Take may be on from its press until it is answered, and while it is not confirmed (#4863)', async () => {
  const r = rig();
  const held = r.hold('ONE');
  assert.equal(r.takes.mayBeOn('c-one'), false);
  const take = r.press('one');
  assert.deepEqual([r.takes.mayBeOn('c-one'), r.takes.mayBeOn('c-two')], [true, false]);
  await settle();
  held.resolve();
  await take;
  r.takes.drawn();
  assert.equal(r.takes.mayBeOn('c-one'), false, 'answered: the page has it on air');
  r.answers.TWO = { state: 'server', detail: 'no answer', uncertain: true };
  await r.press('two');
  r.takes.drawn();
  assert.equal(r.takes.mayBeOn('c-two'), true);
  r.clock.run(UNCERTAIN_TAKE_MS);
  assert.equal(r.takes.mayBeOn('c-two'), false);
});

test('a Take still out at All out is cut in the press itself, on its own layer, and is off once both are answered', async () => {
  const r = rig();
  const held = r.hold('ONE');
  assert.equal(r.takes.part.get(), false);
  const take = r.press('one');
  assert.equal(r.takes.part.get(), true, 'All out has something to stop from the press on');
  await settle();
  const cut = r.allOut();
  assert.deepEqual(r.sent, ['take 10 ONE', 'clear 10'], 'nothing is awaited before the cut goes');
  assert.deepEqual([...cut.slots], ['2-10']);
  held.resolve();
  const outcome = await take;
  assert.deepEqual([outcome.ok, outcome.note], [false, 'ONE: All out was pressed after it.']);
  assert.deepEqual(await cut.failed, []);
  assert.deepEqual([r.plays, r.up()], [{}, {}]);
  r.takes.drawn();
  assert.equal(r.takes.part.get(), false);
  // Nothing is left to cut: the next All out sends nothing for it.
  r.allOut();
  assert.equal(r.sent.length, 2);
});

test('an answered Take is All out\'s to stop only until the page has drawn it', async () => {
  for (const drawn of [false, true]) {
    const r = rig();
    r.page.drawn = drawn;
    await r.press('one');
    assert.equal(r.takes.part.get(), !drawn);
    r.allOut();
    assert.deepEqual(r.sent, ['take 10 ONE', ...(drawn ? [] : ['clear 10'])]);
  }
});

test('a Take pressed after All out stays: another cue on the layer, and the same cue there or moved to another', async () => {
  for (const [next, layer] of [['two', 10], ['one', 10], ['one', 12]]) {
    const r = rig();
    const held = r.hold('ONE');
    const first = r.press('one');
    await settle();
    const cut = r.allOut();
    r.items[0].layer = layer;
    delete r.holds.ONE;
    const second = r.press(next);
    await settle();
    held.resolve();
    assert.deepEqual([(await first).ok, (await second).ok, await cut.failed], [false, true, []]);
    await settle();
    assert.deepEqual([r.plays, r.up()], [{ [layer]: next.toUpperCase() }, { [next]: layer }], `${next} on ${layer}`);
  }
});

test('a Take that has not left the page is never sent, and a moved Re-take stops after its Out', async () => {
  const r = rig();
  const health = Promise.withResolvers();
  const asking = r.press('one', 'take', health.promise);
  await settle();
  const cut = r.allOut();
  health.resolve();
  assert.deepEqual([(await asking).note, r.sent, [...cut.slots]], ['ONE was not sent: All out was pressed after it.', [], []]);

  await r.press('one');
  r.takes.drawn();
  r.items[0].layer = 12;
  const out = r.hold('ONE');
  const moving = r.press('one');
  await settle();
  r.allOut();
  out.resolve();
  assert.equal((await moving).note, 'ONE was not sent: All out was pressed after it.');
  assert.deepEqual([r.sent, r.plays, r.up()], [['take 10 ONE', 'out 10 ONE'], {}, {}]);
});

test('each layer gets one cut however many Takes went there, and one slow layer holds up no other', async () => {
  const r = rig();
  const held = r.hold('ONE');
  const slow = [r.press('one'), r.press('two')];
  const quick = r.press('three');
  assert.equal((await quick).ok, true);
  await settle();
  const cut = r.allOut();
  await settle();
  assert.deepEqual(r.sent.slice(3).sort(), ['clear 10', 'clear 11']);
  assert.deepEqual(r.plays, {}, 'the quick layer is off while the slow one still opens its clip');
  assert.deepEqual([cut.of({ id: 'c-three' }), cut.of({ id: 'c-one' })], ['cut', undefined], 'the one up gets no second cut');
  held.resolve();
  await Promise.all(slow);
  assert.deepEqual([await cut.failed, r.plays, r.up()], [[], {}, {}]);
});

test('what was up on the layer goes with the Take, also when the Take is refused', async () => {
  for (const refused of [false, true]) {
    const r = rig();
    await r.press('one');
    r.takes.drawn();
    if (refused) r.answers.TWO = { state: 'server', detail: 'no such file' };
    const held = r.hold('TWO');
    const take = r.press('two');
    await settle();
    const cut = r.allOut();
    assert.equal(cut.of({ id: 'c-one' }), 'cut');
    held.resolve();
    assert.equal(/All out/.test((await take).note), !refused, 'a refusal is said as itself');
    assert.deepEqual([await cut.failed, r.plays, r.up()], [[], {}, {}]);
  }
});

test('a Take not confirmed is cut for 30 seconds, or until this page\'s next accepted Take or Out there; a refused one never', async () => {
  const lost = { state: 'server', detail: 'no answer', uncertain: true };
  const cuts = async (then, answer = lost) => {
    const r = rig();
    r.answers.ONE = answer;
    await r.press('one');
    r.takes.drawn();
    await then(r);
    const before = r.sent.length;
    r.allOut();
    return r.sent.slice(before);
  };
  assert.deepEqual(await cuts(() => {}), ['clear 10']);
  assert.deepEqual(await cuts((r) => r.clock.run(UNCERTAIN_TAKE_MS)), []);
  assert.deepEqual(await cuts(async (r) => { await r.press('two'); r.takes.drawn(); }), []);
  assert.deepEqual(await cuts(async (r) => { r.answers.TWO = { state: 'server', detail: 'refused' }; await r.press('two'); }), ['clear 10']);
  assert.deepEqual(await cuts(async (r) => { await r.press('three'); r.takes.drawn(); }), ['clear 10'], 'another layer says nothing of it');
  assert.deepEqual(await cuts(() => {}, { state: 'server', detail: 'no such file' }), []);
});

test('a cut that fails or is not confirmed is said, and what the page knows stands; a second All out tries again', async () => {
  const r = rig();
  const held = r.hold('ONE');
  const take = r.press('one');
  await settle();
  r.answers.clear = { state: 'server', detail: 'The server said no.' };
  const cut = r.allOut();
  held.resolve();
  await take;
  assert.match((await cut.failed)[0], /^All out: the cut on 2-10 failed: .*The server said no\./);
  assert.deepEqual([r.plays, r.up()], [{ 10: 'ONE' }, { one: 10 }], 'on air, and said so');
  r.answers.clear = { state: 'server', detail: 'No answer in time.', uncertain: true };
  assert.match((await r.allOut().failed)[0], /^All out: the cut on 2-10 was sent but not confirmed/);
  delete r.answers.clear;
  assert.deepEqual(await r.allOut().failed, []);
  assert.deepEqual([r.plays, r.up()], [{}, {}]);
});

test('the Takes a folder\'s Out must reach: still out or not confirmed, on CasparCG, until the cue is taken again or All out (fix-4919.md M1)', () => {
  let drawn = false;
  const takes = serverTakesOut(() => drawn, () => () => {});
  const c = { id: 'c', sourceId: 'i' };
  const item = { id: 'i', name: 'I' };
  const at = { adapter: 'casparcg', channel: 2, layer: 10 };
  const one = takes.begin(c, item);
  const [open] = takes.open('c');
  assert.deepEqual([open.slot(), open.unconfirmed, takes.open('other')], [undefined, false, []]);
  takes.mayLeave(one, at, {});
  assert.equal(open.slot(), at);
  takes.end(one, { ok: false, uncertain: true });
  assert.equal(takes.open('c')[0].unconfirmed, true);
  assert.equal(open.over(), false);
  const two = takes.begin(c, item);
  assert.equal(open.over(), true);
  const [, newer] = takes.open('c');
  assert.equal(newer.over(), false);
  takes.mayLeave(two, at, {});
  takes.end(two, { ok: true });
  assert.equal(takes.open('c').length, 1, 'an accepted Take has its mark');
  takes.replaced(at);
  assert.deepEqual([takes.open('c'), newer.over()], [[], false], 'an accepted Take still gets its Out');
  const three = takes.begin(c, item);
  const [refused] = takes.open('c');
  takes.mayLeave(three, at, {});
  takes.end(three, { ok: false });
  assert.equal(refused.over(), true);
  const four = takes.begin(c, item);
  takes.mayLeave(four, at, {});
  takes.end(four, { ok: false, uncertain: true });
  const [unsure] = takes.open('c');
  takes.replaced(at, 'template cue');
  assert.equal(unsure.over(), false);
  takes.replaced(at);
  assert.equal(unsure.over(), true);
  const obs = takes.begin(c, item);
  takes.mayLeave(obs, { adapter: 'obs', scene: 's', source: 'x' }, {});
  assert.deepEqual(takes.open('c'), []);
  const last = takes.begin(c, item);
  const [cut] = takes.open('c');
  takes.stop();
  assert.deepEqual([cut.over(), takes.open('c'), last.stopped], [true, [], true]);
});

// ── OUT OF ONE CUE (docs/work-specs/dashboard-pages/clip-rules.md C3) ────────────────────────────

const { outServerCue } = await import('../src/control/serverCueOut.ts');
const { slotAddress } = await import('../src/control/playoutSlots.ts');

/** The page's Out of one cue on this rig (ProductionPage `pressBoard`). */
function outRig() {
  const r = rig();
  const cueOf = (id) => r.items.findIndex((i) => i.id === id);
  r.out = (id) => outServerCue(`c-${id}`, {
    takes: r.takes,
    heldAt: () => { const live = r.store.ownership.get().onAir[id]; return live ? `2-${live.slot.layer}` : null; },
    out: async (slot) => {
      const item = r.items[cueOf(id)];
      r.outs = [...(r.outs ?? []), slot ? `at ${slot.layer}` : 'by name'];
      const outcome = await r.outPress(item, slot);
      for (const done of outcome.accepted) r.takes.replaced(done.slot);
      return outcome;
    },
  });
  return r;
}

test('Out of a wrong clip that is still opening stops that one clip: the Out goes behind its Take, and the layer is not cleared', async () => {
  const r = outRig();
  await r.press('three');
  const held = r.hold('ONE');
  const take = r.press('one');
  await settle();
  assert.equal(r.takes.marks.get().get('c-one'), 'sending');
  const out = r.out('one');
  await settle();
  assert.deepEqual(r.sent, ['take 11 THREE', 'take 10 ONE', 'out 10 ONE'], 'at once, not after the answer');
  held.resolve();
  await take;
  assert.deepEqual(await out, { ok: true, note: '' });
  assert.deepEqual([r.plays, r.up()], [{ 11: 'THREE' }, { three: 11 }]);
  r.takes.drawn();
  assert.equal(r.takes.marks.get().size, 0);
});

test('Out of a Take that has not left the page: it never leaves, no Out is sent, and a new Take goes', async () => {
  const r = outRig();
  await r.press('two');
  const health = Promise.withResolvers();
  const take = r.press('one', 'take', health.promise);
  const out = await r.out('one');
  assert.deepEqual(out, { ok: true, note: '' });
  assert.equal(r.outs, undefined, 'what is on the layer is another cue\'s');
  const again = r.press('one');
  health.resolve();
  assert.deepEqual([(await take).note, (await again).ok], ['ONE was not sent: Out was pressed after it.', true]);
  assert.deepEqual(r.sent, ['take 10 TWO', 'take 10 ONE']);
  assert.deepEqual(r.plays, { 10: 'ONE' });
});

test('Out of a clip that plays while its Re-take is out: one Out when it is accepted, and a second when that named the playback before', async () => {
  const r = outRig();
  await r.press('one');
  const held = r.hold('ONE');
  const retake = r.press('one');
  await settle();
  const out = r.out('one');
  await settle();
  held.resolve();
  await retake;
  assert.deepEqual([await out, r.outs, r.plays], [{ ok: true, note: '' }, ['by name'], {}]);
  // The Bridge refuses the Out that names the older playback: the Re-take's own Out still goes.
  const b = outRig();
  await b.press('one');
  const wait = b.hold('ONE');
  const second = b.press('one');
  await settle();
  const real = b.outPress;
  b.outPress = (item, slot) => (slot ? real(item, slot) : Promise.resolve({ ok: false, gone: true, note: 'Another clip is on 2-10 now.', accepted: [] }));
  const off = b.out('one');
  await settle();
  wait.resolve();
  await second;
  assert.deepEqual([await off, b.outs, b.plays], [{ ok: true, note: '' }, ['by name', 'at 10'], {}]);
});

test('a Take with no answer: its cue is marked until the server took an Out behind it', async () => {
  const r = outRig();
  r.answers.ONE = { state: 'server', detail: 'no answer', uncertain: true };
  await r.press('one');
  r.takes.drawn();
  assert.equal(r.takes.marks.get().get('c-one'), 'unanswered');
  assert.deepEqual([(await r.out('one')).ok, r.outs], [false, ['at 10']]);
  assert.equal(r.takes.marks.get().get('c-one'), 'unanswered', 'nobody knows that the Out got there');
  delete r.answers.ONE;
  assert.deepEqual([(await r.out('one')).ok, r.outs, r.takes.marks.get().size], [true, ['at 10', 'at 10'], 0]);
  // Known not to have gone: the mark stays.
  const b = outRig();
  b.answers.ONE = { state: 'server', detail: 'no answer', uncertain: true };
  await b.press('one');
  b.outPress = async () => ({ ok: false, note: 'No Bridge.', accepted: [] });
  assert.deepEqual(await b.out('one'), { ok: false, note: 'No Bridge.' });
  assert.equal(b.takes.marks.get().get('c-one'), 'unanswered');
});

test('OBS, whose Out names nothing: behind a refused Take none is sent, behind an accepted or a lost one it is', async () => {
  for (const [outcome, want, mark] of [[{ ok: false }, [], undefined], [{ ok: true }, ['out'], undefined], [{ ok: false, uncertain: true }, ['out'], 'unanswered']]) {
    const takes = serverTakesOut(() => true, timers().after);
    const take = takes.begin({ id: 'c' }, { id: 'i', name: 'I' });
    takes.mayLeave(take, { adapter: 'obs', scene: 's', source: 'x' }, {});
    const outs = [];
    const refused = { ok: false, note: 'no', accepted: [] };
    const out = outServerCue('c', { takes, heldAt: () => null, out: async () => { outs.push('out'); return refused; } });
    await settle();
    assert.deepEqual(outs, [], 'it waits for the answer');
    takes.end(take, outcome);
    await out;
    assert.deepEqual([outs, takes.marks.get().get('c')], [want, mark], JSON.stringify(outcome));
  }
});

test('OBS: an Out never takes off a newer Take of its source, by any cue; behind a refused one it still goes', async () => {
  const slot = { adapter: 'obs', scene: 's', source: 'x' };
  const setup = () => {
    const takes = serverTakesOut(() => true, timers().after);
    const sent = [];
    return {
      takes, sent,
      take: (id) => { const t = takes.begin({ id }, { id: 'i', name: 'I' }); takes.mayLeave(t, slot, {}); sent.push(`take ${id}`); return t; },
      out: (id, held = null) => outServerCue(id, { takes, heldAt: () => held, out: async () => { sent.push(`out ${id}`); return { ok: true, note: '', accepted: [] }; } }),
    };
  };
  // Out A while A is out, then B, or A again: whatever was pressed last stays.
  for (const next of ['b', 'a']) {
    const r = setup();
    const a = r.take('a');
    const off = r.out('a');
    const b = r.take(next);
    r.takes.end(a, { ok: true });
    await settle();
    assert.deepEqual(r.sent, ['take a', `take ${next}`], 'it waits for the newer one');
    r.takes.end(b, { ok: true });
    assert.deepEqual([await off, r.sent.length], [{ ok: true, note: '' }, 2]);
  }
  // B refused: A is what is there, and goes.
  const r = setup();
  const a = r.take('a');
  const off = r.out('a');
  const b = r.take('b');
  r.takes.end(a, { ok: true });
  r.takes.end(b, { ok: false });
  await off;
  assert.deepEqual(r.sent, ['take a', 'take b', 'out a']);
  // A is on air and B on its way: the same.
  for (const [ok, want] of [[true, []], [false, ['out a']]]) {
    const up = setup();
    up.takes.end(up.take('a'), { ok: true });
    const next = up.take('b');
    const outA = up.out('a', slotAddress(slot));
    await settle();
    up.takes.end(next, { ok });
    await outA;
    assert.deepEqual(up.sent.slice(2), want);
  }
  // All out cut A, and B came after it: A's button may still say "Sending", and its Out leaves B alone.
  const cut = setup();
  const slow = cut.take('a');
  cut.takes.stop();
  const later = cut.take('b');
  assert.equal(cut.takes.marks.get().get('a'), 'sending');
  assert.deepEqual([await cut.out('a'), cut.sent], [{ ok: true, note: '' }, ['take a', 'take b']]);
  cut.takes.end(slow, { ok: true });
  cut.takes.end(later, { ok: true });
  // With nothing on its way it goes at once, a Re-take of its own included.
  const on = setup();
  on.takes.end(on.take('a'), { ok: true });
  on.take('a');
  void on.out('a', slotAddress(slot));
  await settle();
  assert.deepEqual(on.sent, ['take a', 'take a', 'out a']);
});

test('a file with no name on its folder\'s place gets its Out there, and one that is marked never does', async () => {
  const there = { adapter: 'casparcg', channel: 3, layer: 10 };
  for (const [held, want] of [[null, there], ['2-10', undefined]]) {
    const outs = [];
    await outServerCue('c', { takes: serverTakesOut(() => true, timers().after), heldAt: () => held, loose: () => there, out: async (at) => { outs.push(at); return { ok: true, note: '', accepted: [] }; } });
    assert.deepEqual(outs, [want]);
  }
});

test('All out: a clip that is still opening reads "Sending" until its answer, since its cut goes behind it', async () => {
  const r = rig();
  const held = r.hold('ONE');
  const take = r.press('one');
  await settle();
  const cut = r.allOut();
  assert.equal(r.takes.marks.get().get('c-one'), 'sending');
  held.resolve();
  await Promise.all([take, cut]);
  r.takes.drawn();
  assert.equal(r.takes.marks.get().size, 0);
});
