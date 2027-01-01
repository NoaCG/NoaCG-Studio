// guards: src/control/folderEnds.ts, src/control/serverPlayout.ts, src/control/folderAir.ts, src/control/folderStep.ts, src/control/cuePlayback.ts, src/control/serverState.ts, src/control/folderPlayout.ts, src/control/playoutSession.ts
//
// A FOLDER'S TAKE, run in Node with the Bridge faked (docs/CLIP_PLAYBACK_PLAN.md §6.4 to §6.6, phase
// 4): what a Play-through folder sends and when it cannot go, Loop the folder on the page's side, Play
// next's folder limit, All together's refusals, run and note, which file the clock follows, the one
// function a folder's button lights from, and the file that must not air on two slots. The browser
// half - that the page wires them - is e2e/playout-folders.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';

const serverPlayout = await import('../src/control/serverPlayout.ts');
const { clockRank, folderRun, folderRunBlocker, folderTakeBlocker, playNextTarget, runServerVerb, runTogether, sequenceAction, takeBlocker, throughFolderOf, throughPlaces, togetherNote, togetherPlan } = serverPlayout;
const { asFolderMember, takePlayback } = await import('../src/control/cuePlayback.ts');
const { NO_OWNERSHIP, airClash, applyAccepted, applyReading, clipClock, clockedClip, unmarkedFiles } = await import('../src/control/serverState.ts');
const { folderAir, folderAirWords, partOnAir } = await import('../src/control/folderAir.ts');
const { folderStep, stepFace, stepMembers } = await import('../src/control/folderStep.ts');

const slot = (channel, layer) => ({ adapter: 'casparcg', channel, layer });
/** A movie of `seconds` on 2-10, unless told otherwise. */
const vt = (id, seconds, extra = {}) => ({ id, adapter: 'casparcg', kind: 'media', name: id.toUpperCase(), layer: 10, channel: 2, mediaKind: 'movie', frames: seconds * 25, fps: 25, ...extra });
const cue = (id, sourceId, folderId, playback) => ({ id, sourceId, source: 'playout', label: id.toUpperCase(), values: {}, ...(folderId ? { folderId } : {}), ...(playback ? { playback } : {}) });
const graphic = (id, folderId) => ({ id, sourceId: `g-${id}`, label: id.toUpperCase(), values: {}, ...(folderId ? { folderId } : {}) });
const address = (item) => `${item.channel ?? 1}-${item.layer}`;
const BRIDGE_06 = { state: 'ok', features: ['state', 'playback', 'sequence', 'sequence-loop'], capabilities: ['state', 'end', 'fade', 'trim', 'level', 'sequence'], version: '2.5.0 69e8ad5 Stable' };
const BRIDGE_05 = { ...BRIDGE_06, features: ['state', 'playback', 'sequence'] };
const through = (extra = {}) => ({ id: 'T', name: 'Opening', mode: 'through', ...extra });

function fakeAct(...states) {
  const sent = [];
  let generation = 0;
  const act = async (action) => {
    sent.push(action);
    const state = states.shift() ?? 'ok';
    if (state !== 'ok') return { state, detail: `refused (${state})` };
    generation += 1;
    return { state, detail: 'connected', generation, session: 's1', ...(action.verb === 'take' || action.verb === 'sequence' ? { instance: `s1.${generation}` } : {}) };
  };
  return { act, sent };
}

// ── Play through ───────────────────────────────────────────────────────────────────────────────

test('a clip before the last plays into the next: its own ending gives way, its fade in, trim and level stay', () => {
  const item = vt('a', 10);
  const middle = asFolderMember({ playback: { end: 'clear', fadeOut: 'short', fadeIn: 'long', levelDb: -6, trimIn: 1 } }, item, false);
  assert.deepEqual(takePlayback(middle, item), { loop: false, playback: { fadeIn: 1, gain: 10 ** (-6 / 20), trim: { in: 1 } } });
  // Play next and the legacy loop give way too.
  assert.deepEqual(takePlayback(asFolderMember({ playback: { end: 'next' } }, item, false), item), { loop: false });
  assert.deepEqual(takePlayback(asFolderMember({}, { ...item, loop: true }, false), { ...item, loop: true }), { loop: false });
  // The last keeps its own, except Play next, which never leaves its folder.
  assert.deepEqual(takePlayback(asFolderMember({ playback: { end: 'clear', fadeOut: 'short' } }, item, true), item), { loop: false, playback: { end: 'clear', fadeOut: 0.5 } });
  assert.deepEqual(takePlayback(asFolderMember({ playback: { end: 'next' } }, item, true), item), { loop: false });
});

test('a Play-through folder plays its clips in order, from a taken member to the end, and round again when it loops', () => {
  const items = [vt('a', 10), vt('b', 10), vt('c', 10)];
  const cues = [cue('a', 'a', 'T'), cue('b', 'b', 'T', { end: 'clear' }), cue('x', 'a'), cue('c', 'c', 'T')];
  const ids = (r) => r.run.members.map((m) => m.cue.id);
  assert.deepEqual(ids(folderRun(through(), cues, items)), ['a', 'b', 'c']);
  assert.deepEqual(ids(folderRun(through(), cues, items, 'b')), ['b', 'c']);
  const looped = folderRun(through({ end: 'loop' }), cues, items, 'b');
  assert.deepEqual([ids(looped), looped.run.loop], [['b', 'c', 'a'], true]);
  // One clip is a plain Take; with Loop the folder, a looping one.
  const one = folderRun(through({ end: 'loop' }), [cue('a', 'a', 'T')], items);
  assert.deepEqual([one.run.members.length, one.run.loop, takePlayback(one.run.members[0].cue, items[0]).loop], [1, false, true]);
  // What cannot play through is named, whole.
  const withGraphic = [cue('a', 'a', 'T'), graphic('strap', 'T')];
  assert.deepEqual(folderRun(through(), withGraphic, items), { ok: false, reason: 'STRAP is a graphic, and a folder that plays through plays clips and audio files only.' });
  const many = Array.from({ length: 101 }, (_, i) => cue(`c${i}`, 'a', 'T'));
  assert.equal(folderRun(through(), many, items).reason, 'Opening holds 101 clips; a folder that plays through plays at most 100.');
});

test('a folder that cannot be taken with this Bridge or server says why, judged on the clips as it plays them', () => {
  const items = [vt('a', 10), vt('b', 10)];
  const cues = [cue('a', 'a', 'T', { end: 'clear' }), cue('b', 'b', 'T')];
  const run = (folder = through(), c = cues, it = items) => folderRun(folder, c, it);
  assert.equal(folderRunBlocker(run(through({ end: 'loop' })), BRIDGE_06), null);
  assert.equal(
    folderRunBlocker(run(through({ end: 'loop' })), BRIDGE_05),
    'This folder starts over after its last clip. Update NoaCG Bridge to take it, or set At the end to As the last clip says.',
  );
  // Without the sequence at all, the one fix is to stop playing through.
  assert.equal(
    folderRunBlocker(run(through({ end: 'loop' })), { ...BRIDGE_05, features: ['state', 'playback'] }),
    'This folder plays its clips one after another. Update NoaCG Bridge to take it, or set How it plays to One by one.',
  );
  assert.equal(
    folderRunBlocker(run(), { ...BRIDGE_06, capabilities: [] }),
    'This folder plays its clips one after another, which CasparCG 2.5.0 cannot do. To take it, set How it plays to One by one.',
  );
  assert.equal(folderRunBlocker(run(), null), 'Asking NoaCG Bridge what it can play…');
  // The first clip's Clear gives way, so a server that cannot clear is no reason; a fade still is.
  assert.equal(folderRunBlocker(run(), { ...BRIDGE_06, capabilities: ['state', 'sequence'] }), null);
  const faded = [cue('a', 'a', 'T', { fadeIn: 'short' }), cue('b', 'b', 'T')];
  assert.match(folderRunBlocker(run(through(), faded), { ...BRIDGE_06, capabilities: ['state', 'sequence'] }), /^A, which this folder plays: This cue fades/);
  // A clip too short to queue in time, a length or a kind not known - each named.
  const short = [cue('a', 'a', 'T'), cue('b', 'b', 'T')];
  const shortItems = [vt('a', 1.5), vt('b', 1.5)];
  assert.equal(folderRunBlocker(run(through(), short, shortItems), BRIDGE_06), 'B plays 1.5 s; in a folder that plays through, every clip after the first plays at least 2 s.');
  assert.equal(folderRunBlocker(run(through(), short, [vt('a', 1.5), vt('b', 10)]), BRIDGE_06), null, 'a short first clip is fine when nothing comes round to it');
  assert.equal(folderRunBlocker(run(through({ end: 'loop' }), short, [vt('a', 1.5), vt('b', 10)]), BRIDGE_06), 'A plays 1.5 s; in a folder that loops, every clip plays at least 2 s.');
  assert.equal(folderRunBlocker(run(through(), short, [vt('a', 10), { ...vt('b', 10), mediaKind: undefined }]), BRIDGE_06), "B is not in the server's list yet, so its kind is not known.");
  assert.equal(folderRunBlocker(run(through(), short, [vt('a', 10), { ...vt('b', 10), frames: undefined }]), BRIDGE_06), 'B has no known length.');
  // A lone clip that loops goes as the legacy loop, which every Bridge understands.
  assert.equal(folderRunBlocker(run(through({ end: 'loop' }), [cue('a', 'a', 'T')]), { ...BRIDGE_05, features: [] }), null);
});

test('takeBlocker knows folders: a member takes by its folder\'s rules, a folder by how it plays', () => {
  const items = [vt('a', 10), vt('b', 10), { ...vt('still', 0), mediaKind: 'still', frames: undefined }];
  const folders = [through({ end: 'loop' })];
  const cues = [cue('a', 'a', 'T'), cue('b', 'b', 'T'), cue('logo', 'still', 'T')];
  const expected = 'LOGO is a still, which never ends, and a folder that plays through plays clips and audio files only.';
  assert.equal(takeBlocker(cues[0], cues, items, address, BRIDGE_06, folders), expected);
  assert.equal(takeBlocker(folders[0], cues, items, address, BRIDGE_06, folders), expected);
  // The still itself is taken on its own Take, as outside any folder.
  assert.equal(throughFolderOf(cues[2], cues, items, folders), undefined);
  assert.match(takeBlocker(cues[2], cues, items, address, BRIDGE_06, folders), /Update NoaCG Bridge/);
  assert.equal(takeBlocker({ ...cues[2], imageFit: 'stretch' }, cues, items, address, BRIDGE_06, folders), null);
  // Without folders, nothing changed.
  assert.equal(takeBlocker(cues[0], cues, items, address, BRIDGE_05), null);

  // A mode this build does not know reads as One by one here too, as it is drawn: it steps, each
  // press one cue's own Take, and is never sent down another mode's path. What a step would take is
  // judged at the press, on that cue (folderStep).
  const other = [{ id: 'N', name: 'Next', mode: 'rotate' }];
  const two = [cue('a', 'a', 'N'), cue('b', 'b', 'N')];
  assert.equal(takeBlocker(other[0], two, [vt('a', 10), vt('b', 10, { layer: 11 })], address, BRIDGE_06, other), null);
  assert.equal(takeBlocker({ id: 'N', name: 'Next' }, two, [vt('a', 10), vt('b', 10, { layer: 11 })], address, BRIDGE_06, other), null);
});

test("each clip's place in its Play-through folder, in one pass, agrees with throughFolderOf", () => {
  const items = [vt('a', 10), vt('b', 10), vt('c', 10), { ...vt('still', 0), mediaKind: 'still', frames: undefined }];
  const cues = [cue('a', 'a', 'T'), cue('b', 'b', 'T'), cue('logo', 'still', 'T'), cue('c', 'c', 'L'), cue('x', 'a'), cue('gone', 'b', 'GONE')];
  const folders = [through(), { id: 'L', name: 'One', mode: 'through', end: 'loop' }, { id: 'T', name: 'Twice', mode: 'manual' }];
  const places = throughPlaces(cues, items, folders);
  assert.deepEqual([...places].map(([id, p]) => [id, p.folder.id, p.role]), [['a', 'T', 'middle'], ['b', 'T', 'middle'], ['c', 'L', 'loop-alone']]);
  for (const c of cues) assert.equal(places.get(c.id)?.folder, throughFolderOf(c, cues, items, folders), c.id);
  assert.equal(throughPlaces(cues, items, [through({ end: 'loop' })]).get('b').role, 'middle');
  assert.equal(throughPlaces([cue('a', 'a', 'T'), cue('b', 'b', 'T')], items, [through({ end: 'loop' })]).get('b').role, 'loop-last');
  assert.equal(throughPlaces([cue('a', 'a', 'T'), cue('b', 'b', 'T')], items, [through()]).get('b').role, 'last');
});

test('a folder that loops sends `loop`, and only then: a sequence that ends is the action it always was', async () => {
  const items = [vt('a', 10), vt('b', 10)];
  const members = folderRun(through(), [cue('a', 'a', 'T'), cue('b', 'b', 'T')], items).run.members;
  assert.equal('loop' in sequenceAction(members, slot(2, 10)), false);
  assert.equal(sequenceAction(members, slot(2, 10), true).loop, true);
  const { act, sent } = fakeAct();
  const outcome = await runServerVerb({ verb: 'take', cue: members[0].cue, item: items[0], label: 'Take', live: undefined, slotNow: slot(2, 10), values: () => ({}), act, sequence: members, loop: true });
  assert.equal(outcome.ok, true);
  assert.deepEqual([sent.length, sent[0].verb, sent[0].loop], [1, 'sequence', true]);
});

test('Play next never leaves the cue\'s own folder, either way', () => {
  const items = [vt('a', 10), vt('b', 10), vt('c', 10), vt('s', 3, { layer: 5 })];
  const folders = [{ id: 'F', name: 'F', mode: 'manual' }];
  const reason = (cues, id) => playNextTarget(cues, items, id, address, folders);
  // From no folder into one, and from a folder past its end.
  assert.deepEqual(reason([cue('a', 'a'), cue('b', 'b', 'F')], 'a'), { ok: false, reason: 'the next clip is in another folder' });
  assert.deepEqual(reason([cue('a', 'a', 'F'), cue('b', 'b')], 'a'), { ok: false, reason: 'the next clip is in another folder' });
  // Inside the folder, past a cue on another slot, and across a split folder's runs.
  assert.equal(reason([cue('a', 'a', 'F'), cue('s', 's', 'F'), cue('b', 'b', 'F')], 'a').next.cue.id, 'b');
  assert.equal(reason([cue('a', 'a', 'F'), cue('s', 's'), cue('b', 'b', 'F')], 'a').next.cue.id, 'b');
  // A folderId naming no folder reads as none.
  assert.equal(reason([cue('a', 'a'), cue('b', 'b', 'GONE')], 'a').next.cue.id, 'b');
});

test('the page holds a looping sequence as the Bridge says it, and ON AIR comes round with it', () => {
  const items = [vt('a', 10), vt('b', 10)];
  const cues = [cue('a', 'a', 'T'), cue('b', 'b', 'T')];
  const entry = (id) => ({ item: { kind: 'media', name: id.toUpperCase() }, cueId: id, media: { kind: 'movie', seconds: 10 } });
  const taken = applyAccepted({ ownership: NO_OWNERSHIP, timing: {} }, { verb: 'take', slot: slot(2, 10), generation: 1, session: 's1', instance: 's1.1', itemId: 'a', cueId: 'a', length: 10, now: 0, readable: true, sequence: { next: [entry('b')], loop: true } });
  const ctx = { channel: 2, now: 0, cues, items, slotOf: (i) => slot(i.channel, i.layer) };
  const reading = (s) => ({ ok: true, channel: 2, session: 's1', observedAt: 0, slots: [{ layer: 10, producer: 'video', paused: false, loop: false, generation: 1, instance: 's1.1', segment: { start: 0, length: 10 }, ...s }] });
  let parts = applyReading(taken, reading({ file: 'B', position: 2, cueId: 'b', sequence: { next: [entry('a')], loop: true } }), { ...ctx, now: 11_000 });
  assert.deepEqual(Object.keys(parts.ownership.onAir), ['b']);
  assert.deepEqual(parts.ownership.sequences, { '2-10': { next: [entry('a')], loop: true } });
  assert.equal(parts.timing['2-10'].loop, false, 'the folder\'s loop is not the server\'s own LOOP');
  // The wrap: the first entry again.
  parts = applyReading(parts, reading({ file: 'A', position: 1, cueId: 'a', sequence: { next: [entry('b')], loop: true } }), { ...ctx, now: 21_000 });
  assert.deepEqual(Object.keys(parts.ownership.onAir), ['a']);
  const clock = clipClock(parts.ownership, parts.timing, items, cues, 21_000);
  assert.deepEqual([clock.end, clock.finally, clock.toStudio, clock.phase, clock.next.label], ['next', 'loop', undefined, 'looping', 'B']);
  // A folder's slot that no item plays on is still read.
  const alone = applyReading({ ownership: NO_OWNERSHIP, timing: {} }, { ok: true, channel: 3, session: 's1', observedAt: 0, slots: [{ layer: 12, producer: 'video', file: 'X', paused: false, loop: false, generation: 0 }] }, { ...ctx, channel: 3, alsoSlots: [slot(3, 12)] });
  assert.equal(alone.ownership.unidentified.length, 1);
});

test('one file never goes on air on two slots through this page', () => {
  const cues = [cue('a', 'a', 'T'), cue('b', 'b', 'T'), cue('a2', 'a')];
  const inT = (id) => (id === 'a' || id === 'b' ? 'T' : undefined);
  const upOn = (itemId, cueId, s) => ({ ...NO_OWNERSHIP, onAir: { [itemId]: { cueId, slot: s } } });
  // A standalone cue of A is up on 2-5: the folder cannot play A on 2-10.
  assert.equal(airClash({ slot: '2-10', cueIds: ['a', 'b'], folderId: 'T' }, upOn('a', 'a2', slot(2, 5)), cues, inT), 'A2 is up on 2-5. Take it off there first.');
  // The folder plays A on 2-10: a standalone Take of A on 2-5 is refused.
  assert.equal(airClash({ slot: '2-5', cueIds: ['a2'] }, upOn('a', 'a', slot(2, 10)), cues, inT), 'A is up on 2-10. Take it off there first.');
  // A is still to play in the folder's loop on 2-10.
  const waiting = { ...upOn('b', 'b', slot(2, 10)), sequences: { '2-10': { next: [{ item: { kind: 'media', name: 'A' }, cueId: 'a', media: { kind: 'movie', seconds: 10 } }], loop: true } } };
  assert.equal(airClash({ slot: '2-5', cueIds: ['a2'] }, waiting, cues, inT), 'A is still to play on 2-10. Take that off first.');
  // The folder's own run moved to another slot, and a plain re-take of a moved file, are not clashes.
  assert.equal(airClash({ slot: '2-12', cueIds: ['a', 'b'], folderId: 'T' }, waiting, cues, inT), null);
  assert.equal(airClash({ slot: '2-5', cueIds: ['a2'] }, upOn('a', 'a2', slot(2, 10)), cues, inT), null);
});

// ── All together ───────────────────────────────────────────────────────────────────────────────

const rundown = (over = {}) => ({
  items: [vt('vt', 60), vt('bed', 20, { layer: 5, mediaKind: 'audio' })],
  addressOf: address,
  graphicOf: (c) => ({ 'g-strap': { name: 'Hairline', layer: 20 }, 'g-bug': { name: 'Bug', layer: 22 } })[c.sourceId] ?? null,
  ability: BRIDGE_06,
  blockerOf: () => null,
  ...over,
});

