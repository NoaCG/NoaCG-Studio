// Team members as Home and the production page show them: by the username each chose, else the
// name they gave at join (#798, #3234, #3283). The production page is a live page: its read of
// `usernames` is declared live-path by 0148.

import { useEffect, useMemo, useState } from 'react';
import type { TeamMember } from '../../backend/teams';
import { namedMembers, readUsernames, useStoredUsername } from '../../backend/username';
import { watchUsernames } from '../../backend/usernameWatch';

/** `members` with usernames applied, asked again every two minutes and soon after a failed read
 *  (backend/usernameWatch.ts), and on the account's own rename; the last answer stays applied while
 *  it asks. Home asks again on every refresh of the team store too, as it always has. `live` is for
 *  a page held open through a show: it asks again only when the set of members changes, not on
 *  every 15 s poll. */
export function useNamedMembers(members: TeamMember[], { live = false } = {}): TeamMember[] {
  const [usernames, setUsernames] = useState<Map<string, string>>(() => new Map());
  const ids = [...new Set(members.map((m) => m.userId))].sort().join(',');
  const refresh = live ? ids : members;
  const own = useStoredUsername();
  useEffect(() => watchUsernames(() => readUsernames(ids ? ids.split(',') : []), setUsernames), [ids, refresh, own]);
  return useMemo(() => namedMembers(members, usernames), [members, usernames]);
}
