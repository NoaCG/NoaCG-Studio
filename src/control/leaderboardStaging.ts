// THE LEADERBOARD CUE (docs/work-specs/audience-question-types/spec.md AC-8): the approved
// nicknames' quiz points become the values of one cue per leaderboard graphic, kept in
// `Show.resultCues` under `leaderboardKey(graphicId)` (model/leaderboard.ts).
//
// The operator's press adds or updates the cue on the graphic they picked. Every later change that
// can move the board (a Reveal, a reveal taken back by Go live or Clear results, a nickname
// approved, rejected, edited or made anonymous) rewrites every leaderboard cue already in the
// rundown and never adds one. Nothing here airs: a cue reaches air only by Take, Update or
// Continue, like every result value.

import { isLeaderboardKey, leaderboardGraphicOf, leaderboardKey, leaderboardMap, leaderboardValues, placeRows, type QuizScore } from '../model/leaderboard';
import { readResultCues } from '../model/resultCues';
import type { Show, stageShowResult } from '../model/shows';

type Field = { field: string; title?: string };

export interface LeaderboardDeps {
  stage: typeof stageShowResult;
  commit: () => Promise<string | null>;
  setShows: (shows: Show[]) => void;
  reread: () => Show[];
}

/** Whether a graphic can take a leaderboard: a `Name 1` and a `Points 1` field at least. */
export const takesLeaderboard = (fields: readonly Field[]): boolean => leaderboardMap(fields) !== null;

/** The graphics of `show` with a leaderboard cue, as the record maps them. */
export function leaderboardGraphics(show: Pick<Show, 'resultCues'>): string[] {
  return Object.keys(readResultCues(show.resultCues)).filter(isLeaderboardKey).map(leaderboardGraphicOf);
}

/** The production's graphics that can take a leaderboard, in pool order. */
export function leaderboardDestinations(show: Pick<Show, 'graphics'>): { graphicId: string; name: string }[] {
  return show.graphics.filter((g) => takesLeaderboard(g.template.fields ?? [])).map((g) => ({ graphicId: g.id, name: g.name }));
}

type LeaderboardOutcome = { ok: boolean; message: string };

/**
 * Write `scores` into the leaderboard cue on `graphicId`. `add` (the operator's press) adds the cue
 * when there is none; without it only an existing cue is rewritten. `adopt` is a catalog board's
 * seeded cue to use as the leaderboard cue.
 */
export async function stageLeaderboard(
  showId: string,
  input: { graphicId: string; scores: readonly QuizScore[]; label: string; add: boolean; adopt?: string | null },
  deps: LeaderboardDeps,
): Promise<LeaderboardOutcome> {
  const valuesFor = (fields: readonly Field[]) => {
    const map = leaderboardMap(fields);
    return map ? leaderboardValues(map, input.scores) : null;
  };
  const made = deps.stage(showId, leaderboardKey(input.graphicId), {
    valuesFor,
    label: input.label,
    chosen: input.graphicId,
    adopt: input.adopt ?? null,
    closeOnly: !input.add,
    remember: false,
  });
  deps.setShows(made.shows);
  if (made.error) return { ok: false, message: `The leaderboard was not written: ${made.error}` };
  const failure = await deps.commit();
  const stored = deps.reread();
  deps.setShows(stored);
  if (failure) return { ok: false, message: `The leaderboard was not written: ${failure}` };
  const g = stored.find((s) => s.id === showId)?.graphics.find((x) => x.id === input.graphicId);
  const graphic = g?.name ?? 'the graphic';
  const named = placeRows(input.scores, leaderboardMap(g?.template.fields ?? [])?.length ?? 0).length;
  return {
    ok: true,
    message: named > 0
      ? `✓ The leaderboard cue on “${graphic}” holds ${named} ${named === 1 ? 'name' : 'names'}. Take or Update it when you want it on air.`
      : `✓ The leaderboard cue on “${graphic}” has no rows yet: approved nicknames appear once a quiz answer is revealed.`,
  };
}

/** Rewrite every leaderboard cue of `show` with `scores`. Adds none. The first failure is said. */
export async function restageLeaderboards(show: Pick<Show, 'id' | 'resultCues'>, scores: readonly QuizScore[], deps: LeaderboardDeps): Promise<string | null> {
  for (const graphicId of leaderboardGraphics(show)) {
    const done = await stageLeaderboard(show.id, { graphicId, scores, label: '', add: false }, deps);
    if (!done.ok) return done.message;
  }
  return null;
}

/** What the operator reads while the server does not have the points read yet (migration 0159 waits
 *  for a moment with nothing on air before it applies). */
export const LEADERBOARD_UNAVAILABLE = 'The leaderboard is waiting for a server update, so it shows no rows yet. Nothing else is affected.';

/** The points, read once: `{ scores, note: null }`; a server without the points function reads as
 *  no rows with LEADERBOARD_UNAVAILABLE; any other failure is null (unreadable). */
export async function readPoints(read: () => Promise<QuizScore[]>): Promise<{ scores: QuizScore[]; note: string | null } | null> {
  try {
    return { scores: await read(), note: null };
  } catch (err) {
    return /could not find the function|PGRST202/i.test((err as Error)?.message ?? '') ? { scores: [], note: LEADERBOARD_UNAVAILABLE } : null;
  }
}

/** Follows one after another: each starts once the one before it finished, so it reads the points
 *  when its turn comes and a slower, older reading never writes over a newer one. Called with a
 *  task (the operator's add), that task takes its turn in the same queue instead of a follow. */
export function leaderboardFollower(run: () => Promise<string | null>): (task?: () => Promise<string | null>) => Promise<string | null> {
  let last: Promise<unknown> = Promise.resolve();
  return (task = run) => {
    const next = last.then(task, task);
    last = next.catch(() => null);
    return next;
  };
}
