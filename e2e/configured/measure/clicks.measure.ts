import { test, expect, type Locator, type Page } from '@playwright/test';
import { fakeBridge, seedSettings } from '../../_fakeBridge';
import { buildFixture, cleanUp } from './_fixture';
import { BUILD, FIXTURE, SAMPLES, summary, switchBuild, writeResult } from './_measure';

// HOW FAST THE PRODUCTION PAGE ANSWERS A CLICK (docs/PLAYOUT_DASHBOARD.md §1b: under 40 ms, from the
// release of the button to the next picture). Each press is a real one, read from the browser's own
// Event Timing. Only the release counts (pointerup and click; for a key, its press): `whole` is what a
// person waits (the browser rounds it to 8 ms), split into `wait` (the page was busy with earlier
// work), `work` (the page's own) and `draw` (the picture). A press the browser answers within one
// frame has no entry: it is counted as `quick`, never as a number. Every press is checked to have done
// what it says, and the result file keeps every press. Judge it on the production build, with nothing
// else running on the machine, and compare two builds on the same machine:
//
//   MEASURE_BUILD=prod MEASURE_DIST=<build with VITE_MEASURE_HOOKS=1> MEASURE_CPU=1|4 MEASURE_SAMPLES=20 \
//     npx playwright test --config=e2e/configured/measure/measure.config.ts clicks --trace off
//
// MEASURE_FIXTURE=large is the big production; MEASURE_CPU=4 a processor at a quarter of the speed;
// MEASURE_CUES=100 adds cues to the production until it has that many.

test.skip(!process.env.E2E_EMAIL, 'configured measurement: needs the local stack and its account');

const CPU = Number(process.env.MEASURE_CPU ?? 1);
/** Presses of each. Twenty by default: fifty of every row is most of an hour at a quarter of the speed. */
const PRESSES = process.env.MEASURE_SAMPLES ? SAMPLES : 20;
const CUES = Number(process.env.MEASURE_CUES ?? 0);
const FRAME = 16;

interface Timing { name: string; id: number; start: number; from: number; to: number; dur: number }
/** One press. `whole` is null when it was answered within one frame. */
interface Press { whole: number | null; wait: number | null; work: number | null; draw: number | null }

const TIMINGS = () => {
  if (window.top !== window) return;
  const w = window as unknown as { __clicks: Timing[] };
  w.__clicks = [];
  new PerformanceObserver((list) => {
    for (const e of list.getEntries() as (PerformanceEventTiming & { interactionId?: number })[]) {
      if (e.interactionId) w.__clicks.push({ name: e.name, id: e.interactionId, start: e.startTime, from: e.processingStart, to: e.processingEnd, dur: e.duration });
    }
  }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
};

/** What the browser measured of the one press `act` makes, read once its picture is drawn. Nothing asks
 *  the page anything between the last press and this one: an answer comes only once the page is idle,
 *  and the wait this measures would be over. */
async function timed(page: Page, act: () => Promise<unknown>, names: string[]): Promise<Press> {
  const at = Date.now();
  const acted = act();
  await page.waitForTimeout(100);
  await acted;
  // Two frames after it, however long the page took, then the time to deliver the entry.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 300)))));
  // The two clocks agree to a few milliseconds; the press before this one is at least 60 ms older.
  const seen = await page.evaluate(({ from, names }) => {
    const w = window as unknown as { __clicks: Timing[] };
    return w.__clicks.splice(0).filter((e) => names.includes(e.name) && performance.timeOrigin + e.start >= from);
  }, { from: at - 20, names });
  if (!seen.length) return { whole: null, wait: null, work: null, draw: null };
  if (new Set(seen.map((e) => e.id)).size > 1) throw new Error(`one press, several interactions: ${JSON.stringify(seen)}`);
  const start = Math.min(...seen.map((e) => e.start)), from = Math.min(...seen.map((e) => e.from)), to = Math.max(...seen.map((e) => e.to));
  const whole = Math.max(...seen.map((e) => e.start + e.dur)) - start;
  return { whole, wait: from - start, work: to - from, draw: Math.max(0, whole - (to - start)) };
}

const middle = async (button: Locator): Promise<[number, number]> => {
  const box = (await button.boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
};

/** One mouse click. `after`: another button clicked right before it, whose release is 60 ms older. */
async function click(page: Page, button: Locator, after?: Locator): Promise<Press> {
  await expect(button).toBeEnabled();
  await button.scrollIntoViewIfNeeded();
  const at = await middle(button);
  const first = after && await middle(after);
  await page.mouse.move(...(first ?? at));
  // Any moment of the page's own second, as a person's.
  await page.waitForTimeout(150 + Math.random() * 1000);
  const sent: Promise<void>[] = [];
  if (first) {
    sent.push(page.mouse.down());
    await page.waitForTimeout(60);
    sent.push(page.mouse.up(), page.mouse.move(...at));
  }
  sent.push(page.mouse.down());
  await page.waitForTimeout(60);
  const press = await timed(page, () => page.mouse.up(), RELEASE);
  await Promise.all(sent);
  return press;
}
const RELEASE = ['pointerup', 'click'];

function report(name: string, presses: Press[]) {
  const of = (key: keyof Press) => presses.map((p) => p[key]).filter((v): v is number => v !== null);
  // The quick ones count in the order of the whole times, as under one frame.
  const quick = presses.filter((p) => p.whole === null).length;
  const whole = summary(presses.map((p) => p.whole ?? 0)), over = of('whole').filter((v) => v > 40).length;
  const says = (v: number | null) => (v === null ? '?' : v < FRAME ? `<${FRAME}` : String(Math.round(v)));
  const [wait, work, draw] = (['wait', 'work', 'draw'] as const).map((key) => summary(of(key)));
  console.log(`${name.padEnd(34)} whole ${says(whole.p50)}/${says(whole.p95)}/${says(whole.max)} ms (middle/p95/longest of ${whole.n}, ${over} over 40, ${quick} quick), middle wait ${wait.p50?.toFixed(0)} work ${work.p50?.toFixed(0)} draw ${draw.p50?.toFixed(0)}`);
  return { name, n: presses.length, quick, over40: over, whole: { p50: says(whole.p50), p95: says(whole.p95), max: says(whole.max) }, wait, work, draw, presses };
}

test.afterEach(async ({ page }) => {
  await switchBuild(page, 'dev', async () => { await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 }); }).catch(() => {});
  await cleanUp(page);
});

