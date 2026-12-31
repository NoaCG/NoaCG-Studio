// guards: src/control/serverMember.ts, src/control/buttonPress.ts, src/control/serverPlayoutStore.ts
//
// WHAT A PIN AND A DASHBOARD BUTTON SAY OF A CLIP AND OF A DEVICE'S MESSAGE
// (docs/work-specs/dashboard-pages/clip-rules.md C1, C2 and C4). "Off air" is never said of a clip that may be on.

import { slotAddress } from '../src/control/playoutSlots.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { serverMember } = await import('../src/control/serverMember.ts');
const { createServerPlayoutStore, sourceOf, SOURCE_LATE_MS } = await import('../src/control/serverPlayoutStore.ts');
const { NO_OWNERSHIP } = await import('../src/control/serverState.ts');
const { buttonState, createButtonPresses, heardOn, MESSAGE_OUT, STILL_READING } = await import('../src/control/buttonPress.ts');
const { createDockPresses } = await import('../src/control/dockPress.ts');
const { pinState } = await import('../src/control/pinChips.ts');

const item = { id: 'film', kind: 'media', name: 'films/FILM', layer: 10 };
const cue = (id) => ({ id, source: 'playout', sourceId: 'film', label: id, values: {} });
const slot = { adapter: 'casparcg', channel: 2, layer: 10 };
const far = { adapter: 'casparcg', channel: 3, layer: 10 };
const vmix = { adapter: 'vmix', player: 'clips' };
const ograf = { adapter: 'ograf', rendererId: 'r', renderTarget: { layer: 1 } };
const own = (over) => ({ ...NO_OWNERSHIP, ...over });
const live = (cueId, over = {}) => ({ onAir: { film: { cueId, slot, ...over } } });

const member = (over = {}, id = 'A') => serverMember(cue(id), item, {
  ownership: NO_OWNERSHIP, slots: [slot], sources: new Map((over.slots ?? [slot]).map((s) => [sourceOf(s), 'read'])), answers: true, asks: true, marks: new Map(), ...over,
});
const facts = (over = {}, id = 'A', more = {}) => ({ kind: 'server', cueId: id, name: id, target: 'film', refused: null, ...member(over, id), ...more });
const see = (f) => { const { offer, look, word } = buttonState(f); return [offer, look, word]; };

