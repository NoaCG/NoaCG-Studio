// A TIMING INSTRUMENT, not a suite spec: it runs only through playwright.instrument.config.ts.
//
//   npx playwright test --config=playwright.instrument.config.ts e2e/instruments/boot-press.ts
//
// ── WHAT A PRESS MADE WHILE THE PAGE BOOTS PAYS ON ITS OWN MONITOR (#3140) ─────────────────────
//
// From the resolve's answer until the follow has caught up, a reloaded production page holds its
// own fast road (control/commandRoads.ts `holdFastRoad`): a press goes on the durable road, and once
// its row has landed the boot reads the rows after the resolve into the page, its own last. Before,
// the press moved this page's PROGRAM monitor as it left. So what the hold adds is the time from the
// press's send leaving to the monitor playing it: `extra` below. `settled` is the same Take after the
// boot, on the fast road as before, for comparison. `air` is when the real /output page (what OBS
// loads) played the same press, on the same machine's clock: the monitor against air.
//
// The boot is kept open by holding the action log's history read (the one read with no `after`),
// which the follow waits for; nothing on the press's own road is held. For the wire a studio sees,
// dispatch hosted-latency.yml with `spec` set to e2e/instruments/boot-press.ts. Readings are
// printed: median (the lower one for an even count), p95 and the slowest.

import { test, expect, type Page } from '@playwright/test';
import { haveCreds, readyOf, SUPABASE_URL } from '../configured/_helpers';
import { ANON_KEY, productionIdOf, publishTwoCues, shutStatusPanel } from '../configured/_panel';

test.skip(!haveCreds || !SUPABASE_URL || !ANON_KEY, 'E2E_EMAIL / E2E_PASSWORD and the Supabase pair unset - configured-mode spec');

/** Stamps, on the page's one clock: each Take click, each send leaving and answering, and each
 *  entrance PROGRAM plays. */
function stampPresses() {
  if (window.top !== window) return;
  const w = window as unknown as { __boot: { at: number; kind: string }[] };
  w.__boot = [];
  const put = (kind: string) => w.__boot.push({ at: Date.now(), kind });
  document.addEventListener('click', (e) => {
    if ((e.target as Element | null)?.closest?.('[data-testid="verb-take"]')) put('click');
  }, true);
  const fetchNative = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!/rpc\/control_send/.test(url)) return fetchNative(input, init);
    put('send');
    const p = fetchNative(input, init);
    void p.then(() => put('sent'), () => put('sent'));
    return p;
  };
  const watch = () => {
    new MutationObserver(() => {
      const stage = document.querySelector('[data-testid="program-stage"]');
      const plays = stage?.getAttribute('data-plays') ?? null;
      if (plays !== (watch as unknown as { last?: string | null }).last) {
        (watch as unknown as { last?: string | null }).last = plays;
        put('played');
      }
    }).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['data-plays'] });
  };
  if (document.body) watch();
  else document.addEventListener('DOMContentLoaded', watch);
}

type Stamp = { at: number; kind: string };
const stampsOf = (p: Page) => p.evaluate(() => (window as unknown as { __boot?: Stamp[] }).__boot?.splice(0) ?? []);
const heldNow = (p: Page, showId: string) =>
  p.evaluate(async (id) => (await __noacgImport('/src/control/commandRoads.ts')).fastRoadHeld(id), showId);

function stats(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  return { n: s.length, p50: s[Math.floor((s.length - 1) / 2)], p95: s[Math.max(0, Math.ceil(0.95 * s.length) - 1)], max: s[s.length - 1], all: xs };
}

/** On the output: each entrance it plays, stamped. */
function stampAir() {
  if (window.top !== window) return;
  const w = window as unknown as { __air: number[] };
  w.__air = [];
  let plays: string | null = null;
  const watch = () =>
    new MutationObserver(() => {
      const now = document.body.getAttribute('data-plays');
      if (now === plays) return;
      plays = now;
      w.__air.push(Date.now());
    }).observe(document.body, { attributes: true, attributeFilter: ['data-plays'] });
  if (document.body) watch();
  else document.addEventListener('DOMContentLoaded', watch);
}

