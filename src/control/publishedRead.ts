// THE PUBLISHED PAYLOAD, READ FROM THE HEAD (#2670, fix plan step 2).
//
// A publish in parts writes the head (`published_head`: the payload with each graphic as a
// reference to a stored part) and, until step 3 of the plan, `output` whole as well. Step 3 stops
// writing `output`, so with partial writes on a page reads the head while it is the publication's
// (its `ver` is the row's `published_ver`, 0120) and `output` only otherwise. Reading one key of
// `output` also makes the server open the whole multi-megabyte payload; the head is a few KB.
// With partial writes off (or an instance without them, which then has no head), a page reads
// `output` in one statement, exactly as before: the switch is the head's kill switch, as it is
// for the outputs (`control_head_current`, migration 0133).
import type { getSupabase } from '../backend/supabase';
import { partialWritesOn } from '../backend/partialWrites';

type Sb = NonNullable<Awaited<ReturnType<typeof getSupabase>>>;
type Failure = { code?: string; message: string };
export type PublishedAnswer = { data: Record<string, unknown> | null; error: Failure | null };

/** Whether a head is the publication: its stamp is the row's (0120). */
const headCurrent = (ver: unknown, hver: unknown): boolean => ver != null && JSON.stringify(hver ?? null) === JSON.stringify(ver);

/**
 * The row's stamp as `ver` (from `stamp`), any extra `columns`, and each of `keys` of the published
 * payload: from the head while partial writes are on and the head is current, else from `output`
 * in one statement. Errors are answered as they are, so a caller's own fallback (an instance
 * behind 0118, `published_ver`) still sees them. `inParts` stands in for the switch (tests).
 */
export async function readPublishedKeys(
  sb: Sb,
  id: string,
  keys: readonly string[],
  options: { columns?: string; stamp?: 'published_ver' | 'output->ver'; inParts?: boolean } = {},
): Promise<PublishedAnswer> {
  const stamp = options.stamp ?? 'published_ver';
  const extra = options.columns ? `, ${options.columns}` : '';
  const from = (source: string) => keys.map((k) => `${k}:${source}->${k}`).join(', ');
  const whole = async () => (await sb.from('control_shows').select(`ver:${stamp}, ${from('output')}${extra}`).eq('id', id).maybeSingle()) as unknown as PublishedAnswer;
  if (stamp !== 'published_ver' || !(options.inParts ?? (await partialWritesOn()))) return whole();
  const read = (await sb.from('control_shows').select(`ver:published_ver, hver:published_head->ver, ${from('published_head')}${extra}`).eq('id', id).maybeSingle()) as unknown as PublishedAnswer;
  if (read.error || !read.data) return read;
  const { hver, ...row } = read.data;
  // Stale (a whole publish moved the stamp off the head): the stamp and the keys again, from one
  // statement, so they name one publication.
  return headCurrent(row.ver, hver) ? { data: row, error: null } : whole();
}

/**
 * The whole published payload as `output`, with the panel: with partial writes on, composed from a
 * current head and its stored parts (`control_compose_graphics`, 0120, the images inline as
 * `output` holds them); else `output` as stored.
 */
export async function readPublishedOutput(sb: Sb, id: string, inParts?: boolean): Promise<PublishedAnswer> {
  if (inParts ?? (await partialWritesOn())) {
    const read = (await sb.from('control_shows').select('ver:published_ver, head:published_head, panel').eq('id', id).maybeSingle()) as unknown as PublishedAnswer;
    if (read.error || !read.data) return read;
    const head = read.data.head as { ver?: unknown; graphics?: unknown } | null;
    if (head && typeof head === 'object' && headCurrent(read.data.ver, head.ver)) {
      const composed = await sb.rpc('control_compose_graphics', { p_show: id, p_refs: Array.isArray(head.graphics) ? head.graphics : [] });
      if (!composed.error && Array.isArray(composed.data)) return { data: { output: { ...head, graphics: composed.data }, panel: read.data.panel }, error: null };
    }
  }
  return (await sb.from('control_shows').select('output, panel').eq('id', id).maybeSingle()) as unknown as PublishedAnswer;
}
