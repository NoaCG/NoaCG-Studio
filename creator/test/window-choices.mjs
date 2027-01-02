#!/usr/bin/env node
// What a person has to see without reading the chat, and what they choose themselves, in the real window: a version that
// was not made, the look of a new graphic, the bins, another agent while one works and after its limit, the older models.
// And that nothing leaves the message box in a narrow window or with large text. Needs a screen (on Linux: xvfb-run)
// and a browser for `noacg validate`.
//   node test/window-choices.mjs [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { _electron } from 'playwright-core';
import { noacg } from '../src/check.mjs';

const pictures = process.argv[2];
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator choices ')));
const ready = path.join(root, 'ready', 'clock');
const project = path.join(root, 'documents', 'Evening news');
const flag = (name, on) => (on ? fs.writeFileSync(path.join(root, `memory.json.${name}`), '') : fs.rmSync(path.join(root, `memory.json.${name}`), { force: true }));
let window; let place = 'start';
const see = async (name) => { place = name; if (pictures) await window.screenshot({ path: path.join(pictures, `${name}.png`) }); };
const view = () => window.evaluate(() => window.creator.do('view'));
const until = async (what, wanted, seconds = 25) => {
  let now;
  for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
    now = await what().catch((error) => error.message);
    if (JSON.stringify(now) === JSON.stringify(wanted)) return;
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
  assert.deepEqual(now, wanted);
};
const say = async (words) => { await window.fill('#message', words); await window.press('#message', 'Enter'); };
const idle = () => until(async () => (await view()).state, 'idle', 60);
const names = async () => (await view()).graphics.map(({ name }) => name).sort();
/** The buttons of the message box that do not lie whole in it, or lie on each other. */
const strays = () => window.evaluate(() => {
  const box = document.getElementById('write').getBoundingClientRect();
  const all = [...document.querySelectorAll('#write button, #write select, #write textarea')].filter((one) => one.checkVisibility()).map((one) => [one.id || one.textContent, one.getBoundingClientRect()]);
  const out = all.filter(([, { left, right, top, bottom }]) => left < box.left - 0.5 || right > box.right + 0.5 || top < box.top - 0.5 || bottom > box.bottom + 0.5);
  const over = all.filter(([, a], i) => all.slice(i + 1).some(([, b]) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1));
  return [...out, ...over].map(([name]) => name);
});

for (const args of [['scaffold', '--type', 'lower-third', '--name', 'Clock', '--out', ready], ['validate', ready]]) { const { ok, output } = await noacg(args); assert.ok(ok, output); }
if (pictures) fs.mkdirSync(pictures, { recursive: true });
const MODELS = [['gpt-6.3-astra', 'GPT-6.3-Astra'], ['gpt-6.2-sol', 'GPT-6.2-Sol'], ['gpt-6.1-sol', 'GPT-6.1-Sol'], ['gpt-6-astra', 'GPT-6-Astra'], ['gpt-6-luna', 'GPT-6-Luna']].map(([value, name]) => ({ value, name }));
fs.writeFileSync(path.join(root, 'memory.json.usual'), JSON.stringify({ own: 'gpt-6.3-astra', level: 'low', models: MODELS, levels: Object.fromEntries(MODELS.map(({ value }) => [value, ['low', 'medium', 'high']])) }));
fs.writeFileSync(path.join(root, 'signed.txt'), 'yes');
const start = () => _electron.launch({
  executablePath: electron,
  args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), fileURLToPath(new URL('window-start.mjs', import.meta.url))],
  env: { ...process.env, CREATOR_TEST: root, STAND_IN_GRAPHIC: ready, CREATOR_TWO: '1' },
});
let app = await start();
const size = (width, height, zoom = 1) => app.evaluate(({ BrowserWindow }, [w, h, z]) => { const one = BrowserWindow.getAllWindows().find((all) => all.isVisible()); one.setSize(w, h); one.webContents.setZoomFactor(z); }, [width, height, zoom]);

