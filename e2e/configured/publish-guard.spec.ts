// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). Only a real backend holds a published version to guard.
//
// THE PUBLISH GUARD (docs/work-specs/publish-guard/spec.md). Two members: Anna edits a graphic in
// her library, takes it into the production with Update (live-publishing W2: the production's copy
// is the only truth) and publishes; Ben, whose page built its copy when the graphic was added, changes a
// cue and then a layer and publishes each time. Air keeps Anna's design, with Ben's cue and layer
// (AC-1, AC-3). One member, three states forced on the server row: a payload from before stamps is
// published over (AC-6), a newer design on air than the page holds stops the publish with nothing
// written (AC-4, G3), and a publish landing between the page's read and its write is pulled in and
// published over once (AC-2 at the same moment, G4).
// The Node half is scripts/readiness.test.mjs.
//
// THE PRODUCTION'S COPY IS THE ONLY TRUTH; OLD PAGES ONLY PLAY OUT (live-publishing W2, AC-2;
// docs/work-specs/live-publishing/designs/G1.md), the last describe. Migration 0115's guard is driven
// through the local gateway on every route, as a browser would: with the production-copies switch on,
// a signed-in write without the build mark is refused with "Reload this page to edit" on each
// production-authoring route and stores nothing, while a Pause, a heartbeat, another document kind,
// a marked write and the service role pass. Then it is walked in the app: a library edit and a broken
// record change nothing a publish carries; Update takes the newer design keeping the cue, the layer
// and the link; adoption leaves the production reading as published; an old-build page (a page whose
// requests lose the mark on the wire) cannot save, sync or publish, still Takes, and, reopened as a
// new page, its cue edit goes up while a design it pulled from the library is dropped. Its Node half
// is scripts/copy-settle.test.mjs, scripts/production-copies.test.mjs, scripts/sync-copy-settle.test.mjs.
// covers: supabase/migrations/0115_production_copies_guard.sql, src/backend/productionCopies.ts, src/backend/sync.ts, src/backend/syncController.ts, src/backend/teamProductions.ts
// covers: src/model/copySettle.ts, src/model/library.ts, src/control/copyAdoption.ts, src/components/home/useCopyAdoption.ts, src/components/home/CueEditor.tsx
// covers: src/control/payloadVersion.ts, src/control/hostedControl.ts, src/model/shows.ts, src/components/home/ProductionPage.tsx
// covers: src/control/liveCue.ts, src/control/cueItems.ts, src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/components/home/useProductionPublish.ts, src/components/home/useHeldPublication.ts
// covers: src/control/airState.ts, src/control/sessionWire.ts
// covers: src/control/graphicVerbs.ts, src/control/verbDispatch.ts, src/control/verbView.ts
// covers: src/control/cueDraft.ts
// AUTOMATIC UPDATES (live-publishing designs/G3.md, AC-4): the describe at the end.
// covers: supabase/migrations/0117_production_revision.sql, supabase/migrations/0118_publication_guard.sql
// covers: src/control/autoPublish.ts, src/control/publishRevision.ts, src/control/sendsInFlight.ts, src/backend/savedRevision.ts, src/components/home/useAutoPublish.ts
// covers: src/output/versionCheck.ts, src/output/payloadReader.ts, src/output/prepare.ts, src/output/main.ts, src/control/playoutStatus.ts
// ONLY WHAT CHANGED (live-publishing designs/G4.md, AC-5): the last test of that describe.
// covers: supabase/migrations/0119_record_patches.sql, supabase/migrations/0120_publication_parts.sql
// covers: src/backend/unitPatch.ts, src/backend/partialWrites.ts, src/backend/supabaseProvider.ts, src/backend/assets.ts, src/backend/productionAudio.ts, src/control/publishParts.ts

import { execSync, spawn } from 'node:child_process';
import { publishProduction } from '../_publish';
import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic } from '../_create';
import { awaitDurableReady, settleDurableWrites } from '../_durable';
import {
  clearPublishedShows,
  readyOf,
  receivedOf,
  E2E_TEAMMATE_EMAIL,
  E2E_TEAMMATE_PASSWORD,
  haveCreds,
  haveTeammateCreds,
  openSecondProductionPage,
  haveServiceKey,
  serviceRoleKey,
  signIn,
  signInAs,
  SUPABASE_URL,
  unpublishForCleanup,
  wipeMyGraphics,
} from './_helpers';
import { installDoor } from '../_door';
import { RED_AFTER_MS } from '../../src/control/autoPublish';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset - configured-mode spec');

/** The switch writes below use the service key: they run only against a local stack, so a shell
 *  whose variables name a hosted project can never turn a production setting. */
const LOCAL_STACK = haveServiceKey && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(SUPABASE_URL);

/** A catalog lower third, by its variant name (`bootstrapGraphic`), saved under that name. */
const STRAP = 'Hairline';

/** Bootstrap a catalog graphic and save it in the signed-in library. */
async function libraryGraphic(page: Page, name: string): Promise<void> {
  await bootstrapGraphic(page, { name });
  expect(
    await page.evaluate(async () => {
      const { createGraphic } = await __noacgImport('/src/model/library.ts');
      const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const { template } = useTemplateStore.getState();
      const { error } = createGraphic(template, { name: template.name });
      return error ?? (await commitDurableWrites());
    }),
  ).toBeFalsy();
}

