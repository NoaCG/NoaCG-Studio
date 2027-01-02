// runs on: dev server - reads and swaps playoutKeys.ts by its /src URL
// covers: src/components/home/CueShortcutDialog.tsx, src/components/playoutKeys.ts, src/control/keyOwner.ts, src/components/home/ProductionPage.tsx, src/components/home/CueRundown.tsx, src/components/home/ServerDiagnostics.tsx, src/model/cueShortcuts.ts, src/model/teamOutbox.ts, src/model/durableStore.ts, src/store/templateStore.ts, src/assets/svgImport.ts, src/control/productionAdmission.ts, src/output/prepare.ts, src/components/AccountAuthoringGate.tsx
// covers: src/components/home/CueEditor.tsx
// covers: src/components/home/KeysDialog.tsx, src/components/tabInside.ts, src/components/home/ProductionSetupMenu.tsx, src/control/keyList.ts, src/components/home/ActionKeyDialog.tsx, src/components/home/KeyWindow.tsx, src/model/myKeys.ts, src/components/SpaceModeToggle.tsx
// covers: src/components/AccountSaveNotice.tsx, src/components/SyncStatus.tsx, src/components/syncReading.ts, src/backend/{auth,accountLibrary,syncController,sync,supabaseProvider,teamProductions}.ts
// covers: src/components/home/useDeferredEdits.ts, src/packs/graphicsPack.ts, src/components/wizard/CreationWizard.tsx
// covers: src/model/shows.ts
// covers: src/styles/{app-shell,wizard-and-dialogs,template-gallery,mobile,playout-dashboard,inspector}.css
// covers: src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/control/takeBlockers.ts, src/control/serverVerbs.ts
// covers: src/control/bridgeWatch.ts
// covers: src/control/airState.ts, src/control/sessionWire.ts
// covers: src/control/graphicVerbs.ts, src/control/verbDispatch.ts, src/control/verbView.ts
// covers: src/control/cueDraft.ts
import { test, expect, type Page } from '@playwright/test';
import { standInBackendConfig } from './_backend';
import { seedSettings, fakeBridge } from './_fakeBridge';
import { awaitDurableReady, settleDurableWrites, switchLibraryAndReload } from './_durable';
import { conditionalUpdate } from './_cloudDocuments';
import { parkFocusOffControls, holdKeyRepeats } from './_keys';
import { chooseType, pickDesign } from './_browse';

async function anonymousBackend(page: Page) {
  await standInBackendConfig(page, 'https://cloudmock.invalid');
  await page.route('https://cloudmock.invalid/**', route => route.fulfill({ contentType: 'application/json', body: '[]' }));
}

test('quiet local-work state leaves anonymous wizard export reachable', async ({ page }) => {
  await anonymousBackend(page);
  await page.goto('/app');
  await expect(page.getByTestId('account-save-notice')).toHaveCount(0);
  await page.locator('[data-entry="template"]').click();
  await chooseType(page, 'Lower thirds');
  await pickDesign(page, 'Hairline');
  const wizard = await page.getByTestId('creation-wizard').boundingBox();
  expect(wizard!.y + wizard!.height).toBeLessThanOrEqual(await page.evaluate(() => innerHeight));
  await page.getByTestId('wz-skip-to-finish').click();
  await page.screenshot({ path: 'test-results/studio-anonymous-finish.png' });
  await page.getByTestId('wz-finish-export').click();
  await expect(page.getByTestId('export-window')).toBeVisible();
  await expect(page.locator('.auth-card')).toHaveCount(0);
});

