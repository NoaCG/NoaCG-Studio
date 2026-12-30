#!/usr/bin/env node
// What the window says about a newer version, and when the installer starts: at the end, after a yes when an agent
// works, and never without an answer from GitHub. Needs a screen (on Linux: xvfb-run).
//   node test/window-update.mjs [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { _electron } from 'playwright-core';
import { LIST, NAME } from './stand-in-update.mjs';

const pictures = process.argv[2];
if (pictures) fs.mkdirSync(pictures, { recursive: true });
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator update ')));
const releases = path.join(root, 'releases.json');
const online = (yes = true, change = (list) => list) => (yes ? fs.writeFileSync(releases, JSON.stringify(change(structuredClone(LIST)))) : fs.rmSync(releases, { force: true }));
const installed = () => (fs.existsSync(path.join(root, 'installed.txt')) ? fs.readFileSync(path.join(root, 'installed.txt'), 'utf8').trim().split('\n') : []);
let app; let window;
const open = async () => {
  app = await _electron.launch({ executablePath: electron, args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), fileURLToPath(new URL('window-start.mjs', import.meta.url))], env: { ...process.env, CREATOR_TEST: root, UPDATE: '1' } });
  window = await app.firstWindow();
  window.setDefaultTimeout(20_000);
  await window.waitForSelector('#without:visible, #newproject:visible');
};
const see = async (name) => { if (pictures) await window.screenshot({ path: path.join(pictures, `${name}.png`) }); };
const says = (text, button) => window.waitForFunction(([wanted, press]) => {
  const [line, get] = [document.querySelector('#release'), document.querySelector('#getnewer')];
  return wanted === null ? line.hidden : !line.hidden && line.querySelector('span').textContent === wanted && (press === null ? get.hidden : get.textContent === press && !get.hidden);
}, [text, button]);
const closing = () => new Promise((resolve) => { app.once('close', resolve); });
const turn = async (on) => {
  await window.click('#settings');
  assert.equal(await window.isChecked('#updates'), !on);
  // Not setChecked: a choice that the disk refuses goes back at once.
  await window.click('#updates');
  await see(`settings ${on ? 'on' : 'off'}`);
  await window.click('#options button:has-text("Close")');
};
const READY = 'Version 0.2.0 is ready. It installs when you close Creator.';
const step = (text) => console.log(text);

