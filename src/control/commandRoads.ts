// THE TWO ROADS A PUBLISHED VERB TRAVELS, and the id that stops it arriving twice.
//
// Measured on 2026-09-10 (https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/playout-lag-when-working-the-queue.md): a published Take
// paints in 515 ms and Out in 397 ms, against 30 ms for the same production unpublished in the
// same browser a minute later. The RPC is the smaller half - 220 to 350 ms of every published
// verb is the Realtime fan-out of the inserted row, which `postgres_changes` delivers bimodally
// at about 130 ms or about 600 ms. A `broadcast` on the same backend never showed that slow mode.
//
// Re-measured the same day on the road that shipped (16 takes and 16 outs, read from a second
// client that is signed OUT, as every renderer is): the broadcast reaches another surface in a
// median of 87 ms against the durable row's 131-136, and - the number that matters - its worst
// press was 215 ms where the row's was 645, with the row bimodal in every run and the broadcast
// never once. So the fast road is not mainly FASTER, it is RELIABLE: what it removes is the
// half-second an operator remembers.
//
// So a verb now leaves the press on BOTH roads at once:
//
//   the FAST road   a Realtime broadcast on the production's own PRIVATE command topic, emitted
//                   by `control_send_many` itself and applied by every following surface the
//                   moment it lands. The sender applies its own items straight away and does not
//                   wait for anything.
//   the SLOW road   the `control_send_many` insert exactly as before - the durable, ordered truth
//                   that recovery, the tail and a late-joining renderer read. Nothing is removed.
//
// The two are written in ONE TRANSACTION (migration 0056), so they carry the same commands with
// the same authority and a verb that fails to log is a verb that never aired.
//
// The log keeps being the thing that is RIGHT; the broadcast is the thing that is FAST. That is
// what fixes AIR as well as the operator's own monitor: the output renderer never sent anything
// to be optimistic about, so no amount of local applying on the dashboard could have reached it.
//
// ── WHY THE ID IS MINTED HERE, ON THE CLIENT ───────────────────────────────────────────────────
//
// Both roads carry the same command, so every consumer has to apply it EXACTLY ONCE. That is not
// a detail: **a duplicate `play` leaves no trace on screen**. It re-runs an animation and settles
// on exactly the picture that was already there, so a doubled entrance is pixel-identical to a
// single one and can only be caught by a count (`data-plays`, and
// e2e/configured/playout-both-roads.spec.ts over it).
//
// IT CANNOT BE RECONCILED ON THE ID THE SERVER MINTED. The obvious design - have the RPC return
// its inserted ids and have the follower skip them - loses a race that was measured: the Realtime
// row can arrive BEFORE the RPC that created it answers, reaching a follower whose skip-set is
// still empty. Any skip-set has to exist before the send does, which means the id has to.
//
// So the command carries its own. `control_events.msg` is `jsonb` and `control_send_many`
// validates only `t` and `graphic` before inserting `msg` verbatim, so an extra key rides along
// with no migration and comes back on the row. Every consumer keeps a small set of applied `oid`s
// and applies each one once, whichever road brought it first. That is SYMMETRIC - it does not
// care which road wins - and it degrades to exactly today's behaviour when the broadcast is lost,
// because the durable row still comes.
//
// A message with NO `oid` is always applied. Rows written by the server (the production data API
// appends its own), meta rows, and anything a client from before this change wrote have no id to
// reconcile on, and the honest default for "I cannot tell" is the behaviour that was there first.

/** The command channel's broadcast event name. One event, one shape: `{ items }`. */
export const COMMAND_EVENT = 'cmd';

/**
 * THE PRIVATE TOPIC A PRODUCTION'S COMMANDS TRAVEL ON, and why it is a separate channel from the
 * `log-<show id>` one the log follower joins.
 *
 * Realtime resolves access to a PRIVATE topic through RLS on `realtime.messages` (migration
 * 0056): anon and authenticated may read `cmd-<uuid>`, and nobody but the database may write one,
 * because no insert policy exists. That is the whole boundary. It replaces the posture the first
 * version of this road shipped with - a public topic, isolated only by its address - which was a
 * hole rather than an isolation, because the show id is reachable from the READ-ONLY output
 * capability (`control_output_by_slug` answers it, and a renderer needs it), so a link that could
 * only render could push a `play` onto every screen in the building.
 *
 * SEPARATE FROM `log-<show id>` on purpose. That channel carries the durable road, which must
 * never depend on this topic's policy: if the command join were ever refused, a shared channel
 * would take the log down with it. Two channels on one socket cost one extra join at page load
 * and nothing per verb.
 */
