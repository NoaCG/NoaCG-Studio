// "CUES IN A SPREADSHEET" in the rundown's + Add menu (issue #4636; docs/work-specs/type-on-graphic/spec.md):
// saves the words of every cue as one Excel file, and lists what a read of it would change. Reading changes
// nothing; the press on the list does, in one write. control/cueBook.ts decides what is listed and ticked.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bookFile } from '../../control/bookFile';
import { agreedEdit, bookOf, bookView, declinedOf, keptTicks, lineLanded, listChanges, LOOK_AGAIN, makeBook, newMemory, readBook, remember, type BookAir, type BookMemory, type CueLine, type CueList, type FieldChange, type ReadBook, type ReadHow } from '../../control/cueBook';
import { loadBookHandle, loadBookMemory, loadBookNames, saveBookHandle, saveBookMemory, saveBookName } from '../../control/cueBookMemory';
import { canPickFiles, canSaveFiles, pickFile, saveNewWorkbook } from '../../control/fileHandles';
import { FILE_MAX_BYTES, parseWorkbook, type FileHandleLike, type FileLike } from '../../control/fileSource';
import { uuid } from '../../model/id';
import { loadShows, writeCueBook, type CueBookEdit, type Show } from '../../model/shows';
import { useModalGate } from '../spaceKey';
import { fedFiles } from './MakeSheet';

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** Excel opens a file that a browser saved for reading only. */
const ENABLE = 'If Excel shows a yellow bar, press Enable Editing.';
/** What a new file is called after: not the production alone, as a kit's live file is. */
const cuesName = (production: string) => `${production.trim().slice(0, 70)} cues`.trim();
const shown = (word: string) => (word === '' ? '(empty)' : word.replace(/\n/g, ' / '));
const quoted = (word: string) => (word === '' ? 'nothing' : `“${shown(word)}”`);

