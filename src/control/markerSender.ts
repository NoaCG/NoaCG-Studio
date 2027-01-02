// THE LIVE MARKER FROM A SENDER'S ANSWERS (#1696, #1713): one sender's Takes and Outs, numbered at
// the press, and the marker written from what each came to (./graphicVerbs.ts): a failed press gives
// back what stood before it, a late older answer never marks over a newer press, and on protocol 1
// the last answer stands (#1721). The folds are ./liveCue.ts's; this is their bookkeeping.
//
// ON THE NUMBERED LOG THE ROWS SAY WHAT CAME LAST (#4565). An answer does not say on which side of
// another screen's command its press landed; the log does. So this page's own cue rows count too:
// the last cue row heard on a graphic is what the marker names, unless a newer press of this page is
// still out, or was answered as landed and its row is still to come. Another screen's row is always
// applied at once, so a row that never comes freezes nothing. Protocol 1 hears rows on two roads,
// not always in commit order: there the answers decide, except for a press whose own row was heard
// before another screen's.
//
// Runtime imports carry `.ts` so Node resolves them (scripts/marker-sender.test.mjs,
// scripts/graphic-verbs.test.mjs); everything else is a type.

import type { ControlSendItem } from './hostedControl';
import { mintOid, oidOf } from './commandRoads.ts';
import { answerMarker, foreignMarker, landedLate, markerOut, ownRow, ownRowHeard, pressMarker, withoutOwnMarkers, type LiveCueMap, type MarkerBook } from './liveCue.ts';

/** One marker press: its graphic, its number, the cue it names (null for an Out), the batch it left
 *  in and the id its row carries. */
export type MarkerSent = { graphic: string; n: number; cue: string | null; batch: number; oid: string };

export interface MarkerSenderDeps {
  /** The live marker as the page holds it now. */
  live: () => LiveCueMap;
  /** Move the marker for one graphic. */
  mark: (graphic: string, cue: string | null) => void;
  /** Whether this sender's sends go in order per graphic (protocol 2). */
  ordered: () => boolean;
  /** Whether the page still catches up on rows from before it opened: one heard then may be older than its presses. */
  catchingUp?: () => boolean;
  /** The id a marker press is sent with (a test names it after the press's number). */
  mintOid?: (n: number) => string;
}

