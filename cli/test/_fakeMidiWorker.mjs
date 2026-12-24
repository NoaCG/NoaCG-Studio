// The Bridge's real MIDI process over a fake driver, for cli/test/midi.test.mjs: the same line
// protocol, with outputs named by FAKE_MIDI (JSON). Each byte handed to the driver is appended to
// `log`, one JSON line per message. Written from @julusian/midi 3.9.0's own output class; no real
// MIDI device has answered these tests.
//   { outputs: [raw names], log: file, mode?: 'no-driver' | 'never-ready' | 'hang' | 'crash' }

import { appendFileSync } from 'node:fs';
import { runMidiWorker } from '../dist/playout/midiWorker.js';

const fake = JSON.parse(process.env.FAKE_MIDI);

class Output {
  getPortCount() {
    return fake.outputs.length;
  }
  getPortName(index) {
    return fake.outputs[index];
  }
  openPort(index) {
    this.name = fake.outputs[index];
  }
  closePort() {}
  sendMessage(bytes) {
    if (fake.mode === 'crash') process.abort();
    if (fake.mode === 'hang') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
    appendFileSync(fake.log, `${JSON.stringify([this.name, [...bytes]])}\n`);
  }
}

if (fake.mode === 'never-ready') setInterval(() => {}, 1000);
else await runMidiWorker(async () => {
  if (fake.mode === 'no-driver') throw new Error('Failed to initialise RtMidi');
  return { Output };
});
