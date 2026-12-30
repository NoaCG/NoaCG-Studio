#!/usr/bin/env node
// Creator's own window with a real, signed-in agent, as a person uses it. Not for the automatic checks:
// it uses the plan of whoever is signed in. It never opens "Sign in", and adds nothing to NoaCG Studio.
//   node test/window-agents.mjs <program> <new folder for the report> <claude|codex|antigravity> [short]
// "short" leaves out what was tried often and takes about 20 minutes. A question of the agent waits for a file answer-<n>.txt in that folder, with "allow" or "refuse" in it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const [program, given, id, length] = process.argv.slice(2);
if (!program || !given || !['claude', 'codex', 'antigravity'].includes(id) || fs.existsSync(given)) {
  console.error('Usage: node window-agents.mjs <program> <new folder for the report> <claude|codex|antigravity> [short]');
  process.exit(2);
}
const out = path.resolve(given);
fs.mkdirSync(out, { recursive: true });
// On a Mac the program is Contents/MacOS/NoaCG Creator.
const packaged = ['resources', '../Resources'].map((folder) => path.join(path.dirname(path.resolve(program)), folder, 'app', 'package.json')).find((file) => fs.existsSync(file));
const { _electron } = createRequire(packaged ?? import.meta.url)('playwright-core');

const lines = [];
const note = (line) => { console.log(line); lines.push(line); fs.writeFileSync(path.join(out, 'report.md'), `${lines.join('\n')}\n`); };
const wait = (seconds) => new Promise((resolve) => { setTimeout(resolve, seconds * 1000); });
/** The agents' programs that run now, by number. */
const running = () => {
  const windows = process.platform === 'win32';
  const all = windows ? execFileSync('tasklist', ['/fo', 'csv', '/nh'], { encoding: 'utf8' }).split('\n').map((one) => one.split('","').map((part) => part.replaceAll('"', ''))) : execFileSync('ps', ['-eo', 'pid=,comm='], { encoding: 'utf8' }).split('\n').map((one) => one.trim().match(/^(\d+)\s+(.+)$/)).filter(Boolean).map(([, pid, file]) => [path.basename(file), pid]);
  return new Map(all.filter(([name]) => /^(claude|codex|agy|node)/i.test(name)).map(([name, pid]) => [pid, name]));
};

const before = running();
// A place of its own for what Creator keeps, so the person's own list of projects stays as it is.
// The program itself can run this script as Node does, but the window has to be a window.
const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
const app = await _electron.launch({ executablePath: path.resolve(program), env, args: [...(process.env.CREATOR_APP ? ['--no-sandbox', process.env.CREATOR_APP] : []), `--user-data-dir=${path.join(out, 'data')}`] });
const window = await app.firstWindow();
window.setDefaultTimeout(60_000);
const act = (...args) => window.evaluate((all) => window.creator.do(...all), args);
const view = () => act('view');
let pictures = 0;
const see = async (name) => {
  // While the window is minimized Windows draws only some of it.
  if (await app.evaluate(({ BrowserWindow }) => { const small = BrowserWindow.getAllWindows().find((one) => one.isMinimized()); small?.restore(); return Boolean(small); })) { note('  THE WINDOW WAS MINIMIZED, and this test brought it back'); await wait(2); }
  pictures += 1; const file = `${String(pictures).padStart(2, '0')} ${name}.png`; await window.screenshot({ path: path.join(out, file) });
  return file;
};
const last = async (type) => (await view()).entries.findLast((one) => one.type === type);

