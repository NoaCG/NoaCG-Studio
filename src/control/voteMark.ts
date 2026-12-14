// A VOTE FOLLOW UPDATE'S MARK (#3467): beside `data` on the update a running vote's counts go out
// in (./resultFollow.ts), the round whose counts it carries and their total. The page's action log
// folds a run of one round into one line (./eventLog.ts), and a page that starts sending never airs
// fewer votes than the layer was already sent (./graphicVerbs.ts `followFigures`). Renderers never
// read it.

export interface VoteMark {
  /** The round and its revision (`<id>@<revision>`): Clear results keeps the id and starts the
   *  count again, so a cleared vote is another one. */
  round: string;
  total: number;
}

/** A vote mark off the wire, or null when the row carries none. */
export function readVoteMark(value: unknown): VoteMark | null {
  const v = value as Partial<VoteMark> | null;
  return v && typeof v === 'object' && typeof v.round === 'string' && typeof v.total === 'number' && Number.isFinite(v.total) ? { round: v.round, total: v.total } : null;
}

/** Whether `mark` is an older reading than `top`: the same round, with fewer votes. */
export const behindMark = (top: VoteMark | null | undefined, mark: VoteMark): boolean => !!top && top.round === mark.round && mark.total < top.total;
