// covers: src/control/removalAir.ts, src/control/removalRun.ts, src/components/home/{RemovalQuestion,CueRundown,ProductionPage}.tsx
// covers: src/components/home/useRundownAuthoring.ts, src/styles/playout-dashboard.css
//
// A DELETE THAT TAKES SOMETHING OFF AIR ASKS FIRST (issue #4924), over a faked NoaCG Bridge: a server clip
// on air by key, menu and selection, what ends the question, an Out that does not go through, a Take
// still on its way, and the deletes that ask nothing. A graphic of a published production, which airs
// through the cloud, is e2e/configured/delete-on-air.spec.ts; the rules are scripts/removal-air.test.mjs.

import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic } from './_create';
import { settleDurableWrites } from './_durable';
import { evaluateInPage } from './_evaluate';
import { fakeBridge, fakeVmix, seedSettings, type Fake } from './_fakeBridge';
import { holdKeyRepeats, parkFocusOffControls } from './_keys';
import { takeSettled } from './_takeSettled';

const LONG = 'Closing interview with Professor Maximiliana Featherstonehaugh-Cholmondeley, full length';

/** Hairline's cue, then one cue for each clip, each on a layer of its own. */
async function production(page: Page, clips: string[]): Promise<Fake> {
  const fake = await fakeBridge(page);
  await seedSettings(page);
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await evaluateInPage(page, async (names) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { useTemplateStore, flushPendingProject } = await __noacgImport('/src/store/templateStore.ts');
    const { useRouter } = await __noacgImport('/src/app/router.ts');
    const { id } = m.createShowNamedChecked('Evening News').show;
    m.addGraphicToShow(id, useTemplateStore.getState().template);
    names.forEach((name, i) => m.addPlayoutItem(id, { adapter: 'casparcg', kind: 'media', channel: 2, layer: 10 + i, name, mediaKind: 'movie' } as never));
    flushPendingProject();
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    useRouter.getState().navigate({ view: 'production', id });
    await new Promise((resolve) => setTimeout(resolve));
  }, clips);
  await expect(page.getByTestId('production-page')).toBeVisible();
  await expect(rows(page)).toHaveCount(clips.length + 1);
  return fake;
}

const rows = (page: Page) => page.getByTestId('cue-list').locator('.pd-cue');
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });
const ask = (page: Page) => page.getByTestId('removal-ask');
const verbs = (fake: Fake) => fake.actions.map((a) => a.verb);

async function select(page: Page, name: string): Promise<void> {
  await row(page, name).getByTestId('select-cue').click();
  await parkFocusOffControls(page);
}
async function take(page: Page, name: string): Promise<void> {
  await select(page, name);
  await page.keyboard.press('Space');
  await expect(row(page, name)).toContainText('ON AIR');
}
async function menu(page: Page, name: string, item: string): Promise<void> {
  await row(page, name).hover();
  await row(page, name).getByTestId('cue-menu').click();
  await page.getByTestId(item).click();
}

