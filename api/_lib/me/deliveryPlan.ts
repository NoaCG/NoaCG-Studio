// POST /api/me/delivery-plan - WHAT A SAVE WITH A PRODUCTION WOULD DO, and nothing done
// (docs/AGENT_SAVE.md §13). `noacg save a b --production <name> --plan` prints it, and a plain save
// asks it first so a graphic that is there already is never added a second time unasked.
//
//   { graphics: [{ name, type, item?, fields?, ownReader? }], production: { ...as the set door takes it }, repeat?, files?: [{ file, bytes }] }
//
// No code is sent: the plan reads names, types and item identities (src/model/deliveryPlan.ts).
//
// Its own path, never a flag on the set door: a deployment from before it answers 404, where a flag
// it did not know would have been read as a save.
//
// IT WRITES NOTHING AND NEEDS WHAT THE SAVE NEEDS: the same credential lines, checked the same way,
// and the same refusals in the same words. What it tells about an existing production is what the
// person has to see to say yes: its name, whether it is published, the label of the one cue the new
// cues stand next to, and the graphics an earlier delivery of these same graphics put there. It
// lists no other cue, graphic or production.

import { apiError, json, methodGuard, readJson } from '../http.js';
import { checkAgentDeliveriesRateLimit } from '../rateLimit.js';
import { agentAccessConfigured, supabaseAgentAccessStore, type AgentAccessStore, type LibraryRecordFacts } from '../agentAccessStore.js';
import { resolvePrincipal } from '../principal.js';
import { MAX_SAVE_BODY_BYTES, type GraphicsDeps } from './graphics.js';
import { findDestination, MAX_SET_GRAPHICS, NO_EDIT_SCOPE, NO_PRODUCTION_SCOPE } from './graphicSets.js';
import { NO_UPDATE_SCOPE } from './graphicReplace.js';
import { graphicLink, isUuid, productionLink } from './deliveryReceipt.js';
import { productionRequestShape } from './packageShape.js';
import { accountStorage, addedBytes, type AccountStorage } from './media.js';
import { supabaseMediaStore } from './mediaStore.js';
import { designStamp, readDesignStamp, sameDesign } from './designStamp.js';
import { SHAPE_LIMITS } from './graphicShape.js';
import { permits } from '../../../src/entitlements/permissions.js';
import { ITEM_IDENTITY } from '../../../src/model/graphicDoc.js';
import { TEMPLATE_TYPE_LABELS, type TemplateType } from '../../../src/model/types.js';
import { deliveredBefore, planDelivery, pooledGraphicIds, type DeliveryPlan, type PlannedAction, type PlannedGraphic } from '../../../src/model/deliveryPlan.js';

export interface PlanResponse extends Omit<DeliveryPlan, 'graphics'> {
  production: {
    /** Absent for a new production. */
    id?: string;
    url?: string;
    name: string;
    isNew: boolean;
    team?: true;
    /** It has an output or a hosted page that may be running now. */
    published?: true;
  };
  graphics: Array<PlannedAction & { url?: string }>;
  /** Only when the graphics' files were named: what the account holds and may hold, and at most how
   *  many bytes these files add. Left out when the storage could not be read. */
  storage?: AccountStorage & { adds: number };
}

const refused = (reason: string, status = 400, code: Parameters<typeof apiError>[0] = 'invalid'): Response => apiError(code, `${reason} Nothing was saved.`, status);

type AskedGraphic = PlannedGraphic & { ownReader?: true };

