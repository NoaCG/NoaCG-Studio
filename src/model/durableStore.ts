// The DURABLE STORE - where the heavy saved documents actually live.
//
// WHY THIS EXISTS. localStorage caps an origin at roughly 5 MB, and a saved graphic is far
// bigger than its code: an uploaded image is a base64 data URL (+33%), localStorage stores
// UTF-16 so every character costs two bytes (x2), and a library record keeps the Reset
// baseline, a second copy of the same template (x2). A 150 KB logo therefore costs ~820 KB of
// the quota, the library fills after about ten graphics, and every save from then on fails.
// That is a real failure the owner hit in use, not a theoretical limit.
//
// IndexedDB replaces localStorage - the same layer (the browser, offline-first, no account),
// with a quota measured in gigabytes rather than megabytes. It does NOT replace the Supabase
// backend, which is the server layer an account unlocks; the product wants both.
//
// THE SHAPE. IndexedDB is asynchronous and localStorage is not, and the whole app reads these
// documents synchronously - from React renders, from module scope (templateStore reads the
// autosaved project as it loads), from the sync engine. So this module keeps a synchronous
// in-memory MIRROR and persists behind it:
//
//   read   - answered from the mirror, synchronously, exactly like localStorage
//   write  - updates the mirror synchronously, then queues a serialized IndexedDB put
//   hydrate- once, before the app mounts (src/main.tsx), so no read ever races the mirror
//
// Every model module keeps the signatures it had. What changes is WHEN a write's success is
// known: not on return, but a moment later. So a refusal cannot come back as that call's return
// value, and it is announced instead - `spx-storage-error`, which App.tsx turns into the same
// "Could not save" dialog and failed save status a synchronous quota error used to produce. Two
// rules keep that honest rather than merely loud:
//
//   - a refused write ROLLS THE MIRROR BACK, so the app never spends the session showing an
//     edit that no reload will reproduce ("the library keeps the last good copy" is true
//     immediately, not only after a refresh);
//   - every write is ATTEMPTED. An earlier refusal never blocks a later save - that is what
//     makes freeing space recover without a reload, and a "the store is full" latch that
//     short-circuits the next write deadlocks exactly the write that would clear it.
//
// The `try { setItem } catch { return 'Browser storage is full...' }` branches in the model
// modules therefore no longer fire against IndexedDB; they remain the live path in the
// degraded localStorage fallback below, where setItem really does throw.
//
// WHAT LIVES HERE, AND WHAT DOES NOT. Only the heavy documents move: the graphics library,
// productions, the working graphic and video slots, the saved videos, looks, and the retired
// packet store (which a legacy migration still reads). Small device preferences - prefs,
// layout, doc kind, brand, AI settings, sync metadata - stay in localStorage: they are
// kilobytes, they are read before hydration by design, and the E2E suite seeds several of
// them through `addInitScript`, which cannot reach IndexedDB.
//
// DEGRADING HONESTLY. A browser with no IndexedDB (private modes, locked-down embedders) or a
// database written by a NEWER build (a higher version number, which `open` rejects) falls back
// to localStorage for everything - the old ~5 MB ceiling, but never a crash and never eaten
// data. An older build reading a migrated profile finds the localStorage keys gone and starts
// empty rather than corrupt; the IndexedDB copy is untouched and returns when the newer build
// does. That is the reason the migration is one-way and marked, not a mirror kept in sync.
//
// ONE TEXT PER LIST, OR ONE VALUE PER RECORD. The lists (graphics, productions, looks, saved videos)
// are read and written in either form (./recordStore.ts). Which one a library is in is a fact of the
// database, read inside every write, and a tab follows another tab's change of it. The mirror then
// holds a list's records (`HeldList`) where it otherwise holds its text.
//
// ONE LIBRARY PER ACCOUNT. Each account that signs in on this browser keeps its documents under
// its own key names (model/accountScope.ts), and only the library in use is ever loaded into
// the mirror. This is a naming change, not a format change: the signed-out workspace keeps the
// plain names every earlier build wrote. Signing in opens a separate library, and DB_VERSION
// stays where it is. A build from before this change sees only the plain
// names - an account's library is invisible to it, never damaged by it.

import { isCueDraftFields, type CueFields, type DraftCommit, type DraftCommitId } from './cueDraftCommit';
import { accountKey, enterReserveCopy, libraryAccount, RESERVE_SYNC_NOTES_KEY, SYNC_NOTES_KEY, unscopedKey } from './accountScope';
import { uuid } from './id';
import { heldAside, HeldList, heldRecordsOf, shareList, storeByRecord, type DurableValue } from './heldRecords.ts';
import { refusedForSize, tooLargeWords } from './listLimit.ts';
import { storageFull } from './reserveWords';
import * as byRecord from './recordStore.ts';
import { CLOSING_SAVES_KEY, closingLists, closingNote, forgetClosing, keepClosing, withClosing, withdrawClosing } from './closingSaves.ts';
import { isRecordKey, RECORD_KEYS, type RecordIndex, type RecordKey, type Unreadable } from './recordStore.ts';

const DB_NAME = 'noacg-studio';
/** Format version. A breaking change to how records are stored bumps this and migrates in
 *  `upgradeDatabase`; a newer database than this build understands is refused (see above). */
const DB_VERSION = 1;
const STORE = 'kv';
const MIGRATED_KEY = '__migrated-from-localstorage';
const CUE_COMMIT_PREFIX = '__cue-draft-v1:';
const SYNC_BASE_PREFIX = '__sync-base-v1:';
const cueCommitKey = (showId: string, stream: string, account: string | null) =>
  accountKey(CUE_COMMIT_PREFIX + encodeURIComponent(showId) + ':' + stream, account);

function cueCommit(raw: unknown): DraftCommit | null {
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : null;
    if (value?.v === 1 && typeof value.cueId === 'string' && Number.isSafeInteger(value.revision)
      && value.revision > 0 && isCueDraftFields(value.text) && isCueDraftFields(value.submitted)) return value;
  } catch { /* Unreadable proof cannot grant authority. */ }
  return null;
}

export async function readCueDraftCommit(showId: string, stream: string): Promise<DraftCommit | null | undefined> {
  const account = namespace;
  if (!db || !usingIndexedDb) return undefined;
  try {
    const raw = await idbReadRecord(db, cueCommitKey(showId, stream, account));
    if (namespace !== account) return undefined;
    return raw === undefined ? null : cueCommit(raw) ?? undefined;
  } catch { return undefined; }
}

export function forgetCueDraftCommit(showId: string, id: DraftCommitId, canRelease: () => boolean): void {
  if (!db || !usingIndexedDb || !canRelease()) return;
  const account = namespace;
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    const key = cueCommitKey(showId, id.stream, account);
    const request = store.get(key);
    request.onsuccess = () => {
      const receipt = cueCommit(request.result);
      if (receipt && receipt.revision <= id.revision && namespace === account && canRelease()) store.delete(key);
    };
  } catch { /* A cleanup failure leaves the proof available. */ }
}

type CueCommitWrite = {
  showId: string;
  cueId: string;
  id: DraftCommitId;
  submitted: CueFields;
  text: (value: DurableValue) => CueFields | undefined;
};

/**
 * The keys this store owns. Everything else stays in localStorage. Kept explicit rather than
 * derived from an `spx-gfx-` prefix so moving a key is a deliberate decision with the
 * hydration-order consequence thought through, never a side effect of naming.
 */
export const DURABLE_KEYS = [
  'spx-gfx-graphics', // the graphics library (model/library.ts)
  'spx-gfx-shows', // productions (model/shows.ts)
  'spx-gfx-project', // the working graphic slot (model/project.ts)
  'spx-gfx-video-project', // the working video slot (model/videoProject.ts)
  'spx-gfx-video-saved', // saved videos (model/videoProject.ts)
  'spx-gfx-looks', // brand looks (model/packets.ts)
  'spx-gfx-packets', // the retired package store, still read by library.ts's v1 migration
  'spx-gfx-team-outbox', // unacknowledged team edits, scoped to the library's account
] as const;

export type DurableKey = (typeof DURABLE_KEYS)[number];

const durableKeySet: ReadonlySet<string> = new Set<string>(DURABLE_KEYS);

// ── Whose library ────────────────────────────────────────────────────────────
//
// Every durable key is stored under the name `model/accountScope.ts` gives it in the library in
// use: the plain name for the signed-out workspace, `<key>@<user id>` for an account's. The rest
// of the app only ever says the plain name, and this module translates at the storage boundary,
// so no model module knows libraries exist. The account is read ONCE, as the module loads: a
// change of account reloads the page (backend/accountLibrary.ts), and the one change made in
// place - `adoptSignedOutLibrary` - updates it itself.
let namespace: string | null = libraryAccount();

let accountAuthoringEnabled = true;
export function setAccountAuthoringEnabled(enabled: boolean): void {
  if (accountAuthoringEnabled === enabled) return;
  if (!enabled && namespace !== null && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('noacg-account-authoring-pausing'));
  accountAuthoringEnabled = enabled;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('noacg-account-authoring'));
}
export function canAuthorAccount(): boolean {
  return namespace === null || accountAuthoringEnabled;
}
/** Tell the authoring readers when a library move changed canAuthorAccount() (#2901). */
function namespaceMoved(couldAuthor: boolean): void {
  if (canAuthorAccount() !== couldAuthor && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('noacg-account-authoring'));
}
export function assertAccountAuthoring(): void {
  if (!canAuthorAccount()) throw new Error('Account editing is paused. Sign in again. Pending work is preserved on this device.');
}

/** The name `key` is stored under in the library currently in use. */
function physical(key: string): string {
  return accountKey(key, namespace);
}

// ── State ────────────────────────────────────────────────────────────────────

/** The synchronous mirror. Authoritative once hydrated. */
const mirror = new Map<string, DurableValue>();

/** The lists this library stores one record at a time (./recordStore.ts), each with its index as this
 *  tab last knew it. A list without one is stored as one text. */
const indexes = new Map<RecordKey, RecordIndex>();
/** Stored records that did not read. They are left as they are, and the storage notice says so. */
const unreadable = new Map<RecordKey, Unreadable[]>();

/** Null until hydration decides. `false` = degraded to localStorage (see the header). */
let db: IDBDatabase | null = null;
let hydrated = false;
let usingIndexedDb = false;

/** Why this session is NOT on IndexedDB (null = it is). Read by the boot-health notice and
 *  the connection check, so a restricted browser fails loudly instead of silently. */
export type DurableDegradeReason = 'no-indexeddb' | 'open-failed' | 'read-failed' | 'timeout';
let degradeReason: DurableDegradeReason | null = null;

/**
 * Hydration's outcome is FINAL the moment it is decided, whichever side decides it first.
 * A wedged IndexedDB backend (an `open` that never fires any event - seen behind corporate
 * site-data policies and AV interception, and the one failure mode `openDatabase` cannot turn
 * into a rejection) would otherwise park the whole boot behind an await that never resolves.
 * So hydration races a timeout, and this latch is what makes the race safe: if the timeout
 * degrades the session to localStorage, a LATE open must be abandoned - were it committed, the
 * app would have already booted from (empty) localStorage, and the first autosave through the
 * suddenly-active mirror would overwrite the saved documents with a blank session.
 */
let settled = false;

/** How long boot waits for IndexedDB before degrading to localStorage. Generous against a slow
 *  disk, small against a person watching a stuck tab. */
const HYDRATE_TIMEOUT_MS = 4000;

/**
 * Writes that have been HANDED TO the database and not yet settled.
 *
 * The transaction is opened SYNCHRONOUSLY inside `setItem` rather than chained behind a
 * promise, and that is a durability decision, not a style one: a promise chain defers the
 * transaction by at least a microtask, and a reload in that window loses the write while the
 * mirror - and therefore the whole app - has already reported it saved. Measured, that window
 * was wide enough for a spec to observe a saved project and find it gone after `page.reload()`.
 *
 * Ordering survives the change because IndexedDB already guarantees it: readwrite transactions
 * over the same object store run in the order they were created. So two saves of one key still
 * land in order, without this module keeping a queue to make it so.
 */
const pending = new Set<Promise<void>>();

/** The newest write queued per key, so a failure knows whether it is still the current one. */
const latestWrite = new Map<string, number>();
let writeSeq = 0;
export interface DurableWriteReceipt {
  readonly sequence: number;
  readonly key: string;
  readonly value: DurableValue | null;
  /** The exact rebased value after this transaction settles successfully. */
  readonly committedValue?: () => DurableValue | null;
  readonly account: string | null;
  readonly settled: Promise<string | null>;
}
const receipts = new Map<string, DurableWriteReceipt>();
const receiptObservers = new Set<(receipt: DurableWriteReceipt) => void>();
const conditionalWrites = new Map<string, () => void>();
// A cue recovery (a conditional write with a draft) still in flight, by its cancel.
const cueRecoveries = new Set<() => void>();
let librarySwitching = false;

