// "MAKE MY SHEET" on the Data tab: a production made from a kit gets the kit's own workbook, any other one a
// file made from its graphics (control/makeSheet.ts and liveBook.ts, docs/work-specs/type-on-graphic/spec.md).
// It is saved once and connected to every graphic it fills.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { bookFed, loadBookHandle } from '../../control/cueBookMemory';
import { canSaveFiles, saveFileHandle, saveNewWorkbook, type LinkedFile } from '../../control/fileHandles';
import { fileChoice, fileRead, parseXlsx, type FileHandleLike } from '../../control/fileSource';
import { hasOwnWords, liveBook, liveFileFor, liveView, MAX_GRAPHICS, planLive, tooMuch, type LiveBook } from '../../control/liveBook';
import { kitSheetFor, planSheet, samePlan, sheetView, type SheetPlan } from '../../control/makeSheet';
import { offeredValues, sheetContent, SHEET_TIMEOUT_MS, type SheetRead, type SourceRead, type SourceStatusStore } from '../../control/sheetSource';
import { uuid } from '../../model/id';
import { keptWrite } from '../../model/keptWrite';
import { connectNewSheet, loadShows, type FileShowSource, type Show } from '../../model/shows';
import { nameList } from './CueRundown';

const TAB = 'NoaCG';
type Rows = SheetRead & { ok: true };

/** A read of the workbook as the values it offers a source. */
const offers = (read: Rows, id: string) => offeredValues(id, 'values', sheetContent('values', read.rows, read.noValue, read.blanks), 'file');
const sameCells = (a: Rows, b: Rows) => JSON.stringify([a.rows, a.noValue, a.blanks]) === JSON.stringify([b.rows, b.noValue, b.blanks]);
const readBack = (handle: FileHandleLike): Promise<SourceRead> =>
  fileRead({ handle: async () => handle, format: 'xlsx', sheet: TAB, shape: 'values', once: true }).read(AbortSignal.timeout(SHEET_TIMEOUT_MS));

