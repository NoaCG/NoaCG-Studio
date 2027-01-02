#!/usr/bin/env node
// One walk through the real window, with the real NoaCG tools and a stand-in for the agent: a project,
// a message, a question, a graphic on the picture, edits by hand, undo and redo, and all of it again
// after a restart. Needs a screen (on Linux: xvfb-run) and a browser for `noacg validate`.
//   node test/window.mjs [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import JSZip from 'jszip';
import { _electron } from 'playwright-core';
import { agentEnv } from '../src/agents.mjs';
import { noacg } from '../src/check.mjs';
import { getPage } from '../src/page.mjs';
import { LIVE, THERE } from './studio-answers.mjs';
import { withoutSite } from './without-site.mjs';

const pictures = process.argv[2];
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator window ')));
const project = path.join(root, 'documents', 'Evening news');
const strap = path.join(project, 'lower-third');
const files = (folder) => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => path.join(one.parentPath, one.name)).sort().map((file) => [path.relative(folder, file), fs.readFileSync(file, 'base64')]);

async function graphic(name, label, ...more) {
  const folder = path.join(root, 'ready', name);
  for (const args of [['scaffold', '--type', 'lower-third', '--name', label, ...more, '--out', folder], ['validate', folder]]) {
    const { ok, output } = await noacg(args);
    assert.ok(ok, output);
  }
  return folder;
}
/** A table whose graphic says that three points a win decide, as an agent writes it. */
async function rankedTable() {
  const folder = path.join(root, 'ready', 'table');
  const made = await noacg(['scaffold', '--fields', 'Table (Team | Won | Points):lines=Ash | 2 | 6', '--name', 'Table', '--out', folder]);
  assert.ok(made.ok, made.output);
  const page = path.join(folder, 'table.html');
  const rule = { by: [{ column: 'Points', top: 'high' }], count: { Points: { Won: 3 } } };
  const text = fs.readFileSync(page, 'utf8');
  fs.writeFileSync(page, text.replace('id="f1"', `id="f1" data-order='${JSON.stringify(rule)}'`).replace('Ash | 2 | 6"', 'Ash | 2 | 6\\nElm | 1 | 3"'));
  const checked = await noacg(['validate', folder]);
  assert.ok(checked.ok && !checked.output.includes('list-order'), checked.output);
}
/** In Controls a win is typed, and the ranking orders itself: in the boxes, and on the picture with Update. */
async function ranking() {
  await window.click('#strip button:has-text("Table")');
  const controls = window.frameLocator('#fields iframe');
  const box = (row, column) => controls.locator('.flist tbody tr').nth(row).locator('input, textarea').nth(column);
  const itself = controls.locator('.flist-order input');
  await until(() => itself.isChecked(), true);
  await until(() => box(1, 0).inputValue(), 'Elm');
  await box(1, 1).fill('4');
  await box(1, 1).press('Tab');
  await until(() => box(1, 2).inputValue(), '12', 5);
  await see('6c a ranking, typed');
  await controls.locator('button:has-text("Play")').first().click();
  await until(shown('#f1'), 'Elm | 4 | 12 Ash | 2 | 6');
  await box(1, 1).fill('5');
  await controls.locator('button:has-text("Update")').first().click();
  await until(shown('#f1'), 'Ash | 5 | 15 Elm | 4 | 12');
  assert.deepEqual([await box(0, 0).inputValue(), await itself.isChecked()], ['Ash', true]);
  await see('6d a ranking on air');
  // The scores that were typed are in the cue that goes to Studio.
  await exportTo('studio');
  await window.fill('#production', 'Points night');
  await window.press('#production', 'Enter');
  await window.click('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")');
  await window.waitForSelector('#studioplan:has-text("press “Publish”")');
  const { cues } = JSON.parse(fs.readFileSync(path.join(root, 'studio.json'), 'utf8'));
  assert.equal(cues.find(({ graphic }) => graphic === 'Table').values.f1.replaceAll(' ', ''), 'Ash|5|15\nElm|4|12');
  await window.keyboard.press('Escape');
}

let app; let window; let step = 'start';
async function open(more = {}) {
  app = await _electron.launch({
    executablePath: electron,
    args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), fileURLToPath(new URL('window-start.mjs', import.meta.url))],
    env: { ...process.env, CREATOR_TEST: root, STAND_IN_GRAPHIC: path.join(root, 'ready', 'lower-third'), STAND_IN_UPRIGHT: path.join(root, 'ready', 'upright'), ...more },
  });
  window = await app.firstWindow();
  window.setDefaultTimeout(20_000);
  // A graphic can load while this test still copies its files, and it loads again after that. The window's
  // own scripts cannot be half there: without them nothing below works.
  window.on('pageerror', (error) => { if (error.message !== 'Unexpected end of input') throw error; });
  // Not before the page is there: it takes the place of an empty one.
  await window.waitForURL((url) => url.protocol === 'noacg-creator:');
  // Where the last presses arrived, for the report of a walk that failed: one that went into a graphic shows as a blur.
  await window.evaluate(() => {
    window.pressed = [];
    const keep = ({ type, target, clientX, clientY }) => { window.pressed = [...window.pressed.slice(-19), `${Math.round(performance.now())} ${type} ${target.id || target.nodeName || 'window'} ${clientX ?? ''} ${clientY ?? ''}`.trim()]; };
    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click', 'blur']) window.addEventListener(type, keep, true);
  });
}
/** An empty canvas for the next graphic: the one that is there goes to the strip, and the chat goes on. */
async function another() {
  const chat = await window.locator('#talk > *').count();
  await window.click('#another');
  await window.waitForSelector('#strip button:has-text("Strap")');
  await window.waitForSelector('#strip [aria-current]:has-text("New graphic")');
  assert.deepEqual([await window.isVisible('#room'), await window.isVisible('#fields'), await window.isVisible('#which')], [false, false, false]);
  assert.equal(await window.locator('#talk > *').count(), chat);
  assert.equal(await window.evaluate(() => document.activeElement.id), 'message');
  await see('1c empty canvas');
  // A click on the other one goes back to it.
  await window.click('#strip button:has-text("Strap")');
  await until(() => window.isVisible('#picture iframe'), true);
  assert.equal(await window.locator('#strip [aria-current]').count(), 0);
  await window.click('#another');
  await say('The results of the evening');
  await window.waitForSelector('#talk .person:has-text("New graphic"):has-text("The results of the evening")');
  await window.waitForSelector('#empty:has-text("shows here when it is done")');
  await see('1c2 on its way');
  await until(async () => (await view()).graphics.length, 2);
  await until(async () => (await view()).graphics.find(({ name }) => name === 'results')?.title.length > 0, true);
  await until(() => window.isVisible('#picture iframe'), true);
  assert.equal(await window.locator('#strip button').nth(0).getAttribute('aria-pressed'), 'false');
  await until(async () => (await view()).state, 'idle');
  await see('1c3 two graphics');
  await window.click('#undo');
  await until(async () => (await view()).graphics.length, 1);
  await until(() => window.isVisible('#picture iframe'), true);
  // An empty canvas that is opened while the agent works stays empty.
  await window.click('#another');
  await say('The results of the evening');
  await window.waitForSelector('#state.now');
  await window.click('#another');
  await until(async () => (await view()).graphics.length, 2);
  await until(async () => (await view()).state, 'idle');
  await window.waitForSelector('#strip [aria-current]:has-text("New graphic")');
  await until(() => window.locator('#strip img').count(), 2);
  assert.equal(await window.isVisible('#room'), false);
  const both = await view();
  await window.click('#undo');
  await until(async () => (await view()).graphics.length, 1);
  await window.click('#strip button:has-text("Strap")');
  await until(() => window.isVisible('#picture iframe'), true);
  // One that comes while another is looked at is not called done when its check found something, or did not run.
  const one = await view();
  for (const [how, words, mark] of [['fault', '“Strap” needs attention', 'Needs attention'], ['studio', '“Strap” is there, but not checked yet', null], ['passed', '“Strap” is done', 'Done']]) {
    await draw({ ...one, state: 'working' });
    await window.waitForSelector('#state.now');
    await window.click('#strip button:has-text("Strap")');
    await draw({ ...both, checks: { ...both.checks, results: how } });
    await window.waitForSelector('#ready');
    assert.equal((await window.innerText('#ready')).split('\n')[0].trim(), words);
    assert.deepEqual(await window.locator('#strip b').evaluateAll((all) => all.map(({ title }) => title)), mark ? [mark] : []);
    if (how === 'fault') await see('1c4 not done');
  }
  await draw(one);
  // The same when it is opened in the moment between the start of the work and the entry of its message.
  await draw({ ...one, state: 'starting', asked: null });
  await window.waitForSelector('#state.now');
  await window.click('#another');
  const said = { id: 'next', type: 'person', text: 'The results of the evening', fresh: true };
  await draw({ ...one, state: 'working', asked: said.id, entries: [...one.entries, said] });
  await window.waitForSelector('#talk .person:nth-last-child(1 of .person):has-text("New graphic")');
  await draw({ ...both, state: 'working', asked: said.id, entries: [...one.entries, said] });
  await until(() => window.locator('#strip img').count(), 2);
  assert.equal(await window.locator('#strip [aria-current]:has-text("New graphic")').count(), 1);
  await drawReal();
  await window.click('#strip button:has-text("Strap")');
  await until(() => window.isVisible('#picture iframe'), true);
}
const away = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((one) => one.isMinimized()));
/** Three versions of one design with one press, and one of them is kept. */
async function versions() {
  await window.keyboard.press('Escape');
  await window.click('#versions');
  assert.equal(await window.getAttribute('#versions', 'aria-pressed'), 'true');
  // Each is made by the agent and model of the message, until another one is picked for it.
  const who = window.locator('#three select');
  assert.deepEqual(await who.evaluateAll((all) => all.map((one) => one.selectedOptions[0].text)), Array(3).fill(await window.innerText('#agent')));
  await who.nth(1).selectOption({ label: 'Small' });
  await see('6 versions asked');
  await say('A clock for the show');
  assert.equal(await window.getAttribute('#versions', 'aria-pressed'), 'false', 'it counts for one message');
  assert.equal(await window.isVisible('#three'), false);
  // The other two come first, each with its check.
  await window.waitForSelector('#strip .making:has-text("Version")', { timeout: 60_000 });
  // Three checks, each as long as one may take elsewhere.
  await until(async () => (await view()).state, 'idle', 75);
  await until(() => window.locator('#strip .set button[aria-pressed]').count(), 3);
  await window.waitForSelector('#talk .person:has-text("3 versions: "):has-text("Small"):has-text("A clock for the show")');
  await window.waitForSelector('#talk .done:has-text("Changed Version 1 and Version 3")');
  await window.waitForSelector('#talk .done:has-text("Changed Version 2")');
  await until(() => window.locator('#strip .set button:has-text("Version 2") .by').innerText(), 'Small');
  await until(() => window.locator('#strip .set img').count(), 3);
  // All of it came while the window was put away. Now somebody looks at it.
  if (process.platform === 'win32') assert.equal(await away(), true);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((one) => one.isMinimized())?.restore());
  await window.click('#strip .set button:has-text("Version 2")');
  const color = () => graphicFrame().locator('#f0').evaluate((element) => getComputedStyle(element).color);
  await until(color, 'rgb(30, 120, 200)');
  // They are graphics like all others, each with a title of its own.
  assert.equal(new Set((await view()).graphics.filter(({ version }) => version).map(({ title }) => title)).size, 3);
  for (const at of [0, 1]) await window.locator('#strip .set .tick').nth(at).check();
  await window.waitForSelector('#together:enabled');
  await see('6a versions');
  await window.click('#picknone');
  // Keeping only one of them is asked about first.
  await window.click('#which');
  await window.click('#onlythis');
  await window.waitForSelector('#sure:has-text("Keep only Version 2?")');
  await window.click('#sureyes');
  await until(() => window.locator('#strip .set').count(), 0);
  await until(async () => (await view()).graphics.filter(({ name }) => name.startsWith('clock')).map(({ name }) => name).join(), 'clock');
  await until(color, 'rgb(30, 120, 200)');
  await until(() => window.textContent('#which').then((text) => text.length > 0), true);
  await see('6b chosen');
  // One step of undo brings all of them back.
  await window.click('#undo');
  await until(() => window.locator('#strip .set button[aria-pressed]').count(), 3);
  assert.equal(fs.existsSync(path.join(project, 'clock')), false);
  await window.click('#redo');
  await until(() => window.locator('#strip .set').count(), 0);
}

/** Back to how the graphic was made: one value by its button or a double click, or all of them. Undo takes that back. */
async function wayBack(place, css) {
  const all = window.locator('#tuneback');
  const button = (key) => window.locator(`#rows .row:has([data-key="${key}"]) .wayback`);
  const [first, at, { undo }] = [css(), await place.inputValue(), await view()];
  const hue = window.locator('#rows [data-key="accent:tint"]');
  // The undo before this is through in the files first, and the list says so when it has read them.
  await until(async () => (await Promise.all([all.isEnabled(), button('@x:box').isVisible(), button('accent:tint').isVisible()])).join(), 'false,false,false');
  const set = async (number) => { await place.fill(String(number)); await place.press('Enter'); await until(async () => css().includes(`left: ${number}px`), true); };
  await set(333);
  await set(444);
  await hue.fill('#7b2cbf');
  await until(async () => css().includes('--accent: #7b2cbf'), true);
  await see('3a4 a way back');
  // The keyboard reaches it, and stays with the value.
  await button('@x:box').press('Enter');
  await until(() => place.inputValue(), at);
  assert.ok(css().includes('--accent: #7b2cbf'));
  assert.equal(await window.evaluate(() => document.activeElement.dataset.key), '@x:range');
  await until(() => button('@x:box').isVisible(), false);
  await window.click('#undo');
  await until(() => place.inputValue(), '444');
  // The first press of a double click moves the slider. That is no change of its own.
  const { undo: before } = await view();
  // In a small window the list scrolls. Both rows are in sight for what follows.
  const below = window.locator('#rows [data-key="@y:box"]');
  // Both are looked up in one go: the rows can be drawn anew between two questions.
  const pressed = async () => (await window.waitForFunction(() => {
    const [slider, box] = ['@x:range', '@y:box'].map((key) => document.querySelector(`#rows [data-key="${key}"]`));
    box?.scrollIntoView({ block: 'nearest' });
    const { left, top, width, height } = slider?.getBoundingClientRect() ?? {};
    return box && width > 0 && [left + width * 0.8, top + height / 2];
  })).jsonValue();
  const press = await pressed();
  // The list stays where the person is in it when its rows are drawn anew.
  const down = () => window.evaluate(() => document.getElementById('rows').scrollTop);
  const was = await down();
  assert.ok(was > 0 || await window.evaluate(() => { const { scrollHeight, clientHeight } = document.getElementById('rows'); return scrollHeight <= clientHeight; }), 'the list is scrolled');
  await window.mouse.dblclick(...press);
  await until(() => place.inputValue(), at);
  await until(async () => (await view()).undo, 'Position: as it was made');
  assert.equal(await down(), was);
  await window.click('#undo');
  await until(async () => (await view()).undo, before);
  await until(() => place.inputValue(), '444');
  assert.equal(await down(), was);
  // A slow hand, and another value on its way: the same one step, and the other value is kept.
  const [x, y] = await pressed();
  const low = await below.inputValue();
  await below.fill('77');
  await window.mouse.click(x, y);
  await new Promise((resolve) => setTimeout(resolve, 380));
  await window.mouse.click(x, y, { clickCount: 2 });
  await until(async () => (await view()).undo, 'Position: as it was made');
  assert.ok(css().includes('bottom: 77px'));
  await window.click('#undo');
  await until(async () => (await view()).undo, 'Position: 77px');
  await window.click('#undo');
  await until(async () => (await view()).undo, before);
  await until(() => below.inputValue(), low);
  // What is typed in the next box stays as it is typed while the one before is kept.
  await place.fill('445');
  await below.click({ clickCount: 3 });
  await window.keyboard.type('8');
  await until(async () => css().includes('left: 445px'), true);
  await new Promise((resolve) => setTimeout(resolve, 600));
  await window.keyboard.type('8');
  assert.equal(await below.inputValue(), '88');
  await below.press('Enter');
  await until(async () => css().includes('bottom: 88px'), true);
  // Two presses close together, and a change right after them: the change stays.
  await window.evaluate(async () => { for (let i = 0; i < 2; i += 1) document.getElementById('undo').click(); await window.creator.do('text', 'lower-third', '#f0', 'At once'); });
  await window.waitForTimeout(700);
  assert.equal((await view()).undo, 'Text: At once');
  await window.click('#undo');
  await until(async () => (await view()).undo, before);
  await until(() => below.inputValue(), low);
  // One press does move it.
  await window.mouse.click(...await pressed());
  await until(async () => (await view()).undo?.startsWith('Position: ') && (await place.inputValue()) !== '444', true);
  await all.click();
  await until(async () => css(), first);
  // Every graphic that got the new color with this one goes back too, and the step says so.
  await until(async () => /^Tune: as it was made( in \d+ graphics)?$/.test((await view()).undo), true);
  await until(() => place.inputValue(), at);
  assert.equal(await all.isEnabled(), false);
  while ((await view()).undo !== undo) { const { undo: last } = await view(); await window.click('#undo'); await until(async () => (await view()).undo !== last, true); }
  assert.equal(css(), first);
  // The other colors and settings are one press away, and so is how solid a color is.
  await window.click('#morecolors');
  await window.waitForSelector('#rows [data-key="accent:color"]:visible');
  assert.deepEqual([await hue.count(), await window.innerText('#morecolors'), await window.evaluate(() => document.activeElement.id)], [0, 'Fewer', 'morecolors']);
  await window.click('#morecolors');
  await hue.waitFor();
}

