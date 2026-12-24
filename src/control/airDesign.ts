// WHICH GRAPHICS ON AIR SHOW ANOTHER DESIGN THAN PROGRAM DRAWS (issue #4172). PROGRAM draws the
// production as it is saved here. An output keeps the design a graphic went on air with: until the
// change is published, and then until that graphic's next Take or Out (per-graphic replacement).

import type { HeldVersion, OutputReady } from './readiness';

/** Whether an output holds the published version, or has named every graphic still waiting for it. One
 *  that must reload whole waits without naming any (no `w`). */
const settled = (ready: OutputReady, published: HeldVersion): boolean =>
  ready.v?.h === published.h || (ready.chg?.v.h === published.h && ready.chg.s !== 'preparing' && !!ready.chg.w);

/**
 * The graphics PROGRAM draws in another design than the outputs hold. The page names those on air;
 * one off air counts too, since a Take before an output has built its change airs the old design.
 *
 * `edited`: those a publish would change now. `outputs`: what each connected output reports.
 * `before`: the last answer, kept while an output is taking in a publish and has not said which wait.
 */
export function otherDesigns(at: {
  edited: readonly string[];
  published: HeldVersion | null;
  outputs: readonly OutputReady[];
  before: readonly string[];
}): string[] {
  const { published } = at;
  if (!published) return [];
  const other = new Set(at.edited);
  for (const ready of at.outputs) {
    if (!settled(ready, published)) at.before.forEach((g) => other.add(g));
    if (ready.chg?.v.h !== published.h) continue;
    ready.chg.w?.forEach((g) => other.add(g));
    if (ready.chg.s === 'preparing') ready.chg.b?.forEach((g) => other.add(g));
    if (ready.chg.s === 'failed') ready.chg.is?.forEach((i) => i.g && other.add(i.g));
  }
  return [...other];
}
