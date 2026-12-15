// THE ACCOUNT PROFILE: what the user's agent reads before it makes anything
// (docs/work-specs/account-style-profile/spec.md, D2; #3435).
//
// One small record per account, beside the brands rather than inside one: the WORKING MODE the
// agent uses (the three ways of working in docs/work-specs/agent-polished-default/spec.md), the
// DEFAULT BRAND for new graphics, and the FAVOURITE graphics, each with an optional one-line note.
// Nothing else goes in it. The brands themselves stay saved looks (model/packets.ts); a brand's
// own notes are its tone.
//
// It lives in localStorage under this account's key and syncs as a per-account SINGLETON
// (backend/storage.ts), so it is the same in every browser the person signs in to and the server
// can hand it to their agent.
//
// IT MERGES, FIELD BY FIELD. A singleton gets no "(conflicted copy)", and a whole-record
// last-write-wins would let one browser's write erase another's: a new browser that picks a
// working mode before its first pull would push a profile with no favourites over the account's.
// So every field carries the time it was last set, a removed favourite stays as a dated
// tombstone, and two versions merge with the newer value winning PER FIELD and PER FAVOURITE
// (`mergeProfiles`, which the local provider applies to every pulled version, backend/storage.ts). Nothing is lost except
// an older value of the same field.

import { accountKey } from './accountScope';
import { EPOCH, FAVOURITE_NOTE_MAX, favouritesOf, isRecord, mergeProfiles, newestStamp, newId, normalizeProfile, sameContent, type AccountProfile, type Favourite, type WorkingMode } from './accountProfileShape';

export * from './accountProfileShape';

const PROFILE_KEY = 'spx-gfx-profile';
/** The old per-browser default-brand pointer (model/brand.ts). Read here, not imported, because
 *  brand.ts reads this module. */
const LEGACY_DEFAULT_BRAND_KEY = 'spx-gfx-default-brand';

function notifyDataChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('spx-data-changed'));
}