/** Sliders and lists below the picture change the files, each as one step of Undo. */
async function tune(strap) {
  const { undo } = await view();
  const back = async () => { await window.click('#undo'); await until(async () => (await view()).undo, undo); };
  const read = (...file) => fs.readFileSync(path.join(strap, ...file), 'utf8');
  const script = read('js', 'template.js');
  await window.click('#totune');
  await window.waitForSelector('#rows .row');
  await see('3a tune');
  // The change before this one is through, and its picture is here.
  await until(async () => (await view()).undo, 'Typeface: JetBrains Mono');
  const { stamp } = (await view()).graphics.find((one) => one.name === path.basename(strap));
  await until(() => graphicFrame().locator('body').evaluate(() => document.readyState === 'complete' && location.search), `?v=${stamp}`);
  // The picture follows while the slider moves, and does not load again.
  await graphicFrame().locator('body').evaluate(() => { window.stillHere = true; });
  const place = window.locator('#rows [data-key="@x:box"]');
  const at = Number(await place.inputValue());
  const left = () => graphicFrame().locator('#f0').evaluate((element) => Math.round(element.getBoundingClientRect().left));
  const was = await left();
  await place.fill(String(at + 100));
  await place.press('Enter');
  await until(left, was + 100);
  await until(async () => (await view()).undo?.startsWith('Position: '), true);
  await window.waitForTimeout(1500);
  assert.equal(await graphicFrame().locator('body').evaluate(() => window.stillHere), true);
  await window.click('#tune [data-press=Play]');
  await back();
  await until(left, was);
  await until(() => window.locator('#rows [data-key="@x:box"]').inputValue(), String(at));
  // The keys undo it too, with the slider or the number still chosen. A half typed number has its own undo.
  const keys = async (control, change) => {
    await control.focus();
    await change(control);
    await until(async () => (await view()).undo?.startsWith('Position: '), true);
    await window.waitForTimeout(1500);
    await window.keyboard.press('ControlOrMeta+z');
    await until(async () => (await view()).undo, undo);
    await until(() => window.locator('#rows [data-key="@x:box"]').inputValue(), String(at));
  };
  await keys(window.locator('#rows [data-key="@x:range"]'), (slider) => slider.press('ArrowRight'));
  await keys(place, async () => { await place.fill(String(at + 50)); await place.press('Enter'); });
  await place.fill(String(at + 60));
  await place.press('Enter');
  await until(async () => (await view()).undo?.startsWith('Position: '), true);
  await window.waitForTimeout(1500);
  const { undo: kept } = await view();
  // On a Mac the End key scrolls the page and leaves the number where it is.
  await place.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
  await place.pressSequentially('7');
  await window.keyboard.press('ControlOrMeta+z');
  await window.waitForTimeout(500);
  assert.equal((await view()).undo, kept);
  await until(() => place.inputValue(), String(at + 60));
  // The first drag after it counts.
  const slider = window.locator('#rows [data-key="@x:range"]');
  const box = await slider.boundingBox();
  const share = await slider.evaluate((one) => (one.value - one.min) / (one.max - one.min));
  const [x, y] = [box.x + 8 + (box.width - 16) * share, box.y + box.height / 2];
  await window.mouse.move(x, y);
  await window.mouse.down();
  await window.mouse.move(x + 25, y, { steps: 8 });
  await window.mouse.up();
  await until(async () => (await view()).undo !== kept, true);
  assert.notEqual(await place.inputValue(), String(at + 60));
  await window.waitForTimeout(1500);
  await window.click('#undo');
  await until(async () => (await view()).undo, kept);
  await back();
  await until(() => place.inputValue(), String(at));
  // Another way in is played at once.
  const list = window.locator('#rows select').first();
  const now = await list.inputValue();
  let other;
  // The rows can be drawn again just now.
  await until(async () => { other = await list.locator('option').evaluateAll((all, one) => all.map(({ value }) => value).find((value) => value && value !== one), now); return Boolean(other); }, true);
  await list.selectOption(other);
  await until(async () => (await view()).undo?.startsWith('In animation: '), true);
  assert.notEqual(read('js', 'template.js'), script);
  await window.waitForTimeout(2500);
  await until(() => graphicFrame().locator('#f0').evaluate((element) => element.checkVisibility({ opacityProperty: true })), true);
  await see('3a2 tuned');
  await back();
  assert.equal(read('js', 'template.js'), script);
  await wayBack(place, () => read('css', 'template.css'));
  // The typeface of the whole graphic, where it stands. The text with one of its own keeps that.
  const styles = read('css', 'template.css');
  const face = window.locator('#rows select[aria-label=Typeface]');
  const first = await face.inputValue();
  const named = () => graphicFrame().locator('body').evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--font-heading'));
  await until(() => graphicFrame().locator('body').evaluate(() => document.readyState), 'complete');
  await window.waitForTimeout(1500);
  await graphicFrame().locator('body').evaluate(() => { window.stillHere = true; });
  await face.selectOption('Playfair Display');
  await until(named, '"Playfair Display", Arial, sans-serif');
  await until(async () => (await view()).undo, 'Typeface: Playfair Display');
  await until(() => window.locator('#rows .row:has([data-key="font-heading:face"]) .wayback').isVisible(), true);
  assert.equal(await graphicFrame().locator('#f0').evaluate((element) => window.stillHere && getComputedStyle(element).fontFamily.includes('JetBrains Mono')), true);
  await face.scrollIntoViewIfNeeded();
  await see('3a5 typeface');
  await window.click('#rows .row:has([data-key="font-heading:face"]) .wayback');
  await until(async () => (await view()).undo, 'Typeface: as it was made');
  await until(() => face.inputValue(), first);
  await until(async () => (await named()).includes(first), true);
  await window.click('#undo');
  await until(async () => (await view()).undo, 'Typeface: Playfair Display');
  await back();
  assert.equal(read('css', 'template.css'), styles);
  await window.click('#grounds button:has-text("Bright video")');
  await see('3a3 bright');
  await window.click('#grounds button:has-text("Plain")');
  await window.click('#tocontrols');
}

/** The same graphic once more for upright video, with a production of its own. */
async function upright() {
  await until(async () => (await view()).state, 'idle');
  await window.click('#strip button:has-text("Reporter")');
  await window.click('#which');
  await see('7 upright asked');
  await window.click('#upright');
  await window.waitForSelector('#talk .person:has-text("Make “Reporter” for upright video too, as a second graphic.")');
  await window.waitForSelector('#strip button:has-text("Reporter upright")');
  await until(async () => (await view()).state, 'idle');
  await until(() => window.getAttribute('#strip button:has-text("Reporter upright")', 'aria-pressed'), 'true');
  await until(() => window.locator('#picture').evaluate(({ clientWidth, clientHeight }) => Math.round(clientWidth * 16 / clientHeight)), 9);
  // The wide ones cannot lie on top of it.
  await both('Reporter upright', 'Strap');
  await window.waitForSelector('#together[title="These have different shapes"]:disabled');
  await window.click('#picknone');
  await window.waitForTimeout(3000);
  await see('7a upright');
  await exportTo('studio');
  await window.waitForSelector('#goupright[aria-pressed=true]');
  assert.match(await window.inputValue('#production'), / upright$/);
  // An empty canvas is of no shape, so the shape of before stays, and what was typed with it.
  await window.fill('#production', 'My upright show');
  await window.keyboard.press('Escape');
  await window.click('#another');
  await exportTo('studio');
  await window.waitForSelector('#goupright[aria-pressed=true]');
  assert.equal(await window.inputValue('#production'), 'My upright show');
  await window.keyboard.press('Escape');
  await window.click('#strip button:has-text("Reporter upright")');
  await exportTo('studio');
  await window.waitForSelector('#goupright[aria-pressed=true]');
  await see('7b upright to studio');
  // Somebody new learns how it gets on air.
  await window.click('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")');
  await window.waitForSelector('#studioplan:has-text("press “Publish”")');
  await see('7c upright added');
  // The wide ones cannot go to the same rundown.
  await window.keyboard.press('Escape');
  await window.click('#strip button:has-text("Reporter"):not(:has-text("upright"))');
  await exportTo('studio');
  await window.waitForSelector('#gowide[aria-pressed=true]');
  await window.click('#studiowhere label:has-text("Another rundown")');
  await window.waitForSelector('#rundowns button:disabled:has-text("My upright show"):has-text("Has the upright graphics")');
  assert.equal(await window.isEnabled('#rundowns button:has-text("Live show")'), true);
  await see('7d not the same rundown');
  await window.click('#studiowhere label:has-text("New rundown")');
  await window.keyboard.press('Escape');
  // What is gone keeps its name in the chat.
  await window.click('#undo');
  await window.waitForSelector('#talk .done:has-text("Undone: Reporter upright")');
  await window.click('#redo');
  await window.waitForSelector('#strip button:has-text("Reporter upright")');
}
/** Chooses two in the row: the first click with the key takes the one on the picture along. */
async function both(on, other) {
  if (await window.isVisible('#picknone')) await window.click('#picknone');
  await window.click(`#strip button:has(span:text-is("${on}"))`);
  await window.click(`#strip button:has(span:text-is("${other}"))`, { modifiers: ['ControlOrMeta'] });
  await window.waitForSelector('#choice b:text-is("2 chosen")');
}
async function showBoth() {
  await both('Strap', 'Reporter');
  await window.click('#together');
}
/** Opens a place of "Export", whichever one is there first. */
async function exportTo(place) {
  if (!await window.isVisible('#studio')) await window.click('#tostudio');
  await window.click(`#to-${place}`);
  await window.waitForSelector(`#place [data-place="${place}"]:visible`);
}
/** Where "Export" is open now. */
const placed = () => window.evaluate(() => document.querySelector('#places [aria-selected=true]')?.dataset.to);
/** Studio is asked only together with a word about it in its place. */
const emptyPlan = () => window.evaluate(() => document.getElementById('studioplan').replaceChildren());
const untouched = () => window.evaluate(() => !document.getElementById('studioplan').childElementCount && document.getElementById('account').hidden);
const see = async (name) => { step = name; if (pictures) await window.screenshot({ path: path.join(pictures, `${name}.png`) }); };
const say = async (text) => { await until(async () => (await view()).state, 'idle'); await window.fill('#message', text); await window.press('#message', 'Enter'); };
const view = () => window.evaluate(() => window.creator.do('view'));
/**
 * Gives the page a view of this test's own, as one that the program sent. From then on the program's own views are held
 * back, because one that comes late would take its place. `drawReal` ends that.
 */
const draw = (own) => app.evaluate(({ BrowserWindow }, one) => {
  const { webContents } = BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().startsWith('noacg-creator:'));
  globalThis.sends ??= webContents.send;
  webContents.send = (name, ...rest) => { if (name !== 'view') globalThis.sends.call(webContents, name, ...rest); };
  globalThis.sends.call(webContents, 'view', one);
}, own);
const drawReal = async () => {
  await app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().startsWith('noacg-creator:'));
    webContents.send = globalThis.sends;
  });
  const now = await view();
  await app.evaluate(({ BrowserWindow }, one) => {
    BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().startsWith('noacg-creator:')).webContents.send('view', one);
  }, now);
};
const graphicFrame = () => window.frameLocator('#picture iframe');
const field = (name) => window.frameLocator('#fields iframe').locator(`.field[data-key="${name}"] input`);
const until = async (what, wanted, seconds = 25) => {
  let now;
  for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
    now = await what().catch((error) => error.message);
    if (now === wanted) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.equal(now, wanted);
};
/** The text of an element that is on air, not only in the page. */
const shown = (selector) => () => graphicFrame().locator(selector).evaluate((element) => (element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ? element.innerText : 'not on air'));
/** In low and narrow windows the picture keeps a size to work with, and what leads on stays in the window. */
async function smallWindows() {
  // The sizes are those of the page. 944 by 581 is what the smallest window leaves on Windows, less than on other systems.
  const size = (width, height, zoom) => app.evaluate(({ BrowserWindow }, [w, h, factor]) => { const own = BrowserWindow.getAllWindows().find((one) => one.isVisible()); own.setMinimumSize(600, 400); own.setPosition(0, 0); own.setContentSize(w, h); own.webContents.setZoomFactor(factor); }, [width, height, zoom]);
  const was = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((one) => one.isVisible()).getContentBounds());
  const looks = () => window.evaluate(() => {
    const at = (id) => { const { left, top, right, bottom, width } = document.getElementById(id).getBoundingClientRect(); return { left, top, right, bottom, width }; };
    const strip = document.getElementById('strip');
    return { wide: innerWidth, high: innerHeight, picture: at('picture'), fields: at('fields'), strip: at('strip'), plus: at('another'), more: at('tostudio'), scrolls: strip.scrollWidth > strip.clientWidth };
  });
  /** @param {number} least how wide the picture is at least */
  const fits = async (least, beside) => {
    await until(async () => { const { picture, plus, strip, more, wide } = await looks(); return picture.width >= least && plus.right <= strip.right + 1 && plus.left > strip.left && more.right <= wide; }, true);
    const { picture, fields } = await looks();
    assert.equal(fields.left >= picture.right, beside, JSON.stringify([picture, fields]));
  };
  // A laptop: 1325 wide and 775 high for the page. The screen of a test can be smaller, so all is drawn smaller.
  await size(1044, 581, 0.8);
  await until(async () => { const { wide, high } = await looks(); return wide >= 1300 && high < 800; }, true);
  await fits(560, true);
  await see('9a small, a laptop');
  // A right click on a small picture opens the menu of that graphic. The box to tick is there while the mouse is.
  const small = window.locator('#strip .t:has-text("Corner")');
  await small.click({ button: 'right' });
  await until(() => window.inputValue('#called'), 'Corner');
  assert.equal(await window.getAttribute('#strip .t:has-text("Corner") > button', 'aria-pressed'), 'true');
  assert.equal(await small.locator('.tick').evaluate((one) => getComputedStyle(one).opacity), '1');
  await window.keyboard.press('Escape');
  await window.click('#strip button:has-text("Starting soon")');
  assert.equal(await small.locator('.tick').evaluate((one) => getComputedStyle(one).opacity), '0');
  // The smallest window, then everything larger in it.
  await size(944, 581, 1);
  await until(async () => `${(await looks()).wide} ${(await looks()).high}`, '944 581');
  await fits(380, false);
  await window.evaluate(() => { document.getElementById('which').textContent = 'A name that goes on and on, as names of graphics in a real show sometimes do'; });
  assert.ok((await looks()).more.right <= (await looks()).wide);
  await size(944, 581, 1.5);
  await until(async () => (await looks()).wide < 660, true);
  await fits(280, false);
  assert.equal((await looks()).scrolls, true);
  // At the other end of the row the + is in the same place.
  const before = (await looks()).plus.left;
  await window.evaluate(() => { const strip = document.getElementById('strip'); strip.scrollLeft = strip.scrollWidth; });
  assert.ok(Math.abs((await looks()).plus.left - before) < 8);
  assert.ok(await window.isVisible('#undo') && await window.isVisible('#large'));
  await see('9a small, larger letters');
  await size(944, 581, 1);
  await until(async () => (await looks()).wide > 900, true);
  await window.click('#large');
  await until(async () => (await looks()).picture.width > 850, true);
  assert.deepEqual([await window.isVisible('#chat'), await window.isVisible('#strip'), await window.getAttribute('#large', 'aria-pressed')], [false, false, 'true']);
  // The panel out of sight still plays it.
  await window.keyboard.press('0');
  await until(async () => /^(not on air|)$/.test(await shown('#f1')()), true);
  await window.keyboard.press('r');
  await until(shown('#f1'), 'The Harbour Hour');
  await see('9a large');
  await window.keyboard.press('Escape');
  await until(() => window.isVisible('#strip'), true);
  await size(was.width, was.height, 1);
  await until(async () => (await looks()).wide, was.width);
}

