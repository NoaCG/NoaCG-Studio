// PREPARING A MESSAGE: the one function both doors use (docs/work-specs/audience-flow/spec.md,
// "The workflow"). Messages ▸ "Prepare cue on <graphic>" and the cue editor's "Fill from… Paste a
// message / Pick a message" both end here, so a message cannot reach a cue by a second route.
//
// What it guarantees, by construction:
//  - A message goes only where it fits. A graphic is a destination when it has a body field
//    (titled Message, Question, Comment, Body, Text or Request), is not a vote board or a quiz
//    board (a Correct or Selected answer field), and neither
//    its body nor its name field is bound to live data. Nothing is chosen by elimination: with no
//    remembered choice the caller asks the operator, and with no compatible graphic it offers the
//    Q&A cards. The old fallback - the production's first graphic and its first text field - put
//    a viewer's question into a scoreboard (#1313).
//  - A prepared cue owns its values. Only the broadcast name and body are copied, by field title;
//    the candidate's Source and Reference never reach a field, and the card's own default Answer
//    and Source do not stay on it either (`companionResets`, #2334). The cue records `stagedFrom`, which
//    is what makes `setFieldBinding` refuse a later binding on those fields (model/shows.ts).
//  - One press, one cue. A second prepare of the same candidate while the first is saving does
//    nothing, a used candidate is refused unless "Prepare again" is asked for, and a refused save
//    marks nothing used.
//
// It reaches no command log and airs nothing: it writes a cue, and Take airs cues.

// Pure and Node-importable (production-page spec §5.2): the stores it writes through are handed
// in by the caller, so scripts/message-staging.test.mjs runs it against fakes.
import type { MessageReceipt, Show, ShowCue } from '../model/shows';
import { wordCloudFields } from '../model/wordCloud.ts';
import { VOTE_OPTIONS_TITLES, VOTE_QUESTION_TITLES } from '../model/voteFields.ts';
import { UPVOTES_TITLE } from '../model/questionRows.ts';
import { cueFieldsKey, RUNDOWN_CHANGED } from '../model/rundownHistory.ts';

export { wordCloudFields };

/** The field titles a message body may land in, and the ones its name may. */
export const BODY_TITLES = ['message', 'question', 'comment', 'body', 'text', 'request'] as const;
export const NAME_TITLES = ['name', 'author', 'from', 'sender', 'handle', 'asked by'] as const;

/** The Q&A cards offered when no graphic of the production can hold a message
 *  (src/templates/types/audience.ts). By catalog name, since that is what the operator reads. */
export const MESSAGE_CARDS = ['House Q&A', 'Sport Q&A', 'Glass Q&A', 'Clean Q&A'] as const;

type Field = { field: string; title?: string };

/** The LAST field whose title is one of `wanted`. Last, because imported artwork puts its own
 *  recipe fields after the designer's layers (ProductionAudienceWorkspace's `pollFieldMap`). */
export function lastTitled(fields: readonly Field[], wanted: readonly string[]): string | null {
  let found: string | null = null;
  for (const f of fields) {
    if (wanted.includes((f.title ?? '').trim().toLowerCase())) found = f.field;
  }
  return found;
}

/** The FIRST field whose title is one of `wanted`, which is how a message has always chosen. */
function firstTitled(fields: readonly Field[], wanted: readonly string[]): string | null {
  for (const f of fields) {
    if (wanted.includes((f.title ?? '').trim().toLowerCase())) return f.field;
  }
  return null;
}

/** The titles a vote board's question and options fields go by (control/interactionFit.ts lists
 *  them for `noacg inspect` and the agent skill). Kept in model/voteFields.ts, where a Join card
 *  with a Question field reads the same words (model/joinCues.ts). */
export { VOTE_QUESTION_TITLES, VOTE_OPTIONS_TITLES };

/** A vote board's question and options fields, or null when the graphic is not one. The vote's
 *  own mapping (`pollFieldMap`) is built on this, so "is a vote board" has one answer. */
export function voteBoardFields(fields: readonly Field[]): { question: string; options: string } | null {
  const question = lastTitled(fields, VOTE_QUESTION_TITLES);
  const options = lastTitled(fields, VOTE_OPTIONS_TITLES);
  return question && options ? { question, options } : null;
}

/** Where a message would land on this graphic: its body field and, if it has one, its name field.
 *  Null for a graphic with no body field and for a vote board (its Question is not a message). */
export function messageFields(fields: readonly Field[]): { body: string; name: string | null } | null {
  // A vote board's or a word cloud's Question is the question asked, not a message.
  if (voteBoardFields(fields) || wordCloudFields(fields)) return null;
  const body = firstTitled(fields, BODY_TITLES);
  if (!body) return null;
  return { body, name: firstTitled(fields, NAME_TITLES) };
}