function readRaw(): unknown {
  try {
    const raw = localStorage.getItem(accountKey(PROFILE_KEY));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** This account's profile, or null when nothing has ever been set. Never writes. */
export function loadProfile(): AccountProfile | null {
  return normalizeProfile(readRaw());
}

/** A stored record of a version this build does not know is left alone, read-only
 *  (`root/version-every-persisted-format-ship-breaking`), never replaced by a new one. */
function storedIsNewer(): boolean {
  const raw = readRaw();
  return isRecord(raw) && raw.version !== 1;
}

/** Write the whole record as it is. False when it was not written: the stored record is a newer
 *  build's, or storage refused (full or unavailable). */
function saveProfileRecord(profile: AccountProfile): boolean {
  if (storedIsNewer()) return false;
  try {
    localStorage.setItem(accountKey(PROFILE_KEY), JSON.stringify(profile));
  } catch {
    return false;
  }
  notifyDataChanged();
  return true;
}

/**
 * THE SYNC SEAM'S PUT (backend/storage.ts): a version pulled from the cloud is MERGED with this
 * browser's, never written over it (header). A browser that has no profile yet but kept a default
 * brand of its own merges that in too, as `firstProfile` would. Throws when nothing was written -
 * a version this build cannot read, a stored one from a newer build, or a refused write - so the
 * sync engine keeps the pull owed and never pushes this browser's older version over the cloud's.
 */
export function applyPulledProfile(body: unknown): void {
  const theirs = normalizeProfile(body);
  if (!theirs) throw new Error('This profile was saved by a newer NoaCG. Reload the page to update.');
  const ours = loadProfile() ?? (legacyDefaultBrand() ? firstProfile() : null);
  const next = ours ? mergeProfiles(ours, theirs) : theirs;
  // A pull that changes nothing writes nothing, so it starts no further pass.
  if (ours && next.updatedAt === ours.updatedAt && sameContent(next, ours)) return;
  if (!saveProfileRecord(next)) {
    throw new Error(storedIsNewer() ? 'This profile was saved by a newer NoaCG. Reload the page to update.' : 'The profile could not be stored in this browser.');
  }
}

/** Calls back when ANOTHER TAB of this browser changes the profile (the `storage` event, which a
 *  tab never hears for its own writes; those dispatch `spx-data-changed`). The old default-brand
 *  pointer counts too, since it answers until the profile does. Answers the unsubscribe. */
export function subscribeProfile(onChange: () => void): () => void {
  const listener = (e: StorageEvent) => {
    if (e.key === null || e.key === accountKey(PROFILE_KEY) || e.key === accountKey(LEGACY_DEFAULT_BRAND_KEY)) onChange();
  };
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}

/** The sync seam's remove. */
export function clearProfile(): void {
  try {
    localStorage.removeItem(accountKey(PROFILE_KEY));
    notifyDataChanged();
  } catch {
    // Non-fatal.
  }
}

/** A profile's first version. A default brand this browser chose before the profile existed is
 *  carried into it, dated as old as can be, so the account and the agent learn it while any
 *  choice made since, anywhere, still wins the merge. */
function firstProfile(): AccountProfile {
  const profile: AccountProfile = { version: 1, id: newId(), favourites: [], updatedAt: EPOCH };
  const legacy = legacyDefaultBrand();
  if (legacy) {
    profile.defaultBrandId = legacy;
    profile.defaultBrandAt = EPOCH;
  }
  return profile;
}

function legacyDefaultBrand(): string | null {
  try {
    return localStorage.getItem(accountKey(LEGACY_DEFAULT_BRAND_KEY));
  } catch {
    return null;
  }
}

/** Change the profile: `change` gets a copy of the current one (or a first one) and stamps what it
 *  sets with `now`; the record is written whole. False when it was not written (a newer build's
 *  record is stored, or storage refused). */
function updateProfile(change: (profile: AccountProfile, now: string) => AccountProfile): boolean {
  if (storedIsNewer()) return false;
  const current = loadProfile() ?? firstProfile();
  // Later than anything already in it, not merely this device's clock: after a pull from a device
  // whose clock runs ahead, an edit made here must still be the newer value when the two merge.
  const now = new Date(Math.max(Date.now(), newestStamp(current) + 1)).toISOString();
  return saveProfileRecord({ ...change({ ...current, favourites: [...current.favourites] }, now), updatedAt: now });
}

export function setWorkingMode(mode: WorkingMode): void {
  updateProfile((p, now) => ({ ...p, mode, modeAt: now }));
}

/** The default brand, written to the profile. False when it was not written. */
export function setProfileDefaultBrand(lookId: string | null): boolean {
  return updateProfile((p, now) => ({ ...p, defaultBrandId: lookId, defaultBrandAt: now }));
}

export function favouriteOf(profile: AccountProfile | null, graphicId: string): Favourite | null {
  return favouritesOf(profile).find((f) => f.graphicId === graphicId) ?? null;
}

/** Star a graphic, or change its note when it is already starred. With no note given, a graphic
 *  already starred keeps the note it has: another tab, or another browser, may have written it
 *  since this one last looked. */
export function setFavourite(graphicId: string, note?: string): void {
  updateProfile((p, now) => {
    const kept = favouriteOf(p, graphicId)?.note ?? '';
    const clean = note === undefined ? kept : note.replace(/\s+/g, ' ').trim().slice(0, FAVOURITE_NOTE_MAX);
    return { ...p, favourites: [...p.favourites.filter((f) => f.graphicId !== graphicId), { graphicId, note: clean, at: now }] };
  });
}

export function removeFavourite(graphicId: string): void {
  if (!favouriteOf(loadProfile(), graphicId)) return;
  updateProfile((p, now) => ({
    ...p,
    favourites: [...p.favourites.filter((f) => f.graphicId !== graphicId), { graphicId, note: '', at: now, removed: true }],
  }));
}
