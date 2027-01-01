// The sync engine (Era 5.2). Local (localStorage) stays the live read/write path for the editor;
// the cloud is a background MIRROR. runSync() reconciles the two by comparing each record's
// client-controlled updatedAt (both providers derive it the same way, so a pushed record matches
// on both sides and never loops). reconcile() is a pure function — the whole merge policy in one
// testable place; runSync() is the thin impure orchestrator that applies the plan.
//
// Conflict policy: a record changed on BOTH sides since this device last synced is a true conflict
// (concurrent edits). Remote wins as canonical and the local edit is preserved as a
// "(conflicted copy)" — never a silent overwrite, because a user's graphics are irreplaceable.
// Otherwise the side that changed wins, and when both or neither did it's plain last-write-wins by
// updatedAt. Deletes travel as tombstones (records with deleted=true) and win/lose by the same
// rule, so a delete propagates instead of the row resurrecting.
//
// Fault isolation: every record in the plan is applied independently — one failing put can never
// sink the pass, and the lastSyncedAt bookmark advances whenever the pass RAN TO COMPLETION. A
// frozen bookmark is worse than a failed record: it makes every later local edit look like a
// concurrent-edit conflict, and remote-wins then overwrites fresh work. What the bookmark can no
// longer vouch for is carried per record instead:
//   - pendingPush: keys whose push failed — their local edit never reached the cloud, so they
//     count as locally-changed regardless of the bookmark (a later remote edit is then a true
//     conflict, not a silent remote-wins overwrite).
//   - pendingConflict: keys whose "(conflicted copy)" could not be written — the overwriting pull
//     is skipped and the conflict branch is forced again next pass, until the copy materializes.
//   - pendingPull: keys whose pull failed - the cloud's version is still owed, so a local edit since
//     then is a true conflict, not a plain last-write-wins push over the other device's work.
//   - pendingLocal: keys whose local version the pass did not get into the cloud - edited on this
//     device WHILE the pass ran, or not pushed - each with the cloud version the pass left (or,
//     for a push that failed, either version, since its answer may be what was lost). The
//     bookmark is dated at the pass's end, so it postdates both that local version and any save
//     another device made after the pass listed the cloud: by the bookmark alone neither reads as
//     changed, and one would silently overwrite the other (#2153). For these keys the next pass
//     reads this device's side as changed, and the cloud's only if it differs from the version
//     the pass left. Dating the bookmark from the pass's start instead would make every version
//     pulled during the pass read as changed, and the next edit of it a false conflict.
//   - cloud: EVERY record's cloud version the pass left (#2240). The cloud's side has changed when
//     it no longer holds that version, whatever its date: a save elsewhere after the pass listed
//     the cloud is dated before the bookmark even when this device never touched the record, and a
//     device whose clock runs behind dates its saves before the bookmark and before the version
//     here. Read by the bookmark, either would be pushed over by the next edit here. Only a record
//     the map does not name (a first pass, or a meta saved without it) falls back to the bookmark.
//     Another tab's pass may write the meta after this one, map, debts and all (#2926): an older map
//     at worst makes a later edit a false conflict, never an overwrite, and a debt it drops is one that
//     pass reads for itself, an edit as carried or newer than its bookmark, a save elsewhere as
//     differing from its map (scripts/sync-two-tabs.test.mjs). The map holds what the cloud's LISTING
//     showed, so a save a cached listing has not shown yet (supabaseProvider.ts) is seen when it is.
// A PUSH NAMES THE VERSION IT REPLACES (#2925). A save elsewhere between the listing and a push of
// the same record would be replaced by it, and the map would then name this device's version. So
// each push gives the cloud version the pass read (`over`), and lands only while the cloud still
// holds it (or this record's own version, from another tab or an answer lost). Refused, nothing is
// written, the record is carried as a push that failed, and the next pass, which reads the save,
// resolves the two by the rules above. The result counts such pushes (`stale`), and the controller
// runs that pass at once rather than at the next edit.
// THIS BROWSER'S OWN PUSH IS NEVER A SAVE MADE ELSEWHERE (#3374). Tabs share the library and the meta,
// but a pass writes the meta only at its end, so a pass that overlaps another tab's meets versions
// in the cloud that its meta does not name. Read as a save made elsewhere, one cost a false conflict:
// the production just published was copied, and the version before publishing came back over it, for
// every open page. So a tab notes each version it is about to push (`noteSent`) before it goes, and
// a pass reads the notes after it lists the cloud: a listed version found there came from this
// library, so the pass reads its own side of that record again, and an edit newer than that version
// is simply the next edit. A push that joined a save made elsewhere is not noted, nor is a later one
// of that record while it is still owed (pendingJoined). Anything the dates
// cannot tell, two clocks that disagree included, is left to the rules above, which lose nothing.
// A PAGE ON THE RESERVE COPY KEEPS NOTES OF ITS OWN (#5367). Where the browser's database did not answer
// at start, the page runs on a small copy in localStorage (model/accountScope.ts). A pass over that one
// used to end by writing the library's own meta: every debt gone, the bookmark moved, and what did not
// fit owed as a pull. The next start that reached the database then pulled the cloud's older version
// over an edit nobody had sent. So each copy has its own meta and notes, and a reserve copy's first pass
// starts as a new browser's does. One that holds records already, from before it had its own meta, goes
// by what the shared one says, which an always-failing browser wrote for that copy. The working draft
// stays out of it: the account's may not fit, and the next one made there would replace it in the cloud.
// A META WITHOUT A VERSION MAY HAVE LOST ITS DEBTS THAT WAY. Where it shows it (`damaged`), every record that
// differs is read as changed on both sides, once: a copy too many, never a lost edit.
// Conflict copies are applied BEFORE the pulls that overwrite their originals, so a crash or
// failure mid-pass can never lose the only copy of a user's work.
//
// A PRODUCTION IS MERGED, NOT COPIED (#2562). Two devices on one account editing one production is
// ordinary use, and a production's edit kept only in a copy never reaches its outputs. So when the
// local side can merge it (`mergeConflict`) from a kept MERGE BASE, the version this device and the
// cloud last held alike, the merged record is written here and pushed, and no copy is made: an edit
// to another cue keeps both, and the same cue changed on both sides keeps the cloud's, which the
// result names (`merged`) for the production page to say. Without a base (none kept yet, no
// IndexedDB, or one that is not the version the meta names) the copy is made as before.
// The base is taken when a version lands on both sides - equal at the listing, pulled, or pushed -
// never only at the pass's end: an edit made during the pass would leave the base older, and an
// older base reads the other device's later deletes as this device's additions.
//
// Denied puts: the cloud refuses a write it will never accept - the row id belongs to ANOTHER
// account (RLS), or this account may not write at all. Retrying cannot fix that, and neither may
// the engine "fix" it by re-minting the record under a fresh id: that is exactly how one
// account's graphics used to end up in another's cloud when a second person signed in on the
// same browser. Graphics are account-bound (model/accountScope.ts gives every account its own
// local library), so a denied record stays on this device, unshared, and is reported. A denied
// TOMBSTONE deletes nothing of ours in the cloud, so it is dropped silently (the 90-day purge
// removes it locally).

