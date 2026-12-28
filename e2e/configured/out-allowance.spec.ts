// covers: supabase/migrations/0205_out_allowance.sql, src/control/allOut.ts
//
// ISSUE #4912: a production may write 50 command rows in 5 s, and an Out used to count toward the
// same 50 as the Takes before it, so All out right after a big folder left graphics on air for up to
// 7 s. Outs have an allowance of their own now (docs/work-specs/live-publishing/evidence/fix-4912.md).
//
// On a real production page, against the real database, because the limit is the database's. The rule
// itself, row by row, is the migration's own self-check.

import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { publishProduction } from '../_publish';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { clearPublishedShows, haveCreds, haveServiceKey, serviceRoleKey, signIn, SUPABASE_URL, unpublishForCleanup, wipeMyGraphics } from './_helpers';

test.skip(!haveCreds || !haveServiceKey, 'needs the test account and SUPABASE_SERVICE_ROLE_KEY');

const GRAPHICS = 12;

test('All out right after a folder of twelve graphics takes all of them off at once', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  await bootstrapGraphic(page, { name: 'Hairline' });
  const showId = await openProductionWithCurrent(page, `Big folder ${Date.now()}`);
  // Eleven more copies, each on a layer of its own, all in one All-together folder.
  await page.evaluate(async ({ id, count }) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const show = () => m.loadShows().find((s) => s.id === id)!;
    for (let n = 2; n <= count; n += 1) {
      const { error } = m.addGraphicToShow(id, { ...useTemplateStore.getState().template, name: `Strap ${n}` });
      if (error) throw new Error(error);
    }
    show().graphics.forEach((g, i) => m.setShowGraphicLayer(id, g.id, i + 1));
    const { folderId, error } = m.addFolderFromSelection(id, show().cues!.map((c) => c.id), 'Opening');
    if (!folderId) throw new Error(`folder not made: ${error}`);
    m.setFolderMode(id, folderId, 'together');
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
  }, { id: showId, count: GRAPHICS });
  await publishProduction(page);
  await page.keyboard.press('Escape');

  const admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
  const on = async () => {
    const { data } = await admin.from('control_heads').select('graphics').eq('show_id', showId).maybeSingle();
    return Object.values((data?.graphics ?? {}) as Record<string, { on?: boolean }>).filter((g) => g.on).length;
  };
  const list = page.getByTestId('cue-list');
  await list.locator('.pd-folder').first().click();
  await page.getByTestId('verb-take').click();
  await expect.poll(on, { timeout: 30_000, intervals: [100] }).toBe(GRAPHICS);
  await page.getByTestId('verb-out-all').click();
  await expect.poll(on, { timeout: 30_000, intervals: [100] }).toBe(0);

  // By the server's own clock: every graphic's Out was written within one moment. Held back by the
  // Takes, the last ones came more than three seconds after the first.
  const { data: outs } = await admin.from('control_events').select('graphic, created_at').eq('show_id', showId).eq('msg->>t', 'stop').order('seq');
  expect(new Set(outs!.map((r) => r.graphic)).size).toBe(GRAPHICS);
  const at = outs!.map((r) => Date.parse(r.created_at as string));
  expect(Math.max(...at) - Math.min(...at), 'from the first graphic off to the last').toBeLessThan(2_500);
  await expect(page.getByTestId('verb-out-all')).toHaveText('■ All out', { timeout: 10_000 });
  await expect(list.locator('.pd-tag.air')).toHaveCount(0);

  await unpublishForCleanup(page);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});
