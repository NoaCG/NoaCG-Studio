// POST /api/me/graphic-replace - a NEW VERSION of one library graphic (#3432, docs/AGENT_SAVE.md §12).
// `noacg save ./graphic --replace <graphic id>` sends it.
//
// The graphic keeps its id, name, saved entries and folder; its design becomes the one sent. In the
// same transaction (migration 0145) the copies of it in the caller's OWN productions take that design,
// as the studio's Update would, so every cue keeps its id, values, layer and place, and the outputs
// show the new version when the production is next published. Nothing is published or played here;
// a graphic already up keeps its frame until its next Take. Team productions are not written: the
// studio offers its own Update there.
//
// Its own path, not a member of the set door's body, on purpose: a deployment without this route
// answers 404, so a CLI can never have a "replace" read as a plain save that makes another copy.
//
// Checks in the save door's order - principal, `graphics:create`, rate limits, the operation id, a
// 4 MB read, `graphicSaveShape` - then `graphics:update`, which only a key consented with the
// "new versions" line carries. Refused with nothing written: a graphic that is not the caller's live
// library record (another account's, deleted, or no graphic at all), one installed from a community
// pack (its design is locked), and a new version of another type. The same operation and payload
// sent again answers the first call (200, `replayed`) and writes nothing.

import { apiError, json, methodGuard, readJson, sha256 } from '../http.js';
import { checkAgentSaveIpRateLimit, checkAgentSavePrincipalRateLimit } from '../rateLimit.js';
import { agentAccessConfigured, GraphicLocked, GraphicMissing, GraphicMoved, GraphicTypeChanged, SetDoorUnavailable, supabaseAgentAccessStore, type AgentAccessStore, type GraphicReplaceOutcome, type ReplaceSeen } from '../agentAccessStore.js';
import { resolvePrincipal } from '../principal.js';
import { editedSince } from './designStamp.js';
import { graphicSaveShape } from './graphicShape.js';
import { ownFile, referencedFiles } from './media.js';
import { supabaseMediaStore } from './mediaStore.js';
import { libraryRecord, stampedOrigin, MAX_SAVE_BODY_BYTES, type GraphicsDeps } from './graphics.js';
import { graphicLink, isUuid, productionLink } from './deliveryReceipt.js';
import { canonicalJson } from './graphicSets.js';
import { permits } from '../../../src/entitlements/permissions.js';

export interface ReplaceResponse {
  operationId: string;
  /** True when this answer is the first call's, sent again: nothing new was written. */
  replayed: boolean;
  /** The graphic, under the name it keeps in the library. */
  graphic: { id: string; name: string; url: string };
  /** The caller's productions whose copies now hold the new version. */
  productions: Array<{ id: string; name: string; url: string }>;
  /** Fields the earlier version had and this one lacks: cue values for them no longer show. */
  dropped: string[];
}

const refused = (reason: string, status = 400, code: Parameters<typeof apiError>[0] = 'invalid'): Response => apiError(code, `${reason} Nothing was saved.`, status);

export const NO_UPDATE_SCOPE = 'This key may not save new versions of graphics. Run `noacg login` again and allow new versions, or save without --replace for a new graphic.';

/** How often an update looks at records that move under it before it gives up. */
const LOOKS = 3;

/** What makes two replaces "the same payload": the target and the design as the server stores it. */
export function replaceHash(graphicId: string, design: unknown): string {
  return sha256(canonicalJson({ replace: graphicId, design }));
}

