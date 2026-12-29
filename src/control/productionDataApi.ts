// The operator surface as a CLIENT of the Production Data API (docs/DATA_API.md).
//
// Once a production is published, `control_shows.data` is the tree's authority: a feed writes
// it server-side, and the app must not keep a second copy that drifts. So the Data workspace
// stops talking to localStorage and starts talking to the same two endpoints an external
// integrator uses - `/api/data/patch` and `/api/data/state`.
//
// WHY THE HTTP API AND NOT A TABLE WRITE. A patch has to be a MERGE, and a merge has to be
// atomic with the row lock or an operator's edit and a feed's tick lose one of the two
// (docs/PRODUCTION_DATA_PLAN.md §4). That merge lives in `control_data_patch`, which is
// service-role only - so the honest route from a browser is the endpoint that already fronts
// it. The side benefit is that the operator surface dogfoods the integrator's contract: if
// this works, the documented API works.
//
// A THIRD DOOR ARRIVED WITH THE BOUND STEPPER, at the foot of this file: an operator PRESS on a
// bound field moves the same tree, but from a surface that holds a control slug and no data key,
// and on the operator's budget rather than the feed's. It says why there.
//
// ABOUT THE KEY. The owner reads their OWN production's `data_key` over RLS (0047 grants it to
// the owner and the service role, nobody else) and presents it here. That is not the "never a
// web page" case the integrator doc warns about - that warning is about shipping the key to
// viewers or embedding it in a public page. This is the owner's own key, in the owner's own
// authenticated session, sent to our own origin; and it is strictly WEAKER than the control
// slug the very same page already holds, which can play, stop and clear graphics. It grants no
// capability the operator does not already have.

import { showFetch } from '../backend/practiceGuard';
import { getSupabase, hasSession, NO_SESSION, sessionState } from '../backend/supabase';
import { boundPressFailure, rpcFailure, type BoundPressFailure } from './failedSends';
import type { PathWrite } from '../model/productionData';
import type { WaitingGraphic } from './wholeGraphic';

export type { BoundPressFailure };

/**
 * The owner's own data key for a production, or null when there is none: no backend, signed out,
 * not the owner (the row is not visible), or not published. THROWS when it could not tell (#3186):
 * a session the library could not refresh (#3130) or a read that failed. That answer is unknown,
 * not "no key", and a published production must not go local on it.
 */
export async function productionDataKey(showId: string): Promise<string | null> {
  const sb = await getSupabase();
  if (!sb) return null;
  const state = await sessionState(sb);
  // Signed out there is no owner to read it (#2800).
  if (state === 'none') return null;
  if (state === 'lost') throw new Error(NO_SESSION);
  const { data, error, status } = await sb.from('control_shows').select('data_key').eq('id', showId).maybeSingle();
  if (error) {
    // No answer, the server's own failure, a token it would not take or a busy server: ask again.
    // Any other refusal is the server's answer, and it says there is no key for this page.
    if (status === 0 || status === 401 || status === 408 || status === 429 || status >= 500) throw new Error(error.message || 'The data key could not be read.');
    return null;
  }
  if (!data) return null;
  return ((data as { data_key: string | null }).data_key ?? null) || null;
}

/** The shape both endpoints answer with; `writes` is empty on a read. */
export interface ProductionDataState {
  data: Record<string, unknown>;
  bindings: Record<string, Record<string, string>>;
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    return body?.error?.message ?? `Request failed (${response.status})`;
  } catch {
    return `Request failed (${response.status})`;
  }
}

/** When the database last said it has no control_data_owner_set (before 0149, which a landing may
 *  hold for a quiet window); it is asked again after OPTIONAL_RPC_RETRY_MS, as a page stays open. */
let ownerSetMissingAt = -Infinity;
// Live-path migrations can be held for the quiet window. Retry optional RPCs on an open page.
const OPTIONAL_RPC_RETRY_MS = 5 * 60_000;

