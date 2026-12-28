// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). The offline suite cannot walk what these paths change.
//
// READY (Phase 6 Step 3: docs/work-specs/playout-ready/spec.md AC-1 to AC-7). An output decides for
// itself whether it is ready and says so in its Presence entry; the production page reads one line
// from those entries: the plan's words, a broken graphic named, a newer version taken a graphic at
// a time, and an output that was there and is gone in red. None of it exists offline: there is no
// production to resolve and no topic to join.
// covers: src/control/readiness.ts, src/control/payloadVersion.ts, src/components/control/OutputHealth.tsx, src/output/main.ts, src/output/stage.ts, src/preview/composeDocument.ts, src/model/readyMemory.ts
//
// OBS SCENE MONITORING (docs/work-specs/obs-scenes/spec.md OS3, AC-6; rules M2 to M8), the second
// test: real scene links on the production's live topic, each a page that sends OBS's own browser
// source events, and the production page's one row per scene. Simulated events are not hardware
// proof: the owner confirms the rows in OBS (OS7).
// covers: src/control/obsSceneRows.ts, src/components/home/PlayoutPanel.tsx, src/output/sceneScope.ts, src/control/livePath.ts
//
// THE LIVE DOCK'S SCENE BLOCKS (docs/work-specs/obs-scene-operations/spec.md AC-3), the third test:
// two real scene links whose OBS positions the test drives, the dock ordering them, a cut while the
// pointer is down on a Take, and both links read after each press. The layout under 12 scenes is
// e2e/live-dock-layout.spec.ts.
// covers: src/control/liveDock.ts, src/components/home/LiveDock.tsx
//
// SHARED COLLECTIONS AND READY (docs/work-specs/obs-scene-operations/spec.md AC-7, AC-8), the fourth
// and fifth tests: a shared link loaded once and twice (one row that counts instances, its dock
// block and multiview card, where it was seen as history), and Ready counted in plays and stops on
// each scene link and the whole-production link: already ready, a hidden scene, Program with its
// confirm, a cut during the confirm, a refused command, a network drop, and All out on its own.
// covers: src/control/sceneReady.ts, src/control/sceneJoin.ts, src/control/obsSceneRows.ts, src/control/multiview.ts, src/components/home/Multiview.tsx, src/model/obsScenes.ts

