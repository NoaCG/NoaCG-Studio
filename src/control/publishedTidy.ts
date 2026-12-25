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
import { onAirFrom, publishedRowFrom, stopVerdict, type PublishedRow, type StopVerdict } from './publishedUse';

export type { PublishedRow };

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
  const { data, error } = await sb.from('control_shows').select('id, output_seen_at, ver:published_ver').in('id', ids);
  if (error || !Array.isArray(data)) return null;
  const rows = (data as { id: string; output_seen_at: string | null; ver: unknown }[]).map(publishedRowFrom);
  return new Map(rows.map((r) => [r.id, r]));
}

/** What a person pressed, as usage_daily (migration 0140) counts it: a play, stop, update, step or
 *  graphic button from a sending page (`snd`), never a data source's update (`src`), a ping or an
 *  output's own report. */
const OPERATOR_COMMANDS = ['play', 'stop', 'update', 'next', 'step', 'event', 'snap'];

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

/** What a press came to: `stopped`, refused or failed with why, or a question to put first. */
export type StopOutcome = { kind: 'stopped' } | Exclude<StopVerdict, { kind: 'go' }>;

const refused = (message: string): StopOutcome => ({ kind: 'refused', message });

/**
 * STOP PUBLISHING: the publication goes, the production's addresses stay (control_show_identity,
 * migration 0040), so publishing again hands back the same output, control, join and presenter
 * links. `stopVerdict` (publishedUse.ts) holds the rule; every fact it judges is read from the
 * server at this press, the press of the confirmation included.
 *
 * `confirmed` is what the person was told and agreed to. When the server now says something else
 * (it could say then that nothing is on air, and cannot now), the question is put again.
 *
 * The delete names the heartbeat it was decided on, so an output that reports after the read keeps
 * its publication. A Take pressed in that same round trip, with no output reporting, is not seen.
 */
export async function stopPublishing(id: string, confirmed: 'nothing' | 'unknown' | null = null): Promise<StopOutcome> {
  const sb = await getSignedInSupabase();
  if (!sb) return refused('Sign in to stop publishing.');
  const found = await sb.from('control_shows').select('slug').eq('id', id).maybeSingle();
  if (found.error) return refused('Could not reach the server. Try again.');
  // Already gone: nothing to stop, and the list's local record can follow.
  if (!found.data) return { kind: 'stopped' };
  const { slug } = found.data as { slug: string };
  const [state, clock] = await Promise.all([
    sb.rpc('control_show_resolve', { p_slug: slug }),
    sb.rpc('control_cue_arms_for', { p_slug: slug }),
  ]);
  // Last, so the delete below is decided on the newest heartbeat there is.
  const seen = await sb.from('control_shows').select('output_seen_at').eq('id', id).maybeSingle();
  if (seen.error) return refused('Could not reach the server. Try again.');
  if (!seen.data) return { kind: 'stopped' };
  const outputSeenAt = (seen.data as { output_seen_at: string | null }).output_seen_at;
  const at = clock.error ? undefined : (clock.data as { at?: unknown } | null)?.at;
  const verdict = stopVerdict(
    { outputSeenAt, onAir: state.error ? 'unknown' : onAirFrom(state.data), serverNow: typeof at === 'number' ? at : null },
    Date.now(),
  );
  if (verdict.kind === 'refused') return verdict;
  // Told "could not check" covers "nothing on air"; the other way round it does not.
  if (verdict.kind === 'ask' && confirmed !== verdict.onAir && confirmed !== 'unknown') return verdict;
  const gone = sb.from('control_shows').delete().eq('id', id);
  const { data, error } = await (outputSeenAt === null ? gone.is('output_seen_at', null) : gone.eq('output_seen_at', outputSeenAt)).select('id');
  if (error) return refused('Could not stop publishing. Try again.');
  if (!Array.isArray(data) || !data.length) {
    const after = await sb.from('control_shows').select('output_seen_at').eq('id', id).maybeSingle();
    if (!after.error && !after.data) return { kind: 'stopped' };
    if (after.data && (after.data as { output_seen_at: string | null }).output_seen_at !== outputSeenAt) {
      return refused('An output reported just now, so it may be on air. Nothing was stopped.');
    }
    // Row level security deletes nothing it does not allow: in a team, only its owner may.
    return refused('Only the team owner can stop publishing this production.');
  }
  // A publish after this one starts from the row as it is then (#2557), as unpublishControlShow does.
  forgetPublication(id);
  return { kind: 'stopped' };
}