test('Delete on a clip that is on air asks, and Keep, Escape or an Out leave the rest as it was', async ({ page }) => {
  const fake = await production(page, ['ALPHA', 'BETA']);
  await take(page, 'ALPHA');

  // Asked, with nothing sent and nothing removed. Focus stays where it was.
  await page.keyboard.press('Delete');
  await expect(ask(page)).toContainText('“ALPHA” is on air. Take it off air and remove it?');
  expect(await page.evaluate(() => document.activeElement?.closest('[data-testid="removal-ask"]') === null)).toBe(true);
  // A held or second Delete answers nothing.
  await holdKeyRepeats(page, 4, 'Delete', 'Delete');
  await page.keyboard.press('Delete');
  await expect(ask(page)).toBeVisible();
  expect(verbs(fake)).toEqual(['take']);
  await expect(rows(page)).toHaveCount(3);

  await page.getByTestId('removal-no').click();
  await expect(ask(page)).toHaveCount(0);
  await expect(row(page, 'ALPHA')).toContainText('ON AIR');

  // Escape ends the question, and nothing else.
  await parkFocusOffControls(page);
  await page.keyboard.press('Delete');
  await expect(ask(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ask(page)).toHaveCount(0);
  await expect(row(page, 'ALPHA')).toContainText('ON AIR');

  // SPACE is still the Take button's other half while the question stands: Out, here. The yes then
  // removes a cue that is off air, with no second Out.
  await page.keyboard.press('Delete');
  await expect(ask(page)).toBeVisible();
  await page.keyboard.press('Space');
  await expect(row(page, 'ALPHA')).not.toContainText('ON AIR');
  await page.getByTestId('removal-yes').click();
  await expect(row(page, 'ALPHA')).toHaveCount(0);
  await expect(ask(page)).toHaveCount(0);
  expect(verbs(fake).slice(1)).toEqual(['out']);

  // Off air, nothing is asked.
  await select(page, 'BETA');
  await page.keyboard.press('Delete');
  await expect(row(page, 'BETA')).toHaveCount(0);
  await expect(ask(page)).toHaveCount(0);
});

test('the yes takes the clip off air first, from the menu and for a selection', async ({ page }) => {
  const fake = await production(page, ['ALPHA', 'BETA', 'GAMMA']);
  await take(page, 'ALPHA');
  await menu(page, 'ALPHA', 'delete-cue');
  await expect(ask(page)).toContainText('“ALPHA” is on air.');
  await page.getByTestId('removal-yes').click();
  await expect(row(page, 'ALPHA')).toHaveCount(0);
  expect(verbs(fake)).toEqual(['take', 'out']);

  // A selection names only what is up, once: the menu's own Confirm step does not come before it.
  await take(page, 'BETA');
  await row(page, 'GAMMA').getByTestId('select-cue').click({ modifiers: ['Shift'] });
  await menu(page, 'GAMMA', 'delete-cue');
  await expect(ask(page)).toContainText('“BETA” is on air. Take it off air and remove 2 cues?');
  await page.getByTestId('removal-yes').click();
  await expect(rows(page)).toHaveCount(1);
  expect(verbs(fake)).toEqual(['take', 'out', 'take', 'out']);
});

test('an Out that does not go through keeps the cue, and says it may still be on air', async ({ page }) => {
  const fake = await production(page, ['ALPHA']);
  await take(page, 'ALPHA');
  fake.refuse = (a) => (a.verb === 'out' ? 'CasparCG refused the command: 501 STOP FAILED.' : null);
  await page.keyboard.press('Delete');
  await page.getByTestId('removal-yes').click();
  await expect(ask(page)).toContainText('Out did not go through. “ALPHA” may still be on air. Remove it anyway?');
  await expect(row(page, 'ALPHA')).toContainText('ON AIR');
  await page.getByTestId('removal-yes').click();
  await expect(row(page, 'ALPHA')).toHaveCount(0);
  // Tried once more on the way.
  await expect.poll(() => verbs(fake)).toEqual(['take', 'out', 'out']);
});

test('while an Out is on its way, a newer question is not swapped for the older one', async ({ page }) => {
  const fake = await production(page, ['ALPHA', 'BETA']);
  await take(page, 'ALPHA');
  await take(page, 'BETA');
  const answer = Promise.withResolvers<void>();
  fake.gate = (a) => (a.verb === 'out' ? answer.promise : undefined);
  fake.refuse = (a) => (a.verb === 'out' ? 'CasparCG refused the command: 501 STOP FAILED.' : null);
  await select(page, 'ALPHA');
  await page.keyboard.press('Delete');
  await page.getByTestId('removal-yes').click();
  await expect.poll(() => verbs(fake)).toEqual(['take', 'take', 'out']);
  await select(page, 'BETA');
  await page.keyboard.press('Delete');
  await expect(ask(page)).toContainText('“BETA” is on air.');
  answer.resolve();
  await expect(page.getByTestId('production-note')).toContainText('STOP FAILED');
  await expect(ask(page)).toContainText('“BETA” is on air.');
  await expect(rows(page)).toHaveCount(3);
});

test('"Remove anyway" never takes off a clip its question did not name', async ({ page }) => {
  const fake = await production(page, ['ALPHA', 'BETA']);
  await take(page, 'ALPHA');
  await take(page, 'BETA');
  fake.refuse = (a) => (a.verb === 'out' && a.slot.layer === 11 ? 'CasparCG refused the command: 501 STOP FAILED.' : null);
  await row(page, 'ALPHA').getByTestId('select-cue').click();
  await row(page, 'BETA').getByTestId('select-cue').click({ modifiers: ['Shift'] });
  await parkFocusOffControls(page);
  await page.keyboard.press('Delete');
  await page.getByTestId('removal-yes').click();
  await expect(ask(page)).toContainText('Out did not go through. “BETA” may still be on air.');
  await takeSettled(page);
  await take(page, 'ALPHA');
  await page.getByTestId('removal-yes').click();
  await expect(ask(page)).toContainText('“ALPHA” and “BETA” are on air. Take them off air and remove 2 cues?');
  await expect(rows(page)).toHaveCount(3);
  expect(verbs(fake)).toEqual(['take', 'take', 'out', 'out', 'take']);
});

test('"Remove anyway" sends a vMix clip its Out once more while its cue is still there', async ({ page }) => {
  const folder = 'C:/Videos';
  const vmix = fakeVmix(8, { folder, files: { [folder]: { '': [{ name: 'Clip.mp4', kind: 'movie' }] } } });
  await seedSettings(page);
  await fakeBridge(page.context(), { vmix });
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  await evaluateInPage(page, async () => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { useTemplateStore, flushPendingProject } = await __noacgImport('/src/store/templateStore.ts');
    const { useRouter } = await __noacgImport('/src/app/router.ts');
    const { id } = m.createShowNamedChecked('Evening News').show;
    m.addGraphicToShow(id, useTemplateStore.getState().template);
    m.addPlayoutItem(id, { adapter: 'vmix', kind: 'media', name: 'Clip.mp4', mediaKind: 'movie', layer: 0 } as never);
    flushPendingProject();
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    useRouter.getState().navigate({ view: 'production', id });
    await new Promise((resolve) => setTimeout(resolve));
  });
  await expect(rows(page)).toHaveCount(2);
  await page.getByTestId('production-status').click();
  await page.getByTestId('production-status-panel').getByTestId('vmix-switch').setChecked(true);
  await page.keyboard.press('Escape');
  const sent = () => vmix.media!.actions.map((a) => a.action.verb);
  // A Take whose answer was lost, and no reading since: the clip may be playing.
  const lost = { hop: 'target', code: 'uncertain', detail: 'vMix did not answer.' } as const;
  vmix.state.refuseAction = lost;
  vmix.state.stateReply = { ok: false, v: 2, error: lost };
  await select(page, 'Clip');
  await page.keyboard.press('Space');
  await expect.poll(sent).toEqual(['take']);
  await expect(page.getByText('vMix did not answer.').first()).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(ask(page)).toContainText('“Clip.mp4” may be on air. Take it off air and remove it?');
  await page.getByTestId('removal-no').click();
  vmix.state.refuseAction = undefined;
  vmix.state.stateReply = undefined;
  vmix.media!.actions.length = 0;

  await take(page, 'Clip');
  vmix.state.refuseAction = { hop: 'target', code: 'refused', detail: 'vMix refused the function.' };
  await page.keyboard.press('Delete');
  await page.getByTestId('removal-yes').click();
  await expect(ask(page)).toContainText('may still be on air. Remove it anyway?');
  expect(sent()).toEqual(['take', 'out-player-held']);
  vmix.state.refuseAction = undefined;
  // The next reading of the player finds the clip still on it.
  await expect(row(page, 'Clip')).toContainText('ON AIR', { timeout: 15_000 });
  await page.getByTestId('removal-yes').click();
  await expect(row(page, 'Clip')).toHaveCount(0);
  expect(sent()).toEqual(['take', 'out-player-held', 'out-player-held']);
  expect(vmix.players.clips.instance).toBeFalsy();
});