/** Titles only a quiz board carries: positive evidence that its Question is a quiz question. */
export const QUIZ_EVIDENCE_TITLES = ['correct answer', 'selected answer'] as const;

/** A graphic with a Correct answer or Selected answer field: its Question is the quiz's. */
export function isQuizBoard(fields: readonly Field[]): boolean {
  return fields.some((f) => (QUIZ_EVIDENCE_TITLES as readonly string[]).includes((f.title ?? '').trim().toLowerCase()));
}

/**
 * Where a message would land on this POOL graphic, under the one rule Prepare and the cue editor's
 * Fill share: `messageFields`, minus quiz boards (an imported quiz's Question made it a message
 * destination by accident). The production's remembered message graphic keeps working whatever it
 * is, because that was the operator's own choice before this rule existed.
 */
export function destinationFields(
  show: Pick<Show, 'messageTarget'>,
  graphic: { id: string; template: { fields?: readonly Field[] } },
): { body: string; name: string | null } | null {
  const fields = graphic.template.fields ?? [];
  if (isQuizBoard(fields) && graphic.id !== show.messageTarget) return null;
  return messageFields(fields);
}

/** Whether a graphic's fields take messages: a design the Message picker may offer. */
export function takesMessages(fields: readonly Field[]): boolean {
  return !isQuizBoard(fields) && messageFields(fields) !== null;
}

export interface MessageDestination {
  graphicId: string;
  name: string;
  body: string;
  nameField: string | null;
}

/** The pool graphics a message may go to, in pool order. A graphic whose body or name field is
 *  bound is left out: that binding is a live route into what the operator approved. */
export function messageDestinations(show: Pick<Show, 'graphics' | 'bindings' | 'messageTarget'>): MessageDestination[] {
  const out: MessageDestination[] = [];
  for (const g of show.graphics) {
    const at = destinationFields(show, g);
    if (!at) continue;
    const bound = show.bindings?.[g.name] ?? {};
    if (bound[at.body] || (at.name && bound[at.name])) continue;
    out.push({ graphicId: g.id, name: g.name, body: at.body, nameField: at.name });
  }
  return out;
}

/** The remembered destination, while it is still one. Never a guess: null asks the operator. */
export function rememberedDestination(show: Pick<Show, 'graphics' | 'bindings' | 'messageTarget'>): MessageDestination | null {
  if (!show.messageTarget) return null;
  return messageDestinations(show).find((d) => d.graphicId === show.messageTarget) ?? null;
}

/** A graphic that would hold a message but cannot take one now, and why - so the cue editor can
 *  say it rather than hide the door. */
export function destinationRefusal(show: Pick<Show, 'graphics' | 'bindings' | 'messageTarget'>, graphicId: string): string | null {
  const g = show.graphics.find((x) => x.id === graphicId);
  if (!g) return 'This graphic was removed.';
  const at = destinationFields(show, g);
  if (!at) return `“${g.name}” has no message field.`;
  if (!messageDestinations(show).some((d) => d.graphicId === graphicId)) {
    return `“${g.name}” follows live data on its message or name, so a prepared message could change on air. Add a separate card for messages.`;
  }
  return null;
}

/** The candidate as staging needs it. An AudienceSubmission satisfies this; `air` is its
 *  `broadcastValues`, computed by the caller so there is one definition of what airs. */
export interface StageCandidate {
  id: string;
  usedAt: string | null;
  air: { author: string; body: string };
}

/** The cue values a message fills on a destination: its body, and its name where there is a name
 *  field. Nothing else - Source, Reference and the platform word are provenance, never content. */
export function messageValues(dest: Pick<MessageDestination, 'body' | 'nameField'>, air: { author: string; body: string }): Record<string, string> {
  const values: Record<string, string> = { [dest.body]: air.body };
  if (dest.nameField) values[dest.nameField] = air.author;
  return values;
}

/** Fields that belong to one message, not to the card: a Q&A card's Answer, any Source, and the
 *  Upvotes a Questions and answers' question carries (control/questionStaging.ts). A
 *  prepared message never inherits the card's own default for them (#2334): the catalog sample
 *  answer would air under a viewer's question. The Label is the card's and keeps its default. */
export const COMPANION_TITLES = ['answer', 'source', UPVOTES_TITLE] as const;

/** The companion fields a prepare empties on the cue it writes: each one still holding the card's
 *  default (or nothing yet, which renders the default), and not the message's own field. Upvotes always
 *  go: a count belongs to the question it was staged with, never to the next message. Another value
 *  the operator typed into this cue stays, and a field fed by live data or a collection is left to
 *  its source. */
