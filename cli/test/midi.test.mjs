// MIDI OUT through NoaCG Bridge (issue #3151): the encoder's exact bytes, the outputs' names, the
// port the process keeps, and `POST /midi` against the Bridge's real MIDI process over a fake driver
// (./_fakeMidiWorker.mjs) - one message per send id, nothing for anything refused, and a driver
// that hangs or dies takes nothing with it. No real device or driver answers here; the exe's own
// build proves its driver loads (cli/scripts/build-bridge-exe.mjs).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { casparcgAdapter } from '../dist/playout/adapters/casparcg.js';
import { MidiProcess, MidiSender } from '../dist/playout/midi.js';
import { encodeMidiMessage } from '../dist/playout/midiMessage.js';
import { MidiPorts, portNames } from '../dist/playout/midiWorker.js';
import { OSC_BURST } from '../dist/playout/osc.js';
import { createBridgeServer } from '../dist/playout/server.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'noacg-midi-'));
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const workerFile = fileURLToPath(new URL('./_fakeMidiWorker.mjs', import.meta.url));

let logs = 0;
/** A Bridge MIDI process over the fake driver, what it was started with, and what it sent. */
function fakeProcess(fake = {}, limits = {}) {
  const log = path.join(tmp, `${++logs}.log`);
  const children = [];
  const process_ = new MidiProcess(() => {
    const child = spawn(process.execPath, [workerFile], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, FAKE_MIDI: JSON.stringify({ outputs: ['Desk'], log, ...fake }) } });
    children.push(child);
    return child;
  }, { press: 10_000, ports: 10_000, stuck: 20_000, answer: 5000, ...limits });
  return { process: process_, children, sent: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []) };
}

