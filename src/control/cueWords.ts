import type { FieldDescriptor } from '../model/fieldModel';

/** The grey words after a cue's name in the rundown (#4953): what tells the cues of one graphic apart. */

/** The fields that read as words in a row, in the template's order. */
export type WordField = Pick<FieldDescriptor, 'key' | 'kind' | 'options'> & { defaultValue: string };

/** One cue of a graphic, with the values its Take would air. */
export interface CueValues {
  id: string;
  values: Readonly<Record<string, string>>;
}

export interface CueWords {
  /** What the row reads; empty when nothing tells the cue apart, and the row reads the graphic's name. */
  row: string;
  /** Its first two texts whatever the row reads, so the find still knows the cue by them. */
  first: string;
}

const SHOWN = 2;

export const wordFieldsOf = (descriptors: readonly FieldDescriptor[]): WordField[] =>
  descriptors
    .filter((d) => d.kind === 'text' || d.kind === 'lines' || d.kind === 'select' || d.kind === 'number')
    .map((d) => ({ key: d.key, kind: d.kind, options: d.options, defaultValue: String(d.defaultValue ?? '') }));

/** A field as a row reads it: its first line, and a choice by its label. */
function wordOf(field: WordField, values: CueValues['values']): string {
  const value = values[field.key] ?? field.defaultValue;
  const said = field.kind === 'select' ? (field.options?.find((o) => String(o.value) === value)?.label ?? value) : value;
  return said.split('\n')[0].replace(/\s+/g, ' ').trim();
}

/** How many of the cues a row can tell apart by these fields. */
const apart = (rows: readonly (readonly string[])[], fields: readonly number[]): number =>
  new Set(rows.map((row) => JSON.stringify(fields.map((i) => row[i])))).size;

/** The fields, two at most, that tell these cues apart best; none when every field reads the same. */
function tellingFields(fields: readonly WordField[], rows: readonly (readonly string[])[]): number[] {
  // On a tie a word goes before a number, then the template's order.
  const order = fields.map((_, i) => i).sort((a, b) => Number(fields[a].kind === 'number') - Number(fields[b].kind === 'number') || a - b);
  const picked: number[] = [];
  let told = 1;
  while (picked.length < SHOWN) {
    let best = -1;
    for (const i of order) {
      const now = apart(rows, [...picked, i]);
      if (now > told) [best, told] = [i, now];
    }
    if (best < 0) break;
    picked.push(best);
  }
  return picked;
}

/**
 * Each cue's words, by its id.
 *
 * A cue reads its first two texts (a name and a title) while no other cue of the graphic reads the
 * same. Cues that would read alike show the values in which THEY differ instead, a choice included: a
 * graphic holding a whole tournament has the same first texts in every cue, and they name a match the
 * cue does not show. Cues that differ in nothing read as the graphic's name.
 */
export function cueWords(fields: readonly WordField[], cues: readonly CueValues[]): Map<string, CueWords> {
  const texts = fields.map((f, i) => (f.kind === 'text' || f.kind === 'lines' ? i : -1)).filter((i) => i >= 0);
  const alike = new Map<string, { id: string; row: string[] }[]>();
  for (const { id, values } of cues) {
    const row = fields.map((f) => wordOf(f, values));
    const first = texts.map((i) => row[i]).filter(Boolean).slice(0, SHOWN).join(' · ');
    const same = alike.get(first);
    if (same) same.push({ id, row });
    else alike.set(first, [{ id, row }]);
  }
  const out = new Map<string, CueWords>();
  for (const [first, group] of alike) {
    const picked = group.length > 1 ? tellingFields(fields, group.map((c) => c.row)) : null;
    for (const c of group) out.set(c.id, { row: picked ? picked.map((i) => c.row[i]).filter(Boolean).join(' · ') : first, first });
  }
  return out;
}
