// covers: src/control/connectorReview.ts, src/components/home/CueEditor.tsx, src/export/spxLeftBehind.ts
// covers: src/control/sourceMapping.ts, src/model/shows.ts
// covers: src/control/jsonSource.ts, src/components/home/SourcesLine.tsx, src/styles/playout-dashboard.css
// covers: src/control/bracketAdapter.ts
//
// SAMPLE-BASED API MAPPING IN CONNECT DATA (docs/work-specs/playout-api-mapping/spec.md, E5.2;
// AC-1, AC-3, AC-4), in the browser with no backend: a JSON endpoint's sample is a stub this spec
// serves at NoaCG's hosted fetcher (`/api/data/feed?as=json`), which is what the page asks for a
// public address. The route's guard and the agent's sample through the real database are
// scripts/connector-sample.test.mjs and e2e/configured/external-data-connector.spec.ts.
//
// - The first walk connects two graphics from one nested sample with no path syntax: it inspects
//   the matches, the sample, the rendered PREVIEW and the cues affected, repairs one mismatch,
//   cancels another review, fills a cue from the same source and then changes the source. A sample
//   never reaches PROGRAM or the tree, and the starter download still matches the graphic.
// - The second saves, reloads and reconnects: the recipe, the source and the stable keys stay; a
//   changed schema marks the field for repair and keeps it connected until a pick; a replace made
//   on a stale review is refused; a later recipe version is read-only; the export carries the
//   non-secret recipe and no credential.
// - An address only its agent can read (#1734: behind a credential, or on this network) is
//   registered by name, id and address with no sample, survives a reload with no field, and is
//   removed again. Its agent's sample is e2e/configured/external-data-connector.spec.ts.
// - The third (obs-scenes OS5a, AC-9) turns the production's OBS scenes switch on, where the review
//   offers "Read by NoaCG every N s": the page then reads the address through NoaCG's JSON route
//   (`/api/data/json`, stubbed here) at that interval and writes the connected fields, the source's
//   line shows checked and changed apart, Pause reads nothing, Resume reads at once, and a failed
//   read writes nothing. The route, its cache and guard are scripts/json-fetch.test.mjs.
// - The fourth (obs-scenes OS5b, AC-10) reads a synthetic bracket: the review's "Read as a bracket"
//   maps the rows' fields, the graphic follows the current match the operator picks on the
//   source's line, holds with its last values when the match's players change, and moves only on
//   another pick. The adapter's rules are scripts/bracket-adapter.test.mjs.
// - The fifth (OS5b, AC-10 as extended) sets up a feed whose rows are sides nested under a list of
//   brackets: the rows are found through `*`, each row is one side, the bracket is its place in the
//   list, rounds go highest number first, and a players list fills the seeds; the saved setting
//   says so and the graphic follows.
// - The last (docs/work-specs/value-formats/spec.md) runs in a Finnish browser in Helsinki: a number
//   starts as sent and takes a picked format, a raw time starts as 20:14, a changed format airs at
//   the next read, an unchanged save keeps the recipe, and a countdown's Start time takes the raw
//   time and never a value with a format. The formats' rules are scripts/value-formats.test.mjs.
// covers: src/control/valueFormats.ts

import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { addCatalogGraphic, bootstrapGraphic, openProductionWithCurrent } from './_create';
import { awaitDurableReady, settleDurableWrites } from './_durable';
import { PRODUCTION_DATA_KEY } from '../src/model/productionState';

const ENDPOINT = 'https://results.example/live/guests';
/** A provider's nested answer: the guest's name and post under their own words, and a list. */
const GUESTS = (name: string, position: string) => ({
  updated: '2026-10-24T18:30:00Z',
  guest: { name, position, team: { id: 'T1', city: 'Espoo' } },
  panel: [
    { id: 'p1', name: 'Aino', seat: 1 },
    { id: 'p2', name: 'Eero', seat: 2 },
  ],
});

/** The hosted fetcher's stub: it answers whatever `sample` holds at the moment of the read. */
async function stubSample(page: Page, sample: unknown) {
  const hosted = { sample, asked: [] as { url: string; auth: string | undefined }[] };
  await page.context().route(/\/api\/data\/feed\?as=json/, async (route) => {
    hosted.asked.push({ url: new URL(route.request().url()).searchParams.get('url') ?? '', auth: route.request().headers().authorization });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, sample: hosted.sample }) });
  });
  return hosted;
}

async function stored(page: Page, showId: string) {
  return page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.id === id);
    return { bindings: show?.bindings ?? {}, sources: (show?.sources ?? []) as { id: string; kind: string; label: string; config: Record<string, unknown> }[] };
  }, showId);
}

/** The production's live tree as stored: a sample must never appear in it. */
const tree = (page: Page) => page.evaluate((key) => localStorage.getItem(key) ?? '', PRODUCTION_DATA_KEY);

async function openReview(page: Page) {
  await page.getByTestId('cue-connect').click();
  const review = page.getByTestId('cue-connect-menu');
  await expect(review).toBeVisible();
  return review;
}

async function readAddress(page: Page) {
  const review = await openReview(page);
  await review.getByTestId('cue-connect-link').fill(ENDPOINT);
  await review.getByTestId('cue-connect-read').click();
  await expect(review.getByTestId('cue-connect-map')).toBeVisible();
  return review;
}

async function reuseConnector(page: Page, name = 'Connector: Guests') {
  const review = await openReview(page);
  await review.getByTestId('cue-connect-reuse').selectOption({ label: name });
  await expect(review.getByTestId('cue-connect-map')).toBeVisible();
  return review;
}

async function starterCsv(page: Page): Promise<string> {
  const review = await openReview(page);
  const [download] = await Promise.all([page.waitForEvent('download'), review.getByTestId('cue-connect-template').click()]);
  await page.keyboard.press('Escape');
  await expect(review).toBeHidden();
  return readFileSync((await download.path())!, 'utf8');
}

