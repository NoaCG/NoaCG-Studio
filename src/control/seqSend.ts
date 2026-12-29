/**
 * THE SEND THAT KNOWS WHAT IT IS REPLACING (protocol 2, `control_send_seq`, migration 0071).
 *
 * Measured (docs/PLAYOUT_ISOLATION_RESEARCH.md §5.3, §5.6): a Take held 6 s on its way to the
 * database aired after the Out pressed 1.5 s behind it, and four presses waiting on a lock aired in
 * whatever order the lock released them, so air ended on the wrong press. Nothing on the server
 * could tell a stale press from a new one. Now every press says who pressed it and what it saw:
 *
 *   id     one uuid per page load, held in memory only. Persisting it (sessionStorage copies into a
 *          duplicated tab) would make two pages one sender, and a reload restarting the press
 *          count under a kept id would answer new presses as "already applied".
 *   press  one number per RPC payload, strictly increasing on this page, reused only by that
 *          payload's own resends. A resend of a press that applied is answered as applied.
 *   base   per graphic, the revision this page had seen WHEN THE OPERATOR PRESSED (the resolve,
 *          frames, its own answers). A press is refused as `stale` when another screen changed
 *          that graphic since; not when the only changes since were this page's own earlier
 *          presses (the chain), which the page has by definition "seen".
 *   epoch  the head's epoch: a republished production is a new log, and a press made against the
 *          old one knows nothing current.
 *
 * Plain functions over plain data, importing nothing, so scripts/seq-send.test.mjs runs them in
 * Node. The wiring is `sendControlVerb` in hostedControl.ts.
 */

import type { HeadSummary } from './seqFollow';

/** What a page knows about one production's head, per slug. */
export interface SeqSession {
  /** The epoch the page follows; null until the production has a head. */
  epoch: string | null;
  /** Per graphic, the highest revision this page has seen in that epoch. */
  revs: Map<string, number>;
  /** Per graphic, whether the head at that revision says it is on: what All out clears whatever
   *  this page's own list believes (playout-workflow-simplification D11). */
  on: Map<string, boolean>;
  /** Per graphic, the page and press the head at that revision names as its last. */
  last: Map<string, { by?: string; press?: number }>;
}

export function createSeqSession(epoch: string | null, graphics: Record<string, HeadSummary> | null | undefined): SeqSession {
  const session: SeqSession = { epoch, revs: new Map(), on: new Map(), last: new Map() };
  learnHead(session, epoch, graphics);
  return session;
}

/**
 * Learn from a resolve, a frame or an answer. Within one epoch revisions only grow, so a frame
 * that arrives after a newer answer cannot pull a revision back; a new epoch starts over.
 */
export function learnHead(
  session: SeqSession,
  epoch: string | null,
  graphics: Record<string, HeadSummary> | null | undefined,
): void {
  if (epoch !== session.epoch) {
    // A head that did not exist yet (null) becoming known is the same log's first number, not a
    // new log: keep what was learned. Anything else is a republish.
    if (session.epoch !== null) {
      session.revs.clear();
      session.on.clear();
      session.last.clear();
    }
    session.epoch = epoch;
  }
  for (const [graphic, summary] of Object.entries(graphics ?? {})) {
    const rev = summary?.rev;
    const known = session.revs.get(graphic) ?? 0;
    const fresh = typeof rev === 'number' && Number.isFinite(rev) && rev > known;
    if (fresh) {
      session.revs.set(graphic, rev);
      session.last.set(graphic, { by: summary.by, press: summary.press });
    }
    // `on` belongs to the revision it came with: an older summary never overwrites a newer one.
    if (typeof summary?.on === 'boolean' && (fresh || rev === known || rev === undefined)) session.on.set(graphic, summary.on);
  }
}

/** Whether another page changed `graphic` after `press` was made, as the server judges it (0071 step
 *  6): moved past the revision the press saw, and not by an earlier press of its own page, whose row
 *  may be heard only now (#5089). */
export function movedSince(session: SeqSession, graphic: string, press: Pick<SenderBody, 'id' | 'press' | 'base'>): boolean {
  if ((session.revs.get(graphic) ?? 0) <= (press.base[graphic] ?? 0)) return false;
  const last = session.last.get(graphic);
  return !(last?.by === press.id && (last.press ?? 0) < press.press);
}

