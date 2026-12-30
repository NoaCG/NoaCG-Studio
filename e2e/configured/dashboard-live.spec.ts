// THE DASHBOARD'S BUTTONS ON A PUBLISHED SHOW (docs/work-specs/dashboard-pages/board-rules.md B4 and
// press-rules.md): two computers and an output on a real backend. Only there does a button wait for the
// log after a reload or a hidden tab, follow another screen's cue, and lose the answer of a Take. The rules of
// each state are scripts/button-press.test.mjs; here they are read off the button and the output.
// covers: src/components/home/{Dashboard,ProductionPage}.tsx, src/components/home/useBoardPresses.ts, src/control/{buttonPress,takesOut}.ts

import { expect, test, type Browser, type Page } from '@playwright/test';
import { installDoor } from '../_door';
import { publishProduction } from '../_publish';
import { clearPublishedShows, haveCreds, readyOf, signIn } from './_helpers';
import { shutStatusPanel } from './_panel';

test.beforeEach(({ context }) => installDoor(context));
test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset - configured-mode spec');

const SEND = /\/rpc\/control_send/;
const button = (page: Page, name: string) => page.getByTestId('dashboard-button').filter({ has: page.getByText(name, { exact: true }) });
const looks = (page: Page, name: string, look: string, timeout = 15_000) => expect(button(page, name), `${name} on the button`).toHaveAttribute('data-look', look, { timeout });
/** How often each layer of the output entered. */
const plays = (air: Page) => air.evaluate(() => Number(document.body.getAttribute('data-plays') ?? 0));

async function openOutput(browser: Browser, slug: string): Promise<Page> {
  const air = await (await browser.newContext()).newPage();
  await air.goto(`/output?production=${encodeURIComponent(slug)}`);
  await expect.poll(async () => { const r = await readyOf(air); return !!r && r.of > 0 && r.n === r.of; }, { timeout: 60_000 }).toBe(true);
  return air;
}

test('a button on air follows both computers and the output, waits for the log after a reload and a hidden tab, and an Out beats a Take that got no answer', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await page.goto('/app?dashboard#/new');
  await page.reload();
  await page.locator('[data-entry="template"]').click();
  await page.locator('[data-build-mode="kit"]').click();
  await page.locator('.wz-browse-search').fill('ice hockey');
  await page.locator('.wz-kit-card', { hasText: 'Home Ice' }).click();
  await page.getByTestId('create-home-ice-go').click();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(13, { timeout: 20_000 });
  // Two cues of one graphic that stays up until a press: this set's Goal cards leave by themselves.
  await page.getByTestId('cue-list').locator('.pd-cue').filter({ hasText: 'League table' }).getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(14);
  await page.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const id = decodeURIComponent(/#\/production\/([^/?#]+)/.exec(location.hash)![1]);
    const tables = m.loadShows().find((s) => s.id === id)!.cues!.filter((cue) => /^League table/.test(cue.label));
    tables.forEach((cue, i) => m.updateShowCueChecked(id, cue.id, { label: `Table ${i + 1}` }));
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
  });
  await publishProduction(page);
  await shutStatusPanel(page);
  await page.getByTestId('view-dashboard').click();
  await page.getByTestId('dashboard-fill').click();
  const buttons = await page.getByTestId('dashboard-button').count();
  expect(buttons).toBeGreaterThan(8);
  // B2: an arrangement is no unpublished change.
  await expect(page.locator('.pd-header')).not.toContainText(/unpublished|publish changes/i);
  const slug = await page.evaluate(async () => {
    const id = decodeURIComponent(/#\/production\/([^/?#]+)/.exec(location.hash)![1]);
    await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find((s) => s.id === id)!.outputSlug as string;
  });
  const air = await openOutput(browser, slug);
  let sent = 0;
  page.on('request', (r) => { if (SEND.test(r.url()) && r.method() === 'POST') sent += 1; });

  // One press, one Take, and red once it is on air.
  await button(page, 'Table 1').dblclick();
  await looks(page, 'Table 1', 'air');
  await expect.poll(() => plays(air)).toBe(1);
  expect(sent, 'a double click is one press').toBe(1);

  // Another computer: the same pages, the same red. Its Take of another cue turns this button off.
  const there = await browser.newContext();
  await installDoor(there);
  const other = await there.newPage();
  await signIn(other);
  await other.goto(page.url());
  await other.getByTestId('view-dashboard').click({ timeout: 60_000 });
  await expect(other.getByTestId('dashboard-button')).toHaveCount(buttons, { timeout: 30_000 });
  await looks(other, 'Table 1', 'air', 30_000);
  await button(other, 'Table 2').click();
  await looks(other, 'Table 2', 'air');
  await looks(page, 'Table 2', 'air');
  await looks(page, 'Table 1', 'off');
  await expect.poll(() => plays(air)).toBe(2);

  // A reload: nothing is offered until the log is read, and a press meanwhile sends nothing.
  let letLog = () => {};
  let logOpen = new Promise<void>((go) => { letLog = go; });
  await page.route(/\/rpc\/control_(log_read|tail)/, async (route) => { await logOpen; await route.fallback(); });
  sent = 0;
  await page.reload();
  await looks(page, 'Table 2', 'checking', 30_000);
  await button(page, 'Table 2').click();
  letLog();
  await looks(page, 'Table 2', 'air', 30_000);
  // A tab that was hidden asks again too: what was up reads "On air?" and what was off "Checking".
  logOpen = new Promise<void>((go) => { letLog = go; });
  await page.evaluate(() => {
    for (const now of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => now });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
  await looks(page, 'Table 2', 'last');
  await looks(page, 'Table 1', 'checking');
  letLog();
  await looks(page, 'Table 2', 'air');
  expect(sent, 'a press while the page did not know').toBe(0);

  // A Take whose answer is lost says so, and the Out pressed after it ends it at once.
  await button(page, 'Table 2').click();
  await looks(page, 'Table 2', 'off');
  let drop = true;
  await page.route(SEND, (route) => (drop ? route.abort('connectionreset') : route.fallback()));
  await button(page, 'Table 1').click();
  await looks(page, 'Table 1', 'sending');
  drop = false;
  await expect(button(page, 'Table 1')).toHaveAttribute('data-offer', 'out');
  await page.waitForTimeout(600);
  await button(page, 'Table 1').click();
  await looks(page, 'Table 1', 'off');
  await page.waitForTimeout(6_000);
  await looks(page, 'Table 1', 'off', 1_000);
  await looks(other, 'Table 1', 'off', 1_000);

  // All out from here clears what the other computer took.
  await button(other, 'Table 2').click();
  await looks(page, 'Table 2', 'air');
  await page.getByTestId('verb-out-all').click();
  await looks(page, 'Table 2', 'off');
  await looks(other, 'Table 2', 'off');
  await there.close();
});
