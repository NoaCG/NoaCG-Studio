// THE PHONE PAGE (docs/work-specs/phone-page/spec.md AC-1 to AC-8) on a real backend: a computer with
// the production open, a phone signed in on its own, and an output. Only a real backend orders two
// devices' presses, keeps a press that comes late and refuses a stranger. The rules of the lock, the
// hold and the press's age are scripts/phone-presses.test.mjs; here they are read off what leaves the
// phone and what the output shows.
// covers: src/components/home/Phone.tsx, src/components/home/HoldButton.tsx, src/components/home/LiveCard.tsx
// covers: src/components/home/ProductionPage.tsx, src/control/phonePresses.ts, src/control/beforeAttempt.ts
// covers: src/control/phonePage.ts, src/components/home/useAskHold.ts
// covers: src/components/home/PhoneWaiting.tsx, src/control/waitingLook.ts, supabase/migrations/0208_source_waiting.sql

import { createClient } from '@supabase/supabase-js';
import { devices, expect, test, type Browser, type Page } from '@playwright/test';
import { installDoor } from '../_door';
import { deleteAccountByEmail, E2E_EMAIL, E2E_PASSWORD, haveCreds, haveServiceKey, mintAccount, serviceRoleKey, SUPABASE_URL } from './_helpers';
import { asksWhileUnread, dataRead, hold, openOutput, plays, publishHomeIce, SCORE, scoreOn } from './_homeIce';

test.beforeEach(({ context }) => installDoor(context));
test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset - configured-mode spec');

const PHONE = devices['iPhone 13'];
/** Whatever can change air or the show: a press, a figure, a publish, a save, the panel, a source.
 *  Also the end of a timed cue. Asking what waits for a cell reads only. The library's sweep of what was deleted long ago is any signed-in page's, and is none of these. */
const WRITES = /\/rpc\/(control_send|control_data|control_stage|control_source(?!_waiting)|control_panel|control_cue_arm\b|documents_|team_production)|\/v1\/(control_shows|documents(?!\?deleted=))/;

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

