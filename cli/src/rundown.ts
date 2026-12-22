// THE PREPARED RUNDOWN an agent hands over with its graphics (`--rundown <file.json>` on save,
// pack, validate and inspect, and the MCP verbs' `rundown`): a list of cues, or
// `{ cues, folders?, pins? }` to hand the operator folders and pins as well
// (docs/work-specs/show-control-surfaces/spec.md AC-6, cli/src/handover.ts).

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { UsageError } from './output.js';
import { isNativeBoardCue, type ShowBoard } from './showBoard.js';
import { handoverProblem, readHandover, type Handover } from './handover.js';

/** One row of the prepared rundown: which graphic, the cue's label, its field values. */
export interface RundownCue {
  graphic: string;
  label: string;
  values?: Record<string, string>;
  note?: string;
}

/** Check a rundown: a list of { graphic, label, values?, note? }. `source` names where it came
 *  from in the refusal (`--rundown cues.json`, or the MCP argument). */
function rundownFrom(raw: unknown, source: string, board?: ShowBoard): RundownCue[] {
  if (!Array.isArray(raw)) throw new UsageError(`${source}: expected a JSON array of cues.`);
  return raw.map((c, i) => {
    const cue = (c ?? {}) as Record<string, unknown>;
    if (typeof cue.graphic !== 'string' || typeof cue.label !== 'string' || !cue.label.trim()) {
      throw new UsageError(`${source} cue ${i + 1}: needs "graphic" (a graphic's name) and "label".`);
    }
    // Check before reducing a row to the CLI's plain cue format.
    if (board?.controls.some((c) => c.graphic === cue.graphic) && !isNativeBoardCue(cue)) {
      throw new UsageError(`${source} cue ${i + 1}: the dashboard needs an ordinary cue for "${cue.graphic}".`);
    }
    const values = cue.values && typeof cue.values === 'object' ? (cue.values as Record<string, unknown>) : {};
    if (Object.values(values).some((v) => typeof v !== 'string')) throw new UsageError(`${source} cue ${i + 1}: "values" must all be strings.`);
    return {
      graphic: cue.graphic,
      label: cue.label.trim(),
      ...(Object.keys(values).length ? { values: values as Record<string, string> } : {}),
      ...(typeof cue.note === 'string' && cue.note ? { note: cue.note } : {}),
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
export function rundownInput(raw: unknown, source: string, board?: ShowBoard): RundownInput {
  if (Array.isArray(raw)) return { cues: rundownFrom(raw, source, board) };
  if (!raw || typeof raw !== 'object' || !('cues' in raw)) throw new UsageError(`${source}: expected a list of cues, or { "cues": [...], "folders"?: [...], "pins"?: [...] }.`);
  const object = raw as { cues: unknown; folders?: unknown; pins?: unknown };
  return { cues: rundownFrom(object.cues, source, board), ...handoverFrom(object, source) };
}

/** Read and check a rundown file (`--rundown <file.json>`), in either form `rundownInput` takes. */
export async function readRundown(file: string, board?: ShowBoard): Promise<RundownInput> {
  let raw: unknown;
  try {
    raw = JSON.parse(await fs.readFile(path.resolve(file), 'utf8'));
  } catch (e) {
    throw new UsageError(`--rundown ${file}: not readable JSON (${e instanceof Error ? e.message : String(e)}).`);
  }
  return rundownInput(raw, '--rundown', board);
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
  rundown.cues.forEach((c, i) => lines.push(`  ${i + 1}. ${c.label}  (${c.graphic})`));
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
