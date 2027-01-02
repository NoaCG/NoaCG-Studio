// ONE BUTTON THAT IS A GRAPHIC'S OWN CONTROL (docs/work-specs/dashboard-pages/quick-rules.md Q1, Q2, Q5): what it
// shows, why a press of it would do nothing, and what a press is.
//
// The facts are the live card's own (home/ProductionPage.tsx), so a button and the card cannot disagree. Which
// controls there are is ./quickControls.ts, the fingers are ./quickPress.ts, and the sends are the page's verbs.
//
// Runtime imports carry `.ts`, so scripts/quick-button.test.mjs runs it in Node.

import { countsTo, pointKey, type ButtonPoint, type DashboardButton, type DashboardGroup } from '../model/dashboardPages.ts';
import { actionButtons } from './actionButtons.ts';
import { cardWords } from './cardWords.ts';
import type { ControlButton } from './controlModel';
import type { PressDone } from './panelActions';
import { takesHold } from './phonePresses.ts';
import type { QuickMark, QuickPart } from './quickPress.ts';
import { sourceIdOf } from '../model/productionData.ts';
import { offAirNote, severalNote, SHARED_CANNOT_WAIT, SOURCE_FIGURE, unheldNote } from './liveControls.ts';
import { findQuick, stepAction, stepOfButton, type QuickControl } from './quickControls.ts';

/** What the page knows of one graphic now. */
export interface QuickGraphic {
  name: string;
  list: readonly QuickControl[];
  buttons: readonly ControlButton[];
  /** The cue on air there, or null. */
  live: string | null;
  /** The page hears what is on air. */
  known: boolean;
  /** The cue on air is one this page has. */
  held: boolean;
  /** Its cue airs typed OGraf data, or would. */
  typed: boolean;
  /** The cue that a figure of it is in: the one on air, or off air the only one that plays it. */
  cue: string | null;
  /** How many cues play it. */
  cues: number;
  /** What it shows on air, or a Take of its one cue would; null where nobody can say. */
  values: Readonly<Record<string, string>> | null;
  /** The saved text of the cue on air, which an Update would send; null off air. */
  waits?: Readonly<Record<string, string>> | null;
  /** An Update of this figure got no answer. */
  unsure?: (field: string) => boolean;
  /** Its connected fields, and what the shared data holds for them; null while that is not read. */
  bound: Readonly<Record<string, string>>;
  shared: Readonly<Record<string, string>> | null;
  /** The field's figure comes from a source. */
  fixed: (field: string) => boolean;
  legal: (event: string) => boolean;
  showing: (event: string) => boolean;
  /** The word on the button this event waits for. */
  first: (event: string) => string | undefined;
  /** The graphic has said where it stands, and nothing of this page is on its way there. */
  settled: boolean;
  /** Next would go somewhere. */
  advances: boolean;
}

export interface QuickState {
  kind: 'figure' | 'button' | 'gone';
  name: string;
  /** The graphic's name, where the button's own does not say it. */
  graphic: string;
  figure?: { value: string; declared: string };
  /** It goes to PREVIEW. `to`: the figure that Update would send, where it is another than the one on air; `unsure`: an
   *  Update of it got no answer. */
  waits?: { to: string | null; unsure: boolean };
  word: string;
  /** Why a press would do nothing, or null. */
  refused: string | null;
  /** Its option is on air: a press does nothing. */
  on: boolean;
  /** A reset, or what the graphic calls destructive: what the phone page asks to hold (Q10). */
  resets?: boolean;
}

export const CONTROL_GONE = 'Gone';
export const GRAPHIC_GONE = 'This graphic was removed';
export const NEWER_CHOICE = 'Reload the page to use this button.';
const READING = 'Checking what is on air.';

/** What a press of one part of a button is, for the page to send. */
export type QuickRun =
  | { is: 'count'; field: string; delta: number; to?: 'preview' }
  | { is: 'event'; button: ControlButton }
  | { is: 'next' };

/** What a graphic's controls say of it while it is not on air. */
const airWord = (g: QuickGraphic): string => (g.live ? '' : g.known ? 'Off air' : 'Checking');

/** The word that a group's name line says for its Small buttons (Q10), or '': it holds nothing but controls of one graphic. */
export function groupWord(group: Pick<DashboardGroup, 'size' | 'buttons'>, graphic: (id: string) => QuickGraphic | undefined): string {
  const [first] = group.buttons;
  if (!first || !group.buttons.every((b) => b.kind === 'control' && b.target === first.target)) return '';
  const g = group.buttons.some((b) => (b.size ?? group.size) === 'S') ? graphic(first.target) : undefined;
  return g ? airWord(g) : '';
}

