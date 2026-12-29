/**
 * THE PRODUCTIONS LIST'S SERVER READS FOR PUBLISHED PRODUCTIONS (#2304): which productions are
 * published, when each was last used, the "Stop publishing" press, and what a delete checks first. The rules are pure, in
 * publishedUse.ts; this module only asks the server.
 *
 * The production page imports `stopPublishing` alone (#5031, home/StopPublishing.tsx). The list's own reads stay out of
 * the live surface (scripts/live-surface.mjs), which follows each import by name.
 */
import { getSignedInSupabase, getSupabase, sessionState } from '../backend/supabase';
import { forgetPublication } from './publishParts';
import { deleteRefusal, onAirFrom, publishedRowFrom, stopVerdict, type PublishedRow, type StopVerdict } from './publishedUse';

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

const UNREACHED = 'Could not reach the server. Try again.';
type Backend = NonNullable<Awaited<ReturnType<typeof getSignedInSupabase>>>;

const refused = (message: string): StopOutcome => ({ kind: 'refused', message });

export interface StopPress {
  agreed?: string | null;
  /** The address this browser's record holds. */
  slug?: string;
  /** Ask also where nothing speaks against stopping: the production page always does (#5031). */
  alwaysAsk?: boolean;
}

/**
 * STOP PUBLISHING: the publication goes, the production's addresses stay (control_show_identity,
 * migration 0040), so publishing again hands back the same output, control, join and presenter
 * links. `stopVerdict` (publishedUse.ts) holds the rule; every fact it judges is read from the
 * server at this press, the press of the confirmation included.
 *
 * `agreed` is the question the person said yes to. When the server's answer now reads differently,
 * the new question is put instead.
 *
 * The delete names the heartbeat it was decided on, so an output that reports after the read keeps
 * its publication. A Take pressed after the reads began, with no output reporting, is not seen.
 */
export async function stopPublishing(id: string, { agreed = null, slug: known, alwaysAsk = false }: StopPress = {}): Promise<StopOutcome> {
  const sb = await getSignedInSupabase();
  if (!sb) return refused('Sign in to stop publishing.');
  const found = await sb.from('control_shows').select('slug').eq('id', id).maybeSingle();
  if (found.error) return refused(UNREACHED);
  if (!found.data) {
    // Gone, or a row this account cannot read: the public address tells the two apart.
    const open = known ? await sb.rpc('control_show_resolve', { p_slug: known }) : null;
    if (open?.error) return refused(UNREACHED);
    if (open?.data) return refused('Another account published this production, and only that account can stop it.');
    return { kind: 'stopped' };
  }
  const { slug } = found.data as { slug: string };
  const [state, serverNow] = await Promise.all([
    sb.rpc('control_show_resolve', { p_slug: slug }),
    serverClock(sb, slug),
  ]);
  // Last, so the delete below is decided on the newest heartbeat there is.
  const seen = await sb.from('control_shows').select('output_seen_at').eq('id', id).maybeSingle();
  if (seen.error) return refused(UNREACHED);
  if (!seen.data) return { kind: 'stopped' };
  const outputSeenAt = (seen.data as { output_seen_at: string | null }).output_seen_at;
  const verdict = stopVerdict(
    { outputSeenAt, onAir: state.error ? null : onAirFrom(state.data), serverNow },
    Date.now(),
    alwaysAsk,
  );
  if (verdict.kind === 'refused') return verdict;
  if (verdict.kind === 'ask' && verdict.message !== agreed) return verdict;
  switch (await removePublication(sb, id, outputSeenAt)) {
    case 'gone': break;
    case 'failed': return refused('Could not stop publishing. Try again.');
    case 'unread': return refused('The server did not answer, so it is not known whether publishing stopped. Try again.');
    case 'reported': return refused('An output reported just now, so it may be on air. Nothing was stopped.');
    // Row level security deletes nothing it does not allow: in a team, only its owner may.
    case 'kept': return refused('Only the team owner can stop publishing this production.');
  }
  return { kind: 'stopped' };
}