import { hasStorageSentinel } from './assets';
import { isPutDenied, isPutStale, isSingleton, type FilledRecord, type StorageProvider, type StoredRecord, type SyncKind } from './storage';
import { uuid } from '../model/id';
import { accountKey, onReserveCopy, RESERVE_SYNC_NOTES_KEY, SYNC_NOTES_KEY } from '../model/accountScope';
import { needsSettle, settleGraphics } from '../model/copySettle';
import type { SavedGraphic } from '../model/packets';

// 'packet' is retired (packages removed): the kind is gone from SyncKind, so those cloud rows
// are simply never fetched or pushed again - they stay inert, nothing is destroyed.
export const SYNC_KINDS: SyncKind[] = ['look', 'brand', 'project', 'show', 'video', 'graphic', 'profile'];

/** Per account (model/accountScope.ts): each library carries its own bookmark and debts, so one
 *  account's history never shapes another's merges and survives the other signing in. */
const metaKey = (): string => (onReserveCopy() ? RESERVE_SYNC_NOTES_KEY : SYNC_NOTES_KEY);
/** The versions this browser's tabs pushed lately, per account as the meta is (header, `sentKeys`). */
const sentKey = (): string => `${metaKey()}-sent`;
/** Long past any overlap of two passes, and short enough that the notes stay few. */
const SENT_KEEP_MS = 24 * 3_600_000;
const EPOCH = '1970-01-01T00:00:00.000Z';

/** How long a delete travels. After every pass both sides drop tombstones older than this
 *  (syncController.ts): this device by the record's own `updatedAt`, the cloud by its server
 *  write time. */
export const TOMBSTONE_GRACE_MS = 90 * 86_400_000;

/** The `updatedAt` before which a tombstone has EXPIRED (see `reconcile`). */
export function tombstoneCutoff(now = Date.now()): string {
  return new Date(now - TOMBSTONE_GRACE_MS).toISOString();
}

export interface SyncPlan {
  /** Local records to write to the cloud. */
  toRemote: StoredRecord[];
  /** Cloud records to write into the local store. */
  toLocal: StoredRecord[];
  /** Local records that lost a true conflict — duplicated as a "(conflicted copy)" by the orchestrator. */
  conflicts: StoredRecord[];
}

/** Per-record carry-over between passes — what the bookmark alone can no longer vouch for. */
export interface SyncPending {
  /** Record keys whose last push FAILED: treat as locally-changed regardless of the bookmark. */
  push?: Set<string>;
  /** Record keys whose "(conflicted copy)" is still owed: force the conflict branch again. */
  conflict?: Set<string>;
  /** Record keys whose last pull FAILED: the cloud's version is still owed whatever the bookmark
   *  says, so a local edit since then is a conflict, and with none it is pulled. */
  pull?: Set<string>;
  /** Record keys whose local version the last pass did not get into the cloud, each with the
   *  cloud `updatedAt`s that pass may have left ('' for none): this side changed, and the cloud
   *  changed only if it now holds none of them. */
  local?: Map<string, string[]>;
  /** Record key -> the cloud `updatedAt` the last pass left: the cloud changed if it holds another. */
  cloud?: Map<string, string>;
  /** Record key -> the versions this browser's tabs pushed lately (header). */
  sent?: Map<string, string[]>;
  /** Record keys the notes cannot be believed about, or all of them (`damaged`, header): both sides changed. */
  doubted?: Set<string> | 'all';
}

/** One record the pass could not apply. Surfaced in SyncStatus; retried next pass. */
export interface SyncFailure {
  kind: SyncKind;
  id: string;
  /** Human name from the record body (falls back to the id). */
  name: string;
  op: 'push' | 'pull' | 'conflict-copy';
  message: string;
}

export interface SyncResult {
  pushed: number;
  pulled: number;
  conflicts: number;
  /** Per-record failures the pass survived. Empty on a clean pass. */
  failures: SyncFailure[];
  /** The cloud stopped answering during this pass. */
  unanswered?: boolean;
  /** Productions both sides changed, merged rather than copied (see the header). */
  merged?: SyncMerge[];
  /** Of the failures, pushes the cloud refused because it held a save made elsewhere since the
   *  listing (header): the next pass resolves them, so it is owed now. */
  stale?: number;
}

/** A production merged by a pass: what of this device's edit gave way to the cloud's version. */
export interface SyncMerge {
  id: string;
  name: string;
  /** Readable names of what this device changed and the cloud's version replaced. */
  lost: string[];
  /** A folder the two versions had pulled apart was put back together. */
  gathered: boolean;
  /** The cloud version's own time. */
  at: string;
}

/** Singleton kinds whose local provider MERGES a pulled version with its own instead of replacing
 *  it (LocalStorageProvider.put). A cloud change of one is pulled even when this side changed too,
 *  because the merge keeps both. */
const MERGED_ON_PULL: SyncKind[] = ['profile'];

// Looks/shows/graphics reconcile by id; singletons (brand, project) reconcile by KIND — there is at most
// one per user, and its id differs between local (a local uuid) and cloud (a per-user deterministic
// uuid), so matching by kind is what pairs them.
const recordKey = (r: StoredRecord) => (isSingleton(r.kind) ? r.kind : `${r.kind}:${r.id}`);

const recordName = (r: StoredRecord): string => {
  const n = (r.body as { name?: unknown } | null)?.name;
  return typeof n === 'string' && n ? n : r.id;
};

/**
 * Pure reconciliation. `since` is when this device last synced; a record whose BOTH sides changed
 * after it is a genuine concurrent-edit conflict. `pending` carries the per-record debts from
 * earlier passes (see SyncPending).
 *
 * `expiredBefore` (tombstoneCutoff): a tombstone older than it never travels to a side that does
 * not hold the record, because there is nothing there to delete and the purge would drop it again.
 * The two sides purge by different clocks: on 2026-11-04 a browser holding 27 tombstones past the
 * grace pushed them as new cloud rows, which the cloud keeps for 90 days from that write, and then
 * dropped them itself after the pass. Every pass after that pulled the same 27 back, rewrote the
 * library, purged them, and that write started the next pass: about 260 passes in 20 minutes, and
 * a studio page too busy to move a cue (#2063). A tombstone for a record the other side still
 * holds is applied as before, so an old delete still wins over an older live copy.
 */
