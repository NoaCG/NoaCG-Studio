// The sync controller (Era 5.2): the stateful glue between the app and the pure sync engine. Holds
// the provider instances, guards that sync only runs when a backend is configured AND the user is
// signed in, debounces pushes after local edits, serializes overlapping runs, and publishes a
// status other UI can subscribe to. Everything no-ops in offline mode, so the offline app is
// untouched.

import { isBackendConfigured } from './config';
import { backoffDelay, focusPassDue } from './pacing';
import { createReadLog } from './readLog';
import { CLOUD_NO_ANSWER, cloudFailureWords } from './supabase';
import { consumeDeliberateSignOut, getSignedInUserId, subscribeAuth } from './auth';
import { bindLibraryToAccount, followLibraryChangesInOtherTabs } from './accountLibrary';
import { canAuthorAccount, changeByPress, changeSyncedElsewhere, changeTeamOnly, changeWrote, closingTaken, commitDurableWrites, libraryInUse, markOwnWritesSynced, ownWrites, setAccountAuthoringEnabled, type TabWrites } from '../model/durableStore';
import { onReserveCopy } from '../model/accountScope';
import { syncFullWords } from '../model/listLimit';
import { LIBRARY_NOT_OPEN } from '../model/reserveWords';
import { LocalStorageProvider } from './storage';
import { SupabaseProvider } from './supabaseProvider';
import { libraryHasArrived, runSync, tombstoneCutoff, type SyncResult } from './sync';
import type { StoredRecord } from './storage';
import { purgeOldTombstones } from '../model/packets';
import { keptWrite } from '../model/keptWrite';
import { loadShows, purgeOldShowTombstones, settleShowCopies } from '../model/shows';
import { needsSettle } from '../model/copySettle';
import type { SavedGraphic } from '../model/packets';
import { purgeOldVideoTombstones } from '../model/videoProject';
import { purgeOldGraphicTombstones } from '../model/library';

export type SyncPhase = 'offline' | 'pending' | 'syncing' | 'synced' | 'error';

/** What a pass is about to pull, in the things Home lists. A tombstone brings nothing to look at,
 *  so it is not counted. */
export interface IncomingCounts {
  graphics: number;
  productions: number;
  videos: number;
}

export interface SyncState {
  phase: SyncPhase;
  detail?: string;
  last?: SyncResult;
  /** On 'syncing' and 'error': this library's first pass on this browser has not landed yet (it
   *  never finished one, or the one it finished could not write its pulls), so what the account
   *  keeps in the cloud may not be here. A browser that has none of it reads
   *  exactly like an empty account, which is why Home asks (docs/SAVED_CONTENT_MODEL.md §3). */
  firstPass?: boolean;
  /** On a first pass, once the cloud has been listed: how much is on its way. */
  incoming?: IncomingCounts;
  verifiedAt?: string;
  /** While anything is unconfirmed: when the OLDEST unconfirmed change was made (epoch ms). The
   *  cloud chip stays quiet until it is 60 s old (playout-workflow-simplification D14); a
   *  confirmed pass clears it, so a run of quick saves never ages into a warning. */
  unconfirmedSince?: number;
}

function countIncoming(records: StoredRecord[]): IncomingCounts {
  const counts: IncomingCounts = { graphics: 0, productions: 0, videos: 0 };
  for (const r of records) {
    if (r.deleted) continue;
    if (r.kind === 'graphic') counts.graphics += 1;
    else if (r.kind === 'show') counts.productions += 1;
    else if (r.kind === 'video') counts.videos += 1;
  }
  return counts;
}

const local = new LocalStorageProvider();
// Writes only into the account whose library this page loaded (see SupabaseProvider).
const remote = new SupabaseProvider({ onlyInto: libraryInUse });

/** `value` with the account's stored files in it fetched; throws when one cannot be. */
export const withStoredFiles = <T>(value: T): Promise<T> => remote.withStoredFiles(value);

let state: SyncState = { phase: 'offline' };
const listeners = new Set<(s: SyncState) => void>();
let unconfirmedSince: number | undefined;

function setState(next: SyncState): void {
  // The age of what is unconfirmed runs from the first change a confirmation has not covered, and
  // only a confirmed pass (or a workspace with no account) resets it.
  if (next.phase === 'synced' || (next.phase === 'offline' && !libraryInUse())) unconfirmedSince = undefined;
  else if (unconfirmedSince === undefined) unconfirmedSince = Date.now();
  // What the cloud was found to hold stands for the whole first pass. A state set later in it (a
  // record just written, a failure, the next try) has not listed again, and without the count Home
  // would take an account with nothing to bring for one whose library is still on its way (#4985).
  const incoming = next.firstPass ? (next.incoming ?? state.incoming) : undefined;
  state = { ...next, ...(incoming && { incoming }), ...(unconfirmedSince !== undefined && { unconfirmedSince }) };
  listeners.forEach((fn) => fn(state));
}

