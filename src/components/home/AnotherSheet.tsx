// "ANOTHER SHEET…" on a Google Sheet's card of the Data tab: next week's copy of a workbook takes the
// place of this one for every graphic that follows it, in one write (model/shows.ts `replaceShowSheet`).
// Only a tab that has every value they follow does, so no field is left with nothing to show. A list's
// rows have no names to go by, so its first ones are shown before the press that uses them.

import { useEffect, useRef, useState } from 'react';
import { fieldDescriptors } from '../../control/controlModel';
import { connectedFields, missingFrom, parseSheetLink, pathValue, readSheet, sheetContent, sourcePaths, SHEET_TIMEOUT_MS, type SheetLink, type SourceStatusStore } from '../../control/sheetSource';
import { keptWrite } from '../../model/keptWrite';
import { uuid } from '../../model/id';
import { loadShows, replaceShowSheet, type SheetShowSource, type Show } from '../../model/shows';
import { nameList } from './CueRundown';

export function AnotherSheet({ show, setShows, source, store, onAir }: {
  show: Show;
  setShows: (shows: Show[]) => void;
  source: SheetShowSource;
  store: SourceStatusStore;
  /** The graphics on air now, null while this page does not know. */
  onAir: ReadonlySet<string> | null;
}) {
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  /** A sheet that has every value, waiting for one more press, and what to look at before it. */
  const [checked, setChecked] = useState<{ link: SheetLink; look: string[] } | null>(null);
  const readNo = useRef(0);
  // Left while a read is on its way: its answer changes nothing.
  useEffect(() => () => void (readNo.current += 1), []);
  /** What the page knows when the read is back, not when it was asked. */
  const now = useRef({ show, onAir });
  now.current = { show, onAir };
  const followedNow = () => sourcePaths(now.current.show.bindings, source.id).filter((p) => now.current.show.graphics.some((g) => g.name === p.graphic));
  // A graphic connected or disconnected since, as by Fill more beside this, was not part of the check.
  const followed = JSON.stringify(sourcePaths(show.bindings, source.id));
  useEffect(() => setChecked(null), [followed]);
  const airing = () => (now.current.onAir ? [...new Set(followedNow().map((p) => p.graphic))].filter((g) => now.current.onAir!.has(g)) : null);

  const reset = (next: string | null) => {
    readNo.current += 1;
    setText(next);
    setBusy(false);
    setNote(null);
    setChecked(null);
  };
  const follow = async (link: SheetLink) => {
    const next: SheetShowSource = { id: `s${uuid().replace(/-/g, '').slice(0, 10)}`, kind: 'sheet', label: source.label, config: { ...link, shape: source.config.shape } };
    setSaving(true);
    const result = keptWrite(() => replaceShowSheet(show.id, source.id, next));
    const failure = result.error ?? (await result.kept);
    setSaving(false);
    if (failure) return setNote(`Not changed: ${failure}`);
    setShows(loadShows());
    store.poke(next.id);
  };
  const check = async () => {
    const read = parseSheetLink(text ?? '');
    if ('error' in read) return setNote(read.error);
    const { link } = read;
    if (link.sheetId === source.config.sheetId && link.gid === source.config.gid) return setNote('These graphics follow that sheet now.');
    reset(text);
    setBusy(true);
    const no = readNo.current;
    const tab = await readSheet((url, init) => fetch(url, init), link, AbortSignal.timeout(SHEET_TIMEOUT_MS));
    if (no !== readNo.current) return;
    setBusy(false);
    if (!tab.ok) return setNote(`Not read: ${tab.error}. ${tab.fix}`);
    const { bindings, graphics } = now.current.show;
    const fieldsOf = (graphic: string) => fieldDescriptors(graphics.find((g) => g.name === graphic)?.template.fields ?? [], { includeHidden: true });
    const content = sheetContent(source.config.shape, tab.rows, tab.noValue, tab.blanks);
    const { missing, blank, of } = missingFrom(content, source.id, followedNow().map((p) => p.path), (path, value) => pathValue(connectedFields(bindings, path, fieldsOf), value));
    if (content.empty || missing.length === of) return setNote('This tab has none of the values. In the Sheet, open the tab that has them and copy its address.');
    if (missing.length > 0) return setNote(`Not changed: it has no usable value for ${nameList(missing)}. Add ${missing.length === 1 ? 'it' : 'them'} in the Sheet, then try again.`);
    const rows = source.config.shape === 'values' ? [] : content.preview;
    const wrong = rows.find((r) => r.problem);
    const look = [
      link.gid === null && 'The link names no tab, so this is the Sheet’s first one.',
      blank === of && 'Every value in it is empty.',
      rows.length > 0 && `Its rows: ${rows.slice(0, 2).map((r) => r.text).join(' / ')}…`,
      wrong && `“${wrong.text}”: ${wrong.problem}.`,
    ].filter((line): line is string => Boolean(line));
    if (airing()?.length === 0 && look.length === 0) return follow(link);
    setChecked({ link, look });
  };

  if (text === null) return <button type="button" onClick={() => reset('')} data-testid="data-another-sheet">Another sheet…</button>;
  const air = airing();
  return (
    <div className="pd-another-sheet" role="group" aria-label="Another sheet" data-testid="data-another">
      <input
        value={text}
        autoFocus
        disabled={saving}
        placeholder="https://docs.google.com/spreadsheets/d/…"
        aria-label="Link to the other sheet"
        onChange={(e) => reset(e.target.value)}
        data-testid="data-another-link"
      />
      <button type="button" className="primary" disabled={busy || saving || text.trim() === ''} onClick={() => void (checked ? follow(checked.link) : check())} data-testid="data-another-use">
        {busy ? 'Reading…' : checked ? 'Use it' : 'Use this sheet'}
      </button>
      <button type="button" disabled={saving} onClick={() => reset(null)} data-testid="data-another-cancel">Cancel</button>
      {note && <p className="status-warn" role="status" data-testid="data-another-note">{note}</p>}
      {checked && (
        <p className="status-warn" role="status" data-testid="data-another-air">
          {checked.look.map((line) => `${line} `)}
          {!air ? 'What is on air is not known yet. A graphic on air changes at once.' : air.length > 0 ? `On air and changes at once: ${nameList(air)}.` : 'Nothing it fills is on air now.'}
        </p>
      )}
    </div>
  );
}
