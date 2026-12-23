// DID THE FRAME PAINT ANYTHING - the one definition, shared by the sweeps that mount catalog
// designs in iframes.
//
// A sweep reads findings out of a rendered frame, and a frame that rendered blank has none: no
// covered text, no escaped line, no box that moved. That is also what a clean design reads as.
// A total over the run cannot tell them apart either, because it stays above zero while some
// designs are blank, so the question is asked of every frame on its own (issue #840).
//
//   await installPaintProbe(page);            // once per page
//   drawn: window.__paintedIn(frameWindow)    // in the page, at the measured pose
//   everyFramePainted(rows);                  // in node, last: rows of { id, cat, drawn, err? }
import { measured } from './measured.mjs';

/**
 * Define `window.__paintedIn(win)`: how many elements a viewer can see in a frame. It is the
 * validators' own reading of what paints (`collectPainted`) and what shows (`isVisible`, which
 * follows opacity up the tree, so a root still at opacity 0 because `play()` never ran is
 * blank), limited to what lands inside the frame. Expects those two on `window.__paintParts`.
 */
export const definePaintCounter = () => {
  window.__paintedIn = (win) => {
    const { collectPainted, isVisible } = window.__paintParts;
    return collectPainted(win.document).filter(({ el, rect }) =>
      isVisible(el, win)
      && rect.right > 0 && rect.bottom > 0 && rect.left < win.innerWidth && rect.top < win.innerHeight
      && !(el.tagName === 'IMG' && !el.naturalWidth)).length;
  };
};

/** @param {import('@playwright/test').Page} page a page of this checkout's dev server */
export async function installPaintProbe(page) {
  await page.evaluate(async () => {
    const [{ collectPainted }, { isVisible }] = await Promise.all([
      import('/src/ai/spike/spacingCheck.ts'),
      import('/src/validation/runtimeBench.ts'),
    ]);
    window.__paintParts = { collectPainted, isVisible };
  });
  await page.evaluate(definePaintCounter);
}

/**
 * End the sweep with exit 1 if any frame painted nothing, naming each one. A row that never got
 * as far as a reading (its render threw) counts as blank: it was not measured either. Call it
 * after the report and the `--json` file are written, so one blank frame does not cost the rest.
 *
 * A TRANSITION covers the frame and clears it again by itself, so at the settled pose, two
 * seconds after `play()`, an empty frame is what it should show. It is reported as not measured
 * rather than failed. The occlusion sweep looks while transitions still cover the frame, so it
 * passes no `cat` and holds them to painting like every other design.
 *
 * @param {{ id: string, cat?: string, drawn?: number, err?: string|null }[]} rows one per frame
 */
export function everyFramePainted(rows) {
  const cleared = rows.filter((r) => r.cat === 'transition' && r.drawn === 0 && !r.err);
  const blank = rows.filter((r) => !(r.drawn > 0) && !cleared.includes(r));
  if (cleared.length) {
    console.log(`\nNot measured: ${cleared.length} transition frame(s) had already cleared: ${cleared.map((r) => r.id).join(', ')}`);
  }
  if (blank.length) {
    process.exitCode = 1;
    console.error(`\nBLANK FRAMES: ${blank.length} of ${rows.length} painted nothing, so nothing was measured in them:`);
    for (const r of blank) console.error(`  ${r.id}${r.err ? ` - ${r.err}` : ''}`);
    throw new Error(`${blank.length} of ${rows.length} frames painted nothing`);
  }
  // A run scoped to transitions alone has nothing left to measure once they have cleared. No rows at
  // all is still refused.
  if (cleared.length && cleared.length === rows.length) {
    measured.optional(0, 'painted frames', 'every design in this run is a transition, which clears the frame by itself');
    return;
  }
  measured(rows.length - cleared.length, 'painted frames');
}
