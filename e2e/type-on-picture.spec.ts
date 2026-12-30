// covers: src/components/home/{PictureEditor,PictureSlot,CueEditor,ViewSettingsDialog}.tsx, src/components/fields/{useListRows.ts,typingFocus.ts,ListTable.tsx}
// covers: src/preview/valuePlaces.ts, src/model/pictureChoice.ts, src/control/{listTable,listOrder}.ts
//
// TYPING ON THE PICTURE of the graphic in the cue editor: the failure cases of docs/work-specs/type-on-graphic/spec.md. What must hold on air: a letter typed
// there is a draft like one typed in the boxes below, and it is never a key of the operator's.

import { test, expect, type Locator, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { installDoor } from './_door';

test.beforeEach(({ context }) => installDoor(context));

interface Change {
  /** Fields to change, by key. */
  fields?: Record<string, { title?: string; value?: string }>;
  html?: [from: string, to: string];
  /** Runs after the graphic's own script, in every copy of it. */
  js?: string;
}

/** A graphic on air in a production, with its cue open and typed on its picture. */
async function onAir(page: Page, name: string, change: Change = {}, open = true) {
  await bootstrapGraphic(page, { name });
  await page.evaluate(async ({ fields = {}, html, js = '' }) => {
    const { useTemplateStore } = await __noacgImport('/src/store/templateStore.ts');
    const { template } = useTemplateStore.getState();
    const next = { ...template, js: `${template.js}\n${js}`, fields: template.fields.map((f) => ({ ...f, ...fields[f.field] })), html: html ? template.html.replace(html[0], html[1]) : template.html };
    if (html && next.html === template.html) throw new Error('the graphic has no place for the change');
    useTemplateStore.setState({ template: next });
  }, change);
  await openProductionWithCurrent(page, 'Picture Night');
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await page.getByTestId('verb-take').click();
  if (open && (await toggle(page).getAttribute('aria-pressed')) === 'false') await toggle(page).click();
  const picture = page.getByTestId('picture-editor');
  return {
    air: page.frameLocator(`[data-testid="program-stage"] iframe[title="${name}"]`).locator('body'),
    picture,
    on: (cell: string) => picture.getByLabel(`${cell}, on the picture`, { exact: true }),
    below: (cell: string) => page.locator('.pd-fields').getByLabel(cell, { exact: true }),
  };
}

const RULE = JSON.stringify({ by: [{ column: 'Points', top: 'high' }], count: { Points: { Won: 3 } } });
const STANDINGS: Change = {
  fields: { f2: { title: 'Rows (team | won | lost | goals | points)', value: 'Timber | 4 | 1 | 14 | 12\nCopper | 3 | 2 | 6 | 9\nHarbour | 2 | 3 | 5 | 6' } },
  html: ['id="f2"', `id="f2" data-order='${RULE}'`],
};
/** Draws two values in one element, in the place of the graphic's own. */
const drawnAs = (text: string) => `(function () { var own = update; update = window.update = function (data) { own(data); var v = typeof data === 'string' ? JSON.parse(data) : data;
  var e = document.getElementById('own') || document.body.appendChild(document.createElement('div')); e.id = 'own'; e.style.cssText = 'position:fixed;left:200px;top:800px;font:80px sans-serif;color:#fff;background:#222';
  document.getElementById('f0').style.display = document.getElementById('f1').style.display = 'none'; ${text} }; }());`;

/** An edit of the production that this page did not make by hand. */
const change = (page: Page, what: 'second cue' | 'source', graphic = 'House Standings', values?: Record<string, string>) =>
  page.evaluate(async ({ what, graphic, values }) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const show = shows.loadShows().find((one) => location.hash.includes(one.id))!;
    const drawn = () => new Promise((done) => setTimeout(done)); // the page answers the write first
    if (what === 'source') {
      shows.setFieldBinding(show.id, graphic, 'f0', 'match.title');
      return void (await drawn());
    }
    const first = show.cues![0];
    if (!('sourceId' in first)) throw new Error('no graphic to add a cue of');
    shows.addShowCue(show.id, first.sourceId!, { label: 'Second', values });
    await drawn();
  }, { what, graphic, values });
/** A press that moves no focus, as when the page does the same by itself. */
const pressed = (target: Locator) => target.evaluate((one) => (one as HTMLElement).click());

const keepsFocus = async (box: Locator, text: string) => {
  for (const letter of text) {
    await box.page().keyboard.type(letter);
    await box.page().waitForTimeout(60); // the graphic answers between two letters
    await expect(box).toBeFocused();
  }
};