export function reconcile(
  local: StoredRecord[],
  remote: StoredRecord[],
  since: string,
  pending?: SyncPending,
  expiredBefore: string = EPOCH,
): SyncPlan {
  const plan: SyncPlan = { toRemote: [], toLocal: [], conflicts: [] };
  const L = new Map(local.map((r) => [recordKey(r), r]));
  const R = new Map(remote.map((r) => [recordKey(r), r]));

  // On the very first sync there is no baseline, so "changed since last sync" is meaningless —
  // EVERY real timestamp is after the epoch. Detecting conflicts then would flag every ordinary
  // divergence (e.g. an offline draft vs a newer cloud copy) as a concurrent edit and spawn a
  // spurious "(conflicted copy)". So on a first sync we use pure last-write-wins, no conflicts.
  const firstSync = since === EPOCH;
  const expired = (r: StoredRecord) => r.deleted && r.updatedAt < expiredBefore;

  for (const key of new Set([...L.keys(), ...R.keys()])) {
    const l = L.get(key);
    const r = R.get(key);
    if (l && !r) {
      if (!expired(l)) plan.toRemote.push(l);
      continue;
    }
    if (r && !l) {
      if (!expired(r)) plan.toLocal.push(r);
      continue;
    }
    if (!l || !r) continue;
    if (l.updatedAt === r.updatedAt) {
      // Same version - already in sync. A kind that MERGES can carry one time over two different
      // contents (two edits in one millisecond, two merges of different pairs), so a version this
      // side has not seen in the cloud before, or still owes, is pulled once and merged; the merge is
      // idempotent.
      const unseen = pending?.cloud?.get(key) !== r.updatedAt || pending?.pull?.has(key) === true;
      if (MERGED_ON_PULL.includes(l.kind) && !l.deleted && !r.deleted && unseen) plan.toLocal.push(r);
      continue;
    }

    // A record whose last push FAILED is locally-changed no matter what the bookmark says — its
    // edit never reached the cloud, so the bookmark can't vouch for it.
    // A local version the last pass did not get into the cloud may predate the bookmark, and so
    // may the cloud's change: the version that pass left in the cloud is the baseline instead.
    const cloudBaseline = pending?.local?.get(key);
    // A delete made here is asked again rather than kept as a copy, and one made elsewhere later stands.
    const doubted = (pending?.doubted === 'all' || pending?.doubted?.has(key) === true) && !l.deleted && !(r.deleted && r.updatedAt > l.updatedAt);
    const localChanged = doubted || l.updatedAt > since || pending?.push?.has(key) === true || cloudBaseline !== undefined;
    const owedPull = pending?.pull?.has(key) === true;
    // Every other record is read against the cloud version the last pass left (`cloud`, header).
    const cloudLeft = pending?.cloud?.get(key);
    const remoteChanged =
      (cloudBaseline !== undefined
        ? !cloudBaseline.includes(r.updatedAt)
        : cloudLeft !== undefined
          ? r.updatedAt !== cloudLeft
          : r.updatedAt > since) || owedPull || doubted;
    // An owed "(conflicted copy)" forces the conflict branch again until the copy materializes.
    const owedCopy = pending?.conflict?.has(key) === true;
    // Another tab of this browser pushed the version the cloud holds since the meta was read, and this
    // is a later edit of it (header). The version the meta names is no edit, however it is dated.
    const sentHere = remoteChanged && !doubted && !owedPull && !owedCopy && pending?.sent?.get(key)?.includes(r.updatedAt) === true;
    if (sentHere && localChanged && l.updatedAt > r.updatedAt && l.updatedAt !== cloudLeft && !MERGED_ON_PULL.includes(l.kind)) {
      plan.toRemote.push(l);
      continue;
    }
    // Nothing happened here since the pull that failed, so the cloud's version is simply still
    // owed, even when it is the older one: it won a conflict, and the copy of this one exists.
    if (owedPull && !localChanged && !owedCopy) {
      plan.toLocal.push(r);
      continue;
    }

    // Singletons can't have a "(conflicted copy)" (there's only ever one), so they're always plain
    // last-write-wins — a concurrent edit just means the newer device wins.
    const bothChanged =
      !isSingleton(l.kind) && (doubted || (!firstSync && localChanged && remoteChanged) || owedCopy);
    if (bothChanged) {
      // True conflict: remote wins as canonical; keep the local edit as a copy (but never copy a
      // tombstone — a "conflicted copy" of a delete is meaningless, so the remote edit just wins).
      plan.toLocal.push(r);
      if (!l.deleted) plan.conflicts.push(l);
    } else if (MERGED_ON_PULL.includes(l.kind) && remoteChanged && !l.deleted && !r.deleted) {
      // The account profile merges field by field (model/accountProfile.ts): a cloud version that
      // changed is always pulled, never pushed over, and the local provider merges it with this
      // side's. A merge that is more than the cloud's version is newer than both, so the next
      // pass sends it up.
      plan.toLocal.push(r);
    } else if (localChanged === remoteChanged ? l.updatedAt > r.updatedAt : localChanged) {
      // When only one side changed, that side wins whatever the two clocks say: an edit of a
      // version pulled from a device whose clock runs ahead is still dated before that version.
      plan.toRemote.push(l);
    } else {
      plan.toLocal.push(r);
    }
  }
  return plan;
}

/** How many whole records one fetch asks for. Bodies average about 100 KB and reach 3 MB, so a
 *  batch stays a few megabytes, and a fresh device holding 160 graphics pays 8 requests, not 160. */
const FETCH_BATCH = 20;
/** How many of those fetches run at once (#5218): on a slow connection their number is what a first
 *  opening waits for. On a narrow one the downloads can take turns so long that one of them reads as
 *  unanswered, so after a fetch nobody answered this page asks for one at a time. */
let fetchesAtOnce = 3;

/**
 * The pulls with every SUMMARY replaced by its whole record, fetched a few batches at a time so a
 * pass never asks the database for everything at once. This is still READING the remote side, so a
 * failed fetch fails the pass exactly as a failed list() does and the bookmark stays put: nothing
 * has been applied yet, so there is nothing for the bookmark to vouch for. The first failure ends the
 * other fetches before the pass fails, so the next pass never reads beside them.
 *
 * A summary the backend did not answer stays a summary, and its pull is owed (runSync). It may be
 * gone, but a request that went out without a session is answered with nothing at all (#5219).
 */
