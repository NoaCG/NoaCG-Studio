// covers: src/control/{adjustedValue,numberComma,controlPanelHtml,productionControllerHtml}.ts, src/components/fields/FieldControl.tsx, src/main.tsx
import { test, expect, chromium, type Locator, type Page } from '@playwright/test';
import { addToProductionFromFinish, bootstrapGraphic, openProductionWithCurrent } from './_create';

/** Type over what stands in a number box. */
async function typeOver(box: Locator, text: string) {
  await box.focus();
  await box.press('ControlOrMeta+a');
  await box.pressSequentially(text);
}
const note = (page: Page) => page.locator('[data-number-note]');

/** Safari's way: it drops a comma, and a second point, before it says what is typed. */
const SAFARI = `addEventListener('beforeinput', (e) => {
  const kept = e.target.value.includes('.') && !/[.,]/.test(String(getSelection()));
  if (!e.isTrusted || !e.data || !(e.data.includes(',') || (e.data === '.' && kept))) return;
  e.stopImmediatePropagation();
  e.preventDefault();
  const data = e.data === '.' ? '' : e.data.replaceAll(',', '');
  if (e.target.dispatchEvent(new InputEvent('beforeinput', { inputType: e.inputType, data, bubbles: true, cancelable: true })) && data) document.execCommand('insertText', false, data);
}, true);`;

