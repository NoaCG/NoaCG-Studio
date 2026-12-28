import { useCallback, useRef, useState } from 'react';
import { dashboardTrial } from '../../model/dashboardTrial';
import { readDashboardView, writeDashboardView, type DashboardView } from '../../model/dashboardView';
import type { RundownEditKey } from '../playoutKeys';

/** What stands over the rundown's column: the cue's text, or what Arrange changes. */
export type DashboardSide = 'cue' | 'arrange' | null;

export interface DashboardState extends DashboardView {
  side: DashboardSide;
  change: (patch: Partial<DashboardView>) => void;
  setSide: (side: DashboardSide) => void;
  /** Undo, Redo and Delete while Arrange is on: the board answers, never the rundown (board-rules.md B5). */
  editKeyRef: { current: ((key: RundownEditKey) => void) | null };
}

/** How this computer looks at one production (docs/work-specs/dashboard-pages/board-rules.md B2, B3), or
 *  null where the dashboard is not offered. */
export function useDashboard(showId: string): DashboardState | null {
  const [state, setState] = useState(() => ({ showId, side: null as DashboardSide, ...readDashboardView(showId) }));
  const editKeyRef = useRef<((key: RundownEditKey) => void) | null>(null);
  // Another production's page and place are its own.
  const now = state.showId === showId ? state : { showId, side: null, ...readDashboardView(showId) };
  if (now !== state) setState(now);
  const change = useCallback((patch: Partial<DashboardView>) => setState((s) => {
    const next = { ...s, ...patch, ...(patch.view === 'rundown' ? { side: null } : {}) };
    writeDashboardView(next.showId, { view: next.view, page: next.page, folded: next.folded });
    return next;
  }), []);
  const setSide = useCallback((side: DashboardSide) => setState((s) => ({ ...s, side })), []);
  if (!dashboardTrial) return null;
  return { ...now, change, setSide, editKeyRef };
}