import { publishProduction } from '../_publish';
import { test, expect, type Browser, type Page, type Route } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { addCatalogGraphic, bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { serviceRoleKey, SUPABASE_URL, clearPublishedShows, haveCreds, readyOf, signIn, wipeMyGraphics, type ReadyWindow, unpublishForCleanup } from './_helpers';
import { installDoor } from '../_door';

// This file also runs in pages that are not the app (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset — configured-mode spec');

/** Where the screenshots go: READY_SHOTS when a person wants to look at them after the run, the
 *  test's own output folder otherwise. */
const shot = (name: string) => (process.env.READY_SHOTS ? `${process.env.READY_SHOTS}/ready-${name}.png` : test.info().outputPath(`${name}.png`));

test('READY: every output says whether it is ready, the production page reads one line, a broken graphic is named and a dead output is red', async ({ page, browser }) => {
  test.setTimeout(360_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { name: 'House Scorebug' });
  const showName = `Ready ${Date.now()}`;
  const showId = await openProductionWithCurrent(page, showName);
  await publishProduction(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  await page.getByTestId('production-status').click();
  const { outputSlug, hostedSlug } = (await page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const s = loadShows().find((x) => x.id === id);
    return { outputSlug: s?.outputSlug ?? '', hostedSlug: s?.hostedSlug ?? '' };
  }, showId)) as { outputSlug: string; hostedSlug: string };
  expect(outputSlug && hostedSlug, 'publishing mints both capabilities').toBeTruthy();

  // ── AC-4: the publish wrote a version stamp into the payload. ──
  const admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
  const stampOf = async () => {
    const { data } = await admin.from('control_shows').select('output').eq('id', showId).single();
    return (data?.output as { ver?: { n: number; h: string; g: Record<string, string> } }).ver ?? null;
  };
  const v1 = await stampOf();
  expect(v1?.n).toBe(1);
  expect(Object.keys(v1?.g ?? {})).toEqual(['House Scorebug']);

  // ── AC-1: an output, signed out as in a studio, named on its URL, reports READY. ──
  const anon = await browser.newContext();
  await installDoor(anon);
  const air = await anon.newPage();
  air.on('pageerror', (e) => console.log('[output pageerror]', e.message));
  await air.goto(`/output?production=${encodeURIComponent(outputSlug)}&destination=browser&name=${encodeURIComponent('Desk A')}&debug=1`);
  await expect(air.locator('pre')).toContainText('realtime: following', { timeout: 60_000 });
  const presence = () => air.evaluate(() => (window as ReadyWindow).__noacgLive!.presence());
  await expect.poll(presence, { timeout: 30_000 }).not.toBe('joining');
  test.skip((await presence()) !== 'joined', 'this server has no live topic (migration 0068): READY rides Presence');
  await expect.poll(async () => (await readyOf(air))?.n, { timeout: 30_000 }).toBe(1);
  const first = (await readyOf(air))!;
  expect(first.of).toBe(1);
  expect(first.v).toEqual({ n: 1, h: v1!.h });
  expect(first.is.filter((i) => i.k === 'script' || i.k === 'silent'), 'nothing threw while loading').toEqual([]);
  await expect(air.locator('pre')).toContainText('ready: ');
  // Fonts the host could not fetch are this host's truth and are reported, never hidden: the words
  // on the production page are then the fallback line, amber. Everything below reads either.
  const fontsOk = first.is.every((i) => i.k !== 'font');
  test.info().annotations.push({ type: 'fonts', description: fontsOk ? 'every typeface loaded' : `fallback: ${first.is.map((i) => i.d).join(', ')}` });

  // ── AC-5: the production page shows ONE line, from the output's own entry.
  //    An entry changes at most once per 10 s (the Presence budget, presenceGate.ts), so a state
  //    the output reached a moment ago can take that long to reach the pages. ──
  // The production page reads READY through its one playout status (studio-day-playout AC-7),
  // which carries READY's own words and counts.
  const desk = page.getByTestId('production-status');
  await expect(desk).toHaveAttribute('data-source', 'ready', { timeout: 30_000 });
  await expect(desk).toHaveAttribute('data-outputs', '1');
  if (fontsOk) {
    await expect(desk).toHaveAttribute('data-tone', 'ok', { timeout: 30_000 });
    await expect(desk).toHaveAttribute('data-ready-label', '● Ready for playout · 1 of 1 output');
  } else {
    await expect(desk).toHaveAttribute('data-tone', 'warn', { timeout: 30_000 });
    await expect(desk).toHaveAttribute('data-ready-label', /Using a fallback font for/);
  }
  // The panel names the output by the name its URL gave it.
  await desk.click();
  const panel = page.getByTestId('production-status-panel');
  await expect(panel.getByTestId('ready-output')).toHaveCount(1);
  await expect(panel).toContainText('Desk A');
  // The row says its state; which version it holds is in its tooltip (playout-workflow-simplification D5).
  await expect(panel.getByTestId('ready-state')).toHaveText('Ready for playout');
  await expect(panel.getByTestId('ready-output')).toHaveAttribute('title', /Holds v1/);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.screenshot({ path: shot('desk-1920-panel') });
  await desk.click();
  // READY never blocks a verb: Take is enabled whatever the line says (AC-5, the rule of §9.1).
  await expect(page.getByTestId('verb-take')).toBeEnabled();

  // ── AC-3: the warm pass is off air and never reported, and never runs over what is on air. ──
  const reportOf = () =>
    page.evaluate(async (slug) => {
      const { controlShowBySlug } = await __noacgImport('/src/control/hostedControl.ts');
      const answer = await controlShowBySlug(slug);
      return answer.ok ? (answer.value?.live['House Scorebug']?.data ?? null) : 'unanswered';
    }, hostedSlug);
  // The output warmed the graphic minutes ago (its READY answer came after it) and wrote no report:
  // nothing has been taken, so there is nothing to report.
  await page.waitForTimeout(2_000);
  expect(await reportOf()).toBeNull();
  // A Take of a value the PUBLISHED cue does not hold (edited here, not published), so a warm pass
  // running over the top of it would put the published value back.
  const teamA = page.getByTestId('cue-field-f0');
  await teamA.fill('READY TEST');
  await page.getByTestId('verb-take').click();
  await expect.poll(async () => air.evaluate(() => document.body.getAttribute('data-plays')), { timeout: 30_000 }).toBe('1');
  const scorebug = () => air.frameLocator('iframe[title="House Scorebug"]').locator('body');
  await expect(scorebug()).toContainText('READY TEST', { timeout: 10_000 });
  // Reloaded while the graphic is on air: recovery rebuilds it, and nothing warms it over the top.
  await air.reload();
  await expect.poll(async () => (await readyOf(air))?.n, { timeout: 60_000 }).toBe(1);
  await expect(scorebug()).toContainText('READY TEST', { timeout: 10_000 });
  await page.waitForTimeout(1_500);
  await expect(scorebug()).toContainText('READY TEST');

  // ── AC-4, since per-graphic replacement (docs/work-specs/per-graphic-replacement AC-1, D4): a
  //    publish that adds a graphic while another is ON AIR moves the output onto the new version
  //    at once, the graphic on air untouched and nothing reloaded. Since live-production-reliability
  //    P2 the added graphic goes out by itself, with no press. A change OF the graphic on air waits
  //    for clear, which e2e/configured/per-graphic-replacement.spec.ts walks. ──
  const playsBefore = await air.evaluate(() => document.body.getAttribute('data-plays'));
  await addCatalogGraphic(page, showId, 'Hairline');
  await expect.poll(async () => (await stampOf())?.n, { timeout: 60_000 }).toBe(2);
  await expect(page.getByTestId('production-publish-changes')).toHaveCount(0);
  await expect.poll(async () => (await readyOf(air))?.v?.n, { timeout: 60_000 }).toBe(2);
  await expect(desk).not.toHaveAttribute('data-ready-label', /Behind|Waiting for clear/, { timeout: 30_000 });
  await expect(scorebug()).toContainText('READY TEST');
  expect(await air.evaluate(() => document.body.getAttribute('data-plays')), 'the graphic on air was not played again').toBe(playsBefore);
  await page.screenshot({ path: shot('desk-after-publish'), clip: { x: 0, y: 0, width: 1920, height: 120 } });
  await page.getByTestId('verb-out').click();
  await air.reload();
  await expect.poll(async () => (await readyOf(air))?.v?.n, { timeout: 60_000 }).toBe(2);
  await expect(desk).not.toHaveAttribute('data-ready-label', /Behind/, { timeout: 30_000 });

  // ── AC-2: a graphic that throws while loading is named, and the output reads not ready. ──
  // The publish gate refuses such a graphic in the studio, so the fault is put straight into the
  // published payload, where a host whose engine cannot run the graphic would meet it.
  const { data: row } = await admin.from('control_shows').select('output').eq('id', showId).single();
  const output = row!.output as { graphics: { key: string; js: string }[] };
  output.graphics = output.graphics.map((g) => (g.key === 'Hairline' ? { ...g, js: `throw new Error('boom from live-ready.spec.ts');\n${g.js}` } : g));
  await admin.from('control_shows').update({ output }).eq('id', showId);
  await air.reload();
  await expect.poll(async () => (await readyOf(air))?.is.find((i) => i.k === 'script')?.g, { timeout: 60_000 }).toBe('Hairline');
  await expect(desk).toHaveAttribute('data-ready-label', '▲ Not ready: Hairline (script error)', { timeout: 30_000 });
  // READY's line reads it amber (its other graphics still air); the production page's status reads
  // a graphic that cannot play red, by name (docs/work-specs/studio-day-playout AC-7).
  await expect(desk).toHaveAttribute('data-tone', 'bad');
  await expect(desk).toContainText('Not ready: Hairline');
  // Its other graphic still takes.
  await page.getByTestId('verb-take').click();
  await expect.poll(async () => air.evaluate(() => document.body.getAttribute('data-plays')), { timeout: 30_000 }).toBe('1');
  await page.getByTestId('verb-out').click();

  // ── AC-6: the output goes away: after 15 s the production page reads it in red, by its name. ──
  await air.close();
  await expect(desk).toHaveAttribute('data-tone', 'bad', { timeout: 40_000 });
  await expect(desk).toHaveAttribute('data-ready-label', /Desk A not answering \(/);
  await desk.click();
  // The panel still lists it by the name its URL gave it.
  await expect(page.getByTestId('production-status-panel').getByTestId('ready-output')).toContainText('Desk A');
  await desk.click();
  await page.screenshot({ path: shot('desk-not-answering'), clip: { x: 0, y: 0, width: 1920, height: 120 } });
  // Forgotten, it is gone from the line, and the line falls back to what it knows without it.
  await desk.click();
  await page.getByTestId('ready-forget').click();
  await expect(desk).not.toHaveAttribute('data-tone', 'bad', { timeout: 10_000 });

  await unpublishForCleanup(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'false', { timeout: 20_000 });
  await clearPublishedShows(page);
  await wipeMyGraphics(page);
  await anon.close();
});

/** A scene link in a browser of its own, signed out as in a studio. */
async function openLink(browser: Browser, url: string): Promise<Page> {
  const air = await (await browser.newContext()).newPage();
  air.on('pageerror', (e) => console.log('[scene link pageerror]', e.message));
  await air.goto(url);
  await expect.poll(() => air.evaluate(() => (window as ReadyWindow).__noacgLive?.presence() ?? 'joining'), { timeout: 60_000 }).toBe('joined');
  await expect.poll(async () => (await readyOf(air))?.n, { timeout: 60_000 }).toBeGreaterThan(0);
  return air;
}

const obs = (air: Page, type: string, detail: Record<string, unknown>) =>
  air.evaluate(([type, detail]) => window.dispatchEvent(new CustomEvent(type as string, { detail })), [type, detail] as const);

test('OBS scene rows: loaded, connected, unknown, preview, program, seen, loaded twice, not answering, and a question before switching off', async ({ page, browser }) => {
  test.setTimeout(420_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { name: 'House Scorebug' });
  const showId = await openProductionWithCurrent(page, `Scenes ${Date.now()}`);
  await addCatalogGraphic(page, showId, 'Hairline');
  // Two scenes, one graphic each, the switch on: the record's own writers, then a fresh page.
  const scenes = await page.evaluate(async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const cues = m.loadShows().find((s) => s.id === id)!.cues!;
    const a = m.addFolderFromSelection(id, [cues[0].id], 'Gameplay').folderId!;
    const b = m.addFolderFromSelection(id, [cues[1].id], 'Desk').folderId!;
    m.setFolderObsScene(id, a, true);
    m.setFolderObsScene(id, b, true);
    m.setShowObsScenes(id, true);
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
    return { a, b };
  }, showId);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await publishProduction(page);
  const outputSlug = await page.evaluate(async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)?.outputSlug ?? '', showId);
  expect(outputSlug).toBeTruthy();
  const link = (scene: string) => `/output?production=${encodeURIComponent(outputSlug)}&scene=${encodeURIComponent(scene)}`;

  // Open the Playout panel, whatever the publish left it as (e2e/_publish.ts `setCasparSwitch`).
  const panel = page.getByTestId('production-status-panel');
  if (!(await panel.isVisible())) await page.getByTestId('production-status').click();
  await expect(panel).toBeVisible();
  const row = (scene: string) => panel.locator(`[data-testid="obs-scene-row"][data-scene="${scene}"]`);
  const state = (scene: string) => row(scene).getByTestId('obs-scene-state');
  // Nothing loaded: grey, and nothing ticked (which is not an error).
  await expect(state(scenes.a)).toHaveText('Not loaded', { timeout: 30_000 });
  await expect(state(scenes.b)).toHaveText('Not loaded');
  await expect(row(scenes.a).getByTestId('obs-scene-seen')).toHaveText('Not yet seen');

  // Gameplay's link loads: ready and connected, OBS unknown until its first event. An entry changes at
  // most once per 10 s (the Presence budget), so each reading may take that long.
  const gameplay = await openLink(browser, link(scenes.a));
  // The row reads the link's own READY words: green, or amber where this host could not fetch a
  // typeface (the first test's rule), never Not loaded.
  const fontsOk = ((await readyOf(gameplay))?.is ?? []).every((i) => i.k !== 'font');
  const ready = fontsOk ? 'Ready, connected' : /^Using a fallback font/;
  await expect(state(scenes.a)).toHaveText(ready, { timeout: 45_000 });
  await expect(row(scenes.a)).toHaveAttribute('data-tone', fontsOk ? 'ok' : 'warn');
  await expect(row(scenes.a).getByTestId('obs-scene-obs')).toHaveText('OBS: unknown');
  // It is the scene's row that speaks for it, not a line in the Outputs list.
  await expect(panel.getByTestId('ready-output')).toHaveCount(0);
  // Preview, then program in the OBS scene "Gameplay": the walk-through ticks it.
  await obs(gameplay, 'obsSourceVisibleChanged', { visible: true });
  await expect(row(scenes.a).getByTestId('obs-scene-obs')).toHaveText('Preview', { timeout: 45_000 });
  await obs(gameplay, 'obsSourceActiveChanged', { active: true });
  await obs(gameplay, 'obsSceneChanged', { name: 'Gameplay' });
  await expect(row(scenes.a).getByTestId('obs-scene-obs')).toHaveText('Program', { timeout: 45_000 });
  await expect(row(scenes.a).getByTestId('obs-scene-seen')).toHaveText('Seen in OBS scene “Gameplay”', { timeout: 45_000 });

  // The same link in a second browser source: loaded twice, amber. Closed again: one.
  const twice = await openLink(browser, link(scenes.a));
  await expect(state(scenes.a)).toHaveText('Loaded twice', { timeout: 45_000 });
  await expect(row(scenes.a)).toHaveAttribute('data-tone', 'warn');
  await twice.context().close();
  await expect(state(scenes.a)).toHaveText(ready, { timeout: 60_000 });

  // Switching OBS scenes off while a link is loaded asks first, naming how many go empty; Cancel
  // keeps it on (#2454).
  await panel.getByTestId('obs-scenes-switch').click();
  await expect(panel.getByTestId('obs-scenes-off-ask')).toContainText('1 OBS scene goes empty at the next publish');
  await panel.getByTestId('obs-scenes-off-cancel').click();
  await expect(panel.getByTestId('obs-scenes-switch')).toBeChecked();
  await expect(panel.getByTestId('obs-scene-row')).toHaveCount(2);

  // The page goes away: stale presence reads not answering, red after 15 s; the tick stays.
  await gameplay.context().close();
  await expect(state(scenes.a)).toHaveText(/^Not answering/, { timeout: 60_000 });
  await expect(row(scenes.a)).toHaveAttribute('data-tone', 'bad', { timeout: 30_000 });
  await expect(row(scenes.a).getByTestId('obs-scene-seen')).toHaveText('Seen in OBS scene “Gameplay”');
  await expect(state(scenes.b)).toHaveText('Not loaded');

  // With nothing loaded, switching off asks nothing.
  await panel.getByTestId('obs-scenes-switch').click();
  await expect(panel.getByTestId('obs-scenes-off-ask')).toHaveCount(0);
  await expect(panel.getByTestId('obs-scenes-switch')).not.toBeChecked();
  await expect(panel.getByTestId('obs-scene-row')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await unpublishForCleanup(page);
});