/** The bar on the picture begins with the word that the picture shows, and Undo brings a typed word back that it replaced. */
async function sameWords() {
  await window.click('#strip button:has-text("Name")');
  await until(async () => (await field('f0').inputValue()).length > 0, true);
  const own = await field('f0').inputValue();
  await field('f0').fill('Typed below');
  await field('f1').fill('Its line');
  await until(shown('#f0'), 'Typed below');
  await press('#f0');
  await until(() => window.isVisible('#text'), true);
  assert.equal(await window.inputValue('#text'), 'Typed below');
  await window.fill('#text', 'Typed belov');
  await window.press('#text', 'Enter');
  await until(shown('#f0'), 'Typed belov');
  await until(() => field('f0').inputValue(), 'Typed belov');
  const both = async (words) => { await until(shown('#f0'), words); await until(() => field('f0').inputValue(), words); assert.equal(await field('f1').inputValue(), 'Its line'); };
  await window.click('#undo');
  await both('Typed below');
  await window.click('#redo');
  await both('Typed belov');
  // Another box is typed in before the panel has the word back.
  await window.click('#undo');
  await field('f1').fill('Its next line');
  await until(() => field('f0').inputValue(), 'Typed below');
  await until(shown('#f0'), 'Typed below');
  assert.equal(await field('f1').inputValue(), 'Its next line');
  await field('f1').fill('Its line');
  await both('Typed below');
  // The very word of the files, over another one that was typed: no file changes, and the picture does.
  if (!await window.isVisible('#text')) await press('#f0');
  await until(() => window.inputValue('#text'), 'Typed below');
  await window.fill('#text', own);
  await window.press('#text', 'Enter');
  await both(own);
  await window.click('#undo');
  await both('Typed below');
  // Twice at once with nothing typed: undo brings the files back, and no word of a panel from before.
  await field('f0').fill(own);
  await both(own);
  await window.evaluate(async (name) => { await window.creator.do('text', name, '#f0', 'Once'); await window.creator.do('text', name, '#f0', 'Twice'); }, (await view()).graphics.find(({ title }) => title === 'Name').name);
  await both('Twice');
  await window.click('#undo');
  await both('Once');
  await window.click('#undo');
  await both(own);
  await see('9f the same words');
}

/** Presses on the picture where the element is. The frame is drawn smaller than it is. */
async function press(selector) {
  // The graphic can be loading again just now, after an undo. A click into a page that goes away is never
  // answered, so it has to stay the same page for a moment first.
  let at = null;
  await until(async () => {
    const page = () => graphicFrame().locator(selector).evaluate((element) => { const { x, y, width, height } = element.getBoundingClientRect(); const middle = [x + width / 2, y + height / 2]; return [...middle, innerWidth, performance.timeOrigin, element.contains(document.elementFromPoint(...middle)) && element.checkVisibility({ opacityProperty: true, visibilityProperty: true })]; });
    const before = await page();
    await window.waitForTimeout(400);
    // On a slow machine that can be one drawn picture of the way in, so a few have to be drawn too.
    // A window that is covered draws none: then it tries again, and names the step when the time is up.
    const drawn = await graphicFrame().locator(selector).evaluate(() => Promise.race([
      (async () => { for (let i = 0; i < 12; i++) await new Promise(requestAnimationFrame); return true; })(),
      new Promise((resolve) => { setTimeout(resolve, 5000, false); }),
    ]));
    if (!drawn) return 'nothing is drawn';
    at = await page();
    // And it is seen and stands still, with nothing over it. Just after loading it already has its place, but it
    // comes in from there only a moment later, and a click then meets what is behind it.
    return at.at(-1) && at.every((value, i) => value === before[i]);
  }, true);
  const box = await window.locator('#picture').boundingBox();
  await window.mouse.click(box.x + at[0] * box.width / at[2], box.y + at[1] * box.width / at[2]);
}

/** Pastes or drops a file into the window. */
const hand = (kind, name, type, content) => window.evaluate(([kind, name, type, content]) => {
  const data = new DataTransfer();
  data.items.add(new File([content], name, { type }));
  const [Event, where, key] = kind === 'paste' ? [ClipboardEvent, '#message', 'clipboardData'] : [DragEvent, '#canvas', 'dataTransfer'];
  document.querySelector(where).dispatchEvent(new Event(kind, { bubbles: true, cancelable: true, [key]: data }));
}, [kind, name, type, content]);

/** Puts a graphic into an open project in one move. Copied there file by file, it is shown while half of it is missing. */
const bring = (from, to) => {
  const beside = path.join(root, 'on its way');
  fs.cpSync(from, beside, { recursive: true });
  fs.renameSync(beside, to);
};
const mouseDown = async (selector) => {
  const { x, y, width, height } = await window.locator(selector).boundingBox();
  await window.mouse.move(x + width / 2, y + height / 2);
  await window.mouse.down();
};
/** A press counts where the mouse went down, also when the program has something new in the middle of it. */
async function pressInTheMiddle() {
  const strip = async () => (await window.locator('#strip').innerText()).match(/Strap|Reporter/g).join();
  assert.equal(await strip(), 'Strap,Reporter');
  // The press takes the keyboard from the message, and is not over with that.
  await window.focus('#message');
  await mouseDown('#strip button:has-text("Reporter")');
  await window.evaluate(() => window.creator.do('cue', 1, -1));
  await window.waitForTimeout(700);
  assert.equal(await strip(), 'Strap,Reporter');
  await window.mouse.up();
  await until(strip, 'Reporter,Strap');
  await until(() => window.locator('#picture iframe').getAttribute('title'), 'Reporter');
  await window.click('#undo');
  await until(strip, 'Strap,Reporter');
  await window.click('#strip button:has-text("Strap")');
  await until(() => window.locator('#picture iframe').getAttribute('title'), 'Strap');
}

/** "Add to Playout" shows what will happen before it does it. Studio's answers are made up. */
async function studio() {
  const added = path.join(root, 'studio.json');
  // With one graphic in the picture the others have no controls on the screen, and they still go along.
  await window.click('#strip button:has-text("Strap")');
  await until(() => window.locator('#panels iframe').count(), 1);
  await window.click('#tostudio');
  await window.click('#studioplan button:has-text("Sign in")');
  const whose = '#account:has-text("Signed in as anna@example.org")';
  await window.waitForSelector(whose);
  await window.click('#signout');
  await window.waitForSelector('#signed:has-text("Signed out here. NoaCG did not confirm it")');
  assert.equal(await window.locator('#account').isVisible(), false);
  await see('5a0 signed out');
  await window.click('#studioplan button:has-text("Sign in")');
  await window.waitForSelector(whose);
  await window.click('#otheraccount');
  await window.waitForSelector(whose);
  await window.waitForSelector('#studioplan:has-text("This sends your graphics and the rundown")');
  await see('5a signed in');
  assert.equal(await window.inputValue('#production'), 'Evening news');
  assert.equal(await window.locator('#studioplan ol li').count(), 2);
  // Which graphics stay up is one press for each, and a step that Undo takes back.
  const staysUp = () => window.locator('#studioplan .stays button').evaluateAll((all) => all.map((one) => one.ariaPressed));
  assert.deepEqual(await staysUp(), ['true', 'true']);
  await window.locator('#studioplan .stays button').first().click();
  await window.waitForSelector('#studioplan .stays button[aria-pressed=false]');
  assert.deepEqual(await staysUp(), ['false', 'true']);
  await see('5b to studio');
  await window.evaluate(() => window.creator.do('undo'));
  await window.keyboard.press('Escape');
  await window.click('#tostudio');
  await until(async () => (await staysUp()).join(), 'true,true');
  // Studio hears nothing of the graphics before the press.
  assert.equal(fs.existsSync(path.join(root, 'planned.txt')), false);
  await window.keyboard.press('Escape');
  await pressInTheMiddle();
  await showBoth();
  await until(() => window.locator('#panels iframe').count(), 2);
  // What somebody types right after the press is not lost: the name comes when it can be changed.
  assert.equal(await window.evaluate(() => { document.getElementById('tostudio').click(); return document.getElementById('studioname').hidden; }), true);

  // A new one with nothing to think about is added with the one press.
  // The list and its button stay while the name is typed, and the button takes the name as it stands.
  await window.waitForSelector('#studioplan .named');
  await window.evaluate(() => {
    const plan = document.getElementById('studioplan');
    globalThis.wasEmpty = false;
    globalThis.watching = new MutationObserver(() => { globalThis.wasEmpty ||= !plan.childElementCount; });
    globalThis.watching.observe(plan, { childList: true });
  });
  await window.fill('#production', '');
  assert.equal(await window.isDisabled('#studioplan .named'), true);
  await window.locator('#production').pressSequentially('Quiz night');
  assert.equal(await window.evaluate(() => { globalThis.watching.disconnect(); return globalThis.wasEmpty; }), false);
  await window.click('#studioplan .named');
  await window.waitForSelector('#studioplan:has-text("press “Publish”")');
  assert.equal(JSON.parse(fs.readFileSync(added, 'utf8')).production, 'Quiz night');
  fs.rmSync(added);
  // Only the graphics, in no rundown. What went before is not sent again by itself.
  // The way to the one before comes a moment later, and moves the list down. A click in that moment counts.
  await window.click('#studiowhere label:has-text("My graphics, no rundown")');
  await window.waitForSelector('#openstudio:has-text("Quiz night")');
  await window.waitForSelector('#studioplan li:has-text("Reporter") button:has-text("Add again")');
  assert.equal(await window.locator('#studioplan button:text-matches("^Add( [0-9]+)? to my graphics$")').count(), 0);
  assert.equal(await window.isVisible('#studioname'), false);
  await see('5b2 only the graphics');
  await window.click('#studioplan li:has-text("Reporter") button:has-text("Add again")');
  await window.waitForSelector('#studioplan button:text-matches("^Add( [0-9]+)? to my graphics$")');
  assert.equal(await window.locator('#studioplan li').count(), 1);
  await window.click('#studioplan button:text-matches("^Add( [0-9]+)? to my graphics$")');
  await window.waitForSelector('#studioplan:has-text("Added to your graphics in NoaCG Studio.")');
  assert.deepEqual(((one) => [one.production, one.graphics.length])(JSON.parse(fs.readFileSync(added, 'utf8'))), [null, 1]);
  fs.rmSync(added);
  // The next time it begins with the rundown of the last time.
  await window.keyboard.press('Escape');
  await window.click('#tostudio');
  await window.waitForSelector('#wentlast:has-text("Quiz night") input:checked');
  await window.waitForSelector('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")');
  await see('5b3 the last rundown');
  // Another one comes from the list, and nothing of the project is told for it.
  fs.rmSync(path.join(root, 'planned.txt'));
  await window.click('#studiowhere label:has-text("Another rundown")');
  await window.waitForSelector('#rundowns button:has-text("Morning show"):has-text("Sports")');
  await see('5b4 another rundown');
  await window.click('#rundowns button:has-text("Morning show")');
  await window.waitForSelector('#studiowhere label:has-text("Morning show") input:checked');
  await window.waitForSelector('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")');
  assert.equal(await window.isVisible('#rundowns'), false);
  assert.equal(fs.existsSync(path.join(root, 'planned.txt')), false);
  // An answer that comes during a press is shown after it.
  await mouseDown('#studiowhere label:has-text("My graphics, no rundown")');
  await window.evaluate(() => document.querySelector('#studiowhere input[value=library]').click());
  await window.waitForTimeout(700);
  assert.equal(await window.locator('#studioplan > *').count(), 0);
  await window.mouse.up();
  await window.waitForSelector('#studioplan li:has-text("Reporter")');
  await window.click('#studiowhere label:has-text("New rundown")');
  // What came into the project after the list was drawn is shown first, and not added with the press.
  await window.fill('#production', 'Quiz two');
  await window.press('#production', 'Enter');
  await window.waitForSelector('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")');
  await window.evaluate(() => window.creator.do('cue', 1, -1));
  await window.click('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")');
  await window.waitForSelector('#studioplan:has-text("Something changed since you looked")');
  assert.equal(fs.existsSync(added), false);
  await window.evaluate(() => window.creator.do('undo'));
  // A new one never becomes one that is there without a word.
  await window.fill('#production', THERE.toLowerCase());
  await window.press('#production', 'Enter');
  await window.click('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")');
  await window.waitForSelector('#studioplan:has-text("A rundown called “Late show” is there already.")');
  await see('5b5 the name is taken');
  // A production that has the graphic asks first, and only the answer brings the button to add.
  await window.click('#studioplan button:has-text("Use that one")');
  await window.waitForSelector('#studioplan button:has-text("Add again")');
  assert.equal(await window.locator('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")').count(), 0);
  await see('5c there already');
  await window.click('#studioplan button:has-text("Update")');
  await window.waitForSelector('#studioplan:has-text("Changes in “Morning show” too")');
  // What the update takes away is named before it.
  await window.waitForSelector('#studioplan:has-text("“lower-third” loses Company")');
  // So is a field that means something else now, while a cue there keeps its value.
  await window.waitForSelector('#studioplan:has-text("In “lower-third”, “Guest” is now “")');
  await see('5c2 update');
  assert.equal(fs.existsSync(added), false);
  // It stops half way, says how far it came, and does the rest.
  fs.writeFileSync(path.join(root, 'half.txt'), '');
  await window.click('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")');
  await window.waitForSelector('#studioplan:has-text("Not updated yet: lower-third")');
  await see('5c3 half way');
  await window.click('#studioplan button:has-text("Finish")');
  await window.click('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")');
  await window.waitForSelector('#studioplan:has-text("Added.")');
  await window.waitForSelector('#studioplan:has-text("lower-third no longer has Company.")');
  await until(() => window.innerText('#openstudio'), 'Open “Late show” in Playout');
  const { production, repeat, graphics } = JSON.parse(fs.readFileSync(added, 'utf8'));
  assert.deepEqual([production, repeat, graphics.length], [THERE, 'update', 2]);
  await see('5d added');
  // A production that is published is never updated from here.
  await window.click('#studiowhere label:has-text("New rundown")');
  await window.fill('#production', LIVE);
  await window.press('#production', 'Enter');
  await window.click('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")');
  await window.waitForSelector('#studioplan:has-text("“Live show” is there already, and it is published.")');
  await window.click('#studioplan button:has-text("Use that one")');
  await window.waitForSelector('#studioplan:has-text("not changed from here")');
  assert.deepEqual(await window.locator('#studioplan .row button').allInnerTexts(), ['Add again']);
  await window.click('#studioplan button:has-text("Add again")');
  await window.waitForSelector('#studioplan:has-text("as new. What is in the rundown already stays there as it is")');
  await see('5d2 published');
  // The file goes where the person says, and the list tells that it is there.
  const out = path.join(root, 'strap for air.zip');
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ filePath }); }, out);
  await exportTo('ograf');
  await see('5d3 ograf');
  await window.click('#ograf');
  await window.waitForSelector('#saved:has-text("Saved as strap for air.zip")');
  assert.ok(fs.statSync(out).size > 1000);
  await see('5e saved');
  // All of them for SPX, with a project that SPX opens.
  const spx = path.join(root, 'evening for SPX.zip');
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ filePath }); }, spx);
  await exportTo('spx');
  assert.equal(await window.innerText('#saved'), '', 'what was said about another place stays');
  await window.click('#spx');
  await window.waitForSelector('#saved:has-text("Saved as evening for SPX.zip")', { timeout: 60_000 });
  const sent = Object.keys((await JSZip.loadAsync(fs.readFileSync(spx))).files);
  assert.equal(sent.filter((name) => /\/DATAROOT\/[^/]+\/(profile|data\/rundown)\.json$/.test(name)).length, 2);
  // CasparCG has the same file as OGraf, under its own name.
  await exportTo('casparcg');
  const caspar = path.join(root, 'strap for CasparCG.zip');
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ filePath }); }, caspar);
  await window.click('#casparcg');
  await window.waitForSelector('#saved:has-text("Saved as strap for CasparCG.zip")');
  assert.ok(Object.keys((await JSZip.loadAsync(fs.readFileSync(caspar))).files).some((name) => name.endsWith('GETTING-ON-AIR.md')));
  // The panel opens where something went last, and nobody is asked for Studio then. The keyboard goes through the places.
  await until(async () => (await view()).place, 'casparcg');
  // The page has the same news a moment after the program.
  await window.waitForTimeout(700);
  await window.keyboard.press('Escape');
  await emptyPlan();
  await window.click('#tostudio');
  await until(placed, 'casparcg');
  assert.equal(await window.innerText('#saved'), '');
  assert.equal(await untouched(), true, 'Studio was asked');
  await see('5e2 last place');
  // An adding that Studio has not confirmed comes before the last place.
  await window.keyboard.press('Escape');
  await draw({ ...await view(), unsettled: true });
  await window.click('#tostudio');
  await until(placed, 'studio');
  await window.keyboard.press('Escape');
  await drawReal();
  await window.click('#tostudio');
  await until(placed, 'casparcg');
  await window.focus('#to-casparcg');
  await window.keyboard.press('ArrowUp');
  assert.equal(await placed(), 'spx');
  assert.equal(await window.evaluate(() => document.activeElement.id), 'to-spx');
  await window.keyboard.press('ArrowUp');
  assert.equal(await placed(), 'studio');
  // Going away and back throws nothing away, and does not ask again.
  await window.waitForSelector('#account:visible');
  await window.waitForSelector('#studioplan button');
  await exportTo('pack');
  await exportTo('studio');
  assert.ok(await window.isVisible('#account'));
  // The picture shows the graphic as it stands now, also what was only typed below it, and nothing around it.
  await window.keyboard.press('Escape');
  const panel = window.frameLocator('#panels iframe[title="Strap"]');
  await panel.locator('.field[data-key="f0"] input').fill('Only on air');
  await panel.locator('.actions button:has-text("Update")').click();
  await until(() => window.frameLocator('#picture iframe[title="Strap"]').locator('#f0').innerText(), 'Only on air');
  // Once it is out, only Play stands out, as in Studio: Update brings nothing in.
  const strength = (word) => panel.locator(`.actions button:has-text("${word}")`).evaluate((button) => getComputedStyle(button).opacity);
  await panel.locator('.actions button:has-text("Stop")').click();
  await until(() => strength('Update'), '0.45');
  assert.equal(await strength('Play'), '1');
  await see('5f0 out');
  await panel.locator('.actions button:has-text("Play")').click();
  await until(() => strength('Update'), '1');
  // Such words cannot go to a graphic that is there already, and the summary says so.
  await exportTo('studio');
  await window.click('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")');
  await window.waitForSelector('#studioplan:has-text("What you typed in the fields of “Strap” does not go along")');
  await see('5f1 only typed');
  // They go along to a new production, also from a graphic that is not on the screen any more.
  await window.keyboard.press('Escape');
  // The other graphic is chosen in the same moment, before the panel's own look every quarter of a second.
  await panel.locator('.field[data-key="f0"] input').evaluate((input) => { input.value = 'Typed last'; input.dispatchEvent(new Event('input', { bubbles: true })); [...document.querySelectorAll('.actions button')].find((one) => one.textContent.includes('Update')).click(); });
  await window.locator('#strip button:has-text("Reporter")').evaluate((button) => button.click());
  await until(() => window.locator('#picture iframe').getAttribute('title'), 'Reporter');
  await exportTo('studio');
  await window.click('#studiowhere label:has-text("New rundown")');
  await window.fill('#production', 'Quiz three');
  await window.press('#production', 'Enter');
  await window.click('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")');
  await window.waitForSelector('#studioplan:has-text("press “Publish”")');
  assert.deepEqual(JSON.parse(fs.readFileSync(added, 'utf8')).cues.map(({ graphic, values }) => [graphic, values?.f0]), [['Strap', 'Typed last'], ['Reporter', undefined]]);
  await window.keyboard.press('Escape');
  await window.click('#strip button:has-text("Strap")');
  await until(() => window.frameLocator('#picture iframe[title="Strap"]').locator('#f0').innerText(), 'Typed last');
  await window.keyboard.press('Escape');
  const still = path.join(root, 'strap.png');
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ filePath }); }, still);
  await exportTo('still');
  await window.click('#still');
  await window.waitForSelector('#saved:has-text("Saved as strap.png")');
  const saved = await app.evaluate(({ nativeImage }, file) => { const image = nativeImage.createFromPath(file); return { ...image.getSize(), corner: image.toBitmap()[3], filled: image.toBitmap().some((byte, i) => i % 4 === 3 && byte === 255) }; }, still);
  assert.deepEqual(saved, { width: 1920, height: 1080, corner: 0, filled: true });
  if (pictures) fs.copyFileSync(still, path.join(pictures, '5f still.png'));
  assert.ok(await window.locator('#studio').evaluate((list) => list.scrollWidth <= list.clientWidth), 'the list of Studio is cut at the side');
  await window.keyboard.press('Escape');
}

