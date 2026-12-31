// CONTROL CUES AND THE ONE CUE-KIND READER (docs/work-specs/osc-control-cues/spec.md D2-D4).
//
// A rundown cue is one of three kinds. A GRAPHIC cue drives a pool graphic (`source` absent,
// `sourceId` = SavedGraphic.id). A SERVER cue drives an item in the playout server's own library
// (`source: 'playout'`, `sourceId` = PlayoutItem.id), or a graphic on an OGraf server (`source:
// 'ograf'`, ./ografItem.ts): its own value, because a build that does not know it would send the
// graphic to CasparCG as a template under 'playout'. A CONTROL cue sends one message to an external
// device (`source: 'control'`, `sourceId` = '', the message in `control`); it never goes on air.
//
// Read the kind only through `cueKind`. Most of the code once read "not a server cue" as "a
// graphic", so a control cue would have slipped into graphic handling; scripts/control-cue.test.mjs
// fails on any raw `.source === 'playout'` comparison outside this file.
//
// Any `source` this build does not know reads as `control`: a cue from a later build is then
// neither a graphic nor a server file, so nothing tries to air it as one. Pure and importing
// nothing at runtime, so Node runs it.

export type CueKind = 'graphic' | 'server' | 'control';

/** What a cue is. Absent `source` = graphic, `playout` or `ograf` = server, anything else = control. */
export function cueKind(cue: { source?: unknown }): CueKind {
  const source = cue.source;
  if (source === undefined) return 'graphic';
  return source === 'playout' || source === 'ograf' ? 'server' : 'control';
}

/** The argument types an OSC message carries in this version: string, int32, float32. */
export type OscArgType = 's' | 'i' | 'f';

export interface OscArg {
  type: OscArgType;
  /** As typed in the editor; checked and converted at send time. */
  value: string;
}

/** One OSC message: an address and its typed arguments. */
export interface OscMessage {
  address: string;
  args: OscArg[];
}

/** Version 1 of a cue's control record: one OSC message to one production destination. */
export interface OscControlV1 extends OscMessage {
  v: 1;
  kind: 'osc';
  /** An `OscDestination.id` of the same production; '' while none is chosen. */
  destinationId: string;
  /** ADDITIVE OPTIONAL. A second message to the same destination, sent when the folder that sent
   *  this cue's Take goes out (Out, All out, a One-by-one folder's last press). Absent or with an
   *  empty address: nothing is sent on Out. */
  out?: OscMessage;
}

/** The methods an HTTP cue sends. */
export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

/** Version 1 of an HTTP cue's control record (issue #3151): one request, sent by NoaCG Bridge's
 *  `/http`. The URL names the device, so there is no destination list. A build older than this
 *  one reads `kind: 'http'` as a cue it cannot read, and keeps it unchanged (`controlReadOnly`). */
export interface HttpControlV1 {
  v: 1;
  kind: 'http';
  method: HttpMethod;
  url: string;
  /** Sent as the request body; absent or empty sends none. Never sent with GET. */
  body?: string;
}

/** What a MIDI cue sends: a channel message, or a MIDI Show Control command (`show`). */
export const MIDI_TYPES = ['note-on', 'note-off', 'control', 'program', 'show'] as const;
export type MidiType = (typeof MIDI_TYPES)[number];
export const MIDI_SHOW_COMMANDS = ['go', 'stop', 'resume'] as const;
export const MIDI_SHOW_FORMATS = ['lighting', 'sound', 'all'] as const;

/** A MIDI Show Control command: which device ID (127 is all), and the cue and cue list it names;
 *  without a cue number, Go is the desk's next cue. */
export interface MidiShow {
  device: string;
  format: (typeof MIDI_SHOW_FORMATS)[number];
  command: (typeof MIDI_SHOW_COMMANDS)[number];
  cue: string;
  list: string;
}

/** Version 1 of a MIDI cue's control record (issue #3151): one message to one MIDI output of the
 *  Bridge's computer, sent by its `/midi`. Numbers are kept as typed and checked before a Take. A
 *  build older than this one reads `kind: 'midi'` as a cue it cannot read, and keeps it unchanged. */
