// THE RUNDOWN'S FIND (docs/work-specs/show-control-surfaces/spec.md AC-4): a cue matches when its
// texts (label, field summary, note, folder name) together contain every typed word, ignoring case
// and accents, so "aino" finds "Äino" and "example aino" finds "Aino Example". Pure, so
// scripts/rundown-find.test.mjs runs it in Node.

import { normalizeSearchText } from './taxonomy.ts';

/** Lowercase, accents dropped: the fold Home's graphics search uses, so both find a word alike. */
export const foldText = normalizeSearchText;

/** The words of a query; none for a blank one. */
export function findWords(query: string): string[] {
  return foldText(query).split(/\s+/).filter(Boolean);
}

/** The ids, in the given order, whose texts hold every word of `query`. A blank query matches none. */
export function findMatches(entries: readonly { id: string; texts: readonly (string | null | undefined)[] }[], query: string): string[] {
  const words = findWords(query);
  if (!words.length) return [];
  return entries
    .filter((e) => {
      const hay = foldText(e.texts.filter(Boolean).join('\n'));
      return words.every((w) => hay.includes(w));
    })
    .map((e) => e.id);
}
