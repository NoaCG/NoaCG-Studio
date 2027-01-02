// ONE DISPATCHER FOR THE VERBS, from a key, from the button that wears the key, or from a hardware
// panel's key: what a press does, decided from the render's view (./verbView.ts) and nothing else
// (production-page refactor spec §2 and §4.2, phase 12). The page carries the decision out with the
// verbs of ./graphicVerbs.ts, the folder module and the selection it owns.
//
// SPACE IS THE TOGGLE, and so is the button under it (acceptance pass 2026-08-06; operator feedback
// 2026-08-07): the selected cue goes on, and the same control takes it off. RE-TAKE is a secondary
// action with its own key. `0` means Out from either state. In 'preview-then-take' mode a cue taken
// off air lands on PREVIEW, and a cue not yet on PREVIEW goes there first, airing nothing
// (docs/PLAYOUT_DASHBOARD.md §2; the decision is ./spaceMode.ts). The keyboard's map from a key to a
// verb is components/playoutKeys.ts.
//
// The rundown's editing keys (copy, cut, paste, Escape, extend, folders) are the editor's own
// (components/home/useRundownAuthoring.ts `editVerb`), which the page asks before this; none of
// them is a verb here.
//
// Moved out of ProductionPage's `onVerb` with its order and rules unchanged. Runtime imports carry
// `.ts` so Node resolves them (scripts/verb-dispatch.test.mjs); everything else is a type.

import type { PlayoutItem, ShowCue } from '../model/shows';
import type { RundownRow } from '../model/rundownRows';
import type { ServerOwnership, ServerTiming } from './serverState';
import type { VerbView } from './verbView';
import type { FolderStep } from './folderStep';
import { rowTestId } from '../model/rundownRows.ts';
import { directCue } from '../model/cueShortcuts.ts';
import { pauseTarget } from './serverState.ts';
import { isControlCue, isServerCue } from '../model/controlCue.ts';
import { turnedNote, type TakeTurned } from './takeTurned.ts';

/** What the dispatcher reads besides the verb bar's view: the rundown as drawn, the held folder, and
 *  the checks a per-row key asks at the press. */
export interface DispatchView extends VerbView {
  cues: readonly ShowCue[];
  items: readonly PlayoutItem[];
  /** The rundown's rows as drawn, and every cue id to the row that shows it. */
  rows: readonly RundownRow[];
  rowOf: ReadonlyMap<string, string>;
  /** The held folder's id, and its step when it is a One-by-one folder. */
  folderId: string | null;
  folderName?: string;
  step: FolderStep | null;
  /** A cue is on air now, from the store as it stands and the live map as last drawn. */
  onAirNow: (cue: ShowCue) => boolean;
  /** Why a cue's own Take would not go, or null (a step's refusal: control/takeBlockers.ts). */
  stepBlocked: (cue: ShowCue) => string | null;
  /** Why a direct trigger of a cue would not go, or null. */
  directBlocked: (cue: ShowCue) => string | null;
  /** The cue plays on OBS or an OGraf server, whose send answers for itself: the server's status does
   *  not hold it. */
  answersItself?: (cue: ShowCue) => boolean;
  /** The server store as it stands at the press: what `P` pauses. */
  ownership: () => ServerOwnership;
  timing: () => ServerTiming;
  /** True while a Take off of this cue or folder would be the second click of its own Take
   *  (./takeBounce.ts). Absent, nothing bounces. */
  justTook?: (target: string) => boolean;
  /** The Take button of this cue or folder changed under a press made then (./takeTurned.ts). Absent,
   *  no press is held. */
  turned?: (...of: Parameters<TakeTurned['held']>) => ReturnType<TakeTurned['held']> | 'pressed' | 'missed';
  /** True while this server cue's Take is still out (./serverTaking.ts, issue #2384): every Take of
   *  it does nothing until the page has drawn the answer. Read at the press. Absent, nothing is held. */
  taking?: (cueId: string) => boolean;
}

/** A verb (components/playoutKeys.ts `PlayoutVerb`, which this layer does not import) and how it
 *  was pressed: `repeat` for a key's auto-repeat, `cue` for the row or clip a panel's key named. */
export type VerbKey = string;
export interface Press {
  repeat: boolean;
  cue?: string;
  /** A click on the Take button: only a click can be the second half of a double-click. */
  pointer?: boolean;
  /** When a click on the Take button or a key was pressed; absent from a panel. */
  at?: number;
}