test('All together is refused before anything is sent, naming the cue', () => {
  const plan = (members, r = rundown()) => togetherPlan(members, r);
  assert.equal(plan([cue('vt', 'vt'), cue('vt2', 'vt')]).reason, 'VT and VT2 both play on 2-10, which holds one thing at a time. Move one of them to another layer to take this folder.');
  assert.equal(plan([graphic('strap'), { ...graphic('strap2'), sourceId: 'g-strap' }]).reason, 'STRAP and STRAP2 are both cues of Hairline, which shows one cue at a time. Keep one of them in this folder.');
  assert.equal(plan([graphic('strap'), graphic('bug')], rundown({ graphicOf: () => ({ name: 'x', layer: 20 }) })).reason, 'STRAP and BUG are both cues of x, which shows one cue at a time. Keep one of them in this folder.');
  assert.equal(plan([graphic('strap'), graphic('bug')], rundown({ graphicOf: (c) => ({ name: c.sourceId, layer: 20 }) })).reason, 'STRAP and BUG both air on layer 20. Give one of their graphics another layer to take this folder.');
  assert.equal(plan([cue('gone', 'nope')]).reason, 'GONE plays a file this production no longer lists.');
  assert.equal(plan([graphic('lost')]).reason, 'LOST points at a graphic this production no longer has.');
  assert.equal(plan([cue('vt', 'vt')], rundown({ ability: null })).reason, 'Asking NoaCG Bridge what it can play…');
  assert.equal(plan([cue('vt', 'vt')], rundown({ ability: { state: 'config' } })).reason, 'VT plays on the playout server, and NoaCG Bridge is not connected.');
  assert.equal(plan([graphic('strap')], rundown({ ability: null })).ok, true, 'graphics alone never wait for a Bridge');
  assert.equal(plan([cue('vt', 'vt')], rundown({ blockerOf: () => 'This cue fades. Update NoaCG Bridge to take it, or set its fades to Cut.' })).reason, 'VT: This cue fades. Update NoaCG Bridge to take it, or set its fades to Cut.');
  assert.equal(plan([cue('vt', 'vt', undefined, { end: 'next' })]).reason, 'VT: This cue plays the next clip, and every cue of this folder starts at once. Set another ending to take it.');
  // The server cues first, then the graphics, each in rundown order.
  const ok = plan([graphic('strap'), cue('bed', 'bed'), cue('vt', 'vt')]);
  assert.deepEqual([ok.server.map((m) => m.cue.id), ok.graphics.map((g) => g.cue.id)], [['bed', 'vt'], ['strap']]);
  // One by one steps: each press is judged on the cue it takes, at the press.
  assert.equal(folderTakeBlocker({ id: 'M', name: 'M', mode: 'manual' }, [graphic('strap')], rundown()), null);
  // A folder made empty (#3382) has nothing to take, whatever its mode.
  for (const mode of ['manual', 'together', 'through']) assert.equal(folderTakeBlocker({ id: 'M', name: 'M', mode }, [], rundown()), 'This folder has no cues yet.');
});

test('the run sends each server cue alone, then the graphics; a refusal stops nothing and nothing is retried', async () => {
  const items = rundown().items;
  const members = [cue('vt', 'vt'), cue('bed', 'bed'), graphic('strap')];
  const plan = togetherPlan(members, rundown());
  const { act, sent } = fakeAct('ok', 'server', 'ok');
  const order = [];
  const results = await runTogether(plan, {
    server: async (m) => {
      order.push(m.cue.id);
      const o = await runServerVerb({ verb: 'take', cue: m.cue, item: m.item, label: `Take of ${m.cue.label}`, live: undefined, slotNow: slot(2, m.item.layer), values: () => ({}), act });
      return { ok: o.ok, note: o.note };
    },
    graphic: async (g) => (order.push(g.cue.id), { ok: true, note: `✓ Take of ${g.cue.label}` }),
    off: async () => assert.fail('nothing is taken back off'),
    stopped: () => false,
  });
  assert.deepEqual(order, ['vt', 'bed', 'strap']);
  // Exactly what a Take of each cue alone sends.
  assert.deepEqual(sent, [
    { verb: 'take', item: { kind: 'media', name: 'VT' }, slot: slot(2, 10), cueId: 'vt' },
    { verb: 'take', item: { kind: 'media', name: 'BED' }, slot: slot(2, 5), cueId: 'bed' },
  ]);
  assert.deepEqual(results.map((r) => [r.cueId, r.ok, r.sent]), [['vt', true, true], ['bed', false, true], ['strap', true, true]]);
  assert.equal(togetherNote('Opening', results), 'Take: Opening, 2 of 3 on air. Take of BED failed: refused (server).');
  assert.equal(togetherNote('Opening', results.map((r) => ({ ...r, ok: true, note: '✓ fine' }))), '✓ Take: Opening, 3 of 3 on air');
  // E3.2a: a member only its output confirms (an imported OGraf package) is sent, never on air.
  const foreign = results.map((r, i) => ({ ...r, ok: true, note: '✓ fine', ...(i === 0 ? { unconfirmed: true } : {}) }));
  assert.equal(togetherNote('Opening', foreign), 'Take: Opening, 2 of 3 on air, 1 sent to the outputs', 'no ✓ while a member awaits its output');
  // A sent member's own sentence is not repeated; a member that failed still says why.
  const mixed = foreign.map((r, i) => (i === 0 ? { ...r, note: 'Take: VT sent to the outputs' } : i === 1 ? { ...r, ok: false, note: 'BED refused' } : r));
  assert.equal(togetherNote('Opening', mixed), 'Take: Opening, 1 of 3 on air, 1 sent to the outputs. BED refused.');
  void items;
});

test('the graphics of an All-together run start together, and answer in rundown order', async () => {
  const plan = togetherPlan([cue('vt', 'vt'), graphic('strap'), graphic('bug'), graphic('logo')], rundown({ graphicOf: (c) => ({ name: c.id, layer: { strap: 20, bug: 21, logo: 22 }[c.id] }) }));
  assert.equal(plan.ok, true);
  let inFlight = 0;
  let most = 0;
  const release = [];
  const results = runTogether(plan, {
    server: async () => ({ ok: true, note: '✓' }),
    graphic: (g) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      // The last graphic answers first: the order of the results must not follow the answers.
      return new Promise((resolve) => release.push(() => (inFlight -= 1, resolve({ ok: g.cue.id !== 'bug', note: `✓ ${g.cue.id}` }))));
    },
    off: async () => assert.fail('nothing is taken back off'),
    stopped: () => false,
  });
  for (let i = 0; i < 20 && release.length < 3; i++) await new Promise((r) => setTimeout(r, 0));
  // Every graphic is on its way before any has answered. (One at a time, only the first would be.)
  assert.equal(most, 3);
  for (const r of [...release].reverse()) r();
  assert.deepEqual((await results).map((r) => [r.cueId, r.ok]), [['vt', true], ['strap', true], ['bug', false], ['logo', true]]);
});

test('Out or All out during the run: nothing more is sent, and what lands after is taken back off', async () => {
  const plan = togetherPlan([cue('vt', 'vt'), cue('bed', 'bed'), graphic('strap')], rundown());
  let stopped = false;
  const offs = [];
  const results = await runTogether(plan, {
    server: async (m) => {
      if (m.cue.id === 'bed') stopped = true; // Out pressed while BED's take was in flight
      return { ok: true, note: '✓' };
    },
    graphic: async () => assert.fail('the graphic is never sent'),
    off: async (m) => void offs.push(m.cue.id),
    stopped: () => stopped,
  });
  assert.deepEqual(offs, ['bed']);
  assert.deepEqual(results.map((r) => [r.cueId, r.sent]), [['vt', true], ['bed', true], ['strap', false]]);
  assert.equal(results[2].note, 'STRAP was not sent: the folder was taken off first.');
});

test('the clock follows the longest file that ends: a video before its own audio, a loop last', () => {
  const vtItem = vt('vt', 60);
  const bed = vt('bed', 300, { layer: 5, mediaKind: 'audio' });
  const sting = vt('sting', 60, { layer: 6, mediaKind: 'audio' });
  const rank = clockRank([
    { cue: cue('bed', 'bed', undefined, { end: 'loop' }), item: bed },
    { cue: cue('sting', 'sting'), item: sting },
    { cue: cue('vt', 'vt'), item: vtItem },
  ]);
  assert.deepEqual([...rank].sort((a, b) => b[1] - a[1]).map(([id]) => id), ['vt', 'sting', 'bed']);
  // Stamped with its rank, the most preferred file still up is the one the clock follows.
  let parts = { ownership: NO_OWNERSHIP, timing: {} };
  for (const [itemId, cueId, s] of [['vt', 'vt', slot(2, 10)], ['sting', 'sting', slot(2, 6)], ['bed', 'bed', slot(2, 5)]]) {
    parts = applyAccepted(parts, { verb: 'take', slot: s, generation: 1, itemId, cueId, now: 1000, takenAt: 1000 + rank.get(cueId), readable: false, length: 60 });
  }
  assert.equal(clockedClip(parts.ownership, parts.timing, [vtItem, sting, bed]).itemId, 'vt');
  assert.equal(parts.timing['2-10'].at, 1000, 'the estimate counts from the press, whatever the stamp');
});

// ── The folder's air state ─────────────────────────────────────────────────────────────────────

test('one function lights every folder, from what is up and never from the clock', () => {
  const items = [vt('a', 10), vt('b', 10), vt('bed', 20, { layer: 5 })];
  const cues = [cue('a', 'a', 'T'), cue('b', 'b', 'T'), cue('bed', 'bed', 'A'), graphic('strap', 'A'), graphic('bug', 'M'), graphic('x', 'M'), cue('orphan', 'a', 'GONE')];
  const folders = [through({ end: 'loop' }), { id: 'A', name: 'All', mode: 'together' }, { id: 'M', name: 'Round', mode: 'manual' }, { id: 'EMPTY', name: 'E', mode: 'manual' }];
  const ownership = {
    ...NO_OWNERSHIP,
    onAir: { b: { cueId: 'b', slot: slot(2, 10) }, bed: { cueId: 'bed', slot: slot(2, 5) } },
    sequences: { '2-10': { next: [{ item: { kind: 'media', name: 'A' }, cueId: 'a', media: { kind: 'movie', seconds: 10 } }], loop: true } },
  };
  const liveCue = { 'g-bug': 'bug' };
  const air = folderAir({ folders, cues, items, ownership, liveCue, graphicName: (c) => c.sourceId });
  assert.deepEqual(Object.keys(air), ['T', 'A', 'M']);
  assert.deepEqual([air.T.lit, air.T.onAir, air.T.following, air.T.looping, air.T.slot], ['on', ['b'], 1, true, '2-10']);
  assert.deepEqual([air.A.lit, air.A.onAir, air.A.total], ['partial', ['bed'], 2]);
  assert.deepEqual([air.M.lit, air.M.onAir], ['on', ['bug']]);
  assert.deepEqual(folderAirWords(air.A, 0), { tag: '1 OF 2 ON AIR', tone: 'part', title: '1 of the 2 cues of this folder is on air. Out takes it off.' });
  assert.deepEqual(folderAirWords(air.M, 0).tag, '1 ON AIR');
  assert.equal(folderAirWords(air.T, 0).title, 'Plays through on 2-10 and starts over after its last clip, until Out.');
  assert.deepEqual(folderAirWords({ ...air.A, onAir: [], lit: 'off' }, 1).tag, 'NOT TAKEN');
  assert.equal(folderAirWords({ ...air.A, onAir: [], lit: 'off' }, 0), null);
  // Cues up in an OBS scene that is not on program are up, not on air.
  assert.deepEqual(folderAirWords({ ...air.M, onAir: ['x'], offProgram: ['x'] }, 0), { tag: 'Scene not on program', tone: 'off', title: '1 cue up in an OBS scene that is not on program.' });
  const oneAirs = folderAirWords({ ...air.M, onAir: ['x', 'y'], offProgram: ['x'] }, 0);
  assert.equal(oneAirs.tag, '1 ON AIR');
  assert.match(oneAirs.title, /1 cue up in an OBS scene that is not on program\.$/);
  // Nor is a folder with one of each in PROGRAM as a whole: no red dashes (#4552).
  assert.equal(folderAirWords({ ...air.M, onAir: ['x', 'y'], offProgram: ['x'], upHere: 1 }, 0).tone, 'off');
  // Before the first publish a graphic plays on this page only: UP, and ON AIR only for what airs.
  const rehearsal = folderAir({ folders, cues, items, ownership, liveCue: { 'g-bug': 'bug', 'g-strap': 'strap' }, graphicName: (c) => c.sourceId, graphicsAir: false });
  assert.equal(rehearsal.M.upHere, 1);
  assert.deepEqual(folderAirWords(rehearsal.M, 0), { tag: '1 UP', tone: 'up', title: '1 cue up on this page only: the production is not published.' });
  const mixed = folderAirWords(rehearsal.A, 0);
  assert.equal(mixed.tag, 'ON AIR', 'the bed airs through the Bridge, so the folder keeps its short words');
  assert.match(mixed.title, /1 cue up on this page only/, 'and says the strap is up here');
  assert.equal(rehearsal.T.upHere, undefined, 'clips air either way');
  assert.equal(folderAirWords(rehearsal.T, 0).tag, 'ON AIR');
  // Readings that move only the clock hand the page the same ownership object, so this never runs twice a second.

  // Whether it loops is the server's word, never the record's: a page that learned the take from a
  // reading (after a reload) sees the last clip of a run that ends, even once the folder is set to loop
  // for its next Take, and a one-clip folder the server loops.
  const ctx = { channel: 2, now: 0, cues: [cue('a', 'a', 'T'), cue('b', 'b', 'T')], items: [vt('a', 10), vt('b', 10)], slotOf: (i) => slot(i.channel, i.layer) };
  const read = (s) => applyReading({ ownership: NO_OWNERSHIP, timing: {} }, { ok: true, channel: 2, session: 's1', observedAt: 0, slots: [{ layer: 10, producer: 'video', paused: false, generation: 1, instance: 's1.1', segment: { start: 0, length: 10 }, position: 2, ...s }] }, ctx).ownership;
  const last = read({ file: 'B', cueId: 'b', loop: false });
  const lit = (ownership, folder) => folderAir({ folders: [folder], cues: ctx.cues, items: ctx.items, ownership, liveCue: {}, graphicName: () => null }).T;
  assert.equal(lit(last, through({ end: 'loop' })).looping, false);
  const alone = read({ file: 'A', cueId: 'a', loop: true });
  assert.equal(lit(alone, through()).looping, true);
});

// ── ONE BY ONE STEPS (docs/CLIP_PLAYBACK_PLAN.md §20.1) ─────────────────────────────────────────────

/** Two graphics on their own pool graphics, a clip and an audio file, in that order. */
const STEP = [
  { id: 'g1', graphic: true, replaces: 'pool:a' },
  { id: 'g2', graphic: true, replaces: 'pool:b' },
  { id: 'vt', graphic: false, replaces: 'slot:2-10' },
  { id: 'bed', graphic: false, replaces: 'slot:2-5' },
];
const up = (...ids) => new Set(ids);

test('a One-by-one folder steps: each press takes the next cue and the graphic before it off, never a clip', () => {
  assert.deepEqual(folderStep(STEP, undefined, up()), { kind: 'take', cueId: 'g1', off: [] });
  assert.deepEqual(folderStep(STEP, 'g1', up('g1')), { kind: 'take', cueId: 'g2', off: ['g1'] });
  // A graphic goes off whatever comes next, a clip included.
  assert.deepEqual(folderStep(STEP, 'g2', up('g2')), { kind: 'take', cueId: 'vt', off: ['g2'] });
  // A clip is never stopped by a step: the audio file comes in under it.
  assert.deepEqual(folderStep(STEP, 'vt', up('vt')), { kind: 'take', cueId: 'bed', off: [] });
  // The end: back to the top, the clip and the bed playing on.
  assert.deepEqual(folderStep(STEP, 'bed', up('vt', 'bed')), { kind: 'top', off: [] });
  // From the top, the first cue not on air.
  assert.deepEqual(folderStep(STEP, null, up('vt', 'bed')), { kind: 'take', cueId: 'g1', off: [] });
});

test('the end of a folder with a graphic up takes it off and goes back to the top', () => {
  const two = STEP.slice(0, 2);
  assert.deepEqual(folderStep(two, 'g2', up('g2')), { kind: 'top', off: ['g2'] });
  assert.deepEqual(folderStep(two, null, up()), { kind: 'take', cueId: 'g1', off: [] });
});

test('a cue of the same pool graphic replaces the one up rather than taking it off first', () => {
  const same = [
    { id: 'anna', graphic: true, replaces: 'pool:strap' },
    { id: 'ben', graphic: true, replaces: 'pool:strap' },
    { id: 'logo', graphic: true, replaces: 'pool:logo' },
  ];
  assert.deepEqual(folderStep(same, 'anna', up('anna')), { kind: 'take', cueId: 'ben', off: [] });
  assert.deepEqual(folderStep(same, 'ben', up('ben')), { kind: 'take', cueId: 'logo', off: ['ben'] });
});

test('manual takes and the server moving on never make a step re-take or skip back', () => {
  // A cue taken by hand mid-run moves the step to it (the page remembers it), and a graphic still up
  // from before goes off with the next step.
  assert.deepEqual(folderStep(STEP, 'vt', up('g1', 'vt')), { kind: 'take', cueId: 'bed', off: ['g1'] });
  // A cue already on air is passed over: a clip the server moved on to by itself is never re-taken.
  const clips = [
    { id: 'c1', graphic: false, replaces: 'slot:2-10' },
    { id: 'c2', graphic: false, replaces: 'slot:2-10' },
    { id: 'g', graphic: true, replaces: 'pool:a' },
  ];
  assert.deepEqual(folderStep(clips, 'c1', up('c2')), { kind: 'take', cueId: 'g', off: [] });
  // A reload forgets the memory: the furthest cue on air says where the step stands.
  assert.deepEqual(folderStep(STEP, undefined, up('g2')), { kind: 'take', cueId: 'vt', off: ['g2'] });
  // A remembered cue that has left the folder reads the same way.
  assert.deepEqual(folderStep(STEP, 'gone', up('g1')), { kind: 'take', cueId: 'g2', off: ['g1'] });
  // Everything on air and no graphic to take off: nothing a press can do.
  assert.deepEqual(folderStep(clips.slice(0, 2), null, up('c1', 'c2')), { kind: 'none' });
});

test('the TAKE button says what a step does and names the cues in its tooltip', () => {
  const label = (id) => id.toUpperCase();
  assert.deepEqual(stepFace({ kind: 'take', cueId: 'g1', off: [] }, 'Straps', label, false), { text: '⟳ TAKE', title: 'Take G1', tone: 'take' });
  assert.equal(stepFace({ kind: 'take', cueId: 'g2', off: ['g1'] }, 'Straps', label, true).text, '⟳ NEXT');
  assert.equal(stepFace({ kind: 'take', cueId: 'g2', off: ['g1'] }, 'Straps', label, true).title, 'Take G2, and G1 off');
  assert.equal(stepFace({ kind: 'top', off: ['g2'] }, 'Straps', label, true).text, '■ TAKE OFF');
  assert.equal(stepFace({ kind: 'top', off: [] }, 'Straps', label, true).text, '↺ FROM THE TOP');
  assert.match(stepFace({ kind: 'top', off: [] }, 'Straps', label, true).title, /its clips play on/);
});

