// covers: src/components/home/{ProductionLinks.tsx,StopPublishing.tsx,useProductionPublish.ts}, supabase/migrations/0040_production_url_identity.sql
// covers: src/components/home/sections/ProductionsSection.tsx, src/control/{publishedTidy.ts,publishedUse.ts,stopFlow.ts}
// covers: supabase/migrations/0207_control_show_stop.sql
// covers: src/output/main.ts, src/control/outputRecovery.ts
// covers: src/model/profile.ts, supabase/migrations/0058_control_profile.sql

import { randomUUID } from 'node:crypto';
import { publishProduction } from '../_publish';
import { test, expect, type Page, type Route } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { clearPublishedShows, haveCreds, openSecondProductionPage, serviceRoleKey, settleSync, signIn, SUPABASE_URL } from './_helpers';
import { openOutput } from './_homeIce';
import { shutStatusPanel } from './_panel';

// A PRODUCTION'S URLS OUTLIVE UNPUBLISHING (docs/CLOUD_PLAYOUT.md §3, migration 0040).
//
// Setup › Links… is where the links are read. Publishing stops from the productions list, with
// "Stop publishing" (#2304), which is the first walk below, and from the menu beside Publish on the
// production page (#5031), which is the second; the database claim is still the one that matters.
//
// The output URL is pasted once into a CasparCG template or an OBS browser source and then left
// alone for the life of the production — so the one thing it may never do is move. It used to:
// unpublish DELETED the control_shows row and re-publishing re-minted every slug from its column
// default, which is the mechanism behind the unexplained "the CasparCG URL stopped working"
// report in student-release acceptance round 2.
//
// This lives in the configured suite because it is a claim about the DATABASE. Offline there is
// no row to delete, no trigger to fire and no slug to compare — the only honest proof runs the
// real publish/unpublish path against the real backend. It also fails, correctly, against a
// project that has not had 0040 applied yet.
//
// THE CONTROL PROFILE RIDES THE SAME TWO PUBLISHES (issue #2365, migration 0058): the first,
// with no profile, writes `{}`; the second, after a profile is set, writes its canonical form.
// Read straight from `control_shows.profile` with the service role, so a publish that silently
// stopped writing the column fails here rather than only on the operator's panel.

test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset — configured-mode spec');

