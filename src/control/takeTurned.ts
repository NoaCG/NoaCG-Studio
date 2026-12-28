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
/** The same for a press that ends a card, as Clear or Next can: the page draws it off once an output
 *  says the exit has run. */
export const OWN_END_MS = 4000;

/** What a press on the button does, as far as air is concerned: `on` and `off` say how the cue or
 *  folder stands, and anything else names a One-by-one folder's step. */
export type TakeMeaning = string;

/** A step's meaning is its whole content: another page taking the folder's next cue leaves the button
 *  saying NEXT and moves what it takes. */
export const takeMeaning = (up: boolean, step: FolderStep | null): TakeMeaning => (step ? JSON.stringify(step) : up ? 'on' : 'off');

/** What a press names, and what the button stands for: a held folder, or a cue on its graphic. */
export interface TakeParty {
  cueId?: string | null;
  graphic?: string | null;
  folderId?: string | null;
}

/** Where this page's own press on `pressed` leads the button, or null when it does not concern it: a
 *  press on something else must not explain what another screen does to the button's cue. */
export function leadsButton(button: TakeParty, action: 'take' | 'out', pressed: TakeParty): 'on' | 'off' | null {
  const own = action === 'take' ? 'on' : 'off';
  if (button.folderId) return pressed.folderId === button.folderId ? own : null;
  if (pressed.cueId && pressed.cueId === button.cueId) return own;
  // Another cue of the same graphic replaces the button's, and that graphic's Out takes it off.
  return pressed.graphic && pressed.graphic === button.graphic ? 'off' : null;
}

export interface TakeTurned {
  /** The button as this render drew it, for the selected cue or held folder. */
  drew: (target: string | null, meaning: TakeMeaning) => void;
  /** This page's operator pressed something that leads the button drawn now to `to`. The first such
   *  change uses it up, and another target drops it. A One-by-one step is drawn in several changes, so
   *  there it stands for its whole time: another page's step inside it is the one case missed. */
  asked: (to: 'on' | 'off') => void;
  /** This page's operator pressed what ends the button's graphic: an `off` that may come late. */
  ended: () => void;
  /** This page's operator changed what the button plays, as with a folder's mode: the next drawing,
   *  and only that one, shows their own change. */
  edited: () => void;
  /** What a press of `target` made at `at` (an event's timeStamp) would answer wrongly, else null. */
  held: (target: string, at: number) => 'on' | 'off' | 'step' | null;
}

export function takeTurned(now: () => number): TakeTurned {
  let drawn: { target: string | null; meaning: TakeMeaning } | null = null;
  let turnedAt: number | null = null;
  let own: { at: number; to: 'on' | 'off'; ms: number } | null = null;
  let editing = false;
  return {
    drew: (target, meaning) => {
      const edit = editing;
      editing = false;
      if (drawn && drawn.target === target && drawn.meaning === meaning) return;
      const same = drawn !== null && drawn.target === target;
      drawn = { target, meaning };
      if (!same) own = null;
      const stepped = meaning !== 'on' && meaning !== 'off';
      const mine = edit || (own !== null && now() - own.at < (stepped ? OWN_TURN_MS : own.ms) && (stepped || own.to === meaning));
      if (mine && !stepped) own = null;
      turnedAt = same && !mine ? now() : null;
    },
    asked: (to) => { own = { at: now(), to, ms: OWN_TURN_MS }; },
    ended: () => { own = { at: now(), to: 'off', ms: OWN_END_MS }; },
    edited: () => { editing = true; },
    held: (target, at) => {
      if (turnedAt === null || drawn?.target !== target || at >= turnedAt + TURN_HOLD_MS) return null;
      return drawn.meaning === 'on' || drawn.meaning === 'off' ? drawn.meaning : 'step';
    },
  };
}

/** Why the press did nothing, and what to press instead. */
export function turnedNote(name: string, now: 'on' | 'off' | 'step'): string {
  if (now === 'on') return `${name} had just gone on air, so that press did nothing. Press Out, or press again, to take it off.`;
  // Says what the button did, not that it left air: a Take that was dropped turns it back too, and never aired.
  if (now === 'off') return `The button for ${name} had just changed back to Take, so that press did nothing. Press again to take it.`;
  return `${name} had just moved on, so that press did nothing. Press again for its next step.`;
}
