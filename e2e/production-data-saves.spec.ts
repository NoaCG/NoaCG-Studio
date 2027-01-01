// covers: src/components/home/{ProductionDataWorkspace.tsx,useDeferredEdits.ts}
// covers: src/model/durableStore.ts
// focus
//
// The Data tab's TABLES (#792): an edit to a cell, a column name or the table name is ONE save of
// the production, not one per letter. It survives the page closing straight after the last letter,
// and any wait for this tab's saves includes it. An armed row, column or table delete stays armed
// when focus moves, so the second click deletes. The rest of the Data tab's journeys are e2e/production-data.spec.ts.

import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { openWorkspace } from './_workspace';
import { awaitDurableReady, settleDurableWrites } from './_durable';

/** A box commits after this long without a keystroke (`EDIT_SETTLE_MS`, useDeferredEdits.ts). A
 *  runner that stalls mid-word genuinely made two edits, so the budget grows by one per settle
 *  window the typing spanned - never near the one-per-letter count this refuses. */
const SETTLE_MS = 500;

async function typeAndTime(type: () => Promise<void>): Promise<number> {
  const started = Date.now();
  await type();
  return Date.now() - started;
}

// ── #792: a table cell is ONE save per edit, and an armed delete survives a blur ─────────────
//
// Every table edit rewrites the whole production record, and on a synced production that record
// is what two operators race over mid-show. So the count that matters is writes of the shows
// document: `saveAll` (src/model/shows.ts) lands each one through `durable.setItem`, which this
// wraps in the Data tab after it has hydrated.

async function countShowSaves(data: Page): Promise<void> {
  await awaitDurableReady(data);
  await data.evaluate(async () => {
    const { durable } = await __noacgImport('/src/model/durableStore.ts');
    const w = window as unknown as { __showSaves?: number; __showSavesWrapped?: boolean };
    w.__showSaves = 0;
    if (w.__showSavesWrapped) return; // a second call only zeroes the count
    w.__showSavesWrapped = true;
    const setItem = durable.setItem.bind(durable);
    durable.setItem = (key: string, value: string) => {
      if (key === 'spx-gfx-shows') w.__showSaves = (w.__showSaves ?? 0) + 1;
      setItem(key, value);
    };
  });
}

const showSaves = (data: Page) =>
  data.evaluate(() => (window as unknown as { __showSaves?: number }).__showSaves ?? 0);

/** Store the library one record at a time. An open production holds that up, so each tab is on Home meanwhile. */
async function storeByRecord(...tabs: Page[]): Promise<void> {
  const at = tabs.map((tab) => new URL(tab.url()).hash);
  for (const tab of tabs) {
    await tab.evaluate(() => { window.location.hash = '#/home'; });
    await expect(tab.getByTestId('home-page')).toBeVisible();
  }
  await expect.poll(() => tabs[0].evaluate(async () => (await navigator.locks.query()).held!.some((lock) => lock.name === 'noacg-library-format'))).toBe(false);
  expect(await tabs[0].evaluate(async () => (await __noacgImport('/src/model/durableStore.ts')).moveLibrary('records'))).toBe('done');
  for (const tab of tabs) await expect.poll(() => tab.evaluate(async () => (await __noacgImport('/src/model/durableStore.ts')).libraryStoredByRecord())).toBe(true);
  for (const [i, tab] of tabs.entries()) await tab.evaluate((hash) => { window.location.hash = hash; }, at[i]);
}

/** A personal production with one generic table, on its Data tab. */
async function genericTable(page: Page, name: string) {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await openProductionWithCurrent(page, name);
  const data = await openWorkspace(page, 'data');
  await data.getByTestId('new-dataset-kind').selectOption('generic');
  await data.getByTestId('add-dataset').click();
  const dataset = data.locator('.pd-dataset');
  await expect(dataset).toHaveCount(1);
  return { data, dataset, cell: dataset.locator('tbody tr').first().locator('td input').first() };
}

test('typing a ten-letter value into a table cell saves the production once, and a reload keeps it (#792)', async ({ page }) => {
  const { data, dataset, cell } = await genericTable(page, 'Cell Saves');
  await countShowSaves(data);

  await cell.click();
  const typedMs = await typeAndTime(() => cell.pressSequentially('Valkyrie77'));
  await expect(cell).toHaveValue('Valkyrie77');
  await cell.blur();
  await expect.poll(() => showSaves(data)).toBeGreaterThan(0);
  const count = await showSaves(data);
  const allowed = 1 + Math.floor(typedMs / SETTLE_MS);
  expect(count, `one edit must cost one save; typing took ${typedMs}ms, so at most ${allowed} could have fired`).toBeLessThanOrEqual(allowed);

  // The column name and the table name are the same kind of box.
  await countShowSaves(data);
  const colName = dataset.getByTestId('col-c0');
  await colName.click();
  await colName.press('ControlOrMeta+a');
  const colMs = await typeAndTime(() => colName.pressSequentially('Commentator'));
  await colName.press('Enter');
  await expect.poll(() => showSaves(data)).toBeGreaterThan(0);
  expect(await showSaves(data)).toBeLessThanOrEqual(1 + Math.floor(colMs / SETTLE_MS));

  await settleDurableWrites(data);
  await data.reload();
  await expect(data.locator('.pd-dataset tbody tr').first().locator('td input').first()).toHaveValue('Valkyrie77');
  await expect(data.getByTestId('col-c0')).toHaveValue('Commentator');
});

