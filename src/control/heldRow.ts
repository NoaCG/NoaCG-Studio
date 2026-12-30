// THE ROW THE OPERATOR HOLDS WAS REMOVED (#5014): by a teammate, an older open page or another tab. With
// its graphic still up, the cursor goes to another cue of that graphic, so Out acts on what is on air;
// else it goes to the first cue, as it always did. Pure (scripts/held-row.test.mjs).

export interface HeldRow {
  id: string;
  sourceId: string;
  /** Its place in the rundown. */
  at: number;
}

/** The cue the cursor goes to, or null for the first one. `up`: the cue its graphic is up with, which may
 *  be the one that is gone. The one that is up comes first, then the nearest, the one after it on a tie. */
export function rowAfter(gone: HeldRow, cues: readonly { id: string; sourceId: string }[], up: string | null | undefined): string | null {
  if (!up) return null;
  const others = cues.map((c, i) => ({ id: c.id, sourceId: c.sourceId, off: i >= gone.at ? i - gone.at : gone.at - 1 - i, after: i >= gone.at })).filter((c) => c.sourceId === gone.sourceId);
  const near = others.sort((a, b) => a.off - b.off || Number(b.after) - Number(a.after))[0];
  return (others.find((c) => c.id === up) ?? near)?.id ?? null;
}