test('two graphics connect from one nested sample with no path syntax; repair, cancel, Fill; a sample never airs', async ({ page }) => {
  test.setTimeout(120_000);
  const hosted = await stubSample(page, GUESTS('Aino Virtanen', 'Mayor of Espoo'));
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const showId = await openProductionWithCurrent(page, 'Guest Night');
  await addCatalogGraphic(page, showId, 'Underline');
  const cues = page.getByTestId('cue-list').locator('.pd-cue');
  await expect(cues).toHaveCount(2);
  await cues.nth(0).locator('.pd-cue-label').click();
  const preview = page.frameLocator('iframe[title="Cue preview"]');
  const program = page.frameLocator('[data-testid="program-stage"] iframe[title="Hairline"]');
  const starterBefore = await starterCsv(page);
  const treeBefore = await tree(page);

  // ── Hairline: the address is read, every field proposed under the sample's own words. ──
  let review = await readAddress(page);
  expect(hosted.asked).toEqual([{ url: ENDPOINT, auth: undefined }]);
  // The OBS scenes switch is off: NoaCG reading the address itself is not offered (obs-scenes OS5a).
  await expect(review.getByTestId('cue-connect-read-by-noacg')).toHaveCount(0);
  await expect(review.getByTestId('cue-connect-row-f0')).toHaveAttribute('data-status', 'name');
  await expect(review.getByTestId('cue-connect-row-f1')).toHaveAttribute('data-status', 'unmatched');
  await expect(review.getByTestId('cue-connect-row-f0')).toContainText('Aino Virtanen');
  await expect(review.getByTestId('cue-connect-summary')).toContainText('1 connected · 1 needs attention · Used by 1 cue');
  // The pick lists the sample's values by their words, never a path.
  const options = await review.getByTestId('cue-connect-pick-f1').locator('option').allTextContents();
  expect(options).toEqual(['Not connected', 'updated', 'name', 'position', 'id', 'city']);
  // The rendered output: the sample on the real graphic, on PREVIEW only.
  await expect(preview.locator('#f0')).toHaveText('Aino Virtanen');
  // Repair the mismatch by a pick, by its words.
  await review.getByTestId('cue-connect-pick-f1').selectOption({ label: 'position' });
  await expect(review.getByTestId('cue-connect-row-f1')).toContainText('Mayor of Espoo');
  await expect(review.getByTestId('cue-connect-summary')).toContainText('2 connected · 0 need attention');
  await expect(preview.locator('#f1')).toHaveText('Mayor of Espoo');
  await review.getByTestId('cue-connect-label').fill('Guests');
  await review.getByTestId('cue-connect-confirm').click();
  await expect(review).toBeHidden();

  let saved = await stored(page, showId);
  expect(saved.sources).toHaveLength(1);
  const id = saved.sources[0].id;
  expect(saved.sources[0]).toEqual({
    id,
    kind: 'external',
    label: 'Guests',
    config: { v: 1, configRevision: 1, endpoint: ENDPOINT, mapping: { v: 1, sourceId: id, configRevision: 1, outputs: { 'guest.name': { from: 'guest.name' }, 'guest.position': { from: 'guest.position' } } } },
  });
  expect(saved.bindings).toEqual({ Hairline: { f0: `external.${id}.guest.name`, f1: `external.${id}.guest.position` } });
  // Connected, it waits for the source's own next read: the sample was never applied.
  await expect(page.getByTestId('cue-bound-f0')).toContainText('Connector: Guests');
  await expect(page.getByTestId('cue-bound-f0').locator('input')).toHaveValue('');
  await expect(page.getByTestId('cue-bound-f0').locator('input')).toHaveAttribute('placeholder', 'waits for the next read');
  await expect(page.getByTestId('cue-connected-mark').first()).toHaveAttribute('title', 'Connected to Connector: Guests · mapping v1');
  expect(await tree(page)).toBe(treeBefore);
  await expect(program.locator('#f0')).not.toHaveText(/Aino|Eero/);
  // The review gone, PREVIEW shows the cue again: the sample's values leave with it.
  await expect(preview.locator('#f0')).not.toHaveText('Aino Virtanen');

  // ── Underline: the same source, its consumers named; Cancel changes nothing. ──
  await cues.nth(1).locator('.pd-cue-label').click();
  await expect(page.getByTestId('cue-field-f0')).toBeVisible();
  const underlineName = await page.getByTestId('cue-field-f0').inputValue();
  review = await reuseConnector(page);
  await expect(review.getByTestId('cue-connect-row-f0')).toHaveAttribute('data-status', 'name');
  await expect(review.getByTestId('cue-connect-summary')).toContainText('Used by 2 cues');
  await expect(preview.locator('#f0')).toHaveText('Aino Virtanen');
  await review.getByTestId('cue-connect-cancel').click();
  await expect(review).toBeHidden();
  await expect(preview.locator('#f0')).toHaveText(underlineName);
  expect(await stored(page, showId)).toEqual(saved);
  await expect(page.getByTestId('cue-field-f0')).toHaveValue(underlineName);

  // ── Fill: the same source's values copied into the cue, connecting nothing. ──
  review = await reuseConnector(page);
  await review.getByTestId('cue-connect-pick-f1').selectOption({ label: 'position' });
  await review.getByTestId('cue-connect-fill').click();
  await expect(review).toBeHidden();
  await expect(page.getByTestId('cue-field-f0')).toHaveValue('Aino Virtanen');
  await expect(page.getByTestId('cue-field-f1')).toHaveValue('Mayor of Espoo');
  expect(await stored(page, showId)).toEqual(saved);

  // ── Then connect Underline's name only: one key, two graphics. ──
  review = await reuseConnector(page);
  await review.getByTestId('cue-connect-pick-f1').selectOption({ label: 'Not connected' });
  await review.getByTestId('cue-connect-confirm').click();
  await expect(review).toBeHidden();
  saved = await stored(page, showId);
  expect(saved.bindings).toEqual({ Hairline: { f0: `external.${id}.guest.name`, f1: `external.${id}.guest.position` }, Underline: { f0: `external.${id}.guest.name` } });
  expect(Object.keys((saved.sources[0].config.mapping as { outputs: object }).outputs)).toEqual(['guest.name', 'guest.position']);

  // ── The source changes: the filled cue keeps its snapshot. ──
  hosted.sample = GUESTS('Eero Laine', 'Minister');
  review = await reuseConnector(page);
  await expect(preview.locator('#f0')).toHaveText('Eero Laine');
  await review.getByTestId('cue-connect-cancel').click();
  await expect(review).toBeHidden();
  await expect(page.getByTestId('cue-field-f1')).toHaveValue('Mayor of Espoo');
  await settleDurableWrites(page);
  expect(await page.evaluate(async (sid) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.id === sid)!;
    const underline = show.graphics.find((g) => g.name === 'Underline')!;
    return show.cues!.find((c) => c.sourceId === underline.id)!.values?.f1;
  }, showId)).toBe('Mayor of Espoo');

  // ── Nothing reached PROGRAM or the tree, and the starter data still matches the graphic. ──
  expect(await tree(page)).toBe(treeBefore);
  await expect(program.locator('#f0')).not.toHaveText(/Aino|Eero/);
  await cues.nth(0).locator('.pd-cue-label').click();
  await expect(page.getByTestId('cue-bound-f0')).toBeVisible();
  expect(await starterCsv(page)).toBe(starterBefore);
});

