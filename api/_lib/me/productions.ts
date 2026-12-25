// GET /api/me/productions - THE USER'S PRODUCTIONS, for their agent to read (`noacg productions`).
//
//   GET                key or session with `productions:read` -> 200 ProductionList
//   GET ?id=<id|name>  key or session with `productions:read` -> 200 ProductionDetail
//
// What a person sees on the production page and an agent could so far only read off the screen: the
// graphics with their fields, the rundown in order with every cue's texts, and what is on air. This
// route writes nothing, and it reads the same rows the page's own policies let this account read:
// its own productions and those of the teams it is in.
//
// WHAT IS LEFT OUT, ON PURPOSE. No address or key of the production (control link, output URL, data
// key): whoever holds the control link can operate the show, so a read that answered it would be a
// way to play. The audience's join link is answered only as the text of a Join card, which exists to
// show it on screen. No device cue's message (its host, URL, body or bytes),
// which can hold a password. No files.
//
// WHAT IS ON AIR comes from the published production's own row and command head, which the server
// keeps: the last command each graphic got, the cue it was taken from, and the texts the output last
// said it is showing. Two things the server does not know, and the answer says so: a clip or OGraf
// item played through NoaCG Bridge, and a production that is not published, which only its open page
// knows about.

import { apiError, json } from '../http.js';
import { checkAgentProductionsRateLimit } from '../rateLimit.js';
import { agentAccessConfigured, serviceRoleDb, type AgentAccessStore } from '../agentAccessStore.js';
import { resolvePrincipal } from '../principal.js';
import { fieldsView, LIBRARY_SCAN_ROWS, liveProductions, sample, supabaseLibraryStore, type LibraryProductionRow, type ProductionDetailRow, type ProductionRows } from './connectorTools.js';
import { permits } from '../../../src/entitlements/permissions.js';
import { readLiveCue } from '../../../src/control/liveCue.js';
import { cueKind, readLocked, readWanted } from '../../../src/model/controlCue.js';

/** Productions answered by one list, newest first; the rest are counted. */
export const PRODUCTIONS_MAX_ROWS = 50;
/** A longer text is named in `longValues` instead of repeated. */
export const MAX_CUE_VALUE_CHARS = 2000;
/** One answer stays under the platform's response cap of about 4.5 MB. */
export const MAX_ANSWER_BYTES = 4_000_000;

/** What the server keeps of a published production (control_shows with its control_heads row). */
export interface AirRow {
  id: string;
  ownerId: string;
  teamId: string | null;
  publishedAt: string | null;
  outputSeenAt: string | null;
  /** The columns as stored: control_shows.live_cue and live, control_heads.graphics and live. */
  liveCue: unknown;
  live: unknown;
  headGraphics: unknown;
  headLive: unknown;
}

/** The reads behind the route. Every record read is scoped by the user id it is given; `air` is
 *  by production id, and `airOf` checks who holds the row. */
export interface ProductionsStore {
  productions(userId: string): Promise<ProductionRows>;
  production(userId: string, id: string): Promise<ProductionDetailRow | null>;
  air(ids: readonly string[]): Promise<AirRow[]>;
  /** One row with what its outputs last reported. The list leaves that out: a report can carry an
   *  inlined picture per graphic, and it would read fifty of them to say which graphics are on. */
  airWithReports(id: string): Promise<AirRow[]>;
}

export interface OnAir {
  graphic: string;
  /** The rundown cue it was taken from; absent when it was played without one. */
  cue?: { id: string; label: string };
  /** The texts the output last said it is showing, by field id, and when it said so. */
  showing?: Record<string, string>;
  reportedAt?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const record = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});
const list = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter(isRecord) : []);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The published row that belongs to this production, or null. A published row carries an id its
 *  publisher supplied, so the id alone says nothing. As the page's own read policy has it (0063), a
 *  personal row is its owner's and a team row its current members': somebody who published it and
 *  has left the team since does not read it, whatever record of that id their account holds. Pure. */
