// THE PREPARED RUNDOWN an agent hands over with its graphics (`--rundown <file.json>` on save,
// pack, validate and inspect, and the MCP verbs' `rundown`): a list of cues, or
// `{ cues, folders?, pins? }` to hand the operator folders and pins as well
// (docs/work-specs/show-control-surfaces/spec.md AC-6, cli/src/handover.ts), and for `save`
// `{ ..., data?, bindings? }`: values several graphics share and the fields that follow them, and
// `devices?` with rows that message them (./showRows.ts).
//
// Save and pack also take a SPREADSHEET (.csv, .tsv, .xlsx) for their one graphic: a cue per row,
// read by the deployment's own import (src/control/sheetCues.ts) once the graphic is.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { BridgeClient, SpxTemplate } from './bridgeClient.js';
import { UsageError } from './output.js';
import { handoverProblem, pinTarget, readHandover, type Handover } from './handover.js';
import { readShowRow, SHOW_ROW_KINDS, type ShowRow } from './showRows.js';

/** One row of the prepared rundown: which graphic, the cue's label, its field values - or a device
 *  message or wanted file in the graphic's place. */
export interface RundownCue extends ShowRow {
  graphic?: string;
  label: string;
  values?: Record<string, string>;
  note?: string;
  /** Seconds on air, after which the graphic goes out by itself. */
  duration?: number;
}

/** The studio's range (src/model/cueLength.ts), which the CLI cannot import; the door checks it again. */
const isDuration = (v: unknown): v is number => typeof v === 'number' && v >= 0.5 && v <= 86_400;

/** Check a rundown: a list of { graphic, label, values?, note?, duration? }. `source` names where it came
 *  from in the refusal (`--rundown cues.json`, or the MCP argument). */
function rundownFrom(raw: unknown, source: string): RundownCue[] {
  if (!Array.isArray(raw)) throw new UsageError(`${source}: expected a JSON array of cues.`);
  return raw.map((c, i) => {
    const cue = (c ?? {}) as Record<string, unknown>;
    const row = readShowRow(cue);
    if (typeof row === 'string') throw new UsageError(`${source} cue ${i + 1}: ${row}`);
    if ((!row && typeof cue.graphic !== 'string') || typeof cue.label !== 'string' || !cue.label.trim()) {
      throw new UsageError(`${source} cue ${i + 1}: needs ${row ? '"label"' : `"graphic" (a graphic's name; or ${SHOW_ROW_KINDS.map((k) => `"${k}"`).join(', ')}) and "label"`}.`);
    }
    if (row) return { label: cue.label.trim(), ...row, ...(typeof cue.note === 'string' && cue.note ? { note: cue.note } : {}) };
    const values = cue.values && typeof cue.values === 'object' ? (cue.values as Record<string, unknown>) : {};
    if (Object.values(values).some((v) => typeof v !== 'string')) throw new UsageError(`${source} cue ${i + 1}: "values" must all be strings.`);
    if (cue.duration !== undefined && !isDuration(cue.duration)) throw new UsageError(`${source} cue ${i + 1}: "duration" must be a number of seconds from 0.5 to 86400.`);
    return {
      graphic: cue.graphic as string,
      label: cue.label.trim(),
      ...(Object.keys(values).length ? { values: values as Record<string, string> } : {}),
      ...(typeof cue.note === 'string' && cue.note ? { note: cue.note } : {}),
      ...(cue.duration !== undefined ? { duration: cue.duration } : {}),
    };
  });
}

/** Check the folders and pins given beside a rundown: their shape only (whether every name finds
 *  one cue is answered once the graphics are read, `handoverProblem`). `source` names where they
 *  came from in the refusal. */
function handoverFrom(raw: { folders?: unknown; pins?: unknown }, source: string): Handover {
  const read = readHandover(raw);
  if (typeof read === 'string') throw new UsageError(`${source}: ${read}`);
  return read;
}

/** Shared values and what follows them, as the file gives them. The deployment resolves every graphic,
 *  field and path before it writes anything (src/model/deliveredData.ts), so only the shape is read
 *  here. */
export interface SharedData {
  data?: Record<string, unknown>;
  bindings?: Record<string, Record<string, string>>;
}

function sharedFrom(raw: { data?: unknown; bindings?: unknown }, source: string): SharedData {
  const object = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v);
  for (const key of ['data', 'bindings'] as const) {
    if (raw[key] !== undefined && !object(raw[key])) throw new UsageError(`${source}: "${key}" must be an object.`);
  }
  return {
    ...(raw.data ? { data: raw.data as SharedData['data'] } : {}),
    ...(raw.bindings ? { bindings: raw.bindings as SharedData['bindings'] } : {}),
  };
}

/** The devices the OSC rows send to and the Google Sheets the bindings follow, as the file gives them: the
 *  deployment checks each (./showRows.ts). */
function listsFrom(raw: { devices?: unknown; sheets?: unknown }, source: string): Pick<RundownInput, 'devices' | 'sheets'> {
  const out: Pick<RundownInput, 'devices' | 'sheets'> = {};
  for (const [key, shape] of [['devices', '{ name, host?, port? }'], ['sheets', '{ name, link, shape }']] as const) {
    const list = raw[key];
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.some((d) => typeof d !== 'object' || d === null || Array.isArray(d))) throw new UsageError(`${source}: "${key}" must be a list of ${shape}.`);
    if (list.length) out[key] = list as Array<Record<string, unknown>>;
  }
  return out;
}

