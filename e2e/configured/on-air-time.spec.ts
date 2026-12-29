// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). Only a published production has a log that says when a graphic was taken.
//
// HOW LONG A GRAPHIC HAS BEEN ON AIR (#4925): the same time on the page that took it, on another page whose
// computer clock is wrong, after a reload, and after a reload with the Take further back than the history
// reaches; a Re-take starts again and an Update does not. The rules are scripts/air-since.test.mjs.
// covers: src/control/airSince.ts, src/control/sessionWire.ts, src/control/asRunRead.ts
// covers: src/components/home/{AirClock,CueRundown,ProductionPage}.tsx

import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { publishProduction } from '../_publish';
import { takeSettled } from '../_takeSettled';
import { clearPublishedShows, haveCreds, openSecondProductionPage, signIn } from './_helpers';
import { shutStatusPanel } from './_panel';

test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset - configured-mode spec');

const time = (p: Page) => p.getByTestId('cue-air-time');
const seconds = async (p: Page) => {
  await expect(time(p)).toHaveText(/^\d+:\d\d$/, { timeout: 30_000 });
  const [m, s] = (await time(p).textContent())!.split(':').map(Number);
  return m * 60 + s;
};

test('a graphic on air says for how long, the same on every page and after a reload', async ({ page }, info) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const id = await openProductionWithCurrent(page, `On air time ${Date.now()}`);
  await publishProduction(page);
  await shutStatusPanel(page);
  await expect(time(page)).toHaveCount(0);
  await page.getByTestId('cue-list').locator('.pd-cue').first().getByTestId('select-cue').click();
  await page.getByTestId('verb-take').click();
  await expect(time(page)).toBeVisible({ timeout: 30_000 });
  const taken = Date.now();
  const onAir = () => (Date.now() - taken) / 1000;
  /** The page says what has passed since the Take, within the time the row took to come back. */
  const agrees = async (p: Page) => expect.poll(async () => Math.abs((await seconds(p)) - onAir()), { timeout: 30_000 }).toBeLessThan(3);
  await agrees(page);

  // Another page, on a computer whose clock is ten minutes slow.
  const other = await openSecondProductionPage(page, id);
  await agrees(other);
  await other.addInitScript(() => {
    const real = Date.now.bind(Date);
    Date.now = () => real() - 600_000;
  });
  await other.reload();
  await agrees(other);
  await other.close();

  // An Update is no Take.
  const before = await seconds(page);
  await page.getByTestId('cue-editor').getByRole('textbox').first().fill('Somebody else');
  await page.getByTestId('verb-update').click();
  await expect(page.getByTestId('cue-unsent-mark')).toHaveCount(0);
  expect(await seconds(page)).toBeGreaterThanOrEqual(before);

  // The history the page reads is empty of it: the page asks for that graphic's Take by itself.
  await page.route('**/rest/v1/rpc/control_log_read*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (Array.isArray(body?.rows)) body.rows = [];
    await route.fulfill({ response, json: Array.isArray(body) ? [] : body });
  });
  const asked = page.waitForRequest((request) => request.url().includes('/rest/v1/control_events') && request.url().includes('msg-'));
  await page.reload();
  await asked;
  await agrees(page);
  await page.unroute('**/rest/v1/rpc/control_log_read*');
  for (const width of [1440, 1024, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(time(page)).toBeVisible();
    await page.screenshot({ path: info.outputPath(`on-air-time-${width}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  // A Re-take starts again.
  await expect.poll(onAir).toBeGreaterThan(6);
  await takeSettled(page);
  await page.getByTestId('verb-retake').click();
  await expect.poll(() => seconds(page)).toBeLessThan(5);
  await page.getByTestId('verb-out').click();
  await expect(time(page)).toHaveCount(0);
});
