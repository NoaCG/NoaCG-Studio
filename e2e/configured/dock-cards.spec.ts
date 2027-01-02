// THE PINNED LIVE CONTROLS IN THE LIVE DOCK (docs/work-specs/obs-scene-operations/spec.md AC-11) on a
// real backend: the production page on one screen, the dock at OBS's 300 px on another, and an output.
// Only a real backend orders two screens' presses and keeps a press that comes late. The presses' age and
// the double press are scripts/phone-presses.test.mjs, the layout e2e/live-dock-layout.spec.ts.
// covers: src/components/home/LiveDock.tsx, src/components/home/LiveCard.tsx, src/components/home/CueActions.tsx
// covers: src/components/home/ProductionPage.tsx, src/control/phonePresses.ts, src/control/publicationAsk.ts, src/components/home/useHeldPublication.ts

import { expect, test, type Browser, type Page, type Route } from '@playwright/test';
import { installDoor } from '../_door';
import { E2E_EMAIL, E2E_PASSWORD, haveCreds, signInAs } from './_helpers';
import { asksWhileUnread, dataRead, hold, openOutput, plays, publishHomeIce, SCORE, scoreOn } from './_homeIce';

test.beforeEach(({ context }) => installDoor(context));
test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset - configured-mode spec');

async function openDock(browser: Browser, id: string, permanent = false): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 300, height: 900 } });
  await installDoor(context);
  const dock = await context.newPage();
  await signInAs(dock, E2E_EMAIL, E2E_PASSWORD);
  const read = dataRead(dock);
  await dock.goto(permanent ? '/app#/dock' : `/app#/dock/${encodeURIComponent(id)}`);
  if (permanent) await dock.locator(`[data-testid="dock-home-choice"][data-id="${id}"]`).click({ timeout: 60_000 });
  await expect(dock.getByTestId('dock-cards')).toBeVisible({ timeout: 60_000 });
  // A new device can read the account before the publish has reached it. The dock then takes nothing until
  // it has asked the server (#4989).
  await expect(dock.getByTestId('dock-checking')).toHaveCount(0, { timeout: 30_000 });
  await expect(dock.getByTestId('dock-unpublished')).toHaveCount(0, { timeout: 30_000 });
  await read;
  return dock;
}
const scoreRow = (dock: Page) => dock.getByTestId('dock-cue').filter({ has: dock.getByText(SCORE, { exact: true }) });
const goalOf = (dock: Page) => dock.getByTestId('live-block').getByRole('button', { name: /^Goal/ }).first();
/** Where the row stands under the top of the cards, whose height this is about: the line of a connected
 *  sheet stands above them, and its "checked 16 s ago" may wrap by itself (#4940). */
const takeTop = (dock: Page) => scoreRow(dock).getByTestId('dock-take').evaluate((el) => el.getBoundingClientRect().top - document.querySelector('[data-testid="dock-cards"]')!.getBoundingClientRect().top);
const line = (dock: Page) => dock.getByTestId('dock-card-line');

