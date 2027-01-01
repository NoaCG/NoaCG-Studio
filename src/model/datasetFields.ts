// WHICH COLUMN OF A TABLE FILLS WHICH FIELD OF A GRAPHIC: a column's LABEL against a field's TITLE, with the
// side gesture of a two-sided board. The rows an operator loads (control/cueData.ts), a list of the dashboard
// (control/listButton.ts) and the merge that keeps a chosen row whole (./rowChoice.ts) all read it here.
//
// Pure, and its runtime imports carry `.ts`, so Node loads it.

import type { DatasetRow, ShowDataset } from './shows';

/**
 * The BINDING: which of a template's fields a dataset row can fill, by matching column LABELS
 * to field TITLES (trimmed, case-insensitive). Returns fieldId -> value for the matches only —
 * unmatched columns are skipped, unmatched fields keep their cue values. Deterministic and
 * fully visible (rename a column or a field title and the match changes with it); loading is
 * always a deliberate operator action into a CUE, never a live wire to air.
 */
export function datasetValuesForFields(
  dataset: ShowDataset,
  row: DatasetRow,
  fields: { key: string; label: string }[],
): Record<string, string> {
  const byLabel = new Map(dataset.columns.map((c) => [c.label.trim().toLowerCase(), c.key] as const));
  const out: Record<string, string> = {};
  for (const f of fields) {
    const columnKey = byLabel.get(f.label.trim().toLowerCase());
    if (columnKey === undefined) continue;
    const v = row.values[columnKey];
    if (v !== undefined) out[f.key] = v;
  }
  return out;
}

/** The sides a two-sided board names in its field titles. */
export const SIDES = ['A', 'B'] as const;

/** A field title with its side token removed - "Team A colour" -> "Team colour". */
function stripSide(label: string, side: string): string {
  return label.replace(new RegExp(`\\s+${side}\\b`), '').replace(/\s{2,}/g, ' ').trim();
}

/** True when this graphic titles its fields per side ("Team A", "Score B", …). */
export function hasSideFields(descriptors: { key: string; label: string }[]): boolean {
  return descriptors.some((d) => SIDES.some((s) => new RegExp(`\\b${s}\\b`).test(d.label)));
}

/**
 * THE SIDE GESTURE. A dataset row is ONE team, but a two-team board titles its fields "Team A" /
 * "Score A" / "Team B" / … - so a row can never match them directly and the whole teams preset
 * bound nothing. Dropping the standalone side token off the FIELD TITLE closes it:
 *
 *     Team A -> Team · Score A -> Score · Team A colour -> Team colour · Team A logo -> Team logo
 *     Period, Clock -> unchanged, no column, skipped as before
 *
 * The plain literal titles go in as well and win where they exist, so a column named exactly
 * "Team A" still binds literally. The other side's fields are removed entirely, so loading team
 * A can never overwrite team B.
 */
function sideDescriptors(descriptors: { key: string; label: string }[], side: string) {
  return descriptors
    .filter((d) => !SIDES.some((s) => s !== side && new RegExp(`\\b${s}\\b`).test(d.label)))
    .map((d) => ({ key: d.key, label: stripSide(d.label, side) }));
}

/** The descriptors a row is matched against for one load. */
export function matchDescriptors(descriptors: { key: string; label: string }[], side: string | null) {
  if (!side) return descriptors;
  return [...sideDescriptors(descriptors, side), ...descriptors];
}

/**
 * Whether a graphic can load this dataset's rows at all: some column is named like one of its
 * fields. On a sided board that includes both sideless forms, or a "Team"/"Score" table would be
 * judged against "Team A" and dropped.
 */
export function datasetMatches(descriptors: { key: string; label: string }[], ds: Pick<ShowDataset, 'columns'>): boolean {
  const gate = hasSideFields(descriptors)
    ? SIDES.flatMap((s) => sideDescriptors(descriptors, s)).concat(descriptors)
    : descriptors;
  const labels = new Set(ds.columns.map((c) => c.label.trim().toLowerCase()));
  return gate.some((d) => labels.has(d.label.trim().toLowerCase()));
}

/** Field to column key, of what this table fills in a graphic; `side`: the one of a two-sided graphic.
 *  Empty where it fills nothing. */
export function columnsFilled(table: ShowDataset, descriptors: { key: string; label: string }[], side: string | null): Record<string, string> {
  if (!datasetMatches(descriptors, table) || hasSideFields(descriptors) !== (side !== null)) return {};
  const keys = { id: 'columns', values: Object.fromEntries(table.columns.map((c) => [c.key, c.key])) };
  return datasetValuesForFields(table, keys, matchDescriptors(descriptors, side));
}
