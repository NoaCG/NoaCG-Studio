// /api/me/operate - AN AGENT PLAYS A REHEARSAL (`noacg operate`, docs/work-specs/agent-operation/spec.md).
//
//   POST { do: 'ask', production }                               ask the person on the production page
//   POST { do: 'press', production, verb, target?, press? }      one press -> { n }
//   POST { do: 'stop', production }                              give it back
//   GET  ?production=<id>                                        how it stands, and what the page shows
//        ...&texts=1                                             with the texts of the cues and of what is up
//        ...&rows=1                                              with what a practice would have sent
//   GET  ?production=<id>&press=<n>                              what came of one press
//
// The route checks the key and hands over to the `agent_pass_*` functions (migration 0182), which
// decide everything: who holds the production, that a person allowed it, that it is not published,
// one press at a time. There is no way to allow here. An agent KEY only, never a session: a pass
// belongs to one key, which is what Stop and a revoked key end.
//
// A refusal is an answer (200 with `refused` and `message`), because the command reads the reason and
// a press refused is not a failed request.

import { apiError, json, readJson } from '../http.js';
import { checkAgentOperateRateLimit } from '../rateLimit.js';
import { agentAccessConfigured, serviceRoleDb, type AgentAccessStore } from '../agentAccessStore.js';
import { resolvePrincipal } from '../principal.js';
import { supabaseLibraryStore, type LibraryProductionRow, type ProductionRows } from './connectorTools.js';
import { pickProduction } from './productions.js';
import { permits } from '../../../src/entitlements/permissions.js';

const MAX_BODY_BYTES = 32 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** This database has no `agent_pass_*` functions yet. */
export class OperateUnavailable extends Error {}

