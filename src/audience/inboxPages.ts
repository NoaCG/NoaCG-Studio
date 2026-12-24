/** Messages one inbox request answers at most: the server's `max_rows` (supabase/config.toml, hosted default). */
export const INBOX_PAGE = 1000;

/**
 * A production's whole message inbox, oldest first, past the server's limit of rows a request.
 *
 * `first` is the plain read, already in the server's order: messages added in one call share their
 * time, and only the server's own order keeps them as they were added. When it comes back full there
 * may be more, so the inbox is read again by id. Each page starts after the last id read, so a
 * message added or cleared between two requests cannot shift another off a page.
 */
export async function readInbox<T extends { id: string; created_at: string }>(
  first: () => Promise<T[]>,
  after: (id: string | null) => Promise<T[]>,
): Promise<T[]> {
  const plain = await first();
  if (plain.length < INBOX_PAGE) return plain;
  const place = new Map(plain.map((r, i) => [r.id, i]));
  const rows: T[] = [];
  for (let last: string | null = null; ; ) {
    const page = await after(last);
    rows.push(...page);
    if (page.length < INBOX_PAGE) break;
    last = page[page.length - 1].id;
  }
  // The server's times are all in UTC, so they compare as text.
  return rows.sort((a, b) =>
    a.created_at !== b.created_at ? (a.created_at < b.created_at ? -1 : 1)
    : (place.get(a.id) ?? INBOX_PAGE) - (place.get(b.id) ?? INBOX_PAGE));
}