export interface MidiControlV1 {
  v: 1;
  kind: 'midi';
  /** The output's name on the Bridge's computer; '' while none is chosen. */
  port: string;
  type: MidiType;
  /** 1 to 16. */
  channel: string;
  /** The message's data bytes: the note, controller or program, then the velocity or value. */
  data1: string;
  data2: string;
  /** Read when `type` is `show`. */
  show?: MidiShow;
}

/** Version 1 of a Companion cue's control record (docs/work-specs/companion-cues/spec.md D1): one
 *  button of a Bitfocus Companion, pressed by NoaCG Bridge's `/companion/press` after a look that it is
 *  still the button picked. A build older than this one keeps it unchanged. */
export interface CompanionControlV1 {
  v: 1;
  kind: 'companion';
  /** Companion's HTTP address as the Bridge's computer reaches it: `127.0.0.1:8000`. */
  address: string;
  /** Companion's own numbers: the page from 1 (0 while no button is picked), row and column from 0. */
  page: number;
  row: number;
  column: number;
  /** The button's text and its page's name when it was picked. */
  name: string;
  pageName: string;
  /** The button's text changes by itself, so it is not compared before a press. */
  anyName?: true;
}

/** Version 1 of an OBS scene cue's control record (docs/work-specs/obs-scene-cues/spec.md D1): one change of
 *  the scene on program in the OBS beside NoaCG Bridge, sent by its `/obs/scene`. A build older than this
 *  one keeps it unchanged. */
export interface ObsSceneControlV1 {
  v: 1;
  kind: 'obs-scene';
  /** The scene's name in OBS; '' while none is chosen. */
  scene: string;
  /** The name of a transition OBS has; '' leaves it as set in OBS. */
  transition: string;
}

export type ControlRecord = OscControlV1 | HttpControlV1 | MidiControlV1 | CompanionControlV1 | ObsSceneControlV1;

/** One test of a locked cue that was sent: the whole message as it was then, and for an OSC cue the
 *  address its destination had. */
export interface HeldTest {
  message: ControlRecord;
  to?: string;
}

/** A LOCKED cue's record (docs/work-specs/agent-whole-show/spec.md L1): the message of a cue that came
 *  with a delivery and that no person has tested. `readControl` never reads it, so nothing sends it, in
 *  this build or an older one; ./heldCue.ts says how a test unlocks it. */
export interface HeldControlV1 {
  v: 1;
  kind: 'held';
  message: ControlRecord;
  sent?: { take?: HeldTest; out?: HeldTest };
}

/** One device an OSC cue can send to, saved with the production and shared by its team. */
export interface OscDestination {
  id: string;
  name: string;
  host: string;
  port: number;
}

const ARG_TYPES = new Set<string>(['s', 'i', 'f']);

function isArg(raw: unknown): raw is OscArg {
  if (!raw || typeof raw !== 'object') return false;
  const a = raw as Record<string, unknown>;
  return typeof a.type === 'string' && ARG_TYPES.has(a.type) && typeof a.value === 'string';
}

/** The control record this build reads, or null when it is absent or one this build cannot read. */
export function readControl(raw: unknown): ControlRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  if (c.v === 1 && c.kind === 'http') {
    if (typeof c.method !== 'string' || !(HTTP_METHODS as readonly string[]).includes(c.method) || typeof c.url !== 'string') return null;
    if (c.body !== undefined && typeof c.body !== 'string') return null;
    return c as unknown as HttpControlV1;
  }
  if (c.v === 1 && c.kind === 'midi') {
    if (!MIDI_TYPES.includes(c.type as MidiType)) return null;
    if (![c.port, c.channel, c.data1, c.data2].every((t) => typeof t === 'string')) return null;
    if (c.show === undefined ? c.type === 'show' : !isMidiShow(c.show)) return null;
    return c as unknown as MidiControlV1;
  }
  if (c.v === 1 && c.kind === 'companion') {
    if (![c.address, c.name, c.pageName].every((t) => typeof t === 'string')) return null;
    if (![c.page, c.row, c.column].every((n) => Number.isInteger(n) && (n as number) >= 0)) return null;
    if (c.anyName !== undefined && c.anyName !== true) return null;
    return c as unknown as CompanionControlV1;
  }
  if (c.v === 1 && c.kind === 'obs-scene') {
    return typeof c.scene === 'string' && typeof c.transition === 'string' ? (c as unknown as ObsSceneControlV1) : null;
  }
  if (c.v !== 1 || c.kind !== 'osc') return null;
  if (typeof c.destinationId !== 'string' || typeof c.address !== 'string') return null;
  if (!Array.isArray(c.args) || !c.args.every(isArg)) return null;
  if (c.out !== undefined && !isMessage(c.out)) return null;
  return c as unknown as OscControlV1;
}

