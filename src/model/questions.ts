// THE PRODUCTION'S QUESTION LIST (docs/work-specs/interaction/spec.md, D1, D5 and "Question
// lifecycle"; the Rules in its phase 1 notes).
//
// An operator writes the show's questions before air and, during the show, picks which one the
// phones answer now. The LIST lives here, on the production record (`Show.questions`), so it is
// saved and synced like the rundown. What phones are answering, and the answers themselves, live
// with the audience provider: a question's one result is a round keyed by the question's id
// (migration 0111), and going live sends a snapshot of the text and options.
//
// Pure and Node-runnable (scripts/interaction-questions.test.mjs). Every edit returns a NEW list
// and leaves the old one alone, so a surface can compose two edits without either seeing a list
// the other half-changed.
//
// VERSIONING (`root/version-every-persisted-format-ship-breaking`): `Show.questions` is additive
// optional. A question of a type this build does not know (Word arrives in phase 6) is read and
// written back exactly as it was, and is read-only here: it is shown, never edited or put live.

/** The types this build can ask. Multiple choice is `choice`; Open lands as a message; Word takes one
 *  short word per phone and makes a word cloud (model/wordCloud.ts); Rating is a vote over numbered
 *  options (docs/work-specs/audience-question-types/spec.md, D2); Quiz is a Multiple choice question with
 *  one correct option that never leaves this record (D3); Questions and answers is an Open question whose
 *  approved messages phones see and upvote (D4). */
export type QuestionType = 'open' | 'choice' | 'word' | 'rating' | 'quiz' | 'qa';

export interface ShowQuestion {
  /** Made once, never reused: the server keys the question's one result by it (R2, R11). */
  id: string;
  /** Never changes after creation (R8). A type this build does not know is kept as it came. */
  type: QuestionType | (string & {});
  text: string;
  /** Multiple choice and Quiz: 2 to 8, each at most 60 characters. */
  options?: string[];
  /** Quiz only: the index of the correct option. Kept in this record alone: it never goes live, so
   *  no phone, chat vote or server round has it (D3, AC-3). Part of what was asked, so locked. */
  correct?: number;
  /** Quiz only: the id of the closed count (server round) the operator pressed Reveal on. Only a
   *  result of THAT count, closed, carries the correct option and "% right"; every cue of a quiz
   *  without it has them emptied on every write (quizCues.ts). Go live and Clear results remove it;
   *  a copy never has it. Not part of what was asked, so never locked. */
  revealed?: string;
  /** Rating only: the top of the scale, 3 to 8 (1 to `scale`). */
  scale?: number;
  /** Rating only: the words under the bottom and the top of the scale ("Poor", "Great"). Absent when
   *  empty. */
  low?: string;
  high?: string;
  /** Multiple choice and Rating: false makes each phone's first vote final (owner, 2026-11-23). Absent
   *  means a vote can be changed while the question is live, as before; true is never stored. Part
   *  of what was asked, so locked with the words. */
  allowChange?: false;
  /** Word only: the words the operator hid, by `wordKey` (model/wordCloud.ts). A hidden word stays
   *  in the count but never reaches a cue. Not part of what was asked, so never locked. */
  hidden?: string[];
  /** Questions and answers only: false takes the upvote off phones and orders the result by `order`
   *  (owner decision 6). Absent means on; true is never stored. Not part of what was asked, so never
   *  locked. */
  upvotes?: false;
  /** Questions and answers only: the operator's order of the approved questions, by message id. Used
   *  while `upvotes` is false; one not in it comes after, oldest first (model/questionOrder.ts). */
  order?: string[];
}

/** The server's own caps (0035's round guard), so a question never goes live trimmed. */
export const QUESTION_LIMITS = { text: 200, option: 60, minOptions: 2, maxOptions: 8 } as const;

/** A rating's scale: 1 to 3 up to 1 to 8, eight being the option cap and the highest chat vote
 *  (D2), and its end labels' length. */
