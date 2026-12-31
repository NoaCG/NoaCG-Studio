// A CUE THAT GOES ON AIR ONLY WHEN IT IS PRESSED (docs/work-specs/dashboard-pages/pressed-rules.md):
// one made for a button stands in the rundown, but outside its order. What advances by itself or by
// one step (a timed end, Play next, the arrows, a folder's Take) passes it by; its own Take, its
// button and its shortcut take it as any cue. Read only here. Pure and importing nothing.

/** Whether the cue is outside the running order. A value a later build wrote counts as marked: not
 *  going by itself is the safe way to be wrong. */
export const onlyPressed = (cue: { onlyPressed?: unknown }): boolean => cue.onlyPressed !== undefined && cue.onlyPressed !== null && cue.onlyPressed !== false;

/** The mark as a copy carries it. */
export const onlyPressedMember = (cue: { onlyPressed?: unknown }): { onlyPressed?: true } => (onlyPressed(cue) ? { onlyPressed: true } : {});

/** The cues the running order takes: a folder's Take, its step and its loop read these. The same list
 *  when none is marked. */
export function inOrder<T extends { onlyPressed?: unknown }>(cues: readonly T[]): readonly T[] {
  return cues.some(onlyPressed) ? cues.filter((c) => !onlyPressed(c)) : cues;
}

/** The cue a page stands on with none picked: the first of the running order, or of a rundown of marked cues only. */
export const firstCue = <T extends { onlyPressed?: unknown }>(cues: readonly T[]): T | null => inOrder(cues)[0] ?? cues[0] ?? null;

/** The rows the arrows walk: no marked cue but the one they stand on, and no folder holding only such cues. */
export function walkRows<R extends { kind: string; id: string }>(rows: readonly R[], from: string | null, cuesOf: (row: R) => readonly { onlyPressed?: unknown }[]): R[] {
  return rows.filter((row) => {
    if (row.id === from) return true;
    const cues = cuesOf(row);
    return !cues.length || cues.some((c) => !onlyPressed(c));
  });
}

/** Why a folder whose cues are all marked has no Take. */
export const ONLY_PRESSED_FOLDER = 'Its cues go on air only when they are pressed.';
