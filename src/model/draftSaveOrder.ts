/** Whether a queued save of the typed cue may write nothing (#2589, D9): `later` saves of the same
 *  typing were handed over after the one at `position`, and they follow it in the queue with nothing
 *  else between them (the latest at `latestAt`), so the newest carries the text and no operation
 *  queued meanwhile, a group close, a move or an Undo, needed this one written first. Positions
 *  count every operation the history queued, in order. */
export function draftSaveOvertaken(position: number, later: number, latestAt: number | undefined): boolean {
  return later > 0 && latestAt === position + later;
}

/** Where the typed cue's saves stand among the operations the rundown history queues
 *  (`useRundownHistory`), so a save that later saves of its typing overtook in the queue may write
 *  nothing when its turn comes (#2589, D9). */
export interface DraftSaveOrder {
  /** An operation was queued that takes a place among the typed saves: a save, a group close, a
   *  move, an Undo. A quiet one (it changes nothing drawn and needs no save written first) is not. */
  queued(): void;
  /** A save of `typing` was just queued, counted by `queued()`. `laterSaves` counts the saves of the
   *  same typing handed over since this one. Returns the check its turn runs: whether it may write
   *  nothing, since only later saves of its typing follow it and the newest carries the text. */
  saved(typing: object, laterSaves: () => number): () => boolean;
}

export function draftSaveOrder(): DraftSaveOrder {
  let count = 0;
  const latest = new WeakMap<object, number>();
  return {
    queued: () => { count++; },
    saved(typing, laterSaves) {
      const position = count;
      latest.set(typing, position);
      return () => draftSaveOvertaken(position, laterSaves(), latest.get(typing));
    },
  };
}
