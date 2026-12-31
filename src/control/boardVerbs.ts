// TAKE, UPDATE, NEXT, OUT, RE-TAKE AND ALL OUT AS BUTTONS OF A PAGE
// (docs/work-specs/dashboard-pages/preview-rules.md V): what each says it is about, and why a press of it
// would do nothing. Take is one press of the own button of what is on PREVIEW, so its facts are that
// button's (./buttonPress.ts), and it never takes anything off. The others are the verb bar's, greyed by
// the bar's own view (./verbView.ts).
//
// Pure. Runtime imports carry `.ts`, so scripts/board-verbs.test.mjs runs it in Node.

import type { DockOutcome } from './dockPress';
import type { PressDone } from './panelActions';
import type { VerbView } from './verbView';
import { NEWER_BUTTON, STILL_READING, type ButtonState } from './buttonPress.ts';

export const BOARD_VERBS = [
  { verb: 'take', text: 'Take' },
  { verb: 'update', text: 'Update' },
  { verb: 'next', text: 'Next' },
  { verb: 'out', text: 'Out' },
  { verb: 'retake', text: 'Re-take' },
  { verb: 'all-out', text: 'All out' },
] as const;
export type BoardVerb = (typeof BOARD_VERBS)[number]['verb'];

/** What the page has on PREVIEW. */
export interface OnPreview {
  kind: 'cue' | 'folder';
  target: string;
}

interface Named { id: string; label: string }

export interface BoardVerbFacts {
  /** What is on PREVIEW, with the state of its own button on a page that is Straight to air. */
  preview: (Named & { state: ButtonState }) | null;
  view: Pick<VerbView, 'selectedCue' | 'editingCue' | 'editingIsLive' | 'airCue' | 'selectedLayerLive' | 'selectedPlayoutLive' | 'allowed' | 'allOutEnabled'>;
  /** The folder whose row is held. */
  folder: Named | null;
}

export interface BoardVerbState {
  text: string;
  /** What a press is about; empty where there is nothing, and for All out. */
  name: string;
  /** Its id: another one by the time the finger comes up sends nothing. */
  about: string | null;
  /** Why a press would do nothing, or null. */
  refused: string | null;
}

export const NOTHING_IN_PREVIEW = 'Nothing in preview.';
export const NOTHING_WENT = 'Nothing was sent.';
export const NOT_SELECTED = 'No cue is selected.';
const ON_AIR = 'is up already. Press Out to take it off.';

function takeRefused({ label, state }: Named & { state: ButtonState }): string | null {
  if (state.offer === 'take') return state.refused && `Take was not sent: ${state.refused}`;
  if (state.look === 'gone') return `${state.word}.`;
  if (state.look === 'sending') return `${label} is still being sent.`;
  if (state.look === 'owed') return `${label} still owes its Out. Press Out first.`;
  return state.offer === 'out' ? `${label} ${ON_AIR}` : STILL_READING;
}

export function boardVerbState(verb: string, { preview, view, folder }: BoardVerbFacts): BoardVerbState {
  const text = BOARD_VERBS.find((v) => v.verb === verb)?.text;
  const says = (of: Named | null, refused: string | null): BoardVerbState => ({ text: text!, name: of?.label ?? '', about: of?.id ?? null, refused });
  switch (verb) {
    case 'take': return says(preview, preview ? takeRefused(preview) : NOTHING_IN_PREVIEW);
    case 'all-out': return says(null, view.allOutEnabled ? null : 'Nothing is on air.');
    case 'update':
    case 'retake': {
      const cue = verb === 'update' ? view.editingCue : view.selectedCue;
      if (folder) return says(folder, `${folder.label} is a folder. Select one of its cues.`);
      if (view.allowed[verb]) return says(cue, null);
      if (!cue) return says(null, NOT_SELECTED);
      return says(cue, verb === 'update' && view.editingIsLive ? `${cue.label} takes no Update.` : `${cue.label} is not on air.`);
    }
    case 'next':
    case 'out': {
      if (folder) return says(folder, verb === 'next' ? `${folder.label} is a folder. Select one of its cues.` : view.allowed.out ? null : `${folder.label} is not on air.`);
      // Another cue of the selected one's graphic may be what is up there.
      const cue = view.airCue ?? view.selectedCue;
      if (!cue) return says(null, NOT_SELECTED);
      return says(cue, view.allowed[verb] ? null : verb === 'next' && view.selectedLayerLive ? `${cue.label} is on its last step.` : `${cue.label} is not on air.`);
    }
    default: return { text: NEWER_BUTTON, name: '', about: null, refused: `${NEWER_BUTTON}.` };
  }
}

/** What a panel is told of a send of the page: `null` where the page cannot say. */
export function settledAs(did: Pick<DockOutcome, 'ok' | 'note' | 'uncertain' | 'unheard' | 'replaced'> | null): PressDone {
  if (!did) return { outcome: 'unknown' };
  if (did.ok) return { outcome: 'accepted' };
  return { outcome: did.uncertain || did.unheard ? 'unknown' : 'refused', note: did.note || (did.replaced ? 'A later press took its place.' : 'It was not sent.') };
}

/** The same of a verb of the bar, each with its own answer (./graphicVerbs.ts). */
export function verbDone(verb: string, came: unknown): PressDone {
  if (came === 'uncertain') return { outcome: 'unknown' };
  if (came === 'failed') return { outcome: 'failed' };
  if (came && typeof came === 'object') return 'outcome' in came ? (came as PressDone) : settledAs(came as DockOutcome);
  // A Take answers only what went wrong.
  return { outcome: verb === 'retake' ? 'accepted' : 'unknown' };
}
