// covers: src/components/wizard/steps/{KitPicker,ReadyProduction}.tsx
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The ready event sets and the workbooks that fill them: Duel Cup and Toon Cup (packs/duel-cup) are
// two looks of one set, Squad Cup (packs/squad-cup) has its own.

/** Find the set, check its card, and create it. Gives the filled example its dialog offers. */
async function create(page: Page, search: string, cards: string[], id: string, note: string, cues: number, file: string) {
  await page.goto('/app');
  await page.locator('[data-entry="template"]').click();
  await page.locator('[data-build-mode="kit"]').click();
  await page.locator('.wz-browse-search').fill(search);
  for (const name of cards) {
    await expect(page.getByRole('button', { name: new RegExp(name + ' ') }).first().locator('img')).toHaveJSProperty('naturalWidth', 544);
  }
  await page.getByRole('button', { name: new RegExp('^' + cards[cards.length - 1]) }).click();
  const dialog = page.getByTestId(`create-${id}`);
  await expect(dialog).toContainText(note);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('link', { name: 'filled example' }).click(),
  ]);
  await download.saveAs(file);
  await page.getByTestId(`create-${id}-go`).click();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(cues, { timeout: 20_000 });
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
}

/** Connect the selected graphic to the workbook: every one of its fields finds its row. */
async function connect(page: Page, fields: number) {
  await page.getByTestId('cue-connect').click();
  const menu = page.getByTestId('cue-connect-menu');
  await menu.getByTestId('cue-connect-file-pick').click();
  await menu.getByTestId('cue-connect-sheet').selectOption('NoaCG');
  await expect(menu).toContainText(`${fields} connected`);
  await menu.getByTestId('cue-connect-confirm').click();
  await expect(menu).toHaveCount(0);
}

/** What a set pins: the celebration goes on air and the score moves while another cue is selected. */
async function celebrate(page: Page, pins: string[], goal: string) {
  await expect(page.getByTestId('pin-chip').locator('.pd-pin-name')).toHaveText(['Goal! Team 1', 'Goal! Team 2', ...pins]);
  await page.getByTestId('select-cue').filter({ hasText: 'League table' }).click();
  await page.getByTestId('pin-chip').filter({ hasText: 'Goal! Team 2' }).getByTestId('pin-play').click();
  const moment = page.frameLocator('[data-testid="program-stage"] iframe[title="Goal celebration"]');
  await expect(moment.locator('#moment')).toBeVisible();
  await expect(moment.locator('#card')).toBeHidden();
  // It leaves by itself and says so, which is what takes its ON AIR mark off (control/selfClear.ts, #4860).
  const shown = () => moment.locator('body').evaluate(() => (window as unknown as { noacgMachineState: () => unknown }).noacgMachineState());
  expect(await shown()).toEqual({ shown: true });
  await expect.poll(shown).toEqual({ shown: false });
  await expect(moment.locator('#moment')).toBeHidden();
  // The card with the scorer is the same code and stays until its Out: it must never say it has left.
  const card = page.frameLocator('[data-testid="program-stage"] iframe[title="Goal"]').locator('body');
  expect(await card.evaluate(() => typeof (window as unknown as { noacgMachineState?: unknown }).noacgMachineState)).toBe('undefined');
  await page.getByTestId('live-stack').getByRole('button', { name: goal }).click();
  await expect(page.frameLocator('[data-testid="program-stage"] iframe[title="Score and clock"]').locator('#much2')).toHaveText('1');
}

test('Toon Cup is found, created and filled from the workbook its card offers', async ({ page }, testInfo) => {
  await create(page, 'StarCraft tournament', ['Duel Cup', 'Toon Cup'], 'toon-cup', 'Not connected to or endorsed by Blizzard Entertainment.', 6, testInfo.outputPath('cup.xlsx'));
  const preview = page.frameLocator('iframe[title="Cue preview"]');
  await page.getByTestId('select-cue').filter({ hasText: 'Groups' }).click();
  // The graphic's own sample has two groups; the workbook's third shows that its rows arrived.
  await expect(preview.locator('#f1')).not.toContainText('Juniper');
  // Its title names the columns, so a list typed by hand is a table.
  await expect(page.getByRole('columnheader', { name: 'Matches won' })).toBeVisible();
  await connect(page, 2);
  await expect(preview.locator('#f1')).toContainText('Juniper');

  await page.getByTestId('verb-take').click();
  await expect(page.frameLocator('[data-testid="program-stage"] iframe[title="Groups"]').locator('.player')).toHaveCount(12);
});

test('Squad Cup is found, created and every graphic is filled from the workbook its card offers', async ({ page }, testInfo) => {
  await create(page, 'Counter-Strike', ['Squad Cup'], 'squad-cup', 'Not connected to or endorsed by Valve.', 8, testInfo.outputPath('squad.xlsx'));
  const cues: [string, number][] = [['Opening', 8], ['Schedule', 2], ['Casters', 4], ['Line-ups', 7], ['Player of the match', 7], ['Bracket', 2], ['Champion', 6], ['Match on now', 7]];
  for (const [cue, fields] of cues) {
    await page.getByTestId('select-cue').filter({ hasText: cue }).first().click();
    await connect(page, fields);
  }
  await page.getByTestId('verb-take').click();
  await page.getByTestId('verb-next').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="Match"]');
  await expect(air.locator('.card')).toHaveCount(7);
  await expect(air.locator('#scoreA')).toHaveText('1');
  await expect(air.locator('#scoreA')).toBeVisible();
});

