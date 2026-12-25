// ONE SHEET, SEVERAL GRAPHICS. A sheet or a file connected to one graphic is read once more, and every
// other graphic of the production whose field titles it names is offered it: the Data tab ticks the
// clear ones, and one press connects what is ticked. The names decide, by the rule Connect data
// proposes with (model/productionData.ts `proposeMapping`); nothing is guessed.
//
// Pure: the Data tab reads the source and writes (model/shows.ts `connectMoreGraphics`).

import { mappingEntries, proposeMapping, type BindingEntry, type OfferedValue, type ProductionBindings } from '../model/productionData.ts';
import type { FieldDescriptor } from '../model/fieldModel.ts';

export interface FillMatch {
  graphic: string;
  entries: BindingEntry[];
  /** How many fields the graphic has that could follow a value. */
  of: number;
  /** Its cues hold different values in these fields, and connected they would all show the source's. */
  differs: boolean;
  /** Ticked at first: two or more of its fields are named, over half of them, each by a row of its own,
   *  and its cues do not differ. */
  clear: boolean;
}

/** The graphics this source could fill as well. One that follows anything already is left alone. */
export function fillMatches(
  graphics: readonly { name: string; fields: FieldDescriptor[]; cues: readonly Readonly<Record<string, unknown>>[] }[],
  offered: readonly OfferedValue[],
  bindings: ProductionBindings | undefined,
  refuses: (graphic: string, fieldId: string) => boolean,
  /** Whether a field can take a value's text (control/sheetSource.ts `fieldValue`). */
  holds: (field: FieldDescriptor, text: string) => boolean,
): FillMatch[] {
  // By name alone: a Field ID ("f0") names a field of the one graphic its rows were made for.
  const named = offered.map(({ path, label, sample }) => ({ path, label, sample }));
  return graphics.flatMap(({ name, fields, cues }) => {
    if (Object.keys(bindings?.[name] ?? {}).length > 0) return [];
    const open = fields.filter((d) => d.kind !== 'image' && !refuses(name, d.key));
    const byKey = new Map(open.map((d) => [d.key, d]));
    const entries = mappingEntries(name, proposeMapping(open, named, {}, () => false, (key, text) => holds(byKey.get(key)!, text)), {});
    if (entries.length === 0) return [];
    const differs = entries.some((e) => new Set(cues.map((values) => String(values[e.fieldId] ?? ''))).size > 1);
    const rows = new Set(entries.map((e) => e.path)).size;
    return [{ graphic: name, entries, of: open.length, differs, clear: rows > 1 && rows === entries.length && entries.length * 2 > open.length && !differs }];
  });
}
