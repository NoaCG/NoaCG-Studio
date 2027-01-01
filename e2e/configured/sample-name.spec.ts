// CONFIGURED TRIGGERS: a change to a path below prints "also run npm run test:e2e:live:queued"
// (scripts/e2e-lists.mjs). Only a published production has viewers, a second page that takes the same cue,
// and a log that shows what one press really sent.
//
// OUR OWN SAMPLE NAME ASKS ONCE BEFORE IT GOES ON AIR (#5073): by key, button, shortcut, folder, dock,
// Operate and phone; nothing is sent before the yes, the yes sends one Take, and Out never waits. The rules
// of one press are scripts/sample-name.test.mjs.
// covers: src/control/sampleName.ts, src/components/home/{SampleNameQuestion,ProductionPage,CueRundown,LiveDock,Operate,Phone,Dashboard}.tsx

import { test, expect, type Page } from '@playwright/test';
import { addCatalogGraphic, bootstrapGraphic, openProductionWithCurrent, typeNames } from '../_create';
import { parkFocusOffControls } from '../_keys';
import { publishProduction } from '../_publish';
import { clearPublishedShows, haveCreds, openProductionTab, openSecondProductionPage, signIn } from './_helpers';
import { hold } from './_homeIce';
import { answerPanel, pairPanel, shutStatusPanel } from './_panel';

test.skip(!haveCreds, 'E2E_EMAIL / E2E_PASSWORD unset - configured-mode spec');

const OURS = 'Alexandra Riva';
const rows = (p: Page) => p.getByTestId('cue-list').locator('.pd-cue');
const ask = (p: Page) => p.getByTestId('sample-ask');
/** Every Take and Out in the log, oldest first. */
const airLog = (p: Page, slug: string) => p.evaluate(async (slug) => {
  const { hostedControlTail } = await __noacgImport('/src/control/hostedControl.ts');
  return ((await hostedControlTail(slug, 0)) ?? []).map((row) => row.msg.t as string).filter((t) => t === 'play' || t === 'stop').join(' ');
}, slug);
const select = async (p: Page, n: number) => {
  await rows(p).nth(n).getByTestId('select-cue').click();
  await parkFocusOffControls(p);
};
/** Long enough that the next press can answer what stands (SAMPLE_ANSWER_MS). */
const read = (p: Page) => p.waitForTimeout(800);

/** Every cue in one folder, played `how`; an OBS scene with `scene`. */
async function folderOf(page: Page, id: string, how: 'together' | 'manual', scene = false) {
  await page.evaluate(async ({ id, how, scene }) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const show = () => m.loadShows().find((s) => s.id === id)!;
    if (!show().folders?.length) m.addFolderFromSelection(id, show().cues!.map((c) => c.id), 'Guests');
    m.setFolderMode(id, show().folders![0].id, how);
    if (scene) { m.setShowObsScenes(id, true); m.setFolderObsScene(id, show().folders![0].id, true); }
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
  }, { id, how, scene });
  await page.reload();
}

