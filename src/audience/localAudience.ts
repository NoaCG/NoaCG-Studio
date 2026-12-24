// THE LOCAL AUDIENCE PROVIDER — the inbox of an unpublished production, with a simulator.
//
// This is what REHEARSAL runs on, what an offline build runs on, and what the e2e suite drives.
// It is not a mock in the testing sense: it implements the whole `AudienceBackend` contract with
// the same caps, the same immutability of the original, and the same refusals, so a workflow
// that works here is the workflow, and the Supabase provider is a second implementation of an
// interface that has already been exercised rather than the first one anybody tried.
//
// WHAT IS KEPT, AND WHAT IS NOT (data-sources C0, reversing this file's earlier rule that it held
// nothing durable). Messages the OPERATOR put here - pasted now, imported later - are kept in
// browser storage per production, with their moderation: an inbox forgotten on reload lost the
// operator's own work, and the Playout tab and the Interaction tab are two browser tabs that must
// see the same inbox.
//
// THE ROOM is kept too (interaction spec R15): each question's round, what is live, the votes and
// what a rehearsal phone tab or a chat source sent. A question's current result is one round (O1),
// a vote's earlier counts are kept rounds of their own (O1 revised, 0127), a pasted message files
// under a round by id, and the production's other
// tabs and a rehearsal phone (`/join?rehearse=<id>`) have to see the same live question, so none of
// that can live in one tab's memory. Clear results is how a rehearsal's answers are removed.
// SIMULATED rows stay in memory, as before: invented questions must never accumulate.

import { libraryAccount } from '../model/accountScope.ts';
import { uuid } from '../model/id.ts';
import { QUESTION_LIMITS, isQuestionId } from '../model/questions.ts';
import { cleanWord, type WordTally } from '../model/wordCloud.ts';
import { CHAT_VOTES_MAX, CHAT_VOTE_ALLOWANCE_MS, firstPerVoter, latestPerVoter, type ChatVote, type ChatVoteOutcome } from './chatVotes.ts';
import { localVoterKey } from './voteExport.ts';
import {
  AUDIENCE_LIMITS,
  QUESTION_CLOSED,
  UPVOTE_CLOSED,
  UPVOTE_IN,
  VOTE_FINAL,
  WORD_ALREADY_SENT,
  TOO_MANY_MESSAGES,
  WORD_REFUSED,
  OPERATOR_ADD_MAX,
  OPERATOR_SETTLE_MAX,
  clampProvenance,
  clampSubmission,
  type AudienceBackend,
  type JoinAudience,
  type AudienceRound,
  type AudienceState,
  type AudienceSubmission,
  openRoundOf,
  type AudienceTally,
  type JoinView,
  type QuestionLive,
  type RoundVote,
  type SubmitResult,
  votesCanChange,
  isNickname,
  cleanNickname,
  NICKNAME_MAX,
  NICKNAME_REFUSED,
  NICKNAME_SOURCE,
} from './audienceTypes.ts';
import type { QuizScore } from '../model/leaderboard.ts';

/** Rehearsal names and questions. Deliberately bland and clearly fictional: a simulator that
 *  produced realistic-looking personal material would put words in nobody's mouth by accident,
 *  and an operator practising should be able to tell rehearsal from air at a glance. */
const SAMPLE_AUTHORS = ['Sam (rehearsal)', 'Alex (rehearsal)', 'Jo (rehearsal)', 'Kim (rehearsal)', 'Ravi (rehearsal)'];
const SAMPLE_QUESTIONS = [
  'How did the team prepare for tonight?',
  'What changed at half time?',
  'Will there be a repeat next season?',
  'Can you explain that decision again?',
  'Who is the one to watch in the second half?',
  'How long have you been doing this?',
];
const SAMPLE_COMMENTS = [
  'Watching from the north stand — great atmosphere.',
  'First time following along, really enjoying it.',
  'That was the best save of the season.',
  'Hello from the school hall, we are all watching together.',
];

/** Rehearsal words for a Word question, repeated so the list has an order by frequency: one
 *  simulated phone sends one word. */
const SAMPLE_WORDS = ['Exciting', 'Tense', 'Exciting', 'Loud', 'Fun', 'Exciting', 'Tense', 'Proud'];

/** The rate caps a server trigger would enforce, mirrored here so rehearsal behaves like air. */
const PER_DEVICE_WINDOW_MS = 30_000;
const PER_DEVICE_MAX = 3;

export interface LocalAudienceOptions {
  productionName: string;
  /** Deterministic sequence for the simulator, so a spec never depends on randomness. */
  seed?: number;
  /** Keep operator-added candidates in browser storage under this production. Absent = memory
   *  only (a Node test, or a provider nobody reloads). */
  showId?: string;
  /** Who the kept entry belongs to (`ownerOfProduction`), asked at each write. Absent on a
   *  rehearsal phone, which records no owner. */
  owner?: () => string;
}

/** Where operator-added candidates are kept: production id -> rows. Plain localStorage, as the
 *  live data tree is (model/productionState.ts): small, per machine, and it has to survive a
 *  reload and be seen by the production's other tab. */
export const LOCAL_INBOX_KEY = 'spx-gfx-audience-inbox';

/** The stored format's version (`root/version-every-persisted-format-ship-breaking`). A store
 *  written by a newer build is read-only here: shown when its rows still read, never rewritten. */
export const LOCAL_INBOX_VERSION = 1;

type InboxStore = Record<string, AudienceSubmission[]>;

const STATUSES = new Set(['new', 'approved', 'rejected']);
const text = (v: unknown): v is string => typeof v === 'string';
const optionalText = (v: unknown) => v === undefined || v === null || typeof v === 'string';

/** A stored row that has the shape this build renders, or null. Damaged rows are skipped rather
 *  than handed to the Messages view, where a missing field would throw mid-show. */
function readRow(raw: unknown): AudienceSubmission | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!text(r.id) || !text(r.createdAt) || !text(r.author) || !text(r.body)) return null;
  if (!text(r.broadcastAuthor) || !text(r.broadcastBody) || !text(r.status) || !STATUSES.has(r.status)) return null;
  if (!optionalText(r.usedAt) || !optionalText(r.externalId) || !optionalText(r.source) || !optionalText(r.reference)) return null;
  if (!optionalText(r.withdrawnAt) || !optionalText(r.roundId)) return null;
  return {
    id: r.id,
    createdAt: r.createdAt,
    author: r.author,
    body: r.body,
    broadcastAuthor: r.broadcastAuthor,
    broadcastBody: r.broadcastBody,
    anonymize: r.anonymize === true,
    status: r.status as AudienceSubmission['status'],
    shortlisted: r.shortlisted === true,
    usedAt: (r.usedAt as string | null | undefined) ?? null,
    externalId: (r.externalId as string | null | undefined) ?? null,
    source: (r.source as string | null | undefined) ?? null,
    reference: (r.reference as string | null | undefined) ?? null,
    withdrawnAt: (r.withdrawnAt as string | null | undefined) ?? null,
    roundId: (r.roundId as string | null | undefined) ?? null,
  };
}

/** Productions this browser deleted, by the stamp of the tombstone the delete left: production id
 *  -> that tombstone's `updatedAt`. ADDITIVE OPTIONAL in the stored envelope (an older build
 *  rewrites the store without it, and the messages are then simply kept). See
 *  `noteProductionDeleted`. */
type DeleteMarks = Record<string, string>;

