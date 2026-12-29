// WHAT PRESSES CHANGE IN A PRACTICE (docs/work-specs/practice-run/spec.md Q6). On an ordinary page a press can
// write to the show: a score button its new figure, a clip its length once the server has told it. In a
// practice page those land here, over the show as it is drawn and sent, and end with the page. What the
// person types is saved as always, and only that: a practised score beside a corrected name stays out.

import type { CueFields } from '../model/cueDraftCommit.ts';
import { withItemFacts, type ItemFacts, type PlayoutItem, type ShowCue } from '../model/shows.ts';
import { storePart, type StorePart } from './storePart.ts';

export interface Practised {
  /** Cue id to the values presses gave it. */
  readonly values: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Pool item id to what the pretend server told of its file. */
  readonly facts: ReadonlyMap<string, ItemFacts>;
}

const NOTHING: Practised = { values: {}, facts: new Map() };

/** The rundown's cues with what presses gave them. The same list while nothing was pressed. */
export function practisedCues(cues: ShowCue[], { values }: Practised): ShowCue[] {
  return cues.some((c) => values[c.id]) ? cues.map((c) => (values[c.id] ? { ...c, values: { ...c.values, ...values[c.id] } } : c)) : cues;
}

/** The pool's items with the lengths and kinds learnt. The same list while nothing was. */
export function practisedItems(items: PlayoutItem[], { facts }: Practised): PlayoutItem[] {
  return items.some((i) => facts.has(i.id)) ? items.map((i) => withItemFacts(i, facts.get(i.id))) : items;
}

export interface PracticeLayer {
  part: StorePart<Practised>;
  /** A press gave a cue these values. */
  pressed: (cueId: string, values: Record<string, string>) => void;
  /** The pretend server told these files' lengths and kinds. */
  learnt: (facts: ReadonlyMap<string, ItemFacts>) => void;
  /** Typing starts in a cue as the page shows it (null: it goes on); answers the cue as stored. */
  typing: <T extends { id: string; values: Record<string, string> }>(cue: T | null) => T | null;
  /** The person typed into these fields, whatever they hold now. */
  typed: (cueId: string, fields: readonly string[]) => void;
  /** The text to save of what was typed: every field the person did not type is the stored cue's own, or
   *  left out where the stored cue has none. What they did type replaces a practised value of that field. */
  toSave: (cueId: string, fields: CueFields) => CueFields;
  /** A text the typing started from or went through, as the store held it: without what was practised. */
  stored: (cueId: string, base: CueFields) => CueFields;
}

/** `stored`: the show's own values of a cue. `practising` false: nothing is ever kept here, and a text
 *  passes through as it is. */
export function createPracticeLayer(stored: (cueId: string) => Record<string, string> | undefined, practising: boolean): PracticeLayer {
  const part = storePart<Practised>(NOTHING);
  let from: { cueId: string; values: Record<string, string>; under: Record<string, string>; typed: Set<string> } | null = null;
  return {
    part,
    pressed: (cueId, values) => part.set((was) => ({ ...was, values: { ...was.values, [cueId]: { ...was.values[cueId], ...values } } })),
    learnt: (facts) => part.set((was) => ({ ...was, facts: new Map([...was.facts, ...facts]) })),
    typing: (cue) => {
      if (!practising || !cue) return cue;
      const under = stored(cue.id) ?? cue.values;
      from = { cueId: cue.id, values: { ...cue.values }, under: { ...under }, typed: new Set() };
      return { ...cue, values: under };
    },
    typed: (cueId, fields) => {
      if (from?.cueId === cueId) for (const key of fields) from.typed.add(key);
    },
    stored: (cueId, base) => {
      if (from?.cueId !== cueId) return base;
      const { values, under } = from;
      return { ...base, values: Object.fromEntries(Object.entries(base.values).flatMap(([key, value]) => (value !== values[key] ? [[key, value]] : key in under ? [[key, under[key]]] : []))) };
    },
    toSave: (cueId, fields) => {
      const own = practising ? stored(cueId) : undefined;
      if (from?.cueId !== cueId || !own) return fields;
      const { typed } = from;
      const pressed = part.get().values[cueId];
      if (pressed && Object.keys(pressed).some((key) => typed.has(key))) {
        const left = Object.fromEntries(Object.entries(pressed).filter(([key]) => !typed.has(key)));
        part.set((was) => ({ ...was, values: { ...was.values, [cueId]: left } }));
      }
      return { ...fields, values: Object.fromEntries(Object.entries(fields.values).flatMap(([key, value]) => (typed.has(key) ? [[key, value]] : key in own ? [[key, own[key]]] : []))) };
    },
  };
}
