// covers: src/components/playoutKeys.ts, src/components/fields/typingFocus.ts, src/components/AccountAuthoringGate.tsx
// covers: src/components/home/{CueEditor,CueShortcutDialog,FolderEditor,ProductionShell}.tsx
//
// A BOX THAT CLOSES WHILE IT IS TYPED IN. Editing pauses when the account's session runs out, and the
// browser takes the focus from the box. The next letters must not be the operator's keys: a space took
// the graphic off air (https://github.com/NoaCG/NoaCG-Studio/issues/4532). The same for a box that goes
// away under its typing (https://github.com/NoaCG/NoaCG-Studio/issues/4572). A cue that becomes
// read-only under its typed form is in ograf-controls.spec.ts.

import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { awaitDurableReady } from './_durable';

/** A production of an account's library, its graphic on air and its cue open. */
async function onAir(page: Page) {
  await page.goto('/app#/home');
  await awaitDurableReady(page);
  const reloaded = page.waitForEvent('load');
  await page.evaluate(async () => {
    const { bindLibraryToAccount } = await __noacgImport('/src/backend/accountLibrary.ts');
    void bindLibraryToAccount('typing-account');
  });
  await reloaded;
  await awaitDurableReady(page);
  await bootstrapGraphic(page, { name: 'Hairline' });
  await openProductionWithCurrent(page, 'Pause Night');
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  const take = page.getByTestId('verb-take');
  await expect(take).toContainText(/off/i);
  return {
    take,
    editor: page.getByTestId('cue-editor'),
    value: page.locator('.pd-fields input[type="text"], .pd-fields input:not([type]), .pd-fields textarea').first(),
    place: page.locator('.typing-gone'),
  };
}

/** What the end of the session does (backend/syncController.ts). */
const editing = (page: Page, allowed: boolean) =>
  page.evaluate(async (allowed) => {
    const { setAccountAuthoringEnabled } = await __noacgImport('/src/model/durableStore.ts');
    setAccountAuthoringEnabled(allowed);
  }, allowed);

const focusOn = (page: Page) => page.evaluate(() => document.activeElement?.tagName);

