// The GRAPHICS LIBRARY (docs/SAVED_CONTENT_MODEL.md): every durably saved graphic is ONE
// GraphicDoc record with a STABLE id — renaming never breaks references. The library is FLAT
// (packages retired - docs/GOALS_ARCHIVE.md "Student release" step 3): grouping for air is a
// PRODUCTION's pool (model/shows.ts), which copies with a `graphicId` back-link.
// Control-panel ENTRIES (named data rows an operator switches between) live ON the graphic,
// so they save, reopen, and sync with it.
//
// Storage follows the packet conventions exactly: one durable list, `updatedAt` LWW,
// soft-delete tombstones, sync kind 'graphic' (supabase migration 0009). The list lives in the
// DURABLE STORE (model/durableStore.ts - IndexedDB behind a synchronous mirror), not in
// localStorage: a library record carries data-URL assets and the Reset baseline, so ten
// image-carrying graphics used to exhaust the ~5 MB origin quota and block every save.

import type { SpxTemplate } from './types';
import { withProductionSounds } from '../assets/productionSounds';
import { sameTemplate } from './copySettle.ts';
import type { GenerationSpec } from './generationSpec';
import type { AiThread } from './aiThread';
import type { ProjectLegibility } from './designRules';
import { firstIndexById, loadAllPackets, upsertPacket, type Packet, type SavedGraphic } from './packets';
import { canAuthorAccount, durable } from './durableStore';
import { storageFull } from './reserveWords';
import { findHeld, heldRecordsOf, readHeld, readRecords, replaceHeld, writeHeld, type DurableValue } from './heldRecords.ts';
import { uuid } from './id';
import { freeName, isOwnPictureGraphic, isUnlinkedBasics } from './poolIdentity.ts';
import { designLocked, newGraphicDoc, type GraphicDocBase, type GraphicOrigin, type PackStamp, type PreviousVersion } from './graphicDoc';

// The record SHAPE and its pure builder live in model/graphicDoc.ts (DOM-free, storage-free,
// so the /bridge page and the save API mint the identical record); this module binds the AI
// provenance generics to the real types and owns the STORE around it.
export type { ControlEntry } from './graphicDoc';

/** The persisted library record, version 1 (`model/graphicDoc.ts` holds the field-by-field
 *  contract; every additive field there rides the sync record unchanged - rule 6). */
export type GraphicDoc = GraphicDocBase<GenerationSpec, AiThread, ProjectLegibility>;
import type { ControlEntry } from './graphicDoc';

const GRAPHICS_KEY = 'spx-gfx-graphics';

const nowIso = () => new Date().toISOString();

function notifyDataChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('spx-data-changed'));
  }
}

const saveAll = (list: GraphicDoc[]) => save(() => writeHeld(GRAPHICS_KEY, list));
function save(write: () => DurableValue): string | null {
  try {
    durable.setItem(GRAPHICS_KEY, write());
    notifyDataChanged();
    return null;
  } catch {
    return storageFull('Browser storage is full — delete an old graphic (large fonts/images count) or export and remove one.');
  }
}

/** Normalize a stored record to the current shape (additive fields defaulted, never a crash). */
function normalize(doc: GraphicDoc): GraphicDoc {
  return {
    ...doc,
    version: 1,
    packageId: doc.packageId ?? null,
    entries: Array.isArray(doc.entries) ? doc.entries : [],
    activeEntryId: doc.activeEntryId ?? null,
    createdAt: doc.createdAt ?? doc.updatedAt ?? '1970-01-01T00:00:00.000Z',
    updatedAt: doc.updatedAt ?? '1970-01-01T00:00:00.000Z',
  };
}

/** The stored library as it stands, compared by reference: a reader that keeps the last one it saw
 *  knows the library moved without parsing it (the production page's "Newer design in library"). */
export function libraryStoreText(): DurableValue | null {
  return durable.getItem(GRAPHICS_KEY);
}

/** All graphics INCLUDING tombstones — for the sync engine. Runs the packet migration first. */
export function loadAllGraphics(): GraphicDoc[] {
  migrateEmbeddedGraphics();
  try {
    const list = readHeld<GraphicDoc[]>(GRAPHICS_KEY, durable.getItem(GRAPHICS_KEY) ?? '[]');
    return list.map(normalize);
  } catch {
    return [];
  }
}

/** Live graphics for the UI (tombstones hidden). */
export function loadGraphics(): GraphicDoc[] {
  return loadAllGraphics().filter((g) => !g.deleted);
}

