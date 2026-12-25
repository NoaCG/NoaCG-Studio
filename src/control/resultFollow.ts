// A VOTE'S COUNTS FOLLOW IT (issue #3423): while a question's vote is open, its result cue shows the
// counts as they are, on the production page and on air, with no press. A vote prepared on several
// graphics has a cue on each, and every one of them follows (#4093).
//
// The counts are LIVE DATA, like a bound field's value: they are laid over the cue wherever it is
// read (the editor, PREVIEW, Take, ✎ Update, a board press), and never written into the saved cue
// while the vote runs. A write every few seconds would clear the rundown's undo history and refuse
// the operator's typing (useRundownHistory `changedElsewhere`), and two tabs would write each other's
// older readings back. The saved cue is written where it always was: the operator's Add results
// press, and the closing sweep (control/resultStaging.ts), which leaves the final counts in it.
//
// What it follows: the Options lines and the Vote count line only. The Question is the operator's
// (they may have shortened it), and Vote status and Live figures are facts the board obeys, which
// reach air through Take and the board's own presses, as before. Data never moves a board's state
// (templates/behaviours/vote.ts, "bars move on data"), so a board that holds its figures until Show
// result still holds them; only the numbers behind them move.
//
// On air: when the cue is up on its layer, a changed reading goes out as one fields-only update
// (`io.air`, control/graphicVerbs.ts `followFigures`). One page sends (`io.airs`, #3467): of a
// browser's tabs, the one holding the production's lock, which a tab out of view hands to one in
// view (control/webLockLead.ts `handOffLead`), since a background tab's timers are slowed; of the
// browsers, the one `followSends` picks from the production's Presence. A send that did not land is
// tried again on the next reading. Each send carries its round and total (./voteMark.ts): a reading
// with fewer votes than this page has shown, or than any page has sent to the layer as far as this
// page has heard, is not sent, so the counts on air do not step back to an older reading. A count
// another operator's Take or Update replaced on air goes again (#4281).
//
// Pure and Node-importable: the provider, the record and the sender come in through `io`.

import type { Show } from '../model/shows';
import type { StorePart } from './storePart';
import { behindMark, type VoteMark } from './voteMark.ts';
import { storePart } from './storePart.ts';
import { handOffLead } from './webLockLead.ts';
import type { Lead } from './bridgeWatch';
import { closedCueOptions, pollFieldMap, quizBoardMap, quizBoardValues, resultCueIds, resultCueSaysClosed, tallyValues } from './resultStaging.ts';
import { graphicLanguage } from './voteCountWords.ts';

/** How often the counts are read while a vote is open, and how often a production with none asks
 *  whether one has opened (a change signal from the provider also asks at once). */
export const FOLLOW_LIVE_MS = 2_000;
export const FOLLOW_IDLE_MS = 8_000;

/** A round as the follow reads it from the provider (src/audience/audienceTypes.ts `AudienceRound`,
 *  which this layer may not import). */
export interface FollowRound {
  id: string;
  /** Moves on Clear results, which keeps the round's id (`AudienceRound.revision`). */
  revision?: number;
  kind: string;
  questionId: string | null;
  closedAt: string | null;
  question: string;
  options: readonly string[];
}

/** A round's counts as the provider gives them (`AudienceTally`). */
export interface FollowTally {
  counts: readonly number[];
  total: number;
}

/** Each following cue's live figures, by cue id: field id to value. */
export type FollowFigures = Record<string, Record<string, string>>;

