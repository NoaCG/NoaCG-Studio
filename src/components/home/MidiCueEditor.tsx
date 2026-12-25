// THE MIDI CUE EDITOR (issue #3151): the cue's name, the MIDI output, the message and Send test.
// Props in, writes through model/shows.ts; what a Take sends is decided in control/midiSend.ts,
// never here. The HTTP cue's editor (./HttpCueEditor.tsx) is the model.
//
// Text boxes are deferred (home/useDeferredEdits): a keystroke is not a write, and nothing here
// sends - only Send test and Take do.

import { useEffect, useState, type MutableRefObject } from 'react';
import { emptyMidiShow, MIDI_SHOW_COMMANDS, MIDI_SHOW_FORMATS, MIDI_TYPES, midiDataNames, type MidiControlV1, type MidiShow } from '../../model/controlCue';
import { setCueControl, updateShowCueChecked, type Show, type ShowCue } from '../../model/shows';
import { readMidiPorts, type PlayoutSettings } from '../../control/playoutLink';
import { MIDI_COMMAND_NAMES, MIDI_TYPE_NAMES, midiControlOf } from '../../control/midiSend';
import { useDeferredEdits } from './useDeferredEdits';
import InfoTip from './InfoTip';
import { practised } from '../../model/practicePage';

const FORMAT_NAMES: Record<MidiShow['format'], string> = { lighting: 'Lighting', sound: 'Sound', all: 'All types' };

interface Props {
  show: Show;
  cue: ShowCue;
  cueNo: number;
  /** Why Take would not send now (control/midiSend.ts `midiBlocker`), or null. */
  takeBlocked: string | null;
  /** Unpublished: graphics play on this page only, while the message reaches the device for real. */
  rehearsing: boolean;
  playoutSettings: PlayoutSettings;
  /** Send the cue's message once (the page's `controlSend`). */
  /** Absent in a practice page, where a pretend answer would prove nothing. */
  onSendTest?: (cue: ShowCue) => void;
  /** The page's undoable rundown write (useRundownAuthoring `writeRundown`). */
  writeRundown: (write: () => { shows: Show[]; error: string | null }, label: string, failed?: string) => Promise<boolean>;
  /** Filled by this editor: the cue as it stands on screen, unsaved typing included, and the flush
   *  that saves it, so a hardware Take sends what the operator sees. */
  pendingRef: MutableRefObject<((cueId: string) => { cue: ShowCue; flush: () => void } | null) | null>;
}

type ChannelField = 'channel' | 'data1' | 'data2';
type ShowField = 'device' | 'cue' | 'list';
const CHANNEL_FIELDS: readonly string[] = ['channel', 'data1', 'data2'] satisfies ChannelField[];

/** The message with one box's text in it. */
function withField(c: MidiControlV1, key: string, text: string): MidiControlV1 {
  if (CHANNEL_FIELDS.includes(key)) return { ...c, [key]: text };
  return { ...c, show: { ...(c.show ?? emptyMidiShow()), [key]: text } };
}

