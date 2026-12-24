// POST /api/me/graphic-sets - the SET DOOR: several graphics into the caller's library as ONE
// idempotent operation (docs/AGENT_SAVE.md §10, migration 0093). `noacg save a b c` sends it.
//
// It is the save door (graphics.ts) for a list, in the same order of checks - principal,
// `graphics:create`, rate limits, a 4 MB read, `graphicSaveShape` on EVERY record before anything
// is written, the server's own ids and clock through `libraryRecord` - with two differences that
// are the point of it:
//
//   - ALL OR NOTHING. The records, their receipts and the operation's claim are written by one
//     database call (`agent_deliver_graphics`), which is one transaction: a failure part way
//     leaves nothing, and the same request can simply be sent again.
//   - SENDING IT AGAIN NEVER DUPLICATES. The operation id is required and is named by the client
//     BEFORE it writes (`x-noacg-operation`). The same operation with the same payload, from the
//     same credential, answers the first call's ids (200, `replayed: true`) and writes nothing - so
//     a timeout, a lost answer or a restarted agent can resend without asking first. A different
//     payload under that id, or another credential, is refused (409) and writes nothing.
//
// "The same payload" is the records as the server would store them, minus what the server mints
// (ids, timestamps): the same packages built again by the bridge hash the same. The template code
// is still never parsed or run here (graphicShape.ts says why).
//
// A PRODUCTION DESTINATION (§11, migration 0094). A body with `production: { name, layers?, cues? }`
// also makes a NEW production of the set - its pool, layers and ordered rundown, the record
// model/productionDelivery.ts builds - in the same transaction, and answers its link. It needs the
// credential's `productions:create` as well, which only a key consented with that line carries; a
// graphics-only key is refused before anything is written and told about the library-only route.
// The production joins the payload hash, so the same graphics without it, or with another
// production, are another delivery. Without `production` the door is exactly the library door it
// was: a library-only set never makes a production. Nothing here publishes or plays anything.
//
// AN EXISTING PRODUCTION (#3429, migration 0144). The same `production.name` first names one of the
// caller's own productions: its id, or its name (trimmed, ignoring case). One match ADDS the set to
// it - a pool entry per graphic and their cues, last in the rundown or first with `first: true`,
// starting Off (model/productionDelivery.ts `addedToProduction`) - and needs `productions:edit`. No
// match by name makes a new production as above. An id that matches nothing and a name several of
// the caller's productions share are refused with nothing written: an add never guesses. The add
// writes the saved record only; nothing is taken, published or put on air by it.
//
// A BRIEF (#3436, migration 0158). A body may carry `brief`: what the user asked the agent for,
// shortened. It is not part of the payload, so it never changes what a resent request means. It is
// kept, as one review item for the operation, only when this call made the delivery (never on a
// replay, so a delivery made while the setting was off never gains one) and only when the
// account's "Allow NoaCG to use my data to improve NoaCG" was on before the delivery and still is
// when the item is written; the database drops it otherwise. A replay's answer says nothing about
// the brief: the first call's answer did. Keeping it is best effort after the delivery committed: a
// failure there never fails the save.
//
// A TEAM PRODUCTION (#3451, migration 0146) is added to by the same rules, by a member of its team
// (as in the studio; to anyone else its id is no production of theirs), through the team record's own compare-and-swap with
// the caller as its author, over the row's token as read: a teammate who saved in between moves the
// token, and the add is built again over the newer record. A record that keeps its designs apart
// (0126) takes the add too: the database stores each new design apart and names it (0147). An operation that already
// delivered replays through the function that made it, before any of this is looked up again, so a
// resent request never changes meaning because a production of that name exists by now.

