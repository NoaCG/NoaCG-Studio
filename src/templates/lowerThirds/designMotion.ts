// A design's OWN motion, layered on the shared preset bank through the `refine` seam that
// defineVariant already takes (shared/standard.ts). The preset still authors the label's motion;
// a design that draws parts no preset knows about (a leader, a hanging card) adds their tracks here
// and moves the preset's later where its own parts have to land first.
//
// The types are read off defineVariant's signature, so this file never imports from src/blocks.
//
// WHAT SURVIVES WHAT: the refine runs at create(), for whichever preset the wizard picked. A preset
// swapped later in the Motion panel rewrites the steps without it, so every part a refine animates
// must rest VISIBLE in the design's CSS - the swap then leaves a correct still part, never a
// missing one.

import { defineVariant } from './shared';

type Refine = NonNullable<ReturnType<NonNullable<Parameters<typeof defineVariant>[3]>>>;
export type AnimData = Parameters<Refine>[0];
export type AnimStep = AnimData['steps'][number];

/** Seconds to the millisecond, so a shifted keyframe never serialises as 0.8000000000000002. */
export const round = (t: number): number => Math.round(t * 1000) / 1000;

/** The preset's tracks with every MOVING track delayed by `by` seconds. A single-keyframe track
 *  is a SET (a stepped line's hidden pose), and it keeps its time so the pose holds from t=0. */
export function delayed(step: AnimStep, by: number): AnimStep['layers'] {
  const layers: AnimStep['layers'] = {};
  for (const [selector, tracks] of Object.entries(step.layers)) {
    layers[selector] = {};
    for (const [prop, kfs] of Object.entries(tracks)) {
      layers[selector][prop] = kfs.length < 2 ? kfs : kfs.map((k) => ({ ...k, time: round(k.time + by) }));
    }
  }
  return layers;
}

/** A copy of the data whose steps can be edited, with the Enter and Out steps named. Null when
 *  the data has a single step, where there is no Out to add an exit to. */
export function editableSteps(data: AnimData): { steps: AnimStep[]; enter: AnimStep; out: AnimStep } | null {
  const steps = data.steps.map((s) => ({ ...s, layers: { ...s.layers } }));
  const enter = steps[0];
  const out = steps[steps.length - 1];
  if (!enter || !out || enter === out) return null;
  return { steps, enter, out };
}

/** The step's tracks with only the TEXT LINES (`#fN`) moved later: the box keeps its time while
 *  the design's own parts land before the words. The step is lengthened to match. */
export function linesLater(step: AnimStep, by: number): void {
  const later = delayed(step, by);
  for (const selector of Object.keys(step.layers)) {
    if (/^#f\d+$/.test(selector)) step.layers[selector] = later[selector];
  }
  step.duration = round(step.duration + by);
}
