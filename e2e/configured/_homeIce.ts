// Home Ice published on a real backend, its output, and the first team's score there: for the specs of
// the pages that run a show beside the production page (phone-page.spec.ts, dock-cards.spec.ts).

import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import { publishProduction } from '../_publish';
import { clearPublishedShows, readyOf, signIn, type ReadyWindow } from './_helpers';
import { shutStatusPanel } from './_panel';

export const SCORE = 'Score and clock';
const SHEETS = 'https://docs.google.com/**';

/** Home Ice published from the computer. Its score card and four cues are pinned as it comes. The second
 *  celebration ends by itself and a graphic follows a Google Sheet, so a phone that ended or read anything
 *  would show it. A cue that is not pinned is made smaller, so a page that measures ahead loads its graphic,
 *  and a pinned one has a place of its own.
 *  `bound` connects the first team's score to the production's data. `sheet.csv` is what the Sheet holds,
 *  read anew each time; its row "Line" fills the player's second line. */
export async function publishHomeIce(page: Page, bound = false, sheet = { csv: 'Name,Value\nName,Ann Lee\n' }) {
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  // By its address: an account that already holds graphics opens on Home.
  await page.goto('/app#/new');
  await page.reload();
  await page.locator('[data-entry="template"]').click();
  await page.locator('[data-build-mode="kit"]').click();
  await page.locator('.wz-browse-search').fill('ice hockey');
  await page.locator('.wz-kit-card', { hasText: 'Home Ice' }).click();
  await page.getByTestId('create-home-ice-go').click();
  await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(13, { timeout: 20_000 });
  await page.route(SHEETS, (route) => route.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: sheet.csv }));
  const sheetRead = page.waitForRequest(SHEETS, { timeout: 60_000 });
  await page.evaluate(async ({ graphic, bound, line }) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const id = decodeURIComponent(/#\/production\/([^/?#]+)/.exec(location.hash)![1]);
    if (bound) m.setFieldBindings(id, [{ graphic, fieldId: 'f1', path: 'match.home.score' }]);
    const show = m.loadShows().find((s) => s.id === id)!;
    const source = { id: 's1', kind: 'sheet' as const, label: 'Guests', config: { sheetId: 'sheet-1', gid: null, shape: 'values' as const } };
    const { error, refused } = m.connectShowSource(id, source, [{ graphic: 'Player', fieldId: 'f0', path: 'sheet.s1.values.Name' }, ...(line ? [{ graphic: 'Player', fieldId: 'f1', path: 'sheet.s1.values.Line' }] : [])]);
    if (error || refused.length) throw new Error(error ?? 'the sheet was refused');
    m.setCueAuto(id, show.cues!.find((c) => c.label === 'Goal! Team 2')!.id, { after: 2, then: 'out' });
    m.setCueAdjust(id, show.cues!.find((c) => c.sourceId === show.graphics.find((g) => g.name === 'Player')!.id)!.id, { scale: 0.9 });
    m.setCueAdjust(id, show.cues!.find((c) => c.label === 'Penalty')!.id, { place: 'tr' });
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
  }, { graphic: SCORE, bound, line: sheet.csv.includes('\nLine,') });
  await publishProduction(page);
  await sheetRead;
  await shutStatusPanel(page);
  const show = await page.evaluate(async () => {
    const id = decodeURIComponent(/#\/production\/([^/?#]+)/.exec(location.hash)![1]);
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return { id, output: loadShows().find((s) => s.id === id)!.outputSlug as string };
  });
  // The record says that it is published a few seconds after the publish. A device that opens it before that
  // notes it there itself (home/useHeldPublication.ts), which is no press of its own.
  await expect
    .poll(() => page.evaluate(async (id) => {
      const sb = (await (await __noacgImport('/src/backend/supabase.ts')).getSupabase())!;
      return (await sb.from('documents').select('output:body->>outputSlug').eq('id', id).maybeSingle()).data;
    }, show.id), { timeout: 30_000 })
    .toEqual({ output: show.output });
  return show;
}

