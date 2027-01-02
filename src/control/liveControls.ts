// PINNED LIVE CONTROLS (docs/work-specs/pinned-live-controls/spec.md): which graphics' live controls
// an operator surface draws, the selection a press on one of them acts with, and the one-press pick
// rule. Pure, so the production page, the hosted control page and a Node test read one answer
// (scripts/live-controls.test.mjs). The press itself is control/graphicVerbs.ts's, through the one
// dispatcher: a pinned block only hands it a selection built for its own graphic.
//
// Runtime imports carry `.ts` so Node resolves them; everything else is a type.

import type { ShowCue } from '../model/shows';
import type { FieldDescriptor } from '../model/fieldModel';
import type { ControlButton } from './controlModel';
import type { LiveCueMap } from './liveCue';
import type { VerbSelection } from './graphicVerbs';
import { isGraphicCue } from '../model/controlCue.ts';
import { actionButtons } from './actionButtons.ts';

/** Every surface's refusal of a live press that another cue took the layer from, before it sent. */
export const changedNote = (graphic: string) => `Nothing sent: the cue on ${graphic} changed.`;
/** A press that left part of a cue as another page had just corrected it (./airCorrections.ts, #3990). */
export const correctionKeptNote = (graphic: string) => `${graphic}: another page just corrected this cue, so the correction was kept. To change it, edit the cue here.`;
/** A press that replaced one whose save never reached this page. */
export const correctionReplacedNote = (graphic: string) => `${graphic}: another page's correction was never saved to this page, so what is shown here was sent.`;
/** A press that would put half of one row and half of another on air (#5473). `again`: what sends the cue's own. */
export const halfRowNote = (cue: string, holds: string, airs: string, several: boolean, again: string) => `${cue}: ${airs} ${several ? 'are' : 'is'} on air and this cue has ${holds}. Nothing was sent. ${again} to put ${holds} on air.`;
/** The same press again, where the cue holds another row by now. */
export const rowChangedNote = (cue: string, holds: string, again: string) => `${cue}: this cue now has ${holds}. Nothing was sent. ${again} to send it.`;
/** A Take that sent the cue's own row, where another computer had put another one on air. */
export const ownRowNote = (cue: string, holds: string, airs: string) => `${cue}: ${holds} was sent, not ${airs} from another computer.`;
/** A live press on a graphic with nothing on its layer. */
export const offAirNote = (graphic: string) => `${graphic} is off air`;
/** A figure counted off air, where more than one cue could be the one it is for. */
export const severalNote = (graphic: string) => `Several cues use ${graphic}. Take one, or connect the figure to Data.`;
/** An Out made for one cue, whose graphic another cue holds by now. */
export const leftOnNote = (label: string, graphic: string, other = 'another cue', later = false) =>
  `Out of ${label} was not sent: ${other} ${later ? `was taken on ${graphic} after it` : `is on ${graphic} now`}.`;
/** A live press on a layer airing a cue this page does not hold: there is no cue to count from. */
export const unheldNote = (graphic: string) => `The cue on ${graphic} is not one this page holds`;
/** A plus or minus of a figure that its source gives. */
export const SOURCE_FIGURE = 'This figure comes from its source.';
/** A figure of the show's shared data is on air for every graphic that shows it, so it has no PREVIEW of its own. */
export const SHARED_CANNOT_WAIT = 'This figure is shared data, so it cannot go to Preview first.';
/** A figure that waited was not sent, since another one came on air or into the cue meanwhile. */
export const notSentNote = (name: string, now: string, waited: string) => `${name} is ${now || 'empty'} now. ${waited || 'Empty'} was waiting and is not sent.`;
/** A press's shared-value write that did not land (control/productionDataSession.ts). */
export const SHARED_NOT_MOVED = 'The shared value did not move';

/** D5: a pick group draws at most this many option buttons; above it the control stays one
 *  button reading the field. */
export const PICK_CAP = 8;

/** A one-press pick: the field the event carries and one button per option. */
export interface PickGroup {
  field: string;
  options: { label: string; value: string }[];
}

/**
 * THE SELECTION A PINNED BLOCK PRESSES WITH: its graphic, and the cue live on that graphic's layer
 * as both the air cue and the edited one. Never the page's selection, so a press here cannot act
 * on the selected cue. Off air, the layer is not live and every verb sends nothing.
 */
export function liveSelection(graphic: string, cues: readonly ShowCue[], liveCue: LiveCueMap): VerbSelection {
  const id = Object.prototype.hasOwnProperty.call(liveCue, graphic) ? (liveCue[graphic] ?? null) : null;
  const cue = id ? (cues.find((c) => c.id === id && isGraphicCue(c)) ?? null) : null;
  return {
    selectedCue: cue,
    selectedGraphic: graphic,
    selectedLayerLive: !!id,
    selectedPlayoutLive: false,
    editingCue: cue,
    editingIsLive: !!cue,
    airCue: cue,
  };
}