/** A package waits on Home as graphics with their cues, folders and pins: shared data, device cues and
 *  clips have no place in it. */
export function refuseSaveOnly(rundown: SharedData & { devices?: unknown; sheets?: unknown } | undefined, cues: readonly RundownCue[] | undefined, source: string): void {
  if (rundown?.devices || cues?.some((c) => c.graphic === undefined)) throw new UsageError(`${source}: device cues, clips and "devices" come with a production made by save, and a package cannot carry them.`);
  if (rundown?.data || rundown?.bindings || rundown?.sheets) throw new UsageError(`${source}: "data", "bindings" and "sheets" come with a production made by save, and a package cannot carry them.`);
}

/** A rundown's cues, with the folders, pins and shared data it hands over when it is the object form. */
export interface RundownInput extends Handover, SharedData {
  cues: RundownCue[];
  devices?: Array<Record<string, unknown>>;
  sheets?: Array<Record<string, unknown>>;
}

/** What the object form takes: any other key would be lost without a word. */
const RUNDOWN_KEYS = ['cues', 'folders', 'pins', 'data', 'bindings', 'devices', 'sheets'];

/** Check a rundown as given: a list of cues, or `{ cues, folders?, pins?, data?, bindings?, devices?, sheets? }` to hand
 *  those over with them (show-control-surfaces AC-6). `source` names where it came from in the
 *  refusal (`--rundown`, or the MCP argument). */
export function rundownInput(raw: unknown, source: string): RundownInput {
  if (Array.isArray(raw)) return { cues: rundownFrom(raw, source) };
  if (!raw || typeof raw !== 'object' || !('cues' in raw)) throw new UsageError(`${source}: expected a list of cues, or { "cues": [...], "folders"?: [...], "pins"?: [...], "data"?: {...}, "bindings"?: {...}, "devices"?: [...], "sheets"?: [...] }.`);
  const stray = Object.keys(raw).find((k) => !RUNDOWN_KEYS.includes(k));
  if (stray !== undefined) throw new UsageError(`${source}: a rundown has no "${stray}". It takes ${RUNDOWN_KEYS.map((k) => `"${k}"`).join(', ')}.`);
  const object = raw as { cues: unknown; folders?: unknown; pins?: unknown; data?: unknown; bindings?: unknown; devices?: unknown; sheets?: unknown };
  return { cues: rundownFrom(object.cues, source), ...handoverFrom(object, source), ...sharedFrom(object, source), ...listsFrom(object, source) };
}

/** A rundown given as a spreadsheet, unread: its columns mean nothing without the graphic. */
export interface RundownSheet {
  fileName: string;
  bytes: Uint8Array;
}

const isSheet = (file: string) => /\.(csv|tsv|xlsx)$/i.test(file);

/** `--rundown <file>` for a delivery of `packages` packages: the spreadsheet, or the checked rundown. */
export async function readDeliveryRundown(file: string, packages: number): Promise<{ sheet: RundownSheet } | { rundown: RundownInput }> {
  if (!isSheet(file)) return { rundown: await readRundown(file) };
  if (packages > 1) throw new UsageError(`--rundown ${file}: a spreadsheet fills the cues of one graphic. Give one package, or a JSON rundown.`);
  try {
    return { sheet: { fileName: path.basename(file), bytes: await fs.readFile(path.resolve(file)) } };
  } catch (e) {
    throw new UsageError(`--rundown ${file}: not readable (${e instanceof Error ? e.message : String(e)}).`);
  }
}

