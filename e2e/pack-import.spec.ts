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
//
// The waiting-packages list on Productions: offline it must grow nothing (pack-import.spec.ts);
// the live half - send, list, Install, Dismiss - is e2e/configured/agent-access.spec.ts.
// covers: src/backend/agentPackages.ts
// covers: src/control/playoutSession.ts, src/control/productionDataSession.ts

import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// The graphics pack (src/packs/graphicsPack.ts): a .noacgpack.json file installs from the
// Productions section's import card as one ready production — graphics pooled, layers set,
// the prepared cue rundown seeded — and a non-pack file is refused with a reason. The card
// is the door for packages made OUTSIDE the studio (`noacg pack`, a production export); it
// lists no shipped packs, because NoaCG's own templates come through the template wizard.
// The Uutishuone pack file (public/packs/uutishuone.noacgpack.json) is this spec's fixture.

const UUTISHUONE = fileURLToPath(new URL('../public/packs/uutishuone.noacgpack.json', import.meta.url));

test('a pack file installs as a ready production', async ({ page }) => {
  await page.goto('/app#/home/productions');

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

/** The library's graphics and the graphics each production uses, by id. */
const kept = (page: Page) => page.evaluate(async () => {
  const { loadGraphics } = await __noacgImport('/src/model/library.ts');
  const { loadShows } = await __noacgImport('/src/model/shows.ts');
  return { graphics: loadGraphics().map((g) => g.id).sort(), pooled: loadShows().map((s) => s.graphics.map((g) => g.graphicId).sort()) };
});

test('a pack whose rundown storage refuses says so and leaves nothing of itself behind', async ({ page }) => {
  await page.goto('/app#/home/productions');
  const card = page.getByTestId('import-pack-card');
  await expect(card).toBeVisible();
  // Refuse the saves that carry the pack's own cues once more than `had` productions do: its graphics
  // are stored by then. `staysFull`: and every save after that, the removal among them.
  const refuse = (had: number, staysFull: boolean) => page.evaluate(({ had, staysFull }) => {
    const put = IDBObjectStore.prototype.put;
    let full = false;
    IDBObjectStore.prototype.put = function refuseCues(this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      const cues = String(key).startsWith('spx-gfx-shows') ? String(value).split('Anna Virtanen — toimittaja').length - 1 : 0;
      if (!full && cues <= had) return put.call(this, value, key);
      full = staysFull;
      throw new DOMException('The browser storage quota is exhausted.', 'QuotaExceededError');
    };
  }, { had, staysFull });
  await refuse(0, false);
  await card.getByTestId('import-pack-file').setInputFiles(UUTISHUONE);
  await expect(card).toContainText(/storage is full/i);
  await expect(page.locator('[data-testid^="production-row-"]')).toHaveCount(0);
  expect(await kept(page)).toEqual({ graphics: [], pooled: [] });
  await page.reload();
  await expect(card).toBeVisible();
  await expect(page.locator('[data-testid^="production-row-"]')).toHaveCount(0);
  expect(await kept(page)).toEqual({ graphics: [], pooled: [] });

  // The same file goes in once there is room.
  await card.getByTestId('import-pack-file').setInputFiles(UUTISHUONE);
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(10);

  // Storage that refuses the removal as well: the message says so, and what stays is whole.
  await page.goto('/app#/home/productions');
  await expect(card).toBeVisible();
  const before = await kept(page);
  await refuse(1, true);
  await card.getByTestId('import-pack-file').setInputFiles(UUTISHUONE);
  await expect(card).toContainText('is still on Home');
  const after = await kept(page);
  expect(after.pooled).toHaveLength(2);
  expect(after.graphics).toHaveLength(2 * before.graphics.length);
  expect(after.graphics).toEqual(after.pooled.flat().sort());
});

test('a set whose earlier write was refused is taken back, also when a later one was stored', async ({ page }) => {
  await page.goto('/app#/home/productions');
  await expect(page.getByTestId('import-pack-card')).toBeVisible();
  const error = await page.evaluate(async () => {
    const { saveTemplateSetToProduction } = await __noacgImport('/src/model/templateSet.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const S = await __noacgImport('/src/model/shows.ts');
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function refuseTarget(this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (!String(value).includes('"loudnessTarget":-20')) return put.call(this, value, key);
      throw new DOMException('The browser storage quota is exhausted.', 'QuotaExceededError');
    };
    // The second write is made again on what the database holds, so it is stored without the first.
    const finish = (id: string) => {
      S.setShowLoudnessTarget(id, -20);
      S.setFieldBindings(id, [{ graphic: 'Strap', fieldId: 'f0', path: 'home.name' }]);
    };
    const set = [{ ...variantsFor('lower-third')[0].create({}), name: 'Strap' }];
    return saveTemplateSetToProduction(set, 'Set', { kind: 'new', name: 'Evening' }, undefined, { finish }).then(() => null, (e: Error) => e.message);
  });
  expect(error).toMatch(/storage is full/i);
  expect(error).not.toContain('still on Home');
  expect(await kept(page)).toEqual({ graphics: [], pooled: [] });
});

test('a JSON file that is not a pack is refused with a reason', async ({ page }) => {
  await page.goto('/app#/home/productions');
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
