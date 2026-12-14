/**
 * NEWEST FIRST by `updatedAt`, as a copy: the order every list of productions or graphics is
 * offered in (Home, the production picker, a production's library pick, the wizard's Finish), so
 * what was just made or changed is the first entry and the first preselected (#3418, #3460).
 * Compared as times, since a team row's stamp can be Postgres-formatted rather than ISO `Z`; an
 * unreadable stamp sorts last.
 */
export function newestFirst<T extends { updatedAt: string }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
}
