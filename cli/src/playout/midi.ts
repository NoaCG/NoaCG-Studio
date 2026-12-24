// MIDI OUT: ONE MESSAGE PER PRESS (issue #3151, the MIDI half; the OSC cue's rules in ./osc.ts).
//
// The page names one MIDI output of this computer and one message; the Bridge checks it, encodes
// it and hands it to the MIDI driver once. MIDI has no receipt, so `sent` means the driver took the
// message, never that a device acted on it. Nothing here retries.
//
// Safety, in the order a send meets it, the same as an OSC send:
//   1. the send id is reserved before anything slow, so a repeat of one press answers the first
//      outcome and never sends twice;
//   2. the rate bucket the OSC and HTTP cues share refuses a flood at once;
//   3. the message is validated and encoded (type, channel, data bytes, Show Control numbers);
//   4. the driver runs in a process of its own (./midiWorker.ts), started by the first MIDI
//      request and never before. One that is still starting at the deadline is sent nothing. One
//      that has the message and does not answer is stopped, so it cannot send late, and the
//      operator is told the send is uncertain.

import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { seaModule } from './audio/tools.js';
import { SendBucket, SendGate } from './osc.js';
import type { MidiMessageWire, MidiRequestWire, MidiShowCommand, MidiShowFormat } from './protocol.js';
import type { MidiSendResult, WorkerReply, WorkerRequest } from './midiWorker.js';

/** How long the MIDI process may take to start. Only the first request after the Bridge started
 *  waits for it. */
export const MIDI_START_MS = 3000;
/** How long a started MIDI process may take to answer. */
export const MIDI_ANSWER_MS = 1000;
/** The longest cue or cue list number of a Show Control message. */
export const MIDI_MAX_CUE = 16;
const MAX_PORT_NAME = 200;

export class MidiError extends Error {
  constructor(message: string, readonly code: 'usage' | 'refused' | 'unreachable' | 'uncertain') {
    super(message);
  }
}

const SHOW_FORMATS: Record<MidiShowFormat, number> = { lighting: 0x01, sound: 0x10, all: 0x7f };
const SHOW_COMMANDS: Record<MidiShowCommand, number> = { go: 0x01, stop: 0x02, resume: 0x03 };
const STATUS = { 'note-off': 0x80, 'note-on': 0x90, control: 0xb0, program: 0xc0 } as const;

const usage = (message: string) => new MidiError(message, 'usage');

function whole(value: unknown, from: number, to: number, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < from || value > to) throw usage(`${what} is a whole number from ${from} to ${to}.`);
  return value;
}

function cueNumber(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.length > MIDI_MAX_CUE || !/^(\d+(\.\d+)*)?$/.test(value)) throw usage(`${what} is digits and points, at most ${MIDI_MAX_CUE} characters, for example 12.5.`);
  return value;
}

/** The bytes of one message, or a sentence saying what is wrong with it. The page checks the same
 *  rules before a Take (src/model/controlCue.ts `midiControlProblem`). */
export function encodeMidiMessage(raw: unknown): number[] {
  const m = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  switch (m.type as MidiMessageWire['type']) {
    case 'note-on':
    case 'note-off':
    case 'control': {
      const type = m.type as 'note-on' | 'note-off' | 'control';
      const channel = whole(m.channel, 1, 16, 'The channel');
      const data1 = whole(m.data1, 0, 127, type === 'control' ? 'The controller' : 'The note');
      // A Note on with velocity 0 is a Note off by the MIDI standard.
      const data2 = whole(m.data2, type === 'note-on' ? 1 : 0, 127, type === 'control' ? 'The value' : 'The velocity');
      return [STATUS[type] | (channel - 1), data1, data2];
    }
    case 'program':
      return [STATUS.program | (whole(m.channel, 1, 16, 'The channel') - 1), whole(m.data1, 0, 127, 'The program')];
    case 'show': {
      // MIDI Show Control 1.0: F0 7F <device> 02 <format> <command> [cue [00 list]] F7.
      const device = whole(m.device, 0, 127, 'The device ID');
      const format = Object.hasOwn(SHOW_FORMATS, String(m.format)) ? SHOW_FORMATS[m.format as MidiShowFormat] : undefined;
      if (format === undefined) throw usage('A Show Control message is for lighting, sound or all.');
      const command = Object.hasOwn(SHOW_COMMANDS, String(m.command)) ? SHOW_COMMANDS[m.command as MidiShowCommand] : undefined;
      if (command === undefined) throw usage('A Show Control command is Go, Stop or Resume.');
      const cue = cueNumber(m.cue, 'The cue');
      const list = cueNumber(m.list, 'The cue list');
      if (list && !cue) throw usage('A cue list needs a cue number.');
      const text = (t: string) => [...Buffer.from(t, 'ascii')];
      return [0xf0, 0x7f, device, 0x02, format, command, ...text(cue), ...(list ? [0x00, ...text(list)] : []), 0xf7];
    }
    default:
      throw usage('This NoaCG Bridge does not send that type of MIDI message.');
  }
}

/** Read the body of `POST /midi`. */
export function readMidiRequest(raw: Record<string, unknown>): MidiRequestWire {
  const sendId = typeof raw.sendId === 'string' ? raw.sendId.trim() : '';
  if (!sendId || sendId.length > 200) throw usage('Every MIDI send needs a send id.');
  if (typeof raw.port !== 'string' || !raw.port.trim() || raw.port.length > MAX_PORT_NAME) throw usage('No MIDI output given.');
  encodeMidiMessage(raw.message);
  return { sendId, port: raw.port, message: raw.message as MidiMessageWire };
}

