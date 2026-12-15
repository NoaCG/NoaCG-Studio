// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). The offline suite cannot walk what these paths change.
//
// WHICH ROAD A COMMAND TAKES, for the same reason. `matchClockWire.ts` decides whether a
// graphic's events may ride the broadcast (`eventsNeedServerTime`), and a clock's origin is
// read off the row's own server time - so the thing this file gets wrong can only be seen
// against a backend (e2e/configured/quiz-output.spec.ts, scorebug-output.spec.ts and
// playout-both-roads.spec.ts). The offline spec that covers it can judge the RULE and not
// the road.
// covers: src/control/matchClockWire.ts
// covers: src/components/home/CueActions.tsx
// covers: supabase/migrations/0150_host_page.sql, supabase/migrations/0151_host_view_newest_fields.sql, src/audience/hostView.ts, src/control/hostGraphics.ts

import { publishProduction } from '../_publish';
import { test, expect } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { haveCreds, signIn, wipeMyGraphics, unpublishForCleanup } from './_helpers';
import { installDoor } from '../_door';
import { openWorkspace } from '../_workspace';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

// THE PUBLISHED QUIZ PATH (docs/INTERACTIVE_PLAYOUT_PLAN.md Phase 3): the hidden-pick
// sequence driven from the production dashboard, rendered by the REAL /output page over the
// REAL hosted log — including the renderer reboot mid-sequence, which is the recovery story
// (data → snap → data) that only the live wire can prove. Screenshots land in
// test-results/signed-in/ like the other configured surfaces.

test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset — configured-mode spec');

