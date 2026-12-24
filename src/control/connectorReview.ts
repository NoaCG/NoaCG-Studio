// THE CONNECT REVIEW FOR A CONNECTOR (docs/work-specs/playout-api-mapping/spec.md, E5.2): what a
// JSON sample offers a graphic's fields, and the one write a confirmation makes.
//
// A sample is read for the review only (the agent's `op: "sample"`, or the hosted fetcher for a
// public endpoint) and never applied: the review evaluates it with the one shared evaluator
// (./sourceMapping.ts `projectSource`) for the PREVIEW monitor, exactly as the route will evaluate
// the provider's answers once the mapping is saved.
//
// Ordinary operation needs no path syntax: every value in the sample is offered under its own
// words ("home score"), a list of records to a list field with its columns picked from the
// records' keys, and the C1/C5 matcher (model/productionData `proposeMapping`) proposes a match
// per field, a key naming the field first. The confirmation persists a v 1 recipe in the
// source's `config.mapping`, rebuilt from known keys only and let through only when
// `readSourceRecipe` reads it, so no other key (a token, say) can sit in a show or an export.
//
// Pure: no DOM, no storage. The write itself is model/shows.ts `connectConnectorSource`, which
// fences it on the configuration this review read. scripts/connector-review.test.mjs drives it.

import type { BracketAdapter } from './bracketAdapter.js';
import { mappingEntries, proposeMapping, RECIPE_VERSION, sourcePaths, sourcePrefix, withBindings, type BindingEntry, type MappingRow, type OfferedValue, type ProductionBindings, type RecipeFormat, type RecipeList, type RecipeValue, type SourceRecipe } from '../model/productionData.ts';
import type { FileChoice } from './fileSource.ts';
import { isObject, readExternalRegistration, readFileSettings, SEGMENT, type ExternalRegistration, type JsonSettings, type SourceListAdapter } from './externalSource.ts';
import { normalizeFeedAddress } from './feedSource.ts';
import { MAX_SEGMENTS, readSourceRecipe, scalarText } from './sourceMapping.ts';
/** What JSON is read from: a connector's address, or a file on the computer (./fileSource.ts). */
export type JsonKind = 'external' | 'file';

/** How much of a sample is offered, so a hostile one costs a bounded walk. */
export const MAX_OFFERS = 200;
export const MAX_COLLECTIONS = 20;
const MAX_VISITS = 20_000;

/** How many cells a row of each list carries (control/contentFormats.ts grammars). */
export const LIST_CELLS: Record<SourceListAdapter, number> = { lines: 1, schedule: 2, credits: 2 };

/** A list of records in the sample: offered to a list field, its columns picked from `keys`. */
export interface JsonCollection {
  /** The bound path, `external.<id>.<from>` or `file.<id>.<from>`. */
  path: string;
  from: string;
  label: string;
  /** The first record's keys holding a text, a number or true/false, in order. */
  keys: string[];
  /** The record key: a key every record carries with a value no other record has, or null. */
  id: string | null;
}

export interface JsonOffers {
  scalars: OfferedValue[];
  collections: JsonCollection[];
}

/** A leaf is a key of its own: `constructor` names a leaf, never what every object inherits. */
const hasOwn = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);

const words = (keys: string[]) => keys.join(' ').replace(/[_-]+/g, ' ').trim();

/** The record key of a list: `id` or `key` when unique, else the first unique key, else none. */
function recordKey(items: Record<string, unknown>[], keys: string[]): string | null {
  const unique = (key: string) => {
    const seen = new Set<unknown>();
    for (const item of items) {
      const v = item[key];
      if ((typeof v !== 'string' && (typeof v !== 'number' || !Number.isFinite(v))) || seen.has(v)) return false;
      seen.add(v);
    }
    return true;
  };
  const preferred = keys.filter((k) => /^(id|key)$/i.test(k));
  return [...preferred, ...keys.filter((k) => !preferred.includes(k))].find(unique) ?? null;
}

/**
 * What a sample offers, under its own words: every text, number or true/false value (a key that
 * names a field, `f0`, is that field's stable key), and every list of records. Values inside a
 * list are not offered one by one: a list is read whole, by its columns. Bounded: at most
 * MAX_OFFERS values and MAX_COLLECTIONS lists, as deep as a recipe path reads (MAX_SEGMENTS keys), and a walk of at most MAX_VISITS
 * values, so a hostile sample costs a bounded walk.
 */
