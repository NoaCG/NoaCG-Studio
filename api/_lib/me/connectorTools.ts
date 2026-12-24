// THE REMOTE MCP CONNECTOR'S READ TOOLS (docs/REMOTE_MCP_PLAN.md, AC-3): what a chat client may
// look at before it assembles a package.
//
//   noacg_catalog   public data: the catalog's types, designs, fields, palettes and fonts, from
//                   the build-time index the deployment serves (src/templates/catalogIndex.ts)
//   noacg_library   `graphics:read`: the user's graphics, brands and productions, and their
//                   teams' productions; one production's graphics and cues on request; and, with
//                   `profile:read`, the account profile on a plain call (api/_lib/me/profile.ts)
//
// Every schema here is in the model's context in EVERY chat where the connector is added, NoaCG
// or not, so descriptions say what a tool returns and nothing about how to design; the total is
// pinned under the plan's ceiling by mcp.test.ts. There is no `noacg_guide`: reading needs no
// contract text, and what a recipe looks like belongs to the send tool's own schema (phase 4).
//
// THE LIBRARY IS READ WITH THE SERVICE ROLE, scoped by the principal's user id - never with the
// connector's token, which PostgREST refuses outright (migration 0089). Each query names the
// user or the user's own team memberships, so nothing of another account can be selected. What
// leaves is NAMES AND FIELDS: no template code, no assets, no data-URL values - a chat client
// assembles from ids, and the code stays with NoaCG (key decision 5).

import type { SupabaseClient } from '@supabase/supabase-js';
import { serviceRoleDb } from '../agentAccessStore.js';
import type { McpTool, McpToolResult } from './mcp.js';
import { CATALOG_INDEX_PATH, type CatalogIndex, type CatalogType } from '../../../src/templates/catalogIndex.js';
import { permits } from '../../../src/entitlements/permissions.js';

// ── results ─────────────────────────────────────────────────────────────────────────────

function result(data: Record<string, unknown>): McpToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
}

function refusal(text: string): McpToolResult {
  return { isError: true, content: [{ type: 'text', text }] };
}

/** Lowercase words without accents; a trailing plural `s` dropped, so "scoreboards" finds
 *  "scoreboard". The same folding as model/taxonomy.ts normalizeSearchText, which api/ cannot
 *  import: its type imports reach model/fonts.ts and the DOM. */
export function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 || /\d/.test(w))
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
}

/** A query word matches a text when one of the text's words starts with it ("foot" finds
 *  "football", "score" finds "scoreboard"). */
const matches = (textWords: readonly string[], word: string) => textWords.some((w) => w.startsWith(word));

// ── noacg_catalog ───────────────────────────────────────────────────────────────────────

/** Types answered with fields and designs at most (an answer is then 9 to 17 KB); the rest are
 *  counted, and words or a category narrow them. */
export const CATALOG_MAX_TYPES = 8;
const INDEX_TTL_MS = 10 * 60_000;
let indexCache: { origin: string; at: number; index: CatalogIndex } | null = null;

/** Test seam. */
export function resetCatalogIndexCache(): void {
  indexCache = null;
}

/** The index this deployment serves, fetched from its own origin and kept per warm instance. */
export async function readCatalogIndex(origin: string, fetchFn: typeof fetch = fetch, nowMs = Date.now()): Promise<CatalogIndex> {
  if (indexCache && indexCache.origin === origin && nowMs - indexCache.at < INDEX_TTL_MS) return indexCache.index;
  const res = await fetchFn(`${origin}${CATALOG_INDEX_PATH}`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`catalog index: ${res.status}`);
  const index = (await res.json()) as CatalogIndex;
  if (index?.version !== 1 || !Array.isArray(index.types) || index.types.length === 0) throw new Error('catalog index: unreadable');
  indexCache = { origin, at: nowMs, index };
  return index;
}

export interface CatalogQuery {
  category?: string;
  query?: string;
}

/** Search the index. No category and no words: the overview (every category and type by name).
 *  Otherwise the matching types, best first, with their fields and designs. Palettes and fonts
 *  come with every answer: a recipe may name any of them. */
