// covers: src/control/{fieldTable,fieldTablePageJs,listTable,listOrder,controlPanelHtml,productionControllerHtml}.ts
// covers: src/components/fields/{FieldControl,FieldTable,ListTable}.tsx, src/components/home/{CueEditor,OperateText,GraphicControlPage}.tsx
// covers: src/templates/**
// focus
//
// THE TABLE OF BOXES and its Clear all, on the three operator surfaces. The one promise that must
// hold on air: Clear all sends nothing. What it emptied goes out with Update (or Take), and until
// then neither a letter typed with Live on nor a button of the graphic carries an emptied cell.

import { test, expect } from '@playwright/test';
import { addCatalogGraphic, bootstrapGraphic, openProductionWithCurrent } from './_create';
import { installDoor } from './_door';
import { relayServe, routeOrigin } from './_relay';

test.beforeEach(({ context }) => installDoor(context));

test('the exported panel: a table, and Clear all that waits for Update with Live on', async ({ page, context }) => {
  await bootstrapGraphic(page, { name: 'House Forecast' });
  const html = await page.evaluate(async () => {
    const { renderControlPanelHtml } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const row = (n: number) => [
      { field: `n${n}`, ftype: 'textfield', title: `Match ${n}, home: name`, value: `Team ${n}` },
      { field: `s${n}`, ftype: 'number', title: `Match ${n}, home: score`, value: '5' },
      { field: `c${n}`, ftype: 'dropdown', title: `Match ${n}, home: kit`, value: 'red', items: [{ text: 'Red', value: 'red' }, { text: 'Blue', value: 'blue' }] },
    ];
    return renderControlPanelHtml(
      { name: 'Results', js: '', html: '', assets: [], fields: [{ field: 'f0', ftype: 'textfield', title: 'Heading', value: 'Tonight' }, { field: 'f9', ftype: 'textarea', title: 'Results (home | score | away)', value: 'Ann | 3 | Bo\nCy |  | Di' }, ...[1, 2, 3].flatMap(row)] } as never,
      null,
      {},
    );
  });
  // A button of the graphic that adds one to a score, as a machine would declare it.
  const goal = { event: 'goal', label: 'Goal', payload: [], adjust: { s1: 1 } };
  const fresh = { event: 'new', label: 'New game', payload: [], set: { s2: '0' } };
  const line = { event: 'line', label: 'Add line', payload: [], add: { f9: 'f0' } };
  const withGoal = html.replace('"events":[]', `"events":${JSON.stringify([goal, fresh, line])}`).replace('"sections":[]', '"sections":[["Actions",[{"event":"goal","label":"Goal"},{"event":"new","label":"New game"},{"event":"line","label":"Add line"}]]]');
  expect(withGoal).not.toBe(html);
  const origin = 'http://field-table.local';
  const panel = await context.newPage();
  await panel.addInitScript(() => {
    const sent: unknown[] = ((window as unknown as Record<string, unknown>).__sent = []);
    const post = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (m) {
      if ((m as { t: string }).t !== 'hello') sent.push(structuredClone(m));
      return post.call(this, m);
    };
  });
  await panel.route(`${origin}/**`, (r) => r.fulfill(r.request().url() === `${origin}/` ? { contentType: 'text/html', body: withGoal } : { status: 404, body: '' }));
  await panel.goto(`${origin}/`);
  const sent = () => panel.evaluate(() => (window as unknown as { __sent: { t: string; data?: Record<string, string> }[] }).__sent);

  const table = panel.getByTestId('field-table');
  await expect(table.locator('thead th')).toHaveText(['Name', 'Score', 'Kit']);
  await expect(table.locator('tbody tr')).toHaveCount(6); // three headings, three rows
  await expect(panel.locator('.field[data-key="f0"]')).toBeVisible();
  await expect(table.locator('[data-key="f0"]')).toHaveCount(0);

  const first = panel.getByLabel('Match 1, home: name');
  const second = panel.getByLabel('Match 2, home: name');
  await expect(panel.locator('#live')).toBeChecked();
  await table.getByTestId('field-table-clear').click();
  await expect(first).toHaveValue('');
  await expect(panel.getByLabel('Match 1, home: score')).toHaveValue('0');
  await expect(panel.getByLabel('Match 1, home: kit')).toContainText('Red');
  await expect(panel.locator('.staged-chip')).toBeVisible();
  // Typing goes out letter by letter with Live on; after Clear all it waits.
  await first.fill('Ann');
  await panel.locator('.field[data-key="f0"] input').fill('Final');
  expect(await sent()).toEqual([]);

  // A button counts from what is on air, not from the emptied cell, and carries nothing else.
  await panel.getByRole('button', { name: '⚡ Goal' }).click();
  expect(await sent()).toEqual([{ t: 'event', event: 'goal', payload: { s1: '6' } }]);

  // Undo brings back what is still empty, and keeps what was typed.
  await table.getByTestId('field-table-undo').click();
  await expect(second).toHaveValue('Team 2');
  await expect(first).toHaveValue('Ann');
  expect(await sent()).toHaveLength(1);

  // Two clears are one: the button still counts from air (6), and Undo gives everything back but
  // what was written in since, a nought set by a button too.
  await table.getByTestId('field-table-clear').click();
  await first.fill('x');
  await table.getByTestId('field-table-clear').click();
  await panel.getByRole('button', { name: '⚡ New game' }).click();
  await panel.getByRole('button', { name: '⚡ Goal' }).click();
  expect((await sent()).slice(1)).toEqual([
    { t: 'event', event: 'new', payload: { s2: '0' } },
    { t: 'event', event: 'goal', payload: { s1: '7' } },
  ]);
  await table.getByTestId('field-table-undo').click();
  await expect(second).toHaveValue('Team 2');
  await expect(panel.getByLabel('Match 2, home: score')).toHaveValue('0');
  await expect(panel.getByLabel('Match 1, home: score')).toHaveValue('7');

  // Update is what puts an emptied table on air, whole, and Live goes on after it.
  await table.getByTestId('field-table-clear').click();
  await panel.getByRole('button', { name: '✎ Update' }).click();
  expect((await sent()).map((m) => m.t)).toEqual(['event', 'event', 'event', 'update']);
  expect((await sent())[3].data).toMatchObject({ f0: 'Final', n1: '', n2: '', s1: '0', c1: 'red' });
  await second.fill('Bo');
  expect((await sent()).at(-1)!.data).toMatchObject({ n2: 'Bo' });

  // A list whose title names its columns is a table as well, of the same text.
  const list = panel.locator('.field[data-key="f9"]');
  await expect(list.locator('thead th')).toHaveText(['Home', 'Score', 'Away']);
  await list.getByLabel('Score, row 2').fill('1');
  expect((await sent()).at(-1)!.data).toMatchObject({ f9: 'Ann | 3 | Bo\nCy | 1 | Di' });
  await list.getByLabel('Home, row 3').pressSequentially('Eve Ek');
  await expect(list.getByLabel('Home, row 3')).toBeFocused();
  expect((await sent()).at(-1)!.data).toMatchObject({ f9: 'Ann | 3 | Bo\nCy | 1 | Di\nEve Ek |  | ' });
  await list.getByLabel('Remove row 1').click();
  expect((await sent()).at(-1)!.data).toMatchObject({ f9: 'Cy | 1 | Di\nEve Ek |  | ' });
  const before = (await sent()).length;
  await list.getByTestId('field-table-clear').click();
  await expect(list.locator('tbody tr')).toHaveCount(1);
  await list.getByLabel('Home, row 1').fill('F');
  expect(await sent()).toHaveLength(before);
  // Undo gives the list back, and what was typed since stands under it.
  await list.getByTestId('field-table-undo').click();
  await expect(list.getByLabel('Home, row 1')).toHaveValue('Cy');
  await expect(list.getByLabel('Away, row 1')).toHaveValue('Di');
  await expect(list.getByLabel('Home, row 3')).toHaveValue('F');
  // A row emptied under an empty one keeps the box being typed in.
  await list.getByLabel('Home, row 3').fill('x');
  for (const cell of ['Home, row 2', 'Home, row 3']) await list.getByLabel(cell).fill('');
  await list.getByLabel('Home, row 3').pressSequentially('Gus');
  await expect(list.getByLabel('Home, row 3')).toHaveValue('Gus');
  await list.getByTestId('field-table-clear').click();
  await list.getByLabel('Home, row 1').fill('F');
  await panel.getByRole('button', { name: '✎ Update' }).click();
  expect((await sent()).at(-1)!.data).toMatchObject({ f9: 'F |  | ', n2: 'Bo' });
  // A button adds its line to the list air has, and what is typed and not sent stays in the box.
  await panel.locator('#live').uncheck();
  await list.getByLabel('Home, row 2').fill('New');
  await panel.getByRole('button', { name: '⚡ Add line' }).click();
  expect((await sent()).at(-1)).toMatchObject({ payload: { f9: 'F |  |\nFinal' } });
  await expect(list.getByLabel('Home, row 2')).toHaveValue('Final');
  await expect(list.getByLabel('Home, row 3')).toHaveValue('New');
  await expect(list.locator('tbody tr')).toHaveCount(4);
  // The next press works from air as well, so the row still waits for Update.
  await panel.locator('.field[data-key="f0"] input').fill('Late');
  await panel.getByRole('button', { name: '⚡ Add line' }).click();
  expect((await sent()).at(-1)).toMatchObject({ payload: { f9: 'F |  |\nFinal\nLate' } });
  await expect(list.getByLabel('Home, row 4')).toHaveValue('New');
});