test('typing on after editing pauses reaches no key, until its person leaves', async ({ page }) => {
  const { take, editor, value, place } = await onAir(page);
  const cues = page.getByTestId('cue-list').locator('.pd-cue');
  const stillOn = async () => {
    await page.waitForTimeout(400);
    await expect(take).toContainText(/off/i);
    await expect(cues).toHaveCount(1);
  };

  await value.click();
  await page.keyboard.type('Mar');
  await editing(page, false);
  await expect(editor).toHaveAttribute('inert', '');
  await expect(place).toBeFocused();
  await page.keyboard.type(' r0');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Control+z');
  await stillOn();

  // A press into the closed box is still typing.
  const at = (await value.boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await page.keyboard.type(' r0');
  await stillOn();
  await expect(place).toBeFocused();

  // Editing comes back: a click, and the box takes letters again.
  await editing(page, true);
  await page.keyboard.type(' ');
  await stillOn();
  await value.click();
  await expect(place).toHaveCount(0);
  await page.keyboard.press('End');
  await page.keyboard.type('ia');
  await expect(value).toHaveValue(/Maria$/);

  // The cue's name closes with it. Escape gives the keys back.
  await page.getByTestId('cue-label').click();
  await editing(page, false);
  await page.keyboard.type(' ');
  await stillOn();
  await page.keyboard.press('Escape');
  await expect(place).toHaveCount(0);
  await expect(editor).toBeVisible();
  await page.keyboard.press('Space');
  await expect(take).not.toContainText(/off/i);
});

test('a loss the browser does not report, and presses that leave', async ({ page }) => {
  const { take, editor, value, place } = await onAir(page);
  const away = (is: boolean) => page.evaluate((is) => void (document.hasFocus = () => !is), is);
  const row = page.getByTestId('cue-list').locator('.pd-cue-label').first();
  const backOn = async () => {
    await take.click();
    await expect(take).toContainText(/off/i);
  };

  // Closed, and open again, behind another window.
  await value.click();
  await away(true);
  await editing(page, false);
  await expect.poll(() => focusOn(page)).toBe('BODY');
  await editing(page, true);
  await expect(editor).not.toHaveAttribute('inert', '');
  await away(false);
  await expect(place).toHaveCount(0);
  await page.keyboard.type(' ');
  await expect(place).toBeFocused();
  await expect(take).toContainText(/off/i);
  // A Shift-click keeps the focus where it is, and is a press elsewhere all the same.
  await row.click({ modifiers: ['Shift'] });
  await expect(place).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(take).not.toContainText(/off/i);
  await backOn();

  // Escape as the first key: nothing but the end of the hold.
  await value.click();
  await away(true);
  await editing(page, false);
  await expect.poll(() => focusOn(page)).toBe('BODY');
  await away(false);
  await page.keyboard.press('Escape');
  await expect(place).toHaveCount(0);
  await expect(editor).toBeVisible();
  await page.keyboard.press('Space');
  await expect(take).not.toContainText(/off/i);
  await backOn();

  // A press where a closed box lies out of sight, scrolled away under something else.
  const monitor = page.getByTestId('program-stage');
  const over = (await monitor.boundingBox())!;
  const spot = { x: over.x + over.width / 2, y: over.y + over.height / 2 };
  await value.evaluate((box, { x, y }) => {
    const at = box.getBoundingClientRect();
    (box as HTMLElement).style.cssText = `position:relative;z-index:-1;left:${x - at.x - at.width / 2}px;top:${y - at.y - at.height / 2}px`;
  }, spot);
  await page.mouse.click(spot.x, spot.y);
  await page.keyboard.press('Space');
  await expect(take).not.toContainText(/off/i);
});

test('who left the box, or was never in one, has the keys when editing pauses', async ({ page }) => {
  const { take, editor, value, place } = await onAir(page);
  await value.click();
  await page.keyboard.press('Escape');
  await value.evaluate((box) => (box as HTMLElement).blur());
  await editing(page, false);
  await expect(editor).toHaveAttribute('inert', '');
  await page.keyboard.press('Space');
  await expect(take).not.toContainText(/off/i);
  await editing(page, true);
  await take.click();
  await expect(take).toContainText(/off/i);

  // A button of the editor in focus is no box.
  await editor.locator('button:enabled').first().focus();
  await editing(page, false);
  await expect.poll(() => focusOn(page)).toBe('BODY');
  await expect(place).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(take).not.toContainText(/off/i);
});

test('a folder’s name that closes keeps its letters from the keys', async ({ page }) => {
  const { take, place } = await onAir(page);
  await page.evaluate(async () => {
    const { loadShows, addFolderFromSelection } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((one) => location.hash.includes(one.id))!;
    addFolderFromSelection(show.id, [show.cues![0].id], 'First half');
  });
  await page.locator('.pd-folder', { hasText: 'First half' }).getByTestId('select-folder').click();
  await page.getByTestId('folder-name-input').click();
  await editing(page, false);
  await expect(place).toBeFocused();
  await page.keyboard.type(' 0');
  await page.keyboard.press('Delete');
  await page.waitForTimeout(400);
  await expect(page.locator('.pd-folder', { hasText: 'First half' })).toHaveCount(1);
  await expect(page.frameLocator('[data-testid="program-stage"] iframe[title="Hairline"]').locator('body')).toBeVisible();
  await page.locator('.pd-cue-label').first().click();
  await expect(take).toContainText(/off/i);
});

/** What another page of the production writes. */
const elsewhere = (page: Page, what: 'connect' | 'disconnect' | 'folder' | 'no folder' | 'second cue' | 'no second cue') =>
  page.evaluate(async (what) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const show = shows.loadShows().find((one) => location.hash.includes(one.id))!;
    if (what === 'connect') shows.setFieldBinding(show.id, 'Hairline', 'f0', 'match.title');
    if (what === 'disconnect') shows.setFieldBinding(show.id, 'Hairline', 'f0', null);
    if (what === 'folder') shows.addFolderFromSelection(show.id, [show.cues![0].id], 'First half');
    if (what === 'no folder') shows.removeFolder(show.id, show.folders![0].id);
    if (what === 'second cue') shows.addShowCue(show.id, show.graphics[0].id, { label: 'Second' });
    if (what === 'no second cue') shows.removeShowCue(show.id, show.cues![1].id);
    window.dispatchEvent(new CustomEvent('spx-data-changed'));
    await new Promise((drawn) => setTimeout(drawn));
  }, what);