export function jsonOffers(sourceId: string, sample: unknown, bounds: { depth?: number; max?: number } = {}, kind: JsonKind = 'external'): JsonOffers {
  const depth = bounds.depth ?? MAX_SEGMENTS;
  const max = bounds.max ?? MAX_OFFERS;
  const prefix = sourcePrefix(sourceId, kind);
  const scalars: OfferedValue[] = [];
  const collections: JsonCollection[] = [];
  let visits = 0;
  const walk = (value: Record<string, unknown>, keys: string[]) => {
    for (const [key, child] of Object.entries(value)) {
      if ((visits += 1) > MAX_VISITS || scalars.length >= max) return;
      if (!SEGMENT.test(key)) continue;
      const at = [...keys, key];
      const from = at.join('.');
      const text = scalarText(child);
      if (text !== null) {
        scalars.push({ path: `${prefix}.${from}`, label: words(at), sample: text, ...(/^f\d+$/.test(key) ? { key } : {}) });
      } else if (Array.isArray(child)) {
        if (collections.length >= MAX_COLLECTIONS || child.length === 0 || !child.every(isObject)) continue;
        visits += child.length;
        const items = child as Record<string, unknown>[];
        const fields = Object.keys(items[0]).filter((k) => SEGMENT.test(k) && scalarText(items[0][k]) !== null);
        if (fields.length > 0) collections.push({ path: `${prefix}.${from}`, from, label: words(at), keys: fields, id: recordKey(items, fields) });
      } else if (isObject(child) && at.length < depth) {
        walk(child, at);
      }
    }
  };
  if (isObject(sample)) walk(sample, []);
  // Each is called by the fewest trailing keys no other value shares ("home score", not "match
  // home score"), so the matcher finds a field titled with those words.
  const named = (paths: string[]) => {
    const keys = paths.map((p) => p.split('.').slice(2));
    // How many values end in each run of trailing keys, counted once.
    const ends = new Map<string, number>();
    for (const k of keys) for (let n = 1; n <= k.length; n += 1) ends.set(k.slice(-n).join('.'), (ends.get(k.slice(-n).join('.')) ?? 0) + 1);
    return keys.map((k) => {
      for (let n = 1; n < k.length; n += 1) if (ends.get(k.slice(-n).join('.')) === 1) return words(k.slice(-n));
      return words(k);
    });
  };
  named(scalars.map((s) => s.path)).forEach((label, i) => (scalars[i].label = label));
  named(collections.map((c) => c.path)).forEach((label, i) => (collections[i].label = label));
  return { scalars, collections };
}

/** The columns a list field reads by default: the record's keys after its record key, as many as
 *  a row of the list carries (the record key itself when there are not enough). */
export function defaultColumns(collection: JsonCollection, adapter: SourceListAdapter): string[] {
  const rest = collection.keys.filter((k) => k !== collection.id);
  const keys = rest.length >= LIST_CELLS[adapter] ? rest : collection.keys;
  return keys.slice(0, LIST_CELLS[adapter]);
}

/** A pick of columns that fits this list: keys its records carry. A pick made for another list
 *  (the field switched lists) does not. */
const fits = (collection: JsonCollection, picked: string[] | undefined): picked is string[] =>
  picked !== undefined && picked.length > 0 && picked.every((k) => collection.keys.includes(k));

/** What the source already reads for a leaf from this list, when it does. */
export const storedList = (collection: JsonCollection, stored: RecipeValue | RecipeList | undefined): RecipeList | undefined =>
  stored && 'columns' in stored && stored.from === collection.from ? stored : undefined;

/**
 * The columns a list field reads: the operator's pick when it fits this list, else what the source
 * already reads for this leaf from this list (a reconnect keeps them), else the defaults.
 */
export function columnsFor(
  collection: JsonCollection,
  adapter: SourceListAdapter,
  picked: string[] | undefined,
  stored: RecipeValue | RecipeList | undefined,
): string[] {
  if (fits(collection, picked)) return picked;
  const kept = storedList(collection, stored);
  if (kept) return kept.columns.map((c) => c.from);
  return defaultColumns(collection, adapter);
}

/** What a list already reads for a key at a place: a list can read one key twice, in two formats (a
 *  date and a time), so its own place comes first. */
export const storedColumn = (list: RecipeList | undefined, from: string, at: number): RecipeValue | undefined =>
  list?.columns[at]?.from === from ? list.columns[at] : list?.columns.find((c) => c.from === from);

