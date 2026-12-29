// guards: src/control/answerOrder.ts, src/control/serverState.ts, src/control/serverVerbs.ts, src/control/serverTakesOut.ts
//
// ANSWERS THAT REACH THE PAGE IN ANOTHER ORDER THAN THE SERVER RAN THEM (issue #4996): a late one must
// not undo what a newer Take, Out or Clear put on the page. The browser half is e2e/delete-on-air.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { isLate, sentNow } = await import('../src/control/answerOrder.ts');
const { NO_OWNERSHIP, applyAccepted, applyClearedSlot, applyEnding, applyReading } = await import('../src/control/serverState.ts');
const { createServerPlayoutStore } = await import('../src/control/serverPlayoutStore.ts');
const { runAndRecord } = await import('../src/control/serverVerbs.ts');
const { cutTakes } = await import('../src/control/serverTakesOut.ts');
const { throughPlaces } = await import('../src/control/serverPlayout.ts');

const START = { ownership: NO_OWNERSHIP, timing: {} };
const at = (layer, channel = 2) => ({ adapter: 'casparcg', channel, layer });
const obs = { adapter: 'obs', scene: 'Main', source: 'Strap' };
const answer = (verb, itemId, order, generation, extra = {}) => ({
  verb, itemId, cueId: `c-${itemId}`, slot: at(10), now: 1000 + order, readable: true, length: 60, session: 's1',
  sent: { order, to: 'A' }, ...(generation === undefined ? {} : { generation }), ...(verb === 'take' ? { instance: `s1.${order}` } : {}), ...extra,
});
const fold = (...answers) => answers.reduce(applyAccepted, START);
const up = (parts) => Object.fromEntries(Object.entries(parts.ownership.onAir).map(([id, live]) => [id, live.instance]));

test('each action that leaves the page counts one up', () => {
  const [a, b] = [sentNow('A'), sentNow('B')];
  assert.equal(b.order, a.order + 1);
});

test('the generation decides on one server in one Bridge session, the order of sending everywhere else', () => {
  const a = (order, generation, session = 's1', to = 'A') => ({ sent: { order, to }, generation, session });
  assert.equal(isLate(a(1, 2), a(2, 3)), true);
  assert.equal(isLate(a(2, 3), a(1, 2)), false);
  // Queued behind each other, both read the same number.
  assert.equal(isLate(a(1, 3), a(2, 3)), true);
  assert.equal(isLate(a(2, 3), a(1, 3)), false);
  // Sent first and received last: the Bridge ran it last.
  assert.equal(isLate(a(1, 3), a(2, 2)), false);
  assert.equal(isLate(a(2, 2), a(1, 3)), true);
  // Another server or a restarted Bridge counts anew.
  assert.equal(isLate(a(2, 1, 's1', 'B'), a(1, 50)), false);
  assert.equal(isLate(a(1, 50), a(2, 1, 's1', 'B')), true);
  assert.equal(isLate(a(2, 1, 's2'), a(1, 50)), false);
  assert.equal(isLate(a(1, 50), a(2, undefined)), true);
  assert.equal(isLate({ generation: 1, session: 's1' }, a(2, 3)), false);
});

for (const [what, out, take] of [['its own generation', 2, 3], ['the same generation as the Take queued behind it', 3, 3], ['no generation', undefined, undefined]]) {
  test(`an Out with ${what} does not clear the newer Take`, () => {
    const taken = fold(answer('take', 'a', 1, 1), answer('take', 'a', 3, take, { sequence: { next: [{ item: { kind: 'media', name: 'B' }, cueId: 'c-b' }] } }));
    assert.equal(applyAccepted(taken, answer('out', 'a', 2, out)), taken, 'mark, clock, sequence and generation all stand');
    assert.deepEqual(up(fold(answer('take', 'a', 1, 1), answer('out', 'a', 2, out), answer('take', 'a', 3, take))), { a: 's1.3' }, 'and in order');
  });
}

test('a late Take does not come back after a newer Out or Take', () => {
  assert.deepEqual(up(fold(answer('out', 'a', 2, 2), answer('take', 'a', 1, 1))), {});
  assert.deepEqual(up(fold(answer('take', 'b', 2, 2), answer('take', 'a', 1, 1))), { b: 's1.2' });
});

