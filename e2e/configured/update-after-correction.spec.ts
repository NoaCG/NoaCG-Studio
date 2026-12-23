// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). Only a real backend carries one operator's correction to another's page.
//
// UPDATE RIGHT AFTER ANOTHER PAGE'S CORRECTION (#3990). Two operators, each at a computer of their
// own, on one published production. One corrects the name on air. The other presses Update before
// that correction's save has reached their page, and while the page is still reading it: the
// corrected name goes out both times. A name typed here afterwards is this page's again. The rules
// themselves are scripts/graphic-verbs.test.mjs's and scripts/air-corrections.test.mjs's.
// The second test is the same between the production page and Operate, each way round.
// covers: src/control/airCorrections.ts, src/control/graphicVerbs.ts, src/control/cueShare.ts

import { test, expect, type Locator, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { publishProduction } from '../_publish';
import { clearPublishedShows, haveCreds, openSecondProductionPage, settleSync, signIn, SUPABASE_URL } from './_helpers';
import { shutStatusPanel } from './_panel';

test.skip(!haveCreds || !SUPABASE_URL, 'E2E_EMAIL / E2E_PASSWORD and the Supabase pair unset - configured-mode spec');

/** The name every Update and Take in the log sent, oldest first. */
async function namesSent(p: Page, slug: string): Promise<string[]> {
  return p.evaluate(async (slug) => {
    const { hostedControlTail } = await __noacgImport('/src/control/hostedControl.ts');
    return ((await hostedControlTail(slug, 0)) ?? []).flatMap((row) => {
      const msg = row.msg as { t: string; data?: Record<string, string> };
      return msg.t === 'update' && msg.data?.f0 !== undefined ? [msg.data.f0] : [];
    });
  }, slug);
}

test('an Update pressed right after another page corrected the name on air sends the corrected name', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const id = await openProductionWithCurrent(page, `Correction ${Date.now()}`);
  await page.getByTestId('cue-field-f0').fill('Older Name');
  await publishProduction(page);
  await shutStatusPanel(page);
  const slug = await page.evaluate(async (key) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === key)?.hostedSlug ?? '', id);
  expect(slug, 'publishing mints a hosted control slug').toBeTruthy();
  await page.getByTestId('verb-take').click();
  await expect.poll(async () => (await namesSent(page, slug)).at(-1)).toBe('Older Name');

  const other = await openSecondProductionPage(page, id);
  const field = (p: Page) => p.getByTestId('cue-field-f0');
  const onAir = (p: Page) => p.getByTestId('program-monitor').locator('iframe[title="Hairline"]').contentFrame().locator('body');
  await expect(field(other)).toHaveValue('Older Name', { timeout: 30_000 });
  await expect(onAir(other)).toContainText('Older Name', { timeout: 30_000 });

  // Heard on air, its save not yet: the other page's sync runs seconds after its Update.
  // The save is held on the other page's side, so a slow machine cannot let it arrive first.
  let letSave = () => {};
  const saveHeld = new Promise<void>((resolve) => (letSave = resolve));
  const documents = /\/rest\/v1\/(documents|rpc\/documents)/;
  await other.route(documents, async (route) => {
    await saveHeld;
    await route.continue();
  });
  await field(other).fill('Corrected Name');
  await other.getByTestId('verb-update').click();
  await expect(onAir(page)).toContainText('Corrected Name', { timeout: 15_000 });
  await page.getByTestId('verb-update').click();
  await expect.poll(() => namesSent(page, slug), { timeout: 15_000 }).toEqual(['Older Name', 'Corrected Name', 'Corrected Name']);
  await expect(page.getByTestId('production-page')).toContainText('another page just corrected this text');
  let announced = other.waitForResponse(/rpc\/control_stage/);
  letSave();
  await announced;
  await expect(field(page)).toHaveValue('Corrected Name', { timeout: 30_000 });

  await settleSync(page);

  // Announced, and still being read: the pull is held until Update is pressed.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let pulls = 0;
  await page.route(documents, async (route) => {
    pulls += 1;
    await held;
    await route.continue();
  });
  announced = other.waitForResponse(/rpc\/control_stage/);
  await field(other).fill('Saved Name');
  await announced;
  await expect.poll(() => pulls, { message: 'the announcement started a pull', timeout: 30_000 }).toBeGreaterThan(0);
  await page.getByTestId('verb-update').click();
  await page.waitForTimeout(300);
  expect((await namesSent(other, slug)).length, 'Update waits for the pull').toBe(3);
  release();
  await expect.poll(async () => (await namesSent(other, slug)).slice(3), { timeout: 15_000 }).toEqual(['Saved Name']);

  // Typed here, the older name is this page's to send.
  await field(page).fill('Older Name');
  await page.getByTestId('verb-update').click();
  await expect.poll(async () => (await namesSent(page, slug)).slice(4), { timeout: 15_000 }).toEqual(['Older Name']);
});

test('a name corrected on Operate stays on air when the production page presses Update at once, and the other way round', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const id = await openProductionWithCurrent(page, `Operate correction ${Date.now()}`);
  await page.getByTestId('cue-field-f0').fill('Older Name');
  await page.getByTestId('cue-field-f0').blur();
  // The cue in a folder marked as an OBS scene: Operate is a page of scenes.
  const desk = await page.evaluate(async (key) => {
    const S = await __noacgImport('/src/model/shows.ts');
    const made = S.addFolderFromSelection(key, [S.loadShows().find((s) => s.id === key)!.cues![0].id], 'Desk');
    if (!made.folderId) throw new Error(made.error ?? 'no folder');
    const marked = S.setFolderObsScene(key, made.folderId, true);
    if (marked.error) throw new Error(marked.error);
    S.setShowObsScenes(key, true);
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
    return made.folderId;
  }, id);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 60_000 });
  await publishProduction(page);
  await shutStatusPanel(page);
  const slug = await page.evaluate(async (key) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === key)?.hostedSlug ?? '', id);
  await page.getByTestId('cue-list').getByTestId('select-cue').first().click();
  await expect(page.getByTestId('verb-update')).toBeEnabled({ timeout: 60_000 });

  const device = await browser.newContext();
  const tab = await device.newPage();
  await signIn(tab);
  await tab.goto(`/app#/operate/${encodeURIComponent(id)}`);
  const operate = tab.getByTestId('operate');
  await operate.getByTestId('operate-cues').getByTestId('dock-cue-select').first().click({ timeout: 60_000 });
  const text = operate.getByTestId('operate-text');
  await expect(text).toHaveAttribute('data-live', 'true', { timeout: 30_000 });
  const box = { page: page.getByTestId('cue-field-f0'), tab: text.locator('input, textarea').first() };
  const press = { page: page.getByTestId('verb-update'), tab: text.getByTestId('operate-update') };
  const card = (scope: Locator) => scope.locator(`[data-testid="mv-card"][data-card="${desk}"] [data-testid="mv-stage"] iframe[title="Hairline"]`).contentFrame().locator('body');
  const air = { page: card(page.getByTestId('multiview')), tab: card(operate) };

  for (const [from, to, name] of [['tab', 'page', 'Corrected On Operate'], ['page', 'tab', 'Corrected On Production']] as const) {
    const before = (await namesSent(page, slug)).length;
    await box[from].fill(name);
    await press[from].click();
    await expect(air[to]).toContainText(name, { timeout: 15_000 });
    await press[to].click();
    await expect.poll(async () => (await namesSent(page, slug)).slice(before), { timeout: 15_000 }).toEqual([name, name]);
    await expect(box[to]).toHaveValue(name, { timeout: 30_000 });
  }
  await device.close();
});