export function createGraphicReplaceHandler(deps: GraphicsDeps = {}): { fetch(req: Request): Promise<Response> } {
  const configured = deps.configured ?? agentAccessConfigured;
  const now = deps.now ?? (() => new Date());
  const storeOf = (): AgentAccessStore => deps.store ?? supabaseAgentAccessStore();

  return {
    async fetch(req: Request): Promise<Response> {
      const guard = methodGuard(req, 'POST');
      if (guard) return guard;
      if (!configured()) {
        return apiError('unavailable', 'This NoaCG has no account backend, so there is no library to save into here.', 503);
      }
      const ip = checkAgentSaveIpRateLimit(req);
      if (ip) return apiError('rate_limited', 'Too many requests - slow down.', 429, {}, { 'retry-after': String(ip.retryAfterSec) });
      try {
        const principal = await resolvePrincipal(req, { store: deps.store, configured });
        if (!principal.userId) {
          return apiError('unauthorized', 'Not signed in - run `noacg login`, or set NOACG_AGENT_KEY.', 401);
        }
        const { userId } = principal;
        if (!permits(principal, 'graphics:create')) {
          return apiError('forbidden', 'This credential may not create graphics in the library.', 403);
        }
        const budget = checkAgentSavePrincipalRateLimit(principal.userId);
        if (budget) return apiError('rate_limited', 'Too many saves - slow down.', 429, {}, { 'retry-after': String(budget.retryAfterSec) });
        if (!permits(principal, 'graphics:update')) return apiError('forbidden', NO_UPDATE_SCOPE, 403);

        const operationId = req.headers.get('x-noacg-operation')?.trim().toLowerCase();
        if (!isUuid(operationId)) {
          return refused('A new version is sent under the operation id the client named before writing (`x-noacg-operation`, a uuid), so that sending it again writes nothing twice.');
        }
        let body: unknown;
        try {
          body = await readJson<unknown>(req, MAX_SAVE_BODY_BYTES);
        } catch (e) {
          return (e as { code?: string }).code === 'too_large'
            ? refused(`The graphic exceeds ${Math.round(MAX_SAVE_BODY_BYTES / 1e6)} MB - keep inline assets small (a logo, not a video).`, 413, 'too_large')
            : refused('The body must be JSON.');
        }
        const b = (body && typeof body === 'object' ? body : {}) as { replace?: unknown; graphic?: unknown; unedited?: unknown };
        const graphicId = typeof b.replace === 'string' ? b.replace.trim().toLowerCase() : '';
        if (!isUuid(graphicId)) return refused('`replace` must be the id of the library graphic to save a new version of.');
        const shaped = graphicSaveShape(b.graphic, (data) => ownFile(data, userId) !== null);
        if (!shaped.ok) return refused(`The new version: ${shaped.reason}`);
        const files = await referencedFiles(() => deps.media ?? supabaseMediaStore(), [shaped.doc]);
        if (typeof files === 'string') return refused(files);
        // The record as the library stores a save (its template, baseline and provenance); id, name,
        // entries and stamps are the stored graphic's own.
        const record = libraryRecord(shaped.doc, now().toISOString());
        const design = {
          template: record.template,
          ...(record.baseline ? { baseline: record.baseline } : {}),
          ...(record.origin ? { origin: record.origin } : {}),
        };
        const payloadHash = replaceHash(graphicId, design);
        const store = storeOf();
        // `noacg save --update` planned this a while ago, and may have waited since: looked at again
        // here, so what somebody changed in the studio meanwhile is not written over.
        // The database writes only over that look (`seen`, #4537). What moved in between may be a typed
        // cue rather than the design, so the door then looks again.
        let answer: GraphicReplaceOutcome | null = null;
        for (let look = 1; answer === null; look += 1) {
          let seen: ReplaceSeen | undefined;
          if (b.unedited === true) {
            const [[stored], holding] = await Promise.all([store.libraryRecords(userId, [graphicId], () => true), store.productionsHolding(userId, graphicId)]);
            seen = { graphic: stored?.stamp ?? null, productions: Object.fromEntries(holding.map((p) => [p.id, p.stamp])) };
            if (stored && holding.flatMap((p) => p.copies).concat(null).some((copy) => editedSince(stored, copy))) {
              if (!(await store.operationClaimed(userId, operationId))) {
                return apiError('invalid', `"${stored.name}" was edited in the studio since it was delivered, and this version would replace that work, so it was not written.`, 400);
              }
              // This operation landed before that edit: its own answer, which writes nothing.
              seen = undefined;
            }
          }
          try {
            answer = await store.replaceGraphic({
              userId,
              keyId: principal.keyId ?? null,
              operationId,
              payloadHash,
              graphicId,
              // After the hash, as the set door stamps it.
              design: { ...design, origin: stampedOrigin(record, files) },
              at: now().toISOString(),
              ...(seen ? { seen } : {}),
            });
          } catch (e) {
            if (!(e instanceof GraphicMoved)) throw e;
            // `conflict`, not the set door's `busy`: a released CLI prints this sentence as it is, and
            // would call a 503 unconfirmed.
            if (look === LOOKS) return apiError('conflict', 'The graphic or a production that holds it kept changing while this was saved. Nothing was saved. Run the same command again.', 409);
          }
        }
        if (answer.outcome === 'conflict') {
          return apiError('conflict', `Operation ${operationId} was already used for something else, or by another credential. Nothing was saved. Send the new version under a new operation.`, 409);
        }
        const origin = new URL(req.url).origin;
        const response: ReplaceResponse = {
          operationId,
          replayed: answer.outcome === 'replayed',
          graphic: { id: graphicId, name: answer.name ?? record.name, url: graphicLink(origin, graphicId) },
          productions: answer.productions.map((p) => ({ ...p, url: productionLink(origin, p.id) })),
          dropped: answer.dropped ?? [],
        };
        return json(response, response.replayed ? 200 : 201);
      } catch (e) {
        if (e instanceof GraphicMissing) return refused('No graphic in your library has that id: it is another account\'s, deleted, or not a graphic. Save without --replace for a new graphic.', 400);
        if (e instanceof GraphicLocked) return refused('That graphic was installed from a community pack, and its design is locked. Save without --replace for a new graphic.', 400);
        if (e instanceof GraphicTypeChanged) return refused('The new version is another type of graphic than the one in the library. Save it without --replace as a new graphic.', 400);
        if (e instanceof SetDoorUnavailable) return apiError('not_found', 'This NoaCG cannot save a new version of a graphic yet. Nothing was saved.', 404);
        console.error('[agent-replace]', e instanceof Error ? e.message : e);
        return apiError('internal', 'The new version could not be confirmed - send the same request again; it is never applied twice.', 500);
      }
    },
  };
}

export default createGraphicReplaceHandler();