test('a folder lists every child\'s own outcome, and All together names the cues that share one place (data-sources C6, AC-16)', async () => {
  const { folderChildren } = await import('../src/control/folderAir.ts');
  const members = [
    { id: 'a', label: 'Score', sourceId: 'g1', values: {} },
    { id: 'b', label: 'Clip', source: 'playout', sourceId: 'p1', values: {} },
    { id: 'c', label: 'Lower third', sourceId: 'g2', values: {} },
    { id: 'd', label: 'Credits', sourceId: 'g3', values: {} },
    { id: 'e', label: 'Clip 2', source: 'playout', sourceId: 'p2', values: {} },
  ];
  const address = { a: 'L20', b: '1-10', c: 'L30', d: 'L20', e: '1-10' };
  const children = folderChildren(members, { mode: 'together', address: (c) => address[c.id], onAir: ['a', 'd'], misses: { b: 'NoaCG Bridge refused it: file not found', a: 'stale miss' }, graphicsAir: true });
  assert.deepEqual(children.map((c) => c.outcome), ['air', 'miss', 'off', 'air', 'off'], 'partial success is never one state');
  assert.equal(children[1].why, 'NoaCG Bridge refused it: file not found');
  assert.equal(children[0].why, undefined, 'a cue on air carries no old miss');
  // Both sides of each collision are named, graphics and server cues alike.
  assert.deepEqual(children.map((c) => c.sharesWith ?? []), [['Credits'], ['Clip 2'], [], ['Score'], ['Clip']]);
  // Before the first publish a graphic that is up plays on this page only, as its row says; a
  // server cue airs either way.
  const unpublished = folderChildren(members, { mode: 'together', address: (c) => address[c.id], onAir: ['a', 'b'], misses: {}, graphicsAir: false });
  assert.deepEqual(unpublished.slice(0, 2).map((c) => c.outcome), ['up', 'air']);
  // One by one and Play through use one place in turn by design: no collision.
  for (const mode of ['manual', 'through']) {
    assert.ok(folderChildren(members, { mode, address: (c) => address[c.id], onAir: [], misses: {}, graphicsAir: true }).every((c) => c.sharesWith === undefined), mode);
  }
});

// ── THE FOLDER VERBS AND THEIR CANCELLATION (control/folderPlayout.ts; production-page refactor §4.2,
// AC-4) ─────────────────────────────────────────────────────────────────────────────────────────
//
// The module on a real session, with the page faked: every server verb, graphic Take, send and save
// wait is recorded in one ordered log and answered only when the test says so, so an answer can come
// late, out of order, after Out or All out, or after the session's end.

const { createFolderPlayout, ownOuts } = await import('../src/control/folderPlayout.ts');
const { createPlayoutSession } = await import('../src/control/playoutSession.ts');
const { serverTakesOut } = await import('../src/control/serverTakesOut.ts');

const SENT = { ok: true, skipped: [], superseded: [], pressedAgain: [] };
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => {
  for (let i = 0; i < 10; i++) await tick();
};

/** A folder rig: `held` calls wait for `answer(i, result)`; otherwise each answers at once with
 *  `auto(call)`. The server's ownership and the page's liveCue move as the page's own verbs move
 *  them: a server take puts its cue up on its item, an Out takes it off. */
function folderRig({ folders, cues, items = rundown().items, graphicOf = (c) => ({ 'g-strap': 'Hairline', 'g-bug': 'Bug', 'g-g1': 'One', 'g-g2': 'Two' })[c.sourceId] ?? null, io = {} } = {}) {
  const session = createPlayoutSession('prod-1');
  const log = [];
  const saves = [];
  const calls = [];
  const notes = [];
  let held = false;
  const oscFails = new Set();
  let liveCue = {};
  let ownership = NO_OWNERSHIP;
  let clock = 5000;
  const outTakes = serverTakesOut(() => true, () => () => {});
  const itemOf = (c) => (c.source === 'playout' ? (items.find((i) => i.id === c.sourceId) ?? null) : null);
  const call = (kind, detail, auto) =>
    new Promise((resolve) => {
      log.push(`${kind} ${detail}`);
      const entry = { kind, detail, resolve: (r) => (log.push(`answer ${kind} ${detail}`), resolve(r === undefined ? auto() : r)) };
      calls.push(entry);
      if (!held) { entry.done = true; entry.resolve(); }
    });
  const page = {
    cues,
    folders: new Map(folders.map((f) => [f.id, f])),
    members: new Map(folders.map((f) => [f.id, cues.filter((c) => c.folderId === f.id)])),
    items,
    itemOf,
    graphicOf,
    get folderSteps() {
      return session.folders.get().folderSteps;
    },
    stepMembers: (folderId) => stepMembers(cues.filter((c) => c.folderId === folderId), itemOf),
    folderName: (f) => f.name,
    takeBlocker: () => null,
    stepBlocker: () => null,
    together: rundown({ items, graphicOf: (c) => (graphicOf(c) ? { name: graphicOf(c), layer: { 'g-strap': 20, 'g-bug': 22 }[c.sourceId] ?? 30 } : null), controlBlockerOf: () => null }),
    ownership: () => ownership,
    openTakes: outTakes.open,
    unmarked: () => unmarkedFiles(ownership, () => true),
    airsAt: (c) => (itemOf(c) ? address(itemOf(c)) : null),
    liveCueOf: () => liveCue,
    setLiveCue: (fold) => {
      log.push('fold liveCue');
      liveCue = fold(liveCue);
    },
    serverVerb: (c, verb, label, options = {}) => {
      const item = itemOf(c);
      if (!item) return Promise.resolve(null);
      return call('server', `${verb} ${c.id} "${label}"${options.cut ? ' cut' : ''}${options.takenAt !== undefined ? ` at ${options.takenAt}` : ''}${options.at ? ` to ${options.at.channel}-${options.at.layer}` : ''}`, () => {
        const onAir = { ...ownership.onAir };
        if (verb === 'take') onAir[item.id] = { cueId: c.id, slot: slot(item.channel, item.layer) };
        if (verb === 'out') delete onAir[item.id];
        ownership = { ...ownership, onAir };
        return { ok: true, note: `✓ ${label}: ${c.label}`, accepted: [] };
      });
    },
    takeGraphic: (c, label) =>
      call('graphic', `${c.id} "${label}"`, () => {
        liveCue = { ...liveCue, [graphicOf(c)]: c.id };
        return { ok: true, note: `✓ ${label}: ${c.label}` };
      }),
    // An OSC cue's Take message and its On Out message, each answering as told (`oscFails`).
    controlTake: (c) => call('osc', `take ${c.id}`, () => (oscFails.has(`take ${c.id}`) ? { ok: false, note: `${c.label} was not sent: refused` } : oscFails.has(`unsure ${c.id}`) ? { ok: false, note: `${c.label}: Send uncertain.`, uncertain: true } : { ok: true, note: `✓ ${c.label}: OSC sent` })),
    controlOut: (c) => call('osc', `out ${c.id}`, () => (oscFails.has(`out ${c.id}`) ? { ok: false, note: `${c.label}, On Out was not sent: refused` } : { ok: true, note: `✓ ${c.label}: On Out OSC sent` })),
    takeCue: async (c) => {
      if (c.source === 'control') {
        const t = await page.controlTake(c);
        if (t.ok) fp.noteStep(c);
        return;
      }
      if (c.source === 'playout') {
        const o = await page.serverVerb(c, 'take', 'Take');
        if (o?.ok) fp.noteStep(c);
        return o?.uncertain ? 'uncertain' : undefined;
      }
      const t = await page.takeGraphic(c, 'Take');
      if (t?.ok) fp.noteStep(c);
    },
    isUp: (graphic) => !!liveCue[graphic],
    onLayer: (graphic) => liveCue[graphic] ?? null,
    owedTakes: () => ({}),
    judgeOut: async (graphic, cueId) => (liveCue[graphic] && liveCue[graphic] !== cueId ? { goes: false, up: liveCue[graphic] } : { goes: true }),
    stepOuts: () => (batches, label) => call('step', `${label} ${batches.map((b) => b[0].graphic).join(',')}`, () => SENT),
    send: (batches, label) =>
      call('send', `${label} ${batches.map((b) => b[0].graphic).join(',')}`, () => SENT),
    // W1: a folder's Take or step saves once its sends are done; the save is counted apart from the sends.
    flush: () => {
      saves.push(log.length);
      return Promise.resolve();
    },
    note: (text) => notes.push(text),
    noteOver: (shown, text) => { if (notes.at(-1) === shown) notes.push(text); },
  };
  const fp = createFolderPlayout(session, { now: () => clock, ...io }, () => page);
  return {
    oscFails,
    session, fp, page, log, calls, notes, saves,
    hold: () => (held = true),
    /** Answer the oldest call still waiting of this kind (or the call at `i`). */
    answer: (match, result) => {
      const entry = calls.find((c) => !c.done && `${c.kind} ${c.detail}`.includes(match));
      assert.ok(entry, `a call waits that matches ${match}`);
      entry.done = true;
      entry.resolve(result);
    },
    up: (cueId, itemId, at = slot(2, 10)) => (ownership = { ...ownership, onAir: { ...ownership.onAir, [itemId]: { cueId, slot: at } } }),
    outTakes,
    owns: (fold) => (ownership = fold(ownership)),
    unsure: (vmixUnsure) => (ownership = { ...ownership, vmixUnsure }),
    down: (itemId) => (ownership = { ...ownership, onAir: Object.fromEntries(Object.entries(ownership.onAir).filter(([id]) => id !== itemId)) }),
    live: (map) => (liveCue = { ...liveCue, ...map }),
    liveCue: () => liveCue,
    folders: () => session.folders.get(),
    setClock: (t) => (clock = t),
  };
}

const TOGETHER = { id: 'A', name: 'Opening', mode: 'together' };
const togetherCues = [cue('vt', 'vt', 'A'), cue('bed', 'bed', 'A'), { ...graphic('strap', 'A') }, { ...graphic('bug', 'A') }];

test('All together (W1): the run registered at the press with no save wait, each server cue alone, then the graphics at once; misses and the note from every answer; the save after the run', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: togetherCues });
  r.hold();
  r.session.apply((p) => ({ ...p, folders: { ...p.folders, takeMisses: { vt: 'old miss', other: 'kept' } } }));
  const done = r.fp.take(TOGETHER);
  await settle();
  assert.equal(r.fp.running('A'), true);
  assert.deepEqual([...r.folders().sending], ['A']);
  assert.deepEqual(r.folders().takeMisses, { other: 'kept' }, 'the folder\'s own misses clear when its run starts');
  // The longest file that ends is ranked last; each take is stamped with the press time plus its rank.
  assert.deepEqual(r.log, ['server take vt "Take of VT" at 5001']);
  r.answer('take vt');
  await settle();
  assert.equal(r.log.at(-1), 'server take bed "Take of BED" at 5000', 'the second server cue goes only after the first answered');
  // The bed is refused; the graphics then go together and answer in reverse.
  r.answer('take bed', { ok: false, note: 'Take of BED failed: refused (server)', accepted: [] });
  await settle();
  assert.deepEqual(r.log.slice(-2), ['graphic strap "Take of STRAP"', 'graphic bug "Take of BUG"']);
  r.answer('bug', { ok: false, note: 'BUG was refused' });
  r.answer('strap');
  await done;
  assert.deepEqual(r.folders().takeMisses, { other: 'kept', bed: 'Take of BED failed: refused (server)', bug: 'BUG was refused' });
  assert.deepEqual(r.notes, ['Take: Opening, 2 of 4 on air. Take of BED failed: refused (server). BUG was refused.']);
  assert.equal(r.fp.running('A'), false);
  assert.equal(r.folders().sending.size, 0);
  assert.deepEqual(r.saves, [r.log.length], 'one save, once every send of the run was made');
});

test('a Take where every cue went names what it put up, so its line can end (#5010); one with a failure is a plain note', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: togetherCues });
  const ups = [];
  r.page.noteUp = (text, cues) => ups.push([text, cues.map((c) => c.id)]);
  r.hold();
  const take = async (bug) => {
    const done = r.fp.take(TOGETHER);
    for (const id of ['take vt', 'take bed', 'strap', 'bug']) {
      await settle();
      r.answer(id, id === 'bug' ? bug : { ok: true, note: '✓', accepted: [] });
    }
    await done;
  };
  await take({ ok: true, note: '✓' });
  assert.deepEqual(ups, [['✓ Take: Opening, 4 of 4 on air', ['vt', 'bed', 'strap', 'bug']]]);
  assert.deepEqual(r.notes, []);
  await take({ ok: false, note: 'BUG was refused' });
  assert.equal(ups.length, 1);
  assert.deepEqual(r.notes, ['Take: Opening, 3 of 4 on air. BUG was refused.']);
});

test('a second Take of a folder still being sent sends nothing; a refused plan sends nothing and says why', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: togetherCues });
  r.hold();
  const first = r.fp.take(TOGETHER);
  await settle();
  const before = r.log.length;
  await r.fp.take(TOGETHER);
  assert.equal(r.log.length, before, 'the second press neither waits for the save nor sends');
  r.answer('take vt');
  await settle();
  r.answer('take bed');
  await settle();
  r.answer('strap');
  r.answer('bug');
  await first;
  const clash = folderRig({ folders: [TOGETHER], cues: [cue('vt', 'vt', 'A'), cue('vt2', 'vt', 'A')] });
  await clash.fp.take(TOGETHER);
  assert.deepEqual(clash.log, []);
  assert.deepEqual(clash.notes, ['Take was not sent: VT and VT2 both play on 2-10, which holds one thing at a time. Move one of them to another layer to take this folder.']);
  const blocked = folderRig({ folders: [TOGETHER], cues: togetherCues });
  blocked.page.takeBlocker = () => 'Asking NoaCG Bridge what it can play…';
  await blocked.fp.take(TOGETHER);
  assert.deepEqual(blocked.log, [], 'a blocked folder does not even wait for the save');
  assert.deepEqual(blocked.notes, ['Take was not sent: Asking NoaCG Bridge what it can play…']);
});

test('Out during an All-together Take: the held member is taken back off when it lands, nothing more is sent, and the run writes no misses or note', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: togetherCues });
  r.hold();
  const done = r.fp.take(TOGETHER);
  await settle();
  const out = r.fp.out(TOGETHER);
  await settle();
  // Nothing of it is up yet, so Out itself sends nothing; it says so once.
  r.answer('take vt');
  await settle();
  // VT landed after the stop: taken back off with its own fade (no cut).
  assert.equal(r.log.at(-1), 'server out vt "Out"');
  r.answer('out vt');
  await done;
  await out;
  assert.ok(!r.log.some((l) => l.includes('bed') || l.includes('strap') || l.includes('bug')), 'no other member is sent');
  assert.deepEqual(r.folders().takeMisses, {});
  assert.deepEqual(r.notes, ['✓ Out: Opening']);
  assert.equal(r.fp.running('A'), false);
});

test('All out during a Take cuts what lands after it, and sends every One-by-one folder to the top', async () => {
  const r = folderRig({ folders: [TOGETHER, { id: 'M', name: 'Steps', mode: 'manual' }], cues: togetherCues });
  r.session.apply((p) => ({ ...p, folders: { ...p.folders, folderSteps: { M: 'g1', N: null } } }));
  r.hold();
  const done = r.fp.take(TOGETHER);
  await settle();
  r.fp.stopAll('all-out');
  assert.deepEqual(r.folders().folderSteps, { M: null, N: null }, 'synchronously, at the press');
  r.answer('take vt');
  await settle();
  assert.equal(r.log.at(-1), 'server out vt "All out" cut');
  r.answer('out vt');
  await done;
  assert.ok(!r.log.some((l) => l.includes('bed') || l.includes('strap')));
  assert.deepEqual(r.notes, []);
});

test('the session ends during a Take: a send held past it changes nothing when it lands, and nothing more is sent', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: togetherCues });
  r.hold();
  const done = r.fp.take(TOGETHER);
  await settle();
  const parts = r.folders();
  r.session.dispose();
  assert.equal(r.fp.running('A'), false, 'the runs are cleared at the end');
  const sentBefore = r.log.length;
  r.answer('take vt');
  await done;
  // Only the answer itself: no Out, no further member, no note, no state.
  assert.deepEqual(r.log.slice(sentBefore), ['answer server take vt "Take of VT" at 5001']);
  assert.deepEqual(r.notes, []);
  assert.equal(r.folders(), parts, 'the folders part is the object it was at the end');
  // A press after the end waits for the save and sends nothing.
  const late = folderRig({ folders: [TOGETHER], cues: togetherCues });
  late.session.dispose();
  await late.fp.take(TOGETHER);
  assert.deepEqual(late.log, []);
  assert.deepEqual(late.notes, []);
});

test('a Take pressed after the session ended never starts (W1: there is no save wait for it to end during)', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: togetherCues });
  r.hold();
  r.session.dispose();
  await r.fp.take(TOGETHER);
  assert.deepEqual(r.log, []);
});

const THROUGH = { id: 'T', name: 'Clips', mode: 'through' };
const throughCues = [cue('vt', 'vt', 'T'), cue('bed', 'bed', 'T')];

test('Play through: one server Take of its first cue says its note; Out while it is on its way takes back off every member that landed', async () => {
  const r = folderRig({ folders: [THROUGH], cues: throughCues });
  await r.fp.take(THROUGH);
  assert.deepEqual(r.log, ['server take vt "Take of Clips"', 'answer server take vt "Take of Clips"']);
  assert.deepEqual(r.notes, ['✓ Take of Clips: VT']);
  const late = folderRig({ folders: [THROUGH], cues: throughCues });
  late.hold();
  const done = late.fp.take(THROUGH);
  await settle();
  void late.fp.out(THROUGH);
  late.answer('take vt');
  await settle();
  assert.equal(late.log.at(-1), 'server out vt "Out"');
  late.answer('out vt');
  await done;
  assert.deepEqual(late.notes, ['✓ Out: Clips'], 'the Take says nothing once stopped');
  // A refused Take after Out sends nothing back off.
  const refused = folderRig({ folders: [THROUGH], cues: throughCues });
  refused.hold();
  const d2 = refused.fp.take(THROUGH);
  await settle();
  refused.fp.stopAll('all-out');
  refused.answer('take vt', { ok: false, note: 'no', accepted: [] });
  await d2;
  assert.equal(refused.log.at(-1), 'answer server take vt "Take of Clips"');
  assert.deepEqual(refused.notes, []);
});

// ── What a folder's dashboard button adds (docs/work-specs/dashboard-pages/folder-rules.md F5, F6) ──

test('a folder counts only what can be on air: two graphics and a light are all of it once both are up', () => {
  const light = { id: 'osc', source: 'control', sourceId: 'osc', label: 'LIGHTS', values: {}, folderId: 'A', control: { kind: 'osc' } };
  const air = (liveCue) => folderAir({ folders: [TOGETHER], cues: [graphic('strap', 'A'), graphic('bug', 'A'), light], items: [], ownership: NO_OWNERSHIP, liveCue, graphicName: (c) => c.sourceId }).A;
  const all = air({ 'g-strap': 'strap', 'g-bug': 'bug' });
  assert.deepEqual([folderAirWords(all, 0).tag, partOnAir(all), all.total], ['ON AIR', null, 3]);
  const one = air({ 'g-strap': 'strap' });
  assert.deepEqual([folderAirWords(one, 0).tag, partOnAir(one)], ['1 OF 2 ON AIR', '1 of 2']);
});

test('a folder\'s Take and Out answer what they came to, in the words of the status line', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: togetherCues });
  const took = await r.fp.take(TOGETHER);
  assert.deepEqual(took, { ok: true, note: r.notes.at(-1) });
  assert.deepEqual(await r.fp.out(TOGETHER), { ok: true, note: '✓ Out: Opening' });
  r.hold();
  const partly = r.fp.take(TOGETHER);
  await settle();
  r.answer('take vt', { ok: false, note: 'VT failed', accepted: [] });
  await settle();
  // A second press while it runs sends nothing and says nothing: the button offers Out by then.
  assert.deepEqual(await r.fp.take(TOGETHER), { ok: false, note: '' });
  for (const one of ['take bed', 'strap', 'bug']) { r.answer(one); await settle(); }
  const came = await partly;
  assert.equal(came.ok, false);
  assert.match(came.note, /VT failed/);
  assert.equal(r.notes.at(-1), came.note);
  // Stopped by its Out: the Take has nothing to say.
  const again = r.fp.take(TOGETHER);
  await settle();
  const off = r.fp.out(TOGETHER);
  while (r.calls.some((c) => !c.done)) { r.answer(''); await settle(); }
  assert.deepEqual(await again, { ok: false, note: '' });
  assert.equal((await off).ok, true);
  r.page.takeBlocker = () => 'the graphic is gone.';
  assert.deepEqual(await r.fp.take(TOGETHER), { ok: false, note: 'Take was not sent: the graphic is gone.' });
});

