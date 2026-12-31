// A PRODUCTION DELIVERED WITH ITS GRAPHICS (docs/AGENT_SAVE.md §11): the production record the
// set door writes when a delivery names a production destination (`noacg save a b c
// --production <name>`, api/_lib/me/graphicSets.ts).
//
// It is the record the studio itself makes when a set of graphics becomes a production
// (model/templateSet.ts, packs/graphicsPack.ts `installPack`): a new production holding a POOL
// entry per library graphic - a copy of its template, linked back by `graphicId`, on its own layer
// number - and the cue RUNDOWN over that pool. Built here, rather than by calling the model's
// mutators, because the server has no browser storage to run them in; the rules are the model's:
//
//   - layers: a layer the request names, else the next free number from 20 up (`nextFreeLayer`),
//     so no two graphics of the production start on one layer;
//   - cues: the request's ordered rundown, each row's values over its graphic's field defaults
//     (`setShowCues`), then one default row for a graphic the rundown never names, so every pool
//     graphic is reachable (`installPack`); without a rundown, one seeded cue per graphic in order
//     (`addGraphicToShow`).
//
// PURE: no storage, no clock, no ids of its own - the caller passes them - so the server's record
// and the mapping tests (scripts/production-delivery.test.mjs) see the same function. Nothing here
// publishes or plays: the record carries no slugs, so it is an unpublished production like any new
// one.

import type { SpxTemplate, TemplateType } from './types';
// Pure and import-free (./productionHandover.ts), so the server still typechecks this file alone.
import { gatheredOrder, handoverRows, hasHandover, resolveHandover, type HandoverMode, type HandoverFolder, type HandoverPin } from './productionHandover.js';
// Imports nothing at runtime either: the pins go into the profile's own canonical form.
import { outAfter } from './cueLength.js';
import { withPinnedGraphic, withPinnedItem, type ShowProfile } from './profile.js';
import { connectSheets, hasDeliveredData, type DeliveredData, type DeliveredSource } from './deliveredData.js';
import type { JsonObject, ProductionBindings } from './productionData.js';
import { deliveredControl, deliveredDestinations, type DeliveredDevice, type ShowRow } from './deliveredCues.js';
import type { HeldControlV1, OscDestination, WantedFileV1 } from './controlCue.js';
import { onlyPressed } from './onlyPressed.js';

// The record's shapes, written out: model/shows.ts `Show`, `ShowCue` and packets.ts `SavedGraphic`,
// narrowed to what this record holds. They are not imported because the server typechecks this
// file without the DOM, which shows.ts needs; the configured agent journey opens the record in the
// studio, which is what proves the two agree.

/** A pool entry (`SavedGraphic`). */
export interface DeliveredPoolEntry {
  id: string;
  name: string;
  type: TemplateType;
  savedAt: string;
  /** The copy's design stamp (live-publishing G1): set equal to `savedAt` on an add to an existing
   *  production, so the copy reads as stamped, as the studio's own add writes it. */
  designAt?: string;
  template: SpxTemplate;
  graphicId: string;
  layer: number;
}

/** A rundown row (`ShowCue`). */
export interface DeliveredCueRow {
  id: string;
  sourceId: string;
  label: string;
  values: Record<string, string>;
  note?: string;
  /** The folder it is in (`ShowCue.folderId`), when the delivery handed folders over. */
  folderId?: string;
  /** Its timed end (`ShowCue.auto`), when the delivery gave it a duration. */
  auto?: { after: number; then: 'out' };
  /** A row that is no graphic (./deliveredCues.ts): a locked message or a wanted file; `sourceId` is ''. */
  source?: 'control';
  control?: HeldControlV1 | WantedFileV1;
}

/** A folder the delivery handed over (`ShowFolder`): never `collapsed`, which is per browser. */
export interface DeliveredFolder {
  id: string;
  name: string;
  mode: HandoverMode;
}

