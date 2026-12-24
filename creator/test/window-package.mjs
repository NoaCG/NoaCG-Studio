#!/usr/bin/env node
// The packaged window, as a person starts it: it opens, looks for the agents and makes a project.
//   node test/window-package.mjs <program> [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { _electron } from 'playwright-core';

const [executablePath, pictures] = process.argv.slice(2);
const app = await _electron.launch({ executablePath });
try {
  const window = await app.firstWindow();
  window.setDefaultTimeout(30_000);
  await window.waitForSelector('#agents .row >> nth=2');
  const rows = await window.locator('#agents .row').allInnerTexts();
  console.log(rows.map((row) => row.replace(/\s+/g, ' ')).join('\n'));
  assert.deepEqual(rows.map((row) => row.split('\n')[0]), ['Claude Code', 'Codex', 'Antigravity']);
  await window.fill('#name', `Trial ${Date.now()}`);
  await window.click('#new button');
  await window.waitForSelector('#empty');
  // The keys for voice typing reach Windows, so what they need came with the package.
  if (process.platform === 'win32') await window.evaluate(() => window.creator.do('dictate'));
  // Without this entry Windows shows none of its messages.
  if (process.platform === 'win32') {
    const link = await app.evaluate(({ app: program, shell }) => shell.readShortcutLink(`${program.getPath('appData')}\\Microsoft\\Windows\\Start Menu\\Programs\\NoaCG Creator.lnk`));
    assert.deepEqual([link.appUserModelId, path.resolve(link.target).toLowerCase()], ['studio.noacg.creator', path.resolve(executablePath).toLowerCase()]);
  }
  if (pictures) { fs.mkdirSync(pictures, { recursive: true }); await window.screenshot({ path: path.join(pictures, 'package.png') }); }
} finally {
  await app.close();
}
