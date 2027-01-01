// Team productions - the client half of docs/TEAMS_PLAN.md §7 stage 4: list the productions every
// team you are in holds, move one of yours into a team, save edits over compare-and-swap, and let
// the team owner delete one.
//
// WHAT LIVES WHERE. The server row (`team_productions`, migration 0054) is the authority. This tab
// holds a copy in model/teamShows.ts, so the ordinary production page can edit it through the same
// mutators a personal production uses. A local edit is retained in the account-scoped durable
// outbox before the save pump writes it with `team_production_save`. Nothing here touches the LWW
// sync engine - a team record is not one of `SYNC_KINDS`, and `loadAllShows` never returns one.
//
// "APPEARS IMMEDIATELY" IS A PROMISE ABOUT A PERSON WHO WAS JUST INVITED. Somebody who joins a
// team from a link, or whose teammate has just moved a production in, must find it on Home without
// searching or reloading. So the list is fetched the moment a session exists, again on every
// return to the tab, straight after this tab joins, leaves or moves anything, and on a short
// timer while the tab is in view. The timer asks only for each row's id and token; a document is
// fetched only when its token moved, so a quiet team costs three small reads per tick.
//
// OFFLINE THIS CANNOT RUN. Every verb begins at `getSupabase()`, null without a backend, and the
// controller is only started by components/teams/TeamSync.tsx behind `useTeamsAvailable()`.

import { CLOUD_NO_ANSWER, cloudFailureWords, getSupabase, hasSession, NO_SESSION } from './supabase';
import { listMyTeamMembers, listMyTeams, toMember, toTeam, type MemberRow, type Team, type TeamMember, type TeamRow } from './teams';
import { deleteShow, readablePersonalShowIds, separateMergedScenes, type Show } from '../model/shows';
import {
  applyServerTeamShow,
  applyServerTeamShows,
  clearTeamShows,
  loadTeamShows,
  onTeamShowEdit,
  removeTeamShow,
  setTeamShowsStatus,
} from '../model/teamShows';
import { guardMergedCueDrafts, mergeTeamShow, putOver, type TeamCueDraftText } from '../model/teamShowMerge';
import { settleGraphics } from '../model/copySettle';
import { canAuthorAccount, commitDurableKey, isDurableStoreActive, libraryInUse } from '../model/durableStore';
import { libraryHasArrived } from './sync';
import { acknowledgeTeamEdit, forgetTeamEdit, outboxTab, pendingTeamEdits, retainTeamEdit, takeOverTeamEdit, type PendingTeamEdit } from '../model/teamOutbox';
import { pressed, type CuePress } from '../model/cuePress';
import { cueTextKey, replaceRundown, rundownView, sameOutsideRundown, sameRundown, RUNDOWN_CHANGED, type RundownSlice } from '../model/rundownHistory';
import { blobToDataUrl, classifyAssetRefusal, dataUrlToBlob, externalizeSharedAssets, rehydrateSharedAssets, StoredKeys } from './assets';
import { backoffDelay } from './pacing';
import { createReadLog } from './readLog';
import { applyPatch, applyToMap, diff, PatchRefused, storedMap, type PatchOp, type UnitMap } from './unitPatch';
import { noteWritten, partialWritesOn, unitPace } from './partialWrites';
import { forgetDesigns, resolveRecord, savesSplit, splitRecord, type DesignServer } from './teamDesigns';

export interface TeamRundownReceipt {
  owner: object | null;
  token: string | null;
  id: string;
  draftLineage?: symbol;
}
export function beginTeamRundownEdit(id: string): TeamRundownReceipt {
  return { owner: running, token: server.get(id)?.token ?? null, id };
}
/** Capture the lineage synchronously with the draft's checked outbox write. */
export function bindTeamCueDraft(receipt: TeamRundownReceipt, cueId: string, text: string): void {
  if (receipt.owner !== running) return;
  receipt.draftLineage = localCueDrafts.get(receipt.id)?.find(draft => draft.cueId === cueId && draft.after === text)?.lineage;
}

/** A clean global saving flag alone cannot acknowledge a specific edit. */
export async function commitTeamRundownEdit(receipt: TeamRundownReceipt, meant: () => RundownSlice): Promise<string | null> {
  const error = await flushTeamProduction(receipt.id);
  if (error) return error;
  const known = server.get(receipt.id), local = loadTeamShows().find(s => s.id === receipt.id);
  if (receipt.owner !== running || !receipt.token || !known || known.token === receipt.token) return 'This rundown save has not been confirmed.';
  // Read after the wait: a press of this page meanwhile belongs to it.
  const intended = meant();
  if (!local || !sameRundown(rundownView(known.doc), intended) || !sameRundown(rundownView(local), intended)) return RUNDOWN_CHANGED;
  return null;
}

export function confirmedTeamCueText(receipt: TeamRundownReceipt, cueId: string, text: string): string | null {
  const known = server.get(receipt.id);
  if (!known || !receipt.token || receipt.owner !== running || known.token === receipt.token) return null;
  const actual = cueTextKey(known.doc, cueId);
  return actual === text || known.normalizedCueDrafts?.some(draft =>
    draft.cueId === cueId && draft.lineage === receipt.draftLineage
    && draft[submittedText] === text && draft.after === actual) ? actual : null;
}

export interface TeamRestoreResult { status: 'saved' | 'refused' | 'failed'; error: string | null }
/** Share the save pump's lock, but never merge an inverse onto somebody else's rundown. */
export async function restoreTeamRundown(
  id: string, expected: RundownSlice, replacement: RundownSlice, stillValid: () => boolean,
  /** This page's presses since this began (model/cuePress.ts): they are put over the inverse. */
  presses: () => readonly CuePress[] = () => [],
): Promise<TeamRestoreResult> {
  const owner = running;
  const refused = (error: string): TeamRestoreResult => ({ status: 'refused', error });
  const valid = () => owner === running && !!owner && owner.userId === libraryInUse() && canAuthorAccount() && stillValid();
  if (!valid()) return refused('The editing session changed. Undo was not saved.');
  if (dirty.has(id) || inflight.has(id) || state.saving[id]) return refused('Wait for this team production to finish saving.');
  const known = server.get(id), local = loadTeamShows().find(s => s.id === id);
  if (!known || !local || !sameRundown(rundownView(local), expected) || !sameRundown(rundownView(known.doc), expected)) return refused(RUNDOWN_CHANGED);
  inflight.add(id);
  setSaving(id, 'pending');
  let base = known.doc, token = known.token, began = loadTeamShows().find(s => s.id === id);
  const over = <T extends { cues?: Show['cues'] }>(record: T): T => presses().reduce(pressed, record);
  /** Nothing here but what this began with and this page's presses since. An edit beside the rundown (the
   *  production's name, its data) waits with a press for the ordinary save, which merges it. */
  const ours = (show: Show | undefined): show is Show =>
    !!show && (!dirty.has(id) || (presses().length > 0 && !!began && sameOutsideRundown(show, began))) && sameRundown(rundownView(show), over(expected));
  let sent: RundownSlice | null = null;
  /** The server holds the inverse: it is the base from here on, also of the edit kept for a reload
   *  (`scheduleSave`, below). */
  const accept = (doc: Show, answer: { updatedAt: string; updatedBy: string | null }): TeamRestoreResult => {
    server.set(id, { token: answer.updatedAt, doc: teamDoc(doc), updatedBy: answer.updatedBy, teamId: known.teamId });
    setState({ heads: { ...state.heads, [id]: { id, teamId: known.teamId, updatedAt: answer.updatedAt, updatedBy: answer.updatedBy } } });
    applyServerTeamShow(over({ ...doc, teamId: known.teamId }));
    return { status: 'saved', error: null };
  };
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const now = loadTeamShows().find(s => s.id === id);
      if (!valid() || !ours(now)) return refused(RUNDOWN_CHANGED);
      const next = replaceRundown({ ...base, teamId: known.teamId }, expected, replacement);
      if (!next.show) return refused(next.refused!);
      const { answer, error } = await saveTeamProduction(id, token, teamDoc(next.show), known.teamId);
      if (!valid()) return refused('The editing session changed. Undo history was cleared.');
      if (!answer) {
        // The server may have taken it all the same: asked once more, it answers with what it holds.
        if (sent || cloudFailureWords(error ?? '') !== CLOUD_NO_ANSWER) return { status: 'failed', error: error ?? 'Undo was not saved to the team.' };
        sent = rundownView(teamDoc(next.show));
        attempt--;
        continue;
      }
      const current = loadTeamShows().find(s => s.id === id);
      if (answer.saved) {
        // Keep the old base/token if newer work is waiting. Its ordinary save must encounter
        // this accepted inverse as a CAS conflict and merge that newer work onto it.
        if (!ours(current)) return refused(RUNDOWN_CHANGED);
        return accept(next.show, answer);
      }
      // A newer local edit keeps its old base for the normal merge pump; do not adopt over it.
      if (!ours(current)) return refused(RUNDOWN_CHANGED);
      if (!answer.doc || answer.doc.version !== 2 || !Array.isArray(answer.doc.graphics)) return { status: 'failed', error: 'The team revision could not be read safely.' };
      const fresh = teamDoc(teamRecord(answer.doc, { id, team_id: known.teamId, updated_at: answer.updatedAt, updated_by: answer.updatedBy }));
      if (sent && sameRundown(rundownView(fresh), sent)) return accept(fresh, answer);
      server.set(id, { token: answer.updatedAt, doc: fresh, updatedBy: answer.updatedBy, teamId: known.teamId });
      applyServerTeamShow(over({ ...fresh, teamId: known.teamId }));
      setState({ heads: { ...state.heads, [id]: { id, teamId: known.teamId, updatedAt: answer.updatedAt, updatedBy: answer.updatedBy } } });
      if (!sameRundown(rundownView(fresh), expected)) return refused(RUNDOWN_CHANGED);
      began = loadTeamShows().find(s => s.id === id);
      base = fresh; token = answer.updatedAt;
    }
    return refused('The team production keeps changing. Try again after it settles.');
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : 'Undo was not saved to the team.' };
  } finally {
    if (owner === running) {
      inflight.delete(id);
      setSaving(id, dirty.has(id) ? 'pending' : null);
      if (dirty.has(id)) scheduleSave(id);
    }
  }
}

/** A row of `team_productions` without its document - what the poll asks for. */
export interface TeamProductionHead {
  id: string;
  teamId: string;
  /** The compare-and-swap token, EXACTLY as the server wrote it. 0054 truncates it to
   *  milliseconds so a Date round trip would be lossless, but it is never re-formatted here
   *  anyway: the string that came back is the string that goes back. */
  updatedAt: string;
  /** Who saved last, or null for a former member (0054: `on delete set null`). */
  updatedBy: string | null;
}

interface HeadRow {
  id: string;
  team_id: string;
  updated_at: string;
  updated_by: string | null;
}

interface DocRow extends HeadRow {
  doc: Show;
  /** The record form (G5): null whole, 1 split. Read only once the server has it. */
  doc_form?: number | null;
}

const toHead = (row: HeadRow): TeamProductionHead => ({
  id: row.id,
  teamId: row.team_id,
  updatedAt: row.updated_at,
  updatedBy: row.updated_by,
});

/** The document as the SERVER stores it: the Show record without `teamId`, whose authority is
 *  the row's own column. */
