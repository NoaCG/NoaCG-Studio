#!/usr/bin/env node
// Three whole shows through the real window: how they grow, what is said when something is missing, and how they
// get to NoaCG Studio. The graphics are real and so are their checks. The agent is a stand-in that delivers
// finished work (stand-in-show.mjs), and so are the answers of NoaCG Studio: nothing is sent anywhere.
// Needs a screen (on Linux: xvfb-run), a browser for `noacg validate`, and noacg.studio for its own maker.
//   node test/window-show.mjs [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { _electron } from 'playwright-core';
import { makeShows } from './shows/make.mjs';
import { SHOWS } from './shows/shows.mjs';

const pictures = process.argv[2];
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator show ')));
const built = path.join(top, 'shows');
let app; let window; let root; let step = 'start';

const see = async (name) => { step = name; if (pictures) await window.screenshot({ path: path.join(pictures, `show ${name}.png`) }); };
const view = () => window.evaluate(() => window.creator.do('view'));
const until = async (what, wanted, seconds = 25) => {
  let now;
  for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
    now = await what().catch((error) => error.message);
    if (now === wanted) return;
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  assert.equal(now, wanted, step);
};
const idle = () => until(async () => (await view()).state, 'idle', 120);
const say = async (text) => { await idle(); await window.fill('#message', text); await window.press('#message', 'Enter'); await until(async () => (await view()).state !== 'idle', true); };
/** The names below the picture, from left to right. An empty place is in brackets. */
const tiles = () => window.locator('#strip > .planned, #strip > .t > button:not(.bin), #strip > button:not(#another)').evaluateAll((all) => all.map((one) => (one.matches('.planned') ? `(${one.title === 'Not made yet' && one.innerText.trim()})` : one.querySelector('span').innerText.trim() + (one.matches('.making') ? '…' : ''))).join(' | '));
/** With what is folded away in it. */
const talk = () => window.locator('#talk .done').last().evaluate((one) => { for (const fold of one.querySelectorAll('details.well')) fold.open = true; return one.innerText; });
/** The last answer has these words. The window is drawn a moment after the program says that it is idle. */
const answers = (...words) => until(async () => { const all = await talk(); return words.every((one) => (one instanceof RegExp ? one.test(all) : all.includes(one))) || all; }, true);
const inOrder = ({ cues }) => [...new Set(cues.map(({ graphic }) => graphic).filter(Boolean))];

async function open(name, way, more = {}) {
  root = path.join(top, name);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'signed.txt'), 'yes');
  app = await _electron.launch({
    executablePath: electron,
    args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), fileURLToPath(new URL('window-start.mjs', import.meta.url))],
    env: { ...process.env, CREATOR_TEST: root, STAND_IN_SHOW: path.join(built, name), STAND_IN_WAY: way, STAND_IN_PAUSE: '1200', ...more },
  });
  window = await app.firstWindow();
  window.setDefaultTimeout(20_000);
  // A graphic can load while its files are still being written, and it loads again after that. One has a fault on purpose.
  window.on('pageerror', (error) => { if (!['Unexpected end of input', 'broken on purpose'].includes(error.message)) throw error; });
}
async function begin(name, way = '', more = {}) {
  await open(name, way, more);
  await window.click('#newproject');
  await window.fill('#name', name);
  await window.press('#name', 'Enter');
  await window.waitForSelector('#message:visible');
}
/** Opens "Export" at NoaCG Studio for a new production, and waits for what it says. */
async function studio(production) {
  await window.click('#tostudio');
  await window.click('#to-studio');
  await window.click('#studioplan button:has-text("Sign in")');
  await window.waitForSelector('#production:visible');
  await window.fill('#production', production);
  await window.press('#production', 'Enter');
}

