#!/usr/bin/env node
// A walk through what every desktop program has: Help, the right mouse button, the place and size of the window,
// the question before it closes, a page that dies, and the log of all that. A stand-in is the agent.
//   node test/window-basics.mjs [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { _electron } from 'playwright-core';
import { until } from './until.mjs';

const pictures = process.argv[2];
if (pictures) fs.mkdirSync(pictures, { recursive: true });
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator basics ')));
const place = path.join(root, 'data', 'window.json');
const NAME = 'Annas wedding';
let app; let program; let window; let now = 'start';
const step = (text) => { now = text; console.log(text); };
const see = async (name) => { if (pictures) await window.screenshot({ path: path.join(pictures, `${name}.png`) }); };
const log = () => fs.readFileSync(path.join(root, 'data', 'log.txt'), 'utf8');
/** In the program, with Creator's window. */
const inside = (work, given) => app.evaluate(({ BrowserWindow }, [code, one]) => {
  const own = BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().startsWith('noacg-creator:'));
  // The code comes from this file.
  return (0, eval)(`(${code})`)(own, one);
}, [work.toString(), given]);
/** Answers every question of the program: 0 is the first button, 1 Cancel. */
const answer = (response) => app.evaluate(({ dialog }, said) => { globalThis.asked = []; dialog.showMessageBox = async (_window, { message }) => { globalThis.asked.push(message); return { response: said }; }; }, response);
const asked = () => app.evaluate(() => globalThis.asked);

async function open() {
  app = await _electron.launch({ executablePath: electron, args: ['--no-sandbox', fileURLToPath(new URL('window-start.mjs', import.meta.url))], env: { ...process.env, CREATOR_TEST: root } });
  program = app.process();
  window = await app.firstWindow();
  await window.waitForSelector('#needed:not([hidden]), #projects:not([hidden]), #work:not([hidden])');
}
/** Closes it as a person does, and waits until the program has ended. */
async function close() {
  const ended = app.waitForEvent('close');
  await inside((own) => own.close());
  await ended;
}
const project = async () => {
  if (await window.isVisible('#without')) await window.click('#without');
  await window.click('#list li button >> nth=0');
  await window.waitForSelector('#message');
};
/** The agent never answers, until this file is gone. */
const hold = path.join(root, 'starts.txt');
const work = async () => {
  fs.writeFileSync(hold, '');
  await window.fill('#message', 'Make a lower third');
  await window.press('#message', 'Enter');
  await until(async () => (await window.evaluate(() => creator.do('view'))).runs.some((one) => one.work === 'working'));
};