test('a clip\'s button: every line of the table, and a pin says the same word', () => {
  const none = new Map();
  for (const [why, over, want] of [
    ['heard off', {}, ['take', 'off', 'Off air']],
    ['its source has not answered yet', { sources: none }, [null, 'checking', 'Checking']],
    ['the Bridge has not answered yet', { sources: none, answers: null }, [null, 'checking', 'Checking']],
    ['its source was read and nothing asked for the Bridge\'s status', { answers: null }, ['take', 'off', 'Off air']],
    ['the same, and on air', { answers: null, ownership: own(live('A')) }, ['out', 'air', 'On air']],
    ['the same, and it could never be read', { answers: null, sources: new Map([['casparcg 2', 'failed']]) }, ['take', 'checking', 'Unknown']],
    ['no Bridge on this computer', { sources: none, answers: false }, ['take', 'checking', 'Unknown']],
    ['the Bridge went away', { answers: false }, ['take', 'checking', 'Unknown']],
    ['nobody asks this source', { sources: none, asks: false }, ['take', 'checking', 'Unknown']],
    ['the source could never be read', { sources: new Map([['casparcg 2', 'failed']]) }, ['take', 'checking', 'Unknown']],
    ['not read for a while', { sources: new Map([['casparcg 2', 'late']]) }, ['take', 'checking', 'Checking']],
    ['a Take on its way', { marks: new Map([['A', 'sending']]) }, ['out', 'sending', 'Sending']],
    ['a Take on its way before anything was read', { sources: none, marks: new Map([['A', 'sending']]) }, ['out', 'sending', 'Sending']],
    ['a Take with no answer', { marks: new Map([['A', 'unanswered']]) }, ['out', 'sending', 'No reply']],
    ['on air', { ownership: own(live('A')) }, ['out', 'air', 'On air']],
    ['on air, its Re-take on its way', { ownership: own(live('A')), marks: new Map([['A', 'sending']]) }, ['out', 'sending', 'Sending']],
    ['read on air after a Take with no answer', { ownership: own(live('A')), marks: new Map([['A', 'unanswered']]) }, ['out', 'air', 'On air']],
    ['on air, and the Bridge went away', { ownership: own(live('A')), answers: false }, ['out', 'last', 'On air?']],
    ['on air, and not read for a while', { ownership: own(live('A')), sources: new Map([['casparcg 2', 'late']]) }, ['out', 'last', 'On air?']],
    ['another cue of the file is on air', { ownership: own(live('B')) }, ['take', 'off', 'Off air']],
    ['an OBS source in a scene not on program', { ownership: own(live('A', { offProgram: true })) }, ['out', 'up', 'Not live']],
    ['its file is there with no name: the Bridge restarted', { ownership: own({ unidentified: [{ slot, producer: 'ffmpeg', file: 'FILMS\\film.mp4' }] }) }, ['out', 'up', 'On air?']],
    ['another file is there with no name', { ownership: own({ unidentified: [{ slot, producer: 'ffmpeg', file: 'other' }] }) }, ['take', 'off', 'Off air']],
    ['vMix may have taken it', { slots: [vmix], ownership: own({ vmixUnsure: { 'NoaCG Clips': { slot: vmix, cues: { A: 'no answer' } } } }) }, ['out', 'sending', 'No reply']],
    ['an OGraf Take of this cue on its way', { slots: [ograf], ownership: own({ ograf: { 'r layer=1': { taking: { press: 1, item: 'film', cue: 'A' } } } }) }, ['out', 'sending', 'Sending']],
    ['an OGraf Take of another cue of the graphic', { slots: [ograf], ownership: own({ ograf: { 'r layer=1': { taking: { press: 1, item: 'film', cue: 'B' } } } }) }, ['take', 'off', 'Off air']],
    ['on air on another channel than its own, which is not heard', { ownership: own({ onAir: { film: { cueId: 'A', slot: far } } }), sources: new Map([['casparcg 2', 'read'], ['casparcg 3', 'late']]) }, ['out', 'last', 'On air?']],
    ['on air, and its source could never be read', { ownership: own(live('A')), sources: new Map([['casparcg 2', 'failed']]) }, ['out', 'last', 'On air?']],
    ['its folder plays on another channel, not read yet', { slots: [slot, far], sources: new Map([['casparcg 2', 'read']]) }, [null, 'checking', 'Checking']],
    ['its file is on its folder\'s place with no name', { slots: [slot, far], ownership: own({ unidentified: [{ slot: far, producer: 'ffmpeg', file: 'FILMS/FILM' }] }) }, ['out', 'up', 'On air?']],
  ]) {
    const f = facts(over);
    assert.deepEqual(see(f), want, why);
    if (!f.taking) assert.equal(pinState({ gone: null, live: false }, [member(over)]).short, want[2], `${why}: the pin`);
  }
});

test('the rest of a clip\'s button: a gone item, a practice, its refusal, and a Play through folder', () => {
  const up = { ownership: own(live('A')) };
  assert.deepEqual(see(facts({}, 'A', { target: null })), [null, 'gone', 'This cue was deleted']);
  assert.deepEqual(see(facts(up, 'A', { practice: true })), ['out', 'practice', 'On air']);
  assert.equal(buttonState(facts({}, 'A', { refused: 'No Bridge.' })).refused, 'No Bridge.');
  assert.equal(buttonState(facts(up, 'A', { refused: 'No Bridge.' })).refused, null, 'an Out is never greyed');
  const folder = buttonState(facts(up, 'A', { folder: 'Opening' }));
  assert.deepEqual([folder.offer, folder.word, folder.also], ['out', 'Folder on air', 'Out takes the folder Opening off']);
  assert.equal(buttonState(facts({}, 'A', { folder: undefined })).also, undefined);
  assert.deepEqual([heardOn(facts(up)), heardOn(facts()), heardOn(facts({}, 'A', { target: null }))], [true, false, null]);
});

