// A CONNECTED FIELD WITH NOTHING TO SHOW YET (#4119, docs/PRODUCTION_DATA_PLAN.md §2.7).
//
// A bound field's value comes from the production's tree. While its path holds nothing (a file only
// a teammate's computer can read, a Sheet not read yet, a shared value nobody set) the cue's own
// value is what a Take would air. Text the operator typed there may go. The graphic's authored
// sample may not: it is an invented headline or name, and it looks like the real one. So a Take is
// refused with the reason, as a live candidate that does not resolve is (control/selectionAir.ts), an
// Update leaves the field as air has it, and PREVIEW shows a field its source has not filled blank.
//
// Not a sample: a blank default, a number's 0, a colour, a choice and a switch, which are how the
// graphic is set up. Runtime imports carry `.ts` so Node resolves them.

import { formatValue, getPath, sourceIdOf, type JsonObject, type JsonValue } from '../model/productionData.ts';
import type { FieldDescriptor } from '../model/fieldModel';
import type { DeclaredRead } from '../model/ografTyped';

/** A field as this file judges it: its words, and the sample it was authored with, if it has one. */
export interface SampleField {
  key: string;
  label: string;
  sample: JsonValue;
}

const SAMPLE_KINDS: readonly FieldDescriptor['kind'][] = ['text', 'lines', 'number', 'image'];

const isBlank = (v: JsonValue): boolean =>
  v === null || typeof v === 'boolean' || (typeof v === 'object' ? Object.keys(v).length === 0 : String(v).trim() === '' || Number(v) === 0);

/** The fields of a graphic that hold a sample when nothing else fills them. */
export const nativeSamples = (fields: readonly FieldDescriptor[]): SampleField[] =>
  fields
    .filter((f) => SAMPLE_KINDS.includes(f.kind) && !isBlank(f.defaultValue as JsonValue))
    .map((f) => ({ key: f.key, label: f.label, sample: f.defaultValue as JsonValue }));

/** The same for a cue with typed OGraf data: the defaults its graphic declares. */
export const typedSamples = (declared: DeclaredRead): SampleField[] =>
  (declared.status === 'ok' ? (declared.fields?.properties ?? []) : []).flatMap(({ key, node }) =>
    node.default === undefined || node.colour || node.enum || isBlank(node.default) ? [] : [{ key, label: node.title ?? key, sample: node.default }],
  );

/**
 * The connected fields that would air the graphic's sample: the path holds nothing, and the cue's own
 * value is the authored one or none. `samples` is asked only when a path holds nothing, so a
 * production whose values are all there costs a lookup per field.
 */
export function unreadFields(o: {
  bound: Readonly<Record<string, string>> | undefined;
  tree: JsonObject;
  values: Readonly<Record<string, JsonValue>>;
  samples: () => readonly SampleField[];
}): SampleField[] {
  const empty = Object.keys(o.bound ?? {}).filter((key) => {
    const value = getPath(o.tree, o.bound![key]);
    return value === undefined || value === null || (typeof value === 'object' && formatValue(value) === null);
  });
  if (empty.length === 0) return [];
  const same = (a: JsonValue, b: JsonValue) => (typeof a === 'object' || typeof b === 'object' ? JSON.stringify(a) === JSON.stringify(b) : String(a) === String(b));
  return o.samples().filter((f) => empty.includes(f.key) && (o.values[f.key] === undefined || same(o.values[f.key], f.sample)));
}

/** Why a cue with those fields is not taken, or null when there are none. */
export function unreadReason(
  unread: readonly SampleField[],
  bound: Readonly<Record<string, string>> | undefined,
  sources: readonly { id: string; label: string }[] | undefined,
): string | null {
  const first = unread[0];
  if (!first) return null;
  const sourceId = sourceIdOf(bound?.[first.key]);
  const source = sourceId === null ? undefined : sources?.find((s) => s.id === sourceId);
  const what = `“${first.label}”${unread.length > 1 ? ` and ${unread.length - 1} more` : ''} ${unread.length > 1 ? 'have' : 'has'}`;
  return source ? `Not ready: ${what} nothing from ${source.label} yet.` : `Not ready: ${what} no shared value yet.`;
}
