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
//
// The production page imports it; the exported controller (productionControllerHtml.ts), one
// self-contained file, carries its source (`TAKE_TURNED_PAGE_JS`). So `takeTurned`, `turnedNote` and
// `endsCard` each read nothing outside their own body, their arguments aside, and use no syntax the
// build lowers into a helper (no `?.`, no `??`, no spread), as livePress.ts does.
// Runs in Node (scripts/verb-dispatch.test.mjs, scripts/controller-take.test.mjs).

import type { FolderStep } from './folderStep';

/** How long after the change a press still answers the old button. A choice, not measured on people:
 *  longer than it takes to stop a press already begun, short enough to press again. */
export const TURN_HOLD_MS = 700;
/** How long after this page's own press a change is that press's doing. */
export const OWN_TURN_MS = 1000;
/** The same for a press that ends a card, as Clear or Next can: the page draws it off once an output
 *  says the exit has run. */
export const OWN_END_MS = 4000;
/** The three as `takeTurned` takes them. */
export const TURN_TIMES = { hold: TURN_HOLD_MS, own: OWN_TURN_MS, ownEnd: OWN_END_MS };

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

/** What a folder plays: its mode and its cues in order. An edit of the rundown moves a One-by-one step
 *  by changing this, and nothing on air ever does. Null for a cue. */
export type FolderList = string | null;

export function folderListOf(rundown: { cues?: readonly { id: string; sourceId: string; folderId?: string }[]; folders?: readonly { id: string; mode?: string }[] }, folderId: string): string {
  const folder = (rundown.folders ?? []).find((f) => f.id === folderId);
  return JSON.stringify([folder?.mode ?? null, ...(rundown.cues ?? []).filter((c) => c.folderId === folderId).map((c) => [c.id, c.sourceId])]);
}

export interface TakeTurned {
  /** The button as this render drew it, for the selected cue or held folder. */
  drew: (target: string | null, meaning: TakeMeaning, list?: FolderList) => void;
  /** This page's operator pressed something that leads the button drawn now to `to`. The first such
   *  change uses it up, and another target drops it. A One-by-one step is drawn in several changes, so
   *  there it stands for its whole time: another page's step inside it is the one case missed. */
  asked: (to: 'on' | 'off') => void;
  /** This page's operator pressed what ends the button's graphic: an `off` that may come late. */
  ended: () => void;
  /** This page's operator edited the held folder's list to this one, or gave that up (null). The change to
   *  exactly this list is theirs, whenever it is drawn: a store's own announcement can draw it first. */
  edited: (list: FolderList) => void;
  /** The cursor went to `target` by itself, as when the row it was on was removed (#5014): a press meant for
   *  the row before is held too, though the button now stands for another. */
  moved: (target: string) => void;
  /** The operator picked a row, also the one the cursor had just gone to: the next press is meant for it. */
  picked: () => void;
  /** What a press of `target` made at `at` (an event's timeStamp) would answer wrongly, else null. */
  held: (target: string, at: number) => 'on' | 'off' | 'step' | 'moved' | null;
}