test('quiet local-work state leaves the phone analytics decision reachable', async ({ page }) => {
  await anonymousBackend(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app');
  await expect(page.getByTestId('account-save-notice')).toHaveCount(0);
  const wizard = await page.getByTestId('creation-wizard').boundingBox();
  expect(wizard!.y + wizard!.height).toBeLessThanOrEqual(await page.evaluate(() => innerHeight));
  const consent = page.getByTestId('analytics-consent');
  await expect(consent).toBeVisible();
  const prompt = await consent.boundingBox();
  expect(prompt!.y + prompt!.height).toBeLessThanOrEqual(await page.evaluate(() => innerHeight));
  await page.screenshot({ path: 'test-results/studio-anonymous-phone.png' });
  await consent.getByRole('button', { name: 'No thanks' }).click();
  await expect(consent).toHaveCount(0);
  await page.getByTestId('creation-wizard').locator('.gallery-close').click();
  await page.getByTestId('home-settings').click();
  await page.getByTestId('settings-nav-privacy').click();
  await expect(page.getByTestId('analytics-toggle')).not.toBeChecked();
});

async function rehearsal(page: Page) {
  await seedSettings(page);
  const bridge = await fakeBridge(page, { lengths: { VT: 200, VICTORY: 15, FAIL: 15 } });
  await page.goto('/app#/home');
  await expect(page.getByTestId('home-page')).toBeVisible();
  const seeded = await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { createShowNamedChecked, addGraphicToShow, addPlayoutItem, loadShows } = await __noacgImport('/src/model/shows.ts');
    const { doc, error } = createGraphic(variantsFor('lower-third')[0].create({}), { name: 'NEXT QUESTION' });
    if (error) throw new Error(error);
    const made = createShowNamedChecked('Studio rehearsal');
    if (made.error) throw new Error(made.error);
    addGraphicToShow(made.show.id, doc.template, { graphicId: doc.id });
    for (const name of ['VT', 'VICTORY', 'FAIL']) addPlayoutItem(made.show.id, { adapter: 'casparcg', kind: 'media', mediaKind: name === 'VT' ? 'movie' : 'audio', name, frames: name === 'VT' ? 5000 : 375, fps: 25, channel: 2 });
    const show = loadShows().find(s => s.id === made.show.id)!;
    return { id: show.id, question: show.cues![0].id };
  });
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${seeded.id}`);
  await expect(page.locator('.pd-cue')).toHaveCount(4);
  return { bridge, ...seeded };
}

/** The key pressed in the dialog is the assignment (playout-workflow-simplification AC-11): it is
 *  saved at once, and the dialog says so. `key` is a Playwright key, or a code and character for a
 *  key Playwright cannot type (Å, Ä, Ö), sent as the browser would. */
async function openShortcut(page: Page, label: string) {
  await page.locator('.pd-cue', { hasText: label }).getByTestId('cue-menu').click();
  await page.getByTestId('cue-shortcut').click();
  const dialog = page.getByRole('dialog', { name: 'Cue shortcut' });
  await expect(dialog).toBeVisible();
  return dialog;
}
async function pressKey(page: Page, key: string | { code: string; key: string; shiftKey?: boolean; repeat?: boolean; modifierNumLock?: boolean }, target?: ReturnType<Page['getByRole']>) {
  if (typeof key === 'string') {
    if (target) await target.press(key);
    else await page.keyboard.press(key);
    return;
  }
  const where = target ?? page.locator('body');
  await where.evaluate((el, k) => {
    el.dispatchEvent(new KeyboardEvent('keydown', { ...k, bubbles: true, cancelable: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { ...k, repeat: false, bubbles: true, cancelable: true }));
  }, key);
}
async function assign(page: Page, label: string, key: string | { code: string; key: string }) {
  const dialog = await openShortcut(page, label);
  await pressKey(page, key, dialog.getByRole('textbox'));
  await expect(dialog.getByTestId('shortcut-said')).toHaveText('Assigned');
  if (label === 'VICTORY') await dialog.screenshot({ path: 'test-results/studio-shortcut-dialog.png' });
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test('cloud confirmation never rewrites a saved cue draft or replaces a teammate update', async ({ page }) => {
  const { id, question } = await rehearsal(page);
  const field = page.getByTestId('cue-field-f0');
  await field.fill('SAVED QUESTION');
  await field.blur();
  const held = () => page.evaluate(async ({ id, question }) => {
    const show = (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!;
    return { at: show.updatedAt, value: show.cues!.find(c => c.id === question)!.values.f0 };
  }, { id, question });
  await expect.poll(async () => (await held()).value).toBe('SAVED QUESTION');
  const saved = await held();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush')));
  expect(await held()).toEqual(saved);
  // A landed remote record uses the same data-changed path as cloud/team reconciliation.
  await page.evaluate(async ({ id, question }) => {
    const { loadShows, upsertShow } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find(s => s.id === id)!;
    upsertShow({ ...show, cues: show.cues!.map(c => c.id === question ? { ...c, values: { ...c.values, f0: 'TEAMMATE QUESTION' } } : c) });
  }, { id, question });
  await expect(field).toHaveValue('TEAMMATE QUESTION');
  const remote = await held();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush')));
  expect(await held()).toEqual(remote);
  await field.fill('PENDING QUESTION');
  const sameTick = await page.evaluate(async id => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const NativeDate = Date;
    const dateDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Date')!;
    let tick = Date.now();
    // Force distinct write timestamps without yielding to React between the two flushes.
    Object.defineProperty(globalThis, 'Date', { ...dateDescriptor, value: new Proxy(NativeDate, { construct: (target, args, ctor) => Reflect.construct(target, args.length ? args : [++tick], ctor) }) });
    try {
      window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush'));
      const first = loadShows().find(s => s.id === id)!.updatedAt;
      window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush'));
      return { first, second: loadShows().find(s => s.id === id)!.updatedAt };
    } finally { Object.defineProperty(globalThis, 'Date', dateDescriptor); }
  }, id);
  expect(sameTick.second).toBe(sameTick.first);
  await expect.poll(async () => (await held()).value).toBe('PENDING QUESTION');
});

test('a refused cue draft write stays on screen and can be flushed after storage recovers', async ({ page }) => {
  const { id, question } = await rehearsal(page);
  const field = page.getByTestId('cue-field-f0');
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      if (key === 'spx-gfx-shows') throw new DOMException('Injected full store', 'QuotaExceededError');
      return original.call(this, value, key);
    };
    (window as unknown as { restoreCueWrite: () => void }).restoreCueWrite = () => { IDBObjectStore.prototype.put = original; };
  });
  await field.fill('RECOVER THIS QUESTION');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush')));
  await expect(field).toHaveValue('RECOVER THIS QUESTION');
  await expect(page.getByTestId('rundown-note')).toContainText('storage is full');
  const heldValue = () => page.evaluate(async ({ id, question }) => {
    const show = (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!;
    return show.cues!.find(c => c.id === question)!.values.f0;
  }, { id, question });
  expect(await heldValue()).not.toBe('RECOVER THIS QUESTION');
  await page.evaluate(() => {
    (window as unknown as { restoreCueWrite: () => void }).restoreCueWrite();
    window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush'));
  });
  await expect.poll(heldValue).toBe('RECOVER THIS QUESTION');
  await expect(field).toHaveValue('RECOVER THIS QUESTION');
});

test('a graphic cue on its own key names itself once in the note', async ({ page }) => {
  const { id, question } = await rehearsal(page);
  const label = await page.evaluate(async ({ id, question }) => (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!.cues!.find(c => c.id === question)!.label, { id, question });
  await assign(page, label, 'q');
  await parkFocusOffControls(page);
  await page.keyboard.press('q');
  await expect(page.getByTestId('production-note')).toHaveText(`✓ Play now ${label}`);
});

test('V and F directly restart independent effects while selection and video stay parked; typing and repeats are quiet', async ({ page, request }) => {
  if (process.env.STUDIO_MUTATE_REPEAT) {
    const response = await request.get('/src/components/playoutKeys.ts');
    await expect(response).toBeOK();
    const source = await response.text();
    await response.dispose();
    const guard = `if (k.owner === "swallow" || !k.act) return;`;
    expect(source).toContain(guard);
    await page.route('**/src/components/playoutKeys.ts*', route => route.fulfill({ contentType: 'text/javascript', body: source.replace(guard, 'if (k.owner === "swallow") return;') }));
  }
  const { bridge, question } = await rehearsal(page);
  await assign(page, 'VICTORY', 'v');
  await assign(page, 'FAIL', 'f');
  // No Apply: an assignment works the moment it is saved.
  await expect(page.getByRole('button', { name: 'Apply cue shortcuts' })).toHaveCount(0);
  await page.locator('.pd-cue', { hasText: 'VT' }).getByTestId('select-cue').click();
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect.poll(() => bridge.actions.filter(a => a.verb === 'take' && a.slot.layer === 10).length).toBe(1);
  await page.locator(`[data-row="${question}"]`).getByTestId('select-cue').click();
  await expect(page.locator(`[data-row="${question}"]`)).toHaveClass(/selected/);
  const preview = await page.getByTestId('cue-label').inputValue();
  await parkFocusOffControls(page);
  await page.keyboard.down('v');
  // Hold it past the Take's answer and the page's draw gap (control/serverTaking.ts): until then a second
  // press of the cue is dropped whatever the keys do, and this test would not see a repeat that plays.
  await expect(page.getByTestId('production-note')).toHaveText('✓ Play now VICTORY on 2-5');
  await page.waitForTimeout(1000);
  await holdKeyRepeats(page, 6, 'KeyV', 'v');
  await page.keyboard.up('v');
  await expect.poll(() => bridge.actions.filter(a => a.verb === 'take' && a.slot.layer === 5).length).toBe(1);
  // The deck's words for this key (Companion's "Play now, keep selection"), on the page too.
  await expect(page.getByTestId('production-note')).toHaveText('✓ Play now VICTORY on 2-5');
  await expect(page.locator('.pd-cue', { hasText: 'VICTORY' }).locator('.pd-cue-hotkey')).toHaveAttribute('title', 'Play now, keep selection');
  await page.keyboard.press('f');
  await expect.poll(() => bridge.actions.filter(a => a.verb === 'take' && a.slot.layer === 5).length).toBe(2);
  await page.keyboard.press('v');
  await expect.poll(() => bridge.actions.filter(a => a.verb === 'take' && a.slot.layer === 5).length).toBe(3);
  await expect(page.locator(`[data-row="${question}"]`)).toHaveClass(/selected/);
  expect(await page.getByTestId('cue-label').inputValue()).toBe(preview);
  expect(bridge.runs['2-10']?.entries[0].file).toBe('VT');
  expect(bridge.actions.filter(a => a.verb === 'out' || a.verb === 'sequence')).toEqual([]);
  await page.locator(`[data-row="${question}"]`).getByTestId('cue-menu').click();
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await page.keyboard.press('v');
  await holdKeyRepeats(page, 2, 'KeyF', 'f');
  expect(bridge.actions.filter(a => a.verb === 'take' && a.slot.layer === 5)).toHaveLength(3);
  await page.keyboard.press('Escape');
  await page.getByTestId('cue-label').fill('vf');
  await page.getByTestId('cue-label').press('v');
  await holdKeyRepeats(page, 2, 'KeyF', 'f');
  expect(bridge.actions.filter(a => a.verb === 'take' && a.slot.layer === 5)).toHaveLength(3);
  await settleDurableWrites(page);
  await page.screenshot({ path: 'test-results/studio-rundown.png', fullPage: true });
});

test('a reserved key says why, a taken key offers Move it here, and a removed shortcut stops firing at once', async ({ page }) => {
  const { bridge } = await rehearsal(page);
  await assign(page, 'VICTORY', 'v');
  const dialog = await openShortcut(page, 'FAIL');
  // The operator's own keys, the browser's and the rundown's are refused, each in one line.
  await dialog.getByRole('textbox').press('r');
  await expect(dialog.getByRole('alert')).toHaveText('R is an operator key.');
  await dialog.getByRole('textbox').press('F5');
  await expect(dialog.getByRole('alert')).toHaveText('F5, F11 and F12 belong to the browser.');
  await dialog.getByRole('textbox').press('Control+KeyC');
  await expect(dialog.getByRole('alert')).toHaveText('The rundown uses Ctrl+C, X, V, Z, Y and K.');
  // `/` opens the rundown's find (show-control-surfaces AC-4).
  await dialog.getByRole('textbox').press('/');
  await expect(dialog.getByRole('alert')).toHaveText('/ is an operator key.');
  // A key VICTORY holds: nothing is saved until Move it here.
  await dialog.getByRole('textbox').press('v');
  await expect(dialog.getByTestId('shortcut-taken')).toContainText('Used by VICTORY');
  expect(bridge.actions).toHaveLength(0);
  await dialog.getByTestId('shortcut-move').click();
  await expect(dialog.getByTestId('shortcut-said')).toHaveText('Assigned');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('.pd-cue', { hasText: 'VICTORY' }).locator('.pd-cue-hotkey')).toHaveCount(0);
  await expect(page.locator('.pd-cue', { hasText: 'FAIL' }).locator('.pd-cue-hotkey')).toHaveText('V');
  // Removed: the key is quiet at once.
  const again = await openShortcut(page, 'FAIL');
  await again.getByTestId('shortcut-remove').click();
  await expect(page.locator('.pd-cue', { hasText: 'FAIL' }).locator('.pd-cue-hotkey')).toHaveCount(0);
  await again.getByRole('button', { name: 'Close', exact: true }).click();
  await parkFocusOffControls(page);
  await page.keyboard.press('v');
  await holdKeyRepeats(page, 2, 'KeyV', 'v');
  expect(bridge.actions).toHaveLength(0);
});

test('the list of keys shows the row of a pressed key and airs nothing, and a cue gets its key there', async ({ page }) => {
  const { bridge } = await rehearsal(page);
  await assign(page, 'VICTORY', 'v');
  await page.getByTestId('production-setup').click(); await page.getByTestId('setup-keys').click();
  const list = page.getByTestId('keys-dialog'), pressed = list.locator('[data-pressed]'), said = list.getByTestId('keys-said');
  await page.keyboard.press('Space'); await expect(pressed).toContainText('Take, or take off');
  await page.keyboard.press('v'); await expect(pressed).toContainText('VICTORY'); await expect(pressed).toHaveCount(1);
  await page.keyboard.press('0'); await expect(pressed).toContainText('Out');
  await page.keyboard.press('j'); await expect(said).toHaveText('J is free'); await expect(pressed).toHaveCount(0);
  await page.screenshot({ path: 'test-results/studio-keys-list.png' });
  // Typing searches, and a cue without a key is found and given one.
  await list.getByTestId('keys-search').fill('fail'); await expect(list.getByTestId('keys-row')).toHaveCount(1);
  // From the keyboard, where a Space on the row opens its key and takes nothing.
  await page.keyboard.press('Tab');
  await expect(list.getByTestId('keys-row').getByRole('button')).toBeFocused(); await page.keyboard.press('Space');
  const dialog = page.getByRole('dialog', { name: 'Cue shortcut' });
  // A program that works the page can name a key without its place (#5374).
  await pressKey(page, { code: '', key: '!' }, dialog.getByRole('textbox')); await expect(dialog.getByRole('alert')).toContainText('Only a letter or a plain digit');
  await pressKey(page, { code: '', key: 'j' }, dialog.getByRole('textbox')); await expect(dialog.getByTestId('shortcut-said')).toHaveText('Assigned');
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true); }
  await dialog.getByRole('button', { name: 'Close', exact: true }).click(); await expect(dialog).toHaveCount(0);
  await expect(list.getByTestId('keys-row')).toContainText('J');
  // Focus stays in the window, after a press beside it too: nothing behind it can be reached.
  await page.mouse.click(5, 300);
  for (let i = 0; i < 8; i++) { await page.keyboard.press('Shift+Tab'); expect(await list.evaluate((el) => el.contains(document.activeElement))).toBe(true); }
  await page.keyboard.press('F8'); await page.mouse.click(5, 300);
  await page.keyboard.press('Escape'); await expect(list).toHaveCount(0);
  expect(bridge.actions).toHaveLength(0);
  await parkFocusOffControls(page); await pressKey(page, { code: '', key: 'j' });
  await expect.poll(() => bridge.actions.length).toBe(1);
});

test('Take moves to the keypad Enter: it takes whatever has the focus, and Space does nothing after a click', async ({ page, context }) => {
  const { bridge, id } = await rehearsal(page);
  const sent = (verb: string) => bridge.actions.filter((a) => a.verb === verb).length;
  const enter = { code: 'NumpadEnter', key: 'Enter' };
  const victory = page.locator('.pd-cue', { hasText: 'VICTORY' });
  await assign(page, 'FAIL', 'g');
  await page.getByTestId('production-setup').click(); await page.getByTestId('setup-keys').click();
  const list = page.getByTestId('keys-dialog');
  const row = (name: string) => list.locator(`[data-row="${name}"]`);
  const box = page.getByRole('dialog', { name: 'Shortcut', exact: true });
  await row('verb:take').getByTestId('keys-change').click();
  await pressKey(page, 'F5', box.getByRole('textbox')); await expect(box.getByRole('alert')).toContainText('belong to the browser');
  await pressKey(page, enter, box.getByRole('textbox')); await expect(box.getByTestId('shortcut-said')).toHaveText('Assigned.');
  await page.screenshot({ path: 'test-results/studio-my-key.png' });
  await page.keyboard.press('Escape'); await expect(box).toHaveCount(0);
  await expect(row('verb:take')).toContainText('NumEnter');
  // A cue's key and another action's key, each with its words.
  await row('verb:out').getByTestId('keys-add').click();
  await pressKey(page, 'g', box.getByRole('textbox')); await expect(box.getByTestId('shortcut-said')).toContainText('FAIL has this key in this show. Yours goes first.');
  await page.keyboard.press('Escape'); await expect(list.locator('[data-row^="cue:"]', { hasText: 'FAIL' })).toContainText('Out has this key');
  await row('verb:retake').getByTestId('keys-change').click();
  await pressKey(page, 'u', box.getByRole('textbox')); await expect(box.getByTestId('shortcut-taken')).toContainText('Used by Update, which then has no key');
  await box.getByTestId('shortcut-move').click(); await expect(box.getByTestId('shortcut-said')).toHaveText('Assigned.');
  await page.keyboard.press('Escape'); await page.screenshot({ path: 'test-results/studio-my-keys.png' });
  await list.getByTestId('keys-undo').click(); await expect(row('verb:update')).toContainText('U'); await expect(row('verb:retake')).toContainText('R');
  // A set key shows its row, also where a button of the window has the focus.
  await row('verb:out').getByTestId('keys-add').or(list.getByTestId('keys-close')).first().focus();
  await pressKey(page, enter, page.locator(':focus') as never); await expect(list.locator('[data-pressed]')).toContainText('Take, or take off'); await expect(list).toBeVisible();
  await page.keyboard.press('Escape'); await expect(list).toHaveCount(0);
  await expect(page.locator('.pd-cue', { hasText: 'FAIL' }).locator('.pd-cue-hotkey')).toHaveAttribute('title', 'Out has this key');

  await expect(page.getByTestId('verb-take')).toContainText('NumEnter');
  await victory.getByTestId('select-cue').click();
  // The focus on a button that Enter would press: the press goes to Take alone.
  const setup = page.getByTestId('production-setup');
  await setup.focus(); await expect(setup).toBeFocused(); expect(sent('take')).toBe(0);
  await page.keyboard.down('NumpadEnter'); await page.keyboard.down('NumpadEnter'); await page.keyboard.up('NumpadEnter');
  await expect.poll(() => sent('take')).toBe(1); await expect(page.getByTestId('setup-keys')).toHaveCount(0);
  // A free Space: nothing for the button that a click left in focus, also after an arrow key. After Tab it presses.
  await page.getByTestId('space-mode').click(); const on = await page.getByTestId('space-mode').isChecked();
  await page.keyboard.press('Space'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Space');
  await expect(page.getByTestId('space-mode')).toBeChecked({ checked: on });
  await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); await expect(page.getByTestId('space-mode')).toBeFocused();
  await page.keyboard.press('Space'); await expect(page.getByTestId('space-mode')).toBeChecked({ checked: !on });
  await page.waitForTimeout(300); expect(sent('take')).toBe(1);
  if (await page.getByTestId('space-mode').isChecked()) await page.getByTestId('space-mode').click();
  // In a text box the letter is typed.
  await page.getByTestId('cue-label').focus(); await page.keyboard.press('End'); await page.keyboard.press('g');
  await expect(page.getByTestId('cue-label')).toHaveValue('VICTORYg'); await page.keyboard.press('Backspace'); await page.keyboard.press('Tab');
  const off = bridge.actions.length;
  await parkFocusOffControls(page); await page.keyboard.press('g');
  await expect.poll(() => bridge.actions.length).toBe(off + 1); expect(sent('take')).toBe(1);

  // Another window of the browser puts everything back, and this one follows from its next press.
  const other = await context.newPage();
  await other.goto(`/app#/production/${id}`);
  await other.getByTestId('production-setup').click(); await other.getByTestId('setup-keys').click();
  await other.getByTestId('keys-all-default').click(); await other.getByTestId('keys-all-default-yes').click();
  await expect(other.getByTestId('keys-said')).toContainText('G plays FAIL again in this show.');
  await expect(page.getByTestId('verb-take')).toContainText('SPACE');
  await other.close();
  const before = sent('take');
  await parkFocusOffControls(page); await pressKey(page, enter); await page.keyboard.press('Space');
  await expect.poll(() => sent('take')).toBe(before + 1);
});