export function getSyncState(): SyncState {
  return state;
}

export function onSyncState(cb: (s: SyncState) => void): () => void {
  listeners.add(cb);
  cb(state);
  return () => {
    listeners.delete(cb);
  };
}

// WHAT A MERGE REPLACED (sync.ts, #2562): a production both devices changed is merged, and where the
// same cue or field was changed on both, the other device's version stands. Said once on that
// production's page, in words, and dismissable, as a team production's merge is.
let mergeNotes: Record<string, string> = {};
const mergeNoteListeners = new Set<(notes: Record<string, string>) => void>();

function noteMerges(result: SyncResult): void {
  const said = (result.merged ?? []).filter((m) => m.lost.length > 0 || m.gathered);
  if (said.length === 0) return;
  const next = { ...mergeNotes };
  for (const m of said) {
    const at = new Date(m.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    const lost = m.lost.length > 1 ? `${m.lost.slice(0, -1).join(', ')} and ${m.lost[m.lost.length - 1]}` : m.lost[0];
    next[m.id] = [
      `This production was also saved in another window or device at ${at}.`,
      ...(lost ? [`Your change to ${lost} was replaced by that version.`] : []),
      ...(m.gathered ? ['A folder the two versions had pulled apart is back together in the rundown.'] : []),
    ].join(' ');
  }
  mergeNotes = next;
  mergeNoteListeners.forEach((fn) => fn(mergeNotes));
}

export function onMergeNotes(cb: (notes: Record<string, string>) => void): () => void {
  mergeNoteListeners.add(cb);
  cb(mergeNotes);
  return () => {
    mergeNoteListeners.delete(cb);
  };
}

export function dismissMergeNote(id: string): void {
  if (!mergeNotes[id]) return;
  const { [id]: _said, ...rest } = mergeNotes;
  mergeNotes = rest;
  mergeNoteListeners.forEach((fn) => fn(mergeNotes));
}

/** Sync can run only with a configured backend, a live session, AND the signed-in account's own
 *  library in use (backend/accountLibrary.ts). The last one is the guard that keeps a library
 *  from ever being pushed into somebody else's cloud - a debounced push can fire in the moment
 *  between a new sign-in and the page reloading onto that account's library. */
async function canSync(): Promise<boolean> {
  if (!isBackendConfigured()) return false;
  const user = await getSignedInUserId();
  return user !== null && user === libraryInUse();
}

let running = false;
let queued = false;
let revision = 0;
/** The revision the last confirmed pass covered: a pass that starts from it, with the chip at
 *  Synced, is a re-check (a window regaining focus) and does not announce itself as Syncing. */
let confirmedRevision = -1;
let sessionEpoch = 0;
let checkedThisPage = false;

/** After a pass the cloud did not answer, the next one goes by itself, from 15 s up to 2 min, so
 *  the chip settles once the cloud is back without anybody pressing Sync now (#2154). Any pass that
 *  starts sooner takes its place.
 *
 *  ONE TAB PER BROWSER RETRIES. A silent cloud is the overloaded one, and a retry in every open
 *  tab is the per-tab load of 2026-09-29 (see ONE PASS PER CHANGE below). The tab whose tick finds
 *  `RETRY_LOCK` free holds it through its tries and the waits between them, until a pass is
 *  answered or the retries end; a tab that finds it held skips that tick and looks again later, so
 *  one takes over if the retrying tab closes. Each settles on the other's confirmed pass
 *  (`followOtherTabsConfirmations`). Without Web Locks each tab retries on its own. */
const RETRY_MS = 15_000;
const MAX_RETRY_MS = 120_000;
/** What tabs agree on is about the copy of the library they share, so those on the reserve copy
 *  (model/accountScope.ts) speak among themselves. */
const shared = (name: string): string => (onReserveCopy() ? `${name}-reserve` : name);
const RETRY_LOCK = 'noacg-sync-retry';
let unansweredPasses = 0;
let retry: ReturnType<typeof setTimeout> | undefined;
let releaseRetryLock: (() => void) | undefined;
/** The last pass found a push refused as stale and asked for the pass that resolves it. */
let staleFollowUp = false;
function retryIfUnanswered(unanswered: boolean): void {
  if (!unanswered) return stopRetrying();
  unansweredPasses++;
  armRetry();
}
function armRetry(): void {
  clearTimeout(retry);
  retry = setTimeout(retryTick, backoffDelay(unansweredPasses, RETRY_MS, MAX_RETRY_MS));
}
/** Every way the retries end comes here (an answered pass, another tab's answer, no session, a
 *  new session), which is what lets the lock go: a pass that is merely re-armed keeps it. */
function stopRetrying(): void {
  clearTimeout(retry);
  retry = undefined;
  unansweredPasses = 0;
  releaseRetryLock?.();
  releaseRetryLock = undefined;
}
function retryTick(): void {
  retry = undefined;
  if (releaseRetryLock || !navigator.locks) {
    void syncNow();
    return;
  }
  void navigator.locks.request(shared(RETRY_LOCK), { ifAvailable: true }, (lock) => {
    if (unansweredPasses === 0) return;
    // Another tab is retrying: look again after the same wait, in case it closes.
    if (!lock) return armRetry();
    return new Promise<void>((resolve) => {
      releaseRetryLock = resolve;
      void syncNow();
    });
  });
}


/**
 * Callers who asked for a sync WHILE ONE WAS ALREADY RUNNING, waiting to be told that a pass
 * covering their call has finished. They are answered by the pass that starts AFTER them (the
 * coalesced one `queued` asks for), never by the one that was already in flight.
 *
 * THE DISTINCTION IS THE WHOLE POINT, and skipping it cost R2.4 on production. A pass lists the
 * cloud once, near its start; a record created after that list is not in it. `await syncNow()`
 * used to return an already-resolved promise in this branch, so a caller that meant "pull, then
 * look again" looked again having pulled nothing. The deep link `noacg save` prints is exactly
 * that caller: the studio boots, its sign-in pass is already running, the graphic was saved a
 * second ago, and the re-check after the "sync" missed it and redirected to Home. It arrived
 * about five seconds later, with the URL long since rewritten.
 */
/** Whether the particular pass awaited by a caller actually completed its cloud read. */
export interface SyncPassReceipt {
  readonly completed: boolean;
  /** The cloud did not answer, and this browser tries again by itself (RETRY_MS): a caller adds no try. */
  readonly retrying?: boolean;
}
const unavailable: SyncPassReceipt = { completed: false };
let waiting: Array<(receipt: SyncPassReceipt) => void> = [];

const reads = createReadLog();
/** Whether a pass that started at `at` or later brought this personal production in (./readLog.ts). */
export const syncReadSince = (showId: string, at: number): boolean => reads.since(showId, at);

/** Answer every waiter. Called when a pass finishes and when no pass can run at all — a waiter
 *  that hangs is worse than one told "nothing came", because its caller waits forever. */
function answer(list: Array<(receipt: SyncPassReceipt) => void>, receipt: SyncPassReceipt): void {
  for (const resolve of list) resolve(receipt);
}

/**
 * Run a sync now (guarded, serialized). Safe to call anytime; no-ops when it can't sync.
 *
 * RESOLVES WHEN A PASS THAT COULD SEE THE CALLER'S DATA HAS COMPLETED - which is the promise
 * every caller already assumed it was making. See `waiting` above for what that costs when it
 * is not true.
 */
export async function syncNow(): Promise<SyncPassReceipt> {
  if (!(await canSync())) {
    stopRetrying();
    if (libraryInUse()) setAccountAuthoringEnabled(false);
    setState({ phase: 'offline', firstPass: !!libraryInUse() && !checkedThisPage, detail: libraryInUse() ? 'Account session unavailable. Editing is paused; pending work is preserved. Sign in again.' : 'Local workspace. Work here is not saved to an account.' });
    // RELEASING THE WAITERS HERE IS ONLY HONEST WHEN NOTHING IS COMING. This branch is reached
    // by any caller at any moment - a debounced push, a boot pass fired while the session is
    // still being read - and a pass that is running or queued will still answer them. Releasing
    // on somebody else's "I cannot sync" told a deep-link lookup the cloud had answered when
    // nothing had been asked yet, and it went to Home while its record was seconds away.
    // If sync really is over, the queued pass reaches this branch with both flags down and
    // releases them then, so nobody waits forever either.
    //
    // ONE WINDOW REMAINS, deliberately: the re-dispatch below clears `queued` and then awaits
    // `canSync()` inside the new call, and a third caller arriving inside that await sees both
    // flags down. Closing it needs the pass chain to be one object rather than two booleans,
    // which is a change to make when something needs it. A caller that acts on a release must
    // therefore use this call's completion receipt rather than the global phase,
    // which a queued follow-up may already have replaced.
    if (!running && !queued) {
      answer(waiting, unavailable);
      waiting = [];
    }
    return unavailable;
  }
  if (running) {
    queued = true; // coalesce: one more pass after the current finishes
    return new Promise<SyncPassReceipt>((resolve) => {
      waiting.push(resolve);
    });
  }
  running = true;
  clearTimeout(retry);
  retry = undefined;
  if (debounce) clearTimeout(debounce);
  debounce = null;
  const startedRevision = revision;
  const startedAt = Date.now();
  const epoch = sessionEpoch;
  // Everyone who asked DURING the previous pass is answered when this one finishes; everyone
  // who asks during THIS pass goes into the fresh list and waits for the next.
  const answered = waiting;
  waiting = [];
  clearTimeout(settleLater);
  settleLater = undefined;
  let receipt = unavailable;
  const firstPass = !checkedThisPage || !libraryHasArrived();
  // Nothing unconfirmed: the chip stays Synced while this pass looks (D14, reproduced on focus);
  // what it finds, a pull or a failure, says itself.
  const recheck = !firstPass && state.phase === 'synced' && startedRevision === confirmedRevision;
  if (!recheck) setState({ phase: 'syncing', firstPass });
  try {
    // Manual checks can arrive before autosave. Confirm the working revision first.
    window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush'));
    await closingTaken();
    const refused = await commitDurableWrites();
    // Claimed here, so announce it as an unclaimed one would be: the save failed, not the sync. The
    // library is back at its last good copy, and the pass sends that.
    if (refused) window.dispatchEvent(new CustomEvent('spx-storage-error', { detail: { message: refused } }));
    // The account may have changed meanwhile, and the page not have reloaded yet: this library is not
    // the new account's.
    if (epoch !== sessionEpoch) return unavailable;
    // What this pass will have put in the cloud when it ends: the library as this tab has it now.
    const covers = { ...adopted, ...ownWrites() };
    // Sync's own pull-writes dispatch 'spx-data-changed' too; that's fine — runSync is idempotent,
    // so the extra pass they schedule finds nothing to do. Not suppressing them means a genuine
    // user edit that lands DURING a sync is never swallowed and gets its own follow-up pass.
    const result = await runSync(
      local,
      remote,
      firstPass ? (plan) => setState({ phase: 'syncing', firstPass: true, incoming: countIncoming(plan.toLocal) }) : undefined,
    );
    if (epoch !== sessionEpoch) return unavailable;
    noteMerges(result);
    // Coordinated tombstone purge: drop deletes older than the grace period from BOTH sides. The
    // cloud dates a row by its server write time and this device by the record's own, so an old
    // tombstone written to the cloud today outlives the local one; the pass never moves an expired
    // tombstone for exactly that reason (`reconcile`). 90 days is generous; a device offline
    // longer than that could resurrect a delete — an acceptable edge for a beta. Best-effort.
    // Not with a cloud that just stopped answering: the retry would queue behind one more wait.
    if (!result.unanswered) {
      try {
        const cutoff = tombstoneCutoff();
        await remote.purgeTombstones(cutoff);
        purgeOldTombstones(cutoff);
        const purged = purgeOldShowTombstones(cutoff);
        // What this browser kept for those productions' audience may go too; the audience plane
        // decides which (audience/localAudience.ts, `followProductionsGone`).
        if (purged.length && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('spx-productions-gone', { detail: { purged } }));
        purgeOldVideoTombstones(cutoff);
        purgeOldGraphicTombstones(cutoff);
      } catch {
        // Never fail a sync on cleanup.
      }
    }
    if (epoch !== sessionEpoch) return unavailable;
    retryIfUnanswered(result.unanswered === true);
    // Completed reads answer this caller even when a newer revision queues another pass.
    receipt = { completed: true, retrying: unansweredPasses > 0 };
    reads.finished(startedAt, result.failures.filter((f) => f.kind === 'show').map((f) => f.id));
    // A push the cloud refused for a save made elsewhere meanwhile is resolved by the next pass
    // (sync.ts header, #2925): it runs now, once. A second refusal in a row waits for the next edit.
    staleFollowUp = !!result.stale && !staleFollowUp;
    if (staleFollowUp) passSoon();
    if (result.failures.length > 0) {
      // The pass completed and the bookmark advanced, but some records could not be applied —
      // surface them (SyncStatus shows the detail in its panel). They retry next pass.
      // What the reserve copy has no room for has one cause and one remedy, so it is said once. So is a
      // list that is full (model/listLimit.ts).
      const once = (f: SyncResult['failures'][number]) => (f.message === LIBRARY_NOT_OPEN ? f.message : syncFullWords(f.op, f.message));
      const listed = result.failures.filter((f) => !once(f));
      const shown = listed.slice(0, 3).map((f) => `${f.kind} "${f.name}": ${f.message}`);
      const extra = listed.length > shown.length ? '; …' : '';
      const said = [...new Set(result.failures.flatMap((f) => once(f) ?? []))];
      if (listed.length > 0) said.push(`${listed.length} record${listed.length === 1 ? '' : 's'} failed to sync — ${shown.join('; ')}${extra}`);
      setState({
        phase: 'error',
        detail: said.join(' '),
        last: result,
        // A first pass whose pulls the store refused has not brought the library either.
        firstPass,
      });
    } else {
      checkedThisPage = true;
      // This pass pushed every own edit made before it started; one made since keeps its debounce.
      if (ownRevision <= startedRevision) ownChangePending = false;
      raise(confirmed, covers);
      confirmedChannel?.postMessage({ account: libraryInUse(), covers });
      // Behind this pass there may be adopted changes only, confirmed by other tabs while it ran.
      if (startedRevision === revision || (!ownChangePending && adoptedAllConfirmed())) {
        confirmedRevision = revision;
        setState({ phase: 'synced', last: result, verifiedAt: new Date().toISOString() });
      } else {
        // An own edit made during the pass has its debounce armed; adopted changes alone wait for
        // their writer's confirmation.
        queued = true;
        setState({ phase: 'pending', last: result, detail: 'The current revision has not been confirmed in the cloud.' });
        if (!ownChangePending) settleAdoptedLater();
      }
    }
  } catch (e) {
    // A pass that throws never moved the bookmark, so a first pass is still owed.
    if (epoch === sessionEpoch) {
      const detail = e instanceof Error ? e.message : String(e);
      setState({ phase: 'error', detail, firstPass });
      // A thrown pass counts Failed to fetch and NetworkError as no answer; a completed one's `unanswered` is timeouts only.
      retryIfUnanswered(cloudFailureWords(detail) === CLOUD_NO_ANSWER);
      receipt = { completed: false, retrying: unansweredPasses > 0 };
    }
  } finally {
    running = false;
    lastPassEnded = Date.now();
    answer(answered, receipt);
    if (queued) {
      queued = false;
      // Through syncNow, not the body directly: the session can have ended while this pass ran,
      // and that early return is also what releases the waiters this pass did not answer.
      //
      // DO NOT CHAIN PASS-TO-PASS WHILE EDITS KEEP ARRIVING (#2494). On a large production one pass
      // outlasts the gap between edits, so a pass that ends with a newer revision waiting used to
      // start the next pass at once, and the sync ran back to back for as long as the typing went
      // on, each pass re-uploading the whole record and pushing every Take 1 to 2 s late. A caller
      // that awaited syncNow WHILE this pass ran (a deep-link or record lookup, the online handler)
      // is a waiter and is answered at once, as before. Otherwise the only reason to run again is a
      // revision a local edit bumped while this pass ran: a LOCAL edit already armed the 2.5 s
      // debounce (scheduleSync), so leaving it to fire is what makes continuous typing cost one pass
      // per pause, not one pass per pass: no edit is lost and a pass still runs once typing stops.
      // An ADOPTED cross-tab change bumps the revision but arms no debounce and needs no pass here:
      // the tab that made it owns pushing it and broadcasts its confirmation
      // (followOtherTabsConfirmations), so running one would be the per-tab list load the
      // ONE-PASS-PER-CHANGE note above ties to the 2026-09-29 outage.
      if (waiting.length > 0) void syncNow();
    }
  }
  return receipt;
}

// ONE PASS PER CHANGE, NOT ONE PER OPEN TAB. Every tab of the browser hears every library write:
// the tab that made it directly, and each other tab when it adopts the write from IndexedDB
// (model/durableStore.ts). Each used to run its own full pass, so two tabs doubled the lists one
// edit cost, and on 2026-09-29 that list load ran into statement timeouts and a database restart
// that failed every Take in the window. The pass reads the whole shared library, so ONE tab's pass
// pushes everybody's writes: the tab that made the change owns it, and an adopted change only
// refreshes the screen. Two exceptions keep every write pushed: a write from a tab that does not
// run sync at all (a production or control page opened on its own) is not marked, so the syncing
// tabs still push it; and a tab closing before its pass ran hands the pass on (`handOverOnClose`).
// A tab that is killed rather than closed hands nothing on: its write waits in IndexedDB for the
// next pass any tab runs, as it always did with one tab open.
const DEBOUNCE_MS = 2500;
let debounce: ReturnType<typeof setTimeout> | null = null;
function scheduleSync(event?: Event): void {
  // A change to team records only leaves the personal library as it was: nothing to push or confirm,
  // and a debounce a personal edit armed before it runs as it would have (#2686).
  if (event && changeTeamOnly(event)) return;
  revision++;
  const elsewhere = !!event && changeSyncedElsewhere(event);
  if (!elsewhere) {
    ownChangePending = true;
    ownRevision = revision;
  } else {
    raise(adopted, changeWrote(event) ?? { [UNNAMED]: (adopted[UNNAMED] ?? 0) + 1 });
  }
  if (libraryInUse()) setState({ phase: 'pending', firstPass: !checkedThisPage, detail: 'Not saved to cloud. Changes on this device are awaiting confirmation.' });
  if (elsewhere) settleIfConfirmed();
  else passSoon(!!event && changeByPress(event));
}

/** THE LONGEST WAIT (#5470). Each change starts the debounce again, so while somebody counts without a
 *  pause nothing of theirs reached the other computers. A press (`changeByPress`) therefore lets the pass
 *  start LONGEST_WAIT_MS after the first change that waits for it. Every other edit keeps the whole
 *  debounce, so no pass starts in the middle of typing. */
const LONGEST_WAIT_MS = 10_000;
/** The pass stays out of the way of the send of the first press made as it falls due. */
const AFTER_PRESS_MS = 1000;
let waitingSince = 0;
let lastEdit = 0;
let lastPassEnded = 0;
/** When a press lets the pass start, once that is settled: later presses don't move it, any other edit drops it. */
let settled: number | undefined;
let pauseOnly = false;
/** Automatic updates publish what a pass saved once editing pauses (useAutoPublish.ts, #2361), so where
 *  they may run every pass waits for that pause. */
export function savesWaitForPause(on: boolean): void {
  pauseOnly = on;
}

/** One pass, run once the debounce has passed, or sooner for a press. */
function passSoon(press = false): void {
  const now = Date.now();
  if (debounce) clearTimeout(debounce);
  else {
    waitingSince = now;
    settled = undefined;
  }
  let due = Infinity;
  if (!press) {
    lastEdit = now;
    settled = undefined;
  // A running pass is not followed at once by another (#2494), and a silent cloud has its own retries.
  } else if (!pauseOnly && !running && unansweredPasses === 0) {
    const over = Math.max(Math.max(waitingSince, lastPassEnded) + LONGEST_WAIT_MS, lastEdit + DEBOUNCE_MS);
    if (now + AFTER_PRESS_MS >= over) settled ??= now + AFTER_PRESS_MS;
    due = settled ?? over;
  }
  debounce = setTimeout(() => {
    debounce = null;
    void syncNow();
  }, Math.max(0, Math.min(DEBOUNCE_MS, due - now)));
}

/** A tab that goes away with a pass still owed (debounced, running or queued) asks the other tabs
 *  of this browser to run one. They share its library through IndexedDB, and `syncNow` still
 *  checks each receiver's own account, so the message carries nothing. ONE of them takes it: the
 *  first to ask holds a Web Lock through the debounce and its pass, and the others find it held.
 *  Without Web Locks each schedules one. Without BroadcastChannel the durable store has no
 *  cross-tab adoption either, so every tab already syncs its own writes. */
function handOverOnClose(): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const owed = new BroadcastChannel(shared('noacg-sync-owed'));
  owed.onmessage = () => {
    if (!navigator.locks) {
      scheduleSync();
      return;
    }
    void navigator.locks.request(shared('noacg-sync-handover'), { ifAvailable: true }, async (lock) => {
      if (!lock) return;
      await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_MS));
      await syncNow();
    });
  };
  window.addEventListener('pagehide', () => {
    if (debounce || running || queued) owed.postMessage('owed');
  });
}