export interface ResultFollowIo {
  rounds: () => Promise<readonly FollowRound[]>;
  tally: (roundId: string) => Promise<FollowTally>;
  /** The production as this page has it now. */
  show: () => Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'voteCues' | 'questions' | 'pollLiveFigures'> | null;
  /** The graphic whose layer this page holds the cue on, or null when it is not on air here. */
  onAir: (cueId: string) => string | null;
  /** What the cue's graphic was last sent, by field, from any page (playoutSession.ts `aired`). */
  airing: (cueId: string) => Readonly<Record<string, string>> | null;
  /** Whether this page is the one in this browser that sends the counts to air. */
  airs: () => boolean;
  /** Send `values` to the cue on air as a fields-only update, with the round and its vote total;
   *  true once it reached the output and nothing heard meanwhile replaced it. */
  air: (cueId: string, values: Record<string, string>, mark: VoteMark) => Promise<boolean>;
  /** After each reading, its send included (`createFollowLead` `look`). */
  read?: () => void;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export interface ResultFollow {
  figures: StorePart<FollowFigures>;
  /** Read now (a change signal from the provider), after any reading already running. */
  poke: () => void;
  dispose: () => void;
}

/** The figures a reading puts on a result cue: its Options lines, its Vote count line and a
 *  rating's Average, from the
 *  same `tallyValues` the saved cue is written with, in the graphic's language (`lang`), so the two
 *  can never be worded differently. */
export function followValues(
  round: Pick<FollowRound, 'question' | 'options'>,
  tally: FollowTally,
  fields: readonly { field: string; title?: string }[],
  closed = false,
  lang = '',
): Record<string, string> | null {
  const map = pollFieldMap(fields);
  if (!map) {
    // A quiz on a catalog answer board (audience-question-types AC-4): its audience shares follow.
    // The answer key never does: it is written by staging after the Reveal, and rides the presses.
    const board = quizBoardMap(fields);
    return board?.audience ? { [board.audience]: quizBoardValues(round, tally, board, null)[board.audience] } : null;
  }
  const all = tallyValues(round, tally, map, closed, false, false, lang);
  const out: Record<string, string> = { [map.options]: all[map.options] };
  if (map.count) out[map.count] = all[map.count];
  // A rating's average moves with its counts (audience-question-types AC-2).
  if (map.average) out[map.average] = all[map.average];
  return out;
}

/** A result cue the open vote's counts go to, with its graphic's fields and the Options an earlier
 *  Stop left in it (`closedCueOptions`). */
interface FollowCue {
  cueId: string;
  fields: readonly { field: string; title?: string }[];
  lang: string;
  earlier: string | null;
}

/** The open vote that has result cues in this production, with each of them, or null. */
export function followTarget(show: Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'voteCues' | 'questions'> | null, rounds: readonly FollowRound[]): { round: FollowRound; cues: FollowCue[] } | null {
  const round = rounds.find((r) => !r.closedAt && r.kind === 'poll' && r.questionId);
  if (!show || !round) return null;
  const cues = resultCueIds(show, round.questionId!, round.options).flatMap((cueId): FollowCue[] => {
    const cue = show.cues!.find((c) => c.id === cueId)!;
    const template = show.graphics.find((g) => g.id === cue.sourceId)?.template;
    // Whatever the cue's graphic has that follows (a vote board's counts, an answer board's shares).
    const fields = template?.fields ?? [];
    if (!followValues(round, { counts: [], total: 0 }, fields)) return [];
    return [{ cueId, fields, lang: graphicLanguage(template?.html), earlier: closedCueOptions(show, cueId) }];
  });
  return cues.length ? { round, cues } : null;
}

/** A page on the production's live topic as the sender choice reads its Presence entry. */
export interface FollowPeer {
  id: string;
  surface: string;
  /** 1: this page holds its browser's lock and is in view, so it offers to send (`fol`). */
  fol?: number;
}

/**
 * WHETHER THIS PAGE SENDS A VOTE'S COUNTS (#3467). Only the page holding its browser's lock may
 * (`holds`). Of the production pages that OFFER (each holds its browser's lock and is in view), the
 * one with the lowest Presence id sends; a page that does not offer (out of view) sends only while
 * no page anywhere offers, so the counts keep moving when every operator's tab is in the
 * background. Presence that has not joined lists nobody, and each browser's holder sends, as before.
 * Every page reads the same entries, so they agree on one, but for the moment an entry takes to
 * reach the others. Meanwhile no page sends fewer votes than it has sent or heard sent to the layer
 * (graphicVerbs.ts `followFigures`), so a page taking over does not step the counts back.
 */
export function followSends(self: { id: string; holds: boolean; offers: boolean }, others: readonly FollowPeer[]): boolean {
  if (!self.holds) return false;
  const offering = others.filter((p) => p.surface === 'production' && p.fol === 1 && p.id !== self.id);
  return self.offers ? offering.every((p) => p.id > self.id) : offering.length === 0;
}

export interface FollowLeadIo {
  /** Ask for the production's lock in this browser (webLockLead.ts), calling `granted` on its grant. */
  ask: (granted: () => void) => Lead;
  hidden: () => boolean;
  /** Run on every visibility change; returns the unsubscribe. */
  onVisibility: (run: () => void) => () => void;
  /** This page's Presence id, and the other pages on the production's live topic. */
  id: () => string;
  others: () => readonly FollowPeer[];
  /** Whether this page offers (announced on Presence as `fol`). */
  offered: (offers: boolean) => void;
}

/** THE SENDER CHOICE'S LIFETIME (#3467): the lock, handed to a tab in view, and the offer, announced
 *  at the grant, at each visibility change and after each reading (`look`). */
export function createFollowLead(io: FollowLeadIo): { sends: () => boolean; look: () => void; dispose: () => void } {
  // A grant can run while the lead is still being made (a lock manager that grants at once).
  let lead: ReturnType<typeof handOffLead> | null = null;
  const holds = () => !!lead?.held();
  const offers = () => holds() && !io.hidden();
  const tell = () => io.offered(offers());
  // From a reading that may send until it is done (`look`): a knock never hands the lock over
  // while this tab's counts are on their way to air (#3532).
  let sending = false;
  lead = handOffLead(io.ask, io.hidden, tell, () => sending);
  const look = () => {
    sending = false;
    lead?.offer();
    tell();
  };
  const stop = io.onVisibility(look);
  return {
    sends: () => {
      const sends = followSends({ id: io.id(), holds: holds(), offers: offers() }, io.others());
      if (sends) sending = true;
      return sends;
    },
    look,
    dispose: () => {
      stop();
      lead?.release();
      io.offered(false);
    },
  };
}

const same = (a: Record<string, string> | undefined, b: Record<string, string>) =>
  !!a && Object.keys(b).length === Object.keys(a).length && Object.entries(b).every(([k, v]) => a[k] === v);
/** Whether `sent` carries every one of `values`. */
const holds = (sent: Readonly<Record<string, string>> | null, values: Record<string, string>) => !!sent && Object.entries(values).every(([k, v]) => sent[k] === v);
/** `next`, or `prev` itself when it says the same, so an unchanged reading redraws nothing. */
const kept = (prev: FollowFigures, next: FollowFigures): FollowFigures =>
  Object.keys(prev).length === Object.keys(next).length && Object.entries(next).every(([id, values]) => same(prev[id], values)) ? prev : next;

export function createResultFollow(io: ResultFollowIo, figures: StorePart<FollowFigures> = storePart<FollowFigures>({})): ResultFollow {
  /** What each cue on air here holds of the vote, so an unchanged reading sends nothing. */
  const aired = new Map<string, Record<string, string>>();
  /** The fields air's record held of it then: not a bound one, which the send leaves out. */
  const onRecord = new Map<string, string[]>();
  const settled = (cueId: string, values: Record<string, string>) => {
    const record = io.airing(cueId);
    aired.set(cueId, values);
    onRecord.set(cueId, Object.keys(values).filter((k) => record?.[k] === values[k]));
  };
  /** One of those fields has moved on the record since: another operator's Take or Update carried an
   *  older count (#4281). A field bound to other data never held the count, so it says nothing. */
  const replaced = (cueId: string) => {
    const values = aired.get(cueId);
    const record = io.airing(cueId);
    return !!values && !!onRecord.get(cueId)?.some((k) => record?.[k] !== values[k]);
  };
  /** The cues whose send is not answered yet: each gets its next counts after it. */
  const out = new Set<string>();
  /** The newest reading this page has laid over the cues it follows: an older reading a slower read
   *  brings back after it is not shown or sent. */
  let newest: VoteMark | null = null;
  let alive = true;
  let running = false;
  let again = false;
  let timer: unknown = null;
  /** The vote this follow last followed, so its close is seen through to the saved cues. */
  let last: ReturnType<typeof followTarget> = null;

  const schedule = (ms: number) => {
    if (timer !== null) io.clearTimeout(timer);
    timer = alive ? io.setTimeout(() => {
      timer = null;
      poke();
    }, ms) : null;
  };

  /** One reading. A failed read changes nothing: the next one is a moment away. */
  const read = async (): Promise<boolean> => {
    // A production with no result cue has nothing to follow: no provider read.
    if (!Object.keys(io.show()?.resultCues ?? {}).length && !Object.keys(figures.get()).length) return false;
    const rounds = await io.rounds().catch(() => null);
    if (!alive || !rounds) return false;
    const show = io.show();
    const target = followTarget(show, rounds);
    if (!target) {
      aired.clear();
      newest = null;
      // The vote just followed has closed, and the closing sweep's write has not reached this page:
      // its final counts, worded closed, stay over each cue meanwhile, so a board press or an Update
      // never airs the zeros of a cue prepared before the vote, an older press's counts, an earlier
      // Stop's result (#3805), or "open".
      const closed = last && rounds.find((r) => r.id === last!.round.id && r.closedAt);
      const waiting = (last && closed ? last.cues : []).filter((c) => !resultCueSaysClosed(show, c.cueId, closed!.options.length, null, c.earlier));
      if (closed && waiting.length) {
        const tally = await io.tally(closed.id).catch(() => null);
        if (!alive || !tally) return true;
        // An answer board's cue has no word for closed: its final shares are the sign.
        const finals = waiting.flatMap((c) => {
          const values = followValues(closed, tally, c.fields, true, c.lang);
          return values && !resultCueSaysClosed(io.show(), c.cueId, closed.options.length, values, c.earlier) ? [[c.cueId, values] as const] : [];
        });
        if (finals.length) {
          figures.set((prev) => kept(prev, Object.fromEntries(finals)));
          return true;
        }
      }
      // Nothing follows: the saved cue (the sweep's final counts, or the operator's last press) shows.
      last = null;
      figures.set((prev) => (Object.keys(prev).length ? {} : prev));
      return false;
    }
    last = target;
    const tally = await io.tally(target.round.id).catch(() => null);
    if (!alive || !tally) return true;
    // By revision too: Clear results keeps the round's id and starts its count again.
    const mark = { round: `${target.round.id}@${target.round.revision ?? 0}`, total: tally.total };
    if (behindMark(newest, mark)) return true;
    const readings = target.cues.map((c) => ({ cueId: c.cueId, values: followValues(target.round, tally, c.fields, false, c.lang)! }));
    figures.set((prev) => kept(prev, Object.fromEntries(readings.map((r) => [r.cueId, r.values]))));
    for (const id of [...aired.keys()]) if (!readings.some((r) => r.cueId === id)) aired.delete(id);
    newest = mark;
    // Off air here says nothing about what the next Take carries: it may have been built from an
    // older reading, be another page's, or be on air already on a page still learning that. So the
    // first reading on air compares with what the graphic was sent, and goes out only if it differs.
    for (const { cueId, values } of readings) {
      if (!io.onAir(cueId) || replaced(cueId)) aired.delete(cueId);
      if (io.onAir(cueId) && !aired.has(cueId) && holds(io.airing(cueId), values)) settled(cueId, values);
    }
    const due = readings.filter((r) => !out.has(r.cueId) && io.onAir(r.cueId) && !same(aired.get(r.cueId), r.values));
    if (due.length === 0 || !io.airs()) return true;
    // Each layer's send on its own. The reading ends with the first answer, so a slow layer keeps
    // only its own next counts waiting.
    await Promise.race(
      due.map(async ({ cueId, values }) => {
        out.add(cueId);
        // The page records a send at its press, landed or not: from here only this map says.
        aired.set(cueId, {});
        onRecord.delete(cueId);
        const landed = await io.air(cueId, values, mark).catch(() => false);
        out.delete(cueId);
        if (!landed || !alive) return;
        // Off air by its answer, the next Take is another page's to have built.
        if (io.onAir(cueId)) settled(cueId, values);
        else aired.delete(cueId);
      }),
    );
    return true;
  };

  const poke = () => {
    if (!alive) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    void read().then(
      (live) => finish(live),
      () => finish(false),
    );
  };
  const finish = (live: boolean) => {
    running = false;
    if (!alive) return;
    // The lock is handed on only once every send is answered (#3532).
    if (out.size === 0) io.read?.();
    if (again) {
      again = false;
      poke();
      return;
    }
    schedule(live ? FOLLOW_LIVE_MS : FOLLOW_IDLE_MS);
  };

  poke();
  return {
    figures,
    poke,
    dispose: () => {
      alive = false;
      if (timer !== null) io.clearTimeout(timer);
      timer = null;
    },
  };
}
