// HOW A CONNECTED VALUE IS WRITTEN (docs/work-specs/value-formats/spec.md): the number and time
// formats the Connect review offers for one value, and the one it starts with.
//
// A format is chosen here, in the operator's browser, and saved in the source's recipe with its
// locale and zone in full (model/productionData.ts `RecipeFormat`). The browser's language and zone
// decide what is offered and nothing after that: every reader, output and server writes the saved
// format through the one evaluator (./sourceMapping.ts), which also writes the examples here.
//
// Pure: the caller passes the browser's language and zone. scripts/value-formats.test.mjs.

import type { JsonValue, ProductionBindings, RecipeFormat, RecipeList, RecipeValue } from '../model/productionData.ts';
import type { FieldDescriptor } from '../model/fieldModel.ts';
import type { SpxTemplate } from '../model/types.ts';
import { typedPublishedFields } from '../model/ografTyped.ts';
import { fieldDescriptors } from './controlModel.ts';
import { atPath } from './externalSource.ts';
import { startTimeField } from './liveDock.ts';
import { connectedFields, formatKind, formattedText, formatters, MAX_DECIMALS, recipeItems, usableFormat } from './sourceMapping.ts';

/** The locale a time starts in, whatever the browser's: it writes `20:14`, where Finnish and
 *  Danish write a dot and Arabic writes other digits. */
const START_LOCALE = 'en-GB';
const NUMBER_LOCALES = ['fi-FI', 'en-GB', 'de-DE'];
const TWELVE_HOUR_LOCALE = 'en-US';
const DATE_LOCALES = ['en-GB', 'en-US', 'de-DE', 'sv-SE'];

/** The browser's language as a locale the evaluator takes, reduced to its region or language when
 *  the full tag is not one (`es-419` is `es`), else the start's. */
export function formatLocale(language: string | undefined): string {
  let tag: Intl.Locale;
  try {
    tag = new Intl.Locale(language ?? '');
  } catch {
    return START_LOCALE;
  }
  const full = [tag.language, tag.script, tag.region].filter(Boolean).join('-');
  const usable = [full, `${tag.language}-${tag.region}`, tag.language].find((locale) => usableFormat({ kind: 'number', locale, decimals: 0 }) && usableFormat({ kind: 'date', locale, timeZone: 'UTC', show: 'date' }));
  return usable ?? START_LOCALE;
}

type FieldTemplate = Pick<SpxTemplate, 'html' | 'js' | 'fields'> & { ograf?: unknown };

/** The opening tag of the element that carries a field, or undefined. */
const fieldTag = (template: FieldTemplate, key: string): string | undefined =>
  new RegExp(`<[a-z][^>]*\\sid\\s*=\\s*["']${key.replace(/[^\w-]/g, '\\$&')}["'][^>]*>`, 'i').exec(template.html)?.[0];

/** Whether a field shows its text to a viewer, so a formatted value may reach it. A field the
 *  graphic only reads (a countdown's Start time takes a raw time, an SPX `hidden` field is an
 *  input), a number, choice or colour, and one an OGraf manifest types take the value as sent (R4). */
