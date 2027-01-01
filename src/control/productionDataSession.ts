// THE PRODUCTION'S LIVE TREE ON THE PAGE: its key, its two write roads, and the dispatch of what it
// resolves to (docs/PRODUCTION_DATA_PLAN.md; production-page refactor phase 7).
//
// Held in the playout session's `data` part (./playoutSession.ts) rather than in the Data
// workspace, because the one sender is the production page's and the Data tab unmounts the
// playout surface. Runtime state: it is read from and written to model/productionState.ts or the
// server, never to the show record, which syncs and would churn per tick.
//
// PUBLISHED vs UNPUBLISHED is one fact, whether the production has a data key. Unpublished, the
// tree is localStorage and this page resolves and dispatches it. Published, `control_shows.data` is
// the authority: an edit goes out as a PATCH, the RPC writes the log rows itself, and this page
// must not also dispatch or every write doubles.
//
// Every browser door arrives through `io` (spec D5, D7): the key read, the two endpoints, the
// operator's door, localStorage and the other tabs' `storage` event. Only pure `.ts` modules are
// imported, so `scripts/production-data-session.test.mjs` drives it with fakes.

import { beforeAttempt } from './beforeAttempt.ts';
import { addressedPatch, applyPatch, diffResolved, formatValue, getPath, replacementPatch, SOURCE_KINDS, withTreeWrites, type JsonObject, type PathWrite, type ResolvedValues, type TreeWrite } from '../model/productionData.ts';
import { SHARED_NOT_MOVED } from './liveControls.ts';
import { addedValue, listLines, removedValue } from './listValue.ts';
import { adjustedValue } from './adjustedValue.ts';
import type { ControlSendItem } from './hostedControl';
import type { adjustProductionDataBySlug, BoundPressFailure, BoundPressWire, fetchProductionData, patchProductionData, patchProductionDataBySlug, productionDataKey } from './productionDataApi';
import type { DataPart, PlayoutSession } from './playoutSession';

/** How long a path the published row refused stays out of source writes before it is tried
 *  again: a minute, so a republish that binds it resumes it without a reload. */
const UNBOUND_RETRY_MS = 60_000;

/** A key read that could not tell is read again after this wait, doubling up to the ceiling. */
export const KEY_RETRY_MS = 1_000;
export const KEY_RETRY_MAX_MS = 30_000;

/** THE BOUND-PRESS QUEUE (#2617; docs/work-specs/live-publishing/evidence/fix-2617.md R1 to R11).
 *  At most this many presses ride one call. */
export const PRESS_BATCH = 50;
/** A call with no answer by then is given up on and sent again: the server's own statement limit
 *  (8 s signed in) answers before it, so this only ends a lost connection. */
export const PRESS_ATTEMPT_MS = 15_000;
/** The resend's first wait and its ceiling; it doubles in between. */
export const PRESS_BACKOFF_MS = 500;
export const PRESS_BACKOFF_MAX_MS = 8_000;
/** How long a given-up fallback figure can hold the next one back, at most (R10). */
const PRESS_ABANDON_MS = 60_000;
/** A press never goes after this: the server keeps its id 24 hours, so a resend cannot outlive it. */
export const PRESS_MAX_AGE_MS = 60 * 60_000;
/** A held Data edit never goes after this: held for days, it could overwrite live data others
 *  changed meanwhile, on air. */
export const HELD_EDIT_MAX_AGE_MS = 24 * 60 * 60_000;
/** A held edit folds into the one before it only within this time of that one being held: a fold
 *  keeps the older edit's age, so this bounds how early a fresh change can expire with it. */
const HELD_FOLD_MS = 60_000;

/** A press on a bound field: "add N to this path" (a lowering one
 *  stopping at `min`), "make this path this text", or an event's
 *  list operation, "add this line to the list at this path" or "take the last such line off it". */
export type BoundPress =
  | { path: string; by: number; min?: number }
  | { path: string; text: string }
  | { path: string; add: string }
  | { path: string; remove: string };

const isList = (press: BoundPress): press is { path: string; add: string } | { path: string; remove: string } => 'add' in press || 'remove' in press;

/** One press as the tree write it makes on `tree`, as the server folds it (migrations 0125, 0137, 0180):
 *  `adjustedValue`'s arithmetic, `addedValue` and `removedValue` on the list's lines, and
 *  `retypeLeaf`'s types. A list press answers null when the lines do not change (it writes nothing)
 *  and 'not a list' when the leaf holds something other than plain values. */
function pressWrite(tree: JsonObject, press: BoundPress): TreeWrite | null | 'not a list' {
  // Counted as the database counts (0180), which writes 13.5 for 12.50 and 1: unlike `adjustedValue`, no zero stays at the end (#5378).
  if ('by' in press) return { path: press.path, text: String(Number(adjustedValue(getPath(tree, press.path) as string | number | null | undefined, press.by, press.min))), verb: 'adjust' };
  if ('text' in press) return { path: press.path, text: press.text, verb: 'set' };
  const leaf = getPath(tree, press.path);
  const lines = leaf === undefined || leaf === null || (Array.isArray(leaf) && leaf.length === 0) ? '' : formatValue(leaf);
  if (lines === null) return 'not a list';
  const text = 'add' in press ? addedValue(lines, press.add) : removedValue(lines, press.remove);
  return text === listLines(lines).join('\n') ? null : { path: press.path, text, verb: 'list' };
}

/** The page's figure for presses folded onto a tree, as the server folds them. */
export function foldPresses(tree: JsonObject, presses: readonly BoundPress[]): JsonObject {
  let out = tree;
  for (const press of presses) {
    const write = pressWrite(out, press);
    if (write && write !== 'not a list') out = withTreeWrites(out, [write]);
  }
  return out;
}

const plural = (n: number) => (n === 1 ? '1 press' : `${n} presses`);