async function withWholeRecords(remote: StorageProvider, pulls: StoredRecord[]): Promise<StoredRecord[]> {
  const byKind = new Map<SyncKind, StoredRecord[]>();
  for (const r of pulls) {
    if (!r.summary) continue;
    const records = byKind.get(r.kind) ?? [];
    records.push(r);
    byKind.set(r.kind, records);
  }
  if (byKind.size === 0) return pulls;
  if (!remote.getMany) throw new Error('This storage lists summaries but cannot fetch whole records.');
  const whole = new Map<string, StoredRecord>();
  const batches: { kind: SyncKind; ids: string[] }[] = [];
  for (const [kind, records] of byKind) {
    for (let i = 0; i < records.length; i += FETCH_BATCH) {
      batches.push({ kind, ids: records.slice(i, i + FETCH_BATCH).map((r) => r.id) });
    }
  }
  const cancel = new AbortController();
  const failed: unknown[] = [];
  const fetchBatches = async (): Promise<void> => {
    for (let batch = batches.shift(); batch && failed.length === 0; batch = batches.shift()) {
      try {
        for (const r of await remote.getMany!(batch.kind, batch.ids, cancel.signal)) whole.set(recordKey(r), r);
      } catch (error) {
        failed.push(error);
        cancel.abort();
      }
    }
  };
  await Promise.all(Array.from({ length: fetchesAtOnce }, fetchBatches));
  if (failed.length > 0) {
    // The first is the cause; the others were ended by it.
    if (remote.stoppedAnswering?.(failed[0])) fetchesAtOnce = 1;
    throw failed[0];
  }
  return pulls.map((r) => (r.summary ? (whole.get(recordKey(r)) ?? r) : r));
}

/**
 * Run one full sync pass between a local and a remote provider. Idempotent: a second run right
 * after finds every record equal and does nothing. Per-record failures never sink the pass — they
 * are collected into the result and carried in the pending sets (see the header).
 *
 * `onPlan` hears the plan as soon as both sides are listed, before a whole record is fetched: the
 * listing is quick and the fetch is the long part, so this is the earliest moment anyone can say
 * how much is on its way (Home does, on a first pass - syncController.ts).
 */
