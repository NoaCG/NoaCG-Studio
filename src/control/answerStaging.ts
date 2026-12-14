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
    const [bodyField, nameField] = receipt.fields;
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

/** The values the answer fills on a graphic, or null when it takes no message. With no answer
 *  (`air` null) the body and the name are emptied: nothing that is no longer approved stays. */
export function stripValues(fields: readonly Field[], air: AnswerAir | null): Record<string, string> | null {
  const at = stripFields(fields);
  if (!at) return null;
  const values: Record<string, string> = {};
  for (const f of fields) {
    if (f.field !== at.body && f.field !== at.name && (COMPANION_TITLES as readonly string[]).includes((f.title ?? '').trim().toLowerCase())) values[f.field] = '';
  }
  values[at.body] = air?.body ?? '';
  if (at.name) values[at.name] = air?.author ?? '';
  return values;
}

/** Where a press would write the question's lower third, as the button names it: its cue's
 *  graphic while that takes messages, else where messages go, else null (the press asks). The
 *  planner the write uses, so the button never names one graphic and writes another. */
export function stripDestinationOf(
  show: Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'resultTarget' | 'wordTarget' | 'messageTarget' | 'wallTarget'>,
  questionId: string,
): { graphicId: string; name: string } | null {
  const plan = planResultCue(show, stripKey(questionId), (fields) => stripFields(fields) !== null, null, 'messageTarget');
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
      target: 'messageTarget';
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
  },
  deps: AnswerStagingDeps,
): Promise<AnswerOutcome> {
  const { answer } = input;
  const made = deps.stage(show.id, stripKey(input.questionId), {
    valuesFor: (fields) => stripValues(fields, answer?.air ?? null),
    label: input.label,
    chosen: input.chosen,
    adopt: input.adopt,
    closeOnly: input.closeOnly,
    target: 'messageTarget',
    holding: input.holding,
    stagedFrom: (fields) => {
      const at = stripFields(fields);
      return answer && at ? { candidateId: answer.id, fields: at.name ? [at.body, at.name] : [at.body], at: input.at } : null;
    },
  });
  deps.setShows(made.shows);
  if (made.error) return { ok: false, choose: false, message: `The lower third was not written: ${made.error}` };
  const asked = made.outcome().plan;
  if (!input.closeOnly && (!asked || asked.kind === 'choose')) return { ok: false, choose: true, message: 'Choose where the answer goes.' };
  const failure = await deps.commit();
  const stored = deps.reread();
  deps.setShows(stored);
  const after = stored.find((s) => s.id === show.id) ?? show;
  const { plan: landed, cueId } = made.outcome();
  if (!failure && input.closeOnly && (!landed || landed.kind !== 'update' || !cueId)) return { ok: true, kind: 'none', cueId: null, graphic: '', message: '' };
  if (!failure && (!landed || landed.kind === 'choose' || !cueId)) return { ok: false, choose: true, message: 'Choose where the answer goes.' };
  const plan = landed && landed.kind !== 'choose' ? landed : asked && asked.kind !== 'choose' ? asked : null;
  const graphic = (plan && after.graphics.find((g) => g.id === plan.graphicId)?.name) ?? 'the graphic';
  if (failure || !plan) return { ok: false, choose: false, message: `The lower third on “${graphic}” was not written: ${failure}` };
  if (!answer) {
    return { ok: true, kind: 'updated', cueId, graphic, message: `The answer is off the lower third cue on “${graphic}”, which is empty now. If it is on air, press Update.` };
  }
  if (plan.kind === 'update') {
    return { ok: true, kind: 'updated', cueId, graphic, message: `✓ The lower third cue on “${graphic}” shows this answer. Take it, or Update it if it is on air.` };
  }
  return { ok: true, kind: 'added', cueId, graphic, message: `✓ Added a lower third cue on “${graphic}” with this answer. It airs when you Take it.` };
}

// ── The answer wall ──────────────────────────────────────────────────────────
//
// All of a question's approved answers as cards on one full-screen graphic, its one wall cue kept
// under `wallKey(questionId)`. Written from the approved answers at the press, at most
// `WALL_MAX`, oldest first; a reject or an anonymise of one of its answers rewrites it from the
// approved answers then, made on this page or elsewhere (`staleWalls`, `clearedQuestions`). Its fields are titled Heading and Answer cards, titles no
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

/**
 * The answer walls a refreshed answer list makes stale (#3499), the wall's half of `staleStrips`:
 * a reject, an anonymise or a rewording made elsewhere reaches this page only as a new reading,
 * so the caller rewrites each wall returned the way its own reject does (`rewriteWall`).
 *
 * Only answers of the round the wall was written from (`wallRoundOf`) count, and only by what the
 * wall SHOWS, so a card the operator retyped by hand is never rewritten by a refresh:
 *  - an answer no longer approved whose card is on the wall: stale;
 *  - an anonymised answer whose card still carries its real name: stale, on any reading;
 *  - an approved answer whose words moved since `before`, its old card on the wall: stale.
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
  const card = (a: AnswerAir) => wallLines([a]);
  for (const [key, cueId] of Object.entries(show.resultCues ?? {})) {
    if (!key.endsWith('#wall')) continue;
    const questionId = key.slice(0, -'#wall'.length);
    const roundId = wallRoundOf(show, questionId);
    const cue = (show.cues ?? []).find((c) => c.id === cueId);
    const cards = cue?.stagedFrom?.fields[1];
    if (!roundId || !cue || !cards) continue;
    const shown = new Set(String(cue.values?.[cards] ?? '').split('\n'));
    const changed: string[] = [];
    for (const now of after) {
      if (now.roundId !== roundId || skip.has(now.id)) continue;
      const want = air(now);
      const prev = before?.find((r) => r.id === now.id);
      const had = prev ? air(prev) : null;
      const onWall = shown.has(card(want)) || (had !== null && shown.has(card(had)));
      if (now.status !== 'approved') {
        // Only one that could be on it: approved at the last reading, or the first reading.
        if (onWall && (!prev || prev.status === 'approved')) changed.push(`${now.id}:${now.status}`);
        continue;
      }
      const real = now.broadcastAuthor.trim();
      const bodies = had ? [want.body, had.body] : [want.body];
      if (now.anonymize && real && real !== want.author && bodies.some((body) => shown.has(card({ body, author: real })))) {
        changed.push(`${now.id}:anonymous`);
        continue;
      }
      if (had && card(had) !== card(want) && shown.has(card(had)) && !shown.has(card(want))) changed.push(`${now.id}:${card(want)}`);
    }
    if (changed.length) out.push({ questionId, key: JSON.stringify([cue.stagedFrom?.at, changed]) });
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
export function wallLines(answers: readonly AnswerAir[]): string {
  return answers
    .slice(0, WALL_MAX)
    .map((a) => `${a.body.replace(/\s*\n\s*/g, ' ')} | ${a.author.replace(/\|/g, '/').replace(/\s*\n\s*/g, ' ')}`)
    .join('\n');
}

/** The values the wall's fields get, or null when the graphic is not one. */
export function wallValues(fields: readonly Field[], question: string, answers: readonly AnswerAir[]): Record<string, string> | null {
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
  input: { questionId: string; roundId: string; question: string; answers: readonly AnswerAir[]; label: string; at: string; chosen?: string | null; adopt?: string | null; closeOnly?: boolean },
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
      return at ? { candidateId: `${wallKey(input.questionId)}@${input.roundId}`, fields: [at.heading, at.cards], at: input.at } : null;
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