export function searchCatalog(index: CatalogIndex, { category = '', query = '' }: CatalogQuery): Record<string, unknown> {
  const styles = { palettes: index.palettes, fonts: index.fonts };
  const asked = wordsOf(query);
  const cat = category.trim().toLowerCase();

  if (!cat && asked.length === 0) {
    return {
      categories: index.categories.map((c) => ({
        ...c,
        types: index.types.filter((t) => t.category === c.id).map((t) => ({ id: t.id, name: t.name, designs: t.designs.length })),
      })),
      ...styles,
    };
  }

  let pool = index.types;
  if (cat) {
    const wanted = wordsOf(cat).join(' ');
    const ids = new Set(
      index.categories.filter((c) => wordsOf(c.name).join(' ') === wanted || wordsOf(c.id).join(' ') === wanted).map((c) => c.id),
    );
    pool = pool.filter((t) => ids.has(t.category));
    if (pool.length === 0) {
      return { types: [], unknownCategory: category, categories: index.categories, ...styles };
    }
  }

  const categoryName = new Map(index.categories.map((c) => [c.id, c.name]));
  const ranked = pool
    .map((type) => ({ type, score: asked.length ? scoreType(type, asked, categoryName.get(type.category) ?? '') : 1 }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
  return {
    types: ranked.slice(0, CATALOG_MAX_TYPES).map((r) => r.type),
    ...(ranked.length > CATALOG_MAX_TYPES ? { more: ranked.length - CATALOG_MAX_TYPES } : {}),
    ...styles,
  };
}

/** Two points for a word the type itself names (its name, id, description, category, field
 *  labels), one for a word only a design names. */
function scoreType(type: CatalogType, asked: readonly string[], categoryName: string): number {
  const own = wordsOf([type.id, type.name, type.description, type.category, categoryName, ...type.fields.map((f) => f.label)].join(' '));
  const designs = wordsOf(type.designs.map((d) => `${d.id} ${d.name} ${d.description} ${d.style}`).join(' '));
  return asked.reduce((score, word) => score + (matches(own, word) ? 2 : matches(designs, word) ? 1 : 0), 0);
}

// ── noacg_library ───────────────────────────────────────────────────────────────────────

/** An SPX field as stored in a graphic's template (model/types.ts SpxField). */
interface StoredField {
  field?: unknown;
  ftype?: unknown;
  title?: unknown;
  value?: unknown;
  items?: unknown;
}

export interface LibraryGraphicRow {
  id: string;
  name: string | null;
  type: string | null;
  folder: string | null;
  updatedAt: string;
}

export interface LibraryBrandRow {
  id: string;
  name: string | null;
  palette: unknown;
  fontId: string | null;
  customFont: string | null;
  logo: boolean;
  notes: string | null;
}

export interface LibraryProductionRow {
  id: string;
  name: string | null;
  updatedAt: string;
  brandId: string | null;
  /** The team that holds it; absent for the user's own. */
  teamId?: string;
}

export interface LibraryTeamRow {
  id: string;
  name: string;
  role: string;
}

export interface LibraryRows {
  graphics: LibraryGraphicRow[];
  brands: LibraryBrandRow[];
  productions: LibraryProductionRow[];
  teams: LibraryTeamRow[];
  /** Some list reached the store's scan limit, so older rows were neither listed nor searched. */
  scanLimited?: boolean;
}

export interface ProductionDetailRow extends LibraryProductionRow {
  /** The holding team's name, when a team holds it. */
  teamName?: string;
  graphics: unknown;
  cues: unknown;
  /** The rundown's folders and the fields filled from production data: read for `noacg productions`
   *  (./productions.ts), and not part of what the connector answers. */
  folders?: unknown;
  bindings?: unknown;
}

/** The user's productions and their teams', as both lists answer them. */
export type ProductionRows = Pick<LibraryRows, 'productions' | 'teams' | 'scanLimited'>;

/** The reads behind noacg_library. Every method is scoped by the user id it is given. */
export interface LibraryStore {
  library(userId: string): Promise<LibraryRows>;
  /** The stored SPX fields of the user's graphics with these ids (only the ones answered). */
  graphicFields(userId: string, ids: readonly string[]): Promise<Map<string, unknown>>;
  /** One production the user owns or a team of theirs holds; null for anything else. */
  production(userId: string, id: string): Promise<ProductionDetailRow | null>;
}

/** Lists are answered newest first, this many at most; the rest are counted. A tool result is what
 *  a connector costs its user in tokens, so a plain call answers names and ids only. */
export const LIBRARY_MAX_ROWS = 25;
/** An answer with at most this many graphics carries their fields: a search that found a few, a
 *  graphic id, or a small library. A wide list stays names and ids. */
export const LIBRARY_FIELDS_UP_TO = 5;
/** Rows of each kind the store reads, newest first: PostgREST's own row cap on Supabase. */
export const LIBRARY_SCAN_ROWS = 1000;
/** A stored value longer than this is not repeated back (it is a paragraph, not a sample). */
const MAX_VALUE_CHARS = 200;
/** SPX field types that carry an operator value; buttons, captions, dividers and hidden
 *  runtime fields do not. */
const VALUE_FTYPES = new Set(['textfield', 'textarea', 'dropdown', 'filelist', 'number', 'checkbox', 'color']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const text = (v: unknown) => (typeof v === 'string' ? v : '');
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** A value worth repeating to the model: short text, never an inlined file. */
export function sample(value: unknown, max = MAX_VALUE_CHARS): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const text = String(value);
  return text.length <= max && !text.startsWith('data:') ? text : undefined;
}

/** A graphic's operator fields: id, title, type, a short current value, dropdown choices. */
export function fieldsView(stored: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(stored)) return [];
  return (stored as StoredField[])
    .filter((f) => typeof f?.field === 'string' && VALUE_FTYPES.has(String(f.ftype)))
    .map((f) => {
      const value = sample(f.value);
      const options = Array.isArray(f.items) ? (f.items as Array<{ value?: unknown }>).map((i) => sample(i?.value)).filter((v) => v !== undefined) : [];
      return {
        id: f.field,
        title: text(f.title),
        type: f.ftype,
        ...(value === undefined || value === '' ? {} : { value }),
        ...(options.length ? { options } : {}),
      };
    });
}

function cap<T>(rows: T[]): { rows: T[]; more: number } {
  return { rows: rows.slice(0, LIBRARY_MAX_ROWS), more: Math.max(0, rows.length - LIBRARY_MAX_ROWS) };
}

/** The productions a list shows, newest first. A production moved into a team leaves a personal
 *  record of the same id behind (model/teamShows.ts); the team's copy is the production. Pure. */
export function liveProductions(productions: LibraryProductionRow[]): LibraryProductionRow[] {
  const teamIds = new Set(productions.filter((p) => p.teamId).map((p) => p.id));
  return productions.filter((p) => p.teamId || !teamIds.has(p.id)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export type LibraryView = Record<string, unknown> & { graphics: Array<Record<string, unknown> & { id: string }> };

/** The library as the tool answers it, before the answered graphics' fields are read. Pure. */
export function libraryView(rows: LibraryRows, query = ''): LibraryView {
  // A graphic id asks for that graphic alone, so its fields come back with it.
  const id = query.trim();
  if (UUID.test(id)) {
    const graphics = libraryView({ ...rows, graphics: rows.graphics.filter((g) => g.id === id) }).graphics;
    // Not found in a capped scan is not "no such graphic": say how far the search went.
    return { graphics, ...(graphics.length === 0 && rows.scanLimited ? { searched: `the newest ${LIBRARY_SCAN_ROWS} of each kind` } : {}) };
  }
  const asked = wordsOf(query);
  const wanted = (...texts: Array<string | null | undefined>) => {
    if (asked.length === 0) return true;
    const words = wordsOf(texts.filter(Boolean).join(' '));
    return asked.every((w) => matches(words, w));
  };
  const teamName = new Map(rows.teams.map((t) => [t.id, t.name]));

  const graphics = cap(
    rows.graphics
      .filter((g) => wanted(g.name, g.folder, g.type))
      .map((g) => ({
        id: g.id,
        name: g.name ?? '',
        type: g.type ?? '',
        ...(g.folder ? { folder: g.folder } : {}),
        updatedAt: g.updatedAt,
      })),
  );
  const brands = cap(
    rows.brands
      .filter((b) => wanted(b.name))
      .map((b) => {
        const p = b.palette && typeof b.palette === 'object' ? (b.palette as Record<string, unknown>) : null;
        return {
          id: b.id,
          name: b.name ?? '',
          ...(p ? { palette: { name: p.name, accent: p.accent, text: p.text, panel: p.panel } } : {}),
          ...(b.fontId ? { font: b.fontId } : b.customFont ? { customFont: b.customFont } : {}),
          logo: b.logo,
          ...(b.notes ? { notes: b.notes } : {}),
        };
      }),
  );
  const productions = cap(
    liveProductions(rows.productions)
      .filter((p) => wanted(p.name, p.teamId ? teamName.get(p.teamId) : null))
      .map((p) => ({
        id: p.id,
        name: p.name ?? '',
        updatedAt: p.updatedAt,
        ...(p.brandId ? { brandId: p.brandId } : {}),
        ...(p.teamId ? { team: teamName.get(p.teamId) ?? p.teamId } : {}),
      })),
  );
  const more = { graphics: graphics.more, brands: brands.more, productions: productions.more };
  return {
    graphics: graphics.rows,
    brands: brands.rows,
    productions: productions.rows,
    teams: rows.teams,
    ...(Object.values(more).some((n) => n > 0) ? { more } : {}),
    ...(rows.scanLimited ? { searched: `the newest ${LIBRARY_SCAN_ROWS} of each kind` } : {}),
  };
}

/** One production: its graphics (pool order, with their fields) and its cues. */
export function productionView(row: ProductionDetailRow): Record<string, unknown> {
  const pool = Array.isArray(row.graphics) ? (row.graphics as Array<Record<string, unknown>>) : [];
  const nameOf = new Map(pool.map((g) => [g?.id, text(g?.name)]));
  const cues = Array.isArray(row.cues) ? (row.cues as Array<Record<string, unknown>>) : [];
  return {
    production: {
      id: row.id,
      name: row.name ?? '',
      updatedAt: row.updatedAt,
      ...(row.brandId ? { brandId: row.brandId } : {}),
      ...(row.teamId ? { team: row.teamName ?? row.teamId } : {}),
      graphics: pool.map((g) => {
        const template = g?.template && typeof g.template === 'object' ? (g.template as Record<string, unknown>) : {};
        return {
          id: g?.id,
          name: text(g?.name),
          type: g?.type,
          ...(typeof g?.graphicId === 'string' ? { graphicId: g.graphicId } : {}),
          ...(typeof g?.layer === 'number' ? { layer: g.layer } : {}),
          fields: fieldsView(template.fields),
        };
      }),
      cues: cues.map((c) => {
        const values = c?.values && typeof c.values === 'object' ? (c.values as Record<string, unknown>) : {};
        return {
          label: text(c?.label),
          graphic: c?.source === 'playout' ? null : (nameOf.get(c?.sourceId) ?? null),
          values: Object.fromEntries(Object.entries(values).flatMap(([k, v]) => {
            const short = sample(v);
            return short === undefined ? [] : [[k, short]];
          })),
        };
      }),
    },
  };
}

// ── the Supabase store ──────────────────────────────────────────────────────────────────

/** The design names a split team record's graphics carry (live-publishing G5). */
export function designRefs(graphics: unknown): string[] {
  if (!Array.isArray(graphics)) return [];
  const names = new Set<string>();
  for (const g of graphics) {
    const ref = g && typeof g === 'object' ? (g as Record<string, unknown>).designRef : undefined;
    if (typeof ref === 'string') names.add(ref);
  }
  return [...names];
}

/** A split record's graphics with each named design's fields where `productionView` reads them. */
export function withDesignFields(graphics: unknown, designs: Array<{ name: string; fields: unknown }>): unknown {
  if (!Array.isArray(graphics)) return graphics;
  const fieldsOf = new Map(designs.map((d) => [d.name, d.fields]));
  return graphics.map((g) => {
    if (!g || typeof g !== 'object' || typeof (g as Record<string, unknown>).designRef !== 'string') return g;
    const { designRef, ...rest } = g as Record<string, unknown>;
    return { ...rest, template: { fields: fieldsOf.get(designRef as string) } };
  });
}

/** A production row from either table; a team row carries its team. */
function productionRow(r: Record<string, unknown>): LibraryProductionRow {
  return { id: String(r.id), name: str(r.name), updatedAt: String(r.updated_at), brandId: str(r.brandId), ...(r.team_id ? { teamId: String(r.team_id) } : {}) };
}

export function supabaseLibraryStore(): LibraryStore & { productions(userId: string): Promise<ProductionRows> } {
  async function teamsOf(userId: string): Promise<LibraryTeamRow[]> {
    const db = await serviceRoleDb();
    const { data, error } = await db.from('team_members').select('role, team:teams(id, name)').eq('user_id', userId);
    if (error) throw new Error(error.message);
    return (data ?? []).flatMap((m) => {
      const team = (Array.isArray(m.team) ? m.team[0] : m.team) as { id?: string; name?: string } | null;
      return team?.id ? [{ id: team.id, name: team.name ?? '', role: String(m.role) }] : [];
    });
  }

  const docsOf = (db: SupabaseClient, userId: string) => (kind: string, columns: string) =>
    db.from('documents').select(columns).eq('user_id', userId).eq('kind', kind).eq('deleted', false).order('updated_at', { ascending: false }).limit(LIBRARY_SCAN_ROWS);
  const rowsOf = (r: { data: unknown; error: { message: string } | null }) => {
    if (r.error) throw new Error(r.error.message);
    return (r.data ?? []) as Array<Record<string, unknown>>;
  };

  async function productions(userId: string): Promise<ProductionRows> {
    const db = await serviceRoleDb();
    const teamsRead = teamsOf(userId);
    const [shows, teamShows] = (
      await Promise.all([
        docsOf(db, userId)('show', 'id, updated_at, name:body->>name, brandId:body->>brandId'),
        teamsRead.then(async (teams) =>
          teams.length
            ? await db.from('team_productions').select('id, team_id, updated_at, name:doc->>name, brandId:doc->>brandId').in('team_id', teams.map((t) => t.id)).order('updated_at', { ascending: false }).limit(LIBRARY_SCAN_ROWS)
            : { data: [], error: null },
        ),
      ])
    ).map(rowsOf);
    return {
      productions: [...teamShows, ...shows].map(productionRow),
      teams: await teamsRead,
      scanLimited: [shows, teamShows].some((r) => r.length >= LIBRARY_SCAN_ROWS),
    };
  }

  return {
    productions,

    async library(userId) {
      const docs = docsOf(await serviceRoleDb(), userId);
      const [graphicsRead, looksRead, held] = await Promise.all([
        docs('graphic', 'id, updated_at, name:body->>name, type:body->>type, folder:body->>folder'),
        docs('look', 'id, updated_at, name:body->>name, palette:body->brand->palette, fontId:body->brand->>fontId, customFont:body->brand->customFont->>family, logo:body->brand->logo->>path, notes:body->brand->>notes'),
        productions(userId),
      ]);
      const [graphics, looks] = [graphicsRead, looksRead].map(rowsOf);
      return {
        graphics: graphics.map((r) => ({ id: String(r.id), name: str(r.name), type: str(r.type), folder: str(r.folder), updatedAt: String(r.updated_at) })),
        brands: looks.map((r) => ({ id: String(r.id), name: str(r.name), palette: r.palette, fontId: str(r.fontId), customFont: str(r.customFont), logo: Boolean(r.logo), notes: str(r.notes) })),
        productions: held.productions,
        teams: held.teams,
        scanLimited: held.scanLimited || [graphics, looks].some((r) => r.length >= LIBRARY_SCAN_ROWS),
      };
    },

    async graphicFields(userId, ids) {
      if (ids.length === 0) return new Map();
      const db = await serviceRoleDb();
      const { data, error } = await db.from('documents').select('id, fields:body->template->fields').eq('user_id', userId).eq('kind', 'graphic').in('id', [...ids]);
      if (error) throw new Error(error.message);
      return new Map(((data ?? []) as Array<Record<string, unknown>>).map((r) => [String(r.id), r.fields]));
    },

    async production(userId, id) {
      const db = await serviceRoleDb();
      const [teams, personal] = await Promise.all([
        teamsOf(userId),
        db
          .from('documents')
          .select('id, updated_at, name:body->>name, brandId:body->>brandId, graphics:body->graphics, cues:body->cues, folders:body->folders, bindings:body->bindings')
          .eq('user_id', userId)
          .eq('kind', 'show')
          .eq('deleted', false)
          .eq('id', id)
          .maybeSingle(),
      ]);
      // The team's copy first: a moved production leaves a personal record of the same id.
      if (teams.length) {
        const { data, error } = await db
          .from('team_productions')
          .select('id, team_id, updated_at, name:doc->>name, brandId:doc->>brandId, graphics:doc->graphics, cues:doc->cues, folders:doc->folders, bindings:doc->bindings')
          .eq('id', id)
          .in('team_id', teams.map((t) => t.id))
          .maybeSingle();
        if (error) throw new Error(error.message);
        if (data) {
          const r = data as Record<string, unknown>;
          // A split record names its designs (live-publishing G5): read each named design's fields.
          const names = designRefs(r.graphics);
          let graphics = r.graphics;
          if (names.length) {
            const designs = await db.from('team_production_designs').select('name, fields:body->fields').eq('production_id', id).in('name', names);
            if (designs.error) throw new Error(designs.error.message);
            graphics = withDesignFields(r.graphics, (designs.data ?? []) as Array<{ name: string; fields: unknown }>);
          }
          return { ...productionRow(r), teamName: teams.find((t) => t.id === r.team_id)?.name, graphics, cues: r.cues, folders: r.folders, bindings: r.bindings };
        }
      }
      if (personal.error) throw new Error(personal.error.message);
      if (!personal.data) return null;
      const r = personal.data as Record<string, unknown>;
      return { ...productionRow(r), graphics: r.graphics, cues: r.cues, folders: r.folders, bindings: r.bindings };
    },
  };
}

// ── the tools ───────────────────────────────────────────────────────────────────────────

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;

export interface ReadToolsDeps {
  library?: LibraryStore;
  fetch?: typeof fetch;
  /** The account profile as `noacg profile` answers it (api/_lib/me/profile.ts `readProfile`). Passed
   *  in by mcp.ts, because profile.ts reads through the send tool's store, which imports this file. */
  profile?: (userId: string) => Promise<unknown>;
}

/** What a plain library call says to a grant made before `profile:read` existed. Connecting again
 *  adds it (connectorStore.ts `widenedPermissions`). */
export const PROFILE_RECONNECT = 'Connect NoaCG again (sign in and Allow) to share the profile: agent mode, default brand and favourite graphics.';
/** What it says when the profile could not be read this time. */
export const PROFILE_UNREADABLE = 'The profile could not be read this time; the library above is complete.';

export function createReadTools(deps: ReadToolsDeps = {}): McpTool[] {
  const store = deps.library ?? supabaseLibraryStore();
  return [
    {
      name: 'noacg_catalog',
      title: 'Find catalog designs',
      description:
        "Search NoaCG's ready-made broadcast graphics. Without arguments: every category and type. With a category or words: matching types with their fields and designs. Palettes and fonts come with every answer.",
      inputSchema: {
        type: 'object',
        properties: {
          category: { type: 'string', description: 'A category id or name' },
          query: { type: 'string', description: 'Words, e.g. "football score"' },
        },
        additionalProperties: false,
      },
      annotations: READ_ONLY,
      permission: null,
      async call(_principal, args, ctx) {
        const index = await readCatalogIndex(ctx.origin, deps.fetch);
        return result(searchCatalog(index, { category: text(args.category), query: text(args.query) }));
      },
    },
    {
      name: 'noacg_library',
      title: "Read the user's library",
      description:
        "The user's graphics, brands and productions, their own and their teams': names and ids, newest first; without arguments also their profile (agent mode, default brand, favourites). Fields come with a few graphics: search by name or pass a graphic id. Pass a production id for its graphics and cues. Never returns graphic code.",
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Words in a name, or a graphic id' },
          production: { type: 'string', description: 'A production id' },
        },
        additionalProperties: false,
      },
      annotations: READ_ONLY,
      permission: 'graphics:read',
      async call(principal, args) {
        const userId = principal.userId!;
        const wanted = text(args.production).trim();
        if (wanted) {
          const row = UUID.test(wanted) ? await store.production(userId, wanted) : null;
          if (!row) return refusal(`No production "${wanted}" in this user's library. noacg_library without arguments lists their productions.`);
          return result(productionView(row));
        }
        // Fields are read for a few answered graphics only: a stored field can hold an inlined file,
        // and a wide list with every field would cost the user thousands of tokens.
        const query = text(args.query);
        // The account profile rides on the plain call, the one a session starts with (spec D3), read
        // beside the library. A profile that cannot be read leaves the library answer as it was.
        const reading = query.trim() || !deps.profile ? null
          : permits(principal, 'profile:read') ? deps.profile(userId).catch((e: unknown) => {
            console.error('[connector] profile', e instanceof Error ? e.message : e);
            return PROFILE_UNREADABLE;
          })
            : Promise.resolve(PROFILE_RECONNECT);
        const library = libraryView(await store.library(userId), query);
        const view = reading ? { ...library, profile: await reading } : library;
        if (view.graphics.length > LIBRARY_FIELDS_UP_TO) return result(view);
        const fields = await store.graphicFields(userId, view.graphics.map((g) => g.id));
        return result({ ...view, graphics: view.graphics.map((g) => ({ ...g, fields: fieldsView(fields.get(g.id)) })) });
      },
    },
  ];
}
