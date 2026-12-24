// covers: src/templates/lowerThirds/**, src/templates/tickers/**, src/templates/contract.ts, src/templates/shared/base.ts

import { test, expect } from '@playwright/test';
import { toApp } from '../_bench';
import { SCOPE_NOTE, categoryOutOfScope } from '../_catalogScope';

test(`lower thirds stay clear of the tickers of every family that has them${SCOPE_NOTE}`, async ({ page }) => {
  test.skip(categoryOutOfScope('lower-third') && categoryOutOfScope('ticker'), 'nothing that stacks is in scope');
  test.setTimeout(180_000);
  await toApp(page);
  const rows = await page.evaluate(async () => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const families = new Set(CATALOG.ticker.map((v) => v.styleTag));
    // Measured whole even under a slice: the property is between two designs, not in one.
    const designs = (['ticker', 'lower-third'] as const).flatMap((category) => CATALOG[category]
      .filter((v) => families.has(v.styleTag) && v.defaultZone.startsWith('bottom')));
    const jobs = [[1920, 1080], [1080, 1920]].flatMap(([width, height]) => designs.map((v) => ({ v, width, height })));
    const measure = async ({ v, width, height }: (typeof jobs)[number]) => {
      const frame = document.createElement('iframe');
      frame.style.cssText = `position:fixed;left:-5000px;top:0;border:0;width:${width}px;height:${height}px`;
      const resolution = { width, height, label: `${width}x${height}` };
      frame.srcdoc = composeDocument(v.create({ resolution }));
      const loaded = new Promise((resolve) => { frame.onload = resolve; });
      document.body.appendChild(frame);
      await loaded;
      const doc = frame.contentDocument!;
      await doc.fonts.ready;
      // Unplayed, a graphic already sits at its final layout.
      const box = doc.querySelector(`.${v.category}`)!.getBoundingClientRect();
      frame.remove();
      return { id: v.id, category: v.category, frame: `${width}x${height}`, height, top: box.top, bottom: box.bottom };
    };
    const rows: Awaited<ReturnType<typeof measure>>[] = [];
    for (let i = 0; i < jobs.length; i += 12) rows.push(...await Promise.all(jobs.slice(i, i + 12).map(measure)));
    return rows;
  });

  for (const frame of new Set(rows.map((r) => r.frame))) {
    const at = rows.filter((r) => r.frame === frame);
    const tickers = at.filter((r) => r.category === 'ticker');
    const straps = at.filter((r) => r.category === 'lower-third');
    expect(tickers.length, frame).toBeGreaterThan(15);
    expect(straps.length, frame).toBeGreaterThan(80);
    // The two double-deckers are not promised the room.
    const stripTop = Math.min(...tickers.filter((r) => !['tk20', 'tk22'].includes(r.id)).map((r) => r.top));
    expect(straps.filter((r) => r.bottom >= stripTop).map((r) => `${r.id} ends at ${r.bottom}, a ticker starts at ${stripTop}`), frame).toEqual([]);
    // The strip, and so its words, stays inside the 5% safe inset.
    expect(tickers.filter((r) => r.bottom > r.height * 0.95 + 0.5).map((r) => `${r.id} ends at ${r.bottom}`), frame).toEqual([]);
  }
});
