#!/usr/bin/env node
// The packaged window, as a person starts it: it opens, looks for the agents and makes a project. With
// WITH_CODEX, that program is on this computer and has to be found.
// With WITHOUT_SITE, on a computer that cannot reach noacg.studio, it checks with the page that came along.
//   node test/window-package.mjs <program> [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { _electron } from 'playwright-core';
import { GOOD } from './pdfs.mjs';
import { withoutSite } from './without-site.mjs';

const [executablePath, pictures] = process.argv.slice(2);
const app = await _electron.launch({ executablePath, args: process.getuid?.() === 0 ? ['--no-sandbox'] : [] });
try {
  const window = await app.firstWindow();
  window.setDefaultTimeout(30_000);
  await window.waitForSelector('#agents .row >> nth=1', { state: 'attached' });
  // With one that is ready, the list is in the settings. It moves there when that one is found, so it can still go
  // away between two looks. Only a list that can be seen has its lines apart.
  const list = async () => {
    for (let left = 40; ; left -= 1) {
      if (await window.isHidden('#agents') && await window.isHidden('#options')) await window.click('#settings');
      const texts = await window.locator('#agents .row').allInnerTexts();
      if (!left || (texts.length && texts.every((text) => text.includes('\n')))) return texts;
      await window.waitForTimeout(250);
    }
  };
  await window.waitForSelector('#needed:not([hidden]), #projects:not([hidden])');
  await window.waitForTimeout(1000);
  const rows = await list();
  console.log(rows.map((row) => row.replace(/\s+/g, ' ')).join('\n'));
  assert.deepEqual(rows.map((row) => row.split('\n')[0]), ['Codex', 'Antigravity', 'Grok', 'OpenCode', 'Claude']);
  if (pictures) { fs.mkdirSync(pictures, { recursive: true }); await window.screenshot({ path: path.join(pictures, 'first.png') }); }
  if (process.env.WITH_CODEX) assert.ok(!rows[0].includes('is not installed'), rows[0]);
  if (await window.isVisible('#options')) await window.click('#options button:has-text("Close")');
  // Nobody is signed in on a new computer, so the page to sign in on comes first.
  if (await window.isVisible('#without')) await window.click('#without');
  // On a new computer a finished show opens first.
  const { begins, project: there } = await window.evaluate(() => window.creator.do('view'));
  if (begins || there) {
    await window.waitForSelector('#strip button:has-text("Thank you")').catch(async (error) => {
      if (pictures) await window.screenshot({ path: path.join(pictures, 'no first show.png') });
      throw new Error(`The first show did not come. The window says "${await window.textContent('#notice')}"`, { cause: error });
    });
    await window.click('#home');
  }
  await window.click('#newproject');
  await window.fill('#name', `Trial ${Date.now()}`);
  await window.click('#new button');
  await window.waitForSelector('#empty');
  // What reads Illustrator files came along.
  await window.evaluate((all) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(all), (sign) => sign.charCodeAt(0))], 'Our strap.ai'));
    document.querySelector('#canvas').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  }, GOOD['strap.ai']().toString('base64'));
  await window.waitForSelector('#given .given:has-text("Our strap.ai") select');
  assert.equal((await window.evaluate(() => window.creator.do('view'))).given[0].name, 'Our strap layers');
  await window.click('#given .given button');
  if (process.env.WITHOUT_SITE) console.log(await withoutSite(window));
  // Help names the commit, and the texts of the licences lie where it looks for them.
  assert.match((await window.evaluate(() => window.creator.do('view'))).build.commit, /^[0-9a-f]{40}$/);
  await app.evaluate(({ shell }) => { globalThis.texts = []; shell.openPath = async (file) => { globalThis.texts.push(file); return ''; }; });
  for (const which of ['creator', 'parts', 'electron', 'chromium']) await window.evaluate((one) => window.creator.do('licence', one), which);
  const texts = await app.evaluate(() => globalThis.texts);
  assert.equal(texts.length, 4);
  for (const file of texts) assert.ok(fs.statSync(file).size > 500, file);
  // The keys for voice typing reach Windows, so what they need came with the package.
  if (process.platform === 'win32') await window.evaluate(() => window.creator.do('dictate'));
  // Without this entry Windows shows none of its messages.
  if (process.platform === 'win32') {
    const link = await app.evaluate(({ app: program, shell }) => shell.readShortcutLink(`${program.getPath('appData')}\\Microsoft\\Windows\\Start Menu\\Programs\\NoaCG Creator.lnk`));
    assert.deepEqual([link.appUserModelId, path.resolve(link.target).toLowerCase()], ['NoaCG.Creator', path.resolve(executablePath).toLowerCase()]);
  }
  if (pictures) { fs.mkdirSync(pictures, { recursive: true }); await window.screenshot({ path: path.join(pictures, 'package.png') }); }
} finally {
  await app.close();
}
