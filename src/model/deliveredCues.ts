// THE ROWS OF A DELIVERED RUNDOWN THAT ARE NOT GRAPHICS (docs/work-specs/agent-whole-show/spec.md): an OSC,
// HTTP, MIDI or Companion message for a device, or a clip or sound that a person chooses the file for. And
// the devices the OSC ones send to.
//
//   { "label": "Winner lights", "osc": { "device": "Lighting desk", "address": "/cue/go", "args": ["0", 5] } }
//   { "label": "Sponsor film", "clip": { "name": "Sponsor film, 20 s" } }
//   "devices": [{ "name": "Lighting desk", "host": "192.168.1.40", "port": 8000 }]
//
// Every message is stored LOCKED (./controlCue.ts HeldControlV1): this module writes the lock itself, so
// no request can ask for a cue that a Take sends before a person has tested or allowed it (L7).
//
// PURE: it imports the control record's own rules, which import nothing, so the server typechecks it alone.

import {
  COMPANION_ADDRESS, companionAddressProblem, destinationProblem, emptyMidiControl, emptyMidiShow, HTTP_METHODS, httpControlProblem,
  MIDI_SHOW_COMMANDS, MIDI_SHOW_FORMATS, MIDI_TYPES, midiMessage, oscMessageProblem,
  type CompanionControlV1, type HeldControlV1, type HttpControlV1, type HttpMethod, type MidiControlV1, type MidiShow, type MidiType, type OscArg,
  type OscDestination, type OscMessage, type WantedFileV1,
} from './controlCue.js';

/** What a row may hold in place of a `graphic`. */
export const SHOW_ROW_KINDS = ['osc', 'http', 'midi', 'companion', 'clip'] as const;
export type ShowRowKind = (typeof SHOW_ROW_KINDS)[number];

export const SHOW_ROW_LIMITS = { devices: 50, deviceName: 120, name: 200 };

/** A row's message or wanted file, as asked for: an OSC message names its device. */
export interface ShowRow {
  osc?: OscMessage & { device: string; out?: OscMessage };
  http?: Omit<HttpControlV1, 'v' | 'kind'>;
  midi?: Omit<MidiControlV1, 'v' | 'kind'>;
  companion?: Omit<CompanionControlV1, 'v' | 'kind'>;
  clip?: { name: string; kind: 'clip' | 'sound' };
}

/** A device OSC messages go to. Without an address its cues wait until a person fills it in once (E1). */
export interface DeliveredDevice {
  name: string;
  host?: string;
  port?: number;
}

