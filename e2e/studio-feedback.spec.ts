// runs on: dev server - swaps src/backend/config.ts over the network to stand in a backend
// covers: src/components/{AccountSaveNotice,SyncStatus,PlayoutSettingsDialog}.tsx, src/components/syncReading.ts
// covers: src/components/playoutKeys.ts, src/components/home/{ProductionPage,CueRundown,RundownColors,PlayoutPanel,PlayoutStatusControl,ProductionSetupMenu}.tsx
// covers: src/components/home/CueEditor.tsx
// covers: src/model/{shows,outputSetup}.ts
// covers: src/styles/wizard-and-dialogs.css
// covers: e2e/_publish.ts
// covers: src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/components/home/useProductionPublish.ts
// covers: src/components/home/useRundownAuthoring.ts
// covers: src/control/cueDraft.ts
import { test, expect, type Page } from '@playwright/test';
import { settleDurableWrites } from './_durable';
import { setCasparSwitch } from './_publish';
import { seedSettings } from './_fakeBridge';
import { parkFocusOffControls } from './_keys';

async function production(page: Page, caspar = false) {
  await seedSettings(page);
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  const id = await page.evaluate(async caspar => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const m = await __noacgImport('/src/model/shows.ts');
    const show = m.createShowNamedChecked('Output rehearsal').show;
    const result = m.addGraphicToShow(show.id, variantsFor('lower-third')[0].create({}));
    if (result.error) throw new Error(result.error);
    const source = m.loadShows().find(s => s.id === show.id)!.graphics[0];
    for (const label of ['Second', 'Third', 'Fourth']) m.addShowCue(show.id, source.id, { label });
    m.setShowOutputSetup(show.id, { v: 1, destinations: [{ id: caspar ? 'casparcg' : 'browser', profile: caspar ? 'casparcg' : 'browser' }] });
    return show.id;
  }, caspar);
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${id}`);
  await expect(page.locator('.pd-cue')).toHaveCount(4);
  return id;
}

test('routine anonymous work uses persistent header state without a global notice', async ({ page }) => {
  await page.route('**/src/backend/config.ts*', r => r.fulfill({ contentType: 'text/javascript', body: "export function loadBackendConfig(){return {url:'https://cloudmock.invalid',anonKey:'test-public-key'}};export function isBackendConfigured(){return true}" }));
  await page.route('https://cloudmock.invalid/**', r => r.fulfill({ contentType: 'application/json', body: '[]' }));
  await page.goto('/app#/home');
  await expect(page.locator('.sync-status')).toHaveAccessibleName('Sync: Saved on this device only');
  await expect(page.locator('.sync-status')).toHaveAttribute('data-tone', 'local');
  await page.locator('.sync-status').click();
  await expect(page.getByTestId('sync-action')).toHaveText('Sign in');
  // Device-only work belongs to no account, so the details name none (#2129).
  await expect(page.getByTestId('sync-account')).toHaveCount(0);
  await expect(page.getByTestId('account-save-notice')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/studio-feedback-quiet-saving.png' });
});

test('a browser production hides every CasparCG control, and its panel names the browser source', async ({ page }) => {
  await production(page);
  await page.getByTestId('rundown-add').click();
  await expect(page.getByTestId('add-from-server')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // With no playout system on there are no Playout settings to offer, in the Setup menu or the
  // panel (#2302): the dialog holds a playout system's setup only. Each of the three brings it.
  await page.getByTestId('production-setup').click();
  await expect(page.getByTestId('production-setup-menu')).toBeVisible();
  await expect(page.getByTestId('setup-playout-settings')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('setup-menu-browser.png') });
  await page.keyboard.press('Escape');
  await page.getByTestId('production-status').click();
  const bridgePanel = page.getByTestId('production-status-panel');
  await expect(bridgePanel.getByTestId('panel-playout-settings')).toHaveCount(0);
  for (const system of ['caspar-switch', 'vmix-switch', 'obs-scenes-switch']) {
    await bridgePanel.getByTestId(system).click();
    await expect(bridgePanel.getByTestId(system)).toBeChecked();
    await expect(bridgePanel.getByTestId('panel-playout-settings'), `${system} offers Playout settings`).toBeVisible();
    await bridgePanel.getByTestId(system).click();
    await expect(bridgePanel.getByTestId(system)).not.toBeChecked();
    await expect(bridgePanel.getByTestId('panel-playout-settings')).toHaveCount(0);
  }
  await page.keyboard.press('Escape');
  await setCasparSwitch(page, true);
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-playout-settings').click();
  const dialog = page.getByTestId('playout-settings');
  // The output is no longer chosen or named here (playout-workflow-simplification AC-4), and the
  // rundown's colours live on the rundown.
  await expect(dialog.getByTestId('caspar-host')).toBeVisible();
  await expect(dialog.getByTestId('rundown-colors')).toHaveCount(0);
  await expect(dialog.getByTestId('output-profile')).toHaveCount(0);
  await expect(dialog.getByTestId('settings-production-output')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/studio-feedback-browser-settings.png' });
  await dialog.getByTestId('playout-settings-close').click();
  await setCasparSwitch(page, false);
  // The panel names the current output instead: the browser source, with CasparCG switched off.
  await page.getByTestId('production-status').click();
  const panel = page.getByTestId('production-status-panel');
  await expect(panel.getByTestId('playout-panel-browser')).toContainText('Browser source');
  await expect(panel.getByTestId('caspar-switch')).not.toBeChecked();
  await expect(panel.getByTestId('caspar-bridge')).toHaveCount(0);
  await expect(panel.getByTestId('caspar-slot')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/studio-feedback-browser-settings-phone.png' });
});

test('Delete removes the selected range and leaves native fields and open menus alone', async ({ page }) => {
  await production(page);
  const rows = page.locator('.pd-cue');
  await page.locator('.pd-cue-label').nth(0).click(); await page.locator('.pd-cue-label').nth(2).click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('range-count')).toHaveText('3 selected');
  await parkFocusOffControls(page); await page.keyboard.press('Delete');
  await expect(rows).toHaveCount(1);
  const field = page.getByTestId('cue-label');
  await expect(field).toBeVisible(); await field.focus(); await page.keyboard.press('Delete'); await expect(rows).toHaveCount(1);
  await page.getByTestId('production-setup').click();
  await page.keyboard.press('Delete'); await expect(rows).toHaveCount(1);
  await settleDurableWrites(page); await page.reload(); await expect(rows).toHaveCount(1);
});

test('color picker previews every event and persists one settled edit', async ({ page }) => {
  const id = await production(page);
  const input = page.locator('[aria-label="Cue highlight color"]');
  await expect(input).toBeVisible();
  const counts = await input.evaluate(async el => {
    const { durable } = await __noacgImport('/src/model/durableStore.ts');
    const original = durable.setItem;
    let writes = 0;
    durable.setItem = function(key, value) { if (key === 'spx-gfx-shows') writes++; original.call(this, key, value); };
    try {
      for (const value of ['#112233', '#223344', '#334455', '#445566', '#556677']) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(requestAnimationFrame);
      }
      const preview = document.querySelector('.pd-cue')!.getAttribute('style');
      const beforeSettle = writes;
      (el as HTMLInputElement).blur();
      await new Promise(resolve => setTimeout(resolve, 600));
      return { beforeSettle, writes, preview };
    } finally { durable.setItem = original; }
  });
  expect(counts.beforeSettle).toBe(0);
  expect(counts.writes).toBe(1);
  expect(counts.preview).toContain('#556677');
  await settleDurableWrites(page);
  expect(await page.evaluate(async id => (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!.cues![0].accentColor, id)).toBe('#556677');
  await page.reload();
  await expect(input).toHaveValue('#556677');
});

test('a cue\'s colour: the graphic\'s for all its cues, the cue\'s own over it, and Reset goes back', async ({ page }) => {
  // #2302: the most specific level wins - cue, then graphic, then channel.
  const id = await production(page);
  const rows = page.locator('.pd-cue');
  const tone = (i: number) => rows.nth(i).evaluate(el => getComputedStyle(el).getPropertyValue('--pd-cue-accent').trim());
  const routeTone = await tone(1);
  await rows.nth(0).getByTestId('cue-menu').click();
  const menu = page.getByTestId('cue-actions-menu');
  // With the graphic's own items, right after the cue's, and named for it. A lower third has no live
  // controls, so its graphic offers no "Pin live controls" (show-control-surfaces AC-1) and its colour
  // follows the cue's pin directly.
  const graphicColor = menu.getByTestId('graphic-color');
  await expect(menu.getByTestId('cue-pin-live')).toHaveCount(0);
  await expect(menu.getByTestId('cue-pin').locator('xpath=following-sibling::*[1]')).toHaveAttribute('data-testid', 'graphic-color');
  const graphicName = await page.evaluate(async id => (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!.graphics[0].name, id);
  await expect(graphicColor).toContainText(`Colour for all ${graphicName} cues`);
  await page.screenshot({ path: test.info().outputPath('cue-menu-colours.png') });
  await graphicColor.locator('input[type=color]').fill('#aa3300');
  await expect.poll(() => tone(3)).toBe('#aa3300');
  for (const i of [0, 1, 2, 3]) expect(await tone(i)).toBe('#aa3300');
  // The cue's own colour wins over its graphic's, for that cue only.
  await menu.getByLabel('Cue highlight color').fill('#0033aa');
  await expect.poll(() => tone(0)).toBe('#0033aa');
  expect(await tone(1)).toBe('#aa3300');
  // A colour box saves once, when the edit is over.
  await menu.getByLabel('Cue highlight color').blur();
  await settleDurableWrites(page);
  const stored = await page.evaluate(async id => {
    const show = (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!;
    return { graphicColors: show.graphicColors, cue: show.cues![0].accentColor, others: show.cues!.slice(1).map(c => c.accentColor ?? null) };
  }, id);
  expect(Object.values(stored.graphicColors ?? {})).toEqual(['#aa3300']);
  expect(stored).toMatchObject({ cue: '#0033aa', others: [null, null, null] });
  // Reset the cue: back to its graphic's. Reset the graphic: back to the route's.
  await menu.getByTestId('cue-highlight').getByRole('button', { name: 'Reset to default' }).click();
  await expect.poll(() => tone(0)).toBe('#aa3300');
  await graphicColor.getByRole('button', { name: 'Reset' }).click();
  await expect.poll(() => tone(0)).toBe(routeTone);
  expect(await tone(3)).toBe(routeTone);
  await page.keyboard.press('Escape');
  await settleDurableWrites(page);
  expect(await page.evaluate(async id => (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!.graphicColors ?? null, id)).toBeNull();
});

test('CasparCG setup can return to browser output without changing sources or links', async ({ page }) => {
  const id = await production(page, true);
  const before = await page.evaluate(async id => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.setShowOutputSlug(id, 'rehearsal-output');
    return m.loadShows().find(s => s.id === id)!;
  }, id);
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.locator('.pd-cue')).toHaveCount(4);
  // A production already set to a CasparCG destination starts with the switch on (AC-4), and the
  // browser source stays beside it.
  await page.getByTestId('production-status').click();
  const panel = page.getByTestId('production-status-panel');
  await expect(panel.getByTestId('caspar-switch')).toBeChecked();
  await expect(panel.getByTestId('output-url')).toContainText('rehearsal-output');
  await page.keyboard.press('Escape');
  await page.getByTestId('rundown-add').click();
  await expect(page.getByTestId('add-from-server')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-playout-settings').click();
  await expect(page.getByTestId('playout-settings').getByTestId('caspar-host')).toBeVisible();
  await page.getByTestId('playout-settings-close').click();
  // The per-production switch replaces "Change output…" and its chooser (AC-4).
  await setCasparSwitch(page, false);
  await page.getByTestId('rundown-add').click();
  await expect(page.getByTestId('add-from-server')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await settleDurableWrites(page);
  const after = await page.evaluate(async id => (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!, id);
  expect(after.cues).toEqual(before.cues);
  expect(after.graphics).toEqual(before.graphics);
  expect(after.outputSlug).toBe(before.outputSlug);
  expect(after.outputSetup).toEqual({ v: 1, destinations: [{ id: 'browser', profile: 'browser' }], caspar: false });
  // With CasparCG off the paired Bridge is neither shown nor judged, and the browser source stays.
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-tone', 'idle');
  await expect(page.getByTestId('production-status')).not.toContainText('Bridge');
  await page.getByTestId('production-status').click();
  await expect(panel.getByTestId('caspar-bridge')).toHaveCount(0);
  await expect(panel.getByTestId('output-url')).toContainText('rehearsal-output');
});

test('additive selection, range selection and clipboard act on the intended rows', async ({ page }) => {
  await production(page);
  const labels = page.locator('.pd-cue-label');
  await labels.nth(0).click();
  await labels.nth(2).click({ modifiers: ['Control'] });
  await expect(page.getByTestId('range-count')).toHaveText('2 selected');
  await labels.nth(0).click();
  await labels.nth(2).click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('range-count')).toHaveText('3 selected');
  await parkFocusOffControls(page);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(page.locator('.pd-cue')).toHaveCount(7);
});
