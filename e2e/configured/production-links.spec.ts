// covers: src/components/home/{ProductionLinks.tsx,StopPublishing.tsx,useProductionPublish.ts}, supabase/migrations/0040_production_url_identity.sql
// covers: src/components/home/sections/ProductionsSection.tsx, src/control/{publishedTidy.ts,publishedUse.ts}
// covers: src/model/profile.ts, supabase/migrations/0058_control_profile.sql

import { randomUUID } from 'node:crypto';
import { publishProduction } from '../_publish';
import { test, expect, type Route } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { clearPublishedShows, haveCreds, openSecondProductionPage, serviceRoleKey, settleSync, signIn, SUPABASE_URL } from './_helpers';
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

test('unpublishing and publishing again keeps every capability URL, and each publish writes the control profile', async ({ page }) => {
  test.setTimeout(180_000);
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
  // the press is refused while an output reports or a graphic is on air, and asked about when
  // neither is so (#4387).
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
  await expect(card.getByTestId('production-badge')).toHaveText('● Live');
  await expect(card.getByTestId('production-last-use')).toHaveText('Last used today');
  const stop = async () => {
    await card.getByRole('button', { name: `More actions for ${showName}` }).click();
    await page.getByTestId('stop-publishing').click();
  };
  const refusal = card.getByTestId('stop-publishing-error');
  const ask = card.getByTestId('stop-publishing-ask');
  await stop();
  await expect(refusal).toContainText('You can stop publishing once every output has been closed for 8 minutes.');
  await expect(ask).toHaveCount(0);
  expect(await publishedRowCount(), 'a refused stop leaves the publication').toBe(1);

  // Closed for an hour with a graphic still up, as the server's heads have it: refused, with the way out.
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
  await setOutputSeen(hourAgo());
  expect(await send('play', 1)).toBe(true);
  await stop();
  await expect(refusal).toContainText('Take every graphic off in the production, OBS scene graphics included, and then you can stop publishing.');
  await expect(ask).toHaveCount(0);

  // Off air again: the question, and Cancel leaves everything up.
  expect(await send('stop', 2)).toBe(true);
  await stop();
  await expect(ask).toContainText('NoaCG has no graphic on air');
  await expect(ask).toContainText('An output that lost its connection can still show a graphic');
  await expect(refusal).toHaveCount(0);
  await ask.getByTestId('stop-publishing-cancel').click();
  await expect(ask).toHaveCount(0);
  expect(await publishedRowCount(), 'the question alone stops nothing').toBe(1);

  // An output that comes back while the question stands refuses the press of "Stop anyway".
  await stop();
  await expect(ask).toBeVisible();
  await setOutputSeen(new Date().toISOString());
  await ask.getByTestId('stop-publishing-anyway').click();
  await expect(refusal).toContainText('closed for 8 minutes');
  expect(await publishedRowCount(), 'a reporting output keeps the publication').toBe(1);

  // Silent again: "Stop anyway" goes through.
  await setOutputSeen(hourAgo());
  await stop();
  await ask.getByTestId('stop-publishing-anyway').click();
  await expect(card.getByTestId('production-badge')).toHaveText('Idle');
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
  await expect(card.getByTestId('production-delete-error')).toContainText('Its output may still be open');
  expect(await publishedRowCount(), 'a refused delete leaves the publication').toBe(1);
  expect(await send('play', 3)).toBe(true);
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

test('stop publishing on the production page asks first, clears every open page, and the next publish has the same links (#5031)', async ({ page }) => {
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
  const seen = async (at: number) => {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/control_shows?id=eq.${id}`, {
      method: 'PATCH',
      headers: { apikey: serviceRoleKey(), authorization: `Bearer ${serviceRoleKey()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ output_seen_at: new Date(at).toISOString() }),
    });
    expect(res.status, 'the service role stamps the heartbeat').toBeLessThan(300);
  };
  const press = async () => {
    await page.getByTestId('publish-menu').click();
    await page.getByTestId('page-stop-publishing').click();
  };
  const ask = page.getByTestId('page-stop-ask');
  await page.getByTestId('verb-take').click();
  for (const p of [page, other]) await expect(p.getByTestId('live-cue-chip')).toContainText('on air:', { timeout: 30_000 });

  // An output is open: refused, as on Home.
  await seen(Date.now());
  await press();
  await expect(page.getByTestId('page-stop-refused')).toContainText('once every output has been closed for 8 minutes');
  await page.getByTestId('page-stop-no').click();

  // Silent for more than a day: the question names what is on air and what goes. Keep changes nothing.
  await seen(Date.now() - 26 * 60 * 60_000);
  await press();
  await expect(ask).toContainText('still has "Hairline" on air');
  await expect(ask).toContainText('questions and votes and the live data are deleted');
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

  // The delete lands and its answer is lost: the page looks, and knows that it stopped.
  const lost = async (route: Route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    await route.fetch();
    await route.abort();
  };
  await page.route(/\/rest\/v1\/control_shows/, lost);
  await press();
  await page.getByTestId('page-stop-yes').click();
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'false', { timeout: 30_000 });
  await page.unroute(/\/rest\/v1\/control_shows/, lost);
  await expect(page.getByTestId('production-note')).toContainText('Not published any more');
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
});
