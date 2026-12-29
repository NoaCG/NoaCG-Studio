// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). Only a real backend holds a lease.
//
// THE PANEL LEASE ON TWO PRODUCTION PAGES (docs/work-specs/panel-ownership-lease/spec.md AC-2,
// AC-3, AC-4): the page that answers keeps the panel through a reload of its tab, under the same
// page id and claim; a second production page opened beside it takes nothing and says who has it;
// once the first is closed, its lease lapses and the second takes the panel by itself. The server
// rules are panel-relay.spec.ts; Use here is panel-page.spec.ts and panel-production-page.spec.ts. A hidden or covered tab (AC-6) cannot be made here: Playwright
// pages are never hidden. The second test injects the fault that matters instead: while the page
// says it is hidden, every interval tick of its own is skipped and every timeout held until it
// shows again, harsher than Chromium's once a minute, and the lease must hold on the worker's timer
// (removing the worker, so the beat falls back to a page interval, fails it). It then cuts the
// answering page's network (H0 AC-3 in docs/work-specs/playout-companion-qualification/spec.md):
// only the current owner ever acts, the other owner being a production page in a browser of its
// own (a phone).
// covers: src/components/control/PanelControl.tsx, src/control/panelRelay.ts, src/control/workerTicker.ts
// covers: src/components/home/ProductionShell.tsx
// covers: src/components/home/LiveDock.tsx
//
// The third test is the Live dock (docs/work-specs/obs-scenes/spec.md OS6 K2): beside a production
// page that answers, Use here, a key run on the dock, and a reconnect shorter than the lease.
//
// The fourth is the dock's header and its bound press (docs/work-specs/obs-scene-operations/spec.md
// AC-1, AC-2): personal before and after the first publish, a shortened name's tooltip; first paint
// timed from the input event; three Takes of one cue raced from the dock, the production page and a
// Companion key, with no Out and one entrance per command; a Take whose answer is lost after its
// commit, one command and one entrance. The team header is e2e/configured/teams.spec.ts; the offline
// header and press are e2e/playout-folders.spec.ts.
// covers: src/control/dockPress.ts, src/control/graphicVerbs.ts
//
// The fifth is the permanent dock link (docs/work-specs/obs-scene-operations/spec.md AC-9, R2), in an
// OBS-like browser profile of its own: signed out, the sign-in prompt; the list of the account's
// published productions without one that is not published; the pick kept over a profile restart;
// "No links reporting"; a switch refused for a pending send, lost Presence, a scene link at an
// unknown position and on Program; then a switch that sends nothing to either production (both logs
// read), lets the old lease go before the new page starts and hands Companion back to the production
// page; another account's pick; a pick lost to revoked team access; and a pick unpublished. The rules
// are scripts/dock-pick.test.mjs; the switch row's layout is e2e/live-dock-layout.spec.ts. A real OBS
// browser profile is the owner's check.
// covers: src/control/dockPick.ts, src/components/home/DockHome.tsx, src/app/router.ts

import { test, expect, type Browser, type Page, type Route, type WebSocketRoute } from '@playwright/test';
import { bootstrapGraphic } from '../_create';
import { takeSettled } from '../_takeSettled';
import { armFirstPaint, firstPaintMs } from '../_dock';
import { publishProduction } from '../_publish';
import { clearPublishedShows, E2E_TEAMMATE_EMAIL, E2E_TEAMMATE_PASSWORD, haveCreds, haveTeammateCreds, openProductionTab, readyOf, signIn, signInAs, SUPABASE_URL, type ReadyWindow } from './_helpers';
import { answerPanel, ANON_KEY, pairPanel, productionIdOf, publishTwoCues, shutStatusPanel } from './_panel';

test.skip(!haveCreds || !SUPABASE_URL || !ANON_KEY, 'E2E_EMAIL / E2E_PASSWORD and the Supabase pair unset - configured-mode spec');

test('a reload keeps the panel, a second production page never takes it, and takes over once the first is gone', async ({ page, context }) => {
  test.setTimeout(300_000);
  await publishTwoCues(page, `Panel Lease ${Date.now()}`);
  const first = page;
  await shutStatusPanel(first);
  const deck = await pairPanel(first);
  await answerPanel(first);
  await first.getByTestId('panel-close').click();
  await deck.hello();
  const before = await deck.state((s) => s.where === 'production');
  const firstPage = before.page;

  // AC-3: a reload of the answering tab keeps the panel, under the same page id; no gap lets
  // another page in.
  await first.reload();
  await expect(first.getByTestId('production-page')).toBeVisible({ timeout: 60_000 });
  await expect(first.getByTestId('panel-header-status')).toHaveText('Companion connected', { timeout: 15_000 });
  await deck.hello();
  const reloaded = await deck.state((s) => s.where === 'production' && (s.ver as number) !== (before.ver as number), 'the reloaded page');
  expect(reloaded.page).toBe(firstPage);
  expect(reloaded.claim).toBe(before.claim);

  // AC-2: a second production page opened beside it takes nothing, and says who has it.
  const second = await context.newPage();
  await second.goto(first.url());
  await expect(second.getByTestId('production-page')).toBeVisible({ timeout: 60_000 });
  await expect(second.getByTestId('panel-header-use-here')).toHaveAttribute('title', /^Production page answers the Stream Deck panel/, { timeout: 15_000 });
  await second.waitForTimeout(6_000);
  expect((await deck.state()).page, 'the first page still answers').toBe(firstPage);
  await expect(first.getByTestId('panel-header-status')).toHaveText('Companion connected');

  // AC-4: the first page closes; its lease lapses within 15 s, and the second takes it by itself.
  await first.close();
  await expect(second.getByTestId('panel-header-status')).toHaveText('Companion connected', { timeout: 30_000 });
  await deck.hello();
  const taken = await deck.state((s) => s.page !== firstPage, 'the second page answering');
  expect(taken.where).toBe('production');
  expect(Number(taken.claim)).toBeGreaterThan(Number(before.claim));
  await deck.close();
});