export function teamDoc(show: Show): Show {
  const { teamId: _column, ...doc } = show;
  return doc;
}

/** The record as this tab holds it: the stored document, keyed by the row's id, stamped with the
 *  row's team. The id is taken from the row rather than trusted from inside the document. */
function teamRecord(doc: Show, row: HeadRow): Show {
  return {
    ...doc,
    id: row.id,
    version: 2,
    graphics: Array.isArray(doc?.graphics) ? doc.graphics : [],
    updatedAt: doc?.updatedAt || row.updated_at,
    teamId: row.team_id,
  };
}

// ── The assets ──────────────────────────────────────────────────────────────────────────────────
//
// This tab always holds real data URLs, and the row holds `spx-storage:` references, so a save stops
// rewriting megabytes (docs/work-specs/team-save-load/spec.md). Migration 0106 lets the team's
// members read and write `team/<team id>/` in the bucket personal sync uses.

const ASSET_BUCKET = 'user-assets';
/** What this session already holds in Storage, by key. A save re-walks every asset; only a new one
 *  goes up the wire, and a document a teammate changed downloads only what is new to this tab. */
const knownAssets = new Map<string, string>();
/** Which of them Storage was seen to hold lately. An older one is checked or sent again. */
let storedAssets = new StoredKeys();
/** Keys Storage refused for a reason retrying will not fix. They stay inline this session. */
const refusedAssets = new Set<string>();

type Backend = NonNullable<Awaited<ReturnType<typeof getSupabase>>>;

/** A document without its files. A file that will not upload stays inline: a larger save, never a
 *  lost one. */
function withoutAssets(sb: Backend, doc: unknown, teamId: string, strongKeys = false): Promise<unknown> {
  return externalizeSharedAssets(doc, `team/${teamId}`, async (key, dataUrl) => {
    if (storedAssets.has(key)) return true;
    if (refusedAssets.has(key)) return false;
    try {
      // EACH IMAGE ONCE (live-publishing G4 section 3, R7): bytes Storage holds are not sent again.
      if (key.includes('/s256-') || storedAssets.seen(key)) {
        const held = await sb.storage.from(ASSET_BUCKET).exists(key).catch(() => ({ data: false }));
        if (held.data === true) {
          knownAssets.set(key, dataUrl);
          storedAssets.add(key);
          return true;
        }
      }
      const blob = dataUrlToBlob(dataUrl);
      const { error } = await sb.storage.from(ASSET_BUCKET).upload(key, blob, { contentType: blob.type, upsert: false });
      // 409: a teammate already uploaded these bytes.
      if (error && String((error as { statusCode?: unknown }).statusCode) !== '409') {
        if (classifyAssetRefusal(error)) refusedAssets.add(key);
        return false;
      }
      knownAssets.set(key, dataUrl);
      storedAssets.add(key);
      return true;
    } catch {
      return false;
    }
  }, strongKeys);
}

/** A stored document with its files back. Throws when a download fails, so the read is retried with
 *  what is on screen intact; an object that is really gone keeps its reference. Only this team's
 *  folder is read: a member could write any key into a shared document, and this account's rights
 *  would fetch a file from its own folder, which its next save would then copy to the team. */
async function withAssets(sb: Backend, doc: Show, teamId: string): Promise<Show> {
  return await rehydrateSharedAssets(doc, async (key) => {
    if (!key.startsWith(`team/${teamId}/`)) return null;
    const known = knownAssets.get(key);
    if (known) return known;
    const { data, error } = await sb.storage.from(ASSET_BUCKET).download(key);
    if (data) {
      const dataUrl = await blobToDataUrl(data);
      knownAssets.set(key, dataUrl);
      storedAssets.add(key);
      return dataUrl;
    }
    const { statusCode, message } = (error ?? {}) as { statusCode?: unknown; message?: unknown };
    if (String(statusCode) === '404' || /not found/i.test(String(message))) return null;
    throw new Error(`A file in this team production could not be read: ${String(message ?? 'no answer')}`);
  }) as Show;
}

// ── The designs (live-publishing G5) ────────────────────────────────────────────────────────────
//
// A team record may name its graphics' designs (`designRef`) instead of carrying them, each design
// stored once per production (migration 0126). This tab always holds whole records: every record it
// receives is made whole before anything sees it (`resolveRecord`), and a save splits the record
// (`splitRecord`) only while the server has the designs and its `team_designs` switch is on.

const DESIGNS_READ_EVERY_MS = 30_000;
/** null until the first answer; false while the server has no `team_designs_state` (before 0126).
 *  Asked again every 30 s whatever it answered, so a page opened before the migration is applied
 *  starts saving split once it is (G5 section 7). */
let designsInstalled: boolean | null = null;
let designsOn = false;
let designsAt = 0;
let designsAsking: Promise<string | null> | null = null;

/** Read `team_designs_state()` when it is due. Answers an error message only while installation is
 *  still unknown: a team fetch then fails like a read error and is retried with the read backoff
 *  (G5 section 3). Later failures keep the last answer. */
async function designsReady(sb: Backend, now = Date.now()): Promise<string | null> {
  if (designsInstalled !== null && now - designsAt < DESIGNS_READ_EVERY_MS) return null;
  designsAsking ??= (async () => {
    try {
      const { data, error } = await sb.rpc('team_designs_state');
      if (error) {
        if (error.code === 'PGRST202') {
          designsInstalled = false;
          designsAt = Date.now();
          return null;
        }
        return designsInstalled === null ? error.message : null;
      }
      const state = (data ?? {}) as { installed?: unknown; on?: unknown };
      designsInstalled = state.installed === true;
      designsOn = state.on === true;
      designsAt = Date.now();
      return null;
    } catch (failed) {
      return designsInstalled === null ? (failed instanceof Error ? failed.message : String(failed)) : null;
    } finally {
      designsAsking = null;
    }
  })();
  return designsAsking;
}

/** Saves are split while the server has the designs, the switch is on, and this page can name its
 *  images by content (Web Crypto; G5 R10). */
function splittingSaves(): boolean {
  return savesSplit({ installed: designsInstalled, on: designsOn, webCrypto: !!(globalThis as { crypto?: { subtle?: unknown } }).crypto?.subtle });
}

function designServer(sb: Backend): DesignServer {
  return {
    async put(id, bodies) {
      const { data, error } = await sb.rpc('team_designs_put', { p_id: id, p_bodies: bodies });
      if (error) throw new Error(error.message);
      return (data ?? []) as string[];
    },
    async read(id, names) {
      const { data, error } = await sb.rpc('team_designs_read', { p_id: id, p_names: names });
      if (error) throw new Error(error.message);
      return (data ?? []) as { name: string; body: Record<string, unknown> }[];
    },
  };
}

/** A record as the server answered it, whole and with its files back. */
async function receivedRecord(sb: Backend, id: string, doc: Show, form: number | null | undefined, teamId: string): Promise<Show> {
  return await withAssets(sb, await resolveRecord(id, doc, designsInstalled ? (form ?? null) : undefined, designServer(sb)), teamId);
}

// ── The verbs ───────────────────────────────────────────────────────────────────────────────────

/** Every team production this account can see - RLS (`team_productions_member_select`) is the
 *  filter, so a team you are not in contributes nothing rather than erroring. */
export async function listTeamProductionHeads(): Promise<{ heads: TeamProductionHead[]; error: string | null }> {
  const sb = await getSupabase();
  if (!sb) return { heads: [], error: null };
  if (!(await hasSession(sb))) return { heads: [], error: NO_SESSION };
  const { data, error } = await sb
    .from('team_productions')
    .select('id, team_id, updated_at, updated_by')
    .order('created_at', { ascending: true });
  if (error) return { heads: [], error: error.message || 'The team productions could not be loaded.' };
  return { heads: ((data ?? []) as HeadRow[]).map(toHead), error: null };
}

interface TeamOverview {
  teams: Team[];
  members: TeamMember[];
  heads: TeamProductionHead[];
  error: string | null;
}

/** False once the server has said it has no `team_overview`: an instance behind on migrations. */
let overviewInstalled = true;

/** Everything a pass reads of the account's teams, in one request (0192). The three lists answer the
 *  same rows, but without a filter: each costs the server more with every team that exists (#4318). */
async function readTeamOverview(): Promise<TeamOverview> {
  const failed = (error: string | null): TeamOverview => ({ teams: [], members: [], heads: [], error });
  const unread = 'Your teams could not be loaded.';
  const sb = await getSupabase();
  if (!sb) return failed(null);
  if (overviewInstalled) {
    if (!(await hasSession(sb))) return failed(NO_SESSION);
    const { data, error } = await sb.rpc('team_overview', {}, { get: true }); // a GET, so the library asks again after a network blip
    if (!error) {
      const held = data as { teams: TeamRow[]; members: MemberRow[]; productions: HeadRow[] } | null;
      if (!Array.isArray(held?.teams) || !Array.isArray(held.members) || !Array.isArray(held.productions)) return failed(unread);
      return { teams: held.teams.map(toTeam), members: held.members.map(toMember), heads: held.productions.map(toHead), error: null };
    }
    // An answer from in front of the database may carry no message, and no message reads as no error.
    if (error.code !== 'PGRST202') return failed(error.message || unread);
    overviewInstalled = false;
  }
  const [teams, members, heads] = await Promise.all([listMyTeams(), listMyTeamMembers(), listTeamProductionHeads()]);
  const errors = [teams.error, members.error, heads.error].filter((e) => e !== null);
  return { teams: teams.teams, members: members.members, heads: heads.heads, error: errors.find((e) => e !== NO_SESSION) ?? errors[0] ?? null };
}

/** How many productions one question names: they travel in the URL, and the next read asks the rest. */
const DELETED_ASK_MAX = 50;

/**
 * Which of these team productions are DELETED, for certain. RLS makes a deleted production and a
 * lost membership look alike, and two reads can straddle a removal, so ONE statement answers both:
 * the teams this account is a member of, each with whichever of the asked productions it still has.
 * A team that is not in the answer (left, removed, deleted) proves nothing about its productions.
 *
 * A production the account's OWN library knows is left alone too, here or in the cloud, tombstone
 * included. The account that moved it into the team keeps a tombstone, which a newer copy from
 * another device can bring back to life under the same id. The tombstone's purge ends that, and the
 * next read asks. The cloud is asked as well because this browser's copy may be evicted or behind.
 */
async function deletedTeamProductions(asked: readonly { id: string; team: string }[]): Promise<string[]> {
  const owner = running;
  if (!owner || libraryInUse() !== owner.userId || !isDurableStoreActive() || !libraryHasArrived()) return [];
  const personal = new Set(readablePersonalShowIds() ?? []);
  const ask = asked.filter((a) => !personal.has(a.id)).slice(0, DELETED_ASK_MAX);
  if (ask.length === 0) return [];
  const sb = await getSupabase();
  if (!sb || !(await hasSession(sb))) return [];
  const ids = ask.map((a) => a.id);
  const [teams, own] = await Promise.all([
    sb
      .from('teams')
      .select('id, team_members!inner(user_id), team_productions(id)')
      .eq('team_members.user_id', owner.userId)
      .in('id', [...new Set(ask.map((a) => a.team))])
      .in('team_productions.id', ids),
    sb.from('documents').select('id').in('id', ids),
  ]);
  if (teams.error || own.error || !Array.isArray(teams.data) || !Array.isArray(own.data) || running !== owner) return [];
  const rows = teams.data as unknown as { id: string; team_productions?: { id: string }[] }[];
  if (!rows.every((row) => Array.isArray(row.team_productions))) return [];
  const member = new Set(rows.map((row) => row.id));
  const kept = new Set([...rows.flatMap((row) => row.team_productions!), ...(own.data as { id: string }[])].map((r) => r.id));
  return ask.filter((a) => member.has(a.team) && !kept.has(a.id)).map((a) => a.id);
}