/**
 * An account switch has started (backend/accountLibrary.ts): the library in use is about to be
 * left. A cue recovery that has not yet decided must not land there and consume the owed edit,
 * which stays owed under that account; one in flight is aborted and a new one refuses. Ordinary
 * writes still flush. The switch reloads the page; the returned function undoes this for a
 * switch that failed before it reloaded.
 */
export function revokeCueRecoveryForSwitch(): () => void {
  librarySwitching = true;
  for (const cancel of [...cueRecoveries]) cancel();
  return () => { librarySwitching = false; };
}

function recordReceipt(receipt: DurableWriteReceipt): void {
  receipts.set(receipt.key, receipt);
  for (const observer of receiptObservers) observer(receipt);
}

/** Collect the puts made by one synchronous edit, including reentrant change listeners. A
 * later listener's successful put must not conceal the edit's earlier failed put. */
export function captureDurableWrites<T>(key: DurableKey, write: () => T): { result: T; receipts: DurableWriteReceipt[] } {
  const captured: DurableWriteReceipt[] = [], account = namespace;
  const observer = (receipt: DurableWriteReceipt) => { if (receipt.key === key && receipt.account === account) captured.push(receipt); };
  receiptObservers.add(observer);
  try { return { result: write(), receipts: captured }; }
  finally { receiptObservers.delete(observer); }
}

/** Puts on `key` handed to the database and not yet settled, oldest first. A save of the working
 *  draft claims these as it starts (store/saveActions.ts): its link write supersedes them, so
 *  their refusal must not surface as a notice after the save has answered (#1382). */
const unsettled = new Set<DurableWriteReceipt>();
export function unsettledWrites(key: DurableKey): DurableWriteReceipt[] {
  return [...unsettled].filter((receipt) => receipt.key === key && receipt.account === namespace);
}

/** Capture immediately after a synchronous model edit; this receipt belongs to that put. */
export function lastDurableWrite(key: string): DurableWriteReceipt | undefined {
  return receipts.get(key);
}

/** How many callers wait on each write sequence (`commitDurableReceipt`). */
const claimed = new Map<number, number>();

/**
 * Wait for exactly this write and CLAIM its failure. The claim is taken before the first await,
 * so a write still pending when it is claimed is never announced generically, however long the
 * caller waits. One that already failed is taken back from `unclaimedFailure` below.
 * Counted, because two callers can wait on one write. A caller that must know whether ITS write
 * landed uses this rather than `commitDurableWrites`: that waits for every pending write, and an
 * unrelated slower one (an autosave of the working draft) can outlast the announcement's
 * macrotask, so a refused Save was announced generically and Save was told it landed (#1351).
 */
export async function commitDurableReceipt(receipt: DurableWriteReceipt): Promise<string | null> {
  const { sequence } = receipt;
  claimed.set(sequence, (claimed.get(sequence) ?? 0) + 1);
  try {
    const error = await receipt.settled;
    if (unclaimedFailure?.sequence === sequence) unclaimedFailure = null;
    return error;
  } finally {
    const left = (claimed.get(sequence) ?? 1) - 1;
    if (left > 0) claimed.set(sequence, left);
    else claimed.delete(sequence);
  }
}

/**
 * A failure nobody has looked at yet. THE CLAIM PROTOCOL: a caller that cares which save failed
 * - "Adding “Clean Clock” to a production" says far more than "a write failed" - awaits
 * `commitDurableWrites()` and CLAIMS the message, reporting it in its own words. Everything
 * else (autosaves, background writes) leaves it unclaimed, and it is announced generically a
 * tick later. The macrotask gives `commitDurableWrites` a turn to take a failure, but it is a
 * race whenever another pending write settles later than the refused one; a caller that has to
 * know about its own write claims that write's receipt instead (`commitDurableReceipt`).
 */
let unclaimedFailure: { key: string; message: string; sequence?: number } | null = null;

/** Hold the failure open for one macrotask so a caller can claim it, then announce what is left. */
function reportError(key: string, message: string, sequence?: number): void {
  if (sequence !== undefined && claimed.has(sequence)) return;
  unclaimedFailure = { key, message, sequence };
  setTimeout(() => {
    if (!unclaimedFailure) return;
    const failure = unclaimedFailure;
    unclaimedFailure = null;
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('spx-storage-error', { detail: failure }));
  }, 0);
}

/** Text a person has typed that a box still holds back (home/useDeferredEdits `landOnCommit`). */
const heldEdits = new Set<() => void>();

/**
 * Let a box that holds typed text back hand it over whenever someone waits for the saves to land
 * ({@link commitDurableWrites}): "everything is saved" must include what was typed. Only for a box
 * whose half-typed value is harmless to save, since a background save can ask mid-word. Returns
 * the unregister.
 */
export function landOnCommit(land: () => void): () => void {
  heldEdits.add(land);
  return () => {
    heldEdits.delete(land);
  };
}

/**
 * Wait for the writes just queued to reach the database, and CLAIM any failure among them.
 * Returns the message when something was refused (the caller reports it in its own words, and
 * no generic announcement follows), or null when everything landed. Text held by a box registered
 * with {@link landOnCommit} is written first, so it is part of what this waits for.
 *
 * For a moment when EVERYTHING must be stored, as before a sync. It cannot answer for one save: a
 * slower write of another key can outlast the refusal, which is then announced and not returned.
 * A surface reporting its own save uses `keptWrite` (./keptWrite.ts).
 */
export async function commitDurableWrites(): Promise<string | null> {
  for (const land of [...heldEdits]) land();
  await flushDurableStore();
  const failure = unclaimedFailure;
  unclaimedFailure = null;
  return failure?.message ?? null;
}

/**
 * As {@link commitDurableWrites}, for the writes of one key: what Publish waits for, where a refused
 * edit of the production must stop it. It waits for the other keys too, but each of this key's
 * pending writes is claimed first, so a slower write cannot outlast its refusal and hide it.
 */
export async function commitDurableKey(key: DurableKey): Promise<string | null> {
  for (const land of [...heldEdits]) land();
  let refused: string | null = null;
  // Refused already, and not announced yet: the next macrotask would.
  if (unclaimedFailure?.key === key) {
    refused = unclaimedFailure.message;
    unclaimedFailure = null;
  }
  const answers = await Promise.all(unsettledWrites(key).map(commitDurableReceipt));
  // An undo on its way has no receipt, and shows only once it is stored.
  await flushDurableStore();
  return refused ?? answers.find(Boolean) ?? null;
}

/** Reusable binary assets use the same account-scoped database, outside document JSON. */
export async function readAudioBlob(hash: string): Promise<Blob | null> {
  await hydrateDurableStore();
  if (!db || !usingIndexedDb) return null;
  return new Promise((resolve, reject) => {
    const tx = db!.transaction(STORE, 'readonly');
    const request = tx.objectStore(STORE).get(physical(`__audio:${hash}`));
    tx.oncomplete = () => resolve(request.result instanceof Blob ? request.result : null);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** THE SYNC'S MERGE BASE of one record (backend/sync.ts, #2562): the version this device and the
 *  cloud last held alike, as JSON. Read only when a pass merges, so never in the mirror. Null when
 *  none is kept or IndexedDB is not in use. */
export async function readSyncBase(key: string): Promise<string | null> {
  await hydrateDurableStore();
  if (!db || !usingIndexedDb) return null;
  const raw = await idbReadRecord(db, physical(SYNC_BASE_PREFIX + key));
  return typeof raw === 'string' ? raw : null;
}

/** Keep (or with null, forget) the merge base of one record. Rejects when IndexedDB refused it. */
export async function writeSyncBase(key: string, json: string | null): Promise<void> {
  await hydrateDurableStore();
  if (!db || !usingIndexedDb) return;
  await idbWrite(db, [[physical(SYNC_BASE_PREFIX + key), json]]);
}

/** THE ONE PRODUCTION A SIGN-IN BRINGS ALONG (components/home/useSignInBring.ts, #2948):
 *  written while the signed-out library is loaded and read back on the account's, so the
 *  key is the plain one in every library. One slot, so an abandoned bring never piles up; the tab's
 *  note names the token that must match. Never in the mirror, never synced. */
const BRING_SLOT = '__bring-v1';

export async function readBringSlot(): Promise<string | null> {
  await hydrateDurableStore();
  if (!db || !usingIndexedDb) return null;
  const raw = await idbReadRecord(db, BRING_SLOT);
  return typeof raw === 'string' ? raw : null;
}

/** Fill (or with null, empty) the slot. Rejects without IndexedDB or when it refused the write. */
export async function writeBringSlot(json: string | null): Promise<void> {
  await hydrateDurableStore();
  if (!db || !usingIndexedDb) {
    if (json === null) return;
    throw new Error('Bringing a production needs browser storage. Enable IndexedDB and reopen.');
  }
  await idbWrite(db, [[BRING_SLOT, json]]);
}

export async function writeAudioBlob(hash: string, blob: Blob): Promise<void> {
  await hydrateDurableStore();
  if (!db || !usingIndexedDb) throw new Error('Saving shared sounds needs browser storage. Enable IndexedDB and reopen.');
  await new Promise<void>((resolve, reject) => {
    const tx = db!.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(blob, physical(`__audio:${hash}`));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// ── The localStorage fallback (also the pre-hydration path) ──────────────────

function localStorageKeys(): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key !== null) keys.push(key);
    }
  } catch {
    // No localStorage, nothing to list.
  }
  return keys;
}

function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function lsSet(key: string, value: string): void {
  // Deliberately NOT caught: the caller's quota branch is the whole point.
  localStorage.setItem(key, value);
}

function lsRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing to do - the key is already unreachable.
  }
}

// ── IndexedDB plumbing ───────────────────────────────────────────────────────

function upgradeDatabase(target: IDBDatabase): void {
  if (!target.objectStoreNames.contains(STORE)) target.createObjectStore(STORE);
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (e) {
      reject(e instanceof Error ? e : new Error('indexedDB.open failed'));
      return;
    }
    request.onupgradeneeded = () => upgradeDatabase(request.result);
    request.onsuccess = () => resolve(request.result);
    // A VersionError lands here: the profile was written by a newer build, so this one
    // degrades to localStorage rather than downgrading anybody's data.
    request.onerror = () => reject(request.error ?? new Error('indexedDB.open was refused'));
    request.onblocked = () => reject(new Error('indexedDB.open is blocked by another tab'));
  });
}

/** One key's current value, straight from the database - what another tab's write left there. */
async function idbReadKey(target: IDBDatabase, key: string): Promise<string | null> {
  const raw = await idbReadRecord(target, key);
  return typeof raw === 'string' ? raw : null;
}

function idbReadRecord(target: IDBDatabase, key: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const tx = target.transaction(STORE, 'readonly');
    const request = tx.objectStore(STORE).get(key);
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB read failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB read was aborted'));
  });
}

/** True from `pagehide` until the page is shown again (a back-forward cache restore). Registered
 *  as the module loads, so it is set before any component's own `pagehide` save runs. */
let pageClosing = false;
/** A list's own writes that have not landed yet, the oldest first. */
const unlanded = new Map<RecordKey, { before: DurableValue | null; value: DurableValue | null; account: string | null }[]>();
/** The saves of a cue's text that have not landed yet: each leaves its own note (./owedCueEdit.ts). */
const cueTextWrites = new Set<number>();
/** What this page has noted since `pagehide` (./closingSaves.ts). */
const notedClosing: { name: string; key: RecordKey; noted: Record<string, string> }[] = [];
/** The lists saved as text since `pagehide`. */
const savedClosing = new Set<RecordKey>();
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    pageClosing = true;
    for (const key of unlanded.keys()) noteClosing(key);
  }, { capture: true });
  window.addEventListener('pageshow', () => {
    pageClosing = false;
    for (const { name, key, noted } of notedClosing.splice(0)) withdrawClosing(name, key, noted);
    // Shown again after all: where another tab has converted a list, what was saved is only in the text.
    for (const key of savedClosing) void adoptWrite(key, true, true).then(() => mergeOlderBuild(key));
    savedClosing.clear();
  }, { capture: true });
}

/** One transaction applying a batch of puts/deletes. Rejects with the transaction's error, so
 *  a quota failure keeps its `QuotaExceededError` name for the caller to recognise. */