for (const [lang, safari] of [['en-US', ''], ['fi', ''], ['de', ''], ['en-US', SAFARI], ['fi', SAFARI]]) {
  test(`a comma typed in a number box is a decimal point in a ${lang} browser${safari && ' that drops it, as Safari does'}, and an unclear figure is refused (#4944)`, async ({ page }) => {
    await page.goto('/app');
    const js = await page.evaluate(async () => (await __noacgImport('/src/control/numberComma.ts')).NUMBER_COMMA_PAGE_JS);
    const browser = await chromium.launch({ args: [`--lang=${lang}`], env: { ...process.env, LANGUAGE: lang.slice(0, 2) } as Record<string, string> });
    try {
      const p = await browser.newPage();
      await p.setContent(`<input id="n" type="number" step="any" value="10"><input id="next"><script>${safari}${js}</script>`);
      const box = p.locator('#n');
      const over = async (text: string) => {
        await p.locator('#next').click();
        await box.evaluate((el: HTMLInputElement) => { el.value = '10'; });
        await typeOver(box, text);
      };
      for (const [typed, used] of [
        ['52,3', '52.3'], ['0,5', '0.5'], ['-1,5', '-1.5'], ['12345,678', '12345.678'], ['0,234', '0.234'], ['1.234', '1.234'], ['52.3', '52.3'],
      ]) {
        await over(typed);
        await expect(box, typed).toHaveValue(used);
        await expect(note(p), typed).toHaveCount(0);
      }
      // Two readings, a second mark, and the rest of a refused figure: nothing of it is used.
      for (const typed of ['1,234', '1,234,567', '1,23456', '1.234,5', '1.,5', '5,,3', '1,2.34', '1.2.3', '5..3', '5,.3', '1.2.3.4', '1.2e.3']) {
        await over(typed);
        await expect(box, typed).toHaveValue('10');
        await expect(note(p), typed).toBeVisible();
      }
      // A decimal over a decimal: the box shows the first one in the browser's own way (#5232).
      const stands = async (value: string, ...keys: string[]) => {
        await p.locator('#next').click();
        await box.evaluate((el: HTMLInputElement, v) => { el.value = v; }, value);
        await box.focus();
        for (const key of keys) await box.press(key);
      };
      const paste = (text: string) => box.evaluate((el, t) => {
        const data = new DataTransfer();
        data.setData('text/plain', t);
        const e = new InputEvent('beforeinput', { inputType: 'insertFromPaste', data: t, dataTransfer: data, bubbles: true, cancelable: true });
        if (el.dispatchEvent(e)) document.execCommand('insertText', false, t);
      }, text);
      const all = 'ControlOrMeta+a';
      for (const [keys, put, used] of [
        [[all], ',5', '.5'], [[all], '.5', '.5'], [[all], '-,5', '-.5'], [['End', 'Shift+ArrowLeft', 'Shift+ArrowLeft'], ',7', '52.7'], [['End', 'Shift+ArrowLeft', 'Shift+ArrowLeft'], '.7', '52.7'],
      ] as const) {
        await stands('52.3', ...keys);
        await box.pressSequentially(put);
        await expect(box, `${put} typed over`).toHaveValue(used);
        await expect(note(p), put).toHaveCount(0);
      }
      for (const [put, used] of [['39,4', '39.4'], ['39.4', '39.4'], ['41.2 pts', '41.2'], ['$41.20', '41.20'], ['1.234.567', '1234567'], ['1.234,5', '1234.5']]) {
        await stands('52.3', all);
        await paste(put);
        await expect(box, `${put} pasted over`).toHaveValue(used);
        await expect(note(p), put).toHaveCount(0);
      }
      // An arrow key's step reaches the page as the whole new figure.
      await stands('52.3', 'End', 'ArrowUp', 'ArrowUp', 'ArrowDown');
      await expect(box).toHaveValue('53.3');
      await expect(note(p)).toHaveCount(0);
      // A second point put into a figure that keeps its own, or pasted with one: the figure stays.
      for (const keys of [['End'], ['Home'], ['Home', 'ArrowRight'], ['End', 'Shift+ArrowLeft']]) {
        await stands('52.3', ...keys);
        await box.pressSequentially('.7');
        await expect(box, `a point at ${keys}`).toHaveValue('52.3');
        await expect(note(p)).toBeVisible();
      }
      for (const put of ['2.5', '2,5', '1.234.567', '1,234,567']) {
        await stands('1.5', 'End');
        await paste(put);
        await expect(box, `${put} pasted after`).toHaveValue('1.5');
        await expect(note(p), put).toContainText(`${put} is not used`);
      }
      for (const put of ['1.2.3', '24.12.2026']) {
        await stands('52.3', all);
        await paste(put);
        await expect(box, `${put} pasted over`).toHaveValue('52.3');
        await expect(note(p), put).toContainText(`${put} is not used`);
      }
      // Composed text cannot be stopped on its way in, so it is answered once it stands.
      const input = await p.context().newCDPSession(p);
      for (const [text, used] of [['39.4', '39.4'], ['1.2.3', '52.3']]) {
        await stands('52.3', all);
        for (let n = 1; n <= text.length; n++) await input.send('Input.imeSetComposition', { text: text.slice(0, n), selectionStart: n, selectionEnd: n });
        await input.send('Input.insertText', { text });
        await expect(box, `${text} composed`).toHaveValue(used);
        await expect(note(p), text).toHaveCount(used === text ? 0 : 1);
      }
      await over('1,234');
      await expect(note(p)).toContainText('1,234 is not used');
      await expect(note(p)).toContainText('1234 or 1.234');
      // A key that is no character starts a new figure, and the note goes with it.
      await box.press('Backspace');
      await box.pressSequentially('45,5');
      await expect(box).toHaveValue('45.5');
      await expect(note(p)).toHaveCount(0);
      // The comma belongs to the figure it was typed in: replaced, or the box left, it is forgotten.
      await over('1,2');
      await box.press('ControlOrMeta+a');
      await box.pressSequentially('1.234');
      await expect(box).toHaveValue('1.234');
      await over('5,23');
      await box.press('Tab');
      await box.focus();
      await box.press('End');
      await box.press('4');
      await expect(box).toHaveValue('5.234');
      // The thousands mark put into a figure that already stands, and one put next to a point.
      await p.locator('#next').click();
      await box.evaluate((el: HTMLInputElement) => { el.value = '1234'; });
      await box.focus();
      await box.press('Home');
      await box.press('ArrowRight');
      await box.press(',');
      await expect(box).toHaveValue('1234');
      await expect(note(p)).toBeVisible();
      await over('1,23');
      for (const key of ['e', 'Backspace', '4']) await box.press(key);
      await expect(box).toHaveValue('10');
      // A refusal goes back to a figure that arrived while typing, not past it.
      await over('1,23');
      await box.evaluate((el: HTMLInputElement) => { el.value = '1.24'; });
      await box.press('End');
      await box.press(',');
      await expect(box).toHaveValue('1.24');
      // A mark that no key typed, such as a dictated one, is refused as well.
      await over('1.5');
      await p.keyboard.insertText(',');
      await expect(box).toHaveValue('10');
      await expect(note(p)).toBeVisible();
    } finally {
      await browser.close();
    }
  });
}

