// THE PHONE PAGE (docs/work-specs/phone-page/spec.md AC-1 to AC-8) on a real backend: a computer with
// the production open, a phone signed in on its own, and an output. Only a real backend orders two
// devices' presses, keeps a press that comes late and refuses a stranger. The rules of the lock, the
// hold and the press's age are scripts/phone-presses.test.mjs; here they are read off what leaves the
// phone and what the output shows.
// covers: src/components/home/Phone.tsx, src/components/home/HoldButton.tsx, src/components/home/LiveCard.tsx
// covers: src/components/home/ProductionPage.tsx, src/control/phonePresses.ts, src/control/beforeAttempt.ts

import { createClient } from '@supabase/supabase-js';
import { devices, expect, test, type Browser, type Page } from '@playwright/test';
import { installDoor } from '../_door';
import { publishProduction } from '../_publish';
import { clearPublishedShows, deleteAccountByEmail, E2E_EMAIL, E2E_PASSWORD, haveCreds, haveServiceKey, mintAccount, readyOf, serviceRoleKey, signIn, SUPABASE_URL } from './_helpers';
import { shutStatusPanel } from './_panel';

test.beforeEach(({ context }) => installDoor(context));
test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset - configured-mode spec');

const SCORE = 'Score and clock';
const PHONE = devices['iPhone 13'];
/** Whatever can change air or the show: a press, a figure, a publish, a save, the panel, a source.
 *  Also the end of a timed cue. The library's sweep of what was deleted long ago is any signed-in page's, and is none of these. */
const WRITES = /\/rpc\/(control_send|control_data|control_stage|control_source|control_panel|control_cue_arm\b|documents_|team_production)|\/v1\/(control_shows|documents(?!\?deleted=))/;

const SHEETS = 'https://docs.google.com/**';

/** Home Ice published from the computer. Its score card and four cues are pinned as it comes. The second
 *  celebration ends by itself and a graphic follows a Google Sheet, so a phone that ended or read anything
 *  would show it. A cue that is not pinned is made smaller, so a page that measures ahead loads its graphic,
 *  and a pinned one has a place of its own.
 *  `bound` connects the first team's score to the production's data. */
async function publishHomeIce(page: Page, bound = false) {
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
  await page.route(SHEETS, (route) => route.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: 'Name,Value\nName,Ann Lee\n' }));
  const sheetRead = page.waitForRequest(SHEETS, { timeout: 60_000 });
  await page.evaluate(async ({ graphic, bound }) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const id = decodeURIComponent(/#\/production\/([^/?#]+)/.exec(location.hash)![1]);
    if (bound) m.setFieldBindings(id, [{ graphic, fieldId: 'f1', path: 'match.home.score' }]);
    const show = m.loadShows().find((s) => s.id === id)!;
    const source = { id: 's1', kind: 'sheet' as const, label: 'Guests', config: { sheetId: 'sheet-1', gid: null, shape: 'values' as const } };
    const { error, refused } = m.connectShowSource(id, source, [{ graphic: 'Player', fieldId: 'f0', path: 'sheet.s1.values.Name' }]);
    if (error || refused.length) throw new Error(error ?? 'the sheet was refused');
    m.setCueAuto(id, show.cues!.find((c) => c.label === 'Goal! Team 2')!.id, { after: 2, then: 'out' });
    m.setCueAdjust(id, show.cues!.find((c) => c.sourceId === show.graphics.find((g) => g.name === 'Player')!.id)!.id, { scale: 0.9 });
    m.setCueAdjust(id, show.cues!.find((c) => c.label === 'Penalty')!.id, { place: 'tr' });
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
  }, { graphic: SCORE, bound });
  await publishProduction(page);
  await sheetRead;
  await shutStatusPanel(page);
  return page.evaluate(async () => {
    const id = decodeURIComponent(/#\/production\/([^/?#]+)/.exec(location.hash)![1]);
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return { id, output: loadShows().find((s) => s.id === id)!.outputSlug as string };
  });
}