import { apiError, json, methodGuard, readJson, sha256 } from '../http.js';
import { checkAgentSaveIpRateLimit, checkAgentSavePrincipalRateLimit } from '../rateLimit.js';
import { agentAccessConfigured, MAX_BRIEF_CHARS, NotTeamMember, ProductionMissing, ProductionMoved, SetDoorUnavailable, supabaseAgentAccessStore, TeamRecordUnwritable, type AgentAccessStore, type StoredProduction, type StoredTeamProduction } from '../agentAccessStore.js';
import { resolvePrincipal } from '../principal.js';
import { graphicSaveShape } from './graphicShape.js';
import { ownFile, referencedFiles, teamCopies } from './media.js';
import { supabaseMediaStore } from './mediaStore.js';
import { libraryRecord, stampedOrigin, MAX_SAVE_BODY_BYTES, type GraphicsDeps } from './graphics.js';
import { accountFor } from './deliveries.js';
import { buildReceipt, graphicLink, isUuid, productionLink, type DeliveryReceipt } from './deliveryReceipt.js';
import { productionRequestShape } from './packageShape.js';
import { sheetFields } from '../../../src/control/deliveredSheets.js';
import { permits } from '../../../src/entitlements/permissions.js';
import { hasLiveData } from '../../../src/model/liveDataMark.js';
import type { GraphicDocBase } from '../../../src/model/graphicDoc.js';
import { addedToProduction, deliveredProduction, type ProductionRequest } from '../../../src/model/productionDelivery.js';
import { randomUUID } from 'node:crypto';

/** At most this many graphics in one set: a pack's own cap (packageShape.ts), so any pack's
 *  graphics fit one set. The body cap is the save door's 4 MB for the whole set. */
export const MAX_SET_GRAPHICS = 40;

export interface SetResponse {
  operationId: string;
  /** True when this answer is the first call's, sent again: nothing new was written. */
  replayed: boolean;
  /** In the order they were sent. */
  graphics: Array<{ id: string; name: string; url: string }>;
  /** The production the delivery made, when it named one (§11) - or added to (`added`). */
  production?: { id: string; name: string; url: string; added?: true };
  receipt: DeliveryReceipt;
  /** Only when a brief was sent: whether it was kept for review (the account allowed it). */
  brief?: 'kept' | 'not kept';
}

/** The brief as kept: one line of text, at most MAX_BRIEF_CHARS whole characters (never half an
 *  emoji); null for nothing worth keeping. */
export function shortenedBrief(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = Array.from(value.replace(/\s+/g, ' ').trim()).slice(0, MAX_BRIEF_CHARS).join('').trim();
  return text || null;
}

/** JSON with every object's keys sorted, so equal content hashes equal whatever the key order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** What makes two sets "the same payload": the stored records without what the server mints, and
 *  the production asked for. A library-only set hashes as it always has, so an operation a CLI
 *  journaled before the production destination existed still replays. */
export function payloadHash(docs: GraphicDocBase[], production?: ProductionRequest): string {
  const records = docs.map(({ id: _id, createdAt: _c, updatedAt: _u, ...content }) => content);
  return sha256(canonicalJson(production ? { graphics: records, production } : records));
}

const refusedSet = (reason: string): Response => apiError('invalid', `${reason} Nothing was saved.`, 400);

/** How many times an add reads the production again when a device saved it in between. */
const ADD_ATTEMPTS = 3;

const productionGone = (): Response =>
  apiError('invalid', 'That production is no longer one you can add to: it was deleted, moved to a team, or you left its team since. Nothing was saved.', 400);

export const NO_PRODUCTION_SCOPE = 'This key may save graphics to the library but not make productions. Nothing was saved. Run `noacg login` again and allow productions, or save without a production to put the graphics in the library only.';
export const NO_EDIT_SCOPE = 'This key may not add graphics to an existing production. Nothing was saved. Run `noacg login` again and allow adding to productions, or name a new production to make one.';

/**
 * The production a request names among the caller's: one of their own, a team's they are in, or
 * neither, which makes a new one. A name several share, an id that is nobody's or not theirs, and
 * `first` with nothing to place cues in are refused with nothing written.
 */