let questions = 0;
const name = `Agent trial ${id} ${new Date().toISOString().slice(11, 16).replace(':', '')}`;
/** Sends a message and waits for its end. A question waits for the answer of whoever runs this. */
async function say(title, text, { minutes = 20, during, press } = {}) {
  const first = (await view()).entries.length;
  const start = Date.now();
  const asked = questions;
  if (press) await press();
  else {
    await window.fill('#message', text);
    await window.press('#message', 'Enter');
  }
  await wait(2);
  let stopped = during?.();
  for (const known = new Set(); ;) {
    const now = await view();
    // Away from the project for a moment.
    if (now.project?.name !== name) { await wait(1); continue; }
    if (now.state === 'idle') break;
    if (Date.now() - start > minutes * 60_000) { note(`- After ${minutes} minutes it was stopped by this test.`); await act('stop'); stopped = null; await wait(30); break; }
    for (const one of now.waiting) {
      if (known.has(one)) continue;
      known.add(one);
      questions += 1;
      const n = questions;
      const { picture: _, ...entry } = now.entries.find((each) => each.id === one) ?? {};
      note(`- QUESTION ${n} (picture: ${await see(`question ${n}`)}): ${JSON.stringify(entry).slice(0, 1200)}`);
      console.log(`  Waiting for ${path.join(out, `answer-${n}.txt`)} with "allow" or "refuse" in it.`);
      const file = path.join(out, `answer-${n}.txt`);
      for (const end = Date.now() + 10 * 60_000; !fs.existsSync(file) && Date.now() < end;) await wait(1);
      await wait(0.5);
      const allow = fs.existsSync(file) && fs.readFileSync(file, 'utf8').trim().toLowerCase() === 'allow';
      note(`  answered: ${allow ? 'allow' : 'refuse'}`);
      await (entry.type === 'asked' ? act('reply', one, null) : act('answer', one, allow ? 'allow' : 'refuse'));
    }
    await wait(1);
  }
  await stopped;
  await wait(2);
  const now = await view();
  const mine = now.entries.slice(first);
  note(`- ${title}: ${Math.round((Date.now() - start) / 1000)} s, ${questions - asked} questions, ${mine.filter((one) => one.type === 'ran').reduce((sum, one) => sum + (one.count ?? 1), 0)} commands without a question, end "${mine.findLast((one) => one.type === 'done')?.end}", graphics: ${now.graphics.map((one) => one.name).join(', ') || 'none'}`);
  note(`  the last words: ${(mine.findLast((one) => one.type === 'agent')?.text ?? 'none').replace(/\s+/g, ' ').slice(0, 700)}`);
  if (now.notice) note(`  notice: ${now.notice}`);
  note(`  picture: ${await see(title)}`);
  return now;
}

/** What was tried on every build so far. */
async function whole() {
  note('\n## Auto');
  // The person looks at other things meanwhile, and the agent works on.
  await say('a lower third in Auto', 'Make a lower third for a morning show.', { during: async () => {
    await wait(20);
    await window.click('#settings');
    await window.keyboard.press('Escape');
    await window.click('#home');
    await wait(5);
    note(`- In the list while it works: ${(await window.innerText('#list')).replace(/\s*\n\s*/g, ' | ')} (picture: ${await see('the list while it works')})`);
    if (await window.isVisible('#without')) await window.click('#without');
    await window.click('#newproject');
    await window.fill('#name', `${name} two`);
    await window.click('#new button');
    await wait(5);
    note(`- From another project: ${(await window.innerText('#others')).replace(/\s*\n\s*/g, ' | ')} (picture: ${await see('another project')})`);
    await window.click('#home');
    await window.click(`#list button:has-text("${name}"):not(:has-text("two"))`);
    await window.waitForSelector('#work');
    note(`- Back in the project, above the picture: ${await window.innerText('#state')} (picture: ${await see('back while it works')})`);
  } });
  note(`  above the picture: ${await window.innerText('#state')}`);
  note(`  beside the switch: ${await window.innerText('#rules span')}`);
  await say('noacg whoami', 'Run the command `noacg whoami` and tell me its answer word for word.', { minutes: 5 });

  note('\n## Ask');
  await window.click('#ask');
  await say('a second graphic in Ask', 'Make a clock for the corner of the screen, in the same style.');
  await say('echo in Ask', 'Run the command `echo hello`.', { minutes: 5 });
  await say('a change in Ask', 'Make the name a little larger and look at the result.', { minutes: 10 });
  note(`  beside the switch: ${await window.innerText('#rules span')}`);
  await window.click('#auto');

  await stopAndUndo();

  note('\n## Three versions, and upright video');
  await window.click('#versions');
  await say('three versions', 'A lower third for an esports evening: player name and team.', { minutes: 30 });
  const made = (await view()).graphics.filter((one) => one.version);
  note(`- Versions: ${made.map((one) => `${one.name} "${one.title}"`).join(', ') || 'none'}`);
  for (const { version } of made) {
    await window.click(`#strip .set button:nth-of-type(${version.all.indexOf(made.find((one) => one.version.number === version.number).name) + 1})`);
    await wait(4);
    note(`  picture: ${await see(`version ${version.number}`)}`);
  }
  if (made.length > 1) {
    await window.click('#strip .set button:nth-of-type(2)');
    await window.click('#strip .choose');
    await wait(8);
    note(`- After "Use this one" at the second: ${(await view()).graphics.map((one) => one.name).join(', ')} (picture: ${await see('one version kept')})`);
    await say('a change of the kept one', 'Make the player name a little larger.', { minutes: 10 });
    await say('upright', '', { press: async () => { await window.click('#which'); await window.click('#upright'); } });
    note(`- Sizes: ${(await view()).graphics.map((one) => `${one.name} ${one.width}x${one.height}`).join(', ')}`);
  } else note('- There was nothing to choose from. The rest is NOT TRIED.');

  note('\n## Another kind, and the model');
  await say('results of a round', 'All results of the round on the whole screen: Kotka Storm 6-4 Turku Rams, Espoo Blades 3-3 Porvoo Hawks, Lahti Sting 7-2 Vaasa Sails, Oulu North 5-6 Kuopio Wolves after overtime. Dark blue and orange.');
  await window.click('#agent');
  await wait(2);
  note(`- The model: ${await window.innerText('#agent')}, in the list: ${(await window.locator('#model option').allInnerTexts()).join(' | ')} (picture: ${await see('the model')})`);
  await window.keyboard.press('Escape');
}

