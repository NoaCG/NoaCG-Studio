import { canonicalJson } from '../backend/unitPatch.ts';
import type { LookLayer, Measurement, PublishedMeasurement, Size } from './cueAdjust.ts';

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
  box?: PublishedMeasurement;
  frame: Size;
  stage: Size;
}

/** The box a page measured, marked `exact` when it is of what the published cue holds: a fresh
 *  measurement (`geometryOf`), of `aired` values no data feed or draft made differ from `values`. */
export function measuredBox(state: { m: Measurement | null; fresh: boolean }, aired: Record<string, string>, values: Record<string, string>): PublishedMeasurement | null {
  return state.m && state.fresh && canonicalJson(aired) === canonicalJson(values) ? { ...state.m, exact: true } : state.m;
}

/** Publish the adjustment inputs even for an unadjusted cue, which still carries its frame. */
export function publishedAdjustOf(
  graphic: { id: string; adjust?: unknown },
  cue: { adjust?: unknown },
  look: LookLayer | undefined,
  box: PublishedMeasurement | null | undefined,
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

