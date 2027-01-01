import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { readDashboardView, writeDashboardView, type DashboardView } from '../../model/dashboardView';
import type { RundownEditKey } from '../playoutKeys';

/** What stands over the rundown's column: the cue's text, the rows of a list, or what Arrange changes. `arrange-cue`: the text of
 *  a cue opened from Arrange, which is still on. */
export type DashboardSide = 'cue' | 'list' | 'arrange' | 'arrange-cue' | null;

/** The open page is the board's own state (Dashboard.tsx): turning one draws the board, not the production page. */
type Place = Omit<DashboardView, 'page'>;

export interface DashboardState extends Place {
  side: DashboardSide;
  change: (patch: Partial<Place>) => void;
  setSide: (side: DashboardSide) => void;
  /** Undo, Redo and Delete while Arrange is on: the board answers, never the rundown (board-rules.md B5). */
  editKeyRef: { current: ((key: RundownEditKey) => void) | null };
}

/** From this width the rundown stands beside the monitors (styles/playout-dashboard.css). Under it the page
 *  is one column, and a board has no place of its own there. */
const wide = window.matchMedia('(min-width: 901px)');
const hearWidth = (heard: () => void) => { wide.addEventListener('change', heard); return () => wide.removeEventListener('change', heard); };

/** How this computer looks at one production (docs/work-specs/dashboard-pages/board-rules.md B2, B3), or
 *  null where the dashboard is not offered. `added`: the production has one (`Show.dashboard`); undefined
 *  while the production is not read. Turned off on another screen, an open board stays until the operator here
 *  leaves it: no button goes from under a hand. */
export function useDashboard(showId: string, added: boolean | undefined): DashboardState | null {
  const [state, setState] = useState(() => ({ showId, seen: false, side: null as DashboardSide, ...readDashboardView(showId) }));
  const editKeyRef = useRef<((key: RundownEditKey) => void) | null>(null);
  // Another production's place is its own.
  const place = state.showId === showId ? state : { showId, seen: false, side: null, ...readDashboardView(showId) };
  const now = added && !place.seen ? { ...place, seen: true } : place;
  if (now !== state) setState(now);
  const change = useCallback((patch: Partial<Place>) => setState((s) => {
    const next = { ...s, ...patch, ...(patch.view === 'rundown' ? { side: null } : {}) };
    writeDashboardView(next.showId, patch);
    return next;
  }), []);
  const setSide = useCallback((side: DashboardSide) => setState((s) => ({ ...s, side })), []);
  const staysOpen = added === false && now.seen && now.view === 'dashboard';
  // Turned off while it was not open here: added again, it opens on the rundown (AC-12).
  useEffect(() => {
    if (added === false && !staysOpen && now.view === 'dashboard') change({ view: 'rundown' });
  }, [added, staysOpen, now.view, change]);
  const fits = useSyncExternalStore(hearWidth, () => wide.matches);
  if (!(added || staysOpen) || !fits) return null;
  return { ...now, change, setSide, editKeyRef };
}