/** The `p_sender` body for one payload, read at press time. */
export interface SenderBody {
  id: string;
  press: number;
  epoch: string | null;
  base: Record<string, number>;
  all_out?: true;
  /** An All out this page sends until it lands (#2656): the server refuses it across a republish. */
  held?: true;
}

export function senderBody(session: SeqSession, id: string, press: number, graphics: readonly string[], allOut: boolean): SenderBody {
  const base: Record<string, number> = {};
  for (const graphic of graphics) base[graphic] = session.revs.get(graphic) ?? 0;
  return { id, press, epoch: session.epoch, base, ...(allOut ? { all_out: true as const } : {}) };
}

/** The commands that count in a graphic's revision on the server (0071 `control_head_effect`). */
const REVISION = new Set(['update', 'play', 'stop', 'next', 'step', 'event', 'snap']);
/** The commands that REPLACE a graphic's state rather than modify it (#2655 R7). */
const REPLACING = new Set(['play', 'stop']);

type PressItem = { graphic: string; msg: { t: string } };

/**
 * WHETHER A PRESS IS SENT UNTIL IT LANDS (#2655 R1): on this road, with an epoch, and every
 * graphic it touches carrying a revision command. Only then can no copy of it ever insert its rows
 * twice (fix-2655.md, R4's proof): a later copy finds every graphic either as this press left it
 * (a duplicate), or moved on past the base it carries (stale), or pressed again by this page
 * (skipped). A cue moves no revision, and a press with no epoch is not refused across a republish,
 * so neither is held.
 *
 * All out is never refused as stale, so it is held only on a server that answers a copy of it as a
 * duplicate once its page's panic mark covers it (`allOutOnce`, migration 0130, #2656; the resolve
 * says it too from 0131, #2905); until a page has heard that, All out keeps the 4 s window.
 */
export function heldPress(items: readonly PressItem[], epoch: string | null, allOut: boolean, allOutOnce = false): boolean {
  if ((allOut && !allOutOnce) || !epoch || items.length === 0) return false;
  const revised = new Set(items.filter((item) => REVISION.has(item.msg.t) && !('src' in item.msg)).map((item) => item.graphic));
  return items.every((item) => revised.has(item.graphic));
}

/** Whether a press is made only of Outs: a late press that is dropped never ends one (#4830 L7). */
export function onlyOuts(items: readonly PressItem[]): boolean {
  return items.some((item) => item.msg.t === 'stop') && items.every(({ msg }) => msg.t === 'stop' || (msg.t === 'cue' && !(msg as { cue?: unknown }).cue));
}

/** Whether this press replaces `graphic` (a `play` or a `stop` for it), rather than modifying it. */
export function replacesGraphic(items: readonly PressItem[], graphic: string): boolean {
  return items.some((item) => item.graphic === graphic && REPLACING.has(item.msg.t));
}

/** What `control_send_seq` answered. */
export type SendAnswer = (
  | { ok: true; duplicate: boolean; epoch: string | null; graphics: Record<string, HeadSummary>; skipped: string[] }
  | {
      ok: false;
      refused: 'stale' | 'superseded';
      epoch: string | null;
      graphics: Record<string, HeadSummary>;
      /** The graphics another screen changed (all of them when the epoch did). */
      stale: string[];
      /** The production was published again since this page learned its epoch. */
      epochChanged: boolean;
    }
) & {
  /** The server answers a copy of an All out as a duplicate once its page's panic mark covers it
   *  (migration 0130; the resolve says it too from 0131), so All out may be sent until it lands
   *  (`heldPress`). */
  allOutOnce: boolean;
};