test('the phone says that a graphic waits for a broken cell, and a hold shows the new values (#5086)', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const sheet = { csv: 'Name,Value\nName,Ann Lee\nLine,Goalkeeper\n' };
  const { id, output } = await publishHomeIce(page, false, sheet);
  const air = await openOutput(browser, output);
  /** The player's words as the output shows them. */
  const shown = async () => {
    for (const f of air.frames()) if (await f.getByText('Ann Lee').or(f.getByText('Bo Chen')).count().catch(() => 0)) return f.evaluate(() => document.body.textContent ?? '');
    return '';
  };
  const { phone, sent } = await openLink(browser, id);
  await signInThere(phone);
  await unlock(phone);
  await page.getByTestId('select-cue').filter({ has: page.getByText('Player', { exact: true }) }).click();
  await page.getByTestId('verb-take').click();
  await expect.poll(shown).toContain('Goalkeeper');
  const waits = phone.getByTestId('old-values-note');
  await expect(waits).toHaveCount(0);

  // The computer reads a new name with a broken cell; the phone reads no sheet and says so all the same.
  await phone.setViewportSize({ width: 360, height: 664 });
  await phone.locator('.phone-body').evaluate((b) => b.scrollTo(0, b.scrollHeight));
  const places = () => phone.locator('.phone button:not([data-testid=show-new-values])').evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top)));
  const before = await places();
  sheet.csv = 'Name,Value\nName,Bo Chen\nLine,#N/A\n';
  await expect(waits).toContainText('On air: Player keeps its old values until B3 (#N/A) is fixed.', { timeout: 40_000 });
  expect(await places(), 'its coming moves no button').toEqual(before);
  expect(await misplaced(phone)).toEqual([]);
  expect(await shown()).toContain('Ann Lee');
  // A failed save stands above it.
  await phone.evaluate(() => window.dispatchEvent(new CustomEvent('spx-storage-error', { detail: { message: 'Browser storage is full.' } })));
  const failed = (await phone.getByTestId('storage-alert').boundingBox())!;
  expect(failed.y + failed.height, 'the notice ends above what waits').toBeLessThanOrEqual((await waits.boundingBox())!.y);
  await phone.getByTestId('storage-alert-close').click();

  // Locked it still says so, and its button is off. A tap is no answer, and other presses work beside it.
  await phone.getByTestId('phone-lock').click();
  await expect(waits.getByTestId('show-new-values')).toBeDisabled();
  await unlock(phone);
  expect(sent).toEqual([]);
  await waits.getByTestId('show-new-values').click();
  await card(phone).getByTestId('live-block-play').click();
  await expect(card(phone).getByTestId('live-card-state')).toHaveText(/^On air/);
  await expect(waits).toContainText('Player keeps its old values');

  // The hold: the new name is on the output, the broken cell keeps its text, and the line goes on both screens.
  await hold(phone, 'show-new-values');
  await expect(waits).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(shown).toContain('Bo Chen');
  expect(await shown()).toContain('Goalkeeper');
  await expect(page.getByTestId('old-values-note')).toHaveCount(0, { timeout: 20_000 });
  expect(sent.filter((url) => !url.startsWith('rpc/control_send'))).toEqual(['rpc/control_source_let_go']);
  // The computer's reads go on from there: nothing waits again, and the repair arrives.
  sheet.csv = 'Name,Value\nName,Bo Chen\nLine,Forward\n';
  await expect.poll(shown, { timeout: 40_000 }).toContain('Forward');
  await expect(waits).toHaveCount(0);

  // A press that is not answered in ten seconds is over, and says that nobody knows.
  sheet.csv = 'Name,Value\nName,Ann Lee\nLine,#REF!\n';
  await expect(waits).toContainText('until B3 (#REF!) is fixed.', { timeout: 40_000 });
  await phone.route('**/rpc/control_source_*', () => {});
  await hold(phone, 'show-new-values');
  await expect(phone.getByTestId('phone-line')).toHaveText('Not confirmed: Show the new values. Look at the output.', { timeout: 15_000 });
  await expect(waits).toContainText('Last heard: ', { timeout: 15_000 });
  await phone.unrouteAll({ behavior: 'ignoreErrors' });
  expect(await shown()).toContain('Bo Chen');
  await phone.context().close();
  await air.context().close();
});

