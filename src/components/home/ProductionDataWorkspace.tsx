import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react';
import { saveAs } from 'file-saver';
import {
  addDatasetColumn,
  addDatasetRow,
  addShowDataset,
  datasetPreset,
  fillsFields,
  removeDatasetColumn,
  removeDatasetRow,
  removeShowDataset,
  renameDatasetColumn,
  renameShowDataset,
  importShowDataset,
  replaceShowDataset,
  TABLE_CHANGED,
  loadShows,
  setFeedQuiet,
  updateDatasetRow,
  type Show,
  type ShowDataset,
} from '../../model/shows';
import { keptWrite } from '../../model/keptWrite';
import { parseTableFile, serializeCsv } from '../../model/csv';
import { planReplace, putBack, replaceWords, tablesNamed, type TableFile, type TableReplace } from '../../model/tableReplace';
import { sameValue } from '../../model/rundownHistory';
import { uuid } from '../../model/id';
import { CUT_FILE, decodeText } from '../../model/decodeText';
import type { JsonObject, ResolvedValues } from '../../model/productionData';
import ProductionDataPanel from './ProductionDataPanel';
import { datasetMatches, hasSideFields } from '../../control/cueData';
import { columnsFilled, SIDES } from '../../model/datasetFields';
import { fieldDescriptors } from '../../control/controlModel';
import type { SourceStatusStore } from '../../control/sheetSource';
import { apiDestinations, exampleCurl, examplePatch, isApiPath, senderExample } from '../../control/anotherSystem';
import {
  readAnotherSystem, readAnotherSystemRestoreChoices, restoreAnotherSystemBranch, setAnotherSystemPaused,
  type AnotherSystemState, type RestoreBranchChoice,
} from '../../control/productionDataApi';
import { FEED_CHECK_MS, feedReading, feedTone, feedWords, QUIET_CHOICES, quietLimit, quietWords, sharesFeedTime } from '../../control/feedQuiet';
import { copyLink } from './copyLink';
import { serverOffset } from './useFeedReading';
import { useDeferredEdits } from './useDeferredEdits';

export interface TableSwap { was: ShowDataset; now: ShowDataset }

/** A file name a spreadsheet will not argue with, from the table type's own name. */
function templateFileName(label: string): string {
  return `${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'table'}-template.csv`;
}

/**
 * Which of an imported file's columns can actually BIND — the same match
 * `datasetValuesForFields` performs, asked of every graphic in this production's pool.
 *
 * It is here rather than in the model because it answers a UI question ("was that import
 * useful?"), and it deliberately reads the pool rather than the whole library: a table binds to
 * the graphics this production runs, not to graphics it does not.
 */
function boundColumns(show: Show, header: string[]): string[] {
  const titles = new Set<string>();
  for (const g of show.graphics) {
    for (const f of g.template.fields ?? []) {
      if (f.title) titles.add(f.title.trim().toLowerCase());
    }
  }
  return header.filter((h) => titles.has(h.trim().toLowerCase()));
}

/**
 * The production's DATA workspace (route `#/production/<id>/data` — the Data tab of the
 * playout dashboard, docs/INTERACTIVE_PLAYOUT_PLAN.md D3/D6): the show's own tables — quiz
 * question banks, teams, line-ups — edited here, loaded into CUES from the playout surface by
 * deliberate operator action. Everything is plain typed data on the Show record: offline,
 * synced with the production, no backend.
 *
 * Deliberately NOT a spreadsheet: no formulas, no cell formatting, no pivots. Tables, rows,
 * and the column labels that bind them to graphic fields (a column named like a field's title
 * loads into that field — the binding is the words, visible on both sides).
 */