export default function MidiCueEditor({ show, cue, cueNo, takeBlocked, rehearsing, playoutSettings, onSendTest, writeRundown, pendingRef }: Props) {
  const control = midiControlOf(cue);
  const [found, setFound] = useState<{ ports: string[] } | { detail: string } | null>(null);
  const [asked, setAsked] = useState(0);

  // Asked once per cue opened, per pairing and per Refresh: an unpaired browser asks nothing.
  const { agentUrl, agentToken } = playoutSettings;
  useEffect(() => {
    let live = true;
    void readMidiPorts({ agentUrl, agentToken }).then((r) => live && setFound(r));
    return () => {
      live = false;
    };
  }, [cue.id, agentUrl, agentToken, asked]);

  const writeControl = (change: (current: MidiControlV1) => MidiControlV1) =>
    void writeRundown(() => setCueControl(show.id, cue.id, change, 'midi'), 'Edit MIDI cue', 'The MIDI cue was not saved');

  const edits = useDeferredEdits((key, text) => {
    if (key === 'label') {
      void writeRundown(() => updateShowCueChecked(show.id, cue.id, { label: text.trim() || 'MIDI cue' }), 'Rename cue', 'The cue name was not saved');
      return;
    }
    writeControl((c) => withField(c, key, text));
  });

  // What a press reads: the cue with the box's unsaved text over it.
  const message = control?.type === 'show' ? control.show! : null;
  const fields: [string, string][] = !control ? [] : message
    ? (['device', 'cue', 'list'] satisfies ShowField[]).map((f) => [f, message[f]])
    : (['channel', 'data1', 'data2'] satisfies ChannelField[]).map((f) => [f, control[f]]);
  const onScreen = control ? {
    ...cue,
    label: edits.text('label', cue.label).trim() || cue.label,
    control: fields.reduce((c, [key, stored]) => (edits.dirty(key) ? withField(c, key, edits.text(key, stored)) : c), control),
  } : null;
  const { flush } = edits;
  useEffect(() => {
    pendingRef.current = (cueId) => (onScreen && cueId === onScreen.id ? { cue: onScreen, flush } : null);
  });
  useEffect(() => () => {
    pendingRef.current = null;
  }, [pendingRef]);

  if (!control) return null;

  const ports = found && 'ports' in found ? found.ports : null;
  const listed = ports ?? [];
  const status = found === null ? 'Checking NoaCG Bridge…' : 'detail' in found ? found.detail : ports!.length ? 'NoaCG Bridge ready' : 'This computer has no MIDI outputs.';
  const box = (key: string, name: string, stored: string, placeholder?: string) => (
    <label className="pd-field" key={key}>
      <span>{name}</span>
      <input
        value={edits.text(key, stored)}
        onChange={(e) => edits.type(key, e.target.value)}
        onBlur={edits.flush}
        inputMode="decimal"
        placeholder={placeholder}
        spellCheck={false}
        data-testid={`midi-${key}`}
      />
    </label>
  );
  const names = midiDataNames(control.type);

  return (
    <div className="pd-editor" data-testid="midi-cue-editor">
      <div className="pd-editor-head">
        <span className="pd-editor-kicker">MIDI{cueNo > 0 ? ` · ${cueNo}` : ''}</span>
        <InfoTip label="How a MIDI cue works" testid="midi-help">
          <span className="pd-osc-help">
            <strong>Take</strong> sends one MIDI message to a device. It never goes on air.
            <br /><strong>Output</strong>: a MIDI port of the computer NoaCG Bridge runs on.
            <br /><strong>Show Control</strong>: Go, Stop or Resume for a lighting or sound desk. Without a cue number, Go is the desk's next cue. Device ID 127 is every desk.
            <br />MIDI gets no reply, so check the device after a test.
          </span>
        </InfoTip>
        <input
          className="pd-cue-title"
          value={edits.text('label', cue.label)}
          onChange={(e) => edits.type('label', e.target.value)}
          onBlur={edits.flush}
          aria-label="Cue name"
          data-testid="cue-label"
        />
        <span className={found && !ports?.length ? 'pd-editor-fate pd-unsent-note' : 'muted pd-editor-fate'} data-testid="midi-bridge-status">{status}</span>
      </div>
      {rehearsing && practised === null && <p className="hint" data-testid="midi-rehearsal">Graphics play on this page until you publish. MIDI cues send to the device now.</p>}
      {takeBlocked && <p className="pd-unsent-note pd-take-blocked" data-testid="midi-take-blocked">{takeBlocked}</p>}

      <div className="pd-band-fields" data-testid="midi-fields">
        <label className="pd-field">
          <span>Output</span>
          <span className="pd-midi-port">
            <select value={control.port} data-testid="midi-port" onChange={(e) => {
              const port = e.target.value;
              writeControl((c) => ({ ...c, port }));
            }}>
              {!control.port && <option value="">Choose an output</option>}
              {listed.map((p) => <option key={p} value={p}>{p}</option>)}
              {control.port && !listed.includes(control.port) && <option value={control.port}>{control.port}{ports ? ' (not found)' : ''}</option>}
            </select>
            <button type="button" data-testid="midi-refresh" onClick={() => setAsked((n) => n + 1)}>Refresh</button>
          </span>
        </label>
        <label className="pd-field">
          <span>Message</span>
          <select value={control.type} data-testid="midi-type" onChange={(e) => {
            const type = e.target.value as MidiControlV1['type'];
            writeControl((c) => ({ ...c, type, ...(type === 'show' ? { show: c.show ?? emptyMidiShow() } : {}) }));
          }}>
            {MIDI_TYPES.map((t) => <option key={t} value={t}>{MIDI_TYPE_NAMES[t]}</option>)}
          </select>
        </label>
        {message ? (
          <>
            <label className="pd-field">
              <span>Command</span>
              <select value={message.command} data-testid="midi-command" onChange={(e) => {
                const command = e.target.value as MidiShow['command'];
                writeControl((c) => ({ ...c, show: { ...(c.show ?? emptyMidiShow()), command } }));
              }}>
                {MIDI_SHOW_COMMANDS.map((t) => <option key={t} value={t}>{MIDI_COMMAND_NAMES[t]}</option>)}
              </select>
            </label>
            {box('cue', 'Cue', message.cue, 'Next')}
            {box('list', 'Cue list', message.list, 'Optional')}
            {box('device', 'Device ID', message.device)}
            <label className="pd-field">
              <span>For</span>
              <select value={message.format} data-testid="midi-format" onChange={(e) => {
                const format = e.target.value as MidiShow['format'];
                writeControl((c) => ({ ...c, show: { ...(c.show ?? emptyMidiShow()), format } }));
              }}>
                {MIDI_SHOW_FORMATS.map((t) => <option key={t} value={t}>{FORMAT_NAMES[t]}</option>)}
              </select>
            </label>
          </>
        ) : (
          <>
            {box('channel', 'Channel', control.channel)}
            {box('data1', names[0], control.data1)}
            {names[1] && box('data2', names[1], control.data2)}
          </>
        )}
      </div>

      {onSendTest && <div className="pd-osc-tests">
        <button type="button" data-testid="midi-send-test" disabled={!!takeBlocked} onClick={() => { edits.flush(); onSendTest(cue); }}>
          Send test
        </button>
      </div>}
    </div>
  );
}