async function withBridge(extra, fn) {
  const server = createBridgeServer({ token: 'secret-token', origins: ['https://noacg.studio'], adapters: [casparcgAdapter], version: '0.0.0-test', ...extra }, () => {});
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (route, body, token = 'secret-token') => {
    const res = await fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, connection: 'close' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try {
    await fn(post, base);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const note = { type: 'note-on', channel: 1, data1: 60, data2: 127 };

test('the encoder writes MIDI 1.0 bytes, channel 1 as 0', () => {
  assert.deepEqual(encodeMidiMessage(note), [0x90, 60, 127]);
  assert.deepEqual(encodeMidiMessage({ type: 'note-off', channel: 16, data1: 0, data2: 0 }), [0x8f, 0, 0]);
  assert.deepEqual(encodeMidiMessage({ type: 'control', channel: 2, data1: 7, data2: 100 }), [0xb1, 7, 100]);
  assert.deepEqual(encodeMidiMessage({ type: 'program', channel: 3, data1: 5 }), [0xc2, 5]);
});

test('a Show Control message is the MSC 1.0 SysEx: device, 02, format, command, cue, 00, list', () => {
  const show = (extra) => encodeMidiMessage({ type: 'show', device: 127, format: 'lighting', command: 'go', cue: '', list: '', ...extra });
  assert.deepEqual(show({}), [0xf0, 0x7f, 0x7f, 0x02, 0x01, 0x01, 0xf7]);
  assert.deepEqual(show({ device: 3, format: 'sound', command: 'stop', cue: '12.5', list: '1' }), [0xf0, 0x7f, 3, 0x02, 0x10, 0x02, 0x31, 0x32, 0x2e, 0x35, 0x00, 0x31, 0xf7]);
  assert.deepEqual(show({ format: 'all', command: 'resume', cue: '7' }), [0xf0, 0x7f, 0x7f, 0x02, 0x7f, 0x03, 0x37, 0xf7]);
});

test('the encoder refuses a bad message with a sentence', () => {
  const show = { type: 'show', device: 0, format: 'lighting', command: 'go', cue: '1', list: '' };
  for (const [bad, why] of [
    [{ ...note, channel: 0 }, /channel is a whole number from 1 to 16/],
    [{ ...note, channel: 17 }, /channel/],
    [{ ...note, data1: 128 }, /note is a whole number from 0 to 127/],
    [{ ...note, data1: 1.5 }, /note/],
    [{ ...note, data1: '60' }, /note/],
    [{ ...note, data2: 0 }, /velocity is a whole number from 1 to 127/],
    [{ type: 'control', channel: 1, data1: 1 }, /value/],
    [{ type: 'clock' }, /does not send that type/],
    [{ type: 'toString' }, /does not send that type/],
    [undefined, /does not send that type/],
    [{ ...show, device: 128 }, /device ID/],
    [{ ...show, format: 'constructor' }, /lighting, sound or all/],
    [{ ...show, command: 'fire' }, /Go, Stop or Resume/],
    [{ ...show, cue: '1a' }, /cue is digits and points/],
    [{ ...show, cue: '1'.repeat(17) }, /cue is digits/],
    [{ ...show, cue: '', list: '2' }, /needs a cue number/],
  ]) assert.throws(() => encodeMidiMessage(bad), why, JSON.stringify(bad));
});

test('an output keeps its name when another is plugged in, and two of one name are told apart', () => {
  assert.deepEqual(portNames(['Microsoft GS Wavetable Synth', 'loopMIDI Port 1'], 'win32'), ['Microsoft GS Wavetable Synth', 'loopMIDI Port 1'], 'a number that is part of the name stays');
  assert.deepEqual(portNames(['UM-ONE', 'UM-ONE'], 'win32'), ['UM-ONE', 'UM-ONE (2)']);
  assert.deepEqual(portNames(['Desk', 'Desk', 'Desk (2)', 'Desk'], 'win32'), ['Desk', 'Desk (3)', 'Desk (2)', 'Desk (4)'], 'an output really called "Desk (2)" keeps that name to itself');
  assert.deepEqual(portNames(['Midi Through:Midi Through Port-0 14:0'], 'linux'), ['Midi Through:Midi Through Port-0']);
  assert.deepEqual(portNames(['IAC Driver Bus 1', ''], 'darwin'), ['IAC Driver Bus 1', 'MIDI output 2']);
});

test('sends share one opening; a device unplugged, refused or failing is said, and opened afresh', () => {
  const calls = [];
  let outputs = ['Synth', 'Desk'];
  let broken = null;
  class Output {
    getPortCount() { return outputs.length; }
    getPortName(i) { return outputs[i]; }
    openPort(i) { if (broken === 'open') throw new Error('Internal RtMidi error'); this.i = i; calls.push(`open ${i}`); }
    destroy() { calls.push('close'); }
    sendMessage(bytes) { if (broken === 'send') throw new Error('Internal RtMidi error'); calls.push(`${this.i}: ${[...bytes].join(' ')}`); }
  }
  const ports = new MidiPorts({ Output }, 'win32');
  assert.deepEqual(ports.send('Desk', [1]), { sent: true });
  assert.deepEqual(ports.send('Desk', [2]), { sent: true });
  assert.deepEqual(calls.splice(0), ['open 1', '1: 1', '1: 2']);
  // Another device took its place in the list: the desk is found again by name.
  outputs = ['Desk'];
  assert.deepEqual(ports.send('Desk', [3]), { sent: true });
  assert.deepEqual(calls.splice(0), ['close', 'open 0', '0: 3']);
  outputs = ['Synth'];
  assert.deepEqual(ports.send('Desk', [4]), { sent: false, error: 'This computer has no MIDI output named Desk. It has: Synth.' });
  assert.deepEqual(calls.splice(0), ['close']);
  broken = 'open';
  assert.match(ports.send('Synth', [5]).error, /could not be opened/);
  assert.deepEqual(calls.splice(0), ['close'], 'a failed opening lets go of its client');
  broken = 'send';
  assert.deepEqual(ports.send('Synth', [6]), { sent: false, error: 'Synth did not take the message.' });
  assert.equal(ports.send('Synth', [0xf0, 0xf7]).sent, 'maybe', 'a SysEx can fail after the driver took it');
  broken = null;
  calls.length = 0;
  assert.deepEqual(ports.send('Synth', [7]), { sent: true });
  assert.deepEqual(calls.splice(0), ['open 0', '0: 7'], 'nothing refused was sent again');
  // Two devices of one model, sent to back to back: each message goes to its own.
  outputs = ['UM-ONE', 'UM-ONE'];
  ports.send('UM-ONE', [8]);
  ports.send('UM-ONE (2)', [9]);
  assert.deepEqual(calls.splice(0), ['close', 'open 0', '0: 8', 'close', 'open 1', '1: 9']);
  ports.close();
});

test('POST /midi hands the exact message to the driver once per send id, with no CasparCG anywhere', async () => {
  const fake = fakeProcess({ outputs: ['Desk', 'Synth'] });
  await withBridge({ midi: new MidiSender(fake.process) }, async (post, base) => {
    const health = await (await fetch(`${base}/health`)).json();
    assert.ok(health.features.includes('midi'));
    assert.equal(fake.children.length, 0, 'a Bridge nobody sends MIDI through never starts the MIDI process');
    assert.deepEqual((await post('/midi/ports', {})).body.ports, ['Desk', 'Synth']);
    const request = { sendId: 'p:1:L', port: 'Synth', message: note };
    assert.deepEqual((await post('/midi', request)).body, { ok: true, v: 2, sent: { to: 'Synth', bytes: 3 } });
    assert.equal((await post('/midi', request)).body.repeat, true);
    assert.deepEqual(fake.sent(), [['Synth', [0x90, 60, 127]]]);
    assert.equal((await post('/midi', { ...request, sendId: 'p:2:L' })).body.repeat, undefined);
    assert.equal(fake.sent().length, 2, 'a second press is a second message');
    const missing = (await post('/midi', { ...request, sendId: 'p:3:L', port: 'Gone' })).body;
    assert.deepEqual([missing.ok, missing.error.code], [false, 'refused']);
    assert.match(missing.error.detail, /no MIDI output named Gone\. It has: Desk, Synth\./);
    for (const bad of [{ port: 'Synth', message: note }, { sendId: 'x', message: note }, { sendId: 'x', port: 'Synth' }, { sendId: 'x', port: 'Synth', message: { ...note, channel: 0 } }]) {
      assert.equal((await post('/midi', bad)).status, 400);
    }
    assert.equal((await post('/midi', { ...request, sendId: 'p:4:L' }, 'wrong')).status, 401);
    assert.equal((await post('/midi/ports', {}, 'wrong')).status, 401);
    assert.equal(fake.sent().length, 2);
    assert.equal(fake.children.length, 1);
  });
  // A Bridge that is gone, however it went, has closed the process's input: that ends it.
  const [child] = fake.children;
  child.stdin.end();
  assert.deepEqual(await new Promise((r) => child.once('exit', (...how) => r(how))), [0, null]);
});

test('a Bridge without a MIDI driver offers none and behaves as before', async () => {
  await withBridge({ midi: null }, async (post, base) => {
    const health = await (await fetch(`${base}/health`)).json();
    assert.ok(!health.features.includes('midi') && health.features.includes('osc'));
    const r = await post('/midi', { sendId: 'x', port: 'Desk', message: note });
    assert.equal(r.body.ok, false);
  });
});

test('a flooded press sends nothing', async () => {
  const sent = [];
  const sender = new MidiSender({ ports: async () => [], send: async (_port, bytes) => (sent.push(bytes), { sent: true }), close() {} });
  const all = await Promise.all(Array.from({ length: OSC_BURST + 5 }, (_, i) => sender.send({ sendId: `f${i}`, port: 'Desk', message: note })));
  assert.equal(sent.length, OSC_BURST);
  assert.match(all.at(-1).error.message, /Too many MIDI sends/);
});

test('a driver that cannot start is said, and the next request tries again', async () => {
  const fake = fakeProcess({ mode: 'no-driver' });
  const send = (sendId) => new MidiSender(fake.process).send({ sendId, port: 'Desk', message: note });
  const first = await send('1');
  assert.deepEqual([first.ok, first.error.code, first.error.message], [false, 'refused', 'MIDI is not available on this computer: Failed to initialise RtMidi']);
  // `close`, not `exit`: the sender lets go of the process only once its last line is read.
  await new Promise((r) => fake.children[0].once('close', r));
  assert.equal((await send('2')).ok, false);
  assert.equal(fake.children.length, 2);
});

test('a process still starting at the deadline is sent nothing, and a stuck one is replaced', async () => {
  const fake = fakeProcess({ mode: 'never-ready' }, { press: 150, stuck: 400 });
  const r = await new MidiSender(fake.process).send({ sendId: '1', port: 'Desk', message: note });
  assert.deepEqual([r.error.code, r.error.message], ['unreachable', 'MIDI was still starting, so nothing was sent. Press again.']);
  assert.equal(fake.children.length, 1);
  await new Promise((r) => fake.children[0].once('exit', r));
  await new MidiSender(fake.process).send({ sendId: '2', port: 'Desk', message: note });
  assert.equal(fake.children.length, 2, 'a later press starts another');
  fake.process.close();
});

test('a driver that hangs or dies mid-send is uncertain, is stopped, and the next press starts afresh', async () => {
  for (const mode of ['hang', 'crash']) {
    const fake = fakeProcess({ mode }, { answer: mode === 'hang' ? 300 : 5000 });
    const send = (sendId) => new MidiSender(fake.process).send({ sendId, port: 'Desk', message: note });
    const r = await send('1');
    assert.deepEqual([mode, r.ok, r.error?.code], [mode, false, 'uncertain']);
    const [child] = fake.children;
    if (child.exitCode === null && child.signalCode === null) await new Promise((done) => child.once('exit', done));
    assert.deepEqual(await fake.process.ports(), ['Desk'], `${mode}: a new process answers`);
    assert.equal(fake.children.length, 2);
    fake.process.close();
  }
});

test("this machine's own driver loads, or says it cannot", async () => {
  const own = new MidiProcess();
  try {
    assert.ok(Array.isArray(await own.ports()));
  } catch (e) {
    assert.match(e.message, /MIDI is not available on this computer/);
  } finally {
    own.close();
  }
});
