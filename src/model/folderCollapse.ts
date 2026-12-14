// WHICH FOLDERS THIS BROWSER HAS CLOSED (docs/work-specs/show-control-surfaces/spec.md AC-5, owner
// decision O1): opening or closing a rundown folder is screen comfort, like the rundown's width in
// model/prefs.ts, so it lives in this browser's storage, one record per production, and never on the
// production. Toggling writes nothing to the show, so a teammate or another tab sees what it saw.
//
// A production an older build saved still carries `ShowFolder.collapsed`. A browser with no record of
// its own starts from those flags, read once when the page opens the production; nothing writes the
// flag any more. Device-level, like the panel sizes: not scoped to the account (model/accountScope.ts).
//
// Pure apart from the two storage helpers, so scripts/folder-collapse.test.mjs runs it in Node.

import type { ShowFolder } from './shows';

export const FOLDER_COLLAPSE_KEY = 'spx-gfx-folder-collapse:';

/** Format version, stamped as `v`. 1: `{ v, collapsed: folderId[] }`. A newer record reads as none
 *  and is never written over. */
export const FOLDER_COLLAPSE_VERSION = 1;

export interface FolderCollapseRead {
  /** The folders this browser closed, or null when it has no record of its own. */
  ids: ReadonlySet<string> | null;
  /** False only for a newer build's record. */
  writable: boolean;
}

export function readFolderCollapse(raw: string | null): FolderCollapseRead {
  if (!raw) return { ids: null, writable: true };
  try {
    const rec = JSON.parse(raw) as { v?: unknown; collapsed?: unknown };
    if (typeof rec?.v === 'number' && rec.v > FOLDER_COLLAPSE_VERSION) return { ids: null, writable: false };
    if (rec?.v !== FOLDER_COLLAPSE_VERSION || !Array.isArray(rec.collapsed)) return { ids: null, writable: true };
    return { ids: new Set(rec.collapsed.filter((id): id is string => typeof id === 'string')), writable: true };
  } catch {
    return { ids: null, writable: true };
  }
}

export function encodeFolderCollapse(ids: Iterable<string>): string {
  return JSON.stringify({ v: FOLDER_COLLAPSE_VERSION, collapsed: [...new Set(ids)].sort() });
}

/** Where a browser with no record starts: the folders the production still stores as collapsed. */
export function storedCollapse(folders: readonly ShowFolder[] | undefined): ReadonlySet<string> {
  return new Set((folders ?? []).filter((f) => f.collapsed === true).map((f) => f.id));
}

/** The folders as this browser draws them: `collapsed` set from `ids`, the stored flag ignored. An
 *  unchanged folder is the same object, so a memo over the list holds. */
export function withCollapse(folders: readonly ShowFolder[], ids: ReadonlySet<string>): ShowFolder[] {
  return folders.map((f) => {
    const closed = ids.has(f.id);
    if ((f.collapsed === true) === closed && (closed || f.collapsed === undefined)) return f;
    const { collapsed: _stored, ...rest } = f;
    return closed ? { ...rest, collapsed: true } : rest;
  });
}

/** This browser's record for a production, or the read of none when storage refuses. */
export function loadFolderCollapse(showId: string): FolderCollapseRead {
  try {
    return readFolderCollapse(localStorage.getItem(FOLDER_COLLAPSE_KEY + showId));
  } catch {
    return { ids: null, writable: false };
  }
}

export function saveFolderCollapse(showId: string, ids: Iterable<string>): void {
  try {
    localStorage.setItem(FOLDER_COLLAPSE_KEY + showId, encodeFolderCollapse(ids));
  } catch {
    // A browser that refuses storage keeps the folder as toggled until the page closes.
  }
}
