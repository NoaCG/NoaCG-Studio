// ONE MIDI MESSAGE AS BYTES (issue #3151), or a sentence saying what is wrong with it. Pure, and with
// no runtime import, so scripts/midi-send.test.mjs holds the page's rules to these.

import type { MidiMessageWire, MidiShowCommand, MidiShowFormat } from './protocol.js';

/** The longest cue or cue list number of a Show Control message. */
export const MIDI_MAX_CUE = 16;

export class MidiError extends Error {
  readonly code: 'usage' | 'refused' | 'unreachable' | 'uncertain';

  constructor(message: string, code: MidiError['code']) {
    super(message);
    this.code = code;
  }
}

const SHOW_FORMATS: Record<MidiShowFormat, number> = { lighting: 0x01, sound: 0x10, all: 0x7f };
const SHOW_COMMANDS: Record<MidiShowCommand, number> = { go: 0x01, stop: 0x02, resume: 0x03 };
const STATUS = { 'note-off': 0x80, 'note-on': 0x90, control: 0xb0, program: 0xc0 } as const;

export const usage = (message: string) => new MidiError(message, 'usage');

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