/**
 * WHOSE ENTRY THIS IS (#3553). Both stores are browser-wide, but productions are per library
 * (model/accountScope.ts), so a production missing from the loaded library proves nothing on its
 * own: the entry may be another account's, the signed-out workspace's, or a team's. So each entry
 * records, when it is CREATED, the library it was made in: an account id, `team` for a team
 * production, or `signed-out`. Later writes refresh `at` and keep `by` (a team production makes it
 * `team`). ADDITIVE OPTIONAL in both envelopes: an older build rewrites a store without it, and its
 * entries are then unowned. An entry that exists with no owner (written before this, or rewritten
 * by an older build) is never given one: its history is unknown, so `sweepOrphanedAudience` never
 * removes it. A `team` entry also names WHICH team, from the first team read that lists its
 * production: the only way to ask the server later whether that team still has it.
 */
export interface EntryOwner {
  by: string;
  at: string;
  team?: string;
}
type Owners = Record<string, EntryOwner>;

export const TEAM_OWNER = 'team';
export const SIGNED_OUT_OWNER = 'signed-out';

function readOwners(raw: unknown): Owners {
  const owners: Owners = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return owners;
  for (const [showId, o] of Object.entries(raw as Record<string, unknown>)) {
    const r = o as Partial<EntryOwner> | null;
    if (r && text(r.by) && r.by && text(r.at)) owners[showId] = { by: r.by, at: r.at, ...(text(r.team) && r.team ? { team: r.team } : {}) };
  }
  return owners;
}

/** The owner the operator's page names for a production: `team`, else `library`, the library
 *  the page LOADED (durableStore `libraryInUse`, never the stored account name, which changes a
 *  moment before the reload that loads that account's library). */
export function ownerOfProduction(team: boolean, library: string | null): string {
  return team ? TEAM_OWNER : library ?? SIGNED_OUT_OWNER;
}

/** The owners after a write to `showId`'s entry by a writer that names `now` as its owner (none on
 *  a rehearsal phone, which cannot tell); `had` = the store held an entry for it before. */
function stampOwner(owners: Owners, showId: string, had: boolean, now: string | undefined): Owners {
  const known = owners[showId];
  if (known ? false : had || !now) return owners;
  const by = now === TEAM_OWNER ? TEAM_OWNER : known?.by ?? (now as string);
  return { ...owners, [showId]: { ...known, by, at: new Date().toISOString() } };
}

/** Only the owners of entries the store still holds. */
function ownersOf(owners: Owners, held: object): Owners {
  return Object.fromEntries(Object.entries(owners).filter(([id]) => id in held));
}

/** The store, and whether this build may write it. Unreadable is empty and writable, never a
 *  crash on the way into the Messages view; a newer version is read-only. */
export function readInbox(): { store: InboxStore; writable: boolean; marks: DeleteMarks; owners: Owners } {
  const empty = () => ({ store: {}, writable: true, marks: {}, owners: {} });
  try {
    const raw = globalThis.localStorage?.getItem(LOCAL_INBOX_KEY);
    if (!raw) return empty();
    const parsed = JSON.parse(raw) as { v?: unknown; inbox?: unknown; deleted?: unknown; owners?: unknown } | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty();
    const writable = parsed.v === LOCAL_INBOX_VERSION;
    if (typeof parsed.v !== 'number' || parsed.v < LOCAL_INBOX_VERSION) return empty();
    const store: InboxStore = {};
    const inbox = parsed.inbox && typeof parsed.inbox === 'object' ? (parsed.inbox as Record<string, unknown>) : {};
    for (const [showId, rows] of Object.entries(inbox)) {
      if (!Array.isArray(rows)) continue;
      const read = rows.map(readRow).filter((r): r is AudienceSubmission => r !== null);
      if (read.length > 0) store[showId] = read;
    }
    const marks: DeleteMarks = {};
    if (parsed.deleted && typeof parsed.deleted === 'object' && !Array.isArray(parsed.deleted)) {
      for (const [showId, stamp] of Object.entries(parsed.deleted as Record<string, unknown>)) if (text(stamp)) marks[showId] = stamp;
    }
    return { store, writable, marks, owners: ownersOf(readOwners(parsed.owners), store) };
  } catch {
    return empty();
  }
}

/** False when the browser refused the write (quota, private mode) or the store is newer. The
 *  delete marks and owners are carried over as stored unless `marks` or `owners` replaces them;
 *  an owner whose entry is gone goes with it. */
