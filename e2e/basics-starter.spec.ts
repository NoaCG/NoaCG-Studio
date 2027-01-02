// covers: src/components/home/{StarterButton,BasicsPicker,CueRundown}.tsx, src/components/home/sections/ProductionsSection.tsx
// covers: src/components/wizard/steps/ReadyProduction.tsx
// covers: src/packs/basicsFiles.ts, src/model/basics.ts
//
// THE STARTER SHOW (docs/work-specs/basics/start-rules.md): every basic graphic in one press, from Home,
// from an empty rundown and from the wizard's ready shows. And + Add's list, in a show that has cues
// (picker-rules.md).
import { expect, test, type Page } from '@playwright/test';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { armStorageFailure, fillStorage, freeStorage } from './_storage';

const ORDER = ['Starting soon', 'Corner logo', 'Title', 'Name', 'Two names', 'Topic', 'Text', 'List', 'Score', 'Timer', 'Countdown', 'Ticker', 'Thank you'];
const LAST = '**/packs/basics/end.noacgpack.json';

const stored = (page: Page) => page.evaluate(async () => (await __noacgImport('/src/model/shows.ts')).loadShows()
  .map((s) => ({ name: s.name, basics: s.graphics.map((g) => g.basics?.id ?? null), cues: s.cues?.map((c) => s.graphics.find((g) => g.id === c.sourceId)?.name) ?? [] })));