export async function openOutput(browser: Browser, slug: string, prepare?: (air: Page) => Promise<void>): Promise<Page> {
  const air = await (await browser.newContext()).newPage();
  await prepare?.(air);
  await air.goto(`/output?production=${encodeURIComponent(slug)}`);
  await expect.poll(async () => { const r = await readyOf(air); return !!r && r.of > 0 && r.n === r.of; }, { timeout: 60_000 }).toBe(true);
  // Until its channel is up it reads the log every 30 s, so a press shows that late: the first show on a
  // backend that has just started waits for it.
  await expect.poll(() => air.evaluate(() => (window as ReadyWindow).__noacgLive?.entry().log ?? null), { timeout: 60_000 }).toBe(true);
  return air;
}

/** The page has read the production's data: until then it refuses a press on a connected figure, and says so. */
export const dataRead = (page: Page) => page.waitForResponse((r) => r.ok() && r.url().includes('/api/data/state'), { timeout: 90_000 });

/** Hold a button for `ms`. */
export async function hold(phone: Page, testId: string, ms = 1_300) {
  const box = (await phone.getByTestId(testId).boundingBox())!;
  await phone.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await phone.mouse.down();
  await phone.waitForTimeout(ms);
  await phone.mouse.up();
}

/** The first team's score as the output shows it, and how often each graphic entered. */
export const scoreOn = async (air: Page) => {
  for (const f of air.frames()) if (await f.locator('#much1').count().catch(() => 0)) return f.locator('#much1').textContent();
  return null;
};
export const plays = (air: Page) => air.evaluate(() => document.body.getAttribute('data-plays'));

/** The connection of a phone or a dock comes back, and its read of what it missed is never answered (#5261).
 *  Its buttons wait a moment, then ask: No sends nothing, Yes sends, once for each graphic. */
export async function asksWhileUnread(page: Page, line: Locator, goal: Locator, score: () => Promise<string | null>) {
  const held: (() => void)[] = [];
  let holding = true;
  await page.route(/\/rpc\/control_(tail|log_read)/, async (route) => {
    if (holding) await new Promise<void>((go) => { held.push(go); });
    await route.fallback().catch(() => {});
  });
  const before = Number(await score());
  await page.context().setOffline(true);
  await expect(line).toHaveText('No connection. Nothing can be sent.');
  await page.context().setOffline(false);
  await expect(line).toHaveText('Checking what is on air.');
  await expect(goal).toBeDisabled();
  await expect(goal, 'a read without an answer does not hold the button').toBeEnabled({ timeout: 5_000 });
  // An older press that was not confirmed keeps the line.
  await expect(line).toHaveText(/^(Can’t see what is on air\. Buttons ask first\.|Not confirmed: .*)$/);
  const ask = page.getByTestId('air-ask');
  const stood = await goal.boundingBox();
  await goal.click();
  await expect(ask).toContainText(/^Can’t see what is on air now\. Send “Goal/);
  expect(await goal.boundingBox(), 'the question moves no button').toEqual(stood);
  for (const id of ['air-yes', 'air-no']) await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
  if (process.env.AIR_SHOT) await page.screenshot({ path: `${process.env.AIR_SHOT}-${page.viewportSize()!.width}.png` });
  await page.getByTestId('air-no').click();
  await expect(ask).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(await score(), 'no and the question itself send nothing').toBe(String(before));
  await goal.click();
  await page.getByTestId('air-yes').click();
  await expect.poll(score).toBe(String(before + 1));
  await expect(ask).toHaveCount(0);
  await page.waitForTimeout(500);
  await goal.click();
  await expect.poll(score, 'one yes is enough').toBe(String(before + 2));
  await expect(ask).toHaveCount(0);
  expect(held.length, 'the read is still out').toBeGreaterThan(0);
  holding = false;
  held.forEach((go) => go());
  await expect(page.locator('.pd-card.unheard')).toHaveCount(0, { timeout: 30_000 });
  // Two presses within 400 ms are one.
  await page.waitForTimeout(500);
  await goal.click();
  await expect.poll(score).toBe(String(before + 3));
  await expect(ask).toHaveCount(0);
}