/** Read an answer, or null when it is not one (never trusted blindly: it came over the wire). */
export function readSendAnswer(raw: unknown): SendAnswer | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as {
    ok?: unknown;
    duplicate?: unknown;
    refused?: unknown;
    why?: unknown;
    epoch?: unknown;
    graphics?: unknown;
    skipped?: unknown;
    stale?: unknown;
    head?: { graphics?: unknown } | null;
    all_out_once?: unknown;
  };
  const epoch = typeof a.epoch === 'string' ? a.epoch : null;
  const allOutOnce = a.all_out_once === true;
  const summaries = (value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, HeadSummary>) : {};
  const names = (value: unknown) => (Array.isArray(value) ? value.filter((g): g is string => typeof g === 'string') : []);
  if (a.ok === true) {
    return { ok: true, duplicate: a.duplicate === true, epoch, graphics: summaries(a.head?.graphics), skipped: names(a.skipped), allOutOnce };
  }
  if (a.ok === false && (a.refused === 'stale' || a.refused === 'superseded')) {
    return {
      ok: false,
      refused: a.refused,
      epoch,
      graphics: summaries(a.graphics),
      stale: names(a.stale),
      epochChanged: a.why === 'epoch',
      allOutOnce,
    };
  }
  return null;
}

/**
 * WHAT THE OPERATOR READS when another screen changed a graphic after they last saw it: plain
 * words, and what happened to air. Whether this page's own monitor moved anyway (it applies most
 * presses before the round trip) is the page's half of the sentence (`staleSentence`).
 */
export function staleNotice(graphics: readonly string[], epochChanged = false): string {
  if (epochChanged) return 'This production was published again while this page was open, so air did not change.';
  const named = graphics.length === 1 ? graphics[0] : graphics.length === 2 ? `${graphics[0]} and ${graphics[1]}` : 'These graphics';
  const verb = graphics.length === 1 ? 'was' : 'were';
  return `${named} ${verb} changed from another screen, so air did not change.`;
}

/** The whole notice a page shows for a stale refusal, by whether the press moved its monitor
 *  (`aired`, which the send puts on every error it throws). */
export function staleSentence(e: Error): string {
  return (e as { aired?: unknown }).aired === true
    ? `${e.message} Your press is on this monitor only. Press again if you still want it.`
    : `${e.message} Press again if you still want it.`;
}

/** An Error for a stale refusal, carrying the plain sentence and the flag the pages word by. */
export function staleError(graphics: readonly string[], epochChanged = false): Error {
  return Object.assign(new Error(staleNotice(graphics, epochChanged)), { stale: true, epochChanged, graphics: [...graphics] });
}

export function isStale(e: unknown): boolean {
  return (e as { stale?: unknown } | null)?.stale === true;
}

/**
 * WHAT A PAGE DOES WITH AN ANSWER: learn from it what it may, then
 *   landed      applied now, or a resend of a press that already applied (idempotent);
 *   superseded  this page's own LATER press on that graphic already stands, so this one must not
 *               air and nothing needs saying: what the operator pressed last is on air;
 *   throws      stale: another screen changed a touched graphic after this page last saw it (the
 *               sentence names those graphics), or the production was published again.
 * `skipped` is what an All out left alone because this page pressed those graphics again since.
 */
export function settleAnswer(
  session: SeqSession,
  answer: SendAnswer | null,
  graphics: readonly string[],
  sender: string,
  /** #2655 R6a: an earlier attempt of this press ended without proof that it wrote nothing, so a
   *  copy may have landed. Its number: a refusal is then read against the head it carries. */
  uncertain?: { press: number },
  /** The page follows this production's log. Another screen's change is then learnt from the log,
   *  where its rows are drawn first, and never from a refusal. */
  follows = false,
): { outcome: 'landed' | 'superseded'; skipped: string[] } {
  // An answer this page cannot read came after the server may have applied the press: `unread`.
  if (!answer) throw Object.assign(new Error('the server answered in a way this page cannot read'), { unread: true });
  // A duplicate's or a superseded press's head is the current one, which may hold another screen's
  // write made since: learnt, the next press would carry it as seen and pass without this page
  // ever hearing that change. Only this page's own writes are learnt from it (an All out's off
  // among them). A stale refusal's head is the same on a page that follows the log: learnt, an Out
  // pressed again before the other screen's Take is drawn would take off what the operator has not
  // seen yet.
  const own = answer.ok ? answer.duplicate : answer.refused === 'superseded' || follows;
  learnHead(session, answer.epoch, own ? Object.fromEntries(Object.entries(answer.graphics).filter(([, h]) => h?.by === sender)) : answer.graphics);
  if (answer.ok) return { outcome: 'landed', skipped: answer.skipped };
  if (uncertain) {
    // A COPY MAY HAVE LANDED (R6a). When every graphic shows this page's press or a later one of
    // it, this press landed, as a duplicate would say. Otherwise nobody can tell: never "air did
    // not change", but unknown, owed until its row is heard.
    const mine = graphics.every((g) => {
      const head = answer.graphics[g];
      return head?.by === sender && typeof head.press === 'number' && head.press >= uncertain.press;
    });
    if (mine) return { outcome: 'landed', skipped: [] };
    throw Object.assign(new Error('another screen changed it while it was being sent'), { unread: true, maybeLanded: true });
  }
  if (answer.refused === 'superseded') return { outcome: 'superseded', skipped: [] };
  throw staleError(answer.stale.length > 0 ? answer.stale : graphics, answer.epochChanged);
}

