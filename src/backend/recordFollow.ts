// WHEN AN OPEN PAGE BRINGS ITS PRODUCTION UP FROM THE SERVER (#3377). The Live dock runs in OBS's own
// browser, which shares no storage with the operator's, so it learns of an edit saved elsewhere only
// from the server. The page reads the record's stored identity (savedRevision.ts
// `followRecord`); this is the rule for what that read means. Pure, so it runs in Node.

/**
 * Whether a read of the server's identity for the record asks this page to catch up: the server
 * moved since the last read (`seen`, undefined before the first) and is ahead of what this page
 * holds (`mine`). Acting only on a move keeps a page whose own edit is stuck (a refused save, a
 * retry in backoff) from running a pass on every read: the sync's own retry owns that.
 *
 * Personal: `mine` is the record's `updatedAt` and the newer client time wins, the sync engine's own
 * rule. Team: `mine` is the confirmed token (null while this page owes an edit, whose save brings
 * the record up itself); a token is compared as an instant, since the server may spell it otherwise.
 */
export function catchUpDue(seen: string | null | undefined, stored: string | null, mine: string | null, team: boolean): boolean {
  if (stored === null || stored === seen) return false;
  if (mine === null) return !team;
  const server = Date.parse(stored);
  const here = Date.parse(mine);
  if (!Number.isFinite(server)) return false;
  return !Number.isFinite(here) || server > here;
}