export function createMarkerSender(deps: MarkerSenderDeps) {
  let markers: MarkerBook = {};
  let markerPresses = 0;
  /** Per graphic, the number of this sender's newest marker press known to have landed. */
  const newestLanded = new Map<string, number>();
  /** Marker presses that got no answer, by the id their marker was minted with: heard later, one
   *  newer than every press known to have landed on its graphic landed after all. A row heard
   *  before the send gave up already made it a landing (hostedControl.ts `heard`). */
  const unanswered = new Map<string, MarkerSent>();
  /** This sender's marker presses by the id they went with (bounded, the oldest go first): their
   *  rows are this sender's to write, and every other cue row is somebody else's. */
  const own = new Map<string, MarkerSent>();
  /** Those whose row was heard. The page's "already applied" cannot say it: an own press is applied
   *  as it is sent. */
  const rowsHeard = new Set<string>();
  /** Presses answered as landed whose row is still to come, by id; `over`: another screen's cue row
   *  was heard on the graphic since the answer. */
  const toCome = new Map<string, { graphic: string; n: number; over: boolean }>();
  /** Per graphic, the presses not answered yet, each with its cue: a row settles a press for the marker, not for this. */
  const waiting = new Map<string, Map<number, string | null>>();
  /** Per graphic, the newest press of this sender that a heard cue is newer than: another screen's (not its Out), or
   *  a later press of its own. */
  const heardAfter = new Map<string, number>();
  /** Per graphic, the cues whose Take got no answer, by their press, until something newer is known to be there. */
  const lost = new Map<string, Map<string, number>>();
  /** Those who wait for presses to be answered, by what of them is still out. */
  const watchers = new Set<{ graphic: string; left: Set<number>; done: () => void }>();
  const overtake = (graphic: string, n: number) => {
    const cues = lost.get(graphic);
    if (cues) for (const [cue, press] of cues) if (press <= n) cues.delete(cue);
  };
  const landedOn = (graphic: string, n: number) => {
    newestLanded.set(graphic, Math.max(newestLanded.get(graphic) ?? 0, n));
    overtake(graphic, n);
  };

  /** Settle them with what the send came to, and move the marker where the answers leave it. */
  const answer = (sent: readonly MarkerSent[], landed: (m: MarkerSent) => boolean): void => {
    const ordered = deps.ordered();
    for (const m of sent) {
      const reached = landed(m);
      const others = waiting.get(m.graphic);
      others?.delete(m.n);
      if (others?.size === 0) waiting.delete(m.graphic);
      if (reached) {
        landedOn(m.graphic, m.n);
        if (!rowsHeard.has(m.oid)) toCome.set(m.oid, { graphic: m.graphic, n: m.n, over: false });
        // Bounded: an unpublished press, or one of a log a republish ended, has no row.
        for (const oid of toCome.keys()) if (toCome.size > 256) toCome.delete(oid);
      }
      const step = answerMarker(markers, deps.live(), m.graphic, m.n, reached, ordered);
      markers = step.book;
      if (step.write !== undefined) deps.mark(m.graphic, step.write);
    }
    for (const w of watchers) {
      for (const m of sent) if (m.graphic === w.graphic) w.left.delete(m.n);
      if (w.left.size > 0) continue;
      watchers.delete(w);
      w.done();
    }
  };

  return {
    /** Number a send's markers at its press, batch by batch (each lands or fails on its own), and
     *  give each its id, which the send keeps (hostedControl.ts `sendControlVerb`). */
    stamp(batches: ControlSendItem[][]): { batches: ControlSendItem[][]; pressed: MarkerSent[] } {
      const pressed: MarkerSent[] = [];
      const stamped = batches.map((batch, index) =>
        batch.map((item) => {
          if (item.msg.t !== 'cue') return item;
          const n = (markerPresses += 1);
          const oid = deps.mintOid?.(n) ?? mintOid();
          pressed.push({ graphic: item.graphic, n, cue: item.msg.cue ?? null, batch: index, oid });
          return { ...item, msg: { ...item.msg, oid } };
        }),
      );
      return { batches: stamped, pressed };
    },
    /** Book them out, once nothing before the answer can throw. */
    press(pressed: readonly MarkerSent[]): void {
      const live = deps.live();
      for (const m of pressed) {
        markers = pressMarker(markers, live, m.graphic, m.n, m.cue);
        own.set(m.oid, m);
        waiting.set(m.graphic, (waiting.get(m.graphic) ?? new Map<number, string | null>()).set(m.n, m.cue));
      }
      for (const old of own.keys()) {
        if (own.size <= 1024) break;
        own.delete(old);
        rowsHeard.delete(old);
      }
    },
    answer,
    /** A send that failed after `landed` batches: their markers landed, unless one of them skipped
     *  the graphic, and the rest go back. `uncertain` (no answer): the failed batch's may still
     *  commit, and its row heard later lands it (`heardOwn`). */
    failed(sent: readonly MarkerSent[], landed: number, skipped: readonly string[], uncertain: boolean): void {
      answer(sent, (m) => m.batch < landed && !skipped.includes(m.graphic));
      if (!uncertain) return;
      for (const m of sent) {
        if (m.batch !== landed || !m.cue || m.n <= Math.max(newestLanded.get(m.graphic) ?? 0, heardAfter.get(m.graphic) ?? 0)) continue;
        lost.set(m.graphic, (lost.get(m.graphic) ?? new Map()).set(m.cue, m.n));
      }
      // On the numbered log a row already heard has landed it.
      for (const m of sent) if (m.batch === landed && !(deps.ordered() && rowsHeard.has(m.oid))) unanswered.set(m.oid, m);
      // Bounded: the oldest go first, as with every remembered id (commandRoads.ts).
      for (const oid of unanswered.keys()) if (unanswered.size > 256) unanswered.delete(oid);
    },
    /** This sender's own cue rows among those heard back: each moves the marker as the header says.
     *  Returns the presses that got no answer and landed after all, with no newer press of this
     *  page landed over them. */
    heardOwn(items: readonly { graphic: string; msg: { t: string } }[]): MarkerSent[] {
      const late: MarkerSent[] = [];
      for (const item of items) {
        const oid = item.msg.t === 'cue' ? oidOf(item.msg) : null;
        const m = oid ? own.get(oid) : undefined;
        if (!oid || !m || m.graphic !== item.graphic) continue;
        const again = rowsHeard.has(oid);
        rowsHeard.add(oid);
        toCome.delete(oid);
        const wasLost = unanswered.delete(oid);
        overtake(m.graphic, m.n);
        heardAfter.set(m.graphic, Math.max(heardAfter.get(m.graphic) ?? 0, m.n - 1));
        if (deps.ordered()) {
          if (again) continue;
          const stands = [...toCome.values()].some((p) => p.graphic === m.graphic && p.n > m.n && !p.over);
          const step = ownRow(markers, deps.live(), m.graphic, m.n, m.cue, stands);
          markers = step.book;
          if (step.write !== undefined) deps.mark(m.graphic, step.write);
          if (wasLost && !stands) late.push(m);
          continue;
        }
        markers = ownRowHeard(markers, m.graphic, m.n);
        if (!wasLost) continue;
        // A newer press of this page landed: it stands over this one, on air and on the marker. A row
        // heard after a newer press's answer says nothing here of which committed last, and the one
        // that got no answer is the likelier first.
        if ((newestLanded.get(m.graphic) ?? 0) > m.n) continue;
        landedOn(m.graphic, m.n);
        markers = landedLate(markers, m.graphic, m.n, m.cue);
        // A newer press still out decides with its own answer, and puts this one back if it fails.
        if (!markers[m.graphic]?.out.some((p) => p.n > m.n)) deps.mark(m.graphic, m.cue);
        late.push(m);
      }
      return late;
    },
    /**
     * The rows the page still applies: all but this sender's own cue markers, which `heardOwn` and
     * its answers write (applied, a late row of an older press would put its cue back over a newer
     * one, #1696). Rows count in their order, so they are handed over one at a time.
     * Every other cue row the page applies now (another screen's, or one from an earlier mount of
     * the page) is what stands over this sender's presses out there until one lands: a failure
     * gives it back. `applied`: the page already applied it, so a second arrival moves nothing.
     */
    withoutOwn<T extends { graphic: string; msg: { t: string } }>(items: readonly T[], applied?: (msg: unknown) => boolean, foreign?: (graphic: string, cue: string | null) => void): T[] {
      const rest = withoutOwnMarkers(items, (item) => own.has(oidOf(item.msg) ?? ''));
      for (const item of rest) {
        if (item.msg.t !== 'cue' || applied?.(item.msg)) continue;
        const cue = (item.msg as { cue?: string | null }).cue ?? null;
        markers = foreignMarker(markers, item.graphic, cue);
        if (cue && !deps.catchingUp?.()) {
          heardAfter.set(item.graphic, markerPresses);
          lost.delete(item.graphic);
        }
        for (const p of toCome.values()) if (p.graphic === item.graphic) p.over = true;
        foreign?.(item.graphic, cue);
      }
      return rest;
    },
    /** The cue the layer holds once this sender's presses out there land: the newest marker press
     *  still out on it that no row heard stands over, else the live marker as it stands. */
    onLayer(graphic: string): string | null {
      const out = markerOut(markers, graphic);
      return out !== undefined ? out : (deps.live()[graphic] ?? null);
    },
    /** The cue of the last press or row known to have landed there: the live marker moves at a press,
     *  before any answer. */
    heardUp(graphic: string): string | null {
      const track = markers[graphic];
      return !track ? (deps.live()[graphic] ?? null) : track.landed ? track.landed.cue : track.before;
    },
    /** Whether this sender's Take of the cue there got no answer, and nothing newer is known to be there: no later
     *  press landed, and no other screen's cue was heard since it left. It may be what airs, whatever the marker says. */
    mayBeUp: (graphic: string, cue: string): boolean => !!lost.get(graphic)?.has(cue),
    /** The graphics a marker press of this page is out on, its answer not back yet. */
    out: (): string[] => [...waiting.keys()],
    /** What this page's presses out there name, the newest last; null for an Out. */
    outOn: (graphic: string): (string | null)[] => [...(waiting.get(graphic)?.values() ?? [])],
    /** Once every press out there now is answered and the marker stands as that left it. */
    answered: (graphic: string): Promise<void> => {
      const left = new Set(waiting.get(graphic)?.keys());
      return left.size ? new Promise((done) => { watchers.add({ graphic, left, done }); }) : Promise.resolve();
    },
    /** Those of them where one of the presses is a Take, also with an Out of it out behind. */
    takesOut: (): string[] => [...waiting].filter(([, presses]) => [...presses.values()].some((cue) => cue !== null)).map(([graphic]) => graphic),
  };
}

export type MarkerSender = ReturnType<typeof createMarkerSender>;
