// covers: src/templates/**

import { test, expect, type Page, type FrameLocator } from '@playwright/test';
import { bootstrapGraphic } from './_create';
import { mountWorkingDocument, updateWorkingDocument } from './_frame';
import { sampleName } from '../src/templates/shared/sampleNames';

// The NoaCG house family (styleTag 'noacg') — the brand-kit overlays rebuilt as first-class
// catalog templates: one create + play + behavior spec per house mechanism (the standard
// lower thirds are covered by the shared sweep; here the family's own runtime is exercised —
// the live clock, the sign-colored market deltas, and the label chip structure).

/** Create the house variant through the live door and mount it the way playout composes it:
 *  the document whose runtime (the clock, the ticker rebuild, the chip stack) these cases read,
 *  fed the sample data the create put in the store (the mounted document renders the design's
 *  own defaults until an update arrives, and the markets list lives in the sample). */
async function createFrom(page: Page, categoryName: string, variantName: string): Promise<FrameLocator> {
  await bootstrapGraphic(page, { category: categoryName, name: variantName });
  const doc = await mountWorkingDocument(page);
  const sample = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    return useTemplateStore.getState().sampleData as Record<string, string>;
  });
  await updateWorkingDocument(doc, sample);
  return doc;
}

/** play() on the mounted document, the way playout starts it. */
async function play(doc: FrameLocator): Promise<void> {
  await doc.locator('body').evaluate(() => (window as unknown as { play: () => void }).play());
}

test('house strap: creates from the noacg family and plays', async ({ page }) => {
  const doc = await createFrom(page, 'lower-third', 'House Strap');
  await play(doc);
  await expect
    .poll(async () => doc.locator('.lower-third').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('1');
  // Bound to the roster, not to a literal: sample names are product copy that changes in one
  // place (src/templates/shared/sampleNames.ts), and a spec restating one would fail the next
  // time somebody edits the words rather than the behaviour.
  await expect(doc.locator('#f0')).toHaveText(sampleName('lt11'));
  // The house label voice: the title line renders in the bundled mono face.
  await expect
    .poll(async () =>
      doc.locator('.lower-third-title').evaluate((el) => getComputedStyle(el).fontFamily),
    )
    .toContain('JetBrains Mono');
});

test('house clock bug: the live clock ticks and the logo replaces the mark', async ({ page }) => {
  const doc = await createFrom(page, 'corner-bug', 'House Clock');
  await play(doc);
  await expect
    .poll(async () => doc.locator('.corner-bug').evaluate((el) => getComputedStyle(el).opacity))
    .toBe('1');
  // The clock paints real local time and ticks once a second.
  const clock = doc.locator('#corner-bug-clock');
  await expect(clock).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
  const first = await clock.textContent();
  await expect(clock).not.toHaveText(first!, { timeout: 3000 });
  // Three-bar placeholder shows until a logo is picked.
  await expect(doc.locator('.corner-bug-mark')).toBeVisible();
});

test('house markets: deltas are colored by sign', async ({ page }) => {
  const doc = await createFrom(page, 'ticker', 'House Markets');
  await play(doc);
  // rebuildTicker renders the items twice (marquee): 4 gains + 2 losses per set.
  await expect(doc.locator('#ticker-track .ticker-up')).toHaveCount(8);
  await expect(doc.locator('#ticker-track .ticker-down')).toHaveCount(4);
  await expect(doc.locator('#ticker-track .ticker-up').first()).toHaveText('+1.24%');
});

test('house breaking: chip and headline stack in visual order', async ({ page }) => {
  const doc = await createFrom(page, 'lower-third', 'House Breaking');
  await play(doc);
  await expect(doc.locator('#f0')).toHaveText('Coalition talks reach midnight deadline');
  await expect(doc.locator('#f1')).toHaveText('Breaking');
  // The chip (f1) renders ABOVE the headline (f0) even though the field order is f0-first.
  const chipY = await doc.locator('#f1').evaluate((el) => el.getBoundingClientRect().top);
  const headY = await doc.locator('#f0').evaluate((el) => el.getBoundingClientRect().top);
  expect(chipY).toBeLessThan(headY);
});

test('house lower thirds stay clear of the house tickers', async ({ page }) => {
  await page.goto('/app');
  const rows = await page.evaluate(async () => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const designs = (['ticker', 'lower-third'] as const).flatMap((category) => CATALOG[category]
      .filter((v) => v.styleTag === 'noacg' && v.defaultZone.startsWith('bottom')));
    // Size L (styleVocabulary.ts) is the tallest a strip is offered at.
    const jobs = designs.flatMap((v) => [[1920, 1080, 1], [1920, 1080, 1.25], [1080, 1920, 1]].map(([width, height, size]) => ({ v, width, height, size })));
    return Promise.all(jobs.map(async ({ v, width, height, size }) => {
      const frame = document.createElement('iframe');
      frame.style.cssText = `position:fixed;left:-5000px;top:0;border:0;width:${width}px;height:${height}px`;
      const resolution = { width, height, label: `${width}x${height}` };
      frame.srcdoc = composeDocument(v.create({ resolution, sizeScale: size }));
      const loaded = new Promise((resolve) => { frame.onload = resolve; });
      document.body.appendChild(frame);
      await loaded;
      const doc = frame.contentDocument!;
      await doc.fonts.ready;
      // Unplayed, a graphic already sits at its final layout.
      const box = doc.querySelector(`.${v.category}`)!.getBoundingClientRect();
      frame.remove();
      return { id: v.id, category: v.category, frame: `${width}x${height} at ${size}`, height, top: box.top, bottom: box.bottom };
    }));
  });

  for (const frame of new Set(rows.map((r) => r.frame))) {
    const at = rows.filter((r) => r.frame === frame);
    const tickers = at.filter((r) => r.category === 'ticker');
    const straps = at.filter((r) => r.category === 'lower-third');
    expect(tickers.length, frame).toBeGreaterThan(3);
    expect(straps.length, frame).toBeGreaterThan(15);
    // The Split Deck is two strips high and is not promised the room.
    const stripTop = Math.min(...tickers.filter((r) => r.id !== 'tk20').map((r) => r.top));
    expect(straps.filter((r) => r.bottom >= stripTop).map((r) => `${r.id} ends at ${r.bottom}, a ticker starts at ${stripTop}`), frame).toEqual([]);
    // The strip, and so its words, stays inside the 5% safe inset.
    expect(tickers.filter((r) => r.bottom > r.height * 0.95 + 0.5).map((r) => `${r.id} ends at ${r.bottom}`), frame).toEqual([]);
  }
});