test('the cue editor: Clear all empties the table and airs on Update alone', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Forecast' });
  await openProductionWithCurrent(page, 'Weather Night');
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  const table = page.getByTestId('field-table');
  await expect(table.locator('thead th')).toHaveText(['Name', 'High', 'Low', 'Condition']);
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="House Forecast"]').locator('body');
  await expect(air).toContainText('TUE');

  const day = page.getByTestId('cue-field-f1');
  const was = await day.inputValue();
  await page.getByTestId('field-table-clear').click();
  await expect(day).toHaveValue('');
  await expect(page.getByTestId('cue-field-f0')).toHaveValue('3-DAY FORECAST');
  await page.waitForTimeout(1000); // the draft is saved by now, and air has not moved
  await expect(air).toContainText('TUE');
  await page.getByTestId('field-table-undo').click();
  await expect(day).toHaveValue(was);
  await expect(page.getByTestId('field-table-undo')).toHaveCount(0);

  await page.getByTestId('field-table-clear').click();
  await page.getByTestId('verb-update').click();
  await expect(air).not.toContainText('TUE');
});

test('the cue editor: a list box as a table, pasted into from a spreadsheet', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Forecast' });
  await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { template } = useTemplateStore.getState();
    const fields = template.fields.map((f) => (f.field === 'f0' ? { ...f, ftype: 'textarea' as const, title: 'Results (home | score | away)', value: 'Ann | 3 | Bo' } : f));
    useTemplateStore.setState({ template: { ...template, fields } });
  });
  await openProductionWithCurrent(page, 'Results Night');
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="House Forecast"]').locator('body');
  await expect(air).toContainText('Ann | 3 | Bo');

  const list = page.getByTestId('cue-field-f0');
  await expect(list.locator('thead th')).toHaveText(['Home', 'Score', 'Away']);
  await list.getByLabel('Home, row 2').evaluate((box) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'Cy\t1\tDi\nEve\t\tFlo\n');
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(list.locator('tbody tr')).toHaveCount(4);
  await page.getByTestId('verb-update').click();
  await expect(air).toContainText('Eve |  | Flo');

  await page.getByTestId('field-table-clear').first().click();
  await expect(list.locator('tbody tr')).toHaveCount(1);
  await page.waitForTimeout(1000); // the draft is saved by now, and air has not moved
  await expect(air).toContainText('Ann | 3 | Bo');
  await list.getByLabel('Home, row 1').pressSequentially('F G');
  await page.getByTestId('field-table-undo').click();
  await expect(list.getByLabel('Away, row 3')).toHaveValue('Flo');
  await expect(list.getByLabel('Home, row 4')).toHaveValue('F G');
  // Tab goes on to the next box of a row that has just been emptied under an empty one.
  for (const cell of ['Home, row 4', 'Home, row 2', 'Score, row 2', 'Away, row 2', 'Away, row 3', 'Home, row 3']) await list.getByLabel(cell).fill('');
  await page.keyboard.press('Tab');
  await page.keyboard.type('9');
  await expect(list.getByLabel('Score, row 3')).toHaveValue('9');
});