export function airOf(rows: readonly AirRow[], production: LibraryProductionRow, userId: string): AirRow | null {
  const row = rows.find((r) => r.id === production.id);
  if (!row) return null;
  const holds = row.teamId === null ? row.ownerId === userId : row.teamId === production.teamId;
  return holds ? row : null;
}

/** Which graphics are on air, and with which cue, merged from the row and the head as the page's own
 *  read does (`control_live_cue_view` and `control_live_merged`, migration 0071): the head's cue wins
 *  where it has one, null included, and the newer report wins. A graphic played or stopped without a
 *  cue is known by the head's `on`. Pure. */
export function onAirOf(row: AirRow): Array<{ graphic: string; cueId: string | null; report: Record<string, unknown> }> {
  const head = record(row.headGraphics);
  const cues = new Map<string, string | null>(Object.entries(readLiveCue(row.liveCue)));
  const on = new Map<string, boolean>([...cues.keys()].map((g) => [g, true]));
  for (const [graphic, value] of Object.entries(head)) {
    const entry = record(value);
    if ('cue' in entry) {
      const cue = text(entry.cue) || null;
      cues.set(graphic, cue);
      on.set(graphic, cue !== null);
    }
    if (typeof entry.on === 'boolean') on.set(graphic, entry.on);
  }
  const [stored, reported] = [record(row.live), record(row.headLive)];
  return [...on].filter(([, up]) => up).map(([graphic]) => {
    const [a, b] = [record(stored[graphic]), record(reported[graphic])];
    return { graphic, cueId: cues.get(graphic) ?? null, report: graphic in reported && text(b.at) >= text(a.at) ? b : a };
  });
}

/** Field values an agent can read: texts whole up to a length, a longer one named instead of cut, a
 *  file named as one. Pure. */
export function valuesView(values: unknown): { values: Record<string, string>; longValues?: string[]; files?: string[] } {
  const out: { values: Record<string, string>; longValues?: string[]; files?: string[] } = { values: {} };
  for (const [id, value] of Object.entries(record(values))) {
    const short = sample(value, MAX_CUE_VALUE_CHARS);
    if (short !== undefined) out.values[id] = short;
    else if (typeof value === 'string') (value.startsWith('data:') ? (out.files ??= []) : (out.longValues ??= [])).push(id);
  }
  return out;
}

const KIND = { graphic: 'graphic', server: 'server item', control: 'device cue' } as const;

/** What a cue is, in words: a locked device cue and a row still waiting for its clip or sound send nothing. */
function kindName(cue: Record<string, unknown>): string {
  if (readLocked(cue.control)) return 'device cue, locked';
  const wanted = readWanted(cue.control);
  return wanted ? `${wanted.file} with no file yet` : KIND[cueKind(cue)];
}

function cueView(cue: Record<string, unknown>, graphicName: ReadonlyMap<unknown, string>, folderName: ReadonlyMap<unknown, string>): Record<string, unknown> {
  const kind = cueKind(cue);
  const auto = record(cue.auto);
  const folder = folderName.get(cue.folderId);
  return {
    id: text(cue.id),
    label: text(cue.label),
    kind: kindName(cue),
    ...(kind === 'graphic' ? { graphic: graphicName.get(cue.sourceId) ?? null } : {}),
    // While a cue's typed data is on, a Take sends that and its plain values wait unused.
    ...(kind !== 'graphic' ? {} : cue.typed ? { typedData: true } : valuesView(cue.values)),
    // The texts of a cue tied to a live candidate come from the data, so its stored ones may be old.
    ...(cue.selection ? { followsData: true } : {}),
    ...(text(cue.note) ? { note: text(cue.note) } : {}),
    ...(folder === undefined ? {} : { folder }),
    ...(typeof auto.after === 'number' ? { endsAfterSeconds: auto.after, then: auto.then } : {}),
  };
}

const NOT_PUBLISHED = 'Not published, so only its open production page knows what is playing.';
const GRAPHICS_ONLY = 'This covers graphics. Clips and other server items play through NoaCG Bridge, so only the open production page knows whether one is on.';

