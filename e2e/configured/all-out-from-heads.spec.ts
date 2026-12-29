// covers: src/control/{allOut,seqSend}.ts, src/components/home/ProductionPage.tsx
// covers: src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/components/home/ProductionShell.tsx
// covers: src/components/home/useProductionPublish.ts
// covers: src/control/airState.ts, src/control/sessionWire.ts
// covers: src/control/graphicVerbs.ts, src/control/verbDispatch.ts, src/control/verbView.ts
// covers: src/control/markerSender.ts, src/control/hostedControl.ts
// covers: src/control/cueDraft.ts
// covers: api/_lib/me/productions.ts
//
// ALL OUT CLEARS WHAT THE SERVER SAYS IS ON (docs/work-specs/playout-workflow-simplification D11,
// AC-13). The production page used to clear only the graphics its own list had a cue marker for,
// and with an empty list it sent nothing at all: a graphic put on air with no marker (an older
// build, a stale client, a marker lost on the way) stayed on every output while the panic control
// did nothing. The server's heads (migration 0069, 0071) know what is on, so All out clears those
// too, reads "Clearing…" until the heads say each is off, and names any that is not. A second
// production page on the same production follows the same rule.
//
// WHAT AN AGENT READS (`noacg productions`, api/_lib/me/productions.ts) says the same at each step:
// the graphic up without a cue, nothing after All out, then a cue with the texts the output reports.
//
// It lives in the configured suite because the heads are the database's: offline there is no head
// to read and no stop for the server to record.

import { publishProduction } from '../_publish';
import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { serviceRoleKey, SUPABASE_URL, clearPublishedShows, haveCreds, openSecondProductionPage, signIn, unpublishForCleanup, wipeMyGraphics } from './_helpers';

test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset — configured-mode spec');

test('All out clears a graphic the server says is on that this page holds no cue for', async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  await bootstrapGraphic(page, { name: 'House Scorebug' });
  const showId = await openProductionWithCurrent(page, `All out ${Date.now()}`);
  await publishProduction(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  await page.keyboard.press('Escape');
  const admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
  const headOn = async (graphic: string) => {
    const { data } = await admin.from('control_heads').select('graphics').eq('show_id', showId).single();
    return ((data?.graphics ?? {}) as Record<string, { on?: boolean }>)[graphic]?.on ?? false;
  };

  /** The production as `GET /api/me/productions` answers it for this account. */
  const read = () =>
    page.evaluate(async (id) => {
      const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
      const token = (await (await getSupabase())!.auth.getSession()).data.session!.access_token;
      const answer = await fetch(`/api/me/productions?id=${id}`, { headers: { authorization: `Bearer ${token}` } });
      return ((await answer.json()).production ?? {}) as {
        published: boolean;
        rundown: Array<{ id: string; label: string; values: Record<string, string> }>;
        onAir: Array<{ graphic: string; cue?: { id: string; label: string }; showing?: Record<string, string> }>;
      };
    }, showId);
  // The record reaches the account with the page's next sync, a moment after the publish.
  await expect.poll(read, { timeout: 30_000 }).toMatchObject({ published: true, onAir: [] });

  // Nothing is on, and the panic control is still there to press once published.
  await expect(page.getByTestId('verb-out-all')).toBeEnabled();

  // A graphic goes on air with no cue marker: a bare play, as an older build or a stale client
  // could send it. This page's list never hears of it.
  const playBare = () =>
    page.evaluate(async (id) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const { sendControlVerb } = await __noacgImport('/src/control/hostedControl.ts');
      const show = loadShows().find((s) => s.id === id)!;
      const name = show.graphics[0].name;
      await sendControlVerb({ slug: show.hostedSlug!, showId: show.id, items: [{ graphic: name, msg: { t: 'play' } }] });
      return { graphic: name, slug: show.hostedSlug! };
    }, showId);
  const { graphic, slug } = await playBare();
  await expect.poll(() => headOn(graphic), { timeout: 20_000 }).toBe(true);
  const played = await read();
  expect(played.onAir).toMatchObject([{ graphic }]);
  expect(played.onAir[0].cue, 'played without a cue').toBeUndefined();
  expect(JSON.stringify(played), 'the control link operates the show, so it is never answered').not.toContain(slug);
  await expect(page.getByTestId('cue-list').locator('.pd-tag.air')).toHaveCount(0);

  // All out clears it anyway, and says so only once the head agrees.
  await page.getByTestId('verb-out-all').click();
  await expect.poll(() => headOn(graphic), { timeout: 20_000 }).toBe(false);
  await expect(page.getByTestId('verb-out-all')).toHaveText('■ All out', { timeout: 10_000 });
  await expect(page.getByTestId('production-note').filter({ hasText: 'did not clear' })).toHaveCount(0);
  expect((await read()).onAir).toEqual([]);

  // A SECOND PRODUCTION PAGE on the same production: pressable with nothing it knows of up, and
  // the same graphic, put on air bare again, comes off from there too.
  await playBare();
  await expect.poll(() => headOn(graphic), { timeout: 20_000 }).toBe(true);
  const other = await openSecondProductionPage(page, showId);
  await expect(other.getByTestId('cue-list').locator('.pd-tag.air')).toHaveCount(0);
  await expect(other.getByTestId('verb-out-all')).toBeEnabled();
  await other.getByTestId('verb-out-all').click();
  await expect.poll(() => headOn(graphic), { timeout: 20_000 }).toBe(false);
  await expect(other.getByTestId('verb-out-all')).toHaveText('■ All out', { timeout: 10_000 });
  await other.close();

  // An ordinary Take, read back with the cue it was taken from.
  await page.getByTestId('verb-take').click();
  await expect.poll(() => headOn(graphic), { timeout: 20_000 }).toBe(true);
  const taken = await read();
  expect(taken.onAir).toMatchObject([{ graphic, cue: { id: taken.rundown[0].id, label: taken.rundown[0].label } }]);

  await unpublishForCleanup(page);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});