test('a hidden page keeps the panel; a page cut off lets go and, back online, never takes it back', async ({ page, browser }) => {
  test.setTimeout(300_000);
  // The page's own timers, wrapped from its first script so the ones already running can be starved
  // too: while `__starve` is set, an interval skips its ticks and a timeout waits until release,
  // unless it is cleared meanwhile. Only the page itself starves, not its monitors' frames.
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const w = window as unknown as { __starve?: boolean; __release: () => void };
    const held = new Map<number, () => void>();
    w.__release = () => {
      const due = [...held.values()];
      held.clear();
      due.forEach((f) => f());
    };
    const realTimeout = window.setTimeout.bind(window);
    const realClear = window.clearTimeout.bind(window);
    const realInterval = window.setInterval.bind(window);
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
      const id: number = realTimeout(() => {
        const run = () => (typeof fn === 'function' ? fn(...args) : undefined);
        if (w.__starve) held.set(id, run);
        else run();
      }, ms);
      return id;
    }) as typeof window.setTimeout;
    window.clearTimeout = ((id?: number) => {
      if (id !== undefined) held.delete(id);
      realClear(id);
    }) as typeof window.clearTimeout;
    window.setInterval = ((fn: TimerHandler, ms?: number, ...args: unknown[]) =>
      realInterval(() => {
        if (!w.__starve && typeof fn === 'function') fn(...args);
      }, ms)) as typeof window.setInterval;
  });
  // A real cut: Playwright's offline mode leaves open WebSockets alone, so the page's Realtime
  // sockets are routed, closed when the cut starts, and refused while it lasts.
  const sockets: WebSocketRoute[] = [];
  let cut = false;
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
    if (cut) {
      void ws.close();
      return;
    }
    sockets.push(ws);
    ws.connectToServer();
  });
  await publishTwoCues(page, `Panel Offline ${Date.now()}`);
  const op = page;
  await shutStatusPanel(op);
  const deck = await pairPanel(op);
  await answerPanel(op);
  await op.getByTestId('panel-close').click();
  await deck.hello();
  const before = await deck.state((s) => s.where === 'production');

  // HIDDEN: the page says so and its own timers starve. Past two lease times it still answers,
  // under the same claim, and runs a press.
  await op.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    (window as unknown as { __starve: boolean }).__starve = true;
  });
  await op.waitForTimeout(32_000);
  const hidden = await deck.hello();
  expect(hidden.answering, 'a hidden page keeps the lease').toBe(true);
  expect((await deck.press('select-prev', '', before.ver as number)).outcome).toBe('ran');
  await op.evaluate(() => {
    (window as unknown as { __starve: boolean }).__starve = false;
    (window as unknown as { __release: () => void }).__release();
    delete (document as unknown as Record<string, unknown>).visibilityState;
    delete (document as unknown as Record<string, unknown>).hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  // Shown again, it runs and publishes presses made from now on, under the same claim.
  const [anna, ben] = (await deck.rows()).map((r) => r.id);
  const awake = await deck.state((s) => s.selected === anna, 'Anna selected');
  expect((await deck.press('select-next', '', awake.ver as number)).outcome).toBe('ran');
  const onBen = await deck.state((s) => s.selected === ben, 'the page publishing again');
  expect((await deck.press('select-prev', '', onBen.ver as number)).outcome).toBe('ran');
  const shown = await deck.state((s) => s.selected === anna, 'Anna selected again');
  expect(shown.claim).toBe(before.claim);

  // The phone, a production page in a browser of its own, sees who has the panel and takes nothing.
  const showId = await productionIdOf(op);
  const phoneContext = await browser.newContext();
  const phoneHome = await phoneContext.newPage();
  await signIn(phoneHome);
  let phone = await openProductionTab(phoneHome, showId);
  await expect(phone.getByTestId('panel-header-use-here')).toHaveAttribute('title', /^Production page answers the Stream Deck panel/, { timeout: 15_000 });
  await phone.waitForTimeout(6_000);
  expect((await deck.state()).page, 'the production page still answers').toBe(before.page);
  // The phone's production page would take a free panel by itself, so it is closed while the cut
  // shows a press refused with no page answering.
  await phone.close();

  // CUT OFF: the production page's renewals stop, and its lease lapses within 15 s. A press then is
  // refused at the server, and nothing keeps it for later.
  cut = true;
  await op.context().setOffline(true);
  for (const ws of sockets.splice(0)) await ws.close();
  await expect.poll(async () => (await deck.hello()).answering, { timeout: 30_000 }).toBe(false);
  expect((await deck.press('select-next', '', shown.ver as number)).outcome).toBe('refused no-page');
  await expect(op.locator('.pd-cue.selected')).toContainText('Anna');

  // The phone, opened again, takes the free panel by itself, under a newer claim.
  phone = await openProductionTab(phoneHome, showId);
  await answerPanel(phone);
  await deck.hello();
  const onPhone = await deck.state((s) => s.where === 'production' && s.page !== before.page, 'the phone answering');
  expect(Number(onPhone.claim)).toBeGreaterThan(Number(before.claim));

  // BACK ONLINE, the production page says who has the panel and takes nothing back; only the phone
  // runs presses, and the refused press never ran on the production page.
  cut = false;
  await op.context().setOffline(false);
  await expect(op.getByTestId('panel-header-use-here')).toHaveAttribute('title', /^Production page answers the Stream Deck panel/, { timeout: 30_000 });
  // Two lease times later it still holds: the phone answers and the production page still defers.
  await op.waitForTimeout(32_000);
  await expect(phone.getByTestId('panel-header-status')).toHaveText('Companion connected');
  await expect(op.getByTestId('panel-header-use-here')).toHaveAttribute('title', /^Production page answers the Stream Deck panel/);
  await expect(op.getByTestId('panel-header-status')).toHaveCount(0);
  expect((await deck.hello()).answering).toBe(true);
  // A cue key moves the phone's own cursor.
  const pick = onPhone.selected === ben ? anna : ben;
  expect((await deck.press('select-cue', pick, onPhone.ver as number)).outcome).toBe('ran');
  const moved = await deck.state((s) => s.page === onPhone.page && s.selected === pick, 'the phone moving its selection');
  expect(moved.page).toBe(onPhone.page);
  await expect(op.locator('.pd-cue.selected')).toContainText('Anna');
  await phoneContext.close();
  await deck.close();
});