/** The production record (`Show`, version 2), as a new unpublished production has it. */
export interface DeliveredShow {
  id: string;
  name: string;
  version: 2;
  graphics: DeliveredPoolEntry[];
  cues: DeliveredCueRow[];
  /** The handed-over folders (show-control-surfaces AC-6), only when there are any. */
  folders?: DeliveredFolder[];
  /** The control profile holding the handed-over pins (model/profile.ts canonical form), only
   *  when there are any: an empty profile is no profile. */
  profile?: ShowProfile;
  /** The handed-over shared data's starting tree and what follows it (./deliveredData.ts). */
  data?: JsonObject;
  bindings?: ProductionBindings;
  /** The Google Sheets its bindings follow (`Show.sources`), only when there are any. */
  sources?: DeliveredSource[];
  /** The devices its OSC cues send to (`Show.oscDestinations`), only when there are any. */
  oscDestinations?: OscDestination[];
  outputSetup: { v: 1; destinations: never[] };
  updatedAt: string;
}

/** One row of a delivered rundown: the graphic it cues, by its name in the delivery - or a device
 *  message or wanted file in its place. */
export interface DeliveredCue extends ShowRow {
  graphic?: string;
  label: string;
  values?: Record<string, string>;
  note?: string;
  /** Seconds on air, then Out; only when given, so a request without it hashes as before. */
  duration?: number;
}

/** What a delivery asks for: a production of this name (an existing one of the account's, by name
 *  or id, or else a new one), optionally with each graphic's layer (in the delivery's order) and an
 *  ordered rundown. `first`, only on an add to an existing production: the new cues go at the top of
 *  its rundown instead of the bottom. Present only when true, so the hash of every request made
 *  before it existed stays the same. */
export interface ProductionRequest extends DeliveredData {
  name: string;
  layers?: number[];
  cues?: DeliveredCue[];
  first?: true;
  /** Folders and pins over the rundown's cues by label (./productionHandover.ts), only on a new
   *  production and only when given, so every request made before them hashes the same. The shared
   *  data and its bindings (./deliveredData.ts) likewise. */
  folders?: HandoverFolder[];
  pins?: HandoverPin[];
  /** What the OSC rows send to, only on a new production and only when given. */
  devices?: DeliveredDevice[];
}

/** The rows that are no graphic's. */
export const showRows = (request: Pick<ProductionRequest, 'cues'>): DeliveredCue[] => (request.cues ?? []).filter((c) => c.graphic === undefined);

/** A library record the same delivery saves: its id, name and template. */
export interface DeliveredGraphic {
  id: string;
  name: string;
  template: SpxTemplate;
}

/** The default layer and the range a layer may take (model/shows.ts). */
const DEFAULT_LAYER = 20;
const MIN_LAYER = 1;
const MAX_LAYER = 100;

/** A cue's starting values: the template's own field defaults (model/shows.ts `seedValues`). */
function seedValues(template: SpxTemplate): Record<string, string> {
  const values: Record<string, string> = {};
  for (const f of template.fields) values[f.field] = f.value ?? '';
  return values;
}

/**
 * The cues a delivery brings for its pool entries (`entries[i]` is `graphics[i]`'s): the request's
 * rundown rows in order, each over its graphic's field defaults (`setShowCues`), then a default row
 * for a graphic the rundown never names; without a rundown, one seeded cue per graphic in order.
 * The rundown names graphics by the names they are saved under, whatever name their pool entry
 * took. A row naming none of them is answered as its reason.
 */