/** What one press does. */
export type VerbDecision =
  | { do: 'none' }
  /** `of`: the id of the cue or folder the refused Take was for. */
  | { do: 'note'; text: string; of?: string }
  /** A cue's direct trigger: sent as a server Take or a graphic Take, or refused with `refused`. */
  | { do: 'trigger'; cue: ShowCue; label: string; refused: string | null }
  | { do: 'hold' }
  | { do: 'all-out' }
  /** Move the cursor to a row: a folder header holds the folder; airs nothing. */
  | { do: 'select-folder'; folderId: string; rowId: string; reveal: string }
  | { do: 'select-cue'; cueId: string; reveal: string }
  /** Take a cue off as a step does (a panel's `take-cue` on a cue that is on air). */
  | { do: 'take-off'; cue: ShowCue }
  | { do: 'take'; cue: ShowCue }
  | { do: 'folder-step' | 'folder-out' | 'folder-take'; folderId: string }
  /** SPACE on a cue on air: Out, and it lands on PREVIEW. */
  | { do: 'out-and-stage'; cueId: string }
  | { do: 'stage'; cueId: string }
  /** SPACE on a held folder not yet on PREVIEW in 'preview-then-take' mode: it goes there, airing
   *  nothing (issue #3381). A folder taken off by SPACE lands there too, as a cue does. */
  | { do: 'stage-folder'; folderId: string }
  | { do: 'folder-out-and-stage'; folderId: string }
  | { do: 'update' }
  | { do: 'next' }
  | { do: 'out' }
  | { do: 'server'; cue: ShowCue; verb: 'pause' | 'resume'; label: 'Pause' | 'Resume' }
  /** Walk the rundown one row, as clicking it would. */
  | { do: 'walk'; step: 1 | -1 };

const NONE: VerbDecision = { do: 'none' };
/** The verbs a held folder row answers: SPACE, TAKE and Out act on the folder; the rest have nothing to act on. */
const FOLDER_KEYS = new Set<VerbKey>(['take', 'retake', 'update', 'next', 'out', 'pause', 'resume']);

/** The second click of a double-click on the Take button: it would take off what the first just took. */
const bounced = (press: Press | undefined, view: DispatchView, target: string) => !!press?.pointer && !!view.justTook?.(target);
/** The press answers the button as it stood before something else turned it: say so, and do nothing. */
const turned = (press: Press | undefined, view: DispatchView, target: { id: string; name: string }): VerbDecision | null => {
  const now = press?.at === undefined ? null : view.turned?.(target.id, press.at);
  return now ? { do: 'note', text: turnedNote(target.name, now), of: target.id } : null;
};
/** A server cue whose Take is still out: another Take of it would restart the clip. */
const stillTaking = (view: Pick<DispatchView, 'taking'>, cue: ShowCue) => !!view.taking?.(cue.id);

/** What a direct trigger (`trigger-cue`: a cue shortcut, a panel key, a pin chip's Play) would do
 *  with this cue now: `held` while its Take is still out, when the press does nothing; else the cue
 *  it sends and why that would be refused, or null when it goes. */
export function judgeTrigger(
  original: ShowCue,
  view: Pick<DispatchView, 'directBlocked' | 'bridgeDown' | 'answersItself' | 'taking'>,
): { held: true } | { held: false; cue: ShowCue; blocked: string | null } {
  const cue = directCue(original);
  if (stillTaking(view, original) || stillTaking(view, cue)) return { held: true };
  const blocked = view.directBlocked(cue) ?? (isServerCue(cue) && view.bridgeDown && !view.answersItself?.(cue) ? 'NoaCG Bridge is not connected.' : null);
  return { held: false, cue, blocked };
}

