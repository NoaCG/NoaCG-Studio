import { useEffect, useState } from 'react';
import { followProduction, type ProductionLookup } from '../../backend/graphicWhenSynced';
import type { AuthStatus } from '../../backend/auth';

const LOOKING: ProductionLookup = { status: 'looking', checked: false };

/**
 * A PRODUCTION LINK OPENED COLD. `noacg save --production` prints `#/production/<id>`, so the reader
 * is very often a browser that has not pulled the record yet, or one nobody has signed into. "Not in
 * this browser" is then not "no such production": ask the cloud first, as the graphic link does, and
 * ask again after a "no" (backend/graphicWhenSynced.ts). Offline there is nowhere else to look.
 */
export function useProductionLookup({ id, hasShow, backendConfigured, authStatus, onFound }: {
  id: string;
  hasShow: boolean;
  backendConfigured: boolean;
  authStatus: AuthStatus;
  /** The record is in the library now; must keep its identity between renders. */
  onFound: () => void;
}): { status: ProductionLookup['status']; looking: boolean } {
  const [lookup, setLookup] = useState<ProductionLookup>(() =>
    backendConfigured ? LOOKING : { status: 'unknown', checked: true },
  );
  useEffect(() => {
    if (!backendConfigured) return;
    setLookup(LOOKING);
    if (hasShow) return;
    return followProduction(id, (answer) => {
      if (answer.status === 'found') onFound();
      else setLookup(answer);
    });
    // authStatus re-asks once the session resolves, and after a sign-in from the page's own prompt.
  }, [id, hasShow, backendConfigured, authStatus, onFound]);
  // A first "no" is asked again before the page says it.
  return { status: lookup.status, looking: lookup.status === 'looking' || (lookup.status === 'unknown' && !lookup.checked) };
}
