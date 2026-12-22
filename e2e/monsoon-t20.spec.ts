// covers: src/components/wizard/steps/{KitPicker,ReadyProduction}.tsx
// covers: public/packs/monsoon-t20.*, public/packs/monsoon-t20-scorer.html
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { settleDurableWrites } from './_durable';
import { openWorkspace } from './_workspace';

test('a fresh visitor can score a T20 chase across cues with the downloaded scorer', async ({ page }, testInfo) => {
  const requests: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/packs/monsoon-t20.noacgpack.json')) requests.push(request.url());
  });
  await page.goto('/app');
  await page.locator('[data-entry="template"]').click();
  await page.locator('[data-build-mode="kit"]').click();
  const search = page.locator('.wz-browse-search');
  const card = page.getByRole('button', { name: /Monsoon T20 Cricket/ });
  await search.fill('cricket');
  await expect(card).toBeVisible();
  await search.fill('T20 chase');
  await expect(page.getByTestId('kit-no-shows')).toHaveCount(0);
  await expect(card.locator('img')).toHaveJSProperty('naturalWidth', 544);
  await card.click();
  const dialog = page.getByTestId('create-cricket');
  await expect(dialog).toContainText('24 cues');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('link', { name: 'Download the offline scorer' }).click(),
  ]);
  const file = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(file);
  expect(requests).toHaveLength(0);
  await page.getByTestId('create-cricket-go').click();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  expect(requests).toHaveLength(1);
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(24);
  await expect(page.locator('.pd-pin-name')).toHaveText(['Live score', 'Chase analysis', 'Bowler spotlight']);

  const scorer = await page.context().newPage();
  scorer.on('dialog', dialog => dialog.accept());
  // Exercise the file:// fallback without touching the machine's clipboard.
  await scorer.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await scorer.goto(pathToFileURL(file).href);
  const data = await openWorkspace(page, 'data');
  if (!await data.getByTestId('data-advanced').evaluate(el => (el as HTMLDetailsElement).open)) {
    await data.getByTestId('data-advanced-toggle').click();
  }
  const transfer = async (moment: string) => {
    await scorer.getByRole('button', { name: moment, exact: true }).click();
    await scorer.getByRole('button', { name: 'Copy score for Studio' }).click();
    await expect(scorer.locator('#transfer')).toBeVisible();
    const score = data.getByTestId('data-value-score');
    await score.fill(await scorer.locator('#transfer').inputValue());
    await score.blur();
    await settleDurableWrites(data);
  };
  const take = async (name: string) => {
    await page.getByTestId('select-cue').filter({ hasText: name }).click();
    await page.getByTestId('verb-take').click();
  };
  const program = page.frameLocator('[data-testid="program-stage"] iframe').locator('#screen');
  await transfer('A');
  await take('Chase analysis');
  await expect(program).toContainText('128/4');
  await expect(program.locator('.equation .big')).toHaveText(['33', '28']);
  const fonts = await program.evaluate(async (screen) => {
    const loaded = await screen.ownerDocument.fonts.ready;
    return [...loaded].filter(face => face.status === 'loaded').map(face => face.family);
  });
  expect(fonts).toEqual(expect.arrayContaining(['Inter', 'Anton']));
  await expect(program.locator('.bar')).toHaveCount(16);
  await transfer('B');
  await expect(program).toContainText('134/5');
  await take('Bowler spotlight');
  await expect(program.locator('.figs .big')).toHaveText(['4.0', '0', '29', '2']);
  await expect(program.locator('.tokens span')).toHaveText(['1', '•', 'Wd', '4', 'W', '1', '•']);
});