/** An output with the format the review sets for `key` (null: as sent), or as it is. */
function withFormat(output: RecipeValue, formats: Record<string | number, RecipeFormat | null> | undefined, key: string | number): RecipeValue {
  if (!formats || !hasOwn(formats, String(key))) return output;
  const { format: _replaced, ...rest } = output;
  const format = formats[key];
  return format ? { ...rest, format } : rest;
}

/**
 * A list leaf's output: what the source already reads is kept whole (its filter, sort and limit,
 * which this review has no controls for), its columns replaced only by a pick that fits and their
 * formats only where the review sets one; a list it does not read yet starts from its record key
 * and the columns.
 */
function listOutput(
  collection: JsonCollection,
  adapter: SourceListAdapter,
  picked: string[] | undefined,
  stored: RecipeValue | RecipeList | undefined,
  formats?: Record<number, RecipeFormat | null>,
): RecipeList {
  const kept = storedList(collection, stored);
  const columns = columnsFor(collection, adapter, picked, stored).map((from, i) => withFormat(storedColumn(kept, from, i) ?? { from }, formats, i));
  if (kept) return { ...kept, columns };
  return { from: collection.from, ...(collection.id ? { id: collection.id } : {}), columns };
}

/**
 * The review's proposal, field by field: a list field (`adapters` names its list) is matched
 * against the sample's lists, every other field against its values. `holds` says whether a field
 * can take a value's text (a number field does not take "abc"); `refuses` names a field prepared
 * messages use. Rows come back in the fields' order.
 */
export function proposeConnector(
  fields: { key: string; label: string }[],
  offers: JsonOffers,
  current: Record<string, string>,
  adapters: Record<string, SourceListAdapter>,
  refuses: (fieldId: string) => boolean,
  holds: (fieldId: string, text: string) => boolean,
): MappingRow[] {
  const lists = fields.filter((f) => adapters[f.key]);
  const values = fields.filter((f) => !adapters[f.key]);
  const listOffers: OfferedValue[] = offers.collections.map((c) => ({ path: c.path, label: c.label, sample: '' }));
  const rows = new Map<string, MappingRow>();
  for (const row of proposeMapping(values, offers.scalars, current, refuses, holds)) rows.set(row.fieldId, row);
  for (const row of proposeMapping(lists, listOffers, current, refuses)) rows.set(row.fieldId, row);
  // A single list in the sample is the list field's one candidate, whatever it is called.
  for (const f of lists) {
    const row = rows.get(f.key)!;
    if (row.status === 'unmatched' && offers.collections.length === 1) rows.set(f.key, { ...row, status: 'name', path: offers.collections[0].path, candidates: [offers.collections[0].path] });
  }
  return fields.map((f) => rows.get(f.key)!);
}

/** A connector source's record, as the review reads it and as the write leaves it. */
export interface ConnectorSource {
  id: string;
  kind: 'external';
  label: string;
  config: { v: 1; configRevision: number; endpoint: string; lists?: Record<string, SourceListAdapter>; mapping?: SourceRecipe; read?: { everyMs: number }; adapter?: BracketAdapter };
  paused?: boolean;
  /** Registered for its agent before any field followed it (model/shows.ts `ExternalShowSource`). */
  registered?: true;
}

/** A JSON file's record: the file, and the same settings as a connector's. */
export interface JsonFileSource {
  id: string;
  kind: 'file';
  label: string;
  config: FileChoice & { shape: 'values'; v: 1; configRevision: number; lists?: Record<string, SourceListAdapter>; mapping?: SourceRecipe };
  paused?: boolean;
}

/** The address a trusted agent could read, or null: https on any port and any host, with no user
 *  name or password in it (./externalSource.ts `parseConnectorConfig` takes the same). */
export function agentAddress(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
  url.hash = '';
  return url.href;
}

/** A query name that carries a key. The record is synced and published, so a key never goes in it:
 *  it is the agent's own credential (docs/DATA_API.md `credentialRef`). */
const KEY_IN_QUERY = /^(x[-_])?(api|access|auth|client|subscription)?[-_]?(key|token|secret|auth|password|sig|signature)$/i;

/**
 * The record of a source only its agent can read (a private address, or one behind a credential),
 * written before any sample: the agent can claim only a source the production already lists.
 * `taken` are the production's source ids.
 */
