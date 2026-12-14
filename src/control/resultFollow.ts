// A VOTE'S COUNTS FOLLOW IT (issue #3423): while a question's vote is open, its result cue shows the
// counts as they are, on the production page and on air, with no press.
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
// (`io.air`, control/graphicVerbs.ts `followFigures`). Only one page per browser airs (`io.airs`),
// so two tabs of a production do not both send. A send that did not land is tried again on the next
// reading.
//
// Pure and Node-importable: the provider, the record and the sender come in through `io`.

import type { Show } from '../model/shows';
import type { AudienceRound, AudienceTally } from '../audience/audienceTypes';
import type { StorePart } from './storePart';
import { storePart } from './storePart.ts';
import { pollFieldMap, tallyValues } from './resultStaging.ts';
import { POLL_STATUS_CLOSED } from '../model/voteFields.ts';

/** How often the counts are read while a vote is open, and how often a production with none asks
 *  whether one has opened (a change signal from the provider also asks at once). */
export const FOLLOW_LIVE_MS = 2_000;
export const FOLLOW_IDLE_MS = 8_000;

/** Each following cue's live figures, by cue id: field id to value. */
export type FollowFigures = Record<string, Record<string, string>>;

export interface ResultFollowIo {
  rounds: () => Promise<readonly AudienceRound[]>;
  tally: (roundId: string) => Promise<AudienceTally>;
  /** The production as this page has it now. */
  show: () => Pick<Show, 'graphics' | 'cues' | 'resultCues' | 'pollLiveFigures'> | null;
  /** The graphic whose layer this page holds the cue on, or null when it is not on air here. */
  onAir: (cueId: string) => string | null;
  /** Whether this page is the one in this browser that sends the counts to air. */
  airs: () => boolean;
  /** Send `values` to the cue on air as a fields-only update; true once it reached the output. */
  air: (cueId: string, values: Record<string, string>) => Promise<boolean>;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export interface ResultFollow {
  figures: StorePart<FollowFigures>;
  /** Read now (a change signal from the provider), after any reading already running. */
  poke: () => void;
  dispose: () => void;
}

/** The figures a reading puts on a result cue: its Options lines and its Vote count line, from the
 *  same `tallyValues` the saved cue is written with, so the two can never be worded differently. */
export function followValues(
  round: Pick<AudienceRound, 'question' | 'options'>,
  tally: Pick<AudienceTally, 'counts' | 'total'>,
  fields: readonly { field: string; title?: string }[],
): Record<string, string> | null {
  const map = pollFieldMap(fields);
  if (!map) return null;
  const all = tallyValues(round, tally, map, false, false);
  const out: Record<string, string> = { [map.options]: all[map.options] };
  if (map.count) out[map.count] = all[map.count];
  return out;
}

/** The open vote whose result cue this production has, with the cue and its graphic's fields. */
export function followTarget(
  show: Pick<Show, 'graphics' | 'cues' | 'resultCues'> | null,
  rounds: readonly AudienceRound[],
): { round: AudienceRound; cueId: string; fields: readonly { field: string; title?: string }[] } | null {
  if (!show) return null;
  const round = rounds.find((r) => !r.closedAt && r.kind === 'poll' && r.questionId);
  const cueId = round ? show.resultCues?.[round.questionId!] : undefined;
  const cue = cueId ? (show.cues ?? []).find((c) => c.id === cueId) : undefined;
  const graphic = cue ? show.graphics.find((g) => g.id === cue.sourceId) : undefined;
  const fields = graphic?.template.fields ?? [];
  return round && cue && pollFieldMap(fields) ? { round, cueId: cue.id, fields } : null;
}

/** Whether a question's saved result cue says its vote closed: its status token where the graphic has
 *  one, else its count line. The closing sweep writes that, with the final counts. */
export function resultCueSaysClosed(show: Pick<Show, 'graphics' | 'cues' | 'resultCues'> | null, cueId: string): boolean {
  const cue = (show?.cues ?? []).find((c) => c.id === cueId);
  const graphic = cue ? show!.graphics.find((g) => g.id === cue.sourceId) : undefined;
  const map = graphic ? pollFieldMap(graphic.template.fields ?? []) : null;
  if (!cue || !map) return true;
  if (map.status && cue.values[map.status] === POLL_STATUS_CLOSED) return true;
  return map.count ? /voting closed$/.test(cue.values[map.count] ?? '') : false;
}

const same = (a: Record<string, string> | undefined, b: Record<string, string>) =>
  !!a && Object.keys(b).length === Object.keys(a).length && Object.entries(b).every(([k, v]) => a[k] === v);

export function createResultFollow(io: ResultFollowIo, figures: StorePart<FollowFigures> = storePart<FollowFigures>({})): ResultFollow {
  /** What this page last put on air for each cue, so an unchanged reading sends nothing. */
  const aired = new Map<string, Record<string, string>>();
  let alive = true;
  let running = false;
  let again = false;
  let timer: unknown = null;

  const schedule = (ms: number) => {
    if (timer !== null) io.clearTimeout(timer);
    timer = alive ? io.setTimeout(() => {
      timer = null;
      poke();
    }, ms) : null;
  };

  /** One reading. A failed read changes nothing: the next one is a moment away. */
  const read = async (): Promise<boolean> => {
    const rounds = await io.rounds().catch(() => null);
    if (!alive || !rounds) return false;
    const show = io.show();
    const target = followTarget(show, rounds);
    if (!target) {
      // No open vote with a cue: nothing follows, and the saved cue (the closing sweep's final
      // counts, or the operator's last press) is what shows. Until the sweep's write says closed,
      // the last reading stays over it, so a board press never airs the zeros of a cue prepared
      // before the vote, or an older press's counts.
      figures.set((prev) => {
        const kept = Object.fromEntries(Object.entries(prev).filter(([cueId]) => !resultCueSaysClosed(show, cueId)));
        return Object.keys(kept).length === Object.keys(prev).length ? prev : kept;
      });
      aired.clear();
      return false;
    }
    const tally = await io.tally(target.round.id).catch(() => null);
    if (!alive || !tally) return true;
    const values = followValues(target.round, tally, target.fields);
    if (!values) return true;
    figures.set((prev) => (same(prev[target.cueId], values) && Object.keys(prev).length === 1 ? prev : { [target.cueId]: values }));
    for (const id of [...aired.keys()]) if (id !== target.cueId) aired.delete(id);
    if (!io.onAir(target.cueId)) {
      // A Take airs the cue with this reading laid over it, so a Take before the next reading
      // has already sent it.
      aired.set(target.cueId, values);
      return true;
    }
    if (io.airs() && !same(aired.get(target.cueId), values)) {
      const landed = await io.air(target.cueId, values).catch(() => false);
      if (landed && alive) aired.set(target.cueId, values);
    }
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