/** A published production of one of our name graphics as it comes, with `cues` cues of it. */
async function untouched(page: Page, cues: number, also?: string, scene = false) {
  await signIn(page);
  typeNames(page, false);
  await page.keyboard.press('Escape');
  await clearPublishedShows(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const id = await openProductionWithCurrent(page, `Sample name ${Date.now()}`);
  for (let n = 1; n < cues; n++) {
    await rows(page).first().getByTestId('cue-menu').click();
    await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
    await expect(rows(page)).toHaveCount(n + 1);
  }
  if (also) {
    await addCatalogGraphic(page, id, also);
    await page.reload();
    await expect(rows(page)).toHaveCount(cues + 1);
  }
  // Before the first publish nobody sees it: the row says so, and nothing asks.
  await expect(rows(page).first().getByTestId('cue-empty-mark')).toHaveAttribute('title', `Still has our sample name, “${OURS}”`);
  await select(page, 0);
  await page.keyboard.press('Space');
  await expect(ask(page)).toHaveCount(0);
  await expect(page.getByTestId('verb-take')).toContainText('TAKE OFF');
  await page.keyboard.press('Space');
  if (scene) await folderOf(page, id, 'together', true);
  await publishProduction(page);
  await shutStatusPanel(page);
  const slug = await page.evaluate(async (key) => (await __noacgImport('/src/model/shows.ts')).loadShows().find((s) => s.id === key)?.hostedSlug ?? '', id);
  return { id, slug };
}

test('a Take of our sample name asks, one more press or the button answers, and one Take is sent', async ({ page }) => {
  test.setTimeout(240_000);
  const { id, slug } = await untouched(page, 3);

  // F1, F2: asked with nothing sent. A double press and a held key are no answer, and focus stays.
  await select(page, 0);
  await page.keyboard.press('Space');
  await page.keyboard.press('Space');
  await expect(ask(page)).toContainText(`“${OURS}” is our sample name. Take it anyway?`);
  expect(await page.evaluate(() => document.activeElement?.closest('[data-testid="sample-ask"]') === null)).toBe(true);
  expect(await airLog(page, slug)).toBe('');
  await page.screenshot({ path: test.info().outputPath('asked.png') });
  await page.getByTestId('sample-no').click();
  await expect(ask(page)).toHaveCount(0);

  // A held Enter on the button asks once and never answers.
  await page.getByTestId('verb-take').focus();
  await page.keyboard.down('Enter');
  await expect(ask(page)).toBeVisible();
  await read(page);
  for (let n = 0; n < 3; n++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(ask(page)).toBeVisible();
  expect(await airLog(page, slug)).toBe('');
  await page.getByTestId('sample-no').click();

  // The button's double click asks once, and the next SPACE is the yes. One right after it takes nothing off.
  await page.getByTestId('verb-take').dblclick();
  await expect(ask(page)).toBeVisible();
  await parkFocusOffControls(page);
  await read(page);
  await page.keyboard.press('Space');
  await expect(rows(page).first()).toContainText('ON AIR');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('production-note')).toContainText('had just gone on air');
  // The page marks its own Take before the server has answered, so the row can come after the mark.
  await expect.poll(() => airLog(page, slug)).toBe('play');

  // F12: answered once. Out and Take again ask nothing.
  await page.keyboard.press('0');
  await expect(rows(page).first()).not.toContainText('ON AIR');
  await page.waitForTimeout(800);
  await page.keyboard.press('Space');
  await expect(rows(page).first()).toContainText('ON AIR');
  await expect(ask(page)).toHaveCount(0);
  // Every row so far: the presses above sent one Take each, and one Out.
  await expect.poll(() => airLog(page, slug)).toBe('play stop play');

  // F3: the yes takes the cue it asked about, wherever the selection is. F10: an Out goes at once meanwhile,
  // and one of its own graphic ends it.
  await select(page, 1);
  await page.keyboard.press('Space');
  await expect(ask(page)).toBeVisible();
  await select(page, 0);
  await page.keyboard.press('0');
  await expect(rows(page).first()).not.toContainText('ON AIR');
  await expect(ask(page)).toHaveCount(0);
  await select(page, 1);
  await page.keyboard.press('Space');
  await expect(ask(page)).toBeVisible();
  await select(page, 2);
  await page.getByTestId('sample-yes').click();
  await expect(rows(page).nth(1)).toContainText('ON AIR');
  await expect(rows(page).nth(2)).not.toContainText('ON AIR');

  // F5: typing a name ends the question, and that Take airs it with nothing asked.
  await page.keyboard.press('Space');
  await expect(ask(page)).toBeVisible();
  await page.getByTestId('cue-editor').locator('input[type="text"], textarea').first().fill('Maija Virta');
  await expect(ask(page)).toHaveCount(0);
  await expect(rows(page).nth(2).getByTestId('cue-empty-mark')).toHaveCount(0);
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect(rows(page).nth(2)).toContainText('ON AIR');

  // F10: All out ends it.
  await rows(page).nth(1).getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(rows(page)).toHaveCount(4);
  await select(page, 2);
  await page.keyboard.press('Space');
  await expect(ask(page)).toBeVisible();
  await page.getByTestId('verb-out-all').click();
  await expect(ask(page)).toHaveCount(0);
  await expect(rows(page).nth(3)).not.toContainText('ON AIR');

  // F4: another page airs it while the question stands. The question goes, and nothing takes it off.
  const other = await openSecondProductionPage(page, id);
  // The row just added has reached the other computer, so both mean the same one.
  await expect(rows(other)).toHaveCount(4, { timeout: 60_000 });
  await select(page, 2);
  await page.keyboard.press('Space');
  await expect(ask(page)).toBeVisible();
  await select(other, 2);
  await other.keyboard.press('Space');
  await expect(ask(other)).toBeVisible();
  await other.getByTestId('sample-yes').click();
  await expect(rows(page).nth(2)).toContainText('ON AIR');
  await page.keyboard.press('Space');
  await expect(ask(page)).toHaveCount(0);
  await expect(page.getByTestId('production-note')).toContainText('had just gone on air');
  await expect(rows(page).nth(2)).toContainText('ON AIR');
  await other.close();

  // F14: a question before a delete stands. The Take's question takes its place, and nothing is deleted.
  await rows(page).nth(2).getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(rows(page)).toHaveCount(5);
  await select(page, 2);
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('removal-ask')).toBeVisible();
  await select(page, 3);
  await page.keyboard.press('Space');
  await expect(ask(page)).toBeVisible();
  await expect(page.getByTestId('removal-ask')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(5);

  // F13: the press that only goes to PREVIEW asks nothing.
  await page.evaluate(async () => (await __noacgImport('/src/model/prefs.ts')).savePrefs({ spaceMode: 'preview-then-take' }));
  await page.reload();
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 60_000 });
  await select(page, 3);
  await page.keyboard.press('Space');
  await expect(page.getByTestId('verb-take')).toBeEnabled();
  await page.waitForTimeout(500);
  await expect(ask(page)).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(ask(page)).toBeVisible();
});