function writeInbox(store: InboxStore, marks?: DeleteMarks, owners?: Owners): boolean {
  try {
    const current = readInbox();
    if (!globalThis.localStorage || !current.writable) return false;
    const deleted = marks ?? current.marks;
    const kept = ownersOf(owners ?? current.owners, store);
    const envelope: Record<string, unknown> = { v: LOCAL_INBOX_VERSION, inbox: store };
    if (Object.keys(deleted).length > 0) envelope.deleted = deleted;
    if (Object.keys(kept).length > 0) envelope.owners = kept;
    globalThis.localStorage.setItem(LOCAL_INBOX_KEY, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

/** Productions whose kept messages are moving to a published inbox right now. */
const moving = new Set<string>();

/**
 * PUBLISHING MOVES THE KEPT MESSAGES. Once a production is published its Messages view reads the
 * published inbox, so the messages kept here before publishing are copied into it through the
 * operator door (`addCandidates`, at most OPERATOR_ADD_MAX a call), with their broadcast edits and
 * moderation, then forgotten here. Each carries an external id (`local:<id>` when it had none), so
 * a second attempt after a failure adds nothing twice. A failure leaves them kept, to move later.
 */
export async function moveKeptMessages(showId: string, to: AudienceBackend): Promise<void> {
  if (moving.has(showId)) return;
  const rows = readInbox().store[showId] ?? [];
  if (rows.length === 0) return;
  moving.add(showId);
  try {
    for (let at = 0; at < rows.length; at += OPERATOR_ADD_MAX) {
      const chunk = rows.slice(at, at + OPERATOR_ADD_MAX).map((r) => ({ ...r, externalId: r.externalId || `local:${r.id}` }));
      const byExternal = new Map(chunk.map((r) => [r.externalId, r] as const));
      // A kept message's round is a LOCAL round, which the published production does not have, so
      // it moves under no question.
      const added = await to.addCandidates(
        chunk.map((r) => ({ author: r.author, body: r.body, externalId: r.externalId, source: r.source, reference: r.reference })),
      );
      // A row the published inbox already held (a Sheet or YouTube import got there first since
      // publishing) is not added again; it still takes this browser's moderation of it.
      const addedIds = new Set(added.map((r) => r.externalId));
      const held = chunk.some((r) => !addedIds.has(r.externalId))
        ? (await to.list()).filter((r) => r.externalId && byExternal.has(r.externalId) && !addedIds.has(r.externalId))
        : [];
      for (const row of [...added, ...held]) {
        const was = row.externalId ? byExternal.get(row.externalId) : undefined;
        if (!was) continue;
        const { broadcastAuthor, broadcastBody, anonymize, status, shortlisted, usedAt } = was;
        if (
          broadcastAuthor !== row.broadcastAuthor || broadcastBody !== row.broadcastBody || anonymize !== row.anonymize ||
          status !== row.status || shortlisted !== row.shortlisted || (usedAt ?? null) !== (row.usedAt ?? null)
        ) {
          await to.update(row.id, { broadcastAuthor, broadcastBody, anonymize, status, shortlisted, usedAt });
        }
      }
      const moved = new Set(chunk.map((r) => r.id));
      const { store } = readInbox();
      const left = (store[showId] ?? []).filter((r) => !moved.has(r.id));
      if (left.length > 0) store[showId] = left;
      else delete store[showId];
      writeInbox(store);
    }
  } finally {
    moving.delete(showId);
  }
}

/** Where the ROOM is kept: production id -> its rounds, live state, votes and phone answers. */
export const LOCAL_ROOM_KEY = 'spx-gfx-audience-room';

/** The room store's version. A store written by a newer build is read-only here. */
export const LOCAL_ROOM_VERSION = 1;

interface PhoneAnswer extends AudienceSubmission {
  /** The sending device. Never handed to an operator surface (`list` strips it). */
  device: string;
}

/** A production's room. What phones see (open, mode, prompt) is not stored: it is read off the
 *  open round, so it cannot disagree with it (R18). */
export interface Room {
  name: string;
  rounds: AudienceRound[];
  /** roundId -> device -> option. The key IS the dedupe; an overwrite is "change your vote". */
  votes: Record<string, Record<string, number>>;
  /** roundId -> device -> when that vote was last taken, for the export (0127). Additive optional in
   *  the store: a vote kept before it has no time and exports with an empty one. */
  voteAt: Record<string, Record<string, string>>;
  /** roundId -> chat voter (`yt:...`, `tw:...`) -> the option and the platform time it was said
   *  (interaction spec, "Chat votes"). Additive optional in the store: an older build ignores it. */
  chatVotes: Record<string, Record<string, ChatVote>>;
  answers: PhoneAnswer[];
  /** message id -> the devices that upvoted it (Questions and answers). The set IS the dedupe. Additive
   *  optional in the store: an older build ignores it. */
  upvotes?: Record<string, string[]>;
  /** Phones may give a nickname (AC-8), once a quiz has gone live. Additive optional in the store. */
  nicknames?: boolean;
}

const emptyRoom = (name: string): Room => ({
  name,
  rounds: [],
  votes: {},
  voteAt: {},
  chatVotes: {},
  answers: [],
});

/** A stored round this build can use, or null. */
function readRound(raw: unknown): AudienceRound | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!text(r.id) || !text(r.kind) || !text(r.question) || !Array.isArray(r.options) || !text(r.openedAt)) return null;
  if (r.kind !== 'poll' && r.kind !== 'quiz' && r.kind !== 'open' && r.kind !== 'word') return null;
  return {
    id: r.id,
    kind: r.kind,
    questionId: text(r.questionId) ? r.questionId : null,
    revision: typeof r.revision === 'number' ? r.revision : 1,
    question: r.question,
    options: r.options.filter(text),
    correctOption: typeof r.correctOption === 'number' ? r.correctOption : null,
    openedAt: r.openedAt,
    closedAt: text(r.closedAt) ? r.closedAt : null,
    allowChange: r.allowChange !== false,
    earlierOf: text(r.earlierOf) ? r.earlierOf : null,
    upvotes: typeof r.upvotes === 'boolean' ? r.upvotes : null,
  };
}

function readRoomOf(raw: unknown, name: string): Room {
  const room = emptyRoom(name);
  if (!raw || typeof raw !== 'object') return room;
  const r = raw as Record<string, unknown>;
  if (text(r.name) && r.name) room.name = r.name;
  room.rounds = Array.isArray(r.rounds) ? r.rounds.map(readRound).filter((x): x is AudienceRound => x !== null) : [];
  if (r.votes && typeof r.votes === 'object') {
    for (const [roundId, byDevice] of Object.entries(r.votes as Record<string, unknown>)) {
      if (!byDevice || typeof byDevice !== 'object') continue;
      const kept: Record<string, number> = {};
      for (const [device, option] of Object.entries(byDevice as Record<string, unknown>)) {
        if (typeof option === 'number') kept[device] = option;
      }
      room.votes[roundId] = kept;
    }
  }
  if (r.voteAt && typeof r.voteAt === 'object') {
    for (const [roundId, byDevice] of Object.entries(r.voteAt as Record<string, unknown>)) {
      if (!byDevice || typeof byDevice !== 'object') continue;
      room.voteAt[roundId] = Object.fromEntries(Object.entries(byDevice as Record<string, unknown>).filter((e): e is [string, string] => text(e[1])));
    }
  }
  if (r.chatVotes && typeof r.chatVotes === 'object') {
    for (const [roundId, byVoter] of Object.entries(r.chatVotes as Record<string, unknown>)) {
      if (!byVoter || typeof byVoter !== 'object') continue;
      const kept: Record<string, ChatVote> = {};
      for (const [voter, raw] of Object.entries(byVoter as Record<string, unknown>)) {
        const v = raw as Partial<ChatVote> | null;
        if (v && typeof v.option === 'number' && text(v.at)) kept[voter] = { voter, option: v.option, at: v.at };
      }
      room.chatVotes[roundId] = kept;
    }
  }
  if (r.nicknames === true) room.nicknames = true;
  if (r.upvotes && typeof r.upvotes === 'object' && !Array.isArray(r.upvotes)) {
    room.upvotes = Object.fromEntries(
      Object.entries(r.upvotes as Record<string, unknown>).flatMap(([id, devices]) => (Array.isArray(devices) ? [[id, [...new Set(devices.filter(text))]]] : [])),
    );
  }
  room.answers = Array.isArray(r.answers)
    ? r.answers.flatMap((a) => {
        const row = readRow(a);
        const device = (a as { device?: unknown } | null)?.device;
        return row && text(device) ? [{ ...row, device }] : [];
      })
    : [];
  return room;
}

/** The last store read, by its raw text: every provider call reads the room, and most reads find
 *  the text unchanged, so it is parsed once per change rather than once per call. */
let lastRead: { raw: string; result: RoomsRead } | null = null;

interface RoomsRead {
  rooms: Record<string, unknown>;
  writable: boolean;
  owners: Owners;
}

/** Every production's room, and whether this build may write the store. Treat the result as read
 *  only: it is shared with the next read of the same text. */
function readRooms(): RoomsRead {
  try {
    const raw = globalThis.localStorage?.getItem(LOCAL_ROOM_KEY);
    if (!raw) return { rooms: {}, writable: true, owners: {} };
    if (lastRead?.raw === raw) return lastRead.result;
    const result = parseRooms(raw);
    lastRead = { raw, result };
    return result;
  } catch {
    return { rooms: {}, writable: true, owners: {} };
  }
}

function parseRooms(raw: string): RoomsRead {
  try {
    const parsed = JSON.parse(raw) as { v?: unknown; rooms?: unknown; owners?: unknown } | null;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.v !== 'number' || parsed.v < LOCAL_ROOM_VERSION) {
      return { rooms: {}, writable: true, owners: {} };
    }
    const rooms = parsed.rooms && typeof parsed.rooms === 'object' ? (parsed.rooms as Record<string, unknown>) : {};
    return { rooms, writable: parsed.v === LOCAL_ROOM_VERSION, owners: ownersOf(readOwners(parsed.owners), rooms) };
  } catch {
    return { rooms: {}, writable: true, owners: {} };
  }
}

/** Write the whole room store, with the owners of the rooms it still holds. */
function writeRooms(rooms: Record<string, unknown>, owners: Owners): void {
  const kept = ownersOf(owners, rooms);
  const envelope: Record<string, unknown> = { v: LOCAL_ROOM_VERSION, rooms };
  if (Object.keys(kept).length > 0) envelope.owners = kept;
  globalThis.localStorage.setItem(LOCAL_ROOM_KEY, JSON.stringify(envelope));
}

function writeRoom(showId: string, room: Room, owner: string | undefined): boolean {
  try {
    const { rooms, writable, owners } = readRooms();
    if (!globalThis.localStorage || !writable) return false;
    writeRooms({ ...rooms, [showId]: room }, stampOwner(owners, showId, showId in rooms, owner));
    return true;
  } catch {
    return false;
  }
}

/** Run a change to the whole room store under the lock every room change takes (`exclusive` in
 *  the provider), so it cannot undo another tab's change to another room. Without Web Locks (Node)
 *  there is one tab, and it runs as it is. */
async function withRoomLock(run: () => void): Promise<void> {
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (locks) await locks.request(LOCAL_ROOM_KEY, async () => run());
  else run();
}