test('the cue editor: a ranking orders itself, holds still while a row is typed, and can be fixed by hand', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Forecast' });
  await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { template } = useTemplateStore.getState();
    const value = 'Ann | 3 | 9\nBo | 2 | 6\nCy | 1 | 3';
    const fields = template.fields.map((f) => (f.field === 'f0' ? { ...f, ftype: 'textarea' as const, title: 'Table (team | won | points)', value } : f));
    const rule = JSON.stringify({ by: [{ column: 'Points', top: 'high' }], count: { Points: { Won: 3 } } });
    const html = template.html.replace('id="f0"', `id="f0" data-order='${rule}'`);
    if (html === template.html) throw new Error('no f0 to declare the order on');
    useTemplateStore.setState({ template: { ...template, fields, html } });
  });
  await openProductionWithCurrent(page, 'League Night');
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="House Forecast"]').locator('body');
  await expect(air).toContainText('Ann | 3 | 9');

  const list = page.getByTestId('cue-field-f0');
  const box = (cell: string) => list.getByLabel(cell, { exact: true });
  const auto = page.getByTestId('cue-field-f0-order');
  await expect(auto).toBeChecked();
  await box('Won, row 3').fill('4');
  await expect(box('Points, row 3')).toHaveValue('12');
  await expect(box('Team, row 3')).toHaveValue('Cy');
  // The next box pressed was Ann's: it is still Ann's once Cy has gone to the top.
  await box('Won, row 1').click();
  await expect(box('Team, row 1')).toHaveValue('Cy');
  await expect(box('Won, row 2')).toBeFocused();
  await page.waitForTimeout(1000); // the draft is saved by now, and air has not moved
  await expect(air).toContainText('Ann | 3 | 9');
  await expect(air).not.toContainText('Cy | 4 | 12');
  await page.getByTestId('verb-update').click();
  await expect(air).toContainText(/Cy \| 4 \| 12\s*Ann \| 3 \| 9\s*Bo \| 2 \| 6/);

  await list.getByLabel('Move row 3 up').click();
  await expect(auto).not.toBeChecked();
  await box('Won, row 2').fill('5');
  await box('Won, row 1').click();
  await expect(box('Team, row 2')).toHaveValue('Bo');
  await expect(box('Points, row 2')).toHaveValue('15');
  await auto.check();
  await expect(box('Team, row 1')).toHaveValue('Bo');
  await list.getByRole('button', { name: 'Team', exact: true }).click();
  await expect(box('Team, row 1')).toHaveValue('Ann');
  await expect(auto).not.toBeChecked();
  await auto.check(); // Bo 5 15, Cy 4 12, Ann 3 9

  const teams = () => list.locator('tbody tr td:first-child input').evaluateAll((all) => all.map((one) => (one as HTMLInputElement).value));
  // A button of another row, pressed while a row is filled in, is that row's.
  await box('Won, row 3').fill('9');
  await list.getByLabel('Remove row 1').click();
  await expect.poll(teams).toEqual(['Ann', 'Cy', '']);
  // By key too: from Ann's first box back to the row above, whose place Ann then takes.
  await box('Won, row 2').fill('20');
  await box('Won, row 2').press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect.poll(teams).toEqual(['Cy', '']);

  // Points typed by hand are what was typed, also on the way there.
  await box('Won, row 1').fill('1');
  await box('Points, row 1').press('Control+a');
  await page.keyboard.type('3');
  await expect(box('Points, row 1')).toHaveValue('3');
  await page.keyboard.press('Backspace');
  await expect(box('Points, row 1')).toHaveValue('');
  await page.keyboard.type('5');
  await expect(box('Points, row 1')).toHaveValue('5');

  // Wins pasted down the column count for every team they land on.
  await box('Team, row 2').fill('Di');
  await box('Won, row 1').evaluate((cell) => {
    const data = new DataTransfer();
    data.setData('text/plain', '2\n7\n');
    cell.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(box('Points, row 2')).toHaveValue('21');
  await list.getByLabel('Remove row 2').click();
  await expect.poll(teams).toEqual(['Cy', '']);

  // A name typed after the wins keeps its spaces, and wins emptied and typed later count again.
  await box('Won, row 1').fill('2');
  await box('Points, row 1').fill('6');
  await box('Won, row 2').click();
  await box('Won, row 1').fill('3');
  await expect(box('Points, row 1')).toHaveValue('9');
  await box('Team, row 1').press('End');
  await page.keyboard.type(' de Wit');
  await expect(box('Team, row 1')).toHaveValue('Cy de Wit');
  await box('Won, row 1').fill('');
  await expect(box('Points, row 1')).toHaveValue('0');
  await box('Won, row 2').click();
  await box('Won, row 1').click();
  await page.keyboard.type('4');
  await expect(box('Points, row 1')).toHaveValue('12');

  // Another tab switches the ordering off in the middle of a row: the rows still go where they were sent.
  await auto.click();
  const fixed = await page.evaluate(() => Object.keys(localStorage).find((key) => key.startsWith('noacg-fixed-order:'))!);
  await auto.click();
  await box('Team, row 2').fill('Eve');
  await box('Won, row 2').fill('9');
  const fixElsewhere = (on: boolean) => page.evaluate(([key, set]) => {
    if (set) localStorage.setItem(key as string, '1');
    else localStorage.removeItem(key as string);
    window.dispatchEvent(new StorageEvent('storage'));
  }, [fixed, on]);
  await fixElsewhere(true);
  await expect(auto).not.toBeChecked();
  await box('Won, row 1').click();
  await expect(box('Won, row 2')).toBeFocused();
  await expect(box('Team, row 2')).toHaveValue('Cy de Wit');
  await fixElsewhere(false);

  // The choice holds also where the browser has no room left to keep it.
  await expect(auto).toBeChecked();
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
  });
  await auto.click();
  await expect(auto).not.toBeChecked();
  await auto.click();
  await expect(auto).toBeChecked();
});