/**
 * WHAT A DUPLICATE LEAVES ALONE (#2656): the graphics whose head, as the answer carries it, is no
 * longer this press's own write. The press landed earlier and another press stands over them since,
 * another screen's Take perhaps: the page neither waits for them to go off nor clears them any other
 * way. Nothing for any other answer.
 */
export function standingOver(answer: SendAnswer | null, graphics: readonly string[], sender: { id: string; press: number }): string[] {
  if (!answer?.ok || !answer.duplicate) return [];
  return graphics.filter((g) => {
    const head = answer.graphics[g];
    return !head || head.by !== sender.id || head.press !== sender.press;
  });
}

/**
 * WHICH GRAPHICS THIS PAGE HAS PRESSED AGAIN SINCE A PRESS, per production slug: its newest press
 * number per graphic, taken when each press is numbered.
 *
 * An answer arrives after whatever the operator pressed meanwhile. A Take pressed while the Out
 * before it was still on its way already stands on this page's monitor, and the server applies
 * the two in order, so the Out landing is no reason to write "off" when its answer comes back: the
 * Take is what stands. Written anyway, the page said nothing was on air while the Take aired, and
 * an All out judged against that list cleared nothing (issue #914).
 */
export function createPressBook() {
  const newest = new Map<string, number>();
  const key = (slug: string, graphic: string) => `${slug}:${graphic}`;
  return {
    /** A press was numbered: it is the newest on each of its graphics. */
    pressed(slug: string, body: SenderBody): void {
      for (const graphic of Object.keys(body.base)) newest.set(key(slug, graphic), body.press);
    },
    /** The graphics of these batches that a later press of this page has touched. The batches of
     *  one press (`sendControlVerbs`) are numbered one after another, so a graphic counts from the
     *  last of them that touches it: a press is never "pressed again" by its own later batch. */
    since(slug: string, ...bodies: SenderBody[]): string[] {
      const last = new Map<string, number>();
      for (const body of bodies) for (const graphic of Object.keys(body.base)) last.set(graphic, Math.max(last.get(graphic) ?? 0, body.press));
      return [...last].filter(([graphic, press]) => (newest.get(key(slug, graphic)) ?? 0) > press).map(([graphic]) => graphic);
    },
  };
}

/**
 * ONE SEND IN FLIGHT PER PAGE AND GRAPHIC, a lane per graphic (#2655 R7).
 *
 * The server's chain rule lets a page's later press through without the page having seen its
 * earlier one's answer, which is right for every verb that REPLACES the one before (play, stop)
 * and wrong for one that accumulates: two Nexts arriving in the wrong order would be one Next
 * refused (review finding ordering:F6). So the next payload for a graphic leaves when the previous
 * one answers, or when its attempt has run `releaseAfterMs` without an answer (the attempt's own
 * deadline, failedSends.ts): a stalled send must not hold the next press, and if the stalled one
 * lands after all, the chain rule refuses it as superseded.
 *
 * Except behind a HELD press (one sent until it lands, `heldPress`): a press that only MODIFIES a
 * graphic waits there until the held press has ended, however long, so a Take and the Update
 * after it air in that order. A press that REPLACES the graphic (`replaces`) still waits at most
 * `releaseAfterMs`: newest wins, and the caller ends the earlier press (hostedControl.ts). The
 * wait is transitive: a press waiting behind a held one is waited for whole. A press that KEEPS the
 * Outs before it (`keepsOuts`, #4830 L7) ends none of them, so when it did not land, a modifying
 * press after it waits for those Outs too: over them it would make the server skip them. A payload touching
 * several graphics waits for all of them. One that takes over a graphic from a press that goes on for its
 * others (`passes`, #4878) does not wait behind it there: the server skips the older one on that graphic. `stop` ends a wait at once, rejecting with its reason.
 * All out does not queue (it is the panic control, and the server never lets it undo this page's
 * later press). The keys are the caller's: per production and graphic.
 */