test('the dock runs the pinned score buttons: one press one goal, both screens count, a reset takes a hold', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { id, output } = await publishHomeIce(page);
  const air = await openOutput(browser, output);
  const dock = await openDock(browser, id);
  // Only what is pinned, with the card's own Play, Out and tools left to the rows and the page.
  await expect(dock.getByTestId('live-block')).toHaveCount(1);
  for (const id of ['live-block-play', 'live-block-out', 'live-pin', 'cue-actions-arrange', 'cue-actions-reset']) await expect(dock.getByTestId(id)).toHaveCount(0);
  await expect(goalOf(dock)).toBeDisabled();

  // Going on air moves no button under the card.
  const at = () => takeTop(dock);
  const y = await at();
  await scoreRow(dock).getByTestId('dock-take').click();
  await expect(scoreRow(dock)).toHaveAttribute('data-on', 'true', { timeout: 30_000 });
  await expect(goalOf(dock)).toBeEnabled({ timeout: 15_000 });
  expect(await at()).toBe(y);

  // As narrow as OBS makes a dock, every button of the card is inside it, with its whole label.
  for (const width of [80, 120, 200, 300]) {
    await dock.setViewportSize({ width, height: 900 });
    const cut = await dock.getByTestId('live-block').locator('button').evaluateAll((all, w) => all.filter((b) => {
      const r = b.getBoundingClientRect();
      return r.left < 0 || r.right > w || r.height < 24 || b.scrollWidth > b.clientWidth + 1;
    }).map((b) => `${b.textContent} ${b.scrollWidth}/${b.clientWidth}`), width);
    expect.soft(cut, `${width} px`).toEqual([]);
  }

  // A double click is one goal, and the figure is the one that was answered.
  await goalOf(dock).dblclick();
  await expect.poll(() => scoreOn(air)).toBe('1');
  await expect(dock.locator('.pd-card-value').first()).toHaveText('1');
  await dock.waitForTimeout(1_000);
  expect(await scoreOn(air)).toBe('1');
  // The production page shows it, and its own plus counts on from there.
  const there = page.getByTestId('live-stack').locator('.pd-card-value').first();
  await expect(there).toHaveText('1');
  await page.getByTestId('live-stack').getByRole('button', { name: 'Goal NPI' }).click();
  await expect.poll(() => scoreOn(air)).toBe('2');
  await expect(dock.locator('.pd-card-value').first()).toHaveText('2');
  await dock.getByTestId('live-number-f1-down').click();
  await expect.poll(() => scoreOn(air)).toBe('1');

  // What the graphic calls destructive: a double click sends nothing, a hold does.
  const sent: string[] = [];
  dock.on('request', (r) => { if (/\/rpc\/control_send/.test(r.url())) sent.push(r.url()); });
  await dock.getByTestId('live-block').getByRole('button', { name: /Start clock/ }).click();
  const destructive = dock.locator('.pd-card .destructive').first();
  const name = (await destructive.getAttribute('data-testid'))!;
  await expect(destructive).toBeEnabled({ timeout: 15_000 });
  await expect(line(dock)).toHaveText('');
  sent.length = 0;
  await destructive.dblclick();
  await dock.waitForTimeout(1_500);
  expect(sent).toEqual([]);
  await hold(dock, name);
  await expect.poll(() => sent.length).toBe(1);

  // Unpinned while the pointer rests in the dock: the card keeps its room and answers nothing. It goes, and
  // comes back pinned again, once the pointer has left.
  const height = await takeTop(dock);
  await scoreRow(dock).getByTestId('dock-out').hover();
  await page.getByTestId('live-stack').getByTestId('live-pin').first().click();
  await expect(dock.locator('.live-dock-card')).toHaveAttribute('inert', '', { timeout: 60_000 });
  expect(await takeTop(dock)).toBe(height);
  // The dock fills its page, so the pointer leaves it only with the page.
  await dock.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    document.querySelector('[data-testid="live-dock"]')!.dispatchEvent(new PointerEvent('pointerleave'));
  });
  await expect(dock.getByTestId('dock-cards')).toHaveCount(0);
  await expect(dock.getByTestId('dock-cards-none')).toBeVisible();
  await page.getByTestId('cue-list').getByText(SCORE, { exact: true }).click();
  await page.getByTestId('live-stack').getByTestId('live-pin').first().click();
  await expect(dock.getByTestId('live-block')).toHaveCount(1, { timeout: 60_000 });

  // Folded, and still folded after a reload.
  await dock.getByTestId('dock-cards-fold').click();
  await expect(dock.getByTestId('live-block')).toHaveCount(0);
  await dock.reload();
  await expect(dock.getByTestId('dock-cards')).toBeVisible({ timeout: 60_000 });
  await expect(dock.getByTestId('live-block')).toHaveCount(0);
  await dock.context().close();
  await air.context().close();
});

for (const bound of [false, true]) {
  test(`a goal cut off in the dock never comes late, and an Out beside it still lands (${bound ? 'a score from the production data' : 'the graphic\'s own score'})`, async ({ page, browser }) => {
    test.setTimeout(240_000);
    const { id, output } = await publishHomeIce(page, bound);
    const air = await openOutput(browser, output);
    const dock = await openDock(browser, id, true);
    await scoreRow(dock).getByTestId('dock-take').click();
    await expect(goalOf(dock)).toBeEnabled({ timeout: 30_000 });

    // Nothing the dock sends arrives, and the browser has not noticed.
    await dock.route('**/rest/v1/rpc/**', (route) => route.abort());
    await goalOf(dock).click();
    await expect(dock.locator('.pd-card-value').first(), 'no figure before its answer').toHaveText('0');
    // Until it has its answer, no other production can take the dock.
    await dock.getByTestId('dock-switch-open').click();
    await expect(dock.getByTestId('dock-switch-refused')).toContainText('still being sent or is not confirmed');
    await expect(line(dock)).toHaveText('Not confirmed: Goal NPI. Look at the output.', { timeout: 15_000 });
    // A second goal, and an Out pressed while it has no answer: the Out lands as the way opens.
    await goalOf(dock).click();
    await scoreRow(dock).getByTestId('dock-out').click();
    await dock.waitForTimeout(1_000);
    await dock.unrouteAll({ behavior: 'ignoreErrors' });
    await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air', { timeout: 30_000 });

    // Offline a press does not even start.
    await scoreRow(dock).getByTestId('dock-take').click();
    await expect(goalOf(dock)).toBeEnabled({ timeout: 30_000 });
    const score = await scoreOn(air);
    await dock.context().setOffline(true);
    await expect(goalOf(dock)).toBeDisabled();
    await expect(line(dock)).toHaveText('No connection. Nothing can be sent.');
    await dock.context().setOffline(false);
    await expect(goalOf(dock)).toBeEnabled({ timeout: 60_000 });
    await dock.waitForTimeout(30_000);
    expect(await scoreOn(air), 'no goal came late').toBe(score);
    expect(score === '0' || score === '1').toBe(true);
    await goalOf(dock).click();
    await expect.poll(() => scoreOn(air)).toBe(String(Number(score) + 1));
    await asksWhileUnread(dock, line(dock), goalOf(dock), () => scoreOn(air));
    await dock.context().close();
    await air.context().close();
  });
}

