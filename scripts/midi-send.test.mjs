// guards: src/control/midiSend.ts, src/control/controlSend.ts, src/control/playoutLink.ts, src/model/controlCue.ts, cli/src/playout/midiMessage.ts
//
// A MIDI CUE'S TAKE (issue #3151), run in Node: what one press sends and why it would not, the page's
// rules against the Bridge's own encoder, a production kept by an older NoaCG, and the page's call to
// the Bridge - zero requests for an unpaired browser, one per press, never resent.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { controlBlocker, controlKindName, controlRowSummary } = await import('../src/control/controlSend.ts');
const { midiTake } = await import('../src/control/midiSend.ts');
const { controlFrozen, controlKeep, controlReadOnly, emptyMidiControl, emptyMidiShow, midiMessage, oscOutMessage, readControl } = await import('../src/model/controlCue.ts');
const { forgetBridges, readMidiPorts, sendMidi } = await import('../src/control/playoutLink.ts');
const { encodeMidiMessage } = await import('../cli/src/playout/midiMessage.ts');

const control = (extra = {}) => ({ ...emptyMidiControl(), port: 'Desk', ...extra });
const show = (extra = {}) => control({ type: 'show', show: { ...emptyMidiShow(), ...extra } });
const midi = (id, c = control()) => ({ id, sourceId: '', source: 'control', label: id, values: {}, control: c });

test('a MIDI cue is read, and one this build cannot read is kept whole', () => {
  assert.equal(readControl(control()).kind, 'midi');
  assert.equal(readControl(show()).show.command, 'go');
  assert.equal(oscOutMessage(readControl(control())), null);
  for (const bad of [{ type: 'clock' }, { v: 2 }, { port: 1 }, { data1: 60 }, { type: 'show' }, { type: 'show', show: { ...emptyMidiShow(), command: 'fire' } }]) {
    assert.equal(controlReadOnly(midi('x', control(bad))), true, JSON.stringify(bad));
  }
  const later = { cues: [midi('x', control({ type: 'clock' }))] };
  const kept = controlKeep(later);
  assert.equal(controlFrozen(kept, later), null);
  assert.notEqual(controlFrozen(kept, { cues: [midi('x')] }), null, 'its message cannot be replaced');
  assert.notEqual(controlFrozen(kept, { cues: [] }), null, 'nor the cue removed');
});

test("the page's rules are the Bridge's: what one refuses the other refuses, and good messages encode", () => {
  const values = ['', '0', '1', '16', '17', '127', '128', '1.5', '-1', 'x', ' 7 '];
  let good = 0;
  const same = (c) => {
    const { problem, message } = midiMessage(c);
    let refused = null;
    try {
      encodeMidiMessage(JSON.parse(JSON.stringify(message)));
      good += 1;
    } catch (e) {
      refused = e.message;
    }
    assert.equal(!!problem, !!refused, `${JSON.stringify(c)}: page ${problem}, Bridge ${refused}`);
  };
  for (const type of ['note-on', 'note-off', 'control', 'program']) for (const v of values) {
    same(control({ type, channel: v }));
    same(control({ type, data1: v }));
    same(control({ type, data2: v }));
  }
  for (const v of [...values, '12.5', '1..2', '1'.repeat(17)]) {
    same(show({ device: v }));
    same(show({ cue: v }));
    same(show({ cue: '1', list: v }));
    same(show({ list: v }));
  }
  assert.ok(good > 50);
});

test('the cue names its own problem', () => {
  assert.equal(controlBlocker(midi('Strobe'), [], true), null);
  assert.match(controlBlocker(midi('Strobe', control({ port: '' })), [], true), /has no MIDI output/);
  assert.match(controlBlocker(midi('Strobe', control({ data1: '200' })), [], true), /Strobe: The note is a whole number from 0 to 127/);
  assert.match(controlBlocker(midi('Strobe', show({ list: '1' })), [], true), /needs a cue number/);
  assert.match(controlBlocker(midi('Strobe'), [], false), /Connect NoaCG Bridge/);
  assert.match(controlBlocker(midi('Strobe', { v: 2 }), [], true), /newer version/);
});

test('the row says where it sends and what', () => {
  assert.equal(controlKindName(midi('x')), 'MIDI cue');
  assert.equal(controlRowSummary(midi('x'), []), 'Desk  Note on 60  127  ch 1');
  assert.equal(controlRowSummary(midi('x', control({ type: 'program', port: '' })), []), 'no output  Program change 60  ch 1');
  assert.equal(controlRowSummary(midi('x', show({ cue: '12', list: '2' })), []), 'Desk  Go cue 12  list 2');
  assert.equal(controlRowSummary(midi('x', show()), []), 'Desk  Go');
});

