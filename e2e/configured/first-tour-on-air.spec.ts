// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). Only a published production can be on air for others.
//
// THE FIRST-TIME TOUR AND A SHOW ON AIR (#5178): publishing during the tour goes on with it, also with a
// rehearsal left up; going offline only hides it; a Take, here or on another page, ends it; and while
// something is on air it never starts. The rules are scripts/first-tour.test.mjs.
// covers: src/components/home/{FirstTour,ProductionShell,ProductionPage}.tsx, src/components/home/tourNotes.ts

import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { parkFocusOffControls } from '../_keys';
import { publishProduction } from '../_publish';
import { takeSettled } from '../_takeSettled';
import { clearPublishedShows, haveCreds, openSecondProductionPage, signIn } from './_helpers';
import { shutStatusPanel } from './_panel';

test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset - configured-mode spec');

const card = (page: Page) => page.getByTestId('first-tour');
const step = (page: Page, id: string) => expect(card(page)).toHaveAttribute('data-step', id, { timeout: 30_000 });
const next = (page: Page) => page.getByTestId('first-tour-next').click();
const again = async (page: Page) => {
  await page.getByTestId('production-setup').click();
  await expect(page.getByTestId('setup-tour')).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId('setup-tour').click();
  await step(page, 'rundown');
};

test('publishing keeps the tour, and something on air ends it and keeps it away', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  // The tour opens by itself only for the account's one production, and another spec's may still be arriving:
  // cleared before they are here, they would stay (#5207).
  await page.evaluate(async () => { await (await __noacgImport('/src/backend/syncController.ts')).syncNow(); });
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  // A test run notes nobody as new (FirstTour.tsx).
  await page.evaluate(() => localStorage.setItem('noacg-first-tour', 'new'));
  const id = await openProductionWithCurrent(page, `First tour ${Date.now()}`);

  // As the steps invite: Take at the Take step, then Publish at the Publish step with it still up.
  await step(page, 'rundown');
  await next(page);
  await next(page);
  await step(page, 'take');
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('verb-out')).toBeEnabled();
  await next(page);
  await step(page, 'publish');
  await publishProduction(page);
  await shutStatusPanel(page);
  // The Publish button has done its work and gone, so the tour goes on to the link.
  await step(page, 'link');
  await expect(page.getByTestId('verb-out')).toBeDisabled();

  // Not knowing what is on air hides it; the same step comes back.
  await page.context().setOffline(true);
  await expect(card(page)).toHaveCount(0);
  await page.context().setOffline(false);
  await step(page, 'link');

  // From the keyboard, a quick second Space after the last card is no Take.
  await next(page);
  await step(page, 'setup');
  await page.getByTestId('first-tour-next').focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Space');
  await expect(card(page)).toHaveCount(0);
  await takeSettled(page);
  await expect(page.getByTestId('verb-out')).toBeDisabled();

  // The published show's Space is Take with the card open, and the Take ends the tour.
  await again(page);
  await parkFocusOffControls(page);
  await takeSettled(page);
  // Answered before the reload below, which would cut a Take still on its way.
  const taken = page.waitForResponse(/\/rest\/v1\/rpc\/control_send_seq(\?|$)/, { timeout: 15_000 });
  await page.keyboard.press('Space');
  await expect(page.getByTestId('verb-out')).toBeEnabled({ timeout: 30_000 });
  await taken;
  await expect(card(page)).toHaveCount(0);

  // On air it cannot start, after a reload either.
  await page.reload();
  await expect(page.getByTestId('verb-out')).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId('production-setup').click();
  await expect(page.getByTestId('setup-tour')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await page.getByTestId('verb-out').click();
  await expect(page.getByTestId('verb-out')).toBeDisabled({ timeout: 30_000 });
  await expect(card(page)).toHaveCount(0);

  // Another person's Take, on another page, ends it as well.
  await again(page);
  const other = await openSecondProductionPage(page, id);
  await other.getByTestId('cue-list').locator('.pd-cue').first().getByTestId('select-cue').click();
  await expect(other.getByTestId('verb-take')).toBeEnabled({ timeout: 30_000 });
  await takeSettled(other);
  await other.getByTestId('verb-take').click();
  await expect(card(page)).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId('verb-out')).toBeEnabled({ timeout: 30_000 });
  await other.close();
  await clearPublishedShows(page);
});
