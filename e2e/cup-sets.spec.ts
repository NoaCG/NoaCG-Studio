// covers: src/components/wizard/steps/{KitPicker,ReadyProduction}.tsx
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Duel Cup and Toon Cup (packs/duel-cup): two looks of one set, and the one workbook that fills both.
test('Toon Cup is found, created and filled from the workbook its card offers', async ({ page }, testInfo) => {
  await page.goto('/app');
  await page.locator('[data-entry="template"]').click();
  await page.locator('[data-build-mode="kit"]').click();
  await page.locator('.wz-browse-search').fill('StarCraft tournament');
  for (const name of ['Duel Cup', 'Toon Cup']) {
    await expect(page.getByRole('button', { name: new RegExp(name + ' ') }).first().locator('img')).toHaveJSProperty('naturalWidth', 544);
  }
  await page.getByRole('button', { name: /^Toon Cup/ }).click();
  const dialog = page.getByTestId('create-toon-cup');
  await expect(dialog).toContainText('Not connected to or endorsed by Blizzard Entertainment.');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('link', { name: 'filled example' }).click(),
  ]);
  const file = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(file);
  await page.getByTestId('create-toon-cup-go').click();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(6, { timeout: 20_000 });

  // The file window cannot be driven, so a picked handle answers with the downloaded workbook.
  await page.evaluate((body) => {
    const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
    const handle = {
      name: 'cup.xlsx', kind: 'file',
      queryPermission: async () => 'granted', requestPermission: async () => 'granted',
      getFile: async () => new File([bytes], 'cup.xlsx', { lastModified: 1 }),
    };
    (window as unknown as Record<string, unknown>).showOpenFilePicker = async () => [handle];
  }, readFileSync(file).toString('base64'));
  const preview = page.frameLocator('iframe[title="Cue preview"]');
  await page.getByTestId('select-cue').filter({ hasText: 'Groups' }).click();
  // The graphic's own sample has two groups; the workbook's third shows that its rows arrived.
  await expect(preview.locator('#f1')).not.toContainText('Juniper');
  // Its title names the columns, so a list typed by hand is a table.
  await expect(page.getByRole('columnheader', { name: 'Matches won' })).toBeVisible();
  await page.getByTestId('cue-connect').click();
  const menu = page.getByTestId('cue-connect-menu');
  await menu.getByTestId('cue-connect-file-pick').click();
  await menu.getByTestId('cue-connect-sheet').selectOption('NoaCG');
  await expect(menu).toContainText('2 connected');
  await menu.getByTestId('cue-connect-confirm').click();
  await expect(preview.locator('#f1')).toContainText('Juniper');

  await page.getByTestId('verb-take').click();
  await expect(page.frameLocator('[data-testid="program-stage"] iframe[title="Groups"]').locator('.player')).toHaveCount(12);
});