/** THE OTHER TABS' CONFIRMATIONS. A change written in another tab that syncs is that tab's to push
 *  (`changeSyncedElsewhere`), so this tab never runs a pass for it - and so, before this, never
 *  learned it had landed: it read "pending" until its own next pass, which in a tab left open
 *  beside another was never, and after a minute the chip said Not synced about work that was
 *  saved (playout-workflow-simplification D14, reproduced with two tabs on one library). Each
 *  confirmed pass is announced WITH WHAT IT COVERED: how many writes of each tab were in the library
 *  it pushed (`TabWrites`). A tab with nothing unsent of its own is confirmed once every write it
 *  adopted is covered, in place of any retry a pass the cloud did not answer left it. One tab's
 *  confirmation therefore never speaks for a third tab's write it had not seen (#2499), and one that
 *  is heard before the write itself still counts. */
let ownChangePending = false;
/** The revision of this tab's latest own edit: a pass that started at or after it pushed it. */
let ownRevision = 0;
let confirmedChannel: BroadcastChannel | null = null;
/** Adopted without a name (from a tab on an older build, or this tab reading its library again), and
 *  counted here: any confirmation covers them. */
const UNNAMED = '';
const adopted: TabWrites = {};
const confirmed: TabWrites = {};
function raise(counts: TabWrites, to: TabWrites): void {
  for (const [name, count] of Object.entries(to)) counts[name] = Math.max(counts[name] ?? 0, count);
}
const adoptedAllConfirmed = () => Object.entries(adopted).every(([name, count]) => count <= (confirmed[name] ?? 0));
/** THE BACKSTOP FOR ADOPTED CHANGES NOBODY CONFIRMS. A pass that ends with only other tabs' changes
 *  unconfirmed waits for their writers, and one that was killed or reloaded never confirms: a page
 *  opened since may have pushed its write, but cannot name it. So also a tab that hears a confirmation
 *  which leaves its adopted changes uncovered waits no longer than this. One pass of this tab's own,
 *  30 s later unless a confirmation settles it first, confirms the whole library and announces it. At
 *  most one per 30 s, like the focus pass, so a tab beside another that keeps typing never chains
 *  (#2494); and well inside the 60 s before the chip warns. */