/** What a button is for, with where its minus and plus go. */
type QuickButton = ButtonPoint & Pick<DashboardButton, 'counts'>;
/** `undefined`: the graphic is no longer in the show. */
export function quickState(g: QuickGraphic | undefined, b: QuickButton): QuickState {
  if (!g) return { kind: 'gone', name: '', graphic: '', word: GRAPHIC_GONE, refused: GRAPHIC_GONE, on: false };
  const c = findQuick(g.list, b);
  if (!c) return { kind: 'gone', name: '', graphic: g.name, word: CONTROL_GONE, refused: `${g.name} no longer has this control.`, on: false };
  const word = airWord(g);
  if (c.kind === 'figure') {
    const { key, defaultValue } = c.field;
    const shared = !!g.bound[key];
    const to = countsTo(b);
    const refused = to === 'newer' ? NEWER_CHOICE : sourceIdOf(g.bound[key]) || (!shared && g.fixed(key))
      ? SOURCE_FIGURE
      : shared
        ? to === 'preview' ? SHARED_CANNOT_WAIT : null
        : !g.known
          ? READING
          : g.typed
            ? 'Live controls do not reach typed data yet.'
            : g.live
              ? g.held ? null : unheldNote(g.name)
              : g.cues > 1 ? severalNote(g.name) : g.cues === 0 ? `No cue uses ${g.name}.` : null;
    const values = shared ? g.shared && { [key]: g.shared[key] ?? '0' } : g.known ? g.values : null;
    const waits = shared || to !== 'preview' ? undefined : { to: g.live && g.waits && values && !g.fixed(key) && g.waits[key] !== values[key] ? cardWords.figure(key, g.waits) : null, unsure: !!g.unsure?.(key) };
    return { kind: 'figure', name: c.name, graphic: g.name, figure: { value: cardWords.figure(key, values), declared: String(defaultValue) }, ...(waits ? { waits } : {}), word, refused, on: false };
  }
  const own = c.kind === 'action' ? c.button : null;
  const on = !!g.live && g.settled && (c.kind === 'action' && c.sets ? g.values?.[c.sets.field] === c.sets.value : !!own && g.legal(own.event) && g.showing(own.event));
  const refused = !g.known
    ? READING
    : !g.live
      ? offAirNote(g.name)
      : g.typed && own && !own.typed
        ? 'Live controls do not reach typed data yet.'
        : own?.typed && !g.held
          ? unheldNote(g.name)
          : own
            ? g.legal(own.event) ? null : actionButtons.illegalEventTitle(c.name, g.first(own.event))
            : g.advances ? null : `${g.name} is on its last step.`;
  return { kind: 'button', name: c.name, graphic: c.of ? `${g.name}, ${c.of}` : g.name, word, refused, on, resets: !!own && takesHold(own) };
}

/** What the button says with the mark of its last press (Q4). A press without an answer keeps the last figure, marked. */
export function quickWords(s: QuickState, mark: QuickMark['state'] | null): { word: string; value: string } {
  const value = s.figure ? `${s.figure.value}${mark === 'unknown' || (s.waits?.unsure && !s.waits.to) ? ' ?' : ''}` : '';
  return { word: mark === 'sending' ? '…' : mark === 'said' ? 'Not sent' : mark === 'unknown' ? 'No answer' : s.word, value };
}

/** The graphic's own action for this step of a figure, where the graphic would take it now (Q2): else the figure
 *  counts alone. A shared figure that is not read does too, since its action would wait for the reading. */
export function ownAction(g: QuickGraphic | undefined, field: string, delta: number): ControlButton | null {
  if (!g?.live || !g.settled || (g.bound[field] && !g.shared)) return null;
  const action = stepAction(g.buttons, field, delta);
  return action && g.legal(action.event) ? action : null;
}

/** The part of a button that `half` names: minus or plus of a figure, else the whole. Null where it is not there. */
export function quickPart(g: QuickGraphic | undefined, b: QuickButton, half: -1 | 1 | 0, run: (what: QuickRun) => Promise<PressDone>): QuickPart {
  const s = quickState(g, b);
  const c = g && findQuick(g.list, b);
  const key = pointKey(b);
  // What the finger went down on: the place a figure is in, whether or not that is on air; else the cue on air.
  const path = c?.kind === 'figure' ? g?.bound[c.field.key] : undefined;
  const about = path ? `=${path}` : ((c?.kind === 'figure' ? g?.cue : g?.live) ?? null);
  const common = { key, name: s.name || s.graphic || 'This button', about, refused: s.refused };
  if (!g || !c || s.kind === 'gone' || (c.kind === 'figure') !== (half !== 0)) return { ...common, counts: false, refused: s.refused ?? CONTROL_GONE, run: async () => ({ outcome: 'refused' }) };
  if (c.kind === 'figure') {
    const step = stepOfButton(b.by);
    const field = c.field.key;
    // With where it goes: a finger that is down while that is changed elsewhere counts nowhere.
    if (countsTo(b) !== 'air') return { ...common, set: `${step} to Preview`, counts: true, picks: true, run: () => run({ is: 'count', field, delta: half * step, to: 'preview' }) };
    return { ...common, set: step, counts: true, run: () => run({ is: 'count', field, delta: half * step }) };
  }
  if (c.kind === 'next') return { ...common, counts: false, run: () => run({ is: 'next' }) };
  // An option that is on already: the press is taken and does nothing, as on the card.
  return { ...common, counts: c.counts, run: s.on ? async () => ({ outcome: 'accepted' }) : () => run({ is: 'event', button: c.button }) };
}