export async function runSync(
  local: StorageProvider,
  remote: StorageProvider,
  onPlan?: (plan: SyncPlan) => void,
): Promise<SyncResult> {
  const workspaceKey = accountKey(metaKey());
  const sameWorkspace = () => {
    if (accountKey(metaKey()) !== workspaceKey) throw new Error('The account changed during saving. Pending work remains in its original workspace.');
  };
  let meta = loadSyncMeta();
  // list() failures DO fail the whole pass: without both sides there is nothing to reconcile, and
  // the bookmark stays put (correct — nothing was applied).
  const kinds = onReserveCopy() ? SYNC_KINDS.filter((kind) => kind !== 'project') : SYNC_KINDS;
  const localRecs = (await Promise.all(kinds.map((k) => local.list(k)))).flat();
  const remoteRecs = (await Promise.all(kinds.map((k) => remote.list(k)))).flat();
  // What the notes may have lost to an older build (header).
  let doubted: SyncPending['doubted'];
  if (onReserveCopy() && meta.version === 0 && localRecs.some((r) => !isSingleton(r.kind))) {
    const shared = loadSyncMeta(SYNC_NOTES_KEY);
    if (shared.version === 1) {
      meta = shared;
      doubted = new Set([...meta.pendingPush, ...meta.pendingConflict, ...meta.pendingPull, ...Object.keys(meta.pendingLocal)]);
    }
  } else if (!onReserveCopy() && damaged(meta, localRecs, remoteRecs)) doubted = 'all';
  const arriving = !arrived(meta);
  // Read after the listing: a version it shows was noted before it was pushed.
  const sent = sentVersions();
  dropOldSent();
  // The library was listed first, so where another tab pushed since the meta was read, it may hold a
  // newer version than that listing (header). Each kind is listed again once, however many moved.
  const pushedMeanwhile = new Map(
    remoteRecs
      .filter((r) => r.updatedAt !== meta.cloud[recordKey(r)] && sent.get(recordKey(r))?.includes(r.updatedAt))
      .map((r) => [recordKey(r), r.updatedAt]),
  );
  const behind = (l: StoredRecord): boolean => (pushedMeanwhile.get(recordKey(l)) ?? l.updatedAt) !== l.updatedAt;
  for (const kind of new Set(localRecs.filter(behind).map((l) => l.kind))) {
    const again = new Map((await local.list(kind)).map((l) => [l.id, l]));
    for (const [i, l] of localRecs.entries()) if (l.kind === kind && behind(l)) localRecs[i] = again.get(l.id) ?? l;
  }

  const plan = reconcile(localRecs, remoteRecs, meta.lastSyncedAt, {
    push: new Set(meta.pendingPush),
    conflict: new Set(meta.pendingConflict),
    pull: new Set(meta.pendingPull),
    local: new Map(Object.entries(meta.pendingLocal)),
    cloud: new Map(Object.entries(meta.cloud)),
    sent,
    doubted,
  }, tombstoneCutoff());
  onPlan?.(plan);
  // Before anything is applied: a summary is never written, and a fetch that fails must fail
  // the pass rather than one record (see withWholeRecords).
  plan.toLocal = await withWholeRecords(remote, plan.toLocal);
  sameWorkspace();

  const failures: SyncFailure[] = [];
  const pendingPush = new Set<string>();
  const pendingConflict = new Set<string>();
  const pendingPull = new Set<string>();
  let pushed = 0;
  let stale = 0;
  let pulled = 0;
  let conflicts = 0;

  // A cloud that stopped answering (backend/supabase.ts) is not asked again this pass: every record
  // after the first would wait out the same limit, with the retry queued behind them all. Each one
  // still fails as a record does, because what this pass did land needs the bookmark to move: left
  // behind, the next edit of a pushed record reads as a concurrent edit and loses to its own past.
  let silent: unknown = null;
  const askCloud = <T>(ask: () => Promise<T>): Promise<T> => (silent === null ? ask() : Promise.reject(silent));
  // A record joined with the cloud's version is not noted (header): it holds a save made elsewhere,
  // which a page that has not seen it would lack. Nor is one still owed from an earlier pass, or an
  // edit of it. Any other push is noted, one the cloud refused before included: two tabs that edit one
  // record at once refuse each other's pushes, and the next one read as a save made elsewhere would
  // win over the edits made here since.
  const joined = new Set<StoredRecord>();
  const joinedBefore = new Set(meta.pendingJoined);
  const pendingJoined = new Set<string>();
  const holdsSaveElsewhere = (r: StoredRecord): boolean => joined.has(r) || joinedBefore.has(recordKey(r));
  /** The push of `r` did not land: the next pass owes it. */
  const owePush = (r: StoredRecord): void => {
    pendingPush.add(recordKey(r));
    if (holdsSaveElsewhere(r)) pendingJoined.add(recordKey(r));
  };
  const send = (r: StoredRecord, over?: string): Promise<void> =>
    askCloud(() => {
      if (!holdsSaveElsewhere(r)) noteSent(recordKey(r), r.updatedAt);
      return remote.put(r, over);
    });
  const fail = (op: SyncFailure['op'], r: StoredRecord, e: unknown): void => {
    if (remote.stoppedAnswering?.(e)) silent = e;
    if (op === 'pull') pendingPull.add(recordKey(r));
    failures.push({
      kind: r.kind,
      id: r.id,
      name: recordName(r),
      op,
      message: e instanceof Error ? e.message : String(e),
    });
  };
  // What a pull may write over, as this pass listed it, so an edit made here meanwhile is seen
  // (`unchanged`). Taken now, before the pass writes anything, and only for the records it pulls: as
  // text, the whole library is one long task, and a press on the page waits for it (#4822). Every
  // conflict it settles is among them, because its winner is pulled.
  const pulls = new Set(plan.toLocal.map(recordKey));
  const original = new Map(localRecs.filter((r) => pulls.has(recordKey(r))).map((r) => [recordKey(r), JSON.stringify(r)]));
  // The version of each record this pass leaves on each side (`updatedAt`), so that at its end an
  // edit made here meanwhile can be told from the pass's own writes (pendingLocal, header).
  const leftHere = new Map(localRecs.map((r) => [recordKey(r), r.updatedAt]));
  const leftInCloud = new Map(remoteRecs.map((r) => [recordKey(r), r.updatedAt]));
  // THE MERGE BASES this pass found (header): a production version the moment it is on both sides.
  // Kept at the pass's end, the last one found per record.
  const keepsBases = !!local.keepBase && !!local.readBase && !!local.mergeConflict;
  const agreed = new Map<string, StoredRecord>();
  const landed = (r: StoredRecord): void => {
    if (keepsBases && r.kind === 'show') agreed.set(recordKey(r), r);
  };
  if (keepsBases) {
    const cloudVersion = new Map(remoteRecs.map((r) => [recordKey(r), r.updatedAt]));
    for (const l of localRecs) {
      const key = recordKey(l);
      if (l.kind === 'show' && cloudVersion.get(key) === l.updatedAt && meta.bases[key] !== l.updatedAt) landed(l);
    }
  }
  const merged: SyncMerge[] = [];
  /** Merges that came out as the cloud's version: said once its pull lands. */
  const mergedOnPull = new Map<string, SyncMerge>();
  // A pulled record was fetched after the listing, and may be a later version than it showed.
  const pulledHere = (r: StoredRecord): void => {
    const key = recordKey(r);
    leftHere.set(key, r.updatedAt);
    leftInCloud.set(key, r.updatedAt);
    landed(r);
    const said = mergedOnPull.get(key);
    if (said) merged.push(said);
  };
  const pendingLocal: Record<string, string[]> = {};
  // ANOTHER TAB MAY HAVE BROUGHT THE SAME VERSION MEANWHILE (#5159): the library then holds exactly
  // `full`, the version this pass would write. That is no edit made here, so nothing is owed; taken for
  // one, it forced the next real edit into a conflicted copy. It is pulled as it is and not written
  // again: that tab may have edited it since, and this one not have read that yet.
  const here = new Set<StoredRecord>();
  const unchanged = async (r: StoredRecord, full?: StoredRecord): Promise<boolean> => {
    const current = await local.get(r.kind, r.id);
    sameWorkspace();
    if (full && !isSingleton(full.kind) && current?.updatedAt === full.updatedAt) {
      here.add(full);
      pulledHere(full);
      return false;
    }
    if (JSON.stringify(current ?? undefined) === original.get(recordKey(r))) return true;
    pendingConflict.add(recordKey(r));
    fail('pull', r, new Error('Edited on this device while the cloud revision was arriving. Both revisions will be reconciled on the next pass.'));
    return false;
  };

  // 1. Stored files first. The records whose body still holds a Storage sentinel get their files
  //    together (`withFiles`, #5182), from the bodies already fetched: a record is not read a second
  //    time, and a file many of them use is asked for once. A provider without it is asked for each
  //    record whole, through get(). Every other record is applied as fetched. A failed pull is
  //    carried in `pendingPull` to the next pass, because the bookmark moves past it. A conflict
  //    whose winner cannot be read waits whole, with no copy made: a file that keeps failing would
  //    otherwise leave one more copy behind every edit. No unfinished body is used in its place.
  //
  //    Skipping this when there is nothing to rehydrate (see hasStorageSentinel) is not a
  //    micro-optimization: get() goes record by record, and a fresh device pulls everything the
  //    account holds. It was first done for TOMBSTONES alone: on a GitHub runner 2026-08-24
  //    (run 32767300909), 141 of 155 pulls were tombstones, 207 ms each, 29.4 s in total, past
  //    the 30 s the UI was waited on for. Live records paid the same way: on 2026-09-26 (run
  //    36252087565) a fresh sign-in to the hosted test account pulled 129 saved looks one request
  //    each, 29 s, and seven specs failed waiting on the sync indicator. The cost grows with
  //    everything an account keeps, so it is a user-facing defect, not only a slow test. The
  //    same arithmetic is why summaries are fetched in batches (withWholeRecords).
  const skipPull = new Set<string>();
  const restored = new Map<string, StoredRecord>();
  const losers = new Set(plan.conflicts.map(recordKey));
  const owePull = (r: StoredRecord, e: unknown): void => {
    fail('pull', r, e);
    skipPull.add(recordKey(r));
    if (losers.has(recordKey(r))) pendingConflict.add(recordKey(r));
  };
  const notThere = () => new Error('The cloud did not return this record. The next pass asks again.');
  for (const r of plan.toLocal) if (r.summary) owePull(r, notThere());
  const unfilled = plan.toLocal.filter((r) => hasStorageSentinel(r.body));
  const filled = remote.withFiles && unfilled.length > 0
    ? await remote.withFiles(unfilled).catch((error: unknown): FilledRecord[] => unfilled.map(() => ({ error })))
    : null;
  for (const [i, r] of unfilled.entries()) {
    try {
      const answer = filled?.[i];
      if (answer && 'error' in answer) throw answer.error;
      const whole = answer ? answer.record : await askCloud(() => remote.get(r.kind, r.id));
      if (!whole) throw notThere();
      restored.set(recordKey(r), whole);
    } catch (e) {
      owePull(r, e);
    }
  }

  // 2. Conflict copies: duplicate the losing local edit before the pull overwrites it, so a
  //    failure (or a crash) mid-pass can never lose the only copy of a user's work.
  for (const loser of plan.conflicts) {
    const key = recordKey(loser);
    if (skipPull.has(key)) continue;
    // A production's losing edit is settled against the server's record first, so its copy never
    // carries a design an older page pulled from the library (live-publishing G1 section 3).
    const winner = restored.get(key) ?? plan.toLocal.find((r) => recordKey(r) === key) ?? null;
    // A PRODUCTION IS MERGED (header). The cloud's version is what the pull would bring; the merge
    // replaces that pull, is written here and goes up in step 4, where the send-time settle applies.
    const merge = keepsBases && winner ? await mergeOnBase(local, meta.bases[key], loser, winner) : null;
    if (merge) {
      const said: SyncMerge = { id: loser.id, name: recordName(winner!), lost: merge.lost, gathered: merge.gathered, at: winner!.updatedAt };
      // Nothing of this device's is left to send: the pull brings the cloud's version as it is.
      if (merge.record === winner) {
        mergedOnPull.set(key, said);
        continue;
      }
      skipPull.add(key);
      try {
        if (!(await unchanged(loser))) continue;
        sameWorkspace();
        await local.put(merge.record);
        leftHere.set(key, merge.record.updatedAt);
        leftInCloud.set(key, winner!.updatedAt);
        // The cloud's version is under the merged one on both sides: the base until the push lands.
        landed(winner!);
        joined.add(merge.record);
        plan.toRemote.push(merge.record);
        merged.push(said);
      } catch (e) {
        // Nothing was written over this device's edit: the next pass merges again.
        pendingConflict.add(key);
        fail('conflict-copy', loser, e);
      }
      continue;
    }
    const copy = makeConflictCopy(settledForSend(loser, winner) ?? loser);
    try {
      sameWorkspace();
      await local.put(copy);
      leftHere.set(recordKey(copy), copy.updatedAt);
      conflicts += 1;
    } catch (e) {
      // The copy never materialized — keep the original safe: skip the overwriting pull and
      // remember the debt so the next pass forces the conflict branch again.
      skipPull.add(recordKey(loser));
      pendingConflict.add(recordKey(loser));
      fail('conflict-copy', loser, e);
      continue;
    }
    // Before the pull replaces it: a draft still linked to the loser would write over the winner,
    // so it moves to the copy. What the local side rewrites for that is this pass's own write,
    // not an edit made meanwhile, so it does not hold back a pull of the same record, and a push
    // of it shares the rewritten version rather than the one listed, linked to the winner.
    // One edited here before that holds the edit too (#4823): it stays an edit, so its pull waits
    // and the next pass settles the two.
    try {
      for (const { found, rewritten } of local.lostConflict?.(loser, copy) ?? []) {
        const key = recordKey(rewritten);
        const edited = found.updatedAt !== leftHere.get(key) || (original.has(key) && JSON.stringify(found) !== original.get(key));
        if (!edited) {
          if (original.has(key)) original.set(key, JSON.stringify(rewritten));
          leftHere.set(key, rewritten.updatedAt);
        }
        const listed = plan.toRemote.findIndex((r) => recordKey(r) === key);
        if (listed >= 0) plan.toRemote[listed] = rewritten;
      }
    } catch (e) {
      fail('conflict-copy', loser, e);
    }
    // Push the copy best-effort; if it fails, next pass sees a local-only record and pushes it.
    try {
      sameWorkspace();
      await send(copy);
      leftInCloud.set(recordKey(copy), copy.updatedAt);
    } catch (e) {
      fail('push', copy, e);
    }
  }

  // 3. Pull. EVERYTHING FETCHED IS APPLIED IN ONE GO when the provider can (`putMany`). The local store
  //    keeps each kind as one list, so a put per record rewrites the whole library per record,
  //    and once most records stopped waiting on get() those rewrites ran back to back: a fresh
  //    sign-in to a 27 MB account held a copy of the library per record and crashed Chrome.
  const fetched: StoredRecord[] = [];
  for (const r of plan.toLocal) {
    if (skipPull.has(recordKey(r))) continue;
    const full = restored.get(recordKey(r)) ?? r;
    if (local.putMany) {
      fetched.push(full);
      continue;
    }
    try {
      if (!(await unchanged(r, full))) continue;
      await local.put(full);
      pulledHere(full);
      pulled += 1;
    } catch (e) {
      fail('pull', r, e);
    }
  }
  if (local.putMany && fetched.length > 0) {
    try {
      const safe: StoredRecord[] = [];
      for (const r of fetched) if (await unchanged(r, r)) safe.push(r);
      sameWorkspace();
      await local.putMany(safe);
      safe.forEach(pulledHere);
      pulled += safe.length;
    } catch (e) {
      // Nothing this pass wrote is known to have landed, so each is owed again, as for any failed pull.
      for (const r of fetched) if (!here.has(r)) fail('pull', r, e);
    }
  }

  // 4. Push. A denied put (RLS) can never succeed by retrying. A denied tombstone deletes nothing
  //    of ours, so it is dropped; a denied live record stays local and is reported in words that
  //    say it was NOT copied anywhere (see the header for why it is never re-minted).
  for (const pending of plan.toRemote) {
    let l = pending;
    try {
      sameWorkspace();
      // THE SEND-TIME SETTLE (live-publishing G1 section 3): a production holding a copy no
      // copy-truth build stamped is settled against the server's record before it goes up, and the
      // settled record is written here first, so this device and the cloud agree. A base that
      // cannot be read keeps the record here, unsent, until the next pass.
      if (l.kind === 'show' && !l.deleted && needsSettle(((l.body as { graphics?: SavedGraphic[] }).graphics ?? []))) {
        const base = await askCloud(() => remote.get(l.kind, l.id));
        const settled = settledForSend(l, base);
        if (settled) {
          // An edit saved here while the base was read must never be written over with this pass's
          // older snapshot: the record waits, unsent, and the next pass settles the newer one.
          const current = await local.get(l.kind, l.id);
          sameWorkspace();
          if (JSON.stringify(current ?? undefined) !== JSON.stringify(pending)) {
            owePush(pending);
            pendingLocal[recordKey(pending)] = [leftInCloud.get(recordKey(pending)) ?? '', pending.updatedAt];
            continue;
          }
          await local.put(settled);
          l = settled;
          joined.add(l);
        }
      }
      // A record the cloud's listing did not show is pushed over nothing, so the cloud cannot refuse it
      // as stale if another tab pushed a later edit meanwhile (header). One the library no longer holds
      // waits: the pass's end carries the one it does.
      const over = leftInCloud.get(recordKey(l));
      if (over === undefined && sentVersions().get(recordKey(l))?.some((version) => version !== l.updatedAt)) {
        const current = await local.get(l.kind, l.id);
        sameWorkspace();
        if (current && current.updatedAt !== l.updatedAt) continue;
      }
      await send(l, over);
      leftInCloud.set(recordKey(l), l.updatedAt);
      landed(l);
      pushed += 1;
    } catch (e) {
      if (isPutDenied(e) && l.deleted) continue; // a tombstone for a foreign row - nothing of ours to delete
      owePush(l);
      // A kind this cloud does not hold yet (its migration not applied): the record stays here and
      // goes up on a later pass, and nothing is reported, because nothing is wrong on this side.
      if ((e as { putDeferred?: unknown } | null)?.putDeferred === true) continue;
      // A put that failed may still have landed (its answer lost), so either version can be there.
      pendingLocal[recordKey(l)] = [leftInCloud.get(recordKey(l)) ?? '', l.updatedAt];
      if (isPutStale(e)) stale += 1;
      fail(
        'push',
        l,
        isPutDenied(e)
          ? new Error('the cloud refused it for this account (it belongs to another account, or this account cannot save) - it stays on this device only')
          : e,
      );
    }
  }

  // The pass ran to completion, so the bookmark advances — per-record failures are carried in the
  // pending sets (rebuilt each pass from what actually failed), never by freezing the bookmark.
  // A record not pushed, or edited here while the pass ran, can be older than the bookmark about
  // to be set, so it is carried with the cloud version the pass left (pendingLocal, header). That
  // includes an edit made while a failed pull waited: the owed pull then meets a local edit, and
  // it keeps its copy. The bookmark is dated BEFORE that last read: an edit landing after the read
  // is then newer than the bookmark, and the next pass sees it as changed.
  const bookmark = new Date().toISOString();
  const after = (await Promise.all(kinds.map((k) => local.list(k)))).flat();
  // Another tab may have pushed that edit already, so the cloud may hold either version.
  const sentByNow = sentVersions();
  for (const r of after) {
    const key = recordKey(r);
    const left = leftHere.get(key);
    // One made here during the pass, where the cloud holds one too: a draft, which has one place
    // whatever its id (#4823). Any other new record is simply pushed by the next pass.
    if (left === r.updatedAt || (left === undefined && !leftInCloud.has(key))) continue;
    pendingLocal[key] ??= [leftInCloud.get(key) ?? '', ...(sentByNow.get(key)?.includes(r.updatedAt) ? [r.updatedAt] : [])];
  }
  sameWorkspace();
  // The merge bases this pass found are kept, and the meta names the version of each body kept.
  const bases = new Map<string, string | null>();
  if (keepsBases) {
    const present = new Set(after.filter((r) => r.kind === 'show' && !r.deleted).map(recordKey));
    for (const key of Object.keys(meta.bases)) {
      if (present.has(key) || agreed.has(key)) continue;
      bases.set(key, null);
      sameWorkspace();
      await local.keepBase!({ kind: 'show', id: key.slice('show:'.length), updatedAt: '', deleted: true, body: null }).catch(() => undefined);
    }
    for (const [key, r] of agreed) {
      if (meta.bases[key] === r.updatedAt) continue;
      // Before each write: the base is kept under the library in use, which must still be this pass's.
      sameWorkspace();
      // A base that could not be kept names none, so no older body is used and the next pass tries again.
      const kept = await local.keepBase!(r).then(() => true, () => false);
      bases.set(key, kept && !r.deleted ? r.updatedAt : null);
    }
    sameWorkspace();
  }
  // Another tab's pass may have kept bases since this one read the meta: only this pass's change.
  const kept = { ...loadSyncMeta().bases };
  for (const [key, version] of bases) {
    if (version === null) delete kept[key];
    else kept[key] = version;
  }
  saveSyncMeta({
    version: 2,
    lastSyncedAt: bookmark,
    pendingPush: [...pendingPush],
    pendingJoined: [...pendingJoined],
    pendingConflict: [...pendingConflict],
    pendingPull: [...pendingPull],
    pendingLocal,
    pullsOwed: arriving && failures.some((f) => f.op === 'pull'),
    bases: kept,
    cloud: Object.fromEntries(leftInCloud),
  });
  return { pushed, pulled, conflicts, failures, unanswered: silent !== null, ...(merged.length ? { merged } : {}), ...(stale ? { stale } : {}) };
}