test('a press cut off never comes late, an Out beside it still lands, and a stranger gets nothing', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { id, output } = await publishHomeIce(page, true);
  const air = await openOutput(browser, output);
  const { phone } = await openLink(browser, id);
  const read = dataRead(phone);
  await signInThere(phone);
  await unlock(phone);
  await read;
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
  await asksWhileUnread(phone, phone.getByTestId('phone-line'), goal, () => scoreOn(air));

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

test('a phone draws a page of the dashboard: its cards and rows, what is up elsewhere, and a change of page sends nothing', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { id, output } = await publishHomeIce(page);
  await page.evaluate(async (showId) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const error = m.setDashboard(showId, true).error ?? m.writeShowChange(showId, (s) => {
      const cue = (label: string) => s.cues!.find((c) => c.label === label)!.id;
      const score = s.graphics.find((g) => g.name === 'Score and clock')!.id;
      const of = (pageId: string, name: string, buttons: { id: string; kind: 'cue' | 'folder' | 'control'; target: string; control?: string }[]) => ({ id: pageId, name, groups: [{ id: `${pageId}-g`, name: '', size: 'm' as const, buttons }] });
      return {
        ...s,
        cues: s.cues!.map((c) => (c.label === 'Commentators' ? { ...c, askFirst: true as const } : c)),
        dashboardPages: [
          of('game', 'Game', [{ id: 'b1', kind: 'cue', target: cue('Penalty') }, { id: 'b2', kind: 'control', target: score, control: 'goalA' }, { id: 'b3', kind: 'folder', target: 'elsewhere' }, { id: 'b6', kind: 'cue', target: cue('League table') }]),
          of('studio', 'Studio with a rather long name for a small phone', [{ id: 'b4', kind: 'cue', target: cue('Commentators') }, { id: 'b5', kind: 'cue', target: cue('League table') }]),
        ],
      };
    }).error;
    if (error) throw new Error(error);
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
    await (await __noacgImport('/src/backend/syncController.ts')).syncNow();
  }, id);
  const air = await openOutput(browser, output);
  const { phone, sent } = await openLink(browser, id);
  await signInThere(phone);
  const names = phone.getByTestId('phone-row').locator('.phone-row-name');
  const pick = phone.getByTestId('phone-page-pick');
  // Something is pinned, so the phone starts as before. Locked, the list works.
  await expect(pick).toHaveValue('pinned', { timeout: 40_000 });
  await expect(names).toHaveText(['Goal! Team 1', 'Goal! Team 2', 'Goal', 'Penalty']);
  await pick.selectOption('game');
  await expect(names).toHaveText(['Penalty', 'League table']);
  await expect(card(phone)).toHaveCount(1);
  await expect(phone.getByText('More on the computer.')).toBeVisible();
  await expect(row(phone, 'Penalty').getByTestId('phone-play')).toBeDisabled();
  for (const width of [360, 390, 430]) {
    await phone.setViewportSize({ width, height: 664 });
    for (const to of ['game', 'studio']) {
      await pick.selectOption(to);
      expect(await misplaced(phone), `${to}, ${width} px`).toEqual([]);
      const box = (await pick.boundingBox())!;
      expect(Math.min(box.width, box.height), 'the list takes a finger').toBeGreaterThanOrEqual(44);
    }
  }
  expect(sent, 'nothing of this is sent').toEqual([]);

  // A cue that asks first: a short press has the line, and another page takes that away.
  await unlock(phone);
  await row(phone, 'Commentators').getByTestId('phone-play').click();
  await expect(phone.getByTestId('first-ask')).toContainText('Hold for one second to take “Commentators”');
  await pick.selectOption('game');
  await expect(phone.getByTestId('first-ask')).toHaveCount(0);
  await pick.selectOption('studio');
  const play = (await row(phone, 'Commentators').getByTestId('phone-play').boundingBox())!;
  await phone.mouse.move(play.x + play.width / 2, play.y + play.height / 2);
  await phone.mouse.down();
  await phone.waitForTimeout(400);
  await pick.selectOption('game');
  await phone.waitForTimeout(1_200);
  await phone.mouse.up();
  // All out is held while the page changes.
  const allOut = (await phone.getByTestId('verb-out-all').boundingBox())!;
  await phone.mouse.move(allOut.x + allOut.width / 2, allOut.y + allOut.height / 2);
  await phone.mouse.down();
  await phone.waitForTimeout(400);
  await pick.selectOption('studio');
  await phone.waitForTimeout(1_200);
  await phone.mouse.up();
  expect(sent).toEqual([]);

  // Held for its second it goes, and on another page it is up elsewhere, with its Out.
  await phone.mouse.move(play.x + play.width / 2, play.y + play.height / 2);
  await phone.mouse.down();
  await expect(row(phone, 'Commentators').getByTestId('phone-row-state')).toHaveText('On air');
  await phone.mouse.up();
  await expect.poll(() => plays(air)).toBe('1');
  await pick.selectOption('game');
  await expect(phone.getByRole('heading', { name: 'Also on air' })).toBeVisible();
  await phone.getByTestId('phone-row').last().getByTestId('phone-out').click();
  await expect(onAir(page)).toContainText('nothing on air');

  // A Play with no answer yet: its page is left, and its Out stays in reach.
  await phone.route('**/rpc/control_send_seq', async (route) => {
    if (/"play"/.test(route.request().postData() ?? '')) await new Promise((r) => setTimeout(r, 4_000));
    await route.continue().catch(() => undefined);
  });
  await row(phone, 'Penalty').getByTestId('phone-play').click();
  await expect(row(phone, 'Penalty').getByTestId('phone-row-state')).toHaveText('Sending');
  await pick.selectOption('studio');
  const late = phone.getByTestId('phone-row').last();
  await expect(late.getByTestId('phone-row-state')).toHaveText('Sending');
  await expect(late.getByTestId('phone-out')).toBeEnabled();
  await late.getByTestId('phone-out').click();
  await phone.waitForTimeout(6_000);
  await expect(onAir(page)).toContainText('nothing on air');
  await phone.unrouteAll({ behavior: 'ignoreErrors' });

  // The choice stays on this phone. A page that is gone brings the pins, wherever it was named.
  await phone.goto(`/app#/phone/${encodeURIComponent(id)}`);
  await phone.reload();
  await expect(pick).toHaveValue('studio', { timeout: 40_000 });
  await phone.goto(`/app#/phone/${encodeURIComponent(id)}/gone`);
  await expect(pick).toHaveValue('pinned', { timeout: 40_000 });

  // The address changes under a question: it goes.
  await pick.selectOption('studio');
  await unlock(phone);
  await row(phone, 'Commentators').getByTestId('phone-play').click();
  await expect(phone.getByTestId('first-ask')).toBeVisible();
  await phone.evaluate((showId) => { location.hash = `#/phone/${encodeURIComponent(showId)}/game`; }, id);
  await expect(pick).toHaveValue('game');
  await expect(phone.getByTestId('first-ask')).toHaveCount(0);

  // The computer turns the rows round while a finger is down on one. It lifts over the other, and nothing is sent.
  const before = sent.length;
  const change = async (what: 'turn' | 'remove') => {
    await page.evaluate(async ([showId, what]) => {
      const m = await __noacgImport('/src/model/shows.ts');
      m.writeShowChange(showId, (s) => ({ ...s, dashboardPages: what === 'remove' ? s.dashboardPages!.filter((p) => p.id !== 'game') : s.dashboardPages!.map((p) => ({ ...p, groups: p.groups.map((g) => ({ ...g, buttons: [...g.buttons].reverse() })) })) }));
      await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
      await (await __noacgImport('/src/backend/syncController.ts')).syncNow();
    }, [id, what] as const);
    return () => phone.evaluate(async () => { await (await __noacgImport('/src/backend/syncController.ts')).syncNow(); });
  };
  const play1 = row(phone, 'League table').getByTestId('phone-play');
  await play1.scrollIntoViewIfNeeded();
  const finger = await phone.context().newCDPSession(phone);
  const spot = (await play1.boundingBox())!;
  const at = { x: spot.x + spot.width / 2, y: spot.y + spot.height / 2 };
  const turned = await change('turn');
  await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await turned();
  await expect(names).toHaveText(['League table', 'Penalty']);
  expect(await phone.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.phone-row')?.textContent, at), 'the other row is there now').toContain('Penalty');
  await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await phone.waitForTimeout(1_500);
  expect(sent).toHaveLength(before);
  // The same finger on a row that stays is a press.
  await phone.touchscreen.tap(at.x, at.y);
  await expect(row(phone, 'Penalty').getByTestId('phone-row-state')).toHaveText('On air');
  await row(phone, 'Penalty').getByTestId('phone-out').tap();
  await expect(onAir(page)).toContainText('nothing on air');

  // The page that is drawn is removed on the computer, then the dashboard is turned off: the pins, and nothing is sent.
  const after = sent.length;
  await (await change('remove'))();
  await expect(pick).toHaveValue('pinned');
  await page.evaluate(async (showId) => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.setDashboard(showId, false);
    await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    await (await __noacgImport('/src/backend/syncController.ts')).syncNow();
  }, id);
  await phone.evaluate(async () => (await __noacgImport('/src/backend/syncController.ts')).syncNow());
  await expect(pick).toHaveCount(0);
  await expect(names).toHaveText(['Goal! Team 1', 'Goal! Team 2', 'Goal', 'Penalty']);
  expect(sent).toHaveLength(after);
  await phone.context().close();
  await air.context().close();
});
