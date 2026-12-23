// WHICH GRAPHICS REACH THE HOST (docs/work-specs/host-page/spec.md D2): the production's message
// graphic (`Show.messageTarget`) and every quiz board unless the operator unticked them, and any
// other graphic the operator ticked (`Show.hostPicks`), each with the fields the host reads.
// The Host tab sends this list to the server (migrations 0150 and 0168, `host_set`); the host page then
// shows the text of whichever of them is on air.
//
// By field TITLE, the same reading the rest of the product makes (control/messageStaging.ts): a
// message's name and body, a quiz board's Question, its "Answer A".."Answer D" and its Correct
// answer, which holds a letter. A Selected answer is the contestant's pick, never the answer.
//
// Pure and Node-importable (scripts/host-graphics.test.mjs).

import type { Show } from '../model/shows';
import { isQuizBoard, lastTitled, messageFields, voteBoardFields } from './messageStaging.ts';

/** The same shape as audience/hostSetup.ts `HostGraphic`, which sends it (the layers may not
 *  import each other; the Host tab passes one to the other, so the compiler holds them equal). */
export interface HostGraphic {
  /** The graphic's control key: its name, as the command log names it. */
  g: string;
  kind: 'message' | 'quiz' | 'chosen';
  /** The fields the host reads, in reading order, with the label the host page shows. */
  fields: { f: string; label: string }[];
  /** A quiz board's Correct answer field, or null. */
  answer: string | null;
}

/** The server's bounds (0168): at most 64 graphics, 24 fields each, labels of 60 characters. */
export const MAX_GRAPHICS = 64;
const MAX_FIELDS = 24;
const label = (title: string | undefined, fallback: string) => ((title ?? '').trim() || fallback).slice(0, 60);

type Field = { field: string; title?: string };
type TypedField = Field & { ftype: string };

/** The fields that hold words (model/types.ts `Ftype`). A number is as often a setting (a countdown's
 *  minutes) as a figure on screen, and the host page draws values without their labels. */
const READ_FTYPES = new Set(['textfield', 'textarea']);

function quiz(fields: readonly Field[]): Pick<HostGraphic, 'fields' | 'answer'> {
  const question = lastTitled(fields, ['question']);
  const options = fields.filter((f) => /^answer [a-z]$/i.test((f.title ?? '').trim()));
  const read = [
    ...(question ? [{ f: question, label: 'Question' }] : []),
    ...options.map((f) => ({ f: f.field, label: label(f.title, 'Answer') })),
  ];
  return { fields: read.slice(0, MAX_FIELDS), answer: lastTitled(fields, ['correct answer']) };
}

/** A graphic's text as a light prompter reads it: its text fields, in their order. Of a vote board
 *  only the question: its counts are off air until its result step, and the host page's own question
 *  card shows them marked so. */
function words(fields: readonly TypedField[]): Pick<HostGraphic, 'fields' | 'answer'> {
  const vote = voteBoardFields(fields);
  const read = fields.filter((f) => (vote ? f.field === vote.question : READ_FTYPES.has(f.ftype)));
  return { fields: read.slice(0, MAX_FIELDS).map((f) => ({ f: f.field, label: label(f.title, 'Text') })), answer: null };
}

/** A row of the Host tab's checklist. */
export interface HostChoice {
  graphicId: string;
  on: boolean;
  /** Ticked without the operator's say: the message graphic and every quiz board. */
  start: boolean;
  item: HostGraphic;
}

/** Every graphic with text for the host, in pool order, and whether it is ticked. Past the server's
 *  MAX_GRAPHICS none reads as ticked, since it would not be sent. */
export function hostChoices(show: Pick<Show, 'graphics' | 'messageTarget' | 'hostPicks'>): HostChoice[] {
  const out: HostChoice[] = [];
  // The pool is keyed by name, but the server refuses a name listed twice, which would refuse the
  // whole list: the first one wins.
  const seen = new Set<string>();
  let room = MAX_GRAPHICS;
  for (const g of show.graphics) {
    if (!g.name || g.name.length > 200 || seen.has(g.name)) continue;
    seen.add(g.name);
    const fields = g.template.fields ?? [];
    const message = !isQuizBoard(fields) && g.id === show.messageTarget ? messageFields(fields) : null;
    const item: HostGraphic = isQuizBoard(fields)
      ? { g: g.name, kind: 'quiz', ...quiz(fields) }
      : message
        ? { g: g.name, kind: 'message', fields: [...(message.name ? [{ f: message.name, label: 'Name' }] : []), { f: message.body, label: 'Message' }], answer: null }
        : { g: g.name, kind: 'chosen', ...words(fields) };
    if (!item.fields.length && !item.answer) continue;
    const start = item.kind !== 'chosen';
    const on = room > 0 && (show.hostPicks?.[g.id] ?? start);
    if (on) room -= 1;
    out.push({ graphicId: g.id, on, start, item });
  }
  return out;
}

/** The ticked graphics, whose taken text reaches the host, in pool order. */
export function hostGraphics(show: Pick<Show, 'graphics' | 'messageTarget' | 'hostPicks'>): HostGraphic[] {
  return hostChoices(show)
    .filter((c) => c.on)
    .map((c) => c.item);
}
