import { STAGE_FIT_HEAD, STAGE_FIT_HEAD_V1, STAGE_READY, STAGE_READY_V1 } from '../templates/shared/stageFit';

/** The second opening (23 to 29 December 2026) waited for the page, and is told by its two ends. */
const HEAD_V2 = /\/\/ THE CALIBRATION WAITS FOR THE PAGE\.[\s\S]*?\nfunction fitStagedText\(\) \{\n {2}if \(stageStillHeld\(\)\) return;\n {2}var lines = stagedLines\(\);\n/g;
/** Its two published texts, as `mark` reads them. Anything else in there was written by hand. */
const HEAD_V2_MARKS = [-1503495046, 1797860062];
const READY_V2 = `  document.fonts.ready.then(function stageCalibrate() {
    if (stageHoldForPage(stageCalibrate)) return;
    // Re-measure from scratch: the reserve taken against the fallback face is not this design's.
`;

function mark(text: string): number {
  let sum = 0;
  for (let i = 0; i < text.length; i++) sum = (Math.imul(sum, 31) + text.charCodeAt(i)) | 0;
  return sum;
}

/**
 * The stage fit's measuring by the design's own words, for graphics saved before it
 * (templates/shared/stageFit.ts).
 *
 * A staged graphic carries the fit as code, so one saved earlier still measures whatever text is
 * there when its fonts are in. Only the two openings the measuring hangs on are swapped, and they are
 * known word for word in every version the product has emitted. The three versions of 21 August
 * 2026, before `stageFitBoxes`, lack what it needs and are left as they are. The three after them have
 * no `stageLayoutHeight`: they get the measuring and keep the panel's full height. The fit itself stays
 * the version the graphic was saved with. A runtime where an opening was rewritten is left as written.
 */
export function upgradeStageFit(js: string): string {
  if (!js.includes('function fitStagedText() {')) return js;
  const windows = js.includes('\r\n');
  const unix = windows ? js.replace(/\r\n/g, '\n') : js;
  const count = (text: string, part: string) => text.split(part).length - 1;
  let upgraded = unix.split(STAGE_FIT_HEAD_V1).join(STAGE_FIT_HEAD);
  upgraded = upgraded.replace(HEAD_V2, (head) => HEAD_V2_MARKS.includes(mark(head)) ? STAGE_FIT_HEAD : head);
  upgraded = upgraded.split(STAGE_READY_V1).join(STAGE_READY).split(READY_V2).join(STAGE_READY);
  // A graphic inserted into another carries a second copy, and each copy needs both openings.
  const copies = count(unix, 'function fitStagedText() {');
  if (count(unix, STAGE_FIT_HEAD) === copies || !unix.includes('function stageFitBoxes() {')) return js;
  if (count(upgraded, STAGE_FIT_HEAD) !== copies || count(upgraded, STAGE_READY) !== copies) return js;
  return windows ? upgraded.replace(/\n/g, '\r\n') : upgraded;
}
