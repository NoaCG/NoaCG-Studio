// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). Only a real backend resolves a published production and follows its log.
//
// THE MULTIVIEW, PUBLISHED (docs/work-specs/obs-scene-operations/spec.md AC-5 and AC-6). On the
// production page the scene card draws the published scene, plays a Take once and copies the
// scene's own link. The view-only tab (`#/multiview/<id>`) follows a Take pressed elsewhere and says
// nothing: no command, no publish, no lease claim and no Presence entry, whatever playout key is
// pressed on it. Each of those is recorded on the wire, and the operator page's own recording is the
// proof the recorders catch what they look for. A signed-out visitor gets the sign-in prompt, and
// another account a plain refusal. A graphic added to the published scene reaches both cards with no
// Publish press (#3389), and so does a published graphic put into it from outside any scene (#3528) or
// ticked "Also in" a second published scene (#3671). The offline half (modes, cards, selection) is
// e2e/playout-folders.spec.ts; the panel's and settings' link is e2e/publish-output-setup.spec.ts.
// The second test is Operate (`#/operate/<id>`) beside the production page: two operators, one air.
// covers: src/components/home/Operate.tsx, src/control/operate.ts, src/components/home/usePublishedMoved.ts, src/components/home/MultiviewPage.tsx, src/components/home/Multiview.tsx, src/control/additivePublish.ts, src/control/publishNewGraphics.ts, src/components/home/usePublishNewGraphics.ts, src/output/main.ts

import { test, expect, type Locator, type Page } from '@playwright/test';
import { addCatalogGraphic, bootstrapGraphic, openProductionWithCurrent } from '../_create';
import { installDoor } from '../_door';
import { publishProduction } from '../_publish';
import { clearPublishedShows, E2E_TEAMMATE_EMAIL, E2E_TEAMMATE_PASSWORD, haveCreds, haveTeammateCreds, openSecondProductionPage, signIn, signInAs, SUPABASE_URL } from './_helpers';
import { ANON_KEY, shutStatusPanel } from './_panel';

test.skip(!haveCreds || !SUPABASE_URL || !ANON_KEY, 'E2E_EMAIL / E2E_PASSWORD and the Supabase pair unset - configured-mode spec');

/** Every RPC that writes: a command, a ping, a stage, an arm, a lease, a report, a data write, a save. */
const WRITES = /^(control_(send|ping|stage|cue_arm|source|report|output_report|output_checkin|data_)|panel_relay|audience_set_join|documents_show|team_production_(store|units)|team_designs_put)/;

/** What a page writes to the backend, as it leaves the page: the writing RPCs by name, and any
 *  other write to the database, an edge function or the app's control, data or publish API. */
function writesOf(p: Page): string[] {
  const said: string[] = [];
  p.on('request', (r) => {
    const u = new URL(r.url());
    const rpc = /\/rest\/v1\/rpc\/([a-z_0-9]+)/.exec(u.pathname)?.[1];
    if (rpc) {
      if (WRITES.test(rpc)) said.push(`rpc ${rpc}`);
      return;
    }
    if (['GET', 'HEAD', 'OPTIONS'].includes(r.method())) return;
    // The library's own sync (`documents`) runs on every surface of the app and is not playout.
    if (/\/rest\/v1\/documents/.test(u.pathname)) return;
    if (/\/(rest|functions)\/v1\//.test(u.pathname) || /^\/api\/(control|data|publish)/.test(u.pathname)) said.push(`${r.method()} ${u.pathname}`);
  });
  return said;
}

/** The Presence entries a page puts on the live topic: its tracks, read off its own Realtime socket.
 *  Installed before the page loads. */
async function tracksOf(p: Page): Promise<string[]> {
  const sent: string[] = [];
  await p.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      if (typeof m === 'string' && m.includes('"presence"') && m.includes('"track"')) sent.push(m);
      server.send(m);
    });
    server.onMessage((m) => ws.send(m));
  });
  return sent;
}

/** The production's command rows after `after`, as the log holds them. */
async function logRows(op: Page, slug: string, after = 0): Promise<{ id: number; kind: string; graphic: string }[]> {
  return op.evaluate(
    async ({ slug, after }) => {
      const { hostedControlTail } = await __noacgImport('/src/control/hostedControl.ts');
      return ((await hostedControlTail(slug, after)) ?? [])
        .map((row) => ({ id: row.id, kind: (row.msg as { t: string }).t, graphic: row.graphic }))
        .filter((row) => ['play', 'stop', 'next', 'update', 'event', 'snap'].includes(row.kind));
    },
    { slug, after },
  );
}