function idbWrite(target: IDBDatabase, entries: [string, string | null][], libraryMove?: { from: string | null; to: string | null }): Promise<void> {
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = target.transaction(STORE, 'readwrite');
    } catch (e) {
      reject(e instanceof Error ? e : new Error('IndexedDB is unavailable'));
      return;
    }
    const store = tx.objectStore(STORE);
    try {
      for (const [key, value] of entries) {
        if (value === null) store.delete(key);
        else store.put(value, key);
      }
      if (libraryMove) {
        const request = store.openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          const key = String(cursor.key), plain = unscopedKey(key);
          const audio = /^__audio:[a-f0-9]{64}$/.test(plain) && cursor.value instanceof Blob;
          const commit = plain.startsWith(CUE_COMMIT_PREFIX);
          // The records of a list, also where this tab holds the text: another tab, or a conversion that
          // ends as the library moves, may have stored them. And the text they were converted from.
          const list = RECORD_KEYS.find((name) => key.startsWith(`${accountKey(name, libraryMove.from)}/`) || (indexes.has(name) && key === accountKey(name, libraryMove.from)));
          if (list) {
            store.put(cursor.value, accountKey(list, libraryMove.to) + key.slice(accountKey(list, libraryMove.from).length)); cursor.delete();
          } else if ((audio || commit) && key === accountKey(plain, libraryMove.from)) {
            store.put(cursor.value, accountKey(plain, libraryMove.to)); cursor.delete();
          }
          cursor.continue();
        };
      } else if (pageClosing) {
        // A write made while the page is going away commits NOW rather than when the event loop
        // next goes idle, which a closing page never reaches: the browser drops a transaction
        // that has not asked to commit, and a box's last edit, saved on `pagehide`, was lost that
        // way (#792). Any other write keeps the auto-commit, so later requests can still join it.
        tx.commit?.();
      }
    } catch (e) {
      // A synchronous throw from put() (a quota refusal can surface this way) aborts the
      // whole batch, which is what keeps a multi-key migration all-or-nothing.
      try {
        tx.abort();
      } catch {
        // Already aborting.
      }
      reject(e instanceof Error ? e : new Error('IndexedDB write failed'));
      return;
    }
    tx.oncomplete = () => resolve();
    // Not on `error`, which comes before the abort that follows it and has no `tx.error` yet.
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write was aborted'));
  });
}

function isQuotaError(e: unknown): boolean {
  return e instanceof Error && (e.name === 'QuotaExceededError' || /quota/i.test(e.message));
}

/** The values of `keys` in one read-only transaction. Only the library in use is read at boot:
 *  another account's documents on the same browser are never loaded into this page. */
function idbReadKeys(target: IDBDatabase, keys: string[]): Promise<Map<string, string>> {
  return new Promise((resolve, reject) => {
    const out = new Map<string, string>();
    const tx = target.transaction(STORE, 'readonly');
    const store = tx.objectStore(STORE);
    for (const key of keys) {
      const request = store.get(key);
      request.onsuccess = () => {
        if (typeof request.result === 'string') out.set(key, request.result);
      };
    }
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB read failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB read was aborted'));
  });
}

// ── Hydration + the one-way move off localStorage ────────────────────────────

let hydration: Promise<void> | null = null;

/**
 * Load the durable documents into the synchronous mirror, moving them out of localStorage the
 * first time. Call ONCE before anything imports a model module that reads at load time
 * (src/main.tsx awaits this before importing App). Idempotent, and it never rejects: a browser
 * that cannot give us IndexedDB degrades to localStorage instead of failing to boot.
 */
export function hydrateDurableStore(): Promise<void> {
  if (!hydration) {
    hydration = (async () => {
      // The race, not a rejection: `openDatabase` can only reject on an event IndexedDB
      // actually fires, and a wedged backend fires none. See `settled` above for why the
      // loser of this race must then stand down entirely.
      await Promise.race([
        runHydration(),
        new Promise<void>((resolve) => setTimeout(resolve, HYDRATE_TIMEOUT_MS)),
      ]);
      if (!settled) finishDegraded('timeout');
    })();
  }
  return hydration;
}

/** Note this page's writes of `key` that have not landed, in case they never do (./closingSaves.ts).
 *  Their own value, not the mirror's: that one may hold a cue save which has its own note and proof. */
function noteClosing(key: RecordKey): void {
  const writes = (unlanded.get(key) ?? []).filter((write) => write.account === namespace);
  if (!writes.length) return;
  const records = (value: DurableValue | null) => (value === null ? null : heldRecordsOf(key, value)) ?? [];
  const name = accountKey(CLOSING_SAVES_KEY, namespace);
  try {
    notedClosing.push({ name, key, noted: keepClosing(name, key, writes.map(({ before }) => records(before)), records(writes[writes.length - 1].value)) });
  } catch { /* A list that does not read has nothing to note. */ }
}

/** Take in what a page that went away noted, comparing and storing in one transaction, and forget the
 *  note once a transaction finds nothing in it to store. A list that is one text may be put back by
 *  this tab's own save in between, so it looks again after it has stored something. */
async function takeClosing(): Promise<void> {
  const target = db, account = namespace, name = accountKey(CLOSING_SAVES_KEY, account);
  if (!target) return;
  for (const key of closingLists(name)) {
    if (!isRecordKey(key)) continue;
    const storedKey = accountKey(key, account);
    try {
      for (let look = 0, more = true; more && look < 5; look++) {
        const note = closingNote(name, key);
        more = await inTransaction(target, 'readwrite', (store) => new Promise<boolean>((resolve, reject) => {
          readList(store, key, storedKey, namespace === account ? mirror.get(key) ?? null : null, (read) => {
            try {
              const next = read.value === null ? null : withClosing(name, key, typeof read.value === 'string' ? JSON.parse(read.value) as unknown[] : read.value.records);
              if (next) putList(store, key, storedKey, read, new HeldList(next));
              resolve(next !== null);
            } catch (e) { reject(e as Error); }
          }, () => reject(new Error(UNREADABLE_MESSAGE)));
        }));
        if (!more) forgetClosing(name, key, note);
        if (namespace !== account) return;
        if (more) announceWrite(key);
        // The page that closed could not say whether its save landed, so this tab reads either way.
        if (more || look === 0) await adoptWrite(key, false, true);
      }
    } catch { /* The note stays, and the next start tries again. */ }
  }
}

const takingClosing = new Set<Promise<void>>();
function startTakingClosing(): void {
  const taking: Promise<void> = takeClosing().finally(() => takingClosing.delete(taking));
  takingClosing.add(taking);
}

/** Once this page has taken in what closed pages noted, or has waited as long as a start does. A sync
 *  pass reads the library after it: an edit that arrives during the pass, on a record the cloud changed
 *  as well, makes one "(conflicted copy)" without it and one with it (#5405). */
export async function closingTaken(): Promise<void> {
  if (takingClosing.size === 0) return;
  let limit: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(takingClosing),
    new Promise<void>((resolve) => { limit = setTimeout(resolve, HYDRATE_TIMEOUT_MS); }),
  ]);
  clearTimeout(limit);
}

async function runHydration(): Promise<void> {
  if (typeof indexedDB === 'undefined') {
    finishDegraded('no-indexeddb');
    return;
  }
  let opened: IDBDatabase;
  try {
    opened = await openDatabase();
  } catch {
    finishDegraded('open-failed');
    return;
  }
  // Arriving second in the race: the session already runs on localStorage and the app has
  // booted from it. Committing now would hand the mirror to autosave mid-session (see
  // `settled`); abandoning keeps the database exactly as the next healthy boot expects it.
  if (settled) {
    try {
      opened.close();
    } catch {
      // Nothing to release.
    }
    return;
  }
  try {
    const converted = await readConverted(opened);
    const stored = await idbReadKeys(opened, [MIGRATED_KEY, ...DURABLE_KEYS.filter((key) => !isRecordKey(key) || !converted.has(key)).map(physical)]);
    if (!settled && !stored.has(MIGRATED_KEY)) await migrateFromLocalStorage(opened, stored);
    if (settled) {
      opened.close();
      return;
    }
    // The mirror is keyed by the PLAIN name; `physical` only ever appears at the storage edge.
    for (const key of DURABLE_KEYS) {
      const value = stored.get(physical(key));
      const list = isRecordKey(key) ? converted.get(key) : undefined;
      if (list) holdAsRecords(key as RecordKey, list);
      else if (typeof value === 'string') mirror.set(key, value);
    }
    db = opened;
    usingIndexedDb = true;
    hydrated = true;
    settled = true;
    // Only on the IndexedDB path: the degraded fallback is localStorage, where the browser's own
    // `storage` event already tells the other tabs, and where there is no mirror to invalidate.
    startCrossTabInvalidation();
    // Not waited for: another tab's transaction could hold it, and the start with it.
    startTakingClosing();
  } catch {
    try {
      opened.close();
    } catch {
      // Closing a database that never opened cleanly is not worth reporting.
    }
    finishDegraded('read-failed');
    return;
  }
  // Best-effort: ask the browser not to evict this origin under storage pressure. Ignored
  // where unsupported, and a refusal changes nothing - eviction was already the status quo.
  try {
    void navigator.storage?.persist?.();
  } catch {
    // Not available; nothing to fall back to.
  }
}

/** The lists of the library in use that are stored one record at a time. */
function readConverted(target: IDBDatabase): Promise<Map<RecordKey, byRecord.LoadedRecords>> {
  return inTransaction(target, 'readonly', async (store) => {
    const lists = await Promise.all(RECORD_KEYS.map(async (key) => [key, await byRecord.loadRecords(store, physical(key))] as const));
    return new Map(lists.flatMap(([key, loaded]) => (loaded ? [[key, loaded] as const] : [])));
  });
}

/** From here on this tab reads and writes `key` one record at a time. */
function holdAsRecords(key: RecordKey, loaded: byRecord.LoadedRecords): void {
  storeByRecord(key, true);
  indexes.set(key, loaded.index);
  unreadable.set(key, loaded.unreadable);
  mirror.set(key, loaded.list);
}
/** The same. A tab that held the text and found records merges what else the text says, at once: until then
 *  an edit made before is not on screen. */
function followRecords(key: RecordKey, loaded: byRecord.LoadedRecords): void {
  const told = indexes.has(key);
  holdAsRecords(key, loaded);
  if (!told) void mergeOlderBuild(key);
}
/** From here on this tab reads and writes `key` as one text again. */
function holdAsText(key: RecordKey, text: string | null): void {
  storeByRecord(key, false);
  indexes.delete(key);
  unreadable.delete(key);
  if (text === null) mirror.delete(key);
  else mirror.set(key, text);
}

/** `value` in the form `key` is stored in now. A list names the records of `like` that say the same. */
function fitted(key: string, value: DurableValue, like: DurableValue | null): DurableValue {
  if (!isRecordKey(key) || !indexes.has(key)) return typeof value === 'string' ? value : JSON.stringify(value.records);
  const records = typeof value === 'string' ? heldRecordsOf(key, value) : value;
  if (!records) throw new Error('This list could not be read.');
  return shareList(records, like instanceof HeldList ? [like] : []);
}
const asList = (value: DurableValue | null): HeldList => (value instanceof HeldList ? value : byRecord.emptyList);

/** What a failed transaction still had to do says only that it ended; `tx.error` says why, and is sure to be
 *  there in the abort event alone. */
const saysEnded = (e: unknown): boolean => ['AbortError', 'TransactionInactiveError'].includes((e as Error | undefined)?.name ?? '');

/** One transaction over the store whose requests `run` makes, each after the last. Resolves with its
 *  answer once everything is stored; a throw aborts it. */
function inTransaction<T>(target: IDBDatabase, mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<T> | T): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = target.transaction(STORE, mode);
    let answer: T, error: unknown;
    const stop = (e: unknown) => { error ??= e; try { tx.abort(); } catch { /* Ending already: the event below follows. */ } };
    tx.onabort = () => reject((saysEnded(error) ? tx.error ?? error : error ?? tx.error ?? new Error('IndexedDB write was aborted')) as Error);
    try { void Promise.resolve(run(tx.objectStore(STORE))).then((value) => { answer = value; }, stop); }
    catch (e) { stop(e); }
    tx.oncomplete = () => { if (error === undefined) resolve(answer); else reject(error as Error); };
  });
}

/** IndexedDB is unusable here: keep reading and writing localStorage, ceiling and all. */
function finishDegraded(reason: DurableDegradeReason): void {
  if (settled) return;
  settled = true;
  degradeReason = reason;
  if (reason !== 'no-indexeddb') enterReserveCopy();
  db = null;
  usingIndexedDb = false;
  hydrated = true;
}

