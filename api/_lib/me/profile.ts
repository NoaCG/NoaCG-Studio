// GET /api/me/profile - THE ACCOUNT PROFILE, for the user's agent
// (docs/work-specs/account-style-profile/spec.md AC-2, D3; #3435).
//
//   GET                       key or session with `profile:read` -> 200 ProfileView
//   GET ?favourite=<id|name>  key or session with `profile:read` -> 200 FavouriteCopy
//
// The profile is what the studio's Settings and library stars write (src/model/accountProfile.ts):
// the working mode, the default brand and the favourite graphics with their notes. Answered beside
// every brand with its notes (a brand is a named style, D1), so one call at the start of a session
// tells the agent everything the account knows about how this person works. Short on purpose:
// `noacg profile` prints it whole at the start of every session.
//
// A favourite is copied by its own call: its design, assets inlined, so the agent can adapt a copy
// and save it as a new graphic. The original is never written here; this route writes nothing.
//
// `profile:read` is its own consent line (`noacg login`, the connector's consent page). A key
// minted before it existed keeps exactly what it had and is told to log in again.

import type { SupabaseClient } from '@supabase/supabase-js';
import { apiError, json } from '../http.js';
import { checkAgentProfileRateLimit } from '../rateLimit.js';
import { agentAccessConfigured, serviceRoleDb, type AgentAccessStore } from '../agentAccessStore.js';
import { resolvePrincipal } from '../principal.js';
import { Refusal, supabaseSendStore, TooLarge, withAssetData, type SendStore } from './connectorSend.js';
import { permits } from '../../../src/entitlements/permissions.js';
import { favouritesOf, normalizeProfile, WORKING_MODES, type WorkingMode } from '../../../src/model/accountProfileShape.js';

/** One brand as the agent reads it: the colours and face to use, and the person's own words. */
export interface ProfileBrand {
  id: string;
  name: string;
  /** "How should graphics in this brand look?" - the brand's tone (spec D1). */
  notes?: string;
  colors?: { accent?: string; text?: string; panel?: string };
  font?: string;
  logo?: true;
}

export interface ProfileFavourite {
  id: string;
  name: string;
  type: string;
  note?: string;
}

export interface ProfileView {
  /** How the agent works with this person; 'just-do-it' when they never chose. */
  mode: WorkingMode;
  /** Whether the person chose the mode, or it is the default. */
  modeChosen: boolean;
  defaultBrand: { id: string; name: string } | null;
  brands: ProfileBrand[];
  favourites: ProfileFavourite[];
}

export interface FavouriteCopy {
  graphic: ProfileFavourite;
  /** The stored template (model/types.ts SpxTemplate), every asset as a data URL. */
  template: Record<string, unknown>;
}

export interface ProfileBrandRow {
  id: string;
  name: string | null;
  palette: unknown;
  fontId: string | null;
  customFont: string | null;
  logo: boolean;
  notes: string | null;
}

export interface ProfileGraphicRow {
  id: string;
  name: string | null;
  type: string | null;
}

/** The reads behind the profile. Every method is scoped by the user id it is given. */
export interface ProfileStore {
  /** The stored profile body, or null when the account has none. */
  profile(userId: string): Promise<unknown>;
  brands(userId: string): Promise<ProfileBrandRow[]>;
  /** The user's live graphics among these ids (deleted and other accounts' are absent). */
  graphics(userId: string, ids: readonly string[]): Promise<ProfileGraphicRow[]>;
  template(userId: string, id: string): Promise<Record<string, unknown> | null>;
  asset: SendStore['asset'];
}

/** At most this many bytes of a copied favourite go in one answer: the platform's response cap
 *  is about 4.5 MB, and the copy is JSON with its files inlined. */
export const MAX_FAVOURITE_COPY_BYTES = 4_000_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A brand row as the agent reads it. Pure. */
function brandView(r: ProfileBrandRow): ProfileBrand {
  const palette = isRecord(r.palette) ? r.palette : {};
  const colors = { accent: str(palette.accent), text: str(palette.text), panel: str(palette.panel) };
  const font = r.customFont ?? r.fontId ?? undefined;
  return {
    id: r.id,
    name: r.name ?? '',
    ...(r.notes ? { notes: r.notes } : {}),
    ...(colors.accent || colors.text || colors.panel ? { colors: JSON.parse(JSON.stringify(colors)) as ProfileBrand['colors'] } : {}),
    ...(font ? { font } : {}),
    ...(r.logo ? { logo: true as const } : {}),
  };
}

