// covers: src/components/playoutKeys.ts, src/control/keyOwner.ts, src/components/fields/typingFocus.ts, src/components/AccountAuthoringGate.tsx
// covers: src/components/home/{CueAdjust,CueEditor,CueShortcutDialog,FolderEditor,ProductionShell}.tsx
//
// A BOX THAT CLOSES WHILE IT IS TYPED IN. Editing pauses when the account's session runs out, and the
// browser takes the focus from the box. The next letters must not be the operator's keys: a space took
// the graphic off air (https://github.com/NoaCG/NoaCG-Studio/issues/4532). The same for a box that goes
// away under its typing (https://github.com/NoaCG/NoaCG-Studio/issues/4572), and nothing typed for one cue
// reaches the next when the editor turns (https://github.com/NoaCG/NoaCG-Studio/issues/4574). A cue that becomes
// read-only under its typed form is in ograf-controls.spec.ts.

import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { awaitDurableReady, switchLibraryAndReload } from './_durable';

/** A production of an account's library, its graphic on air and its cue open. */
async function onAir(page: Page, design = 'Hairline') {
  await page.goto('/app#/home');
  await awaitDurableReady(page);
  await switchLibraryAndReload(page, 'typing-account');
  await awaitDurableReady(page);
  await bootstrapGraphic(page, { name: design });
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

/** A press on the PROGRAM picture. The picture is inert (#4813), so `locator.click` waits for ever; a person's press lands there all the same. */
const pressOnMonitor = async (page: Page) => {
  const at = (await page.getByTestId('program-stage').boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
};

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
  await pressOnMonitor(page);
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
  await pressOnMonitor(page);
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

/** What the store holds of each cue of the open production. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((one) => location.hash.includes(one.id))!;
    return {
      cues: (show.cues ?? []).map((cue) => ({ label: cue.label, note: cue.note ?? '', f0: cue.values.f0 ?? '', adjust: cue.adjust ?? null })),
      adjust: show.graphics[0].adjust ?? null,
    };
  });

test('letters stay with their cue when another page removes it', async ({ page }) => {
  const { take, value, place } = await onAir(page);
  const [first] = (await stored(page)).cues;
  const second = page.locator('.pd-cue', { hasText: 'Second' });
  for (const [box, text] of [
    [page.getByTestId('cue-label'), true],
    [value, true],
    [page.getByTestId('cue-note'), true],
    [page.getByTestId('cue-ends-mode'), false],
  ] as const) {
    await elsewhere(page, 'second cue');
    await second.locator('.pd-cue-label').click();
    await expect(page.getByTestId('cue-label')).toHaveValue('Second');
    await box.focus();
    if (text) await page.keyboard.press('End');
    await elsewhere(page, 'no second cue');
    await expect(second).toHaveCount(0);
    await page.keyboard.type(' r0');
    await expect(place).toBeFocused();
    await page.waitForTimeout(600);
    await expect(take).toContainText(/off/i);
    expect((await stored(page)).cues).toEqual([first]);
    await page.keyboard.press('Escape');
    await expect(place).toHaveCount(0);
  }
  // SPACE is held for a moment after the row in hand went away by itself (#5014, control/takeTurned.ts).
  await page.waitForTimeout(800);
  await page.keyboard.press('Space');
  await expect(take).not.toContainText(/off/i);
});

/** The first cue is on air with the editor on it, and in some seconds a timer takes the second. */
async function timerTurns(page: Page) {
  const { take, value, place } = await onAir(page);
  await elsewhere(page, 'second cue');
  const row = (label: string | RegExp) => page.locator('.pd-cue', { hasText: label }).locator('.pd-cue-label');
  await row('Second').click();
  await take.click();
  await expect(take).toContainText(/off/i);
  await page.evaluate(async () => {
    const { loadShows, setCueAuto } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((one) => location.hash.includes(one.id))!;
    setCueAuto(show.id, show.cues![0].id, { after: 8, then: 'next' });
    window.dispatchEvent(new CustomEvent('spx-data-changed'));
  });
  await page.locator('.pd-cue-label').first().click();
  await expect(take).not.toContainText(/off/i);
  await take.click();
  await expect(take).toContainText(/off/i);
  await row('Second').click();
  await page.getByTestId('cue-editor-switch').click();
  await expect(page.getByTestId('cue-label')).not.toHaveValue('Second');
  return { value, place, turned: () => expect(page.getByTestId('cue-label')).toHaveValue('Second', { timeout: 15_000 }) };
}

test('a value stays with its cue when the timer takes the next one', async ({ page }) => {
  const { value, place, turned } = await timerTurns(page);
  const before = (await stored(page)).cues[1];
  await value.fill('Maria');
  await turned();
  await expect(place).toBeFocused();
  await page.keyboard.type('4 ');
  await page.waitForTimeout(600);
  const { cues } = await stored(page);
  expect(cues[0].f0).toBe('Maria');
  expect(cues[1]).toEqual(before);
});

test('a size that is not finished sizes no cue when the timer takes the next one', async ({ page }) => {
  const { place, turned } = await timerTurns(page);
  await page.getByTestId('cue-adjust-toggle').click();
  const size = page.getByTestId('adjust-size');
  await size.fill('8');
  await turned();
  await expect(place).toBeFocused();
  await page.keyboard.type('4');
  await page.keyboard.press('Escape');
  const none = async () => {
    await page.waitForTimeout(600);
    const { cues, adjust } = await stored(page);
    expect([adjust, ...cues.map((cue) => cue.adjust)]).toEqual([null, null, null]);
  };
  await none();
  await expect(size).toHaveValue('100');

  // Back on the first cue: what was dropped does not come back.
  await page.locator('.pd-cue-label').first().click();
  await expect(size).toHaveValue('100');
  await size.focus();
  await size.blur();
  await none();
});

test('an arrow key nudges the cue it was meant for alone', async ({ page }) => {
  const { turned } = await timerTurns(page);
  await page.getByTestId('cue-adjust-toggle').click();
  const block = page.getByTestId('cue-adjust-body');
  const down = page.getByTestId('adjust-nudge-down');
  await down.click();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('adjust-y')).toHaveValue('2');
  const before = await stored(page);
  // The editor turns behind another window; coming back is no press.
  await page.evaluate(() => {
    document.hasFocus = () => false;
    document.activeElement!.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  await turned();
  await page.evaluate(() => {
    document.hasFocus = () => true;
    document.activeElement!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  });
  await expect(block).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  expect(await stored(page)).toEqual(before);
  await expect(page.getByTestId('cue-label')).toHaveValue('Second');
  // A press makes it theirs again.
  await down.click();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('adjust-y')).toHaveValue('4');
});

test('an arrow key does not walk the rundown when the button in focus is not there for the next cue', async ({ page }) => {
  const { take } = await onAir(page);
  await elsewhere(page, 'second cue');
  await page.evaluate(async () => {
    const { loadShows, setCueAdjust } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((one) => location.hash.includes(one.id))!;
    setCueAdjust(show.id, show.cues![0].id, { x: 5 });
    window.dispatchEvent(new CustomEvent('spx-data-changed'));
  });
  await page.locator('.pd-cue', { hasText: 'Second' }).locator('.pd-cue-label').click();
  await page.getByTestId('cue-adjust-toggle').click();
  await page.getByTestId('adjust-scope-all').focus();
  // The third cue keeps the rundown long enough for an arrow to walk in.
  await page.evaluate(async () => {
    const { loadShows, addShowCue, removeShowCue } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((one) => location.hash.includes(one.id))!;
    addShowCue(show.id, show.graphics[0].id, { label: 'Third' });
    removeShowCue(show.id, show.cues![1].id);
    window.dispatchEvent(new CustomEvent('spx-data-changed'));
  });
  await expect(page.getByTestId('adjust-scope-all')).toHaveCount(0);
  await expect(page.getByTestId('cue-adjust-body')).toBeFocused();
  const label = await page.getByTestId('cue-label').inputValue();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(300);
  await expect(page.getByTestId('cue-label')).toHaveValue(label);
  await expect(take).toContainText(/off/i);
  // SPACE is held for a moment after the row in hand went away by itself (#5014, control/takeTurned.ts).
  await page.waitForTimeout(800);
  await page.keyboard.press('Space');
  await expect(take).not.toContainText(/off/i);
});

test('a button of Adjust that its own press takes away leaves the arrows to the rundown', async ({ page }) => {
  await onAir(page);
  await page.evaluate(async () => {
    const { loadShows, addShowCue, setCueAdjust } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((one) => location.hash.includes(one.id))!;
    setCueAdjust(show.id, show.cues![0].id, { x: 5 });
    for (const label of ['Second', 'Third']) addShowCue(show.id, show.graphics[0].id, { label });
    window.dispatchEvent(new CustomEvent('spx-data-changed'));
  });
  await page.getByTestId('cue-adjust-toggle').click();
  await page.getByTestId('adjust-stop-exception').click();
  await expect(page.getByTestId('adjust-stop-exception')).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('cue-label')).toHaveValue('Second');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('cue-label')).toHaveValue('Third');
});

