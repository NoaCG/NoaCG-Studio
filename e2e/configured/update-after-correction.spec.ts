// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). Only a real backend carries one operator's correction to another's page.
//
// UPDATE RIGHT AFTER ANOTHER PAGE'S CORRECTION (#3990). Two operators, each at a computer of their
// own, on one published production. One corrects the name on air. The other presses Update before
// that correction's save has reached their page, and while the page is still reading it: the
// corrected name goes out both times. A name typed here afterwards is this page's again. The rules
// themselves are scripts/graphic-verbs.test.mjs's and scripts/air-corrections.test.mjs's.
// The second test is the same between the production page and Operate, each way round. The third is
// a Re-take, a place nudged on air, and the other page's own fresh Take (#3998).
// covers: src/control/airCorrections.ts, src/control/graphicVerbs.ts, src/control/cueShare.ts, src/model/dataChanges.ts

import { test, expect, type Locator, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { takeSettled } from '../_takeSettled';
import { publishProduction } from '../_publish';
import { clearPublishedShows, haveCreds, openSecondProductionPage, settleSync, signIn, SUPABASE_URL } from './_helpers';
import { shutStatusPanel } from './_panel';

test.skip(!haveCreds || !SUPABASE_URL, 'E2E_EMAIL / E2E_PASSWORD and the Supabase pair unset - configured-mode spec');

/** The name and place of every Update and Take in the log, oldest first. */
async function sentToAir(p: Page, slug: string): Promise<{ name: string | undefined; dy: number }[]> {
  return p.evaluate(async (slug) => {
    const { hostedControlTail } = await __noacgImport('/src/control/hostedControl.ts');
    return ((await hostedControlTail(slug, 0)) ?? []).flatMap((row) => {
      const msg = row.msg as { t: string; data?: Record<string, string>; appearance?: { frame?: { dy: number } } };
      return msg.t === 'update' ? [{ name: msg.data?.f0, dy: msg.appearance?.frame?.dy ?? 0 }] : [];
    });
  }, slug);
}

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
  await expect(page.getByTestId('production-page')).toContainText('another page just corrected this cue');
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

  // Typed and off to Operate in the same moment (#4609): it shows the typed name, air keeps its own
  // until Update there, and opening it sends nothing.
  await page.unroute(documents);
  const typeAndGo = (testid: string, name: string, view: 'operate' | 'dock') => page.evaluate(({ testid, name, hash }) => {
    const box = document.querySelector<HTMLInputElement>(`[data-testid="${testid}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, name);
    box.dispatchEvent(new Event('input', { bubbles: true }));
    window.location.hash = hash;
  }, { testid, name, hash: `#/${view}/${id}` });
  await typeAndGo('cue-field-f0', 'Typed And Gone', 'operate');
  const text = page.getByTestId('operate-text');
  await page.getByTestId('dock-cue').first().getByTestId('dock-cue-select').click({ timeout: 30_000 });
  await expect(text).toHaveAttribute('data-live', 'true', { timeout: 30_000 });
  await expect(text.getByTestId('operate-field-f0')).toHaveValue('Typed And Gone');
  await expect(text.getByTestId('operate-update')).toHaveClass(/primary/);
  await expect(onAir(other)).toContainText('Older Name');
  expect((await namesSent(page, slug)).slice(5), 'opening Operate sends nothing').toEqual([]);
  await text.getByTestId('operate-update').click();
  await expect.poll(async () => (await namesSent(page, slug)).slice(5), { timeout: 15_000 }).toEqual(['Typed And Gone']);

  // The Live dock draws no field: what its Take sends is the proof there.
  await typeAndGo('operate-field-f0', 'Typed For The Dock', 'dock');
  const row = page.getByTestId('live-dock').getByTestId('dock-cue').first();
  await row.getByTestId('dock-out').click({ timeout: 30_000 });
  await expect(row.getByTestId('dock-take')).toBeEnabled({ timeout: 15_000 });
  expect((await namesSent(page, slug)).slice(6), 'opening the dock sends nothing').toEqual([]);
  await row.getByTestId('dock-take').click();
  await expect.poll(async () => (await namesSent(page, slug)).slice(6), { timeout: 15_000 }).toEqual(['Typed For The Dock']);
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

test('a Re-take, and an Update after a nudge or a fresh Take on another page, keep what that page corrected', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const id = await openProductionWithCurrent(page, `Kept correction ${Date.now()}`);
  await page.getByTestId('cue-field-f0').fill('Older Name');
  await publishProduction(page);
  await shutStatusPanel(page);
  const slug = await page.evaluate(async (key) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === key)?.hostedSlug ?? '', id);
  await page.getByTestId('verb-take').click();
  await expect.poll(async () => (await sentToAir(page, slug)).length).toBe(1);
  const other = await openSecondProductionPage(page, id);
  const onAir = page.getByTestId('program-monitor').locator('iframe[title="Hairline"]').contentFrame().locator('body');
  await expect(other.getByTestId('program-monitor').locator('iframe[title="Hairline"]').contentFrame().locator('body')).toContainText('Older Name', { timeout: 30_000 });
  // None of the other page's saves arrives until the end: every press here is made before them.
  let letSaves = () => {};
  const held = new Promise<void>((resolve) => (letSaves = resolve));
  await other.route(/\/rest\/v1\/(documents|rpc\/documents)/, async (route) => {
    await held;
    await route.continue();
  });
  /** The other page's press, heard here, then this page's: what the two sent. */
  const pair = async (theirs: string, mine: string, name: string) => {
    const before = (await sentToAir(page, slug)).length;
    await other.getByTestId(theirs).click();
    await expect.poll(async () => (await sentToAir(page, slug)).length, { timeout: 15_000 }).toBe(before + 1);
    await expect(onAir).toContainText(name, { timeout: 15_000 });
    await page.getByTestId(mine).click();
    await expect.poll(async () => (await sentToAir(page, slug)).length, { timeout: 15_000 }).toBe(before + 2);
    return (await sentToAir(page, slug)).slice(before);
  };

  await other.getByTestId('cue-field-f0').fill('Corrected Name');
  expect((await pair('verb-update', 'verb-retake', 'Corrected Name')).map((s) => s.name)).toEqual(['Corrected Name', 'Corrected Name']);
  await expect(page.getByTestId('production-page')).toContainText('another page just corrected this cue');

  if (!(await other.getByTestId('cue-adjust-body').isVisible())) await other.getByTestId('cue-adjust-toggle').click();
  await other.getByTestId('adjust-nudge-up').click();
  await expect(other.getByTestId('adjust-reset')).toBeVisible();
  const [theirs, mine] = await pair('verb-update', 'verb-update', 'Corrected Name');
  expect(theirs.dy).toBeLessThan(0);
  expect(mine).toEqual(theirs);

  await page.getByTestId('verb-out').click();
  await expect(other.getByTestId('verb-retake')).toBeDisabled({ timeout: 15_000 });
  await other.getByTestId('cue-field-f0').fill('Name At The Take');
  await takeSettled(other); // this page's Out turned the other's button
  expect((await pair('verb-take', 'verb-update', 'Name At The Take')).map((s) => s.name)).toEqual(['Name At The Take', 'Name At The Take']);
  // The saves reach this page at once, the place included, so nothing is held for long.
  letSaves();
  await expect(page.getByTestId('cue-field-f0')).toHaveValue('Name At The Take', { timeout: 30_000 });
  await expect.poll(() => page.evaluate(async (key) => {
    const show = (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === key)!;
    return [show.cues![0], ...show.graphics].some((x) => x.adjust !== undefined);
  }, id), { timeout: 15_000 }).toBe(true);
});
