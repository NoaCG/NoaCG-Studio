// covers: src/components/{home,save}/**
// covers: {scripts/packs/**,scripts/build-news-pack.mjs,public/packs/**}, src/model/templateSet.ts
//
// The pack CONTENT and its builder: the sample-import test drives the built file end to
// end (import gate included), so editing a pack graphic or the assembler selects it.
// covers: {packs/**,public/packs/**,scripts/build-production-pack.mjs}
//
// The graphics-pack door: the format/importer, the shipped pack + its sources and build
// script, and the shared multi-template save path (also the wizard kit's, hence
// wizard-kit rides along on templateSet changes).
// covers: src/packs/**
// covers: src/components/ProductionBoard.tsx, src/components/productionBoard.css, src/control/boardProduction.ts
//
// The waiting-packages list on Productions: offline it must grow nothing (pack-import.spec.ts);
// the live half - send, list, Install, Dismiss - is e2e/configured/agent-access.spec.ts.
// covers: src/backend/agentPackages.ts
// covers: src/control/playoutSession.ts, src/control/productionDataSession.ts

import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { settleDurableWrites } from './_durable';

// The graphics pack (src/packs/graphicsPack.ts): a .noacgpack.json file installs from the
// Productions section's import card as one ready production — graphics pooled, layers set,
// the prepared cue rundown seeded — and a non-pack file is refused with a reason. The card
// is the door for packages made OUTSIDE the studio (`noacg pack`, a production export); it
// lists no shipped packs, because NoaCG's own templates come through the template wizard.
// The Uutishuone pack file (public/packs/uutishuone.noacgpack.json) is this spec's fixture.

const UUTISHUONE = fileURLToPath(new URL('../public/packs/uutishuone.noacgpack.json', import.meta.url));

// The shell fetches the app after hydration. As in wizard-entry-fit, require
// the cold boot to finish before starting the normal UI assertion budget.
async function awaitBoot(page: Page) {
  await page.waitForFunction(() => (window as { __noacgBootStage?: string }).__noacgBootStage === 'mounted');
}

test('a pack file installs as a ready production', async ({ page }) => {
  await page.goto('/app#/home/productions');
  await awaitBoot(page);

  // The card offers the file door and nothing else - no shipped pack rows.
  const card = page.getByTestId('import-pack-card');
  await expect(card).toBeVisible();
  await expect(card.locator('[data-testid^="install-pack-"]')).toHaveCount(0);
  // Packages a coding agent SENT wait above the grid only with an account backend; an offline
  // build asks nothing and grows no row (the live half is configured/agent-access.spec.ts).
  await expect(page.getByTestId('waiting-packages')).toHaveCount(0);
  await card.getByTestId('import-pack-file').setInputFiles(UUTISHUONE);

  // Install parses, validates every graphic through the export gate, saves the set and
  // lands on the production page — a failure would surface on the card instead.
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('production-page')).toContainText('Uutishuone');
  await expect(page.getByRole('group', { name: 'Playout layout' })).toHaveCount(0);

  // The prepared rundown arrived whole: 1 opener + 3 name straps + 3 headlines + 1 ticker
  // + 1 bug + 1 endboard = 10 cues.
  const cueRows = page.getByTestId('cue-list').locator('.pd-cue');
  await expect(cueRows).toHaveCount(10);
  await expect(page.getByTestId('cue-list')).toContainText('Avaus — UUTISET');
  await expect(page.getByTestId('cue-list')).toContainText('Anna Virtanen — toimittaja');
  await expect(page.getByTestId('cue-list')).toContainText('Uutisnauha');
  await expect(page.getByTestId('cue-list')).toContainText('Lopetus');

  // The ticker cue's headline list is ONE textarea (the repeating-data rule) carrying the
  // pack's Finnish sample items, and its label field holds the label block's word.
  await cueRows.filter({ hasText: 'Uutisnauha' }).click();
  await expect(page.getByTestId('cue-field-f0')).toHaveValue(/Hallitus neuvottelee budjetista/);
  await expect(page.getByTestId('cue-field-f0')).toHaveValue(/Kirjastojen lainausmäärät/);
  await expect(page.getByTestId('cue-field-f1')).toHaveValue('UUTISET');

  // The local cue preview renders the ticker's label block from the cue's values.
  const preview = page.frameLocator('iframe[title="Cue preview"]');
  await expect(preview.locator('#f1')).toHaveText('UUTISET');

  // Editing the headline list stays a plain field edit — type, and the cue holds it.
  await page.getByTestId('cue-field-f1').fill('SUORA');
  await expect(preview.locator('#f1')).toHaveText('SUORA');
});