/** A transition graphic becomes the movie that OBS or CasparCG plays over a cut. */
async function stinger() {
  const wipe = path.join(root, 'Stings', 'wipe');
  fs.cpSync(path.join(root, 'ready', 'wipe'), wipe, { recursive: true });
  fs.writeFileSync(path.join(wipe, 'agent.wav'), 'x');
  await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, path.dirname(wipe));
  await window.click('#home');
  await window.click('#folder');
  await until(async () => (await view()).project?.name, 'Stings');
  await until(async () => (await view()).graphics.length, 1);
  await exportTo('stinger');
  await window.selectOption('#sting [aria-label="Program"]', 'casparcg');
  await window.selectOption('#sting [aria-label="Frame rate of the show"]', '50i');
  // A sound that is longer than the movie would be cut off, so there is no movie.
  const sound = path.join(root, 'whoosh.wav');
  const seconds = (n) => { const data = Buffer.alloc(48_000 * 2 * n); const head = Buffer.alloc(44); head.write('RIFF'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); [[16, 16, 4], [1, 20, 2], [1, 22, 2], [48_000, 24, 4], [96_000, 28, 4], [2, 32, 2], [16, 34, 2]].forEach(([value, at, size]) => head.writeUIntLE(value, at, size)); head.write('data', 36); head.writeUInt32LE(data.length, 40); return Buffer.concat([head, data]); };
  fs.writeFileSync(sound, seconds(9));
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, sound);
  // The agent's own sound lies with the graphic and is offered by itself. The person takes another.
  await window.waitForSelector('#sting .sound:has-text("agent.wav")');
  await window.waitForSelector('#sting .heard:text-is("With sound")');
  await see('8a1 its own sound');
  await window.click('#sting button:has-text("Remove")');
  await window.waitForSelector('#sting .heard:text-is("This movie has no sound")');
  await see('8a2 no sound');
  await window.click('#sting button:has-text("Add a sound")');
  await window.waitForSelector('#sting .sound:has-text("whoosh.wav")');
  const movie = path.join(root, 'Wipe.mov');
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ filePath }); }, movie);
  await see('8a stinger');
  await window.click('#sting button:has-text("Save the movie")');
  await window.waitForSelector('#sting button:has-text("Stop")');
  await see('8b drawing');
  // It can be stopped, also when the list is closed.
  await window.keyboard.press('Escape');
  await window.waitForSelector('#drawing:has-text("Drawing")');
  await see('8b2 drawing, list closed');
  await window.click('#drawing button');
  await until(() => window.isVisible('#drawing'), false, 60);
  await window.click('#tostudio');
  await exportTo('stinger');
  await window.waitForSelector('#sting button:has-text("Save the movie")');
  assert.equal(await window.innerText('#stingtold'), '');
  await window.focus('#stingsave');
  await window.keyboard.press('Enter');
  await window.waitForSelector('#sting button:has-text("Stop")');
  await until(() => window.evaluate(() => document.activeElement.id), 'stingsave');
  // What came of it waits there for the person.
  await window.keyboard.press('Escape');
  await window.waitForSelector('#drawing:has-text("No stinger of “Wipe” yet")', { timeout: 120_000 });
  // In another project the note says nothing.
  for (const [name, noted] of [['From a friend', false], ['Stings', true]]) {
    await window.click('#home');
    await window.click(`#list li button:has-text("${name}")`);
    await until(async () => (await view()).project?.name, name);
    await until(() => window.isVisible('#drawing'), noted);
  }
  // What came of it opens by itself.
  await window.click('#tostudio');
  await window.waitForSelector('#sting .bad:has-text("The sound is 9000 ms")');
  assert.equal(await window.locator('#sting button:has-text("Let the agent repair it")').count(), 0, 'the sound is the person’s');
  assert.equal(fs.existsSync(movie), false);
  // The note goes when it was read.
  await window.waitForSelector('#drawing', { state: 'hidden' });
  assert.equal(await window.inputValue('#stingrate'), '50i', 'the list forgot what was chosen');
  await see('8c refused');
  await window.click('#sting button:has-text("Remove")');
  await window.waitForSelector('#sting button:has-text("Add a sound")');
  await window.click('#sting button:has-text("Save the movie")');
  await window.waitForSelector('#sting:has-text("Saved as Wipe.mov")', { timeout: 120_000 });
  await window.waitForSelector('#sting:has-text("CasparCG, on a 1080i5000 channel")');
  await window.click('#sting button:has-text("Copy the steps")');
  assert.match(await app.evaluate(({ clipboard }) => clipboard.readText()), /LOADBG 1-10 .* "Wipe"/);
  assert.ok(fs.statSync(movie).size > 100_000);
  await window.locator('#sting button:has-text("Copied")').scrollIntoViewIfNeeded();
  await see('8d stinger saved');
  // The next one opens there too, and Studio is not asked on the way.
  const second = path.join(root, 'Stings', 'sweep');
  await window.keyboard.press('Escape');
  fs.cpSync(wipe, second, { recursive: true });
  await window.click('#home');
  await window.click('#list li button:has-text("Stings")');
  await until(async () => (await view()).graphics.map(({ name }) => name).join(), 'sweep,wipe');
  await window.click('#strip button >> nth=0');
  await emptyPlan();
  await window.click('#tostudio');
  await until(placed, 'stinger');
  await window.waitForSelector('#stingsave:visible');
  assert.equal(await untouched(), true, 'Studio was asked');
  assert.ok(await window.locator('#studio').evaluate((list) => list.scrollWidth <= list.clientWidth), 'the list of Studio is cut at the side');
  await window.keyboard.press('Escape');
}