test('keys of one\'s own on a cue that asks first: a short press airs nothing, a second airs it, and Out is Out alone', async ({ page }) => {
  const { bridge, id } = await rehearsal(page);
  const ownKeys = (keys: Record<string, string[]>) => page.evaluate((raw) => { localStorage.setItem('spx-gfx-keys', raw); window.dispatchEvent(new Event('focus')); }, JSON.stringify({ v: 1, keys }));
  await page.evaluate(async (id) => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.writeShowChange(id, (show) => ({ ...show, cues: show.cues!.map((c) => (c.label === 'VICTORY' ? { ...c, askFirst: true as const } : c)) }));
  }, id);
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.locator('.pd-cue')).toHaveCount(4);
  const TAKE = { 'verb:take': ['@F2:F2'], 'verb:out': ['@NumpadEnter:NumEnter'] };
  await ownKeys(TAKE);
  await page.locator('.pd-cue', { hasText: 'VICTORY' }).getByTestId('select-cue').click();
  await expect(page.getByTestId('verb-take')).toContainText('F2');
  const takes = () => bridge.actions.filter((a) => a.verb === 'take').length;
  const setup = page.getByTestId('production-setup');
  await setup.focus();
  await page.keyboard.press('F2');
  await page.waitForTimeout(1_300);
  expect(takes(), 'a short press').toBe(0);
  await page.keyboard.press('Escape');
  await page.keyboard.down('F2'); await page.waitForTimeout(1_300); await page.keyboard.up('F2');
  await expect.poll(takes).toBe(1);
  // Out, with the focus on a Take that asks, also after another view.
  await page.locator('.pd-cue', { hasText: 'FAIL' }).getByTestId('select-cue').click();
  await page.keyboard.press('F2');
  await expect.poll(takes).toBe(2);
  await page.locator('.pd-cue', { hasText: 'VICTORY' }).getByTestId('select-cue').click();
  await page.evaluate(() => { location.hash = `${location.hash}/data`; });
  await page.getByTestId('tab-playout').click();
  await expect(page.getByTestId('verb-take')).toHaveAttribute('data-takes', /./);
  await page.getByTestId('verb-take').focus(); await expect(page.getByTestId('verb-take')).toBeFocused();
  const was = bridge.actions.length;
  await page.keyboard.down('NumpadEnter'); await page.waitForTimeout(1_300);
  await expect(page.locator('[data-holding]')).toHaveCount(0);
  await page.keyboard.up('NumpadEnter'); await page.waitForTimeout(300);
  // This cue is off, so Out has nothing to stop, and the button in focus is not pressed by it.
  expect(bridge.actions.length).toBe(was);
  // On the cue that is on, the same press is its Out.
  await page.locator('.pd-cue', { hasText: 'FAIL' }).getByTestId('select-cue').click();
  await page.getByTestId('verb-take').focus();
  await page.keyboard.press('NumpadEnter');
  await expect.poll(() => bridge.actions.length).toBe(was + 1);
  expect(takes()).toBe(2);
  await page.locator('.pd-cue', { hasText: 'VICTORY' }).getByTestId('select-cue').click();
  // The keys change while the key is down: its release ends the hold, and starts nothing.
  await setup.focus();
  await page.keyboard.down('F2'); await page.waitForTimeout(300);
  await ownKeys({ ...TAKE, 'verb:take': ['@F4:F4'] });
  await page.keyboard.up('F2'); await page.waitForTimeout(1_300);
  expect(takes()).toBe(2); expect(bridge.actions.length).toBe(was + 1);
});

