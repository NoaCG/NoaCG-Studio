// WHEN A VERB'S SEND FAILS: whether it is sent again, what the operator is told, and when the
// telling stops.
//
// Measured on 2026-09-29: the production database stopped answering at 06:42 UTC and restarted,
// and until 06:45 every Take came back with PostgREST's own words, "Could not query the database
// for the schema cache. Retrying." Three things were wrong with what the operator then saw. Nothing
// was sent again, so even the last seconds of the outage cost a manual resend. The notice quoted a
// server message nobody operating a show can act on. And the notice stayed up after the operator
// did send it again and it aired everywhere: a quiz question on air under "Take is on this monitor
// only".
//
// Plain functions over plain data, so scripts/failed-sends.test.mjs runs them in Node.

import { beforeAttempt } from './beforeAttempt.ts';

/**
 * WHEN A FAILED SEND IS SENT AGAIN, and why it stops so soon.
 *
 * Only a send the server did not ANSWER goes again: no connection at all, the gateway's 502 to
 * 504 and 520 to 527, PostgREST's 503 while its database restarts, or a statement the database
 * cancelled on its timeout. Each of those either never reached the database or was rolled back
 * there, and a command that did land twice is still applied once, because every surface
 * reconciles on the id the command carries (commandRoads.ts). A command the server REFUSED - the
 * rate limit, a revoked slug - is an answer, and sending it again cannot change it.
 *
 * The window is short on purpose. The picture is already on the sender's own monitor, so every
 * other screen catching up a second or two late beats never; but a Take airing half a minute
 * after it was pressed is a new mistake, so no attempt starts later than RESEND_WINDOW_MS after
 * the press. A multi-minute outage still ends in the notice, which is the honest ending.
 */
export const RESEND_DELAYS_MS = [400, 1000, 2000] as const;
export const RESEND_WINDOW_MS = 4000;

/**
 * HOW LONG ONE ATTEMPT MAY TAKE before it is abandoned, and why the window above is not enough.
 *
 * The window stops attempts from STARTING late; it did nothing about one already in flight.
 * Measured (docs/PLAYOUT_ISOLATION_RESEARCH.md §5.6): a Take whose request was held 6 s in the
 * browser, as a slow uplink or a queue in front of the database would hold it, committed after
 * the Out pressed 1.5 s behind it. Air ended with the graphic up while the operator's page said
 * nothing was on air, and nobody was told.
 *
 * So each attempt is abandoned - its request cancelled, its answer ignored - 1.5 s after it
 * starts, and never later than the window's end. The number: a healthy send answers in 68 ms
 * (p95 227 ms, slowest seen 242 ms), so 1.5 s is six times the slowest healthy answer and leaves
 * room for a phone on a poor link, where a tighter cut would abandon sends that were landing and
 * tell the operator they had not. It is half the database's own `anon` statement timeout (3 s;
 * 8 s signed in), which is what used to end a hung attempt. And it spaces the attempts so that
 * a hung send makes two inside the window (0-1.5 s, 1.9-3.4 s), with the resend starting after
 * a correction pressed as quickly as the one measured, which then stops it (`stillNewest`).
 * An abandoned attempt counts as unanswered: it is sent again inside the window, or ends in the
 * notice.
 *
 * WHAT THIS CANNOT DO: an attempt whose request already reached the server can still commit
 * after it was abandoned, because cancelling a request on this side does not roll anything back
 * over there (PostgREST's own queue for a database connection included). A double commit still
 * airs once (the minted id, commandRoads.ts); a late commit is closed only by a server-side
 * check, the per-graphic revision compare of Phase 6 Step 2.
 *
 * A press sent until it lands (below) is not cut here but at HELD_ATTEMPT_MS (#2671): its late
 * commit is closed on the server, by its own revision base and a later press of this page that
 * replaces its graphic (fix-2655.md R4, R7), not by this cut.
 */
export const ATTEMPT_TIMEOUT_MS = 1500;

/** The least time left in the window that a resend is started with: the slowest healthy answer
 *  measured (242 ms). An attempt with less would be cancelled before it could be answered, while
 *  its request might still reach the server and commit late. */
export const MIN_ATTEMPT_MS = 250;