test('a JSON file that is not a pack is refused with a reason', async ({ page }) => {
  await page.goto('/app#/home/productions');
  await awaitBoot(page);
  const card = page.getByTestId('import-pack-card');
  await card.getByTestId('import-pack-file').setInputFiles({
    name: 'not-a-pack.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"just":"json"}'),
  });
  await expect(card.locator('.status-bad')).toContainText('not a NoaCG graphics pack');
  // Nothing was created — the section still shows its empty state.
  await expect(page.getByTestId('no-productions')).toBeVisible();
});

test('a mapped production can trade its rundown for a dashboard without changing Program', async ({ page }) => {
  const pack = JSON.parse(await readFile(UUTISHUONE, 'utf8'));
  const graphic = 'Uutishuone bug';
  pack.version = 3;
  pack.data = {
    noacgBoard: {
      version: 1, title: 'News desk', selected: 'news', selector: 'Edition',
      records: [
        { id: 'news', label: 'News', values: { word: 'UUTISET' } },
        { id: 'local', label: 'Local', values: { word: 'HELSINKI' } },
      ],
      controls: [{ graphic, label: 'Logo', group: 'Brand', fields: { f1: 'word' } }],
    },
  };
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/app#/home/productions');
  await awaitBoot(page);
  await page.getByTestId('import-pack-file').setInputFiles({
    name: 'news.noacgpack.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(pack)),
  });
  const switcher = page.getByRole('group', { name: 'Playout layout' });
  const layout = (name: string) => switcher.getByRole('button', { name, exact: true });
  const board = page.getByRole('region', { name: 'News desk' });
  const rail = page.getByTestId('cue-list');
  const program = page.getByTestId('program-stage');
  const word = program.frameLocator('iframe[title="Uutishuone bug"]').locator('#f1');
  await expect(layout('Split')).toHaveAttribute('aria-pressed', 'true');
  await expect(rail).toBeVisible();
  await board.getByRole('button', { name: 'Take Logo' }).click();
  await expect(word).toHaveText('UUTISET');
  const plays = await program.getAttribute('data-plays');
  expect(Number(plays)).toBeGreaterThan(0);
  await layout('Rundown').click();
  await expect(rail).toBeVisible();
  await expect(board.getByRole('button', { name: 'Out Logo' })).toBeHidden();
  await board.getByRole('button', { name: 'Local' }).click();
  await layout('Dashboard').click();
  await expect(rail).toBeHidden();
  await expect(board.getByRole('button', { name: 'Local' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('separator', { name: 'Dashboard width' })).toBeVisible();
  const box = await board.boundingBox();
  const monitor = await program.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(monitor!.x + monitor!.width);
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(10);
  await expect(word).toHaveText('UUTISET');
  await expect(program).toHaveAttribute('data-plays', plays!);
  await board.getByRole('button', { name: 'Out Logo' }).click();
  await settleDurableWrites(page);
  await page.reload();
  await awaitBoot(page);
  await expect(layout('Dashboard')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('searchbox', { name: 'Find a cue' })).toBeFocused();
  await expect(layout('Split')).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 390, height: 844 });
  await layout('Dashboard').click();
  await expect(rail).toBeHidden();
  await expect(board.getByRole('button', { name: 'Take Logo' })).toBeVisible();
  expect(await board.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});