export function graphicById(id: string): GraphicDoc | null {
  migrateEmbeddedGraphics();
  return storedGraphic((g) => g.id === id && !g.deleted);
}

function storedGraphic(match: (doc: GraphicDoc) => boolean): GraphicDoc | null {
  try {
    const doc = findHeld<GraphicDoc>(GRAPHICS_KEY, durable.getItem(GRAPHICS_KEY) ?? '[]', match);
    return doc ? normalize(doc) : null;
  } catch {
    return null;
  }
}

/** Does any record, a tombstone included, hold `id`? Every working-slot write asks it
 *  (model/project.ts `reservedGraphicId`), so the stored text is searched first and parsed only
 *  when the id appears in it, which happens once: the reservation is then replaced. */
export function graphicIdTaken(id: string): boolean {
  const stored = durable.getItem(GRAPHICS_KEY);
  if (stored === null || (typeof stored === 'string' && !stored.includes(id))) return false;
  try { return (heldRecordsOf(GRAPHICS_KEY, stored) as { id?: string }[] | null)?.some((g) => g.id === id) ?? false; }
  catch { return false; }
}

/** As much of a live record as the name question needs: who holds a name, and what a save
 *  written over that record would stop carrying. Cheap enough to re-read on every library
 *  change, which is what keeps the wizard's answer live (`librarySaveEffect`). */
export interface LibraryNameEntry {
  id: string;
  name: string;
  updatedAt: string;
  /** Its operator fields, so a replacement can NAME the cue values it strands. */
  fields: { field: string; title: string }[];
  /** A community pack's graphic (spec AC-5): never written over by a save under its name. */
  locked?: boolean;
}

/** Every live graphic, reduced to that. In library order - the same derive-from-the-data shape
 *  as `graphicFolders` below. */
export function graphicNameIndex(): LibraryNameEntry[] {
  return loadGraphics().map((g) => ({
    id: g.id,
    name: g.name,
    updatedAt: g.updatedAt,
    // `?? []` because a STORED template is whatever an older client or a migrated v1 packet
    // wrote, and `normalize` above defaults the record's own fields but never the template's.
    // Every wizard save reads this index, so one malformed record would otherwise throw inside
    // a door's promise and leave the reader with nothing saved and nothing said.
    fields: (g.template.fields ?? []).map((f) => ({ field: f.field, title: f.title || f.field })),
    ...(designLocked(g) ? { locked: true } : {}),
  }));
}

/**
 * WHAT A NAME ALREADY MEANS, over any list that carries a name and a timestamp.
 *
 * NEWEST WINS where a library already holds twins: that is the record the pool's back-link
 * points at after a re-import, so later saves converge on one record instead of writing to
 * whichever happened to be stored first. It is a tie-break, not a discriminator - if a
 * production pooled the OLDER twin, this picks the newer one and that production keeps airing
 * the old artwork. The tie-break is only ever consulted when twins ALREADY EXIST:
 * https://github.com/NoaCG/NoaCG-Studio/issues/779 names the doors that make them.
 */
