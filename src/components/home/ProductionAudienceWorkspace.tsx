import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addGraphicToShow,
  addMessageSource,
  addShowCue,
  removeMessageSource,
  setShowSourcePaused,
  setShowMessageTarget,
  setShowPollLiveFigures,
  loadShows,
  seedValues,
  setShowJoinPage,
  relinkShowJoinCues,
  stageShowJoin,
  setShowQuestions,
  showQuestions,
  stageShowResult,
  setShowWordHidden,
  emptyMessageCues,
  rewordQuestionRows,
  setShowQuizRevealed,
  updateShowCueChecked,
  type SheetShowSource,
  type Show,
  type YouTubeShowSource,
} from '../../model/shows';
import { keptWrite, keptWrites } from '../../model/keptWrite';
import { loadGraphics } from '../../model/library';
import { freeName } from '../../model/poolIdentity';
import { practised } from '../../model/practicePage';
import {
  AUDIENCE_LIMITS,
  addInChunks,
  broadcastValues,
  type AudienceBackend,
  type AudienceRound,
  type AudienceSubmission,
  type AudienceTally,
  type ObservableAudience,
  openRoundOf,
  isNickname,
  type RoundTarget,
  type SubmitResult,
} from '../../audience/audienceTypes';
import { revealedAnswers } from '../../model/leaderboard';
import { leaderboardFollower, leaderboardGraphics, readPoints, restageLeaderboards, stageLeaderboard } from '../../control/leaderboardStaging';
import {
  JOIN_POLL,
  waitingPace,
  mountJoinSurface,
  type JoinSurfaceClient,
  type JoinSurfaceHandle,
} from '../../audience/joinSurface';
import { createSupabaseAudience } from '../../audience/audienceData';
import { votesCsv, votesFileName } from '../../audience/voteExport';
import { joinPageBrand, lookLogoDataUrl } from '../../audience/audienceBrand';
import { qrPng, qrSvg } from '../../audience/joinQr';
import { JOIN_PAGE_LIMITS, JOIN_WAITING_DEFAULT } from '../../audience/audienceTypes';
import { publishJoinLogo } from '../../control/joinLogo';
import { syncJoinPage } from '../../control/joinPageSync';
import { useMessagesBackend } from './useAudienceInbox';
import OpenAnswers from './OpenAnswers';
import AudienceQuestions from './AudienceQuestions';
import { stillHidden, type Prepares } from '../../control/hiddenQuestions';
import { movedOrder, rankQuestions } from '../../model/questionOrder';
import { approvedAnswers, clearedQuestions, stageAnswerStrip, stageAnswerWall, staleStrips, staleWalls, stepAnswer, wallRewrite, stripAnswerId, stripDestinationOf, wallDestinationOf, wallRoundOf } from '../../control/answerStaging';
import { boardDestinationOf, boardIds, stageQuestionBoard } from '../../control/questionStaging';
import { rowIds } from '../../model/questionRows';
import { teamShowIds } from '../../model/teamShows';
import { flushTeamProduction } from '../../backend/teamProductions';
import { rehearsalPageUrl } from '../../audience/localAudience';
import { useAuthState } from '../auth/useAuthState';
import SignInPrompt from '../auth/SignInPrompt';
import { joinPageUrl } from '../../control/hostedControl';
import { copyLink } from './copyLink';
import { useDeferredEdits } from './useDeferredEdits';
import { PREVIEW_REFUSAL, QuestionComposer, QuestionList, type ComposerPhone, type QuestionRowState } from './InteractionQuestions';
import {
  addQuestion,
  duplicateQuestion,
  editQuestion,
  isKnownType,
  isVoteType,
  makeQuestion,
  moveQuestion,
  questionLocked,
  removeQuestion,
  setQuestionOrder,
  setUpvotes,
  toLive,
  voteOptions,
  type RatingSpec,
  type QuestionType,
  type ShowQuestion,
} from '../../model/questions';
import { countWordTallies, type WordCount, type WordTally } from '../../model/wordCloud';
import { stageWords, wordDestinationOf } from '../../control/wordStaging';
import { catalogLeftover, copySeededCue, joinPress, linkedCopy, pickerItems, savedCopyPlan, type PickerGroup, type PickerItem, type PickerKind, type SavedDesign, type VoteFit } from '../../control/audiencePickers';
import { joinCardOf, joinCuesWithName, joinQuestionField } from '../../model/joinCues';
import {
  chatIntakeFor,
  chatPlatformWord,
  chatReadElsewhere,
  claimChatRead,
  releaseChatRead,
  setYouTubeKey,
  spendYouTube,
  youtubeKey,
  type ChatSourceState,
  type ChatSubmit,
} from '../../audience/chatIntake';
import { normalizeTwitchChannel } from '../../audience/twitchChat';
import { MIN_POLL_MS, normalizeYouTubeVideoId, quotaLine, spentToday } from '../../audience/youtubeChat';
import { fetchComments } from '../../audience/youtubeComments';
import { MESSAGE_SHEET_STARTER, messageSheetId } from '../../audience/sheetMessages';
import { parseSheetLink } from '../../control/sheetSource';
import { uuid } from '../../model/id';
import {
  drawsScores,
  pollFieldMap,
  rememberedResultTarget,
  resultDestinationOf,
  roundsToFinalise,
  stageResults,
  voteKind,
  type ResultOutcome,
} from '../../control/resultStaging';
import LibMenu from './LibMenu';
import {
  destinationRefusal,
  messageDestinations,
  destinationFields,
  rememberedDestination,
  stageMessage,
  type StageResult,
} from '../../control/messageStaging';

/**
 * The production's AUDIENCE workspace (route `#/production/<id>/audience`, the third tab of the
 * playout dashboard — docs/INTERACTIVE_PLAYOUT_PLAN.md Phase 5).
 *
 * WHAT IT IS: the moderation surface. Viewers send questions and comments; the operator reads
 * them, edits a BROADCAST version without touching what was actually sent, approves or rejects,
 * shortlists, and — the only exit — turns one into an ordinary cue on the rundown.
 *
 * **Nothing here airs anything.** Send to rundown creates a `ShowCue` and stops; the cue is
 * previewed and taken with the same verbs as every other cue. That is enforced by construction
 * rather than by discipline: the audience backend interface has no method that reaches the
 * command log, so there is no path from a viewer's text to Program that does not pass through
 * an operator pressing Take.
 *
 * WHICH PROVIDER IT RUNS ON is decided by one fact: a PUBLISHED production on a build with a
 * backend moderates its real audience through the Supabase provider (the operator's own control
 * slug is the capability); anything else — unpublished, offline build, the e2e suite — runs the
 * in-memory rehearsal provider with its simulator. The surface itself is identical either way,
 * which is what the seam was built for; the one visible difference is that the "simulate
 * arrivals" button exists only where simulating is meaningful.
 */
/** The candidate list, kept fresh off the provider's change signal while `enabled` (a closed
 *  menu reads nothing, so a published production is not polled for a list nobody sees). */
function useCandidates(backend: ObservableAudience, enabled: boolean): AudienceSubmission[] {
  const [rows, setRows] = useState<AudienceSubmission[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    // `list()` holds messages only: a Word question's words never come back from it (W9).
    const refresh = () =>
      void backend.list().then(
        (list) => {
          if (alive) setRows(list);
        },
        () => {},
      );
    refresh();
    const off = backend.onChange(refresh);
    return () => {
      alive = false;
      off();
    };
  }, [backend, enabled]);
  return rows;
}

/**
 * Add one of the catalog's designs when the operator picks it in a picker: a Q&A card (by its
 * catalog name, which is what the Message picker lists), a live vote board, a word cloud or the
 * Join card (by catalog id). It arrives with its one seeded cue (addGraphicToShow), which the pick
 * then fills, so one press makes one graphic and one cue. Nothing airs.
 */
async function addCatalogDesign(show: Show, idOrName: string): Promise<{ shows: Show[] | null; graphicId: string | null; cueId: string | null; error: string | null }> {
  const [{ variantById, variantsFor }, { buildDraftTemplate, initialDraft, mergeDraft }] = await Promise.all([
    import('../../templates/catalog'),
    import('../wizard/draft'),
  ]);
  const variant = variantById(idOrName) ?? variantsFor('audience').find((v) => v.name === idOrName);
  if (!variant) return { shows: null, graphicId: null, cueId: null, error: 'That graphic is not in this build.' };
  // A pick of this built-in that failed after the graphic landed left it with its sample cue
  // (#2683): picked again, that graphic and cue are filled rather than a second pair added.
  const shows0 = loadShows();
  const left = catalogLeftover(shows0.find((x) => x.id === show.id) ?? show, variant.id, seedValues);
  if (left) return { shows: shows0, ...left, error: null };
  const built = buildDraftTemplate(variant, mergeDraft(initialDraft(), { variantId: variant.id, lines: variant.suggestedLines.map((l) => ({ ...l })) }));
  // A free name, on the production as stored: a same-named graphic already in the pool (one that
  // lost its result fields, or the production's own design beside the built-ins, D6) would
  // otherwise be REPLACED by this one, artwork and all.
  const stored = shows0.find((x) => x.id === show.id) ?? show;
  const name = freeName(stored.graphics.map((g) => g.name), built.name);
  const template = name === built.name ? built : { ...built, name };
  const { shows, kept } = keptWrite(() => addGraphicToShow(show.id, template, { pick: { catalog: variant.id } }));
  const failure = await kept;
  if (failure) return { shows, graphicId: null, cueId: null, error: failure };
  const after = shows.find((x) => x.id === show.id);
  const before = new Set(stored.graphics.map((g) => g.id));
  const graphic = after?.graphics.find((g) => !before.has(g.id)) ?? null;
  return { shows, graphicId: graphic?.id ?? null, cueId: graphic?.pickSeed?.cue ?? null, error: graphic ? null : 'The graphic was not added.' };
}

/** A result cue's name in the rundown (tests and older cues know it by its prefix). */
const resultLabel = (question: string) => `Vote — ${question.slice(0, 32)}`;

/** What a question's results are (D6): a quiz's by its type, a rating's from the options it goes
 *  live with (the same test the write, the follow, phones and chat make on the round), and how many
 *  options a board needs rows for. */
const voteFitOf = (q: ShowQuestion): VoteFit => {
  const options = voteOptions(q);
  return { kind: voteKind(q.type, options), options: options.length };
};
/** A word cloud cue's name in the rundown. */
const wordCloudLabel = (question: string) => `Words: ${question.slice(0, 32)}`;
/** The name an Open question's lower-third cue is added under (control/answerStaging.ts). */
const answerLabel = (question: string) => `Answer: ${question.slice(0, 32)}`;
/** The names a Questions and answers' two cues are added under (control/questionStaging.ts). */
const questionLabel = (question: string) => `Question: ${question.slice(0, 32)}`;
const topQuestionsLabel = (question: string) => `Top questions: ${question.slice(0, 32)}`;
/** The name an Open question's answer wall cue is added under. */
const wallLabel = (question: string) => `Answers: ${question.slice(0, 32)}`;

/**
 * Bring a SAVED design into the production for a picker (svg-template-library D6): its copy in
 * the pool when there is one (reused by identity, control/audiencePickers.ts `savedCopyPlan`),
 * else a new copy under a free name, linked back to the library record. The cue the pick fills is
 * the copy's one seeded cue, so one pick makes one cue, and a retry after a failed save fills the
 * cue the first try left rather than adding a second. Nothing airs.
 */
async function addSavedDesign(show: Show, savedId: string): Promise<{ shows: Show[] | null; graphicId: string | null; cueId: string | null; error: string | null }> {
  const doc = loadGraphics().find((g) => g.id === savedId);
  if (!doc) return { shows: null, graphicId: null, cueId: null, error: 'That saved design is no longer in your library.' };
  // Planned on the production as stored, so a graphic another tab added meanwhile is never
  // replaced by name.
  let shows: Show[] = loadShows();
  const plan = savedCopyPlan(shows.find((x) => x.id === show.id) ?? show, doc);
  if ('name' in plan) {
    const added = keptWrite(() => addGraphicToShow(show.id, plan.name === doc.template.name ? doc.template : { ...doc.template, name: plan.name }, { graphicId: doc.id, pick: {} }));
    shows = added.shows;
    const failure = await added.kept;
    if (failure) return { shows, graphicId: null, cueId: null, error: failure };
  }
  const after = shows.find((x) => x.id === show.id);
  const copy = after ? linkedCopy(after, doc.id) : null;
  const graphic = after?.graphics.find((g) => g.id === copy) ?? null;
  if (!after || !graphic) return { shows, graphicId: null, cueId: null, error: 'The design was not added.' };
  return { shows, graphicId: graphic.id, cueId: copySeededCue(after, graphic.id, seedValues) ?? null, error: null };
}

/** Where a pick came from: a production graphic, a saved design or a built-in. */
type PickOn = { graphicId?: string; saved?: string; board?: string };
const pickOn = (item: PickerItem): PickOn =>
  item.group === 'production' ? { graphicId: item.id } : item.group === 'saved' ? { saved: item.id } : { board: item.id };

/** A pick of a saved design or a built-in brings it into the production first: the graphic it
 *  became and the seeded cue the pick fills. A production graphic that is a saved design's copy
 *  is picked with its still untouched seeded cue too: a pick whose staging failed after the copy
 *  landed leaves that cue, and the retry (now listed under the production) fills it rather than
 *  adding a second cue beside it. Null for any other production graphic: as before. */
async function bringIn(show: Show, on: PickOn) {
  if (on.saved) return addSavedDesign(show, on.saved);
  if (on.board) return addCatalogDesign(show, on.board);
  if (!on.graphicId) return null;
  const shows = loadShows();
  const cueId = copySeededCue(shows.find((x) => x.id === show.id) ?? show, on.graphicId, seedValues);
  return cueId === undefined ? null : { shows, graphicId: on.graphicId, cueId, error: null };
}

/** The same, read on the production as stored. */
const storedSeededCue = (show: Show, graphicId: string | null | undefined) =>
  copySeededCue(loadShows().find((x) => x.id === show.id) ?? show, graphicId, seedValues) ?? null;

/** Each picker's words: the production group's heading, what it says when the production has no
 *  design, and the built-in group's heading. */
const PICKER_WORDS: Record<PickerKind, { here: string; empty: string; builtIn: string; prefix: string; builtInTestid: string }> = {
  results: { here: 'Results on:', empty: 'No graphic here can show results.', builtIn: 'Add a vote board:', prefix: 'result', builtInTestid: 'result-choose-board' },
  message: { here: 'Prepare on:', empty: 'No graphic here can show a message.', builtIn: 'Add a card for it:', prefix: 'audience', builtInTestid: 'audience-choose-card' },
  words: { here: 'Word cloud on:', empty: 'No graphic here can show words.', builtIn: 'Add a word cloud:', prefix: 'word', builtInTestid: 'word-choose-board' },
  join: { here: 'Join card on:', empty: 'No Join card here yet.', builtIn: 'Add a Join card:', prefix: 'join', builtInTestid: 'join-choose-board' },
  wall: { here: 'Answer wall on:', empty: 'No answer wall here yet.', builtIn: 'Add an answer wall:', prefix: 'wall', builtInTestid: 'wall-choose-board' },
  question: { here: 'Question on:', empty: 'No graphic here shows a question with its upvotes.', builtIn: 'Add a lower third:', prefix: 'question', builtInTestid: 'question-choose-board' },
  questions: { here: 'Top questions on:', empty: 'No top questions board here yet.', builtIn: 'Add a board:', prefix: 'questions', builtInTestid: 'questions-choose-board' },
  leaderboard: { here: 'Leaderboard on:', empty: 'No leaderboard here yet.', builtIn: 'Add a leaderboard:', prefix: 'leaderboard', builtInTestid: 'leaderboard-choose-board' },
};
const GROUP_ORDER: PickerGroup[] = ['production', 'saved', 'built-in'];

/**
 * THE AUDIENCE PICKER (svg-template-library D6, AC-10): the production's designs, then the
 * user's saved designs, then the built-ins, as plain buttons in tab order. Each group is a named
 * group and each button's accessible name says what it does, the design and where it comes from
 * (`pickerItems` keeps them distinct). Nothing airs: a pick stages a cue.
 */
function DesignPicker({ kind, items, busy, onPick, onCancel }: { kind: PickerKind; items: PickerItem[]; busy: boolean; onPick: (on: PickOn) => void; onCancel: () => void }) {
  const words = PICKER_WORDS[kind];
  const heading: Record<PickerGroup, string> = { production: words.here, saved: 'Add a saved design:', 'built-in': words.builtIn };
  const testid: Record<PickerGroup, string> = { production: `${words.prefix}-choose-graphic`, saved: `${words.prefix}-choose-saved`, 'built-in': words.builtInTestid };
  const here = items.some((i) => i.group === 'production');
  return (
    <div className="pd-aud-choose" role="group" aria-label={words.here.replace(/:$/, '')} data-testid={`${words.prefix}-choose`}>
      {!here && (
        <span className="hint" data-testid={`${words.prefix}-no-destination`}>
          {words.empty}
        </span>
      )}
      {GROUP_ORDER.map((group) => {
        const list = items.filter((i) => i.group === group);
        if (!list.length) return null;
        return (
          <div key={group} className="pd-aud-choose-group" role="group" aria-label={heading[group].replace(/:$/, '')} data-testid={`${words.prefix}-group-${group}`}>
            <span className="hint">{heading[group]}</span>
            {list.map((item) => (
              <button key={item.id} type="button" disabled={busy} aria-label={item.label} onClick={() => onPick(pickOn(item))} data-testid={testid[group]}>
                {item.name}
                {item.noScores && (
                  <span className="pd-aud-noscores" data-testid="result-no-scores">
                    No scores
                  </span>
                )}
              </button>
            ))}
          </div>
        );
      })}
      <button type="button" onClick={onCancel} data-testid={`${words.prefix}-choose-cancel`}>
        Cancel
      </button>
    </div>
  );
}

/** Whether a remembered results graphic draws no counts (#3426), marked as the picker marks it. */
function noScoresOn(show: Show, on: { graphicId: string } | null): boolean {
  return !!on && drawsScores(show.graphics.find((g) => g.id === on.graphicId)?.template.html) === false;
}

/** A stable number per Blob, so a replaced Blob logo of the same size still reads as a change. */
const blobIds = new WeakMap<Blob, number>();
let nextBlobId = 0;
function blobId(blob: Blob): number {
  let id = blobIds.get(blob);
  if (id === undefined) blobIds.set(blob, (id = ++nextBlobId));
  return id;
}

/** Whether a stored cue is filled from one of these messages. */
const cueHolds = (showId: string, messageIds: ReadonlySet<string>) =>
  (loadShows().find((x) => x.id === showId)?.cues ?? []).some((c) => c.stagedFrom && [c.stagedFrom.candidateId, ...rowIds(c)].some((id) => messageIds.has(id)));

/** Save a file the browser made. */
function saveFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A production a team holds: its writes are merged with the teammate's, never compared. */
const teamOwned = (showId: string) => teamShowIds().has(showId) || Boolean(loadShows().find((x) => x.id === showId)?.teamId);

/** The stores staging writes through, and how a staged candidate is marked used. */
function stagingDeps(backend: AudienceBackend, setShows: (shows: Show[]) => void) {
  const { write, commit } = keptWrites();
  return {
    addCue: (...cue: Parameters<typeof addShowCue>) => write(() => addShowCue(...cue)),
    // A team production's write takes no expected text: the team merge keeps a teammate's edit of
    // the same cue over this one (model/teamShowMerge.ts `mergeItems`), and a cue-draft proof there
    // would lay the message over their cue without its receipt.
    updateCue: (showId: string, cueId: string, patch: Parameters<typeof updateShowCueChecked>[2], expected?: string) =>
      write(() => updateShowCueChecked(showId, cueId, patch, teamOwned(showId) ? undefined : expected)),
    storedCue: (showId: string, cueId: string) => loadShows().find((x) => x.id === showId)?.cues?.find((c) => c.id === cueId),
    commit,
    setShows,
    markUsed: (id: string, at: string) => backend.update(id, { status: 'approved', usedAt: at }),
  };
}

/** The stores a result, a word cloud, an answer or a leaderboard is staged through. */
function resultDeps(setShows: (shows: Show[]) => void) {
  const { write, commit } = keptWrites();
  return {
    stage: (...cue: Parameters<typeof stageShowResult>) => write(() => stageShowResult(...cue)),
    commit,
    setShows,
    reread: loadShows,
  };
}

/** The ✓ said once a message is in a cue: it names the cue and that Take is still needed. */
function preparedNote(result: Extract<StageResult, { ok: true }>): string {
  const ready = `✓ Cue “${result.label}” is ready on ${result.graphic}. It airs when you Take it.`;
  return result.warning ? `${ready} ${result.warning}` : ready;
}

