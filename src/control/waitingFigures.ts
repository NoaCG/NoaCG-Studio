// FIGURES THAT WAIT FOR UPDATE (docs/work-specs/dashboard-pages/waiting-rules.md): what a plus or minus that goes to
// PREVIEW left in a cue, and which figure on air it was counted from. The figure itself is the cue's own text, which
// Update sends as it sends any text; this remembers only what makes it safe to send. A figure on air that is
// another one by then, or may be, is a point, a reset or a correction made since (S5).
//
// Nothing here is kept through a reload: the figure is then plain text of the cue.
//
// Runtime imports carry `.ts`, so scripts/waiting-figures.test.mjs runs it in Node.

import { storePart, type StorePart } from './storePart.ts';

export interface WaitingFigure {
  graphic: string;
  cueId: string;
  key: string;
  /** What waits: what the cue holds now. */
  figure: string;
  /** Every figure the presses made on the way: an Undo of one of them goes back to another. */
  steps: ReadonlySet<string>;
  /** What was on air as it was counted, and what an Update of it with no answer may have put there. */
  from: ReadonlySet<string>;
  /** The newest press to air, without an answer then, that the operator counted on from knowingly. */
  after: number;
  /** The press number of an Update of it that got no answer. */
  unsure?: number;
  /** An older copy that the cue held before the first press: an Undo of them all puts it back, and it is not on air. */
  over?: string;
  /** No figure that waits, only one that an Update must ask about: that older copy, back after the Undo, or one that a
   *  press on air replaced and the cue still holds. The next count starts from air. */
  stale?: 'copy' | 'replaced';
}

export interface WaitingFigures {
  /** By cue and field (`waitingAt`): what the buttons draw. */
  part: StorePart<Readonly<Record<string, WaitingFigure>>>;
  of: (cueId: string, key: string) => WaitingFigure | undefined;
  /** What waits in this cue. */
  inCue: (cueId: string) => WaitingFigure[];
  /** A press counted. `over`: the older copy that the cue held then, where the count was from air. Returns what takes it back where the cue did not take the figure. */
  put: (of: Pick<WaitingFigure, 'graphic' | 'cueId' | 'key' | 'figure'>, counted: { from: string; after: number; over?: string }) => () => void;
  /** An Update, or a Take, sent it and it landed; or it waits no more. */
  over: (cueId: string, keys: readonly string[]) => void;
  /** A press on air made another figure, which the cue gets once it is saved: an Update meanwhile asks. */
  replaced: (w: WaitingFigure) => void;
  /** An Update of these got no answer. */
  unsure: (cueId: string, figures: Readonly<Record<string, string>>, stamp: number) => void;
  /** That Update was heard after all. */
  heard: (stamp: number) => void;
  /** The cue as it reads now: the figures that something else replaced, which no longer wait. `airs`: what is on air. */
  read: (cueId: string, values: Readonly<Record<string, string>>, airs: (w: WaitingFigure) => string | undefined) => { was: WaitingFigure; now: string }[];
  /** A press that did not count, until the next one of the figure does or an Update has said so. */
  missed: { add: (cueId: string, key: string) => void; has: (cueId: string, key: string) => boolean; over: (cueId: string, keys?: readonly string[]) => void };
}

export const waitingAt = (cueId: string, key: string): string => `${cueId}:${key}`;

export function createWaitingFigures(): WaitingFigures {
  const part = storePart<Readonly<Record<string, WaitingFigure>>>({});
  const misses = new Set<string>();
  const set = (at: string, next: WaitingFigure | undefined) => {
    const { [at]: was, ...others } = part.get();
    if (was !== next) part.set(next ? { ...others, [at]: next } : others);
  };
  const inCue = (cueId: string) => Object.values(part.get()).filter((w) => w.cueId === cueId);
  return {
    part,
    of: (cueId, key) => part.get()[waitingAt(cueId, key)],
    inCue,
    put: (of, { from, after, over }) => {
      const at = waitingAt(of.cueId, of.key);
      const was = part.get()[at];
      set(at, { ...of, steps: new Set([...(was?.steps ?? []), of.figure]), from: was?.from ?? new Set([from]), after: Math.max(after, was?.after ?? 0), over: was ? was.over : over });
      return () => set(at, was);
    },
    over: (cueId, keys) => { for (const key of keys) set(waitingAt(cueId, key), undefined); },
    replaced: (w) => set(waitingAt(w.cueId, w.key), { ...w, from: new Set(), unsure: undefined, stale: 'replaced' }),
    unsure: (cueId, figures, stamp) => {
      for (const w of inCue(cueId)) if (figures[w.key] === w.figure) set(waitingAt(cueId, w.key), { ...w, from: new Set([...w.from, w.figure]), unsure: stamp, stale: undefined });
    },
    heard: (stamp) => { for (const w of Object.values(part.get())) if (w.unsure === stamp) set(waitingAt(w.cueId, w.key), undefined); },
    read: (cueId, values, airs) =>
      inCue(cueId).flatMap((was) => {
        const now = values[was.key] ?? '';
        if (now === was.figure) return [];
        const at = waitingAt(cueId, was.key);
        // Undo of one press leaves what the press before it made, and Undo of them all what was on air. The same
        // figure on air is a straight press that got there.
        if (was.steps.has(now) && !was.from.has(now) && airs(was) !== now) { set(at, { ...was, figure: now, unsure: undefined, stale: undefined }); return []; }
        // Update would put an older copy over what is on air: it asks.
        if (now === was.over && airs(was) !== now) { set(at, { ...was, figure: now, from: new Set(), unsure: undefined, stale: 'copy' }); return []; }
        set(at, undefined);
        return was.stale === 'copy' || was.from.has(now) ? [] : [{ was, now }];
      }),
    missed: {
      add: (cueId, key) => void misses.add(waitingAt(cueId, key)),
      has: (cueId, key) => misses.has(waitingAt(cueId, key)),
      over: (cueId, keys) => { for (const at of misses) if (keys ? keys.some((key) => at === waitingAt(cueId, key)) : at.startsWith(waitingAt(cueId, ''))) misses.delete(at); },
    },
  };
}