test('a box that goes away under its typing keeps the next letters from the keys', async ({ page }) => {
  const { take, value, place } = await onAir(page);
  const away = (is: boolean) => page.evaluate((is) => void (document.hasFocus = () => !is), is);
  const held = async () => {
    await page.keyboard.type(' r0');
    await expect(place).toBeFocused();
    await page.waitForTimeout(400);
    await expect(take).toContainText(/off/i);
    await page.keyboard.press('Escape');
    await expect(place).toHaveCount(0);
  };

  await value.click();
  await page.keyboard.type('Mar');
  await elsewhere(page, 'connect');
  await expect(place).toBeFocused();
  await held();

  // Enter in a box that stays is not leaving it. Another window is in front when it goes.
  await elsewhere(page, 'disconnect');
  await value.click();
  await page.keyboard.type('ia');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  await away(true);
  await elsewhere(page, 'connect');
  await away(false);
  await held();

  // Nor is a key of a composed word: Safari marks its last one by the code alone.
  for (const composed of [{ key: 'Enter', isComposing: true }, { key: 'Escape', keyCode: 229 }]) {
    await elsewhere(page, 'disconnect');
    await value.click();
    await value.evaluate((box, key) => box.dispatchEvent(new KeyboardEvent('keydown', { ...key, bubbles: true })), composed);
    await elsewhere(page, 'connect');
    await held();
  }

  // Who types on after Escape, or after a press that left the focus in the box, is typing again.
  await elsewhere(page, 'disconnect');
  await value.click();
  await page.keyboard.press('Escape');
  await value.focus();
  await page.evaluate(() => window.addEventListener('mousedown', (e) => e.preventDefault(), { once: true }));
  await page.getByTestId('program-stage').click();
  await page.keyboard.type('x');
  await elsewhere(page, 'connect');
  await held();

  // Nor is a new line in a text area, in a dialog that goes at once or later.
  for (const after of [50, 1000]) {
    await page.evaluate((after) => {
      const dialog = document.body.appendChild(document.createElement('div'));
      dialog.setAttribute('role', 'dialog');
      const box = dialog.appendChild(document.createElement('textarea'));
      box.addEventListener('keydown', (e) => e.key === 'Enter' && setTimeout(() => dialog.remove(), after));
      box.focus();
    }, after);
    await page.keyboard.type('Row 1');
    await page.keyboard.press('Enter');
    await expect(place).toBeFocused();
    await held();
  }

  // Switched off by another page.
  await elsewhere(page, 'disconnect');
  await value.click();
  await value.evaluate((box) => void ((box as HTMLInputElement).disabled = true));
  await expect.poll(() => focusOn(page)).not.toBe('TEXTAREA');
  await held();
  await page.keyboard.press('Space');
  await expect(take).not.toContainText(/off/i);

  // A folder's name, with nothing on air: Space would put a graphic on.
  await elsewhere(page, 'folder');
  await page.locator('.pd-folder', { hasText: 'First half' }).getByTestId('select-folder').click();
  await page.getByTestId('folder-name-input').click();
  await page.keyboard.type('A');
  await elsewhere(page, 'no folder');
  await page.keyboard.type(' ');
  await expect(place).toBeFocused();
  await page.waitForTimeout(400);
  await expect(take).not.toContainText(/off/i);
});

test('the key for a cue shortcut reaches no verb when another page removes the cue', async ({ page }) => {
  const { take, place } = await onAir(page);
  await elsewhere(page, 'second cue');
  await page.locator('.pd-cue', { hasText: 'Second' }).getByTestId('cue-menu').click();
  await page.getByTestId('cue-shortcut').click();
  const capture = page.getByTestId('shortcut-capture');
  await expect(capture).toBeFocused();
  await elsewhere(page, 'no second cue');
  await expect(capture).toHaveCount(0);
  await page.keyboard.press('0');
  await expect(place).toBeFocused();
  await page.waitForTimeout(400);
  await expect(take).toContainText(/off/i);

  // Closed by its own person, it holds nothing.
  await page.keyboard.press('Escape');
  await page.locator('.pd-cue').first().getByTestId('cue-menu').click();
  await page.getByTestId('cue-shortcut').click();
  await expect(capture).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(capture).toHaveCount(0);
  await expect(place).toHaveCount(0);
});

test('a box that its own person takes away leaves them the keys', async ({ page }) => {
  const { take, value, place } = await onAir(page);
  const toggles = async (to: 'on' | 'off') => {
    await expect(place).toHaveCount(0);
    await page.keyboard.press('Space');
    if (to === 'on') await expect(take).toContainText(/off/i);
    else await expect(take).not.toContainText(/off/i);
  };
  const name = page.getByTestId('production-name-input');

  await page.getByTestId('production-name').click();
  await name.fill('Pause Evening');
  await page.keyboard.press('Enter');
  await expect(name).toHaveCount(0);
  await toggles('off');

  await page.getByTestId('production-name').click();
  await page.keyboard.type('x');
  await page.keyboard.press('Escape');
  await expect(name).toHaveCount(0);
  await toggles('on');

  // A press that leaves the focus in the box, which then goes.
  await value.click();
  await page.keyboard.type('x');
  await page.evaluate(() => window.addEventListener('mousedown', (e) => e.preventDefault(), { once: true }));
  await page.getByTestId('program-stage').click();
  expect(await focusOn(page)).not.toBe('BODY');
  await elsewhere(page, 'connect');
  await toggles('off');
  await elsewhere(page, 'disconnect');

  // A moment after Enter, and a dialog that closes when its answer comes.
  const goesAfter = (ms: number, dialog = false) =>
    page.evaluate(([ms, dialog]) => {
      const around = document.body.appendChild(document.createElement('div'));
      if (dialog) around.setAttribute('role', 'dialog');
      const box = around.appendChild(document.createElement('input'));
      box.addEventListener('keydown', (e) => e.key === 'Enter' && setTimeout(() => around.remove(), Number(ms)));
      box.focus();
    }, [ms, dialog]);
  await goesAfter(150);
  await page.keyboard.type('x');
  await page.keyboard.press('Enter');
  await expect.poll(() => focusOn(page)).toBe('BODY');
  await toggles('on');
  await goesAfter(1000, true);
  await page.keyboard.type('x');
  await page.keyboard.press('Enter');
  await expect.poll(() => focusOn(page)).toBe('BODY');
  await toggles('off');

  // A box that switches itself off on Enter, as a fade the server cannot do.
  await value.click();
  await value.evaluate((box) => box.addEventListener('keydown', (e) => (e as KeyboardEvent).key === 'Enter' && ((box as HTMLInputElement).disabled = true)));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  await toggles('on');
});