test('the cue editor: an emptied number stays empty, and airs empty with Update', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Forecast' });
  await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { template } = useTemplateStore.getState();
    const fields = template.fields.map((f) => (f.field === 'f0' ? { ...f, ftype: 'number' as const, title: 'Score', value: '71' } : f));
    useTemplateStore.setState({ template: { ...template, fields } });
  });
  const show = await openProductionWithCurrent(page, 'Score Night');
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="House Forecast"]').locator('body');
  await expect(air).toContainText('71');
  const score = page.getByTestId('cue-field-f0');
  await score.fill('');
  await score.press('Tab');
  await expect(score).toHaveValue('');
  await page.getByTestId('verb-update').click();
  await expect(air).not.toContainText('71');

  // Operate has the same draft and the same answer: nothing airs before Update, and nothing comes back.
  await score.fill('48');
  await addCatalogGraphic(page, show, 'House Countdown');
  await addCatalogGraphic(page, show, 'World Clock');
  await page.evaluate((id) => (window.location.hash = `#/operate/${id}`), show);
  const text = page.getByTestId('operate-text');
  const typed = text.getByTestId('operate-field-f0');
  const pick = (cue: string) => page.getByTestId('dock-cue').filter({ hasText: cue });
  await pick('House Forecast').getByTestId('dock-cue-select').click();
  await expect(typed).toHaveValue('48');
  await pick('House Forecast').getByTestId('dock-take').click();
  await expect(text).toHaveAttribute('data-live', 'true');
  await typed.fill('');
  await typed.press('Tab');
  await expect(typed).toHaveValue('');
  await expect(text.getByTestId('operate-update')).toHaveClass(/primary/);
  const program = page.locator('[data-testid="operate"] iframe[title="House Forecast"]').last().contentFrame().locator('body');
  await expect(program).toContainText('48');
  await text.getByTestId('operate-update').click();
  await expect(program).not.toContainText('48');
  await expect(typed).toHaveValue('');
  // A number that sets a clock takes its old value back.
  for (const [cue, label] of [['House Countdown', 'Timer (minutes)'], ['World Clock', 'UTC offset (hours)']]) {
    await pick(cue).getByTestId('dock-cue-select').click();
    const sets = text.getByRole('spinbutton', { name: label });
    const was = await sets.inputValue();
    expect(was).not.toBe('');
    await sets.fill('');
    await sets.press('Tab');
    await expect(sets).toHaveValue(was);
  }
  await page.evaluate((id) => (window.location.hash = `#/production/${id}`), show);
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await expect(page.getByTestId('cue-field-f0')).toHaveValue('');
});