test('shortcuts bind by position with Ctrl, Alt and Shift, take Å, Ä and Ö, and fire at once', async ({ page }) => {
  const { bridge } = await rehearsal(page);
  const takes = () => bridge.actions.filter((a) => a.verb === 'take' && a.slot.layer === 5).length;
  const cases: { key: string | { code: string; key: string }; label: string }[] = [
    { key: { code: 'BracketLeft', key: 'å' }, label: 'Å' },
    { key: { code: 'Quote', key: 'ä' }, label: 'Ä' },
    { key: { code: 'Semicolon', key: 'ö' }, label: 'Ö' },
    { key: 'Shift+Digit1', label: 'Shift+1' },
    { key: 'Control+KeyJ', label: 'Ctrl+J' },
    { key: 'Control+Shift+KeyK', label: 'Ctrl+Shift+K' },
    { key: 'Alt+KeyK', label: 'Alt+K' },
    { key: 'F2', label: 'F2' },
  ];
  let fired = 0;
  for (const c of cases) {
    await assign(page, 'VICTORY', c.key);
    await expect(page.locator('.pd-cue', { hasText: 'VICTORY' }).locator('.pd-cue-hotkey')).toHaveText(c.label);
    await parkFocusOffControls(page);
    await pressKey(page, c.key);
    fired += 1;
    await expect.poll(takes, { message: c.label }).toBe(fired);
  }
  // Typing keeps its keys: F2 in the cue name is just F2 in a text box.
  await page.getByTestId('cue-label').focus();
  await page.keyboard.press('F2');
  await page.waitForTimeout(300);
  expect(takes()).toBe(fired);
  await page.screenshot({ path: 'test-results/studio-shortcut-labels.png' });
});

// Issue #5340. The arrow a keypad digit types without Num Lock, the hidden Shift of Windows, and a dead key.
test('a keypad key fires its cue with Num Lock off, and moves the selection only where no cue has it', async ({ page }) => {
  const { bridge, id } = await rehearsal(page);
  const takes = () => bridge.actions.filter((a) => a.verb === 'take' && a.slot.layer === 5).length;
  const selected = () => page.locator('.pd-cue', { has: page.locator('[aria-current="true"]') }).getAttribute('data-row');
  const up = { code: 'Numpad8', key: 'ArrowUp' };
  await page.locator('.pd-cue').last().getByTestId('select-cue').click();
  await parkFocusOffControls(page);
  const last = await selected();
  await pressKey(page, up);
  await expect.poll(selected).not.toBe(last);
  expect(takes(), 'no cue has the key').toBe(0);

  await assign(page, 'VICTORY', up);
  await expect(page.locator('.pd-cue', { hasText: 'VICTORY' }).locator('.pd-cue-hotkey')).toHaveText('Num8');
  await page.locator('.pd-cue').last().getByTestId('select-cue').click();
  await parkFocusOffControls(page);
  await pressKey(page, up);
  for (let i = 0; i < 3; i++) await pressKey(page, { ...up, repeat: true });
  await expect.poll(takes).toBe(1);
  expect(await selected(), 'the selection stays').toBe(last);
  // Num Lock on and still an arrow: Shift is held, and the cue on the plain key is not meant.
  await pressKey(page, { ...up, modifierNumLock: true });
  await expect.poll(selected).not.toBe(last);
  // The arrow key itself is never the keypad's.
  await page.locator('.pd-cue').last().getByTestId('select-cue').click();
  await parkFocusOffControls(page);
  await page.keyboard.press('ArrowUp');
  await expect.poll(selected).not.toBe(last);
  // An open menu keeps the key from the cue.
  await page.locator('.pd-cue', { hasText: 'VICTORY' }).getByTestId('cue-menu').click();
  await pressKey(page, up);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  expect(takes()).toBe(1);

  // The keypad's `/` opens Find until a cue has it.
  const divide = { code: 'NumpadDivide', key: '/' };
  await parkFocusOffControls(page);
  await pressKey(page, divide);
  await expect(page.getByTestId('rundown-find')).toBeFocused();
  await assign(page, 'VICTORY', divide);
  await parkFocusOffControls(page);
  await pressKey(page, divide);
  await expect.poll(takes).toBe(2);
  // A dead key has a name of its own, and Shift with full stop on a Finnish keyboard is a key too.
  for (const key of [{ code: 'Equal', key: 'Dead' }, { code: 'Period', key: ':', shiftKey: true }]) {
    const before = takes();
    await assign(page, 'VICTORY', key);
    await expect(page.locator('.pd-cue', { hasText: 'VICTORY' }).locator('.pd-cue-hotkey')).not.toHaveText(/Dead|Num/);
    await parkFocusOffControls(page);
    await pressKey(page, key);
    await expect.poll(takes).toBe(before + 1);
  }
  // Ctrl+R was given once: it still fires where a show has it, and is not given again.
  await page.evaluate(async (show) => {
    const { loadShows, setCueShortcut } = await __noacgImport('/src/model/shows.ts');
    setCueShortcut(show, loadShows().find((s) => s.id === show)!.cues!.find((c) => c.label === 'VICTORY')!.id, 'ctrl+@KeyR:R');
  }, id);
  await settleDurableWrites(page);
  await page.reload();
  await expect(page.locator('.pd-cue', { hasText: 'VICTORY' }).locator('.pd-cue-hotkey')).toHaveText('Ctrl+R');
  await parkFocusOffControls(page);
  const fired = takes();
  await page.keyboard.press('Control+KeyR');
  await expect.poll(takes).toBe(fired + 1);
  const dialog = await openShortcut(page, 'VICTORY');
  await pressKey(page, 'Control+KeyR', dialog.getByRole('textbox'));
  await expect(dialog.getByRole('alert')).toContainText('The browser keeps');
});