test('the multiview draws the published scene, and its tab follows air and sends, publishes, claims and announces nothing (obs-scene-operations AC-5, AC-6)', async ({ page, context, browser }) => {
  test.setTimeout(300_000);
  const name = `Multiview Watch ${Date.now()}`;
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const id = await openProductionWithCurrent(page, name);
  // The production's one cue in a folder, Desk, marked as an OBS scene, and the switch on.
  const desk = await page.evaluate(async (key) => {
    const S = await __noacgImport('/src/model/shows.ts');
    const cue = S.loadShows().find((s) => s.id === key)!.cues![0].id;
    const made = S.addFolderFromSelection(key, [cue], 'Desk');
    if (!made.folderId) throw new Error(made.error ?? 'no folder');
    const marked = S.setFolderObsScene(key, made.folderId, true);
    if (marked.error) throw new Error(marked.error);
    S.setShowObsScenes(key, true);
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
    return made.folderId;
  }, id);
  const opWrites = writesOf(page);
  const opTracks = await tracksOf(page);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 60_000 });
  await publishProduction(page);
  await shutStatusPanel(page);
  const { slug, outputSlug } = await page.evaluate(async (key) => {
    const show = (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === key);
    return { slug: show?.hostedSlug ?? null, outputSlug: show?.outputSlug ?? null };
  }, id);
  expect(slug, 'publishing mints a hosted control slug').toBeTruthy();
  expect(outputSlug, 'and an output slug').toBeTruthy();

  // AC-5 on the production page: the multiview in PROGRAM's place, one published scene card.
  const mv = page.getByTestId('multiview');
  await expect(mv).toBeVisible();
  await expect(page.getByTestId('program-monitor')).toHaveCount(0);
  await expect(mv.getByTestId('mv-title')).toHaveText('SCENES · ON AIR');
  const card = mv.locator(`[data-testid="mv-card"][data-card="${desk}"]`);
  await expect(mv.getByTestId('mv-card')).toHaveCount(1);
  await expect(card.getByTestId('mv-stage')).toBeVisible();
  await expect(card.getByTestId('mv-words')).toHaveCount(0);
  // Its Copy link is the scene's own browser source link, exactly.
  const origin = new URL(page.url()).origin;
  await card.getByTestId('mv-copy').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`${origin}/output?production=${encodeURIComponent(outputSlug!)}&scene=${encodeURIComponent(desk)}`);
  // It sits under the picture, never over the scene's name (#3379).
  const nameBox = (await card.getByTestId('mv-select').boundingBox())!;
  const copyBox = (await card.getByTestId('mv-copy').boundingBox())!;
  const frameBox = (await card.getByTestId('mv-frame').boundingBox())!;
  expect(copyBox.y, 'Copy link is under the picture').toBeGreaterThanOrEqual(frameBox.y + frameBox.height - 1);
  expect(nameBox.y + nameBox.height, 'the name is above the picture').toBeLessThanOrEqual(frameBox.y + 1);
  // The positive controls: the operator page announces itself on the topic.
  await expect.poll(() => opTracks.length, { message: 'the operator page tracks a Presence entry' }).toBeGreaterThan(0);

  // The publish JOINED the scene's graphic: the page that published took it
  // (docs/work-specs/obs-scene-operations/spec.md, "Scenes, joins and All out"). It is up before the
  // tab opens.
  const cueRow = page.getByTestId('cue-list').locator('.pd-cue');
  await expect(cueRow).toHaveCount(1);
  await expect(cueRow).toHaveClass(/\bon-air\b/, { timeout: 60_000 });

  // AC-6: the tab, beside it in the same browser and account.
  const tab = await context.newPage();
  const tabWrites = writesOf(tab);
  const tabTracks = await tracksOf(tab);
  await tab.goto(`/app#/multiview/${encodeURIComponent(id)}`);
  const view = tab.getByTestId('multiview');
  await expect(view).toBeVisible({ timeout: 60_000 });
  await expect(tab.getByTestId('multiview-page-title')).toHaveText(`${name} · Multiview`);
  await expect(view).not.toHaveClass(/pd-mv--stale/, { timeout: 30_000 });
  const tabCard = view.locator(`[data-testid="mv-card"][data-card="${desk}"]`);
  await expect(view.getByTestId('mv-card')).toHaveCount(1);
  await expect(tabCard.getByTestId('mv-stage')).toBeVisible();
  // One scene takes the window (#3379): its card fills the grid's width or the height left under it,
  // where a fixed card size left most of the window empty.
  const viewport = tab.viewportSize()!;
  await expect
    .poll(async () => {
      const box = (await tabCard.boundingBox())!;
      return box.width >= 0.6 * viewport.width || box.y + box.height >= 0.85 * viewport.height;
    }, { message: 'the one card fills the tab' })
    .toBe(true);
  // It read what is on air as it opened.
  await expect(tabCard.getByTestId('mv-on')).toHaveText('1 of 1 on', { timeout: 15_000 });
  // Nothing to select and nothing to copy on a watcher's card.
  await expect(tabCard.getByTestId('mv-select')).toHaveCount(0);
  await expect(tabCard.getByTestId('mv-copy')).toHaveCount(0);

  // Out on the production page: the tab's card follows.
  const head = async () => (await logRows(page, slug!)).at(-1)?.id ?? 0;
  let from = await head();
  await cueRow.getByTestId('select-cue').click();
  await page.getByTestId('verb-out').click();
  await expect(tabCard.getByTestId('mv-on')).toHaveText('Nothing on', { timeout: 15_000 });
  await expect.poll(async () => (await logRows(page, slug!, from)).some((r) => r.kind === 'stop'), { message: 'the Out is in the log' }).toBe(true);

  // A Take: the tab's card shows it, played once.
  // Counted from here: a card's rebuild at open replays what is up, an entrance where no output has
  // reported its state yet.
  const opPlays = Number(await card.getByTestId('mv-stage').getAttribute('data-plays'));
  const tabPlays = Number(await tabCard.getByTestId('mv-stage').getAttribute('data-plays'));
  from = await head();
  await page.getByTestId('verb-take').click();
  await expect(tabCard.getByTestId('mv-on')).toHaveText('1 of 1 on', { timeout: 15_000 });
  await expect(tabCard.getByTestId('mv-stage')).toHaveAttribute('data-plays', String(tabPlays + 1));
  await expect.poll(async () => (await logRows(page, slug!, from)).some((r) => r.kind === 'play'), { message: 'the Take is in the log' }).toBe(true);
  // Its writes are the positive control: the operator's recorder caught its command.
  expect(opWrites.some((w) => /^rpc control_send/.test(w)), `the operator page's Take was recorded: ${opWrites.join(', ')}`).toBe(true);
  // The row and the broadcast both reached the tab, and its renderer played once; so did the page's card.
  await tab.waitForTimeout(3_000);
  await expect(tabCard.getByTestId('mv-stage')).toHaveAttribute('data-plays', String(tabPlays + 1));
  await expect(card.getByTestId('mv-stage')).toHaveAttribute('data-plays', String(opPlays + 1));

  // Out, and the stop in the log before the tab's own window opens.
  from = await head();
  await page.getByTestId('verb-out').click();
  await expect(tabCard.getByTestId('mv-on')).toHaveText('Nothing on', { timeout: 15_000 });
  await expect.poll(async () => (await logRows(page, slug!, from)).some((r) => r.kind === 'stop'), { message: 'the Out is in the log' }).toBe(true);

  // Every playout key pressed on the tab: nothing reaches the log.
  from = await head();
  await tab.bringToFront();
  for (const key of [' ', 'r', 'u', 'n', '0', 'p', 'h', 'ArrowDown', 'ArrowUp', 'Escape', 'Control+v']) await tab.keyboard.press(key);
  await tab.waitForTimeout(4_000);
  expect(await logRows(page, slug!, from), 'no command from the tab').toEqual([]);
  await expect(tabCard.getByTestId('mv-on')).toHaveText('Nothing on');

  // #3389 (spec D11): with automatic updates off, a graphic added to the published scene goes out by
  // itself. The scene's link carries it, both cards draw it, and the join takes it there, with no
  // Publish press; the scene's graphic already on air is not touched.
  await page.bringToFront();
  await cueRow.getByTestId('select-cue').click();
  await page.getByTestId('verb-take').click();
  await expect(tabCard.getByTestId('mv-on')).toHaveText('1 of 1 on', { timeout: 15_000 });
  await expect(card.getByTestId('mv-on')).toHaveText('1 of 1 on');
  from = await head();
  await addCatalogGraphic(page, id, 'Underline', desk);
  const added = page.getByTestId('cue-list').locator('.pd-cue', { hasText: 'Underline' });
  await expect(added).toHaveCount(1);
  await expect(card.getByTestId('mv-on')).toHaveText('2 of 2 on', { timeout: 60_000 });
  await expect(tabCard.getByTestId('mv-on')).toHaveText('2 of 2 on', { timeout: 30_000 });
  await expect(added).toHaveClass(/\bon-air\b/);
  await expect(page.getByTestId('production-publish-changes')).toHaveCount(0);
  await expect(card.getByTestId('mv-words')).toHaveCount(0);
  // The published scene names both: what the scene's browser source draws.
  const publishedDesk = await page.evaluate(
    async ({ slug, desk }) => {
      const { controlShowBySlug } = await __noacgImport('/src/control/hostedControl.ts');
      const answer = await controlShowBySlug(slug);
      return answer.ok ? ((answer.value?.output?.scenes ?? []).find((sc) => sc.id === desk)?.graphics ?? null) : null;
    },
    { slug: slug!, desk },
  );
  expect(publishedDesk).toEqual(['Hairline', 'Underline']);
  // One Take, of the new graphic only: Hairline was neither taken again nor put out.
  const since = (await logRows(page, slug!, from)).filter((r) => r.kind === 'play' || r.kind === 'stop');
  expect(since.map((r) => `${r.kind} ${r.graphic}`)).toEqual(['play Underline']);

  // #3528: a published graphic in no scene, put into the published scene, goes out the same way.
  // Byline is added outside any scene first, and goes out by itself as a new graphic (no join).
  await addCatalogGraphic(page, id, 'Byline');
  const byline = page.getByTestId('cue-list').locator('.pd-cue', { hasText: 'Byline' });
  await expect(byline).toHaveCount(1);
  const stored = (key: string) =>
    page.evaluate(
      async ({ slug, desk, key }) => {
        const { controlShowBySlug } = await __noacgImport('/src/control/hostedControl.ts');
        const { obsScenesOf } = await __noacgImport('/src/model/obsScenes.ts');
        const answer = await controlShowBySlug(slug);
        const output = answer.ok ? answer.value?.output : null;
        const saved = obsScenesOf((await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === key)!);
        return {
          published: Object.keys(output?.ver?.g ?? {}),
          desk: (output?.scenes ?? []).find((sc) => sc.id === desk)?.graphics ?? null,
          saved: saved.find((sc) => sc.id === desk)?.graphics ?? null,
        };
      },
      { slug: slug!, desk, key },
    );
  await expect.poll(async () => (await stored(id)).published.includes('Byline'), { message: 'Byline is published, outside the scene', timeout: 60_000 }).toBe(true);
  expect((await stored(id)).desk).toEqual(['Hairline', 'Underline']);
  await expect(byline).not.toHaveClass(/\bon-air\b/);
  from = await head();
  // Its cue put into Desk: no Publish press.
  await page.evaluate(
    async ({ key, desk }) => {
      const S = await __noacgImport('/src/model/shows.ts');
      const cue = S.loadShows().find((s) => s.id === key)!.cues!.find((c) => c.label.includes('Byline'))!.id;
      const moved = S.moveCueIntoFolder(key, cue, desk);
      if (moved.error || moved.refused) throw new Error(moved.error ?? moved.refused!);
      const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
      if (failure) throw new Error(failure);
      await new Promise((r) => setTimeout(r));
    },
    { key: id, desk },
  );
  await expect(card.getByTestId('mv-on')).toHaveText('3 of 3 on', { timeout: 60_000 });
  await expect(tabCard.getByTestId('mv-on')).toHaveText('3 of 3 on', { timeout: 30_000 });
  await expect(byline).toHaveClass(/\bon-air\b/);
  await expect(page.getByTestId('production-publish-changes')).toHaveCount(0);
  await expect(card.getByTestId('mv-words')).toHaveCount(0);
  // The published scene names it, in the saved scene's order: what the scene's browser source draws.
  const after = await stored(id);
  expect(after.desk).toEqual(after.saved);
  expect([...after.desk!].sort()).toEqual(['Byline', 'Hairline', 'Underline']);
  // One Take, of the moved graphic only: Hairline and Underline were neither taken again nor put out.
  const sinceMove = (await logRows(page, slug!, from)).filter((r) => r.kind === 'play' || r.kind === 'stop');
  expect(sinceMove.map((r) => `${r.kind} ${r.graphic}`)).toEqual(['play Byline']);

  // Over the whole visit the tab wrote nothing and put no entry on the topic.
  expect(tabWrites, 'the tab sends, publishes and claims nothing').toEqual([]);
  expect(tabTracks, 'the tab announces nothing on the live topic').toEqual([]);
  await tab.close();

  // #3671: a published cue ticked "Also in" a second published scene goes there with no Publish
  // press, and stays in its own. Wide is published once, around a graphic of its own.
  await addCatalogGraphic(page, id, 'Index Strip');
  await expect.poll(async () => (await stored(id)).published.includes('Index Strip'), { message: 'Index Strip is published, outside any scene', timeout: 60_000 }).toBe(true);
  const scenesNow = () =>
    page.evaluate(
      async ({ slug, key }) => {
        const { controlShowBySlug } = await __noacgImport('/src/control/hostedControl.ts');
        const { obsScenesOf } = await __noacgImport('/src/model/obsScenes.ts');
        const answer = await controlShowBySlug(slug);
        const list = (scenes: { name: string; graphics: string[] }[] | undefined) => Object.fromEntries((scenes ?? []).map((sc) => [sc.name, sc.graphics]));
        return { published: list(answer.ok ? answer.value?.output?.scenes : undefined), saved: list(obsScenesOf((await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === key)!)) };
      },
      { slug: slug!, key: id },
    );
  const wide = await page.evaluate(async (key) => {
    const S = await __noacgImport('/src/model/shows.ts');
    const cue = S.loadShows().find((s) => s.id === key)!.cues!.find((c) => c.label.includes('Index Strip'))!.id;
    const made = S.addFolderFromSelection(key, [cue], 'Wide');
    if (!made.folderId) throw new Error(made.error ?? 'no folder');
    const marked = S.setFolderObsScene(key, made.folderId, true);
    if (marked.error) throw new Error(marked.error);
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
    await new Promise((r) => setTimeout(r));
    return made.folderId;
  }, id);
  // A second operator's page, open since before the publish: its card for Wide waits for one.
  const second = await openSecondProductionPage(page, id);
  const theirs = second.getByTestId('multiview').locator(`[data-testid="mv-card"][data-card="${wide}"]`);
  await expect(theirs.getByTestId('mv-words')).toContainText('Not in the published production yet', { timeout: 30_000 });
  // A scene not published yet waits for Publish changes, as before. A published graphic put in it
  // changes the record only, so the Playout panel offers the press (the header's slot is for what
  // the outputs render differently).
  await page.getByTestId('production-status').click();
  await page.getByTestId('panel-publish-changes').click();
  await expect.poll(async () => (await scenesNow()).published.Wide ?? null, { timeout: 60_000 }).toEqual(['Index Strip']);
  await expect(page.getByTestId('panel-publish-changes')).toHaveCount(0, { timeout: 30_000 });
  await shutStatusPanel(page);
  // It draws the published scene by itself, with nothing published or reloaded there.
  await expect(theirs.getByTestId('mv-words')).toHaveCount(0, { timeout: 30_000 });
  await expect(theirs.getByTestId('mv-on')).toContainText('of 1 on');
  await second.close();
  const deskBefore = (await scenesNow()).published.Desk;
  await page.evaluate(
    async ({ key, wide }) => {
      const S = await __noacgImport('/src/model/shows.ts');
      const cue = S.loadShows().find((s) => s.id === key)!.cues!.find((c) => c.label.includes('Byline'))!.id;
      const also = S.setCueAlsoInScene(key, cue, wide, true);
      if (also.error) throw new Error(also.error);
      const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
      if (failure) throw new Error(failure);
      await new Promise((r) => setTimeout(r));
    },
    { key: id, wide },
  );
  // Wide's link names it, in the saved order; Desk keeps it; no Publish press was offered.
  await expect.poll(async () => (await scenesNow()).published.Wide?.includes('Byline') ?? false, { timeout: 60_000 }).toBe(true);
  const also = await scenesNow();
  expect(also.published.Wide).toEqual(also.saved.Wide);
  expect(also.published.Desk).toEqual(deskBefore);
  await expect(page.getByTestId('production-publish-changes')).toHaveCount(0);

  // Signed out: the sign-in prompt in the tab's place.
  const anonCtx = await browser.newContext();
  const anon = await anonCtx.newPage();
  await anon.goto(`/app#/multiview/${encodeURIComponent(id)}`);
  await expect(anon.getByTestId('signin-prompt')).toBeVisible({ timeout: 30_000 });
  await expect(anon.getByTestId('multiview')).toHaveCount(0);
  await anonCtx.close();

  // Another account: a plain refusal.
  if (haveTeammateCreds) {
    const mateCtx = await browser.newContext();
    await installDoor(mateCtx);
    const mate = await mateCtx.newPage();
    await signInAs(mate, E2E_TEAMMATE_EMAIL, E2E_TEAMMATE_PASSWORD);
    await mate.goto(`/app#/multiview/${encodeURIComponent(id)}`);
    await expect(mate.getByTestId('multiview-refused')).toHaveText('You cannot open this production.', { timeout: 60_000 });
    await expect(mate.getByTestId('multiview')).toHaveCount(0);
    await mateCtx.close();
  }
});

