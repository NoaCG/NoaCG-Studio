// THE TAKES STILL OUT, by graphic (#4685): what a live card's Play is held by. A press of Play while a
// Take of its graphic from this page is still being sent, or was never answered, would send a second one,
// so the card offers none. It never holds an Out, and no send waits on it: it only listens to what
// ./graphicVerbs.ts sends. The session's `air` part stays the one owner of what is on air.

import { storePart } from './storePart.ts';
import { UNCONFIRMED_MS } from './dockPress.ts';

export type TakeOut = 'sending' | 'unanswered';

/** What a Take came to, as far as this asks (./graphicVerbs.ts `GraphicTake`). */
interface TakeAnswer {
  ok: boolean;
  uncertain?: true;
}

export interface TakesOut {
  /** By graphic: a new map after every change. */
  get: () => ReadonlyMap<string, TakeOut>;
  subscribe: (listener: () => void) => () => void;
  /** The one of this cue, where its graphic may have several. */
  of: (cueId: string) => TakeOut | undefined;
  /** Follow one Take until its answer; with none, for as long as its command may still be heard. */
  follow: (graphic: string, cueId: string, sent: Promise<TakeAnswer | null>) => void;
  /** An Out or All out leaves now. Call what it answers once that landed, with the graphics it took off: their
   *  Takes pressed before it are over, and none pressed since. */
  ending: () => (cleared: readonly string[]) => void;
  /** What is on air as the page has it: a Take never answered is over once its cue is up, or once another
   *  cue was heard there since. */
  reconcile: (live: Readonly<Record<string, string | null | undefined>>) => void;
  dispose: () => void;
}

export function createTakesOut(io: {
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
  /** The cue last heard on a graphic (./graphicVerbs.ts `heardUp`). Absent: another cue ends nothing. */
  heardUp?: (graphic: string) => string | null;
  /** How many cue rows of other screens were heard on a graphic (`othersHeard`). */
  others?: (graphic: string) => number;
  /** The cue there once this page's presses still out land (`onLayer`): a marker that a failed Take gave back
   *  says nothing while an Out before it is on its way. Absent: the marker is believed. */
  next?: (graphic: string) => string | null;
  /** This cue's Take with no answer was ended by an Out or by another cue. */
  ended?: (cueId: string) => void;
}): TakesOut {
  const part = storePart<ReadonlyMap<string, TakeOut>>(new Map());
  let takes: { graphic: string; cueId: string; state: TakeOut; timer?: unknown; heard?: string | null }[] = [];
  const say = () => {
    const now = new Map<string, TakeOut>();
    // One still being sent says more than an older one that was not answered.
    for (const t of takes) if (now.get(t.graphic) !== 'sending') now.set(t.graphic, t.state);
    const was = part.get();
    if (was.size !== now.size || [...now].some(([g, s]) => was.get(g) !== s)) part.set(now);
  };
  const over = (which: (t: (typeof takes)[number]) => boolean) => {
    for (const t of takes) if (which(t) && t.timer !== undefined) io.clearTimeout(t.timer);
    takes = takes.filter((t) => !which(t));
    say();
  };
  /** Over by what somebody pressed, not by an answer or the time. */
  const end = (which: (t: (typeof takes)[number]) => boolean) => {
    const ended = takes.filter(which);
    over(which);
    for (const t of ended) io.ended?.(t.cueId);
  };
  return {
    get: part.get,
    subscribe: part.subscribe,
    of: (cueId) => takes.filter((t) => t.cueId === cueId).pop()?.state,
    follow(graphic, cueId, sent) {
      const take: (typeof takes)[number] = { graphic, cueId, state: 'sending' };
      const others = io.others?.(graphic);
      takes.push(take);
      say();
      const done = () => over((t) => t === take);
      void sent.then((answer) => {
        if (answer?.ok || !answer?.uncertain || !takes.includes(take)) return done();
        take.state = 'unanswered';
        // Another screen's cue heard while it was on its way counts as heard since: this page's own would
        // have ended its sending. `reconcile` finds it.
        take.heard = io.others?.(graphic) === others ? io.heardUp?.(graphic) : undefined;
        take.timer = io.setTimeout(done, UNCONFIRMED_MS);
        say();
      }, done);
    },
    ending() {
      const before = [...takes];
      return (cleared) => end((t) => before.includes(t) && cleared.includes(t.graphic));
    },
    reconcile(live) {
      if (!takes.some((t) => t.state === 'unanswered')) return;
      over((t) => t.state === 'unanswered' && live[t.graphic] === t.cueId && (!io.next || io.next(t.graphic) === t.cueId));
      if (!io.heardUp) return;
      // What was up before it may still be: only a cue heard since says that this Take is not what airs.
      for (const t of takes) {
        if (t.state !== 'unanswered') continue;
        const heard = io.heardUp(t.graphic);
        if (heard === t.heard) continue;
        t.heard = heard;
        if (heard) end((x) => x === t);
      }
    },
    dispose: () => over(() => true),
  };
}