test('unidentified producer diagnostics leave rundown geometry fixed and allow explicit clearing without cue ownership', async ({ page }) => {
  const { bridge } = await rehearsal(page);
  await page.locator('.pd-cue', { hasText: 'VT' }).getByTestId('select-cue').click();
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect.poll(() => !!bridge.runs['2-10']).toBe(true);
  const positions = () => page.locator('.pd-cue').evaluateAll(rows => rows.map(r => ({ id: r.getAttribute('data-row'), top: r.getBoundingClientRect().top, height: r.getBoundingClientRect().height })));
  const before = await positions();
  const stateCalls = bridge.stateCalls;
  bridge.restart();
  await expect.poll(() => bridge.stateCalls).toBeGreaterThan(stateCalls);
  await page.getByTestId('production-status').click();
  await expect(page.getByTestId('production-status-panel')).toContainText(/unidentified/i);
  expect(await positions()).toEqual(before);
  await expect(page.locator('.pd-cue')).toHaveCount(4);
  await page.screenshot({ path: 'test-results/studio-diagnostics.png', fullPage: true });
  await page.getByTestId('production-status').click();
  await page.getByTestId('verb-clear-slot').click();
  await expect.poll(() => bridge.actions.filter(a => a.verb === 'clear' && a.slot.layer === 10).length).toBe(1);
  // The fake models this actual server CLEAR, including anything queued on the slot.
  expect(bridge.actions.at(-1)?.slot).toMatchObject({ channel: 2, layer: 10 });
  expect(bridge.runs['2-10']).toBeUndefined();
});

test('Space Out diagnostics from a briefly unowned outgoing video keep cue positions and selection fixed', async ({ page }) => {
  const { bridge } = await rehearsal(page);
  const video = page.locator('.pd-cue', { hasText: 'VT' });
  await video.getByTestId('select-cue').click();
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect(page.getByTestId('verb-out')).toBeEnabled();
  const outgoing = bridge.runs['2-10']!;
  expect(outgoing.instance).toBeTruthy();
  const positions = () => page.locator('.pd-cue').evaluateAll(rows => rows.map(r => ({ id: r.getAttribute('data-row'), top: r.getBoundingClientRect().top, height: r.getBoundingClientRect().height })));
  const before = await positions();
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect.poll(() => bridge.actions.filter(a => a.verb === 'out').length).toBe(1);
  await expect.poll(() => bridge.runs['2-10']).toBeUndefined();
  // AMCP can accept Out before a fresh INFO shows the empty layer. Hold that intermediate
  // reply so the actual studio symptom is deterministic: the file remains without its instance.
  bridge.runs['2-10'] = { ...outgoing, instance: undefined };
  await page.getByTestId('production-status').click();
  const diagnostics = page.getByTestId('server-unidentified');
  await expect(diagnostics).toContainText('Unidentified item on 2-10');
  await expect(diagnostics).toContainText('VT');
  await expect(diagnostics).toContainText('This is not a playback failure by itself');
  await expect(page.locator('.pd-rundown').getByTestId('server-unidentified')).toHaveCount(0);
  expect(await positions()).toEqual(before);
  await expect(video).toHaveClass(/selected/);
  await expect(page.locator('.pd-cue')).toHaveCount(4);
  await page.screenshot({ path: 'test-results/studio-space-out-diagnostic.png', fullPage: true });
  bridge.runs['2-10'] = undefined;
  await expect(diagnostics).toHaveCount(0);
  expect(await positions()).toEqual(before);
  await expect(video).toHaveClass(/selected/);
  expect(bridge.actions.filter(a => a.verb === 'clear')).toHaveLength(0);
});

test('account expiry flushes delayed editor work and retains team recovery across reload and account changes', async ({ page }) => {
  await page.goto('/app#/home');
  await awaitDurableReady(page);
  await switchLibraryAndReload(page, 'account-a');
  await awaitDurableReady(page);
  const result = await page.evaluate(async () => {
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { createShowNamedChecked } = await __noacgImport('/src/model/shows.ts');
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { retainTeamEdit, acknowledgeTeamEdit, pendingTeamEdits } = await __noacgImport('/src/model/teamOutbox.ts');
    const { setAccountAuthoringEnabled, commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const base = { ...createShowNamedChecked('Team quiz').show, teamId: 'team-a' };
    const local = { ...base, name: 'Home edits' };
    retainTeamEdit('account-a', base.id, { token: 'base-revision', base, local, teamId: 'team-a', updatedBy: 'account-a' });
    acknowledgeTeamEdit('account-a', base.id, base);
    useTemplateStore.getState().applyTemplate(variantsFor('lower-third')[0].create({}), { resetSampleData: true });
    useTemplateStore.getState().setCss('/* latest pending edit */');
    setAccountAuthoringEnabled(false);
    useTemplateStore.getState().setCss('/* must not overwrite */');
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    return { id: base.id, css: useTemplateStore.getState().template.css, pending: pendingTeamEdits('account-a')[base.id].local.name };
  });
  expect(result.css).toBe('/* latest pending edit */');
  expect(result.pending).toBe('Home edits');
  await page.reload();
  await awaitDurableReady(page);
  expect(await page.evaluate(async () => {
    const { loadProject } = await __noacgImport('/src/model/project.ts');
    const { pendingTeamEdits } = await __noacgImport('/src/model/teamOutbox.ts');
    return { css: loadProject()?.template.css, names: Object.values(pendingTeamEdits('account-a')).map(e => e.local.name) };
  })).toEqual({ css: result.css, names: ['Home edits'] });
  await switchLibraryAndReload(page, 'account-b');
  await awaitDurableReady(page);
  expect(await page.evaluate(async () => { const { pendingTeamEdits } = await __noacgImport('/src/model/teamOutbox.ts'); return pendingTeamEdits('account-b'); })).toEqual({});
});

test('expiry commits pending cue and folder text, pauses their editing and leaves media transport usable', async ({ page }) => {
  await page.goto('/app#/home');
  await awaitDurableReady(page);
  await switchLibraryAndReload(page, 'transport-account');
  const { id, question, bridge } = await rehearsal(page);
  // The account switch left the page on the same hash route, so the helper's later init script
  // needs a document navigation before this fake studio is actually paired.
  await page.reload();
  await expect(page.locator('.pd-cue')).toHaveCount(4);
  await page.locator(`[data-row="${question}"]`).getByTestId('select-cue').click();
  await page.getByTestId('cue-label').fill('Pending cue name');
  await page.evaluate(async () => { const { setAccountAuthoringEnabled } = await __noacgImport('/src/model/durableStore.ts'); setAccountAuthoringEnabled(false); });
  expect(await page.evaluate(async ({ id, question }) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find(s => s.id === id)?.cues?.find(c => c.id === question)?.label;
  }, { id, question })).toBe('Pending cue name');
  await expect(page.getByTestId('cue-editor')).toHaveAttribute('inert', '');
  const folderId = await page.evaluate(async ({ id, question }) => {
    const { setAccountAuthoringEnabled } = await __noacgImport('/src/model/durableStore.ts');
    const { addFolderFromSelection } = await __noacgImport('/src/model/shows.ts');
    setAccountAuthoringEnabled(true);
    const added = addFolderFromSelection(id, [question], 'Original folder');
    if (added.error) throw new Error(added.error);
    return added.folderId!;
  }, { id, question });
  await page.locator('.pd-folder', { hasText: 'Original folder' }).getByTestId('select-folder').click();
  await page.getByTestId('folder-name-input').fill('Pending folder name');
  await page.evaluate(async () => { const { setAccountAuthoringEnabled } = await __noacgImport('/src/model/durableStore.ts'); setAccountAuthoringEnabled(false); });
  expect(await page.evaluate(async ({ id, folderId }) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find(s => s.id === id)?.folders?.find(f => f.id === folderId)?.name;
  }, { id, folderId })).toBe('Pending folder name');
  await expect(page.locator('[data-account-authoring="paused"]').filter({ has: page.getByTestId('folder-editor') })).toHaveAttribute('inert', '');
  await page.locator('.pd-cue', { hasText: 'VT' }).getByTestId('select-cue').click();
  await parkFocusOffControls(page);
  await page.keyboard.press('Space');
  await expect.poll(() => bridge.actions.filter(a => a.verb === 'take' && a.slot.layer === 10).length).toBe(1);
  // SPACE takes it off once the page holds the Take's answer (the clip on air), as an operator sees
  // it: the Take now leaves at the press (live-publishing W1), so the Bridge can hear it before the
  // page has its answer.
  await expect(page.getByTestId('verb-take')).toContainText('TAKE OFF');
  await page.keyboard.press('Space');
  await expect.poll(() => bridge.actions.filter(a => a.verb === 'out' && a.slot.layer === 10).length).toBe(1);
  expect(bridge.actions.filter(a => a.verb === 'take' && a.slot.layer === 10).length, 'taken once').toBe(1);
});