let settleLater: ReturnType<typeof setTimeout> | undefined;
function settleAdoptedLater(): void {
  if (settleLater !== undefined) return;
  settleLater = setTimeout(() => {
    settleLater = undefined;
    if (state.phase !== 'pending' || running) return;
    if (!navigator.locks) return void syncNow();
    // One tab of the browser at a time: its confirmation settles the others, which look again later.
    void navigator.locks.request(shared('noacg-sync-settle'), { ifAvailable: true }, (lock) => (lock ? syncNow() : settleAdoptedLater()));
  }, FOCUS_PASS_GAP_MS);
}
function followOtherTabsConfirmations(): void {
  if (typeof BroadcastChannel === 'undefined') return;
  confirmedChannel = new BroadcastChannel(shared('noacg-sync-confirmed'));
  confirmedChannel.onmessage = (event: MessageEvent<{ account?: unknown; covers?: TabWrites }>) => {
    if (event.data?.account !== libraryInUse()) return;
    const { [UNNAMED]: _theirs, ...covers } = event.data.covers ?? {};
    raise(confirmed, { ...covers, [UNNAMED]: adopted[UNNAMED] ?? 0 });
    settleIfConfirmed(true);
  };
}
/** Synced, where every write this tab waits for is confirmed. During a pass, the pass decides at its end.
 *  `heard`: another tab's confirmation has just arrived. */
