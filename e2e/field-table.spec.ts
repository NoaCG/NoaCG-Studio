// covers: src/control/{fieldTable,fieldTablePageJs,controlPanelHtml,productionControllerHtml}.ts
// covers: src/components/fields/FieldTable.tsx, src/components/home/CueEditor.tsx
// focus
//
// THE TABLE OF BOXES and its Clear all, on the three operator surfaces. The one promise that must
// hold on air: Clear all sends nothing. What it emptied goes out with Update (or Take), and until
// then neither a letter typed with Live on nor a button of the graphic carries an emptied cell.

import { test, expect } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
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
      { name: 'Results', js: '', html: '', assets: [], fields: [{ field: 'f0', ftype: 'textfield', title: 'Heading', value: 'Tonight' }, ...[1, 2, 3].flatMap(row)] } as never,
      null,
      {},
    );
  });
  // A button of the graphic that adds one to a score, as a machine would declare it.
  const goal = { event: 'goal', label: 'Goal', payload: [], adjust: { s1: 1 } };
  const fresh = { event: 'new', label: 'New game', payload: [], set: { s2: '0' } };
  const withGoal = html.replace('"events":[]', `"events":${JSON.stringify([goal, fresh])}`).replace('"sections":[]', '"sections":[["Actions",[{"event":"goal","label":"Goal"},{"event":"new","label":"New game"}]]]');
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
  await panel.getByTestId('field-table-clear').click();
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
  await panel.getByTestId('field-table-undo').click();
  await expect(second).toHaveValue('Team 2');
  await expect(first).toHaveValue('Ann');
  expect(await sent()).toHaveLength(1);

  // Two clears are one: the button still counts from air (6), and Undo gives everything back but
  // what was written in since, a nought set by a button too.
  await panel.getByTestId('field-table-clear').click();
  await first.fill('x');
  await panel.getByTestId('field-table-clear').click();
  await panel.getByRole('button', { name: '⚡ New game' }).click();
  await panel.getByRole('button', { name: '⚡ Goal' }).click();
  expect((await sent()).slice(1)).toEqual([
    { t: 'event', event: 'new', payload: { s2: '0' } },
    { t: 'event', event: 'goal', payload: { s1: '7' } },
  ]);
  await panel.getByTestId('field-table-undo').click();
  await expect(second).toHaveValue('Team 2');
  await expect(panel.getByLabel('Match 2, home: score')).toHaveValue('0');
  await expect(panel.getByLabel('Match 1, home: score')).toHaveValue('7');

  // Update is what puts an emptied table on air, whole, and Live goes on after it.
  await panel.getByTestId('field-table-clear').click();
  await panel.getByRole('button', { name: '✎ Update' }).click();
  expect((await sent()).map((m) => m.t)).toEqual(['event', 'event', 'event', 'update']);
  expect((await sent())[3].data).toMatchObject({ f0: 'Final', n1: '', n2: '', s1: '0', c1: 'red' });
  await second.fill('Bo');
  expect((await sent()).at(-1)!.data).toMatchObject({ n2: 'Bo' });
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

test('the exported controller: Clear all stages, another page’s send does not refill it, and Update airs it', async ({ page, context }) => {
  await bootstrapGraphic(page, { category: 'Lower thirds', name: 'Hairline' });
  const files = await page.evaluate(async () => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const { buildShowZipFor } = await __noacgImport('/src/export/showExport.ts');
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const show = shows.createShowNamed('Weather');
    shows.addGraphicToShow(show.id, { ...variantById('ig37')!.create({}), name: 'Forecast' });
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
  await ctl.getByTestId('field-table-clear').click();
  await expect(name).toHaveValue('');
  await ctl.waitForTimeout(1000); // a poll or two of the log, which still holds the old values
  await expect(name).toHaveValue('');
  expect(program()).toBe(before);
  await ctl.getByTestId('field-table-undo').click();
  await expect(name).toHaveValue('TUE');
  await ctl.getByTestId('field-table-clear').click();
  await ctl.locator('#v-update').click();
  await expect.poll(() => (rows.filter((r) => r.stream === 'program').at(-1)!.msg as { data?: Record<string, string> }).data).toMatchObject({ f0: '3-DAY FORECAST', f1: '' });
});
