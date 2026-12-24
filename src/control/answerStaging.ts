// AN OPEN QUESTION'S ANSWERS ON AIR (issue #3425): one chosen answer on a lower third, and every
// approved answer on a full-screen answer wall (the second half of this file).
//
// The answers to an Open question are its messages. The operator approves them on the question's
// own row, chooses one, and steps to the next or the previous. The chosen answer becomes the values
// of the question's ONE lower-third cue, on a graphic that takes messages (the production's
// "where messages go", `Show.messageTarget`): its body and its name, nothing else.
//
// What it guarantees:
//  - ONLY AN APPROVED ANSWER is ever written (`approvedAnswers`): new and rejected answers never
//    reach a value. A step moves within the approved answers only.
//  - One question, one lower-third cue, kept in `Show.resultCues` under `stripKey(questionId)` and
//    decided on the record as stored when the write runs (model/shows.ts `stageShowResult`), so a
//    second press, a reload or another tab updates the same cue.
//  - The cue records WHICH answer it holds (`ShowCue.stagedFrom.candidateId`). When that answer is
//    rejected or anonymised on this page, the caller rewrites the cue (`closeOnly`), and a rejected
//    answer leaves the cue empty rather than on it. One changed elsewhere reaches the page as a
//    refreshed reading, and `staleStrips` names the cues to rewrite the same way (#3448).
//  - It sends nothing: it writes the record, and Take airs the cue.
//
// Pure and Node-importable (scripts/answer-staging.test.mjs): the stores are handed in.

import type { MessageReceipt, Show } from '../model/shows';
import { planResultCue, type ResultPlan } from '../model/resultCues';
import { UPVOTES_TITLE } from '../model/questionRows';
import { lastTitled } from '../model/wordCloud';
import { COMPANION_TITLES, isQuizBoard, messageFields } from './messageStaging';

type Field = { field: string; title?: string };

/** An answer as this module reads it: an AudienceSubmission satisfies it. */
export interface AnswerRow {
  id: string;
  roundId?: string | null;
  status: 'new' | 'approved' | 'rejected';
  createdAt: string;
}

/** What airs for an answer: `broadcastValues` of the submission, computed by the caller. */
export interface AnswerAir {
  author: string;
  body: string;
}

/** The `Show.resultCues` key of a question's lower-third cue. */
export const stripKey = (questionId: string): string => `${questionId}#strip`;

