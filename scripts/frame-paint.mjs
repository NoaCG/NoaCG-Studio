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
//   everyFramePainted(rows);                  // in node: rows of { id, drawn, err? }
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
 * as far as a reading (its render threw) counts as blank: it was not measured either.
 *
 * @param {{ id: string, drawn?: number, err?: string|null }[]} rows one per frame
 */
export function everyFramePainted(rows) {
  const blank = rows.filter((r) => !(r.drawn > 0));
  if (blank.length) {
    process.exitCode = 1;
    console.error(`\nBLANK FRAMES: ${blank.length} of ${rows.length} painted nothing, so nothing was measured in them:`);
    for (const r of blank) console.error(`  ${r.id}${r.err ? ` - ${r.err}` : ''}`);
    throw new Error(`${blank.length} of ${rows.length} frames painted nothing`);
  }
  measured(rows.length, 'painted frames');
}
