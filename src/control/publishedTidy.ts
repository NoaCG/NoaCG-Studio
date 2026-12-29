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
import { hostedControlTailSeq } from './hostedControl';
import { withSender } from './livePath';
import { deleteRefusal, publishedRowFrom, type Agreed, type PublishedRow } from './publishedUse';
import { NOT_THE_OWNER, runStop, type StopIo, type StopOutcome, type StopStep } from './stopFlow';
import { uuid } from '../model/id';

export type { StopOutcome };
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

export interface StopPress {
  /** What the person said yes to; absent, this press only asks. */
  agreed?: Agreed | null;
  /** The address this browser's record holds. */
  slug?: string;
  /** Called on a yes before anything is taken off: the page ends what it may still send. */
  before?: () => void;
  /** What the stop is doing, to draw while it runs. */
  onStep?: (step: StopStep) => void;
}

const UNREACHED = 'Could not reach the server. Try again.';
type Backend = NonNullable<Awaited<ReturnType<typeof getSignedInSupabase>>>;

const failed = (message: string): StopOutcome => ({ kind: 'failed', message });

/**
 * STOP PUBLISHING: the publication goes, the production's addresses stay (control_show_identity,
 * migration 0040), so publishing again hands back the same output, control, join and presenter
 * links. What happens on a press is stopFlow.ts; every fact it judges is read from the server here.
 */
export async function stopPublishing(id: string, { agreed = null, slug: known, before, onStep }: StopPress = {}): Promise<StopOutcome> {
  const sb = await getSignedInSupabase();
  if (!sb) return failed('Sign in to stop publishing.');
  const found = await sb.from('control_shows').select('slug, created_at, team_id').eq('id', id).maybeSingle();
  if (found.error) return failed(UNREACHED);
  if (!found.data) {
    // Gone, or a row this account cannot read: the public address tells the two apart.
    const open = known ? await sb.rpc('control_show_resolve', { p_slug: known }) : null;
    if (open?.error) return failed(UNREACHED);
    if (open?.data) return failed('Another account published this production, and only that account can stop it.');
    return { kind: 'stopped' };
  }
  const { slug, created_at: created, team_id: team } = found.data as { slug: string; created_at: string; team_id: string | null };
  // Asked before anything goes off air: a member may send an Out and may not stop publishing (0054).
  if (team) {
    const [{ data, error }, me] = await Promise.all([sb.from('teams').select('owner_id').eq('id', team).maybeSingle(), sb.auth.getSession()]);
    if (error) return failed(UNREACHED);
    if ((data as { owner_id: string } | null)?.owner_id !== me.data.session?.user.id) return failed(NOT_THE_OWNER);
  }
  const sender = uuid();
  const pressed = Date.now();
  const io: StopIo = {
    async read() {
      const [state, serverNow] = await Promise.all([sb.rpc('control_show_resolve', { p_slug: slug }), serverClock(sb, slug)]);
      return state.error ? null : { answer: state.data, serverNow };
    },
    async send(items, press, epoch, giveUpMs) {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), giveUpMs);
      const { data, error } = await sb.rpc('control_send_seq', { p_slug: slug, p_items: items.map(({ graphic, msg }) => ({ graphic, msg: withSender(msg, pressed) })), p_sender: { id: sender, press, base: {}, all_out: true, ...(epoch ? { epoch, held: true } : {}) } }).abortSignal(stop.signal);
      clearTimeout(timer);
      const { ok, head, why, epoch: log } = (data ?? {}) as { ok?: boolean; epoch?: string; why?: string; head?: { seq?: number } };
      if (!error && ok === true && typeof head?.seq === 'number') return { kind: 'landed', seq: head.seq, epoch: log ?? null };
      // `held` has the server refuse an All out too on another log than `epoch` (0130).
      if (!error && why === 'epoch') return { kind: 'other' };
      // Switched off for this account, no such function, or an answer this cannot read: no use trying on.
      return { kind: !error || error.code === '42501' || error.code === 'PGRST202' ? 'never' : 'again' };
    },
    tail: (after, epoch) => hostedControlTailSeq(slug, after, epoch),
    async stop(force) {
      const { data, error } = await sb.rpc('control_show_stop', { p_show: id, p_created: created, p_force: force });
      if (error) return error.code === 'PGRST202' ? 'absent' : null;
      return data as { outcome?: string; on?: string[] };
    },
    async row() {
      const { data, error } = await sb.from('control_shows').select('created_at, output_seen_at').eq('id', id).maybeSingle();
      if (error) return null;
      if (!data) return 'gone';
      const now = data as { created_at: string; output_seen_at: string | null };
      return now.created_at === created ? { outputSeenAt: now.output_seen_at } : 'other';
    },
    remove: (outputSeenAt) => removePublication(sb, id, outputSeenAt),
    now: () => Date.now(),
    pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
  const outcome = await runStop(io, { agreed, before, onStep });
  // A publish after this one starts from the row as it is then (#2557), as unpublishControlShow does.
  if (outcome.kind === 'stopped') forgetPublication(id);
  return outcome;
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