try {
  step('Help holds everything, and one press shows it');
  await open();
  if (await window.isVisible('#without')) await window.click('#without');
  await window.click('#newproject');
  await window.fill('#name', NAME);
  await window.press('#name', 'Enter');
  await window.waitForSelector('#message');
  await window.click('#help');
  assert.deepEqual(await window.locator('#helps button').allInnerTexts(), ['Guide', 'What’s new', 'Keys', 'Report a problem', 'Privacy', 'Licences', 'About NoaCG Creator']);
  await see('help');
  for (const [button, box] of [['tokeys', 'keys'], ['toreport', 'reporting'], ['toprivacy', 'privacy'], ['tolicences', 'licences'], ['toabout', 'aboutcreator']]) {
    if (!await window.isVisible('#helps')) await window.click('#help');
    await window.click(`#${button}`);
    await until(() => window.isVisible(`#${box}`));
    assert.equal(await window.isVisible('#helps'), false);
    await see(box);
    if (box === 'aboutcreator') assert.match(await window.innerText('#version'), /^Version \d/);
    await window.keyboard.press('Escape');
    await until(async () => !await window.isVisible(`#${box}`));
  }

  step('The details can be copied, and the log and the folder can be shown');
  await app.evaluate(({ shell, clipboard }) => { globalThis.shown = []; shell.showItemInFolder = (file) => { globalThis.shown.push(file); }; clipboard.writeText = (text) => { globalThis.copied = text; }; });
  await window.click('#help');
  await window.click('#toreport');
  await window.click('#reporting .details');
  await window.waitForSelector('#reporting .details:has-text("Copied")');
  assert.match(await app.evaluate(() => globalThis.copied), /^NoaCG Creator \S+\n(Windows|macOS|Linux) \S+, \w+\nStand-in: 1\.2\.3\nChrome or Edge: /);
  await window.click('#showlog');
  await window.keyboard.press('Escape');
  await window.click('#home');
  await window.click('#list .about');
  await see('project');
  await window.click('#showfolder');
  await until(async () => (await app.evaluate(() => globalThis.shown)).length === 2);
  assert.deepEqual(await app.evaluate(() => globalThis.shown), [path.join(root, 'data', 'log.txt'), path.join(root, 'documents', NAME)]);
  await project();

  step('Where an agent is chosen, it says who gets the messages, and the link opens outside');
  await app.evaluate(({ shell }) => { shell.openExternal = async (url) => { globalThis.opened = url; }; });
  await window.click('#agent');
  assert.equal(await window.innerText('#who .uses'), 'Your messages and pictures go to Example. Your plan and settings there decide if they may be used to improve its AI. Read more');
  await see('who');
  await window.click('#who .uses a');
  await until(async () => await app.evaluate(() => globalThis.opened) === 'https://example.org/data');
  await window.keyboard.press('Escape');

  step('The right mouse button offers Copy and Paste in a field, and nothing on an empty place');
  await app.evaluate(({ Menu }) => { globalThis.menus = []; Menu.prototype.popup = function popup() { globalThis.menus.push(this.items.map(({ label }) => label)); }; });
  await window.click('#empty', { button: 'right', position: { x: 5, y: 5 } });
  await window.click('#message', { button: 'right' });
  await until(async () => (await app.evaluate(() => globalThis.menus)).length > 0);
  assert.deepEqual(await app.evaluate(() => globalThis.menus), [['Cut', 'Copy', 'Paste', '', 'Select all']]);

  step('Closing while an agent works asks, and no leaves everything as it is');
  await work();
  await answer(1);
  await inside((own) => { own.close(); own.close(); });
  await until(async () => (await asked()).length > 0);
  await window.waitForTimeout(500);
  assert.deepEqual(await asked(), ['An agent is not done yet. Close anyway?'], 'once, also after two presses');
  assert.equal(await inside((own) => own.isVisible()), true);
  assert.ok((await window.evaluate(() => creator.do('view'))).runs.some((one) => one.work === 'working'), 'it still works');

  step('Yes closes it. The next start has the same place, size and size of the text, and what the agent was asked');
  // It has to fit on the small screens of GitHub's computers, as a window that does not is made smaller.
  await inside((own) => { own.setBounds({ x: 2, y: 30, width: 1020, height: 660 }); });
  await inside((own) => { own.webContents.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: '+', control: process.platform !== 'darwin', meta: process.platform === 'darwin', alt: false }); });
  await until(() => inside((own) => Math.abs(own.webContents.getZoomFactor() - 1.1) < 0.001));
  const before = await inside((own) => own.getNormalBounds());
  await answer(0);
  const ended = app.waitForEvent('close');
  await inside((own) => own.close());
  fs.rmSync(hold);
  await ended;
  assert.match(log(), /  closed\n$/);
  await open();
  assert.deepEqual(await inside((own) => own.getNormalBounds()), before);
  await until(() => inside((own) => Math.abs(own.webContents.getZoomFactor() - 1.1) < 0.001));
  await project();
  await window.waitForSelector('#talk:has-text("Make a lower third")');
  await see('larger');

  step('A page that dies comes back by itself, with the project');
  await window.fill('#message', 'Not sent yet');
  await window.waitForTimeout(800);
  await answer(1);
  const again = async () => {
    const loaded = inside((own) => new Promise((done) => { own.webContents.once('did-finish-load', () => done(true)); own.webContents.forcefullyCrashRenderer(); }));
    await loaded;
  };
  const shows = (code) => inside((own, text) => own.webContents.executeJavaScript(text).catch(() => null), code);
  await again();
  await until(async () => await shows('document.getElementById("message").value') === 'Not sent yet', () => shows('document.body.innerText.slice(0, 600)'), 8);
  await until(async () => /opened again/.test(await shows('document.getElementById("news").textContent')));
  assert.ok(Math.abs(await inside((own) => own.webContents.getZoomFactor()) - 1.1) < 0.001);
  assert.deepEqual(await asked(), []);

  step('One that dies over and over asks, and can be closed');
  await again();
  await again();
  const over = app.waitForEvent('close');
  await inside((own) => own.webContents.forcefullyCrashRenderer());
  await over;

  step('The log tells all that, and nothing of the person’s');
  const said = log();
  // The version of an agent that Creator does not know is not written.
  for (const part of ['started  version=', 'agents  stand-in=?', 'agent begins', 'window died  reason=']) assert.ok(said.includes(part), `${part} in\n${said}`);
  for (const secret of [NAME, 'wedding', 'lower third', 'Not sent', root, os.userInfo().username === 'root' ? NAME : os.userInfo().username]) assert.ok(!said.includes(secret), `${secret} in\n${said}`);

  step('A file that nobody can read, and a screen that is gone, give the usual window');
  fs.writeFileSync(place, '{"x": 1');
  await open();
  assert.ok(await inside((own) => own.getNormalBounds().height) > before.height, 'as large as the screen lets it be');
  await close();
  fs.writeFileSync(place, JSON.stringify({ x: 90_000, y: 0, width: 1000, height: 700 }));
  await open();
  assert.ok(await inside((own) => own.getNormalBounds().x < 10_000));
  await close();
  console.log('Everything as it should be');
} catch (error) {
  console.error(`After "${now}": ${error.message}`);
  console.error(error);
  if (window) await see('stopped').catch(() => {});
  process.exitCode = 1;
} finally {
  if (program?.exitCode === null && program.signalCode === null) { const gone = new Promise((done) => { program.once('exit', done); }); program.kill('SIGKILL'); await gone; }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 20 });
}