/**
 * A DELETED PRODUCTION'S KEPT AUDIENCE GOES WITH IT (#1555). Its kept messages are other people's
 * words, sometimes with a private reference, and its room holds rehearsal answers and votes; none
 * of it should outlive the production.
 *
 * WHEN. A personal delete leaves a tombstone, and a tombstone is not final: a newer copy from
 * another device (sync is last-writer-wins) brings the production back, and with it its Messages
 * view. Only the tombstone's PURGE (the sync controller's 90-day cleanup) is final. But a MOVE to a
 * team leaves the same tombstone while the production lives on under its id, still reading these
 * messages, and the purge cannot tell the two apart. So the operator's own delete marks the
 * production here with its tombstone's stamp (`noteProductionDeleted`), and the purge forgets only
 * a production whose purged tombstone carries that very stamp (`forgetPurgedAudience`). A restore
 * followed by a move leaves a new stamp, so it is never mistaken for the delete.
 */
export function noteProductionDeleted(showId: string, tombstoneStamp: string): void {
  const { store, writable, marks } = readInbox();
  if (!writable || (!store[showId] && readRooms().rooms[showId] === undefined)) return;
  writeInbox(store, { ...marks, [showId]: tombstoneStamp });
}

/** The purge dropped these tombstones: forget what a marked delete left, and the marks with them. */
export async function forgetPurgedAudience(purged: ReadonlyArray<{ id: string; updatedAt: string }>): Promise<void> {
  const { marks } = readInbox();
  const unmark = purged.filter((p) => p.id in marks).map((p) => p.id);
  if (unmark.length === 0) return;
  await forgetKeptAudience(purged.filter((p) => marks[p.id] === p.updatedAt).map((p) => p.id), unmark);
}

/** Remove these productions' kept messages and rooms now (a delete that is already final), and
 *  their delete marks. A store written by a newer build is left as it is. */
export async function forgetKeptAudience(showIds: readonly string[], unmark: readonly string[] = showIds): Promise<void> {
  const { store, writable, marks } = readInbox();
  if (writable && (showIds.some((id) => id in store) || unmark.some((id) => id in marks))) {
    for (const id of showIds) delete store[id];
    for (const id of unmark) delete marks[id];
    writeInbox(store, marks);
  }
  if (showIds.length === 0) return;
  const run = () => {
    const { rooms, writable: roomWritable, owners } = readRooms();
    if (!globalThis.localStorage || !roomWritable || !showIds.some((id) => id in rooms)) return;
    const next = { ...rooms };
    for (const id of showIds) delete next[id];
    try {
      writeRooms(next, owners);
    } catch {
      // A refused write keeps the room; the next delete of it tries again.
    }
  };
  await withRoomLock(run);
}

/** How long an owned entry must go unwritten before a sweep may take it. A production made in
 *  another tab moments ago may not have reached this tab's copy of the library yet, while its
 *  messages, in plain localStorage, already have. */