test('rundown admission refuses an oversized draft before adding a cue', async ({ page }) => {
  await rehearsal(page);
  const draft = await page.evaluate(async () => {
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const template = variantsFor('lower-third')[0].create({});
    template.name = 'Oversized draft';
    template.css += `/*${'x'.repeat(530000)}*/`;
    const { doc, error } = createGraphic(template, { name: template.name });
    if (error) throw new Error(error);
    return doc.id;
  });
  await page.getByTestId('add-graphic-pick').selectOption(draft);
  await page.getByTestId('add-graphic').click();
  await expect(page.getByTestId('rundown-note')).toContainText('512 KB');
  await expect(page.locator('.pd-cue')).toHaveCount(4);
  const bulk = await page.evaluate(async graphic => {
    const L = await __noacgImport('/src/model/library.ts');
    const S = await __noacgImport('/src/model/shows.ts');
    const { installPack } = await __noacgImport('/src/packs/graphicsPack.ts');
    const before = { graphics: L.loadGraphics().length, shows: S.loadShows().length };
    let error = '';
    try { await installPack({ name: 'Oversized set', description: '', graphics: [{ template: L.loadGraphics().find(g => g.id === graphic)!.template, cues: [] }] }); }
    catch (e) { error = (e as Error).message; }
    return { before, after: { graphics: L.loadGraphics().length, shows: S.loadShows().length }, error };
  }, draft);
  expect(bulk.error).toContain('512 KB');
  expect(bulk.after).toEqual(bulk.before);
});