export async function findDestination(
  store: AgentAccessStore,
  userId: string,
  request: ProductionRequest,
): Promise<{ personal: StoredProduction | null; team: StoredTeamProduction | null } | { refused: Response }> {
  const name = request.name;
  const found = await store.findProductions(userId, name);
  const all = [...found.personal.map((p) => p.id), ...found.team.map((t) => t.id)];
  if (all.length > 1) {
    return { refused: apiError('duplicate', `${all.length} of your productions are named "${name}" (${all.join(', ')}). Name the one to add to by its id. Nothing was saved.`, 400) };
  }
  // An outsider's team id reads as in the studio, which neither lists nor opens it: no production.
  const unknownId = () => ({ refused: apiError('invalid', `No production of yours has the id ${name.trim()}. Nothing was saved.`, 400) });
  const teamMatch = found.team[0];
  if (teamMatch) {
    if (!teamMatch.member) return unknownId();
    const team = await store.readTeamProduction(userId, teamMatch.id);
    if (!team) return { refused: productionGone() };
    return { personal: null, team };
  }
  const personal = found.personal[0] ?? null;
  if (!personal && isUuid(name.trim().toLowerCase())) return unknownId();
  if (!personal && request.first) {
    return { refused: refusedSet(`\`first\` places cues in an existing production, and no production of yours is named "${name}".`) };
  }
  return { personal, team: null };
}