test('Operate beside the production page: Take and Out from the scenes reach both, an Out pressed as another cue went on air is not sent, and it publishes and claims nothing', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const id = await openProductionWithCurrent(page, `Operate ${Date.now()}`);
  await addCatalogGraphic(page, id, 'Underline');
  // Desk holds two cues of Hairline, Game holds Underline.
  const { desk, game, first, other } = await page.evaluate(async (key) => {
    const S = await __noacgImport('/src/model/shows.ts');
    const cues = () => S.loadShows().find((s) => s.id === key)!.cues!;
    const first = cues()[0];
    const under = cues()[1];
    const added = S.addShowCue(key, first.sourceId, { label: 'Second name' });
    const second = cues().find((c) => c.id === added.cueId);
    if (!second) throw new Error(added.error ?? 'no cue');
    const scene = (ids: string[], name: string) => {
      const made = S.addFolderFromSelection(key, ids, name);
      if (!made.folderId) throw new Error(made.error ?? 'no folder');
      const marked = S.setFolderObsScene(key, made.folderId, true);
      if (marked.error) throw new Error(marked.error);
      return made.folderId;
    };
    const desk = scene([first.id, second.id], 'Desk');
    const game = scene([under.id], 'Game');
    S.setShowObsScenes(key, true);
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
    return { desk, game, first: first.id, other: second.id };
  }, id);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 60_000 });
  await publishProduction(page);
  await shutStatusPanel(page);
  const op = (scene: string) => page.getByTestId('multiview').locator(`[data-testid="mv-card"][data-card="${scene}"]`);
  await expect(op(desk).getByTestId('mv-on')).toHaveText('1 of 1 on', { timeout: 60_000 });
  await expect(op(game).getByTestId('mv-on')).toHaveText('1 of 1 on', { timeout: 60_000 });

  // The second operator is at another computer: a browser of its own, signed in to the account.
  const device = await browser.newContext();
  const tab = await device.newPage();
  await signIn(tab);
  const said = writesOf(tab);
  await tab.goto(`/app#/operate/${encodeURIComponent(id)}`);
  const operate = tab.getByTestId('operate');
  await expect(operate).toBeVisible({ timeout: 60_000 });
  const card = (scene: string) => operate.locator(`[data-testid="mv-card"][data-card="${scene}"]`);
  await expect(card(desk).getByTestId('mv-on')).toHaveText('1 of 1 on', { timeout: 30_000 });
  await expect(operate.getByTestId('operate-connection')).toHaveCount(0, { timeout: 30_000 });

  // Out under Desk's picture: Desk goes off on both pages, Game stays on both.
  // Desk is then not ready, and saying so makes its card no taller, so no Out below it moves.
  const tall = (await card(desk).boundingBox())!.height;
  await card(desk).getByTestId('mv-out').click();
  await expect(card(desk).getByTestId('mv-on')).toHaveText('Nothing on', { timeout: 15_000 });
  await expect(op(desk).getByTestId('mv-on')).toHaveText('Nothing on', { timeout: 15_000 });
  await expect(card(desk).getByTestId('mv-row')).toHaveAttribute('data-state', 'idle');
  await expect(op(game).getByTestId('mv-on')).toHaveText('1 of 1 on');
  await expect(card(desk).getByTestId('mv-words')).toContainText('Not ready');
  expect((await card(desk).boundingBox())!.height).toBe(tall);

  // Desk's cues beside the pictures: a click previews one, and Take puts it on for both.
  await card(desk).getByTestId('mv-select').click();
  const beside = operate.getByTestId('operate-cues');
  await expect(beside.getByTestId('dock-cue')).toHaveCount(3);
  const row = (cueId: string) => beside.locator(`[data-testid="dock-cue"][data-cue="${cueId}"]`);
  await row(other).getByTestId('dock-cue-select').click();
  await expect(operate.getByTestId('preview-what')).toHaveText('Second name');
  await expect(op(desk).getByTestId('mv-on')).toHaveText('Nothing on');
  await row(first).getByTestId('dock-take').click();
  await expect(op(desk).getByTestId('mv-on')).toHaveText('1 of 1 on', { timeout: 15_000 });
  await expect(card(desk).getByTestId('mv-on')).toHaveText('1 of 1 on', { timeout: 15_000 });

  // Out held down here while the production page takes the other cue of that graphic: letting go
  // takes nothing off, and says why.
  const out = (await card(desk).getByTestId('mv-out').boundingBox())!;
  await tab.mouse.move(out.x + out.width / 2, out.y + out.height / 2);
  await tab.mouse.down();
  await page.getByTestId('cue-list').locator('.pd-cue', { hasText: 'Second name' }).getByTestId('select-cue').click();
  await page.getByTestId('verb-take').click();
  await expect(row(other)).toHaveAttribute('data-on', 'true', { timeout: 15_000 });
  await tab.mouse.up();
  await expect(operate.getByTestId('production-note')).toContainText('Out was not sent: Second name went on air as you pressed.');
  await tab.waitForTimeout(2_000);
  await expect(op(desk).getByTestId('mv-on')).toHaveText('1 of 1 on');
  // A press made on what is there goes.
  await card(desk).getByTestId('mv-out').click();
  await expect(op(desk).getByTestId('mv-on')).toHaveText('Nothing on', { timeout: 15_000 });

  // A text corrected on Operate, for a cue the production page took: air changes with Update, on both
  // pages, and the production page's own copy of the cue follows.
  const nameOn = (scope: Locator) => scope.locator('[data-testid="mv-stage"] iframe[title="Hairline"]').contentFrame().locator('body');
  await page.getByTestId('cue-list').getByTestId('select-cue').first().click();
  await page.getByTestId('verb-take').click();
  await expect(row(first)).toHaveAttribute('data-on', 'true', { timeout: 15_000 });
  await row(first).getByTestId('dock-cue-select').click();
  const text = operate.getByTestId('operate-text');
  await expect(text).toHaveAttribute('data-live', 'true');
  await text.locator('input, textarea').first().fill('Corrected Name');
  await expect(text.getByTestId('operate-update')).toHaveClass(/primary/);
  await expect(nameOn(op(desk))).not.toContainText('Corrected Name');
  await text.getByTestId('operate-update').click();
  await expect(nameOn(op(desk))).toContainText('Corrected Name', { timeout: 15_000 });
  await expect(nameOn(card(desk))).toContainText('Corrected Name', { timeout: 15_000 });
  await expect(page.getByTestId('cue-field-f0')).toHaveValue('Corrected Name', { timeout: 30_000 });
  // And back: a correction made on the production page is the text Operate shows.
  await page.getByTestId('cue-field-f0').fill('Second Correction');
  await page.getByTestId('verb-update').click();
  await expect(text.locator('input, textarea').first()).toHaveValue('Second Correction', { timeout: 30_000 });
  await expect(nameOn(card(desk))).toContainText('Second Correction', { timeout: 15_000 });
  // A field connected on the production page reaches Operate's copy of the record, and Operate writes
  // nothing to the published production for it.
  await page.evaluate(async (key) => {
    (await __noacgImport('/src/model/shows.ts')).setFieldBinding(key, 'Hairline', 'f0', 'guest.name');
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
  }, id);
  await expect
    .poll(() => tab.evaluate(async (key) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === key)?.bindings?.Hairline?.f0, id), { timeout: 30_000 })
    .toBe('guest.name');
  await tab.waitForTimeout(3_000);
  // Only commands left this page: no publish, and no claim on the panels and Stream Decks.
  expect(said.filter((w) => /control_send/.test(w)).length, 'the recorder saw its commands').toBeGreaterThan(0);
  expect(said.filter((w) => /panel_relay|documents_show|\/api\/publish|control_shows/.test(w)), said.join(', ')).toEqual([]);
  await device.close();
});
