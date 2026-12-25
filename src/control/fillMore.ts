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
  /** Names enough of the graphic to be ticked at first: two or more of its fields, and over half. */
  clear: boolean;
}

/** The graphics this source could fill as well. One that follows anything already is left alone. */
export function fillMatches(
  graphics: readonly { name: string; fields: FieldDescriptor[] }[],
  offered: readonly OfferedValue[],
  bindings: ProductionBindings | undefined,
  refuses: (graphic: string, fieldId: string) => boolean,
  /** Whether a field can take a value's text (control/sheetSource.ts `fieldValue`). */
  holds: (field: FieldDescriptor, text: string) => boolean,
): FillMatch[] {
  // By name alone: a Field ID ("f0") names a field of the one graphic its rows were made for.
  const named = offered.map(({ path, label, sample }) => ({ path, label, sample }));
  return graphics.flatMap(({ name, fields }) => {
    if (Object.keys(bindings?.[name] ?? {}).length > 0) return [];
    const open = fields.filter((d) => d.kind !== 'image' && !refuses(name, d.key));
    const byKey = new Map(open.map((d) => [d.key, d]));
    const entries = mappingEntries(name, proposeMapping(open, named, {}, () => false, (key, text) => holds(byKey.get(key)!, text)), {});
    return entries.length === 0 ? [] : [{ graphic: name, entries, of: open.length, clear: entries.length > 1 && entries.length * 2 > open.length }];
  });
}