try {
  step('No internet: nothing is said, and closing installs nothing');
  await open();
  await window.waitForTimeout(1500);
  await says(null);
  await app.close();
  assert.deepEqual(installed(), []);

  step('It says that a version is out, and what is new in it. Nothing comes without a press');
  online();
  await open();
  await says('Version 0.2.0 is out.', 'Update');
  await see('out');
  await app.evaluate(({ shell }) => { shell.openExternal = async (url) => { globalThis.opened = url; }; });
  await window.click('#newin');
  for (const end = Date.now() + 15_000; !await app.evaluate(() => globalThis.opened) && Date.now() < end;) await window.waitForTimeout(200);
  assert.match(await app.evaluate(() => globalThis.opened), /changelog/i);
  await app.close();
  assert.deepEqual(installed(), []);

  step('Turned on in the settings it comes by itself, and the switch takes it back');
  await open();
  await turn(true);
  await says(READY, 'Restart now');
  await turn(false);
  await says('Version 0.2.0 is out.', 'Update');
  await app.close();
  assert.deepEqual(installed(), []);

  step('A press gets it. A computer that shuts down leaves no time for it');
  await open();
  await says('Version 0.2.0 is out.', 'Update');
  await window.click('#getnewer');
  await says(READY, 'Restart now');
  await see('ready');
  const hears = (what) => app.evaluate(({ BrowserWindow }, name) => { BrowserWindow.getAllWindows()[0].emit(name); }, what);
  await hears('query-session-end');
  await app.close();
  assert.deepEqual(installed(), []);

  step('The press still counts at the next start. The shutdown is called off, and closing installs it');
  await open();
  await says(READY, 'Restart now');
  await hears('query-session-end');
  await hears('focus');
  await app.close();
  assert.deepEqual(installed(), [`${NAME} /S /UPDATE`]);

  step('"Restart now" without an answer from GitHub says so and stays');
  await open();
  await turn(true);
  await says(READY, 'Restart now');
  online(false);
  await window.click('#getnewer');
  await window.waitForSelector('#notice:has-text("GitHub did not answer")');
  await see('no answer');

  step('"Restart now" while an agent works asks first');
  online();
  if (await window.isVisible('#without')) await window.click('#without');
  await window.click('#newproject');
  await window.fill('#name', 'One');
  await window.click('#new button');
  await window.waitForSelector('#starts');
  await window.fill('#message', 'Work step by step on a lower third');
  await window.press('#message', 'Enter');
  while (!await window.evaluate(async () => (await window.creator.do('view')).runs.some(({ work }) => work === 'working'))) await window.waitForTimeout(200);
  const answer = (response) => app.evaluate(({ dialog }, said) => { dialog.showMessageBox = async (_window, { message }) => { globalThis.asked = message; return { response: said }; }; }, response);
  await answer(1);
  await window.click('#getnewer');
  await window.waitForTimeout(1000);
  assert.equal(await app.evaluate(() => globalThis.asked), 'An agent is not done yet. Restart anyway?');
  assert.equal(await window.isVisible('#work'), true);
  assert.equal(installed().length, 1);

  step('Closing while "Restart now" waits for GitHub asks for itself, and a no stops both');
  await app.evaluate(() => { globalThis.slow = new Promise((done) => { globalThis.go = done; }); });
  await answer(0);
  await window.click('#getnewer');
  await window.waitForTimeout(500);
  await answer(1);
  const press = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().startsWith('noacg-creator:')).close());
  await press();
  await app.evaluate(() => { globalThis.asked = null; globalThis.go(); });
  await window.waitForTimeout(500);
  await press();
  await window.waitForTimeout(500);
  assert.equal(await app.evaluate(() => globalThis.asked), 'An agent is not done yet. Close anyway?', 'the next time it asks again');
  assert.equal(await window.isVisible('#work'), true);
  assert.equal(installed().length, 1);

  await answer(0);
  const closed = closing();
  await window.click('#getnewer');
  await closed;
  assert.deepEqual(installed().slice(1), [`${NAME} /S /UPDATE /RUN`]);

  step('A computer that shuts down takes the question away, and leaves no time to install');
  await open();
  await says(READY, 'Restart now');
  await window.click('#list li button >> nth=0');
  await window.fill('#message', 'Work step by step on a lower third');
  await window.press('#message', 'Enter');
  while (!await window.evaluate(async () => (await window.creator.do('view')).runs.some(({ work }) => work === 'working'))) await window.waitForTimeout(200);
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = (_window, { signal }) => new Promise((done) => { globalThis.asked = 'now'; signal.addEventListener('abort', () => done({ response: 1 })); }); });
  const gone = closing();
  await press();
  await app.evaluate(({ BrowserWindow }) => { const own = BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().startsWith('noacg-creator:')); own.emit('query-session-end'); setTimeout(() => own.isDestroyed() || own.emit('focus'), 0); });
  await gone;
  assert.equal(installed().length, 2);

  // As on a full disk, for the files of Creator and not for those of this test.
  const full = (yes) => app.evaluate((_electron, on) => {
    const files = process.getBuiltinModule('node:fs/promises');
    globalThis.open ??= files.open;
    files.open = on ? async (file, flags, ...more) => { if (flags === 'wx') throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return globalThis.open(file, flags, ...more); } : globalThis.open;
  }, yes);
  const asks = (answers) => app.evaluate(({ app: electronApp, dialog, BrowserWindow }, all) => {
    globalThis.asked = [];
    dialog.showMessageBox = async (_window, { message, buttons, cancelId }) => {
      const own = BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().startsWith('noacg-creator:'));
      const [press, room] = all.shift();
      const files = process.getBuiltinModule('node:fs');
      files.appendFileSync(`${process.env.CREATOR_TEST}/asked.txt`, `${message} ${buttons[cancelId]} ${own.isVisible()}\n`);
      // Neither a close from outside nor Cmd+Q goes past the question.
      own.close();
      if (press === 'Try again') electronApp.quit();
      await new Promise((resolve) => { setTimeout(resolve, 200); });
      if (own.isDestroyed()) files.appendFileSync(`${process.env.CREATOR_TEST}/asked.txt`, 'closed past the question\n');
      if (room) process.getBuiltinModule('node:fs/promises').open = globalThis.open;
      return { response: buttons.indexOf(press) };
    };
  }, answers);
  const asked = () => { const said = fs.readFileSync(path.join(root, 'asked.txt'), 'utf8').trim().split('\n'); fs.rmSync(path.join(root, 'asked.txt')); return said; };
  const NOT_SAVED = 'Not everything could be saved. Try again true';
  const draft = async (text) => {
    await open();
    await says(READY, 'Restart now');
    await window.click('#list li button >> nth=0');
    await window.waitForSelector('#message:visible');
    const was = await window.inputValue('#message');
    if (text) { await full(true); await window.fill('#message', text); await window.waitForSelector('#notice:has-text("What you typed in the chat could not be saved")'); }
    return was;
  };

  step('What cannot be saved brings the window back with a question. Closing anyway installs nothing');
  await draft('This is lost');
  await asks([['Try again'], ['Close anyway']]);
  await app.close();
  assert.deepEqual(asked(), [NOT_SAVED, NOT_SAVED]);
  assert.equal(installed().length, 2);

  step('With room again at "Try again" it is saved');
  assert.notEqual(await draft('This stays'), 'This is lost');
  online(false);
  await asks([['Try again', true]]);
  await app.close();
  assert.deepEqual(asked(), [NOT_SAVED]);
  online();
  assert.equal(await draft(), 'This stays');

  step('Turned off, automatic updates are off at once, also when the disk does not take the choice');
  // The press on an update of before is forgotten, so that only the switch counts.
  await full(false);
  online(false);
  await app.close();
  fs.rmSync(path.join(root, 'data', 'update', 'known.json'), { force: true });
  online();
  await open();
  await says(READY, 'Restart now');
  await full(true);
  await turn(false);
  await says('Version 0.2.0 is out.', 'Update');
  await asks([['Close anyway']]);
  await app.close();
  assert.deepEqual(asked(), [NOT_SAVED]);
  assert.equal(installed().length, 2);

  step('Withdrawn since: the button installs nothing, and the line goes');
  await open();
  await says(READY, 'Restart now');
  online(true, ([one]) => [{ ...one, name: `${one.name} (withdrawn)` }]);
  await window.click('#getnewer');
  await says(null);
  await app.close();
  assert.equal(installed().length, 2);

  step('This version was withdrawn, and the next one is ready');
  online(true, (list) => [...list, { tag_name: 'creator-v0.1.0', name: 'NoaCG Creator 0.1.0 (withdrawn)', draft: false, assets: [] }]);
  await open();
  await says(`This version, 0.1.0, was withdrawn because of a fault. ${READY}`, 'Restart now');
  await see('withdrawn');
  await app.close();
  assert.equal(installed().length, 3);
  step('All of it went through.');
} catch (error) {
  await see('fault').catch(() => {});
  throw error;
} finally {
  // After a fault a question can be open that nobody answers.
  const { pid } = app.process();
  await Promise.race([app.close().catch(() => {}), new Promise((resolve) => { setTimeout(resolve, 10_000).unref(); })]);
  try { process.kill(pid); } catch { /* it has ended */ }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