/** One block of the LIVE region. */
export interface LiveBlock {
  graphic: string;
  pinned: boolean;
  /** The selected cue's graphic: the block that presses with the page's own selection. */
  selected: boolean;
}

/**
 * THE LIVE REGION'S BLOCKS, in order (D2): every pinned graphic still in the pool, in pin order,
 * then the selected cue's graphic unless it is pinned, in which case its pinned block is marked as
 * the selected one and nothing is drawn twice. A pin naming no pool graphic draws nothing (D7) and
 * is returned in `dropped`. With no pins it is today's one block.
 */
export function liveBlocks(pinned: readonly string[], pool: readonly string[], selected: string | null): { blocks: LiveBlock[]; dropped: string[] } {
  const inPool = new Set(pool);
  const blocks: LiveBlock[] = [];
  const dropped: string[] = [];
  for (const graphic of pinned) {
    if (!inPool.has(graphic)) dropped.push(graphic);
    else if (!blocks.some((b) => b.graphic === graphic)) blocks.push({ graphic, pinned: true, selected: graphic === selected });
  }
  if (selected && !blocks.some((b) => b.graphic === selected)) blocks.push({ graphic: selected, pinned: false, selected: true });
  return { blocks, dropped };
}

const moves = (b: ControlButton) => [b.adjust, b.set, b.add, b.remove].some((m) => m && Object.keys(m).length > 0);

/**
 * THE ONE-PRESS PICK RULE (spec "The control model"): an event OFF the machine's default path whose
 * payload names exactly one `select` field with at most `PICK_CAP` options, and whose field no
 * control already `set`s, is drawn as one button per option. A default-path event's payload is
 * preparation (the quiz's Correct answer rides `judge`, which Continue walks), so it is never a
 * pick. `pathEvents` is the declaration's default path (controlModel `continueEvents`).
 */
export function pickOptions(button: ControlButton, descriptors: readonly FieldDescriptor[], pathEvents: ReadonlySet<string>, allButtons: readonly ControlButton[]): PickGroup | null {
  if (pathEvents.has(button.event) || moves(button)) return null;
  if (button.payload?.length !== 1) return null;
  const field = button.payload[0];
  const d = descriptors.find((x) => x.key === field);
  if (!d || d.kind !== 'select') return null;
  // An option with no value is "no pick" (the dropdown's "—"), which is not a choice to press.
  const options = (d.options ?? []).filter((o) => String(o.value) !== '');
  if (options.length === 0 || options.length > PICK_CAP) return null;
  if (allButtons.some((b) => b.set && Object.prototype.hasOwnProperty.call(b.set, field))) return null;
  return { field, options: options.map((o) => ({ label: o.label || String(o.value), value: String(o.value) })) };
}

/** A pick option's press: the event with its field SET to the option, the shape a `set` press has,
 *  so it rides one send and is written back only once accepted. */
export const pickButton = (button: ControlButton, group: PickGroup, value: string): ControlButton => actionButtons.pickButton(button, group, value);

/** The ± LIVE NUMBERS of a graphic: operator-visible number fields that no ⚡ event carries as
 *  payload (that field is set by its own action) and that no live candidate supplies. */
export function liveNumberFields(descriptors: readonly FieldDescriptor[], buttons: readonly ControlButton[], candidate: readonly string[] = []): FieldDescriptor[] {
  const payloadKeys = new Set(buttons.flatMap((b) => b.payload ?? []));
  return descriptors.filter((d) => d.kind === 'number' && !payloadKeys.has(d.key) && !candidate.includes(d.key));
}

/** The fields a pick group owns, which leave the cue editor's boxes for ▸ Advanced (D8). */
export function pickFields(buttons: readonly ControlButton[], descriptors: readonly FieldDescriptor[], pathEvents: ReadonlySet<string>): Set<string> {
  return new Set(buttons.flatMap((b) => pickOptions(b, descriptors, pathEvents, buttons)?.field ?? []));
}

/** The fields these buttons of a graphic move: what each adjusts, sets, adds to or removes from, and
 *  the field of a one-press pick. Never a field a payload only reads. */
export function eventMoves(pressed: readonly ControlButton[], machine: { buttons: readonly ControlButton[]; descriptors: readonly FieldDescriptor[]; path: ReadonlySet<string> }): string[] {
  return pressed.flatMap((b) => [
    ...[b.adjust, b.set, b.add, b.remove].flatMap((m) => Object.keys(m ?? {})),
    ...[pickOptions(b, machine.descriptors, machine.path, machine.buttons)?.field ?? []].flat(),
  ]);
}

/** A press's label and what it put up, naming it once: a label that already ends in the name
 *  ("Play now C1", "Take of C1") is not followed by it again. */
export function namedOnce(label: string, name: string): string {
  return name && label.endsWith(` ${name}`) ? label : `${label}: ${name}`;
}
