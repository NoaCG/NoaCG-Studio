// covers: src/control/{numberComma,controlPanelHtml,productionControllerHtml}.ts, src/components/fields/FieldControl.tsx, src/main.tsx
import { test, expect, chromium, type Locator, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';

/** Type over what stands in a number box. */
async function typeOver(box: Locator, text: string) {
  await box.focus();
  await box.press('ControlOrMeta+a');
  await box.pressSequentially(text);
}
const note = (page: Page) => page.locator('[data-number-note]');

/** Safari's way: it drops a comma, and a second point, before it says what is typed or pasted. */
const SAFARI = `addEventListener('beforeinput', (e) => {
  if (!e.isTrusted || !e.data || !(e.data.includes(',') || (e.data === '.' && e.target.value.includes('.')))) return;
  e.stopImmediatePropagation();
  e.preventDefault();
  const data = e.data === '.' ? '' : e.data.replaceAll(',', '');
  if (e.target.dispatchEvent(new InputEvent('beforeinput', { inputType: e.inputType, data, bubbles: true, cancelable: true })) && data) document.execCommand('insertText', false, data);
}, true);`;

for (const [lang, safari] of [['en-US', ''], ['fi', ''], ['de', ''], ['en-US', SAFARI]]) {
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
      for (const typed of ['1,234', '1,234,567', '1,23456', '1.234,5', '1.,5', '5,,3', '1,2.34']) {
        await over(typed);
        await expect(box, typed).toHaveValue('10');
        await expect(note(p), typed).toBeVisible();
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
      await expect(box).toHaveValue('1.5');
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
  // Emptied, then moved on air by a press elsewhere: a refusal goes back to the press.
  await box.press('ControlOrMeta+a');
  await box.press('Delete');
  await expect(box).toHaveValue('');
  await page.getByTestId('live-number-f2-up').evaluate((el: HTMLElement) => el.click());
  await expect(box).toHaveAttribute('data-value', '53.3');
  await box.pressSequentially('1,234');
  await expect(box).toHaveValue('53.3');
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
  expect(await sent()).not.toMatch(/"1\.?234"|"523"/);
});
