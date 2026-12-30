// "MAKE MY SHEET" on the Data tab: a production made from a kit gets the kit's own workbook, any other one a
// file made from its graphics (control/makeSheet.ts and liveBook.ts, docs/work-specs/type-on-graphic/spec.md).
// It is saved once and connected to every graphic it fills: as an Excel file, or as a Google Sheet in the
// person's own Drive (control/googleSheet.ts).

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { COMMAND } from '../../app/commandKey';
import { bookFed, loadBookHandle } from '../../control/cueBookMemory';
import { canSaveFiles, saveFileHandle, saveNewWorkbook, type LinkedFile } from '../../control/fileHandles';
import { fileChoice, fileRead, parseXlsx, type FileHandleLike } from '../../control/fileSource';
import { forGoogle } from '../../control/googleBook';
import { askGoogle, canMakeGoogleSheets, GOOGLE_CLIENT_ID, linkOf, loadGoogle, makeGoogleSheet, readWhenReady, sheetAddress, type GoogleOauth, type MadeSheet } from '../../control/googleSheet';
import { hasOwnWords, liveBook, liveFileFor, liveView, MAX_GRAPHICS, planLive, tooMuch, type LiveBook, type SheetKind } from '../../control/liveBook';
import { kitSheetFor, planSheet, samePlan, sheetView, type SheetPlan } from '../../control/makeSheet';
import { offeredValues, readSheet, sheetContent, SHEET_TIMEOUT_MS, type SheetRead, type SourceRead, type SourceStatusStore } from '../../control/sheetSource';
import { uuid } from '../../model/id';
import { keptWrite } from '../../model/keptWrite';
import { practised } from '../../model/practicePage';
import { connectNewSheet, loadShows, type FileShowSource, type SheetShowSource, type Show } from '../../model/shows';
import { nameList } from './CueRundown';

const TAB = 'NoaCG';
type Rows = SheetRead & { ok: true };

/** A read of the workbook as the values it offers a source. */
const offers = (read: Rows, id: string, kind: SheetKind) => offeredValues(id, 'values', sheetContent('values', read.rows, read.noValue, read.blanks), kind);
/** Whether two reads give the fields of a list the same values. */
const sameValues = (a: Rows, b: Rows, { id, kind }: Book, plan: SheetPlan) => {
  const [one, other] = [a, b].map((read) => new Map(offers(read, id, kind).map((o) => [o.path, o.sample])));
  return plan.entries.every(({ path }) => one.has(path!) && one.get(path!) === other.get(path!));
};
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
  kind: SheetKind;
  read: Rows;
  bytes: Uint8Array;
  /** The file it was saved as. */
  handle: FileHandleLike | null;
  /** The Sheet Google made of it. */
  sheet: MadeSheet | null;
  /** The file made from this production, or null for a kit's. */
  live: LiveBook | null;
  /** The graphics without a tick when it was made. */
  off: ReadonlySet<string>;
}
const NONE: ReadonlySet<string> = new Set();

/** What the workbook, as it was read, would do to a production. */
const planOf = (book: Book, show: Show): SheetPlan => (book.live ? planLive(liveView(show), book.read, book.id, book.live, book.kind) : planSheet(sheetView(show), offers(book.read, book.id, book.kind)));

interface Note {
  text: string;
  ok: boolean;
  sheet?: MadeSheet;
}
/** What was last said of each Sheet that is not connected, by production and Sheet: it stands until the page is
 *  loaded again, whatever is said or opened after it. */
const leftOver = new Map<string, Map<string, Note>>();
const leftOf = (show: string) => [...(leftOver.get(show)?.values() ?? [])];
const keepLeft = (show: string, sheet: MadeSheet, text: string) => leftOver.set(show, new Map(leftOver.get(show)).set(sheet.id, { text, ok: false, sheet }));

/** What a Sheet that is not connected leaves in the person's Drive. */
const leftInDrive = (name: string, { shared }: MadeSheet) =>
  `“${name}” is in your Google Drive, not connected. ${shared === true ? 'Anyone who has its link can read it.' : shared === 'unknown' ? 'It is not known whether anyone who has its link can read it.' : 'It is not shared.'}${shared === false ? '' : ' To stop that, press Share in it and set General access to Restricted.'}`;