test('a published quiz runs the sealed sequence on the real output renderer, and survives a renderer reboot mid-lock', async ({ page, context }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape'); // the wizard startNewProject left open — not this walk
  // A prior FAILED run can leave its published production behind, and the account SYNCS shows —
  // a stale record with an outputSlug then shadows this run's. Clean slate first.
  await page.evaluate(async () => {
    const { loadShows, deleteShow } = await __noacgImport('/src/model/shows.ts');
    const { unpublishControlShow } = await __noacgImport('/src/control/hostedControl.ts');
    for (const s of loadShows()) {
      if (s.hostedSlug || s.outputSlug) await unpublishControlShow(s.id).catch(() => {});
      deleteShow(s.id);
    }
    const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
    await syncNow();
  });
  await bootstrapGraphic(page, { name: 'Arena Quiz' });

  // A throwaway production, published for real.
  const showName = `Live Quiz ${Date.now()}`;
  await openProductionWithCurrent(page, showName);
  await publishProduction(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  // Publishing opens the links popover (the URLs are the point). Close it through its OWN
  // toggle: the shell has no backdrop element to click any more (a covering div ate the press
  // meant for whatever the operator clicked next — home/LibMenu), and Escape is a race here.
  // LibMenu registers the key handler when it OPENS, so a press landing in the gap between the
  // publish answering and the popover mounting is simply lost, and the popover then sits over
  // the page for the rest of the walk. That is what took scorebug-output red on 2026-08-25 —
  // ten seconds of `toBeHidden` watching a popover that had never seen the key. A toggle click
  // is a state flip and cannot miss.
  const links = page.getByTestId('production-status-panel');
  await expect(links).toBeVisible();
  await page.getByTestId('production-status').click();
  await expect(links).toBeHidden();

  const outputSlug = await page.evaluate(async (name) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find((s) => s.name === name)?.outputSlug ?? null;
  }, showName);
  expect(outputSlug).toBeTruthy();

  // The Host tab, opened once, lists the quiz board for the host page (host-page spec, phase 1).
  const host = await openWorkspace(page, 'host');
  await expect(host.getByTestId('host-graphics')).toContainText('Arena Quiz', { timeout: 20_000 });
  const slugs = await page.evaluate(async (name) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const s = loadShows().find((x) => x.name === name);
    return { presenter: s?.presenterSlug ?? null, join: s?.joinSlug ?? null };
  }, showName);
  expect(slugs.presenter).toBeTruthy();
  expect(slugs.join).toBeTruthy();
  const hostPage = await context.newPage();
  await hostPage.goto(`/join?pv=${encodeURIComponent(slugs.presenter!)}`);
  await expect(hostPage.locator('#join')).toContainText('Nothing on air for you yet.', { timeout: 20_000 });

  // The REAL renderer — the page a CasparCG/OBS browser source loads. debug=1 overlays the
  // renderer's own status readout, so a failure screenshot says what it applied.
  const output = await context.newPage();
  output.on('console', (m) => console.log('[output]', m.type(), m.text()));
  output.on('pageerror', (e) => console.log('[output pageerror]', e.message));
  await output.goto(`/output?production=${encodeURIComponent(outputSlug!)}&debug=1`);
  const graphic = output.frameLocator('iframe');

  const shotBoth = async (name: string) => {
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `test-results/signed-in/${name}-dashboard.png` });
    await output.screenshot({ path: `test-results/signed-in/${name}-output.png` });
  };

  // Take. The renderer follows the log and PLAYS the board — the opacity poll is the wire
  // proof (the default question text sits in the markup either way, and the state chip feeds
  // off the local monitor; neither would catch a dead wire).
  await page.getByTestId('verb-take').click();
  await expect
    .poll(
      async () => graphic.locator('.quiz').evaluate((el) => Number(getComputedStyle(el).opacity)),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0.9);
  await expect(page.getByTestId('machine-state-chip')).toHaveText('Question', { timeout: 20_000 });
  await shotBoth('quiz-live-1-question');

  // AC-3: the taken quiz item is on the host page with its correct answer, the letter the board
  // holds and that option's text; the public join read carries no host state and no answer.
  const correct = ((await graphic.locator('#f5').textContent()) ?? '').trim();
  expect(correct).toMatch(/^[A-D]$/);
  const option = ((await graphic.locator(`#f${'ABCD'.indexOf(correct) + 1}`).textContent()) ?? '').trim();
  await expect(hostPage.getByTestId('host-item')).toContainText('Red Planet', { timeout: 5_000 });
  await expect(hostPage.getByTestId('host-answer')).toHaveText(`Answer: ${correct} · ${option}`);
  const joinRead = await page.evaluate(async (join) => {
    const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
    const sb = await getSupabase();
    const { data, error } = await sb!.rpc('audience_join_by_slug', { p_join_slug: join, p_device: 'host-page-check' });
    return { error: error?.message ?? null, rows: Array.isArray(data) ? data.length : -1, text: JSON.stringify(data) };
  }, slugs.join);
  expect(joinRead.error).toBeNull();
  expect(joinRead.rows).toBe(1);
  const joinText = joinRead.text;
  expect(joinText).not.toContain('"host"');
  expect(joinText).not.toContain(option);
  expect(joinText).not.toContain('Red Planet');

  // The hidden pick: B as data (segmented under the editor's Advanced + live Update), sealed
  // without showing it.
  await page.getByTestId('cue-advanced-toggle').click();
  await page.getByTestId('cue-field-f6-opt-B').click();
  await page.getByTestId('verb-update').click();
  await expect(graphic.locator('#f6')).toHaveText('B', { timeout: 20_000 });
  await expect(graphic.locator('.quiz-option.quiz-sel')).toHaveCount(0);
  await page.getByTestId('cue-action-lock').click();
  await expect(page.getByTestId('machine-state-chip')).toHaveText('Locked, choice hidden', { timeout: 20_000 });
  await expect(graphic.locator('.quiz')).toHaveClass(/quiz-locked/, { timeout: 20_000 });
  await expect(graphic.locator('.quiz-option.quiz-sel')).toHaveCount(0);
  await shotBoth('quiz-live-2-sealed');

  // ── RENDERER REBOOT mid-sequence: reload /output. Boot recovery must rebuild the sealed
  // board — data, snap to the reported state, data again — with the lock showing and the
  // pick still hidden. This is the wire-level truth no local monitor can prove. ──
  await output.reload();
  await expect(graphic.locator('.quiz')).toHaveClass(/quiz-locked/, { timeout: 30_000 });
  await expect(graphic.locator('#f0')).toContainText('Red Planet');
  await expect(graphic.locator('.quiz-option.quiz-sel')).toHaveCount(0);
  await shotBoth('quiz-live-3-rebooted-still-sealed');

  // Reveal the choice, then the verdict, then the audience result.
  await page.getByTestId('cue-action-revealChoice').click();
  await expect(graphic.locator('.quiz-option').nth(1)).toHaveClass(/quiz-sel/, { timeout: 20_000 });
  await page.getByTestId('cue-action-judge').click();
  await expect(graphic.locator('.quiz-option').nth(1)).toHaveClass(/quiz-correct/, { timeout: 20_000 });
  await page.getByTestId('cue-field-f7').fill('12 | 61 | 18 | 9');
  await page.getByTestId('cue-action-audience').click();
  await expect(graphic.locator('.quiz-aud')).toHaveCount(4, { timeout: 20_000 });
  await expect(graphic.locator('.quiz-aud').nth(1)).toHaveText('61%');
  await shotBoth('quiz-live-4-audience-result');

  // Out, unpublish, and leave the throwaway account clean. Out takes it off the host page too.
  await page.getByTestId('verb-out').click();
  await expect(hostPage.getByTestId('host-item')).toHaveCount(0, { timeout: 5_000 });
  await hostPage.close();
  await host.close();
  await unpublishForCleanup(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'false', { timeout: 20_000 });
  await page.evaluate(async () => {
    const { loadShows, deleteShow } = await __noacgImport('/src/model/shows.ts');
    for (const s of loadShows()) deleteShow(s.id);
  });
  await wipeMyGraphics(page);
  await output.close();
});
