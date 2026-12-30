import { test, expect, type Locator, type Page } from '@playwright/test';
import { fakeBridge, seedSettings } from '../../_fakeBridge';
import { buildFixture, cleanUp } from './_fixture';
import { BUILD, FIXTURE, SAMPLES, summary, switchBuild, writeResult } from './_measure';

// HOW FAST THE PRODUCTION PAGE ANSWERS A CLICK (docs/PLAYOUT_DASHBOARD.md §1b: under 40 ms, from the
// release of the button to the next picture). Each press is a real mouse click, read from the
// browser's own Event Timing: `whole` is what a person waits (the browser rounds it to 8 ms),
// `click` the page's own work inside the press. Judge it on the production build, with nothing else
// running on the machine, and compare two builds on the same machine:
//
//   MEASURE_BUILD=prod MEASURE_DIST=<build with VITE_MEASURE_HOOKS=1> MEASURE_CPU=1|4 MEASURE_SAMPLES=12 \
//     npx playwright test --config=e2e/configured/measure/measure.config.ts clicks --trace off
//
// MEASURE_FIXTURE=large is the big production; MEASURE_CPU=4 a processor at a quarter of the speed.

test.skip(!process.env.E2E_EMAIL, 'configured measurement: needs the local stack and its account');

const CPU = Number(process.env.MEASURE_CPU ?? 1);
const PRESSES = Math.min(SAMPLES, 12);

interface Timing { name: string; dur: number; proc: number }

const TIMINGS = () => {
  if (window.top !== window) return;
  const w = window as unknown as { __clicks: Timing[] };
  w.__clicks = [];
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as (PerformanceEventTiming & { interactionId?: number })[]) {
      if (e.interactionId) w.__clicks.push({ name: e.name, dur: e.duration, proc: e.processingEnd - e.processingStart });
    }
  }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
};

/** One mouse click, and what the browser measured of it, read once its picture is drawn. A press the
 *  browser answers within one frame has no entry (`durationThreshold`), and only then is it 0. */
async function press(page: Page, button: Locator): Promise<{ whole: number; click: number }> {
  await expect(button).toBeEnabled();
  await button.hover();
  await page.waitForTimeout(150);
  await page.evaluate(() => { (window as unknown as { __clicks: Timing[] }).__clicks.length = 0; });
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
  // Two frames after the release, however long the page took, then the time to deliver the entry.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 300)))));
  const seen = await page.evaluate(() => (window as unknown as { __clicks: Timing[] }).__clicks);
  return { whole: Math.max(0, ...seen.map((e) => e.dur)), click: seen.find((e) => e.name === 'click')?.proc ?? 0 };
}

function report(name: string, presses: { whole: number; click: number }[]) {
  const whole = summary(presses.map((p) => p.whole)), click = summary(presses.map((p) => p.click));
  console.log(`${name.padEnd(32)} whole ${whole.p50}/${whole.max} ms, click ${click.p50?.toFixed(0)}/${click.max?.toFixed(0)} ms (middle/longest of ${whole.n})`);
  return { name, whole, click };
}

test.afterEach(async ({ page }) => {
  await switchBuild(page, 'dev', async () => { await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 }); }).catch(() => {});
  await cleanUp(page);
});

test('clicks', async ({ page }) => {
  await page.addInitScript(TIMINGS);
  await fakeBridge(page);
  await seedSettings(page);
  await buildFixture(page, FIXTURE);
  await switchBuild(page, 'prod', async () => {
    await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  });
  await page.waitForTimeout(3_000);
  const production = page.url();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });

  const cue = (label: string) => page.locator('.pd-cue').filter({ has: page.locator('.pd-cue-label > strong', { hasText: new RegExp(`^${label}$`) }) }).getByTestId('select-cue');
  const openPanel = async (open: boolean) => {
    if (await page.getByTestId('production-status-panel').isVisible() !== open) await page.getByTestId('production-status').click();
  };
  // Publish changes needs something to publish, and waits for the last one to finish.
  const typed = async (i: number) => {
    const button = page.getByTestId('production-publish-changes');
    await expect(button).toHaveCount(0, { timeout: 60_000 });
    const box = page.locator('.pd-editor input[type=text]').first();
    await box.fill(`Name ${i}`);
    await box.blur();
    await expect(button).toBeEnabled({ timeout: 30_000 });
    await page.waitForTimeout(2_000);
  };
  const moves: Record<string, { before?: () => Promise<void>; each?: (i: number) => Promise<void>; at: (i: number) => Locator }> = {
    'pick a cue': { at: (i) => cue(`LP2 G0${3 + (i % 4)}`) },
    'Take and Take off': { before: async () => { await cue('LP2 Score').click(); }, at: () => page.getByTestId('verb-take') },
    'open and close the status panel': { at: () => page.getByTestId('production-status') },
    'a switch in the panel': { before: () => openPanel(true), at: () => page.getByTestId('obs-scenes-switch') },
    'Publish changes': { before: async () => { await openPanel(false); await cue('LP2 G03').click(); }, each: typed, at: () => page.getByTestId('production-publish-changes') },
  };
  const rows = [];
  for (const [name, { before, each, at }] of Object.entries(moves)) {
    await before?.();
    await page.waitForTimeout(700);
    // Take is a toggle, so each press is counted under what its button said. The first press of each
    // warms the code up and is not counted.
    const all: Record<string, { whole: number; click: number }[]> = {};
    const toggles = name.startsWith('Take');
    for (let i = 0; i < (PRESSES + 1) * (toggles ? 2 : 1); i++) {
      await each?.(i);
      const button = at(i);
      const as = !toggles ? name : /OFF/i.test(await button.innerText()) ? 'Take off' : 'Take';
      (all[as] ??= []).push(await press(page, button));
      await page.waitForTimeout(700);
    }
    for (const [as, presses] of Object.entries(all)) rows.push(report(as, presses.slice(1)));
  }
  await openPanel(false);

  // The Home card on a page opened on the wizard, which builds the whole of Home (one press a load).
  const home = [];
  for (let i = 0; i < 4; i++) {
    await page.goto('/app#/new');
    await page.reload();
    await page.getByTestId('wz-continue').waitFor();
    await page.waitForTimeout(2_500 * Math.min(CPU, 3));
    home.push(await press(page, page.getByTestId('wz-continue')));
    await expect(page.getByTestId('home-page')).toBeVisible();
  }
  rows.push(report('Home card', home));
  await page.goto(production);
  console.log(writeResult(`clicks-${FIXTURE}-${BUILD}-cpu${CPU}`, rows));
});