test('a Take pressed while the production page boots: what the hold adds before its monitor plays it', async ({ page, browser }) => {
  const ROUNDS = Number(process.env.BOOT_PRESS_ROUNDS ?? 12);
  test.setTimeout(150_000 + ROUNDS * 40_000);
  await page.addInitScript(stampPresses);
  await publishTwoCues(page, `Boot Press ${Date.now()}`);
  const showId = await productionIdOf(page);
  await shutStatusPanel(page);
  const outputSlug = await page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find((x) => x.id === id)?.outputSlug ?? null;
  }, showId);
  expect(outputSlug, 'publishing must mint an output slug').toBeTruthy();
  const outCtx = await browser.newContext();
  const air = await outCtx.newPage();
  await air.addInitScript(stampAir);
  await air.goto(`/output?production=${encodeURIComponent(outputSlug!)}`);
  await expect.poll(async () => { const r = await readyOf(air); return r ? r.n === r.of : false; }, { timeout: 60_000 }).toBe(true);
  const airStamps = () => air.evaluate(() => (window as unknown as { __air?: number[] }).__air?.splice(0) ?? []);
  // The page's own wire booted at the publish: settled once its follow caught up.
  await expect.poll(() => heldNow(page, showId), { timeout: 30_000 }).toBe(false);
  const stage = page.getByTestId('program-stage');
  const anna = page.getByTestId('select-cue').filter({ hasText: 'Anna' }).first();

  /** One Take: its click, send and the entrance it plays here. */
  const take = async () => {
    await stampsOf(page);
    await airStamps();
    const plays = Number(await stage.getAttribute('data-plays'));
    await anna.click();
    await page.getByTestId('verb-take').click();
    await expect(stage).toHaveAttribute('data-plays', String(plays + 1), { timeout: 20_000 });
    // The send's answer can come after the monitor played (the fast road plays first).
    await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __boot?: Stamp[] }).__boot?.some((x) => x.kind === 'sent') ?? false)), { timeout: 20_000 }).toBe(true);
    let onAir: number[] = [];
    await expect.poll(async () => (onAir = [...onAir, ...(await airStamps())]).length, { timeout: 20_000 }).toBeGreaterThan(0);
    const s = await stampsOf(page);
    const click = s.find((x) => x.kind === 'click');
    const send = s.find((x) => x.kind === 'send' && x.at >= (click?.at ?? 0));
    const sent = s.find((x) => x.kind === 'sent' && x.at >= (send?.at ?? 0));
    const played = s.find((x) => x.kind === 'played' && x.at >= (click?.at ?? 0));
    return click && send && sent && played ? { click: click.at, send: send.at, sent: sent.at, played: played.at, air: onAir[0] } : null;
  };
  const out = async () => {
    await page.getByTestId('verb-out').click();
    await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air', { timeout: 20_000 });
    await page.waitForTimeout(800);
  };

  const settled = { pressToMonitor: [] as number[], sendToMonitor: [] as number[], pressToAir: [] as number[] };
  const boot = { pressToMonitor: [] as number[], extra: [] as number[], sendRpc: [] as number[], pressToAir: [] as number[], monitorAfterAir: [] as number[] };
  for (let round = 0; round < ROUNDS; round++) {
    // ── SETTLED: the fast road, as before. ──
    expect(await heldNow(page, showId), 'settled: nothing holds the fast road').toBe(false);
    const fast = await take();
    if (fast) {
      settled.pressToMonitor.push(fast.played - fast.click);
      settled.sendToMonitor.push(fast.played - fast.send);
      settled.pressToAir.push(fast.air - fast.click);
    } else console.log(`round ${round}: a settled stamp is missing`);
    await out();

    // ── DURING THE BOOT: reloaded, the history read held so the follow has not caught up. ──
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let holding = 0;
    await page.route(/\/rest\/v1\/rpc\/control_log_read(\?|$)/, async (route) => {
      const body = route.request().postDataJSON() as { p_after?: number | null; p_graphic?: string | null } | null;
      if (body && body.p_after === null && !body.p_graphic) {
        holding += 1;
        await released;
      }
      await route.continue().catch(() => {});
    });
    await page.reload();
    await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => holding, { timeout: 30_000, message: 'the history read is held' }).toBeGreaterThan(0);
    await shutStatusPanel(page);
    await expect.poll(() => heldNow(page, showId), { timeout: 10_000, message: 'the boot holds the fast road' }).toBe(true);
    const held = await take();
    if (held) {
      boot.pressToMonitor.push(held.played - held.click);
      boot.extra.push(held.played - held.send);
      boot.sendRpc.push(held.sent - held.send);
      boot.pressToAir.push(held.air - held.click);
      boot.monitorAfterAir.push(held.played - held.air);
    } else console.log(`round ${round}: a stamp is missing`);
    release();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await expect.poll(() => heldNow(page, showId), { timeout: 30_000, message: 'caught up, the hold is gone' }).toBe(false);
    // One entrance: the follow's replay of the press played nothing again.
    await page.waitForTimeout(1_000);
    await out();
  }
  const report = {
    settled: { pressToMonitor: stats(settled.pressToMonitor), sendToMonitor: stats(settled.sendToMonitor), pressToAir: stats(settled.pressToAir) },
    boot: {
      pressToMonitor: stats(boot.pressToMonitor),
      extra: stats(boot.extra),
      sendRpc: stats(boot.sendRpc),
      pressToAir: stats(boot.pressToAir),
      monitorAfterAir: stats(boot.monitorAfterAir),
    },
  };
  console.log(`BOOT PRESS (ms)\n${JSON.stringify(report, null, 2)}`);
  await test.info().attach('boot-press.json', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
  await outCtx.close();
});