export const RATING = { min: 3, max: 8, default: 5, label: 30 } as const;

/** Between a rating option's number and its end label. Chosen so no hand-written vote option reads
 *  as a scale by accident. */
export const RATING_LABEL_JOIN = ' · ';
const LABEL_JOIN = RATING_LABEL_JOIN;

/** A rating's options as they go live, the end labels carried on the first and last ("1 · Poor",
 *  "2", .. "5 · Great"): the server knows only a vote's options, and phones read the scale back
 *  from them (`ratingScale`). */
export function ratingOptions(scale: number, low = '', high = ''): string[] {
  const n = clampScale(scale);
  return Array.from({ length: n }, (_, i) => {
    // Cleaned as stored, so a preview of the draft shows what phones will get.
    const label = i === 0 ? cleanLabel(low) : i === n - 1 ? cleanLabel(high) : '';
    return label ? `${i + 1}${LABEL_JOIN}${label}` : String(i + 1);
  });
}

/** The scale a vote's options make, or null when they are not one: 1 to N in order, N from 3 to 8,
 *  only the first and last with a label. What phones, chat votes and result graphics go by. */
export function ratingScale(options: readonly string[]): { scale: number; low: string; high: string } | null {
  const n = options.length;
  if (n < RATING.min || n > RATING.max) return null;
  let low = '';
  let high = '';
  for (let i = 0; i < n; i++) {
    const option = options[i];
    const number = String(i + 1);
    if (option === number) continue;
    const end = i === 0 || i === n - 1;
    if (!end || !option.startsWith(number + LABEL_JOIN)) return null;
    const label = option.slice(number.length + LABEL_JOIN.length).trim();
    if (!label) return null;
    if (i === 0) low = label;
    else high = label;
  }
  return { scale: n, low, high };
}

/**
 * Whether a vote's options are a rating's: the one test every part uses (phones, chat votes, the
 * export, and the results' picker, button, write and follow), so they can never disagree about it.
 */
export function isRatingRound(round: { options: readonly string[] }): boolean {
  return ratingScale(round.options) !== null;
}

/** A rating option's number alone ("1 · Poor" is "1"), and its end label (or ''). */
export function ratingParts(option: string): { number: string; label: string } {
  const at = option.indexOf(LABEL_JOIN);
  return at < 0 ? { number: option, label: '' } : { number: option.slice(0, at), label: option.slice(at + LABEL_JOIN.length) };
}

/** A scale's average to one decimal ("3.8"), or '' with no votes or options that are not a scale. */
export function ratingAverage(options: readonly string[], counts: readonly number[]): string {
  if (!ratingScale(options)) return '';
  let votes = 0;
  let sum = 0;
  options.forEach((_, i) => {
    const c = Math.max(0, counts[i] ?? 0);
    votes += c;
    sum += c * (i + 1);
  });
  return votes > 0 ? (sum / votes).toFixed(1) : '';
}

function clampScale(scale: unknown): number {
  const n = typeof scale === 'number' && Number.isFinite(scale) ? Math.round(scale) : RATING.default;
  return Math.max(RATING.min, Math.min(RATING.max, n));
}

/** An end label as it is stored and sent: one line, no "|" (a result line's separator), trimmed and
 *  capped. Read and made the same way, so the options going live always match the ones stored. */
const cleanLabel = (label: unknown): string => (typeof label === 'string' ? label.replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, RATING.label).trim() : '');

/** Whether a question is answered by a vote: Multiple choice, Rating or Quiz. */
export function isVoteType(type: string): type is 'choice' | 'rating' | 'quiz' {
  return type === 'choice' || type === 'rating' || type === 'quiz';
}

/** Whether a question type takes written options: Multiple choice and Quiz. */
export function hasOptionRows(type: string): type is 'choice' | 'quiz' {
  return type === 'choice' || type === 'quiz';
}