test('a value is typed on the picture, counted and ordered as in the table, and airs with Update', async ({ page }) => {
  const { air, picture, on, below } = await onAir(page, 'House Standings', STANDINGS);
  await on('Won, row 3').click();
  await on('Won, row 3').fill('5');
  await expect(on('Points, row 3')).toHaveValue('15');
  await expect(on('Team, row 3')).toHaveValue('Harbour'); // still while it is typed
  await expect(picture.getByRole('status')).toHaveText('Harbour goes to row 1');
  await expect(below('Team, row 1')).toHaveValue('Harbour');
  // The box pressed next is Timber's, and stays Timber's as the rows move under it.
  await on('Won, row 1').click();
  await expect(on('Team, row 1')).toHaveValue('Harbour');
  await expect(on('Won, row 2')).toBeFocused();
  await on('Title').fill('GROUP B');
  await page.waitForTimeout(1000); // the draft is saved by now, and air has not moved
  await expect(air).not.toContainText('GROUP B');
  await expect(air).toContainText(/Timber[\s\S]*Harbour/);

  await page.keyboard.press('Control+Enter');
  await expect(air).toContainText('GROUP B');
  await expect(air).toContainText(/Harbour[\s\S]*Timber/);
});

test('on a large screen the picture is no wider than the monitors, and one press closes it until another opens it', async ({ page }) => {
  const { air, below, picture, on } = await onAir(page, 'House Standings', STANDINGS);
  await expect(on('Won, row 3')).toBeVisible();
  const wide = async (one: Locator) => (await one.boundingBox())!.width;
  for (const [width, height] of [[1920, 950], [1920, 1080], [2560, 1300]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => (await wide(picture)) - (await wide(page.getByTestId('program-stage')))).toBeLessThanOrEqual(1);
  }

  await on('Title').fill('GROUP B');
  await toggle(page).click();
  await expect(picture).toHaveCount(0);
  await expect(below('F0 · Title')).toHaveValue('GROUP B');
  await page.getByTestId('verb-update').click();
  await expect(air).toContainText('GROUP B');

  await page.reload();
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await expect(below('F0 · Title')).toBeVisible();
  await page.waitForTimeout(900); // past the half second that a cue is open before its picture loads
  await expect(picture).toHaveCount(0);
  await toggle(page).click();
  await expect(on('Title')).toHaveValue('GROUP B');
});

test('until it is asked for, the cue editor has its boxes alone and loads nothing of the picture', async ({ page }) => {
  const loaded: string[] = [];
  page.on('request', (request) => void (request.url().includes('PictureEditor') && loaded.push(request.url())));
  const { below, picture } = await onAir(page, 'House Standings', STANDINGS, false);
  await expect(below('Team, row 1')).toBeVisible();
  await page.waitForTimeout(900);
  await expect(picture).toHaveCount(0);
  expect(loaded).toEqual([]);
  await toggle(page).click();
  await expect(picture).toBeVisible();
  expect(loaded).not.toEqual([]);
});

test('a box keeps the focus while its value is emptied and typed anew, so no letter is a verb', async ({ page }) => {
  // The graphic hides a line that has no text.
  const ticket = await onAir(page, 'Ticket');
  const role = ticket.picture.locator('input').nth(1);
  await role.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(400);
  await expect(role).toBeFocused();
  await keepsFocus(role, 'Dr R 0 U ');
  await expect(role).toHaveValue('Dr R 0 U ');
  await expect(page.getByTestId('verb-take')).toContainText(/off/i); // still on air
  await role.fill('');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await expect(role).toBeVisible(); // and it can be filled in again later

  // The table drops a row without a name.
  const table = await onAir(page, 'House Standings', STANDINGS);
  const team = table.on('Team, row 2');
  await team.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(400);
  await keepsFocus(team, 'New Bay');
  await expect(table.below('Team, row 2')).toHaveValue('New Bay');

  // The number counts up to what is typed.
  const stat = await onAir(page, 'Big Stat');
  const number = stat.picture.locator('input').first();
  await number.click();
  await page.keyboard.press('Control+a');
  await keepsFocus(number, '1000 ');
});

test('two equal values in one element are each their own', async ({ page }) => {
  const { on, below, picture } = await onAir(page, 'Hairline', { fields: { f0: { title: 'Home', value: '2' }, f1: { title: 'Away', value: '2' } }, js: drawnAs("e.textContent = v.f1 + ' - ' + v.f0;") });
  await expect(picture.locator('input')).toHaveCount(2);
  const [home, away] = [await on('Home').boundingBox(), await on('Away').boundingBox()];
  expect(away!.x).toBeLessThan(home!.x);
  await on('Away').fill('3');
  await expect(below('F1 · Away')).toHaveValue('3');
  await expect(below('F0 · Home')).toHaveValue('2');
});

