// A list box as a table (control/listTable.ts), where its title names the columns. The exported
// operator pages draw the same one (control/fieldTablePageJs.ts).

import { useState } from 'react';
import { orderingOf, type OrderRule } from '../../control/listOrder';
import type { ListShape } from '../../control/listShapes';
import type { SharedOrder } from './handOrder';
import { useListRows } from './useListRows';

/** What a press on a button of a row does with the focus: a mouse leaves it nowhere, so that no letter
 *  lands on the row that took this one's place, and a key goes with the row. */
const byKey = (e: { detail: number }) => e.detail === 0;

export function ListTable({ label, columns, shape, value, onChange, testId, order, orderKey = '', shared }: {
  label: string;
  columns: string[];
  /** How a list of our own designs parts its lines. */
  shape?: ListShape;
  value: string;
  onChange: (value: string) => void;
  testId?: string;
  /** The rule of a list that ranks itself, the name this device keeps the operator's choice under, and
   *  the cue that holds it for everyone. */
  order?: OrderRule | null;
  orderKey?: string;
  shared?: SharedOrder;
}) {
  const list = useListRows({ columns, shape, value, onChange, order, orderKey, shared });
  const { around, edits, drawnValue, rows, drawn, enter, change, goTo, drop, auto, fixed, fix, orderItself, going } = list;
  const { movedRow, sortedBy } = orderingOf(shape);
  const [sorted, setSorted] = useState<{ column: number; top: 'high' | 'low'; before: string; after: string; fixed: boolean } | null>(null);

  const move = (row: number, step: -1 | 1, key: boolean) => {
    change(movedRow(drawnValue, row, step, columns, order), true);
    const to = row + step;
    if (key) goTo({ row: to, cell: to === 0 ? 'down' : to === rows.length - 1 ? 'up' : step < 0 ? 'up' : 'down' });
    else drop();
  };
  const remove = (row: number, key: boolean) => {
    change(edits.remove(drawnValue, row));
    if (key) goTo({ row: Math.max(0, Math.min(row, rows.length - 2)), cell: 'remove' });
    else drop();
  };
  const sort = (column: number) => {
    const again = sorted && sorted.column === column && sorted.after === drawnValue ? sorted : null;
    if (again?.top === 'low') {
      // As it was: an order that was not fixed before the first press is not fixed by the last.
      setSorted(null);
      change(again.before, true);
      return fix(again.fixed);
    }
    const before = again?.before ?? drawnValue;
    const top = again ? 'low' : 'high';
    const after = sortedBy(before, columns, column, top, order);
    setSorted({ column, top, before, after, fixed: again ? again.fixed : fixed });
    change(after, true);
  };


  const wide = columns.map((_, col) => Math.min(28, Math.max(3, ...rows.map((cells) => cells[col].length))));
  return (
    <div className="ctl-table ctl-list" role="group" aria-label={label} data-testid={testId} {...around}>
      <table>
        <thead>
          <tr>
            {columns.map((column, i) => (
              <th key={i} scope="col" aria-sort={sorted?.column === i && sorted.after === drawnValue ? (sorted.top === 'high' ? 'descending' : 'ascending') : undefined}>
                <button type="button" title="Sort by this column" onClick={() => sort(i)}>{column}</button>
              </th>
            ))}
            <td />
          </tr>
        </thead>
        <tbody>
          {/* The last row is empty: typing in it adds one, and it keeps its box while it does. */}
          {drawn.map((cells, row) => (
            <tr key={row} onFocus={(e) => enter(row, e.target)}>
              {cells.map((cell, col) => (
                <td key={col}>
                  <input
                    type="text"
                    aria-label={`${columns[col]}, row ${row + 1}`}
                    style={{ width: `calc(${wide[col]}ch + 22px)` }}
                    data-cell={`${row}-${col}`}
                    value={cell}
                    onChange={(e) => list.set(row, col, e.target.value)}
                    onPaste={(e) => {
                      if (!e.currentTarget.readOnly && list.paste(row, col, e.clipboardData.getData('text'))) e.preventDefault();
                    }}
                  />
                </td>
              ))}
              {/* A press takes no focus from the box being typed in, so the rows stand still under it. */}
              <td className="ctl-list-end" onMouseDown={(e) => e.preventDefault()}>
                {row < rows.length && (
                  <>
                    <button type="button" data-held-runs="" title="Move up" aria-label={`Move row ${row + 1} up`} data-cell={`${row}-up`} disabled={row === 0} onClick={(e) => move(row, -1, byKey(e))}>↑</button>
                    <button type="button" data-held-runs="" title="Move down" aria-label={`Move row ${row + 1} down`} data-cell={`${row}-down`} disabled={row === rows.length - 1} onClick={(e) => move(row, 1, byKey(e))}>↓</button>
                    <button type="button" title="Remove this row" aria-label={`Remove row ${row + 1}`} data-cell={`${row}-remove`} onClick={(e) => remove(row, byKey(e))}>✕</button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {order && (
        <div className="ctl-list-order">
          <label>
            <input
              type="checkbox"
              checked={auto}
              data-testid={testId && `${testId}-order`}
              onChange={(e) => orderItself(e.target.checked)}
            />
            Order by itself
          </label>
          {going && <span role="status">{going.name} goes to row {going.to}</span>}
        </div>
      )}
    </div>
  );
}
