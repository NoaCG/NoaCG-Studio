// THE ROWS OF A RUNDOWN THAT ARE NOT GRAPHICS (docs/AGENT_SAVE.md §14): a message for a lighting desk, sound
// desk or mixer, or a clip or sound somebody chooses the file for. What each may hold is checked by the
// deployment (src/model/deliveredCues.ts) before anything is saved; here only that a row is one thing, and
// that this deployment keeps such rows at all.

import type { BridgeClient } from './bridgeClient.js';

/** What a row may hold in place of a `graphic` (src/model/deliveredCues.ts `SHOW_ROW_KINDS`). */
export const SHOW_ROW_KINDS = ['osc', 'http', 'midi', 'companion', 'clip'] as const;
type ShowRowKind = (typeof SHOW_ROW_KINDS)[number];

/** A row as given: one kind, its message unread. */
export type ShowRow = { [K in ShowRowKind]?: Record<string, unknown> };

export interface ShowRows {
  cues?: ReadonlyArray<ShowRow & { graphic?: string; label: string }>;
  devices?: Array<Record<string, unknown>>;
  sheets?: Array<Record<string, unknown>>;
}

const kindOf = (row: ShowRow): ShowRowKind | undefined => SHOW_ROW_KINDS.find((k) => row[k] !== undefined);

/** The one kind a raw row holds, null for a graphic's row, or the reason it is neither. */
export function readShowRow(raw: Record<string, unknown>): ShowRow | null | string {
  // The studio's own keys: a cue made here is locked, whatever a file says.
  const studio = ['control', 'held', 'sent', 'source'].find((k) => raw[k] !== undefined);
  if (studio) return `"${studio}" is written by the studio only.`;
  const kinds = ['graphic', ...SHOW_ROW_KINDS].filter((k) => raw[k] !== undefined);
  if (kinds.length > 1) return `holds ${kinds.map((k) => `"${k}"`).join(' and ')}. A cue is one of them.`;
  const kind = kinds[0];
  if (!kind || kind === 'graphic') return null;
  const value = raw[kind];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return `"${kind}" must be an object.`;
  // Rebuilt from what is read here, so a key beside the message would be lost without a word.
  const extra = Object.keys(raw).find((k) => k !== kind && k !== 'label' && k !== 'note');
  if (extra !== undefined) return `has "${extra}" beside "${kind}". Only "label" and "note" go there.`;
  if (raw.note !== undefined && typeof raw.note !== 'string') return '"note" must be a text.';
  return { [kind]: value };
}

/** Why these rows cannot go to this deployment, or null: an older one would refuse or drop them. */
export async function showRowsProblem(rows: ShowRows, bridge: BridgeClient): Promise<string | null> {
  const used = [...new Set([...(rows.cues ?? []).flatMap((c) => kindOf(c) ?? []), ...(rows.devices?.length ? ['devices'] : []), ...(rows.sheets?.length ? ['sheets'] : [])])];
  if (!used.length) return null;
  const takes = await bridge.rundownTakes();
  const missing = used.filter((k) => !takes.includes(k));
  return missing.length ? `the rundown holds ${missing.map((k) => `"${k}"`).join(', ')}, which this NoaCG cannot keep yet. Leave ${missing.length === 1 ? 'it' : 'them'} out, and make those in the studio.` : null;
}

/** What a person still does in the studio before these rows work, a line each: what the production page
 *  lists of the record (src/model/showOpen.ts), and the Sheets nobody has read yet. */
export function leftToDo(rows: ShowRows): string[] {
  const cues = (rows.cues ?? []).map(kindOf);
  const locked = cues.filter((k) => k && k !== 'clip').length;
  const files = cues.filter((k) => k === 'clip').length;
  const noOutput = (rows.cues ?? []).filter((c) => c.midi && !(typeof c.midi.port === 'string' && c.midi.port.trim())).length;
  const sentTo = new Set((rows.cues ?? []).flatMap((c) => (typeof c.osc?.device === 'string' ? [c.osc.device.trim()] : [])));
  const nowhere = (rows.devices ?? []).filter((d) => sentTo.has(String(d.name).trim())).filter((d) => !(typeof d.host === 'string' && d.host.trim())).map((d) => `"${String(d.name)}"`);
  const one = (n: number, singular: string, plural: string) => `${n} ${n === 1 ? singular : plural}`;
  return [
    ...(locked ? [`${one(locked, 'cue is', 'cues are')} locked: nothing reaches a device until the user tests ${locked === 1 ? 'it' : 'each'} or allows ${locked === 1 ? 'it' : 'them'} in the production.`] : []),
    ...(files ? [`${one(files, 'cue waits', 'cues wait')} for the user to choose ${files === 1 ? 'its file' : 'their files'} in the production.`] : []),
    ...(noOutput ? [`The user chooses the MIDI output of ${one(noOutput, 'cue', 'cues')} in the production.`] : []),
    ...(nowhere.length ? [`The user fills in the address of ${nowhere.join(', ')} in the production.`] : []),
    ...(rows.sheets?.length ? [`The production reads ${rows.sheets.map((s) => `"${String(s.name)}"`).join(', ')} once it is open. Each Google Sheet must be shared with "Anyone with the link".`] : []),
  ];
}