async function hockey() {
  const { request, rundown, second } = SHOWS.hockey;
  const titles = inOrder(rundown);
  await begin('hockey', 'stops');
  await say(request);
  // The places are there before the first graphic, and the picture stays where the person put it.
  await until(async () => (await tiles()).split(' | ').map((one) => (/^\(.*\)$|…$/.test(one) ? one.replace(/[()…]/g, '') : 'made')).join(' | '), titles.join(' | '));
  await until(() => window.textContent('#state'), `0 of ${titles.length} graphics made. Stand-in is still working`);
  await see('1 places');
  await until(async () => (await view()).show.count.made, 2, 60);
  await window.click('#strip button:has-text("Back soon")');
  await see('2 growing');
  await until(async () => (await view()).show.count.made, 3, 60);
  await until(() => window.textContent('#which'), 'Back soon ⋯');
  await idle();
  const left = titles.filter((one) => !SHOWS.hockey.graphics.slice(0, 3).some(({ name }) => name === one));
  const half = titles.map((one) => (left.includes(one) ? `(${one})` : one)).join(' | ');
  await until(tiles, half);
  await answers('Not finished', 'Added to the running order: ', `Not made yet: ${left[0]} and ${left[1]}.`);
  await until(() => window.textContent('#state'), `3 of ${titles.length} graphics made`);
  await see('3 not finished');

  // After a restart it is the same, also the graphic on the picture, and the agent makes the rest.
  const looksAt = () => window.locator('#strip .t > button[aria-pressed=true]').first().innerText();
  await window.locator('#strip .t > button:not(.bin)').nth(0).click();
  const first = await until(async () => Boolean((await view()).shown), true).then(view);
  await window.locator('#strip .t > button:not(.bin)').nth(1).click();
  await until(async () => (await view()).shown !== first.shown, true);
  const looked = await looksAt();
  await app.close();
  await open('hockey', '');
  await window.click('#projects button:has-text("hockey")');
  await until(tiles, half);
  await until(looksAt, looked);
  await window.click('#talk button:has-text("Make the rest")');
  await until(async () => (await view()).state !== 'idle', true);
  await idle();
  await until(tiles, titles.join(' | '));
  await until(() => window.locator('#talk button:has-text("Make the rest")').count(), 0);
  await answers(/^Done/);
  await see('4 all made');

  // What the second request changed is told, and one step of undo takes all of it back.
  const file = path.join(root, 'documents', 'hockey', 'rundown.json');
  const before = fs.readFileSync(file, 'utf8');
  await say(second.request);
  await idle();
  await answers(/Order changed\.\n+“Goal light” sends something else now\./);
  await see('5 second request');
  await window.click('#undo');
  await until(async () => fs.readFileSync(file, 'utf8') === before, true);
  await until(tiles, titles.join(' | '));
  // A folder that is taken all together waits for its equipment cue, and the person is told so before it is added.
  await studio('Final');
  await until(async () => (await window.locator('#studioplan p').allInnerTexts()).filter((one) => one.includes('all together')).join(), '“Goal” can go on air after you settled “Goal light”, since “Goal moment” is taken all together');
  await see('5a a folder that waits');
  await app.close();
}

async function talkShow() {
  await begin('talk-show', 'fault');
  await say(SHOWS['talk-show'].request);
  await idle();
  await answers(/^Needs attention/);
  // The cues of a graphic stand below its picture, and one that is pressed is on it with its own words.
  await window.click('#strip button:has(span:text-is("Topic"))');
  const cues = () => window.locator('#cues button').evaluateAll((all) => all.map((one) => (one.ariaPressed === 'true' ? `[${one.innerText}]` : one.innerText)).join(' | '));
  await until(cues, 'Topic 1 | Topic 2 | Topic 3');
  const { origin } = (await view()).graphics.find(({ title }) => title === 'Topic');
  const page = (panel) => window.frames().find((one) => one.url().startsWith(origin) && one.url().includes('controlpanel.html') === panel);
  const [picture, box] = [() => page(false).evaluate(() => document.body.innerText.replace(/\s+/g, ' ')), () => page(true).locator('.field[data-key="f1"] input, .field[data-key="f1"] textarea')];
  const shows = (name) => until(async () => { const now = (await picture()).toLowerCase(); return now.includes(name.toLowerCase()) || now; }, true);
  await until(async () => Boolean(page(true) && page(false) && await box().count()), true);
  await shows('Why can\'t we sleep?');
  await box().fill('Typed here');
  await shows('Typed here');
  await window.click('#cues button:has-text("Topic 2")');
  await shows('Bread at four in the morning');
  await until(cues, 'Topic 1 | [Topic 2] | Topic 3');
  assert.equal(await box().inputValue(), 'Typed here');
  await new Promise((resolve) => { setTimeout(resolve, 1500); });
  await see('5b a cue');
  await window.click('#cues button:has-text("Topic 1")');
  await shows('Why can\'t we sleep?');
  await window.click('#cues button:has-text("Topic 2")');
  // Pressed once more, and with Play and a new word, the boxes are on the picture again.
  const none = 'Topic 1 | Topic 2 | Topic 3';
  for (const back of [() => window.click('#cues button:has-text("Topic 1")'), () => page(true).click('.actions button:has-text("Play")'), () => box().fill('Typed here!')]) {
    await window.click('#cues button:has-text("Topic 1")');
    await until(cues, none.replace('Topic 1', '[Topic 1]'));
    await back();
    await until(cues, none);
    await shows('Typed here');
  }
  // The panel loads by itself, and the cue gets another name: the mark, the boxes and the picture still agree.
  const order = path.join(root, 'documents', 'talk-show', 'rundown.json');
  const asked = fs.readFileSync(order, 'utf8');
  // The window looks at the show again with the next thing that a person does.
  const redrawn = async () => { for (const id of ['ask', 'auto']) await window.click(`#${id}`); };
  for (const [change, names] of [
    [() => page(true).evaluate(() => { setTimeout(() => location.reload(), 50); }), none],
    [async () => { fs.writeFileSync(order, asked.replace('"Topic 1"', '"Topic one"')); await redrawn(); }, none.replace('Topic 1', 'Topic one')],
  ]) {
    await window.click('#cues button:has-text("Topic 1")');
    await until(cues, none.replace('Topic 1', '[Topic 1]'));
    await shows('Why can\'t we sleep?');
    await change();
    await until(cues, names);
    await shows('Typed here');
  }
  fs.writeFileSync(order, asked);
  await redrawn();
  await until(cues, none);
  await box().fill('Why can\'t we sleep?');
  await shows('Why can\'t we sleep?');
  // One cue needs no list.
  await window.click('#strip button:has(span:text-is("Sponsor"))');
  await until(() => window.isVisible('#cues'), false);
  // One graphic with a fault holds back only itself, and only after the person said so.
  await studio('Tonight');
  await window.waitForSelector('#studioplan button:has-text("Add without it")');
  await see('6 held back');
  await window.click('#studioplan button:has-text("Add without it")');
  await window.click('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")');
  await until(async () => fs.existsSync(path.join(root, 'studio.json')), true);
  const { production, graphics } = JSON.parse(fs.readFileSync(path.join(root, 'studio.json'), 'utf8'));
  assert.deepEqual([production, graphics.length], ['Tonight', SHOWS['talk-show'].graphics.length - 1]);
  await see('7 added');
  await app.close();
}