export interface OperateDeps {
  store?: AgentAccessStore;
  productions?: (userId: string) => Promise<ProductionRows>;
  call?: (fn: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  configured?: () => boolean;
}

/** What each refusal means, for the agent that reads it. `asked` and `no-pass` say what to do next. */
export const REFUSALS: Record<string, string> = {
  access: 'This production is not yours to operate.',
  published: 'This production is published. An agent can operate only one that is not, as a rehearsal.',
  taken: 'Another agent is on this production. It has to stop first.',
  elsewhere: 'You already asked for another production, or operate one. Run `noacg operate stop` first.',
  'slow-down': 'Too many in a short time. Wait a few seconds.',
  'bad-press': 'That is not a press NoaCG knows.',
  'no-pass': 'You may not operate this production now. Ask with `noacg operate ask "<name>"`.',
  asked: 'Nobody has allowed it yet. Somebody has to press Allow on the open production page.',
  'no-page': 'No open production page answers. Ask the user to open the production in NoaCG.',
  busy: 'The press before this one is still running. Wait for its outcome.',
};

async function rpc(fn: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await (await serviceRoleDb()).rpc(fn, args);
  if (error?.code === 'PGRST202' || error?.code === '42883') throw new OperateUnavailable();
  if (error) throw new Error(error.message);
  return (data ?? {}) as Record<string, unknown>;
}

/** For a command that did not ask for texts: one before 0.17.0 keeps on disk whatever it is given. */
function withoutTexts(standing: Record<string, unknown>): Record<string, unknown> {
  const state = standing.state as { cues?: unknown; onAir?: unknown } | undefined;
  if (!state) return standing;
  const bare = (rows: unknown) => (Array.isArray(rows) ? rows.map(({ texts: _texts, untold: _untold, ...row }) => row) : rows);
  return { ...standing, state: { ...state, cues: bare(state.cues), onAir: bare(state.onAir) } };
}

/** What a practice would have sent holds texts too, and 0.17.0 would keep it. */
function withoutRows(standing: Record<string, unknown>): Record<string, unknown> {
  const state = standing.state as { practice?: Record<string, unknown> } | undefined;
  return state?.practice ? { ...standing, state: { ...state, practice: { ...state.practice, rows: [] } } } : standing;
}

const answer = (body: Record<string, unknown>): Response =>
  json(typeof body.refused === 'string' ? { ...body, message: REFUSALS[body.refused] ?? 'Refused.' } : body);

export function createOperateHandler(deps: OperateDeps = {}): { fetch(req: Request): Promise<Response> } {
  const configured = deps.configured ?? agentAccessConfigured;
  const call = deps.call ?? rpc;
  return {
    async fetch(req: Request): Promise<Response> {
      if (req.method !== 'GET' && req.method !== 'POST') return apiError('invalid', `${req.method} not allowed`, 405);
      if (!configured()) return apiError('unavailable', 'This NoaCG has no account backend, so there is nothing to operate here.', 503);
      const limited = checkAgentOperateRateLimit(req);
      if (limited) return apiError('rate_limited', 'Too many requests - slow down.', 429, {}, { 'retry-after': String(limited.retryAfterSec) });
      try {
        const principal = await resolvePrincipal(req, { store: deps.store, configured });
        if (!principal.userId || !principal.keyId) return apiError('unauthorized', 'Not signed in - run `noacg login`, or set NOACG_AGENT_KEY.', 401);
        if (!permits(principal, 'productions:read')) {
          return apiError('forbidden', 'This key may not read your productions, which operating one needs. Run `noacg login` again and allow it.', 403);
        }
        const { userId, keyId } = principal;

        if (req.method === 'GET') {
          const query = new URL(req.url).searchParams;
          const production = query.get('production') ?? '';
          const n = query.get('press');
          if (!UUID.test(production) || (n !== null && !/^\d{1,9}$/.test(n))) return apiError('invalid', 'Name the production by its id.', 400);
          const standing = await call('agent_pass_read', { p_key: keyId, p_production: production, p_n: n === null ? null : Number(n) });
          const told = query.get('rows') === '1' ? standing : withoutRows(standing);
          return answer(query.get('texts') === '1' ? told : withoutTexts(told));
        }

        let body: Record<string, unknown>;
        try {
          body = (await readJson<Record<string, unknown> | null>(req, MAX_BODY_BYTES)) ?? {};
        } catch {
          return apiError('invalid', 'The request is not JSON, or too large.', 400);
        }
        const wanted = typeof body.production === 'string' ? body.production.trim() : '';
        if (!wanted) return apiError('invalid', 'Name the production.', 400);

        if (body.do === 'ask') {
          const { productions } = await (deps.productions ?? ((id: string) => supabaseLibraryStore().productions(id)))(userId);
          const row = productions.find((p) => p.id === wanted) ?? byName(productions, wanted);
          if ('refused' in row) return apiError('not_found', row.refused, 404);
          return answer({ production: { id: row.id, name: row.name ?? '' }, ...(await call('agent_pass_ask', { p_user: userId, p_key: keyId, p_production: row.id })) });
        }
        if (!UUID.test(wanted)) return apiError('invalid', 'Name the production by its id.', 400);
        if (body.do === 'stop') return answer(await call('agent_pass_stop', { p_key: keyId, p_production: wanted }));
        if (body.do === 'press') {
          return answer(await call('agent_pass_press', {
            p_key: keyId,
            p_production: wanted,
            p_verb: String(body.verb ?? ''),
            p_target: String(body.target ?? ''),
            p_press: typeof body.press === 'object' ? body.press : null,
          }));
        }
        return apiError('invalid', 'Nothing to do: ask, press or stop.', 400);
      } catch (e) {
        if (e instanceof OperateUnavailable) return apiError('unavailable', 'This NoaCG cannot let an agent operate a production yet.', 503);
        console.error('[operate]', e instanceof Error ? e.message : e);
        return apiError('internal', 'NoaCG could not answer. Read how it stands before you press again.', 500);
      }
    },
  };
}

function byName(productions: LibraryProductionRow[], wanted: string): LibraryProductionRow | { refused: string } {
  const picked = pickProduction(productions, wanted);
  return 'refused' in picked ? picked : productions.find((p) => p.id === picked.id)!;
}

export default createOperateHandler();