/** A graphic's machine state on a scene link: 'off' when it is not on air, null while unbuilt. */
async function stateOn(air: Page, key: string): Promise<string | null> {
  const handle = await air.locator(`iframe[title="${key}"]:not([data-prepared])`).elementHandle().catch(() => null);
  const doc = await handle?.contentFrame();
  if (!doc) return null;
  return doc
    .evaluate(() => (window as unknown as { noacgMachineState?: () => { groups: Record<string, string> } }).noacgMachineState?.().groups.main ?? null)
    .catch(() => null);
}

test('the Live dock lists Program, then Preview, then the rest as OBS reports them; a cut under the pointer presses nothing, and a press in one scene changes only its link (obs-scene-operations AC-3)', async ({ page, browser }) => {
  test.setTimeout(420_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { name: 'House Scorebug' });
  const showId = await openProductionWithCurrent(page, `Dock scenes ${Date.now()}`);
  await addCatalogGraphic(page, showId, 'Hairline');
  // Two scenes, one graphic each: Gameplay holds House Scorebug, Desk holds Hairline.
  const scenes = await page.evaluate(async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const cues = m.loadShows().find((s) => s.id === id)!.cues!;
    const a = m.addFolderFromSelection(id, [cues[0].id], 'Gameplay').folderId!;
    const b = m.addFolderFromSelection(id, [cues[1].id], 'Desk').folderId!;
    m.setFolderObsScene(id, a, true);
    m.setFolderObsScene(id, b, true);
    m.setShowObsScenes(id, true);
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
    return { a, b, desk: cues[1].id };
  }, showId);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await publishProduction(page);
  const outputSlug = await page.evaluate(async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)?.outputSlug ?? '', showId);
  expect(outputSlug).toBeTruthy();
  const link = (scene: string) => `/output?production=${encodeURIComponent(outputSlug)}&scene=${encodeURIComponent(scene)}`;
  const gameplay = await openLink(browser, link(scenes.a));
  const desk = await openLink(browser, link(scenes.b));

  // The dock, 300 px wide, beside the production page.
  const dock = await page.context().newPage();
  await dock.setViewportSize({ width: 300, height: 800 });
  await dock.goto(`/app#/dock/${encodeURIComponent(showId)}`);
  await expect(dock.getByTestId('live-dock')).toBeVisible({ timeout: 60_000 });
  const block = (scene: string) => dock.locator(`[data-testid="dock-scene"][data-scene="${scene}"]`);
  // No OBS event yet: one line says so, and both scenes are folded.
  await expect(dock.getByTestId('dock-obs-unknown')).toBeVisible({ timeout: 45_000 });
  await expect(block(scenes.a)).toHaveAttribute('data-mark', 'none');
  await expect(dock.getByTestId('dock-cue')).toHaveCount(0);

  // OBS: Gameplay on program, Desk on preview (Studio Mode). Program first, then Preview, each open.
  await obs(gameplay, 'obsSourceVisibleChanged', { visible: true });
  await obs(gameplay, 'obsSourceActiveChanged', { active: true });
  await obs(gameplay, 'obsSceneChanged', { name: 'Gameplay' });
  await obs(desk, 'obsSourceVisibleChanged', { visible: true });
  await expect(block(scenes.a)).toHaveAttribute('data-mark', 'program', { timeout: 45_000 });
  await expect(block(scenes.b)).toHaveAttribute('data-mark', 'preview', { timeout: 45_000 });
  await expect(dock.getByTestId('dock-obs-unknown')).toHaveCount(0);
  const top = async (scene: string) => (await block(scene).boundingBox())!.y;
  expect(await top(scenes.a)).toBeLessThan(await top(scenes.b));
  const deskCue = block(scenes.b).locator(`[data-testid="dock-cue"][data-cue="${scenes.desk}"]`);
  await expect(deskCue).toBeVisible();

  // Making them scenes took both graphics on air (obs-scenes #2489). Hairline goes out from the dock;
  // House Scorebug stays on in its own link.
  await expect(deskCue).toHaveAttribute('data-on', 'true', { timeout: 60_000 });
  const onAir = async (air: Page, key: string) => {
    const state = await stateOn(air, key);
    return state !== null && state !== 'off';
  };
  await expect.poll(() => onAir(gameplay, 'House Scorebug'), { timeout: 60_000 }).toBe(true);
  const scorebug = await stateOn(gameplay, 'House Scorebug');
  await deskCue.getByTestId('dock-out').click();
  await expect.poll(() => stateOn(desk, 'Hairline'), { timeout: 30_000 }).toBe('off');
  await expect(deskCue).toHaveAttribute('data-on', 'false');
  expect(await stateOn(gameplay, 'House Scorebug'), 'a press in Desk changes nothing in Gameplay').toBe(scorebug);

  // A cut between pointer-down and its release (#3365): the pointer is down on Desk's Take and OBS
  // cuts to Desk. While the pointer is over the dock the blocks hold still and only their marks
  // follow OBS, so the release lands on the Take it started on, in Desk's link only.
  const take = deskCue.getByTestId('dock-take');
  const box = (await take.boundingBox())!;
  const deskTop = await top(scenes.b);
  await dock.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await dock.mouse.down();
  await obs(desk, 'obsSourceActiveChanged', { active: true });
  await obs(desk, 'obsSceneChanged', { name: 'Desk' });
  await obs(gameplay, 'obsSourceActiveChanged', { active: false });
  await obs(gameplay, 'obsSourceVisibleChanged', { visible: false });
  await expect(block(scenes.b)).toHaveAttribute('data-mark', 'program', { timeout: 45_000 });
  await expect(block(scenes.a)).toHaveAttribute('data-mark', 'none', { timeout: 45_000 });
  expect(await top(scenes.b), 'the block under the pointer did not move').toBe(deskTop);
  await dock.mouse.up();
  await expect.poll(() => onAir(desk, 'Hairline'), { timeout: 30_000 }).toBe(true);
  await expect(deskCue).toHaveAttribute('data-on', 'true', { timeout: 30_000 });
  expect(await stateOn(gameplay, 'House Scorebug'), 'a press in Desk changes nothing in Gameplay').toBe(scorebug);
  // The pointer leaves the dock: Desk, now on Program, goes first.
  await dock.mouse.move(400, 10);
  await expect.poll(async () => (await top(scenes.b)) < (await top(scenes.a)), { timeout: 10_000 }).toBe(true);

  // Nine quick cuts, 1.7 s apart (obs-multiview-controls AC-8): more than Presence may carry in 30 s
  // (control/presenceGate.ts), so each mark follows only over the broadcast (migration 0171).
  for (let cut = 0; cut < 9; cut++) {
    const [to, from, name] = cut % 2 === 0 ? ([gameplay, desk, 'Gameplay'] as const) : ([desk, gameplay, 'Desk'] as const);
    const [on, off] = cut % 2 === 0 ? [scenes.a, scenes.b] : [scenes.b, scenes.a];
    await obs(to, 'obsSourceVisibleChanged', { visible: true });
    await obs(to, 'obsSourceActiveChanged', { active: true });
    await obs(to, 'obsSceneChanged', { name });
    await obs(from, 'obsSceneChanged', { name });
    await obs(from, 'obsSourceVisibleChanged', { visible: false });
    await obs(from, 'obsSourceActiveChanged', { active: false });
    await expect(block(on), `cut ${cut + 1}: ${name} is on Program`).toHaveAttribute('data-mark', 'program', { timeout: 3_000 });
    await expect(block(off), `cut ${cut + 1}: the scene cut away from is not`).toHaveAttribute('data-mark', 'none', { timeout: 3_000 });
    await dock.waitForTimeout(1_700);
  }

  await dock.close();
  await gameplay.context().close();
  await desk.context().close();
  await unpublishForCleanup(page);
});

