import { validateTour, type Tour } from './tourFeed';

export const tourRoles = ['player', 'group', 'leaders', 'hole', 'ticker'] as const;
export type TourRole = (typeof tourRoles)[number];
export type TourState = { version: 1; tour: Tour; selected: string; roles: Record<TourRole, string> };

// Whitelist only portable data. A file handle or feed URL never travels with the production.
export function readTourState(raw: unknown): TourState | null {
  try {
    const s = raw as TourState;
    if (s.version !== 1) return null;
    const tour = validateTour(s.tour);
    if (!tour.players.some((p) => p.id === s.selected)) return null;
    const names = tourRoles.map((r) => s.roles[r]);
    if (names.some((n) => typeof n !== 'string' || !n.trim()) || new Set(names).size !== names.length)
      return null;
    const roles = Object.fromEntries(tourRoles.map((r) => [r, s.roles[r]])) as TourState['roles'];
    return { version: 1, tour, selected: s.selected, roles };
  } catch {
    return null;
  }
}

export function displayScore(n: number) {
  return n === 0 ? 'E' : n < 0 ? '−' + -n : '+' + n;
}

export function rankedPlayers(tour: Tour) {
  const sorted = [...tour.players].sort((a, b) => a.score - b.score);
  let first = 0;
  return sorted.map((p, i) => {
    if (sorted[i - 1]?.score !== p.score) first = i;
    const tied = first !== i || sorted[i + 1]?.score === p.score;
    return { ...p, rank: (tied ? 'T' : '') + (first + 1), total: displayScore(p.score) };
  });
}

// Preserve card order for muscle memory. Only the leaderboard moves when the scores change.
export function tourFields(state: TourState, role: TourRole): Record<string, string> {
  const t = state.tour;
  const sorted = rankedPlayers(t);
  const player = sorted.find((p) => p.id === state.selected)!;
  const group = t.players
    .filter((p) => p.group === player.group)
    .map((p) => sorted.find((row) => row.id === p.id)!);
  const rows = (items: typeof sorted, count: number) =>
    Array.from({ length: count }, (_, i) => {
      const p = items[i];
      return p ? [p.name, p.total, p.rank, p.thru] : ['', '', '', ''];
    }).flat();
  const values = {
    player: [player.name, player.country, player.total, player.rank, player.thru, t.event],
    group: [t.event, t.hole, t.par, ...rows(group, 4)],
    leaders: [t.event, t.round, ...rows(sorted, 6)],
    hole: [t.hole, t.par, t.distance, t.venue, t.event],
    ticker: [t.message, t.event],
  };
  return Object.fromEntries(values[role].map((v, i) => ['f' + i, String(v)]));
}

// When a different person occupies a row, replace even the fields whose
// projected values happen to match. Never carry a cue override to a new player.
export function tourChanges(previous: TourState | undefined, next: TourState, role: TourRole) {
  const values = tourFields(next, role);
  if (!previous) return values;
  const before = tourFields(previous, role);
  const rows = (state: TourState) => {
    if (role === 'player') return [state.selected];
    if (role === 'leaders') return rankedPlayers(state.tour).map((p) => p.id);
    const group = state.tour.players.find((p) => p.id === state.selected)!.group;
    return state.tour.players.filter((p) => p.group === group).map((p) => p.id);
  };
  const old = rows(previous),
    updated = rows(next);
  return Object.fromEntries(
    Object.entries(values).filter(([field, value]) => {
      if (value !== before[field]) return true;
      const i = Number(field.slice(1));
      if (role === 'player') return i < 5 && old[0] !== updated[0];
      if (role !== 'leaders' && role !== 'group') return false;
      const row = Math.floor((i - (role === 'leaders' ? 2 : 3)) / 4);
      return row >= 0 && old[row] !== updated[row];
    }),
  );
}