export default function ProductionDataWorkspace({
  show,
  setShows,
  liveData,
  setLiveData,
  resolved,
  dataKey,
  sourceStatus,
  onAir,
  publish,
  replaced,
  setReplaced,
}: {
  show: Show;
  setShows: (shows: Show[]) => void;
  liveData: JsonObject;
  setLiveData: (data: JsonObject) => void;
  resolved: ResolvedValues;
  /** The production's own data key, for the Another system card - the page owns it because the
   *  page is the one that reads it (control/productionDataApi.ts). */
  dataKey?: string | null;
  sourceStatus: SourceStatusStore;
  /** The graphics on air now, null while not known. */
  onAir: ReadonlySet<string> | null;
  /** The page's Publish, offered on the Another system card while the production is local. */
  publish: { run: () => void; unavailable: string | null } | null;
  /** The last table a file replaced, as it was and as it became, for Undo. The page holds it over its tabs. */
  replaced: TableSwap | null;
  setReplaced: (swap: TableSwap | null) => void;
}) {
  const [newKind, setNewKind] = useState<ShowDataset['kind']>('quiz');
  const [importNote, setImportNote] = useState<string | null>(null);
  /** The ONE armed delete on the whole surface (#3026): a table's id and which of its buttons. Held
   *  here, not per card, so arming in one table takes back an arm left in another. */
  const [armed, setArmed] = useState<{ datasetId: string; target: string } | null>(null);
  const datasets = show.datasets ?? [];
  /** A file with the name of a table that is here, until it is answered (#5421). */
  const [asked, setAsked] = useState<{ name: string; file: TableFile } | null>(null);
  // Counted from the tables as they are now, so an edit made while it stands is in the question.
  const choices = useMemo(
    () => (asked ? tablesNamed(show.datasets ?? [], asked.name).map((table) => ({ table, plan: planReplace(table, asked.file, uuid) })).filter(({ plan }) => !plan.same) : []),
    [asked, show.datasets],
  );
  // Once a sheet fills the graphics, what this production does not use is folded under it.
  const connected = (show.sources ?? []).some(fillsFields);
  const usesAnotherSystem = Object.values(show.bindings ?? {}).some((fields) => Object.values(fields).some(isApiPath));

  /**
   * IMPORT a CSV/TSV/JSON file as a new table (Phase 7). The file's header row becomes the
   * column labels verbatim, because the binding IS the words — so a spreadsheet already using
   * the graphic's field titles works with no mapping step, and one that is not says so.
   *
   * The result is ordinary editable rows with NO link back to the file: re-importing is a
   * deliberate act, and a live file dependency would leave the production's data somewhere the
   * production does not travel.
   */
  const importFile = async (file: File) => {
    setImportNote(null);
    setAsked(null);
    const text = decodeText(await file.arrayBuffer());
    if (text === null) {
      setImportNote(CUT_FILE);
      return;
    }
    const parsed = parseTableFile(file.name, text);
    if (parsed.error) {
      setImportNote(parsed.error);
      return;
    }
    const name = file.name.replace(/\.[^.]+$/, '');
    // A file without column names is refused below, in the words of a first import.
    const here = parsed.header.some((h) => h.trim()) ? tablesNamed(datasets, name) : [];
    if (here.length > 0 && here.every((table) => planReplace(table, parsed, uuid).same)) return setImportNote(`✓ Nothing to change: “${here[0].name}” already holds just this.`);
    if (here.length > 0) return setAsked({ name, file: parsed });
    await addTable(name, parsed);
  };

  /** What the question said when the press began: a cell that was being typed is saved by that very press. */
  const pressed = useRef<{ table: ShowDataset; plan: TableReplace } | null>(null);
  /** Yes to the question: this table, as it was drawn. One that changed since is asked about again. */
  const replaceTable = async (was: ShowDataset, now: ShowDataset) => {
    const failure = await keptWrite(() => replaceShowDataset(show.id, was, now)).kept;
    setShows(loadShows());
    if (failure) {
      if (failure !== TABLE_CHANGED) setAsked(null);
      return setImportNote(failure);
    }
    setAsked(null);
    setImportNote(null);
    setReplaced({ was, now });
  };
  const undoReplace = async ({ was, now }: TableSwap) => {
    const failure = await keptWrite(() => replaceShowDataset(show.id, now, putBack(was, now))).kept;
    setShows(loadShows());
    setImportNote(failure ?? `✓ “${was.name}” is as it was before the file.`);
    if (!failure) setReplaced(null);
  };
  // Once somebody changed the table after the file, going back would take that too.
  const undo = replaced && sameValue(datasets.find((ds) => ds.id === replaced.now.id), replaced.now) ? replaced : null;
  /** The field titles that a column of this name fills in this production's graphics. */
  const fills = (column: string) => [...new Set(show.graphics.flatMap((g) => {
    const fields = fieldDescriptors(g.template.fields ?? []);
    const only: ShowDataset = { id: '', name: '', kind: 'generic', columns: [{ key: 'c0', label: column }], rows: [] };
    const filled = new Set((hasSideFields(fields) ? SIDES : [null]).flatMap((side) => Object.keys(columnsFilled(only, fields, side))));
    return fields.filter((f) => filled.has(f.key)).map((f) => f.label);
  }))];
  const onDashboard = (table: ShowDataset) => (show.dashboardPages ?? []).some((p) => p.groups.some((g) => g.buttons.some((b) => b.kind === 'list' && b.target === table.id)));

  const addTable = async (name: string, parsed: TableFile) => {
    setAsked(null);
    const { datasetId, kept } = keptWrite(() => importShowDataset(show.id, parsed, { name }));
    // The durable store answers a refusal after the call returns (model/durableStore.ts), so
    // this waits for it before claiming the table is in. There is deliberately no link back to
    // the file, so an import that quietly did not persist would have to be done again from
    // scratch - and the operator would only find out at the moment they needed the rows.
    const failure = await kept;
    if (failure || !datasetId) {
      setImportNote(failure ?? 'The table could not be imported.');
      return;
    }
    // Read back rather than `shows`: another edit can land while this one is awaited.
    setShows(loadShows());
    // Say what BOUND, not just what arrived. A table whose columns match no field on any of
    // this production's graphics imports perfectly and does nothing, and an import that only
    // reported "42 rows" would look like a success right up to the moment it was needed.
    const bound = boundColumns(show, parsed.header);
    setImportNote(
      bound.length > 0
        ? `✓ Imported ${parsed.rows.length} row${parsed.rows.length === 1 ? '' : 's'}. These columns match a field on this production's graphics: ${bound.join(', ')}.`
        : `✓ Imported ${parsed.rows.length} row${parsed.rows.length === 1 ? '' : 's'} — but NO column matches a field title on this production's graphics, so no cue can load a row yet. Rename a column to match a field, or add the graphic that uses them.`,
    );
  };

  /**
   * The other half of import: a file to FILL IN. Picking a table type and downloading gives a
   * spreadsheet with the right header row, so the round trip needs no guessing at what a column
   * has to be called for a cue to load it.
   *
   * The header comes from `datasetPreset` — the same table `＋ New table` builds its columns
   * from — so a downloaded template can never describe a shape the importer would refuse or the
   * binding would ignore. CSV, not JSON: this file exists to be opened in a spreadsheet and
   * typed into, which is what a header row is for; the JSON reader stays for exports out of
   * other systems, and those are not files anyone fills in by hand.
   */
  const downloadTemplate = () => {
    const preset = datasetPreset(newKind);
    const blob = new Blob([serializeCsv(preset.labels)], { type: 'text/csv;charset=utf-8' });
    saveAs(blob, templateFileName(preset.name));
    setImportNote(
      `✓ Downloaded ${templateFileName(preset.name)} — fill in a row per entry under those column names, then import it back.`,
    );
  };

  /**
   * The three doors — pick a shape and make one, bring a file in, take the shape out — as ONE
   * cluster rendered in ONE place at a time: in the header once tables exist, and inside the
   * empty state before that. The actions are the whole answer to an empty workspace, so putting
   * a second copy of them in a corner while the middle of the screen stays blank would be the
   * defect this fixes, and keeping two live copies would be two things to hold in step.
   */
  const actions = (
    <div className="pd-data-actions">
      <select value={newKind} onChange={(e) => setNewKind(e.target.value as ShowDataset['kind'])} data-testid="new-dataset-kind">
        <option value="quiz">Quiz questions</option>
        <option value="teams">Teams</option>
        <option value="roster">Line-up / roster</option>
        <option value="generic">Blank table</option>
      </select>
      <button
        className="primary"
        onClick={() => setShows(addShowDataset(show.id, newKind).shows)}
        data-testid="add-dataset"
      >
        ＋ New table
      </button>
      {/* IMPORT (Phase 7). A label wrapping a hidden input, so the control is a real file
          picker with no click-through indirection and no second button to keep in step. */}
      <label className="pd-data-import">
        <input
          type="file"
          accept=".csv,.tsv,.txt,.json,text/csv,application/json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Clear the input so picking the SAME file twice fires again — re-importing after
            // fixing a column name in the spreadsheet is the normal second act.
            e.target.value = '';
            if (file) void importFile(file);
          }}
          data-testid="import-dataset"
        />
        ⬆ Import CSV / JSON
      </label>
      {/* Beside Import because they are one workflow read in either direction: take the shape
          out, fill it in, bring it back. */}
      <button onClick={downloadTemplate} data-testid="download-dataset-template">
        ⬇ Blank CSV
      </button>
    </div>
  );

  return (
    <section className="pd-data" data-testid="production-data">
      {/* THE LIVE TREE first, then the tables. Two different questions, deliberately not merged
          (docs/PRODUCTION_DATA_PLAN.md §2.8): production data is the ONE thing that is true
          right now and it wires itself into graphics; a table is a BANK of candidate rows an
          operator picks from. The tables section is named for what it holds, because the live
          panel above it is what "production data" now means. */}
      <ProductionDataPanel
        show={show}
        setShows={setShows}
        liveData={liveData}
        setLiveData={setLiveData}
        resolved={resolved}
        sourceStatus={sourceStatus}
        onAir={onAir}
      />
      <Fold when={connected && !usesAnotherSystem} title="Another system" hint="A results service or your own script">
        <AnotherSystemCard key={show.id} show={show} setShows={setShows} dataKey={dataKey} publish={publish} />
      </Fold>
      <Fold when={connected && datasets.length === 0} title="Tables" hint="Question banks, line-ups and other rows to load into a cue">
        <div className="pd-data-head">
          <h2>Tables</h2>
          <p className="hint">
            Tables this production owns — a question bank, a line-up, a roster. On the Playout tab,
            a cue whose field titles match a table's column names can load any row — into PREVIEW,
            never straight to air.
          </p>
          {datasets.length > 0 && actions}
        </div>

        {importNote && (
          <p
            className={importNote.startsWith('✓') ? 'status-ok pd-data-note' : 'status-bad pd-data-note'}
            data-testid="import-note"
          >
            {importNote}
          </p>
        )}

        {asked && (
          <div className="pd-data-ask" role="alert" data-testid="table-ask">
            {choices.map(({ table, plan }) => (
              <p key={table.id}>
                <span>{replaceWords(table, plan, asked.file, fills)}{tablesNamed(datasets, asked.name).length > 1 && onDashboard(table) ? ' It is on the dashboard.' : ''}</span>
                <button type="button" onPointerDown={() => { pressed.current = { table, plan }; }} onClick={(e) => {
                  const read = e.detail > 0 && pressed.current?.table.id === table.id ? pressed.current : { table, plan };
                  pressed.current = null;
                  void replaceTable(read.table, read.plan.next);
                }} data-testid="table-replace">Replace</button>
              </p>
            ))}
            <p>
              {choices.length === 0 && <span>There is no table left to replace.</span>}
              <button type="button" onClick={() => void addTable(asked.name, asked.file)} data-testid="table-add">{choices.length > 0 ? 'Keep it and add a second table' : 'Add it'}</button>
              <button type="button" onClick={() => { setAsked(null); setImportNote(null); }} data-testid="table-cancel">Cancel</button>
            </p>
          </div>
        )}
        {undo && !asked && (
          <p className="status-ok pd-data-note" data-testid="table-replaced">
            ✓ “{undo.now.name}” replaced. Cues keep their text until a row is chosen again.{' '}
            <button type="button" onClick={() => void undoReplace(undo)} data-testid="table-undo">Undo</button>
          </p>
        )}

        {datasets.length === 0 && <EmptyState show={show} actions={actions} />}

        {datasets.map((ds) => (
          <DatasetCard
            key={ds.id}
            show={show}
            dataset={ds}
            setShows={setShows}
            armed={armed?.datasetId === ds.id ? armed.target : null}
            setArmed={(target) =>
              setArmed((a) => (target !== null ? { datasetId: ds.id, target } : a?.datasetId === ds.id ? null : a))
            }
          />
        ))}
      </Fold>
    </section>
  );
}