test('clicks', async ({ page }) => {
  // Every row takes PRESSES presses with a pause after each, and a slow processor stretches all of it.
  test.setTimeout((4 + PRESSES * 0.8 * Math.max(1, CPU / 2)) * 60_000);
  await page.addInitScript(TIMINGS);
  await fakeBridge(page);
  await seedSettings(page);
  const fx = await buildFixture(page, FIXTURE);
  // A second cue of one graphic, so a pick inside one graphic is measured beside a pick of another; and
  // with MEASURE_CUES, a long rundown.
  const made = await page.evaluate(async ({ id, score, plain, want }) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const show = () => m.loadShows().find((s) => s.id === id)!;
    const more = (cueId: string, label: string) => {
      const cue = show().cues!.find((c) => c.id === cueId)!;
      const { error } = m.addShowCues(id, cue.sourceId, [{ label, values: { ...cue.values } }]);
      if (error) throw new Error(error);
    };
    more(score, 'Second score');
    for (let i = 0; show().cues!.length < want; i++) more(plain[i % plain.length], `More ${i}`);
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    return show().cues!.length;
  }, { id: fx.showId, score: fx.cues.score, plain: fx.cues.plain, want: CUES });
  console.log(`${made} cues`);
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
  const take = page.getByTestId('verb-take'), panel = page.getByTestId('production-status-panel');
  const onAir = async () => /OFF/i.test(await take.innerText());
  const settle = () => page.waitForTimeout(700);
  const pick = async (label: string) => { await cue(label).click(); await expect(cue(label)).toHaveAttribute('aria-current', 'true'); };
  const air = async (on: boolean) => {
    if (await onAir() !== on) await take.click();
    await expect.poll(onAir, { timeout: 20_000 }).toBe(on);
  };
  // The first press of each warms the code up and is not counted.
  const rows: ReturnType<typeof report>[] = [];
  /** Kept after every row, so a run that stops half way has what it measured. */
  const save = () => writeResult(`clicks-${FIXTURE}-${BUILD}-cpu${CPU}${CUES ? `-cues${CUES}` : ''}`, rows);
  const measure = async (name: string, once: (i: number) => Promise<[string, Press][]>) => {
    const all: Record<string, Press[]> = {};
    for (let i = 0; i <= PRESSES; i++) {
      for (const [as, p] of await once(i)) (all[as] ??= []).push(p);
      await settle();
    }
    for (const [as, presses] of Object.entries(all)) rows.push(report(as || name, presses.slice(1)));
    save();
  };
  const picked = async (label: string, after?: Locator) => {
    const p = await click(page, cue(label), after);
    await expect(cue(label)).toHaveAttribute('aria-current', 'true');
    return p;
  };

  await measure('pick a cue', async (i) => [['', await picked(`LP2 G0${3 + (i % 4)}`)]]);
  await measure('pick a cue of the same graphic', async (i) => [['', await picked(i % 2 ? 'LP2 Score' : 'Second score')]]);

  // Take is a toggle: each half is counted under what it did.
  await pick('LP2 Score');
  await air(false);
  const both = async (as: string, act: () => Promise<Press>): Promise<[string, Press][]> => {
    const out: [string, Press][] = [];
    for (const on of [true, false]) {
      out.push([`${on ? 'Take' : 'Take off'}${as}`, await act()]);
      await expect.poll(onAir, { timeout: 20_000 }).toBe(on);
      if (on) await settle();
    }
    return out;
  };
  await measure('Take', () => both('', () => click(page, take)));
  await measure('Take by Space', () => both(' by Space', () => timed(page, () => page.keyboard.press('Space'), ['keydown'])));

  await air(true);
  const plus = page.getByTestId('live-block').locator('[data-testid^="live-number-"][data-testid$="-up"]').first();
  await expect(plus).toBeEnabled({ timeout: 20_000 });
  const figure = page.getByTestId((await plus.getAttribute('data-testid'))!.replace('number', 'value').replace(/-up$/, '')).first();
  await measure('plus', async () => {
    const was = await figure.innerText();
    const p = await click(page, plus);
    await expect(figure).not.toHaveText(was);
    return [['', p]];
  });
  const unsent = page.getByTestId('verb-update').locator('.pd-unsent-dot');
  await measure('Update', async (i) => {
    const box = page.locator('.pd-editor input[type=text]').first();
    await box.fill(`Team ${i}`);
    await box.blur();
    await expect(unsent).toBeVisible();
    const p = await click(page, page.getByTestId('verb-update'));
    await expect(unsent).toHaveCount(0);
    return [['', p]];
  });
  // The next pick right after a Take meets the work the Take left.
  await air(false);
  await measure('pick right after a Take', async () => {
    const p = await picked('LP2 G03', take);
    await pick('LP2 Score');
    await expect.poll(onAir, { timeout: 20_000 }).toBe(true);
    await air(false);
    return [['', p]];
  });

  await measure('open and close the status panel', async () => {
    const was = await panel.isVisible();
    const p = await click(page, page.getByTestId('production-status'));
    await expect(panel).toBeVisible({ visible: !was });
    return [['', p]];
  });
  await openPanel(true);
  const scenes = page.getByTestId('obs-scenes-switch');
  await measure('a switch in the panel', async () => {
    const was = await scenes.isChecked();
    const p = await click(page, scenes);
    await expect(scenes).toBeChecked({ checked: !was });
    return [['', p]];
  });
  // Publish changes needs something to publish, and waits for the last one to finish.
  await openPanel(false);
  await pick('LP2 G03');
  await openPanel(true);
  await measure('Publish changes', async (i) => {
    const box = page.locator('.pd-editor input[type=text]').first();
    await box.fill(`Name ${i}`);
    await box.blur();
    const publish = page.getByTestId('panel-publish-changes');
    await expect(publish).toBeEnabled({ timeout: 60_000 });
    await page.waitForTimeout(3_000);
    const p = await click(page, publish);
    // The button goes once nothing is left to publish.
    await expect(publish).toHaveCount(0, { timeout: 60_000 });
    return [['', p]];
  });
  await openPanel(false);

  // The Home card on a page opened on the wizard, which builds the whole of Home (one press a load).
  const home: Press[] = [];
  for (let i = 0; i < 4; i++) {
    await page.goto('/app#/new');
    await page.reload();
    await page.getByTestId('wz-continue').waitFor();
    await page.waitForTimeout(2_500 * Math.min(CPU, 3));
    home.push(await click(page, page.getByTestId('wz-continue')));
    await expect(page.getByTestId('home-page')).toBeVisible();
  }
  rows.push(report('Home card', home));

  // A production opened from its card on Home, the first press of a page load included.
  const opened: Press[] = [];
  await page.goto('/app#/home/productions');
  await page.reload();
  for (let i = 0; i < Math.min(PRESSES, 8); i++) {
    const open = page.getByTestId(`production-row-${fx.showId}`).getByTestId('open-production');
    await open.waitFor();
    await page.waitForTimeout(2_500 * Math.min(CPU, 3));
    opened.push(await click(page, open));
    await expect(take).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(2_500 * Math.min(CPU, 3));
    await page.getByTestId('production-back').click();
  }
  rows.push(report('open a production', opened));
  await page.goto(production);
  console.log(save());
});

