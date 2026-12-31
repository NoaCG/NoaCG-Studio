// A GRAPHIC'S OWN CONTROLS AS BUTTONS OF A DASHBOARD PAGE (docs/work-specs/dashboard-pages/quick-rules.md
// Q1, Q2 and Q7): which there are, what each is called, and what each half of a figure presses.
//
// Everything comes from the graphic's live card (./panelActions.ts `GraphicControls`, ./liveCard.ts), so a
// button and the card cannot disagree. A button names its control by the id a panel uses, never by its
// label or its place.
//
// Runtime imports carry `.ts`, so scripts/quick-controls.test.mjs runs it in Node.

import type { ButtonPoint } from '../model/dashboardPages.ts';
import type { FieldDescriptor } from '../model/fieldModel';
import type { ArrangedControl, ControlButton } from './controlModel';
import type { GraphicControls } from './panelActions.ts';
import { cardWords } from './cardWords.ts';
import { controlName } from './controlWords.ts';
import { movedKeys } from './controlModel.ts';
import { liveCardLayout } from './liveCard.ts';
import { pickButton } from './liveControls.ts';

export const NEXT_CONTROL = 'next';
/** A figure's own step: at most this much in one press. */
export const STEP_MAX = 99;

interface Common {
  control: string;
  option?: string;
  /** On the button. */
  name: string;
  /** What an option chooses, for the list it is picked from. */
  of?: string;
}
export type QuickControl =
  | (Common & { kind: 'figure'; field: FieldDescriptor })
  | (Common & {
      kind: 'action';
      button: ControlButton;
      /** It moves a figure by a step, so every press of it counts (Q3). */
      counts: boolean;
      /** A plus or minus of the graphic already presses it (Q7). */
      covered: boolean;
      /** The field and value it sets, for one option of a choice. */
      sets?: { field: string; value: string };
    })
  | (Common & { kind: 'next' });

/** The graphic's own action for exactly this step of a figure (Q2), or null. */
export function stepAction(buttons: readonly ControlButton[], field: string, delta: number): ControlButton | null {
  return buttons.find((b) => !b.typed && !b.destructive && !b.payload?.length && b.adjust?.[field] === delta && movedKeys(b).length === 1) ?? null;
}

/** Every control of the graphic that can be a button, in the order they are offered: its figures, its
 *  actions as the card arranges them, then Next. `values`: what the card shows, for the teams' names. */
export function quickControls(g: GraphicControls, of: { fields: readonly FieldDescriptor[]; buttons: readonly ControlButton[]; values: Readonly<Record<string, string>> | null; next: boolean }): QuickControl[] {
  const layout = liveCardLayout(g.arranged, g.numbers, of.fields);
  const teams = cardWords.teamNames(layout.teams, of.values);
  const nameOf = new Map(layout.numbers.map((n) => [n.field.key, n.field.label]));
  layout.teams.forEach((team, i) => team.numbers.forEach((n) => nameOf.set(n.field.key, n.words ? `${teams[i]}, ${n.words}` : teams[i])));
  const out: QuickControl[] = g.numbers.map((field) => ({ kind: 'figure', control: `step:${field.key}`, name: nameOf.get(field.key) ?? field.label, field }));

  // Five buttons that all say "+1" are told apart by their section, as in the card's hover; no other needs it.
  const all = [...g.arranged.pinned, ...g.arranged.sections.flatMap(([, controls]) => controls), ...g.arranged.more];
  const alike = (label: string) => all.filter((c) => c.label === label).length > 1;
  const stepped = new Set(g.numbers.flatMap((d) => [1, -1].map((by) => stepAction(of.buttons, d.key, by)?.event)));
  const action = (c: ArrangedControl, section?: string) => {
    const control = `${c.button.typed ? 'foreign' : 'event'}:${c.button.event}`;
    const name = alike(c.label) ? controlName(c.label, section) : c.label;
    const counts = Object.keys(c.button.adjust ?? {}).length > 0;
    if (!c.options) return void out.push({ kind: 'action', control, name, button: c.button, counts, covered: stepped.has(c.button.event) });
    for (const o of c.options.options) out.push({ kind: 'action', control, option: o.value, name: o.label, of: name, button: pickButton(c.button, c.options, o.value), counts, covered: false, sets: { field: c.options.field, value: o.value } });
  };
  for (const c of g.arranged.pinned) action(c, c.home);
  for (const [section, controls] of g.arranged.sections) for (const c of controls) action(c, section);
  for (const c of g.arranged.more) action(c, c.home);
  if (of.next) out.push({ kind: 'next', control: NEXT_CONTROL, name: 'Next' });
  return out;
}

export const quickPoint = (graphicId: string, c: Pick<QuickControl, 'control' | 'option'>): ButtonPoint => ({ kind: 'control', target: graphicId, control: c.control, ...(c.option === undefined ? {} : { option: c.option }) });

/** Whether *Fill from the rundown* takes a graphic's controls (Q7): it has an action or a choice, or it keeps a
 *  score, which is two whole figures or more. A results board's percentage is no button to run a show from. */
export const filledIn = (list: readonly QuickControl[]): boolean => {
  const figures = list.filter((c) => c.kind === 'figure');
  return list.some((c) => c.kind === 'action') || (figures.length > 1 && figures.every((c) => /^\d+$/.test(String(c.field.defaultValue).trim())));
};

/** What *Add all* takes (Q7): an action that a plus or minus already is would be there twice. */
export const addedAtOnce = (list: readonly QuickControl[]): QuickControl[] => list.filter((c) => c.kind !== 'action' || !c.covered);

export const findQuick = (list: readonly QuickControl[], b: Pick<ButtonPoint, 'control' | 'option'>): QuickControl | null =>
  list.find((c) => c.control === b.control && c.option === b.option) ?? null;

/** A saved step as a press uses it: a whole number from 1 to `STEP_MAX`, else 1. */
export const stepOfButton = (by: unknown): number => (Number.isInteger(by) && (by as number) >= 1 && (by as number) <= STEP_MAX ? (by as number) : 1);
