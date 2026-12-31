// WHAT THIS COMPUTER SHOWS OF A PRODUCTION'S DASHBOARD (docs/work-specs/dashboard-pages/board-rules.md
// B3): the rundown or the board, the open page, and whether the rundown is folded away. Never in the
// production: two computers show two pages of one show.

export interface DashboardView {
  view: 'rundown' | 'dashboard';
  page: string | null;
  folded: boolean;
}

const key = (showId: string) => `spx-gfx-dashboard-view:${showId}`;

export function readDashboardView(showId: string): DashboardView {
  let saved: Partial<DashboardView> = {};
  try {
    saved = (JSON.parse(localStorage.getItem(key(showId)) ?? '{}') ?? {}) as Partial<DashboardView>;
  } catch {
    // Not readable: as a computer that never opened it.
  }
  return { view: saved.view === 'dashboard' ? 'dashboard' : 'rundown', page: typeof saved.page === 'string' ? saved.page : null, folded: saved.folded === true };
}

export function writeDashboardView(showId: string, patch: Partial<DashboardView>): void {
  try {
    localStorage.setItem(key(showId), JSON.stringify({ ...readDashboardView(showId), ...patch }));
  } catch {
    // No room, or no storage: it lasts until the page is closed.
  }
}
