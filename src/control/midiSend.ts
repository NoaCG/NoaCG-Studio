// ONE MIDI CUE'S SEND, AS PLAIN DATA (issue #3151; the OSC cue's rules in ./oscSend.ts).
//
// What a Take of a MIDI cue sends, why it would not, and the sentence the operator reads after.
// The page carries it out through the paired NoaCG Bridge (control/playoutLink.ts `sendMidi`); this
// module decides and words, and runs in Node (scripts/midi-send.test.mjs). Nothing here retries.

import type { MidiControlV1, MidiShow, MidiType } from '../model/controlCue.ts';
import { controlReadOnly, midiDataNames, midiMessage, readControl } from '../model/controlCue.ts';
import type { ShowCue } from '../model/shows';
import { oscNote, type OscOutcome } from './oscSend.ts';
import type { OscSendDone } from './oscMarks.ts';
import type { MidiRequestWire } from './playoutProtocol';

type Cue = Pick<ShowCue, 'id' | 'label' | 'source' | 'control'>;

export const MIDI_TYPE_NAMES: Record<MidiType, string> = { 'note-on': 'Note on', 'note-off': 'Note off', control: 'Control change', program: 'Program change', show: 'Show Control' };
export const MIDI_COMMAND_NAMES: Record<MidiShow['command'], string> = { go: 'Go', stop: 'Stop', resume: 'Resume' };

/** The cue's MIDI message, or null when it is not a MIDI cue this build reads. */
export function midiControlOf(cue: Pick<ShowCue, 'source' | 'control'>): MidiControlV1 | null {
  if (controlReadOnly(cue)) return null;
  const control = readControl(cue.control);
  return control?.kind === 'midi' ? control : null;
}

/** Why this MIDI cue cannot be taken now, or null. `paired`: this browser holds a Bridge pairing. */
export function midiBlocker(cue: Pick<Cue, 'label' | 'source' | 'control'>, paired: boolean): string | null {
  const control = midiControlOf(cue);
  if (!control) return `${cue.label} has no MIDI message.`;
  const { problem } = midiMessage(control);
  if (problem) return `${cue.label}: ${problem}`;
  if (!control.port) return `${cue.label} has no MIDI output. Choose one.`;
  if (!paired) return 'Connect NoaCG Bridge in Playout settings to send MIDI cues.';
  return null;
}

/** The rundown row's dim summary for a MIDI cue: `loopMIDI Port  Note on 60  127  ch 1`. */
export function midiRowSummary(cue: Pick<ShowCue, 'source' | 'control'>): string {
  const control = midiControlOf(cue);
  if (!control) return 'MIDI cue';
  const port = control.port || 'no output';
  if (control.type === 'show') {
    const { command, cue: number, list } = control.show!;
    return [port, `${MIDI_COMMAND_NAMES[command]}${number ? ` cue ${number}` : ''}`, list && `list ${list}`].filter(Boolean).join('  ');
  }
  return [port, `${MIDI_TYPE_NAMES[control.type]} ${control.data1}`, midiDataNames(control.type)[1] && control.data2, `ch ${control.channel}`].filter(Boolean).join('  ');
}

/** Every part of a MIDI message in words, its output aside (control/controlSend.ts `controlDetails`). */
export function midiDetails(m: MidiControlV1): string {
  if (m.type === 'show') {
    const { command, cue, list, device, format } = m.show!;
    return [
      'Show Control', MIDI_COMMAND_NAMES[command],
      cue.trim() ? `cue ${cue.trim()}` : command === 'go' ? 'next cue' : 'no cue named', list.trim() && `list ${list.trim()}`,
      device.trim() === '127' ? 'every device' : `device ${device.trim()}`, format === 'all' ? 'all types' : format,
    ].filter(Boolean).join(', ');
  }
  return [MIDI_TYPE_NAMES[m.type], m.data1, midiDataNames(m.type)[1] && m.data2, `channel ${m.channel}`].filter(Boolean).join(', ');
}

/** One press of a MIDI cue, carried out: one message under a fresh send id, sent once through
 *  `io.send` (the page's `sendMidi`), and what came back as the row's mark reads it. A MIDI cue has
 *  no On Out message. `label` names the press (Take, Send test). */
export async function midiTake(
  cue: Cue,
  label: string,
  which: 'take' | 'out',
  io: { sendId: (cueId: string) => string; send: (request: MidiRequestWire) => Promise<OscOutcome> },
): Promise<OscSendDone> {
  const blocked = which === 'out' ? `${cue.label} has no On Out message.` : midiBlocker(cue, true);
  if (blocked) return { ok: false, note: `${label} was not sent: ${blocked}` };
  const control = midiControlOf(cue)!;
  const outcome = await io.send({ sendId: io.sendId(cue.id), port: control.port, message: midiMessage(control).message });
  return {
    ok: outcome.state === 'sent',
    note: oscNote(cue.label, control.port, outcome, 'take', 'MIDI'),
    ...(outcome.state === 'sent' ? { receipt: `Sent to ${control.port}. MIDI gets no reply, so check the device.` } : {}),
    ...(outcome.state === 'uncertain' ? { uncertain: true as const } : {}),
  };
}
