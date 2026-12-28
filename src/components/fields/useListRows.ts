// THE ROWS OF A LIST WHILE SOMEONE EDITS THEM, for every place that draws them as boxes: the table
// (./ListTable.tsx) and the picture of the graphic (../home/PictureEditor.tsx).
//
// A RANKING ORDERS ITSELF where its graphic declares the rule (control/listOrder.ts). What is handed on
// is in order at every letter, so the preview and an Update from anywhere show and send the same list.
// The rows themselves hold still while one is filled in, and move when its operator leaves it.
//
// Each box carries `data-cell`, its row and its column: the focus goes with a row by it.

import { type FocusEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { listLines, type ListShape } from '../../control/listShapes';
import { listEdits } from '../../control/listTable';
import { useHandOrder, type SharedOrder } from './handOrder';
import { hush } from './typingFocus';
import { orderingOf, type OrderRule } from '../../control/listOrder';

/** While a row is filled in: the list as typed, and what it held before. */
interface Held {
  row: number;
  was: string;
  typed: string;
  /** The cells typed or pasted in, as "row-column": no counting changes them. */
  cells: ReadonlySet<string>;
  /** What was handed on for it. Any other value coming back is someone else's, and is shown. */
  sent: string;
  /** That was in the rule's order: then the rows go there, whatever another tab chose since. */
  orders: boolean;
}

/** Rows emptied at the end are gone, as `listEdits` leaves them. */
const trimmed = (value: string) => value.replace(/\n[|\s]*$/, '');

export function useListRows({ columns, shape, value: stored, onChange: store, order, orderKey = '', shared }: {
  columns: string[];
  /** How a list of our own designs parts its lines (control/listShapes.ts). */
  shape?: ListShape;
  value: string;
  onChange: (value: string) => void;
  order?: OrderRule | null;
  orderKey?: string;
  shared?: SharedOrder;
}) {
  const edits = useMemo(() => listEdits(columns.length, !!shape), [columns.length, shape]);
  const { countedRows, ordered, orderOf, rowIn } = orderingOf(shape);
  // Below here a list of ours is the plain lines of its table. What was typed stays as it was typed, though
  // the graphic's text leaves out an empty cell at the end.
  const lines = useMemo(() => shape && listLines(columns.length, shape.reading), [columns.length, shape]);
  const typedAs = useRef<{ stored: string; value: string } | null>(null);
  const value = !lines ? stored : typedAs.current?.stored === stored ? typedAs.current.value : lines.into(stored);
  const inStore = (next: string) => (lines ? lines.out(next, stored) : next);
  const onChange = (next: string) => {
    const text = inStore(next);
    typedAs.current = { stored: text, value: next };
    store(text);
  };
  const box = useRef<HTMLDivElement>(null);
  const [kept, setHeld] = useState<Held | null>(null);
  const held = kept?.sent === value ? kept : null;
  // A list that stands in another order was put so by hand, here or on another device.
  const [fixed, fix] = useHandOrder(orderKey, !!order, shared);
  // Edited while it stood so: it does not begin to order itself when a value happens to bring it in line.
  const [asIs, setAsIs] = useState(false);
  useEffect(() => { if (!fixed) setAsIs(false); }, [fixed]);
  const auto = !!order && !fixed && !asIs && ordered(value, columns, order) === value;
  const [goTo, setGoTo] = useState<{ row: number; cell: string; select?: boolean } | null>(null);
  // The row being typed in stays, when it and those above it are empty for a moment.
  const [typedIn, setTypedIn] = useState(-1);

  /** The list as typed, with the counted columns worked out. */
  const shown = (now: Pick<Held, 'was' | 'typed' | 'cells'>) =>
    order ? countedRows(now.was, now.typed, columns, order, (row, col) => now.cells.has(`${row}-${col}`)) : now.typed;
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
    setHeld({ row, was: now.was, typed, cells, sent, orders: auto });
    send(sent);
  };
  /** An edit of the whole list; one that sets an order by hand fixes it, before the list goes out. */
  const change = (next: string, byHand = false) => {
    setHeld(null);
    if (order && byHand) fix(true);
    else if (!auto) setAsIs(true);
    send(trimmed(order && auto && !byHand ? ordered(next, columns, order) : next));
  };
  const cellIn = (target: EventTarget | null) => (target instanceof HTMLElement && box.current?.contains(target) ? target.closest<HTMLElement>('[data-cell]') : null);
  const drop = () => cellIn(document.activeElement)?.blur();
  useLayoutEffect(() => {
    if (!goTo) return;
    const to = box.current?.querySelector<HTMLInputElement>(`[data-cell="${goTo.row}-${goTo.cell}"]`);
    const from = cellIn(document.activeElement);
    if (to) to.focus();
    else if (from) hush(from); // the picture does not show the row it goes to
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
    const to = order && held.orders ? orderOf(shown(held), columns, order).indexOf(row) : row;
    setHeld(null);
    if (cell && to >= 0 && to !== row) setGoTo({ row: to, cell: cell.split('-')[1], select: keyed.current });
  };
  // A list that changed from outside (another operator, Undo, a fill): the box being typed in goes with
  // its row, or takes no more letters, so none lands on the row that took its place.
  const before = useRef(drawnValue);
  useLayoutEffect(() => {
    if (value !== mine.current) {
      mine.current = value;
      setAsIs(false);
      const typing = cellIn(document.activeElement);
      // One stopped by an earlier change stays so until it is entered again: it stands over another row.
      const stopped = typing instanceof HTMLInputElement && typing.readOnly;
      const [row, cell] = typing?.dataset.cell?.split('-') ?? [];
      if (typing && !stopped) {
        const to = rowIn(before.current, value, Number(row), columns, order);
        if (to < 0) hush(typing);
        else if (to !== Number(row)) setGoTo({ row: to, cell });
      }
    }
    before.current = drawnValue;
  }, [value, drawnValue, edits, columns, order, rowIn]);
  const leave = (inside: boolean) => {
    // Another window in front is not leaving: the same box has the focus again on the way back.
    if (inside || !document.hasFocus()) return;
    setTypedIn(-1);
    setHeld(null);
  };

  const place = held?.orders && order ? orderOf(shown(held), columns, order).indexOf(held.row) : -1;
  return {
    /** Goes on the element around the boxes. */
    around: {
      ref: box,
      onKeyDownCapture: () => void (keyed.current = true),
      onMouseDownCapture: () => void (keyed.current = false),
      onBlur: (e: FocusEvent<HTMLElement>) => leave(e.currentTarget.contains(e.relatedTarget)),
    },
    edits,
    /** The list as it is drawn now, and its rows, with `drawn` holding the empty one after them. */
    drawnValue,
    /** The same as the graphic's text. */
    drawnText: inStore(drawnValue),
    rows,
    drawn,
    enter,
    /** One box typed in. */
    set: (row: number, col: number, text: string) => type(row, [`${row}-${col}`], (typed) => edits.set(typed, row, col, text)),
    /** Cells pasted from this box on; false for a plain word, which the box takes itself. */
    paste: (row: number, col: number, copied: string): boolean => {
      const text = lines ? lines.pasted(copied, col) : copied;
      if (edits.paste(drawnValue, row, col, text) === null) return false;
      const into = text.trimEnd().split(/\r\n?|\n/).flatMap((line, i) => line.split(/[\t|]/).map((_, j) => `${row + i}-${col + j}`));
      type(row, into, (typed) => edits.paste(typed, row, col, text) ?? typed);
      return true;
    },
    change,
    goTo: setGoTo,
    drop,
    auto,
    fixed,
    fix,
    orderItself: (on: boolean) => {
      setAsIs(false);
      setHeld(null);
      if (on && order) send(trimmed(ordered(drawnValue, columns, order)));
      fix(!on);
    },
    /** Where the row being filled in will go, when that is elsewhere. */
    going: held && place >= 0 && place !== held.row ? { name: rows[held.row][0] || 'This row', to: place + 1 } : null,
  };
}