test('a value typed into a table cell survives the page closing straight after the last letter (#792)', async ({ page }) => {
  const { data, cell } = await genericTable(page, 'Close Fast');
  await cell.click();
  await cell.pressSequentially('Halftime');
  // No blur and no pause: the next thing the page does is go away.
  await data.reload();
  await expect(data.locator('.pd-dataset tbody tr').first().locator('td input').first()).toHaveValue('Halftime');
});

/** Keep a transaction of `page` open until `letGo`, so no save of any tab can reach the database. */
const hold = (page: Page) => page.evaluate(() => new Promise<void>((started) => {
  const open = indexedDB.open('noacg-studio');
  open.onsuccess = () => {
    const store = open.result.transaction('kv', 'readonly').objectStore('kv');
    const w = window as unknown as { __letGo?: boolean };
    w.__letGo = false;
    const again = () => { started(); if (!w.__letGo) store.get('-').onsuccess = again; else open.result.close(); };
    store.get('-').onsuccess = again;
  };
}));
const letGo = (page: Page) => page.evaluate(() => { (window as unknown as { __letGo?: boolean }).__letGo = true; });

test('a word typed as the page closes is kept while another tab is still reading the save before (#4514)', async ({ page }) => {
  const { data, cell } = await genericTable(page, 'Close Behind');
  await settleDurableWrites(data);
  const stored = (tab: Page) => tab.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return Object.values(loadShows().find((s) => s.name === 'Close Behind')?.datasets?.[0]?.rows[0]?.values ?? {});
  });

  // A reload: the page that starts takes the word in.
  await hold(page);
  await cell.click();
  await cell.pressSequentially('Halftime');
  await data.reload({ waitUntil: 'commit' });
  await letGo(page);
  await expect(cell).toHaveValue('Halftime');

  // A closed tab, in a library stored one record at a time: each tab that stays open takes it in,
  // and a page opened later finds it stored.
  await settleDurableWrites(data);
  const third = await page.context().newPage();
  await third.goto('/app#/home');
  await awaitDurableReady(third);
  await storeByRecord(page, data);
  await hold(page);
  await cell.fill('Full time');
  await data.close();
  await letGo(page);
  await expect.poll(() => stored(page)).toContain('Full time');
  await expect.poll(() => stored(third)).toContain('Full time');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('spx-gfx-closing-saves')), 'the note goes once its word is stored').toBeNull();
  await page.reload();
  await awaitDurableReady(page);
  expect(await stored(page)).toContain('Full time');
});

test('a Pause pressed as the page closes is kept, in a library stored as text and by record (#3908)', async ({ page }) => {
  // Pause reads the stored production before it writes it, so the page can go away between the two.
  const { data } = await genericTable(page, 'Pause Behind');
  await page.context().route(/^https:\/\/docs\.google\.com\/spreadsheets\//, (route) =>
    route.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: 'Name,Ann Lee\n' }));
  await data.evaluate(async () => {
    const { addMessageSource, loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.name === 'Pause Behind')!;
    addMessageSource(show.id, { id: 'desk', kind: 'sheet', label: 'Desk', config: { sheetId: '1NoaCGStubSheet1111111111', gid: '0', shape: 'values' } });
  });
  await settleDurableWrites(data);
  const paused = (tab: Page) => tab.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return !!loadShows().find((s) => s.name === 'Pause Behind')?.sources?.find((s) => s.id === 'desk')?.paused;
  });
  const press = async (to: boolean) => {
    await hold(page);
    await data.evaluate(async (on) => {
      const { loadShows, setShowSourcePaused } = await __noacgImport('/src/model/shows.ts');
      setShowSourcePaused(loadShows().find((s) => s.name === 'Pause Behind')!.id, 'desk', on);
    }, to);
    expect(await paused(data)).toBe(to);
    await data.reload({ waitUntil: 'commit' });
    await letGo(page);
    await data.waitForLoadState();
    await awaitDurableReady(data);
    await expect.poll(() => paused(data)).toBe(to);
    await settleDurableWrites(data);
  };
  await press(true);
  await press(false);
  await storeByRecord(page, data);
  await press(true);
});