/** The profile as the agent reads it, from the stored body and the rows it names. Pure. */
export function profileView(body: unknown, brands: ProfileBrandRow[], graphics: ProfileGraphicRow[]): ProfileView {
  const profile = normalizeProfile(body);
  const byId = new Map(graphics.map((g) => [g.id, g]));
  const favourites = favouritesOf(profile).flatMap((f): ProfileFavourite[] => {
    const g = byId.get(f.graphicId);
    // A favourite whose graphic was deleted is simply not one any more.
    return g ? [{ id: g.id, name: g.name ?? '', type: g.type ?? '', ...(f.note ? { note: f.note } : {}) }] : [];
  });
  const defaultBrand = brands.find((b) => b.id === profile?.defaultBrandId);
  return {
    mode: profile?.mode ?? WORKING_MODES[0],
    modeChosen: Boolean(profile?.mode),
    defaultBrand: defaultBrand ? { id: defaultBrand.id, name: defaultBrand.name ?? '' } : null,
    brands: brands.map(brandView),
    favourites,
  };
}

/** The favourite a request names: its id, or its name ignoring case. Pure. */
export function pickFavourite(favourites: ProfileFavourite[], wanted: string): { found: ProfileFavourite } | { refused: string } {
  const w = wanted.trim();
  const byId = favourites.find((f) => f.id === w);
  if (byId) return { found: byId };
  const named = favourites.filter((f) => f.name.toLowerCase() === w.toLowerCase());
  if (named.length === 1) return { found: named[0] };
  const list = favourites.map((f) => `"${f.name}" (${f.id})`).join(', ') || 'none';
  if (named.length > 1) return { refused: `Several favourites are named "${w}". Name one by id: ${list}.` };
  return { refused: `No favourite "${w}". Favourites: ${list}. Star a graphic in the NoaCG library to add one.` };
}

const NO_PROFILE_SCOPE = 'This key may not read your profile. Run `noacg login` again and allow reading your profile.';

export function supabaseProfileStore(): ProfileStore {
  const send = supabaseSendStore();
  /** The user's live documents of one kind. Not async: a query builder is a thenable, so returning
   *  it from an async function would run the query before the caller's filters. */
  const docs = (db: SupabaseClient, userId: string, kind: string, columns: string) =>
    db.from('documents').select(columns).eq('user_id', userId).eq('kind', kind).eq('deleted', false);
  const rows = (r: { data: unknown; error: { message: string } | null }) => {
    if (r.error) throw new Error(r.error.message);
    return (r.data ?? []) as unknown as Array<Record<string, unknown>>;
  };
  return {
    async profile(userId) {
      const found = rows(await docs(await serviceRoleDb(), userId, 'profile', 'body').limit(1));
      return found[0]?.body ?? null;
    },
    async brands(userId) {
      const columns = 'id, name:body->>name, palette:body->brand->palette, fontId:body->brand->>fontId, customFont:body->brand->customFont->>family, logo:body->brand->logo->>path, notes:body->brand->>notes';
      const found = rows(await docs(await serviceRoleDb(), userId, 'look', columns).order('updated_at', { ascending: false }));
      return found.map((r) => ({ id: String(r.id), name: str(r.name) ?? null, palette: r.palette, fontId: str(r.fontId) ?? null, customFont: str(r.customFont) ?? null, logo: Boolean(r.logo), notes: str(r.notes) ?? null }));
    },
    async graphics(userId, ids) {
      if (ids.length === 0) return [];
      const found = rows(await docs(await serviceRoleDb(), userId, 'graphic', 'id, name:body->>name, type:body->>type').in('id', [...ids]));
      return found.map((r) => ({ id: String(r.id), name: str(r.name) ?? null, type: str(r.type) ?? null }));
    },
    async template(userId, id) {
      const found = rows(await docs(await serviceRoleDb(), userId, 'graphic', 'template:body->template').eq('id', id).limit(1));
      return isRecord(found[0]?.template) ? found[0].template : null;
    },
    asset: (userId, key) => send.asset(userId, key),
  };
}