/** The correct option a quiz's result may carry for `round`: only once the operator revealed that
 *  very count and it is closed; else null. The ONE reading staging makes, on the record it writes,
 *  so no write can carry the answer before the Reveal (AC-3). */
export function quizCorrectFor(q: ShowQuestion | undefined | null, round: { id?: string; closed: boolean }): number | null {
  if (!q || q.type !== 'quiz' || !round.closed || !round.id || q.revealed !== round.id) return null;
  return typeof q.correct === 'number' ? q.correct : null;
}

/** Reveal a quiz's closed count (`round`, a server round id), or take the reveal back (null): the
 *  operator's Reveal, and a Go live or Clear results that opens a count again. */
export function setQuizRevealed(list: readonly ShowQuestion[], id: string, round: string | null): ShowQuestion[] {
  return list.map((q) => {
    if (q.id !== id || q.type !== 'quiz' || (q.revealed ?? null) === round) return q;
    const { revealed: _revealed, ...rest } = q;
    return round ? { ...rest, revealed: round } : rest;
  });
}

/** The options a vote question goes live with: its own, or a rating's scale. */
export function voteOptions(q: ShowQuestion): string[] {
  return q.type === 'rating' ? ratingOptions(q.scale ?? RATING.default, q.low, q.high) : [...(q.options ?? [])];
}

/** The id shape the server accepts (0111's `question_id` check). */
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Whether `id` can name a question on the server. */
export function isQuestionId(id: string): boolean {
  return ID.test(id);
}

/** What Go live sends for a question this build can ask (audienceTypes `QuestionLive`). */
/** A rating goes live as a vote over its scale, so the server, the count and chat votes are the
 *  vote's own (D2). */
/** A quiz goes live the same way, WITHOUT its correct option (AC-3): built field by field, so nothing
 *  else on the question can ride along. */
export function toLive(q: ShowQuestion & { type: QuestionType }): { id: string; type: 'open' | 'choice' | 'word'; text: string; options?: string[]; allowChange?: boolean; upvotes?: boolean } {
  // Questions and answers go live as an Open question that says whether phones may upvote (0173).
  if (q.type === 'qa') return { id: q.id, type: 'open', text: q.text, upvotes: q.upvotes !== false };
  return isVoteType(q.type)
    ? { id: q.id, type: 'choice', text: q.text, options: voteOptions(q), allowChange: q.allowChange !== false }
    : { id: q.id, type: q.type, text: q.text };
}

export function isKnownType(type: string): type is QuestionType {
  return type === 'open' || type === 'choice' || type === 'word' || type === 'rating' || type === 'quiz' || type === 'qa';
}

/** One option as the server takes it: trimmed and capped. */
const cleanOption = (line: string): string => line.trim().slice(0, QUESTION_LIMITS.option);

/** One option per line, trimmed, blank lines dropped, capped as the server caps them. */
export function cleanOptions(lines: readonly string[]): string[] {
  return lines.map(cleanOption).filter(Boolean).slice(0, QUESTION_LIMITS.maxOptions);
}

/** An option's letter, as phones, chat votes and the composer name it: A, B, C... */
export function optionLetter(index: number): string {
  return String.fromCharCode(65 + index);
}

// THE OPTION ROWS of the composer (live-production-reliability P3, owner 2026-11-23): one row per
// option as the operator is typing them, blanks included; `cleanOptions` makes what is saved. Each
// edit returns a new list, or null where the limits refuse it.

/** A vote's rows: its options, then empty rows up to the fewest a vote takes. */
export function startOptionRows(options: readonly string[] = []): string[] {
  const rows = [...options];
  while (rows.length < QUESTION_LIMITS.minOptions) rows.push('');
  return rows;
}

