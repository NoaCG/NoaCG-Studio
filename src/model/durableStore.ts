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
// ONE LIBRARY PER ACCOUNT. Each account that signs in on this browser keeps its documents under
// its own key names (model/accountScope.ts), and only the library in use is ever loaded into
// the mirror. This is a naming change, not a format change: the signed-out workspace keeps the
// plain names every earlier build wrote. Signing in opens a separate library, and DB_VERSION
// stays where it is. A build from before this change sees only the plain
// names - an account's library is invisible to it, never damaged by it.

import { isCueDraftFields, type CueFields, type DraftCommit, type DraftCommitId } from './cueDraftCommit';
import { accountKey, libraryAccount, unscopedKey } from './accountScope';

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
  text: (value: string) => CueFields | undefined;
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
const mirror = new Map<string, string>();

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
  readonly value: string | null;
  /** The exact rebased value after this transaction settles successfully. */
  readonly committedValue?: () => string | null;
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
 * This is what a surface calls when it would otherwise have branched on a synchronous quota
 * error: write, `await commitDurableWrites()`, and act on the answer - which is the same
 * decision it used to make, one await later.
 */
export async function commitDurableWrites(): Promise<string | null> {
  for (const land of [...heldEdits]) land();
  await flushDurableStore();
  const failure = unclaimedFailure;
  unclaimedFailure = null;
  return failure?.message ?? null;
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

/** THE ONE PRODUCTION A SIGN-IN BRINGS ALONG (components/home/useSignInBring.ts, #2948): its
 *  package, written while the signed-out library is loaded and read back on the account's, so the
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
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { pageClosing = true; }, { capture: true });
  window.addEventListener('pageshow', () => { pageClosing = false; }, { capture: true });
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
          if ((audio || commit) && key === accountKey(plain, libraryMove.from)) {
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
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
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
    const stored = await idbReadKeys(opened, [MIGRATED_KEY, ...DURABLE_KEYS.map(physical)]);
    if (!settled && !stored.has(MIGRATED_KEY)) await migrateFromLocalStorage(opened, stored);
    if (settled) {
      opened.close();
      return;
    }
    // The mirror is keyed by the PLAIN name; `physical` only ever appears at the storage edge.
    for (const key of DURABLE_KEYS) {
      const value = stored.get(physical(key));
      if (typeof value === 'string') mirror.set(key, value);
    }
    db = opened;
    usingIndexedDb = true;
    hydrated = true;
    settled = true;
    // Only on the IndexedDB path: the degraded fallback is localStorage, where the browser's own
    // `storage` event already tells the other tabs, and where there is no mirror to invalidate.
    startCrossTabInvalidation();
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

/** IndexedDB is unusable here: keep reading and writing localStorage, ceiling and all. */
function finishDegraded(reason: DurableDegradeReason): void {
  if (settled) return;
  settled = true;
  degradeReason = reason;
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
  return guardedShowsWrites.has(accountKey('spx-gfx-shows', namespace));
}

export const durable = {
  getItem(key: string): string | null {
    if (!durableKeySet.has(key)) return lsGet(key);
    if (!hydrated || !usingIndexedDb) return lsGet(physical(key));
    return mirror.get(key) ?? null;
  },

  /** With `rebase`, the write re-applies its change to what the database holds when it lands, as
   *  `rebasedDurableSet` does: for a record every tab writes a part of (the team outbox, #3198). */
  setItem(key: string, value: string, rebase?: (current: string | null) => { value: string } | { refused: string }): void {
    if (durableKeySet.has(key) && key !== 'spx-gfx-team-outbox') assertAccountAuthoring();
    if (rebase && durableKeySet.has(key)) {
      rebasedDurableSet(key as DurableKey, value, rebase);
      return;
    }
    conditionalWrites.get(key)?.();
    if (!durableKeySet.has(key)) {
      lsSet(key, value);
      return;
    }
    if (!hydrated || !usingIndexedDb) {
      lsSet(physical(key), value);
      recordReceipt({ sequence: ++writeSeq, key, value, account: namespace, settled: Promise.resolve(null) });
      return;
    }
    if (key === 'spx-gfx-shows' && hasPendingShowsRebase()) {
      // This whole-list replacement was built from the pending write's optimistic mirror.
      rebasedDurableSet(key, value, () => ({ refused: SHOWS_CHANGED_BEFORE_SAVE }));
      return;
    }
    const previous = mirror.get(key) ?? null;
    mirror.set(key, value);
    queueWrite(key, value, previous);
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
    mirror.delete(key);
    queueWrite(key, null, previous);
  },

  /** Every durable key currently holding a value - what `storageHealth` measures. */
  keys(): string[] {
    if (!hydrated || !usingIndexedDb) return DURABLE_KEYS.filter((k) => lsGet(physical(k)) !== null);
    return [...mirror.keys()];
  },
};

/**
 * Persist one change behind the mirror. `previous` is what the mirror held before the caller
 * overwrote it: a write that is REFUSED must not leave the mirror holding data no reload will
 * ever produce, or the app would spend the rest of the session showing an edit that does not
 * exist - "the library keeps the last good copy" has to be true immediately, not only after a
 * refresh. The rollback is skipped when a NEWER write for the same key has been queued since,
 * because that one owns the mirror now.
 */
function queueWrite(key: string, value: string | null, previous: string | null): void {
  const target = db;
  if (!target) return;
  writeSeq += 1;
  const seq = writeSeq;
  const account = namespace, storedKey = accountKey(key, account);
  latestWrite.set(key, seq);
  // Opened NOW - see `pending` above for why the transaction must not wait for a microtask.
  const settled = idbWrite(target, [[storedKey, value]]).then(() => null, async (e: unknown) => {
    // The previous mirror value can itself belong to an earlier refused put. Read the last
    // accepted database value; never latch that earlier optimistic edit as the rollback.
    let accepted = previous;
    try { accepted = await idbReadKey(target, storedKey); } catch { /* the previous value is the remaining fallback */ }
    const message = isQuotaError(e) ? FULL_MESSAGE : FAILED_MESSAGE;
    rollBack(key, seq, account, accepted, message);
    return message;
  });
  trackWrite({ sequence: seq, key, value, account, settled });
}

const FULL_MESSAGE = 'Browser storage is full — delete an old graphic (large fonts/images count) or export and remove one.';
const FAILED_MESSAGE = 'Your work could not be saved to browser storage.';
const UNREADABLE_MESSAGE = 'The stored production could not be read safely.';

/** Put the last accepted database value back in the mirror after a refused write, unless a newer
 *  write owns the mirror now, and report the refusal. */
function rollBack(key: string, seq: number, account: string | null, accepted: string | null, message: string): void {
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
  value: string,
  rebase: (current: string | null, previousCommit?: DraftCommit) => { value: string } | { refused: string },
  options?: { validateStored?: boolean; cueCommit?: CueCommitWrite },
): void {
  // The team outbox keeps unsaved team work while account editing is paused, as `setItem` does.
  if (key !== 'spx-gfx-team-outbox') assertAccountAuthoring();
  conditionalWrites.get(key)?.();
  if (!hydrated || !usingIndexedDb) {
    // localStorage is shared and synchronous, so the stored value is already the fresh one.
    const stored = lsGet(physical(key));
    let next: { value: string } | { refused: string };
    try { next = rebase(stored); }
    catch { next = { refused: UNREADABLE_MESSAGE }; }
    if ('refused' in next) {
      recordReceipt({ sequence: ++writeSeq, key, value: stored, account: namespace, settled: Promise.resolve(next.refused) });
      reportError(key, next.refused, writeSeq);
      return;
    }
    try { lsSet(physical(key), next.value); }
    catch (e) {
      const message = isQuotaError(e) ? FULL_MESSAGE : FAILED_MESSAGE;
      recordReceipt({ sequence: ++writeSeq, key, value: stored, account: namespace, settled: Promise.resolve(message) });
      reportError(key, message, writeSeq);
      return;
    }
    const committed = next.value;
    recordReceipt({ sequence: ++writeSeq, key, value, committedValue: () => committed, account: namespace, settled: Promise.resolve(null) });
    return;
  }
  const target = db!;
  const previous = mirror.get(key) ?? null;
  mirror.set(key, value);
  writeSeq += 1;
  const seq = writeSeq;
  const account = namespace, storedKey = accountKey(key, account);
  latestWrite.set(key, seq);
  if (key === 'spx-gfx-shows') guardedShowsWrites.set(storedKey, seq);
  let committed: string | null = null;
  const settled = new Promise<string | null>((resolve) => {
    let refusal: string | null = null, stored: string | null = null, accepted = previous, done = false;
    const current = (): boolean => namespace === account && latestWrite.get(key) === seq;
    const fail = (message: string) => {
      if (done) return;
      done = true;
      rollBack(key, seq, account, accepted, message);
      resolve(message);
    };
    let tx: IDBTransaction;
    try { tx = target.transaction(STORE, 'readwrite'); }
    catch { fail(FAILED_MESSAGE); return; }
    const store = tx.objectStore(STORE), request = store.get(storedKey);
    const proof = options?.cueCommit;
    const proofKey = proof && cueCommitKey(proof.showId, proof.id.stream, account);
    const prior = proofKey ? store.get(proofKey) : undefined;
    let writing = false;
    const write = () => {
      if (writing || request.readyState !== 'done' || (prior && prior.readyState !== 'done')) return;
      writing = true;
      accepted = typeof request.result === 'string' ? request.result : null;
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
        stored = next.value;
      } catch {
        refusal = UNREADABLE_MESSAGE;
        try { tx.abort(); } catch { /* already aborting */ }
        return;
      }
      try {
        store.put(stored, storedKey);
        if (proof && proofKey) {
          const text = proof.text(stored);
          if (!text) { refusal = UNREADABLE_MESSAGE; tx.abort(); return; }
          store.put(JSON.stringify({ v: 1, cueId: proof.cueId, revision: proof.id.revision, text, submitted: proof.submitted }), proofKey);
        }
      } catch (error) {
        refusal = isQuotaError(error) ? FULL_MESSAGE : FAILED_MESSAGE;
        try { tx.abort(); } catch { /* already aborting */ }
      }
    };
    request.onsuccess = write;
    if (prior) prior.onsuccess = write;
    tx.oncomplete = () => {
      done = true;
      committed = stored;
      if (current() && stored !== null) {
        mirror.set(key, stored);
        if (stored !== value && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('spx-data-changed', { detail: { teamOnly: key === 'spx-gfx-team-outbox' } }));
        }
      }
      resolve(null);
    };
    const failed = () => fail(refusal ?? (isQuotaError(tx.error) ? FULL_MESSAGE : FAILED_MESSAGE));
    tx.onerror = failed;
    tx.onabort = failed;
  });
  if (key === 'spx-gfx-shows') void settled.then(() => {
    if (guardedShowsWrites.get(storedKey) === seq) guardedShowsWrites.delete(storedKey);
  });
  trackWrite({ sequence: seq, key, value, committedValue: () => committed, account, settled });
}