/** A part of this tab, folded behind its name while it is not used. */
function Fold({ when, title, hint, children }: { when: boolean; title: string; hint: string; children: ReactNode }) {
  if (!when) return <>{children}</>;
  return (
    <details className="pd-fold">
      <summary><strong>{title}</strong> <span className="hint">{hint}</span></summary>
      {children}
    </details>
  );
}

/** The values a graphic's cue shows now, for the example: its first cue's, else the defaults. */
function cueSamples(show: Show, graphic: Show['graphics'][number]): Record<string, string> {
  const cue = (show.cues ?? []).find((c) => c.sourceId === graphic.id);
  const out: Record<string, string> = {};
  for (const d of fieldDescriptors(graphic.template.fields ?? [], { includeHidden: true })) {
    const value = cue?.values?.[d.key] ?? d.defaultValue;
    out[d.key] = value === undefined || value === null ? '' : String(value);
  }
  return out;
}

/**
 * THE "ANOTHER SYSTEM" CARD (data-sources C5, AC-7): the data key as a source. Published, it shows
 * the address, the key behind Reveal, the last receipt, Pause, and an example generated from the
 * fields connected to Another system (the cue editor's Connect data…). Local, it says publishing
 * gives the address and the key, with Publish one press away.
 *
 * Pause holds what the key sends, in the database (0100): `/patch` still merges into the tree and
 * `/update` is kept per graphic, nothing airs, operator presses still do, and Resume sends exactly
 * the final values once.
 */
