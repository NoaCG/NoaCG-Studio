// TYPING ON THE PICTURE (docs/work-specs/type-on-graphic/spec.md): the cue's graphic drawn large, with a
// box over each value it shows. The boxes write the same draft as the ones below, so nothing airs before
// Update or Take, and a value the picture does not show is changed below as before.
//
// The picture is a copy of the graphic made for editing (preview/valuePlaces.ts): it is never an output,
// and its clocks and steps are its own.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent } from 'react';
import type { FieldDescriptor } from '../../model/fieldModel';
import type { SpxTemplate } from '../../model/types';
import type { OrderRule } from '../../control/listOrder';
import { listLines } from '../../control/listShapes';
import { listColumns, listEdits, listShape } from '../../control/listTable';
import { composeDocument } from '../../preview/composeDocument';
import { guardLoops } from '../../preview/guardLoops';
import { framingTransform, type GraphicBox } from '../../preview/frameGraphic';
import { postPreviewCmd, PREVIEW_BOX_TYPE } from '../../preview/previewProtocol';
import { PLACES_TYPE, probeWords, withPlaces, type PlacesAnswer, type PlacesAsk, type ValueCell, type ValuePlace } from '../../preview/valuePlaces';
import { FieldControl } from '../fields/FieldControl';
import { updatesFromBox } from '../playoutKeys';
import { holdFocus } from '../fields/typingFocus';
import type { SharedOrder } from '../fields/handOrder';
import { useListRows } from '../fields/useListRows';
import { framePicture, grown, NOTHING, placeStyle, SILENT_WORDS, type PictureView } from './picturePlace';

/** A field typed on the picture. */
export interface PictureField {
  descriptor: FieldDescriptor;
  value: string;
  onChange: (value: string) => void;
  order: OrderRule | null;
  orderKey: string;
  sharedOrder: SharedOrder;
}

/** The columns a list is edited with: those its title names, or as many as its longest row has. */
const columnsOf = (d: FieldDescriptor, value: string): string[] =>
  listColumns(d) ?? Array.from({ length: Math.max(1, ...value.split('\n').map((line) => line.split('|').length)) }, (_, i) => `Part ${i + 1}`);

/** A list's rows, and its text with one cell written, as its graphic parts the lines. */
const editsOf = (d: FieldDescriptor, value: string) => {
  const columns = columnsOf(d, value).length;
  const shape = listShape(d);
  const edits = listEdits(columns, !!shape);
  if (!shape) return edits;
  const lines = listLines(columns, shape.reading);
  return {
    rows: (text: string) => edits.rows(lines.into(text)),
    set: (text: string, row: number, col: number, word: string) => lines.out(edits.set(lines.into(text), row, col, word), text),
  };
};