/** A production's scenes, made by the record's own writers: each scene a folder of the cues over the
 *  graphics named, then the switch on. Returns the scene ids and each graphic's cue, by name. */
async function makeScenes(page: Page, showId: string, scenes: { name: string; graphics: string[]; shared?: boolean }[], onDemand: string[] = []) {
  const made = await page.evaluate(
    async ({ id, scenes, onDemand }) => {
      const m = await __noacgImport('/src/model/shows.ts');
      const show = m.loadShows().find((s) => s.id === id)!;
      const graphicOf = (name: string) => show.graphics.find((g) => g.name === name)!;
      const cueOf = Object.fromEntries(show.graphics.map((g) => [g.name, show.cues!.find((c) => c.sourceId === g.id)!.id]));
      const ids: Record<string, string> = {};
      for (const scene of scenes) {
        const folder = m.addFolderFromSelection(id, scene.graphics.map((g) => cueOf[g]), scene.name).folderId!;
        m.setFolderObsScene(id, folder, true);
        if (scene.shared) m.setFolderObsShared(id, folder, true);
        ids[scene.name] = folder;
      }
      for (const name of onDemand) m.setGraphicSceneRole(id, graphicOf(name).id, 'on-demand');
      m.setShowObsScenes(id, true);
      const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
      if (failure) throw new Error(failure);
      return { ids, cueOf };
    },
    { id: showId, scenes, onDemand },
  );
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await publishProduction(page);
  const outputSlug = await page.evaluate(async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)?.outputSlug ?? '', showId);
  expect(outputSlug).toBeTruthy();
  return { ...made, outputSlug };
}