type Raw = Record<string, unknown>;
const isRecord = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
/** What a person or an agent writes for a number that is stored as typed. */
const typed = (v: unknown): string | null => (typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'string' ? v.trim() : null);
/** The first key an object holds that is not one of these: a misspelt one would be lost without a word. */
const stray = (raw: Raw, keys: readonly string[]): string | null => {
  const key = Object.keys(raw).find((k) => !keys.includes(k));
  return key === undefined ? null : `has no \`${key}\`. It takes ${keys.map((k) => `\`${k}\``).join(', ')}.`;
};

/** Whether a text in this value could not be stored: a NUL or half of a character pair. */
const unstorable = (v: unknown): boolean =>
  typeof v === 'string' ? /\0|[\ud800-\udfff]/u.test(v) : typeof v === 'object' && v !== null && Object.values(v).some(unstorable);

/** A Companion text as the Bridge compares it: its line breaks and runs of space as one space. */
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The kinds of thing a raw row says it is, a graphic included. */
export const rowKinds = (raw: unknown): string[] => (isRecord(raw) ? ['graphic', ...SHOW_ROW_KINDS].filter((k) => raw[k] !== undefined) : []);

/** The keys only the studio writes: a delivery that carries one is refused (L7). */
export const STUDIO_KEYS = ['control', 'held', 'sent', 'source'] as const;

function oscMessage(raw: Raw): OscMessage | string {
  if (typeof raw.address !== 'string') return 'needs an `address`, such as "/cue/go".';
  if (raw.args !== undefined && !Array.isArray(raw.args)) return '`args` is a list of values.';
  const args: OscArg[] = [];
  for (const a of (raw.args ?? []) as unknown[]) {
    if (typeof a === 'string') args.push({ type: 's', value: a });
    else if (typeof a === 'number' && Number.isInteger(a)) args.push({ type: 'i', value: String(a) });
    else if (isRecord(a) && Object.keys(a).length === 1 && typeof a.f === 'number') args.push({ type: 'f', value: String(a.f) });
    else return 'an argument is a text, a whole number, or { "f": 0.5 } for a decimal number.';
  }
  const message = { address: raw.address.trim(), args };
  return oscMessageProblem(message) ?? message;
}

const readers: { [K in ShowRowKind]: (raw: Raw, devices: readonly DeliveredDevice[]) => NonNullable<ShowRow[K]> | string } = {
  osc(raw, devices) {
    const bad = stray(raw, ['device', 'address', 'args', 'out']);
    if (bad) return bad;
    const device = typeof raw.device === 'string' ? raw.device.trim() : '';
    if (!device) return 'names its `device`, one of the `devices` beside the cues.';
    if (!devices.some((d) => d.name === device)) return `names the device "${device}", which is not one of the \`devices\`${devices.length ? `: ${devices.map((d) => `"${d.name}"`).join(', ')}` : ' (none are given)'}.`;
    const message = oscMessage(raw);
    if (typeof message === 'string') return message;
    if (raw.out === undefined) return { device, ...message };
    if (!isRecord(raw.out)) return '`out` is { address, args? }, sent when the cue goes out.';
    const strayOut = stray(raw.out, ['address', 'args']);
    const out = strayOut ?? oscMessage(raw.out);
    return typeof out === 'string' ? `\`out\`: ${out}` : { device, ...message, out };
  },
  http(raw) {
    const bad = stray(raw, ['method', 'url', 'body']);
    if (bad) return bad;
    const method = raw.method === undefined ? 'POST' : raw.method;
    if (typeof method !== 'string' || !(HTTP_METHODS as readonly string[]).includes(method)) return `\`method\` is one of ${HTTP_METHODS.join(', ')}.`;
    if (typeof raw.url !== 'string') return 'needs a `url`.';
    if (raw.body !== undefined && typeof raw.body !== 'string') return '`body` is a text.';
    if (raw.body && method === 'GET') return 'a GET has no `body`.';
    // Stored as the browser reads it, so the address a person reads is the one that is sent.
    let url = raw.url.trim();
    try { url = new URL(url).href; } catch { /* httpControlProblem says it */ }
    const request = { method: method as HttpMethod, url, ...(raw.body ? { body: raw.body } : {}) };
    return httpControlProblem(request) ?? request;
  },
  midi(raw) {
    const bad = stray(raw, ['port', 'type', 'channel', 'data1', 'data2', 'show']);
    if (bad) return bad;
    if (!(MIDI_TYPES as readonly unknown[]).includes(raw.type)) return `\`type\` is one of ${MIDI_TYPES.join(', ')}.`;
    const type = raw.type as MidiType;
    if ((raw.show !== undefined) !== (type === 'show')) return type === 'show' ? 'a "show" message needs `show`: { command, cue?, list?, device?, format? }.' : '`show` goes with the type "show".';
    if (raw.port !== undefined && typeof raw.port !== 'string') return '`port` is the output\'s name, or left out for a person to choose.';
    if (typeof raw.port === 'string' && raw.port.length > SHOW_ROW_LIMITS.name) return `\`port\` is at most ${SHOW_ROW_LIMITS.name} characters.`;
    const { v: _v, kind: _kind, ...empty } = emptyMidiControl();
    const midi: Omit<MidiControlV1, 'v' | 'kind'> = { ...empty, type, port: typeof raw.port === 'string' ? raw.port.trim() : '' };
    if (type === 'show') {
      if (['channel', 'data1', 'data2'].some((k) => raw[k] !== undefined)) return 'a "show" message has no channel or data.';
      if (!isRecord(raw.show)) return '`show` is { command, cue?, list?, device?, format? }.';
      const strayShow = stray(raw.show, ['command', 'cue', 'list', 'device', 'format']);
      if (strayShow) return `\`show\` ${strayShow}`;
      const { command, format = 'lighting' } = raw.show;
      if (!(MIDI_SHOW_COMMANDS as readonly unknown[]).includes(command)) return `\`show.command\` is one of ${MIDI_SHOW_COMMANDS.join(', ')}.`;
      if (!(MIDI_SHOW_FORMATS as readonly unknown[]).includes(format)) return `\`show.format\` is one of ${MIDI_SHOW_FORMATS.join(', ')}.`;
      const show: MidiShow = { ...emptyMidiShow(), command: command as MidiShow['command'], format: format as MidiShow['format'] };
      for (const key of ['cue', 'list', 'device'] as const) {
        if (raw.show[key] === undefined) continue;
        // 12.10 is another cue than 12.1, and a JSON number cannot tell them apart.
        if (typeof raw.show[key] === 'number' && !Number.isInteger(raw.show[key])) return `\`show.${key}\` with a point is written as a text, "12.10", exactly as the desk shows it.`;
        const value = typed(raw.show[key]);
        if (value === null) return `\`show.${key}\` is a number or a text.`;
        show[key] = value;
      }
      midi.show = show;
    } else {
      // Nothing is guessed about what plays: where it goes and what it is are always the asker's own.
      if (raw.channel === undefined) return 'needs its `channel`, 1 to 16.';
      if (raw.data1 === undefined) return 'needs `data1`: the note, controller or program.';
      if (type === 'control' && raw.data2 === undefined) return 'needs `data2`: the controller\'s value.';
      if (type === 'program' && raw.data2 !== undefined) return 'a program change has no `data2`.';
      for (const key of ['channel', 'data1', 'data2'] as const) {
        if (raw[key] === undefined) continue;
        const value = typed(raw[key]);
        if (value === null) return `\`${key}\` is a number.`;
        midi[key] = value;
      }
    }
    return midiMessage({ v: 1, kind: 'midi', ...midi }).problem ?? midi;
  },
  companion(raw) {
    const bad = stray(raw, ['address', 'page', 'row', 'column', 'name', 'pageName', 'anyName']);
    if (bad) return bad;
    // The Bridge's own limits (cli/src/playout/companionRequest.ts).
    const whole = (v: unknown, from: number, to: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= from && v <= to;
    if (!whole(raw.page, 1, 9999) || !whole(raw.row, 0, 999) || !whole(raw.column, 0, 999)) return 'needs the button\'s `page` (from 1), `row` and `column` (from 0), as `noacg companion` lists them.';
    if (raw.address !== undefined && typeof raw.address !== 'string') return '`address` is Companion\'s address, such as "192.168.1.20:8000".';
    if (raw.anyName !== undefined && typeof raw.anyName !== 'boolean') return '`anyName` is true or false.';
    if ([raw.name, raw.pageName].some((n) => n !== undefined && (typeof n !== 'string' || n.length > SHOW_ROW_LIMITS.name))) return `\`name\` and \`pageName\` are texts of at most ${SHOW_ROW_LIMITS.name} characters.`;
    // Compared with the button before each press; a button without its name is one nobody checks.
    if (raw.name === undefined && raw.anyName !== true) return 'needs the button\'s `name`, so a press goes to the button you meant. Say `"anyName": true` when its text changes by itself.';
    // Compared too, whatever the button says: without it no press would ever go through.
    if (raw.pageName === undefined) return 'needs `pageName`, the name of the button\'s page as `noacg companion` lists it.';
    const address = typeof raw.address === 'string' && raw.address.trim() ? raw.address.trim() : COMPANION_ADDRESS;
    return companionAddressProblem(address) ?? {
      address, page: raw.page, row: raw.row, column: raw.column, name: tidy((raw.name as string | undefined) ?? ''), pageName: tidy(raw.pageName as string),
      ...(raw.anyName === true ? { anyName: true as const } : {}),
    };
  },
  clip(raw) {
    const bad = stray(raw, ['name', 'kind']);
    if (bad) return bad;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name || name.length > SHOW_ROW_LIMITS.name) return `needs a \`name\` of 1-${SHOW_ROW_LIMITS.name} characters that says which file is wanted.`;
    if (raw.kind !== undefined && raw.kind !== 'clip' && raw.kind !== 'sound') return '`kind` is "clip" or "sound".';
    return { name, kind: raw.kind === 'sound' ? 'sound' : 'clip' };
  },
};