const cellsOf = (field: PictureField, value: string): ValueCell[] => {
  const id = field.descriptor.key;
  if (field.descriptor.kind !== 'lines') return [{ field: id, row: 0, col: 0, value }];
  return editsOf(field.descriptor, value).rows(value).flatMap((cells, row) =>
    // "# Group A" is a heading: the graphic draws what stands after the mark.
    !listShape(field.descriptor) && /^\s*#/.test(cells[0]) ? [] : cells.map((cell, col) => ({ field: id, row, col, value: cell, inList: true })));
};

/** The fields' data with `words` in place of the cells, in their order. */
const withWords = (fields: PictureField[], values: Record<string, string>, cells: ValueCell[], words: string[]): Record<string, string> => {
  const data = { ...values };
  for (const field of fields) {
    const id = field.descriptor.key;
    const edits = field.descriptor.kind === 'lines' ? editsOf(field.descriptor, values[id]) : null;
    cells.forEach((cell, i) => {
      if (cell.field === id) data[id] = edits ? edits.set(data[id], cell.row, cell.col, words[i]) : words[i];
    });
  }
  return data;
};

/** What the graphic paints, with a margin. */
function around(painted: PlacesAnswer['painted'], canvas: { width: number; height: number }): GraphicBox | null {
  if (!painted || ![painted.x, painted.y, painted.w, painted.h].every(Number.isFinite)) return null;
  const room = canvas.height / 40;
  const x = Math.max(0, painted.x - room);
  const y = Math.max(0, painted.y - room);
  const w = Math.min(canvas.width, painted.x + painted.w + room) - x;
  const h = Math.min(canvas.height, painted.y + painted.h + room) - y;
  return w <= 0 || h <= 0 ? null : { x, y, w, h };
}

/** The part of the picture to show: all of it where the graphic paints most of it. */
const partOf = (box: GraphicBox | null, canvas: { width: number; height: number }) => (box && box.w * box.h > canvas.width * canvas.height * 0.55 ? null : box);

const isPlace = (place: ValuePlace | null | undefined): place is ValuePlace => !!place && [place.x, place.y, place.w, place.h, place.size].every(Number.isFinite);

/** The places that are their value's own. A graphic that puts its rows in an order of its own, or drops
 *  one without a name, draws another row at a row's place: then its words are not that row's either. */
function placesOf({ cells, places }: { cells: ValueCell[]; places: (ValuePlace | null)[] }): Map<string, ValuePlace> {
  const rows = new Map<string, { name: string; words: boolean[]; numbers: boolean[] }>();
  const rowOf = (cell: ValueCell) => `${cell.field}.${cell.row}`;
  // "York" is found in another row's "New York" too: then only a text that is it alone says whose it is.
  const plain = (text: string) => text.toLowerCase().replace(/\s+/g, '');
  const within = (cell: ValueCell) => cells.some((other) => other.field === cell.field && other.col === cell.col && other.row !== cell.row && plain(other.value) !== plain(cell.value) && plain(other.value).includes(plain(cell.value)));
  cells.forEach((cell, i) => {
    const place = places[i];
    if (!isPlace(place) || cell.value.trim() === '') return;
    const row = rows.get(rowOf(cell)) ?? { name: `${cell.field}:`, words: [], numbers: [] };
    rows.set(rowOf(cell), row);
    if (/\p{L}/u.test(cell.value)) row.name += `${cell.value.trim()}|`;
    (/\p{L}/u.test(cell.value) ? row.words : row.numbers).push(place.holds && (place.whole || !within(cell)));
  });
  // Rows of the same words are told apart by their numbers, or not at all.
  const names = [...rows.values()].map((row) => row.name);
  const sure = ({ name, words, numbers }: { name: string; words: boolean[]; numbers: boolean[] }) =>
    (words.length > 0 && names.indexOf(name) === names.lastIndexOf(name) ? words : [...words, ...numbers]).every(Boolean);
  const found = new Map<string, ValuePlace>();
  cells.forEach((cell, i) => {
    const place = places[i];
    if (!isPlace(place)) return;
    const row = rows.get(rowOf(cell));
    // Nothing says where an empty row of a list is, nor whose text stands at an empty cell's place.
    const own = cell.value === '' && !cell.inList ? true : place.holds && !!row && sure(row);
    if (own) found.set(`${rowOf(cell)}.${cell.col}`, place);
  });
  return found;
}

type Placed = (cell: { row: number; col: number; value: string }) => { style: CSSProperties } | null;

function ListBoxes({ field, placed, onDrawn, onKey }: { field: PictureField; placed: Placed; onDrawn: (id: string, value: string) => void; onKey: (e: KeyboardEvent<HTMLInputElement>) => void }) {
  const columns = columnsOf(field.descriptor, field.value);
  const { around, drawn, drawnText, enter, set, paste, going } = useListRows({ columns, shape: listShape(field.descriptor), value: field.value, onChange: field.onChange, order: field.order, orderKey: field.orderKey, shared: field.sharedOrder });
  // The picture shows the rows as they stand under the boxes, before a ranking puts them in order.
  const id = field.descriptor.key;
  useLayoutEffect(() => onDrawn(id, drawnText), [id, drawnText, onDrawn]);
  return (
    <div className="pic-list" {...around}>
      {drawn.map((cells, row) => cells.map((cell, col) => {
        const place = placed({ row, col, value: cell });
        return place && (
          <input key={`${row}-${col}`} data-cell={`${row}-${col}`} data-on={`${id}.${row}.${col}`} aria-label={`${columns[col]}, row ${row + 1}, on the picture`} style={place.style} value={cell}
            onFocus={(e) => enter(row, e.target)} onKeyDown={onKey} onChange={(e) => set(row, col, e.target.value)}
            onPaste={(e) => {
              if (!e.currentTarget.readOnly && paste(row, col, e.clipboardData.getData('text'))) e.preventDefault();
            }} />
        );
      }))}
      {going && <span className="pic-going" role="status">{going.name} goes to row {going.to}</span>}
    </div>
  );
}

/** The most values looked for: past it a list is far longer than a graphic draws. */
const MOST = 400;
/** More than any board draws at once. */
const LONG = 150;
/** Seconds without an answer after which the picture goes: the first may bring large files with it. */
const SILENT = { first: 15, later: 5 };
/** Milliseconds after which a search word that still stands in the graphic is there to stay. */
const KEEPS = 3000;

export default function PictureEditor({ template, fields, values, onUpdate, view, none, onView, onSilent }: {
  template: SpxTemplate;
  /** The fields that may be typed on the picture. */
  fields: PictureField[];
  /** Every value the graphic is drawn with, by field. */
  values: Record<string, string>;
  /** Sends the draft to air; null while the cue is not on air. */
  onUpdate: (() => void) | null;
  /** What its place was made for, undefined before anything is known, and what it turns out to be. */
  view: PictureView | undefined;
  /** None of its values was found when it was opened: a line says so in its place. */
  none: boolean;
  /** `still`: its place must not move now. */
  onView: (view: PictureView, still: boolean) => void;
  /** The graphic's copy does not answer any more. */
  onSilent: () => void;
}) {
  // By its parts: the template is a fresh lookup at every render, and a new document reloads the frame.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const doc = useMemo(() => guardLoops(withPlaces(composeDocument(template, { liveControl: true }))), [template.html, template.css, template.js, template.assets]);
  const canvas = useRef(template.resolution);
  canvas.current = template.resolution;
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const [box, setBox] = useState<GraphicBox | null>(null);
  /** What it paints since a value has changed. */
  const [paints, setPaints] = useState<GraphicBox | null>(null);
  /** Which load of the copy is asked, below zero while the next one loads. */
  const [settled, setSettled] = useState(0);
  const settle = () => setSettled((n) => (n > 0 ? n : 1 - n));
  const [answer, setAnswer] = useState<{ cells: ValueCell[]; places: (ValuePlace | null)[]; leftover: boolean; calm?: boolean; late?: boolean } | null>(null);
  const [held, setHeld] = useState<Record<string, string>>({});
  const drawn = useMemo(() => {
    const now = { ...values };
    for (const { descriptor } of fields) if (held[descriptor.key] !== undefined && descriptor.kind === 'lines') now[descriptor.key] = held[descriptor.key];
    return now;
  }, [values, fields, held]);
  const asked = useRef<{ id: number; shape: string; doc: number; cells: ValueCell[]; fresh: boolean; answered: number }>({ id: 0, shape: '', doc: 0, cells: [], fresh: true, answered: 0 });
  /** The copy left the page's questions without an answer, and is out of the page for good, also when the
   *  graphic's design changes: only the button starts another. */
  const [gone, setGone] = useState(false);
  const waiting = useRef({ asked: true, heard: false, seconds: 0 });
  const silent = useRef(onSilent);
  silent.current = onSilent;
  useEffect(() => {
    if (gone) return;
    waiting.current = { asked: true, heard: false, seconds: 0 };
    setSettled((n) => -Math.abs(n));
    // Seconds that this page ran and was seen in, one by one: a sleep is one, whatever the clock says.
    const watch = setInterval(() => {
      const now = waiting.current;
      now.seconds = now.asked && document.visibilityState === 'visible' ? now.seconds + 1 : 0;
      if (now.seconds < (now.heard ? SILENT.later : SILENT.first)) return;
      clearInterval(watch);
      setGone(true);
      silent.current();
    }, 1000);
    return () => clearInterval(watch);
  }, [doc, gone]);
  const cells = fields.flatMap((field) => cellsOf(field, drawn[field.descriptor.key] ?? '')).slice(0, MOST);
  const shape = cells.map((c) => `${c.field}.${c.row}.${c.col}`).join();
  const data = JSON.stringify(drawn);

  /** The document whose view has been framed; typing before its first answer does not skip that. */
  const framed = useRef(0);
  useEffect(() => {
    if (settled <= 0 || gone) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let watch: ReturnType<typeof setInterval> | undefined;
    const look = () => {
      const win = frame.current?.contentWindow;
      const anew = asked.current.shape !== shape || asked.current.doc !== settled;
      const words = anew ? probeWords(cells.map((c) => c.value)) : [];
      const id = asked.current.id + 1;
      const toFrame = anew || framed.current !== settled;
      asked.current = { id, shape, doc: settled, cells, fresh: toFrame, answered: anew ? 0 : asked.current.answered };
      const ask = (frame: boolean, probes?: PlacesAsk['probes']) => {
        waiting.current.asked = true;
        win?.postMessage({ type: PLACES_TYPE, ask: id, data, probes, values: cells.map((c) => c.value), frame } satisfies PlacesAsk, '*');
      };
      if (anew) {
        setAnswer((last) => last && { ...last, leftover: true });
        ask(toFrame, [null, ...fields].map((only) => ({
          data: JSON.stringify(withWords(only ? [only] : fields, drawn, cells, words)),
          words: words.map((word, i) => (!only || cells[i].field === only.descriptor.key ? word : null)),
        })));
      }
      postPreviewCmd(win, { cmd: 'update', data });
      // A graphic may move to its new values: the last answer is the one that stands.
      timers.push(...[0, 120, 700, 1300].map((ms) => setTimeout(() => ask(toFrame || ms === 1300), ms)));
      // And one that pages or orders itself moves later too.
      watch = setInterval(() => document.visibilityState === 'visible' && ask(false), 1500);
    };
    // A long list is drawn again once its typist pauses, as it takes longer than a letter does.
    if (cells.length > LONG) timers.push(setTimeout(look, 300));
    else look();
    return () => {
      timers.forEach(clearTimeout);
      clearInterval(watch);
    };
    // `data` and `shape` say everything the values and the fields do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, shape, settled, gone]);

  useEffect(() => {
    const hear = (ev: MessageEvent) => {
      if (ev.source !== frame.current?.contentWindow || !ev.data) return;
      if (ev.data.type === PREVIEW_BOX_TYPE) settle();
      else if (ev.data.type === PLACES_TYPE) {
        const { ask, places, painted, leftover } = ev.data as PlacesAnswer;
        waiting.current = { asked: false, heard: true, seconds: 0 };
        if (ask === asked.current.id && Array.isArray(places)) {
          // A graphic may draw a word only after its first answer, so the first alone says nothing, however late.
          asked.current.answered ||= performance.now();
          const since = performance.now() - asked.current.answered;
          setAnswer({ cells: asked.current.cells, places, leftover: leftover === true || since < 100, calm: since > 600, late: since > KEEPS });
          // The view stands still while values are typed.
          if (painted === undefined) return;
          const now = around(painted, canvas.current);
          if (asked.current.fresh) setBox(partOf(now, canvas.current));
          setPaints(asked.current.fresh ? null : now);
          framed.current = asked.current.doc;
        }
      }
    };
    window.addEventListener('message', hear);
    return () => window.removeEventListener('message', hear);
  }, []);
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const { width: across, height: down } = template.resolution;
  const framing = framePicture(box, template.resolution, { width, height });
  // No box before its place is settled: it would move under a press, or go while it is typed in.
  const found = answer && view !== undefined ? placesOf(answer) : new Map<string, ValuePlace>();
  // The box being typed in stays where it was, whatever the graphic makes of the text: without a box in
  // focus the next letters are the operator's keys, and Space is Take.
  const [focused, setFocused] = useState<string | null>(null);
  // A longer text is seen whole again once its box is left; the place keeps its size.
  const more = paints && focused === null ? grown(box, paints) : null;
  useEffect(() => {
    if (more) setBox(more);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(more)]);
  const last = useRef(new Map<string, ValuePlace>());
  const kept = focused === null || found.has(focused) ? undefined : last.current.get(focused);
  if (focused !== null && kept) found.set(focused, kept);
  useLayoutEffect(() => void (last.current = found));
  // A box that goes while it is typed in (its field gets a source, its cue leaves the air and the editor
  // turns to another) leaves the focus in good hands.
  const typedIn = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!typedIn.current || typedIn.current.isConnected) return;
    typedIn.current = null;
    if (document.activeElement === document.body) holdFocus();
  });
  useLayoutEffect(() => () => {
    if (typedIn.current && typedIn.current === document.activeElement) queueMicrotask(() => document.activeElement === document.body && holdFocus());
  }, []);
  // Gone, it keeps the box that is typed in, and that one until it is left.
  if (gone) for (const key of found.keys()) if (key !== focused) found.delete(key);
  // Never a search word in view: the picture waits until the graphic has drawn its values again.
  const wordless = answer !== null && !answer.leftover;
  const keeps = answer !== null && answer.leftover && !!answer.late;
  // What its place is made for, once and before the picture is seen, when the graphic has come to rest:
  // nothing where none can be typed, as credits that roll.
  const some = view === undefined ? answer !== null && placesOf(answer).size > 0 : found.size > 0;
  const calm = !!answer?.calm;
  useEffect(() => {
    const typing = !!document.activeElement?.closest('.pd-fields, .pic-editor');
    if ((wordless && !gone && (calm || typing)) || keeps) onView(some && wordless ? box : 'nothing', typing);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wordless, keeps, calm, some, box, gone]);
  const placedIn = (field: PictureField): Placed => ({ row, col, value }) => {
    const place = none ? undefined : found.get(`${field.descriptor.key}.${row}.${col}`);
    if (!place) return null;
    const { scale, tx, ty } = framing;
    const size = Math.min(48, Math.max(13, place.size * scale));
    const w = Math.max(place.w * scale, size * 1.6) + 8;
    const h = Math.max(place.h * scale, size * 1.35);
    const middle = { x: width / 2 + (place.x + place.w / 2 - across / 2 + tx) * scale, y: height / 2 + (place.y + place.h / 2 - down / 2 + ty) * scale };
    // A box over a wide element starts where its text does; a small one grows around its middle.
    return { style: { left: Math.max(4, Math.min(middle.x - w / 2, width - 60)), top: middle.y - h / 2, height: h, '--size': `${size}px`, textAlign: place.align === 'right' || place.align === 'end' ? 'right' : place.align === 'center' ? 'center' : 'left', '--wide': `${w}px`, '--typed': `${value.length + 2}ch`, maxWidth: width - Math.max(4, middle.x - w / 2) - 4 } as CSSProperties };
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') e.currentTarget.blur();
    if (e.key !== 'Enter') return;
    const update = updatesFromBox(e.nativeEvent);
    e.preventDefault();
    if (update) onUpdate?.();
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const [row, col] = (e.currentTarget.dataset.cell ?? '').split('-').map(Number);
    const below = e.currentTarget.parentElement?.querySelector<HTMLInputElement>(`[data-cell="${row + (e.shiftKey ? -1 : 1)}-${col}"]`);
    below?.focus();
  };
  const onDrawn = useCallback((id: string, value: string) => setHeld((all) => (all[id] === value ? all : { ...all, [id]: value })), []);

  return (
    <div className="pic-editor" ref={stage} style={placeStyle(view, template.resolution)} data-testid="picture-editor" data-found={found.size} data-cells={cells.length}
      onFocus={(e: FocusEvent<HTMLElement>) => {
        typedIn.current = e.target;
        setFocused(e.target.dataset.on ?? null);
      }}
      onBlur={() => {
        if (!document.hasFocus()) return;
        typedIn.current = null;
        setFocused(null);
      }}>
      {none && !gone && <p role="status">{NOTHING}</p>}
      {gone ? <p role="status">{SILENT_WORDS}</p> : <iframe key={doc} ref={frame} title="The graphic, to type on" sandbox="allow-scripts" srcDoc={doc} tabIndex={-1} aria-hidden="true"
        onLoad={({ currentTarget }) => {
          waiting.current.asked = false;
          setSettled((n) => (n > 0 ? n + 1 : n));
          postPreviewCmd(frame.current?.contentWindow, { cmd: 'settle', data, still: true });
          // A graphic whose first part has no size, as an emptied one, never says that it has settled.
          setTimeout(() => frame.current === currentTarget && settle(), 800);
        }}
        style={{ width: across, height: down, transform: framingTransform(framing), visibility: wordless && view !== undefined && !none ? undefined : 'hidden' }} />}
      {fields.map((field) => {
        const id = field.descriptor.key;
        const placed = placedIn(field);
        if (field.descriptor.kind === 'lines') return <ListBoxes key={field.orderKey} field={field} placed={placed} onDrawn={onDrawn} onKey={onKey} />;
        const place = placed({ row: 0, col: 0, value: field.value });
        return place && (
          <FieldControl key={field.orderKey} descriptor={{ ...field.descriptor, label: `${field.descriptor.label}, on the picture` }} value={field.value} onChange={(value) => field.onChange(String(value))} asText onEmpty={() => field.onChange('')}
            box={{ style: place.style, onKeyDown: onKey, 'data-on': `${id}.0.0` }} />
        );
      })}
    </div>
  );
}
