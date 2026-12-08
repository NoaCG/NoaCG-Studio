// runs on: dev server - reads source modules by their /src URL
// covers: src/control/publishedCollections.ts
// covers: src/components/home/ProductionPage.tsx
//
// COLLECTIONS OVER THE CAP, SAID ON OPEN (#3179). Over 256 KiB a production's collections are left
// out of every write (#1737), and the page says so on its note. A production opened with
// collections already over the cap says so at once, before the operator changes anything; one
// under the cap says nothing. Neither open writes the published row: the backend is stood in on
// the network and every write to `control_shows` is recorded.

import { test, expect, type Page } from '@playwright/test';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { quietRpcBody } from './_quietLog';

const backend = 'https://collections-cap.supabase.test';

async function openHosted(page: Page, padding: number): Promise<string[]> {
  const writes: string[] = [];
  await page.route('**/src/backend/config.ts*', (route) => route.fulfill({ contentType: 'text/javascript', body: `
    export function loadBackendConfig() { return { url: '${backend}', anonKey: 'anon-test-key' }; }
    export function isBackendConfigured(cfg = loadBackendConfig()) { return Boolean(cfg.url && cfg.anonKey); }
  ` }));
  await page.route(`${backend}/**`, (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/control_shows') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) writes.push(`${request.method()} ${request.postData() ?? ''}`.slice(0, 200));
    return route.fulfill({
      status: request.method() === 'OPTIONS' ? 204 : 200,
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS', 'content-type': 'application/json' },
      body: request.method() === 'OPTIONS' ? undefined : quietRpcBody(path),
    });
  });
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  await awaitDurableReady(page);
  const id = await page.evaluate(async (padding) => {
    const { createShowNamed, setShowHostedSlug, loadShows, upsertShow } = await __noacgImport('/src/model/shows.ts');
    const show = createShowNamed('Election Night');
    setShowHostedSlug(show.id, 'cap-slug');
    // A recipe of a later version is kept byte for byte (model/shows.ts `collections`), so its
    // padding sets the size the cap measures.
    const current = loadShows().find((s) => s.id === show.id)!;
    upsertShow({ ...current, collections: [{ v: 2, padding: 'x'.repeat(padding) }] });
    return show.id;
  }, padding);
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${id}`);
  await expect(page.getByTestId('production-page')).toBeVisible();
  return writes;
}

test('a production opened with collections over the cap says so at once and writes nothing', async ({ page }) => {
  const writes = await openHosted(page, 300 * 1024);
  await expect(page.getByTestId('production-note')).toHaveText('The collections are over 256 KiB. Remove some to publish them.');
  await settleDurableWrites(page);
  expect(writes, 'opening writes nothing to the published row').toEqual([]);
});

test('a production opened with collections under the cap shows no note and writes nothing', async ({ page }) => {
  const writes = await openHosted(page, 1024);
  // The page has settled its first plan once its sources have been read for the open production.
  await settleDurableWrites(page);
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(page.getByTestId('production-note')).toHaveCount(0);
  expect(writes, 'opening writes nothing to the published row').toEqual([]);
});
