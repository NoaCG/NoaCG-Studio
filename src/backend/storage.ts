// The storage seam for Era-5 cloud sync.
//
// Today all persistence is browser localStorage via the synchronous model helpers
// (model/packets.ts, model/brand.ts) — and that stays the LIVE read/write path for the editor,
// so the offline app is completely unchanged. This module adds the async contract a cloud backend
// will implement (Era 5.2 SupabaseProvider) plus a LocalStorageProvider adapter over the same
// model helpers, so the future background sync engine can treat local and cloud uniformly.
//
// IMPORTANT: nothing here is wired into the UI yet. The provider is the seam the sync engine will
// target in 5.2 — defining it now keeps the sync metadata (updatedAt / tombstones) coherent and
// gives the codec one home. See docs/ERA5_PLAN.md.
//
// Note: `spx-gfx-ai` (AI settings) is deliberately NOT a SyncKind — it holds the raw Anthropic
// key and must never leave the machine to a shared store.

import {
  loadAllLooks,
  upsertLooks,
  deleteLook,
  type SavedLook,
} from '../model/packets';
import { applyPulledProfile, clearProfile, loadProfile } from '../model/accountProfile';
import { loadLegacyBrand, saveLegacyBrand, clearLegacyBrand, type ProjectBrand } from '../model/brand';
import { authoringWorkspace, loadProject, upsertProject, clearProject, graphicSuperseded, type SavedProject } from '../model/project';
import { sameWorkspaceValue } from '../model/workspaceStage';
import { loadAllShows, upsertShows, deleteShow, separateMergedScenes, type Show } from '../model/shows';
import { mergeSyncedShow } from '../model/showSyncMerge';
import { captureDurableWrites, commitDurableReceipt, readSyncBase, writeSyncBase, type DurableKey } from '../model/durableStore';
import { loadAllGraphics, upsertGraphics, deleteGraphic, type GraphicDoc } from '../model/library';
import {
  loadAllSavedVideoRecords,
  upsertSavedVideoRecords,
  deleteSavedVideoProject,
  type SavedVideoRecord,
} from '../model/videoProject';

/** The kinds of records that sync. 'packet' is RETIRED (packages removed - docs/GOALS_ARCHIVE.md
 *  "Student release" step 3): pull is per-kind, so dropping the kind simply stops fetching
 *  those rows; existing cloud/local packet rows stay inert and are never destroyed. */
export type SyncKind = 'look' | 'brand' | 'project' | 'show' | 'video' | 'graphic' | 'profile';

// ── denied puts ──────────────────────────────────────────────────────────────
// A put() the backend rejected for OWNERSHIP (Supabase RLS: the row id belongs to another
// account) is the one put failure retrying can never fix. The provider marks it; the sync
// engine resolves it permanently (re-mint the id / drop the tombstone) instead of retrying
// forever. A plain property marker (not a subclass) so the check survives duplicate module
// instances (e.g. cache-busted dynamic imports in specs).

export function markPutDenied<E extends Error>(e: E): E {
  (e as E & { putDenied?: boolean }).putDenied = true;
  return e;
}

export function isPutDenied(e: unknown): boolean {
  return e instanceof Error && (e as Error & { putDenied?: boolean }).putDenied === true;
}

// A put() given the version it expects to replace (`over`) that found another in its place: a save
// made elsewhere since the caller read the backend (#2925). Nothing was written; the sync engine
// carries the record to a pass that sees the other save, and resolves the two there.
export function markPutStale<E extends Error>(e: E): E {
  (e as E & { putStale?: boolean }).putStale = true;
  return e;
}

export function isPutStale(e: unknown): boolean {
  return e instanceof Error && (e as Error & { putStale?: boolean }).putStale === true;
}

// A put of a kind this backend does not hold yet: the account profile on a database where
// migration 0155 is not applied (production holds a live-path migration while shows are on air).
// The record stays on this device and the sync engine tries again on a later pass, reporting
// nothing (sync.ts reads the same property).
export function markPutDeferred<E extends Error>(e: E): E {
  (e as E & { putDeferred?: boolean }).putDeferred = true;
  return e;
}

/** Per-user singleton kinds: at most one per user, so the sync engine reconciles them by KIND
 *  (not id) and never makes a "(conflicted copy)". The cloud row uses a per-user deterministic id. */
export const SINGLETON_KINDS: SyncKind[] = ['brand', 'project', 'profile'];
export function isSingleton(kind: SyncKind): boolean {
  return SINGLETON_KINDS.includes(kind);
}

