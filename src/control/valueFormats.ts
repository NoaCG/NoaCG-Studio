// HOW A CONNECTED VALUE IS WRITTEN (docs/work-specs/value-formats/spec.md): the number and time
// formats the Connect review offers for one value, and the one it starts with.
//
// A format is chosen here, in the operator's browser, and saved in the source's recipe with its
// locale and zone in full (model/productionData.ts `RecipeFormat`). The browser's language and zone
// decide what is offered and nothing after that: every reader, output and server writes the saved
// format through the one evaluator (./sourceMapping.ts), which also writes the examples here.
//
// Pure: the caller passes the browser's language and zone. scripts/value-formats.test.mjs.

import type { JsonValue, RecipeFormat, RecipeValue } from '../model/productionData.ts';
import type { FieldDescriptor } from '../model/fieldModel.ts';
import type { SpxTemplate } from '../model/types.ts';
import { typedPublishedFields } from '../model/ografTyped.ts';
import { startTimeField } from './liveDock.ts';
import { formatKind, formattedText, usableFormat } from './sourceMapping.ts';

/** The locale a time starts in, whatever the browser's: it writes `20:14`, where Finnish and
 *  Danish write a dot and Arabic writes other digits. */
const START_LOCALE = 'en-GB';
const NUMBER_LOCALES = ['fi-FI', 'en-GB', 'de-DE'];
/** Time of day: a colon first, then the browser's own, then a dot. */
const CLOCK_LOCALES = { first: START_LOCALE, last: 'fi-FI' };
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

/** Whether a field shows its text to a viewer, so a formatted value may reach it. A field the
 *  graphic only reads (a countdown's Start time takes a raw time), a number, choice or colour, and
 *  one an OGraf manifest types take the value as sent (R4). */
export function showsText(template: Pick<SpxTemplate, 'html' | 'js' | 'fields'> & { ograf?: unknown }, field: FieldDescriptor): boolean {
  if (field.kind !== 'text' && field.kind !== 'lines') return false;
  if (startTimeField(template.js) === field.key) return false;
  const typed = typedPublishedFields(template.fields, template.ograf).find((f) => f.field === field.key);
  if (typed && 'typed' in typed) return false;
  const tag = (template.html.match(/<[a-z][^>]*>/gi) ?? []).find((t) => new RegExp(`\\sid\\s*=\\s*["']${field.key}["']`).test(t));
  return !tag || !/\sclass\s*=\s*["'][^"']*\bnoacg-data-source\b/.test(tag);
}

/** The format a newly connected value starts with: a raw time as its time of day, nothing else. */
export function startFormat(value: JsonValue | undefined, zone: string): RecipeFormat | undefined {
  if (formatKind(value) !== 'date') return undefined;
  const format: RecipeFormat = { kind: 'date', locale: START_LOCALE, timeZone: zone, show: 'time' };
  return usableFormat(format) ? format : { ...format, timeZone: 'UTC' };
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
  /** Every field on the value shows its text (`showsText`). */
  shown: boolean;
  /** The operator's pick in this review: null is as sent, undefined no pick. */
  picked: RecipeFormat | null | undefined;
  zone: string;
}): { offered: boolean; format: RecipeFormat | undefined; sets: boolean } {
  const saved = o.stored?.format;
  if (!o.shown) return { offered: false, format: saved, sets: false };
  const offered = saved !== undefined || formatKind(o.value) !== null;
  if (o.picked !== undefined) return { offered, format: o.picked ?? undefined, sets: true };
  const start = o.wasBound || o.stored ? undefined : startFormat(o.value, o.zone);
  return { offered, format: start ?? saved, sets: start !== undefined };
}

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
const decimalsOf = (value: JsonValue | undefined): number => (typeof value === 'number' ? Math.min(6, (/\.(\d+)$/.exec(String(value))?.[1] ?? '').length) : 0);

/** The formats a value can take, written out from the value, the browser's own first; `current`
 *  is always one of them. */
export function formatChoices(o: { value: JsonValue | undefined; current: RecipeFormat | undefined; locale: string; zone: string }): FormatChoice[] {
  // A saved format whose value is missing from the sample, or no longer fits it, is still shown.
  const kind = o.current?.kind ?? formatKind(o.value);
  if (!kind) return [];
  let formats: RecipeFormat[];
  if (kind === 'number') {
    const decimals = o.current?.kind === 'number' ? o.current.decimals : decimalsOf(o.value);
    formats = [o.locale, ...NUMBER_LOCALES].map((locale) => ({ kind, locale, decimals }));
  } else {
    const timeZone = o.current?.kind === 'date' ? o.current.timeZone : o.zone;
    const dates = [o.locale, ...DATE_LOCALES];
    formats = [
      ...[CLOCK_LOCALES.first, o.locale, CLOCK_LOCALES.last].map((locale) => ({ kind, locale, timeZone, show: 'time' as const })),
      ...dates.map((locale) => ({ kind, locale, timeZone, show: 'date' as const })),
      ...dates.map((locale) => ({ kind, locale, timeZone, show: 'datetime' as const })),
    ];
  }
  const reads = (format: RecipeFormat) => JSON.stringify([format.kind === 'date' ? format.show : '', ...PROBES[kind].map((p) => formattedText(format, p))]);
  const byText = new Map<string, RecipeFormat>();
  for (const format of formats) if (!byText.has(reads(format))) byText.set(reads(format), format);
  // The saved format stands for the choice that reads as it does, or is a choice of its own.
  if (o.current) byText.set(reads(o.current), o.current);
  const [short, long] = PROBES[kind];
  const own = formatKind(o.value) === kind ? o.value! : long;
  const choices = [...byText.values()].map((format) => ({
    group: format.kind === 'date' ? GROUP[format.show] : ('Number' as const),
    label: formattedText(format, own) ?? '',
    format,
  }));
  // Alike as they stand, then with one example (Spanish and German part only at four digits).
  const apart = (list: FormatChoice[], as: (format: RecipeFormat) => string) =>
    list.map((c, i) => (list.some((other) => other !== c && other.label === c.label) ? { ...c, label: `${choices[i].label} (as ${as(c.format)})` } : c));
  const once = apart(choices, (format) => formattedText(format, long) ?? '');
  return apart(once, (format) => `${formattedText(format, short)}, ${formattedText(format, long)}`);
}
