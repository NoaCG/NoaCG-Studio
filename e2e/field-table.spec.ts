// covers: src/control/{litNames,litNamesPageJs,fieldTable,fieldTablePageJs,listTable,listOrder,controlPanelHtml,productionControllerHtml}.ts
// covers: src/components/fields/{FieldControl,FieldTable,ListTable,NameBox}.tsx, src/components/home/{CueEditor,OperateText,GraphicControlPage}.tsx
// covers: src/templates/**
// focus
//
// THE TABLE OF BOXES and its Clear all, on the three operator surfaces. The one promise that must
// hold on air: Clear all sends nothing. What it emptied goes out with Update (or Take), and until
// then neither a letter typed with Live on nor a button of the graphic carries an emptied cell.

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { addCatalogGraphic, bootstrapGraphic, openExportWindow, openProductionWithCurrent } from './_create';
import { installDoor } from './_door';
import { fillList, listRows } from './_list';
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

  // What NoaCG Creator takes along of the boxes: all that is typed and not sent. To be asked changes nothing.
  const typed = () => panel.evaluate(() => {
    const kept = JSON.stringify(localStorage);
    const now = (window as unknown as { GRAPHICS: { typedNow(): Record<string, string> }[] }).GRAPHICS[0].typedNow();
    if (JSON.stringify(localStorage) !== kept) throw new Error('asking wrote to the storage');
    return now;
  });

  const table = panel.getByTestId('field-table');
  expect(await typed()).toEqual({});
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
  const cleared = { n2: '', n3: '', s2: '0', s3: '0' };
  expect(await typed()).toEqual({ f0: 'Final', n1: 'Ann', s1: '0', ...cleared });
  expect(await sent()).toEqual([]);

  // A button counts from what is on air, not from the emptied cell, and carries nothing else.
  await panel.getByRole('button', { name: '⚡ Goal' }).click();
  expect(await sent()).toEqual([{ t: 'event', event: 'goal', payload: { s1: '6' } }]);
  expect(await typed()).toEqual({ f0: 'Final', n1: 'Ann', ...cleared });

  // Undo brings back what is still empty, and keeps what was typed.
  await table.getByTestId('field-table-undo').click();
  await expect(second).toHaveValue('Team 2');
  await expect(first).toHaveValue('Ann');
  expect(await typed()).toEqual({ f0: 'Final', n1: 'Ann' });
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
  expect(await typed()).toEqual({});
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
  const fixed = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.name === 'League Night')!;
    return `noacg-fixed-order:${show.id}:${show.cues![0].id}:f0`;
  });
  await box('Team, row 2').fill('Eve');
  await box('Won, row 2').fill('9');
  const fixElsewhere = (on: boolean) => page.evaluate(([key, set]) => {
    if (set) localStorage.setItem(key as string, JSON.stringify({ byHand: true, over: false, id: 'x', tab: 'x', at: Date.now() }));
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
  await expect(score, 'the typed number is in the cue before the page moves on (#4609)').toHaveValue('48');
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

  // A reload in the middle of a row, twice: it is back, staged, and nothing goes out before Update.
  await box('Won, row 3').fill('20');
  await panel.reload();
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
    const pack = async () => {
      const zip = await buildShowZipFor(shows.loadShows().find((s) => s.id === show.id)!, 'html-overlay');
      const out: Record<string, string> = {};
      for (const n of Object.keys(zip.files)) if (!zip.files[n].dir && /\.(html|json)$/.test(n)) out[n.replace(/^[^/]+\//, '')] = await zip.file(n)!.async('string');
      return out;
    };
    const plain = await pack();
    shows.setCueHandOrdered(show.id, shows.loadShows().find((s) => s.id === show.id)!.cues![0].id, 'f99', true);
    return { plain, byHand: await pack() };
  }, LEAGUE_RULE);
  // Ordered by hand in the production: so it starts here, until somebody ticks it, and a tick stays.
  const hand = await context.newPage();
  await routeOrigin(hand, 'http://hand-host.local', relayServe(new Map(Object.entries(files.byHand))).serve);
  await hand.goto('http://hand-host.local/controller.html', { waitUntil: 'load' });
  const tick = hand.locator('.flist').getByTestId('list-order');
  await expect(tick).not.toBeChecked();
  await hand.locator('.flist').getByLabel('Won, row 3', { exact: true }).fill('4');
  await hand.locator('.flist').getByLabel('Won, row 1', { exact: true }).click();
  await expect(hand.locator('.flist').getByLabel('Team, row 1', { exact: true })).toHaveValue('Ann');
  await tick.click();
  await expect(hand.locator('.flist').getByLabel('Team, row 1', { exact: true })).toHaveValue('Cy');
  await hand.reload({ waitUntil: 'load' });
  await expect(tick).toBeChecked();
  await tick.click();
  await hand.reload({ waitUntil: 'load' });
  await expect(tick).not.toBeChecked();
  await hand.close();
  // Off and on again in one export, and a newer one ordered by hand comes to the same address: the tick stays.
  const again = await context.newPage();
  await routeOrigin(again, 'http://again-host.local', relayServe(new Map(Object.entries(files.plain))).serve);
  await again.goto('http://again-host.local/controller.html', { waitUntil: 'load' });
  const ticked = again.locator('.flist').getByTestId('list-order');
  // Three presses on a heading are no choice.
  for (let press = 0; press < 3; press++) await again.locator('.flist').getByRole('button', { name: 'Team', exact: true }).click();
  await expect(ticked).toBeChecked();
  expect(await again.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('noacg-fixed-order:')))).toEqual([]);
  await ticked.click();
  await expect(ticked).not.toBeChecked();
  await ticked.click();
  await again.unrouteAll({ behavior: 'ignoreErrors' });
  await routeOrigin(again, 'http://again-host.local', relayServe(new Map(Object.entries(files.byHand))).serve);
  await again.reload({ waitUntil: 'load' });
  await expect(ticked).toBeChecked();
  await again.close();

  const { serve, rows } = relayServe(new Map(Object.entries(files.plain)));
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