/**
 * The one-way move. Copy every durable key present in localStorage into IndexedDB in ONE
 * transaction, and only once it has committed remove them from localStorage - so a failure
 * part-way leaves the original data exactly where it was. The marker makes it run once; it is
 * written in the same transaction as the copy, so a marked database always has the data.
 */
async function migrateFromLocalStorage(
  target: IDBDatabase,
  stored: Map<string, string>,
): Promise<void> {
  const moving: [string, string][] = [];
  // Every library's keys move, not only the one in use: a browser that ran on the localStorage
  // fallback can hold several accounts' documents, and the marker below means this runs once.
  // Hence the keys come from localStorage itself rather than from DURABLE_KEYS.
  for (const key of localStorageKeys()) {
    if (!durableKeySet.has(unscopedKey(key))) continue;
    const value = lsGet(key);
    // A key already in IndexedDB wins: it is the newer copy by construction (this build wrote
    // it), and a stale localStorage leftover must never overwrite it. `stored` holds only the
    // library in use, so for any other key this asks the database directly.
    if (value === null || stored.has(key) || (await idbReadKey(target, key)) !== null) continue;
    moving.push([key, value]);
  }
  // Abandoned by the hydration timeout: this session runs on localStorage, so it must stay
  // authoritative - no copy, no marker, and the next healthy boot migrates the then-current
  // values instead of a snapshot from a session that kept editing after it.
  if (settled) return;
  // The sync notes of a copy go where it goes, and first: a timeout below leaves a snapshot in the
  // database, which the next healthy boot then reads with the notes it had.
  const notes = localStorageKeys().filter((key) => unscopedKey(key) === RESERVE_SYNC_NOTES_KEY);
  const giveNotes = () => notes.map((key) => {
    try { lsSet(SYNC_NOTES_KEY + key.slice(RESERVE_SYNC_NOTES_KEY.length), lsGet(key) ?? '{}'); return true; }
    catch { return false; }
  });
  giveNotes();
  await idbWrite(target, [...moving, [MIGRATED_KEY, new Date().toISOString()]]);
  // The narrow losing case: the timeout fired while the transaction was in flight. The copy
  // and the marker are in the database now, but this session is on localStorage - keep the
  // localStorage originals too (skip the removes), so the session keeps its data. The boot
  // notice already tells the user this session's edits may not survive.
  if (settled) return;
  stored.set(MIGRATED_KEY, 'done');
  for (const [key, value] of moving) {
    stored.set(key, value);
    lsRemove(key);
  }
  // Again, now that there is room for them: a full localStorage may have refused them above.
  giveNotes().forEach((given, i) => given && lsRemove(notes[i]));
}

// ── The seam the model modules use ───────────────────────────────────────────

/**
 * localStorage's shape, backed by the durable store. The model modules changed one identifier
 * each; everything about their error handling still works, because `setItem` throws on a
 * refused write exactly as localStorage does.
 */
const guardedShowsWrites = new Map<string, number>();
const SHOWS_CHANGED_BEFORE_SAVE = 'The production changed before this save. Try the edit again.';

export function hasPendingShowsRebase(): boolean {
  return !apart && guardedShowsWrites.has(accountKey('spx-gfx-shows', namespace));
}

/** The list a build works on in the place of `key`'s own, while one runs (`buildApart`). */
let apart: { key: RecordKey; value: DurableValue } | null = null;
export const isBuildingApart = (): boolean => apart !== null;

/**
 * Run `build`, synchronous edits of `key`, on an empty list of its own instead of the stored one, and
 * answer what it answers. Nothing is stored, held in the mirror or announced, so a record made in many
 * edits costs its own size and not the library's once per edit (#5006: a kit of twelve graphics
 * queued sixty whole libraries, and Chrome ran out of memory). The caller stores the finished
 * record with one write. A build that throws has changed nothing.
 */
export function buildApart<T>(key: RecordKey, build: () => T): T {
  if (apart) throw new Error('A build is already under way.');
  assertAccountAuthoring();
  apart = { key, value: indexes.has(key) ? byRecord.emptyList : '[]' };
  try { return heldAside(key, build); }
  finally { apart = null; }
}

function getItem(key: RecordKey): DurableValue | null;
function getItem(key: string): string | null;
function getItem(key: string): DurableValue | null {
  if (apart?.key === key) return apart.value;
  if (!durableKeySet.has(key)) return lsGet(key);
  if (!hydrated || !usingIndexedDb) return lsGet(physical(key));
  return mirror.get(key) ?? null;
}

export const durable = {
  getItem,

  /** With `rebase`, the write re-applies its change to what the database holds when it lands, as
   *  `rebasedDurableSet` does: for a record every tab writes a part of (the team outbox, #3198).
   *  With `onto`, an ordinary write whose record another tab has stored since (see `Onto`). */
  setItem(key: string, given: DurableValue, rebase?: (current: string | null) => { value: string } | { refused: string }, onto?: Onto): void {
    if (durableKeySet.has(key) && key !== 'spx-gfx-team-outbox') assertAccountAuthoring();
    if (apart?.key === key) {
      apart.value = fitted(key, given, apart.value);
      return;
    }
    const previous = mirror.get(key) ?? null;
    const value = fitted(key, given, previous);
    if (rebase && durableKeySet.has(key)) {
      rebasedDurableSet(key as DurableKey, value, (current) => rebase(current as string | null));
      return;
    }
    conditionalWrites.get(key)?.();
    if (!durableKeySet.has(key)) {
      lsSet(key, value as string);
      return;
    }
    if (!hydrated || !usingIndexedDb) {
      lsSet(physical(key), value as string);
      recordReceipt({ sequence: ++writeSeq, key, value, account: namespace, settled: Promise.resolve(null) });
      return;
    }
    if (key === 'spx-gfx-shows' && hasPendingShowsRebase()) {
      // This whole-list replacement was built from the pending write's optimistic mirror.
      rebasedDurableSet(key, value, () => ({ refused: SHOWS_CHANGED_BEFORE_SAVE }));
      return;
    }
    mirror.set(key, value);
    queueWrite(key, value, previous, onto);
  },

  removeItem(key: string): void {
    if (durableKeySet.has(key) && key !== 'spx-gfx-team-outbox') assertAccountAuthoring();
    conditionalWrites.get(key)?.();
    if (!durableKeySet.has(key)) {
      lsRemove(key);
      return;
    }
    if (!hydrated || !usingIndexedDb) {
      lsRemove(physical(key));
      return;
    }
    const previous = mirror.get(key) ?? null;
    if (previous instanceof HeldList) mirror.set(key, byRecord.emptyList);
    else mirror.delete(key);
    queueWrite(key, previous instanceof HeldList ? byRecord.emptyList : null, previous);
  },

  /** Every durable key currently holding a value - what `storageHealth` measures. */
  keys(): string[] {
    if (!hydrated || !usingIndexedDb) return DURABLE_KEYS.filter((k) => lsGet(physical(k)) !== null);
    return [...mirror.keys()];
  },
};

/**
 * How an ordinary write makes its change again on a list that another tab has stored since, in the
 * same transaction. Without it the record goes back whole as this tab has it, and what the other tab
 * changed in that record is lost (#5479). Asked only then, so a write that crosses nothing is stored as
 * it is given, and a page that closes puts it at once as ever. A refusal stores nothing.
 */
type Onto = (stored: DurableValue) => { value: DurableValue } | { refused: string };
class Refused extends Error {}
function madeOnto(onto: Onto, stored: DurableValue): DurableValue {
  const made = onto(stored);
  if ('refused' in made) throw new Refused(made.refused);
  return made.value;
}

/**
 * Persist one change behind the mirror. `previous` is what the mirror held before the caller
 * overwrote it: a write that is REFUSED must not leave the mirror holding data no reload will
 * ever produce, or the app would spend the rest of the session showing an edit that does not
 * exist - "the library keeps the last good copy" has to be true immediately, not only after a
 * refresh. The rollback is skipped when a NEWER write for the same key has been queued since,
 * because that one owns the mirror now.
 */
function queueWrite(key: string, value: DurableValue | null, previous: DurableValue | null, given?: Onto): void {
  const target = db;
  if (!target) return;
  writeSeq += 1;
  const seq = writeSeq;
  const account = namespace, storedKey = accountKey(key, account);
  latestWrite.set(key, seq);
  // What is made so is in no tab yet, so the sync has to bring it from here.
  let mixed = false;
  const onto: Onto | undefined = given && ((stored) => { mixed = true; return given(stored); });
  const landed = isRecordKey(key) ? unlandedWrite(key, previous, value, account) : () => {};
  if (isRecordKey(key) && value instanceof HeldList) {
    const base = asList(previous);
    const settled = writeRecords(target, key, storedKey, base, value, account, onto)
      .then((moved) => { if (moved) adoptLater(key, !mixed, !mixed); return null; }, (e: unknown) => (e instanceof StoredAsText
        ? redoAsText(target, key, seq, account, base, value, onto)
        : rollBackRecords(target, key, seq, account, base, value, whyRefused(e, key))));
    void settled.then(landed);
    trackWrite({ sequence: seq, key, value, account, settled });
    return;
  }
  const text = value as string | null, textBefore = previous as string | null;
  // Opened NOW - see `pending` above for why the transaction must not wait for a microtask.
  const written = isRecordKey(key) ? writeText(target, key, storedKey, textBefore, text, () => namespace === account && latestWrite.get(key) === seq, onto) : idbWrite(target, [[storedKey, text]]);
  const settled = written.then((loaded) => {
    // Another tab has converted the list or stored to it: this tab follows once its newest write to it
    // has landed.
    if (loaded && namespace === account && latestWrite.get(key) === seq) {
      const joined = typeof loaded === 'string';
      if (joined) holdAsText(key as RecordKey, loaded);
      else followRecords(key as RecordKey, loaded);
      // What was joined is the other tab's own save, which that tab brings to the account.
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('spx-data-changed', { detail: { syncedElsewhere: joined && !mixed } }));
    } else if (loaded && mixed) adoptLater(key, false, false);
    return null;
  }, async (e: unknown) => {
    const message = whyRefused(e, key, text);
    // The previous mirror value can itself belong to an earlier refused put. Read the last
    // accepted database value; never latch that earlier optimistic edit as the rollback.
    let accepted = textBefore;
    try {
      if (isRecordKey(key) && await idbReadRecord(target, byRecord.indexName(storedKey)) !== undefined) {
        if (namespace === account && latestWrite.get(key) === seq) await adoptWrite(key, true);
        if (namespace === account) reportError(key, message, seq);
        return message;
      }
      accepted = await idbReadKey(target, storedKey);
    } catch { /* the previous value is the remaining fallback */ }
    rollBack(key, seq, account, accepted, message);
    return message;
  });
  void settled.then(landed);
  trackWrite({ sequence: seq, key, value, account, settled });
}

/** Count a write of `key` as under way, from `before` to `value`; answers what ends that. */
function unlandedWrite(key: RecordKey, before: DurableValue | null, value: DurableValue | null, account: string | null): () => void {
  const write = { before, value, account }, writes = unlanded.get(key) ?? [];
  unlanded.set(key, [...writes, write]);
  if (pageClosing) noteClosing(key);
  return () => {
    const left = (unlanded.get(key) ?? []).filter((other) => other !== write);
    if (left.length) unlanded.set(key, left);
    else unlanded.delete(key);
  };
}

/** This tab stores a list as one text, and another tab has converted it since; or the other way. */
class StoredByRecord extends Error {}
class StoredAsText extends Error {}

/**
 * Store a list as one text. The put waits for nothing. Where another tab has stored something this one
 * had not heard of, the same change is put again onto that text, in this same transaction (#5012): the
 * text that was there is asked for just before the put. Where another tab has converted the list, the
 * same change goes onto its records in this same transaction, so the tab's later writes, already
 * queued, find it there; and the text is noted as taken in, or it would be read as an older build's.
 * Only where nothing else in it waits to be taken in.
 * What an older build wrote just before, unheard, is replaced by the put, as in a library of text.
 * Answers the records or the joined text then, and null where the list is stored as given.
 *
 * A stored text the browser cannot read back fails the whole transaction, the put too. While `isNewest`,
 * the list is then put without asking, which replaces the text that is lost.
 */