/** Three versions by two agents. The first gives up, and that is seen without the chat. */
async function lacking() {
  await window.click('#newproject');
  await window.fill('#name', 'Evening news');
  await window.click('#new button');
  await window.waitForSelector('#starts');
  await window.click('#versions');
  const who = window.locator('#three select');
  await who.nth(1).selectOption({ label: 'Other' });
  await see('1 three versions asked');
  for (const [width, height, zoom] of [[1600, 1000, 1], [1366, 720, 1], [960, 620, 1], [1440, 900, 1.5], [1600, 1000, 2]]) {
    await size(width, height, zoom);
    await window.waitForTimeout(300);
    await see(`1 message box ${width} at ${zoom}`);
    assert.deepEqual(await strays(), [], `${width} wide at ${zoom}`);
    // Stop comes and goes with every message, and moves nothing.
    await window.click('#versions');
    const [idles, works] = await window.evaluate(() => { const stop = document.getElementById('stop'); const tall = () => document.getElementById('presses').offsetHeight; const was = tall(); stop.hidden = false; const now = tall(); stop.hidden = true; return [was, now]; });
    assert.equal(works, idles, `the message box jumps at ${width} by ${zoom}`);
    await window.click('#versions');
  }
  await size(1600, 1000);
  flag('cannot', true);
  await say('A name strap for the anchor');
  await until(async () => (await view()).state, 'working');
  await window.waitForSelector('#strip .set button:has-text("Version 2")', { timeout: 60_000 });
  await see('2 being made');
  await idle();
  await window.waitForSelector('#attention:has-text("Version 1 was not made"):has-text("It ended without making it")');
  await window.waitForSelector('#strip .lack:has-text("Not made"):has-text("Version 1")');
  await see('3 version 1 not made');
  flag('able', true);
  await window.click('#strip .lack .again');
  await idle();
  await until(() => window.locator('#strip .lack').count(), 0);
  await until(names, ['clock-version-1', 'clock-version-2', 'clock-version-3']);
  assert.equal(await window.isVisible('#attention'), false);
  // Each has a title of its own, so that a cue and a production know which one is meant.
  assert.equal(new Set((await view()).graphics.map(({ title }) => title)).size, 3);
  await see('4 all three');
  // The name that the person gives one of them stands there too, until it is undone.
  const labels = () => window.locator('#strip .set [aria-pressed] > span').allInnerTexts();
  await until(labels, ['Version 1', 'Version 2', 'Version 3']);
  await window.evaluate(() => window.creator.do('rename', 'clock-version-2', 'Final strap'));
  await until(labels, ['Version 1', 'Final strap', 'Version 3']);
  await see('4a one has a name');
  await window.click('#undo');
  await until(labels, ['Version 1', 'Version 2', 'Version 3']);
}

/** The last of two agents has its limit before it begins, so its version stands with the answer of the first one. */
async function lateLimit() {
  await window.click('#another');
  await window.click('#versions');
  await window.locator('#three select').nth(2).selectOption(JSON.stringify(['other', MODELS[0].value]));
  await say('A second strap for the guest');
  await until(async () => (await view()).state, 'working');
  flag('away', true);
  await idle();
  flag('away', false);
  assert.equal((await view()).entries.at(-1).type, 'trouble');
  await window.waitForSelector('#attention:has-text("Version 3 was not made"):has-text("used up") button:has-text("Go on with Stand-in")');
  await window.waitForSelector('#state.bad:has-text("Version 3 not made")');
  await see('4b the last one has its limit');
  await window.click('#attention button:has-text("Leave it")');
  await until(() => window.locator('#strip .lack').count(), 0);
  for (const step of await names()) if (!step.startsWith('clock-version')) await window.evaluate((name) => window.creator.do('remove', [name]), step);
}