export function createGraphicSetsHandler(deps: GraphicsDeps = {}): { fetch(req: Request): Promise<Response> } {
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

      let wantsProduction = false;
      let wantsAdd = false;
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

        const operationId = req.headers.get('x-noacg-operation')?.trim().toLowerCase();
        if (!isUuid(operationId)) {
          return refusedSet('A set is sent under the operation id the client named before writing (`x-noacg-operation`, a uuid), so that sending it again cannot add a second copy.');
        }

        let body: unknown;
        try {
          body = await readJson<unknown>(req, MAX_SAVE_BODY_BYTES);
        } catch (e) {
          const tooLarge = (e as { code?: string }).code === 'too_large';
          return tooLarge
            ? apiError('too_large', `The set exceeds ${Math.round(MAX_SAVE_BODY_BYTES / 1e6)} MB - send fewer graphics at once, and keep inline assets small (a logo, not a video). Nothing was saved.`, 413)
            : refusedSet('The body must be JSON.');
        }
        const sent = (body && typeof body === 'object' ? (body as { graphics?: unknown }).graphics : undefined);
        if (!Array.isArray(sent) || sent.length < 1 || sent.length > MAX_SET_GRAPHICS) {
          return refusedSet(`\`graphics\` must be a list of 1 to ${MAX_SET_GRAPHICS} library records.`);
        }
        // Every record is checked before anything is written: one bad record refuses the set.
        const at = now().toISOString();
        const docs: GraphicDocBase[] = [];
        for (const [i, record] of sent.entries()) {
          const shaped = graphicSaveShape(record, (data) => ownFile(data, userId) !== null);
          if (!shaped.ok) {
            const name = (record as { name?: unknown } | null)?.name;
            return refusedSet(`Graphic ${i + 1}${typeof name === 'string' && name.trim() ? ` ("${name.trim().slice(0, 120)}")` : ''}: ${shaped.reason}`);
          }
          docs.push(libraryRecord(shaped.doc, at, deps.uuid?.()));
        }
        // The production destination, checked as completely as the records, and only for a
        // credential that was consented to make productions or add to them.
        const asked = (body as { production?: unknown }).production;
        let request: ProductionRequest | undefined;
        if (asked !== undefined && asked !== null) {
          if (!permits(principal, 'productions:create') && !permits(principal, 'productions:edit')) return apiError('forbidden', NO_PRODUCTION_SCOPE, 403);
          const shaped = productionRequestShape(asked, docs.map((d) => ({ name: d.name, fields: d.template.fields.map((f) => f.field), ownReader: hasLiveData(d.template.js), sheetFields: sheetFields({ type: d.template.type, template: d.template }) })));
          if (!shaped.ok) return refusedSet(shaped.reason);
          request = shaped.request;
          wantsProduction = true;
        }
        const mint = deps.uuid ?? randomUUID;
        const mediaOf = () => deps.media ?? supabaseMediaStore();
        const files = await referencedFiles(mediaOf, docs);
        if (typeof files === 'string') return refusedSet(files);
        let delivering = docs.map((d) => ({ id: d.id, name: d.name, template: d.template }));
        const store = storeOf();
        const keyId = principal.keyId ?? null;
        const hash = payloadHash(docs, request);
        // After the hash, so an operation journaled before the stamp existed still replays.
        for (const doc of docs) doc.origin = stampedOrigin(doc, files);
        const set = { userId: principal.userId, keyId, operationId, payloadHash: hash, docs };

        // Which production, and how: an operation that already delivered says so itself (replayed
        // as it was made); otherwise the name is looked up among the caller's productions.
        let target: StoredProduction | null = null;
        let team: StoredTeamProduction | null = null;
        let replayAdd = false;
        if (request) {
          const prior = (await store.findDeliveries(principal.userId, operationId, keyId)).filter((d) => d.operationId === operationId && d.kind === 'graphic' && d.position != null);
          if (prior.length) {
            replayAdd = prior.some((d) => d.productionAdded);
          } else {
            const found = await findDestination(store, principal.userId, request);
            if ('refused' in found) return found.refused;
            team = found.team;
            target = team ?? found.personal;
            // The files are copied before the record is written, so what would be refused is refused first.
            if (team && permits(principal, 'productions:edit') && addedToProduction({ show: team.body, at, request, graphics: delivering, mintId: mint }).ok) {
              const copied = await teamCopies(mediaOf, userId, team.teamId, delivering);
              if (typeof copied === 'string') return refusedSet(copied);
              delivering = copied;
            }
          }
        }
        const adding = replayAdd || target !== null;
        if (request && adding && !permits(principal, 'productions:edit')) return apiError('forbidden', NO_EDIT_SCOPE, 403);
        if (request && !adding && !permits(principal, 'productions:create')) return apiError('forbidden', NO_PRODUCTION_SCOPE, 403);

        const accountLookup = accountFor(store, principal.userId);
        // The setting as it stood BEFORE the delivery: a brief sent while it was off is never kept,
        // even if it is turned on before the item is written (the database checks it again then).
        const brief = shortenedBrief((body as { brief?: unknown }).brief);
        const consentedBefore = brief ? await store.improvementConsentOn(principal.userId).catch(() => false) : false;
        let delivered: Awaited<ReturnType<AgentAccessStore['deliverGraphicSet']>>;
        let productionName = request?.name ?? '';
        if (request && adding) {
          wantsAdd = true;
          if (replayAdd) {
            delivered = await store.deliverIntoProduction({ ...set, into: null });
          } else {
            // Built over the record as read, written only over that same record: a device that saved
            // in between moves it, and the add is built again over the newer one.
            let attempt = 0;
            for (;;) {
              const production = target!;
              const addition = addedToProduction({ show: production.body, at: now().toISOString(), request, graphics: delivering, mintId: mint });
              if (!addition.ok) return refusedSet(addition.reason);
              try {
                const expected = production.body.updatedAt ?? null;
                const into = { id: production.id, expected, updatedAt: addition.updatedAt, graphics: addition.graphics, cues: addition.cues, first: addition.first };
                // A team record is written through its own compare-and-swap, over the row's token.
                delivered = team
                  ? await store.deliverIntoTeamProduction({ ...set, into: { ...into, expected: team.token } })
                  : await store.deliverIntoProduction({ ...set, into });
                break;
              } catch (e) {
                if (!(e instanceof ProductionMoved) || ++attempt >= ADD_ATTEMPTS) throw e;
                if (team) target = team = await store.readTeamProduction(principal.userId, production.id);
                else target = await store.readProduction(principal.userId, production.id);
                if (!target) throw new ProductionMissing('gone, or the caller left its team, since it was read');
              }
            }
          }
        } else {
          const production = request
            ? (() => {
                const id = mint();
                const record = deliveredProduction({ id, at, request, graphics: delivering, mintId: mint });
                return { id, name: record.name, body: record };
              })()
            : undefined;
          delivered = await store.deliverGraphicSet({ ...set, ...(production ? { production } : {}) });
        }
        if (delivered.outcome === 'conflict') {
          return apiError(
            'conflict',
            `Operation ${operationId} already delivered different graphics, or was sent by another credential. Nothing was saved. Send new graphics under a new operation; \`noacg status ${operationId}\` shows the first delivery.`,
            409,
          );
        }
        // The production's own name, as stored, when the delivery added to it.
        if (delivered.added && delivered.productionId) {
          // The team record first: a moved production's personal row may linger under an older name.
          productionName = target?.name
            || (await store.readTeamProduction(principal.userId, delivered.productionId))?.name
            || (await store.readProduction(principal.userId, delivered.productionId))?.name
            || productionName;
        }
        const replayed = delivered.outcome === 'replayed';
        let briefKept = false;
        if (brief && consentedBefore && delivered.outcome === 'created') {
          try {
            briefKept = await store.recordReviewItem({ userId: principal.userId, operationId, documentIds: delivered.ids, brief });
          } catch (e) {
            console.error('[agent-set] brief', e instanceof Error ? e.message : e);
          }
        }
        const origin = new URL(req.url).origin;
        // A replay answers what is there NOW: a graphic deleted since says so.
        const present = await Promise.all(
          delivered.ids.map((id) => (replayed ? store.resourcePresent(principal.userId!, 'graphic', id) : Promise.resolve(true))),
        );
        const productionId = delivered.productionId ?? null;
        const productionPresent = productionId && replayed ? await store.resourcePresent(principal.userId, 'production', productionId) : true;
        const receipt = buildReceipt({
          operationId,
          deployment: origin,
          account: await accountLookup,
          rows: delivered.ids.map((id, i) => ({ kind: 'graphic' as const, resourceId: id, state: 'saved' as const, productionId, productionAdded: delivered.added === true, present: present[i], productionPresent })),
          verified: false,
          checkedAt: now().toISOString(),
        });
        const response: SetResponse = {
          operationId,
          replayed,
          graphics: delivered.ids.map((id, i) => ({ id, name: docs[i]?.name ?? '', url: graphicLink(origin, id) })),
          ...(productionId && request ? { production: { id: productionId, name: productionName, url: productionLink(origin, productionId), ...(delivered.added ? { added: true as const } : {}) } } : {}),
          receipt,
          ...(brief && !replayed ? { brief: briefKept ? ('kept' as const) : ('not kept' as const) } : {}),
        };
        return json(response, replayed ? 200 : 201);
      } catch (e) {
        // The code is here before its migration: answer as a deployment without the door, which a
        // CLI saving one graphic meets by using the single save door instead.
        if (e instanceof ProductionMissing) {
          return productionGone();
        }
        if (e instanceof NotTeamMember) {
          return apiError('forbidden', 'That team production is not yours to add to: you are not in its team, or your account may not save there. Nothing was saved.', 403);
        }
        if (e instanceof TeamRecordUnwritable) {
          return apiError('invalid', 'This NoaCG cannot add to this team production as it is stored now: add the graphics in the studio. Nothing was saved.', 400);
        }
        if (e instanceof ProductionMoved) {
          // Retryable: a client resends the same request under the same operation by itself.
          return apiError('busy', 'The production kept changing while the graphics were being added. Nothing was saved. Send the same request again.', 503);
        }
        if (e instanceof SetDoorUnavailable) {
          const what = wantsAdd ? 'add graphics to an existing production' : wantsProduction ? 'make a production in a delivery' : 'take a set of graphics in one delivery';
          return apiError('not_found', `This NoaCG cannot ${what} yet. Nothing was saved.`, 404);
        }
        console.error('[agent-set]', e instanceof Error ? e.message : e);
        // Either all of it was saved or none of it; an answer lost after the commit cannot tell
        // which, and sending the same request again settles it without a second copy.
        return apiError('internal', 'The set could not be confirmed - send the same request again; it is never saved twice.', 500);
      }
    },
  };
}

export default createGraphicSetsHandler();
