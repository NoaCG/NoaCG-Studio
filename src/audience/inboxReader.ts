/** The server's answer to "what changed since" (`audience_changes`, migration 0185): the messages that
 *  changed, oldest first, how many there are in all, and the time to ask from next. */
export interface InboxChanges<T> {
  at: string;
  total: number;
  rows: T[];
}

/** How often the whole inbox is read again whatever the changes said. */
export const INBOX_FULL_EVERY_MS = 10 * 60_000;

/** How far before its last answer a read asks from. A write shows the time it began, not the time it
 *  was stored, so one the server was slow to store would else be missed until the next whole read. */
export const INBOX_LOOK_BACK_MS = 30_000;

/** `rows` put into `held` by id: a known message keeps its place, a new one goes after those of its
 *  time. Messages added in one call share their time, so their order is the one they came in. */
function merged<T extends { id: string; created_at: string }>(held: readonly T[], rows: readonly T[]): T[] {
  const byId = new Map(held.map((r) => [r.id, r]));
  for (const r of rows) byId.set(r.id, r);
  // The server's times are all in UTC, so they compare as text.
  return [...byId.values()].sort((a, b) => (a.created_at === b.created_at ? 0 : a.created_at < b.created_at ? -1 : 1));
}

/**
 * A production's whole message inbox, oldest first, reading only what changed since the last read
 * (issue #4150: the whole of a large one is megabytes, and the page asks every few seconds).
 *
 * A removed message leaves no change to read, so it shows as another number of messages than the
 * server's; then, and every INBOX_FULL_EVERY_MS, the inbox is read whole.
 *
 * Reads never overlap. A call during a read gets the NEXT one, shared by every call that waits: it
 * may follow a write of its own, which the read under way may not have seen.
 */
export function inboxReader<T extends { id: string; created_at: string }>(
  ask: (since: string | null) => Promise<InboxChanges<T>>,
  now: () => number = Date.now,
): () => Promise<T[]> {
  let held: { rows: T[]; at: string; fullAt: number } | null = null;
  let running: Promise<T[]> | null = null;
  let next: Promise<T[]> | null = null;

  const read = async (): Promise<T[]> => {
    if (held && now() - held.fullAt < INBOX_FULL_EVERY_MS) {
      const { at, total, rows } = await ask(new Date(Date.parse(held.at) - INBOX_LOOK_BACK_MS).toISOString());
      const all = rows.length > 0 ? merged(held.rows, rows) : held.rows;
      if (all.length === total) {
        held = { ...held, rows: all, at };
        return [...all];
      }
    }
    const { at, rows } = await ask(null);
    const still = new Set(rows.map((r) => r.id));
    held = { rows: merged((held?.rows ?? []).filter((r) => still.has(r.id)), rows), at, fullAt: now() };
    return [...held.rows];
  };
  const start = (): Promise<T[]> => {
    next = null;
    const mine: Promise<T[]> = read().finally(() => {
      if (running === mine) running = next;
    });
    running = mine;
    return mine;
  };
  return () => (running ? (next ??= running.then(start, start)) : start());
}
