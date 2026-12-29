// THE READ BEHIND THE AS-RUN LIST (./asRun.ts, #975): every numbered command row the production's log
// still holds, up to its newest as the read begins. The rows are read straight from the table, whose
// read policy admits the owner and the team (migration 0066), so an operator link gets none.

import { getSupabase, hasSession, NO_SESSION } from '../backend/supabase';
import { AS_RUN_SKIPS } from './asRun';
import type { ControlEventRow, SeqLogRow } from './hostedControl';

/** The most rows one PostgREST answer holds. */
const PAGE = 1000;

/** The rows, oldest first. Throws when a page did not come: half a list would read as a whole one. */
export async function readAsRunRows(showId: string): Promise<ControlEventRow[]> {
  const sb = await getSupabase();
  if (!sb) throw new Error('no backend client');
  // Signed out, the read policy answers no rows, which would read as a show that sent nothing.
  if (!(await hasSession(sb))) throw new Error(NO_SESSION);
  const newest = await sb.from('control_events').select('seq').eq('show_id', showId).not('seq', 'is', null).order('seq', { ascending: false }).limit(1);
  if (newest.error) throw new Error(newest.error.message);
  const head = (newest.data[0] as { seq: number } | undefined)?.seq;
  const rows: ControlEventRow[] = [];
  let after = 0;
  while (head !== undefined && after < head) {
    const { data, error } = await sb
      .from('control_events')
      .select('id, seq, graphic, msg, created_at')
      .eq('show_id', showId)
      .gt('seq', after)
      .lte('seq', head)
      .not('msg->>t', 'in', `(${AS_RUN_SKIPS.join(',')})`)
      .order('seq', { ascending: true })
      .limit(PAGE);
    if (error) throw new Error(error.message);
    const page = data as unknown as SeqLogRow[];
    // Only an empty answer is the end: an instance may hold its answers to fewer rows than asked.
    if (page.length === 0) break;
    rows.push(...page);
    after = page[page.length - 1].seq;
  }
  return rows;
}

/** One graphic's newest Take or Out still on the numbered log (./airSince.ts), or null: none is left, or
 *  the reader is not of the production's team. */
export async function newestMarkerRow(showId: string, graphic: string): Promise<ControlEventRow | null> {
  const sb = await getSupabase();
  if (!sb || !(await hasSession(sb))) return null;
  const { data } = await sb
    .from('control_events')
    .select('id, seq, graphic, msg, created_at')
    .eq('show_id', showId)
    .eq('graphic', graphic)
    .not('seq', 'is', null)
    .eq('msg->>t', 'cue')
    .is('msg->arm', null)
    .order('seq', { ascending: false })
    .limit(1);
  return (data?.[0] as unknown as SeqLogRow | undefined) ?? null;
}