test('a graphic that orders its rows itself has no box over another row’s value', async ({ page }) => {
  const order = "(function () { var own = update; update = window.update = function (data) { var v = JSON.parse(data); v.f2 = v.f2.replace(/^(Copper.*)\\n(Harbour.*)/m, '$2\\n$1'); own(JSON.stringify(v)); }; }());";
  const { picture } = await onAir(page, 'House Standings', { ...STANDINGS, js: order });
  await expect(picture.getByLabel('Title, on the picture', { exact: true })).toBeVisible();
  await page.waitForTimeout(2000);
  const inside = page.frameLocator('[data-testid="picture-editor"] iframe');
  await expect(picture.getByLabel(/^Team, row/)).toHaveCount(1); // Timber alone stands in its place
  for (const box of await picture.getByLabel(/^Team, row/).all()) {
    const [over, drawn] = [await box.boundingBox(), await inside.getByText(await box.inputValue(), { exact: true }).last().boundingBox()];
    expect(Math.abs(over!.y + over!.height / 2 - (drawn!.y + drawn!.height / 2))).toBeLessThan(6);
  }
});

test('a name that is part of another row’s is not taken for it', async ({ page }) => {
  const order = "(function () { var own = update; update = window.update = function (data) { var v = JSON.parse(data); v.f2 = v.f2.split('\\n').sort().join('\\n'); own(JSON.stringify(v)); }; }());";
  const { on, picture } = await onAir(page, 'House Standings', { fields: { f2: { ...STANDINGS.fields!.f2, value: 'York | 4 | 1 | 14 | 12\nNew York | 3 | 2 | 6 | 9' } }, js: order });
  await expect(on('Title')).toBeVisible();
  await page.waitForTimeout(2000);
  await expect(picture.getByLabel(/, row/)).toHaveCount(0);
});

test('two numbers that read as one are not a search word left there', async ({ page }) => {
  // "1" beside "1:00" reads as an 11, the first number looked for, and the score is not drawn.
  const { picture, on } = await onAir(page, 'House Standings', { ...STANDINGS, js: drawnAs("e.innerHTML = '<b>1</b><b>1:00</b>'; document.getElementById('f0').style.display = '';") });
  await expect(on('Title')).toBeVisible();
  await expect(picture.locator('iframe')).toBeVisible();
});

test('a number that the graphic always draws takes no box from a value', async ({ page }) => {
  // The first number looked for is 11. One graphic draws a small 11 beside the value, one a large.
  for (const size of [20, 200]) {
    const { on, picture } = await onAir(page, 'Hairline', { fields: { f0: { title: 'Score', value: '40' } }, js: drawnAs(`e.textContent = v.f0; var s = document.getElementById('still') || document.body.appendChild(document.createElement('div')); s.id = 'still'; s.textContent = '11'; s.style.cssText = 'position:fixed;left:900px;top:200px;color:#fff;font:${size}px sans-serif';`) });
    await expect(on('Score')).toBeVisible();
    const box = (await on('Score').boundingBox())!;
    const place = (await picture.boundingBox())!;
    expect(box.x + box.width / 2).toBeLessThan(place.x + place.width / 2);
  }
});

test('a value that is a number the picture looks with has its box', async ({ page }) => {
  const { on } = await onAir(page, 'House Standings', { ...STANDINGS, fields: { f2: { ...STANDINGS.fields!.f2, value: 'Timber | 11 | 12 | 13 | 14\nCopper | 3 | 2 | 6 | 9' } } });
  await expect(on('Won, row 1')).toHaveValue('11');
  for (const column of ['Lost', 'Goals', 'Points']) await expect(on(`${column}, row 1`)).toBeVisible();
});

test('a number in a drawing’s own style is not a value drawn there', async ({ page }) => {
  // The first search word for a number is 11, and the style of an imported drawing says "11px".
  const { on } = await onAir(page, 'Hairline', {
    fields: { f0: { title: 'Score', value: '40' } },
    js: drawnAs(`document.getElementById('art') || document.body.insertAdjacentHTML('beforeend', '<svg id="art" style="position:fixed;left:300px;top:200px" width="1200" height="500"><style>.a{font-size:11px} .b{font-size:40px}</style><rect class="a" width="1200" height="500" fill="#345"/></svg>'); e.textContent = v.f0;`),
  });
  await expect(on('Score')).toBeVisible();
  const box = (await on('Score').boundingBox())!;
  const picture = (await page.getByTestId('picture-editor').boundingBox())!;
  expect(box.width).toBeLessThan(picture.width / 4);
});

test('an empty row has no box over the row drawn in its place', async ({ page }) => {
  const { on, picture, below } = await onAir(page, 'House Standings', { ...STANDINGS, fields: { f2: { ...STANDINGS.fields!.f2, value: 'Timber | 4 | 1 | 14 | 12\n | | | | \nHarbour | 2 | 3 | 5 | 6' } } });
  await expect(on('Title')).toBeVisible();
  await expect(below('Team, row 3')).toHaveValue('Harbour');
  await page.waitForTimeout(2000);
  await expect(picture.getByLabel(/, row 2,/)).toHaveCount(0);
});