function rundownCues(entries: DeliveredPoolEntry[], graphics: DeliveredGraphic[], request: ProductionRequest, mintId: () => string, destinations: readonly OscDestination[] = []): DeliveredCueRow[] | string {
  const cue = (i: number, label: string, given: Pick<DeliveredCue, 'values' | 'note' | 'duration'> = {}): DeliveredCueRow => ({
    id: mintId(),
    sourceId: entries[i].id,
    label,
    values: { ...seedValues(graphics[i].template), ...(given.values ?? {}) },
    ...(given.note ? { note: given.note } : {}),
    ...(given.duration !== undefined ? { auto: outAfter(given.duration) } : {}),
  });
  const cues: DeliveredCueRow[] = [];
  for (const c of request.cues ?? []) {
    const control = c.graphic === undefined ? deliveredControl(c, destinations) : null;
    if (control) {
      cues.push({ id: mintId(), sourceId: '', source: 'control', label: c.label.trim(), values: {}, control, ...(c.note ? { note: c.note } : {}) });
      continue;
    }
    const i = graphics.findIndex((g) => g.name === c.graphic);
    if (i < 0) return `The cue "${c.label}" names "${c.graphic}", which is not in this delivery.`;
    cues.push(cue(i, c.label.trim() || entries[i].name, c));
  }
  const covered = new Set((request.cues ?? []).map((c) => c.graphic));
  graphics.forEach((g, i) => {
    if (!covered.has(g.name)) cues.push(cue(i, entries[i].name));
  });
  return cues;
}

/** The lowest layer not in `used`, from the default upward (model/shows.ts `nextFreeLayer`). */
function freeLayer(used: Set<number>): number {
  for (let n = DEFAULT_LAYER; n <= MAX_LAYER; n++) if (!used.has(n)) return n;
  for (let n = MIN_LAYER; n < DEFAULT_LAYER; n++) if (!used.has(n)) return n;
  return DEFAULT_LAYER;
}

/**
 * The production record for a delivery. `graphics` are the library records the same delivery
 * saves, in its order; `request` was shape-checked by the caller (every cue names one of them,
 * their names are unique). `mintId` mints the pool and cue ids; `at` is the server's clock.
 */
export function deliveredProduction(input: {
  id: string;
  at: string;
  request: ProductionRequest;
  graphics: DeliveredGraphic[];
  mintId: () => string;
}): DeliveredShow {
  const { request, graphics, mintId, at } = input;
  // A layer the request names is the graphic's; the rest take the free numbers around them.
  const used = new Set<number>();
  for (const layer of request.layers ?? []) if (Number.isInteger(layer)) used.add(layer);
  const pool: DeliveredPoolEntry[] = graphics.map((g, i) => {
    const asked = request.layers?.[i];
    const layer = asked !== undefined && Number.isInteger(asked) ? asked : freeLayer(used);
    used.add(layer);
    return {
      id: mintId(),
      name: g.name,
      type: g.template.type,
      savedAt: at,
      template: g.template,
      graphicId: g.id,
      layer,
    };
  });

  const destinations = deliveredDestinations(request.devices ?? [], mintId);
  const rows = rundownCues(pool, graphics, request, mintId, destinations);
  if (typeof rows === 'string') throw new Error(rows);
  const { cues, folders, profile } = handedOver(rows, graphics, request, mintId);

  return {
    id: input.id,
    name: request.name.trim(),
    version: 2,
    graphics: pool,
    cues,
    ...(folders ? { folders } : {}),
    ...(profile ? { profile } : {}),
    ...(request.data ? { data: request.data } : {}),
    ...connectSheets(request, mintId),
    ...(destinations.length ? { oscDestinations: destinations } : {}),
    outputSetup: { v: 1, destinations: [] },
    updatedAt: at,
  };
}

/**
 * The delivery's folders and pins over its built cues: each folder's cues gathered where the first
 * of them stands, the folders minted, the pins naming the cue and folder ids, as the studio's own
 * install makes them (packs/graphicsPack.ts). `request` was shape-checked, so a handover that does
 * not resolve here is a bug, thrown.
 */
