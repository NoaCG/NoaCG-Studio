// THE HOST TAB'S WRITE (docs/work-specs/host-page/spec.md): the note to the host and the
// list of graphics whose taken text reaches the host page, by the production's CONTROL slug
// (migration 0150, `host_set`). The read the host page makes is src/audience/hostView.ts, which
// only the join page imports.

import { getSupabase } from '../backend/supabase';

/** One graphic whose taken text reaches the host (control/hostGraphics.ts builds the list). */
export interface HostGraphic {
  /** The graphic's control key: its name, as the command log names it. */
  g: string;
  kind: 'message' | 'quiz' | 'chosen';
  /** The fields the host reads, in reading order, with the label the host page shows. */
  fields: { f: string; label: string }[];
  /** A quiz board's Correct answer field, or null. */
  answer: string | null;
}

/** The longest note the server keeps (0150 cuts it there; the Host tab refuses past it). */
export const HOST_NOTE_MAX = 200;

/** The host state as stored: what the Host tab last sent. */
export interface HostState {
  graphics: HostGraphic[] | null;
  note: string;
}

/** Merge `patch` into the production's host state; an empty patch reads it. */
export async function hostSet(controlSlug: string, patch: { graphics?: HostGraphic[]; note?: string }): Promise<HostState> {
  const sb = await getSupabase();
  if (!sb) throw new Error('This build has no cloud backend.');
  const { data, error } = await sb.rpc('host_set', { p_slug: controlSlug, p_patch: patch });
  if (error) throw new Error(error.message);
  const r = (data ?? {}) as { graphics?: unknown; note?: unknown };
  return {
    graphics: Array.isArray(r.graphics) ? (r.graphics as HostGraphic[]) : null,
    note: typeof r.note === 'string' ? r.note : '',
  };
}