test('what sets a clock or comes from a source is not typed on the picture', async ({ page }) => {
  const { on } = await onAir(page, 'House Standings', { ...STANDINGS, js: "function clockFieldSignature() {\n  return clockFieldText('f1');\n}" });
  await expect(on('Title')).toBeVisible();
  await expect(on('Subtitle')).toHaveCount(0);
  await on('Title').click();
  await change(page, 'source');
  await expect(on('Title')).toHaveCount(0);
  await expect(page.locator('.typing-gone')).toBeFocused();
});

test('a number without a digit is sent as empty, never the sign alone', async ({ page }) => {
  const { air, picture } = await onAir(page, 'House Scorebug', { fields: { f1: { value: '7' } } });
  const score = picture.locator('input[type="number"]').first();
  await score.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('-');
  await page.keyboard.press('Control+Enter');
  await page.waitForTimeout(600);
  expect(await air.innerText()).not.toMatch(/(^|\s)-(\s|$)/);
  await expect(score).toBeFocused();
  await page.keyboard.type('45');
  await expect(score).toHaveValue('-45');
});

test('Clear all is taken back also after a letter on the picture', async ({ page }) => {
  // The board hides itself without teams, and its picture then goes with it; here it stays.
  const stays = "document.head.insertAdjacentHTML('beforeend', '<style>.results-board .results-board-box { visibility: visible !important; opacity: 1 !important; display: block !important; }</style>');";
  const { on, below } = await onAir(page, 'House Standings', { ...STANDINGS, js: stays });
  await expect(on('Title')).toBeVisible();
  await page.getByTestId('field-table-clear').first().click();
  await expect(below('Team, row 1')).toHaveValue('');
  await on('Title').fill('GROUP C');
  await below('Won, row 1').fill('8');
  await page.getByTestId('field-table-undo').click();
  await expect(below('Team, row 2')).toHaveValue('Copper');
});

test('a cue taken off air keeps its box, and Ctrl+Enter then sends nothing', async ({ page }) => {
  const { air, on } = await onAir(page, 'House Standings', STANDINGS);
  const take = page.getByTestId('verb-take');
  await on('Title').click();
  await pressed(page.getByTestId('verb-out'));
  await expect(take).not.toContainText(/off/i);
  await keepsFocus(on('Title'), ' r0');
  await page.keyboard.press('Control+Enter');
  await page.waitForTimeout(600);
  await expect(take).not.toContainText(/off/i);
  await expect(air).not.toContainText('r0');
});

test('a box that goes away while it is typed in leaves no key to the verbs', async ({ page }) => {
  const { on, picture } = await onAir(page, 'House Standings', STANDINGS);
  const gone = page.locator('.typing-gone');
  const take = page.getByTestId('verb-take');
  const cues = page.getByTestId('cue-list').locator('.pd-cue');
  await change(page, 'second cue');
  await expect(cues).toHaveCount(2);
  await on('Title').click();
  await pressed(cues.nth(1).locator('.pd-cue-label')); // the editor turns to another cue
  await expect(gone).toBeFocused();
  await page.keyboard.type(' r0');
  await pressed(cues.first().locator('.pd-cue-label'));
  await expect(take).toContainText(/off/i);

  // Another window in front takes the focus for a while, and gives it back.
  const away = (is: boolean) => page.evaluate((is) => void (document.hasFocus = () => !is), is);
  await away(true);
  await gone.evaluate((one) => (one as HTMLElement).blur());
  await expect(gone).toHaveCount(1);
  await gone.evaluate((one) => (one as HTMLElement).focus());
  await away(false);
  await page.keyboard.press('Escape');
  await expect(gone).toHaveCount(0);

  // The editor closes to edits, as when another page takes the show over.
  await on('Title').click();
  await page.getByTestId('cue-editor').evaluate((editor) => void ((editor as HTMLElement).inert = true));
  await expect(gone).toBeFocused();
  await page.getByTestId('cue-editor').evaluate((editor) => void ((editor as HTMLElement).inert = false));
  await page.keyboard.press('Escape');

  await on('Title').click();
  await pressed(page.getByTestId('cue-fields-fold'));
  await expect(picture).toHaveCount(0);
  await expect(gone).toBeFocused();
});

test('another page’s change takes the box along with its row, or stops it', async ({ page }) => {
  const { on, below } = await onAir(page, 'House Standings', STANDINGS);
  await on('Lost, row 2').click();
  const other = await page.context().newPage();
  await other.goto(page.url());
  const theirs = other.locator('.pd-fields');
  await theirs.getByLabel('Won, row 3', { exact: true }).fill('9');
  await theirs.getByLabel('Won, row 1', { exact: true }).click(); // Harbour goes first, Copper to row 3
  await expect(below('Team, row 1')).toHaveValue('Harbour');
  await expect(on('Lost, row 3')).toBeFocused();
  await theirs.getByLabel('Team, row 3', { exact: true }).fill('Renamed');
  await expect(below('Team, row 3')).toHaveValue('Renamed');
  await page.bringToFront();
  await page.keyboard.type('7 ');
  await expect(below('Lost, row 3')).toHaveValue('2');
  await expect(page.getByTestId('verb-take')).toContainText(/off/i);
});

