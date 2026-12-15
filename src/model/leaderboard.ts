// THE QUIZ LEADERBOARD (docs/work-specs/audience-question-types/spec.md AC-8): approved nicknames
// ordered by their quiz points, onto any graphic that has the ranking's own rows.
//
// Where points come from: each REVEALED quiz question gives one point to every phone whose vote was
// its correct option. The correct option and the reveal live only on the question in this record
// (the quiz step, D3), so the list of answers is made here and sent with each read of the points
// (migration 0157, `audience_quiz_points`), which counts each closed round once and answers only
// approved nicknames. A question not yet revealed, or revealed and taken back, sends nothing.
//
// Where rows go: fields titled `Name 1`, `Points 1`, `Name 2`, ... (the ranking recipe's titles,
// templates/behaviours/ranking.ts), so a catalog leaderboard, an imported ranking design and a
// CLI-made graphic all take it. As many rows as the graphic has pairs; the rest are emptied.

import { readQuestions, type ShowQuestion } from './questions';
import { lastTitled } from './wordCloud';

type Field = { field: string; title?: string };

/** One revealed quiz question as the points read wants it: its closed count and correct option. */
export interface QuizAnswer {
  roundId: string;
  option: number;
}

/** One approved nickname and its points, as the server answers it. */
export interface QuizScore {
  name: string;
  points: number;
}

/** A row on air: its place (shared on a tie), the nickname and the points. */
export interface LeaderboardRow extends QuizScore {
  place: number;
}

/** The `Show.resultCues` key of a leaderboard cue on `graphicId`. One cue per graphic, so a top
 *  five and a top ten can both be in the rundown and both follow. Never a question id ('#'). */
export const LEADERBOARD_KEY = '#leaderboard:';
export const leaderboardKey = (graphicId: string): string => `${LEADERBOARD_KEY}${graphicId}`;
export const isLeaderboardKey = (key: string): boolean => key.startsWith(LEADERBOARD_KEY);
/** The graphic a leaderboard key is for. */
export const leaderboardGraphicOf = (key: string): string => key.slice(LEADERBOARD_KEY.length);

/** The answers of every revealed quiz question in `questions` (a production's stored list). */
export function revealedAnswers(questions: unknown): QuizAnswer[] {
  return readQuestions(questions).flatMap((q: ShowQuestion) =>
    q.type === 'quiz' && q.revealed && typeof q.correct === 'number' ? [{ roundId: q.revealed, option: q.correct }] : [],
  );
}

/** Ordered by points, then by name; a tie shares a place (1, 1, 3). Cut to `limit` rows. */
export function placeRows(scores: readonly QuizScore[], limit = Infinity): LeaderboardRow[] {
  const sorted = scores
    .filter((s) => s.name.trim() !== '' && Number.isFinite(s.points) && s.points > 0)
    .map((s) => ({ name: s.name.trim(), points: Math.floor(s.points) }))
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  return sorted.slice(0, Math.max(0, limit)).map((s) => ({ ...s, place: 1 + sorted.filter((o) => o.points > s.points).length }));
}

/** A graphic's leaderboard rows: the field ids of `Name N` and `Points N`, row 1 first, for every N
 *  from 1 that has both. Null when it has no first row. */
export function leaderboardMap(fields: readonly Field[]): { name: string; points: string }[] | null {
  const rows: { name: string; points: string }[] = [];
  for (let n = 1; ; n++) {
    const name = lastTitled(fields, [`name ${n}`]);
    const points = lastTitled(fields, [`points ${n}`]);
    if (!name || !points) break;
    rows.push({ name, points });
  }
  return rows.length > 0 ? rows : null;
}

/** The values a leaderboard cue holds: the top rows in order, every other row empty. */
export function leaderboardValues(map: readonly { name: string; points: string }[], scores: readonly QuizScore[]): Record<string, string> {
  const rows = placeRows(scores, map.length);
  const values: Record<string, string> = {};
  map.forEach((slot, i) => {
    values[slot.name] = rows[i]?.name ?? '';
    values[slot.points] = rows[i] ? String(rows[i].points) : '';
  });
  return values;
}