async function fetchTeamProductionDocs(ids: string[]): Promise<{ rows: DocRow[]; error: string | null }> {
  const sb = await getSupabase();
  if (!sb || ids.length === 0) return { rows: [], error: null };
  if (!(await hasSession(sb))) return { rows: [], error: NO_SESSION };
  const unknown = await designsReady(sb);
  if (unknown) return { rows: [], error: unknown };
  const { data, error } = await sb
    .from('team_productions')
    .select(designsInstalled ? 'id, team_id, updated_at, updated_by, doc, doc_form' : 'id, team_id, updated_at, updated_by, doc')
    .in('id', ids);
  if (error) return { rows: [], error: error.message };
  try {
    const rows = await Promise.all(((data ?? []) as unknown as DocRow[]).map(async (row) => ({ ...row, doc: await receivedRecord(sb, row.id, row.doc, row.doc_form, row.team_id) })));
    return { rows, error: null };
  } catch (failed) {
    return { rows: [], error: failed instanceof Error ? failed.message : String(failed) };
  }
}

type SaveAnswer =
  | { saved: true; updatedAt: string; updatedBy: string | null }
  | { saved: false; updatedAt: string; updatedBy: string | null; doc: Show };

/** Per team production: the unit map and revision of the document this tab last saved, with the
 *  token that save answered (live-publishing G4 section 1). */
const teamBases = new Map<string, { token: string; rev: number; map: UnitMap }>();

/** Read a team production's stored map when its page opens (G4 section 1), so its first save is a
 *  patch without a read inside the edit; kept with the token it was read at. */
export async function prefetchTeamBase(id: string): Promise<void> {
  if (teamBases.has(id) || !(await partialWritesOn())) return;
  const sb = await getSupabase();
  if (!sb) return;
  const base = await readTeamBase(sb, id, null);
  if (base && !teamBases.has(id)) teamBases.set(id, base);
}

/** The stored map, when it describes the row's revision and the row is at `expected`. */
/** A team record's stored map, revision and token, when the map describes that revision (and, given
 *  `expected`, only at that token). */
async function readTeamBase(sb: Backend, id: string, expected: string | null): Promise<{ token: string; rev: number; map: UnitMap } | null> {
  const { data, error } = await sb.from('team_productions').select('rev, doc_units, updated_at').eq('id', id).maybeSingle();
  if (error || !data) return null;
  const row = data as { rev?: unknown; doc_units?: { rev?: unknown } | null; updated_at?: unknown };
  const map = storedMap(row.doc_units);
  if (!map || typeof row.rev !== 'number' || row.doc_units?.rev !== row.rev || typeof row.updated_at !== 'string') return null;
  if (expected !== null && Date.parse(row.updated_at) !== Date.parse(expected)) return null;
  return { token: expected ?? row.updated_at, rev: row.rev, map };
}

async function saveTeamProduction(
  id: string,
  expected: string,
  doc: Show,
  teamId: string,
): Promise<SaveResult> {
  const sb = await getSupabase();
  if (!sb) return { answer: null, error: 'No backend configured.' };
  // The edit stays and goes on the next good read (pushSave).
  if (!(await hasSession(sb))) return { answer: null, error: NO_SESSION };
  const unknown = await designsReady(sb);
  if (unknown) return { answer: null, error: unknown };
  // ONLY WHAT CHANGED (live-publishing G4 section 2): with a base for this token, the units that
  // changed go up as a patch, under the same compare-and-swap; otherwise the whole document, below.
  const inParts = await partialWritesOn();
  // THE DESIGNS ONCE (G5 section 3): a split record, when the server takes one; else whole, below.
  if (splittingSaves()) {
    const split = await saveSplit(sb, id, expected, doc, teamId, inParts);
    if (split) return split;
  }
  let map: UnitMap | null = null;
  if (inParts) {
    const held = teamBases.get(id);
    const base = held && Date.parse(held.token) === Date.parse(expected) ? held : await readTeamBase(sb, id, expected);
    const built = await diff(base?.map ?? null, doc as unknown as Record<string, unknown>, unitPace);
    map = built.map;
    if (base) {
      const sent: PatchOp[] = [];
      for (const op of built.ops) {
        if ('set' in op) sent.push({ ...op, set: await withoutAssets(sb, op.set, teamId, true) });
        else if ('put' in op) {
          const put: { v: unknown; d: string }[] = [];
          for (const p of op.put) put.push({ v: await withoutAssets(sb, p.v, teamId, true), d: p.d });
          sent.push({ ...op, put });
        } else sent.push(op);
      }
      const { data, error, unanswered } = await saveRpc(sb, 'team_production_patch', { p_id: id, p_expected: expected, p_ops: sent });
      if (error) return { answer: null, error: error.message, unanswered };
      const a = data as { saved?: boolean; replaced?: boolean; updated_at?: string; updated_by?: string | null; doc?: Show; doc_form?: number | null; rev?: unknown; units?: unknown } | null;
      if (!a || typeof a.updated_at !== 'string') return { answer: null, error: 'The save was not answered.', unanswered: true };
      teamBases.delete(id);
      if (a.saved) {
        if (typeof a.rev === 'number') {
          teamBases.set(id, { token: a.updated_at, rev: a.rev, map });
          noteWritten(id, a.rev, a.updated_at);
          if (a.units !== true) void Promise.resolve(sb.rpc('team_production_units_set', { p_id: id, p_rev: a.rev, p_units: { m: map } })).catch(() => {});
        }
        return { answer: { saved: true, updatedAt: a.updated_at, updatedBy: a.updated_by ?? null }, error: null };
      }
      // Another save came first: its document, from the answer or read (#2615), merged as before.
      if (!a.replaced) return refusedAnswer(sb, id, teamId, a as RefusalRow, inParts);
      // The stored document could not take the patch: the whole document, below.
    }
  }
  const p_doc = await withoutAssets(sb, doc, teamId, inParts);
  const { data, error, unanswered } = await saveRpc(sb, 'team_production_save', { p_id: id, p_expected: expected, p_doc });
  if (error) return { answer: null, error: error.message, unanswered };
  const a = data as { saved?: boolean; updated_at?: string; updated_by?: string | null; doc?: Show; doc_form?: number | null; rev?: unknown } | null;
  if (!a || typeof a.updated_at !== 'string') return { answer: null, error: 'The save was not answered.', unanswered: true };
  if (inParts && map && a.saved && typeof a.rev === 'number') {
    teamBases.set(id, { token: a.updated_at, rev: a.rev, map });
    noteWritten(id, a.rev, a.updated_at);
    void Promise.resolve(sb.rpc('team_production_units_set', { p_id: id, p_rev: a.rev, p_units: { m: map } })).catch(() => {});
  }
  if (a.saved) return { answer: { saved: true, updatedAt: a.updated_at, updatedBy: a.updated_by ?? null }, error: null };
  return refusedAnswer(sb, id, teamId, a as RefusalRow, inParts);
}

// ── A refusal without the document (#2615, evidence/fix-2615.md) ───────────────────────────────
//
// The v2 save functions answer a lost compare-and-swap with the token alone. The page then reads
// the stored version as the units that differ from the last version it read that way, applied to
// the stored form it kept of that version. Those maps hash the stored JSON text (`f: "s1"`), so they
// never mix with G4's maps in `teamBases` or `doc_units`.

/** False once this instance answered that it has no v2 save functions: the old ones, for the rest
 *  of the page's session (R2). */
let leanSaves = true;

/** Per production: the stored form (file references, not data) of the last version read with
 *  `team_production_changes`, its token and its map (R4). Memory only. */
const teamReads = new Map<string, { token: string; doc: Record<string, unknown>; map: UnitMap }>();

type RefusalRow = { updated_at: string; updated_by?: string | null; doc?: Show; doc_form?: number | null };

async function saveRpc(sb: Backend, name: 'team_production_save' | 'team_production_patch', args: Record<string, unknown>) {
  if (leanSaves) {
    const answer = await askSave(() => sb.rpc(`${name}_v2`, args));
    if (answer.error?.code !== 'PGRST202') return answer;
    leanSaves = false;
  }
  return askSave(() => sb.rpc(name, args));
}

/** One save request, and whether it may have landed without an answer (#4591): the browser or a
 *  gateway gave the error, which then has no code of the database's (`PGRST116`, `42501`), or the
 *  code says that the database's connection was lost. Offline before it left, it never did; offline
 *  after, it may have. */
async function askSave<T extends { error: { code?: string } | null }>(ask: () => PromiseLike<T>): Promise<T & { unanswered: boolean }> {
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  const answer = await ask();
  const code = String(answer.error?.code ?? '');
  const lost = !!answer.error && (!/^(PGRST\d+|[0-9A-Z]{5})$/.test(code) || /^(PGRST00[0-2]|08|57P)/.test(code));
  return { ...answer, unanswered: online && lost };
}

/** A refusal as the save pump takes it: the teammate's document with its files, and its token. An
 *  older function's refusal carries the document (R2); a v2 refusal is read (R3 to R6). */
async function refusedAnswer(sb: Backend, id: string, teamId: string, a: RefusalRow, inParts: boolean): Promise<{ answer: SaveAnswer | null; error: string | null }> {
  // Either way the record is made whole before the merge sees it (G5 section 3).
  if ('doc' in a) return { answer: { saved: false, updatedAt: a.updated_at, updatedBy: a.updated_by ?? null, doc: await receivedRecord(sb, id, a.doc as Show, a.doc_form, teamId) }, error: null };
  // A retry in parts needs the stored map of the version just read. Read with it rather than after
  // it (#4087): each request between that version and the retry is time for a teammate to save again.
  // One of another version than the retry starts from is not used (its token is checked there).
  const [read, base] = await Promise.all([readTeamChanges(sb, id), inParts ? readTeamBase(sb, id, null) : null]);
  if ('error' in read) return { answer: null, error: read.error };
  if (base) teamBases.set(id, base);
  return { answer: { saved: false, updatedAt: read.token, updatedBy: read.updatedBy, doc: await receivedRecord(sb, id, read.doc as unknown as Show, read.form, teamId) }, error: null };
}

/** One stored version of a team record, read as what changed since the version this page last read
 *  (R3, R4): once with the kept map, and once more with an empty map when the kept form will not take
 *  the answer. An answer whose kept form was replaced, or whose session ended, while it was out is
 *  dropped. */
