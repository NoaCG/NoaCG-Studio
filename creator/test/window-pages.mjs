#!/usr/bin/env node
// Illustrator and PDF files: first the closed window that reads them, with files of every kind, then the real window, where
// one comes in as layers, one goes the plain way, and of several pages the person chooses one. Needs a screen (on Linux: xvfb-run).
//   node test/window-pages.mjs [folder for pictures]
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { _electron } from 'playwright-core';
import { BAD, GOOD, pdf, STRAP } from './pdfs.mjs';
import { noacg } from '../src/check.mjs';

const pictures = process.argv[2] && path.resolve(process.argv[2]);
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator pages ')));
const material = path.join(root, 'documents', 'Evening news', 'material');
const args = process.getuid?.() === 0 ? ['--no-sandbox'] : [];
let app; let window; let step = 'start';
const see = async (name) => { step = name; if (pictures) await window.screenshot({ path: path.join(pictures, `pages ${name}.png`) }); };
const view = () => window.evaluate(() => window.creator.do('view'));
const until = async (what, wanted, seconds = 30) => {
  let now;
  for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
    now = await what().catch((error) => error.message);
    if (now === wanted) return;
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  assert.equal(now, wanted, step);
};
const drop = (name, bytes) => window.evaluate(([called, all]) => {
  const data = new DataTransfer();
  data.items.add(new File([Uint8Array.from(atob(all), (sign) => sign.charCodeAt(0))], called));
  document.querySelector('#canvas').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
}, [name, bytes.toString('base64')]);
const given = async () => (await view()).given.map(({ label, reading }) => `${label}${reading ? ' reading' : ''}`).join();
// What the window shows can be a moment behind, so a click can meet a line that is just being replaced.
const takeOut = () => until(async () => { if (await given()) await window.click('#given .given button', { timeout: 1000 }); return given(); }, '');

try {
  if (pictures) fs.mkdirSync(path.join(pictures, 'read'), { recursive: true });
  fs.mkdirSync(path.join(root, 'read'));
  const { status } = spawnSync(electron, [...args, fileURLToPath(new URL('pages-reader.mjs', import.meta.url))], { stdio: 'inherit', timeout: 240_000, env: { ...process.env, CREATOR_TEST: path.join(root, 'read'), ...(pictures && { CREATOR_PICTURES: path.join(pictures, 'read') }) } });
  assert.equal(status, 0, 'The closed window');
  step = 'the closed window';

  fs.writeFileSync(path.join(root, 'signed.txt'), 'yes');
  app = await _electron.launch({ executablePath: electron, args: [...args, fileURLToPath(new URL('window-start.mjs', import.meta.url))], env: { ...process.env, CREATOR_TEST: root } });
  window = await app.firstWindow();
  window.setDefaultTimeout(20_000);
  await window.click('#newproject');
  await window.fill('#name', 'Evening news');
  await window.press('#name', 'Enter');
  await window.waitForSelector('#message:visible');

  await drop('Our strap.ai', GOOD['layers.ai']());
  await until(given, 'Our strap.ai');
  await until(() => window.innerText('#notice'), 'Our strap.ai is here. Not kept as it was: Notes. NoaCG does not have this typeface: Helvetica-Bold. The agent looks for it. If it cannot find it, add its file.');
  assert.deepEqual(fs.readdirSync(path.join(material, 'Our strap layers')).sort(), ['artwork.svg', 'picture.png', 'report.json']);
  assert.deepEqual(await window.locator('#given .given option').allInnerTexts(), ['Turn into a graphic', 'Logo', 'Use this picture', 'Only an example']);
  await see('1 layers');
  await takeOut();

  // Three pages, and the last is chosen.
  await drop('Three.ai', pdf([STRAP, STRAP, STRAP]));
  await window.waitForSelector('#several[open]');
  assert.equal((await window.locator('#several li').allInnerTexts()).join(), 'Page 1,Page 2,Page 3');
  await see('2 pages');
  await window.click('#several button:has-text("Page 3")');
  await until(given, 'Three.ai, Page 3');
  await takeOut();

  // One that gives no layers is there as the page that the agent looks at. One that nobody can read is not.
  await drop('Too much.ai', BAD['many shapes.ai'][0]());
  await until(given, 'Too much.ai');
  assert.ok(fs.existsSync(path.join(material, 'Too much.pdf')));
  await takeOut();
  await drop('Locked.ai', BAD['locked.ai'][0]());
  await until(() => window.innerText('#notice'), 'Locked.ai is locked with a password. Save it without one, and add it again.');
  assert.equal(await given(), '');
  // A PDF is a document, unless the person says that it is the graphic.
  await drop('Running order.pdf', pdf(STRAP));
  await until(given, 'Running order.pdf');
  assert.ok(fs.existsSync(path.join(material, 'Running order.pdf')));
  await see('3 plain');

  // What the agent is told to do makes a graphic with the texts as fields.
  const out = path.join(root, 'made');
  const made = await noacg(['scaffold', '--svg', path.join(material, 'Our strap layers', 'artwork.svg'), '--out', out]);
  assert.ok(made.ok, made.output);
  assert.match(fs.readFileSync(path.join(out, 'artwork.html'), 'utf8'), /Aino Virtanen/);
  console.log('Illustrator and PDF files came in as layers.');
} catch (error) {
  console.error(`After "${step}":`, error);
  if (window) await see('fault').catch(() => {});
  process.exitCode = 1;
} finally {
  await app?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