/** A new production holding the named library graphic, opened on its page. */
async function productionWith(page: Page, name: string, graphic: string): Promise<string> {
  const showId = await page.evaluate(
    async ([showName, wanted]) => {
      const { createShowNamedChecked, addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
      const { loadGraphics } = await __noacgImport('/src/model/library.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const { show, error: notCreated } = createShowNamedChecked(showName);
      if (notCreated) throw new Error(notCreated);
      const doc = loadGraphics().find((g) => g.name === wanted);
      if (!doc) throw new Error(`no library graphic ${wanted}`);
      const { error } = addGraphicToShow(show.id, doc.template, { graphicId: doc.id });
      if (error) throw new Error(error);
      const failure = await commitDurableWrites();
      if (failure) throw new Error(failure);
      return show.id;
    },
    [name, graphic] as [string, string],
  );
  await page.goto(`/app#/production/${showId}`);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  return showId;
}

/** Edit the graphic's design in the library, as the editor's save does, then take it into the
 *  production with Update (live-publishing O4): the copy is what publishes. */
async function editInLibrary(page: Page, showId: string, graphic: string, note: string): Promise<void> {
  const edited = await page.evaluate(
    async ([id, name, comment]) => {
      const { loadShows, updateCopyFromLibrary } = await __noacgImport('/src/model/shows.ts');
      const { loadGraphics, newerLibraryDesign, resolveSavedGraphicDoc, updateGraphic } = await __noacgImport('/src/model/library.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const pooled = loadShows().find((s) => s.id === id)?.graphics.find((g) => g.name === name);
      const doc = pooled ? resolveSavedGraphicDoc(pooled, loadGraphics()) : undefined;
      if (!pooled || !doc) return false;
      const { error } = updateGraphic(doc.id, { template: { ...doc.template, css: `${doc.template.css}\n/* ${comment} */` } });
      if (error) return false;
      const newer = newerLibraryDesign(pooled, loadGraphics());
      if (!newer) return false;
      const updated = updateCopyFromLibrary(id, pooled.id, newer, pooled.savedAt);
      return !updated.error && !(await commitDurableWrites());
    },
    [showId, graphic, note] as [string, string, string],
  );
  expect(edited, `${graphic} is a library graphic of the production`).toBe(true);
}

interface Published {
  n: number;
  css: string;
  layer: number | null;
  digest: string | null;
  edited: string | null;
  values: string[];
}

/** The published row, read with this page's session. */
async function published(page: Page, showId: string, graphic: string): Promise<Published | null> {
  return page.evaluate(
    async ([id, name]) => {
      const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
      const sb = await getSupabase();
      // As an output reads it: a publish in parts leaves the `output` column as it was.
      const { data: row } = await sb!.from('control_shows').select('output_slug').eq('id', id).maybeSingle();
      const { data } = await sb!.rpc('control_output_by_slug', { p_output_slug: (row as { output_slug?: string } | null)?.output_slug ?? '' }).maybeSingle();
      type Out = { ver?: { n: number; g: Record<string, string>; t?: Record<string, string> }; graphics: { key: string; css: string; layer?: number }[]; cues: { graphic: string; values: Record<string, string> }[] };
      const output = (data as { output?: Out } | null)?.output;
      if (!output?.ver) return null;
      const spec = output.graphics.find((g) => g.key === name);
      return {
        n: output.ver.n,
        css: spec?.css ?? '',
        layer: spec?.layer ?? null,
        digest: output.ver.g[name] ?? null,
        edited: output.ver.t?.[name] ?? null,
        values: output.cues.filter((c) => c.graphic === name).map((c) => c.values.f0 ?? ''),
      };
    },
    [showId, graphic] as [string, string],
  );
}

/** Press the Playout panel's Publish changes, there whenever the production changed since its
 *  publish (the header's only when outputs need preparing, which a cue edit does not). */
/** Open the status panel and wait for it to offer Publish changes; answers the button. */
async function publishChangesOffered(page: Page) {
  const panel = page.getByTestId('production-status-panel');
  if (!(await panel.isVisible())) await page.getByTestId('production-status').click();
  const button = panel.getByTestId('panel-publish-changes');
  await expect(button).toBeVisible({ timeout: 20_000 });
  return button;
}

async function pressPublishChanges(page: Page): Promise<void> {
  await (await publishChangesOffered(page)).click();
  await page.keyboard.press('Escape');
}

/** Press Publish changes and wait until the row moves past `after`. */
async function publishChanges(page: Page, showId: string, after: number): Promise<Published> {
  await pressPublishChanges(page);
  await expect.poll(async () => (await published(page, showId, STRAP))?.n ?? 0, { timeout: 60_000 }).toBeGreaterThan(after);
  await expect(page.getByTestId('production-note').filter({ hasText: 'Publish failed' })).toHaveCount(0);
  return (await published(page, showId, STRAP))!;
}

/** Change the strap cue's text in the production record, as a saved cue edit does. (Typing in the
 *  cue editor holds a draft, which is not yet a change to publish.) */
async function typeCue(page: Page, showId: string, text: string): Promise<void> {
  const failure = await page.evaluate(
    async ([id, name, value]) => {
      const { loadShows, updateShowCueChecked } = await __noacgImport('/src/model/shows.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const show = loadShows().find((s) => s.id === id)!;
      const graphic = show.graphics.find((g) => g.name === name)!;
      const cue = (show.cues ?? []).find((c) => c.sourceId === graphic.id)!;
      const { error } = updateShowCueChecked(id, cue.id, { values: { ...cue.values, f0: value } });
      const answer = error ?? (await commitDurableWrites());
      await new Promise((r) => setTimeout(r));
      return answer;
    },
    [showId, STRAP, text] as [string, string, string],
  );
  expect(failure, 'the cue edit was saved').toBeFalsy();
}

test.describe('two members', () => {
  test.skip(!haveTeammateCreds, 'set E2E_TEAMMATE_EMAIL and E2E_TEAMMATE_PASSWORD for the two-person walk');

  test("a teammate's older copy never replaces the newer design, and their cue and layer still publish", async ({ browser }) => {
    test.setTimeout(360_000);
    const annaContext = await browser.newContext();
    await installDoor(annaContext);
    const benContext = await browser.newContext();
    await installDoor(benContext);
    const anna = await annaContext.newPage();
    const ben = await benContext.newPage();
    let teamId = '';
    let showId = '';
    try {
      await signIn(anna);
      await anna.keyboard.press('Escape');
      await clearPublishedShows(anna);
      await wipeMyGraphics(anna);
      await libraryGraphic(anna, STRAP);
      showId = await productionWith(anna, `Publish guard ${Date.now()}`, STRAP);
      // `E2E team ` prefix, so teams.spec.ts's sweep deletes it if this run dies mid-way.
      const team = await anna.evaluate(async (id) => {
        const { createTeam } = await __noacgImport('/src/backend/teams.ts');
        const { moveProductionToTeam } = await __noacgImport('/src/backend/teamProductions.ts');
        const { loadShows } = await __noacgImport('/src/model/shows.ts');
        const { team: made, error } = await createTeam(`E2E team guard ${Date.now()}`, 'Anna Owner');
        if (!made || error) throw new Error(error ?? 'no team');
        const show = loadShows().find((s) => s.id === id)!;
        // The team sync starts a moment after sign-in; until then a move answers that it needs one.
        for (let i = 0; ; i += 1) {
          const moved = await moveProductionToTeam(show, made.id);
          if (!moved.error) break;
          if (i > 40 || !/signed-in account/.test(moved.error)) throw new Error(moved.error);
          await new Promise((r) => setTimeout(r, 500));
        }
        return { id: made.id, code: made.joinCode };
      }, showId);
      teamId = team.id;
      await anna.reload();
      await expect(anna.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
      await publishProduction(anna);
      const first = (await published(anna, showId, STRAP))!;

      // Ben joins and opens the production: his page builds Strap from the copy made at the add.
      await signInAs(ben, E2E_TEAMMATE_EMAIL, E2E_TEAMMATE_PASSWORD);
      await ben.keyboard.press('Escape');
      await ben.evaluate(async (joinCode) => {
        const { joinTeamByCode } = await __noacgImport('/src/backend/teams.ts');
        const { refreshTeams } = await __noacgImport('/src/backend/teamProductions.ts');
        const { error } = await joinTeamByCode(joinCode, 'Ben Teammate');
        if (error) throw new Error(error);
        await refreshTeams();
      }, team.code);
      await ben.goto(`/app#/production/${showId}`);
      await expect(ben.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });

      // Anna changes Strap's design and publishes it.
      await editInLibrary(anna, showId, STRAP, 'anna design 2');
      const annas = await publishChanges(anna, showId, first.n);
      expect(annas.css).toContain('anna design 2');

      // AC-1: Ben changes a cue and publishes. Air keeps Anna's design, unchanged to the digest,
      // and gets Ben's cue.
      await typeCue(ben, showId, 'Ben was here');
      const bens = await publishChanges(ben, showId, annas.n);
      expect(bens.css, "Ben's publish keeps Anna's newer design").toContain('anna design 2');
      expect(bens.digest, 'the outputs rebuild nothing for it').toBe(annas.digest);
      expect(bens.edited).toBe(annas.edited);
      expect(bens.values).toContain('Ben was here');

      // AC-3: Ben moves Strap to another layer and publishes: Anna's design on Ben's layer.
      const layer = (bens.layer ?? 20) + 7;
      await ben.evaluate(
        async ([id, name, to]) => {
          const { loadShows, setShowGraphicLayer } = await __noacgImport('/src/model/shows.ts');
          const g = loadShows().find((s) => s.id === id)!.graphics.find((x) => x.name === name)!;
          setShowGraphicLayer(id, g.id, to);
          await new Promise((r) => setTimeout(r));
        },
        [showId, STRAP, layer] as [string, string, number],
      );
      const relayered = await publishChanges(ben, showId, bens.n);
      expect(relayered.layer).toBe(layer);
      expect(relayered.css).toContain('anna design 2');
    } finally {
      await anna
        .evaluate(
          async ([id, show]) => {
            const { unpublishControlShow } = await __noacgImport('/src/control/hostedControl.ts');
            if (show) await unpublishControlShow(show).catch(() => undefined);
            if (!id) return;
            const { deleteTeam } = await __noacgImport('/src/backend/teams.ts');
            await deleteTeam(id);
          },
          [teamId, showId] as [string, string],
        )
        .catch(() => undefined);
      await annaContext.close();
      await benContext.close();
    }
  });
});

test('a newer design on air stops the publish, and a publish landing in between is published over once', async ({ page }) => {
  test.setTimeout(240_000);
  // The publishes here name no saved revision, as on a server that answers none for the record: one
  // that names its revision is put in order by the server and skips the older-design check (G3.md
  // section 3). Unheld, a press names one as soon as the record's first save has reached the account,
  // so what AC-4 met below depended on how fast the presses came.
  await page.route(/\/rest\/v1\/documents\?select=rev(%2C|,)/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/vnd.pgrst.object+json', body: '{"rev":null,"identity":null}' }),
  );
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  await libraryGraphic(page, STRAP);
  const showId = await productionWith(page, `Publish guard solo ${Date.now()}`, STRAP);
  await publishProduction(page);
  const first = (await published(page, showId, STRAP))!;
  expect(first.edited, 'the stamp names when the design was edited').not.toBeNull();

  /** Rewrite the published stamp as another page's publish would have left it, or as a publish
   *  from before stamps did (`strip`: no stamp at all). */
  const forge = (change: { later?: boolean; bump?: number; strip?: boolean }) =>
    page.evaluate(
      async ([id, name, later, bump, strip]) => {
        const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
        const sb = (await getSupabase())!;
        // From the publication as it is served, written whole: after a publish in parts, `output` still
        // holds the payload before it.
        const { data: row } = await sb.from('control_shows').select('output_slug').eq('id', id).single();
        const { data } = await sb.rpc('control_output_by_slug', { p_output_slug: (row as { output_slug: string }).output_slug }).single();
        const output = (data as { output: { ver?: { n: number; g: Record<string, string>; t: Record<string, string> } } }).output;
        const ver = output.ver!;
        if (later) {
          ver.g[name] = 'ffffffffffffffff';
          ver.t[name] = new Date(Date.now() + 3_600_000).toISOString();
        }
        ver.n += bump;
        if (strip) delete output.ver;
        const { error } = await sb.from('control_shows').update({ output }).eq('id', id);
        if (error) throw new Error(error.message);
        return ver.n;
      },
      [showId, STRAP, !!change.later, change.bump ?? 0, !!change.strip] as [string, string, boolean, number, boolean],
    );

  // AC-6: a payload published before stamps (the row has none). The republish lands over it, the
  // write conditioned on there being no stamp.
  await forge({ strip: true });
  await typeCue(page, showId, 'over an unstamped payload');
  await pressPublishChanges(page);
  await expect.poll(async () => (await published(page, showId, STRAP))?.values ?? [], { timeout: 60_000 }).toContain('over an unstamped payload');
  expect((await published(page, showId, STRAP))!.n, 'a payload without a stamp is followed by v1').toBe(1);
  await expect(page.getByTestId('production-note').filter({ hasText: 'Publish failed' })).toHaveCount(0);

  // AC-4: a newer design of Strap is on air than this page holds. The publish stops, names it, and
  // writes nothing, after pulling once more in case the newer copy had reached the record.
  const stamped = (await published(page, showId, STRAP))!;
  await forge({ later: true });
  await typeCue(page, showId, 'stale page');
  await pressPublishChanges(page);
  await expect(page.getByTestId('production-note')).toContainText(`${STRAP} on air is newer than this production's copy.`, { timeout: 30_000 });
  const refused = (await published(page, showId, STRAP))!;
  expect(refused.n, 'nothing was written').toBe(stamped.n);
  expect(refused.values).not.toContain('stale page');

  // Put this page's design back on air (the forged edit time goes with a real republish).
  await unpublishForCleanup(page);
  await publishProduction(page);
  const base = (await published(page, showId, STRAP))!;

  // G4: another publish lands between this page's read and its write. The write misses, the page
  // reads again and publishes over it once, by itself.
  await typeCue(page, showId, 'raced');
  // Only a PUBLISH write carries the panel; the forged one below writes the payload alone.
  let writes = 0;
  let landed = 0;
  await page.route('**/rest/v1/control_shows?**', async (route) => {
    const request = route.request();
    if (request.method() !== 'PATCH' || !(request.postData() ?? '').includes('"panel"')) return route.continue();
    writes += 1;
    if (writes === 1) landed = await forge({ bump: 5 });
    return route.continue();
  });
  // With partial_writes on, the same write goes in parts.
  await page.route('**/rest/v1/rpc/control_publish_parts', async (route) => {
    writes += 1;
    if (writes === 1) landed = await forge({ bump: 5 });
    return route.continue();
  });
  await pressPublishChanges(page);
  await expect.poll(async () => (await published(page, showId, STRAP))?.values ?? [], { timeout: 60_000 }).toContain('raced');
  const after = (await published(page, showId, STRAP))!;
  expect(writes, 'the first write missed, and the page published once more').toBe(2);
  expect(landed).toBe(base.n + 5);
  expect(after.n, 'published over the version that landed in between').toBe(landed + 1);
  await expect(page.getByTestId('production-note').filter({ hasText: 'Publish failed' })).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await unpublishForCleanup(page);
});

// The publication is on the server when Publish answers; the production's own note of it (its links)
// reaches the account's other devices with the next save. A page closed before that save left them
// reading "Not published" about a live output (home/useHeldPublication.ts).
test('a production whose publishing page was closed before its save opens as published on another device', async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  await libraryGraphic(page, STRAP);
  const showId = await productionWith(page, `Closed early ${Date.now()}`, STRAP);
  await typeCue(page, showId, 'typed before Publish');
  const saved = (on: Page) =>
    on.evaluate(async (id) => {
      const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
      const { data } = await (await getSupabase())!.from('documents').select('body').eq('id', id).maybeSingle();
      return JSON.stringify((data as { body: unknown } | null)?.body ?? null);
    }, showId);
  await expect.poll(() => saved(page), { timeout: 30_000 }).toContain('typed before Publish');
  // No save of the production goes out once the publication is on the server. A request the closing page
  // leaves unanswered is let go: its error would fail the next test.
  let written = false;
  await page.route(/\/rest\/v1\/control_shows/, async (route) => {
    if (route.request().method() === 'POST') written = true;
    await route.continue().catch(() => undefined);
  });
  await page.route(/\/rest\/v1\/(documents|rpc\/documents_show_patch)/, (route) => (written && route.request().method() !== 'GET' ? route.abort() : route.continue()).catch(() => undefined));
  await publishProduction(page);
  const live = await page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { hostedSlug, outputSlug, joinSlug, presenterSlug } = loadShows().find((s) => s.id === id)!;
    return { hostedSlug, outputSlug, joinSlug, presenterSlug };
  }, showId);
  expect(await saved(page), 'closed before its save').not.toContain(live.hostedSlug);
  await page.close();

  // The answer is held back until a cue has been rehearsed here: what a Take put up while the page
  // still read "Not published" leaves PROGRAM, for nothing of it is on air.
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  const second = await openSecondProductionPage(page, showId, {
    started: false,
    prepare: (tab) => tab.route(/\/rest\/v1\/control_shows\?select=slug.*published_rev/, async (route) => { await held; await route.continue().catch(() => undefined); }),
  });
  await expect(second.getByTestId('production-status')).toHaveAttribute('data-started', 'false');
  await second.getByTestId('verb-take').click();
  await expect(second.locator('.pd-cue.up-here')).toHaveCount(1);
  answer();
  await expect(second.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  await expect(second.locator('.pd-cue.up-here, .pd-cue.on-air')).toHaveCount(0);
  await expect(second.getByTestId('production-note'), 'and it says that it never went on air').toContainText('only on this page');
  const adopted = await second.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { recordChangedSincePublish } = await __noacgImport('/src/model/publishedRecord.ts');
    const show = loadShows().find((s) => s.id === id)!;
    const { hostedSlug, outputSlug, joinSlug, presenterSlug } = show;
    return { links: { hostedSlug, outputSlug, joinSlug, presenterSlug }, changed: recordChangedSincePublish(show) };
  }, showId);
  expect(adopted.links, 'the same links').toEqual(live);
  expect(adopted.changed, 'it is the record that was published').toBe(false);

  // Published nowhere any more, it is not taken up again.
  const asked = second.waitForResponse(/\/rest\/v1\/control_shows\?select=slug.*published_rev/);
  await unpublishForCleanup(second);
  expect(await (await asked).text()).not.toContain(live.hostedSlug);
  await expect(second.getByTestId('production-status')).toHaveAttribute('data-started', 'false');
  await expect(second.getByTestId('production-publish')).toBeVisible();
  await second.close();
});

// The other half: the publishing page is still there and its save is only slow. The device that wrote the
// addresses first is then merged with that save: no "(conflicted copy)", and what was typed since stays.
test('a publication noted elsewhere before the publishing page saves it costs that page no edit', async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  await libraryGraphic(page, STRAP);
  const name = `Slow save ${Date.now()}`;
  const showId = await productionWith(page, name, STRAP);
  const mine = (on: Page) =>
    on.evaluate(async (n) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      return loadShows().filter((s) => s.name.startsWith(n)).map((s) => `${s.name}${JSON.stringify(s.cues).includes('typed after Publish') ? ' + typed' : ''}`);
    }, name);
  // The production itself is in the account: only what the publish leaves in it is late.
  await expect
    .poll(() => page.evaluate(async (id) => (await (await (await __noacgImport('/src/backend/supabase.ts')).getSupabase())!.from('documents').select('id').eq('id', id)).data?.length, showId), { timeout: 30_000 })
    .toBe(1);
  let noted = () => {};
  const other = new Promise<void>((resolve) => { noted = resolve; });
  let written = false;
  await page.route(/\/rest\/v1\/control_shows/, async (route) => {
    if (route.request().method() === 'POST') written = true;
    await route.continue();
  });
  await page.route(/\/rest\/v1\/(documents|rpc\/documents_show_patch)/, async (route) => {
    if (written && route.request().method() !== 'GET') await other;
    await route.continue();
  });
  await publishProduction(page);
  await typeCue(page, showId, 'typed after Publish');
  const second = await openSecondProductionPage(page, showId);
  // Only the second device's note can be in the account now.
  await expect
    .poll(() => second.evaluate(async (id) => (await (await (await __noacgImport('/src/backend/supabase.ts')).getSupabase())!.from('documents').select('slug:body->>hostedSlug').eq('id', id).single()).data?.slug, showId), { timeout: 30_000 })
    .toBeTruthy();
  expect(await mine(second)).toEqual([name]);
  noted();
  await expect.poll(async () => { await second.evaluate(async () => { await (await __noacgImport('/src/backend/syncController.ts')).syncNow(); }); return mine(second); }, { timeout: 40_000 }).toEqual([`${name} + typed`]);
  expect(await mine(page), 'one production, with the edit').toEqual([`${name} + typed`]);
  await unpublishForCleanup(second);
  await second.close();
});