/** The files of one graphic's exported package, and which of them is the graphic. */
async function exportedFiles(page: Page, name: string) {
  await bootstrapGraphic(page, { name });
  await openExportWindow(page, 'SPX export');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Validate & download/ }).click()]);
  const zip = await JSZip.loadAsync(readFileSync(await download.path()));
  const files = new Map<string, string>();
  for (const n of Object.keys(zip.files)) if (!zip.files[n].dir) files.set(n.replace(/^[^/]+\//, ''), await zip.file(n)!.async('string'));
  return { files, own: [...files.keys()].find((n) => /^[^/]+\.html$/.test(n))! };
}
/** The panel and the graphic of it, open side by side on one origin. */
async function exportedPair(page: Page, context: BrowserContext, name: string) {
  const { files, own } = await exportedFiles(page, name);
  const origin = `http://${name.toLowerCase().replace(/ /g, '-')}.local`;
  const open = async (path: string) => {
    const tab = await context.newPage();
    await tab.route(`${origin}/**`, (r) => {
      const file = new URL(r.request().url()).pathname.slice(1);
      const body = files.get(file);
      const type = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
      return body == null ? r.fulfill({ status: 404, body: '' }) : r.fulfill({ contentType: type, body });
    });
    await tab.goto(`${origin}/${path}`);
    return tab;
  };
  const graphic = await open(own);
  return { graphic, panel: await open('controlpanel.shtml') };
}
/** "4:58" as seconds. */
const seconds = (text: string | null) => String(text).split(':').reduce((sum, part) => sum * 60 + Number(part), 0);

/** A tap that leaves the focus where it is, as a tablet's may. */
const tap = (button: Locator) => button.evaluate((el: HTMLElement) => el.click());

test('the exported panel: a length emptied or half typed never reaches a running count, with Live on', async ({ page, context }) => {
  const { graphic, panel } = await exportedPair(page, context, 'House Countdown');
  const clock = graphic.locator('[class$="-clock"]').first();
  const left = async () => seconds(await clock.textContent());
  const box = panel.locator('.field[data-key="f1"] input.num-input').first();
  const heading = panel.locator('.field[data-key="f0"] input');
  await expect(panel.locator('#live')).toBeChecked();
  await box.fill('10');
  await box.press('Enter');
  await panel.getByRole('button', { name: '▶ Play' }).click();
  await expect.poll(left).toBeLessThan(599);

  // Emptied, half typed, and a letter in another box with the half typed length still standing.
  await box.press('End');
  await box.press('Backspace');
  await box.press('Backspace');
  await expect(box).toHaveValue('');
  await box.pressSequentially('1', { delay: 50 });
  await heading.evaluate((el: HTMLInputElement) => { el.value = 'ROUND 2'; el.dispatchEvent(new Event('input')); });
  await expect(graphic.locator('#f0')).toHaveText('ROUND 2');
  expect(await left()).toBeGreaterThan(500);
  await expect(box).toHaveValue('1');
  // The whole of it moves the count by the difference, once.
  await box.pressSequentially('5');
  expect(await left()).toBeLessThan(600);
  await box.press('Enter');
  await expect.poll(left).toBeGreaterThan(800);
  expect(await left()).toBeLessThan(900);

  // Emptied after that, it is the length that was sent, not the one before.
  await box.fill('');
  await tap(panel.getByRole('button', { name: '✎ Update' }));
  await box.press('Tab');
  await expect(box).toHaveValue('15');
  // Update from the box itself sends what stands in it.
  await box.fill('20');
  await tap(panel.getByRole('button', { name: '✎ Update' }));
  await expect.poll(left).toBeGreaterThan(1100);
  await box.fill('');
  await box.press('Tab');
  await expect(box).toHaveValue('20');
  // Leaving sends it; a plus counts from what stands there.
  await box.fill('12');
  await heading.click();
  await expect.poll(left).toBeLessThan(720);
  await panel.locator('.field[data-key="f1"]').getByRole('button', { name: '+' }).click();
  await expect.poll(left).toBeGreaterThan(720);
  await expect(box).toHaveValue('13');
  // With Live off a length typed and not sent yet comes back, and air has the other.
  const typed = () => panel.evaluate(() => (window as unknown as { GRAPHICS: { typedNow(): Record<string, string> }[] }).GRAPHICS[0].typedNow());
  await panel.locator('#live').uncheck();
  await box.fill('');
  expect(await typed()).toEqual({});
  await box.fill('30');
  await box.press('Tab');
  await box.fill('');
  expect(await typed()).toEqual({ f1: '30' });
  await box.press('Tab');
  await expect(box).toHaveValue('30');
  await expect(panel.locator('.staged-chip')).toBeVisible();
  expect(await left()).toBeLessThan(780);
});

/** What an exported panel keeps of the values that are typed and not sent. NoaCG Creator reads it too. */
const keptTyped = (panel: Page) => panel.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('noacg-log-')).map((key) => JSON.parse(localStorage.getItem(key)!).typed ?? null));

test('the exported panel: a length emptied letter by letter leaves nothing half typed behind', async ({ page, context }) => {
  const { graphic, panel } = await exportedPair(page, context, 'House Countdown');
  const clock = graphic.locator('[class$="-clock"]').first();
  const left = async () => seconds(await clock.textContent());
  const box = panel.locator('.field[data-key="f1"] input.num-input').first();
  await box.fill('15');
  await box.press('Enter');
  await panel.getByRole('button', { name: '▶ Play' }).click();
  await expect.poll(left).toBeLessThan(899);

  await box.press('End');
  await box.press('Backspace');
  expect(await keptTyped(panel)).toEqual([{ f1: '1' }]);
  await box.press('Backspace');
  await box.press('Tab');
  await expect(box).toHaveValue('15');
  expect(await keptTyped(panel)).toEqual([null]);

  await panel.reload();
  await expect(box).toHaveValue('15');
  await expect(panel.locator('.staged-chip')).toBeHidden();
  await panel.getByRole('button', { name: '✎ Update' }).click();
  await expect(box).toHaveValue('15');
  await graphic.waitForTimeout(500);
  expect(await left()).toBeGreaterThan(800);

  // Half typed when the page goes: the sent one comes back, and nothing else is kept.
  await box.press('End');
  await box.press('Backspace');
  expect(await keptTyped(panel)).toEqual([{ f1: '1' }]);
  await panel.reload();
  await expect(box).toHaveValue('15');
  expect(await keptTyped(panel)).toEqual([null]);

  // A length that was typed with Live off is what emptying goes back to, and it stays as typed.
  const live = panel.locator('#live');
  await live.uncheck();
  await box.fill('20');
  await box.press('Tab');
  await live.check();
  await box.fill('1');
  await box.fill('');
  expect(await keptTyped(panel)).toEqual([{ f1: '20' }]);

  // Half typed and then stepped with Live off: the figure of the step is staged, and the half typed one is gone.
  await box.fill('1');
  await live.evaluate((el: HTMLInputElement) => { el.checked = false; });
  await tap(panel.locator('.field[data-key="f1"]').getByRole('button', { name: '+' }));
  await expect(box).toHaveValue('2');
  expect(await keptTyped(panel)).toEqual([null]);
  expect(await left()).toBeGreaterThan(780);

  // A length that can be read two ways is refused (#4944): the one before it stands, and leaving keeps it.
  await box.press('ControlOrMeta+a');
  await box.pressSequentially('1,234');
  await expect(panel.locator('[data-number-note]')).toBeVisible();
  await expect(box).toHaveValue('2');
  await box.press('Tab');
  await expect(box).toHaveValue('2');
  expect(await left()).toBeGreaterThan(780);
});