async function looks() {
  await window.click('#strip .set button:has-text("Version 2")');
  await window.click('#another');
  await window.waitForSelector('#look');
  assert.equal(await window.getAttribute('#newlook', 'aria-checked'), 'true');
  await see('5 new look');
  await window.click('#likelook');
  assert.equal(await window.inputValue('#likewhich'), 'clock-version-2');
  await see('5b like another');
  assert.deepEqual(await strays(), []);
  await say('The results of the evening');
  await window.waitForSelector('#talk .person:has-text("New graphic, like")');
  await idle();
  await until(async () => (await names()).length, 4);
  await window.click('#another');
  assert.equal(await window.getAttribute('#newlook', 'aria-checked'), 'true', 'it counts for one message');
  // A new graphic that did not come is no "Done" either.
  flag('able', false);
  await say('A map that cannot be made');
  await window.waitForSelector('#attention:has-text("Nothing was made"):has-text("this session can only read the project")', { timeout: 60_000 });
  await window.waitForSelector('#state.bad:has-text("Nothing was made")');
  await see('5c nothing made');
  await window.click('#attention button:has-text("Leave it")');
  await until(() => window.isVisible('#attention'), false);
  assert.equal((await window.locator('#talk > *').last().innerText()).includes('Done'), false);
  // Nor one that was stopped before there was any of it.
  await window.click('#another');
  await say('Explain in about a thousand words');
  await until(async () => (await view()).state, 'working');
  await window.click('#stop');
  await window.waitForSelector('#attention:has-text("Stopped"):has-text("Nothing was made yet.") button:has-text("Try again")');
  await see('5d stopped');
  await window.click('#attention button:has-text("Leave it")');
  await until(() => window.isVisible('#attention'), false);
  // Nor one that ended at a no. Its way on is another one.
  await window.click('#another');
  await window.click('#ask');
  await say('A clock, and ask before');
  await window.click('#attention button:has-text("Don’t allow")');
  await window.waitForSelector('#attention:has-text("You said no, so"):has-text("Nothing was made yet.")');
  assert.deepEqual(await window.locator('#attention button').allInnerTexts(), ['Go on without it', 'Leave it']);
  await see('5e not allowed');
  await window.click('#attention button:has-text("Go on without it")');
  await window.waitForSelector('#talk .person:has-text("Go on without that.")');
  await idle();
  await until(() => window.isVisible('#attention'), false);
  await window.click('#auto');
  await window.click('#strip button:has-text("Version 1")');
}

async function bins() {
  await window.hover('#strip .set .t >> nth=2');
  await see('6 a bin');
  await window.click('#bin-clock-version-3');
  await window.waitForSelector('#sure[open]');
  await see('6b asks first');
  await window.keyboard.press('Enter');
  await window.waitForSelector('#sure', { state: 'hidden' });
  assert.equal((await names()).length, 4, 'Enter keeps it');
  await window.click('#bin-clock-version-3');
  await window.keyboard.press('Escape');
  assert.equal((await names()).length, 4, 'Escape keeps it');
  // A click beside the question closes it and does nothing else, one on its own text leaves it open.
  await window.click('#bin-clock-version-3');
  // So does marking that text with the mouse when it ends outside.
  await window.hover('#surehow');
  await window.mouse.down();
  await window.mouse.move(4, 300);
  await window.mouse.up();
  await window.click('#surehow');
  assert.ok(await window.isVisible('#sure'));
  const { x, y, width } = await window.locator('#bin-clock-version-2').boundingBox();
  await window.mouse.click(x + width / 2, y + 4);
  await until(() => window.isVisible('#sure'), false);
  assert.equal((await names()).length, 4, 'a click outside keeps it');
  for (const at of [0, 1]) await window.locator('#strip .set .tick').nth(at).check();
  await see('6c two chosen');
  await window.click('#pickbin');
  await window.click('#sureyes');
  await until(names, ['clock-version-3', 'results']);
  assert.equal(await window.locator('#strip .lack').count(), 0, 'removed by the person, not left out');
  await window.waitForSelector('text=2 graphics removed');
  await see('6d removed');
  await window.click('#news button:has-text("Undo"), .news button:has-text("Undo")');
  await until(async () => (await names()).length, 4);
}

