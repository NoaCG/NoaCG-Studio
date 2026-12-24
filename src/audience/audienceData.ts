// THE SUPABASE AUDIENCE PROVIDER — the second implementation of `AudienceBackend`
// (docs/INTERACTIVE_PLAYOUT_PLAN.md, "Audience backend design"; migration 0035).
//
// It is a thin client over twelve slug-keyed SECURITY DEFINER RPCs. There are no table reads
// and no table writes here, because there are no table policies to reach: authorization is
// "you hold this capability", which is what lets a viewer's phone and an account-free hosted
// operator page both work.
//
// THE CAPABILITY SPLIT IS IN THE CONSTRUCTOR, not in a comment. A provider built for the join
// page holds only a join slug and physically cannot call `list`; one built for an operator
// surface holds only the control slug and cannot resolve the join view. The interface has both
// halves because it describes the whole plane; a given instance is granted one of them.
//
// **Nothing here writes to `control_events`.** That is the structural half of "nothing
// viewer-written airs without an operator": there is no method on this object that reaches the
// command log, so no bug in a calling surface can put a submission on air.
//
// POLLING, NOT REALTIME (decided in the plan, and it is not a performance opinion): realtime
// `postgres_changes` filters rows by the SUBSCRIBER's RLS, and these tables deliberately have no
// SELECT policy at all — slug authorization cannot be expressed to it. So each surface polls at
// the cadence its job needs.

import type { ChatVoteOutcome } from './chatVotes.ts';
import { getSupabase } from '../backend/supabase';
import { isBackendConfigured, loadBackendConfig } from '../backend/config';
import type { WordTally } from '../model/wordCloud';
import type { QuizScore } from '../model/leaderboard';
import {
  AUDIENCE_LIMITS,
  OPERATOR_ADD_MAX,
  OPERATOR_SETTLE_MAX,
  NOT_SENT,
  QUESTION_CLOSED,
  ROOM_BUSY,
  TOO_MANY_MESSAGES,
  TOO_MANY_VOTES,
  NICKNAME_REFUSED,
  UPVOTE_IN,
  VOTE_FINAL,
  WORD_ALREADY_SENT,
  clampProvenance,
  openRoundOf,
  clampSubmission,
  type AudienceBrand,
  type AudienceRound,
  type AudienceState,
  type AudienceStatus,
  type AudienceSubmission,
  type AudienceTally,
  type JoinView,
  type ObservableAudience,
  type RoundVote,
  type SubmitResult,
} from './audienceTypes';

/** How often each surface asks, in ms. The join page adds jitter and pauses when hidden. */
export const AUDIENCE_POLL = {
  /** A viewer's page: it is waiting for the operator to open or change the question. */
  join: 5_000,
  /** The moderation inbox: fast enough that a question feels like it arrived, not appeared. */
  inbox: 4_000,
  /** A tally while a round is open — the only number that moves second by second. */
  tally: 2_000,
} as const;

/** Messages one inbox request asks for: the server's `max_rows` (supabase/config.toml, hosted default). */
const LIST_PAGE = 1000;

/** What a surface may be granted. Exactly one of these is normally set. */
export interface AudienceCapabilities {
  /** A viewer's capability: the public join URL. */
  joinSlug?: string;
  /** An operator's capability: the SAME hosted-control slug they already hold. */
  controlSlug?: string;
}

/** One refusal, in one voice. A backend that explains precisely why it said no is an oracle,
 *  and the server keeps its answers generic for that reason — so does this. */
export const REFUSED = 'That could not be sent right now.';

interface JoinRow {
  production_name: string;
  state: {
    open?: boolean;
    mode?: AudienceState['mode'];
    prompt?: string;
    round?: {
      id: string;
      kind: AudienceRound['kind'];
      question: string;
      options: string[];
      openedAt: string;
      /** 0111; absent from a server that has not run it. */
      revision?: number;
      /** 0127; absent from a server that has not run it (then a vote can change, as before). */
      allowChange?: boolean;
      /** 0173; a boolean only for a Questions and answers. */
      upvotes?: boolean | null;
    } | null;
    /** 0159; absent from a server that has not run it (then no nickname field). */
    nicknames?: boolean;
    /** 0173; only for a live Questions and answers. */
    questions?: { id: string; body: string; upvoted?: boolean }[];
  };
  brand: AudienceBrand | null;
  /** `roundId` from 0114: the round each was filed under, so a phone knows its word is in. */
  mine: { id: string; body: string; createdAt: string; roundId?: string | null; word?: boolean; nickname?: boolean }[];
  my_vote: number | null;
}

