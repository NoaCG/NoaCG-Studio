// LOADING A DATA ROW INTO A CUE - the rows, written ONCE. Which column fills which field is
// model/datasetFields.ts.
//
// A production dataset (the Data workspace) fills a cue's fields by matching column LABELS to
// field TITLES (`datasetValuesForFields`). The matching around that call is not
// trivial - the A/B side gesture below - and it lived inline on the production page, which is
// why the hosted control page had no data loading at all: there was nothing to reuse without
// copying sixty lines of matching into a second surface, and a copied matcher is a matcher that
// drifts.
//
// So the rule and the rows live here. The in-app page runs it LIVE against the show's datasets;
// the hosted page renders rows this module produced AT PUBLISH TIME (control/hostedControl.ts
// `buildPanelSpec`), which is the same contract its cues and entries already have - what is
// published is what an operator can reach, and editing a dataset means republishing.

import type { ShowDataset } from '../model/shows';
import { SIDES, datasetMatches, datasetValuesForFields, hasSideFields, matchDescriptors } from '../model/datasetFields.ts';

export { datasetMatches, hasSideFields };

/** A row an operator can load into the edited cue, with its values already resolved. */
export interface CueDataRow {
  /** Stable and unique across datasets AND sides - what a surface stores as "last loaded". */
  id: string;
  /** What the operator reads: the dataset name plus the row's first non-empty cell. */
  label: string;
  /** 'A' / 'B' on a two-sided board, null on every ordinary graphic. */
  side: string | null;
  /** fieldId -> value, for the matched columns only. */
  values: Record<string, string>;
}

/**
 * Every row this graphic can load, in dataset then row order.
 *
 * A dataset with no column matching any field title contributes nothing - offering its rows
 * would be offering a load that changes nothing. On a sided board each row appears once per
 * side, because which side it fills is the operator's choice, not the data's.
 */
export function cueDataRows(
  descriptors: { key: string; label: string }[],
  datasets: ShowDataset[],
): CueDataRow[] {
  const sides: (string | null)[] = hasSideFields(descriptors) ? [...SIDES] : [null];
  const out: CueDataRow[] = [];
  for (const ds of datasets) {
    if (!datasetMatches(descriptors, ds)) continue;
    ds.rows.forEach((row, i) => {
      const first = ds.columns.map((c) => row.values[c.key] ?? '').find((v) => v.trim() !== '');
      const label = `${ds.name}: ${(first ?? `row ${i + 1}`).slice(0, 60)}`;
      for (const side of sides) {
        out.push({
          id: `${ds.id}:${row.id}${side ? `:${side}` : ''}`,
          label,
          side,
          values: datasetValuesForFields(ds, row, matchDescriptors(descriptors, side)),
        });
      }
    });
  }
  return out;
}

/** The rows offered for one side - the whole list on a graphic that has no sides. */
export function rowsForSide(rows: CueDataRow[], side: string): CueDataRow[] {
  return rows.some((r) => r.side !== null) ? rows.filter((r) => r.side === side) : rows;
}

/** The row after `lastId` within the same side, so ↷ Next walks a question bank in order. None once that row is gone
 *  from its table (#5421): starting over would put the first question on air again. */
export function nextRow(rows: CueDataRow[], side: string, lastId: string | null): CueDataRow | null {
  const list = rowsForSide(rows, side);
  if (lastId !== null && !rows.some((r) => r.id === lastId) && rows.some((r) => r.id.split(':')[0] === lastId.split(':')[0])) return null;
  const at = list.findIndex((r) => r.id === lastId);
  return list[at + 1] ?? null;
}
