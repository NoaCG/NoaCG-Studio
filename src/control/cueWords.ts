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
  /** What the row reads; empty when it has no words, and the row reads the graphic's name. */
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

const shown = (row: readonly string[], fields: readonly number[]): string => fields.map((i) => row[i]).filter(Boolean).join(' · ');

/** The fields, two at most, that tell these cues apart best; none when every field reads the same. */
function tellingFields(fields: readonly WordField[], rows: readonly (readonly string[])[]): number[] {
  const picked: number[] = [];
  let told = 1;
  // Numbers only fill a place the words leave: a score that moves in the show must not change which
  // field the other rows read.
  for (const numbers of [false, true]) {
    while (picked.length < SHOWN) {
      let best = -1;
      fields.forEach((f, i) => {
        if ((f.kind === 'number') !== numbers) return;
        const now = new Set(rows.map((row) => shown(row, [...picked, i]))).size;
        if (now > told) [best, told] = [i, now];
      });
      if (best < 0) break;
      picked.push(best);
    }
  }
  return picked;
}

/**
 * Each cue's words, by its id.
 *
 * A cue reads its first two texts (a name and a title) while no other cue of the graphic reads the
 * same. Cues that would read alike show the values in which THEY differ instead, a choice included: a
 * graphic holding a whole tournament has the same first texts in every cue, and they name a match the
 * cue does not show. A cue that differs in nothing, or whose telling value is still blank, reads the
 * graphic's name, never the shared texts.
 */
export function cueWords(fields: readonly WordField[], cues: readonly CueValues[]): Map<string, CueWords> {
  const texts = fields.map((f, i) => (f.kind === 'text' || f.kind === 'lines' ? i : -1)).filter((i) => i >= 0);
  const alike = new Map<string, { id: string; row: string[] }[]>();
  for (const { id, values } of cues) {
    const row = fields.map((f) => wordOf(f, values));
    const first = shown(row, texts.filter((i) => row[i]).slice(0, SHOWN));
    const same = alike.get(first);
    if (same) same.push({ id, row });
    else alike.set(first, [{ id, row }]);
  }
  const out = new Map<string, CueWords>();
  for (const [first, group] of alike) {
    const picked = group.length > 1 ? tellingFields(fields, group.map((c) => c.row)) : null;
    for (const c of group) out.set(c.id, { row: picked ? shown(c.row, picked) : first, first });
  }
  return out;
}

/** `cueWords` that keeps each graphic's last answer and gives it again while its fields and every cue's
 *  values are the same, so a click that changes no text reads no text. */
export function keptCueWords(): (graphic: string, fields: readonly WordField[], cues: readonly CueValues[]) => Map<string, CueWords> {
  const kept = new Map<string, { fields: readonly WordField[]; cues: readonly CueValues[]; words: Map<string, CueWords> }>();
  return (graphic, fields, cues) => {
    const last = kept.get(graphic);
    if (last && last.fields === fields && sameCues(last.cues, cues)) return last.words;
    // The values are copied: a caller may write into its own.
    const words = cueWords(fields, cues);
    kept.set(graphic, { fields, cues: cues.map((c) => ({ id: c.id, values: { ...c.values } })), words });
    return words;
  };
}

function sameCues(a: readonly CueValues[], b: readonly CueValues[]): boolean {
  return a.length === b.length && a.every((c, i) => c.id === b[i].id && sameValues(c.values, b[i].values));
}

function sameValues(a: CueValues['values'], b: CueValues['values']): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && a[k] === b[k]);
}
