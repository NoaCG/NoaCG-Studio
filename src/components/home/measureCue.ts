// MEASURE A CUE THAT IS NOT ON PREVIEW (docs/work-specs/playout-adjustments/spec.md, "Where the box
// lives"): the graphic composed in a hidden frame of its own resolution, settled with the cue's
// values and measured three times in 250 ms (preview/settleGraphic.ts `measureGraphic`, qualified by
// control/cueAdjust.ts `MEASURE_QUALIFY`). The browser half of control/adjustGeometry.ts `createMeasurer`.
//
// The frame and its measurement are preview/measureDocument.ts's, shared with an output.

import { composeDocument } from '../../preview/composeDocument';
import { guardLoops, noteStoppedMeasuring, wasStoppedMeasuring } from '../../preview/guardLoops';
import { measureDocument, type Qualify } from '../../preview/measureDocument';
import { MEASURE_ON_PAGE, type Measurement } from '../../control/cueAdjust';
import type { DocumentStyle } from '../../control/cueStyle';
import type { SpxTemplate } from '../../model/types';

/** How long one cue may take before it has no measurement. */
const MEASURE_CAP_MS = 5_000;
/** The same on the phone page, where nothing waits for it and a slow phone may need seconds to load it. */
export const PHONE_MEASURE_CAP_MS = 15_000;

/** The type and colour a document is told to draw in (previewProtocol.ts `style`). */
export interface PreviewStyle extends DocumentStyle {
  /** The style's identity (control/cueAdjust.ts `styleKey`), so a surface compares it, not the bytes. */
  id: string;
}

export function measureCue(template: SpxTemplate, values: Record<string, string>, style: PreviewStyle | null = null, qualify: Qualify<Measurement> = MEASURE_ON_PAGE, capMs = MEASURE_CAP_MS): Promise<Measurement | null> {
  return measure(template, values, style, qualify, capMs, false);
}

/** The same for a measurement nobody asked for: a graphic stopped in a measuring frame on this page
 *  already (preview/guardLoops.ts) gets the answer it got then, without holding the page again. */
export function measureCueBehind(template: SpxTemplate, values: Record<string, string>, style: PreviewStyle | null = null, qualify: Qualify<Measurement> = MEASURE_ON_PAGE, capMs = MEASURE_CAP_MS): Promise<Measurement | null> {
  return measure(template, values, style, qualify, capMs, true);
}

function measure(template: SpxTemplate, values: Record<string, string>, style: PreviewStyle | null, qualify: Qualify<Measurement>, capMs: number, behind: boolean): Promise<Measurement | null> {
  const srcdoc = guardLoops(composeDocument(template, { liveControl: true }), true);
  if (behind && wasStoppedMeasuring(srcdoc)) return Promise.resolve(null);
  return measureDocument({
    srcdoc,
    size: template.resolution,
    values,
    style: style ? { vars: style.vars, faces: style.faces, logo: style.logo } : null,
    capMs,
    onStopped: () => noteStoppedMeasuring(srcdoc),
  }, qualify);
}