function writeText(target: IDBDatabase, key: RecordKey, storedKey: string, before: string | null, text: string | null, isNewest?: () => boolean, onto?: Onto): Promise<byRecord.LoadedRecords | string | null> {
  let lost = false, put = text;
  const join = (found: string, text: string) => {
    if (!onto) return joinTexts(found, before, text);
    const value = madeOnto(onto, found);
    return typeof value === 'string' ? value : JSON.stringify(value.records);
  };
  const written = inTransaction(target, 'readwrite', async (store) => {
    let found: unknown;
    if (text !== null && !pageClosing && isNewest) {
      const was = store.get(storedKey) as IDBRequest<unknown>;
      was.onsuccess = () => { found = was.result; };
      // One that only says that the transaction ended is an `AbortError`.
      was.onerror = () => { lost = was.error?.name !== 'AbortError'; };
    }
    if (text === null) store.delete(storedKey);
    else store.put(text, storedKey);
    const index = store.getKey(byRecord.indexName(storedKey));
    // As in `idbWrite`. A closing page cannot follow: the next start takes the text in (`mergeOlderBuild`).
    if (pageClosing) { savedClosing.add(key); store.transaction.commit?.(); return null; }
    const converted = await new Promise<boolean>((resolve, reject) => {
      index.onsuccess = () => resolve(index.result !== undefined);
      index.onerror = () => reject(index.error as Error);
    });
    if (!converted) {
      const joined = text !== null && typeof found === 'string' && found !== before ? join(found, text) : null;
      if (joined === null || joined === text) return null;
      store.put(put = joined, storedKey);
      return joined;
    }
    const loaded = await byRecord.loadRecords(store, storedKey);
    if (!loaded) return null;
    // Something else in the text may wait to be merged: a list written back as text, edited, and made one
    // of records again by a tab that closed. It then stays unnoted, whole, for `mergeOlderBuild`.
    const was = typeof found === 'string' ? found : before;
    const waits = text !== null && was !== null && !await byRecord.tookIn(store, storedKey, was);
    if (waits && was !== before) store.put(put = join(was, text) ?? text, storedKey);
    const [base, next] = [before, text].map((t) => JSON.parse(t ?? '[]') as unknown[]);
    const from = onto ? loaded.list : shareList(base, [loaded.list]);
    const to = shareList(onto ? heldRecordsOf(key, madeOnto(onto, loaded.list)) ?? [] : next, [from]);
    const after = byRecord.putChanges(store, key, storedKey, from, to, loaded.index, loaded.unreadable);
    if (text !== null && !waits) byRecord.noteText(store, storedKey, text, next);
    const list = await byRecord.refreshRecords(store, key, storedKey, loaded.list, byRecord.changedIds(from, to), after);
    return { ...loaded, index: after, list };
  });
  return written.catch((e: unknown) => {
    if (lost && isNewest?.()) return writeText(target, key, storedKey, before, text, undefined, onto);
    throw refusedForSize(e, put) ? new TooLarge() : e;
  });
}

/** The edit from `before` to `text`, made on the text `found` in the database. Null where one of them is
 *  not a list of records with ids of their own: the edit's text is then stored as it is. */
function joinTexts(found: string, before: string | null, text: string): string | null {
  try {
    const [stored, base, next] = [found, before ?? '[]', text].map((each) => JSON.parse(each) as unknown);
    if (!Array.isArray(stored) || !Array.isArray(base) || !Array.isArray(next)) return null;
    const records = byRecord.joinEdit(stored, base, next);
    return records && JSON.stringify(records);
  } catch { return null; }
}

/**
 * Store what an edit changed, one value per record. The puts are made in the same synchronous step as
 * the edit, on the index as this tab knows it, so an edit made just before a reload lands. The index
 * is read in the same transaction: where another tab moved it, the same change is put again onto the
 * index as it is. Answers whether that happened, so that the tab reads what the other one stored.
 *
 * With `onto`, what the put replaces is asked for just before it. Where that is not what this tab's edit
 * was made on, it is put back and the edit is made on it. Where this tab knows already that it is behind,
 * nothing is put first: the designs of this tab's copy could replace newer ones.
 */
function writeRecords(target: IDBDatabase, key: RecordKey, storedKey: string, base: HeldList, next: HeldList, account: string | null, onto?: Onto): Promise<boolean> {
  const known = indexes.get(key)!, lost = unreadable.get(key);
  const ids = onto && !pageClosing ? byRecord.changedIds(base, next) : [], wait = byRecord.behind(key, base, known, ids);
  let after = known, moved = false;
  return new Promise((resolve, reject) => {
    const tx = target.transaction(STORE, 'readwrite');
    let error: unknown;
    const stop = (e: unknown) => { error ??= e; try { tx.abort(); } catch { reject(error as Error); } };
    tx.oncomplete = () => resolve(moved);
    tx.onabort = () => reject((error ?? tx.error ?? new Error('IndexedDB write was aborted')) as Error);
    try {
      const store = tx.objectStore(STORE);
      const adopt = (index: RecordIndex, from = base, to = next) => {
        const was = after;
        after = byRecord.putChanges(store, key, storedKey, from, to, index, lost);
        if (namespace === account && indexes.get(key) === was) indexes.set(key, after);
      };
      Promise.all([byRecord.readIndexUnless(store, storedKey, known), ids.length ? byRecord.storedSince(store, storedKey, base, ids) : null]).then(async ([stored, putBack]) => {
        if (stored === undefined) throw new StoredAsText();
        if (putBack) {
          putBack();
          const now = await byRecord.refreshRecords(store, key, storedKey, base, ids, stored ?? known);
          moved = true;
          adopt(stored ?? known, now, shareList(heldRecordsOf(key, madeOnto(onto!, now)) ?? [], [now]));
        } else if (stored) { moved = true; adopt(stored); }
        else if (wait) adopt(known);
      }).catch(stop);
      if (!wait) adopt(known);
      if (pageClosing) tx.commit?.();
    } catch (e) { stop(e); }
  });
}

/** A refused edit takes back the records it carried, and only those: each returns to what the database
 *  holds, unless a later edit changed it again and owns it now. */
async function rollBackRecords(target: IDBDatabase, key: RecordKey, seq: number, account: string | null, base: HeldList, next: HeldList, message: string): Promise<string> {
  const ids = byRecord.changedIds(base, next), storedKey = accountKey(key, account);
  if (namespace !== account) return message;
  try {
    const [index, loaded] = await inTransaction(target, 'readonly', async (store) => {
      const index = await byRecord.readIndex(store, storedKey);
      return [index, index && await byRecord.refreshRecords(store, key, storedKey, base, ids, index)] as const;
    });
    const now = mirror.get(key);
    if (namespace === account && index && loaded && now instanceof HeldList) {
      const tried = recordsById(next), held = recordsById(now), stored = recordsById(loaded);
      for (const id of ids) {
        if (held.get(id) !== tried.get(id)) continue;
        const accepted = stored.get(id);
        if (accepted) held.set(id, accepted);
        else held.delete(id);
      }
      mirror.set(key, shareList([...held.values()], [now]));
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('spx-data-changed'));
    }
  } catch { /* The database does not answer; what is on screen is all there is. */ }
  if (namespace === account) reportError(key, message, seq);
  return message;
}
/** What the database holds under a list key, as a transaction read it. */
interface Read { value: DurableValue | null; index?: RecordIndex; unreadable?: Unreadable[]; /** Something is there that this build does not know. */ foreign?: boolean }
interface Put { value: DurableValue; index?: RecordIndex; unreadable?: Unreadable[] }

/**
 * Read what `key` holds, inside a transaction that goes on to write it. Of a list stored by record
 * only what `held`, this tab's copy, is behind on is read; and nothing at all when none of `edited`,
 * the records the write changes, is behind: the answer is then `held` itself.
 */
function readList(store: IDBObjectStore, key: string, storedKey: string, held: DurableValue | null, done: (read: Read) => void, failed: () => void, edited?: readonly string[]): void {
  const byRecords = isRecordKey(key) ? byRecord.readIndex(store, storedKey) : null;
  const readText = () => {
    const text = store.get(storedKey) as IDBRequest<unknown>;
    return () => {
      const answer = () => done({ value: typeof text.result === 'string' ? text.result : null, foreign: text.result !== undefined && typeof text.result !== 'string' });
      if (text.readyState === 'done') answer();
      else text.onsuccess = answer;
    };
  };
  // Asked for at once where this tab holds the text, so that its write waits no longer than it did.
  const textAhead = held instanceof HeldList ? null : readText();
  if (!byRecords || !isRecordKey(key)) { textAhead!(); return; }
  byRecords.then(async (index) => {
    if (!index) { (textAhead ?? readText())(); return; }
    if (!(held instanceof HeldList)) {
      const loaded = (await byRecord.loadRecords(store, storedKey))!;
      done({ value: loaded.list, index: loaded.index, unreadable: loaded.unreadable });
      return;
    }
    const stale = byRecord.staleIds(held, index), lost = unreadable.get(key);
    const value = edited && !edited.some((id) => stale.has(id)) ? held : await byRecord.refreshRecords(store, key, storedKey, held, stale, index);
    done({ value, index, unreadable: lost });
  }).catch(failed);
}

/** Store `next`, the answer made from `read`, in the form the database has. */
function putList(store: IDBObjectStore, key: string, storedKey: string, read: Read, next: DurableValue): Put {
  if (!read.index || !isRecordKey(key)) {
    const value = typeof next === 'string' ? next : JSON.stringify(next.records);
    store.put(value, storedKey);
    return { value };
  }
  const base = asList(read.value), value = shareList(typeof next === 'string' ? heldRecordsOf(key, next) ?? [] : next, [base]);
  return { value, index: byRecord.putChanges(store, key, storedKey, base, value, read.index, read.unreadable), unreadable: read.unreadable };
}

/** The mirror after a guarded write landed, following the form the database has. */
function holdStored(key: string, { value, index, unreadable }: Put): void {
  if (!isRecordKey(key)) mirror.set(key, value);
  else if (index && value instanceof HeldList) followRecords(key, { list: value, index, unreadable: unreadable ?? [] });
  else holdAsText(key, value as string);
}
/** `now`, with the records that differ between `base` and `next` as `next` has them. */
function withChanges(now: HeldList, base: HeldList, next: HeldList): HeldList {
  const ids = new Set(byRecord.changedIds(base, next)), stored = recordsById(next), held = recordsById(now);
  const records = [...stored.keys(), ...[...held.keys()].filter((id) => !stored.has(id))]
    .map((id) => (ids.has(id) ? stored : held).get(id)).filter((record) => record !== undefined);
  return shareList(new HeldList(records), [next, now]);
}
const recordsById = (list: HeldList) => new Map(list.records.map((record) => [(record as { id: string }).id, record]));

/** An edit made on records that another tab has written back as one text. */
async function redoAsText(target: IDBDatabase, key: RecordKey, seq: number, account: string | null, base: HeldList, next: HeldList, onto?: Onto): Promise<string | null> {
  const storedKey = accountKey(key, account);
  let message: string | null = null, put: unknown;
  try {
    await inTransaction(target, 'readwrite', (store) => new Promise<void>((resolve, reject) => {
      readList(store, key, storedKey, null, (read) => {
        try {
          if (onto) {
            put = putList(store, key, storedKey, read, madeOnto(onto, read.value ?? '[]')).value;
            resolve();
            return;
          }
          const stored = recordsById(new HeldList(typeof read.value === 'string' ? JSON.parse(read.value) as unknown[] : read.value?.records ?? []));
          const edited = recordsById(next);
          for (const id of byRecord.changedIds(base, next)) {
            if (edited.has(id)) stored.set(id, edited.get(id));
            else stored.delete(id);
          }
          put = putList(store, key, storedKey, read, new HeldList([...stored.values()])).value;
          resolve();
        } catch (e) { reject(e as Error); }
      }, () => reject(new Error(UNREADABLE_MESSAGE)));
    }));
  } catch (e) {
    message = whyRefused(e, key, put);
  }
  if (namespace === account && latestWrite.get(key) === seq) await adoptWrite(key, !onto);
  if (message && namespace === account) reportError(key, message, seq);
  return message;
}

const FULL_MESSAGE = 'Browser storage is full — delete an old graphic (large fonts/images count) or export and remove one.';
const FAILED_MESSAGE = 'Your work could not be saved to browser storage.';
const UNREADABLE_MESSAGE = 'The stored production could not be read safely.';

/** Why `put` was refused, in the words for `key`. A list stored by record has no text that could be too large. */
const whyRefused = (e: unknown, key: string, put?: unknown): string =>
  (e instanceof Refused ? e.message : isQuotaError(e) ? FULL_MESSAGE : ((e instanceof TooLarge || refusedForSize(e, put)) && tooLargeWords(key)) || FAILED_MESSAGE);
/** Another tab's save made the text too large (`writeText`), which the caller's own text may not be. */
class TooLarge extends Error {}