/**
 * A PRESS SENT UNTIL IT LANDS (#2655, docs/work-specs/live-publishing/evidence/fix-2655.md R1, R2).
 *
 * The window above gave up 4 s after the press. On hosted staging's slow spells (p95 39 s) that
 * lost Takes: 8 of 163, 4 of 233, 19 of 51 with five people. A press the numbered road can take
 * twice without airing twice (seqSend.ts `heldPress`, R4's proof) is instead sent again with no
 * end, until an answer, its own row heard back, a later press that replaces its graphic, All out,
 * or the operator's Stop sending.
 *
 * ONE COPY AT A TIME (#2671, R2a). Every attempt of it is cut at HELD_ATTEMPT_MS, the signed-in
 * statement timeout, not at ATTEMPT_TIMEOUT_MS: a copy the page abandons still waits in the
 * server's queue, so cutting at 1.5 s while a commit stalled the production's command head sent
 * four copies in 8 s to queue on that one row, and a Take waited behind them (measured,
 * phase-9-latency-diagnosis.md section 3). The next copy follows only once the one before has
 * ended. After a busy head (55P03, `headBusyError`: the copy waited its 1 s at the head and was
 * rolled back) it goes BUSY_RESEND_MS later while the press is under BUSY_FAST_MS old, so the Take
 * reaches the head again as soon as the stall clears; after anything else, and later on, it waits
 * RESEND_DELAYS_MS by attempt number, then RESEND_EVERY_MS.
 */
export const HELD_ATTEMPT_MS = 8000;
export const RESEND_EVERY_MS = 4000;
export const BUSY_RESEND_MS = 400;
export const BUSY_FAST_MS = 10_000;

/** What the operator reads when the server did not answer, in place of the server's own words. */
export const UNANSWERED = 'the server did not answer';

/** An Error for a send the server did not answer, carrying the plain sentence. */
export function unansweredError(): Error {
  return Object.assign(new Error(UNANSWERED), { unanswered: true });
}

/** The words a press ends with when the operator stopped sending it, or pressed All out (R6, R7a). */
export const STOPPED = 'sending stopped';

/** An Error for a press the operator stopped: unanswered as far as anyone knows, so it is owed and a
 *  copy already on its way that lands is still recognised (`heard`). Never sent again. */
export function stoppedError(): Error {
  return Object.assign(new Error(STOPPED), { unanswered: true, stopped: true });
}

export function isStopped(e: unknown): boolean {
  return (e as { stopped?: unknown } | null)?.stopped === true;
}

/** An Error for a late press dropped because the server could not be reached (#4830, ./latePress.ts).
 *  `sure`: no copy of it can have reached the server, so nothing is unknown and it may be pressed
 *  again at once; else it is owed like an unanswered send. Never sent again. */
export function droppedError(sure: boolean): Error {
  return Object.assign(new Error(sure ? 'the connection was down' : 'the connection was lost'), { dropped: true, ...(sure ? {} : { unanswered: true }) });
}

export function isDropped(e: unknown): boolean {
  return (e as { dropped?: unknown } | null)?.dropped === true;
}

/** Whether every copy of a failed press is known never to have reached the server, however the press
 *  ended (hostedControl.ts `sendSeqVerb`). A dropped one that is `sure` is the same fact. */
export function isNeverSent(e: unknown): boolean {
  return (e as { neverSent?: unknown } | null)?.neverSent === true;
}

/** An Error for a held press whose outcome is unknown (R6a): a copy may have landed or may still
 *  land, so it is owed like an unanswered send, but it is not sent again. */
export function maybeLandedError(message: string): Error {
  return Object.assign(new Error(message), { unread: true, maybeLanded: true });
}

export function isMaybeLanded(e: unknown): boolean {
  return (e as { maybeLanded?: unknown } | null)?.maybeLanded === true;
}

/** An Error for a send the command head refused while held by another commit (55P03): unanswered,
 *  and the copy is gone from the server (R2a). */
export function headBusyError(): Error {
  return Object.assign(wroteNothingError(), { headBusy: true });
}

export function isHeadBusy(e: unknown): boolean {
  return (e as { headBusy?: unknown } | null)?.headBusy === true;
}

/** An Error for a send refused before it wrote anything that passes a moment later (a gateway's 429,
 *  the burst cap, a retry code, the head busy): unanswered, so sent again, but no copy of it can
 *  have landed. An All out's next copy is not marked `held` after one (#2656), and a held press's
 *  later refusal reads plainly after only such attempts (#2655 R6a, #2673): flag nothing here that
 *  may have reached the database. */