/** This device's production merged onto the cloud's from the kept base (header), or null when there
 *  is no base of exactly `version` or the merge cannot be made: the copy is made then, as before. */
async function mergeOnBase(
  local: StorageProvider,
  version: string | undefined,
  ours: StoredRecord,
  theirs: StoredRecord,
): Promise<{ record: StoredRecord; lost: string[]; gathered: boolean } | null> {
  if (!version || ours.deleted || theirs.deleted || theirs.summary) return null;
  try {
    const base = await local.readBase!(ours.kind, ours.id);
    if (!base || base.deleted || base.updatedAt !== version) return null;
    return local.mergeConflict!(base, ours, theirs);
  } catch {
    return null;
  }
}

/** Duplicate a conflict loser under a fresh id + name so both edits survive. */
/**
 * A production record settled against `base`, the server's record of the same production, or null
 * when nothing changes (no base, or every copy already agrees or is stamped). The settled record is
 * a new revision: a fresh `updatedAt`, so this device's store, its monitors and the cloud agree.
 */
function settledForSend(r: StoredRecord, base: StoredRecord | null): StoredRecord | null {
  if (r.kind !== 'show' || !base || base.deleted) return null;
  const body = r.body as { graphics?: SavedGraphic[] } & Record<string, unknown>;
  const now = new Date().toISOString();
  const { graphics, changed } = settleGraphics(body.graphics ?? [], (base.body as { graphics?: SavedGraphic[] }).graphics ?? [], now);
  if (!changed) return null;
  return { ...r, updatedAt: now, body: { ...body, graphics, updatedAt: now } };
}