/** Put the last accepted database value back in the mirror after a refused write, unless a newer
 *  write owns the mirror now, and report the refusal. */
function rollBack(key: string, seq: number, account: string | null, accepted: DurableValue | null, message: string): void {
  if (namespace === account && latestWrite.get(key) === seq) {
    if (accepted === null) mirror.delete(key);
    else mirror.set(key, accepted);
    // The surfaces that just rendered the refused value have to re-read the real one.
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('spx-data-changed'));
  }
  if (namespace === account) reportError(key, message, seq);
}

/** A put handed to the database: its receipt, its place in `pending`, and the announcement. */
function trackWrite(receipt: DurableWriteReceipt): void {
  unsettled.add(receipt);
  void receipt.settled.then(() => unsettled.delete(receipt));
  recordReceipt(receipt);
  const write = receipt.settled.then(() => {});
  pending.add(write);
  void write.finally(() => {
    pending.delete(write);
    // Tell the other tabs. AFTER the put has settled, so a tab that re-reads on this message
    // cannot read the value the write was replacing.
    if (latestWrite.get(receipt.key) === receipt.sequence) announceWrite(receipt.key);
  });
}

/**
 * A write whose RULE depends on what other tabs wrote: `value` is this tab's answer, put in the
 * mirror at once as `setItem` does, and `rebase` computes the stored answer again from what the
 * database holds when the transaction runs - in that one transaction, so nothing lands between
 * the read and the put. A tab whose mirror is behind another tab's write therefore cannot put its
 * old copy back or pass a check its old copy would pass. A `{ refused }` stores nothing, rolls the
 * mirror back to the database, and is reported like a failed write (`commitDurableWrites` claims
 * it). Opened synchronously, so it stays in order with this tab's other writes to the key.
 */
export function rebasedDurableSet(
  key: DurableKey,
  given: DurableValue,
  rebase: (current: DurableValue | null, previousCommit?: DraftCommit) => { value: DurableValue } | { refused: string },
  options?: { validateStored?: boolean; cueCommit?: CueCommitWrite },
): void {
  // The team outbox keeps unsaved team work while account editing is paused, as `setItem` does.
  if (key !== 'spx-gfx-team-outbox') assertAccountAuthoring();
  if (apart?.key === key) {
    // A build's list is nobody else's, so there is nothing to apply the change to again.
    if (options?.cueCommit || options?.validateStored) throw new Error('A typed cue cannot be saved while a production is being built.');
    apart.value = fitted(key, given, apart.value);
    return;
  }
  conditionalWrites.get(key)?.();
  const previous = mirror.get(key) ?? null;
  const value = fitted(key, given, previous);
  if (!hydrated || !usingIndexedDb) {
    // localStorage is shared and synchronous, so the stored value is already the fresh one.
    const stored = lsGet(physical(key));
    let next: { value: DurableValue } | { refused: string };
    try { next = rebase(stored); }
    catch { next = { refused: UNREADABLE_MESSAGE }; }
    if ('refused' in next) {
      recordReceipt({ sequence: ++writeSeq, key, value: stored, account: namespace, settled: Promise.resolve(next.refused) });
      reportError(key, next.refused, writeSeq);
      return;
    }
    try { lsSet(physical(key), next.value as string); }
    catch (e) {
      const message = isQuotaError(e) ? storageFull(FULL_MESSAGE) : FAILED_MESSAGE;
      recordReceipt({ sequence: ++writeSeq, key, value: stored, account: namespace, settled: Promise.resolve(message) });
      reportError(key, message, writeSeq);
      return;
    }
    const committed = next.value;
    recordReceipt({ sequence: ++writeSeq, key, value, committedValue: () => committed, account: namespace, settled: Promise.resolve(null) });
    return;
  }
  const target = db!;
  mirror.set(key, value);
  writeSeq += 1;
  const seq = writeSeq;
  const account = namespace, storedKey = accountKey(key, account);
  latestWrite.set(key, seq);
  // This write reads before it puts, so a page that goes away in between drops it (#3908). A cue's text
  // has its own note and proof, so neither that write nor one made on top of it is noted here.
  const cueText = !!options?.cueCommit || !!options?.validateStored;
  if (cueText) cueTextWrites.add(seq);
  const landed = isRecordKey(key) && !cueTextWrites.size ? unlandedWrite(key, previous, value, account) : () => {};
  if (key === 'spx-gfx-shows') guardedShowsWrites.set(storedKey, seq);
  let committed: DurableValue | null = null;
  const settled = new Promise<string | null>((resolve) => {
    let refusal: string | null = null, stored: Put | null = null, accepted: DurableValue | null = previous, read: Read | undefined, done = false;
    const current = (): boolean => namespace === account && latestWrite.get(key) === seq;
    const fail = (message: string) => {
      if (done) return;
      done = true;
      if (isRecordKey(key) && previous instanceof HeldList && value instanceof HeldList) {
        void rollBackRecords(target, key, seq, account, previous, value, message).then(resolve);
        return;
      }
      if (current() && read?.index) holdAsRecords(key as RecordKey, { list: asList(accepted), index: read.index, unreadable: read.unreadable ?? [] });
      rollBack(key, seq, account, accepted, message);
      resolve(message);
    };
    let tx: IDBTransaction;
    try { tx = target.transaction(STORE, 'readwrite'); }
    catch { fail(FAILED_MESSAGE); return; }
    const store = tx.objectStore(STORE);
    const proof = options?.cueCommit;
    const proofKey = proof && cueCommitKey(proof.showId, proof.id.stream, account);
    const prior = proofKey ? store.get(proofKey) : undefined;
    let writing = false, answer: DurableValue;
    const write = () => {
      if (writing || !read || (prior && prior.readyState !== 'done')) return;
      writing = true;
      accepted = read.value;
      const previousCommit = prior && cueCommit(prior.result);
      if (proof && prior) {
        if ((prior.result !== undefined && !previousCommit)
          || (previousCommit && (previousCommit.cueId !== proof.cueId || previousCommit.revision >= proof.id.revision))) {
          refusal = SHOWS_CHANGED_BEFORE_SAVE; tx.abort(); return;
        }
      }
      try {
        // Nothing landed since this tab's copy, so this tab's answer is the stored answer.
        const next = accepted === previous && !options?.validateStored && !previousCommit
          ? { value } : rebase(accepted, previousCommit ?? undefined);
        if ('refused' in next) { refusal = next.refused; tx.abort(); return; }
        answer = next.value;
      } catch {
        refusal = UNREADABLE_MESSAGE;
        try { tx.abort(); } catch { /* already aborting */ }
        return;
      }
      try {
        stored = putList(store, key, storedKey, read, answer);
        if (proof && proofKey) {
          const text = proof.text(stored.value);
          if (!text) { refusal = UNREADABLE_MESSAGE; tx.abort(); return; }
          store.put(JSON.stringify({ v: 1, cueId: proof.cueId, revision: proof.id.revision, text, submitted: proof.submitted }), proofKey);
        }
      } catch (error) {
        if (!saysEnded(error)) refusal = isQuotaError(error) ? FULL_MESSAGE : FAILED_MESSAGE;
        try { tx.abort(); } catch { /* already aborting */ }
      }
    };
    // A list stored by record is read whole only where this tab's copy of what it edits is behind.
    const edited = !options?.validateStored && previous instanceof HeldList && value instanceof HeldList ? byRecord.changedIds(previous, value) : undefined;
    readList(store, key, storedKey, previous, (list) => { read = list; write(); }, () => { refusal ??= UNREADABLE_MESSAGE; try { tx.abort(); } catch { /* already aborting */ } }, edited);
    if (prior) prior.onsuccess = write;
    tx.oncomplete = () => {
      done = true;
      committed = stored?.value ?? null;
      if (current() && stored !== null) {
        // Only what this write changed, where it read nothing else: a refused edit made just before it
        // may have been taken back meanwhile (`rollBackRecords`).
        const onto = mirror.get(key);
        const now = read?.value === previous && previous instanceof HeldList && stored.value instanceof HeldList && onto instanceof HeldList
          ? withChanges(onto, previous, stored.value) : stored.value;
        holdStored(key, { ...stored, value: now });
        if (now !== value && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('spx-data-changed', { detail: { teamOnly: key === 'spx-gfx-team-outbox' } }));
        }
      }
      resolve(null);
    };
    const failed = () => fail(refusal ?? whyRefused(tx.error, key, stored?.value));
    tx.onabort = failed;
  });
  if (key === 'spx-gfx-shows') void settled.then(() => {
    if (guardedShowsWrites.get(storedKey) === seq) guardedShowsWrites.delete(storedKey);
  });
  void settled.then(() => { landed(); cueTextWrites.delete(seq); });
  trackWrite({ sequence: seq, key, value, committedValue: () => committed, account, settled });
}

const SWITCH_MESSAGE = 'The account is switching. The cue edit is kept for when this library opens again.';
export type ConditionalWriteResult = { status: 'saved' | 'refused' | 'failed'; value: DurableValue | null; error: string | null };
type ConditionalUpdate = { value: DurableValue; receipt?: DraftCommit } | { unchanged: true } | { refused: string };

/** Read, compare and replace in one transaction. The callback is synchronous: no await can
 * separate the comparison from the put. A newer ordinary write cancels the inverse. */
export async function conditionalDurableWrite(
  key: DurableKey,
  update: (current: DurableValue | null, receipt?: DraftCommit) => ConditionalUpdate,
  stillValid: () => boolean,
  draft?: { showId: string; stream: string },
): Promise<ConditionalWriteResult> {
  const account = namespace, target = db, queued = latestWrite.get(key);
  const refused = (error: string): ConditionalWriteResult => ({ status: 'refused', value: null, error });
  if (!target || !usingIndexedDb) return refused('Undo needs browser storage. Enable IndexedDB and reopen.');
  const switching = () => draft !== undefined && librarySwitching;
  if (switching()) return refused(SWITCH_MESSAGE);
  await flushDurableStore();
  if (switching()) return refused(SWITCH_MESSAGE);
  if (namespace !== account || !canAuthorAccount() || !stillValid() || latestWrite.get(key) !== queued) {
    return refused('The rundown changed while saving. Try again after it settles.');
  }
  if (conditionalWrites.has(key)) return refused('A rundown edit is still saving.');
  const operation = new Promise<ConditionalWriteResult>(resolve => {
    const seq = ++writeSeq;
    latestWrite.set(key, seq);
    let value: DurableValue | null = null, refusal: string | null = null, writeError: unknown;
    let stored: Put | null = null, read: Read | undefined;
    let tx: IDBTransaction;
    try { tx = target.transaction(STORE, 'readwrite'); }
    catch { resolve({ status: 'failed', value, error: 'Browser storage is unavailable.' }); return; }
    const cancel = () => { refusal = 'A newer edit arrived. Undo was not saved.'; try { tx.abort(); } catch { /* already settled */ } };
    const revoke = () => { refusal = SWITCH_MESSAGE; try { tx.abort(); } catch { /* already settled */ } };
    conditionalWrites.set(key, cancel);
    if (draft) cueRecoveries.add(revoke);
    const storedKey = accountKey(key, account);
    if (draft && key === 'spx-gfx-shows') guardedShowsWrites.set(storedKey, seq);
    const finish = (result: ConditionalWriteResult) => {
      if (conditionalWrites.get(key) === cancel) conditionalWrites.delete(key);
      cueRecoveries.delete(revoke);
      if (draft && guardedShowsWrites.get(storedKey) === seq) guardedShowsWrites.delete(storedKey);
      resolve(result);
    };
    const store = tx.objectStore(STORE);
    const proofKey = draft && cueCommitKey(draft.showId, draft.stream, account);
    const proof = proofKey ? store.get(proofKey) : undefined;
    let decided = false;
    const decide = () => {
      if (refusal || decided || !read || (proof && proof.readyState !== 'done')) return;
      decided = true;
      try {
        if (switching()) { refusal = SWITCH_MESSAGE; tx.abort(); return; }
        if (namespace !== account || !canAuthorAccount() || !stillValid() || latestWrite.get(key) !== seq) {
          refusal = 'The editing session changed. Undo was not saved.'; tx.abort(); return;
        }
        const receipt = proof && cueCommit(proof.result);
        if (proof?.result !== undefined && !receipt) { refusal = UNREADABLE_MESSAGE; tx.abort(); return; }
        if (draft && read.foreign) { refusal = UNREADABLE_MESSAGE; tx.abort(); return; }
        const next = update(read.value, receipt ?? undefined);
        if ('refused' in next) { refusal = next.refused; tx.abort(); return; }
        if ('unchanged' in next) { value = read.value; return; }
        stored = putList(store, key, storedKey, read, next.value);
        value = stored.value;
        if (proofKey && next.receipt) store.put(JSON.stringify({ v: 1, ...next.receipt }), proofKey);
      } catch (error) {
        if (!saysEnded(error)) {
          writeError = error;
          refusal = isQuotaError(error) ? null : UNREADABLE_MESSAGE;
        }
        try { tx.abort(); } catch { /* already aborting */ }
      }
    };
    readList(store, key, storedKey, mirror.get(key) ?? null, (list) => { read = list; decide(); }, () => { refusal ??= UNREADABLE_MESSAGE; try { tx.abort(); } catch { /* already aborting */ } });
    if (proof) proof.onsuccess = decide;
    tx.oncomplete = () => {
      if (namespace !== account || latestWrite.get(key) !== seq) {
        finish(draft ? { status: 'saved', value, error: null } : refused('A newer edit arrived. Undo history was cleared.'));
        return;
      }
      const changed = (mirror.get(key) ?? null) !== value;
      if (value === null) mirror.delete(key);
      else holdStored(key, stored ?? { value, index: read?.index, unreadable: read?.unreadable });
      if (stored) announceWrite(key);
      if ((changed || stored) && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('spx-data-changed'));
      finish({ status: 'saved', value, error: null });
    };
    const failed = () => finish(refusal ? refused(refusal) : {
      status: 'failed', value: null,
      error: refusedForSize(tx.error, stored?.value) ? whyRefused(tx.error, key, stored?.value)
        : isQuotaError(writeError ?? tx.error) ? 'Browser storage is full. Undo was not saved.' : 'Undo could not be saved to browser storage.',
    });
    tx.onabort = failed;
  });
  const waiting = operation.then(() => {});
  pending.add(waiting);
  void waiting.finally(() => pending.delete(waiting));
  return operation;
}