/**
 * One syncable record plus the metadata the sync engine needs. `body` is the domain object
 * (a Packet, SavedLook, or ProjectBrand). `deleted` is a soft-delete tombstone (populated by the
 * Era-5.2 sync engine) so a delete on one device propagates instead of the row resurrecting from
 * another device's stale copy.
 */
export interface StoredRecord<T = unknown> {
  kind: SyncKind;
  id: string;
  updatedAt: string; // ISO
  deleted?: boolean;
  body: T;
  /** The body is only a SUMMARY - `updatedAt` and `deleted`, which is all reconciling reads -
   *  because list() left the rest on the server (supabaseProvider.ts says why). The sync engine
   *  fetches the whole record before it applies one and never writes a summary anywhere. */
  summary?: true;
}

/** A record with every file it needs, or the error that says why it has not. */
export type FilledRecord = { record: StoredRecord } | { error: unknown };

/**
 * The backend-agnostic storage contract. LocalStorageProvider implements it over localStorage;
 * Era 5.2 adds SupabaseProvider (Postgres + Storage). All methods are async so a network backend
 * is a drop-in.
 */
export interface StorageProvider {
  /** Does this failure mean the backend has stopped answering, so asking again this pass only
   *  waits out the same limit? */
  stoppedAnswering?(error: unknown): boolean;
  list(kind: SyncKind): Promise<StoredRecord[]>;
  get(kind: SyncKind, id: string): Promise<StoredRecord | null>;
  /** Whole records for several ids of one kind, in one request, bodies as stored (externalized
   *  assets still referenced, not restored). An id that is absent from the answer is not known to be
   *  gone (a request without a session is answered with nothing). `signal` ends the request.
   *  Required of a provider whose list() returns summaries. */
  getMany?(kind: SyncKind, ids: string[], signal: AbortSignal): Promise<StoredRecord[]>;
  /** The files of records already fetched (`getMany`), filled in from the backend's file store:
   *  what `get` adds to a record, without reading the record again. One answer per record, in the
   *  order asked: the whole record, or why it could not be completed. A pass reads its records
   *  through `get` where a provider has none. */
  withFiles?(records: readonly StoredRecord[]): Promise<FilledRecord[]>;
  /** `over`, when given, is the version (`updatedAt`) of the record the caller read on this side:
   *  the write lands only while this side still holds that version or this record's own, and is
   *  otherwise refused with a stale mark (`markPutStale`), writing nothing. */
  put(record: StoredRecord, over?: string): Promise<void>;
  /** Several records in one write per kind, where the provider can: a sync pull hands over
   *  everything it fetched at once. Rejects when any kind's write failed. */
  putMany?(records: StoredRecord[]): Promise<void>;
  remove(kind: SyncKind, id: string): Promise<void>;
  /** A record of this side lost a true conflict (sync.ts): the other side's version is about to
   *  replace it, and its own edit has just been written as `copy`, a "(conflicted copy)".
   *  Answers the records of this side it rewrote in response, each with the version it rewrote:
   *  an edit made since the pass listed that record is in both. */
  lostConflict?(record: StoredRecord, copy: StoredRecord): { found: StoredRecord; rewritten: StoredRecord }[];
  /** THE MERGE BASE (sync.ts, #2562): the version of a record this side and the other last held
   *  alike, or null when none is kept. */
  readBase?(kind: SyncKind, id: string): Promise<StoredRecord | null>;
  /** Keep `record` as that version of its record; `deleted` forgets it. Rejects when it could not. */
  keepBase?(record: StoredRecord): Promise<void>;
  /** A record both sides changed since `base`, merged into one, or null when its kind is not
   *  merged (it gets a "(conflicted copy)"). `theirs` is returned as it is when the merge holds
   *  nothing more. `lost` names what of `ours` gave way to `theirs`. */
  mergeConflict?(base: StoredRecord, ours: StoredRecord, theirs: StoredRecord): { record: StoredRecord; lost: string[]; gathered: boolean } | null;
}

// The project brand is a per-user singleton. NOTE: 'default' is NOT a valid uuid, so brand is
// deliberately excluded from SYNC_KINDS in 5.2a (it would be rejected by the documents.id uuid PK).
// 5.2b gives the per-user brand a real uuid row before adding it to sync.
export const BRAND_ID = 'default';

/** The client-controlled version timestamp of a record — read from the body it lives on. This is
 *  what the sync engine compares (both providers derive it the same way), so a pushed record has
 *  the SAME updatedAt on both sides and reconcile never loops on it. The fallback is a FIXED old
 *  value (never now()), so a body without a timestamp resolves identically every read. */
