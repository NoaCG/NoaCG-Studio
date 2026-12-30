#!/usr/bin/env node
// Dictation in the real window: the download, the microphone (Chromium's own, which beeps), the words in the message,
// and everything that ends listening. The engine is a stand-in, and so is the agent. Needs a screen (on Linux: xvfb-run).
//   node test/window-speak.mjs [folder for pictures]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import electron from 'electron';
import { _electron } from 'playwright-core';
import { noacg } from '../src/check.mjs';

const pictures = process.argv[2];
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator speech ')));
const sum = (bytes) => createHash('sha256').update(bytes).digest('hex');

// ── A small download in place of the real one ──
fs.mkdirSync(path.join(root, 'engine'));
fs.writeFileSync(path.join(root, 'engine', 'engine.node'), 'engine');
execFileSync('tar', ['-czf', 'engine.tgz', 'engine'], { cwd: root });
const served = { '/model.gz': gzipSync(Buffer.alloc(1000, 'model')), '/engine.tgz': fs.readFileSync(path.join(root, 'engine.tgz')) };
let hold = null;
const asked = [];
const server = http.createServer(async (request, answer) => {
  asked.push(request.url);
  answer.writeHead(200);
  if (hold) { answer.write(served[request.url].subarray(0, 10)); await hold; }
  answer.end(served[request.url].subarray(hold ? 10 : 0));
});
await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
const at = `http://127.0.0.1:${server.address().port}/`;
const list = {
  version: 'one', model: { from: at, files: [{ name: 'model', bytes: 1000, packed: served['/model.gz'].length, sum: sum(served['/model.gz']) }] },
  engine: { here: { url: `${at}engine.tgz`, packed: served['/engine.tgz'].length, sum: sum(served['/engine.tgz']), bytes: 6, files: { 'engine.node': sum('engine') } } },
};

let app; let window; let step = 'start';
const see = async (name) => { step = name; if (pictures) await window.screenshot({ path: path.join(pictures, `s${name}.png`) }); };
const view = () => window.evaluate(() => window.creator.do('view'));
const until = async (what, wanted, seconds = 20) => {
  let now;
  for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
    now = await what().catch((error) => error.message);
    if (now === wanted) return;
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  assert.equal(now, wanted, step);
};
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const line = () => window.evaluate(() => document.querySelector('#hearing:not([hidden]) [role=status]')?.textContent ?? '');
const message = () => window.inputValue('#message');
const says = (words) => fs.writeFileSync(path.join(root, 'say.txt'), words);
/** How many microphones the page holds open. */
const open = () => window.evaluate(() => window.tracks.filter(({ readyState }) => readyState === 'live').length);
const agentGot = () => window.locator('#talk .person').count();
/** Whether the page knows that the engine is here. */
const here = async () => await window.locator('#dictating button').count() > 0;
const press = () => window.click('#transcribe');
async function listen() {
  await press();
  await until(line, 'Listening');
  assert.equal(await open(), 1);
}
/** Whether a page may open the microphone, or why not. */
const wish = (frame, what = { audio: true }) => frame.evaluate((kind) => navigator.mediaDevices.getUserMedia(kind).then((stream) => { for (const track of stream.getTracks()) track.stop(); return 'yes'; }, (error) => error.name), what);

