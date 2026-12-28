// A PRESS ON A TAKE BUTTON THAT CHANGED UNDER IT DOES NOTHING (#4835). The button is a toggle
// (./verbDispatch.ts), and another computer can turn it: two operators have one cue selected, one
// takes it, and the other's click 60 ms later, meant as a Take, met TAKE OFF and took it off air. The
// other way round it put back on air what had just gone off. So the page remembers when the press's
// meaning last changed AS DRAWN, and a click or SPACE made before that or just after it is answered
// in words. Out and All out never ask here, nor does a panel's key.
//
// A change this page's operator just asked for is no surprise. Everything else is: another computer,
// a panel, a timed step, a graphic that clears itself, and an answer that came long after its press.
// A route that forgets to say `asked` costs one explained press, never the wrong verb.
// Runs in Node (scripts/verb-dispatch.test.mjs).

import type { FolderStep } from './folderStep';

/** How long after the change a press still answers the old button. A choice, not measured on people:
 *  longer than it takes to stop a press already begun, short enough to press again. */
export const TURN_HOLD_MS = 700;
/** How long after this page's own press a change is that press's doing. */
export const OWN_TURN_MS = 1000;

/** What a press on the button does, as far as air is concerned: `on` and `off` say how the cue or
 *  folder stands, and anything else names a One-by-one folder's step. */
export type TakeMeaning = string;

/** A step's meaning is its whole content: another page taking the folder's next cue leaves the button
 *  saying NEXT and moves what it takes. */
export const takeMeaning = (up: boolean, step: FolderStep | null): TakeMeaning => (step ? JSON.stringify(step) : up ? 'on' : 'off');

export interface TakeTurned {
  /** The button as this render drew it, for the selected cue or held folder. */
  drew: (target: string | null, meaning: TakeMeaning) => void;
  /** This page's operator pressed something that can turn it: to `on`, to `off`, or, unnamed, any way. */
  asked: (to?: 'on' | 'off') => void;
  /** What a press of `target` made at `at` (an event's timeStamp) would answer wrongly, else null. */
  held: (target: string, at: number) => 'on' | 'off' | 'step' | null;
}

export function takeTurned(now: () => number): TakeTurned {
  let drawn: { target: string | null; meaning: TakeMeaning } | null = null;
  let turnedAt: number | null = null;
  let own: { at: number; to?: 'on' | 'off' } | null = null;
  return {
    drew: (target, meaning) => {
      if (drawn && drawn.target === target && drawn.meaning === meaning) return;
      const same = drawn !== null && drawn.target === target;
      drawn = { target, meaning };
      const mine = own !== null && now() - own.at < OWN_TURN_MS && (own.to === undefined || own.to === meaning);
      turnedAt = same && !mine ? now() : null;
    },
    asked: (to) => { own = { at: now(), to }; },
    held: (target, at) => {
      if (turnedAt === null || drawn?.target !== target || at >= turnedAt + TURN_HOLD_MS) return null;
      return drawn.meaning === 'on' || drawn.meaning === 'off' ? drawn.meaning : 'step';
    },
  };
}

/** Why the press did nothing, and what to press instead. */
export function turnedNote(name: string, now: 'on' | 'off' | 'step'): string {
  if (now === 'on') return `${name} had just gone on air, so that press did nothing. Press again to take it off, or press Out.`;
  if (now === 'off') return `${name} had just gone off air, so that press did nothing. Press again to take it.`;
  return `${name} had just moved on, so that press did nothing. Press again for its next step.`;
}