// ── CROSS-TAB INVALIDATION ────────────────────────────────────────────────────
//
// The mirror is PER TAB, and IndexedDB is shared. Without this, a second tab on the same
// production silently loses work: every model mutator here is a read-modify-WHOLE-RECORD write
// (`patchShow` = loadAllShows → mutate → save the lot), so a tab holding a mirror from before
// another tab's write puts that old array straight back. Reproduced 2026-08-21: a table created
// in a second tab was gone from the database after any cue edit in the first, read back from a
// third, fresh tab. Nothing about it was theoretical, and nothing about it needed two PEOPLE -
// one person with two tabs open is enough.
//
// So a landed write ANNOUNCES its key and the other tabs re-read exactly that key. The re-read is
// asynchronous, so a tab can write before it has landed. A library list then keeps what it had not
// heard of: only the records the edit changed are stored (`writeText`, `writeRecords`). A page that is
// closing cannot wait for that, and its whole list of text can still overwrite. So can a write to
// any other key, unless its RULE reads what is stored: `rebasedDurableSet`.
//
// `spx-data-changed` is dispatched after the re-read, because a refreshed mirror nobody re-reads
// leaves every mounted surface showing the value it already had.
const CHANNEL_NAME = 'noacg-durable-writes';
let channel: BroadcastChannel | null = null;

// WHO PUSHES A WRITE TO THE CLOUD. Library sync (backend/syncController.ts) runs in the tabs that
// show its status, and a tab that runs it pushes its own writes. It says so here, and every write
// it announces carries that, so a syncing tab that adopts the write knows the writer's pass
// covers it and runs none of its own. A write from a tab that does NOT sync (a production or
// control page opened on its own) carries `synced: false`, and a syncing tab that adopts it
// still pushes it.
let ownWritesSynced = false;

/** Library sync calls this when it starts in this tab: its own writes are pushed from here. */
export function markOwnWritesSynced(): void {
  ownWritesSynced = true;
}

/** Writes as tabs tell each other of them: for a tab and a key, how many that tab has announced. PER
 *  KEY, because each key is adopted by a read of its own: having one write of a tab does not mean
 *  having its earlier write to another key. A sync confirmation says in these terms what it covers
 *  (backend/syncController.ts, #2499). */
export type TabWrites = Record<string, number>;
const thisTab = uuid();
const announced: TabWrites = {};
/** Every write this tab has announced. */
export function ownWrites(): TabWrites {
  return { ...announced };
}

function announceWrite(key: string): void {
  const name = `${thisTab}/${key}`;
  announced[name] = (announced[name] ?? 0) + 1;
  channel?.postMessage({ key, synced: ownWritesSynced, byRecord: isRecordKey(key) && indexes.has(key), wrote: { [name]: announced[name] } });
}

/** Adopt another tab's write. Best-effort by nature: a failed re-read leaves the mirror as it
 *  was, which is exactly where this module started, so it is never worse for having tried. */
async function adoptWrite(key: string, syncedElsewhere: boolean, onlyNews = false, wrote?: TabWrites): Promise<void> {
  const target = db;
  if (!target || !durableKeySet.has(key)) return;
  const queued = latestWrite.get(key), account = namespace, storedKey = physical(key), held = mirror.get(key) ?? null;
  try {
    const read = await inTransaction(target, 'readonly', (store) => new Promise<Read>((resolve, reject) => {
      readList(store, key, storedKey, held, resolve, () => reject(new Error('unreadable')));
    }));
    // A write this tab queued while the read was out is newer than what the read saw: its put
    // lands after the read, so the mirror keeps it rather than going back to the older value.
    if (namespace !== account) return;
    if (latestWrite.get(key) !== queued) {
      // By record that put stores this tab's own records and no others, so the rest is read after it.
      if (read.index) adoptLater(key, syncedElsewhere, onlyNews, wrote);
      return;
    }
    if (read.value === null) mirror.delete(key);
    else holdStored(key, { ...read, value: read.value });
    if (typeof window !== 'undefined' && !(onlyNews && read.value === held)) {
      // Another tab's team outbox is a team save, which library sync does not carry.
      const teamOnly = key === 'spx-gfx-team-outbox';
      window.dispatchEvent(new CustomEvent('spx-data-changed', { detail: { syncedElsewhere, teamOnly, wrote } }));
    }
  } catch {
    /* the mirror keeps what it had */
  }
}

/** `adoptWrite`, once this tab's own writes have landed. */
function adoptLater(key: string, syncedElsewhere: boolean, onlyNews: boolean, wrote?: TabWrites): void {
  void flushDurableStore().then(() => adoptWrite(key, syncedElsewhere, onlyNews, wrote));
}

/** True for the `spx-data-changed` a tab raises when it adopts a write from another tab that
 *  syncs its own writes. Surfaces re-read on it like on any change; library sync skips it,
 *  because the writer's own pass pushes it. */
export function changeSyncedElsewhere(event: Event): boolean {
  return (event as CustomEvent<{ syncedElsewhere?: boolean } | null>).detail?.syncedElsewhere === true;
}

/** The write an adopted change came from, where the tab that made it said (one on an older build does not). */
export function changeWrote(event: Event): TabWrites | undefined {
  return (event as CustomEvent<{ wrote?: TabWrites } | null>).detail?.wrote;
}

/** TEAM-ONLY CHANGES (#2686). A team production lives on the server, never in the personal library
 *  (model/teamShows.ts), so a change that touches only team records - a team save, a teammate's
 *  save arriving, team typing - has nothing for library sync to push. Its `spx-data-changed` or
 *  `spx-account-edit-pending` carries `detail: { teamOnly: true }`: surfaces re-read on it as on
 *  any change, and library sync runs no pass for it. Before this, every team save cost a full
 *  personal pass. */
export function changeTeamOnly(event: Event): boolean {
  return (event as CustomEvent<{ teamOnly?: boolean } | null>).detail?.teamOnly === true;
}

/** A change made by a press that counts or chooses a row (`updateShowCuesChecked`), not by typing. */
export function changeByPress(event: Event): boolean {
  return (event as CustomEvent<{ press?: boolean } | null>).detail?.press === true;
}

function startCrossTabInvalidation(): void {
  if (channel || typeof BroadcastChannel === 'undefined') return;
  // Another tab closed as it saved.
  window.addEventListener('storage', (event) => {
    if (event.key === physical(CLOSING_SAVES_KEY) && event.newValue !== null) startTakingClosing();
  });
  channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (event: MessageEvent<{ key?: unknown; synced?: unknown; byRecord?: unknown; wrote?: TabWrites }>) => {
    const key = event.data?.key;
    if (typeof key !== 'string') return;
    // A write of the text, while this tab reads records: from a build that does not know them.
    const older = isRecordKey(key) && indexes.has(key) && event.data?.byRecord !== true;
    void adoptWrite(key, event.data.synced === true, false, event.data.wrote).then(() => (older ? mergeOlderBuild(key) : undefined));
  };
}

// ── Changing hands ───────────────────────────────────────────────────────────

/**
 * The account whose documents this page actually LOADED (null = the signed-out workspace). This,
 * not the stored account name, is what anything sending documents to the cloud must check: the
 * name changes a moment before the reload that brings the documents to match it.
 */
export function libraryInUse(): string | null {
  return namespace;
}

/** Whether `account` already keeps documents on this browser. */
export async function libraryHasDocuments(account: string): Promise<boolean> {
  const lists = DURABLE_KEYS.map((key) => accountKey(key, account));
  const keys = [...lists, ...lists.map(byRecord.indexName)];
  if (db && usingIndexedDb) return (await idbReadKeys(db, keys)).size > 0;
  return keys.some((key) => lsGet(key) !== null);
}

/**
 * Make the signed-out workspace `account`'s library, IN PLACE: the documents on screen are
 * renamed to the account's keys and this page carries on with them - the same data, now bound.
 * This is how work made before signing up (or by a build that predates account libraries)
 * becomes the account's. Only valid while the page shows the signed-out workspace and the
 * account has nothing here yet (`libraryHasDocuments`); anything else is a MERGE, which
 * backend/accountLibrary.ts does through the cloud instead. Resolves false when the move was
 * refused, with every document still under its signed-out name.
 */
export async function adoptSignedOutLibrary(account: string): Promise<boolean> {
  if (namespace === account) return true;
  if (namespace !== null) return false;
  const couldAuthor = canAuthorAccount(); // before the move to `account`

  if (!db || !usingIndexedDb) {
    // The localStorage fallback: key by key, copy then remove, so the ceiling is never asked for
    // the whole library twice. A refusal puts back whatever had already moved.
    const moved: string[] = [];
    try {
      for (const key of DURABLE_KEYS) {
        const value = lsGet(key);
        if (value === null) continue;
        lsSet(accountKey(key, account), value);
        lsRemove(key);
        moved.push(key);
      }
    } catch {
      for (const key of moved) {
        const value = lsGet(accountKey(key, account));
        if (value === null) continue;
        try {
          lsSet(key, value);
          lsRemove(accountKey(key, account));
        } catch {
          // Left under the account's name - still on this device, found when it signs in.
        }
      }
      return false;
    }
    namespace = account;
    namespaceMoved(couldAuthor);
    return true;
  }

  // IndexedDB: one transaction writes every document under the account's name and deletes the
  // signed-out one, taken from the MIRROR (the newest value of each). The switch happens in the
  // same synchronous step that creates the transaction, so every write the app makes from here
  // on is queued after it and lands under the new names - nothing can slip in between.
  const target = db;
  // A list stored by record moves value by value (`idbWrite`'s `libraryMove`), with the text it was
  // converted from; going back, it is written again from the mirror.
  const rename = (from: string | null, to: string | null): [string, string | null][] =>
    DURABLE_KEYS.filter((key) => !isRecordKey(key) || !indexes.has(key)).flatMap((key): [string, string | null][] => [
      [accountKey(key, to), (mirror.get(key) as string | undefined) ?? null],
      [accountKey(key, from), null],
    ]);
  namespace = account;
  const move = idbWrite(target, rename(null, account), { from: null, to: account });
  pending.add(move);
  // Told only now, so a reader's own write is queued after the move.
  namespaceMoved(couldAuthor);
  try {
    await move;
    return true;
  } catch {
    // The transaction moved nothing. Go back to the signed-out names and write the mirror there
    // again, because any write made while it was in flight went to the account's names.
    const couldAuthorThere = canAuthorAccount();
    namespace = null;
    const restore = Promise.all([idbWrite(target, rename(account, null)), restoreRecords(target)]);
    namespaceMoved(couldAuthorThere);
    try {
      // The failed transaction already rolled back its binary moves. Never copy unrelated
      // account audio into the signed-out namespace during document-write recovery.
      await restore;
    } catch {
      // Both copies are still on this device; the next healthy boot finds the signed-out one.
    }
    return false;
  } finally {
    pending.delete(move);
  }
}

