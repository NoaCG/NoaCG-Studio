// THE TABLE OF BOXES in the studio: a graphic with a name, a race and a score for each of its
// players, in rows and columns its field titles name (control/fieldTable.ts), with "Clear all" over
// it. The exported operator pages draw the same one (control/fieldTablePageJs.ts).

import { Fragment, type ReactNode } from 'react';
import type { FieldTable as Table } from '../../control/fieldTable';
import { FIELD_TABLE_CLEAR, FIELD_TABLE_CLEAR_HINT, FIELD_TABLE_UNDO } from '../../control/fieldTablePageJs';

/** The two buttons over a table. `onUndo` is null while there is nothing to bring back. */
export function ClearBar({ onClear, onUndo }: { onClear: () => void; onUndo: (() => void) | null }) {
  return (
    <div className="ctl-table-bar">
      {onUndo && <button type="button" onClick={onUndo} data-testid="field-table-undo">{FIELD_TABLE_UNDO}</button>}
      <button type="button" onClick={onClear} title={FIELD_TABLE_CLEAR_HINT} data-testid="field-table-clear">{FIELD_TABLE_CLEAR}</button>
    </div>
  );
}

export function FieldTable({ table, cell, onClear, onUndo }: {
  table: Table;
  /** The box of one field, as the surface draws it anywhere else. Its label is not shown in a cell. */
  cell: (key: string) => ReactNode;
  /** Absent where the table is not emptied by hand, as the values of a connected sheet are not. */
  onClear?: () => void;
  /** Null while there is nothing to bring back. */
  onUndo?: (() => void) | null;
}) {
  return (
    <div className="ctl-table" data-testid="field-table">
      {onClear && <ClearBar onClear={onClear} onUndo={onUndo ?? null} />}
      <table>
        <thead>
          <tr>
            <td />
            {table.columns.map((column) => <th key={column} scope="col">{column}</th>)}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, i) => (
            <Fragment key={row.cells.join()}>
              {row.section && row.section !== table.rows[i - 1]?.section && (
                <tr className="ctl-table-section"><th colSpan={table.columns.length + 1} scope="colgroup">{row.section}</th></tr>
              )}
              <tr>
                <th scope="row">{row.title}{row.note && <small>{row.note}</small>}</th>
                {row.cells.map((key, at) => <td key={table.columns[at]}>{key && cell(key)}</td>)}
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