function handedOver(rows: DeliveredCueRow[], graphics: DeliveredGraphic[], request: ProductionRequest, mintId: () => string): Pick<DeliveredShow, 'cues' | 'folders' | 'profile'> {
  if (!hasHandover(request)) return { cues: rows };
  const resolved = resolveHandover(handoverRows(request.cues ?? [], graphics.map((g) => g.name)), request);
  if (typeof resolved === 'string') throw new Error(resolved);
  const folders: DeliveredFolder[] = resolved.folders.map((f) => ({ id: mintId(), name: f.name, mode: f.mode }));
  const folderOf = new Map(resolved.folders.flatMap((f, j) => f.rows.map((r) => [r, folders[j].id] as const)));
  const cues = gatheredOrder(rows.length, resolved).map((r) => (folderOf.has(r) ? { ...rows[r], folderId: folderOf.get(r)! } : rows[r]));
  const profile = resolved.pins.reduce<ShowProfile | undefined>(
    (p, pin) => pin.kind === 'graphic'
      ? withPinnedGraphic(p, pin.graphic, true, graphics.map((g) => g.name))
      : withPinnedItem(p, pin.kind === 'cue' ? { kind: 'cue', id: rows[pin.row].id } : { kind: 'folder', id: folders[pin.folder].id }, true),
    undefined,
  );
  return { cues, ...(folders.length ? { folders } : {}), ...(profile ? { profile } : {}) };
}

// ── Added to an existing production (#3429) ────────────────────────────────────────────────

/** A stored production, as much of it as an add reads. Everything else in the record is carried
 *  over untouched by the database function, which changes only `graphics`, `cues` and `updatedAt`. */
export interface ExistingProduction {
  name?: unknown;
  updatedAt?: unknown;
  graphics?: ReadonlyArray<{ name?: unknown; layer?: unknown }>;
  cues?: ReadonlyArray<{ id?: unknown; label?: unknown; source?: unknown; auto?: { after?: unknown; then?: unknown } | null }>;
}

/** What an add writes: the pool entries and cues to put in, where the cues go, and the record's new
 *  `updatedAt`. Or the reason it cannot be added, with nothing written. */
export type ProductionAddition =
  | { ok: true; graphics: DeliveredPoolEntry[]; cues: DeliveredCueRow[]; first: boolean; updatedAt: string }
  | { ok: false; reason: string };

/** The lowest name not taken (model/poolIdentity.ts `freeName`, repeated here: this file imports no
 *  values, so the server typechecks it alone). */
function freePoolName(taken: Set<string>, base: string): string {
  let name = base;
  for (let n = 2; taken.has(name); n += 1) name = `${base} ${n}`;
  return name;
}

/** A graphic cue (model/controlCue.ts `cueKind`: no `source`). */
const isGraphicCue = (cue: { source?: unknown }): boolean => cue.source === undefined;

/** The production's new revision stamp: the server's clock, but always after the stored one, as a
 *  team save stamps (migration 0117). A device whose clock runs ahead may have stored a later time,
 *  and a stamp before it would read as an older revision to every page comparing them. */
export function nextUpdatedAt(stored: unknown, now: string): string {
  const before = typeof stored === 'string' ? Date.parse(stored) : NaN;
  const at = Date.parse(now);
  return Number.isFinite(before) && before >= at ? new Date(before + 1).toISOString() : new Date(at).toISOString();
}

/** What a request asks for that only a new production can take, as the refusal; null when nothing.
 *  The add's database function writes only the pool, the cues and the stamp: a folder, a pin or a
 *  shared value over a production someone already runs is theirs to make, in the studio. */
export function refusedOnExisting(request: ProductionRequest): string | null {
  const parts = [
    ...(hasHandover(request) ? ['folders and pins'] : []),
    ...(hasDeliveredData(request) ? ['shared data'] : []),
    ...(showRows(request).length || request.devices?.length ? ['device cues and clips'] : []),
  ];
  const what = parts.length > 2 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts.join(' and ');
  return what
    ? `"${request.name.trim()}" is an existing production, and ${what} come${what === 'shared data' ? 's' : ''} with a new production. Name a new production, or make the ${what} in the studio.`
    : null;
}