/** When the file was last saved: "today 19:42". */
function savedAt(at: number): string {
  const then = new Date(at);
  const time = then.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${then.toDateString() === new Date().toDateString() ? 'today' : then.toLocaleDateString()} ${time}`;
}

interface Opened {
  book: ReadBook;
  /** With the memory its list was made with, which the write makes the list again with. */
  how: ReadHow;
  /** That memory with what this list says both sides have. */
  kept: BookMemory | null;
  file: { name: string; saved: number };
  /** The remembered file, or one to remember once it is read. */
  handle: FileHandleLike | null;
}

/** What a file says, or why it is not read. */
async function openBook(file: FileLike): Promise<{ book: ReadBook } | { error: string }> {
  if (!/\.xlsx$/i.test(file.name)) return { error: `${file.name} is not an Excel workbook (.xlsx).` };
  if (file.size > FILE_MAX_BYTES) return { error: `${file.name} is larger than ${FILE_MAX_BYTES / 1_000_000} MB.` };
  const bytes = await file.arrayBuffer().catch(() => null);
  if (!bytes) return { error: `${file.name} could not be read. Try again.` };
  const parsed = await parseWorkbook(bytes);
  if (!parsed.ok) return { error: `${file.name} could not be read: ${parsed.error}` };
  const read = readBook(parsed.sheets);
  return read.ok ? { book: read.book } : { error: read.error };
}

/** The browser's yes to read a remembered file again. */
async function allowed(handle: FileHandleLike): Promise<boolean> {
  if ((await handle.queryPermission?.({ mode: 'read' }).catch(() => 'prompt')) !== 'prompt') return true;
  return (await handle.requestPermission?.({ mode: 'read' }).catch(() => 'denied')) !== 'denied';
}

function Field({ field, kind }: { field: FieldChange; kind: CueLine['kind'] }) {
  if (kind === 'differs' || field.by === 'both') return <p>{field.label}: NoaCG has {quoted(field.from)}, the file {quoted(field.to)}</p>;
  if (field.by === 'here') return <p>{field.label}: {quoted(field.from)} in NoaCG stays</p>;
  return <p>{field.label}: <s>{shown(field.from)}</s> {shown(field.to)}</p>;
}

function Line({ line, ticked, onTick }: { line: CueLine; ticked: boolean; onTick: (on: boolean) => void }) {
  const both = line.kind === 'change' && line.fields.some((f) => f.by === 'both');
  return (
    <li>
      <label className="cue-book-line" data-testid="cue-book-line">
        <input type="checkbox" checked={ticked} onChange={(e) => onTick(e.target.checked)} />
        <span className="cue-book-name"><strong>{line.name}</strong><small>{line.graphic}</small></span>
        <span className="cue-book-words">
          {line.kind === 'new'
            ? <p>{line.fields.filter((f) => f.to !== line.name).map((f) => shown(f.to)).join(', ')}</p>
            : line.fields.map((f) => <Field key={f.key} field={f} kind={line.kind} />)}
          {line.pictureOf && <p className="status-warn">Takes the picture of {line.pictureOf}</p>}
          {line.why && <p className="status-warn">{line.why}</p>}
        </span>
        <span className="cue-book-marks">
          {line.onAir && <span className="cue-book-mark air">On air now</span>}
          {line.kind === 'new' && <span className="cue-book-mark new">New cue</span>}
          {both && <span className="cue-book-mark both">Changed in both</span>}
        </span>
      </label>
    </li>
  );
}

export default function CueBookDialog({ show, air, fresh, write, wrote, note, hosted, onClose }: {
  show: Show;
  /** What is on air at this moment, read again right before the write. */
  air: () => BookAir;
  /** The production as saved, once what is being typed has landed; null when that did not. */
  fresh: () => Promise<Show | null>;
  /** One authoring write of the rundown, an Undo step. */
  write: (mutation: () => { shows: Show[]; error: string | null }) => Promise<boolean>;
  /** What that write put into each cue that was there before. */
  wrote: (changes: CueBookEdit['changes']) => void;
  note: (text: string) => void;
  /** Published, and sent by Publish changes. */
  hosted: boolean;
  onClose: () => void;
}) {
  useModalGate();
  const pressedOnBackdrop = useRef(false);
  const sheet = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [handle, setHandle] = useState<FileHandleLike | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; ok?: boolean } | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [list, setList] = useState<CueList | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [differsOpen, setDiffersOpen] = useState(false);
  /** A file from before this production had its id: read only when asked. */
  const [elsewhere, setElsewhere] = useState<{ made: string; read: (() => void) | null } | null>(null);
  /** Changes in the remembered file that a new one would leave behind, or that it could not be looked at. */
  const [unread, setUnread] = useState<number | 'unknown'>(0);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    sheet.current?.focus();
    void loadBookHandle(show.id).then((h) => !gone.current && setHandle(h));
    return () => void (gone.current = true);
  }, [show.id]);
  const view = useMemo(() => bookView(show, true), [show]);

  const close = () => { if (busy !== 'Changing…') onClose(); };
  const run = async (what: string, job: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    setSaid(null);
    setElsewhere(null);
    try {
      await job();
    } catch {
      setSaid({ text: 'That did not work. Try again.' });
    } finally {
      setBusy(null);
    }
  };
  const saved = async (): Promise<Show | null> => {
    const now = await fresh();
    if (!now) setSaid({ text: 'What is being typed in the cue editor could not be saved, so nothing was done.' });
    return now;
  };

  /** Show what a file would change, as things stand now, and keep what both sides have already. */
  const showList = useCallback(async (of: Opened, now: Show, was?: { list: CueList; ticked: ReadonlySet<string> }) => {
    const view = bookView(now);
    const how = { ...of.how, memory: of.kept };
    const next = listChanges(view, of.book, how, air());
    // A list made again ticks nothing new.
    const before = new Map([...(was?.list.lines ?? []), ...(was?.list.differs ?? [])].map((l) => [l.id, l]));
    if (was) for (const l of next.lines) l.tick &&= !!before.get(l.id)?.tick;
    const kept = remember(of.kept, of.book, view, how.chosen, next.agreed);
    setOpened({ ...of, how, kept });
    setList(next);
    setTicked(was ? keptTicks(was, next) : new Set(next.lines.filter((l) => l.tick).map((l) => l.id)));
    await saveBookMemory(now.id, of.book.file, kept);
  }, [air]);

  const read = async (file: FileLike, from: FileHandleLike | null, chosen: boolean, anyway = false): Promise<void> => {
    const got = await openBook(file);
    if ('error' in got) return setSaid({ text: got.error });
    const now = await saved();
    if (!now) return;
    const { book } = got;
    const whose = bookOf(book, bookView(now), new Set(loadShows().map((s) => s.id)));
    if (whose === 'other' || (whose === 'maybe' && !anyway)) {
      setOpened(null);
      setList(null);
      return setElsewhere({ made: book.production.name || 'another production', read: whose === 'maybe' ? () => void run('Reading…', () => read(file, from, chosen, true)) : null });
    }
    const memory = await loadBookMemory(now.id, book.file);
    const of: Opened = { book, how: { chosen, memory }, kept: memory, file: { name: file.name, saved: file.lastModified }, handle: from };
    setDiffersOpen(false);
    await showList(of, now);
    if (!chosen && from && from !== handle && (await saveBookHandle(now.id, from))) setHandle(from);
  };

  const readAgain = () => run('Reading…', async () => {
    if (!handle) return;
    if (!(await allowed(handle))) return setSaid({ text: `The browser may not read ${handle.name}. Press Read again and choose Allow.` });
    const file = await handle.getFile().catch(() => null);
    if (!file) return setSaid({ text: `${handle.name} is not where it was. Choose it again, or make a new file.` });
    await read(file, handle, false);
  });

  const choose = () => {
    if (!canPickFiles()) { picker.current?.click(); return; }
    void run('Choosing…', async () => {
      const picked = await pickFile();
      if (!picked) return;
      if ('error' in picked) return setSaid({ text: `${picked.error}.` });
      const same = handle && (await (picked.handle as FileHandleLike & { isSameEntry?: (other: unknown) => Promise<boolean> }).isSameEntry?.(handle).catch(() => false));
      const file = await picked.handle.getFile().catch(() => null);
      if (!file) return setSaid({ text: `${picked.handle.name} could not be read. Try again.` });
      await read(file, picked.handle, !!handle && !same);
    });
  };

  const make = (anyway = false) => run('Making the file…', async () => {
    const now = await saved();
    if (!now) return;
    if (handle && !anyway) {
      const old = (await allowed(handle)) ? await handle.getFile().then(openBook).catch(() => null) : null;
      if (!old || 'error' in old) return setUnread('unknown');
      if (old.book.production.id === now.id) {
        const waiting = listChanges(bookView(now), old.book, { chosen: false, memory: await loadBookMemory(now.id, old.book.file) }, air()).lines.length;
        if (waiting) return setUnread(waiting);
      }
    }
    setUnread(0);
    const made = makeBook(bookView(now, true), uuid);
    const bytes = await bookFile(made.sheets);
    if (bytes.byteLength > FILE_MAX_BYTES) return setSaid({ text: `The words of this production are more than ${FILE_MAX_BYTES / 1_000_000} MB, too much for one file.` });
    if (canSaveFiles()) {
      const kept = await saveNewWorkbook(bytes, cuesName(now.name), await fedFiles(), await loadBookNames(now.id));
      if ('error' in kept) return setSaid({ text: kept.error });
      await saveBookName(now.id, kept.handle.name);
      const remembered = await saveBookHandle(now.id, kept.handle);
      setHandle(kept.handle);
      setSaid({ text: `${kept.handle.name} is saved. Type in it, save it, then press Read again. ${ENABLE}${remembered ? '' : ' This browser could not remember the file, so choose it again after a reload.'}`, ok: true });
    } else {
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: `${cuesName(now.name).replace(/[\\/:*?"<>|]+/g, ' ').trim()}.xlsx` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setSaid({ text: `${link.download} is in your downloads. Type in it, save it, then choose it here. ${ENABLE}`, ok: true });
    }
    await saveBookMemory(now.id, made.file, newMemory(made));
  });

  const declined = list ? declinedOf(list, ticked).length : 0;
  const change = () => run('Changing…', async () => {
    if (!opened || !list || (!ticked.size && !declined)) return;
    const { book, how, kept: memory } = opened;
    // A press on its way hides what is on air for a moment: the list and its ticks stay as they are.
    const hidden = () => !list.airUnknown && air().cues === null;
    const wait = () => setSaid({ text: 'What is on air is not known right now. Press again, or read the file again.' });
    if (hidden()) return wait();
    if (!ticked.size) {
      // Every change was turned down: no cue is written, and the next read does not tick them again.
      const now = await saved();
      if (!now) return;
      if (agreedEdit(now, book, how, list, ticked, air()) === LOOK_AGAIN) {
        await showList(opened, now, { list, ticked });
        return setSaid({ text: LOOK_AGAIN });
      }
      await saveBookMemory(show.id, book.file, remember(memory, book, bookView(now), how.chosen, list.agreed, [], declinedOf(list, ticked)));
      return onClose();
    }
    let refused: string | null = null;
    const kept = await write(() => {
      let edit: CueBookEdit | string = '';
      const result = writeCueBook(show.id, (stored) => (edit = agreedEdit(stored, book, how, list, ticked, air())));
      refused = result.error;
      if (!refused && typeof edit !== 'string') wrote((edit as CueBookEdit).changes);
      return result;
    });
    const now = loadShows().find((s) => s.id === show.id);
    if (!now) return setSaid({ text: 'The production is gone.' });
    if (refused === LOOK_AGAIN) {
      if (hidden()) return wait();
      await showList(opened, now, { list, ticked });
      return setSaid({ text: LOOK_AGAIN });
    }
    // A teammate's change that came during the save stands, and a refused save leaves every cue as it was.
    const after = bookView(now);
    const wanted = [...list.lines, ...list.differs].filter((l) => ticked.has(l.id));
    const landed = wanted.filter((l) => lineLanded(after, l));
    if (!landed.length) return setSaid({ text: `No cue was changed${refused ? `: ${refused}` : '. The save did not go through. Try again.'}` });
    await saveBookMemory(show.id, book.file, remember(memory, book, after, how.chosen, list.agreed, landed.map((l) => l.id), declinedOf(list, ticked)));
    const added = landed.filter((l) => l.kind === 'new').length;
    const lost = wanted.filter((l) => !landed.includes(l));
    // A save that is not confirmed yet has its own words in the rundown, which stay.
    if (kept || lost.length) note([
      `✓ ${[landed.length > added ? `${count(landed.length - added, 'cue')} changed` : '', added ? `${count(added, 'cue')} added` : ''].filter(Boolean).join(', ')} from ${opened.file.name}.`,
      lost.length ? `Changed by somebody else at the same time, so left as they are: ${lost.map((l) => l.name).join(', ')}.` : '',
      hosted ? 'Publish changes brings them to the hosted control page.' : '',
    ].filter(Boolean).join(' '));
    onClose();
  });

  const tick = (id: string, on: boolean) => setTicked((was) => {
    const next = new Set(was);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const chosen = [...(list?.lines ?? []), ...(list?.differs ?? [])].filter((l) => ticked.has(l.id));
  const adds = chosen.filter((l) => l.kind === 'new').length;
  const changes = chosen.length - adds;
  const press = changes ? `Change ${count(changes, 'cue')}${adds ? `, add ${adds}` : ''}` : adds ? `Add ${count(adds, 'cue')}` : declined ? `Leave ${count(declined, 'cue')} as ${declined === 1 ? 'it is' : 'they are'}` : 'Change cues';
  const news = list?.lines.filter((l) => l.kind === 'new').length ?? 0;
  const olds = (list?.lines.length ?? 0) - news;
  const title = !list ? 'Cues in a spreadsheet'
    : [olds ? `${count(olds, 'cue')} to change` : '', news ? (olds ? `${news} new` : `${count(news, 'new cue')}`) : ''].filter(Boolean).join(', ') || 'Nothing to change';
  const windows = /Windows/.test(navigator.userAgent);
  const off = busy !== null;

  return <div className="gallery-backdrop"
    onMouseDown={(event) => { pressedOnBackdrop.current = event.target === event.currentTarget; }}
    onClick={(event) => {
      if (event.target === event.currentTarget && pressedOnBackdrop.current) close();
      pressedOnBackdrop.current = false;
    }}>
    <div ref={sheet} tabIndex={-1} className="wz-modal settings-modal playout-settings-modal cue-book" role="dialog" aria-modal="true" aria-label="Cues in a spreadsheet" data-testid="cue-book"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
      <div className="wz-header">
        <div>
          <h2 data-testid="cue-book-title">{title}</h2>
          {list && opened && <p className="dlg-hint" data-testid="cue-book-file">{opened.file.name}, saved {savedAt(opened.file.saved)}</p>}
        </div>
        <button className="gallery-close" onClick={close} title="Close" data-testid="cue-book-close">✕</button>
      </div>
      <div className="settings-content">
        {said && <p className={said.ok ? 'status-ok' : 'status-bad'} role="status" data-testid="cue-book-said">{said.text}</p>}
        {elsewhere && (
          <p className="status-bad" role="status" data-testid="cue-book-other">
            This file was made for {elsewhere.made}. Make one for this production.
            {elsewhere.read && <> <button type="button" disabled={off} onClick={elsewhere.read}>Read it anyway</button></>}
          </p>
        )}
        {unread !== 0 && !list && (
          <p className="status-warn" role="status" data-testid="cue-book-unread">
            {unread === 'unknown' ? `NoaCG could not look in ${handle?.name}. What was typed there and not read stays in that file only.` : `${handle?.name} has ${count(unread, 'change')} that NoaCG has not taken.`} <button type="button" disabled={off} onClick={() => void make(true)}>Make a new file anyway</button>
          </p>
        )}
        {!list && (
          <>
            <p className="hint">One Excel file with a tab for each graphic and a row for each cue. Reading it changes nothing until you say so.</p>
            {view.left.length > 0 && <p className="dlg-hint" data-testid="cue-book-left">Not in the file: {view.left.map((l) => `${l.name} (${l.why})`).join('; ')}.</p>}
          </>
        )}
        {list && (
          <>
            {list.airUnknown && <p className="status-warn">What is on air is not known now, so nothing is ticked.</p>}
            {list.moved && <p className="status-warn" data-testid="cue-book-moved">Words have moved between cues. Were the rows sorted without their numbers?</p>}
            {list.first && (
              <p className="cue-book-first" data-testid="cue-book-first">
                First time here. Look at each change. <button type="button" onClick={() => setTicked(new Set([...ticked, ...list.lines.filter((l) => !l.held).map((l) => l.id)]))}>Tick all</button>
              </p>
            )}
            {list.lines.length > 0 && <ul className="cue-book-lines">{list.lines.map((l) => <Line key={l.id} line={l} ticked={ticked.has(l.id)} onTick={(on) => tick(l.id, on)} />)}</ul>}
            {list.differs.length > 0 && (
              <>
                <button type="button" className="cue-book-more" aria-expanded={differsOpen} onClick={() => setDiffersOpen((o) => !o)} data-testid="cue-book-differs">
                  {differsOpen ? '▾' : '▸'} {count(list.differs.length, 'cue')} differ{list.differs.length === 1 ? 's' : ''} from the file
                </button>
                {differsOpen && <ul className="cue-book-lines">{list.differs.map((l) => <Line key={l.id} line={l} ticked={ticked.has(l.id)} onTick={(on) => tick(l.id, on)} />)}</ul>}
              </>
            )}
            {list.problems.length > 0 && <ul className="cue-book-problems" data-testid="cue-book-problems">{list.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>}
            {list.missing > 0 && <p className="dlg-hint">{count(list.missing, 'cue')} {list.missing === 1 ? 'is' : 'are'} not in the file.</p>}
          </>
        )}
        <input ref={picker} type="file" accept=".xlsx" hidden onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void run('Reading…', () => read(file, null, true));
        }} />
      </div>
      <div className="wz-footer">
        {list && list.lines.length + list.differs.length > 0 ? (
          <>
            <button type="button" className="primary" disabled={off || (!ticked.size && !declined)} onClick={() => void change()} data-testid="cue-book-change">{busy ?? press}</button>
            <button type="button" disabled={off} onClick={close}>Cancel</button>
            {list.lines.some((l) => l.onAir) && <span className="dlg-hint">A cue that is on air is never ticked for you.</span>}
          </>
        ) : (
          <>
            {handle && <button type="button" className="primary" disabled={off} onClick={() => void readAgain()} data-testid="cue-book-read">{busy ?? 'Read again'}</button>}
            {!handle && <button type="button" className="primary" disabled={off || handle === undefined || !view.graphics.length} onClick={() => void make()} data-testid="cue-book-make">{busy ?? (canSaveFiles() ? 'Save the file…' : 'Download the file')}</button>}
            <button type="button" disabled={off || handle === undefined} onClick={choose} data-testid="cue-book-choose">Choose a file…</button>
            {handle && <button type="button" disabled={off || !view.graphics.length} onClick={() => void make()} data-testid="cue-book-new">Make a new file…</button>}
            <span className="dlg-hint">{handle ? handle.name : windows ? 'Before you choose a file, close it in Excel.' : ''}</span>
          </>
        )}
      </div>
    </div>
  </div>;
}