/** After a refused adoption: every list stored by record, as this page has it, under its own name. */
async function restoreRecords(target: IDBDatabase): Promise<void> {
  if (!indexes.size) return;
  await inTransaction(target, 'readwrite', async (store) => {
    // What the refused move left in place stays, with what did not read and what was converted from.
    for (const key of [...indexes.keys()]) {
      const list = asList(mirror.get(key) ?? null), loaded = await byRecord.loadRecords(store, physical(key));
      if (!loaded) { indexes.set(key, await byRecord.putWhole(store, key, physical(key), list)); continue; }
      // One this page does not hold is another tab's.
      const own = recordsById(list), others = loaded.list.records.filter((record) => !own.has((record as { id: string }).id));
      const next = shareList(new HeldList([...list.records, ...others]), [loaded.list]);
      indexes.set(key, byRecord.putChanges(store, key, physical(key), loaded.list, next, loaded.index, loaded.unreadable));
    }
  });
}

// ── One value per record, or one text (docs/work-specs/per-document-library-storage) ─────────────
//
// Nothing is converted unless it was asked for: by the server for an account (backend/libraryForm.ts), or by
// `libraryFormat`, a choice no surface sets.
// Every build from this one on reads and writes both forms, whichever the library is in.

const FORMAT_KEY = 'noacg-library-format';
/** Held alone while a list changes its form, and shared by every open production page, so that no press waits
 *  for a tab that reads a list just moved (components/home/useProductionOpen.ts). */
export const FORMAT_LOCK = 'noacg-library-format';
/** Characters copied in one transaction, so a save the person makes meanwhile never waits long. */
const COPY_AT_ONCE = 2_000_000;

export type LibraryForm = 'records' | 'text';
/** How a move went. `busy`: held up or interrupted, so not tried yet. */
export type LibraryMove = 'done' | 'cannot' | 'no-room' | 'failed' | 'busy';
/** Whether a move may go on: nothing on this page can be on air, and the library is still the one it was asked for. */
type MayMove = () => boolean | Promise<boolean>;

/** The form this browser was asked to keep its library in, or null to leave it as it is. */
export function libraryFormat(): LibraryForm | null {
  const choice = lsGet(FORMAT_KEY);
  return choice === 'records' || choice === 'text' ? choice : null;
}

/** Whether `key`, or any list where none is named, of the library in use is stored one value per
 *  record. Lists are converted one at a time, so one can be while another is still a text. */
export function libraryStoredByRecord(key?: RecordKey): boolean {
  return key ? indexes.has(key) : indexes.size > 0;
}

/** One tab at a time. Without Web Locks nothing is converted. */
async function alone<T>(run: () => Promise<T>): Promise<T | 'busy'> {
  if (typeof navigator === 'undefined' || !navigator.locks) return 'busy';
  return await navigator.locks.request(FORMAT_LOCK, { ifAvailable: true }, async (lock) => (lock ? run() : 'busy' as const));
}
const idle = () => new Promise<void>((resolve) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 1000 });
  else setTimeout(resolve, 0);
});

/**
 * Store every list of the library in use in `form`, with every edit made since. Each list changes over in one
 * transaction; closed, refused or out of room before that, the old form is still the library. One that
 * cannot be moved holds up no other. The other form is left in place (recordStore.ts). Answers the
 * worst that happened, or null where no list had to move.
 */
export async function moveLibrary(form: LibraryForm, may: MayMove = () => true): Promise<LibraryMove | null> {
  const target = db, account = namespace;
  if (!target || !usingIndexedDb) return 'busy';
  const mayStill = async () => await may() && namespace === account;
  const went = new Set<LibraryMove | null>();
  for (const key of RECORD_KEYS) {
    if (indexes.has(key) === (form === 'records')) continue;
    if (!await mayStill()) return 'busy';
    // The lock for one list at a time: a production opened meanwhile gets it before the next.
    const how = await alone(() => form === 'records' ? convertList(target, key, account, mayStill) : writeListBack(target, key, account));
    if (how === 'busy') return how;
    went.add(how);
  }
  return (['failed', 'no-room', 'cannot', 'done'] as const).find((how) => went.has(how)) ?? null;
}
/** What is stored, or what it was given, has no place in the other form. */
class CannotMove extends Error {}
const whyNot = (e: unknown): LibraryMove =>
  e instanceof CannotMove || e instanceof SyntaxError ? 'cannot' : isQuotaError(e) ? 'no-room' : 'failed';

async function convertList(target: IDBDatabase, key: RecordKey, account: string | null, mayStill: () => Promise<boolean>): Promise<LibraryMove | null> {
  const storedKey = accountKey(key, account), text = mirror.get(key);
  if (typeof text !== 'string') return null;
  const estimate = await storageEstimate();
  if (!estimate || estimate.quota - estimate.usage < text.length * 4) return 'no-room';
  try {
    const records = JSON.parse(text) as unknown;
    if (!Array.isArray(records) || !byRecord.storable(records)) return 'cannot';
    const copied = new HeldList(records);
    let index = byRecord.emptyIndex;
    for (let at = 0; at < records.length;) {
      await idle();
      if (!await mayStill()) return 'busy';
      index = await inTransaction(target, 'readwrite', async (store) => {
        // Another tab may have done it since: its records are the library. Or an account took the
        // workspace over: nothing of it is left under this name.
        if (await byRecord.readIndex(store, storedKey)) throw new StoredByRecord();
        if (await byRecord.isGone(store, storedKey)) throw new Error('The list is gone.');
        let size = 0, to = at;
        while (to < records.length && (to === at || size < COPY_AT_ONCE)) size += JSON.stringify(records[to++]).length;
        const batch = records.slice(at, to);
        at = to;
        return byRecord.copyRecords(store, key, storedKey, batch, index);
      });
    }
    if (!await mayStill()) return 'busy';
    const queued = latestWrite.get(key);
    const loaded = await inTransaction(target, 'readwrite', async (store) => {
      if (await byRecord.readIndex(store, storedKey)) throw new StoredByRecord();
      const now = await new Promise<unknown>((resolve, reject) => {
        const request = store.get(storedKey);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (typeof now !== 'string') throw new Error('The list is gone.');
      const latest = now === text ? records : JSON.parse(now) as unknown;
      if (!Array.isArray(latest) || !byRecord.storable(latest)) throw new CannotMove('The list cannot be stored by record.');
      const list = shareList(latest, [copied]);
      return { list, index: await byRecord.finishConversion(store, key, storedKey, now, copied, list, index), unreadable: [] };
    });
    // An edit made here since is on its way as text: it finds the index and follows (`writeText`).
    if (namespace === account && latestWrite.get(key) === queued) {
      holdAsRecords(key, loaded);
      window.dispatchEvent(new CustomEvent('spx-data-changed'));
    }
    channel?.postMessage({ key, synced: ownWritesSynced, byRecord: true });
    return 'done';
  } catch (e) {
    if (!(e instanceof StoredByRecord)) return namespace === account ? whyNot(e) : 'busy';
    await adoptWrite(key, true);
    return indexes.has(key) ? null : 'failed';
  }
}

/** Store a list as one text again, with what the text itself was given meanwhile: that is merged first, in the
 *  same transaction, or the list stays as it is. */
async function writeListBack(target: IDBDatabase, key: RecordKey, account: string | null): Promise<LibraryMove | null> {
  const storedKey = accountKey(key, account), queued = latestWrite.get(key);
  try {
    const text = await inTransaction(target, 'readwrite', async (store) => {
      const loaded = await byRecord.loadRecords(store, storedKey);
      if (!loaded) return null;
      // What does not read has no place in the text and would be lost with its record.
      if (loaded.unreadable.length) throw new CannotMove(UNREADABLE_MESSAGE);
      const old = await new Promise<unknown>((resolve, reject) => {
        const request = store.get(storedKey) as IDBRequest<unknown>;
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error as Error);
      });
      let list = loaded.list;
      if (typeof old === 'string' && !await byRecord.tookIn(store, storedKey, old)) {
        const merge = conflictCopy && await byRecord.mergeOlderText(store, storedKey, old, list, conflictCopy);
        if (!merge) throw new CannotMove('The text holds edits that cannot be merged.');
        // Into the records too: they stay, and must say what the text says.
        list = merge.next;
        byRecord.putChanges(store, key, storedKey, loaded.list, list, loaded.index, loaded.unreadable);
      }
      return byRecord.writeBack(store, storedKey, list);
    });
    if (namespace === account && latestWrite.get(key) === queued) {
      if (text === null) await adoptWrite(key, true);
      else holdAsText(key, text);
      window.dispatchEvent(new CustomEvent('spx-data-changed'));
    }
    if (text === null) return null;
    announceWrite(key);
    return 'done';
  } catch (e) { return whyNot(e); }
}

/** How a "(conflicted copy)" of a record is made: the sync's rule (backend/sync.ts), handed in as the
 *  app opens, because no model module imports the sync. */
let conflictCopy: ((record: Record<string, unknown>) => unknown) | null = null;

/** Take in what a build that knows only the text wrote to `key` after it was converted. */
async function mergeOlderBuild(key: RecordKey): Promise<void> {
  const target = db, account = namespace, copyOf = conflictCopy;
  if (!target || !copyOf || !indexes.has(key)) return;
  const storedKey = accountKey(key, account);
  try {
    const text = await idbReadKey(target, storedKey);
    if (text === null) return;
    const merged = await inTransaction(target, 'readwrite', async (store) => {
      const loaded = await byRecord.loadRecords(store, storedKey);
      const merge = loaded && await byRecord.mergeOlderText(store, storedKey, text, loaded.list, copyOf);
      if (!merge) return false;
      merge.confirm();
      if (merge.next === loaded.list) return false;
      byRecord.putChanges(store, key, storedKey, loaded.list, merge.next, loaded.index, loaded.unreadable);
      return true;
    });
    if (!merged || namespace !== account) return;
    announceWrite(key);
    await adoptWrite(key, false);
  } catch { /* The text stays as it is, and the next start tries again. */ }
}

/** Remove the designs that were taken out of their productions before this page started. */
async function sweepRecords(key: RecordKey): Promise<void> {
  const known = indexes.get(key), storedKey = physical(key);
  // What does not read may name designs that nobody can tell.
  if (!db || !known || unreadable.get(key)?.length) return;
  await inTransaction(db, 'readwrite', (store) => byRecord.sweep(store, storedKey, known)).catch(() => undefined);
}

/** Once the app is open, and once per page: take in what an older build wrote, on any page, as another tab's
 *  write is. The library changes its form only where backend/libraryForm.ts asks for it. */
export async function settleLibrary(copyOf: (record: Record<string, unknown>) => unknown): Promise<void> {
  conflictCopy = copyOf;
  await hydrateDurableStore();
  for (const key of [...indexes.keys()]) { await idle(); await mergeOlderBuild(key); await sweepRecords(key); }
}

/**
 * Wait for every queued write to reach the database. The app does not need this - the writes
 * land on their own - but a test that asserts what survives a reload does, and so does a
 * caller that wants to know a save is durable before it reports success.
 */
export async function flushDurableStore(): Promise<void> {
  // A settling write can start another (a rollback never does, but a caller reacting to
  // `spx-data-changed` might), so drain until the set is empty rather than snapshotting once.
  while (pending.size > 0) await Promise.all([...pending]);
}

/** True when the durable documents are actually in IndexedDB (false = the degraded fallback). */
export function isDurableStoreActive(): boolean {
  return hydrated && usingIndexedDb;
}

/**
 * The boot outcome, for the surfaces that say it out loud: the app-level storage notice and
 * the connection check. `degraded` is null on the healthy path; 'timeout' is the one reason
 * where saved documents EXIST but could not be shown (the others mean the browser never had
 * them anywhere else than localStorage to begin with).
 */
export function durableStoreHealth(): { active: boolean; degraded: DurableDegradeReason | null; unreadable: number } {
  return { active: hydrated && usingIndexedDb, degraded: degradeReason, unreadable: [...unreadable.values()].reduce((sum, lost) => sum + lost.length, 0) };
}

/**
 * How much room there is, as the browser reports it. Asynchronous by nature (there is no
 * synchronous quota API), so the storage dialog reads it once when it opens. `null` where the
 * browser will not say, which is a real answer: "we cannot tell you", not "unlimited".
 */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (!estimate || typeof estimate.usage !== 'number' || typeof estimate.quota !== 'number') {
      return null;
    }
    return { usage: estimate.usage, quota: estimate.quota };
  } catch {
    return null;
  }
}