const rowsOf = (page: Page) => page.getByTestId('cue-list').locator('.pd-cue');
/** Holds the last file until the answer is called. */
async function holdLast(page: Page): Promise<() => void> {
  let release = () => {};
  const held = new Promise<void>((go) => { release = go; });
  await page.route(LAST, async (route) => { await held; await route.continue(); });
  return () => release();
}
/** Deaf to the other tabs: what they write is met only in the database. */
const deaf = (page: Page) => page.addInitScript(() => { window.BroadcastChannel = class { postMessage() {} close() {} addEventListener() {} removeEventListener() {} } as unknown as typeof BroadcastChannel; });
/** The list of + Add. */
const openList = async (page: Page) => { await page.getByTestId('rundown-add').click(); await page.getByTestId('menu-basics').click(); };
const addMine = (page: Page, id: string) => page.evaluate(async (id) => {
  const { variantById } = await __noacgImport('/src/templates/catalog.ts');
  (await __noacgImport('/src/model/shows.ts')).addGraphicToShow(id, { ...variantById('lt01')!.create({}), name: 'Mine' }, {});
}, id);
async function openEmpty(page: Page, name: string): Promise<string> {
  await page.goto('/app#/home');
  await awaitDurableReady(page);
  const id = await page.evaluate(async (name) => (await __noacgImport('/src/model/shows.ts')).createShowNamed(name).id, name);
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${id}`);
  await expect(page.getByTestId('rundown-starter')).toBeVisible();
  return id;
}

test('Home makes a show of all of them, and + Add goes on from there', async ({ page }) => {
  await page.goto('/app#/home');
  const start = page.getByTestId('new-starter');
  // One file that does not come: nothing is made, and the next press works.
  await page.route(LAST, (route) => route.abort());
  await start.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Could not get the graphics' })).toBeVisible();
  expect(await stored(page)).toEqual([]);
  await page.unroute(LAST);

  // The name counts as it stands when the graphics are here.
  const release = await holdLast(page);
  await start.click();
  await expect(start).toHaveText('Adding 12 of 13…');
  await page.getByTestId('new-production-name').fill('Evening talk');
  release();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  await expect(rowsOf(page)).toHaveCount(ORDER.length);
  const [made] = await stored(page);
  expect(made).toMatchObject({ name: 'Evening talk', cues: ORDER });
  await openList(page);
  await expect(page.getByTestId('basics-add-all')).toHaveCount(0);
  await page.getByTestId('basics-name').click();
  await page.getByTestId('basics-add').click();
  await expect(rowsOf(page)).toHaveCount(ORDER.length + 1);
  expect((await stored(page))[0].basics).toEqual(made.basics);
});

test('Home left during the wait, or storage that refuses: no show', async ({ page }) => {
  await armStorageFailure(page);
  await page.goto('/app#/home');
  const release = await holdLast(page);
  await page.getByTestId('new-starter').click();
  await expect(page.getByTestId('new-starter')).toHaveText('Adding 12 of 13…');
  await page.goto('/app#/home/graphics');
  await expect(page.getByTestId('new-starter')).toHaveCount(0);
  release();
  await page.goto('/app#/home');
  await expect(page.getByTestId('new-starter')).toHaveText('Start with basic graphics');
  await fillStorage(page);
  await page.getByTestId('new-starter').click();
  await expect(page.getByRole('alert').filter({ hasText: /storage is full/i })).toBeVisible();
  await expect(page.getByTestId('home-page')).toBeVisible();
  expect(await stored(page)).toEqual([]);
});

test('an empty rundown is filled, and the first cue is selected', async ({ page }) => {
  await openEmpty(page, 'Own');
  await page.getByTestId('rundown-starter').click();
  await expect(rowsOf(page)).toHaveCount(ORDER.length);
  await expect(page.getByTestId('rundown-starter')).toHaveCount(0);
  await expect(rowsOf(page).first()).toHaveClass(/selected/);
  expect((await stored(page))[0].cues).toEqual(ORDER);
});

test('a cue that came during the wait stays the only one, and the page says so', async ({ page }) => {
  const release = await holdLast(page);
  const id = await openEmpty(page, 'Late');
  await page.getByTestId('rundown-starter').click();
  await expect(page.getByTestId('rundown-starter')).toHaveText('Adding 12 of 13…');
  await addMine(page, id);
  await expect(rowsOf(page)).toHaveCount(1);
  release();
  await expect(page.getByTestId('rundown-note')).toContainText('has cues now');
  expect((await stored(page))[0].cues).toEqual(['Mine']);
});

test('a cue from a tab this one has not heard of is not written over', async ({ page, context }) => {
  await deaf(page);
  const id = await openEmpty(page, 'Two tabs');
  const other = await context.newPage();
  await other.goto('/app#/home');
  await awaitDurableReady(other);
  await addMine(other, id);
  await settleDurableWrites(other);
  await page.getByTestId('rundown-starter').click();
  await expect(page.getByTestId('rundown-note')).toContainText('has cues now');
  const third = await context.newPage();
  await third.goto('/app#/home');
  await awaitDurableReady(third);
  expect((await stored(third))[0].cues).toEqual(['Mine']);
});

test('+ Add, all of them: another tab\'s cue stays and is not doubled, and a refused save leaves ticks and selection', async ({ page, context }) => {
  await armStorageFailure(page);
  await deaf(page);
  const id = await openEmpty(page, 'Tabs');
  await addMine(page, id);
  await page.evaluate(async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.addShowCue(id, m.loadShows()[0].graphics[0].id, { label: 'Second' });
  }, id);
  await rowsOf(page).nth(1).getByTestId('select-cue').click();
  await openList(page);
  await page.getByTestId('basics-title').click();
  await fillStorage(page);
  await page.getByTestId('basics-add').click();
  await expect(page.getByTestId('rundown-note')).toContainText('Nothing was added');
  await expect(rowsOf(page)).toHaveCount(2);
  await expect(rowsOf(page).nth(1)).toHaveClass(/selected/);
  await openList(page);
  await expect(page.getByTestId('basics-title')).toHaveAttribute('aria-checked', 'true');
  await freeStorage(page);
  await page.keyboard.press('Escape');
  await settleDurableWrites(page);

  const other = await context.newPage();
  await other.goto(`/app#/production/${id}`);
  await awaitDurableReady(other);
  await openList(other);
  await other.getByTestId('basics-start').click();
  await other.getByTestId('basics-add').click();
  await expect(rowsOf(other)).toHaveCount(3);
  await settleDurableWrites(other);
  await expect(rowsOf(page)).toHaveCount(2);

  await openList(page);
  await page.getByTestId('basics-add-all').click();
  // The other tab's Starting soon first, as it was stored first.
  const all = ['Mine', 'Mine', ...ORDER];
  await expect.poll(async () => (await stored(page))[0].cues).toEqual(all);
  await expect(rowsOf(page)).toHaveCount(all.length);
  await expect(rowsOf(page).nth(3)).toHaveClass(/selected/);
  // As with every add over another tab's change, the history ends there and the page says so.
  await expect(page.getByTestId('rundown-note')).toContainText('The rundown changed elsewhere');
});

test('the wizard has it among the ready shows', async ({ page }) => {
  await page.goto('/app');
  await page.locator('[data-entry="template"]').click();
  await page.locator('[data-build-mode="kit"]').click();
  await page.locator('.wz-browse-search').fill('lower third countdown');
  await page.getByRole('button', { name: /Basic graphics/ }).click();
  await page.getByTestId('create-basics-go').click();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  await expect(rowsOf(page)).toHaveCount(ORDER.length);
  expect((await stored(page))[0].name).toBe('My show');
});
