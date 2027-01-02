// A SEND ATTEMPT CANNOT COMMIT LONG AFTER IT WAS PRESSED (docs/PLAYOUT_ISOLATION_RESEARCH.md §5.6
// and §16 item 4).
//
// Replays the late Take of §5.6 (the story is at `ATTEMPT_TIMEOUT_MS` in
// src/control/failedSends.ts): the held Take is now abandoned in the browser and never reaches
// the server.
//
// ONLY A REAL BACKEND CAN SHOW IT: the late commit, the output following the log and the page's
// own follower dropping the returning row by its minted id are all absent offline. The unit half
// (scripts/failed-sends.test.mjs) pins the timing rules with a transport that never answers.
//
// Mutation-tested (before #2671): with the attempt deadline taken out, the held Take commits at 6 s
// and the output's entrance count reads 1.
// Mutation-tested (#2671): with a replacing press cancelling the held Take's attempt in flight
// (`stop` in place of `settled`), walk 2 fails at "the late Take copy was answered".
//
// SINCE #2655 a Take no server answers is not given up on after 4 s: it is sent until it lands,
// "still sending" beside Stop sending (docs/work-specs/live-publishing/evidence/fix-2655.md R2,
// R6). The first walk is that, ended by Stop sending, which cancels the attempt in the browser.
// SINCE #2671 a held attempt is cut at 8 s, not 1.5 s (R2a), so the first walk holds the request
// past that cut. The second walk: an Out replaces the graphic, so it ends the held Take (R7, newest
// wins); the Take's attempt in flight runs to its answer, reaches the server after the Out landed
// and is skipped there. Its claims about air are unchanged; the proof is now the server's skip, read
// from the answer, where it used to be the 1.5 s cut abandoning the request in the browser.
// SINCE #4830 a Play or Take is not among those presses once the connection is down: the third walk
// presses a pinned cue's Play and the rundown's Take offline, and against an Out the server gets before and after it.
// covers: src/control/latePress.ts, src/backend/reachable.ts, src/control/seqSend.ts
// covers: src/control/failedSends.ts, src/control/markerSender.ts, src/components/home/ProductionPage.tsx

import { publishProduction } from '../_publish';
import { test, expect } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { clearPublishedShows, haveCreds, openSecondProductionPage, lastAppliedRow, signIn, watchLogReads, wipeMyGraphics } from './_helpers';
import { installDoor } from '../_door';
import { takeSettled } from '../_takeSettled';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset — configured-mode spec');

/** How long the Take's request is held in the browser, and how far behind it the Out is pressed:
 *  the numbers of the research run this reproduces. */
const HOLD_MS = 6000;
const OUT_AFTER_MS = 1500;
/** Walk 1's hold: past a held attempt's 8 s cut (failedSends.ts HELD_ATTEMPT_MS, #2671), so only
 *  Stop sending ends the Take, never the hold or the cut. */
const HOLD_PAST_CUT_MS = 12_000;