/** What a row that is no graphic holds, checked and in one form, or the reason it cannot be made. */
export function readShowRow(raw: Raw, devices: readonly DeliveredDevice[]): ShowRow | string {
  const kinds = rowKinds(raw);
  const kind = kinds[0] as ShowRowKind;
  if (kinds.length !== 1) return `holds ${kinds.map((k) => `\`${k}\``).join(' and ')}. A cue is one of them.`;
  // Beside the message a key would be lost without a word: `out`, `channel`, a misspelt `note`.
  const extra = Object.keys(raw).find((k) => k !== kind && k !== 'label' && k !== 'note' && raw[k] !== undefined);
  if (extra !== undefined) return `has \`${extra}\` beside \`${kind}\`. Only \`label\` and \`note\` go there.`;
  if (unstorable(raw)) return 'holds a character that cannot be stored.';
  const value = raw[kind];
  if (!isRecord(value)) return `\`${kind}\` must be an object.`;
  const read = readers[kind](value, devices);
  return typeof read === 'string' ? `\`${kind}\` ${read}` : { [kind]: read };
}

/** The devices given beside the cues, or the reason they are not that. */
export function readDevices(raw: unknown): DeliveredDevice[] | string {
  const bad = '`devices` must be a list of { name, host?, port? }.';
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return bad;
  if (raw.length > SHOW_ROW_LIMITS.devices) return `At most ${SHOW_ROW_LIMITS.devices} devices.`;
  const devices: DeliveredDevice[] = [];
  for (const [i, d] of raw.entries()) {
    if (!isRecord(d)) return bad;
    const name = typeof d.name === 'string' ? d.name.trim() : '';
    if (!name || name.length > SHOW_ROW_LIMITS.deviceName) return `Device ${i + 1} needs a name of 1-${SHOW_ROW_LIMITS.deviceName} characters.`;
    const strayKey = stray(d, ['name', 'host', 'port']);
    if (strayKey) return `Device "${name}" ${strayKey}`;
    if (devices.some((o) => o.name === name)) return `Two devices are both named "${name}".`;
    if (d.host !== undefined && typeof d.host !== 'string') return `Device "${name}": \`host\` is an IP address or a name.`;
    if (unstorable(d)) return `Device ${i + 1} holds a character that cannot be stored.`;
    if (typeof d.host === 'string' && d.host.includes(':')) return `Device "${name}": \`host\` is the address alone. Its port goes in \`port\`.`;
    const host = typeof d.host === 'string' ? d.host.trim() : '';
    const port = d.port === undefined ? DEFAULT_PORT : d.port;
    // Without an address only the port can be wrong yet.
    const problem = destinationProblem({ name, host: host || 'later', port: port as number });
    if (problem) return `Device "${name}": ${problem}`;
    devices.push({ name, ...(host ? { host } : {}), ...(d.port !== undefined ? { port: port as number } : {}) });
  }
  return devices;
}

