#!/usr/bin/env node
// What stands on the canvas while an agent works, in the real window: a drawing until the graphic is done, which
// turns into it. Around a graphic that is only changed it goes on until the agent is done. The stand-in agent waits for this test
// before each step. Needs a screen (on Linux: xvfb-run) and a browser for `noacg validate`.
//   node test/window-building.mjs [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { _electron } from 'playwright-core';
import { noacg } from '../src/check.mjs';

const pictures = process.argv[2];
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator building ')));
const ready = path.join(root, 'ready', 'lower-third');
let window; let place = 'start';
const see = async (name) => { place = name; if (pictures) await window.screenshot({ path: path.join(pictures, `${name}.png`) }); };
const view = () => window.evaluate(() => window.creator.do('view'));
const until = async (what, wanted, seconds = 25) => {
  let now;
  for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
    now = await what().catch((error) => error.message);
    if (now === wanted) return;
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
  assert.equal(now, wanted);
};
const pause = (time) => new Promise((resolve) => { setTimeout(resolve, time * (process.env.SLOWLY ? 6 : 1)); });
/** Lets the agent take its next step. */
const step = (n) => fs.writeFileSync(path.join(root, 'memory.json.step'), String(n));
const project = async (name, words) => {
  if (await window.isVisible('#home')) await window.click('#home');
  await window.click('#newproject');
  await window.fill('#name', name);
  await window.click('#new button');
  await window.waitForSelector('#starts');
  await say(words);
};
const say = async (words) => { step(0); await window.fill('#message', words); await window.press('#message', 'Enter'); };
const drawing = (where) => async () => await window.locator(`#${where} canvas`).count() === 1;
const nothing = async () => await window.locator('#sketch canvas, #picture canvas').count() === 0;
/** Whether the drawing moves, seen in its own points. */
const moves = (where) => window.evaluate(async (host) => {
  const look = () => document.querySelector(`#${host} canvas`)?.toDataURL();
  const before = look();
  await new Promise((resolve) => { setTimeout(resolve, 700); });
  return before !== look();
}, where);
const doing = (what) => until(async () => (await view()).doing, what);
/** The graphic is there, and nothing hides it. */
const shows = () => window.evaluate(() => { const page = document.querySelector('#picture iframe'); return Boolean(page) && !page.classList.contains('unseen') && page.getAnimations().length === 0; });