/** A production with Hairline connected to the Guests connector through the page's own writer. */
async function seedConnected(page: Page): Promise<{ showId: string; id: string }> {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const showId = await openProductionWithCurrent(page, 'Reload Night');
  const review = await readAddress(page);
  await review.getByTestId('cue-connect-pick-f1').selectOption({ label: 'position' });
  await review.getByTestId('cue-connect-label').fill('Guests');
  await review.getByTestId('cue-connect-confirm').click();
  await expect(review).toBeHidden();
  const { sources } = await stored(page, showId);
  return { showId, id: sources[0].id };
}

test('save, reload and reconnect keep the recipe; a changed schema asks for repair; a stale replace is refused; a later recipe is read-only; the export is non-secret', async ({ page }) => {
  test.setTimeout(120_000);
  const hosted = await stubSample(page, GUESTS('Aino Virtanen', 'Mayor of Espoo'));
  const { showId, id } = await seedConnected(page);
  const before = await stored(page, showId);
  await settleDurableWrites(page);

  // ── Reload and reconnect: nothing lost. ──
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  await awaitDurableReady(page);
  expect(await stored(page, showId)).toEqual(before);
  await expect(page.getByTestId('cue-bound-f0')).toContainText('Connector: Guests');
  let review = await reuseConnector(page);
  await expect(review.getByTestId('cue-connect-pick-f0')).toHaveValue(`external.${id}.guest.name`);
  await expect(review.getByTestId('cue-connect-pick-f1')).toHaveValue(`external.${id}.guest.position`);
  await expect(review.getByTestId('cue-connect-summary')).toContainText('2 connected · 0 need attention · Used by 1 cue');
  await review.getByTestId('cue-connect-cancel').click();

  // ── The provider renames a key: the field is marked for repair and stays connected. ──
  hosted.sample = { ...GUESTS('Aino Virtanen', 'x'), guest: { full_name: 'Aino Virtanen', position: 'Mayor of Espoo and chair of the Uusimaa regional council' } };
  review = await reuseConnector(page);
  await expect(review.getByTestId('cue-connect-repair-f0')).toHaveText('not in the sample: pick another');
  await expect(review.getByTestId('cue-connect-summary')).toContainText('1 needs attention');
  await expect(review.getByTestId('cue-connect-pick-f0')).toHaveValue(`external.${id}.guest.name`);
  // The kept connection reads in the review's own words, never as a data path (#1690).
  await expect(review.getByTestId('cue-connect-pick-f0').locator('option:checked')).toHaveText('Keep: guest name');
  // At the default page width every pick shows its whole choice, and no column is cut short.
  expect(await clipped(review)).toEqual([]);
  // Connect with no pick changes nothing: no silent retarget.
  await review.getByTestId('cue-connect-confirm').click();
  await expect(review).toBeHidden();
  expect(await stored(page, showId)).toEqual(before);
  // The repair is a pick, and the recipe follows it under the same config revision.
  review = await reuseConnector(page);
  await review.getByTestId('cue-connect-pick-f0').selectOption({ label: 'full name' });
  await expect(preview(page).locator('#f0')).toHaveText('Aino Virtanen');
  await review.getByTestId('cue-connect-confirm').click();
  await expect(review).toBeHidden();
  const repaired = await stored(page, showId);
  expect(repaired.bindings.Hairline).toEqual({ f0: `external.${id}.guest.full_name`, f1: `external.${id}.guest.position` });
  expect(repaired.sources[0].config).toEqual({
    v: 1,
    configRevision: 1,
    endpoint: ENDPOINT,
    mapping: { v: 1, sourceId: id, configRevision: 1, outputs: { 'guest.full_name': { from: 'guest.full_name' }, 'guest.position': { from: 'guest.position' } } },
  });

  // ── A replace made on a review the configuration moved under is refused, whole. ──
  review = await reuseConnector(page);
  await review.getByTestId('cue-connect-pick-f1').selectOption({ label: 'Not connected' });
  const moved = await page.evaluate(async ({ sid, src }) => {
    const { connectConnectorSource, loadShows } = await __noacgImport('/src/model/shows.ts');
    const source = loadShows().find((s) => s.id === sid)!.sources!.find((s) => s.id === src)!;
    const config = { ...(source.config as Record<string, unknown>), endpoint: `${(source.config as { endpoint: string }).endpoint}?moved=1` };
    return connectConnectorSource(sid, { ...source, config } as never, [], JSON.stringify(source.config)).error;
  }, { sid: showId, src: id });
  expect(moved).toBeNull();
  await review.getByTestId('cue-connect-confirm').click();
  await expect(review.getByTestId('cue-connect-save-error')).toContainText('changed while the review was open');
  expect((await stored(page, showId)).bindings.Hairline.f1).toBe(`external.${id}.guest.position`);
  await review.getByTestId('cue-connect-cancel').click();

  // ── The export: the registration and its non-secret recipe, which a new production rebinds. ──
  const exported = () =>
    page.evaluate(async ({ sid }) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const { buildShowZip } = await __noacgImport('/src/export/showExport.ts');
      const zip = await buildShowZip(loadShows().find((s) => s.id === sid)!);
      const readme = await zip.file(/^[^/]+\/README\.md$/)[0].async('string');
      return readme.slice(readme.indexOf('- **The connector'), readme.indexOf('\n- **', readme.indexOf('- **The connector') + 1));
    }, { sid: showId });
  const item = await exported();
  expect(item).toContain(`The connector Guests** (${ENDPOINT})`);
  expect(item).not.toContain('moved=1');
  expect(item).toContain('register it in the new\n  production and start its agent for that production');
  expect(item).toContain(JSON.stringify(repaired.sources[0].config.mapping));
  expect(item).not.toMatch(/bearer|authorization|token|secret/i);

  // ── A recipe of a later version: kept, read-only, never offered for editing or exported. ──
  // This build's write door refuses to write one, so the record is stored as a later build left it,
  // past every write door, and the page reopened on it.
  const later = await page.evaluate(async ({ sid, src }) => {
    const { connectConnectorSource, loadShows } = await __noacgImport('/src/model/shows.ts');
    const { durable, commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const source = loadShows().find((s) => s.id === sid)!.sources!.find((s) => s.id === src)!;
    const config = { ...(source.config as Record<string, unknown>), mapping: { v: 2, steps: ['a later shape'] } };
    const refused = connectConnectorSource(sid, { ...source, config } as never, [], JSON.stringify(source.config)).error;
    const list = JSON.parse(durable.getItem('spx-gfx-shows') ?? '[]') as { id: string; sources?: { id: string; config: unknown }[] }[];
    list.find((s) => s.id === sid)!.sources!.find((s) => s.id === src)!.config = config;
    durable.setItem('spx-gfx-shows', JSON.stringify(list));
    return { refused, committed: await commitDurableWrites() };
  }, { sid: showId, src: id });
  expect(later.refused).toMatch(/later version/);
  expect(later.committed).toBeNull();
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  await awaitDurableReady(page);
  const again = await page.evaluate(async ({ sid, src }) => {
    const { connectConnectorSource, loadShows } = await __noacgImport('/src/model/shows.ts');
    const source = loadShows().find((s) => s.id === sid)!.sources!.find((s) => s.id === src)!;
    const config = { ...(source.config as Record<string, unknown>), mapping: { v: 1, sourceId: src, configRevision: 1, outputs: { 'guest.full_name': { from: 'guest.full_name' } } } };
    return connectConnectorSource(sid, { ...source, config } as never, [], JSON.stringify(source.config)).error;
  }, { sid: showId, src: id });
  expect(again).toMatch(/read-only/);
  review = await openReview(page);
  await expect(review.getByTestId('cue-connect-reuse').locator('option', { hasText: 'Connector: Guests' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('cue-connected-mark').first()).toHaveAttribute('title', 'Connected to Connector: Guests · a later version, read-only');
  const kept = await stored(page, showId);
  expect(kept.sources[0].config.mapping).toEqual({ v: 2, steps: ['a later shape'] });
  expect(kept.bindings.Hairline.f0).toBe(`external.${id}.guest.full_name`);
  const laterItem = await exported();
  expect(laterItem).toContain('one this build does not read, left out');
  expect(laterItem).not.toContain('a later shape');
});

const preview = (page: Page) => page.frameLocator('iframe[title="Cue preview"]');

/** Every pick box in the review narrower than the choice it shows, and every cell whose text is
 *  cut off, by name. A copy of the box sized to its content is the width it needs. */
async function clipped(review: ReturnType<Page['locator']>): Promise<string[]> {
  return review.evaluate((root) => {
    const cut: string[] = [];
    for (const box of root.querySelectorAll('select')) {
      const copy = box.cloneNode(true) as HTMLSelectElement;
      copy.value = box.value;
      copy.style.width = 'max-content';
      copy.style.position = 'absolute';
      document.body.append(copy);
      if (box.getBoundingClientRect().width + 0.5 < copy.getBoundingClientRect().width) cut.push(box.getAttribute('aria-label') ?? box.value);
      copy.remove();
    }
    for (const cell of root.querySelectorAll('td')) if (cell.scrollWidth > cell.clientWidth + 1) cut.push(cell.textContent ?? '');
    return cut;
  });
}

test('a ticker reads the sample\'s list: the record key kept, a column picked by its key, the list registered; an unreadable saved mapping is replaced only explicitly', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await stubSample(page, GUESTS('Aino Virtanen', 'Mayor of Espoo'));
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const showId = await openProductionWithCurrent(page, 'Panel Night');
  // The connector exists (Hairline reads it); the ticker reuses it.
  let review = await readAddress(page);
  await review.getByTestId('cue-connect-label').fill('Guests');
  await review.getByTestId('cue-connect-confirm').click();
  await expect(review).toBeHidden();
  await addCatalogGraphic(page, showId, 'Index Strip');
  await page.getByTestId('cue-list').locator('.pd-cue').nth(1).locator('.pd-cue-label').click();
  review = await reuseConnector(page);
  const id = (await stored(page, showId)).sources[0].id;
  // The one list in the sample is the list field's candidate, read by its first key after the id.
  await expect(review.getByTestId('cue-connect-pick-f0')).toHaveValue(`external.${id}.panel`);
  await expect(review.getByTestId('cue-connect-column-f0-0')).toHaveValue('name');
  await expect(preview(page).locator('#f0')).toHaveText('Aino\nEero');
  expect(await clipped(review)).toEqual([]);
  await review.getByTestId('cue-connect-column-f0-0').selectOption('seat');
  await expect(preview(page).locator('#f0')).toHaveText('1\n2');
  await review.getByTestId('cue-connect-confirm').click();
  await expect(review).toBeHidden();
  const { sources, bindings } = await stored(page, showId);
  expect(bindings['Index Strip']).toEqual({ f0: `external.${id}.panel` });
  expect(sources[0].config.lists).toEqual({ panel: 'lines' });
  expect((sources[0].config.mapping as { outputs: Record<string, unknown> }).outputs.panel).toEqual({ from: 'panel', id: 'id', columns: [{ from: 'seat' }] });

  // Once the source has written the field, a changed column reaches air with the provider's next
  // change, never at once and never from the sample: the review says so beside the field.
  await page.evaluate(({ sid, src, key }) => {
    const store = JSON.parse(localStorage.getItem(key) ?? '{}');
    store[sid] = { external: { [src]: { panel: '1\n2' } } };
    localStorage.setItem(key, JSON.stringify(store));
  }, { sid: showId, src: id, key: PRODUCTION_DATA_KEY });
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('cue-list').locator('.pd-cue').nth(1).locator('.pd-cue-label').click();
  await expect(page.getByTestId('cue-bound-f0').locator('textarea')).toHaveValue('1\n2');
  review = await reuseConnector(page);
  await expect(review.getByTestId('cue-connect-column-f0-0')).toHaveValue('seat');
  await expect(review.getByTestId('cue-connect-next-change-f0')).toHaveCount(0);
  await review.getByTestId('cue-connect-column-f0-0').selectOption('name');
  await expect(review.getByTestId('cue-connect-next-change-f0')).toHaveText(' · on air at the provider’s next change');
  await review.getByTestId('cue-connect-cancel').click();

  // ── A saved mapping this build cannot read (#2916): the ticker's list output is malformed, written
  // past the review through the write door, which checks the recipe's envelope only. ──
  const seeded = await page.evaluate(async ({ sid, src }) => {
    const { connectConnectorSource, loadShows } = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const source = loadShows().find((s) => s.id === sid)!.sources!.find((s) => s.id === src)!;
    const config = source.config as { mapping: { outputs: Record<string, unknown> } };
    const mapping = { ...config.mapping, outputs: { ...config.mapping.outputs, panel: { from: 'panel', id: 'id', columns: [{ from: 'seat', format: { kind: 'number' } }] } } };
    const error = connectConnectorSource(sid, { ...source, config: { ...config, mapping } } as never, [], JSON.stringify(source.config)).error;
    return { error, committed: await commitDurableWrites() };
  }, { sid: showId, src: id });
  expect(seeded).toEqual({ error: null, committed: null });
  const unreadable = await stored(page, showId);
  // Hairline's review: a save is refused, naming the graphic a replace would change.
  await page.getByTestId('cue-list').locator('.pd-cue').nth(0).locator('.pd-cue-label').click();
  review = await reuseConnector(page);
  await expect(review.getByTestId('cue-connect-replace')).toHaveCount(0);
  await review.getByTestId('cue-connect-confirm').click();
  await expect(review.getByTestId('cue-connect-save-error')).toContainText('saved mapping cannot be read here');
  await expect(review.getByTestId('cue-connect-save-error')).toContainText('Replacing it changes how Index Strip reads this connector.');
  await expect(review.getByTestId('cue-connect-replace')).toHaveText('Replace the saved mapping');
  await review.getByTestId('cue-connect-confirm').scrollIntoViewIfNeeded();
  await testInfo.attach('replace-unreadable-mapping', { body: await review.screenshot(), contentType: 'image/png' });
  expect(await stored(page, showId)).toEqual(unreadable);
  // The explicit replace: Hairline's outputs kept, the ticker's list from its record key and first column.
  await review.getByTestId('cue-connect-replace').click();
  await expect(review).toBeHidden();
  const replaced = await stored(page, showId);
  const outputs = (replaced.sources[0].config.mapping as { outputs: Record<string, unknown> }).outputs;
  expect(outputs.panel).toEqual({ from: 'panel', id: 'id', columns: [{ from: 'name' }] });
  const kept = (unreadable.sources[0].config.mapping as { outputs: Record<string, unknown> }).outputs;
  for (const leaf of Object.keys(kept).filter((l) => l !== 'panel')) expect(outputs[leaf]).toEqual(kept[leaf]);
  expect(replaced.bindings).toEqual(unreadable.bindings);
  expect(replaced.sources[0].config.lists).toEqual({ panel: 'lines' });
});

test('a source only its agent can read is registered with no sample, waits for its agent, and is removed while nothing follows it', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  let asked = 0;
  await page.context().route(/\/api\/data\/feed\?as=json/, async (route) => {
    asked += 1;
    await route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'the address needs a credential', fix: 'Its agent reads it: register it, start its agent, then read it again.' }) });
  });
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const showId = await openProductionWithCurrent(page, 'Agent Night');
  let review = await openReview(page);
  // An address behind a credential: the hosted read is refused, and registering it is offered.
  await review.getByTestId('cue-connect-link').fill(ENDPOINT);
  await review.getByTestId('cue-connect-read').click();
  await expect(review.getByTestId('cue-connect-error')).toContainText('needs a credential');
  await expect(review.getByTestId('cue-connect-agent')).toBeVisible();
  // One on this network, on its own port: offered without asking the hosted fetcher.
  await review.getByTestId('cue-connect-link').fill('https://127.0.0.1:8443/results');
  await expect(review.getByTestId('cue-connect-agent')).toHaveCount(0);
  await review.getByTestId('cue-connect-go').click();
  await expect(review.getByTestId('cue-connect-agent')).toBeVisible();
  expect(asked).toBe(1);
  await review.getByTestId('cue-connect-agent-label').fill('Results');
  await review.getByTestId('cue-connect-agent-id').fill('my results');
  await review.getByTestId('cue-connect-register').click();
  await expect(review.getByTestId('cue-connect-save-error')).toContainText('The source id takes letters');
  expect((await stored(page, showId)).sources).toEqual([]);
  await review.getByTestId('cue-connect-agent-id').fill('results');
  await testInfo.attach('register-agent-source', { body: await review.screenshot(), contentType: 'image/png' });
  await review.getByTestId('cue-connect-register').click();
  await expect(review.getByTestId('cue-connect-registered')).toContainText('sourceId results and configRevision 1');
  // Only the next step is offered: reading it, or removing it.
  await expect(review.getByTestId('cue-connect-other')).toHaveCount(0);
  const registered = { id: 'results', kind: 'external', label: 'Results', config: { v: 1, configRevision: 1, endpoint: 'https://127.0.0.1:8443/results' }, registered: true };
  expect((await stored(page, showId)).sources).toEqual([registered]);
  await testInfo.attach('registered-agent-source', { body: await review.screenshot(), contentType: 'image/png' });
  // Unpublished and with no agent, the read says what is missing.
  await review.getByTestId('cue-connect-read-agent').click();
  await expect(review.getByTestId('cue-connect-error')).toContainText('Publish this production and start its agent');

  // It is there after a reload, though no field follows it.
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  await awaitDurableReady(page);
  review = await openReview(page);
  await review.getByTestId('cue-connect-reuse').selectOption({ label: 'Connector: Results' });
  await expect(review.getByTestId('cue-connect-error')).toBeVisible();
  await expect(review.getByTestId('cue-connect-unregister')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(review).toBeHidden();
  // Its data read, it can still be removed: a public address stands in for an agent that answers.
  await page.evaluate(async (sid) => {
    const { connectConnectorSource, loadShows } = await __noacgImport('/src/model/shows.ts');
    const source = loadShows().find((s) => s.id === sid)!.sources![0];
    connectConnectorSource(sid, { ...source, config: { v: 1, configRevision: 1, endpoint: 'https://results.example/live/guests' } } as never, [], JSON.stringify(source.config));
  }, showId);
  await settleDurableWrites(page);
  await stubSample(page, GUESTS('Aino Virtanen', 'Mayor of Espoo'));
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  await awaitDurableReady(page);
  review = await reuseConnector(page, 'Connector: Results');
  await review.getByTestId('cue-connect-unregister').click();
  await expect(review).toBeHidden();
  expect((await stored(page, showId)).sources).toEqual([]);
});

