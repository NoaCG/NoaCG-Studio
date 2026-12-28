// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). The offline suite cannot walk what these paths change.
//
// THE LIVE PATH, SEEN (Phase 6 Step 1: docs/work-specs/playout-runtime-reliability/spec.md AC-8,
// AC-9). An output says who it is and how commands reach it; the production page shows one health
// line built from the outputs' Presence entries on `live-<show id>` (migration 0068), and the renderer
// heartbeat stays readable when the server refuses that topic. None of it exists offline: there is
// no production to resolve and no socket to join.
// covers: src/control/livePath.ts, src/components/control/OutputHealth.tsx, src/output/main.ts

import { publishProduction } from '../_publish';
import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { clearPublishedShows, haveCreds, signIn, wipeMyGraphics, unpublishForCleanup } from './_helpers';
import { installDoor } from '../_door';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset — configured-mode spec');

/**
 * Refuse this page's join of any `live-` topic the way a server without migration 0068 does (an
 * error reply to the join), and pass every other frame through untouched - the log and command
 * channels on the same socket must keep working, which is half of what is being proved.
 */
async function refuseLiveTopic(page: Page): Promise<void> {
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => {
      if (typeof message === 'string') {
        try {
          const m = JSON.parse(message) as unknown;
          const [joinRef, ref, topic, event] = Array.isArray(m)
            ? m
            : [(m as { join_ref?: unknown }).join_ref, (m as { ref?: unknown }).ref, (m as { topic?: unknown }).topic, (m as { event?: unknown }).event];
          if (event === 'phx_join' && typeof topic === 'string' && topic.startsWith('realtime:live-')) {
            const payload = { status: 'error', response: { reason: 'Unauthorized: refused by live-health.spec.ts' } };
            ws.send(
              JSON.stringify(
                Array.isArray(m) ? [joinRef, ref, topic, 'phx_reply', payload] : { topic, event: 'phx_reply', payload, ref, join_ref: joinRef },
              ),
            );
            return;
          }
        } catch {
          // not a JSON frame: pass it through
        }
      }
      server.send(message);
    });
    server.onMessage((message) => ws.send(message));
  });
}

/** Hold back the server's list of who is on the `live-` topic by `hold.ms`; every other frame passes. */
async function holdLiveList(page: Page, hold: { ms: number }): Promise<void> {
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => server.send(message));
    server.onMessage((message) => {
      if (hold.ms > 0 && typeof message === 'string' && message.includes('"presence_state"') && message.includes('realtime:live-')) setTimeout(() => ws.send(message), hold.ms);
      else ws.send(message);
    });
  });
}

/** Where the screenshots go: LIVE_HEALTH_SHOTS when a person wants to look at them after the run
 *  (the output folder is cleared by the next run), the test's own output folder otherwise. */
const shot = (name: string) =>
  process.env.LIVE_HEALTH_SHOTS ? `${process.env.LIVE_HEALTH_SHOTS}/live-health-${name}.png` : test.info().outputPath(`${name}.png`);

type LiveWindow = {
  __noacgLive?: {
    identity: { id: string; build: string; protocol: number };
    engine: () => string;
    presence: () => string;
    summary: () => {
      rx: { fast: number; log: number; tail: number };
      dup: number;
      late: number;
      last: { road: string; rx: number; apply: number; frame: number } | null;
    };
    entry: () => { proto: number };
  };
};

