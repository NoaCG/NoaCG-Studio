// Team members as Home and the production page show them: by the username each chose, else the
// name they gave at join (#798, #3234, #3283). The production page is a live page: its read of
// `usernames` is declared live-path by 0148.

import { useEffect, useMemo, useState } from 'react';
import type { TeamMember } from '../../backend/teams';
import { namedMembers, readUsernames, useStoredUsername } from '../../backend/username';
import { watchUsernames } from '../../backend/usernameWatch';

/** `members` with usernames applied. Asked again when the set of members or the account's own
 *  username changes, every two
 *  minutes so a changed name arrives, and soon after a failed read (backend/usernameWatch.ts); the
 *  last answer stays applied while it asks. */
export function useNamedMembers(members: TeamMember[]): TeamMember[] {
  const [usernames, setUsernames] = useState<Map<string, string>>(() => new Map());
  // The team store hands over a new array on every poll; the watch restarts only when the set of
  // members changes, so a page held open through a show is not reading every 15 s.
  const ids = [...new Set(members.map((m) => m.userId))].sort().join(',');
  // The account's own rename (the account menu) starts the watch again, so it shows at once.
  const own = useStoredUsername();
  useEffect(() => watchUsernames(() => readUsernames(ids ? ids.split(',') : []), setUsernames), [ids, own]);
  return useMemo(() => namedMembers(members, usernames), [members, usernames]);
}