/** What a person brings: files, a table, templates, speech and a project of an earlier version. */
async function own() {
  await window.click('#strip button:has-text("Strap")');
  // A logo is pasted, a picture dropped, and a table chosen with the button.
  await hand('paste', 'Club logo.svg', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"/>');
  await window.waitForSelector('#given:has-text("Club logo.svg")');
  assert.equal(await window.inputValue('#given select'), 'logo');
  await hand('drop', 'Studio.png', 'image/png', 'x');
  await window.waitForSelector('#given:has-text("Studio.png")');
  await hand('drop', 'show.zip', 'application/zip', 'not a zip');
  await until(() => window.innerText('#notice'), 'show.zip: This ZIP cannot be opened. It may be damaged.');
  const table = path.join(root, 'guests.csv');
  const guests = (role) => fs.writeFileSync(table, `Nr,Name,Title\n1,Aino Mäki,Mayor\n2,Lee Taylor,${role}\n`);
  guests('Coach');
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, table);
  await window.click('#more');
  await window.click('#add button:has-text("Files")');
  await window.waitForSelector('#given:has-text("guests.csv")');
  await window.selectOption('#data [aria-label="Spreadsheet"]', { label: 'guests.csv' });
  await until(shown('#f0'), 'Aino Mäki');
  await window.selectOption('#data [aria-label="Row"]', '2');
  await until(shown('#f0'), 'Lee Taylor');
  await until(() => field('f1').inputValue(), 'Coach');
  guests('Head coach');
  await window.click('#data button:has-text("Refresh")');
  await until(() => field('f1').inputValue(), 'Head coach');
  await until(shown('#f1'), 'HEAD COACH');
  // A newer file with another name asks first, and then the same row comes from there.
  const newer = path.join(root, 'guests-evening.csv');
  fs.writeFileSync(newer, 'Nr,Name,Title\n2,Lee Taylor,Champion\n1,Aino Mäki,Mayor\n');
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, newer);
  await window.click('#more');
  await window.click('#add button:has-text("Files")');
  await window.waitForSelector('#given:has-text("1 graphic still follows guests.csv.")');
  assert.equal(await field('f1').inputValue(), 'Head coach');
  await see('6 newer file');
  await window.click('#given button:has-text("Use guests-evening.csv instead")');
  await until(() => field('f1').inputValue(), 'Champion');
  await until(shown('#f0'), 'Lee Taylor');
  await until(() => window.locator('#given:has-text("still follows")').count(), 0);
  await until(() => window.locator('#data [aria-label="Spreadsheet"]').evaluate((select) => select.selectedOptions[0].textContent), 'guests-evening.csv');
  await window.click('#more');
  await window.click('#add button:has-text("questions")');
  await window.waitForSelector('#given:has-text("Ask me questions first")');
  // One press, and the words come to where the cursor is.
  await window.fill('#message', 'Use these');
  await window.click('#transcribe');
  await until(() => window.evaluate(() => document.activeElement.id), 'message');
  await until(async () => fs.readFileSync(path.join(root, 'dictated.txt'), 'utf8'), 'pressed ');
  await see('6 material');
  await window.press('#message', 'Enter');
  await window.waitForSelector('.person:has-text("Club logo.svg")');
  await until(async () => (await view()).state, 'idle');
  await until(() => window.isVisible('#given'), false);

  // One Excel file for all graphics: it opens, a cell is typed, and Refresh brings it.
  await window.click('#strip button:has-text("Reporter")');
  const opened = path.join(root, 'opened.txt');
  fs.rmSync(opened, { force: true });
  await window.click('#data button:has-text("Spreadsheet for the show")');
  await window.waitForSelector('#data span:has-text("show.xlsx")');
  await until(async () => fs.existsSync(opened), true);
  const show = fs.readFileSync(opened, 'utf8');
  const zip = await JSZip.loadAsync(fs.readFileSync(show));
  const words = await zip.file('xl/sharedStrings.xml').async('string');
  const said = await field('f0').inputValue();
  assert.ok(words.includes(`>${said}<`), `${said} is not in the spreadsheet`);
  zip.file('xl/sharedStrings.xml', words.replace(`>${said}<`, '>Kim Virta<'));
  fs.writeFileSync(show, await zip.generateAsync({ type: 'nodebuffer' }));
  await see('6 spreadsheet for the show');
  await window.click('#data button:has-text("Refresh")');
  await until(() => field('f0').inputValue(), 'Kim Virta');
  await until(shown('#f0'), 'Kim Virta');
  await window.waitForSelector('#notice:has-text("Changed ")');
  await see('6 spreadsheet refreshed');
  await window.click('#undo');
  await until(shown('#f0'), said);

  // Escape goes back from the first screen to the same graphic, and a button there says so.
  await window.fill('#message', 'Not sent yet');
  await window.click('#home');
  await window.click('#settings');
  await until(() => window.innerText('#agents .row'), 'Stand-in\nSigned in');
  await see('9a settings');
  // Signing in to an agent always ends with a clear yes or no.
  const signs = async (says) => {
    await window.click('#agents button:has-text("Sign in")');
    await window.waitForSelector('#agents .row:has-text("Go on in the window that opened")');
    await until(async () => fs.existsSync(path.join(root, 'signing.txt')), true);
    fs.writeFileSync(path.join(root, 'signed.txt'), says);
    fs.rmSync(path.join(root, 'signing.txt'));
  };
  fs.writeFileSync(path.join(root, 'signed.txt'), 'no');
  await window.evaluate(() => window.creator.do('agents'));
  await window.waitForSelector('#agents .row:has-text("Not signed in")');
  await signs('no');
  await window.waitForSelector('#news:has-text("You are not signed in to Stand-in yet")');
  await signs('yes');
  await window.waitForSelector('#news:has-text("You are signed in to Stand-in")');
  await until(() => window.innerText('#agents .row'), 'Stand-in\nSigned in');
  await see('9c signed in to an agent');
  await window.click('#news button[aria-label="Close"]');
  assert.equal(await window.isVisible('#news'), false);
  await window.uncheck('#sounds');
  await until(async () => (await view()).sounds, false);
  await window.check('#sounds');
  // Two quick presses, and a view from between them that comes late: the box stays as it was pressed last.
  await until(async () => (await view()).sounds, true);
  await window.waitForTimeout(300);
  const between = { ...await view(), sounds: false };
  // Pressed and sent from the program itself, right after each other: it has to come before the program's own newer view.
  await app.evaluate(async ({ BrowserWindow }, late) => {
    const { webContents } = BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().startsWith('noacg-creator:'));
    await webContents.executeJavaScript(`{
      const box = document.getElementById('sounds');
      window.wentOff = 0;
      box.click();
      box.click();
      window.looking = setInterval(() => { if (!box.checked) window.wentOff += 1; }, 2);
    } null`);
    webContents.send('view', late);
  }, between);
  await window.waitForTimeout(500);
  assert.equal(await window.evaluate(() => { clearInterval(window.looking); return window.wentOff; }), 0);
  await window.keyboard.press('Escape');
  await window.click('#help');
  await window.click('#toprivacy');
  await window.waitForSelector('#privacy:has-text("What leaves this computer")');
  assert.deepEqual(await window.locator('#privacy a').evaluateAll((all) => all.map((one) => one.hostname || one.protocol)), ['help.openai.com', 'antigravity.google', 'x.ai', 'code.claude.com', 'opencode.ai', 'x.ai', 'noacg.studio', 'mailto:']);
  await see('9b privacy');
  await window.mouse.click(4, 300);
  await until(() => window.isVisible('#privacy'), false);
  await window.click('#help');
  await window.click('#toprivacy');
  await window.keyboard.press('Escape');
  await until(() => window.isVisible('#privacy'), false);
  await until(() => window.innerText('#goback'), 'Back to Evening news');
  await see('6b back');
  await window.keyboard.press('Escape');
  await until(async () => (await view()).project?.name, 'Evening news');
  await until(() => window.inputValue('#message'), 'Not sent yet');
  await until(() => window.getAttribute('#strip button:has-text("Reporter")', 'aria-pressed'), 'true');
  // On a slow computer the graphics come after the project, and the one that was open is still the one.
  const whole = await view();
  await window.click('#home');
  await until(async () => (await view()).project ?? null, null);
  await draw({ ...whole, opening: true, graphics: [] });
  await draw(whole);
  await until(() => window.getAttribute('#strip button:has-text("Reporter")', 'aria-pressed'), 'true');
  await drawReal();
  await window.click('#goback');
  await until(async () => (await view()).project?.name, 'Evening news');
  await until(() => window.getAttribute('#strip button:has-text("Reporter")', 'aria-pressed'), 'true');
  await window.fill('#message', '');
  await exportTo('studio');
  await window.waitForSelector('#openstudio:has-text("Quiz three")');
  await window.keyboard.press('Escape');
  assert.equal((await view()).project?.name, 'Evening news');

  // Another project starts from templates, and a third from an earlier test version.
  await window.click('#home');
  await window.waitForSelector('#earlier button:has-text("Old show")');
  await window.waitForTimeout(300);
  await see('7 projects');
  await window.click('#newproject');
  await window.fill('#name', 'Sports day');
  await window.click('#new button');
  await window.waitForSelector('#starts');
  await see('8 empty');
  // An example goes into the message, and nothing is sent.
  await window.click('#examples button:has-text("lower third")');
  await until(() => window.inputValue('#message'), 'A lower third for the host and guests of a talk show');
  await until(async () => (await view()).state, 'idle');
  await window.fill('#message', '');
  // A picture that is refused at first comes a little later by itself.
  await app.evaluate(({ net }) => {
    const { fetch } = net;
    let refused = 0;
    net.fetch = (at, ...more) => {
      if (!String(at).endsWith('/qz13.jpg')) return fetch.call(net, at, ...more);
      refused += 1;
      return Promise.resolve(refused === 1 ? new Response('', { status: 403 }) : new Response(Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (one) => one.charCodeAt(0))));
    };
  });
  await window.click('#starts button:has-text("Templates")');
  await window.waitForSelector('#kits img[data-design="qz13"]:not([hidden])');
  await window.waitForTimeout(500);
  await see('9 templates');
  await window.click('#kits .grid button:has-text("Sports")');
  for (const box of await window.locator('#kits input:not([value="st01"])').all()) await box.setChecked(false);
  await until(() => window.innerText('#kits .first'), 'Add 1');
  await window.waitForTimeout(500);
  await see('10 kit');
  await window.click('#kits .first');
  await until(async () => (await view()).graphics.map((one) => one.name).join(), 'standings');
  fs.writeFileSync(table, 'Team,Points\nHome United,12\nAway City,9\n');
  await hand('paste', 'league.csv', 'text/csv', fs.readFileSync(table, 'utf8'));
  await window.selectOption('#data [aria-label="Spreadsheet"]', { label: 'league.csv' });
  await until(async () => (await graphicFrame().locator('body').innerText()).includes('HOME UNITED'), true);
  await until(async () => (await view()).busy, null);
  await window.waitForTimeout(2500);
  // A pasted table has no file, so it becomes one that the person can open and read again.
  await window.click('#data button:has-text("Open")');
  await window.waitForSelector('#data button:has-text("Refresh")');
  assert.match(fs.readFileSync(path.join(root, 'opened.txt'), 'utf8'), /Spreadsheets.*league\.xlsx$/);
  // Nobody wrote a message here, and the check of that edit still has a word.
  await window.waitForSelector('#state.good:has-text("Checked, no problem found")');
  await see('11 standings');
  // A table has no states, so it cannot say that it is off air. Its last press does, and Refresh leaves it on.
  const onAir = () => graphicFrame().locator('body').evaluate((body) => [...body.querySelectorAll('*')].some((one) => !one.children.length && /home united/i.test(one.textContent) && one.checkVisibility({ opacityProperty: true, visibilityProperty: true })));
  const its = window.frameLocator('#panels iframe');
  const off = () => window.frames().find((one) => one.url().includes('controlpanel.html')).evaluate(() => document.body.classList.contains('creator-off'));
  await until(onAir, true);
  await its.locator('.actions button:has-text("Stop")').click();
  await until(off, true);
  await until(onAir, false);
  await its.locator('.actions button:has-text("Play")').click();
  await until(off, false);
  await until(onAir, true);

  await window.click('#home');
  await window.click('#earlier button:has-text("Old show")');
  await until(async () => (await view()).project?.name, 'Old show');
  await until(async () => await shown('#f0')() !== 'not on air' && (await shown('#f0')()).length > 0, true);
  await until(async () => (await window.locator('#data option:checked').allInnerTexts()).join(), 'people.csv,Maya');
  await see('12 earlier');
  await window.click('#home');
  await window.waitForSelector('#list button:has-text("Old show")');
  assert.equal(await window.isVisible('#earlier'), false);
}

/** A new computer: Creator opens with a small finished show, also while the site cannot be reached.
 *  Its color changes in all graphics at once, and Basics stands on the canvas of an empty project. */