test('the exported panel: a match clock half typed is not kept once its Reset is pressed', async ({ page, context }) => {
  const { graphic, panel } = await exportedPair(page, context, 'House Match Board');
  const box = panel.locator('.field[data-key="f5"] input');
  await panel.getByRole('button', { name: '▶ Play' }).click();
  const stood = await graphic.locator('#f5').textContent();
  await panel.getByRole('button', { name: /Start clock/ }).click();
  await expect(graphic.locator('#f5')).not.toHaveText(stood!);
  await box.press('Control+a');
  await box.pressSequentially('8');
  expect(await keptTyped(panel)).toEqual([{ f5: '8' }]);
  // A tablet's tap leaves the box where it is.
  await tap(panel.getByRole('button', { name: /Reset clock/ }));
  await expect(graphic.locator('#f5')).toHaveText(stood!);
  await expect(box).toHaveValue(stood!);
  expect(await keptTyped(panel)).toEqual([null]);
});

test('the exported panel: a match clock emptied keeps its time, running and stopped, and a score still empties', async ({ page, context }) => {
  const { graphic, panel } = await exportedPair(page, context, 'House Match Board');
  const clock = graphic.locator('#f5');
  const left = async () => seconds(await clock.textContent());
  const box = panel.locator('.field[data-key="f5"] input');
  const update = panel.getByRole('button', { name: '✎ Update' });
  await panel.getByRole('button', { name: '▶ Play' }).click();
  await panel.getByRole('button', { name: /Start clock/ }).click();
  await box.fill('8:00');
  await box.press('Enter');
  await expect.poll(left).toBeLessThan(480);
  for (const typed of ['', ':', '-']) {
    await box.fill(typed);
    await tap(update);
    await graphic.waitForTimeout(300);
    expect(await left()).toBeGreaterThan(400);
    expect(await left()).toBeLessThan(480);
  }
  await panel.getByRole('button', { name: /Stop clock/ }).click();
  await expect(box).toHaveValue(/^7:\d\d$/);
  const stood = await clock.textContent();
  await box.fill('');
  await tap(update);
  await box.press('Tab');
  await expect(box).toHaveValue(stood!);
  await panel.locator('.field[data-key="f0"] input').fill('HIFK');
  await expect(graphic.locator('#f0')).toHaveText('HIFK');
  await expect(clock).toHaveText(stood!);
  // Any other box is empty when it is emptied.
  const score = panel.locator('.field[data-key="f1"] input.num-input').first();
  await score.fill('');
  await expect(graphic.locator('#f1')).toHaveText('');
  await score.press('Tab');
  await expect(score).toHaveValue('');
});

test('the exported panel: a clock box emptied while a Start waits for the relay does not undo the Start', async ({ page, context }) => {
  const { files } = await exportedFiles(page, 'House Match Board');
  // One more box that waits to be left, and that no clock button writes: a start time.
  const plain = files.get('controlpanel.shtml')!;
  files.set('controlpanel.shtml', plain.replace('"setsClock":["f5"]', '"setsClock":["f5"],"startTime":"f2"'));
  expect(files.get('controlpanel.shtml')).not.toBe(plain);
  const { serve, rows } = relayServe(files);
  const panel = await context.newPage();
  let hold: Promise<void> | null = null;
  await routeOrigin(panel, 'http://held-relay.local', (r) => (hold && r.request().url().includes('/relay/log') ? hold.then(() => serve(r)) : serve(r)));
  await panel.goto('http://held-relay.local/controlpanel.shtml');
  await expect.poll(() => panel.evaluate(() => (window as unknown as { relayOk?: boolean }).relayOk)).toBe(true);
  const box = panel.locator('.field[data-key="f5"] input');
  const last = () => rows.map((r) => (r.msg as { data?: Record<string, string> }).data?.f5).filter((v) => v !== undefined).at(-1);
  await panel.getByRole('button', { name: '▶ Play' }).click();
  await expect.poll(last).toBe('10:00');
  let release = () => {};
  hold = new Promise<void>((resolve) => { release = resolve; });
  await panel.getByRole('button', { name: /Start clock/ }).click();
  await box.pressSequentially('8');
  await box.fill('');
  await panel.waitForTimeout(200);
  expect(last()).toBe('10:00');
  hold = null;
  release();
  await expect.poll(last).toMatch(/^10:00@1\d{12}/);
  const started = last();
  await expect(box).toHaveValue('');
  await box.press('Tab');
  await expect(box).toHaveValue('10:00');
  const before = rows.length;
  await panel.getByRole('button', { name: '✎ Update' }).click();
  await expect.poll(() => rows.length).toBeGreaterThan(before);
  expect(last()).toBe(started);

  // Typed while a press waits: a time goes when its box is left, and half of one emptied is gone.
  const wait = async (button: RegExp, typed: string) => {
    hold = new Promise<void>((resolve) => { release = resolve; });
    const from = rows.length;
    await panel.getByRole('button', { name: button }).click();
    await box.press('Control+a');
    await box.pressSequentially(typed);
    hold = null;
    release();
    await expect.poll(() => rows.length).toBeGreaterThan(from);
    await expect(box).toHaveValue(typed);
    await panel.waitForTimeout(200);
  };
  await wait(/Stop clock/, '8');
  const stopped = last()!;
  expect(stopped).toMatch(/^\d+:\d\d@/);
  await panel.locator('.field[data-key="f0"] input').evaluate((el: HTMLInputElement) => { el.value = 'HIFK'; el.dispatchEvent(new Event('input')); });
  await expect.poll(() => (rows.at(-1)!.msg as { data?: Record<string, string> }).data?.f0).toBe('HIFK');
  expect(last()).toBe(stopped);
  await box.fill('');
  await box.press('Tab');
  await expect(box).toHaveValue(stopped.split('@')[0]);
  await wait(/Start clock/, '8:00');
  expect(last()).not.toMatch(/^8:00/);
  await expect(panel.locator('.staged-chip')).toBeVisible();
  // Another window in front is not leaving the box.
  await box.evaluate((el) => {
    const { hasFocus } = document;
    document.hasFocus = () => false;
    el.dispatchEvent(new Event('change'));
    el.dispatchEvent(new Event('blur'));
    document.hasFocus = hasFocus;
  });
  await panel.waitForTimeout(200);
  expect(last()).not.toMatch(/^8:00/);
  await box.press('Tab');
  await expect.poll(last).toMatch(/^8:00@1\d{12}/);
  // Left while a press waits, that time goes, also when the next one is being typed by then.
  hold = new Promise<void>((resolve) => { release = resolve; });
  const from = rows.length;
  await panel.getByRole('button', { name: /Stop clock/ }).click();
  await box.fill('7:00');
  await box.press('Tab');
  await box.press('Control+a');
  await box.pressSequentially('6:3');
  expect(rows.length).toBe(from);
  hold = null;
  release();
  await expect.poll(last).toMatch(/^7:00(@|$)/);
  await expect(box).toHaveValue('6:3');
  await box.press('0');
  await box.press('Enter');
  await expect.poll(last).toMatch(/^6:30(@|$)/);
  // Half typed at the press, whole and left before its turn: the whole goes.
  const start = panel.locator('.field[data-key="f2"] input');
  await start.fill('19');
  hold = new Promise<void>((resolve) => { release = resolve; });
  await tap(panel.getByRole('button', { name: /Start clock/ }));
  await start.fill('19:30');
  await start.press('Enter');
  hold = null;
  release();
  await expect.poll(() => rows.map((r) => (r.msg as { data?: Record<string, string> }).data?.f2).filter((v) => v !== undefined).at(-1)).toBe('19:30');
});