test('one graphic’s control page: an emptied number stays empty and airs empty, and a countdown’s length comes back', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Score' });
  const open = (name: string) => page.evaluate(async (wanted) => {
    const { createGraphic } = await __noacgImport('/src/model/library.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { doc } = createGraphic(Object.values(CATALOG).flat().find((v) => v.name === wanted)!.create({}), { name: wanted });
    const failure = await commitDurableWrites();
    if (failure || !doc) throw new Error(failure ?? 'not created');
    window.location.hash = `#/control/${doc.id}`;
  }, name);
  await open('House Score');
  await page.getByTestId('add-entry').click();
  const home = page.getByTestId('entry-field-f1');
  await home.fill('37');
  await page.getByTestId('control-play').click();
  const air = page.locator('.control-page-preview iframe').contentFrame().locator('body');
  await expect(air).toContainText('37');
  await home.fill('');
  await home.press('Tab');
  await expect(home).toHaveValue('');
  await expect(air).toContainText('37');
  await page.getByTestId('control-update').click();
  await expect(air).not.toContainText('37');
  // Half a number is none, and Play sends the empty value too, never the graphic's own.
  await home.fill('37');
  await page.getByTestId('control-update').click();
  await expect(air).toContainText('37');
  await home.fill('');
  await home.pressSequentially('-');
  await page.getByTestId('control-play').click();
  await expect(air).not.toContainText('37');
  await expect(home).toHaveValue('');
  // A press counts an empty score from nought.
  await page.getByRole('button', { name: 'Goal A' }).click();
  await expect(home).toHaveValue('1');
  await home.fill('');
  await page.locator('.field-row').filter({ has: home }).getByTitle('Up').click();
  await expect(home).toHaveValue('1');
  // What the graphic starts with may be empty now too.
  await home.fill('');
  await page.getByRole('button', { name: 'Make default data' }).click();
  await expect.poll(() => page.evaluate(async () => {
    const { graphicById } = await __noacgImport('/src/model/library.ts');
    return graphicById(decodeURIComponent(window.location.hash.split('/').pop()!))!.template.fields.find((f) => f.field === 'f1')!.value;
  })).toBe('');

  // A button that sends the number sends what the box shows: nothing. The box is the operator's word.
  await open('House Nominees');
  await expect(page).toHaveTitle(/House Nominees/);
  await page.getByTestId('add-entry').click();
  await page.getByTestId('control-play').click();
  const winner = page.getByRole('spinbutton', { name: /winner/i });
  await winner.fill('');
  await winner.press('Tab');
  await page.getByRole('button', { name: 'Reveal winner' }).click();
  await expect(winner).toHaveValue('');
  await expect(page.locator('.control-page-preview iframe').contentFrame().locator('#f3')).toHaveText('');

  for (const [name, label] of [['House Countdown', 'Timer (minutes)'], ['World Clock', 'UTC offset (hours)']]) {
    await open(name);
    await expect(page).toHaveTitle(new RegExp(name));
    await page.getByTestId('add-entry').click();
    const sets = page.getByRole('spinbutton', { name: label });
    const was = await sets.inputValue();
    expect(was).not.toBe('');
    await sets.fill('');
    await sets.press('Tab');
    await expect(sets).toHaveValue(was);
  }
});

test('the fields that set a clock are named whatever their kind, and no other', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Forecast' });
  const named = await page.evaluate(async () => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { clockSettingFields } = await __noacgImport('/src/control/airState.ts');
    return Object.fromEntries(['ss01', 'ss04', 'ls30', 'sb09', 'dc01', 'sb03', 'ig37'].map((id) => {
      const variant = Object.values(CATALOG).flat().find((v) => v.id === id);
      if (!variant) return [id, null];
      const { html, js, fields } = variant.create({});
      return [id, clockSettingFields(html, js).map((key) => fields.find((f) => f.field === key)).flatMap((f) => (f ? [`${f.title}: ${f.ftype}`] : []))];
    }));
  });
  const minutes = ['Countdown (minutes): number'];
  expect(named).toEqual({ ss01: minutes, ss04: minutes, ls30: ['UTC offset (hours): number'], sb09: ['Clock: textfield'], dc01: ['Clock A: textfield', 'Clock B: textfield'], sb03: [], ig37: [] });
});