test('All out also takes off a graphic whose Take has no answer yet, and leaves up what another page put on air after it (#5089, #5092)', async ({ page, context }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { name: 'Hairline' });
  const showId = await openProductionWithCurrent(page, `All out in doubt ${Date.now()}`);
  await page.evaluate(async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { error } = m.addGraphicToShow(id, { ...useTemplateStore.getState().template, name: 'Strap 2' });
    if (error) throw new Error(error);
    m.loadShows().find((s) => s.id === id)!.graphics.forEach((g, i) => m.setShowGraphicLayer(id, g.id, i + 1));
    await commitDurableWrites();
  }, showId);
  await publishProduction(page);
  await page.keyboard.press('Escape');
  // What the server says is on, as the first page follows it: the second page is the one cut off.
  const on = () => page.evaluate(async (id) => {
    const { headsSay } = await __noacgImport('/src/control/hostedControl.ts');
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const heads = headsSay(loadShows().find((s) => s.id === id)!.hostedSlug!);
    return [...(heads ?? [])].filter(([, up]) => up).map(([graphic]) => graphic).sort().join(', ');
  }, showId);

  let cut = false;
  const sockets: { close: () => Promise<void> }[] = [];
  const op = await openSecondProductionPage(page, showId, {
    prepare: async (tab) => {
      await tab.routeWebSocket(/\/realtime\//, (socket) => {
        if (cut) return void socket.close();
        socket.connectToServer();
        sockets.push(socket);
      });
    },
  });
  const net = await context.newCDPSession(op);
  const connected = (up: boolean) => net.send('Network.emulateNetworkConditions', { offline: !up, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const take = async (cue: number) => {
    await op.getByTestId('select-cue').nth(cue).click();
    await op.getByTestId('verb-take').click();
  };
  const chip = op.getByTestId('live-cue-chip');

  for (const online of [true, false]) {
    await take(1);
    await expect.poll(on, { timeout: 20_000 }).toBe('Strap 2');
    await expect(chip).toContainText('on air:');
    // The next Take reaches the server and its answer does not come back: held here, or lost with the
    // connection. No row of it is heard either.
    let takes = 0;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await op.route(/\/rpc\/control_send_seq/, async (route) => {
      if (cut && !online) return route.abort('internetdisconnected');
      if (route.request().postDataJSON().p_sender.all_out) return route.continue();
      takes += 1;
      if (takes > 1) return void (await held, await route.abort('internetdisconnected').catch(() => {}));
      cut = true;
      for (const socket of sockets) await socket.close();
      await route.fetch();
      if (!online) await connected(false);
      else await held;
      await route.abort('internetdisconnected').catch(() => {});
    });
    await take(0);
    await expect.poll(on, { timeout: 20_000 }).toBe('Hairline, Strap 2');
    if (!online) await expect(op.getByTestId('production-note').filter({ hasText: 'may have reached air' })).toHaveCount(1, { timeout: 30_000 });
    await op.getByTestId('verb-out-all').click();
    if (!online) {
      await op.waitForTimeout(3000);
      expect(await on(), 'nothing has left yet').toBe('Hairline, Strap 2');
      await op.unroute(/\/rpc\/control_send_seq/);
      cut = false;
      await connected(true);
    }
    await expect.poll(on, { timeout: 60_000 }).toBe('');
    release();
    await op.unroute(/\/rpc\/control_send_seq/);
    cut = false;
    await op.waitForTimeout(8000); // longer than a held press waits between two copies
    expect(await on(), 'nothing comes back').toBe('');
    await expect(chip).toContainText('nothing on air');
    await expect(op.getByTestId('verb-out')).toBeDisabled();
    await expect(op.getByTestId('production-note').filter({ hasText: 'may have reached air' })).toHaveCount(0);
  }

  // Pressed without a connection; before it is back, the first page takes one graphic again.
  await take(0);
  await take(1);
  await expect.poll(on, { timeout: 20_000 }).toBe('Hairline, Strap 2');
  await expect(op.getByTestId('verb-out')).toBeEnabled();
  cut = true;
  for (const socket of sockets) await socket.close();
  await connected(false);
  await op.getByTestId('verb-out-all').click();
  await page.getByTestId('select-cue').nth(1).click();
  await page.getByTestId('verb-out').click();
  await expect.poll(on, { timeout: 20_000 }).toBe('Hairline');
  await op.waitForTimeout(6000); // later than the press by more than the 4 s of an ordinary send
  await page.getByTestId('verb-take').click();
  await expect.poll(on, { timeout: 20_000 }).toBe('Hairline, Strap 2');
  cut = false;
  await connected(true);
  await expect.poll(on, { timeout: 60_000 }).toBe('Strap 2');
  await expect(op.getByTestId('production-note').filter({ hasText: 'All out did not take Strap 2 off: another page put it on air meanwhile.' })).toHaveCount(1);
  await expect(chip).toContainText('Strap 2', { timeout: 40_000 });
  await op.waitForTimeout(8000);
  expect(await on(), 'it stays up').toBe('Strap 2');
  // With a working connection All out clears everything.
  await op.getByTestId('verb-out-all').click();
  await expect.poll(on, { timeout: 20_000 }).toBe('');
  await op.close();
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
});
