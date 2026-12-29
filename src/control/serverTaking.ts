// A SERVER CUE'S TAKE STILL OUT (issue #2384): from the press until the page has drawn its answer.
//
// CasparCG answers a PLAY only once it has opened the file, so a big clip's Take is out for as long
// as the server takes to open it. Until the answer the page still draws the cue off air, and a
// second SPACE, TAKE, panel key or Play now would send a second Take that restarts the clip. While a
// cue is marked here every Take route does nothing instead (./verbDispatch.ts): an operator who
// presses again is asking for the same Take, and taking the clip off would undo the one they wanted.
// A press that takes the cue off (the page already draws it on air) is never held.
//
// The mark is set at the press, before anything is awaited, and let go one draw gap after the Take
// settles, so a press made before the page has drawn the cue on air is still held, as the panel
// relay holds a panel's Take (./panelRelay.ts `taking`). A Take can be several actions in turn (an
// Out first, after a move), each with its own wait, so the bound is only for one that never
// settles at all. Plain and Node-tested (scripts/server-taking.test.mjs);
// the page reads the part with `useStorePart`.

import { storePart, type StorePart } from './storePart.ts';
import { PRESS_DRAW_MS } from './panelFeedback.ts';
import { workerTimeout } from './workerTicker.ts';

/** Past several of the page's own waits for an action (playoutLink.ts ACT_TIMEOUT_MS, 9 s each). */
export const SERVER_TAKE_GUARD_MAX_MS = 60_000;

export interface ServerTaking {
  /** The cues whose Take is out, by cue id. */
  part: StorePart<ReadonlySet<string>>;
  /** Whether this cue's Take is out now. */
  has: (cueId: string) => boolean;
  /** Whether it still waits for its answer: `has` without the draw gap after it. For a reader of the
   *  live state itself, which holds the answer by then (a delete, ./removalAir.ts). */
  waits: (cueId: string) => boolean;
  /** Mark the cue from now until `take` settles and the page has drawn it. */
  mark: (cueId: string, take: Promise<unknown>) => void;
  /** All out was pressed: a Take of the cue pressed now is a new one (issue #4694). */
  release: (cueId: string) => void;
}

export function serverTaking(after: (ms: number, fn: () => void) => () => void = workerTimeout): ServerTaking {
  const part = storePart<ReadonlySet<string>>(new Set());
  /** Which mark each cue holds now: a later press of the same cue replaces it, and only the newest lets go. */
  const marks = new Map<string, { settled: boolean }>();
  const set = (cueId: string, on: boolean) => {
    const next = new Set(part.get());
    if (on) next.add(cueId);
    else next.delete(cueId);
    part.set(next);
  };
  return {
    part,
    has: (cueId) => part.get().has(cueId),
    waits: (cueId) => marks.get(cueId)?.settled === false,
    release: (cueId) => {
      if (marks.delete(cueId)) set(cueId, false);
    },
    mark: (cueId, take) => {
      const mark = { settled: false };
      marks.set(cueId, mark);
      set(cueId, true);
      const release = () => {
        if (marks.get(cueId) !== mark) return;
        marks.delete(cueId);
        set(cueId, false);
      };
      const bound = after(SERVER_TAKE_GUARD_MAX_MS, release);
      const settled = () => {
        bound();
        mark.settled = true;
        after(PRESS_DRAW_MS, release);
      };
      take.then(settled, settled);
    },
  };
}