test('the exported controller: Clear all stages, another page’s send does not refill it, and Update airs it', async ({ page, context }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const files = await page.evaluate(async () => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const show = shows.createShowNamed('Weather');
    const forecast = variantById('ig37')!.create({});
    const fields = [...forecast.fields, { field: 'f99', ftype: 'textarea' as const, title: 'Results (home | score)', value: 'Ann | 3' }];
    shows.addGraphicToShow(show.id, { ...forecast, fields, name: 'Forecast' });
    const zip = await buildShowZipFor(shows.loadShows().find((s) => s.id === show.id)!, 'html-overlay');
    const out: Record<string, string> = {};
    for (const n of Object.keys(zip.files)) if (!zip.files[n].dir && /\.(html|json)$/.test(n)) out[n.replace(/^[^/]+\//, '')] = await zip.file(n)!.async('string');
    return out;
  });
  const { serve, rows } = relayServe(new Map(Object.entries(files)));
  const ctl = await context.newPage();
  await routeOrigin(ctl, 'http://table-host.local', serve);
  await ctl.goto('http://table-host.local/controller.html', { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');
  await ctl.locator('#v-take').click();
  await expect(ctl.locator('#editor')).toHaveClass(/live/);

  const program = () => rows.filter((r) => r.stream === 'program').length;
  const before = program();
  const name = ctl.getByLabel('Day 1 name');
  await expect(name).toHaveValue('TUE');
  await ctl.getByTestId('field-table').getByTestId('field-table-clear').click();
  await expect(name).toHaveValue('');
  await ctl.waitForTimeout(1000); // a poll or two of the log, which still holds the old values
  await expect(name).toHaveValue('');
  expect(program()).toBe(before);
  await ctl.getByLabel('Day 2 name').fill('Ann');
  await ctl.getByTestId('field-table').getByTestId('field-table-undo').click();
  await expect(name).toHaveValue('TUE');
  await expect(ctl.getByLabel('Day 2 name')).toHaveValue('Ann');
  await ctl.getByTestId('field-table').getByTestId('field-table-clear').click();
  await ctl.locator('#v-update').click();
  await expect.poll(() => (rows.filter((r) => r.stream === 'program').at(-1)!.msg as { data?: Record<string, string> }).data).toMatchObject({ f0: '3-DAY FORECAST', f1: '' });

  const last = () => (rows.filter((r) => r.stream === 'program').at(-1)!.msg as { data?: Record<string, string> }).data;
  await ctl.getByLabel('Home, row 2').pressSequentially('Bo Ek');
  await ctl.getByLabel('Score, row 2').fill('2');
  await ctl.locator('#v-update').click();
  await expect.poll(last).toMatchObject({ f99: 'Ann | 3\nBo Ek | 2', f1: '' });

  const list = ctl.locator('.flist');
  await list.getByTestId('field-table-clear').click();
  await list.getByLabel('Home, row 1').fill('F');
  await list.getByTestId('field-table-undo').click();
  await expect(list.getByLabel('Score, row 1')).toHaveValue('3');
  await expect(list.getByLabel('Home, row 2')).toHaveValue('Bo Ek');
  await expect(list.getByLabel('Home, row 3')).toHaveValue('F');
  expect(last()).toMatchObject({ f99: 'Ann | 3\nBo Ek | 2' });
});

/** The league table of the tests below: three points for a win, most points first. */
const LEAGUE_RULE = JSON.stringify({ by: [{ column: 'Points', top: 'high' }], count: { Points: { Won: 3 } } });

test('the exported panel: a ranking orders itself, and with Live on goes out when a row is left', async ({ page, context }) => {
  await bootstrapGraphic(page, { name: 'House Forecast' });
  const html = await page.evaluate(async (rule) => {
    const { renderControlPanelHtml } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const placed = JSON.stringify({ by: [{ column: 'Pts', top: 'high' }], place: 'Pos' });
    return renderControlPanelHtml({
      name: 'League', js: '', assets: [],
      html: `<div id="f1" data-order='${rule}'></div><div id="f2" data-order='${placed}'></div>`,
      fields: [
        { field: 'f0', ftype: 'textfield', title: 'Heading', value: 'Tonight' },
        { field: 'f1', ftype: 'textarea', title: 'Table (team | won | points)', value: 'Ann | 3 | 9\nBo | 2 | 6\nCy | 1 | 3' },
        { field: 'f2', ftype: 'textarea', title: 'Race (pos | name | pts)', value: '1 | Eve | 5' },
        { field: 'f4', ftype: 'number', title: 'Round', value: '1' },
        { field: 'f3', ftype: 'textarea', title: 'Songs (title | singer)', value: 'Zulu | Di\nAlfa | Flo' },
      ],
    } as never, null, {});
  }, LEAGUE_RULE);
  const line = { event: 'line', label: 'Add line', payload: [], add: { f2: 'f0' } };
  const withLine = html.replace('"events":[]', `"events":${JSON.stringify([line])}`).replace('"sections":[]', '"sections":[["Actions",[{"event":"line","label":"Add line"}]]]');
  expect(withLine).not.toBe(html);
  const panel = await context.newPage();
  await panel.addInitScript(() => {
    const sent: unknown[] = ((window as unknown as Record<string, unknown>).__sent = []);
    const post = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (m) {
      if ((m as { t: string }).t !== 'hello') sent.push(structuredClone(m));
      return post.call(this, m);
    };
  });
  const origin = 'http://league.local';
  await panel.route(`${origin}/**`, (r) => r.fulfill(r.request().url() === `${origin}/` ? { contentType: 'text/html', body: withLine } : { status: 404, body: '' }));
  await panel.goto(`${origin}/`);
  type Sent = { t: string; data?: Record<string, string>; payload?: Record<string, string> };
  const sent = () => panel.evaluate(() => (window as unknown as { __sent: Sent[] }).__sent);
  const list = panel.locator('.field[data-key="f1"]');
  const box = (cell: string) => list.getByLabel(cell, { exact: true });
  const auto = list.getByTestId('list-order');
  const staged = panel.locator('.staged-chip');

  // Typed in two digits, sent once, in order and counted, when the row is left; the next box pressed was
  // Ann's and still is.
  await expect(auto).toBeChecked();
  await box('Won, row 3').press('Control+a');
  await panel.keyboard.type('12');
  await expect(box('Points, row 3')).toHaveValue('36');
  await expect(list.getByRole('status')).toHaveText('Cy goes to row 1');
  await expect(staged).toBeVisible();
  expect(await sent()).toEqual([]);
  await box('Won, row 1').click();
  await expect(box('Won, row 2')).toBeFocused();
  await expect(box('Team, row 2')).toHaveValue('Ann');
  expect((await sent()).map((m) => m.data!.f1)).toEqual(['Cy | 12 | 36\nAnn | 3 | 9\nBo | 2 | 6']);
  await expect(staged).toBeHidden();

  // Update from the box itself sends that list and no other; a row half filled in goes with a move.
  await box('Won, row 2').fill('4');
  await panel.getByRole('button', { name: '✎ Update' }).click();
  expect(new Set((await sent()).slice(1).map((m) => m.data!.f1))).toEqual(new Set(['Cy | 12 | 36\nAnn | 4 | 12\nBo | 2 | 6']));
  let before = (await sent()).length;
  await box('Won, row 3').fill('3');
  await list.getByLabel('Move row 3 up').click();
  expect((await sent()).slice(before).map((m) => m.data!.f1)).toEqual(['Cy | 12 | 36\nBo | 3 | 9\nAnn | 4 | 12']);
  await expect(auto).not.toBeChecked();

  // Fixed by hand, an edit orders nothing and goes out as it is typed, after a reload too.
  await panel.reload();
  await expect(auto).not.toBeChecked();
  await box('Won, row 2').fill('30');
  expect((await sent()).at(-1)!.data).toMatchObject({ f1: 'Cy | 12 | 36\nBo | 30 | 90\nAnn | 4 | 12' });
  await auto.click();
  expect((await sent()).at(-1)!.data).toMatchObject({ f1: 'Bo | 30 | 90\nCy | 12 | 36\nAnn | 4 | 12' });
  await list.getByRole('button', { name: 'Team', exact: true }).click();
  expect((await sent()).at(-1)!.data).toMatchObject({ f1: 'Ann | 4 | 12\nBo | 30 | 90\nCy | 12 | 36' });
  await expect(auto).not.toBeChecked();
  await auto.click();

  // A reload in the middle of a row: it is back, staged, and nothing goes out before Update.
  await box('Won, row 3').fill('20');
  await panel.reload();
  await expect(box('Team, row 2')).toHaveValue('Ann');
  await expect(box('Won, row 2')).toHaveValue('20');
  await expect(staged).toBeVisible();
  await panel.locator('.field[data-key="f0"] input').fill('Late');
  expect(await sent()).toEqual([]);
  await panel.getByRole('button', { name: '✎ Update' }).click();
  expect((await sent()).map((m) => m.data)).toEqual([expect.objectContaining({ f0: 'Late', f1: 'Bo | 30 | 90\nAnn | 20 | 60\nCy | 12 | 36' })]);

  // After Clear all neither a row left nor a row moved goes out.
  before = (await sent()).length;
  await list.getByTestId('field-table-clear').click();
  await box('Team, row 1').fill('Di');
  await box('Team, row 2').fill('Flo');
  await list.getByLabel('Move row 2 up').click();
  await panel.locator('.field[data-key="f0"] input').click();
  expect(await sent()).toHaveLength(before);
  await list.getByTestId('field-table-undo').click();
  await expect(box('Team, row 1')).toHaveValue('Bo');
  await panel.getByRole('button', { name: '✎ Update' }).click();

  // Clear all, a row, a button that adds a line, the rule's new places, the button again: no row twice.
  const race = panel.locator('.field[data-key="f2"]');
  await race.getByTestId('field-table-clear').click();
  await race.getByLabel('Name, row 1').fill('Gus');
  await race.getByLabel('Pts, row 1').fill('8');
  await panel.locator('.field[data-key="f0"] input').fill('x | Hal | 2');
  await panel.getByRole('button', { name: '⚡ Add line' }).click();
  await race.getByTestId('list-order').click();
  await panel.locator('.field[data-key="f0"] input').fill('x | Ida | 1');
  await panel.getByRole('button', { name: '⚡ Add line' }).click();
  const names = await race.locator('tbody tr td:nth-child(2) input').evaluateAll((all) => all.map((one) => (one as HTMLInputElement).value));
  expect([...names].sort()).toEqual(['', 'Eve', 'Gus', 'Hal', 'Ida']);

  // Edited while it stands in another order, a list is not ordered by an edit that brings it in line, nor
  // when Clear all of another table draws it anew: only the checkbox does.
  await panel.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('noacg-log-' + (window as unknown as { GRAPHICS: { channel: string }[] }).GRAPHICS[0].channel, JSON.stringify({ v: 1, seq: 0, sent: [], state: null, data: { f1: 'Ann | 1 | 3\nBo | 2 | 6' } }));
  });
  await panel.reload();
  await expect(auto).not.toBeChecked();
  await box('Won, row 1').fill('5');
  await race.getByTestId('field-table-clear').click();
  await expect(auto).not.toBeChecked();
  await box('Won, row 2').fill('9');
  await expect(box('Team, row 1')).toHaveValue('Ann');
  await auto.click();
  await expect(box('Team, row 1')).toHaveValue('Bo');

  // Bo 9, Ann 5. A row half filled in goes out in one message with Remove, and with a heading; a ± press
  // sends it too.
  const during = async (act: () => Promise<unknown>) => {
    const from = (await sent()).length;
    await act();
    return (await sent()).slice(from).map((m) => m.data!.f1);
  };
  await panel.getByRole('button', { name: '✎ Update' }).click();
  await box('Team, row 3').fill('Cy');
  await box('Won, row 3').fill('7');
  expect(await during(() => list.getByLabel('Remove row 2').click())).toEqual(['Bo | 9 | 27\nCy | 7 | 21']);
  await box('Won, row 2').fill('8');
  expect(await during(() => list.getByRole('button', { name: 'Team', exact: true }).click())).toEqual(['Bo | 9 | 27\nCy | 8 | 24']);
  await auto.click();
  await box('Won, row 2').fill('10');
  expect(new Set(await during(() => panel.locator('.field[data-key="f4"]').getByRole('button', { name: '+' }).click()))).toEqual(new Set(['Cy | 10 | 30\nBo | 9 | 27']));

  // Another window in front: the list goes out, and the rows stand still until the row is left.
  await box('Won, row 2').fill('11');
  expect(await during(() => panel.evaluate(() => void window.dispatchEvent(new Event('blur'))))).toEqual(['Bo | 11 | 33\nCy | 10 | 30']);
  await expect(box('Team, row 2')).toHaveValue('Bo');
  await expect(box('Won, row 2')).toBeFocused();

  // Another tab switches the ordering off in the middle of a row: no letter lands on another team.
  const other = await context.newPage();
  await other.route(`${origin}/**`, (r) => r.fulfill(r.request().url() === `${origin}/` ? { contentType: 'text/html', body: withLine } : { status: 404, body: '' }));
  await other.goto(`${origin}/`);
  await box('Won, row 2').click();
  await box('Won, row 2').fill('12');
  await other.locator('.field[data-key="f1"]').getByTestId('list-order').click();
  await expect(auto).not.toBeChecked();
  await box('Won, row 1').click();
  await expect(box('Won, row 2')).toBeFocused();
  await expect(box('Team, row 2')).toHaveValue('Cy');
  await other.close();

  // A row between others emptied, Live off: the button does not move away under the press on it.
  await auto.click();
  await panel.locator('#live').uncheck();
  await box('Team, row 3').fill('Di');
  for (const cell of ['Team, row 2', 'Won, row 2', 'Points, row 2']) await box(cell).fill('');
  const press = panel.getByRole('button', { name: '✎ Update' });
  await panel.setViewportSize({ width: 1280, height: 3000 }); // no scrolling, which would hide a moved button
  const update = (await press.boundingBox())!;
  await panel.mouse.move(update.x + 5, update.y + 3);
  expect(await during(async () => {
    await panel.mouse.down();
    await panel.mouse.up();
  })).toEqual(['Bo | 12 | 36\nDi |  | ']);
  await expect(list.locator('tbody tr')).toHaveCount(3);

  // A list without a rule sorts and moves too, and has no checkbox.
  const songs = panel.locator('.field[data-key="f3"]');
  await expect(songs.getByTestId('list-order')).toHaveCount(0);
  await songs.getByRole('button', { name: 'Title', exact: true }).click();
  await expect(songs.getByLabel('Title, row 1')).toHaveValue('Alfa');
  await songs.getByLabel('Move row 1 down').click();
  await expect(songs.getByLabel('Title, row 1')).toHaveValue('Zulu');
  // The room a removed row leaves for the length of a press takes no letters.
  expect(await songs.getByLabel('Remove row 1').evaluate((remove) => {
    remove.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    const rows = [...remove.closest('tbody')!.children];
    (remove as HTMLElement).click();
    return rows.map((row) => getComputedStyle(row).visibility);
  })).toEqual(['visible', 'visible', 'hidden']);
});

test('the exported controller: a ranking orders itself, airs on Update, and a box keeps its team when the list changes', async ({ page, context }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const files = await page.evaluate(async (rule) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const show = shows.createShowNamed('League');
    const forecast = variantById('ig37')!.create({});
    const fields = [...forecast.fields, { field: 'f99', ftype: 'textarea' as const, title: 'Table (team | won | points)', value: 'Ann | 3 | 9\nBo | 2 | 6\nCy | 1 | 3' }];
    const html = forecast.html.replace('</body>', `<div id="f99" data-order='${rule}'></div></body>`);
    shows.addGraphicToShow(show.id, { ...forecast, fields, html, name: 'Table' });
    const zip = await buildShowZipFor(shows.loadShows().find((s) => s.id === show.id)!, 'html-overlay');
    const out: Record<string, string> = {};
    for (const n of Object.keys(zip.files)) if (!zip.files[n].dir && /\.(html|json)$/.test(n)) out[n.replace(/^[^/]+\//, '')] = await zip.file(n)!.async('string');
    return out;
  }, LEAGUE_RULE);
  const { serve, rows } = relayServe(new Map(Object.entries(files)));
  const ctl = await context.newPage();
  await routeOrigin(ctl, 'http://league-host.local', serve);
  await ctl.goto('http://league-host.local/controller.html', { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');
  await ctl.locator('#v-take').click();
  await expect(ctl.locator('#editor')).toHaveClass(/live/);
  const aired = () => rows.filter((r) => r.stream === 'program').map((r) => (r.msg as { data?: Record<string, string> }).data?.f99).filter((v) => v !== undefined);
  const list = ctl.locator('.flist');
  const box = (cell: string) => list.getByLabel(cell, { exact: true });

  const before = aired().length;
  await box('Won, row 3').fill('4');
  await box('Won, row 1').click();
  await expect(box('Won, row 2')).toBeFocused();
  await expect(box('Team, row 1')).toHaveValue('Cy');
  await ctl.waitForTimeout(1000); // a poll or two of the log
  expect(aired()).toHaveLength(before);
  await ctl.locator('#v-update').click();
  await expect.poll(() => aired().at(-1)).toBe('Cy | 4 | 12\nAnn | 3 | 9\nBo | 2 | 6');

  // The list changes under a box being typed in: the letters go with the team, or stop where it is gone.
  const arrives = (value: string) => ctl.evaluate((v) => (window as unknown as { repaint: Record<string, (value: string) => void> }).repaint.f99(v), value);
  await box('Won, row 2').click();
  await arrives('Ann | 9 | 27\nCy | 4 | 12\nBo | 2 | 6');
  await expect(box('Won, row 1')).toBeFocused();
  await arrives('Cy | 4 | 12\nBo | 2 | 6');
  await ctl.keyboard.type('7 ');
  await expect(box('Won, row 1')).toHaveValue('4');
  await expect(ctl.locator('#editor')).toHaveClass(/live/); // the space was no verb
});