test('Studio airs 52,3 as 52.3 and never airs an unclear figure (#4944)', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Podiums' });
  await openProductionWithCurrent(page, 'Game Night');
  await page.getByTestId('verb-take').click();
  const score = page.frameLocator('[data-testid="program-stage"] iframe').locator('#f2');
  await expect(score).toHaveText('0');
  const box = page.getByTestId('cue-field-f2');
  await typeOver(box, '52,3');
  await page.getByTestId('verb-update').click();
  await expect(score).toHaveText('52.3');
  await expect(box).toHaveValue('52.3');
  await typeOver(box, '1,234');
  await expect(note(page)).toBeVisible();
  await expect(box).toHaveValue('52.3');
  await page.getByTestId('verb-update').click();
  await expect(score).toHaveText('52.3');
  await typeOver(box, '1.2.3');
  await expect(note(page)).toBeVisible();
  await expect(box).toHaveValue('52.3');
  await page.getByTestId('verb-update').click();
  await expect(score).toHaveText('52.3');
  // Emptied, then moved on air by a press elsewhere: a refusal goes back to the press.
  await box.press('ControlOrMeta+a');
  await box.press('Delete');
  await expect(box).toHaveValue('');
  await page.getByTestId('live-number-f2-up').evaluate((el: HTMLElement) => el.click());
  await expect(box).toHaveAttribute('data-value', '53.3');
  await box.pressSequentially('1,234');
  await expect(box).toHaveValue('53.3');
});

test('12.50 stays two decimals typed, pressed and on air (#5378)', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Podiums' });
  await openProductionWithCurrent(page, 'Price Night');
  await page.getByTestId('verb-take').click();
  const figure = page.frameLocator('[data-testid="program-stage"] iframe').locator('#f2');
  await expect(figure).toHaveText('0');
  const box = page.getByTestId('cue-field-f2');
  await typeOver(box, '12.50');
  await page.getByTestId('verb-update').click();
  await expect(figure).toHaveText('12.50');
  await box.press('Tab');
  await expect(box).toHaveValue('12.50');
  await page.getByTestId('live-number-f2-up').click();
  await expect(figure).toHaveText('13.50');
  await expect(box).toHaveValue('13.50');
  await page.getByTestId('live-number-f2-down').click();
  await expect(figure).toHaveText('12.50');
  // Every decimal typed goes out, and comes back after a reload (#5426).
  for (const typed of ['20.0', '58.320', '21.10']) {
    await typeOver(box, typed);
    await expect(page.frameLocator('iframe[title="Cue preview"]').locator('#f2')).toHaveText(typed);
    await page.getByTestId('verb-update').click();
    await expect(figure).toHaveText(typed);
    await box.press('Tab');
    await expect(box).toHaveValue(typed);
  }
  // A half point counts as it always has.
  await typeOver(box, '2.5');
  await page.getByTestId('verb-update').click();
  await page.getByTestId('live-number-f2-up').click();
  await expect(figure).toHaveText('3.5');
  await typeOver(box, '21.10');
  await page.getByTestId('verb-update').click();
  await expect(figure).toHaveText('21.10');
  await page.reload();
  await expect(box).toHaveValue('21.10');
});