test('a Play-through folder whose Take was refused is marked missed, one with no answer is not', async () => {
  for (const [answer, misses] of [[{ ok: false, note: 'no file', accepted: [] }, { vt: 'no file' }], [{ ok: false, note: 'no answer', uncertain: true, accepted: [] }, {}]]) {
    const r = folderRig({ folders: [THROUGH], cues: throughCues });
    r.hold();
    const took = r.fp.take(THROUGH);
    await settle();
    r.answer('take vt', answer);
    assert.deepEqual(await took, { ok: false, note: answer.note });
    assert.deepEqual(r.folders().takeMisses, misses);
  }
});

test('Out of a folder\'s button sends its cues\' own Outs only where the folder\'s leaves them, and is done only when they are', async () => {
  const outs = [];
  const own = (id, came = { ok: true, note: '' }) => ({ cue: togetherCues.find((c) => c.id === id), send: async () => (outs.push(id), came) });
  const r = folderRig({ folders: [TOGETHER], cues: togetherCues });
  // STRAP is marked, so the folder's own Out has it. BUG was heard up and another cue is pressed there.
  r.live({ Hairline: 'strap', Bug: 'elsewhere' });
  assert.deepEqual(await r.fp.out(TOGETHER, [own('strap'), own('bug')]), { ok: true, note: '✓ Out: Opening' });
  assert.deepEqual(outs, ['bug']);
  assert.ok(r.log.includes('send Out Hairline'));
  assert.ok(!r.log.some((l) => /send Out .*Bug/.test(l)), 'never the graphic under another cue');
  const failed = await r.fp.out(TOGETHER, [own('bug', { ok: false, note: 'Out of BUG was not sent: ELSE is on Bug now.' })]);
  assert.deepEqual(failed, { ok: false, note: 'Out: Opening did not take all of it off. Out of BUG was not sent: ELSE is on Bug now.' });
  // ELSE came up while it waited: nothing of the folder is up, so that is no failure.
  const left = await r.fp.out(TOGETHER, [own('bug', { ok: false, note: 'ELSE is on Bug now.', leftOn: 'elsewhere' })]);
  assert.deepEqual(left, { ok: true, note: '✓ Out: Opening. ELSE is on Bug now.' });
  // A cue of the folder came up there: that is not all of it off.
  const inside = await r.fp.out(TOGETHER, [own('bug', { ok: false, note: 'STRAP is on Bug now.', leftOn: 'strap' })]);
  assert.equal(inside.ok, false);
  const told = await r.fp.out(TOGETHER, [own('bug', { ok: true, note: 'Out of BUG went, though its Take had no answer.' })]);
  assert.deepEqual(told, { ok: true, note: '✓ Out: Opening. Out of BUG went, though its Take had no answer.' });
  // An own Out that breaks is said, and stops nothing of the rest.
  const broke = await r.fp.out(TOGETHER, [{ cue: togetherCues[3], send: () => Promise.reject(new Error('lost')) }]);
  assert.match(broke.note, /Out of BUG failed: lost/);
  // One whose Take is in doubt with no other cue there goes by the folder's own Out, once.
  outs.length = 0;
  r.page.owedTakes = () => ({ Bug: { cue: 'bug' } });
  r.live({ Bug: undefined });
  await r.fp.out(TOGETHER, [own('bug')]);
  assert.deepEqual(outs, []);
  assert.ok(r.log.includes('send Out Bug'));
  // The clip its own run still waits for is taken back off by the run.
  r.page.owedTakes = () => ({});
  r.hold();
  const run = r.fp.take(TOGETHER);
  await settle();
  const off = r.fp.out(TOGETHER, [own('vt')]);
  while (r.calls.some((c) => !c.done)) { r.answer(''); await settle(); }
  await Promise.all([run, off]);
  assert.deepEqual(outs, []);
});

test('Out of a folder\'s button sends one Out for one graphic and one place, and names the place its own Outs leave', async () => {
  const outs = [];
  const own = (c, at) => ({ cue: c, at, send: async () => (outs.push(c.id), { ok: true, note: '' }) });
  // Two cues of one graphic: the marked one's Out takes the graphic off for both.
  const pair = [graphic('a', 'A'), graphic('b', 'A')];
  const table = folderRig({ folders: [TOGETHER], cues: pair });
  table.page.graphicOf = () => 'Table';
  table.live({ Table: 'b' });
  await table.fp.out(TOGETHER, pair.map((c) => own(c)));
  assert.deepEqual([outs, table.log.filter((l) => l.startsWith('send'))], [[], ['send Out Table']]);
  // Heard up with another cue pressed on it, both of them: still one Out.
  table.live({ Table: 'elsewhere' });
  await table.fp.out(TOGETHER, pair.map((c) => own(c)));
  assert.deepEqual(outs, ['a']);
  // The same with a Take of the second in doubt: the one Out speaks for the graphic.
  table.page.owedTakes = () => ({ Table: { cue: 'b' } });
  assert.deepEqual(await table.fp.out(TOGETHER, pair.map((c) => own(c))), { ok: true, note: '✓ Out: Opening' });
  // One clip in two cues, its file with no name on its own place and on the folder's.
  outs.length = 0;
  const clips = [cue('x1', 'vt', 'T'), cue('x2', 'vt', 'T')];
  const r = folderRig({ folders: [THROUGH], cues: clips });
  r.page.airsAt = () => '2-20';
  const file = r.page.itemOf(clips[0]).name;
  r.page.unmarked = () => [{ at: '2-10', file, stoppedCue: 'x1' }, { at: '2-20', file }];
  const came = await r.fp.out(THROUGH, clips.map((c) => own(c, '2-10')));
  assert.deepEqual(outs, ['x1']);
  assert.equal(came.ok, false);
  assert.match(came.note, /is still on 2-20/);
  assert.doesNotMatch(came.note, /still on 2-10/);
});

test('the own Outs of a folder are those its cues\' buttons offer, each by its own verb, a device\'s never', async () => {
  const sent = [];
  const verb = (name) => async (c) => (sent.push(`${name} ${c.id}`), { ok: true, note: '' });
  const graphicUp = { kind: 'graphic', target: 'Bug', read: true, known: true, live: 'bug', heardUp: 'bug', next: 'bug', mayBeUp: true };
  const facts = {
    bug: graphicUp,
    strap: { ...graphicUp, live: null, heardUp: null, next: null, mayBeUp: false },
    vt: { kind: 'server', target: 'vt', up: true, known: true, read: true, held: 'unsure', nameless: '2-20' },
    bed: { kind: 'server', target: 'bed', up: false, known: true, read: true },
    light: { kind: 'device', target: 'light', owed: true },
  };
  const cues = [cue('vt', 'vt', 'A'), cue('bed', 'bed', 'A'), graphic('strap', 'A'), graphic('bug', 'A'), { id: 'light', source: 'control' }];
  const outs = ownOuts(cues, { facts: (id) => ({ cueId: id, name: id, practice: false, refused: null, ...facts[id] }), server: verb('server'), graphic: verb('graphic') });
  assert.deepEqual(outs.map((o) => [o.cue.id, o.at]), [['vt', '2-20'], ['bug', undefined]]);
  for (const o of outs) await o.send();
  assert.deepEqual(sent, ['server vt', 'graphic bug']);
});

test('a Play-through folder\'s miss ends with a Take of any cue in it', async () => {
  const r = folderRig({ folders: [THROUGH], cues: throughCues });
  r.session.apply((p) => ({ ...p, folders: { ...p.folders, takeMisses: { [throughCues[0].id]: 'refused', other: 'kept' } } }));
  r.fp.clearMisses([throughCues[1].id]);
  assert.deepEqual(r.folders().takeMisses, { other: 'kept' });
});

test('a Play-through folder taken again, then Out or All out: one press takes it off, and the late Out adds nothing (#4692)', async () => {
  const again = async (stop, first) => {
    const r = folderRig({ folders: [THROUGH], cues: throughCues });
    r.up('vt', 'vt');
    r.hold();
    const late = [];
    const { serverVerb } = r.page;
    r.page.serverVerb = (c, verb, label, options) => { if (options?.late) late.push(verb); return serverVerb(c, verb, label, options); };
    const taking = r.fp.take(THROUGH);
    await settle();
    // Out sends its own at once; All out's cut is the page's (graphicVerbs.ts), so only the late one is here.
    const out = stop === 'out' ? r.fp.out(THROUGH) : r.fp.stopAll('all-out');
    await settle();
    r.answer('take vt');
    await settle();
    if (stop === 'out') r.answer('out vt', first);
    await settle();
    r.answer('out vt', { ok: false, note: 'Out was not sent: This cue is no longer on its vMix player.', accepted: [], unheld: true });
    await Promise.all([taking, out]);
    assert.deepEqual(late, ['out']);
    return r.notes;
  };
  assert.deepEqual(await again('out'), ['✓ Out: Clips']);
  assert.deepEqual(await again('all-out'), []);
  // The first Out's answer was lost: that is what the operator still reads.
  const lost = await again('out', { ok: false, note: 'Out was sent but not confirmed. Check the output.', accepted: [] });
  assert.equal(lost.length, 1);
  assert.match(lost[0], /not confirmed/);
});

const onVmix = rundown().items.map((i) => ({ ...i, adapter: 'vmix' }));

test('Out waits for the late Out only on the slot that refused as no longer held (#4697)', async () => {
  const gone = { ok: false, note: 'Out of BED was not sent: This cue is no longer on its vMix player.', accepted: [], unheld: true };
  const run = async (first, late, at, throws) => {
    const r = folderRig({ folders: [THROUGH], cues: throughCues, items: onVmix });
    if (first) r.up('bed', 'bed', at);
    r.hold();
    const taking = r.fp.take(THROUGH).catch(() => undefined);
    await settle();
    const out = r.fp.out(THROUGH);
    await settle();
    r.answer('take vt', throws ? Promise.reject(new Error('gone')) : undefined);
    r.down('bed');
    r.answer('out bed', first);
    await settle();
    const before = [...r.notes];
    if (!throws) r.answer('out vt', late);
    await Promise.all([taking, out]);
    return { before, last: r.notes.at(-1) };
  };
  assert.deepEqual(await run(gone), { before: ['Out: Clips. Waiting for its Take to end.'], last: '✓ Out: Clips' });
  // The late Out took off another slot, or found nothing: the refusal stands.
  assert.match((await run(gone, undefined, slot(3, 10))).last, /no longer on its vMix player/);
  assert.match((await run(gone, gone)).last, /no longer on its vMix player/);
  // The page declined the late Out (its pairing changed), or the Take threw: nothing took the clip off.
  assert.match((await run(gone, null)).last, /It may still be on 2-10\.$/);
  assert.match((await run(gone, undefined, undefined, true)).last, /no longer on its vMix player/);
  // Any other failure is said at once, as before, and a late Out that works does not take it back.
  const lost = await run({ ok: false, note: 'Out was sent but not confirmed.', accepted: [] });
  assert.deepEqual([lost.before, lost.last], [[lost.last + ' Waiting for its Take to end.'], 'Out: Clips did not take all of it off. Out was sent but not confirmed.']);
});

test('an All-together folder with vMix clips: Out sends as before, then says what each player came to (#4715)', async () => {
  const cues = [cue('vt', 'vt', 'A'), cue('bed', 'bed', 'A'), graphic('strap', 'A')];
  const took = (player) => ({ ok: true, note: 'up', accepted: [{ verb: 'take', slot: { adapter: 'vmix', player } }] });
  const run = async ({ vt: ofVt, after = () => {}, late, unsure = {} }) => {
    const r = folderRig({ folders: [TOGETHER], cues, items: onVmix });
    r.live({ Hairline: 'strap' });
    r.hold();
    const taking = r.fp.take(TOGETHER).catch(() => undefined);
    await settle();
    const out = r.fp.out(TOGETHER);
    await settle();
    assert.equal(r.log.at(-1), 'send Out Hairline', 'the graphic goes before vMix has answered');
    r.answer('send Out');
    await settle();
    assert.deepEqual(r.notes, ['Out: Opening. Waiting for its Take to end.']);
    r.unsure(unsure);
    r.answer('take vt', ofVt === 'breaks' ? Promise.reject(new Error('gone')) : ofVt);
    after(r);
    await settle();
    if (late !== undefined) r.answer('out vt', late);
    await Promise.all([taking, out]);
    assert.ok(!r.log.some((l) => l.includes('take bed')), 'nothing more is taken');
    return r.notes.at(-1);
  };
  const failed = { ok: false, note: 'Take of VT failed: vMix said no.', accepted: [] };
  const may = (player, cues) => ({ [player]: { slot: {}, cues } });
  assert.equal(await run({ vt: failed }), '✓ Out: Opening', 'never reached vMix');
  assert.equal(await run({ vt: failed, unsure: { ...may('NoaCG Clips', { vt: 'VT why.', other: 'no.' }), ...may('NoaCG Audio', { bed: 'BED why.' }) } }),
    'Out: Opening did not take all of it off. It may still be on NoaCG Clips. VT why. It may still be on NoaCG Audio. BED why.');
  // Accepted, and its late Out was not sent or found it gone: nothing took it off.
  assert.match(await run({ vt: took('clips'), late: { ok: false, note: 'gone', accepted: [], unheld: true } }), /It may still be on NoaCG Clips\.$/);
  assert.match(await run({ vt: took('clips'), late: null }), /It may still be on NoaCG Clips\.$/);
  // It broke off with no answer.
  assert.match(await run({ vt: 'breaks' }), /Its Take broke off\.$/);
  // A reading put a clip of the folder on air while Out waited.
  assert.match(await run({ vt: failed, after: (r) => r.up('bed', 'bed') }), /BED is on 2-10\.$/);
  // All out, pressed since, speaks for what it cut, but not for a Take that may play.
  const allOut = { vt: took('clips'), late: null, after: (r) => void r.fp.stopAll('all-out') };
  assert.equal(await run(allOut), 'Out: Opening. All out was pressed after it.');
  assert.match(await run({ ...allOut, vt: failed, late: undefined, unsure: may('NoaCG Clips', { vt: 'VT why.' }) }), /may still be on NoaCG Clips/);
});

test('Out on a folder with a vMix clip ends with what else of it did not go off, never a tick over it (#4715)', async () => {
  const M = { id: 'M', name: 'Opening', mode: 'manual' };
  for (const folder of [TOGETHER, M]) {
    const first = (cues) => (folder === M ? cues : [cue('vt', 'vt', folder.id), ...cues]);
    const vtLast = folder === M ? [cue('vt', 'vt', 'M')] : [];
    const run = async (member, take, out, answer, before = () => {}) => {
      const r = folderRig({ folders: [folder], cues: first([member, ...vtLast]), items: onVmix });
      before(r);
      r.hold();
      const taking = folder === M ? r.fp.step(M) : r.fp.take(TOGETHER);
      await settle();
      if (folder !== M) r.answer('take vt', { ok: false, note: 'VT refused', accepted: [] });
      await settle();
      const pressed = r.fp.out(folder);
      await settle();
      assert.equal(r.notes.at(-1), 'Out: Opening. Waiting for its Take to end.');
      r.answer(take);
      await settle();
      r.answer(out, answer);
      await Promise.all([taking, pressed]);
      return r.notes.at(-1);
    };
    const said = (why) => `Out: Opening did not take all of it off. ${why}`;
    assert.equal(await run(graphic('strap', folder.id), 'graphic strap', 'send Out', { ok: false, note: 'STRAP stayed.' }), said('STRAP stayed.'), folder.mode);
    assert.equal(await run(osc('lights', folder.id), 'take lights', 'out lights', undefined, (r) => r.oscFails.add('out lights')), said('LIGHTS, On Out was not sent: refused'), folder.mode);
  }
});

test('the late Out of a folder leaves a graphic another cue holds by then, and says so (#4864)', async () => {
  const run = async (holds) => {
    const r = folderRig({ folders: [MANUAL], cues: manualCues });
    r.hold();
    const step = r.fp.step(MANUAL);
    await settle();
    const out = r.fp.out(MANUAL);
    await settle();
    r.page.judgeOut = async (graphic, cueId) => {
      assert.deepEqual([graphic, cueId], ['One', 'g1']);
      return holds === 'g1' ? { goes: true } : { goes: false, up: holds };
    };
    r.answer('graphic g1');
    await settle();
    const sent = r.log.filter((l) => l.startsWith('send Out')).length;
    if (sent) r.answer('send Out');
    await Promise.all([step, out]);
    return { sent, note: r.notes.at(-1) };
  };
  assert.equal((await run('g1')).sent, 1);
  const left = await run('g2');
  assert.equal(left.sent, 0);
  assert.match(left.note, /G2/);
});

test('Out while a server Take the server did not answer in time is on its way: its Out goes where the Take went, in every mode (#2811)', async () => {
  // CasparCG answers PLAY once the file is open, so a Take not answered in time may still air.
  // Nothing marks it ON AIR, yet the Out pressed meanwhile is owed: the server runs it after the
  // Take, so the clip leaves once it is up.
  const late = (to) => ({ ok: false, note: 'Take was sent but not confirmed', accepted: [], uncertain: true, sentTo: to });
  // Play through: the Take went to the folder's slot, not the first clip's own.
  const t = folderRig({ folders: [THROUGH], cues: throughCues });
  t.hold();
  const tDone = t.fp.take(THROUGH);
  await settle();
  void t.fp.out(THROUGH);
  t.answer('take vt', late(slot(3, 40)));
  await settle();
  assert.equal(t.log.at(-1), 'server out vt "Out" to 3-40');
  t.answer('out vt');
  await tDone;
  // All together, with All out: cut, to where it went.
  const a = folderRig({ folders: [TOGETHER], cues: togetherCues });
  a.hold();
  const aDone = a.fp.take(TOGETHER);
  await settle();
  a.fp.stopAll('all-out');
  a.answer('take vt', late(slot(2, 10)));
  await settle();
  assert.equal(a.log.at(-1), 'server out vt "All out" cut to 2-10');
  a.answer('out vt');
  await aDone;
  // One by one.
  const m = folderRig({ folders: [MANUAL], cues: manualCues });
  m.session.apply((p) => ({ ...p, folders: { ...p.folders, folderSteps: { M: 'g2' } } }));
  m.hold();
  const mDone = m.fp.step(MANUAL);
  await settle();
  void m.fp.out(MANUAL);
  m.answer('take vt', late(slot(2, 10)));
  await settle();
  assert.equal(m.log.at(-1), 'server out vt "Out"');
  m.answer('out vt');
  await mDone;
  assert.deepEqual(m.folders().folderSteps, { M: null });
  // A Take the server refused is not on air and owes nothing.
  const r = folderRig({ folders: [MANUAL], cues: manualCues });
  r.session.apply((p) => ({ ...p, folders: { ...p.folders, folderSteps: { M: 'g2' } } }));
  r.hold();
  const rDone = r.fp.step(MANUAL);
  await settle();
  void r.fp.out(MANUAL);
  r.answer('take vt', { ok: false, note: 'refused', accepted: [] });
  await rDone;
  assert.ok(!r.log.some((l) => l.startsWith('server out')), r.log.join('\n'));
});