test('the cue editor: a match clock emptied keeps its time, and a length deleted letter by letter comes back whole', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Match Board' });
  const show = await openProductionWithCurrent(page, 'Clock Night');
  await addCatalogGraphic(page, show, 'House Countdown');
  const cue = (at: number) => page.getByTestId('cue-list').locator('.pd-cue').nth(at).locator('.pd-cue-label').click();
  await cue(0);
  await page.getByTestId('verb-take').click();
  const clock = page.frameLocator('[data-testid="program-stage"] iframe[title="House Match Board"]').locator('#f5');
  await page.getByRole('button', { name: /Start clock/ }).first().click();
  await expect(clock).toHaveText('9:58');
  await page.getByRole('button', { name: /Stop clock/ }).first().click();
  const box = page.getByTestId('cue-field-f5');
  const was = await box.inputValue();
  const name = page.getByTestId('cue-field-f0');
  await name.fill('HIFK');
  await page.getByTestId('verb-update').click();
  const home = page.frameLocator('[data-testid="program-stage"] iframe[title="House Match Board"]').locator('#f0');
  await expect(home).toHaveText('HIFK');
  const stood = await clock.textContent();
  expect(seconds(stood)).toBeGreaterThan(590);
  await box.fill('');
  await expect(box).toHaveValue('');
  await box.press('Tab');
  await expect(box).toHaveValue(was);
  await name.fill('TPS');
  await page.getByTestId('verb-update').click();
  await expect(home).toHaveText('TPS');
  await expect(clock).toHaveText(stood!);
  // A time typed after emptying is that time.
  await box.fill('');
  await box.pressSequentially('5:00');
  await page.getByTestId('verb-update').click();
  await expect(clock).toHaveText('5:00');

  await cue(1);
  const minutes = page.getByTestId('cue-field-f1');
  await minutes.fill('10');
  await minutes.press('Tab');
  await minutes.press('End');
  await minutes.press('Backspace');
  await minutes.press('Backspace');
  await minutes.press('Tab');
  await expect(minutes).toHaveValue('10');

  // Emptied, then set elsewhere: an unclear figure goes back to the new length (#4944).
  await minutes.press('ControlOrMeta+a');
  await minutes.press('Delete');
  await expect(minutes).toHaveAttribute('data-value', '10');
  await page.evaluate(async (id) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const cue = shows.loadShows().find((s) => s.id === id)!.cues![1];
    shows.updateShowCue(id, cue.id, { values: { ...cue.values, f1: '20' } });
  }, show);
  await expect(minutes).toHaveAttribute('data-value', '20');
  await minutes.pressSequentially('1,234');
  await expect(minutes).toHaveValue('20');
});