export function bodyUpdatedAt(body: unknown): string {
  const u = (body as { updatedAt?: unknown } | null)?.updatedAt;
  return typeof u === 'string' ? u : '1970-01-01T00:00:00.000Z';
}

/** Wrap a domain object as a StoredRecord, deriving updatedAt + the tombstone flag from the body. */
export function toStoredRecord(kind: SyncKind, id: string, body: unknown): StoredRecord {
  return {
    kind,
    id,
    updatedAt: bodyUpdatedAt(body),
    deleted: Boolean((body as { deleted?: unknown } | null)?.deleted),
    body,
  };
}

/**
 * Run one model write and answer once IndexedDB has KEPT it, throwing when it was refused. The
 * durable store answers a write from its in-memory mirror at once and rolls the mirror back when
 * the database refuses it later (storage full), so a sync that went on from the mirror's answer
 * pushed, or counted as pulled, a version this device no longer held, and the next pass pushed
 * the older one over the other device's edit (PR #2876 review). Every write's answer is claimed
 * before the first refusal is thrown.
 */
async function kept(key: DurableKey, write: () => string | null | void): Promise<void> {
  const { result, receipts } = captureDurableWrites(key, write);
  if (typeof result === 'string' && result) throw new Error(result);
  const refused = (await Promise.all(receipts.map(commitDurableReceipt))).find((error) => error !== null);
  if (refused) throw new Error(refused);
}

/**
 * localStorage-backed provider — a thin async adapter over the existing model helpers, so there is
 * exactly one serialization path (no divergence between the live editor and the sync engine). list()
 * surfaces tombstones (loadAll*) so the sync engine can propagate deletes.
 */
export class LocalStorageProvider implements StorageProvider {
  async list(kind: SyncKind): Promise<StoredRecord[]> {
    if (kind === 'look') return loadAllLooks().map((l) => toStoredRecord('look', l.id, l));
    if (kind === 'show') return loadAllShows().map((s) => toStoredRecord('show', s.id, s));
    if (kind === 'graphic') return loadAllGraphics().map((g) => toStoredRecord('graphic', g.id, g));
    if (kind === 'video') return loadAllSavedVideoRecords().map((v) => toStoredRecord('video', v.id, v));
    if (kind === 'profile') {
      const profile = loadProfile();
      return profile ? [toStoredRecord('profile', profile.id, profile)] : [];
    }
    if (kind === 'project') {
      const project = loadProject();
      return project ? [toStoredRecord('project', project.id, project)] : [];
    }
    if (kind !== 'brand') return [];
    // The 'brand' kind still carries the RETIRED anonymous record (model/brand.ts header): the
    // app never writes it any more, but a device that has one and a device that does not must
    // still converge, and the creator's "previous project look" offer reads it. A NAMED brand
    // syncs as a 'look' — this row is not a copy of one.
    const brand = loadLegacyBrand();
    return brand ? [toStoredRecord('brand', BRAND_ID, brand)] : [];
  }

  async get(kind: SyncKind, id: string): Promise<StoredRecord | null> {
    const all = await this.list(kind);
    // Singletons match by kind — there is only ever one, whatever id it carries.
    if (isSingleton(kind)) return all[0] ?? null;
    return all.find((r) => r.id === id) ?? null;
  }

  /** Writes a pulled record, a merge, a settle or a conflicted copy, and answers only once it is kept:
   *  a refused write throws (see `kept`). */
  async put(record: StoredRecord): Promise<void> {
    if (record.kind === 'look') await kept('spx-gfx-looks', () => upsertLooks([record.body as SavedLook]));
    else if (record.kind === 'show') await kept('spx-gfx-shows', () => upsertShows([record.body as Show]));
    else if (record.kind === 'graphic') await kept('spx-gfx-graphics', () => upsertGraphics([record.body as GraphicDoc]));
    else if (record.kind === 'video') await kept('spx-gfx-video-saved', () => upsertSavedVideoRecords([record.body as SavedVideoRecord]));
    else if (record.kind === 'project') await kept('spx-gfx-project', () => upsertProject(record.body as SavedProject));
    else if (record.kind === 'profile') {
      // MERGED, never replaced (model/accountProfile.ts): this side's newer fields and favourites
      // survive a pull, and a merge that differs from the pulled version is dated after both, so
      // the sync engine sends it up on its next pass. Throws when nothing was written.
      applyPulledProfile(record.body);
    } else if (record.kind === 'brand') saveLegacyBrand(record.body as ProjectBrand);
  }