/** The Live dock, 300 px wide, beside the production page. */
async function openDock(page: Page, showId: string): Promise<Page> {
  const dock = await page.context().newPage();
  await dock.setViewportSize({ width: 300, height: 800 });
  await dock.goto(`/app#/dock/${encodeURIComponent(showId)}`);
  await expect(dock.getByTestId('live-dock')).toBeVisible({ timeout: 60_000 });
  return dock;
}

test('a shared collection: its own dock block and card, one row for two instances, and where it was seen as history (obs-scene-operations AC-7)', async ({ page, browser }) => {
  test.setTimeout(420_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { name: 'House Scorebug' });
  const showId = await openProductionWithCurrent(page, `Shared ${Date.now()}`);
  await addCatalogGraphic(page, showId, 'Hairline');
  // Desk holds House Scorebug; Bug, the shared collection, holds Hairline.
  const { ids, cueOf, outputSlug } = await makeScenes(page, showId, [
    { name: 'Desk', graphics: ['House Scorebug'] },
    { name: 'Bug', graphics: ['Hairline'], shared: true },
  ]);
  const link = (scene: string) => `/output?production=${encodeURIComponent(outputSlug)}&scene=${encodeURIComponent(scene)}`;

  // The dock: the shared block first and open, though no link has said anything yet.
  const dock = await openDock(page, showId);
  const block = (scene: string) => dock.locator(`[data-testid="dock-scene"][data-scene="${scene}"]`);
  await expect(block(ids.Bug)).toHaveAttribute('data-order', '0');
  await expect(block(ids.Bug).locator(`[data-testid="dock-cue"][data-cue="${cueOf.Hairline}"]`)).toBeVisible();
  await expect(block(ids.Desk).getByTestId('dock-cue')).toHaveCount(0);
  await expect(block(ids.Bug).getByTestId('dock-shared')).toHaveText('Shared collection');

  // One instance: its row reads as any scene's, and it is on Program in the OBS scene "Gameplay".
  const panel = page.getByTestId('production-status-panel');
  if (!(await panel.isVisible())) await page.getByTestId('production-status').click();
  const row = panel.locator(`[data-testid="obs-scene-row"][data-scene="${ids.Bug}"]`);
  const first = await openLink(browser, link(ids.Bug));
  const fontsOk = ((await readyOf(first))?.is ?? []).every((i) => i.k !== 'font');
  await expect(row.getByTestId('obs-scene-state')).toHaveText(fontsOk ? 'Ready, connected' : /^Using a fallback font/, { timeout: 45_000 });
  await obs(first, 'obsSourceVisibleChanged', { visible: true });
  await obs(first, 'obsSourceActiveChanged', { active: true });
  await obs(first, 'obsSceneChanged', { name: 'Gameplay' });
  const seen = block(ids.Bug).getByTestId('dock-shared-seen');
  await expect(seen).toHaveText('Seen on Program in: Gameplay (history)', { timeout: 60_000 });
  const card = page.getByTestId('multiview').locator(`[data-testid="mv-card"][data-card="${ids.Bug}"]`);
  await expect(card).toHaveAttribute('data-shared', 'true');
  await expect(card.getByTestId('mv-shared')).toBeVisible();
  await expect(card.getByTestId('mv-seen')).toHaveText('Seen on Program in: Gameplay (history)', { timeout: 30_000 });

  // A second instance of the same link (another OBS, or Add Existing's twin): one row that counts
  // them, never "Loaded twice", and the dock says it too.
  const second = await openLink(browser, link(ids.Bug));
  // The row reads the least ready instance: the second one is Preparing until its own READY entry
  // arrives, at most once per 10 s (the Presence budget).
  await expect(row.getByTestId('obs-scene-state')).toHaveText(fontsOk ? 'Ready, connected · 2 instances reporting' : /· 2 instances reporting$/, { timeout: 60_000 });
  await expect(row).not.toContainText('Loaded twice');
  await expect(block(ids.Bug).getByTestId('dock-shared')).toContainText('Shared collection · 2 instances reporting', { timeout: 30_000 });
  // The second is on Program in another OBS scene: both names are history, neither is "now".
  await obs(second, 'obsSourceVisibleChanged', { visible: true });
  await obs(second, 'obsSourceActiveChanged', { active: true });
  await obs(second, 'obsSceneChanged', { name: 'Studio' });
  await expect(seen).toHaveText('Seen on Program in: Gameplay, Studio (history)', { timeout: 60_000 });
  await expect(card.getByTestId('mv-seen')).toHaveText('Seen on Program in: Gameplay, Studio (history)', { timeout: 30_000 });

  // Back to one: the count goes, the history stays.
  await second.context().close();
  await expect(block(ids.Bug).getByTestId('dock-shared')).toContainText(/^Shared collection(?! ·)/, { timeout: 60_000 });
  await expect(seen).toHaveText('Seen on Program in: Gameplay, Studio (history)');

  await dock.close();
  await first.context().close();
  await page.keyboard.press('Escape');
  await unpublishForCleanup(page);
});