test('the exported controller: an emptied clock box sends what the cue held, and follows a clock moved meanwhile', async ({ page, context }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const files = await page.evaluate(async () => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const show = shows.createShowNamed('Clocks');
    for (const id of ['gt05', 'sb09', 'ls30']) shows.addGraphicToShow(show.id, { ...variantById(id)!.create({}), name: id });
    const zip = await buildShowZipFor(shows.loadShows().find((s) => s.id === show.id)!, 'html-overlay');
    const out: Record<string, string> = {};
    for (const n of Object.keys(zip.files)) if (!zip.files[n].dir && /\.(html|json)$/.test(n)) out[n.replace(/^[^/]+\//, '')] = await zip.file(n)!.async('string');
    return out;
  });
  const { serve, rows } = relayServe(new Map(Object.entries(files)));
  const open = async () => {
    const ctl = await context.newPage();
    await routeOrigin(ctl, 'http://clock-host.local', serve);
    await ctl.goto('http://clock-host.local/controller.html', { waitUntil: 'load' });
    await expect(ctl.locator('#mode')).toContainText('SHOW');
    return ctl;
  };
  const ctl = await open();
  const field = (at: Page, label: string) => at.locator('#editor-fields .field', { hasText: label }).locator('input').first();
  const pick = (at: Page, n: number) => at.locator('[id^="cue-"]').nth(n).click();
  /** The value of `key` in each program row since `from`. */
  const sent = (from: number, key: string) => rows.slice(from).filter((r) => r.stream === 'program').map((r) => (r.msg as { data?: Record<string, string> }).data?.[key]).filter((v) => v !== undefined);
  const update = async (key: string) => {
    const from = rows.length;
    await tap(ctl.locator('#v-update'));
    await expect.poll(() => sent(from, key).length).toBeGreaterThan(0);
    return sent(from, key).at(-1)!;
  };

  // A length: deleted digit by digit, sent without leaving the box, and typed anew after a send.
  await pick(ctl, 0);
  await ctl.locator('#v-take').click();
  await expect(ctl.locator('#editor')).toHaveClass(/live/);
  const minutes = field(ctl, 'Timer (minutes)');
  await minutes.fill('10');
  expect(await update('f1')).toBe('10');
  await minutes.press('End');
  await minutes.press('Backspace');
  await minutes.press('Backspace');
  await ctl.waitForTimeout(700); // a poll or two of the log: nothing is written into the box being typed in
  await expect(minutes).toHaveValue('');
  expect(await update('f1')).toBe('10');
  await minutes.press('Tab');
  await expect(minutes).toHaveValue('10');
  await minutes.fill('30');
  await minutes.press('Tab');
  await minutes.fill('');
  await minutes.press('Tab');
  await expect(minutes).toHaveValue('30');
  // Emptied, then set in another window: an unclear figure goes back to the new length (#4944).
  await update('f1');
  await minutes.press('ControlOrMeta+a');
  await minutes.press('Delete');
  const desk = await open();
  await pick(desk, 0);
  await field(desk, 'Timer (minutes)').fill('25');
  await desk.locator('#v-update').click();
  await expect(minutes).toHaveAttribute('data-value', '25');
  await minutes.pressSequentially('1,234');
  await expect(minutes).toHaveValue('25');
  await minutes.press('Tab');
  await expect(minutes).toHaveValue('25');
  await desk.close();

  // A clock, moved by another window while the box stands empty.
  await pick(ctl, 1);
  await ctl.locator('#v-take').click();
  await expect(ctl.locator('#editor')).toHaveClass(/live/);
  await ctl.locator('#editor-events').getByRole('button', { name: /Start clock/ }).click();
  await expect.poll(() => sent(0, 'f5').at(-1)).toMatch(/^10:00@1\d{12}/);
  const other = await open();
  await pick(other, 1);
  const box = field(ctl, 'Clock');
  await box.fill('9');
  await box.fill('');
  expect(await update('f5')).toMatch(/^10:00@1\d{12}/);
  await ctl.waitForTimeout(1200);
  await other.locator('#editor-events').getByRole('button', { name: /Stop clock/ }).click();
  await expect.poll(() => sent(0, 'f5').at(-1)).toMatch(/^9:5\d@/);
  const stopped = sent(0, 'f5').at(-1)!;
  await ctl.waitForTimeout(1200);
  await expect(box).toHaveValue('');
  await box.press('Tab');
  await expect(box).toHaveValue(stopped.split('@')[0]);
  expect(await update('f5')).toBe(stopped);

  // An offset is typed through a lone minus. A name, and a score, are empty when they are emptied.
  await pick(ctl, 2);
  const offset = field(ctl, 'UTC offset');
  const was = await offset.inputValue();
  await offset.fill('');
  await offset.pressSequentially('-');
  await offset.press('Tab');
  await expect(offset).toHaveValue(was);
  await offset.fill('');
  await offset.pressSequentially('-5');
  await offset.press('Tab');
  await expect(offset).toHaveValue('-5');
  await pick(ctl, 1);
  await field(ctl, 'F1 ·').fill('');
  expect(await update('f1')).toBe('');
});

test('a list of our own designs (#4765): the same rows in the cue editor, the exported panel and the exported controller, and the text it always held', async ({ page, context }) => {
  await bootstrapGraphic(page, { category: 'Polls', name: 'House Vote' });
  await openProductionWithCurrent(page, 'Vote Night');
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  const list = page.getByTestId('cue-field-f1');
  await expect(list.locator('thead th')).toHaveText(['Option', 'Votes']);
  const shipped = await page.evaluate(async () => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    return useTemplateStore.getState().template.fields.find((f) => f.field === 'f1')!.value;
  });
  const asRows = (text: string) => text.split('\n').map((line) => line.split(' | '));
  expect(await listRows(list)).toEqual(asRows(shipped));

  // A name with a "|" of its own, as such a list could always hold, and a cell typed beside it.
  await page.getByTestId('verb-take').click();
  await fillList(list, 'Yes | or no | 10\nMaybe | 30');
  await list.getByLabel('Votes, row 2').fill('90');
  await list.getByLabel('Option, row 3').pressSequentially('None of it');
  await page.getByTestId('verb-update').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="House Vote"]');
  await expect(air.locator('.poll-row-label')).toHaveText(['Yes | or no', 'Maybe', 'None of it']);
  await expect(air.locator('body')).toContainText('90%');
  const cueText = () => page.evaluate(async () => (await __noacgImport('/src/model/shows.ts')).loadShows()[0].cues![0].values.f1);
  await expect.poll(cueText).toBe('Yes | or no | 10\nMaybe | 90\nNone of it');

  const files = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { renderControlPanelHtml } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const zip = await buildShowZipFor(loadShows()[0], 'html-overlay');
    const out: Record<string, string> = { 'panel.html': renderControlPanelHtml(variantById('pl01')!.create({}), null, {}) };
    for (const n of Object.keys(zip.files)) if (!zip.files[n].dir && /\.(html|json)$/.test(n)) out[n.replace(/^[^/]+\//, '')] = await zip.file(n)!.async('string');
    return out;
  });
  const { serve, rows } = relayServe(new Map(Object.entries(files)));
  const ctl = await context.newPage();
  await routeOrigin(ctl, 'http://vote-host.local', serve);
  await ctl.goto('http://vote-host.local/controller.html', { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');
  await ctl.locator('#v-take').click();
  await expect(ctl.locator('#editor')).toHaveClass(/live/);
  const boxes = ctl.locator('.flist');
  await expect(boxes.locator('thead th')).toHaveText(['Option', 'Votes']);
  expect(await listRows(boxes)).toEqual([['Yes \u2758 or no', '10'], ['Maybe', '90'], ['None of it', '']]);
  await boxes.getByLabel('Votes, row 3').fill('5');
  await ctl.locator('#v-update').click();
  await expect.poll(() => (rows.filter((r) => r.stream === 'program').at(-1)!.msg as { data?: Record<string, string> }).data)
    .toMatchObject({ f1: 'Yes | or no | 10\nMaybe | 90\nNone of it | 5' });

  await ctl.goto('http://vote-host.local/panel.html', { waitUntil: 'load' });
  const panel = ctl.locator('.field[data-key="f1"]');
  await expect(panel.locator('thead th')).toHaveText(['Option', 'Votes']);
  expect(await listRows(panel)).toEqual(asRows(shipped));
  await ctl.locator('#live').uncheck();
  await panel.getByLabel('Votes, row 1').fill('77');
  const typed = await ctl.evaluate(() => (window as unknown as { GRAPHICS: { typedNow(): Record<string, string> }[] }).GRAPHICS[0].typedNow().f1);
  expect(typed).toBe(shipped.replace(/^(.*)\| .*$/m, '$1| 77'));
});

test('a standings table (#4765): its columns are the headings the operator types, in the cue editor, the exported panel and the exported controller', async ({ page, context }) => {
  await bootstrapGraphic(page, { name: 'League Table' });
  await openProductionWithCurrent(page, 'League Night');
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  const list = page.getByTestId('cue-field-f2');
  const headings = page.getByTestId('cue-field-f3');
  await expect(list.locator('thead th')).toHaveText(['Name', 'W', 'L', '+/-', 'PTS']);
  await page.getByTestId('verb-take').click();

  // Fewer headings: the rows keep every value, and the last column takes what is left over.
  await headings.fill('W | L');
  await expect(list.locator('thead th')).toHaveText(['Name', 'W', 'L']);
  await expect(headings).toBeFocused();
  await expect(list.getByLabel('L, row 1')).toHaveValue('1 | +14 | 12');
  await headings.fill('W | L | +/- | PTS');
  await list.getByLabel('PTS, row 2').fill('13');
  await list.getByRole('button', { name: 'PTS' }).click();
  await expect(list.getByLabel('Name, row 1')).toHaveValue('NAVI');
  await page.getByTestId('verb-update').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="League Table"]');
  await expect(air.locator('.results-board-row-name').first()).toHaveText('NAVI');
  await expect(air.locator('.results-board-row').first().locator('.results-board-cell')).toHaveText(['3', '2', '+6', '13']);
  // No headings: the plain text, and nothing of it is lost.
  await headings.fill('');
  await expect(page.locator('textarea[data-testid="cue-field-f2"]')).toHaveValue(/^NAVI \| 3 \| 2 \| \+6 \| 13\nTEAM LIQUID \| 4 \| 1 \| \+14 \| 12\n/);
  await headings.fill('W | L | +/- | PTS');
  await expect(list.locator('thead th')).toHaveCount(5);
  await page.waitForTimeout(1000); // the draft is saved by now

  const files = await page.evaluate(async () => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { renderControlPanelHtml } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const zip = await buildShowZipFor(loadShows()[0], 'html-overlay');
    const out: Record<string, string> = { 'panel.html': renderControlPanelHtml(variantById('st01')!.create({}), null, {}) };
    for (const n of Object.keys(zip.files)) if (!zip.files[n].dir && /\.(html|json)$/.test(n)) out[n.replace(/^[^/]+\//, '')] = await zip.file(n)!.async('string');
    return out;
  });
  const { serve, rows } = relayServe(new Map(Object.entries(files)));
  const ctl = await context.newPage();
  await routeOrigin(ctl, 'http://league-host.local', serve);
  await ctl.goto('http://league-host.local/controller.html', { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');
  await ctl.locator('#v-take').click();
  await expect(ctl.locator('#editor')).toHaveClass(/live/);
  const last = () => (rows.filter((r) => r.stream === 'program').at(-1)!.msg as { data?: Record<string, string> }).data;
  const field = (at: Page, key: string) => at.locator('.field', { hasText: key }).first();
  const boxes = ctl.locator('.flist');
  // A cue without the column a rule orders by does not take the rule from the next cue that has it.
  const ruled = await ctl.evaluate(() => {
    const { headedBox } = window as unknown as { headedBox(c: unknown, headings: () => string, draw: () => Element): void };
    const rule = { by: [{ column: 'PTS' }] };
    const c = { key: 'f2', list: { columns: [], order: rule as unknown } };
    return ['W | PTS', 'W | L', 'W | PTS'].map((names) => {
      headedBox(c, () => names, () => document.createElement('p'));
      return c.list.order === rule;
    });
  });
  expect(ruled).toEqual([true, false, true]);
  const names = field(ctl, 'F3 ·').locator('input');
  await expect(boxes.locator('thead th')).toHaveText(['Name', 'W', 'L', '+/-', 'PTS']);
  await names.fill('Won | Points');
  await expect(boxes.locator('thead th')).toHaveCount(5); // not while it is typed
  await names.press('Tab');
  await expect(boxes.locator('thead th')).toHaveText(['Name', 'Won', 'Points']);
  await boxes.getByLabel('Won, row 1').fill('7');
  await ctl.locator('#v-update').click();
  await expect.poll(last).toMatchObject({ f3: 'Won | Points', f2: expect.stringMatching(/^NAVI \| 7 \| 2 \| \+6 \| 13\nTEAM LIQUID \| 4 \| 1 \| \+14 \| 12\n/) });
  // Left by a press on a cell: the letters go into that cell, and none is a verb.
  const sent = rows.length;
  await names.fill('Won | Points | Diff');
  await boxes.getByLabel('Name, row 2').click();
  await ctl.keyboard.type(' un');
  await expect(boxes.locator('thead th')).toHaveText(['Name', 'Won', 'Points', 'Diff']);
  await expect(boxes.getByLabel('Name, row 2')).toBeFocused();
  await ctl.keyboard.type(' r');
  await expect(boxes.getByLabel('Name, row 2')).toHaveValue(/ un r/);
  // A last column that held the rest of its line: a number begun in it is not finished in another.
  await names.fill('W | L');
  await names.press('Tab');
  await expect(boxes.locator('thead th')).toHaveCount(3);
  await names.fill('W | L | +/- | PTS');
  await boxes.getByLabel('L, row 2').click();
  await ctl.keyboard.press('End');
  await ctl.keyboard.type('1');
  await expect(boxes.locator('thead th')).toHaveCount(5);
  await ctl.keyboard.type('0');
  await expect(boxes.getByLabel('L, row 2')).toHaveValue('1');
  await expect(boxes.getByLabel('PTS, row 2')).toHaveValue('121');
  await names.fill('');
  await field(ctl, 'F2 ·').getByLabel('Name, row 2').click();
  await expect(field(ctl, 'F2 ·').locator('textarea')).toBeFocused();
  await ctl.keyboard.type(' r');
  await expect(field(ctl, 'F2 ·').locator('textarea')).not.toHaveValue(/ r$/);
  expect(rows.length).toBe(sent);
  await expect(field(ctl, 'F2 ·').locator('textarea')).toHaveValue(/^NAVI \| 7 \| 2/);

  await ctl.goto('http://league-host.local/panel.html', { waitUntil: 'load' });
  const panel = ctl.locator('.field[data-key="f2"]');
  await expect(panel.locator('thead th')).toHaveText(['Name', 'W', 'L', '+/-', 'PTS']);
  await ctl.locator('#live').uncheck();
  await ctl.locator('.field[data-key="f3"] input').fill('Points');
  await ctl.locator('.field[data-key="f3"] input').press('Tab');
  await expect(panel.locator('thead th')).toHaveText(['Name', 'Points']);
  await panel.getByLabel('Name, row 2').fill('Navi');
  const typed = await ctl.evaluate(() => (window as unknown as { GRAPHICS: { typedNow(): Record<string, string> }[] }).GRAPHICS[0].typedNow());
  expect(typed.f3).toBe('Points');
  expect(typed.f2).toContain('\nNavi | 3 | 2 | +6 | 9\n');
});

test('a timing tower and a match list (#4765): the short lines they always took, as rows', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'Timing Tower' });
  await openProductionWithCurrent(page, 'Race Night');
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  const list = page.getByTestId('cue-field-f2');
  await expect(list.locator('thead th')).toHaveText(['Name', 'Time', 'Status']);
  await page.getByTestId('verb-take').click();
  await fillList(list, 'De Vries LEADER\nVER +1.284\nNOR | +2.1 | PIT');
  await list.getByLabel('Time, row 2').fill('+1.5');
  await page.getByTestId('verb-update').click();
  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="Timing Tower"]');
  await expect(air.locator('body')).toContainText(/De Vries\s*LEADER\s*2\s*VER\s*\+1\.5\s*3\s*NOR\s*\+2\.1\s*PIT/);

  // The exported panel, whose match without a result has three parts.
  const panel = await page.evaluate(async () => {
    const { renderControlPanelHtml } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    return renderControlPanelHtml(variantById('ig28')!.create({}), null, {});
  });
  await page.setContent(panel, { waitUntil: 'load' });
  const matches = page.locator('.field[data-key="f0"]');
  await expect(matches.locator('thead th')).toHaveText(['When', 'Home', 'Result', 'Away']);
  await page.locator('#live').uncheck();
  await fillList(matches, 'THU | Norway | 31-28 | Denmark\nFRI | France | Sweden');
  expect(await listRows(matches)).toEqual([['THU', 'Norway', '31-28', 'Denmark'], ['FRI', 'France', '', 'Sweden']]);
  const typed = () => page.evaluate(() => (window as unknown as { GRAPHICS: { typedNow(): Record<string, string> }[] }).GRAPHICS[0].typedNow().f0);
  expect(await typed()).toBe('THU | Norway | 31-28 | Denmark\nFRI | France | Sweden');
  await matches.getByLabel('Result, row 2').fill('30-30');
  expect(await typed()).toBe('THU | Norway | 31-28 | Denmark\nFRI | France | 30-30 | Sweden');
});

