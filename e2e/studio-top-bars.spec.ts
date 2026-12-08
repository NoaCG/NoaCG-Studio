// covers: src/components/StudioNav.tsx, src/components/NewGraphicButton.tsx, src/components/BrandLogo.tsx
// covers: src/components/home/{HomePage,ProductionShell,GraphicControlPage}.tsx
// covers: src/components/video/VideoAppShell.tsx, src/components/editorFoundation/EditorFoundation.tsx
// covers: src/components/wizard/CreationWizard.tsx

import { test, expect, type Page } from '@playwright/test';
import { awaitDurableReady, settleDurableWrites } from './_durable';

// THE STUDIO NAV IN ONE PLACE (#765). Operators press the logo, Home and + New graphic by habit,
// so the three sit at the same pixels on every studio top bar: Home, the wizard, a production, a
// graphic's control page, the video shell and the editor. Each bar wears the one `StudioNav`
// (src/components/StudioNav.tsx); this measures the result, so a bar that pads itself differently
// or puts something before the nav fails here rather than in an operator's hand.

type Place = { logo: number[]; home: number[]; newGraphic: number[] };

/** Where the open surface's bar draws the logo mark and the two doors, once the fonts are in
 *  (a door laid out in the fallback face is a pixel or two off; e2e/wizard-shell.spec.ts). */
const place = (page: Page): Promise<Place> =>
  page.evaluate(async () => {
    document.body.getBoundingClientRect();
    await document.fonts.ready;
    // The wizard opens OVER Home, so its header is the bar on screen when it is there.
    const nav = (document.querySelector('.wz-wizard .shell-nav') ?? document.querySelector('.shell-nav'))!;
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height].map(Math.round);
    };
    return {
      logo: box(nav.querySelector('.brand-lockup__mark')!),
      home: box(nav.querySelector('[data-door="home"]')!),
      newGraphic: box(nav.querySelector('[data-door="new-graphic"]')!),
    };
  });

/** Every place within a pixel of the reference: a sub-pixel centring difference between bars of
 *  different heights is not a door that moved. */
function expectSamePlace(actual: Place, reference: Place, label: string) {
  for (const key of ['logo', 'home', 'newGraphic'] as const) {
    actual[key].forEach((value, i) =>
      expect(Math.abs(value - reference[key][i]), `${label}: ${key} [x,y,w,h] ${actual[key]} against ${reference[key]}`).toBeLessThanOrEqual(1),
    );
  }
}

// 1280 is under the 1365 tier, where every bar drops the wordmark together.
const WIDTHS = [1920, 1366, 1280];

test('logo, Home and + New graphic sit in the same place on every studio bar', async ({ page }) => {
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  await awaitDurableReady(page);
  const seeded = await page.evaluate(async () => {
    const { createShowNamed, addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const show = createShowNamed('Top bar check');
    addGraphicToShow(show.id, variantsFor('lower-third')[0].create({}));
    const { doc, error } = createGraphic(variantsFor('lower-third')[0].create({}), { name: 'Top bar graphic' });
    if (error) throw new Error(error);
    return { show: show.id, graphic: doc.id };
  });
  await settleDurableWrites(page);

  const home: Record<number, Place> = {};
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    home[width] = await place(page);
  }
  /** The open surface at every width, against Home at the same width. */
  const matchesHome = async (surface: string) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      expectSamePlace(await place(page), home[width], `${surface} at ${width}px`);
    }
  };

  // A section is another page; Home turns from the current marker into a door, in the same box.
  await page.getByTestId('home-nav-graphics').click();
  await matchesHome('Home section');

  await page.getByTestId('home-new-project').click();
  await expect(page.getByTestId('creation-wizard')).toBeVisible();
  await matchesHome('wizard');

  await page.goto(`/app#/production/${seeded.show}`);
  await expect(page.getByTestId('production-name')).toBeVisible();
  await matchesHome('production');

  await page.goto(`/app#/control/${seeded.graphic}`);
  await expect(page.getByTestId('graphic-control-page')).toBeVisible();
  await matchesHome('control page');

  await page.goto('/app?editor=foundation#/editor-foundation');
  await expect(page.getByTestId('editor-foundation')).toBeVisible();
  await matchesHome('editor');

  await page.goto('/app#/video');
  await expect(page.getByTestId('video-shell')).toBeVisible();
  await matchesHome('video');
});