test('the Live dock beside a production page takes nothing, takes the panel with Use here, runs its keys, and keeps it through a reconnect (obs-scenes OS6 AC-11)', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await publishTwoCues(page, `Panel Dock ${Date.now()}`);
  const op = page;
  await shutStatusPanel(op);
  const deck = await pairPanel(op);
  await answerPanel(op);
  await op.getByTestId('panel-close').click();
  await deck.hello();
  const before = await deck.state((s) => s.where === 'production');

  // The dock in OBS: a browser of its own, signed in, 300 px wide. Its Realtime sockets are routed
  // so a cut closes them, as in the test above.
  const showId = await productionIdOf(op);
  const obs = await browser.newContext({ viewport: { width: 300, height: 800 } });
  const sockets: WebSocketRoute[] = [];
  let cut = false;
  await obs.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
    if (cut) {
      void ws.close();
      return;
    }
    sockets.push(ws);
    ws.connectToServer();
  });
  const home = await obs.newPage();
  await signIn(home);
  const dock = await obs.newPage();
  await dock.goto(`/app#/dock/${encodeURIComponent(showId)}`);
  await home.close();
  await expect(dock.getByTestId('live-dock')).toBeVisible({ timeout: 60_000 });

  // K2: beside the production page that answers, the dock takes nothing and says who has it.
  await expect(dock.getByTestId('panel-header-use-here')).toHaveAttribute('title', /^Production page answers the Stream Deck panel/, { timeout: 15_000 });
  await dock.waitForTimeout(6_000);
  expect((await deck.state()).page, 'the production page still answers').toBe(before.page);

  // Use here moves it to the dock, and the production page says the Live dock has it.
  await dock.getByTestId('panel-header-use-here').click();
  await expect(dock.getByTestId('panel-header-status')).toHaveText('Companion connected', { timeout: 15_000 });
  await deck.hello();
  const onDock = await deck.state((s) => s.page !== before.page, 'the dock answering');
  expect(onDock.where).toBe('production');
  expect(Number(onDock.claim)).toBeGreaterThan(Number(before.claim));
  await expect(op.getByTestId('panel-header-use-here')).toHaveAttribute('title', /^Live dock answers the Stream Deck panel/, { timeout: 15_000 });

  // A key runs on the dock's own page, and the dock shows the selection it moved.
  const [anna, ben] = (await deck.rows()).map((r) => r.id);
  expect((await deck.press('select-cue', ben, onDock.ver as number)).outcome).toBe('ran');
  await expect(dock.getByTestId('dock-selected')).toHaveText('Selected: Ben');
  await deck.state((s) => s.selected === ben, 'Ben selected on the dock');

  // A reconnect: its network and sockets cut for less than the lease, then back. It still answers,
  // under the same page and claim, and the production page took nothing meanwhile.
  cut = true;
  await obs.setOffline(true);
  for (const ws of sockets.splice(0)) await ws.close();
  await dock.waitForTimeout(8_000);
  // The lease held through the cut: still answering at the server, and no page took the panel.
  expect((await deck.hello()).answering, 'the lease outlives a cut shorter than it').toBe(true);
  cut = false;
  await obs.setOffline(false);
  await expect(dock.getByTestId('panel-header-status')).toHaveText('Companion connected', { timeout: 30_000 });
  // Its sockets come back on the Realtime client's own backoff (up to about 10 s after the network),
  // and a press broadcast before the dock has rejoined reaches no page, as for any production page.
  // So the deck presses, as an operator would, until the rejoined dock runs one.
  await expect
    .poll(
      async () => {
        try {
          return (await deck.press('select-cue', anna, (await deck.state()).ver as number)).outcome;
        } catch {
          return 'no answer yet';
        }
      },
      { timeout: 60_000, intervals: [1_000] },
    )
    .toBe('ran');
  await expect(dock.getByTestId('dock-selected')).toHaveText('Selected: Anna', { timeout: 15_000 });
  const back = await deck.state((s) => s.selected === anna, 'Anna selected on the dock after the reconnect');
  expect(back.page).toBe(onDock.page);
  expect(back.claim).toBe(onDock.claim);
  await expect(op.getByTestId('panel-header-use-here')).toHaveAttribute('title', /^Live dock answers the Stream Deck panel/);
  await obs.close();
  await deck.close();
});

/** The production's command log after row `after`: each row's kind and the press (command id) it
 *  belongs to. Rows of the arm, the cue marker and the reports are left out. */
async function logRows(op: Page, slug: string, after = 0): Promise<{ id: number; kind: string; oid: string | null }[]> {
  return op.evaluate(
    async ({ slug, after }) => {
      const { hostedControlTail } = await __noacgImport('/src/control/hostedControl.ts');
      return ((await hostedControlTail(slug, after)) ?? [])
        .map((row) => ({ id: row.id, kind: (row.msg as { t: string }).t, oid: ((row.msg as { oid?: string }).oid ?? null) as string | null }))
        .filter((row) => ['play', 'stop', 'next', 'update'].includes(row.kind));
    },
    { slug, after },
  );
}

const SEND = '**/rest/v1/rpc/control_send_*';
const carries = (route: Route, t: string) =>
  ((route.request().postDataJSON() as { p_items?: { msg?: { t?: string } }[] } | null)?.p_items ?? []).some((item) => item.msg?.t === t);