interface SubmissionRow {
  id: string;
  created_at: string;
  author: string;
  body: string;
  broadcast_author: string;
  broadcast_body: string;
  anonymize: boolean;
  status: AudienceStatus;
  shortlisted: boolean;
  used_at: string | null;
  skipped_at: string | null;
  /** 0095's provenance columns; absent from a server that has not run it. */
  external_id?: string | null;
  source?: string | null;
  reference?: string | null;
  /** 0098's mark on a used candidate whose row left its source. */
  withdrawn_at?: string | null;
  /** 0111's round the message was filed under. */
  round_id?: string | null;
}

interface RoundRow {
  id: string;
  kind: AudienceRound['kind'];
  question: string;
  options: unknown;
  correct_option: number | null;
  opened_at: string;
  closed_at: string | null;
  /** 0111. */
  question_id?: string | null;
  revision?: number;
  /** 0127. */
  allow_change?: boolean;
  earlier_of?: string | null;
  /** 0173, in the answer to Go live only. */
  upvotes?: boolean | null;
}

function readRound(row: RoundRow): AudienceRound {
  return {
    id: row.id,
    kind: row.kind,
    questionId: row.question_id ?? null,
    revision: Number(row.revision ?? 1),
    question: row.question,
    options: Array.isArray(row.options) ? (row.options as string[]) : [],
    correctOption: row.correct_option,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    allowChange: row.allow_change !== false,
    earlierOf: row.earlier_of ?? null,
    upvotes: row.upvotes ?? null,
  };
}

function readSubmission(row: SubmissionRow): AudienceSubmission {
  return {
    id: row.id,
    createdAt: row.created_at,
    author: row.author,
    body: row.body,
    broadcastAuthor: row.broadcast_author,
    broadcastBody: row.broadcast_body,
    anonymize: row.anonymize,
    status: row.status,
    shortlisted: row.shortlisted,
    usedAt: row.used_at,
    externalId: row.external_id ?? null,
    source: row.source ?? null,
    reference: row.reference ?? null,
    withdrawnAt: row.withdrawn_at ?? null,
    roundId: row.round_id ?? null,
  };
}

/** A single row out of an RPC that returns a one-row TABLE (PostgREST hands back an array). */
function one<T>(data: unknown): T | null {
  const row = Array.isArray(data) ? data[0] : data;
  return (row ?? null) as T | null;
}

/**
 * The join resolve, read with a plain request rather than through the Supabase client.
 *
 * It is the phone page's first read, on venue wifi (interaction spec AC-5: the live question
 * visible within 3 seconds at 1.6 Mbps and 563 ms latency). The client library is the largest
 * thing the page would load and adds a round trip of its own, so a phone loads it only when it
 * sends. The request is the one the client makes for this call: the same function, the public
 * key in `apikey` and as the bearer, so the database sees the same caller.
 *
 * Null is the server's own answer: no such page. A read that failed (no connection, a server error)
 * throws, so a phone on a weak network keeps its question on screen instead of being told that
 * nothing is open.
 */
async function joinRead(slug: string, device: string): Promise<JoinRow | null> {
  const cfg = loadBackendConfig();
  if (!isBackendConfigured(cfg)) throw new Error('This build has no cloud backend.');
  const res = await fetch(`${cfg.url.replace(/\/+$/, '')}/rest/v1/rpc/audience_join_by_slug`, {
    method: 'POST',
    headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_join_slug: slug, p_device: device }),
  });
  if (!res.ok) throw new Error(`The join page could not be read (${res.status}).`);
  return one<JoinRow>(await res.json());
}

/** A refusal's words for a viewer: those that say what they are, otherwise the generic one. */
function refusalOf(message: string): SubmitResult {
  // The one refusal that says what it is (0111): the round closed or changed under the phone.
  if (/question has closed/.test(message)) return { ok: false, error: QUESTION_CLOSED, closed: true };
  // A Word question takes one word per phone (0114, W3); a phone that already sent one is told.
  if (/already sent your word/.test(message)) return { ok: false, error: WORD_ALREADY_SENT };
  // A vote that is final (0127): this phone's first vote stands.
  if (/your vote is already in/.test(message)) return { ok: false, error: VOTE_FINAL };
  // This phone's upvote was already counted (0173).
  if (/your upvote is already in/.test(message)) return { ok: false, error: UPVOTE_IN };
  // The round's burst cap (0127): a big room voting at once, not this phone's fault.
  if (/too many votes at once/.test(message)) return { ok: false, error: TOO_MANY_VOTES };
  // The message caps (0179): the room's, or this phone's own.
  if (/too many messages at once/.test(message)) return { ok: false, error: ROOM_BUSY };
  if (/too many messages from this phone/.test(message)) return { ok: false, error: TOO_MANY_MESSAGES };
  // A nickname's length (0159): said, so the phone can fix it.
  if (/nickname is 1 to 24 characters/.test(message)) return { ok: false, error: NICKNAME_REFUSED };
  return { ok: false, error: REFUSED };
}