/** Pages of buttons of these sizes, each of cues and graphics' own controls (dashboard-pages/quick-rules.md Q9). */
const BUTTONS = [10, 20, 40, 60, 80, 100, 120];

test('dashboard', async ({ page }) => {
  test.setTimeout((4 + PRESSES * 0.6 * Math.max(1, CPU / 2)) * 60_000);
  await fakeBridge(page);
  await seedSettings(page);
  const fx = await buildFixture(page, FIXTURE);
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-dashboard').click();
  await page.getByTestId('view-dashboard').click();
  await page.getByTestId('dashboard-fill').click();
  await expect(page.getByTestId('dashboard-figure').first()).toBeVisible();
  const kinds = await page.evaluate(async ({ id, sizes }) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { error } = m.editDashboardPages(id, ([filled]) => {
      const all = filled.groups.flatMap((g) => g.buttons);
      // The score first, then cues and controls by turns.
      const figure = all.find((b) => b.kind === 'control' && b.control?.startsWith('step:'))!;
      const [cues, controls] = [all.filter((b) => b.kind !== 'control'), all.filter((b) => b.kind === 'control')];
      const nth = (i: number) => (i === 0 ? figure : i % 2 ? cues[(i >> 1) % cues.length] : controls[(i >> 1) % controls.length]);
      return sizes.map((n) => ({ id: `n${n}`, name: `${n} buttons`, groups: [{ id: `g${n}`, name: '', size: 'S' as const, buttons: Array.from({ length: n }, (_, i) => ({ ...nth(i), id: `b${n}-${i}` })) }] }));
    });
    if (error) throw new Error(error);
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    const show = m.loadShows().find((s) => s.id === id)!;
    return { cues: show.cues!.length, graphics: new Set(show.dashboardPages!.flatMap((p) => p.groups.flatMap((g) => g.buttons)).filter((b) => b.kind === 'control').map((b) => b.target)).size };
  }, { id: fx.showId, sizes: BUTTONS });
  console.log(`${kinds.cues} cues, controls of ${kinds.graphics} graphics`);
  // From the reload that brings the measured build.
  await page.addInitScript(TIMINGS);
  await switchBuild(page, 'prod', async () => {
    await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 30_000 });
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  await expect(page.getByTestId('dashboard')).toBeVisible();
  await page.waitForTimeout(3_000);
  const rows: ReturnType<typeof report>[] = [];
  const settle = () => page.waitForTimeout(700);
  const next = page.getByTestId('dashboard-next');
  const name = page.getByTestId('dashboard-page');
  for (const live of [false, true]) {
    while (await page.getByTestId('dashboard-prev').isEnabled()) await page.getByTestId('dashboard-prev').click();
    if (live) {
      const score = page.getByTestId('dashboard-button').filter({ hasText: 'LP2 Score' });
      while (!(await score.count())) await next.click();
      await score.first().click();
      await expect(score.first()).toHaveAttribute('data-look', 'air', { timeout: 20_000 });
      while (await page.getByTestId('dashboard-prev').isEnabled()) await page.getByTestId('dashboard-prev').click();
    }
    for (const n of BUTTONS) {
      await expect(name).toContainText(`${n} buttons`);
      const figure = page.getByTestId('dashboard-figure').first();
      const presses: Press[] = [];
      for (let i = 0; i <= PRESSES; i++) {
        const was = await figure.locator('b').innerText();
        presses.push(await click(page, figure.getByTestId('dashboard-plus')));
        await expect(figure.locator('b')).not.toHaveText(was);
        await settle();
      }
      rows.push(report(`plus ${live ? 'on' : 'off'} air, ${n} buttons`, presses.slice(1)));
      writeResult(`dashboard-${FIXTURE}-${BUILD}-cpu${CPU}`, rows);
      if (await next.isEnabled()) await next.click();
    }
  }
});