test('a Live dock in its own browser follows a rundown edit saved on the production page, and draws its own Out through it (#3377)', async ({ page, browser }) => {
  test.setTimeout(420_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { name: 'House Scorebug' });
  const showId = await openProductionWithCurrent(page, `Dock follows ${Date.now()}`);
  await addCatalogGraphic(page, showId, 'Hairline');
  const { ids, cueOf, outputSlug } = await makeScenes(page, showId, [
    { name: 'Gameplay', graphics: ['House Scorebug'] },
    { name: 'Desk', graphics: ['Hairline'] },
  ]);
  const desk = await openLink(browser, `/output?production=${encodeURIComponent(outputSlug)}&scene=${encodeURIComponent(ids.Desk)}`);
  const onAir = async (air: Page, key: string) => {
    const state = await stateOn(air, key);
    return state !== null && state !== 'off';
  };

  // The dock in OBS: a browser of its own (no storage shared with this one), signed in, 300 px wide.
  // Playwright raises no window focus, so nothing but the dock's own follow brings an edit in.
  const obsBrowser = await browser.newContext({ viewport: { width: 300, height: 800 } });
  const home = await obsBrowser.newPage();
  await signIn(home);
  const dock = await obsBrowser.newPage();
  await dock.goto(`/app#/dock/${encodeURIComponent(showId)}`);
  await home.close();
  await expect(dock.getByTestId('live-dock')).toBeVisible({ timeout: 60_000 });
  const block = (scene: string) => dock.locator(`[data-testid="dock-scene"][data-scene="${scene}"]`);
  await expect(block(ids.Desk)).toBeVisible({ timeout: 45_000 });
  await expect(block(ids.Desk).getByTestId('dock-shared')).toHaveCount(0);

  const markShared = async () => {
    await page.bringToFront();
    await page.locator('.pd-folder', { hasText: 'Desk' }).getByTestId('folder-menu').click();
    await page.getByTestId('folder-obs-shared-toggle').click();
  };
  // Marked Shared on the production page: the open dock draws it within a follow and a sync, no reload.
  await markShared();
  await expect(block(ids.Desk).getByTestId('dock-shared')).toHaveText('Shared collection', { timeout: 45_000 });

  // The dock's own Take, then the mark taken off on the production page, then the dock's Out while
  // that edit is on its way: the cue is drawn Out, its link took it out, and it stays drawn Out once
  // the edit has arrived and through the next follow.
  await dock.bringToFront();
  const cue = block(ids.Desk).locator(`[data-testid="dock-cue"][data-cue="${cueOf.Hairline}"]`);
  if (!(await cue.isVisible())) await block(ids.Desk).getByTestId('dock-scene-head').click();
  // Making them scenes took both graphics on air (obs-scenes #2489): Hairline goes out first.
  await expect(cue).toHaveAttribute('data-on', 'true', { timeout: 60_000 });
  await cue.getByTestId('dock-out').click();
  await expect.poll(() => onAir(desk, 'Hairline'), { timeout: 30_000 }).toBe(false);
  await expect(cue).toHaveAttribute('data-on', 'false');
  await cue.getByTestId('dock-take').click();
  await expect(cue).toHaveAttribute('data-on', 'true', { timeout: 30_000 });
  await expect.poll(() => onAir(desk, 'Hairline'), { timeout: 30_000 }).toBe(true);
  await markShared();
  await dock.bringToFront();
  await cue.getByTestId('dock-out').click();
  await expect(cue).toHaveAttribute('data-on', 'false', { timeout: 30_000 });
  await expect.poll(() => onAir(desk, 'Hairline'), { timeout: 30_000 }).toBe(false);
  await expect(block(ids.Desk).getByTestId('dock-shared')).toHaveCount(0, { timeout: 45_000 });
  await dock.waitForTimeout(20_000);
  await expect(cue).toHaveAttribute('data-on', 'false');
  await expect(cue.getByTestId('dock-cue-state')).toHaveText('');
  await expect(cue.getByTestId('dock-out')).toBeDisabled();

  await obsBrowser.close();
  await desk.context().close();
  await page.keyboard.press('Escape');
  await unpublishForCleanup(page);
});

test('a permanent dock whose production has not reached its browser yet says so, keeps it in the list and opens it when picked again; one deleted while open is named as deleted (#4774)', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { name: 'House Scorebug' });
  const title = `Dock early ${Date.now()}`;
  const showId = await openProductionWithCurrent(page, title);
  await publishProduction(page);

  // The account has the record before the dock asks, or there is nothing to hold back (#4840).
  await page.evaluate(async () => {
    const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
    await syncNow();
  });

  // The dock in OBS, in a browser of its own. The production is published, and its record is held
  // back from this browser, as when it is still on its way from the one that published it.
  const obsBrowser = await browser.newContext({ viewport: { width: 300, height: 800 } });
  await installDoor(obsBrowser);
  let hold = true;
  let heldBack = 0;
  await obsBrowser.route('**/rest/v1/documents?*', async (route) => {
    if (!hold || route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const body: unknown = await response.json().catch(() => null);
    if (!Array.isArray(body)) return route.fulfill({ response });
    const rest = (body as { id?: string }[]).filter((row) => row.id !== showId);
    heldBack += body.length - rest.length;
    return route.fulfill({ response, json: rest });
  });
  const home = await obsBrowser.newPage();
  await signIn(home);
  const dock = await obsBrowser.newPage();
  await dock.goto('/app#/dock');
  await home.close();
  const choice = dock.locator(`[data-testid="dock-home-choice"][data-id="${showId}"]`);
  const gone = dock.getByTestId('dock-home-gone');
  await choice.click({ timeout: 60_000 });
  await expect(gone).toHaveAttribute('data-why', 'not-here', { timeout: 60_000 });
  await expect(gone).toHaveText(`${title} is published, but its rundown has not reached this browser yet. If it was published just now, pick it again in a moment.`);
  await expect(choice).toBeVisible();
  expect(heldBack, 'the record was held back').toBeGreaterThan(0);

  // Picked again while it is still missing: asked once more, then the same line, and it stays there.
  const asked = heldBack;
  await choice.click();
  await expect.poll(() => heldBack, { timeout: 60_000 }).toBeGreaterThan(asked);
  await expect(gone).toHaveAttribute('data-why', 'not-here', { timeout: 60_000 });
  await dock.waitForTimeout(3_000);
  await expect(gone).toHaveAttribute('data-why', 'not-here');
  await expect(choice).toBeVisible();

  // The dock loaded again with that stored pick says the same.
  await dock.reload();
  await expect(gone).toHaveAttribute('data-why', 'not-here', { timeout: 60_000 });

  // The record has arrived: picked again, the production opens.
  hold = false;
  await choice.click();
  await expect(dock.getByTestId('live-dock')).toBeVisible({ timeout: 60_000 });
  await expect(gone).toHaveCount(0);

  // Deleted while open here: named as deleted, and left out of the list though it is still published.
  await dock.evaluate(async (id) => {
    (await __noacgImport('/src/model/shows.ts')).deleteShow(id);
    // Written to disk before the reload below, which reads the mark back.
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
  }, showId);
  await expect(gone).toHaveAttribute('data-why', 'deleted', { timeout: 60_000 });
  await expect(choice).toHaveCount(0);
  // Loaded again, this library's own mark says so, although the page never held the record.
  await dock.reload();
  await expect(gone).toHaveAttribute('data-why', 'deleted', { timeout: 60_000 });
  await expect(choice).toHaveCount(0);

  // The same mark on a production the server lists with a team is what a move to the team leaves.
  await obsBrowser.route('**/rest/v1/control_shows?select=id%2Ctitle%2Cteam_id*', async (route) => {
    const response = await route.fetch();
    const rows = (await response.json()) as { id: string }[];
    return route.fulfill({ response, json: rows.map((row) => (row.id === showId ? { ...row, team_id: '00000000-0000-4000-8000-000000000001' } : row)) });
  });
  await dock.reload();
  await expect(gone).toHaveAttribute('data-why', 'not-here', { timeout: 60_000 });
  await expect(choice).toBeVisible();

  await obsBrowser.close();
  await page.keyboard.press('Escape');
  await unpublishForCleanup(page);
});