function plannedGraphics(raw: unknown): AskedGraphic[] | string {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_SET_GRAPHICS) return `\`graphics\` must be a list of 1 to ${MAX_SET_GRAPHICS} graphics.`;
  const out: AskedGraphic[] = [];
  for (const [i, value] of raw.entries()) {
    const g = (value && typeof value === 'object' ? value : {}) as { name?: unknown; type?: unknown; item?: unknown; fields?: unknown; ownReader?: unknown };
    const name = typeof g.name === 'string' ? g.name.trim() : '';
    if (!name || name.length > SHAPE_LIMITS.name) return `Graphic ${i + 1} needs a name of 1-${SHAPE_LIMITS.name} characters.`;
    if (typeof g.type !== 'string' || !(g.type in TEMPLATE_TYPE_LABELS)) return `Graphic ${i + 1} ("${name}") needs a known \`type\`.`;
    if (g.item !== undefined && (typeof g.item !== 'string' || !ITEM_IDENTITY.test(g.item))) return `Graphic ${i + 1} ("${name}"): \`item\` must be a hex sha256.`;
    if (g.fields !== undefined && (!Array.isArray(g.fields) || g.fields.length > SHAPE_LIMITS.fields || g.fields.some((f) => typeof f !== 'string'))) return `Graphic ${i + 1} ("${name}"): \`fields\` must list its field ids.`;
    out.push({ name, type: g.type as TemplateType, ...(g.fields ? { fields: g.fields as string[] } : {}), ...(typeof g.item === 'string' ? { item: g.item } : {}), ...(g.ownReader === true ? { ownReader: true } : {}) });
  }
  return out;
}

/** Was this record's design changed by hand since a delivery wrote it - in the library, or in the
 *  production's own copy (`copy`)? A record from before design stamps is untouched only while it
 *  still carries the stamp it was made with. */
function editedSince(record: LibraryRecordFacts, copy: unknown): boolean {
  if (!record.template) return true;
  const stored = readDesignStamp(record.origin);
  if (stored ? !sameDesign(record.template, stored) : record.createdAt !== record.updatedAt) return true;
  const stamp = stored ?? designStamp(record.template);
  return copy !== null && typeof copy === 'object' && !sameDesign(copy, stamp);
}