/** The locked record, or null when it is not one this build reads. For the write gate, the editor, the
 *  row and the test. A SENDER NEVER READS THIS (scripts/held-cue.test.mjs). */
export function readLocked(raw: unknown): HeldControlV1 | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  if (c.v !== 1 || c.kind !== 'held' || !readControl(c.message)) return null;
  const sent = c.sent as HeldControlV1['sent'];
  if (sent !== undefined && (!sent || typeof sent !== 'object' || [sent.take, sent.out].some((t) => t !== undefined && !readControl(t?.message)))) return null;
  return c as unknown as HeldControlV1;
}

/** A WANTED FILE's record (docs/work-specs/agent-whole-show/spec.md C1): a delivered show names the clip or
 *  sound it needs, and a person chooses which file of the playout server that is. It sends nothing;
 *  `readControl` never reads it. */
export interface WantedFileV1 {
  v: 1;
  kind: 'wanted';
  file: 'clip' | 'sound';
  /** What the file is, in the words of whoever prepared the show. */
  name: string;
}

export function readWanted(raw: unknown): WantedFileV1 | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  return c.v === 1 && c.kind === 'wanted' && (c.file === 'clip' || c.file === 'sound') && typeof c.name === 'string' ? (c as unknown as WantedFileV1) : null;
}

function isMidiShow(raw: unknown): raw is MidiShow {
  if (!raw || typeof raw !== 'object') return false;
  const s = raw as MidiShow;
  return MIDI_SHOW_COMMANDS.includes(s.command) && MIDI_SHOW_FORMATS.includes(s.format) && [s.device, s.cue, s.list].every((t) => typeof t === 'string');
}

function isMessage(raw: unknown): raw is OscMessage {
  if (!raw || typeof raw !== 'object') return false;
  const m = raw as Record<string, unknown>;
  return typeof m.address === 'string' && Array.isArray(m.args) && m.args.every(isArg);
}

/** The message this OSC cue sends when its folder goes out, or null when it has none. The other
 *  kinds have none. */
export function oscOutMessage(control: ControlRecord): OscMessage | null {
  return control.kind === 'osc' && control.out && control.out.address.trim() ? control.out : null;
}

/** Whether a control cue is one this build cannot read: the whole cue is then read-only and never
 *  sends. A graphic or server cue is never read-only for this reason. */
export function controlReadOnly(cue: { source?: unknown; control?: unknown }): boolean {
  return cueKind(cue) === 'control' && readControl(cue.control) === null;
}

/** A graphic cue (and not missing). Use where the code means "a cue over a pool graphic". */
export function isGraphicCue<T extends { source?: unknown }>(cue: T | null | undefined): cue is T & { source?: undefined } {
  return !!cue && cueKind(cue) === 'graphic';
}

/** A server item CasparCG plays, on a channel and layer. Every other system names its own place. An
 *  item saved before `adapter` existed is CasparCG's. */
export function casparRouted(item: { adapter?: string }): boolean {
  return item.adapter === undefined || item.adapter === 'casparcg';
}

/** A server cue (and not missing). Use where the code means "a cue over a playout server item". */
export function isServerCue<T extends { source?: unknown }>(cue: T | null | undefined): cue is T & { source: 'playout' | 'ograf' } {
  return !!cue && cueKind(cue) === 'server';
}

/** A control cue (and not missing): a one-shot message that never goes on air. */
export function isControlCue<T extends { source?: unknown }>(cue: T | null | undefined): cue is T & { source: string } {
  return !!cue && cueKind(cue) === 'control';
}

/** Why this build refuses to send a control cue (rollout release 1, spec D4): it reads, keeps and
 *  shows OSC cues but cannot send them yet. */
export const OSC_NOT_YET = (label: string): string => `${label} is a device cue, which this version of NoaCG cannot send yet.`;

// ── The write gate ───────────────────────────────────────────────────────────────────────────

