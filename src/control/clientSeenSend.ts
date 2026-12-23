// One report of what this operator page runs (./clientSeen.ts), sent to the server.

import { getSupabase } from '../backend/supabase';
import { GIVE_UP_MS, reportWithin, type ClientRole, type ReportAnswer } from './clientSeen';
import { sendsInOrder } from './hostedControl';
import { LIVE_BUILD, LIVE_PROTOCOL, liveInstanceId } from './livePath';

async function send(slug: string, role: ClientRole, bridges: string[], signal: AbortSignal): Promise<ReportAnswer> {
  const sb = await getSupabase();
  if (!sb) return 'failed';
  // The protocol this page negotiated, as the output page says it: 2 on the numbered log.
  const protocol = sendsInOrder(slug) ? 2 : LIVE_PROTOCOL;
  const { error } = await sb
    .rpc('control_client_seen', { p_slug: slug, p_client: liveInstanceId(), p_info: { role, build: LIVE_BUILD, protocol, bridges } })
    .abortSignal(signal);
  if (!error) return 'ok';
  return error.code === 'PGRST202' ? 'absent' : 'failed';
}

/** This page's build, its protocol and the Bridge versions it reached (migration 0170). `absent`:
 *  the instance has no such function yet. */
export const controlClientSeen = (slug: string, role: ClientRole, bridges: string[]) =>
  reportWithin(GIVE_UP_MS, (signal) => send(slug, role, bridges, signal));
