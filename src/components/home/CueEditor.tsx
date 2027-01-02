import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type Dispatch, type ReactNode, type Ref, type SetStateAction } from 'react';
import { COMMAND } from '../../app/commandKey';
import { saveAs } from 'file-saver';
import { MAX_PLAYOUT_LAYER, MIN_PLAYOUT_LAYER, canRemoveRegistered, connectApiFields, connectConnectorSource, connectShowSource, ownSheetGraphics, disconnectShowFields, nextFreeLayer, preparedMessageField, removeRegisteredSource, renameShowSource, setCueLayer, setShowGraphicLayer, sourceKindWord, type FieldShowSource, type FileShowSource, type Show, type ShowCue, type ShowSource } from '../../model/shows';
import type { SavedGraphic } from '../../model/packets';
import { isOwnPictureGraphic } from '../../model/poolIdentity';
import type { FieldDescriptor, FieldValue } from '../../model/fieldModel';
import { chosenPath, externalReadOnly, mappingEntries, personText, proposeMapping, sourcePaths, sourcePrefix, type JsonValue, type MappingRow, type RecipeFormat, type RecipeList, type RecipeValue, type ResolvedValues } from '../../model/productionData';
import { nextRow, type CueDataRow } from '../../control/cueData';
import { groupHeading, type CueFieldGroup } from '../../control/cueFieldGroups';
import type { SharedOrder } from '../fields/handOrder';
import { FieldRow, type FieldImage } from '../fields/FieldControl';
import { TypedForm } from './TypedForm';
import type { TypedNode, TypedValues } from '../../model/ografTyped';
import CueOverflowNote from './CueOverflowNote';
import { nameList } from './CueRundown';
import { CueMessageFill, isMessageBodyField } from './ProductionAudienceWorkspace';
import LibMenu from './LibMenu';
import { keptWrite } from '../../model/keptWrite';
import { loadGraphics } from '../../model/library';
import { clearedCells, fieldTable, tableCells, type ClearedStore } from '../../control/fieldTable';
import { clockSettingFields } from '../../control/airState';
import { eventButtons } from '../../control/controlModel';
import { listColumns, listShape } from '../../control/listTable';
import { listClearing, linkedFields } from '../../control/listShapes';
import { orderRuleOf } from '../../control/listOrder';
import { isForeignGraphic } from '../../model/foreignPackage';
import { sharedLayerSays } from '../../control/ografOutcome';
import { choosePicture, pictureKey, pictureOffered, pictureOpen, pictureStopped, pictureStops } from '../../model/pictureChoice';
import type { PictureField } from './PictureEditor';
import { PictureSlot } from './PictureSlot';
import { ClearBar, FieldTable } from '../fields/FieldTable';
import { fillList, graphicListFormat, listFormatFor, numberCells, pastedCells, scalarFields, dataSheetRows, starterCsv, starterRows, type ListFormat } from '../../control/contentFormats';
import { XLSX_MIME, xlsxFile } from '../../control/xlsxFile';
import { serializeCsv } from '../../model/csv';
import type { OwnReaderGate } from '../../control/liveData';
import { uuid } from '../../model/id';
import {
  connectedFields,
  fieldValue,
  isSourcePath,
  pathValue,
  offeredValues,
  parseSheetLink,
  readSheet,
  sheetContent,
  sheetShapeFor,
  type SheetShape,
  sourceIdOf,
  SHEET_TIMEOUT_MS,
  type SheetLink,
  type SheetRead,
  type WorkbookSheets,
  type SourceStatusStore,
  type Cell,
  type NoValueCell,
} from '../../control/sheetSource';
import { FEED_ROUTE_TIMEOUT_MS, normalizeFeedAddress, readFeedRoute } from '../../control/feedSource';
import { fileChoice, fileNameOf, fileRead, textFileLabel, type FileChoice, type FileFormat, type FileHandleLike } from '../../control/fileSource';
import { canPickFiles, forgetBridgeFile, pickBridgeFile, pickFile, saveFileHandle, loadFileHandle, allowFile, whereFilesLink } from '../../control/fileHandles';
import { apiOffers, isApiPath } from '../../control/anotherSystem';
import { agentAddress, agentRegistration, columnsFor, connectorPlan, jsonOffers, plannedRead, storedList, usableOutputs, LIST_CELLS, needsRepair, proposeConnector, readConnectorSample, type ConnectorSource, type JsonCollection } from '../../control/connectorReview';
import { collectionReads, JSON_DEFAULT_EVERY_MS, jsonEveryMs } from '../../control/jsonSource';
import { bracketReviewSample, bracketRowKeys, bracketRowPaths, bracketSectionKeys, bracketSectionPaths, FIELDS_FOR, PLAYER_FIELD_KEYS, readSourceAdapter, type BracketAdapter, type BracketFieldKey, type PlayerFieldKey } from '../../control/bracketAdapter';
import { MAX_DECIMALS, projectSource, type CollectionEntity } from '../../control/sourceMapping';
import { formatChoices, formatLocale, formatsSet, reviewColumns, reviewFormats, type ReviewedFormat } from '../../control/valueFormats';
import { localTimeZone, timeZones } from '../../control/clockTarget';
import type { SelectionAir } from '../../control/selectionAir';
import type { StorePart } from '../../control/storePart';
import { useStorePart } from './useStorePart';
import type { SourceListAdapter } from '../../control/externalSource';
import { productionDataKey } from '../../control/productionDataApi';
import { viewOf, type CueDraft, type CueText } from '../../control/cueDraft';
import { FileAskButton, ago, sourceHasProblem, statusWords, useBridgeFiles, useSourceStatus } from './SourcesLine';

/** The edited cue's text, as the draft shows it. */
export type CueEditorView = CueText;

/** A cue's text as it is being typed: the draft over `cue` (control/cueDraft.ts). The component
 *  redraws when this cue's draft moves, and not for another cue's. */
export function useCueView(draft: Pick<CueDraft, 'part'>, cue: ShowCue): CueText;
export function useCueView(draft: Pick<CueDraft, 'part'>, cue: ShowCue | null): CueText | null;
export function useCueView(draft: Pick<CueDraft, 'part'>, cue: ShowCue | null): CueText | null {
  const own = useSyncExternalStore(draft.part.subscribe, () => {
    const d = draft.part.get();
    return d && d.cueId === cue?.id ? d : null;
  });
  return cue ? viewOf(own, cue) : null;
}

/** A file name a spreadsheet will not argue with, from the graphic's own name. */
function rowsFileName(graphic: string, what: string, ext = 'csv'): string {
  return `${graphic.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'graphic'}-${what}.${ext}`;
}

const downloadCsv = (text: string, name: string) => saveAs(new Blob([text], { type: 'text/csv;charset=utf-8' }), name);
const downloadXlsx = async (rows: string[][], numbers: ReadonlySet<string>, name: string) => saveAs(new Blob([await xlsxFile(rows, numbers) as BlobPart], { type: XLSX_MIME }), name);

/**
 * "Fill from… Paste rows" on a list field (data-sources C1a, AC-4): cells pasted from a
 * spreadsheet or lines from a document, read by the field's format adapter
 * (control/contentFormats.ts) into the text the graphic parses. The rows are listed with any
 * malformed one flagged before anything changes; Fill writes the cue's draft in one edit (both
 * fields of a standings board), so the preview shows it and the draft saves it as any edit. No
 * account and no source record. The starter download is the same rows the other way: the field's
 * current content, with the adapter's header.
 */