/** What a write must not change, by cue id: a readable control cue's message, locked ones included, or
 *  the whole of a control cue this build cannot read. `opens`: the bytes a locked cue may unlock to. */
export interface ControlKept {
  cues: Map<string, { bytes: string; whole: boolean; opens?: string }>;
  held: Set<string>;
  ids: Set<string>;
}

type ControlRecordLike = { cues?: readonly ({ id: string; source?: unknown; control?: unknown })[] };

/** A control cue of a later version: neither a message, a locked one nor a wanted file this build reads. */
export const unreadable = (cue: { source?: unknown; control?: unknown }): boolean => controlReadOnly(cue) && !readLocked(cue.control) && !readWanted(cue.control);

export function controlKeep(show: ControlRecordLike): ControlKept | null {
  const cues: ControlKept['cues'] = new Map();
  const held = new Set<string>();
  for (const cue of show.cues ?? []) {
    if (cue.control === undefined && !isControlCue(cue)) continue;
    const locked = readLocked(cue.control);
    const whole = unreadable(cue);
    cues.set(cue.id, { bytes: JSON.stringify(whole ? cue : (cue.control ?? null)), whole, ...(locked ? { opens: JSON.stringify(locked.message) } : {}) });
    if (!whole) held.add(JSON.stringify(cue.control ?? null));
  }
  return cues.size ? { cues, held, ids: new Set((show.cues ?? []).map((c) => c.id)) } : null;
}

export const CONTROL_KEPT = 'This production has device cues this version cannot change, so the edit was not saved.';

/**
 * THE CONTROL GATE AT THE WRITE DOORS (docs/work-specs/osc-control-cues/spec.md D2, D4; the pattern
 * of ./ografTyped.ts `typedFrozen`): model/shows.ts `patchShowChecked` (both of its writes) and
 * ./rundownHistory.ts `replaceRundown` ask it. A write is refused whole when it would change any byte
 * of a control cue this build cannot read, or remove one; change a readable control cue's message
 * other than through its writer (`write`, cue id to the exact bytes it writes) or an undo or redo
 * (`restored`); or give a cue a control record it did not have, unless an undo brings it back or it
 * is a copy of a message this record already holds. A write may turn a locked cue into an ordinary one
 * only with the very message it held (./heldCue.ts `unlockedBy` and `allowedBy`).
 */
export function controlFrozen(
  before: ControlKept | null,
  after: ControlRecordLike,
  restored: ReadonlySet<string> = new Set(),
  write: ReadonlyMap<string, string> = new Map(),
): string | null {
  const now = new Map((after.cues ?? []).map((c) => [c.id, c] as const));
  for (const [id, bytes] of write) {
    const cue = now.get(id);
    const was = before?.cues.get(id);
    if (!cue || was?.whole || JSON.stringify(cue.control ?? null) !== bytes) return CONTROL_KEPT;
    if (was?.opens !== undefined && !readLocked(cue.control) && bytes !== was.opens) return CONTROL_KEPT;
  }
  for (const [id, kept] of before?.cues ?? []) {
    if (write.has(id)) continue;
    // An undo or redo puts a readable message back as the record held it; a later version's cue
    // still never changes here.
    if (!kept.whole && restored.has(id)) continue;
    const cue = now.get(id);
    if (!cue) {
      if (kept.whole) return CONTROL_KEPT;
      continue;
    }
    if (JSON.stringify(kept.whole ? cue : (cue.control ?? null)) !== kept.bytes) return CONTROL_KEPT;
  }
  for (const cue of after.cues ?? []) {
    if (cue.control === undefined && !isControlCue(cue)) continue;
    if (before?.cues.has(cue.id) || restored.has(cue.id) || write.has(cue.id)) continue;
    // A pasted row that waits for its file, its original filled since: it holds no message.
    if (!before?.ids.has(cue.id) && readWanted(cue.control)) continue;
    if (before?.ids.has(cue.id) || unreadable(cue) || !before?.held.has(JSON.stringify(cue.control ?? null))) return CONTROL_KEPT;
  }
  return null;
}