/**
 * The pool entries and cues that add a delivery's graphics to an EXISTING production, under the
 * studio's own add rules (model/shows.ts `addGraphicToShow`): a pool name free against every name the
 * production holds (each delivery saves new library records, so a same-named graphic is another
 * graphic, never a replacement), a layer the request names if it is free, else the next free number
 * from 20 up, the design stamp equal to the save stamp, and one cue per graphic seeded from its field
 * defaults (or the request's rundown rows, then a default row for a graphic it never names). The cues
 * go last, or first with `first`.
 *
 * Refused, with nothing written: a layer the production already uses (two graphics on one layer cover
 * or replace each other on air), and a place after a timed graphic cue whose end takes the next cue - the new
 * cue would then go on air when that timer ends, with nobody pressing anything.
 */
export function addedToProduction(input: {
  show: ExistingProduction;
  at: string;
  request: ProductionRequest;
  graphics: DeliveredGraphic[];
  mintId: () => string;
}): ProductionAddition {
  const { show, request, graphics, mintId } = input;
  const onlyNew = refusedOnExisting(request);
  if (onlyNew) return { ok: false, reason: onlyNew };
  const pool = Array.isArray(show.graphics) ? show.graphics : [];
  const rows = Array.isArray(show.cues) ? show.cues : [];
  // Every pool entry holds the layer the studio airs it on (model/shows.ts `graphicLayer`): its
  // number, rounded, or the default for an entry without one in range.
  const used = new Set<number>();
  for (const g of pool) {
    const n = Number(g?.layer);
    used.add(Number.isFinite(n) && n >= MIN_LAYER && n <= MAX_LAYER ? Math.round(n) : DEFAULT_LAYER);
  }
  const asked = request.layers ?? [];
  const busy = asked.find((l, i) => used.has(l) || asked.indexOf(l) !== i);
  if (busy !== undefined) {
    return { ok: false, reason: `Layer ${busy} is already taken in this production${used.has(busy) ? '' : ' by another graphic of this delivery'}: two graphics on one layer cover or replace each other on air. Choose a free layer, or leave the layer out to take the next free one.` };
  }
  const first = request.first === true;
  if (!first) {
    const lastGraphic = [...rows].reverse().find((c) => c && isGraphicCue(c) && !onlyPressed(c));
    const then = lastGraphic?.auto?.then;
    if (lastGraphic && typeof lastGraphic.auto?.after === 'number' && (then === 'next' || then === 'out-next')) {
      const label = typeof lastGraphic.label === 'string' && lastGraphic.label.trim() ? `"${lastGraphic.label.trim()}"` : 'its last graphic cue';
      return { ok: false, reason: `The production's last graphic cue ${label} takes the next cue by itself when its timer ends, so a cue added after it would go on air with nobody pressing anything. Add it at the top instead (\`--first\`), or change that cue's timing in the studio.` };
    }
  }

  // Each graphic needs a layer of its own: with too few free, nothing is added.
  const free = MAX_LAYER - MIN_LAYER + 1 - new Set([...used, ...asked]).size;
  if (graphics.length - asked.length > free) {
    return { ok: false, reason: `This production has ${Math.max(free, 0)} free layer${free === 1 ? '' : 's'} and the delivery needs ${graphics.length - asked.length} more: two graphics on one layer cover or replace each other on air. Free some layers in the studio, or add fewer graphics.` };
  }
  const at = nextUpdatedAt(show.updatedAt, input.at);
  for (const layer of asked) used.add(layer);
  const taken = new Set<string>();
  for (const g of pool) if (typeof g?.name === 'string') taken.add(g.name);
  const entries: DeliveredPoolEntry[] = graphics.map((g, i) => {
    const name = freePoolName(taken, g.name);
    taken.add(name);
    const layer = asked[i] ?? freeLayer(used);
    used.add(layer);
    return {
      id: mintId(),
      name,
      type: g.template.type,
      savedAt: at,
      designAt: at,
      template: name === g.template.name ? g.template : { ...g.template, name },
      graphicId: g.id,
      layer,
    };
  });
  const cues = rundownCues(entries, graphics, request, mintId);
  if (typeof cues === 'string') return { ok: false, reason: cues };
  return { ok: true, graphics: entries, cues, first, updatedAt: at };
}