async function readTeamChanges(sb: Backend, id: string): Promise<{ token: string; updatedBy: string | null; doc: Record<string, unknown>; form?: number | null } | { error: string }> {
  const owner = running;
  // Twice at most: a kept form that will not take the answer is deleted, so the second read is whole.
  for (let pass = 0; pass < 2; pass++) {
    const kept = teamReads.get(id);
    const { data, error } = await sb.rpc('team_production_changes', { p_id: id, p_map: { f: 's1', m: kept?.map ?? {} } });
    if (error) {
      // An instance with the v2 saves but no read (a revert half done): the old saves from here on,
      // whose refusals carry the document, so the attempt's retry merges as before.
      if (error.code === 'PGRST202') leanSaves = false;
      return { error: error.message };
    }
    if (running !== owner || teamReads.get(id) !== kept) return { error: 'The team production changed while it was read.' };
    const a = data as { updated_at?: unknown; updated_by?: string | null; ops?: unknown; doc_form?: number | null } | null;
    if (!a || typeof a.updated_at !== 'string' || !Array.isArray(a.ops)) return { error: 'The team production could not be read.' };
    const ops = a.ops as PatchOp[];
    try {
      const doc = applyPatch(kept?.doc ?? {}, ops);
      teamReads.set(id, { token: a.updated_at, doc, map: applyToMap(kept?.map ?? {}, ops, doc) });
      // The record's form (G5), when the server says it: a form this build does not know is never held.
      return { token: a.updated_at, updatedBy: a.updated_by ?? null, doc, ...('doc_form' in a ? { form: a.doc_form ?? null } : {}) };
    } catch (failed) {
      if (!(failed instanceof PatchRefused)) throw failed;
      teamReads.delete(id);
    }
  }
  return { error: 'The team production could not be read.' };
}

/** `unanswered`: the save went out and nothing says whether it landed (#4591). */
type SaveResult = { answer: SaveAnswer | null; error: string | null; unanswered?: boolean };
type StoreAnswer = { saved?: boolean; off?: boolean; missing?: unknown; replaced?: boolean; updated_at?: string; updated_by?: string | null; doc?: Show; doc_form?: number | null; rev?: unknown; units?: unknown } | null;

/** A save of the split record (G5 section 3): designs this page has no name for are put first, then
 *  the record goes up as a patch on a split base, else through `team_production_store`. Answers null
 *  when the record must go whole instead: the switch went off, it cannot be split, or the server
 *  still misses a design after one put again. */
async function saveSplit(sb: Backend, id: string, expected: string, doc: Show, teamId: string, inParts: boolean): Promise<SaveResult | null> {
  const server = designServer(sb);
  // Designs always name their images by content (G5 Terms), whatever `partial_writes` says.
  const stored = (await withoutAssets(sb, doc, teamId, true)) as Record<string, unknown>;
  // A refusal carries the token only (#2615): the record is read and made whole (refusedAnswer).
  const refused = (a: NonNullable<StoreAnswer>): Promise<SaveResult> => refusedAnswer(sb, id, teamId, a as RefusalRow, inParts);
  for (let round = 0; round < 2; round++) {
    const split = await splitRecord(id, stored, server);
    if (!split) return null;
    let map: UnitMap | null = null;
    if (inParts) {
      const held = teamBases.get(id);
      const base = held && Date.parse(held.token) === Date.parse(expected) ? held : await readTeamBase(sb, id, expected);
      const built = await diff(base?.map ?? null, split, unitPace);
      map = built.map;
      if (base) {
        const { data, error, unanswered } = await saveRpc(sb, 'team_production_patch', { p_id: id, p_expected: expected, p_ops: built.ops });
        if (error) return { answer: null, error: error.message, unanswered };
        const a = data as StoreAnswer;
        if (!a || typeof a.updated_at !== 'string') return { answer: null, error: 'The save was not answered.', unanswered: true };
        teamBases.delete(id);
        if (a.saved) return { answer: settled(sb, id, a, map), error: null };
        if (!a.replaced) return await refused(a);
        // A record of the other form, or one the patch cannot take: stored below.
      }
    }
    const { data, error, unanswered } = await askSave(() => sb.rpc('team_production_store', { p_id: id, p_expected: expected, p_doc: split }));
    if (error) return { answer: null, error: error.message, unanswered };
    const a = data as StoreAnswer;
    if (a?.off === true) {
      designsOn = false;
      return null;
    }
    if (a && Array.isArray(a.missing)) {
      forgetDesigns(id, a.missing.filter((n): n is string => typeof n === 'string'));
      continue;
    }
    if (!a || typeof a.updated_at !== 'string') return { answer: null, error: 'The save was not answered.', unanswered: true };
    if (a.saved) return { answer: settled(sb, id, a, inParts ? map : null), error: null };
    return await refused(a);
  }
  return null;
}

/** A landed split save: its map kept for the next patch (G4), and its revision noted. */
function settled(sb: Backend, id: string, a: NonNullable<StoreAnswer>, map: UnitMap | null): SaveAnswer {
  if (typeof a.rev === 'number') {
    noteWritten(id, a.rev, a.updated_at!);
    if (map) {
      teamBases.set(id, { token: a.updated_at!, rev: a.rev, map });
      if (a.units !== true) void Promise.resolve(sb.rpc('team_production_units_set', { p_id: id, p_rev: a.rev, p_units: { m: map } })).catch(() => {});
    }
  }
  return { saved: true, updatedAt: a.updated_at!, updatedBy: a.updated_by ?? null };
}

// ── The controller ──────────────────────────────────────────────────────────────────────────────

type TeamLine = string | { teamId: string; updatedBy: string | null; at: string; detail: string };
/** Several when a failed save's line covered some: they are read together. */
type TeamNote = TeamLine | TeamLine[];

/** What the team surfaces render from: the teams, their members, each production's head, and the
 *  per-production save state. */
export interface TeamState {
  /** False until the first answer - the Home band says "Loading" rather than "nothing shared". */
  loaded: boolean;
  /** A READ that failed. Kept apart from an empty list for the reason teams.ts gives: "you are in
   *  no team" said to somebody whose teams could not be fetched is a wrong answer. */
  loadError: string | null;
  teams: Team[];
  members: TeamMember[];
  heads: Record<string, TeamProductionHead>;
  /** A production with a local edit on its way up, or one whose last save failed. */
  saving: Record<string, 'pending' | 'failed'>;
  /** One line per production that a teammate's save changed under this operator. */
  notes: Record<string, TeamNote>;
}

const EMPTY: TeamState = { loaded: false, loadError: null, teams: [], members: [], heads: {}, saving: {}, notes: {} };

let state: TeamState = EMPTY;
const listeners = new Set<() => void>();

