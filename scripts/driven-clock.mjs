// A clock, frames and timers a test advances by hand, for running catalog designs in a page:
// src/preview/drivenClock.ts, with the two helpers every such test needs. `installDrivenPage(page)`
// puts all of it on a page from `withBundledPage` (scripts/catalog-emit.mjs).

import { DRIVEN_CLOCK } from '../src/preview/drivenClock.ts';

export { DRIVEN_CLOCK };


/** Runs in the browser. `__mountDesign(template, head)` composes a design (NOACG_COMPOSE must be on
 *  the page) into a fresh iframe of its own size with the driven clock and `head` (optional
 *  markup, such as a test's font faces) ahead of everything, and hands back its window.
 *
 *  `__importDraft(svg)` is the draft the wizard builds when a file is dropped, for building an
 *  imported design without the wizard: the wizard's own `svgDraftFromImport` (`import/draft.ts`),
 *  for a fresh draft in the default 1920x1080 frame, behaviour proposal included. It needs
 *  NOACG_DRAFT on the page. */
const PAGE_HELPERS = (clock) => {
  window.__TEST_CLOCK = clock;
  window.__mountDesign = async (template, head = '') => {
    const html = window.NOACG_COMPOSE.composeDocument(template);
    const first = clock + head;
    const srcdoc = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + first) : first + html;
    document.getElementById('fx')?.remove();
    const frame = document.createElement('iframe');
    frame.id = 'fx';
    frame.style.cssText = `position:fixed;left:0;top:0;width:${template.resolution.width}px;height:${template.resolution.height}px;border:0;`;
    await new Promise((resolve) => { frame.onload = resolve; frame.srcdoc = srcdoc; document.body.appendChild(frame); });
    return frame.contentWindow;
  };
  window.__importDraft = (svg) => window.NOACG_DRAFT.svgDraftFromImport(svg, {
    resolution: { width: 1920, height: 1080 },
    previous: { name: '', designSvg: null },
  });
};

/** Put the driven clock and the helpers above on a 1920x1080 page. */
export async function installDrivenPage(page) {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.evaluate(PAGE_HELPERS, DRIVEN_CLOCK);
}