function CueRowsFill({
  format,
  values,
  graphicName,
  onFill,
}: {
  format: ListFormat;
  values: Record<string, string>;
  graphicName: string;
  onFill: (values: Record<string, string>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const fill = text.trim() ? fillList(format, pastedCells(text)) : null;
  return (
    <span className="lib-menu-host pd-fill-from">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="cue-rows-from">
        Fill from…
      </button>
      <LibMenu open={open} onClose={() => setOpen(false)} testid="cue-rows-menu" role="dialog">
        <p className="hint">Paste rows</p>
        <textarea value={text} rows={5} aria-label="Rows" onChange={(e) => setText(e.target.value)} data-testid="cue-rows-paste" />
        {fill && (
          <ol className="hint" data-testid="cue-rows-preview">
            {fill.rows.map((r, i) => (
              <li key={i} className={r.problem ? 'status-warn' : undefined} data-testid={r.problem ? 'cue-rows-flag' : 'cue-rows-row'}>
                {r.text || '·'}
                {(r.problem ?? r.note) && ` - ${r.problem ?? r.note}`}
              </li>
            ))}
          </ol>
        )}
        <button
          type="button"
          disabled={!fill}
          onClick={() => {
            if (!fill) return;
            onFill(fill.values);
            setText('');
            setOpen(false);
          }}
          data-testid="cue-rows-fill"
        >
          Fill this cue
        </button>
        <button type="button" onClick={() => downloadCsv(starterCsv(format, values), rowsFileName(graphicName, 'rows'))} data-testid="cue-rows-starter">
          ⬇ Starter rows
        </button>
      </LibMenu>
    </span>
  );
}

/** The source a connected path follows, when it is a source's (`sheet.<id>.…`). */
function sourceOf(show: Pick<Show, 'sources'>, path: string | undefined): ShowSource | null {
  const id = sourceIdOf(path);
  return (id && show.sources?.find((s) => s.id === id)) || null;
}

/**
 * A connected field this graphic no longer has (its template changed under it), flagged where the
 * graphic is edited, never redirected. The source's own health is the header's Data indicator's
 * (home/SourcesLine): it is the production's, whichever graphic is selected.
 */
function CueSourceMissing({ source, missing, onDisconnect }: { source: ShowSource; missing: string[]; onDisconnect: (fieldIds: string[]) => void }) {
  return (
    <div className="pd-source-line hint" data-testid={`cue-source-${source.id}`}>
      {missing.map((fieldId) => (
        <span key={fieldId} className="status-warn" data-testid="cue-source-missing">
          {fieldId.toUpperCase()} is connected to {sourceKindWord(source)}: {source.label}, but this graphic has no {fieldId.toUpperCase()}.{' '}
          <button type="button" onClick={() => onDisconnect([fieldId])} data-testid={`cue-disconnect-${fieldId}`}>
            Disconnect
          </button>
        </span>
      ))}
    </div>
  );
}

/** A connected field's mark: where it comes from, and stale after three missed reads. Short, as
 *  the mark beside a field label is clipped to its column. */
function CueConnectedMark({ source, store }: { source: ShowSource; store: SourceStatusStore }) {
  const status = useSyncExternalStore(store.subscribe, () => store.get(source.id));
  // A connector's provenance names its mapping too: the recipe its values are read through.
  const recipe = source.kind === 'external' ? (source.config as { mapping?: { v?: unknown } | null }).mapping : null;
  const how = externalReadOnly(source) ? ' · a later version, read-only' : recipe ? ` · mapping v${String(recipe.v)}` : '';
  return (
    <span className="pd-bound-mark" title={`Connected to ${sourceKindWord(source)}: ${source.label}${how}`} data-testid="cue-connected-mark" data-stale={status?.stale ? 'true' : undefined}>
      {status?.stale ? '⚠ stale · ' : '🔗 '}{sourceKindWord(source)}: {source.label}
    </span>
  );
}

/** The graphic's connected state beside Connect data… (#2185): which source it follows, when that
 *  was last read, and Disconnect, which hands every field it feeds back to the cue. */
function CueConnectedLine({ production, source, store, onDisconnect }: { production: string; source: ShowSource; store: SourceStatusStore; onDisconnect: () => void }) {
  const { status, now } = useSourceStatus(store, source.id);
  const fresh = !source.paused && status && (status.state === 'ok' || status.state === 'empty') && status.checkedAt !== null;
  const when = fresh ? `read ${ago(status.checkedAt!, now)}` : statusWords(source.paused, status, now, false);
  return (
    <span className="pd-connected-line hint" data-testid="cue-connected-line" data-stale={status?.stale ? 'true' : undefined}>
      <span className={sourceHasProblem(source.paused, status) ? 'status-warn' : undefined}>
        Connected to {source.kind === 'file' ? source.label : `${sourceKindWord(source)}: ${source.label}`} · {when}
      </span>{' '}
      {source.kind === 'file' && <FileAskButton production={production} source={source} status={status} store={store} />}{' '}
      <button type="button" className="link-inline" onClick={onDisconnect} data-testid="cue-connected-disconnect">
        Disconnect
      </button>
    </span>
  );
}

/** A tab or a feed read for the review: its link or address, rows, or the failure with its fix;
 *  or Another system, which has nothing to read: its paths are offered from the fields (C5); or a
 *  connector's JSON sample (E5.2), read for the review and never applied. */
type ConnectRead =
  | { link: SheetLink; rows: string[][]; noValue?: NoValueCell[]; blanks?: undefined }
  | { feed: string; rows: string[][] }
  /** `shape`: how a text file was read, which its rows do not tell. */
  | { file: LocalFile; shape?: SheetShape; rows: string[][]; noValue?: NoValueCell[]; blanks?: Cell[]; workbook?: WorkbookSheets }
  | { api: true }
  /** `file`: read from a file on this computer, not from an address. */
  | { json: string; sample: unknown; via?: 'agent' | 'hosted'; file?: LocalFile }
  /** `agent`: a new address only an agent may be able to read, offered for registration. */
  | { error: string; fix: string; agent?: string }
  /** A sheet that could not be read: another one of its workbook may be. */
  | { error: string; fix: string; agent?: undefined; file: LocalFile; workbook: WorkbookSheets };

/** A file on this computer as the review reads it: `sheet` as `parseXlsx` takes it. */
type LocalFile = { name: string; format: FileFormat; handle: FileHandleLike; sheet?: string | null };

/** What a new source on one sheet of several is called. */
const sheetLabel = (file: string, sheet: string) => `${file} (${sheet})`;

/** A connector sample is waited on in steps of this (control/connectorReview `readConnectorSample`). */
const waitMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The Connect review's content: the read, the proposal, repair and the one confirmation. */
function CueConnectReview({
  show,
  setShows,
  poolGraphic,
  descriptors,
  values,
  bound,
  store,
  fieldsOf,
  onPreview,
  onFill,
  onClose,
  onRefused,
}: {
  show: Show;
  setShows: (shows: Show[]) => void;
  poolGraphic: SavedGraphic;
  descriptors: FieldDescriptor[];
  /** What the cue shows now: the downloads start from it. */
  values: Record<string, string>;
  bound: Record<string, string>;
  store: SourceStatusStore;
  /** A pool graphic's fields as drawn (the page's lookup, shared with the reader). */
  fieldsOf: (graphic: string) => FieldDescriptor[] | null;
  onPreview: (values: Record<string, string> | null) => void;
  /** Copy what the read gives into this cue, connecting nothing (the cue keeps it). */
  onFill: (values: Record<string, string>) => void;
  onClose: () => void;
  onRefused: (text: string | null) => void;
}) {
  const [linkText, setLinkText] = useState('');
  const [reuse, setReuse] = useState<FieldShowSource | ConnectorSource | null>(null);
  /** A ticker (the lines adapter) also follows a news feed (data-sources C4). */
  const takesFeed = sheetShapeFor(poolGraphic) === 'lines';
  /** A Sheet tab, a connector, and for a ticker a feed, can fill fields; a YouTube source feeds
   *  Messages alone. */
  const fieldSources = (show.sources ?? []).filter(
    (s): s is FieldShowSource | ConnectorSource => s.kind === 'sheet' || s.kind === 'file' || s.kind === 'external' || (takesFeed && s.kind === 'feed'),
  );
  /** A list field's columns, by field, as the operator picked them (a connector's list). */
  const [columns, setColumns] = useState<Record<string, string[]>>({});
  /** A value's format as the operator picked it (null: as sent), by the value's leaf. */
  const [formats, setFormats] = useState<Record<string, RecipeFormat | null>>({});
  /** The same for the columns of a list, by field and the column's place. */
  const [columnFormats, setColumnFormats] = useState<Record<string, Record<number, RecipeFormat | null>>>({});
  const [read, setRead] = useState<ConnectRead | null>(null);
  const [reading, setReading] = useState(false);
  const [firstTab, setFirstTab] = useState(false);
  /** Whether NoaCG Bridge opens the file window, and whether it has it open now. */
  const [bridgeFiles, bridgeGone] = useBridgeFiles(true);
  const [bridgeOpen, setBridgeOpen] = useState(false);
  /** The workbook's sheet being read, until the review shows it. */
  const [sheetPicked, setSheetPicked] = useState<string | null>(null);
  /** The one-button Connect (#2185): read, and link at once when the proposal needs nothing from
   *  the operator; otherwise the review stays open on what needs a look. */
  const [auto, setAuto] = useState(false);
  const [autoHeld, setAutoHeld] = useState(false);
  const [label, setLabel] = useState('');
  const [choices, setChoices] = useState<Record<string, string | null>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** A new source's id, minted per read of a pasted link, so a second Connect is a second source. */
  const [sourceId, setSourceId] = useState('');
  /** Which read is current: an older answer, or one arriving after the review closed, is dropped. */
  const readNo = useRef(0);
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;

  const kind = reuse?.kind ?? (read && 'feed' in read ? 'feed' : read && 'file' in read ? 'file' : read && 'json' in read ? 'external' : 'sheet');
  // A feed is read only on a ticker, whose shape is `lines`.
  const fields = descriptors.filter((d) => d.kind !== 'image');
  const rows = read && 'rows' in read ? read.rows : null;
  const shape = reuse?.kind === 'sheet' || reuse?.kind === 'file' ? reuse.config.shape : ((read && 'shape' in read && read.shape) || sheetShapeFor(poolGraphic, rows, fields));
  const listFormat = graphicListFormat(poolGraphic);
  const id = reuse?.id ?? sourceId;
  const flaws = read && 'noValue' in read ? read : null;
  const content = rows ? sheetContent(shape, rows, flaws?.noValue, flaws?.blanks, listFormat?.cells) : null;
  /** A new workbook's sheets, to choose from. A linked one keeps its sheet: another is another source. */
  const sheets = !reuse && read && 'workbook' in read && read.workbook ? { file: read.file, workbook: read.workbook } : null;
  /** A text file with nothing in it offers its value all the same, an empty one. */
  const emptyText = Boolean(content && read && 'rows' in read && 'file' in read && read.file.format === 'text' && Object.values(content.leaves).every((v) => v.trim() === ''));
  const api = Boolean(read && 'api' in read);
  const json = read && 'json' in read ? read : null;
  const byKey = new Map(fields.map((d) => [d.key, d]));
  const refuses = (fieldId: string) => preparedMessageField(show, poolGraphic.name, fieldId);
  const holds = (fieldId: string, text: string) => fieldValue(byKey.get(fieldId)!, text) !== null;
  // A connector's sample is evaluated by the one shared evaluator, recipe and all, exactly as the
  // route will evaluate the provider's answers once the mapping is saved; nothing is applied.
  const reusedConnector = reuse?.kind === 'external' ? reuse : null;
  /** A source whose record holds a mapping: a connector, or a JSON file. */
  const reusedJson = reusedConnector ?? (reuse?.kind === 'file' && reuse.config.format === 'json' ? reuse : null);
  const jsonKind = json?.file ? 'file' : 'external';
  // Read by NoaCG (obs-scenes OS5a, R2, R12 to R14): offered for an address read the public way,
  // while the production's OBS scenes switch is on, or already set on the source; never for a source
  // a collection recipe reads. A new source starts on at 30 s; a reused one keeps what it holds.
  const storedEvery = reusedConnector?.config.read?.everyMs ?? null;
  const offersRead = Boolean(json && json.via === 'hosted' && (show.obsScenes || storedEvery !== null) && !collectionReads(show.collections, id));
  /** The operator's choice for this source (`text`: the seconds box as typed, until it loses focus). */
  const [readEvery, setReadEvery] = useState<{ for: string; ms: number | null; text?: string } | null>(null);
  const noacgEvery = !offersRead ? undefined : readEvery?.for === id ? readEvery.ms : reusedConnector ? storedEvery : JSON_DEFAULT_EVERY_MS;
  // A bracket (obs-scenes OS5b, B1, B2): offered only beside Read by NoaCG; the sample the review
  // offers and previews is then the adapter's shape, as each read will be.
  const [bracketSetting, setBracketSetting] = useState<{ for: string; adapter: BracketAdapter | null } | null>(null);
  const storedAdapter = reusedConnector?.config.adapter ?? null;
  const bracket = noacgEvery === undefined || noacgEvery === null ? null : bracketSetting?.for === id ? bracketSetting.adapter : storedAdapter;
  const reviewed = useMemo(() => {
    if (!json) return null;
    const read = bracket === null ? null : readSourceAdapter(bracket);
    if (!read || read.status !== 'ok') return { sample: json.sample as unknown, problem: read && read.status !== 'none' ? (read.status === 'invalid' ? read.error : 'a later version') : null };
    const r = bracketReviewSample(json.sample, read.adapter);
    return 'problem' in r ? { sample: {} as unknown, problem: r.problem } : { sample: r.sample as unknown, problem: null as string | null };
  }, [json, bracket]);
  const bracketProblem = bracket ? (reviewed?.problem ?? null) : null;
  // A connector's sample: its values and its lists, a list field matched against the lists.
  // A bracket's shape is deeper and wider than a plain answer: its matches are offered in full.
  const offers = useMemo(() => (reviewed ? jsonOffers(id, reviewed.sample, bracket ? BRACKET_OFFER_BOUNDS : {}, jsonKind) : null), [id, reviewed, bracket, jsonKind]);
  const adapters: Record<string, SourceListAdapter> = {};
  if (json) {
    for (const d of fields) {
      const { adapter, cells } = listFormatFor(poolGraphic, d.key) ?? {};
      // A board of names and figures also follows a text that holds all its lines, as it did before.
      const words = [d.key, d.label].map((w) => w.toLowerCase());
      if (cells && (!offers?.collections.length || offers.scalars.some((s) => s.path === bound[d.key] || s.sample.includes('|') || words.includes(s.label.toLowerCase())))) continue;
      if (adapter && adapter in LIST_CELLS) adapters[d.key] = adapter as SourceListAdapter;
    }
  }
  const offered = api ? apiOffers(show.bindings, poolGraphic.name, fields, values) : content ? offeredValues(id, shape, content, kind === 'feed' || kind === 'file' ? kind : 'sheet', poolGraphic) : offers ? offers.scalars : [];
  const sample = new Map(offered.map((o) => [o.path, o.sample]));
  const mapping: MappingRow[] = offers
    ? proposeConnector(fields, offers, bound, adapters, refuses, holds)
    : content || api
      ? proposeMapping(fields, offered, bound, refuses, holds)
      : [];
  // A bound leaf needs repair when the input the saved recipe reads for it is gone from the sample.
  // Only outputs this build reads: a malformed one stored past the review is not read here.
  const savedOutputs = reusedJson ? usableOutputs(reusedJson.config.mapping, reusedJson.id, reusedJson.config.configRevision).outputs : {};
  // A bracket's paths are made by its adapter, not found in the answer: none is "gone" from it.
  const repairs = offers && !bracket ? needsRepair(bound, id, offers, savedOutputs, jsonKind) : new Set<string>();
  /** What a row may pick: a list field the sample's lists, any other its values. */
  const optionsFor = (fieldId: string) => (offers && adapters[fieldId] ? offers.collections.map((c) => ({ path: c.path, label: c.label })) : offered);
  const chosen = (row: MappingRow): string | null => chosenPath(row, choices);
  const entries = mappingEntries(poolGraphic.name, mapping, choices);
  const matched = mapping.filter((r) => r.status !== 'refused' && chosen(r) !== null).length;
  // A field nothing matched needs attention until it follows something (a pick, or its own binding).
  const attention = mapping.filter(
    (r) => ((r.status === 'ambiguous' || r.status === 'unmatched') && chosen(r) === null) || (repairs.has(r.fieldId) && chosen(r) === r.current) || (r.current !== null && r.current !== r.path && r.path !== null),
  ).length;
  const users = [...new Set(sourcePaths(show.bindings, id).map((p) => p.graphic))].filter((g) => g !== poolGraphic.name);
  const usedBy = (show.cues ?? []).filter((c) => {
    const g = show.graphics.find((x) => x.id === c.sourceId);
    return g && (g.id === poolGraphic.id || users.includes(g.name));
  }).length;
  const removed = users.filter((g) => !show.graphics.some((x) => x.name === g));
  // A link that names no tab reads the first tab, which the operator confirms before connecting.
  const noTab = Boolean(read && 'link' in read && read.link.gid === null);
  // Fields that follow something else while this read offers them a value: each keeps what it follows
  // until the operator says otherwise, here for all of them at once.
  const elsewhere = mapping.filter((r) => r.status !== 'refused' && r.current !== null && r.path !== null && r.current !== r.path && chosen(r) === r.current);
  // A new tab whose review would connect nothing: Connect there closed the review and changed nothing.
  const nothing = Boolean(content) && !reuse && entries.length === 0;

  // The preview monitor shows the reviewed mapping on the real graphic while the review is open,
  // and nothing of it once the review closes, fails to read, or leaves with its graphic.
  // What each chosen path will write, by the reader's own rule: the bindings as this review would
  // leave them, every field on the path, one form for all of them (sheetSource `pathValue`).
  const proposed = { ...(show.bindings ?? {}), [poolGraphic.name]: { ...bound, ...Object.fromEntries(entries.map((e) => [e.fieldId, e.path ?? ''])) } };
  const drawn = (g: string) => (g === poolGraphic.name ? descriptors : fieldsOf(g));
  const jsonPrefix = `${sourcePrefix(id, jsonKind)}.`;
  const leafOf = (path: string) => path.slice(jsonPrefix.length);
  /** A leaf's own output: `constructor` is a leaf, never what every object inherits. */
  const outputAt = (outputs: Record<string, RecipeValue | RecipeList>, path: string) => {
    const leaf = leafOf(path);
    return Object.prototype.hasOwnProperty.call(outputs, leaf) ? outputs[leaf] : undefined;
  };
  // How each connected value is written (docs/work-specs/value-formats/spec.md). A bracket's values
  // have no formats, also where the review does not offer the bracket.
  const readSet = {
    // Not offered: whatever the source holds stays (R13).
    ...(noacgEvery === undefined ? {} : { read: noacgEvery === null ? null : { everyMs: jsonEveryMs(noacgEvery) } }),
    ...(bracketSetting?.for === id ? { adapter: bracketSetting.adapter } : {}),
  };
  const shaped = plannedRead(reusedConnector?.config ?? null, readSet).shaped;
  const { byLeaf: formatted, needsAsSent } = reviewFormats({
    rows:
      !json || shaped
        ? []
        : mapping.flatMap((row) => {
            const path = chosen(row);
            return row.status === 'refused' || path === null || adapters[row.fieldId] || !isSourcePath(id, path) ? [] : [{ field: byKey.get(row.fieldId)!, leaf: leafOf(path), current: row.current }];
          }),
    graphic: poolGraphic.name,
    prefix: jsonPrefix,
    before: show.bindings ?? {},
    after: proposed,
    templateOf: (graphic) => show.graphics.find((g) => g.name === graphic)?.template,
    fieldsOf: drawn,
    outputs: savedOutputs,
    sample: reviewed?.sample,
    picked: formats,
    zone: localTimeZone(),
  });
  /** A list field's columns, as the review leaves them. */
  const listed = new Map<string, { list: JsonCollection; columns: string[]; formats: ReviewedFormat[] }>();
  for (const row of offers ? mapping : []) {
    const path = chosen(row);
    const list = adapters[row.fieldId] && row.status !== 'refused' ? offers!.collections.find((c) => c.path === path) : undefined;
    if (!list || path === null) continue;
    const kept = outputAt(savedOutputs, path);
    const picked = columnsFor(list, adapters[row.fieldId], columns[row.fieldId], kept);
    const wasBound = sourcePaths(show.bindings, id).some((p) => p.path === path);
    const formats = shaped ? [] : reviewColumns({ columns: picked, from: list.from, stored: storedList(list, kept), wasBound, sample: reviewed!.sample, picked: columnFormats[row.fieldId], zone: localTimeZone() });
    listed.set(row.fieldId, { list, columns: picked, formats });
  }
  const planInput: Parameters<typeof connectorPlan>[0] | null = json
    ? {
        graphic: poolGraphic.name,
        bindings: show.bindings,
        source: {
          ...(reusedJson ? { ...reusedJson, label: label.trim() || reusedJson.label } : { id, label: label.trim() || (json.file ? json.json : poolGraphic.name), endpoint: json.json }),
          ...(json.file ? { file: fileChoice(json.file.name, 'json') } : {}),
        },
        rows: mapping,
        choices,
        collections: offers!.collections,
        adapters,
        columns,
        formats: formatsSet(formatted),
        columnFormats: Object.fromEntries([...listed].map(([fieldId, l]) => [fieldId, formatsSet(l.formats.entries())])),
        ...readSet,
      }
    : null;
  const plan = planInput ? connectorPlan(planInput) : null;
  /** The graphics an explicit replace of the unreadable saved mapping the save refused changes. */
  const replaces = plan && 'error' in plan && saveError === plan.error ? plan.replaces : undefined;
  const projection =
    plan && !('error' in plan)
      ? projectSource({ sourceId: id, kind: jsonKind, payload: reviewed!.sample, bindings: plan.bindings, fieldsOf: drawn, lists: plan.source.config.lists, mapping: plan.source.config.mapping, configRevision: plan.source.config.configRevision })
      : null;
  /** A field already showing this source's value whose output the review changes says that it airs
   *  at the source's next read, with no more pressed (docs/DATA_API.md). */
  const plannedOutputs = plan && !('error' in plan) ? (plan.source.config.mapping?.outputs ?? {}) : {};
  const changesOutput = (path: string) => JSON.stringify(outputAt(savedOutputs, path)) !== JSON.stringify(outputAt(plannedOutputs, path));
  const airsAtNextRead = (fieldId: string, path: string | null): boolean =>
    reusedJson !== null &&
    path !== null &&
    path === bound[fieldId] &&
    (values[fieldId] ?? '') !== '' &&
    changesOutput(path);
  /** The other graphics showing a value whose format this review changes. */
  const alsoChanges = (fieldId: string, path: string | null): string[] =>
    path !== null && [formatted.get(leafOf(path)), ...(listed.get(fieldId)?.formats ?? [])].some((f) => f?.sets) && changesOutput(path) ? [...new Set(sourcePaths(show.bindings, id).filter((p) => p.path === path && p.graphic !== poolGraphic.name).map((p) => p.graphic))] : [];
  const writes = (path: string): string | null =>
    projection ? (projection.writes[path] ?? null) : pathValue(connectedFields(proposed, path, drawn), sample.get(path) ?? '');
  /** Whether the read says anything for a path: a connector's whole sample, else its offered values. */
  const readable = (path: string) => projection !== null || sample.has(path);
  const previewValues: Record<string, string> = {};
  for (const row of mapping) {
    const path = chosen(row);
    // A refused pick is neither shown nor copied: the text there is not the value the field needs.
    const value = path !== null && row.status !== 'refused' && !needsAsSent.has(row.fieldId) && readable(path) ? writes(path) : null;
    if (value !== null) previewValues[row.fieldId] = value;
  }
  /** Something was read (or Another system chosen), so the review has a mapping to show. */
  const reviewing = Boolean(content || api || json);
  // What the cue holds now, as the rows to start a file or a Sheet from.
  const templateRows = () => (listFormat ? starterRows(listFormat, values) : dataSheetRows(scalarFields(poolGraphic, descriptors), values));
  const templateFile = listFormat ? 'rows' : 'data-template';
  const templateWord = listFormat ? 'Starter rows' : 'Data template';
  const previewKey = reviewing ? JSON.stringify(previewValues) : null;
  useEffect(() => {
    previewRef.current(previewKey === null ? null : (JSON.parse(previewKey) as Record<string, string>));
  }, [previewKey]);
  useEffect(() => () => previewRef.current(null), []);

  // Closing unmounts the review, which is its reset; a read still in flight then lands nowhere, and
  // a connector's wait on its agent stops asking.
  const jsonRead = useRef<AbortController | null>(null);
  const cancelRead = () => {
    readNo.current += 1;
    // A pending one-button Connect belongs to the read it started, never to the next one.
    setAuto(false);
    jsonRead.current?.abort();
  };
  useEffect(() => cancelRead, []);
  /** A new read: the last one cancelled and its review cleared; answers its number. */
  const beginRead = () => {
    cancelRead();
    setReading(true);
    setRead(null);
    setSaveError(null);
    setChoices({});
    setColumns({});
    setFormats({});
    setColumnFormats({});
    setFirstTab(false);
    setSheetPicked(null);
    setAutoHeld(false);
    return readNo.current;
  };
  const close = onClose;
  /** Read a tab, or a feed's headlines through NoaCG's feed route (control/feedSource.ts), for
   *  the review; an older read, or one arriving after the review closed, lands nowhere. */
  const readInto = async (go: () => Promise<SheetRead>, as: (rows: string[][], noValue?: NoValueCell[]) => ConnectRead) => {
    const no = beginRead();
    const answer = await go();
    if (no !== readNo.current) return;
    setReading(false);
    setRead(answer.ok ? as(answer.rows, answer.noValue) : { error: answer.error, fix: answer.fix });
  };
  const readTab = (link: SheetLink) =>
    readInto(() => readSheet((url, init) => fetch(url, init), link, AbortSignal.timeout(SHEET_TIMEOUT_MS)), (rows, noValue) => ({ link, rows, noValue }));
  const readFeed = (url: string) =>
    readInto(() => readFeedRoute((u, init) => fetch(u, init), url, AbortSignal.timeout(FEED_ROUTE_TIMEOUT_MS)), (rows) => ({ feed: url, rows }));
  /** Read a local file through its handle (control/fileSource.ts), for the review: the reader's own
   *  read, so the review shows exactly what the reader will write. */
  const readFile = async (file: LocalFile, no = beginRead(), as = shape) => {
    const readAs = (shape: SheetShape) => fileRead({ ...file, handle: async () => file.handle, shape, once: true }).read(AbortSignal.timeout(SHEET_TIMEOUT_MS));
    let answer = await readAs(as);
    // A new text file on a board of names and figures: its rows when it holds any, unless it is
    // named after a field.
    if (as === 'values' && listFormat?.cells && !reuse && file.format === 'text' && answer.ok && 'rows' in answer && /[\t|]/.test(answer.rows[1][1])) {
      const table = sheetShapeFor(poolGraphic, [[textFileLabel(file.name)]], fields);
      if (table !== as) answer = await readAs((as = table));
    }
    if (no !== readNo.current) return;
    setReading(false);
    setSheetPicked(null);
    // A field picked while another sheet was being read names what the last one held.
    setChoices({});
    const workbook = 'workbook' in answer ? answer.workbook : undefined;
    if (answer.ok && 'payload' in answer) setRead({ json: file.name, sample: answer.payload, file });
    else if (answer.ok) setRead({ file, ...(file.format === 'text' ? { shape: as } : {}), rows: answer.rows, noValue: answer.noValue, blanks: answer.blanks, workbook });
    else setRead({ error: answer.error, fix: answer.fix, ...(workbook ? { file, workbook } : {}) });
    // Two sheets of one workbook are two sources: each is named after its own.
    if (file.sheet === null && workbook && workbook.sheets.length > 1) setLabel((l) => (l === file.name ? sheetLabel(file.name, workbook.sheet) : l));
  };
  /** Another sheet of the workbook under review: what it shows stays until the new one is read. */
  const chooseSheet = ({ file, workbook }: { file: LocalFile; workbook: WorkbookSheets }, sheet: string) => {
    cancelRead();
    setReading(true);
    setSheetPicked(sheet);
    setLabel((l) => (l === sheetLabel(file.name, workbook.sheet) ? sheetLabel(file.name, sheet) : l));
    setSaveError(null);
    setChoices({});
    void readFile({ ...file, sheet }, readNo.current);
  };
  /** A linked file picked again from Use existing content: this browser's handle, with Chrome's
   *  permission asked on this click when a reload took it away. */
  const reuseFile = async (source: FileShowSource) => {
    const name = fileNameOf(source.config);
    const file = { production: show.id, id: source.id, config: source.config };
    // Any read still in flight lands nowhere: this pick's answer, or its refusal, is the one shown.
    cancelRead();
    // The last review goes now, so nothing read from another source is offered under this file
    // while Chrome asks.
    setRead(null);
    setChoices({});
    setColumns({});
    setFormats({});
    setColumnFormats({});
    setReading(true);
    // Another choice made while Chrome asks (a newer read) makes this one land nowhere.
    const no = readNo.current;
    const handle = await loadFileHandle(file);
    if (no !== readNo.current) return;
    setReading(false);
    if (!handle) {
      return setRead({
        error: `This computer has not chosen ${name}`,
        // The connected line's Choose the file… keeps this source and its connections; Local file… would make another.
        fix: bridgeFiles || canPickFiles() ? 'Use Choose the file… on the cue’s connected line, which keeps its connections.' : `Open this production ${whereFilesLink('start NoaCG Bridge,')} on the computer that has it.`,
      });
    }
    setReading(true);
    const allowed = await allowFile(file);
    if (no !== readNo.current) return;
    setReading(false);
    if (!allowed) return setRead({ error: `Chrome did not allow reading ${name}`, fix: 'Choose it again and press Allow.' });
    void readFile({ name, format: source.config.format, handle, sheet: source.config.sheet }, undefined, source.config.shape);
  };
  /** The file window NoaCG Bridge has open, and its choice until the source is connected: leaving the
   *  review closes the one and has the Bridge forget the other. */
  const bridgeWindow = useRef<AbortController | null>(null);
  const bridgeChoice = useRef<string | null>(null);
  const dropBridgeFile = () => {
    bridgeWindow.current?.abort();
    bridgeWindow.current = null;
    if (bridgeChoice.current) void forgetBridgeFile(show.id, bridgeChoice.current, true);
    bridgeChoice.current = null;
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => dropBridgeFile, []);
  /** Local file…: the file window (NoaCG Bridge's when it can, else Chrome's), then the one-button Connect on what it read (#2184). */
  const chooseFile = async () => {
    cancelRead();
    setReading(false);
    dropBridgeFile();
    const no = readNo.current;
    const newId = `s${uuid().replace(/-/g, '').slice(0, 10)}`;
    let picked: Awaited<ReturnType<typeof pickBridgeFile>>;
    if (bridgeFiles) {
      const leave = (bridgeWindow.current = new AbortController());
      setBridgeOpen(true);
      picked = await pickBridgeFile(show.id, newId, { leave: leave.signal });
      if (leave.signal.aborted) return;
      setBridgeOpen(false);
      if (picked && 'handle' in picked) bridgeChoice.current = newId;
      if (picked && 'error' in picked && picked.bridge === false) {
        bridgeGone();
        if (no !== readNo.current) return;
        return setRead({ error: picked.error, fix: canPickFiles() ? 'Press Local file… again to choose it in the browser.' : 'Start NoaCG Bridge, then try again.' });
      }
    } else picked = await pickFile();
    if (no !== readNo.current) return dropBridgeFile();
    if (!picked) return;
    if ('error' in picked) {
      const held = 'held' in picked && picked.held;
      return setRead({ error: picked.error, fix: held ? 'If it is open in Excel, close it there, connect it here, then open it again.' : 'Choose a .xlsx, .csv, .tsv, .txt or .json file.' });
    }
    setReuse(null);
    setLinkText('');
    setLabel(picked.handle.name);
    setSourceId(newId);
    const as = listFormat?.cells ? 'values' : sheetShapeFor(poolGraphic);
    void readFile({ name: picked.handle.name, format: picked.format, handle: picked.handle, sheet: null }, undefined, as);
    setAuto(true);
  };
  /** A connector's sample: through its agent when one holds the registered source of this
   *  published production, else the hosted fetcher for a public address. Never applied. */
  const readJson = async (endpoint: string, source: ConnectorSource | null) => {
    const no = beginRead();
    const stop = (jsonRead.current = new AbortController());
    const key = source ? await productionDataKey(show.id).catch(() => null) : null;
    const answer = await readConnectorSample({ fetcher: (u, init) => fetch(u, init), endpoint, key, sourceId: source?.id, agentOnly: source?.registered, wait: waitMs, now: Date.now, signal: stop.signal });
    if (no !== readNo.current) return;
    setReading(false);
    setRead(answer.ok ? { json: endpoint, sample: answer.sample, via: answer.via } : { error: answer.error, fix: answer.fix, ...(source === null ? { agent: agentAddress(endpoint) ?? undefined } : {}) });
  };
  /** Register an address only its agent can read, before any sample: the review stays open on it,
   *  so the agent's sample is read here once it runs. */
  const register = async (endpoint: string) => {
    const made = agentRegistration({ id: sourceId, label, endpoint, taken: (show.sources ?? []).map((s) => s.id) });
    if ('error' in made) return setSaveError(made.error);
    if (!(await land(() => connectConnectorSource(show.id, made.source, [], null)))) return;
    setReuse(made.source);
    setLabel(made.source.label);
    setLinkText('');
    setRead(null);
  };
  const removeRegistered = async (source: ConnectorSource) => {
    if (await land(() => removeRegisteredSource(show.id, source.id))) close();
  };
  /** Connect: one write, and the review closes only once storage has agreed to it, so a
   *  refused save leaves the review here to try again (components AGENTS.md, the save rule). */
  const confirm = async () => {
    if (!read || 'error' in read || saving) return;
    if ('api' in read) return finish(() => connectApiFields(show.id, entries), null);
    if ('json' in read) return connectJson(plan);
    if (id === '') return;
    const picked = 'file' in read ? fileChoice(read.file.name, read.file.format, read.workbook?.sheet) : null;
    const undo = picked && 'file' in read ? await linkFile(picked, read.file.handle) : null;
    const source: ShowSource =
      reuse ??
      ('feed' in read
        ? { id, kind: 'feed', label: label.trim() || poolGraphic.name, config: { url: read.feed } }
        : 'file' in read
          ? { id, kind: 'file', label: label.trim() || read.file.name, config: { ...picked!, shape } }
          : {
            id,
            kind: 'sheet',
            label: label.trim() || poolGraphic.name,
            config: { sheetId: read.link.sheetId, gid: read.link.gid, ...(read.link.published ? { published: true } : {}), shape },
          });
    const connected = await finish(() => {
      const result = connectShowSource(show.id, source, entries);
      const renamed = !result.error && reuse && label.trim() && label.trim() !== reuse.label;
      return renamed ? { ...result, shows: renameShowSource(show.id, reuse.id, label) } : result;
    }, source.id);
    if (!connected) undo?.();
  };
  /** A new file's handle is kept in this browser before its source is written, so the reader finds it at
   *  its first read. From here on closing the review leaves the file linked: the write may already have
   *  landed. What it answers is for a write that did not. */
  const linkFile = async (config: FileChoice, handle: FileHandleLike): Promise<() => void> => {
    const choice = bridgeChoice.current === id ? id : null;
    if (choice) bridgeChoice.current = null;
    if (!reuse) await saveFileHandle({ production: show.id, id, config }, handle);
    return () => {
      if (choice) bridgeChoice.current = choice;
    };
  };
  /** The one write of a connector, or of a JSON file. Replace the saved mapping passes the replacing plan (#2916). */
  const connectJson = async (made: ReturnType<typeof connectorPlan> | null) => {
    if (!made || 'error' in made) return setSaveError(made?.error ?? 'Nothing to connect.');
    if (needsAsSent.size > 0) return setSaveError(`${[...needsAsSent].map((f) => byKey.get(f)!.label).join(', ')} needs the value as sent, and it has a format other fields use. Pick another value.`);
    if (bracketProblem) return setSaveError(`The bracket cannot be read: ${bracketProblem}.`);
    const { source } = made;
    const undo = source.kind === 'file' && json?.file ? await linkFile(source.config, json.file.handle) : null;
    if (!(await finish(() => connectConnectorSource(show.id, source, made.entries, made.fence), undo ? id : null))) undo?.();
  };
  /** One write, and its result once storage has agreed to it; a refusal is said in the review. */
  const land = async <T extends { shows: Show[]; error: string | null }>(write: () => T): Promise<T | null> => {
    const result = keptWrite(write);
    if (result.error) {
      setSaveError(result.error);
      return null;
    }
    setShows(result.shows);
    setSaving(true);
    const failure = await result.kept;
    setSaving(false);
    setSaveError(failure ? `Not saved: ${failure}` : null);
    return failure ? null : result;
  };
  /** The one write's outcome: the review closes only once storage has agreed to it. */
  const finish = async (write: () => { shows: Show[]; error: string | null; refused: { fieldId: string }[] }, sourceToRead: string | null): Promise<boolean> => {
    const result = await land(write);
    if (!result) return false;
    const fields = result.refused.map((r) => r.fieldId.toUpperCase()).join(', ');
    onRefused(
      result.refused.length === 0
        ? null
        : // Refused because its own code still reads a Sheet (C6): the gate normally stops this
          // first, but a copy that changed while the review was open lands here.
          ownSheetGraphics(result.shows.find((x) => x.id === show.id) ?? show, loadGraphics()).has(poolGraphic.name)
          ? `${fields} not connected: ${poolGraphic.name} still reads a Sheet in its own code. Open Connect data… again.`
          : `${fields} not connected: prepared messages use it. Add a separate card for messages.`,
    );
    if (sourceToRead) store.poke(sourceToRead);
    close();
    return true;
  };
  // The one-button Connect lands here once its read is in: a Sheet or a feed that matched at least
  // one field, with no field torn between two matches or already following something else and no
  // row it could not use, is linked at once. A field the read has nothing for stays the cue's own,
  // as in the review (a link naming no tab reads its first tab). Anything else stays open on the
  // review, as Check matches first leaves it. So does a workbook with several sheets: which one is asked.
  const torn = mapping.filter((r) => (r.status === 'ambiguous' && chosen(r) === null) || (r.current !== null && r.current !== r.path && r.path !== null)).length;
  // A field already following something else counts as matched; the link needs a match to THIS read.
  const matchesRead = id !== '' && mapping.some((r) => r.status !== 'refused' && isSourcePath(id, chosen(r) ?? ''));
  // A list's warnings sit on its preview rows (a missing header row, a short row), a values tab's in
  // `problems`: either holds the review open.
  const clean = Boolean(content) && matchesRead && !emptyText && !(sheets && sheets.workbook.sheets.length > 1) && torn === 0 && content!.problems.length === 0 && content!.preview.every((r) => !r.problem);
  useEffect(() => {
    if (!auto || reading || !read) return;
    setAuto(false);
    if (clean && !saving) void confirm();
    else if (!('error' in read)) setAutoHeld(true);
    // confirm reads this render's review, which is the one the read just produced.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, reading, read, clean]);
  /** Start a read of what the box says: a Sheet tab, a feed on a ticker, else a JSON address. */
  const startRead = (link: boolean) => {
    const nameNew = () => {
      setLabel((l) => l || poolGraphic.name);
      setSourceId(`s${uuid().replace(/-/g, '').slice(0, 10)}`);
    };
    const start = (go: () => Promise<void>) => {
      nameNew();
      // After go(): its read cancels the last one, which clears any earlier intent first.
      void go();
      setAuto(link);
    };
    const sheet = parseSheetLink(linkText);
    if (!('error' in sheet)) return start(() => readTab(sheet.link));
    if (/docs\.google\.com/.test(linkText)) return setRead({ error: sheet.error, fix: 'Copy the link from the Sheet’s Share button.' });
    // Not a Sheet: on a ticker, any other web address is read as a news feed; on any other
    // graphic, as a JSON endpoint (a new connector), its sample read by the hosted fetcher.
    const address = normalizeFeedAddress(linkText);
    // Another port is never read by the hosted fetcher, but an agent may read it.
    const agent = takesFeed || !('error' in address) ? null : agentAddress(linkText);
    if (agent) {
      cancelRead();
      nameNew();
      return setRead({ error: 'NoaCG cannot read this address', fix: 'Only an agent on your network can.', agent });
    }
    if ('error' in address) return setRead({ error: address.error.replace(/\.$/, '').replace('feed', 'web'), fix: takesFeed ? 'Copy the feed’s address from its site.' : 'Copy the address from the provider.' });
    start(() => (takesFeed ? readFeed(address.url) : readJson(address.url, null)));
  };

  /** A registered source nothing reads can go, whether or not its agent answers. */
  const removeButton = reusedConnector && canRemoveRegistered(show, reusedConnector) && (
    <button type="button" disabled={saving} onClick={() => void removeRegistered(reusedConnector)} data-testid="cue-connect-unregister">
      Remove
    </button>
  );

  return (
    <>
      <p className="hint">
        {takesFeed
          ? 'Paste a Google Sheet tab’s link (Share, then “Anyone with the link”) or a news feed’s address.'
          : 'Paste a Google Sheet tab’s link (Share, then “Anyone with the link”) or an address that answers JSON.'}
      </p>
      <div className="row pd-connect-link">
        <input
          className="grow"
          value={linkText}
          placeholder={takesFeed ? 'https://docs.google.com/spreadsheets/d/… or https://…/feed.xml' : 'https://docs.google.com/spreadsheets/d/… or https://…'}
          aria-label={takesFeed ? 'Sheet link or feed address' : 'Sheet link or JSON address'}
          onChange={(e) => {
            // A changed link is a new tab: the last read, its review and any read in flight go,
            // so Connect needs a fresh read of what the box now says.
            cancelRead();
            setLinkText(e.target.value);
            setSaveError(null);
            setReuse(null);
            setRead(null);
            setReading(false);
            setChoices({});
            setSourceId('');
          }}
          data-testid="cue-connect-link"
        />
        <button
          type="button"
          className="primary"
          disabled={reading || saving || linkText.trim() === ''}
          onClick={() => startRead(true)}
          data-testid="cue-connect-go"
        >
          {reading && auto ? 'Connecting…' : 'Connect'}
        </button>
        <button type="button" className="link-inline" disabled={reading || saving || linkText.trim() === ''} onClick={() => startRead(false)} data-testid="cue-connect-read">
          {reading && !auto ? 'Reading…' : 'Check matches first'}
        </button>
      </div>
      {fieldSources.length > 0 && (
        <select
          value={reuse?.id ?? ''}
          onChange={(e) => {
            const source = fieldSources.find((s) => s.id === e.target.value) ?? null;
            setReuse(source);
            setLabel(source?.label ?? '');
            setLinkText('');
            if (source?.kind === 'external') void readJson(source.config.endpoint, source);
            else if (source?.kind === 'feed') void readFeed(source.config.url);
            else if (source?.kind === 'file') void reuseFile(source);
            else if (source) void readTab({ sheetId: source.config.sheetId, gid: source.config.gid, published: source.config.published });
            else {
              cancelRead();
              setReading(false);
              setRead(null);
            }
          }}
          aria-label="Use existing content"
          data-testid="cue-connect-reuse"
        >
          <option value="">Use existing content…</option>
          {fieldSources.map((s) => (
            // A connector a later version set up is read-only here: kept as it is, never edited.
            <option key={s.id} value={s.id} disabled={externalReadOnly(s)}>
              {sourceKindWord(s)}: {s.label}
            </option>
          ))}
        </select>
      )}
      {/* A file on this computer (#2184): Chrome reads it while the page is open.
          Firefox and Safari have no way to keep a file linked, so they say what does. */}
      {!read && !reading && !reuse && linkText.trim() === '' && (bridgeFiles !== null || canPickFiles()) && (
        <div className="pd-connect-other" data-testid="cue-connect-file">
          {bridgeFiles || canPickFiles() ? (
            <>
              <p className="hint">
                Or link a file on this computer: Excel, CSV, text or JSON. It is read again each time it is saved. In Excel, turn AutoSave off and
                press {COMMAND}S: AutoSave can take minutes, and changes made in Excel for the web may not arrive.
              </p>
              <button type="button" disabled={saving || bridgeOpen} onClick={() => void chooseFile()} data-testid="cue-connect-file-pick">
                Local file…
              </button>
              {bridgeOpen && <p className="hint" data-testid="cue-connect-bridge-window">Choose the file in the window NoaCG Bridge opened.</p>}
            </>
          ) : (
            <p className="hint" data-testid="cue-connect-file-unsupported">
              To link an Excel, CSV, text or JSON file on this computer, open NoaCG {whereFilesLink('connect NoaCG Bridge')}.
            </p>
          )}
        </div>
      )}
      {/* Another system writes this graphic's fields through the data key (C5): nothing to
          read, every field offered its own path, reviewed and confirmed once like a Sheet. A
          separate choice, gone once a link is typed or read, so connecting a Sheet can never end
          wired to it (#2185). */}
      {!read && !reading && !reuse && linkText.trim() === '' && (
        <div className="pd-connect-other" data-testid="cue-connect-other">
          <p className="hint">Or let another program, such as scoring software, write these fields.</p>
          <button
            type="button"
            onClick={() => {
              cancelRead();
              setReading(false);
              setReuse(null);
              setChoices({});
              setRead({ api: true });
            }}
            data-testid="cue-connect-api"
          >
            Another system…
          </button>
        </div>
      )}
      {sheets && sheets.workbook.sheets.length > 1 && (
        <label className="pd-field">
          <span>Sheet</span>
          <select value={sheetPicked ?? sheets.workbook.sheet} disabled={saving} onChange={(e) => chooseSheet(sheets, e.target.value)} data-testid="cue-connect-sheet">
            {sheets.workbook.sheets.map((s) => (
              // The value is given: the text alone would lose a name's extra spaces.
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      )}
      {read && 'error' in read && (
        <p className="status-warn" data-testid="cue-connect-error">
          {read.error}. {read.fix}
        </p>
      )}
      {/* An address only its agent can read (#1734): registered here with no sample, since an agent
          can claim only a source the production lists; its sample is then read below. */}
      {read && 'error' in read && read.agent && (
        <div className="pd-connect-other" data-testid="cue-connect-agent">
          <p className="hint">Read by your own agent? Register it here first.</p>
          <label className="pd-field">
            <span>Name</span>
            <input value={label} onChange={(e) => setLabel(e.target.value)} data-testid="cue-connect-agent-label" />
          </label>
          <label className="pd-field">
            <span>Source id</span>
            <input
              value={sourceId}
              spellCheck={false}
              onChange={(e) => {
                setSourceId(e.target.value);
                setSaveError(null);
              }}
              data-testid="cue-connect-agent-id"
            />
          </label>
          <button type="button" className="primary" disabled={saving || sourceId.trim() === ''} onClick={() => void register(read.agent!)} data-testid="cue-connect-register">
            Register
          </button>
        </div>
      )}
      {reusedConnector?.registered && !json && !reading && (
        <div className="pd-connect-other" data-testid="cue-connect-registered">
          <p className="hint">
            {reusedConnector.label} is registered. Its agent’s configuration needs sourceId <code>{reusedConnector.id}</code> and configRevision{' '}
            <code>{reusedConnector.config.configRevision}</code>.
          </p>
          <div className="row">
            <button type="button" className="primary" disabled={saving} onClick={() => void readJson(reusedConnector.config.endpoint, reusedConnector)} data-testid="cue-connect-read-agent">
              Read its data
            </button>
            {removeButton}
          </div>
        </div>
      )}
      {autoHeld && reviewing && !api && (
        <p className="hint" data-testid="cue-connect-held">
          {sheets && sheets.workbook.sheets.length > 1 ? 'Choose the sheet and check the matches, then Connect.' : 'Check the matches below, then Connect.'}
        </p>
      )}
      {api && (
        <p className="hint" data-testid="cue-connect-api-note">
          Another system fills these fields by writing their paths with the production’s data key. Data, Another system has the
          address, the key and an example.
        </p>
      )}
      {!reviewing && saveError && (
        <p className="status-warn" data-testid="cue-connect-save-error">
          {saveError}
        </p>
      )}
      {reviewing && (
        <>
          {content && read && 'link' in read && !mapping.some((r) => r.candidates.length > 0) && (
            <p className="status-warn" data-testid="cue-connect-wrong-tab">
              Nothing in this tab has the name of a field here. In the Sheet, open the tab with the values and copy its address.
            </p>
          )}
          {content && noTab && (
            <label className="hint" data-testid="cue-connect-first-tab">
              <input type="checkbox" checked={firstTab} onChange={(e) => setFirstTab(e.target.checked)} /> The link names no tab,
              so this is its first tab. Use it?
            </label>
          )}
          {(content || json) && (
          <label className="pd-field">
            <span>Name</span>
            <input value={label} onChange={(e) => setLabel(e.target.value)} data-testid="cue-connect-label" />
          </label>
          )}
          {noacgEvery !== undefined && (
            <label className="pd-field" data-testid="cue-connect-read-by-noacg">
              <span>
                <input
                  type="checkbox"
                  checked={noacgEvery !== null}
                  onChange={(e) => {
                    setReadEvery({ for: id, ms: e.target.checked ? (storedEvery ?? JSON_DEFAULT_EVERY_MS) : null });
                    // The bracket's shape comes and goes with Read by NoaCG (B2): picks made against
                    // one shape never carry over to the other.
                    if (bracket || storedAdapter || bracketSetting?.adapter) setChoices({});
                  }}
                  data-testid="cue-connect-read-on"
                />{' '}
                Read by NoaCG every
              </span>
              <span className="row">
                <input
                  type="number"
                  min={10}
                  max={3600}
                  step={1}
                  disabled={noacgEvery === null}
                  value={readEvery?.for === id && readEvery.text !== undefined ? readEvery.text : String(jsonEveryMs(noacgEvery ?? JSON_DEFAULT_EVERY_MS) / 1000)}
                  onChange={(e) => {
                    // The box keeps what is typed (an empty box too); a number in it is the interval.
                    const text = e.target.value;
                    const seconds = Number(text);
                    const ms = text.trim() !== '' && Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : (noacgEvery ?? JSON_DEFAULT_EVERY_MS);
                    setReadEvery({ for: id, ms, text });
                  }}
                  // Leaving it shows what is saved: 10 s at least and an hour at most.
                  onBlur={() => setReadEvery((r) => (r && r.for === id ? { for: id, ms: r.ms } : r))}
                  aria-label="Seconds between reads"
                  data-testid="cue-connect-read-every"
                />{' '}
                s
              </span>
            </label>
          )}
          {noacgEvery !== undefined && noacgEvery !== null && json && (
            <BracketSetting
              sample={json.sample}
              adapter={bracket}
              problem={bracketProblem}
              onChange={(adapter) => {
                setBracketSetting({ for: id, adapter });
                setChoices({});
              }}
            />
          )}
          {content && content.preview.length > 0 && (
            <ol className="hint" data-testid="cue-connect-preview">
              {content.preview.slice(0, 12).map((r, i) => (
                <li key={i} className={r.problem ? 'status-warn' : undefined}>
                  {r.text || '·'}
                  {(r.problem ?? r.note) && ` - ${r.problem ?? r.note}`}
                </li>
              ))}
            </ol>
          )}
          {(content?.empty || emptyText) && (
            <p className="hint" data-testid="cue-connect-empty">
              {kind === 'feed' ? 'The feed has no headlines' : kind === 'file' ? 'The file is empty' : 'The tab is empty'}: connected, it clears the field.
            </p>
          )}
          {content?.problems.map((p) => (
            <p key={p} className="status-warn">{p}</p>
          ))}
          <table className="hint pd-connect-map" data-testid="cue-connect-map">
            <tbody>
              {mapping.map((row) => {
                // A list field reading one of the sample's lists picks its columns on a line of its own.
                const path = chosen(row);
                const written = path === null ? undefined : formatted.get(leafOf(path));
                const also = alsoChanges(row.fieldId, path);
                const list = listed.get(row.fieldId);
                const options = optionsFor(row.fieldId);
                const problem = projection && path !== null ? projection.problems[leafOf(path)] : undefined;
                const value = path !== null && readable(path) ? writes(path) : undefined;
                return [
                <tr key={row.fieldId} data-testid={`cue-connect-row-${row.fieldId}`} data-status={row.status}>
                  <td>{row.fieldId.toUpperCase()} · {row.label}</td>
                  <td>
                    {row.status === 'refused' ? (
                      <span className="status-warn">used by prepared messages</span>
                    ) : (
                      <select
                        value={path ?? ''}
                        onChange={(e) => {
                          setChoices((c) => ({ ...c, [row.fieldId]: e.target.value || null }));
                          // Columns picked for one list mean nothing for another.
                          setColumns(({ [row.fieldId]: _dropped, ...rest }) => rest);
                          setColumnFormats(({ [row.fieldId]: _dropped, ...rest }) => rest);
                        }}
                        aria-label={`${row.label} follows`}
                        data-testid={`cue-connect-pick-${row.fieldId}`}
                      >
                        <option value="">Not connected</option>
                        {row.current !== null && !options.some((o) => o.path === row.current) && (
                          <option value={row.current}>Keep: {pathWords(row.current)}</option>
                        )}
                        {options.map((o) => (
                          <option key={o.path} value={o.path}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    )}
                    <span className="muted pd-connect-note">
                      {repairs.has(row.fieldId) && path === row.current ? (
                        <span className="status-warn" data-testid={`cue-connect-repair-${row.fieldId}`}>not in the sample: pick another</span>
                      ) : problem ? (
                        <span className="status-warn">{problem}</span>
                      ) : row.status === 'ambiguous'
                        ? 'several match: pick one'
                        : row.current !== null && row.path !== null && row.current !== row.path && path === row.current
                          ? 'connected elsewhere: pick to replace'
                          : value === null
                            ? projection ? 'no value in the sample' : 'its other fields need it in another form: it would hold'
                            : value !== undefined
                            ? value.split('\n')[0]
                            : row.status === 'unmatched'
                              ? 'no match'
                              : ''}
                      {needsAsSent.has(row.fieldId) && <span className="status-warn" data-testid={`cue-connect-as-sent-${row.fieldId}`}> · needs the value as sent: pick another</span>}
                      {also.length > 0 && (
                        <span className="status-warn" data-testid={`cue-connect-also-${row.fieldId}`}> · also changes {also.join(', ')}</span>
                      )}
                      {(also.length > 0 || airsAtNextRead(row.fieldId, path)) && (
                        <span className="status-warn" data-testid={`cue-connect-next-change-${row.fieldId}`}> · on air at the next read</span>
                      )}
                    </span>
                    {path !== null && written?.offered && (
                      <ValueFormat
                        fieldId={row.fieldId}
                        label={row.label}
                        value={written.value}
                        format={written.format}
                        saved={written.saved}
                        onPick={(format) => setFormats((f) => ({ ...f, [leafOf(path)]: format }))}
                      />
                    )}
                  </td>
                </tr>,
                list && (
                  <tr key={`${row.fieldId}-columns`}>
                    <td />
                    <td>
                      <ConnectorColumns
                        fieldId={row.fieldId}
                        label={row.label}
                        keys={list.list.keys}
                        picked={list.columns}
                        formats={list.formats}
                        onPick={(next, at) => {
                          setColumns((c) => ({ ...c, [row.fieldId]: next }));
                          // A format picked for one key means nothing for another.
                          setColumnFormats((f) => ({ ...f, [row.fieldId]: Object.fromEntries(Object.entries(f[row.fieldId] ?? {}).filter(([i]) => Number(i) !== at)) }));
                        }}
                        onFormat={(at, format) => setColumnFormats((f) => ({ ...f, [row.fieldId]: { ...f[row.fieldId], [at]: format } }))}
                      />
                    </td>
                  </tr>
                ),
                ];
              })}
            </tbody>
          </table>
          {elsewhere.length > 0 && (
            <p className="hint" data-testid="cue-connect-elsewhere">
              {elsewhere.length === 1 ? '1 field follows' : `${elsewhere.length} fields follow`} something else and {elsewhere.length === 1 ? 'keeps' : 'keep'} it.{' '}
              <button type="button" onClick={() => setChoices((c) => ({ ...c, ...Object.fromEntries(elsewhere.map((r) => [r.fieldId, r.path])) }))} data-testid="cue-connect-replace-all">
                Follow this instead
              </button>
            </p>
          )}
          <p className="hint" data-testid="cue-connect-summary">
            {matched} connected · {attention} need{attention === 1 ? 's' : ''} attention · Used by {usedBy} cue{usedBy === 1 ? '' : 's'}
            {removed.length > 0 && <span className="status-warn" data-testid="cue-connect-removed"> · {removed.join(', ')} no longer in this production</span>}
          </p>
          {/* Above the buttons: they do not wrap, so a refusal beside them would be squeezed. */}
          {saveError && (
            <p className="status-warn" data-testid="cue-connect-save-error">
              {saveError}
              {replaces && replaces.length > 0 && <> Replacing it changes how {replaces.length === 1 ? `${replaces[0]} reads` : `${replaces.slice(0, -1).join(', ')} and ${replaces[replaces.length - 1]} read`} this {json?.file ? 'file' : 'connector'}.</>}
            </p>
          )}
          {replaces && planInput && (
            <button type="button" disabled={saving} onClick={() => void connectJson(connectorPlan({ ...planInput, replace: true }))} data-testid="cue-connect-replace">
              Replace the saved mapping
            </button>
          )}
          <div className="row">
            <button type="button" className="primary" disabled={(noTab && !firstTab) || nothing || saving || reading} onClick={() => void confirm()} data-testid="cue-connect-confirm">
              {api ? 'Connect to another system' : 'Connect'}
            </button>
            {/* Fill copies what the read gives into this cue and connects nothing: the cue keeps
                it whatever the source does next. */}
            {!api && (
              <button
                type="button"
                disabled={Object.keys(previewValues).length === 0 || reading}
                onClick={() => {
                  onFill(previewValues);
                  close();
                }}
                title="Copies today’s values into this cue. Later changes do not reach it."
                data-testid="cue-connect-fill"
              >
                Copy values once
              </button>
            )}
            <button type="button" onClick={close} data-testid="cue-connect-cancel">
              Cancel
            </button>
            {removeButton}
          </div>
        </>
      )}
      {!reviewing && (
        <div className="row">
          <button type="button" onClick={() => void downloadXlsx(templateRows(), listFormat ? new Set() : numberCells(scalarFields(poolGraphic, descriptors)), rowsFileName(poolGraphic.name, templateFile, 'xlsx'))} data-testid="cue-connect-template-xlsx">
            ⬇ {templateWord} (Excel)
          </button>
          <button
            type="button"
            onClick={() => {
              const [head, ...rows] = templateRows();
              downloadCsv(head ? serializeCsv(head, rows) : '', rowsFileName(poolGraphic.name, templateFile));
            }}
            data-testid="cue-connect-template"
          >
            ⬇ {templateWord} (CSV)
          </button>
        </div>
      )}
    </>
  );
}

/** A connected path in the review's own words: the keys after its source, as the offers name
 *  them ("guest name", never `external.<id>.guest.name`). */
function pathWords(path: string): string {
  const keys = path.split('.');
  const from = SOURCE_KIND.test(keys[0]) ? 2 : isApiPath(path) ? 1 : 0;
  return keys.slice(from).join(' ').replace(/[_-]+/g, ' ').trim() || path;
}
const SOURCE_KIND = /^(sheet|feed|file|external)$/;

/** How a connected number or time is written: the value itself in each format, then a number's
 *  decimals or a time's zone. */
function ValueFormat({
  fieldId,
  label,
  value,
  format,
  saved,
  onPick,
}: {
  fieldId: string;
  label: string;
  value: JsonValue | undefined;
  format: RecipeFormat | undefined;
  /** The one the source holds, which stays a choice whatever is picked. */
  saved: RecipeFormat | undefined;
  onPick: (format: RecipeFormat | null) => void;
}) {
  const zone = localTimeZone();
  const choices = formatChoices({ value, current: format, saved, locale: formatLocale(navigator.language), zone });
  const zones = timeZones(zone, ...(format?.kind === 'date' ? [format.timeZone] : []));
  const groups = [...new Set(choices.map((c) => c.group))];
  return (
    <span className="pd-connect-columns">
      <select
        value={format ? choices.findIndex((c) => c.format === format) : ''}
        onChange={(e) => onPick(e.target.value === '' ? null : choices[Number(e.target.value)].format)}
        aria-label={`${label} format`}
        data-testid={`cue-connect-format-${fieldId}`}
      >
        <option value="">As sent</option>
        {groups.map((group) => (
          <optgroup key={group} label={group}>
            {choices.map((c, i) => c.group === group && <option key={i} value={i}>{c.label}</option>)}
          </optgroup>
        ))}
      </select>
      {format?.kind === 'number' && (
        <select value={format.decimals} onChange={(e) => onPick({ ...format, decimals: Number(e.target.value) })} aria-label={`${label} decimals`} data-testid={`cue-connect-decimals-${fieldId}`}>
          {Array.from({ length: MAX_DECIMALS + 1 }, (_, n) => n).map((n) => <option key={n} value={n}>{n === 1 ? '1 decimal' : `${n} decimals`}</option>)}
        </select>
      )}
      {format?.kind === 'date' && (
        <select value={format.timeZone} onChange={(e) => onPick({ ...format, timeZone: e.target.value })} aria-label={`${label} time zone`} data-testid={`cue-connect-zone-${fieldId}`}>
          {zones.map((z) => <option key={z} value={z}>{z}</option>)}
        </select>
      )}
    </span>
  );
}

/** A connector list's columns: one pick per cell a row of the list carries, from the records' keys. */
function ConnectorColumns({
  fieldId,
  label,
  keys,
  picked,
  formats,
  onPick,
  onFormat,
}: {
  fieldId: string;
  label: string;
  /** The records' keys a column can read. */
  keys: string[];
  picked: string[];
  /** How each column is written, in the same order. */
  formats: ReviewedFormat[];
  onPick: (columns: string[], at: number) => void;
  onFormat: (at: number, format: RecipeFormat | null) => void;
}) {
  return (
    <span className="pd-connect-columns" data-testid={`cue-connect-columns-${fieldId}`}>
      {picked.map((key, i) => {
        const written: ReviewedFormat | undefined = formats[i];
        return (
          <Fragment key={i}>
            <select
              value={key}
              aria-label={`Column ${i + 1}`}
              onChange={(e) => onPick(picked.map((k, j) => (j === i ? e.target.value : k)), i)}
              data-testid={`cue-connect-column-${fieldId}-${i}`}
            >
              {keys.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
            {written?.offered && (
              <ValueFormat fieldId={`${fieldId}-${i}`} label={`${label} column ${i + 1}`} value={written.value} format={written.format} saved={written.saved} onPick={(format) => onFormat(i, format)} />
            )}
          </Fragment>
        );
      })}
    </span>
  );
}

/**
 * "CONNECT DATA…" (data-sources C1b; sheet AC-1, AC-2): the graphic-level action. Choose a Google
 * Sheet tab or reuse a source, see the tab's rows and every field's proposed connection on the
 * real graphic (the PREVIEW monitor shows them), repair what needs attention, and confirm ONCE:
 * the source and the reviewed mapping are one write through the shared binding path, prepared
 * message fields refused. Cancel writes nothing. A graphic whose own code already reads a Sheet
 * offers the explicit migration first (C6, `CueOwnReader`), so no field ever has two readers. The
 * review (CueConnectReview) exists only while open, so a closed menu costs the editor nothing.
 */
function CueConnectData({ ownReader, fed, onDisconnect, ...props }: Omit<Parameters<typeof CueConnectReview>[0], 'onClose' | 'onRefused'> & { ownReader: OwnReader; fed: ShowSource[]; onDisconnect: (source: ShowSource) => void }) {
  const [open, setOpen] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const close = () => setOpen(false);
  return (
    <span className="lib-menu-host pd-connect-host">
      {/* The head's compact button, as the switch beside it: the head keeps its height. */}
      {fed.map((source) => (
        <CueConnectedLine key={source.id} production={props.show.id} source={source} store={props.store} onDisconnect={() => {
            // The review, if open, was made for the bindings this changes.
            close();
            onDisconnect(source);
          }} />
      ))}
      <button type="button" className="pd-editor-switch" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="cue-connect">
        {fed.length > 0 ? 'Change…' : 'Connect data…'}
      </button>
      {refusal && (
        <span className="status-warn" data-testid="cue-connect-refused"> {refusal}</span>
      )}
      <LibMenu open={open} onClose={close} testid="cue-connect-menu" role="dialog">
        {open &&
          (ownReader.gate === 'none' ? (
            <CueConnectReview {...props} onClose={close} onRefused={setRefusal} />
          ) : (
            <CueOwnReader reader={ownReader} graphic={props.poolGraphic.name} onKeep={close} />
          ))}
      </LibMenu>
    </span>
  );
}

/** What the edited cue's live candidate shows (E7.1): read-only when this build cannot read its
 *  selection, else its mapped fields, their resolved values and why it is not ready. */
export interface CueCandidate {
  /** Why the whole cue is read-only here, or null. */
  readOnly: string | null;
  /** What its fields wear beside their name; absent, a live candidate's. */
  mark?: string;
  /** The entity it shows, in words. */
  label: string;
  fields: ReadonlySet<string>;
  values: Record<string, string>;
  notReady: string | null;
}

/** A cue's typed data switch (E1.2a): On reads the cue's values through its graphic's OGraf schema,
 *  Off gives them back as text. `note` is why the last switch did not land. */
export interface CueTypedSwitch {
  on: boolean;
  note: string | null;
  toggle: (on: boolean) => void;
}

/** A cue's TYPED FORM (E2.1, home/TypedForm): its typed values drawn from its graphic's schema, and
 *  each declared action's arguments, both kept as drafts and judged where they are. Built by the
 *  page; null for a cue whose graphic declares no OGraf schema and no action arguments. */
export interface CueTypedForm {
  /** The values' form, while the cue's typed data is on. */
  values: { fields: TypedNode; value: TypedValues['values']; errors: ReadonlyMap<string, string[]>; onChange: (update: (current: JsonValue | undefined) => JsonValue | undefined) => void } | null;
  /** One per declared action that takes arguments. */
  actions: { id: string; name: string; node: TypedNode; value: JsonValue | undefined; errors: ReadonlyMap<string, string[]>; onChange: (update: (current: JsonValue | undefined) => JsonValue | undefined) => void }[];
  /** Puts a form's settling edit under the page's verb wait; answers its removal. */
  register: (flush: () => void, typing: () => boolean) => () => void;
  /** This cue is the one on air on its graphic's layer, so a ⚡ press sends these arguments; else
   *  they are staged and go once it is taken (E2.2). */
  onAir: boolean;
}

/** The writer's menu (E7.2a): which person this cue shows, picked from what each of its graphic's
 *  collection recipes holds now, or Fixed values. A pick is one write (ProductionPage
 *  `pickCandidate`); Fixed values detaches the cue with what the candidate showed. */
export interface CandidatePicker {
  options: { recipe: string; entities: CollectionEntity[]; problem: string | null }[];
  /** JSON of `[recipe, key]` for the cue's pick, '' for none, 'invalid' for one that does not read. */
  value: string;
  /** While the cue is live: whether what airs is another person than it picks now (✎ Update takes
   *  the pick), read from the session's aired candidates. */
  waitsForUpdate: { part: StorePart<SelectionAir>; differs: (air: SelectionAir) => boolean } | null;
  onPick: (recipe: string | null, key: (string | number)[] | null) => void;
}

/** "Not on air yet" for a pick the layer has not taken: a readout of the aired candidates, so a
 *  capture landing redraws this line and not the page. */
function CandidateWaits({ waits, rehearsing }: { waits: NonNullable<CandidatePicker['waitsForUpdate']>; rehearsing: boolean }) {
  const air = useStorePart(waits.part);
  if (!waits.differs(air)) return null;
  return (
    <span className="pd-editor-fate pd-unsent-note" data-testid="cue-candidate-unsent">
      Not {rehearsing ? 'on PROGRAM' : 'on air'} yet. Press ✎ Update
    </span>
  );
}

/** The menu itself: one option per person, in key order; the cue's own pick stays listed when the
 *  count no longer holds it, so the menu never shows another person than the cue names. */
function CandidateMenu({ picker }: { picker: CandidatePicker }) {
  const many = picker.options.length > 1;
  const listed = new Set(picker.options.flatMap((o) => o.entities.map((e) => JSON.stringify([o.recipe, e.key]))));
  const options = (o: CandidatePicker['options'][number]) =>
    o.entities.map((e) => (
      <option key={JSON.stringify(e.key)} value={JSON.stringify([o.recipe, e.key])}>
        {personText(e)}
      </option>
    ));
  const missing = picker.value && picker.value !== 'invalid' && !listed.has(picker.value) ? (JSON.parse(picker.value) as [string, (string | number)[]]) : null;
  return (
    <select
      className="pd-candidate-pick"
      aria-label="Live candidate"
      title={picker.options.map((o) => o.problem).filter(Boolean).join('; ') || 'Live candidate'}
      value={picker.value}
      data-testid="cue-candidate-pick"
      onChange={(e) => {
        if (e.target.value === '') return picker.onPick(null, null);
        const [recipe, key] = JSON.parse(e.target.value) as [string, (string | number)[]];
        picker.onPick(recipe, key);
      }}
    >
      <option value="">Fixed values</option>
      {picker.value === 'invalid' && <option value="invalid" disabled>Live candidate</option>}
      {missing && <option value={picker.value}>{missing[1].join(' ')}</option>}
      {many ? picker.options.map((o) => <optgroup key={o.recipe} label={o.recipe}>{options(o)}</optgroup>) : options(picker.options[0])}
    </select>
  );
}

/** A graphic's own Sheet reader, as Connect data… sees it (sheet-data-flow AC-10, C6). */
export interface OwnReader {
  gate: OwnReaderGate;
  /** The address its code reads, when the code still says one. */
  url: string | null;
  /** Other productions that play the same library graphic, which the removal reaches too. */
  elsewhere: number;
  /** Remove the reader (ProductionPage's write); answers why it did not happen, or null. */
  remove: () => Promise<string | null>;
}

/**
 * THE EXPLICIT MIGRATION: Connect data… on a graphic that reads a Sheet in its own code. Connecting
 * while that reader runs would leave two readers writing the same fields, so the operator chooses:
 * stop its own reader (the review follows here, or after Publish on a published production, where
 * the output keeps the old reader until then), or keep it and connect nothing.
 */
function CueOwnReader({ reader, graphic, onKeep }: { reader: OwnReader; graphic: string; onKeep: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (reader.gate === 'publish') {
    return (
      <p className="hint status-warn" data-testid="cue-connect-publish-first">
        The output still runs {graphic}’s own Sheet reader. Publish changes, then connect here, so only one reader writes its fields.
      </p>
    );
  }
  if (reader.gate === 'clear') {
    return (
      <p className="hint status-warn" data-testid="cue-connect-clear-first">
        An output has not taken the published {graphic} yet, so its old reader may still run. If it is on air, take it out, then connect here.
      </p>
    );
  }
  return (
    <div data-testid="cue-connect-legacy">
      <p className="hint status-warn">
        {graphic} reads a Sheet in its own code{reader.url ? ` (${reader.url})` : ''}. Connecting here as well would make two readers write the same fields.
      </p>
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const why = await reader.remove();
            setBusy(false);
            setNote(why);
          }}
          data-testid="cue-connect-retire"
        >
          Stop its own reader
        </button>
        <button type="button" onClick={onKeep} data-testid="cue-connect-keep">
          Keep it
        </button>
      </div>
      <p className="hint" data-testid="cue-connect-retire-scope">
        Removes the reader from {graphic}’s code{reader.elsewhere > 0 ? `, also in ${reader.elsewhere} other production${reader.elsewhere === 1 ? '' : 's'} using it` : ''}. Until then Pause does not stop it.
      </p>
      {note && (
        <p className="status-bad" data-testid="cue-connect-retire-failed">
          {note}
        </p>
      )}
    </div>
  );
}

/**
 * THE CUE EDITOR of a graphic cue: its title, the unsent line, the setup fold, the data-row
 * loader, the field bands (with the message body's "Fill from…" menu, data-sources C0, and a
 * list field's "Fill from… Paste rows", C1a), the operator note, how the cue ends, the playout
 * layer, the graphic's data template and the sound.
 *
 * The page owns every piece of state and derives every value but one: the cue's text as it is being
 * typed, which this component reads from the session's `draft` part itself (control/cueDraft.ts), so
 * a keystroke redraws the editor and not the page (docs/work-specs/production-page-refactor/spec.md
 * D12, phase 13b). Edits go back through `editDraft`, `setShows` and the setters handed in. The ends
 * row and the sound arrive as render functions, because both read and write the record in ways the
 * page decides (phase 13a); the sound is keyed on the picture being typed, so it takes the text.
 */
export default function CueEditor({
  show,
  setShows,
  poolGraphic,
  designUpdate = null,
  editingCue,
  draft,
  editingCueNo,
  editingIsLive,
  rehearsing,
  selectedCue,
  selectedCueStaged,
  selectedGraphic,
  airCue,
  editTarget,
  setEditTarget,
  authoringAllowed,
  editDraft,
  orderFor,
  clearedCues,
  flushDraft,
  setStaysOn,
  rundownHistory,
  saveOnBlur,
  updateLive,
  hasUnsent,
  unsentFields,
  keptStates,
  listWaits,
  overflowKeys,
  overflowSet,
  descriptors: graphicFields,
  fieldGroups,
  pickedFields,
  boundFields,
  resolved,
  cueImages,
  liveFirst,
  fieldsFolded,
  setFoldedFields,
  dataRows,
  loadableRows,
  hasSides,
  loadSide,
  setLoadSide,
  lastLoaded,
  loadRow,
  layerClash,
  sharingLayer,
  editedLayer,
  advancedOpen,
  setAdvancedFor,
  clashFix,
  meeting,
  layerPeers,
  endsRow,
  sounds,
  sourceStatus,
  fieldsOf,
  onConnectPreview,
  ownReader,
  candidate,
  unread,
  emptyOf,
  picker,
  typed = null,
  typedForm = null,
  adjust = null,
}: {
  show: Show;
  setShows: (shows: Show[]) => void;
  poolGraphic: SavedGraphic;
  /** The library holds a newer design of this graphic (live-publishing O4): what Update would drop,
   *  in words, and the Update itself. Null when there is none. */
  designUpdate?: { dropped: string | null; run: () => Promise<void> } | null;
  editingCue: ShowCue;
  /** The cue being typed, which the editor shows over the record. */
  draft: Pick<CueDraft, 'part'>;
  /** Its place in the rundown, 1-based; 0 when there is none. */
  editingCueNo: number;
  editingIsLive: boolean;
  rehearsing: boolean;
  selectedCue: ShowCue | null;
  selectedCueStaged: boolean;
  selectedGraphic: string | null;
  /** The cue on air on the selected cue's layer, which the switch points the editor at. */
  airCue: ShowCue | null;
  editTarget: 'preview' | 'air';
  setEditTarget: Dispatch<SetStateAction<'preview' | 'air'>>;
  authoringAllowed: boolean;
  editDraft: (patch: Partial<Pick<CueEditorView, 'label' | 'note'>> & { values?: Record<string, string> }, by?: 'typed' | 'filled' | 'undone') => void;
  /** Whether a list of the cue is ordered by hand, and how to save it. */
  orderFor: (cue: ShowCue, key: string) => SharedOrder;
  /** What Clear all took from each cue: every write into a cue tells it. */
  clearedCues: ClearedStore;
  flushDraft: () => Promise<unknown>;
  /** The tick that keeps an uploaded picture up when the next one comes (model/staysOn.ts). */
  setStaysOn: (on: boolean) => void;
  /** The rundown history, whose group closes when focus leaves the editor. */
  rundownHistory: { closeGroup: () => Promise<boolean> };
  /** Runs the save a blur owes, at once or, when a press that sends first took the focus, after
   *  that press (control/cueDraft.ts `blurred`). */
  saveOnBlur: (save: () => void) => void;
  updateLive: () => Promise<void>;
  hasUnsent: boolean;
  unsentFields: string[];
  /** The machine states ✎ Update keeps on air, as words; empty when none. */
  keptStates: string;
  /** The on-air cue's graphic keeps the list its Take took, and a newer one waits: the graphic's
   *  own answer on PROGRAM (PreviewStateMessage.waits). Said once nothing is left unsent. */
  listWaits: boolean;
  overflowKeys: string[];
  overflowSet: ReadonlySet<string>;
  descriptors: FieldDescriptor[];
  fieldGroups: CueFieldGroup[];
  /** The fields a one-press pick group sets from LIVE (pinned live controls D8): kept editable
   *  here under ▸ Advanced, for the hidden-choice flow. */
  pickedFields: FieldDescriptor[];
  boundFields: (graphic: string | null) => Record<string, string>;
  resolved: ResolvedValues;
  cueImages: FieldImage[];
  liveFirst: boolean;
  fieldsFolded: boolean;
  setFoldedFields: Dispatch<SetStateAction<ReadonlySet<string>>>;
  dataRows: CueDataRow[];
  loadableRows: CueDataRow[];
  hasSides: boolean;
  loadSide: 'A' | 'B';
  setLoadSide: (side: 'A' | 'B') => void;
  /** The row each cue last loaded, by cue id. */
  lastLoaded: Record<string, string>;
  loadRow: (id: string) => void;
  layerClash: boolean;
  sharingLayer: SavedGraphic[] | undefined;
  editedLayer: number;
  advancedOpen: boolean;
  setAdvancedFor: (graphicId: string | null) => void;
  clashFix: Ref<HTMLButtonElement>;
  /** What a Take of this cue meets on its layer now (control/layerMeeting.ts), whole. */
  meeting: string | undefined;
  /** What a Take of a graphic replaces on its layer (control/ografOutcome.ts `layerPeers`). */
  layerPeers: (graphic: string) => readonly string[];
  /** How the cue ends (home/CueTiming's CueEndsRow), built by the page when the setup fields
   *  are open. */
  endsRow: () => ReactNode;
  /** The cue's sound (home/ProductionSounds), built by the page for the cue's text as typed. */
  sounds: (view: CueEditorView) => ReactNode;
  /** What each source's reader last found (control/sheetSource.ts), read by the lines that show it. */
  sourceStatus: SourceStatusStore;
  /** A pool graphic's fields as drawn: the same lookup the Sheet reader converts cells with. */
  fieldsOf: (graphic: string) => FieldDescriptor[] | null;
  /** Show a Connect review's values on the PREVIEW monitor, or stop (null). */
  onConnectPreview: (values: Record<string, string> | null) => void;
  /** The graphic's own Sheet reader, which Connect data… migrates before it connects anything. */
  ownReader: OwnReader;
  /** The edited cue's live candidate (E7.1), null when it has none. */
  candidate: CueCandidate | null;
  /** Why this cue's Take would air the graphic's sample in a connected field (#4119), or null. */
  unread: string | null;
  /** What a Take of the cue would air its graphic without (#4831), by its values as typed. */
  emptyOf: (cue: ShowCue, own: Record<string, string>) => string | null;
  /** Which person the cue shows (E7.2a), null when no collection serves its graphic. */
  picker: CandidatePicker | null;
  /** The typed data switch (E1.2a), null when the cue's graphic declares no OGraf schema. */
  typed?: CueTypedSwitch | null;
  /** The typed form (E2.1), null when the cue's graphic declares nothing it draws. */
  typedForm?: CueTypedForm | null;
  /** The cue's place and size (home/CueAdjust), built by the page: a settings disclosure. */
  adjust?: ReactNode;
}) {
  /** How many times the editor has rendered - published on its root as `data-renders`, beside the
   *  page's: e2e/playout-air-contract.spec.ts proves typing moves this one and not that one. */
  const renders = useRef(0);
  renders.current += 1;
  /** Whether this cue's picture shows: settled when it is opened, so that a field that gets a source
   *  while it is typed in does not take the picture away. */
  const picture = useRef({ cue: '', offered: pictureOffered(), shown: false });
  const [picturePresses, setPicturePresses] = useState(0);
  const [, setPictureStops] = useState(0);
  /** Why the last layer change was refused (setCueLayer), cleared by the next one. */
  const [layerRefused, setLayerRefused] = useState<{ cueId: string; error: string } | null>(null);
  const layerRefusal = layerRefused?.cueId === editingCue.id ? layerRefused.error : null;
  const editingView = useCueView(draft, editingCue);
  const bound = boundFields(selectedGraphic);
  /** A field nothing typed here may fill: bound to the tree, or showing a live candidate. */
  const fixed = (key: string) => !!bound[key] || !!candidate?.fields.has(key);
  /** What a band HEADING reads, resolved the way the field boxes under it resolve: the live tree
   *  for a bound field, then the cue's own value, then the authored default. */
  const headingValues: Record<string, FieldValue> = Object.fromEntries(
    graphicFields.map((d) => [
      d.key,
      (candidate?.fields.has(d.key) ? candidate.values[d.key] ?? '' : undefined) ??
        (bound[d.key] ? resolved[selectedGraphic ?? '']?.[d.key] : undefined) ??
        editingView.values[d.key] ??
        d.defaultValue ??
        '',
    ]),
  );
  const descriptors = linkedFields(graphicFields, (key) => headingValues[key]);
  const descriptorByKey = new Map(descriptors.map((d) => [d.key, d]));
  /** Rows and columns, where the graphic's titles say them (control/fieldTable.ts): the bands are then
   *  what stands before the table, the table, and what stands after it. */
  const table = useMemo(() => {
    const here = new Set(fieldGroups.flatMap((g) => g.keys));
    return fieldTable(graphicFields.filter((d) => here.has(d.key)));
  }, [graphicFields, fieldGroups]);
  const inTable: CueFieldGroup | null = table && { id: 'table', side: null, keys: [] };
  const bands = table
    ? [{ id: 'before', side: null, keys: table.before }, inTable!, { id: 'after', side: null, keys: table.after }].filter((g) => g === inTable || g.keys.length > 0)
    : fieldGroups;
  /** CLEAR ALL empties the table as if each cell were typed empty: it airs on Take or Update and never
   *  by itself. Undo brings back every cell nobody has written in since. */
  const buttons = eventButtons(poolGraphic.template.js);
  const clockSetting = clockSettingFields(poolGraphic.template.html, poolGraphic.template.js);
  const emptyNote = emptyOf(editingCue, editingView.values);
  const valueNow = (key: string) => String(editingView.values[key] ?? descriptorByKey.get(key)?.defaultValue ?? '');
  /** The two presses over a table of these fields; null where no cell of it can be emptied. */
  const clearing = (keys: readonly (string | null)[]) => {
    const empty = Object.fromEntries(Object.entries(clearedCells(descriptors, keys, buttons, clockSetting)).filter(([key]) => !fixed(key)));
    const was = clearedCues.of(editingCue.id);
    // A list is one box for many cells: what was typed in it since stays when Undo brings back the rest.
    const list = (key: string) => {
      const field = descriptorByKey.get(key)!;
      const columns = listColumns(field);
      return columns && listClearing(columns, listShape(field));
    };
    for (const key of Object.keys(empty)) empty[key] = list(key)?.emptied(valueNow(key)) ?? empty[key];
    const restored = (key: string) => list(key)?.restored(was[key], valueNow(key)) ?? was[key];
    const taken = (key: string) => (was[key] === undefined ? valueNow(key) : (list(key)?.taken(was[key], valueNow(key)) ?? was[key]));
    const back = Object.keys(empty).filter((key) => was[key] !== undefined && (list(key) || valueNow(key) === empty[key]));
    return {
      onClear: () => {
        const full = Object.keys(empty).filter((key) => valueNow(key) !== empty[key]);
        if (full.length === 0) return;
        const held = Object.fromEntries(full.map((key) => [key, taken(key)]));
        editDraft({ values: Object.fromEntries(full.map((key) => [key, empty[key]])) });
        clearedCues.cleared(editingCue.id, held);
      },
      onUndo: back.length > 0 ? () => editDraft({ values: Object.fromEntries(back.map((key) => [key, restored(key)])) }, 'undone') : null,
      none: Object.keys(empty).length === 0,
    };
  };
  const { onClear, onUndo } = clearing(table ? tableCells(table) : []);
  /** What a folded setup bar reads back: the words and figures the cue is set to, resolved the way
   *  the boxes resolve them (a bound field from the tree). Colours and pictures say nothing as
   *  text, so they stay out of it. */
  const setupSummary = fieldsFolded
    ? descriptors
        .filter((d) => d.kind !== 'color' && d.kind !== 'image')
        .map((d) => String(headingValues[d.key] ?? '').trim())
        .filter(Boolean)
        .join(' · ')
    : '';
  // What the cue shows now, field by field, as the band headings read it: starter rows and the
  // data template both start from it. A bound field is not a cue value, so a fill skips it.
  const currentValues = Object.fromEntries(Object.entries(headingValues).map(([k, v]) => [k, String(v)]));
  /** Return connected fields to the cue, each holding the value it last showed. */
  const disconnect = (fieldIds: string[]) => {
    const last = Object.fromEntries(fieldIds.map((f) => [f, resolved[poolGraphic.name]?.[f] ?? editingView.values[f] ?? '']));
    void flushDraft().then(() => setShows(disconnectShowFields(show.id, poolGraphic, last)));
  };
  // The sources this graphic follows, and connected fields it no longer has.
  const fed = (show.sources ?? []).filter((source) => Object.values(bound).some((path) => isSourcePath(source.id, path)));
  /** A FIELD BOUND to the production's data, read out with its source and its Disconnect: the native
   *  rows and the typed form (E2.1) draw the same row. */
  const boundRow = (d: { key: string; label: string }, label: string, path: string) => {
    const source = sourceOf(show, path);
    const format = listFormatFor(poolGraphic, d.key);
    const unset = source?.kind === 'external' ? 'waits for the next read' : 'not set yet';
    // Built on `.field-row`/`.field-meta` - FieldRow's OWN structure -
    // rather than on a hand-rolled label. The cue fields lay out in a grid,
    // so a row of a different height sits its input a few pixels off its
    // neighbour's; matching the real structure makes them line up by
    // construction instead of by a number kept in step here.
    return (
      <div className="field-row pd-field-bound" key={d.key} data-testid={`cue-bound-${d.key}`}>
        <div className="field-meta">
          <label style={{ margin: 0 }}>
            {label}
          </label>
          {source ? (
            <CueConnectedMark source={source} store={sourceStatus} />
          ) : isApiPath(path) ? (
            <span className="pd-bound-mark" title={`Another system writes ${path}`} data-testid="cue-connected-mark">
              Another system controls this
            </span>
          ) : (
            <span className="pd-bound-mark" title={`Bound to production data: ${path}`}>
              🔗 {path}
            </span>
          )}
        </div>
        {/* A list keeps its lines: an <input> would join them into one. A
            connector's field fills at its source's next read, never from the
            review's sample: until then it says so. */}
        {format ? (
          <textarea aria-label={label} value={resolved[selectedGraphic ?? '']?.[d.key] ?? ''} placeholder={unset} rows={3} readOnly tabIndex={-1} />
        ) : (
          <input aria-label={label} value={resolved[selectedGraphic ?? '']?.[d.key] ?? ''} placeholder={unset} readOnly tabIndex={-1} />
        )}
        {/* The operator wins for values (±, a typed value on Data); a connected
            list is read-only here and says where to edit it (sheet spec). */}
        {isApiPath(path) && (
          <span className="hint" data-testid="cue-connected-note">
            <button type="button" className="link-inline" onClick={() => disconnect([d.key])} data-testid="cue-disconnect">
              Disconnect
            </button>
          </span>
        )}
        {source && (
          <span className="hint" data-testid="cue-connected-note">
            {format
              ? source.kind === 'feed' || source.kind === 'external'
                ? `Connected to ${sourceKindWord(source)}: ${source.label}. `
                : source.kind === 'file'
                  ? `Connected to ${source.label}. Edit the file, or `
                  : `Connected to Sheet: ${source.label}. Edit in the Sheet, or `
              : ''}
            <button type="button" className="link-inline" onClick={() => disconnect([d.key])} data-testid="cue-disconnect">
              {format ? 'Disconnect to edit here' : 'Disconnect'}
            </button>
          </span>
        )}
      </div>
    );
  };
  /** An empty clock field would set the clock on air, so it is no text to type on the picture either. */
  const setsClock = (key: string) => clockSetting.includes(key);
  /** What is typed for a field, in its box or on the picture. Undo of a Clear all keeps a list's rows. */
  const typeValue = (key: string, value: string, list: boolean) => {
    const was = clearedCues.of(editingCue.id)[key];
    editDraft({ values: { [key]: value } });
    if (was !== undefined && list) clearedCues.cleared(editingCue.id, { [key]: was });
  };
  const onPicture: PictureField[] = typedForm?.values || isForeignGraphic(poolGraphic.template) ? [] : descriptors
    .filter((d) => (d.kind === 'text' || d.kind === 'number' || d.kind === 'lines') && !fixed(d.key) && !setsClock(d.key))
    .map((d) => {
      const columns = listColumns(d);
      return {
        descriptor: d,
        value: valueNow(d.key),
        onChange: (value) => typeValue(d.key, value, !!columns),
        order: columns && orderRuleOf(poolGraphic.template.html, d.key, columns),
        orderKey: `${editingCue.id}:${d.key}`,
        sharedOrder: orderFor(editingCue, d.key),
      };
    });
  const pictureOf = pictureKey(poolGraphic);
  if (picture.current.cue !== editingCue.id || picture.current.offered !== pictureOffered()) {
    picture.current = { cue: editingCue.id, offered: pictureOffered(), shown: onPicture.length > 0 && pictureOpen(pictureOf) };
  }
  const { shown: pictureShows } = picture.current;
  /** One that stopped answering is open no more: the next press tries it again. */
  const pictureRuns = pictureShows && !pictureStopped(pictureOf);
  /** The box of one field, in a band or in a cell of the table. */
  const fieldBox = (key: string) => {
    const d = descriptorByKey.get(key);
    if (!d) return null;
    // A BOUND field is not a cue value (plan §2.7): it takes the live tree's
    // value at Take, at ✎ Update and in the preview, so an editable box here
    // would show a number nothing will ever air. It reads out instead,
    // wearing its path — the one override gesture is Unbind, on the Data tab.
    const path = boundFields(selectedGraphic)[d.key];
    const format = listFormatFor(poolGraphic, d.key);
    // A LIVE CANDIDATE's field reads out like a bound one: its source corrects
    // it, and Take and Update resolve it (E7.1).
    if (candidate?.fields.has(d.key)) {
      const shown = candidate.values[d.key] ?? '';
      return (
        <div className="field-row pd-field-bound" key={d.key} data-testid={`cue-candidate-${d.key}`}>
          <div className="field-meta">
            <label style={{ margin: 0 }}>
              {d.key.toUpperCase()} · {d.label}
            </label>
            <span className="pd-bound-mark" title={candidate.label || candidate.mark}>
              {candidate.mark ?? '🔗 Live candidate'}
            </span>
          </div>
          {/* A list keeps its lines: an <input> would join them into one. */}
          {format || d.kind === 'lines' ? (
            <textarea aria-label={`${d.key.toUpperCase()} · ${d.label}`} value={shown} placeholder={candidate.notReady ? 'not ready' : ''} rows={3} readOnly tabIndex={-1} />
          ) : (
            <input aria-label={`${d.key.toUpperCase()} · ${d.label}`} value={shown} placeholder={candidate.notReady ? 'not ready' : ''} readOnly tabIndex={-1} />
          )}
        </div>
      );
    }
    if (path) return boundRow(d, `${d.key.toUpperCase()} · ${d.label}`, path);
    const columns = listColumns(d);
    const row = (
      <FieldRow
        key={`${editingCue.id}:${d.key}`}
        descriptor={{ ...d, label: `${d.key.toUpperCase()} · ${d.label}` }}
        value={String(editingView.values[d.key] ?? d.defaultValue ?? '')}
        onChange={(v) => typeValue(d.key, String(v), !!columns)}
        asText
        onEmpty={() => editDraft({ values: { [d.key]: '' } })}
        setsClock={setsClock(d.key)}
        order={columns && orderRuleOf(poolGraphic.template.html, d.key, columns)}
        orderKey={`${editingCue.id}:${d.key}`}
        sharedOrder={orderFor(editingCue, d.key)}
        overflow={overflowSet.has(d.key)}
        testIdPrefix="cue-field"
        images={cueImages}
        imageHint={
          poolGraphic.type === 'picture'
            ? 'Add pictures with Upload image…'
            : "Add pictures in the graphic's Assets tab."
        }
      />
    );
    const { none, ...presses } = clearing(columns ? [d.key] : []);
    const field = columns ? <div key={d.key} className="ctl-list-field">{!none && <ClearBar {...presses} />}{row}</div> : row;
    // A LIST FIELD offers "Fill from… Paste rows" (data-sources C1a). A standings
    // board's two fields fill together, from its rows field.
    if (editingCue && format?.main === d.key) {
      return (
        <div className="pd-field-with-fill" key={d.key}>
          {field}
          <CueRowsFill
            key={editingCue.id}
            format={format}
            values={currentValues}
            graphicName={poolGraphic.name}
            onFill={(values) => editDraft({ values: Object.fromEntries(Object.entries(values).filter(([k]) => !fixed(k))) }, 'filled')}
          />
        </div>
      );
    }
    // A MESSAGE BODY offers "Fill from…": paste or pick a message into this
    // cue, through the same staging Messages uses (data-sources C0).
    if (!editingCue || !isMessageBodyField(show, poolGraphic.id, d.key)) return field;
    return (
      <div className="pd-field-with-fill" key={d.key}>
        {field}
        <CueMessageFill key={editingCue.id} show={show} setShows={setShows} cueId={editingCue.id} graphicId={poolGraphic.id} beforeFill={flushDraft} />
      </div>
    );
  };
  return (
    <div className={`pd-editor${editingIsLive ? (rehearsing ? ' up' : ' live') : ''}`} data-testid="cue-editor" data-renders={renders.current} inert={!authoringAllowed || !!candidate?.readOnly}
      onBlurCapture={() => saveOnBlur(() => { void flushDraft(); void rundownHistory.closeGroup(); })}>
      <div className="pd-editor-head">
        {/* The cue's POSITION, not just its state. Two cues of the same graphic carry the
            same name and the same tally, so "EDITING ON-AIR CUE" over an editable title
            named them both identically — the operator's own report, 2026-09-05. The number
            is the one thing that is unique per row and is already what the rundown shows. */}
        {/* "PREVIEW CUE" only while the cue IS on PREVIEW: in 'preview-then-take' mode
            the editor follows the cursor, which walks on ahead of the monitor. */}
        <span className="pd-editor-kicker">
          EDITING {editingIsLive ? (rehearsing ? 'UP CUE' : 'ON-AIR CUE') : selectedCueStaged ? 'PREVIEW CUE' : 'SELECTED CUE'}
          {editingCueNo > 0 ? ` · ${editingCueNo}` : ''}
        </span>
        {/* The cue's own title, editable HERE: mislabelling "Guest lower third" as "Host"
            is a live-show mistake and must be fixable without leaving the surface. */}
        {/* A box belongs to one cue, as in every other cue's editor. When the editor turns to another cue under
            somebody's typing (the cue was removed, a timer took the next one) the box goes, and what is typed
            next is held (../playoutKeys.ts), not written into the other cue (#4574). */}
        <input
          key={editingCue.id}
          className="pd-cue-title"
          value={editingView.label}
          onChange={(e) => editDraft({ label: e.target.value })}
          aria-label="Cue name"
          data-testid="cue-label"
        />
        <span
          className={hasUnsent || listWaits ? 'pd-editor-fate pd-unsent-note' : 'muted pd-editor-fate'}
          data-testid="cue-unsent"
          title={!hasUnsent && listWaits ? 'A credits list on air keeps the names its Take took. ⟳ Re-take plays the new list from the start' : undefined}
        >
          {hasUnsent
            ? keptStates
              ? `${unsentFields.length} change${unsentFields.length === 1 ? '' : 's'} not ${rehearsing ? 'on PROGRAM' : 'on air'} yet. ✎ Update keeps ${keptStates} ${rehearsing ? 'up' : 'on air'}, ⟳ Re-take starts over with these values`
              : `${unsentFields.length} change${unsentFields.length === 1 ? '' : 's'} not ${rehearsing ? 'on PROGRAM' : 'on air'} yet. Press ✎ Update`
            : listWaits
              ? 'New list shows on the next ⟳ Re-take'
              : null}
        </span>
        <CueOverflowNote keys={overflowKeys} descriptors={descriptors} />
        {picker && <CandidateMenu key={`candidate:${editingCue.id}`} picker={picker} />}
        {picker?.waitsForUpdate && !hasUnsent && <CandidateWaits waits={picker.waitsForUpdate} rehearsing={rehearsing} />}
        {candidate && (!picker || candidate.readOnly || candidate.notReady) && (candidate.readOnly || candidate.notReady || candidate.label) && (
          <span className={candidate.readOnly || candidate.notReady ? 'pd-unsent-note' : 'muted'} data-testid="cue-candidate">
            {candidate.readOnly ?? (candidate.notReady ? (picker ? candidate.notReady : `${candidate.label}. ${candidate.notReady}`) : candidate.label)}
          </span>
        )}
        {unread && <span className="pd-unsent-note" data-testid="cue-unread">{unread}</span>}
        {emptyNote && <span className="pd-unsent-note" data-testid="cue-empty">{emptyNote}</span>}
        {typed && (
          <label className="pd-typed-switch" data-testid="cue-typed">
            <input type="checkbox" checked={typed.on} onChange={(e) => typed.toggle(e.target.checked)} data-testid="cue-typed-toggle" />
            Typed data
          </label>
        )}
        {typed?.note && <span className="pd-unsent-note" data-testid="cue-typed-note">{typed.note}</span>}
        <CueConnectData
          key={poolGraphic.id}
          show={show}
          setShows={setShows}
          poolGraphic={poolGraphic}
          descriptors={descriptors}
          values={currentValues}
          bound={bound}
          store={sourceStatus}
          fieldsOf={fieldsOf}
          onPreview={onConnectPreview}
          onFill={(values) => editDraft({ values: Object.fromEntries(Object.entries(values).filter(([k]) => !fixed(k))) }, 'filled')}
          ownReader={ownReader}
          fed={fed.filter((source) => source.kind !== 'youtube')}
          onDisconnect={(source) => disconnect(Object.keys(bound).filter((f) => isSourcePath(source.id, bound[f])))}
        />
        {(onPicture.length > 0 || pictureShows) && !fieldsFolded && pictureOffered() && (
          <button
            type="button"
            className={`pd-editor-switch pd-editor-picture${pictureRuns ? ' active' : ''}`}
            aria-pressed={pictureRuns}
            onClick={() => {
              choosePicture(pictureOf, !pictureRuns);
              picture.current.shown = !pictureRuns;
              setPicturePresses((n) => n + 1);
            }}
            data-testid="picture-toggle"
          >
            Edit on the graphic
          </button>
        )}
        {/* Phone only (the bottom bar carries TAKE/Next/Out): Update belongs beside the
            line that names it rather than hidden from the operator entirely. */}
        {editingIsLive && (
          <button className="pd-editor-update" onClick={() => void updateLive()} data-testid="editor-update">
            ✎ Update
          </button>
        )}
        <div className="spacer" />
        {airCue && airCue.id !== selectedCue?.id && (
          <button
            className="pd-editor-switch"
            onClick={() => setEditTarget((t) => (t === 'preview' ? 'air' : 'preview'))}
            data-testid="cue-editor-switch"
          >
            {editTarget === 'preview' ? (rehearsing ? 'switch to up cue ▾' : 'switch to on-air cue ▾') : 'switch to preview cue ▾'}
          </button>
        )}
      </div>

      {fed.map((source) => {
        const missing = Object.keys(bound).filter((f) => isSourcePath(source.id, bound[f]) && !descriptorByKey.has(f));
        return missing.length > 0 && <CueSourceMissing key={source.id} source={source} missing={missing} onDisconnect={disconnect} />;
      })}

      {/* THE SETUP FOLD, offered only under live actions: a scorebug's team names and a
          quiz's words are set before the cue airs, and once they are the operator works
          from the ⚡ block above. Folded, the bar reads back what is set, so nothing is out
          of sight that the operator cannot check at a glance; the unsent line and the
          too-long warning stay in the head above it. */}
      {liveFirst && (
        <button
          type="button"
          className="pd-fields-fold"
          aria-expanded={!fieldsFolded}
          aria-controls="pd-setup-fields"
          onClick={() =>
            setFoldedFields((s) => {
              const next = new Set(s);
              if (next.has(poolGraphic.id)) next.delete(poolGraphic.id);
              else next.add(poolGraphic.id);
              return next;
            })
          }
          data-testid="cue-fields-fold"
        >
          <span className="pd-advanced-caret" aria-hidden="true">{fieldsFolded ? '▸' : '▾'}</span>
          Setup fields
          {fieldsFolded && (
            <span className="pd-fields-fold-sum" data-testid="cue-fields-summary">
              {setupSummary}
            </span>
          )}
        </button>
      )}

      {!fieldsFolded && (
      <div id="pd-setup-fields">
      {pictureShows && <PictureSlot key={`${editingCue.id}:${picturePresses}`} onSilent={() => { pictureStops(pictureOf); setPictureStops((n) => n + 1); }} graphic={poolGraphic.id} cue={editingCue.id} stopped={pictureStopped(pictureOf)} template={poolGraphic.template} fields={onPicture} values={currentValues} onUpdate={editingIsLive ? () => void updateLive() : null} />}
      <div className="pd-fields">
        {/* LOAD A DATA ROW (the Data workspace's other half): a table whose column names
            match this graphic's field titles offers its rows here. Loading fills the
            EDITED CUE's draft — data prepares, only Take (or ✎ Update, deliberately)
            airs. Unmatched columns are skipped; untouched fields keep their values. */}
        {loadableRows.length > 0 && (
          <label key={`load:${editingCue.id}`} className="pd-field pd-field-load">
            <span>
              Load data row
              {/* THE SIDE PICKER. Only a board with A/B fields shows it, and it says
                  which side the next load fills — one row is one team, so without it a
                  teams table can only ever describe half the graphic. */}
              {hasSides && (
                <span className="pd-side-pick" data-testid="cue-load-side">
                  {(['A', 'B'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={loadSide === s ? 'active' : ''}
                      onClick={() => setLoadSide(s)}
                      data-testid={`cue-load-side-${s}`}
                    >
                      {s}
                    </button>
                  ))}
                </span>
              )}
            </span>
            <div className="row">
              <select className="grow" value="" onChange={(e) => loadRow(e.target.value)} data-testid="cue-load-row">
                <option value="">Pick a row from the production's data…</option>
                {loadableRows.map((o) => (
                  <option key={o.id} value={o.id}>{o.label}</option>
                ))}
              </select>
              {/* The running-order gesture: next question, next name — one press. Loads
                  the row AFTER the one this cue last loaded (the first, before any). */}
              <button
                onClick={() => {
                  const next = nextRow(dataRows, loadSide, editingCue ? lastLoaded[editingCue.id] ?? null : null);
                  if (next) loadRow(next.id);
                }}
                disabled={
                  !editingCue ||
                  !nextRow(dataRows, loadSide, lastLoaded[editingCue.id] ?? null)
                }
                title="Load the next row of the table into this cue"
                data-testid="cue-load-next"
              >
                Load next row
              </button>
            </div>
          </label>
        )}
        {/* THE BANDS. One per side on a two-sided board, headed by the operator's own
            word for that side; one unlabelled band - today's flat flow - on everything
            else. The grouping is derived, never authored (control/cueFieldGroups.ts). */}
        {/* THE TYPED FORM (E2.1): while a cue's typed data is on, its graphic's schema IS the form,
            every value in its own type; a field bound to the production's data reads out as bound. */}
        {typedForm?.values ? (
          // Keyed by its cue: switching cues unmounts the form, which lands a settling edit through
          // the cue it was typed into, never the next one.
          <TypedForm
            key={editingCue.id}
            node={typedForm.values.fields}
            value={typedForm.values.value}
            onChange={typedForm.values.onChange}
            errors={typedForm.values.errors}
            testIdPrefix="cue-typed"
            register={typedForm.register}
            images={cueImages}
            imageHint="Add pictures in the graphic's Assets tab."
            replaced={(key, label) => (bound[key] ? boundRow({ key, label }, label, bound[key]) : null)}
          />
        ) : (
        bands.map((group) => {
          if (group === inTable) {
            return <FieldTable key="table" table={table!} cell={fieldBox} onClear={onClear} onUndo={onUndo} />;
          }
          // WHAT THE OPERATOR IS LOOKING AT, in the same order the field boxes resolve it:
          // a bound field shows the live tree's value, an unset one its authored default.
          // Reading `editingView.values` alone would head a band "Side A" while the box
          // under it plainly said HOME.
          const heading = groupHeading(group, headingValues);
          return (
            <div
              className={`pd-band${heading ? '' : ' pd-band-plain'}`}
              key={group.id}
              data-testid={`cue-band-${group.id}`}
            >
              {heading && (
                <span className="pd-band-label" data-testid={`cue-band-label-${group.id}`}>
                  {heading}
                </span>
              )}
              <div className="pd-band-fields">
                {group.keys.map(fieldBox)}
              </div>
            </div>
          );
        })
        )}
      </div>

      {/* AN ACTION'S ARGUMENTS (E2.1): what its ⚡ press carries, set here like the cue's values and
          kept with the cue; a value that does not fit stops that press only. */}
      {typedForm?.actions.map((a) => (
        <fieldset className="pd-typed-group pd-typed-action" key={a.id} data-testid={`cue-action-args-${a.id}`}>
          <legend>
            ⚡ {a.name}
            {/* WHOSE ARGUMENTS A PRESS SENDS (E2.2): the on-air cue's, so another cue of the graphic
                reads staged here, and the button names the cue it carries. */}
            <span
              className={`pd-typed-target${typedForm.onAir ? ' air' : ''}`}
              title={typedForm.onAir ? 'A ⚡ press sends these.' : 'A ⚡ press sends the on-air cue’s arguments. These go once this cue is taken.'}
              data-testid={`cue-action-target-${a.id}`}
            >
              {typedForm.onAir ? 'On air' : 'Staged'}
            </span>
          </legend>
          <TypedForm key={editingCue.id} node={a.node} value={a.value} onChange={a.onChange} errors={a.errors} testIdPrefix={`cue-args-${a.id}`} register={typedForm.register} images={cueImages} />
        </fieldset>
      ))}

      {/* CUE SETTINGS, under a rule and not in the content grid. The note is the cue's; it is
          not something the graphic SHOWS, and flowing it in beside the content fields is
          what left settings alone on a second row looking like a field nobody finished
          (owner, 2026-08-21). */}
      <div className="pd-cue-meta" data-testid="cue-meta">
        <label className="pd-field pd-field-note">
          <span>Operator note</span>
          <input
            key={editingCue.id}
            value={editingView.note}
            placeholder="e.g. after the intro"
            onChange={(e) => editDraft({ note: e.target.value })}
            data-testid="cue-note"
          />
        </label>
        {/* HOW THE CUE ENDS (docs/RUNDOWN_AUTOMATION_PLAN.md §2.0, §2.1): by hand, or after so many
            seconds on air, then Out, the next cue, or both. Phase 1 runs it unpublished only. */}
        {endsRow()}
        {/* A LOGO STAYS, A PHOTO IS REPLACED (model/staysOn.ts): pictures share one layer, so the next
            one takes this one off unless it is ticked. */}
        {isOwnPictureGraphic(poolGraphic) && (
          <label className="pd-stays-on">
            <input
              type="checkbox"
              checked={poolGraphic.staysOn === true}
              onChange={(e) => setStaysOn(e.target.checked)}
              data-testid="cue-stays-on"
            />
            Stays on when the next picture comes
          </label>
        )}
      </div>

      {adjust}


      {/* ADVANCED: the graphic's PLAYOUT LAYER (docs/CLIP_PLAYBACK_PLAN.md §6.5). Closed by
          default with the number in its summary, because most productions never change it
          (§5 counts from 20, distinct by construction). A SHARED LAYER is ordinary, so it only
          reads in the summary (#4552). The rundown's shared-layer badge opens it here
          (`openLayerRepair`). */}
      {designUpdate && (
        <DesignUpdate key={poolGraphic.id} update={designUpdate} disabled={!authoringAllowed} />
      )}
      <div className="pd-advanced" data-testid="cue-advanced">
        <button
          type="button"
          className="pd-advanced-toggle"
          aria-expanded={advancedOpen}
          aria-controls="pd-advanced-graphic"
          onClick={() => setAdvancedFor(advancedOpen ? null : poolGraphic.id)}
          data-testid="cue-advanced-toggle"
        >
          <span className="pd-advanced-caret" aria-hidden="true">{advancedOpen ? '▾' : '▸'}</span>
          Advanced
          <span className="pd-advanced-sum" data-testid="cue-advanced-summary">
            {pickedFields.map((d) => `${d.label} · `).join('')}
            Layer {editedLayer}
            {layerClash ? ' · shared' : ''}
          </span>
        </button>
        {advancedOpen && (
          <div className="pd-advanced-body" id="pd-advanced-graphic">
            {pickedFields.map((d) => (
              <FieldRow
                key={`${editingCue.id}:${d.key}`}
                descriptor={{ ...d, label: `${d.key.toUpperCase()} · ${d.label}` }}
                value={String(editingView.values[d.key] ?? d.defaultValue ?? '')}
                onChange={(v) => editDraft({ values: { [d.key]: String(v) } })}
                asText
                onEmpty={() => editDraft({ values: { [d.key]: '' } })}
                testIdPrefix="cue-field"
              />
            ))}
            <label className="pd-field pd-field-layer">
              <span>Playout layer</span>
              <input
                key={editingCue.id}
                type="number"
                min={MIN_PLAYOUT_LAYER}
                max={MAX_PLAYOUT_LAYER}
                value={editedLayer}
                onChange={(e) => {
                  const { shows, error } = setCueLayer(show.id, editingCue.id, Number(e.target.value));
                  setShows(shows);
                  // A cue given its own layer now plays its own copy: keep Advanced open on it.
                  const moved = shows.find((s) => s.id === show.id)?.cues?.find((c) => c.id === editingCue.id)?.sourceId;
                  if (moved && moved !== poolGraphic.id) setAdvancedFor(moved);
                  setLayerRefused(error ? { cueId: editingCue.id, error } : null);
                }}
                data-testid="graphic-layer"
              />
            </label>
            {layerRefusal && <p className="status-warn" data-testid="graphic-layer-refused">{layerRefusal}</p>}

            {/* THE DATA TEMPLATE (data-sources C1a, AC-13): every value of this graphic, as a table
                where its field titles make one (control/sheetTable.ts), else as
                `Field ID,Label,Value`, keyed by id so a reordered row or a renamed label still
                reaches its field. A spreadsheet coerces "007" and "=1+1" unless told not to. */}
            <div className="row" style={{ marginTop: 8 }}>
              <button
                type="button"
                onClick={() => {
                  const [head, ...rows] = dataSheetRows(scalarFields(poolGraphic, descriptors), currentValues);
                  downloadCsv(serializeCsv(head, rows), rowsFileName(poolGraphic.name, 'data-template'));
                }}
                data-testid="cue-data-template"
              >
                ⬇ Data template
              </button>
              <span className="muted">In Google Sheets, import it with “Convert text to numbers, dates and formulas” off.</span>
            </div>
            {sharingLayer && (
              <p className="muted pd-layer-clash" data-testid="layer-clash">
                {nameList(sharingLayer.map((g) => g.name))} share layer {editedLayer}.{' '}
                {meeting ?? sharedLayerSays(sharingLayer.map((g) => g.name).filter((name) => name !== poolGraphic.name), layerPeers(poolGraphic.name), nameList)}{' '}
                <button
                  ref={clashFix}
                  onClick={() => setShows(setShowGraphicLayer(show.id, poolGraphic.id, nextFreeLayer(show.graphics)))}
                  data-testid="layer-clash-fix"
                >
                  Move to layer {nextFreeLayer(show.graphics)}
                </button>
              </p>
            )}
          </div>
        )}
      </div>
      </div>
      )}
      {sounds(editingView)}
    </div>
  );
}

/** "Newer design in library" and its Update (live-publishing O4). A design that drops a field cues
 *  use names it first: the first press arms, the second takes it. */
function DesignUpdate({ update, disabled }: { update: { dropped: string | null; run: () => Promise<void> }; disabled: boolean }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <div className="pd-design-update hint" data-testid="newer-design">
      <span>Newer design in library</span>{' '}
      <button
        type="button"
        className={armed ? 'armed' : undefined}
        disabled={disabled || busy}
        onClick={() => {
          if (update.dropped && !armed) { setArmed(true); return; }
          setArmed(false);
          setBusy(true);
          void update.run().finally(() => setBusy(false));
        }}
        data-testid="design-update"
      >
        {armed && update.dropped ? `${update.dropped} Update?` : 'Update'}
      </button>
    </div>
  );
}

/** How deep and how many of a bracket's paths the review offers (OS5b, B21). */
const BRACKET_OFFER_BOUNDS = { depth: 12, max: 1000 };

/** What each bracket field means, as the review names it. */
const BRACKET_FIELD_WORDS: Record<BracketFieldKey, string> = {
  bracket: 'Bracket',
  bracketTitle: 'Bracket title',
  stage: 'Stage',
  round: 'Round',
  roundName: 'Round name',
  match: 'Match id',
  status: 'Status',
  aName: 'Player A',
  aRace: 'A race',
  aSeed: 'A seed',
  aScore: 'A score',
  aLeague: 'A league',
  bName: 'Player B',
  bRace: 'B race',
  bSeed: 'B seed',
  bScore: 'B score',
  bLeague: 'B league',
  name: 'Player',
  race: 'Race',
  seed: 'Seed',
  score: 'Score',
  league: 'League',
};

/** A select of a sample's keys, with "not mapped" first and a stored key kept in view. */
function KeySelect({ value, keys, empty, onChange, label, testId }: { value: string | undefined; keys: string[]; empty: string; onChange: (path: string) => void; label: string; testId: string }) {
  return (
    <label className="row">
      <span>{label}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
        <option value="">{empty}</option>
        {(value && !keys.includes(value) ? [...keys, value] : keys).map((k) => (
          <option key={k} value={k}>
            {k}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * Read as a bracket (obs-scenes OS5b, B1, B17 to B20): where the rows are (through `*` for nested
 * rows), whether a row is a whole match or one side, which field of a row means what, where the
 * bracket comes from, and a players section to join. All picked from the sample; the source keeps
 * it as its setting, and no site's field names are in code.
 */
function BracketSetting({ sample, adapter: stored, problem, onChange }: { sample: unknown; adapter: BracketAdapter | null; problem: string | null; onChange: (adapter: BracketAdapter | null) => void }) {
  const rowPaths = useMemo(() => bracketRowPaths(sample), [sample]);
  const sectionPaths = useMemo(() => bracketSectionPaths(sample), [sample]);
  const rows = stored && typeof stored.rows === 'string' ? stored.rows : null;
  const rowKeys = useMemo(() => (rows === null ? [] : bracketRowKeys(sample, rows)), [sample, rows]);
  const section = stored?.players && typeof stored.players.at === 'string' ? stored.players.at : null;
  const sectionKeys = useMemo(() => (section === null ? [] : bracketSectionKeys(sample, section)), [sample, section]);
  if (!stored && rowPaths.length === 0) return null;
  // A setting this build cannot edit (a later version, or not the shape it writes) is shown with
  // its problem and kept as it is; a later version cannot even be turned off here (B1).
  const raw = stored as unknown as { rows?: unknown; fields?: unknown } | null;
  const editable = raw !== null && typeof raw.rows === 'string' && typeof raw.fields === 'object' && raw.fields !== null && !Array.isArray(raw.fields);
  const later = stored !== null && readSourceAdapter(stored).status === 'read-only';
  const adapter = editable ? stored : null;

  const set = (key: BracketFieldKey, path: string) => {
    if (!adapter) return;
    const fields = { ...adapter.fields } as Record<string, string>;
    if (path === '') delete fields[key];
    else fields[key] = path;
    onChange({ ...adapter, fields: fields as BracketAdapter['fields'] });
  };
  const without = <K extends keyof BracketAdapter>(a: BracketAdapter, key: K): BracketAdapter => {
    const { [key]: _gone, ...rest } = a;
    return rest as BracketAdapter;
  };
  /** Each `*` of the rows path, by the path up to it: a level the bracket can come from (B19). */
  const levels = adapter ? adapter.rows.split('.').flatMap((seg, i, all) => (seg === '*' ? [all.slice(0, i + 1).join('.')] : [])) : [];
  const mode = adapter?.rowsAre === 'sides' ? 'sides' : 'matches';
  return (
    <fieldset className="pd-field" data-testid="cue-connect-bracket">
      <label>
        <input
          type="checkbox"
          checked={stored !== null}
          disabled={later}
          onChange={(e) => onChange(e.target.checked ? ({ v: 1, name: 'bracket', rows: rowPaths[0] ?? '', fields: {} } as unknown as BracketAdapter) : null)}
          data-testid="cue-connect-bracket-on"
        />{' '}
        Read as a bracket
      </label>
      {adapter && (
        <>
          <label className="row">
            <span>Rows</span>
            <select
              value={adapter.rows}
              // Another place for the rows: its levels and its keys are another's too.
              onChange={(e) => onChange({ ...without(adapter, 'bracketLevel'), rows: e.target.value })}
              data-testid="cue-connect-bracket-rows"
            >
              {[...new Set([...rowPaths, adapter.rows])].map((p) => (
                <option key={p} value={p}>
                  {p === '' ? 'The whole answer' : p}
                </option>
              ))}
            </select>
          </label>
          <label className="row">
            <span>Each row is</span>
            <select
              value={mode}
              // A row's fields mean other things in the other mode: they start again.
              onChange={(e) => onChange({ ...without(adapter, 'rowsAre'), ...(e.target.value === 'sides' ? { rowsAre: 'sides' as const } : {}), fields: {} })}
              data-testid="cue-connect-bracket-rows-are"
            >
              <option value="matches">A whole match</option>
              <option value="sides">One side of a match</option>
            </select>
          </label>
          {levels.length > 0 && (
            <label className="row">
              <span>Bracket</span>
              <select
                value={adapter.bracketLevel ?? ''}
                onChange={(e) => {
                  const level = Number(e.target.value);
                  if (!e.target.value) return onChange(without(adapter, 'bracketLevel'));
                  const fields = { ...adapter.fields };
                  delete fields.bracket;
                  onChange({ ...adapter, fields, bracketLevel: level });
                }}
                data-testid="cue-connect-bracket-level"
              >
                <option value="">From a field</option>
                {levels.map((path, i) => (
                  <option key={path} value={i + 1}>
                    Its place in {path}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="row">
            <span>Round order</span>
            <select
              value={adapter.roundOrder ?? ''}
              onChange={(e) => onChange(e.target.value ? { ...adapter, roundOrder: e.target.value as 'ascending' | 'descending' } : without(adapter, 'roundOrder'))}
              data-testid="cue-connect-bracket-round-order"
            >
              <option value="">As the feed gives them</option>
              <option value="descending">Highest round number first</option>
              <option value="ascending">Lowest round number first</option>
            </select>
          </label>
          {FIELDS_FOR[mode]
            .filter((key) => !(key === 'bracket' && adapter.bracketLevel))
            .map((key) => (
              <KeySelect key={key} label={BRACKET_FIELD_WORDS[key]} value={adapter.fields[key]} keys={rowKeys} empty="Not in the rows" onChange={(path) => set(key, path)} testId={`cue-connect-bracket-${key}`} />
            ))}
          {(sectionPaths.length > 0 || adapter.players) && (
            <label className="row">
              <span>Players list</span>
              <select
                value={adapter.players?.at ?? ''}
                onChange={(e) => (e.target.value ? onChange({ ...adapter, players: { at: e.target.value, fields: {} as { name: string } } }) : onChange(without(adapter, 'players')))}
                data-testid="cue-connect-bracket-players"
              >
                <option value="">None</option>
                {[...new Set([...sectionPaths, ...(adapter.players ? [adapter.players.at] : [])])].map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
          )}
          {adapter.players &&
            PLAYER_FIELD_KEYS.map((key: PlayerFieldKey) => (
              <KeySelect
                key={key}
                label={`Players list: ${BRACKET_FIELD_WORDS[key].toLowerCase()}`}
                value={adapter.players!.fields[key]}
                keys={sectionKeys}
                empty="Not in the list"
                onChange={(path) => {
                  const fields = { ...adapter.players!.fields } as Record<string, string>;
                  if (path === '') delete fields[key];
                  else fields[key] = path;
                  onChange({ ...adapter, players: { at: adapter.players!.at, fields: fields as { name: string } } });
                }}
                testId={`cue-connect-bracket-players-${key}`}
              />
            ))}
        </>
      )}
      {stored && problem && (
        <p className="status-warn" data-testid="cue-connect-bracket-problem">
          {problem}
        </p>
      )}
    </fieldset>
  );
}