export function createGraphicFifo(releaseAfterMs: number) {
  interface Entry {
    /** The send has ended, whichever way. */
    done: Promise<void>;
    /** `releaseAfterMs` after the send left the lane, or as it failed: what replaces a failed press
     *  waits for nothing that press stood for. */
    released: Promise<void>;
    /** Held, or itself waited behind a held press: a modifying press waits for it whole. */
    slow: boolean;
    /** It is made only of Outs. */
    outs: boolean;
    /** The Outs still out before it have ended too. */
    outsBefore: Promise<unknown> | null;
  }
  const tails = new Map<string, Entry>();
  return {
    run<T>(
      keys: readonly string[],
      send: (lane: { waitedBehindHeld: boolean }) => Promise<T>,
      opts: { held?: boolean; replaces?: (key: string) => boolean; passes?: (key: string) => boolean; stop?: AbortSignal; outs?: boolean; keepsOuts?: boolean } = {},
    ): Promise<T> {
      const before = keys.flatMap((k) => {
        const entry = tails.get(k);
        return entry ? [{ key: k, entry }] : [];
      });
      // Behind a press it replaces it does not wait long: the caller ends that press.
      const waitedBehindHeld = before.some(({ key, entry }) => entry.slow && !opts.replaces?.(key));
      let start!: () => void;
      const started = new Promise<void>((resolve) => (start = resolve));
      let finish!: () => void;
      const done = new Promise<void>((resolve) => (finish = resolve));
      let fail!: () => void;
      const failed = new Promise<void>((resolve) => (fail = resolve));
      const released = Promise.race([started.then(() => new Promise<void>((resolve) => setTimeout(resolve, releaseAfterMs))), failed]);
      const under = before.flatMap(({ entry: e }) => [...(e.outs ? [e.done] : []), ...(e.outsBefore ? [e.outsBefore] : [])]);
      const outsBefore = under.length > 0 ? Promise.all(under) : null;
      const entry: Entry = { done, released, slow: !!opts.held || waitedBehindHeld, outs: !!opts.outs, outsBefore };
      for (const k of keys) tails.set(k, entry);
      void done.then(() => {
        for (const k of keys) if (tails.get(k) === entry) tails.delete(k);
      });
      const gate = ({ key, entry: e }: { key: string; entry: Entry }) =>
        e.slow && !opts.replaces?.(key) ? e.done : Promise.race([e.done, e.released]);
      const waited = Promise.all(before.filter(({ key }) => !opts.passes?.(key)).map(gate)).then(() => {});
      const stop = opts.stop;
      const ready = !stop
        ? waited
        : new Promise<void>((resolve, reject) => {
            const abort = () => reject(stop.reason);
            if (stop.aborted) return abort();
            stop.addEventListener('abort', abort, { once: true });
            void waited.then(() => {
              stop.removeEventListener('abort', abort);
              resolve();
            });
          });
      const ran = ready.then(() => {
        start();
        return send({ waitedBehindHeld });
      });
      const ended = () => {
        start();
        finish();
      };
      void ran.then(ended, () => {
        // Ended before it left (Stop sending, a press that replaces it), it still stands for what it
        // waited for: a modifying press behind it must not overtake that.
        void Promise.all([waited, opts.keepsOuts ? outsBefore : null]).then(ended);
        fail();
      });
      return ran;
    },
  };
}