/** Why a destination cannot be saved, or null: a name, an address and a port 1 to 65535. */
export function destinationProblem(d: Pick<OscDestination, 'name' | 'host' | 'port'>): string | null {
  if (!d.name.trim()) return 'Give the destination a name.';
  const host = d.host.trim();
  if (!host) return 'Enter the device’s IP address or name.';
  if (/\s/.test(host) || host.includes('/') || host.length > 253) return 'Enter only the IP address or name, for example 192.168.1.40.';
  if (!Number.isInteger(d.port) || d.port < 1 || d.port > 65535) return 'The port is a whole number from 1 to 65535.';
  return null;
}

/** A new HTTP cue's request: a POST with no URL yet. */
export function emptyHttpControl(): HttpControlV1 {
  return { v: 1, kind: 'http', method: 'POST', url: '' };
}

/** The longest URL and the largest body an HTTP cue sends: NoaCG Bridge's own limits
 *  (cli/src/playout/httpCue.ts). */
export const HTTP_MAX_URL = 2048;
export const HTTP_MAX_BODY_BYTES = 8192;

/** Why this HTTP request would be refused by NoaCG Bridge, or null - checked before a Take so a
 *  folder never sends its graphics and then fails on its HTTP cue. The same rules as
 *  cli/src/playout/httpCue.ts `httpRequestProblem`. */
export function httpControlProblem(control: Pick<HttpControlV1, 'method' | 'url' | 'body'>): string | null {
  const url = control.url.trim();
  if (!url) return 'Enter the URL the device listens on.';
  if (url.length > HTTP_MAX_URL) return `The URL is longer than ${HTTP_MAX_URL} characters.`;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'The URL starts with http:// or https://, for example http://192.168.1.50/api/go.';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'The URL starts with http:// or https://.';
  if (parsed.username || parsed.password) return 'The URL may not hold a user name or password.';
  if (!parsed.hostname) return 'The URL names no device.';
  if (parsed.hostname.startsWith('[')) return 'The URL names an IPv6 address. NoaCG Bridge sends HTTP cues over IPv4: use the device’s IPv4 address or name.';
  const body = httpBody(control);
  if (body !== undefined && new TextEncoder().encode(body).length > HTTP_MAX_BODY_BYTES) return `The body is longer than ${HTTP_MAX_BODY_BYTES} bytes.`;
  return null;
}

/** The body a request sends: none for GET or an empty body. */
export function httpBody(control: Pick<HttpControlV1, 'method' | 'body'>): string | undefined {
  return control.method !== 'GET' && control.body ? control.body : undefined;
}

/** A new MIDI cue's message: a full-velocity Note on for channel 1, no output chosen yet. */
export function emptyMidiControl(): MidiControlV1 {
  return { v: 1, kind: 'midi', port: '', type: 'note-on', channel: '1', data1: '60', data2: '127' };
}

/** A new Show Control command: Go, to every lighting device. */
export function emptyMidiShow(): MidiShow {
  return { device: '127', format: 'lighting', command: 'go', cue: '', list: '' };
}

/** What the two data bytes of a channel message are called; null for one it does not have. */
export function midiDataNames(type: MidiType): [string, string | null] {
  if (type === 'control') return ['Controller', 'Value'];
  return type === 'program' ? ['Program', null] : ['Note', 'Velocity'];
}

/** The message this MIDI cue sends, as numbers, or why NoaCG Bridge would refuse it - checked before
 *  a Take so a folder never sends its graphics and then fails on its MIDI cue. The same rules as
 *  cli/src/playout/midiMessage.ts `encodeMidiMessage`. */
export function midiMessage(control: MidiControlV1) {
  let problem: string | null = null;
  const whole = (text: string, from: number, to: number, what: string): number => {
    const n = /^\d+$/.test(text.trim()) ? Number(text) : NaN;
    if (!(n >= from && n <= to)) problem ??= `${what} is a whole number from ${from} to ${to}.`;
    return n;
  };
  const cueNumber = (text: string, what: string): string => {
    const t = text.trim();
    if (t.length > 16 || !/^(\d+(\.\d+)*)?$/.test(t)) problem ??= `${what} is digits and points, for example 12.5.`;
    return t;
  };
  const { type } = control;
  if (type === 'show') {
    const show = control.show ?? emptyMidiShow();
    const message = { type, device: whole(show.device, 0, 127, 'The device ID'), format: show.format, command: show.command, cue: cueNumber(show.cue, 'The cue'), list: cueNumber(show.list, 'The cue list') };
    if (message.list && !message.cue) problem ??= 'A cue list needs a cue number.';
    return { problem, message };
  }
  const [first, second] = midiDataNames(type);
  const channel = whole(control.channel, 1, 16, 'The channel');
  const data1 = whole(control.data1, 0, 127, `The ${first.toLowerCase()}`);
  if (type === 'program') return { problem, message: { type, channel, data1 } };
  // A Note on with velocity 0 is a Note off by the MIDI standard.
  const data2 = whole(control.data2, type === 'note-on' ? 1 : 0, 127, `The ${second!.toLowerCase()}`);
  return { problem, message: { type, channel, data1, data2 } };
}