export function decideVerb(key: VerbKey, press: Press | undefined, view: DispatchView): VerbDecision {
  if (key === 'trigger-cue') {
    if (press?.repeat) return NONE;
    const original = view.cues.find((c) => c.id === press?.cue);
    if (!original) return NONE;
    const judged = judgeTrigger(original, view);
    if (judged.held) return NONE;
    const { cue, blocked } = judged;
    // Named as the deck names the key (panelFeedback.ts VERB_WORDS), with the cue, so every note
    // the press writes says which cue it was.
    const label = `Play now ${cue.label}`;
    return { do: 'trigger', cue, label, refused: blocked ? `${label} was not sent: ${blocked}` : null };
  }
  // H holds or resumes the chip's countdown, whatever is selected (docs/RUNDOWN_AUTOMATION_PLAN.md §2.8).
  if (key === 'hold') return press?.repeat ? NONE : { do: 'hold' };
  if (key === 'all-out') return press?.repeat ? NONE : { do: 'all-out' };
  // A hardware panel's per-row keys (docs/work-specs/hardware-panel-control/spec.md D4), with the row
  // in `press.cue`. Select moves the cursor there and airs nothing: a folder row holds the folder.
  // Take airs that cue whatever the SPACE mode, or takes it off when it is the one on air, and leaves
  // the cursor where the operator put it.
  if (key === 'select-cue') {
    // The drawn row: the cue's own, its collapsed folder's header, or the header pressed.
    const shown = press?.cue ? view.rows.find((r) => r.id === (view.rowOf.get(press.cue!) ?? press.cue)) : undefined;
    if (!shown) return NONE;
    if (shown.kind === 'folder' && shown.id === press!.cue) return { do: 'select-folder', folderId: shown.folder.id, rowId: shown.id, reveal: rowTestId(shown) };
    return { do: 'select-cue', cueId: press!.cue!, reveal: rowTestId(shown) };
  }
  if (key === 'take-cue') {
    const cue = press?.repeat ? undefined : view.cues.find((c) => c.id === press?.cue);
    if (!cue) return NONE;
    if (view.onAirNow(cue)) return { do: 'take-off', cue };
    if (stillTaking(view, cue)) return NONE;
    // An OSC cue is one send, judged as a direct press is, and a refusal says why rather than
    // dropping the press (docs/work-specs/osc-control-cues/spec.md AC-8).
    if (isControlCue(cue)) {
      const blocked = view.directBlocked(cue);
      return blocked ? { do: 'note', text: `Take was not sent: ${blocked}`, of: cue.id } : { do: 'take', cue };
    }
    return view.stepBlocked(cue) ? NONE : { do: 'take', cue };
  }
  // A HELD FOLDER ROW: a held key fires once, since a folder's Take is several actions.
  if (view.folderId && FOLDER_KEYS.has(key)) {
    if (press?.repeat) return NONE;
    if (key === 'take') {
      if (!view.step && view.folderSpace === 'take-off' && bounced(press, view, view.folderId)) return NONE;
      const stale = turned(press, view, { id: view.folderId, name: view.folderName ?? 'This folder' });
      if (stale) return stale;
      // 'preview-then-take' mode: a folder not on PREVIEW goes there first, as a cue does; a One-by-one
      // folder's step back to the top airs nothing new, so it is never held for a preview.
      if (view.take.space === 'preview' && (!view.step || view.step.kind === 'take')) return view.take.disabled ? NONE : { do: 'stage-folder', folderId: view.folderId };
      // One by one steps: each press takes the next cue (docs/CLIP_PLAYBACK_PLAN.md §20.1).
      if (view.step) return { do: 'folder-step', folderId: view.folderId };
      if (view.folderSpace === 'take-off') return { do: 'folder-out-and-stage', folderId: view.folderId };
      if (!view.folderCanTake) return NONE;
      if (view.folderBlocked) return { do: 'note', text: `Take was not sent: ${view.folderBlocked}`, of: view.folderId };
      return { do: 'folder-take', folderId: view.folderId };
    }
    if (key === 'out' && view.allowed.out) return { do: 'folder-out', folderId: view.folderId };
    return NONE;
  }
  const { selectedCue } = view;
  // Staging REPLACES what was on PREVIEW; a replaced cue that is on air stays on air, because PREVIEW
  // is a check and never a tally. A cue taken off lands on PREVIEW in both modes.
  if (key === 'take') {
    if (!view.canTake || !selectedCue) return NONE;
    // A held key fires an OSC cue once: it holds no air, so nothing else would stop the repeats.
    if (press?.repeat && isControlCue(selectedCue)) return NONE;
    if (view.spaceNext === 'take-off' && bounced(press, view, selectedCue.id)) return NONE;
    const stale = turned(press, view, { id: selectedCue.id, name: selectedCue.label });
    if (stale) return stale;
    if (view.spaceNext === 'take-off') return { do: 'out-and-stage', cueId: selectedCue.id };
    if (view.spaceNext === 'preview') return { do: 'stage', cueId: selectedCue.id };
    // A press that would take it again while its Take is out does nothing; taking it off still goes.
    if (stillTaking(view, selectedCue)) return NONE;
    return { do: 'take', cue: selectedCue };
  }
  // Re-take: play a live cue's entrance again from the start. Only on a cue that IS live.
  if (key === 'retake') return view.allowed.retake && selectedCue && !stillTaking(view, selectedCue) ? { do: 'take', cue: selectedCue } : NONE;
  if (key === 'update') return view.allowed.update ? { do: 'update' } : NONE;
  if (key === 'next') return view.allowed.next ? { do: 'next' } : NONE;
  if (key === 'out') return view.allowed.out ? { do: 'out' } : NONE;
  // A server clip's transport. Only the cue this page has up on the server.
  if (key === 'pause' || key === 'resume') {
    return selectedCue && view.allowed[key] ? { do: 'server', cue: selectedCue, verb: key, label: key === 'pause' ? 'Pause' : 'Resume' } : NONE;
  }
  // P: pause the clip on air, or resume it - the selected cue's when it is the one up, else the one
  // the clip clock follows (control/serverState.ts `pauseTarget`). Read from the store at the press.
  // A panel's key names the clip its clock follows (protocol.md §7.3); P names none.
  if (key === 'pause-toggle') {
    const target = pauseTarget(view.ownership(), view.timing(), view.items, press?.cue || (selectedCue?.id ?? null));
    const cue = target ? view.cues.find((c) => c.id === target.cueId) : undefined;
    if (!target || !cue) return NONE;
    return target.paused ? { do: 'server', cue, verb: 'resume', label: 'Resume' } : { do: 'server', cue, verb: 'pause', label: 'Pause' };
  }
  // Walk the rundown over the rows as drawn: selecting is the same act as clicking.
  if (key === 'select-prev' || key === 'select-next') return { do: 'walk', step: key === 'select-next' ? 1 : -1 };
  return NONE;
}