export function agentRegistration(o: { id: string; label: string; endpoint: string; taken: readonly string[] }): { source: ConnectorSource } | { error: string } {
  const id = o.id.trim();
  const endpoint = agentAddress(o.endpoint);
  if (endpoint === null) return { error: 'An agent reads https addresses only.' };
  if ([...new URL(endpoint).searchParams.keys()].some((name) => KEY_IN_QUERY.test(name))) return { error: 'This address carries a key. Remove it here and give it to the agent as its credential.' };
  const source: ConnectorSource = { id, kind: 'external', label: o.label.trim() || id, config: { v: 1, configRevision: 1, endpoint }, registered: true };
  if (!readExternalRegistration(source).ok) return { error: 'The source id takes letters, digits, _ and - only, 64 at most, and starts with a letter or digit.' };
  if (o.taken.includes(id)) return { error: `This production already has a source with the id ${id}.` };
  return { source };
}

export type ConnectorPlan =
  | {
      /** The record to write: a reused source's configuration replaced, a new one added. */
      source: ConnectorSource | JsonFileSource;
      entries: BindingEntry[];
      /** The reused source's configuration as read (JSON), which the write is fenced on; null for a new one. */
      fence: string | null;
      /** The bindings as the write would leave them, for the preview. */
      bindings: ProductionBindings;
    }
  | {
      error: string;
      /** Set when an explicit replace (`replace: true`) may write over the unreadable stored
       *  recipe: the graphics whose reading of the source it would change, by name. */
      replaces?: string[];
    };

/**
 * What of a stored recipe this build can still use: every output when it reads, else, when it was
 * made for this source and config revision, each output that reads on its own. `lost` names the
 * leaves whose output cannot be read, none for a recipe made for another source or revision (it
 * applies nowhere), or is null when its outputs cannot be told apart (a later version, no outputs).
 */
export function usableOutputs(raw: unknown, sourceId: string, configRevision: number | undefined): { outputs: Record<string, RecipeValue | RecipeList>; lost: string[] | null } {
  const read = readSourceRecipe(raw, sourceId, configRevision);
  if (read.status === 'none') return { outputs: {}, lost: [] };
  if (read.status === 'ok') return { outputs: { ...read.recipe.outputs }, lost: [] };
  const r = isObject(raw) ? raw : {};
  if (read.status === 'read-only' || r.v !== RECIPE_VERSION) return { outputs: {}, lost: null };
  // Made for another source or config revision, it applies nowhere: nothing it holds is lost.
  if (r.sourceId !== sourceId || r.configRevision !== configRevision) return { outputs: {}, lost: [] };
  if (!isObject(r.outputs)) return { outputs: {}, lost: null };
  const outputs: Record<string, RecipeValue | RecipeList> = {};
  const lost: string[] = [];
  for (const [leaf, output] of Object.entries(r.outputs)) {
    const one = readSourceRecipe({ v: RECIPE_VERSION, sourceId, configRevision, outputs: { [leaf]: output } }, sourceId, configRevision);
    if (one.status === 'ok') outputs[leaf] = one.recipe.outputs[leaf];
    else lost.push(leaf);
  }
  return { outputs, lost };
}

/** How a source is read once a review is saved: what the review sets (null for none), else what the
 *  source holds. `shaped`: an adapter's values are read by their own path, with no recipe output,
 *  so no format either. */
export function plannedRead<A>(
  stored: { read?: { everyMs: number }; adapter?: A } | null,
  set: { read?: { everyMs: number } | null; adapter?: A | null },
): { read: { everyMs: number } | undefined; adapter: A | undefined; shaped: boolean } {
  const read = set.read === undefined ? stored?.read : (set.read ?? undefined);
  const adapter = set.adapter === undefined ? stored?.adapter : (set.adapter ?? undefined);
  return { read, adapter, shaped: Boolean(read && adapter !== undefined) };
}

/**
 * The one write a confirmation makes: the reviewed mapping's bindings and the recipe for every
 * leaf of the source still bound after them. This graphic's leaves read what the review chose (a
 * value its own path, a list its columns and record key); another graphic's keep their output as
 * stored. A reused source keeps its config revision, so the recipe is stamped with it; a new one
 * starts at 1. The configuration is rebuilt from known keys only and the recipe let through only
 * when `readSourceRecipe` reads it. A stored recipe it cannot read (made for another source or
 * config revision, malformed) refuses the save, naming the graphics whose reading it would change,
 * and is written over only on an explicit `replace`: then each output that still reads on its own
 * is kept, the rest dropped, and a list another graphic reads starts again from its record key and
 * default columns. A recipe of a later version is always refused (it is read-only here).
 */