export const SWEEP_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * ENTRIES LEFT BY DELETES THIS BROWSER NEVER SAW (#3553). `present` is every production the
 * signed-in `account` has: its personal records, tombstones included, and every team production it
 * can see. An entry is removed only when its recorded owner is that account, which is also the
 * library loaded here, it is not in `present`, and it has not been written for SWEEP_AFTER_MS. So a
 * tombstoned production keeps its entries until its purge, a production moved to a team is kept
 * (it is a team production the account can see), and unowned, `team`, `signed-out` and other
 * accounts' entries are never removed. Answers the ids it removed. `teamOf` names the team of each
 * production in `present.team`, which the team's own entries then record.
 */
export async function sweepOrphanedAudience(
  account: string,
  present: { personal?: readonly string[]; team: readonly string[]; teamOf?: Readonly<Record<string, string>> },
  now = Date.now(),
): Promise<string[]> {
  if (!account || account !== libraryAccount()) return [];
  const team = new Set(present.team);
  // Without the personal list this only adopts the account's team productions.
  const known = present.personal ? new Set([...present.personal, ...present.team]) : null;
  // An entry of a production the account sees in a team is the team's from now on (a move made
  // here or on another device), so leaving that team later never reads as its delete.
  const adopt = (owners: Owners): Owners =>
    Object.fromEntries(Object.entries(owners).map(([id, o]) => {
      if (!team.has(id) || (o.by !== account && o.by !== TEAM_OWNER)) return [id, o];
      const teamId = present.teamOf?.[id] ?? o.team;
      return [id, o.by === TEAM_OWNER && o.team === teamId ? o : { ...o, by: TEAM_OWNER, ...(teamId ? { team: teamId } : {}) }];
    }));
  const adopted = (was: Owners, next: Owners) => Object.keys(was).some((id) => was[id] !== next[id]);
  const orphaned = (owners: Owners, held: object) =>
    Object.keys(held).filter((id) => {
      const owner = owners[id];
      return !!known && owner?.by === account && !known.has(id) && now - Date.parse(owner.at) >= SWEEP_AFTER_MS;
    });
  const ownsAny = (owners: Owners) => Object.values(owners).some((o) => o.by === account || o.by === TEAM_OWNER);
  const removed = new Set<string>();
  const { store, writable, marks, owners } = readInbox();
  const fromInbox = writable ? orphaned(owners, store) : [];
  const inboxOwners = adopt(owners);
  if (writable && (fromInbox.length > 0 || adopted(owners, inboxOwners))) {
    for (const id of fromInbox) {
      delete store[id];
      delete marks[id];
    }
    if (writeInbox(store, marks, inboxOwners)) fromInbox.forEach((id) => removed.add(id));
  }
  const run = () => {
    const { rooms, writable: roomWritable, owners: roomOwners } = readRooms();
    if (!roomWritable || !globalThis.localStorage || !ownsAny(roomOwners)) return;
    const fromRooms = orphaned(roomOwners, rooms);
    const nextOwners = adopt(roomOwners);
    if (fromRooms.length === 0 && !adopted(roomOwners, nextOwners)) return;
    const next = { ...rooms };
    for (const id of fromRooms) delete next[id];
    try {
      writeRooms(next, nextOwners);
      fromRooms.forEach((id) => removed.add(id));
    } catch {
      // A refused write keeps the rooms; the next sweep tries again.
    }
  };
  await withRoomLock(run);
  return [...removed];
}

/** A team production this browser keeps an entry for, and the team it was in. */
export interface TeamEntry {
  id: string;
  team: string;
}

/**
 * A TEAM OWNER DELETED IT ELSEWHERE (#3553). A complete team read no longer lists a production
 * whose entry names a team this account is still in. That is only a reason to ASK: a membership
 * that ended between the reads looks the same. `deleted` answers the ones the server shows are
 * gone while this account is in their team, and only those are forgotten. A failed or missing
 * answer, or a team this account is no longer in, keeps everything.
 */
export async function forgetDeletedTeamAudience(
  present: { team: readonly string[]; memberOf: readonly string[] },
  deleted: (asked: TeamEntry[]) => Promise<readonly string[]>,
): Promise<void> {
  const listed = new Set(present.team);
  const asked = new Map<string, TeamEntry>();
  for (const { owners } of [readInbox(), readRooms()]) {
    for (const [id, o] of Object.entries(owners)) {
      if (o.by === TEAM_OWNER && o.team && present.memberOf.includes(o.team) && !listed.has(id)) asked.set(id, { id, team: o.team });
    }
  }
  if (asked.size === 0) return;
  const gone = (await deleted([...asked.values()])).filter((id) => asked.has(id));
  if (gone.length > 0) await forgetKeptAudience(gone);
}

/** Announced by the backend, which may not import this plane: `{ purged }` from the sync
 *  controller's tombstone purge, `{ final }` from a team owner's server delete, `{ present }` from
 *  a complete read of the signed-in account's team productions (backend/teamProductions.ts). */
export const PRODUCTIONS_GONE_EVENT = 'spx-productions-gone';

interface ProductionsGone {
  purged?: Array<{ id: string; updatedAt: string }>;
  final?: string[];
  present?: {
    account: string;
    personal?: string[];
    team: string[];
    /** Each listed team production's team. */
    teamOf?: Record<string, string>;
    /** The teams the account is in, and the server's word on which of their productions are deleted. */
    memberOf?: string[];
    deleted?: (asked: TeamEntry[]) => Promise<string[]>;
  };
  /** Moved into a team here: its entries are the team's from now on. */
  toTeam?: string[];
}

/** These productions are team productions now: whoever recorded their entries, they are the
 *  team's from now on, so they are never swept. */
export async function adoptForTeam(showIds: readonly string[]): Promise<void> {
  const retag = (owners: Owners) => {
    const next = { ...owners };
    for (const id of showIds) if (next[id] && next[id].by !== TEAM_OWNER) next[id] = { ...next[id], by: TEAM_OWNER };
    return next;
  };
  const { store, writable, owners } = readInbox();
  if (writable && showIds.some((id) => owners[id] && owners[id].by !== TEAM_OWNER)) writeInbox(store, undefined, retag(owners));
  const run = () => {
    const { rooms, writable: roomWritable, owners: roomOwners } = readRooms();
    if (!roomWritable || !globalThis.localStorage || !showIds.some((id) => roomOwners[id] && roomOwners[id].by !== TEAM_OWNER)) return;
    try {
      writeRooms(rooms, retag(roomOwners));
    } catch {
      // Kept as it was; the next team read adopts it.
    }
  };
  await withRoomLock(run);
}

/** Follow those announcements for the life of the page (main.tsx, before sync starts). */
export function followProductionsGone(): () => void {
  const onGone = (e: Event) => {
    const detail = (e as CustomEvent<ProductionsGone>).detail ?? {};
    if (detail.purged?.length) void forgetPurgedAudience(detail.purged).catch(() => undefined);
    if (detail.final?.length) void forgetKeptAudience(detail.final).catch(() => undefined);
    if (detail.toTeam?.length) void adoptForTeam(detail.toTeam).catch(() => undefined);
    const { present } = detail;
    if (present) {
      const { account, team, memberOf, deleted } = present;
      void sweepOrphanedAudience(account, present)
        .then(() => (memberOf && deleted ? forgetDeletedTeamAudience({ team, memberOf }, deleted) : undefined))
        .catch(() => undefined);
    }
  };
  window.addEventListener(PRODUCTIONS_GONE_EVENT, onGone);
  return () => window.removeEventListener(PRODUCTIONS_GONE_EVENT, onGone);
}

/** The query parameter, and the page, of a rehearsal phone (`src/join/main.ts`). */
export const REHEARSE_PARAM = 'rehearse';
export function rehearsalPageUrl(showId: string): string {
  return `/join?${REHEARSE_PARAM}=${encodeURIComponent(showId)}`;
}

/** The room a rehearsal phone tab reads (`/join?rehearse=<id>`): its production name as the
 *  operator's tab last wrote it, or empty when this browser holds none. */
export function localRoomName(showId: string): string {
  return readRoomOf(readRooms().rooms[showId], '').name;
}

/** The question's snapshot in the server's own normal form (0111), so comparing is fair. */
function snapshotOf(question: QuestionLive): { kind: AudienceRound['kind']; text: string; options: string[]; allowChange?: boolean; upvotes?: boolean } | string {
  if (!isQuestionId(question.id)) return 'not a question';
  const textNow = question.text.trim().slice(0, QUESTION_LIMITS.text);
  if (!textNow) return 'a question needs its text';
  if (question.type === 'open') return { kind: 'open', text: textNow, options: [], allowChange: true, upvotes: question.upvotes };
  if (question.type === 'word') return { kind: 'word', text: textNow, options: [], allowChange: true };
  if (question.type !== 'choice') return 'not a question';
  // Like the server, blanks are not dropped here: the composer already cleaned them.
  const options = (question.options ?? []).map((o) => o.trim().slice(0, QUESTION_LIMITS.option)).slice(0, QUESTION_LIMITS.maxOptions);
  if (options.length < QUESTION_LIMITS.minOptions) return 'a vote needs two options at least';
  // Absent (a page from before the policy) keeps the round's own, as the server does (0127).
  return { kind: 'poll', text: textNow, options, allowChange: question.allowChange };
}

export interface LocalAudience extends AudienceBackend, JoinAudience {
  /** Simulate viewers sending something in: answers to the live Open question, one word per
   *  simulated phone to a live Word question, or unfiled. */
  simulate(count?: number): AudienceSubmission[];
  /** Simulate votes landing on the open round. */
  simulateVotes(counts: number[]): void;
  /** Subscribe to any change — the workspace polls a real backend and listens here. */
  onChange(cb: () => void): () => void;
}

/**
 * One provider PER PRODUCTION, for the life of the tab.
 *
 * It is a module-level registry rather than component state because the Interaction workspace
 * unmounts every time the operator visits Playout or Data, and an inbox that emptied itself on
 * a tab switch would be useless — the same class of defect as the PROGRAM monitor losing air on
 * that round trip. Its operator-added rows and its room are also in browser storage (above); its
 * simulated rows live only here.
 */
const byProduction = new Map<string, LocalAudience>();

export function localAudienceFor(showId: string, productionName: string, owner?: () => string): LocalAudience {
  const existing = byProduction.get(showId);
  if (existing) return existing;
  const made = createLocalAudience({ productionName, showId, owner });
  byProduction.set(showId, made);
  return made;
}

export function createLocalAudience(options: LocalAudienceOptions): LocalAudience {
  /** Simulated rows: memory only. */
  const submissions: AudienceSubmission[] = [];
  const sends = new Map<string, number[]>();
  let seq = options.seed ?? 0;
  const listeners: Array<() => void> = [];
  const changed = () => listeners.forEach((cb) => cb());
  /** The kept rows: browser storage when there is a production to key them by, else memory. */
  let keptInMemory: AudienceSubmission[] = [];
  const kept = (): AudienceSubmission[] => (options.showId ? readInbox().store[options.showId] ?? [] : keptInMemory);
  const keep = (rows: AudienceSubmission[]): boolean => {
    if (!options.showId) {
      keptInMemory = rows;
      return true;
    }
    const { store, owners } = readInbox();
    const had = options.showId in store;
    if (rows.length > 0) store[options.showId] = rows;
    else delete store[options.showId];
    return writeInbox(store, undefined, rows.length > 0 ? stampOwner(owners, options.showId, had, options.owner?.()) : owners);
  };
  /** The room: browser storage per production, else memory. Each write reads it fresh, so two
   *  tabs never write a room one of them read before the other's change. */
  let roomInMemory: Room = emptyRoom(options.productionName);
  const room = (): Room => {
    if (!options.showId) return roomInMemory;
    const read = readRoomOf(readRooms().rooms[options.showId], options.productionName);
    if (options.productionName) read.name = options.productionName;
    return read;
  };
  const saveRoom = (next: Room): boolean => {
    if (!options.showId) {
      roomInMemory = next;
      return true;
    }
    return writeRoom(options.showId, next, options.owner?.());
  };
  const mustSave = (next: Room) => {
    if (!saveRoom(next)) throw new Error('This browser refused to keep the change.');
  };
  // The production's other tab (or a rehearsal phone) changed the inbox or the room.
  if (options.showId && typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (e.key === LOCAL_INBOX_KEY || e.key === LOCAL_ROOM_KEY) changed();
    });
  }
  // The clock is read once per write rather than being injected: a virtual clock belongs to the
  // render runtime, and every consumer here only ever compares two of these to each other.
  const nowIso = () => new Date().toISOString();
  const liveOf = (r: Room) => openRoundOf(r.rounds);
  /** What phones see, read off the open round (R18). */
  const stateOf = (r: Room): AudienceState => {
    const round = liveOf(r);
    return {
      open: round !== null,
      mode: round ? (round.kind === 'open' ? 'question' : round.kind === 'word' ? 'word' : 'poll') : 'waiting',
      prompt: round?.question ?? '',
      round,
      nicknames: r.nicknames === true,
    };
  };
  /** The approved questions of `round`, oldest first, the newest 100 as the server hands over (0173). */
  const approvedOf = (r: Room, round: AudienceRound) =>
    [...kept(), ...r.answers, ...submissions]
      .filter((s) => s.roundId === round.id && s.status === 'approved' && s.broadcastBody.trim())
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .slice(-100);
  const strip = ({ device: _device, ...row }: PhoneAnswer): AudienceSubmission => row;

  const make = (author: string, body: string, roundId: string | null = null): AudienceSubmission => {
    const clamped = clampSubmission(author, body);
    return {
      id: uuid(),
      createdAt: nowIso(),
      author: clamped.author,
      body: clamped.body,
      broadcastAuthor: clamped.author,
      broadcastBody: clamped.body,
      anonymize: false,
      status: 'new',
      shortlisted: false,
      usedAt: null,
      roundId,
    };
  };

  /** The round a phone named, if it is open, of `kinds`, and at the revision it read (R6). */
  const liveRound = (r: Room, roundId: string, revision: number, kinds: AudienceRound['kind'][]) =>
    r.rounds.find((x) => x.id === roundId && !x.closedAt && x.revision === revision && kinds.includes(x.kind)) ?? null;

  /**
   * One change to the ROOM store at a time, across every tab of this browser (Web Locks). Each change reads the stored room, edits it and writes the whole of it back, so two
   * tabs interleaving (a rehearsal phone answering while the operator presses Stop) could write
   * back a room the other had already changed and undo it. Without Web Locks (Node) there is one
   * tab, and the change runs as it is.
   */
  const exclusive = <T,>(run: () => T): Promise<T> => {
    const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
    if (!options.showId || !locks) return Promise.resolve().then(run);
    // The lock covers what the write replaces: every production's room is one stored value, so
    // two productions changing at once in two tabs would otherwise undo each other.
    return locks.request(LOCAL_ROOM_KEY, async () => run()) as Promise<T>;
  };

  const backend: LocalAudience = {
    async joinView(deviceToken: string): Promise<JoinView> {
      const r = room();
      const open = liveOf(r);
      const wordRounds = new Set(r.rounds.filter((x) => x.kind === 'word').map((x) => x.id));
      const questions =
        typeof open?.upvotes === 'boolean'
          ? approvedOf(r, open).map((s) => ({ id: s.id, body: s.broadcastBody, upvoted: r.upvotes?.[s.id]?.includes(deviceToken) === true }))
          : null;
      return {
        productionName: r.name,
        // The round is handed over WITHOUT its answer key, here as on the wire: the join page
        // is a capability, and a capability that leaks the answer is not one.
        state: { ...stateOf(r), round: open ? { ...open, correctOption: null } : null, ...(questions ? { questions } : {}) },
        // ONLY this device's own. A join view that could see another submitter's anything
        // would turn a public URL into a moderation feed.
        mine: r.answers
          .filter((s) => s.device === deviceToken)
          .map((s) => ({ id: s.id, body: s.body, createdAt: s.createdAt, roundId: s.roundId ?? null, word: !!s.roundId && wordRounds.has(s.roundId), nickname: isNickname(s) })),
        myVote: open ? r.votes[open.id]?.[deviceToken] ?? null : null,
      };
    },

    async submit(deviceToken, author, body, target): Promise<SubmitResult> {
      return exclusive(() => {
        const r = room();
        const round = liveRound(r, target.roundId, target.revision, ['open', 'word']);
        if (!round) return { ok: false, error: QUESTION_CLOSED, closed: true };
        if (!body.trim()) return { ok: false, error: 'Nothing to send.' };
        // A Word question: one word of at most 25 characters, one per phone (0114, W2, W3).
        if (round.kind === 'word') {
          const word = cleanWord(body);
          if (!word) return { ok: false, error: WORD_REFUSED };
          if (r.answers.some((s) => s.roundId === round.id && s.device === deviceToken)) return { ok: false, error: WORD_ALREADY_SENT };
          body = word;
          author = ''; // a word carries no name, as the server files it
        }
        const now = Date.now();
        const recent = (sends.get(deviceToken) ?? []).filter((t) => now - t < PER_DEVICE_WINDOW_MS);
        if (recent.length >= PER_DEVICE_MAX) return { ok: false, error: TOO_MANY_MESSAGES };
        sends.set(deviceToken, [...recent, now]);
        r.answers.push({ ...make(author, body, round.id), device: deviceToken });
        if (!saveRoom(r)) return { ok: false, error: 'That could not be sent right now.' };
        changed();
        return { ok: true, error: null };
      });
    },

    async vote(deviceToken, roundId, option, revision): Promise<SubmitResult> {
      return exclusive(() => {
        const r = room();
        const round = liveRound(r, roundId, revision, ['poll', 'quiz']);
        if (!round) return { ok: false, error: QUESTION_CLOSED, closed: true };
        // One generic refusal for every other reason, exactly as the RPC answers.
        if (option < 0 || option >= round.options.length) return { ok: false, error: 'That vote could not be counted.' };
        // With changes off, the first vote stands (0127).
        if (!votesCanChange(round) && r.votes[roundId]?.[deviceToken] !== undefined) return { ok: false, error: VOTE_FINAL };
        r.votes[roundId] = { ...(r.votes[roundId] ?? {}), [deviceToken]: option }; // upsert = change your mind
        r.voteAt[roundId] = { ...(r.voteAt[roundId] ?? {}), [deviceToken]: nowIso() };
        if (!saveRoom(r)) return { ok: false, error: 'That vote could not be counted.' };
        changed();
        return { ok: true, error: null };
      });
    },

    async nickname(deviceToken, name): Promise<SubmitResult> {
      return exclusive(() => {
        const r = room();
        if (!r.nicknames) return { ok: false, error: 'That could not be sent right now.' };
        const clean = cleanNickname(name);
        if (!clean) return { ok: false, error: NICKNAME_REFUSED };
        // The same name again is not a new row (0159).
        const newest = r.answers.filter((s) => s.device === deviceToken && isNickname(s)).pop();
        if (newest?.body === clean) return { ok: true, error: null };
        r.answers.push({ ...make('', clean, null), source: NICKNAME_SOURCE, device: deviceToken });
        if (!saveRoom(r)) return { ok: false, error: 'That could not be sent right now.' };
        changed();
        return { ok: true, error: null };
      });
    },

    async upvote(deviceToken, questionId): Promise<SubmitResult> {
      return exclusive(() => {
        // The same rule as 0173's audience_upvote.
        const r = room();
        const round = liveOf(r);
        if (!round || round.upvotes !== true || !approvedOf(r, round).some((s) => s.id === questionId)) return { ok: false, error: UPVOTE_CLOSED, closed: true };
        const devices = r.upvotes?.[questionId] ?? [];
        if (devices.includes(deviceToken)) return { ok: false, error: UPVOTE_IN };
        r.upvotes = { ...r.upvotes, [questionId]: [...devices, deviceToken] };
        if (!saveRoom(r)) return { ok: false, error: 'That could not be sent right now.' };
        changed();
        return { ok: true, error: null };
      });
    },

    async setUpvotes(roundId, on): Promise<void> {
      await exclusive(() => {
        const r = room();
        const round = r.rounds.find((x) => x.id === roundId);
        if (typeof round?.upvotes !== 'boolean') throw new Error('unknown round');
        round.upvotes = on;
        mustSave(r);
        changed();
      });
    },

    async questionUpvotes(roundId): Promise<Record<string, number>> {
      const r = room();
      const ids = new Set([...kept(), ...r.answers, ...submissions].filter((s) => s.roundId === roundId).map((s) => s.id));
      return Object.fromEntries(Object.entries(r.upvotes ?? {}).flatMap(([id, devices]) => (ids.has(id) && devices.length > 0 ? [[id, devices.length]] : [])));
    },

    async askNicknames(): Promise<void> {
      await exclusive(() => {
        const r = room();
        if (r.nicknames) return;
        r.nicknames = true;
        mustSave(r);
        changed();
      });
    },

    async quizPoints(answers): Promise<QuizScore[]> {
      // The same rule as 0159's audience_quiz_points: closed rounds of this room, each once, phone
      // votes only, and a phone's newest nickname decides.
      const r = room();
      const closed = new Map<string, number>();
      for (const a of answers) {
        if (!closed.has(a.roundId) && r.rounds.some((x) => x.id === a.roundId && x.closedAt)) closed.set(a.roundId, a.option);
      }
      const points = new Map<string, number>();
      for (const [roundId, option] of closed) {
        for (const [device, chose] of Object.entries(r.votes[roundId] ?? {})) {
          if (chose === option) points.set(device, (points.get(device) ?? 0) + 1);
        }
      }
      const newest = new Map<string, PhoneAnswer>();
      for (const s of r.answers) if (isNickname(s)) newest.set(s.device, s);
      return [...points].flatMap(([device, n]) => {
        const name = newest.get(device);
        const shown = name && name.status === 'approved' && !name.anonymize ? Array.from(name.broadcastBody.trim()).slice(0, NICKNAME_MAX).join('') : '';
        return shown ? [{ name: shown, points: n }] : [];
      });
    },

    async list(): Promise<AudienceSubmission[]> {
      // Messages only: a Word question's words are counted by `wordCounts`, never listed (W9).
      const r = room();
      const words = new Set(r.rounds.filter((x) => x.kind === 'word').map((x) => x.id));
      return [...kept(), ...r.answers.map(strip), ...submissions]
        .filter((s) => !s.roundId || !words.has(s.roundId))
        .map((s) => ({ ...s }));
    },

    async addCandidates(items): Promise<AudienceSubmission[]> {
      if (items.length > OPERATOR_ADD_MAX) {
        throw new Error(`At most ${OPERATOR_ADD_MAX} messages at a time.`);
      }
      // R13: a round of this production, or none; anything else refuses the whole call.
      const r = room();
      const roundIds = new Set(r.rounds.map((x) => x.id));
      if (items.some((i) => i.roundId && !roundIds.has(i.roundId))) throw new Error('not a question of this production');
      const rows = kept();
      const known = new Set(
        [...rows, ...r.answers, ...submissions].map((s) => s.externalId).filter((x): x is string => Boolean(x)),
      );
      const added: AudienceSubmission[] = [];
      for (const item of items) {
        if (!item.body.trim()) continue;
        const provenance = clampProvenance(item);
        if (provenance.externalId && known.has(provenance.externalId)) continue;
        if (provenance.externalId) known.add(provenance.externalId);
        added.push({ ...make(item.author ?? '', item.body, item.roundId ?? null), ...provenance });
      }
      if (added.length === 0) return [];
      if (!keep([...rows, ...added])) throw new Error('This browser refused to keep the message.');
      changed();
      return added.map((s) => ({ ...s }));
    },

    async settleImported(prefix, present): Promise<void> {
      if (present.length > OPERATOR_SETTLE_MAX) throw new Error(`At most ${OPERATOR_SETTLE_MAX} rows at a time.`);
      if (!prefix) return;
      const here = new Set(present);
      const rows = kept();
      const at = nowIso();
      let changes = 0;
      const next = rows.flatMap((row) => {
        if (!row.externalId?.startsWith(prefix)) return [row];
        const there = here.has(row.externalId);
        // An unused candidate follows its row; a used one is the operator's record and stays.
        if (!there && !row.usedAt) return (changes += 1), [];
        if (!there && !row.withdrawnAt) return (changes += 1), [{ ...row, withdrawnAt: at }];
        if (there && row.withdrawnAt) return (changes += 1), [{ ...row, withdrawnAt: null }];
        return [row];
      });
      if (changes === 0) return;
      if (!keep(next)) throw new Error('This browser refused to keep the change.');
      changed();
    },

    async update(id, patch): Promise<void> {
      // The allowlist IS the immutability of the original: `author` and `body` are not in the
      // patch type and are not assigned here either, so neither a UI bug nor a future caller
      // can rewrite what a person actually sent.
      const apply = (row: AudienceSubmission) => {
        if (patch.broadcastAuthor !== undefined) row.broadcastAuthor = patch.broadcastAuthor.slice(0, AUDIENCE_LIMITS.author);
        if (patch.broadcastBody !== undefined) row.broadcastBody = patch.broadcastBody.slice(0, AUDIENCE_LIMITS.body);
        if (patch.anonymize !== undefined) row.anonymize = patch.anonymize;
        if (patch.status !== undefined) row.status = patch.status;
        if (patch.shortlisted !== undefined) row.shortlisted = patch.shortlisted;
        if (patch.usedAt !== undefined) row.usedAt = patch.usedAt;
      };
      // Kept and simulated rows change at once, as they always did: a moderation box is edited
      // per keystroke. Only a phone's answer lives in the room, and takes the room's lock.
      const rows = kept();
      const keptRow = rows.find((s) => s.id === id);
      const simulated = keptRow ? undefined : submissions.find((s) => s.id === id);
      if (keptRow || simulated) {
        apply((keptRow ?? simulated)!);
        if (keptRow && !keep(rows)) throw new Error('This browser refused to keep the change.');
        changed();
        return;
      }
      return exclusive(() => {
        const r = room();
        const answer = r.answers.find((s) => s.id === id);
        if (!answer) return;
        apply(answer);
        mustSave(r);
        changed();
      });
    },

    async getState(): Promise<AudienceState> {
      return stateOf(room());
    },

    async goLive(question, opts): Promise<AudienceRound> {
      return exclusive(() => {
        const snap = snapshotOf(question);
        if (typeof snap === 'string') throw new Error(snap);
        if (opts?.newCount && snap.kind !== 'poll') throw new Error('a new count is for a vote');
        const r = room();
        const at = nowIso();
        let round = r.rounds.find((x) => x.questionId === question.id) ?? null;
        if (round && round.kind !== snap.kind) throw new Error('a question keeps its type');
        // A NEW COUNT (0127): the counted round is kept aside, closed for good, and this question
        // gets a fresh round. A round with no votes has nothing to keep.
        const voted = (x: AudienceRound) => Object.keys(r.votes[x.id] ?? {}).length > 0 || Object.keys(r.chatVotes[x.id] ?? {}).length > 0;
        if (opts?.newCount && round && voted(round)) {
          if (!round.closedAt) throw new Error('stop the question before starting a new count');
          round.questionId = null;
          round.earlierOf = question.id;
          round = null;
        }
        const allowChange = snap.allowChange ?? (round ? votesCanChange(round) : true);
        if (round) {
          const same =
            round.question === snap.text && JSON.stringify(round.options) === JSON.stringify(snap.options) && votesCanChange(round) === allowChange;
          if (!same) {
            if (!round.closedAt) throw new Error('a live question cannot change');
            const answered =
              Object.keys(r.votes[round.id] ?? {}).length > 0 ||
              Object.keys(r.chatVotes[round.id] ?? {}).length > 0 ||
              [...kept(), ...r.answers, ...submissions].some((s) => s.roundId === round!.id);
            if (answered) throw new Error('this question has answers, so it cannot change');
            round.question = snap.text;
            round.options = snap.options;
            round.allowChange = allowChange;
            round.revision += 1;
          }
        }
        for (const other of r.rounds) if (other !== round && !other.closedAt) other.closedAt = at; // one open round
        if (!round) {
          round = {
            id: uuid(),
            kind: snap.kind,
            questionId: question.id,
            revision: 1,
            question: snap.text,
            options: snap.options,
            correctOption: null,
            openedAt: at,
            closedAt: null,
            allowChange,
            earlierOf: null,
            upvotes: snap.upvotes ?? null,
          };
          r.rounds.push(round);
        } else if (round.closedAt) {
          round.closedAt = null;
          round.openedAt = at;
        }
        // Never part of what was asked; not sent, the round keeps its own (0173).
        if (snap.upvotes !== undefined) round.upvotes = snap.upvotes;
        mustSave(r);
        changed();
        return { ...round };
      });
    },

    async stop(roundId): Promise<AudienceState> {
      return exclusive(() => {
        const r = room();
        const round = r.rounds.find((x) => x.id === roundId && !x.closedAt);
        if (round) {
          round.closedAt = nowIso();
          mustSave(r);
          changed();
        }
        return stateOf(r);
      });
    },

    async clearResults(questionId): Promise<AudienceRound | null> {
      return exclusive(() => {
        const r = room();
        const round = r.rounds.find((x) => x.questionId === questionId);
        if (!round) return null;
        if (!round.closedAt) throw new Error('stop the question before clearing its results');
        delete r.votes[round.id];
        delete r.voteAt[round.id];
        delete r.chatVotes[round.id];
        const rows = kept();
        const gone = new Set([...rows, ...r.answers, ...submissions].filter((s) => s.roundId === round.id).map((s) => s.id));
        if (r.upvotes) r.upvotes = Object.fromEntries(Object.entries(r.upvotes).filter(([id]) => !gone.has(id)));
        r.answers = r.answers.filter((s) => s.roundId !== round.id);
        round.revision += 1;
        const left = rows.filter((s) => s.roundId !== round.id);
        if (left.length !== rows.length && !keep(left)) throw new Error('This browser refused to keep the change.');
        for (let i = submissions.length - 1; i >= 0; i -= 1) if (submissions[i].roundId === round.id) submissions.splice(i, 1);
        mustSave(r);
        changed();
        return { ...round };
      });
    },

    async tally(roundId: string): Promise<AudienceTally> {
      const r = room();
      const round = r.rounds.find((x) => x.id === roundId);
      const zero = () => new Array(round?.options.length ?? 0).fill(0) as number[];
      const phone = zero();
      const chat = zero();
      for (const option of Object.values(r.votes[roundId] ?? {})) {
        if (option >= 0 && option < phone.length) phone[option] += 1;
      }
      for (const { option } of Object.values(r.chatVotes[roundId] ?? {})) {
        if (option >= 0 && option < chat.length) chat[option] += 1;
      }
      const counts = phone.map((n, i) => n + chat[i]);
      return { roundId, counts, total: counts.reduce((a, b) => a + b, 0), phone, chat };
    },

    // The same rules as 0113's `audience_operator_votes` (C3 to C7), over the local room. The server's
    // chat ceiling (C8) has no counterpart: a rehearsal has no chat burst to bound.
    async chatVotes(roundId, votes): Promise<ChatVoteOutcome> {
      if (votes.length > CHAT_VOTES_MAX) throw new Error(`At most ${CHAT_VOTES_MAX} votes at a time.`);
      return exclusive(() => {
        const r = room();
        const round = r.rounds.find((x) => x.id === roundId && !x.closedAt && x.kind === 'poll');
        if (!round) return { counted: 0, closed: true };
        const from = Date.parse(round.openedAt) - CHAT_VOTE_ALLOWANCE_MS;
        const until = Date.now() + 60_000;
        const byVoter = { ...(r.chatVotes[roundId] ?? {}) };
        const final = !votesCanChange(round);
        let counted = 0;
        // What could count at all, then per voter as the server picks (0113, 0127): the latest said,
        // or with changes off the FIRST said, and then a counted one stands.
        const valid = votes.filter((vote) => {
          const at = Date.parse(vote.at);
          if (!/^(yt|tw):[A-Za-z0-9_-]{1,120}$/.test(vote.voter) || !(at >= from && at <= until)) return false;
          return Number.isInteger(vote.option) && vote.option >= 0 && vote.option < round.options.length;
        });
        for (const vote of final ? firstPerVoter(valid) : latestPerVoter(valid)) {
          const at = Date.parse(vote.at);
          const held = byVoter[vote.voter];
          if (held && (final || Date.parse(held.at) > at)) continue;
          byVoter[vote.voter] = { voter: vote.voter, option: vote.option, at: vote.at };
          counted += 1;
        }
        r.chatVotes[roundId] = byVoter;
        mustSave(r);
        changed();
        return { counted };
      });
    },

    async wordCounts(roundId): Promise<WordTally[]> {
      const counts = new Map<string, number>();
      for (const s of [...kept(), ...room().answers, ...submissions]) {
        if (s.roundId === roundId) counts.set(s.body, (counts.get(s.body) ?? 0) + 1);
      }
      return [...counts].map(([word, count]) => ({ word, count }));
    },

    async rounds(): Promise<AudienceRound[]> {
      return room().rounds.map((x) => ({ ...x }));
    },

    async votes(roundId): Promise<RoundVote[]> {
      const r = room();
      const round = r.rounds.find((x) => x.id === roundId);
      if (!round) throw new Error('unknown round');
      const phone = Object.entries(r.votes[roundId] ?? {}).map(([device, option]) => ({
        // A vote kept before votes had times has none: an empty time, never a made-up one.
        at: r.voteAt[roundId]?.[device] ?? '',
        option,
        source: 'phone' as const,
        voter: localVoterKey(roundId, device),
      }));
      const chat = Object.values(r.chatVotes[roundId] ?? {}).map((v) => ({ at: v.at, option: v.option, source: 'chat' as const, voter: localVoterKey(roundId, v.voter) }));
      return [...phone, ...chat].sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
    },

    simulate(count = 1): AudienceSubmission[] {
      const made: AudienceSubmission[] = [];
      const open = liveOf(room());
      const roundId = open?.kind === 'open' || open?.kind === 'word' ? open.id : null;
      for (let i = 0; i < count; i += 1) {
        const pool = open?.kind === 'word' ? SAMPLE_WORDS : roundId && typeof open?.upvotes !== 'boolean' ? SAMPLE_COMMENTS : SAMPLE_QUESTIONS;
        const row = make(SAMPLE_AUTHORS[seq % SAMPLE_AUTHORS.length], pool[seq % pool.length], roundId);
        seq += 1;
        submissions.push(row);
        made.push(row);
      }
      changed();
      return made;
    },

    simulateVotes(counts: number[]): void {
      void exclusive(() => {
        const r = room();
        const round = liveOf(r);
        if (!round || round.kind === 'open' || round.kind === 'word') return;
        const byDevice = { ...(r.votes[round.id] ?? {}) };
        const times = { ...(r.voteAt[round.id] ?? {}) };
        const at = nowIso();
        counts.forEach((n, option) => {
          for (let i = 0; i < n; i += 1) {
            const device = `sim-${option}-${seq++}`;
            byDevice[device] = option;
            times[device] = at;
          }
        });
        r.votes[round.id] = byDevice;
        r.voteAt[round.id] = times;
        saveRoom(r);
        changed();
      });
    },

    onChange(cb: () => void): () => void {
      listeners.push(cb);
      return () => {
        const at = listeners.indexOf(cb);
        if (at >= 0) listeners.splice(at, 1);
      };
    },
  };

  return backend;
}