test('SVG import strips non-rendering editor payload while keeping artwork and identifying fully off-canvas text', async ({ page }) => {
  await page.goto('/app#/home');
  const result = await page.evaluate(async () => {
    const { importSvgMarkup } = await __noacgImport('/src/assets/svgImport.ts');
    const source = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 20 100 100"><metadata>${'private-editor-data'.repeat(35000)}</metadata><title>Quiz artwork</title><defs><linearGradient id="paint"><stop stop-color="red"/></linearGradient></defs><rect x="10" y="20" width="100" height="100" fill="url(#paint)"/><text x="20" y="60">Visible question</text><g transform="translate(500 0)"><text x="20" y="60">Hidden question</text></g></svg>`;
    const imported = importSvgMarkup(source);
    return { markup: imported.markup, candidates: imported.candidates.map(c => ({ sample: c.sample, outside: !!c.outsideCanvas })), notices: imported.notices };
  });
  expect(result.markup).not.toContain('private-editor-data');
  expect(result.markup).toContain('linearGradient');
  expect(result.markup).toContain('Quiz artwork');
  expect(result.candidates).toContainEqual({ sample: 'Visible question', outside: false });
  expect(result.candidates).toContainEqual({ sample: 'Hidden question', outside: true });
  expect(result.notices.join(' ')).toContain('outside the canvas');
});

test('metadata preparation adopts while on air, and a new stage resolution waits until air is clear', async ({ page }) => {
  // Graphic changes are the swapper's (per-graphic replacement, e2e/output-prepare.spec.ts); what
  // the preparer itself decides is metadata, and the whole-page reload a new resolution needs.
  await page.goto('/app#/home');
  const result = await page.evaluate(async () => {
    const { createPreparer } = await __noacgImport('/src/output/prepare.ts');
    let onAir = 1, now = 0, adopted = 0, rechecked = 0, reloaded = 0, applied = 0;
    const swapper = { apply: async () => { applied++; return 0; }, beforePlay() {}, afterStop() {}, tick() {}, waiting: () => [], failed: () => [], holds: () => true };
    const HD = { width: 1920, height: 1080, label: 'HD' };
    const held = { n: 1, at: '', h: 'old', g: {} };
    const payload = { v: 2 as const, graphics: [], cues: [], resolution: HD, ver: { n: 2, at: '', h: 'old', g: {} } };
    const base = {
      swapper, resolution: HD, newBuild: async () => false, resolve: async () => payload, onAir: () => onAir,
      recheck: async () => { rechecked++; }, report: () => {}, reload: async () => { reloaded++; return true; },
      adopt: () => { adopted++; return true; }, now: () => now,
    };
    createPreparer({ ...base, held }).request({ id: 'metadata-only', n: 2, h: 'old' });
    await new Promise(resolve => setTimeout(resolve, 0));
    const metadata = { adopted, rechecked, reloaded, applied };
    payload.ver = { n: 3, at: '', h: 'new', g: {} };
    payload.resolution = { width: 1280, height: 720, label: '720p' };
    const resized = createPreparer({ ...base, held });
    resized.request({ id: 'new-resolution', n: 3, h: 'new' });
    await new Promise(resolve => setTimeout(resolve, 0));
    const beforeClear = reloaded;
    onAir = 0; now = 16000; resized.tick();
    await new Promise(resolve => setTimeout(resolve, 0));
    return { metadata, beforeClear, afterClear: reloaded };
  });
  expect(result).toEqual({ metadata: { adopted: 1, rechecked: 1, reloaded: 0, applied: 1 }, beforeClear: 0, afterClear: 1 });
});

test('cloud acknowledgement covers the current working revision; failed writes stay visibly pending and session loss pauses authoring', async ({ page }) => {
  const owner = '00000000-0000-4000-8000-000000000001';
  const user = { id: owner, aud: 'authenticated', role: 'authenticated', email: 'rehearsal@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const token = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: owner, exp: expires, role: 'authenticated' })).toString('base64url')}.test`;
  await standInBackendConfig(page, 'https://cloudmock.invalid');
  await page.addInitScript(({ owner, user, token, expires }) => {
    if (window.top !== window) return;
    localStorage.setItem('spx-gfx-account', owner);
    if (!localStorage.getItem('sb-cloudmock-auth-token')) localStorage.setItem('sb-cloudmock-auth-token', JSON.stringify({ access_token: token, refresh_token: 'test-refresh', expires_in: 3600, expires_at: expires, token_type: 'bearer', user }));
  }, { owner, user, token, expires });
  const rows = new Map<string, { id: string; kind: string; body: { updatedAt: string; template?: { css: string } }; deleted: boolean }>();
  let failWrites = false;
  let releaseLists!: () => void;
  const firstRead = new Promise<void>(resolve => { releaseLists = resolve; });
  await page.route('https://cloudmock.invalid/**', async route => {
    const request = route.request(), url = new URL(request.url());
    const respond = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname === '/auth/v1/user') return respond(user);
    if (url.pathname === '/auth/v1/logout') return respond({});
    if (url.pathname === '/rest/v1/documents') {
      if (request.method() === 'GET') {
        await firstRead;
        const kind = url.searchParams.get('kind')?.replace('eq.', '');
        const found = [...rows.values()].filter(row => row.kind === kind);
        return respond(url.searchParams.get('select')?.includes('body,') ? found : found.map(row => ({ id: row.id, deleted: row.deleted, updatedAt: row.body.updatedAt })));
      }
      if (request.method() === 'POST') {
        if (failWrites) return respond({ message: 'Injected cloud write failure', code: 'XX000' }, 503);
        const row = request.postDataJSON();
        rows.set(row.id, row);
        return respond({ body: row.body });
      }
      if (request.method() === 'PATCH') {
        if (failWrites) return respond({ message: 'Injected cloud write failure', code: 'XX000' }, 503);
        return respond(conditionalUpdate(url, rows, request.postDataJSON()));
      }
      return respond([]);
    }
    if (url.pathname === '/rest/v1/rpc/team_overview') return respond({ code: 'PGRST202', message: 'Could not find the function' }, 404);
    return respond([]);
  });
  await page.goto('/app#/home');
  // Checking the cloud revision is a save in flight: quiet, never Synced before it is confirmed
  // (playout-workflow-simplification AC-12).
  await expect(page.locator('.sync-status')).toHaveAccessibleName('Sync: Syncing');
  await expect(page.locator('.sync-status')).toHaveText('Syncing');
  await expect(page.locator('.sync-status')).toHaveAttribute('data-tone', 'quiet');
  await expect(page.getByTestId('account-save-notice')).toHaveCount(0);
  releaseLists();
  await expect(page.locator('.sync-status')).toHaveAccessibleName('Sync: Synced', { timeout: 20000 });
  await expect(page.locator('.sync-status')).toHaveAttribute('data-tone', 'ok');
  await expect(page.getByTestId('account-save-notice')).toHaveCount(0);
  // The details open on demand, with the one action that helps.
  await page.locator('.sync-status').click();
  await expect(page.getByTestId('sync-detail')).toContainText('Saved to the cloud at');
  await expect(page.getByTestId('sync-action')).toHaveText('Sync now');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sync-panel')).toHaveCount(0);
  expect(await page.locator('.home-page').evaluate(el => el.getBoundingClientRect().height)).toBe(await page.evaluate(() => window.innerHeight));
  await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
    useTemplateStore.getState().setCss('/* current cloud revision */');
    // Deliberately before the 800 ms autosave. Retry must cover this edit.
    await syncNow();
  });
  await expect(page.locator('.sync-status')).toHaveAccessibleName('Sync: Synced', { timeout: 20000 });
  expect([...rows.values()].find(row => row.kind === 'project')?.body.template?.css).toBe('/* current cloud revision */');
  failWrites = true;
  await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { syncNow } = await __noacgImport('/src/backend/syncController.ts');
    useTemplateStore.getState().setCss('/* failed save stays here */');
    await syncNow();
  });
  // A failed write shows at once, without waiting out the minute.
  await expect(page.locator('.sync-status')).toHaveAccessibleName('Sync: Not synced');
  await expect(page.locator('.sync-status')).toHaveAttribute('data-tone', 'warn');
  await expect(page.getByTestId('account-save-notice')).toContainText('Not saved to cloud');
  expect([...rows.values()].find(row => row.kind === 'project')?.body.template?.css).toBe('/* current cloud revision */');
  await page.evaluate(async () => { const { getSupabase } = await __noacgImport('/src/backend/supabase.ts'); await (await getSupabase())!.auth.signOut({ scope: 'local' }); });
  await expect(page.getByTestId('account-save-notice')).toContainText('Account editing paused');
  await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 600 });
  await page.getByTestId('analytics-consent').getByRole('button', { name: 'No thanks' }).click();
  const lastControl = page.locator('.home-page').getByRole('button', { name: '+ New graphic', exact: true }).last();
  // Scrolled to the END, which is what the reserved space is for: "if needed" stops scrolling as
  // soon as the control is anywhere in the viewport, under the notice included.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const pausedNotice = await page.getByTestId('account-save-notice').boundingBox();
  const control = await lastControl.boundingBox();
  expect(control!.y + control!.height).toBeLessThanOrEqual(pausedNotice!.y);
  await page.screenshot({ path: 'test-results/studio-account-paused.png', fullPage: true });
  expect(await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    useTemplateStore.getState().setCss('/* refused after expiry */');
    return useTemplateStore.getState().template.css;
  })).toBe('/* failed save stays here */');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});


// playout-workflow-simplification D14, reproduced before it was fixed: two tabs on one library.
// A change made in tab A is A's to push, so tab B never ran a pass for it and read "Syncing" until
// its own next pass (never, beside the other tab), turning to Not synced after a minute about work
// that was saved. A's confirmed pass now reaches B.
test('a second tab returns to Synced when the tab that made the change confirms it', async ({ context }) => {
  test.setTimeout(120_000);
  const owner = '00000000-0000-4000-8000-000000000001';
  const user = { id: owner, aud: 'authenticated', role: 'authenticated', email: 'rehearsal@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const token = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: owner, exp: expires, role: 'authenticated' })).toString('base64url')}.test`;
  const rows = new Map<string, { id: string; kind: string; body: { updatedAt: string }; deleted: boolean }>();
  await standInBackendConfig(context, 'https://cloudmock.invalid');
  await context.addInitScript(({ owner, user, token, expires }) => {
    if (window.top !== window) return;
    localStorage.setItem('spx-gfx-account', owner);
    if (!localStorage.getItem('sb-cloudmock-auth-token')) localStorage.setItem('sb-cloudmock-auth-token', JSON.stringify({ access_token: token, refresh_token: 'test-refresh', expires_in: 3600, expires_at: expires, token_type: 'bearer', user }));
  }, { owner, user, token, expires });
  await context.route('https://cloudmock.invalid/**', async route => {
    const request = route.request(), url = new URL(request.url());
    const respond = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname === '/auth/v1/user') return respond(user);
    if (url.pathname === '/rest/v1/documents') {
      if (request.method() === 'GET') {
        const kind = url.searchParams.get('kind')?.replace('eq.', '');
        const found = [...rows.values()].filter(row => row.kind === kind);
        return respond(url.searchParams.get('select')?.includes('body,') ? found : found.map(row => ({ id: row.id, deleted: row.deleted, updatedAt: row.body.updatedAt })));
      }
      if (request.method() === 'POST') { const row = request.postDataJSON(); rows.set(row.id, row); return respond({ body: row.body }); }
      if (request.method() === 'PATCH') return respond(conditionalUpdate(url, rows, request.postDataJSON()));
      return respond([]);
    }
    if (url.pathname === '/rest/v1/rpc/team_overview') return respond({ code: 'PGRST202', message: 'Could not find the function' }, 404);
    return respond([]);
  });
  const a = await context.newPage();
  await a.goto('/app#/home');
  await expect(a.locator('.sync-status')).toHaveText('Synced', { timeout: 20_000 });
  const b = await context.newPage();
  await b.goto('/app#/home');
  await expect(b.locator('.sync-status')).toHaveText('Synced', { timeout: 20_000 });
  const before = rows.size;
  await a.evaluate(async () => {
    const { createLook } = await __noacgImport('/src/model/packets.ts');
    createLook('From tab A', { styleTag: 'minimal', palette: { id: 'captured', name: 'Captured', styleTags: ['minimal'], accent: '#22aa66', text: '#ffffff', textDim: 'rgba(255,255,255,0.7)', panel: 'rgba(12,14,18,0.92)' }, fontId: null, customFont: null });
  });
  // B hears the change, and says it is in flight, quietly.
  await expect(b.locator('.sync-status')).toHaveText('Syncing');
  await expect.poll(() => rows.size, { timeout: 20_000 }).toBeGreaterThan(before);
  await expect(a.locator('.sync-status')).toHaveText('Synced');
  // A's confirmation reaches B, which ran no pass of its own.
  await expect(b.locator('.sync-status')).toHaveText('Synced', { timeout: 10_000 });
  // Regaining focus with nothing unsaved re-checks without announcing it (D14, reproduced as a
  // Synced, Syncing, Synced flicker on every window switch).
  const flicker = await a.evaluate(async () => {
    const chip = document.querySelector('.sync-status')!;
    const texts: string[] = [];
    const watch = new MutationObserver(() => texts.push(chip.textContent ?? ''));
    watch.observe(chip, { childList: true, subtree: true, characterData: true });
    window.dispatchEvent(new Event('focus'));
    await new Promise((resolve) => setTimeout(resolve, 3000));
    watch.disconnect();
    return texts;
  });
  expect(flicker).not.toContain('Syncing');
  await expect(a.locator('.sync-status')).toHaveText('Synced');
});

