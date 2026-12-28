#!/usr/bin/env node
// What stands on the canvas while an agent works, in the real window: a drawing until the first version is there,
// which turns into it, and goes on around it until the agent is done. The stand-in agent waits for this test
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
  assert.equal(await window.isVisible('#empty:has-text("as soon as it is ready")'), true);
  await pause(1500);
  assert.equal(await moves('sketch'), true);
  await see('1a plan');
  step(1);
  await pause(2500);
  await see('1b write');
  step(2);
  await until(drawing('picture'), true);
  await see('1c the first version arrives');
  await until(shows, true, 8);
  await see('1d the first version');
  // It goes on around the graphic, and what the agent changes there does not take the graphic away.
  await until(drawing('picture'), true);
  await pause(1500);
  assert.equal(await moves('picture'), true);
  await see('1e around it');
  step(3);
  await pause(1500);
  assert.equal(await shows(), true);
  step(4);
  await until(async () => (await view()).state, 'idle', 60);
  await until(nothing, true);
  await see('1f done');

  // A change keeps its drawing. A new graphic gets another one. While the agent waits for an answer nothing moves.
  await say('Work step by step on the colors');
  await until(drawing('picture'), true);
  assert.deepEqual([(await view()).building, await shows()], ['dots', true]);
  await pause(1500);
  await see('2 a change');
  step(4);
  await until(async () => (await view()).state, 'idle', 60);
  await project('Two', 'Work step by step on a lower third and ask');
  await until(drawing('sketch'), true);
  assert.equal((await view()).building, 'blocks');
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
  if (await window.isVisible('.question.open button.first')) await window.click('.question.open button.first');
  await until(shows, true, 12);
  await see('3d the first version');
  await pause(1500);
  await see('3e around it');
  await window.click('#stop');
  await until(async () => (await view()).state, 'idle');
  await until(nothing, true);
  assert.equal(await shows(), true);

  // The third. A stop before there is anything leaves the empty canvas as it was.
  await project('Three', 'Work step by step on a lower third');
  await until(drawing('sketch'), true);
  assert.equal((await view()).building, 'draft');
  await pause(2500);
  await see('4a plan');
  step(1);
  await pause(3500);
  await see('4b write');
  await window.click('#stop');
  await until(async () => (await view()).state, 'idle');
  await until(nothing, true);
  assert.equal(await window.isVisible('#empty:has-text("Your graphics appear here.")'), true);
  await see('4c stopped');
  await say('Work step by step on a lower third');
  await until(async () => (await view()).building, 'dots');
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
  step(2);
  await until(shows, true);
  assert.equal(await nothing(), true);
  step(4);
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