/** Also what a list written by an older build is merged with (model/durableStore.ts). */
export function makeConflictCopy(r: StoredRecord): StoredRecord {
  const id = uuid();
  const now = new Date().toISOString();
  const src = r.body as Record<string, unknown>;
  const name = typeof src.name === 'string' ? src.name : 'Untitled';
  const body: Record<string, unknown> = { ...src, id, updatedAt: now, deleted: false, name: `${name} (conflicted copy)` };
  // A show's hosted control page and browser-output URL belong to the ORIGINAL — a copy
  // carrying the same slug could publish over it. The copy starts unpublished.
  delete body.hostedSlug;
  delete body.outputSlug;
  // The audience capabilities belong to the original for the same reason: a copy carrying the
  // join slug would take submissions for a production nobody is operating.
  delete body.joinSlug;
  delete body.presenterSlug;
  delete body.publishedAt;
  delete body.publishedRecord;
  // What the original's outputs may still run is the original's (data-sources C6).
  delete body.ownReaderStops;
  return { kind: r.kind, id, updatedAt: now, deleted: false, body };
}

// ── sync metadata (per account library): the bookmark + the per-record pending sets ───────────────
// Additive optional fields on one localStorage JSON object — readers default what's missing, so
// no version/migration is needed (the schema-versioning pattern's additive rule).
interface SyncMeta {
  /** 0: nothing is written. 1: an older build's (`damaged`, header). 2: this one's. */
  version: 0 | 1 | 2;
  lastSyncedAt: string;
  pendingPush: string[];
  /** Of those, the ones that hold a save made elsewhere (header). Without it, from an older build, all do. */
  pendingJoined: string[];
  pendingConflict: string[];
  pendingPull: string[];
  /** Record key -> the cloud `updatedAt`s the last pass may have left, for records whose local
   *  version it did not get into the cloud (SyncPending.local). */
  pendingLocal: Record<string, string[]>;
  /** The library's first pass on this browser COMPLETED without landing its pulls (the local
   *  store refused them). The bookmark moved anyway, so this is what still says the library has
   *  not arrived (`libraryHasArrived`) until a later pass lands them. */
  pullsOwed: boolean;
  /** Record key -> the version of its kept merge base (header): a base whose own version differs is
   *  not used. */
  bases: Record<string, string>;
  /** Record key -> the cloud `updatedAt` the last pass left (SyncPending.cloud). */
  cloud: Record<string, string>;
}