function AnotherSystemCard({ show, setShows, dataKey, publish }: { show: Show; setShows: (shows: Show[]) => void; dataKey?: string | null; publish: { run: () => void; unavailable: string | null } | null }) {
  const slug = show.hostedSlug ?? null;
  const [keyShown, setKeyShown] = useState(false);
  const [state, setState] = useState<AnotherSystemState | null>(null);
  const [restoreChoices, setRestoreChoices] = useState<RestoreBranchChoice[]>([]);
  const stateVersion = useRef(0);
  const mutating = useRef(false);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; ok: boolean; restoredPath?: string } | null>(null);
  const live = Boolean(slug && dataKey);
  /** The server's clock less this computer's, once it has answered. */
  const [offset, setOffset] = useState<number | null>(null);
  /** When the row shown was asked for, on this computer's clock. */
  const [askedAt, setAskedAt] = useState(0);
  /** Reads in a row that failed since: the last row stays shown. */
  const [missed, setMissed] = useState(0);
  useEffect(() => {
    if (!live || !slug) return;
    let gone = false;
    let again: ReturnType<typeof setTimeout> | undefined;
    const ask = () => void serverOffset(slug).then((ms) => {
      if (gone) return;
      setOffset(ms);
      if (ms === null) again = setTimeout(ask, FEED_CHECK_MS);
    });
    ask();
    return () => {
      gone = true;
      clearTimeout(again);
    };
  }, [live, slug]);

  // The receipt and the Pause are the row's: read every 2 s while the card is open, so a push
  // shows within the 5 s AC-7 names, and a Pause pressed on another device shows here too.
  useEffect(() => {
    if (!live) return;
    let gone = false;
    let reading = false;
    let readingChoicesVersion: number | null = null;
    const read = async () => {
      if (reading) return;
      reading = true;
      const version = stateVersion.current;
      try {
        const asked = Date.now();
        const next = await readAnotherSystem(show.id);
        if (gone || version !== stateVersion.current) return;
        if (!next) return setMissed((n) => n + 1);
        setState(next);
        setAskedAt(asked);
        setMissed(0);
        if (!next.paused) {
          stateVersion.current += 1;
          setRestoreChoices([]);
          setNote((current) => current?.restoredPath ? null : current);
        } else if (readingChoicesVersion !== version) {
          readingChoicesVersion = version;
          void readAnotherSystemRestoreChoices(show.id).then((choices) => {
            if (gone || version !== stateVersion.current) return;
            setRestoreChoices(choices);
            setNote((current) => current?.restoredPath
              && choices.some(({ path }) => JSON.stringify(path) === current.restoredPath) ? null : current);
          }).catch(() => {
            // Keep the last choices until the next poll.
          }).finally(() => {
            if (readingChoicesVersion === version) readingChoicesVersion = null;
          });
        }
      } catch {
        // Keep the last readable status until the next poll.
      } finally {
        reading = false;
      }
    };
    void read();
    const poll = setInterval(() => void read(), 2000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      gone = true;
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [live, show.id]);

  // Judged as the header's line is: on the server's clock, up to the read shown, or not at all.
  const limit = offset === null ? null : quietLimit(show);
  const reading = state && { ...feedReading(state, offset ?? 0, askedAt), failed: missed };
  const address = `${window.location.origin}/api/data/patch`;
  const pool = new Set(show.graphics.map((g) => g.name));
  const destinations = apiDestinations(
    show.bindings,
    show.graphics
      .filter((g) => pool.has(g.name))
      .map((g) => ({ name: g.name, fields: fieldDescriptors(g.template.fields ?? [], { includeHidden: true }), values: cueSamples(show, g) })),
  );
  const curl = exampleCurl(address, examplePatch(destinations));

  const togglePause = async () => {
    if (!slug || !state || mutating.current) return;
    mutating.current = true;
    setBusy(true);
    try {
      const answer = await setAnotherSystemPaused(slug, !state.paused);
      stateVersion.current += 1;
      setRestoreChoices([]);
      setState((current) => ({ ...(current ?? state), paused: answer.paused }));
      setNote(
        answer.paused
          ? { text: 'Paused. What it sends is held; your presses still air.', ok: true }
          : { text: answer.writes > 0 ? `Resumed. Sent the latest values to ${answer.writes} graphic${answer.writes === 1 ? '' : 's'}.` : 'Resumed. Nothing had changed.', ok: true },
      );
    } catch (error) {
      setNote({ text: `${state.paused ? 'Resume' : 'Pause'} failed: ${error instanceof Error ? error.message : String(error)}`, ok: false });
    } finally {
      mutating.current = false;
      setBusy(false);
    }
  };

  const restore = async (choice: RestoreBranchChoice, name: string) => {
    if (!live || !state?.paused || mutating.current) return;
    mutating.current = true;
    setBusy(true);
    try {
      const restored = await restoreAnotherSystemBranch(show.id, choice);
      stateVersion.current += 1;
      setRestoreChoices((choices) => choices.filter((item) => item.token !== choice.token));
      setNote(restored
        ? { text: `Restored ${name} for Resume.`, ok: true, restoredPath: JSON.stringify(choice.path) }
        : { text: `${name} changed and couldn’t be restored.`, ok: false });
    } catch (error) {
      setNote({ text: `${name} couldn’t be restored. ${error instanceof Error ? error.message : String(error)}`, ok: false });
    } finally {
      mutating.current = false;
      setBusy(false);
    }
  };

  return (
    <section className="pd-live pd-api" data-testid="data-api-card">
      <div className="pd-live-head">
        <h2>Another system</h2>
        <p className="hint">
          A results service, a timing system or your own script can fill this production’s connected fields over HTTPS.
        </p>
        {live && state && (
          <div className="pd-live-actions">
            <span className={reading && feedTone(reading, limit) !== 'ok' ? 'status-warn' : 'hint'} data-testid="data-api-received">
              {reading && feedWords(reading, limit, now)}
            </span>
            {!sharesFeedTime(show) && (
              <label className="hint">
                Warn when quiet for{' '}
                <select
                  value={show.feedQuietMs ?? ''}
                  onChange={(e) => setShows(setFeedQuiet(show.id, e.target.value === '' ? null : Number(e.target.value)).shows)}
                  data-testid="data-api-quiet"
                >
                  <option value="">Off</option>
                  {QUIET_CHOICES.map((ms) => (
                    <option key={ms} value={ms}>{quietWords(ms)}</option>
                  ))}
                </select>
              </label>
            )}
            <button type="button" disabled={busy} onClick={() => void togglePause()} data-testid="data-api-pause">
              {state.paused ? 'Resume' : 'Pause'}
            </button>
          </div>
        )}
      </div>
      {note && (
        <p className={`${note.ok ? 'status-ok' : 'status-bad'} pd-data-note`} data-testid="data-api-note">
          {note.text}
        </p>
      )}
      {live && state?.paused && restoreChoices.length > 0 && (
        <ul className="hint" aria-label="Branches deleted by the feed">
          {restoreChoices.map((choice) => {
            const name = choice.path.map((part) => /^[\w-]+$/.test(part) ? part : JSON.stringify(part)).join('.');
            return (
              <li key={choice.token} className="pd-datakey-row">
                <code>{name}</code>
                <button type="button" disabled={busy} aria-label={`Restore ${name}`} onClick={() => void restore(choice, name)}>
                  Restore
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {!slug && (
        <div className="pd-datakey" data-testid="data-api-local">
          <p className="hint">Publishing gives this production an address and a key that another system writes to.</p>
          {publish && (
            <button
              type="button"
              className="primary"
              onClick={publish.run}
              disabled={publish.unavailable !== null}
              title={publish.unavailable ?? undefined}
              data-testid="data-api-publish"
            >
              Publish
            </button>
          )}
        </div>
      )}
      {slug && !dataKey && (
        <p className="hint" data-testid="data-api-owner">
          The address and the key are on the production owner’s Data view.
        </p>
      )}
      {live && dataKey && (
        <div className="pd-datakey" data-testid="data-key">
          <div className="pd-datakey-row">
            <span className="hint">Address</span>
            <code data-testid="data-api-address">{address}</code>
          </div>
          <div className="pd-datakey-row">
            <span className="hint">Key</span>
            {/* Hidden until asked for: this screen is often in front of other people, and a key
                nobody saw is never handed out by mistake. */}
            <code data-testid="data-key-value">{keyShown ? dataKey : '•'.repeat(24)}</code>
            <button type="button" onClick={() => setKeyShown((shown) => !shown)} data-testid="data-key-reveal">
              {keyShown ? 'Hide' : 'Reveal'}
            </button>
            <button
              type="button"
              onClick={() =>
                void copyLink(dataKey).then((ok) =>
                  setNote(ok ? { text: '✓ Data key copied', ok: true } : { text: 'The key could not be copied. Reveal it and copy by hand.', ok: false }),
                )
              }
              data-testid="data-key-copy"
            >
              Copy
            </button>
          </div>
          <p className="hint">
            It writes data only: it cannot take, continue or clear a graphic. Keep it in server-side config. Publishing again makes
            a new key.
          </p>
        </div>
      )}
      {destinations.length === 0 ? (
        <p className="hint" data-testid="data-api-none">
          No field is connected yet. On Playout, a graphic’s Connect data…, Another system connects it.
        </p>
      ) : (
        <div data-testid="data-api-example">
          <ul className="hint" data-testid="data-api-destinations">
            {destinations.map((d) => (
              <li key={d.path}>
                <code>{d.path}</code> fills {d.graphic} · {d.label}
              </li>
            ))}
          </ul>
          <pre className="pd-api-example" data-testid="data-api-curl">{curl}</pre>
          <div className="pd-live-actions">
            <button type="button" onClick={() => void copyLink(curl)} data-testid="data-api-copy-example">
              Copy example
            </button>
            <button
              type="button"
              onClick={() => saveAs(new Blob([senderExample(address, destinations)], { type: 'application/json' }), 'another-system.json')}
              data-testid="data-api-download"
            >
              ⬇ For the sample sender
            </button>
            <a className="hint" href="/docs#data-api" target="_blank" rel="noreferrer">
              Live data guide
            </a>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * The empty workspace. It used to be one grey sentence over most of a screen — measured at
 * 946px of nothing below it on a 1080p display — which says what the surface is called and
 * nothing about how to start.
 *
 * It now answers the surface's one hard question in the place the operator is already looking:
 * WHAT DO I CALL MY COLUMNS? The binding is the words (a column named like a field's title
 * loads into that field), so the names that would bind are a fact about this production's own
 * graphics — and a production with no graphics yet gets told that instead, because a column
 * name list would be empty for a reason that has nothing to do with the table.
 */
function EmptyState({ show, actions }: { show: Show; actions: ReactNode }) {
  // The field TITLES of every graphic in the pool — the same words `boundColumns` matches an
  // imported header against, deduplicated and in pool order so the list reads like the rundown.
  const titles: string[] = [];
  const seen = new Set<string>();
  for (const g of show.graphics) {
    for (const f of g.template.fields ?? []) {
      const title = f.title?.trim();
      if (!title || seen.has(title.toLowerCase())) continue;
      seen.add(title.toLowerCase());
      titles.push(title);
    }
  }
  const shown = titles.slice(0, 12);

  return (
    <div className="pd-data-empty" data-testid="data-empty">
      <h3>No tables yet</h3>
      <p className="hint">
        A table is one row per entry — a question, a team, a name. Pick a shape below, or bring a
        spreadsheet in. On the Playout tab a cue then loads any row into PREVIEW, never straight
        to air.
      </p>
      {actions}
      <div className="pd-data-bind">
        {titles.length > 0 ? (
          <>
            <p className="hint">
              Name a column after one of these and a cue on this production can load it:
            </p>
            <p className="pd-bind-chips" data-testid="bindable-columns">
              {shown.map((t) => (
                <span key={t} className="pd-bind-chip">
                  {t}
                </span>
              ))}
              {titles.length > shown.length && (
                <span className="muted">+{titles.length - shown.length} more</span>
              )}
            </p>
          </>
        ) : (
          <p className="hint" data-testid="bindable-columns-none">
            This production has no graphics yet, so no column name matches a field. Add one on
            the Playout tab and its field names appear here.
          </p>
        )}
      </div>
    </div>
  );
}

function DatasetCard({
  show,
  dataset: ds,
  setShows,
  armed,
  setArmed,
}: {
  show: Show;
  dataset: ShowDataset;
  setShows: (shows: Show[]) => void;
  /** Which destructive button is armed here: 'table', `col:<key>` or `row:<id>`. ONE state for
   *  the whole surface, so arming any of them disarms the rest and two pending confirms can never
   *  be on screen at once. Null takes back only this card's arm. */
  armed: string | null;
  setArmed: (target: string | null) => void;
}) {
  const [newColumn, setNewColumn] = useState('');
  // ONE EDIT, ONE SAVE (#792): every one of these boxes rewrites the whole production record, so a
  // keystroke waits here and the edit lands on blur, Enter or a short pause (./useDeferredEdits.ts).
  // Keys: 'name', `col:<key>`, `cell:<colKey>:<rowId>` (column keys are `c<n>`, never a colon).
  const edits = useDeferredEdits((key, text) => {
    if (key === 'name') return setShows(renameShowDataset(show.id, ds.id, text));
    if (key.startsWith('col:')) return setShows(renameDatasetColumn(show.id, ds.id, key.slice(4), text));
    const [, colKey] = key.split(':', 2);
    const rowId = key.slice(`cell:${colKey}:`.length);
    setShows(updateDatasetRow(show.id, ds.id, rowId, { [colKey]: text }));
    // A wait for every save to land includes the cell being typed (#3026): a person can type the
    // last cell and turn to the Playout tab faster than the settle, and nothing here acts on a
    // half-typed cell until an operator loads its row.
  }, { landOnCommit: true });
  const box = (key: string, stored: string) => ({
    value: edits.text(key, stored),
    onChange: (e: ChangeEvent<HTMLInputElement>) => edits.type(key, e.target.value),
    onBlur: edits.flush,
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') edits.flush();
    },
    'data-dirty': edits.dirty(key) || undefined,
  });
  // The cue's own test (control/cueData.ts), so the card and the cue's loader never disagree.
  const users = show.graphics.filter((g) => datasetMatches(fieldDescriptors(g.template.fields ?? []), ds)).map((g) => g.name);

  return (
    // An armed delete stays armed while focus moves WITHIN its table (#792): Escape anywhere in the
    // card, arming another anywhere, or focus going to a control outside the card takes it back.
    // Focus dropping to nothing (a click on a bare
    // part of the page) keeps it: that is the slip the arm has to survive.
    <div
      className="pd-dataset"
      data-testid={`dataset-${ds.id}`}
      onKeyDown={(e) => e.key === 'Escape' && setArmed(null)}
      onBlur={(e) => {
        const to = e.relatedTarget;
        if (to instanceof Node && !e.currentTarget.contains(to)) setArmed(null);
      }}
    >
      <div className="pd-dataset-head">
        <input
          className="pd-dataset-name"
          {...box('name', ds.name)}
          aria-label="Table name"
          data-testid="dataset-name"
        />
        <span className="muted">{ds.rows.length} row{ds.rows.length === 1 ? '' : 's'}</span>
        {/* The graphics using it (data-sources AC-9): the ones a cue of which can load its rows. */}
        <span className="muted" data-testid="dataset-users">
          {users.length > 0 ? `Loads into ${users.join(', ')}` : 'No graphic loads it yet'}
        </span>
        <div className="spacer" />
        {/* Two-step delete: a table of typed-in questions has no undo behind it. */}
        <button
          className={armed === 'table' ? 'pd-dataset-delete armed' : 'pd-dataset-delete'}
          onClick={() => {
            if (armed !== 'table') setArmed('table');
            else setShows(removeShowDataset(show.id, ds.id));
          }}
          data-testid="dataset-delete"
        >
          {armed === 'table' ? 'Delete table?' : '✕'}
        </button>
      </div>

      <div className="pd-dataset-scroll">
        <table className="pd-table">
          <thead>
            <tr>
              {ds.columns.map((c) => (
                <th key={c.key}>
                  <span className="pd-th">
                    <input
                      {...box(`col:${c.key}`, c.label)}
                      aria-label="Column name"
                      data-testid={`col-${c.key}`}
                    />
                    {ds.columns.length > 1 && (
                      /* ARMED, like the table delete above it and the Data panel's value ✕: a
                         column takes every value under it, with no undo, off a table someone may
                         be reading rows from live. A GLYPH rather than the table button's word -
                         this sits inside the header's flex line beside the name input, so
                         "Delete column?" would push the column wider than its own content. */
                      <button
                        className={`pd-col-delete${armed === `col:${c.key}` ? ' reset-armed' : ''}`}
                        title={
                          armed === `col:${c.key}`
                            ? `Click again to remove ${c.label} and every value in it`
                            : 'Remove this column (its values go with it)'
                        }
                        onClick={() => {
                          if (armed === `col:${c.key}`) {
                            setArmed(null);
                            setShows(removeDatasetColumn(show.id, ds.id, c.key));
                          } else setArmed(`col:${c.key}`);
                        }}
                        aria-label={`Remove column ${c.label}`}
                        data-testid={`col-delete-${c.key}`}
                      >
                        {armed === `col:${c.key}` ? '✓' : '✕'}
                      </button>
                    )}
                  </span>
                </th>
              ))}
              <th className="pd-th-actions" aria-label="Row actions" />
            </tr>
          </thead>
          <tbody>
            {ds.rows.map((row, i) => (
              <tr key={row.id} data-testid={`row-${row.id}`}>
                {ds.columns.map((c) => (
                  <td key={c.key}>
                    <input
                      {...box(`cell:${c.key}:${row.id}`, row.values[c.key] ?? '')}
                      aria-label={`${c.label}, row ${i + 1}`}
                      data-testid={`cell-${row.id}-${c.key}`}
                    />
                  </td>
                ))}
                <td className="pd-td-actions">
                  {/* ARMED for the same reason as the column: the row's typed-in values go with
                      it and nothing brings them back. Glyph, not a word - the actions column is
                      sized by this button and a widening cell would shove the table sideways. */}
                  <button
                    className={armed === `row:${row.id}` ? 'reset-armed' : undefined}
                    title={
                      armed === `row:${row.id}` ? 'Click again to remove this row' : 'Remove this row'
                    }
                    onClick={() => {
                      if (armed === `row:${row.id}`) {
                        setArmed(null);
                        setShows(removeDatasetRow(show.id, ds.id, row.id));
                      } else setArmed(`row:${row.id}`);
                    }}
                    aria-label={`Remove row ${i + 1}`}
                    data-testid={`row-delete-${row.id}`}
                  >
                    {armed === `row:${row.id}` ? '✓' : '✕'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="pd-dataset-foot">
        <button onClick={() => setShows(addDatasetRow(show.id, ds.id).shows)} data-testid="add-row">
          ＋ Row
        </button>
        <input
          placeholder="New column name…"
          value={newColumn}
          onChange={(e) => setNewColumn(e.target.value)}
          data-testid="new-column-name"
        />
        <button
          disabled={!newColumn.trim()}
          onClick={() => {
            setShows(addDatasetColumn(show.id, ds.id, newColumn));
            setNewColumn('');
          }}
          data-testid="add-column"
        >
          ＋ Column
        </button>
      </div>
    </div>
  );
}