test('a file with no name says where it is only when that is its folder\'s place, not its own', () => {
  const on = (at) => member({ slots: [slot, far], ownership: own({ unidentified: [{ slot: at, producer: 'ffmpeg', file: 'FILMS/FILM' }] }) }).loose;
  const named = (at) => member({ slots: [slot, far], ownership: own({ unidentified: [{ slot: at, producer: 'ffmpeg', file: 'FILMS/FILM' }] }) }).nameless;
  assert.deepEqual([slot, far].map((at) => named(at) === slotAddress(at)), [true, true]);
  assert.deepEqual([on(slot), on(far)], [undefined, far]);
});

test('a source is late only when it was read before and not for a while, and says so once', () => {
  const store = createServerPlayoutStore();
  const said = [];
  store.sources.subscribe(() => said.push(store.sources.get().get('obs s')));
  store.heardSource('obs s', false, 0);
  store.heardSource('obs s', true, 1000);
  store.heardSource('obs s', false, 1000 + SOURCE_LATE_MS - 1);
  store.heardSource('obs s', false, 1000 + SOURCE_LATE_MS);
  store.heardSource('obs s', false, 1000 + 2 * SOURCE_LATE_MS);
  store.heardSource('obs s', true, 30_000);
  assert.deepEqual(said, ['failed', 'read', 'late', 'read']);
  // Its poll stopped: another computer may take a clip meanwhile, so off is not said until it is read again.
  store.sourcesLate('casparcg');
  assert.equal(said.at(-1), 'read', 'another server\'s');
  store.sourcesLate('obs');
  store.heardSource('obs s', false, 30_001);
  assert.equal(said.at(-1), 'late');
  store.heardSource('obs s', true, 30_002);
  assert.equal(said.at(-1), 'read');
  store.bindVmix('one');
  store.heardSource('vmix', true, 1);
  store.bindVmix('two');
  assert.equal(store.sources.get().get('vmix'), undefined, 'another vMix has not been read');
});

test('a message to a device: Send, the way back while it is owed, and never on air', () => {
  const at = new Date(2026, 0, 1, 14, 2, 31).getTime();
  const device = (over) => ({ kind: 'device', cueId: 'L', name: 'Lights', target: 'L', refused: null, owed: false, ...over });
  const mark = (state, which = 'take') => ({ which, state, at, seq: 1 });
  for (const [why, over, want] of [
    ['never sent', {}, ['take', 'off', '']],
    ['being sent', { mark: mark('sending') }, [null, 'sending', 'Sending']],
    ['its Out message being sent', { mark: mark('sending', 'out'), owed: true }, [null, 'sending', 'Sending']],
    ['sent', { mark: mark('sent') }, ['take', 'sent', 'Sent 14:02']],
    ['sent, and its Out message owed', { mark: mark('sent'), owed: true }, ['out', 'owed', 'Out owed']],
    ['the Out message refused', { mark: mark('refused', 'out'), owed: true }, ['out', 'owed', 'Out owed']],
    ['the Out message sent', { mark: mark('sent', 'out') }, ['take', 'off', '']],
    ['refused', { mark: mark('refused') }, ['take', 'sent', 'Not sent']],
    ['no answer', { mark: mark('uncertain') }, ['take', 'sent', 'No reply']],
    ['the device answered an error', { mark: mark('failed') }, ['take', 'sent', 'Failed']],
    ['deleted', { target: null }, [null, 'gone', 'This cue was deleted']],
  ]) assert.deepEqual(see(device(over)), want, why);
  assert.equal(buttonState(device()).sends, true);
  assert.equal(heardOn(device({ owed: true })), false);
});

test('a press that finds nothing to do says why, for a clip and for a message', async () => {
  const said = [];
  let f = facts({ sources: new Map() });
  const dock = createDockPresses({ now: () => 0, setTimeout: () => 0, clearTimeout: () => {} });
  const presses = createButtonPresses({ now: () => 1000, facts: () => f, dock, send: async () => assert.fail('nothing goes'), note: (t) => said.push(t) });
  presses.drew([['A', null]], 0);
  presses.click('b', 'A', 1000);
  f = { kind: 'device', cueId: 'A', name: 'A', target: 'A', refused: null, owed: false, mark: { which: 'take', state: 'sending', at: 0, seq: 1 } };
  presses.click('b', 'A', 1000);
  assert.deepEqual(said, [STILL_READING, MESSAGE_OUT]);
});
