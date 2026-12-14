import { useCallback, useRef, useState } from 'react';
import { loadFolderCollapse, saveFolderToggle, storedCollapse } from '../../model/folderCollapse';
import type { Show } from '../../model/shows';

interface CollapseState {
  showId: string;
  ids: ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * Which folders this browser has closed on a production (model/folderCollapse.ts, show-control-surfaces
 * AC-5). Read when the page opens the production: this browser's own record, or else the flags the
 * production stores, once. A toggle writes this browser's record and never the production, and another
 * tab's toggle is not followed: each screen keeps its own.
 */
export function useFolderCollapse(show: Pick<Show, 'id' | 'folders'> | null | undefined): { collapsed: ReadonlySet<string>; toggle: (folderId: string) => void } {
  const [state, setState] = useState<CollapseState | null>(null);
  let current = state;
  if (show && current?.showId !== show.id) {
    const read = loadFolderCollapse(show.id);
    current = { showId: show.id, ids: read.ids ?? storedCollapse(show.folders) };
    setState(current);
  }
  const latest = useRef(current);
  latest.current = current;
  const toggle = useCallback((folderId: string) => {
    const s = latest.current;
    if (!s) return;
    const ids = new Set(s.ids);
    const closed = !ids.delete(folderId);
    if (closed) ids.add(folderId);
    // Saved as this one change over the record as it stands now: another tab's toggles survive,
    // and a newer build's record written since this page opened is left alone.
    saveFolderToggle(s.showId, s.ids, folderId, closed);
    latest.current = { ...s, ids };
    setState(latest.current);
  }, []);
  return { collapsed: current?.ids ?? NONE, toggle };
}