test('Update in the dock sends the text saved on the production page to the cue that is on air, and nothing else', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { id, output } = await publishHomeIce(page);
  const air = await openOutput(browser, output);
  const dock = await openDock(browser, id);
  const says = dock.getByTestId('dock-update-says');
  const press = dock.getByTestId('dock-update-press');
  await expect(says).toHaveText('No changed text to send');
  await expect(press).toBeDisabled();
  // Placed by a preset and made smaller before its Take: the same place asked for again stops no text.
  await page.evaluate(async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const show = m.loadShows().find((s) => s.id === id)!;
    const graphic = show.graphics.find((g) => g.name === 'Score and clock')!;
    const { error } = m.setCueAdjust(id, show.cues!.find((c) => c.sourceId === graphic.id)!.id, { place: 'tr', scale: 0.8 });
    if (error) throw new Error(error);
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
  }, id);
  await expect.poll(() => dock.evaluate(async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)?.cues?.some((c) => c.adjust?.scale === 0.8), id), { timeout: 60_000 }).toBe(true);
  // Loaded again, so the page that takes it draws from that place.
  await dock.reload();
  await expect(scoreRow(dock)).toBeVisible({ timeout: 60_000 });
  await scoreRow(dock).getByTestId('dock-take').click();
  await expect(goalOf(dock)).toBeEnabled({ timeout: 30_000 });

  /** Save a text of the score cue on the computer, as its editor does, without sending it. */
  const save = (values: Record<string, string>) =>
    page.evaluate(async ({ id, values }) => {
      const m = await __noacgImport('/src/model/shows.ts');
      const show = m.loadShows().find((s) => s.id === id)!;
      const graphic = show.graphics.find((g) => g.name === 'Score and clock')!;
      const cue = show.cues!.find((c) => c.sourceId === graphic.id)!;
      const { error } = m.updateShowCueChecked(id, cue.id, { values });
      if (error) throw new Error(error);
      const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
      if (failure) throw new Error(failure);
      return cue.values;
    }, { id, values });
  const names = async () => {
    for (const f of air.frames()) if (await f.locator('#much1').count().catch(() => 0)) return f.locator('body').innerText();
    return '';
  };
  /** With what the dock says of its last press, so a failure tells a refusal from a lost one. */
  const onAir = async () => `${await names()}\nThe dock's line: ${await line(dock).textContent()}`;
  const before = await save({ f0: 'TAPPARA' });
  expect(before.f0).not.toBe('TAPPARA');
  await expect(says).toHaveText('A changed text waits', { timeout: 60_000 });
  await expect(says).toContainText('TAPPARA', { timeout: 60_000 });
  expect(await names(), 'nothing goes by itself').not.toContain('TAPPARA');
  const y = await takeTop(dock);
  await expect(press).toBeEnabled();
  await press.click();
  await expect.poll(onAir).toContain('TAPPARA');
  await expect(says).toHaveText('No changed text to send', { timeout: 15_000 });
  expect(await takeTop(dock)).toBe(y);

  // A figure saved otherwise than air has it could be a goal whose save is on its way.
  await save({ f1: '7' });
  await expect(says).toContainText('differs. Use the production page.', { timeout: 60_000 });
  await expect(press).toBeDisabled();
  // A text beside it goes alone, and right after a goal it takes nothing back.
  await save({ f0: 'KALPA' });
  await expect(says).toContainText('KALPA', { timeout: 60_000 });
  await expect(press).toBeEnabled();
  await goalOf(dock).click();
  await expect(dock.locator('.pd-card-value').first()).toHaveText('1');
  // The goal's own save makes the figures agree. The text still waits, its button did not go grey (#5053), and
  // the press goes at once: a click that waits for the button would hide one that did.
  await expect.poll(() => dock.evaluate(async (id) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === id)?.cues?.find((c) => c.values.f0 === 'KALPA')?.values.f1, id), { intervals: [50] }).toBe('1');
  expect(await dock.evaluate(() => [document.querySelector('[data-testid="dock-update-says"]')!.textContent, document.querySelector<HTMLButtonElement>('[data-testid="dock-update-press"]')!.disabled])).toEqual([expect.stringContaining('KALPA'), false]);
  await press.click({ timeout: 2_000 });
  await expect.poll(onAir).toContain('KALPA');
  await expect.poll(() => scoreOn(air)).toBe('1');
  await save({ f1: '1', f0: 'ILVES' });
  await expect(says).toContainText('ILVES', { timeout: 60_000 });

  // Nothing is known of air while the way is closed, and the name never reads as gone.
  await expect(press).toBeEnabled();
  await dock.context().setOffline(true);
  await expect(press).toBeDisabled();
  await expect(says).toHaveText('Cannot see what is on air');
  await dock.evaluate(() => {
    const said: string[] = ((window as unknown as { __said: string[] }).__said = []);
    new MutationObserver(() => said.push(document.querySelector('[data-testid="dock-update-says"]')!.textContent!)).observe(document.querySelector('[data-testid="dock-update"]')!, { subtree: true, childList: true, characterData: true });
  });
  await dock.context().setOffline(false);
  await expect(press).toBeEnabled({ timeout: 60_000 });
  const said = await dock.evaluate(() => (window as unknown as { __said: string[] }).__said);
  expect(said).toContain('A changed text waits');
  expect(said).not.toContain('No changed text to send');

  // Cut off, an Update ends unconfirmed, never comes late, and stands in no Out's way.
  await dock.route('**/rest/v1/rpc/**', (route) => route.abort());
  await expect(press).toBeEnabled({ timeout: 60_000 });
  await press.click();
  await expect(line(dock)).toContainText('Not confirmed: Update', { timeout: 15_000 });
  await dock.unrouteAll({ behavior: 'ignoreErrors' });
  await dock.waitForTimeout(15_000);
  expect(await names()).not.toContain('ILVES');
  await scoreRow(dock).getByTestId('dock-out').click();
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air', { timeout: 30_000 });
  await expect(says).toHaveText('No changed text to send');
  await dock.context().close();
  await air.context().close();
});