test('a step off a clip somebody else has replaced goes on to the next cue; one that failed does not (#4863)', async () => {
  const step = async (answer) => {
    const r = folderRig({ folders: [MANUAL], cues: manualCues });
    r.up('vt', 'vt');
    r.hold();
    const off = r.fp.off([manualCues[2]]);
    await settle();
    r.answer('out vt', answer);
    return { went: await off, notes: r.notes };
  };
  assert.deepEqual(await step({ ok: false, unheld: true, gone: true, note: 'another clip is there', accepted: [] }), { went: true, notes: [] });
  assert.deepEqual(await step({ ok: false, note: 'refused', accepted: [] }), { went: false, notes: ['refused'] });
});

test('Out takes every server cue of the folder off at the press, each alone (#5274), its graphics in one send (#4934), and moves liveCue only after the answer', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: togetherCues });
  r.up('vt', 'vt');
  r.up('bed', 'bed');
  r.live({ Hairline: 'strap', Bug: 'other-cue' });
  r.session.apply((p) => ({ ...p, folders: { ...p.folders, takeMisses: { strap: 'x', elsewhere: 'y' }, folderSteps: { A: 'vt' } } }));
  r.hold();
  const done = r.fp.out(TOGETHER);
  assert.deepEqual(r.folders().folderSteps, { A: null });
  assert.deepEqual(r.folders().takeMisses, { elsewhere: 'y' });
  await settle();
  // Only STRAP is this folder's graphic on air (BUG's layer holds another cue).
  assert.deepEqual(r.log, ['send Out Hairline', 'server out vt "Out of VT"', 'server out bed "Out of BED"']);
  r.answer('out bed');
  r.answer('out vt', { ok: false, note: 'VT did not go off.', accepted: [] });
  await settle();
  assert.ok(!r.log.includes('fold liveCue'), 'liveCue does not move before the answer');
  r.answer('send Out', { ...SENT, pressedAgain: ['Hairline'] });
  await done;
  assert.deepEqual(r.liveCue(), { Hairline: 'strap', Bug: 'other-cue' }, 'a graphic pressed again since stands');
  assert.deepEqual(r.notes, ['Out: Opening did not take all of it off. VT did not go off.']);
  const ok = folderRig({ folders: [TOGETHER], cues: togetherCues });
  ok.live({ Hairline: 'strap', Bug: 'bug' });
  await ok.fp.out(TOGETHER);
  assert.deepEqual(ok.liveCue(), {});
  assert.deepEqual(ok.log.slice(-2), ['answer send Out Hairline', 'fold liveCue']);
  assert.deepEqual(ok.notes, ['✓ Out: Opening']);
  const failed = folderRig({ folders: [TOGETHER], cues: togetherCues });
  failed.live({ Bug: 'bug' });
  failed.page.send = async () => ({ ok: false, note: 'Not sent: offline.' });
  await failed.fp.out(TOGETHER);
  assert.deepEqual(failed.liveCue(), { Bug: 'bug' });
  assert.deepEqual(failed.notes, ['Out: Opening did not take all of it off. Not sent: offline.']);
});

test('Out of a folder whose clip somebody else replaced is done, not failed (#4863)', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: togetherCues });
  r.up('vt', 'vt');
  r.hold();
  const done = r.fp.out(TOGETHER);
  await settle();
  r.answer('out vt', { ok: false, note: 'another clip is there', accepted: [], unheld: true, gone: true });
  await done;
  assert.deepEqual(r.notes, ['✓ Out: Opening']);
});

const MANUAL = { id: 'M', name: 'Steps', mode: 'manual' };
const manualCues = [graphic('g1', 'M'), graphic('g2', 'M'), cue('vt', 'vt', 'M')];

test('a step: the graphic up goes off first, its answer moves liveCue, then the next cue\'s own Take; the step follows the take', async () => {
  const r = folderRig({ folders: [MANUAL], cues: manualCues });
  r.live({ One: 'g1' });
  r.hold();
  const done = r.fp.step(MANUAL);
  await settle();
  // W1: registered and sent at the press, with no save wait first.
  assert.equal(r.fp.running('M'), true);
  assert.deepEqual(r.log, ['step The step to G2 One']);
  r.answer('step');
  await settle();
  assert.deepEqual(r.log.slice(-3), ['answer step The step to G2 One', 'fold liveCue', 'graphic g2 "Take"']);
  r.answer('g2');
  await done;
  assert.deepEqual(r.folders().folderSteps, { M: 'g2' });
  assert.deepEqual(r.liveCue(), { Two: 'g2' });
  // A press while one is being sent does nothing.
  r.hold();
  const next = r.fp.step(MANUAL);
  await settle();
  const before = r.log.length;
  await r.fp.step(MANUAL);
  assert.equal(r.log.length, before);
  r.answer('step');
  await settle();
  r.answer('take vt');
  await next;
  assert.deepEqual(r.folders().folderSteps, { M: 'vt' });
});

test('a cue that goes only when pressed: the step passes it by, leaves it up and stands where it was; Out takes it off', async () => {
  const cues = [graphic('g1', 'M'), { ...graphic('g2', 'M'), onlyPressed: true }, graphic('strap', 'M')];
  const r = folderRig({ folders: [MANUAL], cues });
  await r.fp.step(MANUAL);
  // Taken by hand: the step does not move with it.
  await r.page.takeCue(cues[1]);
  assert.deepEqual([r.folders().folderSteps, r.liveCue()], [{ M: 'g1' }, { One: 'g1', Two: 'g2' }]);
  await r.fp.step(MANUAL);
  assert.deepEqual([r.folders().folderSteps, r.liveCue()], [{ M: 'strap' }, { Two: 'g2', Hairline: 'strap' }]);
  await r.fp.out(MANUAL);
  assert.deepEqual(r.liveCue(), {});
  const only = folderRig({ folders: [MANUAL], cues: [cues[1]] });
  await only.fp.step(MANUAL);
  assert.deepEqual([only.log, only.notes], [[], ['Take was not sent: Its cues go on air only when they are pressed.']]);
});

test('an All-together Take leaves out a cue that goes only when pressed; Out takes it off with the rest', async () => {
  const cues = [graphic('strap', 'A'), { ...graphic('g2', 'A'), onlyPressed: true }];
  const r = folderRig({ folders: [TOGETHER], cues });
  await r.fp.take(TOGETHER);
  assert.deepEqual(r.liveCue(), { Hairline: 'strap' });
  r.live({ Two: 'g2' });
  await r.fp.out(TOGETHER);
  assert.deepEqual(r.liveCue(), {});
});

test('a step dropped with its Outs, or after them, stays where it stood: pressed again it takes the same cue (#4830)', async () => {
  const down = { ok: false, note: 'The step to G2 was not sent: the connection was down. Take it again if you still want it.' };
  // A page reloaded with the first cue up: only the air says where the step stands.
  const rigged = () => {
    const r = folderRig({ folders: [MANUAL], cues: manualCues });
    r.live({ One: 'g1' });
    r.hold();
    return r;
  };
  const r = rigged();
  const step = r.fp.step(MANUAL);
  await settle();
  assert.deepEqual(r.log, ['step The step to G2 One'], 'its Outs go as half of its Take, never as an Out');
  r.answer('step', down);
  await step;
  assert.deepEqual([r.notes, r.liveCue(), r.fp.running('M')], [[down.note], { One: 'g1' }, false], 'what was up stays');
  assert.equal(r.log.some((l) => l.startsWith('graphic')), false);
  // The Outs landed, then the Take was dropped.
  const late = rigged();
  const half = late.fp.step(MANUAL);
  await settle();
  late.answer('step');
  await settle();
  late.answer('g2', { ok: false, note: 'Take was not sent' });
  await half;
  assert.deepEqual(late.liveCue(), {});
  const again = late.fp.step(MANUAL);
  await settle();
  late.answer('g2');
  await again;
  assert.deepEqual([late.liveCue(), late.folders().folderSteps], [{ Two: 'g2' }, { M: 'g2' }], 'not back to the first cue');
  // Whatever the step was read from: a cue taken outside the folder's step, or a folder taken off before.
  for (const [memory, up, taken] of [[null, { One: 'g1' }, 'g2'], ['g1', { Two: 'g2' }, 'vt']]) {
    const other = folderRig({ folders: [MANUAL], cues: manualCues });
    other.session.apply((p) => ({ ...p, folders: { ...p.folders, folderSteps: { M: memory } } }));
    other.live(up);
    other.page.takeCue = async (c) => void other.log.push(`tried ${c.id}`);
    await other.fp.step(MANUAL);
    assert.deepEqual(other.liveCue(), {});
    await other.fp.step(MANUAL);
    assert.deepEqual(other.log.filter((l) => l.startsWith('tried')), [`tried ${taken}`, `tried ${taken}`], `${memory} with ${Object.values(up)} up`);
  }
  // The cue it replaces is taken again meanwhile: pressed last, it stays, and the step goes no further.
  const retaken = rigged();
  const older = retaken.fp.step(MANUAL);
  await settle();
  retaken.answer('step', { ok: true, skipped: ['One'], superseded: [], pressedAgain: [] });
  await older;
  const stands = ['G2 was not taken: what it replaces was pressed again.'];
  assert.deepEqual([retaken.liveCue(), retaken.log.some((l) => l.startsWith('graphic')), retaken.notes], [{ One: 'g1' }, false, stands]);
  // Another graphic took its place meanwhile, or another screen has it up: the same.
  for (const [answer, up] of [[{ ...SENT, pressedAgain: ['One'] }, { Bug: 'b' }], [SENT, { One: 'other' }]]) {
    const replaced = rigged();
    replaced.page.setLiveCue = () => {};
    const step = replaced.fp.step(MANUAL);
    await settle();
    replaced.live(up);
    replaced.answer('step', answer);
    await step;
    assert.deepEqual([replaced.log.some((l) => l.startsWith('graphic')), replaced.notes], [false, stands]);
  }
  // Off the end there is no Take: the Outs are Outs.
  const end = rigged();
  end.session.apply((p) => ({ ...p, folders: { ...p.folders, folderSteps: { M: 'vt' } } }));
  const top = end.fp.step(MANUAL);
  await settle();
  assert.deepEqual(end.log, ['send Out One']);
  end.answer('send Out');
  await top;
});

test('a mixed step waits for server-off before graphics-off', async () => {
  const title = { id: 'title', adapter: 'casparcg', kind: 'template', name: 'TITLE', channel: 2, layer: 10 };
  const cues = [manualCues[0], cue('title', 'title', 'M'), manualCues[1]];
  const r = folderRig({ folders: [MANUAL], cues, items: [title] });
  r.up('title', 'title');
  r.live({ One: 'g1' });

  await r.fp.step(MANUAL);

  assert.deepEqual(r.log.slice(0, 4), [
    'server out title "Out of TITLE"',
    'answer server out title "Out of TITLE"',
    'step The step to G2 One',
    'answer step The step to G2 One',
  ], 'the server template must be off before sending graphics-off');
  assert.deepEqual(r.liveCue(), { Two: 'g2' });
});

test('Out during a step\'s graphics-off prevents the next Take', async () => {
  const r = folderRig({ folders: [MANUAL], cues: manualCues });
  r.live({ One: 'g1' });
  r.hold();
  const step = r.fp.step(MANUAL);
  await settle();
  assert.equal(r.log.at(-1), 'step The step to G2 One', 'the step is waiting for its own graphics-off');

  const out = r.fp.out(MANUAL);
  r.answer('step'); // The step's Out.
  r.answer('send Out One'); // The operator's Out.
  await out;
  await settle();

  assert.deepEqual(r.log.filter((line) => line.startsWith('graphic ')), [], 'the stopped step must never send Take');
  await step;
  assert.deepEqual(r.folders().folderSteps, { M: null });
});

test('a step whose next graphic is not on the outputs clears nothing and says why; one they have goes on (#4120)', async () => {
  for (const [why, log, notes] of [
    ['It is being added now.', [], ['G2 was not taken: it is not on the outputs yet. It is being added now.']],
    [null, ['step The step to G2 One', 'graphic g2 "Take"'], []],
  ]) {
    const r = folderRig({ folders: [MANUAL], cues: manualCues });
    r.live({ One: 'g1' });
    r.page.offOutputs = async (c) => (c.id === 'g2' ? why : null);
    await r.fp.step(MANUAL);
    assert.deepEqual(r.log.filter((l) => /^(send|step|graphic)/.test(l)), log);
    assert.deepEqual(r.notes, notes);
    assert.deepEqual(r.liveCue(), why ? { One: 'g1' } : { Two: 'g2' });
  }
});

test('a folder\'s Out is a press on each live candidate layer it clears, settled by its answer (E7.1)', async () => {
  const r = folderRig({ folders: [MANUAL], cues: manualCues });
  const presses = [];
  r.page.selectionAired = (graphic, cueId, take, moves) => {
    presses.push(['press', graphic, cueId, take.status, moves]);
    return { landed: () => presses.push(['landed', graphic]), undo: () => presses.push(['undo', graphic]) };
  };
  r.live({ One: 'g1' });
  r.hold();
  const done = r.fp.step(MANUAL);
  await settle();
  assert.deepEqual(presses, [['press', 'One', '', 'none', true]], 'registered before the Out goes');
  r.answer('step');
  await settle();
  r.answer('g2');
  await done;
  assert.deepEqual(presses, [['press', 'One', '', 'none', true], ['landed', 'One']]);
});

test('a step whose graphic does not go off goes no further; the end goes back to the top; nothing left to take says so', async () => {
  const r = folderRig({ folders: [MANUAL], cues: manualCues });
  r.live({ One: 'g1' });
  r.page.stepOuts = () => async () => ({ ok: false, note: 'Not sent: offline.' });
  await r.fp.step(MANUAL);
  assert.ok(!r.log.some((l) => l.startsWith('graphic')), 'the next cue is never taken');
  assert.deepEqual(r.notes, ['Not sent: offline.']);
  const end = folderRig({ folders: [MANUAL], cues: manualCues });
  end.session.apply((p) => ({ ...p, folders: { ...p.folders, folderSteps: { M: 'vt' } } }));
  end.live({ Two: 'g2' });
  await end.fp.step(MANUAL);
  assert.deepEqual(end.folders().folderSteps, { M: null });
  assert.deepEqual(end.notes, ['✓ Steps: back to its first cue']);
  assert.deepEqual(end.liveCue(), {});
  const all = folderRig({ folders: [{ id: 'C', name: 'Clips', mode: 'manual' }], cues: [cue('vt', 'vt', 'C')] });
  all.up('vt', 'vt');
  all.session.apply((p) => ({ ...p, folders: { ...p.folders, folderSteps: { C: null } } }));
  await all.fp.step({ id: 'C', name: 'Clips', mode: 'manual' });
  assert.deepEqual(all.log, []);
  assert.deepEqual(all.notes, ['Everything in Clips is on air. 0 takes it off.']);
  const blocked = folderRig({ folders: [MANUAL], cues: manualCues });
  blocked.page.stepBlocker = (c) => `${c.label} waits`;
  await blocked.fp.step(MANUAL);
  assert.deepEqual(blocked.log, []);
  assert.deepEqual(blocked.notes, ['Take was not sent: G1 waits']);
});

test('Out or All out while a step\'s take is on its way: what it put up goes back off and the folder stays at the top', async () => {
  for (const [stop, label] of [['out', '"Out"'], ['all-out', '"All out" cut']]) {
    const r = folderRig({ folders: [MANUAL], cues: manualCues });
    r.session.apply((p) => ({ ...p, folders: { ...p.folders, folderSteps: { M: 'g2' } } }));
    r.hold();
    const done = r.fp.step(MANUAL);
    await settle();
    assert.equal(r.log.at(-1), 'server take vt "Take"');
    if (stop === 'out') void r.fp.out(MANUAL);
    else r.fp.stopAll('all-out');
    r.answer('take vt');
    await settle();
    assert.equal(r.log.at(-1), `server out vt ${label}`, stop);
    r.answer('out vt');
    await done;
    assert.deepEqual(r.folders().folderSteps, { M: null }, `${stop}: the take's own step is undone`);
  }
  // A graphic step taken back off: its graphic is cleared whatever liveCue says, unless pressed again.
  const g = folderRig({ folders: [MANUAL], cues: manualCues });
  g.hold();
  const done = g.fp.step(MANUAL);
  await settle();
  g.fp.stopAll('all-out');
  g.answer('g1');
  await settle();
  assert.equal(g.log.at(-1), 'send Out One');
  g.answer('send Out');
  await done;
  assert.deepEqual(g.liveCue(), {});
  assert.deepEqual(g.folders().folderSteps, { M: null });
  // The session's end while a step's take is on its way: nothing is taken back off.
  const e = folderRig({ folders: [MANUAL], cues: manualCues });
  e.hold();
  const d = e.fp.step(MANUAL);
  await settle();
  e.session.dispose();
  e.answer('g1');
  await d;
  assert.equal(e.log.at(-1), 'answer graphic g1 "Take"');
});

test('taking a late graphic back off leaves a later press on air', async () => {
  const r = folderRig({ folders: [MANUAL], cues: manualCues });
  r.hold();
  const step = r.fp.step(MANUAL);
  await settle();
  assert.equal(r.log.at(-1), 'graphic g1 "Take"');
  r.fp.stopAll('all-out');
  r.answer('g1');
  await settle();
  assert.equal(r.log.at(-1), 'send Out One', 'the late Take is being cleared');

  r.live({ One: 'later-cue' });
  r.answer('send Out One', { ...SENT, pressedAgain: ['One'] });
  await step;

  assert.deepEqual(r.liveCue(), { One: 'later-cue' }, 'the late Out must preserve the newer live cue');
});

test('the misses and the step bookkeeping: cleared, noted and settled only when they move', () => {
  const r = folderRig({ folders: [MANUAL, TOGETHER], cues: [...manualCues, ...togetherCues] });
  r.session.apply((p) => ({ ...p, folders: { ...p.folders, takeMisses: { a: 'Take of A did not go', b: 'B refused' } } }));
  const before = r.folders();
  r.fp.clearMisses(['zz']);
  assert.equal(r.folders(), before, 'clearing a cue with no miss writes nothing');
  r.fp.clearMisses(['a']);
  assert.deepEqual(r.folders().takeMisses, { b: 'B refused' });
  r.fp.settleMisses((shown) => (shown === 'B refused' ? null : shown));
  assert.deepEqual(r.folders().takeMisses, {});
  const settled = r.folders();
  r.fp.settleMisses(() => null);
  assert.equal(r.folders(), settled);
  r.fp.noteStep(manualCues[1]);
  assert.deepEqual(r.folders().folderSteps, { M: 'g2' });
  const noted = r.folders();
  r.fp.noteStep(manualCues[1]);
  assert.equal(r.folders(), noted, 'the same cue again writes nothing');
  r.fp.noteStep(togetherCues[0]);
  assert.equal(r.folders(), noted, 'only a One-by-one folder has a step');
});

test('All out keeps an OBS scene\'s step, starts every other folder again, and still stops every run (obs-scenes OS1b C9)', async () => {
  const SCENE = { id: 'S', name: 'Desk', mode: 'manual', obsScene: true };
  const r = folderRig({ folders: [MANUAL, SCENE], cues: [...manualCues, graphic('s1', 'S'), graphic('s2', 'S')] });
  r.session.apply((p) => ({ ...p, folders: { ...p.folders, folderSteps: { M: 'g1', S: 's1' } } }));
  r.fp.stopAll('all-out', new Set(['S']));
  assert.deepEqual(r.folders().folderSteps, { M: null, S: 's1' });
  // A scene folder's All-together Take still waiting on its server cue: All out stops it, so the
  // late cue is taken back off and the rest is never sent.
  const T = { id: 'T', name: 'Break', mode: 'together', obsScene: true };
  const t = folderRig({ folders: [T], cues: [cue('vt', 'vt', 'T'), cue('bed', 'bed', 'T')] });
  t.hold();
  const done = t.fp.take(T);
  await settle();
  t.fp.stopAll('all-out', new Set(['T']));
  t.answer('take vt');
  await settle();
  t.answer('out vt');
  await done;
  assert.ok(t.log.some((line) => line.startsWith('server out vt')), 'the late cue is cut');
  assert.ok(!t.log.some((line) => line.startsWith('server take bed')), 'nothing more is sent');
  r.fp.stopAll('all-out');
  assert.deepEqual(r.folders().folderSteps, { M: null, S: null }, 'with the switch off, as before');
});

