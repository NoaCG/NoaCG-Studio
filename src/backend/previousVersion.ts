// The version an agent's save replaced, made ready to restore (issue #4849). The write itself is
// `restorePreviousVersion` in store/saveActions.ts, which compares `replacedAt` once more.

import { graphicById } from '../model/library';
import type { PreviousVersion } from '../model/graphicDoc';
import { hasStorageSentinel } from './assets';
import { syncNow, withStoredFiles } from './syncController';

const MISSING_FILE = 'A picture of that version could not be fetched. Check your connection and try again.';

/** The version kept behind graphic `id`, its files fetched, while it is still the one named by
 *  `replacedAt`. Synced first, so another save an agent made meanwhile is seen here. */
export async function readyPreviousVersion(id: string, replacedAt: string): Promise<{ version: PreviousVersion } | { error: string }> {
  await syncNow().catch(() => {}); // Offline, what this device holds is restored.
  const kept = graphicById(id)?.previous;
  if (!kept || kept.replacedAt !== replacedAt) return { error: 'The graphic changed meanwhile. Look again before you restore.' };
  try {
    const version = hasStorageSentinel(kept) ? await withStoredFiles(kept) : kept;
    // A page from before this rule fetched kept files itself, and wrote a missing one as nothing.
    if ([version.template, version.baseline].some((t) => t?.assets?.some((a) => a.data === ''))) return { error: MISSING_FILE };
    return { version };
  } catch {
    return { error: MISSING_FILE };
  }
}