/** The round's approved answers, oldest first. The only list a graphic is ever written from. */
export function approvedAnswers<R extends AnswerRow>(rows: readonly R[], roundId: string | null | undefined): R[] {
  if (!roundId) return [];
  return rows.filter((r) => r.roundId === roundId && r.status === 'approved').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The answer the question's lower-third cue holds now, by submission id, or null. */
export function stripAnswerId(show: Pick<Show, 'cues' | 'resultCues'>, questionId: string): string | null {
  const cueId = show.resultCues?.[stripKey(questionId)];
  const cue = cueId ? (show.cues ?? []).find((c) => c.id === cueId) : undefined;
  return cue?.stagedFrom?.candidateId ?? null;
}

/** An answer as a refreshed reading has it: what the stale-cue rule reads off a submission. */
export interface ReadAnswer extends AnswerRow {
  anonymize: boolean;
  broadcastAuthor: string;
}

/**
 * The lower thirds a refreshed answer list makes stale (#3448): a reject or an anonymise made
 * elsewhere (another device, a presenter or chat source) reaches this page only as a new reading,
 * so the caller rewrites each one returned the way its own reject or anonymise does.
 *
 *  - The held answer is in `after` and not approved (rejected, or back to waiting): stale.
 *  - It is approved and its on-air values moved since `before` (the previous reading), and the cue
 *    does not show them yet: stale. Compared with the previous reading, not with the cue alone, so
 *    an operator's own edit of the cue's words is never undone by a refresh.
 *  - It is anonymised and the cue still shows its real name: stale, on any reading, the first too.
 *  - It is missing from `after`: left alone. A server reading is capped at a page of rows, so a
 *    missing answer is not proof it is gone.
 *  - `skip` holds answers this page is about to follow itself (an edit still being typed).
 *
 * Each result carries `key`, the cue's staging and the answer's state, so a caller that tries a
 * rewrite once per key retries after a change or after the answer is shown on the cue again.
 */
export function staleStrips<R extends ReadAnswer>(
  show: Pick<Show, 'cues' | 'resultCues'>,
  before: readonly R[] | null,
  after: readonly R[],
  air: (r: R) => AnswerAir,
  skip: ReadonlySet<string> = new Set(),
): { questionId: string; answerId: string; key: string }[] {
  const out: { questionId: string; answerId: string; key: string }[] = [];
  for (const [key, cueId] of Object.entries(show.resultCues ?? {})) {
    if (!key.endsWith('#strip')) continue;
    const cue = (show.cues ?? []).find((c) => c.id === cueId);
    const receipt = cue?.stagedFrom;
    if (!cue || !receipt || skip.has(receipt.candidateId)) continue;
    const now = after.find((r) => r.id === receipt.candidateId);
    if (!now) continue;
    const questionId = key.slice(0, -'#strip'.length);
    const want = air(now);
    const stale = () => out.push({ questionId, answerId: now.id, key: JSON.stringify([receipt.at, now.id, now.status, want]) });
    if (now.status !== 'approved') {
      stale();
      continue;
    }
    const [bodyField, nameField] = receipt.fields.filter((f) => f !== receipt.upvotes);
    const shows = cue.values?.[bodyField] === want.body && (!nameField || cue.values?.[nameField] === want.author);
    const real = now.broadcastAuthor.trim();
    if (now.anonymize && nameField && real && cue.values?.[nameField] === real && real !== want.author) {
      stale();
      continue;
    }
    const was = before?.find((r) => r.id === now.id);
    if (!was || shows) continue;
    const had = air(was);
    if (had.body !== want.body || had.author !== want.author) stale();
  }
  return out;
}

/** The approved answer `by` places from `currentId` (clamped, never wrapping), or the first one
 *  when the current answer is not among them. Null when none is approved. */
export function stepAnswer<R extends AnswerRow>(approved: readonly R[], currentId: string | null, by: number): R | null {
  if (!approved.length) return null;
  const at = approved.findIndex((r) => r.id === currentId);
  if (at < 0) return approved[0];
  return approved[Math.max(0, Math.min(approved.length - 1, at + by))];
}

/** The lower third's fields on a graphic: where a message lands, minus quiz boards. */
export function stripFields(fields: readonly Field[]): { body: string; name: string | null } | null {
  return isQuizBoard(fields) ? null : messageFields(fields);
}

/** The field a Questions and answers' question shows its upvotes in, or null. */
export const upvotesField = (fields: readonly Field[]): string | null => lastTitled(fields, [UPVOTES_TITLE]);

/** The values the answer fills on a graphic, or null when it takes no message. With no answer
 *  (`air` null) the body and the name are emptied: nothing that is no longer approved stays.
 *  `upvotes` fills an Upvotes field, which is emptied without it. */
export function stripValues(fields: readonly Field[], air: AnswerAir | null, upvotes = ''): Record<string, string> | null {
  const at = stripFields(fields);
  if (!at) return null;
  const values: Record<string, string> = {};
  for (const f of fields) {
    if (f.field !== at.body && f.field !== at.name && (COMPANION_TITLES as readonly string[]).includes((f.title ?? '').trim().toLowerCase())) values[f.field] = '';
  }
  values[at.body] = air?.body ?? '';
  if (at.name) values[at.name] = air?.author ?? '';
  const count = upvotesField(fields);
  if (count && air) values[count] = upvotes;
  return values;
}

/** Where a press would write the question's lower third, as the button names it: its cue's
 *  graphic while that takes messages, else where messages go, else null (the press asks). The
 *  planner the write uses, so the button never names one graphic and writes another. */
export function stripDestinationOf(
  show: Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'resultTarget' | 'wordTarget' | 'messageTarget' | 'wallTarget' | 'questionTarget'>,
  questionId: string,
  /** A Questions and answers: its graphic also needs an Upvotes field. */
  qa = false,
): { graphicId: string; name: string } | null {
  const plan = planResultCue(show, stripKey(questionId), (fields) => stripFields(fields) !== null && (!qa || upvotesField(fields) !== null), null, qa ? 'questionTarget' : 'messageTarget');
  if (plan.kind === 'choose') return null;
  const g = show.graphics.find((x) => x.id === plan.graphicId);
  return g ? { graphicId: g.id, name: g.name } : null;
}

/** What staging writes through: the record writer and the durable commit. Nothing that sends. */
export interface AnswerStagingDeps {
  stage: (
    showId: string,
    key: string,
    opts: {
      valuesFor: (fields: readonly Field[]) => Record<string, string> | null;
      label: string;
      chosen?: string | null;
      adopt?: string | null;
      closeOnly?: boolean;
      target: 'messageTarget' | 'questionTarget';
      stagedFrom: (fields: readonly Field[]) => MessageReceipt | null;
      holding?: string;
    },
  ) => { shows: Show[]; error: string | null; outcome: () => { plan: ResultPlan | null; cueId: string | null } };
  commit: () => Promise<string | null>;
  setShows: (shows: Show[]) => void;
  reread: () => Show[];
}

export type AnswerOutcome =
  | { ok: true; kind: 'updated' | 'added' | 'none'; cueId: string | null; graphic: string; message: string }
  | { ok: false; choose: boolean; message: string };

/**
 * Put `answer` (an APPROVED answer, or null to empty the cue) on the question's lower-third cue.
 * `chosen` is a graphic the operator just picked, `adopt` a catalog card's seeded cue on it.
 * `closeOnly` writes only into an existing cue and never adds one: the rewrite after a reject or an
 * anonymise. The ✓ is said only once the durable write landed.
 */
export async function stageAnswerStrip(
  show: Pick<Show, 'id' | 'graphics'>,
  input: {
    questionId: string;
    answer: { id: string; air: AnswerAir } | null;
    label: string;
    at: string;
    chosen?: string | null;
    adopt?: string | null;
    closeOnly?: boolean;
    /** Write only while the cue still holds this answer (a rewrite after a reject or anonymise). */
    holding?: string;
    /** A Questions and answers' question: its upvotes, empty while they are switched off. Its graphic
     *  must have an Upvotes field, and is remembered apart from where messages go. */
    qa?: { upvotes: string };
  },
  deps: AnswerStagingDeps,
): Promise<AnswerOutcome> {
  const { answer, qa } = input;
  const noun = qa ? 'question' : 'answer';
  const made = deps.stage(show.id, stripKey(input.questionId), {
    valuesFor: (fields) => {
      const count = upvotesField(fields);
      if (qa && !count) return null;
      const values = stripValues(fields, answer?.air ?? null, qa?.upvotes);
      // A rewrite follows the words and the name; the count stays the one it was shown with.
      if (values && count && answer && input.closeOnly) delete values[count];
      return values;
    },
    label: input.label,
    chosen: input.chosen,
    adopt: input.adopt,
    closeOnly: input.closeOnly,
    target: qa ? 'questionTarget' : 'messageTarget',
    holding: input.holding,
    stagedFrom: (fields) => {
      const at = stripFields(fields);
      if (!answer || !at) return null;
      // The Upvotes field is on the receipt too, so no live data can be connected over the count.
      const upvotes = upvotesField(fields);
      return { candidateId: answer.id, fields: [at.body, at.name, upvotes].filter((f) => f !== null), at: input.at, ...(upvotes ? { upvotes } : {}) };
    },
  });
  deps.setShows(made.shows);
  if (made.error) return { ok: false, choose: false, message: `The lower third was not written: ${made.error}` };
  const asked = made.outcome().plan;
  const choose: AnswerOutcome = { ok: false, choose: true, message: `Choose where the ${noun} goes.` };
  if (!input.closeOnly && (!asked || asked.kind === 'choose')) return choose;
  const failure = await deps.commit();
  const stored = deps.reread();
  deps.setShows(stored);
  const after = stored.find((s) => s.id === show.id) ?? show;
  const { plan: landed, cueId } = made.outcome();
  if (!failure && input.closeOnly && (!landed || landed.kind !== 'update' || !cueId)) return { ok: true, kind: 'none', cueId: null, graphic: '', message: '' };
  if (!failure && (!landed || landed.kind === 'choose' || !cueId)) return choose;
  const plan = landed && landed.kind !== 'choose' ? landed : asked && asked.kind !== 'choose' ? asked : null;
  const graphic = (plan && after.graphics.find((g) => g.id === plan.graphicId)?.name) ?? 'the graphic';
  if (failure || !plan) return { ok: false, choose: false, message: `The lower third on “${graphic}” was not written: ${failure}` };
  if (!answer && !input.closeOnly) {
    return { ok: true, kind: plan.kind === 'update' ? 'updated' : 'added', cueId, graphic, message: `✓ The lower third cue on “${graphic}” is ready and empty. Press Show on an approved ${noun} to fill it.` };
  }
  if (!answer) {
    return { ok: true, kind: 'updated', cueId, graphic, message: `The answer is off the lower third cue on “${graphic}”, which is empty now. If it is on air, press Update.` };
  }
  if (plan.kind === 'update') {
    return { ok: true, kind: 'updated', cueId, graphic, message: `✓ The lower third cue on “${graphic}” shows this ${noun}. Take it, or Update it if it is on air.` };
  }
  return { ok: true, kind: 'added', cueId, graphic, message: `✓ Added a lower third cue on “${graphic}” with this ${noun}. It airs when you Take it.` };
}

// ── The answer wall ──────────────────────────────────────────────────────────
//
// All of a question's approved answers as cards on one full-screen graphic, its one wall cue kept
// under `wallKey(questionId)`. Written from the approved answers at the press, at most
// `WALL_MAX`, oldest first; a reject or an anonymise of one of its answers rewrites it from the
// approved answers then, made on this page or elsewhere (`staleWalls`, `clearedQuestions`), keeping a
// card the operator retyped for an answer that did not change (`wallRewrite`). Its fields are titled Heading and Answer cards, titles no
// vote board, word cloud or message card uses, so none of those ever takes it.

/** The catalog answer walls offered when the production has none (src/templates/audience). */
export const ANSWER_WALLS: readonly { id: string; name: string }[] = [{ id: 'ow01', name: 'House Answer Wall' }];

/** The most cards a wall holds (the runtime's AUDIENCE_WALL_MOST). */
export const WALL_MAX = 12;

/** The `Show.resultCues` key of a question's answer wall cue. */
export const wallKey = (questionId: string): string => `${questionId}#wall`;

/** The round a question's wall cue was written from, read off its receipt (`<key>@<roundId>`):
 *  a rewrite after a reject keeps to that round, even when the question has run again since. */
export function wallRoundOf(show: Pick<Show, 'cues' | 'resultCues'>, questionId: string): string | null {
  const cueId = show.resultCues?.[wallKey(questionId)];
  const receipt = cueId ? (show.cues ?? []).find((c) => c.id === cueId)?.stagedFrom?.candidateId : undefined;
  const prefix = `${wallKey(questionId)}@`;
  return receipt?.startsWith(prefix) ? receipt.slice(prefix.length) || null : null;
}

/** A card the wall writes: an answer's on-air values, with the line the operator typed when kept. */
export interface WallCard extends AnswerAir {
  /** The answer it is, recorded on the cue's receipt so a later rewrite knows its card. */
  id?: string;
  card?: string;
}

/** The wall's card lines, each with the answer it holds and the card that answer's words made when
 *  written. From the receipt (`MessageReceipt.cards`) while the lines are in their written places;
 *  for a wall written before it, or a line added or moved by hand, a line is an answer's only
 *  when it is that answer's card, now, at `before` or under its real name. */
function wallCardsOf<R extends ReadAnswer>(
  show: Pick<Show, 'cues' | 'resultCues'>,
  questionId: string,
  round: readonly R[],
  before: readonly R[] | null,
  air: (r: R) => AnswerAir,
): { line: string; id: string | null; wrote: string; known: boolean }[] {
  const cueId = show.resultCues?.[wallKey(questionId)];
  const cue = (show.cues ?? []).find((c) => c.id === cueId);
  const field = cue?.stagedFrom?.fields[1];
  const text = field ? String(cue?.values?.[field] ?? '') : '';
  const lines = text ? text.split('\n') : [];
  const written = cue?.stagedFrom?.cards;
  const aligned = written && written.length === lines.length ? written : null;
  // A slot is trusted while its line is its card as written. A retyped line is trusted by its place
  // only while no line moved: once one line is another slot's card, places say nothing (#3522).
  const moved = !!aligned && lines.some((line, i) => aligned[i].card !== line && aligned.some((w) => w.card === line));
  const trusted = (line: string, i: number) => !!aligned && (aligned[i].card === line || (!moved && !aligned.some((w) => w.card === line)));
  const used = new Set<string>(aligned ? aligned.filter((_, i) => trusted(lines[i], i)).map((w) => w.id) : []);
  return lines.map((line, i) => {
    if (aligned && trusted(line, i)) return { line, id: aligned[i].id, wrote: aligned[i].card, known: true };
    const owner = written?.find((w) => !used.has(w.id) && w.card === line)?.id
      ?? round.find((r) => {
        const prev = before?.find((x) => x.id === r.id);
        // Its card as it airs now or did at `before`, or with its real name (an anonymise not yet on it).
        const cards = [air(r), ...(prev ? [air(prev)] : [])].flatMap((a) => [a, { ...a, author: r.broadcastAuthor.trim() }]);
        return !used.has(r.id) && cards.some((a) => wallLines([a]) === line);
      })?.id;
    if (owner) used.add(owner);
    return { line, id: owner ?? null, wrote: line, known: false };
  });
}

/** The name a card line ends with (` | name`), or null. */
const cardName = (line: string): string | null => {
  const at = line.lastIndexOf(' | ');
  return at < 0 ? null : line.slice(at + 3).trim();
};

/** The card an approved answer gets on a rewrite (#3513): the line the wall holds for it when the
 *  operator retyped it (an emptied line is not a card), its words and name are as written, and the
 *  line still carries that name; else its card now. So a reworded or anonymised answer is rebuilt,
 *  a rejected one has none, and a line that may be another answer's is never kept under this one. */
function wallCardFor(want: AnswerAir & { id: string }, held: { line: string; wrote: string } | undefined): WallCard {
  const fresh = wallLines([want]);
  return held && held.line.trim() && held.line !== held.wrote && held.wrote === fresh && cardName(held.line) === cardName(fresh)
    ? { ...want, card: held.line }
    : want;
}

/**
 * The cards a rewrite of a question's wall writes: the round's approved answers in wall order,
 * each keeping the line the operator typed on it while the answer is unchanged (#3513), and the
 * cards of recorded answers the reading leaves out, which may still be approved (#3521). One rule
 * for this page's own reject, anonymise or edit and for one made elsewhere (`staleWalls`).
 */
export function wallRewrite<R extends ReadAnswer>(
  show: Pick<Show, 'cues' | 'resultCues'>,
  questionId: string,
  roundId: string,
  fresh: readonly R[],
  before: readonly R[] | null,
  air: (r: R) => AnswerAir,
  keep: (answerId: string) => boolean = () => true,
): WallCard[] {
  const round = fresh.filter((r) => r.roundId === roundId);
  const held = wallCardsOf(show, questionId, round, before, air);
  const out: { card: WallCard; at: number }[] = approvedAnswers(round, roundId).map((r) => {
    const at = held.findIndex((h) => h.id === r.id);
    return { card: wallCardFor({ ...air(r), id: r.id }, held[at]), at: at < 0 ? Infinity : at };
  });
  // A card the receipt gives an answer missing from the reading stays (#3521): a reading is capped
  // at a page of rows, so missing is no proof the answer is gone. It keeps its place on the wall.
  // `keep` says no for an answer the caller knows is gone or changed (a Clear, the answer it follows).
  // Only the receipt can name an answer the reading lacks (`wallCardsOf`), so `h.id` is recorded.
  held.forEach((h, at) => {
    if (!h.id || !keep(h.id) || round.some((r) => r.id === h.id)) return;
    const kept = keptCard(h.id, h);
    if (!kept) return;
    const next = out.findIndex((o) => o.at > at);
    out.splice(next < 0 ? out.length : next, 0, { card: kept, at });
  });
  return out.map((o) => o.card);
}

/** The card of an answer the reading does not show, from what the wall holds for it: the line,
 *  while it is not emptied and carries the name its card was written with; else that card. Its
 *  words are split off the written card so the receipt records the same card again. */
function keptCard(id: string, held: { line: string; wrote: string }): WallCard | null {
  const at = held.wrote.lastIndexOf(' | ');
  if (at < 0) return null;
  const written = { id, body: held.wrote.slice(0, at), author: held.wrote.slice(at + 3) };
  return held.line.trim() && held.line !== held.wrote && cardName(held.line) === cardName(held.wrote) ? { ...written, card: held.line } : written;
}

/**
 * The answer walls a refreshed answer list makes stale (#3499), the wall's half of `staleStrips`:
 * a reject, an anonymise or a rewording made elsewhere reaches this page only as a new reading,
 * so the caller rewrites each wall returned the way its own reject does (`rewriteWall`).
 *
 * Only answers of the round the wall was written from (`wallRoundOf`) with a card on it count:
 *  - one no longer approved: stale (for a wall that does not record its cards, only when it was
 *    approved at the last reading, or on the first);
 *  - an approved one whose card a rewrite would write differently (`wallRewrite`): stale. So a
 *    reworded or anonymised answer is followed, and a card retyped for an unchanged one is not.
 * A missing answer is left alone (a reading is capped at a page of rows); a clear made elsewhere is
 * `clearedQuestions`. `skip` holds answers this page is about to follow itself.
 */
export function staleWalls<R extends ReadAnswer>(
  show: Pick<Show, 'cues' | 'resultCues'>,
  before: readonly R[] | null,
  after: readonly R[],
  air: (r: R) => AnswerAir,
  skip: ReadonlySet<string> = new Set(),
): { questionId: string; key: string }[] {
  const out: { questionId: string; key: string }[] = [];
  for (const [key, cueId] of Object.entries(show.resultCues ?? {})) {
    if (!key.endsWith('#wall')) continue;
    const questionId = key.slice(0, -'#wall'.length);
    const roundId = wallRoundOf(show, questionId);
    const cue = (show.cues ?? []).find((c) => c.id === cueId);
    if (!roundId || !cue?.stagedFrom?.fields[1]) continue;
    const round = after.filter((r) => r.roundId === roundId);
    const changed: string[] = [];
    for (const held of wallCardsOf(show, questionId, round, before, air)) {
      const now = held.id ? round.find((r) => r.id === held.id) : undefined;
      if (!now || skip.has(now.id)) continue;
      const prev = before?.find((r) => r.id === now.id);
      if (now.status !== 'approved') {
        if (held.known || !prev || prev.status === 'approved') changed.push(`${now.id}:${now.status}`);
        continue;
      }
      const next = wallCardFor({ ...air(now), id: now.id }, held);
      const line = next.card ?? wallLines([next]);
      if (line !== held.line) changed.push(`${now.id}:${line}`);
    }
    if (changed.length) out.push({ questionId, key: JSON.stringify([cue.stagedFrom.at, changed]) });
  }
  return out;
}

/**
 * The questions cleared since the last reading of the rounds (#3499). A Clear made elsewhere only
 * makes its answers go missing from the answer list, which proves nothing (a reading is capped at
 * a page of rows), so the round's revision moving on is the signal: it moves on a Clear, and on an
 * edit going live, which only a round with no answers can take. Nothing on the first reading.
 */
export function clearedQuestions(
  before: readonly { id: string; questionId: string | null; revision: number }[] | null,
  after: readonly { id: string; questionId: string | null; revision: number }[],
): { questionId: string; roundId: string; revision: number }[] {
  if (!before) return [];
  return after.flatMap((r) => {
    const was = before.find((x) => x.id === r.id);
    return r.questionId && was && r.revision > was.revision ? [{ questionId: r.questionId, roundId: r.id, revision: r.revision }] : [];
  });
}

/** The LAST field titled one of `wanted`, as the other matchers read imported artwork. */
function lastTitledField(fields: readonly Field[], wanted: string): string | null {
  let found: string | null = null;
  for (const f of fields) if ((f.title ?? '').trim().toLowerCase() === wanted) found = f.field;
  return found;
}

/** The titles an answer wall's two fields go by. */
export const WALL_HEADING_TITLE = 'heading';
export const WALL_CARDS_TITLE = 'answer cards';

/** An answer wall's fields, or null when the graphic is not one. */
export function wallFields(fields: readonly Field[]): { heading: string; cards: string } | null {
  const heading = lastTitledField(fields, WALL_HEADING_TITLE);
  const cards = lastTitledField(fields, WALL_CARDS_TITLE);
  return heading && cards ? { heading, cards } : null;
}

/** The cards as the wall reads them: one `answer | name` line each. A line break in an answer is
 *  a space, and a `|` in a name a `/`, since the wall takes the text after the last `|` as the name. */
export function wallLines(answers: readonly WallCard[]): string {
  return answers
    .slice(0, WALL_MAX)
    .map((a) => a.card ?? `${a.body.replace(/\s*\n\s*/g, ' ')} | ${a.author.replace(/\|/g, '/').replace(/\s*\n\s*/g, ' ')}`)
    .join('\n');
}

/** The values the wall's fields get, or null when the graphic is not one. */
export function wallValues(fields: readonly Field[], question: string, answers: readonly WallCard[]): Record<string, string> | null {
  const at = wallFields(fields);
  return at ? { [at.heading]: question, [at.cards]: wallLines(answers) } : null;
}

/** Where a press of "Add answer wall to rundown" would write, as the button names it. */
export function wallDestinationOf(
  show: Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'resultTarget' | 'wordTarget' | 'messageTarget' | 'wallTarget'>,
  questionId: string,
): { graphicId: string; name: string } | null {
  const plan = planResultCue(show, wallKey(questionId), (fields) => wallFields(fields) !== null, null, 'wallTarget');
  if (plan.kind === 'choose') return null;
  const g = show.graphics.find((x) => x.id === plan.graphicId);
  return g ? { graphicId: g.id, name: g.name } : null;
}

/** The production's answer walls, in pool order. */
export function wallDestinations(show: Pick<Show, 'graphics'>): { graphicId: string; name: string }[] {
  return show.graphics.filter((g) => wallFields(g.template.fields ?? [])).map((g) => ({ graphicId: g.id, name: g.name }));
}

/**
 * Put the approved answers (`answers`, already filtered by `approvedAnswers`) on the question's
 * answer wall cue. `closeOnly` writes only into an existing cue: the rewrite after a reject.
 */
export async function stageAnswerWall(
  show: Pick<Show, 'id' | 'graphics'>,
  input: { questionId: string; roundId: string; question: string; answers: readonly WallCard[]; label: string; at: string; chosen?: string | null; adopt?: string | null; closeOnly?: boolean },
  deps: Omit<AnswerStagingDeps, 'stage'> & {
    stage: (
      showId: string,
      key: string,
      opts: {
        valuesFor: (fields: readonly Field[]) => Record<string, string> | null;
        label: string;
        chosen?: string | null;
        adopt?: string | null;
        closeOnly?: boolean;
        target: 'wallTarget';
        stagedFrom: (fields: readonly Field[]) => MessageReceipt | null;
      },
    ) => ReturnType<AnswerStagingDeps['stage']>;
  },
): Promise<AnswerOutcome> {
  // Empty answers draw no card, so they are not counted or written either.
  const answers = input.answers.filter((a) => a.body.trim());
  const made = deps.stage(show.id, wallKey(input.questionId), {
    valuesFor: (fields) => wallValues(fields, input.question, answers),
    label: input.label,
    chosen: input.chosen,
    adopt: input.adopt,
    closeOnly: input.closeOnly,
    target: 'wallTarget',
    // The cue's receipt names its two fields: a binding on them is refused, as for a prepared
    // message, and a Change to another wall empties the cue it leaves (model/shows.ts).
    stagedFrom: (fields) => {
      const at = wallFields(fields);
      if (!at) return null;
      const shown = answers.slice(0, WALL_MAX);
      const cards = shown.every((a) => a.id) ? shown.map((a) => ({ id: a.id as string, card: wallLines([{ body: a.body, author: a.author }]) })) : undefined;
      return { candidateId: `${wallKey(input.questionId)}@${input.roundId}`, fields: [at.heading, at.cards], at: input.at, ...(cards ? { cards } : {}) };
    },
  });
  deps.setShows(made.shows);
  if (made.error) return { ok: false, choose: false, message: `The answer wall was not written: ${made.error}` };
  const asked = made.outcome().plan;
  if (!input.closeOnly && (!asked || asked.kind === 'choose')) return { ok: false, choose: true, message: 'Choose where the answer wall goes.' };
  const failure = await deps.commit();
  const stored = deps.reread();
  deps.setShows(stored);
  const after = stored.find((s) => s.id === show.id) ?? show;
  const { plan: landed, cueId } = made.outcome();
  if (!failure && input.closeOnly && (!landed || landed.kind !== 'update' || !cueId)) return { ok: true, kind: 'none', cueId: null, graphic: '', message: '' };
  if (!failure && (!landed || landed.kind === 'choose' || !cueId)) return { ok: false, choose: true, message: 'Choose where the answer wall goes.' };
  const plan = landed && landed.kind !== 'choose' ? landed : asked && asked.kind !== 'choose' ? asked : null;
  const graphic = (plan && after.graphics.find((g) => g.id === plan.graphicId)?.name) ?? 'the graphic';
  if (failure || !plan) return { ok: false, choose: false, message: `The answer wall on “${graphic}” was not written: ${failure}` };
  const shown = Math.min(answers.length, WALL_MAX);
  const cut = answers.length > WALL_MAX ? ` The first ${WALL_MAX} of ${answers.length} approved answers fit on it.` : '';
  const what = `${shown} approved ${shown === 1 ? 'answer' : 'answers'}`;
  if (input.closeOnly) return { ok: true, kind: 'updated', cueId, graphic, message: `The answer wall cue on “${graphic}” now holds ${what}. If it is on air, press Update.${cut}` };
  if (plan.kind === 'update') return { ok: true, kind: 'updated', cueId, graphic, message: `✓ The answer wall cue on “${graphic}” holds ${what}. Take it, or Update it if it is on air.${cut}` };
  return { ok: true, kind: 'added', cueId, graphic, message: `✓ Added an answer wall cue on “${graphic}” with ${what}. It airs when you Take it.${cut}` };
}
