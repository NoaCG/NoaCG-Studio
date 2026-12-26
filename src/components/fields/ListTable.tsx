// A list box as a table (control/listTable.ts), where its title names the columns. The exported
// operator pages draw the same one (control/fieldTablePageJs.ts), without the ordering below.
//
// A RANKING ORDERS ITSELF where its graphic declares the rule (control/listOrder.ts). What this table
// hands on is in order at every letter, so the preview and an Update from anywhere show and send the
// same list. The table itself holds still while a row is filled in, and moves the row when its
// operator leaves it.

import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { listEdits } from '../../control/listTable';
import { pageLocal } from '../../model/practicePage';
import { counted, movedRow, ordered, orderOf, sortedBy, type OrderRule } from '../../control/listOrder';

/** While a row is filled in: the list as typed, and what it held before. */
interface Held {
  row: number;
  was: string;
  typed: string;
  /** The cells typed or pasted in, as "row-column": no counting changes them. */
  cells: ReadonlySet<string>;
  /** What was handed on for it. Any other value coming back is someone else's, and is shown. */
  sent: string;
}

/** The lists whose order someone fixed by hand on this device, by `orderKey`. */
const FIXED = 'noacg-fixed-order:';
const unstored = new Set<string>(); // for this tab, where the browser stores nothing or is full
const isFixed = (key: string) => {
  if (unstored.has(key)) return true;
  try {
    return pageLocal().getItem(FIXED + key) !== null;
  } catch {
    return false;
  }
};
const setFixed = (key: string, fixed: boolean) => {
  unstored.delete(key);
  try {
    if (fixed) pageLocal().setItem(FIXED + key, '1');
    else pageLocal().removeItem(FIXED + key);
  } catch {
    if (fixed) unstored.add(key);
  }
  for (const heard of hearing) heard();
};
// Every table of one list follows one choice, in another tab of this browser too.
const hearing = new Set<() => void>();
const hear = (heard: () => void) => {
  hearing.add(heard);
  window.addEventListener('storage', heard);
  return () => {
    hearing.delete(heard);
    window.removeEventListener('storage', heard);
  };
};

/** Rows emptied at the end are gone, as `listEdits` leaves them. */
const trimmed = (value: string) => value.replace(/\n[|\s]*$/, '');

/** What a press on a button of a row does with the focus: a mouse leaves it nowhere, so that no letter
 *  lands on the row that took this one's place, and a key goes with the row. */