export function wroteNothingError(): Error {
  return Object.assign(unansweredError(), { wroteNothing: true });
}

export function isWroteNothing(e: unknown): boolean {
  return (e as { wroteNothing?: unknown } | null)?.wroteNothing === true;
}

export function isUnanswered(e: unknown): boolean {
  return (e as { unanswered?: unknown } | null)?.unanswered === true;
}

/** Whether a failed send may still commit: nobody answered it, or its answer was never read
 *  (seqSend.ts `unread`). Its row heard later is then a landing. */
export function isUncertain(e: unknown): boolean {
  return isUnanswered(e) || (e as { unread?: unknown } | null)?.unread === true;
}

/** Whether an RPC's answer means the server did not answer it: status 0 is no response at all. */
export function unansweredStatus(status: number, code?: string): boolean {
  return status === 0 || status >= 502 || code === '57014';
}

/** Who asks a protocol-2 resolve: a page that SENDS (an operator's), or one that only follows (a
 *  renderer's), which gives up on the new road after `timeoutsBeforeAbsent` statement timeouts. */
export type SeqRoadAsker = { sends: true } | { sends: false; timeoutsBeforeAbsent: number };

/** Refusals in a row (`isRefusal`) before a page that sends gives up on the new road: several of
 *  the resolve's backoffs, so a blip passes and a lasting fault still leaves the page working. */
export const REFUSALS_BEFORE_ABSENT = 5;

/** An answered error that counts toward giving up on the new road: not one nobody answered, and not
 *  a sign-in that lapsed (401: the client refreshes it), which says nothing about the server. */
export function isRefusal(status: number, code?: string): boolean {
  return !unansweredStatus(status, code) && status !== 401;
}

/**
 * WHAT ONE FAILED PROTOCOL-2 RESOLVE DECIDES (hostedControl.ts `askSeqRoad`): `absent` puts the
 * page on today's road, by row id, for the rest of its life; `ask-again` decides nothing.
 *
 * Today's road has no per-graphic order: a press abandoned on its way that commits late airs over
 * a later Take, so a page there shows it (`UnorderedSends`) and sends nothing on its own, and no
 * press goes that way before this verdict (hostedControl.ts `roadDecided`). A page
 * that sends goes there at once only on PostgREST's "no such function", and otherwise only after
 * REFUSALS_BEFORE_ABSENT refusals in a row; one transient 500 used to cost it its order for good,
 * without a word (#1697). Never once the road has answered: a page that sends does not change
 * protocol mid-session. A page that only follows loses no order on today's road, so any answer
 * decides there, as do its timeouts (its rule from before #1697, unchanged).
 */
export function seqRoadVerdict(
  status: number,
  code: string | undefined,
  inRow: { timeouts: number; refusals: number },
  asker: SeqRoadAsker,
  answeredBefore: boolean,
): 'absent' | 'ask-again' {
  if (asker.sends) {
    if (answeredBefore) return 'ask-again';
    if (code === 'PGRST202') return 'absent';
    return isRefusal(status, code) && inRow.refusals >= REFUSALS_BEFORE_ABSENT ? 'absent' : 'ask-again';
  }
  if (code === '57014') return inRow.timeouts >= asker.timeoutsBeforeAbsent ? 'absent' : 'ask-again';
  return unansweredStatus(status, code) ? 'ask-again' : 'absent';
}

/**
 * The Error a control RPC's failure is thrown as. A server that did not answer says so in its own
 * words - a gateway's HTML page, PostgREST's schema-cache notice - none of which an operator can
 * act on, so those become UNANSWERED and the console keeps the original. A refusal keeps its
 * message, which is the server's answer.
 */
export function rpcFailure(rpc: string, error: { message: string; code?: string }, status: number): Error {
  if (!unansweredStatus(status, error.code)) return new Error(error.message);
  console.warn(`[control] ${rpc}: ${status} ${error.code ?? ''} ${error.message.slice(0, 200)}`);
  return unansweredError();
}

