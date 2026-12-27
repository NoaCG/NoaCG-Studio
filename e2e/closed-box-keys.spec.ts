// covers: src/components/playoutKeys.ts, src/components/fields/typingFocus.ts, src/components/AccountAuthoringGate.tsx
// covers: src/components/home/CueEditor.tsx
//
// A BOX THAT CLOSES WHILE IT IS TYPED IN. Editing pauses when the account's session runs out, and the
// browser takes the focus from the box. The next letters must not be the operator's keys: a space took
// the graphic off air (https://github.com/NoaCG/NoaCG-Studio/issues/4532). A cue that becomes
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