function settleIfConfirmed(heard = false): void {
  if (running || ownChangePending || debounce) return;
  if (!adoptedAllConfirmed()) {
    if (heard) settleAdoptedLater();
    return;
  }
  const unansweredHere = state.phase === 'error' && unansweredPasses > 0;
  if (state.phase !== 'pending' && state.phase !== 'syncing' && !unansweredHere) return;
  stopRetrying();
  clearTimeout(settleLater);
  settleLater = undefined;
  confirmedRevision = revision;
  setState({ phase: 'synced', last: state.last, verifiedAt: new Date().toISOString() });
}

let started = false;

const FOCUS_PASS_GAP_MS = 30_000;
let lastFocusPass = 0;
let focusLater: ReturnType<typeof setTimeout> | undefined;
function focusPass(): void {
  focusLater = undefined;
  if (running) return;
  lastFocusPass = Date.now();
  void syncNow();
}
/** Look for work saved elsewhere: the window came back into focus, or a list of the library is being
 *  opened in a window that never lost it. At most every 30 s: an operator moving between OBS and this
 *  window focuses it constantly, and a pass is six reads over every stored body of the account. An
 *  ask inside the gap runs at its end, so what another device saved still arrives. One gesture can ask
 *  more than once (a press and the focus it gives): within a second of a pass it started, that is one. */
