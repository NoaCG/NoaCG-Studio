// Team members as Home shows them: by the username each chose, else the name they gave at join
// (#798, #3234). Home only. The production page is a live page and must not read `usernames`
// (see `withUsernames` in src/backend/username.ts), so it keeps the join names.

import { useEffect, useMemo, useState } from 'react';
import type { TeamMember } from '../../backend/teams';
import { namedMembers, usernamesOf } from '../../backend/username';

/** `members` with usernames applied. Asked again whenever the team store refreshes its members;
 *  the last answer stays applied while it asks. */
export function useNamedMembers(members: TeamMember[]): TeamMember[] {
  const [usernames, setUsernames] = useState<Map<string, string>>(() => new Map());
  useEffect(() => {
    let current = true;
    void usernamesOf(members.map((m) => m.userId)).then((answer) => {
      if (current) setUsernames(answer);
    });
    return () => {
      current = false;
    };
  }, [members]);
  return useMemo(() => namedMembers(members, usernames), [members, usernames]);
}