test('the dock, Operate, the phone page and a dashboard button ask in the place of their note', async ({ page }) => {
  test.setTimeout(240_000);
  const { id, slug } = await untouched(page, 1);
  await rows(page).first().getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: /^Pin/ }).click();
  await page.evaluate(async () => {
    const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    if (failure) throw new Error(failure);
  });
  let sent = '';
  for (const [route, width, press] of [['dock', 300, 'dock-take'], ['operate', 1366, 'dock-take'], ['phone', 390, 'live-block-play'], ['production', 1366, 'dashboard-button']] as const) {
    const there = await openProductionTab(page, id, { started: false });
    await there.setViewportSize({ width, height: 800 });
    await there.goto(`/app#/${route}/${encodeURIComponent(id)}`);
    if (route === 'phone') await hold(there, 'phone-unlock');
    if (route === 'production') {
      await there.getByTestId('production-setup').click({ timeout: 60_000 });
      await there.getByTestId('setup-dashboard').click();
      await there.getByTestId('view-dashboard').click();
      await there.getByTestId('dashboard-fill').click();
      await expect(there.getByTestId(press)).toHaveAttribute('data-look', 'off', { timeout: 60_000 });
    }
    const take = there.getByTestId(press).or(there.getByTestId('phone-play')).first();
    await expect(take).toBeEnabled({ timeout: 60_000 });
    if (route === 'production') {
      // A note stands in the board's one line already: the question takes all of it.
      await there.getByTestId('dashboard-arrange').click();
      await take.click();
      await expect(there.getByTestId('production-note')).toContainText('nothing was sent');
      await there.getByTestId('dashboard-arrange').click();
    }
    const at = await take.boundingBox();
    await take.click();
    await expect(ask(there)).toBeVisible();
    if (route === 'production') {
      const cut = await ask(there).evaluate((box) => {
        const slot = box.closest('.pd-status-slot')!.getBoundingClientRect();
        return [...box.children].map((c) => c.getBoundingClientRect()).filter((c) => c.top < slot.top || c.bottom > slot.bottom || c.height < 15).length;
      });
      expect(cut, 'nothing of the question is cut off').toBe(0);
    }
    // It covers no button and moves none.
    expect(await take.boundingBox()).toEqual(at);
    expect(await there.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await there.screenshot({ path: test.info().outputPath(`${route}.png`) });
    expect(await airLog(page, slug)).toBe(sent);
    await read(there);
    // The same button again is the yes too.
    if (route === 'phone' || route === 'production') await take.click();
    else await there.getByTestId('sample-yes').click();
    await expect(rows(page).first()).toContainText('ON AIR');
    sent = `${sent} play`.trim();
    expect(await airLog(page, slug)).toBe(sent);
    await select(page, 0);
    await page.keyboard.press('0');
    await expect(rows(page).first()).not.toContainText('ON AIR');
    sent += ' stop';
    if (route === 'production') {
      // The same button on a page where it goes to Preview: that asks nothing, and the page's Take does.
      await there.evaluate(async (id) => {
        const m = await __noacgImport('/src/model/shows.ts');
        m.editDashboardPages(id, (pages) => pages.map((p) => ({ ...p, press: 'preview', groups: p.groups.map((g) => ({ ...g, buttons: [...g.buttons, { id: 'v-take', kind: 'verb', target: 'take' }] })) })) as never);
        const failure = await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
        if (failure) throw new Error(failure);
      }, id);
      // One yes stands until the page is opened again.
      await there.reload();
      await there.getByTestId('view-dashboard').click();
      await expect(take).toHaveAttribute('data-look', 'off', { timeout: 60_000 });
      const verb = there.getByTestId('dashboard-verb');
      await take.click();
      await expect(take).toHaveClass(/previewed/);
      await expect(ask(there)).toHaveCount(0);
      await verb.click();
      await expect(ask(there)).toBeVisible();
      expect(await airLog(page, slug)).toBe(sent);
      await read(there);
      await verb.click();
      await expect(rows(page).first()).toContainText('ON AIR');
      sent += ' play';
      expect(await airLog(page, slug)).toBe(sent);
    }
    await there.close();
  }
});