test('the Live dock names its production, and its bound Take and Out never become an Out in a race, play once when an answer is lost, and paint within 100 ms (obs-scene-operations AC-1, AC-2)', async ({ page, context }) => {
  test.setTimeout(300_000);
  const op = page;
  await signIn(op);
  await op.keyboard.press('Escape');
  await clearPublishedShows(op);
  await bootstrapGraphic(op, { category: 'Lower thirds', name: 'Hairline' });
  // One graphic in one OBS scene, Desk. The name is too long for a 300 px column.
  const title = `Dock Press ${Date.now()} with a name far too long for the column`;
  const { id: showId, cue: cueId } = await op.evaluate(async (title) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { useTemplateStore, flushPendingProject } = await __noacgImport('/src/store/templateStore.ts');
    const { useRouter } = await __noacgImport('/src/app/router.ts');
    const { show, error: notCreated } = m.createShowNamedChecked(title);
    if (notCreated) throw new Error(notCreated);
    const id = show.id;
    const { template, saved } = useTemplateStore.getState();
    const added = m.addGraphicToShow(id, template, { graphicId: saved.graphicId });
    if (added.error) throw new Error(added.error);
    const cue = m.loadShows().find((s) => s.id === id)!.cues![0].id;
    const desk = m.addFolderFromSelection(id, [cue], 'Desk');
    if (!desk.folderId) throw new Error(`folder not made: ${desk.error}`);
    m.setShowObsScenes(id, true);
    const marked = m.setFolderObsScene(id, desk.folderId, true);
    if (marked.error) throw new Error(marked.error);
    flushPendingProject();
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    useRouter.getState().navigate({ view: 'production', id });
    await new Promise((resolve) => setTimeout(resolve));
    return { id, cue };
  }, title);
  await expect(op.getByTestId('production-page')).toBeVisible();

  // AC-1, before the first publish: the dock says whose it is and that it is not published, and a
  // name it shortens carries the whole name in its tooltip.
  const dock = await context.newPage();
  await dock.setViewportSize({ width: 300, height: 800 });
  await dock.goto(`/app#/dock/${encodeURIComponent(showId)}`);
  await expect(dock.getByTestId('live-dock')).toBeVisible({ timeout: 60_000 });
  await expect(dock.getByTestId('dock-owner')).toHaveText('Personal · Not published');
  const name = dock.getByTestId('dock-title');
  await expect(name).toHaveAttribute('title', title);
  expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth), 'the name is shortened').toBe(true);

  await publishProduction(op);
  await shutStatusPanel(op);
  const slug = await op.evaluate(async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)?.hostedSlug ?? '', showId);
  expect(slug).not.toBe('');
  // Opened cold once published: personal, and nothing says it is not published.
  await dock.reload();
  await expect(dock.getByTestId('live-dock')).toBeVisible({ timeout: 60_000 });
  await expect(dock.getByTestId('dock-owner')).toHaveText('Personal');
  await expect(dock.getByTestId('dock-unpublished')).toHaveCount(0);

  // A Companion deck the production page answers. Either page takes a free panel by itself, so the
  // dock is away until the production page holds it.
  await dock.goto('about:blank');
  const deck = await pairPanel(op);
  await answerPanel(op);
  await op.getByTestId('panel-close').click();
  await dock.goto(`/app#/dock/${encodeURIComponent(showId)}`);
  await expect(dock.getByTestId('live-dock')).toBeVisible({ timeout: 60_000 });
  await deck.hello();
  // The deck lists the Desk folder's row first; the one cue is Hairline.
  expect((await deck.rows()).filter((r) => r.kind === 'cue').map((r) => r.id)).toEqual([cueId]);
  // With a folder as a scene the page draws the multiview in PROGRAM's place (obs-scene-operations
  // AC-5): Hairline's renderer there is the Desk card's stage.
  const program = op
    .getByTestId('mv-card')
    .filter({ has: op.getByTestId('mv-select').filter({ hasText: /^Desk$/ }) })
    .getByTestId('mv-stage');
  const plays = async () => Number(await program.getAttribute('data-plays'));

  await dock.getByTestId('dock-scene').filter({ hasText: 'Desk' }).getByTestId('dock-scene-head').click();
  const row = dock.locator(`[data-testid="dock-cue"][data-cue="${cueId}"]`);
  await expect(row).toBeVisible();
  // Making Desk a scene took Hairline on air (obs-scenes #2489): the dock's Out takes it off, its
  // first feedback painted within 100 ms of the input.
  await expect(row).toHaveAttribute('data-on', 'true', { timeout: 30_000 });
  await armFirstPaint(row, 'dock-out');
  await row.getByTestId('dock-out').click();
  expect(await firstPaintMs(dock), 'first painted feedback after the input').toBeLessThan(100);
  await expect(row).toHaveAttribute('data-on', 'false', { timeout: 15_000 });
  await expect(row).toHaveAttribute('data-state', 'idle');
  const off = await deck.state((s) => !(s.live as string[]).includes(cueId), 'Hairline off');

  /** Wait until the log is quiet after `from`, and hand back its rows. */
  const quiet = async (from: number, what: string) => {
    await expect.poll(async () => (await logRows(op, slug, from)).length, { timeout: 20_000, message: what }).toBeGreaterThan(0);
    let rows = await logRows(op, slug, from);
    for (;;) {
      await op.waitForTimeout(2_000);
      const again = await logRows(op, slug, from);
      if (again.length === rows.length) return rows;
      rows = again;
    }
  };
  const head = async () => (await logRows(op, slug)).at(-1)?.id ?? 0;

  // THE RACE: three Takes of one cue drawn while it was off - the production page's, then at once the
  // dock's and a Companion key's. The page's Take button is a toggle that reads TAKE OFF once the cue
  // is up, so it is pressed first, while its render still shows the cue off; the dock's button may
  // already be drawn disabled, and a forced click on it then presses nothing. However they land, none
  // is an Out, and the renderer plays each command once.
  let from = await head();
  let before = await plays();
  await op.getByTestId('cue-list').locator('.pd-cue').first().click();
  await expect(op.getByTestId('verb-take')).toContainText('TAKE');
  await expect(op.getByTestId('verb-take')).not.toContainText('OFF');
  await takeSettled(op); // the dock's Out turned it, and a held press is no part of the race
  await op.getByTestId('verb-take').click();
  await Promise.all([row.getByTestId('dock-take').click({ force: true }), deck.press('take-cue', cueId, off.ver as number)]);
  let rows = await quiet(from, 'the race wrote its commands');
  expect(rows.filter((r) => r.kind === 'stop'), 'no press of the race produced an Out').toEqual([]);
  const raced = new Set(rows.filter((r) => r.kind === 'play').map((r) => r.oid));
  expect(raced.size).toBeGreaterThan(0);
  expect(raced.has(null), 'every play carries its command id').toBe(false);
  await expect.poll(plays, { message: 'one entrance per command' }).toBe(before + raced.size);
  await expect(row).toHaveAttribute('data-on', 'true');
  await deck.state((s) => (s.live as string[]).includes(cueId), 'Hairline on air for Companion');

  // Off again, from the dock. The row reads off as soon as it is pressed, before the server has
  // written the Out, so the lost answer's window opens only once the Out's stop is in the log.
  from = await head();
  await row.getByTestId('dock-out').click();
  await expect(row).toHaveAttribute('data-on', 'false', { timeout: 15_000 });
  rows = await quiet(from, 'the dock\'s Out is in the log');
  expect(rows.filter((r) => r.kind === 'stop').length, 'the dock\'s Out wrote its stop').toBeGreaterThan(0);

  // A LOST ANSWER: the dock's Take commits and its answer never comes back. It is one command, and
  // the renderer plays it once, whatever the page sent again meanwhile; the dock ends on air.
  from = await head();
  before = await plays();
  let dropped = false;
  await dock.route(SEND, async (route) => {
    if (dropped || !carries(route, 'play')) return route.continue();
    dropped = true;
    await route.fetch();
    await route.abort().catch(() => {});
  });
  await row.getByTestId('dock-take').click();
  await expect(row).toHaveAttribute('data-on', 'true', { timeout: 30_000 });
  // The row reads on as soon as it is pressed, before the page has sent the command.
  await expect.poll(() => dropped, { message: 'the answer was dropped' }).toBe(true);
  rows = await quiet(from, 'the lost answer\'s Take is in the log');
  const lost = new Set(rows.filter((r) => r.kind === 'play').map((r) => r.oid));
  expect(lost.size, 'one press is one command id').toBe(1);
  expect(rows.filter((r) => r.kind === 'stop')).toEqual([]);
  await expect.poll(plays, { message: 'the renderer plays it once' }).toBe(before + 1);
  await expect(row).not.toHaveAttribute('data-state', 'unconfirmed', { timeout: 35_000 });
  await dock.unrouteAll({ behavior: 'ignoreErrors' });
  await dock.close();
  await deck.close();
});