const stringMap = (v: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).filter(([, s]) => typeof s === 'string'));

function loadSyncMeta(name = metaKey()): SyncMeta {
  try {
    const text = localStorage.getItem(accountKey(name));
    const m = JSON.parse(text ?? '{}') as Partial<SyncMeta>;
    const strings = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
    return {
      version: text === null ? 0 : m.version === 2 ? 2 : 1,
      lastSyncedAt: typeof m.lastSyncedAt === 'string' && m.lastSyncedAt ? m.lastSyncedAt : EPOCH,
      pendingPush: strings(m.pendingPush),
      pendingJoined: strings(m.pendingJoined ?? m.pendingPush),
      pendingConflict: strings(m.pendingConflict),
      pendingPull: strings(m.pendingPull),
      pendingLocal: Object.fromEntries(
        Object.entries(m.pendingLocal && typeof m.pendingLocal === 'object' ? m.pendingLocal : {})
          .map(([key, versions]) => [key, strings(versions)] as const)
          .filter(([, versions]) => versions.length > 0),
      ),
      pullsOwed: m.pullsOwed === true,
      bases: stringMap(m.bases),
      cloud: stringMap(m.cloud),
    };
  } catch {
    return { version: 0, lastSyncedAt: EPOCH, pendingPush: [], pendingJoined: [], pendingConflict: [], pendingPull: [], pendingLocal: {}, pullsOwed: false, bases: {}, cloud: {} };
  }
}

function saveSyncMeta(meta: SyncMeta): void {
  try {
    localStorage.setItem(accountKey(metaKey()), JSON.stringify(meta));
  } catch {
    // Non-fatal — worst case the next sync re-checks records it already synced. A full store keeps
    // the bookmark and the debts before the per-record cloud versions, which fall back to it.
    try {
      localStorage.setItem(accountKey(metaKey()), JSON.stringify({ ...meta, cloud: {} }));
    } catch {
      // As above.
    }
  }
}

type Sent = Record<string, Record<string, number>>;

/** The notes under one localStorage key: record key -> version -> when it was pushed, the last
 *  `SENT_KEEP_MS` only. */
function loadSent(name: string): Sent {
  try {
    const kept = JSON.parse(localStorage.getItem(name) ?? '{}') as Sent;
    const oldest = Date.now() - SENT_KEEP_MS;
    return Object.fromEntries(
      Object.entries(kept)
        .map(([key, versions]) => [key, Object.fromEntries(Object.entries(versions).filter(([, at]) => at > oldest))] as const)
        .filter(([, versions]) => Object.keys(versions).length > 0),
    );
  } catch {
    return {};
  }
}

/** Where this browser's tabs keep their notes for the library in use. EACH TAB WRITES A KEY OF ITS OWN:
 *  tabs do not take turns in localStorage, so of two that added to one value at the same moment the
 *  later write dropped the other's note, and that push read as a save made elsewhere. */
function sentKeys(): string[] {
  const own: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i);
      if (name?.startsWith(`${sentKey()}-`) && name === accountKey(name.split('@')[0])) own.push(name);
    }
  } catch {
    // Storage is blocked: no tab has notes.
  }
  return [accountKey(sentKey()), ...own];
}

/** Record key -> the versions any tab of this browser pushed lately. */
function sentVersions(): Map<string, string[]> {
  const sent = new Map<string, string[]>();
  for (const name of sentKeys()) {
    for (const [key, versions] of Object.entries(loadSent(name))) sent.set(key, [...(sent.get(key) ?? []), ...Object.keys(versions)]);
  }
  return sent;
}

let tabId = uuid();
function noteSent(key: string, version: string): void {
  // A key whose notes are all old may be dropped by any tab (`dropOldSent`) at any moment, so it is
  // never written again.
  if (Object.keys(loadSent(accountKey(`${sentKey()}-${tabId}`))).length === 0) tabId = uuid();
  // The shared key as well: it is the one a tab still open on an older build reads.
  for (const name of [accountKey(`${sentKey()}-${tabId}`), accountKey(sentKey())]) {
    const sent = loadSent(name);
    sent[key] = { ...sent[key], [version]: Date.now() };
    try {
      localStorage.setItem(name, JSON.stringify(sent));
    } catch {
      // Non-fatal: another tab's overlapping pass may make a false conflict of this push.
    }
  }
}

/** Forget the notes of tabs that pushed nothing for `SENT_KEEP_MS`. */
function dropOldSent(): void {
  for (const name of sentKeys().slice(1)) if (Object.keys(loadSent(name)).length === 0) localStorage.removeItem(name);
}

/** Has a pass over the reserve copy, in an older build, written this meta (header)? It owes pulls then,
 *  or names as left in the cloud a version this library does not hold and owes nothing about. */
function damaged(meta: SyncMeta, local: StoredRecord[], remote: StoredRecord[]): boolean {
  if (meta.version !== 1) return false;
  if (meta.pendingPull.length > 0) return true;
  const inCloud = new Map(remote.map((r) => [recordKey(r), r.updatedAt]));
  const owed = new Set([...meta.pendingPush, ...meta.pendingConflict, ...Object.keys(meta.pendingLocal)]);
  return local.some((l) => {
    const key = recordKey(l), left = meta.cloud[key];
    return !isSingleton(l.kind) && !l.deleted && l.updatedAt <= meta.lastSyncedAt && left !== undefined
      && left === inCloud.get(key) && left !== l.updatedAt && !owed.has(key);
  });
}

function arrived(meta: SyncMeta): boolean {
  return meta.lastSyncedAt !== EPOCH && !meta.pullsOwed;
}

/** Has the library in use ARRIVED on this browser: a pass completed and landed what it pulled?
 *  Only a completed pass moves the bookmark off the epoch, so a pass that failed to list the cloud
 *  leaves this false, and so does one whose pulls the local store refused. */
export function libraryHasArrived(): boolean {
  return arrived(loadSyncMeta());
}
