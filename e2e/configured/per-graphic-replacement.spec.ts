// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). The offline suite cannot walk what these paths change.
//
// PER-GRAPHIC REPLACEMENT ON TWO OUTPUTS (docs/work-specs/per-graphic-replacement/spec.md AC-1,
// AC-2, AC-5, G2): one production published to two browser outputs, a scorebug taken on air from
// the production page, then two publishes from its header's Publish changes. The first changes the
// lower third: both outputs swap it in place, each on its own, with the scorebug's frame and the
// page itself untouched. The second changes the scorebug while it is on air: both outputs keep it,
// both rows read "Waiting for clear", and after its Out both swap it. The offline
// e2e/output-prepare.spec.ts covers the same rules on one output in detail.
// A REPLACED BRAND LOGO (#4824), the last test: a graphic on air on a whole output and on an OBS scene
// link, its brand's logo replaced and sent before a slow publish, with a reload between, then the next
// logo published first and sent after.
// covers: src/output/swap.ts, src/output/prepare.ts, src/output/stage.ts, src/output/main.ts, src/control/readiness.ts, src/control/productionLook.ts, src/control/airState.ts, src/components/home/ProgramStage.tsx, src/components/home/MultiviewPage.tsx, src/components/home/ProductionPage.tsx

import { publishProduction } from '../_publish';
import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic } from '../_create';
import { clearPublishedShows, haveCreds, readyOf, receivedOf, signIn, wipeMyGraphics, unpublishForCleanup, type ReadyWindow } from './_helpers';
import { installDoor } from '../_door';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset — configured-mode spec');

const SCOREBUG = 'House Scorebug';
const STRAP = 'Hairline';

/** Bootstrap a catalog graphic and save it in the library, as a graphic made and saved from Home. */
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

/** Edit a production graphic's design in the library, as the editor's save does, then take it
 *  into the production with Update (live-publishing O4): the copy is what publishes. */