/** A production of one Hairline cue in one OBS scene, Desk, made through the record's own writers and
 *  opened on `op`'s production page: its id, cue and scene. */
async function sceneProduction(op: Page, title: string): Promise<{ id: string; cue: string; desk: string }> {
  const made = await op.evaluate(async (title) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { useTemplateStore, flushPendingProject } = await __noacgImport('/src/store/templateStore.ts');
    const { useRouter } = await __noacgImport('/src/app/router.ts');
    const { show, error: notCreated } = m.createShowNamedChecked(title);
    if (notCreated) throw new Error(notCreated);
    const id = show.id;
    const { template, saved } = useTemplateStore.getState();
    const added = m.addGraphicToShow(id, template, { graphicId: saved.graphicId });
    if (added.error) throw new Error(added.error);
    const cue = m.loadShows().find((s) => s.id === id)!.cues![0].id;
    const desk = m.addFolderFromSelection(id, [cue], 'Desk');
    if (!desk.folderId) throw new Error(`folder not made: ${desk.error}`);
    m.setShowObsScenes(id, true);
    const marked = m.setFolderObsScene(id, desk.folderId, true);
    if (marked.error) throw new Error(marked.error);
    flushPendingProject();
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    useRouter.getState().navigate({ view: 'production', id });
    await new Promise((resolve) => setTimeout(resolve));
    return { id, cue, desk: desk.folderId };
  }, title);
  await expect(op.getByTestId('production-page')).toBeVisible();
  return made;
}

/** A production's hosted slug and output slug, as this page's library holds them. */
const slugsOf = (op: Page, id: string) =>
  op.evaluate(async (id) => {
    const s = (await __noacgImport('/src/model/shows.ts')).loadShows().find((x) => x.id === id);
    return { hosted: s?.hostedSlug ?? '', output: s?.outputSlug ?? '' };
  }, id);

/** Sign this browser profile out, and only it: the app's own Sign out, with Supabase's scope made
 *  local, since its default ends the account's session on every device and would sign the
 *  operator's own page out too. The page reloads onto the signed-out workspace, as from the menu. */
async function signOutHere(page: Page): Promise<void> {
  await page.goto('/app#/home');
  await expect(page.getByTestId('auth-state')).not.toHaveText('Not signed in', { timeout: 30_000 });
  const reloaded = page.waitForEvent('load');
  await page
    .evaluate(async () => {
      const sb = (await (await __noacgImport('/src/backend/supabase.ts')).getSupabase())!;
      const signOut = sb.auth.signOut.bind(sb.auth);
      sb.auth.signOut = (options) => signOut({ ...options, scope: 'local' });
      await (await __noacgImport('/src/backend/auth.ts')).signOut();
    })
    .catch(() => {}); // the reload can end the evaluation first
  await reloaded;
  await expect(page.getByTestId('auth-state')).toHaveText('Not signed in', { timeout: 30_000 });
}

/** A scene link in a browser of its own, signed out as in a studio, once it is on the topic. */
async function sceneLink(browser: Browser, output: string, scene: string): Promise<Page> {
  const air = await (await browser.newContext()).newPage();
  await air.goto(`/output?production=${encodeURIComponent(output)}&scene=${encodeURIComponent(scene)}`);
  await expect.poll(() => air.evaluate(() => (window as ReadyWindow).__noacgLive?.presence() ?? 'joining'), { timeout: 60_000 }).toBe('joined');
  await expect.poll(async () => (await readyOf(air))?.n, { timeout: 60_000 }).toBeGreaterThan(0);
  return air;
}

const obsEvent = (air: Page, type: string, detail: Record<string, unknown>) =>
  air.evaluate(([type, detail]) => window.dispatchEvent(new CustomEvent(type as string, { detail })), [type, detail] as const);