const SWITCH_MESSAGE = 'The account is switching. The cue edit is kept for when this library opens again.';
export type ConditionalWriteResult = { status: 'saved' | 'refused' | 'failed'; value: string | null; error: string | null };
type ConditionalUpdate = { value: string; receipt?: DraftCommit } | { unchanged: true } | { refused: string };

/** Read, compare and replace in one transaction. The callback is synchronous: no await can
 * separate the comparison from the put. A newer ordinary write cancels the inverse. */
export async function conditionalDurableWrite(
  key: DurableKey,
  update: (current: string | null, receipt?: DraftCommit) => ConditionalUpdate,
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
    let value: string | null = null, refusal: string | null = null, writeError: unknown;
    let wrote = false;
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
    const store = tx.objectStore(STORE), request = store.get(storedKey);
    const proofKey = draft && cueCommitKey(draft.showId, draft.stream, account);
    const proof = proofKey ? store.get(proofKey) : undefined;
    let decided = false;
    const decide = () => {
      if (refusal || decided || request.readyState !== 'done' || (proof && proof.readyState !== 'done')) return;
      decided = true;
      try {
        if (switching()) { refusal = SWITCH_MESSAGE; tx.abort(); return; }
        if (namespace !== account || !canAuthorAccount() || !stillValid() || latestWrite.get(key) !== seq) {
          refusal = 'The editing session changed. Undo was not saved.'; tx.abort(); return;
        }
        const receipt = proof && cueCommit(proof.result);
        if (proof?.result !== undefined && !receipt) { refusal = UNREADABLE_MESSAGE; tx.abort(); return; }
        const stored = typeof request.result === 'string' ? request.result : null;
        if (draft && request.result !== undefined && stored === null) { refusal = UNREADABLE_MESSAGE; tx.abort(); return; }
        const next = update(stored, receipt ?? undefined);
        if ('refused' in next) { refusal = next.refused; tx.abort(); return; }
        if ('unchanged' in next) { value = stored; return; }
        value = next.value;
        store.put(value, storedKey);
        if (proofKey && next.receipt) store.put(JSON.stringify({ v: 1, ...next.receipt }), proofKey);
        wrote = true;
      } catch (error) {
        writeError = error;
        refusal = isQuotaError(error) ? null : UNREADABLE_MESSAGE;
        try { tx.abort(); } catch { /* already aborting */ }
      }
    };
    request.onsuccess = decide;
    if (proof) proof.onsuccess = decide;
    tx.oncomplete = () => {
      if (namespace !== account || latestWrite.get(key) !== seq) {
        finish(draft ? { status: 'saved', value, error: null } : refused('A newer edit arrived. Undo history was cleared.'));
        return;
      }
      const changed = (mirror.get(key) ?? null) !== value;
      if (value === null) mirror.delete(key);
      else mirror.set(key, value);
      if (wrote) announceWrite(key);
      if ((changed || wrote) && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('spx-data-changed'));
      finish({ status: 'saved', value, error: null });
    };
    const failed = () => finish(refusal ? refused(refusal) : {
      status: 'failed', value: null,
      error: isQuotaError(writeError ?? tx.error) ? 'Browser storage is full. Undo was not saved.' : 'Undo could not be saved to browser storage.',
    });
    tx.onerror = failed;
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
// So a landed write ANNOUNCES its key and the other tabs re-read exactly that key. It closes
// the hazard rather than narrowing it to zero: the re-read is asynchronous, so a tab that
// writes in the milliseconds between the message and the re-read landing can still overwrite.
// Removing that last window means writing through the DATABASE rather than the mirror, which
// every synchronous model reader in the app is built against - a much larger change, and a
// separate one. This is the ordinary case, which is a person editing in one tab at a time. The
// few writes whose RULE reads the rest of the record take that path already: `rebasedDurableSet`.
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

function announceWrite(key: string): void {
  channel?.postMessage({ key, synced: ownWritesSynced });
}

/** Adopt another tab's write. Best-effort by nature: a failed re-read leaves the mirror as it
 *  was, which is exactly where this module started, so it is never worse for having tried. */
async function adoptWrite(key: string, syncedElsewhere: boolean): Promise<void> {
  const target = db;
  if (!target || !durableKeySet.has(key)) return;
  const queued = latestWrite.get(key);
  try {
    const value = await idbReadKey(target, physical(key));
    // A write this tab queued while the read was out is newer than what the read saw: its put
    // lands after the read, so the mirror keeps it rather than going back to the older value.
    if (latestWrite.get(key) !== queued) return;
    if (value === null) mirror.delete(key);
    else mirror.set(key, value);
    if (typeof window !== 'undefined') {
      // Another tab's team outbox is a team save, which library sync does not carry.
      const teamOnly = key === 'spx-gfx-team-outbox';
      window.dispatchEvent(new CustomEvent('spx-data-changed', { detail: { syncedElsewhere, teamOnly } }));
    }
  } catch {
    /* the mirror keeps what it had */
  }
}

/** True for the `spx-data-changed` a tab raises when it adopts a write from another tab that
 *  syncs its own writes. Surfaces re-read on it like on any change; library sync skips it,
 *  because the writer's own pass pushes it. */
export function changeSyncedElsewhere(event: Event): boolean {
  return (event as CustomEvent<{ syncedElsewhere?: boolean } | null>).detail?.syncedElsewhere === true;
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

function startCrossTabInvalidation(): void {
  if (channel || typeof BroadcastChannel === 'undefined') return;
  channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (event: MessageEvent<{ key?: unknown; synced?: unknown }>) => {
    const key = event.data?.key;
    if (typeof key === 'string') void adoptWrite(key, event.data?.synced === true);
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
  const keys = DURABLE_KEYS.map((key) => accountKey(key, account));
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
  const rename = (from: string | null, to: string | null): [string, string | null][] =>
    DURABLE_KEYS.flatMap((key): [string, string | null][] => [
      [accountKey(key, to), mirror.get(key) ?? null],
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
    const restore = idbWrite(target, rename(account, null));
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
export function durableStoreHealth(): { active: boolean; degraded: DurableDegradeReason | null } {
  return { active: hydrated && usingIndexedDb, degraded: degradeReason };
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