test('unpublishing and publishing again keeps every capability URL, each publish writes the control profile, and an output cut off meanwhile gives its old picture to no other', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await page.keyboard.press('Escape'); // the wizard signIn leaves open — not this walk
  // Shows SYNC, so a failed earlier run can leave a published production behind whose slugs
  // would shadow this one's. Start from an empty set.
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
  // bootstrapGraphic's `name` is the CATALOG DESIGN to build from, not the project's own name -
  // "Link Keeper" is this spec's production, named below. Passing it here asked the catalog
  // for a design that has never existed, so this walk threw before it reached the claim.
  await bootstrapGraphic(page);
  // Answer the analytics prompt, as a real operator does once on a first visit. A notice loses to
  // a popover (the layer scale in src/styles/base.css, pinned by e2e/overlay-layers.spec.ts), so
  // this is a step, not a dodge.
  const consent = page.getByTestId('analytics-consent');
  if (await consent.isVisible().catch(() => false)) {
    await consent.getByRole('button', { name: 'No thanks' }).click();
  }

  const showName = `Link Keeper ${Date.now()}`;
  await openProductionWithCurrent(page, showName);

  /** The four addresses as the app itself knows them, read back off the synced show record. */
  const capabilities = () =>
    page.evaluate(async (name) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const s = loadShows().find((x) => x.name === name);
      return {
        control: s?.hostedSlug ?? null,
        output: s?.outputSlug ?? null,
        join: s?.joinSlug ?? null,
        presenter: s?.presenterSlug ?? null,
      };
    }, showName);
  const showId = await page.evaluate(async (name) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((x) => x.name === name)!.id, showName);
  /** `control_shows.profile` as stored, read with the service role rather than through the app. */
  const storedProfile = async () => {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/control_shows?id=eq.${showId}&select=profile`, {
      headers: { apikey: serviceRoleKey(), authorization: `Bearer ${serviceRoleKey()}` },
    });
    expect(res.status, 'the service role reads the published row').toBe(200);
    const rows = (await res.json()) as { profile: unknown }[];
    expect(rows, 'one published row').toHaveLength(1);
    return rows[0].profile;
  };

  await publishProduction(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  // The first publish opens the Playout panel; Escape closes it.
  const panel = page.getByTestId('production-status-panel');
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  /** The links as Setup › Links… shows them. */
  const shownLinks = async () => {
    await page.getByTestId('production-setup').click();
    await page.getByTestId('setup-links').click();
    const dialog = page.getByTestId('production-links');
    await expect(dialog).toBeVisible();
    const read = async (id: string) => (await dialog.getByTestId(id).locator('code').textContent())?.trim() ?? '';
    await expect(dialog.getByTestId('control-url')).toHaveCount(0);
    const shown = { presenter: await read('presenter-url'), join: await read('join-url') };
    await dialog.getByTestId('production-links-close').click();
    await expect(dialog).toBeHidden();
    return shown;
  };

  const first = await capabilities();
  expect(first.control).toBeTruthy();
  expect(first.output).toBeTruthy();
  expect(first.join).toBeTruthy();
  expect(first.presenter).toBeTruthy();
  // No profile on the production: the column holds the empty object, never null.
  expect(await storedProfile()).toEqual({});
  const firstShown = await shownLinks();
  // A slug can hold "+", which a URL carries encoded.
  expect(decodeURIComponent(firstShown.presenter)).toContain(first.presenter!);

  // STOP PUBLISHING FROM THE PRODUCTIONS LIST (#2304): the card says when it was last used, and
  // the press always asks and then does what was chosen, whatever is open or on air (#5041).
  /** The renderer's heartbeat, set with the service role as a check-in would. */
  const setOutputSeen = async (at: string) => {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/control_shows?id=eq.${showId}`, {
      method: 'PATCH',
      headers: { apikey: serviceRoleKey(), authorization: `Bearer ${serviceRoleKey()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ output_seen_at: at }),
    });
    expect(res.status, 'the service role stamps the heartbeat').toBeLessThan(300);
  };
  const publishedRowCount = async () => {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/control_shows?id=eq.${showId}&select=id`, {
      headers: { apikey: serviceRoleKey(), authorization: `Bearer ${serviceRoleKey()}` },
    });
    return ((await res.json()) as unknown[]).length;
  };
  await setOutputSeen(new Date().toISOString());
  await page.goto('/app#/home/productions');
  const card = page.getByTestId(`production-row-${showId}`);
  await expect(card.getByTestId('production-badge')).toHaveText('Published');
  await expect(card.getByTestId('production-last-use')).toHaveText('Last used today');
  const stop = async () => {
    await card.getByRole('button', { name: `More actions for ${showName}` }).click();
    await page.getByTestId('stop-publishing').click();
  };
  const ask = card.getByTestId('stop-publishing-ask');
  const keep = ask.getByTestId('stop-publishing-no');
  const yes = ask.getByTestId('stop-publishing-yes');
  // An output is open and nothing is on air: the question says both, and keeping changes nothing.
  await stop();
  await expect(ask).toContainText('NoaCG has no graphic on air. An output is open: last report');
  await expect(yes).toHaveText('Stop publishing');
  await keep.click();
  await expect(ask).toHaveCount(0);
  expect(await publishedRowCount(), 'the question alone stops nothing').toBe(1);

  const hourAgo = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const sender = randomUUID();
  const send = (t: 'play' | 'stop', press: number) => page.evaluate(async ([slug, id, verb, from, n]) => {
    const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const graphic = loadShows().find((x) => x.id === id)!.graphics[0].name;
    const { data, error } = await (await getSupabase())!.rpc('control_send_seq', {
      p_slug: slug,
      p_items: [{ graphic, msg: { t: verb } }],
      p_sender: { id: from, press: n, base: {} },
    });
    return error?.message ?? (data as { ok?: boolean }).ok;
  }, [first.control!, showId, t, sender, press] as const);
  // Closed for an hour with a graphic still up, as the server's heads have it: named, with the way to clear it.
  await setOutputSeen(hourAgo());
  expect(await send('play', 1)).toBe(true);
  await stop();
  await expect(ask).toContainText(/^NoaCG has ".+" on air\. If you stop, it leaves the air and the output should stay empty\./);
  await expect(ask).toContainText('to clear it, publish again and press All out');
  await expect(yes).toHaveText('Take off air and stop');
  await expect(keep).toHaveClass(/primary/);
  await keep.click();

  // Taken while the question stands: a graphic that it did not name is a new question.
  expect(await send('stop', 2)).toBe(true);
  await stop();
  await expect(ask).toContainText('NoaCG has no graphic on air');
  expect(await send('play', 3)).toBe(true);
  await yes.click();
  await expect(ask).toContainText(/^NoaCG has ".+" on air/);
  expect(await publishedRowCount(), 'a new question stops nothing').toBe(1);

  // Nobody else may stop it, whatever they know of it: signed out, the function is not theirs to call.
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY ?? '';
  const outsider = await fetch(`${SUPABASE_URL}/rest/v1/rpc/control_show_stop`, {
    method: 'POST',
    headers: { apikey: anonKey, authorization: `Bearer ${anonKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ p_show: showId, p_created: new Date().toISOString(), p_force: true }),
  });
  expect(outsider.status, 'signed out').toBe(401);

  // An output shows the graphic and then loses its network, picture and all (#4859). The context's offline
  // switch leaves an open socket open, so that one is cut here, before the stop sends its Outs.
  /** Where the graphic stands on an output: "off", or a state of its entrance. */
  const poseOn = (air: Page) => air.frameLocator('iframe').locator('body').evaluate(() => (window as unknown as { noacgMachineState: () => { groups: { main: string } } }).noacgMachineState().groups.main).catch(() => 'none');
  let connected = true;
  const sockets: { close: () => Promise<void> }[] = [];
  const cutOff = await openOutput(browser, first.output!, (air) => air.routeWebSocket(/\/realtime\//, (socket) => {
    if (!connected) return void socket.close();
    socket.connectToServer();
    sockets.push(socket);
  }));
  await expect.poll(() => poseOn(cutOff), { timeout: 30_000 }).not.toMatch(/^(off|none)$/);
  await cutOff.waitForTimeout(1_000); // the entrance is over
  const airPose = await poseOn(cutOff);
  /** What the outputs last reported of the graphic, as the server keeps it. */
  const reported = () => page.evaluate(async ([slug, id]) => {
    const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { data } = await (await getSupabase())!.rpc('control_show_resolve', { p_slug: slug });
    const name = loadShows().find((x) => x.id === id)!.graphics[0].name;
    return (data as { live?: Record<string, { state?: { groups?: Record<string, string>; run?: unknown } | null }> }).live?.[name]?.state ?? null;
  }, [first.control!, showId] as const);
  // Its report of that has landed: one still waiting could leave after the republish, before the page
  // hears of the new log. An output that starts reads such a report by its log (monitor-replay.test.mjs).
  await expect.poll(async () => (await reported())?.groups?.main, { timeout: 30_000 }).toBe(airPose);
  connected = false;
  await cutOff.context().setOffline(true);
  for (const socket of sockets) await socket.close();
  await setOutputSeen(hourAgo());

  await yes.click();
  await expect(card.getByTestId('production-badge')).toHaveText('Not published');
  await expect(card.getByTestId('stop-publishing-error')).toHaveCount(0);
  await expect(card.getByTestId('production-last-use')).toHaveCount(0);
  expect(await publishedRowCount(), 'the publication is gone').toBe(0);
  await card.getByTestId('open-production').click();
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'false', { timeout: 30_000 });
  // The published capabilities are gone from the local record; the reserved audience pair is
  // deliberately kept, which is what stops the readable join name being re-derived below.
  const between = await capabilities();
  expect(between.control).toBeNull();
  expect(between.output).toBeNull();

  // A profile, handed over out of canonical order and with entries that say nothing, which the
  // setter and the publish must not store.
  const graphicName = await page.evaluate(async (id) => {
    const S = await __noacgImport('/src/model/shows.ts');
    const show = S.loadShows().find((x) => x.id === id)!;
    const name = show.graphics[0].name;
    const set = S.setShowProfile(id, {
      v: 1,
      arrange: { [name]: { out: { pinned: true, hidden: false, name: 'Clear' }, in: { section: 'Main', order: 2 }, quiet: {} } },
      pinnedGraphics: [name],
    });
    if (set.refused) throw new Error('the profile was refused');
    return name;
  }, showId);

  await publishProduction(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();

  expect(await capabilities()).toEqual(first);
  // jsonb keeps no key order, so this compares content: the empty entry and `hidden: false` gone.
  expect(await storedProfile(), 'the canonical profile, as published').toStrictEqual({
    v: 1,
    arrange: { [graphicName]: { in: { order: 2, section: 'Main' }, out: { name: 'Clear', pinned: true } } },
    pinnedGraphics: [graphicName],
  });
  expect(await shownLinks()).toEqual(firstShown);

  // THE CUT-OFF OUTPUT COMES BACK (#4859): it keeps its picture, says what it holds in the new log, and
  // never that it is on air, so no other output puts the old graphic up when it starts again.
  expect(await poseOn(cutOff), 'it heard no Out').toBe(airPose);
  connected = true;
  await cutOff.context().setOffline(false);
  // A forced report waits up to 21 s, after the page has found its network again.
  await expect.poll(async () => !!(await reported())?.run, { timeout: 70_000 }).toBe(true);
  expect((await reported())!.groups, 'never that it is on air').toBeUndefined();
  expect(await poseOn(cutOff), 'nothing changes on its own picture').toBe(airPose);
  const other = await openOutput(browser, first.output!);
  await other.waitForTimeout(2_000); // the boot has settled: nothing came up after it read the report
  expect(await poseOn(other), 'the old graphic is on no other output').toBe('off');
  // A Take in the new log is on air as ever, and a reload brings it back.
  expect(await send('play', 4)).toBe(true);
  await expect.poll(async () => (await reported())?.groups?.main, { timeout: 20_000 }).toBe(airPose);
  await other.reload();
  await expect.poll(() => poseOn(other), { timeout: 30_000 }).toBe(airPose);
  expect(await send('stop', 5)).toBe(true);
  await expect.poll(() => poseOn(cutOff), { timeout: 20_000 }).not.toBe(airPose);
  for (const air of [cutOff, other]) await air.context().close();

  // DELETE (#4405): refused only while an output is open. A production still published, with a graphic
  // left on, goes on the one question once its output has been closed for a while.
  await page.goto('/app#/home/productions');
  const remove = async () => {
    await card.getByRole('button', { name: `Delete ${showName}` }).click();
    await expect(card.getByTestId('production-delete-confirm')).toHaveText('Delete and unpublish?');
    await card.getByTestId('production-delete-confirm').click();
  };
  await setOutputSeen(new Date().toISOString());
  await remove();
  await expect(card.getByTestId('production-delete-error')).toContainText('or stop publishing first');
  expect(await publishedRowCount(), 'a refused delete leaves the publication').toBe(1);
  expect(await send('play', 6)).toBe(true);
  await setOutputSeen(hourAgo());
  await remove();
  await expect(card).toHaveCount(0);
  expect(await publishedRowCount(), 'the publication went with the production').toBe(0);

  // Teardown: this account is shared by the live suite, and a reserved join name is reserved for
  // good — leaving published productions behind would collide with the next run.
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
});

test('stop publishing on the production page takes the graphic off the open output, clears every page, and the next publish has the same links (#5031, #5041)', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const id = await openProductionWithCurrent(page, `Stop here ${Date.now()}`);
  await expect(page.getByTestId('publish-menu')).toHaveCount(0);
  await publishProduction(page);
  await shutStatusPanel(page);
  const outputSlug = () => page.evaluate(async (key) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === key)?.outputSlug ?? null, id);
  const slug = await outputSlug();
  expect(slug).toBeTruthy();
  const other = await openSecondProductionPage(page, id);
  // A real output, as a playout program opens it.
  const air = await openOutput(browser, slug!);
  /** Where the graphic stands on the output. */
  const onOutput = async () => {
    for (const f of air.frames()) {
      const main = await f.evaluate(() => (window as unknown as { noacgMachineState?: () => { groups?: Record<string, string> } }).noacgMachineState?.()?.groups?.main ?? null).catch(() => null);
      if (main) return main;
    }
    return null;
  };
  const press = async () => {
    await page.getByTestId('publish-menu').click();
    await page.getByTestId('page-stop-publishing').click();
  };
  const ask = page.getByTestId('page-stop-ask');
  await page.getByTestId('verb-take').click();
  for (const p of [page, other]) await expect(p.getByTestId('live-cue-chip')).toContainText('on air:', { timeout: 30_000 });

  await expect.poll(onOutput, { timeout: 30_000 }).not.toBe('off');
  await expect.poll(onOutput).toBeTruthy();

  // The question names what is on air, what a viewer sees and what goes. Keep changes nothing.
  await press();
  await expect(ask).toContainText('NoaCG has "Hairline" on air');
  await expect(ask).toContainText('An output is open: last report');
  await expect(ask).toContainText('questions and votes and the live data are deleted');
  // Keeping it published is the button that stands out, filled as the app's primary.
  await expect(page.getByTestId('page-stop-no')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  // It lies on the screen and over none of the buttons that a show needs, on a narrow window as well.
  for (const width of [1280, 1000]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(async () => {
      const box = (await page.locator('.pd-stop-ask').boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      for (const verb of ['verb-take', 'verb-out', 'verb-out-all']) {
        const b = (await page.getByTestId(verb).boundingBox())!;
        expect(box.x + box.width <= b.x || b.x + b.width <= box.x || box.y + box.height <= b.y || b.y + b.height <= box.y, `${verb} at ${width}`).toBe(true);
      }
    }).toPass({ timeout: 5_000 });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByTestId('page-stop-no').click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true');

  // Yes: the output takes it off, says so, and only then the publication goes. The answer is lost, and
  // the page looks and knows that it stopped.
  const lost = async (route: Route) => {
    await route.fetch();
    await route.abort();
  };
  await page.route(/\/rpc\/control_show_stop/, lost);
  await press();
  await page.getByTestId('page-stop-yes').click();
  await expect(page.getByTestId('page-stop-yes')).toHaveText('Waiting for the output…', { timeout: 15_000 });
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'false', { timeout: 60_000 });
  expect(await onOutput(), 'off air before the publication went').toBe('off');
  await page.unroute(/\/rpc\/control_show_stop/, lost);
  await expect(page.getByTestId('production-note')).toContainText('Not published any more. Publish again');
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await expect(page.getByTestId('publish-menu')).toHaveCount(0);
  // Another device hears of it when its page next looks at the cloud, as with every change of the record.
  await settleSync(page);
  await expect(async () => {
    await other.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(other.getByTestId('live-cue-chip')).toContainText('nothing on air', { timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  await expect(other.getByTestId('publish-menu')).toHaveCount(0);
  expect(await outputSlug()).toBeNull();

  // Publish again, from the page that did not stop it: once is enough, and the links are the same.
  await publishProduction(other);
  await expect(other.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  await expect(other.getByTestId('live-cue-chip')).toContainText('nothing on air');
  await settleSync(other);
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    expect(await outputSlug(), 'the same output link').toBe(slug);
  }).toPass({ timeout: 60_000 });
  expect(await onOutput(), 'the output stays empty').toBe('off');

  // A text corrected while it is stopped reaches a page that never noticed the stop, once it is
  // published again (#5070): that page follows the new log at the same address.
  await settleSync(page);
  await press();
  await page.getByTestId('page-stop-yes').click();
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'false', { timeout: 60_000 });
  await page.getByTestId('cue-field-f0').fill('Corrected Name');
  await settleSync(page);
  await expect(other.getByTestId('cue-field-f0')).not.toHaveValue('Corrected Name');
  await publishProduction(page);
  await expect(other.getByTestId('cue-field-f0')).toHaveValue('Corrected Name', { timeout: 30_000 });
});