function setState(patch: Partial<TeamState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export function getTeamState(): TeamState {
  return state;
}

export function subscribeTeamState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A tick while the tab is in view. Short, because the promise is "immediately"; cheap, because a
 *  tick reads heads only (see the header). */
const POLL_MS = 15_000;
/** Where a closing tab says it left a team save owed (#3092). */
const LEAVING_CHANNEL = 'noacg-team-saves';

// WHOSE OUTBOX EDIT IT IS (#3092). The outbox is one per browser, and every tab of the account
// reads it. A tab that restored an edit another open tab was still sending sent it twice, and its
// confirmation cleared the one slot, newer edit and all: the Interaction window's last cue never
// reached the record. So each tab holds a lock named for it while its controller runs, every edit
// it keeps carries its name (teamOutbox.ts), and an edit is restored only once its tab is gone.
const tabLock = (tab: string) => `noacg-team-tab-${tab}`;
function webLocks(): LockManager | null {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null;
}
/** Held while this tab's controller runs, so an edit it can no longer send is restorable elsewhere.
 *  The browser lets go of it too when the page ends, however it ended. Returns the release. */
function holdTabLock(): () => void {
  const locks = webLocks();
  if (!locks) return () => {};
  let release!: () => void;
  const held = new Promise<void>((done) => { release = done; });
  void locks.request(tabLock(outboxTab()), () => held).catch(() => undefined);
  return release;
}
/** Tabs this tab is waiting on to close, and the waits a stop cancels. */
const awaitedTabs = new Set<string>();
let lockWaits: AbortController | null = null;
/**
 * Read again once `tab` has let go of its lock (it closed, reloaded or stopped), so the edits it
 * left count as left behind and are restored here. Asked for by its closing message, and by a read
 * that skipped its edit because it still looked open: a reloaded page's old document may let go a
 * moment after the new one first reads. One tab takes them over (the first to take the second
 * lock) and names them its own at once; the rest leave them to it. A tab whose reads are backing
 * off tries when its wait is over.
 */
function takeOverWhenGone(tab: string): void {
  const locks = webLocks();
  const owner = running;
  if (!locks || !owner || awaitedTabs.has(tab)) return;
  awaitedTabs.add(tab);
  lockWaits ??= new AbortController();
  const { signal } = lockWaits;
  const takeOver = (): Promise<void> | void => {
    if (running !== owner || signal.aborted) return;
    // Backing off: try again when reads may go, as a background tab would not read before then.
    const wait = readsResumeAt - Date.now();
    if (wait > 0) {
      setTimeout(() => void takeOver(), wait);
      return;
    }
    return locks.request(`noacg-team-heir-${tab}`, { ifAvailable: true }, async (heir) => {
      if (heir && running === owner) await refreshTeams();
    }).then(() => undefined);
  };
  void locks.request(tabLock(tab), { signal }, () => undefined)
    .then(() => {
      awaitedTabs.delete(tab);
      return takeOver();
    })
    .catch(() => { awaitedTabs.delete(tab); });
}
/** The tabs still open, or null where the browser cannot say (every edit is then restorable, as before). */
async function openTabs(): Promise<Set<string> | null> {
  const locks = webLocks();
  if (!locks) return null;
  try {
    const { held = [] } = await locks.query();
    return new Set(held.map((lock) => lock.name ?? '').filter((name) => name.startsWith(tabLock(''))).map((name) => name.slice(tabLock('').length)));
  } catch {
    return null;
  }
}
async function sendLeftBehind(tab: string | undefined): Promise<void> {
  const open = await openTabs();
  if (tab && open?.has(tab)) takeOverWhenGone(tab);
  else if (Date.now() >= readsResumeAt) await refreshTeams(false);
}
/** A burst of edits (typing a cue's text) becomes one save. */
const SAVE_DEBOUNCE_MS = 600;
/** Refused saves re-merge and retry this many times before reporting instead of looping. */
const MAX_SAVE_ATTEMPTS = 4;
/** While reads fail, the poll and the focus read wait from one poll up to this, then one good read
 *  returns to the normal rate. An explicit refresh (a join, a move) still goes at once. */
const MAX_READ_BACKOFF_MS = 120_000;
/** While saves fail, the next one waits from this up to the ceiling. An explicit flush goes at once. */
const SAVE_BACKOFF_MS = 2_000;
const MAX_SAVE_BACKOFF_MS = 30_000;
/** A save teammates only overtook goes again after a shorter wait with its own ceiling (#4087), so a
 *  crowd that keeps overtaking one another still eases off. */
const MAX_OVERTAKEN_WAIT_MS = 4_000;
/** Saves overtaken this many times running are still simply being saved; one more reads as failed. */
const QUIET_OVERTAKEN = 3;

let readFailures = 0;
let readsResumeAt = 0;
let saveFailures = 0;
let savesResumeAt = 0;
/** Each production's own failed saves in a row and when it may go again (#2618). A landed save of
 *  another production resets the tab's count above, never this one. */
const saveRetries = new Map<string, { failures: number; overtaken: number; resumeAt: number }>();

function noteRead(failed: boolean): void {
  readFailures = failed ? readFailures + 1 : 0;
  readsResumeAt = failed ? Date.now() + backoffDelay(readFailures, POLL_MS, MAX_READ_BACKOFF_MS) : 0;
}

function noteSave(failed: boolean): void {
  saveFailures = failed ? saveFailures + 1 : 0;
  savesResumeAt = failed ? Date.now() + backoffDelay(saveFailures, SAVE_BACKOFF_MS, MAX_SAVE_BACKOFF_MS) : 0;
}

/** The earliest this production's next save may go: after its own wait and the tab's. */
function saveResumesAt(id: string): number {
  return Math.max(savesResumeAt, saveRetries.get(id)?.resumeAt ?? 0);
}

/** What the server last said about each production: its token and document - the BASE a local
 *  edit started from, which the merge needs. */
type ServerProduction = { token: string; doc: Show; updatedBy: string | null; teamId: string; normalizedCueDrafts?: LocalCueDraft[] };
const server = new Map<string, ServerProduction>();

/** An acknowledgement follows the exact text through unrelated revisions. It is never merge input. */
function rememberTeamHead(id: string, head: ServerProduction, accepted: readonly LocalCueDraft[] = []): void {
  const prior = server.get(id);
  const acknowledgements = new Map<string, LocalCueDraft>();
  const carried = prior?.teamId === head.teamId ? prior.normalizedCueDrafts ?? [] : [];
  for (const draft of [...carried, ...accepted]) {
    if (draft[submittedText] !== undefined && cueTextKey(head.doc, draft.cueId) === draft.after) {
      acknowledgements.set(draft.cueId, draft);
    }
  }
  server.set(id, { ...head, normalizedCueDrafts: [...acknowledgements.values()] });
}
const dirty = new Set<string>();
const sendingShows = new Map<string, Show>();
const submittedText = Symbol();
type LocalCueDraft = TeamCueDraftText & { lineage: symbol; [submittedText]?: string };
const localCueDrafts = new Map<string, LocalCueDraft[]>();
const inflight = new Set<string>();
/** The line a failed save left in `notes`, to take back when a later save lands. */
const failureNotes = new Map<string, string>();
/** The unread lines failed saves' lines covered ("replaced by theirs"), shown again once a save lands (#4097). */
const coveredNotes = new Map<string, TeamLine[]>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let running: { userId: string; stop: () => void } | null = null;
/** Productions this tab is deleting or has deleted (#2568). Ids are never reused, so no read, save
 *  or outbox edit brings one back; a refused delete takes its id out again. */
const deletedHere = new Set<string>();
/** Edits whose save from `token` may have landed without this tab knowing (#4591): `restored` from
 *  the outbox, or sent and not answered. The merge then cannot tell a field a teammate set back from
 *  one they never touched. It holds until the edit starts from another token. `sent` are the edit
 *  times (`Show.updatedAt`) of the records that may have landed: they tell the page's own save (#4674). */
const uncertain = new Map<string, { token: string; restored: boolean; sent: string[] }>();
/** Of the saves from `token`, those with no answer yet: the lost ones and the one out now. */
function sentFrom(id: string, token: string): string[] {
  const doubt = uncertain.get(id), out = sendingShows.get(id);
  return [...new Set([...(doubt?.token === token ? doubt.sent : []), ...(out ? [out.updatedAt] : [])])];
}
/** The lines that say an uncertain edit was put over a newer version: the next line joins them. */
const putOverNotes = new Map<string, TeamLine[]>();
let refreshing: Promise<void> | null = null;
let refreshAgain = false;
let askedAgain = false;

/** The display name for a user id in a team, "you" for this account, or "a former member".
 *  `members` defaults to the store's, which carry join names; Home passes them with usernames. */
export function teamMemberName(teamId: string, userId: string | null, members: TeamMember[] = state.members): string {
  if (userId && running && userId === running.userId) return 'you';
  const member = members.find((m) => m.teamId === teamId && m.userId === userId);
  return member?.displayName ?? 'a former member';
}

/** Use the live page's username read. A join name must not show while that read is pending or unavailable. */
export function teamNoteText(note: TeamNote | undefined, namedMembers: TeamMember[] = []): string | undefined {
  if (note === undefined || typeof note === 'string') return note;
  if (Array.isArray(note)) return note.map((line) => teamNoteText(line, namedMembers)).join(' ');
  const member = namedMembers.find((m) => m.teamId === note.teamId && m.userId === note.updatedBy);
  const author = note.updatedBy && note.updatedBy === running?.userId
    ? 'Your other window'
    : member?.username ?? 'A teammate';
  return `${author} saved a newer version at ${note.at}. ${note.detail}`;
}

/**
 * Start the controller for this account. Idempotent for the same account; a different account
 * stops the old one first so nothing of theirs is shown or saved under the new session.
 */
export function startTeamSync(userId: string): void {
  if (userId !== libraryInUse()) return;
  if (running?.userId === userId) return;
  stopTeamSync();
  setTeamShowsStatus('loading');
  setState({ loaded: false, loadError: null });
  const unsubscribeEdits = onTeamShowEdit(scheduleSave);
  const onVisible = () => {
    if (document.visibilityState === 'visible' && Date.now() >= readsResumeAt) void refreshTeams(false);
  };
  // Back online is worth asking at once: the wait after a failed read is for a server in trouble.
  // So is a save that failed offline (#2715): each failure doubled its wait, so the text typed
  // offline would otherwise sit unsaved for up to 38 s after the connection came back.
  const onOnline = () => {
    resumeSaves();
    void refreshTeams();
  };
  // A tab that closes with a team save still owed (#3092: the Interaction window closed a second
  // after preparing a cue) leaves that edit in the shared outbox, and the save it had out dies with
  // it. It says so as it goes, and every other tab of this account reads at once, which restores
  // the outbox edit and sends it. Without this the edit waited for the next poll, and for as long
  // as the production page was in a background tab. One tab alone posts to nobody.
  const leaving = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(LEAVING_CHANNEL);
  if (leaving) {
    leaving.onmessage = (event: MessageEvent<{ left?: unknown; tab?: unknown }>) => {
      const tab = event.data?.tab;
      if (running?.userId === userId && event.data?.left === userId && typeof tab === 'string') takeOverWhenGone(tab);
    };
  }
  const onPageHide = (event: PageTransitionEvent) => {
    // A page kept for back and forward may come back: it is not leaving its edits behind.
    if (event.persisted || !leaving) return;
    if (dirty.size > 0 || inflight.size > 0 || timers.size > 0) leaving.postMessage({ left: userId, tab: outboxTab() });
  };
  const releaseTabLock = holdTabLock();
  const tick = setInterval(onVisible, POLL_MS);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', onVisible);
  window.addEventListener('online', onOnline);
  window.addEventListener('pagehide', onPageHide);
  running = {
    userId,
    stop: () => {
      unsubscribeEdits();
      clearInterval(tick);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pagehide', onPageHide);
      leaving?.close();
      releaseTabLock();
    },
  };
  void refreshTeams();
}

export function stopTeamSync(): void {
  if (!running) return;
  const preserve = running.userId === libraryInUse() && !canAuthorAccount();
  running.stop();
  running = null;
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  server.clear();
  forgetDesigns();
  dirty.clear();
  inflight.clear();
  sendingShows.clear();
  localCueDrafts.clear();
  failureNotes.clear();
  coveredNotes.clear();
  knownAssets.clear();
  storedAssets = new StoredKeys();
  refusedAssets.clear();
  teamReads.clear();
  deletedHere.clear();
  uncertain.clear();
  putOverNotes.clear();
  awaitedTabs.clear();
  lockWaits?.abort();
  lockWaits = null;
  noteRead(false);
  noteSave(false);
  saveRetries.clear();
  if (!preserve) clearTeamShows();
  state = preserve ? { ...state, loadError: 'Session unavailable. Account editing is paused; pending work is preserved.' } : EMPTY;
  for (const listener of listeners) listener();
}

/**
 * Ask the server again: teams, members and every production's head, then the documents whose
 * token moved. Calls that arrive while one is out coalesce into ONE follow-up, so a join followed
 * by a focus event is two reads, not a queue of them. `asked` is false only for the poll.
 */
export function refreshTeams(asked = true): Promise<void> {
  if (!running) return Promise.resolve();
  if (refreshing) {
    refreshAgain = true;
    askedAgain ||= asked;
    return refreshing;
  }
  refreshing = (async () => {
    try {
      let again = false;
      do {
        refreshAgain = false;
        askedAgain = false;
        await refreshOnce();
        // A read that just failed has set its own wait; a poll queued behind it does not jump
        // that, and something somebody asked for does.
        again = refreshAgain && (askedAgain || Date.now() >= readsResumeAt);
      } while (again && running);
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Whether this tab's team record still holds a copy the send-time settle would change against the
 *  server's copy (live-publishing G1 section 3). A publish or export whose flush failed stops on it:
 *  the save fails before settling when storage refuses, and the record must not leave unsettled. */
export function teamSettleOwed(id: string): boolean {
  const known = server.get(id);
  const local = loadTeamShows().find((s) => s.id === id);
  if (!known || !local) return false;
  return settleGraphics(local.graphics, known.doc.graphics, new Date().toISOString()).changed;
}

/** The compare-and-swap token of the team record this tab holds, when its local copy is exactly
 *  that record: no edit waiting, none on its way (live-publishing G3 section 1). Null otherwise. */
export function teamConfirmedToken(id: string): string | null {
  return teamEditOwed(id) ? null : server.get(id)?.token ?? null;
}

/** Whether this tab holds an edit of the team record not yet confirmed by the server. */
export function teamEditOwed(id: string): boolean {
  return dirty.has(id) || inflight.has(id) || state.saving[id] === 'pending';
}

/** Confirm this production's pending edits before an operator requests a fresh cloud read. */
export async function flushTeamProduction(id: string): Promise<string | null> {
  const owner = running;
  if (!owner || !canAuthorAccount() || owner.userId !== libraryInUse()) return 'Sign in to refresh this team production. Pending work is preserved.';
  if (!dirty.has(id) && !inflight.has(id)) return state.saving[id] === 'failed' ? teamNoteText(state.notes[id]) ?? 'The save failed.' : null;
  const timer = timers.get(id);
  if (timer) { clearTimeout(timer); timers.delete(id); }
  await pushSave(id);
  if (running !== owner) return 'The account changed while saving. Pending work is preserved.';
  if (state.saving[id] === 'pending') {
    await new Promise<void>(resolve => {
      const unsubscribe = subscribeTeamState(() => {
        if (running !== owner || state.saving[id] !== 'pending') done();
      });
      const timeout = setTimeout(done, 15_000);
      function done() { clearTimeout(timeout); unsubscribe(); resolve(); }
    });
  }
  if (running !== owner) return 'The account changed while saving. Pending work is preserved.';
  return state.saving[id] ? teamNoteText(state.notes[id]) ?? 'Saving is not yet confirmed. Pending work is preserved.' : null;
}

const reads = createReadLog();
/** Whether a team read that started at `at` or later brought this production in (./readLog.ts). */
export const teamReadSince = (showId: string, at: number): boolean => reads.since(showId, at);

async function refreshOnce(): Promise<void> {
  const owner = running;
  const startedAt = Date.now();
  // What this tab held when the pass began; see #2565 below.
  const before = new Map(server);
  const overview = await readTeamOverview();
  if (running !== owner || !owner) return; // Signed out or switched account meanwhile.
  const loadError = overview.error;
  if (loadError) {
    // Keep what is on screen: a failed tick must not empty Home. Say so, once it matters. A missing
    // session asked the server nothing, so it is no reason to wait longer for it.
    if (loadError !== NO_SESSION) noteRead(true);
    setState({ loadError, loaded: state.loaded });
    if (!state.loaded) setTeamShowsStatus('ready');
    return;
  }
  const heads = overview.heads;
  // Restore only after fresh RLS-filtered membership and heads. Revoked/deleted drafts are
  // retained for recovery, never uploaded into a different team.
  const open = await openTabs();
  if (running !== owner) return;
  const restore = (id: string, edit: PendingTeamEdit) => {
    // #3221: this tab may hold a newer head than the edit started from: the head this pass read,
    // or one this tab learned while the pass ran (its own save landed). Showing the edit's copy
    // would drop that newer change until the edit's save was refused, so it is merged onto it now.
    // Tokens are save times, so they decide; one that does not read as a time is newer only when
    // it is the head this pass read.
    const held = server.get(id);
    const later = held ? Date.parse(held.token) - Date.parse(edit.token) : NaN;
    const newer = held && held.teamId === edit.teamId && held.token !== edit.token
      && (Number.isNaN(later) ? heads.some(h => h.id === id && h.updatedAt === held.token) : later > 0) ? held : null;
    if (!newer) server.set(id, { token: edit.token, doc: edit.base, teamId: edit.teamId, updatedBy: edit.updatedBy });
    before.set(id, server.get(id)!); // the pass's own restore is not a change made meanwhile
    const lineages = new Map<string, symbol>();
    const drafts = (edit.cueDrafts ?? []).map(proof => {
      const lineage = lineages.get(proof.cueId) ?? Symbol();
      lineages.set(proof.cueId, lineage);
      return { ...proof, lineage };
    });
    const cueDrafts = rememberCueDrafts(id, edit.local, drafts);
    // Pending before the merge: it keeps the merged copy in the outbox, and a write that throws
    // there must still leave this edit owed rather than read as saved.
    dirty.add(id);
    uncertain.set(id, { token: edit.token, restored: true, sent: [...(edit.sent ?? []), edit.local.updatedAt] });
    setSaving(id, 'pending');
    if (newer) {
      mergeOntoHead(owner.userId, id, newer,
        { token: edit.token, base: edit.base, doc: teamDoc(edit.local), sent: edit.local, cueDrafts, normalizedNoops: [] }, edit.local, true);
    } else {
      applyServerTeamShow(edit.local);
    }
  };
  try {
    // Edits other tabs left, each restored only once this tab holds it (#3228).
    const takeovers: { id: string; edit: PendingTeamEdit; held: Promise<(() => void) | null> }[] = [];
    // One edit per production a pass (#3198): a second tab's edit of it waits for this one's save.
    for (const [id, edit] of Object.entries(pendingTeamEdits(owner.userId, open))) {
      // #2568: an edit of a production this tab deleted can never save, wherever the outbox got it.
      if (dirty.has(id) || inflight.has(id) || deletedHere.has(id)) continue;
      // #3092: another open tab is sending it. Once it goes, it is this tab's to restore.
      if (edit.tab && edit.tab !== outboxTab() && open?.has(edit.tab)) {
        takeOverWhenGone(edit.tab);
        continue;
      }
      if (!heads.some(h => h.id === id && h.teamId === edit.teamId)) {
        setSaving(id, 'failed');
        noteFailure(id, 'Pending work is preserved on this device. This production is no longer accessible; recover it before deleting browser data.');
        continue;
      }
      if (edit.tab === outboxTab()) restore(id, edit);
      // Another tab's edit is named this tab's before anything else reads the outbox, so a third
      // tab leaves it here. Two tabs reading at once both try, and the store keeps the first: the
      // other is told so and leaves the edit alone, so one tab sends it (#3228).
      else takeovers.push({ id, edit, held: takeOverTeamEdit(owner.userId, id, edit) });
    }
    const held = await Promise.all(takeovers.map(takeover => takeover.held));
    if (running !== owner) return; // Taken over, it is restored after this tab has gone.
    for (const [i, { id, edit }] of takeovers.entries()) {
      const giveBack = held[i];
      if (!giveBack || deletedHere.has(id)) continue;
      // Edited or saved here while the takeover was landing: that edit took this tab's one entry,
      // so the edit taken over goes back to wait for a later read.
      const own = pendingTeamEdits(owner.userId)[id];
      if (dirty.has(id) || inflight.has(id) || own?.tab !== outboxTab() || JSON.stringify(own.local) !== JSON.stringify(edit.local)) giveBack();
      else restore(id, edit);
    }
  } catch (error) {
    setState({ loadError: error instanceof Error ? error.message : String(error) });
    return;
  }
  // A record with an edit on its way up keeps its BASE as well as its local copy. Its save carries
  // the old token and is refused if a teammate saved meanwhile, and that refusal is what merges the
  // two correctly. Adopting their document as the base here instead would make the old token look
  // current to this tab's merge while the server holds the new one - and a merge against the wrong
  // base is how a teammate's cue quietly disappears.
  const keep = new Set([...dirty, ...inflight]);
  const stale = heads.filter((h) => !keep.has(h.id) && server.get(h.id)?.token !== h.updatedAt).map((h) => h.id);
  const docs = await fetchTeamProductionDocs(stale);
  if (running !== owner) return;
  if (docs.error) {
    if (docs.error !== NO_SESSION) noteRead(true);
    setState({ loadError: docs.error });
    return;
  }
  noteRead(false);
  // #2565: the operator may type, or this tab may save, restore, move or delete, while this pass
  // reads (the heads or the documents), on a fetched production or any other. Such a production keeps its base, token, local
  // record and shown head (#2566), whatever the heads read before the fetch said; the next pass
  // reads it again.
  const changed = new Set([...before.keys(), ...server.keys()].filter((id) => server.get(id) !== before.get(id)));
  for (const id of [...dirty, ...inflight, ...changed]) keep.add(id);
  for (const row of docs.rows) {
    if (keep.has(row.id) || deletedHere.has(row.id)) continue;
    rememberTeamHead(row.id, {
      token: row.updated_at,
      doc: teamDoc(teamRecord(row.doc, row)),
      updatedBy: row.updated_by,
      teamId: row.team_id,
    });
  }
  const listed = new Set(heads.map((h) => h.id));
  for (const id of [...server.keys()]) if (!listed.has(id) && !changed.has(id)) { server.delete(id); teamReads.delete(id); }

  // A record with an edit on its way up stays as this tab has it; its save reconciles it.
  const records: Show[] = [];
  for (const id of new Set([...listed, ...changed])) {
    const known = server.get(id);
    if (known) records.push({ ...known.doc, teamId: known.teamId });
  }
  applyServerTeamShows(records, keep);
  const shown: Record<string, TeamProductionHead> = Object.fromEntries(heads.map((h) => [h.id, h]));
  for (const id of changed) {
    const known = server.get(id), held = state.heads[id];
    if (!known) delete shown[id];
    else if (held?.updatedAt === known.token) shown[id] = held;
  }
  setState({
    loaded: true,
    loadError: null,
    teams: overview.teams,
    members: overview.members,
    heads: shown,
  });
  // One kept for an edit of this tab still has the older copy: this read did not bring it in.
  reads.finished(startedAt, heads.filter((h) => server.get(h.id)?.token !== h.updatedAt).map((h) => h.id));
  announcePresent(owner.userId, heads, overview.teams);
  // A save stopped before it was sent goes on the next good read; a sent save that failed has its
  // own retry timer (scheduleRetry), which this skips.
  for (const id of dirty) if (!timers.has(id) && !inflight.has(id)) scheduleSave(id);
}

/** PostgREST answers at most this many rows by default, so a read this long may be cut short. */
const HEADS_READ_CAP = 1000;

/** How long after the page loaded its copy of the personal library is trusted for a sweep. The
 *  copy was read whole from IndexedDB at load; later another tab's writes reach it only as they
 *  are adopted. An entry is swept only when unwritten for a day (audience/localAudience.ts
 *  SWEEP_AFTER_MS), so a production another tab made after this page loaded is always newer. */
const PERSONAL_TRUSTED_MS = 30 * 60 * 1000;
let personalAnnounced = false;

/**
 * A complete read of the account's team productions. Every one tells the audience plane which
 * productions are the team's now, so what this browser kept for them is the team's. The first one
 * soon after the page loaded, with the account's personal library in hand, is the one moment this
 * browser knows EVERY production the account has, and the audience plane sweeps what this account
 * kept for productions it no longer has (audience/localAudience.ts, `followProductionsGone`). The
 * personal list is left out when it could be wrong: a read that may have been cut short, another
 * library loaded, the degraded storage fallback (whose copy may lack what IndexedDB holds), a
 * library not yet arrived or with no readable list, or a page open too long. A production of one of
 * `teams` that is no longer listed is looked up again before anything of it goes
 * (`deletedTeamProductions`).
 */
function announcePresent(account: string, heads: readonly TeamProductionHead[], teams: readonly Team[]): void {
  if (typeof window === 'undefined' || heads.length >= HEADS_READ_CAP || libraryInUse() !== account) return;
  const team = heads.map((h) => h.id);
  let personal: string[] | null = null;
  if (!personalAnnounced && isDurableStoreActive() && libraryHasArrived() && performance.now() < PERSONAL_TRUSTED_MS) {
    personal = readablePersonalShowIds();
    if (personal) personalAnnounced = true;
  }
  const teamOf = Object.fromEntries(heads.map((h) => [h.id, h.teamId]));
  const present = { account, ...(personal ? { personal } : {}), team, teamOf, memberOf: teams.map((t) => t.id), deleted: deletedTeamProductions };
  window.dispatchEvent(new CustomEvent('spx-productions-gone', { detail: { present } }));
}

function setSaving(id: string, value: 'pending' | 'failed' | null): void {
  const saving = { ...state.saving };
  if (value) saving[id] = value;
  else delete saving[id];
  setState({ saving });
}

/** Keep only proofs for the local snapshot this controller actually adopted. */
function rememberCueDrafts(id: string, local: Show, drafts: LocalCueDraft[]): LocalCueDraft[] {
  const applicable = drafts.filter(proof => cueTextKey(local, proof.cueId) === proof.after);
  if (applicable.length) localCueDrafts.set(id, applicable);
  else localCueDrafts.delete(id);
  return applicable;
}

/** A returned server document consumes already observed text on either CAS outcome. */
function remainingCueDrafts(drafts: LocalCueDraft[], before: Show, observed: Show): LocalCueDraft[] {
  return drafts.filter(proof => {
    const text = cueTextKey(observed, proof.cueId);
    return text !== null && proof.after !== text && (proof.before === text || text === cueTextKey(before, proof.cueId));
  });
}

function scheduleSave(id: string, draft?: TeamCueDraftText, previous?: Show | null): void {
  dirty.add(id);
  setSaving(id, 'pending');
  const known = server.get(id);
  const local = loadTeamShows().find(s => s.id === id);
  try {
    if (!running || !known || !local) throw new Error('No verified team revision is available. The edit has not been saved to cloud.');
    const earlier = (localCueDrafts.get(id) ?? []).filter(proof =>
      previous === undefined || cueTextKey(previous ?? {}, proof.cueId) === proof.after);
    const proofs = earlier.filter(proof => cueTextKey(local, proof.cueId) === proof.after);
    if (draft && draft.before !== draft.after && cueTextKey(local, draft.cueId) === draft.after
      && cueTextKey(previous ?? {}, draft.cueId) === draft.before) {
      const cloudText = cueTextKey(known.doc, draft.cueId);
      const sentText = cueTextKey(sendingShows.get(id) ?? {}, draft.cueId);
      // Keep contiguous checked transitions from the start, the sent snapshot, and this edit.
      const chain = earlier.filter(prior => prior.cueId === draft.cueId && prior.after === draft.before);
      const lineage = chain[0]?.lineage ?? Symbol();
      const anchors = new Set(chain.filter((prior, index) =>
        index === 0 || prior.before === cloudText || prior.before === sentText).map(prior => prior.before));
      anchors.add(draft.before);
      for (const before of anchors) if (before !== draft.after) proofs.push({ ...draft, before, lineage });
    }
    const cueDrafts = rememberCueDrafts(id, local, proofs);
    retainTeamEdit(running.userId, id, { token: known.token, base: known.doc, local, teamId: known.teamId, updatedBy: known.updatedBy, cueDrafts, sent: sentFrom(id, known.token) });
  } catch (error) {
    setSaving(id, 'failed');
    noteFailure(id, error instanceof Error ? error.message : String(error));
    return;
  }
  const existing = timers.get(id);
  if (existing) clearTimeout(existing);
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id);
      void pushSave(id);
    }, Math.max(SAVE_DEBOUNCE_MS, saveResumesAt(id) - Date.now())),
  );
}

/** A failed save goes again by itself after its wait, as a good read would start it (#2618). It
 *  replaces any timer an edit set while the save was out, so that edit cannot jump the wait. A save
 *  teammates only overtook is counted apart (#4087): the long wait is for a server in trouble, and it
 *  kept a cue from the record for over a minute while teammates typed. */
function scheduleRetry(id: string, wasOvertaken: boolean): void {
  let { failures, overtaken } = saveRetries.get(id) ?? { failures: 0, overtaken: 0 };
  const wait = wasOvertaken ? backoffDelay(++overtaken, SAVE_DEBOUNCE_MS, MAX_OVERTAKEN_WAIT_MS)
    : backoffDelay(++failures, SAVE_BACKOFF_MS, MAX_SAVE_BACKOFF_MS);
  saveRetries.set(id, { failures, overtaken, resumeAt: Date.now() + wait });
  const existing = timers.get(id);
  if (existing) clearTimeout(existing);
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id);
      if (dirty.has(id) && !inflight.has(id)) scheduleSave(id);
    }, Math.max(0, saveResumesAt(id) - Date.now())),
  );
}

