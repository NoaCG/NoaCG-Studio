// The AGENT ACCESS store: the service-role writes behind scoped agent keys (migration 0050) and
// the library INSERT the save door makes (docs/AGENT_SAVE.md).
//
// ONE interface, two implementations. The handlers (api/_lib/me/agentKeys.ts, graphics.ts) take
// the interface, never a client: that is what lets their whole decision surface - PKCE binding,
// expiry, single use, the shape guard, the insert-only rule - run under `node --test` with no
// network. The Supabase implementation is
// the thin part: six calls, two of them RPCs.
//
// WHY THE TWO LOOKUPS ARE RPCs (0050 `agent_code_consume`, `agent_key_resolve`) and not
// `.eq()` table reads: a PostgREST filter rides in the GET/PATCH query string, which the API
// gateway logs - the 0047 rule. A hash in a log is not a key, but a consumed code's hash and
// a live key's hash have no business in log retention either, and the RPC form also makes
// "mark used" / "stamp last-used" one atomic statement with the read.
//
// The service key never meets the browser: this module is under api/ and the key it reads has
// no VITE_ fallback (the same reasoning adminAuth.ts records).

import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isUuid } from './me/deliveryReceipt.js';
import type { GraphicDocBase, GraphicOrigin } from '../../src/model/graphicDoc.js';
import type { SpxTemplate } from '../../src/model/types.js';
import type { DeliveredCueRow, DeliveredPoolEntry, DeliveredShow } from '../../src/model/productionDelivery.js';

