// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). Only a published production has a graphic that viewers see, a Take another
// page made, and an Out that the server answers or does not.
//
// A DELETE THAT TAKES A PUBLISHED GRAPHIC OFF AIR ASKS FIRST (#4924): of two cues the one
// that is not up goes without a question, the one that is up asks whoever took it, an Out that is not answered keeps the cue, and the yes
// sends the Out before the cue goes, here and on the page that was still being asked. A server clip's
// half is e2e/delete-on-air.spec.ts; the rules are scripts/removal-air.test.mjs.
// covers: src/control/removalAir.ts, src/control/removalRun.ts, src/components/home/{RemovalQuestion,ProductionPage}.tsx
// covers: src/components/home/useRundownAuthoring.ts

import { test, expect, type Page, type Route } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { parkFocusOffControls } from '../_keys';
import { publishProduction } from '../_publish';
import { clearPublishedShows, haveCreds, openSecondProductionPage, settleSync, signIn } from './_helpers';
import { shutStatusPanel } from './_panel';

test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset - configured-mode spec');

const SEND = '**/rest/v1/rpc/control_send_*';
const rows = (p: Page) => p.getByTestId('cue-list').locator('.pd-cue');
const ask = (p: Page) => p.getByTestId('removal-ask');
/** Every Take and Out in the log, oldest first. */
const airLog = (p: Page, slug: string) => p.evaluate(async (slug) => {
  const { hostedControlTail } = await __noacgImport('/src/control/hostedControl.ts');
  return ((await hostedControlTail(slug, 0)) ?? []).map((row) => row.msg.t as string).filter((t) => t === 'play' || t === 'stop');
}, slug);
async function pressDelete(p: Page, n = 0): Promise<void> {
  await rows(p).nth(n).getByTestId('select-cue').click();
  await parkFocusOffControls(p);
  await p.keyboard.press('Delete');
}

test('a delete that takes a published graphic off air asks first, on the page that took it and on another', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const id = await openProductionWithCurrent(page, `Delete on air ${Date.now()}`);
  for (const count of [2, 3, 4]) {
    await rows(page).first().getByTestId('cue-menu').click();
    await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
    await expect(rows(page)).toHaveCount(count);
  }
  await publishProduction(page);
  await shutStatusPanel(page);
  const slug = await page.evaluate(async (key) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === key)?.hostedSlug ?? '', id);
  expect(slug, 'publishing mints a hosted control slug').toBeTruthy();
  const other = await openSecondProductionPage(page, id);
  await expect(rows(other)).toHaveCount(4, { timeout: 30_000 });

  // A Take whose answer has not come: up in nobody's map, and it may be on air already.
  const answer = Promise.withResolvers<void>();
  const late = async (route: Route) => {
    const response = await route.fetch();
    await answer.promise;
    await route.fulfill({ response }).catch(() => {});
  };
  await page.route(SEND, late);
  await rows(page).first().getByTestId('select-cue').click();
  const sent = page.waitForRequest(SEND);
  await page.getByTestId('verb-take').click();
  await sent;
  await rows(page).nth(3).getByTestId('select-cue').click({ modifiers: ['Shift'] });
  await parkFocusOffControls(page);
  await page.keyboard.press('Delete');
  await expect(ask(page)).toContainText(/may be on air|is on air/);
  await page.getByTestId('removal-no').click();
  answer.resolve();
  await expect(rows(page).first()).toContainText('ON AIR');
  await page.unroute(SEND, late);

  // A cue that is not up goes with nothing asked: the graphic stays up.
  await pressDelete(page, 3);
  await expect(rows(page)).toHaveCount(3);
  await expect(ask(page)).toHaveCount(0);
  expect(await airLog(page, slug)).toEqual(['play']);
  await settleSync(page);
  await expect(rows(other)).toHaveCount(3, { timeout: 30_000 });

  // The one that is up asks, though two others stay (#5007). Another screen takes one of them before the
  // yes: the row goes, and what is up by then stays up.
  await pressDelete(page);
  await expect(ask(page)).toContainText('is on air. Take it off air and remove it?');
  await rows(other).nth(1).getByTestId('select-cue').click();
  await other.getByTestId('verb-take').click();
  await expect(rows(page).nth(1)).toContainText('ON AIR', { timeout: 30_000 });
  await page.getByTestId('removal-yes').click();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toContainText('ON AIR');
  expect(await airLog(page, slug)).toEqual(['play', 'play']);
  await settleSync(page);
  await expect(rows(other)).toHaveCount(2, { timeout: 30_000 });

  // Nobody took another: it goes off air before its row does.
  await pressDelete(page);
  await page.getByTestId('removal-yes').click();
  await expect(rows(page)).toHaveCount(1);
  expect(await airLog(page, slug)).toEqual(['play', 'play', 'stop']);
  await settleSync(page);
  await expect(rows(other)).toHaveCount(1, { timeout: 30_000 });
  await rows(page).first().getByTestId('select-cue').click();
  await page.getByTestId('verb-take').click();
  await expect(rows(page).first()).toContainText('ON AIR');
  const before = ['play', 'play', 'stop', 'play'];

  // The page that did not take it is asked too.
  await expect(rows(other).first()).toContainText('ON AIR', { timeout: 30_000 });
  await pressDelete(other);
  await expect(ask(other)).toContainText('is on air. Take it off air and remove it?');

  // An Out the server refuses keeps the cue, and says what is still up.
  const refuse = (route: Route) => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'P0001', message: 'refused' }) });
  await page.route(SEND, refuse);
  await pressDelete(page);
  await page.getByTestId('removal-yes').click();
  await expect(ask(page)).toContainText('may still be on air. Remove it anyway?', { timeout: 30_000 });
  await expect(rows(page)).toHaveCount(1);
  await page.getByTestId('removal-no').click();
  await page.unroute(SEND, refuse);
  expect(await airLog(page, slug)).toEqual(before);

  // The yes: the Out reaches every page before the cue goes, and the other page's question goes with it.
  await pressDelete(page);
  await expect(ask(page)).toContainText('is on air. Take it off air and remove it?');
  await page.getByTestId('removal-yes').click();
  await expect(rows(page)).toHaveCount(0);
  expect(await airLog(page, slug)).toEqual([...before, 'stop']);
  await expect(rows(other)).toHaveCount(0, { timeout: 60_000 });
  await expect(ask(other)).toHaveCount(0);
  expect(await airLog(other, slug), 'nothing more was sent').toEqual([...before, 'stop']);
  await other.close();
});
