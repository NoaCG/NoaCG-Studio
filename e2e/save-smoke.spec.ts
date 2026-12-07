// covers: src/model/project.ts, src/store/saveActions.ts, src/components/save/SaveDialogs.tsx
// focus
// critical: edit-save-reopen
//
// THE SAVE SMOKE: two rows of the save-transaction matrix, kept small enough to run on every
// product change (#2036). Each is the row that caught a data-loss fault the critical journeys
// missed in cicd-improvement ci11 (docs/work-specs/cicd-improvement/evidence/phase-ci11-faults.json):
//   F2  a record id reserved before a first Save, honoured by another tab once the first minted it
//       (#1402): that tab's Save would overwrite the other's record. Full rows: save-transaction.spec.ts,
//       "reservation owner".
//   F3  a refused Save of a graphic with nothing unsaved, read as landed when the user leaves.
//       Full rows: save-transaction-leave.spec.ts, "in-flight leave".
// Each row is a copy of its matrix row with the same assertions. The matrix files are too long for
// the critical set (5.0 and 1.9 measured minutes), so they stay selected by their own headers.
import { test, expect, type Page } from '@playwright/test';
import { settleDurableWrites } from './_durable';
import { draw, open, source } from './_layerProperty';
import { acted, arm, body, errors, flush, leave, left, library, link, nothingAsks, prepare, release, releasable, saved, stayed } from './_saveMatrix';

// Copied from save-transaction.spec.ts: editing e2e/_saveMatrix.ts would plan all six matrix files.
const slotOf = (page: Page) => page.evaluate(async () => JSON.parse((await __noacgImport('/src/model/durableStore.ts')).durable.getItem('spx-gfx-project') ?? 'null'));
async function firstSaveNamed(page: Page, name: string) {
  await page.getByTestId('save-graphic').click(); await page.getByTestId('save-name').fill(name);
  await page.getByTestId('save-confirm').click(); await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await settleDurableWrites(page);
}

test('save smoke: reservation owner: tab; A first-saves the draft B has open; B edits and saves', async ({ page }) => {
  test.setTimeout(120_000);
  await open(page); await draw(page, .24); await flush(page); await settleDurableWrites(page);
  const b = await page.context().newPage();
  await b.goto(page.url()); await expect(b.getByTestId('editor-foundation')).toBeVisible({ timeout: 30_000 });
  // A edits after B opened, then first-saves.
  await draw(page, .52); await flush(page); await settleDurableWrites(page);
  await firstSaveNamed(page, 'Alpha');
  const alpha = (await library(page))[0];
  // B adopts A's record, then edits; its autosave lands.
  await expect.poll(async () => (await library(b)).length).toBe(1);
  await draw(b, .40); await flush(b); await settleDurableWrites(b);
  expect((await slotOf(b)).reservedGraphicId, 'B\'s slot write names the record A minted').not.toBe(alpha.id);
  expect(await link(b), 'B\'s draft is linked to a graphic it never saved').toMatchObject({ graphicId: null });
  const bSource = await source(b);
  // B's draft was never saved: its Save asks for a name and mints a record of its own.
  await firstSaveNamed(b, 'Beta');
  const all = await library(b);
  expect(all, 'Alpha and Beta').toHaveLength(2);
  expect(JSON.stringify(all.find(g => g.id === alpha.id)), 'Alpha byte-equal to what A saved').toBe(JSON.stringify(alpha));
  expect(body(all.find(g => g.id !== alpha.id)!.template), 'Beta holds B\'s source').toEqual(body(bSource));
});

test('save smoke: in-flight leave: topbar / L refused on a clean graphic, home, then retry', async ({ page }) => {
  test.setTimeout(120_000);
  const { before } = await prepare(page, 'topbar');
  await page.getByTestId('save-graphic').click(); await expect(page.getByTestId('save-status')).toHaveText('Saved');
  await settleDurableWrites(page);
  const requested = await source(page);
  await arm(page, 'L', 'late');
  await page.getByTestId('save-graphic').click();
  await releasable(page);
  await leave(page, 'home');
  const ask = page.getByTestId('confirm-switch');
  await expect(ask).toContainText('Saving');
  await release(page);
  await expect(ask.locator('.status-bad')).toBeVisible();
  await expect(ask, 'a refused save read as landed').not.toContainText('is saved');
  await expect(page.getByTestId('switch-save')).toHaveText('Save & continue');
  await stayed(page);
  expect(await errors(page)).toBe(0);
  await page.getByTestId('switch-save').click();
  await left(page, 'home');
  expect(await acted(page), 'the retry wrote the record again').toEqual(['late L']);
  const record = await saved(page, 'topbar', before);
  expect(body(record.template)).toEqual(body(requested));
  await nothingAsks(page, record.id);
});