test('an output whose live channel never opens: the dock and the phone page say that commands are slow, and the Take still airs once', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { id, output } = await publishHomeIce(page);
  const dock = await openDock(browser, id);
  const phone = await dock.context().newPage();
  await phone.goto(`/app#/phone/${encodeURIComponent(id)}`);
  await expect(phone.getByTestId('phone-unlock')).toBeEnabled({ timeout: 60_000 });
  await expect(dock.getByTestId('dock-late')).toHaveCount(0);
  const y = await takeTop(dock);
  const air = await (await browser.newContext()).newPage();
  await air.routeWebSocket(/\/realtime\/v1\//, () => {});
  await air.goto(`/output?production=${encodeURIComponent(output)}`);
  await expect(dock.getByTestId('dock-late')).toContainText('Commands slow', { timeout: 60_000 });
  await expect(phone.getByTestId('phone-line')).toHaveText('Commands slow', { timeout: 60_000 });
  await expect(phone.getByTestId('phone-line')).toHaveClass('status-warn');
  expect(await takeTop(dock)).toBe(y);
  // The output says it once it holds the show; then the press is only late.
  await scoreRow(dock).getByTestId('dock-take').click();
  await expect(goalOf(dock)).toBeEnabled({ timeout: 30_000 });
  await expect.poll(() => plays(air), { timeout: 45_000 }).toBe('1');
  await dock.context().close();
  await air.context().close();
});