/**
 * Send, and send again on the schedule above while the server does not answer, the window is
 * open, and no NEWER send has gone out for the same graphics. That last rule keeps order: a Take
 * still being retried when the operator presses Out on its graphic stops trying, because landing
 * after the Out would put the graphic back on air. Each attempt is abandoned at its own deadline
 * (ATTEMPT_TIMEOUT_MS, and never past the window), and `send` is handed the signal that cancels
 * its request then, and the attempt's number (0 first: a later one follows one that did not land).
 * The error thrown is the last attempt's.
 *
 * A HELD press (`held`, #2655 R2) has no window: its deadline is ignored, every attempt is cut at
 * HELD_ATTEMPT_MS, and after the listed delays it is sent again every RESEND_EVERY_MS, or
 * BUSY_RESEND_MS after a busy head in its first BUSY_FAST_MS (#2671 R2a).
 * `stop` ends any press at once, an attempt in flight or a wait between two: its reason is the
 * error thrown (`stoppedError`, or the last attempt's for a press a later one replaced).
 */
export async function sendWithResend(
  send: (signal: AbortSignal, attempt: number) => Promise<void>,
  opts: {
    /** Epoch ms after which no attempt starts or runs on: the press plus RESEND_WINDOW_MS. */
    deadline: number;
    stillNewest: () => boolean;
    /** Sent until it lands (#2655): no deadline, the long schedule above. */
    held?: boolean;
    /** Epoch ms of the press, when it was made before this call (a press that waited in its lane):
     *  a busy head is followed fast only while the PRESS is under BUSY_FAST_MS old (R2a). */
    pressedAt?: number;
    /** Aborted: no further attempt, and the one in flight is abandoned now. */
    stop?: AbortSignal;
    /** Aborted: no further attempt, and a wait between two ends now, but the attempt in flight
     *  still gets its answer (its own row was heard: the answer says what it skipped). */
    settled?: AbortSignal;
    /** Waited for before every attempt (#4830 L4): it aborts `stop` when no attempt may leave. */
    ready?: () => Promise<void>;
    /** Aborted once: a wait between two attempts at that moment ends now (#4830 L5). */
    goNow?: AbortSignal;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    /** Calls `fire` after `ms` unless the returned cancel is called first. */
    timer?: (ms: number, fire: () => void) => () => void;
  },
): Promise<void> {
  const now = opts.now ?? Date.now;
  const timer = opts.timer ?? ((ms: number, fire: () => void) => {
    const id = setTimeout(fire, ms);
    return () => clearTimeout(id);
  });
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => timer(ms, resolve)));
  const stop = opts.stop;
  // A copy per press: one stop ends many presses, and each writes what it carried onto its error
  // (hostedControl.ts), so a shared reason would hand one press's ids to another.
  const stopped = (last: unknown) =>
    stop?.reason instanceof Error ? Object.assign(new Error(stop.reason.message), stop.reason) : last ?? stoppedError();
  let last: unknown = null;
  const pressedAt = opts.pressedAt ?? now();
  for (let attempt = 0; ; attempt += 1) {
    beforeAttempt();
    if (stop?.aborted) throw stopped(last);
    if (opts.ready) {
      await abortable(abortable(opts.ready(), stop), opts.settled);
      if (stop?.aborted) throw stopped(last);
      if (opts.settled?.aborted) throw last ?? opts.settled.reason ?? unansweredError();
    }
    const ms = opts.held ? HELD_ATTEMPT_MS : Math.min(ATTEMPT_TIMEOUT_MS, opts.deadline - now());
    try {
      await attemptWithin((signal) => send(signal, attempt), ms, timer, stop);
      return;
    } catch (e) {
      last = e;
      if (stop?.aborted) throw stopped(e);
      const wait = opts.held && isHeadBusy(e) && now() - pressedAt < BUSY_FAST_MS
        ? BUSY_RESEND_MS
        : RESEND_DELAYS_MS[attempt] ?? (opts.held ? RESEND_EVERY_MS : undefined);
      if (!isUnanswered(e) || wait === undefined) throw e;
      if (!opts.held && now() + wait + MIN_ATTEMPT_MS > opts.deadline) throw e;
      if (!opts.stillNewest() || opts.settled?.aborted) throw e;
      const pause = opts.goNow && !opts.goNow.aborted ? abortable(sleep(wait), opts.goNow) : sleep(wait);
      await abortable(abortable(pause, stop), opts.settled);
      if (stop?.aborted) throw stopped(e);
      if (opts.settled?.aborted) throw e;
      if (!opts.stillNewest()) throw e;
    }
  }
}

/** `wait`, or as soon as `stop` aborts, whichever is first. */
export function abortable(wait: Promise<void>, stop?: AbortSignal): Promise<void> {
  if (!stop) return wait;
  return new Promise<void>((resolve) => {
    if (stop.aborted) return resolve();
    const done = () => {
      stop.removeEventListener('abort', done);
      resolve();
    };
    stop.addEventListener('abort', done);
    void wait.then(done);
  });
}