/** The browser is back online: the waits failed saves built up are forgotten, and every edit still
 *  owed goes on its debounce. A save out now answers for itself. */
function resumeSaves(): void {
  noteSave(false);
  saveRetries.clear();
  for (const id of dirty) if (!inflight.has(id)) scheduleSave(id);
}

type HeadMerge = { token: string; base: Show; doc: Show; sent: Show; cueDrafts: LocalCueDraft[]; normalizedNoops: LocalCueDraft[] };

/** This tab's copy of a production met a newer head than the base it started from: a refused save
 *  answered with a teammate's document, or an edit a closed tab left restored over a head this tab
 *  holds (#3221). Merge the copy onto that head (model/teamShowMerge.ts), say what could not be
 *  kept, show the result and keep it in the outbox against the head. `now` is what this tab shows
 *  now: an edit made since `mine.sent` is merged on top rather than overwritten. */
function mergeOntoHead(userId: string, id: string, head: Omit<ServerProduction, 'normalizedCueDrafts'>,
  mine: HeadMerge, now: Show | undefined, restored = false): HeadMerge {
  const { doc, sent: mineSent, cueDrafts } = mine;
  const theirs = head.doc;
  const doubt = uncertain.get(id)?.token === mine.token ? uncertain.get(id) : undefined;
  // The newer version is this page's own save whose answer was lost: what is here now was made from it,
  // so a field set back since is a change (#4674).
  const landed = head.updatedBy === userId && theirs.updatedAt !== mine.base.updatedAt && !!doubt?.sent.includes(theirs.updatedAt);
  const base = landed ? theirs : mine.base;
  const latestDrafts = (localCueDrafts.get(id) ?? []).filter(proof =>
    cueTextKey(now ?? {}, proof.cueId) === proof.after);
  // An ordinary text change can revoke a sent draft even if the text later matches again.
  const continuing = cueDrafts.filter(sentDraft => latestDrafts.some(draft => draft.lineage === sentDraft.lineage));
  /** Somebody else saved after a save of ours that may have landed: they may have answered the row we chose. */
  const inDoubt = !!doubt && head.updatedBy !== userId;
  const merged = mergeTeamShow(base, doc, theirs, new Date().toISOString(), continuing, [], [], undefined, { inDoubt });
  // The operator may have typed on while the save was out; that edit is merged on top rather
  // than overwritten by the result.
  let next = merged.doc;
  let applied = merged.appliedDrafts ?? [];
  // What either merge had to give up, and whether either put a folder back together, is said once.
  let lost = merged.lost;
  let gathered = merged.gathered;
  if (now && JSON.stringify(teamDoc(now)) !== JSON.stringify(teamDoc(mineSent))) {
    const current = teamDoc(now);
    // The retry can continue checked text that this merge applied over the server's baseline.
    const newerDrafts = latestDrafts.flatMap(proof => {
      const remoteText = cueTextKey(theirs, proof.cueId);
      const first = applied.find(draft => draft.cueId === proof.cueId);
      const predecessor = first && continuing.some(sentDraft => sentDraft.lineage === proof.lineage
        && sentDraft.before === remoteText && sentDraft.after === first.input);
      if (first && predecessor && (proof.before === first.input || proof.before === remoteText)) {
        return [{ ...proof, before: first.after }];
      }
      return remoteText === proof.before ? [proof] : [];
    });
    const again = mergeTeamShow(doc, current, merged.doc, new Date().toISOString(), newerDrafts, applied, merged.textLost, merged.connections,
      { inDoubt, first: { base, theirs, rows: merged.rows } });
    next = again.doc;
    applied = again.appliedDrafts ?? [];
    lost = [...new Set([...lost, ...again.lost])];
    gathered ||= again.gathered;
  }
  const guarded = guardMergedCueDrafts(next, theirs, [...continuing, ...latestDrafts, ...applied]);
  if (guarded.length) lost = [...new Set([...lost, ...guarded])];
  // OS1b C2: two teammates' cues of one graphic merged into two OBS scenes get a copy each.
  next = separateMergedScenes(next, theirs);
  // This account's newer version is as a rule the save whose answer was lost: later work goes over it.
  const over = inDoubt ? putOver(base, now ? teamDoc(now) : doc, theirs, next) : [];
  uncertain.delete(id);
  if (lost.length > 0 || gathered || over.length > 0) {
    const at = new Date(head.token).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    // A restored edit was left unsent, usually by a closed window, and meets a version saved since.
    const left = restored || (over.length > 0 && !!doubt?.restored);
    const detail = [
      ...(lost.length > 0 ? [left ? `Its change to ${lost.join(' and ')} was replaced by the newer one.` : `Your change to ${lost.join(' and ')} was replaced by theirs.`] : []),
      ...(over.length > 0 ? [`${left ? 'Its' : 'Your'} change to ${over.join(' and ')} was put on top of it. Check it, in case it had been changed back.`] : []),
      ...(gathered ? ['A folder the two versions had pulled apart is back together in the rundown.'] : []),
    ].join(' ');
    const note: TeamLine = left ? `An ${over.length > 0 ? 'edit whose save was not confirmed' : 'unsaved edit'} met a newer version saved at ${at}. ${detail}`
      : { teamId: head.teamId, updatedBy: head.updatedBy, at, detail };
    const unread = [state.notes[id] ?? []].flat().filter(line => putOverNotes.get(id)?.includes(line));
    if (over.length > 0) putOverNotes.set(id, [...(putOverNotes.get(id) ?? []), note]);
    setState({ notes: { ...state.notes, [id]: unread.length > 0 ? eachOnce([...unread, note]) : note } });
  }
  applyServerTeamShow({ ...next, teamId: head.teamId });
  const sent = { ...next, teamId: head.teamId };
  const pending = remainingCueDrafts(latestDrafts, mine.base, theirs);
  const normalizedNoops = mine.normalizedNoops.filter(result =>
    cueTextKey(now ?? {}, result.cueId) === result.after && cueTextKey(theirs, result.cueId) === result.after
    && cueTextKey(next, result.cueId) === result.after);
  for (const result of applied) {
    const proof = [...latestDrafts, ...continuing].find(draft => draft.cueId === result.cueId && draft.after === result.input);
    const before = cueTextKey(theirs, result.cueId);
    if (!proof || before === null || cueTextKey(next, result.cueId) !== result.after) continue;
    const nextProof = { ...proof, before, after: result.after, [submittedText]: proof[submittedText] ?? result.input };
    if (before === result.after) {
      normalizedNoops.push(nextProof);
    } else {
      // Replace an identical pending endpoint so its normalization receipt is retained too.
      const duplicate = pending.findIndex(draft => draft.cueId === result.cueId && draft.lineage === proof.lineage
        && draft.before === before && draft.after === result.after);
      if (duplicate >= 0) pending[duplicate] = nextProof;
      else pending.push(nextProof);
    }
  }
  const kept = rememberCueDrafts(id, teamDoc(next), pending);
  retainTeamEdit(userId, id, { token: head.token, base: theirs, local: sent, updatedBy: head.updatedBy, teamId: head.teamId, cueDrafts: kept });
  return { base: theirs, token: head.token, doc: teamDoc(next), sent, cueDrafts: kept, normalizedNoops };
}