test('one press is one send under a fresh id, and each outcome becomes the mark it should', async () => {
  const sent = [];
  let n = 0;
  const io = (result) => ({ sendId: (cueId) => `p:${++n}:${cueId}`, send: async (request) => (sent.push(request), result) });
  assert.deepEqual(await midiTake(midi('Strobe'), 'Take', 'take', io({ state: 'sent', to: 'Desk', repeat: false })),
    { ok: true, note: '✓ Strobe: MIDI sent to Desk', receipt: 'Sent to Desk. MIDI gets no reply, so check the device.' });
  assert.deepEqual(sent, [{ sendId: 'p:1:Strobe', port: 'Desk', message: { type: 'note-on', channel: 1, data1: 60, data2: 127 } }]);
  assert.deepEqual(await midiTake(midi('Strobe'), 'Take', 'take', io({ state: 'refused', detail: 'No such output.' })), { ok: false, note: 'Strobe was not sent: No such output.' });
  assert.deepEqual(await midiTake(midi('Strobe'), 'Take', 'take', io({ state: 'uncertain', detail: 'Check the device.' })), { ok: false, note: 'Strobe: Check the device.', uncertain: true });
  assert.equal(sent.length, 3, 'one request per press, never a retry');
  assert.match((await midiTake(midi('Strobe', control({ port: '' })), 'Take', 'take', io({}))).note, /^Take was not sent: Strobe has no MIDI output/);
  assert.match((await midiTake(midi('Strobe'), 'Out', 'out', io({}))).note, /no On Out message/);
  assert.equal(sent.length, 3);
});

// ── The page's call to the Bridge ──────────────────────────────────────────────────────────────

async function withFakeBridge(reply, features, run) {
  const calls = [];
  const old = globalThis.fetch;
  forgetBridges();
  globalThis.fetch = async (url, init = {}) => {
    if (url.endsWith('/health')) return new Response(JSON.stringify({ ok: true, agent: 'noacg-bridge', v: 2, version: '0.17.0', adapters: ['casparcg'], features }));
    calls.push([new URL(url).pathname, JSON.parse(init.body)]);
    return reply(init);
  };
  try {
    return await run(calls);
  } finally {
    globalThis.fetch = old;
  }
}
const paired = { agentUrl: 'http://127.0.0.1:8899', agentToken: 'tok' };
const request = { sendId: 'p:1:L', port: 'Desk', message: { type: 'program', channel: 1, data1: 5 } };
const answer = (body) => () => new Response(JSON.stringify({ v: 2, ...body }));

test('an unpaired browser asks nothing; a Bridge without MIDI is named and sent nothing', async () => {
  await withFakeBridge(answer({}), ['osc'], async (calls) => {
    assert.equal((await sendMidi({ agentUrl: '', agentToken: '' }, request)).state, 'no-bridge');
    assert.match((await readMidiPorts({ agentUrl: '', agentToken: '' })).detail, /Connect NoaCG Bridge/);
    assert.deepEqual(await sendMidi(paired, request), { state: 'no-bridge', detail: 'This NoaCG Bridge cannot send MIDI cues. Download the current NoaCG Bridge.' });
    assert.match((await readMidiPorts(paired)).detail, /cannot send MIDI/);
    assert.deepEqual(calls, []);
  });
});

test('one press is one /midi request, and each answer is reported as what it is', async () => {
  for (const [reply, outcome] of [
    [{ ok: true, sent: { to: 'Desk', bytes: 2 } }, { state: 'sent', to: 'Desk', repeat: false }],
    [{ ok: false, error: { hop: 'agent', code: 'refused', detail: 'No such output.' } }, { state: 'refused', detail: 'No such output.' }],
    [{ ok: false, error: { hop: 'agent', code: 'uncertain', detail: 'Check the device.' } }, { state: 'uncertain', detail: 'Check the device.' }],
    [{ ok: true }, { state: 'uncertain', detail: 'Send uncertain. Check the device.' }],
  ]) {
    await withFakeBridge(answer(reply), ['midi'], async (calls) => {
      assert.deepEqual(await sendMidi(paired, request), outcome);
      assert.deepEqual(calls, [['/midi', request]]);
    });
  }
  await withFakeBridge(() => Promise.reject(new TypeError('Failed to fetch')), ['midi'], async (calls) => {
    assert.equal((await sendMidi(paired, request)).state, 'uncertain');
    assert.equal(calls.length, 1, 'never resent');
  });
});

test('the outputs are read by name, or why not is said', async () => {
  await withFakeBridge(answer({ ok: true, ports: ['Desk', 7] }), ['midi'], async () => assert.deepEqual(await readMidiPorts(paired), { ports: ['Desk'] }));
  await withFakeBridge(answer({ ok: false, error: { hop: 'agent', code: 'refused', detail: 'MIDI is not available on this computer.' } }), ['midi'], async () => assert.deepEqual(await readMidiPorts(paired), { detail: 'MIDI is not available on this computer.' }));
});