try {
  if (pictures) fs.mkdirSync(pictures, { recursive: true });
  const strap = path.join(root, 'ready', 'lower-third');
  for (const args of [['scaffold', '--type', 'lower-third', '--name', 'Strap', '--out', strap], ['validate', strap]]) { const { ok, output } = await noacg(args); assert.ok(ok, output); }
  fs.writeFileSync(path.join(root, 'signed.txt'), 'yes');
  app = await _electron.launch({
    executablePath: electron,
    args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), fileURLToPath(new URL('window-start.mjs', import.meta.url))],
    env: { ...process.env, CREATOR_TEST: root, STAND_IN_GRAPHIC: strap, SPEECH_LIST: JSON.stringify(list) },
  });
  window = await app.firstWindow();
  window.setDefaultTimeout(20_000);
  await window.waitForURL((url) => url.protocol === 'noacg-creator:');
  await window.evaluate(() => {
    window.tracks = [];
    window.slow = 0;
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (what) => { if (window.fails) throw new DOMException('no', window.fails); const stream = await real(what); window.tracks.push(...stream.getTracks()); await new Promise((done) => { setTimeout(done, window.slow); }); return stream; };
  });
  for (const name of ['Second', 'First']) {
    if (name === 'First') await window.click('#home');
    await window.click('#newproject');
    await window.fill('#name', name);
    await window.press('#name', 'Enter');
    await window.waitForSelector(`#title:has-text("${name}")`);
  }
  await window.fill('#message', 'Make a lower third');
  await window.press('#message', 'Enter');
  await until(async () => { const { graphics, state } = await view(); return `${graphics.length} ${state}`; }, '1 idle', 60);

  // ── The first press asks, and downloads only then ──
  await press();
  await window.waitForSelector('#dictation button:has-text("Download dictation")');
  assert.match(await window.innerText('#dictation'), /Finnish.*Swedish/s);
  await see('1 first press');
  assert.deepEqual(asked, []);
  await press();
  assert.equal(await window.isVisible('#dictation'), false);
  await press();
  let release;
  hold = new Promise((resolve) => { release = resolve; });
  await window.click('#dictation button:has-text("Download dictation")');
  await window.waitForSelector('#hearing:has-text("Downloading dictation")');
  await see('2 download');
  await window.click('#hearing button:has-text("Stop")');
  await until(line, '');
  hold = null;
  release();
  await press();
  await window.click('#dictation button:has-text("Download dictation")');
  await until(here, true);
  await until(line, '');
  assert.equal(await open(), 0);

  // ── Who may open the microphone ──
  const frames = () => window.frames().filter((frame) => frame.url().startsWith('http://127.0.0.1'));
  const refused = async () => { for (const frame of frames()) assert.notEqual(await wish(frame).catch((error) => error.message), 'yes', frame.url()); };
  assert.ok(frames().length > 1);
  await refused();
  assert.equal(await wish(window), 'NotAllowedError');

  // ── Listening, and the words at the cursor ──
  await window.fill('#message', 'Make  bigger');
  await window.evaluate(() => document.getElementById('message').setSelectionRange(5, 5));
  await listen();
  await refused();
  // One press is one microphone.
  assert.equal(await wish(window), 'NotAllowedError');
  assert.equal(await window.getAttribute('#transcribe', 'aria-pressed'), 'true');
  // The windows out of sight, where a graphic is the page itself.
  const others = await app.evaluate(async ({ webContents }) => Promise.all(webContents.getAllWebContents().filter((one) => one.getURL().startsWith('http')).map((one) => one.executeJavaScript('navigator.mediaDevices ? navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "yes", (error) => error.name) : "none"', true))));
  assert.ok(others.length > 0 && others.every((said) => said === 'NotAllowedError'), String(others));
  says('the name');
  await until(message, 'Make the name bigger');
  await see('3 listening');
  says('and the title');
  await press();
  assert.equal(await open(), 0);
  assert.equal(await line(), 'Writing the last words');
  await until(message, 'Make the name and the title bigger');
  await until(line, '');
  await refused();

  // Taking back is about the words, however often it is pressed: the graphic stays.
  for (let i = 0; i < 12; i += 1) await window.keyboard.press('Control+z');
  await wait(500);
  assert.equal((await view()).graphics.length, 1);
  await window.fill('#message', '');
  await listen();
  says('Hello');
  await until(message, 'Hello');
  await press();
  await until(line, '');
  for (let i = 0; i < 4; i += 1) await window.keyboard.press('Control+z');
  await wait(500);
  assert.deepEqual([await message(), (await view()).graphics.length], ['', 1]);

  // ── Nothing is sent by itself ──
  const before = await agentGot();
  await listen();
  says('Make it blue');
  await window.press('#message', 'Enter');
  assert.equal(await open(), 0);
  await window.press('#message', 'Enter');
  await window.click('#send');
  await until(message, 'Make it blue');
  await until(line, '');
  assert.equal(await agentGot(), before);
  await window.fill('#message', '');

  // Also not by the second half of a double press, or a key that is held, when the last words come at once.
  fs.writeFileSync(path.join(root, 'fast'), '');
  for (const twice of [() => window.click('#send', { clickCount: 2, delay: 60 }), () => window.dblclick('#send'), async () => { for (let i = 0; i < 12; i += 1) { await window.keyboard.down('Enter'); await wait(50); } await window.keyboard.up('Enter'); }]) {
    await listen();
    says('Make it blue');
    await twice();
    await until(message, 'Make it blue');
    await wait(1000);
    assert.deepEqual([await message(), await agentGot()], ['Make it blue', before]);
    await window.fill('#message', '');
  }
  // Or when there was nothing more to write.
  await listen();
  says('Make it blue');
  await until(message, 'Make it blue');
  await wait(1200);
  await window.dblclick('#send');
  await wait(1000);
  assert.deepEqual([await message(), await agentGot()], ['Make it blue', before]);
  await window.fill('#message', '');
  // Nothing is put into the middle of a word that is being typed.
  await listen();
  says('Hello');
  await window.locator('#message').pressSequentially('goodmorningeverybody', { delay: 120 });
  assert.equal(await message(), 'goodmorningeverybody');
  await until(message, 'goodmorningeverybody Hello');
  await window.keyboard.press('Escape');
  await until(line, '');
  await window.fill('#message', '');
  // With the keyboard alone Ctrl+Z is about the words too.
  await window.focus('#transcribe');
  await window.keyboard.press('Space');
  await until(line, 'Listening');
  await window.focus('#transcribe');
  says('Hello');
  await window.keyboard.press('Space');
  await until(message, 'Hello');
  await until(line, '');
  for (let i = 0; i < 4; i += 1) await window.keyboard.press('Control+z');
  await wait(500);
  assert.deepEqual([(await message()).includes('Hello'), (await view()).graphics.length], [false, 1]);
  await window.fill('#message', '');
  fs.rmSync(path.join(root, 'fast'));

  // ── Words wait for an open dialog, and take the cursor from nobody ──
  await listen();
  await window.click('#settings');
  says('Green');
  await until(async () => fs.readFileSync(path.join(root, 'say.txt'), 'utf8'), '');
  await wait(1000);
  assert.equal(await message(), '');
  await see('4 settings');
  await window.click('#options button:has-text("Close")');
  await until(message, 'Green');
  await window.focus('#transcribe');
  says('or red');
  await until(message, 'Green or red');
  assert.equal(await window.evaluate(() => document.activeElement.id), 'transcribe');

  // ── What ends it ──
  await window.focus('#message');
  await window.keyboard.press('Escape');
  assert.equal(await open(), 0);
  await until(line, '');
  // Also while the keyboard is in a graphic.
  await listen();
  await window.locator('#picture iframe').first().focus();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((one) => one.isVisible()).webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }));
  await until(open, 0);
  await until(line, '');
  const event = (name) => app.evaluate(({ BrowserWindow }, what) => { BrowserWindow.getAllWindows().find((one) => one.isVisible()).emit(what); }, name);
  for (const name of ['blur', 'minimize', 'hide']) {
    await listen();
    await event(name);
    await until(open, 0);
    await until(line, 'Listening ended when you went to another window.');
  }
  await listen();
  await app.evaluate(({ powerMonitor }) => { powerMonitor.emit('lock-screen'); });
  await until(open, 0);
  await until(line, 'Listening ended when you went to another window.');
  await listen();
  says('end');
  await until(open, 0);
  await until(line, 'The speech engine ended, and the last words are lost. Press the microphone to say them again.');
  await see('5 ended');
  assert.ok(await window.isVisible('#hearing button'));
  // Its next one does not even start.
  says('broken');
  await window.click('#settings');
  await window.click('#dictating button:has-text("Remove")');
  await until(here, false);
  await window.click('#options button:has-text("Close")');
  await press();
  await window.click('#dictation button:has-text("Download dictation")');
  await until(here, true);
  await press();
  await until(line, 'The speech engine cannot start. Remove the download in the settings and get it again.');
  assert.equal(await open(), 0);
  // A microphone that cannot be had.
  for (const [name, said] of [['NotFoundError', 'No microphone was found. Connect one and press again.'], ['NotAllowedError', 'This computer does not let Creator use the microphone.'], ['NotReadableError', 'The microphone cannot be opened. Another program may be using it.']]) {
    await window.evaluate((kind) => { window.fails = kind; }, name);
    await press();
    await until(line, said);
    assert.equal(await open(), 0);
  }
  await window.evaluate(() => { window.fails = null; });
  await listen();
  await window.evaluate(() => { const track = window.tracks.at(-1); track.onended(); });
  await until(open, 0);
  await until(line, 'The microphone is gone. Connect it and press again.');

  // One that opens late, after a second press.
  await window.evaluate(() => { window.slow = 1000; });
  await press();
  await until(line, 'Starting');
  await press();
  await until(line, '');
  await wait(1500);
  assert.deepEqual([await open(), await line()], [0, '']);
  await press();
  await press();
  await press();
  await until(line, 'Listening');
  await wait(1500);
  assert.equal(await open(), 1);
  await window.keyboard.press('Escape');
  await until(line, '');
  await window.evaluate(() => { window.slow = 0; });
  // As fast as they come, every second one begins.
  for (let i = 0; i < 5; i += 1) {
    await window.evaluate(() => { for (let press = 0; press < 7; press += 1) document.getElementById('transcribe').click(); });
    await until(line, 'Listening');
    await wait(300);
    assert.deepEqual([await line(), await open()], ['Listening', 1]);
    await window.keyboard.press('Escape');
    await until(line, '');
  }

  // Leaving the project: what is not written yet comes into no other one.
  // The words are held back, not only late: on Windows it can take over five seconds until a project is closed.
  fs.writeFileSync(path.join(root, 'held'), '');
  await window.fill('#message', 'Draft of the first');
  await listen();
  await press();
  says('For the first project only');
  await window.click('#home');
  await window.waitForSelector('#news:has-text("Dictation ended")');
  await window.click('#list button:has-text("Second")');
  await window.waitForSelector('#title:has-text("Second")');
  fs.rmSync(path.join(root, 'held'));
  await wait(1200);
  assert.deepEqual([await message(), await open()], ['', 0]);
  await see('6 the other project');

  // ── A refused message goes back to its own project (#4718) ──
  await app.evaluate(({ ipcMain }) => {
    const real = ipcMain._invokeHandlers.get('do');
    globalThis.held = true;
    ipcMain.removeHandler('do');
    ipcMain.handle('do', async (happened, name, ...args) => {
      if (name !== 'send') return real(happened, name, ...args);
      while (globalThis.held) await new Promise((done) => { setTimeout(done, 50); });
      return real(happened, name, ...args);
    });
  });
  await window.fill('#message', 'Only for the second');
  await window.press('#message', 'Enter');
  await window.click('#home');
  await window.click('#list button:has-text("First")');
  await window.waitForSelector('#title:has-text("First")');
  await app.evaluate(() => { globalThis.held = false; });
  await window.waitForSelector('#notice:has-text("written in another project")');
  assert.equal(await message(), 'Draft of the first');
  await window.click('#home');
  await window.click('#list button:has-text("Second")');
  await until(message, 'Only for the second');
  assert.equal(await agentGot(), 0);

  // ── A button that writes a message sends it to the project on the screen ──
  await window.click('#home');
  await window.click('#list button:has-text("First")');
  await window.waitForSelector('#title:has-text("First")');
  await window.click('#which');
  await window.click('#upright');
  await window.waitForSelector('#talk .person:has-text("for upright video too")');
  assert.equal(await window.isVisible('#notice'), false);

  // ── The settings take it off the computer ──
  await window.click('#settings');
  await window.click('#dictating button:has-text("Remove")');
  await until(here, false);
  assert.equal(fs.existsSync(path.join(root, 'data', 'speech')), false);
  await window.click('#options button:has-text("Close")');
  // No sound and no words were kept by the program. It is closed first: Windows does not let anybody read what it has open.
  await app.close();
  app = window = null;
  const kept = fs.readdirSync(path.join(root, 'data'), { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => path.join(one.parentPath, one.name)).filter((file) => fs.readFileSync(file).includes('For the first project only'));
  assert.deepEqual(kept, []);
  console.log('Dictation: every step passed');
} catch (error) {
  console.error(`After "${step}":`, error);
  if (pictures && window) await window.screenshot({ path: path.join(pictures, 's failed.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  server.closeAllConnections();
  server.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