test('Home Ice is found and created, its table keeps itself in order, and its buttons run the score', async ({ page }, testInfo) => {
  await create(page, 'ice hockey', ['Home Ice'], 'home-ice', 'Score, clock and penalties are buttons', 13, testInfo.outputPath('game.xlsx'));

  // A win typed for the second team counts three points and takes it past the first.
  await page.getByTestId('select-cue').filter({ hasText: 'League table' }).click();
  await expect(page.getByRole('checkbox', { name: 'Order by itself' })).toBeChecked();
  const won = page.getByRole('textbox', { name: /^Won\b(?! OT)/ });
  await won.nth(1).fill('11');
  await page.getByRole('textbox', { name: 'Table title' }).click();
  await expect(page.frameLocator('iframe[title="Cue preview"]').locator('.team').first()).toContainText('Copper Bay');

  for (const [cue, fields] of [['Goal', 14], ['Score by period', 8], ['Line-ups', 6], ['Score and clock', 7]] as const) {
    await page.getByTestId('select-cue').filter({ has: page.getByText(cue, { exact: true }) }).click();
    await connect(page, fields);
  }
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="Score and clock"]');
  await page.getByRole('button', { name: 'Goal NPI' }).click();
  await expect(air.locator('#much1')).toHaveText('1');
  await page.getByRole('button', { name: 'TIM 2:00' }).first().click();
  await expect(air.locator('#tab2')).toContainText('2:00');
  await celebrate(page, ['Goal', 'Penalty'], 'Goal TIM');

  // PROGRAM drawn again with no press (a cue is removed and its graphic goes) shows the goal card as it
  // stands: a second "GOAL!" reads as a new goal (#5019).
  const inProgram = (title: string) => page.locator(`[data-testid="program-stage"] iframe[title="${title}"]`);
  const goal = inProgram('Goal').contentFrame();
  await page.getByTestId('pin-chip').filter({ has: page.getByText('Goal', { exact: true }) }).getByTestId('pin-play').click();
  await expect(goal.locator('#moment')).toBeVisible();
  await expect(goal.locator('#moment')).toBeHidden();
  await page.addInitScript(() => {
    const w = window as unknown as { shouted?: number };
    w.shouted = 0;
    const look = () => {
      const moment = document.getElementById('moment');
      if (moment && Number(getComputedStyle(moment).opacity) > 0 && getComputedStyle(moment).visibility === 'visible') w.shouted! += 1;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const row = page.getByTestId('cue-list').locator('.pd-cue').filter({ has: page.getByText('Three stars', { exact: true }) });
  await row.getByTestId('cue-menu').click();
  await page.getByTestId('delete-cue').click();
  await expect(inProgram('Three stars')).toHaveCount(0);
  await expect(goal.locator('#name')).toBeVisible();
  await expect.poll(() => goal.locator('#name').evaluate((el) => getComputedStyle(el.closest('#who')!).clipPath)).toMatch(/^inset\(0(%|px)/);
  await page.waitForTimeout(1_500);
  expect(await goal.locator('body').evaluate(() => (window as unknown as { shouted?: number }).shouted)).toBe(0);
});

test('Home Ground is found and created, its sheet fills the match, and its buttons run the clock over the break', async ({ page }, testInfo) => {
  await create(page, 'football', ['Home Ground'], 'home-ground', 'Score, clock, added time and red cards are buttons', 14, testInfo.outputPath('match.xlsx'));
  // The score and the added minutes on the bug belong to its buttons, so no row fills them.
  for (const [cue, fields] of [['Line-ups', 15], ['Goal', 16], ['Card', 12], ['Score and numbers', 11], ['Player', 6], ['Score and clock', 8]] as const) {
    await page.getByTestId('select-cue').filter({ has: page.getByText(cue, { exact: true }) }).click();
    await connect(page, fields);
  }
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="Score and clock"]');
  await page.getByRole('button', { name: 'Goal QUA' }).click();
  await expect(air.locator('#f1')).toHaveText('1');
  await page.getByRole('button', { name: 'Start clock' }).click();
  await page.getByRole('button', { name: 'Stop clock' }).click();
  await page.getByRole('button', { name: 'Half-time' }).click();
  await expect(air.locator('#break')).toHaveText('Half-time');
  await page.getByRole('button', { name: 'Second half' }).click();
  await page.getByRole('button', { name: 'Start clock' }).click();
  await expect(air.locator('#digits')).toHaveText(/^45:0[1-9]$/);
  await celebrate(page, ['Goal', 'Card', 'Substitution'], 'Goal LIN');

  // A substitution without a name is warned of on its row, its pin and beside its boxes, and still plays (#4831).
  const row = page.getByTestId('cue-list').locator('.pd-cue').filter({ has: page.getByText('Substitution', { exact: true }) });
  const chip = page.getByTestId('pin-chip').filter({ hasText: 'Substitution' });
  await row.getByTestId('select-cue').click();
  await expect(row.getByTestId('cue-empty-mark')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Off player' }).fill('');
  await expect(row.getByTestId('cue-empty-mark')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'On player' }).fill('');
  await expect(page.getByTestId('cue-empty')).toHaveText('No names filled in');
  await expect(row.getByTestId('cue-empty-mark')).toHaveAttribute('title', 'No names filled in');
  await expect(chip.getByTestId('pin-empty')).toHaveAttribute('title', 'No names filled in');
  await page.screenshot({ path: testInfo.outputPath('no-names.png') });
  await chip.getByTestId('pin-play').click();
  await expect(page.frameLocator('[data-testid="program-stage"] iframe[title="Substitution"]').locator('#board')).toBeVisible();
  await page.getByRole('textbox', { name: 'On player' }).fill('Theo Marsh');
  await expect(page.getByTestId('pin-empty')).toHaveCount(0);
  await expect(page.getByTestId('cue-empty')).toHaveCount(0);
});