export function companionResets(
  show: Pick<Show, 'graphics' | 'bindings' | 'cues'>,
  dest: Pick<MessageDestination, 'graphicId' | 'body' | 'nameField'>,
  cueId?: string,
): Record<string, string> {
  const g = show.graphics.find((x) => x.id === dest.graphicId);
  const cue = cueId ? show.cues?.find((c) => c.id === cueId) : undefined;
  if (!g || cue?.selection !== undefined) return {};
  const bound = show.bindings?.[g.name] ?? {};
  const out: Record<string, string> = {};
  for (const f of g.template.fields ?? []) {
    if (f.field === dest.body || f.field === dest.nameField || bound[f.field]) continue;
    if (!(COMPANION_TITLES as readonly string[]).includes((f.title ?? '').trim().toLowerCase())) continue;
    const now = cue?.values[f.field];
    if (now === undefined || now === (f.value ?? '') || (f.title ?? '').trim().toLowerCase() === UPVOTES_TITLE) out[f.field] = '';
  }
  return out;
}

/** A rundown label for a prepared message: its first forty characters. */
export function messageLabel(body: string): string {
  return body.length > 40 ? `${body.slice(0, 40)}…` : body;
}

export type StageResult =
  | { ok: true; cueId: string; label: string; graphic: string; warning?: string }
  | { ok: false; reason: 'pending' | 'used' | 'refused' | 'empty' | 'save'; message: string };

/** What staging needs from its surroundings: the real stores (model/shows.ts `addShowCue` and
 *  `updateShowCueChecked`, through model/keptWrite.ts), or a Node test's fakes. */
export interface StageDeps {
  addCue: (
    showId: string,
    sourceId: string,
    seed: { label: string; values: Record<string, string>; stagedFrom: MessageReceipt },
  ) => { shows: Show[]; cueId: string | null; error: string | null };
  /** `expected`, given for a sample cue, is the cue's text (rundownHistory `cueFieldsKey`) the write
   *  must still find on the record it writes, or it is refused with RUNDOWN_CHANGED. */
  updateCue: (
    showId: string,
    cueId: ShowCue['id'],
    patch: { values: Record<string, string>; stagedFrom: MessageReceipt; label?: string },
    expected?: string,
  ) => { shows: Show[]; error: string | null };
  /** The cue as the production holds it now, not as the press read it. */
  storedCue: (showId: string, cueId: string) => ShowCue | undefined;
  /** Resolves to a failure message, or null once the write is durable. */
  commit: () => Promise<string | null>;
  /** A team production's save to the server, for the cue editor's Fill: null when the production
   *  is not a team's, else a promise of a failure message, or null once the server confirmed it
   *  (backend/teamProductions.ts `flushTeamProduction`, which gives up after a wait). */
  teamSave?: (showId: string) => Promise<string | null> | null;
  /** Mark the candidate used, after the cue has landed. */
  markUsed: (candidateId: string, at: string) => Promise<void>;
  setShows: (shows: Show[]) => void;
  now: () => string;
}

/** Whether the cue is still exactly the one the press read: every key, not only its text. */
function sameCue(now: ShowCue | undefined, read: ShowCue): boolean {
  if (!now) return false;
  const a = now as unknown as Record<string, unknown>;
  const b = read as unknown as Record<string, unknown>;
  const key = (v: unknown) => JSON.stringify(v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => key(a[k]) === key(b[k]));
}

/** Candidates being prepared right now, across both doors, so a double press makes one cue. */
const pending = new Set<string>();
/** Candidates whose cue landed but whose "used" mark did not: this page still treats them as used,
 *  so a retry cannot make a second cue unless "Prepare again" asks for one. */
const stagedUnmarked = new Set<string>();

/**
 * Prepare `candidate` on `graphicId`: a new cue at the end of the rundown, or, given `cueId`, the
 * cue the operator is editing (the cue editor's Fill), which keeps its name. With `sample`, `cueId`
 * is the sample cue a pick brought in: it is filled and renamed only while it is still untouched
 * on the record written, since another tab or a teammate may have edited it after the pick read it
 * (#2996). Otherwise the message gets a new cue and their cue stays theirs. On a team production
 * the sample is never filled: the message gets a new cue (#3124). `again` is the deliberate
 * second cue.
 */