test('a clip whose Take is still on its way is asked about, and does not stay up without a row', async ({ page }) => {
  const fake = await production(page, ['ALPHA']);
  const answer = Promise.withResolvers<void>();
  fake.gate = (a) => (a.verb === 'take' ? answer.promise : undefined);
  await select(page, 'ALPHA');
  await page.keyboard.press('Space');
  await expect.poll(() => verbs(fake)).toEqual(['take']);
  await page.keyboard.press('Delete');
  await expect(ask(page)).toContainText('“ALPHA” may be on air. Take it off air and remove it?');
  await page.getByTestId('removal-yes').click();
  await expect(ask(page)).toHaveCount(0);
  await expect(row(page, 'ALPHA')).toHaveCount(1);
  answer.resolve();
  // The Out went after the Take on its slot, so the clip is off and the row goes, with nothing asked twice.
  await expect(row(page, 'ALPHA')).toHaveCount(0);
  expect(verbs(fake)).toEqual(['take', 'out']);
  expect(fake.runs['2-10']).toBeUndefined();
  await expect(ask(page)).toHaveCount(0);
});

test('Undo does not remove a cue whose Take is still on its way (#5007)', async ({ page }) => {
  const fake = await production(page, ['ALPHA']);
  await row(page, 'ALPHA').getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(rows(page)).toHaveCount(3);
  const answer = Promise.withResolvers<void>();
  fake.gate = (a) => (a.verb === 'take' ? answer.promise : undefined);
  await rows(page).nth(2).getByTestId('select-cue').click();
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect.poll(() => verbs(fake)).toEqual(['take']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('production-page')).toContainText('Take the affected cue off air before undoing this edit.');
  await expect(rows(page)).toHaveCount(3);
  answer.resolve();
  await expect(rows(page).nth(2)).toContainText('ON AIR');
});

