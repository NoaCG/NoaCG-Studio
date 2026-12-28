// WHAT A CUE LETS ONE TYPE, and why not the rest: one answer for "Cues in a spreadsheet" (./cueBook.ts)
// and for changing a show by asking (./showReading.ts, docs/work-specs/change-show/spec.md A3).
//
// Pure and free of the browser's store: which graphics read their own sheet is handed in
// (model/shows.ts `ownSheetGraphics`, model/ownReaderHolds.ts).

import type { FieldDescriptor } from '../model/fieldModel';
import { mappedCueIds } from '../model/resultCues';
import { joinCards } from '../model/joinCues';
import { selectedFields, selectionReadOnly } from '../model/productionData';
import type { SavedGraphic } from '../model/packets';
import type { Show, ShowCue } from '../model/shows';
import { eventButtons } from './controlModel';
import { sheetFields } from './cueSheet';
import { isQuizBoard } from './messageStaging';
import { quizFields } from './quizSheet';

/** What a press hears when the production is no longer the one that was looked at. */
export const LOOK_AGAIN = 'The production has changed. Look again.';

/** A field's reason among these, or undefined: a field may be called `constructor`. */
export const reasonOf = (kept: Record<string, string> | undefined, field: string): string | undefined => (kept && Object.prototype.hasOwnProperty.call(kept, field) ? kept[field] : undefined);

/** The fields a graphic's own buttons change: the score, a clock, a penalty. */
export function pressedFields(js: string): Set<string> {
  return new Set(eventButtons(js).flatMap((b) => [b.adjust, b.set, b.add, b.remove].flatMap((moved) => Object.keys(moved ?? {}))));
}

export interface GraphicTyping {
  /** Why nothing of the graphic is typed cue by cue, or null. */
  why: string | null;
  /** The fields its cues type. */
  typed: FieldDescriptor[];
  /** The other fields of the cue editor, and why each is left out. */
  kept: Record<string, string>;
}

/** `own`: the graphics that read their own sheet, by name. */
export function graphicTyping(show: Pick<Show, 'graphics' | 'bindings'>, own: ReadonlySet<string>): (g: SavedGraphic) => GraphicTyping {
  const joins = new Set(joinCards(show).map((c) => c.graphicId));
  return (g) => {
    const why = g.template.foreign ? 'its values are typed in its own form'
      : joins.has(g.id) ? 'a Join card, which NoaCG fills'
      : own.has(g.name) ? 'it reads its own sheet'
      : null;
    const pressed = pressedFields(g.template.js ?? '');
    const typed: FieldDescriptor[] = [];
    const kept: Record<string, string> = {};
    for (const d of sheetFields(g.template)) {
      if (d.kind === 'image') kept[d.key] = 'a picture';
      else if (pressed.has(d.key)) kept[d.key] = 'a button of the graphic changes it';
      else if (show.bindings?.[g.name]?.[d.key]) kept[d.key] = 'it follows data';
      else typed.push(d);
    }
    return { why, typed, kept };
  };
}

/** Whether a graphic is a quiz board, which has an importer of its own. */
export const quizBoard = (g: SavedGraphic): boolean => !!quizFields(g.template) || isQuizBoard(g.template.fields ?? []);

/** Why nothing of a graphic cue is typed though its graphic's other cues are, or null. */
export function cueWhy(show: Pick<Show, 'resultCues' | 'voteCues' | 'collections'>): (cue: ShowCue) => string | null {
  const results = mappedCueIds(show);
  return (c) => (results.has(c.id) ? 'a vote or a question fills it'
    : c.typed !== undefined || selectionReadOnly(c, show.collections) ? 'it was set up another way'
    : null);
}

/** The fields not typed in this cue alone: a prepared message's, a live candidate's. */
export const cueOff = (show: Pick<Show, 'collections'>, c: ShowCue): string[] => [...(c.stagedFrom?.fields ?? []), ...selectedFields(c, show.collections)];