/** One attempt, abandoned after `ms` or when `stop` aborts: its request is cancelled and whatever
 *  it answers later is ignored, so a transport that never answers (or ignores the signal) still
 *  ends the attempt. */
function attemptWithin(
  send: (signal: AbortSignal) => Promise<void>,
  ms: number,
  timer: (ms: number, fire: () => void) => () => void,
  stop?: AbortSignal,
): Promise<void> {
  const controller = new AbortController();
  let cancel = () => {};
  let unlisten = () => {};
  const expired = new Promise<never>((_, reject) => {
    const end = () => {
      controller.abort();
      reject(unansweredError());
    };
    cancel = timer(Math.max(0, ms), end);
    if (stop) {
      stop.addEventListener('abort', end);
      unlisten = () => stop.removeEventListener('abort', end);
    }
  });
  return Promise.race([send(controller.signal), expired]).finally(() => {
    cancel();
    unlisten();
  });
}

/**
 * WHAT A SURFACE STILL OWES THE SCREENS after sends failed, so the notice saying so comes down
 * when, and only when, every graphic it was about has since been sent and landed.
 *
 * A later send landing is not by itself the all-clear. A Take of ANOTHER graphic landing says
 * nothing about the one that failed, which is still on this monitor and on no other screen, and
 * taking the notice down then would hide exactly that. So each failure is remembered with the
 * graphics it carried, and the notices are released together once none of them is owed.
 *
 * A FAILED SEND CAN STILL LAND (ATTEMPT_TIMEOUT_MS above, WHAT THIS CANNOT DO): both attempts
 * abandoned on a slow link, and the server committed one anyway. Its row then comes back to this
 * page carrying the ids the press minted, and that settles the graphic as surely as an answer
 * would (`heard`). Seen on hosted staging (#917): without it the notice said "on this monitor
 * only" for a Take that was on air. Only the NEWEST failure of a graphic is owed by its ids, so
 * an older failed press landing late never clears a later one that is still owed.
 */
interface SendDebts {
  /** A send carrying these items failed. Each item's `msg.oid`, when it has one, is how its row
   *  is recognised if it commits after all. `nothingHere`: it is certain that nothing of it is on
   *  air, and PROGRAM shows nothing of it: its notice stays up as any other, and nothing is owed (#5062).
   *  `refused`: it is known not to have landed (the server said no, or it was never sent), though
   *  this monitor shows it (#5078). */
  failed(items: readonly { graphic: string; msg?: unknown }[], notice: string, order?: number, nothingHere?: boolean, refused?: boolean): void;
  /** A send carrying these items landed. Returns the notice line's next state: cleared if it
   *  still shows a failure this settled (on its own, or inside a folder's summary of its cues),
   *  and untouched while anything is still owed or once the line has moved on.
   *  A graphic whose failed send REPLACED it (a `play` or `stop`: a Take, an Out) is settled only
   *  by a landed send that replaces it too: an Update landing after a lost Take leaves the Take
   *  owed (#2655 R7). An item without its command counts as replacing. */
  landed(items: readonly { graphic: string; msg?: unknown }[], order?: number): (shown: string | null) => string | null;
  /** These commands came back from the server (a row, or its broadcast). When one is a failed
   *  send's own, its graphic is settled: the notice line's next state as `landed` returns it, or
   *  null when nothing changed. */
  heard(items: readonly { graphic: string; msg?: unknown }[]): ((shown: string | null) => string | null) | null;
  /** How many graphics are still owed: a failed send of theirs that nothing has settled yet. */
  owed(): number;
  /** The graphics of which a Take is owed: PROGRAM shows it and no mark says that it is up, but it may
   *  be, so its Out is offered. One that is known not to have landed (`refused`) counts too: its Out
   *  clears this monitor. */
  owedTakes(): OwedTakes;
  /** Whether a later press of this page that REPLACES the graphic already landed on every graphic
   *  this failure carries (or its own row came back): then it is paid, and ends quietly (#2655
   *  R7). A later press that only modified a graphic does not silence it. */
  replacedSince(items: readonly { graphic: string; msg?: unknown }[], order: number): boolean;
}