for (const where of ['picture', 'table'] as const) {
  test(`a box stopped by another page stays stopped: the ${where}`, async ({ page }) => {
    const all = await onAir(page, 'House Standings', STANDINGS, where === 'picture');
    const cell = where === 'picture' ? all.on : all.below;
    await cell('Lost, row 2').click();
    const other = await page.context().newPage();
    await other.goto(page.url());
    const theirs = other.locator('.pd-fields');
    await theirs.getByLabel('Remove row 2', { exact: true }).click(); // Copper's, which was typed in
    await expect(all.below('Team, row 2')).toHaveValue('Harbour');
    await page.bringToFront();
    const typedIn = page.locator('input:focus');
    await expect(typedIn).toHaveJSProperty('readOnly', true);
    // The window goes behind another and comes back: still stopped.
    await page.evaluate(() => void (document.hasFocus = () => false));
    await typedIn.evaluate((one) => {
      (one as HTMLElement).blur();
      (one as HTMLElement).focus();
    });
    await page.evaluate(() => void (document.hasFocus = () => true));
    await expect(typedIn).toHaveJSProperty('readOnly', true);
    // Harbour goes first; the box does not go along with it.
    await theirs.getByLabel('Won, row 2', { exact: true }).fill('9');
    await theirs.getByLabel('Won, row 1', { exact: true }).click();
    await expect(all.below('Team, row 1')).toHaveValue('Harbour');
    await page.bringToFront();
    await page.keyboard.type('7 ');
    await typedIn.evaluate((one) => {
      const data = new DataTransfer();
      data.setData('text/plain', '88\t99');
      one.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(typedIn).toHaveJSProperty('readOnly', true);
    await expect(all.below('Lost, row 1')).toHaveValue('3');
    await expect(all.below('Lost, row 2')).toHaveValue('1');
    await expect(all.below('Goals, row 1')).toHaveValue('5');
    await expect(all.below('Goals, row 2')).toHaveValue('14');
    await expect(page.getByTestId('verb-take')).toContainText(/off/i);
    // A press on it is its operator's own.
    await typedIn.click();
    await expect(typedIn).toHaveJSProperty('readOnly', false);
  });
}

test('a box whose row goes where the graphic draws none is stopped', async ({ page }) => {
  const two = "(function () { var own = update; update = window.update = function (data) { var v = JSON.parse(data); v.f2 = v.f2.split('\\n').slice(0, 2).join('\\n'); own(JSON.stringify(v)); }; }());";
  const { on, below } = await onAir(page, 'House Standings', { ...STANDINGS, js: two });
  await on('Lost, row 2').click();
  const other = await page.context().newPage();
  await other.goto(page.url());
  const theirs = other.locator('.pd-fields');
  await theirs.getByLabel('Won, row 3', { exact: true }).fill('9');
  await theirs.getByLabel('Won, row 1', { exact: true }).click();
  await expect(below('Team, row 3')).toHaveValue('Copper');
  await page.bringToFront();
  await page.keyboard.type('7 ');
  await expect(page.locator('input:focus')).toHaveJSProperty('readOnly', true);
  await expect(below('Lost, row 2')).toHaveValue('1');
  await expect(below('Lost, row 3')).toHaveValue('2');
});

test('a graphic that keeps a search word is not shown, and one that fails leaves the boxes', async ({ page }) => {
  const kept = await onAir(page, 'Hairline', { js: drawnAs("e.textContent += ' ' + v.f0;") });
  await page.waitForTimeout(2000);
  await expect(kept.picture.locator('iframe')).toBeHidden();
  await expect(kept.picture.locator('input')).toHaveCount(0); // no box to type in that would go
  await expect(place(page)).toHaveText(/^Nothing on the graphic/);
  await kept.below('F0 · Name').fill('Ann');
  await expect(kept.below('F0 · Name')).toHaveValue('Ann');

  const failing = await onAir(page, 'Hairline', { js: "update = window.update = function () { throw new Error('no'); };" });
  await failing.below('F0 · Name').fill('Bo');
  await expect(failing.below('F0 · Name')).toHaveValue('Bo');
});

test('without the picture’s own file the cue editor works as before', async ({ page }) => {
  await page.route(/PictureEditor/, (route) => route.abort());
  const { below, picture } = await onAir(page, 'House Standings', STANDINGS);
  await below('Won, row 3').fill('5');
  await expect(below('Points, row 3')).toHaveValue('15');
  await expect(picture).toHaveCount(0);
  await expect(page.getByTestId('panel-fault-editor')).toHaveCount(0);
});

const offered = async (page: Page, on: boolean) => {
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-view').click();
  await page.getByTestId('view-settings').getByRole('checkbox', { name: 'Edit on the graphic' }).setChecked(on);
  await page.getByTestId('view-settings-close').click();
};
const place = (page: Page) => page.locator('.pic-editor');
const toggle = (page: Page) => page.getByTestId('picture-toggle');

test('a graphic opens on its picture by a press alone, is remembered, and View settings takes the button away', async ({ page, context }) => {
  const { picture, air, below } = await onAir(page, 'House Standings', STANDINGS, false);
  await expect(toggle(page)).toHaveText('Edit on the graphic');
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
  await page.waitForTimeout(900); // a table opens nothing by itself
  await expect(place(page)).toHaveCount(0);

  // The button keeps the focus and takes no key: Space is Out, then Take, and the picture stays.
  await toggle(page).click();
  await expect(picture).toBeVisible();
  await expect(toggle(page)).toBeFocused();
  await expect(page.getByTestId('verb-out')).toBeEnabled();
  await page.keyboard.press(' ');
  await expect(page.getByTestId('verb-out')).toBeDisabled();
  await page.keyboard.press(' ');
  await expect(page.getByTestId('verb-out')).toBeEnabled();
  await expect(air).toContainText(await below('F0 · Title').inputValue());
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');

  // Another cue of it, a reload and a new tab open it so.
  await change(page, 'second cue');
  const opened = async (on: Page) => {
    await on.getByTestId('cue-list').locator('.pd-cue').nth(1).locator('.pd-cue-label').click();
    await expect(on.getByTestId('picture-editor')).toBeVisible();
  };
  await opened(page);
  await page.reload();
  await opened(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await opened(other);
  await other.close();

  // The dialog keeps the operator's keys from the verbs: Space there switches, and airs nothing.
  await page.getByTestId('verb-take').click();
  await expect(page.getByTestId('verb-out')).toBeEnabled();
  await page.getByTestId('production-setup').click();
  await page.getByTestId('setup-view').click();
  const offer = page.getByTestId('view-settings').getByRole('checkbox', { name: 'Edit on the graphic' });
  await expect(offer).toBeFocused();
  await expect(offer).toBeChecked();
  await page.keyboard.press(' ');
  await expect(offer).not.toBeChecked();
  await expect(page.getByTestId('verb-out')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(place(page)).toHaveCount(0);
  await expect(toggle(page)).toHaveCount(0);

  await offered(page, true);
  await expect(picture).toBeVisible();
  await toggle(page).click();
  await expect(place(page)).toHaveCount(0);
});

/** Every field of the graphic follows the source, or none does. */
const followed = (page: Page, all: boolean) => page.evaluate(async (all) => {
  const shows = await __noacgImport('/src/model/shows.ts');
  const show = shows.loadShows().find((one) => location.hash.includes(one.id))!;
  const [graphic] = show.graphics;
  for (const { field } of graphic.template.fields) shows.setFieldBinding(show.id, graphic.name, field, all ? `match.${field}` : null);
}, all);

test('a field that gets a source leaves the picture, and the last one leaves its place as it is', async ({ page }) => {
  const { on, below } = await onAir(page, 'Hairline', {}, false);
  // A box below has the focus, so the place stands at the size of the whole canvas.
  await toggle(page).click();
  await below('F0 · Name').focus();
  await expect(on('Name')).toBeVisible();
  const height = async () => (await place(page).boundingBox())!.height;
  const before = await height();
  await change(page, 'source', 'Hairline');
  await expect(on('Name')).toHaveCount(0);
  await expect(page.getByTestId('picture-editor')).toBeVisible();
  await followed(page, true);
  await expect(place(page)).toHaveText('Nothing on the graphic to type on here. Use the boxes below.');
  expect(await height()).toBe(before);
  await expect(toggle(page)).toBeVisible();
  await followed(page, false);
  await expect(on('Name')).toBeVisible();
  expect(await height()).toBe(before);
});

test('a cue left within half a second loads nothing, and the picture keeps its height', async ({ page }) => {
  const { picture, on } = await onAir(page, 'House Standings', STANDINGS);
  await expect(on('Title')).toBeVisible();
  await expect(picture.locator('iframe')).toBeVisible();
  const height = async () => (await place(page).boundingBox())!.height;
  const before = await height();

  await change(page, 'second cue');
  const cues = page.getByTestId('cue-list').locator('.pd-cue');
  await page.evaluate(() => {
    const seen = (window as unknown as { copies: number }) ;
    seen.copies = 0;
    new MutationObserver((all) => all.forEach((one) => one.addedNodes.forEach((node) => {
      if (node instanceof Element && (node.matches('.pic-editor iframe') || node.querySelector('.pic-editor iframe'))) seen.copies += 1;
    }))).observe(document.body, { childList: true, subtree: true });
  });
  await expect(cues).toHaveCount(2);
  await cues.locator('.pd-cue-label').evaluateAll(async (rows) => {
    for (const row of [1, 0, 1, 0, 1]) {
      (rows[row] as HTMLElement).click();
      await new Promise((done) => setTimeout(done, 60));
    }
  });
  // The place is there at the height it had, before anything is loaded in it.
  expect(await height()).toBeCloseTo(before, 0);
  await expect(picture).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { copies: number }).copies)).toBe(1);
  expect(await height()).toBeCloseTo(before, 0);
});

test('the place is as large as the graphic, and a longer text is seen whole once its box is left', async ({ page }) => {
  const { on, below, picture } = await onAir(page, 'Hairline', { fields: { f0: { title: 'Score', value: '40' } }, js: drawnAs("e.style.whiteSpace = 'nowrap'; e.textContent = v.f0; for (var c of document.body.children) if (c !== e) c.style.visibility = 'hidden';") });
  await expect(on('Score')).toBeVisible();
  const size = async () => (await picture.boundingBox())!;
  const drawn = async () => (await picture.locator('iframe').contentFrame().locator('#own').boundingBox())!;
  const before = await size();
  expect(before.height).toBeLessThan(100);
  expect((await drawn()).height).toBeGreaterThan(before.height * 0.5);

  await on('Score').fill('A name that is far longer');
  await page.waitForTimeout(1600); // past the last look at what is drawn
  expect((await drawn()).width).toBeGreaterThan(before.width); // it stands still while it is typed on
  await below('F0 · Score').focus();
  await expect.poll(async () => (await drawn()).width).toBeLessThan(before.width);
  expect((await drawn()).x).toBeGreaterThanOrEqual(before.x);
  expect(await size()).toMatchObject({ width: before.width, height: before.height });

  // Opened again it has the size it first had, also the second time, and shows the text whole.
  await change(page, 'second cue', '', { f0: 'Ann' });
  const cues = page.getByTestId('cue-list').locator('.pd-cue-label');
  for (let time = 0; time < 2; time += 1) {
    await cues.nth(1).click();
    await expect(on('Score')).toHaveValue('Ann');
    await cues.nth(0).click();
    await expect(on('Score')).toHaveValue('A name that is far longer');
    await expect(on('Score')).toBeVisible();
    expect(await size()).toMatchObject({ width: before.width, height: before.height });
  }
  await expect.poll(async () => (await drawn()).width).toBeLessThan(before.width);
});

test('a cue whose values are not drawn says so in the same place, also after one that has', async ({ page }) => {
  const { on } = await onAir(page, 'Hairline', { js: drawnAs("e.textContent = v.f0; document.body.style.visibility = v.f1 === 'off' ? 'hidden' : '';") });
  await expect(on('Name')).toBeVisible();
  await change(page, 'second cue', '', { f0: 'Ann', f1: 'off' });
  const cues = page.getByTestId('cue-list').locator('.pd-cue-label');
  const height = async () => (await place(page).boundingBox())!.height;
  const before = await height();
  for (let time = 0; time < 2; time += 1) {
    await cues.nth(1).click();
    if (time) await expect(place(page)).toHaveText(/^Nothing on the graphic/, { timeout: 300 }); // known from the start now
    await expect(place(page)).toHaveText(/^Nothing on the graphic/);
    if (time) expect(await height()).toBeLessThan(before);
    else expect(await height()).toBeCloseTo(before, 0); // nothing moves under a press
    await expect(on('Name')).toHaveCount(0);
    if (time) await page.locator('.pd-fields').getByLabel(/^F1 · /).fill('Guest');
    await cues.nth(0).click();
    await expect(on('Name')).toBeVisible();
  }
  // Its values are drawn again, so the next time it has one.
  await cues.nth(1).click();
  await expect(on('Name')).toHaveValue('Ann');
  await expect(on('Name')).toBeVisible();
});

/** The copy goes deaf to the page's questions once a value says so. */
const deaf = `window.addEventListener('message', function (ev) { if (window.deaf && ev.data && ev.data.type === 'noacg-value-places') ev.stopImmediatePropagation(); }, true);
  (function () { var own = update; update = window.update = function (data) { own(data); if (String(typeof data === 'string' ? data : JSON.stringify(data)).indexOf('Deaf') >= 0) window.deaf = true; }; }());`;

test('a picture that does not answer goes, and the letters typed on it are in the draft', async ({ page }) => {
  const { air, picture, on, below } = await onAir(page, 'Hairline', { js: deaf });
  await on('Name').click();
  await on('Name').fill('Deaf');
  await expect(picture.locator('iframe')).toHaveCount(0, { timeout: 12_000 });
  await expect(picture.getByRole('status')).toHaveText('The picture is not answering. Change the values below.');
  await keepsFocus(on('Name'), ' Ann');
  await expect(below('F0 · Name')).toHaveValue('Deaf Ann');
  // Its place stands, so the press below reaches its box.
  const height = (await place(page).boundingBox())!.height;
  await below('F0 · Name').click();
  await expect(below('F0 · Name')).toBeFocused();
  await expect(on('Name')).toHaveCount(0);
  expect((await place(page).boundingBox())!.height).toBe(height);
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false'); // the next press tries again
  await followed(page, true);
  await expect(below('F0 · Name')).not.toBeEditable();
  await followed(page, false);
  await expect(below('F0 · Name')).toBeEditable();
  await page.waitForTimeout(900);
  await expect(place(page).locator('iframe')).toHaveCount(0); // nothing but a press starts it anew
  await below('F0 · Name').fill('Deaf Ann');
  await page.getByTestId('verb-update').click();
  await expect(air).toContainText('Deaf Ann');

  await change(page, 'second cue');
  await page.getByTestId('cue-list').locator('.pd-cue').nth(1).locator('.pd-cue-label').click();
  await expect(place(page)).toHaveCount(0);
  await toggle(page).click();
  await expect(on('Name')).toBeVisible();
});

test('folding the fields starts no picture that has stopped', async ({ page }) => {
  const { picture } = await onAir(page, 'House Scorebug', { js: deaf });
  await picture.locator('input').first().fill('Deaf');
  await expect(picture.locator('iframe')).toHaveCount(0, { timeout: 12_000 });
  const fold = page.getByTestId('cue-fields-fold');
  await fold.click();
  await expect(place(page)).toHaveCount(0);
  await fold.click();
  await expect(place(page)).toHaveText('The picture is not answering. Change the values below.');
  await page.waitForTimeout(900);
  await expect(place(page).locator('iframe')).toHaveCount(0);
  await toggle(page).click(); // the button does
  await expect(place(page).locator('iframe')).toHaveCount(1);
});

test('the button moves no box when a value is typed on air, and a wide graphic stays on a phone’s page', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const { below } = await onAir(page, 'House Scorebug', {}, false);
  const top = async () => (await page.locator('.pd-fields').boundingBox())!.y;
  const before = await top();
  await below('F0 · Team A').fill('ZZ');
  await expect(page.getByTestId('cue-unsent')).toContainText('1 change');
  expect(await top()).toBe(before);

  await page.setViewportSize({ width: 390, height: 844 });
  await toggle(page).click();
  await expect(page.getByTestId('picture-editor').locator('input').first()).toBeVisible();
  const fields = (await page.locator('.pd-fields').boundingBox())!;
  const shown = (await place(page).boundingBox())!;
  expect(shown.x + shown.width).toBeLessThanOrEqual(fields.x + fields.width);
});