export function connectorPlan(o: {
  graphic: string;
  bindings: ProductionBindings | undefined;
  /** The source as stored (reused), or the new one's id, label and endpoint. */
  source: { id: string; label: string; endpoint?: string; config?: unknown; paused?: boolean; /** The file, for JSON read from one. */ file?: FileChoice };
  rows: MappingRow[];
  choices: Record<string, string | null>;
  collections: JsonCollection[];
  adapters: Record<string, SourceListAdapter>;
  columns: Record<string, string[]>;
  /** The formats this review sets, by leaf (null: as sent); any other leaf keeps what it holds. */
  formats?: Record<string, RecipeFormat | null>;
  /** The same for the columns of a list field, by field and the column's place. */
  columnFormats?: Record<string, Record<number, RecipeFormat | null>>;
  /** Whether NoaCG reads the endpoint itself (obs-scenes OS5a): an interval, null for its agent
   *  only, or absent to keep what the source holds (R13). Never moves the config revision. */
  read?: { everyMs: number } | null;
  /** The adapter a NoaCG read goes through (obs-scenes OS5b, B2): a setting, null for none, or
   *  absent to keep what the source holds. Kept only beside `read`; never moves the revision. */
  adapter?: BracketAdapter | null;
  /** The operator's explicit replace of a stored recipe this build cannot read. */
  replace?: boolean;
}): ConnectorPlan {
  const { id } = o.source;
  // A reused source is read the way the route reads it; a new one starts at config revision 1.
  const { file } = o.source;
  const noun = file ? 'file' : 'connector';
  const reused = o.source.config === undefined ? null : file ? readFileSettings(o.source.config) : readExternalRegistration({ id, kind: 'external', config: o.source.config });
  if (reused && !reused.ok) return { error: `This ${noun} has no configuration this build reads.` };
  const stored: (JsonSettings & Partial<ExternalRegistration>) | null = reused?.ok ? reused.registration : null;
  const configRevision = stored ? stored.configRevision : 1;
  const prefix = `${sourcePrefix(id, file ? 'file' : 'external')}.`;
  const entries = mappingEntries(o.graphic, o.rows, o.choices);
  const after = withBindings(o.bindings ?? {}, entries, () => false).bindings;
  const bound = new Set(sourcePaths(after, id).map((p) => p.path.slice(prefix.length)));

  // What the source already holds, for the leaves another graphic still reads.
  const before = stored ? readSourceRecipe(stored.mapping, id, configRevision) : null;
  const refusal = (why: string) => `This ${noun}'s saved mapping cannot be read here (${why}). It is kept as it is: saving would drop how its fields read it.`;
  // A later version is read-only here: never replaced.
  if (before?.status === 'read-only') return { error: refusal(`it is version ${before.version}, a later one`) };
  // An unreadable one is replaced only explicitly: its unreadable outputs (another graphic's
  // reading of a leaf, a format) cannot be carried over, so a new recipe drops them.
  const usable = stored ? usableOutputs(stored.mapping, id, configRevision) : { outputs: {}, lost: [] as string[] };
  const outputs: Record<string, RecipeValue | RecipeList> = {};
  const lists: Record<string, SourceListAdapter> = {};
  for (const [leaf, out] of Object.entries(usable.outputs)) if (bound.has(leaf)) outputs[leaf] = out;
  for (const [leaf, adapter] of Object.entries(stored?.lists ?? {})) if (bound.has(leaf)) lists[leaf] = adapter;

  const byPath = new Map(o.collections.map((c) => [c.path, c]));
  // Only the fields this review shows can change how a leaf is read, and only so far as it says:
  // a leaf the source already reads keeps its output (a format, fallback, filter or sort made
  // through the API, a field the graphic no longer has, another graphic's reading of a shared
  // leaf), a list's columns follow a pick that fits it, and a leaf it does not read yet is added.
  // NoaCG's read, and an adapter beside it (OS5b, B2). A leaf of an adapter's shape is read by its
  // own path, at any depth: it gets no recipe output, whose paths take at most MAX_SEGMENTS keys.
  const { read: noacg, adapter: kept, shaped } = plannedRead(stored, o);
  const reviewed = new Set(o.rows.map((r) => r.fieldId));
  const mine = sourcePaths(after, id).filter((p) => p.graphic === o.graphic && reviewed.has(p.fieldId));
  for (const { fieldId, path } of mine) {
    const leaf = path.slice(prefix.length);
    const adapter = o.adapters[fieldId];
    const collection = byPath.get(path);
    const stored = hasOwn(usable.outputs, leaf) ? usable.outputs[leaf] : undefined;
    if (adapter && collection) {
      outputs[leaf] = listOutput(collection, adapter, o.columns[fieldId], stored, o.columnFormats?.[fieldId]);
      lists[leaf] = adapter;
    } else if (!adapter && !shaped) {
      if (!stored) {
        outputs[leaf] = { from: leaf };
        delete lists[leaf];
      }
      const output = outputs[leaf];
      if (!('columns' in output)) outputs[leaf] = withFormat(output, o.formats, leaf);
    }
  }

  if (before?.status === 'invalid') {
    const losing = (leaf: string) => usable.lost === null || usable.lost.includes(leaf);
    if (!o.replace) {
      // Who reads a leaf whose output goes: another graphic, or a field of this one the review
      // does not show (the review's own rows are remade as it shows them).
      const replaces = sourcePaths(after, id)
        .filter((p) => losing(p.path.slice(prefix.length)) && !(p.graphic === o.graphic && reviewed.has(p.fieldId)))
        .map((p) => p.graphic);
      return { error: refusal(before.error), replaces: [...new Set(replaces)].sort() };
    }
    // A list left with no output would be read whole, every key of every record: it starts again
    // from its record key and default columns, so the sample must carry it.
    for (const leaf of bound) {
      if (hasOwn(outputs, leaf) || !hasOwn(lists, leaf)) continue;
      const collection = byPath.get(`${prefix}${leaf}`);
      if (!collection) return { error: `This mapping cannot be replaced: the sample has no ${leaf} list.` };
      outputs[leaf] = listOutput(collection, lists[leaf], undefined, undefined);
    }
  }

  const recipe: SourceRecipe | undefined = Object.keys(outputs).length > 0 ? { v: 1, sourceId: id, configRevision, outputs } : undefined;
  const read = readSourceRecipe(recipe, id, configRevision);
  if (read.status === 'invalid' || read.status === 'read-only') return { error: `This mapping cannot be saved: ${read.status === 'invalid' ? read.error : 'a later version'}.` };
  const settings = {
    ...(Object.keys(lists).length > 0 ? { lists } : {}),
    ...(recipe ? { mapping: recipe } : {}),
  };
  const fence = stored ? JSON.stringify(o.source.config) : null;
  const paused = o.source.paused ? { paused: true } : {};
  if (file) return { source: { id, kind: 'file', label: o.source.label, config: { ...file, shape: 'values', v: 1, configRevision, ...settings }, ...paused }, entries, fence, bindings: after };
  const config: ConnectorSource['config'] = { v: 1, configRevision, endpoint: stored?.endpoint ?? o.source.endpoint ?? '', ...settings };
  if (noacg) config.read = { everyMs: noacg.everyMs };
  if (shaped) config.adapter = kept as BracketAdapter;
  return {
    source: { id, kind: 'external', label: o.source.label, config, ...paused },
    entries,
    fence,
    bindings: after,
  };
}