/**
 * Save one production. A refusal carries the teammate's document: merge this tab's edit onto it
 * (model/teamShowMerge.ts), show the result, and try again with the new token. Anything the merge
 * could not keep is said out loud in `notes`, naming whose save stood.
 */
async function pushSave(id: string): Promise<void> {
  const owner = running;
  if (!owner || !canAuthorAccount() || owner.userId !== libraryInUse()) return;
  if (inflight.has(id)) return; // The in-flight save re-schedules itself when it sees `dirty`.
  // This edit is in the outbox: another document's refusal is not this production's failure.
  const storageError = await commitDurableKey('spx-gfx-team-outbox');
  if (running !== owner || inflight.has(id) || deletedHere.has(id)) return;
  if (storageError) { setSaving(id, 'failed'); noteFailure(id, storageError); return; }
  // The operator may edit while IndexedDB is committing. Capture the document after that
  // wait so clearing dirty cannot mistake the older snapshot for the confirmed revision.
  const known = server.get(id);
  let sent = loadTeamShows().find((s) => s.id === id);
  if (!known || !sent) {
    setSaving(id, 'failed');
    return;
  }
  inflight.add(id);
  dirty.delete(id);
  let base = known.doc;
  let token = known.token;
  // THE SEND-TIME SETTLE (live-publishing G1 section 3): a copy no copy-truth build stamped whose
  // design differs from the server's copy this edit started from takes the server's design, so a
  // design an older page pulled from the library is dropped before anything goes up. The settled
  // record is what this tab shows from now on. Inside the save's error handling: a write that throws
  // (browser storage full) must leave the edit dirty and the save no longer in flight.
  let doc = teamDoc(sent);
  let failure: string | null = null;
  // Every attempt was refused because a teammate had saved first: the server is well.
  let overtaken = false;
  try {
    let cueDrafts = rememberCueDrafts(id, doc, localCueDrafts.get(id) ?? []);
    let normalizedNoops: LocalCueDraft[] = [];
    const settled = settleGraphics(sent.graphics, base.graphics, new Date().toISOString());
    if (settled.changed) {
      sent = { ...sent, graphics: settled.graphics };
      applyServerTeamShow(sent);
      doc = teamDoc(sent);
      cueDrafts = rememberCueDrafts(id, doc, cueDrafts);
      retainTeamEdit(owner.userId, id, { token, base, local: sent, updatedBy: known.updatedBy, teamId: known.teamId, cueDrafts, sent: sentFrom(id, token) });
    }
    for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
      sendingShows.set(id, doc);
      const { answer, error, unanswered } = await saveTeamProduction(id, token, doc, known.teamId);
      if (running !== owner || owner.userId !== libraryInUse()) return;
      if (!answer) {
        failure = error ?? 'The save failed.';
        if (unanswered) {
          const doubt = uncertain.get(id);
          uncertain.set(id, { token, restored: doubt?.token === token && doubt.restored, sent: sentFrom(id, token) });
        }
        dirty.add(id);
        break;
      }
      if (answer.saved) {
        acknowledgeTeamEdit(owner.userId, id, sent);
        uncertain.delete(id);
        rememberTeamHead(id, { token: answer.updatedAt, doc, updatedBy: answer.updatedBy, teamId: known.teamId },
          [...cueDrafts, ...normalizedNoops]);
        const current = loadTeamShows().find(show => show.id === id);
        const newer = pendingTeamEdits(owner.userId)[id];
        const proofs = remainingCueDrafts(localCueDrafts.get(id) ?? [], base, doc);
        if (dirty.has(id) && current) {
          const cueDrafts = rememberCueDrafts(id, current, proofs);
          if (newer?.tab === outboxTab() && newer.token === token && JSON.stringify(current) === JSON.stringify(newer.local)) {
            retainTeamEdit(owner.userId, id, {
              ...newer, token: answer.updatedAt, base: doc, updatedBy: answer.updatedBy, cueDrafts, sent: undefined,
            });
          }
        } else {
          localCueDrafts.delete(id);
          // Another tab's edit of this production waited for this save (#3198). One a closed tab
          // left is read and sent next; one an open tab holds is that tab's until it closes.
          if (newer && newer.tab !== outboxTab()) void sendLeftBehind(newer.tab);
        }
        setState({
          heads: { ...state.heads, [id]: { id, teamId: known.teamId, updatedAt: answer.updatedAt, updatedBy: answer.updatedBy } },
        });
        break;
      }
      // Refused: a teammate saved first. Their document is the new base.
      const theirs = teamDoc(teamRecord(answer.doc, { id, team_id: known.teamId, updated_at: answer.updatedAt, updated_by: answer.updatedBy }));
      rememberTeamHead(id, { token: answer.updatedAt, doc: theirs, updatedBy: answer.updatedBy, teamId: known.teamId });
      ({ base, token, doc, sent, cueDrafts, normalizedNoops } = mergeOntoHead(owner.userId, id,
        { token: answer.updatedAt, doc: theirs, updatedBy: answer.updatedBy, teamId: known.teamId },
        { token, base, doc, sent, cueDrafts, normalizedNoops }, loadTeamShows().find((s) => s.id === id)));
      if (attempt === MAX_SAVE_ATTEMPTS - 1) {
        failure = 'Teammates keep saving this production - your edit is on screen but not saved yet.';
        overtaken = true;
        dirty.add(id);
      }
    }
  } catch (error) {
    if (running !== owner) return;
    failure = error instanceof Error ? error.message : String(error);
    dirty.add(id);
  } finally {
    if (running === owner) {
      sendingShows.delete(id);
      inflight.delete(id);
    }
  }
  if (running !== owner) return;
  // A missing session stopped the save before it was sent (#3130): the server was not asked, so no
  // wait grows, and the next good read sends it (the end of refreshOnce).
  const unsent = failure === NO_SESSION;
  if (!unsent && !overtaken) noteSave(failure !== null);
  const quiet = overtaken && (saveRetries.get(id)?.overtaken ?? 0) < QUIET_OVERTAKEN;
  setSaving(id, failure && !quiet ? 'failed' : dirty.has(id) ? 'pending' : null);
  if (failure) {
    noteFailure(id, failure);
    if (dirty.has(id) && !unsent) scheduleRetry(id, overtaken);
  } else {
    saveRetries.delete(id);
    // A failure's line goes with the failure, or it reads as a problem after the retry has saved.
    // The lines it covered come back, before one written since, also when the failure's was read.
    if (state.notes[id] === failureNotes.get(id)) dismissTeamNote(id);
    const covered = coveredNotes.get(id);
    if (covered) setState({ notes: { ...state.notes, [id]: eachOnce(covered.concat(state.notes[id] ?? [])) } });
    failureNotes.delete(id);
    coveredNotes.delete(id);
    if (dirty.has(id)) scheduleSave(id);
  }
}

