// THE PUBLISHED PAYLOAD, READ FROM THE HEAD (#2670, fix plan step 2).
//
// A publish in parts writes the head (`published_head`: the payload with each graphic as a
// reference to a stored part) and, until step 3 of the plan, `output` whole as well. Step 3 stops
// writing `output`, so a page reads the head while it is the publication's (its `ver` is the row's
// `published_ver`, 0120) and `output` only otherwise. Reading one key of `output` also makes the
// server open the whole multi-megabyte payload; the head is a few KB.
import type { getSupabase } from '../backend/supabase';

type Sb = NonNullable<Awaited<ReturnType<typeof getSupabase>>>;
type Failure = { code?: string; message: string };
export type PublishedAnswer = { data: Record<string, unknown> | null; error: Failure | null };

/** Whether a head is the publication: its stamp is the row's (0120). */
export const headCurrent = (ver: unknown, hver: unknown): boolean => ver != null && JSON.stringify(hver ?? null) === JSON.stringify(ver);

/** Cleared once an instance answers that it has no head (behind 0120): this page then reads `output`. */
let headColumn = true;

const missingColumn = (error: Failure | null, name: RegExp): boolean => !!error && error.code === '42703' && name.test(error.message ?? '');

/**
 * The row's stamp as `ver` (from `stamp`), any extra `columns`, and each of `keys` of the published
 * payload: from the head while it is current, else from `output`. Errors are answered as they are,
 * so a caller's own fallback (an instance behind 0118, `published_ver`) still sees them.
 */
export async function readPublishedKeys(
  sb: Sb,
  id: string,
  keys: readonly string[],
  options: { columns?: string; stamp?: 'published_ver' | 'output->ver' } = {},
): Promise<PublishedAnswer> {
  const stamp = options.stamp ?? 'published_ver';
  const extra = options.columns ? `, ${options.columns}` : '';
  const from = (source: string) => keys.map((k) => `${k}:${source}->${k}`).join(', ');
  if (headColumn && stamp === 'published_ver') {
    const read = (await sb.from('control_shows').select(`ver:published_ver, hver:published_head->ver, ${from('published_head')}${extra}`).eq('id', id).maybeSingle()) as unknown as PublishedAnswer;
    if (missingColumn(read.error, /published_head/)) headColumn = false;
    else {
      if (read.error || !read.data) return read;
      const { hver, ...row } = read.data;
      if (headCurrent(row.ver, hver)) return { data: row, error: null };
      const whole = (await sb.from('control_shows').select(from('output')).eq('id', id).maybeSingle()) as unknown as PublishedAnswer;
      if (whole.error) return whole;
      return { data: { ...row, ...Object.fromEntries(keys.map((k) => [k, whole.data?.[k]])) }, error: null };
    }
  }
  return (await sb.from('control_shows').select(`ver:${stamp}, ${from('output')}${extra}`).eq('id', id).maybeSingle()) as unknown as PublishedAnswer;
}

/**
 * The whole published payload as `output`, with the panel: composed from a current head and its
 * stored parts (`control_compose_graphics`, 0120, the images inline as `output` holds them), else
 * `output` as stored.
 */
export async function readPublishedOutput(sb: Sb, id: string): Promise<PublishedAnswer> {
  if (headColumn) {
    const read = (await sb.from('control_shows').select('ver:published_ver, head:published_head, panel').eq('id', id).maybeSingle()) as unknown as PublishedAnswer;
    if (missingColumn(read.error, /published_(head|ver)/)) headColumn = false;
    else {
      if (read.error || !read.data) return read;
      const head = read.data.head as { ver?: unknown; graphics?: unknown } | null;
      if (head && typeof head === 'object' && headCurrent(read.data.ver, head.ver)) {
        const composed = await sb.rpc('control_compose_graphics', { p_show: id, p_refs: Array.isArray(head.graphics) ? head.graphics : [] });
        if (!composed.error && Array.isArray(composed.data)) return { data: { output: { ...head, graphics: composed.data }, panel: read.data.panel }, error: null };
      }
    }
  }
  return (await sb.from('control_shows').select('output, panel').eq('id', id).maybeSingle()) as unknown as PublishedAnswer;
}
