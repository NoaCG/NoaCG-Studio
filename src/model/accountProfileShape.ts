// THE ACCOUNT PROFILE'S SHAPE AND MERGE (docs/work-specs/account-style-profile/spec.md D2; #3435).
//
// Pure and import-free, so the server door (api/_lib/me/profile.ts) reads a stored profile exactly as
// the studio writes it. The browser store around it is model/accountProfile.ts, whose header says why
// the record merges field by field.

/** How the agent works with the user (agent-polished-default D6). Absent = never chosen, and the
 *  agent then just does it, which is that spec's default. */
export const WORKING_MODES = ['just-do-it', 'a-few-questions', 'interview'] as const;
export type WorkingMode = (typeof WORKING_MODES)[number];

export const WORKING_MODE_LABELS: Record<WorkingMode, string> = {
  'just-do-it': 'Just do it',
  'a-few-questions': 'Ask a few questions first',
  interview: 'Interview me',
};

/** A graphic the user starred, with the note their agent reads beside it. */
export interface Favourite {
  graphicId: string;
  /** One line, the user's own words ("the winner card: keep the gold edge"). May be empty. */
  note: string;
  /** When this entry last changed (ISO): starred, its note edited, or removed. */
  at: string;
  /** Unstarred. Kept, dated, so a merge with an older copy that still has the star does not bring
   *  it back. Readers skip it (`favouritesOf`). */
  removed?: true;
}

export interface AccountProfile {
  version: 1;
  /** Local id. The cloud row has a per-user id of its own; a singleton pairs by kind. */
  id: string;
  mode?: WorkingMode;
  modeAt?: string;
  /**
   * The saved look new graphics start from. ABSENT means the profile has never been told, so the
   * old per-browser pointer still answers (model/brand.ts `getDefaultBrandId`): a default chosen
   * before the profile existed keeps working. `null` means the user chose none.
   */
  defaultBrandId?: string | null;
  defaultBrandAt?: string;
  favourites: Favourite[];
  updatedAt: string;
}

/** The longest favourite note kept. A note is a line, not a brief. */
export const FAVOURITE_NOTE_MAX = 200;

export const EPOCH = '1970-01-01T00:00:00.000Z';

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** A v4 UUID, also where `crypto.randomUUID` is missing (plain-HTTP LAN hosts, CasparCG's CEF):
 *  model/id.ts `uuid`, inlined because this module imports nothing. */
export function newId(): string {
  const c = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0'));
  return `${h[0]}${h[1]}${h[2]}${h[3]}-${h[4]}${h[5]}-${h[6]}${h[7]}-${h[8]}${h[9]}-${h[10]}${h[11]}${h[12]}${h[13]}${h[14]}${h[15]}`;
}

const byTimeThenId = (a: Favourite, b: Favourite) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.graphicId < b.graphicId ? -1 : a.graphicId > b.graphicId ? 1 : 0);

/** A stored or synced body as a profile, dropping what is not one. Null when it is not a version-1
 *  profile. Shared by the local read, the sync seam and the server door, so the three agree. */
export function normalizeProfile(raw: unknown): AccountProfile | null {
  if (!isRecord(raw) || raw.version !== 1) return null;
  const byId = new Map<string, Favourite>();
  for (const f of Array.isArray(raw.favourites) ? raw.favourites : []) {
    if (!isRecord(f) || typeof f.graphicId !== 'string' || !f.graphicId) continue;
    const entry: Favourite = { graphicId: f.graphicId, note: (str(f.note) ?? '').slice(0, FAVOURITE_NOTE_MAX), at: str(f.at) ?? EPOCH };
    if (f.removed === true) entry.removed = true;
    const held = byId.get(entry.graphicId);
    if (!held || entry.at > held.at) byId.set(entry.graphicId, entry);
  }
  const profile: AccountProfile = {
    version: 1,
    id: str(raw.id) || newId(),
    favourites: [...byId.values()].sort(byTimeThenId),
    updatedAt: str(raw.updatedAt) ?? EPOCH,
  };
  if (typeof raw.mode === 'string' && (WORKING_MODES as readonly string[]).includes(raw.mode)) {
    profile.mode = raw.mode as WorkingMode;
    profile.modeAt = str(raw.modeAt) ?? EPOCH;
  }
  if (typeof raw.defaultBrandId === 'string' || raw.defaultBrandId === null) {
    profile.defaultBrandId = raw.defaultBrandId;
    profile.defaultBrandAt = str(raw.defaultBrandAt) ?? EPOCH;
  }
  return profile;
}