/** Remove a publication, unless an output has reported since the heartbeat the press was decided on. */
async function removePublication(sb: Backend, id: string, outputSeenAt: string | null): Promise<'gone' | 'failed' | 'unread' | 'reported' | 'kept'> {
  const gone = sb.from('control_shows').delete().eq('id', id);
  const { data, error } = await (outputSeenAt === null ? gone.is('output_seen_at', null) : gone.eq('output_seen_at', outputSeenAt)).select('id');
  if (error) {
    // The answer can be lost after the delete went through.
    const after = await sb.from('control_shows').select('id').eq('id', id).maybeSingle();
    if (after.error) return 'unread';
    if (after.data) return 'failed';
  } else if (!Array.isArray(data) || !data.length) {
    const after = await sb.from('control_shows').select('output_seen_at').eq('id', id).maybeSingle();
    if (after.error) return 'unread';
    if (after.data) return (after.data as { output_seen_at: string | null }).output_seen_at === outputSeenAt ? 'kept' : 'reported';
  }
  // A publish after this one starts from the row as it is then (#2557), as unpublishControlShow does.
  forgetPublication(id);
  return 'gone';
}

/** The server's clock in ms, or null when it did not say. Any published production's slug will do. */
async function serverClock(sb: Backend, slug: string): Promise<number | null> {
  const { data, error } = await sb.rpc('control_cue_arms_for', { p_slug: slug });
  const at = error ? undefined : (data as { at?: unknown } | null)?.at;
  return typeof at === 'number' ? at : null;
}

/**
 * BEFORE A PRODUCTION IS DELETED (#4405): its publication goes first, so no output URL outlives the
 * rundown. Answers why the delete is refused, or null to go ahead. Refused only while an output is
 * open (`deleteRefusal`), which is read from the server at the press.
 *
 * A personal production deleted while the browser is offline, and any deleted signed out, goes as it
 * always did, with nothing asked: the publication stays up, and the nightly sweep (migration 0061)
 * takes it once no output has reported for a day. When the browser is online and the server does not
 * answer, a production known to be published is kept: it may be in use on another computer.
 */
export async function unpublishForDelete(id: string, { published, team }: { published: boolean; team: boolean }): Promise<string | null> {
  // First, before anything that would wait for the network. A team's delete needs the server anyway.
  if (!team && typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  const sb = await getSupabase();
  if (!sb) return null;
  const session = await sessionState(sb);
  if (session === 'none') return null;
  const unknown = published ? UNREACHED : null;
  if (session === 'lost') return unknown;
  const { data, error } = await sb.from('control_shows').select('slug, output_seen_at').eq('id', id).maybeSingle();
  if (error) return unknown;
  if (!data) return null;
  const { slug, output_seen_at: outputSeenAt } = data as { slug: string; output_seen_at: string | null };
  const refusal = deleteRefusal({ outputSeenAt, serverNow: outputSeenAt ? await serverClock(sb, slug) : null }, Date.now());
  if (refusal) return refusal;
  switch (await removePublication(sb, id, outputSeenAt)) {
    case 'reported': return 'An output reported just now, so it may be on air. Nothing was deleted.';
    case 'failed': case 'unread': return UNREACHED;
    // 'kept': another account's publication, which this account cannot remove.
    default: return null;
  }
}

/** Why a team cannot be deleted now, or null: its productions go with it, so it is refused while an
 *  output of any of them is open (#4405). */
export async function teamDeleteRefusal(teamId: string): Promise<string | null> {
  const sb = await getSignedInSupabase();
  if (!sb) return null;
  const { data, error } = await sb.from('control_shows').select('slug, title, output_seen_at').eq('team_id', teamId)
    .not('output_seen_at', 'is', null).order('output_seen_at', { ascending: false }).limit(1);
  if (error || !Array.isArray(data)) return UNREACHED;
  if (!data.length) return null;
  // The newest report decides: with that one silent, all are.
  const row = data[0] as { slug: string; title: string | null; output_seen_at: string };
  return deleteRefusal({ outputSeenAt: row.output_seen_at, serverNow: await serverClock(sb, row.slug) }, Date.now(), row.title || 'Untitled');
}