export function showsText(template: FieldTemplate, field: FieldDescriptor): boolean {
  if (field.kind !== 'text' && field.kind !== 'lines') return false;
  if (startTimeField(template.js) === field.key) return false;
  if (template.fields.some((f) => f.field === field.key && f.ftype === 'hidden')) return false;
  const typed = typedPublishedFields(template.fields, template.ograf).find((f) => f.field === field.key);
  if (typed && 'typed' in typed) return false;
  const tag = fieldTag(template, field.key);
  return !tag || !/\sclass\s*=\s*["'][^"']*\bnoacg-data-source\b/.test(tag);
}

/** Whether the graphic visibly draws a field in an element of its own. One it does not may be read
 *  by the graphic's own script, so a value on it is offered formats and never starts with one. */
export function drawsText(template: FieldTemplate, key: string): boolean {
  const tag = fieldTag(template, key);
  return tag !== undefined && !/\shidden(?=[\s=/>])/i.test(tag.replace(/"[^"]*"|'[^']*'/g, '""')) && !/\sstyle\s*=\s*("[^"]*|'[^']*)(display\s*:\s*none|visibility\s*:\s*hidden)/i.test(tag);
}

/** The browser's zone as one the evaluator takes: a machine can report one it does not
 *  (`Etc/Unknown`). */
const usableZone = (zone: string): string => (usableFormat({ kind: 'date', locale: START_LOCALE, timeZone: zone, show: 'time' }) ? zone : 'UTC');

/** The format a newly connected value starts with: a raw time as its time of day, nothing else. */
function startFormat(value: JsonValue | undefined, zone: string): RecipeFormat | undefined {
  if (formatKind(value) !== 'date') return undefined;
  return { kind: 'date', locale: START_LOCALE, timeZone: usableZone(zone), show: 'time' };
}

/**
 * What the review does with one value: whether it offers formats, the format the value then has,
 * and whether this review sets it (else the stored output stays as it is).
 */
export function reviewFormat(o: {
  value: JsonValue | undefined;
  stored: RecipeValue | undefined;
  /** Something in the production was connected to the value before this review. */
  wasBound: boolean;
  /** This review connects a field to the value that was not on it. */
  joins: boolean;
  /** The fields the review would leave on the value (`showsText`, `drawsText`). */
  readers: { shows: boolean; draws: boolean }[];
  /** The operator's pick in this review: null is as sent, undefined no pick. */
  picked: RecipeFormat | null | undefined;
  zone: string;
}): { offered: boolean; format: RecipeFormat | undefined; sets: boolean } {
  const saved = o.stored?.format;
  if (!o.readers.every((r) => r.shows)) {
    // A format left on a value whose readers are gone would stand in the way of a field that takes
    // it as sent, with no control to remove it.
    const drops = saved !== undefined && o.joins && !o.readers.some((r) => r.shows);
    return { offered: false, format: drops ? undefined : saved, sets: drops };
  }
  const offered = saved !== undefined || formatKind(o.value) !== null;
  if (o.picked !== undefined) return { offered, format: o.picked ?? undefined, sets: true };
  const start = o.wasBound || saved || !o.readers.every((r) => r.draws) ? undefined : startFormat(o.value, o.zone);
  return { offered, format: start ?? saved, sets: start !== undefined };
}

/** One connected value in the review: `reviewFormat`'s answer, with what the sample and the source
 *  hold for it. */
export type ReviewedFormat = ReturnType<typeof reviewFormat> & { value: JsonValue | undefined; saved: RecipeFormat | undefined };

/**
 * Every value a review connects, by its leaf, and the fields it must refuse: one that takes the
 * value as sent, picked for a value other fields read formatted (R4).
 */
export function reviewFormats(o: {
  /** The review's rows on a value, as picked; `current` is what the field was connected to. */
  rows: { field: FieldDescriptor; leaf: string; current: string | null }[];
  graphic: string;
  /** The source's part of a connected path, dot included. */
  prefix: string;
  before: ProductionBindings;
  /** The bindings as the review would leave them. */
  after: ProductionBindings;
  /** A pool graphic's template, undefined when the graphic is gone. */
  templateOf: (graphic: string) => FieldTemplate | undefined;
  /** A pool graphic's fields as the editor draws them. */
  fieldsOf: (graphic: string) => FieldDescriptor[] | null;
  outputs: Record<string, RecipeValue | RecipeList>;
  sample: unknown;
  /** The operator's picks, by leaf. */
  picked: Record<string, RecipeFormat | null>;
  zone: string;
}): { byLeaf: Map<string, ReviewedFormat>; needsAsSent: Set<string> } {
  const byLeaf = new Map<string, ReviewedFormat>();
  const needsAsSent = new Set<string>();
  for (const row of o.rows) {
    const path = o.prefix + row.leaf;
    const stored = own(o.outputs, row.leaf);
    if (stored && 'columns' in stored) continue;
    let review = byLeaf.get(row.leaf);
    if (!review) {
      // Every field left on the value, hidden inputs too; one that is gone from its graphic, or
      // whose graphic is gone, takes nothing.
      const readers = Object.entries(o.after).flatMap(([graphic, on]) => {
        const template = o.templateOf(graphic);
        if (!template) return [];
        return connectedFields({ [graphic]: on }, path, () => [...(o.fieldsOf(graphic) ?? []), ...fieldDescriptors(template.fields, { includeHidden: true })]).map((field) => ({
          shows: showsText(template, field),
          draws: drawsText(template, field.key),
        }));
      });
      const value = atPath(o.sample as JsonValue, stored?.from ?? row.leaf);
      review = {
        ...reviewFormat({
          value,
          stored,
          wasBound: Object.values(o.before).some((on) => Object.values(on).includes(path)),
          joins: o.rows.some((r) => r.leaf === row.leaf && r.current !== path),
          readers,
          picked: own(o.picked, row.leaf),
          zone: o.zone,
        }),
        value,
        saved: stored?.format,
      };
      byLeaf.set(row.leaf, review);
    }
    const template = o.templateOf(o.graphic);
    if (review.format && row.current !== path && template && !showsText(template, row.field)) needsAsSent.add(row.field.key);
  }
  return { byLeaf, needsAsSent };
}

/**
 * The columns a list field reads, by their key: the same rules for each. A column is offered formats
 * when it holds one kind of value in every record the list can show (its limit aside, as the next
 * read may show another), since one record that does not fit holds the whole list; it starts formatted only when the list did not read it before.
 */
export function reviewColumns(o: {
  columns: string[];
  /** The list's own key in the sample. */
  from: string;
  /** What the source reads for this list now. */
  stored: RecipeList | undefined;
  /** Something in the production was connected to the list before this review. */
  wasBound: boolean;
  sample: unknown;
  /** The operator's picks, by column key. */
  picked: Record<string, RecipeFormat | null> | undefined;
  zone: string;
}): Map<string, ReviewedFormat> {
  const read = recipeItems(o.stored ? { ...o.stored, limit: undefined } : { from: o.from, columns: [] }, atPath(o.sample as JsonValue, o.from) ?? null);
  const items = 'items' in read ? read.items : [];
  return new Map(
    [...new Set(o.columns)].map((key) => {
      const stored = o.stored?.columns.find((c) => c.from === key);
      // What a fallback writes for a value that is not there fits any format.
      const values = items.map((item) => atPath(item, key)).filter((v) => stored?.fallback === undefined || (v !== undefined && v !== null));
      // The value with the most decimals stands for the column, so a format starts with room for them all.
      const value = values.every((v) => formatKind(v) === formatKind(values[0])) ? values.reduce((a, b) => (decimalsOf(b) > decimalsOf(a) ? b : a), values[0]) : undefined;
      // A list always shows its text. One read before without a mapping goes on as sent.
      const wasBound = o.wasBound && (stored !== undefined || !o.stored);
      return [key, { ...reviewFormat({ value, stored, wasBound, joins: false, readers: [], picked: o.picked && own(o.picked, key), zone: o.zone }), value, saved: stored?.format }];
    }),
  );
}

/** The formats a review sets, as the plan takes them (null: as sent). */
export const formatsSet = (reviewed: Map<string, ReviewedFormat>): Record<string, RecipeFormat | null> =>
  Object.fromEntries([...reviewed].filter(([, r]) => r.sets).map(([key, r]) => [key, r.format ?? null]));

/** A leaf's own entry: `constructor` is a leaf, never what every object inherits. */
const own = <T>(by: Record<string, T>, leaf: string): T | undefined => (Object.prototype.hasOwnProperty.call(by, leaf) ? by[leaf] : undefined);

export interface FormatChoice {
  group: 'Number' | 'Time' | 'Date' | 'Date and time';
  /** The value itself in this format; when another choice reads the same, with an example. */
  label: string;
  format: RecipeFormat;
}

// Values whose text tells any two formats apart, whatever the connected value is (`225` and
// `12/12/2026` read alike in several). The second one is the example a label shows first.
const PROBES: Record<RecipeFormat['kind'], JsonValue[]> = {
  number: [1234, 1234567.5],
  date: ['2026-11-03T08:05:00Z', '2026-12-31T20:14:00Z'],
};
const GROUP = { time: 'Time', date: 'Date', datetime: 'Date and time' } as const;

/** Decimals a number is sent with: what the format starts from. */
const decimalsOf = (value: JsonValue | undefined): number => (typeof value === 'number' ? Math.min(MAX_DECIMALS, (/\.(\d+)$/.exec(String(value))?.[1] ?? '').length) : 0);

/** The formats a value can take, written out from the value, the browser's own first; `current`
 *  is always one of them, and so is the way of the `saved` one, whose zone and decimals stand
 *  until others are picked. */
export function formatChoices(o: { value: JsonValue | undefined; current: RecipeFormat | undefined; saved: RecipeFormat | undefined; locale: string; zone: string }): FormatChoice[] {
  // A saved format whose value is missing from the sample, or no longer fits it, is still shown.
  const kind = o.current?.kind ?? formatKind(o.value) ?? o.saved?.kind;
  if (!kind) return [];
  const from = o.current ?? o.saved;
  let formats: RecipeFormat[];
  if (kind === 'number') {
    const decimals = from?.kind === 'number' ? from.decimals : decimalsOf(o.value);
    formats = [o.locale, ...NUMBER_LOCALES].map((locale) => ({ kind, locale, decimals }));
    if (o.saved?.kind === 'number') formats.push({ ...o.saved, decimals });
  } else {
    const timeZone = from?.kind === 'date' ? from.timeZone : usableZone(o.zone);
    const dates = [o.locale, ...DATE_LOCALES];
    // The 12-hour clock in every browser, after the start: in the browser's own way where that is how
    // it writes a time, and `8:14 PM`.
    const twelve = [...(new Intl.DateTimeFormat(o.locale, { hour: 'numeric' }).resolvedOptions().hour12 ? [o.locale] : []), TWELVE_HOUR_LOCALE];
    formats = [
      // A colon first, then the browser's own, then a dot.
      ...[START_LOCALE, o.locale, 'fi-FI'].map((locale) => ({ kind, locale, timeZone, show: 'time' as const })),
      ...twelve.map((locale) => ({ kind, locale, timeZone, show: 'time' as const, hours: 12 as const })),
      ...dates.map((locale) => ({ kind, locale, timeZone, show: 'date' as const })),
      ...dates.map((locale) => ({ kind, locale, timeZone, show: 'datetime' as const })),
      ...twelve.map((locale) => ({ kind, locale, timeZone, show: 'datetime' as const, hours: 12 as const })),
    ];
    if (o.saved?.kind === 'date') formats.push({ ...o.saved, timeZone });
  }
  const made = formatters();
  const text = (format: RecipeFormat, value: JsonValue) => formattedText(format, value, made);
  const reads = (format: RecipeFormat) => JSON.stringify([format.kind === 'date' ? format.show : '', ...PROBES[kind].map((p) => text(format, p))]);
  const byText = new Map<string, RecipeFormat>();
  for (const format of formats) {
    const key = reads(format);
    if (!byText.has(key)) byText.set(key, format);
  }
  // The saved format stands for the choice that reads as it does, or is a choice of its own.
  if (o.current) byText.set(reads(o.current), o.current);
  const [short, long] = PROBES[kind];
  const sample = formatKind(o.value) === kind ? o.value! : long;
  const choices = [...byText.values()].map((format) => ({
    group: format.kind === 'date' ? GROUP[format.show] : ('Number' as const),
    label: text(format, sample) ?? '',
    format,
  }));
  // Alike as they stand, then with one example (Spanish and German part only at four digits).
  const apart = (list: FormatChoice[], as: (format: RecipeFormat) => string) =>
    list.map((c, i) => (list.some((other) => other !== c && other.label === c.label) ? { ...c, label: `${choices[i].label} (as ${as(c.format)})` } : c));
  const once = apart(choices, (format) => text(format, long) ?? '');
  const all = apart(once, (format) => `${text(format, short)}, ${text(format, long)}`);
  // The value changed kind since the format was saved: it stays a choice while others are tried.
  const { saved } = o;
  return saved && saved.kind !== kind ? [...all, ...formatChoices({ ...o, current: saved }).filter((c) => c.format === saved)] : all;
}