export interface ProductionDataIo {
  /** False in a build with no backend: then no production has a key to read. */
  backendConfigured: boolean;
  loadLiveData: (productionId: string) => JsonObject;
  /** Whether this tree is the one the production STARTS from, nobody having changed it yet: a Take
   *  carries its values, and nothing already on an output is sent them. */
  startsFrom?: (tree: JsonObject) => boolean;
  saveLiveData: (productionId: string, data: JsonObject) => void;
  /** The doors of control/productionDataApi.ts, as they are there. */
  productionDataKey: typeof productionDataKey;
  /** The relative door (migration 0125). Absent, the session writes figures as today (R10). */
  adjustProductionDataBySlug?: typeof adjustProductionDataBySlug;
  fetchProductionData: typeof fetchProductionData;
  patchProductionData: typeof patchProductionData;
  patchProductionDataBySlug: typeof patchProductionDataBySlug;
  /** Hear the live tree written in another tab; answers the unsubscribe. */
  onStorage: (listener: () => void) => () => void;
  /** Tell the operator something went wrong (the page's note line). */
  note: (text: string) => void;
  /** Run `run` every `ms` until the answer is called: the timer a poll uses. */
  every?: (ms: number, run: () => void) => () => void;
  /** Run `run` once after `ms` unless the answer is called first (default: setTimeout). */
  after?: (ms: number, run: () => void) => () => void;
  /** The clock (default: Date.now). */
  now?: () => number;
  /** A press id, a uuid (default: crypto.randomUUID). */
  pressId?: () => string;
}

/** The sender the page hands in: the graphic verbs' `run` (control/graphicVerbs.ts). */
export type DataSend = (batches: ControlSendItem[][], label: string) => unknown;

export interface ProductionDataSession {
  /** Enter a mode: `slug` null is unpublished, a slug is published. Re-seeds the tree and the
   *  dispatch baseline, reads the key when published, and answers the stop of this mode. */
  published: (slug: string | null) => () => void;
  /** This page's own first publish just started the server's tree with `tree`, under `slug`. That
   *  mode then starts from it, so a Take pressed before the key and the tree have been read carries
   *  the shared values rather than the cue's own text (#4048). An edit made while that publish was
   *  still running is on the page and not in `tree`: it is held and sent, like any edit made before
   *  the key reads (a data source's values are left to its reader). Said before the mode is entered. */
  startedWith: (slug: string, tree: JsonObject) => void;
  /** The owner editing the tree (the Data workspace): one call, one write. */
  setLiveData: (next: JsonObject) => void;
  /** An operator press moving a bound value by a RELATIVE operation (the ± stepper, an event's
   *  `adjust`, `set`, `add` or `remove`). Published, it is queued with a press id and sent until it lands; answers
   *  true when every press landed, false when one was refused or dropped (the note line says
   *  why). Unpublished, the local tree moves at once. */
  pressBound: (presses: BoundPress[], limit?: AbortSignal) => Promise<boolean>;
  /** A SOURCE READER's write (control/sheetSource.ts): a merge patch of the connected paths that
   *  changed. Answers true when it landed, false when nothing did (it is tried again), or the
   *  paths the published row does not bind yet, which were left out while the rest landed.
   *  Published, a reader writes under its lease on the row instead (`holdServerTree`); this road is
   *  its fallback on an instance that has not run migration 0097. */
  applySourcePatch: (patch: JsonObject) => Promise<boolean | string[]>;
  /** Hold the tree a published source write answered with (control/hostedControl.ts
   *  `publishedLeaseDoor`), when it is this mode's slug's: the server's answer, never an
   *  optimistic tree, so a value the row refused cannot reach PREVIEW or a Take. */
  holdServerTree: (slug: string, tree: JsonObject) => void;
  /** Pull the server's tree in: at the key's arrival, and whenever a feed row says it moved. */
  refresh: () => Promise<void>;
  /** The same for a page without the key, by the operator's door: a patch of nothing writes nothing
   *  and answers the tree. Nothing while this page's own write is out. */
  readTree: () => Promise<void>;
  /** Read the published tree every `ms` while this lasts (answers the stop), at each tick only if
   *  `wanted` answers true. A row says when a bound value moved, but a value nothing binds moves
   *  silently: a live candidate's collection (control/selectionAir.ts, E7.1) is read this way.
   *  Nothing while unpublished. */
  poll: (ms: number, wanted?: () => boolean) => () => void;
  /** Put the bound fields' CHANGES on the wire, unpublished only. `resolved` is what `tree` resolves
   *  to; a tree the part no longer holds is passed over, since the render for the newer one follows. */
  dispatch: (resolved: ResolvedValues, tree: JsonObject, send: DataSend) => void;
}

