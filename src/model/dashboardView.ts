// HOW THIS DEVICE LOOKS AT A PRODUCTION'S DASHBOARDS (docs/work-specs/operator-dashboards/spec.md):
// the ordinary page or a dashboard, with or without the rundown beside it, and which dashboard. Personal and per browser,
// like the rundown's width and its open folders (./folderCollapse.ts): choosing one writes nothing to
// the production and changes nothing for another operator. The dashboards themselves are the show's.

import type { DashboardView } from '../control/dashboard';

export interface DashboardLook {
  view: DashboardView;
  /** The rundown stands beside the dashboard. */
  rundown: boolean;
  dashboard: string | null;
}

const KEY = 'spx-gfx-dashboard-view:';
const PLAIN: DashboardLook = { view: 'rundown', rundown: true, dashboard: null };

/** The stored look, or the plain rundown for anything that is not one. */
export function readDashboardLook(raw: string | null): DashboardLook {
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<DashboardLook> | null;
    if (!v || (v.view !== 'rundown' && v.view !== 'dashboard')) return PLAIN;
    return { view: v.view, rundown: v.rundown !== false, dashboard: typeof v.dashboard === 'string' ? v.dashboard : null };
  } catch {
    return PLAIN;
  }
}

export function loadDashboardLook(showId: string): DashboardLook {
  try {
    return readDashboardLook(localStorage.getItem(KEY + showId));
  } catch {
    return PLAIN;
  }
}

export function saveDashboardLook(showId: string, look: DashboardLook): void {
  try {
    localStorage.setItem(KEY + showId, JSON.stringify(look));
  } catch {
    // A browser that refuses storage keeps the look until the page closes.
  }
}
