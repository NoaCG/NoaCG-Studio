// THE PREPARED RUNDOWN an agent hands over with its graphics (`--rundown <file.json>` on save,
// pack, validate and inspect, and the MCP verbs' `rundown`): a list of cues, or
// `{ cues, folders?, pins? }` to hand the operator folders and pins as well
// (docs/work-specs/show-control-surfaces/spec.md AC-6, cli/src/handover.ts).
//
// Save and pack also take a SPREADSHEET (.csv, .tsv, .xlsx) for their one graphic: a cue per row,
// read by the deployment's own import (src/control/sheetCues.ts) once the graphic is.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { BridgeClient, SpxTemplate } from './bridgeClient.js';
import { UsageError } from './output.js';
import { handoverProblem, readHandover, type Handover } from './handover.js';

/** One row of the prepared rundown: which graphic, the cue's label, its field values. */
export interface RundownCue {
  graphic: string;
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
    if (typeof cue.graphic !== 'string' || typeof cue.label !== 'string' || !cue.label.trim()) {
      throw new UsageError(`${source} cue ${i + 1}: needs "graphic" (a graphic's name) and "label".`);
    }
    const values = cue.values && typeof cue.values === 'object' ? (cue.values as Record<string, unknown>) : {};
    if (Object.values(values).some((v) => typeof v !== 'string')) throw new UsageError(`${source} cue ${i + 1}: "values" must all be strings.`);
    if (cue.duration !== undefined && !isDuration(cue.duration)) throw new UsageError(`${source} cue ${i + 1}: "duration" must be a number of seconds from 0.5 to 86400.`);
    return {
      graphic: cue.graphic,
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

/** A rundown's cues, with the folders and pins it hands over when it is the object form. */
export interface RundownInput extends Handover {
  cues: RundownCue[];
}

/** Check a rundown as given: a list of cues, or `{ cues, folders?, pins? }` to hand folders and
 *  pins over with them (show-control-surfaces AC-6). `source` names where it came from in the
 *  refusal (`--rundown`, or the MCP argument). */
export function rundownInput(raw: unknown, source: string): RundownInput {
  if (Array.isArray(raw)) return { cues: rundownFrom(raw, source) };
  if (!raw || typeof raw !== 'object' || !('cues' in raw)) throw new UsageError(`${source}: expected a list of cues, or { "cues": [...], "folders"?: [...], "pins"?: [...] }.`);
  const object = raw as { cues: unknown; folders?: unknown; pins?: unknown };
  return { cues: rundownFrom(object.cues, source), ...handoverFrom(object, source) };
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

/** Why these cues cannot go to this deployment, or null: one from before durations would drop them and
 *  leave each graphic on air. */
export async function durationProblem(cues: readonly RundownCue[] | undefined, bridge: BridgeClient): Promise<string | null> {
  if (!cues?.some((c) => c.duration !== undefined) || (await bridge.timesCues())) return null;
  return 'the rundown sets a duration, which this NoaCG cannot keep yet. Leave durations out, and set the timing in the studio.';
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
  const named = new Set([...rundown.cues.map((c) => c.graphic), ...alongside]);
  const labels = new Set(rundown.cues.map((c) => c.label.trim() || c.graphic));
  const asked = [...(rundown.folders ?? []).flatMap((f) => f.cues), ...(rundown.pins ?? []).flatMap((p) => ('cue' in p ? [p.cue] : []))];
  const unresolved = [...new Set(asked.filter((l) => !labels.has(l) && !named.has(l)))];
  return { problem: handoverProblem(rundown, rundown.cues, [...alongside, ...unresolved]), unresolved };
}

/** The rundown as `noacg inspect --rundown` prints it: its rows, then its folders and pins. */
export function describeRundown(rundown: RundownInput): string {
  const lines = [`Rundown (${rundown.cues.length})`];
  rundown.cues.forEach((c, i) => lines.push(`  ${i + 1}. ${c.label}  (${c.graphic})${c.duration === undefined ? '' : `, out after ${c.duration} s`}`));
  const folders = rundown.folders ?? [];
  lines.push('', `Folders (${folders.length})`);
  if (!folders.length) lines.push('  (none)');
  for (const f of folders) lines.push(`  ${f.name} - ${f.mode === 'together' ? 'All together' : 'One by one'}: ${f.cues.join(', ')}`);
  const pins = rundown.pins ?? [];
  lines.push('', `Pins (${pins.length})`);
  if (!pins.length) lines.push('  (none)');
  pins.forEach((p, i) => lines.push(`  ${i + 1}. ${'cue' in p ? `cue "${p.cue}"` : `folder "${p.folder}"`}`));
  return lines.join('\n');
}
