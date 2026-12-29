// THE OWED CUE EDIT: a typed cue edit not yet confirmed saved when the page may be going, kept in
// localStorage so a reload cannot drop it (live-publishing phase 3, repair 2).
//
// The page-hide save writes the production to the durable store, but IndexedDB takes tens of
// milliseconds to commit and a reload aborts every write still committing. localStorage is written
// synchronously and the next page reads it. One small record per production: the cue, the texts it
// may hold under the edit (`bases`: its text when the typing started, then each part of the typing
// handed to the store) and the typed text (`fields`). The production page takes it
// on its next visit (control/cueDraft.ts `recover`). Device-local, never synced, one key per
// account (accountScope.ts `ACCOUNT_LOCAL_KEYS`).

import { isCueDraftFields, type DraftCommitId } from './cueDraftCommit.ts';
import { accountKey, libraryAccount } from './accountScope.ts';

/** A cue's text, as a save writes it. */
export interface OwedCueText {
  label: string;
  note: string | null;
  values: Record<string, string>;
}

/** One production's record. */
export interface OwedCueEdit {
  cueId: string;
  bases: OwedCueText[];
  fields: OwedCueText;
  commit?: DraftCommitId;
  /** The text a recovery of earlier typing was writing over the first base as the page went. */
  recovering?: OwedCueText;
  retired?: true;
}

export const OWED_CUE_EDITS_KEY = 'spx-gfx-owed-cue-edits';
/** The stored format. A store of another version is never read, written over or cleared here. */
const VERSION = 1;

type Stored = { v: number; shows: Record<string, OwedCueEdit> };

function load(account: string | null): Stored | null {
  try {
    const raw = localStorage.getItem(accountKey(OWED_CUE_EDITS_KEY, account));
    if (!raw) return { v: VERSION, shows: {} };
    const s = JSON.parse(raw) as Partial<Stored> | null;
    if (!s || s.v !== VERSION || typeof s.shows !== 'object' || s.shows === null) return null;
    return { v: VERSION, shows: s.shows };
  } catch {
    return null;
  }
}

function save(s: Stored, account: string | null): void {
  try {
    const key = accountKey(OWED_CUE_EDITS_KEY, account);
    if (Object.keys(s.shows).length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(s));
  } catch {
    // No storage, or full: the store's own save is all there is, as before.
  }
}

const text = (t: unknown): OwedCueText | null => {
  const x = t as Partial<OwedCueText> | null;
  if (!x || typeof x.label !== 'string' || typeof x.values !== 'object' || x.values === null) return null;
  return { label: x.label, note: typeof x.note === 'string' ? x.note : null, values: { ...x.values } };
};

/** Record a production's owed edit, replacing any earlier one. Never throws. */
export function keepOwedCueEdit(showId: string, edit: OwedCueEdit, account = libraryAccount()): void {
  const s = load(account);
  if (!s) return;
  s.shows[showId] = edit;
  save(s, account);
}

/** A production's record, if a readable one is there. */
export function readOwedCueEdit(showId: string, account = libraryAccount()): OwedCueEdit | null {
  const e = load(account)?.shows[showId];
  if (!e || typeof e.cueId !== 'string') return null;
  const bases = Array.isArray(e.bases) ? e.bases.map(text) : [], fields = text(e.fields);
  if (!fields || bases.length === 0 || bases.some((b) => b === null)) return null;
  const commit = e.commit;
  if (commit !== undefined && (!commit || typeof commit.stream !== 'string'
    || !/^[a-f0-9-]{36}$/i.test(commit.stream) || !Number.isSafeInteger(commit.revision) || commit.revision < 1)) return null;
  return { cueId: e.cueId, bases: bases as OwedCueText[], fields,
    ...(commit && { commit: { stream: commit.stream, revision: commit.revision } }),
    ...(isCueDraftFields(e.recovering) && { recovering: text(e.recovering)! }),
    ...(e.retired === true && { retired: true }) };
}

/** Remove a production's record. Never throws. */
export function forgetOwedCueEdit(showId: string, account = libraryAccount()): void {
  const s = load(account);
  if (!s || !(showId in s.shows)) return;
  delete s.shows[showId];
  save(s, account);
}

/** Unknown local storage must not grant permission to delete needed commit proof. */
export function cueDraftReceiptUnused(showId: string, stream: string, account = libraryAccount()): boolean {
  const stored = load(account);
  if (!stored) return false;
  const edit = stored.shows[showId];
  return edit === undefined || (!!edit && typeof edit === 'object' && edit.commit?.stream !== stream);
}