test('with the OBS scenes switch on, NoaCG reads a public JSON address at its interval: one snapshot, checked and changed, Pause and Resume, a failure writes nothing', async ({ page }) => {
  test.setTimeout(120_000);
  await stubSample(page, GUESTS('Aino Virtanen', 'Mayor of Espoo'));
  const json = { status: 200, body: { ok: true, payload: GUESTS('Aino Virtanen', 'Mayor of Espoo') } as unknown, asked: [] as string[] };
  await page.context().route(/\/api\/data\/json\?/, async (route) => {
    json.asked.push(new URL(route.request().url()).searchParams.get('url') ?? '');
    await route.fulfill({ status: json.status, contentType: 'application/json', body: JSON.stringify(json.body) });
  });
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const showId = await openProductionWithCurrent(page, 'Score Night');
  await page.evaluate(async (id) => {
    const { setShowObsScenes } = await __noacgImport('/src/model/shows.ts');
    setShowObsScenes(id, true);
    await new Promise((r) => setTimeout(r));
  }, showId);
  await settleDurableWrites(page);

  const review = await readAddress(page);
  const option = review.getByTestId('cue-connect-read-by-noacg');
  await expect(option).toBeVisible();
  await expect(review.getByTestId('cue-connect-read-on')).toBeChecked();
  await expect(review.getByTestId('cue-connect-read-every')).toHaveValue('30');
  await review.getByTestId('cue-connect-read-every').fill('10');
  await review.getByTestId('cue-connect-pick-f1').selectOption({ label: 'position' });
  await review.getByTestId('cue-connect-label').fill('Guests');
  expect(json.asked, 'nothing is read before Connect').toEqual([]);
  await review.getByTestId('cue-connect-confirm').click();
  await expect(review).toBeHidden();

  const saved = await stored(page, showId);
  const id = saved.sources[0].id;
  expect(saved.sources[0].config).toMatchObject({ v: 1, configRevision: 1, endpoint: ENDPOINT, read: { everyMs: 10_000 } });
  // The page reads it through NoaCG's route, and both connected fields follow in one read.
  await expect.poll(() => json.asked.length).toBeGreaterThan(0);
  expect(json.asked[0]).toBe(ENDPOINT);
  await expect(page.getByTestId('cue-bound-f0').locator('input')).toHaveValue('Aino Virtanen');
  await expect(page.getByTestId('cue-bound-f1').locator('input')).toHaveValue('Mayor of Espoo');

  // The data indicator lists it, with checked and changed apart.
  await page.getByTestId('data-indicator').click();
  const line = page.getByTestId(`source-line-${id}`);
  await expect(line).toContainText(/JSON: Guests · checked \d+ s ago · changed \d+ s ago/);
  await expect(line).toHaveAttribute('title', /Read by this page, every 10 s/);

  // Paused: nothing is read, whatever the address says now; Resume reads at once.
  await line.getByTestId('source-pause').click();
  await expect(line).toHaveAttribute('data-state', 'paused');
  const asked = json.asked.length;
  json.body = { ok: true, payload: GUESTS('Eero Laine', 'Mayor of Espoo') };
  await page.waitForTimeout(11_000);
  expect(json.asked.length, 'no read while paused').toBe(asked);
  await expect(page.getByTestId('cue-bound-f0').locator('input')).toHaveValue('Aino Virtanen');
  await line.getByTestId('source-pause').click();
  await expect(page.getByTestId('cue-bound-f0').locator('input')).toHaveValue('Eero Laine');
  await expect(line).toContainText(/changed \d+ s ago/);

  // A failed read writes nothing: the values hold and the line says why.
  json.status = 502;
  json.body = { ok: false, error: 'the address did not answer JSON', fix: 'Check the address answers JSON.', failingSince: null };
  await expect(line).toContainText('the address did not answer JSON', { timeout: 15_000 });
  await expect(page.getByTestId('cue-bound-f0').locator('input')).toHaveValue('Eero Laine');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

/** A synthetic bracket, its rows keyed by row number: invented fields, players and ids. */
const BRACKET = (bInM2: string) => ({
  data: {
    rows: {
      1: { key: 'm1', rnd: 'qf', rndName: 'Quarter-finals', home: { who: 'Aster', pts: 3 }, away: { who: 'Birch', pts: 1 } },
      2: { key: 'm2', rnd: 'qf', rndName: 'Quarter-finals', home: { who: 'Cedar', pts: 2 }, away: { who: bInM2, pts: null } },
    },
  },
});

test('a bracket read by NoaCG: the field mapping is the source’s setting, the current match follows the operator’s pick, holds when its players change, and moves only on another pick', async ({ page }) => {
  test.setTimeout(120_000);
  await stubSample(page, BRACKET('Dahl'));
  const json = { body: { ok: true, payload: BRACKET('Dahl') } as unknown };
  await page.context().route(/\/api\/data\/json\?/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(json.body) });
  });
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const showId = await openProductionWithCurrent(page, 'Bracket Night');
  await page.evaluate(async (id) => {
    const { setShowObsScenes } = await __noacgImport('/src/model/shows.ts');
    setShowObsScenes(id, true);
    await new Promise((r) => setTimeout(r));
  }, showId);
  await settleDurableWrites(page);

  const review = await readAddress(page);
  await review.getByTestId('cue-connect-read-every').fill('10');
  await review.getByTestId('cue-connect-bracket-on').check();
  await expect(review.getByTestId('cue-connect-bracket-rows')).toHaveValue('data.rows');
  await expect(review.getByTestId('cue-connect-bracket-problem')).toContainText('both players’ names must be mapped');
  for (const [key, field] of [['match', 'key'], ['round', 'rnd'], ['roundName', 'rndName'], ['aName', 'home.who'], ['aScore', 'home.pts'], ['bName', 'away.who'], ['bScore', 'away.pts']]) {
    await review.getByTestId(`cue-connect-bracket-${key}`).selectOption(field);
  }
  await expect(review.getByTestId('cue-connect-bracket-problem')).toBeHidden();
  // The fields connect to the adapter's shape: the current match's two players.
  for (const [fieldId, leaf] of [['f0', '.current.a.name'], ['f1', '.current.b.name']]) {
    const pick = review.getByTestId(`cue-connect-pick-${fieldId}`);
    const value = await pick.locator('option').evaluateAll((os, end) => (os as HTMLOptionElement[]).map((o) => o.value).find((v) => v.endsWith(end)), leaf);
    await pick.selectOption(value!);
  }
  await review.getByTestId('cue-connect-label').fill('Bracket');
  await review.getByTestId('cue-connect-confirm').click();
  await expect(review).toBeHidden();
  const saved = await stored(page, showId);
  const id = saved.sources[0].id;
  expect(saved.sources[0].config).toMatchObject({
    read: { everyMs: 10_000 },
    adapter: { v: 1, name: 'bracket', rows: 'data.rows', fields: { match: 'key', aName: 'home.who', bName: 'away.who', aScore: 'home.pts' } },
  });

  // The operator picks the current match on the source's line; a read never picks it.
  await page.getByTestId('data-indicator').click();
  const line = page.getByTestId(`source-line-${id}`);
  const picker = line.getByTestId('source-current-match');
  await expect(picker.locator('option')).toHaveText(['Current match: none', 'Quarter-finals: Aster v Birch', 'Quarter-finals: Cedar v Dahl']);
  await expect(picker).toHaveValue('');
  await picker.selectOption('m2');
  await expect(page.getByTestId('cue-bound-f0').locator('input')).toHaveValue('Cedar');
  await expect(page.getByTestId('cue-bound-f1').locator('input')).toHaveValue('Dahl');

  // Its players change: it holds its last values, held, and the line says so.
  json.body = { ok: true, payload: BRACKET('Elm') };
  await expect(line).toContainText('the current match is held: match m2 now has other players', { timeout: 15_000 });
  await expect(page.getByTestId('cue-bound-f1').locator('input')).toHaveValue('Dahl');
  await expect(picker).toHaveValue('m2');

  // Only another pick moves it.
  await picker.selectOption('m1');
  await expect(page.getByTestId('cue-bound-f0').locator('input')).toHaveValue('Aster');
  await expect(page.getByTestId('cue-bound-f1').locator('input')).toHaveValue('Birch');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

/** Side rows nested under a list of brackets, with a roster beside them: all invented. */
const NESTED_FEED = {
  cups: [
    { grid: { 1: { 1: [{ pair: 'x1', step: 'r1', who: 'Aster', pts: 2 }, { pair: 'x1', step: 'r1', who: 'Birch', pts: 1 }] } } },
    { grid: { 1: { 1: { 1: { pair: 'y1', step: 'r1', who: 'Cedar', pts: 0 }, 2: { pair: 'y1', step: 'r1', who: 'Dahl', pts: 3 } } } } },
  ],
  roster: { a: { handle: 'aster', rank: 1 }, b: { handle: 'Birch', rank: 8 }, c: { handle: 'Cedar', rank: 4 }, d: { handle: 'Dahl', rank: 5 } },
};

test('a bracket whose rows are sides, nested under a list: found through *, the bracket by its place, seeds from a players list', async ({ page }) => {
  test.setTimeout(90_000);
  await stubSample(page, NESTED_FEED);
  await page.context().route(/\/api\/data\/json\?/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, payload: NESTED_FEED }) }));
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const showId = await openProductionWithCurrent(page, 'Nested Night');
  await page.evaluate(async (id) => {
    const { setShowObsScenes } = await __noacgImport('/src/model/shows.ts');
    setShowObsScenes(id, true);
    await new Promise((r) => setTimeout(r));
  }, showId);
  await settleDurableWrites(page);

  const review = await readAddress(page);
  await review.getByTestId('cue-connect-read-every').fill('10');
  await review.getByTestId('cue-connect-bracket-on').check();
  await review.getByTestId('cue-connect-bracket-rows').selectOption('cups.*.grid.*.*');
  await review.getByTestId('cue-connect-bracket-rows-are').selectOption('sides');
  await review.getByTestId('cue-connect-bracket-level').selectOption({ label: 'Its place in cups.*' });
  await expect(review.getByTestId('cue-connect-bracket-bracket')).toHaveCount(0);
  for (const [key, field] of [['match', 'pair'], ['round', 'step'], ['name', 'who'], ['score', 'pts']]) {
    await review.getByTestId(`cue-connect-bracket-${key}`).selectOption(field);
  }
  await review.getByTestId('cue-connect-bracket-round-order').selectOption('descending');
  await review.getByTestId('cue-connect-bracket-players').selectOption('roster');
  await review.getByTestId('cue-connect-bracket-players-name').selectOption('handle');
  await review.getByTestId('cue-connect-bracket-players-seed').selectOption('rank');
  await expect(review.getByTestId('cue-connect-bracket-problem')).toBeHidden();
  // The second bracket's first match, by its place: side b's name and its seed from the roster.
  for (const [fieldId, leaf] of [['f0', '.brackets._1.stages._0.rounds._0.matches._0.b.name'], ['f1', '.brackets._1.stages._0.rounds._0.matches._0.b.seed']]) {
    const pick = review.getByTestId(`cue-connect-pick-${fieldId}`);
    const value = await pick.locator('option').evaluateAll((os, end) => (os as HTMLOptionElement[]).map((o) => o.value).find((v) => v.endsWith(end)), leaf);
    await pick.selectOption(value!);
  }
  await review.getByTestId('cue-connect-label').fill('Cups');
  await review.getByTestId('cue-connect-confirm').click();
  await expect(review).toBeHidden();
  const saved = await stored(page, showId);
  expect(saved.sources[0].config).toMatchObject({
    adapter: { v: 1, name: 'bracket', rows: 'cups.*.grid.*.*', rowsAre: 'sides', bracketLevel: 1, roundOrder: 'descending', fields: { match: 'pair', round: 'step', name: 'who', score: 'pts' }, players: { at: 'roster', fields: { name: 'handle', seed: 'rank' } } },
  });
  await expect(page.getByTestId('cue-bound-f0').locator('input')).toHaveValue('Dahl');
  await expect(page.getByTestId('cue-bound-f1').locator('input')).toHaveValue('5');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test.describe('in a Finnish browser in Helsinki', () => {
  test.use({ locale: 'fi-FI', timezoneId: 'Europe/Helsinki' });

  test('a number takes the format picked, a raw time starts readable, a saved format stays, and a countdown keeps its raw time', async ({ page }) => {
    test.setTimeout(120_000);
    const count = { votes: 225000, counted: '2026-12-23T18:14:00Z', opens: '2026-12-24T08:00:00Z', programme: [{ id: 1, start: '2026-12-23T18:14:00Z', title: 'News' }, { id: 2, start: '2026-12-23T19:00:00Z', title: 'Weather' }] };
    await stubSample(page, count);
    await page.context().route(/\/api\/data\/json\?/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, payload: count }) }));
    await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
    const showId = await openProductionWithCurrent(page, 'Count Night');
    await addCatalogGraphic(page, showId, 'Countdown to Start');
    await addCatalogGraphic(page, showId, 'Schedule Board');
    await page.evaluate(async (id) => {
      const { setShowObsScenes } = await __noacgImport('/src/model/shows.ts');
      setShowObsScenes(id, true);
      await new Promise((r) => setTimeout(r));
    }, showId);
    await settleDurableWrites(page);
    const cues = page.getByTestId('cue-list').locator('.pd-cue');
    await expect(cues).toHaveCount(3);
    await cues.nth(0).locator('.pd-cue-label').click();
    const preview = page.frameLocator('iframe[title="Cue preview"]');
    const outputs = async () => ((await stored(page, showId)).sources[0].config.mapping as { outputs: Record<string, unknown> }).outputs;

    // ── The number as sent until a pick; the raw time readable at once, both on PREVIEW. ──
    let review = await readAddress(page);
    await review.getByTestId('cue-connect-read-every').fill('10');
    await review.getByTestId('cue-connect-label').fill('Count');
    await review.getByTestId('cue-connect-pick-f0').selectOption({ label: 'votes' });
    await review.getByTestId('cue-connect-pick-f1').selectOption({ label: 'counted' });
    const number = review.getByTestId('cue-connect-format-f0');
    await expect(number.locator('option:checked')).toHaveText('As sent');
    await expect(preview.locator('#f0')).toHaveText('225000');
    await expect(number.locator('option')).toHaveText(['As sent', '225 000', '225,000', '225.000']);
    await number.selectOption({ index: 1 });
    await expect(review.getByTestId('cue-connect-decimals-f0')).toHaveValue('0');
    await expect(preview.locator('#f0')).toHaveText('225 000');
    await expect(review.getByTestId('cue-connect-format-f1').locator('option:checked')).toHaveText('20:14');
    await expect(review.getByTestId('cue-connect-zone-f1')).toHaveValue('Europe/Helsinki');
    await expect(preview.locator('#f1')).toHaveText('20:14');
    // Another way and another zone are picks; the zone stays when the way changes.
    await review.getByTestId('cue-connect-zone-f1').selectOption('Europe/London');
    await expect(preview.locator('#f1')).toHaveText('18:14');
    await review.getByTestId('cue-connect-format-f1').selectOption({ label: '18.14' });
    await expect(preview.locator('#f1')).toHaveText('18.14');
    await review.getByTestId('cue-connect-format-f1').selectOption({ label: '6:14 PM' });
    await expect(preview.locator('#f1')).toHaveText('6:14 PM');
    await review.getByTestId('cue-connect-zone-f1').selectOption('Europe/Helsinki');
    await expect(preview.locator('#f1')).toHaveText('8:14 PM');
    await review.getByTestId('cue-connect-format-f1').selectOption({ label: '20:14' });
    expect(await clipped(review)).toEqual([]);
    await review.getByTestId('cue-connect-confirm').click();
    await expect(review).toBeHidden();
    const time = { from: 'counted', format: { kind: 'date', locale: 'en-GB', timeZone: 'Europe/Helsinki', show: 'time' } };
    const saved = { votes: { from: 'votes', format: { kind: 'number', locale: 'fi-FI', decimals: 0 } }, counted: time };
    expect(await outputs()).toEqual(saved);
    await expect(page.getByTestId('cue-bound-f0').locator('input')).toHaveValue(/^225\s000$/);
    await expect(page.getByTestId('cue-bound-f1').locator('input')).toHaveValue('20:14');

    // ── Saved unchanged, the recipe stays; a changed format airs at the next read. ──
    review = await reuseConnector(page, 'JSON: Count');
    await expect(review.getByTestId('cue-connect-format-f0').locator('option:checked')).toHaveText('225 000');
    await expect(review.getByTestId('cue-connect-next-change-f0')).toHaveCount(0);
    await review.getByTestId('cue-connect-confirm').click();
    await expect(review).toBeHidden();
    expect(await outputs()).toEqual(saved);
    review = await reuseConnector(page, 'JSON: Count');
    await review.getByTestId('cue-connect-format-f0').selectOption({ label: '225,000' });
    await expect(review.getByTestId('cue-connect-next-change-f0')).toContainText('on air at the next read');
    await review.getByTestId('cue-connect-confirm').click();
    await expect(page.getByTestId('cue-bound-f0').locator('input')).toHaveValue('225,000', { timeout: 15_000 });

    // ── The countdown's Start time: never a value with a format, and a raw time as sent. ──
    await cues.nth(1).locator('.pd-cue-label').click();
    review = await reuseConnector(page, 'JSON: Count');
    const start = review.getByRole('row').filter({ hasText: 'Start time' });
    const field = (await start.getAttribute('data-testid'))!.replace('cue-connect-row-', '');
    await start.getByTestId(`cue-connect-pick-${field}`).selectOption({ label: 'counted' });
    await expect(review.getByTestId(`cue-connect-as-sent-${field}`)).toBeVisible();
    // Neither PREVIEW nor Copy values once, which takes what PREVIEW shows, gives it the formatted text.
    await expect(preview.locator(`#${field}`)).not.toHaveText('20:14');
    await review.getByTestId('cue-connect-confirm').click();
    await expect(review.getByTestId('cue-connect-save-error').first()).toContainText('needs the value as sent');
    await start.getByTestId(`cue-connect-pick-${field}`).selectOption({ label: 'opens' });
    await expect(start).toContainText('2026-12-24T08:00:00Z');
    await expect(review.getByTestId(`cue-connect-format-${field}`)).toHaveCount(0);
    await review.getByTestId('cue-connect-confirm').click();
    await expect(review).toBeHidden();
    expect((await outputs()).opens).toEqual({ from: 'opens' });

    // ── A list's column: the raw time readable at once, another way a pick, the other column as sent. ──
    await cues.nth(2).locator('.pd-cue-label').click();
    review = await reuseConnector(page, 'JSON: Count');
    const rows = (await review.locator('[data-testid^="cue-connect-columns-"]').getAttribute('data-testid'))!.replace('cue-connect-columns-', '');
    await expect(review.getByTestId(`cue-connect-column-${rows}-0`)).toHaveValue('start');
    await expect(review.getByTestId(`cue-connect-format-${rows}-0`).locator('option:checked')).toHaveText('20:14');
    await expect(review.getByTestId(`cue-connect-format-${rows}-1`)).toHaveCount(0);
    await expect(preview.locator(`#${rows}`)).toHaveText('20:14 | News\n21:00 | Weather');
    await review.getByTestId(`cue-connect-format-${rows}-0`).selectOption({ label: '8:14 PM' });
    await expect(preview.locator(`#${rows}`)).toHaveText('8:14 PM | News\n9:00 PM | Weather');
    expect(await clipped(review)).toEqual([]);
    await review.getByTestId('cue-connect-confirm').click();
    await expect(review).toBeHidden();
    const programme = { from: 'programme', id: 'id', columns: [{ from: 'start', format: { kind: 'date', locale: 'en-US', timeZone: 'Europe/Helsinki', show: 'time', hours: 12 } }, { from: 'title' }] };
    expect((await outputs()).programme).toEqual(programme);
    // Opened and saved unchanged, the list reads as it did.
    review = await reuseConnector(page, 'JSON: Count');
    await expect(review.getByTestId(`cue-connect-format-${rows}-0`).locator('option:checked')).toHaveText('8:14 PM');
    await review.getByTestId('cue-connect-confirm').click();
    await expect(review).toBeHidden();
    expect((await outputs()).programme).toEqual(programme);
    expect((await outputs()).opens).toEqual({ from: 'opens' });
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });
});