/** GET the production's current tree and bindings. Null = the key was refused. */
export async function fetchProductionData(key: string): Promise<ProductionDataState | null> {
  const response = await fetch('/api/data/state', { headers: { authorization: `Bearer ${key}` } });
  if (!response.ok) return null;
  const body = (await response.json()) as ProductionDataState;
  return { data: body.data ?? {}, bindings: body.bindings ?? {} };
}

/**
 * PATCH the production's tree. Returns the tree as it is AFTER the merge, which is what the
 * caller should hold - never the object it hoped for. A feed tick that landed in the same
 * moment is already merged into that answer, so the operator's surface cannot silently
 * overwrite it.
 *
 * With `ownerShowId` it is the OWNER's own edit on the Data view, and it goes through
 * `control_data_owner_patch` (migration 0100) rather than the data key: the owner is not Another
 * system, so the edit airs while Another system is paused and is never counted as its receipt.
 * A database that has not run 0100 yet has no such function, and then the key's door is used as
 * before.
 *
 * A failure carries the answer's HTTP `status` where there was one (`unanswered` where the server
 * gave none), so a caller can tell a refusal from a server that may take the same write later.
 */
export async function patchProductionData(
  key: string,
  patch: Record<string, unknown>,
  ownerShowId?: string,
  addressed?: { patch: Record<string, unknown>; writes: PathWrite[] },
): Promise<Record<string, unknown>> {
  if (ownerShowId) {
    const sb = await getSupabase();
    // The same edit with the leaves it changed inside a list addressed by path (migration 0149,
    // #885), so a stale copy of the rest of the list cannot overwrite a feed's figures. A database
    // without 0149 answers PGRST202, and the whole patch goes the old way for a few minutes.
    if (sb && addressed && addressed.writes.length > 0 && Date.now() - ownerSetMissingAt > OPTIONAL_RPC_RETRY_MS) {
      const { data, error, status } = await sb.rpc('control_data_owner_set', { p_show: ownerShowId, p_patch: addressed.patch, p_writes: addressed.writes });
      if (!error) return ((data as { data?: Record<string, unknown> } | null)?.data ?? {});
      if (error.code !== 'PGRST202') throw Object.assign(rpcFailure('control_data_owner_set', error, status), { status });
      ownerSetMissingAt = Date.now();
    }
    if (sb) {
      const { data, error, status } = await sb.rpc('control_data_owner_patch', { p_show: ownerShowId, p_patch: patch });
      if (!error) return ((data as { data?: Record<string, unknown> } | null)?.data ?? {});
      if (error.code !== 'PGRST202') throw Object.assign(rpcFailure('control_data_owner_patch', error, status), { status });
    }
  }
  const response = await showFetch('/api/data/patch', {
    method: 'PATCH',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw Object.assign(new Error(await readError(response)), { status: response.status });
  const body = (await response.json()) as { data?: Record<string, unknown> };
  return body.data ?? {};
}

// ── The OPERATOR's door on the same tree (migration 0060) ────────────────────
//
// Everything above is the OWNER talking to the integrator's endpoints with the owner's own data
// key. The two functions below are the OPERATOR pressing a button on a dashboard, and they exist
// because a ± press or an event's `adjust` on a BOUND field moves the shared value rather than
// the field (docs/PRODUCTION_DATA_PLAN.md §2.9's Phase 3, AC-7). Three things make it a separate
// door rather than a second caller of the one above:
//
// - THE CREDENTIAL. The hosted control page is capability-addressed by an unguessable slug and
//   signed out; it has no data key and must never be given one (`docs/DATA_API.md` warns against
//   a key on a web page, and that warning is about exactly this surface). The slug it already
//   holds can play, stop, clear and update every graphic in the production through
//   `control_send_many`, so a merge into the tree - which resolves to those same `update` rows -
//   widens nothing it did not already have.
// - THE BUDGET. `control_data_patch` marks its rows `src:'api'` and charges them against the
//   25-per-5-s INGEST budget, whose entire purpose is that the operator keeps the rest. An
//   operator's press charged to it would let a saturated feed refuse the operator's own score.
//   These rows are marked `src:'operator'` and ride the production's ordinary 50-per-5-s cap.
// - THE ROUTE. It is an RPC and not an HTTP endpoint because this is how the hosted page reaches
//   everything else it reaches; a self-hosted instance with no serverless functions still has a
//   working dashboard, and that is a stated pillar.
export async function patchProductionDataBySlug(
  slug: string,
  patch: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const sb = await getSupabase();
  if (!sb) throw new Error('This production is not connected to a backend.');
  const { data, error, status } = await sb.rpc('control_data_patch_by_slug', { p_slug: slug, p_patch: patch });
  if (error) throw rpcFailure('control_data_patch_by_slug', error, status);
  return ((data as { data?: Record<string, unknown> } | null)?.data ?? {});
}

// ── What waits for a broken cell (#5086, migration 0208) ─────────────────────
//
// For a page that reads no source: what the last reader said, and the operator's "Show the new values" as
// one step under the source's lock, so a repair of the cell cannot come between the look and the write.

/** By source, the graphics that keep their old values. Reads only. */
export async function fetchWaiting(slug: string, signal: AbortSignal): Promise<Record<string, WaitingGraphic[]>> {
  const sb = await getSupabase();
  if (!sb) throw new Error('This production is not connected to a backend.');
  const { data, error } = await sb.rpc('control_source_waiting', { p_slug: slug }).abortSignal(signal);
  if (error) throw new Error(error.message);
  return (data ?? {}) as Record<string, WaitingGraphic[]>;
}

/** Write what waits, when it is what `graphics` told the operator. `data`: the tree it left. */
export async function letWaitingGo(slug: string, sourceId: string, graphics: WaitingGraphic[], signal: AbortSignal): Promise<{ data?: Record<string, unknown>; changed?: boolean }> {
  const sb = await getSupabase();
  if (!sb) throw Object.assign(new Error('This production is not connected to a backend.'), { press: 'refused' as const });
  const { data, error, status } = await sb.rpc('control_source_let_go', { p_slug: slug, p_source: sourceId, p_graphics: graphics }).abortSignal(signal);
  if (error) throw boundPressFailure(error, status);
  return (data ?? {}) as { data?: Record<string, unknown>; changed?: boolean };
}

// ── A bound press as a relative operation (#2617, migration 0125) ────────────
//
// "Add N to this path", "make this path this text", or (0137) "add this line to the list at this
// path" and "take it off", each with a press id, which the server folds
// onto the stored tree under the row lock and writes through the operator's door above, recording
// the id so a resend never counts twice (docs/work-specs/live-publishing/evidence/fix-2617.md).

/** One press as the server takes it. A list press (migration 0137) carries `by` and `text` as null,
 *  so a database with only 0125 refuses it alone as "not a press". */
export type BoundPressWire =
  | { id: string; path: string; by: number; min?: number }
  | { id: string; path: string; text: string }
  | { id: string; path: string; add: string; by: null; text: null }
  | { id: string; path: string; remove: string; by: null; text: null };

export interface BoundPressAnswer {
  data: Record<string, unknown>;
  /** Ids applied now or already held: each counted exactly once. */
  landed: string[];
  refused: { id: string; reason: string }[];
  /** The door has the list operation (migration 0137). */
  lists: boolean;
}

export async function adjustProductionDataBySlug(slug: string, presses: BoundPressWire[], signal?: AbortSignal): Promise<BoundPressAnswer> {
  const sb = await getSupabase();
  if (!sb) throw Object.assign(new Error('This production is not connected to a backend.'), { press: 'refused' as const });
  const call = sb.rpc('control_data_adjust_by_slug', { p_slug: slug, p_presses: presses });
  const { data, error, status } = await (signal ? call.abortSignal(signal) : call);
  if (error) throw boundPressFailure(error, status);
  const answer = (data ?? {}) as Partial<BoundPressAnswer>;
  return { data: answer.data ?? {}, landed: answer.landed ?? [], refused: answer.refused ?? [], lists: answer.lists === true };
}

// ── Another system's Pause and receipt (data-sources C5, migration 0100) ─────

export interface RestoreBranchChoice {
  path: string[];
  token: string;
}

/** What the "Another system" card shows: whether the API is paused and when it last wrote. */
export interface AnotherSystemState {
  paused: boolean;
  receivedAt: string | null;
}

let restoreChoicesMissingAt = -Infinity;

function isRestoreChoice(value: unknown): value is RestoreBranchChoice {
  const choice = value as Partial<RestoreBranchChoice> | null;
  return typeof choice?.token === 'string' && Array.isArray(choice.path)
    && choice.path.length > 0 && choice.path.every((segment) => typeof segment === 'string');
}

/** The owner's own row, read over RLS like the key. Null when it cannot be read: no backend, not
 *  published, or a database that has not run 0100 yet (the card then offers no Pause). */
export async function readAnotherSystem(showId: string): Promise<AnotherSystemState | null> {
  const sb = await getSupabase();
  // Granted to accounts only: signed out, the server would refuse it and log an error (#2800).
  if (!sb || !(await hasSession(sb))) return null;
  const { data, error } = await sb.from('control_shows').select('data_paused, data_received_at').eq('id', showId).maybeSingle();
  if (error || !data) return null;
  const row = data as { data_paused: boolean | null; data_received_at: string | null };
  return { paused: row.data_paused === true, receivedAt: row.data_received_at ?? null };
}

/** A separate optional read, so a held migration or a slow reply never blocks Pause or Resume. */
export async function readAnotherSystemRestoreChoices(showId: string): Promise<RestoreBranchChoice[]> {
  if (Date.now() - restoreChoicesMissingAt <= OPTIONAL_RPC_RETRY_MS) return [];
  const sb = await getSupabase();
  if (!sb) return [];
  const { data, error, status } = await sb.rpc('control_data_restore_choices', { p_show: showId });
  if (error?.code === 'PGRST202') {
    restoreChoicesMissingAt = Date.now();
    return [];
  }
  if (error) throw rpcFailure('control_data_restore_choices', error, status);
  return Array.isArray(data) ? data.filter(isRestoreChoice) : [];
}

/** Keep the current on-air branch in the held tree using the exact feed deletion's token. */
export async function restoreAnotherSystemBranch(showId: string, choice: RestoreBranchChoice): Promise<boolean> {
  const sb = await getSupabase();
  if (!sb) throw new Error('This production is not connected to a backend.');
  const { data, error, status } = await sb.rpc('control_data_restore_branch', {
    p_show: showId, p_path: choice.path, p_token: choice.token,
  });
  if (error) throw rpcFailure('control_data_restore_branch', error, status);
  return data === true;
}

/** Pause or Resume what the data key sends, on the control slug. Resume appends the final values
 *  once, in the database; the answer says how many graphics it moved. */
export async function setAnotherSystemPaused(slug: string, paused: boolean): Promise<{ paused: boolean; writes: number }> {
  const sb = await getSupabase();
  if (!sb) throw new Error('This production is not connected to a backend.');
  const { data, error, status } = await sb.rpc('control_data_pause_by_slug', { p_slug: slug, p_paused: paused });
  if (error) throw rpcFailure('control_data_pause_by_slug', error, status);
  const body = (data ?? {}) as { paused?: boolean; writes?: unknown[] };
  return { paused: body.paused === true, writes: Array.isArray(body.writes) ? body.writes.length : 0 };
}
