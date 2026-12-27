// "MAKE MY SHEET" (docs/work-specs/type-on-graphic/spec.md, "The workbook that looks like its graphics",
// part 2): which kit's workbook a production takes, which graphics it would fill, and what would change.
//
// Pure: components/home/MakeSheet.tsx reads the file and shows this; model/shows.ts `connectNewSheet`
// makes the list again inside the one write.

import type { FieldDescriptor } from '../model/fieldModel';
import type { BindingEntry, OfferedValue, ProductionBindings } from '../model/productionData';
import { ownReaderHolds } from '../model/ownReaderHolds';
import { preparedMessageField, ownSheetGraphics, type Show } from '../model/shows';
import { collectionFields } from '../model/productionData';
import { eventButtons, fieldDescriptors } from './controlModel';
import { fillMatches } from './fillMore';
import { KIT_SHEETS, type KitSheet } from './kitSheets';
import { fieldValue } from './sheetSource';

/** A production as this list needs it. */
export interface SheetView {
  graphics: { name: string; fields: FieldDescriptor[]; cues: { label: string; values: Record<string, string> }[]; reads: boolean }[];
  bindings: ProductionBindings | undefined;
  refuses: (graphic: string, fieldId: string) => boolean;
}

export interface SheetPlan {
  /** One entry for each field that would follow a row. */
  entries: BindingEntry[];
  /** The graphics filled, by name. */
  fills: string[];
  /** The graphics left as they are, and why. */
  left: { graphic: string; why: string }[];
  /** Every cue value that would show another text. */
  changes: { graphic: string; cue: string; fieldId: string; from: string; to: string }[];
}

/** The fields a graphic's own buttons change: the score, a clock, a penalty. */
export function pressedFields(js: string): Set<string> {
  return new Set(eventButtons(js).flatMap((b) => [b.adjust, b.set, b.add, b.remove].flatMap((moved) => Object.keys(moved ?? {}))));
}

export function sheetView(show: Show): SheetView {
  const own = new Set([...ownSheetGraphics(show), ...ownReaderHolds(show.id)]);
  const pressed = new Map(show.graphics.map((g) => [g.name, pressedFields(g.template.js ?? '')]));
  return {
    graphics: show.graphics.map((g) => {
      const fields = fieldDescriptors(g.template.fields ?? []);
      return {
        name: g.name,
        fields,
        // What a cue shows: its own value, else the graphic's.
        cues: (show.cues ?? [])
          .filter((c) => c.sourceId === g.id)
          .map((c) => ({ label: c.label, values: Object.fromEntries(fields.map((d) => [d.key, String(c.values?.[d.key] ?? d.defaultValue ?? '')])) })),
        reads: own.has(g.name),
      };
    }),
    bindings: show.bindings,
    refuses: (graphic, field) => pressed.get(graphic)?.has(field) || preparedMessageField(show, graphic, field) || collectionFields(show.collections, graphic).has(field),
  };
}

/** Spaces beside a "|" and empty lines at the end of a list are nothing a graphic shows. */
export const plainText = (d: FieldDescriptor, text: string): string =>
  d.kind === 'lines' ? text.replace(/\r\n?/g, '\n').replace(/[ \t]*\|[ \t]*/g, '|').replace(/[ \t]+$/gm, '').replace(/\n+$/, '') : text;

/** What a workbook with these rows would fill and change. `holds` false only names, before a file is read. */
export function planSheet(view: SheetView, offered: readonly OfferedValue[], named = false): SheetPlan {
  const open = view.graphics.filter((g) => !g.reads);
  const matches = new Map(
    fillMatches(
      open.map((g) => ({ name: g.name, fields: g.fields, cues: g.cues.map((c) => c.values) })),
      offered,
      view.bindings,
      view.refuses,
      (field, text) => named || fieldValue(field, text) !== null,
    ).map((m) => [m.graphic, m]),
  );
  const sample = new Map(offered.map((o) => [o.path, o.sample]));
  const plan: SheetPlan = { entries: [], fills: [], left: [], changes: [] };
  for (const g of view.graphics) {
    const match = matches.get(g.name);
    if (!match?.clear) {
      const why = g.reads ? 'it reads a sheet of its own'
        : Object.keys(view.bindings?.[g.name] ?? {}).length > 0 ? 'it follows something already'
          : match?.differs ? 'its cues hold different values'
            : 'too few of its fields are in the file';
      plan.left.push({ graphic: g.name, why });
      continue;
    }
    plan.fills.push(g.name);
    plan.entries.push(...match.entries);
    if (named) continue;
    const byKey = new Map(g.fields.map((d) => [d.key, d]));
    for (const cue of g.cues) {
      for (const { fieldId, path } of match.entries) {
        const field = byKey.get(fieldId)!;
        const to = fieldValue(field, sample.get(path!)!)!;
        if (plainText(field, to) !== plainText(field, cue.values[fieldId])) plan.changes.push({ graphic: g.name, cue: cue.label, fieldId, from: cue.values[fieldId], to });
      }
    }
  }
  return plan;
}

/** Whether two lists are the same promise. */
export const samePlan = (a: SheetPlan, b: SheetPlan): boolean => JSON.stringify([a.entries, a.changes]) === JSON.stringify([b.entries, b.changes]);

/** The kit workbook made for this production's graphics, or null: none names two of them, two name as
 *  much, or a graphic follows a sheet or a file already. */
export function kitSheetFor(show: Show): KitSheet | null {
  if ((show.sources ?? []).some((s) => s.kind === 'sheet' || s.kind === 'file')) return null;
  const view = sheetView(show);
  const found = KIT_SHEETS.map((kit) => {
    const plan = planSheet(view, kit.rows.map((label) => ({ path: `file.kit.values.${label}`, label, sample: '' })), true);
    return { kit, fields: plan.fills.length > 1 ? plan.entries.length : 0 };
  }).sort((a, b) => b.fields - a.fields);
  return found[0].fields > found[1].fields ? found[0].kit : null;
}