export async function stageMessage(
  show: Show,
  candidate: StageCandidate,
  target: { graphicId: string; cueId?: string; again?: boolean; sample?: boolean },
  deps: Omit<StageDeps, 'now'> & Partial<Pick<StageDeps, 'now'>>,
): Promise<StageResult> {
  const d: StageDeps = { now: () => new Date().toISOString(), ...deps };
  if (pending.has(candidate.id)) return { ok: false, reason: 'pending', message: 'Already preparing this message.' };
  if ((candidate.usedAt || stagedUnmarked.has(candidate.id)) && !target.again) {
    return { ok: false, reason: 'used', message: 'This message is already in a cue. Choose Prepare again for a second one.' };
  }
  const dest = messageDestinations(show).find((x) => x.graphicId === target.graphicId);
  if (!dest) return { ok: false, reason: 'refused', message: destinationRefusal(show, target.graphicId) ?? 'Not a destination.' };
  if (!candidate.air.body) return { ok: false, reason: 'empty', message: 'This message has no text to put on air.' };
  if (target.cueId && !show.cues?.some((c) => c.id === target.cueId && c.sourceId === target.graphicId)) {
    return { ok: false, reason: 'refused', message: 'This cue was removed.' };
  }

  pending.add(candidate.id);
  try {
    const at = d.now();
    const message = messageValues(dest, candidate.air);
    // The receipt names the message's own fields only: those are what a later binding may not take.
    const stagedFrom: MessageReceipt = { candidateId: candidate.id, fields: Object.keys(message), at };
    const label = messageLabel(candidate.air.body);
    // A team production's save merges with no compare, and a teammate's edit of the same cue wins
    // that merge whole (model/teamShowMerge.ts `mergeItems`). The fill would then land on no cue
    // after the message was marked used (#3124), so there the message always takes a new cue.
    const sample = target.sample && !show.teamId ? target.cueId : undefined;
    const sampleCue = sample ? show.cues?.find((c) => c.id === sample) : undefined;
    const write = (cueId: string | undefined, expected?: string) => {
      const values = { ...companionResets(show, dest, cueId), ...message };
      return cueId
        ? { ...d.updateCue(show.id, cueId, { values, stagedFrom, ...(sample ? { label } : {}) }, expected), cueId }
        : d.addCue(show.id, dest.graphicId, { label, values, stagedFrom });
    };
    const save = async (made: { shows: Show[]; cueId: string | null; error: string | null }) => {
      d.setShows(made.shows);
      return made.error ?? (made.cueId ? await d.commit() : 'the cue could not be written.');
    };
    let made: { shows: Show[]; cueId: string | null; error: string | null };
    let failure: string | null;
    if (sample && sampleCue && sameCue(d.storedCue(show.id, sample), sampleCue)) {
      // Checked again where it is written: refused when its text (label, note, values) moved, then
      // it is a new cue. A non-text edit only the stored record has yet is not seen there.
      made = write(sample, cueFieldsKey(sampleCue));
      failure = made.error === RUNDOWN_CHANGED ? RUNDOWN_CHANGED : await save(made);
      // The refusal a commit reports may be another write's: the sample holding this receipt landed.
      const landed = d.storedCue(show.id, sample)?.stagedFrom;
      if (failure === RUNDOWN_CHANGED && landed?.candidateId === candidate.id && landed.at === at) failure = null;
      else if (failure === RUNDOWN_CHANGED) failure = await save((made = write(undefined)));
    } else {
      made = write(target.sample ? undefined : target.cueId);
      failure = await save(made);
    }
    const cueId = made.cueId;
    if (failure || !cueId) {
      return { ok: false, reason: 'save', message: `No cue was prepared on “${dest.name}”: ${failure}` };
    }
    // The cue editor's Fill on a team production (#3176): the team save takes no compare, and a
    // teammate's edit of this cue that reaches the server first wins the merge whole, so the
    // message would be on no cue. It is used only once the server confirmed the save and the
    // stored cue still carries this receipt; an unconfirmed save counts as not landed.
    const filling = target.cueId && !target.sample ? d.teamSave?.(show.id) : null;
    if (filling) {
      const named = `“${show.cues?.find((c) => c.id === cueId)?.label ?? dest.name}”`;
      const unsaved = await filling;
      if (unsaved) {
        return { ok: false, reason: 'save', message: `The team has not confirmed the fill of ${named}, so the message is still unused: ${unsaved}` };
      }
      const held = d.storedCue(show.id, cueId)?.stagedFrom;
      if (held?.candidateId !== candidate.id || held.at !== at) {
        return { ok: false, reason: 'save', message: `A teammate changed ${named} first, so the message is not in it and is still unused.` };
      }
    }
    try {
      await d.markUsed(candidate.id, at);
      stagedUnmarked.delete(candidate.id);
    } catch (err) {
      // The cue is there and is the result; only the inbox's record of it failed.
      stagedUnmarked.add(candidate.id);
      return { ok: true, cueId, label, graphic: dest.name, warning: `The message could not be marked as used: ${(err as Error).message}` };
    }
    return { ok: true, cueId, label, graphic: dest.name };
  } finally {
    pending.delete(candidate.id);
  }
}