export function createProductionDataSession(session: PlayoutSession, io: ProductionDataIo): ProductionDataSession {
  const part = session.data;
  /** The mode this session is in: its slug, and a number that moves with every mode change, so an
   *  answer that left in an earlier mode cannot write into this one. */
  let slug: string | null = null;
  let mode = 0;
  /** What was last put on the wire, per graphic per field: the dispatch's baseline. Nothing renders
   *  from it, so it is held here and not in the part. */
  let lastResolved: ResolvedValues = {};
  /** The seed the baseline was taken from without sending it (`startsFrom`). */
  let unsentSeed: JsonObject | null = null;
  /** What this page's first publish started the server with (`startedWith`), until that mode. */
  let started: { slug: string; tree: JsonObject } | null = null;
  /** Paths the published row refused as unbound, each until when it is left out of source writes:
   *  a field connected after publishing reaches the row at the next publish (C2 writes it at once),
   *  and a republish keeps the slug, so the memory lapses by itself rather than waiting for a mode
   *  change. Meanwhile one such field never holds back the connections that already work. */
  let unbound = new Map<string, number>();
  /** Which of them the operator has been told about, so the note is said once a mode. */
  let noted = new Set<string>();
  /** THE OWNER'S EDITS WHILE A PUBLISHED PRODUCTION'S KEY IS UNKNOWN (#3186): merge patches, sent
   *  in order once the key reads, saved locally only on a real "no key". Patches, not a tree, so a
   *  server tree that arrives meanwhile keeps its own paths and only the operator's go out. Edits
   *  fold into one patch unless folding would change their meaning (`foldsInto`). Each keeps when
   *  it was first held, for HELD_EDIT_MAX_AGE_MS. */
  // `before`: the tree the first of the edits was made on, so the list leaves they change can go
  // addressed by path when they are sent (#885).
  let heldEdits: { patch: JsonObject; at: number; before: JsonObject }[] = [];
  const withHeld = (tree: JsonObject) => heldEdits.reduce((t, edit) => applyPatch(t, edit.patch), tree);
  /** Why the key read could not tell, once it has failed this mode; and whether that was said. */
  let keyTrouble: string | null = null;
  let heldNoted = false;
  const noteHeld = () => {
    if (heldEdits.length === 0 || keyTrouble === null || heldNoted || !session.alive()) return;
    heldNoted = true;
    io.note(`Production data not saved yet: ${keyTrouble}`);
  };

  const write = (from: number, given: Partial<DataPart>) => {
    if (from !== mode) return;
    // A settled tree carries no `optimistic` at all: false and absent are one state.
    const patch = given.optimistic === false ? { ...given, optimistic: undefined } : given;
    session.apply((parts) => {
      const moved = (Object.keys(patch) as (keyof DataPart)[]).some((field) => !Object.is(parts.data[field], patch[field]));
      if (!moved) return parts; // Nothing moved is no new object, so the part's listeners hear nothing.
      const data = { ...parts.data, ...patch };
      if (data.optimistic === undefined) delete data.optimistic;
      return { ...parts, data };
    });
  };

  /** EVERY TREE THE SERVER ANSWERS IS NUMBERED AS ITS REQUEST STARTS: the reads and the PATCHes
   *  alike, in one count. An answer whose request started before the tree already held is older
   *  than it and is passed over, so a slow read cannot put an older tree back over a newer read
   *  or a press's answer, and a slow PATCH answer cannot put one back over a later read (E7.1,
   *  #1572). An optimistic tree holds its write's number too, so a read that left before the press
   *  cannot undo the press on screen; a lease write's tree is numbered as it arrives. Only a write
   *  the server is sent takes a number: a no-op must not pass over the read still on its way. The
   *  answers carry no version of their own, so a write answer passed over is followed by a fresh
   *  read: the read held may have left before the write landed, and an edit to an unbound value
   *  appends no row that would start one. */
  let asked = 0;
  let held = 0;
  const hold = (from: number, n: number, patch: Partial<DataPart>) => {
    if (from !== mode || n < held) return;
    held = n;
    // A server tree that arrives while an edit is held keeps the edit on screen (#3186), and is no
    // longer the server's tree: nothing may count a figure from it.
    write(from, heldEdits.length > 0 && patch.liveData ? { ...patch, liveData: withHeld(patch.liveData), optimistic: true, treeRead: false } : patch);
  };
  /** A write's answer: held when it is the newest, else read again (see above). */
  const answered = (from: number, n: number, tree: JsonObject) => {
    if (from === mode && n < held) void refresh();
    else hold(from, n, { liveData: tree, treeRead: true, optimistic: false });
  };
  /** Reads out now: R10's figure is never counted from a tree a newer read is about to replace. */
  let reading = 0;
  const refresh = async (): Promise<void> => {
    const from = mode;
    const key = part.get().dataKey;
    if (!key) return;
    const n = ++asked;
    reading += 1;
    try {
      const current = await io.fetchProductionData(key);
      if (current) hold(from, n, { liveData: current.data as JsonObject, treeRead: true, optimistic: false });
    } finally {
      reading -= 1;
    }
  };

  /** The owner's edit on the key road: optimistic, the answer held, a failure said and re-read.
   *  Answers 'landed', 'refused' (the server's answer) or 'unanswered' (it may take it later). */
  const ownerPatch = (
    from: number,
    key: string,
    patch: JsonObject,
    shown: JsonObject,
    addressed?: { patch: JsonObject; writes: PathWrite[] },
  ): Promise<'landed' | 'refused' | 'unanswered'> => {
    const n = ++asked;
    hold(from, n, { liveData: shown, optimistic: true });
    return io
      .patchProductionData(key, patch, session.key, addressed?.writes.length ? addressed : undefined)
      .then((server) => {
        answered(from, n, server as JsonObject);
        return 'landed' as const;
      })
      .catch((error: Error) => {
        if (session.alive()) {
          io.note(`Production data not saved: ${error.message}`);
          void refresh();
        }
        return mayLandLater(error) ? ('unanswered' as const) : ('refused' as const);
      });
  };
  /** Whether the held edits are being sent: an edit made meanwhile joins them, so it cannot pass
   *  one still to go. */
  let draining = false;
  /** The next try after a held edit failed, and its wait (doubling, like the key read's). */
  let drainRetry = () => {};
  let drainWait = 0;
  /** The held edits, in order, each once the one before it has answered. One the server did not
   *  answer, or is too busy for, goes back to the front and the rest wait behind it, since a later
   *  edit can depend on it (a branch removed, then written again); the drain tries again after a
   *  wait, and edits made meanwhile join. One the server refused is said and dropped, as any edit
   *  is when the key is known, so it never holds the good ones back. Held edits older than a day
   *  are dropped before each edit goes, except the one at the front on a retry: it was sent, and
   *  may have landed. */
  const sendHeld = async (from: number, key: string) => {
    if (from !== mode || !session.alive()) return;
    let kept = draining ? 1 : 0;
    // The key read reads the tree right after the first pass; any other pass reads it here.
    let keyReads = !draining;
    draining = true;
    while (heldEdits.length > 0 && from === mode && session.alive()) {
      // The screen still shows the dropped values: the tree is read again once the edit going has
      // its number, so the read is the newer answer.
      const reread = dropStale(kept) && !keyReads;
      kept = 0;
      keyReads = false;
      if (heldEdits.length === 0) {
        if (reread) void refresh();
        break;
      }
      const shown = withHeld(part.get().liveData);
      const [edit, ...rest] = heldEdits;
      heldEdits = rest;
      const sent = ownerPatch(from, key, edit.patch, shown, addressedPatch(edit.before, applyPatch(edit.before, edit.patch)));
      if (reread) void refresh();
      const outcome = await sent;
      if (outcome !== 'unanswered') {
        if (outcome === 'landed') drainWait = 0;
        continue;
      }
      if (from !== mode || !session.alive()) return;
      heldEdits = [edit, ...heldEdits];
      drainWait = drainWait ? Math.min(drainWait * 2, KEY_RETRY_MAX_MS) : KEY_RETRY_MS;
      drainRetry = after(drainWait, () => void sendHeld(from, key));
      return;
    }
    if (from === mode) draining = false;
  };

  /** Drop the held edits older than a day, and every later one written on top of a dropped one
   *  (it does not fold into it: a branch removed, then written again), since alone it would merge
   *  into a tree the operator never saw. Said in one note. The `kept` edits at the front are not
   *  looked at. The rest then fold where they can, so they go as few writes as before. Answers
   *  whether any was dropped. */
  const dropStale = (kept: number): boolean => {
    const dropped: JsonObject[] = [];
    let old = 0;
    heldEdits = heldEdits.filter((edit, i) => {
      if (i < kept) return true;
      const stale = now() - edit.at > HELD_EDIT_MAX_AGE_MS;
      if (!stale && dropped.every((d) => foldsInto(d, edit.patch))) return true;
      if (stale) old += 1;
      dropped.push(edit.patch);
      return false;
    });
    heldEdits = heldEdits.reduce<typeof heldEdits>((out, edit, i) => {
      const last = out[out.length - 1];
      return i >= kept && last && out.length > kept && foldsInto(last.patch, edit.patch)
        ? [...out.slice(0, -1), { patch: composePatch(last.patch, edit.patch), at: last.at, before: last.before }]
        : [...out, edit];
    }, []);
    if (dropped.length === 0) return false;
    const edits = (n: number) => `${n} Data ${n === 1 ? 'edit' : 'edits'}`;
    const onTop = dropped.length - old;
    io.note(onTop === 0
      ? `${edits(old)} not saved: held longer than a day.`
      : `${edits(dropped.length)} not saved: ${old} held longer than a day, ${onTop} made on top of ${old === 1 ? 'it' : 'them'}.`);
    return true;
  };

  /** An unpublished production's tree change: this page's tree and localStorage, at once. */
  const localWrite = (from: number, next: JsonObject): true => {
    write(from, { liveData: next });
    io.saveLiveData(session.key, next);
    return true;
  };

  // ── THE BOUND-PRESS QUEUE (#2617) ────────────────────────────────────────────────────────────
  //
  // A relative press is never in the tree (R5): the tree is the server's, and air takes the figure
  // from the server's rows. What the page holds is the queue, in press order, and its count in the
  // data part. One call is out at a time; one with no answer goes again on a doubling wait; a press
  // the server refuses is dropped and said; a failure never touches the queue or the tree beyond
  // the read every write failure already makes.
  interface Queued {
    id: string;
    press: BoundPress;
    at: number;
    slug: string;
    settle: (landed: boolean) => void;
    /** Taken out of the queue once this aborts (an agent's press, graphicVerbs.ts `under`). */
    limit?: AbortSignal;
  }
  const now = () => (io.now ? io.now() : Date.now());
  const after = (ms: number, run: () => void): (() => void) => {
    if (io.after) return io.after(ms, run);
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  };
  const pressId = () => (io.pressId ? io.pressId() : globalThis.crypto.randomUUID());
  let queue: Queued[] = [];
  let calling = false;
  let waiting: (() => void) | null = null;
  let backoff = 0;
  /** The database has no relative door (PGRST202): figures go as today's absolute write (R10). */
  let absolute = !io.adjustProductionDataBySlug;
  /** Whether the relative door has the list operation (0137): true once an answer says `lists`,
   *  false once one without it refused a list press as "not a press" (0125), unknown before
   *  either. Unknown, a list press asks alone, so 0125 cannot land the presses after it first; with
   *  no list door it goes as the absolute write it was before #2631, once it heads the queue. */
  let listDoor: boolean | undefined;
  /** R10's figure, computed once for the presses it covers and resent unchanged. */
  let figure: { ids: string[]; patch: JsonObject } | null = null;
  /** R10's attempts given up on but still on their way: one may commit late, so no NEW figure goes
   *  until each has settled, or it could land behind that figure and undo it. */
  const abandoned = new Set<Promise<unknown>>();

  const counted = () => {
    session.apply((parts) => (parts.data.unsent === queue.length ? parts : { ...parts, data: { ...parts.data, unsent: queue.length } }));
  };
  const settle = (ids: ReadonlySet<string>, landed: boolean) => {
    const done = queue.filter((q) => ids.has(q.id));
    if (done.length === 0) return 0;
    queue = queue.filter((q) => !ids.has(q.id));
    for (const q of done) q.settle(landed);
    return done.length;
  };
  const drop = (items: readonly Queued[], why: string) => {
    const n = settle(new Set(items.map((q) => q.id)), false);
    if (n > 0 && session.alive()) io.note(`${plural(n)} not moved: ${why}`);
  };
  const resendLater = () => {
    backoff = backoff ? Math.min(backoff * 2, PRESS_BACKOFF_MAX_MS) : PRESS_BACKOFF_MS;
    waiting = after(backoff, () => {
      waiting = null;
      void pump();
    });
  };

  /** Take out every press whose limit has ended it. */
  const dropGivenUp = () => settle(new Set(queue.filter((q) => q.limit?.aborted).map((q) => q.id)), false);

  /** One call out at a time, the oldest presses first; answers when that call has settled. */
  const pump = async (): Promise<void> => {
    if (calling || waiting || !session.alive()) return;
    const old = queue.filter((q) => now() - q.at > PRESS_MAX_AGE_MS);
    if (old.length > 0) drop(old, 'not sent within an hour.');
    beforeAttempt();
    dropGivenUp();
    const callSlug = slug;
    if (queue.length === 0 || callSlug === null) return counted();
    const mine = queue.filter((q) => q.slug === callSlug);
    if (mine.length === 0) return counted();
    // Until the list door is known, a batch stops before a list press and a list press goes alone.
    const oldLists = absolute || listDoor === false;
    const firstList = oldLists || listDoor === undefined ? mine.findIndex((q) => isList(q.press)) : -1;
    // A list press at the head goes alone: on the old road as its absolute write, else to learn.
    const listHead = firstList === 0;
    const batch = listHead ? [mine[0]] : mine.slice(0, firstList === -1 ? PRESS_BATCH : Math.min(firstList, PRESS_BATCH));
    const from = mode;
    const n = ++asked;
    calling = true;
    try {
      let learned = false;
      if (listHead && oldLists) await sendList(batch[0], callSlug, from);
      else if (absolute) await sendFigure(batch, callSlug, from, n);
      else learned = await sendRelative(batch, callSlug, from, n);
      // An answer that settled none of the batch is no progress, unless it said there is no list
      // door: wait before asking again.
      if (batch.every((q) => queue.includes(q)) && !learned) resendLater();
      else backoff = 0;
    } catch (error) {
      const failure = (error as Partial<BoundPressFailure>).press;
      if (failure === 'missing') {
        absolute = true;
        backoff = 0;
      } else if (failure === 'refused') {
        drop(batch, (error as Error).message);
      } else {
        resendLater();
      }
    } finally {
      calling = false;
      dropGivenUp();
      counted();
    }
    if (!waiting && queue.length > 0) return pump();
  };

  /** Answers whether this answer said, for the first time, that the door has no list operation. */
  const sendRelative = async (batch: readonly Queued[], callSlug: string, from: number, n: number): Promise<boolean> => {
    const knew = listDoor;
    const abort = new AbortController();
    const cancel = after(PRESS_ATTEMPT_MS, () => abort.abort());
    // A list press says it is neither of 0125's two, so a database without 0137 refuses that press
    // alone as "not a press" rather than failing the whole call.
    const wire: BoundPressWire[] = batch.map((q) => (isList(q.press) ? { id: q.id, ...q.press, by: null, text: null } : { id: q.id, ...q.press }));
    let answer;
    try {
      answer = await io.adjustProductionDataBySlug!(callSlug, wire, abort.signal);
    } catch (error) {
      if ((error as Partial<BoundPressFailure>).press) throw error;
      throw Object.assign(new Error((error as Error)?.message ?? 'no answer'), { press: 'retry' as const });
    } finally {
      cancel();
    }
    // Settled whether or not its tree is the newest held: the ids landed (R5).
    settle(new Set(answer.landed), true);
    const refused = new Map(answer.refused.map((r) => [r.id, r.reason]));
    if (answer.lists) listDoor = true;
    // The door has no list operation: those presses stay queued and go the absolute way.
    for (const q of batch) {
      if (!answer.lists && isList(q.press) && refused.get(q.id) === 'not a press') {
        listDoor = false;
        refused.delete(q.id);
      }
    }
    if (refused.size > 0) drop(batch.filter((q) => refused.has(q.id)), [...new Set(refused.values())].join('; '));
    answered(from, n, answer.data as JsonObject);
    return knew !== false && listDoor === false;
  };

  /** R10: no relative door. The figure the server tree and these presses make, computed once and
   *  resent unchanged, so a resend writes the same value and cannot count twice. */
  const sendFigure = async (batch: readonly Queued[], callSlug: string, from: number, n: number) => {
    const queued = new Set(queue.map((q) => q.id));
    if (!figure || !figure.ids.every((id) => queued.has(id))) {
      // Counted only from a tree read from the server and not about to be replaced, and only once
      // no earlier figure given up on can still land after it.
      if (!part.get().treeRead || reading > 0 || abandoned.size > 0) throw Object.assign(new Error('the tree is being read'), { press: 'retry' as const });
      const tree = part.get().liveData;
      figure = { ids: batch.map((q) => q.id), patch: replacementPatch(tree, foldPresses(tree, batch.map((q) => q.press))) };
    }
    const { ids, patch } = figure;
    try {
      // Given up after the attempt's time, like the relative call: the figure is the same on a
      // resend, so a late commit of this one changes nothing.
      const tree = Object.keys(patch).length > 0 ? ((await attempted(io.patchProductionDataBySlug(callSlug, patch))) as JsonObject) : null;
      figure = null;
      settle(new Set(ids), true);
      if (tree) answered(from, n, tree);
    } catch (error) {
      const message = (error as Error)?.message ?? '';
      if (/^(not a bound path|not a field value|hosted control is switched off|unknown control slug)/.test(message)) {
        figure = null;
        throw Object.assign(new Error(message), { press: 'refused' as const });
      }
      throw Object.assign(new Error(message || 'no answer'), { press: 'retry' as const });
    }
  };

  /** An absolute write by slug, given up after the attempt's time. One given up on but still on its
   *  way may commit late, so it is held in `abandoned` until it settles, and no NEW absolute write
   *  goes meanwhile, or it could land behind that one and undo it. */
  const attempted = async <T,>(call: Promise<T>): Promise<T> => {
    let cancel = () => {};
    const gaveUp = new Promise<never>((_, reject) => {
      cancel = after(PRESS_ATTEMPT_MS, () => {
        const settled = call.then(
          () => undefined,
          () => undefined,
        );
        abandoned.add(settled);
        void settled.then(() => abandoned.delete(settled));
        // Bounded: the database ends a call's write long before this (the API roles' statement
        // timeouts are seconds), so a request still hung by then can no longer land.
        after(PRESS_ABANDON_MS, () => abandoned.delete(settled));
        reject(Object.assign(new Error('no answer'), { unanswered: true }));
      });
    });
    try {
      return await Promise.race([call, gaveUp]);
    } finally {
      cancel();
    }
  };

  /** A list press with no list door: the absolute write it was before #2631, computed from the
   *  server's tree once every press before it has landed, optimistic, and sent once; its answer,
   *  or its failure said on the note line, settles it. */
  const sendList = async (q: Queued, callSlug: string, from: number) => {
    if (!part.get().treeRead || reading > 0 || abandoned.size > 0) throw Object.assign(new Error('the tree is being read'), { press: 'retry' as const });
    const before = part.get().liveData;
    const write = pressWrite(before, q.press);
    if (write === 'not a list') return drop([q], `not a list: ${q.press.path}`);
    const next = write ? withTreeWrites(before, [write]) : before;
    const patch = replacementPatch(before, next);
    if (Object.keys(patch).length === 0) return void settle(new Set([q.id]), true);
    const n = ++asked;
    hold(from, n, { liveData: next, optimistic: true });
    try {
      // The ANSWER is what we hold: a feed tick that landed in the same moment is already merged
      // into it, so this write cannot silently overwrite the feed's.
      answered(from, n, (await attempted(io.patchProductionDataBySlug(callSlug, patch))) as JsonObject);
      settle(new Set([q.id]), true);
    } catch (error) {
      settle(new Set([q.id]), false);
      if (!session.alive()) return;
      io.note(`${SHARED_NOT_MOVED}: ${(error as { unanswered?: boolean }).unanswered ? 'no answer, so it may still have moved' : (error as Error).message}`);
      void refresh();
    }
  };

  session.onDispose(() => {
    drainRetry();
    waiting?.();
    waiting = null;
    settle(new Set(queue.map((q) => q.id)), false);
  });

  return {
    startedWith: (at, tree) => {
      started = { slug: at, tree };
    },
    published: (next) => {
      if (!session.alive()) return () => {};
      mode += 1;
      const from = mode;
      // R9: a new address, or none, takes the old address's presses with it; a republish that
      // keeps the slug keeps them.
      const elsewhere = queue.filter((q) => q.slug !== next);
      if (elsewhere.length > 0) drop(elsewhere, 'the production is no longer published at that address (one already on its way may have landed).');
      slug = next;
      // A new mode asks the relative door for lists again: 0137 may have been applied meanwhile.
      if (listDoor === false) listDoor = undefined;
      counted();
      void pump();
      const id = session.key;
      const readsKey = Boolean(next) && io.backendConfigured;
      // Unpublished, or published in a build that cannot read a key: the Data is local from the start.
      const local = Boolean(id) && !readsKey;
      // The local tree seeds an UNPUBLISHED production only. Published, the server's copy is the
      // authority and arrives a moment later: seeding from localStorage first would show the
      // operator a stale tree and then swap it under them. A different mode is a different
      // baseline too, so the next dispatch reconciles from scratch rather than against the old
      // values.
      //
      // `dataKey` undefined means NOT YET KNOWN, and that is load-bearing: until the key has
      // resolved, nothing may dispatch the local tree to air. A published production opened cold
      // would otherwise spend a moment believing it was offline and push the last LOCAL tree.
      lastResolved = {};
      unsentSeed = null;
      unbound = new Map();
      noted = new Set();
      if (heldEdits.length > 0) io.note('Production data not saved: the production changed before its data key was read.');
      heldEdits = [];
      draining = false;
      drainRetry();
      drainWait = 0;
      keyTrouble = null;
      heldNoted = false;
      // This page's own first publish is the one published start whose tree is known already.
      const sent = readsKey && started?.slug === next ? started.tree : null;
      started = null;
      const shown = part.get().liveData;
      const since = sent ? replacementPatch(sent, shown) : {};
      // A data source's values are its reader's to send: published, it writes each one again at its
      // first read, and a held copy could land after that and put the older value on air.
      for (const kind of SOURCE_KINDS) delete since[kind];
      if (sent && Object.keys(since).length > 0) heldEdits = [{ patch: since, at: now(), before: sent }];
      // A published production that cannot read a key (no backend) keeps its Data local, so it starts
      // from the stored tree as an unpublished one does (#3238).
      write(from, { liveData: local ? io.loadLiveData(id) : sent ? shown : {}, dataKey: readsKey ? undefined : null, treeRead: false, optimistic: heldEdits.length > 0 });

      // THE LIVE TREE, WRITTEN IN ANOTHER TAB. The Data workspace opens in its own browser tab, and
      // an unpublished production's tree lives in localStorage; this page is the one sender, so a
      // value typed on Data has to reach it. `storage` fires in the OTHER tabs only, which is
      // exactly the ones that need telling. Published, the server's copy is the authority and the
      // API answer is what this page holds, until the key reads as none: the Data is local then,
      // and is followed the same way (#3243), while the screen holds the local tree. A server tree
      // a press or lease answer brought is not the local one, and stays (#3238).
      const follow = () =>
        io.onStorage(() => {
          if (!part.get().treeRead) write(from, { liveData: io.loadLiveData(id) });
        });
      let stopStorage = local ? follow() : () => {};
      // A read that could not tell (#3186: a session that did not refresh, a failed request) leaves
      // the key unknown and reads again; only a real answer, a key or none, settles the mode.
      let retry = () => {};
      let wait = 0;
      const readKey = () => {
        if (from !== mode || !session.alive()) return;
        io.productionDataKey(id).then(
          (key) => {
            if (from !== mode) return;
            write(from, { dataKey: key });
            if (key) {
              if (heldEdits.length > 0) void sendHeld(from, key);
              void refresh();
            } else {
              if (heldEdits.length > 0 || !part.get().treeRead) {
                // A real "no key": the Data is local, so the screen starts from the stored tree and
                // the held edits are the local write they always were, onto it (#3238). A server tree
                // a press or lease answer already brought stays, as before. The seed is numbered as
                // it lands, so a server answer whose request left before it is older and passed over
                // rather than put over the local tree (#3243).
                const tree = withHeld(io.loadLiveData(id));
                const edited = heldEdits.length > 0;
                heldEdits = [];
                held = ++asked;
                write(from, { liveData: tree, optimistic: false });
                if (edited) io.saveLiveData(id, tree);
              }
              if (id) stopStorage = follow();
            }
          },
          (error: Error) => {
            if (from !== mode || !session.alive()) return;
            keyTrouble = error?.message || 'the data key could not be read.';
            noteHeld();
            wait = wait ? Math.min(wait * 2, KEY_RETRY_MAX_MS) : KEY_RETRY_MS;
            retry = after(wait, readKey);
          },
        );
      };
      if (readsKey) readKey();
      const end = () => {
        retry();
        if (from === mode) drainRetry();
        stopStorage();
        if (from === mode) mode += 1;
      };
      const off = session.onDispose(end);
      return () => {
        off();
        end();
      };
    },

    /**
     * ONE CALL, ONE WRITE. This charges a persist - and, published, a write on the production's
     * command budget - every time it is called, and it deliberately does not coalesce:
     * every caller it has is one deliberate gesture (a stepper, Apply JSON, Reset, Clear, Move
     * numbers, a finished edit). A CALLER THAT FIRES AT KEYSTROKE RATE IS THE BUG, not this
     * function's missing debounce. Deferring belongs at the box (components/home/useDeferredEdits.ts),
     * because only the box knows which text a person currently owns.
     */
    setLiveData: (next) => {
      const from = mode;
      const { liveData: before, dataKey } = part.get();
      // Published with the key not yet known (#3186): held, on screen, and sent once the key reads;
      // and behind the held edits while they go.
      if ((dataKey === undefined && slug !== null && io.backendConfigured) || draining) {
        const patch = replacementPatch(before, next);
        const last = heldEdits[heldEdits.length - 1];
        const at = now();
        if (Object.keys(patch).length > 0) {
          heldEdits = last && at - last.at < HELD_FOLD_MS && foldsInto(last.patch, patch)
            ? [...heldEdits.slice(0, -1), { patch: composePatch(last.patch, patch), at: last.at, before: last.before }]
            : [...heldEdits, { patch, at, before }];
        }
        write(from, heldEdits.length > 0 ? { liveData: next, optimistic: true, treeRead: false } : { liveData: next });
        noteHeld();
        return;
      }
      if (!dataKey) {
        write(from, { liveData: next });
        io.saveLiveData(session.key, next);
        return;
      }
      // Published: say the change as a PATCH - including the removals, which a merge patch can
      // only express by naming them (replacementPatch). The ANSWER is what we then hold: a feed
      // tick that landed in the same moment is already merged into it, so the operator's edit
      // cannot silently overwrite the feed's. Optimistic either way, so typing stays immediate.
      // A leaf changed inside a list goes addressed by its path (#885): the whole list would carry
      // this page's copy of every other element, and could put back a figure a feed has moved.
      const patch = replacementPatch(before, next);
      if (Object.keys(patch).length === 0) {
        write(from, { liveData: next });
        return;
      }
      ownerPatch(from, dataKey, patch, next, addressedPatch(before, next));
    },

    /**
     * A RELATIVE PRESS ON A BOUND FIELD (#2617, #2631): "+1 on this path", a declared `set`, or
     * an event's `add` or `remove` of one line on a bound list.
     * Unpublished it moves the local tree at once, as a press always has. Published it is queued
     * with a press id minted here and sent until it lands; the tree stays the server's (R5), and
     * the data part's `unsent` counts it meanwhile (R7).
     */
    pressBound: (presses, limit) => {
      if (presses.length === 0) return Promise.resolve(true);
      if (!session.alive() || limit?.aborted) return Promise.resolve(false);
      if (!slug) {
        const before = part.get().liveData;
        const next = foldPresses(before, presses);
        return Promise.resolve(localWrite(mode, next));
      }
      const at = now();
      const pressSlug = slug;
      const landed = presses.map(
        (press) =>
          new Promise<boolean>((resolve) => {
            queue.push({ id: pressId(), press, at, slug: pressSlug, settle: resolve, limit });
          }),
      );
      // One waiting to be sent goes at once; a call already out answers first, then it goes too.
      limit?.addEventListener('abort', () => {
        if (calling) return;
        dropGivenUp();
        counted();
      }, { once: true });
      counted();
      void pump();
      return Promise.all(landed).then((all) => all.every(Boolean));
    },

    /**
     * THE SHEET READER'S WRITER (data-sources C1b). The same road as a press, because both write
     * values the operator's production already connected: the local tree when unpublished, and
     * published the operator's door on the control slug, which takes only bound paths and whose
     * rows spend the ordinary command budget. A reader therefore writes only connected paths,
     * and only those whose cell changed (control/sheetSource.ts `sheetWrites`).
     *
     * A merge patch onto the NEWEST tree, never a replacement: a press or a feed that landed since
     * the read began keeps its own paths.
     */
    applySourcePatch: async (patch) => {
      if (!session.alive()) return false;
      const from = mode;
      if (!slug) return localWrite(from, applyPatch(part.get().liveData, patch));
      const skipped: string[] = [];
      let send = patch;
      for (const [path, until] of unbound) {
        if (until <= Date.now()) unbound.delete(path);
        if (until <= Date.now() || getPath(send, path) === undefined) continue;
        send = withoutPath(send, path);
        skipped.push(path);
      }
      // Published, the server's ANSWER is all this page holds, with no optimistic tree: a path the
      // row refuses must never sit in the local tree, where PREVIEW shows it and a Take airs it.
      // A reader is not a press, and waiting one round trip costs it nothing.
      while (Object.keys(send).length > 0) {
        const n = ++asked;
        try {
          answered(from, n, (await io.patchProductionDataBySlug(slug, send)) as JsonObject);
          break;
        } catch (error) {
          if (!session.alive() || from !== mode) return false;
          // The whole path: a Name/Value key may hold spaces ("Home score").
          const stray = /not a bound path: (.+)$/.exec((error as Error).message)?.[1]?.trim();
          if (stray && getPath(send, stray) !== undefined) {
            unbound.set(stray, Date.now() + UNBOUND_RETRY_MS);
            skipped.push(stray);
            if (!noted.has(stray)) io.note(`A field connected after publishing follows the Sheet once the production is published again (${stray}).`);
            noted.add(stray);
            send = withoutPath(send, stray);
            continue;
          }
          io.note(`The Sheet’s change was not written: ${(error as Error).message}`);
          void refresh();
          return false;
        }
      }
      if (from !== mode) return false;
      return skipped.length > 0 ? skipped : true;
    },

    readTree: async () => {
      if (!slug || part.get().optimistic) return;
      if (part.get().dataKey) return refresh();
      const from = mode;
      const n = ++asked;
      answered(from, n, (await io.patchProductionDataBySlug(slug, {})) as JsonObject);
    },

    holdServerTree: (from, tree) => {
      // Numbered as it arrives: a read still in flight left before it, so it is older.
      if (session.alive() && slug !== null && from === slug) hold(mode, ++asked, { liveData: tree, treeRead: true, optimistic: false });
    },

    refresh,

    poll: (ms, wanted) => (io.every ? io.every(ms, () => void (!wanted || wanted() ? refresh() : undefined)) : () => {}),

    /**
     * The dispatch: put the CHANGES on the wire, and nothing else.
     *
     * Diffing is not an optimisation. The log caps a production at 50 commands per 5 s (migration
     * 0008) and every row fans out over Realtime to the renderer and to every open operator page,
     * so a tree with one moving value must cost ONE row rather than one per bound graphic per
     * tick. The baseline starts empty on purpose: the first pass after a mode change reconciles
     * every bound field once, which is safe because these are absolute values.
     *
     * The tree and the key a dispatch reads are one moment's: a render's older tree is passed over,
     * so it can never pair with a newer key (a mode change sets both at once).
     */
    dispatch: (resolved, tree, send) => {
      if (!session.alive()) return;
      const { liveData, dataKey } = part.get();
      if (tree !== liveData) return;
      // PUBLISHED, the SERVER does this half: control_data_patch resolves the bindings and appends
      // the update rows itself, and the log follower brings them back. Dispatching locally too
      // would double every write. `undefined` = the key has not resolved yet, so we do not know
      // which world we are in and must not guess: guessing "offline" airs the stale local tree.
      if (dataKey !== null) return;
      if (tree !== unsentSeed) {
        if (io.startsFrom?.(tree)) {
          lastResolved = resolved;
          unsentSeed = tree;
          return;
        }
        // The same values written on purpose (Reset to seed) are sent, since the seed itself was not.
        if (unsentSeed && JSON.stringify(tree) === JSON.stringify(unsentSeed)) lastResolved = {};
        unsentSeed = null;
      }
      // Still the untouched seed: only a field connected since then differs, and it is sent.
      const changes = diffResolved(lastResolved, resolved);
      const graphics = Object.keys(changes);
      if (graphics.length === 0) return;
      lastResolved = resolved;
      void send([graphics.map((graphic) => ({ graphic, msg: { t: 'update' as const, data: changes[graphic] } }))], 'Data');
    },
  };
}