test('a size that is not finished is written when the tab is left', async ({ page }) => {
  await onAir(page);
  await page.getByTestId('cue-adjust-toggle').click();
  await page.getByTestId('adjust-size').fill('84');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(async () => (await stored(page)).adjust).toMatchObject({ scale: 0.84 });
});

test('a size that is not finished is dropped when a cue of another kind follows', async ({ page }) => {
  const { take, place } = await onAir(page);
  // Off air, so that the first cue follows, not another cue of the graphic that is up (#5014).
  await page.getByTestId('verb-out').click();
  await expect(take).not.toContainText(/off/i);
  await page.evaluate(async () => {
    const { loadShows, addMidiCue, addShowCue, moveShowCue } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((one) => location.hash.includes(one.id))!;
    const { cueId } = addMidiCue(show.id);
    moveShowCue(show.id, cueId!, -1);
    addShowCue(show.id, show.graphics[0].id, { label: 'Second' });
    window.dispatchEvent(new CustomEvent('spx-data-changed'));
  });
  await page.locator('.pd-cue', { hasText: 'Second' }).locator('.pd-cue-label').click();
  await page.getByTestId('cue-adjust-toggle').click();
  await page.getByTestId('adjust-size').fill('8');
  await page.evaluate(async () => {
    const { loadShows, removeShowCue } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((one) => location.hash.includes(one.id))!;
    removeShowCue(show.id, show.cues!.find((cue) => cue.label === 'Second')!.id);
    window.dispatchEvent(new CustomEvent('spx-data-changed'));
  });
  await expect(page.getByTestId('cue-editor')).toHaveCount(0);
  await expect(place).toBeFocused();
  await page.waitForTimeout(600);
  expect((await stored(page)).adjust).toBeNull();
});

