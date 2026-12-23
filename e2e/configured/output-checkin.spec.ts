// THE OUTPUT'S CHECK-IN (migration 0140, src/output/checkin.ts): each open output page is one row
// in control_output_sessions, with the program rendering it and what that program says. Only the
// real stack can show it: the rows are written by control_output_checkin and read with the admin
// key, and the page that sends them is the real output page on the real log.
// It also reads what is running on the production, by build (migration 0170): the outputs and the
// production page, which reports itself.
// covers: src/output/checkin.ts, src/output/main.ts, src/control/clientSeen.ts, src/control/clientSeenSend.ts, src/components/home/useClientReport.ts

import { createClient } from '@supabase/supabase-js';
import { publishProduction } from '../_publish';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { haveCreds, signIn, wipeMyGraphics, unpublishForCleanup, haveServiceKey, serviceRoleKey, SUPABASE_URL } from './_helpers';
import { installDoor } from '../_door';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

test.skip(!haveCreds || !haveServiceKey, 'E2E_EMAIL / E2E_PASSWORD / SUPABASE_SERVICE_ROLE_KEY unset — configured-mode spec');

const OBS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.6533.120 Safari/537.36 OBS/31.0.2';

/**
 * An output page in a browser source of its own: OBS's user agent and obs-browser's object. Like
 * OBS, it sends no event for the state the page loads in (docs/OBS_ON_A_REAL_HOST.md section 3).
 */
async function obsSource(browser: Browser, made: BrowserContext[], url: string, answers: boolean): Promise<Page> {
  const context = await browser.newContext({ userAgent: OBS_UA });
  made.push(context);
  await context.addInitScript((answersStatus) => {
    (window as unknown as { obsstudio: object }).obsstudio = {
      pluginVersion: '2.24.0',
      // The second source is an OBS that takes the question and never calls back.
      getStatus: (answer: (status: object) => void) => {
        const streaming = sessionStorage.getItem('test-obs-stream-stopped') === null;
        if (answersStatus) answer({ streaming, recording: false, recordingPaused: false, replaybuffer: false, virtualcam: false });
      },
    };
  }, answers);
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

test('each open output is its own session, an OBS that never answers still airs, and a server without the call gets the old heartbeat', async ({ page, context, browser }) => {
  test.setTimeout(240_000);
  const made: BrowserContext[] = [];
  try {
    await walk(page, context, browser, made);
  } finally {
    // A failed run must not leave sources beating against the stack under the next spec.
    for (const c of made) await c.close().catch(() => {});
  }
});

async function walk(page: Page, context: BrowserContext, browser: Browser, made: BrowserContext[]): Promise<void> {
  const admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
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
  const obs = await obsSource(browser, made, url, true);
  const silent = await obsSource(browser, made, url, false);

  await expect.poll(sessions, { timeout: 30_000 }).toHaveLength(3);
  const rows = await sessions();
  const browserRow = rows.find((r) => r.program === 'browser')!;
  const obsRow = rows.find((r) => r.program === 'obs' && r.obs_streaming !== null);
  const silentRow = rows.find((r) => r.program === 'obs' && r.obs_streaming === null);
  expect(browserRow).toMatchObject({ program: 'browser', obs_streaming: null, obs_recording: null, source_active: null });
  expect(browserRow.program_version).toMatch(/Chrome \d+$/);
  // OBS has said nothing about the source yet: shown is the document's own, on program is unknown.
  expect(obsRow).toEqual({ program: 'obs', program_version: '31.0.2', obs_streaming: true, obs_recording: false, source_active: null, page_visible: true });
  // The OBS that never answers is still a session, with what it did not say left unknown.
  expect(silentRow).toMatchObject({ program: 'obs', program_version: '31.0.2', obs_streaming: null, obs_recording: null });

  // ── …and it still airs: the picture never waits on OBS. ──
  await page.getByTestId('verb-take').click();
  await expect
    .poll(
      async () => silent.frameLocator('iframe').locator('.scoreboard').evaluate((el) => Number(getComputedStyle(el).opacity)),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0.9);

  // ── Program goes to another scene with this one on preview, the stream stops, and the source is
  // refreshed: the same session says all of it, with no event from OBS after the reload. ──
  await obs.evaluate(() => {
    window.dispatchEvent(new CustomEvent('obsSourceActiveChanged', { detail: { active: false } }));
    sessionStorage.setItem('test-obs-stream-stopped', '1');
  });
  await obs.reload();
  await expect
    .poll(async () => (await sessions()).find((r) => r.program === 'obs' && r.obs_streaming !== null), { timeout: 30_000 })
    .toMatchObject({ obs_streaming: false, source_active: false, page_visible: true });
  expect(await sessions()).toHaveLength(3);

  // ── What is running, by build (migration 0170): this production page and the three outputs. ──
  const running = async () => {
    const { data, error } = await admin.rpc('control_running_clients', { p_within: '1 hour' });
    if (error) throw new Error(error.message);
    return (data as { show_id: string; role: string; build: string; protocol: number | null }[]).filter((r) => r.show_id === show!.id);
  };
  await expect.poll(async () => (await running()).map((r) => r.role).sort(), { timeout: 30_000 }).toEqual(['output', 'output', 'output', 'production']);
  const mine = (await running()).find((r) => r.role === 'production')!;
  // The page has resolved the numbered log by the time it reports.
  expect(mine.build).toMatch(/^([0-9a-f]{7}|dev)$/);
  expect(mine.protocol).toBe(2);

  // ── A server without the new function: the page sends the old heartbeat instead. The other
  // outputs close first, so the stamp below can only be this page's. ──
  for (const p of [tab, obs, silent]) await p.close();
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
  const heartbeat = old.waitForResponse((r) => r.url().includes('/rest/v1/rpc/control_output_seen') && r.request().method() === 'POST', { timeout: 30_000 });
  await old.goto(url);
  const answered = await heartbeat;
  expect(answered.ok()).toBe(true);
  expect(answered.request().postDataJSON()).toEqual({ p_output_slug: outputSlug });
  await expect
    .poll(async () => (await admin.from('control_shows').select('output_seen_at').eq('id', show!.id).single()).data?.output_seen_at ?? null, { timeout: 10_000 })
    .not.toBeNull();
  expect(await sessions()).toHaveLength(3);
  // The old heartbeat leaves an output of unknown build on record.
  expect((await running()).filter((r) => r.role === 'output' && r.build === 'unknown')).toHaveLength(1);

  // Out, unpublish, and leave the throwaway account clean.
  await page.getByTestId('verb-out').click();
  await unpublishForCleanup(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'false', { timeout: 20_000 });
  await page.evaluate(async () => {
    const { loadShows, deleteShow } = await __noacgImport('/src/model/shows.ts');
    for (const s of loadShows()) deleteShow(s.id);
  });
  await wipeMyGraphics(page);
  await old.close();
}
