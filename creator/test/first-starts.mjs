#!/usr/bin/env node
// How long a new person waits for "My first show": the installed program starts as if nobody had used it before,
// a few times, and what it says meanwhile stands in the log with its time. The first round on a computer is the
// one that counts, because the browser that makes the graphics has never run there either.
//   node test/first-starts.mjs <program> [rounds] [folder for pictures]
//   GET_PART presses "Get it" first, as in window-package.mjs. LIMIT is the longest wait in seconds, 240 by default
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';

const [executablePath, rounds = '1', pictures] = process.argv.slice(2);
const limit = Number(process.env.LIMIT ?? 240) * 1000;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const seconds = (since) => ((Date.now() - since) / 1000).toFixed(1);
if (pictures) fs.mkdirSync(pictures, { recursive: true });
const slow = [];
for (let round = 1; round <= Number(rounds); round += 1) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-new-person-'));
  const app = await _electron.launch({
    executablePath,
    args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), `--user-data-dir=${data}`],
    // What the hidden browser does, with its times.
    env: { ...process.env, DEBUG: 'pw:browser' },
  });
  const browser = [];
  app.process().stderr.on('data', (text) => browser.push(...String(text).split(/\r?\n/).filter((line) => line.includes('pw:browser') && !line.includes('dbus')).map((line) => [Date.now(), line])));
  try {
    const window = await app.firstWindow();
    await window.waitForSelector('#needed:not([hidden])', { timeout: limit });
    if (process.env.GET_PART) {
      const row = window.locator('#agents .row:has-text("Claude")');
      await row.locator('button:has-text("Get it")').click();
      await row.filter({ hasText: 'through a small part' }).waitFor({ state: 'detached', timeout: limit });
    }
    const since = Date.now();
    await window.click('#without');
    let there = false;
    let last = null;
    while (!there && Date.now() - since < limit) {
      const [notice, shown] = await window.evaluate(() => [document.getElementById('notice').textContent, document.querySelector('#strip')?.textContent.includes('Thank you') ?? false]);
      if (notice !== last) console.log(`round ${round}  ${seconds(since)} s  ${notice || '(nothing said)'}`);
      last = notice;
      there = shown;
      await wait(100);
    }
    console.log(`ROUND ${round}: ${there ? `the first show is there after ${seconds(since)} s` : `NOT THERE after ${seconds(since)} s`}`);
    if (!there) slow.push(round);
    for (const [at, line] of browser) console.log(`    browser ${((at - since) / 1000).toFixed(1)} s  ${line.slice(0, 200)}`);
    if (pictures) await window.screenshot({ path: path.join(pictures, `first start ${round}.png`) });
  } finally {
    await app.close();
    fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 });
  }
}
assert.deepEqual(slow, [], 'rounds without a first show');
