// covers: src/components/home/{FirstTour,ProductionShell,ProductionSetupMenu}.tsx, src/components/home/{firstTour.ts,FirstTour.css}
// covers: src/components/PanelBoundary.tsx
//
// THE FIRST-TIME TOUR (#5178): the walk on a computer and a phone, and that Take, Out and their keys work
// as without it. Who gets it is scripts/first-tour.test.mjs; a show on air is e2e/configured/first-tour-on-air.spec.ts.

import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { settleDurableWrites } from './_durable';
import { parkFocusOffControls } from './_keys';

const KEY = 'noacg-first-tour';
const card = (page: Page) => page.getByTestId('first-tour');
const step = (page: Page, id: string) => expect(card(page)).toHaveAttribute('data-step', id);
const next = (page: Page) => page.getByTestId('first-tour-next').click();

/** A first production with one cue. A test run notes nobody as new (FirstTour.tsx), so this does. */
async function firstProduction(page: Page, note: string | null = 'new'): Promise<string> {
  await bootstrapGraphic(page);
  if (note) await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, note]);
  return openProductionWithCurrent(page, 'First show');
}

/** The card is drawn inside the window and over nothing that sends to air. */
async function clearOfAir(page: Page): Promise<void> {
  await expect(card(page)).toBeVisible();
  const over = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="first-tour"]')!.getBoundingClientRect();
    const hit = [...document.querySelectorAll('[data-testid="production-verbs"], [data-testid="verb-out-all"], [data-sends-first]')]
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && c.left < r.right && c.right > r.left && c.top < r.bottom && c.bottom > r.top)
      .map(({ el }) => el.getAttribute('data-testid') ?? el.className);
    if (c.left < 0 || c.top < 0 || c.right > document.documentElement.clientWidth || c.bottom > window.innerHeight) hit.push('outside the window');
    return hit;
  });
  expect(over).toEqual([]);
}

test('a first production gets the tour once, and Take, Out and the keys work beside it', async ({ page }) => {
  await firstProduction(page);
  const onAir = page.getByTestId('verb-out');
  await step(page, 'rundown');
  await clearOfAir(page);
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe('done');

  await next(page);
  await step(page, 'panel');
  await clearOfAir(page);
  await next(page);
  await step(page, 'take');
  await clearOfAir(page);

  // The presses on Next left the keyboard on the page: Space is Take, 0 is Out, and a rehearsal keeps the tour.
  expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="first-tour"]'))).toBe(false);
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect(onAir).toBeEnabled();
  await step(page, 'take');
  await page.getByTestId('production-setup').click();
  await expect(page.getByTestId('setup-tour')).toBeDisabled();
  await page.keyboard.press('Escape');

  // Tabbed into, Space presses the card's own button and takes nothing; 0 is still Out.
  await page.getByTestId('first-tour-back').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('first-tour-next')).toBeFocused();
  await page.keyboard.press('0');
  await expect(onAir).toBeDisabled();
  await page.keyboard.press('Space');
  await step(page, 'publish');
  await clearOfAir(page);
  await expect(onAir).toBeDisabled();

  await next(page);
  await step(page, 'link');
  await clearOfAir(page);
  await next(page);
  await step(page, 'setup');
  await clearOfAir(page);
  await next(page);
  await expect(card(page)).toHaveCount(0);

  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(1);
  await expect(card(page)).toHaveCount(0);

  // Setup starts it again, it stands down under a dialog, and Escape in it skips.
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-tour').click();
  await step(page, 'rundown');
  const dialog = (open: boolean) => page.evaluate(async (up) => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    if (up) useTemplateStore.getState().pushModal();
    else useTemplateStore.getState().popModal();
  }, open);
  await dialog(true);
  await expect(card(page)).toHaveCount(0);
  await dialog(false);
  await step(page, 'rundown');
  await page.getByTestId('first-tour-skip').focus();
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);

  // A window made narrow hides the status and Setup: the tour ends there, never open and unseen.
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-tour').click();
  for (const id of ['rundown', 'panel', 'take', 'publish']) {
    await step(page, id);
    await next(page);
  }
  await step(page, 'link');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card(page)).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByTestId('production-setup')).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

test('a phone gets the steps it can show, clear of its fixed Take bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await firstProduction(page);
  const steps: string[] = [];
  for (let i = 0; i < 7 && (await card(page).count()) > 0; i++) {
    await clearOfAir(page);
    steps.push((await card(page).getAttribute('data-step'))!);
    // The ring is on the screen: the step's place was scrolled to.
    const ring = (await page.locator('.first-tour-ring').boundingBox())!;
    expect(ring.y < 844 && ring.y + ring.height > 0).toBe(true);
    await next(page);
    await expect.poll(async () => (await card(page).count()) ? card(page).getAttribute('data-step') : 'over').not.toBe(steps.at(-1));
  }
  expect(steps).toEqual(['rundown', 'panel', 'take', 'publish']);
});

test('it stays away where a Take leaves the page, and a fault in it leaves Take working', async ({ page }) => {
  const id = await firstProduction(page, null);
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(1);
  await expect(card(page)).toHaveCount(0);

  // An HTTP cue is sent through the Bridge, published or not.
  await page.evaluate(async ([show, k]) => {
    const { addHttpCue } = await __noacgImport('/src/model/shows.ts');
    addHttpCue(show);
    localStorage.setItem(k, 'new');
  }, [id, KEY]);
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(2);
  await expect(card(page)).toHaveCount(0);
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe('new');

  await page.evaluate(async (show) => {
    const { loadShows, removeShowCue } = await __noacgImport('/src/model/shows.ts');
    removeShowCue(show, loadShows()[0].cues!.at(-1)!.id);
  }, id);
  await step(page, 'rundown');

  await page.evaluate(async () => (await __noacgImport('/src/components/PanelBoundary.tsx')).failPanelForTest('first-tour'));
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByTestId('panel-fault-first-tour')).toHaveCount(0);
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect(page.getByTestId('verb-out')).toBeEnabled();

  // One press of Setup, Show me around brings it back.
  await page.evaluate(async () => (await __noacgImport('/src/components/PanelBoundary.tsx')).failPanelForTest(null));
  await page.getByTestId('verb-out').click();
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-tour').click();
  await step(page, 'rundown');
});

test('only a browser that starts with nothing is noted as new, and storage that refuses the note gets no tour', async ({ page }) => {
  const note = () => page.evaluate((k) => localStorage.getItem(k), KEY);
  await bootstrapGraphic(page);
  await page.evaluate((k) => localStorage.setItem(`${k}-in-tests`, '1'), KEY);
  await page.reload();
  await expect.poll(note).toBe('new');

  // It cannot be remembered as seen, so it does not open; once it can, it does.
  await page.evaluate((k) => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === k) throw new DOMException('full', 'QuotaExceededError');
      set.call(this, key, value);
    };
  }, KEY);
  await openProductionWithCurrent(page, 'First show');
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(1);
  await expect(card(page)).toHaveCount(0);
  await settleDurableWrites(page);
  await page.reload();
  await step(page, 'rundown');

  // Somebody with a production and no note is not new.
  await page.evaluate((k) => localStorage.removeItem(k), KEY);
  await page.reload();
  await expect.poll(note).toBe('done');
  await expect(card(page)).toHaveCount(0);
});