/**
 * THE CUE EDITOR'S DOOR (data-sources C0): "Fill from…" on a message body field. Paste a message
 * or pick one from the inbox; it goes through the same `stageMessage` as Messages' Prepare, into
 * THIS cue, whose graphic is the destination. Nothing needs the audience to be open, published or
 * signed in. A pasted message is also kept in the inbox, as the candidate it came from.
 */
export function CueMessageFill({
  show,
  setShows,
  cueId,
  graphicId,
  beforeFill,
}: {
  show: Show;
  setShows: (shows: Show[]) => void;
  cueId: string;
  graphicId: string;
  /** Lets the editor save a pending draft first, so the fill is not overwritten by it. */
  beforeFill?: () => Promise<unknown>;
}) {
  const { backend } = useMessagesBackend(show);
  const [open, setOpen] = useState(false);
  const rows = useCandidates(backend, open);
  const [name, setName] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const refusal = destinationRefusal(show, graphicId);
  // A nickname airs only on the quiz leaderboard, never as a message (AC-8).
  const unused = rows.filter((r) => !r.usedAt && r.status !== 'rejected' && !isNickname(r));

  const fill = async (row: AudienceSubmission | null) => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      // A draft the editor could not save would be written back over the message later.
      if ((await beforeFill?.()) === false) return setNote('Your edits to this cue are not saved yet. Fill again once they are.');
      let candidate = row;
      if (!candidate) {
        if (!body.trim()) return;
        const [added] = await backend.addCandidates([{ author: name, body, source: 'Pasted' }]);
        if (!added) return setNote('The message was not kept. Try again.');
        // Kept now: a retry picks it from the list rather than pasting a second copy.
        setName('');
        setBody('');
        candidate = added;
      }
      const result = await stageMessage(
        show,
        { id: candidate.id, usedAt: candidate.usedAt, air: broadcastValues(candidate) },
        { graphicId, cueId },
        // Used only once the team confirmed the fill landed on this cue (#3176).
        { ...stagingDeps(backend, setShows), teamSave: (id: string) => (teamOwned(id) ? flushTeamProduction(id) : null) },
      );
      if (!result.ok) return setNote(result.message);
      setOpen(false);
    } catch (err) {
      setNote(`The message was not kept: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="lib-menu-host pd-fill-from">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="cue-fill-from">
        Fill from…
      </button>
      <LibMenu open={open} onClose={() => setOpen(false)} testid="cue-fill-menu" role="dialog">
        {refusal ? (
          <p className="hint" data-testid="cue-fill-refused">{refusal}</p>
        ) : (
          <>
            <p className="hint">Paste a message</p>
            <input value={name} maxLength={AUDIENCE_LIMITS.author} placeholder="Name (optional)" aria-label="Name" onChange={(e) => setName(e.target.value)} data-testid="cue-fill-name" />
            <textarea value={body} maxLength={AUDIENCE_LIMITS.body} rows={3} placeholder="Message" aria-label="Message" onChange={(e) => setBody(e.target.value)} data-testid="cue-fill-body" />
            <button type="button" disabled={busy || !body.trim()} onClick={() => void fill(null)} data-testid="cue-fill-paste">
              Fill this cue
            </button>
            <p className="hint">Pick a message</p>
            {unused.length === 0 ? (
              <p className="hint" data-testid="cue-fill-none">No unused messages in Interaction.</p>
            ) : (
              unused.map((r) => {
                const air = broadcastValues(r);
                return (
                  <button type="button" key={r.id} disabled={busy} onClick={() => void fill(r)} data-testid="cue-fill-pick">
                    {air.author}: {air.body}
                    {/* Where it came from, small: provenance never fills the cue. */}
                    {r.source && <span className="hint pd-aud-prov"> {r.source}</span>}
                  </button>
                );
              })
            )}
          </>
        )}
        {note && <p className="hint status-bad" data-testid="cue-fill-note">{note}</p>}
      </LibMenu>
    </span>
  );
}

/** Whether a field of this pool graphic is where a message goes, so the cue editor offers Fill. */
export function isMessageBodyField(show: Pick<Show, 'graphics' | 'messageTarget'>, graphicId: string, fieldId: string): boolean {
  const g = show.graphics.find((x) => x.id === graphicId);
  return Boolean(g && destinationFields(show, g)?.body === fieldId);
}

/** A message source the operator connects here, as the add form names it. */
type SourcePick = 'twitch' | 'youtube-comments' | 'youtube-chat' | 'sheet';

/**
 * THE PRODUCTION'S YOUTUBE CHAT, kept running while the page is open (data-sources C3): its lines
 * go through the production's operator door, and a live-chat source remembered with the production
 * reconnects on reload when this browser has the key (in memory, or remembered). Without the key
 * it waits, and Messages asks for it. Called once by the production page, so a reload on Playout
 * reconnects too.
 */
export function useMessageSources(show: Pick<Show, 'id' | 'sources'> | null, backend: ObservableAudience | null): void {
  const showId = show?.id ?? null;
  const intake = useMemo(() => (showId ? chatIntakeFor(showId) : null), [showId]);
  useEffect(() => {
    if (!intake || !backend) return;
    intake.setAdd((items) => backend.addCandidates(items));
    // Chat votes (interaction spec, "Chat votes"): counted while this production page is open.
    const chatVotes = backend.chatVotes?.bind(backend);
    intake.setVotes(chatVotes ? { live: async () => openRoundOf(await backend.rounds()), send: chatVotes } : null);
  }, [intake, backend]);
  const plan = JSON.stringify(
    (show?.sources ?? []).flatMap((s) => (s.kind === 'youtube' && s.config.mode === 'chat' ? [[s.id, s.config.videoId, Boolean(s.paused)]] : [])),
  );
  useEffect(() => {
    if (!intake) return;
    const chats = JSON.parse(plan) as [string, string, boolean][];
    const wanted = new Set(chats.map(([id]) => id));
    const settle = () => {
      // A source removed here or in another tab stops reading at once.
      for (const running of intake.sources()) {
        if (running.sourceId && !wanted.has(running.sourceId)) {
          intake.remove(running.id);
          releaseChatRead(running.sourceId);
        }
      }
      const key = youtubeKey();
      for (const [sourceId, videoId, paused] of chats) {
        const running = intake.forSource(sourceId);
        if (paused) {
          if (running && !running.paused) intake.setPaused(running.id, true);
          continue;
        }
        // One tab reads: the one with a key that holds the claim.
        if ((!running && !key) || !claimChatRead(sourceId)) {
          if (running) intake.remove(running.id);
          continue;
        }
        if (!running) intake.add({ platform: 'youtube', videoId, apiKey: key!, sourceId });
        else if (running.paused) intake.setPaused(running.id, false);
      }
    };
    settle();
    const every = setInterval(settle, MIN_POLL_MS);
    const leave = () => releaseChatRead();
    window.addEventListener('pagehide', leave);
    return () => {
      clearInterval(every);
      window.removeEventListener('pagehide', leave);
    };
  }, [intake, plan]);
  // Leaving the production stops its chats here: nothing would keep this tab's claim honest, and
  // another tab with the key takes over within the claim's 15 s.
  useEffect(() => {
    if (!intake) return;
    // Chat counts and files only while this production is open here (C11): a Twitch channel stays
    // connected across a trip to Home, but collects nothing until the production is back.
    intake.setCollecting(true);
    return () => {
      intake.setCollecting(false);
      for (const running of intake.sources()) if (running.sourceId) intake.remove(running.id);
      releaseChatRead();
    };
  }, [intake]);
}

/**
 * MESSAGE SOURCES (data-sources C3; audience spec, "Where candidates come from"): a message Sheet,
 * a video's YouTube comments, a stream's live chat, and Twitch. Every one is a producer of
 * candidates and nothing more: what arrives is prepared and Taken like anything else, and its
 * platform is small provenance, never on air. The Sheet and YouTube sources are remembered with
 * the production (`Show.sources`); the YouTube key is not.
 */
function MessageSources({
  show,
  setShows,
  backend,
  live,
}: {
  show: Show;
  setShows: (shows: Show[]) => void;
  backend: ObservableAudience;
  live: boolean;
}) {
  // The intake lives in a per-production registry (the localAudienceFor pattern): a Twitch socket
  // or a YouTube poll must survive the operator's trip to Playout.
  const intake = useMemo(() => chatIntakeFor(show.id), [show.id]);
  const [running, setRunning] = useState<ChatSourceState[]>(() => intake.sources());
  const [pick, setPick] = useState<SourcePick>('twitch');
  const [channel, setChannel] = useState('');
  const [video, setVideo] = useState('');
  const [key, setKey] = useState('');
  const [remember, setRemember] = useState(false);
  const [sheetLink, setSheetLink] = useState('');
  const [note, setNote] = useState<string | null>(null);
  /** A YouTube source waiting for the key on this browser: the one being answered. */
  const [keyFor, setKeyFor] = useState<string | null>(null);
  /** The last comments fetch per source: when, how many were new, or what went wrong. */
  const [fetched, setFetched] = useState<Record<string, { text: string; ok: boolean }>>({});
  const [fetching, setFetching] = useState<string | null>(null);

  // Twitch writes through the VIEWER door that is current: a published production's join slug,
  // otherwise the local rehearsal provider. Deliberately not cleared on unmount. The door is the
  // live Open question now (interaction spec R20): a line is filed under it. With none live, the
  // intake sends it to the inbox through the operator door instead (C10). Which round is live is read through the viewer half, as a
  // phone reads it; a published production asks at most every few seconds, so a busy chat does
  // not double its own request rate.
  useEffect(() => {
    const viewer = live && show.joinSlug ? createSupabaseAudience({ joinSlug: show.joinSlug }) : backend;
    let cached: { at: number; target: RoundTarget | null } | null = null;
    const target = async (): Promise<RoundTarget | null> => {
      if (live && cached && Date.now() - cached.at < 3_000) return cached.target;
      const round = (await viewer.joinView('chat-intake-reader')).state.round;
      cached = { at: Date.now(), target: round?.kind === 'open' ? { roundId: round.id, revision: round.revision } : null };
      return cached.target;
    };
    const submit: ChatSubmit = async (token, author, body, sorted) => {
      let given = sorted;
      const send = async (): Promise<SubmitResult> => {
        // The round the intake sorted this line against, when it did (C10); else read it here.
        const to = given ?? (await target().catch(() => null));
        given = undefined;
        return to ? viewer.submit(token, author, body, to) : { ok: false, error: 'No Open question is live.' };
      };
      const result = await send();
      if (!result.closed) return result;
      // The remembered round closed under a line that arrived after the switch: ask once more, so
      // it answers the question live now. A chat line has no draft to keep, unlike a phone's.
      cached = null;
      return send();
    };
    intake.setSubmit(submit);
  }, [intake, backend, live, show.joinSlug]);

  useEffect(() => {
    const refresh = () => setRunning(intake.sources());
    refresh();
    const off = intake.onChange(refresh);
    // Another tab's claim on a chat comes and goes without a change here: look again each poll.
    const every = setInterval(refresh, MIN_POLL_MS);
    return () => {
      off();
      clearInterval(every);
    };
  }, [intake]);

  const sourcesRef = useRef(show.sources);
  sourcesRef.current = show.sources;
  const messageSources = (show.sources ?? []).filter((s): s is SheetShowSource | YouTubeShowSource => Boolean(s.inbox));
  const others = running.filter((r) => !r.sourceId);

  const save = async (write: () => { shows: Show[]; error: string | null }, what: string): Promise<boolean> => {
    const result = keptWrite(write);
    setShows(result.shows);
    const failure = await result.kept;
    if (failure) setNote(`${what} was not saved: ${failure}`);
    return !failure;
  };

  /** The key for a YouTube call: the one typed now (kept as the operator chose), else this browser's. */
  const keyToUse = (typed: string, keep: boolean): string | null => {
    if (typed.trim()) setYouTubeKey(typed, keep);
    return youtubeKey();
  };

  const fetchNewest = async (sourceId: string, videoId: string, apiKey: string) => {
    if (fetching) return;
    setFetching(sourceId);
    try {
      const read = await fetchComments((url) => fetch(url), videoId, apiKey);
      if (read.units) spendYouTube(read.units);
      // Removed while the fetch was out: its answer adds nothing.
      if (!sourcesRef.current?.some((s) => s.id === sourceId)) return;
      if (!read.ok) return setFetched((f) => ({ ...f, [sourceId]: { text: `${read.error}. ${read.fix}`, ok: false } }));
      const added = (await addInChunks(backend, read.items)).length;
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setFetched((f) => ({ ...f, [sourceId]: { text: `${added} new of the newest ${read.items.length} at ${time}`, ok: true } }));
    } catch (err) {
      setFetched((f) => ({ ...f, [sourceId]: { text: `The comments were not added: ${(err as Error).message}`, ok: false } }));
    } finally {
      setFetching(null);
    }
  };

  const connect = async () => {
    setNote(null);
    if (pick === 'twitch') {
      const name = normalizeTwitchChannel(channel);
      if (!name) return setNote('Not a Twitch channel name - the name or the channel URL both work.');
      intake.add({ platform: 'twitch', channel: name });
      setChannel('');
      return;
    }
    if (pick === 'sheet') {
      const parsed = parseSheetLink(sheetLink);
      if ('error' in parsed) return setNote(parsed.error);
      const { link } = parsed;
      // The same tab already followed for fields gains the inbox rather than a second reader.
      const same = (show.sources ?? []).find(
        (s): s is SheetShowSource => s.kind === 'sheet' && s.config.sheetId === link.sheetId && s.config.gid === link.gid,
      );
      const source: SheetShowSource = {
        id: same?.id ?? messageSheetId(link.sheetId, link.gid),
        kind: 'sheet',
        label: 'Messages',
        config: { sheetId: link.sheetId, gid: link.gid, ...(link.published ? { published: true } : {}), shape: 'lines' },
        inbox: true,
      };
      if (await save(() => addMessageSource(show.id, source), 'The message Sheet')) setSheetLink('');
      return;
    }
    const videoId = normalizeYouTubeVideoId(video);
    if (!videoId) return setNote('Not a YouTube video id or URL.');
    const apiKey = keyToUse(key, remember);
    if (!apiKey) return setNote('Paste your YouTube Data API key - YouTube has no anonymous read.');
    const mode = pick === 'youtube-chat' ? 'chat' : 'comments';
    // The same video in the same mode is the same source: connecting it again reads it again (with
    // the key just given), never a second record no reader serves.
    const same = (show.sources ?? []).find(
      (s): s is YouTubeShowSource => s.kind === 'youtube' && s.config.videoId === videoId && s.config.mode === mode,
    );
    const source: YouTubeShowSource = same ?? { id: uuid(), kind: 'youtube', label: videoId, config: { videoId, mode }, inbox: true };
    // The tab the operator pressed Connect in reads it: claimed before the record is saved, so a
    // tab that hears of the new source first finds it taken.
    if (mode === 'chat') claimChatRead(source.id, Date.now(), true);
    if (!same && !(await save(() => addMessageSource(show.id, source), 'The YouTube source'))) return;
    setVideo('');
    setKey('');
    if (mode === 'chat') {
      // A NEW source is already being read: `useMessageSources` starts it with this key as soon as
      // its record is in the production, while the save above is still landing. Replacing that
      // reader here read the chat twice (issue 1595). The same source connected again is read again.
      const running = intake.forSource(source.id);
      if (running && !same) return;
      if (running) intake.remove(running.id);
      intake.add({ platform: 'youtube', videoId, apiKey, sourceId: source.id });
    } else void fetchNewest(source.id, videoId, apiKey);
  };

  /** The key typed for a source that was waiting for it: reconnect a chat, or fetch comments. */
  const answerKey = (source: YouTubeShowSource) => {
    const apiKey = keyToUse(key, remember);
    if (!apiKey) return;
    setKey('');
    setKeyFor(null);
    if (source.config.mode === 'chat') {
      claimChatRead(source.id, Date.now(), true);
      intake.add({ platform: 'youtube', videoId: source.config.videoId, apiKey, sourceId: source.id });
    } else void fetchNewest(source.id, source.config.videoId, apiKey);
  };

  const removeSource = async (sourceId: string) => {
    const runtime = intake.forSource(sourceId);
    if (runtime) intake.remove(runtime.id);
    await save(() => removeMessageSource(show.id, sourceId), 'Removing the source');
  };

  /** A chat that stopped on a refusal (not live yet, quota, key) reads again from the start. */
  const reconnect = (source: YouTubeShowSource) => {
    const runtime = intake.forSource(source.id);
    const apiKey = youtubeKey();
    if (!apiKey) return;
    claimChatRead(source.id, Date.now(), true);
    if (runtime) intake.remove(runtime.id);
    intake.add({ platform: 'youtube', videoId: source.config.videoId, apiKey, sourceId: source.id });
  };

  const pauseSource = async (source: YouTubeShowSource) => {
    const runtime = intake.forSource(source.id);
    if (runtime) intake.setPaused(runtime.id, !source.paused);
    await save(() => ({ shows: setShowSourcePaused(show.id, source.id, !source.paused), error: null }), 'Pause');
  };

  const keyRow = (source: YouTubeShowSource) => (
    <span className="pd-aud-source-key" data-testid="youtube-key-prompt">
      <input type="password" value={key} placeholder="Your YouTube Data API key" aria-label="YouTube Data API key" onChange={(e) => setKey(e.target.value)} data-testid="youtube-key-input" />
      <label className="hint">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} data-testid="youtube-key-remember" /> Remember on this browser
      </label>
      <button type="button" disabled={!key.trim()} onClick={() => answerKey(source)} data-testid="youtube-key-use">
        {source.config.mode === 'chat' ? 'Reconnect' : 'Use key'}
      </button>
    </span>
  );

  return (
    <div className="pd-aud-sources" data-testid="chat-sources">
      <div className="pd-aud-sources-head">
        <h3>Message sources</h3>
        <span className="hint">What arrives joins this inbox - nothing airs without you.</span>
      </div>
      {(messageSources.length > 0 || others.length > 0) && (
        <ul className="pd-aud-source-list">
          {messageSources.map((source) => {
            if (source.kind === 'sheet') {
              return (
                <li key={source.id} className="pd-aud-source" data-testid="message-source-sheet">
                  <span className="pd-aud-source-name">Sheet: {source.label}</span>
                  <span className="hint">{source.paused ? 'Paused' : 'New rows arrive while this production is open'}</span>
                  <button onClick={() => void removeSource(source.id)} title="Stop taking messages from this Sheet" data-testid="message-source-remove">
                    ✕
                  </button>
                </li>
              );
            }
            const runtime = running.find((r) => r.sourceId === source.id) ?? null;
            const chat = source.config.mode === 'chat';
            const elsewhere = chat && !runtime && chatReadElsewhere(source.id);
            const needsKey = !runtime && !elsewhere && !youtubeKey();
            const state = source.paused ? 'paused' : (runtime?.status ?? (needsKey ? 'error' : 'connecting'));
            return (
              <li key={source.id} className="pd-aud-source" data-testid={chat ? 'chat-source-youtube' : 'comments-source-youtube'}>
                {chat && <span className={`pd-aud-source-dot ${state}`} title={state} aria-hidden="true" />}
                <span className="pd-aud-source-name">
                  {chat ? 'YouTube live chat' : 'YouTube comments'} · {source.config.videoId}
                </span>
                {chat && runtime && (
                  <span className="pd-aud-source-stats" data-testid="chat-source-stats">
                    {runtime.submitted} in{runtime.votes > 0 && ` · ${runtime.votes} votes`} · {runtime.dropped} dropped
                  </span>
                )}
                {chat && runtime?.detail && !source.paused && (
                  <span className="pd-aud-source-detail" data-testid="chat-source-detail">{runtime.detail}</span>
                )}
                {elsewhere && !source.paused && (
                  <span className="hint" data-testid="chat-source-elsewhere">Read in another tab of this production</span>
                )}
                {!chat && fetched[source.id] && (
                  <span className={fetched[source.id].ok ? 'hint' : 'pd-aud-source-detail'} data-testid="comments-source-detail">
                    {fetched[source.id].text}
                  </span>
                )}
                {needsKey && keyFor !== source.id && (
                  <button type="button" onClick={() => setKeyFor(source.id)} data-testid="youtube-key-needed">
                    Key needed
                  </button>
                )}
                {!chat && !needsKey && (
                  <button type="button" disabled={fetching === source.id} onClick={() => void fetchNewest(source.id, source.config.videoId, youtubeKey() ?? '')} data-testid="comments-fetch">
                    {fetching === source.id ? 'Fetching…' : 'Fetch newest'}
                  </button>
                )}
                {chat && runtime?.status === 'error' && !source.paused && (
                  <button type="button" onClick={() => reconnect(source)} data-testid="chat-source-reconnect">
                    Reconnect
                  </button>
                )}
                {chat && !needsKey && (
                  <button onClick={() => void pauseSource(source)} data-testid="chat-source-pause">
                    {source.paused ? '▶ Resume' : '❚❚ Pause'}
                  </button>
                )}
                <button onClick={() => void removeSource(source.id)} title="Disconnect this source" data-testid="chat-source-remove">
                  ✕
                </button>
                {keyFor === source.id && keyRow(source)}
                {chat && runtime && runtime.status === 'live' && !source.paused && (
                  <span className="hint pd-aud-source-quota" data-testid="youtube-quota">
                    {quotaLine('chat', spentToday(globalThis.localStorage, Date.now()))}
                  </span>
                )}
              </li>
            );
          })}
          {others.map((s) => (
            <li key={s.id} className="pd-aud-source" data-testid={`chat-source-${s.platform}`}>
              {/* The dot is the LIVE indicator; its title says the same thing in words. */}
              <span className={`pd-aud-source-dot ${s.paused ? 'paused' : s.status}`} title={s.paused ? 'Paused' : s.status} aria-hidden="true" />
              <span className="pd-aud-source-name">
                {chatPlatformWord(s.platform)} · {s.label}
              </span>
              {/* The dropped count is deliberately always visible: the throttle and the
                  per-author caps refuse things by design, and a limiter that drops silently
                  is indistinguishable from a broken connector. */}
              <span className="pd-aud-source-stats" data-testid="chat-source-stats">
                {s.submitted} in{s.votes > 0 && ` · ${s.votes} votes`} · {s.dropped} dropped
              </span>
              {s.detail && !s.paused && (
                <span className="pd-aud-source-detail" data-testid="chat-source-detail">
                  {s.detail}
                </span>
              )}
              <button onClick={() => intake.setPaused(s.id, !s.paused)} data-testid="chat-source-pause">
                {s.paused ? '▶ Resume' : '❚❚ Pause'}
              </button>
              <button onClick={() => intake.remove(s.id)} title="Disconnect this source" data-testid="chat-source-remove">
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="pd-aud-source-add">
        <select value={pick} onChange={(e) => setPick(e.target.value as SourcePick)} aria-label="Message source" data-testid="chat-add-platform">
          <option value="twitch">Twitch channel</option>
          <option value="youtube-comments">Comments on a video</option>
          <option value="youtube-chat">Live chat of a stream</option>
          <option value="sheet">Message Sheet</option>
        </select>
        {pick === 'twitch' && (
          <input
            type="text"
            value={channel}
            placeholder="Channel name or twitch.tv URL"
            onChange={(e) => setChannel(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void connect()}
            data-testid="chat-add-channel"
          />
        )}
        {pick === 'sheet' && (
          <input type="text" value={sheetLink} placeholder="Google Sheets link" onChange={(e) => setSheetLink(e.target.value)} data-testid="sheet-add-link" />
        )}
        {(pick === 'youtube-comments' || pick === 'youtube-chat') && (
          <>
            <input type="text" value={video} placeholder="YouTube video link or id" onChange={(e) => setVideo(e.target.value)} data-testid="chat-add-video" />
            <input
              type="password"
              value={key}
              placeholder={youtubeKey() ? 'API key (one is in use here)' : 'YouTube Data API key'}
              onChange={(e) => setKey(e.target.value)}
              data-testid="chat-add-key"
            />
            <label className="hint">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} data-testid="chat-add-remember" /> Remember on this browser
            </label>
          </>
        )}
        <button onClick={() => void connect()} data-testid="chat-add-connect">
          Connect
        </button>
      </div>
      {note && (
        <p className="status-bad pd-data-note" data-testid="chat-add-note">
          {note}
        </p>
      )}
      {(pick === 'youtube-comments' || pick === 'youtube-chat') && (
        <p className="hint pd-aud-source-hint" data-testid="youtube-quota-cost">
          {quotaLine(pick === 'youtube-chat' ? 'chat' : 'comments')}
        </p>
      )}
      {pick === 'sheet' && (
        <p className="hint pd-aud-source-hint">
          The first row names the columns: Name, Message, and optional Source and Reference, which stay off air.{' '}
          <button type="button" className="pd-aud-orig" onClick={() => void navigator.clipboard?.writeText(MESSAGE_SHEET_STARTER)} data-testid="sheet-copy-starter">
            Copy starter rows
          </button>
        </p>
      )}
      {/* Chat votes are read in this browser (interaction spec, "Chat votes"), so they count only
          while a production page is open: said once, where the sources are. */}
      {(others.length > 0 || running.some((r) => r.platform === 'youtube')) && (
        <p className="hint pd-aud-source-hint" data-testid="chat-votes-hint">
          While a vote is live, a chat line that is only an option's number or letter counts as a vote. Chat is read only while this production is open, and arrives a few seconds late, so wait a moment before Stop.
        </p>
      )}
    </div>
  );
}

export default function ProductionAudienceWorkspace({
  show,
  setShows,
  publish = null,
  joinName = null,
  library = [],
}: {
  show: Show;
  setShows: (shows: Show[]) => void;
  /** The active user's saved graphics (model/library.ts `loadGraphics`): the pickers offer the
   *  compatible ones after the production's own (svg-template-library D6). */
  library?: readonly SavedDesign[];
  /** Publish this production, offered where phones would join (AC-8): a press, never automatic. */
  publish?: { run: () => void; unavailable: string | null } | null;
  /** The link's name (moved here from Links): the claim stays with the page, which owns its
   *  account gate (useProductionPublish.ts `claimName`). */
  joinName?: {
    draft: string;
    note: string | null;
    busy: boolean;
    onDraft: (value: string) => void;
    onClaim: () => void;
    /** The names this page gave up since their cues were last moved (#2320). */
    renamedFrom: readonly string[];
    onRelinked: () => void;
  } | null;
}) {
  // ONE provider per PRODUCTION. The local one is held ABOVE this component (the workspace
  // unmounts on every trip to Playout or Data, and an inbox that emptied itself on a tab
  // switch would be the PROGRAM monitor's round-trip defect wearing different clothes; what it
  // keeps across a reload is in localAudience.ts). The Supabase one holds no state to lose: its whole memory
  // is the database, so a fresh instance per mount reads the same inbox.
  const { live, backend } = useMessagesBackend(show);
  const { needsSignIn } = useAuthState();

  const [rows, setRows] = useState<AudienceSubmission[]>([]);
  /** True once a list reading has landed: the empty start is no reading. */
  const readRows = useRef(false);
  /** The reading before the latest, and each held cue's last rewrite tried (#3448, `staleStrips`). */
  const lastReading = useRef<readonly AudienceSubmission[] | null>(null);
  const stripTried = useRef(new Map<string, string>());
  const wallTried = useRef(new Map<string, string>());
  /** Answers this page is following itself right now: a refresh landing meanwhile leaves them. */
  const following = useRef(new Set<string>());
  /** The rounds as last read, the revision each round's cues were last emptied for, and the
   *  questions this page is clearing itself right now (#3499). */
  const lastRounds = useRef<readonly AudienceRound[] | null>(null);
  const clearFollowed = useRef(new Map<string, number>());
  const clearing = useRef(new Set<string>());
  const [filter, setFilter] = useState<'inbox' | 'approved' | 'shortlist' | 'all'>('inbox');
  /** Which question's messages the list shows: all, none, one question (`q:<id>`) or the
   *  questions no longer in the list. */
  const [questionFilter, setQuestionFilter] = useState<string>('all');
  const [note, setNote] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const previewHost = useRef<HTMLDivElement | null>(null);
  const preview = useRef<JoinSurfaceHandle | null>(null);

  // ── QUESTIONS (interaction spec, "Question lifecycle") ─────────────────────────────────────
  // The list is the production's (Show.questions); each question's one result is a round with the
  // provider, keyed by the question's id. Which question is live is the provider's, read back on
  // every change; which one is SELECTED is this screen's alone and calls nothing (R12).
  const questions = useMemo(() => showQuestions(show), [show]);
  const [rounds, setRounds] = useState<AudienceRound[]>([]);
  const [roundsRead, setRoundsRead] = useState(false);
  const liveRound = openRoundOf(rounds);
  const roundOf = useMemo(() => new Map(rounds.filter((r) => r.questionId).map((r) => [r.questionId!, r] as const)), [rounds]);
  /** Each Questions and answers round's upvotes by message id, as last read. */
  const [upvoteCounts, setUpvoteCounts] = useState<Record<string, Record<string, number>>>({});
  /** Counts per round, for every vote this production has asked. */
  const [tallies, setTallies] = useState<Record<string, AudienceTally>>({});
  /** Which state of each round its counts were read in: a closed round is read once per state. */
  const tallyRead = useRef(new Map<string, string>());
  const tallyKey = (r: AudienceRound) => `${r.revision}|${r.closedAt ?? 'open'}`;
  /** Each Word round's words per spelling, counted by the provider over every word (W1): the
   *  message list never holds them (W9). */
  const [wordTallies, setWordTallies] = useState<Record<string, WordTally[]>>({});
  /** Which state of each Word round its words were read in; the live one is read on every change. */
  const wordsRead = useRef(new Map<string, string>());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [composer, setComposer] = useState<{ editing: ShowQuestion | null } | null>(null);
  const [armedClear, setArmedClear] = useState<string | null>(null);
  /** A stopped vote with votes whose Go live is asking: continue its count, or start a new one. */
  const [runChoice, setRunChoice] = useState<{ id: string; votes: number } | null>(null);
  /** A CSV of votes being read: the export buttons wait for it. */
  const [exporting, setExporting] = useState(false);
  /** A Go live, Stop, Clear or Delete in flight: their buttons wait for it. */
  const [busy, setBusy] = useState(false);
  /** The question whose "Add results to rundown" is asking where results go (S5). */
  const [choosingResult, setChoosingResult] = useState<string | null>(null);
  /** Does this production run the percentage figures live while a vote is open? Read straight
   *  off the record rather than mirrored into state: the checkbox writes through `setShows`,
   *  so the record is the only copy and a second tab cannot disagree with this one. */
  const liveFigures = show.pollLiveFigures === true;
  /**
   * …and whether any graphic in this production can actually OBEY it.
   *
   * Only a board that carries the `Live figures` field does - which today means an imported one.
   * A CATALOG vote board reveals its figures from its own machine and has no such field, so
   * `tallyValues` would write nothing and the checkbox would promise an operator something that
   * never happens. A control that does nothing is worse than a control that is not there, so the
   * row is only offered where the production has somewhere to send it.
   */
  const canRunLiveFigures = useMemo(
    () => show.graphics.some((g) => pollFieldMap(g.template.fields ?? [])?.live),
    [show.graphics],
  );

  /**
   * WHAT VIEWERS SEE, rendered by the SAME function the public page renders (the plan's own
   * requirement: preview and reality cannot drift if there is only one renderer). It is
   * READ-ONLY — the two write methods refuse — because an operator's own preview must never be
   * able to put words in the audience's mouth.
   *
   * Live, it reads through the production's JOIN slug, which the studio holds locally: what is
   * shown is then literally what a phone gets, not a reconstruction of it.
   */
  // Unpublished, the preview takes the page straight from the production (its look, logo, title
  // and waiting text), since there are no phones to send it to (AudienceBackend.setPage).
  const [lookLogo, setLookLogo] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void lookLogoDataUrl(show.look).then((url) => {
      if (alive) setLookLogo(url);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-read only when the logo itself changes
  }, [show.look?.logo?.data]);
  const localBrand = useMemo(() => joinPageBrand({ look: show.look, joinPage: show.joinPage }, lookLogo), [show.look, show.joinPage, lookLogo]);
  // Read through a ref, so a settings edit refreshes the open preview instead of remounting it.
  const localBrandRef = useRef(localBrand);
  localBrandRef.current = localBrand;
  useEffect(() => {
    preview.current?.refresh();
  }, [localBrand]);
  // The composer's phone shows a draft in the page phones get: the production's own look and words.
  const composerPhone = useMemo<ComposerPhone>(() => ({ productionName: show.name, brand: localBrand }), [show.name, localBrand]);
  const previewClient = useMemo<JoinSurfaceClient>(() => {
    const viewer = live && show.joinSlug ? createSupabaseAudience({ joinSlug: show.joinSlug }) : backend;
    const refuse = async () => ({ ok: false, error: PREVIEW_REFUSAL });
    return {
      load: async () => {
        const view = await viewer.joinView('preview-operator-device');
        return live ? view : { ...view, brand: localBrandRef.current };
      },
      submit: refuse,
      vote: refuse,
      nickname: refuse,
      upvote: refuse,
    };
  }, [backend, live, show.joinSlug]);

  // PUBLISHED: phones follow the page settings and the look without a publish (interaction spec
  // phase 2, rules P1 to P4 in control/joinPageSync.ts). Opening the tab compares what phones get
  // with the production and sends only a difference; a change is sent a moment later, even if the
  // operator has left the tab by then.
  // The key is what phones would be sent, with the logo by its own bytes.
  const pageKey = useMemo(() => {
    const logo = show.look?.logo?.data;
    return JSON.stringify([joinPageBrand({ look: show.look, joinPage: show.joinPage }, null), typeof logo === 'string' ? logo : logo ? `blob:${blobId(logo)}` : null]);
  }, [show.look, show.joinPage]);
  const pageSynced = useRef(false);
  /** Ask the page queue to bring phones in step (published only). Read through a ref by the
   *  page settings' commit, which can run as this component goes away. */
  const askPageSync = useRef<(delayMs: number) => void>(() => {});
  askPageSync.current = (delayMs: number) => {
    if (!live || !backend.setPage || !backend.readPage) return;
    const showId = show.id;
    void syncJoinPage(
      showId,
      {
        readShow: () => loadShows().find((s) => s.id === showId) ?? null,
        readBrand: () => backend.readPage!(),
        publishLogo: (current, known) => publishJoinLogo(current.id, current.look, known),
        send: (brand) => backend.setPage!(brand),
        onSent: () => preview.current?.refresh(),
        onError: () => setNote('Phones did not get all of this page (the logo or the connection). It is tried again when Interaction opens, and on publish.'),
      },
      delayMs,
    );
  };
  useEffect(() => {
    askPageSync.current(pageSynced.current ? 600 : 0);
    pageSynced.current = true;
    // The key says when to ask; the sync reads the production itself when it runs.
  }, [live, backend, pageKey, show.joinSlug]);

  /** The page settings' boxes: one write per edit, not per keystroke (useDeferredEdits). */
  const pageEdits = useDeferredEdits((key, text) => {
    const { shows, error } = setShowJoinPage(show.id, { [key]: text });
    if (error) setNote(error);
    else setShows(shows);
    // An edit can be committed as this tab closes, when no effect will run after it: ask here too.
    if (!error) askPageSync.current(600);
  });
  const [qrBusy, setQrBusy] = useState(false);

  useEffect(() => {
    const host = previewHost.current;
    if (!previewOpen || !host) return;
    // Polling is OFF: this surface already has a change signal (the provider's own), and a
    // second timer inside the studio would ask the same questions twice.
    preview.current = mountJoinSurface(host, previewClient, { poll: false });
    return () => {
      preview.current?.destroy();
      preview.current = null;
    };
  }, [previewOpen, previewClient]);

  useEffect(() => {
    let alive = true;
    // Another provider (a production just published) starts its readings afresh.
    readRows.current = false;
    lastReading.current = null;
    lastRounds.current = null;
    clearFollowed.current.clear();
    const refresh = () => {
      void backend.list().then(
        (list) => {
          if (!alive) return;
          readRows.current = true;
          setRows(list);
        },
        // A failed read is not worth interrupting a show for: the next poll is four seconds
        // away and the inbox keeps showing the last thing that was true.
        () => {},
      );
      void backend.rounds().then(
        async (list) => {
          if (!alive) return;
          setRounds(list);
          setRoundsRead(true);
          // Every vote's count, for the list's answer column. A closed round's counts are final, so
          // each is read once per state it is in (reopened, cleared); the live one is re-read
          // below at the tally's own rate.
          const due = list.filter((r) => r.kind !== 'open' && r.kind !== 'word' && tallyRead.current.get(r.id) !== tallyKey(r));
          const counted = await Promise.all(due.map((r) => backend.tally(r.id).then((t) => [r, t] as const, () => null)));
          if (!alive) return;
          for (const done of counted) if (done) tallyRead.current.set(done[0].id, tallyKey(done[0]));
          const fresh = counted.filter((d): d is NonNullable<typeof d> => d !== null);
          if (fresh.length > 0) setTallies((prev) => ({ ...prev, ...Object.fromEntries(fresh.map(([, t]) => [t.roundId, t])) }));
          // Every Word round's words: a closed one once per state, the live one on every change.
          const words = list.filter((r) => r.kind === 'word' && (!r.closedAt || wordsRead.current.get(r.id) !== tallyKey(r)));
          const read = await Promise.all(words.map((r) => backend.wordCounts(r.id).then((w) => [r, w] as const, () => null)));
          if (!alive) return;
          const got = read.filter((d): d is NonNullable<typeof d> => d !== null);
          for (const [r] of got) wordsRead.current.set(r.id, tallyKey(r));
          if (got.length > 0) setWordTallies((prev) => ({ ...prev, ...Object.fromEntries(got.map(([r, w]) => [r.id, w])) }));
        },
        () => {},
      );
      // One change signal drives both halves of this screen, so the viewer preview can never
      // be showing a question the list says is not live.
      preview.current?.refresh();
    };
    refresh();
    const off = backend.onChange(refresh);
    return () => {
      alive = false;
      off();
    };
  }, [backend]);

  // THE LIVE VOTE'S COUNTS move every time a phone is tapped, so they are polled at ~2 s while it
  // is live. Nothing polls a closed round: its counts are final.
  useEffect(() => {
    if (!liveRound || liveRound.kind === 'open' || liveRound.kind === 'word') return;
    let alive = true;
    const read = () =>
      void backend.tally(liveRound.id).then(
        (t) => {
          if (alive) setTallies((prev) => ({ ...prev, [t.roundId]: t }));
        },
        () => {},
      );
    read();
    const timer = setInterval(read, 2_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [backend, liveRound]);

  /** Each question's row: live or not, and how many answers its result holds (messages filed
   *  under it, or votes). */
  const rowStates = useMemo(() => {
    const out: Record<string, QuestionRowState> = {};
    for (const q of questions) {
      const round = roundOf.get(q.id);
      const isLive = !!round && !round.closedAt;
      const answers = !round
        ? 0
        : round.kind === 'word'
          ? (wordTallies[round.id] ?? []).reduce((n, w) => n + w.count, 0)
          : round.kind === 'open'
            ? rows.filter((r) => r.roundId === round.id).length
            : tallies[round.id]?.total ?? 0;
      out[q.id] = { live: isLive, answers, locked: questionLocked(q, { live: isLive, answers }) };
    }
    return out;
  }, [questions, roundOf, rows, tallies, wordTallies]);
  const liveQuestion = liveRound?.questionId ? questions.find((q) => q.id === liveRound.questionId) ?? null : null;
  const selected = questions.find((q) => q.id === selectedId) ?? null;
  /** What the selected question's results are (D6), and where they go once chosen
   *  (Show.resultTarget, ratingTarget or quizTarget, S5). */
  const selectedFit = useMemo<VoteFit>(() => (selected ? voteFitOf(selected) : { kind: 'choice' }), [selected]);
  const resultTarget = rememberedResultTarget(show, selectedFit.kind, selectedFit.options);
  const selectedRound = selected ? roundOf.get(selected.id) : undefined;
  /** The selected vote's earlier counts, newest first (0127). */
  const earlierCounts = useMemo(
    () => (selected ? rounds.filter((r) => r.earlierOf === selected.id).sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? '')) : []),
    [rounds, selected],
  );
  const runQuestion = runChoice ? questions.find((q) => q.id === runChoice.id) ?? null : null;

  /** Write the list through one of model/questions.ts's edits; said only once it has landed. */
  const editList = async (edit: (list: ShowQuestion[]) => ShowQuestion[] | string, failed: string, pastQaRound?: string): Promise<boolean> => {
    const { shows, kept } = keptWrite(() => setShowQuestions(show.id, edit, pastQaRound));
    setShows(shows);
    const failure = await kept;
    if (failure) setNote(`${failed}: ${failure}`);
    return !failure;
  };

  const saveComposer = (type: QuestionType, text: string, options: string[], allowChange: boolean, rating: RatingSpec, correct?: number) => {
    const editing = composer?.editing ?? null;
    if (editing) {
      const state = rowStates[editing.id];
      void editList((list) => {
        const done = editQuestion(list, editing.id, { text, options, allowChange, rating, correct }, state?.locked ?? false);
        return 'error' in done ? done.error : done.list;
      }, 'The question was not saved').then((ok) => ok && setComposer(null));
      return;
    }
    const made = makeQuestion(uuid(), type, text, options, allowChange, rating, correct);
    if ('error' in made) {
      setNote(made.error);
      return;
    }
    void editList((list) => addQuestion(list, made.question), 'The question was not added').then((ok) => {
      if (!ok) return;
      setComposer(null);
      setSelectedId(made.question.id);
    });
  };

  /**
   * ONE TURN AT A TIME (S27): Go live, Stop and Add results run to their note before another of the
   * three starts, so none reads a round another is about to close. A ref, not state: two presses
   * in one frame would both see the same state.
   */
  const turn = useRef(false);
  const takeTurn = (): boolean => {
    if (turn.current) return false;
    turn.current = true;
    setBusy(true);
    return true;
  };
  const endTurn = () => {
    turn.current = false;
    setBusy(false);
  };

  /**
   * THE CLOSING SWEEP (S26, S29): every poll round the provider now reports closed whose result cue
   * still says "voting open" gets the closing write, with counts read now. Whatever closed it (this
   * press, another tab, another operator) and in whatever order, the cue ends up saying closed.
   * A count that cannot be read is said, never replaced by this page's last reading (S28).
   */
  const finaliseClosed = async (
    before: AudienceRound[] | null,
    after: AudienceRound[] | null,
    openedId: string | null,
    closingId: string | null = null,
  ): Promise<{ done: ResultOutcome[]; unread: number }> => {
    const done: ResultOutcome[] = [];
    const current = loadShows().find((x) => x.id === show.id) ?? show;
    // Unread counts matter only where there is a result cue to finalise.
    const hasCue = (questionId: string | null) => Boolean(questionId && current.resultCues?.[questionId]);
    // A lower third's key (`<question>#strip`) holds an answer, not counts.
    let unread = after ? 0 : Object.keys(current.resultCues ?? {}).some((k) => !k.includes('#')) ? 1 : 0;
    for (const round of after ? roundsToFinalise(current, before, after, openedId, closingId) : []) {
      const final = await backend.tally(round.id).catch(() => null);
      if (!final) {
        if (hasCue(round.questionId)) unread += 1;
        continue;
      }
      done.push(await writeResult(round, final, { closed: true, closeOnly: true }));
    }
    return { done, unread };
  };

  /** What the closing sweep did, in words for the note after `lead`. */
  const sweepWords = ({ done, unread }: { done: ResultOutcome[]; unread: number }): string => {
    const failed = done.find((d) => !d.ok);
    if (failed) return ` A result cue was not updated with its final counts: ${failed.message}`;
    const updated = done.filter((d): d is Extract<ResultOutcome, { ok: true }> => d.ok && d.kind === 'updated');
    const words = updated.length ? ` The result cue on “${updated[0].graphic}” now carries the final counts.` : '';
    return unread ? `${words} The final counts could not be read; press Add results to rundown to write them.` : words;
  };

  /**
   * Put a question in front of every phone (R3). Nothing airs: a vote reaches Program only as a
   * cue the operator stages and takes. Any round the press closed is finalised by the sweep (S14).
   *
   * RUN AGAIN ASKS (owner, 2026-11-23): a stopped vote that already has votes goes live only once
   * the operator has chosen to continue its count or start a new one (`run`). A new count keeps the
   * earlier one, readable under the question (0127). A run that took a second count for a fresh
   * one read as votes going missing in the studio, so it is never assumed either way.
   */
  const goLive = async (q: ShowQuestion, run?: 'continue' | 'new') => {
    if (!isKnownType(q.type) || !takeTurn()) return;
    setArmedClear(null);
    setRunChoice(null);
    try {
      const before = await backend.rounds().catch(() => null);
      const was = isVoteType(q.type) ? before?.find((r) => r.questionId === q.id && r.closedAt) : undefined;
      const tally = was ? await backend.tally(was.id).catch(() => null) : null;
      // Whether to ask is never guessed: a vote whose count cannot be read now does not go live.
      if (!run && isVoteType(q.type) && (!before || (was && !tally))) {
        setNote('The question did not go live: its count could not be read. Try again.');
        return;
      }
      const counted = tally?.total ?? 0;
      if (!run && counted > 0) {
        setSelectedId(q.id);
        setRunChoice({ id: q.id, votes: counted });
        return;
      }
      // A quiz's reveal is of a closed count: taken back, on every cue too, BEFORE phones vote again,
      // so no cue taken during the new run can carry the answer (AC-3). Refused, it does not go live.
      const unrevealed = await takeBackReveal(q);
      if (unrevealed) {
        setNote(`The question did not go live: ${unrevealed}`);
        return;
      }
      // A quiz night: phones may now give a nickname for the leaderboard (AC-8). Not asked, the
      // quiz still goes live; the phones just offer no nickname yet.
      const named = q.type === 'quiz' && backend.askNicknames ? await backend.askNicknames().then(() => true, () => false) : true;
      const opened = await backend.goLive(toLive({ ...q, type: q.type }), { newCount: run === 'new' });
      // A Reveal another tab finished after the take-back above reopens with this count: taken back
      // again now it is open, so no reveal outlives a Go live.
      await takeBackReveal(q);
      chatIntakeFor(show.id).liveChanged(); // chat sorts its next line against this question
      setSelectedId(q.id);
      const swept = await finaliseClosed(before, await backend.rounds().catch(() => null), opened.id);
      const votes = `${counted} ${counted === 1 ? 'vote' : 'votes'}`;
      const how =
        counted === 0 ? '' : opened.id === was?.id ? ` Its earlier ${votes} still count.` : ` A new count starts from zero; the earlier ${votes} are kept under Earlier counts.`;
      setNote(`✓ “${q.text}” is live. Phones show it within about ${(openRoundOf(before ?? []) ? JOIN_POLL.live : JOIN_POLL.idle) / 1000} seconds.${how}${sweepWords(swept)}${named ? '' : ' Phones are not offered a nickname for the leaderboard yet.'}${q.type === 'qa' && typeof opened.upvotes !== 'boolean' ? ' They can send questions, but cannot see or upvote approved ones yet.' : ''} Nothing is on air.`);
    } catch (err) {
      const message = (err as Error).message;
      // R8: another tab changed the words of a question that already has answers.
      setNote(
        /has answers/.test(message)
          ? `“${q.text}” has answers to the words it was asked with, so it cannot go live with new ones. Duplicate it to ask the changed version.`
          : `The question did not go live: ${message}`,
      );
    } finally {
      endTurn();
    }
  };

  /**
   * Stop the live question (R4) - and FINALISE the cue its vote was staged onto, because stopping
   * is usually the moment before the reveal (S7). Never a new cue, never an event: the board stays
   * where it is and the reveal stays a press. The words reach air only through Take or Update.
   */
  const stop = async (closing: AudienceRound | null = liveRound): Promise<boolean> => {
    if (!closing || !takeTurn()) return false;
    try {
      const after = await backend.stop(closing.id);
      chatIntakeFor(show.id).liveChanged();
      // Stop names its round (R4): if another operator put a question live meanwhile, nothing
      // stopped, and the page says so rather than claiming phones are waiting.
      if (after.round && after.round.id !== closing.id) {
        setNote('Another question went live meanwhile, so nothing was stopped.');
        return false;
      }
      const swept = await finaliseClosed(null, await backend.rounds().catch(() => null), null, closing.id);
      const finalised = swept.done.some((d) => d.ok && d.kind === 'updated');
      setNote(`✓ Stopped. Phones show the waiting text.${sweepWords(swept)}${finalised ? ' Take it when you want them on air.' : ''}`);
      return true;
    } catch (err) {
      setNote(`The question did not stop: ${(err as Error).message}`);
      return false;
    } finally {
      endTurn();
    }
  };

  /** Take a quiz's reveal back on the record as stored, which empties its answer from every cue
   *  carrying it in the same write (model/quizCues.ts). Null when done or nothing to do. */
  const takeBackReveal = async (q: ShowQuestion): Promise<string | null> => {
    if (q.type !== 'quiz') return null;
    const stored = showQuestions(loadShows().find((x) => x.id === show.id) ?? show).find((x) => x.id === q.id);
    if (!stored?.revealed) return null;
    const { shows, kept } = keptWrite(() => setShowQuizRevealed(show.id, q.id, null));
    setShows(shows);
    const failure = await kept;
    // Its points leave every leaderboard cue too (AC-8). A leaderboard that could not follow says so
    // on its own; the take-back itself landed.
    if (!failure) followAndSay();
    return failure;
  };

  const leaderboardDeps = resultDeps(setShows);

  /** The selected Questions and answers' upvotes, read again with every reading of the messages. */
  const upvoteRound = selected?.type === 'qa' ? selectedRound?.id ?? null : null;
  useEffect(() => {
    if (!upvoteRound) return;
    let alive = true;
    void backend.questionUpvotes(upvoteRound).then(
      (counts) => alive && setUpvoteCounts((prev) => ({ ...prev, [upvoteRound]: counts })),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [backend, upvoteRound, rows]);
  const rankedQuestions = selected?.type === 'qa'
    ? rankQuestions(rows, selectedRound?.id, { upvotes: selected.upvotes !== false, counts: upvoteCounts[selectedRound?.id ?? ''], order: selected.order })
    : [];

  /** The Upvotes switch: phones first while the question is live, then the record, so a refusal never
   *  leaves the switch saying something phones do not do. */
  const switchUpvotes = async (q: ShowQuestion, on: boolean) => {
    if (!takeTurn()) return;
    try {
      const open = openRoundOf(await backend.rounds());
      if (open?.questionId === q.id) await backend.setUpvotes(open.id, on);
      await editList((list) => setUpvotes(list, q.id, on), 'The upvotes were not changed');
    } catch (err) {
      setNote(`The upvotes were not changed: ${(err as Error).message}`);
    } finally {
      endTurn();
    }
  };

  /** The rounds of the Questions and answers, the deleted ones' included. */
  const qaRounds = useMemo(
    () => new Set([...(show.pastQaRounds ?? []), ...questions.filter((q) => q.type === 'qa').flatMap((q) => roundOf.get(q.id)?.id ?? [])]),
    [questions, roundOf, show.pastQaRounds],
  );
  const isQaRow = (row: AudienceSubmission | undefined) => Boolean(row?.roundId && qaRounds.has(row.roundId));

  /** Empty every cue filled from these hidden questions, copies of a cue included. */
  const emptyHidden = async (hidden: ReadonlySet<string>) => {
    if (!cueHolds(show.id, hidden)) return;
    const { shows, kept } = keptWrite(() => emptyMessageCues(show.id, hidden));
    setShows(shows);
    const failure = await kept;
    setNote(failure ? `The hidden question is still in a cue: ${failure}` : 'Hidden, and taken off its cue. If it is on air, press Update to take it off air too.');
  };
  /** The round of every message this page has read: a clear deletes the messages, so their cues are
   *  found by what was read before it. */
  const readRound = useRef(new Map<string, string>());
  useEffect(() => {
    for (const r of rows) if (r.roundId) readRound.current.set(r.id, r.roundId);
  }, [rows]);
  /** Take a Questions and answers' questions off every cue, copies included: its results were cleared.
   *  `boardRound` empty means the boards of any of its rounds. The note when that failed. */
  const emptyCleared = async (questionId: string, roundId: string, boardRound: string): Promise<string | null> => {
    const ids = new Set(boardIds(loadShows().find((x) => x.id === show.id) ?? show, questionId, boardRound));
    for (const [id, round] of readRound.current) if (round === roundId) ids.add(id);
    if (!cueHolds(show.id, ids)) return null;
    const { shows, kept } = keptWrite(() => emptyMessageCues(show.id, ids));
    setShows(shows);
    const failure = await kept;
    return failure && `The cleared questions are still in a cue: ${failure}`;
  };
  /** Questions reworded in Messages, written on every board still holding the old words. */
  const rewordRows = async (changed: readonly AudienceSubmission[]) => {
    const bodies = new Map(changed.filter((r) => r.status === 'approved' && cueHolds(show.id, new Set([r.id]))).map((r) => [r.id, broadcastValues(r).body]));
    if (!bodies.size) return;
    const { shows, kept } = keptWrite(() => rewordQuestionRows(show.id, bodies));
    setShows(shows);
    const failure = await kept;
    if (failure) setNote(`The top questions cue was not updated: ${failure}`);
  };
  const prepares = useRef<Prepares>({ now: null, done: 0 });

  /** A question hidden on another device, or by a press whose cue write did not land: it reaches this
   *  page as a rejected message, and leaves its cues once a fresh reading says so (AC-5). */
  useEffect(() => {
    const hidden = new Set(rows.filter((r) => r.status === 'rejected' && isQaRow(r)).map((r) => r.id));
    if (!cueHolds(show.id, hidden)) return;
    void stillHidden(hidden, () => backend.list(), prepares.current).then(emptyHidden);
    // Only a new reading runs it; the record is read as stored.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, rounds]);

  /** The approved nicknames' points now, over the revealed quiz questions as stored (AC-8). An
   *  unreadable reading is null. */
  // A server whose 0159 has not applied yet reads as no rows with a note (readPoints).
  const quizScores = (stored: Show) => readPoints(() => backend.quizPoints(revealedAnswers(stored.questions)));

  /** Every leaderboard cue rewritten from the points now; never adds one. Unreadable, the cues are
   *  emptied rather than left holding a nickname that may have been rejected. The note, or null. */
  const followLeaderboardsNow = async (): Promise<string | null> => {
    const stored = loadShows().find((x) => x.id === show.id) ?? show;
    if (leaderboardGraphics(stored).length === 0) return null;
    const read = await quizScores(stored);
    const failure = await restageLeaderboards(stored, read?.scores ?? [], leaderboardDeps);
    return failure ?? (read ? read.note : 'The points could not be read, so the leaderboard cue was emptied. Add the leaderboard again once they are readable.');
  };
  // One follow at a time, each reading the points when its turn comes, so an older reading never
  // writes a rejected nickname back over a newer one (leaderboardFollower).
  const followNow = useRef(followLeaderboardsNow);
  followNow.current = followLeaderboardsNow;
  const follower = useRef(leaderboardFollower(() => followNow.current()));
  const followLeaderboards = () => follower.current();

  /** The same, in the background: its note shows only when it has something to say. */
  const followAndSay = () => void followLeaderboards().then((said) => said && setNote(said));

  /** "Add leaderboard to rundown" (AC-8): the approved nicknames by points onto the picked graphic's
   *  one leaderboard cue. Before the first reveal it has no rows. Nothing airs. */
  const [choosingBoard, setChoosingBoard] = useState(false);
  const addLeaderboard = async (on: PickOn) => {
    if (!takeTurn()) return;
    try {
      // On the follows' queue: a nickname change while this add reads and stages is followed after
      // it, from a fresh reading, so the add never writes back a name rejected meanwhile.
      const said = await follower.current(async () => {
        // Read first: a catalog board brought in with nothing to write would leave its sample players.
        const read = await quizScores(loadShows().find((x) => x.id === show.id) ?? show);
        if (!read) return 'The points could not be read, so nothing was written. Try again.';
        const made = await bringIn(show, on);
        if (made?.shows) setShows(made.shows);
        if (made && (made.error || !made.graphicId)) return `The leaderboard was not added: ${made.error}`;
        const graphicId = made?.graphicId ?? on.graphicId;
        if (!graphicId) return null;
        const result = await stageLeaderboard(show.id, { graphicId, scores: read.scores, label: 'Quiz leaderboard', add: true, adopt: made?.cueId ?? null }, leaderboardDeps);
        if (result.ok) setChoosingBoard(false);
        return result.ok && read.note ? `${result.message} ${read.note}` : result.message;
      });
      if (said) setNote(said);
    } finally {
      endTurn();
    }
  };

  /**
   * REVEAL (audience-question-types AC-3): the quiz's closed count is marked revealed, then its
   * result is staged as "Add results to rundown" stages it, now with the correct option and its
   * "% right". Only the cue changes: air changes on the operator's Update or Continue. The count is
   * read again after the write; opened meanwhile (another tab's Go live), the reveal is taken back.
   */
  const reveal = async (q: ShowQuestion) => {
    if (q.type !== 'quiz' || !takeTurn()) return;
    let revealed: boolean;
    try {
      const latest = await latestRoundOf(q);
      const round = latest?.round;
      if (!round?.closedAt) {
        setNote(latest ? 'Stop the question first: the answer is revealed on a closed count.' : 'The count could not be read, so nothing was revealed. Try again.');
        return;
      }
      const { shows, kept } = keptWrite(() => setShowQuizRevealed(show.id, q.id, round.id));
      setShows(shows);
      const failure = await kept;
      if (failure) {
        setNote(`The answer was not revealed: ${failure}`);
        return;
      }
      const again = await latestRoundOf(q);
      // The same count, still closed and not cleared meanwhile (a Clear moves its revision).
      if (!again || again.round?.id !== round.id || !again.round.closedAt || again.round.revision !== round.revision) {
        await takeBackReveal(q);
        setNote(again ? `“${q.text}” went live meanwhile, so the answer was not revealed.` : 'The count could not be read, so nothing was revealed. Try again.');
        return;
      }
      revealed = true;
    } finally {
      endTurn();
    }
    if (revealed) {
      await addResults(q);
      const said = await followLeaderboards();
      if (said) setNote(said);
    }
  };

  const duplicate = (q: ShowQuestion) => {
    const id = uuid();
    void editList((list) => duplicateQuestion(list, q.id, id), 'The copy was not added').then((ok) => {
      if (ok) {
        setSelectedId(id);
        setNote(`✓ Added a copy of “${q.text}”. It starts with no answers.`);
      }
    });
  };

  /** Two presses (R9): the first arms, the second clears. Refused while live. */
  const clear = async (q: ShowQuestion) => {
    if (armedClear !== q.id) {
      setArmedClear(q.id);
      return;
    }
    setArmedClear(null);
    setBusy(true);
    try {
      clearing.current.add(q.id);
      const cleared = await backend.clearResults(q.id).finally(() => clearing.current.delete(q.id));
      if (cleared) clearFollowed.current.set(cleared.id, cleared.revision);
      // Its votes are gone, so a quiz's reveal of them is too (AC-3).
      const unrevealed = await takeBackReveal(q);
      // Its answers are gone, so the lower third and the wall hold none of them either.
      const stored = loadShows().find((x) => x.id === show.id) ?? show;
      const emptied = stripAnswerId(stored, q.id) ? await rewriteStrip(q.id, null) : null;
      const walled = wallRoundOf(stored, q.id) ? await rewriteWall(q.id, { keep: () => false }) : null;
      const top = q.type === 'qa' ? await emptyCleared(q.id, cleared?.id ?? '', '') : null;
      setNote(unrevealed ? `The answer was not taken off its result cue: ${unrevealed}` : emptied ?? walled ?? top ?? `✓ Cleared the answers and votes of “${q.text}”.`);
    } catch (err) {
      setNote(`The results were not cleared: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  /** Download one count's votes as a CSV, read now from the provider (P1 AC-3): every vote with its
   *  time, option, source and a voter key that is not the device. */
  const exportVotes = async (round: AudienceRound) => {
    setExporting(true);
    try {
      const votes = await backend.votes(round.id);
      saveFile(new Blob([votesCsv(round, votes)], { type: 'text/csv;charset=utf-8' }), votesFileName(round));
      setNote(`✓ Downloaded ${votes.length} ${votes.length === 1 ? 'vote' : 'votes'} of “${round.question}”.`);
    } catch (err) {
      setNote(`The votes were not downloaded: ${(err as Error).message}`);
    } finally {
      setExporting(false);
    }
  };

  /** Remove it from the list. Its answers stay, under Earlier questions; a live one stops first
   *  (R10). Whether it is live is asked of the provider at the press, not read off this page:
   *  another operator may have put it live since this page last refreshed. */
  const remove = async (q: ShowQuestion) => {
    const now = await backend.rounds().catch(() => null);
    if (!now) {
      setNote('The question was not deleted: its state could not be read. Try again.');
      return;
    }
    const open = now.find((r) => r.questionId === q.id && !r.closedAt);
    if (open && !(await stop(open))) {
      // Stop changed nothing because another question went live, which already closed this one
      // (R3): deleting it is then safe. Only a round still open keeps it in the list.
      const after = await backend.rounds().catch(() => null);
      if (!after || after.some((r) => r.id === open.id && !r.closedAt)) return;
    }
    const qaRound = q.type === 'qa' ? now.find((r) => r.questionId === q.id)?.id : undefined;
    if (await editList((list) => removeQuestion(list, q.id), 'The question was not deleted', qaRound)) {
      // A deleted quiz's points leave every leaderboard cue (AC-8).
      if (q.type === 'quiz' && q.revealed) followAndSay();
      if (selectedId === q.id) setSelectedId(null);
      if (questionFilter === `q:${q.id}`) setQuestionFilter(roundOf.get(q.id) ? 'earlier' : 'all');
    }
  };

  const select = (id: string) => {
    setSelectedId(id);
    setArmedClear(null);
    // An edit open on another question closes rather than hiding behind the new selection.
    if (composer?.editing && composer.editing.id !== id) setComposer(null);
    // An Open question's answers are its messages: the list below follows the selection.
    const q = questions.find((x) => x.id === id);
    if (q?.type === 'open' || q?.type === 'qa') setQuestionFilter(`q:${id}`);
  };

  const patch = (id: string, p: Parameters<AudienceBackend['update']>[1]) => void backend.update(id, p);

  /**
   * AN OPEN QUESTION'S ANSWERS ON AIR (issue #3425; control/answerStaging.ts). Only an approved
   * answer is written, read from the provider at the press, never from this page's copy.
   */
  const [choosingStrip, setChoosingStrip] = useState<{ questionId: string; answerId: string | null } | null>(null);
  const writeStrip = (questionId: string, answer: AudienceSubmission | null, question: string, opts: { chosen?: string | null; adopt?: string | null; closeOnly?: boolean; holding?: string; qa?: { upvotes: string } } = {}) =>
    stageAnswerStrip(
      show,
      { questionId, answer: answer ? { id: answer.id, air: broadcastValues(answer) } : null, label: opts.qa ? questionLabel(question) : answerLabel(question), at: new Date().toISOString(), ...opts },
      resultDeps(setShows),
    );

  /** Rewrite a question's lower-third cue with its answer as the provider has it now: still
   *  approved, with its current name (an anonymise); no longer approved, or `null`, the cue is
   *  emptied. Writes only into a cue that exists. Resolves to the note, or null when nothing changed. */
  const rewriteStrip = (questionId: string, answerId: string | null): Promise<string | null> => {
    const run = async () => {
      const q = questions.find((x) => x.id === questionId);
      const round = roundOf.get(questionId);
      const fresh = answerId ? await backend.list().catch(() => null) : [];
      // Unreadable, the answer may be rejected: the cue is emptied rather than left holding it.
      const answer = answerId && fresh ? fresh.find((a) => a.id === answerId && a.status === 'approved' && a.broadcastBody.trim()) ?? null : null;
      const result = await writeStrip(questionId, answer, q?.text ?? round?.question ?? '', { closeOnly: true, holding: answerId ?? undefined });
      if (!fresh && result.ok && result.kind !== 'none') return 'The answers could not be read, so the lower third cue was emptied. Show the answer again once it is readable.';
      return result.ok && result.kind === 'none' ? null : result.message;
    };
    // One after another, each reading the answers when its turn comes, as the wall's rewrites do.
    const next = stripQueue.current.then(run, run);
    stripQueue.current = next.catch(() => null);
    return next;
  };
  const stripQueue = useRef<Promise<unknown>>(Promise.resolve());

  /** After a reject or an anonymise of an answer a lower third holds: that cue follows (#3425). */
  const answerChanged = async (id: string, p: Parameters<AudienceBackend['update']>[1]) => {
    // From the press on: a refresh the update itself starts leaves this answer to this page.
    following.current.add(id);
    try {
      try {
        await backend.update(id, p);
      } catch (err) {
        setNote(`The message was not changed: ${(err as Error).message}`);
        return;
      }
      // A hidden question leaves its cues with the press, not with a later reading (AC-5).
      if (p.status === 'rejected' && isQaRow(rows.find((x) => x.id === id))) await emptyHidden(new Set([id]));
      await followAnswerNow(id);
    } finally {
      following.current.delete(id);
    }
  };

  /** The lower thirds holding this answer, and its question's wall, written again from the
   *  provider's state now. */
  const followAnswer = async (id: string) => {
    following.current.add(id);
    try {
      await followAnswerNow(id);
    } finally {
      following.current.delete(id);
    }
  };
  const followAnswerNow = async (id: string) => {
    const said = await followStrips(id);
    if (cueHolds(show.id, new Set([id]))) await rewordRows(((await backend.list().catch(() => null)) ?? []).filter((r) => r.id === id));
    // The wall written from this answer's round follows, when the answer was approved (so it could
    // be on it): written again from that round's approved answers now.
    const row = rows.find((x) => x.id === id);
    const questionId = rounds.find((r) => r.id === row?.roundId)?.questionId;
    const current = loadShows().find((x) => x.id === show.id) ?? show;
    if (row?.status === 'approved' && questionId && row.roundId && wallRoundOf(current, questionId) === row.roundId) said.push(await rewriteWall(questionId, { keep: (x) => x !== id }));
    const words = said.filter(Boolean).join(' ');
    if (words) setNote(words);
  };

  /** The approved answers' on-air values, in wall order, from a provider reading. */
  const wallAnswers = (fresh: readonly AudienceSubmission[], roundId: string | undefined) => approvedAnswers(fresh, roundId).map((a) => ({ ...broadcastValues(a), id: a.id }));

  const writeWall = (questionId: string, roundId: string, question: string, answers: Parameters<typeof stageAnswerWall>[1]['answers'], opts: { chosen?: string | null; adopt?: string | null; closeOnly?: boolean } = {}) =>
    stageAnswerWall(
      show,
      { questionId, roundId, question, answers, label: wallLabel(question), at: new Date().toISOString(), ...opts },
      resultDeps(setShows),
    );

  /** Rewrites of a wall run one after another, each reading the answers when its turn comes, so
   *  two quick rejects cannot land out of order and leave the earlier reading on the cue. */
  const wallQueue = useRef<Promise<unknown>>(Promise.resolve());

  /** Rewrite an existing answer wall cue (never adds one) from the approved answers now, keeping a
   *  card the operator retyped for an answer that did not change (`wallRewrite`; `before` is the
   *  reading a wall that records no cards matches its lines against). A card of an answer the
   *  reading leaves out is kept unless `on.keep` says no (a Clear, the answer being followed).
   *  When the answers cannot be read, its cards are emptied rather than kept. Resolves to the note, or null. */
  const rewriteWall = (questionId: string, on: { before?: readonly AudienceSubmission[] | null; keep?: (answerId: string) => boolean } = {}): Promise<string | null> => {
    const run = async () => {
      // The round the wall was written from (its receipt), its question as that round asked it.
      const roundId = wallRoundOf(loadShows().find((x) => x.id === show.id) ?? show, questionId);
      if (!roundId) return null;
      const round = rounds.find((r) => r.id === roundId);
      const fresh = await backend.list().catch(() => null);
      // The cue as stored now, after the read: a card typed meanwhile is the one kept.
      const stored = loadShows().find((x) => x.id === show.id) ?? show;
      const cards = fresh ? wallRewrite(stored, questionId, roundId, fresh, on.before !== undefined ? on.before : lastReading.current, (r) => broadcastValues(r), on.keep) : [];
      const result = await writeWall(questionId, roundId, round?.question ?? '', cards, { closeOnly: true });
      if (!fresh && result.ok && result.kind !== 'none') return 'The answers could not be read, so the answer wall cue was emptied. Add it again once they are readable.';
      return result.ok && result.kind === 'none' ? null : result.message;
    };
    const next = wallQueue.current.then(run, run);
    wallQueue.current = next.catch(() => null);
    return next;
  };

  /** The words typed over a Questions and answers' question. Phones show an approved one, so a change
   *  is saved when the operator leaves the box or the page, never half-typed (useDeferredEdits).
   *  `sent` keeps the box on the new words until the reading that carries them. */
  const [sent, setSent] = useState<Record<string, { text: string; saved: boolean }>>({});
  useEffect(() => {
    setSent((prev) => {
      const left = Object.entries(prev).filter(([, e]) => !e.saved);
      return left.length === Object.keys(prev).length ? prev : Object.fromEntries(left);
    });
  }, [rows]);
  const qaKey = (id: string, field: 'broadcastAuthor' | 'broadcastBody') => `${field}:${id}`;
  const qaEdits = useDeferredEdits((key, text) => {
    const cut = key.indexOf(':');
    const id = key.slice(cut + 1);
    const words = { text, saved: false };
    setSent((prev) => ({ ...prev, [key]: words }));
    void backend.update(id, { [key.slice(0, cut)]: text }).then(
      () => {
        setSent((prev) => (prev[key] === words ? { ...prev, [key]: { text, saved: true } } : prev));
        void followAnswer(id);
      },
      (err: Error) => {
        setSent((prev) => (prev[key] === words ? Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)) : prev));
        setNote(`The message was not changed: ${err.message}`);
      },
    );
  }, { settle: false });
  const boxText = (row: AudienceSubmission, field: 'broadcastAuthor' | 'broadcastBody') => {
    const key = qaKey(row.id, field);
    return qaEdits.text(key, sent[key]?.text ?? row[field]);
  };
  /** A reject or an anonymise made elsewhere (another device, a presenter or chat source) arrives
   *  only as a refreshed answer list: each lower third it leaves stale is rewritten as this page's
   *  own reject or anonymise would (#3448; control/answerStaging.ts `staleStrips`). */
  useEffect(() => {
    if (!readRows.current) return;
    const before = lastReading.current;
    lastReading.current = rows;
    const current = loadShows().find((x) => x.id === show.id) ?? show;
    // Each change is tried once: a cue the rewrite cannot clear (a bound field, a graphic that no
    // longer takes messages) says so once rather than on every reading.
    // The key holds the cue's staging, so showing the answer again (a re-approve, then Show) is a
    // new attempt.
    const held = rows.filter((r) => qaEdits.dirty(qaKey(r.id, 'broadcastAuthor')) || qaEdits.dirty(qaKey(r.id, 'broadcastBody')));
    const typing = new Set([...editTimers.current.keys(), ...following.current, ...held.map((r) => r.id)]);
    void rewordRows(rows.filter((r) => !typing.has(r.id) && before?.some((b) => b.id === r.id && b.broadcastBody !== r.broadcastBody)));
    const stale = staleStrips(current, before, rows, (r) => broadcastValues(r), typing).filter((s) => {
      if (stripTried.current.get(s.questionId) === s.key) return false;
      stripTried.current.set(s.questionId, s.key);
      return true;
    });
    // The wall written from the answer's round follows the same way (#3499; `staleWalls`).
    const walls = staleWalls(current, before, rows, (r) => broadcastValues(r), typing).filter((w) => {
      if (wallTried.current.get(w.questionId) === w.key) return false;
      wallTried.current.set(w.questionId, w.key);
      return true;
    });
    if (!stale.length && !walls.length) return;
    void Promise.all([
      ...stale.map((s) => rewriteStrip(s.questionId, s.answerId).catch((err: Error) => `The lower third was not written: ${err.message}`)),
      ...walls.map((w) => rewriteWall(w.questionId, { before }).catch((err: Error) => `The answer wall was not written: ${err.message}`)),
    ]).then((said) => {
      const words = said.filter(Boolean).join(' ');
      if (words) setNote(words);
    });
    // Only a new reading runs it; the rewrite reads everything else when its turn comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  /** A Clear made elsewhere arrives as the round's revision moving on: that question's lower third
   *  and wall are emptied as this page's own Clear empties them (#3499; `clearedQuestions`). */
  useEffect(() => {
    const before = lastRounds.current;
    lastRounds.current = rounds;
    const current = loadShows().find((x) => x.id === show.id) ?? show;
    const due = clearedQuestions(before, rounds).filter((c) => {
      if (clearing.current.has(c.questionId) || (clearFollowed.current.get(c.roundId) ?? 0) >= c.revision) return false;
      clearFollowed.current.set(c.roundId, c.revision);
      return true;
    });
    if (!due.length) return;
    void Promise.all(
      due.flatMap((c) => {
        // A lower third holding an answer of another count of the question keeps it.
        const held = stripAnswerId(current, c.questionId);
        const heldRound = held ? rows.find((r) => r.id === held)?.roundId : undefined;
        return [
          held && (!heldRound || heldRound === c.roundId) ? rewriteStrip(c.questionId, null).catch((err: Error) => `The lower third was not written: ${err.message}`) : null,
          wallRoundOf(current, c.questionId) === c.roundId ? rewriteWall(c.questionId, { keep: () => false }).catch((err: Error) => `The answer wall was not written: ${err.message}`) : null,
          qaRounds.has(c.roundId) ? emptyCleared(c.questionId, c.roundId, c.roundId) : null,
        ];
      }),
    ).then((said) => {
      const words = said.filter(Boolean).join(' ');
      if (words) setNote(words);
    });
    // Only a new reading of the rounds runs it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rounds]);

  /** "Add answer wall to rundown": every approved answer, one card each. The first press asks
   *  where (the production's answer walls, or the catalog's); the pick is remembered. */
  const [choosingWall, setChoosingWall] = useState<string | null>(null);
  const addWall = async (q: ShowQuestion, round: AudienceRound, on: PickOn = {}) => {
    if (!takeTurn()) return;
    try {
      // The answers first: a design brought in for a wall that then has nothing to show would
      // leave its sample cards behind as a takeable cue.
      const fresh = await backend.list().catch(() => null);
      if (!fresh) {
        setNote('The answers could not be read, so nothing was written. Try again.');
        return;
      }
      const answers = wallAnswers(fresh, round.id);
      if (!answers.some((a) => a.body.trim())) {
        setNote('No answer is approved now, so nothing was written.');
        return;
      }
      let chosen = on.graphicId ?? null;
      let adopt: string | null = null;
      const made = await bringIn(show, on);
      if (made) {
        if (made.shows) setShows(made.shows);
        if (made.error || !made.graphicId) {
          setNote(`The answer wall was not added: ${made.error}`);
          return;
        }
        chosen = made.graphicId;
        adopt = made.cueId;
      } else adopt = storedSeededCue(show, wallDestinationOf(show, q.id)?.graphicId);
      const result = await writeWall(q.id, round.id, round.question, answers, { chosen, adopt });
      if (!result.ok && result.choose) {
        setChoosingWall(q.id);
        setNote(null);
        return;
      }
      setChoosingWall(null);
      setNote(result.message);
      // A reject that landed while this press was writing found no wall cue yet: read once more
      // now that the cue exists, and write it again if the approved answers changed.
      if (result.ok) {
        const again = await backend.list().catch(() => null);
        if (!again || JSON.stringify(wallAnswers(again, round.id)) !== JSON.stringify(answers)) {
          const said = await rewriteWall(q.id);
          if (said) setNote(said);
        }
      }
    } finally {
      endTurn();
    }
  };

  /** A broadcast name or text edit (typed, so one write per keystroke): once typing pauses or the
   *  box loses focus, and the edit is saved, the lower third holding this answer and the wall of
   *  its round (when it is approved) follow, so a moderation fix reaches them. */
  const editTimers = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; run: () => void }>());
  // Leaving the page runs what is pending rather than dropping it: the edit is already saved, and
  // a cue left with the old wording would never be reconciled.
  useEffect(() => {
    const pending = editTimers.current;
    return () => [...pending.values()].forEach((e) => {
      clearTimeout(e.timer);
      e.run();
    });
  }, []);
  const editAnswer = (id: string, p: Parameters<AudienceBackend['update']>[1]) => {
    const saved = backend.update(id, p).then(() => true, () => false);
    clearTimeout(editTimers.current.get(id)?.timer);
    const run = () => {
      editTimers.current.delete(id);
      void saved.then((ok) => (ok ? followAnswer(id) : undefined));
    };
    editTimers.current.set(id, { timer: setTimeout(run, 700), run });
  };
  const typeBox = (row: AudienceSubmission, field: 'broadcastAuthor' | 'broadcastBody', text: string) =>
    isQaRow(row) ? qaEdits.type(qaKey(row.id, field), text) : editAnswer(row.id, { [field]: text });
  const leaveBox = (id: string) => {
    qaEdits.flush();
    flushEdit(id);
  };
  /** Leaving the box follows at once rather than after the pause. */
  const flushEdit = (id: string) => {
    const pending = editTimers.current.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.run();
  };

  /** Every lower third holding this answer is rewritten from the provider's state now, a deleted
   *  question's included (its answers stay, under Earlier questions). */
  const followStrips = async (id: string): Promise<(string | null)[]> => {
    const current = loadShows().find((x) => x.id === show.id) ?? show;
    const said: (string | null)[] = [];
    for (const key of Object.keys(current.resultCues ?? {})) {
      if (!key.endsWith('#strip')) continue;
      const questionId = key.slice(0, -'#strip'.length);
      if (stripAnswerId(current, questionId) === id) said.push(await rewriteStrip(questionId, id));
    }
    return said;
  };

  /** Approve exactly these answers, the ones the operator saw, each awaited, and only those still
   *  waiting at the press: one rejected meanwhile in another tab stays rejected. */
  const approveAnswers = async (ids: string[]) => {
    if (!takeTurn()) return;
    try {
      const fresh = await backend.list().catch(() => null);
      if (!fresh) {
        setNote('The answers could not be read, so nothing was approved. Try again.');
        return;
      }
      const waiting = new Set(fresh.filter((r) => r.status === 'new').map((r) => r.id));
      const now = ids.filter((id) => waiting.has(id));
      const failed = (await Promise.allSettled(now.map((id) => backend.update(id, { status: 'approved' })))).filter((r) => r.status === 'rejected').length;
      const skipped = ids.length - now.length;
      setNote(
        failed
          ? `${failed} of ${now.length} ${now.length === 1 ? 'answer was' : 'answers were'} not approved. Try again.`
          : skipped
            ? `${skipped} ${skipped === 1 ? 'answer was' : 'answers were'} not waiting any more, so ${skipped === 1 ? 'it was' : 'they were'} left as they are.`
            : null,
      );
    } finally {
      endTurn();
    }
  };

  /** Put one approved answer on the question's lower-third cue: the first press asks where (the
   *  graphics that take a message, or a Q&A card), and the pick is remembered as where messages go.
   *  A Questions and answers' question goes with its upvotes, on a graphic that shows them, and
   *  `answerId` is null to prepare its cue before any is approved. */
  const showAnswer = async (q: ShowQuestion, asked: AudienceRound | undefined, answerId: string | null, on: PickOn = {}) => {
    if (!takeTurn()) return;
    try {
      const isQa = q.type === 'qa';
      const top = isQa ? await topQuestions(q) : null;
      const fresh = isQa ? top?.ranked ?? null : await backend.list().catch(() => null);
      if (!fresh) {
        setNote(`The ${isQa ? 'questions' : 'answers'} could not be read, so nothing was written. Try again.`);
        return;
      }
      const roundId = top ? top.roundId : asked?.id;
      const answer = answerId ? approvedAnswers(fresh, roundId).find((a) => a.id === answerId && a.broadcastBody.trim()) ?? null : null;
      if (answerId ? !answer : !isQa || fresh.length > 0) {
        setNote(answerId || !isQa ? `That ${isQa ? 'question' : 'answer'} is not approved now, so nothing was written.` : 'A question was approved meanwhile, so nothing was written. Press again.');
        return;
      }
      let chosen = on.graphicId ?? null;
      let adopt: string | null = null;
      const made = await bringIn(show, on);
      if (made) {
        if (made.shows) setShows(made.shows);
        if (made.error || !made.graphicId) {
          setNote(`${on.saved ? 'The design' : on.board} was not added: ${made.error}`);
          return;
        }
        chosen = made.graphicId;
        adopt = made.cueId;
      } else adopt = storedSeededCue(show, stripDestinationOf(show, q.id, isQa)?.graphicId);
      const base = made?.shows?.find((x) => x.id === show.id) ?? show;
      const dest = chosen ?? stripDestinationOf(base, q.id, isQa)?.graphicId ?? null;
      const refused = dest ? destinationRefusal(base, dest) : null;
      if (refused) {
        setChoosingStrip({ questionId: q.id, answerId });
        setNote(refused);
        return;
      }
      const result = await writeStrip(q.id, answer, asked?.question ?? q.text, { chosen, adopt, ...(top ? { qa: { upvotes: answer ? top.count(answer.id) : '' } } : {}) });
      if (!result.ok && result.choose) {
        setChoosingStrip({ questionId: q.id, answerId });
        setNote(null);
        return;
      }
      setChoosingStrip(null);
      setNote(result.message);
      // A reject that landed while this press was writing found no cue holding the answer yet:
      // read it once more now the cue holds it, and empty the cue if it is no longer approved.
      if (result.ok && answerId) {
        const again = await backend.list().catch(() => null);
        if (!again || !approvedAnswers(again, roundId).some((a) => a.id === answerId)) {
          const said = await rewriteStrip(q.id, answerId);
          if (said) setNote(said);
        }
      }
    } finally {
      endTurn();
    }
  };

  /** A Questions and answers as the provider and the stored production have it now: its approved
   *  questions in result order and each one's upvotes as the graphic shows them (empty while they are
   *  switched off). Null when it cannot be read. No round yet, before Go live, is no questions. */
  const topQuestions = async (q: ShowQuestion): Promise<{ roundId: string; revision: number; ranked: AudienceSubmission[]; count: (id: string) => string } | null> => {
    const [latest, fresh] = await Promise.all([latestRoundOf(q), backend.list().catch(() => null)]);
    // A question this page has seen asked and the provider now reports never asked is a failed read.
    if (!latest || !fresh || (!latest.round && roundOf.has(q.id))) return null;
    const roundId = latest.round?.id ?? '';
    const now = showQuestions(loadShows().find((x) => x.id === show.id) ?? show).find((x) => x.id === q.id) ?? q;
    const upvotes = now.upvotes !== false;
    const counts = upvotes && roundId ? await backend.questionUpvotes(roundId).catch(() => null) : {};
    if (!counts) return null;
    return { roundId, revision: latest.round?.revision ?? 0, ranked: rankQuestions(fresh, roundId, { upvotes, counts, order: now.order }), count: (id) => (upvotes ? String(counts[id] ?? 0) : '') };
  };

  /** "Add top questions to rundown" (AC-6): the first approved questions, as many as the graphic has
   *  rows, onto the question's one board cue. Nothing airs. */
  const [choosingTop, setChoosingTop] = useState<string | null>(null);
  const addTopQuestions = async (q: ShowQuestion, on: PickOn = {}) => {
    if (!takeTurn()) return;
    try {
      // Read first: a design brought in with nothing to write would leave its sample questions behind.
      const top = await topQuestions(q);
      if (!top) {
        setNote('The questions could not be read, so nothing was written. Try again.');
        return;
      }
      const made = await bringIn(show, on);
      if (made?.shows) setShows(made.shows);
      if (made && (made.error || !made.graphicId)) {
        setNote(`The board was not added: ${made.error}`);
        return;
      }
      const written = top.ranked.map((r) => ({ id: r.id, body: broadcastValues(r).body, upvotes: top.count(r.id) }));
      const result = await stageQuestionBoard(
        show,
        {
          questionId: q.id,
          roundId: top.roundId,
          heading: q.text,
          questions: written,
          label: topQuestionsLabel(q.text),
          at: new Date().toISOString(),
          chosen: made?.graphicId ?? on.graphicId ?? null,
          adopt: made ? made.cueId : storedSeededCue(show, boardDestinationOf(show, q.id)?.graphicId),
        },
        resultDeps(setShows),
      );
      setChoosingTop(!result.ok && result.choose ? q.id : null);
      setNote(!result.ok && result.choose ? null : result.message);
      // One hidden, reworded or cleared while this press was writing found no row of it yet: read once
      // more, and follow it. When that read fails nothing approved is emptied. A question missing from
      // the reading was cleared only if the round moved on too.
      if (result.ok && written.length) {
        const [again, after] = await Promise.all([backend.list().catch(() => null), latestRoundOf(q)]);
        if (again) {
          const now = new Map(again.map((r) => [r.id, r]));
          const moved = after !== null && (after.round?.id !== top.roundId || after.round.revision !== top.revision);
          await emptyHidden(new Set(written.map((w) => w.id).filter((id) => (now.has(id) ? now.get(id)!.status !== 'approved' : moved))));
          await rewordRows(again.filter((r) => written.some((w) => w.id === r.id && w.body !== broadcastValues(r).body)));
        }
      }
    } finally {
      endTurn();
    }
  };

  /** The operator's Add results press puts the production's join link into a result cue whose
   *  graphic has a Join link field (a vote board with a QR layer, #3422), read for the join name as
   *  stored when the write runs. Where this page offers no link (unpublished, or a build with no
   *  backend), the field is left alone, as Add Join card does. */
  const linkForResult = live ? joinPageUrl : undefined;

  /** Write a question's result through the one staging function (control/resultStaging.ts). */
  const writeResult = (
    round: AudienceRound,
    tally: AudienceTally,
    opts: { closed: boolean; closeOnly?: boolean; chosen?: string | null; adopt?: string | null },
  ): Promise<ResultOutcome> =>
    stageResults(
      show,
      {
        questionId: round.questionId!,
        round,
        tally,
        closed: opts.closed,
        liveFigures,
        label: resultLabel(round.question),
        chosen: opts.chosen,
        adopt: opts.adopt,
        closeOnly: opts.closeOnly,
      },
      resultDeps(setShows),
    );

  /**
   * "Add results to rundown" (AC-9; Rules S1 to S9): the counts become the values of the
   * question's one result cue, on the remembered result graphic. A second press, a reload, another
   * tab or a second operator updates that same cue; a deleted cue or a graphic without the fields
   * gets a new one, and the note says so. With nowhere remembered, the operator chooses (S5): one of
   * the production's result graphics, or a catalog vote board, added with its one cue. Nothing airs.
   *
   * BEFORE THE QUESTION GOES LIVE (#3423) the cue is added with the question's own words and every
   * option at 0, so the show can be prepared before the stream. Whether it has gone live is read
   * from the provider at the press, never this page's copy: another tab may have opened it, and its
   * real counts must not be written over with zeros. Once live, the counts follow the vote on the
   * production page (control/resultFollow.ts).
   */
  const addResults = async (q: ShowQuestion, on: PickOn = {}) => {
    if (!takeTurn()) return;
    try {
      const asked = await latestRoundOf(q);
      if (!asked) {
        setNote('The counts could not be read, so nothing was written. Try again.');
        return;
      }
      let chosen = on.graphicId ?? null;
      let adopt: string | null;
      const made = await bringIn(show, on);
      if (made) {
        if (made.shows) setShows(made.shows);
        if (made.error || !made.graphicId) {
          setNote(`The vote board was not added: ${made.error}`);
          return;
        }
        chosen = made.graphicId;
        adopt = made.cueId;
      } else {
        const fit = voteFitOf(q);
        adopt = storedSeededCue(show, resultDestinationOf(show, q.id, fit.kind, fit.options)?.graphicId);
      }
      const round = asked.round;
      // A question this page has seen asked that the provider now reports never asked is a read
      // that came back empty, not a question to prepare at zero.
      if (!round && roundOf.has(q.id)) {
        setNote('The counts could not be read, so nothing was written. Try again.');
        return;
      }
      if (!round) {
        await addResultsBeforeLive(q, chosen, adopt);
        return;
      }
      // The round and its counts as the provider has them NOW, after every other wait of this
      // press (S28). A reading that fails writes nothing: this page's last reading is never written.
      const read = async () => {
        const now = (await backend.rounds().catch(() => null))?.find((r) => r.id === round.id) ?? null;
        const tally = now ? await backend.tally(round.id).catch(() => null) : null;
        return now && tally ? { round: now, tally } : null;
      };
      const fresh = await read();
      if (!fresh) {
        setNote('The counts could not be read, so nothing was written. Try again.');
        return;
      }
      const result = await stageResults(
        show,
        {
          questionId: q.id,
          round: fresh.round,
          tally: fresh.tally,
          closed: fresh.round.closedAt !== null,
          liveFigures,
          label: resultLabel(fresh.round.question),
          chosen,
          adopt,
          joinLink: linkForResult,
        },
        {
          ...resultDeps(setShows),
          // S29: once the write landed, the round is read again; closed meanwhile, it is finalised.
          recheck: async () => {
            const again = await read();
            return again ? { closed: again.round.closedAt !== null, tally: again.tally } : null;
          },
        },
      );
      if (!result.ok && result.choose) {
        setChoosingResult(q.id);
        setNote(result.message === 'Choose where results go.' ? null : result.message);
        return;
      }
      setChoosingResult(null);
      setNote(result.message);
    } finally {
      endTurn();
    }
  };

  /** A question's newest round as the provider has it now (null: never asked), or null when the
   *  rounds cannot be read. */
  const latestRoundOf = async (q: ShowQuestion): Promise<{ round: AudienceRound | null } | null> => {
    const rounds = await backend.rounds().catch(() => null);
    return rounds ? { round: rounds.filter((r) => r.questionId === q.id).pop() ?? null } : null;
  };

  /** The result cue of a question that has never gone live: its words, every option at 0, saying
   *  neither open nor closed. Read again after every wait, as a live press is (S28, S29). */
  const addResultsBeforeLive = async (q: ShowQuestion, chosen: string | null, adopt: string | null) => {
    // Gone live meanwhile (another tab, another operator): its counts are not written over with zeros.
    const now = await latestRoundOf(q);
    if (!now || now.round) {
      setNote(now ? `“${q.text}” went live meanwhile, so nothing was written. Press Add results to rundown again.` : 'The counts could not be read, so nothing was written. Try again.');
      return;
    }
    const options = voteOptions(q);
    const result = await stageResults(
      show,
      {
        questionId: q.id,
        round: { question: q.text, options },
        tally: { counts: options.map(() => 0), total: 0 },
        closed: false,
        liveFigures,
        label: resultLabel(q.text),
        chosen,
        adopt,
        notYet: true,
        joinLink: linkForResult,
      },
      {
        ...resultDeps(setShows),
        // Gone live and stopped while this write was out: the closing write follows it at once.
        recheck: async () => {
          const again = await latestRoundOf(q);
          if (!again?.round?.closedAt) return again ? { closed: false, tally: { counts: options.map(() => 0), total: 0 } } : null;
          const tally = await backend.tally(again.round.id).catch(() => null);
          return tally ? { closed: true, tally } : null;
        },
      },
    );
    if (!result.ok && result.choose) {
      setChoosingResult(q.id);
      setNote(result.message === 'Choose where results go.' ? null : result.message);
      return;
    }
    setChoosingResult(null);
    setNote(result.ok && result.kind === 'added' ? `${result.message} Its counts follow the vote once the question is live.` : result.message);
  };

  /**
   * "Add word cloud to rundown" (AC-14; W6, W7): a snapshot of the Word question's shown words, most
   * first, becomes the values of its one word cloud cue. Hidden words are never in it. A second
   * press, a reload or another tab updates that same cue; with nowhere remembered the operator
   * chooses one of the production's word clouds, or the catalog's, added with its one cue. Nothing airs.
   */
  const addWordCloud = async (q: ShowQuestion, round: AudienceRound, on: PickOn = {}) => {
    if (!takeTurn()) return;
    try {
      // The panel has not read this round's words yet (a reload during the round, a read that
      // failed): it has shown the operator none, so a write now would be an empty cloud over the
      // cue. This press only reads and lists them; the next one stages what is listed (W10).
      if (!(round.id in wordTallies)) {
        const list = await backend.wordCounts(round.id).catch(() => null);
        if (list) setWordTallies((prev) => ({ ...prev, [round.id]: list }));
        setNote(list ? 'The words are listed now and nothing was written. Press again to add them.' : 'The words could not be read, so nothing was written. Try again.');
        return;
      }
      let chosen = on.graphicId ?? null;
      let adopt: string | null = null;
      const made = await bringIn(show, on);
      if (made) {
        if (made.shows) setShows(made.shows);
        if (made.error || !made.graphicId) {
          setNote(`The word cloud was not added: ${made.error}`);
          return;
        }
        chosen = made.graphicId;
        adopt = made.cueId;
      } else adopt = storedSeededCue(show, wordDestinationOf(show, q.id)?.graphicId);
      // The words as the provider counts them NOW, every one of them (like S28): a reading that
      // fails writes nothing.
      const list = await backend.wordCounts(round.id).catch(() => null);
      if (!list) {
        setNote('The words could not be read, so nothing was written. Try again.');
        return;
      }
      // The hidden words as stored now, so a word hidden in another tab stays off the cue.
      // A question still in the stored list decides, an empty list included: another tab may have
      // shown its last hidden word. Only a question gone from it keeps this page's reading. The write
      // itself then takes off every word hidden on the record it lands on (W11).
      const stored = loadShows().find((x) => x.id === show.id) ?? show;
      const now = showQuestions(stored).find((x) => x.id === q.id);
      const hidden = now ? now.hidden ?? [] : q.hidden ?? [];
      // Only the words the operator has seen (W10): fresh counts for the words the panel shows. A
      // word that arrived since the panel last read waits for the next press, after it is listed.
      const seen = new Set(countWordTallies(wordTallies[round.id] ?? []).map((w) => w.key));
      const fresh = countWordTallies(list, hidden);
      const counts = fresh.filter((w) => seen.has(w.key));
      const unseen = fresh.filter((w) => !seen.has(w.key) && !w.hidden).length;
      setWordTallies((prev) => ({ ...prev, [round.id]: list }));
      const result = await stageWords(
        show,
        { questionId: q.id, question: round.question, counts, label: wordCloudLabel(round.question), chosen, adopt },
        resultDeps(setShows),
      );
      if (!result.ok && result.choose) {
        setChoosingResult(q.id);
        setNote(result.message === 'Choose where the word cloud goes.' ? null : result.message);
        return;
      }
      setChoosingResult(null);
      setNote(
        result.ok && unseen
          ? `${result.message} ${unseen} newer ${unseen === 1 ? 'word is' : 'words are'} listed now and not on the cue; press again to add ${unseen === 1 ? 'it' : 'them'}.`
          : result.message,
      );
    } finally {
      endTurn();
    }
  };

  /** Hide a word from the word cloud, or show it again (W6). Hiding also takes it off the question's
   *  word cloud cue, in the same write, so a word hidden after the press never airs. */
  const hideWord = async (q: ShowQuestion, key: string, hide: boolean) => {
    // Any cue the scrub changed, the question's own or one it does not map (a copy, one left by
    // Change), compared on the record before and after the write.
    const cuesOf = (list: Show[]) => JSON.stringify(list.find((x) => x.id === show.id)?.cues ?? []);
    const before = cuesOf(loadShows());
    const { shows, kept } = keptWrite(() => setShowWordHidden(show.id, q.id, key, hide));
    setShows(shows);
    const failure = await kept;
    if (failure) setNote(`${hide ? 'The word was not hidden' : 'The word was not shown again'}: ${failure}`);
    // A cue already on air keeps what it showed until the operator's Update (W8): say so.
    else if (hide && cuesOf(shows) !== before) {
      // Companion runs the published copy of the cues, which changes only with a publish, as for
      // any cue edit.
      setNote(
        `Hidden, and taken off the word cloud cue. If the cloud is on air, press Update to take the word off air too.${
          show.hostedSlug ? ' Publish again so Companion drops it as well.' : ''
        }`,
      );
    }
  };

  /** Change: ask again where results go (S5, S16). Nothing is forgotten until a graphic is
   *  picked, so Cancel keeps the remembered one. */
  const changeResultTarget = (questionId: string) => setChoosingResult(questionId);

  /** Rounds whose question has left the list: their messages are "Earlier questions" (R10). */
  const earlierRounds = useMemo(() => {
    const listed = new Set(questions.map((q) => q.id));
    return new Set(rounds.filter((r) => r.kind === 'open' && (!r.questionId || !listed.has(r.questionId))).map((r) => r.id));
  }, [questions, rounds]);

  const byQuestion = useMemo(() => {
    if (questionFilter === 'all') return rows;
    if (questionFilter === 'none') return rows.filter((r) => !r.roundId && !isNickname(r));
    if (questionFilter === 'nicknames') return rows.filter(isNickname);
    if (questionFilter === 'earlier') return rows.filter((r) => r.roundId && earlierRounds.has(r.roundId));
    const round = roundOf.get(questionFilter.slice(2));
    return round ? rows.filter((r) => r.roundId === round.id) : [];
  }, [rows, questionFilter, earlierRounds, roundOf]);

  const shown = useMemo(() => {
    const ordered = [...byQuestion].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (filter === 'inbox') return ordered.filter((r) => r.status === 'new');
    if (filter === 'approved') return ordered.filter((r) => r.status === 'approved' && !r.usedAt);
    if (filter === 'shortlist') return ordered.filter((r) => r.shortlisted);
    return ordered;
  }, [byQuestion, filter]);

  const counts = {
    inbox: byQuestion.filter((r) => r.status === 'new').length,
    approved: byQuestion.filter((r) => r.status === 'approved' && !r.usedAt).length,
    shortlist: byQuestion.filter((r) => r.shortlisted).length,
    all: byQuestion.length,
  };

  /** Where messages go, once chosen (Show.messageTarget), and what could take them. */
  const destinations = useMemo(() => messageDestinations(show), [show]);
  const target = rememberedDestination(show);
  /** The row whose Prepare is asking where messages go - the first prepare, or with no target. */
  const [choosing, setChoosing] = useState<string | null>(null);
  /** The candidate being prepared: its buttons are off until the save settles. */
  const [preparing, setPreparing] = useState<string | null>(null);
  const [pasteName, setPasteName] = useState('');
  const [pasteBody, setPasteBody] = useState('');
  /** Where a paste files (R13): the live Open question by default, or none. */
  const [pasteTo, setPasteTo] = useState<'live' | 'none'>('live');
  const pasteRound = pasteTo === 'live' && liveRound?.kind === 'open' ? liveRound : null;
  /** A paste is being added: on a published production that is a server call, and a second
   *  press meanwhile would add the message twice. */
  const [pasting, setPasting] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(() => (show.sources ?? []).some((s) => s.kind === 'youtube' || s.kind === 'sheet'));

  /** Paste: the message joins the inbox as a candidate, like any other, and airs only as a cue. */
  const addPasted = () => {
    if (!pasteBody.trim() || pasting) return;
    setPasting(true);
    backend
      .addCandidates([{ author: pasteName, body: pasteBody, source: 'Pasted', roundId: pasteRound?.id ?? null }])
      .then(() => {
        setPasteName('');
        setPasteBody('');
        setFilter('inbox');
        setNote(null);
      })
      .catch((err: Error) => setNote(`The message was not kept: ${err.message}`))
      .finally(() => setPasting(false));
  };

  const chooseTarget = async (graphicId: string | null): Promise<boolean> => {
    const { shows, kept } = keptWrite(() => setShowMessageTarget(show.id, graphicId));
    setShows(shows);
    const failure = await kept;
    if (failure) setNote(`Where messages go was not saved: ${failure}`);
    return !failure;
  };

  /**
   * THE ONE EXIT: a message becomes an ordinary cue through `stageMessage`, the function the cue
   * editor's Fill uses too. The destination is NAMED on the button and was CHOSEN by the operator;
   * with nothing able to hold a message, the choice offers the Q&A cards instead. The candidate is
   * marked used only once the cue's durable write has landed.
   */
  const prepare = async (
    row: AudienceSubmission,
    on: PickOn & { again?: boolean } = {},
  ) => {
    if (preparing) return;
    let graphicId = on.graphicId ?? target?.graphicId ?? null;
    if (!graphicId && !on.board && !on.saved) {
      setChoosing(row.id);
      return;
    }
    setPreparing(row.id);
    prepares.current.now = row.id;
    try {
      let base = show;
      let cueId: string | undefined;
      // The resolved destination, the remembered one included, so a retry fills a copy's seed (R2).
      const made = await bringIn(show, on.saved || on.board ? on : { graphicId: graphicId ?? undefined });
      if (made) {
        if (made.shows) setShows(made.shows);
        if (made.error || !made.graphicId || !made.shows) {
          setNote(`${on.saved ? 'The design' : on.board} was not added: ${made.error}`);
          return;
        }
        graphicId = made.graphicId;
        cueId = made.cueId ?? undefined;
        base = made.shows.find((x) => x.id === show.id) ?? show;
      }
      if (graphicId !== (show.messageTarget ?? null) && !(await chooseTarget(graphicId))) return;
      setChoosing(null);
      const result = await stageMessage(
        base,
        { id: row.id, usedAt: row.usedAt, air: broadcastValues(row) },
        { graphicId: graphicId!, cueId, again: on.again, sample: cueId !== undefined },
        stagingDeps(backend, setShows),
      );
      setNote(result.ok ? preparedNote(result) : result.message);
    } catch (err) {
      setNote(`The message was not prepared: ${(err as Error).message}`);
    } finally {
      prepares.current.now = null;
      prepares.current.done += 1;
      setPreparing(null);
    }
  };

  /** Where messages go, as the row's first Prepare asks it: the production's compatible graphics,
   *  the saved designs that can hold a message, then the cards (D6). */
  const destinationChoice = (row: AudienceSubmission) => (
    <DesignPicker
      kind="message"
      items={pickerItems(show, library, 'message')}
      busy={!!preparing}
      onPick={(on) => void prepare(row, on)}
      onCancel={() => setChoosing(null)}
    />
  );

  const joinUrl = live && show.joinSlug ? joinPageUrl(show.joinSlug) : null;
  const joinQrSvg = useMemo(() => (joinUrl ? qrSvg(joinUrl) : null), [joinUrl]);
  /** The Join picker is open: several Join cards and none remembered, no Join card yet (a design
   *  to choose), or Change. */
  const [choosingJoin, setChoosingJoin] = useState(false);
  const joinItems = useMemo(() => pickerItems(show, library, 'join'), [show, library]);
  const resultItems = useMemo(() => pickerItems(show, library, 'results', selectedFit), [show, library, selectedFit]);
  const boardItems = useMemo(() => pickerItems(show, library, 'leaderboard'), [show, library]);

  // A nickname approved, rejected, edited or made anonymous (here, in another tab or by another
  // operator), and the first reading after Interaction opens: every leaderboard cue follows, so a
  // nickname that is not approved never stays takeable (AC-8).
  const nicknameKey = useMemo(
    () => JSON.stringify(rows.filter(isNickname).map((r) => [r.id, r.status, r.anonymize, r.broadcastBody])),
    [rows],
  );
  const lastNicknames = useRef<string | null>(null);
  useEffect(() => {
    // Until the list has been read, `rows` is the empty start, not a reading.
    if (!readRows.current) return;
    const before = lastNicknames.current;
    lastNicknames.current = nicknameKey;
    // The first reading follows too: a phone may have renamed itself while Interaction was closed.
    if (before === nicknameKey) return;
    followAndSay();
    // followLeaderboards reads the production as stored when it runs. `rows` is here so the first
    // reading runs even when its key equals the empty start's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nicknameKey, rows]);
  /** Where the selected question's Add results press would write, as the button names it. */
  const selectedDestination = selected ? resultDestinationOf(show, selected.id, selectedFit.kind, selectedFit.options) : null;
  const joinCard = joinCardOf(show);
  const joinCardName = typeof joinCard === 'string' && joinCard !== 'choose' ? show.graphics.find((g) => g.id === joinCard)?.name ?? null : null;
  /** A Join card with a Question field shows the selected question beside its code (#3422), so the
   *  button says which question goes with the link. */
  const joinCardGraphic = joinCardName ? show.graphics.find((g) => g.id === joinCard) : undefined;
  const joinAsks = selected && joinCardGraphic && joinQuestionField(joinCardGraphic.template.fields ?? []) ? selected.text : null;
  const joinButtonWords = joinAsks
    ? `Add Join card with “${shortQuestion(joinAsks)}” to rundown on ${joinCardName}`
    : joinCardName
      ? `Add Join card to rundown on ${joinCardName}`
      : 'Add Join card to rundown';

  /**
   * "Add Join card to rundown" (svg-template-library "Pickers and targets"): the production's
   * current link goes into its Join card's one Join cue (model/joinCues.ts). With one Join card
   * that card; with several, the operator picks once and it is remembered (`joinTarget`); with
   * none, the Join picker offers saved designs and the built-ins (the house card and the code
   * alone), and the pick adds one card with its one cue (`joinPress`). Nothing airs.
   */
  const addJoin = async (on: PickOn = {}) => {
    if (!joinUrl || qrBusy) return;
    let chosen = on.graphicId ?? null;
    if (!chosen && !on.saved && !on.board) {
      const press = joinPress(joinCardOf(show), joinItems);
      if (press === 'choose') {
        setChoosingJoin(true);
        return;
      }
      if (press) on = press;
    }
    setQrBusy(true);
    try {
      let adopt: string | null = null;
      const made = await bringIn(show, on);
      if (made) {
        if (made.shows) setShows(made.shows);
        if (made.error || !made.graphicId) {
          setNote(`The Join card was not added: ${made.error}`);
          return;
        }
        chosen = made.graphicId;
        adopt = made.cueId;
      } else {
        // The one Join card a pick added and a failed write left with its sample cue: fill it (#2683).
        const card = joinCardOf(show);
        adopt = storedSeededCue(show, card === 'choose' ? null : card);
      }
      const staged = keptWrite(() => stageShowJoin(show.id, joinUrl, { chosen, adopt, question: selected?.text ?? null }));
      setShows(staged.shows);
      const failure = await staged.kept;
      const { plan, cueId, question: asked } = staged.outcome();
      if (!failure && plan?.kind === 'choose') {
        setChoosingJoin(true);
        return;
      }
      setChoosingJoin(false);
      const written = plan && (plan.kind === 'update' || plan.kind === 'add') && cueId ? plan : null;
      const card = written ? staged.shows.find((x) => x.id === show.id)?.graphics.find((g) => g.id === written.graphicId) : undefined;
      const name = card?.name ?? 'the Join card';
      setNote(
        failure
          ? `The Join card cue was not saved: ${failure}`
          : written
            ? `✓ The Join card cue on “${name}” has ${asked ? `“${asked}” and ` : ''}the current link. Take it when you want it on air.`
            : 'No Join card cue was written: the production has no Join card now. Press Add Join card again.',
      );
    } finally {
      setQrBusy(false);
    }
  };

  /**
   * A NEW NAME LEAVES OLD CUES BEHIND (interaction spec, "Join card and QR layer"; #2320): a cue
   * keeps the link it was filled with, and the old one stops working. After a claim on this page,
   * one press moves the cues still leading to a name it gave up onto the current link
   * (model/joinCues.ts `relinkJoinCues`). The count is read from the production as it is now, so
   * the offer goes once nothing carries an old name, whoever moved them.
   */
  const oldNames = (joinName?.renamedFrom ?? []).filter((s) => s !== show.joinSlug);
  const relinkCount = joinUrl ? joinCuesWithName(show, oldNames).length : 0;
  const applyRelink = async () => {
    if (!joinUrl || !show.joinSlug || qrBusy) return;
    setQrBusy(true);
    try {
      const joinSlug = show.joinSlug;
      const staged = keptWrite(() => relinkShowJoinCues(show.id, oldNames, joinSlug, joinUrl));
      setShows(staged.shows);
      const failure = await staged.kept;
      const moved = staged.outcome();
      if (!failure) joinName?.onRelinked();
      setNote(
        failure
          ? `The cues were not updated: ${failure}`
          : moved
            ? `✓ ${moved === 1 ? '1 cue has' : `${moved} cues have`} the new link. A cue on air shows it after Update.`
            : 'No cue has the old link now.',
      );
    } finally {
      setQrBusy(false);
    }
  };
  const [copied, setCopied] = useState(false);
  const selectedTally = selectedRound ? tallies[selectedRound.id] : undefined;
  const sum = (counts: number[] | undefined) => (counts ?? []).reduce((a, b) => a + b, 0);
  const chatVoted = sum(selectedTally?.chat) > 0;

  return (
    <section className="pd-audience" data-testid="production-audience">
      <div className="pd-data-head">
        <h2>Interaction</h2>
        <p className="hint">
          Nothing here goes on air by itself. Prepare a cue, then Take it.
        </p>
      </div>

      {note && (
        <p className={note.startsWith('✓') ? 'status-ok pd-data-note' : 'status-bad pd-data-note'} data-testid="audience-note">
          {note}
        </p>
      )}

      <div className="pd-aud-areas">
        <div className="pd-aud-area">
          {/* 1. QUESTIONS: prepared before air; one may be live on phones. */}
          <div className="pd-aud-round pd-aud-questions" data-testid="questions">
            <div className="pd-aud-round-head">
              <h3>Questions</h3>
              <button onClick={() => setComposer({ editing: null })} disabled={composer !== null} data-testid="question-add">
                + Question
              </button>
            </div>
            {/* R27: whatever round is open has a Stop, even when no row in this list is its question
                (deleted elsewhere, or written by another tab this page has not read yet). */}
            {liveRound && !liveQuestion && (
              <div className="pd-aud-round-actions" data-testid="question-orphan-live">
                <span className="hint">“{liveRound.question}” is live on phones and not in this list.</span>
                <button className="danger" disabled={busy} onClick={() => void stop()} data-testid="question-orphan-stop">
                  Stop
                </button>
              </div>
            )}
            {composer && !composer.editing && (
              <QuestionComposer editing={null} phone={composerPhone} onSave={saveComposer} onCancel={() => setComposer(null)} />
            )}
            <QuestionList
              questions={questions}
              states={rowStates}
              selectedId={selectedId}
              busy={busy}
              armedClear={armedClear}
              onSelect={select}
              onGoLive={(q) => void goLive(q)}
              onStop={() => void stop()}
              onEdit={(q) => {
                setSelectedId(q.id);
                setComposer({ editing: q });
              }}
              onMove={(id, to) => void editList((list) => moveQuestion(list, id, to), 'The order was not saved')}
              onDuplicate={duplicate}
              onClear={(q) => void clear(q)}
              onDelete={(q) => void remove(q)}
              onDisarm={() => setArmedClear(null)}
            />
            {/* Before the first question, and after a quiet time: phones are on their slow pace. */}
            {questions.length > 0 && roundsRead && waitingPace(rounds) === JOIN_POLL.idle && (
              <p className="hint" data-testid="question-slow-start">
                The next question takes up to about {JOIN_POLL.idle / 1000} seconds to reach phones.
              </p>
            )}
            {/* RUN AGAIN ASKS (owner, 2026-11-23): continue the count, or a new one that keeps it. */}
            {runChoice && runQuestion && (
              <div className="pd-aud-round-actions" data-testid="question-run-choice">
                <span className="hint">
                  “{runQuestion.text}” has {runChoice.votes} {runChoice.votes === 1 ? 'vote' : 'votes'}.
                </span>
                <button className="primary" disabled={busy} onClick={() => void goLive(runQuestion, 'continue')} data-testid="question-run-continue">
                  Continue the count
                </button>
                <button className="primary" disabled={busy} onClick={() => void goLive(runQuestion, 'new')} data-testid="question-run-new">
                  Start a new count
                </button>
                <button onClick={() => setRunChoice(null)} data-testid="question-run-cancel">
                  Cancel
                </button>
              </div>
            )}
          </div>

          {/* 2. THE SELECTED QUESTION: looked at, never sent anywhere by being looked at. */}
          {selected && (
            <div className="pd-aud-round" data-testid="question-selected">
              <div className="pd-aud-round-head">
                <h3 data-testid="question-selected-text">{selected.text}</h3>
                <span className="hint">
                  {selected.type === 'choice' ? 'Multiple choice' : selected.type === 'rating' ? 'Rating' : selected.type === 'quiz' ? 'Quiz' : selected.type === 'word' ? 'Word' : selected.type === 'open' ? 'Open' : selected.type === 'qa' ? 'Questions and answers' : 'Newer'}
                  {rowStates[selected.id]?.live ? ' · live on phones' : ''}
                </span>
              </div>
              {composer?.editing?.id === selected.id && (
                <QuestionComposer
                  key={selected.id}
                  editing={selected}
                  locked={rowStates[selected.id]?.locked ?? false}
                  phone={composerPhone}
                  onSave={saveComposer}
                  onCancel={() => setComposer(null)}
                />
              )}
              {rowStates[selected.id]?.locked && (
                <p className="hint" data-testid="question-locked">
                  Its words stay as they were asked while it is live or has answers. Duplicate it to change them.
                </p>
              )}
              {isVoteType(selected.type) && (
                <>
                  <ul className="pd-aud-tally" data-testid="audience-tally">
                    {(selectedRound?.options ?? voteOptions(selected)).map((option, i) => {
                      const count = selectedTally?.counts[i] ?? 0;
                      const share = selectedTally && selectedTally.total > 0 ? Math.round((count / selectedTally.total) * 100) : 0;
                      return (
                        <li key={option + String(i)}>
                          {/* The full option on hover: a long one ellipsizes to keep the bars in a
                              column, and an operator still has to be able to tell which is which. */}
                          <span className="pd-aud-tally-label" title={option}>
                            {option}
                            {/* A quiz's answer, for the operator only: it never goes live (AC-3). */}
                            {selected.type === 'quiz' && selected.correct === i && (
                              <span className="pd-aud-correct" data-testid="audience-tally-correct" aria-label="correct">
                                {'\u00a0✓'}
                              </span>
                            )}
                          </span>
                          {/* The bar is a picture of the same number beside it, never instead of it. */}
                          <span className="pd-aud-tally-bar" aria-hidden="true">
                            <span style={{ width: `${share}%` }} />
                          </span>
                          <span className="pd-aud-tally-count" data-testid={`audience-tally-${i}`}>
                            {count}
                          </span>
                          {/* The share beside the count it is made from, so the figure on air can
                              be checked against the votes behind it. */}
                          <span className="pd-aud-tally-share hint" data-testid={`audience-tally-share-${i}`}>
                            {share}%
                          </span>
                          {/* Phone and chat apart, once chat has voted; the count above is their sum. */}
                          {chatVoted && (
                            <span className="pd-aud-tally-split hint" data-testid={`audience-tally-split-${i}`}>
                              {selectedTally?.phone?.[i] ?? 0} phone · {selectedTally?.chat?.[i] ?? 0} chat
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  <div className="pd-aud-round-actions">
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() => void addResults(selected)}
                      data-testid="audience-round-stage"
                    >
                      {selectedDestination ? `Add results to rundown on ${selectedDestination.name}` : 'Add results to rundown'}
                      {noScoresOn(show, selectedDestination) && (
                        <span className="pd-aud-noscores" data-testid="result-no-scores">
                          No scores
                        </span>
                      )}
                    </button>
                    {(resultTarget || selectedDestination) && (
                      <button disabled={busy} onClick={() => changeResultTarget(selected.id)} data-testid="result-target-change">
                        Change
                      </button>
                    )}
                    {/* A quiz's answer goes to its result cue only by this press, on a closed count. */}
                    {selected.type === 'quiz' && selectedRound?.closedAt && (
                      <button
                        disabled={busy || selected.revealed === selectedRound.id}
                        onClick={() => void reveal(selected)}
                        data-testid="audience-quiz-reveal"
                      >
                        {selected.revealed === selectedRound.id ? 'Answer revealed' : 'Reveal answer'}
                      </button>
                    )}
                    {/* The quiz night's running score: approved nicknames by points (AC-8). */}
                    {selected.type === 'quiz' && (
                      <button disabled={busy} onClick={() => setChoosingBoard((v) => !v)} data-testid="audience-leaderboard-stage">
                        Add leaderboard to rundown
                      </button>
                    )}
                    {/* Rehearsal votes, only where simulating means anything. */}
                    {backend.simulateVotes && rowStates[selected.id]?.live && selectedRound && (
                      <button
                        onClick={() => backend.simulateVotes?.(selectedRound.options.map((_, i) => (i === 0 ? 2 : 1)))}
                        data-testid="audience-simulate-votes"
                      >
                        ⟳ Simulate votes
                      </button>
                    )}
                    <span className="hint">
                      {selectedTally?.total ?? 0} {(selectedTally?.total ?? 0) === 1 ? 'vote' : 'votes'}
                      {chatVoted && ` (${sum(selectedTally?.phone)} phone, ${sum(selectedTally?.chat)} chat)`}. Nothing is on air until you Take the cue.
                    </span>
                    {selectedRound && (
                      <button disabled={exporting} onClick={() => void exportVotes(selectedRound)} data-testid="audience-export-votes">
                        Export votes (CSV)
                      </button>
                    )}
                  </div>
                  {selected.allowChange === false && (
                    <p className="hint" data-testid="question-final">
                      A phone&apos;s first vote is final.
                    </p>
                  )}
                  {/* EARLIER COUNTS (0127): what a new count kept, each readable and downloadable. */}
                  {earlierCounts.length > 0 && (
                    <div data-testid="earlier-counts">
                      <span className="hint">Earlier counts</span>
                      <ul className="pd-aud-earlier">
                        {earlierCounts.map((r) => {
                          const t = tallies[r.id];
                          return (
                            <li key={r.id} data-testid="earlier-count">
                              <span className="hint">{new Date(r.closedAt ?? r.openedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>{' '}
                              <span data-testid="earlier-count-total">
                                {t ? `${t.total} ${t.total === 1 ? 'vote' : 'votes'}` : '…'}
                              </span>
                              {t && t.total > 0 && (
                                <span className="hint"> · {r.options.map((o, i) => `${o} ${t.counts[i] ?? 0}`).join(', ')}</span>
                              )}{' '}
                              <button disabled={exporting} onClick={() => void exportVotes(r)} data-testid="earlier-count-export">
                                CSV
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                  {choosingBoard && selected.type === 'quiz' && (
                    <DesignPicker kind="leaderboard" items={boardItems} busy={busy} onPick={(on) => void addLeaderboard(on)} onCancel={() => setChoosingBoard(false)} />
                  )}
                  {choosingResult === selected.id && (
                    <DesignPicker
                      kind="results"
                      items={resultItems}
                      busy={busy}
                      onPick={(on) => void addResults(selected, on)}
                      onCancel={() => setChoosingResult(null)}
                    />
                  )}
                  {/* HOW THIS PRODUCTION SHOWS ITS NUMBERS (owner ruling, 2026-08-30): off by
                      default, a property of the SHOW rather than of a question. */}
                  {canRunLiveFigures && (
                    <label className="pd-aud-live" data-testid="audience-live-figures-row">
                      <input
                        type="checkbox"
                        checked={liveFigures}
                        onChange={(e) => setShows(setShowPollLiveFigures(show.id, e.currentTarget.checked))}
                        data-testid="audience-live-figures"
                      />
                      Update the percentages on air while voting
                      <span className="hint">
                        {liveFigures
                          ? 'The figures follow the counts from the moment the board is taken.'
                          : 'The figures stay dark until the operator presses Show result.'}
                      </span>
                    </label>
                  )}
                </>
              )}
              {selected.type === 'word' && (
                <WordPanel
                  round={selectedRound ?? null}
                  words={selectedRound ? countWordTallies(wordTallies[selectedRound.id] ?? [], selected.hidden ?? []) : []}
                  destination={wordDestinationOf(show, selected.id)}
                  clouds={choosingResult === selected.id ? pickerItems(show, library, 'words') : []}
                  choosing={choosingResult === selected.id}
                  busy={busy}
                  live={!!rowStates[selected.id]?.live}
                  onStage={(on) => selectedRound && void addWordCloud(selected, selectedRound, on)}
                  onChoose={(open) => setChoosingResult(open ? selected.id : null)}
                  onHide={(key, hide) => void hideWord(selected, key, hide)}
                  onSimulate={backend.simulate ? () => backend.simulate?.(4) : null}
                />
              )}
              {selected.type === 'qa' && (
                <AudienceQuestions
                  waiting={selectedRound ? rows.filter((r) => r.roundId === selectedRound.id && r.status === 'new').sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : []}
                  ranked={rankedQuestions}
                  counts={upvoteCounts[selectedRound?.id ?? ''] ?? {}}
                  upvotes={selected.upvotes !== false}
                  busy={busy}
                  onApprove={(ids) => void approveAnswers(ids)}
                  onHide={(id) => void answerChanged(id, { status: 'rejected' })}
                  onMove={(id, by) => void editList((list) => setQuestionOrder(list, selected.id, movedOrder(rankedQuestions, id, by)), 'The order was not changed')}
                  onUpvotes={(on) => void switchUpvotes(selected, on)}
                  onStrip={stripAnswerId(show, selected.id)}
                  destination={stripDestinationOf(show, selected.id, true)?.name ?? null}
                  onShow={(id) => void showAnswer(selected, selectedRound, id)}
                  onStep={(by) => {
                    const next = stepAnswer(rankedQuestions, stripAnswerId(show, selected.id), by);
                    if (next) void showAnswer(selected, selectedRound, next.id);
                  }}
                  onChange={stripDestinationOf(show, selected.id, true) ? () => setChoosingStrip({ questionId: selected.id, answerId: stripAnswerId(show, selected.id) }) : null}
                  picker={
                    choosingStrip?.questionId === selected.id ? (
                      <DesignPicker
                        kind="question"
                        items={pickerItems(show, library, 'question')}
                        busy={busy}
                        onPick={(on) => void showAnswer(selected, selectedRound, choosingStrip.answerId ?? rankedQuestions[0]?.id ?? null, on)}
                        onCancel={() => setChoosingStrip(null)}
                      />
                    ) : null
                  }
                  boardDestination={boardDestinationOf(show, selected.id)?.name ?? null}
                  onBoard={() => void addTopQuestions(selected)}
                  onBoardChange={boardDestinationOf(show, selected.id) ? () => setChoosingTop(selected.id) : null}
                  boardPicker={
                    choosingTop === selected.id ? (
                      <DesignPicker
                        kind="questions"
                        items={pickerItems(show, library, 'questions')}
                        busy={busy}
                        onPick={(on) => void addTopQuestions(selected, on)}
                        onCancel={() => setChoosingTop(null)}
                      />
                    ) : null
                  }
                />
              )}
              {selected.type === 'open' && (
                <OpenAnswers
                  answers={selectedRound ? rows.filter((r) => r.roundId === selectedRound.id && r.status !== 'rejected').sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : []}
                  onStrip={stripAnswerId(show, selected.id)}
                  destination={stripDestinationOf(show, selected.id)?.name ?? null}
                  busy={busy}
                  onApprove={(ids) => void approveAnswers(ids)}
                  onReject={(id) => void answerChanged(id, { status: 'rejected' })}
                  onShow={(id) => selectedRound && void showAnswer(selected, selectedRound, id)}
                  onStep={(by) => {
                    const next = stepAnswer(approvedAnswers(rows, selectedRound?.id), stripAnswerId(show, selected.id), by);
                    if (next && selectedRound) void showAnswer(selected, selectedRound, next.id);
                  }}
                  onChange={stripDestinationOf(show, selected.id) ? () => setChoosingStrip({ questionId: selected.id, answerId: stripAnswerId(show, selected.id) }) : null}
                  wallDestination={wallDestinationOf(show, selected.id)?.name ?? null}
                  onWall={() => selectedRound && void addWall(selected, selectedRound)}
                  onWallChange={wallDestinationOf(show, selected.id) ? () => setChoosingWall(selected.id) : null}
                  wallPicker={
                    choosingWall === selected.id && selectedRound ? (
                      <DesignPicker
                        kind="wall"
                        items={pickerItems(show, library, 'wall')}
                        busy={busy}
                        onPick={(on) => void addWall(selected, selectedRound, on)}
                        onCancel={() => setChoosingWall(null)}
                      />
                    ) : null
                  }
                  picker={
                    choosingStrip?.questionId === selected.id && selectedRound ? (
                      <DesignPicker
                        kind="message"
                        items={pickerItems(show, library, 'message')}
                        busy={busy}
                        onPick={(on) => {
                          const id = choosingStrip.answerId || approvedAnswers(rows, selectedRound.id)[0]?.id;
                          if (id) void showAnswer(selected, selectedRound, id, on);
                        }}
                        onCancel={() => setChoosingStrip(null)}
                      />
                    ) : null
                  }
                />
              )}
            </div>
          )}
        </div>

        {/* 3. JOIN: where phones come in, the preview, paste and the other ways in. */}
        <div className="pd-aud-area" data-testid="interaction-join">
          <div className="pd-aud-round">
            <div className="pd-aud-round-head">
              <h3>Join</h3>
            </div>
            {joinUrl ? (
              <div className="pd-aud-join" data-testid="join-published">
                {/* The code a phone camera reads: drawn here from the link, no QR service. */}
                <div className="pd-aud-qr" role="img" aria-label={`QR code for ${joinUrl}`} data-testid="join-qr" dangerouslySetInnerHTML={{ __html: joinQrSvg ?? '' }} />
                <div className="pd-aud-join-side">
                  <div className="pd-aud-round-actions">
                    <code className="prod-url" data-testid="join-link">{joinUrl}</code>
                    <button onClick={() => void copyLink(joinUrl).then((ok) => setCopied(ok))} data-testid="join-copy">
                      {copied ? 'Link copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="pd-aud-round-actions">
                    <span className="hint">Download QR</span>
                    <button
                      disabled={qrBusy}
                      onClick={() => {
                        setQrBusy(true);
                        void qrPng(joinUrl)
                          .then((blob) => blob && saveFile(blob, `join-${show.joinSlug}.png`))
                          .finally(() => setQrBusy(false));
                      }}
                      data-testid="join-qr-png"
                    >
                      PNG
                    </button>
                    <button
                      onClick={() => saveFile(new Blob([joinQrSvg ?? ''], { type: 'image/svg+xml' }), `join-${show.joinSlug}.svg`)}
                      data-testid="join-qr-svg"
                    >
                      SVG
                    </button>
                  </div>
                  <div className="pd-aud-round-actions">
                    <button disabled={qrBusy} onClick={() => void addJoin()} data-testid="join-card-add">
                      {joinButtonWords}
                    </button>
                    {joinItems.some((i) => i.group !== 'built-in') && (
                      <button disabled={qrBusy} onClick={() => setChoosingJoin(true)} data-testid="join-target-change">
                        Change
                      </button>
                    )}
                  </div>
                  {choosingJoin && (
                    <DesignPicker kind="join" items={joinItems} busy={qrBusy} onPick={(on) => void addJoin(on)} onCancel={() => setChoosingJoin(false)} />
                  )}
                  {joinName && (
                    <div className="pd-aud-round-actions" data-testid="join-name">
                      <input
                        type="text"
                        value={joinName.draft}
                        placeholder={show.joinSlug ?? 'friday-night-live'}
                        data-suggest={show.joinSlug ?? undefined}
                        aria-label="Link name"
                        title="Changing the name stops the old link"
                        onChange={(e) => joinName.onDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') joinName.onClaim();
                        }}
                        data-testid="join-name-input"
                      />
                      <button onClick={joinName.onClaim} disabled={joinName.busy || !joinName.draft.trim()} data-testid="join-name-claim">
                        Use this name
                      </button>
                    </div>
                  )}
                  {joinName?.note && (
                    <p className={joinName.note.startsWith('✓') ? 'status-ok' : 'status-bad'} data-testid="join-name-note">
                      {joinName.note}
                    </p>
                  )}
                  {relinkCount > 0 && (
                    <div className="pd-aud-round-actions" data-testid="join-relink">
                      <span className="hint">{relinkCount === 1 ? '1 cue still has' : `${relinkCount} cues still have`} the old link.</span>
                      <button disabled={qrBusy} onClick={() => void applyRelink()} data-testid="join-relink-apply">
                        Update to new link
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : needsSignIn ? (
              // AC-8: signed out, the sign-in prompt sits where phones would join, and only here.
              <SignInPrompt feature="Phones" reason="Phones join a published production, and publishing needs a free account." />
            ) : (
              <div className="pd-aud-round-actions" data-testid="join-unpublished">
                <span className="hint">Phones can join once this production is published.</span>
                {publish && (
                  <button
                    className="primary"
                    onClick={publish.run}
                    disabled={publish.unavailable !== null}
                    title={publish.unavailable ?? undefined}
                    data-testid="join-publish"
                  >
                    Publish
                  </button>
                )}
              </div>
            )}
            {/* The phone is an ordinary page: what it sends would wait for the real show, not the practice. */}
            {!joinUrl && practised === null && (
              <p className="hint">
                <a href={rehearsalPageUrl(show.id)} target="_blank" rel="noopener" data-testid="join-rehearse">
                  Open a rehearsal phone
                </a>{' '}
                in this browser.
              </p>
            )}
            {/* PAGE SETTINGS (interaction spec D4): the page's title and its waiting text. The look,
                its font and its logo come from the production's look. */}
            <div className="pd-aud-page" data-testid="join-page-settings">
              <label className="pd-aud-correct">
                Title
                <input
                  type="text"
                  maxLength={JOIN_PAGE_LIMITS.title}
                  placeholder={show.name}
                  data-suggest={show.name}
                  value={pageEdits.text('title', show.joinPage?.title ?? '')}
                  data-dirty={pageEdits.dirty('title') || undefined}
                  onChange={(e) => pageEdits.type('title', e.target.value)}
                  onBlur={pageEdits.flush}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') pageEdits.flush();
                  }}
                  data-testid="join-page-title"
                />
              </label>
              <label className="pd-aud-correct">
                Waiting text
                <input
                  type="text"
                  maxLength={JOIN_PAGE_LIMITS.waiting}
                  placeholder={JOIN_WAITING_DEFAULT}
                  data-suggest={JOIN_WAITING_DEFAULT}
                  value={pageEdits.text('waiting', show.joinPage?.waiting ?? '')}
                  data-dirty={pageEdits.dirty('waiting') || undefined}
                  onChange={(e) => pageEdits.type('waiting', e.target.value)}
                  onBlur={pageEdits.flush}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') pageEdits.flush();
                  }}
                  data-testid="join-page-waiting"
                />
              </label>
            </div>
            {/* THE VIEWER'S VIEW. Same renderer as the public page, read-only, folded away by
                default: an operator wants it when setting up and rarely during a show. */}
            <details
              className="pd-aud-preview"
              open={previewOpen}
              onToggle={(e) => setPreviewOpen((e.currentTarget as HTMLDetailsElement).open)}
              data-testid="audience-preview-details"
            >
              <summary>What phones see</summary>
              {/* The mount host is a CHILD of the frame, never the frame itself: mounting adds the
                  join page's own `.nj` class, whose max-width and auto margins would otherwise beat
                  the frame's and float the preview into the middle of the workspace. */}
              <div className="pd-aud-preview-frame">
                <div ref={previewHost} data-testid="audience-preview" />
              </div>
            </details>
          </div>

          {/* PASTE: the route every operator already has. Body required, name optional; no audience
              link, publish or account needed. It files under the destination shown (R13). */}
          <div className="pd-aud-round pd-aud-paste" data-testid="message-paste">
            <div className="pd-aud-round-head">
              <h3>Paste a message</h3>
            </div>
            <input
              type="text"
              value={pasteName}
              maxLength={AUDIENCE_LIMITS.author}
              placeholder="Name (optional)"
              aria-label="Name"
              onChange={(e) => setPasteName(e.target.value)}
              data-testid="message-paste-name"
            />
            <textarea
              value={pasteBody}
              rows={3}
              maxLength={AUDIENCE_LIMITS.body}
              placeholder="Message"
              aria-label="Message"
              onChange={(e) => setPasteBody(e.target.value)}
              data-testid="message-paste-body"
            />
            <div className="pd-aud-round-actions">
              <button className="primary" disabled={!pasteBody.trim() || pasting} onClick={addPasted} data-testid="message-paste-add">
                Paste
              </button>
              <label className="pd-aud-correct">
                Files under
                <select value={pasteRound ? 'live' : 'none'} onChange={(e) => setPasteTo(e.target.value as 'live' | 'none')} data-testid="paste-destination">
                  {liveRound?.kind === 'open' && <option value="live">{liveQuestion?.text ?? liveRound.question}</option>}
                  <option value="none">No question</option>
                </select>
              </label>
              {/* Where messages go, named and changeable. Only compatible graphics are offered, and
                  nothing is chosen until the operator chooses it. */}
              {destinations.length > 0 && (
                <label className="pd-aud-correct">
                  Messages go to
                  <select
                    value={target?.graphicId ?? ''}
                    onChange={(e) => void chooseTarget(e.target.value || null)}
                    data-testid="message-target"
                  >
                    {!target && <option value="">Choose…</option>}
                    {destinations.map((d) => (
                      <option key={d.graphicId} value={d.graphicId}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>

          <details
            className="pd-aud-more"
            open={moreOpen}
            onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}
            data-testid="interaction-more"
          >
            <summary>More ways in</summary>
            <MessageSources show={show} setShows={setShows} backend={backend} live={live} />
            {/* REHEARSAL, and only where it means something: the simulated rows say "(rehearsal)" in
                their own text, and a published production has a real audience instead. */}
            {backend.simulate && (
              <div className="pd-aud-round-actions">
                <button onClick={() => backend.simulate?.(3)} data-testid="audience-simulate">
                  ⟳ Simulate 3 arrivals
                </button>
              </div>
            )}
          </details>
        </div>
      </div>

      <div className="pd-aud-messages-head">
        <h3>Messages</h3>
        <select value={questionFilter} onChange={(e) => setQuestionFilter(e.target.value)} aria-label="Messages of" data-testid="message-question-filter">
          <option value="all">All questions</option>
          <option value="none">No question</option>
          {(rows.some(isNickname) || questionFilter === 'nicknames') && <option value="nicknames">Nicknames</option>}
          {questions
            .filter((q) => q.type === 'open' || q.type === 'qa')
            .map((q) => (
              <option key={q.id} value={`q:${q.id}`}>
                {q.text}
              </option>
            ))}
          {(earlierRounds.size > 0 || questionFilter === 'earlier') && <option value="earlier">Earlier questions</option>}
        </select>
      </div>

      <div className="pd-aud-filters" data-testid="audience-filters">
        {([
          ['inbox', 'Inbox'],
          ['approved', 'Approved'],
          ['shortlist', 'Shortlist'],
          ['all', 'All'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            className={filter === id ? 'active' : ''}
            onClick={() => setFilter(id)}
            data-testid={`audience-filter-${id}`}
          >
            {label} ({counts[id]})
          </button>
        ))}
        {questionFilter === 'nicknames' && counts.inbox > 0 && (
          <button disabled={busy} onClick={() => void approveAnswers(byQuestion.filter((r) => r.status === 'new').map((r) => r.id))} data-testid="audience-approve-nicknames">
            ✓ Approve all {counts.inbox}
          </button>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="hint pd-data-empty" data-testid="audience-empty">
          {liveRound?.kind === 'open'
            ? 'Nothing waiting. Answers appear here as they arrive.'
            : backend.simulate
              ? 'Nothing here yet. Paste a message, put an Open question live, or simulate a few to rehearse.'
              : 'Nothing here yet. Paste a message, or put an Open question live and share the link.'}
        </p>
      ) : (
        <ul className="pd-aud-list" data-testid="audience-list">
          {shown.map((row) => {
            const air = broadcastValues(row);
            const edited = row.broadcastBody !== row.body || row.broadcastAuthor !== row.author;
            return (
              <li key={row.id} className={`pd-aud-row${row.usedAt ? ' used' : ''}`} data-testid={`audience-row-${row.id}`}>
                <div className="pd-aud-main">
                  {!isNickname(row) && <span className="pd-aud-author">{air.author}</span>}
                  <span className="pd-aud-body">{air.body}</span>
                  {row.usedAt && <span className="pd-aud-used" data-testid="audience-used">in a cue</span>}
                  {row.withdrawnAt && <span className="pd-aud-used" data-testid="audience-withdrawn">no longer in the Sheet</span>}
                  {/* Provenance, small and never on air: where it came from and a private note. */}
                  {(row.source || row.reference) && (
                    <span className="hint pd-aud-prov" data-testid="audience-provenance">
                      {[row.source, row.reference].filter(Boolean).join(' · ')}
                    </span>
                  )}
                  {/* The ORIGINAL is always one click away and never editable. A moderation
                      surface that only showed the edited text would make it impossible to tell
                      a tidy-up from a rewrite. */}
                  {edited && (
                    <button
                      className="pd-aud-orig"
                      onClick={() => setExpanded((e) => (e === row.id ? null : row.id))}
                      data-testid="audience-show-original"
                    >
                      {expanded === row.id ? 'hide what was sent' : 'what was sent'}
                    </button>
                  )}
                </div>
                {expanded === row.id && (
                  <p className="hint pd-aud-original" data-testid="audience-original">
                    Sent by {row.author || 'no name'}: “{row.body}”
                  </p>
                )}
                <div className="pd-aud-edit">
                  <input
                    value={boxText(row, 'broadcastAuthor')}
                    data-dirty={qaEdits.dirty(qaKey(row.id, 'broadcastAuthor')) || undefined}
                    onChange={(e) => typeBox(row, 'broadcastAuthor', e.target.value)}
                    onBlur={() => leaveBox(row.id)}
                    placeholder="Name on air"
                    aria-label="Name on air"
                    disabled={row.anonymize}
                    data-testid="audience-edit-author"
                  />
                  <input
                    value={boxText(row, 'broadcastBody')}
                    data-dirty={qaEdits.dirty(qaKey(row.id, 'broadcastBody')) || undefined}
                    onChange={(e) => typeBox(row, 'broadcastBody', e.target.value)}
                    onBlur={() => leaveBox(row.id)}
                    aria-label="Message on air"
                    data-testid="audience-edit-body"
                  />
                </div>
                <div className="pd-aud-actions">
                  <label>
                    <input
                      type="checkbox"
                      checked={row.anonymize}
                      onChange={(e) => void answerChanged(row.id, { anonymize: e.target.checked })}
                      data-testid="audience-anonymize"
                    />
                    Anonymous
                  </label>
                  <button onClick={() => void answerChanged(row.id, { status: 'rejected' })} data-testid="audience-reject">
                    ✕ Reject
                  </button>
                  {/* The rest, one press away, each saying what it does. A message reaches the host
                      page by being taken, so there is no second way to send it there. */}
                  <span className="lib-menu-host">
                    <button
                      aria-haspopup="menu"
                      aria-expanded={menuFor === row.id}
                      onClick={() => setMenuFor((m) => (m === row.id ? null : row.id))}
                      title="More"
                      data-testid="audience-more"
                    >
                      ⋯
                    </button>
                    <LibMenu open={menuFor === row.id} onClose={() => setMenuFor(null)} testid="audience-more-menu">
                      <button role="menuitem" onClick={() => { setMenuFor(null); patch(row.id, { status: 'approved' }); }} data-testid="audience-approve">
                        ✓ Approve, for later
                      </button>
                      <button
                        role="menuitem"
                        className={row.shortlisted ? 'active' : ''}
                        onClick={() => { setMenuFor(null); patch(row.id, { shortlisted: !row.shortlisted }); }}
                        data-testid="audience-shortlist"
                      >
                        {row.shortlisted ? '★ Off the shortlist' : '★ Shortlist, keep back for later'}
                      </button>
                      {row.usedAt && target && !isNickname(row) && (
                        <button
                          role="menuitem"
                          onClick={() => { setMenuFor(null); void prepare(row, { again: true }); }}
                          data-testid="audience-prepare-again"
                        >
                          Prepare again, as a second cue
                        </button>
                      )}
                    </LibMenu>
                  </span>
                  <div className="spacer" />
                  {/* A nickname airs only on the quiz leaderboard, never as a message (AC-8). */}
                  {isNickname(row) ? (
                    <button className="primary" disabled={row.status === 'approved'} onClick={() => patch(row.id, { status: 'approved' })} data-testid="audience-approve-nickname">
                      {row.status === 'approved' ? 'Approved' : '✓ Approve'}
                    </button>
                  ) : (
                    <button
                      className="primary"
                      disabled={!!preparing || !!row.usedAt}
                      onClick={() => void prepare(row)}
                      data-testid="audience-prepare"
                    >
                      {target ? `Prepare cue on ${target.name}` : 'Prepare cue…'}
                    </button>
                  )}
                </div>
                {choosing === row.id && destinationChoice(row)}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * A Word question's words (AC-14): most first, each with how many phones sent it and Hide, and
 * "Add word cloud to rundown" naming where it writes. Hidden words stay listed, struck through, and
 * never reach the cue (W6). Props only: the workspace owns every write.
 */
function WordPanel({
  round,
  words,
  destination,
  clouds,
  choosing,
  busy,
  live,
  onStage,
  onChoose,
  onHide,
  onSimulate,
}: {
  round: AudienceRound | null;
  words: WordCount[];
  destination: { graphicId: string; name: string } | null;
  clouds: PickerItem[];
  choosing: boolean;
  busy: boolean;
  live: boolean;
  onStage: (on?: PickOn) => void;
  onChoose: (open: boolean) => void;
  onHide: (key: string, hide: boolean) => void;
  onSimulate: (() => void) | null;
}) {
  const sent = words.reduce((n, w) => n + w.count, 0);
  const hidden = words.filter((w) => w.hidden).length;
  return (
    <>
      {words.length > 0 ? (
        <ul className="pd-aud-words" data-testid="word-list">
          {words.map((w) => (
            <li key={w.key} className={w.hidden ? 'hidden' : ''} data-testid="word-row">
              <span className="pd-aud-word" title={w.word} data-testid="word-text">
                {w.word}
              </span>
              <span className="pd-aud-tally-count" data-testid="word-count">
                {w.count}
              </span>
              <button onClick={() => onHide(w.key, !w.hidden)} aria-label={`${w.hidden ? 'Show' : 'Hide'} ${w.word}`} data-testid="word-hide">
                {w.hidden ? 'Show' : 'Hide'}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint" data-testid="word-empty">
          {round ? 'No words yet.' : 'Words arrive once this question is live on phones.'}
        </p>
      )}
      <div className="pd-aud-round-actions">
        <button className="primary" disabled={!round || busy} onClick={() => onStage()} data-testid="word-stage">
          {destination ? `Add word cloud to rundown on ${destination.name}` : 'Add word cloud to rundown'}
        </button>
        {destination && (
          <button disabled={busy} onClick={() => onChoose(true)} data-testid="word-target-change">
            Change
          </button>
        )}
        {onSimulate && live && (
          <button onClick={onSimulate} data-testid="word-simulate">
            ⟳ Simulate words
          </button>
        )}
        <span className="hint">
          {sent} {sent === 1 ? 'word' : 'words'}
          {hidden ? `, ${hidden} hidden` : ''}. The cue changes on air only when you Take or Update it.
        </span>
      </div>
      {choosing && round && <DesignPicker kind="words" items={clouds} busy={busy} onPick={(on) => onStage(on)} onCancel={() => onChoose(false)} />}
    </>
  );
}

/** A question short enough for a button, cut by characters so an emoji is never split. */
function shortQuestion(text: string): string {
  const chars = Array.from(text);
  return chars.length > 40 ? `${chars.slice(0, 39).join('')}…` : text;
}