test('an imported 19.30 that is a number airs the time typed, its first zero too (#5426)', async ({ page }) => {
  const text = (id: string, y: number, words: string) => `<text id="${id}" x="960" y="${y}" font-family="Georgia" font-size="60" fill="#fff" text-anchor="middle">${words}</text>`;
  const drawing = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080"><rect x="500" y="300" width="920" height="480" fill="#16363b"/>${text('Name', 560, 'Aino')}${text('Doors', 700, '19.30')}</svg>`;
  await page.goto('/app');
  await page.locator('[data-entry="import-graphic"]').click();
  await page.locator('.wz-drop input[type="file"]').setInputFiles({ name: 'next-up.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(drawing) });
  await page.getByTestId('wz-skip-to-finish').click();
  await addToProductionFromFinish(page);
  const box = page.getByTestId('cue-field-f1');
  await expect(box).toHaveAttribute('type', 'number');
  await page.getByTestId('verb-take').click();
  const time = page.frameLocator('[data-testid="program-stage"] iframe').locator('#f1');
  await expect(time).toHaveText('19.30');
  for (const typed of ['21.10', '09.05', '20.00']) {
    await typeOver(box, typed);
    await page.getByTestId('verb-update').click();
    await expect(time).toHaveText(typed);
  }
});

test('a refused figure goes back to what Clear all put in the box meanwhile (#4944)', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Forecast' });
  await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { template } = useTemplateStore.getState();
    const fields = template.fields.map((f) => (f.field === 'f2' ? { ...f, ftype: 'number' as const, value: '71' } : f));
    useTemplateStore.setState({ template: { ...template, fields } });
  });
  await openProductionWithCurrent(page, 'Weather Night');
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  const high = page.getByTestId('cue-field-f2');
  await typeOver(high, '1,23');
  await page.getByTestId('field-table-clear').evaluate((el: HTMLElement) => el.click());
  await expect(high).toHaveAttribute('data-value', '0');
  await high.pressSequentially('4');
  await expect(note(page)).toBeVisible();
  await expect(high).toHaveValue('0');
});

test('the exported control page sends 52,3 as 52.3 and never an unclear figure (#4944)', async ({ page }) => {
  await page.goto('/app');
  const html = await page.evaluate(async () => {
    const { renderControlPanelHtml } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    return renderControlPanelHtml(variantById('sb03')!.create({}), null, {});
  });
  await page.route('**/control-page-under-test.html', (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await page.addInitScript(() => {
    const sent: string[] = ((window as unknown as { sent: string[] }).sent = []);
    const post = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (message) { sent.push(JSON.stringify(message)); post.call(this, message); };
  });
  await page.goto('/control-page-under-test.html');
  const box = page.locator('input[type="number"]').first();
  const sent = () => page.evaluate(() => (window as unknown as { sent: string[] }).sent.join('\n'));
  await typeOver(box, '52,3');
  await expect(box).toHaveValue('52.3');
  await page.getByRole('button', { name: /Update/ }).first().click();
  await expect.poll(sent).toContain('"52.3"');
  await typeOver(box, '1,234');
  await expect(note(page)).toBeVisible();
  await expect(box).toHaveValue('52.3');
  await page.getByRole('button', { name: /Update/ }).first().click();
  const sentBefore = (await sent()).length;
  await typeOver(box, '1.2.3');
  await expect(note(page)).toBeVisible();
  await expect(box).toHaveValue('52.3');
  await page.getByRole('button', { name: /Update/ }).first().click();
  expect(await sent()).not.toMatch(/"1\.?234"|"523"/);
  // Every key is sent as it is typed, so 1 and 1.2 are; the figure without its second point never is (#5233).
  expect((await sent()).slice(sentBefore)).not.toContain('"1.23"');
  await typeOver(box, '12.50');
  await page.locator('button.step', { hasText: '+' }).first().click();
  await expect(box).toHaveValue('13.50');
  await page.getByRole('button', { name: /Update/ }).first().click();
  await expect.poll(sent).toContain('"13.50"');
});
