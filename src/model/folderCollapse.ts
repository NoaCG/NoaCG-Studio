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
import { readDeviceIds, writeDeviceIds } from './deviceIds.ts';

export const FOLDER_COLLAPSE_KEY = 'spx-gfx-folder-collapse:';

export interface FolderCollapseRead {
  /** The folders this browser closed, or null when it has no record of its own. */
  ids: ReadonlySet<string> | null;
  /** False only for a newer build's record, which is never written over. */
  writable: boolean;
}

/** The record is a device-local id list, in model/deviceIds.ts's versioned format. */
export function readFolderCollapse(raw: string | null): FolderCollapseRead {
  if (raw === null) return { ids: null, writable: true };
  const read = readDeviceIds(raw);
  return { ids: read.writable ? new Set(read.ids) : null, writable: read.writable };
}

export function encodeFolderCollapse(ids: Iterable<string>): string {
  return writeDeviceIds([...new Set(ids)].sort());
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
    if (closed ? f.collapsed === true : f.collapsed === undefined) return f;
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
