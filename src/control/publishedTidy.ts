/**
 * THE PRODUCTIONS LIST'S SERVER READS FOR PUBLISHED PRODUCTIONS (#2304): which productions are
 * published, when each was last used, and the "Stop publishing" press. The rules are pure, in
 * publishedUse.ts; this module only asks the server.
 *
 * Kept apart from hostedControl.ts on purpose: only the home page's productions list imports it, so
 * these reads never join the live surface (scripts/live-surface.mjs) that a production page reaches.
 */
import { getSignedInSupabase } from '../backend/supabase';
import { forgetPublication } from './publishParts';
import { stopRefusal } from './publishedUse';

/** A published row this account can read (its own, or its team's): id and output heartbeat. */
export interface PublishedRow {
  id: string;
  outputSeenAt: string | null;
}

/**
 * Which of `ids` are published, by id: only the productions on screen are asked, so the answer
 * never depends on how many other rows the account can read. The SERVER decides what is published: a local
 * `hostedSlug` can be stale, because a republish writes the same slug back (migration 0040) and a
 * sync merge cannot tell a stop on one device from a republish on another. Null signed out or when
 * the read failed, and the list then falls back to the local record.
 */
export async function publishedRows(ids: string[]): Promise<Map<string, PublishedRow> | null> {
  const sb = await getSignedInSupabase();
  if (!sb) return null;
  if (!ids.length) return new Map();
  const { data, error } = await sb.from('control_shows').select('id, output_seen_at').in('id', ids);
  if (error || !Array.isArray(data)) return null;
  const rows = data as { id: string; output_seen_at: string | null }[];
  return new Map(rows.map((r) => [r.id, { id: r.id, outputSeenAt: r.output_seen_at ?? null }]));
}

/** What a person pressed, as usage_daily (migration 0140) counts it: a play, stop, update, step or
 *  graphic button from a sending page (`snd`), never a data source's update (`src`), a ping or an
 *  output's own report. */
const OPERATOR_COMMANDS = ['play', 'stop', 'update', 'next', 'event', 'snap'];

/** When somebody last sent this production a command, or null when its log holds none. The log
 *  keeps about a week (every publish prunes older rows), so beyond that the heartbeat and the
 *  publish time carry the last use. */
export async function lastCommandAt(id: string): Promise<string | null> {
  const sb = await getSignedInSupabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from('control_events')
    .select('created_at')
    .eq('show_id', id)
    .in('msg->>t', OPERATOR_COMMANDS)
    .not('msg->snd->>i', 'is', null)
    .is('msg->>src', null)
    .order('id', { ascending: false })
    .limit(1);
  if (error || !Array.isArray(data) || !data.length) return null;
  return (data[0] as { created_at: string | null }).created_at ?? null;
}

/**
 * STOP PUBLISHING: the publication goes, the production's addresses stay (control_show_identity,
 * migration 0040), so publishing again hands back the same output, control, join and presenter
 * links. Refused while the output reported in the last day: it may still be on air.
 *
 * The heartbeat is read fresh at the press. An output that reports between that read and the
 * delete loses its publication: a gap of one round trip, accepted because the press is a person's
 * decision about their own production.
 */
export async function stopPublishing(id: string, now = Date.now()): Promise<{ error: string | null }> {
  const sb = await getSignedInSupabase();
  if (!sb) return { error: 'Sign in to stop publishing.' };
  const seen = await sb.from('control_shows').select('output_seen_at').eq('id', id).maybeSingle();
  if (seen.error) return { error: 'Could not reach the server. Try again.' };
  // Already gone: nothing to stop, and the list's local record can follow.
  if (!seen.data) return { error: null };
  const refusal = stopRefusal((seen.data as { output_seen_at: string | null }).output_seen_at, now);
  if (refusal) return { error: refusal };
  const { data, error } = await sb.from('control_shows').delete().eq('id', id).select('id');
  if (error) return { error: 'Could not stop publishing. Try again.' };
  // Row level security deletes nothing it does not allow: in a team, only its owner may.
  if (!Array.isArray(data) || !data.length) return { error: 'Only the team owner can stop publishing this production.' };
  // A publish after this one starts from the row as it is then (#2557), as unpublishControlShow does.
  forgetPublication(id);
  return { error: null };
}
