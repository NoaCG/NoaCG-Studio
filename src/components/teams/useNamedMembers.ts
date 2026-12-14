// Team members as Home and the production page show them: by the username each chose, else the
// name they gave at join (#798, #3234, #3283). The production page is a live page: its read of
// `usernames` is declared live-path by 0148.

import { useEffect, useMemo, useState } from 'react';
import type { TeamMember } from '../../backend/teams';
import { namedMembers, usernamesOf } from '../../backend/username';

/** `members` with usernames applied. Asked again whenever the set of members changes; the last
 *  answer stays applied while it asks. */
export function useNamedMembers(members: TeamMember[]): TeamMember[] {
  const [usernames, setUsernames] = useState<Map<string, string>>(() => new Map());
  // The team store hands over a new array on every poll; the read is asked again only when the
  // set of members changes, so a page held open through a show is not reading every 15 s.
  const ids = [...new Set(members.map((m) => m.userId))].sort().join(',');
  useEffect(() => {
    let current = true;
    void usernamesOf(ids ? ids.split(',') : []).then((answer) => {
      if (current) setUsernames(answer);
    });
    return () => {
      current = false;
    };
  }, [ids]);
  return useMemo(() => namedMembers(members, usernames), [members, usernames]);
}
