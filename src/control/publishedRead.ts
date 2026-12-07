// THE PUBLISHED PAYLOAD, READ FROM THE HEAD (#2670, fix plan step 2).
//
// A publish in parts writes the head (`published_head`: the payload with each graphic as a
// reference to a stored part) and, since step 3 of the plan (migration 0134), no longer `output`.
// So a page reads the head while it is the publication's (its `ver` is the row's `published_ver`,
// 0120) and `output` only otherwise, whatever the partial_writes switch says: the switch decides
// how new publishes are written, the stamp which copy is current. Turned off after publishes in
// parts, the head stays current until the next (whole) publish, and `output` is the older one.
// With partial writes on, a page reads the head first: reading one key of `output` makes the server
// open the whole multi-megabyte payload, the head is a few KB. With them off, where heads are rare,
// one statement reads both, so a press costs no more round trips than before.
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
  if (stamp !== 'published_ver') return whole();
  if (!(options.inParts ?? (await partialWritesOn()))) {
    const both = (await sb.from('control_shows').select(`ver:published_ver, hver:published_head->ver, ${keys.map((k) => `h_${k}:published_head->${k}`).join(', ')}, ${from('output')}${extra}`).eq('id', id).maybeSingle()) as unknown as PublishedAnswer;
    // An instance before 0120 has no head: `output`, as before.
    if (both.error) return both.error.code === '42703' && /published_head/.test(both.error.message) ? whole() : both;
    if (!both.data) return both;
    const { hver, ...rest } = both.data;
    const current = headCurrent(rest.ver, hver);
    const row: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rest)) if (!k.startsWith('h_') || !keys.includes(k.slice(2))) row[k] = v;
    if (current) for (const k of keys) row[k] = rest[`h_${k}`];
    return { data: row, error: null };
  }
  const read = (await sb.from('control_shows').select(`ver:published_ver, hver:published_head->ver, ${from('published_head')}${extra}`).eq('id', id).maybeSingle()) as unknown as PublishedAnswer;
  if (read.error || !read.data) return read;
  const { hver, ...row } = read.data;
  // Stale (a whole publish moved the stamp off the head): the stamp and the keys again, from one
  // statement, so they name one publication.
  return headCurrent(row.ver, hver) ? { data: row, error: null } : whole();
}

/**
 * The whole published payload as `output`, with the panel: from a current head and its stored parts
 * (`control_compose_graphics`, 0120, the images inline as `output` holds them), else `output` as
 * stored. A current head the server cannot compose answers an error, never the older `output`.
 * With partial writes off the first read also names `output`, so a row without a current head is
 * one statement, as before.
 */
export async function readPublishedOutput(sb: Sb, id: string, inParts?: boolean): Promise<PublishedAnswer> {
  const on = inParts ?? (await partialWritesOn());
  const read = (await sb.from('control_shows').select(`ver:published_ver, head:published_head, panel${on ? '' : ', output'}`).eq('id', id).maybeSingle()) as unknown as PublishedAnswer;
  if (!read.error && read.data) {
    const head = read.data.head as { ver?: unknown; graphics?: unknown } | null;
    if (head && typeof head === 'object' && headCurrent(read.data.ver, head.ver)) {
      const composed = await sb.rpc('control_compose_graphics', { p_show: id, p_refs: Array.isArray(head.graphics) ? head.graphics : [] });
      if (!composed.error && Array.isArray(composed.data)) return { data: { output: { ...head, graphics: composed.data }, panel: read.data.panel }, error: null };
      // Not `output`: since 0134 it is an older publication while the head is current.
      return { data: null, error: composed.error ?? { message: 'the published graphics could not be composed' } };
    }
    if (!on) return { data: { output: read.data.output, panel: read.data.panel }, error: null };
  } else if (!read.error) return read;
  return (await sb.from('control_shows').select('output, panel').eq('id', id).maybeSingle()) as unknown as PublishedAnswer;
}