/** Bound paths of this source whose input a new sample no longer carries: the mapping needs
 *  repair. The input is what the saved recipe reads for the leaf (`from`, which may differ from the
 *  leaf's own name), else the leaf itself. They keep their binding (and their field its last
 *  value) until the operator picks another. */
export function needsRepair(
  current: Record<string, string>,
  sourceId: string,
  offers: JsonOffers,
  outputs: Record<string, RecipeValue | RecipeList> = {},
  kind: JsonKind = 'external',
): Set<string> {
  const prefix = `${sourcePrefix(sourceId, kind)}.`;
  const offered = new Set([...offers.scalars.map((s) => s.path), ...offers.collections.map((c) => c.path)]);
  const input = (path: string) => {
    const leaf = path.slice(prefix.length);
    return hasOwn(outputs, leaf) ? `${prefix}${outputs[leaf].from}` : path;
  };
  return new Set(Object.entries(current).filter(([, path]) => path.startsWith(prefix) && !offered.has(input(path))).map(([fieldId]) => fieldId));
}

// ── Reading a sample ───────────────────────────────────────────────────────────────────────────

/** How long the review waits on an agent's sample, and how often it asks whether it came. The
 *  agent hears the ask at its next claim renewal or report, within about 15 seconds. */
export const SAMPLE_WAIT_MS = 45_000;
export const SAMPLE_POLL_MS = 1_500;