// TWO TABS EDITING ONE TEAM PRODUCTION (#3198). The production page and a workspace window of one
// account both edit it. The page's save is still out when the workspace's edit is kept, and the
// page then closes. Both edits reach the record, the page's exactly once, and the workspace never
// sends the page's edit while the page is still open (#3092).
test('a tab that closes mid-save keeps its team edit when another tab edits the same production', async ({ context }) => {
  const owner = '00000000-0000-4000-8000-000000000001', team = '00000000-0000-4000-8000-000000000010';
  const user = { id: owner, aud: 'authenticated', role: 'authenticated', email: 'two-tabs@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const token = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: owner, exp: expires, role: 'authenticated' })).toString('base64url')}.test`;
  type Doc = { id: string; name: string; cues?: { label?: string }[] };
  const state = { doc: null as Doc | null, token: '2026-10-06T00:00:00.000Z', revision: 0, holdFrom: null as Page | null, held: 0, sent: [] as { from: Page | null; doc: Doc; landed: boolean }[] };
  await standInBackendConfig(context, 'https://cloudmock.invalid');
  await context.addInitScript(({ owner, user, token, expires }) => {
    if (window.top !== window) return;
    localStorage.setItem('spx-gfx-account', owner);
    if (!localStorage.getItem('sb-cloudmock-auth-token')) localStorage.setItem('sb-cloudmock-auth-token', JSON.stringify({ access_token: token, refresh_token: 'test-refresh', expires_in: 3600, expires_at: expires, token_type: 'bearer', user }));
  }, { owner, user, token, expires });
  await context.route('https://cloudmock.invalid/**', async route => {
    const request = route.request(), url = new URL(request.url());
    const respond = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (url.pathname === '/auth/v1/user') return respond(user);
    if (url.pathname === '/rest/v1/teams') return respond(state.doc ? [{ id: team, name: 'Two tabs', join_code: 'testcode', owner_id: owner, created_at: state.token }] : []);
    if (url.pathname === '/rest/v1/team_members') return respond(state.doc ? [{ team_id: team, user_id: owner, display_name: 'Operator', role: 'owner', joined_at: state.token }] : []);
    if (url.pathname === '/rest/v1/team_productions') return respond(state.doc ? [{ id: state.doc.id, team_id: team, updated_at: state.token, updated_by: owner, doc: state.doc }] : []);
    if (url.pathname === '/rest/v1/rpc/team_designs_state' || url.pathname === '/rest/v1/rpc/team_overview') return respond({ code: 'PGRST202', message: 'Could not find the function' }, 404);
    if (/\/rpc\/team_production_save(_v2)?$/.test(url.pathname)) {
      const from = request.frame().page();
      const { p_expected, p_doc } = request.postDataJSON();
      const sent = { from, doc: p_doc as Doc, landed: false };
      state.sent.push(sent);
      // The page's save never comes back: it is still out when the page closes.
      if (from === state.holdFrom) { state.held++; return new Promise<void>(() => {}); }
      if (p_expected !== state.token) return respond({ saved: false, updated_at: state.token, updated_by: owner, doc: state.doc });
      state.doc = p_doc;
      sent.landed = true;
      state.token = new Date(Date.parse('2026-10-06T00:00:00Z') + ++state.revision).toISOString();
      return respond({ saved: true, updated_at: state.token, updated_by: owner, doc: state.doc });
    }
    return respond([]);
  });
  // The app starts team sync itself once its session is confirmed, stopping any earlier start and
  // emptying the team records while it does. An edit made then would land on the personal record
  // this fixture made the team production from. So wait for the app's own start, then read.
  const startTeam = async (page: Page) => {
    await expect.poll(() => page.evaluate(async () => (await __noacgImport('/src/model/teamShows.ts')).teamShowsStatus())).toBe('ready');
    await page.evaluate(async () => { await (await __noacgImport('/src/backend/teamProductions.ts')).refreshTeams(); });
  };
  const teamOf = (page: Page, id: string) => page.evaluate(async id => (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)?.teamId, id);
  const saving = (page: Page, id: string) => page.evaluate(async id => (await __noacgImport('/src/backend/teamProductions.ts')).getTeamState().saving[id] ?? null, id);

  const productionPage = await context.newPage();
  await productionPage.goto('/app#/home');
  await awaitDurableReady(productionPage);
  const id = await productionPage.evaluate(async () => {
    const m = await __noacgImport('/src/model/shows.ts'), { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const show = m.createShowNamedChecked('Studio run').show;
    m.addGraphicToShow(show.id, { ...variantsFor('lower-third')[0].create({}), name: 'Guests' });
    return show.id;
  });
  await settleDurableWrites(productionPage);
  state.doc = await productionPage.evaluate(async id => (await __noacgImport('/src/model/shows.ts')).loadShows().find(s => s.id === id)!, id);
  await startTeam(productionPage);
  await expect.poll(() => teamOf(productionPage, id)).toBe(team);
  const workspace = await context.newPage();
  await workspace.goto('/app#/home');
  await awaitDurableReady(workspace);
  await startTeam(workspace);
  await expect.poll(() => teamOf(workspace, id)).toBe(team);

  // The production page renames the cue; its save goes and is never answered.
  state.holdFrom = productionPage;
  await productionPage.evaluate(async id => {
    const m = await __noacgImport('/src/model/shows.ts');
    m.updateShowCue(id, m.loadShows().find(s => s.id === id)!.cues![0].id, { label: 'From the page' });
  }, id);
  await expect.poll(() => state.held).toBe(1);
  // The workspace renames the production; its save lands.
  await workspace.evaluate(async id => { (await __noacgImport('/src/model/shows.ts')).renameShowChecked(id, 'Renamed in the workspace'); }, id);
  await expect.poll(() => state.doc?.name).toBe('Renamed in the workspace');
  await expect.poll(() => saving(workspace, id)).toBeNull();
  await workspace.evaluate(async () => { await (await __noacgImport('/src/backend/teamProductions.ts')).refreshTeams(); });
  const fromPage = (doc: Doc) => doc.cues?.[0]?.label === 'From the page';
  expect(state.sent.filter(s => s.from === workspace && fromPage(s.doc)), 'the workspace leaves the open page its own edit').toEqual([]);

  // The page closes with its save still out. Its edit is the workspace's to send now.
  await productionPage.close({ runBeforeUnload: true });
  await expect.poll(() => state.doc?.cues?.[0]?.label).toBe('From the page');
  expect(state.doc?.name, "the workspace's own edit stands").toBe('Renamed in the workspace');
  await expect.poll(() => saving(workspace, id)).toBeNull();
  await workspace.evaluate(async () => { await (await __noacgImport('/src/backend/teamProductions.ts')).refreshTeams(); });
  await settleDurableWrites(workspace);
  expect(state.sent.filter(s => s.landed && fromPage(s.doc)).length, "the page's edit lands exactly once").toBe(1);
  expect(await workspace.evaluate(async owner => Object.keys((await __noacgImport('/src/model/teamOutbox.ts')).pendingTeamEdits(owner)), owner), 'nothing is left to send again').toEqual([]);
  await workspace.unrouteAll({ behavior: 'ignoreErrors' });
});