// ── On Out: an OSC cue's second message, sent when its folder goes out ─────────────────────────

const osc = (id, folderId, out = { address: '/back', args: [] }) => ({
  id, source: 'control', sourceId: '', label: id.toUpperCase(), values: {}, folderId,
  control: { v: 1, kind: 'osc', destinationId: 'd', address: '/go', args: [], ...(out ? { out } : {}) },
});
const oscLog = (r) => r.log.filter((l) => l.startsWith('osc '));

test('On Out: every message of an Out counts as under way until the last one is answered', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: [osc('lights', 'A'), osc('smoke', 'A')] });
  await r.fp.take(TOGETHER);
  assert.deepEqual([...r.fp.outsUnderWay()], []);
  r.hold();
  const out = r.fp.out(TOGETHER);
  assert.deepEqual([...r.fp.outsUnderWay()], ['lights', 'smoke'], 'the folder owes neither any more, and neither has gone');
  r.answer('out lights');
  await new Promise((go) => setImmediate(go));
  assert.deepEqual([...r.fp.outsUnderWay()], ['smoke']);
  r.answer('out smoke');
  await out;
  assert.deepEqual([...r.fp.outsUnderWay()], []);
});

test('On Out: an All-together folder\'s Out sends the On Out of each OSC cue its Take sent, once', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: [graphic('strap', 'A'), osc('lights', 'A'), osc('plain', 'A', null)] });
  await r.fp.take(TOGETHER);
  assert.deepEqual(oscLog(r), ['osc take lights', 'osc take plain']);
  await r.fp.out(TOGETHER);
  assert.deepEqual(oscLog(r).slice(2), ['osc out lights'], 'only the cue with an On Out message');
  assert.equal(r.notes.at(-1), '✓ Out: Opening');
  await r.fp.out(TOGETHER);
  assert.equal(oscLog(r).length, 3, 'a second Out owes nothing');
});

test('On Out: a cue whose Take was refused is owed nothing, one that may have left is; a failed On Out is named on the Out note', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: [osc('a', 'A'), osc('b', 'A'), osc('c', 'A')] });
  r.oscFails.add('take a');
  r.oscFails.add('out b');
  r.oscFails.add('unsure c');
  await r.fp.take(TOGETHER);
  await r.fp.out(TOGETHER);
  assert.deepEqual(oscLog(r), ['osc take a', 'osc take b', 'osc take c', 'osc out b', 'osc out c']);
  assert.equal(r.notes.at(-1), 'Out: Opening did not take all of it off. B, On Out was not sent: refused');
});

test('On Out: Out while an OSC Take is on its way sends its On Out as soon as the Take lands', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: [osc('lights', 'A')] });
  r.hold();
  const done = r.fp.take(TOGETHER);
  await settle();
  const out = r.fp.out(TOGETHER);
  await settle();
  assert.deepEqual(oscLog(r), ['osc take lights'], 'nothing owed yet, so Out sends nothing');
  r.answer('take lights');
  await settle();
  assert.equal(oscLog(r).at(-1), 'osc out lights');
  r.answer('out lights');
  await done;
  await out;
});

test('On Out: All out sends what every folder owes and answers the failures; the session\'s end sends nothing', async () => {
  const B = { id: 'B', name: 'Close', mode: 'together' };
  const r = folderRig({ folders: [TOGETHER, B], cues: [osc('a', 'A'), osc('b', 'B')] });
  r.oscFails.add('out b');
  await r.fp.take(TOGETHER);
  await r.fp.take(B);
  assert.deepEqual(await r.fp.stopAll('all-out'), ['B, On Out was not sent: refused']);
  assert.deepEqual(oscLog(r).slice(2), ['osc out a', 'osc out b']);

  const ended = folderRig({ folders: [TOGETHER], cues: [osc('a', 'A')] });
  await ended.fp.take(TOGETHER);
  ended.session.dispose();
  assert.deepEqual(oscLog(ended), ['osc take a']);
});

test('On Out: a One-by-one folder sends it on its last press or Out, not when it steps on', async () => {
  const M = { id: 'M', name: 'Steps', mode: 'manual' };
  const r = folderRig({ folders: [M], cues: [osc('lights', 'M'), graphic('g1', 'M')] });
  await r.fp.step(M);
  await r.fp.step(M);
  assert.deepEqual(oscLog(r), ['osc take lights'], 'stepping on to the graphic sends no On Out');
  await r.fp.step(M);
  assert.deepEqual(oscLog(r), ['osc take lights', 'osc out lights'], 'the press that goes back to the top does');
  assert.equal(r.notes.at(-1), '✓ Steps: back to its first cue');
});

test('On Out: what a folder owes is kept for the tab, so an Out after a reload still sends it', async () => {
  let kept = {};
  const io = { oscSent: { load: () => kept, save: (sent) => (kept = sent) } };
  const before = folderRig({ folders: [TOGETHER], cues: [osc('lights', 'A')], io });
  await before.fp.take(TOGETHER);
  assert.deepEqual(kept, { A: ['lights'] });
  const after = folderRig({ folders: [TOGETHER], cues: [osc('lights', 'A')], io });
  await after.fp.out(TOGETHER);
  assert.deepEqual(oscLog(after), ['osc out lights']);
  assert.deepEqual(kept, {});
});

test('On Out: a folder owes its Out while its own debt stands, never a debt another folder holds (issue #3628)', async () => {
  const B = { id: 'B', name: 'Other', mode: 'together' };
  let kept = { A: ['lights'] };
  const io = { oscSent: { load: () => kept, save: (sent) => (kept = sent) } };
  // The lights were sent by A, then moved to B: B's Out has nothing to send, A's does.
  const r = folderRig({ folders: [TOGETHER, B], cues: [osc('lights', 'B')], io });
  assert.deepEqual([r.fp.owesOut('A'), r.fp.owesOut('B')], [true, false]);
  await r.fp.out(TOGETHER);
  assert.deepEqual(oscLog(r), ['osc out lights']);
  assert.equal(r.fp.owesOut('A'), false, 'sent once, owed no more');
});

test('On Out: Out while a One-by-one OSC Take is on its way sends its On Out as soon as it lands; a Take that may have left owes one', async () => {
  const M = { id: 'M', name: 'Steps', mode: 'manual' };
  const r = folderRig({ folders: [M], cues: [osc('lights', 'M'), graphic('g1', 'M')] });
  r.hold();
  const stepping = r.fp.step(M);
  await settle();
  const out = r.fp.out(M);
  await settle();
  r.answer('take lights');
  await settle();
  assert.equal(oscLog(r).at(-1), 'osc out lights');
  r.answer('out lights');
  await stepping;
  await out;
  assert.equal(r.folders().folderSteps.M, null, 'the folder stays at the top');

  const unsure = folderRig({ folders: [M], cues: [osc('lights', 'M')] });
  unsure.fp.oweOut(unsure.page.cues[0]);
  await unsure.fp.out(M);
  assert.deepEqual(oscLog(unsure), ['osc out lights']);
});

test('On Out: an OSC cue taken on its own owes its On Out to itself, sent by Out on it or by All out, once (owner request 2026-11-23)', async () => {
  let kept = {};
  const io = { oscSent: { load: () => kept, save: (sent) => (kept = sent) } };
  const r = folderRig({ folders: [TOGETHER], cues: [osc('lights', undefined), osc('plain', undefined, null), osc('member', 'A')], io });
  const [lights, plain, member] = r.page.cues;
  r.fp.oweOut(lights);
  r.fp.oweOut(plain);
  r.fp.oweOut(member);
  assert.deepEqual([...r.fp.owedOuts.get()].sort(), [['lights', true], ['member', true]], 'a cue with no On Out message owes nothing');
  assert.deepEqual(kept, { 'cue:lights': ['lights'], 'cue:member': ['member'] }, 'kept for the tab under the cue, not its All-together folder');
  assert.deepEqual(await r.fp.outCue(lights), { ok: true, note: '✓ LIGHTS: On Out OSC sent' });
  assert.deepEqual(oscLog(r), ['osc out lights']);
  assert.equal(await r.fp.outCue(lights), null, 'a second Out owes nothing');
  await r.fp.out(TOGETHER);
  assert.deepEqual(oscLog(r), ['osc out lights'], 'its folder\'s Out does not send what the cue owes itself');
  assert.deepEqual(await r.fp.stopAll('all-out'), []);
  assert.deepEqual(oscLog(r), ['osc out lights', 'osc out member'], 'All out does');
  assert.equal(r.fp.owedOuts.get().size, 0);
  assert.deepEqual(kept, {});
});

test('On Out: a One-by-one member taken on its own still owes its folder', async () => {
  const M = { id: 'M', name: 'Steps', mode: 'manual' };
  const r = folderRig({ folders: [M], cues: [osc('lights', 'M')] });
  r.fp.oweOut(r.page.cues[0]);
  assert.equal(await r.fp.outCue(r.page.cues[0]), null);
  await r.fp.out(M);
  assert.deepEqual(oscLog(r), ['osc out lights']);
});

test('On Out: a cue owes it once, to its folder rather than itself', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: [osc('lights', 'A')] });
  const [lights] = r.page.cues;
  r.fp.oweOut(lights);
  assert.equal(r.fp.owedOuts.get().get('lights'), true);
  await r.fp.take(TOGETHER);
  assert.equal(r.fp.owedOuts.get().get('lights'), false, 'the folder\'s Take takes the debt over');
  r.fp.oweOut(lights);
  assert.equal(r.fp.owedOuts.get().get('lights'), false, 'taken alone again, it still owes its folder');
  assert.equal(await r.fp.outCue(lights), null);
  await r.fp.out(TOGETHER);
  assert.deepEqual(oscLog(r).filter((l) => l.startsWith('osc out')), ['osc out lights'], 'sent once');
  assert.equal(r.fp.owedOuts.get().size, 0);
});

test('On Out: a lone OSC Take still on its way when All out comes sends its On Out as it lands', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: [osc('lights', undefined)] });
  const [lights] = r.page.cues;
  const since = r.fp.allOuts();
  assert.deepEqual(await r.fp.stopAll('all-out'), [], 'All out finds nothing owed yet');
  r.fp.oweOut(lights, since);
  await settle();
  assert.deepEqual(oscLog(r), ['osc out lights'], 'the lights come back');
  assert.equal(r.fp.owedOuts.get().size, 0, 'and nothing is left owed');
  // A Take that started after the All out owes as usual.
  r.fp.oweOut(lights, r.fp.allOuts());
  assert.equal(r.fp.owedOuts.get().get('lights'), true);
});

test('an All-together folder whose server cues all play on OBS waits on no CasparCG or vMix server', () => {
  const obsItem = { id: 'o', adapter: 'obs', kind: 'template', name: 'Lower third', layer: 0, obs: { scene: 'Game', source: 'Lower' } };
  const r = (ability) => rundown({ items: [obsItem, vt('vt', 60)], addressOf: (i) => (i.adapter === 'obs' ? 'Game / Lower' : address(i)), ability });
  assert.equal(togetherPlan([cue('o', 'o'), graphic('strap')], r({ state: 'server' })).ok, true);
  assert.equal(togetherPlan([cue('o', 'o')], r(null)).ok, true);
  // With a CasparCG cue in it, it waits as before, named by that cue.
  assert.equal(togetherPlan([cue('o', 'o'), cue('vt', 'vt')], r({ state: 'server' })).reason, 'VT plays on the playout server, and NoaCG Bridge is not connected.');
});

// ── Out or All out on another page ends a waiting folder (#4862, evidence/fix-4862.md) ────────────

const { canWait, createEndsBook, newEnds, readEnds, withEnds } = await import('../src/control/folderEnds.ts');
const { takeCueItems } = await import('../src/control/cueItems.ts');

const LATE = [graphic('strap', 'A'), { ...graphic('bug', 'A'), delayMs: 60_000 }];
const POOL = ['Hairline', 'Bug', 'One', 'Two'];
const ofPress = (of, id = 'p1') => ({ graphic: 'Two', msg: { t: 'stop', ends: { of, id } } });
const theirs = () => false;

/** One page of a published production over a server that keeps a revision per graphic, as
 *  `control_send_seq` does: a page is refused where another page moved the graphic since it last heard,
 *  an All out never. `seesUp`: whether the page has heard the graphic is on. */
function serverOf() {
  const rows = [];
  const revs = {};
  const on = {};
  const pages = [];
  const commit = (by, items) => {
    for (const { graphic: g, msg } of items) {
      const row = { graphic: g, msg, by };
      rows.push(row);
      revs[g] = rows.length;
      if (msg.t === 'cue') on[g] = msg.cue;
      for (const p of pages) if (p === by || p.hears) p.hear(row);
    }
  };
  const join = (r) => {
    const seen = {};
    const me = {
      r,
      hears: true,
      sent: {},
      hear: (row) => {
        seen[row.graphic] = rows.indexOf(row) + 1;
        r.fp.hear([row], () => row.by === me);
        if (row.msg.t === 'cue') r.live({ [row.graphic]: row.msg.cue ?? undefined });
      },
      readLog: () => rows.forEach((row) => me.hear(row)),
      send: async (items, allOut = false) => {
        for (const g of new Set(items.map((i) => i.graphic))) me.sent[g] = (me.sent[g] ?? 0) + 1;
        r.log.push(`rows ${items.map((i) => `${i.graphic}:${i.msg.t}`).join('+')}`);
        await settle();
        if (!allOut && items.some((i) => (revs[i.graphic] ?? 0) > (seen[i.graphic] ?? 0) && rows[revs[i.graphic] - 1].by !== me)) return { ok: false, note: 'Another screen changed it.', stale: true };
        commit(me, items);
        return { ok: true, ...NONE_LEFT };
      },
    };
    pages.push(me);
    r.page.others = { graphics: POOL, readLog: () => me.readLog(), sendsOf: (g) => me.sent[g] ?? 0 };
    r.page.send = (batches) => me.send(batches.flat());
    r.page.takeGraphic = async (c, label) => {
      r.log.push(`take ${c.id}`);
      const seenEnds = r.fp.seenEnds();
      const items = takeCueItems({ id: c.id, graphic: r.page.graphicOf(c), values: {} }).map((i) => (i.msg.t === 'cue' ? { ...i, msg: { ...i.msg, seen: seenEnds } } : i));
      const sent = await me.send(items);
      return sent.ok ? { ok: true, note: `✓ ${label}` } : sent;
    };
    return me;
  };
  return { rows, on, join, commit };
}
const NONE_LEFT = { skipped: [], superseded: [], pressedAgain: [] };

/** Two pages on one folder; `due()` lets A's waits end. */
function twoPages({ cues = LATE, folders = [TOGETHER], delay = 60_000 } = {}) {
  const server = serverOf();
  const waits = [];
  const io = { later: (ms, run) => { if (ms >= 1000) waits.push(run); return () => {}; } };
  const rigs = [0, 1].map(() => folderRig({ folders, cues: cues.map((c) => (c.delayMs ? { ...c, delayMs: delay } : c)), io }));
  const [a, b] = rigs.map((r) => server.join(r));
  const allOut = async (page) => {
    const up = Object.keys(server.on).filter((g) => page.r.liveCue()[g]);
    await page.r.fp.stopAll('all-out');
    const ending = page.r.fp.endAll(up);
    const items = [...withEnds(up.map((g) => clearCueItems(g)), ending?.ends ?? null), ...(ending?.graphics ?? []).map((g) => withEnds([clearCueItems(g)], { ...ending.ends, idle: true })[0])].flat();
    if (items.length) await page.send(items, true);
    return items;
  };
  return { server, a, b, allOut, due: async () => { waits.splice(0).forEach((run) => run()); await settle(); await settle(); } };
}
const { clearCueItems } = await import('../src/control/cueItems.ts');
const quiet = async () => { for (let i = 0; i < 6; i += 1) await settle(); };

for (const how of ['the folder\'s Out', 'All out', 'All out with nothing up yet']) {
  test(`#4862: ${how} on another page: the waiting graphic never airs, whether its page heard the press or not`, async () => {
    for (const hears of [true, false]) {
      const nothingUp = how.endsWith('yet');
      const w = twoPages({ cues: nothingUp ? LATE.map((c) => ({ ...c, delayMs: 60_000 })) : LATE });
      const take = w.a.r.fp.take(TOGETHER);
      await quiet();
      assert.equal(w.server.on.Hairline, nothingUp ? undefined : 'strap');
      w.a.hears = hears;
      if (how.startsWith('All')) await w.allOut(w.b);
      else await w.b.r.fp.out(TOGETHER);
      await quiet();
      assert.equal(w.a.r.fp.running('A'), !hears, 'a page that heard it lets the folder go at once');
      await w.due();
      await take;
      await quiet();
      assert.equal(w.server.on.Bug ?? null, null, `hears: ${hears}`);
      assert.equal(w.server.on.Hairline ?? null, null);
      if (hears) {
        assert.ok(!w.a.r.log.includes('take bug'));
        assert.match(w.a.r.notes.at(-1), /Opening: another screen took it off, so .*BUG (was|were) not sent\./);
        assert.deepEqual(w.a.r.folders().takeMisses, {}, 'no miss is kept');
      }
    }
  });
}

test('#4862: a new Take of the folder right after the Out airs, on either page, and a replay of the old press never ends it', async () => {
  for (const who of ['a', 'b']) {
    const w = twoPages();
    const first = w.a.r.fp.take(TOGETHER);
    await quiet();
    await w.b.r.fp.out(TOGETHER);
    await quiet();
    const press = w.server.rows.find((row) => readEnds(row.msg));
    const again = w[who].r.fp.take(TOGETHER);
    await quiet();
    w[who].r.fp.hear([press], theirs);
    assert.equal(w[who].r.fp.running('A'), true, 'a replay ends nothing');
    await w.due();
    await Promise.all([first, again]);
    assert.deepEqual([w.server.on.Hairline, w.server.on.Bug], ['strap', 'bug'], who);
  }
});

test('#4862: a new Take between two All outs, by a page that no longer hears the log: its waiting graphic never airs', async () => {
  const w = twoPages();
  const first = w.a.r.fp.take(TOGETHER);
  await quiet();
  await w.allOut(w.b);
  await quiet();
  const second = w.a.r.fp.take(TOGETHER);
  await quiet();
  assert.equal(w.server.on.Hairline, 'strap');
  w.a.hears = false;
  await w.allOut(w.b);
  await quiet();
  await w.due();
  await Promise.all([first, second]);
  assert.deepEqual([w.server.on.Hairline ?? null, w.server.on.Bug ?? null], [null, null]);
});

test('#4862: a Take pressed while an old member\'s send is still out starts at once, and the old run ending does not end it', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: LATE.map((c) => ({ ...c, delayMs: 0 })) });
  r.hold();
  const old = r.fp.take(TOGETHER);
  await settle();
  r.fp.hear([ofPress('A')], theirs);
  assert.equal(r.fp.running('A'), false);
  const fresh = r.fp.take(TOGETHER);
  await settle();
  assert.equal(r.calls.length, 4, 'both members go again');
  r.calls[0].resolve(); r.calls[1].resolve();
  await old;
  assert.equal(r.fp.running('A'), true, 'the new run is still sending');
  assert.ok(!r.log.some((l) => l.startsWith('send')), 'what was sent is not taken back here');
  r.calls[2].resolve(); r.calls[3].resolve();
  await fresh;
  assert.equal(r.fp.running('A'), false);
});

