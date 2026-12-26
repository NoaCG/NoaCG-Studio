// A list box as a table (control/listTable.ts), where its title names the columns. The exported
// operator pages draw the same one (control/fieldTablePageJs.ts), without the ordering below.
//
// A RANKING ORDERS ITSELF where its graphic declares the rule (control/listOrder.ts). What this table
// hands on is in order at every letter, so the preview and an Update from anywhere show and send the
// same list. The table itself holds still while a row is filled in, and moves the row when its
// operator leaves it.

import { useLayoutEffect, useRef, useState } from 'react';
import { listEdits } from '../../control/listTable';
import { counted, movedRow, ordered, orderOf, sortedBy, type OrderRule } from '../../control/listOrder';

/** The row being filled in: the list as typed, and what the row held before. */
interface Held {
  row: number;
  was: string;
  typed: string;
  /** What was handed on for it. Any other value coming back is someone else's, and is shown. */
  sent: string;
}

/** The lists whose order someone fixed by hand on this device, by `orderKey`. */
const FIXED = 'noacg-fixed-order:';
const isFixed = (key: string) => {
  try {
    return localStorage.getItem(FIXED + key) !== null;
  } catch {
    return false;
  }
};
const setFixed = (key: string, fixed: boolean) => {
  try {
    if (fixed) localStorage.setItem(FIXED + key, '1');
    else localStorage.removeItem(FIXED + key);
  } catch {
    // A browser that stores nothing still orders; it forgets the choice on a reload.
  }
};

export function ListTable({ label, columns, value, onChange, testId, order, orderKey = '' }: {
  label: string;
  columns: string[];
  value: string;
  onChange: (value: string) => void;
  testId?: string;
  /** The rule of a list that ranks itself, and the name this device keeps the operator's choice under. */
  order?: OrderRule | null;
  orderKey?: string;
}) {
  const edits = listEdits(columns.length);
  const table = useRef<HTMLDivElement>(null);
  const [kept, setHeld] = useState<Held | null>(null);
  const held = kept?.sent === value ? kept : null;
  // A list that stands in another order was put so by hand, here or on another device.
  const [fixed, setFixedHere] = useState(() => isFixed(orderKey));
  const auto = !!order && !fixed && ordered(value, columns, order) === value;
  const [sorted, setSorted] = useState<{ column: number; top: 'high' | 'low'; before: string; after: string } | null>(null);
  const [goTo, setGoTo] = useState<{ row: number; col: number } | null>(null);
  // The row being typed in stays, when it and those above it are empty for a moment.
  const [typedIn, setTypedIn] = useState(-1);

  /** The list as typed, with the row's counted columns worked out. */
  const shown = (now: Pick<Held, 'row' | 'was' | 'typed'>) => {
    if (!order) return now.typed;
    const lines = now.typed.split('\n');
    if (lines[now.row]) lines[now.row] = counted(now.was, lines[now.row], columns, order);
    return lines.join('\n');
  };
  const drawnValue = held ? shown(held) : value;
  const rows = edits.rows(drawnValue);
  const drawn = [...rows];
  while (drawn.length <= Math.max(rows.length, typedIn)) drawn.push(columns.map(() => ''));

  /** `edit` gives the new text of the list as typed so far. */
  const type = (row: number, edit: (typed: string) => string) => {
    if (!order) return onChange(edit(value));
    // An order set elsewhere stays fixed, also when a value typed here happens to bring it in line.
    if (!auto && !fixed) fix(true);
    const now = held?.row === row ? held : { row, was: drawnValue.split('\n')[row] ?? '', typed: drawnValue };
    const typed = edit(now.typed);
    const next = shown({ ...now, typed });
    const sent = auto ? ordered(next, columns, order) : next;
    setHeld({ row, was: now.was, typed, sent });
    onChange(sent);
  };
  const fix = (now: boolean) => {
    setFixed(orderKey, now);
    setFixedHere(now);
  };
  /** An edit of the whole list; one that sets an order by hand fixes it. */
  const change = (next: string, byHand = false) => {
    setHeld(null);
    if (order && (byHand || !auto)) fix(true);
    onChange(order && auto && !byHand ? ordered(next, columns, order) : next);
  };
  const sort = (column: number) => {
    const again = sorted && sorted.column === column && sorted.after === drawnValue ? sorted : null;
    if (again?.top === 'low') {
      setSorted(null);
      return change(again.before, true);
    }
    const before = again?.before ?? drawnValue;
    const top = again ? 'low' : 'high';
    const after = sortedBy(before, columns, column, top);
    setSorted({ column, top, before, after });
    change(after, true);
  };

  useLayoutEffect(() => {
    if (!goTo) return;
    table.current?.querySelector<HTMLInputElement>(`[data-cell="${goTo.row}-${goTo.col}"]`)?.focus();
    setGoTo(null);
  }, [goTo]);
  /** Leaves the row that was filled in: the rows take their order, and the box just entered goes with
   *  its own row, so no letter lands on another team. */
  const enter = (row: number, target: EventTarget) => {
    setTypedIn(row);
    if (!held || held.row === row) return;
    const cell = target instanceof HTMLElement ? target.dataset.cell : undefined;
    const to = order && auto ? orderOf(shown(held), columns, order).indexOf(row) : row;
    setHeld(null);
    if (cell && to >= 0 && to !== row) setGoTo({ row: to, col: Number(cell.split('-')[1]) });
  };
  const leave = (inside: boolean) => {
    // Another window in front is not leaving: the same box has the focus again on the way back.
    if (inside || !document.hasFocus()) return;
    setTypedIn(-1);
    setHeld(null);
  };

  const place = held && order && auto ? orderOf(shown(held), columns, order).indexOf(held.row) : -1;
  const wide = columns.map((_, col) => Math.min(28, Math.max(3, ...rows.map((cells) => cells[col].length))));
  return (
    <div className="ctl-table ctl-list" role="group" aria-label={label} data-testid={testId} ref={table}
      onBlur={(e) => leave(e.currentTarget.contains(e.relatedTarget))}>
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
                    onChange={(e) => {
                      const text = e.target.value;
                      type(row, (typed) => edits.set(typed, row, col, text));
                    }}
                    onPaste={(e) => {
                      const text = e.clipboardData.getData('text');
                      if (edits.paste(drawnValue, row, col, text) === null) return;
                      e.preventDefault();
                      type(row, (typed) => edits.paste(typed, row, col, text) ?? typed);
                    }}
                  />
                </td>
              ))}
              <td className="ctl-list-end">
                {row < rows.length && (
                  <>
                    <button type="button" title="Move up" aria-label={`Move row ${row + 1} up`} disabled={row === 0} onClick={() => change(movedRow(drawnValue, row, -1), true)}>↑</button>
                    <button type="button" title="Move down" aria-label={`Move row ${row + 1} down`} disabled={row === rows.length - 1} onClick={() => change(movedRow(drawnValue, row, 1), true)}>↓</button>
                    <button type="button" title="Remove this row" aria-label={`Remove row ${row + 1}`} onClick={() => change(edits.remove(drawnValue, row))}>✕</button>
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
              onChange={(e) => {
                fix(!e.target.checked);
                setHeld(null);
                if (e.target.checked) onChange(ordered(drawnValue, columns, order));
              }}
            />
            Order by itself
          </label>
          {held && place >= 0 && place !== held.row && <span role="status">{rows[held.row][0] || 'This row'} goes to row {place + 1}</span>}
        </div>
      )}
    </div>
  );
}
