// "FILL MORE GRAPHICS…" on a source's card of the Data tab: the sheet is read once more, the graphics
// whose fields it names are listed (control/fillMore.ts), and one press connects the ticked ones.

import { useRef, useState } from 'react';
import { fieldDescriptors } from '../../control/controlModel';
import { loadFileHandle } from '../../control/fileHandles';
import { fileRead } from '../../control/fileSource';
import { fillMatches } from '../../control/fillMore';
import { fieldValue, offeredValues, readSheet, sheetContent, SHEET_TIMEOUT_MS, type SheetLink, type SourceRead, type SourceStatusStore } from '../../control/sheetSource';
import { keptWrite } from '../../model/keptWrite';
import { loadGraphics } from '../../model/library';
import { collectionFields, type OfferedValue } from '../../model/productionData';
import { connectMoreGraphics, loadShows, ownSheetGraphics, preparedMessageField, type FieldShowSource, type Show } from '../../model/shows';
import { nameList } from './CueRundown';

/** A source whose rows are names and values, so they can fill any graphic: a sheet or a file. */
export const fillsByName = (source: FieldShowSource): boolean =>
  (source.kind === 'sheet' || (source.kind === 'file' && source.config.format !== 'json')) && source.config.shape === 'values';

/** The graphics that follow nothing yet, and can. */
function openGraphics(show: Show) {
  const own = ownSheetGraphics(show, loadGraphics());
  return show.graphics
    .filter((g) => Object.keys(show.bindings?.[g.name] ?? {}).length === 0 && !own.has(g.name))
    .map((g) => ({ name: g.name, fields: fieldDescriptors(g.template.fields ?? []), cues: (show.cues ?? []).filter((c) => c.sourceId === g.id).map((c) => c.values ?? {}) }));
}

/** The source as it stands now, read once as its reader reads it. */
function readNow(show: Show, source: FieldShowSource): Promise<SourceRead> {
  const signal = AbortSignal.timeout(SHEET_TIMEOUT_MS);
  if (source.kind !== 'file') return readSheet((url, init) => fetch(url, init), source.config as SheetLink, signal);
  const { format, sheet, name } = source.config;
  return fileRead({ handle: () => loadFileHandle({ production: show.id, id: source.id, config: source.config }), format, sheet, name, shape: 'values', once: true }).read(signal);
}

export function FillMore({ show, setShows, source, store, onAir }: {
  show: Show;
  setShows: (shows: Show[]) => void;
  source: FieldShowSource;
  store: SourceStatusStore;
  /** The graphics on air now, null while this page does not know: connecting one changes it there. */
  onAir: ReadonlySet<string> | null;
}) {
  const [offered, setOffered] = useState<OfferedValue[] | null>(null);
  const [reading, setReading] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  /** What the operator ticked or unticked, while the graphic was on air or off: it does not hold once that
   *  changes. The rest is as proposed. */
  const [ticks, setTicks] = useState<Record<string, { on: boolean; air: boolean | undefined }>>({});
  const readNo = useRef(0);
  const close = () => {
    readNo.current += 1;
    setOffered(null);
    setReading(false);
    setTicks({});
  };
  const open = async () => {
    close();
    setNote(null);
    setReading(true);
    const no = readNo.current;
    const read = await readNow(show, source);
    if (no !== readNo.current) return;
    setReading(false);
    if (!read.ok) return setNote(`Not read: ${read.error}. ${read.fix}`);
    if (!('rows' in read)) return;
    const kind = source.kind === 'file' ? 'file' : 'sheet';
    setOffered(offeredValues(source.id, 'values', sheetContent('values', read.rows, read.noValue, read.blanks), kind));
  };
  const matches = offered && fillMatches(openGraphics(show), offered, show.bindings, (graphic, field) => preparedMessageField(show, graphic, field) || collectionFields(show.collections, graphic).has(field), (field, text) => fieldValue(field, text) !== null);
  // One on air, or that may be, is never ticked for the operator: connecting it changes it there at once.
  const ticked = (matches ?? []).filter((m) => {
    const air = onAir?.has(m.graphic);
    const tick = ticks[m.graphic];
    return tick && tick.air === air ? tick.on : m.clear && air === false;
  });
  const fill = async () => {
    const names = ticked.map((m) => m.graphic);
    const result = keptWrite(() => connectMoreGraphics(show.id, source.id, ticked.flatMap((m) => m.entries)));
    if (result.error) return setNote(`Not connected: ${result.error}`);
    setShows(result.shows);
    const failure = await result.kept;
    close();
    if (failure) return setNote(`Not saved: ${failure}`);
    store.poke(source.id);
    // As stored: another tab may have connected one of them first.
    const bindings = loadShows().find((s) => s.id === show.id)?.bindings;
    const left = new Set(ticked.flatMap((m) => m.entries).filter((e) => bindings?.[e.graphic]?.[e.fieldId] !== e.path).map((e) => e.graphic));
    const filled = names.filter((name) => !left.has(name));
    setNote([filled.length > 0 && `Now fills ${nameList(filled)} too.`, left.size > 0 && `Some fields of ${nameList([...left])} were not connected.`].filter(Boolean).join(' '));
  };
  const offers = !source.paused && openGraphics(show).length > 0;
  if (!offers && !note) return null;
  return (
    <div className="pd-fill-more">
      {!matches && offers && (
        <button type="button" disabled={reading} onClick={() => void open()} data-testid="data-fill-more">
          {reading ? 'Reading…' : 'Fill more graphics…'}
        </button>
      )}
      {note && <span className="hint" role="status" data-testid="data-fill-note">{note}</span>}
      {matches && (
        <div role="group" aria-label="Fill more graphics" data-testid="data-fill-list">
          <p className="hint">{matches.length > 0 ? 'Its names match these graphics. One that is on air changes there at once.' : 'Its names match no other graphic. A field follows the row with the same name as its title.'}</p>
          {matches.length > 0 && !onAir && <p className="status-warn">What is on air is not known yet.</p>}
          {matches.map((m) => (
            <label key={m.graphic}>
              <input type="checkbox" checked={ticked.includes(m)} onChange={(e) => setTicks({ ...ticks, [m.graphic]: { on: e.target.checked, air: onAir?.has(m.graphic) } })} />
              {m.graphic} <span className="hint">{m.entries.length} of {m.of} fields</span>
              {onAir?.has(m.graphic) && <strong className="status-warn">On air</strong>}
              {m.differs && <span className="status-warn">Its cues hold different values and would all show these</span>}
            </label>
          ))}
          {matches.length > 0 && <button type="button" className="primary" disabled={ticked.length === 0} onClick={() => void fill()} data-testid="data-fill">Fill them too</button>}
          <button type="button" onClick={close} data-testid="data-fill-cancel">{matches.length > 0 ? 'Cancel' : 'Close'}</button>
        </div>
      )}
    </div>
  );
}
