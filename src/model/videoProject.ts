// Persistence for video projects, mirroring project.ts (one autosaved "current" slot) and
// packets.ts (a durable saved list with soft-delete tombstones for future cloud sync).
// Completely separate keys from the SPX world - the two editors never touch each other's
// storage. Cloud sync of these records is a follow-up (the `kind: 'video'` discriminant and
// the AssetFile shape are already sync-ready); the code notes where it plugs in.

import type { VideoProject } from './videoTypes';
import { durable } from './durableStore';
import { storageFull } from './reserveWords';
import { keptWrite } from './keptWrite';
import { readHeld, storedAsRead, writeHeld } from './heldRecords.ts';

/** The current working video project - autosaved so a reload restores it. One slot. */
const CURRENT_KEY = 'spx-gfx-video-project';
/** Explicitly saved video projects ("My videos"). */
const SAVED_KEY = 'spx-gfx-video-saved';

/** A saved-list record. Soft-delete tombstone for cloud-sync parity (see Packet.deleted). */
export interface SavedVideoRecord {
  id: string;
  name: string;
  updatedAt: string; // ISO
  project: VideoProject;
  deleted?: boolean;
}

function notifyDataChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('spx-data-changed'));
}

function isVideoProject(p: unknown): p is VideoProject {
  return (
    !!p &&
    typeof p === 'object' &&
    (p as VideoProject).kind === 'video' &&
    typeof (p as VideoProject).id === 'string' &&
    typeof (p as VideoProject).tsx === 'string'
  );
}

/** Fill in fields added after a record was stored (forward-compatible load). */
function normalizeVideoProject(p: VideoProject): VideoProject {
  const inputs = Array.isArray(p.inputs) ? p.inputs : [];
  // A project stored before authoredFor existed: we don't know what its code was written for,
  // and guessing would raise a drift warning about settings nobody has touched. null = silent.
  const authoredFor = p.authoredFor ?? null;
  // Records stored before the engine existed are Remotion projects by definition.
  const engine = p.engine === 'hyperframes' ? 'hyperframes' : 'remotion';
  const html = typeof p.html === 'string' ? p.html : '';
  if (
    inputs === p.inputs &&
    authoredFor === p.authoredFor &&
    engine === p.engine &&
    html === p.html
  ) {
    return p;
  }
  return { ...p, inputs, authoredFor, engine, html };
}

// ── Current slot ─────────────────────────────────────────────────────────────

/**
 * Whether an autosaved video project exists - an existence probe only. The slot can hold
 * megabytes of data-URL assets, so boot-time code (the wizard's should-I-open decision)
 * must not parse it just to learn there is work to return to.
 */
export function hasCurrentVideoProject(): boolean {
  try {
    return durable.getItem(CURRENT_KEY) !== null;
  } catch {
    return false;
  }
}