async function openOutput(browser: Browser, slug: string): Promise<Page> {
  const air = await (await browser.newContext()).newPage();
  await air.goto(`/output?production=${encodeURIComponent(slug)}`);
  await expect.poll(async () => { const r = await readyOf(air); return !!r && r.of > 0 && r.n === r.of; }, { timeout: 60_000 }).toBe(true);
  return air;
}

/** A phone that opened the link, still signed out. `sent` is what it has written so far. */
async function openLink(browser: Browser, id: string) {
  const context = await browser.newContext({ ...PHONE });
  await installDoor(context);
  const phone = await context.newPage();
  const sent: string[] = [];
  phone.on('request', (r) => { if (r.url().startsWith('https://docs.google.com/')) sent.push('sheet'); });
  phone.on('request', (r) => { if (r.method() !== 'GET' && WRITES.test(r.url())) sent.push(r.url().replace(/.*\/v1\//, '')); });
  // D2: a graphic is loaded there only to measure a cue it can play. This one is not pinned.
  await phone.exposeFunction('__unpinnedLoaded', () => sent.push('graphic'));
  await phone.addInitScript(() => new MutationObserver((seen) => {
    for (const node of seen.flatMap((m) => [...m.addedNodes])) if (node instanceof HTMLIFrameElement && node.srcdoc.includes('Shots against')) (window as unknown as { __unpinnedLoaded: () => void }).__unpinnedLoaded();
  }).observe(document, { childList: true, subtree: true }));
  await phone.goto(`/app#/phone/${encodeURIComponent(id)}`);
  await expect(phone.getByRole('button', { name: 'Sign in', exact: true }).first()).toBeVisible({ timeout: 60_000 });
  return { phone, sent };
}

async function signInThere(phone: Page, email = E2E_EMAIL, password = E2E_PASSWORD) {
  await phone.getByRole('button', { name: 'Sign in', exact: true }).first().click();
  await phone.locator('#auth-email').fill(email);
  await phone.locator('#auth-pass').fill(password);
  await phone.locator('.auth-card').getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function hold(phone: Page, testId: string, ms = 1_300) {
  const box = (await phone.getByTestId(testId).boundingBox())!;
  await phone.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await phone.mouse.down();
  await phone.waitForTimeout(ms);
  await phone.mouse.up();
}

/** As a phone hides a page: another app, or the screen off. */
const hide = (phone: Page, hidden: boolean) =>
  phone.evaluate((h) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

/** What the computer says is on air. */
const onAir = (page: Page) => page.getByTestId('live-cue-chip');
const card = (phone: Page) => phone.getByTestId('live-block');
const row = (phone: Page, name: string) => phone.getByTestId('phone-row').filter({ has: phone.getByText(name, { exact: true }) });
const locked = (phone: Page) => expect(phone.getByTestId('phone-unlock')).toBeVisible();
const unlock = async (phone: Page) => {
  await expect(phone.getByTestId('phone-unlock')).toBeEnabled({ timeout: 30_000 });
  await hold(phone, 'phone-unlock');
  await expect(phone.getByTestId('phone-lock')).toBeVisible();
};

/** The first team's score as the output shows it, and how often each graphic entered. */
const scoreOn = async (air: Page) => {
  for (const f of air.frames()) if (await f.locator('#much1').count().catch(() => 0)) return f.locator('#much1').textContent();
  return null;
};
const plays = (air: Page) => air.evaluate(() => document.body.getAttribute('data-plays'));

/** Controls under 44 px or outside the page's width, in words. */
const misplaced = (phone: Page) =>
  phone.evaluate(() => {
    const bad = document.documentElement.scrollWidth > innerWidth ? [`the page is ${document.documentElement.scrollWidth} px wide`] : [];
    const boxes = [...document.querySelectorAll<HTMLElement>('.phone button')].map((b) => ({ name: b.textContent, part: b.closest('.phone > *'), r: b.getBoundingClientRect() }));
    for (const { name, r } of boxes) if (r.width < 43.5 || r.height < 43.5 || r.left < 0 || r.right > innerWidth) bad.push(`${name}: ${r.width.toFixed()} x ${r.height.toFixed()} at ${r.left.toFixed()}`);
    // The rows scroll under the foot, so only buttons of one part can stand too close.
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
      if (a.part !== b.part) return;
      const across = Math.max(a.r.left, b.r.left) - Math.min(a.r.right, b.r.right);
      const down = Math.max(a.r.top, b.r.top) - Math.min(a.r.bottom, b.r.bottom);
      if (Math.max(across, down) < 5.5) bad.push(`${a.name} and ${b.name} stand ${Math.max(across, down).toFixed(1)} px apart`);
    }));
    return bad;
  });

test('a phone runs what was pinned: locked until held, one press one effect, and Out always wins', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { id, output } = await publishHomeIce(page);
  const air = await openOutput(browser, output);
  const { phone, sent } = await openLink(browser, id);
  // AC-8: the link alone opens nothing.
  await expect(phone.getByTestId('phone-page')).toHaveCount(0);
  await signInThere(phone);
  await expect(phone.getByTestId('phone-unlock')).toBeEnabled({ timeout: 40_000 });
  await expect(phone.getByTestId('phone-row').locator('.phone-row-name')).toHaveText(['Goal! Team 1', 'Goal! Team 2', 'Goal', 'Penalty']);

  // AC-1.
  for (const width of [360, 390, 430]) {
    await phone.setViewportSize({ width, height: 664 });
    expect(await misplaced(phone), `${width} px`).toEqual([]);
  }
  await phone.setViewportSize({ width: 390, height: 664 });
  const teams = (await card(phone).getByTestId('live-card-team').last().boundingBox())!;
  expect(teams.y + teams.height, 'both teams are in view').toBeLessThan((await phone.locator('.phone-foot').boundingBox())!.y);

  // AC-2 and AC-7: opening it wrote nothing, and locked nothing does.
  for (const button of await phone.locator('.phone button').all()) {
    if ((await button.getAttribute('data-testid')) === 'phone-unlock') await button.click();
    else await expect(button).toBeDisabled();
  }
  for (const key of ['Space', 'Enter', 'Escape', '1', 'n']) await phone.keyboard.press(key);
  await locked(phone);
  expect(sent).toEqual([]);

  // AC-3: a double tap on Play is one Play.
  await unlock(phone);
  await row(phone, 'Goal').getByTestId('phone-play').dblclick();
  await expect(row(phone, 'Goal').getByTestId('phone-row-state')).toHaveText('On air');
  await expect.poll(() => plays(air)).toBe('1');
  await expect(onAir(page)).toContainText('Goal');
  const commands = () => sent.filter((url) => url.startsWith('rpc/control_send')).length;
  expect(commands()).toBe(1);
  await row(phone, 'Goal').getByTestId('phone-out').dblclick();
  await expect(row(phone, 'Goal').getByTestId('phone-row-state')).toHaveText('Off air');
  await expect(onAir(page)).toContainText('nothing on air');
  expect(commands()).toBe(2);

  // A cue that ends by itself, played from the phone, is ended by the computer.
  await row(phone, 'Goal! Team 2').getByTestId('phone-play').click();
  await expect(row(phone, 'Goal! Team 2').getByTestId('phone-row-state')).toHaveText('On air');
  await expect(onAir(page)).toContainText('nothing on air', { timeout: 15_000 });
  await expect(row(phone, 'Goal! Team 2').getByTestId('phone-row-state')).toHaveText('Off air');
  expect(sent.filter((url) => !url.startsWith('rpc/control_send'))).toEqual([]);

  // AC-6: a goal from each side at once: both count, or the one that lost says so and counts when
  // pressed again.
  await card(phone).getByTestId('live-block-play').click();
  await expect(card(phone).getByTestId('live-card-state')).toHaveText(/^On air/);
  const goal = card(phone).getByRole('button', { name: /^Goal/ }).first();
  await expect(goal).toBeEnabled();
  await page.getByTestId('select-cue').filter({ has: page.getByText(SCORE, { exact: true }) }).click();
  const there = page.getByTestId('live-stack').getByRole('button', { name: 'Goal NPI' });
  await expect(there).toBeEnabled();
  await Promise.all([goal.click(), there.click()]);
  const REFUSED = /was changed from another screen, so air did not change/;
  const lost = async () => {
    const [here, onComputer] = await Promise.all([phone.getByTestId('phone-line').textContent(), page.getByTestId('production-note').allTextContents()]);
    return REFUSED.test(here ?? '') ? goal : REFUSED.test(onComputer.join()) ? there : null;
  };
  await expect.poll(async () => (await scoreOn(air)) === '2' || !!(await lost())).toBe(true);
  if ((await scoreOn(air)) !== '2') {
    const again = (await lost())!;
    // Until it has heard the other goal, a page is refused again, on purpose (settleAnswer, control/seqSend.ts).
    await expect((again === goal ? card(phone) : page.getByTestId('live-stack')).locator('.pd-card-value').first()).toHaveText('1');
    await again.click();
  }
  await expect.poll(() => scoreOn(air)).toBe('2');
  await expect(card(phone).locator('.pd-card-value').first()).toHaveText('2');
  await expect(page.frameLocator(`[data-testid="program-stage"] iframe[title="${SCORE}"]`).locator('#much1')).toHaveText('2');

  // AC-4: a tap on what takes a hold sends nothing; a full hold sends one command.
  await card(phone).getByTestId('cue-action-clockStart').click();
  await expect(card(phone).getByTestId('cue-action-clockReset')).toBeEnabled();
  let before = commands();
  await card(phone).getByTestId('cue-action-clockReset').click();
  await phone.waitForTimeout(700);
  expect(commands()).toBe(before);
  await hold(phone, 'cue-action-clockReset');
  await expect(card(phone).getByTestId('cue-action-clockReset')).toBeDisabled();
  expect(commands()).toBe(++before);
  await expect(card(phone).getByTestId('cue-action-clockReset')).toHaveText('Hold: Reset clock');
  await expect(card(phone).getByTestId('cue-action-clockReset')).toHaveAttribute('data-press', 'sent');
  expect(await misplaced(phone)).toEqual([]);
  await phone.getByTestId('verb-out-all').click();
  await hold(phone, 'verb-out-all', 600);
  await phone.waitForTimeout(700);
  expect(commands()).toBe(before);
  await hold(phone, 'verb-out-all');
  await expect(card(phone).getByTestId('live-card-state')).toHaveText('Off air');
  await expect(onAir(page)).toContainText('nothing on air');
  expect(commands()).toBe(before + 1);

  // A cue with a place of its own goes there, also when it takes another graphic off its layer.
  await row(phone, 'Goal').getByTestId('phone-play').click();
  await expect(row(phone, 'Goal').getByTestId('phone-row-state')).toHaveText('On air');
  const placed = phone.waitForRequest((q) => /rpc\/control_send/.test(q.url()) && /"place"|"appearance"/.test(q.postData() ?? ''));
  await row(phone, 'Penalty').getByTestId('phone-play').click();
  const [, dx, dy] = /"frame":\{"dx":(-?[\d.]+),"dy":(-?[\d.]+)/.exec((await placed).postData() ?? '') ?? [];
  expect(Number(dx), 'right').toBeGreaterThan(100);
  expect(Number(dy), 'up').toBeLessThan(-100);
  await expect(row(phone, 'Penalty').getByTestId('phone-row-state')).toHaveText('On air');
  await row(phone, 'Penalty').getByTestId('phone-out').click();
  await expect(onAir(page)).toContainText('nothing on air');

  // AC-3: Out while Play has no answer. The Play is held on its way and answered after the Out.
  await phone.route('**/rpc/control_send_seq', async (route) => {
    if (/"play"/.test(route.request().postData() ?? '')) await new Promise((r) => setTimeout(r, 3_000));
    await route.continue().catch(() => undefined);
  });
  await row(phone, 'Penalty').getByTestId('phone-play').click();
  await expect(row(phone, 'Penalty').getByTestId('phone-row-state')).not.toHaveText('Off air');
  await phone.waitForTimeout(500);
  await row(phone, 'Penalty').getByTestId('phone-out').click();
  await phone.waitForTimeout(5_000);
  await expect(row(phone, 'Penalty').getByTestId('phone-row-state')).toHaveText('Off air');
  await expect(onAir(page)).toContainText('nothing on air');
  await phone.unrouteAll({ behavior: 'ignoreErrors' });

  // D5: each way out of the page locks it.
  await phone.getByTestId('phone-lock').click();
  await locked(phone);
  await unlock(phone);
  await hide(phone, true);
  await hide(phone, false);
  await locked(phone);
  before = commands();
  await expect(row(phone, 'Goal').getByTestId('phone-play')).toBeDisabled();
  await unlock(phone);
  await phone.reload();
  await locked(phone);
  await expect(phone.getByTestId('phone-unlock')).toBeEnabled({ timeout: 30_000 });
  expect(commands()).toBe(before);
  await phone.context().close();
  await air.context().close();
});

test('a press cut off never comes late, an Out beside it still lands, and a stranger gets nothing', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { id, output } = await publishHomeIce(page, true);
  const air = await openOutput(browser, output);
  const { phone } = await openLink(browser, id);
  await signInThere(phone);
  await unlock(phone);
  await card(phone).getByTestId('live-block-play').click();
  await expect(card(phone).getByTestId('live-card-state')).toHaveText(/^On air/);
  await row(phone, 'Penalty').getByTestId('phone-play').click();
  await expect(row(phone, 'Penalty').getByTestId('phone-row-state')).toHaveText('On air');
  await expect.poll(() => plays(air)).toBe('2');

  // AC-5: nothing the phone sends arrives, and the browser has not noticed.
  await phone.route('**/rest/v1/rpc/**', (route) => route.abort());
  const goal = card(phone).getByRole('button', { name: /^Goal/ }).first();
  await row(phone, 'Goal! Team 1').getByTestId('phone-play').click();
  await expect(row(phone, 'Goal! Team 1').getByTestId('phone-row-state')).toHaveText('Sending');
  await expect(row(phone, 'Goal! Team 1').getByTestId('phone-row-state')).toHaveText('Not confirmed', { timeout: 15_000 });
  await expect(phone.getByTestId('phone-line')).toHaveText('Not confirmed: Goal! Team 1. Look at the output. Play is back within 30 seconds.');
  await phone.setViewportSize({ width: 360, height: 664 });
  expect(await phone.getByTestId('phone-line').evaluate((p) => p.scrollHeight <= p.clientHeight), 'the line shows all of it').toBe(true);
  // With a notice at the foot (here only the room it reserves) the page ends above it, and the buttons
  // between head and foot scroll in what is left.
  const reserve = (room: string) => phone.evaluate((px) => document.documentElement.style.setProperty('--storage-notice-height', px), room);
  await reserve('200px');
  const foot = (await phone.locator('.phone-foot').boundingBox())!;
  const body = (await phone.locator('.phone-body').boundingBox())!;
  expect(foot.y + foot.height, 'the page ends above a notice').toBeLessThanOrEqual(464);
  expect(body.y + body.height, 'the buttons end above the foot').toBeLessThanOrEqual(foot.y + 0.5);
  expect(body.height, 'the buttons keep some room').toBeGreaterThan(200);
  await reserve('0px');
  // A failed save stands above the foot, moves nothing, and every row can be scrolled clear of it (#4923).
  const stood = await phone.locator('.phone-foot').boundingBox();
  await phone.evaluate(() => window.dispatchEvent(new CustomEvent('spx-storage-error', { detail: { message: 'Browser storage is full.' } })));
  const failed = phone.getByTestId('storage-alert');
  const above = (await failed.boundingBox())!;
  expect(await phone.locator('.phone-foot').boundingBox()).toEqual(stood);
  expect(above.y + above.height, 'the notice ends above the foot').toBeLessThanOrEqual(stood!.y);
  const lastOut = phone.getByTestId('phone-out').last();
  await phone.locator('.phone-body').evaluate((b) => b.scrollTo(0, b.scrollHeight));
  const out = (await lastOut.boundingBox())!;
  expect(out.y + out.height, 'the last Out is clear of the notice').toBeLessThanOrEqual(above.y);
  await failed.getByTestId('storage-alert-close').click();
  await phone.setViewportSize({ width: 390, height: 664 });
  await goal.click();
  await row(phone, 'Penalty').getByTestId('phone-out').click();
  // Out has moved nothing yet, and the page does not say that it has. A Play on its layer would replace it.
  await expect(row(phone, 'Goal').getByTestId('phone-play')).toBeDisabled();
  await expect(row(phone, 'Penalty').getByTestId('phone-row-state')).toHaveText('Sending');
  await expect(phone.getByTestId('phone-line')).toHaveText('Not confirmed: Goal NPI. Look at the output.', { timeout: 15_000 });
  await expect(row(phone, 'Penalty').getByTestId('phone-row-state')).toHaveText('Sending');
  await expect(onAir(page)).toContainText('Penalty');
  await phone.unrouteAll({ behavior: 'ignoreErrors' });
  await expect(onAir(page)).not.toContainText('Penalty', { timeout: 15_000 });
  await expect(onAir(page)).toContainText(SCORE);
  // Hidden with a Play on its way: that is over, and the page says so when it is back.
  await phone.route('**/rest/v1/rpc/control_send*', (route) => route.abort());
  await row(phone, 'Goal').getByTestId('phone-play').click();
  await expect(row(phone, 'Goal').getByTestId('phone-row-state')).toHaveText('Sending');
  await hide(phone, true);
  await hide(phone, false);
  await locked(phone);
  await expect(row(phone, 'Goal').getByTestId('phone-row-state')).toHaveText('Not confirmed');
  await phone.unrouteAll({ behavior: 'ignoreErrors' });

  // Offline: every button is off.
  const sync = await phone.evaluateHandle(() => __noacgImport('/src/backend/syncController.ts'));
  await phone.context().setOffline(true);
  await expect(phone.getByTestId('phone-line')).toHaveText('No connection. Nothing can be sent.');
  await expect(phone.getByTestId('phone-unlock')).toBeDisabled();
  await expect(phone.getByTestId('verb-out-all')).toBeDisabled();
  // A sync the connection cut says so on other pages, at the foot, where this one has its unlock button.
  expect(await sync.evaluate(async (m) => { await m.syncNow(); return m.getSyncState().phase; })).toBe('error');
  await expect(phone.getByTestId('account-save-notice')).toHaveCount(0);
  await phone.context().setOffline(false);
  await unlock(phone);
  await phone.waitForTimeout(30_000);
  expect(await plays(air), 'the celebration never entered').toBe('2');
  expect(await scoreOn(air), 'the goal never counted').toBe('0');
  // The connected score still counts from here.
  await goal.click();
  await expect.poll(() => scoreOn(air)).toBe('1');

  // AC-8: an account outside the team, with the link.
  if (haveServiceKey) {
    const admin = createClient(SUPABASE_URL, serviceRoleKey(), { auth: { persistSession: false } });
    const stranger = `e2e-phone-stranger${E2E_EMAIL.slice(E2E_EMAIL.indexOf('@'))}`;
    await mintAccount(admin, stranger, E2E_PASSWORD);
    try {
      const other = await openLink(browser, id);
      await signInThere(other.phone, stranger);
      await expect(other.phone.locator('#auth-email')).toBeHidden({ timeout: 20_000 });
      await other.phone.waitForTimeout(3_000);
      await expect(other.phone.getByTestId('phone-page')).toHaveCount(0);
      expect(other.sent).toEqual([]);
      await other.phone.context().close();
    } finally {
      await deleteAccountByEmail(admin, stranger);
    }
  }
  // The account is gone without a press on Sign out: the notice brings the way back in at once.
  await phone.evaluate(async () => {
    const { getSupabase } = await __noacgImport('/src/backend/supabase.ts');
    await (await getSupabase())!.auth.signOut({ scope: 'local' });
  });
  await expect(phone.getByTestId('phone-line')).toHaveText('Sign in to run this show.');
  await expect(phone.getByTestId('account-save-notice').getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await phone.context().close();
  await air.context().close();
});