test('a clip taken again while its Out is on the way is asked about again', async ({ page }) => {
  const fake = await production(page, ['ALPHA']);
  await take(page, 'ALPHA');
  const answer = Promise.withResolvers<void>();
  fake.gate = (a) => (a.verb === 'out' ? answer.promise : undefined);
  await page.keyboard.press('Delete');
  await page.getByTestId('removal-yes').click();
  await expect.poll(() => verbs(fake)).toEqual(['take', 'out']);
  // Re-take: the page still draws the clip on air. A press just after the first Take's answer is held
  // (control/serverTaking.ts), and a machine presses that fast.
  await parkFocusOffControls(page);
  await expect(async () => {
    if (verbs(fake).length < 3) await page.keyboard.press('r');
    await expect.poll(() => verbs(fake), { timeout: 500 }).toEqual(['take', 'out', 'take']);
  }).toPass();
  answer.resolve();
  await expect(ask(page)).toContainText('“ALPHA” is on air. Take it off air and remove it?');
  await expect(row(page, 'ALPHA')).toContainText('ON AIR');
  await page.getByTestId('removal-yes').click();
  await expect(row(page, 'ALPHA')).toHaveCount(0);
  expect(fake.runs['2-10']).toBeUndefined();
});

test('a clip taken again is asked about again when the answer to its Out comes after the one to the new Take (#4996)', async ({ page }) => {
  const fake = await production(page, ['ALPHA']);
  await take(page, 'ALPHA');
  // No reading from here on: only the answers say what is up.
  const readings = Promise.withResolvers<void>();
  fake.stateGate = () => readings.promise;
  const answer = Promise.withResolvers<void>();
  fake.answer = (a) => (a.verb === 'out' ? answer.promise : undefined);
  await page.keyboard.press('Delete');
  await page.getByTestId('removal-yes').click();
  await expect.poll(() => verbs(fake)).toEqual(['take', 'out']);
  await parkFocusOffControls(page);
  await expect(async () => {
    if (verbs(fake).length < 3) await page.keyboard.press('r');
    await expect.poll(() => verbs(fake), { timeout: 500 }).toEqual(['take', 'out', 'take']);
  }).toPass();
  await expect(page.getByTestId('production-note')).toContainText(/Take: ALPHA on 2-10/);
  answer.resolve();
  await expect(ask(page)).toContainText('“ALPHA” is on air. Take it off air and remove it?');
  await expect(row(page, 'ALPHA')).toContainText('ON AIR');
  readings.resolve();
});

