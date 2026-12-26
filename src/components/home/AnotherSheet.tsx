// "ANOTHER SHEET…" on a Google Sheet's card of the Data tab: next week's copy of a workbook takes the
// place of this one for every graphic that follows it, in one write (model/shows.ts `replaceShowSheet`).
// Only a tab that has every value they follow does, so no field is left with nothing to show. A list's
// rows have no names to go by, so its first ones are shown before the press that uses them.

import { useRef, useState } from 'react';
import { fieldDescriptors } from '../../control/controlModel';
import { fieldValue, missingFrom, parseSheetLink, readSheet, sheetContent, sourcePaths, SHEET_TIMEOUT_MS, type SheetLink, type SourceStatusStore } from '../../control/sheetSource';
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
  const [note, setNote] = useState<string | null>(null);
  /** A sheet that holds every value, waiting for one more press: a graphic is or may be on air, or it is a list. */
  const [checked, setChecked] = useState<{ link: SheetLink; rows: string[] } | null>(null);
  const readNo = useRef(0);
  /** What the page knows when the read is back, not when it was asked. */
  const now = useRef({ show, onAir });
  now.current = { show, onAir };
  const followedNow = () => sourcePaths(now.current.show.bindings, source.id).filter((p) => now.current.show.graphics.some((g) => g.name === p.graphic));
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
    setBusy(true);
    const result = keptWrite(() => replaceShowSheet(show.id, source.id, next));
    const failure = result.error ?? (await result.kept);
    setBusy(false);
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
    const fits = (graphic: string, fieldId: string, value: string) => {
      const field = fieldDescriptors(now.current.show.graphics.find((g) => g.name === graphic)?.template.fields ?? [], { includeHidden: true }).find((d) => d.key === fieldId);
      return !field || fieldValue(field, value) !== null;
    };
    const content = sheetContent(source.config.shape, tab.rows, tab.noValue, tab.blanks);
    const { missing, of } = missingFrom(content, source.id, followedNow(), fits);
    if (missing.length === of) return setNote('This tab has none of the values. In the Sheet, open the tab that has them and copy its address.');
    if (missing.length > 0) return setNote(`Not changed: it has no usable value for ${nameList(missing)}. Add ${missing.length === 1 ? 'it' : 'them'} in the Sheet, then try again.`);
    const list = source.config.shape === 'values' ? [] : content.preview;
    const wrong = list.find((r) => r.problem);
    if (wrong) setNote(`“${wrong.text}”: ${wrong.problem}.`);
    const rows = list.slice(0, 2).map((r) => r.text);
    if (airing()?.length === 0 && rows.length === 0) return follow(link);
    setChecked({ link, rows });
  };

  if (text === null) return <button type="button" onClick={() => reset('')} data-testid="data-another-sheet">Another sheet…</button>;
  const air = airing();
  return (
    <div className="pd-another-sheet" role="group" aria-label="Another sheet" data-testid="data-another">
      <input
        value={text}
        autoFocus
        placeholder="https://docs.google.com/spreadsheets/d/…"
        aria-label="Link to the other sheet"
        onChange={(e) => reset(e.target.value)}
        data-testid="data-another-link"
      />
      <button type="button" className="primary" disabled={busy || text.trim() === ''} onClick={() => void (checked ? follow(checked.link) : check())} data-testid="data-another-use">
        {busy ? 'Reading…' : checked ? 'Use it' : 'Use this sheet'}
      </button>
      <button type="button" onClick={() => reset(null)} data-testid="data-another-cancel">Cancel</button>
      {note && <p className="status-warn" role="status" data-testid="data-another-note">{note}</p>}
      {checked && (
        <p className="status-warn" role="status" data-testid="data-another-air">
          {checked.rows.length > 0 && `Its rows: ${checked.rows.join(' / ')}… `}
          {!air ? 'What is on air is not known yet. A graphic on air changes at once.' : air.length > 0 ? `On air and changes at once: ${nameList(air)}.` : 'Nothing it fills is on air now.'}
        </p>
      )}
    </div>
  );
}
