// THE PUBLISHED COLLECTIONS' SIZE CAP (#1737).
//
// `control_shows.collections` (migration 0102) is read on every source report, so its size is paid
// on the live data path and in storage on every hosted project. It is held to 256 KiB, the same as
// one report's payload (0101): the recipes a report evaluates never cost more than the payload they
// evaluate. A large real package (64 recipes of 12 fields with date formats) is about 175 KB, a
// typical one (10 recipes of 8 fields) about 9 KB.
//
// The page refuses before it writes: a value over the cap is left out of the write, so the row keeps
// the collections it has and everything else (a publish, a Connect, a Pause) still lands; the page
// says so on its note for the published sources. The database refuses the same value (migration
// 0138, a trigger that measures a new or changed `collections` only, so a row stored before it
// keeps working). Both measure the value as Postgres prints jsonb,
// so a value the page lets through is one the database accepts.

/** The cap, in UTF-8 bytes of the value as Postgres prints jsonb. Migration 0138 holds the same. */
export const MAX_COLLECTIONS_BYTES = 256 * 1024;

/** What the page says when the collections are over the cap. */
export const COLLECTIONS_TOO_LARGE = `The collections are over ${MAX_COLLECTIONS_BYTES / 1024} KiB. Remove some to publish them.`;

/** A number as Postgres prints a jsonb numeric: never in exponent form (1e21 is 22 digits). */
function numericText(n: number): string {
  const text = JSON.stringify(n);
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (!m) return text;
  const digits = m[2] + (m[3] ?? '');
  const point = 1 + Number(m[4]);
  const body = point <= 0 ? `0.${'0'.repeat(-point)}${digits}` : point >= digits.length ? digits + '0'.repeat(point - digits.length) : `${digits.slice(0, point)}.${digits.slice(point)}`;
  return m[1] + body;
}

/** The value as Postgres prints a jsonb: ", " between items and ": " after a key. */
function jsonbText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(jsonbText).join(', ')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}: ${jsonbText(v)}`).join(', ')}}`;
  }
  if (typeof value === 'number') return numericText(value);
  return JSON.stringify(value) ?? 'null';
}

/** The size the database measures: `octet_length(collections::text)`. */
export const collectionsBytes = (value: unknown): number => new TextEncoder().encode(jsonbText(value)).length;

/** The refusal for a collections value over the cap, or null when it fits. */
export const collectionsRefusal = (value: unknown): string | null => (value != null && collectionsBytes(value) > MAX_COLLECTIONS_BYTES ? COLLECTIONS_TOO_LARGE : null);

/** Whether an error is the database's refusal of an oversized collections value (0138). */
export const isCollectionsOver = (e: unknown): boolean => {
  const err = e as { code?: string; message?: string } | null;
  return err?.code === '23514' && String(err.message ?? '').startsWith('collections over');
};

/** `columns` as a write sends them: without `collections` when they are over the cap (the row keeps
 *  its own), with the refusal to say. */
export function fittingCollections<T extends { collections?: unknown }>(columns: T): { columns: T | Omit<T, 'collections'>; refusal: string | null } {
  const refusal = collectionsRefusal(columns.collections);
  if (!refusal) return { columns, refusal };
  const { collections: _over, ...rest } = columns;
  return { columns: rest, refusal };
}
