import type { LookLayer, Measurement, Size } from './cueAdjust.ts';

/** The adjustment records and geometry carried with a published cue. */
export interface PublishedAdjust {
  /** The pool graphic's id: what a measurement and the look are keyed by. */
  graphicId: string;
  /** The graphic's default and the cue's own record, as stored (absent: none at that scope). */
  graphic?: unknown;
  cue?: unknown;
  /** The production look on this graphic while it is on. */
  look?: LookLayer;
  /** The production page's measurement of this cue, or none. */
  box?: Measurement;
  frame: Size;
  stage: Size;
}

/** Publish the adjustment inputs even for an unadjusted cue, which still carries its frame. */
export function publishedAdjustOf(
  graphic: { id: string; adjust?: unknown },
  cue: { adjust?: unknown },
  look: LookLayer | undefined,
  box: Measurement | null | undefined,
  frame: Size,
  stage: Size,
): PublishedAdjust {
  return {
    graphicId: graphic.id,
    ...(graphic.adjust !== undefined ? { graphic: graphic.adjust } : {}),
    ...(cue.adjust !== undefined ? { cue: cue.adjust } : {}),
    ...(look ? { look } : {}),
    ...(box ? { box } : {}),
    frame,
    stage,
  };
}

