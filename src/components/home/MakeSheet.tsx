// "MAKE MY SHEET" on the Data tab: a production made from a kit gets the kit's own workbook, saved once
// and connected to every graphic it names (control/makeSheet.ts, docs/work-specs/type-on-graphic/spec.md).

import { useEffect, useMemo, useRef, useState } from 'react';
import { canSaveFiles, saveFileHandle, saveNewWorkbook } from '../../control/fileHandles';
import { fileChoice, fileNameOf, fileRead, parseXlsx, type FileHandleLike } from '../../control/fileSource';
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

/** The names of every file a production here reads, in lower case. */
const takenNames = () => new Set(loadShows().flatMap((s) => (s.sources ?? []).flatMap((o) => (o.kind === 'file' ? [fileNameOf(o.config).toLowerCase()] : []))));

/** A file name nobody uses, after the production. */
function freeFileName(name: string, taken: ReadonlySet<string>): string {
  // eslint-disable-next-line no-control-regex
  const stem = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80) || 'NoaCG';
  for (let n = 1; ; n += 1) {
    const file = `${stem}${n === 1 ? '' : ` ${n}`}.xlsx`;
    if (!taken.has(file.toLowerCase())) return file;
  }
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What the file would change, in words. */
function Changes({ plan }: { plan: SheetPlan }) {
  const cues = [...new Set(plan.changes.map((c) => c.cue))];
  const empty = plan.changes.filter((c) => c.to.trim() === '').length;
  return (
    <>
      <p>Fills {count(plan.fills.length, 'graphic')}: {nameList(plan.fills)}.</p>
      {plan.changes.length === 0 ? <p>They go on showing what they show now.</p> : (
        <p className="status-warn">
          {count(plan.changes.length, 'value')} would change to the file’s{empty > 0 ? `, ${empty} of them to nothing` : ''}, in {nameList(cues)}. What was typed there is no longer shown.
        </p>
      )}
      {plan.left.length > 0 && <p className="hint">Left as they are: {plan.left.map((l) => `${l.graphic} (${l.why})`).join(', ')}.</p>}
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
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
  /** The workbook under review: the kit's, or the operator's own once it is saved (`handle`). */
  const [book, setBook] = useState<{ id: string; read: Rows; bytes: Uint8Array; handle: FileHandleLike | null } | null>(null);
  const openNo = useRef(0);
  useEffect(() => () => void (openNo.current += 1), []);
  const plan = useMemo(() => book && planSheet(sheetView(show), offers(book.read, book.id)), [book, show]);
  /** What the page knows when a file window closes, not when it opened. */
  const airNow = useRef(onAir);
  airNow.current = onAir;

  const say = (text: string, ok = false) => setNote({ text, ok });
  const close = () => {
    openNo.current += 1;
    setBook(null);
    setBusy(null);
  };
  const open = async () => {
    const no = (openNo.current += 1);
    setNote(null);
    setBusy('Getting it…');
    const bytes = await fetch(`/packs/${kit!.path}-example.xlsx`).then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : null)).catch(() => null);
    const read = bytes && (await parseXlsx(bytes, TAB).catch(() => null));
    if (no !== openNo.current) return;
    setBusy(null);
    if (!read?.ok) return say('The workbook could not be downloaded. Check your connection and try again.');
    setBook({ id: `s${uuid().replace(/-/g, '').slice(0, 10)}`, read, bytes: bytes!, handle: null });
  };

  /** Connect the file as it was read, by the list on screen. */
  const connect = async (handle: FileHandleLike, read: Rows, shown: SheetPlan, no: number) => {
    const { id } = book!;
    const refused = (why: string) => {
      setShows(loadShows());
      setBook({ ...book!, handle, read });
      say(`${handle.name} is saved but not connected: ${why}`);
    };
    const config: FileShowSource['config'] = { ...fileChoice(handle.name, 'xlsx', TAB), shape: 'values' };
    const remembered = await saveFileHandle({ production: show.id, id, config }, handle);
    const offered = offers(read, id);
    // Nothing waits between this look and the write. A page that was left no longer knows what is on air.
    if (no !== openNo.current) return;
    const live = airNow.current;
    if (!live) return refused('what is on air is not known.');
    if (shown.fills.some((g) => live.has(g))) return refused('a graphic it fills has gone on air.');
    const result = keptWrite(() => connectNewSheet(show.id, { id, kind: 'file', label: handle.name, config }, shown.entries, (stored) => samePlan(planSheet(sheetView(stored), offered), shown)));
    const failure = result.error ?? (await result.kept);
    if (failure) return refused(failure);
    setShows(loadShows());
    close();
    store.poke(id);
    say(`${handle.name} now fills ${count(shown.fills.length, 'graphic')}. Open it in Excel, turn AutoSave off, and press Ctrl+S after each change.${remembered ? '' : ' This browser could not remember the file, so choose it again after a reload.'}`, true);
  };
  const press = async () => {
    if (!book || !plan || busy) return;
    const no = openNo.current;
    setNote(null);
    setBusy('Saving…');
    try {
      let { handle } = book;
      if (!handle) {
        const taken = takenNames();
        const saved = await saveNewWorkbook(book.bytes, freeFileName(show.name, taken), taken);
        if (!saved) return;
        if ('error' in saved) return say(saved.error);
        handle = saved.handle;
      }
      const back = await readBack(handle);
      if (!back.ok) return say(`${handle.name} could not be read back: ${back.error}. Nothing is connected.`);
      if (!('rows' in back)) return;
      // The first time it must be the workbook itself; after that it is the operator's.
      if (!book.handle && !sameCells(back, book.read)) return say(`${handle.name} did not come back as it was saved. Nothing is connected. Save it again under another name.`);
      if (book.handle && !sameCells(back, book.read)) {
        setBook({ ...book, read: back });
        return say(`${handle.name} has changed. Look at what it would do, then press again.`);
      }
      await connect(handle, back, plan, no);
    } finally {
      setBusy(null);
    }
  };

  if (!book && (!kit || show.graphics.length === 0)) return note && <p className={note.ok ? 'status-ok' : 'status-bad'} role="status" data-testid="make-sheet-note">{note.text}</p>;
  const airing = plan && onAir ? plan.fills.filter((g) => onAir.has(g)) : [];
  const changes = plan?.changes.length ?? 0;
  return (
    <section className="pd-source-card pd-make-sheet" data-testid="make-sheet">
      <div className="pd-source-head">
        <h3>An Excel file that looks like your graphics</h3>
        <span className="pd-source-actions">
          {canSaveFiles()
            ? !book && <button type="button" className="primary" disabled={busy !== null} onClick={() => void open()} data-testid="make-sheet-open">{busy ?? 'Make my sheet…'}</button>
            : <a href={`/packs/${kit?.path}-example.xlsx`} download>Download it</a>}
        </span>
      </div>
      {!canSaveFiles() && <p className="hint">Chrome and Edge on a computer connect it for you. Its first tab says how to connect it here.</p>}
      {book && plan && (
        <div role="group" aria-label="Make my sheet" data-testid="make-sheet-plan">
          <Changes plan={plan} />
          {!onAir && <p className="status-warn">What is on air is not known yet, so nothing can be connected.</p>}
          {airing.length > 0 && <p className="status-warn">On air now: {nameList(airing)}. Take {airing.length === 1 ? 'it' : 'them'} out first.</p>}
          {!book.handle && <p className="hint">Save it as a new file. Picking an old one empties it.</p>}
          <button type="button" className="primary" disabled={busy !== null || !onAir || airing.length > 0 || plan.fills.length === 0} onClick={() => void press()} data-testid="make-sheet-save">
            {busy ?? `${book.handle ? 'Connect the file you saved' : 'Save the file'}${changes > 0 ? ` and change ${count(changes, 'value')}` : '…'}`}
          </button>
          <button type="button" disabled={busy !== null} onClick={close} data-testid="make-sheet-cancel">Cancel</button>
        </div>
      )}
      {note && <p className={note.ok ? 'status-ok' : 'status-bad'} role="status" data-testid="make-sheet-note">{note.text}</p>}
    </section>
  );
}