/** commandRoads.ts `oidOf`, restated so that this file does not import the roads. */
const oidIn = (msg: unknown): string | null => {
  const oid = (msg as { oid?: unknown } | null | undefined)?.oid;
  return typeof oid === 'string' && oid.length > 0 ? oid : null;
};

/** Whether this command replaces its graphic's state rather than modifying it (#2655 R7): a Take's
 *  `play` or an Out's `stop`. Restated from seqSend.ts `REPLACING`, so that this file does not import the sender. */
const replacing = (msg: unknown): boolean => {
  const t = (msg as { t?: unknown } | null | undefined)?.t;
  return t === 'play' || t === 'stop';
};

/** By graphic: the cue of its newest owed Take ('' when it named none), one that may be up before one
 *  known not to have landed, `refused`. */
export type OwedTakes = Record<string, { cue: string; refused: boolean }>;

export function createSendDebts(): SendDebts {
  /**
   * ONE RULE, FACTS IN ANY ORDER (#2655, the Repeated-family reassessment). Every fact about a
   * send carries its press order: it failed (with these ids), it landed by its answer, its own row
   * was heard. Per graphic, a failure of order o is owed unless its own row was heard, or a landing
   * of a LATER press of this page is known that replaces the graphic (or, for a failure that only
   * modified it, any later landing of it). A slow spell delivers these facts in any order (an Out
   * lands while the Take before it is still ending; an older press fails after a newer one), so
   * nothing here depends on which call came first.
   */
  type Debt = { order: number; replaced: boolean; plays: boolean; cue: string; oids: Set<string>; paid: boolean; nothingHere: boolean; refused: boolean };
  const debts = new Map<string, Debt[]>();
  /** Per graphic, the latest order of a landing that replaced it, and of any landing of it. */
  const replacedAt = new Map<string, number>();
  const touchedAt = new Map<string, number>();
  /** Ids heard back before their failure was booked (bounded, oldest first out). */
  const heardIds = new Set<string>();
  let notices: string[] = [];
  /** A call with no order is ordered by when it is made (tests, and any caller that has none). */
  let calls = 0;
  const orderOf = (order: number | undefined) => {
    calls += 1;
    return order ?? calls;
  };
  const stillOwed = (graphic: string, d: Debt): boolean =>
    !d.paid && !((replacedAt.get(graphic) ?? -Infinity) > d.order) && !(!d.replaced && (touchedAt.get(graphic) ?? -Infinity) > d.order);
  const owedOn = (graphic: string, counts: (d: Debt) => boolean = () => true): boolean =>
    (debts.get(graphic) ?? []).some((d) => counts(d) && stillOwed(graphic, d));
  const owedGraphics = () => [...debts.keys()].filter((graphic) => owedOn(graphic));
  /** A graphic owed nothing now can only be owed again by a new failure: landings and rows only pay. */
  const prune = () => {
    for (const graphic of [...debts.keys()]) if (!owedOn(graphic)) debts.delete(graphic);
  };
  const landing = (graphic: string, order: number, replaces: boolean) => {
    touchedAt.set(graphic, Math.max(touchedAt.get(graphic) ?? -Infinity, order));
    if (replaces) replacedAt.set(graphic, Math.max(replacedAt.get(graphic) ?? -Infinity, order));
  };
  const unchanged = (shown: string | null) => shown;
  const settle = () => {
    prune();
    if (debts.size > 0 || notices.length === 0) return unchanged;
    const settled = notices;
    notices = [];
    return (shown: string | null) => (shown !== null && settled.some((s) => shown.includes(s)) ? null : shown);
  };
  return {
    failed(items, notice, order, nothingHere = false, refused = false) {
      const at = orderOf(order);
      const newest = new Map<string, Debt>();
      for (const item of items) {
        const debt = newest.get(item.graphic) ?? { order: at, replaced: false, plays: false, cue: '', oids: new Set<string>(), paid: false, nothingHere, refused };
        const oid = oidIn(item.msg);
        if (oid) debt.oids.add(oid);
        if (replacing(item.msg)) debt.replaced = true;
        const msg = item.msg as { t?: unknown; cue?: unknown } | null | undefined;
        if (msg?.t === 'play') debt.plays = true;
        if (msg?.t === 'cue' && typeof msg.cue === 'string') debt.cue = msg.cue;
        newest.set(item.graphic, debt);
      }
      for (const [graphic, debt] of newest) {
        // Its own row may already have come back: then it landed, at its own order.
        if ([...debt.oids].some((oid) => heardIds.has(oid))) {
          debt.paid = true;
          landing(graphic, debt.order, debt.replaced);
        }
        debts.set(graphic, [...(debts.get(graphic) ?? []), debt]);
      }
      notices.push(notice);
      prune();
    },
    landed(items, order) {
      const at = orderOf(order);
      const replaces = new Set(items.filter((item) => !('msg' in item) || replacing(item.msg)).map((item) => item.graphic));
      for (const graphic of new Set(items.map((item) => item.graphic))) landing(graphic, at, replaces.has(graphic));
      return settle();
    },
    heard(items) {
      const before = owedGraphics().length;
      for (const item of items) {
        const oid = oidIn(item.msg);
        if (!oid) continue;
        heardIds.add(oid);
        if (heardIds.size > 2048) heardIds.delete(heardIds.values().next().value as string);
        for (const debt of debts.get(item.graphic) ?? []) {
          if (debt.paid || !debt.oids.has(oid)) continue;
          debt.paid = true;
          landing(item.graphic, debt.order, debt.replaced);
        }
      }
      return owedGraphics().length < before ? settle() : null;
    },
    owed: () => [...debts.keys()].filter((graphic) => owedOn(graphic, (d) => !d.nothingHere)).length,
    owedTakes() {
      const takes: OwedTakes = {};
      for (const [graphic, all] of debts) {
        const owed = all.filter((d) => d.plays && !d.nothingHere && stillOwed(graphic, d));
        const unknown = owed.filter((d) => !d.refused);
        const of = unknown.length > 0 ? unknown : owed;
        if (of.length > 0) takes[graphic] = { cue: of.reduce((a, b) => (b.order >= a.order ? b : a)).cue, refused: unknown.length === 0 };
      }
      return takes;
    },
    replacedSince(items, order) {
      return items.length > 0 && [...new Set(items.map((item) => item.graphic))].every((graphic) => {
        const mine = items.filter((item) => item.graphic === graphic);
        return mine.some((item) => heardIds.has(oidIn(item.msg) ?? '')) || (replacedAt.get(graphic) ?? -Infinity) > order;
      });
    },
  };
}

