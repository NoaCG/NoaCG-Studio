import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { dashboardTrial } from '../../model/dashboardTrial';
import { readDashboardView, writeDashboardView, type DashboardView } from '../../model/dashboardView';
import type { RundownEditKey } from '../playoutKeys';

/** What stands over the rundown's column: the cue's text, or what Arrange changes. `arrange-cue`: the text of
 *  a cue opened from Arrange, which is still on. */
export type DashboardSide = 'cue' | 'arrange' | 'arrange-cue' | null;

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
 *  null where the dashboard is not offered. */
export function useDashboard(showId: string): DashboardState | null {
  const [state, setState] = useState(() => ({ showId, side: null as DashboardSide, ...readDashboardView(showId) }));
  const editKeyRef = useRef<((key: RundownEditKey) => void) | null>(null);
  // Another production's place is its own.
  const now = state.showId === showId ? state : { showId, side: null, ...readDashboardView(showId) };
  if (now !== state) setState(now);
  const change = useCallback((patch: Partial<Place>) => setState((s) => {
    const next = { ...s, ...patch, ...(patch.view === 'rundown' ? { side: null } : {}) };
    writeDashboardView(next.showId, patch);
    return next;
  }), []);
  const setSide = useCallback((side: DashboardSide) => setState((s) => ({ ...s, side })), []);
  const fits = useSyncExternalStore(hearWidth, () => wide.matches);
  if (!dashboardTrial || !fits) return null;
  return { ...now, change, setSide, editKeyRef };
}