export function commandTopic(showId: string): string {
  return `cmd-${showId}`;
}

/**
 * THE PRIVATE TOPIC THE DURABLE LOG IS DELIVERED ON (migration 0064): every row inserted into
 * `control_events` is broadcast here by the database, as `{ id, graphic, msg, created_at }` under
 * the `row` event. It is the log's only live road.
 *
 * It exists so the log need not be publicly readable. Followers used to receive rows through
 * `postgres_changes` on `control-<show id>`, which only delivers what the subscriber's RLS can
 * SELECT - and the only SELECT a signed-out renderer had was the blanket one that also let
 * anybody list every production's log. This topic carries the same rows with the same reach as
 * the command topic (a holder of the show id), so migration 0066 replaced the blanket read with
 * an owner-and-team one and followers stopped joining `postgres_changes`.
 */
export function logTopic(showId: string): string {
  return `log-${showId}`;
}

/** The log topic's broadcast event name. */
export const LOG_ROW_EVENT = 'row';

/**
 * THE PRIVATE TOPIC THE NUMBERED LOG IS DELIVERED ON (protocol 2, migrations 0070 and 0071): one
 * `batch` frame per inserting statement, carrying that statement's rows with their per-production
 * `seq`, the head's epoch, and the summary of every graphic it touched (src/control/seqFollow.ts).
 * Readable by a holder of the show id (0070's policy, the reach `log-` and `cmd-` have), written by
 * the database only.
 *
 * ITS OWN TOPIC, never Presence's `live-<show>` (docs/work-specs/playout-runtime-reliability/
 * step-2-design.md D-s): Realtime closes a channel that exceeds its Presence rate limit, and on
 * protocol 2 this is a renderer's only road for commands. Measured on the preview branch with the
 * two sharing one channel: it closed 25 to 27 s after opening, and a third of the Takes pressed
 * before it joined again never played.
 */
export function seqTopic(showId: string): string {
  return `seq-${showId}`;
}

/** The numbered topic's broadcast event name. */
export const SEQ_BATCH_EVENT = 'batch';

/** The numbered topic's other event: `{epoch, seq}`, where the head stands, sent by the database a
 *  few seconds after a write (migration 0109), so a frame lost with no later row still shows as a
 *  gap (seqFollow.ts `announce`). A follower that does not know it hears nothing. */
export const SEQ_HEAD_EVENT = 'head';

/**
 * HOW MANY APPLIED IDS A SURFACE REMEMBERS.
 *
 * It has to outlive the slow road's slow mode and it has to be bounded, because a long show is
 * thousands of commands. 400 is the arithmetic rather than a round number: the log caps a
 * production at 50 commands per 5 seconds and 100 more that are Outs (migration 0207), so 400
 * commands cannot be written in under 10 SECONDS however hard the production is driven - and the
 * gap this set has to bridge is the fan-out's slow mode, measured at about 650 ms. An order of
 * magnitude of headroom, in a set that costs a few kilobytes at its ceiling.
 */
const REMEMBERED = 400;

/** Mint an id for one command. Uniqueness is the only requirement, so `randomUUID` where it
 *  exists and a counter beside `Math.random` where it does not (older CasparCG CEF builds). */
