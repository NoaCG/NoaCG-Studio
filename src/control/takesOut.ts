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
  /** The cue of this graphic's newest Take with no answer, unless a later one landed. */
  newest: (graphic: string) => string | undefined;
  /** Follow one Take until its answer; with none, for as long as its command may still be heard. `press`: its
   *  place among the page's presses (./graphicVerbs.ts `pressed`). */
  follow: (graphic: string, cueId: string, sent: Promise<TakeAnswer | null>, press?: number) => void;
  /** A press of this page took the graphic off, whichever button made it: the Takes there pressed before it are
   *  over, and none pressed since. */
  off: (graphic: string, press: number) => void;
  /** What is on air as the page has it: a Take never answered is over once its cue is up, or once another
   *  cue was heard there since. */
  reconcile: (live: Readonly<Record<string, string | null | undefined>>) => void;
  /** Asked as an Out of this graphic is pressed. What it returns is called once that Out landed: the Takes
   *  pressed before it and never answered are over, since the Out is after them in the log. */
  before: (graphic: string) => () => void;
  dispose: () => void;
}

export function createTakesOut(io: {
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
  /** Whether a cue's Take with no answer may still be what airs (./graphicVerbs.ts `mayBeUp`): something newer that
   *  landed there, or another screen's cue, ends it. Absent: neither does. */
  mayBeUp?: (graphic: string, cueId: string) => boolean;
  /** The cue there once this page's presses still out land (`onLayer`): a marker that a failed Take gave back
   *  says nothing while an Out before it is on its way. Absent: the marker is believed. */
  next?: (graphic: string) => string | null;
  /** This cue's Take with no answer was ended by an Out or by another cue. */
  ended?: (cueId: string) => void;
}): TakesOut {
  const part = storePart<ReadonlyMap<string, TakeOut>>(new Map());
  let takes: { graphic: string; cueId: string; state: TakeOut; press: number; timer?: unknown; passed?: true }[] = [];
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
    newest: (graphic) => takes.filter((t) => t.graphic === graphic && !t.passed).pop()?.cueId,
    follow(graphic, cueId, sent, press = 0) {
      const take: (typeof takes)[number] = { graphic, cueId, state: 'sending', press };
      takes.push(take);
      say();
      const done = () => over((t) => t === take);
      void sent.then((answer) => {
        if (answer?.ok) for (const t of takes.slice(0, takes.lastIndexOf(take))) if (t.graphic === graphic) t.passed = true;
        if (answer?.ok || !answer?.uncertain || !takes.includes(take)) return done();
        take.state = 'unanswered';
        take.timer = io.setTimeout(done, UNCONFIRMED_MS);
        say();
      }, done);
    },
    off: (graphic, press) => end((t) => t.graphic === graphic && t.press < press),
    reconcile(live) {
      if (!takes.some((t) => t.state === 'unanswered')) return;
      over((t) => t.state === 'unanswered' && live[t.graphic] === t.cueId && (!io.next || io.next(t.graphic) === t.cueId));
      if (io.mayBeUp) end((t) => t.state === 'unanswered' && !io.mayBeUp!(t.graphic, t.cueId));
    },
    before(graphic) {
      const older = takes.filter((t) => t.graphic === graphic);
      return () => over((t) => t.state === 'unanswered' && older.includes(t));
    },
    dispose: () => over(() => true),
  };
}