async function editInLibrary(page: Page, showId: string, graphic: string, css: string): Promise<void> {
  const edited = await page.evaluate(
    async ([id, name, added]) => {
      const { loadShows, updateCopyFromLibrary } = await __noacgImport('/src/model/shows.ts');
      const { loadGraphics, newerLibraryDesign, resolveSavedGraphicDoc, updateGraphic } = await __noacgImport('/src/model/library.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const pooled = loadShows().find((s) => s.id === id)?.graphics.find((g) => g.name === name);
      const doc = pooled ? resolveSavedGraphicDoc(pooled, loadGraphics()) : undefined;
      if (!pooled || !doc) return false;
      const { error } = updateGraphic(doc.id, { template: { ...doc.template, css: `${doc.template.css}\n${added}` } });
      if (error) return false;
      const newer = newerLibraryDesign(pooled, loadGraphics());
      if (!newer) return false;
      const updated = updateCopyFromLibrary(id, pooled.id, newer, pooled.savedAt);
      return !updated.error && !(await commitDurableWrites());
    },
    [showId, graphic, css] as [string, string, string],
  );
  expect(edited, `${graphic} is a library graphic of the production`).toBe(true);
}

/** The frame on air for a graphic on an output (not one prepared beside it). */
const frameOf = (air: Page, graphic: string) => air.locator(`iframe[title="${graphic}"]:not([data-prepared])`);
const mark = (air: Page, graphic: string) => frameOf(air, graphic).evaluate((el) => el.setAttribute('data-probe', 'before'));
/** The place a graphic holds on an output. */
const placeOf = async (air: Page, graphic: string) =>
  JSON.parse((await frameOf(air, graphic).getAttribute('data-appearance')) ?? 'null') as { frame: { dx: number } } | null;
const marked = (air: Page, graphic: string) => frameOf(air, graphic).evaluate((el) => el.getAttribute('data-probe'));

test('two outputs each swap a changed graphic in place, and hold one on air until it is cleared', async ({ page, browser }) => {
  test.setTimeout(420_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  await libraryGraphic(page, SCOREBUG);
  await libraryGraphic(page, STRAP);
  const showId = await page.evaluate(
    async ([showName, names]) => {
      const { createShowNamedChecked, addGraphicToShow, loadShows, setGraphicAdjust } = await __noacgImport('/src/model/shows.ts');
      const { loadGraphics } = await __noacgImport('/src/model/library.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const { useRouter } = await __noacgImport('/src/app/router.ts');
      const { show, error: notCreated } = createShowNamedChecked(showName);
      if (notCreated) throw new Error(notCreated);
      for (const name of names) {
        const doc = loadGraphics().find((g) => g.name === name);
        if (!doc) throw new Error(`no library graphic ${name}`);
        const { error } = addGraphicToShow(show.id, doc.template, { graphicId: doc.id });
        if (error) throw new Error(error);
      }
      // The scorebug moved to the bottom right on the playout page.
      const bug = loadShows().find((s) => s.id === show.id)?.graphics.find((g) => g.name === names[0]);
      const { error: notMoved } = setGraphicAdjust(show.id, bug?.id ?? '', { place: 'br' });
      if (notMoved) throw new Error(notMoved);
      const failure = await commitDurableWrites();
      if (failure) throw new Error(failure);
      useRouter.getState().navigate({ view: 'production', id: show.id });
      // Answer from a later task (rule e2e/async-whose-last-act-starts-work).
      await new Promise((resolve) => setTimeout(resolve));
      return show.id;
    },
    [`Swap ${Date.now()}`, [SCOREBUG, STRAP]] as [string, string[]],
  );
  await expect(page.getByTestId('production-page')).toBeVisible();
  await publishProduction(page);
  await page.getByTestId('production-status').click();
  const outputSlug = await page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find((x) => x.id === id)?.outputSlug ?? '';
  }, showId);
  expect(outputSlug).toBeTruthy();

  // Two outputs, signed out as in a studio.
  const anon = await browser.newContext();
  await installDoor(anon);
  const outputs: { page: Page; reloads: number }[] = [];
  for (const name of ['Desk A', 'Desk B']) {
    const air = await anon.newPage();
    await air.goto(`/output?production=${encodeURIComponent(outputSlug)}&name=${encodeURIComponent(name)}&debug=1`);
    await expect(air.locator('pre')).toContainText('realtime: following', { timeout: 60_000 });
    await expect.poll(() => air.evaluate(() => (window as ReadyWindow).__noacgLive!.presence()), { timeout: 30_000 }).not.toBe('joining');
    if ((await air.evaluate(() => (window as ReadyWindow).__noacgLive!.presence())) !== 'joined') {
      await anon.close();
      test.skip(true, 'this server has no live topic (migration 0068): a publish asks outputs over Presence');
    }
    await expect.poll(async () => (await readyOf(air))?.n, { timeout: 60_000 }).toBe(2);
    const entry = { page: air, reloads: 0 };
    air.on('domcontentloaded', () => {
      entry.reloads += 1;
    });
    outputs.push(entry);
  }

  // The scorebug on air from the production page.
  await page.getByTestId('select-cue').filter({ hasText: SCOREBUG }).first().click();
  await page.getByTestId('verb-take').click();
  for (const { page: air } of outputs) {
    await expect.poll(() => air.locator('body').getAttribute('data-plays'), { timeout: 30_000 }).toBe('1');
    await mark(air, SCOREBUG);
    await mark(air, STRAP);
  }
  // Both outputs reported running it: PROGRAM says "ran", never more (live-publishing G2 section 6).
  await expect(page.getByTestId('program-air')).toHaveAttribute('data-state', 'ran', { timeout: 15_000 });
  await expect(page.getByTestId('program-air')).toHaveAttribute('title', /A browser cannot prove the broadcast picture/);

  // ── AC-1: the lower third changes while the scorebug is up. Each output swaps it on its own. ──
  await editInLibrary(page, showId, STRAP, '/* first change */');
  await expect(page.getByTestId('production-publish-changes')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('production-publish-changes').click();
  for (const { page: air } of outputs) {
    await expect.poll(async () => (await readyOf(air))?.v?.n ?? 0, { timeout: 120_000 }).toBe(2);
    expect((await readyOf(air))?.chg).toBeUndefined();
    await expect.poll(() => marked(air, STRAP)).toBeNull();
    expect(await marked(air, SCOREBUG), 'the scorebug on air is the same frame').toBe('before');
    expect(await air.locator('body').getAttribute('data-plays'), 'no entrance replayed').toBe('1');
  }

  // ── AC-2: the scorebug itself changes while on air. Both outputs keep it and say so. ──
  // PROGRAM says that it shows another design than air, from the edit to the Out (#4172).
  const otherDesign = page.getByTestId('program-other-design');
  await expect(otherDesign, 'the changed lower third is not on air').toBeHidden();
  await editInLibrary(page, showId, SCOREBUG, '.scoreboard-box { padding-left: 260px !important; }');
  await expect(otherDesign).toHaveAttribute('title', new RegExp(SCOREBUG), { timeout: 15_000 });
  await expect(page.getByTestId('production-publish-changes')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('production-publish-changes').click();
  for (const { page: air } of outputs) {
    await expect.poll(async () => (await readyOf(air))?.chg?.w ?? [], { timeout: 120_000 }).toEqual([SCOREBUG]);
    expect(await marked(air, SCOREBUG)).toBe('before');
  }
  await expect(otherDesign).toBeVisible();
  // O3 (live-publishing G2 section 5): green, naming the graphic that takes its new design at its next Take.
  await expect(page.getByTestId('production-status')).toContainText(`${SCOREBUG}: new design at next Take`, { timeout: 30_000 });
  await page.getByTestId('production-status').click();
  const panel = page.getByTestId('production-status-panel');
  for (const name of ['Desk A', 'Desk B']) {
    await expect(panel.getByTestId('ready-output').filter({ hasText: name })).toContainText(`${SCOREBUG}: new design at next Take`, { timeout: 30_000 });
  }
  await page.screenshot({ path: test.info().outputPath('waiting-for-clear.png') });
  await page.keyboard.press('Escape');

  // Update pressed now: the page resolves the bottom right for the wider design it published, and
  // both outputs still run the narrower one, so each keeps the scorebug where its own design ends (#1733).
  const taken = await Promise.all(outputs.map(({ page: air }) => placeOf(air, SCOREBUG)));
  for (const place of taken) expect(place?.frame.dx, 'the scorebug was taken at the bottom right').toBeTruthy();
  await page.getByTestId('select-cue').filter({ hasText: SCOREBUG }).first().click();
  const before = await Promise.all(outputs.map(({ page: air }) => receivedOf(air)));
  await page.getByTestId('verb-update').click();
  for (const [i, { page: air }] of outputs.entries()) {
    await expect.poll(() => receivedOf(air), { timeout: 30_000 }).toBeGreaterThan(before[i]);
    expect(await placeOf(air, SCOREBUG)).toEqual(taken[i]);
  }

  // Out: both outputs take the new scorebug once it has cleared.
  await page.getByTestId('select-cue').filter({ hasText: SCOREBUG }).first().click();
  await page.getByTestId('verb-out').click();
  for (const { page: air, reloads } of outputs) {
    await expect.poll(async () => (await readyOf(air))?.v?.n ?? 0, { timeout: 60_000 }).toBe(3);
    expect((await readyOf(air))?.chg).toBeUndefined();
    expect(await marked(air, SCOREBUG)).toBeNull();
    expect((await placeOf(air, SCOREBUG))?.frame.dx, 'the wider design keeps the bottom right').toBeLessThan(taken[0]!.frame.dx - 100);
    expect(reloads, 'no output reloaded for a graphic change').toBe(0);
  }
  await expect(page.getByTestId('production-status')).not.toContainText('new design at next Take', { timeout: 30_000 });
  await expect(otherDesign).toBeHidden();

  await unpublishForCleanup(page);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  await anon.close();
});

// ── HELD TAKES AND THE HONEST LIGHT (live-publishing G2, AC-3) ─────────────────────────────────
// Two graphics are added and published while each output's read of the payload is held back on
// purpose: until that output reports the held Take (Desk A), or reports it held past 5 s (Desk B),
// so a slow machine changes how long the hold is and never what is pressed inside it. The second is
// taken and taken out while loading: it is never shown. The Take of the first reaches both outputs
// before they hold it: Desk A shows it with its entrance once loaded, Desk B (past 5 s) shows it at
// its final state without its entrance and says so. Meanwhile the production page's light is never
// green, and it is green again once both outputs have run everything pressed.
const LOWER = 'News Strip';

test('a Take of a graphic still loading plays once loaded, a cancelled one never shows, and the light waits for both outputs', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  for (const name of [SCOREBUG, STRAP, LOWER]) await libraryGraphic(page, name);
  const showId = await page.evaluate(async (showName) => {
    const { createShowNamedChecked, addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { useRouter } = await __noacgImport('/src/app/router.ts');
    const { show, error: notCreated } = createShowNamedChecked(showName);
    if (notCreated) throw new Error(notCreated);
    const doc = loadGraphics().find((g) => g.name === 'House Scorebug');
    if (!doc) throw new Error('no scorebug');
    const { error } = addGraphicToShow(show.id, doc.template, { graphicId: doc.id });
    if (error) throw new Error(error);
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    useRouter.getState().navigate({ view: 'production', id: show.id });
    await new Promise((resolve) => setTimeout(resolve));
    return show.id;
  }, `Held ${Date.now()}`);
  await expect(page.getByTestId('production-page')).toBeVisible();
  await publishProduction(page);
  const outputSlug = await page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find((x) => x.id === id)?.outputSlug ?? '';
  }, showId);
  const anon = await browser.newContext();
  await installDoor(anon);
  const outputs: { page: Page; name: string; release: () => void }[] = [];
  for (const name of ['Desk A', 'Desk B']) {
    const air = await anon.newPage();
    // What an output says when it gives up on a held Take: printed, so a failure names its cause.
    air.on('console', (m) => {
      if (/did not play here|output stage/.test(m.text())) console.log(`[${name}] ${m.text()}`);
    });
    await air.goto(`/output?production=${encodeURIComponent(outputSlug)}&name=${encodeURIComponent(name)}&debug=1`);
    await expect(air.locator('pre')).toContainText('realtime: following', { timeout: 60_000 });
    await expect.poll(() => air.evaluate(() => (window as ReadyWindow).__noacgLive!.presence()), { timeout: 30_000 }).not.toBe('joining');
    const joined = (await air.evaluate(() => (window as ReadyWindow).__noacgLive!.presence())) === 'joined';
    if (!joined) await anon.close();
    test.skip(!joined, 'this server has no live topic (migration 0068): outputs report on Presence');
    await expect.poll(async () => (await readyOf(air))?.n, { timeout: 60_000 }).toBe(1);
    // From here a read of the published payload waits for `release`: the loading delayed on purpose.
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await air.route('**/rest/v1/rpc/control_output_resolve*', async (route) => {
      await released;
      await route.continue().catch(() => {});
    });
    outputs.push({ page: air, name, release });
  }
  const status = page.getByTestId('production-status');
  await expect(status).toHaveAttribute('data-tone', 'ok', { timeout: 60_000 });

  // Both new graphics join the production and are published.
  await page.evaluate(async ([id, names]) => {
    const { addGraphicToShow } = await __noacgImport('/src/model/shows.ts');
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    for (const name of names) {
      const doc = loadGraphics().find((g) => g.name === name);
      if (!doc) throw new Error(`no ${name}`);
      const { error } = addGraphicToShow(id, doc.template, { graphicId: doc.id });
      if (error) throw new Error(error);
    }
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
  }, [showId, [STRAP, LOWER]] as [string, string[]]);
  // Added graphics go out by themselves (live-production-reliability P2): the stored stamp names both.
  const storedNames = () =>
    page.evaluate(async (id) => {
      const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
      const { data } = await (await getSupabase())!.from('control_shows').select('published_ver').eq('id', id).maybeSingle();
      return Object.keys((data as { published_ver?: { g?: Record<string, string> } } | null)?.published_ver?.g ?? {}).sort();
    }, showId);
  await expect.poll(storedNames, { timeout: 60_000 }).toEqual([SCOREBUG, STRAP, LOWER].sort());
  await expect(page.getByTestId('production-publish-changes')).toHaveCount(0);
  await expect(status).not.toContainText('Adding', { timeout: 30_000 });

  // The second strap taken and taken out, then a Take of the strap, while both outputs load them. The
  // strap goes last: an output that reports its Take has every press before it, and the 5 s its
  // entrance has starts after the slowest clicks.
  const tookAt = Date.now();
  await page.getByTestId('select-cue').filter({ hasText: LOWER }).first().click();
  await page.getByTestId('verb-take').click();
  await page.getByTestId('verb-out').click();
  await page.getByTestId('select-cue').filter({ hasText: STRAP }).first().click();
  await page.getByTestId('verb-take').click();
  const releaseWhenHeld = async ({ page: air, release }: (typeof outputs)[number], kinds: string[]) => {
    await air.waitForFunction(
      ([graphic, wanted]) => {
        const live = (window as unknown as { __noacgLive: { entry(): { ready?: { run?: { h: Record<string, [number, string]> } } } } }).__noacgLive;
        const kind = live.entry().ready?.run?.h[graphic as string]?.[1];
        return kind !== undefined && wanted.includes(kind);
      },
      [STRAP, kinds] as [string, string[]],
      { timeout: 30_000 },
    );
    release();
  };
  await releaseWhenHeld(outputs[0], ['loading']);
  const lateRelease = releaseWhenHeld(outputs[1], ['late']);

  // Never green while an output has not run what was pressed (E1), sampled through the hold.
  const tones: string[] = [];
  const kinds: string[] = [];
  const b = outputs[1].page;
  while (Date.now() - tookAt < 30_000) {
    // The light first: the hold read after it was there when the light was read.
    const tone = (await status.getAttribute('data-tone')) ?? '';
    // What Desk B has run, as its Presence entry says it (live-publishing G2 section 1).
    const run = await b.evaluate(() => (window as unknown as { __noacgLive: { entry(): { ready?: { run?: { h: Record<string, [number, string]> } } } } }).__noacgLive.entry().ready?.run);
    const held = !run || Object.keys(run.h).length > 0;
    if (run?.h[STRAP]) kinds.push(run.h[STRAP][1]);
    if (!held && (await b.locator(`iframe[title="${STRAP}"]`).count()) > 0) break;
    tones.push(tone);
    await page.waitForTimeout(250);
  }
  await lateRelease;
  expect(tones.length, 'the light was sampled while Desk B held the Take').toBeGreaterThan(4);
  expect(tones.filter((t) => t === 'ok'), 'the light is never green while an output holds a Take').toEqual([]);
  // Once late, it says so until it shows: a page may keep its light green over a `placing` wait (#4447).
  expect(kinds).toContain('late');
  expect(kinds.slice(kinds.indexOf('late')).filter((k) => k !== 'late'), 'a late Take reads late until it shows').toEqual([]);
  // Desk B waited past 5 s: its Take appeared without its entrance, and it says so.
  await expect
    .poll(() => b.evaluate(() => ((window as unknown as { __noacgLive: { entry(): { ready?: { lt?: { g: string }[] } } } }).__noacgLive.entry().ready?.lt ?? []).map((l) => l.g)), { timeout: 60_000 })
    .toContain(STRAP);

  for (const { page: air, name } of outputs) {
    // The strap ran once on each output; the second strap was cancelled while it loaded and was
    // never played at all, so its frame never showed (`data-plays` counts every entrance).
    await expect.poll(() => air.locator('body').getAttribute('data-plays'), { timeout: 60_000, message: name }).toBe('1');
    // The Take's own values reached the strap's document before its entrance (the update that came
    // before the play, settled while the frame loaded): it airs the cue, not the template's defaults.
    const handed = await air.evaluate((g) => (window as unknown as { __noacgLive: { handed(g: string): unknown } }).__noacgLive.handed(g), STRAP);
    expect(handed, `${name}: the strap's document was handed the cue's values`).toBeTruthy();
    expect(Object.keys(handed as object).length, `${name}: with the cue's fields`).toBeGreaterThan(0);
    await expect(air.locator(`iframe[title="${LOWER}"]`)).toHaveCount(1, { timeout: 60_000 });
  }
  // Everything pressed has run on both outputs: green, and the panel names the late Take.
  await expect(status).toHaveAttribute('data-tone', 'ok', { timeout: 60_000 });
  await expect(status).toContainText('Ready');
  await page.screenshot({ path: test.info().outputPath('held-take-green.png') });
  await anon.close();
  await unpublishForCleanup(page);
});

test('a replaced brand logo leaves the old one on air until its slow publish is done, on the output, on an OBS scene link and in the multiview', async ({ page, browser }) => {
  test.setTimeout(420_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  await libraryGraphic(page, 'Glass Mark');
  const gif = (colour: string) => `data:image/gif;base64,R0lGODlhAQABAIAAA${colour}AP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7`;
  const [FIRST, SECOND, THIRD, FOURTH] = [gif('P8A'), gif('AD/'), gif('AP8'), gif('P//')];
  /** The brand saved again with another logo, as the brand editor saves it. */
  const saveBrand = (name: string, data: string) => page.evaluate(async ([name, logo]) => {
    const { addLook, loadLooks, upsertLook } = await __noacgImport('/src/model/packets.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const brand = { styleTag: 'clean', palette: { id: 'custom', name: 'Custom', styleTags: [], accent: '#00a3ff', text: '#ffffff', textDim: '#cccccc', panel: '#101820' }, fontId: 'oswald', customFont: null, logo: { path: 'images/mark.gif', data: logo } };
    const saved = loadLooks().find((l) => l.name === name);
    if (saved) upsertLook({ ...saved, brand: brand as never, updatedAt: new Date().toISOString() });
    else addLook(name, brand as never);
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
  }, [name, data] as const);
  await saveBrand('Logo Night', FIRST);
  await saveBrand('Second Night', THIRD);
  await saveBrand('Third Night', FOURTH);
  const { showId, scene } = await page.evaluate(async (name) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { show } = m.createShowNamedChecked(name);
    const doc = loadGraphics().find((g) => g.name === 'Glass Mark')!;
    m.addGraphicToShow(show!.id, doc.template, { graphicId: doc.id });
    const cue = m.loadShows().find((s) => s.id === show!.id)!.cues![0];
    const folder = m.addFolderFromSelection(show!.id, [cue.id], 'Gameplay').folderId!;
    m.setFolderObsScene(show!.id, folder, true);
    m.setShowObsScenes(show!.id, true);
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    return { showId: show!.id, scene: folder };
  }, `Logo ${Date.now()}`);
  const openPage = async () => {
    await page.goto(`/app#/production/${showId}`);
    await page.reload();
    await expect(page.getByTestId('production-page')).toBeVisible();
  };
  const openLook = async () => {
    if (await page.getByTestId('look-send').isVisible()) return;
    await page.getByTestId('production-setup').click();
    await page.getByTestId('setup-look').click();
  };
  await openPage();
  await openLook();
  await page.getByTestId('look-brand').selectOption({ label: 'Logo Night' });
  await page.getByTestId('look-on').click();
  await expect(page.getByTestId('look-logo')).toBeChecked();
  await openPage();
  await publishProduction(page);
  const slug = await page.evaluate(async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)?.outputSlug ?? '', showId);
  expect(slug).toBeTruthy();

  const anon = await browser.newContext();
  await installDoor(anon);
  const links = [`/output?production=${encodeURIComponent(slug)}`, `/output?production=${encodeURIComponent(slug)}&scene=${encodeURIComponent(scene)}`];
  const airs: Page[] = [];
  const loaded = async (air: Page) => {
    await expect.poll(() => air.evaluate(() => (window as ReadyWindow).__noacgLive?.presence() ?? 'joining'), { timeout: 60_000 }).toBe('joined');
    await expect.poll(async () => (await readyOf(air))?.n, { timeout: 60_000 }).toBe(1);
  };
  for (const url of links) {
    const air = await anon.newPage();
    await air.goto(url);
    await loaded(air);
    airs.push(air);
  }
  const tab = await page.context().newPage();
  await tab.goto(`/app#/multiview/${showId}`);
  await expect(tab.getByTestId('multiview')).toBeVisible({ timeout: 30_000 });
  await page.bringToFront();
  const mark = (at: Page, frame = 'iframe[title="Glass Mark"]:not([data-prepared])') => at.frameLocator(frame).first().locator('img[class*="-logo"]').first();
  const onAir = () => [...airs.map((air) => mark(air)), ...[page, tab].map((at) => mark(at, '[data-testid="mv-stage"] iframe'))];
  const NAMES = ['the output', 'the scene link', 'the multiview on the production page', 'the multiview tab'];
  const everywhere = async (picture: string, why: string) => {
    for (const [i, img] of onAir().entries()) {
      const where = `${why}: ${NAMES[i]}`;
      await expect(img, where).toHaveAttribute('src', picture, { timeout: 60_000 });
      await expect(img, where).toBeVisible();
    }
  };
  // The first publish takes a scene's own graphic (control/sceneJoin.ts), so nothing is pressed here.
  await everywhere(FIRST, 'on air');
  /** Every picture an output's slot is given from here on: the design's own must never be among them. */
  const watch = async (air: Page) => {
    await mark(air).evaluate((img) => {
      const w = img.ownerDocument.defaultView as unknown as { __seen: string[] };
      w.__seen = [];
      new MutationObserver(() => w.__seen.push(img.getAttribute('src') ?? '')).observe(img, { attributes: true, attributeFilter: ['src'] });
    });
  };
  const seen = (air: Page) => mark(air).evaluate((img) => (img.ownerDocument.defaultView as unknown as { __seen: string[] }).__seen);
  for (const air of airs) await watch(air);
  const sent = async (press: () => Promise<void>) => {
    const before = await Promise.all(airs.map((air) => receivedOf(air)));
    await press();
    for (const [i, air] of airs.entries()) await expect.poll(() => receivedOf(air), { timeout: 30_000 }).toBeGreaterThan(before[i]);
  };

  // ── SENT FIRST, while its publish hangs. ──
  await saveBrand('Logo Night', SECOND);
  await openPage();
  await openLook();
  await page.getByTestId('look-newest-brand').click();
  await expect(page.getByTestId('look-newest-brand')).toHaveCount(0);
  await everywhere(FIRST, 'the new logo chosen, nothing pressed');
  await sent(() => page.getByTestId('look-send').click());
  await everywhere(FIRST, 'sent, not published');
  // The output and the operator's page both reload before the publish, and the graphic is taken again.
  await airs[0].reload();
  await loaded(airs[0]);
  await openPage();
  await everywhere(FIRST, 'reloaded before the publish');
  await watch(airs[0]);
  await page.getByTestId('select-cue').filter({ hasText: 'Glass Mark' }).first().click();
  await sent(() => page.getByTestId('verb-retake').click());
  await everywhere(FIRST, 'taken again before the publish');
  await page.screenshot({ path: test.info().outputPath('sent-before-publish.png') });
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let asked = 0;
  // A publish writes the row, or its parts in several calls.
  await page.route(/\/rest\/v1\/(control_shows|rpc\/control_publish_parts)/, async (route) => {
    if (!['POST', 'PATCH'].includes(route.request().method())) return route.continue();
    asked += 1;
    await held;
    await route.continue();
  });
  await page.getByTestId('production-publish-changes').click();
  await expect.poll(() => asked, { timeout: 60_000 }).toBeGreaterThan(0);
  await everywhere(FIRST, 'while the publish is slow');
  // Another brand chosen meanwhile is not what this publish carries.
  await openLook();
  await page.getByTestId('look-brand').selectOption({ label: 'Second Night' });
  release();
  await everywhere(SECOND, 'published');
  for (const air of airs) {
    const pictures = await seen(air);
    expect(pictures.filter((src) => src !== FIRST && src !== SECOND), 'never the design without its logo').toEqual([]);
  }

  // ── PUBLISHED FIRST: air waits for Send, and then has the file at once. ──
  // The graphic on air keeps its own document until it is off, so its newer version is a change it waits with.
  const version = async (air: Page) => {
    const ready = (await readyOf(air)) as { v?: { n: number } | null; chg?: { v?: { n: number } } } | null;
    return Math.max(ready?.v?.n ?? 0, ready?.chg?.v?.n ?? 0);
  };
  const before = await Promise.all(airs.map(version));
  // From another page: this one reads which files that publish brought, and goes by them.
  const other = await page.context().newPage();
  await other.goto(`/app#/production/${showId}`);
  await other.getByTestId('production-publish-changes').click({ timeout: 30_000 });
  for (const [i, air] of airs.entries()) await expect.poll(() => version(air), { timeout: 120_000 }).toBeGreaterThan(before[i]);
  await everywhere(SECOND, 'published, not sent');
  await sent(() => page.getByTestId('look-send').click());
  await everywhere(THIRD, 'sent');
  await other.close();
  await openLook();
  await page.getByTestId('look-brand').selectOption({ label: 'Third Night' });
  await sent(() => page.getByTestId('look-send').click());
  await everywhere(THIRD, 'the next one sent, after a publish from another page');
  for (const air of airs) {
    const pictures = await seen(air);
    expect(pictures.filter((src) => ![FIRST, SECOND, THIRD].includes(src)), 'never the design without its logo').toEqual([]);
  }
  await page.screenshot({ path: test.info().outputPath('published-then-sent.png') });

  await unpublishForCleanup(page);
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  await anon.close();
});
