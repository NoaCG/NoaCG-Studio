// THE RESULT OF A QUESTIONS AND ANSWERS (docs/work-specs/audience-question-types/spec.md, D4 and owner
// decision 6): its approved questions, by upvotes while they are on, else in the operator's order.
// The one ordering every surface reads, so the list the operator sees is the list that airs.
//
// Pure and Node-runnable (scripts/audience-questions.test.mjs).

import { moveItem } from './questions.ts';

/** A question as the ordering reads it: an AudienceSubmission satisfies it. */
export interface OrderedRow {
  id: string;
  roundId?: string | null;
  status: 'new' | 'approved' | 'rejected';
  createdAt: string;
}

const oldestFirst = (a: OrderedRow, b: OrderedRow) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/**
 * The approved questions of `roundId`, in result order. A waiting or hidden one is never in it.
 *  - Upvotes on: most upvoted first; of equal counts the oldest first.
 *  - Upvotes off: the operator's `order`; one it does not name comes after, oldest first.
 */
export function rankQuestions<R extends OrderedRow>(
  rows: readonly R[],
  roundId: string | null | undefined,
  by: { upvotes: boolean; counts?: Readonly<Record<string, number>>; order?: readonly string[] },
): R[] {
  if (!roundId) return [];
  const approved = rows.filter((r) => r.roundId === roundId && r.status === 'approved').sort(oldestFirst);
  if (by.upvotes) return approved.sort((a, b) => (by.counts?.[b.id] ?? 0) - (by.counts?.[a.id] ?? 0));
  const place = new Map((by.order ?? []).map((id, i) => [id, i]));
  return approved.sort((a, b) => (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity) || 0);
}

/** The order after moving `id` by `by` places in the list the operator sees. */
export function movedOrder(ranked: readonly OrderedRow[], id: string, by: number): string[] {
  const ids = ranked.map((r) => r.id);
  const at = ids.indexOf(id);
  return moveItem(ids, at, at + by);
}
