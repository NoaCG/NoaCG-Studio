// ALL OUT'S TARGETS AND PACE, plain functions so they run in Node (scripts/all-out.test.mjs). The
// send is hostedControl.ts `sendControlVerbs`; the press is the production page's All out; what
// the heads say is hostedControl.ts `headsSay`.

/** What All out clears (playout-workflow-simplification D11): every graphic this page has up and
 *  every one the server's heads say is on, since the page's list misses a graphic whose cue marker
 *  went missing. When neither knows of any in a published production, every graphic the heads have
 *  no word on: a renderer can keep graphics across a republish that no head remembers, and the
 *  panic control must never skip them. One a head says is off was stopped in this log already, so
 *  clearing it again would only spend the burst allowance the operator's next Takes need.
 *  `doubt`: beside all of that, the graphics a Take of this page may have put on air with no word of
 *  it yet (#5089). They never count as known to be on, so they turn no rule above off. */
export function allOutTargets(input: {
  local: readonly string[];
  doubt?: readonly string[];
  /** Per graphic, whether the heads say it is on; null where the page follows no head. */
  heads: ReadonlyMap<string, boolean> | null;
  all: readonly string[];
  published: boolean;
  /** Graphics All out leaves as they are, on or off, whoever names them: the scene graphics of a
   *  production with OBS scenes on (docs/work-specs/obs-scenes/spec.md OS1b C9). */
  keep?: ReadonlySet<string>;
}): string[] {
  const onServer = [...(input.heads ?? [])].filter(([, on]) => on).map(([graphic]) => graphic);
  const named = [...new Set([...input.local, ...onServer])];
  const unknown = named.length || !input.published ? [] : input.all.filter((graphic) => !input.heads?.has(graphic));
  return [...new Set([...named, ...(input.doubt ?? []), ...unknown])].filter((graphic) => !input.keep?.has(graphic));
}

/** The button's words on hover: with scene graphics in the production, what the press leaves on. */
export const allOutTitle = (keeps: boolean): string =>
  keeps ? 'Take everything off except the scenes’ graphics. Each of those has its own Out.' : 'Play every live layer off and clear the frame';

/** How long All out reads Clearing… waiting for the heads to say each graphic is off, before it
 *  names the ones that are not (AC-13). */
export const ALL_OUT_CONFIRM_MS = 5_000;

/** The server's burst cap (`control_send_seq`): a press is refused when it takes the production past
 *  50 command rows in 5 s, or past 100 rows of Outs, which count apart (migration 0205, #4912). */
export const BURST_WINDOW_MS = 5_000;
/** The rows one All out may put in one window. It leaves room for the operator's next Takes on a
 *  database without 0205, where Outs spend the same 50; raise it only once every database has that. */
export const ALL_OUT_ROWS_PER_WINDOW = 40;

/** Which wave each of All out's batches leaves in, given their row counts: a wave holds at most
 *  `budget` rows, and the next one leaves a window after the last landed. */
export function allOutWaves(rows: readonly number[], budget = ALL_OUT_ROWS_PER_WINDOW): number[] {
  let wave = 0;
  let used = 0;
  return rows.map((n) => {
    if (used > 0 && used + n > budget) {
      wave += 1;
      used = 0;
    }
    used += n;
    return wave;
  });
}