/** An empty row after `at`, or null at the most a vote takes. */
export function addOptionRow(rows: readonly string[], at: number): string[] | null {
  if (rows.length >= QUESTION_LIMITS.maxOptions) return null;
  const next = [...rows];
  next.splice(Math.max(0, Math.min(at + 1, rows.length)), 0, '');
  return next;
}

/** Without row `at`, or null at the fewest a vote takes. */
export function removeOptionRow(rows: readonly string[], at: number): string[] | null {
  if (rows.length <= QUESTION_LIMITS.minOptions || at < 0 || at >= rows.length) return null;
  return rows.filter((_, i) => i !== at);
}

/** Move the item at `from` to `to` (clamped): an option row, or a question in the list. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (from < 0 || from >= list.length) return next;
  const [moved] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, moved);
  return next;
}

/**
 * Text with line breaks pasted into row `at` becomes rows there, each cleaned as `cleanOptions`
 * cleans it. `text` is the row's whole text with the paste in it. The empty rows go (they were room
 * to type), the other options keep their places, and the pasted lines take the room that is left:
 * `dropped` counts the lines that did not fit, `focus` is the last row pasted. Null when the text
 * has no line break, so a plain paste stays a plain paste.
 */
export function pasteOptionRows(rows: readonly string[], at: number, text: string): { rows: string[]; focus: number; dropped: number } | null {
  if (!/[\r\n]/.test(text)) return null;
  const lines = text.split(/\r\n|\r|\n/).map(cleanOption).filter(Boolean);
  const before = rows.slice(0, at).filter((r) => r.trim() !== '');
  const after = rows.slice(at + 1).filter((r) => r.trim() !== '');
  const kept = lines.slice(0, Math.max(0, QUESTION_LIMITS.maxOptions - before.length - after.length));
  return { rows: startOptionRows([...before, ...kept, ...after]), focus: Math.max(0, before.length + kept.length - 1), dropped: lines.length - kept.length };
}

/** Why a question cannot be saved as written, or null when it can. */
export function questionProblem(type: string, text: string, options: readonly string[] = [], correct?: number): string | null {
  if (!text.trim()) return 'Write the question first.';
  if (hasOptionRows(type) && cleanOptions(options).length < QUESTION_LIMITS.minOptions) return 'A vote needs two options at least.';
  if (type === 'quiz' && !validCorrect(correct, cleanOptions(options).length)) return 'Mark the correct option.';
  return null;
}

/**
 * The stored list as this build reads it. Damaged entries (no id, no text) are dropped rather than
 * handed to a panel that would throw on them; a duplicate id keeps its first entry, because the
 * server would otherwise file two questions' answers under one result.
 */
export function readQuestions(raw: unknown): ShowQuestion[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: ShowQuestion[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const q = item as Record<string, unknown>;
    if (typeof q.id !== 'string' || !ID.test(q.id) || seen.has(q.id)) continue;
    if (typeof q.type !== 'string' || typeof q.text !== 'string') continue;
    seen.add(q.id);
    // An unknown type is kept whole, so writing the list back loses nothing a newer build stored.
    if (!isKnownType(q.type)) {
      out.push({ ...(q as unknown as ShowQuestion) });
      continue;
    }
    // Additive optional fields a newer build stored stay on the question (the spread), so a list
    // edit here never drops them.
    const options = Array.isArray(q.options) ? q.options.filter((o): o is string => typeof o === 'string') : [];
    const { options: _options, hidden: _hidden, allowChange: _allowChange, scale: _scale, low: _low, high: _high, correct: _correct, revealed: _revealed, upvotes: _upvotes, order: _order, ...rest } = q;
    const hidden = Array.isArray(q.hidden) ? [...new Set(q.hidden.filter((w): w is string => typeof w === 'string' && w.length > 0))] : [];
    if (q.type === 'choice') out.push({ ...rest, options, ...(q.allowChange === false ? { allowChange: false } : {}) } as unknown as ShowQuestion);
    else if (q.type === 'quiz') {
      // A correct index that no longer names an option is dropped, so the composer asks for one.
      const correct = validCorrect(q.correct, options.length) ? { correct: q.correct as number } : {};
      out.push({ ...rest, options, ...correct, ...(typeof q.revealed === 'string' && q.revealed ? { revealed: q.revealed } : {}), ...(q.allowChange === false ? { allowChange: false } : {}) } as unknown as ShowQuestion);
    } else if (q.type === 'rating') out.push({ ...rest, ...ratingFields(q.scale, q.low, q.high), ...(q.allowChange === false ? { allowChange: false } : {}) } as unknown as ShowQuestion);
    else if (q.type === 'qa') {
      const order = Array.isArray(q.order) ? [...new Set(q.order.filter((x): x is string => typeof x === 'string' && x.length > 0))] : [];
      out.push({ ...rest, ...(q.upvotes === false ? { upvotes: false } : {}), ...(order.length > 0 ? { order } : {}) } as unknown as ShowQuestion);
    } else if (q.type === 'word' && hidden.length > 0) out.push({ ...rest, hidden } as unknown as ShowQuestion);
    else out.push({ ...rest } as unknown as ShowQuestion);
  }
  return out;
}