test('#4862: the second server clip and a waiting device cue are not sent; a folder of device cues only is told through a graphic to spare', async () => {
  const lights = { id: 'osc', source: 'control', sourceId: 'osc', label: 'LIGHTS', values: {}, folderId: 'A', delayMs: 60_000, control: { kind: 'osc' } };
  const r = folderRig({ folders: [TOGETHER], cues: [cue('vt', 'vt', 'A'), cue('bed', 'bed', 'A')] });
  r.hold();
  const run = r.fp.take(TOGETHER);
  await settle();
  r.fp.hear([ofPress('all')], theirs);
  r.answer('take vt');
  await run;
  assert.deepEqual(r.log.filter((l) => l.startsWith('server')), ['server take vt "Take of VT" at 5001'], 'the second is not sent and the first not taken back');
  const w = twoPages({ cues: [lights] });
  void w.a.r.fp.take(TOGETHER);
  await quiet();
  await w.b.r.fp.out(TOGETHER);
  await quiet();
  assert.deepEqual(w.server.rows.map((row) => [row.graphic, row.msg.t, row.msg.ends?.idle]), [['Hairline', 'stop', true], ['Hairline', 'cue', true]]);
  assert.equal(w.a.r.fp.running('A'), false);
  await w.due();
  assert.ok(!w.a.r.log.some((l) => l.startsWith('osc take')));
});

test('#4862: the Out of one cue, or of another folder, ends nothing; One-by-one is never ended', async () => {
  const other = { id: 'B', name: 'Other', mode: 'together' };
  const w = twoPages({ folders: [TOGETHER, other], cues: [...LATE, { ...graphic('g1', 'B') }, { ...graphic('g2', 'B'), delayMs: 60_000 }] });
  const run = w.a.r.fp.take(TOGETHER);
  await quiet();
  await w.b.send(clearCueItems('Hairline'));
  await w.b.r.fp.out(other);
  await w.due();
  await run;
  assert.equal(w.server.on.Bug, 'bug');
  const steps = { id: 'M', name: 'Steps', mode: 'manual' };
  const r = folderRig({ folders: [steps], cues: [graphic('g1', 'M')] });
  r.hold();
  const step = r.fp.step(steps);
  await settle();
  r.fp.hear([ofPress('all')], theirs);
  assert.equal(r.fp.running('M'), true);
  r.answer('graphic');
  await step;
});

test('#4862: a member that airs just as the folder\'s Out is pressed goes off; a new Take, another cue, or this page\'s own press stays', async () => {
  // `meanwhile` runs after B pressed and before its `stop` of Bug lands.
  const race = async (meanwhile) => {
    const w = twoPages();
    void w.a.r.fp.take(TOGETHER);
    await quiet();
    w.b.hears = false;
    await w.server.commit(w.a, meanwhile(w));
    await w.b.r.fp.out(TOGETHER);
    await quiet();
    return w.server.on.Bug;
  };
  const taken = (id, seen) => takeCueItems({ id, graphic: 'Bug', values: {} }).map((i) => (i.msg.t === 'cue' ? { ...i, msg: { ...i.msg, ...(seen ? { seen } : {}) } } : i));
  assert.equal(await race(() => taken('bug')), null, 'the old member goes off');
  assert.equal(await race(() => taken('bug', ['an-older-press'])), null, 'also when its page knew of another press');
  assert.equal(await race(() => taken('someone-else')), 'someone-else', 'a cue outside the folder stays');
  // A Take that knew of this very press: its id is minted at the press, so it is read off the book.
  const w = twoPages();
  void w.a.r.fp.take(TOGETHER);
  await quiet();
  w.b.hears = false;
  w.server.commit(w.a, taken('old'));
  w.b.readLog = () => {
    w.server.commit(w.a, taken('bug', [...w.b.r.fp.seenEnds()]));
    w.server.rows.forEach((row) => w.b.hear(row));
  };
  await w.b.r.fp.out(TOGETHER);
  assert.equal(w.server.on.Bug, 'bug', 'a new Take stays');
  assert.deepEqual(w.b.r.notes.at(-1), '✓ Out: Opening');
  const own = twoPages();
  void own.a.r.fp.take(TOGETHER);
  await quiet();
  own.b.hears = false;
  own.server.commit(own.a, taken('bug'));
  const read = own.b.readLog;
  own.b.readLog = () => { read(); void own.b.send(taken('bug')); };
  await own.b.r.fp.out(TOGETHER);
  await quiet();
  assert.equal(own.server.on.Bug, 'bug', 'this page took it again meanwhile');
});

test('#4862: a graphic that is up under somebody else\'s cue is left on, and the waiting member of the same graphic is still not sent', async () => {
  const w = twoPages();
  w.server.commit(w.b, takeCueItems({ id: 'foreign', graphic: 'Bug', values: {} }));
  const run = w.a.r.fp.take(TOGETHER);
  await quiet();
  await w.b.r.fp.out(TOGETHER);
  await w.due();
  await run;
  assert.equal(w.server.on.Bug, 'foreign');
  assert.ok(!w.a.r.log.includes('take bug'));
});

test('#4862: without the cloud the folder\'s Out still says what it took off, and a failure to tell the other pages comes after', async () => {
  const w = twoPages();
  const run = w.a.r.fp.take(TOGETHER);
  await w.due();
  await run;
  await w.b.send(clearCueItems('Bug'));
  const { send } = w.b;
  let answer;
  w.b.r.page.send = (batches) => (batches.flat().some((i) => i.msg.ends?.idle) ? new Promise((resolve) => { answer = resolve; }) : send(batches.flat()));
  await w.b.r.fp.out(TOGETHER);
  assert.equal(w.b.r.notes.at(-1), '✓ Out: Opening');
  // Its waiting graphic's, then the message through one to spare.
  for (let i = 0; i < 2; i += 1) {
    answer({ ok: false, note: 'It was given up.' });
    await quiet();
  }
  assert.equal(w.b.r.notes.at(-1), 'Out: Opening did not take all of it off. It was given up.');
});

test('#4862: reading the show anew ends a waiting All-together run, with the reason', async () => {
  const w = twoPages();
  const run = w.a.r.fp.take(TOGETHER);
  await quiet();
  w.a.r.fp.endWaiting('this page read the show again');
  await run;
  assert.match(w.a.r.notes.at(-1), /this page read the show again, so BUG was not sent/);
});

test('#4862: what All out adds: nothing without a folder that can wait, nothing unpublished, and only the message when pressed again at once', () => {
  const plain = folderRig({ folders: [TOGETHER], cues: LATE.map((c) => ({ ...c, delayMs: 0 })) });
  plain.page.others = { graphics: POOL, readLog() {}, sendsOf: () => 0 };
  assert.equal(plain.fp.endAll([]), null);
  const r = folderRig({ folders: [TOGETHER], cues: LATE });
  assert.equal(r.fp.endAll([]), null, 'not published');
  r.page.others = plain.page.others;
  const first = r.fp.endAll(['Hairline']);
  assert.deepEqual([first.graphics, first.ends.of], [['Bug'], 'all']);
  assert.deepEqual(r.fp.endAll(['Hairline']).graphics, []);
  assert.deepEqual(r.fp.endAll([]).graphics, ['Hairline'], 'one graphic carries it');
  r.fp.endAll(['Hairline']).missed();
  assert.deepEqual(r.fp.endAll(['Hairline']).graphics, ['Bug'], 'the last one did not arrive');
  r.setClock(5000 + 1999);
  assert.deepEqual(r.fp.endAll(['Hairline']).graphics, [], 'still at once');
  r.fp.hear([{ graphic: 'One', msg: { t: 'cue', cue: 'x' } }], theirs);
  assert.deepEqual(r.fp.endAll(['Hairline']).graphics, ['Bug'], 'a Take came between');
  r.setClock(5000 + 1999 + 2000);
  assert.deepEqual(r.fp.endAll(['Hairline']).graphics, ['Bug']);
  assert.equal(canWait({ id: 'x', name: 'x', mode: 'together' }, [cue('vt', 'vt'), graphic('g1')]), true, 'a clip goes first');
  assert.equal(canWait({ id: 'x', name: 'x', mode: 'manual' }, LATE), false);
});

test('#4862: a Take names the last eight ending presses its page heard or made', () => {
  const book = createEndsBook();
  const mine = newEnds('A');
  book.made(mine);
  for (let i = 0; i < 9; i += 1) book.hear([ofPress('all', `h${i}`), ofPress('all', `h${i}`)], theirs);
  assert.deepEqual(book.seen(), ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7', 'h8']);
  assert.deepEqual(book.hear([ofPress('A', 'own')], () => true), []);
  assert.equal(readEnds({ t: 'stop', ends: 'junk' }), null);
});

test('#4862: a member whose own wait ended more than 4 s late is not sent; one behind a slow device still is', async () => {
  let wall = 0;
  const sent = [];
  const send = (late) => ({
    server: async () => ({ ok: true, note: '' }), graphic: async (g) => (sent.push(g.cue.id), { ok: true, note: '' }), control: async (c) => (sent.push(c.cue.id), (wall += 9000), { ok: true, note: '' }),
    off: async () => {}, stopped: () => false, now: () => 0, wall: () => wall, wait: async (ms) => void (wall += ms + late),
  });
  const g = { ...graphic('g1'), delayMs: 1000 };
  const osc = (id) => ({ cue: { id, source: 'control', sourceId: id, label: id.toUpperCase(), values: {} } });
  const plan = (controls) => ({ server: [], graphics: [{ cue: g, graphic: 'One', layer: 1 }], controls });
  let results = await runTogether(plan([]), send(4001));
  assert.deepEqual(sent, []);
  assert.deepEqual(results.map((m) => [m.ok, m.sent, m.note]), [[false, false, 'G1 was not sent: its time passed while this computer slept.']]);
  results = await runTogether({ server: [], graphics: [], controls: [osc('o1'), osc('o2')] }, send(0));
  assert.deepEqual(sent, ['o1', 'o2'], 'nine seconds behind the first is not late');
  assert.equal(results.every((m) => m.ok), true);
});

// ── A FOLDER'S OUT AND A CLIP WITH NO MARK (docs/work-specs/live-publishing/evidence/fix-4919.md) ──

const WITH_CLIP = () => [cue('vt', 'vt', 'A'), graphic('strap', 'A')];
/** One reading of channel 2, as the page folds it. */
const readBy = (r, session, ...slots) => r.owns((ownership) => applyReading({ ownership, timing: {} }, { session, slots: slots.map((s) => ({ producer: 'video', paused: false, loop: false, generation: 0, ...s })) }, { channel: 2, now: 9000, cues: r.page.cues, items: r.page.items, slotOf: (i) => slot(i.channel, i.layer) }).ownership);
/** A Take of the cue that left the page for 2-10 and is still out; `end` answers it. */
const takeOut = (r, c, at = slot(2, 10)) => {
  const take = r.outTakes.begin(c, r.page.itemOf(c));
  if (at) r.outTakes.mayLeave(take, at, {});
  return { take, unsure: () => r.outTakes.end(take, { ok: false, uncertain: true }), leave: (to) => r.outTakes.mayLeave(take, to, {}) };
};
const outs = (r) => r.log.filter((l) => l.startsWith('server out'));

test('a folder\'s Out reaches a clip whose Take got no answer in time, also where another cue is marked', async () => {
  for (const marked of [null, 'elsewhere', 'inside']) {
    const cues = [...WITH_CLIP(), cue('z', 'bed', marked === 'inside' ? 'A' : undefined)];
    const r = folderRig({ folders: [TOGETHER], cues });
    if (marked) r.up('z', 'bed');
    r.live({ Hairline: 'strap' });
    takeOut(r, cues[0]).unsure();
    if (marked === 'inside') r.hold();
    const out = r.fp.out(TOGETHER);
    if (marked === 'inside') {
      // The Bridge refuses the marked one's Out while the other's Take has no answer.
      await settle();
      r.answer('server out z', { ok: false, gone: true, unheld: true, note: 'Another Take on 2-10 has no answer yet.', accepted: [] });
      await settle();
      r.answer('send Out');
      await settle();
      r.answer('server out vt');
    }
    await out;
    assert.deepEqual(outs(r), [...(marked === 'inside' ? ['server out z "Out of Z"'] : []), 'server out vt "Out of VT" to 2-10'], String(marked));
    assert.equal(r.notes.at(-1), '✓ Out: Opening');
  }
});

test('a clip marked on one slot, with a Take not confirmed on another, gets an Out on each', async () => {
  const cues = WITH_CLIP();
  const r = folderRig({ folders: [TOGETHER], cues });
  r.up('vt', 'vt', slot(2, 30));
  takeOut(r, cues[0]).unsure();
  await r.fp.out(TOGETHER);
  assert.deepEqual(outs(r), ['server out vt "Out of VT"', 'server out vt "Out of VT" to 2-10']);
});

test('the Out behind a Take still out does not hold up the graphics, waits for one that has not left the page, and its failure is said', async () => {
  const cues = WITH_CLIP();
  for (const at of [slot(2, 10), null]) {
    const r = folderRig({ folders: [TOGETHER], cues });
    r.live({ Hairline: 'strap' });
    const t = takeOut(r, cues[0], at);
    r.hold();
    const out = r.fp.out(TOGETHER);
    await settle();
    r.answer('send Out Hairline');
    await settle();
    assert.deepEqual(r.liveCue(), {});
    assert.equal(r.notes.at(-1), 'Out: Opening. Waiting for its Take to end.');
    assert.equal(outs(r).length, at ? 1 : 0);
    if (!at) {
      t.leave(slot(2, 20));
      t.unsure();
      await settle();
      assert.deepEqual(outs(r), ['server out vt "Out of VT" to 2-20']);
    }
    r.answer('server out vt', { ok: false, note: 'VT did not answer.', accepted: [] });
    await out;
    assert.equal(r.notes.at(-1), 'Out: Opening did not take all of it off. VT did not answer.');
  }
});

test('a refusal because another clip is there is a ✓, and a ✓ after the wait never covers a later note', async () => {
  const cues = WITH_CLIP();
  for (const later of [false, true]) {
    const r = folderRig({ folders: [TOGETHER], cues });
    takeOut(r, cues[0]).unsure();
    r.hold();
    const out = r.fp.out(TOGETHER);
    await settle();
    if (later) r.notes.push('✓ Take: OTHER');
    r.answer('server out vt', { ok: false, gone: true, unheld: true, note: 'Another clip is on 2-10 now.', accepted: [] });
    await out;
    assert.equal(r.notes.at(-1), later ? '✓ Take: OTHER' : '✓ Out: Opening');
  }
});

test('a cue taken again after the press, or All out, drops the Out that waited for its older Take', async () => {
  for (const press of ['take', 'all-out']) {
    const cues = [cue('bed', 'bed', 'A'), ...WITH_CLIP()];
    const r = folderRig({ folders: [TOGETHER], cues });
    r.up('bed', 'bed', slot(2, 30));
    takeOut(r, cues[1]).unsure();
    r.hold();
    const out = r.fp.out(TOGETHER);
    await settle();
    if (press === 'take') takeOut(r, cues[1]);
    else r.outTakes.stop();
    r.answer('server out bed');
    await out;
    assert.deepEqual(outs(r), ['server out bed "Out of BED"'], press);
  }
});

test('two Takes not confirmed on one slot, or one beside a template marked there, each get an Out', async () => {
  const cues = [...WITH_CLIP(), cue('b', 'b', 'A')];
  const two = folderRig({ folders: [TOGETHER], cues, items: [vt('vt', 10), vt('b', 10)] });
  takeOut(two, cues[0]).unsure();
  takeOut(two, cues[2]);
  two.hold();
  const out = two.fp.out(TOGETHER);
  await settle();
  two.answer('server out vt', { ok: false, gone: true, unheld: true, note: 'Another clip is on 2-10 now.', accepted: [] });
  two.answer('server out b');
  await out;
  assert.deepEqual(outs(two), ['server out vt "Out of VT" to 2-10', 'server out b "Out of B" to 2-10']);
  const beside = folderRig({ folders: [TOGETHER], cues, items: [vt('vt', 10), vt('b', 10, { kind: 'template' })] });
  beside.up('b', 'b');
  takeOut(beside, cues[0]).unsure();
  await beside.fp.out(TOGETHER);
  assert.deepEqual(outs(beside), ['server out b "Out of B"', 'server out vt "Out of VT" to 2-10']);
});

test('a Take already taken off by this press, refused while its Out waited, or on vMix gets no Out of its own', async () => {
  const cues = WITH_CLIP();
  const marked = folderRig({ folders: [TOGETHER], cues });
  marked.up('vt', 'vt');
  takeOut(marked, cues[0]);
  await marked.fp.out(TOGETHER);
  assert.deepEqual(outs(marked), ['server out vt "Out of VT"']);
  const refused = folderRig({ folders: [TOGETHER], cues });
  const t = takeOut(refused, cues[0], null);
  const out = refused.fp.out(TOGETHER);
  await settle();
  t.leave(slot(2, 20));
  refused.outTakes.end(t.take, { ok: false });
  await out;
  assert.deepEqual([outs(refused), refused.notes.at(-1)], [[], '✓ Out: Opening']);
  const vmix = folderRig({ folders: [TOGETHER], cues, items: [vt('vt', 10, { adapter: 'vmix' })] });
  takeOut(vmix, cues[0], null);
  await vmix.fp.out(TOGETHER);
  assert.deepEqual([outs(vmix), vmix.notes], [[], ['✓ Out: Opening']]);
});

test('the Take a folder is sending is taken back by its own run alone; one made of the cue by itself, or left by a run another page ended, is not', async () => {
  const cues = [cue('bed', 'bed', 'A'), ...WITH_CLIP()];
  // The run waits for BED. VT was taken by itself before.
  const r = folderRig({ folders: [TOGETHER], cues });
  r.hold();
  const run = r.fp.take(TOGETHER);
  await settle();
  takeOut(r, cues[0], slot(2, 30));
  takeOut(r, cues[1]);
  const out = r.fp.out(TOGETHER);
  await settle();
  assert.deepEqual(outs(r), ['server out vt "Out of VT" to 2-10']);
  r.answer('take bed');
  await settle();
  r.answer('out vt');
  r.answer('out bed');
  await Promise.all([run, out]);
  assert.equal(outs(r).length, 2, 'one Out for each');
  // Another page's Out ended the run: it takes nothing back.
  const e = folderRig({ folders: [TOGETHER], cues });
  e.hold();
  const ended = e.fp.take(TOGETHER);
  await settle();
  takeOut(e, cues[0], slot(2, 30));
  e.fp.endWaiting('it was taken off');
  const after = e.fp.out(TOGETHER);
  await settle();
  assert.deepEqual(outs(e), ['server out bed "Out of BED" to 2-30']);
  e.answer('out bed');
  e.answer('take bed');
  await Promise.all([ended, after]);
});

test('a clip the page cannot name after a Bridge restart is said and not stopped', async () => {
  const STAYS = 'Out: Opening did not take all of it off. VT is still on 2-10, and this page cannot tell who put it there. All out takes it off.';
  const cues = [...WITH_CLIP(), cue('other', 'vt2')];
  const items = [vt('vt', 20), vt('vt2', 20)];
  const rig = async (session, ...slots) => {
    const r = folderRig({ folders: [TOGETHER], cues, items });
    r.live({ Hairline: 'strap' });
    r.owns((o) => ({ ...o, onAir: { vt: { cueId: 'vt', slot: slot(2, 10), instance: 's1.1' } } }));
    readBy(r, session, ...slots);
    await r.fp.out(TOGETHER);
    return r;
  };
  const restarted = await rig('s2', { layer: 10, file: 'VT' });
  assert.deepEqual([outs(restarted), restarted.notes.at(-1)], [[], STAYS]);
  const retaken = await rig('s1', { layer: 10, file: 'VT' });
  assert.equal(retaken.notes.at(-1), STAYS, 'the same file, put there by another computer');
  for (const [why, session, s] of [['another file', 's2', { layer: 10, file: 'B' }], ['another cue marked', 's2', { layer: 10, file: 'VT2', instance: 's2.1', cueId: 'other' }], ['another slot', 's2', { layer: 40, file: 'VT' }]]) {
    assert.equal((await rig(session, s)).notes.at(-1), '✓ Out: Opening', why);
  }
});

test('a Play-through folder a Bridge restart stopped is said by the file of it that is on', async () => {
  const cues = [cue('a', 'a', 'T'), cue('b', 'b', 'T')];
  const items = [vt('a', 10), vt('b', 10, { layer: 40 })];
  for (const [file, note] of [['B', 'Out: Opening did not take all of it off. B is still on 2-10, and this page cannot tell who put it there. All out takes it off.'], ['C', '✓ Out: Opening']]) {
    const r = folderRig({ folders: [through()], cues, items });
    r.owns((o) => ({ ...o, unidentified: [{ slot: slot(2, 10), producer: 'video', file, sequenceStopped: true, cueId: 'a' }] }));
    await r.fp.out(through());
    assert.deepEqual([outs(r), r.notes.at(-1)], [[], note]);
  }
});

test('#4878: a folder\'s Out and a step\'s Outs name their cues, and the step\'s Take keeps the number of its press', async () => {
  const r = folderRig({ folders: [MANUAL], cues: manualCues });
  const said = [];
  let press = 0;
  r.page.pressed = () => (press += 1);
  r.page.outOf = (ids, at) => said.push([[...ids], at]);
  const take = r.page.takeCue;
  r.page.takeCue = (c, at) => (said.push([c.id, at]), take(c));
  r.live({ One: 'g1' });
  await r.fp.step(MANUAL);
  assert.deepEqual(said.splice(0), [[['g1'], 1], ['g2', 1]]);
  await r.fp.out(MANUAL);
  assert.deepEqual(said, [[manualCues.filter((c) => c.folderId === MANUAL.id).map((c) => c.id), 2]]);
});

test('#4878: an All-together folder gives its members the number of its press, and says nothing of one a later press took the place of', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: LATE.map((c) => ({ ...c, delayMs: 0 })) });
  const given = [];
  r.page.pressed = () => 5;
  const take = r.page.takeGraphic;
  r.page.takeGraphic = (c, label, press) => (given.push(press), c.id === 'bug' ? Promise.resolve({ ok: false, note: 'A later press replaced it.', replaced: true }) : take(c, label));
  await r.fp.take(TOGETHER);
  assert.deepEqual(given, [5, 5]);
  assert.deepEqual([r.folders().takeMisses, r.notes.at(-1)], [{}, '✓ Take: Opening, 1 of 1 on air']);
});