export type SampleRead = { ok: true; sample: unknown; via: 'agent' | 'hosted' } | { ok: false; error: string; fix: string };

type Fetcher = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; json: () => Promise<unknown> }>;

const failed = (error: string, fix: string): SampleRead => ({ ok: false, error, fix });
const OFFLINE = failed('NoaCG could not be reached', 'Check this computer is online.');

/**
 * One sample for the review, never applied. A registered source of a published production (`key`
 * and `sourceId`) is asked through `/api/data/source`: when an agent holds it, the agent reads the
 * provider with its own credential and the review waits for what it posts (the browser never holds
 * the provider's credential). Otherwise (no agent, or any refusal of the source), and for a new
 * endpoint, the hosted fetcher reads the public address (`/api/data/feed?as=json`, the feed reader's guard).
 * A source only its agent can read (`agentOnly`, or an address the hosted fetcher never takes) says
 * what is missing instead of the hosted refusal. `wait` is the timer.
 */
export async function readConnectorSample(o: {
  fetcher: Fetcher;
  endpoint: string;
  key?: string | null;
  sourceId?: string | null;
  agentOnly?: boolean;
  wait: (ms: number) => Promise<void>;
  now: () => number;
  signal?: AbortSignal;
}): Promise<SampleRead> {
  const answer = async (url: string, init?: Parameters<Fetcher>[1]): Promise<{ status: number; body: Record<string, unknown> } | null> => {
    try {
      const response = await o.fetcher(url, { ...init, signal: o.signal });
      const body = await response.json().catch(() => ({}));
      return { status: response.status, body: isObject(body) ? body : {} };
    } catch {
      return null;
    }
  };
  let agentGap = failed('no agent is reading it', 'Publish this production and start its agent, then read again.');
  if (o.key && o.sourceId) {
    const ask = (asked: string | null) =>
      answer('/api/data/source', {
        method: 'POST',
        headers: { authorization: `Bearer ${o.key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ v: 1, op: 'sample', sourceId: o.sourceId, ...(asked ? { asked } : {}) }),
      });
    const first = await ask(null);
    if (!first) return OFFLINE;
    if (first.body.waiting === true && typeof first.body.asked === 'string') {
      const until = o.now() + SAMPLE_WAIT_MS;
      while (o.now() < until && !o.signal?.aborted) {
        await o.wait(SAMPLE_POLL_MS);
        if (o.signal?.aborted) break;
        const next = await ask(first.body.asked);
        if (!next) return OFFLINE;
        if (next.body.ok === true) return { ok: true, sample: next.body.sample, via: 'agent' };
        if (next.body.waiting !== true) break;
      }
      return failed('its agent did not answer', 'Check the agent is running, then read again.');
    }
    agentGap =
      first.body.agent === false
        ? failed('no agent is reading it', 'Start its agent, then read again.')
        : first.body.refused === 'gone'
          ? failed('the published production does not have this source yet', 'Read again in a moment.')
          : failed(typeof first.body.message === 'string' ? first.body.message.replace(/\.$/, '') : `NoaCG could not ask its agent (${first.status})`, 'Read again in a moment.');
    // No agent holds it, or the production cannot use its record yet (not synced, say): the
    // public address is read the hosted way, which needs nothing of the production.
  }
  if (o.signal?.aborted) return OFFLINE;
  // An address the hosted fetcher never takes (another port, say) is its agent's alone.
  if (o.sourceId && 'error' in normalizeFeedAddress(o.endpoint)) return agentGap;
  const hosted = await answer(`/api/data/feed?as=json&url=${encodeURIComponent(o.endpoint)}`);
  if (!hosted) return OFFLINE;
  if (hosted.status === 429) return failed('too many reads from this computer', 'Read again in a moment.');
  if (hosted.body.ok === true) return { ok: true, sample: hosted.body.sample, via: 'hosted' };
  if (o.agentOnly) return agentGap;
  return failed(typeof hosted.body.error === 'string' ? hosted.body.error : `NoaCG answered ${hosted.status}`, typeof hosted.body.fix === 'string' ? hosted.body.fix : 'Read again in a moment.');
}