test('who is lit, by name (#4759): a round in the initiative order in the cue editor and in the exported controller', async ({ page, context }) => {
  test.setTimeout(120_000);
  await bootstrapGraphic(page, { name: 'Initiative Order' });
  await openProductionWithCurrent(page, 'Dungeon Night');
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  // One round of presses on any of the three: its box, its list, its Focus row and Update, and who is lit.
  type Surface = { at: Page; box: Locator; list: Locator; step: (name: 'Next name' | 'Previous name') => Locator; focus: () => Promise<void>; update: () => Promise<void>; lit: () => Promise<string> };
  const offers = (s: Surface) => s.at.getByRole('listbox').getByRole('option');
  const round = async (s: Surface) => {
    const { box, list } = s;
    const drop = async (name: string) => {
      const rows = await listRows(list);
      await list.getByRole('button', { name: `Remove row ${rows.findIndex((r) => r[0] === name) + 1}`, exact: true }).click();
    };
    await expect(box).toHaveValue('CAPTAIN ALDRIC VON STURM'); // a "2", shown by its name
    await s.focus();
    await expect.poll(s.lit).toBe('CAPTAIN ALDRIC VON STURM');
    // Somebody above falls: the box takes the name, and the light stays.
    await drop('SERAPHINA MOONWHISPER');
    await expect(box).toHaveValue('CAPTAIN ALDRIC VON STURM');
    await s.update();
    await expect.poll(s.lit).toBe('CAPTAIN ALDRIC VON STURM');
    // Plus only changes the box, and Focus row moves the light.
    await s.step('Next name').click();
    await expect(box).toHaveValue('ANCIENT CRIMSON OWLBEAR');
    await s.focus();
    await expect.poll(s.lit).toBe('ANCIENT CRIMSON OWLBEAR');
    // The one whose turn it is falls: nobody is lit, and plus goes to the next one.
    await drop('ANCIENT CRIMSON OWLBEAR');
    await s.update();
    await expect.poll(s.lit).toBe('');
    await expect(box).toHaveValue('ANCIENT CRIMSON OWLBEAR');
    await s.step('Next name').click();
    await expect(box).toHaveValue('THANE IRONHEART');
    await s.focus();
    await expect.poll(s.lit).toBe('THANE IRONHEART');
    // The lit name is corrected, letter by letter and through an empty cell.
    await list.getByLabel('Name, row 2').press('End');
    for (let i = 0; i < 'THANE IRONHEART'.length; i++) await s.at.keyboard.press('Backspace');
    await s.at.keyboard.type('THANE');
    await expect(box).toHaveValue('THANE');
    await s.update();
    await expect.poll(s.lit).toBe('THANE');

    // A press offers every name, and a word typed narrows them; nothing of it is the value yet.
    await box.click();
    await expect(offers(s)).toHaveText(['CAPTAIN ALDRIC VON STURM', 'THANE']);
    await expect(s.at.getByRole('listbox').getByRole('option', { selected: true })).toHaveText('THANE');
    await s.at.keyboard.type('ald');
    await expect(offers(s)).toHaveText(['CAPTAIN ALDRIC VON STURM']);
    await s.at.keyboard.press('Escape');
    await expect(offers(s)).toHaveCount(0);
    await expect(box).toHaveValue('THANE');
    await expect.poll(s.lit).toBe('THANE');
    // By the mouse, by the keys, by a number, and a word that is no name is taken back.
    await box.click();
    await offers(s).first().click();
    await expect(box).toHaveValue('CAPTAIN ALDRIC VON STURM');
    await box.press('ArrowDown');
    await box.press('ArrowDown');
    await box.press('Enter');
    await expect(box).toHaveValue('THANE');
    await box.fill('1');
    await box.press('Enter');
    await expect(box).toHaveValue('CAPTAIN ALDRIC VON STURM');
    await s.step('Previous name').click();
    await expect(box).toHaveValue('THANE');
    await box.fill('nobody we know');
    await box.press('Tab');
    await expect(box).toHaveValue('THANE');
    // Typed whole and pressed at once: the press takes it along.
    await box.fill('captain aldric von sturm');
    await s.focus();
    await expect(box).toHaveValue('CAPTAIN ALDRIC VON STURM');
    await expect.poll(s.lit).toBe('CAPTAIN ALDRIC VON STURM');
  };

  const air = page.frameLocator('[data-testid="program-stage"] iframe[title="Initiative Order"]');
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('verb-update')).toBeEnabled();
  await round({
    at: page,
    box: page.getByTestId('cue-field-f3'),
    list: page.getByTestId('cue-field-f2'),
    step: (name) => page.getByTitle(name),
    focus: () => page.getByRole('button', { name: 'Focus row' }).click(),
    update: () => page.getByTestId('verb-update').click(),
    lit: async () => (await air.locator('.results-board-row-on .results-board-row-name').allTextContents()).join('+'),
  });

  const files = await page.evaluate(async () => {
    const { loadShows, updateShowCueChecked } = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { renderControlPanelHtml } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const template = variantById('rs04')!.create({});
    const show = loadShows()[0];
    const shipped = Object.fromEntries(template.fields.filter((f) => ['f2', 'f3'].includes(f.field)).map((f) => [f.field, f.value]));
    updateShowCueChecked(show.id, show.cues![0].id, { values: { ...show.cues![0].values, ...shipped } });
    const zip = await buildShowZipFor(loadShows()[0], 'html-overlay');
    const out: Record<string, string> = { 'panel.html': renderControlPanelHtml(template, null, {}) };
    for (const n of Object.keys(zip.files)) if (!zip.files[n].dir && /\.(html|json)$/.test(n)) out[n.replace(/^[^/]+\//, '')] = await zip.file(n)!.async('string');
    return out;
  });
  const { serve } = relayServe(new Map(Object.entries(files)));
  const ctl = await context.newPage();
  await routeOrigin(ctl, 'http://dungeon-host.local', serve);
  await ctl.goto('http://dungeon-host.local/controller.html', { waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');
  const program = ctl.frameLocator('#stage-pgm iframe');
  const field = ctl.locator('.field', { hasText: 'F3 ·' }).first();
  // Before the Take a number is a place: the box shows who stands there now.
  await expect(field.locator('input')).toHaveValue('CAPTAIN ALDRIC VON STURM');
  await ctl.locator('.flist').getByRole('button', { name: 'Remove row 1', exact: true }).click();
  await expect(field.locator('input')).toHaveValue('ANCIENT CRIMSON OWLBEAR');
  await ctl.reload({ waitUntil: 'load' });
  await ctl.evaluate(() => localStorage.clear());
  await ctl.reload({ waitUntil: 'load' });
  await expect(ctl.locator('#mode')).toContainText('SHOW');
  await expect(field.locator('input')).toHaveValue('CAPTAIN ALDRIC VON STURM');
  await ctl.locator('#v-take').click();
  await expect(ctl.locator('#editor')).toHaveClass(/live/);
  await round({
    at: ctl,
    box: field.locator('input'),
    list: ctl.locator('.flist'),
    step: (name) => field.getByTitle(name),
    focus: () => ctl.getByRole('button', { name: 'Focus row' }).click(),
    update: () => ctl.locator('#v-update').click(),
    lit: async () => (await program.locator('.results-board-row-on .results-board-row-name').allTextContents()).join('+'),
  });
});

test('the exported panel with Live on (#4759): a name half typed reaches nobody', async ({ page, context }) => {
  await bootstrapGraphic(page, { name: 'Initiative Order' });
  const html = await page.evaluate(async () => {
    const { renderControlPanelHtml, renderShowControlPanelHtml } = await __noacgImport('/src/control/controlPanelHtml.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const template = variantById('rs04')!.create({});
    return { one: renderControlPanelHtml(template, null, {}), two: renderShowControlPanelHtml('Night', ['First Order', 'Second Order'].map((name) => ({ template: { ...template, name } }))) };
  });
  const panel = await context.newPage();
  await panel.addInitScript(() => {
    const sent: unknown[] = ((window as unknown as Record<string, unknown>).__sent = []);
    const post = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (m) {
      if ((m as { t: string }).t !== 'hello') sent.push(structuredClone(m));
      return post.call(this, m);
    };
  });
  const origin = 'http://names-panel.local';
  await panel.route(`${origin}/**`, (r) => {
    const body = { [`${origin}/`]: html.one, [`${origin}/two`]: html.two }[r.request().url()];
    return r.fulfill(body ? { contentType: 'text/html', body } : { status: 404, body: '' });
  });
  await panel.goto(`${origin}/`);
  // Who each send names, and how many are on its list.
  const sent = () => panel.evaluate(() => (window as unknown as { __sent: { t: string; event?: string; data?: Record<string, string>; payload?: Record<string, string> }[] }).__sent
    .map((m) => [m.event ?? m.t, (m.data ?? m.payload)?.f3, m.data?.f2.split('\n').length].filter((part) => part !== undefined).join(' ')));
  const field = panel.locator('.field[data-key="f3"]');
  const box = field.locator('input');
  await expect(panel.locator('#live')).toBeChecked();
  await panel.getByRole('button', { name: 'Play' }).click();
  await panel.getByRole('button', { name: 'Focus row' }).click();
  const before = (await sent()).length;
  await box.click();
  await panel.keyboard.type('than');
  await expect(panel.getByRole('listbox').getByRole('option')).toHaveText(['THANE IRONHEART']);
  expect((await sent()).length).toBe(before);
  await box.press('Enter');
  expect((await sent()).slice(before)).toEqual(['update THANE IRONHEART 4']);
  await field.getByTitle('Next name').click();
  await field.getByTitle('Next name').click();
  // A row taken out: its list and the box go out together, once.
  await panel.locator('.flist').getByRole('button', { name: 'Remove row 1', exact: true }).click();
  await expect(box).toHaveValue('CAPTAIN ALDRIC VON STURM');
  await panel.locator('.flist').getByRole('button', { name: 'Remove row 1', exact: true }).click();
  await expect(box).toHaveValue('CAPTAIN ALDRIC VON STURM');
  await field.getByTitle('Next name').click();
  expect((await sent()).slice(before + 1)).toEqual([
    'update SERAPHINA MOONWHISPER 4', 'update CAPTAIN ALDRIC VON STURM 4',
    'update CAPTAIN ALDRIC VON STURM 3', 'update CAPTAIN ALDRIC VON STURM 2', 'update ANCIENT CRIMSON OWLBEAR 2',
  ]);

  // Two graphics on one panel, each with one who left: plus goes on in the list of its own.
  await panel.goto(`${origin}/two`);
  const cards = [0, 1].map((i) => panel.locator('.card').nth(i));
  const name = (i: number) => cards[i].locator('.field[data-key="f3"]');
  for (const [i, presses, row] of [[0, 1, 3], [1, 3, 1]]) {
    await cards[i].getByRole('button', { name: 'Play' }).click();
    for (let n = 0; n < presses; n++) await name(i).getByTitle('Next name').click();
    await cards[i].locator('.flist').getByRole('button', { name: `Remove row ${row}`, exact: true }).click();
  }
  await expect(name(0).locator('input')).toHaveValue('ANCIENT CRIMSON OWLBEAR');
  await name(0).getByTitle('Next name').click();
  await expect(name(0).locator('input')).toHaveValue('THANE IRONHEART');
});