test('the permanent dock link opens this profile\'s pick per account, refuses a switch in R2\'s cases, switches sending nothing and handing Companion over, and names a pick revoked or unpublished (obs-scene-operations AC-9)', async ({ page, browser }) => {
  test.skip(!haveTeammateCreds, 'set E2E_TEAMMATE_EMAIL and E2E_TEAMMATE_PASSWORD: an account change and revoked team access need a second account');
  test.setTimeout(720_000);
  const op = page;
  await signIn(op);
  await op.keyboard.press('Escape');
  await clearPublishedShows(op);
  await bootstrapGraphic(op, { category: 'Lower thirds', name: 'Hairline' });
  const stamp = Date.now();
  // A and B published, each one Hairline cue in one scene, Desk; C only saved, never published.
  const titleA = `Dock A ${stamp}`;
  const titleB = `Dock B ${stamp}`;
  // Each publish takes its scene's graphic (the join), sent by the production page up to 20 s later:
  // wait for it on that page before leaving it, and before any log is counted.
  const publishJoined = async (title: string) => {
    const made = await sceneProduction(op, title);
    await publishProduction(op);
    await shutStatusPanel(op);
    const slugs = await slugsOf(op, made.id);
    expect(slugs.hosted && slugs.output, `${title} is published`).toBeTruthy();
    await expect.poll(async () => (await logRows(op, slugs.hosted)).length, { timeout: 90_000, message: `${title}'s join` }).toBeGreaterThan(0);
    return { ...made, slugs };
  };
  const a = await publishJoined(titleA);
  const b = await publishJoined(titleB);
  const c = await op.evaluate(async (title) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { show, error } = m.createShowNamedChecked(title);
    if (error) throw new Error(error);
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
    return show.id;
  }, `Dock C ${stamp}`);
  const slugA = a.slugs;
  const slugB = b.slugs;
  // B is a team's: a team made here, which the second account joins later by its code.
  const team = await op.evaluate(async (name) => {
    const { createTeam } = await __noacgImport('/src/backend/teams.ts');
    const made = await createTeam(name, 'Dock Owner');
    if (!made.team) throw new Error(made.error ?? 'no team');
    return { id: made.team.id, code: made.team.joinCode };
  }, `E2E team dock ${stamp}`);
  const teamName = `E2E team dock ${stamp}`;
  try {
    await op.evaluate(async ({ id, team }) => {
      const tp = await __noacgImport('/src/backend/teamProductions.ts');
      await tp.refreshTeams();
      const show = (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id);
      const moved = await tp.moveProductionToTeam(show!, team);
      if (moved.error) throw new Error(moved.error);
    }, { id: b.id, team: team.id });

    // A and C are in the account before another browser asks for them. A production is published a few
    // seconds before its own record is saved there, and until then the dock cannot open it.
    await expect
      .poll(
        () =>
          op.evaluate(async (ids) => {
            const sb = (await (await __noacgImport('/src/backend/supabase.ts')).getSupabase())!;
            const { count, error } = await sb.from('documents').select('id', { count: 'exact', head: true }).eq('kind', 'show').eq('deleted', false).in('id', ids);
            return error ? error.message : count;
          }, [a.id, c]),
        { timeout: 30_000, message: 'both personal productions are saved in the account' },
      )
      .toBe(2);

    // THE OBS PROFILE: a browser of its own, 300 px wide. Its Realtime sockets are routed so a cut
    // closes them.
    const obs = await browser.newContext({ viewport: { width: 300, height: 800 } });
    const sockets: WebSocketRoute[] = [];
    let cut = false;
    await obs.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
      if (cut) {
        void ws.close();
        return;
      }
      sockets.push(ws);
      ws.connectToServer();
    });
    let dock = await obs.newPage();
    // Signed out: the sign-in prompt in place of the dock, nothing else.
    await dock.goto('/app#/dock');
    await expect(dock.getByTestId('dock-home').getByTestId('signin-prompt')).toBeVisible({ timeout: 30_000 });
    await expect(dock.getByTestId('live-dock')).toHaveCount(0);

    // Signed in with no pick: the account's published productions, own and team, and the line saying
    // why C is not there.
    const home = await obs.newPage();
    await home.setViewportSize({ width: 1280, height: 800 });
    await signIn(home);
    await dock.goto('/app#/dock');
    await dock.reload();
    // Read from `dock` at each call: the profile restart below replaces the page.
    const choice = (id: string) => dock.getByTestId('dock-home-list').locator(`[data-testid="dock-home-choice"][data-id="${id}"]`);
    await expect(choice(a.id)).toContainText(titleA, { timeout: 30_000 });
    await expect(choice(a.id)).toContainText('Personal');
    await expect(choice(b.id)).toContainText(teamName);
    await expect(choice(c)).toHaveCount(0);
    await expect(dock.getByTestId('dock-home-why')).toHaveText(/^Only published productions are listed/);
    await choice(a.id).click();
    await expect(dock.getByTestId('dock-title')).toHaveText(titleA, { timeout: 60_000 });

    // A PROFILE RESTART: every page of the profile closed, then the dock opened again. The pick
    // opens at once, with no list.
    await dock.close();
    await home.close();
    dock = await obs.newPage();
    await dock.goto('/app#/dock');
    await expect(dock.getByTestId('dock-title')).toHaveText(titleA, { timeout: 60_000 });
    await expect(dock.getByTestId('dock-home-list')).toHaveCount(0);
    // No link of A is loaded anywhere: the dock says so, and nothing about OBS.
    await expect(dock.getByTestId('dock-no-links')).toHaveText('No links reporting for this production', { timeout: 45_000 });
    await expect(dock.getByTestId('dock-obs-unknown')).toHaveCount(0);

    const switchRow = dock.getByTestId('dock-switch');
    /** Press Switch production from closed: the step it lands on. */
    const trySwitch = async () => {
      // Twice when a refusal on show was over: that press asks again rather than closing.
      for (let i = 0; i < 3 && (await switchRow.getAttribute('data-step')) !== 'closed'; i++) await switchRow.getByTestId('dock-switch-open').click();
      await switchRow.getByTestId('dock-switch-open').click();
      return switchRow.getAttribute('data-step');
    };
    /** The same, with the refusal's words, for a wait on a switch being allowed. */
    const switchOutcome = async () => {
      const step = await trySwitch();
      return step === 'refused' ? `refused: ${await switchRow.getByTestId('dock-switch-refused').innerText()}` : step;
    };

    // A PENDING SEND: the dock's own Out on A's Desk cue, its send held. A switch is refused.
    await dock.getByTestId('dock-scene').filter({ hasText: 'Desk' }).getByTestId('dock-scene-head').click();
    const row = dock.locator(`[data-testid="dock-cue"][data-cue="${a.cue}"]`);
    await expect(row).toHaveAttribute('data-on', 'true', { timeout: 30_000 });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await dock.route(SEND, async (route) => {
      await held;
      await route.continue().catch(() => {});
    });
    await row.getByTestId('dock-out').click();
    await expect(row).toHaveAttribute('data-state', 'sending');
    expect(await trySwitch()).toBe('refused');
    await expect(switchRow.getByTestId('dock-switch-refused')).toContainText('still being sent or is not confirmed');
    release();
    await dock.unrouteAll({ behavior: 'ignoreErrors' });
    await expect(row).toHaveAttribute('data-on', 'false', { timeout: 30_000 });
    await expect(row).not.toHaveAttribute('data-state', /sending|unconfirmed/, { timeout: 35_000 });
    // Back on air, from the dock: one graphic stays on in A.
    await row.getByTestId('dock-take').click();
    await expect(row).toHaveAttribute('data-on', 'true', { timeout: 30_000 });
    await expect(row).toHaveAttribute('data-state', 'idle', { timeout: 35_000 });

    // LOST PRESENCE: the profile's network and sockets cut. A switch is refused: air and the links
    // cannot be read. Back online, it is allowed again once both are.
    cut = true;
    await obs.setOffline(true);
    for (const ws of sockets.splice(0)) await ws.close();
    expect(await trySwitch()).toBe('refused');
    // Asked again until it settles: the reason can change between the press and the look.
    await expect.poll(switchOutcome, { timeout: 30_000, intervals: [1_000] }).toMatch(/^refused: .*(has not been read|cannot be heard)/);
    cut = false;
    await obs.setOffline(false);
    await expect.poll(switchOutcome, { timeout: 90_000, intervals: [2_000], message: 'allowed once air and Presence are back' }).toBe('list');

    // A SCENE LINK at an unknown position, then on Program: each refuses; hidden, it does not.
    const desk = await sceneLink(browser, slugA.output, a.desk);
    await expect(dock.getByTestId('dock-no-links')).toHaveCount(0, { timeout: 45_000 });
    await expect.poll(trySwitch, { timeout: 45_000, intervals: [1_000] }).toBe('refused');
    await expect(switchRow.getByTestId('dock-switch-refused')).toContainText('Desk reports no OBS position');
    await obsEvent(desk, 'obsSourceVisibleChanged', { visible: true });
    await obsEvent(desk, 'obsSourceActiveChanged', { active: true });
    await expect(dock.locator(`[data-scene="${a.desk}"]`)).toHaveAttribute('data-mark', 'program', { timeout: 45_000 });
    expect(await trySwitch()).toBe('refused');
    await expect(switchRow.getByTestId('dock-switch-refused')).toContainText('Desk is on Program in OBS.');
    await obsEvent(desk, 'obsSourceActiveChanged', { active: false });
    await obsEvent(desk, 'obsSourceVisibleChanged', { visible: false });
    await expect(dock.locator(`[data-scene="${a.desk}"]`)).toHaveAttribute('data-mark', 'none', { timeout: 45_000 });
    await expect.poll(switchOutcome, { timeout: 45_000, intervals: [1_000] }).toBe('list');

    // A COMPANION DECK paired on A's production page, which answers it; the dock takes it with Use here.
    // Last before the switch, so no cut above outlives the dock's lease.
    await op.goto(`/app#/production/${a.id}`);
    await expect(op.getByTestId('production-page')).toBeVisible({ timeout: 60_000 });
    await shutStatusPanel(op);
    const deck = await pairPanel(op);
    await answerPanel(op);
    await op.getByTestId('panel-close').click();
    await deck.hello();
    const onPage = await deck.state((s) => s.where === 'production', 'the production page answering');
    await dock.getByTestId('panel-header-use-here').click({ timeout: 30_000 });
    await expect(dock.getByTestId('panel-header-status')).toHaveText('Companion connected', { timeout: 15_000 });
    await deck.hello();
    const onDock = await deck.state((s) => s.page !== onPage.page, 'the dock answering');

    // THE SWITCH to B: one question naming both and what stays on in A. Nothing is sent to either
    // production; A's page ends and its lease release is answered before B's page asks for anything.
    const headA = (await logRows(op, slugA.hosted)).at(-1)?.id ?? 0;
    const headB = (await logRows(op, slugB.hosted)).at(-1)?.id ?? 0;
    await switchRow.locator(`[data-testid="dock-switch-choice"][data-id="${b.id}"]`).click();
    await expect(switchRow.getByTestId('dock-switch-question')).toHaveText(`Leave ${titleA} and open ${titleB}? 1 graphic stays on in it. Nothing is sent to either.`);
    const sends: string[] = [];
    let released = 0;
    let bAsked = 0;
    dock.on('request', (r) => {
      const body = r.postData() ?? '';
      if (/\/rpc\/(control_send|panel_press|control_live_cue_set)/.test(r.url())) sends.push(r.url());
      if (!bAsked && (r.url().includes(slugB.hosted) || body.includes(slugB.hosted) || body.includes(b.id) || r.url().includes(b.id))) bAsked = Date.now();
    });
    // Answered means its response came back: what the dock waits for (panelReleasesSettled).
    dock.on('response', (r) => {
      if (r.url().includes('/rpc/panel_release') && (r.request().postData() ?? '').includes(slugA.hosted)) released = Date.now();
    });
    await switchRow.getByTestId('dock-switch-confirm').click();
    await expect(dock.getByTestId('dock-title')).toHaveText(titleB, { timeout: 60_000 });
    await expect(dock.getByTestId('dock-owner')).toHaveText(teamName, { timeout: 30_000 });
    expect(released, 'A\'s lease release was answered').toBeGreaterThan(0);
    expect(bAsked, 'B\'s page asked the server').toBeGreaterThan(0);
    expect(released, 'A\'s lease let go before B\'s page started').toBeLessThanOrEqual(bAsked);
    // Companion is handed back: the production page of A takes the free panel by itself and runs its keys.
    await expect(op.getByTestId('panel-header-status')).toHaveText('Companion connected', { timeout: 45_000 });
    await deck.hello();
    const back = await deck.state((s) => s.page !== onDock.page, 'the production page answering again');
    expect((await deck.press('select-cue', a.cue, back.ver as number)).outcome).toBe('ran');
    // Both logs, read after the switch has settled: no command to either production.
    await dock.waitForTimeout(5_000);
    expect(await logRows(op, slugA.hosted, headA), 'no command to A').toEqual([]);
    expect(await logRows(op, slugB.hosted, headB), 'no command to B').toEqual([]);
    expect(sends, 'the dock sent nothing').toEqual([]);
    await desk.context().close();
    await deck.close();

    // AN ACCOUNT CHANGE: the second account on the same profile, a member of B's team. A's pick opens
    // nothing for it: its own list, which holds B and not A.
    const accounts = await obs.newPage();
    await accounts.setViewportSize({ width: 1280, height: 800 });
    await signOutHere(accounts);
    await dock.goto('/app#/dock');
    await dock.reload();
    await expect(dock.getByTestId('dock-home').getByTestId('signin-prompt')).toBeVisible({ timeout: 30_000 });
    await signInAs(accounts, E2E_TEAMMATE_EMAIL, E2E_TEAMMATE_PASSWORD);
    const mateId = await accounts.evaluate(async (code) => {
      const { joinTeamByCode } = await __noacgImport('/src/backend/teams.ts');
      const joined = await joinTeamByCode(code, 'Dock Mate');
      if (joined.error) throw new Error(joined.error);
      const sb = await (await __noacgImport('/src/backend/supabase.ts')).getSupabase();
      return (await sb!.auth.getUser()).data.user!.id;
    }, team.code);
    await dock.goto('/app#/dock');
    await dock.reload();
    // Signing in reloads every tab of the profile onto the account's library, so the dock may reload
    // once more: the rows are polled. A's and B's rows as "<id> <name><owner>", or the dock's whole
    // text when it lists neither, so a miss says what the dock showed.
    const rowsShown = async () => {
      const rows = await dock
        .locator('[data-testid="dock-home-choice"]')
        .evaluateAll((els) => els.map((e) => `${e.getAttribute('data-id')} ${e.textContent}`))
        .catch(() => [] as string[]);
      const ours = rows.filter((r) => r.startsWith(`${a.id} `) || r.startsWith(`${b.id} `));
      return ours.length ? ours : [await dock.locator('body').innerText().catch(() => 'reloading')];
    };
    await expect.poll(rowsShown, { timeout: 45_000, message: 'the teammate\'s list holds B in its team, and not A' }).toEqual([`${b.id} ${titleB}${teamName}`]);
    await expect(dock.getByTestId('live-dock')).toHaveCount(0);
    await choice(b.id).click();
    await expect(dock.getByTestId('dock-title')).toHaveText(titleB, { timeout: 60_000 });

    // REVOKED ACCESS while the dock is open on B: the owner removes the second account from the team.
    // With no reload, once the dock's team fetch drops B, its pick is named as lost and the list is
    // shown, never "Production not found"; nothing is sent.
    await op.evaluate(async ({ team, mate }) => {
      const { leaveTeam } = await __noacgImport('/src/backend/teams.ts');
      const left = await leaveTeam(team, mate);
      if (left.error) throw new Error(left.error);
    }, { team: team.id, mate: mateId });
    await expect(dock.getByTestId('dock-home-gone')).toHaveAttribute('data-why', 'revoked', { timeout: 90_000 });
    await expect(dock.getByTestId('production-missing')).toHaveCount(0);
    await expect(dock.getByTestId('dock-home-gone')).toHaveText(`${titleB} is no longer shared with you: you are not in its team.`);
    await expect(dock.getByTestId('live-dock')).toHaveCount(0);
    expect(sends, 'the dock sent nothing').toEqual([]);

    // Back to the first account: its own pick, B, kept through the other account's use of the profile.
    await signOutHere(accounts);
    await signIn(accounts);
    await dock.goto('/app#/dock');
    await dock.reload();
    await expect(dock.getByTestId('dock-title')).toHaveText(titleB, { timeout: 60_000 });

    // AN UNPUBLISH of the pick: named as such, the list shown with A, and nothing sent.
    await op.evaluate(async (id) => (await __noacgImport('/src/control/hostedControl.ts')).unpublishControlShow(id), b.id);
    // While open, it stays open: the switch row's fresh list (without B) closes nothing. A pick is
    // resolved when the dock opens and at a switch only.
    const fresh = dock.waitForResponse((r) => r.url().includes('/rest/v1/control_shows') && r.url().includes('team_id') && !r.url().includes('id=eq.'), { timeout: 60_000 });
    await expect.poll(switchOutcome, { timeout: 45_000, intervals: [1_000] }).toBe('list');
    expect(((await (await fresh).json()) as { id: string }[]).map((r) => r.id), 'the fresh list has no B').not.toContain(b.id);
    await expect(switchRow.locator(`[data-testid="dock-switch-choice"][data-id="${a.id}"]`)).toBeVisible({ timeout: 30_000 });
    // The fresh list has been drawn by now; a page closed by it would be gone within this beat.
    await dock.waitForTimeout(2_000);
    await expect(dock.getByTestId('dock-title')).toHaveText(titleB);
    await expect(dock.getByTestId('dock-home-gone')).toHaveCount(0);
    await dock.reload();
    await expect(dock.getByTestId('dock-home-gone')).toHaveAttribute('data-why', 'unpublished', { timeout: 45_000 });
    await expect(dock.getByTestId('dock-home-gone')).toHaveText(`${titleB} is not published.`);
    await expect(choice(a.id)).toBeVisible();
    await expect(choice(b.id)).toHaveCount(0);
    expect(sends, 'the dock sent nothing').toEqual([]);
    await obs.close();
  } finally {
    await op.evaluate(async (id) => (await __noacgImport('/src/backend/teams.ts')).deleteTeam(id), team.id).catch(() => {});
    await clearPublishedShows(op).catch(() => {});
  }
});
