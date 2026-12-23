// covers: src/assets/flexGapShim.js, src/templates/poll/results.ts

import { test, expect } from '@playwright/test';

// A GRAPHIC LOADED BEFORE IT IS SHOWN has no layout to measure, and a frame hidden again after its
// first layout keeps its old viewport size without one. Whatever is measured at load has to wait
// for the page: the result boards' figures column (#4014) and the flex gap shim's engine test (#4016).
test('what is measured at load waits until the graphic is on the page', async ({ page }) => {
  await page.goto('/app');
  const got = await page.evaluate(async () => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    // `load`: on the page, hidden until loaded, or hidden with one layout in between.
    // `oldEngine`: the shim's test answers as an engine without flex gap does, and no resize is heard.
    async function run(id: string, load: 'shown' | 'hidden' | 'glimpsed', oldEngine = false) {
      const tpl = variantById(id)!.create({});
      let html = composeDocument(tpl);
      if (oldEngine) {
        const answer = "height === 1 ? 'has' : 'lacks'";
        if (!html.includes(answer)) throw new Error('the shim no longer answers with: ' + answer);
        html = html.replace(answer, "'lacks'").replace('<head>',
          '<head><script>addEventListener("resize", function (e) { e.stopImmediatePropagation(); }, true)</' + 'script>');
      }
      const frame = document.createElement('iframe');
      frame.style.cssText = `position:fixed;left:0;top:0;border:0;width:${tpl.resolution.width}px;height:${tpl.resolution.height}px`;
      if (load !== 'shown') frame.style.display = 'none';
      await new Promise((r) => { frame.onload = r; frame.srcdoc = html; document.body.append(frame); });
      const doc = frame.contentDocument!;
      await doc.fonts.ready;
      await frames();
      if (load === 'glimpsed') {
        frame.style.display = '';
        doc.body.getBoundingClientRect();
        frame.style.display = 'none';
        await frames();
      }
      frame.style.display = '';
      // The first layout asks for the fonts, and the layouts that wait for them run just after.
      do { await frames(); await doc.fonts.ready; await frames(); } while (doc.fonts.status === 'loading');
      const bars = [...doc.querySelectorAll<HTMLElement>('.poll-bar')].map((el) => el.offsetWidth);
      const margins = [...doc.body.querySelectorAll<HTMLElement>('*')].filter((el) => /margin/.test(el.style.cssText)).length;
      frame.remove();
      return { bars, margins };
    }
    const out: Record<string, { bars: number[]; margins: number }> = {};
    for (const load of ['shown', 'hidden', 'glimpsed'] as const) {
      out[`pl06 ${load}`] = await run('pl06', load);
      out[`sb22 ${load}`] = await run('sb22', load);
      out[`sb22 ${load}, old engine`] = await run('sb22', load, true);
    }
    return out;
  });

  expect(got['pl06 shown'].bars.length, 'pl06 draws bars').toBeGreaterThan(1);
  expect(got['sb22 shown, old engine'].margins, 'the shim stands in for the gaps').toBeGreaterThan(0);
  for (const load of ['hidden', 'glimpsed']) {
    expect(got[`pl06 ${load}`].bars, `pl06 ${load}: bar lengths`).toEqual(got['pl06 shown'].bars);
    expect(got[`sb22 ${load}`].margins, `sb22 ${load}: a margin beside a working gap`).toBe(0);
    expect(got[`sb22 ${load}, old engine`].margins, `sb22 ${load}: margins without flex gap`)
      .toBe(got['sb22 shown, old engine'].margins);
  }
});