/** The first Escape can belong to the open list of models. */
const shut = async () => { for (let i = 0; i < 3 && await window.isVisible('#who'); i += 1) await window.keyboard.press('Escape'); assert.equal(await window.isVisible('#who'), false); };
async function agents() {
  await window.click('#agent');
  await see('7 the agent and its models');
  await size(1366, 720, 1.5);
  await shut();
  await window.click('#agent');
  await see('7b in a low window');
  assert.ok(await window.evaluate(() => document.getElementById('who').getBoundingClientRect().top >= 0), 'the top of the menu is out of sight');
  await size(1600, 1000);
  await shut();
  await window.click('#agent');
  const model = window.locator('#who select').first();
  assert.deepEqual(await model.locator('option').allTextContents(), ['GPT-6.3-Astra (default)', 'GPT-6.2-Sol', 'GPT-6-Luna', 'Older models…']);
  await model.selectOption({ label: 'Older models…' });
  await until(() => window.locator('#who select').first().locator('option').count(), 5);
  await window.locator('#who select').first().selectOption({ label: 'GPT-6-Astra' });
  await until(async () => (await view()).model, 'gpt-6-astra');
  await shut();
  await say('Explain in about a thousand words');
  await until(async () => (await view()).state, 'working');
  await window.click('#agent');
  await window.click('#who label:has-text("Other")');
  await until(async () => (await view()).agent, 'other');
  await window.waitForSelector('#rule:has-text("Other takes your next message")');
  await see('8 another agent while one works');
  await shut();
  await window.click('#stop');
  await idle();
  await window.click('#agent');
  await see('8b what it knows');
  await window.click('#who label:has-text("Stand-in")');
  await shut();
  flag('limit', true);
  await say('Make it blue');
  await window.waitForSelector('#attention button:has-text("Go on with Other")', { timeout: 60_000 });
  await see('9 after a limit');
  flag('limit', false);
  // Closed there, the chat still has the way on.
  await window.click('#attention button:has-text("Close")');
  await window.click('#talk button:has-text("Go on with Other")');
  await until(async () => (await view()).agent, 'other');
  await idle();
  assert.equal((await view()).entries.findLast(({ type }) => type === 'done').agent, 'other');
  // It has no Auto, so it asks. The canvas shows that, and says why.
  await say('Run one and then two');
  await window.waitForSelector('#attention .question:has-text("Other has no Auto here, so it asks")');
  await see('10 a question on the canvas');
  // All of it is in sight in the smallest window too.
  await size(960, 620);
  await until(() => window.evaluate(() => innerWidth), 960);
  await see('10b in the smallest window');
  assert.ok(await window.evaluate(() => { const card = document.getElementById('attention'); const end = Math.min(card.getBoundingClientRect().bottom, innerHeight); return [...card.querySelectorAll('button')].every((one) => one.getBoundingClientRect().bottom <= end); }), 'a button of the question is out of sight');
  await size(1600, 1000);
  await window.click('#attention button:has-text("Allow")');
  await window.waitForSelector('#attention .question');
  await window.click('#stop');
  await idle();
}

/** What Creator's own end cut off stands beside the picture at the next start. */
async function cutOff() {
  await window.click('#agent');
  await window.click('#who label:has-text("Stand-in")');
  await shut();
  await say('Explain in about a thousand words');
  await window.waitForSelector('#talk .thought, #talk .agent.thought');
  app.process().kill('SIGKILL');
  await app.waitForEvent('close').catch(() => {});
  app = await start();
  window = await app.firstWindow();
  window.setDefaultTimeout(20_000);
  await window.click('#list button:has-text("Evening news")');
  await window.waitForSelector('#attention:has-text("Creator was closed before Stand-in was done")');
  await see('11 cut off');
  await window.click('#attention button:has-text("Go on with it")');
  await until(async () => (await view()).entries.findLast(({ type }) => type === 'person').text, 'Go on with it.');
  await idle();
  assert.equal(await window.isVisible('#attention'), false);
}

try {
  window = await app.firstWindow();
  window.setDefaultTimeout(20_000);
  const wrong = [];
  window.on('pageerror', (error) => { if (error.message !== 'Unexpected end of input') { wrong.push(error); console.error(error.stack); } });
  await window.waitForURL((url) => url.protocol === 'noacg-creator:');
  await until(async () => await window.isVisible('#without') || await window.isVisible('#newproject'), true);
  await lacking();
  await lateLimit();
  await looks();
  await bins();
  await agents();
  await cutOff();
  assert.deepEqual(wrong, []);
  assert.ok(fs.existsSync(project));
  console.log('What was not made, the look, the bins and the agents are right.');
} catch (error) {
  console.error(`After "${place}": ${error.stack}`);
  if (pictures) await window?.screenshot({ path: path.join(pictures, 'where it stopped.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.evaluate(({ app: one }) => one.exit(0)).catch(() => {});
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
}