/**
 * A phone's send (a vote, an answer, a word), as a plain request like `joinRead`, never through
 * the Supabase client.
 *
 * The client library is a code-split file the phone fetched only on its first send. A page opened
 * before a deploy asks for the OLD file name, which then answers 404 for good (app/deploySkew.ts),
 * so every first vote from such a phone threw, the page never cleared its busy state, and the
 * option buttons stayed greyed with no message: the vote was simply lost (studio session,
 * 2026-11-23). A plain request has no file to fetch, and every outcome is an answer, never a throw.
 */
export async function joinWrite(fn: 'audience_vote' | 'audience_submit' | 'audience_nickname' | 'audience_upvote', args: Record<string, unknown>): Promise<SubmitResult> {
  const cfg = loadBackendConfig();
  if (!isBackendConfigured(cfg)) return { ok: false, error: REFUSED };
  let res: Response;
  try {
    res = await fetch(`${cfg.url.replace(/\/+$/, '')}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
  } catch {
    return { ok: false, error: NOT_SENT };
  }
  if (res.ok) return { ok: true, error: null };
  if (res.status >= 500) return { ok: false, error: NOT_SENT };
  const message = await res.json().then(
    (body: { message?: unknown } | null) => String(body?.message ?? ''),
    () => '',
  );
  return refusalOf(message);
}

/** The state the join page starts from and falls back to: a closed door, honestly described. */
const CLOSED: AudienceState = {
  open: false,
  mode: 'waiting',
  round: null,
  prompt: '',
};

export function createSupabaseAudience(caps: AudienceCapabilities): ObservableAudience {
  const listeners: Array<() => void> = [];
  const changed = () => listeners.forEach((cb) => cb());

  /** The capability a call needs, or a refusal naming NEITHER slug. */
  const join = (): string => {
    if (!caps.joinSlug) throw new Error(REFUSED);
    return caps.joinSlug;
  };
  const control = (): string => {
    if (!caps.controlSlug) throw new Error('This surface has no audience control capability.');
    return caps.controlSlug;
  };

  const client = async () => {
    const sb = await getSupabase();
    // An offline build reaching a Supabase provider is a wiring mistake, not a runtime state:
    // every surface picks the local provider when `isBackendConfigured()` is false.
    if (!sb) throw new Error('This build has no cloud backend.');
    return sb;
  };

  /** An operator-facing read/write: the surface shows what went wrong, because the operator
   *  owns the production and an unexplained failure mid-show is worse than a blunt one. */
  const operator = async <T>(
    run: () => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  ): Promise<T> => {
    const { data, error } = await run();
    if (error) throw new Error(error.message);
    return data as T;
  };

  const stateFrom = (raw: unknown, rounds: AudienceRound[]): AudienceState => {
    const s = (raw ?? {}) as {
      open?: boolean;
      mode?: AudienceState['mode'];
      prompt?: string;
    };
    const round = openRoundOf(rounds);
    return {
      // Open only while a round is (R18), the same reading the join resolve makes.
      open: s.open === true && round !== null,
      mode: round ? s.mode ?? 'waiting' : 'waiting',
      prompt: s.prompt ?? '',
      round,
    };
  };

  // Named, not `this`: two methods compose others, and a surface that destructures a method off
  // this object would otherwise get one that silently loses its own provider.
  const api: ObservableAudience = {
    // ── The viewer's half ───────────────────────────────────────────────────────────────────
    async joinView(deviceToken: string): Promise<JoinView> {
      const row = await joinRead(join(), deviceToken);
      // An unknown slug, a deleted production and a switched-off feature all look alike on
      // purpose: the join URL is a capability, and a page that distinguishes them is a probe.
      if (!row) return { productionName: '', state: CLOSED, brand: null, mine: [], myVote: null };
      const round = row.state?.round ?? null;
      return {
        productionName: row.production_name ?? '',
        state: {
          open: row.state?.open === true,
          mode: row.state?.mode ?? 'waiting',
          prompt: row.state?.prompt ?? '',
          // The server never sends the answer key; this restates that rather than trusting it.
          round: round
            ? {
                id: round.id,
                kind: round.kind,
                // The phone never needs the question id; it sends the round and its revision.
                questionId: null,
                revision: Number(round.revision ?? 1),
                question: round.question,
                options: Array.isArray(round.options) ? round.options : [],
                correctOption: null,
                openedAt: round.openedAt,
                closedAt: null,
                allowChange: round.allowChange !== false,
                upvotes: round.upvotes ?? null,
              }
            : null,
          nicknames: row.state?.nicknames === true,
          ...(Array.isArray(row.state?.questions)
            ? { questions: row.state.questions.map((q) => ({ id: q.id, body: q.body, upvoted: q.upvoted === true })) }
            : {}),
        },
        brand: row.brand ?? null,
        mine: Array.isArray(row.mine) ? row.mine : [],
        myVote: row.my_vote ?? null,
      };
    },

    async submit(deviceToken, author, body, target): Promise<SubmitResult> {
      if (!body.trim()) return { ok: false, error: 'Nothing to send.' };
      const result = await joinWrite('audience_submit', {
        p_join_slug: join(),
        p_device: deviceToken,
        // Clamped here as well as in the trigger: a phone should not send 200 kB to be told
        // no, and the counter under the box has to agree with what actually lands.
        p_author: author.trim().slice(0, AUDIENCE_LIMITS.author),
        p_body: body.trim().slice(0, AUDIENCE_LIMITS.body),
        // The round and revision the phone READ (0111, R6): never a question id it could choose.
        p_round: target.roundId,
        p_revision: target.revision,
      });
      if (result.ok) changed();
      return result;
    },

    // ── The operator's half ─────────────────────────────────────────────────────────────────
    async list(): Promise<AudienceSubmission[]> {
      const sb = await client();
      const rows: SubmissionRow[] = [];
      // Each page starts after the last id read, so a message added or cleared between two page
      // requests cannot shift another off a page.
      for (let after: string | null = null; ; ) {
        const page = (await operator<SubmissionRow[] | null>(() => {
          const read = sb.rpc('audience_list', { p_slug: control() });
          return (after === null ? read : read.gt('id', after)).order('id').limit(LIST_PAGE);
        })) ?? [];
        rows.push(...page);
        if (page.length < LIST_PAGE) break;
        after = page[page.length - 1].id;
      }
      // Oldest first. The server's times are all in UTC, so they compare as text.
      const key = (r: SubmissionRow) => r.created_at + r.id;
      return rows.sort((a, b) => (key(a) < key(b) ? -1 : 1)).map(readSubmission);
    },

    async addCandidates(items): Promise<AudienceSubmission[]> {
      if (items.length > OPERATOR_ADD_MAX) throw new Error(`At most ${OPERATOR_ADD_MAX} messages at a time.`);
      const wire = items
        .filter((i) => i.body.trim())
        .map((i) => {
          const p = clampProvenance(i);
          return {
            ...clampSubmission(i.author ?? '', i.body),
            external_id: p.externalId,
            source: p.source,
            reference: p.reference,
            round_id: i.roundId ?? null,
          };
        });
      if (wire.length === 0) return [];
      const sb = await client();
      // The OPERATOR door (0095), keyed on the control slug like every operator call: not the
      // viewer's `audience_submit`, whose join slug, open round and per-device caps are a viewer's.
      const rows = await operator<SubmissionRow[] | null>(() =>
        sb.rpc('audience_operator_add', { p_slug: control(), p_items: wire }),
      );
      changed();
      return (rows ?? []).map(readSubmission);
    },

    async settleImported(prefix, present): Promise<void> {
      if (present.length > OPERATOR_SETTLE_MAX) throw new Error(`At most ${OPERATOR_SETTLE_MAX} rows at a time.`);
      if (!prefix) return;
      const sb = await client();
      // 0098: the same rule as the local provider, under one lock on the server, so a second
      // operator's page sees what the reading page settled.
      const settled = await operator<number | null>(() =>
        sb.rpc('audience_operator_settle', { p_slug: control(), p_prefix: prefix, p_present: present }),
      );
      if (settled) changed();
    },

    async update(id, patch): Promise<void> {
      const sb = await client();
      // The allowlist, restated in the client's own vocabulary. `author` and `body` are not in
      // the patch type and are not mapped here either — the original is immutable in both
      // implementations and in the database, which is three places agreeing rather than one.
      const wire: Record<string, unknown> = {};
      if (patch.broadcastAuthor !== undefined) wire.broadcast_author = patch.broadcastAuthor;
      if (patch.broadcastBody !== undefined) wire.broadcast_body = patch.broadcastBody;
      if (patch.anonymize !== undefined) wire.anonymize = patch.anonymize;
      if (patch.status !== undefined) wire.status = patch.status;
      if (patch.shortlisted !== undefined) wire.shortlisted = patch.shortlisted;
      if (patch.usedAt !== undefined) wire.used_at = patch.usedAt;
      if (Object.keys(wire).length === 0) return;
      await operator(() => sb.rpc('audience_update', { p_slug: control(), p_id: id, p_patch: wire }));
      changed();
    },

    async getState(): Promise<AudienceState> {
      const sb = await client();
      // An EMPTY patch is the read (migration 0035): the same capability check, no rev bump.
      const [raw, rounds] = await Promise.all([
        operator<unknown>(() => sb.rpc('audience_set_join', { p_slug: control(), p_patch: {} })),
        api.rounds(),
      ]);
      return stateFrom(raw, rounds);
    },

    async readPage(): Promise<AudienceBrand | null> {
      const sb = await client();
      // An EMPTY patch is the read (0035): the same capability check, no rev bump. `operator`
      // throws on an error, so a failed read is never taken for "no page yet".
      const raw = await operator<unknown>(() => sb.rpc('audience_set_join', { p_slug: control(), p_patch: {} }));
      return ((raw ?? {}) as { brand?: AudienceBrand | null }).brand ?? null;
    },

    async askNicknames(): Promise<void> {
      const sb = await client();
      await operator<unknown>(() => sb.rpc('audience_set_join', { p_slug: control(), p_patch: { nicknames: true } }));
    },

    async setUpvotes(roundId, on): Promise<void> {
      const sb = await client();
      await operator<unknown>(() => sb.rpc('audience_set_upvotes', { p_slug: control(), p_round: roundId, p_on: on }));
      changed();
    },

    async questionUpvotes(roundId): Promise<Record<string, number>> {
      const sb = await client();
      // One jsonb object, never a set of rows (0173), so no question is cut at a page.
      const raw = await operator<unknown>(() => sb.rpc('audience_question_upvotes', { p_slug: control(), p_round: roundId }));
      return Object.fromEntries(Object.entries((raw ?? {}) as Record<string, unknown>).flatMap(([id, n]) => (Number(n) > 0 ? [[id, Number(n)]] : [])));
    },

    async quizPoints(answers): Promise<QuizScore[]> {
      if (answers.length === 0) return [];
      const sb = await client();
      // One jsonb list, never a set of rows (0159), so a big room is never cut at a page.
      const raw = await operator<unknown>(() =>
        sb.rpc('audience_quiz_points', { p_slug: control(), p_answers: answers.map((a) => ({ round: a.roundId, option: a.option })) }),
      );
      return (Array.isArray(raw) ? raw : []).flatMap((x) => {
        const v = x as Partial<QuizScore>;
        return typeof v.name === 'string' && typeof v.points === 'number' ? [{ name: v.name, points: v.points }] : [];
      });
    },

    async setPage(brand): Promise<void> {
      const sb = await client();
      await operator<unknown>(() => sb.rpc('audience_set_join', { p_slug: control(), p_patch: { brand } }));
    },

    async goLive(question, opts): Promise<AudienceRound> {
      const sb = await client();
      // One transaction on the server (0111, R3): the other round closes, this one opens, the
      // state points at it.
      const row = await operator<RoundRow | null>(() =>
        sb.rpc('audience_go_live', {
          p_slug: control(),
          p_question: {
            id: question.id,
            type: question.type,
            text: question.text,
            ...(question.type === 'choice'
              ? { options: (question.options ?? []).slice(0, AUDIENCE_LIMITS.options), allow_change: question.allowChange !== false }
              : {}),
            // 0173: an Open question whose approved questions phones see. An older server ignores it.
            ...(question.type === 'open' && question.upvotes !== undefined ? { upvotes: question.upvotes } : {}),
            // 0127: keep the counted result as an earlier count and start this one from zero.
            ...(opts?.newCount ? { new_count: true } : {}),
          },
        }),
      );
      if (!row) throw new Error('The question could not go live.');
      changed();
      return readRound(row);
    },

    async stop(roundId): Promise<AudienceState> {
      const sb = await client();
      const raw = await operator<unknown>(() => sb.rpc('audience_stop', { p_slug: control(), p_round: roundId }));
      changed();
      return stateFrom(raw, await api.rounds());
    },

    async clearResults(questionId): Promise<AudienceRound | null> {
      const sb = await client();
      const row = await operator<RoundRow | null>(() =>
        sb.rpc('audience_clear_results', { p_slug: control(), p_question: questionId }),
      );
      changed();
      return row ? readRound(row) : null;
    },

    async tally(roundId: string): Promise<AudienceTally> {
      const sb = await client();
      type TallyRow = { round_id: string; counts: number[]; total: number; phone_counts?: number[]; chat_counts?: number[] };
      const rows = await operator<TallyRow[] | null>(() => sb.rpc('audience_tally', { p_slug: control(), p_round: roundId }));
      const row = one<TallyRow>(rows);
      if (!row) return { roundId, counts: [], total: 0 };
      return {
        roundId: row.round_id,
        counts: Array.isArray(row.counts) ? row.counts : [],
        total: Number(row.total ?? 0),
        // 0113: the same counts by source.
        ...(Array.isArray(row.phone_counts) && Array.isArray(row.chat_counts) ? { phone: row.phone_counts, chat: row.chat_counts } : {}),
      };
    },

    async wordCounts(roundId): Promise<WordTally[]> {
      const sb = await client();
      // One jsonb value, not a set of rows: PostgREST caps a set at a page (max_rows), and a word
      // cloud must count every word (0114).
      const raw = await operator<unknown>(() => sb.rpc('audience_word_counts', { p_slug: control(), p_round: roundId }));
      if (!Array.isArray(raw)) return [];
      return raw.flatMap((x) => {
        const t = x as { word?: unknown; count?: unknown };
        return typeof t.word === 'string' && Number(t.count) > 0 ? [{ word: t.word, count: Number(t.count) }] : [];
      });
    },

    async votes(roundId): Promise<RoundVote[]> {
      const sb = await client();
      // One jsonb value, not a set of rows, so a big room's export is never cut at a page (0127).
      const raw = await operator<{ votes?: unknown } | null>(() => sb.rpc('audience_votes_export', { p_slug: control(), p_round: roundId }));
      return (Array.isArray(raw?.votes) ? raw.votes : []).flatMap((x) => {
        const v = x as Partial<RoundVote>;
        return typeof v.at === 'string' && typeof v.option === 'number' && typeof v.voter === 'string'
          ? [{ at: v.at, option: v.option, source: v.source === 'chat' ? 'chat' : 'phone', voter: v.voter } as RoundVote]
          : [];
      });
    },

    async chatVotes(roundId, votes): Promise<ChatVoteOutcome> {
      const sb = await client();
      const { data, error } = await sb.rpc('audience_operator_votes', {
        p_slug: control(),
        p_round: roundId,
        p_items: votes.map((v) => ({ voter: v.voter, option: v.option, at: v.at })),
      });
      if (error && /question has closed/.test(error.message)) return { counted: 0, closed: true };
      if (error) throw new Error(error.message);
      return { counted: Number(data ?? 0) };
    },

    async rounds(): Promise<AudienceRound[]> {
      const sb = await client();
      const rows = await operator<RoundRow[] | null>(() =>
        sb.rpc('audience_rounds_list', { p_slug: control() }),
      );
      return (rows ?? []).map(readRound);
    },

    /**
     * The change signal, which for this provider is a POLL plus the writes we made ourselves.
     * A local write notifies immediately so the operator's own click never waits four seconds
     * for its own effect; the poll is what brings in everybody else's.
     */
    onChange(cb: () => void): () => void {
      listeners.push(cb);
      const timer = window.setInterval(() => {
        // Nothing is fetched here — the subscriber refetches. Which is the point: one timer
        // per provider, and each surface reads exactly what it renders.
        if (document.visibilityState !== 'hidden') cb();
      }, AUDIENCE_POLL.inbox);
      return () => {
        window.clearInterval(timer);
        const at = listeners.indexOf(cb);
        if (at >= 0) listeners.splice(at, 1);
      };
    },
  };
  return api;
}