/** One production as the agent reads it: its graphics, its rundown in order, and what is on air. Pure. */
export function productionDetail(row: ProductionDetailRow, air: AirRow | null): Record<string, unknown> {
  const pool = list(row.graphics);
  const cues = list(row.cues);
  const graphicName = new Map(pool.map((g) => [g.id, text(g.name)]));
  const folderName = new Map(list(row.folders).map((f) => [f.id, text(f.name)]));
  const labelOf = new Map(cues.map((c) => [text(c.id), text(c.label)]));
  const bindings = record(row.bindings);
  return {
    ...listed(row, row.teamName ?? row.teamId, air),
    graphics: pool.map((g) => {
      const fromData = Object.keys(record(bindings[text(g.name)]));
      return {
        id: g.id,
        name: text(g.name),
        type: g.type,
        ...(typeof g.layer === 'number' ? { layer: g.layer } : {}),
        fields: fieldsView(record(g.template).fields),
        // These fields take the production's data at a Take, not the text stored in a cue.
        ...(fromData.length ? { fromData } : {}),
      };
    }),
    rundown: cues.map((c) => cueView(c, graphicName, folderName)),
    onAir: air
      ? onAirOf(air).map(({ graphic, cueId, report }): OnAir => ({
          graphic,
          ...(cueId ? { cue: { id: cueId, label: labelOf.get(cueId) ?? '' } } : {}),
          ...(isRecord(report.data) ? { showing: valuesView(report.data).values } : {}),
          ...(text(report.at) ? { reportedAt: text(report.at) } : {}),
        }))
      : null,
    onAirNote: air ? GRAPHICS_ONLY : NOT_PUBLISHED,
  };
}

/** What a list says about a production. */
function listed(p: LibraryProductionRow, team: string | undefined, air: AirRow | null): Record<string, unknown> {
  return {
    id: p.id,
    name: p.name ?? '',
    ...(team ? { team } : {}),
    updatedAt: p.updatedAt,
    published: air !== null,
    ...(air?.publishedAt ? { publishedAt: air.publishedAt } : {}),
    // When an output of it was last open and connected: an old time means nobody is showing it.
    ...(air?.outputSeenAt ? { outputSeenAt: air.outputSeenAt } : {}),
  };
}

/** The list, newest first. Pure. */
export function productionList(rows: ProductionRows, shown: LibraryProductionRow[], air: AirRow[], userId: string): Record<string, unknown> {
  const teamName = new Map(rows.teams.map((t) => [t.id, t.name]));
  const more = liveProductions(rows.productions).length - shown.length;
  return {
    productions: shown.map((p) => {
      const held = airOf(air, p, userId);
      return { ...listed(p, p.teamId && (teamName.get(p.teamId) ?? p.teamId), held), ...(held ? { onAir: onAirOf(held).map((g) => g.graphic) } : {}) };
    }),
    ...(shown.length ? { onAirNote: GRAPHICS_ONLY } : {}),
    ...(more > 0 ? { more } : {}),
    ...(rows.scanLimited ? { searched: `the newest ${LIBRARY_SCAN_ROWS} productions` } : {}),
  };
}

/** The production a request names by name, ignoring case and outer spaces. Pure. */
export function pickProduction(productions: LibraryProductionRow[], wanted: string): { id: string } | { refused: string } {
  const name = wanted.trim().toLowerCase();
  const named = liveProductions(productions).filter((p) => (p.name ?? '').trim().toLowerCase() === name);
  if (named.length === 1) return { id: named[0].id };
  if (named.length > 1) return { refused: `Several productions are named "${wanted.trim()}". Name one by id: ${named.map((p) => p.id).join(', ')}.` };
  return { refused: `No production "${wanted.trim()}". \`noacg productions\` lists them.` };
}