export function loadCurrentVideoProject(): VideoProject | null {
  try {
    const raw = durable.getItem(CURRENT_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as unknown;
    return isVideoProject(p) ? normalizeVideoProject(p) : null;
  } catch {
    return null;
  }
}

/**
 * Persist the working video project.
 *
 * The boolean means ACCEPTED, not landed. The durable store takes a write and confirms it a
 * moment later (durableStore.ts), so `false` here is only the degraded localStorage path
 * refusing outright; a refusal from IndexedDB arrives afterwards. The shell's "could not save"
 * warning therefore waits on the write's receipt in store/videoProjectStore.ts - trusting
 * this return value alone made a project that failed to save look saved.
 *
 * It still says more than SPX's `saveProject`, which fails silently: video assets are base64
 * and big, so losing a write here loses noticeably more work.
 */
export function saveCurrentVideoProject(project: VideoProject): boolean {
  try {
    durable.setItem(
      CURRENT_KEY,
      JSON.stringify({ ...project, updatedAt: new Date().toISOString() }),
    );
    notifyDataChanged();
    return true;
  } catch {
    return false;
  }
}

export function clearCurrentVideoProject(): void {
  try {
    durable.removeItem(CURRENT_KEY);
    notifyDataChanged();
  } catch {
    // Non-fatal.
  }
}

// ── Saved list ("My videos") ─────────────────────────────────────────────────

/** The read shape of a stored record. One whose project does not read is no counterpart of any. */
const readRecord = (r: SavedVideoRecord): SavedVideoRecord => (isVideoProject(r.project) ? { ...r, project: normalizeVideoProject(r.project) } : r);

function readSaved(): SavedVideoRecord[] {
  try {
    const raw = durable.getItem(SAVED_KEY);
    if (!raw) return [];
    const list = readHeld<unknown>(SAVED_KEY, raw);
    if (!Array.isArray(list)) return [];
    return list
      .filter((r): r is SavedVideoRecord => !!r && isVideoProject((r as SavedVideoRecord).project))
      .map(readRecord);
  } catch {
    return [];
  }
}

function writeSaved(list: SavedVideoRecord[]): boolean {
  try {
    const stored = storedAsRead(SAVED_KEY, durable.getItem(SAVED_KEY) ?? '[]', readRecord);
    durable.setItem(SAVED_KEY, writeHeld(SAVED_KEY, list.map((record) => stored(record) ?? record)));
    notifyDataChanged();
    return true;
  } catch {
    return false;
  }
}

/** Live (non-tombstoned) saved projects, newest first. */
export function listSavedVideoProjects(): SavedVideoRecord[] {
  return readSaved()
    .filter((r) => !r.deleted)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

/** Save or update a project in the list (keyed by project.id). Returns false on quota. */
export function upsertSavedVideoProject(project: VideoProject): boolean {
  const rec: SavedVideoRecord = {
    id: project.id,
    name: project.name,
    updatedAt: new Date().toISOString(),
    project,
  };
  const rest = readSaved().filter((r) => r.id !== project.id);
  return writeSaved([rec, ...rest]);
}

let lastKeep: Promise<string | null> = Promise.resolve(null);

/** The explicit keep: the project into the saved list, and why storage refused it, or null once the
 *  browser's database holds it. The caller reports it (model/keptWrite.ts). Answers come in the
 *  order of the saves, so an older refusal never speaks over a newer save that landed. */
export function keepVideoProject(project: VideoProject): Promise<string | null> {
  const { kept } = keptWrite(() => ({ error: upsertSavedVideoProject(project) ? null : 'refused' }), [SAVED_KEY]);
  lastKeep = lastKeep.then(() => kept);
  return lastKeep;
}

/** Tombstone a saved project (kept in storage for cloud-sync deletes). The payload is
 *  stripped to a minimal stub — video assets are big, and a tombstone only needs to carry
 *  the id + timestamp (the stub still passes isVideoProject, so the record stays readable). */
export function deleteSavedVideoProject(id: string): void {
  const list = readSaved().map((r) =>
    r.id === id
      ? {
          ...r,
          deleted: true,
          updatedAt: new Date().toISOString(),
          project: { ...r.project, tsx: '', html: '', assets: [], chat: [], inputs: [] },
        }
      : r,
  );
  writeSaved(list);
}

// ── The cloud-sync seam (backend/storage.ts 'video' kind) ────────────────────

/** All saved records INCLUDING tombstones — for the sync engine. */
export function loadAllSavedVideoRecords(): SavedVideoRecord[] {
  return readSaved();
}

/** Insert or replace whole records by id, in one write (the storage seam's put('video') and its
 *  bulk pull, incl. pulled tombstones). Preserves the given updatedAt and deleted flag — never
 *  restamps. Answers why the browser refused it, or null. */
export function upsertSavedVideoRecords(records: SavedVideoRecord[]): string | null {
  const ids = new Set(records.map((r) => r.id));
  const rest = readSaved().filter((r) => !ids.has(r.id));
  return writeSaved([...records, ...rest]) ? null : storageFull('This browser could not store the videos.');
}

/** Drop local tombstones older than the cutoff (the sync controller's coordinated purge). */
export function purgeOldVideoTombstones(beforeIso: string): void {
  const all = readSaved();
  const kept = all.filter((r) => !r.deleted || r.updatedAt >= beforeIso);
  if (kept.length !== all.length) writeSaved(kept);
}