test('an output says who it is and how commands reach it, and both operator pages show one health line', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const hold = { ms: 0 };
  await holdLiveList(page, hold);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { name: 'House Scorebug' });
  const showName = `Live Health ${Date.now()}`;
  await openProductionWithCurrent(page, showName);
  await publishProduction(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  const links = page.getByTestId('production-status-panel');
  await expect(links).toBeVisible();
  await page.getByTestId('production-status').click();
  await expect(links).toBeHidden();
  const published = await page.evaluate(async (name) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const s = loadShows().find((x) => x.name === name);
    return s ? { id: s.id, outputSlug: s.outputSlug ?? null, hostedSlug: s.hostedSlug ?? null } : null;
  }, showName);
  expect(published?.outputSlug && published.hostedSlug, 'publishing mints both capabilities').toBeTruthy();
  const { id: showId, outputSlug } = published as { id: string; outputSlug: string; hostedSlug: string };

  // Renderers are SIGNED OUT, as they are in a studio.
  const anon = await browser.newContext();
  await installDoor(anon);
  const output = await anon.newPage();
  output.on('pageerror', (e) => console.log('[output pageerror]', e.message));
  const outputUrl = `/output?production=${encodeURIComponent(outputSlug)}&debug=1`;
  await output.goto(outputUrl);
  const debug = output.locator('pre');
  await expect(debug).toContainText('realtime: following', { timeout: 60_000 });

  // ── WHO IT IS: an id that survives a reload of the same source, the engine in words, the build
  //    and the protocol. ──
  const identity = await output.evaluate(() => (window as LiveWindow).__noacgLive!.identity);
  expect(identity.id).toMatch(/^[a-z0-9]{12}$/);
  // The protocol it follows on, not a constant: a production published after 0071 holds no
  // unnumbered rows, so its renderer follows the numbered log.
  expect(identity.protocol).toBe(2);
  await expect(debug).toContainText('protocol: numbered log (proto 2)');
  // The Presence entry the operator pages read says the same.
  expect(await output.evaluate(() => (window as LiveWindow).__noacgLive!.entry().proto)).toBe(2);
  expect(identity.build.length).toBeGreaterThan(0);
  await expect(debug).toContainText(`identity: ${identity.id}`);
  expect(await output.evaluate(() => (window as LiveWindow).__noacgLive!.engine())).toMatch(/Chrome \d+/);
  await output.reload();
  await expect(debug).toContainText('realtime: following', { timeout: 60_000 });
  expect(await output.evaluate(() => (window as LiveWindow).__noacgLive!.identity.id)).toBe(identity.id);

  // ── HOW IT HEARS: a Take carries its press time, and the output times it to the frame. ──
  await page.getByTestId('verb-take').click();
  await expect
    .poll(async () => output.evaluate(() => (window as LiveWindow).__noacgLive!.summary().last), { timeout: 60_000 })
    .not.toBeNull();
  const summary = await output.evaluate(() => (window as LiveWindow).__noacgLive!.summary());
  // A Take is an update and a play; each reaches this output on the fast road and the log road,
  // and the second copy of each is dropped.
  expect(summary.rx.fast + summary.rx.log + summary.rx.tail).toBeGreaterThanOrEqual(2);
  expect(summary.last!.frame).toBeGreaterThanOrEqual(0);
  expect(summary.last!.apply).toBeGreaterThanOrEqual(0);
  // One machine, one clock: press to receive is exact here, and a healthy Take is not late.
  expect(summary.last!.rx).toBeGreaterThanOrEqual(0);
  expect(summary.late).toBe(0);
  await expect(debug).toContainText('press→rx');
  await output.screenshot({ path: shot('output-debug') });

  // ── THE HEARTBEAT the fallback reads. ──
  await expect
    .poll(
      async () =>
        page.evaluate(async (id) => {
          const { controlOutputSeenAt } = await __noacgImport('/src/control/hostedControl.ts');
          return controlOutputSeenAt(id);
        }, showId),
      { timeout: 30_000 },
    )
    .not.toBeNull();

  // ── A SECOND output whose server refuses the live topic: it still follows and airs, it only
  //    goes unannounced. ──
  const refused = await anon.newPage();
  await refuseLiveTopic(refused);
  await refused.goto(outputUrl);
  const refusedDebug = refused.locator('pre');
  await expect(refusedDebug).toContainText('realtime: following', { timeout: 60_000 });
  await expect(refusedDebug).toContainText('presence: NOT JOINED', { timeout: 30_000 });

  // Does this server have the live topic? The first output answers that for the rest.
  await expect
    .poll(async () => output.evaluate(() => (window as LiveWindow).__noacgLive!.presence()), { timeout: 30_000 })
    .not.toBe('joining');
  const serverHasLiveTopic = (await output.evaluate(() => (window as LiveWindow).__noacgLive!.presence())) === 'joined';
  test.info().annotations.push({ type: 'live topic', description: serverHasLiveTopic ? 'migration 0068 present' : 'server without 0068: fallback asserted' });

  if (serverHasLiveTopic) {
    // ONE output: the announced one. The refused one is on air but not in the line, by design.
    // Since READY (docs/work-specs/playout-ready) the line is the output's own READY answer, read
    // from the same entry; its tooltip names the engine. Amber only if this host could not fetch a
    // typeface, which READY reports rather than hides.
    // The production page reads the READY line from the same entries, through its one playout
    // status (studio-day-playout AC-7), which carries READY's words.
    const deskLine = page.getByTestId('production-status');
    await expect(deskLine).toHaveAttribute('data-source', 'ready', { timeout: 30_000 });
    await expect(deskLine).toHaveAttribute('data-ready-label', /1 output/);
    await expect(deskLine).not.toHaveAttribute('data-tone', 'bad');

    // THE LIST COMES LATE after a reload (#4741): until it is here the page knows no output by name,
    // and says so by the check-in. It never calls the healthy output slow or off the channel.
    hold.ms = 4_000;
    await page.reload();
    const said = new Set<string>();
    await expect
      .poll(
        async () => {
          if ((await deskLine.count()) === 0) return null;
          const source = await deskLine.getAttribute('data-source');
          said.add(`${source}: ${await deskLine.getAttribute('data-ready-label')}`);
          return source;
        },
        { timeout: 60_000, intervals: [100] },
      )
      .toBe('ready');
    hold.ms = 0;
    expect([...said].filter((line) => /live channel|late|not answering/.test(line)), [...said].join('\n')).toEqual([]);
    expect([...said].some((line) => line.includes('output connected')), [...said].join('\n')).toBe(true);
  }
  await page.screenshot({ path: shot('desk'), clip: { x: 0, y: 0, width: 1280, height: 90 } });

  // Every renderer still airs the Take: the refused join cost nothing but the announcement.
  //
  // The proof is the PICTURE, not an entrance count. This output opened after the Take, so it
  // recovers the scorebug one of two ways (src/output/main.ts). When the first output's report had
  // banked the Take, it restores the pose from that report and replays no entrance - `data-plays`
  // stays 0 by design. When the report was banked before the Take's durable row arrived, it replays
  // the row and counts 1. Which one happens is a race: on hosted staging on 2026-09-30 the report
  // won, the scorebug was on screen, and a count assertion failed (issue #571). Opacity is the wire
  // proof, since the team names sit in the markup either way, and it is taken up the whole chain:
  // a catch-up that replays an entrance takes the graphic off air from inside its own document, on
  // the root element (src/preview/composeDocument.ts `offair`), not on the scorebug.
  await expect
    .poll(
      async () =>
        refused
          .frameLocator('iframe')
          .locator('.scoreboard')
          .evaluate((el) => {
            let seen = 1;
            for (let node: Element | null = el; node; node = node.parentElement) seen *= Number(getComputedStyle(node).opacity);
            return seen;
          }),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0.9);

  if (serverHasLiveTopic) {
    // Closing the output drops it: Presence is held by the socket, not written anywhere. Since READY
    // an output that was there and is gone is not an absence but a line of its own ("not
    // answering", red after 15 s: live-ready.spec.ts).
    await output.close();
    // The production page had heard that output since before its reload.
    await expect(page.getByTestId('production-status')).toHaveAttribute('data-ready-label', /not answering/, { timeout: 30_000 });

    // ── WHAT A PRESS SAYS WITHOUT A LIVE CHANNEL (#4740). Nothing is open now, so a press says that
    //    no output is reporting. An output that never gets onto the channel then opens: it plays the
    //    press and checks in, so the press says sent. The lost one stays red. ──
    const status = page.getByTestId('production-status');
    const goal = page.getByTestId('cue-action-goalA');
    await refused.close();
    await expect(status).toHaveAttribute('data-tone', 'bad', { timeout: 30_000 });
    await goal.click();
    await expect(goal).toHaveAttribute('data-press', 'unheard', { timeout: 15_000 });
    const late = await anon.newPage();
    await refuseLiveTopic(late);
    await late.goto(outputUrl);
    await expect(late.locator('pre')).toContainText('presence: NOT JOINED', { timeout: 60_000 });
    // The page reads the check-in every 30 s, and a mark tells of its own press only.
    await expect(async () => {
      await goal.click();
      await expect(goal).toHaveAttribute('data-press', 'sent', { timeout: 3_000 });
    }).toPass({ timeout: 60_000, intervals: [5_000] });
    await expect(status).toHaveAttribute('data-ready-label', /not answering/);
    await expect(status).toHaveAttribute('data-tone', 'bad');
  }

  // Out, unpublish, and leave the throwaway account clean.
  await page.getByTestId('verb-out').click();
  await unpublishForCleanup(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'false', { timeout: 20_000 });
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  await anon.close();
});
