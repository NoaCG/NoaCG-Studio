// covers: src/components/home/{PictureEditor,PictureSlot,CueEditor}.tsx, src/components/fields/{useListRows.ts,typingFocus.ts,ListTable.tsx}
// covers: src/preview/valuePlaces.ts, src/model/pictureTrial.ts, src/control/{listTable,listOrder}.ts
//
// TYPING ON THE PICTURE of the graphic in the cue editor, on trial in a tab opened with `?picture`:
// the failure cases of docs/work-specs/type-on-graphic/spec.md. What must hold on air: a letter typed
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
async function onAir(page: Page, name: string, change: Change = {}, trial = true) {
  if (trial) {
    await page.goto('/app?picture#/home');
    await expect(page.getByTestId('home-page')).toBeVisible({ timeout: 30_000 }); // the tab has noted the address
  }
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
const change = (page: Page, what: 'second cue' | 'source') =>
  page.evaluate(async (what) => {
    const shows = await __noacgImport('/src/model/shows.ts');
    const show = shows.loadShows().find((one) => location.hash.includes(one.id))!;
    const drawn = () => new Promise((done) => setTimeout(done)); // the page answers the write first
    if (what === 'source') {
      shows.setFieldBinding(show.id, 'House Standings', 'f0', 'match.title');
      return void (await drawn());
    }
    const first = show.cues![0];
    if (!('sourceId' in first)) throw new Error('no graphic to add a cue of');
    shows.addShowCue(show.id, first.sourceId!, { label: 'Second' });
    await drawn();
  }, what);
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

test('on a large screen the picture is no wider than the monitors, and one press hides it until another shows it', async ({ page }) => {
  const { air, below, picture, on } = await onAir(page, 'House Standings', STANDINGS);
  await expect(on('Won, row 3')).toBeVisible();
  const wide = async (one: Locator) => (await one.boundingBox())!.width;
  for (const [width, height] of [[1920, 950], [1920, 1080], [2560, 1300]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => (await wide(picture)) - (await wide(page.getByTestId('program-stage')))).toBeLessThanOrEqual(1);
  }

  await on('Title').fill('GROUP B');
  await page.getByRole('button', { name: 'Hide picture' }).click();
  await expect(picture).toHaveCount(0);
  await expect(below('F0 · Title')).toHaveValue('GROUP B');
  await page.getByTestId('verb-update').click();
  await expect(air).toContainText('GROUP B');

  await page.reload();
  await page.getByTestId('cue-list').locator('.pd-cue').first().locator('.pd-cue-label').click();
  await expect(below('F0 · Title')).toBeVisible();
  await expect(picture).toHaveCount(0);
  await page.getByRole('button', { name: 'Show picture' }).click();
  await expect(on('Title')).toHaveValue('GROUP B');
});

test('without the trial address the cue editor has its boxes alone', async ({ page }) => {
  const { below, picture } = await onAir(page, 'House Standings', STANDINGS, false);
  await expect(below('Team, row 1')).toBeVisible();
  await expect(picture).toHaveCount(0);
  await expect(page.getByTestId('picture-toggle')).toHaveCount(0);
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