export interface ProfileDeps {
  store?: AgentAccessStore;
  profiles?: ProfileStore;
  configured?: () => boolean;
}

/** The profile view for a user, read through `profiles`. Shared with the connector's library tool. */
export async function readProfile(profiles: ProfileStore, userId: string): Promise<ProfileView> {
  const body = await profiles.profile(userId);
  // Only ids a library record can have reach the query: the body is the client's, and one id that
  // is not a uuid would fail the whole read (22P02).
  const ids = favouritesOf(normalizeProfile(body)).map((f) => f.graphicId).filter((id) => UUID.test(id));
  const [brands, graphics] = await Promise.all([profiles.brands(userId), profiles.graphics(userId, ids)]);
  return profileView(body, brands, graphics);
}

export function createProfileHandler(deps: ProfileDeps = {}): { fetch(req: Request): Promise<Response> } {
  const configured = deps.configured ?? agentAccessConfigured;
  const profilesOf = (): ProfileStore => deps.profiles ?? supabaseProfileStore();
  return {
    async fetch(req: Request): Promise<Response> {
      if (req.method !== 'GET') return apiError('invalid', `${req.method} not allowed`, 405);
      if (!configured()) return apiError('unavailable', 'This NoaCG has no account backend, so there is no profile here.', 503);
      const limited = checkAgentProfileRateLimit(req);
      if (limited) return apiError('rate_limited', 'Too many requests - slow down.', 429, {}, { 'retry-after': String(limited.retryAfterSec) });
      try {
        const principal = await resolvePrincipal(req, { store: deps.store, configured });
        if (!principal.userId) return apiError('unauthorized', 'Not signed in - run `noacg login`, or set NOACG_AGENT_KEY.', 401);
        if (!permits(principal, 'profile:read')) {
          // A key without the line can get it by logging in again; an account whose plan has no
          // cloud library cannot, and is not told to try.
          const scoped = principal.granted === null || principal.granted.includes('profile:read');
          return apiError('forbidden', scoped ? 'This account has no cloud library here, so there is no profile to read.' : NO_PROFILE_SCOPE, 403);
        }
        const profiles = profilesOf();
        const view = await readProfile(profiles, principal.userId);
        const wanted = new URL(req.url).searchParams.get('favourite');
        if (wanted === null) return json(view);
        if (!wanted.trim()) return apiError('invalid', 'Name the favourite to copy: `?favourite=<name or id>`.', 400);

        const picked = pickFavourite(view.favourites, wanted);
        if ('refused' in picked) return apiError('not_found', picked.refused, 404);
        const stored = await profiles.template(principal.userId, picked.found.id);
        if (!stored) return apiError('not_found', `The favourite "${picked.found.name}" is no longer in the library.`, 404);
        let template: Record<string, unknown>;
        const tooLarge = () => apiError('too_large', `"${picked.found.name}" is too large to copy here with its files. Export it from the NoaCG library instead.`, 413);
        try {
          // Downloads stop as soon as the files alone pass the cap, so a starred graphic carrying a
          // video is refused without the function holding all of it.
          template = await withAssetData(stored, principal.userId, profiles, `"${picked.found.name}"`, MAX_FAVOURITE_COPY_BYTES);
        } catch (e) {
          if (e instanceof TooLarge) return tooLarge();
          if (e instanceof Refusal) return apiError('unavailable', e.message.replace(/send again\.$/, 'copy it again.'), 409);
          throw e;
        }
        const copy: FavouriteCopy = { graphic: picked.found, template };
        const body = JSON.stringify(copy);
        if (Buffer.byteLength(body) > MAX_FAVOURITE_COPY_BYTES) return tooLarge();
        return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
      } catch (e) {
        console.error('[profile]', e instanceof Error ? e.message : e);
        return apiError('internal', 'The profile could not be read - try again.', 500);
      }
    },
  };
}

export default createProfileHandler();
