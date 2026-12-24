// Prove MIDI cues end to end: start a built Bridge, send every kind of message a cue can send, and
// compare the bytes that arrive at a MIDI output with the bytes the MIDI standard asks for.
//
//   node scripts/midi-proof/prove.mjs <Bridge program> [its arguments]
//
// The receiving end: on Linux and macOS, outputs this script makes itself (the system's own virtual
// ports); on Windows, which has none, the test driver beside this file, installed by
// .github/workflows/midi-proof.yml, which writes what it is handed to NOACG_MIDI_PROOF_LOG.
// The expected bytes are written out here, never computed by the code under test.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import dgram from 'node:dgram';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const [program, ...programArgs] = process.argv.slice(2);
if (!program) throw new Error('Name the Bridge to start.');
const windows = process.platform === 'win32';
const OUTPUTS = ['NoaCG Proof', 'NoaCG Twin', 'NoaCG Twin'];
const say = (line) => process.stdout.write(`[midi-proof] ${line}\n`);
const failures = [];
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures.push(what);
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${JSON.stringify(got)}${ok ? '' : `, expected ${JSON.stringify(want)}`}`);
};

// What arrived: `<output number> <hex bytes>` per message.
const heard = [];
const log = process.env.NOACG_MIDI_PROOF_LOG;
const inputs = [];
if (windows) {
  if (!log) throw new Error('NOACG_MIDI_PROOF_LOG names the file the test driver writes.');
  writeFileSync(log, '');
} else {
  const { Input } = createRequire(import.meta.url)('@julusian/midi');
  OUTPUTS.forEach((name, i) => {
    const input = new Input();
    input.ignoreTypes(false, false, false);
    input.on('message', (_, bytes) => heard.push([i, ...[...bytes].map((b) => b.toString(16).padStart(2, '0'))].join(' ')));
    input.openVirtualPort(name);
    inputs.push(input);
  });
}
const arrived = () => (windows ? readFileSync(log, 'utf8').trim().split(/\r?\n/).filter(Boolean) : [...heard]);

async function bridge(home) {
  const port = 48000 + Math.floor(Math.random() * 1000);
  const token = randomUUID();
  const env = { ...process.env, LOCALAPPDATA: home, XDG_CACHE_HOME: home };
  const child = spawn(program, [...programArgs, '--no-open', '--quiet', '--port', String(port), '--token', token], { stdio: ['ignore', 'inherit', 'inherit'], env });
  const ask = async (route, body) => (await fetch(`http://127.0.0.1:${port}${route}`, body && { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  let health = null;
  for (let i = 0; i < 60 && !health; i++) {
    await wait(250);
    health = await ask('/health').catch(() => null);
  }
  if (!health) throw new Error('the Bridge never answered /health');
  const stop = async () => {
    const ended = new Promise((r) => child.once('exit', r));
    child.kill();
    await ended;
  };
  return { ask, health, stop };
}

/** One OSC cue to a socket of our own: what a Bridge does besides MIDI. */
async function oscWorks(ask) {
  const socket = dgram.createSocket('udp4');
  await new Promise((r) => socket.bind(0, '127.0.0.1', r));
  const got = new Promise((r) => socket.once('message', (m) => r(m.toString('latin1').split('\0')[0])));
  const reply = await ask('/osc', { sendId: randomUUID(), host: '127.0.0.1', port: socket.address().port, address: '/proof', args: [] });
  const address = await Promise.race([got, wait(2000).then(() => `nothing arrived: ${JSON.stringify(reply)}`)]);
  socket.close();
  return address;
}

// Each message a cue can send, and the bytes the MIDI 1.0 and MIDI Show Control 1.0 standards give it.
const MESSAGES = [
  ['Note on, channel 1', { type: 'note-on', channel: 1, data1: 60, data2: 127 }, '90 3c 7f'],
  ['Note off, channel 16', { type: 'note-off', channel: 16, data1: 0, data2: 0 }, '8f 00 00'],
  ['Control change', { type: 'control', channel: 10, data1: 7, data2: 100 }, 'b9 07 64'],
  ['Program change', { type: 'program', channel: 2, data1: 127 }, 'c1 7f'],
  ['Show Control Go, next cue', { type: 'show', device: 127, format: 'lighting', command: 'go', cue: '', list: '' }, 'f0 7f 7f 02 01 01 f7'],
  ['Show Control Go, cue 12.5 of list 3', { type: 'show', device: 1, format: 'lighting', command: 'go', cue: '12.5', list: '3' }, 'f0 7f 01 02 01 01 31 32 2e 35 00 33 f7'],
  ['Show Control Stop, sound', { type: 'show', device: 0, format: 'sound', command: 'stop', cue: '', list: '' }, 'f0 7f 00 02 10 02 f7'],
  ['Show Control Resume, all types', { type: 'show', device: 127, format: 'all', command: 'resume', cue: '7', list: '' }, 'f0 7f 7f 02 7f 03 37 f7'],
];