/** Every file a production here reads, and each one's cues in a spreadsheet that this browser remembers. */
export async function fedFiles(): Promise<LinkedFile[]> {
  const of = loadShows().map(async (s) => {
    const cues = await loadBookHandle(s.id);
    const sources = (s.sources ?? []).flatMap((o) => (o.kind === 'file' ? [{ production: s.id, id: o.id, config: o.config }] : []));
    return cues ? [...sources, bookFed(s.id, cues.name)] : sources;
  });
  return (await Promise.all(of)).flat();
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

interface Book {
  id: string;
  read: Rows;
  bytes: Uint8Array;
  handle: FileHandleLike | null;
  /** The file made from this production, or null for a kit's. */
  live: LiveBook | null;
  /** The graphics without a tick when it was made. */
  off: ReadonlySet<string>;
}
const NONE: ReadonlySet<string> = new Set();

/** What the workbook, as it was read, would do to a production. */
const planOf = (book: Book, show: Show): SheetPlan => (book.live ? planLive(liveView(show), book.read, book.id, book.live) : planSheet(sheetView(show), offers(book.read, book.id)));

/** What the file would change, in words. `picks`: the graphics to choose from. */
function Changes({ plan, picks }: { plan: SheetPlan; picks: ReactNode }) {
  const cues = [...new Set(plan.changes.map((c) => c.cue))];
  const empty = plan.changes.filter((c) => c.to.trim() === '').length;
  return (
    <>
      {picks ?? <p>Fills {count(plan.fills.length, 'graphic')}: {nameList(plan.fills)}.</p>}
      {plan.changes.length === 0 ? plan.fills.length > 0 && <p>They go on showing what they show now.</p> : (
        <p className="status-warn">
          {count(plan.changes.length, 'value')} would change to the file’s{empty > 0 ? `, ${empty} of them to nothing` : ''}, in {nameList(cues)}. What was typed there is no longer shown.
        </p>
      )}
      {plan.left.length > 0 && <p className="hint">Left as they are: {plan.left.map((l) => `${l.graphic} (${l.why})`).join(', ')}.</p>}
      {hasOwnWords(plan.left) && <p className="hint">For the words of single cues, use Cues in a spreadsheet in the rundown’s + Add menu, or give each cue a graphic of its own.</p>}
    </>
  );
}

export function MakeSheet({ show, setShows, store, onAir }: {
  show: Show;
  setShows: (shows: Show[]) => void;
  store: SourceStatusStore;
  /** The graphics on air now, null while this page does not know. */
  onAir: ReadonlySet<string> | null;
}) {
  const kit = useMemo(() => kitSheetFor(show), [show]);
  const offered = useMemo(() => kit !== null || liveFileFor(show), [kit, show]);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
  /** The workbook under review: the kit's, or the operator's own once it is saved (`handle`). */
  const [book, setBook] = useState<Book | null>(null);
  /** Graphics whose tick was taken away. */
  const [off, setOff] = useState(NONE);
  const openNo = useRef(0);
  useEffect(() => () => void (openNo.current += 1), []);
  const plan = useMemo(() => book && planOf(book, show), [book, show]);
  /** What the page knows when a file window closes, not when it opened. */
  const airNow = useRef(onAir);
  airNow.current = onAir;

  const say = (text: string, ok = false) => setNote({ text, ok });
  // Until it is saved, a file of this production is made again when the production or a tick changes.
  const making = book?.live && !book.handle ? book.id : null;
  useEffect(() => {
    if (!making) return;
    let old = false;
    void liveBook(liveView(show), show.name, (g) => !off.has(g)).then((live) => {
      if (!old) setBook((was) => (was?.id === making && !was.handle ? { ...was, live, off, read: live.read, bytes: live.bytes } : was));
    }, () => undefined);
    return () => void (old = true);
  }, [making, show, off]);

  const close = () => {
    openNo.current += 1;
    setBook(null);
    setBusy(null);
  };
  const open = async () => {
    const no = (openNo.current += 1);
    setNote(null);
    const id = `s${uuid().replace(/-/g, '').slice(0, 10)}`;
    if (!kit) {
      setBusy('Making it…');
      const live = await liveBook(liveView(show), show.name, () => true).catch(() => null);
      if (no !== openNo.current) return;
      setBusy(null);
      setOff(NONE);
      return live ? setBook({ id, read: live.read, bytes: live.bytes, handle: null, live, off: NONE }) : say('The file could not be made. Try again.');
    }
    setBusy('Getting it…');
    const bytes = await fetch(`/packs/${kit.path}-example.xlsx`).then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : null)).catch(() => null);
    const read = bytes && (await parseXlsx(bytes, TAB).catch(() => null));
    if (no !== openNo.current) return;
    setBusy(null);
    if (!read?.ok) return say('The workbook could not be downloaded. Check your connection and try again.');
    setBook({ id, read, bytes: bytes!, handle: null, live: null, off: NONE });
  };

  /** Connect the file as it was read, by the list on screen. */
  const connect = async (made: Book, handle: FileHandleLike, shown: SheetPlan, no: number) => {
    const { id } = made;
    const refused = (why: string) => {
      setShows(loadShows());
      setBook({ ...made, handle });
      say(`${handle.name} is saved but not connected: ${why}`);
    };
    const config: FileShowSource['config'] = { ...fileChoice(handle.name, 'xlsx', TAB), shape: 'values' };
    const remembered = await saveFileHandle({ production: show.id, id, config }, handle);
    // Nothing waits between this look and the write. A page that was left no longer knows what is on air.
    if (no !== openNo.current) return;
    const live = airNow.current;
    if (!live) return refused('what is on air is not known.');
    if (shown.fills.some((g) => live.has(g))) return refused('a graphic it fills has gone on air.');
    const result = keptWrite(() => connectNewSheet(show.id, { id, kind: 'file', label: handle.name, config }, shown.entries, (stored) => samePlan(planOf(made, stored), shown)));
    const failure = result.error ?? (result.shows.some((s) => s.id === show.id) ? await result.kept : 'the production is gone.');
    if (failure) return refused(failure);
    setShows(loadShows());
    close();
    store.poke(id);
    say(`${handle.name} now fills ${count(shown.fills.length, 'graphic')}. Open it in Excel, press Enable Editing if it shows a yellow bar, turn AutoSave off, and press Ctrl+S after each change.${remembered ? '' : ' This browser could not remember the file, so choose it again after a reload.'}`, true);
  };
  const press = async () => {
    if (!book || !plan || busy || book.off !== off) return;
    const no = openNo.current;
    setNote(null);
    setBusy('Saving…');
    try {
      let { handle } = book;
      if (!handle) {
        const saved = await saveNewWorkbook(book.bytes, book.live ? `${show.name} live` : show.name, await fedFiles());
        if ('error' in saved) return say(saved.error);
        handle = saved.handle;
      }
      const back = await readBack(handle);
      if (!back.ok) return say(`${handle.name} could not be read back: ${back.error}. Nothing is connected.`);
      if (!('rows' in back)) return;
      // The first time it must be the workbook itself; after that it is the operator's.
      if (!book.handle && !sameCells(back, book.read)) return say(`${handle.name} did not come back as it was saved. Nothing is connected. Save it again under another name.`);
      if (book.handle && !sameCells(back, book.read)) {
        if (book.live && tooMuch(book.live, back, book.id, true)) return say(`${handle.name} has too much in it to go on air at once. Take some of it out, save it and press again. Nothing is connected.`);
        setBook({ ...book, read: back });
        return say(`${handle.name} has changed. Look at what it would do, then press again.`);
      }
      await connect({ ...book, read: back }, handle, plan, no);
    } finally {
      setBusy(null);
    }
  };

  if (!book && (!offered || show.graphics.length === 0)) return note && <p className={note.ok ? 'status-ok' : 'status-bad'} role="status" data-testid="make-sheet-note">{note.text}</p>;
  const airing = plan && onAir ? plan.fills.filter((g) => onAir.has(g)) : [];
  const changes = plan?.changes.length ?? 0;
  const live = book?.live;
  const large = !!live && !book.handle && tooMuch(live, book.read, book.id, false);
  // A graphic that cannot go in has its reason below, not a tick.
  const ticks = live && show.graphics.map((g) => g.name).filter((name) => plan!.fills.includes(name) || (off.has(name) && !plan!.left.some((l) => l.graphic === name)));
  return (
    <section className="pd-source-card pd-make-sheet" data-testid="make-sheet">
      <div className="pd-source-head">
        <h3>{kit && !live ? 'An Excel file that looks like your graphics' : 'One Excel file for your graphics'}</h3>
        <span className="pd-source-actions">
          {canSaveFiles()
            ? !book && <button type="button" className="primary" disabled={busy !== null} onClick={() => void open()} data-testid="make-sheet-open">{busy ?? 'Make my sheet…'}</button>
            : kit && <a href={`/packs/${kit.path}-example.xlsx`} download>Download it</a>}
        </span>
      </div>
      {!canSaveFiles() && <p className="hint">{kit ? 'Chrome and Edge on a computer connect it for you. Its first tab says how to connect it here.' : 'In Chrome or Edge on a computer.'}</p>}
      {book && plan && (
        <div role="group" aria-label="Make my sheet" data-testid="make-sheet-plan">
          <Changes
            plan={plan}
            picks={ticks && (
              <fieldset className="pd-make-sheet-picks" disabled={busy !== null || book.handle !== null} data-testid="make-sheet-picks">
                <legend>Typed in the file from now on, not here:</legend>
                {ticks.map((name) => (
                  <label key={name}>
                    <input type="checkbox" checked={!off.has(name)} onChange={(e) => setOff((was) => new Set(e.target.checked ? [...was].filter((n) => n !== name) : [...was, name]))} /> {name}
                  </label>
                ))}
              </fieldset>
            )}
          />
          {live && <p className="hint">What is saved in the file goes on air at once.</p>}
          {large && <p className="status-warn">That is too much for one file. Take ticks away: at most {MAX_GRAPHICS} graphics, and no very long lists.</p>}
          {!onAir && <p className="status-warn">What is on air is not known yet, so nothing can be connected.</p>}
          {airing.length > 0 && <p className="status-warn">On air now: {nameList(airing)}. Take {airing.length === 1 ? 'it' : 'them'} out first.</p>}
          {!book.handle && <p className="hint">Save it as a new file. Picking an old one empties it.</p>}
          <button type="button" className="primary" disabled={busy !== null || !onAir || airing.length > 0 || plan.fills.length === 0 || large || book.off !== off} onClick={() => void press()} data-testid="make-sheet-save">
            {busy ?? `${book.handle ? 'Connect the file you saved' : 'Save the file'}${changes > 0 ? ` and change ${count(changes, 'value')}` : '…'}`}
          </button>
          <button type="button" disabled={busy !== null} onClick={close} data-testid="make-sheet-cancel">Cancel</button>
        </div>
      )}
      {note && <p className={note.ok ? 'status-ok' : 'status-bad'} role="status" data-testid="make-sheet-note">{note.text}</p>}
    </section>
  );
}