/** The favourites a reader shows: starred, oldest star first. */
export function favouritesOf(profile: AccountProfile | null): Favourite[] {
  return (profile?.favourites ?? []).filter((f) => !f.removed);
}

/** The newest time anything in this profile was set (ms since the epoch). */
export function newestStamp(profile: AccountProfile): number {
  const stamps = [profile.updatedAt, profile.modeAt, profile.defaultBrandAt, ...profile.favourites.map((f) => f.at)];
  return Math.max(0, ...stamps.map((s) => (s ? Date.parse(s) || 0 : 0)));
}

/** The same content, ignoring the record's own stamp and id. */
export function sameContent(a: AccountProfile, b: AccountProfile): boolean {
  const strip = ({ id: _id, updatedAt: _at, ...rest }: AccountProfile) => JSON.stringify(rest);
  return strip(a) === strip(b);
}

/** Which of two versions of one field or favourite wins: the newer; on a tie of times, the one
 *  that sorts last as JSON. Never "ours" on a tie: two browsers each keeping their own value
 *  would push it to each other forever, so both sides must pick the same one. */
function newer<T>(a: T, aAt: string, b: T, bAt: string): 'a' | 'b' {
  if (aAt !== bAt) return aAt > bAt ? 'a' : 'b';
  return JSON.stringify(a) >= JSON.stringify(b) ? 'a' : 'b';
}

/**
 * Two versions of the profile as one: per field and per favourite, the newer value wins, a tie
 * going the same way on both sides (`newer`). When the merge holds nothing `theirs` lacks, `theirs` is returned as it is (a pull
 * of it then simply lands). Otherwise the result is dated just after both, so the sync engine
 * reads it as a change on this side and sends it up, even when it equals `ours`: the other side
 * still lacks it. Deterministic, so two browsers merging the same pair agree.
 */
export function mergeProfiles(ours: AccountProfile, theirs: AccountProfile): AccountProfile {
  const merged: AccountProfile = { version: 1, id: ours.id, favourites: [], updatedAt: ours.updatedAt };
  const pick = <K extends 'mode' | 'defaultBrandId'>(field: K, stamp: 'modeAt' | 'defaultBrandAt') => {
    const a = ours[stamp];
    const b = theirs[stamp];
    const from = a === undefined ? (b === undefined ? null : theirs) : b === undefined ? ours : newer(ours[field], a, theirs[field], b) === 'a' ? ours : theirs;
    if (!from) return;
    (merged as unknown as Record<string, unknown>)[field] = from[field];
    merged[stamp] = from[stamp];
  };
  pick('mode', 'modeAt');
  pick('defaultBrandId', 'defaultBrandAt');
  const byId = new Map<string, Favourite>();
  for (const f of ours.favourites) byId.set(f.graphicId, f);
  for (const f of theirs.favourites) {
    const held = byId.get(f.graphicId);
    if (!held || newer(held, held.at, f, f.at) === 'b') byId.set(f.graphicId, f);
  }
  merged.favourites = [...byId.values()].sort(byTimeThenId);
  if (sameContent(merged, theirs)) return theirs;
  const after = Math.max(Date.parse(ours.updatedAt) || 0, Date.parse(theirs.updatedAt) || 0) + 1;
  merged.updatedAt = new Date(after).toISOString();
  return merged;
}
