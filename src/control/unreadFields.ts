// A CONNECTED FIELD WITH NOTHING TO SHOW YET (#4119, docs/PRODUCTION_DATA_PLAN.md §2.7).
//
// A bound field's value comes from the production's tree. While its path holds nothing (a file only
// a teammate's computer can read, a Sheet not read yet, a shared value nobody set) the cue's own
// value is what a Take would air. That value may not go when it is the graphic's authored sample: an
// invented headline or name looks like the real one. For a field a SOURCE fills, no text of its own
// goes: it was there before the source was connected, or is the sample of an older copy of the graphic,
// and nothing on the page tells either from the source's value. Text typed for a shared value nobody
// set may go. So a Take is refused with the reason, as a live candidate that does not resolve is
// (control/selectionAir.ts), an Update leaves the field as air has it, and PREVIEW shows a field its
// source has not filled blank.
//
// Not a sample: a blank default, a number's 0, a colour, a choice and a switch, which are how the
// graphic is set up. Runtime imports carry `.ts` so Node resolves them.

import { formatValue, getPath, sourceIdOf, type JsonObject, type JsonValue } from '../model/productionData.ts';
import type { FieldDescriptor } from '../model/fieldModel';
import type { DeclaredRead } from '../model/ografTyped';

/** A field that can hold a sample: its words, and the text it was authored with (null: none). */
export interface SampleField {
  key: string;
  label: string;
  sample: JsonValue;
}

const SAMPLE_KINDS: readonly FieldDescriptor['kind'][] = ['text', 'lines', 'number', 'image'];

const isBlank = (v: JsonValue): boolean =>
  v === null || typeof v === 'boolean' || (typeof v === 'object' ? Object.keys(v).length === 0 : String(v).trim() === '' || Number(v) === 0);

/** The fields of a graphic that can hold a sample. */
export const nativeSamples = (fields: readonly FieldDescriptor[]): SampleField[] =>
  fields
    .filter((f) => SAMPLE_KINDS.includes(f.kind))
    .map((f) => ({ key: f.key, label: f.label, sample: f.defaultValue as JsonValue }));

/** The same for a cue with typed OGraf data: the defaults its graphic declares. */
export const typedSamples = (declared: DeclaredRead): SampleField[] =>
  (declared.status === 'ok' ? (declared.fields?.properties ?? []) : []).flatMap(({ key, node }) =>
    node.colour || node.enum ? [] : [{ key, label: node.title ?? key, sample: node.default ?? null }],
  );

/**
 * The connected fields that would air text which is not their data: the path holds nothing, and what
 * the cue has instead is the graphic's sample or, for a field a source fills, any text at all. `samples` is asked only when a path holds nothing, so a
 * production whose values are all there costs a lookup per field.
 */
export function unreadFields(o: {
  bound: Readonly<Record<string, string>> | undefined;
  tree: JsonObject;
  values: Readonly<Record<string, JsonValue>>;
  samples: () => readonly SampleField[];
  /** Typed OGraf data sends any value that is there as it is, an object included; native fields send
   *  only what reads as text. */
  typed?: boolean;
}): SampleField[] {
  const empty = Object.keys(o.bound ?? {}).filter((key) => {
    const value = getPath(o.tree, o.bound![key]);
    return o.typed ? value === undefined : formatValue(value) === null;
  });
  if (empty.length === 0) return [];
  const same = (a: JsonValue, b: JsonValue) => (typeof a === 'object' || typeof b === 'object' ? JSON.stringify(a) === JSON.stringify(b) : String(a) === String(b));
  return o.samples().filter((f) => {
    if (!empty.includes(f.key)) return false;
    // A typed null is sent as null, not as the default.
    const own = o.values[f.key] === undefined ? f.sample : o.values[f.key];
    return !isBlank(own) && (sourceIdOf(o.bound![f.key]) !== null || same(own, f.sample));
  });
}

/** Whether a published page still has the shared values to read. With no key to read them by (`null`:
 *  signed out, or not this account's production) it stays on its own copy for good, and nothing is on
 *  its way. */
export const valuesOnTheWay = (published: boolean, data: { dataKey: string | null | undefined; treeRead: boolean }): boolean =>
  published && !data.treeRead && data.dataKey !== null;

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