function validCorrect(correct: unknown, count: number): correct is number {
  return typeof correct === 'number' && Number.isInteger(correct) && correct >= 0 && correct < count;
}

/** A rating's stored scale and labels: the scale clamped, empty labels absent. */
function ratingFields(scale: unknown, low: unknown, high: unknown): Pick<ShowQuestion, 'scale' | 'low' | 'high'> {
  const l = cleanLabel(low);
  const h = cleanLabel(high);
  return { scale: clampScale(scale), ...(l ? { low: l } : {}), ...(h ? { high: h } : {}) };
}

/** What a rating is asked with: its scale and end labels. */
export interface RatingSpec {
  scale: number;
  low?: string;
  high?: string;
}

/** A new question, or the reason it cannot be one. */
export function makeQuestion(
  id: string,
  type: QuestionType,
  text: string,
  options: readonly string[] = [],
  allowChange = true,
  rating?: RatingSpec,
  /** Quiz only: the index of the correct option among the cleaned options. */
  correct?: number,
): { question: ShowQuestion } | { error: string } {
  if (!ID.test(id)) return { error: 'That question id cannot be used.' };
  const problem = questionProblem(type, text, options, correct);
  if (problem) return { error: problem };
  const clean = text.trim().slice(0, QUESTION_LIMITS.text);
  const policy = allowChange ? {} : { allowChange: false as const };
  if (type === 'rating') return { question: { id, type, text: clean, ...ratingFields(rating?.scale, rating?.low, rating?.high), ...policy } };
  if (type === 'quiz') return { question: { id, type, text: clean, options: cleanOptions(options), correct: correct!, ...policy } };
  if (type !== 'choice') return { question: { id, type, text: clean } };
  return { question: { id, type, text: clean, options: cleanOptions(options), ...policy } };
}

/**
 * Whether a question's words are locked (R8): while it is live, and once its result has an answer
 * or a vote, so the result always matches what was asked. A type this build does not know is
 * locked too: it is not this build's to change.
 */
export function questionLocked(question: ShowQuestion, state: { live: boolean; answers: number }): boolean {
  return state.live || state.answers > 0 || !isKnownType(question.type);
}

export function addQuestion(list: readonly ShowQuestion[], question: ShowQuestion): ShowQuestion[] {
  if (list.some((q) => q.id === question.id)) return [...list];
  return [...list, question];
}

/** Change the text, options or change policy of a question that is not locked. The type is not
 *  editable here or anywhere (R8): a changed type is a new question. */