export function supabaseProductionsStore(): ProductionsStore {
  const library = supabaseLibraryStore();
  const readAir = async (ids: readonly string[], reports: boolean): Promise<AirRow[]> => {
    if (ids.length === 0) return [];
    const db = await serviceRoleDb();
    const live = reports ? ', live' : '';
    const [shows, heads] = await Promise.all([
      db.from('control_shows').select(`id, owner_id, team_id, output_seen_at, publishedAt:published_ver->>at, live_cue${live}`).in('id', [...ids]),
      db.from('control_heads').select(`show_id, graphics${live}`).in('show_id', [...ids]),
    ]);
    if (shows.error) throw new Error(shows.error.message);
    if (heads.error) throw new Error(heads.error.message);
    const headOf = new Map(((heads.data ?? []) as unknown as Array<Record<string, unknown>>).map((h) => [String(h.show_id), h]));
    return ((shows.data ?? []) as unknown as Array<Record<string, unknown>>).map((r) => {
      const head = headOf.get(String(r.id));
      return {
        id: String(r.id),
        ownerId: String(r.owner_id),
        teamId: r.team_id ? String(r.team_id) : null,
        publishedAt: text(r.publishedAt) || null,
        outputSeenAt: text(r.output_seen_at) || null,
        liveCue: r.live_cue,
        live: r.live,
        headGraphics: head?.graphics,
        headLive: head?.live,
      };
    });
  };
  return {
    productions: (userId) => library.productions(userId),
    production: (userId, id) => library.production(userId, id),
    air: (ids) => readAir(ids, false),
    airWithReports: (id) => readAir([id], true),
  };
}

export interface ProductionsDeps {
  store?: AgentAccessStore;
  productions?: ProductionsStore;
  configured?: () => boolean;
}

const NO_PRODUCTIONS_SCOPE = 'This key may not read your productions. Run `noacg login` again and allow reading your productions.';

export function createProductionsHandler(deps: ProductionsDeps = {}): { fetch(req: Request): Promise<Response> } {
  const configured = deps.configured ?? agentAccessConfigured;
  return {
    async fetch(req: Request): Promise<Response> {
      if (req.method !== 'GET') return apiError('invalid', `${req.method} not allowed`, 405);
      if (!configured()) return apiError('unavailable', 'This NoaCG has no account backend, so there are no productions here.', 503);
      const limited = checkAgentProductionsRateLimit(req);
      if (limited) return apiError('rate_limited', 'Too many requests - slow down.', 429, {}, { 'retry-after': String(limited.retryAfterSec) });
      try {
        const principal = await resolvePrincipal(req, { store: deps.store, configured });
        if (!principal.userId) return apiError('unauthorized', 'Not signed in - run `noacg login`, or set NOACG_AGENT_KEY.', 401);
        if (!permits(principal, 'productions:read')) {
          // As for the profile: a key without the line can get it, a suspended account cannot.
          const scoped = principal.granted === null || principal.granted.includes('productions:read');
          return apiError('forbidden', scoped ? 'This account has no cloud library here, so there are no productions to read.' : NO_PRODUCTIONS_SCOPE, 403);
        }
        const { userId } = principal;
        const store = deps.productions ?? supabaseProductionsStore();
        const wanted = new URL(req.url).searchParams.get('id');
        if (wanted === null) {
          const rows = await store.productions(userId);
          const shown = liveProductions(rows.productions).slice(0, PRODUCTIONS_MAX_ROWS);
          return json(productionList(rows, shown, await store.air(shown.map((p) => p.id)), userId));
        }
        if (!wanted.trim()) return apiError('invalid', 'Name the production to read: `?id=<name or id>`.', 400);

        const byId = UUID.test(wanted.trim()) ? await store.production(userId, wanted.trim()) : null;
        let row = byId;
        if (!row) {
          const picked = pickProduction((await store.productions(userId)).productions, wanted);
          if ('refused' in picked) return apiError('not_found', picked.refused, 404);
          row = await store.production(userId, picked.id);
        }
        if (!row) return apiError('not_found', `The production "${wanted.trim()}" is no longer there.`, 404);
        const body = JSON.stringify({ production: productionDetail(row, airOf(await store.airWithReports(row.id), row, userId)) });
        if (Buffer.byteLength(body) > MAX_ANSWER_BYTES) return apiError('too_large', `"${row.name ?? ''}" is too large to read here. Open it in NoaCG instead.`, 413);
        return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
      } catch (e) {
        console.error('[productions]', e instanceof Error ? e.message : e);
        return apiError('internal', 'The productions could not be read - try again.', 500);
      }
    },
  };
}

export default createProductionsHandler();