test('a picture whose first answer comes late is shown', async ({ page }) => {
  // It also draws its own values a little later than a search word, so that answer still has the word.
  const late = `var draw = window.update; update = window.update = function (d) { if (JSON.stringify(d).indexOf('Alexandra') < 0) draw(d); else setTimeout(function () { draw(d); }, 300); };
  var first = true;
  window.addEventListener('message', function (ev) { if (first && ev.data && ev.data.type === 'noacg-value-places') { first = false; var from = Date.now(); while (Date.now() - from < 4000) {} } }, true);`;
  const { picture, on } = await onAir(page, 'Hairline', { js: late });
  await expect(on('Name')).toBeVisible({ timeout: 15_000 });
  await expect(picture.locator('iframe')).toBeVisible();
});

test('answers that come slower than the letters are answers', async ({ page }) => {
  const slow = `window.addEventListener('message', function (ev) { if (ev.isTrusted && ev.data && ev.data.type === 'noacg-value-places') { ev.stopImmediatePropagation();
    setTimeout(function () { window.dispatchEvent(new MessageEvent('message', { data: ev.data, source: ev.source })); }, 700); } }, true);`;
  const { picture, on } = await onAir(page, 'Hairline', { js: slow });
  await on('Name').click();
  await on('Name').pressSequentially('A name that takes seven seconds to type', { delay: 180 });
  await expect(picture.locator('iframe')).toBeVisible();
  await expect(on('Name')).toHaveValue(/that takes seven seconds to type/);
});

test('a video stands still on the picture and runs on PROGRAM', async ({ page }) => {
  // A canvas stream plays like a video and needs no file.
  const { air, picture } = await onAir(page, 'Hairline', { js: `var c = document.createElement('canvas'); var g = c.getContext('2d'); setInterval(function () { g.fillRect(0, 0, 9, 9); }, 40);
    var film = document.createElement('video'); film.id = 'film'; film.muted = true; film.srcObject = c.captureStream(); document.body.appendChild(film); setTimeout(function () { film.play(); }, 300);` });
  const paused = (film: Locator) => film.evaluate((one) => (one as HTMLVideoElement).paused);
  await expect.poll(() => paused(picture.frameLocator('iframe').locator('#film'))).toBe(true);
  await page.waitForTimeout(800);
  expect(await paused(picture.frameLocator('iframe').locator('#film'))).toBe(true);
  expect(await paused(air.locator('#film'))).toBe(false);
});