const SEND = '**/rest/v1/rpc/control_send_*';
const carries = (route: Route, t: string) =>
  ((route.request().postDataJSON() as { p_items?: { msg?: { t?: string } }[] } | null)?.p_items ?? []).some((item) => item.msg?.t === t);

/** Entrances and exits a link has applied (src/output/main.ts `data-plays`, `data-stops`). */
const countsOf = (air: Page) =>
  air.evaluate(() => [Number(document.body.getAttribute('data-plays')), Number(document.body.getAttribute('data-stops'))] as [number, number]);

test('Ready: one press puts a scene in its ready look, Program asks for a confirm that any change voids, nothing is retried, and All out leaves scenes alone, counted on every link (obs-scene-operations AC-8)', async ({ page, browser }) => {
  test.setTimeout(600_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { name: 'House Scorebug' });
  const showId = await openProductionWithCurrent(page, `Ready scenes ${Date.now()}`);
  await addCatalogGraphic(page, showId, 'Hairline');
  await addCatalogGraphic(page, showId, 'Underline');
  await addCatalogGraphic(page, showId, 'Index Strip');
  // Desk: House Scorebug (base) and Hairline (on demand). Game: Underline (base). Index Strip is in
  // no scene, so All out has something of its own to clear.
  const { ids, cueOf, outputSlug } = await makeScenes(
    page,
    showId,
    [
      { name: 'Desk', graphics: ['House Scorebug', 'Hairline'] },
      { name: 'Game', graphics: ['Underline'] },
    ],
    ['Hairline'],
  );
  const link = (scene: string) => `/output?production=${encodeURIComponent(outputSlug)}&scene=${encodeURIComponent(scene)}`;
  const desk = await openLink(browser, link(ids.Desk));
  const game = await openLink(browser, link(ids.Game));
  const whole = await openLink(browser, `/output?production=${encodeURIComponent(outputSlug)}`);
  const dock = await openDock(page, showId);
  const block = (scene: string) => dock.locator(`[data-testid="dock-scene"][data-scene="${scene}"]`);
  const cue = (scene: string, name: string) => block(scene).locator(`[data-testid="dock-cue"][data-cue="${cueOf[name]}"]`);
  const ready = (scene: string) => block(scene).getByTestId('dock-ready');
  const press = (scene: string) => block(scene).getByTestId('dock-ready-press');

  // The first publish joined the base graphics only; the on-demand one stayed off.
  const onAir = async (air: Page, key: string) => {
    const state = await stateOn(air, key);
    return state !== null && state !== 'off';
  };
  await expect.poll(() => onAir(desk, 'House Scorebug'), { timeout: 90_000 }).toBe(true);
  await expect.poll(() => onAir(game, 'Underline'), { timeout: 60_000 }).toBe(true);
  expect(await onAir(desk, 'Hairline'), 'an on-demand graphic is never joined').toBe(false);

  // OBS: Game on Program, Desk hidden. Desk is unmarked and folded; open it.
  await obs(game, 'obsSourceVisibleChanged', { visible: true });
  await obs(game, 'obsSourceActiveChanged', { active: true });
  await obs(game, 'obsSceneChanged', { name: 'Game' });
  await obs(desk, 'obsSourceVisibleChanged', { visible: false });
  await expect(block(ids.Game)).toHaveAttribute('data-mark', 'program', { timeout: 60_000 });
  await block(ids.Desk).getByTestId('dock-scene-head').click();
  await expect(cue(ids.Desk, 'Hairline')).toBeVisible();

  // Every count from here is a difference from this one.
  const counts = async () => ({ desk: await countsOf(desk), game: await countsOf(game), whole: await countsOf(whole) });
  let base = await counts();
  /** Waits until the links have applied what was sent, then holds a moment: nothing more arrives. */
  const expectCounts = async (what: string, delta: { desk?: [number, number]; game?: [number, number]; whole?: [number, number] }) => {
    const add = (k: 'desk' | 'game' | 'whole') => [base[k][0] + (delta[k]?.[0] ?? 0), base[k][1] + (delta[k]?.[1] ?? 0)];
    const want = { desk: add('desk'), game: add('game'), whole: add('whole') };
    await expect.poll(counts, { timeout: 45_000, message: what }).toEqual(want);
    await dock.waitForTimeout(3_000);
    expect(await counts(), `${what}: nothing more arrived`).toEqual(want);
    base = await counts();
  };

  // ── Already ready: no button, and nothing is sent. ──
  await expect(ready(ids.Desk)).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await expect(ready(ids.Game)).toHaveAttribute('data-ready', 'true');
  await expect(block(ids.Desk).getByTestId('dock-ready-press')).toHaveCount(0);
  await expectCounts('already ready', {});

  // ── A hidden scene: one press. The operator puts the on-demand graphic up and the base one out. ──
  await cue(ids.Desk, 'Hairline').getByTestId('dock-take').click();
  await expectCounts('Take Hairline', { desk: [1, 0], whole: [1, 0] });
  await cue(ids.Desk, 'House Scorebug').getByTestId('dock-out').click();
  await expectCounts('Out House Scorebug', { desk: [0, 1], whole: [0, 1] });
  await expect(press(ids.Desk)).toHaveText('Ready: Take 1, Out 1');
  await expect(ready(ids.Desk)).toHaveAttribute('data-confirm', 'false', { timeout: 60_000 });
  // The multiview card says it too.
  const card = page.getByTestId('multiview').locator(`[data-testid="mv-card"][data-card="${ids.Desk}"]`);
  await expect(card).toHaveAttribute('data-ready', 'false', { timeout: 30_000 });
  await expect(card.getByTestId('mv-words')).toContainText('Not ready (Take 1, Out 1)');
  await press(ids.Desk).click();
  await expectCounts('Ready in a hidden scene', { desk: [1, 1], whole: [1, 1] });
  await expect(ready(ids.Desk)).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  await expect(card).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });

  // ── Program: the first press asks, the second sends. ──
  await obs(desk, 'obsSourceVisibleChanged', { visible: true });
  await obs(desk, 'obsSourceActiveChanged', { active: true });
  await obs(desk, 'obsSceneChanged', { name: 'Desk' });
  await obs(game, 'obsSourceActiveChanged', { active: false });
  await obs(game, 'obsSourceVisibleChanged', { visible: false });
  await expect(block(ids.Desk)).toHaveAttribute('data-mark', 'program', { timeout: 60_000 });
  await cue(ids.Desk, 'House Scorebug').getByTestId('dock-out').click();
  await expectCounts('Out House Scorebug on Program', { desk: [0, 1], whole: [0, 1] });
  await expect(ready(ids.Desk)).toHaveAttribute('data-confirm', 'true');
  await press(ids.Desk).click();
  await expect(ready(ids.Desk)).toHaveAttribute('data-armed', 'true');
  await expect(press(ids.Desk)).toHaveText('Confirm Take 1');
  await expectCounts('the first press on Program sends nothing', {});
  await press(ids.Desk).click();
  await expectCounts('the confirm sends the list once', { desk: [1, 0], whole: [1, 0] });

  // ── A cut during the confirm voids it; the new list is pressed afresh. ──
  await cue(ids.Desk, 'House Scorebug').getByTestId('dock-out').click();
  await expectCounts('Out House Scorebug again', { desk: [0, 1], whole: [0, 1] });
  await press(ids.Desk).click();
  await expect(ready(ids.Desk)).toHaveAttribute('data-armed', 'true');
  await obs(desk, 'obsSourceActiveChanged', { active: false });
  await obs(desk, 'obsSourceVisibleChanged', { visible: false });
  await obs(game, 'obsSourceVisibleChanged', { visible: true });
  await obs(game, 'obsSourceActiveChanged', { active: true });
  await expect(ready(ids.Desk)).toHaveAttribute('data-confirm', 'false', { timeout: 60_000 });
  await expect(ready(ids.Desk)).toHaveAttribute('data-armed', 'false');
  await expect(press(ids.Desk)).toHaveText('Ready: Take 1');
  await expectCounts('a cut during the confirm sends nothing', {});
  await press(ids.Desk).click();
  await expectCounts('Ready after the cut', { desk: [1, 0], whole: [1, 0] });

  // ── A failed command: refused once, reported, never sent again by itself. ──
  await cue(ids.Desk, 'House Scorebug').getByTestId('dock-out').click();
  await expectCounts('Out House Scorebug before the failure', { desk: [0, 1], whole: [0, 1] });
  let refused = 0;
  await dock.route(SEND, async (route) => {
    if (!carries(route, 'play')) return route.continue();
    refused += 1;
    return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'P0001', message: 'refused by live-ready.spec.ts', details: null, hint: null }) });
  });
  await press(ids.Desk).click();
  await expect(dock.getByTestId('production-note')).toContainText('Ready in Desk: Take House Scorebug', { timeout: 30_000 });
  const sentOnce = refused;
  expect(sentOnce, 'the Take was sent').toBeGreaterThan(0);
  await expectCounts('a refused Take airs nothing', {});
  await dock.waitForTimeout(5_000);
  expect(refused, 'nothing is sent again by itself').toBe(sentOnce);
  await dock.unrouteAll({ behavior: 'ignoreErrors' });
  await expect(press(ids.Desk)).toHaveText('Ready: Take 1', { timeout: 30_000 });

  // ── A network drop longer than 5 s: the press goes out once. Whatever lands airs once, and the
  //    scene reads what is left. ──
  let dropping = true;
  await dock.route(SEND, (route) => (dropping ? route.abort() : route.continue()));
  await press(ids.Desk).click();
  await dock.waitForTimeout(6_000);
  dropping = false;
  await dock.waitForTimeout(15_000);
  const after = await counts();
  const landed = after.desk[0] - base.desk[0];
  expect(landed, 'a dropped press airs at most once').toBeLessThanOrEqual(1);
  expect(after.whole[0] - base.whole[0], 'the whole-production link agrees').toBe(landed);
  expect(after.game, 'Game is untouched').toEqual(base.game);
  if (landed === 1) await expect(ready(ids.Desk)).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
  else await expect(press(ids.Desk)).toHaveText('Ready: Take 1', { timeout: 30_000 });
  test.info().annotations.push({ type: 'network drop', description: landed ? 'the Take landed after the drop' : 'the Take did not land; the scene reads Not ready' });
  await dock.unrouteAll({ behavior: 'ignoreErrors' });
  base = await counts();

  // ── No network at all (#4830): the first command is dropped, the rest of the list is never sent, and
  //    nothing of it airs when the network is back. Pressed again, the list goes out once. ──
  if (landed === 1) {
    await cue(ids.Desk, 'House Scorebug').getByTestId('dock-out').click();
    await expectCounts('Out House Scorebug before the network goes', { desk: [0, 1], whole: [0, 1] });
  }
  await cue(ids.Desk, 'Hairline').getByTestId('dock-take').click();
  await expectCounts('Take Hairline before the network goes', { desk: [1, 0], whole: [1, 0] });
  await expect(press(ids.Desk)).toHaveText('Ready: Take 1, Out 1');
  await dock.context().setOffline(true);
  await press(ids.Desk).click();
  await expect(dock.getByTestId('production-note')).toContainText('Ready in Desk: Take House Scorebug (Take was not sent: the connection was down. It is on this monitor only. Press Ready again if you still want it.). The rest was not sent: Out Hairline.', { timeout: 30_000 });
  await dock.context().setOffline(false);
  await dock.waitForTimeout(15_000);
  await expectCounts('a Ready pressed without a network airs nothing later', {});
  await expect(press(ids.Desk)).toHaveText('Ready: Take 1, Out 1', { timeout: 60_000 });
  await expect(ready(ids.Desk)).toHaveAttribute('data-confirm', 'false', { timeout: 60_000 });
  await press(ids.Desk).click();
  await expectCounts('Ready pressed again', { desk: [1, 1], whole: [1, 1] });
  await expect(ready(ids.Desk)).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });

  // ── All out on its own: it clears the graphic in no scene, on the whole-production link only,
  //    and leaves every scene graphic as it is. ──
  await page.getByTestId('cue-list').locator('.pd-cue:not(.in-folder)').getByTestId('select-cue').click();
  await page.getByTestId('verb-take').click();
  await expectCounts('Take Index Strip', { whole: [1, 0] });
  await page.getByTestId('verb-out-all').click();
  await expectCounts('All out', { whole: [0, 1] });
  expect(await onAir(game, 'Underline'), 'All out leaves scene graphics on').toBe(true);

  await dock.close();
  for (const air of [desk, game, whole]) await air.context().close();
  await unpublishForCleanup(page);
});