test('a held Take is abandoned inside the window and never reaches air, even behind a later Out',async ({ page, context }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await page.keyboard.press('Escape'); // the wizard signIn leaves open — not this walk
  await clearPublishedShows(page);

  // A scorebug: a plain entrance, so only a `play` reaching a stage moves `data-plays`.
  await bootstrapGraphic(page, { name: 'House Scorebug' });
  const showName = `Late Take ${Date.now()}`;
  const showId = await openProductionWithCurrent(page, showName);
  await publishProduction(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  const links = page.getByTestId('production-status-panel');
  await expect(links).toBeVisible();
  await page.getByTestId('production-status').click();
  await expect(links).toBeHidden();

  const slugs = await page.evaluate(async (name) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const s = loadShows().find((x) => x.name === name);
    return { output: s?.outputSlug ?? null };
  }, showName);
  expect(slugs.output, 'publishing must mint an output slug').toBeTruthy();

  // AIR, its follow proved up before anything is pressed.
  const air = await context.newPage();
  await air.goto(`/output?production=${encodeURIComponent(slugs.output as string)}&debug=1`);
  await expect(air.locator('pre')).toContainText('realtime:', { timeout: 60_000 });
  const airPlays = () => air.evaluate(() => document.body.getAttribute('data-plays'));
  expect(await airPlays()).toBe('0');

  // The saved production reaches the account a moment after Publish. A second device that asks before
  // that is told it does not exist (#4840), which is not what this walk is about.
  await page.evaluate(async () => {
    const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
    await syncNow();
  });

  // A second operator's production page on the same production.
  // Each held press waits for the page to be level with the log, or its monitor would not move.
  let followerLevel: () => Promise<void> = async () => {};
  const op = await openSecondProductionPage(page, showId, {
    prepare: async (tab) => {
      followerLevel = await watchLogReads(tab);
    },
  });
  const chip = op.getByTestId('live-cue-chip');
  await expect(chip).toContainText('nothing on air');

  // THE HOLD: every send carrying a `play` waits HOLD_MS in the browser before it may leave. The
  // Out carries none and goes straight through. An attempt the page abandons meanwhile is
  // cancelled, so letting it go afterwards finds nothing to send. Both send RPCs: `control_send_many`
  // on the id road, `control_send_seq` on the numbered log (migration 0071), whichever the page
  // negotiated with this server.
  const held: Promise<void>[] = [];
  let holdMs = HOLD_PAST_CUT_MS;
  await op.route('**/rest/v1/rpc/control_send_*', async (route) => {
    const body = route.request().postDataJSON() as { p_items?: { msg?: { t?: string } }[] } | null;
    if (!body?.p_items?.some((item) => item.msg?.t === 'play')) return route.continue();
    const release = new Promise<void>((resolve) => setTimeout(resolve, holdMs)).then(() =>
      route.continue().catch(() => {}),
    );
    held.push(release);
    await release;
  });
  const abandoned: string[] = [];
  op.on('requestfailed', (r) => {
    if (/\/rpc\/control_send_(many|seq)\b/.test(r.url())) abandoned.push(r.failure()?.errorText ?? '');
  });
  // What the server answered each Take copy that reached it.
  const takeAnswers: unknown[] = [];
  op.on('response', async (r) => {
    if (!/\/rpc\/control_send_(many|seq)\b/.test(r.url())) return;
    const body = r.request().postDataJSON() as { p_items?: { msg?: { t?: string } }[] } | null;
    if (!body?.p_items?.some((item) => item.msg?.t === 'play')) return;
    takeAnswers.push(await r.json().catch(() => null));
  });

  const notice = op.getByTestId('production-note').filter({ hasText: 'on this monitor only' });
  await op.getByTestId('cue-list').locator('.pd-cue').first().getByTestId('select-cue').click();

  // ── An abandoned attempt is sent again until the operator stops it, then ends in the notice. ──
  //
  // A Take held with no Out behind it: every attempt is abandoned in the browser at its deadline.
  // The page says it is still sending past the old window and reports no failure; Stop
  // sending ends it, and then the page says that the graphic on its monitor is on no other screen.
  await followerLevel();
  const takenAt = Date.now();
  await op.getByTestId('verb-take').click();
  await expect(chip).toContainText('on air:');
  await expect(op.getByTestId('program-air')).toContainText('still sending', { timeout: 10_000 });
  expect(Date.now() - takenAt, '"still sending" shows before the held request would have been let go').toBeLessThan(HOLD_MS + 1000);
  await expect(notice, 'a Take still being sent is not reported as failed').toHaveCount(0);
  await op.getByTestId('stop-sending').click();
  await expect(notice).toHaveCount(1, { timeout: 10_000 });
  await expect(notice).toContainText('(sending stopped)');
  // The live marker the fast road moved at the press goes back with the failure (#1713): a second
  // operator reads it to know what is on air, and nothing is known to be.
  await expect(chip).toContainText('nothing on air');
  // This page cannot know that no copy of the stopped Take arrived, and its PROGRAM still shows the
  // graphic, so Out can be pressed (#5062).
  await expect(op.getByTestId('verb-out')).toBeEnabled();
  await Promise.all(held);
  await op.waitForTimeout(3000);
  expect(await airPlays(), 'an abandoned Take must never reach air').toBe('0');
  expect(abandoned.length, 'Stop sending cancelled the held Take in the browser').toBeGreaterThan(0);
  expect(takeAnswers, 'no copy of the stopped Take reached the server').toEqual([]);
  await expect(chip).toContainText('nothing on air');

  // ── The late Take of §5.6. ──────────────────────────────────────────────────────────────────
  held.length = 0;
  abandoned.length = 0;
  holdMs = HOLD_MS;
  await followerLevel();
  await op.getByTestId('verb-take').click();
  await expect(chip).toContainText('on air:');
  // The scenario's interval, not a wait for a state: the Out is pressed while the Take is held.
  await op.waitForTimeout(OUT_AFTER_MS);
  const rowsBeforeOut = await lastAppliedRow(air);
  await op.getByTestId('verb-out').click();
  await expect(chip).toContainText('nothing on air');

  // The Out reaches air (a stop and a cue row)...
  await expect.poll(() => lastAppliedRow(air), { timeout: 30_000 }).toBeGreaterThanOrEqual(rowsBeforeOut + 2);
  // ...and then every held Take attempt is let go, with time for anything it carried to arrive.
  expect(held.length, 'the Take was held in flight').toBeGreaterThan(0);
  await Promise.all(held);
  const rowsAfterOut = await lastAppliedRow(air);
  await op.waitForTimeout(3000);

  // THE CLAIM. The Out ended the held Take (R7): no new copy, and the one in flight ran to its
  // answer. It reached the server after the Out had landed, which skipped it (0125 step 6), so
  // nothing late reached the log or air: no entrance was ever played on the output, and no row
  // arrived after the Out's.
  expect(await airPlays(), 'the late Take must never reach air').toBe('0');
  expect(await lastAppliedRow(air)).toBe(rowsAfterOut);
  await expect.poll(() => takeAnswers.length, { message: 'the late Take copy was answered' }).toBeGreaterThan(0);
  for (const answer of takeAnswers) {
    const a = answer as { ok?: boolean; skipped?: unknown[] } | null;
    expect(a?.ok, `the late Take copy was skipped, not refused: ${JSON.stringify(answer)}`).toBe(true);
    expect(a?.skipped?.length ?? 0, `the server skipped the late Take copy: ${JSON.stringify(answer)}`).toBeGreaterThan(0);
  }

  // And the operator page agrees with air. Whether the abandoned Take's notice is still up is not
  // asserted: the Out's landing takes it down when the Take gave up first and cannot when the Out
  // landed first, and which comes first is the backend's round trip against the resend delay.
  await expect(chip).toContainText('nothing on air');

  // ── With the link healthy, the same Take airs, so the zeros above were not an output that
  // could not play at all. ─────────────────────────────────────────────────────────────────────
  await op.unrouteAll({ behavior: 'ignoreErrors' });
  await op.getByTestId('verb-take').click();
  await expect.poll(airPlays, { timeout: 30_000 }).toBe('1');
  await expect(chip).toContainText('on air:');
  await expect(notice).toHaveCount(0, { timeout: 30_000 });

  // ── Play on a pinned cue's card, and Take, pressed without a connection, do not air when it returns (#4830). ──
  await op.getByTestId('cue-list').locator('.pd-cue').first().getByTestId('cue-menu').click();
  await op.getByTestId('cue-pin').click();
  const pinned = op.getByTestId('live-block');
  const net = await context.newCDPSession(op);
  const connected = (on: boolean) => net.send('Network.emulateNetworkConditions', { offline: !on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const noteOf = (text: string) => op.getByTestId('production-note').filter({ hasText: text });
  // Each press the server took, by its first command.
  const took: (string | undefined)[] = [];
  op.on('response', async (r) => {
    if (!r.url().endsWith('/rpc/control_send_seq')) return;
    const answer = (await r.json().catch(() => null)) as { ok?: boolean; duplicate?: boolean } | null;
    const body = r.request().postDataJSON() as { p_items?: { msg?: { t?: string } }[] } | null;
    if (answer?.ok && !answer.duplicate) took.push(body?.p_items?.map((item) => item.msg?.t).find((t) => t === 'play' || t === 'stop'));
  });
  await pinned.getByTestId('live-block-out').click();
  await expect.poll(() => took).toEqual(['stop']);
  await followerLevel();
  const plays = Number(await airPlays());
  await connected(false);
  await pinned.getByTestId('live-block-play').click();
  await expect(noteOf('was not sent: the connection was down')).toHaveCount(1, { timeout: 10_000 });
  await expect(chip).toContainText('nothing on air');
  // Take in the rundown the same way, once the button that the dropped Play turned back has settled.
  await takeSettled(op);
  await op.getByTestId('verb-take').click();
  await expect(noteOf('Take was not sent: the connection was down')).toHaveCount(1, { timeout: 10_000 });
  await expect(chip).toContainText('nothing on air');
  await connected(true);
  // Longer than a waiting copy would take to leave (every 4 s), so silence is an answer.
  await op.waitForTimeout(6000);
  expect(await airPlays(), 'the late Play must never reach air').toBe(String(plays));
  expect(took).toEqual(['stop']);
  // The press the message asks for airs once, and takes the message down.
  await pinned.getByTestId('live-block-play').click();
  await expect.poll(airPlays, { timeout: 30_000 }).toBe(String(plays + 1));
  await expect(noteOf('was not sent')).toHaveCount(0);

  // An Out pressed before a dropped Play still takes the graphic off.
  await followerLevel();
  await connected(false);
  await pinned.getByTestId('live-block-out').click();
  await pinned.getByTestId('live-block-play').click();
  await expect(noteOf('was not sent: the connection was down')).toHaveCount(1, { timeout: 10_000 });
  await connected(true);
  await expect.poll(() => took, { timeout: 30_000 }).toEqual(['stop', 'play', 'stop']);
  await expect(chip).toContainText('nothing on air');
  expect(await airPlays()).toBe(String(plays + 1));

  // An Out that a slow way holds back until after a pinned Play landed is skipped there: the Play stands.
  await pinned.getByTestId('live-block-play').click();
  await expect.poll(airPlays, { timeout: 30_000 }).toBe(String(plays + 2));
  await followerLevel();
  const outAnswers: { ok?: boolean; skipped?: unknown[] }[] = [];
  let landed = () => {};
  const playLanded = new Promise<void>((resolve) => (landed = resolve));
  await op.route('**/rest/v1/rpc/control_send_seq', async (route) => {
    const body = route.request().postDataJSON() as { p_items?: { msg?: { t?: string } }[] } | null;
    const play = body?.p_items?.some((item) => item.msg?.t === 'play');
    if (!play) await playLanded;
    const response = await route.fetch().catch(() => null);
    if (!response) return;
    if (play) landed();
    else outAnswers.push(await response.json());
    await route.fulfill({ response }).catch(() => {});
  });
  await pinned.getByTestId('live-block-out').click();
  await pinned.getByTestId('live-block-play').click();
  await expect.poll(airPlays, { timeout: 30_000 }).toBe(String(plays + 3));
  await expect.poll(() => outAnswers.length, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(outAnswers[0]?.skipped?.length ?? 0, `the server skipped the Out: ${JSON.stringify(outAnswers)}`).toBeGreaterThan(0);
  await op.waitForTimeout(2000);
  await expect(chip).toContainText('on air:');

  await op.unrouteAll({ behavior: 'ignoreErrors' });
  await op.close();
  await air.close();
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

// What a dropped press moved on this page's own PROGRAM goes back (#5062, src/control/ownPicture.ts):
// an operator who reads PROGRAM must not believe that a graphic is on air when nothing was sent.
// Mutation-tested: with `takeBack` answering false, the first drop leaves the graphic on PROGRAM.
// covers: src/control/ownPicture.ts, src/control/graphicVerbs.ts
test('a Take dropped without a connection leaves PROGRAM as it was before it; one that is on air with its answer lost does not', async ({ page, context }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { name: 'Hairline' });
  const showName = `Dropped Take ${Date.now()}`;
  const showId = await openProductionWithCurrent(page, showName);
  // Two cues of one graphic, told apart by its first line.
  await page.evaluate(async (id) => {
    const S = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const first = S.loadShows().find((s) => s.id === id)!.cues![0];
    const { cueId } = S.addShowCue(id, first.sourceId, { label: 'Second name' });
    S.updateShowCue(id, first.id, { values: { ...first.values, f0: 'First Guest' } });
    S.updateShowCue(id, cueId!, { values: { ...first.values, f0: 'Second Guest' } });
    // Marked as an OBS scene, with OBS scenes off: switched on, the multiview takes PROGRAM's place.
    S.setFolderObsScene(id, S.addFolderFromSelection(id, [first.id], 'Desk').folderId!, true);
    S.setShowObsScenes(id, false);
    await commitDurableWrites();
  }, showId);
  await publishProduction(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  await page.keyboard.press('Escape');
  const output = await page.evaluate(async (name) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
    await syncNow();
    return loadShows().find((x) => x.name === name)?.outputSlug ?? '';
  }, showName);
  const air = await context.newPage();
  await air.goto(`/output?production=${encodeURIComponent(output)}&debug=1`);
  await expect(air.locator('pre')).toContainText('realtime:', { timeout: 60_000 });
  const airPlays = () => air.evaluate(() => Number(document.body.getAttribute('data-plays')));

  let cut = false;
  const sockets: { close: () => Promise<void> }[] = [];
  let followerLevel: () => Promise<void> = async () => {};
  const op = await openSecondProductionPage(page, showId, {
    prepare: async (tab) => {
      followerLevel = await watchLogReads(tab);
      await tab.routeWebSocket(/\/realtime\//, (socket) => {
        if (cut) return void socket.close();
        socket.connectToServer();
        sockets.push(socket);
      });
    },
  });
  const net = await context.newCDPSession(op);
  const connected = (on: boolean) => net.send('Network.emulateNetworkConditions', { offline: !on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const chip = op.getByTestId('live-cue-chip');
  const program = op.frameLocator('[data-testid="program-stage"] iframe').first();
  const picture = () => program.locator('body').evaluate((body) => {
    const main = (window as unknown as { noacgMachineState?: () => { groups: Record<string, string> } }).noacgMachineState?.().groups.main;
    return main === 'off' ? 'off' : `${main}: ${body.querySelector('#f0')?.textContent}`;
  }, undefined, { timeout: 2_000 }).catch(() => 'none');
  const note = op.getByTestId('production-note');
  const select = (n: number) => op.getByTestId('cue-list').locator('.pd-cue').nth(n).getByTestId('select-cue').click();
  const dropped = async () => {
    await expect(note.filter({ hasText: 'Take was not sent: the connection was down. Take it again if you still want it.' })).toHaveCount(1, { timeout: 10_000 });
  };

  // Nothing on air: PROGRAM moves at the press, as ever, and lets go when the press is dropped.
  await select(0);
  await followerLevel();
  await expect.poll(picture).toBe('off');
  await connected(false);
  await op.getByTestId('verb-take').click();
  await expect.poll(picture).toBe('enter: First Guest');
  await dropped();
  await expect.poll(picture).toBe('off');
  await expect(chip).toContainText('nothing on air');
  await connected(true);
  await op.waitForTimeout(6000);
  expect(await airPlays()).toBe(0);
  expect(await picture(), 'and it stays so when the connection is back').toBe('off');
  await expect(op.getByTestId('program-air').filter({ hasText: /not confirmed|last logged/ })).toHaveCount(0);

  // Taken again it airs once, and the message goes.
  await op.getByTestId('verb-take').click();
  await expect.poll(airPlays, { timeout: 30_000 }).toBe(1);
  await expect(note.filter({ hasText: 'was not sent' })).toHaveCount(0);
  await expect.poll(picture).toBe('enter: First Guest');

  // Another cue of the same graphic, dropped: the one on air is back, and its entrance does not run again.
  await select(1);
  await followerLevel();
  await connected(false);
  await op.getByTestId('verb-take').click();
  await expect.poll(picture).toBe('enter: Second Guest');
  const played = await op.getByTestId('program-stage').getAttribute('data-plays');
  await dropped();
  await expect.poll(picture).toBe('enter: First Guest');
  await expect(chip).toContainText('on air:');
  expect(await op.getByTestId('program-stage').getAttribute('data-plays')).toBe(played);

  // The same while the multiview is in PROGRAM's place, so no PROGRAM hears of it: the next one is right.
  await connected(true);
  await op.waitForTimeout(6000); // reads its log again, and is level
  await followerLevel();
  expect(await airPlays()).toBe(1);
  await connected(false);
  await op.getByTestId('verb-take').click();
  await expect.poll(picture).toBe('enter: Second Guest');
  const multiview = async (on: boolean) => {
    await op.getByTestId('production-status').click();
    await op.getByTestId('obs-scenes-switch').click();
    await expect(op.getByTestId('program-stage')).toHaveCount(on ? 0 : 1);
    await op.keyboard.press('Escape');
  };
  await multiview(true);
  await dropped();
  await multiview(false);
  await expect.poll(picture, { timeout: 30_000 }).toBe('enter: First Guest');
  await expect(chip).toContainText('on air:');

  // Meanwhile another screen takes the graphic off: read on return, onto the right picture.
  await page.getByTestId('cue-list').locator('.pd-cue').first().getByTestId('select-cue').click();
  await page.getByTestId('verb-out').click();
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  expect(await picture()).toBe('enter: First Guest');
  await connected(true);
  await expect.poll(picture, { timeout: 60_000 }).toBe('off');
  await expect(chip).toContainText('nothing on air');
  expect(await airPlays()).toBe(1);

  // The Take REACHED the server and is on air, and only its answer was lost with the connection. PROGRAM
  // must not say that it is off: it goes on showing it, says that it cannot know, and Out can be pressed.
  const onOutput = () => air.locator('iframe').first().contentFrame().locator('body').evaluate(() => (window as unknown as { noacgMachineState: () => { groups: { main: string } } }).noacgMachineState().groups.main, undefined, { timeout: 2_000 }).catch(() => 'none');
  await select(0);
  for (const out of ['pressed when the connection is back', 'pressed without a connection', 'pressed without a connection, and another screen takes the graphic again']) {
    const plays = await airPlays();
    await op.waitForTimeout(6000);
    await followerLevel();
    await op.route(/\/rpc\/control_send_seq/, async (route) => {
      if (cut) return route.abort('internetdisconnected');
      cut = true;
      for (const socket of sockets) await socket.close();
      await connected(false); // before the Take is logged: a page that reads its own row back knows that it landed
      await route.fetch();
      await route.abort('internetdisconnected');
    });
    await op.getByTestId('verb-take').click();
    await expect.poll(airPlays, { timeout: 20_000 }).toBe(plays + 1);
    await expect(note.filter({ hasText: 'may have reached air; not confirmed' })).toHaveCount(1, { timeout: 30_000 });
    await op.waitForTimeout(3000);
    expect(await picture(), 'never off while it may be on air').toBe('enter: First Guest');
    await expect(op.getByTestId('program-air')).toHaveAttribute('data-state', 'stale'); // it cannot reach the server
    await expect(op.getByTestId('verb-out')).toBeEnabled();
    const back = async () => {
      await op.unroute(/\/rpc\/control_send_seq/);
      cut = false;
      await connected(true);
    };
    if (out === 'pressed when the connection is back') {
      await back();
      await expect(note.filter({ hasText: 'not confirmed' })).toHaveCount(0, { timeout: 60_000 });
      await expect(chip).toContainText('on air:');
      expect(await picture()).toBe('enter: First Guest');
      await op.getByTestId('verb-out').click();
    } else {
      await op.getByTestId('verb-out').click();
      await op.waitForTimeout(6000);
      expect(await onOutput(), 'the Out has not left yet').toBe('enter');
      if (out.endsWith('again')) {
        await page.getByTestId('cue-list').locator('.pd-cue').nth(1).getByTestId('select-cue').click();
        await page.getByTestId('verb-take').click();
        await expect.poll(airPlays, { timeout: 20_000 }).toBe(plays + 2);
      }
      await back();
      if (out.endsWith('again')) {
        // The waiting Out names the revision it was pressed on, so the server refuses it (fix-2655.md R4).
        await expect.poll(picture, { timeout: 60_000 }).toBe('enter: Second Guest');
        await expect(chip).toContainText('on air:');
        await op.waitForTimeout(8000); // longer than a held press waits between two copies
        expect(await onOutput(), 'the newer Take stays on air').toBe('enter');
        expect(await picture()).toBe('enter: Second Guest');
        expect(await airPlays()).toBe(plays + 2);
        break;
      }
    }
    await expect.poll(onOutput, { timeout: 60_000 }).toBe('off');
    await expect.poll(picture, { timeout: 20_000 }).toBe('off');
    await expect(chip).toContainText('nothing on air');
    await expect(op.getByTestId('verb-out')).toBeDisabled();
    expect(await airPlays()).toBe(plays + 1);
  }

  await op.close();
  await air.close();
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

// #5078: a FOLDER's Take that reached the server and lost its answer. Its Out must be offered, take the
// graphic off once the connection is back, and leave a newer Take of another screen on air.
// Mutation-tested: with `takesInDoubt` answering nothing, Out stays grey while the graphic is on air.
// covers: src/control/folderPlayout.ts, src/control/verbView.ts, src/control/pinChips.ts
test('the Out of a held folder whose Take may be on air can be pressed, and leaves a newer Take on air', async ({ page, context }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { name: 'Hairline' });
  const showName = `Folder Take ${Date.now()}`;
  const showId = await openProductionWithCurrent(page, showName);
  // A folder taken all together and one taken one by one, each with a cue of the graphic.
  await page.evaluate(async (id) => {
    const S = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const first = S.loadShows().find((s) => s.id === id)!.cues![0];
    const { cueId } = S.addShowCue(id, first.sourceId, { label: 'Second name' });
    S.updateShowCue(id, first.id, { values: { ...first.values, f0: 'First Guest' } });
    S.updateShowCue(id, cueId!, { values: { ...first.values, f0: 'Second Guest' } });
    S.setFolderMode(id, S.addFolderFromSelection(id, [first.id], 'Together').folderId!, 'together');
    S.addFolderFromSelection(id, [cueId!], 'Steps');
    await commitDurableWrites();
  }, showId);
  await publishProduction(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  await page.keyboard.press('Escape');
  const output = await page.evaluate(async (name) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
    await syncNow();
    return loadShows().find((x) => x.name === name)?.outputSlug ?? '';
  }, showName);
  const air = await context.newPage();
  await air.goto(`/output?production=${encodeURIComponent(output)}&debug=1`);
  await expect(air.locator('pre')).toContainText('realtime:', { timeout: 60_000 });
  const airPlays = () => air.evaluate(() => Number(document.body.getAttribute('data-plays')));
  const onOutput = () => air.locator('iframe').first().contentFrame().locator('body').evaluate((body) => {
    const main = (window as unknown as { noacgMachineState: () => { groups: { main: string } } }).noacgMachineState().groups.main;
    return main === 'off' ? 'off' : `${main}: ${body.querySelector('#f0')?.textContent}`;
  }, undefined, { timeout: 2_000 }).catch(() => 'none');

  let cut = false;
  const sockets: { close: () => Promise<void> }[] = [];
  let followerLevel: () => Promise<void> = async () => {};
  const op = await openSecondProductionPage(page, showId, {
    prepare: async (tab) => {
      followerLevel = await watchLogReads(tab);
      await tab.routeWebSocket(/\/realtime\//, (socket) => {
        if (cut) return void socket.close();
        socket.connectToServer();
        sockets.push(socket);
      });
    },
  });
  const net = await context.newCDPSession(op);
  const connected = (on: boolean) => net.send('Network.emulateNetworkConditions', { offline: !on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const chip = op.getByTestId('live-cue-chip');
  const out = op.getByTestId('verb-out');
  const note = op.getByTestId('production-note');

  for (const { folder, guest, again } of [
    { folder: 0, guest: 'First Guest', again: false },
    { folder: 1, guest: 'Second Guest', again: false },
    { folder: 0, guest: 'First Guest', again: true },
  ]) {
    await op.getByTestId('select-folder').nth(folder).click();
    await followerLevel();
    await expect(out).toBeDisabled();
    const plays = await airPlays();
    await op.route(/\/rpc\/control_send_seq/, async (route) => {
      if (cut) return route.abort('internetdisconnected');
      cut = true;
      for (const socket of sockets) await socket.close();
      await connected(false); // before the Take is logged: a page that reads its own row back knows that it landed
      await route.fetch();
      await route.abort('internetdisconnected');
    });
    await op.getByTestId('verb-take').click();
    await expect.poll(airPlays, { timeout: 20_000 }).toBe(plays + 1);
    await expect(note.filter({ hasText: 'may have reached air; not confirmed' })).toHaveCount(1, { timeout: 30_000 });
    await expect(chip).toContainText('nothing on air');
    await expect(out, 'it may be on air, so it can be taken off').toBeEnabled();
    await out.click();
    await expect(note.filter({ hasText: 'Waiting for the answer about' })).toHaveCount(1);
    await op.waitForTimeout(5000);
    expect(await onOutput(), 'the Out has not left yet').toBe(`enter: ${guest}`);
    if (again) {
      // The same folder, taken again on the other screen.
      await page.getByTestId('select-folder').nth(folder).click();
      await expect(page.getByTestId('live-cue-chip')).toContainText('on air:');
      await page.getByTestId('verb-out').click();
      await expect.poll(onOutput, { timeout: 20_000 }).toBe('off');
      await page.getByTestId('verb-take').click();
      await expect.poll(airPlays, { timeout: 20_000 }).toBe(plays + 2);
    }
    await op.unroute(/\/rpc\/control_send_seq/);
    cut = false;
    await connected(true);
    if (again) {
      await expect(note.filter({ hasText: 'did not take all of it off' })).toHaveCount(1, { timeout: 60_000 });
      await expect(chip).toContainText('on air:', { timeout: 30_000 });
      await op.waitForTimeout(8000); // longer than a held press waits between two copies
      expect(await onOutput(), 'the newer Take stays on air').toBe(`enter: ${guest}`);
      expect(await airPlays()).toBe(plays + 2);
      await expect(out).toBeEnabled();
      break;
    }
    await expect.poll(onOutput, { timeout: 60_000 }).toBe('off');
    await expect(note.filter({ hasText: '✓ Out:' })).toHaveCount(1, { timeout: 20_000 });
    await expect(chip).toContainText('nothing on air');
    await expect(out).toBeDisabled();
    expect(await airPlays()).toBe(plays + 1);
  }

  await op.close();
  await air.close();
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});