test.describe('production copies (live-publishing W2)', () => {
  test.skip(!LOCAL_STACK, 'the switch is a service-role write: only on a local stack, never a hosted project');
  test.afterEach(async () => {
    await setSwitch(false).catch(() => undefined);
  });
  const MARK = 'x-noacg-production-copies';
  const REFUSED = 'Reload this page to edit';

  /** The service role, as an operator turning the switch on would act. */
  const service = (path: string, init: { method?: string; body?: unknown; prefer?: string } = {}) =>
    fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      method: init.method ?? 'GET',
      headers: { apikey: serviceRoleKey(), authorization: `Bearer ${serviceRoleKey()}`, 'content-type': 'application/json', ...(init.prefer ? { prefer: init.prefer } : {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });

  async function setSwitch(on: boolean): Promise<void> {
    const r = await service('system_settings?on_conflict=key', { method: 'POST', body: { key: 'production_copies', value: { on } }, prefer: 'resolution=merge-duplicates' });
    expect(r.status, await r.text()).toBeLessThan(300);
  }

  /** The signed-in page's session: its token, its account id, and the anon key the app sends. */
  async function sessionOf(page: Page): Promise<{ token: string; user: string; anon: string }> {
    return page.evaluate(async () => {
      const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
      const { loadBackendConfig } = await __noacgImport('/src/backend/config.ts');
      const sb = (await getSupabase())!;
      const { data } = await sb.auth.getSession();
      return { token: data.session!.access_token, user: data.session!.user.id, anon: loadBackendConfig().anonKey };
    });
  }

  /** Drop the build mark from every request this page sends: a page loaded from an older bundle. */
  async function asOldBuild(page: Page): Promise<void> {
    await page.route(`${SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/**`, (route) => {
      const headers = { ...route.request().headers() };
      delete headers[MARK];
      return route.continue({ headers });
    });
  }

  /** The stored production body and the published strap css, read as an output reads it: a publish in
   *  parts leaves the `output` column as it was. */
  async function stored(showId: string): Promise<{ body: { graphics: { name: string; savedAt: string; designAt?: string; template: { css: string }; layer?: number }[]; cues: { label: string; values: Record<string, string> }[] } | null; css: string | null; n: number | null }> {
    const docs = await (await service(`documents?id=eq.${showId}&select=body`)).json();
    const [row] = await (await service(`control_shows?id=eq.${showId}&select=output_slug`)).json();
    const rows = row ? await (await service('rpc/control_output_by_slug', { method: 'POST', body: { p_output_slug: row.output_slug } })).json() : [];
    const output = rows[0]?.output as { ver?: { n: number }; graphics?: { key: string; css: string }[] } | undefined;
    return { body: docs[0]?.body ?? null, css: output?.graphics?.find((g) => g.key === STRAP)?.css ?? null, n: output?.ver?.n ?? null };
  }


    test('the guard refuses an unmarked production-authoring write on every route and nothing else (R5, R6)', async ({ page }) => {
    test.setTimeout(120_000);
    await signIn(page);
    const { token, user, anon } = await sessionOf(page);
    const rest = (path: string, init: { method?: string; body?: unknown; mark?: boolean; prefer?: string } = {}) =>
      fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        method: init.method ?? 'GET',
        headers: { apikey: anon, authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.prefer ? { prefer: init.prefer } : {}), ...(init.mark ? { [MARK]: '1' } : {}) },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    const refused = async (r: Response) => r.status >= 400 && (await r.text()).includes(REFUSED);
    const id = crypto.randomUUID();
    const doc = (n: number) => ({ id, user_id: user, kind: 'show', name: 'Guard', body: { id, name: 'Guard', updatedAt: `2026-11-12T00:00:0${n}.000Z`, graphics: [], cues: [] }, deleted: false });
    const save = (n: number, mark = false) => rest('documents?on_conflict=id', { method: 'POST', body: doc(n), prefer: 'resolution=merge-duplicates', mark });
    const source = (extra: Record<string, unknown>) => [{ id: 's1', kind: 'feed', label: 'Feed', config: { url: 'https://example.invalid/feed' }, ...extra }];
    try {
      await setSwitch(false);
      let state = await (await rest('rpc/production_copies_state', { method: 'POST', body: {}, mark: true })).json();
      expect(state, 'the mark reaches the database through the gateway').toEqual({ mark: true, on: false });
      state = await (await rest('rpc/production_copies_state', { method: 'POST', body: {} })).json();
      expect(state.mark).toBe(false);
      expect((await save(1)).status, 'switch off: an unmarked save passes').toBeLessThan(300);
      expect((await rest('control_shows', { method: 'POST', body: { id, owner_id: user, title: 'Guard', output: { v: 1 }, sources: source({}) } })).status).toBeLessThan(300);

      await setSwitch(true);
      expect(await refused(await save(2)), 'a personal save').toBe(true);
      expect(await refused(await rest(`control_shows?id=eq.${id}`, { method: 'PATCH', body: { output: { v: 2 } } })), 'a publish').toBe(true);
      expect(await refused(await rest(`control_shows?id=eq.${id}`, { method: 'PATCH', body: { sources: source({ label: 'Other' }) } })), 'a Connect').toBe(true);
      expect(await refused(await rest(`control_shows?id=eq.${id}`, { method: 'DELETE' })), 'an unpublish').toBe(true);
      expect((await rest(`control_shows?id=eq.${id}`, { method: 'PATCH', body: { sources: source({ paused: true }) } })).status, 'a Pause passes').toBeLessThan(300);
      expect((await rest(`control_shows?id=eq.${id}`, { method: 'PATCH', body: { output_seen_at: new Date().toISOString() } })).status, 'a heartbeat passes').toBeLessThan(300);
      // Another kind passes. Deleted at once: the test account's sync pulls every look it holds.
      const look = crypto.randomUUID();
      expect((await rest('documents', { method: 'POST', body: { id: look, user_id: user, kind: 'look', name: 'Look', body: { id: look, updatedAt: new Date().toISOString() } } })).status, 'another kind passes').toBeLessThan(300);
      await service(`documents?id=eq.${look}`, { method: 'DELETE' });
      expect((await save(3, true)).status, 'a marked save passes').toBeLessThan(300);
      const kept = await (await service(`documents?id=eq.${id}&select=body`)).json();
      expect(kept[0].body.updatedAt, 'the refused save stored nothing').toBe('2026-11-12T00:00:03.000Z');
      expect((await service(`documents?id=eq.${id}`, { method: 'PATCH', body: { body: doc(4).body } })).status, 'the service role passes').toBeLessThan(300);

      // Team: a team, its production and the save RPC, refused unmarked and passing marked.
      const team = (await (await rest('teams', { method: 'POST', body: { name: `E2E team copies ${Date.now()}` }, prefer: 'return=representation', mark: true })).json())[0];
      await rest('rpc/team_join', { method: 'POST', body: { p_code: team.join_code, p_display_name: 'Owner' }, mark: true });
      const tp = crypto.randomUUID();
      const tdoc = { id: tp, name: 'Team guard', graphics: [], cues: [] };
      expect(await refused(await rest('team_productions', { method: 'POST', body: { id: tp, team_id: team.id, doc: tdoc, updated_by: user } })), 'a move to a team').toBe(true);
      const row = (await (await rest('team_productions', { method: 'POST', body: { id: tp, team_id: team.id, doc: tdoc, updated_by: user }, prefer: 'return=representation', mark: true })).json())[0];
      expect(await refused(await rest('rpc/team_production_save', { method: 'POST', body: { p_id: tp, p_expected: row.updated_at, p_doc: { ...tdoc, name: 'x' } } })), 'a team save').toBe(true);
      const saved = await (await rest('rpc/team_production_save', { method: 'POST', body: { p_id: tp, p_expected: row.updated_at, p_doc: { ...tdoc, name: 'y' } }, mark: true })).json();
      expect(saved.saved).toBe(true);
      await rest(`teams?id=eq.${team.id}`, { method: 'DELETE', mark: true });
    } finally {
      await setSwitch(false);
      await service(`control_shows?id=eq.${id}`, { method: 'DELETE' });
      await service(`documents?id=eq.${id}`, { method: 'DELETE' });
    }
  });

    test('an old page only plays out, and its kept cue edit returns without the design it pulled (AC-2)', async ({ page }) => {
    test.setTimeout(300_000);
    await signIn(page);
    await page.keyboard.press('Escape');
    await clearPublishedShows(page);
    await wipeMyGraphics(page);
    await bootstrapGraphic(page, { name: STRAP });
    const showId = await page.evaluate(async (name) => {
      const { createGraphic } = await __noacgImport('/src/model/library.ts');
      const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
      const { createShowNamedChecked, addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const { template } = useTemplateStore.getState();
      const { doc } = createGraphic(template, { name });
      const { show } = createShowNamedChecked(`Copies ${Date.now()}`);
      const { error } = addGraphicToShow(show.id, doc.template, { graphicId: doc.id });
      if (error) throw new Error(error);
      await commitDurableWrites();
      return show.id;
    }, STRAP);
    await page.goto(`/app#/production/${showId}`);
    await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
    await publishProduction(page);
    await expect.poll(async () => (await stored(showId)).n ?? 0, { timeout: 60_000 }).toBeGreaterThan(0);
    const first = await stored(showId);

    // A library edit, then a broken library record: nothing a publish carries changes, no publish is
    // asked for, and the cue editor offers the newer design.
    // The program monitor's frames carry a mark and count their loads; a library edit must neither
    // replace nor reload one (G1 R1: a library change reaches no monitor).
    const markFrames = () => page.evaluate(() => {
      const frames = [...document.querySelectorAll<HTMLIFrameElement>('[data-testid="program-stage"] iframe')];
      for (const f of frames) {
        if (f.dataset.kept) continue;
        f.dataset.kept = '0';
        f.addEventListener('load', () => { f.dataset.kept = String(Number(f.dataset.kept) + 1); });
      }
      return frames.length;
    });
    const keptFrames = () => page.evaluate(() => [...document.querySelectorAll<HTMLIFrameElement>('[data-testid="program-stage"] iframe')]
      .filter((f) => f.dataset.kept === '0').length);
    await expect.poll(markFrames, { timeout: 30_000 }).toBeGreaterThan(0);
    const framesBefore = await markFrames();
    await page.evaluate(async (name) => {
      const { loadGraphics, updateGraphic } = await __noacgImport('/src/model/library.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const doc = loadGraphics().find((g) => g.name === name)!;
      updateGraphic(doc.id, { template: { ...doc.template, css: `${doc.template.css}\n/* library v2 */` } });
      await commitDurableWrites();
    }, STRAP);
    await expect(page.getByTestId('newer-design')).toContainText('Newer design in library', { timeout: 15_000 });
    await expect(page.getByTestId('production-publish-changes')).toHaveCount(0);
    expect((await stored(showId)).css, 'the published row is as it was').toBe(first.css);
    expect(await keptFrames(), 'a library edit reloads no program monitor frame').toBe(framesBefore);

    // Update takes it in, keeping the cue, its values, the layer and the link.
    const before = await page.evaluate(async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)!, showId);
    await page.getByTestId('design-update').click();
    await expect(page.getByTestId('newer-design')).toHaveCount(0, { timeout: 15_000 });
    const after = await page.evaluate(async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)!, showId);
    expect(after.graphics[0].template.css).toContain('library v2');
    expect(after.graphics[0].id).toBe(before.graphics[0].id);
    expect(after.graphics[0].layer).toBe(before.graphics[0].layer);
    expect(after.graphics[0].graphicId).toBe(before.graphics[0].graphicId);
    expect(after.cues).toEqual(before.cues);
    await page.evaluate(async (name) => {
      const { loadGraphics, updateGraphic } = await __noacgImport('/src/model/library.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const doc = loadGraphics().find((g) => g.name === name)!;
      updateGraphic(doc.id, { template: { ...doc.template, js: 'this is not javascript (' } });
      await commitDurableWrites();
    }, STRAP);
    await settleDurableWrites(page);
    await page.getByTestId('production-publish-changes').click();
    await expect.poll(async () => (await stored(showId)).css ?? '', { timeout: 90_000 }).toContain('library v2');
    expect((await stored(showId)).css, 'a broken library record never reaches a publish').not.toContain('not javascript');
    await expect(page.getByTestId('production-publish-changes')).toHaveCount(0, { timeout: 30_000 });

    // The switch goes on. Adoption: a stored copy from before copy truth (no stamp) is stamped once on
    // the next visit, and the production still reads as published.
    // The production's own record goes up through the personal sync; wait for it to carry Update's design.
    await expect.poll(async () => (await stored(showId)).body?.graphics?.[0]?.template.css ?? '', { timeout: 60_000 }).toContain('library v2');
    await setSwitch(true);
    const legacy = (await stored(showId)).body!;
    const unstamped = { ...legacy, updatedAt: new Date().toISOString(), graphics: legacy.graphics.map((g) => { const c = { ...g }; delete c.designAt; return c; }) };
    expect((await service(`documents?id=eq.${showId}`, { method: 'PATCH', body: { body: unstamped } })).status).toBeLessThan(300);
    await page.reload();
    await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => page.evaluate(async (id) => {
      const g = (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)!.graphics[0];
      return g.designAt !== undefined && g.designAt === g.savedAt;
    }, showId), { timeout: 60_000 }).toBe(true);
    await expect(page.getByTestId('production-publish-changes')).toHaveCount(0);
    await settleDurableWrites(page);
    // The stamp also goes up to the account, by this page's own sync. Waited for here, so that a
    // change of the stored record below can only be the old page's.
    await expect.poll(async () => {
      const g = (await stored(showId)).body?.graphics?.[0];
      return g?.designAt !== undefined && g.designAt === g.savedAt;
    }, { timeout: 60_000, message: 'the stamp is in the account' }).toBe(true);

    // An old-build page, a fresh browser signed in to the same account whose
    // requests lose the mark: its save and publish are refused, nothing stored changes, a Take goes.
    const old = await openSecondProductionPage(page, showId);
    // Its first sync ends before it edits: until then this browser holds no version both sides agree
    // on (src/backend/sync.ts, merge bases), and an edit goes up as a conflicted copy instead.
    await expect.poll(async () => old.evaluate(async () => (await __noacgImport('/src/backend/syncController.ts')).getSyncState().phase), { timeout: 60_000 }).toBe('synced');
    await asOldBuild(old);
    const storedBefore = await stored(showId);
    await old.evaluate(async (id) => {
      const S = await __noacgImport('/src/model/shows.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const show = S.loadShows().find((s) => s.id === id)!;
      const cue = show.cues![0];
      S.updateShowCueChecked(id, cue.id, { label: 'kept by the old page' });
      // What an old publish's refresh left in the record: a library design, no stamp.
      const g = show.graphics[0];
      S.upsertShows([{ ...S.loadShows().find((s) => s.id === id)!, graphics: [{ ...g, template: { ...g.template, css: `${g.template.css}\n/* pulled by an old page */` }, savedAt: new Date(Date.parse(g.savedAt) + 60_000).toISOString(), designAt: undefined }] }]);
      await commitDurableWrites();
      const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
      await syncNow();
    }, showId);
    await expect.poll(async () => old.evaluate(async () => (await __noacgImport('/src/backend/syncController.ts')).getSyncState().detail ?? ''), { timeout: 30_000 }).toContain(REFUSED);
    expect((await stored(showId)).body, 'an old page\'s sync stores nothing').toEqual(storedBefore.body);
    const publishNote = await old.evaluate(async (id) => {
      const { publishControlShow } = await __noacgImport('/src/control/hostedControl.ts');
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      try {
        await publishControlShow(loadShows().find((s) => s.id === id)!);
        return 'published';
      } catch (e) {
        return (e as Error).message;
      }
    }, showId);
    expect(publishNote).toContain(REFUSED);
    expect((await stored(showId)).n, 'an old page\'s publish writes nothing').toBe(storedBefore.n);
    await old.getByTestId('verb-take').click();
    await expect(old.getByTestId('production-note').filter({ hasText: REFUSED })).toHaveCount(0);

    // Reopened under the new build (the mark back on its requests): the cue edit goes up, the design
    // it pulled does not, and the stored copy stays the production's own.
    await old.unrouteAll({ behavior: 'ignoreErrors' });
    await old.reload();
    await expect(old.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await stored(showId)).body?.cues?.[0]?.label, { timeout: 60_000 }).toBe('kept by the old page');
    const returned = (await stored(showId)).body!;
    expect(returned.graphics[0].template.css).not.toContain('pulled by an old page');
    expect(returned.graphics[0].template.css).toContain('library v2');
    const local = await old.evaluate(async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)!.graphics[0].template.css, showId);
    expect(local, 'the old device holds what went up').not.toContain('pulled by an old page');
    await old.close();

    await setSwitch(false);
    await unpublishForCleanup(page);
    await clearPublishedShows(page);
    await wipeMyGraphics(page);
  });
});