export interface AgentKeyRow {
  id: string;
  userId: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface NewAuthCode {
  codeHash: string;
  userId: string;
  name: string;
  scopes: string[];
  challenge: string;
  expiresAt: string;
}

export interface ConsumedCode {
  userId: string;
  name: string;
  scopes: string[];
  challenge: string;
}

export interface NewAgentKey {
  userId: string;
  name: string;
  keyHash: string;
  prefix: string;
  scopes: string[];
}

export interface ResolvedKey {
  id: string;
  userId: string;
  scopes: string[];
}

export interface AgentAccessStore {
  /** Write a one-time auth code row (hashed, bound to a PKCE challenge, with an expiry). */
  createCode(row: NewAuthCode): Promise<void>;
  /** Consume a code ATOMICALLY: returns its binding once, null for unknown / expired / used. */
  consumeCode(codeHash: string): Promise<ConsumedCode | null>;
  /** Opportunistic hygiene: drop codes whose expiry is older than `before` (ISO). Best effort. */
  purgeExpiredCodes(before: string): Promise<void>;
  /** Mint a key row. The plaintext never reaches this layer - only its hash and prefix. */
  createKey(row: NewAgentKey): Promise<AgentKeyRow>;
  /** A presented key's principal (and the last-used stamp), null for unknown / revoked. */
  resolveKey(keyHash: string): Promise<ResolvedKey | null>;
  /** One key row by id - for an agent key describing ITSELF (`noacg whoami`). */
  keyById(id: string): Promise<AgentKeyRow | null>;
  /** The user's live keys (revoked rows excluded), newest first. */
  listKeys(userId: string): Promise<AgentKeyRow[]>;
  /** Revoke one key the user owns. False when no live row matched. */
  revokeKey(userId: string, id: string): Promise<boolean>;
  /** INSERT a library record for the user - never an upsert (docs/AGENT_SAVE.md). */
  insertGraphic(userId: string, doc: GraphicDocBase): Promise<void>;
  /** How many packages are WAITING for the user to install (docs/AGENT_SAVE.md §7). */
  countWaitingPackages(userId: string): Promise<number>;
  /** INSERT a waiting package for the user; the server mints and returns its id. */
  insertPackage(userId: string, row: NewWaitingPackage): Promise<string>;
  /** Send a pack for review to Community packs as the user, through the database's one submit
   *  gate (`community_pack_submit_for`, migration 0087). Returns the submission's id; a refusal
   *  of that gate throws a `CommunityPackRefusal` carrying its sentence. */
  submitCommunityPack(userId: string, row: NewCommunityPack): Promise<string>;
  /** The account a user id is: its id and sign-in email, for the receipts and `whoami`. The email
   *  is null when the account has none (or the lookup found no user). */
  accountOf(userId: string): Promise<AccountIdentity>;
  /** Record what a write delivered (migration 0092). Called after the resource INSERT. */
  recordDelivery(row: NewDelivery): Promise<void>;
  /** The receipts of one operation or one resource, as `id` names either - the user's own, and
   *  only those `keyId` wrote when it is given (an agent key reads back nothing else). */
  findDeliveries(userId: string, id: string, keyId: string | null): Promise<DeliveryRow[]>;
  /** Whether a delivered resource is still there: the library record or the production a set
   *  delivered not deleted, or the package still waiting. */
  resourcePresent(userId: string, kind: DeliveryKind | 'production', id: string): Promise<boolean>;
  /** Whether the production Install made has been deleted since: its synced record is a tombstone.
   *  A production not yet synced (local-first) is not deleted - it is simply not up yet. */
  productionDeleted(userId: string, productionId: string): Promise<boolean>;
  /** Install (with the production it made) or dismiss (`productionId` null) a waiting package: its
   *  row goes and its receipt records the outcome, in one statement. False when the user had no
   *  such package waiting. */
  settlePackage(userId: string, packageId: string, productionId: string | null): Promise<boolean>;
  /** Deliver a set of library records as ONE operation (migration 0093, `agent_deliver_graphics`):
   *  the claim, every record and every receipt commit together or not at all. The same operation
   *  with the same payload hash and writer replays the first call's ids; anything else under that
   *  operation is a conflict and writes nothing. With a `production` (migration 0094,
   *  `agent_deliver_production`) the production record joins the same transaction, and every
   *  graphic's receipt names it. */
  deliverGraphicSet(set: NewGraphicSet): Promise<GraphicSetOutcome>;
  /** Whether the account allows NoaCG to use its data to improve NoaCG (migration 0157): its newest
   *  change, off with none, and off where the database cannot answer. */
  improvementConsentOn(userId: string): Promise<boolean>;
  /** Keep the brief of a delivery that just committed as one review item (migration 0158). The
   *  database drops it unless the account's setting is on, and keeps one per operation; true only
   *  when an item was kept. */
  recordReviewItem(row: NewReviewItem): Promise<boolean>;
  /** The caller's productions a delivery's `--production` may name: their own live personal
   *  productions whose id is `nameOrId` or whose name is it (trimmed, ignoring case), with each
   *  record, and the team productions that match the same way (any team's by id, their own teams'
   *  by name), each saying whether the caller is in its team. A personal row whose id is a team
   *  production's is that team production (moved, its personal row not yet synced away). */
  findProductions(userId: string, nameOrId: string): Promise<ProductionMatches>;
  /** One live personal production of the caller's, with its record; null when there is none. */
  readProduction(userId: string, id: string): Promise<StoredProduction | null>;
  /** The caller's own live library graphics among `ids`: what a delivery's plan reads of each
   *  (src/model/deliveryPlan.ts). The design is read only for those `wants` picks, since a
   *  record's files may be large. */
  libraryRecords(userId: string, ids: string[], wants: (record: Omit<LibraryRecordFacts, 'template'>) => boolean): Promise<LibraryRecordFacts[]>;
  /** The caller's own live productions that hold a library graphic, each with the design of its
   *  copies: the ones `replaceGraphic` writes. */
  productionsHolding(userId: string, graphicId: string): Promise<Array<{ id: string; name: string; copies: unknown[]; stamp: unknown }>>;
  /** Has this operation of the caller's landed? A claim commits with what it wrote. */
  operationClaimed(userId: string, operationId: string): Promise<boolean>;
  /** Deliver a set INTO an existing production (migration 0144, `agent_deliver_into_production`):
   *  the set as `deliverGraphicSet` delivers it, and the pool entries and cues appended to the
   *  stored record in the same transaction, over the `updatedAt` the caller read. `into` null only
   *  replays an earlier delivery of the operation (an add or a 0094 production). Throws
   *  `ProductionMoved` when the record changed since that read, and `ProductionMissing` when it is
   *  not the caller's live personal production. */
  deliverIntoProduction(set: NewGraphicSet & { into: ProductionInsert | null }): Promise<GraphicSetOutcome>;
  /** One team production, with its record and its compare-and-swap token, when the caller is in
   *  its team; null otherwise. */
  readTeamProduction(userId: string, id: string): Promise<StoredTeamProduction | null>;
  /** Deliver a set INTO a team production (migration 0146, `agent_deliver_into_team_production`):
   *  as `deliverIntoProduction`, the record written through the team's compare-and-swap with the
   *  caller as its author, over the token (`expected`) the caller read. Throws `ProductionMoved`
   *  when the token moved, `ProductionMissing` when the record is gone, `NotTeamMember` when the
   *  caller is not in its team (or may not save), and `TeamRecordUnwritable` for a record the
   *  database cannot add to (a form it does not know, or a split record while its designs are
   *  off). A split record (0126) takes the add too: migration 0147 stores each new design apart. */
  deliverIntoTeamProduction(set: NewGraphicSet & { into: ProductionInsert }): Promise<GraphicSetOutcome>;
  /** Save a NEW VERSION of one of the caller's library graphics (migration 0145,
   *  `agent_replace_graphic`): its design replaced in place, and the copies of it in the caller's own
   *  productions brought to that design, in one transaction under the operation's claim. Throws
   *  `GraphicMissing` (not the caller's live library graphic), `GraphicLocked` (from a community
   *  pack) or `GraphicTypeChanged`; a database without 0145 throws `SetDoorUnavailable`. With `seen`
   *  (migration 0203, `agent_replace_graphic_seen`) it is written only over those records, compared
   *  once their rows are locked, and throws `GraphicMoved` with nothing written otherwise. */
  replaceGraphic(replace: GraphicReplace): Promise<GraphicReplaceOutcome>;
}

/** A new version of a library graphic, as the API built it. */
export interface GraphicReplace {
  userId: string;
  keyId: string | null;
  operationId: string;
  payloadHash: string;
  graphicId: string;
  design: { template: SpxTemplate; baseline?: SpxTemplate; origin?: GraphicOrigin | null };
  /** The API's clock; the stored stamp moves past it when a clock ran ahead. */
  at: string;
  seen?: ReplaceSeen;
}

/** The stored `updatedAt` of each record an unedited update looked at, as stored (null for none). */
export interface ReplaceSeen {
  graphic: unknown;
  productions: Record<string, unknown>;
}

export interface GraphicReplaceOutcome {
  outcome: 'replaced' | 'replayed' | 'conflict';
  /** The library record's name, which it keeps (absent on a conflict). */
  name?: string;
  /** The record's stamp now (absent on a conflict). */
  updatedAt?: string;
  /** The caller's productions whose copies hold the new version. */
  productions: Array<{ id: string; name: string }>;
  /** Fields the stored version had and the new one lacks (a new version only): cue values for them
   *  stay but no longer show. */
  dropped?: string[];
}

/** Not the caller's live library graphic. */
export class GraphicMissing extends Error {}
/** Installed from a community pack: its design is locked (community-packs D7). */
export class GraphicLocked extends Error {}
/** A record changed since it was looked at, or another production took the graphic: look again. */
export class GraphicMoved extends Error {}
/** The new version is another type of graphic. */
export class GraphicTypeChanged extends Error {}

/** A library graphic, as much of it as a delivery's plan reads. */
export interface LibraryRecordFacts {
  id: string;
  name: string;
  type: string;
  origin: GraphicOrigin | null;
  createdAt: string;
  updatedAt: string;
  /** `updatedAt` as stored, read no later than the design: what a write over this look compares. */
  stamp: unknown;
  /** Its design, only when it was asked for. */
  template?: SpxTemplate;
}

/** A personal production the caller owns, as stored. */
export interface StoredProduction {
  id: string;
  name: string;
  body: Record<string, unknown>;
}

export interface ProductionMatches {
  personal: StoredProduction[];
  team: Array<{ id: string; name: string; member: boolean }>;
}

/** A team production the caller is in the team of, as stored. */
export interface StoredTeamProduction extends StoredProduction {
  teamId: string;
  /** The row's compare-and-swap token (`updated_at`), as the database answered it. */
  token: string;
}

/** What an add appends to a stored production, and the stamps it builds over and writes. */
export interface ProductionInsert {
  id: string;
  /** The stored `updatedAt` this was built against, as stored (null when the record has none). */
  expected: unknown;
  updatedAt: string;
  graphics: DeliveredPoolEntry[];
  cues: DeliveredCueRow[];
  first: boolean;
}

/** The production changed between the read and the write: read it again and rebuild. */
export class ProductionMoved extends Error {}
/** Not the caller's live personal production (gone, a team's, or never theirs). */
export class ProductionMissing extends Error {}
/** The caller is not in the team that holds the production, or may not save there. */
export class NotTeamMember extends Error {}
/** A team record the database cannot add to (NC422): a form it does not know, or a split record
 *  (0126) while its designs are off. The studio's own save can still write it. */
export class TeamRecordUnwritable extends Error {}

/** A set of library records, ids already minted, in the order they were sent. */
export interface NewGraphicSet {
  userId: string;
  keyId: string | null;
  operationId: string;
  /** sha256 hex of the payload minus server-minted ids and timestamps (graphicSets.ts). */
  payloadHash: string;
  docs: GraphicDocBase[];
  /** The production the same delivery makes of them, id minted by the API (productionDelivery.ts). */
  production?: { id: string; name: string; body: DeliveredShow };
}

export interface GraphicSetOutcome {
  outcome: 'created' | 'replayed' | 'conflict';
  /** The library ids in the order the set was sent; empty on a conflict. */
  ids: string[];
  /** The production the delivery made, when it asked for one (a replay answers the first one's). */
  productionId?: string | null;
  /** The delivery added to an existing production rather than making one. */
  added?: boolean;
}

/** Which account a credential acts for. */
export interface AccountIdentity {
  id: string;
  email: string | null;
}

export type DeliveryKind = 'graphic' | 'package';
/** What the server RECORDED; the readback derives the current state from it (deliveryReceipt.ts). */
export type RecordedDeliveryState = 'saved' | 'pending_install' | 'installed' | 'dismissed';

export interface NewReviewItem {
  userId: string;
  operationId: string;
  documentIds: string[];
  /** 1 to MAX_BRIEF_CHARS characters, already shortened by the caller. */
  brief: string;
}

/** The longest brief kept (0158's check). */
export const MAX_BRIEF_CHARS = 2000;

export interface NewDelivery {
  operationId: string;
  userId: string;
  keyId: string | null;
  kind: DeliveryKind;
  resourceId: string;
  state: RecordedDeliveryState;
}

export interface DeliveryRow extends NewDelivery {
  productionId: string | null;
  /** The item's place in its set (0093); null for a single save. */
  position?: number | null;
  /** The set was added to an existing production (0144), rather than making `productionId`. */
  productionAdded?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A pack an agent shares for review: its words and the `noacg-pack` file, with no cues. */
export interface NewCommunityPack {
  name: string;
  description: string;
  /** The name the pack is shown under, chosen by the user (spec D15). */
  author: string;
  pack: unknown;
}

/** The database has no set function yet (0093 not applied): the set door answers as absent. */
export class SetDoorUnavailable extends Error {}

/** How `--production` compares names: trimmed, inner spaces collapsed, ignoring case. */
export function productionKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The design of each copy of `graphicId` in a production's pool. */
const copiesOf = (pool: unknown, graphicId: string): unknown[] =>
  (Array.isArray(pool) ? pool : []).flatMap((g: { graphicId?: unknown; template?: unknown } | null) => (g?.graphicId === graphicId ? [g.template] : []));

const structuredCopy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** The submit gate said no: the sentence is the database's own, written for the maker. */
export class CommunityPackRefusal extends Error {}

/** A graphics package waiting on the user's Productions page for Install. */
export interface NewWaitingPackage {
  name: string;
  description: string;
  graphicCount: number;
  /** Provenance, never proof - the tool that uploaded it: `noacg-cli` with its version, or
   *  `noacg-connector` with the chat client's OAuth client id and the grant it came through
   *  (docs/REMOTE_MCP_PLAN.md key decision 8). */
  origin: { tool: string; version?: string; client?: string; grant?: string };
  /** The pack file itself (`noacg-pack` v1), already narrowed by packageSaveShape. */
  body: unknown;
}

// ── configuration ─────────────────────────────────────────────────────────────────────────

function serviceUrl(): string {
  return (process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? '').trim();
}

function serviceKey(): string {
  return (process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
}

/** True when this deployment can mint and honour agent keys at all. An offline or self-hosted
 *  instance with no Supabase configuration has no library to save into, and the routes answer
 *  with an honest "no account backend here" rather than a half-working flow. */
export function agentAccessConfigured(): boolean {
  return Boolean(serviceUrl() && serviceKey());
}

// ── the Supabase implementation ───────────────────────────────────────────────────────────

let cached: SupabaseClient | null = null;

/** The server's one service-role client (also the connector grant store's). */
/** One add INTO a production (0144 personal, 0146 team): the set and the record in one call. A
 *  PGRST202 is a database the function has not reached yet; nothing was written. */
async function deliverIntoRpc(fn: 'agent_deliver_into_production' | 'agent_deliver_into_team_production', set: NewGraphicSet, into: unknown): Promise<GraphicSetOutcome> {
  const { data, error } = await (await serviceRoleDb()).rpc(fn, {
    p_user_id: set.userId,
    p_key_id: set.keyId,
    p_operation_id: set.operationId,
    p_payload_hash: set.payloadHash,
    p_graphics: set.docs.map((doc) => ({ id: doc.id, name: doc.name, body: doc })),
    p_production: into,
  });
  if (error) {
    if (error.code === 'PGRST202') throw new SetDoorUnavailable(error.message);
    if (error.code === 'NC409') throw new ProductionMoved(error.message);
    if (error.code === 'NC404') throw new ProductionMissing(error.message);
    if (error.code === 'NC403') throw new NotTeamMember(error.message);
    if (error.code === 'NC422') throw new TeamRecordUnwritable(error.message);
    throw new Error(error.message);
  }
  const answer = (data ?? {}) as { outcome?: string; ids?: unknown; production?: unknown; added?: unknown };
  if (answer.outcome !== 'created' && answer.outcome !== 'replayed' && answer.outcome !== 'conflict') {
    throw new Error(`${fn} answered ${JSON.stringify(data)}`);
  }
  return {
    outcome: answer.outcome,
    ids: Array.isArray(answer.ids) ? answer.ids.map(String) : [],
    productionId: typeof answer.production === 'string' ? answer.production : null,
    added: answer.added === true,
  };
}

export async function serviceRoleDb(): Promise<SupabaseClient> {
  if (cached) return cached;
  const url = serviceUrl();
  const key = serviceKey();
  if (!url || !key) throw new Error('agent access: SUPABASE_URL + SUPABASE_SECRET_KEY required');
  const { createClient } = await import('@supabase/supabase-js');
  cached = createClient(url, key, { auth: { persistSession: false } });
  return cached;
}

/** Test seam: drop the memoized client so a test can change the environment. */
export function resetAgentAccessDb(): void {
  cached = null;
}

interface KeyRowDb {
  id: string;
  user_id: string;
  name: string;
  prefix: string;
  scopes: string[] | null;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

function toKeyRow(row: KeyRowDb): AgentKeyRow {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name ?? '',
    prefix: row.prefix,
    scopes: Array.isArray(row.scopes) ? row.scopes : [],
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  };
}

const KEY_COLUMNS = 'id, user_id, name, prefix, scopes, created_at, last_used_at, revoked_at';

interface DeliveryRowDb {
  operation_id: string;
  user_id: string;
  key_id: string | null;
  kind: DeliveryKind;
  resource_id: string;
  state: RecordedDeliveryState;
  production_id: string | null;
  position?: number | null;
  production_added?: boolean | null;
  created_at: string;
  updated_at: string;
}

// Every column, not a list: `position` arrived in 0093, and a readback that named it would fail on
// a database the migration has not reached yet.
const DELIVERY_COLUMNS = '*';

/** A set's rows share one timestamp (one transaction); their `position` orders them. */
function byDeliveryOrder(a: DeliveryRow, b: DeliveryRow): number {
  return a.createdAt.localeCompare(b.createdAt) || (a.position ?? 0) - (b.position ?? 0);
}

function toDeliveryRow(row: DeliveryRowDb): DeliveryRow {
  return {
    operationId: row.operation_id,
    userId: row.user_id,
    keyId: row.key_id,
    kind: row.kind,
    resourceId: row.resource_id,
    state: row.state,
    productionId: row.production_id,
    position: row.position ?? null,
    ...(row.production_added ? { productionAdded: true } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function supabaseAgentAccessStore(): AgentAccessStore {
  return {
    async createCode(row) {
      const { error } = await (await serviceRoleDb()).from('agent_auth_codes').insert({
        code_hash: row.codeHash,
        user_id: row.userId,
        name: row.name,
        scopes: row.scopes,
        challenge: row.challenge,
        expires_at: row.expiresAt,
      });
      if (error) throw new Error(error.message);
    },
    async consumeCode(codeHash) {
      const { data, error } = await (await serviceRoleDb()).rpc('agent_code_consume', { p_code_hash: codeHash });
      if (error) throw new Error(error.message);
      const row = (Array.isArray(data) ? data[0] : data) as
        | { user_id: string; name: string; scopes: string[] | null; challenge: string }
        | undefined;
      if (!row) return null;
      return { userId: row.user_id, name: row.name ?? '', scopes: row.scopes ?? [], challenge: row.challenge };
    },
    async purgeExpiredCodes(before) {
      // Best effort: hygiene must never fail a begin.
      try {
        await (await serviceRoleDb()).from('agent_auth_codes').delete().lt('expires_at', before);
      } catch {
        /* ignore */
      }
    },
    async createKey(row) {
      const { data, error } = await (await serviceRoleDb())
        .from('agent_keys')
        .insert({ user_id: row.userId, name: row.name, key_hash: row.keyHash, prefix: row.prefix, scopes: row.scopes })
        .select(KEY_COLUMNS)
        .single();
      if (error) throw new Error(error.message);
      return toKeyRow(data as KeyRowDb);
    },
    async resolveKey(keyHash) {
      const { data, error } = await (await serviceRoleDb()).rpc('agent_key_resolve', { p_key_hash: keyHash });
      if (error) throw new Error(error.message);
      const row = (Array.isArray(data) ? data[0] : data) as { id: string; user_id: string; scopes: string[] | null } | undefined;
      if (!row) return null;
      return { id: row.id, userId: row.user_id, scopes: row.scopes ?? [] };
    },
    async keyById(id) {
      const { data, error } = await (await serviceRoleDb()).from('agent_keys').select(KEY_COLUMNS).eq('id', id).maybeSingle();
      if (error) throw new Error(error.message);
      return data ? toKeyRow(data as KeyRowDb) : null;
    },
    async listKeys(userId) {
      const { data, error } = await (await serviceRoleDb())
        .from('agent_keys')
        .select(KEY_COLUMNS)
        .eq('user_id', userId)
        .is('revoked_at', null)
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return ((data ?? []) as KeyRowDb[]).map(toKeyRow);
    },
    async revokeKey(userId, id) {
      const { data, error } = await (await serviceRoleDb())
        .from('agent_keys')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', id)
        .eq('user_id', userId)
        .is('revoked_at', null)
        .select('id');
      if (error) throw new Error(error.message);
      return Array.isArray(data) && data.length > 0;
    },
    async insertGraphic(userId, doc) {
      // INSERT, never upsert: a service-role upsert keyed on a client-chosen id could overwrite
      // another user's row, and the sync engine's LWW reads body.updatedAt - so the id is the
      // server's own (newGraphicDoc minted it) and a collision is an error, not a merge.
      const { error } = await (await serviceRoleDb()).from('documents').insert({
        id: doc.id,
        user_id: userId,
        kind: 'graphic',
        name: doc.name,
        body: doc,
        deleted: false,
      });
      if (error) throw new Error(error.message);
    },
    async countWaitingPackages(userId) {
      const { count, error } = await (await serviceRoleDb())
        .from('agent_packages')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId);
      if (error) throw new Error(error.message);
      return count ?? 0;
    },
    async submitCommunityPack(userId, row) {
      const { data, error } = await (await serviceRoleDb()).rpc('community_pack_submit_for', {
        p_uid: userId,
        p_name: row.name,
        p_description: row.description,
        p_author: row.author,
        p_pack: row.pack,
      });
      // P0001 is a `raise exception` inside the gate: a refusal meant for the maker, not a fault.
      if (error) throw error.code === 'P0001' ? new CommunityPackRefusal(error.message) : new Error(error.message);
      return String(data);
    },
    async accountOf(userId) {
      const { data, error } = await (await serviceRoleDb()).auth.admin.getUserById(userId);
      if (error) throw new Error(error.message);
      return { id: userId, email: data.user?.email ?? null };
    },
    async recordDelivery(row) {
      const { error } = await (await serviceRoleDb()).from('agent_deliveries').insert({
        operation_id: row.operationId,
        user_id: row.userId,
        key_id: row.keyId,
        kind: row.kind,
        resource_id: row.resourceId,
        state: row.state,
      });
      if (error) throw new Error(error.message);
    },
    async findDeliveries(userId, id, keyId) {
      // `id` is a uuid by the time it gets here (deliveries.ts refuses anything else), so it cannot
      // carry PostgREST filter syntax into the `or`.
      let query = (await serviceRoleDb())
        .from('agent_deliveries')
        .select(DELIVERY_COLUMNS)
        .eq('user_id', userId)
        .or(`operation_id.eq.${id},resource_id.eq.${id},production_id.eq.${id}`);
      if (keyId !== null) query = query.eq('key_id', keyId);
      // Newest first under the cap, so a production with many deliveries keeps its latest; an
      // operation (at most one set) fits whole either way. Answered oldest first below.
      const { data, error } = await query.order('created_at', { ascending: false }).limit(100);
      if (error) throw new Error(error.message);
      return ((data ?? []) as DeliveryRowDb[]).map(toDeliveryRow).sort(byDeliveryOrder);
    },
    async resourcePresent(userId, kind, id) {
      const db = await serviceRoleDb();
      const { data, error } =
        kind === 'package'
          ? await db.from('agent_packages').select('id').eq('id', id).eq('user_id', userId).maybeSingle()
          : await db.from('documents').select('id').eq('id', id).eq('user_id', userId).eq('kind', kind === 'graphic' ? 'graphic' : 'show').eq('deleted', false).maybeSingle();
      if (error) throw new Error(error.message);
      // A production a set was added to may be a team's: there while the caller is in its team.
      if (!data && kind === 'production') return (await this.readTeamProduction(userId, id)) !== null;
      return Boolean(data);
    },
    async productionDeleted(userId, productionId) {
      const { data, error } = await (await serviceRoleDb())
        .from('documents')
        .select('id')
        .eq('id', productionId)
        .eq('user_id', userId)
        .eq('kind', 'show')
        .eq('deleted', true)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return Boolean(data);
    },
    async settlePackage(userId, packageId, productionId) {
      const { data, error } = await (await serviceRoleDb()).rpc('agent_package_settle', {
        p_user_id: userId,
        p_package_id: packageId,
        p_production_id: productionId,
      });
      if (error) throw new Error(error.message);
      return data === true;
    },
    async improvementConsentOn(userId) {
      const { data, error } = await (await serviceRoleDb()).rpc('improvement_consent_on', { p_user: userId });
      // Before 0157 there is no setting, so nobody has it on.
      if (error) return false;
      return data === true;
    },
    async recordReviewItem(row) {
      const { data, error } = await (await serviceRoleDb())
        .from('agent_review_items')
        .insert({ user_id: row.userId, operation_id: row.operationId, document_ids: row.documentIds, brief: row.brief })
        .select('id');
      // A second item for the operation is the first one already kept; anything else (0158 not yet
      // applied included) keeps nothing.
      if (error) {
        if (error.code === '23505') return false;
        throw new Error(error.message);
      }
      return (data ?? []).length > 0;
    },
    async deliverGraphicSet(set) {
      // One RPC is one transaction: the claim, the records, the production and the receipts commit
      // together. A library-only set keeps the function it always had (0093).
      const args = {
        p_user_id: set.userId,
        p_key_id: set.keyId,
        p_operation_id: set.operationId,
        p_payload_hash: set.payloadHash,
        p_graphics: set.docs.map((doc) => ({ id: doc.id, name: doc.name, body: doc })),
      };
      const fn = set.production ? 'agent_deliver_production' : 'agent_deliver_graphics';
      const { data, error } = await (await serviceRoleDb()).rpc(fn, set.production ? { ...args, p_production: set.production } : args);
      // PGRST202: no such function - a database 0093 (or, for a production, 0094) has not reached
      // yet. Nothing was written.
      if (error) throw error.code === 'PGRST202' ? new SetDoorUnavailable(error.message) : new Error(error.message);
      const answer = (data ?? {}) as { outcome?: string; ids?: unknown; production?: unknown };
      if (answer.outcome !== 'created' && answer.outcome !== 'replayed' && answer.outcome !== 'conflict') {
        throw new Error(`${fn} answered ${JSON.stringify(data)}`);
      }
      return {
        outcome: answer.outcome,
        ids: Array.isArray(answer.ids) ? answer.ids.map(String) : [],
        ...(set.production ? { productionId: typeof answer.production === 'string' ? answer.production : null } : {}),
      };
    },
    async findProductions(userId, nameOrId) {
      const db = await serviceRoleDb();
      const id = nameOrId.trim().toLowerCase();
      const wanted = productionKey(nameOrId);
      const matches = (r: { id: string; name: string | null }) => r.id === id || productionKey(r.name ?? '') === wanted;
      // Names only (the `name` column, never the body), then the matches' records: an account holds
      // tens of productions, not thousands, and a match is chosen by the rule in one place.
      const { data, error } = await db.from('documents').select('id, name').eq('user_id', userId).eq('kind', 'show').eq('deleted', false).limit(2000);
      if (error) throw new Error(error.message);
      const named = ((data ?? []) as Array<{ id: string; name: string | null }>).filter(matches).map((r) => r.id);
      // The id is looked up in every team, not only the caller's: a production moved to a team keeps
      // its id, and its personal row stays live until a device syncs the move (an add would revive it).
      const [byId, teams] = await Promise.all([
        isUuid(id) ? db.from('team_productions').select('id, team_id, name:doc->>name').eq('id', id) : Promise.resolve({ data: [], error: null }),
        db.from('team_members').select('team_id').eq('user_id', userId),
      ]);
      if (byId.error) throw new Error(byId.error.message);
      if (teams.error) throw new Error(teams.error.message);
      const teamIds = ((teams.data ?? []) as Array<{ team_id: string }>).map((t) => t.team_id);
      const own = teamIds.length ? await db.from('team_productions').select('id, team_id, name:doc->>name').in('team_id', teamIds).limit(2000) : { data: [], error: null };
      if (own.error) throw new Error(own.error.message);
      const team = new Map<string, { id: string; name: string; member: boolean }>();
      for (const r of [...(byId.data ?? []), ...(own.data ?? [])] as Array<{ id: string; team_id: string; name: string | null }>) {
        if (matches(r)) team.set(r.id, { id: r.id, name: r.name ?? '', member: teamIds.includes(r.team_id) });
      }
      // A personal row of a production now in a team is that team match (when there is one; a row
      // whose team the caller has left stays a personal match, which the add then refuses as gone).
      const ids = named.filter((n) => !team.has(n));
      // Several matches are named by id alone; only a single match is read whole.
      const one = ids.length === 1 ? await this.readProduction(userId, ids[0]) : null;
      const personal: StoredProduction[] = ids.length === 1 ? [one ?? { id: ids[0], name: '', body: {} }] : ids.map((id) => ({ id, name: '', body: {} }));
      return { personal, team: [...team.values()] };
    },
    async readProduction(userId, id) {
      const { data, error } = await (await serviceRoleDb())
        .from('documents')
        .select('id, name, body')
        .eq('id', id)
        .eq('user_id', userId)
        .eq('kind', 'show')
        .eq('deleted', false)
        .maybeSingle();
      if (error) throw new Error(error.message);
      const row = data as { id: string; name: string | null; body: unknown } | null;
      if (!row || !row.body || typeof row.body !== 'object' || Array.isArray(row.body)) return null;
      return { id: row.id, name: row.name ?? '', body: row.body as Record<string, unknown> };
    },
    async productionsHolding(userId, graphicId) {
      const db = await serviceRoleDb();
      const { data, error } = await db
        .from('documents').select('id, name, graphics:body->graphics, stamp:body->updatedAt').eq('user_id', userId).eq('kind', 'show').eq('deleted', false)
        .filter('body->graphics', 'cs', JSON.stringify([{ graphicId }]));
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as unknown as Array<{ id: string; name: string | null; graphics: unknown; stamp: unknown }>;
      if (rows.length === 0) return [];
      // The personal row a production leaves behind when it moves to a team is not written either.
      const moved = await db.from('team_productions').select('id').in('id', rows.map((r) => r.id));
      if (moved.error) throw new Error(moved.error.message);
      const inTeam = new Set(((moved.data ?? []) as Array<{ id: string }>).map((r) => r.id));
      return rows.filter((r) => !inTeam.has(r.id)).map((r) => ({ id: r.id, name: r.name ?? '', copies: copiesOf(r.graphics, graphicId), stamp: r.stamp ?? null }));
    },
    async operationClaimed(userId, operationId) {
      const { data, error } = await (await serviceRoleDb()).from('agent_operations').select('operation_id').eq('user_id', userId).eq('operation_id', operationId).maybeSingle();
      if (error) throw new Error(error.message);
      return data !== null;
    },
    async libraryRecords(userId, ids, wants) {
      const db = await serviceRoleDb();
      const live = (columns: string, some: string[]) => db.from('documents').select(columns).eq('user_id', userId).eq('kind', 'graphic').eq('deleted', false).in('id', some);
      const uuids = ids.filter((id) => isUuid(id));
      const records: LibraryRecordFacts[] = [];
      // In parts: the ids travel in the request's address, which has a length limit.
      for (let i = 0; i < uuids.length; i += 100) {
        const { data, error } = await live('id, name, type:body->>type, origin:body->origin, createdAt:body->>createdAt, updatedAt:body->>updatedAt, stamp:body->updatedAt', uuids.slice(i, i + 100));
        if (error) throw new Error(error.message);
        for (const r of (data ?? []) as unknown as Array<Record<keyof Omit<LibraryRecordFacts, 'template'>, unknown>>) {
          records.push({
            id: String(r.id),
            name: String(r.name ?? ''),
            type: String(r.type ?? ''),
            origin: r.origin && typeof r.origin === 'object' ? (r.origin as GraphicOrigin) : null,
            createdAt: String(r.createdAt ?? ''),
            updatedAt: String(r.updatedAt ?? ''),
            stamp: r.stamp ?? null,
          });
        }
      }
      for (const record of records.filter(wants)) {
        const { data, error } = await live('template:body->template', [record.id]).maybeSingle();
        if (error) throw new Error(error.message);
        const template = (data as { template?: unknown } | null)?.template;
        if (template && typeof template === 'object') record.template = template as SpxTemplate;
      }
      return records;
    },
    async deliverIntoProduction(set) {
      return deliverIntoRpc('agent_deliver_into_production', set, set.into ?? {});
    },
    async readTeamProduction(userId, id) {
      if (!isUuid(id)) return null;
      const db = await serviceRoleDb();
      const { data, error } = await db.from('team_productions').select('id, team_id, doc, updated_at').eq('id', id).maybeSingle();
      if (error) throw new Error(error.message);
      const row = data as { id: string; team_id: string; doc: unknown; updated_at: string } | null;
      if (!row || !row.doc || typeof row.doc !== 'object' || Array.isArray(row.doc)) return null;
      const member = await db.from('team_members').select('team_id').eq('team_id', row.team_id).eq('user_id', userId).maybeSingle();
      if (member.error) throw new Error(member.error.message);
      if (!member.data) return null;
      const body = row.doc as Record<string, unknown>;
      // The token stays the text the database answered: a Date would drop its microseconds.
      return { id: row.id, teamId: row.team_id, name: typeof body.name === 'string' ? body.name : '', body, token: row.updated_at };
    },
    async deliverIntoTeamProduction(set) {
      return deliverIntoRpc('agent_deliver_into_team_production', set, set.into);
    },
    async replaceGraphic(r) {
      const db = await serviceRoleDb();
      const sent = {
        p_user_id: r.userId,
        p_key_id: r.keyId,
        p_operation_id: r.operationId,
        p_payload_hash: r.payloadHash,
        p_graphic_id: r.graphicId,
        p_design: r.design,
        p_at: r.at,
      };
      // Migration 0206 also keeps the version written over. Deployed before it is applied: saved as before it.
      let { data, error } = await db.rpc('agent_replace_graphic_kept', { ...sent, p_seen: r.seen ?? null });
      if (error?.code === 'PGRST202') {
        console.warn('[agent-replace] agent_replace_graphic_kept is not there yet: the version before is not kept', error.message);
        ({ data, error } = r.seen ? await db.rpc('agent_replace_graphic_seen', { ...sent, p_seen: r.seen }) : await db.rpc('agent_replace_graphic', sent));
      }
      if (r.seen && error?.code === 'PGRST202') {
        // Deployed before migration 0203 is applied: written as before it, without the comparison.
        console.warn('[agent-replace] agent_replace_graphic_seen is not there yet: written without comparing', error.message);
        ({ data, error } = await db.rpc('agent_replace_graphic', sent));
      }
      if (error) {
        // PGRST202: a database 0145 has not reached yet. Nothing was written.
        if (error.code === 'PGRST202') throw new SetDoorUnavailable(error.message);
        if (error.code === 'NC404') throw new GraphicMissing(error.message);
        if (error.code === 'NC409') throw new GraphicMoved(error.message);
        if (error.code === 'NC423') throw new GraphicLocked(error.message);
        if (error.code === 'NC422') throw new GraphicTypeChanged(error.message);
        throw new Error(error.message);
      }
      const answer = (data ?? {}) as { outcome?: string; name?: unknown; updatedAt?: unknown; productions?: unknown; dropped?: unknown };
      if (answer.outcome !== 'replaced' && answer.outcome !== 'replayed' && answer.outcome !== 'conflict') {
        throw new Error(`agent_replace_graphic answered ${JSON.stringify(data)}`);
      }
      const productions = Array.isArray(answer.productions)
        ? answer.productions.map((p) => ({ id: String((p as { id?: unknown }).id), name: String((p as { name?: unknown }).name ?? '') }))
        : [];
      return {
        outcome: answer.outcome,
        ...(typeof answer.name === 'string' ? { name: answer.name } : {}),
        ...(typeof answer.updatedAt === 'string' ? { updatedAt: answer.updatedAt } : {}),
        productions,
        ...(Array.isArray(answer.dropped) ? { dropped: answer.dropped.map(String) } : {}),
      };
    },
    async insertPackage(userId, row) {
      // INSERT, never upsert, and the id is the database's own - the same rule as insertGraphic.
      const { data, error } = await (await serviceRoleDb())
        .from('agent_packages')
        .insert({
          user_id: userId,
          name: row.name,
          description: row.description,
          graphic_count: row.graphicCount,
          origin: row.origin,
          body: row.body,
        })
        .select('id')
        .single();
      if (error) throw new Error(error.message);
      return (data as { id: string }).id;
    },
  };
}

// ── an in-memory implementation (the test seam) ───────────────────────────────────────────

export interface MemoryAgentAccessStore extends AgentAccessStore {
  codes: Array<NewAuthCode & { usedAt: string | null }>;
  keys: AgentKeyRow[];
  keyHashes: Map<string, string>;
  graphics: Array<{ userId: string; doc: GraphicDocBase }>;
  packages: Array<NewWaitingPackage & { id: string; userId: string }>;
  communityPacks: Array<NewCommunityPack & { id: string; userId: string }>;
  deliveries: DeliveryRow[];
  /** The sign-in email per user id; an unlisted user has none. */
  emails: Map<string, string>;
  /** Library records the user deleted since (`documents.deleted`). */
  deletedGraphics: Set<string>;
  /** Productions the user deleted since (a `show` tombstone). */
  deletedProductions: Set<string>;
  /** When set, every delivery record fails, as a missing table would. */
  failDeliveries: boolean;
  /** The set claims (0093 `agent_operations`), by `${userId}:${operationId}`. */
  operations: Map<string, { keyId: string | null; payloadHash: string }>;
  /** Failure injection: a set fails on its record at this index (0-based), as a failing INSERT
   *  would, and - like the one transaction it stands for - leaves nothing behind. */
  failSetAt: number | null;
  /** When set, the database has no set function yet (0093 not applied). */
  noSetFunction: boolean;
  /** Productions a set delivered (0094), as their `show` documents. */
  productions: Array<{ userId: string; id: string; name: string; body: DeliveredShow }>;
  /** Each account's improve-NoaCG setting (0157); an unlisted account has it off. */
  consent: Map<string, boolean>;
  /** The review items kept (0158), dropped as the database drops them. */
  reviewItems: NewReviewItem[];
  /** When set, the database has no production function yet (0094 not applied). */
  noProductionFunction: boolean;
  /** Team productions, with the accounts that are members of their team. `body` and `token` are
   *  the record and its compare-and-swap token; `split` a record that keeps its designs apart
   *  (0126), its designs in `designs` by name; `unwritable` one the database will not add to. */
  teamProductions: Array<{ id: string; name: string; members: string[]; body?: DeliveredShow; token?: string; split?: boolean; designs?: Record<string, unknown>; unwritable?: boolean; updatedBy?: string }>;
  /** Accounts suspended: the team save refuses them as it refuses an outsider. */
  suspended: Set<string>;
  /** When set, the database has no team add function yet (0146 not applied). */
  noTeamAddFunction: boolean;
  /** When set, the database has no add function yet (0144 not applied). */
  noAddFunction: boolean;
  /** When set, the database has no replace function yet (0145 not applied). */
  noReplaceFunction: boolean;
  /** Failure injection: this many adds find the record moved since it was read (a device saved in
   *  between), as 0144's compare-and-swap would; each such add writes nothing. */
  movesBeforeAdd: number;
  /** When set, the next community submit is refused with this sentence, as the gate would. */
  refuseCommunityPack: string | null;
  /** The clock the store compares expiries against - a test advances it. */
  now: () => string;
}

/** The same contract over arrays, for unit tests. Its `now` is injectable so an expiry can be
 *  walked past without sleeping. */
export function memoryAgentAccessStore(now: () => string = () => new Date().toISOString()): MemoryAgentAccessStore {
  let counter = 0;
  const nextId = (): string => {
    counter += 1;
    return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
  };
  const store: MemoryAgentAccessStore = {
    codes: [],
    keys: [],
    keyHashes: new Map(),
    graphics: [],
    packages: [],
    communityPacks: [],
    deliveries: [],
    emails: new Map(),
    deletedGraphics: new Set(),
    deletedProductions: new Set(),
    failDeliveries: false,
    operations: new Map(),
    failSetAt: null,
    noSetFunction: false,
    productions: [],
    noProductionFunction: false,
    consent: new Map(),
    reviewItems: [],
    async improvementConsentOn(userId) {
      return store.consent.get(userId) === true;
    },
    async recordReviewItem(row) {
      if (store.consent.get(row.userId) !== true) return false;
      if (store.reviewItems.some((i) => i.userId === row.userId && i.operationId === row.operationId)) return false;
      store.reviewItems.push({ ...row, documentIds: [...row.documentIds] });
      return true;
    },
    teamProductions: [],
    suspended: new Set(),
    noTeamAddFunction: false,
    noAddFunction: false,
    noReplaceFunction: false,
    movesBeforeAdd: 0,
    refuseCommunityPack: null,
    now,
    async createCode(row) {
      store.codes.push({ ...row, usedAt: null });
    },
    async consumeCode(codeHash) {
      const row = store.codes.find((c) => c.codeHash === codeHash);
      if (!row || row.usedAt !== null || Date.parse(row.expiresAt) <= Date.parse(store.now())) return null;
      row.usedAt = store.now();
      return { userId: row.userId, name: row.name, scopes: row.scopes, challenge: row.challenge };
    },
    async purgeExpiredCodes(before) {
      store.codes = store.codes.filter((c) => Date.parse(c.expiresAt) >= Date.parse(before));
    },
    async createKey(row) {
      const key: AgentKeyRow = {
        id: nextId(),
        userId: row.userId,
        name: row.name,
        prefix: row.prefix,
        scopes: [...row.scopes],
        createdAt: store.now(),
        lastUsedAt: null,
        revokedAt: null,
      };
      store.keys.push(key);
      store.keyHashes.set(row.keyHash, key.id);
      return key;
    },
    async resolveKey(keyHash) {
      const id = store.keyHashes.get(keyHash);
      const key = id ? store.keys.find((k) => k.id === id) : undefined;
      if (!key || key.revokedAt) return null;
      key.lastUsedAt = store.now();
      return { id: key.id, userId: key.userId, scopes: key.scopes };
    },
    async keyById(id) {
      return store.keys.find((k) => k.id === id) ?? null;
    },
    async listKeys(userId) {
      return store.keys.filter((k) => k.userId === userId && !k.revokedAt).slice().reverse();
    },
    async revokeKey(userId, id) {
      const key = store.keys.find((k) => k.id === id && k.userId === userId && !k.revokedAt);
      if (!key) return false;
      key.revokedAt = store.now();
      return true;
    },
    async insertGraphic(userId, doc) {
      if (store.graphics.some((g) => g.doc.id === doc.id)) throw new Error('duplicate key value violates unique constraint');
      store.graphics.push({ userId, doc });
    },
    async countWaitingPackages(userId) {
      return store.packages.filter((p) => p.userId === userId).length;
    },
    async insertPackage(userId, row) {
      const id = nextId();
      store.packages.push({ ...row, id, userId });
      return id;
    },
    async accountOf(userId) {
      return { id: userId, email: store.emails.get(userId) ?? null };
    },
    async recordDelivery(row) {
      if (store.failDeliveries) throw new Error('relation "public.agent_deliveries" does not exist');
      store.deliveries.push({ ...row, productionId: null, createdAt: store.now(), updatedAt: store.now() });
    },
    async findDeliveries(userId, id, keyId) {
      return store.deliveries
        .filter((d) => d.userId === userId && (d.operationId === id || d.resourceId === id || d.productionId === id) && (keyId === null || d.keyId === keyId))
        .sort(byDeliveryOrder);
    },
    async resourcePresent(userId, kind, id) {
      if (kind === 'production') {
        return store.productions.some((p) => p.userId === userId && p.id === id && !store.deletedProductions.has(id))
          || store.teamProductions.some((t) => t.id === id && t.members.includes(userId));
      }
      return kind === 'graphic'
        ? store.graphics.some((g) => g.userId === userId && g.doc.id === id && !store.deletedGraphics.has(id))
        : store.packages.some((p) => p.userId === userId && p.id === id);
    },
    async productionDeleted(_userId, productionId) {
      return store.deletedProductions.has(productionId);
    },
    async settlePackage(userId, packageId, productionId) {
      const at = store.packages.findIndex((p) => p.id === packageId && p.userId === userId);
      if (at < 0) return false;
      store.packages.splice(at, 1);
      const state = productionId ? 'installed' : 'dismissed';
      const known = store.deliveries.find((d) => d.kind === 'package' && d.resourceId === packageId && d.userId === userId);
      if (known) Object.assign(known, { state, productionId, updatedAt: store.now() });
      else {
        store.deliveries.push({
          operationId: nextId(), userId, keyId: null, kind: 'package', resourceId: packageId, state, productionId,
          createdAt: store.now(), updatedAt: store.now(),
        });
      }
      return true;
    },
    async deliverGraphicSet(set) {
      if (store.noSetFunction) throw new SetDoorUnavailable('Could not find the function public.agent_deliver_graphics');
      if (set.production && store.noProductionFunction) throw new SetDoorUnavailable('Could not find the function public.agent_deliver_production');
      const madeFor = (rows: DeliveryRow[]): string | null => rows.find((d) => d.productionId)?.productionId ?? null;
      const claim = `${set.userId}:${set.operationId}`;
      const known = store.operations.get(claim);
      const ownRows = (): DeliveryRow[] =>
        store.deliveries
          .filter((d) => d.userId === set.userId && d.operationId === set.operationId && d.kind === 'graphic' && d.position != null)
          .sort(byDeliveryOrder);
      // An operation id a single save already used is not this set's (0093 says the same).
      if (!known && store.deliveries.some((d) => d.userId === set.userId && d.operationId === set.operationId)) return { outcome: 'conflict', ids: [] };
      if (known) {
        if (known.payloadHash !== set.payloadHash || known.keyId !== set.keyId) return { outcome: 'conflict', ids: [] };
        const rows = ownRows();
        // The same hash names the same request, so a production delivery's replay has its production.
        if (set.production && !madeFor(rows)) return { outcome: 'conflict', ids: [] };
        return { outcome: 'replayed', ids: rows.map((d) => d.resourceId), ...(set.production ? { productionId: madeFor(rows) } : {}) };
      }
      // Stage everything, then commit at once: a failure part way leaves the store untouched.
      const graphics: MemoryAgentAccessStore['graphics'] = [];
      const rows: DeliveryRow[] = [];
      set.docs.forEach((doc, position) => {
        if (store.failSetAt === position) throw new Error('injected: the insert of this record failed');
        if ([...store.graphics, ...graphics].some((g) => g.doc.id === doc.id)) throw new Error('duplicate key value violates unique constraint');
        graphics.push({ userId: set.userId, doc });
        rows.push({
          operationId: set.operationId, userId: set.userId, keyId: set.keyId, kind: 'graphic', resourceId: doc.id, state: 'saved',
          productionId: set.production?.id ?? null, position, createdAt: store.now(), updatedAt: store.now(),
        });
      });
      // The production's insert comes after the records', and fails the same way: nothing stays.
      if (set.production && store.failSetAt === set.docs.length) throw new Error('injected: the insert of the production failed');
      store.operations.set(claim, { keyId: set.keyId, payloadHash: set.payloadHash });
      store.graphics.push(...graphics);
      store.deliveries.push(...rows);
      if (set.production) store.productions.push({ userId: set.userId, ...set.production });
      return { outcome: 'created', ids: set.docs.map((d) => d.id), ...(set.production ? { productionId: set.production.id } : {}) };
    },
    async findProductions(userId, nameOrId) {
      const wanted = productionKey(nameOrId);
      const id = nameOrId.trim().toLowerCase();
      const matches = (p: { id: string; name: string }) => p.id === id || productionKey(p.name) === wanted;
      const team = store.teamProductions
        .filter((t) => (t.id === id || t.members.includes(userId)) && matches(t))
        .map((t) => ({ id: t.id, name: t.name, member: t.members.includes(userId) }));
      return {
        personal: store.productions
          .filter((p) => p.userId === userId && !store.deletedProductions.has(p.id) && matches(p) && !team.some((t) => t.id === p.id))
          .map((p) => ({ id: p.id, name: p.name, body: structuredCopy(p.body) as unknown as Record<string, unknown> })),
        team,
      };
    },
    async readProduction(userId, id) {
      const p = store.productions.find((x) => x.userId === userId && x.id === id && !store.deletedProductions.has(id));
      return p ? { id: p.id, name: p.name, body: structuredCopy(p.body) as unknown as Record<string, unknown> } : null;
    },
    async productionsHolding(userId, graphicId) {
      return store.productions
        .filter((p) => p.userId === userId && !store.deletedProductions.has(p.id) && !store.teamProductions.some((t) => t.id === p.id))
        .map((p) => ({ id: p.id, name: p.name, copies: copiesOf(p.body.graphics, graphicId), stamp: p.body.updatedAt }))
        .filter((p) => p.copies.length > 0);
    },
    async operationClaimed(userId, operationId) {
      return store.operations.has(`${userId}:${operationId}`);
    },
    async libraryRecords(userId, ids, wants) {
      return store.graphics
        .filter((g) => g.userId === userId && ids.includes(g.doc.id) && !store.deletedGraphics.has(g.doc.id))
        .map(({ doc }) => {
          const facts = { id: doc.id, name: doc.name, type: doc.type, origin: doc.origin ?? null, createdAt: doc.createdAt, updatedAt: doc.updatedAt, stamp: doc.updatedAt };
          return wants(facts) ? { ...facts, template: structuredCopy(doc.template) } : facts;
        });
    },
    async deliverIntoProduction(set) {
      if (store.noAddFunction) throw new SetDoorUnavailable('Could not find the function public.agent_deliver_into_production');
      const claim = `${set.userId}:${set.operationId}`;
      const known = store.operations.get(claim);
      if (known || !set.into) {
        // The replay half is the set's own (agent_deliver_graphics), answering what the receipts name.
        const replay = await store.deliverGraphicSet({ ...set, production: undefined });
        if (replay.outcome !== 'replayed') return replay.outcome === 'conflict' ? replay : { outcome: 'conflict', ids: [] };
        const row = store.deliveries.find((d) => d.userId === set.userId && d.operationId === set.operationId && d.kind === 'graphic' && d.position != null && d.productionId);
        if (!row) return { outcome: 'conflict', ids: [] };
        return { ...replay, productionId: row.productionId, added: row.productionAdded === true };
      }
      const into = set.into;
      if (store.teamProductions.some((t) => t.id === into.id)) throw new ProductionMissing('a team production');
      const target = store.productions.find((p) => p.userId === set.userId && p.id === into.id && !store.deletedProductions.has(into.id));
      if (!target) throw new ProductionMissing('no such production of the caller\'s');
      const body = target.body as unknown as Record<string, unknown>;
      if (store.movesBeforeAdd > 0) {
        // A device saved in between: the stored record moves on, and this add writes nothing.
        store.movesBeforeAdd -= 1;
        body.updatedAt = new Date(Date.parse(String(body.updatedAt ?? store.now())) + 5).toISOString();
        throw new ProductionMoved('the production moved');
      }
      if (JSON.stringify(body.updatedAt ?? null) !== JSON.stringify(into.expected ?? null)) throw new ProductionMoved('the production moved');
      const made = await store.deliverGraphicSet({ ...set, production: undefined });
      if (made.outcome !== 'created') return made;
      const cues = Array.isArray(body.cues) ? body.cues : [];
      body.graphics = [...(Array.isArray(body.graphics) ? body.graphics : []), ...into.graphics];
      body.cues = into.first ? [...into.cues, ...cues] : [...cues, ...into.cues];
      body.updatedAt = into.updatedAt;
      for (const d of store.deliveries) {
        if (d.userId === set.userId && d.operationId === set.operationId && d.position != null) {
          d.productionId = into.id;
          d.productionAdded = true;
        }
      }
      return { ...made, productionId: into.id, added: true };
    },
    async readTeamProduction(userId, id) {
      const t = store.teamProductions.find((x) => x.id === id && x.members.includes(userId));
      if (!t || !t.body) return null;
      return { id: t.id, teamId: t.id, name: t.name, body: structuredCopy(t.body) as unknown as Record<string, unknown>, token: t.token ?? '' };
    },
    async deliverIntoTeamProduction(set) {
      if (store.noTeamAddFunction) throw new SetDoorUnavailable('Could not find the function public.agent_deliver_into_team_production');
      const claim = `${set.userId}:${set.operationId}`;
      if (store.operations.has(claim)) return store.deliverIntoProduction({ ...set, into: null });
      const into = set.into;
      const target = store.teamProductions.find((t) => t.id === into.id);
      if (!target || !target.body) throw new ProductionMissing('no such team production');
      if (!target.members.includes(set.userId) || store.suspended.has(set.userId)) throw new NotTeamMember('not a member of its team');
      if (target.unwritable) throw new TeamRecordUnwritable('a record the database cannot add to');
      if (store.movesBeforeAdd > 0) {
        // A teammate saved in between: the token moves on, and this add writes nothing.
        store.movesBeforeAdd -= 1;
        target.token = new Date(Date.parse(target.token ?? store.now()) + 5).toISOString();
        throw new ProductionMoved('the production moved');
      }
      if (into.expected !== target.token) throw new ProductionMoved('the production moved');
      const made = await store.deliverGraphicSet({ ...set, production: undefined });
      if (made.outcome !== 'created') return made;
      const body = target.body as unknown as Record<string, unknown>;
      const cues = Array.isArray(body.cues) ? body.cues : [];
      // A split record stores each new design apart, the entry naming it (0147). The names here are
      // opaque: the database names a design by the sha-256 of its jsonb text, which this does not copy.
      const entries = target.split
        ? into.graphics.map((g) => {
            const { template, ...rest } = g as unknown as Record<string, unknown>;
            const name = createHash('sha256').update(JSON.stringify(template)).digest('hex');
            target.designs = { ...target.designs, [name]: structuredCopy(template) };
            return { ...rest, designRef: name } as unknown as DeliveredPoolEntry;
          })
        : into.graphics;
      body.graphics = [...(Array.isArray(body.graphics) ? body.graphics : []), ...entries];
      body.cues = into.first ? [...into.cues, ...cues] : [...cues, ...into.cues];
      body.updatedAt = into.updatedAt;
      target.token = new Date(Date.parse(target.token ?? store.now()) + 1).toISOString();
      target.updatedBy = set.userId;
      for (const d of store.deliveries) {
        if (d.userId === set.userId && d.operationId === set.operationId && d.position != null) {
          d.productionId = into.id;
          d.productionAdded = true;
        }
      }
      return { ...made, productionId: into.id, added: true };
    },
    async replaceGraphic(r) {
      if (store.noReplaceFunction) throw new SetDoorUnavailable('Could not find the function public.agent_replace_graphic');
      const claim = `${r.userId}:${r.operationId}`;
      const known = store.operations.get(claim);
      const linked = () => store.productions
        .filter((p) => p.userId === r.userId && !store.deletedProductions.has(p.id) && !store.teamProductions.some((t) => t.id === p.id)
          && p.body.graphics.some((g) => g.graphicId === r.graphicId))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const record = store.graphics.find((g) => g.userId === r.userId && g.doc.id === r.graphicId && !store.deletedGraphics.has(r.graphicId));
      if (!known && store.deliveries.some((d) => d.userId === r.userId && d.operationId === r.operationId)) return { outcome: 'conflict', productions: [] };
      if (known) {
        if (known.payloadHash !== r.payloadHash || known.keyId !== r.keyId) return { outcome: 'conflict', productions: [] };
        if (!record) throw new GraphicMissing('the graphic is gone since');
        return { outcome: 'replayed', name: record.doc.name, updatedAt: record.doc.updatedAt, productions: linked().map((p) => ({ id: p.id, name: p.name })) };
      }
      if (!record) throw new GraphicMissing('no such graphic of the caller\'s');
      const { seen } = r;
      if (seen && (seen.graphic !== record.doc.updatedAt || linked().some((p) => seen.productions[p.id] !== p.body.updatedAt))) throw new GraphicMoved('a record moved since the look');
      if (record.doc.fromPack) throw new GraphicLocked('a community pack graphic');
      if (record.doc.type !== r.design.template.type) throw new GraphicTypeChanged('another type');
      const shows = linked();
      const stamps = [record.doc.updatedAt, ...shows.map((p) => p.body.updatedAt)].map((s) => Date.parse(s) + 1).filter(Number.isFinite);
      const at = new Date(Math.max(Date.parse(r.at), ...stamps)).toISOString();
      store.operations.set(claim, { keyId: r.keyId, payloadHash: r.payloadHash });
      const doc = record.doc;
      const kept = new Set(r.design.template.fields.map((f) => f.field));
      const dropped = [...new Set(doc.template.fields.map((f) => f.field).filter((f) => !kept.has(f)))].sort();
      // 0206: the version written over is kept, unless this is that same design, or one more agent
      // save in a row. The database also knows a file under its stored name; here it is only inline.
      const design = (t: SpxTemplate) => JSON.stringify({ ...t, name: '' });
      const inRow = doc.previous && doc.origin?.design && doc.updatedAt === doc.previous.replacedAt && Date.parse(at) - Date.parse(doc.updatedAt) < 3_600_000;
      if (inRow) doc.previous = { ...doc.previous!, replacedAt: at };
      else if (design(doc.template) !== design(r.design.template)) {
        doc.previous = structuredCopy({ template: doc.template, ...(doc.baseline ? { baseline: doc.baseline } : {}), ...(doc.origin ? { origin: doc.origin } : {}), replacedAt: at });
      }
      doc.template = { ...structuredCopy(r.design.template), name: doc.name };
      if (r.design.baseline) doc.baseline = structuredCopy(r.design.baseline);
      else delete doc.baseline;
      if (r.design.origin !== undefined) doc.origin = r.design.origin;
      doc.updatedAt = at;
      for (const p of shows) {
        p.body.graphics = p.body.graphics.map((g) => (g.graphicId === r.graphicId ? { ...g, template: { ...structuredCopy(r.design.template), name: g.name }, savedAt: at, designAt: at } : g));
        p.body.updatedAt = at;
      }
      return { outcome: 'replaced', name: doc.name, updatedAt: at, productions: shows.map((p) => ({ id: p.id, name: p.name })), dropped };
    },
    async submitCommunityPack(userId, row) {
      if (store.refuseCommunityPack) throw new CommunityPackRefusal(store.refuseCommunityPack);
      const id = nextId();
      store.communityPacks.push({ ...row, id, userId });
      return id;
    },
  };
  return store;
}