async function stopAndUndo() {
  note('\n## Stop and Undo');
  let pressedStop = false;
  await say('stopped in the middle', 'Make a full screen weather map of Finland with five cities. Choose the cities yourself.', { during: async () => {
    // Something is half made by then.
    const start = Date.now();
    // A new graphic is not on the picture before the agent looked at it, so what it does tells.
    while (Date.now() - start < 240_000 && (await view()).state !== 'idle' && !/graphic|files/.test((await view()).doing ?? '')) await wait(0.3);
    await wait(20);
    if ((await view()).state === 'idle') { note('- It ended before Stop could be pressed. NOT TRIED.'); return; }
    pressedStop = true;
    note(`- Stop pressed after ${Math.round((Date.now() - start) / 1000)} s, graphics then: ${(await view()).graphics.map((one) => one.name).join(', ')}`);
    const pressed = Date.now();
    await act('stop');
    while (!(await window.innerText('#talk')).includes('Stopped') && Date.now() - pressed < 60_000) await wait(0.3);
    note(`- "Stopped" after ${((Date.now() - pressed) / 1000).toFixed(1)} s`);
  } });
  for (let left = 60; left && (await view()).busy; left -= 1) await wait(1);
  const { undo } = await view();
  // Undo takes back the last change, and that is another one when nothing was stopped.
  if (undo && pressedStop) await window.click('#undo');
  await wait(4);
  note(`- ${pressedStop ? 'After' : 'Not pressed:'} Undo of "${undo}": ${(await view()).graphics.map((one) => one.name).join(', ')} (picture: ${await see('after Undo')})`);
  note(`  the chat after Undo: ${(await window.locator('#talk .done').last().innerText()).replace(/\s*\n\s*/g, ' | ')}`);
  await say('the next message', 'Which graphics are in this project? Answer in one line.', { minutes: 5 });
}

/** The sliders and lists below the picture, on a graphic that a real agent wrote. */
async function tune(graphic) {
  note('\n## Tune');
  const rows = async () => (await window.locator('#rows .row:visible').allInnerTexts()).map((one) => one.replace(/\s*\n\s*/g, ' ')).join(' | ');
  await window.click('#totune');
  await wait(4);
  note(`- The rows: ${await rows() || 'none'} (picture: ${await see('Tune')})`);
  const list = window.locator('#rows select[aria-label="In animation"]');
  if (await list.count()) {
    const others = await list.evaluate((box) => [...box.options].map((one) => one.text).filter((one) => one !== box.selectedOptions[0]?.text && one !== 'Custom'));
    note(`- In animation: ${await list.evaluate((box) => box.selectedOptions[0]?.text)}, others: ${others.join(', ')}`);
    await list.selectOption({ label: others[0] });
    await wait(1);
    note(`  picture a second after "${others[0]}": ${await see('another animation begins')}`);
    await wait(6);
    note(`  picture 6 s later: ${await see('another animation stands')}, Undo is now "${(await view()).undo}"`);
    await window.click('#undo');
    await wait(4);
    note(`  after Undo: ${await list.evaluate((box) => box.selectedOptions[0]?.text)}`);
  } else note('- There is no list of animations for this graphic.');
  const speed = window.locator('#rows input[aria-label="@speed value"]');
  if (await speed.count()) {
    await speed.fill('1.5');
    await speed.press('Enter');
    await wait(3);
    note(`- Undo after the speed was set to 1.5: "${(await view()).undo}"`);
    await say('a change after Tune', 'Make the title a little larger. Change nothing else.', { minutes: 10 });
    note(`- The speed after the agent's change: ${(await act('tuned', graphic)).speed?.value}`);
  }
  await window.click('#grounds button:has-text("Bright video")');
  note(`- Over a bright background: ${await see('over a bright background')}`);
  await window.click('#grounds button:has-text("Plain")');
  await window.click('#tocontrols');
}