test.describe('automatic updates (live-publishing W4, AC-4)', () => {
  test.skip(!LOCAL_STACK, 'the switch is a service-role write: only on a local stack, never a hosted project');
  const service = (path: string, init: { method?: string; body?: unknown; prefer?: string } = {}) =>
    fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      method: init.method ?? 'GET',
      headers: { apikey: serviceRoleKey(), authorization: `Bearer ${serviceRoleKey()}`, 'content-type': 'application/json', ...(init.prefer ? { prefer: init.prefer } : {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  const setSwitch = async (key: string, on: boolean): Promise<void> => {
    const r = await service('system_settings?on_conflict=key', { method: 'POST', body: { key, value: { on } }, prefer: 'resolution=merge-duplicates' });
    expect(r.status, await r.text()).toBeLessThan(300);
  };
  const setAuto = (on: boolean) => setSwitch('auto_publish', on);
  test.beforeEach(async () => {
    // Production has the production_copies switch ON and keeps it on (run brief): an automatic
    // publish's writes must carry the build mark, or this guard refuses them.
    await setSwitch('production_copies', true);
    // Automatic updates publish only in parts (0135, #2670 step 4): with partial_writes off the
    // publisher does not run. Off again after each test, so the describes above, which read and
    // write `output` directly, still see whole publishes only.
    await setSwitch('partial_writes', true);
  });
  test.afterEach(async () => {
    await setAuto(false).catch(() => undefined);
    await setSwitch('partial_writes', false).catch(() => undefined);
    await setSwitch('production_copies', false).catch(() => undefined);
  });

  /** The publication an output is served, read as an output reads it (anonymous, the public key):
   *  composed from a current head, else `output` (0133; since 0134 a publish in parts writes the
   *  head only, so `output` alone can be an older publication). */
  /** An RPC as an output calls it: anonymous, with the public key. */
  const anonRpc = async (fn: string, args: unknown) =>
    fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: process.env.VITE_SUPABASE_ANON_KEY ?? '', authorization: `Bearer ${process.env.VITE_SUPABASE_ANON_KEY ?? ''}`, 'content-type': 'application/json' }, body: JSON.stringify(args) });
  type Served = { ver?: { n: number; r?: number }; cues?: { id: string; label: string; adjust?: { box?: unknown } }[]; graphics?: { key: string; css?: string }[] };
  async function served(showId: string): Promise<Served | null> {
    const [row] = await (await service(`control_shows?id=eq.${showId}&select=output_slug`)).json();
    if (!row?.output_slug) return null;
    const r = await anonRpc('control_output_resolve', { p_output_slug: row.output_slug });
    expect(r.status, 'the served publication reads').toBe(200);
    return ((await r.json()) as { output?: Served } | null)?.output ?? null;
  }

  /** What the server holds: the record's saved revision, the revision published, and the served
   *  publication's stamp, cue labels and graphic keys. */
  async function server(showId: string): Promise<{ rev: number | null; published: number | null; n: number | null; labels: string[]; graphics: string[] }> {
    const docs = await (await service(`documents?id=eq.${showId}&select=rev`)).json();
    const rows = await (await service(`control_shows?id=eq.${showId}&select=published_rev`)).json();
    const output = await served(showId);
    return {
      rev: docs[0]?.rev ?? null,
      published: rows[0]?.published_rev ?? null,
      n: output?.ver?.n ?? null,
      labels: (output?.cues ?? []).map((c) => c.label),
      graphics: (output?.graphics ?? []).map((g) => g.key),
    };
  }

  /** Whether a request writes the whole publication: a `control_shows` PATCH or POST whose body
   *  carries `output`. An automatic publish never makes one (0135); a revision-only update or the
   *  published sources may write the row without it. */
  const writesOutput = (r: import('@playwright/test').Request): boolean => {
    if (!/\/rest\/v1\/control_shows(\?|$)/.test(r.url()) || !['PATCH', 'POST'].includes(r.method())) return false;
    try {
      return [JSON.parse(r.postData() ?? 'null')].flat().some((b) => !!b && typeof b === 'object' && 'output' in b);
    } catch {
      return false;
    }
  };
  /** The whole writes and the publishes in parts a browser context makes from now on. */
  const publishes = (ctx: import('@playwright/test').BrowserContext) => {
    const whole: string[] = [];
    let parts = 0;
    const on = (r: import('@playwright/test').Request) => {
      if (writesOutput(r)) whole.push(`${r.method()} ${r.url()}`);
      if (r.url().includes('/rest/v1/rpc/control_publish_parts')) parts += 1;
    };
    ctx.on('request', on);
    return { whole, parts: () => parts, stop: () => ctx.off('request', on) };
  };
  /** The head is the publication: its stamp is the row's `published_ver` (0132, 0134). */
  const expectHeadPublished = async (showId: string, message = 'the head is the publication') => {
    const [row] = await (await service(`control_shows?id=eq.${showId}&select=ver:published_ver,head:published_head->ver`)).json();
    expect(row?.head ?? null, message).toEqual(row?.ver ?? null);
  };

  /** A published production with one graphic and two cues, its page open, automatic updates on. */
  async function published(page: Page, name: string): Promise<{ showId: string; outputSlug: string; graphicId: string; cues: string[] }> {
    await signIn(page);
    await page.keyboard.press('Escape');
    await clearPublishedShows(page);
    await wipeMyGraphics(page);
    await bootstrapGraphic(page, { name: STRAP });
    const showId = await page.evaluate(async (label) => {
      const { createGraphic } = await __noacgImport('/src/model/library.ts');
      const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
      const { createShowNamedChecked, addGraphicToShow, loadShows, setShowCues } = await __noacgImport('/src/model/shows.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const { template } = useTemplateStore.getState();
      const { doc } = createGraphic(template, { name: template.name });
      const { show } = createShowNamedChecked(label);
      const added = addGraphicToShow(show.id, doc!.template, { graphicId: doc!.id });
      if (added.error) throw new Error(added.error);
      const graphic = loadShows().find((x) => x.id === show.id)!.graphics[0];
      const cued = setShowCues(show.id, [{ sourceId: graphic.id, label: 'Cue A' }, { sourceId: graphic.id, label: 'Cue B' }]);
      if (cued.error) throw new Error(cued.error);
      await commitDurableWrites();
      return show.id;
    }, name);
    await page.goto(`/app#/production/${showId}`);
    await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
    await publishProduction(page);
    await expect.poll(async () => (await server(showId)).n ?? 0, { timeout: 60_000 }).toBeGreaterThan(0);
    await setAuto(true);
    // The page reads the switch on open (and every 30 s): open it again to start at once. The
    // first publish stored the output link on the record a moment ago: landed on disk before the
    // reload, and read only once the reloaded page has loaded its store (e2e/AGENTS.md), or the
    // link read below can come back empty.
    await settleDurableWrites(page);
    await page.reload();
    await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
    await awaitDurableReady(page);
    return page.evaluate(async (id) => {
      const { loadShows } = await __noacgImport('/src/model/shows.ts');
      const s = loadShows().find((x) => x.id === id)!;
      return { showId: id, outputSlug: s.outputSlug ?? '', graphicId: s.graphics[0].id, cues: (s.cues ?? []).map((c) => c.id) };
    }, showId);
  }

  /** Change the production as an edit on this page does: a model write, landed on disk. */
  const edit = (page: Page, showId: string, change: string, arg: string) =>
    page.evaluate(async ({ id, change, arg }) => {
      const shows = await __noacgImport('/src/model/shows.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const s = shows.loadShows().find((x) => x.id === id)!;
      const cues = s.cues ?? [];
      if (change === 'label') shows.updateShowCue(id, cues[0].id, { label: arg });
      if (change === 'order') shows.setShowCues(id, [...cues].reverse().map((c) => ({ sourceId: c.sourceId, label: c.label, values: c.values })));
      if (change === 'remove-graphic') shows.removeShowGraphic(id, s.graphics.find((g) => g.name === arg)!.id);
      if (change === 'add-graphic') {
        const added = shows.addGraphicToShow(id, { ...s.graphics[0].template, name: arg });
        if (added.error) throw new Error(added.error);
      }
      const failure = await commitDurableWrites();
      if (failure) throw new Error(failure);
    }, { id: showId, change, arg });

  const outputUrl = (slug: string, name: string, extra = '') => `/output?production=${encodeURIComponent(slug)}&destination=browser&name=${encodeURIComponent(name)}&debug=1${extra}`;

  test('every save reaches the outputs with no press, an older output takes them and reads amber, and a new output finds the newest alone', async ({ page, browser }) => {
    test.setTimeout(300_000);
    const { showId, outputSlug } = await published(page, `Auto ${Date.now()}`);
    const viewers = await browser.newContext();
    await installDoor(viewers);
    const air = await viewers.newPage();
    await air.goto(outputUrl(outputSlug, 'Desk A'));
    const old = await viewers.newPage();
    await old.goto(outputUrl(outputSlug, 'Old', '&oldbuild=1'));
    /** The version an output holds (its READY answer's `v`). */
    const holds = async (out: Page) => ((await readyOf(out)) as { v?: { n: number } } | null)?.v?.n ?? 0;
    await expect.poll(() => holds(air), { timeout: 60_000 }).toBeGreaterThan(0);
    await expect.poll(() => holds(old), { timeout: 60_000 }).toBeGreaterThan(0);

    // O1: after the first publish there is no Publish changes, and an older output is named.
    await expect(page.getByTestId('production-publish-changes')).toHaveCount(0);
    await expect(page.getByTestId('production-status')).toContainText('Reload Old when nothing is on air', { timeout: 30_000 });

    // Cue text, cue order, a graphic added and removed: each reaches both outputs with no press.
    const steps: [string, string, (s: Awaited<ReturnType<typeof server>>) => boolean][] = [
      ['label', 'Edited once', (s) => s.labels.includes('Edited once')],
      ['order', '', (s) => s.labels[0] === 'Cue B'],
      ['add-graphic', 'Second strap', (s) => s.graphics.includes('Second strap')],
      ['remove-graphic', 'Second strap', (s) => !s.graphics.includes('Second strap')],
    ];
    for (const [change, arg, landed] of steps) {
      await edit(page, showId, change, arg);
      await expect.poll(async () => landed(await server(showId)), { timeout: 60_000, message: `${change} published` }).toBe(true);
      const now = await server(showId);
      expect(now.published, `${change}: the publication names the newest save`).toBe(now.rev);
      await expect.poll(() => holds(air), { timeout: 60_000, message: `${change} on the new output` }).toBe(now.n);
      await expect.poll(() => holds(old), { timeout: 60_000, message: `${change} on the older output` }).toBe(now.n);
      await expect(page.getByTestId('production-publish-changes')).toHaveCount(0);
    }
    // R12: the new output read the published copies in its worker, not on the main thread.
    expect(await air.evaluate(() => (window as unknown as { __noacgWorkerReads?: number }).__noacgWorkerReads ?? 0)).toBeGreaterThan(0);

    // With the page's request withheld and the page closed, the new output finds the version alone.
    await page.evaluate(() => { (window as unknown as { __noacgWithholdPrep?: boolean }).__noacgWithholdPrep = true; });
    await edit(page, showId, 'label', 'Found alone');
    await expect.poll(async () => (await server(showId)).labels.includes('Found alone'), { timeout: 60_000 }).toBe(true);
    const target = (await server(showId)).n;
    await page.close();
    const t0 = Date.now();
    await expect.poll(() => holds(air), { timeout: 90_000, intervals: [1_000] }).toBe(target);
    test.info().annotations.push({ type: 'found-alone-ms', description: String(Date.now() - t0) });
    await viewers.close();
  });

  // PUBLISH WRITES NEVER DELAY A TAKE (#2317, the phase 9 item of #2361). A slow publish once held
  // every Take behind its database write (phase-9-latency-diagnosis.md). Now the page sends a press
  // ahead of its own publish (control/sendsInFlight.ts), and the server's Take takes the production
  // row only at KEY SHARE (0130), which a publish's NO KEY UPDATE of that row passes (0134). Here
  // both are held open at once, the page's automatic publish at the network and a publish's row
  // lock in the database, and a Take still reaches an open output at once. A held command head,
  // which a Take does need, is the control: the same measurement sees that block.
  // covers: supabase/migrations/0130_all_out_once.sql, supabase/migrations/0134_publish_parts_head_only.sql
  test('a Take reaches the output while a publish write is held open, and a held command head is seen', async ({ page, browser }) => {
    test.setTimeout(240_000);
    // THIS run's own database container, by its stack's name: a CI runner can hold two stacks. This
    // describe runs only on a local stack, and the lock needs a session of its own.
    const db = execSync(`docker ps --filter name=supabase_db_${process.env.NOACG_STACK_PROJECT ?? ''} --format '{{.Names}}'`).toString().trim().split('\n')[0];
    expect(db, 'the local stack runs its database in docker').toMatch(/^supabase_db_/);
    /** One transaction that takes `lock` and keeps it for `seconds`, as a slow write would. */
    const hold = (lock: string, seconds: number) => {
      const psql = spawn('docker', ['exec', '-i', db, 'psql', '-U', 'postgres', '-d', 'postgres', '-X', '-tAq', '-v', 'ON_ERROR_STOP=1'], { stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      psql.stderr.on('data', (d) => (err += String(d)));
      const exit = new Promise<number | null>((resolve) => psql.on('exit', (code) => resolve(code)));
      const locked = new Promise<void>((resolve, reject) => {
        psql.stdout.on('data', (d) => (out += String(d)).includes('held') && resolve());
        void exit.then(() => reject(new Error(`psql ended before holding the lock: ${err}`)));
      });
      const ended = exit.then((code) => expect(code, `psql held the lock and committed: ${err}`).toBe(0));
      psql.stdin.end(`begin;\n${lock};\nselect 'held';\nselect pg_sleep(${seconds});\ncommit;\n`);
      let done = false;
      void exit.then(() => (done = true));
      return { locked, ended, open: () => !done };
    };

    const { showId, outputSlug } = await published(page, `Hold ${Date.now()}`);
    const viewers = await browser.newContext();
    await installDoor(viewers);
    const air = await viewers.newPage();
    await air.goto(outputUrl(outputSlug, 'Desk A'));
    await expect.poll(async () => ((await readyOf(air)) as { v?: { n: number } } | null)?.v?.n ?? 0, { timeout: 60_000 }).toBeGreaterThan(0);
    const received = () => receivedOf(air);

    // The page's own automatic publish, held at the network once it starts.
    let releasePublish = () => {};
    const publishHeld = new Promise<void>((started) =>
      void page.route('**/rest/v1/rpc/control_publish_parts', async (route) => {
        started();
        await new Promise<void>((release) => (releasePublish = release));
        await route.continue().catch(() => undefined);
      }),
    );
    await edit(page, showId, 'label', 'Held publish');
    await publishHeld;
    // …and a publish's row lock in the database, held as long as a slow write's commit would be.
    const row = hold(`select 1 from public.control_shows where id = '${showId}' for no key update`, 12);
    await row.locked;

    const before = await received();
    const t0 = Date.now();
    await page.getByTestId('verb-take').click();
    await expect.poll(received, { timeout: 3_000, message: 'the Take reached the output while the publish was held' }).toBeGreaterThan(before);
    const ms = Date.now() - t0;
    expect(row.open(), 'the row lock was still held when the Take aired').toBe(true);
    test.info().annotations.push({ type: 'take-under-held-publish-ms', description: String(ms) });

    // The control: a held command head does hold a press, and the same reading sees it.
    await row.ended;
    releasePublish();
    await page.unroute('**/rest/v1/rpc/control_publish_parts');
    const head = hold(`select 1 from public.control_heads where show_id = '${showId}' for update`, 6);
    await head.locked;
    const held = await received();
    await page.getByTestId('verb-out').click();
    await page.waitForTimeout(3_000);
    expect(await received(), 'nothing reaches the output while the head is held').toBe(held);
    await head.ended;
    await expect.poll(received, { timeout: 20_000, message: 'the Out lands once the head is free' }).toBeGreaterThan(held);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await viewers.close();
  });

  test('a failed publish keeps the save and reads red, and the next page opened publishes it', async ({ page }) => {
    test.setTimeout(240_000);
    const { showId } = await published(page, `Auto fail ${Date.now()}`);
    // An automatic publish writes only in parts (0135): its one write is control_publish_parts.
    const seen = publishes(page.context());
    await page.route('**/rest/v1/rpc/control_publish_parts', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"made to fail"}' }));
    await edit(page, showId, 'label', 'Kept while failing');
    const status = page.getByTestId('production-status');
    await expect(status).toContainText('Updating outputs', { timeout: 30_000 });
    await expect(status).toContainText('Saved, not on the outputs', { timeout: 40_000 });
    const saved = await server(showId);
    expect(saved.rev, 'the save is kept').not.toBeNull();
    expect(saved.labels).not.toContain('Kept while failing');
    expect(saved.published ?? 0).toBeLessThan(saved.rev ?? 0);
    expect(seen.parts(), 'the publish was tried in parts').toBeGreaterThan(0);
    expect(seen.whole, 'a failing publish in parts never falls back to a whole write').toEqual([]);
    // The page closes, still failing (its retries never land), so the next page opened on the
    // production is the one that publishes the save, in parts.
    const next = await openSecondProductionPage(page, showId);
    await page.close();
    seen.stop();
    expect(seen.whole, 'the failing page never wrote whole').toEqual([]);
    await expect.poll(async () => (await server(showId)).labels.includes('Kept while failing'), { timeout: 60_000 }).toBe(true);
    const after = await server(showId);
    expect(after.published).toBe(after.rev);
    // In parts: the head is the publication, and `output` was not written with the save.
    await expectHeadPublished(showId);
    const [row] = await (await service(`control_shows?id=eq.${showId}&select=labels:output->cues`)).json();
    expect(((row?.labels ?? []) as { label: string }[]).map((c) => c.label), 'no whole write carried the save').not.toContain('Kept while failing');
    await next.close();
  });

  test('with only automatic updates on, a save waits for Publish changes; with parts on, it is published in parts (0135)', async ({ page }) => {
    test.setTimeout(240_000);
    const { showId } = await published(page, `Auto parts off ${Date.now()}`);
    await expect.poll(async () => { const s = await server(showId); return s.published !== null && s.published === s.rev; }, { timeout: 60_000 }).toBe(true);
    // Parts off: the page reads the switches on open, so it opens again to see them.
    await setSwitch('partial_writes', false);
    await page.reload();
    await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
    const before = await server(showId);
    // Settled first: output readiness also reads "Updating outputs" while a change prepares, and
    // only the publisher's words may count below.
    await expect(page.getByTestId('production-status')).not.toContainText(/updating outputs/i, { timeout: 30_000 });
    // Every word the status line shows from here on, however briefly.
    await page.evaluate(() => {
      const w = window as unknown as { __statusSeen?: string[] };
      w.__statusSeen = [];
      const read = () => {
        const text = document.querySelector('[data-testid="production-status"]')?.textContent ?? '';
        if (w.__statusSeen!.at(-1) !== text) w.__statusSeen!.push(text);
      };
      read();
      new MutationObserver(read).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    const seen = publishes(page.context());
    await edit(page, showId, 'label', 'Held for a press');
    await expect.poll(async () => (await server(showId)).rev ?? 0, { timeout: 30_000, message: 'the edit is saved' }).toBeGreaterThan(before.rev ?? 0);
    // A publisher that wrongly runs shows itself within this window: this page's own save starts a
    // publish at once ("Updating outputs"), and one that cannot publish reads red after its second
    // failure or after RED_AFTER_MS. An observation window for an absence, not a wait for a state.
    await page.waitForTimeout(RED_AFTER_MS + 5_000);
    const words = await page.evaluate(() => (window as unknown as { __statusSeen?: string[] }).__statusSeen ?? []);
    expect(words.filter((t) => /updating outputs|Saved, not on the outputs/i.test(t)), 'no automatic publish runs with parts off').toEqual([]);
    expect(seen.parts(), 'no publish in parts').toBe(0);
    expect(seen.whole, 'no whole write').toEqual([]);
    const waiting = await server(showId);
    expect(waiting.published, 'the published revision stays').toBe(before.published);
    expect(waiting.labels).not.toContain('Held for a press');
    await publishChangesOffered(page); // the save waits for a press
    await page.keyboard.press('Escape');

    // Parts on, and the page opened again: it publishes the waiting save by itself, in parts.
    await setSwitch('partial_writes', true);
    await page.reload();
    await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await server(showId)).labels.includes('Held for a press'), { timeout: 60_000, message: 'the waiting save published' }).toBe(true);
    await expect.poll(() => seen.parts(), { message: 'published in parts' }).toBeGreaterThan(0);
    seen.stop();
    const after = await server(showId);
    expect(after.published).toBe(after.rev);
    expect(seen.whole, 'no whole write').toEqual([]);
    await expectHeadPublished(showId);
  });

  test('a record whose revision is not known yet keeps Publish changes until it is (G3 section 8)', async ({ page }) => {
    test.setTimeout(180_000);
    const { showId } = await published(page, `Auto unknown ${Date.now()}`);
    // A record not saved since 0117 has no revision: the server answers `rev: null` for it.
    const revRead = /\/rest\/v1\/documents\?select=rev(%2C|,)/;
    await page.route(revRead, (route) => route.fulfill({ status: 200, contentType: 'application/vnd.pgrst.object+json', body: '{"rev":null,"identity":null}' }));
    await page.reload();
    await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
    await edit(page, showId, 'add-graphic', 'Held strap');
    await expect(page.getByTestId('production-publish-changes')).toBeVisible({ timeout: 30_000 });
    expect((await server(showId)).graphics).not.toContain('Held strap');
    // The revision becomes known (the next state read, every 30 s): automatic mode starts and
    // publishes the held save with no press.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await expect.poll(async () => (await server(showId)).graphics, { timeout: 60_000 }).toContain('Held strap');
    await expect(page.getByTestId('production-publish-changes')).toHaveCount(0);
  });

  test('a save that changes only a binding moves the published revision and the row sources, not the version (R5)', async ({ page }) => {
    test.setTimeout(180_000);
    const { showId } = await published(page, `Auto binding ${Date.now()}`);
    await expect.poll(async () => { const s = await server(showId); return s.published !== null && s.published === s.rev; }, { timeout: 60_000 }).toBe(true);
    const before = await server(showId);
    const bound = await page.evaluate(async (id) => {
      const shows = await __noacgImport('/src/model/shows.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const g = shows.loadShows().find((x) => x.id === id)!.graphics[0];
      const fieldId = g.template.fields[0].field;
      shows.setFieldBinding(id, g.name, fieldId, 'loop.title');
      const failure = await commitDurableWrites();
      if (failure) throw new Error(failure);
      return { graphic: g.name, fieldId };
    }, showId);
    // The revision-only update: the newest save is published, the version an output holds is not.
    await expect.poll(async () => (await server(showId)).published ?? 0, { timeout: 60_000 }).toBeGreaterThan(before.published ?? 0);
    const after = await server(showId);
    expect(after.published).toBe(after.rev);
    expect(after.n).toBe(before.n);
    const rows = await (await service(`control_shows?id=eq.${showId}&select=bindings`)).json();
    expect(rows[0].bindings?.[bound.graphic]?.[bound.fieldId]).toBe('loop.title');
  });

  test('a page that may not publish reads red while another save waits (G3 section 9)', async ({ page }) => {
    test.setTimeout(180_000);
    const { showId } = await published(page, `Auto elsewhere ${Date.now()}`);
    await expect.poll(async () => { const s = await server(showId); return s.published !== null && s.published === s.rev; }, { timeout: 60_000 }).toBe(true);
    // This page may no longer publish (account editing paused), and a save arrives from elsewhere.
    await page.evaluate(async () => {
      const { setAccountAuthoringEnabled } = await __noacgImport('/src/model/durableStore.ts');
      setAccountAuthoringEnabled(false);
    });
    const [doc] = await (await service(`documents?id=eq.${showId}&select=body`)).json();
    const patched = await service(`documents?id=eq.${showId}`, { method: 'PATCH', body: { body: { ...doc.body, name: `${doc.body.name} elsewhere` } } });
    expect(patched.ok).toBe(true);
    await expect(page.getByTestId('production-status')).toContainText('Saved, not on the outputs', { timeout: 60_000 });
    await page.evaluate(async () => {
      const { setAccountAuthoringEnabled } = await __noacgImport('/src/model/durableStore.ts');
      setAccountAuthoringEnabled(true);
    });
  });

  test('a graphic that joins an OBS scene is taken there after an automatic publish (#2489)', async ({ page, browser }) => {
    test.setTimeout(240_000);
    const { showId, outputSlug } = await published(page, `Auto scene ${Date.now()}`);
    // A folder holding the first cue, and the OBS scenes switch on; no folder a scene yet.
    const { folderId, graphic } = await page.evaluate(async (id) => {
      const m = await __noacgImport('/src/model/shows.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const s = m.loadShows().find((x) => x.id === id)!;
      const made = m.addFolderFromSelection(id, [s.cues![0].id], 'Gameplay');
      if (!made.folderId) throw new Error(`folder not made: ${made.error}`);
      m.setShowObsScenes(id, true);
      const failure = await commitDurableWrites();
      if (failure) throw new Error(failure);
      return { folderId: made.folderId, graphic: s.graphics[0].name };
    }, showId);
    await expect.poll(async () => { const s = await server(showId); return s.published !== null && s.published === s.rev; }, { timeout: 60_000 }).toBe(true);
    // Gameplay's link is open in OBS before its folder is a scene.
    const viewers = await browser.newContext();
    await installDoor(viewers);
    const air = await viewers.newPage();
    await air.goto(`${outputUrl(outputSlug, 'Gameplay link')}&scene=${encodeURIComponent(folderId)}`);
    await expect.poll(async () => (await readyOf(air)) !== null, { timeout: 60_000 }).toBe(true);
    // Making Gameplay a scene is a save; the automatic publish carries it, and the graphic that joined
    // goes on air in the link with no press of any kind.
    const folderRow = page.getByTestId('cue-list').locator('.pd-folder', { hasText: 'Gameplay' });
    await folderRow.getByTestId('folder-menu').click();
    await page.getByTestId('folder-obs-scene-toggle').click();
    await expect(folderRow.getByTestId('folder-obs-scene')).toBeVisible();
    const stateOn = async (key: string): Promise<string | null> => {
      const handle = await air.locator(`iframe[title="${key}"]:not([data-prepared])`).elementHandle().catch(() => null);
      const doc = await handle?.contentFrame();
      if (!doc) return null;
      return doc.evaluate(() => (window as unknown as { noacgMachineState?: () => { groups: Record<string, string> } }).noacgMachineState?.().groups.main ?? null).catch(() => null);
    };
    await expect.poll(() => stateOn(graphic), { timeout: 90_000, message: 'the joined graphic is built in its scene link' }).not.toBeNull();
    await expect.poll(() => stateOn(graphic), { timeout: 30_000, message: 'the joined graphic is on air in its scene link' }).not.toBe('off');
    await expect(page.getByTestId('production-publish-changes')).toHaveCount(0);
    await viewers.close();
  });

  test('two publishers finishing in reverse order leave the newer save published', async ({ page }) => {
    test.setTimeout(240_000);
    const { showId } = await published(page, `Auto race ${Date.now()}`);
    const second = await openSecondProductionPage(page, showId);
    // The first page's publish (in parts, 0135) is held on the wire until the second page's newer
    // one has landed.
    let release: (() => void) | null = null;
    const held = new Promise<void>((resolve) => {
      void page.route('**/rest/v1/rpc/control_publish_parts', async (route) => {
        if (route.request().method() !== 'POST' || release) return route.continue();
        release = () => void route.continue().catch(() => undefined);
        resolve();
      });
    });
    await edit(page, showId, 'label', 'Older save');
    await held;
    const older = await server(showId);
    // The second page takes that save in, then saves over it.
    await second.evaluate(async () => { await (await __noacgImport('/src/backend/syncController.ts')).syncNow(); });
    await expect.poll(() => second.evaluate(async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((x) => x.id === id)?.cues?.[0]?.label, showId), { timeout: 30_000 }).toBe('Older save');
    await edit(second, showId, 'label', 'Newer save');
    await expect.poll(async () => (await server(showId)).labels.includes('Newer save'), { timeout: 60_000 }).toBe(true);
    const newer = await server(showId);
    expect(newer.rev ?? 0).toBeGreaterThan(older.rev ?? 0);
    release!();
    // The older publish lands after it, or is told it is behind: the newer save stays published.
    await page.waitForTimeout(8_000);
    const end = await server(showId);
    expect(end.labels).toContain('Newer save');
    expect(end.labels).not.toContain('Older save');
    expect(end.published).toBe(newer.rev);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await second.close();
  });
  test('only what changed is sent, each image once, on both publish paths (live-publishing W5, AC-5)', async ({ page, browser }) => {
    test.setTimeout(300_000);
    // Seeded with parts on, so the production's images are stored under strong keys from the start.
    await setSwitch('partial_writes', true);
    try {
      const { showId, outputSlug, graphicId } = await published(page, `Parts ${Date.now()}`);
      // A graphic with an image of its own, unique to this run.
      const image = `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><!-- ${Date.now()} ${'x'.repeat(4000)} --><rect width="8" height="8"/></svg>`).toString('base64')}`;
      const addPictured = (name: string) =>
        page.evaluate(async ({ id, name, image }) => {
          const shows = await __noacgImport('/src/model/shows.ts');
          const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
          const s = shows.loadShows().find((x) => x.id === id)!;
          const t = s.graphics[0].template;
          const added = shows.addGraphicToShow(id, { ...t, name, assets: [...t.assets, { path: 'img/mark.svg', data: image }] });
          if (added.error) throw new Error(added.error);
          const failure = await commitDurableWrites();
          if (failure) throw new Error(failure);
        }, { id: showId, name, image });
      /** The revision before a change: `settled` waits for a newer one, saved and published. */
      let before = (await server(showId)).rev ?? 0;
      const settled = async (what: string) => {
        await expect.poll(async () => { const now = await server(showId); return now.rev !== null && now.rev > before && now.published === now.rev; }, { timeout: 60_000, message: `${what} saved and published` }).toBe(true);
        before = (await server(showId)).rev ?? 0;
      };
      await addPictured('Pictured');
      await settled('the pictured graphic');

      // Every request of a page from a moment on, with its bytes both ways.
      type Seen = { url: string; method: string; body: string; bytes: Promise<number> };
      const watch = (ctx: { on: (e: 'request', f: (r: import('@playwright/test').Request) => void) => void; off: (e: 'request', f: (r: import('@playwright/test').Request) => void) => void }) => {
        const seen: Seen[] = [];
        const on = (r: import('@playwright/test').Request) => {
          seen.push({ url: r.url(), method: r.method(), body: r.postData() ?? '', bytes: r.response().then(() => r.sizes()).then((z) => z.requestBodySize + z.requestHeadersSize + z.responseBodySize + z.responseHeadersSize).catch(() => 0) });
        };
        ctx.on('request', on);
        return { seen, stop: () => ctx.off('request', on) };
      };
      const rpcs = (seen: Seen[], name: string) => seen.filter((x) => x.url.includes(`/rpc/${name}`));
      /** Playwright can hear of a request later than this test reads the row it wrote: in 25 of 1,331
       *  presses measured on CI machines the row was there first (#3800). So a call is waited for
       *  before what was sent is judged. */
      const heard = (seen: Seen[], name: string, message: string) => expect.poll(() => rpcs(seen, name).length, { message }).toBeGreaterThan(0);

      /** R23: what a publish in parts left is what the whole path writes for the same record: the
       *  served publication (less its stamp; since 0134 composed from the head, `output` is not
       *  written), `panel` and the columns, compared as JSON with sorted keys. */
      const sameAsWhole = async (what: string) => {
        const rows = await (await service(`control_shows?id=eq.${showId}&select=panel,title,bindings,sources,collections,profile`)).json();
        rows[0].output = await served(showId);
        const diff = await page.evaluate(async ({ id, row }) => {
          const { buildOutputPayload, buildPanelSpec, readPanel } = await __noacgImport('/src/control/hostedControl.ts');
          const { loadShows } = await __noacgImport('/src/model/shows.ts');
          const { loadGraphics } = await __noacgImport('/src/model/library.ts');
          const { profileForPublish } = await __noacgImport('/src/model/profile.ts');
          const { canonicalJson } = await __noacgImport('/src/backend/unitPatch.ts');
          const show = loadShows().find((x) => x.id === id)!;
          const library = loadGraphics();
          // Each cue's `appearance` and `adjust` are the page's box measurement at publish, which both
          // paths take from the same call and this check cannot repeat: compared without them.
          const unmeasured = (o: Record<string, unknown>) => ({ ...o, cues: ((o.cues ?? []) as Record<string, unknown>[]).map(({ appearance: _a, adjust: _j, ...c }) => c) });
          const { ver: _ver, ...storedWhole } = row.output as Record<string, unknown>;
          const stored = unmeasured(storedWhole);
          const whole = {
            output: unmeasured(JSON.parse(JSON.stringify(await buildOutputPayload(show, library)))),
            panel: JSON.parse(JSON.stringify(buildPanelSpec(show, library, readPanel(row.panel)))),
            title: show.name,
            bindings: show.bindings ?? {},
            sources: show.sources ?? [],
            collections: show.collections ?? [],
            profile: profileForPublish(show.profile),
          };
          const got = { output: stored, panel: row.panel, title: row.title, bindings: row.bindings, sources: row.sources, collections: row.collections, profile: row.profile };
          // The stamp too, but for its time: the per-graphic digests and the identity the whole path
          // computes for this build, and `t` always written.
          const { stampPayload } = await __noacgImport('/src/control/payloadVersion.ts');
          const wholeVer = await stampPayload(await buildOutputPayload(show, library), null);
          const ver = (row.output as { ver?: { g?: unknown; h?: unknown; t?: unknown } }).ver ?? {};
          const stampDiffers = [canonicalJson(ver.g) !== canonicalJson(wholeVer.g) ? 'ver.g' : '', ver.h !== wholeVer.h ? 'ver.h' : '', typeof ver.t !== 'object' || ver.t === null ? 'ver.t' : ''].filter(Boolean);
          const differs = (a: unknown, b: unknown) => canonicalJson(a) !== canonicalJson(b);
          return stampDiffers.concat(Object.keys(whole).flatMap((k) => {
            const w = (whole as Record<string, unknown>)[k], g = (got as Record<string, unknown>)[k];
            if (!differs(w, g)) return [];
            if (k !== 'output') return [k];
            const wo = w as Record<string, unknown>, go = g as Record<string, unknown>;
            return [...new Set([...Object.keys(wo), ...Object.keys(go)])].filter((m) => differs(wo[m], go[m])).map((m) => `output.${m}: ${canonicalJson(wo[m]).slice(0, 300)} | ${canonicalJson(go[m]).slice(0, 300)}`);
          }));
        }, { id: showId, row: rows[0] });
        expect(diff, `${what}: the row equals the whole path's`).toEqual([]);
      };

      /** R23, the record: once this page's saves have landed, the stored body read back with its files
       *  equals the page's record. */
      const recordSame = async (what: string, team: string | null) => {
        await expect.poll(() => recordDiffers(team), { timeout: 30_000, message: `${what}: the stored record equals the page's` }).toEqual([]);
      };
      const recordDiffers = async (team: string | null) => {
        return page.evaluate(async ({ id, team }) => {
          const { loadShows } = await __noacgImport('/src/model/shows.ts');
          const { canonicalJson } = await __noacgImport('/src/backend/unitPatch.ts');
          const { rehydrateAssets, rehydrateSharedAssets, blobToDataUrl } = await __noacgImport('/src/backend/assets.ts');
          const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
          const { teamDoc } = await __noacgImport('/src/backend/teamProductions.ts');
          const sb = (await getSupabase())!;
          const download = async (key: string) => {
            const { data } = await sb.storage.from('user-assets').download(key);
            return data ? blobToDataUrl(data) : null;
          };
          const local = loadShows().find((x) => x.id === id)!;
          let stored: unknown;
          if (team) {
            const { data } = await sb.from('team_productions').select('doc').eq('id', id).single();
            stored = await rehydrateSharedAssets((data as { doc: unknown }).doc, download);
            return canonicalJson(stored) === canonicalJson(JSON.parse(JSON.stringify(teamDoc(local)))) ? [] : Object.keys(local).filter((k) => canonicalJson((stored as Record<string, unknown>)[k]) !== canonicalJson((JSON.parse(JSON.stringify(teamDoc(local))) as Record<string, unknown>)[k]));
          }
          const { data } = await sb.from('documents').select('body').eq('id', id).single();
          stored = await rehydrateAssets((data as { body: unknown }).body, download);
          const mine = JSON.parse(JSON.stringify(local)) as Record<string, unknown>;
          return Object.keys({ ...mine, ...(stored as Record<string, unknown>) }).filter((k) => canonicalJson((stored as Record<string, unknown>)[k]) !== canonicalJson(mine[k]));
        }, { id: showId, team });
      };

      /** R23, a new output: the payload composed from the head, the parts and the images, as the
       *  reader composes it, equals the whole resolve's for the same n. */
      const outputSame = async (what: string) => {
        // As an output reads: anonymous, with the public key.
        const rpc = async (fn: string, args: unknown) => (await anonRpc(fn, args)).json();
        const whole = (await rpc('control_output_resolve', { p_output_slug: outputSlug })).output as Record<string, unknown>;
        const head = (await rpc('control_output_head', { p_output_slug: outputSlug })).head as Record<string, unknown> & { graphics: { p: string }[] };
        expect(head, `${what}: a current head`).toBeTruthy();
        const parts = await rpc('control_output_parts', { p_output_slug: outputSlug, p_digests: head.graphics.map((r) => r.p) });
        const hashes = [...new Set(Object.values(parts as Record<string, { assets: { h?: string }[] }>).flatMap((p) => p.assets.flatMap((a) => (a.h ? [a.h] : []))))];
        const images: Record<string, string> = {};
        for (let ask = hashes; ask.length; ) {
          const got = await rpc('control_output_assets', { p_output_slug: outputSlug, p_hashes: ask });
          Object.assign(images, got.assets);
          ask = got.more;
        }
        const composed = { ...head, graphics: head.graphics.map((r) => {
          const body = (parts as Record<string, { assets: { h?: string }[] }>)[r.p];
          return { ...body, assets: body.assets.map(({ h, ...a }) => (h ? { ...a, data: images[h] } : a)) };
        }) };
        const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v);
        expect(JSON.stringify(sorted(composed)), `${what}: a new output's payload equals the whole resolve`).toBe(JSON.stringify(sorted(whole)));
      };

      const viewers = await browser.newContext();
      const air = await viewers.newPage();
      await air.goto(outputUrl(outputSlug, 'Desk P'));
      const holds = async () => ((await readyOf(air)) as { v?: { n: number } } | null)?.v?.n ?? 0;
      await expect.poll(holds, { timeout: 60_000 }).toBe((await server(showId)).n);
      const caught = async () => expect.poll(holds, { timeout: 60_000, message: 'the output holds the newest version' }).toBe((await server(showId)).n);

      // A pass lists every document changed in the minute before the newest one it holds
      // (LISTING_OVERLAP_MS, src/backend/supabaseProvider.ts): on a quick machine that is what this
      // file's set-up saved and deleted too, about 150 bytes each. The bound below is on the edit's
      // own cost, so let that minute pass before the edits that are measured.
      await expect
        .poll(
          () =>
            page.evaluate(async (id) => {
              const sb = (await (await __noacgImport('/src/backend/supabase.ts')).getSupabase())!;
              const since = new Date(Date.now() - 60_000).toISOString();
              const { count, error } = await sb.from('documents').select('id', { count: 'exact', head: true }).neq('id', id).gte('updated_at', since);
              return error ? error.message : count;
            }, showId),
          { timeout: 90_000, intervals: [1_000], message: 'no other document changed in the last minute' },
        )
        .toBe(0);
      // A first edit gives this page its own publish as the base.
      await edit(page, showId, 'label', 'Warm');
      await settled('the warm edit');
      await caught();

      // AC-5: one cue's text of 2 kB, save and publish together, under 20 kB; the output reads the
      // head and no graphic.
      const pageSeen = watch(page.context());
      const outSeen = watch(viewers);
      await edit(page, showId, 'label', 'L'.repeat(2048));
      await settled('the 2 kB cue edit');
      await caught();
      await heard(pageSeen.seen, 'documents_show_patch', 'the save went as a patch');
      await heard(pageSeen.seen, 'control_publish_parts', 'the publish went in parts');
      pageSeen.stop();
      outSeen.stop();
      const each = await Promise.all(pageSeen.seen.map(async (x) => ({ what: `${x.method} ${x.url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]}`, url: x.url, bytes: await x.bytes })));
      // The page's fixed-period polls run whether or not anyone edits (G4 section 11): reported, not
      // counted. This is a personal production, so the team refresh is one of them; so are the
      // renderer heartbeat and the publisher's revision check, each by its own shape. The log tail and
      // the two switch reads run every 30 s; the longer window at hosted latency meets them. So do the
      // look for an agent that asks (`agent_air_look`) and the read of the paired panels (`panel_list`).
      const polls = /\/rest\/v1\/(teams|team_members|team_productions)$|\/rpc\/(team_overview|audience_changes|control_tail_seq|partial_writes_state|auto_publish_state|agent_air_look|panel_list)$/;
      const shaped = /\/rest\/v1\/control_shows\?select=(output_seen_at|published_rev)&|\/rest\/v1\/documents\?select=rev&/;
      const bytes = each.filter((x) => !polls.test(x.what) && !shaped.test(x.url)).reduce((a, b) => a + b.bytes, 0);
      test.info().annotations.push({ type: 'cue-edit-bytes', description: `${bytes} over ${each.length} requests: ${each.sort((a, b) => b.bytes - a.bytes).slice(0, 12).map((x) => `${x.what} ${x.bytes}`).join('; ')}` });
      console.log('cue-edit-bytes', bytes, JSON.stringify(each.slice(0, 20)));
      expect(bytes, 'a 2 kB cue edit, save and publish together').toBeLessThan(20_000);
      expect(rpcs(outSeen.seen, 'control_output_head').length).toBeGreaterThan(0);
      await sameAsWhole('the cue edit');
      await recordSame('the cue edit', null);
      await outputSame('the cue edit');
      expect(rpcs(outSeen.seen, 'control_output_parts').length + rpcs(outSeen.seen, 'control_output_resolve').length, 'no graphic read for a cue edit').toBe(0);

      // #2532, phase 7 repair: the first edit after a reload, on a browser that kept nothing and
      // whose measurer has not answered yet, publishes every box the stored publication carries,
      // in parts, and keeps them through a refused publish and its retry (0135: no whole fallback),
      // and the parts publish sends the edited cue alone.
      const storedBoxes = async () => ((await served(showId))?.cues ?? []).map((c) => [c.id, c.adjust?.box ?? null]);
      const boxesBefore = await storedBoxes();
      expect(boxesBefore.some(([, b]) => b !== null), 'the production publishes a measured box').toBe(true);
      // The background measurer's frames answer nothing while this is set (their boxes are dropped
      // before the page hears them), so the edit's publish runs before any measurement.
      await page.context().addInitScript(() => {
        if (sessionStorage.getItem('e2e-hold-measure') !== '1') return;
        window.addEventListener('message', (ev) => {
          if ((ev.data as { type?: string } | null)?.type !== 'spx-preview-box') return;
          const frame = [...document.querySelectorAll('iframe')].find((f) => f.contentWindow === ev.source);
          if (frame?.style.transform.includes('scale(0.001)')) ev.stopImmediatePropagation();
        }, true);
      });
      const coldReload = async () => {
        await page.evaluate(() => {
          localStorage.removeItem('spx-gfx-measured');
          sessionStorage.setItem('e2e-hold-measure', '1');
        });
        await page.reload();
        await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
        // No wait for the stored boxes' read: a publish waits for it itself.
      };
      await coldReload();
      const coldSeen = watch(page.context());
      await edit(page, showId, 'label', 'Cold, in parts');
      await settled('the first edit after a cold reload');
      await heard(coldSeen.seen, 'control_publish_parts', 'the first edit after a cold reload went in parts');
      coldSeen.stop();
      expect(await storedBoxes(), 'in parts: every stored box kept').toEqual(boxesBefore);
      const cuesSent = rpcs(coldSeen.seen, 'control_publish_parts').flatMap((x) => ((JSON.parse(x.body) as { p_head?: { ops?: { m: string; put?: unknown[] }[] } }).p_head?.ops ?? []).filter((o) => o.m === 'cues').map((o) => o.put?.length ?? -1));
      expect(cuesSent, 'the edited cue alone').toEqual([1]);
      // The parts function refused: an automatic publish never falls back to a whole write (0135,
      // #3040); it writes nothing, reads red and retries, and the retry in parts, still before any
      // measurement, keeps every stored box (#2532). (A press, the one path that still falls back
      // to whole, names no stored stamp and so carries no stored box: ProductionPage appearanceFor.)
      await coldReload();
      const refusedSeen = publishes(page.context());
      await page.route('**/rest/v1/rpc/control_publish_parts', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"held by the test"}' }));
      await edit(page, showId, 'label', 'Cold, refused');
      await expect(page.getByTestId('production-status')).toContainText('Saved, not on the outputs', { timeout: 40_000 });
      expect(refusedSeen.parts(), 'the publish was tried in parts').toBeGreaterThan(0);
      expect(refusedSeen.whole, 'refused in parts: no whole write').toEqual([]);
      expect(await storedBoxes(), 'refused in parts: nothing written, every stored box kept').toEqual(boxesBefore);
      await page.unroute('**/rest/v1/rpc/control_publish_parts');
      await settled('the first edit after a cold reload, retried in parts');
      refusedSeen.stop();
      expect(refusedSeen.whole, 'the retry wrote no whole publication').toEqual([]);
      expect(await storedBoxes(), 'retried in parts: every stored box kept').toEqual(boxesBefore);

      // A teammate's box-only republish between this page's opening and its next edit: the box this
      // page read when it opened is not the stored one any more, so it is never written back over
      // theirs (the edit behaves as without a carry, as `main` does).
      await coldReload();
      const [target, oldBox] = boxesBefore.find(([, b]) => b !== null) as [string, { info: { x: number } | null; paint: { x: number } | null }];
      // A second writer page of this browser is refused, so the teammate's Publish press is made from
      // this page, and the page's own records of the store (its stored-box snapshot and its last
      // stamp) are then put back as they were: from this page's side, exactly a teammate's republish.
      const teammateOutcome = await page.evaluate(async ({ id, cueId }) => {
        const { publishControlShow } = await __noacgImport('/src/control/hostedControl.ts');
        const parts = await __noacgImport('/src/control/publishParts.ts');
        const { loadShows } = await __noacgImport('/src/model/shows.ts');
        const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
        const sb = (await getSupabase())!;
        // The snapshot read when the page opened, and the publication it stands for.
        await parts.storedBoxes(id);
        const own = parts.ownPublish(id);
        // The publication as readers serve it (since 0134 a publish in parts does not write `output`).
        const { readPublishedOutput } = await __noacgImport('/src/control/publishedRead.ts');
        const pub = await readPublishedOutput(sb, id);
        if (pub.error || !pub.data) return `the publication did not read: ${pub.error?.message ?? 'none'}`;
        const { data: rev } = await sb.from('control_shows').select('published_rev, published_ver').eq('id', id).single();
        const stored = rev as { published_rev: number; published_ver: unknown };
        // The page's reader serves the publication the row's stamp names (0133, 0134), not `output`.
        if (JSON.stringify((pub.data.output as { ver?: unknown }).ver ?? null) !== JSON.stringify(stored.published_ver)) return 'the page read a publication the stamp does not name';
        const row = { output: pub.data.output, published_rev: stored.published_rev } as unknown as { published_rev: number; output: { ver: Parameters<typeof parts.notePublishedBoxes>[1]; cues: { id: string; appearance?: unknown; adjust?: { box?: { info: { x: number } | null; paint: { x: number } | null } } }[] } };
        const shift = (r: { x: number } | null) => (r ? { ...r, x: r.x + 7 } : r);
        // The same cues as stored, one box measured a few pixels apart.
        const of = (cue: { id: string }) => {
          const c = row.output.cues.find((x) => x.id === cue.id);
          if (!c?.adjust) return undefined;
          const box = c.adjust.box && cue.id === cueId ? { ...c.adjust.box, info: shift(c.adjust.box.info), paint: shift(c.adjust.box.paint) } : c.adjust.box;
          return { ...(c.appearance ? { appearance: c.appearance } : {}), adjust: { ...c.adjust, box } };
        };
        const show = loadShows().find((x) => x.id === id)!;
        try {
          // Naming the stored revision, as a press from a page that saved it does (an unnamed one is
          // refused while automatic updates are on).
          await publishControlShow(show, of as never, row.published_rev);
        } catch (e) {
          return String(e);
        }
        parts.notePublishedBoxes(id, row.output.ver, row.output.cues);
        if (own) parts.noteOwnPublish(id, own);
        else parts.forgetOwnPublish(id);
        return 'published';
      }, { id: showId, cueId: target });
      expect(teammateOutcome, 'the teammate republished').toBe('published');
      const theirBox = (await storedBoxes()).find(([c]) => c === target)?.[1];
      expect(theirBox, 'the teammate moved the box').not.toEqual(oldBox);
      await edit(page, showId, 'label', 'After a teammate');
      await settled('the edit after a teammate republished');
      expect((await storedBoxes()).find(([c]) => c === target)?.[1], 'the old box is not written back over the teammate\'s').not.toEqual(oldBox);
      await page.evaluate(() => sessionStorage.removeItem('e2e-hold-measure'));
      await page.reload();
      await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
      await sameAsWhole('the edits after a cold reload');

      // The same image again: nothing uploaded; the output reads the one new part and no image.
      const again = watch(page.context());
      const againOut = watch(viewers);
      await addPictured('Pictured again');
      await settled('the second pictured graphic');
      await caught();
      again.stop();
      againOut.stop();
      expect(rpcs(again.seen, 'control_asset_put').length, 'an image already published is not put').toBe(0);
      expect(again.seen.filter((x) => x.url.includes('/storage/v1/object/') && x.method !== 'HEAD').length, 'nothing goes to Storage').toBe(0);
      expect(rpcs(againOut.seen, 'control_output_assets').length, 'the output reads an image once').toBe(0);
      const asked = rpcs(againOut.seen, 'control_output_parts').map((x) => (JSON.parse(x.body) as { p_digests: string[] }).p_digests.length);
      expect(asked, 'the output reads the one new graphic').toEqual([1]);
      await sameAsWhole('a graphic added');
      await recordSame('a graphic added', null);
      await outputSame('a graphic added');

      // Updating one graphic sends that graphic and no stored image.
      const update = watch(page.context());
      await page.evaluate(async ({ id, gid }) => {
        const shows = await __noacgImport('/src/model/shows.ts');
        const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
        const g = shows.loadShows().find((x) => x.id === id)!.graphics.find((x) => x.id === gid)!;
        const changed = shows.setGraphicCopyScript(id, gid, g.template.js, `${g.template.js}\n// AC-5 design update`);
        if (changed.error) throw new Error(changed.error);
        await commitDurableWrites();
      }, { id: showId, gid: graphicId });
      await settled('the design update');
      await heard(update.seen, 'documents_show_patch', 'the design update was saved as a patch');
      await heard(update.seen, 'control_publish_parts', 'the design update went in parts');
      update.stop();
      const sentParts = rpcs(update.seen, 'control_publish_parts').map((x) => (JSON.parse(x.body) as { p_parts: unknown[] }).p_parts.length);
      expect(sentParts, 'one graphic sent').toEqual([1]);
      expect(rpcs(update.seen, 'control_asset_put').length, 'no stored image sent').toBe(0);
      const patches = rpcs(update.seen, 'documents_show_patch').map((x) => JSON.parse(x.body) as { p_ops: { m: string; put?: unknown[] }[] });
      expect(patches.length).toBeGreaterThan(0);
      expect(patches.every((p) => p.p_ops.every((op) => op.m !== 'graphics' || (op.put ?? []).length === 1)), 'the save carries that graphic only').toBe(true);
      await sameAsWhole('the design update');
      await recordSame('the design update', null);
      await caught();
      await outputSame('the design update');

      // Issue #779 with parts on: a graphic whose record is not in this page's library keeps the saved
      // entries as published. A teammate publishes new ones; this page's next automatic publish,
      // whose own last publish is now stale, must publish over theirs, not its old copy.
      const foreign = await page.evaluate(async (id) => {
        const { loadShows } = await __noacgImport('/src/model/shows.ts');
        const { loadGraphics, resolveSavedGraphicDoc } = await __noacgImport('/src/model/library.ts');
        const lib = loadGraphics();
        return loadShows().find((x) => x.id === id)!.graphics.filter((g) => !resolveSavedGraphicDoc(g, lib)).map((g) => g.name);
      }, showId);
      expect(foreign.length, 'a graphic whose record this library does not hold').toBeGreaterThan(0);
      // A teammate's whole write of the publication they read: the served one (since 0134 `output`
      // alone can be older).
      const teammate = { output: (await served(showId)) as { ver: { n: number; r?: number } }, panel: (await (await service(`control_shows?id=eq.${showId}&select=panel`)).json())[0].panel as { name: string; entries: unknown[] }[] };
      teammate.output.ver = { ...teammate.output.ver, n: teammate.output.ver.n + 1 };
      const theirs = { id: 'from-a-teammate', label: 'From a teammate', values: {} };
      teammate.panel = teammate.panel.map((g) => (g.name === foreign[0] ? { ...g, entries: [theirs] } : g));
      const theirWrite = await service(`control_shows?id=eq.${showId}`, { method: 'PATCH', body: { output: teammate.output, panel: teammate.panel } });
      expect(theirWrite.status, await theirWrite.text()).toBeLessThan(300);
      await edit(page, showId, 'label', 'After a teammate');
      await settled('the publish after a teammate');
      const panelNow = (await (await service(`control_shows?id=eq.${showId}&select=panel`)).json())[0].panel as { name: string; entries: { id: string }[] }[];
      expect(panelNow.find((g) => g.name === foreign[0])!.entries.map((e) => e.id), 'the teammate\'s saved entries survive this page\'s publish').toEqual(['from-a-teammate']);

      // An old page's whole publish, of the publication it read, leaves the head stale (R14): it is
      // served `output` until the next publish, in parts, makes the head the publication again.
      // That publish writes the head only (0134, #2670 step 3), so `output` keeps the old page's
      // write: readers follow the stamp, not `output`.
      await setAuto(false);
      const marker = '/* an old page wrote this */';
      const stale = (await served(showId)) as { ver: { n: number }; graphics: { css: string }[] };
      stale.graphics[0].css += marker;
      stale.ver = { ...stale.ver, n: stale.ver.n + 1 };
      delete (stale.ver as { r?: number }).r;
      const wrote = await service(`control_shows?id=eq.${showId}`, { method: 'PATCH', body: { output: stale } });
      expect(wrote.status, await wrote.text()).toBeLessThan(300);
      const oldServed = await served(showId);
      expect(oldServed?.ver?.n, 'the old page\'s write is served').toBe(stale.ver.n);
      expect(JSON.stringify(oldServed?.graphics), 'a stale head is not served').toContain(marker);
      // The Publish press, automatic updates off, goes in parts too (R21).
      await page.reload();
      await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
      const press = watch(page.context());
      await edit(page, showId, 'label', 'Pressed');
      await pressPublishChanges(page);
      await expect.poll(async () => (await server(showId)).labels.includes('Pressed'), { timeout: 60_000 }).toBe(true);
      await heard(press.seen, 'control_publish_parts', 'the press went in parts');
      press.stop();
      // The press path's bytes, reported beside AC-5 (coordinator, #2361): this press follows a reload
      // and a stale head, so it reads the stored stamp.
      const pressEach = await Promise.all(press.seen.map(async (x) => ({ what: `${x.method} ${x.url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]}`, bytes: await x.bytes })));
      console.log('press-bytes', pressEach.filter((x) => !/\/rest\/v1\/(teams|team_members|team_productions)$|\/rpc\/(team_overview|audience_changes)$/.test(x.what)).reduce((a, b) => a + b.bytes, 0), JSON.stringify([...pressEach].sort((a, b) => b.bytes - a.bytes).slice(0, 8)));
      expect(JSON.stringify((await served(showId))?.graphics), 'the publication in parts is served, not the old page\'s').not.toContain(marker);
      await expectHeadPublished(showId, 'the head is the publication again');
      const after = await (await service(`control_shows?id=eq.${showId}&select=output`)).json();
      expect(JSON.stringify(after[0].output.graphics), 'output is left as the old page wrote it: a publish in parts writes the head only').toContain(marker);
      await sameAsWhole('the press after a stale head');
      await recordSame('the press after a stale head', null);
      await caught();
      await outputSame('the press after a stale head');

      // A team production: its saves go as patches too, and the stored document equals the page's.
      const teamId = await page.evaluate(async (id) => {
        const { createTeam } = await __noacgImport('/src/backend/teams.ts');
        const { moveProductionToTeam } = await __noacgImport('/src/backend/teamProductions.ts');
        const { loadShows } = await __noacgImport('/src/model/shows.ts');
        // `E2E team ` prefix, so teams.spec.ts's sweep deletes it if this run dies mid-way.
        const { team: made, error } = await createTeam(`E2E team parts ${Date.now()}`, 'Parts Owner');
        if (!made || error) throw new Error(error ?? 'no team');
        for (let i = 0; ; i += 1) {
          const moved = await moveProductionToTeam(loadShows().find((s) => s.id === id)!, made.id);
          if (!moved.error) break;
          if (i > 40 || !/signed-in account/.test(moved.error)) throw new Error(moved.error);
          await new Promise((r) => setTimeout(r, 500));
        }
        return made.id;
      }, showId);
      await page.reload();
      await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
      // The team's copy reaches the page's store with the team read.
      await expect.poll(() => page.evaluate(async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().some((x) => x.id === id && !!x.teamId), showId), { timeout: 30_000 }).toBe(true);
      const teamSaves = watch(page.context());
      for (const label of ['Team one', 'Team two']) {
        await edit(page, showId, 'label', label);
        await page.evaluate(async (id) => {
          const failure = await (await __noacgImport('/src/backend/teamProductions.ts')).flushTeamProduction(id);
          if (failure) throw new Error(failure);
        }, showId);
      }
      // The team's publish, in parts (G4 section 11), as a press sends it: its bytes reported, every
      // team read counted.
      await page.evaluate(async (id) => {
        const { publishControlShow } = await __noacgImport('/src/control/hostedControl.ts');
        const { loadShows } = await __noacgImport('/src/model/shows.ts');
        await publishControlShow(loadShows().find((x) => x.id === id)!);
      }, showId);
      await expect.poll(async () => (await server(showId)).labels.includes('Team two'), { timeout: 30_000, message: 'the team edit published' }).toBe(true);
      await heard(teamSaves.seen, 'team_production_patch', 'a team save went as a patch');
      await heard(teamSaves.seen, 'control_publish_parts', 'a team publish went in parts');
      teamSaves.stop();
      const teamEach = await Promise.all(teamSaves.seen.map(async (x) => ({ what: `${x.method} ${x.url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]}`, bytes: await x.bytes })));
      const teamBytes = teamEach.filter((x) => !/\/rpc\/audience_changes$/.test(x.what)).reduce((a, b) => a + b.bytes, 0);
      test.info().annotations.push({ type: 'team-edits-bytes', description: `${teamBytes} over ${teamEach.length} requests for two team edits, every team read counted (reported, not judged)` });
      console.log('team-edits-bytes', teamBytes, teamEach.length, JSON.stringify([...teamEach].sort((a, b) => b.bytes - a.bytes).slice(0, 6)));
      await recordSame('a team save', teamId);
      await page.evaluate(async ([id, team]) => {
        const { unpublishControlShow } = await __noacgImport('/src/control/hostedControl.ts');
        await unpublishControlShow(id).catch(() => undefined);
        await (await __noacgImport('/src/backend/teams.ts')).deleteTeam(team);
      }, [showId, teamId] as [string, string]).catch(() => undefined);
      await viewers.close();
    } finally {
      await setSwitch('partial_writes', false).catch(() => undefined);
    }
  });
});