async function election() {
  const { request, graphics } = SHOWS.election;
  const { name } = graphics.at(-1);
  await begin('election', 'bare', { STAND_IN_LIST: 'yes' });
  // A house rule typed by hand, and one after it.
  await window.click('#style');
  await window.fill('#house input', 'Party names always in capitals');
  await window.press('#house input', 'Enter');
  await window.waitForSelector('#house [aria-label^="Remove the rule"]');
  await window.keyboard.type('Never red and green side by side');
  await window.keyboard.press('Enter');
  await until(async () => (await view()).house.rules.length, 2);
  await see('8a house rules');
  await window.click('#house [aria-label="Remove the rule: Never red and green side by side"]');
  await until(async () => (await view()).house.rules.join(), 'Party names always in capitals');
  await window.keyboard.press('Escape');
  await until(() => window.textContent('#style'), '1 rule');
  // The list of the show comes first, and one press starts the work.
  await say(request);
  await window.waitForSelector('#attention .question.open li');
  assert.deepEqual(await window.locator('#attention .question.open li').allInnerTexts(), inOrder(SHOWS.election.rundown));
  assert.equal(await window.getAttribute('#message', 'placeholder'), 'What should change in the list?');
  await see('8b the list');
  await window.click('#attention button:has-text("Make them all")');
  await idle();
  assert.equal(await window.locator('#attention .question.open').count(), 0);
  await answers(/^Not finished/);
  await window.click(`#strip button:has-text("${name}")`);
  await until(() => window.textContent('#state'), 'Not finished');
  await see('8 only begun');
  await window.click('#talk button:has-text("Make the rest")');
  await until(async () => (await view()).state !== 'idle', true);
  await idle();
  await until(() => window.textContent('#state'), 'Done');
  await studio('Vaalit');
  // The arrows change the running order itself.
  const order = () => JSON.parse(fs.readFileSync(path.join(root, 'documents', 'election', 'rundown.json'), 'utf8')).cues.map(({ label }) => label);
  const [one, two] = order();
  await window.click(`#studioplan button[aria-label="Move down: ${one}"]`);
  await until(async () => order().slice(0, 2).join(), [two, one].join());
  // What is added is what the list shows, so it is drawn anew first.
  await window.waitForSelector(`#studioplan li:first-child:has(span:text-is("${two}"))`);
  await window.click('#studioplan button:text-matches("^Add( [0-9]+)? to Playout$")');
  await until(async () => fs.existsSync(path.join(root, 'studio.json')), true);
  await see('9 election');
  await app.close();
}

try {
  if (pictures) fs.mkdirSync(pictures, { recursive: true });
  await makeShows(built);
  for (const journey of [hockey, talkShow, election]) await journey();
  console.log('Three shows went through the window.');
} catch (error) {
  console.error(`After "${step}":`, error);
  await see('fault').catch(() => {});
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
}