async function firstShow(kept, site) {
  const fresh = path.join(root, 'new computer');
  fs.cpSync(kept, path.join(fresh, 'data', 'page'), { recursive: true });
  fs.writeFileSync(path.join(fresh, 'no-agent'), '');
  // The browser that makes the graphics does not start at first. Then the window says so, and one press tries again.
  fs.writeFileSync(path.join(fresh, 'no-browser.txt'), '');
  await open({ CREATOR_TEST: fresh, CREATOR_FIRST: 'show', NOACG_URL: site });
  await window.click('#without');
  await window.waitForSelector('#notice:has-text("did not start") button:text-is("Try again")');
  // Who comes back from closing other programs still finds it.
  await window.evaluate(() => window.dispatchEvent(new Event('focus')));
  await window.waitForTimeout(500);
  assert.equal(await window.isVisible('#notice button:text-is("Try again")'), true);
  assert.equal(await window.isVisible('#newproject'), true);
  await see('9a the first show did not come');
  fs.rmSync(path.join(fresh, 'no-browser.txt'));
  await window.click('#notice button');
  await window.waitForSelector('#strip button:has-text("Thank you")', { timeout: 60_000 });
  // Nobody can make anything there without an agent, and one button says so. The others have their whole name.
  await window.waitForSelector('#noagent:has-text("With an agent, you say here what to make or change.")');
  for (const button of await window.locator('#write button:visible, #nobody').all()) assert.ok(await button.evaluate((one) => [one, ...one.querySelectorAll('span')].every((part) => part.scrollWidth <= part.clientWidth + 1)), 'a button is cut');
  await see('9a0 no agent yet');
  await window.click('#nobody');
  await window.click('#options button:text-is("Install")');
  await window.waitForSelector('#options .steps');
  await see('9a1 getting one from there');
  await window.keyboard.press('Escape');
  fs.rmSync(path.join(fresh, 'no-agent'));
  await window.evaluate(() => window.dispatchEvent(new Event('focus')));
  await until(() => window.isVisible('#noagent'), false);
  const { project: { name }, graphics } = await view();
  assert.deepEqual([name, graphics.map(({ title }) => title)], ['My first show', ['Starting soon', 'Title', 'Corner', 'Name', 'Two names', 'Topic', 'List', 'Thank you']]);
  const show = path.join(fresh, 'documents', name);
  const colors = (at) => [...new Set(fs.readdirSync(at, { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => /--accent: ([^;]+)/.exec(fs.readFileSync(path.join(at, one.name, 'css', 'template.css'), 'utf8'))[1]))];
  await see('9a the first show');
  await smallWindows();
  // The controls of this graphic come a moment later. The tabs stay under the mouse till it leaves them, and then the controls get their room.
  const top = () => window.locator('#totune').evaluate((one) => one.getBoundingClientRect().top);
  const room = () => window.locator('#panels').evaluate((one) => one.style.getPropertyValue('--panel'));
  const choose = (title) => window.locator(`#strip button:has-text("${title}")`).first().evaluate((one) => one.click());
  await until(async () => await room() !== '', true);
  await window.hover('#totune');
  const had = await room();
  // A slow machine can need longer than they wait, so what is kept is when they moved.
  await window.evaluate(() => { const at = performance.now(); new MutationObserver((_, all) => { window.movedAfter = performance.now() - at; all.disconnect(); }).observe(document.querySelector('#panels'), { attributeFilter: ['style'] }); });
  await choose('Topic');
  await until(() => window.evaluate(() => window.movedAfter > 1400), true);
  await choose('Starting soon');
  await until(room, had);
  await choose('Topic');
  await window.hover('#message');
  await until(async () => await room() === had, false);
  // One that was chosen before has its room at once.
  const topic = await room();
  await choose('List');
  await until(async () => await room() === topic, false);
  await choose('Topic');
  assert.equal(await room(), topic);
  // The row is one place for the keyboard: the picture, its box and its bin, and then the plus. The arrow keys go along it, and what
  // they come to is wholly in view.
  const at = () => window.evaluate(() => document.activeElement.id);
  const folder = Object.fromEntries((await view()).graphics.map(({ title, name }) => [title, name]));
  await window.focus('#large');
  for (const expected of [`see-${folder.Topic}`, `pick-${folder.Topic}`, `bin-${folder.Topic}`, 'another']) { await window.keyboard.press('Tab'); assert.equal(await at(), expected); }
  await window.keyboard.press('Home');
  assert.equal(await at(), `see-${folder['Starting soon']}`);
  const inView = () => window.evaluate(() => { const [one, row, plus] = [document.activeElement.closest('.t'), document.getElementById('strip'), document.getElementById('another')].map((each) => each.getBoundingClientRect()); return one.left >= row.left && one.right <= plus.left; });
  for (const title of ['Title', 'Corner', 'Name', 'Two names', 'Topic', 'List', 'Thank you']) { await window.keyboard.press('ArrowRight'); assert.equal(await at(), `see-${folder[title]}`); assert.ok(await inView(), title); }
  await window.keyboard.press('ArrowLeft');
  await window.keyboard.press('Enter');
  await until(() => window.getAttribute(`[id="see-${folder.List}"]`, 'aria-pressed'), 'true');
  assert.equal(await at(), `see-${folder.List}`);
  // A right click duplicates a graphic. The copy stands beside it and comes to the front, and Undo takes it away.
  await window.click('#strip button:has-text("Topic")', { button: 'right' });
  await see('9a the menu of a graphic');
  await window.click('#duplicate');
  await until(async () => (await view()).graphics.map(({ title }) => title).join(), 'Starting soon,Title,Corner,Name,Two names,Topic,Topic 2,List,Thank you');
  await until(() => window.locator('#strip [aria-pressed=true]').innerText(), 'Topic 2');
  await see('9a duplicated');
  await until(() => window.getAttribute('#undo', 'title'), 'Duplicate Topic');
  await window.click('#undo');
  await until(async () => (await view()).graphics.length, 8);
  // A small picture is dragged to another place, and goes back with Esc. The one that is on the picture stays there.
  const inRow = async () => (await window.locator('#strip [data-place]').evaluateAll((all) => all.map((one) => one.dataset.place))).join();
  const was = 'Starting soon,Title,Corner,Name,Two names,Topic,List,Thank you';
  await until(inRow, was);
  const middle = async (title) => { const { x, y, width } = await window.locator(`#strip [data-place="${title}"]`).boundingBox(); return [x + width / 2, y + 30]; };
  await window.click('#strip button:has-text("Starting soon")');
  const drag = async () => {
    await window.mouse.move(...await middle('Corner'));
    await window.mouse.down();
    const [x, y] = await middle('Title');
    await window.mouse.move(x - 10, y, { steps: 8 });
    await until(inRow, 'Starting soon,Corner,Title,Name,Two names,Topic,List,Thank you');
  };
  // A press that ends outside the row is no drag later.
  await window.mouse.move(...await middle('Corner'));
  await window.mouse.down();
  const [x, y] = await middle('Corner');
  await window.mouse.move(x, y + 250, { steps: 4 });
  await window.mouse.up();
  await window.mouse.move(x, y);
  await window.mouse.move(...await middle('Name'), { steps: 4 });
  assert.equal(await inRow(), was);
  await drag();
  await see('9a a small picture is dragged');
  await window.keyboard.press('Escape');
  await window.mouse.up();
  assert.equal(await inRow(), was);
  await drag();
  await window.mouse.up();
  const titlesNow = async () => (await view()).graphics.map(({ title }) => title).join();
  await until(titlesNow, 'Starting soon,Corner,Title,Name,Two names,Topic,List,Thank you');
  await until(() => window.getAttribute('#undo', 'title'), 'Order of the graphics');
  assert.equal(await window.locator('#strip [aria-pressed=true]').innerText(), 'Starting soon');
  // By key one place along, and the keyboard stays with it.
  await window.locator('#strip [data-place="Corner"] > button').first().focus();
  await window.keyboard.press('Alt+ArrowLeft');
  await until(titlesNow, 'Corner,Starting soon,Title,Name,Two names,Topic,List,Thank you');
  await until(inRow, 'Corner,Starting soon,Title,Name,Two names,Topic,List,Thank you');
  assert.equal(await at(), `see-${folder.Corner}`);
  await see('9a another order');
  await window.click('#undo');
  await until(titlesNow, 'Starting soon,Corner,Title,Name,Two names,Topic,List,Thank you');
  await window.click('#undo');
  await until(inRow, was);
  // After the mouse no small picture has the keyboard, so the space bar plays.
  await window.click('#strip button:has-text("Topic")');
  assert.equal(await window.evaluate(() => document.activeElement === document.body), true);
  await window.click('#totune');
  await window.waitForSelector('#everywhere:has-text("In all 8 graphics") input:checked');
  await window.fill('#rows input[type=color] >> nth=0', '#7b2cbf');
  await until(async () => colors(show).join(), '#7b2cbf');
  await until(() => window.getAttribute('#undo', 'title'), 'Your color: #7b2cbf in 8 graphics');
  await window.click('#undo');
  await until(async () => colors(show).join(), '#0c5a49');
  await window.uncheck('#everywhere input');
  await window.fill('#rows input[type=color] >> nth=0', '#7b2cbf');
  await until(async () => colors(show).sort().join(), '#0c5a49,#7b2cbf');
  // No other graphic has this color any more, and the letters on the plate follow it without a new start.
  await window.waitForSelector('#everywhere:has-text("In all graphics with the same color")');
  await window.fill('#rows input[type=color] >> nth=0', '#ffee88');
  await until(() => graphicFrame().locator('.topic-top').evaluate((plate) => getComputedStyle(plate).color), 'rgb(19, 32, 28)');
  await see('9b one color for all');

  // The next project is empty, and Basics is one press away.
  await window.click('#home');
  await window.waitForSelector('#list button:has-text("My first show")');
  await window.click('#newproject');
  await window.fill('#name', 'Harbour');
  await window.click('#new button');
  await window.waitForSelector('#basics .drawn');
  await see('9c Basics on an empty canvas');
  await window.click('#basics');
  await window.waitForSelector('#kits .first:has-text("Add 8")');
  // A click outside closes it, until something was chosen.
  await window.mouse.click(4, 300);
  await until(() => window.isVisible('#kits'), false);
  await window.click('#basics');
  await window.check('#kits [aria-label="Red"]');
  await until(() => window.inputValue('#kits .look select'), 'Outfit');
  await until(() => window.evaluate(() => [...document.fonts].some(({ family, status }) => family === 'Outfit' && status === 'loaded')), true);
  await window.selectOption('#kits .look select', 'Sora');
  await window.check('#kits [aria-label="Yellow on dark"]');
  await window.mouse.click(4, 300);
  assert.equal(await window.inputValue('#kits .look select'), 'Sora');
  await window.waitForTimeout(300);
  await see('9d Basics');
  for (const box of await window.locator('#kits [type=checkbox]:not([value="basics/name"], [value="basics/title"], [value="basics/start"])').all()) await box.uncheck();
  await window.click('#kits .first:has-text("Add 3")');
  await until(async () => (await view()).graphics.map(({ title }) => title).toSorted().join(), 'Name,Starting soon,Title', 60);
  assert.equal(await window.isVisible('#basics'), false);
  // A running clock is not a text to type into. The title beside it is.
  await window.click('#strip button:has-text("Starting soon")');
  await press('#f1');
  await until(() => window.isVisible('#text'), true);
  assert.equal(await window.inputValue('#text'), 'The Harbour Hour');
  await press('.starting-soon-clock');
  await until(async () => [await window.isVisible('#typeface'), await window.isVisible('#text')].join(), 'true,false');
  await see('9e the clock');
  await sameWords();
  assert.deepEqual(colors(path.join(fresh, 'documents', 'Harbour')), ['#ffd21f']);
  await app.close();
  return fs.readdirSync(show, { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => path.join(show, one.name));
}

try {
  if (pictures) fs.mkdirSync(pictures, { recursive: true });
  const [, reporter] = await Promise.all([graphic('lower-third', 'Strap'), graphic('reporter', 'Reporter'), graphic('upright', 'Reporter upright', '--resolution', '1080x1920'), graphic('wipe', 'Wipe', '--type', 'transition'), rankedTable()]);
  const part = (...name) => fs.readFileSync(path.join(reporter, ...name), 'utf8');
  const id = '0008065d-8af7-42e6-a51c-0da2ff6ffb4e';
  fs.mkdirSync(path.join(root, 'old', id), { recursive: true });
  fs.writeFileSync(path.join(root, 'old', id, '0000000001.json'), JSON.stringify({
    id, title: 'Old show', rev: 1, updated: Date.now(),
    graphics: [{ id: 'one', template: { name: 'Reporter', type: 'lower-third', html: part(fs.readdirSync(reporter).find((one) => one.endsWith('.html') && one !== 'controlpanel.html')), css: part('css', 'template.css'), js: part('js', 'template.js') } }],
    tables: [{ name: 'people', columns: [{ key: 'a', label: 'Nr' }, { key: 'b', label: 'Name' }], rows: [{ id: 'r', values: { a: '1', b: 'Maya' } }], selected: 'r', links: [{ graphicId: 'one', field: 'f0', column: 'b' }] }],
  }));
  fs.writeFileSync(path.join(root, 'no-agent'), '');
  fs.writeFileSync(path.join(root, 'slow.txt'), '');
  await open();

  // Without an agent the first screen is the one to sign in on, and it sees by itself when one was installed.
  const focused = () => window.evaluate(() => document.activeElement.id || document.activeElement.textContent);
  const comeBack = () => window.evaluate(() => window.dispatchEvent(new Event('focus')));
  // On a slow computer it comes before the agents have answered. The keyboard goes on to their button when that is there.
  await until(focused, 'without');
  fs.rmSync(path.join(root, 'slow.txt'));
  await window.waitForSelector('#needed #agents .row:has-text("Stand-in is not installed. Needs a test")');
  assert.equal(await window.isVisible('#projects'), false);
  await until(focused, 'Install');
  await see('0a not installed');
  // The line for this computer opens under it, and goes to the clipboard.
  await window.keyboard.press('Enter');
  await until(focused, 'Copy');
  await window.keyboard.press('Enter');
  await window.waitForSelector('#needed .steps button:has-text("Copied")');
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), 'echo "stand-in" | sh');
  await see('0a1 how to get it');
  await window.click('#needed button:text-is("Install")');
  await until(() => window.locator('#needed .steps').count(), 0);
  await window.focus('#needed button:text-is("Install")');
  // Everything there works without a mouse, also the way past it and back.
  await window.keyboard.press('Tab');
  await until(focused, 'Look again');
  await window.keyboard.press('Tab');
  await until(focused, 'without');
  await until(() => window.innerText('#without'), 'Continue without an agent');
  await window.keyboard.press('Enter');
  await until(focused, 'newproject');
  await see('0b without an agent');
  await window.click('#tosignin');
  await until(focused, 'Install');
  await window.keyboard.press('Escape');
  await until(focused, 'newproject');
  await window.click('#tosignin');
  fs.writeFileSync(path.join(root, 'signed.txt'), 'no');
  fs.rmSync(path.join(root, 'no-agent'));
  await comeBack();
  await window.waitForSelector('#needed button:has-text("Sign in")');
  await until(focused, 'Sign in');
  await see('0c sign in');
  // Held down, the key does not press what comes next in its place.
  await window.keyboard.press('Escape');
  await window.focus('#tosignin');
  for (let left = 3; left; left -= 1) await window.keyboard.down('Enter');
  await window.keyboard.up('Enter');
  await until(focused, 'Sign in');
  assert.equal(fs.existsSync(path.join(root, 'signing.txt')), false);
  await app.context().setOffline(true);
  await window.waitForSelector('#tip:has-text("There is no internet now")');
  await see('0d no internet');
  await app.context().setOffline(false);
  await until(() => window.isVisible('#tip'), false);
  // One that did not work leaves the page and the keyboard where they were.
  const signs = async (says) => {
    await window.keyboard.press('Enter');
    await window.waitForSelector('#needed .row:has-text("Go on in the window that opened")');
    await until(async () => fs.existsSync(path.join(root, 'signing.txt')), true);
    fs.writeFileSync(path.join(root, 'signed.txt'), says);
    fs.rmSync(path.join(root, 'signing.txt'));
  };
  await signs('no');
  await window.waitForSelector('#news:has-text("You are not signed in to Stand-in yet")');
  await until(focused, 'Sign in');
  await signs('yes');
  await until(focused, 'newproject');
  await until(() => window.locator('#needed .row').count(), 0);
  assert.equal(await window.isVisible('#tosignin'), false);
  await see('0e projects');
  // Enter asks for the name, Escape takes that back, and Enter again makes the project.
  await window.keyboard.press('Enter');
  await until(focused, 'name');
  await window.keyboard.press('Escape');
  await until(focused, 'newproject');
  await window.click('#newproject');
  await window.fill('#name', 'Evening news');
  await window.click('#new button');
  await window.waitForSelector('#work');
  await until(() => window.evaluate(() => document.activeElement.id), 'message');
  await say('Make a lower third');
  // While it works something turns, in the chat and above the picture, and only the end says "Done".
  await window.waitForSelector('#now:has-text("Stand-in: ")');
  await window.waitForSelector('#state.now');
  await see('1a working');
  await window.waitForSelector('#state.good:has-text("Done")');
  assert.equal(await window.isVisible('#now'), false);
  // All is well, so the chat has one line, and what was done stands behind it.
  assert.equal(await window.isVisible('text=Looked at the result'), false);
  await window.click('#talk .well summary');
  await window.waitForSelector('text=Looked at the result');
  await window.waitForSelector('text=Changed Strap');
  await window.click('#talk .well summary');
  await until(async () => (await view()).state, 'idle');
  const made = files(strap);
  await until(async () => await shown('#f0')() !== 'not on air', true);
  const name = await shown('#f0')();
  await until(() => field('f0').inputValue(), name);
  await see('1 made');

  // Once a graphic is there, one question about what the person will work with.
  await window.click('#talk .done:has-text("Do the buttons work for you too?") button:has-text("Change them")');
  await until(() => window.inputValue('#message'), `Change the buttons of “${(await view()).graphics[0].title}”: `);
  await see('1b2 the buttons');
  await window.fill('#message', '');
  // And one press for its movement.
  const better = window.locator('#talk .done button:has-text("Better movement")');
  await better.waitFor();
  await see('1b3 better movement');
  const answers = await window.locator('#talk .done').count();
  // Pressed twice, it asks once. While work begins, the graphics may not be read yet.
  const [{ title: moved }] = (await view()).graphics;
  await better.dblclick();
  await window.waitForSelector(`#talk .person:has-text("Make the movement of “${moved}” better: how it comes in")`);
  await until(() => window.locator('#talk .done').count(), answers + 1);
  await until(() => better.count(), 0);
  assert.equal(await window.locator('#talk .person:has-text("Make the movement of")').count(), 1);
  await another();

  // Its thinking is there to read along, and one line afterwards.
  await say('Think until it was seen');
  await window.waitForSelector('#talk > .thought:has-text("Blue fits a morning.")');
  await see('1a2 thinking');
  // Agents try again for minutes when the connection is gone, without a word about it.
  await window.context().setOffline(true);
  await window.waitForSelector('#now:has-text("waits for the internet connection")');
  await see('1a3 no connection');
  await window.context().setOffline(false);
  // How long it works, and which graphic changed last. A change is a sign of life: only without one it says that nothing was heard.
  const works = await view();
  const ago = (minutes) => Date.now() - minutes * 60_000 - 1000;
  const changed = (minutes, more) => draw({ ...works, since: ago(7), quiet: ago(5), latest: { at: ago(minutes), name: 'lower-third' }, ...more });
  await changed(1);
  await window.waitForSelector('#far:has-text("7 min on your message. Last change: “Strap”, 1 min ago")');
  assert.doesNotMatch(await window.textContent('#now'), /nothing heard/);
  await see('1a4 how long');
  // What a picture is for, when that is known.
  for (const [about, words] of [[{ graphic: 'lower-third' }, 'checking how “Strap” looks'], [{ file: 'Logo.png' }, 'looking at your picture “Logo.png”'], [{ graphic: null }, 'checking how its work looks'], [null, 'looking at a picture']]) {
    await changed(1, { doing: 'Looking at a picture', about });
    await window.waitForSelector(`#now:text-is("Stand-in: ${words}")`);
    assert.match(await window.textContent('#far'), about?.graphic ? /message\. Last change 1 min ago$/ : /message\. Last change: “Strap”, 1 min ago$/);
  }
  await changed(4);
  await window.waitForSelector('#now:has-text("nothing heard for 4 minutes")');
  await see('1a5 nothing heard');
  await drawReal();
  fs.writeFileSync(path.join(root, 'memory.json.seen'), '');
  // What it thought on its way is one press away, and not in between.
  const way = window.locator('#talk .fold').last();
  await until(() => way.textContent(), 'How it was made');
  assert.equal(await window.locator('#talk > details:has-text("What it thought")').count(), 0);
  await way.click();
  await window.waitForSelector('#talk > details:has-text("What it thought")');
  await way.click();
  await until(async () => (await view()).state, 'idle');

  await say('Paint a stage');
  await until(() => window.evaluate(() => document.querySelector('#talk .made')?.naturalWidth > 0), true);
  await until(async () => (await view()).state, 'idle');

  // A link reads as its words, and a file on the disk is no link.
  await say('Where is it from');
  await until(async () => (await window.locator('#talk .agent').last().innerText()).trim(), 'From the museum and https://example.org/c. See index.html.');
  assert.deepEqual(await window.locator('#talk .agent').last().locator('a').evaluateAll((all) => all.map((one) => one.href)), ['https://example.org/a_(b)', 'https://example.org/c']);
  await until(async () => (await view()).state, 'idle');

  // A file that is written again with the same words is no change, so nobody has to look at it.
  await say('Save the same again');
  await window.waitForSelector('text=It is as it was.');
  await until(async () => (await view()).state, 'idle');
  await until(() => window.locator('#talk .done').last().innerText().then((said) => said.trim()), 'Done');

  await say('Show a table');
  await until(() => window.locator('#talk .agent table').last().evaluate((table) => [...table.rows].map((row) => [...row.cells].map((cell) => cell.innerText).join('/')).join(' ')), 'Name/Role Aino/Host | Guest Lee/');
  // Between two lines of ``` everything stays as it is.
  await until(() => window.locator('#talk .agent').last().evaluate((all) => [...all.querySelectorAll('pre, p:last-child')].map((one) => one.textContent).join('/')), 'echo `hello`\n\nls/All.');
  await until(async () => (await view()).state, 'idle');

  // A press beside the text of the message is a press on the message.
  await window.evaluate(() => document.activeElement.blur());
  await window.click('#write', { position: { x: 5, y: 5 } });
  assert.equal(await window.evaluate(() => document.activeElement.id), 'message');

  // How far it may go is told to the agent with the message, and stays with the project.
  // A small screen shows the style as an icon, so its name is read.
  await window.click('#style');
  assert.deepEqual(await window.locator('#styles label').allInnerTexts(), ['Normal', 'Extra', 'Over the top']);
  assert.equal(await window.isChecked('#styles input[value="Normal"]'), true);
  await window.click('#styles label:has-text("Over the top")');
  await until(() => window.getAttribute('#style', 'aria-label'), 'Style and house rules: Over the top');
  await see('1b style');
  await window.keyboard.press('Escape');

  // Auto is on from the start. One short line tells what the agent may do, and the rest is a press away. One click changes it.
  assert.equal(await window.innerText('#rule'), 'Works by itself. Check its facts.');
  await window.click('#ask');
  await until(() => window.getAttribute('#ask', 'aria-checked'), 'true');
  // It offers its models when its list is opened.
  assert.equal(await window.innerText('#rule'), 'Asks before some steps. Check its facts.');
  const places = () => window.evaluate(() => ['write', 'talk', 'doing', 'steps'].map((id) => { const { top, height } = document.getElementById(id).getBoundingClientRect(); return [id, top, height]; }));
  const stands = await places();
  await window.click('#morerules');
  await window.waitForSelector('#rules p:has-text("Its own settings can let it do more")');
  assert.match(await window.innerText('#rules'), /makes graphics without asking. It asks before every command/);
  assert.deepEqual(await places(), stands);
  await see('1b2 more');
  await window.keyboard.press('Escape');
  await until(() => window.isVisible('#rules'), false);
  // Whatever stands there, for every agent and state, it is one line and moves nothing.
  const real = await view();
  for (const change of [{ brief: 'Works by itself.' }, { brief: 'Asks before some steps.' }, { brief: 'Asks before every command.' }, { autoMissing: true }, { pays: 'key', brief: 'Asks before every command.' }]) for (const state of ['idle', 'working']) for (const asks of [false, true]) {
    await draw({ ...real, state, asks, ...(state === 'working' && { since: Date.now() - 1_900_000, quiet: Date.now() - 1_500_000, latest: { at: Date.now() - 1_500_000, name: 'lower-third' } }), agents: real.agents.map((one) => (one.id === real.agent ? { ...one, ...change } : one)) });
    await window.waitForTimeout(60);
    assert.deepEqual([await places(), await window.evaluate(() => { const at = document.getElementById('rule'); return [at.scrollWidth <= at.clientWidth, at.getClientRects().length, at.offsetHeight < 24]; })], [stands, [true, 1, true]], `${JSON.stringify(change)} ${state} ${asks}: ${await window.innerText('#rule')}`);
  }
  await drawReal();
  await window.click('#agent');
  // The agent's "Default" stands there under the name of its model, and what is chosen shows without opening the list.
  await window.waitForSelector('#who:has-text("For complex work. Stand-in recommends it for your account.")');
  assert.deepEqual(await window.locator('#model option').allInnerTexts(), ['Large 3 (recommended)', 'Small']);
  await until(() => window.innerText('#agent'), 'Large 3');
  await see('1c model');
  await window.selectOption('#model', 'small');
  await until(() => window.innerText('#agent'), 'Small');
  await see('1c agent');
  await window.keyboard.press('Escape');

  // The agent asks something itself. What is written meanwhile goes out afterwards.
  await say('Ask me');
  await window.waitForSelector('.question.open .asks');
  await window.fill('#message', 'Which model');
  await window.press('#message', 'Enter');
  await window.waitForSelector('.later');
  await see('1d asked');
  await window.click('.asks button:has-text("Blue")');
  await window.waitForSelector('.agent:has-text("Blue")');
  await window.waitForSelector('.agent:has-text("small")');
  await until(() => window.locator('.later').count(), 0);

  // A question that is skipped keeps its words.
  await say('Ask me');
  await window.click('.asks button:has-text("Skip"), .question.open button:has-text("Skip")');
  await window.waitForSelector('.question:not(.open):has-text("Skipped")');
  await until(async () => (await view()).state, 'idle');
  await see('1e skipped');

  // A question waits, and the answer is no.
  const outside = path.join(root, 'outside.txt');
  await say(`Write hello into the file ${outside}. It is outside`);
  await window.waitForSelector('text=Waiting for your answer');
  assert.equal((await view()).state, 'waiting');
  assert.equal(await window.isDisabled('#undo'), true);
  await see('2 question');
  await window.waitForSelector('#state:has-text("waits for your answer")');
  // The question waits while the person looks at the settings, the list and another project.
  await window.click('#settings');
  await window.keyboard.press('Escape');
  await window.click('#home');
  await window.waitForSelector('#list button:has-text("Waits for your answer")');
  await see('2b list');
  await window.click('#newproject');
  await window.fill('#name', 'Meanwhile');
  await window.click('#new button');
  await window.waitForSelector('#others button:has-text("Evening news")');
  await see('2c another project');
  await window.click('#others button');
  await until(async () => (await view()).project?.name, 'Evening news');
  await window.click('text=Don’t allow');
  await window.waitForSelector('text=Not allowed');
  await until(async () => (await view()).state, 'idle');
  assert.ok(JSON.parse(fs.readFileSync(path.join(root, 'memory.json'), 'utf8')).some((part) => part.includes('TOTALLY OVER THE TOP')));
  assert.equal(fs.existsSync(outside), false);

  // The work ends while the person is in another project: a small message says so, and leads back.
  await say('Think longer');
  await until(async () => (await view()).state, 'working');
  await window.click('#home');
  await window.click('#list button:has-text("Meanwhile")');
  await window.waitForSelector('#news button:has-text("Stand-in is done")');
  await see('2d a message');
  await window.click('#news button:has-text("Stand-in is done")');
  // What is typed goes to the project that the page shows, which can come a moment later.
  await until(() => window.innerText('#title'), 'Evening news');

  // A question in plain words ends its work. That is not "Done", and the list says so too.
  await say('Plan a map');
  await window.waitForSelector('#state.ask:has-text("Stand-in waits for your answer")');
  await window.waitForSelector('#talk .did.ask:has-text("waits for your answer")');
  await see('2e asked in words');

  // Another program puts a second graphic beside it. Nothing below may touch it.
  bring(reporter, path.join(project, 'reporter'));
  await say('Hello');
  await window.waitForSelector('text=Changed outside Creator: Reporter');
  // Removed and made again, as an agent does it with a command: the picture follows the new folder.
  fs.rmSync(path.join(project, 'reporter'), { recursive: true });
  bring(reporter, path.join(project, 'reporter'));
  await until(async () => (await view()).state, 'idle');
  await say('Hello again');
  await window.waitForSelector('text=Hello again');
  await until(async () => (await view()).state, 'idle');
  // The window looks at the folder a moment after the last change.
  await until(async () => (await view()).graphics.some((one) => one.name === 'reporter'), true);
  const { stamp } = (await view()).graphics.find((one) => one.name === 'reporter');
  fs.appendFileSync(path.join(project, 'reporter', 'css', 'template.css'), '\n');
  await until(async () => (await view()).graphics.find((one) => one.name === 'reporter').stamp > stamp, true);
  const untouched = files(path.join(project, 'reporter'));
  await window.click('#strip button:has-text("Strap")');

  await until(shown('#f0'), name);
  await press('#f0');
  await window.waitForSelector('#bar');
  await window.fill('#text', 'Anna Virtanen');
  await window.press('#text', 'Enter');
  await until(shown('#f0'), 'Anna Virtanen');
  await until(() => field('f0').inputValue(), 'Anna Virtanen');
  await window.locator('#color').evaluate((input) => { input.value = '#ff8800'; input.dispatchEvent(new Event('change', { bubbles: true })); });
  await until(() => graphicFrame().locator('#f0').evaluate((element) => getComputedStyle(element).color), 'rgb(255, 136, 0)');
  const size = () => graphicFrame().locator('#f0').evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
  const before = await size();
  await window.click('#larger');
  await window.click('#larger');
  await until(async () => await size() > before * 1.1, true);
  // Each press counts, however fast they come.
  let larger = 0;
  await until(async () => { larger = await size(); return larger > before * 1.1; }, true);
  await window.evaluate(async () => { for (let n = 0; n < 3; n += 1) { document.getElementById('larger').click(); await new Promise((resolve) => { setTimeout(resolve, n * 60); }); } });
  await until(async () => await size() > larger * 1.15, true);
  // The graphic takes another typeface where it stands, without coming in anew.
  // What was changed just before is on it first.
  await window.waitForTimeout(1500);
  await graphicFrame().locator('#f0').evaluate(() => { window.sameStart = true; });
  const chosenAt = Date.now();
  await window.selectOption('#typeface', 'JetBrains Mono');
  await until(() => graphicFrame().locator('#f0').evaluate((element) => getComputedStyle(element).fontFamily.includes('JetBrains Mono') && document.fonts.check('20px "JetBrains Mono"')), true);
  console.log(`Another typeface was on the picture after ${Date.now() - chosenAt} ms`);
  // The check that follows an edit writes the graphic's own control panel anew.
  await until(async () => fs.readFileSync(path.join(strap, 'controlpanel.html'), 'utf8').includes('Anna Virtanen'), true);
  await window.waitForTimeout(500);
  assert.equal(await graphicFrame().locator('#f0').evaluate(() => window.sameStart), true);
  await see('3 edited');
  await tune(strap);
  assert.equal(await window.isVisible('#notice'), false);
  assert.deepEqual(files(path.join(project, 'reporter')), untouched);
  const edited = files(strap);

  for (const label of ['Typeface: JetBrains Mono', /^Size/, /^Size/, /^Size/, /^Size/, /^Size/, 'Color: #ff8800', 'Text: Anna Virtanen']) {
    await until(async () => { const { undo } = await view(); return undo && (label.test?.(undo) ?? undo === label); }, true);
    if (label === 'Text: Anna Virtanen') await window.click('#undo');
    // The keys work after a click on the picture too.
    else { await press('#f0'); await window.waitForTimeout(200); await window.keyboard.press('ControlOrMeta+z'); }
  }
  await until(shown('#f0'), name);
  await until(() => field('f0').inputValue(), name);
  assert.deepEqual(files(strap), made);

  // The whole of it is still there after a restart, and so is the sign-in to Studio.
  const signedIn = path.join(fs.readFileSync(path.join(root, 'sign-in.txt'), 'utf8'), 'credentials.json');
  fs.mkdirSync(path.dirname(signedIn), { recursive: true });
  fs.writeFileSync(signedIn, '{}');
  await window.fill('#message', 'Not sent yet');
  // Typed below the picture, and the box is not left either.
  await field('f0').fill('Typed and not left');
  await app.close();
  await open();
  await window.waitForSelector('#list button:has-text("Evening news")');
  await window.waitForTimeout(1000);
  assert.ok(fs.existsSync(signedIn), 'the sign-in is kept');
  fs.rmSync(signedIn);
  await window.click('#list button:has-text("Evening news")');
  await window.waitForSelector('text=Not allowed');
  assert.equal(await window.inputValue('#message'), 'Not sent yet');
  await window.fill('#message', '');
  await until(shown('#f0'), 'Typed and not left');
  await until(() => field('f0').inputValue(), 'Typed and not left');
  assert.deepEqual(files(strap), made);
  // The words of the files again are nothing typed, also after the list of projects.
  await field('f0').fill(name);
  await window.click('#home');
  await window.click('#list button:has-text("Evening news")');
  await until(shown('#f0'), name);
  await until(() => window.getAttribute('#style', 'aria-label'), 'Style and house rules: Over the top');
  for (let left = 5; left; left -= 1) {
    await until(() => window.isEnabled('#redo'), true);
    const { redo } = await view();
    await window.click('#redo');
    await until(async () => (await view()).undo, redo);
  }
  // What a message changed comes to the front when it is through.
  await window.click('#strip button:has-text("Reporter")');
  await until(() => window.getAttribute('#strip button:has-text("Reporter")', 'aria-pressed'), 'true');
  await say('Touch the lower third');
  await until(() => window.getAttribute('#strip button:has-text("Strap")', 'aria-pressed'), 'true');
  await until(async () => (await view()).state, 'idle');
  // A message that was stopped halfway counts for the graphic that it changed, and only until it is undone.
  const { stamp: touched } = (await view()).graphics.find((one) => one.name === 'lower-third');
  await say('Touch the lower third and wait');
  await until(async () => (await view()).graphics.find((one) => one.name === 'lower-third').stamp > touched, true);
  await window.click('#stop');
  await window.waitForSelector('#state.bad:has-text("Not finished. It was stopped")');
  await see('3b stopped');
  // This one came into the folder from elsewhere, and nobody checked it.
  await window.click('#strip button:has-text("Reporter")');
  await window.waitForSelector('#state:text-is("Not checked")');
  await window.click('#strip button:has-text("Strap")');
  await window.waitForSelector('#state.bad');
  await until(() => window.isEnabled('#undo'), true);
  await window.click('#undo');
  await window.waitForSelector('#state.good:has-text("Done")');
  await window.waitForSelector('#talk .done:has-text("Stopped"):has-text("Undone: Strap")');
  await see('3c undone');
  // Only a check that passed makes it done. What could not be checked is checked when that is possible again.
  const check = (how) => fs.writeFileSync(path.join(root, 'check.txt'), how);
  check('studio');
  await say('Touch the lower third');
  await window.waitForSelector('#state.ask:has-text("Not checked yet, because noacg.studio could not be reached")');
  await window.waitForSelector('#talk .done:last-child .did.ask:has-text("Not checked yet")');
  await see('3b2 not checked');
  check('');
  await window.waitForSelector('#state.good:has-text("Done")');
  await window.waitForSelector('#talk .done:last-child .did.good:has-text("Done")');
  check('fault');
  await say('Touch the lower third');
  await window.waitForSelector('#state.bad:has-text("Needs attention")');
  await window.waitForSelector('#talk .done:last-child:has-text("Needs attention"):has-text("The check found problems in Strap")');
  assert.equal(await window.locator('#talk .done:last-child .did.good:has-text("Done")').count(), 0);
  await see('3b3 needs attention');
  // The same words, and a quiet line, when the kept copy of the page did it.
  const copied = 'Checked without noacg.studio, with the page of 1 November 2025';
  check('fault 2025-11-01T10:00:00.000Z');
  await say('Touch the lower third');
  await window.waitForSelector(`#state.bad:has-text("Needs attention") small:text-is("${copied}")`);
  await window.waitForSelector(`#talk .done:last-child:has-text("Needs attention"):has-text("${copied}")`);
  check('passed 2025-11-01T10:00:00.000Z');
  await say('Touch the lower third');
  await window.waitForSelector(`#state.good:has-text("Done") small:text-is("${copied}")`);
  await window.waitForSelector(`#talk .done:last-child:has-text("Done"):has-text("${copied}")`);
  await see('3b4 with the kept page');
  check('');
  for (let left = 4; left; left -= 1) {
    await until(() => window.isEnabled('#undo'), true);
    const { undo } = await view();
    await window.click('#undo');
    await until(async () => (await view()).redo, undo);
  }
  await window.waitForSelector('#state.good:has-text("Done")');
  // Stopped before there was a graphic to name: then what was asked for is the name.
  await say('Begin a weather map of Finland with the temperatures of ten cities, and wait');
  await until(async () => fs.existsSync(path.join(project, 'weather-map', 'assets', 'outline.svg')), true);
  await window.click('#stop');
  await until(() => window.isEnabled('#undo'), true);
  await window.click('#undo');
  await window.waitForSelector('#talk .done:has-text("Stopped"):has-text("Undone: “Begin a weather map of Finland with the temperatures of ten…”")');
  await see('3d undone early');
  // Nobody has to read the chat to know that a stopped message changed nothing.
  await say('Take very long');
  await until(async () => (await view()).state, 'working');
  await window.click('#stop');
  await window.waitForSelector('#state:text-is("Stopped. Nothing was changed")');
  await see('3e stopped with nothing');
  await until(shown('#f0'), 'Anna Virtanen');
  await until(() => field('f0').inputValue(), 'Anna Virtanen');
  // Each small picture shows something, and there is one for each graphic.
  await until(() => window.evaluate(() => [...document.querySelectorAll('#strip img')].filter((one) => {
    const pen = new OffscreenCanvas(one.naturalWidth, one.naturalHeight).getContext('2d');
    pen.drawImage(one, 0, 0);
    return pen.getImageData(0, 0, one.naturalWidth, one.naturalHeight).data.some((byte) => byte > 0);
  }).length), 2);
  await see('4 again');

  // Studio's keys: the space bar takes it off and plays it again.
  // The graphic and its panel load again at the same time, and the panel comes last: it is on air again.
  await window.evaluate(async () => {
    const loaded = (frame, src) => new Promise((resolve) => { frame.addEventListener('load', resolve, { once: true }); frame.src = src; });
    const frames = [...document.querySelectorAll('#picture iframe, #panels iframe')];
    const [graphic, panel] = frames;
    const was = panel.src;
    await loaded(panel, 'about:blank');
    await loaded(graphic, `${graphic.src}&again`);
    await loaded(panel, was);
  });
  await until(shown('#f0'), 'Anna Virtanen');
  await window.waitForTimeout(1500);
  assert.equal(await shown('#f0')(), 'Anna Virtanen');
  await window.evaluate(() => document.activeElement?.blur());
  await window.keyboard.press(' ');
  await until(shown('#f0'), 'not on air');
  await window.keyboard.press(' ');
  await until(shown('#f0'), 'Anna Virtanen');

  // Ctrl and a click takes a second part into the message.
  await window.waitForTimeout(1500);
  await press('#f0');
  await window.waitForSelector('#points button');
  await window.keyboard.down('ControlOrMeta');
  await press('#f1');
  await window.keyboard.up('ControlOrMeta');
  await until(() => window.locator('#points button').count(), 2);
  // A box drawn around both takes them too, and a click beside them lets them go.
  await window.keyboard.press('Escape');
  const parts = await graphicFrame().locator('#f0').evaluate(() => ['#f0', '#f1'].map((one) => { const { left, top, right, bottom } = document.querySelector(one).getBoundingClientRect(); return [left, top, right, bottom].map((at, i) => at / (i % 2 ? innerHeight : innerWidth)); }));
  const ground = await window.locator('#picture').boundingBox();
  const corner = (i, beside, pick) => { const at = pick(...parts.map((one) => one[i])); return i % 2 ? ground.y + at * ground.height + beside : ground.x + at * ground.width + beside; };
  await window.mouse.click(ground.x + ground.width - 20, ground.y + 20);
  await until(() => window.isVisible('#points'), false);
  const scribble = async () => {
    await window.mouse.move(corner(0, -8, Math.min), corner(1, -8, Math.min));
    await window.mouse.down();
    await window.mouse.move(corner(2, 0, Math.max), corner(3, 0, Math.max), { steps: 5 });
    await window.mouse.move(corner(2, 8, Math.max), corner(3, 8, Math.max), { steps: 3 });
  };
  await scribble();
  await until(() => window.isVisible('#box'), true);
  await see('4a box');
  await window.mouse.up();
  await until(() => window.locator('#points button').count(), 2);
  assert.equal(await window.isVisible('#box'), false);
  await see('4a2 boxed');
  await say('Hello parts');
  await until(async () => JSON.parse(fs.readFileSync(path.join(root, 'memory.json'), 'utf8')).some((part) => /points at these parts:\n- in the folder "lower-third": #f0.*\n- in the folder "lower-third": #f1/.test(part)), true);
  await until(async () => (await view()).state, 'idle');

  // A graphic is renamed and removed, and undo brings it back.
  await window.click('#which');
  await window.fill('#called', 'Name & strap');
  await window.press('#called', 'Enter');
  await window.waitForSelector('#strip button:has-text("Name & strap")');
  // The check gives the files their new name a moment later.
  await until(async () => fs.readdirSync(strap).some((one) => /^name_(amp_)?strap\.html$/.test(one)), true);
  await until(shown('#f0'), 'Anna Virtanen');
  await window.click('#which');
  await see('4b name');
  await window.click('#remove');
  await window.waitForSelector('#sure:has-text("Undo brings it back.")');
  await window.click('#sureyes');
  await until(async () => (await view()).graphics.length, 1);
  await until(async () => fs.existsSync(strap), false);
  await window.click('#undo');
  await until(async () => (await view()).graphics.length, 2);
  await until(async () => (await view()).undo, 'Name: Name & strap');
  await window.click('#undo');
  await window.waitForSelector('#strip button:has-text("Strap")');

  // A file that is taken out of the message is deleted only when the person says so.
  const given = window.locator('#given');
  await hand('drop', 'Spare.png', 'image/png', 'x');
  await window.waitForSelector('#given:has-text("Spare.png")');
  await window.click('#given [aria-label="Take Spare.png out of the message"]');
  await window.waitForSelector('#given:has-text("Spare.png stays in the project.")');
  // A brand of somebody else is shown before it counts.
  const brand = path.join(project, 'material', 'brand.md');
  const had = fs.existsSync(brand) ? fs.readFileSync(brand) : null;
  fs.writeFileSync(brand, 'Only red. Always loud.');
  await given.locator('button:has-text("Delete it")').click();
  await until(async () => fs.existsSync(path.join(project, 'material', 'Spare.png')), false);
  await given.locator('summary').click();
  await window.waitForSelector('#given pre:has-text("Always loud")');
  await window.evaluate(() => window.creator.do('ask', true));
  await window.waitForSelector('#given:has-text("Ask me questions first")');
  assert.equal(await given.locator('details').evaluate((one) => one.open), true);
  await window.evaluate(() => window.creator.do('ask', false));
  await see('4e brand');
  await given.locator('button:has-text("Follow it")').click();
  await window.waitForSelector('#given .given:has-text("brand.md")');
  await window.click('#given [aria-label="Take brand.md out of the message"]');
  if (had) fs.writeFileSync(brand, had); else fs.rmSync(brand);

  // A folder that nobody can show is there with its name, and a click asks for its repair.
  for (const page of ['one.html', 'two.html']) { fs.mkdirSync(path.join(project, 'clock'), { recursive: true }); fs.writeFileSync(path.join(project, 'clock', page), '<p>'); }
  await say('Hello clock');
  await window.waitForSelector('#strip .broken:has-text("Cannot be shown")');
  await see('4c broken');
  await window.click('#strip .broken');
  await until(() => window.inputValue('#message'), 'The graphic “clock” cannot be shown. Repair it.');
  await window.fill('#message', '');
  fs.rmSync(path.join(project, 'clock'), { recursive: true });
  await until(async () => (await view()).state, 'idle');
  await say('Hello again without it');
  await until(() => window.locator('#strip .broken').count(), 0);
  await until(async () => (await view()).state, 'idle');

  // All together: a click takes the one in front, and the one behind it where only that one is. The
  // fields of the taken one come.
  await showBoth();
  await until(() => window.locator('#picture iframe').count(), 2);
  /** The end of a graphic's own box, as a part of the picture, when its entrance has ended. */
  const end = async (title) => {
    const text = window.frameLocator(`#picture iframe[title="${title}"]`).locator('#f0');
    await until(() => text.evaluate((element) => element.checkVisibility({ opacityProperty: true })), true);
    const where = () => text.evaluate((element) => {
      let box = element;
      while (getComputedStyle(box).backgroundImage === 'none' && getComputedStyle(box).backgroundColor === 'rgba(0, 0, 0, 0)') box = box.parentElement;
      const { right, y, height } = box.getBoundingClientRect();
      return [right / innerWidth, (y + height / 2) / innerHeight];
    });
    let spot = null;
    await until(async () => { const was = String(spot); await window.waitForTimeout(700); spot = await where(); return String(spot) === was; }, true);
    return spot;
  };
  const [behind, inFront] = [await end('Strap'), await end('Reporter')];
  assert.ok(behind[0] - inFront[0] > 0.01, `Strap reaches further than Reporter: ${behind[0]}, ${inFront[0]}`);
  const picture = await window.locator('#picture').boundingBox();
  const clickAt = ([x, y]) => window.mouse.click(picture.x + picture.width * x, picture.y + picture.height * y);
  await clickAt([inFront[0] - 0.01, inFront[1]]);
  await until(() => window.textContent('#whose'), 'Reporter');
  await clickAt([(inFront[0] + behind[0]) / 2, behind[1]]);
  await until(() => window.textContent('#whose'), 'Strap');
  await window.waitForSelector('#bar');
  await see('5 together');
  await window.keyboard.press('Escape');
  await studio();
  await own();
  // A person puts the window away while an agent works. Its pictures and the check come all the same.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((one) => one.isVisible()).minimize());
  // Without a window manager, as on a test computer with Linux, nothing is ever minimized.
  if (process.platform === 'win32') assert.equal(await away(), true);
  await versions();
  // Two agents made them, and each one's end tells of its own.
  assert.deepEqual((await view()).entries.filter((one) => one.checks?.length).slice(-2).flatMap(({ checks }) => checks).map(({ ok }) => ok), [true, true, true]);
  await upright();
  // A folder from elsewhere starts in Ask, and the choice there is its own: neither changes the other's.
  const mode = async () => (await window.getAttribute('#ask', 'aria-checked') === 'true' ? 'ask' : 'auto');
  const home = async () => { await window.click('#home'); await window.waitForSelector('#list li'); };
  const ours = (await view()).project.name;
  await window.click('#auto');
  await until(mode, 'auto');
  const strange = path.join(root, 'From a friend');
  fs.cpSync(path.join(root, 'documents', ours, 'reporter'), path.join(strange, 'reporter'), { recursive: true });
  fs.cpSync(path.join(root, 'ready', 'table'), path.join(strange, 'table'), { recursive: true });
  await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, strange);
  const visit = async (name) => { await home(); await window.click(`#list li button:has-text("${name}")`); await until(async () => (await view()).project?.name, name); };
  await home();
  await window.click('#folder');
  await until(async () => (await view()).project?.name, 'From a friend');
  await until(mode, 'ask');
  await see('6b a folder from elsewhere');
  await ranking();
  await visit(ours);
  await until(mode, 'auto');
  await window.click('#ask');
  await until(mode, 'ask');
  await visit('From a friend');
  await window.click('#auto');
  await until(mode, 'auto');
  await visit(ours);
  await until(mode, 'ask');
  await visit('From a friend');
  await until(mode, 'auto');
  await stinger();
  await visit(ours);
  await window.click('#auto');
  // A new chat: every agent starts fresh, the graphics stay, and what was said before is there to read.
  fs.writeFileSync(path.join(root, 'memory.json.usual'), JSON.stringify({ levels: { large: ['low', 'medium', 'xhigh', 'ultra'], small: ['low', 'xhigh'] } }));
  const shows = () => window.locator('#talk .person:not(.later)').count();
  const messages = await shows();
  assert.ok(messages > 0);
  assert.deepEqual([await window.isVisible('#old'), await window.isEnabled('#anew')], [false, true]);
  assert.match(await window.getAttribute('#anew', 'title'), /^Your graphics and project files stay\. All agents start fresh\./);
  await see('9a before the new chat');
  await window.click('#anew');
  await window.waitForSelector('#talk > .did:has-text("All agents start fresh")');
  assert.deepEqual([await shows(), (await view()).graphics.length, await window.isVisible('#anew')], [0, 3, false]);
  await until(() => window.evaluate(() => document.activeElement.id), 'message');
  await see('9b new chat');
  await window.click('#old');
  await until(shows, messages);
  await see('9c earlier chats');
  await window.click('#old');
  await until(shows, 0);
  await window.fill('#message', 'Explain in about a thousand words');
  await window.press('#message', 'Enter');
  await window.waitForSelector('.agent:has-text("A lower third")');
  assert.deepEqual([await window.isDisabled('#anew'), await window.getAttribute('#anew', 'title')], [true, 'Available when work finishes']);
  await window.click('#stop');
  await until(async () => (await view()).state, 'idle');
  // The button says how long the model thinks, and the list changes it.
  await until(() => window.innerText('#agent'), 'Large 3 · Low');
  await window.click('#agent');
  assert.deepEqual(await window.locator('#level option').allInnerTexts(), ['Low', 'Medium', 'Extra high']);
  await see('9d reasoning');
  await window.selectOption('#level', 'xhigh');
  await until(() => window.innerText('#agent'), 'Large 3 · Extra high');
  await window.selectOption('#model', 'small');
  // That one had none when it was asked before. With the next message it is heard again.
  await window.waitForSelector('#who:has-text("This model sets its reasoning itself.")');
  await window.keyboard.press('Escape');
  await see('9e model and reasoning');
  await say('Hello');
  await until(async () => JSON.stringify((await view()).entries.at(-1).used), JSON.stringify({ model: 'small', level: 'low' }));
  await until(() => window.innerText('#agent'), 'Small · Low');

  // One whose code never ends is taken out of the picture alone, and it is back when its files are repaired.
  await window.click('#strip button:has-text("Strap")');
  const here = await view();
  const page = path.join(root, 'documents', here.project.name, ...['name', 'entry'].map((part) => here.graphics.find(({ title }) => title === 'Strap')[part]));
  const good = fs.readFileSync(page, 'utf8');
  fs.writeFileSync(page, good.replace('</body>', '<script>setTimeout(() => { for (;;); }, 300);</script></body>'));
  // Playwright takes the end of the graphic's process for the end of the page, and gives up what it waits
  // for at that moment. So this comes last, and every look can be repeated.
  await until(async () => (await view()).cannot.map(({ name }) => name).join(), here.graphics.find(({ title }) => title === 'Strap').name, 60);
  await until(() => window.locator('#strip .broken:has-text("Cannot be shown")').count(), 1);
  await until(async () => (await view()).graphics.map(({ title }) => title).join(), 'Reporter,Reporter upright');
  await see('4d stuck').catch(() => see('4d stuck'));
  // The next graphic may still be loading on a slow computer.
  await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((one) => one.isVisible()).webContents.mainFrame.frames.some((frame) => { try { return frame.url.startsWith('http://127.0.0.1'); } catch { return false; } })), true);
  // The program itself knows better whether its window is well, and that no graphic shares its process.
  assert.deepEqual(await app.evaluate(async ({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows().find((one) => one.isVisible());
    const graphics = webContents.mainFrame.frames.filter((frame) => { try { return frame.url.startsWith('http://127.0.0.1'); } catch { return false; } });
    return [webContents.isCrashed(), await webContents.mainFrame.executeJavaScript('document.querySelectorAll("#strip .broken").length'), graphics.length > 0, graphics.some((frame) => frame.osProcessId === webContents.mainFrame.osProcessId)];
  }), [false, 1, true, false]);
  fs.writeFileSync(page, good);
  await until(async () => (await view()).graphics.length, 3);
  await until(() => window.locator('#strip .broken').count(), 0);
  assert.deepEqual(files(strap).map(([file]) => file), edited.map(([file]) => file));
  assert.deepEqual(files(path.join(project, 'reporter')), untouched);
  // Auto stays the person's choice, and an agent that has none here shows Ask.
  await app.evaluate(() => { process.env.STAND_IN = 'no-review'; });
  await window.evaluate(() => window.creator.do('auto', true));
  await until(() => window.getAttribute('#auto', 'aria-checked'), 'true');
  await window.evaluate(() => window.creator.do('fresh'));
  await say('Hello');
  await until(() => window.getAttribute('#auto', 'aria-checked'), 'false');
  assert.deepEqual([await window.getAttribute('#ask', 'aria-checked'), await window.isDisabled('#auto'), (await view()).auto], ['true', true, true]);
  assert.match(await window.innerText('#rule'), /No Auto for Stand-in here, so it asks/);
  assert.match(await window.textContent('#rules'), /Stand-in has no Auto here, so it asks/);
  await see('7 no auto');
  await app.close();
  // The site cannot be reached, and Creator has a copy of its page from before.
  const kept = path.join(root, 'data', 'page');
  const nowhere = 'http://127.0.0.1:47';
  assert.ok(fs.readdirSync(kept).some((name) => fs.existsSync(path.join(kept, name, 'kept.json'))), 'Creator fetched the page of the site by itself');
  fs.rmSync(kept, { recursive: true, force: true });
  const { commit } = await getPage({ fetch, to: kept });
  const list = path.join(kept, commit, 'kept.json');
  fs.writeFileSync(list, JSON.stringify({ ...JSON.parse(fs.readFileSync(list, 'utf8')), from: nowhere }));
  await open({ NOACG_URL: nowhere });
  await window.click('#newproject');
  await window.fill('#name', 'Without the site');
  await window.click('#new button');
  await window.waitForSelector('#starts');
  const line = await withoutSite(window);
  await see('8a without the site');
  await app.close();
  await open({ NOACG_URL: nowhere });
  await window.click('#list li button:has-text("Without the site")');
  await window.waitForSelector(`#state.good small:text-is("${line}")`);
  await app.close();
  const all = await firstShow(kept, nowhere);
  app = null;
  // With the page that made them. Whether the site can be reached in the last minute of a long walk is another matter.
  const env = { ...agentEnv().env, NOACG_KEPT_PAGE: kept, NOACG_URL: nowhere };
  await Promise.all([0, 1, 2].map(async () => { for (let one = all.pop(); one; one = all.pop()) { const { ok, output } = await noacg(['validate', one], { env }); assert.ok(ok, `${one}: ${output}`); } }));
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  console.log('The whole walk went through.');
} catch (error) {
  console.error(`After "${step}":`, error);
  if (app) {
    await see('failed').catch(() => {});
    console.error('The last presses:', await window.evaluate(() => [Math.round(performance.now()), ...window.pressed]).catch(() => null));
    console.error(JSON.stringify(await view().catch(() => null), null, 1));
    await app.close().catch(() => {});
  }
  process.exitCode = 1;
}