/** Where Companion listens on its own computer unless it was set up otherwise. */
export const COMPANION_ADDRESS = '127.0.0.1:8000';
/** Companion on the computer that NoaCG Bridge runs on: another one for each operator. */
export const companionBesideBridge = (address: string): boolean => address.trim().split(':')[0] === COMPANION_ADDRESS.split(':')[0];

/** A new Companion cue: no button picked yet. */
export function emptyCompanionControl(address = COMPANION_ADDRESS): CompanionControlV1 {
  return { v: 1, kind: 'companion', address, page: 0, row: 0, column: 0, name: '', pageName: '' };
}

/** A new OBS scene cue: no scene chosen yet. */
export function emptyObsSceneControl(transition = ''): ObsSceneControlV1 {
  return { v: 1, kind: 'obs-scene', scene: '', transition };
}

/** Why NoaCG Bridge would refuse this Companion address, or null. The same rule as
 *  cli/src/playout/companionRequest.ts `readAddress`. */
export function companionAddressProblem(address: string): string | null {
  const match = /^[a-z0-9.-]{1,253}(?::(\d{1,5}))?$/i.exec(address.trim());
  if (match && Number(match[1] ?? 0) <= 65535) return null;
  return 'Companion’s address is an IP address or name with its port, for example 192.168.1.20:8000.';
}

/** A new OSC cue's message: to `destinationId`, no address yet, no arguments. */
export function emptyOscControl(destinationId: string): OscControlV1 {
  return { v: 1, kind: 'osc', destinationId, address: '', args: [] };
}

/** Why this OSC message would be refused by NoaCG Bridge's encoder, or null - checked before a Take
 *  so a folder never sends its graphics and then fails on its OSC cue. The same rules as
 *  cli/src/playout/osc.ts `encodeOscMessage`: an address of printable ASCII with no pattern
 *  characters, string, int32 and float32 values, at most 16 arguments and 1024 encoded bytes. */
export function oscMessageProblem(control: OscMessage): string | null {
  const address = control.address.trim();
  if (!address.startsWith('/')) return 'The OSC address starts with /.';
  if (!/^\/[\x21-\x7e]*$/.test(address)) return 'The OSC address has no spaces or special characters.';
  if (/[#*,?[\]{}]/.test(address)) return 'The OSC address may not contain # * , ? [ ] { }.';
  if (control.args.length > 16) return 'An OSC message carries at most 16 arguments.';
  const padded = (bytes: number) => (Math.floor(bytes / 4) + 1) * 4;
  const utf8 = (text: string) => new TextEncoder().encode(text).length;
  let size = padded(utf8(address)) + padded(1 + control.args.length);
  for (const [i, arg] of control.args.entries()) {
    const where = `Argument ${i + 1}`;
    if (arg.type === 's') {
      if (arg.value.includes('\0')) return `${where} contains a NUL character.`;
      size += padded(utf8(arg.value));
      continue;
    }
    const text = arg.value.trim();
    const n = Number(text);
    if (arg.type === 'i' && (!/^[+-]?\d+$/.test(text) || !Number.isSafeInteger(n) || n < -2147483648 || n > 2147483647)) return `${where} is not a whole number from -2147483648 to 2147483647.`;
    if (arg.type === 'f' && (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text) || !Number.isFinite(n) || !Number.isFinite(Math.fround(n)))) return `${where} is not a decimal number.`;
    size += 4;
  }
  if (size > 1024) return `The OSC message is ${size} bytes; at most 1024 are sent.`;
  return null;
}