test('On Out from a cue\'s own button: also what a folder owes for it, and only that cue\'s (dashboard-pages/clip-rules.md C4)', async () => {
  const M = { id: 'M', name: 'Steps', mode: 'manual' };
  const r = folderRig({ folders: [M], cues: [osc('lights', 'M'), osc('smoke', 'M')] });
  const [lights, smoke] = r.page.cues;
  r.fp.oweOut(lights);
  r.fp.oweOut(smoke);
  assert.deepEqual(await r.fp.outOwed(lights), { ok: true, note: '✓ LIGHTS: On Out OSC sent' });
  assert.equal(await r.fp.outOwed(lights), null);
  await r.fp.out(M);
  assert.deepEqual(oscLog(r), ['osc out lights', 'osc out smoke']);
});

test('On Out that surely was not sent stays owed; one with no answer does not', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: [osc('lights', undefined)] });
  const [lights] = r.page.cues;
  let answer = { ok: false, note: 'No Bridge.' };
  r.page.controlOut = async () => answer;
  r.fp.oweOut(lights);
  assert.deepEqual(await r.fp.outOwed(lights), { ok: false, note: 'No Bridge.' });
  assert.equal(r.fp.owedOuts.get().get('lights'), true, 'the lights still wait for it');
  assert.deepEqual(await r.fp.stopAll('all-out'), ['No Bridge.']);
  assert.equal(r.fp.owedOuts.get().get('lights'), true, 'nor does All out lose it');
  answer = { ok: false, uncertain: true, note: 'No answer.' };
  assert.deepEqual(await r.fp.outCue(lights), { ok: false, note: 'No answer.' });
  assert.equal(r.fp.owedOuts.get().size, 0);
});

test('On Out refused after an All out or an Out that came while its Send was on its way stays owed', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: [osc('lights', undefined)] });
  const [lights] = r.page.cues;
  r.page.controlOut = async () => ({ ok: false, note: 'No Bridge.' });
  const since = r.fp.allOuts();
  await r.fp.stopAll('all-out');
  r.fp.oweOut(lights, since);
  await settle();
  assert.equal(r.fp.owedOuts.get().get('lights'), true);
  // The same for a cue of a folder whose Take is on its way.
  const f = folderRig({ folders: [TOGETHER], cues: [osc('red', TOGETHER.id), osc('smoke', TOGETHER.id)] });
  f.hold();
  const take = f.fp.take(TOGETHER);
  await settle();
  void f.fp.out(TOGETHER);
  f.page.controlOut = async () => ({ ok: false, note: 'No Bridge.' });
  f.answer('take red');
  await take;
  assert.deepEqual([...f.fp.owedOuts.get()], [['red', false]], 'the folder owes it');
});

// ── A folder's Take that may be on air with no mark (#5078) ───────────────────────────────────────

const maybe = (cue) => ({ cue, refused: false });
const inDoubtRig = (owed, { folder = TOGETHER, cues = [graphic('strap', 'A'), graphic('bug', 'A')], ...rest } = {}) => {
  const r = folderRig({ folders: [folder], cues, ...rest });
  r.page.owedTakes = () => owed;
  return r;
};
const sends = (r) => r.log.filter((l) => l.startsWith('send '));

test('#5078: a folder\'s Out also takes off the graphics whose Take may be on air, each in a send of its own', async () => {
  const r = inDoubtRig({ Bug: maybe('bug') });
  r.live({ Hairline: 'strap' });
  r.hold();
  const done = r.fp.out(TOGETHER);
  assert.deepEqual(sends(r), ['send Out Bug', 'send Out Hairline'], 'both leave at the press');
  // The one known to be up is said at once, while the other's Out still waits for the connection.
  r.answer('send Out Hairline');
  await quiet();
  assert.deepEqual(r.notes, ['Out: Opening. Waiting for the answer about BUG.']);
  r.answer('send Out Bug');
  await done;
  assert.equal(r.notes.at(-1), '✓ Out: Opening');
  // Refused, because another screen took it again: said, and the other went off all the same.
  const refused = inDoubtRig({ Bug: maybe('bug') });
  refused.live({ Hairline: 'strap' });
  refused.hold();
  const out = refused.fp.out(TOGETHER);
  refused.answer('send Out Bug', { ok: false, stale: true, note: 'Another screen changed Bug.' });
  refused.answer('send Out Hairline');
  await out;
  assert.deepEqual(refused.liveCue(), {});
  assert.equal(refused.notes.at(-1), 'Out: Opening did not take all of it off. Another screen changed Bug.');
});

test('#5078: the Out of a graphic in doubt leaves at the press, before any clip of the folder answers', async () => {
  const r = inDoubtRig({ Bug: maybe('bug') }, { cues: togetherCues });
  r.up('vt', 'vt');
  r.hold();
  const done = r.fp.out(TOGETHER);
  assert.deepEqual(r.log, ['send Out Bug', 'server out vt "Out of VT"']);
  r.answer('out vt');
  r.answer('send Out Bug');
  await done;
});

test('#5078: a folder leaves a graphic whose newest Take in doubt, or whose mark, is a cue outside it', async () => {
  const outside = inDoubtRig({ Bug: maybe('someone-else') });
  outside.live({ Hairline: 'strap' });
  await outside.fp.out(TOGETHER);
  assert.deepEqual(sends(outside), ['send Out Hairline']);
  assert.deepEqual(outside.notes, ['✓ Out: Opening']);
  // Marked with another cue: its own Take may still be up, so there is no tick over it.
  const marked = inDoubtRig({ Bug: maybe('bug') });
  marked.live({ Hairline: 'strap', Bug: 'foreign' });
  await marked.fp.out(TOGETHER);
  assert.deepEqual(sends(marked), ['send Out Hairline']);
  assert.match(marked.notes.at(-1), /^Out: Opening did not take all of it off\. BUG may be on air\. .*another cue is on Bug now\.$/);
  // Marked with another cue of the same folder: its mark takes the graphic off, once.
  const two = [graphic('strap', 'A'), { ...graphic('strap', 'A'), id: 'strap2', label: 'STRAP 2' }];
  const same = inDoubtRig({ Hairline: maybe('strap2') }, { cues: two });
  same.live({ Hairline: 'strap' });
  await same.fp.out(TOGETHER);
  assert.deepEqual(sends(same), ['send Out Hairline']);
  assert.deepEqual(same.notes, ['✓ Out: Opening']);
});

test('#5078: a One-by-one folder\'s Out takes the graphic in doubt off too, and starts again from the top', async () => {
  const steps = { id: 'A', name: 'Steps', mode: 'manual' };
  const r = inDoubtRig({ Bug: maybe('bug') }, { folder: steps });
  r.session.apply((p) => ({ ...p, folders: { ...p.folders, folderSteps: { A: 'strap' } } }));
  await r.fp.out(steps);
  assert.deepEqual(sends(r), ['send Out Bug']);
  assert.deepEqual(r.folders().folderSteps, { A: null });
});

test('#5078: a folder that can have members waiting sends one Out per graphic, and leaves a newer Take of another page on air', async () => {
  const airs = (id) => takeCueItems({ id, graphic: 'Bug', values: {} });
  for (const again of [null, 'bug', 'someone-else']) {
    const w = twoPages();
    // A's Take of BUG landed, its answer was lost and A hears nothing.
    w.a.hears = false;
    w.server.commit(w.a, airs('bug'));
    w.a.r.live({ Bug: undefined });
    w.a.r.page.owedTakes = () => ({ Bug: maybe('bug') });
    if (again) w.server.commit(w.b, airs(again));
    await w.a.r.fp.out(TOGETHER);
    await quiet();
    assert.equal(w.server.on.Bug, again, again ? 'the newer Take stays' : 'it goes off');
    assert.equal(w.a.r.log.filter((l) => l.startsWith('rows Bug:')).length, 1, 'never sent twice, nor tried again');
    assert.ok(w.server.rows.some((row) => row.msg.ends?.of === 'A'), 'the other pages still hear that the folder is over');
    assert.match(w.a.r.notes.at(-1), again ? /did not take all of it off\. Another screen changed it\./ : /^✓ Out: Opening$/);
  }
});

test('#5078: the folder is over on the other pages too when the graphic in doubt is the only one there is', async () => {
  const w = twoPages({ cues: [{ ...graphic('bug', 'A'), delayMs: 60_000 }] });
  for (const page of [w.a, w.b]) page.r.page.others.graphics = ['Bug'];
  const waits = w.b.r.fp.take(TOGETHER);
  await quiet();
  // A's own Take of BUG landed without an answer, and A has not heard it.
  w.a.hears = false;
  w.server.commit(w.a, takeCueItems({ id: 'bug', graphic: 'Bug', values: {} }));
  w.a.r.live({ Bug: undefined });
  w.a.r.page.owedTakes = () => ({ Bug: maybe('bug') });
  await w.a.r.fp.out(TOGETHER);
  await quiet();
  await w.due();
  await waits;
  assert.equal(w.server.on.Bug, null, 'the Take that waited on the other page is not sent after the Out');
});

test('#5078: a graphic whose Out was refused is not sent a second one when its newer Take is marked behind a slow clip', async () => {
  const r = inDoubtRig({ Bug: maybe('bug') }, { cues: togetherCues });
  r.up('vt', 'vt');
  r.hold();
  const done = r.fp.out(TOGETHER);
  r.answer('send Out Bug', { ok: false, stale: true, note: 'Another screen changed Bug.' });
  await quiet();
  r.live({ Bug: 'bug' });
  r.answer('out vt');
  await quiet();
  assert.deepEqual(sends(r), ['send Out Bug']);
  await done;
  assert.deepEqual(r.liveCue(), { Bug: 'bug' });
});

test('#5078: a Take the server refused is not said to be maybe on air', async () => {
  const r = inDoubtRig({ Bug: { cue: 'bug', refused: true } });
  r.live({ Hairline: 'strap', Bug: 'foreign' });
  await r.fp.out(TOGETHER);
  assert.deepEqual(r.notes, ['✓ Out: Opening']);
});

test('#5078: All out that ended a waiting Out without clearing its graphic leaves it said', async () => {
  const r = inDoubtRig({ Bug: maybe('bug') });
  r.live({ Hairline: 'strap' });
  r.hold();
  const out = r.fp.out(TOGETHER);
  r.answer('send Out Hairline');
  await quiet();
  void r.fp.stopAll('all-out');
  r.answer('send Out Bug', { ok: false, note: 'Out may not have reached the screens. Send it again.' });
  await out;
  assert.equal(r.notes.at(-1), 'Out: Opening did not take all of it off. Out may not have reached the screens. Send it again.');
});

test('#5078: an Out replaced by a second one, or whose graphic All out cleared, while it waits says nothing', async () => {
  for (const next of ['out', 'all out']) {
    const r = inDoubtRig({ Bug: maybe('bug') });
    r.hold();
    const first = r.fp.out(TOGETHER);
    await quiet();
    const second = next === 'out' ? r.fp.out(TOGETHER) : r.fp.stopAll('all-out');
    await quiet();
    const before = [...r.notes];
    if (next === 'all out') r.page.owedTakes = () => ({});
    r.answer('send Out Bug', { ok: false, note: 'Out may not have reached the screens. Send it again.' });
    await first;
    assert.deepEqual(r.notes, before, next);
    if (next === 'out') {
      r.answer('send Out Bug');
      await second;
      assert.equal(r.notes.at(-1), '✓ Out: Opening');
    }
  }
});

// ── A late Out of a folder leaves a graphic taken since on air (#4934, evidence/fix-4934.md) ──────

test('#4934: a folder\'s Out sends its graphics\' Outs before any clip answers, so a Take made meanwhile, here or elsewhere, stays', async () => {
  for (const clip of [undefined, { ok: false, note: 'VT did not go off.', accepted: [] }]) {
    for (const [again, by] of [['strap', 'here'], ['strap', 'another screen'], ['strap2', 'here']]) {
      const cues = [cue('vt', 'vt', 'A'), cue('bed', 'bed', 'A'), graphic('strap', 'A'), { ...graphic('strap', 'A'), id: 'strap2', label: 'STRAP 2' }];
      const r = folderRig({ folders: [TOGETHER], cues });
      r.up('vt', 'vt');
      r.up('bed', 'bed');
      r.live({ Hairline: 'strap' });
      r.hold();
      const done = r.fp.out(TOGETHER);
      assert.deepEqual(sends(r), ['send Out Hairline']);
      r.answer('send Out Hairline');
      await quiet();
      if (by === 'here') {
        void r.page.takeGraphic(cues.find((c) => c.id === again), 'Again');
        r.answer('Again');
      } else r.live({ Hairline: again });
      await quiet();
      r.answer('out vt', clip);
      await quiet();
      r.answer('out bed');
      await done;
      assert.deepEqual([sends(r), r.liveCue()], [['send Out Hairline'], { Hairline: again }], `${again} ${by}`);
      assert.equal(r.notes.at(-1), clip ? 'Out: Opening did not take all of it off. VT did not go off.' : '✓ Out: Opening');
    }
  }
});

test('#4934: a graphic the page learns of only while the clips answer goes off, and a failed Out of a graphic is said after the clips\'', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: togetherCues });
  r.up('vt', 'vt');
  r.live({ Bug: 'bug' });
  r.hold();
  const done = r.fp.out(TOGETHER);
  r.answer('send Out Bug', { ok: false, note: 'BUG is still on.' });
  await quiet();
  r.live({ Hairline: 'strap' });
  r.answer('out vt', { ok: false, note: 'VT did not go off.', accepted: [] });
  await quiet();
  assert.deepEqual(sends(r), ['send Out Bug', 'send Out Hairline']);
  r.answer('send Out Hairline');
  await done;
  assert.equal(r.notes.at(-1), 'Out: Opening did not take all of it off. VT did not go off. BUG is still on.');
});

test('#4934: in a folder that can have members waiting each graphic still gets one Out, and the other pages hear the end', async () => {
  const w = twoPages({ cues: [cue('vt', 'vt', 'A'), ...LATE] });
  const strap = () => takeCueItems({ id: 'strap', graphic: 'Hairline', values: {} });
  w.a.r.up('vt', 'vt');
  w.server.commit(w.a, strap());
  w.a.r.hold();
  const done = w.a.r.fp.out(TOGETHER);
  await quiet();
  assert.equal(w.server.on.Hairline, null, 'off before the clip answers');
  w.server.commit(w.b, strap());
  w.a.r.answer('out vt');
  await done;
  await quiet();
  assert.equal(w.server.on.Hairline, 'strap', 'the other page took it again');
  const stops = w.server.rows.filter((row) => row.msg.t === 'stop').map((row) => [row.graphic, row.msg.ends?.of, !!row.msg.ends?.idle]);
  assert.deepEqual(stops.sort(), [['Bug', 'A', true], ['Hairline', 'A', false]]);
});

test('#4934: a step that sends its Outs in two goes no further when either was pressed again', async () => {
  for (const again of ['One', 'Two']) {
    const r = folderRig({ folders: [MANUAL], cues: [manualCues[0], manualCues[1], graphic('strap', 'M')] });
    r.live({ One: 'g1', Two: 'g2' });
    r.session.apply((p) => ({ ...p, folders: { ...p.folders, folderSteps: { M: 'g2' } } }));
    r.page.pressed = () => 1;
    r.page.takenAfter = (g) => (g === 'Two' ? Promise.resolve(false) : false);
    // Only the answer says so, whatever the marker says.
    r.page.isUp = () => false;
    r.page.stepOuts = () => async (batches) => ({ ...SENT, pressedAgain: batches.map((b) => b[0].graphic).filter((g) => g === again) });
    await r.fp.step(MANUAL);
    assert.ok(!r.log.some((l) => l.startsWith('graphic')), again);
    assert.equal(r.notes.at(-1), 'STRAP was not taken: what it replaces was pressed again.');
  }
});

test('#5274: a folder\'s clips go off together at the press, so one taken again meanwhile stays', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: togetherCues });
  r.up('vt', 'vt');
  r.up('bed', 'bed', slot(2, 11));
  r.hold();
  const done = r.fp.out(TOGETHER);
  await settle();
  void r.page.serverVerb(togetherCues[1], 'take', 'Take of BED');
  await settle();
  r.answer('out vt');
  await settle();
  r.answer('out bed');
  await done;
  assert.deepEqual(r.log.filter((l) => l.startsWith('server')).map((l) => l.split(' ').slice(1, 3).join(' ')), ['out vt', 'out bed', 'take bed']);
  assert.deepEqual(r.notes, ['✓ Out: Opening']);
});

test('#5274: what the clips\' Outs came to is said in rundown order, whichever answered first', async () => {
  const r = folderRig({ folders: [TOGETHER], cues: togetherCues });
  r.up('vt', 'vt');
  r.up('bed', 'bed', slot(2, 11));
  r.hold();
  const done = r.fp.out(TOGETHER);
  await settle();
  r.answer('out bed', { ok: false, note: 'BED did not go off.', accepted: [] });
  await settle();
  r.answer('out vt', { ok: false, note: 'VT did not go off.', accepted: [] });
  await done;
  assert.deepEqual(r.notes, ['Out: Opening did not take all of it off. VT did not go off. BED did not go off.']);
});