const app = await (async () => {
  for (const args of [['scaffold', '--type', 'lower-third', '--name', 'Strap', '--out', ready], ['validate', ready]]) { const { ok, output } = await noacg(args); assert.ok(ok, output); }
  if (pictures) fs.mkdirSync(pictures, { recursive: true });
  return _electron.launch({
    executablePath: electron,
    args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), fileURLToPath(new URL('window-start.mjs', import.meta.url))],
    env: { ...process.env, CREATOR_TEST: root, STAND_IN_GRAPHIC: ready },
  });
})();
try {
  window = await app.firstWindow();
  window.setDefaultTimeout(20_000);
  const wrong = [];
  window.on('pageerror', (error) => { if (error.message !== 'Unexpected end of input') wrong.push(error); });
  await window.waitForURL((url) => url.protocol === 'noacg-creator:');
  await until(async () => await window.isVisible('#without') || await window.isVisible('#newproject'), true);
  if (await window.isVisible('#without')) await window.click('#without');

  // A new person sees the wall of lights first.
  await project('One', 'Work step by step on a lower third');
  await until(drawing('sketch'), true);
  assert.equal((await view()).building, 'dots');
  assert.equal(await window.isVisible('#empty:has-text("shows here when it is done")'), true);
  await pause(1500);
  assert.equal(await moves('sketch'), true);
  await see('1a plan');
  step(1);
  await pause(2500);
  await see('1b write');
  // The agent has looked at it once and works on: nobody is given half a graphic.
  step(2);
  await until(async () => (await view()).show.tiles.map(({ state }) => state).join(), 'making');
  await until(() => window.innerText('#strip .making'), 'Strap\nBeing made');
  await pause(700);
  assert.deepEqual([(await view()).graphics.length, await window.locator('#picture iframe').count(), await drawing('sketch')()], [0, 0, true]);
  assert.equal(await moves('sketch'), true);
  await until(() => window.textContent('#now'), 'Stand-in: checking “Strap”');
  await see('1c still being made');
  step(3);
  await until(() => window.textContent('#now'), 'Stand-in: changing “Strap”');
  await pause(700);
  assert.equal(await window.locator('#picture iframe').count(), 0);
  step(4);
  await until(drawing('picture'), true, 60);
  await see('1d it arrives');
  await until(shows, true, 8);
  await until(nothing, true, 12);
  assert.equal(await window.locator('#strip button b[title=Done]').count(), 1);
  await see('1e done');

  // A change keeps its drawing. A new graphic gets another one. While the agent waits for an answer nothing moves.
  await say('Work step by step on the colors');
  await until(drawing('picture'), true);
  assert.deepEqual([(await view()).building, await shows()], ['dots', true]);
  await pause(1500);
  await see('2 a change');
  step(4);
  await until(async () => (await view()).state, 'idle', 60);
  await until(() => window.isVisible('#ready:has-text("Done")'), true);
  await see('2a a change is done');

  // A second graphic, and one more that waits for its turn. Each has a place, and the person goes from one to the other.
  const place = (name) => window.locator(`#strip button:has-text("${name}")`);
  const another = async (words) => { await window.click('#another'); await window.waitForSelector('#strip [aria-current]:has-text("New graphic")'); await say(words); };
  await another('Work step by step on a scoreboard');
  await until(drawing('sketch'), true);
  assert.equal(await place('Being made').getAttribute('aria-pressed'), 'true');
  await see('2b a second one');
  await place('Strap').first().click();
  await until(shows, true);
  await until(() => place('Being made').count(), 1);
  // The drawing is about the other one, and so is the word above the picture.
  assert.equal(await nothing(), true);
  await until(() => window.innerText('#state'), 'Stand-in is making “New graphic”');
  await see('2c back at the first');
  await place('Being made').click();
  await until(drawing('sketch'), true);
  assert.equal(await moves('sketch'), true);
  step(2);
  await until(async () => (await view()).show.tiles.some(({ state }) => state === 'making'), true);
  assert.equal(await place('Being made').getAttribute('aria-pressed'), 'true');
  assert.equal(await drawing('sketch')(), true);
  await window.click('#another');
  await window.fill('#message', 'Work step by step on a table');
  await window.press('#message', 'Enter');
  await window.waitForSelector('#strip .waits[aria-pressed=true]');
  assert.equal(await window.isVisible('#empty:has-text("starts when the one before it is done")'), true);
  assert.equal(await moves('sketch'), false);
  await see('2d one that waits');
  await place('Strap').first().click();
  await until(shows, true);
  // Only the one before it ends here, and what is on the picture stays there.
  step(4);
  await until(() => window.locator('#strip .waits').count(), 0, 60);
  await until(() => window.locator('#strip img').count(), 2, 60);
  assert.equal(await place('Strap').first().getAttribute('aria-pressed'), 'true');
  await until(async () => (await view()).state, 'idle', 60);
  await window.waitForSelector('#ready:has-text("is done")');
  // Both that came meanwhile carry the mark until they are looked at.
  assert.equal(await window.locator('#strip button b[title=Done]').count(), 2);
  await see('2e done elsewhere');
  await window.click('#ready button');
  assert.equal(await window.isVisible('#ready'), false);
  assert.equal(await place('Strap').first().getAttribute('aria-pressed'), 'false');
  await project('Two', 'Work step by step on a lower third and ask');
  await until(drawing('sketch'), true);
  assert.equal((await view()).building, 'dots');
  await pause(1500);
  await see('3a plan');
  step(1);
  await pause(2500);
  await see('3b write');
  step(2);
  await until(async () => (await view()).state, 'waiting');
  await pause(300);
  assert.equal(await moves('sketch'), false);
  await see('3c a question');
  await window.click('.question button:has-text("Red")');
  await until(async () => (await view()).show.tiles.some(({ state }) => state === 'making'), true);
  await see('3d it goes on');
  await window.click('#stop');
  await until(async () => (await view()).state, 'idle');
  // What it left is shown then, and told as not finished.
  await until(shows, true);
  await until(nothing, true);

  // The third. A stop before there is anything leaves the empty canvas as it was.
  await project('Three', 'Work step by step on a lower third');
  await until(drawing('sketch'), true);
  assert.equal((await view()).building, 'blocks');
  await pause(2500);
  await see('4a plan');
  step(1);
  await pause(3500);
  await see('4b write');
  await window.click('#stop');
  await until(async () => (await view()).state, 'idle');
  await until(nothing, true);
  assert.equal(await window.isVisible('#empty:has-text("Your graphics appear here.")'), true);
  await window.waitForSelector('#attention:has-text("Stopped"):has-text("Nothing was made yet.")');
  await see('4c stopped');
  // The same message again, with one press.
  await window.click('#attention button:has-text("Try again")');
  await until(async () => (await view()).building, 'draft');
  await until(() => window.isVisible('#attention'), false);
  await window.emulateMedia({ reducedMotion: 'reduce' });
  await until(drawing('sketch'), true);
  await pause(1500);
  assert.equal(await moves('sketch'), false);
  await see('5 less motion');

  // The switch takes it away at once, and the graphic comes without it.
  await window.click('#settings');
  await window.uncheck('#building');
  await until(nothing, true);
  await see('6 settings');
  await window.click('#options button:has-text("Close")');
  step(4);
  await until(shows, true, 60);
  assert.equal(await nothing(), true);
  await until(async () => (await view()).state, 'idle', 60);
  await until(async () => JSON.parse(fs.readFileSync(path.join(root, 'data', 'choices.json'), 'utf8')).building, false);
  assert.deepEqual(wrong, []);
  console.log('The whole walk went through.');
} catch (error) {
  console.error(`After "${place}":`, error);
  if (window) { await see('failed').catch(() => {}); console.error(JSON.stringify(await view().catch(() => null), null, 1)); }
  process.exitCode = 1;
} finally {
  await app.close().catch(() => {});
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
