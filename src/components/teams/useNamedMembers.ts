// Team members as Home and the production page show them: by the username each chose, else the
// name they gave at join (#798, #3234, #3283). The production page is a live page: its read of
// `usernames` is declared live-path by 0148.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { TeamMember } from '../../backend/teams';
import { namedMembers, readUsernames, useStoredUsername } from '../../backend/username';
import { watchUsernames, type UsernameWatch } from '../../backend/usernameWatch';

/** `members` with usernames applied. One watch per set of members (backend/usernameWatch.ts): it
 *  asks at once, every two minutes, soon after a failed read, and again on the account's own
 *  rename; the last answer stays applied while it asks. `everyRefresh` is Home's: it also asks on
 *  each refresh of the team store (a new `members` array), so a teammate's new name shows within
 *  one poll. The production page, held open through a show, leaves it off. */
export function useNamedMembers(members: TeamMember[], { everyRefresh = false } = {}): TeamMember[] {
  const [usernames, setUsernames] = useState<Map<string, string>>(() => new Map());
  const ids = [...new Set(members.map((m) => m.userId))].sort().join(',');
  const own = useStoredUsername();
  const watch = useRef<UsernameWatch | null>(null);
  useEffect(() => {
    const w = watchUsernames(() => readUsernames(ids ? ids.split(',') : []), setUsernames);
    watch.current = w;
    return () => {
      w.stop();
      watch.current = null;
    };
  }, [ids, own]);
  useEffect(() => {
    if (everyRefresh) watch.current?.poke();
  }, [everyRefresh, members]);
  return useMemo(() => namedMembers(members, usernames), [members, usernames]);
}
