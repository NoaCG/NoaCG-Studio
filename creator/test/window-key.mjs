#!/usr/bin/env node
// The way of a person with an API key of their own through the real window: get the program, a key that is refused, one
// that works, the question before the first message, the cost, the limit, and the key taken away. The agent and Anthropic
// are stand-ins. Needs a screen (on Linux: xvfb-run).
//   node test/window-key.mjs [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { _electron } from 'playwright-core';

const pictures = process.argv[2];
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator key ')));
const KEY = 'sk-ant-api03-made-up-key-for-the-window-WXYZ';
const at = (name) => path.join(root, name);
const read = (name) => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), 'utf8') : '');
fs.writeFileSync(at('how.json'), '{}');
fs.writeFileSync(at('signed.txt'), 'yes');

let app; let window;
async function open() {
  app = await _electron.launch({
    executablePath: electron,
    args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), fileURLToPath(new URL('window-start.mjs', import.meta.url))],
    env: { ...process.env, CREATOR_TEST: root, CREATOR_KEY: '1' },
  });
  window = await app.firstWindow();
  window.setDefaultTimeout(20_000);
  window.on('pageerror', (error) => { throw error; });
  await window.waitForURL((url) => url.protocol === 'noacg-creator:');
}
let count = 0;
const see = async (name) => { if (pictures) { fs.mkdirSync(pictures, { recursive: true }); await window.screenshot({ path: path.join(pictures, `${String(count += 1).padStart(2, '0')} ${name}.png`) }); } };
const text = (where) => window.locator(where).innerText();
const says = (where, what) => window.waitForFunction(([place, words]) => document.querySelector(place)?.innerText.includes(words), [where, what]);
const send = async (words) => { await window.fill('#message', words); await window.press('#message', 'Enter'); };

await open();
await window.click('#newproject');
await window.fill('#name', 'Evening news');
await window.press('#name', 'Enter');
await window.waitForSelector('#work:not([hidden])');

// The agent stands in the settings, and its program comes with a press.
await window.evaluate(() => document.getElementById('options').showModal());
const row = '#agents .row[data-id="claude-key"]';
await says(row, 'Needs your own Anthropic API key');
await see('settings, before');
fs.writeFileSync(at('part.txt'), '');
await window.click('#agents button:has-text("Look again")');
await window.click(`${row} button:has-text("Add your API key")`);
await says('#ownkey', 'Creator asks Anthropic whether the key works');
await see('the key, empty');

await window.fill('#ownkey input', 'hello');
await window.click('#ownkey button:has-text("Save key")');
await says('#ownkey', 'does not look like an Anthropic API key');
assert.equal(read('asked.txt'), '');
await window.fill('#ownkey input', `${KEY.slice(0, -3)}BAD`);
await window.click('#ownkey button:has-text("Save key")');
await says('#ownkey', 'does not accept this API key');
await see('the key, refused');
await window.fill('#ownkey input', KEY);
await window.click('#ownkey button:has-text("Save key")');
await says('#ownkey', 'Your key ends in WXYZ');
await says('#ownkey', 'Saved. The key works.');
assert.equal(await window.inputValue('#ownkey input'), '');
assert.deepEqual(read('asked.txt').trim().split('\n').map((line) => line.split(' ').slice(0, 2).join(' ')), Array(2).fill('GET https://api.anthropic.com/v1/models?limit=1'));
await see('the key, saved');
await window.selectOption('#ownkey select', '10');
await window.click('#ownkey button:has-text("Close")');
await says(row, 'Billed by use. Your key ends in WXYZ');
await see('settings, after');
await window.click('#options button:has-text("Close")');

// It is chosen, and says how it is paid before anything is sent.
await window.click('#agent');
await window.click('#who label:has-text("Claude")');
await says('#who', 'Billed by use to your Anthropic account.');
await window.waitForSelector('#who #level');
assert.equal(await window.inputValue('#who #level'), 'medium');
assert.match(await text('#agent'), /Medium/);
await see('the menu');
await window.keyboard.press('Escape');
await send('Make a lower third');
await says('body', 'Anthropic bills each message to your API key.');
assert.equal(read('keyed.json.sent'), '');
await see('the question');
fs.writeFileSync(at('how.json'), JSON.stringify({ waits: 1500 }));
await window.click('label:has-text("Use my key"), button:has-text("Use my key")');
await says('#rule', 'Billed by use. The cost comes when it is done.');
await says('body', 'The key is [your API key].');
await says('#rule', 'About $1.00 in this project');
assert.equal(JSON.parse(read('keyed.json.sent').trim()).limit, 10);
await see('after a message');

// Without the key nothing is sent any more.
await window.click('#agent');
await window.click('#who button:has-text("API key and limit")');
await see('the key, with a cost');
await window.click('#ownkey button:has-text("Remove key")');
await says('#ownkey', 'works on until you delete it');
await window.click('#ownkey button:has-text("Make a key")');
await window.click('#ownkey button:has-text("Close")');
assert.equal(read('pages.txt').trim(), 'https://platform.claude.com/keys/api-keys');
await send('Another one');
await says('body', 'Claude needs your Anthropic API key. Nothing was sent.');
assert.equal(read('keyed.json.sent').trim().split('\n').length, 1);
await see('without a key');

const page = await window.content();
assert.ok(!page.includes(KEY));
await app.close();
// What a walk writes down itself is no fault of Creator.
const own = ['asked.txt'];
for (const one of fs.readdirSync(root, { recursive: true, withFileTypes: true })) if (one.isFile() && !own.includes(one.name)) assert.ok(!fs.readFileSync(path.join(one.parentPath, one.name)).includes(KEY), path.join(one.parentPath, one.name));
console.log('The walk with a key holds.');