export function createDeliveryPlanHandler(deps: GraphicsDeps = {}): { fetch(req: Request): Promise<Response> } {
  const configured = deps.configured ?? agentAccessConfigured;
  const storeOf = (): AgentAccessStore => deps.store ?? supabaseAgentAccessStore();
  const storageOf = async (userId: string, sent: unknown[]): Promise<PlanResponse['storage']> => {
    const files = sent.slice(0, MAX_SET_GRAPHICS * SHAPE_LIMITS.assetCount).flatMap((raw) => {
      const f = (raw ?? {}) as { file?: unknown; bytes?: unknown };
      return typeof f.file === 'string' && Number.isInteger(f.bytes) && (f.bytes as number) > 0 ? [{ file: f.file, bytes: f.bytes as number }] : [];
    });
    try {
      const { files: held, ...storage } = await accountStorage(deps.media ?? supabaseMediaStore(), userId);
      return { ...storage, adds: addedBytes(held, files) };
    } catch (e) {
      console.error('[delivery-plan] storage', e instanceof Error ? e.message : e);
      return undefined;
    }
  };

  return {
    async fetch(req: Request): Promise<Response> {
      const guard = methodGuard(req, 'POST');
      if (guard) return guard;
      if (!configured()) {
        return apiError('unavailable', 'This NoaCG has no account backend, so there is no library to save into here.', 503);
      }
      // A read: it shares the readback's budget, never the saves'.
      const limited = checkAgentDeliveriesRateLimit(req);
      if (limited) return apiError('rate_limited', 'Too many requests - slow down.', 429, {}, { 'retry-after': String(limited.retryAfterSec) });
      try {
        const principal = await resolvePrincipal(req, { store: deps.store, configured });
        if (!principal.userId) return apiError('unauthorized', 'Not signed in - run `noacg login`, or set NOACG_AGENT_KEY.', 401);
        if (!permits(principal, 'graphics:create')) return apiError('forbidden', 'This credential may not create graphics in the library.', 403);
        if (!permits(principal, 'productions:create') && !permits(principal, 'productions:edit')) return apiError('forbidden', NO_PRODUCTION_SCOPE, 403);

        let body: { graphics?: unknown; production?: unknown; repeat?: unknown; files?: unknown };
        try {
          const read = await readJson<unknown>(req, MAX_SAVE_BODY_BYTES);
          body = read && typeof read === 'object' ? read : {};
        } catch (e) {
          return (e as { code?: string }).code === 'too_large'
            ? refused('The rundown is too large to plan.', 413, 'too_large')
            : refused('The body must be JSON.');
        }
        const graphics = plannedGraphics(body.graphics);
        if (typeof graphics === 'string') return refused(graphics);
        if (body.repeat !== undefined && body.repeat !== 'update' && body.repeat !== 'add') return refused('`repeat` must be "update" or "add".');
        const shaped = productionRequestShape(body.production, graphics.map((g) => ({ name: g.name, fields: g.fields ?? [], ownReader: g.ownReader === true })));
        if (!shaped.ok) return refused(shaped.reason);

        const store = storeOf();
        const found = await findDestination(store, principal.userId, shaped.request);
        if ('refused' in found) return found.refused;
        const target = found.team ?? found.personal;
        if (target && !permits(principal, 'productions:edit')) return apiError('forbidden', NO_EDIT_SCOPE, 403);
        if (!target && !permits(principal, 'productions:create')) return apiError('forbidden', NO_PRODUCTION_SCOPE, 403);

        const show = target?.body ?? null;
        const records = show
          ? await store.libraryRecords(principal.userId, pooledGraphicIds(show).filter((id) => isUuid(id)), (r) => graphics.some((g) => deliveredBefore(r, g)))
          : [];
        // An update reaches every production of the caller's that holds the graphic, so each is looked at.
        const elsewhere = new Map(await Promise.all((body.repeat === 'update' && !found.team ? records : []).map(async (r) =>
          [r.id, (await store.productionsHolding(principal.userId!, r.id)).filter((p) => p.id !== target?.id).map((p) => ({ name: p.name, edited: p.copies.some((copy) => editedSince(r, copy)) }))] as const)));
        const pool = (Array.isArray(show?.graphics) ? show.graphics : []) as Array<{ graphicId?: unknown; template?: unknown } | null>;
        const plan = planDelivery({
          show,
          ...(found.team ? { team: true } : {}),
          request: shaped.request,
          graphics,
          records: records.map((r) => ({
            id: r.id,
            name: r.name,
            type: r.type,
            origin: r.origin,
            edited: pool.some((e) => e?.graphicId === r.id && editedSince(r, e.template)),
            elsewhere: elsewhere.get(r.id),
          })),
          ...(body.repeat ? { repeat: body.repeat } : {}),
        });
        if (!plan.refused && plan.graphics.some((g) => g.action === 'update') && !permits(principal, 'graphics:update')) return apiError('forbidden', NO_UPDATE_SCOPE, 403);
        const origin = new URL(req.url).origin;
        const storage = Array.isArray(body.files) ? await storageOf(principal.userId, body.files) : undefined;
        const response: PlanResponse = {
          ...plan,
          ...(storage ? { storage } : {}),
          production: {
            ...(target ? { id: target.id, url: productionLink(origin, target.id) } : {}),
            name: target?.name || shaped.request.name,
            isNew: !target,
            ...(found.team ? { team: true as const } : {}),
            ...(show && (show.hostedSlug || show.outputSlug) ? { published: true as const } : {}),
          },
          graphics: plan.graphics.map((g) => ({ ...g, ...(g.graphicId ? { url: graphicLink(origin, g.graphicId) } : {}) })),
        };
        return json(response);
      } catch (e) {
        console.error('[delivery-plan]', e instanceof Error ? e.message : e);
        return apiError('internal', 'The plan could not be made. Nothing was saved. Try again.', 500);
      }
    },
  };
}

export default createDeliveryPlanHandler();