  /**
   * ONE READ, MERGE AND WRITE PER KIND. Every stored kind is a single list under one key, so
   * `put` rewrites the whole list for each record. A fresh sign-in pulls the whole account, and
   * doing that once per record without waiting for anything held a full copy of the library per
   * record in flight: on 2026-09-30 an account of 138 graphics and 13 productions (about 27 MB)
   * ran Chrome's renderer out of memory within seconds of signing in, on every reload. Graphics,
   * productions, looks and videos are written once each; the rest hold one record and go through
   * `put`.
   *
   * EVERY WRITE IS MADE BEFORE THE FIRST WAIT. The caller has just checked that nobody edited these
   * records here (sync.ts, `unchanged`); one written after a wait would go over an edit made in it
   * (#4823).
   */
  async putMany(records: StoredRecord[]): Promise<void> {
    const graphics: GraphicDoc[] = [];
    const shows: Show[] = [];
    const looks: SavedLook[] = [];
    const videos: SavedVideoRecord[] = [];
    const rest: StoredRecord[] = [];
    for (const record of records) {
      if (record.kind === 'graphic') graphics.push(record.body as GraphicDoc);
      else if (record.kind === 'show') shows.push(record.body as Show);
      else if (record.kind === 'look') looks.push(record.body as SavedLook);
      else if (record.kind === 'video') videos.push(record.body as SavedVideoRecord);
      else rest.push(record);
    }
    const writes = await Promise.allSettled([
      graphics.length > 0 ? kept('spx-gfx-graphics', () => upsertGraphics(graphics)) : null,
      shows.length > 0 ? kept('spx-gfx-shows', () => upsertShows(shows)) : null,
      looks.length > 0 ? kept('spx-gfx-looks', () => upsertLooks(looks)) : null,
      videos.length > 0 ? kept('spx-gfx-video-saved', () => upsertSavedVideoRecords(videos)) : null,
      ...rest.map((record) => this.put(record)),
    ]);
    const refused = writes.find((write): write is PromiseRejectedResult => write.status === 'rejected');
    if (refused) throw refused.reason;
  }

  /** The working draft stops being that graphic: another device's version holds its id now, so
   *  the draft links to the copy that holds its own saved work instead of writing over the
   *  other device's (#1443, #1466). */
  lostConflict(record: StoredRecord, copy: StoredRecord): { found: StoredRecord; rewritten: StoredRecord }[] {
    if (record.kind !== 'graphic') return [];
    const found = loadProject();
    const waiting = !sameWorkspaceValue(authoringWorkspace(), found?.workspace);
    const { template, legibility, aiSpec, aiThread } = copy.body as GraphicDoc;
    if (!graphicSuperseded(record.id, { id: copy.id, template, legibility, aiSpec, aiThread })) return [];
    const project = loadProject();
    if (!found || !project) return [];
    const rewritten = toStoredRecord('project', project.id, project);
    // An edit still waiting for its autosave went into the rewrite: what was found is that new too.
    return [{ found: { ...toStoredRecord('project', found.id, found), ...(waiting ? { updatedAt: rewritten.updatedAt } : {}) }, rewritten }];
  }

  async readBase(kind: SyncKind, id: string): Promise<StoredRecord | null> {
    const json = await readSyncBase(`${kind}:${id}`);
    if (json === null) return null;
    const record = JSON.parse(json) as StoredRecord;
    return record.kind === kind && record.id === id ? record : null;
  }

  async keepBase(record: StoredRecord): Promise<void> {
    await writeSyncBase(`${record.kind}:${record.id}`, record.deleted ? null : JSON.stringify(record));
  }

  /** A production is merged by the team rule (model/showSyncMerge.ts), then its OBS scenes are
   *  separated as a team merge's are. Other kinds keep their "(conflicted copy)". */
  mergeConflict(base: StoredRecord, ours: StoredRecord, theirs: StoredRecord): { record: StoredRecord; lost: string[]; gathered: boolean } | null {
    if (ours.kind !== 'show') return null;
    const now = new Date().toISOString();
    const merged = mergeSyncedShow(base.body as Show, ours.body as Show, theirs.body as Show, now);
    const said = { lost: merged.lost, gathered: merged.gathered };
    if (merged.theirs) return { record: theirs, ...said };
    return { record: toStoredRecord('show', ours.id, separateMergedScenes(merged.doc, theirs.body as Show)), ...said };
  }

  async remove(kind: SyncKind, id: string): Promise<void> {
    if (kind === 'look') deleteLook(id);
    else if (kind === 'show') deleteShow(id);
    else if (kind === 'graphic') deleteGraphic(id);
    else if (kind === 'video') deleteSavedVideoProject(id);
    else if (kind === 'project') clearProject();
    else if (kind === 'profile') clearProfile();
    else if (kind === 'brand') clearLegacyBrand();
  }
}