test('a folder asks once for all it takes, One by one at the step; a panel is not asked', async ({ page }) => {
  test.setTimeout(240_000);
  const { id, slug } = await untouched(page, 1, 'Byline');
  await folderOf(page, id, 'together');
  const started = () => expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true', { timeout: 60_000 });
  await started();
  const folder = page.getByTestId('cue-list').getByText('Guests', { exact: true }).first();
  const holdFolder = async () => { await folder.click(); await parkFocusOffControls(page); };

  // F6: once for the folder, and nothing of it airs before.
  await holdFolder();
  await page.keyboard.press('Space');
  await expect(ask(page)).toBeVisible();
  expect(await airLog(page, slug)).toBe('');
  await read(page);
  await page.keyboard.press('Space');
  await expect(ask(page)).toHaveCount(0);
  await expect.poll(() => airLog(page, slug)).toBe('play play');
  await page.getByTestId('verb-out-all').click();
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');

  // A new page has heard no yes. One by one asks for the cue its press would take.
  await folderOf(page, id, 'manual');
  await started();
  await holdFolder();
  await page.keyboard.press('Space');
  await expect(ask(page)).toBeVisible();
  // Another page steps the folder meanwhile: this yes is not about the cue that is next now.
  const other = await openProductionTab(page, id);
  await other.getByTestId('cue-list').getByText('Guests', { exact: true }).first().click();
  await parkFocusOffControls(other);
  await other.keyboard.press('Space');
  await other.getByTestId('sample-yes').click();
  await expect(other.getByTestId('live-cue-chip')).not.toContainText('nothing on air');
  await expect(ask(page)).toHaveCount(0);
  await other.close();
  // The next cue leaves the folder while its question stands: the yes takes nothing, and nothing off.
  await page.waitForTimeout(800);
  await holdFolder();
  await page.keyboard.press('Space');
  await expect(ask(page)).toBeVisible();
  const before = await airLog(page, slug);
  await page.evaluate(async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.takeCuesOutOfFolders(id, [m.loadShows().find((s) => s.id === id)!.cues![1].id]);
  }, id);
  await page.getByTestId('sample-yes').click();
  await expect(page.getByTestId('production-note')).toContainText('has changed since the question');
  expect(await airLog(page, slug)).toBe(before);
  await page.getByTestId('verb-out-all').click();
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');

  // F7: a panel's press airs at once, and the page says what aired.
  const deck = await pairPanel(page);
  await answerPanel(page);
  await page.getByTestId('panel-close').click();
  await deck.hello();
  const [first] = (await deck.rows()).filter((r) => r.kind === 'cue');
  const state = await deck.state((s) => Array.isArray(s.live));
  expect((await deck.press('trigger-cue', first.id, state.ver as number)).outcome).toBe('ran');
  await expect(page.getByTestId('production-note')).toContainText('On air with our sample name');
  await expect(ask(page)).toHaveCount(0);
  await deck.close();
});

test('a scene joins with nothing asked, and its Ready names our sample in the confirm', async ({ page }) => {
  test.setTimeout(240_000);
  const { id, slug } = await untouched(page, 1, undefined, true);
  const dock = await openProductionTab(page, id, { started: false });
  await dock.setViewportSize({ width: 300, height: 800 });
  await dock.goto(`/app#/dock/${encodeURIComponent(id)}`);
  await expect(dock.getByTestId('dock-scene-head')).toContainText('1 on', { timeout: 60_000 });
  await dock.getByTestId('dock-scene-head').click();
  // The publish put it on air, as today.
  const cue = dock.getByTestId('dock-cue');
  await expect(cue).toHaveAttribute('data-on', 'true', { timeout: 60_000 });
  await cue.getByTestId('dock-out').click();
  await expect(cue).toHaveAttribute('data-on', 'false');

  // F15: a double click asks for the confirm and does not answer it.
  await expect.poll(() => airLog(page, slug)).toMatch(/stop$/);
  const before = await airLog(page, slug);
  await dock.getByTestId('dock-ready-press').dblclick();
  await expect(dock.getByTestId('dock-ready-sample')).toContainText(`Still has our sample name, “${OURS}”`);
  await dock.screenshot({ path: test.info().outputPath('ready.png') });
  await read(dock);
  // Nor does a held Enter: down before the button has the focus, it only repeats on it.
  await parkFocusOffControls(dock);
  await dock.keyboard.down('Enter');
  await dock.getByTestId('dock-ready-press').focus();
  for (let n = 0; n < 3; n++) await dock.keyboard.down('Enter');
  await dock.keyboard.up('Enter');
  expect(await airLog(page, slug)).toBe(before);
  await dock.getByTestId('dock-ready-press').click();
  await expect(cue).toHaveAttribute('data-on', 'true');
  await expect.poll(() => airLog(page, slug)).toBe(`${before} play`);
});