/** A spreadsheet's rows as cues of `graphic`, or the sentence that refuses it. */
export async function cuesFromSheet(sheet: RundownSheet, graphic: string, template: SpxTemplate, bridge: BridgeClient, log: (line: string) => void): Promise<RundownCue[] | string> {
  const read = await bridge.sheetCues(template, sheet.bytes, sheet.fileName);
  if (!read.ok) return `${sheet.fileName}: ${read.error}`;
  const timed = read.cues.filter((c) => c.duration !== undefined).length;
  log(`${sheet.fileName}: ${read.cues.length} cue${read.cues.length === 1 ? '' : 's'}${timed ? `, ${timed} with a Duration` : ''}.${read.ignored.length ? ` Ignored column${read.ignored.length === 1 ? '' : 's'}: ${read.ignored.join(', ')}.` : ''}${read.note ? ` ${read.note}` : ''}`);
  return read.cues.map((c) => ({ graphic, label: c.label, values: c.values, ...(c.duration !== undefined ? { duration: c.duration } : {}) }));
}

/** Read and check a rundown file (`--rundown <file.json>`), in either form `rundownInput` takes. */
export async function readRundown(file: string): Promise<RundownInput> {
  if (isSheet(file)) throw new UsageError(`--rundown ${file}: only save and pack read a spreadsheet. To see its cues without sending anything, use pack with --out.`);
  let raw: unknown;
  try {
    raw = JSON.parse(await fs.readFile(path.resolve(file), 'utf8'));
  } catch (e) {
    throw new UsageError(`--rundown ${file}: not readable JSON (${e instanceof Error ? e.message : String(e)}).`);
  }
  return rundownInput(raw, '--rundown');
}

/** What `noacg validate --rundown` says of a rundown: its folders and pins against its own rows,
 *  plus the default row (labelled with its name) of each graphic in `alongside` the rundown never
 *  names - the package validated with it. A graphic saved or packed with it that is not given here
 *  adds such a row too, which only save and pack see: so a cue label no row has and no graphic of
 *  the rundown is named comes back in `unresolved` (save and pack settle it, by name) rather than
 *  as a problem. `problem` is what fails whatever is saved with it; null when nothing does. */
export function rundownProblem(rundown: RundownInput, alongside: readonly string[] = []): { problem: string | null; unresolved: string[] } {
  const named = new Set([...rundown.cues.flatMap((c) => c.graphic ?? []), ...alongside]);
  const labels = new Set(rundown.cues.map((c) => c.label.trim() || (c.graphic ?? '')));
  const asked = [...(rundown.folders ?? []).flatMap((f) => f.cues), ...(rundown.pins ?? []).flatMap((p) => ('cue' in p ? [p.cue] : []))];
  const pinned = (rundown.pins ?? []).flatMap((p) => ('graphic' in p ? [p.graphic] : []));
  const unresolved = [...new Set([...asked.filter((l) => !labels.has(l)), ...pinned].filter((l) => !named.has(l)))];
  return { problem: handoverProblem(rundown, rundown.cues, [...alongside, ...unresolved]), unresolved };
}

/** The rundown as `noacg inspect --rundown` prints it: its rows, then its folders and pins. */
export function describeRundown(rundown: RundownInput): string {
  const lines = [`Rundown (${rundown.cues.length})`];
  rundown.cues.forEach((c, i) => lines.push(`  ${i + 1}. ${c.label}  (${c.graphic ?? `${SHOW_ROW_KINDS.find((k) => c[k])}${c.clip ? ', file to choose' : ', locked'}`})${c.duration === undefined ? '' : `, out after ${c.duration} s`}`));
  if (rundown.devices) lines.push('', `Devices (${rundown.devices.length})`, ...rundown.devices.map((d) => `  ${String(d.name)}: ${d.host ? `${String(d.host)}${d.port === undefined ? '' : `:${String(d.port)}`}` : 'address to fill in'}`));
  if (rundown.sheets) lines.push('', `Google Sheets (${rundown.sheets.length})`, ...rundown.sheets.map((s) => `  ${String(s.name)}, read as ${String(s.shape)}`));
  const folders = rundown.folders ?? [];
  lines.push('', `Folders (${folders.length})`);
  if (!folders.length) lines.push('  (none)');
  for (const f of folders) lines.push(`  ${f.name} - ${f.mode === 'together' ? 'All together' : 'One by one'}: ${f.cues.join(', ')}`);
  const pins = rundown.pins ?? [];
  lines.push('', `Pins (${pins.length})`);
  if (!pins.length) lines.push('  (none)');
  pins.forEach((p, i) => lines.push(`  ${i + 1}. ${'cue' in p ? 'cue' : 'folder' in p ? 'folder' : 'live controls of'} "${pinTarget(p)}"`));
  const bound = Object.entries(rundown.bindings ?? {}).flatMap(([graphic, fields]) => Object.entries(fields).map(([field, path]) => `  ${graphic} ${field} follows ${path}`));
  if (bound.length) lines.push('', `Shared data (${bound.length})`, ...bound);
  return lines.join('\n');
}