/** The port a device without one gets: what many desks listen on, and what a person sees to change. */
const DEFAULT_PORT = 8000;

/** The devices as the production keeps them (model/shows.ts `Show.oscDestinations`). */
export const deliveredDestinations = (devices: readonly DeliveredDevice[], mintId: () => string): OscDestination[] =>
  devices.map((d) => ({ id: mintId(), name: d.name, host: d.host ?? '', port: d.port ?? DEFAULT_PORT }));

/** The record a row's cue holds: its message, LOCKED, or the file it waits for. Null for a graphic's row. */
export function deliveredControl(row: ShowRow, destinations: readonly OscDestination[]): HeldControlV1 | WantedFileV1 | null {
  if (row.clip) return { v: 1, kind: 'wanted', file: row.clip.kind, name: row.clip.name };
  const held = (message: HeldControlV1['message']): HeldControlV1 => ({ v: 1, kind: 'held', message });
  if (row.osc) {
    const { device, ...message } = row.osc;
    return held({ v: 1, kind: 'osc', destinationId: destinations.find((d) => d.name === device)!.id, ...message });
  }
  if (row.http) return held({ v: 1, kind: 'http', ...row.http });
  if (row.midi) return held({ v: 1, kind: 'midi', ...row.midi });
  if (row.companion) return held({ v: 1, kind: 'companion', ...row.companion });
  return null;
}