/** Whether a failed owner PATCH may land if sent again: the server gave no answer (a network
 *  failure, `unanswered`), timed out, was too busy (429) or failed itself (5xx). Anything else is
 *  its answer. */
function mayLandLater(error: unknown): boolean {
  const e = error as { unanswered?: unknown; status?: unknown; name?: unknown } | null;
  if (e?.unanswered === true || e?.name === 'TypeError') return true;
  const status = typeof e?.status === 'number' ? e.status : null;
  return status !== null && (status === 0 || status === 408 || status === 429 || status >= 500);
}

const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Whether `later` can fold into `earlier` as one merge patch. Not when `earlier` set a path to a
 *  value or removed it and `later` writes an object there: in order, that object replaces the path
 *  whole; folded, it would merge into the server's object and keep keys the operator removed. */
function foldsInto(earlier: JsonObject, later: JsonObject): boolean {
  return Object.entries(later).every(([key, value]) => !isObject(value) || !(key in earlier) || (isObject(earlier[key]) && foldsInto(earlier[key], value)));
}

/** Two merge patches as one: `later` applied after `earlier` (when `foldsInto` allows it). */
function composePatch(earlier: JsonObject, later: JsonObject): JsonObject {
  const out = { ...earlier };
  for (const [key, value] of Object.entries(later)) {
    const prior = out[key];
    out[key] = isObject(value) && isObject(prior) ? composePatch(prior, value) : value;
  }
  return out;
}

/** A merge patch without one of its paths, and without the branches that leaves empty: an empty
 *  object is itself a value to the operator door, which would refuse it. */
function withoutPath(patch: JsonObject, path: string): JsonObject {
  const [head, ...rest] = path.split('.');
  if (!(head in patch)) return patch;
  const out = { ...patch };
  const child = out[head];
  if (rest.length === 0 || typeof child !== 'object' || child === null || Array.isArray(child)) delete out[head];
  else {
    const inner = withoutPath(child, rest.join('.'));
    if (Object.keys(inner).length > 0) out[head] = inner;
    else delete out[head];
  }
  return out;
}
