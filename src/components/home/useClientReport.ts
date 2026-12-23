// While this page is open on a published production, tell the server which build it runs
// (control/clientSeen.ts). Report-only: the page reads nothing back.

import { useEffect } from 'react';
import { startClientReport, type ClientRole } from '../../control/clientSeen';
import { controlClientSeen } from '../../control/clientSeenSend';

/** `slug`: the published production's control slug, or null while there is none to report on. */
export function useClientReport(slug: string | null, role: ClientRole): void {
  useEffect(() => {
    if (!slug) return;
    return startClientReport({
      send: (bridges) => controlClientSeen(slug, role, bridges),
      setTimer: (ms, run) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
    });
  }, [slug, role]);
}