/** The newest, and what can break. */
async function newest() {
  note('\n## A question in plain words');
  await say('asked in plain words', 'We need a graphic for our game night. Do not make anything yet. Ask me one short question about it in plain words in the chat, not with a question tool, and stop there.', { minutes: 5 });
  note(`  the switch shows "${await window.locator('#steps [aria-checked="true"]').innerText()}", beside it: ${await window.innerText('#rules span')}`);
  note(`  above the picture or in its place: ${(await window.innerText('#state')) || 'nothing'}, the end of the chat: ${(await window.innerText('#talk')).trim().split('\n').at(-1)}`);

  note('\n## Many values, and a spreadsheet');
  await say('a bracket', 'A playoff bracket for our StarCraft II tournament, full screen. Eight players, best of five in the quarter-finals and semi-finals, best of seven in the final. Each player has a name and a race (Terran, Zerg, Protoss), and I want to put in the scores as the evening goes on. Quarter-finals: Serral (Zerg) against Classic (Protoss), Maru (Terran) against Reynor (Zerg), herO (Protoss) against Clem (Terran), Dark (Zerg) against ByuN (Terran). Nothing has been played yet.', { minutes: 30 });
  // The first message had a question, so another one is one too many. What follows can still be tried.
  if (!(await view()).graphics.length && (await last('done'))?.asks) {
    note('- FAILED: it asked again instead of making the bracket.');
    await say('a bracket after a second question', 'Choose yourself what you think is best, and make it now.', { minutes: 30 });
  }
  const still = path.join(out, 'the saved picture.png');
  const drawn = (await view()).graphics[0]?.name;
  if (drawn) {
    await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ filePath }); }, still);
    await act('still', drawn).catch((error) => note(`  "Picture (PNG)" failed: ${error.message}`));
    for (let left = 60; left && !fs.existsSync(still); left -= 1) await wait(1);
    await wait(1);
    const head = fs.existsSync(still) ? fs.readFileSync(still) : null;
    note(`- "Picture (PNG)": ${head ? `${head.readUInt32BE(16)}x${head.readUInt32BE(20)}, ${head[25] === 6 ? 'with' : 'without'} transparency (picture: the saved picture.png)` : 'nothing was saved'}`);
  }
  if (drawn) await tune(drawn);
  // Creator makes the spreadsheet by itself, when the graphic has a field for each value.
  const open = window.locator('#data button:has-text("Fill in a spreadsheet")');
  if (!await open.count()) { note('- There is no button "Fill in a spreadsheet". NOT TRIED in Excel.'); return; }
  await open.click();
  await wait(10);
  const { notice } = await view();
  const folder = path.join(await app.evaluate(({ app: self }) => self.getPath('documents')), 'NoaCG Creator', 'Spreadsheets');
  const file = fs.readdirSync(folder).filter((one) => one.startsWith(name) && one.endsWith('.xlsx')).map((one) => path.join(folder, one)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
  note(`- "Fill in a spreadsheet" was pressed. The window says: ${notice} (picture: ${await see('its spreadsheet')})`);
  note(`- SPREADSHEET: ${file}\n  Give the first match the scores 3 and 1, save, leave it open, and write "done" into ${path.join(out, 'sheet.txt')}. Write "no" when that cannot be done.`);
  for (const end = Date.now() + 15 * 60_000; !fs.existsSync(path.join(out, 'sheet.txt')) && Date.now() < end;) await wait(1);
  await wait(0.5);
  if (!fs.existsSync(path.join(out, 'sheet.txt')) || fs.readFileSync(path.join(out, 'sheet.txt'), 'utf8').trim() !== 'done') { note('- Nobody changed it. The refresh is NOT TRIED.'); return; }
  await window.click('#data button:has-text("Refresh")');
  await wait(8);
  note(`- After "Refresh" the window says: ${(await view()).notice ?? 'nothing'} (picture: ${await see('after Refresh')})`);
}