test('a graphic up on a production that is not published goes without a question', async ({ page }) => {
  await production(page, ['ALPHA']);
  await select(page, 'Hairline');
  await page.keyboard.press('Space');
  // Up in this browser only.
  await expect(row(page, 'Hairline')).toHaveClass(/up-here/);
  await page.keyboard.press('Delete');
  await expect(row(page, 'Hairline')).toHaveCount(0);
  await expect(ask(page)).toHaveCount(0);
});

test('the cue that is up takes its graphic off, though the graphic keeps another cue (#5007)', async ({ page }) => {
  await production(page, ['ALPHA']);
  await rows(page).first().getByTestId('cue-menu').click();
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(rows(page)).toHaveCount(3);
  // In a folder, and from the row's menu.
  await rows(page).first().getByTestId('select-cue').click();
  await rows(page).nth(1).getByTestId('select-cue').click({ modifiers: ['Shift'] });
  await page.getByTestId('new-folder').click();
  await rows(page).first().getByTestId('select-cue').click();
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect(rows(page).first()).toHaveClass(/up-here/);
  await rows(page).first().getByTestId('cue-menu').click();
  await page.getByTestId('delete-cue').click();
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByTestId('cue-up-here')).toHaveCount(0);
  await expect(page.getByTestId('live-cue-chip')).toContainText('nothing on air');
});

test('the question and both answers are in view with a long name and a note, on a phone too', async ({ page }, info) => {
  await production(page, [LONG]);
  await take(page, 'Closing');
  await page.keyboard.press('Delete');
  for (const [width, height] of [[1440, 900], [1024, 768], [360, 740]] as const) {
    await page.setViewportSize({ width, height });
    if (width === 360) { await page.getByTestId('removal-no').click(); await menu(page, 'Closing', 'delete-cue'); }
    await expect(ask(page)).toBeVisible();
    const over = await ask(page).evaluate((el) => {
      const box = el.getBoundingClientRect();
      return [...el.querySelectorAll('button')].filter((b) => {
        const r = b.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return r.top < box.top || r.bottom > box.bottom || r.right > innerWidth || r.left < 0 || top !== b;
      }).length;
    });
    expect(over, `answers cut or covered at ${width}`).toBe(0);
    const text = await ask(page).locator('span').evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(text, `the question is cut at ${width}`).toBeLessThanOrEqual(1);
    // PROGRAM's heading keeps the time of day beside a clip's long name (#4925).
    if (width !== 360) await expect(page.getByTestId('time-of-day')).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath(`ask-${width}.png`) });
  }
  // Scrolled down to a cue far from the top, the question is still in view.
  await page.getByTestId('removal-no').click();
  await page.setViewportSize({ width: 360, height: 420 });
  await row(page, 'Closing').getByTestId('cue-menu').click();
  await page.locator('.pd-body').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.getByTestId('delete-cue').evaluate((el: HTMLElement) => el.click());
  await expect(page.getByTestId('removal-yes')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('ask-scrolled.png') });
  await settleDurableWrites(page);
});