test('a cell typed and left at once for the Playout tab is part of the save the other tab reads (#3026)', async ({ page }) => {
  // The operator types the last cell and turns straight to the Playout tab, faster than the settle.
  // Nothing blurs the box: the Data tab is its own browser tab and stays visible. Whatever waits
  // for this tab's saves to land must find the cell among them.
  const { data, cell } = await genericTable(page, 'Turn Fast');
  await cell.fill('Last answer');
  await expect(cell).toHaveAttribute('data-dirty', 'true'); // still held, so the wait below is what lands it
  await settleDurableWrites(data);
  const landed = await data.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const rows = loadShows().find((s) => s.name === 'Turn Fast')?.datasets?.[0]?.rows ?? [];
    return rows.some((r) => Object.values(r.values).includes('Last answer'));
  });
  expect(landed, 'the saves this tab waited for include the cell just typed').toBe(true);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { loadShows } = await __noacgImport('/src/model/shows.ts');
        const rows = loadShows().find((s) => s.name === 'Turn Fast')?.datasets?.[0]?.rows ?? [];
        return rows.some((r) => Object.values(r.values).includes('Last answer'));
      }),
    )
    .toBe(true);

  // The window losing focus while it stays on screen (the Data window beside the Playout one)
  // ends the edit too.
  const next = data.locator('.pd-dataset tbody tr').first().locator('td input').nth(1);
  await next.fill('Beside');
  await expect(next).toHaveAttribute('data-dirty', 'true');
  // Read well inside the settle window, so only the window's blur can have ended it.
  const stillHeld = await data.evaluate(async () => {
    window.dispatchEvent(new Event('blur'));
    await new Promise((r) => setTimeout(r, 50));
    return document.querySelectorAll('.pd-dataset [data-dirty]').length;
  });
  expect(stillHeld, 'the window losing focus lands the held cell').toBe(0);
});

test('an armed row or column delete still deletes on the second click after focus moved away (#792)', async ({ page }) => {
  const { data, dataset, cell } = await genericTable(page, 'Armed Delete');
  await data.getByTestId('add-row').click();
  const rows = dataset.locator('tbody tr');
  await expect(rows).toHaveCount(2);

  const rowDelete = rows.nth(1).locator('[data-testid^="row-delete-"]');
  await rowDelete.click();
  await expect(rowDelete).toHaveText('✓');
  await cell.click(); // focus moves between the two clicks
  await expect(rowDelete).toHaveText('✓');
  await rowDelete.click();
  await expect(rows).toHaveCount(1);

  const colDelete = dataset.getByTestId('col-delete-c1');
  await colDelete.click();
  await expect(colDelete).toHaveText('✓');
  await cell.click();
  await colDelete.click();
  await expect(dataset.getByTestId('col-c1')).toBeHidden();

  // Escape takes the arm back without deleting, wherever focus went in between.
  const tableDelete = data.getByTestId('dataset-delete');
  await tableDelete.click();
  await expect(tableDelete).toHaveText('Delete table?');
  await cell.click();
  await cell.press('Escape');
  await expect(tableDelete).toHaveText('✕');
  await expect(dataset).toHaveCount(1);

  // Working in ANOTHER table takes the arm back: two pending confirms never sit on screen at once.
  await data.getByTestId('add-dataset').click();
  const tables = data.locator('.pd-dataset');
  await expect(tables).toHaveCount(2);
  await tableDelete.first().click();
  await expect(tableDelete.first()).toHaveText('Delete table?');
  await tables.nth(1).locator('tbody td input').first().click();
  await expect(tableDelete.first()).toHaveText('✕');

  // Arming in another table takes the first arm back even when focus dropped to nothing between
  // the two (a click on a bare part of the page keeps an arm; a button that takes no focus on
  // click, as on Safari, moves nothing either).
  await tableDelete.first().click();
  await expect(tableDelete.first()).toHaveText('Delete table?');
  await data.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(tableDelete.first()).toHaveText('Delete table?');
  const otherRowDelete = tables.nth(1).locator('[data-testid^="row-delete-"]').first();
  await otherRowDelete.click();
  await expect(otherRowDelete).toHaveText('✓');
  await expect(tableDelete.first()).toHaveText('✕');
});

test('a cell edit still pending when its row is deleted neither returns the row nor breaks the table (#792)', async ({ page }) => {
  const { data, dataset } = await genericTable(page, 'Pending Row');
  await data.getByTestId('add-row').click();
  const rows = dataset.locator('tbody tr');
  await expect(rows).toHaveCount(2);
  const second = rows.nth(1).locator('td input').first();
  await second.click();
  await second.pressSequentially('Gone');
  await expect(second).toHaveAttribute('data-dirty', 'true');
  // The row goes while the edit is still held - another tab or operator removing it - so the
  // edit's own commit is what runs against a row that no longer exists.
  await data.evaluate(async () => {
    const { loadShows, removeDatasetRow } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.name === 'Pending Row')!;
    const ds = show.datasets![0];
    removeDatasetRow(show.id, ds.id, ds.rows[1].id);
    await new Promise((r) => setTimeout(r));
  });
  await expect(rows).toHaveCount(1);
  // Typing in another box lands the held edit first (useDeferredEdits: one edit at a time).
  const first = rows.first().locator('td input').first();
  await first.click();
  await first.pressSequentially('Kept');
  await first.blur();
  await settleDurableWrites(data);
  await data.reload();
  await expect(data.locator('.pd-dataset tbody tr')).toHaveCount(1);
  await expect(data.locator('.pd-dataset tbody tr').first().locator('td input').first()).toHaveValue('Kept');
  await expect(data.locator('.pd-dataset input[value="Gone"]')).toHaveCount(0);
});
