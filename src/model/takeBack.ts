import { durable, rebasedDurableSet } from './durableStore';
import { heldReader, writeHeld, type DurableValue } from './heldRecords.ts';

/**
 * Take back records that a failed import or set made (#4780). `made` maps each id to the time of the
 * import's own last write to it. A record edited later is somebody's work and stays, and so does every
 * record `made` does not name. Judged again on the stored list as the write lands, so an edit from
 * another tab that this one has not seen yet stays too. Run it inside `keptWrite` to learn whether
 * the storage took it.
 */
export function takeBackNew<T extends { id: string; updatedAt: string; deleted?: boolean }>(
  key: 'spx-gfx-shows' | 'spx-gfx-graphics', made: ReadonlyMap<string, string>, bury: (record: T) => void,
): { error: string | null } {
  const stored = heldReader(key);
  let found = false;
  const without = (current: DurableValue | null): DurableValue => {
    const list = stored<T[]>(current ?? '[]');
    for (const record of list) {
      const until = made.get(record.id);
      if (record.deleted || until === undefined || record.updatedAt > until) continue;
      bury(record);
      found = true;
    }
    return writeHeld(key, list);
  };
  try {
    const next = without(durable.getItem(key));
    if (!found) return { error: null };
    rebasedDurableSet(key, next, (current) => ({ value: without(current) }));
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('spx-data-changed'));
  return { error: null };
}
