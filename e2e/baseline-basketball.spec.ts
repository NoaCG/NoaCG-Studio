// covers: src/components/wizard/steps/{BrowseStep,KitPicker,ReadyProduction}.tsx
// covers: public/packs/baseline-basketball.*, src/packs/graphicsPack.ts
import { expect, test, type Page } from '@playwright/test';
import { awaitDurableReady, settleDurableWrites } from './_durable';

const file = '/packs/baseline-basketball.noacgpack.json';

async function openPicker(page: Page) {
  await page.goto('/app');
  await page.locator('[data-entry="template"]').click();
  await page.locator('[data-build-mode="kit"]').click();
  return page.getByRole('button', { name: /Baseline Basketball/ });
}

test('a fresh visitor can find, save and run all of Baseline Basketball', async ({ page }) => {
  const downloads: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith(file)) downloads.push(request.url());
  });
  const card = await openPicker(page);
  await page.locator('.wz-browse-search').fill('OBS basketball scoreboard');
  await expect(page.getByTestId('kit-no-shows')).toHaveCount(0);
  await expect(card.locator('img')).toHaveJSProperty('naturalWidth', 544);
  await card.click();
  await expect(page.getByTestId('create-basketball')).toContainText('11 cues');
  expect(downloads).toHaveLength(0);
  await page.getByTestId('create-basketball-go').click();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
  expect(downloads).toHaveLength(1);
  await settleDurableWrites(page);
  await page.reload();
  await awaitDurableReady(page);
  const saved = await page.evaluate(async () => {
    const { loadShows }: typeof import('../src/model/shows') = await __noacgImport('/src/model/shows.ts');
    const { loadGraphics }: typeof import('../src/model/library') = await __noacgImport('/src/model/library.ts');
    const show = loadShows().find(s => s.id === location.hash.split('/').pop())!;
    return {
      name: show.name,
      cues: show.cues?.map(c => c.label),
      folders: show.folders?.map(f => f.name),
      pins: show.profile?.pinnedItems?.map(p => show.cues?.find(c => c.id === p.id)?.label),
      editable: loadGraphics().filter(g => !g.fromPack).map(g => g.name).sort(),
    };
  });
  expect(saved).toEqual({
    name: 'Baseline Basketball',
    cues: ['Matchup', 'Starting five', 'Commentary', 'Game clock', 'Timeout', 'Halftime',
      'Announcement', 'Sponsored break', 'Final score', 'Player of the game', 'Closing slate'],
    folders: ['Before game', 'Live play', 'Breaks', 'Final'],
    pins: ['Game clock', 'Timeout', 'Halftime', 'Final score'],
    editable: ['Baseline Game Card', 'Baseline Lower Third', 'Baseline Scorebug', 'Baseline Starters'],
  });

  await page.getByTestId('select-cue').filter({ hasText: 'Game clock' }).click();
  await page.getByTestId('verb-take').click();
  const program = page.frameLocator('[data-testid="program-stage"] iframe[title="Baseline Scorebug"]');
  await expect(program.locator('#f5')).toHaveText('8:00');
  await page.getByTestId('cue-action-home2').click();
  await expect(program.locator('#f1')).toHaveText('2');
  await page.getByTestId('cue-action-clockStart').click();
  await expect(program.locator('#f5')).toHaveText(/^7:5\d/);
});

test('back keeps the kit selection and a failed download can be retried', async ({ page }) => {
  const card = await openPicker(page);
  await page.locator('[data-kit="sports"]').click();
  const total = page.getByTestId('kit-total');
  const count = await total.innerText();
  await card.click();
  await page.getByTestId('create-basketball-cancel').click();
  await expect(total).toHaveText(count);
  await page.route('**' + file, route => route.fulfill({ status: 503 }), { times: 1 });
  await card.click();
  await page.getByTestId('create-basketball-go').click();
  await expect(page.getByTestId('create-basketball').getByRole('alert')).toContainText('try again');
  expect(await page.evaluate(async () => (await __noacgImport('/src/model/shows.ts')).loadShows())).toHaveLength(0);
  await page.getByTestId('create-basketball-go').click();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 20_000 });
});