export function editQuestion(
  list: readonly ShowQuestion[],
  id: string,
  patch: { text?: string; options?: readonly string[]; allowChange?: boolean; rating?: RatingSpec; correct?: number },
  locked: boolean,
): { list: ShowQuestion[] } | { error: string } {
  const at = list.findIndex((q) => q.id === id);
  if (at < 0) return { error: 'That question is no longer in the list.' };
  if (locked) return { error: 'This question is live or has answers, so its words stay as they were asked. Duplicate it to ask a changed version.' };
  const was = list[at];
  if (!isKnownType(was.type)) return { error: 'This question was made by a newer version of NoaCG.' };
  const rating = patch.rating ?? { scale: was.scale ?? RATING.default, low: was.low, high: was.high };
  const made = makeQuestion(was.id, was.type, patch.text ?? was.text, patch.options ?? was.options ?? [], patch.allowChange ?? was.allowChange !== false, rating, patch.correct ?? was.correct);
  if ('error' in made) return made;
  const next = [...list];
  // The policy and a rating's labels are written whole by `made`: switching changes back on, or
  // clearing a label, must not leave the old value. Changed words are a new quiz: not revealed.
  const { allowChange: _allowChange, low: _low, high: _high, revealed: _revealed, ...kept } = was;
  next[at] = { ...kept, ...made.question };
  return { list: next };
}

/** Hide a word of a Word question from its cue, or show it again (`key` is the word's `wordKey`).
 *  Hiding changes nothing that was asked or answered, so it is allowed while live and with answers. */
export function setWordHidden(list: readonly ShowQuestion[], id: string, key: string, hide: boolean): ShowQuestion[] {
  return list.map((q) => {
    if (q.id !== id || q.type !== 'word' || !key) return q;
    const now = new Set(q.hidden ?? []);
    if (hide === now.has(key)) return q;
    if (hide) now.add(key);
    else now.delete(key);
    const { hidden: _hidden, ...rest } = q;
    return now.size > 0 ? { ...rest, hidden: [...now] } : rest;
  });
}

/** Turn a Questions and answers' upvotes on or off. Nothing that was asked or answered changes, so it
 *  is allowed while live and with answers. */
export function setUpvotes(list: readonly ShowQuestion[], id: string, on: boolean): ShowQuestion[] {
  return list.map((q) => {
    if (q.id !== id || q.type !== 'qa' || (q.upvotes !== false) === on) return q;
    const { upvotes: _upvotes, ...rest } = q;
    return on ? rest : { ...rest, upvotes: false };
  });
}

/** Store the operator's order of a Questions and answers' approved questions. */
export function setQuestionOrder(list: readonly ShowQuestion[], id: string, order: readonly string[]): ShowQuestion[] {
  return list.map((q) => (q.id === id && q.type === 'qa' ? { ...q, order: [...order] } : q));
}

/** Move a question to `to` (clamped), for drag and for the keyboard's up and down. */
export function moveQuestion(list: readonly ShowQuestion[], id: string, to: number): ShowQuestion[] {
  return moveItem(list, list.findIndex((q) => q.id === id), to);
}

/** A copy under a NEW id, right after the original. It has no result yet, so it starts from zero
 *  (R11). */
export function duplicateQuestion(list: readonly ShowQuestion[], id: string, newId: string): ShowQuestion[] {
  const at = list.findIndex((q) => q.id === id);
  if (at < 0 || !ID.test(newId) || list.some((q) => q.id === newId)) return [...list];
  // The words hidden on the original were hidden from its answers, and a quiz's reveal was of its
  // count; an order names the original's messages. The copy has none of them yet.
  const { hidden: _hidden, revealed: _revealed, order: _order, ...was } = list[at];
  const copy: ShowQuestion = { ...was, id: newId, ...(was.options ? { options: [...was.options] } : {}) };
  const next = [...list];
  next.splice(at + 1, 0, copy);
  return next;
}

/** Remove a question from the list. Its result, answers and votes stay with the provider (R10). */
export function removeQuestion(list: readonly ShowQuestion[], id: string): ShowQuestion[] {
  return list.filter((q) => q.id !== id);
}