test('a pasted message is not kept for another cue', async ({ page }) => {
  const { place } = await onAir(page, 'House Q&A');
  await elsewhere(page, 'second cue');
  await page.locator('.pd-cue', { hasText: 'Second' }).locator('.pd-cue-label').click();
  await page.getByTestId('cue-fill-from').click();
  await page.getByTestId('cue-fill-body').fill('For the second');
  await elsewhere(page, 'no second cue');
  await expect(page.getByTestId('cue-fill-body')).toHaveCount(0);
  await expect(place).toBeFocused();
});

test('who turns the editor or closes a list by hand has the keys', async ({ page }) => {
  const { take, value, place } = await onAir(page);
  const list = (after: number) =>
    page.evaluate((after) => {
      const box = document.body.appendChild(document.createElement('select'));
      box.append(new Option('One'), new Option('Two'));
      box.addEventListener('change', () => setTimeout(() => box.remove(), after));
      box.focus();
    }, after);
  await elsewhere(page, 'second cue');
  await value.click();
  // A press that leaves the focus where it is, as a tap on a tablet does.
  await page.evaluate(() => window.addEventListener('mousedown', (e) => e.preventDefault(), { once: true }));
  await page.locator('.pd-cue', { hasText: 'Second' }).locator('.pd-cue-label').click();
  await expect(page.getByTestId('cue-label')).toHaveValue('Second');
  await expect(place).toHaveCount(0);
  await expect(take).not.toContainText(/off/i);
  await page.keyboard.press('Space');
  await expect(take).toContainText(/off/i);
  await page.locator('.pd-cue-label').first().click();
  await expect(take).not.toContainText(/off/i);
  await page.keyboard.press('Space');
  await expect(take).toContainText(/off/i);

  await list(100);
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => focusOn(page)).toBe('BODY');
  await expect(place).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(take).not.toContainText(/off/i);
  await take.click();
  await expect(take).toContainText(/off/i);

  await list(1000);
  await page.keyboard.press('ArrowDown');
  await expect(place).toBeFocused();
  await page.keyboard.press('Space');
  await page.waitForTimeout(400);
  await expect(take).toContainText(/off/i);

  // A slider that its own arrow key switches off, as a clip's level does.
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const box = document.body.appendChild(document.createElement('input'));
    box.type = 'range';
    box.addEventListener('keydown', (e) => {
      e.preventDefault();
      box.disabled = true;
    });
    box.focus();
  });
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(400);
  await expect(place).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(take).not.toContainText(/off/i);
});