/** What the file would change, in words. `picks`: the graphics to choose from. */
function Changes({ plan, kind, picks }: { plan: SheetPlan; kind: SheetKind; picks: ReactNode }) {
  const cues = [...new Set(plan.changes.map((c) => c.cue))];
  const empty = plan.changes.filter((c) => c.to.trim() === '').length;
  return (
    <>
      {picks ?? <p>Fills {count(plan.fills.length, 'graphic')}: {nameList(plan.fills)}.</p>}
      {plan.changes.length === 0 ? plan.fills.length > 0 && <p>They go on showing what they show now.</p> : (
        <p className="status-warn">
          {count(plan.changes.length, 'value')} would change to the {kind === 'file' ? 'file' : 'Sheet'}’s{empty > 0 ? `, ${empty} of them to nothing` : ''}, in {nameList(cues)}. What was typed there is no longer shown.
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
  const [note, setNote] = useState<Note | null>(() => leftOf(show.id).pop() ?? null);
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

  const google = canMakeGoogleSheets(location.origin) && practised === null;
  const [oauth, setOauth] = useState<GoogleOauth | null>(null);
  /** Google's key, for as long as the card is open. */
  const key = useRef<string | null>(null);
  /** Google may be making the Sheet, and has not said so yet. */
  const uploading = useRef(false);
  /** Google never said whether it made one, in this card. */
  const lost = useRef(false);

  const say = (text: string, ok = false, sheet?: MadeSheet) => {
    if (sheet && ok) leftOver.get(show.id)?.delete(sheet.id);
    else if (sheet) keepLeft(show.id, sheet, text);
    setNote({ text, ok, sheet });
  };
  const nameOf = (made: Book) => (made.live ? `${show.name} live` : show.name);
  // Until it is saved, a file of this production is made again when the production or a tick changes.
  const making = book?.live && !book.handle && !book.sheet && !(book.kind === 'sheet' && busy) ? book.id : null;
  const makingKind = book?.kind;
  useEffect(() => {
    if (!making) return;
    let old = false;
    void liveBook(liveView(show), show.name, (g) => !off.has(g), makingKind).then((live) => {
      if (!old) setBook((was) => (was?.id === making && !was.handle && !was.sheet ? { ...was, live, off, read: live.read, bytes: live.bytes } : was));
    }, () => undefined);
    return () => void (old = true);
  }, [making, makingKind, show, off]);

  const close = () => {
    openNo.current += 1;
    key.current = null;
    setBook(null);
    setBusy(null);
  };
  /** Leave without connecting, and say what stays in the person's Drive. */
  const cancel = () => {
    if (book?.sheet) say(leftInDrive(nameOf(book), book.sheet), false, book.sheet);
    else if (book && uploading.current) say(`Google may still make “${nameOf(book)}” in your Google Drive. It is not shared or connected.`);
    close();
  };
  const open = async (kind: SheetKind) => {
    const no = (openNo.current += 1);
    setNote(null);
    lost.current = false;
    const id = `s${uuid().replace(/-/g, '').slice(0, 10)}`;
    if (kind === 'sheet') loadGoogle().then(setOauth, () => no === openNo.current && say('Google’s sign-in could not be loaded. Check your connection, then close this and open it again.'));
    if (!kit) {
      setBusy('Making it…');
      const live = await liveBook(liveView(show), show.name, () => true, kind).catch(() => null);
      if (no !== openNo.current) return;
      setBusy(null);
      setOff(NONE);
      return live ? setBook({ id, kind, read: live.read, bytes: live.bytes, handle: null, sheet: null, live, off: NONE }) : say('The file could not be made. Try again.');
    }
    setBusy('Getting it…');
    const bytes = await fetch(`/packs/${kit.path}-example.xlsx`).then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : null)).catch(() => null);
    const read = bytes && (await parseXlsx(bytes, TAB).catch(() => null));
    const sent = kind === 'sheet' && read?.ok ? await forGoogle(bytes!).catch(() => null) : bytes;
    if (no !== openNo.current) return;
    setBusy(null);
    if (!read?.ok || !sent) return say('The workbook could not be downloaded. Check your connection and try again.');
    setBook({ id, kind, read, bytes: sent, handle: null, sheet: null, live: null, off: NONE });
  };

  /** Connect what was read, by the list on screen. */
  const connect = async (made: Book, source: FileShowSource | SheetShowSource, shown: SheetPlan, no: number, done: string) => {
    const refused = (why: string) => {
      setShows(loadShows());
      setBook(made);
      if (made.sheet) say(`Not connected: ${why} ${leftInDrive(source.label, made.sheet)}`, false, made.sheet);
      else say(`${source.label} is saved but not connected: ${why}`);
    };
    // Nothing waits between this look and the write. A page that was left no longer knows what is on air.
    if (no !== openNo.current) return;
    const live = airNow.current;
    if (!live) return refused('what is on air is not known.');
    if (shown.fills.some((g) => live.has(g))) return refused('a graphic it fills has gone on air.');
    const result = keptWrite(() => connectNewSheet(show.id, source, shown.entries, (stored) => samePlan(planOf(made, stored), shown)));
    const failure = result.error ?? (result.shows.some((s) => s.id === show.id) ? await result.kept : 'the production is gone.');
    if (failure) return refused(failure);
    setShows(loadShows());
    close();
    store.poke(source.id);
    say(`${source.label} now fills ${count(shown.fills.length, 'graphic')}. ${done}`, true, made.sheet ?? undefined);
  };
  /** The same press for a Google Sheet. Google is asked before anything is waited for, or browsers block its window. */
  const pressGoogle = async () => {
    if (!book || !plan || !oauth || busy || book.off !== off) return;
    const no = openNo.current;
    const going = () => no === openNo.current;
    const name = nameOf(book);
    const allowed = key.current ? { key: key.current } : askGoogle(oauth, GOOGLE_CLIENT_ID!);
    let { sheet } = book;
    const failed = (why: string, made?: 'unknown') => (sheet ? say(`${why} ${leftInDrive(name, sheet)}`, false, sheet) : say(made ? why : `${why} ${lost.current ? `Google may have made “${name}” before: look in your Google Drive.` : 'Nothing was made.'}`));
    setNote(null);
    setBusy('Waiting for Google…');
    try {
      const access = await allowed;
      if (!going()) return;
      if ('error' in access) return failed(access.error);
      key.current = access.key;
      setBusy('Making it…');
      uploading.current = !sheet;
      const made = await makeGoogleSheet((url, init) => fetch(url, init), access.key, name, TAB, book.bytes, sheet, (now) => {
        sheet = now;
        uploading.current = false;
        // The tab may be left before the end.
        keepLeft(show.id, now, leftInDrive(name, now));
        if (going()) setBook((was) => was && { ...was, sheet: now });
        else say(leftInDrive(name, now), false, now);
      }, going);
      uploading.current = false;
      if (!going()) return !sheet && made && 'error' in made ? say(made.error) : undefined;
      if (!made) return;
      if ('error' in made) {
        if (made.expired) key.current = null;
        if (made.made) lost.current = true;
        return failed(made.error, made.made);
      }
      setBusy('Reading it back…');
      const link = linkOf(made.sheet)!;
      const back = await readWhenReady(() => readSheet((url, init) => fetch(url, { ...init, credentials: 'omit', cache: 'no-store' }), link, AbortSignal.timeout(SHEET_TIMEOUT_MS)), (rows) => sameValues(rows, book.read, book, plan), going);
      if (!back) return;
      if (!back.ok) return failed(`The Sheet could not be read: ${back.error}.`);
      if (!('rows' in back)) return;
      const read = { ...book, sheet: made.sheet, read: back };
      if (!sameValues(back, book.read, book, plan) || !samePlan(planOf(read, show), plan)) {
        if (book.live && tooMuch(book.live, back, book.id, true)) return failed('The Sheet has too much in it to go on air at once. Take some of it out and press again.');
        setBook(read);
        return say(`The Sheet shows other values. Look at what it would do, then press again. ${leftInDrive(name, made.sheet)}`, false, made.sheet);
      }
      await connect(read, { id: book.id, kind: 'sheet', label: name, config: { ...link, shape: 'values' } }, plan, no, 'What you type in it goes on air at once.');
    } finally {
      if (going()) setBusy(null);
    }
  };
  const press = async () => {
    if (!book || !plan || busy || book.off !== off) return;
    const no = openNo.current;
    setNote(null);
    setBusy('Saving…');
    try {
      let { handle } = book;
      if (!handle) {
        const saved = await saveNewWorkbook(book.bytes, nameOf(book), await fedFiles());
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
      const config: FileShowSource['config'] = { ...fileChoice(handle.name, 'xlsx', TAB), shape: 'values' };
      const remembered = await saveFileHandle({ production: show.id, id: book.id, config }, handle);
      await connect({ ...book, read: back, handle }, { id: book.id, kind: 'file', label: handle.name, config }, plan, no, `Open it in Excel, press Enable Editing if it shows a yellow bar, turn AutoSave off, and press ${COMMAND}S after each change.${remembered ? '' : ' This browser could not remember the file, so choose it again after a reload.'}`);
    } finally {
      setBusy(null);
    }
  };

  const words = ({ text, sheet }: Note) => <>{text}{sheet && <> <a href={sheetAddress(sheet.id, null)} target="_blank" rel="noreferrer">Open the Sheet</a></>}</>;
  /** A Sheet connected since, by hand too, is not left over. */
  const isLeft = ({ sheet }: Note) => !show.sources?.some((s) => s.kind === 'sheet' && s.config.sheetId === sheet?.id);
  const said = (
    <>
      {note && (note.ok || book || isLeft(note)) && <p className={note.ok ? 'status-ok' : 'status-bad'} role="status" data-testid="make-sheet-note">{words(note)}</p>}
      {leftOf(show.id).filter(isLeft).filter(({ sheet }) => sheet!.id !== note?.sheet?.id && sheet!.id !== book?.sheet?.id).map((left) => (
        <p key={left.sheet!.id} className="status-warn" data-testid="make-sheet-left">{words(left)}</p>
      ))}
    </>
  );
  if (!book && (!offered || show.graphics.length === 0)) return said;
  const airing = plan && onAir ? plan.fills.filter((g) => onAir.has(g)) : [];
  const changes = plan?.changes.length ?? 0;
  const live = book?.live;
  const what = book?.kind === 'sheet' ? 'Google Sheet' : google && !book ? 'sheet' : 'Excel file';
  const saved = book !== null && (book.handle !== null || book.sheet !== null);
  const large = !!live && !saved && tooMuch(live, book.read, book.id, false);
  // A graphic that cannot go in has its reason below, not a tick.
  const ticks = live && show.graphics.map((g) => g.name).filter((name) => plan!.fills.includes(name) || (off.has(name) && !plan!.left.some((l) => l.graphic === name)));
  return (
    <section className="pd-source-card pd-make-sheet" data-testid="make-sheet">
      <div className="pd-source-head">
        <h3>{kit && !live ? `${what === 'Excel file' ? 'An' : 'A'} ${what} that looks like your graphics` : `One ${what} for your graphics`}</h3>
        <span className="pd-source-actions">
          {canSaveFiles()
            ? !book && <button type="button" className="primary" disabled={busy !== null} onClick={() => void open('file')} data-testid="make-sheet-open">{busy ?? (google ? 'Make my Excel file…' : 'Make my sheet…')}</button>
            : kit && <a href={`/packs/${kit.path}-example.xlsx`} download>Download it</a>}
          {google && !book && <button type="button" disabled={busy !== null} onClick={() => void open('sheet')} data-testid="make-google-open">Make my Google Sheet…</button>}
        </span>
      </div>
      {!canSaveFiles() && !google && <p className="hint">{kit ? 'Chrome and Edge on a computer connect it for you. Its first tab says how to connect it here.' : 'In Chrome or Edge on a computer.'}</p>}
      {book && plan && (
        <div role="group" aria-label="Make my sheet" data-testid="make-sheet-plan">
          <Changes
            plan={plan}
            kind={book.kind}
            picks={ticks && (
              <fieldset className="pd-make-sheet-picks" disabled={busy !== null || saved} data-testid="make-sheet-picks">
                <legend>Typed in the {book.kind === 'file' ? 'file' : 'Sheet'} from now on, not here:</legend>
                {ticks.map((name) => (
                  <label key={name}>
                    <input type="checkbox" checked={!off.has(name)} onChange={(e) => setOff((was) => new Set(e.target.checked ? [...was].filter((n) => n !== name) : [...was, name]))} /> {name}
                  </label>
                ))}
              </fieldset>
            )}
          />
          {book.kind === 'sheet' ? (
            <>
              <p className="status-warn">Anyone who has its link can read all of it, hidden tabs and names not shown yet too. Leave out names that must stay private.</p>
              <p className="hint">What is typed in it goes on air at once, cell by cell.</p>
            </>
          ) : live && <p className="hint">What is saved in the file goes on air at once.</p>}
          {large && <p className="status-warn">That is too much for one {book.kind === 'file' ? 'file' : 'Sheet'}. Take ticks away: at most {MAX_GRAPHICS} graphics, and no very long lists.</p>}
          {!onAir && <p className="status-warn">What is on air is not known yet, so nothing can be connected.</p>}
          {airing.length > 0 && <p className="status-warn">On air now: {nameList(airing)}. Take {airing.length === 1 ? 'it' : 'them'} out first.</p>}
          {book.kind === 'file' && !book.handle && <p className="hint">Save it as a new file. Picking an old one empties it.</p>}
          <button type="button" className="primary" disabled={busy !== null || !onAir || airing.length > 0 || plan.fills.length === 0 || large || book.off !== off || (book.kind === 'sheet' && !oauth)} onClick={() => void (book.kind === 'sheet' ? pressGoogle() : press())} data-testid="make-sheet-save">
            {busy ?? `${book.kind === 'sheet' ? (book.sheet ? 'Try again' : 'Make the Google Sheet') : book.handle ? 'Connect the file you saved' : 'Save the file'}${changes > 0 ? ` and change ${count(changes, 'value')}` : '…'}`}
          </button>
          <button type="button" disabled={busy !== null && book.kind === 'file'} onClick={cancel} data-testid="make-sheet-cancel">Cancel</button>
        </div>
      )}
      {said}
    </section>
  );
}
