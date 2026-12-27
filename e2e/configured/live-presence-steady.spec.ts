// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). The offline suite cannot walk what these paths change.
//
// AN OUTPUT STAYS ON THE HEALTH LINE WHILE THE SHOW RUNS. Supabase Realtime closes a client that
// makes more than 5 Presence calls in 30 s, and Step 1's output re-announced every 5 s while
// commands flowed: the harness saw its live channel closed 25 to 27 s after every join, so the
// output fell off the operator page's health line for 15 s of every 40. The page's Presence calls now pass
// one gate (src/control/presenceGate.ts); this drives a busy show for 90 s and watches the line.
// Against a server without migration 0068 there is no Presence to watch, and the test says so.
// covers: src/control/presenceGate.ts, src/control/livePath.ts

import { publishProduction } from '../_publish';
import { test, expect } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { clearPublishedShows, haveCreds, openSecondProductionPage, signIn, wipeMyGraphics } from './_helpers';
import { installDoor } from '../_door';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset — configured-mode spec');

test('an output stays listed on the health line of a second production page through 90 s of a busy show', async ({ page, browser }) => {
  test.setTimeout(360_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { name: 'House Scorebug' });
  const showName = `Presence Steady ${Date.now()}`;
  const showId = await openProductionWithCurrent(page, showName);
  await publishProduction(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  await page.getByTestId('production-status').click();
  const outputSlug = (await page.evaluate(async (name) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find((x) => x.name === name)?.outputSlug ?? '';
  }, showName)) as string;
  expect(outputSlug).toBeTruthy();

  const anon = await browser.newContext();

  await installDoor(anon);
  const output = await anon.newPage();
  // Its typeface comes a second late, so it joins before its graphic is ready, as in OBS (#4419).
  await output.route(/\.woff2/, async (route) => {
    await new Promise((done) => setTimeout(done, 1_000));
    await route.continue().catch(() => {});
  });
  // The output's first word on the live topic, and how long after its join was answered it came.
  const live = { topic: '', joined: 0, first: null as { at: number; ready?: { n: number; of: number } } | null };
  output.on('websocket', (ws) => {
    if (!ws.url().includes('/realtime/')) return;
    const read = (payload: string | Buffer) => {
      const [, , topic, event, body] = JSON.parse(String(payload)) as [string, string, string, string, { status?: string; event?: string; payload?: { kind?: string; ready?: { n: number; of: number } } }];
      return { topic, event, body };
    };
    ws.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') return;
      const { topic, event, body } = read(payload);
      if (topic.startsWith('realtime:live-') && event === 'phx_reply' && body.status === 'ok' && !live.joined) Object.assign(live, { topic, joined: Date.now() });
    });
    ws.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return;
      const { event, body } = read(payload);
      if (event === 'presence' && body.event === 'track' && body.payload?.kind === 'output' && !live.first) live.first = { at: Date.now(), ready: body.payload.ready };
    });
  });
  await output.goto(`/output?production=${encodeURIComponent(outputSlug)}&debug=1`);
  await expect(output.locator('pre')).toContainText('realtime: following', { timeout: 60_000 });
  const presence = () => output.evaluate(() => (window as { __noacgLive?: { presence: () => string } }).__noacgLive!.presence());
  await expect.poll(presence, { timeout: 30_000 }).not.toBe('joining');
  test.skip((await presence()) !== 'joined', 'this server has no live topic (migration 0068): no Presence to keep');

  // Its first word waits for its graphics, 2.5 s at most, so a row does not read "Preparing" for the
  // ten seconds the next word takes (#4419).
  await expect.poll(() => live.first !== null, { timeout: 15_000 }).toBe(true);
  const { n, of } = live.first!.ready!;
  expect(n === of || live.first!.at - live.joined >= 2_300, `first word: ${n} of ${of}, ${live.first!.at - live.joined} ms after the join`).toBe(true);

  // The line is read on a second production page: one that only watches, as a second operator would.
  const other = await openSecondProductionPage(page, showId);
  const line = other.getByTestId('production-status');
  await expect(line).toHaveAttribute('data-outputs', '1', { timeout: 30_000 });
  // The output's READY answer rides the same entry (docs/work-specs/playout-ready).
  await expect(line).toHaveAttribute('data-source', 'ready');

  // A busy show: a Take or an Out every 3 s moves the output's counters, and each change asks for
  // a re-announce. Sampled every second for 90 s: the line must list the output every time, and
  // the output's own channel must never go down.
  const started = Date.now();
  const dropped: string[] = [];
  let press = 0;
  let onAir = false;
  while (Date.now() - started < 90_000) {
    if (press % 3 === 0) {
      onAir = press % 6 === 0;
      await page.getByTestId(onAir ? 'verb-take' : 'verb-out').click();
    }
    press += 1;
    await page.waitForTimeout(1000);
    const at = `${Math.round((Date.now() - started) / 1000)} s`;
    if ((await line.getAttribute('data-outputs')) !== '1' || (await line.getAttribute('data-source')) !== 'ready') {
      dropped.push(`${at}: line ${await line.textContent()}`);
    }
    if ((await presence()) !== 'joined') dropped.push(`${at}: output presence ${await presence()}`);
  }
  expect(dropped, 'the output left the health line during the show').toEqual([]);

  // How many passes fit in the 90 s decides whether the loop ended on a Take or an Out: on hosted
  // staging a pass takes longer, the loop ended on an Out, and clicking the disabled Out here waited
  // out the test's 6 minutes on both attempts (2026-09-30, run 36771874480). Take off only what is up.
  if (onAir) await page.getByTestId('verb-out').click();
  await other.close();
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  await anon.close();
});