test('an Out the Bridge received after the Take it was sent before still clears it, in both orders', () => {
  const take = answer('take', 'a', 2, 2);
  const out = answer('out', 'a', 1, 3);
  assert.deepEqual(up(fold(take, out)), {});
  assert.deepEqual(up(fold(out, take)), {});
});

test('a late Out of one clip leaves the clock and sequence of the clip taken over it', () => {
  const parts = fold(answer('take', 'a', 1, 1), answer('take', 'b', 3, 3));
  assert.equal(applyAccepted(parts, answer('out', 'a', 2, 2)), parts);
});

test('a late Out still takes its own mark off a slot emptied since', () => {
  const parts = fold(answer('take', 'a', 1, 1), answer('out', 'b', 3, 3));
  assert.deepEqual(up(parts), { a: 's1.1' });
  const done = applyAccepted(parts, answer('out', 'a', 2, 2));
  assert.deepEqual(up(done), {});
  assert.equal(done.ownership.generations['2-10'].generation, 3);
  assert.equal(done.ownership.newest['2-10'].sent.order, 3);
});

test("an old server's higher count neither clears the Take on the new one nor stops its readings", () => {
  const B = { sent: { order: 3, to: 'B' } };
  const parts = applyAccepted(fold(answer('take', 'a', 1, 49), answer('take', 'a', 3, 1, B)), answer('out', 'a', 2, 50));
  assert.deepEqual(up(parts), { a: 's1.3' });
  assert.equal(parts.ownership.generations['2-10'].generation, 1);
  const cue = { id: 'c-a', sourceId: 'a', source: 'playout', label: 'A', values: {} };
  const read = applyReading(parts, { ok: true, channel: 2, session: 's1', observedAt: 0, slots: [{ layer: 10, generation: 1, producer: 'empty', paused: false, loop: false }] }, {
    channel: 2, now: 5000, cues: [cue], items: [{ id: 'a', adapter: 'casparcg', kind: 'media', name: 'A', layer: 10, channel: 2 }], slotOf: () => at(10),
  });
  assert.deepEqual(up(read), {}, 'the reading of the new server counts');
  assert.equal(read.ownership.newest['2-10'].sent.order, 3, 'the record outlives a reading');
});

test('a late Clear and a late cut leave a newer Take, and a late one after an Out takes the rest off', () => {
  const taken = fold(answer('take', 'a', 1, 1), answer('take', 'a', 3, 3));
  const clear = { slot: at(10), generation: 2, session: 's1', sent: { order: 2, to: 'A' } };
  assert.equal(applyClearedSlot(taken, clear), taken);
  const off = applyClearedSlot(fold(answer('take', 'a', 1, 1), answer('out', 'b', 3, 3)), clear);
  assert.deepEqual([up(off), off.ownership.generations['2-10'].generation, off.ownership.newest['2-10'].sent.order], [{}, 3, 3]);
  // In order it clears, and a Take from before it then stays off.
  const cleared = applyClearedSlot(fold(answer('take', 'a', 1, 1)), clear);
  assert.deepEqual(up(applyAccepted(cleared, answer('take', 'a', 1, 1))), {});
});

test('a pause or a new ending from before a newer Take changes nothing on it', () => {
  const taken = fold(answer('take', 'a', 1, 1), answer('take', 'a', 3, 3, { end: 'hold' }));
  assert.equal(applyAccepted(taken, answer('pause', 'a', 2, 2)), taken);
  assert.equal(applyEnding(taken, { itemId: 'a', slot: at(10), end: 'loop', kept: true, now: 5, generation: 3, session: 's1', sent: { order: 2, to: 'A' } }), taken);
  assert.equal(applyEnding(taken, { itemId: 'a', slot: at(10), end: 'loop', kept: true, now: 5, generation: 4, session: 's1', sent: { order: 4, to: 'A' } }).ownership.onAir.a.end, 'loop');
});

test('an answer that does not say its order counts as before and leaves no record', () => {
  const plain = { ...answer('out', 'a', 2, 2), sent: undefined };
  const parts = fold(answer('take', 'a', 1, 1), plain);
  assert.deepEqual([up(parts), parts.ownership.newest], [{}, undefined]);
});