let minted = 0;
export function mintOid(): string {
  minted += 1;
  const rnd = globalThis.crypto?.randomUUID?.();
  return rnd ?? `${Date.now().toString(36)}-${minted}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Put a freshly minted id on one command. */
export function withOid<M extends object>(msg: M): M & { oid: string } {
  return { ...msg, oid: mintOid() };
}

/** The id a command carries, or null when it carries none. */
export function oidOf(msg: unknown): string | null {
  const oid = (msg as { oid?: unknown } | null)?.oid;
  return typeof oid === 'string' && oid.length > 0 ? oid : null;
}

/**
 * READ A BROADCAST FRAME, or refuse it.
 *
 * A frame is checked the way any other input from the wire is: an array of `{graphic, msg}` where
 * `graphic` is a non-empty string and `msg` is an object naming a command in `t`. Anything else is
 * dropped in silence - a malformed frame must cost a following surface nothing, and it certainly
 * must not reach a stage.
 *
 * This is a SHAPE check and not an authorisation one, and it no longer has to be: the only writer
 * on this topic is `control_send_many`, which the sender reaches by holding the CONTROL slug
 * (migration 0056). What arrives here has already passed the same check the durable row passed.
 * The shape check stays anyway, because a stage is the last place to discover that an assumption
 * about the wire was wrong.
 */
export function readCommandFrame<M>(payload: unknown): { graphic: string; msg: M }[] | null {
  const items = (payload as { items?: unknown } | null)?.items;
  if (!Array.isArray(items) || items.length === 0 || items.length > 64) return null;
  const read: { graphic: string; msg: M }[] = [];
  for (const item of items) {
    const graphic = (item as { graphic?: unknown } | null)?.graphic;
    const msg = (item as { msg?: unknown } | null)?.msg;
    if (typeof graphic !== 'string' || graphic.length === 0) return null;
    if (!msg || typeof msg !== 'object' || typeof (msg as { t?: unknown }).t !== 'string') return null;
    read.push({ graphic, msg: msg as M });
  }
  return read;
}

/** One surface's memory of what it has already applied. */
export interface AppliedOnce {
  /**
   * Offer a command. True means APPLY IT - this surface has not seen it on either road. False
   * means it is the echo of one already applied, and applying it again would double an entrance.
   * A command with no id is always applied.
   */
  claim(msg: unknown): boolean;
  /** Whether this command's id is remembered, without remembering it. */
  has(msg: unknown): boolean;
  /** How many ids are remembered. For tests and for reasoning about the bound. */
  readonly size: number;
}

export function createAppliedOnce(): AppliedOnce {
  // Insertion-ordered, so evicting the oldest is reading the first key. A plain Set would do the
  // same; a Map keeps the door open for a value later without changing any call site.
  const seen = new Map<string, true>();
  return {
    claim(msg: unknown): boolean {
      const oid = oidOf(msg);
      if (oid === null) return true;
      if (seen.has(oid)) return false;
      seen.set(oid, true);
      if (seen.size > REMEMBERED) {
        const oldest = seen.keys().next();
        if (!oldest.done) seen.delete(oldest.value);
      }
      return true;
    },
    has(msg: unknown): boolean {
      const oid = oidOf(msg);
      return oid !== null && seen.has(oid);
    },
    get size() {
      return seen.size;
    },
  };
}

// ── A PAGE THAT BOOTS HOLDS ITS OWN FAST ROAD (#3140) ──────────────────────────────────────────
//
// From a reloaded page's resolve answer until its follow has read the log after it, the follow will
// replay rows older than anything this page presses now, another screen's included. A press applied
// here at once would have them land over it on this page's monitor, and its own echo, already
// claimed, could not put it right. So the boot holds the fast road for its production
// (./sessionWire.ts), as `recovering` does during a follow's walk (./hostedControl.ts): the press
// takes the durable road, and once its row has landed the boot reads the rows after the resolve into
// the page, in log order, its own last. A rejoin on the id road holds it the same way until its walk
// has levelled (#3292); its follow is live, so its `landed` reads nothing. Kept here rather than in hostedControl.ts so a Node test
// drives the same registry the send reads.

/** One hold: told when a press it held landed, and, for a boot, how to read the commands of the
 *  rows after the resolve (`heldRowsHave`). */
interface Hold {
  landed: () => void;
  rows?: () => Promise<readonly unknown[]>;
}
/** Per production, each boot's hold. */
const bootHolds = new Map<string, Set<Hold>>();

/** Hold this production's fast road; `landed` is told each time a press it held has landed, and
 *  `rows`, where given, reads the commands of the rows after the resolve. The returned release can
 *  be called any number of times. */
export function holdFastRoad(showId: string, landed: () => void, rows?: () => Promise<readonly unknown[]>): () => void {
  const hold: Hold = { landed, ...(rows ? { rows } : {}) };
  const holds = bootHolds.get(showId) ?? new Set();
  holds.add(hold);
  bootHolds.set(showId, holds);
  return () => {
    holds.delete(hold);
    if (holds.size === 0 && bootHolds.get(showId) === holds) bootHolds.delete(showId);
  };
}

/** Whether a booting page holds this production's fast road, or a page whose log channel joined
 *  again and has not yet read what it missed (./sessionWire.ts, #3292). */
export function fastRoadHeld(showId: string): boolean {
  return bootHolds.has(showId);
}

/**
 * A RESTARTED WIRE'S PRESS WAITS FOR ITS RESOLVE (#3181). A fresh page's press waits for the
 * resolve because its road is not known yet (./hostedControl.ts `roadDecided`), so it leaves after
 * the answer, held as above, and its row lands after the head. A wire started again on the same
 * page (unpublish and publish again, a switch back) keeps its slug's road from before, so without
 * this its press would leave before the answer and ride the fast road, and the follow's replay of
 * another screen's older row on that graphic would land over it here. Per control slug, while a
 * wire's resolve is out.
 */
const resolvesOut = new Map<string, number>();
/** Per control slug, who waits for its resolves to be over. */
const resolveWaiters = new Map<string, Set<() => void>>();

/** A wire's resolve for this control slug is out; the returned call (any number of times) says it
 *  answered or ended. */
export function resolveOut(slug: string): () => void {
  resolvesOut.set(slug, (resolvesOut.get(slug) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (resolvesOut.get(slug) ?? 1) - 1;
    if (left > 0) {
      resolvesOut.set(slug, left);
      return;
    }
    resolvesOut.delete(slug);
    const waiting = resolveWaiters.get(slug);
    resolveWaiters.delete(slug);
    for (const wake of waiting ?? []) wake();
  };
}

/** Once no wire's resolve for this slug is out, or after `ms`, whichever is first. */
export function resolvedOrAfter(slug: string, ms: number): Promise<void> {
  if (!resolvesOut.has(slug)) return new Promise((resolve) => setTimeout(resolve, ms));
  return new Promise((resolve) => {
    const waiting = resolveWaiters.get(slug) ?? new Set();
    resolveWaiters.set(slug, waiting);
    const wake = () => {
      clearTimeout(timer);
      waiting.delete(wake);
      resolve();
    };
    const timer = setTimeout(wake, ms);
    waiting.add(wake);
  });
}

/** Whether a wire's resolve for this control slug is out. */
export function resolving(slug: string): boolean {
  return resolvesOut.has(slug);
}

/**
 * A PRESS THE HOLD KEPT OFF THE FAST ROAD WAS ABANDONED UNANSWERED (#3182): every attempt gave up,
 * and the server may have committed one all the same. Before its follow has caught up nothing
 * hears that row in time, so the boots read the rows after the resolve, and this answers whether
 * one of them is the press's (`mine`). The read only looks: once a row is found the press counts
 * as landed (`heldPressLanded`), which reads the rows into the page in order, as for any landed
 * press. Bounded by `ms`: a read still out then counts as not found, and the follow's replay
 * settles the press later (./failedSends.ts).
 */
export function heldRowsHave(showId: string, mine: (msg: unknown) => boolean, ms: number): Promise<boolean> {
  const reads = [...(bootHolds.get(showId) ?? [])].flatMap((hold) => (hold.rows ? [hold.rows] : []));
  if (reads.length === 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    let left = reads.length;
    const timer = setTimeout(() => resolve(false), ms);
    const done = (found: boolean) => {
      left -= 1;
      if (found || left === 0) {
        clearTimeout(timer);
        resolve(found);
      }
    };
    for (const read of reads) {
      try {
        read().then(
          (msgs) => done(msgs.some(mine)),
          () => done(false),
        );
      } catch {
        done(false);
      }
    }
  });
}

/** A press the hold kept off the fast road has landed: its row exists. */
export function heldPressLanded(showId: string): void {
  for (const hold of [...(bootHolds.get(showId) ?? [])]) {
    // A landed press stays landed whatever its read does.
    try {
      hold.landed();
    } catch {
      /* the follow's replay still brings the row */
    }
  }
}