export function checkCloudSoon(): void {
  if (!started || focusLater !== undefined || Date.now() - lastFocusPass < 1000) return;
  if (focusPassDue(lastFocusPass, FOCUS_PASS_GAP_MS, Date.now())) focusPass();
  else focusLater = setTimeout(focusPass, lastFocusPass + FOCUS_PASS_GAP_MS - Date.now());
}

/** Begin auto-sync: a pass whenever a session arrives, then a debounced push after every local
 *  data change. No-op in offline mode (never even attaches the listener). Idempotent.
 *
 *  SIGNING IN IS A SYNC TRIGGER. The app mounts signed out — its own session is read
 *  asynchronously, and a fresh browser has none at all — so the pass this used to fire at mount
 *  always found `canSync()` false and parked the status at 'offline'. Nothing then re-ran it: a
 *  user who signed in and made no edit saw no status chip, pushed nothing, and (on a new machine,
 *  the reason to sign in at all) pulled none of their work back. Sign-OUT is the mirror: the
 *  status must fall back to 'offline' rather than leave a stale "Synced" claiming an account the
 *  session no longer has. Only a CHANGE of account acts — a token refresh is not a reason to
 *  re-sync. */
export function startAutoSync(): void {
  if (started || typeof window === 'undefined' || !isBackendConfigured()) return;
  started = true;
  setAccountAuthoringEnabled(false);
  if (libraryInUse()) setState({ phase: 'syncing', firstPass: true, detail: 'Checking the account session and cloud revision. Cached work is not yet confirmed.' });
  window.addEventListener('spx-data-changed', scheduleSync);
  window.addEventListener('spx-account-edit-pending', scheduleSync);
  markOwnWritesSynced();
  handOverOnClose();
  followOtherTabsConfirmations();
  followLibraryChangesInOtherTabs();
  window.addEventListener('online', () => void syncNow());
  window.addEventListener('offline', () => setState({ phase: 'pending', firstPass: !checkedThisPage, detail: 'Offline. This revision is not confirmed saved to cloud.' }));
  window.addEventListener('focus', checkCloudSoon);
  // Tracked by ACCOUNT, not by signed-in-ness: a different account signing in over a live
  // session is a change of library even though "signed in" never went false in between.
  let lastUser: string | null | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  subscribeAuth((auth) => {
    const user = auth.status === 'signed-in' ? (auth.user?.id ?? null) : null;
    clearTimeout(expiry);
    if (user && auth.expiresAt) expiry = setTimeout(() => {
      setAccountAuthoringEnabled(false);
      sessionEpoch++;
      stopRetrying();
      setState({ phase: 'offline', firstPass: !!libraryInUse() && !checkedThisPage, detail: 'Account session expired. Sign in again. Pending work is preserved.' });
      window.dispatchEvent(new CustomEvent('spx-session-expired'));
    }, Math.max(0, auth.expiresAt - Date.now()));
    if (user === lastUser) {
      if (user && user === libraryInUse() && !canAuthorAccount() && (!auth.expiresAt || auth.expiresAt > Date.now())) {
        setAccountAuthoringEnabled(true);
        void syncNow();
      }
      return;
    }
    sessionEpoch++;
    stopRetrying();
    if (user) checkedThisPage = false;
    setAccountAuthoringEnabled(false);
    const hadSession = !!lastUser;
    lastUser = user;
    if (user) {
      // The library on screen becomes this account's first (accountLibrary.ts); sync follows only
      // when it already is. A switch reloads the page, and the reloaded page syncs.
      void bindLibraryToAccount(user).then((binding) => {
        if (user !== lastUser) return;
        if (binding === 'ready') { setAccountAuthoringEnabled(true); void syncNow(); }
        else if (binding === 'failed') {
          setState({
            phase: 'error',
            detail: 'The account workspace could not be opened. Pending work is preserved; reload to try again.',
          });
        }
      });
      return;
    }
    setState({ phase: 'offline', firstPass: !!libraryInUse() && !checkedThisPage, detail: libraryInUse() ? 'Account session unavailable. Editing is paused; pending work is preserved. Sign in again.' : 'Local workspace. Work here is not saved to an account.' });
    // A session that DIES (refresh token expired or revoked) used to end here silently: the
    // chip fell to 'offline' and nothing said why, so sync just stopped. Surface it — unless
    // the user pressed Sign out themselves, which is the same transition and not a problem.
    // AccountSaveNotice supplies a persistent notice without opening a modal over transport.
    if (hadSession && !consumeDeliberateSignOut()) {
      window.dispatchEvent(new CustomEvent('spx-session-expired'));
    }
  });
}

/**
 * THE SEND-TIME SETTLE BEFORE A PUBLISH OR AN EXPORT of a personal production (live-publishing G1
 * section 3): its copies settled against the cloud's record of it, so a design an older page pulled
 * from the library never reaches an output or a file. Nothing to do when every copy is stamped, the
 * production is local only, or the cloud has no record of it yet. Answers null, or why it could not
 * check: the caller then stops, since the record waits until its base can be read.
 */
export async function settleProductionForSend(showId: string): Promise<string | null> {
  const show = loadShows().find((s) => s.id === showId);
  if (!show || show.teamId || !needsSettle(show.graphics)) return null;
  if (!(await canSync())) return null;
  let base: StoredRecord | null;
  try {
    base = await remote.get('show', showId);
  } catch (error) {
    return `The production could not be checked against the cloud (${cloudFailureWords(error instanceof Error ? error.message : String(error))}). Try again.`;
  }
  if (!base || base.deleted) return null;
  const { graphics = [] } = base.body as { graphics?: SavedGraphic[] };
  return keptWrite(() => settleShowCopies(showId, graphics)).kept;
}