function holderIn<T extends { name: string; updatedAt: string }>(list: T[], name: string): T | undefined {
  const wanted = name.trim();
  if (!wanted) return undefined;
  return list.filter((g) => g.name === wanted).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

/**
 * The live record a save under `name` writes OVER, or undefined when the name is free.
 *
 * A saved graphic's name is its identity — the production pool has always worked that way
 * (`addGraphicToShow` replaces by name so the cues prepared against the entry survive), and
 * the library did not: every wizard save minted a fresh id, so re-importing your own artwork
 * under the name you already use left TWO indistinguishable rows on Home, silently detached
 * the first from the production that pooled it, and made the name ambiguous for
 * `resolveSavedGraphicDoc` below. Measured 2026-09-08 (e2e/import-name-collision.spec.ts);
 * this lookup is what makes the two halves agree.
 */
export function graphicHoldingName(name: string): GraphicDoc | undefined {
  return holderIn(loadGraphics(), name);
}

/**
 * `name`, or the first free `name 2`, `name 3`... in the library: the name a door that MINTS a
 * graphic gives it (Save As, Duplicate, a kit or pack save), so no door silently makes a second
 * graphic under a name the library already holds (issue #779). A taken name is ambiguous for
 * every lookup that still goes by name (`resolveSavedGraphicDoc`, a production's pool).
 */
export function freeGraphicName(name: string): string {
  const wanted = name.trim();
  return wanted ? freeName(loadGraphics().map((g) => g.name), wanted) : wanted;
}

/**
 * WHAT PRESSING A FINISH DOOR DOES TO THE LIBRARY, under the name now in the field.
 *
 * ONE answer, for both the save and the sentence the reader gets before pressing. The two used
 * to be separate lookups over separate snapshots, and a disclosure that can disagree with the
 * write is worse than none: it is a promise.
 *
 * THE WALK'S OWN RECORD DECIDES WHENEVER IT EXISTS. A name lookup cannot tell "this is my
 * graphic, renamed" from "this name is somebody else's graphic", so before 2026-09-09 a rename
 * mid-walk resolved to the stranger and wrote today's artwork into a graphic the walk had never
 * opened - destroying it, with no undo and no history (reproduced in
 * e2e/import-name-collision.spec.ts). Renaming the walk's own record instead can leave two
 * graphics sharing a name, which Home's own rename has always allowed and which one rename
 * puts right; the destruction had nothing that put it right. Only a walk that owns NOTHING
 * resolves its name against the library, which is exactly the case that rule was written for.
 */
export type LibrarySaveEffect =
  /** Nothing holds this name and this walk holds nothing: a new record. */
  | { kind: 'mint'; targetId: null }
  /**
   * The record this walk already made, kept under whatever the field now says.
   * `renamedFrom` is the name it is moving off, and `sharesWith` a DIFFERENT graphic already
   * carrying the new one - the two together are the rename that walks into a taken name, and
   * `sharesWith` alone is the state that press left behind.
   */
  | {
      kind: 'update';
      targetId: string;
      renamedFrom: string | null;
      sharesWith: LibraryNameEntry | null;
    }
  /** No record of this walk's own, so the name is the identity and it is written over. */
  | { kind: 'over'; targetId: string; holder: LibraryNameEntry };

export function librarySaveEffect(
  index: LibraryNameEntry[],
  name: string,
  /** The record this stretch of wizard has already made. Its name comes from the INDEX, not
   *  from the caller: the walk remembers the name it saved under, and the record is what it is
   *  now (another tab may have renamed it). */
  madeId: string | null,
): LibrarySaveEffect {
  const wanted = name.trim();
  const mine = madeId ? index.find((g) => g.id === madeId) : undefined;
  if (mine) {
    return {
      kind: 'update',
      targetId: mine.id,
      renamedFrom: mine.name === wanted ? null : mine.name,
      sharesWith: holderIn(index.filter((g) => g.id !== mine.id), wanted) ?? null,
    };
  }
  const holder = holderIn(index.filter((g) => !g.locked), wanted);
  return holder ? { kind: 'over', targetId: holder.id, holder } : { kind: 'mint', targetId: null };
}

/** Insert or replace a whole graphic by id (the storage seam's put('graphic'), incl. tombstones). */
export function upsertGraphic(doc: GraphicDoc): void {
  upsertGraphics([doc]);
}

/**
 * Insert or replace many graphics in ONE write (the storage seam's putMany): the library is read,
 * merged and written once, however many records arrive. A sync pull used to call `upsertGraphic`
 * per record, and every call rewrote the whole library, so a fresh sign-in held a copy of the
 * library per record in flight and ran Chrome out of memory. Returns the save's error, if any.
 */
export function upsertGraphics(docs: GraphicDoc[]): string | null {
  const all = rawGraphics();
  const at = firstIndexById(all);
  for (const doc of docs) {
    const i = at.get(doc.id);
    if (i !== undefined) all[i] = doc;
    else {
      at.set(doc.id, all.length);
      all.push(doc);
    }
  }
  return saveAll(all);
}

/** What a new library record holds beside its template. */
interface NewGraphic {
  name: string;
  packageId?: string | null;
  baseline?: SpxTemplate;
  entries?: ControlEntry[];
  activeEntryId?: string | null;
  aiSpec?: GenerationSpec | null;
  aiThread?: AiThread | null;
  legibility?: ProjectLegibility | null;
  fromPack?: GraphicDoc['fromPack'];
  /** Provenance: an agent package's graphic keeps its tool and delivered item identity. */
  origin?: GraphicDoc['origin'];
  /** An id the caller reserved before minting (store/saveActions.ts `saveGraphicAs`). */
  id?: string;
}

/** Create a new library record from the working template. Returns the doc (or an error). */
export function createGraphic(template: SpxTemplate, opts: NewGraphic): { doc: GraphicDoc; error: string | null } {
  const { docs, error } = createGraphics([{ template, ...opts }]);
  return { doc: docs[0], error };
}

/** The same for a set (a kit, a pack), in ONE write: the library is read and written once however
 *  many graphics it is, as `upsertGraphics` does it. */
export function createGraphics(set: ReadonlyArray<{ template: SpxTemplate } & NewGraphic>): { docs: GraphicDoc[]; error: string | null } {
  // ONE shape, minted by the pure builder every other writer uses (the bridge, the save API).
  const docs = set.map(({ template, ...opts }): GraphicDoc => newGraphicDoc<GenerationSpec, AiThread, ProjectLegibility>(template, {
    ...opts,
    id: opts.id ?? uuid(),
    now: nowIso(),
  }));
  const all = rawGraphics();
  all.push(...docs);
  return { docs, error: saveAll(all) };
}

/** Update fields of an existing graphic (the Save path, rename, move, entries…). */
export function updateGraphic(
  id: string,
  patch: Partial<Pick<GraphicDoc, 'name' | 'packageId' | 'template' | 'baseline' | 'entries' | 'activeEntryId' | 'aiSpec' | 'aiThread' | 'folder' | 'legibility'>>,
): { doc: GraphicDoc | null; error: string | null } {
  // Only this record is copied and compared, so the edit costs the same in any library.
  const own = (g: GraphicDoc) => g.id === id && !g.deleted;
  const doc = storedGraphic(own);
  if (!doc) return { doc: null, error: 'That graphic no longer exists.' };
  Object.assign(doc, patch);
  if (patch.name) doc.template = { ...doc.template, name: patch.name };
  doc.type = doc.template.type;
  doc.updatedAt = nowIso();
  return { doc, error: save(() => replaceHeld(GRAPHICS_KEY, durable.getItem(GRAPHICS_KEY) ?? '[]', own, doc)!) };
}

/**
 * RESTORE: the version kept in `previous` becomes the graphic's design, and the design it replaces
 * takes its place there, so a Restore is undone by another. Name, folder and entries stay. The
 * library record only: a production keeps its copy and offers its own Update.
 *
 * `version` is the kept version with its files fetched; it is written only while the record still
 * holds that one (`replacedAt`). Stamped after the record's own time even on a slow clock, or the
 * sync would lose it and a production would not see a newer design. The design stamp of the agent's
 * delivery stays off it: the person chose this design, so an agent's `--update` meets it as edited, and
 * the next agent save keeps it (without the stamp, migration 0206 does not count it as an agent's).
 */
export function restoreGraphicVersion(id: string, version: PreviousVersion): { doc: GraphicDoc | null; error: string | null } {
  const own = (g: GraphicDoc) => g.id === id && !g.deleted;
  const doc = storedGraphic(own);
  if (!canAuthorAccount()) return { doc: null, error: 'Account editing is paused. Sign in again.' };
  if (!doc) return { doc: null, error: 'That graphic no longer exists.' };
  if (doc.previous?.replacedAt !== version.replacedAt || designLocked(doc)) return { doc: null, error: 'The graphic changed meanwhile. Look again before you restore.' };
  const at = new Date(Math.max(Date.now(), (Date.parse(doc.updatedAt) || 0) + 1)).toISOString();
  doc.previous = {
    template: doc.template,
    ...(doc.baseline ? { baseline: doc.baseline } : {}),
    ...(doc.origin ? { origin: doc.origin } : {}),
    replacedAt: at,
  };
  doc.template = { ...version.template, name: doc.name };
  doc.type = doc.template.type;
  if (version.baseline) doc.baseline = version.baseline;
  else delete doc.baseline;
  const { design: _stamp, ...origin } = version.origin ?? {};
  if (version.origin) doc.origin = origin as GraphicOrigin;
  else delete doc.origin;
  doc.updatedAt = at;
  return { doc, error: save(() => replaceHeld(GRAPHICS_KEY, durable.getItem(GRAPHICS_KEY) ?? '[]', own, doc)!) };
}

/** Duplicate a graphic (same package), returning the fresh copy under a free name. */
export function duplicateGraphic(id: string): { doc: GraphicDoc | null; error: string | null } {
  const src = graphicById(id);
  if (!src) return { doc: null, error: 'That graphic no longer exists.' };
  const name = freeGraphicName(`${src.name} copy`);
  return createGraphic({ ...src.template, name }, {
    name,
    packageId: src.packageId,
    baseline: src.baseline,
    entries: src.entries.map((e) => ({ ...e, id: uuid() })),
    activeEntryId: null,
    // A copy of a graphic installed from the community shelf is still not the maker's own.
    fromPack: src.fromPack ?? null,
  });
}

/** Delete = tombstone (strip payload, keep the id + fresh timestamp) so the delete syncs. */
export function deleteGraphic(id: string): void {
  deleteGraphics([id]);
}

/** Bulk delete (Home's multi-select): every tombstone in ONE storage write + one change
 *  event, instead of N of each — each record still gets its own fresh updatedAt for LWW. */
export function deleteGraphics(ids: string[]): string | null {
  const wanted = new Set(ids);
  const all = rawGraphics();
  for (const doc of all) if (wanted.has(doc.id)) buryGraphic(doc);
  return saveAll(all);
}

/** Make a stored graphic the tombstone `deleteGraphics` leaves. */
export function buryGraphic(doc: GraphicDoc): void {
  doc.deleted = true;
  doc.template = { ...doc.template, html: '', css: '', js: '', assets: [], fields: [], layers: [] };
  doc.baseline = undefined;
  delete doc.previous;
  doc.entries = [];
  doc.updatedAt = nowIso();
}

/** Bulk move into (or out of: undefined) a flat folder — one storage write, LWW per record. */
export function setGraphicsFolder(ids: string[], folder: string | undefined): string | null {
  const wanted = new Set(ids);
  const name = folder?.trim() || undefined;
  const all = rawGraphics();
  for (const doc of all) {
    if (!wanted.has(doc.id) || doc.deleted) continue;
    doc.folder = name;
    doc.updatedAt = nowIso();
  }
  return saveAll(all);
}

/** The distinct folder names in use, sorted — the Home chips derive from the data, so an
 *  emptied folder disappears by itself (folders have no record of their own to orphan). */
export function graphicFolders(): string[] {
  const names = new Set<string>();
  for (const g of loadGraphics()) if (g.folder) names.add(g.folder);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** Drop local tombstones older than the cutoff (the sync controller's coordinated purge). */
export function purgeOldGraphicTombstones(beforeIso: string): void {
  const all = rawGraphics();
  const kept = all.filter((g) => !g.deleted || (g.updatedAt ?? '') >= beforeIso);
  if (kept.length !== all.length) saveAll(kept);
}

/** The stored list to edit and store again, without the migration and as it is stored: a save counts a
 *  record that differs as edited, and would put this tab's copy of it over another tab's edit (#5012). */
function rawGraphics(): GraphicDoc[] {
  return readRecords<GraphicDoc>(GRAPHICS_KEY, durable.getItem(GRAPHICS_KEY) ?? '[]');
}

// ── The packet migration (v1 embedded graphics → library records) ────────────────────────────
//
// Pre-library packets EMBED their graphics (Packet.graphics: SavedGraphic[]). On read, any
// embedded graphic found — in a v1 packet, or written into a v2 one by an older build — is
// extracted into the library under the EMBEDDED RECORD'S OWN id (already a real uuid), so two
// devices migrating the same packet converge on the same library rows instead of minting
// duplicates. The packet is then rewritten with graphics: [] + version: 2. Convergent:
// re-running finds nothing embedded and does nothing. An older build reading a v2 packet sees
// an empty-but-valid packet (its own writes re-embed, which the next migration extracts), and
// never touches the library key, so no data is ever eaten.

export function migrateEmbeddedGraphics(): void {
  let packets: Packet[];
  try {
    packets = loadAllPackets();
  } catch {
    return;
  }
  const pending = packets.filter((p) => !p.deleted && Array.isArray(p.graphics) && p.graphics.length > 0);
  if (pending.length === 0) return;

  const all = rawGraphics();
  for (const packet of pending) {
    for (const g of packet.graphics) {
      if (!g?.template || !g.id) continue;
      const existing = all.find((doc) => doc.id === g.id);
      if (existing) {
        // Already migrated on another device — keep whichever copy is newer (LWW).
        if (!existing.deleted && g.savedAt > (existing.updatedAt ?? '')) {
          existing.template = g.template;
          existing.name = g.name;
          existing.type = g.type;
          existing.packageId = packet.id;
          existing.updatedAt = g.savedAt;
        }
        continue;
      }
      all.push({
        version: 1,
        id: g.id,
        name: g.name,
        type: g.type,
        packageId: packet.id,
        template: g.template,
        entries: [],
        activeEntryId: null,
        createdAt: g.savedAt,
        updatedAt: g.savedAt,
      });
    }
    upsertPacket({ ...packet, graphics: [], version: 2, updatedAt: nowIso() });
  }
  saveAll(all);
}


// ── Entry helpers (pure, over one doc's entries list) ────────────────────────────────────────

export function newEntry(label: string, values: Record<string, string>): ControlEntry {
  return { id: uuid(), label, values: { ...values }, updatedAt: nowIso() };
}

/**
 * A show/packet graphic's saved ENTRIES, resolved out of the library — the seam that lets a
 * SavedGraphic copy (shows.ts / packets.ts) carry its live entries without embedding them
 * (they stay authored in ONE place, the GraphicDoc, re-read wherever the graphic is used).
 * A graphic added since the library landed records `graphicId`, the exact record. An older
 * embedded copy carries none: fall back to a UNIQUE name match (a saved graphic's name IS its
 * identity — adding the same name updates it in place), and resolve NO entries when the name is
 * ambiguous rather than guessing which graphic the operator meant. The hosted control page
 * (control/hostedControl.ts) and the show export (export/showExport.ts) share this one lookup.
 */
export function resolveSavedGraphicDoc(graphic: SavedGraphic, library: GraphicDoc[]): GraphicDoc | undefined {
  if (graphic.graphicId) return library.find((d) => d.id === graphic.graphicId);
  // The production's own picture graphic and one from a Basics tile were never library copies: no name stands for them.
  if (isOwnPictureGraphic(graphic) || isUnlinkedBasics(graphic)) return undefined;
  const byName = library.filter((d) => d.name === graphic.name);
  return byName.length === 1 ? byName[0] : undefined;
}

/** The community pack stamp of a pool graphic's own library record. Only by its link: the name
 *  fallback above could credit a pack for a user's own graphic that happens to share its name. */
export function packStampFor(graphic: SavedGraphic, library: GraphicDoc[]): PackStamp | null {
  return graphic.graphicId ? library.find((d) => d.id === graphic.graphicId)?.fromPack ?? null : null;
}

export function entriesForSavedGraphic(graphic: SavedGraphic, library: GraphicDoc[]): ControlEntry[] {
  const doc = resolveSavedGraphicDoc(graphic, library);
  return (doc?.entries ?? []).map((e) => ({ ...e, values: { ...e.values } }));
}

/**
 * A production graphic's TEMPLATE: its own copy, with the production's sounds. THE PRODUCTION'S
 * COPY IS THE ONLY TRUTH (live-publishing W2, designs/G1.md section 1): what plays, publishes,
 * exports and fills the monitors is the copy, never the library record it came from. A newer
 * library design reaches a production only through Update (`updateCopyFromLibrary` in
 * model/shows.ts). `library` stays in the signature so every caller moved at once.
 */
export function templateForSavedGraphic(graphic: SavedGraphic, _library?: GraphicDoc[]): SpxTemplate {
  return withProductionSounds(graphic.template, graphic.soundConfig);
}

/** When the copy's design was last set: its `savedAt`. A publish never puts an older design over a
 *  newer one (docs/work-specs/publish-guard/spec.md G3). */
export function designEditedAt(graphic: SavedGraphic, _library?: GraphicDoc[]): string {
  return graphic.savedAt;
}

/** The library record that is newer than a copy and differs from it, the one Update would take:
 *  linked by `graphicId` only (a name match never offers it), edited after the copy's design was
 *  set, and different apart from the template's own name, which is the pool's. */
export function newerLibraryDesign(graphic: SavedGraphic, library: GraphicDoc[]): GraphicDoc | undefined {
  if (!graphic.graphicId) return undefined;
  const doc = library.find((d) => d.id === graphic.graphicId);
  if (!doc || !(Date.parse(doc.updatedAt) > Date.parse(graphic.savedAt))) return undefined;
  // Compared once per pair of edits, not per render: two templates can carry pictures, and a live
  // page renders often. A copy's design moves only with its `savedAt`, a record's with `updatedAt`.
  const key = `${graphic.id}|${graphic.savedAt}|${doc.id}|${doc.updatedAt}`;
  let same = sameDesignMemo.get(key);
  if (same === undefined) {
    same = sameTemplate(doc.template, graphic.template);
    if (sameDesignMemo.size > 200) sameDesignMemo.clear();
    sameDesignMemo.set(key, same);
  }
  return same ? undefined : doc;
}
const sameDesignMemo = new Map<string, boolean>();