try {
  note(`# Creator's window with ${id}, ${new Date().toISOString()}, ${process.platform}`);
  await window.waitForSelector('#agents .row >> nth=2', { state: 'attached' });
  await wait(15);
  await window.click('#settings');
  note(`- The first screen: ${(await window.innerText('#agents')).replace(/\s*\n\s*/g, ' | ')} (picture: ${await see('first screen')})`);
  // Claude Code needs a part that does not come with Creator. A person gets it with this button.
  const part = window.locator('#agents .row:has-text("Claude") button:has-text("Get it")');
  if (id === 'claude' && await part.count()) {
    // Without another agent the list stands on the first screen, behind the settings.
    if (await window.locator('#needed #agents').count()) await window.keyboard.press('Escape');
    const pressed = Date.now();
    await part.click();
    // Its row names what went wrong, so only the program knows whether the part is there.
    const there = async () => !(await view()).agents.find((one) => one.id === id).part;
    let gone = await there();
    for (let left = 150; left && !gone && !await window.locator('#agents button:has-text("Try again")').count(); left -= 1) { await wait(1); gone = await there(); }
    const row = async () => (await window.locator('#agents .row:has-text("Claude")').innerText()).replace(/\s*\n\s*/g, ' | ');
    const atOnce = await row();
    // Its program tells whether the person is signed in, and that takes a moment.
    for (let left = 45; left && (await view()).agents.find((one) => one.id === id).asking; left -= 1) await wait(1);
    note(`- "Get it" beside Claude Code: ${gone ? `ready after ${Math.round((Date.now() - pressed) / 1000)} s` : 'NOT READY'}. The row says at once: ${atOnce}, and after ${Math.round((Date.now() - pressed) / 1000)} s: ${await row()} (picture: ${await see('the part for Claude Code')})`);
  }
  if (await window.locator('#options[open]').count()) await window.keyboard.press('Escape');
  await act('agent', id);
  if (await window.isVisible('#without')) await window.click('#without');
  // On a new computer a finished show opens first.
  const { begins, project: there } = await view();
  if (begins || there) { await window.waitForSelector('#strip button:has-text("Thank you")'); await window.click('#home'); }
  await window.click('#newproject');
  await window.fill('#name', name);
  await window.click('#new button');
  await window.waitForSelector('#work');
  if ((await view()).agent !== id) throw new Error(`${id} could not be chosen: ${JSON.stringify((await view()).agents.find((one) => one.id === id))}`);

  if (length === 'short') { await newest(); await stopAndUndo(); } else await whole();

  await window.click('#settings');
  await wait(3);
  note(`- The sign-in at the end: ${(await window.innerText('#agents')).replace(/\s*\n\s*/g, ' | ')} (picture: ${await see('the settings at the end')})`);
  await window.keyboard.press('Escape');

  // What the agent's program said about itself. The chat leaves it out.
  for (const file of fs.readdirSync(path.join(out, 'data'), { recursive: true }).filter((one) => path.basename(one) === 'notices.txt')) note(`- Not shown in the chat: ${fs.readFileSync(path.join(out, 'data', file), 'utf8').trim()}`);
  note(`- The project: ${name}, last end "${(await last('done'))?.end}"`);
} catch (error) {
  note(`\n## The test itself stopped\n${error.stack}`);
  note(`picture: ${await see('the test stopped').catch(() => 'none')}`);
  process.exitCode = 1;
}
// An agent that still works would make it ask, and nobody is here to answer.
await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); }).catch(() => {});
await app.close();
await wait(15);
const now = running();
note(`\n## After closing\n- Agent programs that are new since the start (another program of the person can be one of them): ${[...now].filter(([pid]) => !before.has(pid)).map(([pid, called]) => `${called} ${pid}`).join(', ') || 'none'}`);
process.exit();