// ── The same delivery, installed again (spec AC-9) ───────────────────────────────────────────

/** A graphic's code, as much of it as "is it still the same graphic" needs. */
interface Code {
  html: string;
  css: string;
  js: string;
}

/** A library record, as much of it as identity needs. */
interface LibraryItem {
  id: string;
  name: string;
  deleted?: boolean;
  origin?: { tool: string; item?: string } | null;
  template: Code;
}

/** A graphic a package carries: its name, origin and code, and the code as a save would keep it
 *  (assets/embeddedMedia.ts takes large pictures out as files). */
interface PackageItem {
  name: string;
  origin?: { item?: string };
  template: Code;
  saved?: Code;
}

const sameCode = (a: Code, b: Code): boolean => a.html === b.html && a.css === b.css && a.js === b.js;

/** A production, as much of it as "does it pool these graphics" needs. */
interface PoolingProduction {
  deleted?: boolean;
  graphics: ReadonlyArray<{ graphicId?: string }>;
}

/** The library record that IS this graphic, delivered earlier: the same item identity
 *  (graphicDoc.ts GraphicOrigin) and still the same code - a record edited since is the user's
 *  work now, not the package's graphic. Never a name match: two graphics may share a name and be
 *  different work. */
export function deliveredCopy<T extends LibraryItem>(graphic: Omit<PackageItem, 'name'>, library: readonly T[]): T | null {
  const { origin, template, saved = template } = graphic;
  const item = origin?.item;
  return item ? library.find((d) => !d.deleted && d.origin?.item === item && (sameCode(d.template, template) || sameCode(d.template, saved))) ?? null : null;
}

/**
 * What installing a package of these graphics would repeat (packs/graphicsPack.ts
 * `installOverlap`), so the user chooses before Install rather than finds a duplicate after:
 *   - `production`: every graphic is already in the library from its delivery, and a production
 *     already pools all of them - the delivery became a production already;
 *   - `unidentified`: graphics the identity cannot speak for - the package's graphic or the library
 *     record of the same name, made outside the studio, carries no item identity, or the record
 *     with its identity was edited since - so a library graphic MAY be this one. Named for the
 *     user, never merged.
 * A graphic the identity finds needs no word: Install pools the library record instead of saving a
 * second copy.
 */
export function deliveryOverlap<S extends PoolingProduction>(
  graphics: readonly PackageItem[],
  library: readonly LibraryItem[],
  productions: readonly S[],
): { production: S | null; unidentified: string[] } {
  const found = graphics.map((g) => deliveredCopy(g, library));
  // Not found, yet maybe there: the same item edited since, or a same-named record made outside the
  // studio where either side has no identity to tell.
  const mayBe = (g: PackageItem, d: LibraryItem): boolean =>
    !d.deleted && ((!!g.origin?.item && d.origin?.item === g.origin.item) || (d.name === g.name && !!d.origin && !(d.origin.item && g.origin?.item)));
  const unidentified = graphics.filter((g, i) => !found[i] && library.some((d) => mayBe(g, d))).map((g) => g.name);
  const ids = found.flatMap((d) => (d ? [d.id] : []));
  const production = ids.length === graphics.length
    ? productions.find((p) => !p.deleted && ids.every((id) => p.graphics.some((e) => e.graphicId === id))) ?? null
    : null;
  return { production, unidentified };
}