/** Start the MIDI process: the exe again, or this package's worker file. */
function startWorker(): ChildProcess {
  const args = seaModule() ? ['--midi-worker'] : [fileURLToPath(new URL('./midiWorker.js', import.meta.url))];
  return spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
}

/** The driver's process seen from the Bridge: started by the first request, and again by the next
 *  one after it ended. */
export class MidiProcess {
  private child: ChildProcess | null = null;
  private ready: Promise<void> | null = null;
  private nextId = 1;
  private readonly waiting = new Map<number, (reply: WorkerReply | null) => void>();

  constructor(private readonly start: () => ChildProcess = startWorker, private readonly startMs = MIDI_START_MS, private readonly answerMs = MIDI_ANSWER_MS) {}

  private launch(): Promise<void> {
    if (this.ready) return this.ready;
    const child = this.start();
    this.child = child;
    const ready = new Promise<void>((resolve, reject) => {
      const failed = (why: string) => reject(new MidiError(`MIDI is not available on this computer: ${why}`, 'refused'));
      const gone = (why: string) => {
        failed(why);
        this.forget(child);
      };
      child.once('error', (e) => gone(e.message));
      child.once('exit', () => gone('its MIDI driver stopped.'));
      // A write to a process that has just ended is told by its exit, above.
      child.stdin!.on('error', () => undefined);
      createInterface({ input: child.stdout! }).on('line', (line) => {
        let reply: WorkerReply;
        try {
          reply = JSON.parse(line) as WorkerReply;
        } catch {
          return;
        }
        if ('ready' in reply) {
          if (reply.ready) resolve();
          else failed(reply.error);
          return;
        }
        this.waiting.get(reply.id)?.(reply);
      });
    });
    // Every caller waits for it with its own deadline; a failure nobody waits for is not a crash.
    ready.catch(() => undefined);
    this.ready = ready;
    return ready;
  }

  /** This process is done: whoever waits on it is told, and the next request starts another. */
  private forget(child: ChildProcess): void {
    if (this.child !== child) return;
    this.child = null;
    this.ready = null;
    for (const answer of [...this.waiting.values()]) answer(null);
  }

  /** End the process, with the Bridge or because it stopped answering. */
  close(): void {
    const child = this.child;
    if (!child) return;
    this.forget(child);
    child.kill();
  }

  private async ask(request: { op: 'ports' } | { op: 'send'; port: string; bytes: number[] }): Promise<WorkerReply | null> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.launch(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new MidiError('MIDI was still starting, so nothing was sent. Press again.', 'unreachable')), this.startMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    const child = this.child;
    if (!child) throw new MidiError('The MIDI driver stopped, so nothing was sent. Press again.', 'unreachable');
    const id = this.nextId++;
    return new Promise((resolve) => {
      const answer = (reply: WorkerReply | null) => {
        clearTimeout(late);
        this.waiting.delete(id);
        resolve(reply);
      };
      const late = setTimeout(() => {
        answer(null);
        if (this.child === child) this.close();
      }, this.answerMs);
      this.waiting.set(id, answer);
      child.stdin!.write(`${JSON.stringify({ id, ...request } satisfies WorkerRequest)}\n`);
    });
  }

  async ports(): Promise<string[]> {
    const reply = await this.ask({ op: 'ports' });
    if (reply && 'ports' in reply) return reply.ports;
    throw new MidiError(reply && 'error' in reply ? `The MIDI outputs could not be read: ${reply.error}` : 'The MIDI driver did not answer.', 'unreachable');
  }

  async send(port: string, bytes: number[]): Promise<MidiSendResult> {
    const reply = await this.ask({ op: 'send', port, bytes });
    if (reply && 'sent' in reply) return reply;
    return { sent: 'maybe', error: 'The MIDI driver did not answer, so the message may have been sent. Check the device.' };
  }
}

export type MidiOutcome = { ok: true; value: { to: string; bytes: number } } | { ok: false; error: MidiError };

export class MidiSender {
  private readonly gate: SendGate<MidiOutcome>;

  constructor(private readonly driver: Pick<MidiProcess, 'ports' | 'send' | 'close'> = new MidiProcess(), bucket?: SendBucket) {
    this.gate = new SendGate(Date.now, bucket ?? new SendBucket(Date.now));
  }

  ports(): Promise<string[]> {
    return this.driver.ports();
  }

  /** Send one message, or answer the outcome of the first request that carried this send id. */
  send(request: MidiRequestWire): Promise<MidiOutcome & { repeat?: true }> {
    return this.gate.send(
      request.sendId,
      () => this.run(request),
      () => ({ ok: false, error: new MidiError('Too many MIDI sends at once. Nothing was sent.', 'refused') }),
    );
  }

  close(): void {
    this.driver.close();
  }

  private async run(request: MidiRequestWire): Promise<MidiOutcome> {
    try {
      const bytes = encodeMidiMessage(request.message);
      const r = await this.driver.send(request.port, bytes);
      if (r.sent === true) return { ok: true, value: { to: request.port, bytes: bytes.length } };
      return { ok: false, error: new MidiError(r.error, r.sent === 'maybe' ? 'uncertain' : 'refused') };
    } catch (e) {
      return { ok: false, error: e instanceof MidiError ? e : new MidiError(String(e), 'uncertain') };
    }
  }
}
