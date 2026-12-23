import { STAGE_FIT_HEAD_V1, STAGE_FIT_HEAD_V2, STAGE_READY_V1, STAGE_READY_V2 } from '../templates/shared/stageFit';

/**
 * The stage fit's wait for the page, for graphics saved before it (templates/shared/stageFit.ts).
 *
 * A staged graphic carries the fit as code, so one saved earlier still ends its calibration while it
 * is not shown and then holds every line to one row. Only the two openings the wait hangs on are
 * swapped, and they are the same text in every version the product has emitted. The three versions
 * of 21 August 2026, before `stageFitBoxes`, lack what the wait needs and are left as they are.
 * The measuring itself stays the version the graphic was saved with, so a graphic that was measured
 * on the page keeps its sizes. A runtime where either opening was rewritten is left as written.
 */
export function upgradeStageFit(js: string): string {
  if (!js.includes('function fitStagedText() {')) return js;
  const windows = js.includes('\r\n');
  const unix = windows ? js.replace(/\r\n/g, '\n') : js;
  // A graphic inserted into another carries a second copy, and each copy needs both openings.
  const copies = unix.split(STAGE_FIT_HEAD_V1).length;
  if (copies === 1 || copies !== unix.split(STAGE_READY_V1).length || !unix.includes('function stageFitBoxes() {')) return js;
  const upgraded = unix.split(STAGE_FIT_HEAD_V1).join(STAGE_FIT_HEAD_V2).split(STAGE_READY_V1).join(STAGE_READY_V2);
  return windows ? upgraded.replace(/\n/g, '\r\n') : upgraded;
}
