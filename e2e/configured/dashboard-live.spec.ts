// THE DASHBOARD'S BUTTONS ON A PUBLISHED SHOW (docs/work-specs/dashboard-pages/board-rules.md B4 and
// press-rules.md): two computers and an output on a real backend. Only there does a button wait for the
// log after a reload or a hidden tab, follow another screen's cue, lose the answer of a Take, and share a folder's Take. The rules of
// each state are scripts/button-press.test.mjs; here they are read off the button and the output.
// covers: src/components/home/{Dashboard,ProductionPage}.tsx, src/components/home/useBoardPresses.ts, src/control/{buttonPress,takesOut,folderPlayout,listButton,boardVerbs}.ts, src/components/home/{ListKey,VerbKey,DashboardList}.tsx

import { expect, test, type Browser, type Page } from '@playwright/test';
import { installDoor } from '../_door';
import { publishProduction } from '../_publish';
import { clearPublishedShows, haveCreds, readyOf, signIn, watchLogReads } from './_helpers';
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

test('a button on air follows both computers and the output, waits for the log after a reload and a hidden tab, an Out beats a Take that got no answer, and a folder taken off by one never goes on from the other', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const logRead = await watchLogReads(page);
  await page.addInitScript(() => {
    const live = window as unknown as { __sockets: WebSocket[]; __joined: boolean };
    const all: WebSocket[] = (live.__sockets = []);
    const Real = window.WebSocket;
    window.WebSocket = class extends Real {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (!String(url).includes('/realtime/')) return;
        all.push(this);
        // The numbered log's channel is joined.
        this.addEventListener('message', ({ data }) => {
          if (typeof data === 'string' && data.includes('realtime:seq-') && data.includes('"phx_reply"') && data.includes('"ok"')) live.__joined = true;
        });
      }
    };
  });
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await page.goto('/app#/new');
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
    // A folder that plays as one, its second graphic eight seconds behind the first.
    const pair = ['Commentators', 'Score and clock'].map((label) => m.loadShows().find((s) => s.id === id)!.cues!.find((cue) => cue.label === label)!.id);
    const made = m.addFolderFromSelection(id, pair, 'Welcome');
    const error = m.setFolderMode(id, made.folderId!, 'together').error ?? m.setCueDelay(id, pair[1], 8_000).error ?? m.setDashboard(id, true).error;
    if (error) throw new Error(error);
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
  // Added on one computer, it is there on the other, which starts on the rundown (AC-12).
  await expect(other.getByTestId('view-rundown')).toHaveAttribute('aria-pressed', 'true', { timeout: 60_000 });
  await other.getByTestId('view-dashboard').click();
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
  // The reload's own reads are in first: one still out would answer for the hidden tab's.
  await logRead();
  logOpen = new Promise<void>((go) => { letLog = go; });
  const wake = () => page.evaluate(() => {
    for (const now of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => now });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
  await wake();
  await looks(page, 'Table 2', 'last');
  await looks(page, 'Table 1', 'checking');
  letLog();
  await looks(page, 'Table 2', 'air');
  // Only a read asked after it woke up counts: one that was out before, and is answered after, tells what was (#5252).
  const gates: (() => void)[] = [];
  let holding = true;
  await page.route(/\/rpc\/control_tail/, async (route) => {
    if (holding) await new Promise<void>((go) => { gates.push(go); });
    await route.fallback();
  });
  await page.evaluate(async (outputSlug) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { readLogNow } = await __noacgImport('/src/control/hostedControl.ts');
    readLogNow(loadShows().find((s) => s.outputSlug === outputSlug)!.hostedSlug!);
  }, slug);
  await expect.poll(() => gates.length).toBe(1);
  await wake();
  await looks(page, 'Table 1', 'checking');
  gates[0]();
  await expect.poll(() => gates.length, 'the read asked at the wake').toBe(2);
  await page.waitForTimeout(500);
  await looks(page, 'Table 1', 'checking', 1_000);
  holding = false;
  gates[1]();
  await looks(page, 'Table 1', 'off');
  await looks(page, 'Table 2', 'air');
  // A lost connection that is back, first the live channel's own and then the computer's: nothing is known until
  // the log is read since.
  const release = () => { holding = false; gates.splice(0).forEach((go) => go()); };
  gates.length = 0;
  holding = true;
  await page.evaluate(() => {
    const live = window as unknown as { __sockets: WebSocket[]; __joined: boolean };
    live.__joined = false;
    live.__sockets.splice(0).forEach((s) => s.close());
  });
  await page.waitForFunction(() => (window as unknown as { __joined: boolean }).__joined, null, { timeout: 30_000 });
  await expect.poll(() => gates.length, 'the read asked since', { timeout: 40_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(2_000);
  await looks(page, 'Table 1', 'checking', 1_000);
  release();
  await looks(page, 'Table 1', 'off');
  await looks(page, 'Table 2', 'air');
  await page.waitForTimeout(6_000);
  holding = true;
  await page.context().setOffline(true);
  await looks(page, 'Table 1', 'checking');
  await page.context().setOffline(false);
  await expect.poll(() => gates.length, 'the read asked since', { timeout: 40_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1_000);
  await looks(page, 'Table 1', 'checking', 1_000);
  release();
  await looks(page, 'Table 1', 'off');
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

  // A FOLDER ON ITS BUTTON (folder-rules.md). Red on both while a part of it is up, and Out on the other computer
  // stops here what still waits: the second graphic never comes on.
  await page.waitForTimeout(1_000);
  await button(page, 'Welcome').click();
  await looks(page, 'Welcome', 'air');
  await looks(other, 'Welcome', 'air');
  await expect(button(other, 'Welcome')).toContainText('1 of 2 on air');
  await other.waitForTimeout(1_000);
  const entered = await plays(air);
  await button(other, 'Welcome').click();
  await looks(other, 'Welcome', 'off');
  await looks(page, 'Welcome', 'off');
  await expect(page.getByTestId('production-note')).toContainText('another screen took it off, so');
  await page.waitForTimeout(9_000);
  await looks(page, 'Score and clock', 'off', 1_000);
  expect(await plays(air)).toBe(entered);

  // The same while this computer has no connection: what waited stays off, also once it is back.
  await button(page, 'Welcome').click();
  await looks(other, 'Welcome', 'air');
  await page.context().setOffline(true);
  await other.waitForTimeout(1_000);
  await button(other, 'Welcome').click();
  await looks(other, 'Welcome', 'off');
  await page.waitForTimeout(8_500);
  await expect(button(page, 'Welcome')).not.toHaveAttribute('data-look', 'off');
  await page.context().setOffline(false);
  // Its late Take got no answer here, so this button goes on offering Out (press-rules R4), and one press settles it.
  await expect(button(page, 'Welcome')).toContainText('No reply', { timeout: 45_000 });
  await looks(page, 'Commentators', 'off', 30_000);
  await looks(other, 'Score and clock', 'off', 1_000);
  await page.waitForTimeout(1_000);
  await button(page, 'Welcome').click();
  await looks(page, 'Welcome', 'off');
  expect(await plays(air)).toBe(entered + 1);

  // Nobody ends it: all of it comes on, and Out here takes all of it off.
  await page.waitForTimeout(1_000);
  await button(page, 'Welcome').click();
  await expect(button(other, 'Welcome')).toHaveText('WelcomeOn air', { timeout: 20_000 });
  await looks(other, 'Score and clock', 'air');
  await button(page, 'Welcome').click();
  for (const name of ['Welcome', 'Commentators', 'Score and clock']) await looks(other, name, 'off');

  // A score counts from both computers, off air and on (quick-rules.md Q3 to Q6). Fill put the graphic's controls there.
  const score = (p: Page) => p.getByTestId('dashboard-group').and(p.getByLabel('Score and clock', { exact: true })).getByTestId('dashboard-figure').first();
  const reads = (p: Page, value: number, timeout = 20_000) => expect(score(p).locator('b')).toHaveText(String(value), { timeout });
  const at = Number(await score(page).locator('b').textContent());
  sent = 0;
  await score(page).getByTestId('dashboard-plus').click({ clickCount: 2 });
  await reads(page, at + 2);
  expect(sent, 'off air nothing is sent').toBe(0);
  await expect(async () => {
    await other.evaluate(() => window.dispatchEvent(new Event('focus')));
    await reads(other, at + 2, 4_000);
  }).toPass({ timeout: 80_000 });
  await button(page, 'Score and clock').click();
  await looks(other, 'Score and clock', 'air');
  const shows = (value: number) => expect.poll(async () => (await Promise.all(air.frames().map((f) => f.locator('body').innerText().catch(() => '')))).join(' ')).toMatch(new RegExp(`(^|\\D)${value}(\\D|$)`));
  await reads(other, at + 2);
  await score(other).getByTestId('dashboard-plus').click({ clickCount: 3 });
  await reads(page, at + 5);
  await score(page).getByTestId('dashboard-plus').click();
  await reads(other, at + 6);
  await shows(at + 6);
  await score(other).getByTestId('dashboard-minus').click();
  await reads(page, at + 5);
  await page.waitForTimeout(1_000);
  await button(page, 'Score and clock').click();
  await looks(other, 'Score and clock', 'off');
  // The points of both computers are saved and read by both, so that the list's part starts from one record.
  const syncs = (p: Page) => p.evaluate(async () => { await (await __noacgImport('/src/backend/syncController.ts')).syncNow(); });
  for (const p of [other, page, other]) await syncs(p);

  // One choice for two graphics (list-rules.md L6): made on one computer, sent from the other.
  const back = async (p: Page, seen: () => Promise<void>) => expect(async () => {
    await p.evaluate(() => window.dispatchEvent(new Event('focus')));
    await seen();
  }).toPass({ timeout: 80_000 });
  await page.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const id = decodeURIComponent(/#\/production\/([^/?#]+)/.exec(location.hash)![1]);
    m.importShowDataset(id, { header: ['Commentator 1', 'Short name 1', 'Score 1'], rows: [['Anna Row', 'ANN', '71'], ['Bea Row', 'BEA', '82'], ['Cleo Row', 'CLE', '93'], ['Dora Row', 'DOR', '71'], ['Eva Row', 'EVA', '64']] }, { name: 'Pairs' });
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
  });
  await page.getByTestId('dashboard-arrange').click();
  await page.getByTestId('dashboard-add-buttons').first().click();
  await page.getByTestId('arrange-lists-part').click();
  await page.getByTestId('arrange-add-list').filter({ hasText: 'Pairs' }).click();
  await page.getByTestId('dashboard-arrange').click();
  const list = (p: Page) => p.getByTestId('dashboard-list');
  const update = (p: Page) => list(p).getByTestId('dashboard-list-update');
  const waits = (p: Page, n: number) => expect(update(p).locator('b')).toHaveText(String(n), { timeout: 4_000 });
  const choose = async (p: Page, name: string) => {
    if (await p.getByTestId('dashboard-list-rows').count() === 0) await list(p).getByTestId('dashboard-list-open').click();
    await p.getByTestId('dashboard-list-row').filter({ hasText: name }).click();
    await expect(list(p)).toContainText(name);
  };
  const says = (text: string) => expect.poll(async () => (await Promise.all(air.frames().map((f) => f.locator('body').innerText().catch(() => '')))).join(' '), { timeout: 20_000 }).toContain(text);
  await choose(page, 'Anna Row');
  for (const name of ['Commentators', 'Score and clock']) {
    await button(page, name).click();
    await looks(other, name, 'air');
  }
  await says('Anna Row');
  await says('ANN');
  await back(other, () => expect(list(other)).toContainText('Anna Row', { timeout: 4_000 }));
  sent = 0;
  await choose(other, 'Bea Row');
  await back(page, () => waits(page, 2));
  await says('Anna Row');
  // Not chosen here, and another figure is on air: it asks once.
  await update(page).click();
  await expect(update(page)).toContainText('Press again');
  await expect(page.getByTestId('production-note')).toContainText('71 on air and 82 in the cue');
  expect(sent, 'neither a choice nor a question is sent').toBe(0);
  // The second half of a double click is no answer.
  await page.waitForTimeout(600);
  await update(page).click();
  await says('Bea Row');
  await says('BEA');
  expect(sent, 'one send for both').toBe(1);
  await waits(page, 0);
  await expect.poll(() => update(other).locator('b').textContent(), { timeout: 20_000 }).toBe('0');
  // Chosen and sent from one computer, and a point from the other in between stays off the chosen row.
  await choose(page, 'Cleo Row');
  await waits(page, 2);
  await score(other).getByTestId('dashboard-plus').click();
  await says('83');
  // The output can have the point before this computer has heard of it, and nothing could be asked about it then.
  await expect(score(page).locator('b')).toHaveText('83');
  await waits(page, 2);
  // The question stayed away here now and then (#5392): a failure says where the press was heard and what left the page.
  await page.evaluate(() => {
    const heard: string[] = ((window as unknown as { heard: string[] }).heard = []);
    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'blur']) {
      window.addEventListener(type, (e) => {
        const at = e instanceof PointerEvent ? document.elementFromPoint(e.clientX, e.clientY) : null;
        heard.push(`${Math.round(e.timeStamp)} ${type} ${at ? (at.closest<HTMLElement>('[data-board-button]')?.dataset.boardButton ?? at.className) : ''}`);
      }, true);
    }
  });
  await page.getByTestId('dashboard-list-rows').getByTestId('dashboard-list-update').click();
  await says('83');
  await expect.poll(async () => JSON.stringify({
    note: await page.getByTestId('production-note').textContent(),
    button: await update(page).first().innerText(),
    score: await score(page).locator('b').textContent(),
    sent,
    heard: await page.evaluate(() => (window as unknown as { heard: string[] }).heard),
  }), { timeout: 10_000 }).toContain('83 on air and 93 in the cue');
  await page.waitForTimeout(600);
  await page.getByTestId('dashboard-list-rows').getByTestId('dashboard-list-update').click();
  await says('Cleo Row');
  await says('93');
  await waits(page, 0);
  await page.keyboard.press('Escape');
  // A row chosen over a point heard from the other computer, whose save comes only then: the merge keeps the row,
  // and the next Take airs the row (#5305). This computer's own reads and saves wait meanwhile.
  for (const p of [page, other, page]) await syncs(p);
  const replaced = page.getByTestId('production-team-note');
  if (await replaced.count()) await replaced.getByRole('button', { name: 'OK' }).click();
  const waiting: (() => void)[] = [];
  let saves = false;
  await page.route(/\/rest\/v1\/(rpc\/)?documents/, async (route) => {
    if (!saves) await new Promise<void>((go) => { waiting.push(go); });
    await route.fallback();
  });
  await score(other).getByTestId('dashboard-plus').click();
  await expect(score(page).locator('b')).toHaveText('94', { timeout: 20_000 });
  // The older score of this computer does not wait to go over it (#5463).
  await waits(page, 0);
  await choose(page, 'Anna Row');
  await page.keyboard.press('Escape');
  await syncs(other);
  await page.waitForTimeout(1_000);
  await page.getByTestId('verb-out-all').click();
  for (const name of ['Commentators', 'Score and clock']) await looks(other, name, 'off');
  saves = true;
  waiting.forEach((go) => go());
  await syncs(page);
  await expect(list(page)).toContainText('Anna Row');
  await page.waitForTimeout(1_000);
  await expect(replaced, 'nothing of this computer was replaced').toHaveCount(0);
  await button(page, 'Score and clock').click();
  await looks(other, 'Score and clock', 'air');
  await says('ANN');
  await shows(71);
  await page.waitForTimeout(1_000);
  await button(page, 'Score and clock').click();
  await looks(other, 'Score and clock', 'off');
  // A row with the same figure as the one before, chosen while the other computer counts and saves first (#5372): the
  // count was for the old row, so it goes, and the one who counted is told. Nothing on the board moves for it.
  for (const p of [page, other, page]) await syncs(p);
  const before = other.getByTestId('production-team-note');
  if (await before.count()) await before.getByRole('button', { name: 'OK' }).click();
  saves = false;
  waiting.length = 0;
  await score(other).getByTestId('dashboard-plus').click();
  await expect(score(other).locator('b')).toHaveText('72');
  await choose(page, 'Dora Row');
  await page.keyboard.press('Escape');
  await syncs(other);
  const top = (await list(other).boundingBox())!.y;
  saves = true;
  waiting.forEach((go) => go());
  await syncs(page);
  await back(other, () => expect(list(other)).toContainText('Dora Row', { timeout: 4_000 }));
  await expect(other.getByTestId('production-note')).toContainText('Dora Row was chosen on another computer. Your 72 for Score 1');
  expect((await list(other).boundingBox())!.y, 'the line moves no button').toBe(top);
  for (const p of [page, other]) {
    await expect(score(p).locator('b')).toHaveText('71');
    await expect(list(p), 'the row is whole').not.toContainText('Changed');
    await expect(p.getByTestId('production-team-note')).toHaveCount(0);
  }
  // A point on one computer, and the next row chosen there: Update on the other sends that row's figure (#5468).
  await button(page, 'Score and clock').click();
  await looks(other, 'Score and clock', 'air');
  await score(other).getByTestId('dashboard-plus').click();
  await expect(score(page).locator('b')).toHaveText('72', { timeout: 20_000 });
  await choose(other, 'Eva Row');
  await other.keyboard.press('Escape');
  await back(page, () => expect(list(page)).toContainText('Eva Row', { timeout: 4_000 }));
  await waits(page, 1);
  await update(page).click();
  await expect(page.getByTestId('production-note')).toContainText('72 on air and 64 in the cue');
  await page.waitForTimeout(600);
  await update(page).click();
  await shows(64);
  await button(page, 'Score and clock').click();
  await looks(other, 'Score and clock', 'off');

  // Turned off here while the other computer's board is open: that board stays and works until it is left (AC-12).
  const setup = async (press: string) => {
    await page.getByTestId('production-setup').click();
    await expect(page.getByTestId('setup-dashboard')).toHaveText(new RegExp(press));
    await page.getByTestId('setup-dashboard').click();
  };
  await button(other, 'Table 1').click();
  await looks(other, 'Table 1', 'air');
  sent = 0;
  await setup('Turn off the dashboard');
  await expect(page.getByTestId('dashboard')).toHaveCount(0);
  await expect(page.getByTestId('view-dashboard')).toHaveCount(0);
  // One account's other computer reads what changed when somebody comes back to its window, at most every 30 s.
  const comesBack = async (seen: () => Promise<void>) => expect(async () => {
    await other.evaluate(() => window.dispatchEvent(new Event('focus')));
    await seen();
  }).toPass({ timeout: 80_000 });
  await comesBack(() => expect(other.getByTestId('production-note')).toContainText('turned off on another screen', { timeout: 4_000 }));
  await button(other, 'Table 1').click();
  await looks(other, 'Table 1', 'off');
  await other.getByTestId('view-rundown').click();
  await expect(other.getByTestId('view-dashboard')).toHaveCount(0);
  // Added again, the switch comes to the page that is open there, still on the rundown.
  await setup('Add a dashboard');
  await comesBack(() => expect(other.getByTestId('view-rundown')).toHaveAttribute('aria-pressed', 'true', { timeout: 4_000 }));
  await other.getByTestId('view-dashboard').click();
  await expect(other.getByTestId('dashboard-button')).toHaveCount(buttons);
  expect(sent, 'neither press sends anything').toBe(0);
  await there.close();
});