/** Lines read together, the same one once: a second merge in the same minute can say it again. */
function eachOnce(lines: TeamLine[]): TeamLine[] {
  return lines.filter((line, index) => lines.findIndex(other => JSON.stringify(other) === JSON.stringify(line)) === index);
}

function noteFailure(id: string, message: string): void {
  const shown = state.notes[id];
  if (shown !== undefined && shown !== failureNotes.get(id)) coveredNotes.set(id, (coveredNotes.get(id) ?? []).concat(shown));
  failureNotes.set(id, message);
  setState({ notes: { ...state.notes, [id]: message } });
}

/** Forget the "a teammate saved over you" line once it has been read. */
export function dismissTeamNote(id: string): void {
  if (!state.notes[id]) return;
  const notes = { ...state.notes };
  delete notes[id];
  setState({ notes });
}

/**
 * MOVE a personal production into a team (TEAMS_PLAN §4): copy it to `team_productions`, stamp the
 * published row with the team if there is one, then tombstone the personal record - ONE HOME PER
 * PRODUCTION, because two authorities for one rundown is the split-brain the design exists to
 * avoid. The id does not change, so the production page that asked stays on the same production,
 * and a published production keeps its four links: publishing is keyed by this id.
 *
 * The order is the safe one. The team row is written first, so a failure there changes nothing.
 * Stamping the published row can only be undone by the TEAM owner (0054's guard trigger), so it
 * comes second, and a failure there is reported rather than rolled back: republishing from the
 * team production stamps the row itself (control/hostedControl.ts sends `team_id`).
 */
export async function moveProductionToTeam(show: Show, teamId: string): Promise<{ error: string | null; warning: string | null }> {
  const sb = await getSupabase();
  if (!sb || !running) return { error: 'Teams need a signed-in account.', warning: null };
  if (show.teamId) return { error: 'This production is already in a team.', warning: null };
  const doc = teamDoc(show);
  const stored = await withoutAssets(sb, doc, teamId);
  const { data, error } = await sb
    .from('team_productions')
    .insert({ id: show.id, team_id: teamId, doc: stored, updated_by: running.userId })
    .select('id, team_id, updated_at, updated_by')
    .single();
  if (error || !data) {
    const taken = error?.code === '23505';
    return { error: taken ? 'A production with this id is already in a team.' : error?.message ?? 'The production could not be moved.', warning: null };
  }
  const row = data as HeadRow;
  server.set(row.id, { token: row.updated_at, doc, updatedBy: row.updated_by, teamId: row.team_id });
  // The team record goes in BEFORE the tombstone, so there is no moment in which this production
  // is in neither list.
  applyServerTeamShow({ ...doc, teamId: row.team_id });
  deleteShow(show.id);
  // What this browser kept for its audience is the team's now (audience/localAudience.ts).
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('spx-productions-gone', { detail: { toTeam: [show.id] } }));
  setState({ heads: { ...state.heads, [row.id]: toHead(row) } });

  let warning: string | null = null;
  if (show.hostedSlug) {
    const { error: stampError } = await sb.from('control_shows').update({ team_id: teamId }).eq('id', show.id);
    if (stampError) {
      warning = 'The production is in the team, but its published links are still yours alone. Publish it again from here and your teammates can operate and republish it.';
    }
  }
  void refreshTeams();
  return { error: null, warning };
}

/**
 * Delete a team production - the TEAM OWNER's call on both planes (0054 ruling 3). The published
 * row goes first, because a rundown deleted while its output URL stayed live is exactly the
 * orphan 0061 had to sweep up for personal productions. `unpublish` removes that row, or answers why
 * the delete is refused (control/publishedTidy.ts `unpublishForDelete`, #4405).
 */
export async function deleteTeamProduction(show: Show, unpublish: () => Promise<string | null>): Promise<{ error: string | null }> {
  const owner = running;
  const sb = await getSupabase();
  if (!sb) return { error: 'No backend configured.' };
  // A save on its way could answer after the row is gone and leave an edit that can never save.
  // None starts while the delete is out (pushSave).
  if (inflight.has(show.id)) return { error: 'Wait for this team production to finish saving.' };
  deletedHere.add(show.id);
  const refused = (error: string) => {
    if (running !== owner) return { error };
    deletedHere.delete(show.id);
    if (dirty.has(show.id) && !timers.has(show.id)) scheduleSave(show.id);
    return { error };
  };
  // Anything it throws is a refusal too: this tab must go on saving the production it kept.
  const open = await unpublish().catch(() => 'Could not reach the server. Try again.');
  if (open) return refused(open);
  const { data, error } = await sb.from('team_productions').delete().eq('id', show.id).select('id');
  if (error) return refused(error.message);
  if (!Array.isArray(data) || data.length === 0) return refused('Only the team owner can delete a team production.');
  if (running !== owner) return { error: null };
  server.delete(show.id);
  teamReads.delete(show.id);
  removeTeamShow(show.id);
  // Deleted on the server for everyone, so final here: what this browser kept for it goes too.
  // (audience/localAudience.ts, `followProductionsGone`).
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('spx-productions-gone', { detail: { final: [show.id] } }));
  if (owner) forgetHeldEdit(owner, show.id);
  void refreshTeams();
  return { error: null };
}

/** The team owner deleted it: an edit this tab still held for it can never save, and the outbox
 *  must not bring the production back (#2568). Recovery is for productions others take away. */
function forgetHeldEdit(owner: NonNullable<typeof running>, id: string): void {
  dirty.delete(id);
  const timer = timers.get(id);
  if (timer) { clearTimeout(timer); timers.delete(id); }
  localCueDrafts.delete(id);
  saveRetries.delete(id);
  failureNotes.delete(id);
  coveredNotes.delete(id);
  uncertain.delete(id);
  putOverNotes.delete(id);
  const saving = { ...state.saving }, notes = { ...state.notes };
  delete saving[id];
  delete notes[id];
  setState({ saving, notes });
  try {
    forgetTeamEdit(owner.userId, id);
  } catch {
    // Unreadable: it stays for recovery, and `deletedHere` keeps it from being restored.
  }
}