test('an uncertain OBS Take replaces the whole record, and the Out sent before it does not clear it', () => {
  const o = (verb, order, extra) => answer(verb, 's', order, undefined, { slot: obs, session: undefined, instance: undefined, ...extra });
  const parts = fold(o('take', 1, { generation: 5, session: 's1' }), o('take', 3));
  assert.equal(Object.values(parts.ownership.newest)[0].generation, undefined);
  assert.deepEqual(Object.keys(applyAccepted(parts, o('out', 2, { generation: 6, session: 's1' })).ownership.onAir), ['s']);
});

/** The page's verbs over a Bridge that runs a slot in order and answers when the test says so. */
function page(kind) {
  const template = kind === 'template';
  const item = kind === 'obs' ? { id: 'x', adapter: 'obs', kind: 'url', name: 'X', scene: 'Main', source: 'Strap' }
    : { id: 'x', adapter: 'casparcg', kind: template ? 'template' : 'media', name: 'X', layer: 10, channel: 2, ...(template ? {} : { mediaKind: 'movie', frames: 250, fps: 25 }) };
  const slot = kind === 'obs' ? obs : at(10);
  const cue = { id: 'c-x', sourceId: 'x', source: 'playout', label: 'X', values: {} };
  const store = createServerPlayoutStore();
  const waiting = [];
  let order = 0;
  let generation = 0;
  let on = false;
  const send = (action) => {
    const sent = { order: (order += 1), to: 'A' };
    generation += 1;
    on = action.verb === 'take';
    const mine = generation;
    const { promise, resolve } = Promise.withResolvers();
    waiting.push((tie, refused) => resolve(refused ? { state: 'server', detail: 'refused', sent } : { state: 'ok', detail: '', session: 's1', sent, generation: tie ? generation : mine, ...(action.verb === 'take' ? { instance: `s1.${mine}` } : {}) }));
    return promise;
  };
  const io = { act: (_settings, action) => send(action), loadSettings: () => ({ channel: 1, layer: 20, clipChannel: 2 }), now: () => 1000, wake: () => {}, flush: async () => {}, cueView: () => ({ values: {} }) };
  const rundown = { cues: [cue], items: [item], folders: [], members: new Map(), places: throughPlaces([cue], [item], []), itemOf: () => item, slots: { itemSlot: () => slot, folderSlot: () => slot } };
  const press = (verb) => runAndRecord(store, io, { cue, item, verb, label: verb, blocked: null, readable: false, rundown });
  return { store, press, waiting, send, slot, isOn: () => on, marked: () => !!store.ownership.get().onAir.x };
}

for (const kind of ['media', 'template', 'obs']) for (const tie of [false, true]) {
  test(`re-taken while its Out is on the way (${kind}, ${tie ? 'equal' : 'own'} generations): the page says what the server shows, in any order of answers`, async () => {
    for (const turned of [false, true]) {
      const p = page(kind);
      const first = p.press('take');
      await new Promise(setImmediate);
      p.waiting.shift()(tie);
      await first;
      assert.equal(p.marked(), true);
      const presses = [p.press('out'), p.press('take')];
      await new Promise(setImmediate);
      assert.equal(p.waiting.length, 2);
      const order = turned ? [1, 0] : [0, 1];
      for (const i of order) { p.waiting[i](tie); await presses[i]; }
      assert.equal(p.marked(), p.isOn());
      assert.equal(!!(await presses[0]).accepted[0].late, turned);
    }
  });
}

test("All out's cut does not clear the clip taken after it, whose answer came first with the same generation", async () => {
  const p = page('media');
  const cue = { id: 'c-x' };
  const cleared = [];
  const cut = cutTakes(p.store, [{ cue, slot: p.slot, settings: {}, settled: Promise.resolve() }], { cut: (slot) => p.send({ verb: 'clear', slot }), cleared: (slot) => cleared.push(slot), wake: () => {} });
  const again = p.press('take');
  await new Promise(setImmediate);
  p.waiting[1](true);
  await again;
  p.waiting[0](true);
  assert.deepEqual(await cut.failed, []);
  assert.equal(p.marked(), true);
  assert.deepEqual(cleared, []);
});

test('an OBS refusal that comes after a newer Take keeps what the page knows of that Take', async () => {
  const p = page('obs');
  const presses = [p.press('take'), p.press('take')];
  await new Promise(setImmediate);
  p.waiting[1](false);
  await presses[1];
  const before = p.store.ownership.get();
  p.waiting[0](false, true);
  assert.equal((await presses[0]).ok, false);
  assert.equal(p.store.ownership.get(), before);
});