test('a page where a press goes to Preview, on two computers: each Take airs its own Preview, one that a colleague just aired stays on air, and a page that turns straight to air holds the next press (preview-rules P5, P6, V2)', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await page.goto('/app');
  const showId = await page.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const pack = await __noacgImport('/src/packs/graphicsPack.ts');
    const { id } = (await pack.installPack(pack.parsePack(await (await fetch('/packs/election-night.noacgpack.json')).text()).pack!))!;
    const cue = (label: string) => m.loadShows().find((s) => s.id === id)!.cues!.find((c) => c.label === label)!;
    m.addShowCue(id, cue('Name').sourceId, { label: 'Second name', values: { ...cue('Name').values } });
    const of = (label: string) => ({ id: `b-${label}`, kind: 'cue', target: cue(label).id });
    const group = (gid: string, name: string, size: string, buttons: object[]) => ({ id: gid, name, size, buttons });
    m.setDashboard(id, true);
    m.editDashboardPages(id, () => [{ id: 'first', name: 'Election night', press: 'preview', groups: [
      group('g1', 'Names', 'N', ['Name', 'Second name', 'Candidate', 'Headline'].map(of)),
      group('g2', 'Results', 'N', ['Results', 'Seats', 'Gains and losses', 'Turnout'].map(of)),
      group('g3', '', 'N', [{ id: 'v-take', kind: 'verb', target: 'take', size: 'L' }, ...['out', 'update', 'next'].map((target) => ({ id: `v-${target}`, kind: 'verb', target }))]),
    ] }] as never);
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
    return id;
  });
  await page.goto(`/app#/production/${showId}`);
  await publishProduction(page);
  await shutStatusPanel(page);
  await page.getByTestId('view-dashboard').click();
  const there = await browser.newContext();
  await installDoor(there);
  const other = await there.newPage();
  await signIn(other);
  await other.goto(page.url());
  await expect(other.getByTestId('view-dashboard')).toBeVisible({ timeout: 60_000 });
  await other.getByTestId('view-dashboard').click();
  const verb = (p: Page, of: string) => p.locator(`[data-testid="dashboard-verb"][data-verb="${of}"]`);
  const pause = (p: Page) => p.waitForTimeout(1_000);
  await looks(page, 'Name', 'off', 30_000);
  await looks(other, 'Name', 'off', 30_000);
  let sent = 0;
  for (const p of [page, other]) p.on('request', (r) => { if (SEND.test(r.url()) && r.method() === 'POST') sent += 1; });

  // Each has a Preview of its own, and neither press sends anything.
  await button(page, 'Name').click();
  await button(other, 'Seats').click();
  await expect(verb(page, 'take')).toHaveText('TakeName');
  await expect(verb(other, 'take')).toHaveText('TakeSeats');
  await expect(button(other, 'Name')).not.toHaveClass(/previewed/);
  await pause(page);
  expect(sent).toBe(0);
  await verb(page, 'take').click();
  await looks(other, 'Name', 'air');
  await expect(verb(other, 'take')).toHaveText('TakeSeats');
  await looks(page, 'Seats', 'off', 1_000);
  if (process.env.NOACG_SHOTS) await page.screenshot({ path: `${process.env.NOACG_SHOTS}/live-preview-1.png` });
  await button(page, 'Second name').click();
  if (process.env.NOACG_SHOTS) await page.screenshot({ path: `${process.env.NOACG_SHOTS}/live-preview-2.png` });

  // Pressed here, with Take, the moment the other computer has put it on air: it stays there.
  await page.evaluate(() => {
    const tap = (id: string) => {
      const el = document.querySelector(`[data-board-button="${id}"]`)!;
      el.scrollIntoView({ block: 'nearest' });
      const { x, y, width, height } = el.getBoundingClientRect();
      for (const type of ['pointerdown', 'pointerup']) el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, isPrimary: true, button: 0, clientX: x + width / 2, clientY: y + height / 2 }));
    };
    const at = document.querySelector('[data-board-button="b-Second name"]')!;
    new MutationObserver((_, seen) => {
      if (at.getAttribute('data-look') !== 'air') return;
      seen.disconnect();
      tap('b-Second name');
      tap('v-take');
    }).observe(at, { attributes: true });
  });
  await button(other, 'Second name').click();
  await verb(other, 'take').click();
  await looks(page, 'Second name', 'air');
  await expect(page.getByTestId('production-note')).toContainText('is up already. Press Out');
  await pause(page);
  await looks(other, 'Second name', 'air', 1_000);
  await verb(page, 'out').click();
  await looks(other, 'Second name', 'off');

  // With SPACE previews first, what is on Preview is not what is selected: taken off air by the other computer, a
  // Take made as that is drawn does not put it back on.
  await pause(page);
  await page.getByTestId('space-mode').setChecked(true);
  await button(page, 'Second name').click();
  await verb(page, 'take').click();
  await looks(other, 'Second name', 'air');
  await page.getByTestId('view-rundown').click();
  await page.getByTestId('select-cue').filter({ hasText: 'Turnout' }).first().click();
  await page.getByTestId('view-dashboard').click();
  await expect(verb(page, 'take')).toHaveText('TakeSecond name');
  await looks(page, 'Second name', 'air');
  await pause(page);
  sent = 0;
  await page.evaluate(() => {
    const at = document.querySelector('[data-board-button="b-Second name"]')!;
    new MutationObserver((_, seen) => {
      if (at.getAttribute('data-look') !== 'off') return;
      seen.disconnect();
      const el = document.querySelector('[data-board-button="v-take"]')!;
      el.scrollIntoView({ block: 'nearest' });
      const { x, y, width, height } = el.getBoundingClientRect();
      for (const type of ['pointerdown', 'pointerup']) el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, isPrimary: true, button: 0, clientX: x + width / 2, clientY: y + height / 2 }));
    }).observe(at, { attributes: true });
  });
  await button(other, 'Second name').click();
  await verb(other, 'out').click();
  await expect(page.getByTestId('production-note')).toContainText('The button for Second name had just changed back to Take');
  await pause(page);
  await looks(other, 'Second name', 'off', 1_000);
  expect(sent, 'the Out of the other computer alone').toBe(1);
  await verb(page, 'take').click();
  await looks(other, 'Second name', 'air');
  await verb(other, 'out').click();
  await looks(page, 'Second name', 'off');
  await page.getByTestId('space-mode').setChecked(false);

  // The page turns straight to air on one computer, where one button gets its own choice, and a press made on the other as it is drawn sends nothing.
  await other.evaluate(() => {
    const at = document.querySelector('[data-testid="dashboard"]')!;
    new MutationObserver((_, seen) => {
      if (document.querySelector('[data-board-button="b-Turnout"] .pvw')) return;
      seen.disconnect();
      const el = document.querySelector('[data-board-button="b-Turnout"]')!;
      el.scrollIntoView({ block: 'nearest' });
      const { x, y, width, height } = el.getBoundingClientRect();
      window.setTimeout(() => { for (const type of ['pointerdown', 'pointerup']) el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, isPrimary: true, button: 0, clientX: x + width / 2, clientY: y + height / 2 })); }, 50);
    }).observe(at, { childList: true, attributes: true, subtree: true });
  });
  sent = 0;
  await page.evaluate(async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.editDashboardPages(id, (pages) => pages.map(({ press: _press, ...rest }) => ({ ...rest, groups: rest.groups.map((g) => ({ ...g, buttons: g.buttons.map((b) => (b.id === 'b-Seats' ? { ...b, press: 'preview' as const } : b)) })) })));
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
  }, showId);
  await expect(async () => {
    await other.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(button(other, 'Turnout').locator('.pvw')).toHaveCount(0, { timeout: 4_000 });
  }).toPass({ timeout: 80_000 });
  await expect(other.getByTestId('production-note')).toContainText('just changed on another screen');
  await pause(other);
  expect(sent).toBe(0);
  await expect(button(other, 'Seats').locator('.pvw')).toBeVisible();
  await button(other, 'Seats').click();
  await pause(other);
  expect(sent, 'Seats still goes to Preview').toBe(0);
  await button(other, 'Turnout').click();
  await looks(page, 'Turnout', 'air');
  await page.getByTestId('verb-out-all').click();
  await looks(other, 'Turnout', 'off');

  // A page that is too old to put a press on Preview is said beside the choice, until it is reloaded.
  await page.getByTestId('dashboard-arrange').click();
  await button(page, 'Seats').click();
  await expect(page.getByTestId('dashboard-press-choice')).toBeVisible();
  await expect(page.getByTestId('dashboard-older')).toHaveCount(0);
  // The module on the dev server, a chunk of its name's making on the build.
  const older = /\/OutputHealth\.tsx|\/assets\/[^?]+\.js/;
  const says = /\bdash:\s*1\b/;
  let served = 0;
  await there.route(older, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    served += says.test(body) ? 1 : 0;
    await route.fulfill({ response, body: body.replace(says, 'dash:0') });
  });
  await other.reload();
  await expect(page.getByTestId('dashboard-older')).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId('arrange-older')).toContainText('Reload that page first');
  expect(served).toBe(1);
  await page.getByTestId('dashboard-press-choice').getByRole('button', { name: 'To Preview', exact: true }).click();
  await expect(page.getByTestId('dashboard-press-choice').getByRole('button', { name: 'To Preview', exact: true }), 'said, not refused').toHaveAttribute('aria-pressed', 'true');
  if (process.env.NOACG_SHOTS) await page.screenshot({ path: `${process.env.NOACG_SHOTS}/older.png` });
  await there.unroute(older);
  await other.reload();
  await expect(page.getByTestId('dashboard-older')).toHaveCount(0, { timeout: 40_000 });
  await there.close();
});