/** Why a bound press call did not land (#2617, productionDataApi.ts `adjustProductionDataBySlug`).
 *  `retry`: nothing was recorded, send it again. `refused`: the server answered no to the whole
 *  call. `missing`: a database without migration 0125. */
export type BoundPressFailure = Error & { press: 'retry' | 'refused' | 'missing' };

/** Errors the server answers when the call wrote nothing and may simply be sent again: a statement,
 *  lock or connection timeout, the command budget, a serialization retry. */
const RESEND_CODES = new Set(['57014', '55P03', '23514', '40001', '40P01', '53300', '08006', '08001', 'PGRST000', 'PGRST001', 'PGRST002', 'PGRST003']);

export function boundPressFailure(error: { message: string; code?: string } | null, status: number): BoundPressFailure {
  const code = error?.code;
  // By code first: PostgREST answers a refusal (42501) with 401 to a signed-out caller, so a 401
  // goes again only for a lapsed sign-in, which the client refreshes. A gateway's timeout (408) or
  // rate limit (429) recorded nothing, so it goes again too.
  const press: BoundPressFailure['press'] =
    code === 'PGRST202' ? 'missing'
    : code !== undefined && RESEND_CODES.has(code) ? 'retry'
    : code === '42501' || code === '22023' || code === 'P0001' ? 'refused'
    : status === 0 || status >= 500 || status === 401 || status === 408 || status === 429 ? 'retry'
    : 'refused';
  return Object.assign(new Error(error?.message ?? `Request failed (${status})`), { press });
}

/** What became of an output's report (`controlOutputReportSeq`, #5338): `busy`, the database
 *  answered that it cannot take it now; `unanswered`, nothing is known, or a gateway answered for
 *  it; `refused`, it will not take it later either. */
export type ReportAnswer = 'stored' | 'busy' | 'unanswered' | 'refused';
export function reportAnswer(error: { message: string; code?: string } | null, status: number): ReportAnswer {
  if (!error) return 'stored';
  if (boundPressFailure(error, status).press !== 'retry') return 'refused';
  // Five characters is a SQLSTATE, the database's own word.
  return /^[0-9A-Z]{5}$/.test(error.code ?? '') ? 'busy' : 'unanswered';
}

