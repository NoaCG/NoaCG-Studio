import { useEffect } from 'react';
import type { AuthStatus } from '../../backend/auth';
import { libraryInUse } from '../../model/durableStore';
import { createShowNamedChecked, type Show } from '../../model/shows';
import { useAccountAuthoring } from '../AccountAuthoringGate';
import { CARRY_KEY, carriedProduction, carryNote, readCarry } from './signInAtOpen';

const readNote = () => {
  try { return readCarry(sessionStorage.getItem(CARRY_KEY)); } catch { return null; }
};
const dropNote = () => {
  try { sessionStorage.removeItem(CARRY_KEY); } catch { /* nothing to drop */ }
};

/**
 * An empty production follows its visitor through a sign-in (home/signInAtOpen.ts). While signed
 * out, the tab notes the empty production on screen; after the reload onto the account's library,
 * a route to that production, which the account does not hold, makes one of the same name there
 * and opens it. Only a name moves: a production that holds work is never noted.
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
    const next = carryNote({ show: { id: showId, name, teamId, empty }, backendConfigured, authStatus, library: libraryInUse() }, readNote());
    try {
      if (next === 'forget') sessionStorage.removeItem(CARRY_KEY);
      else if (next !== 'keep') sessionStorage.setItem(CARRY_KEY, JSON.stringify(next));
    } catch { /* this tab cannot remember it; the sign-in still works */ }
  }, [showId, name, teamId, empty, backendConfigured, authStatus]);

  // Leaving the production spends its note, so a later sign-in elsewhere never makes it. The reload
  // a sign-in causes runs no cleanup and keeps the address, so the note survives exactly that.
  useEffect(() => {
    if (!showId) return;
    return () => {
      if (readNote()?.id === showId && !window.location.hash.includes(showId)) dropNote();
    };
  }, [showId]);

  // The account's library may still be opening; the note waits for it, and is spent only on a
  // production actually made (a refused write keeps it, and the app's storage alert says why).
  const authoring = useAccountAuthoring();
  const userId = user?.id ?? null;
  useEffect(() => {
    if (!authoring) return;
    const carry = carriedProduction({
      routeId, found: !!showId, lookedUp, user: userId ? { id: userId } : null, library: libraryInUse(), note: readNote(),
    });
    if (!carry) return;
    const { show: made, error } = createShowNamedChecked(carry.name);
    if (error) return;
    dropNote();
    open(made.id);
  }, [routeId, showId, lookedUp, userId, authoring, open]);
}