test('a dock whose copy is from before the publish takes nothing until it knows, and opens with a word when the server does not answer (#4989)', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const { id, output } = await publishHomeIce(page, true);
  const air = await openOutput(browser, output);
  /** A dock that read the account a moment before the publish reached it. `answer` is what its question gets. */
  const early = async (answer: (route: Route) => Promise<void>) => {
    const context = await browser.newContext({ viewport: { width: 300, height: 900 } });
    await installDoor(context);
    const dock = await context.newPage();
    await dock.route(/\/rest\/v1\/documents\?/, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const response = await route.fetch();
      const body = (await response.text()).replace(/"(hostedSlug|outputSlug|joinSlug|presenterSlug)":\s*"[^"]*",/g, '');
      return route.fulfill({ response, body });
    });
    await dock.route(/\/rest\/v1\/control_shows\?select=slug.*published_rev/, answer);
    await signInAs(dock, E2E_EMAIL, E2E_PASSWORD);
    await dock.goto(`/app#/dock/${encodeURIComponent(id)}`);
    return dock;
  };

  let answerNow = () => {};
  const held = new Promise<void>((resolve) => { answerNow = resolve; });
  const dock = await early(async (route) => { await held; await route.continue(); });
  await expect(dock.getByTestId('dock-checking')).toHaveText('Checking show', { timeout: 60_000 });
  await expect(scoreRow(dock).getByTestId('dock-take')).toBeDisabled();
  await expect(dock.getByTestId('live-number-f1-up').first()).toBeDisabled();
  await expect(goalOf(dock)).toBeDisabled();
  const y = await takeTop(dock);
  answerNow();
  await expect(dock.getByTestId('dock-checking')).toHaveCount(0, { timeout: 30_000 });
  await expect(dock.getByTestId('dock-unpublished')).toHaveCount(0);
  expect(await takeTop(dock)).toBe(y);
  await scoreRow(dock).getByTestId('dock-take').click();
  await expect.poll(() => plays(air), { timeout: 30_000 }).toBe('1');
  await scoreRow(dock).getByTestId('dock-out').click();
  await expect(goalOf(dock)).toBeDisabled({ timeout: 30_000 });
  // The dock reads its records again now and then, and a read under way must not fail the test as its page goes.
  await dock.unrouteAll({ behavior: 'ignoreErrors' });
  await dock.context().close();

  // The read fails: open, with the reason; asked again, it finds the show and says what the Take was.
  let fails = true;
  const cut = await early((route) => (fails ? route.abort() : route.continue()));
  await expect(cut.getByTestId('production-note')).toContainText('did not answer', { timeout: 60_000 });
  await expect(cut.getByTestId('dock-unpublished')).toBeVisible();
  await scoreRow(cut).getByTestId('dock-take').click();
  await expect(cut.getByTestId('live-card-state').first()).toHaveText('Up, not live');
  fails = false;
  await expect(cut.getByTestId('production-note')).toContainText('never went on air', { timeout: 40_000 });
  await expect(cut.getByTestId('live-card-state').first()).toHaveText('Off air', { timeout: 30_000 });
  expect(await plays(air), 'nothing of it aired').toBe('1');

  // Unpublished afterwards: it asks once more and works as a show that is not published.
  await cut.evaluate(async (show) => {
    await (await __noacgImport('/src/control/hostedControl.ts')).unpublishControlShow(show);
    const S = await __noacgImport('/src/model/shows.ts');
    S.setShowHostedSlug(show, undefined);
    S.setShowOutputSlug(show, undefined);
    window.dispatchEvent(new Event('spx-data-changed'));
  }, id);
  await expect(cut.getByTestId('dock-unpublished')).toBeVisible({ timeout: 60_000 });
  await expect(cut.getByTestId('dock-checking')).toHaveCount(0);
  await scoreRow(cut).getByTestId('dock-take').click();
  await expect(cut.getByTestId('live-card-state').first()).toHaveText('Up, not live');

  // The same record on the device as the dock opens again, still signing in: nothing is taken until then.
  await cut.evaluate(async () => {
    await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    const key = Object.keys(localStorage).find((k) => k.endsWith('-auth-token'))!;
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), expires_at: 1 }));
  });
  let signNow = () => {};
  const signing = new Promise<void>((resolve) => { signNow = resolve; });
  await cut.route(/\/auth\/v1\/token/, async (route) => { await signing; await route.continue(); });
  await cut.reload();
  await expect(cut.getByTestId('dock-checking')).toHaveText('Checking show', { timeout: 60_000 });
  await expect(cut.getByTestId('dock-unpublished')).toHaveCount(0);
  await expect(scoreRow(cut).getByTestId('dock-take')).toBeDisabled();
  signNow();
  await expect(cut.getByTestId('dock-unpublished')).toBeVisible({ timeout: 30_000 });
  await expect(scoreRow(cut).getByTestId('dock-take')).toBeEnabled();
  await cut.unrouteAll({ behavior: 'ignoreErrors' });
  await cut.context().close();
  await air.context().close();
});