export function takeTurned(now: () => number, times = TURN_TIMES): TakeTurned {
  let drawn: { target: string | null; meaning: TakeMeaning; list: FolderList } | null = null;
  let turnedAt: number | null = null;
  let own: { at: number; to: 'on' | 'off'; ms: number } | null = null;
  let editing: FolderList = null;
  let jumpTo: string | null = null;
  let jumped = false;
  /** The same next cue with fewer graphics to take off: one went off meanwhile, and a press does what it did.
   *  No turn of its own, and a hold already running stays. */
  const lessToTakeOff = (was: TakeMeaning, is: TakeMeaning): boolean => {
    if (was.charAt(0) !== '{' || is.charAt(0) !== '{') return false;
    const a = JSON.parse(was) as { kind: string; cueId?: string; off?: string[] };
    const b = JSON.parse(is) as typeof a;
    const before = a.off || [];
    return a.kind === 'take' && b.kind === 'take' && a.cueId === b.cueId && (b.off || []).every((id) => before.indexOf(id) !== -1);
  };
  return {
    drew: (target, meaning, list = null) => {
      const was = drawn;
      const same = was !== null && was.target === target;
      drawn = { target, meaning, list };
      const edit = same && was.list !== list && list !== null && editing === list;
      if (!same || was.list !== list) editing = null;
      if (same && was.meaning === meaning) return;
      const jump = !same && target !== null && jumpTo === target;
      if (!same) { own = null; jumpTo = null; }
      if (same && lessToTakeOff(was.meaning, meaning)) return;
      const stepped = meaning !== 'on' && meaning !== 'off';
      const mine = edit || (own !== null && now() - own.at < (stepped ? times.own : own.ms) && (stepped || own.to === meaning));
      if (mine && !stepped) own = null;
      jumped = jump;
      turnedAt = jump || (same && !mine) ? now() : null;
    },
    asked: (to) => { own = { at: now(), to, ms: times.own }; },
    ended: () => { own = { at: now(), to: 'off', ms: times.ownEnd }; },
    edited: (list) => { editing = drawn !== null && drawn.list === list ? null : list; },
    moved: (target) => {
      if (drawn === null || drawn.target !== target) { jumpTo = target; return; }
      turnedAt = now();
      jumped = true;
    },
    picked: () => {
      if (jumped) turnedAt = null;
      jumped = false;
      jumpTo = null;
    },
    held: (target, at) => {
      if (turnedAt === null || drawn === null || drawn.target !== target || at >= turnedAt + times.hold) return null;
      if (jumped) return 'moved';
      return drawn.meaning === 'on' || drawn.meaning === 'off' ? drawn.meaning : 'step';
    },
  };
}

/** The main group of a graphic's machine, as `endsCard` reads it. */
export interface EndingGroup {
  initial: string;
  defaultPath?: readonly string[];
  transitions: readonly { trigger: string; from: string; to: string; event?: string }[];
}

/**
 * Whether a press ends the graphic as it stands in state `cur`: the operator event it fires, or null for
 * » Next, takes the main group to its exit or back to off. Next walks the default path and enters the
 * exit only along an arrow the author drew (`canAdvance` in ./controlModel.ts).
 */
export function endsCard(main: EndingGroup, cur: string | undefined, event: string | null): boolean {
  if (cur === undefined || cur === main.initial) return false;
  const path = main.defaultPath || [];
  const exit = path[path.length - 1];
  const at = path.indexOf(cur);
  return main.transitions.some((t) => {
    if (t.trigger !== 'operator' || t.from !== cur || (t.to !== main.initial && t.to !== exit)) return false;
    if (event !== null) return t.event === event;
    return at < 0 ? t.event === 'next' : at + 1 === path.length - 1 && t.to === exit;
  });
}

/** Why the press did nothing, and what to press instead. `pressed`: its own button on the dashboard was, just before. */
export function turnedNote(name: string, now: 'on' | 'off' | 'step' | 'moved' | 'pressed' | 'missed'): string {
  if (now === 'missed') return `The press before this did not go to Preview, so this one did nothing. Press again if you mean ${name}.`;
  if (now === 'pressed') return `${name} had just been pressed on the dashboard, so this press did nothing. Press again if you mean it.`;
  if (now === 'moved') return `The selection had just moved to ${name} by itself, so that press did nothing. Press again to use it.`;
  if (now === 'on') return `${name} had just gone on air, so that press did nothing. Press Out, or press again, to take it off.`;
  // Says what the button did, not that it left air: a Take that was dropped turns it back too, and never aired.
  if (now === 'off') return `The button for ${name} had just changed back to Take, so that press did nothing. Press again to take it.`;
  return `${name} had just moved on, so that press did nothing. Press again for its next step.`;
}

/** These as a page's script declares them: the exported controller's copy. */
export const TAKE_TURNED_PAGE_JS = `var takeTurned = (${String(takeTurned)});
var turnedNote = (${String(turnedNote)});
var endsCard = (${String(endsCard)});`;