const byKey = (e: { detail: number }) => e.detail === 0;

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
  const edits = useMemo(() => listEdits(columns.length), [columns.length]);
  const table = useRef<HTMLDivElement>(null);
  const [kept, setHeld] = useState<Held | null>(null);
  const held = kept?.sent === value ? kept : null;
  // A list that stands in another order was put so by hand, here or on another device.
  const fixed = useSyncExternalStore(hear, () => isFixed(orderKey));
  // Edited while it stood so: it does not begin to order itself when a value happens to bring it in line.
  const [asIs, setAsIs] = useState(false);
  const auto = !!order && !fixed && !asIs && ordered(value, columns, order) === value;
  const [sorted, setSorted] = useState<{ column: number; top: 'high' | 'low'; before: string; after: string; fixed: boolean } | null>(null);
  const [goTo, setGoTo] = useState<{ row: number; cell: string; select?: boolean } | null>(null);
  // The row being typed in stays, when it and those above it are empty for a moment.
  const [typedIn, setTypedIn] = useState(-1);

  /** The list as typed, with the counted columns worked out. */
  const shown = (now: Pick<Held, 'was' | 'typed' | 'cells'>) => {
    if (!order) return now.typed;
    const was = now.was.split('\n');
    return now.typed.split('\n').map((line, row) => counted(was[row] ?? '', line, columns, order, (col) => now.cells.has(`${row}-${col}`))).join('\n');
  };
  const drawnValue = held ? shown(held) : value;
  const rows = edits.rows(drawnValue);
  const drawn = [...rows];
  while (drawn.length <= Math.max(rows.length, typedIn)) drawn.push(columns.map(() => ''));

  const mine = useRef(value);
  const send = (next: string) => {
    mine.current = next;
    onChange(next);
  };
  /** `edit` gives the new text of the list as typed so far, `into` the cells it writes. */
  const type = (row: number, into: string[], edit: (typed: string) => string) => {
    if (!order) return send(edit(value));
    if (!auto) setAsIs(true);
    const now = held?.row === row ? held : { was: drawnValue, typed: drawnValue, cells: [] };
    const typed = edit(now.typed);
    const cells = new Set([...now.cells, ...into]);
    const next = shown({ was: now.was, typed, cells });
    const sent = auto ? trimmed(ordered(next, columns, order)) : next;
    setHeld({ row, was: now.was, typed, cells, sent });
    send(sent);
  };
  const fix = (now: boolean) => {
    setFixed(orderKey, now);
  };
  /** An edit of the whole list; one that sets an order by hand fixes it. */
  const change = (next: string, byHand = false) => {
    setHeld(null);
    if (order && byHand) fix(true);
    else if (!auto) setAsIs(true);
    send(trimmed(order && auto && !byHand ? ordered(next, columns, order) : next));
  };
  const move = (row: number, step: -1 | 1, key: boolean) => {
    change(movedRow(drawnValue, row, step, columns, order), true);
    const to = row + step;
    if (key) setGoTo({ row: to, cell: to === 0 ? 'down' : to === rows.length - 1 ? 'up' : step < 0 ? 'up' : 'down' });
    else drop();
  };
  const remove = (row: number, key: boolean) => {
    change(edits.remove(drawnValue, row));
    if (key) setGoTo({ row: Math.max(0, Math.min(row, rows.length - 2)), cell: 'remove' });
    else drop();
  };
  const cellIn = (target: EventTarget | null) => (target instanceof HTMLElement && table.current?.contains(target) ? target.closest<HTMLElement>('[data-cell]') : null);
  const drop = () => cellIn(document.activeElement)?.blur();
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

  useLayoutEffect(() => {
    if (!goTo) return;
    table.current?.querySelector<HTMLInputElement>(`[data-cell="${goTo.row}-${goTo.cell}"]`)?.focus();
    if (goTo.select && document.activeElement instanceof HTMLInputElement) document.activeElement.select();
    setGoTo(null);
  }, [goTo]);
  /** Leaves the row that was filled in: the rows take their order, and the box just entered goes with
   *  its own row, so no letter lands on another team. */
  const keyed = useRef(false); // Tab selects what is in the box it goes to, a press does not
  const enter = (row: number, target: EventTarget) => {
    setTypedIn(row);
    if (!held || held.row === row) return;
    const cell = cellIn(target)?.dataset.cell;
    const to = order && auto ? orderOf(shown(held), columns, order).indexOf(row) : row;
    setHeld(null);
    if (cell && to >= 0 && to !== row) setGoTo({ row: to, cell: cell.split('-')[1], select: keyed.current });
  };
  // A list that changed from outside (another operator, Undo, a fill): the box being typed in goes with
  // its row, or is left, so no letter lands on the row that took its place.
  const before = useRef(drawnValue);
  useLayoutEffect(() => {
    if (value !== mine.current) {
      mine.current = value;
      setAsIs(false);
      const box = cellIn(document.activeElement);
      const [row, cell] = box?.dataset.cell?.split('-') ?? [];
      if (box) {
        // Whose row it is: its first cell that no rule writes. Two of one name cannot be told apart.
        const own = columns.findIndex((column) => ![order?.place ?? '', ...Object.keys(order?.count ?? {})].some((other) => other.trim().toLowerCase() === column.toLowerCase()));
        const name = (cells: string[] | undefined) => (cells?.[Math.max(0, own)] ?? '').trim();
        const old = edits.rows(before.current).map(name);
        const names = edits.rows(value).map(name);
        const was = old[Number(row)] ?? '';
        const one = [old, names].every((list) => list.indexOf(was) === list.lastIndexOf(was));
        const to = was === '' && !before.current.split('\n')[Number(row)] ? names.length : was !== '' && one ? names.indexOf(was) : -1;
        if (to < 0) box.blur();
        else if (to !== Number(row)) setGoTo({ row: to, cell });
      }
    }
    before.current = drawnValue;
  }, [value, drawnValue, edits, columns, order]);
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
      onKeyDownCapture={() => (keyed.current = true)} onMouseDownCapture={() => (keyed.current = false)}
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
                      type(row, [`${row}-${col}`], (typed) => edits.set(typed, row, col, text));
                    }}
                    onPaste={(e) => {
                      const text = e.clipboardData.getData('text');
                      if (edits.paste(drawnValue, row, col, text) === null) return;
                      e.preventDefault();
                      const into = text.trimEnd().split(/\r\n?|\n/).flatMap((line, i) => line.split(/[\t|]/).map((_, j) => `${row + i}-${col + j}`));
                      type(row, into, (typed) => edits.paste(typed, row, col, text) ?? typed);
                    }}
                  />
                </td>
              ))}
              {/* A press takes no focus from the box being typed in, so the rows stand still under it. */}
              <td className="ctl-list-end" onMouseDown={(e) => e.preventDefault()}>
                {row < rows.length && (
                  <>
                    <button type="button" title="Move up" aria-label={`Move row ${row + 1} up`} data-cell={`${row}-up`} disabled={row === 0} onClick={(e) => move(row, -1, byKey(e))}>↑</button>
                    <button type="button" title="Move down" aria-label={`Move row ${row + 1} down`} data-cell={`${row}-down`} disabled={row === rows.length - 1} onClick={(e) => move(row, 1, byKey(e))}>↓</button>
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
              onChange={(e) => {
                fix(!e.target.checked);
                setAsIs(false);
                setHeld(null);
                if (e.target.checked) send(trimmed(ordered(drawnValue, columns, order)));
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
