import { useEffect } from 'react';
import type { AuthStatus } from '../../backend/auth';
import { libraryInUse } from '../../model/durableStore';
import { createShowNamedChecked, type Show } from '../../model/shows';
import { CARRY_KEY, carriedProduction, carryNote, readCarry } from './signInAtOpen';

const readNote = () => {
  try { return readCarry(sessionStorage.getItem(CARRY_KEY)); } catch { return null; }
};

/**
 * An empty production follows its visitor through a sign-in (home/signInAtOpen.ts). While signed
 * out, the tab notes the empty production; after the reload onto the account's library, a route
 * to that production, which the account does not hold, makes one of the same name there and opens
 * it. Only a name moves: a production that holds work is never noted.
 */
export function useSignInCarry(io: {
  routeId: string;
  show: Show | null;
  backendConfigured: boolean;
  authStatus: AuthStatus;
  user: { id: string } | null;
  /** The account lookup answered that it does not hold the routed production. */
  lookedUp: boolean;
  open: (id: string) => void;
}): void {
  const { routeId, show, backendConfigured, authStatus, user, lookedUp, open } = io;
  const showId = show?.id;
  const name = show?.name;
  const teamId = show?.teamId;
  const empty = !!show && show.graphics.length === 0;

  useEffect(() => {
    if (!showId || name === undefined) return;
    const next = carryNote(
      { show: { id: showId, name, teamId, empty }, backendConfigured, authStatus, library: libraryInUse() },
      readNote(),
    );
    try {
      if (next === 'forget') sessionStorage.removeItem(CARRY_KEY);
      else if (next !== 'keep') sessionStorage.setItem(CARRY_KEY, JSON.stringify(next));
    } catch { /* this tab cannot remember it; the sign-in still works */ }
  }, [showId, name, teamId, empty, backendConfigured, authStatus]);

  const userId = user?.id ?? null;
  useEffect(() => {
    const carry = carriedProduction({
      routeId, found: !!showId, lookedUp, user: userId ? { id: userId } : null, library: libraryInUse(), note: readNote(),
    });
    if (!carry) return;
    try { sessionStorage.removeItem(CARRY_KEY); } catch { return; }
    const { show: made, error } = createShowNamedChecked(carry.name);
    if (!error) open(made.id);
  }, [routeId, showId, lookedUp, userId, open]);
}