const home = mkdtempSync(path.join(os.tmpdir(), 'noacg-midi-proof-'));
const midiHome = windows ? path.join(home, 'NoaCG', 'Bridge', 'midi') : path.join(home, 'noacg-bridge', 'midi');
let seq = 0;
try {
  const b = await bridge(home);
  try {
    say(`NoaCG Bridge ${b.health.version} on ${process.platform} ${process.arch}`);
    check('the Bridge offers MIDI', b.health.features.includes('midi'), true);
    check('an OSC cue sends before any MIDI', await oscWorks(b.ask), '/proof');
    check('no MIDI driver is unpacked before a MIDI request', existsSync(midiHome), false);

    const { ports, error } = await b.ask('/midi/ports', {});
    say(`outputs: ${JSON.stringify(ports ?? error)}`);
    // The system may put the program's own name in front of a virtual port's.
    const find = (name) => ports?.find((p) => p === name || p.endsWith(`:${name}`)) ?? name;
    const proof = find(OUTPUTS[0]);
    const twin = find(OUTPUTS[1]);
    check('two outputs of one name are listed apart', ports?.filter((p) => p.includes(OUTPUTS[1])), [twin, `${twin} (2)`]);

    const send = async (port, message, sendId = `proof-${++seq}`) => b.ask('/midi', { sendId, port, message });
    const want = [];
    for (const [what, message, bytes] of MESSAGES) {
      const reply = await send(proof, message);
      if (!reply.ok) say(`     refused: ${JSON.stringify(reply.error)}`);
      want.push(`0 ${bytes}`);
      await wait(150);
      check(what, arrived().slice(want.length - 1), [`0 ${bytes}`]);
    }
    const note = MESSAGES[0][1];
    await send(twin, note);
    await send(`${twin} (2)`, note);
    want.push('1 90 3c 7f', '2 90 3c 7f');
    await wait(150);
    check('each of two outputs of one name gets its own', arrived().slice(-2), want.slice(-2));

    await send(proof, note, 'same-press');
    const again = await send(proof, note, 'same-press');
    want.push('0 90 3c 7f');
    await wait(300);
    check('a repeated press answers and sends once', [again.repeat, arrived().length], [true, want.length]);
    const absent = await send('Not plugged in', note);
    check('an output that is not there is refused', [absent.ok, absent.error?.code], [false, 'refused']);
    say(`     the operator reads: ${absent.error?.detail}`);
    check('nothing else arrived', arrived(), want);
    for (const other of (ports ?? []).filter((p) => !p.includes('NoaCG'))) say(`     ${other}: ${JSON.stringify(await send(other, MESSAGES[1][1]))}`);
  } finally {
    await b.stop();
  }

  // A driver that cannot load. Only the exe unpacks one, so only there can the place be taken.
  if (!programArgs.length) {
    const broken = path.join(home, 'broken');
    const taken = path.join(broken, path.relative(home, midiHome));
    mkdirSync(path.dirname(taken), { recursive: true });
    writeFileSync(taken, 'a file where the driver goes');
    const c = await bridge(broken);
    try {
      check('without its driver the Bridge offers the same', c.health.features, b.health.features);
      const refused = await c.ask('/midi', { sendId: 'x', port: OUTPUTS[0], message: MESSAGES[0][1] });
      check('a MIDI cue is refused, not lost', [refused.ok, refused.error?.code], [false, 'refused']);
      say(`     the operator reads: ${refused.error?.detail}`);
      check('and an OSC cue still sends', await oscWorks(c.ask), '/proof');
      check('and it still answers', (await c.ask('/health')).ok, true);
    } finally {
      await c.stop();
    }
  }
} finally {
  for (const input of inputs) input.destroy();
  await wait(1000);
  rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
say(failures.length ? `${failures.length} failed: ${failures.join('; ')}` : 'all passed');
process.exit(failures.length ? 1 : 0);
