// THE OUTPUT'S CHECK-IN (migration 0140, src/output/checkin.ts): each open output page is one row
// in control_output_sessions, with the program rendering it and what that program says. Only the
// real stack can show it: the rows are written by control_output_checkin and read with the admin
// key, and the page that sends them is the real output page on the real log.
// covers: src/output/checkin.ts, src/output/main.ts

import { createClient } from '@supabase/supabase-js';
import { publishProduction } from '../_publish';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { haveCreds, signIn, wipeMyGraphics, unpublishForCleanup, SERVICE_ROLE_KEY, SUPABASE_URL } from './_helpers';
import { installDoor } from '../_door';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

test.skip(!haveCreds || !SERVICE_ROLE_KEY, 'E2E_EMAIL / E2E_PASSWORD / SUPABASE_SERVICE_ROLE_KEY unset — configured-mode spec');

const OBS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.6533.120 Safari/537.36 OBS/31.0.2';

/** An output page in a browser source of its own: OBS's user agent and obs-browser's object. */
async function obsSource(browser: Browser, url: string, answers: boolean): Promise<Page> {
  const context = await browser.newContext({ userAgent: OBS_UA });
  await context.addInitScript((answersStatus) => {
    (window as unknown as { obsstudio: object }).obsstudio = {
      pluginVersion: '2.24.0',
      // The second source is an OBS that takes the question and never calls back.
      getStatus: (answer: (status: object) => void) => {
        const streaming = sessionStorage.getItem('test-obs-stream-stopped') === null;
        if (answersStatus) answer({ streaming, recording: false, recordingPaused: false, replaybuffer: false, virtualcam: false });
      },
    };
    document.addEventListener('DOMContentLoaded', () => {
      window.dispatchEvent(new CustomEvent('obsSourceActiveChanged', { detail: { active: true } }));
    });
  }, answers);
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

test('each open output is its own session, an OBS that never answers still airs, and a server without the call gets the old heartbeat', async ({ page, context, browser }) => {
  test.setTimeout(240_000);
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  await signIn(page);
  await page.keyboard.press('Escape');
  // A prior failed run can leave its published production behind (output-cold-boot.spec.ts).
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
  await bootstrapGraphic(page, { name: 'House Scorebug' });

  const showName = `Check In ${Date.now()}`;
  await openProductionWithCurrent(page, showName);
  await publishProduction(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  const links = page.getByTestId('production-status-panel');
  await expect(links).toBeVisible();
  await page.getByTestId('production-status').click();
  await expect(links).toBeHidden();

  const outputSlug = await page.evaluate(async (name) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find((s) => s.name === name)?.outputSlug ?? null;
  }, showName);
  expect(outputSlug).toBeTruthy();
  const url = `/output?production=${encodeURIComponent(outputSlug!)}`;
  const { data: show } = await admin.from('control_shows').select('id').eq('output_slug', outputSlug!).single();
  expect(show?.id).toBeTruthy();
  const sessions = async () => {
    const { data, error } = await admin
      .from('control_output_sessions')
      .select('program, program_version, obs_streaming, obs_recording, source_active, page_visible')
      .eq('show_id', show!.id);
    if (error) throw new Error(error.message);
    return data ?? [];
  };

  // ── Three outputs on one production: a browser tab, an OBS source, and an OBS that never answers. ──
  const tab = await context.newPage();
  await tab.goto(url);
  const obs = await obsSource(browser, url, true);
  const silent = await obsSource(browser, url, false);

  await expect.poll(sessions, { timeout: 30_000 }).toHaveLength(3);
  const rows = await sessions();
  const browserRow = rows.find((r) => r.program === 'browser')!;
  const obsRow = rows.find((r) => r.program === 'obs' && r.obs_streaming !== null);
  const silentRow = rows.find((r) => r.program === 'obs' && r.obs_streaming === null);
  expect(browserRow).toMatchObject({ program: 'browser', obs_streaming: null, obs_recording: null, source_active: null });
  expect(browserRow.program_version).toMatch(/Chrome \d+$/);
  expect(obsRow).toEqual({ program: 'obs', program_version: '31.0.2', obs_streaming: true, obs_recording: false, source_active: true, page_visible: true });
  // The OBS that never answers is still a session, with what it did not say left unknown.
  expect(silentRow).toMatchObject({ program: 'obs', program_version: '31.0.2', obs_streaming: null, obs_recording: null, source_active: true });

  // ── …and it still airs: the picture never waits on OBS. ──
  await page.getByTestId('verb-take').click();
  await expect
    .poll(
      async () => silent.frameLocator('iframe').locator('.scoreboard').evaluate((el) => Number(getComputedStyle(el).opacity)),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0.9);

  // ── The stream stops and the source is refreshed: the same session says so, and no fourth row. ──
  await obs.evaluate(() => sessionStorage.setItem('test-obs-stream-stopped', '1'));
  await obs.reload();
  await expect
    .poll(async () => (await sessions()).filter((r) => r.program === 'obs').map((r) => r.obs_streaming).sort(), { timeout: 30_000 })
    .toEqual([false, null]);
  expect(await sessions()).toHaveLength(3);

  // ── A server without the new function: the page sends the old heartbeat instead. ──
  const { error: cleared } = await admin.from('control_shows').update({ output_seen_at: null }).eq('id', show!.id);
  expect(cleared).toBeNull();
  const old = await context.newPage();
  await old.route('**/rest/v1/rpc/control_output_checkin', (route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ code: 'PGRST202', details: null, hint: null, message: 'Could not find the function public.control_output_checkin in the schema cache' }),
    }));
  const heartbeat = old.waitForResponse((r) => r.url().includes('/rest/v1/rpc/control_output_seen'), { timeout: 30_000 });
  await old.goto(url);
  expect((await heartbeat).ok()).toBe(true);
  await expect
    .poll(async () => (await admin.from('control_shows').select('output_seen_at').eq('id', show!.id).single()).data?.output_seen_at ?? null, { timeout: 10_000 })
    .not.toBeNull();
  expect(await sessions()).toHaveLength(3);

  // Out, unpublish, and leave the throwaway account clean.
  await page.getByTestId('verb-out').click();
  await unpublishForCleanup(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'false', { timeout: 20_000 });
  await page.evaluate(async () => {
    const { loadShows, deleteShow } = await __noacgImport('/src/model/shows.ts');
    for (const s of loadShows()) deleteShow(s.id);
  });
  await wipeMyGraphics(page);
  for (const p of [tab, old, obs, silent]) await p.close();
});
