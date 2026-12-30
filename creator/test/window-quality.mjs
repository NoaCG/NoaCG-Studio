#!/usr/bin/env node
// Five new requests for one signed-in agent, each in a project of its own in Creator's window. Not for
// the automatic checks: it uses the plan of whoever is signed in. It never signs in, and adds nothing to
// NoaCG Studio.
//   node window-quality.mjs <program> <new folder for the report> <claude|codex|antigravity> [requests, such as 2-5] [more]
// After each graphic it waits for a file fix-<n>.txt in that folder: "ok", "not seen", or a correction in plain words.
// "more" makes three others instead, all in one project.
// "page <folder>" in place of the program makes one page of the pictures of all agents, without their names
// and in a mixed order, from the reports in that folder. "which is which.txt" beside it tells them apart.
// A question of the agent waits for answer-<n>.txt with "allow" or "refuse".
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const [program, given, id, which = '1-5', more] = process.argv.slice(2);
if (program === 'page' && given) {
  const all = fs.readdirSync(given).filter((one) => fs.existsSync(path.join(given, one, 'last'))).flatMap((one) => fs.readdirSync(path.join(given, one, 'last')).map((file) => ({ from: one, file })));
  for (let i = all.length - 1; i > 0; i -= 1) { const j = Math.floor(Math.random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  all.sort((a, b) => a.file.localeCompare(b.file));
  const letter = (i) => String.fromCharCode(65 + i);
  const pictures = all.map(({ from, file }, i) => `<figure><figcaption>${file.replace(/\.png$/, '')}, picture ${letter(i)}</figcaption><img src="data:image/png;base64,${fs.readFileSync(path.join(given, from, 'last', file), 'base64')}"></figure>`);
  fs.writeFileSync(path.join(given, 'pictures.html'), `<!doctype html><meta charset="utf-8"><title>Which would you put on air?</title><style>body{background:#15171c;color:#eee;font:18px system-ui;margin:32px auto;max-width:1100px}img{width:100%}figure{margin:0 0 40px}</style><h1>Which would you put on air?</h1>${pictures.join('')}`);
  fs.writeFileSync(path.join(given, 'which is which.txt'), all.map(({ from, file }, i) => `${letter(i)}: ${from}, ${file}`).join('\n'));
  console.log(`${all.length} pictures`);
  process.exit();
}
if (!program || !given || !id || fs.existsSync(given)) {
  console.error('Usage: node window-quality.mjs <program> <new folder for the report> <claude|codex|antigravity>');
  process.exit(2);
}
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 160"><rect width="160" height="160" rx="36" fill="#0b6e4f"/><path d="M44 36v88M44 84l52-48M66 66l34 58" stroke="#fff" stroke-width="18" fill="none" stroke-linecap="round"/><circle cx="126" cy="38" r="12" fill="#ffb400"/><text x="182" y="76" font-family="Arial,sans-serif" font-weight="700" font-size="52" fill="#0b6e4f">Kampus</text><text x="182" y="130" font-family="Arial,sans-serif" font-weight="700" font-size="52" fill="#ffb400">Live</text></svg>';
const REQUESTS = [
  ['name', 'Lower third for a local news interview. Name: Aino Väisänen-Kristoffersson, title: Chair of the regional hospital board. It must also work when I type a very short name.'],
  ['score', 'Scoreboard for a floorball match, Falcons against Lakeside Rovers, with the period and a clock that counts up to 20 minutes. I need buttons for a goal to each team and for the next period.'],
  ['table', 'Results of a cross-country race, top eight with place, name, club and time. Make up the eight. I will change the names and times between the races, and sometimes there are only five.'],
  ['quiz', 'Quiz question with four answers. First the question, then the answers one by one, then show which one is right. Question: Which planet has the shortest day? Jupiter, Saturn, Mars, Venus. Right: Jupiter.'],
  ['logo', "Opening title for our school's evening show, 'Kampus Live', with our logo.", LOGO],
];
// All in one project, each with one correction, whatever the first try was.
const TOGETHER = [
  ['sponsor', 'A small sponsor strip for the bottom right corner: "Presented by", and under it the name Northwind Energy.'],
  ['quote', 'A quote on the full screen: "We came here to win, and we did it together." Said by Leena Koskinen, team captain.'],
  ['weather', 'Weather for three days: Monday 4 degrees and rain, Tuesday 1 degree and snow, Wednesday minus 3 degrees and sun.'],
];
const [LONG, SHORT] = ['Maximilian Featherstonehaugh-Väisänen', 'Li'];

const out = path.resolve(given);
fs.mkdirSync(out, { recursive: true });
// On a Mac the program is Contents/MacOS/NoaCG Creator.
const packaged = ['resources', '../Resources'].map((folder) => path.join(path.dirname(path.resolve(program)), folder, 'app', 'package.json')).find((file) => fs.existsSync(file));
const { _electron } = createRequire(packaged ?? import.meta.url)('playwright-core');
const note = (line) => { console.log(line); fs.appendFileSync(path.join(out, 'report.md'), `${line}\n`); };
const wait = (seconds) => new Promise((resolve) => { setTimeout(resolve, seconds * 1000); });

const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
const app = await _electron.launch({ executablePath: path.resolve(program), env, args: [...(process.env.CREATOR_APP ? ['--no-sandbox', process.env.CREATOR_APP] : []), `--user-data-dir=${path.join(out, 'data')}`] });
// Only while this window is open: the computer does not fall asleep by itself in the middle of the trial.
await app.evaluate(({ powerSaveBlocker }) => { powerSaveBlocker.start('prevent-display-sleep'); }).catch(() => {});
const window = await app.firstWindow();
window.setDefaultTimeout(60_000);
const act = (...args) => window.evaluate((all) => window.creator.do(...all), args);
const view = () => act('view');
let pictures = 0;
let missing = 0; // pictures that did not come since the last question to the judge
/** A picture of the whole window. While it is minimized Windows draws only some of it, so it comes back first. */
async function shot() {
  const back = await app.evaluate(({ BrowserWindow }) => { const small = BrowserWindow.getAllWindows().find((one) => one.isMinimized()); small?.restore(); return Boolean(small); });
  if (back) { note('  THE WINDOW WAS MINIMIZED, and this test brought it back'); await wait(2); }
  try { return await window.screenshot({ timeout: 30_000 }); } catch (error) { missing += 1; throw error; }
}
const see = async (name) => { const whole = await shot(); pictures += 1; const file = `${String(pictures).padStart(3, '0')} ${name}.png`; fs.writeFileSync(path.join(out, file), whole); return file; };
/** Only the graphic, cut out of a picture of the window. */
async function part() {
  const whole = await shot();
  const { x, y, width, height } = await window.locator('#picture').boundingBox();
  const page = await window.evaluate(() => innerWidth);
  const cut = await app.evaluate(({ nativeImage }, [data, box, wide]) => {
    const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
    const by = image.getSize().width / wide;
    return image.crop(Object.fromEntries(Object.entries(box).map(([side, value]) => [side, Math.round(value * by)]))).toPNG().toString('base64');
  }, [whole.toString('base64'), { x, y, width, height }, page]);
  return Buffer.from(cut, 'base64');
}
/** The newest picture of each graphic is the one for the page that compares them. */
async function keep(tag) { fs.mkdirSync(path.join(out, 'last'), { recursive: true }); fs.writeFileSync(path.join(out, 'last', `${tag}.png`), await part()); }
/** What whoever runs this wrote into a file, or null when nobody did in time. */
async function told(name, minutes) {
  const file = path.join(out, name);
  for (const end = Date.now() + minutes * 60_000; !fs.existsSync(file) && Date.now() < end;) await wait(1);
  await wait(0.5);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim() : null;
}

const user = os.userInfo().username;
const masked = (value) => JSON.stringify(value).replaceAll(user, '<user>');
/** The line above the picture, and the last lines of the chat, as they are on the screen. */
const said = async () => ({
  above: (await window.innerText('#state').catch(() => 'not seen')).replace(/\s+/g, ' ').trim() || 'nothing',
  chat: (await window.locator('#talk .done').last().innerText({ timeout: 2000 }).catch(() => 'not seen')).replace(/\s+/g, ' ').trim(),
});
/** Both, each time they change, until the check is over. */
async function stands(title) {
  const start = Date.now();
  let before = '';
  let now;
  do {
    now = await view();
    const line = `above the picture "${(await said()).above}", in the chat "${(await said()).chat}", checks ${JSON.stringify(now.checks)}, notice ${JSON.stringify(now.notice)}`;
    if (line !== before) note(`  after ${Math.round((Date.now() - start) / 1000)} s: ${line}`);
    before = line;
    await wait(1);
  } while (Date.now() - start < 5000 || (Date.now() - start < 120_000 && Object.values(now.checks ?? {}).some((how) => how !== 'passed' && how !== 'fault')));
  const done = now.entries.findLast((one) => one.type === 'done');
  if (!done) return;
  const { end, pictures: seen, looks, looked, checks, changed, order } = done;
  note(`  what Creator counted: ${masked({ end, pictures: seen, looks, looked, changed })}`);
  fs.appendFileSync(path.join(out, 'looks.jsonl'), `${masked({ request, title, end, pictures: seen, looks, looked, changed, checks, order })}\n`);
}

let request = '';
let questions = 0;
/** Sends a message and waits for its end. */
async function say(title, text, minutes) {
  const first = (await view()).entries.length;
  const start = Date.now();
  const asked = questions;
  await window.fill('#message', text);
  await window.press('#message', 'Enter');
  await wait(2);
  let late = false;
  for (const known = new Set(); ;) {
    const now = await view();
    if (now.state === 'idle') break;
    if (Date.now() - start > minutes * 60_000) { late = true; await act('stop'); await wait(30); break; }
    for (const one of now.waiting) {
      if (known.has(one)) continue;
      known.add(one);
      const n = questions += 1;
      const { picture: _picture, ...entry } = now.entries.find((each) => each.id === one) ?? {};
      note(`- QUESTION ${n}: ${JSON.stringify(entry).slice(0, 1200)}`);
      const answer = await told(`answer-${n}.txt`, 10);
      const allow = /^allow$/i.test(answer ?? '');
      note(`  answered: ${answer === null ? 'nobody did, so refuse' : allow ? 'allow' : 'refuse'}`);
      await (entry.type === 'asked' ? act('reply', one, null) : act('answer', one, allow ? 'allow' : 'refuse'));
    }
    await wait(1);
  }
  await wait(3);
  const now = await view();
  const mine = now.entries.slice(first);
  const done = mine.findLast((one) => one.type === 'done');
  note(`- ${title}: ${Math.round((Date.now() - start) / 1000)} s, ${questions - asked} permission questions, end "${late ? 'too late, stopped by this test' : done?.end}", graphics: ${now.graphics.map((one) => one.name).join(', ') || 'none'}, checks: ${(done?.checks ?? []).map((one) => (one.ok ? 'passed' : one.away ? 'not run' : 'fault found')).join(', ') || 'none'}`);
  note(`  the last words: ${(mine.findLast((one) => one.type === 'agent')?.text ?? 'none').replace(/\s+/g, ' ').slice(0, 500)}`);
  await stands(title);
  return { now, asks: Boolean(done?.asks) };
}

const panel = () => window.frameLocator('#panels iframe:visible').first();
const names = async () => (await panel().locator('.actions button:visible').allInnerTexts()).map((one) => one.replace(/\s+/g, ' ').trim()).filter(Boolean);
async function press(name) {
  const at = (await names()).indexOf(name);
  if (at < 0) return false;
  const button = panel().locator('.actions button:visible').nth(at);
  if (!await button.isEnabled()) return false;
  await button.click({ timeout: 5000 });
  await wait(3);
  return true;
}
const find = async (word) => (await names()).find((one) => new RegExp(`\\b${word}\\b`, 'i').test(one));

/** The graphic's own buttons, such as a goal or the next period. */
const mine = () => panel().locator('.events button:visible');
const label = (text) => text.replace(/[^\p{L}\p{N} +−-]/gu, '').replace(/\s+/g, ' ').trim();
async function pressOwn(name) {
  const at = (await mine().allInnerTexts()).map(label).indexOf(name);
  if (at < 0 || !await mine().nth(at).isEnabled()) return false;
  await mine().nth(at).click({ timeout: 5000 });
  await wait(2);
  return true;
}
/** What the graphic shows as a clock, in seconds. */
const clock = async () => { const found = (await window.frameLocator('#picture iframe').locator('body').innerText()).match(/\b(\d{1,2}):(\d\d)\b/); return found ? Number(found[1]) * 60 + Number(found[2]) : null; };
/** The time runs ahead in the graphic and in its controls, so that nobody waits for 20 minutes. A page that loads again
 *  after that has the real time, and `kept` tells. */
async function ahead(seconds) {
  const jump = (ms) => { const now = Date.now.bind(Date); Date.now = () => now() + ms; const tick = performance.now.bind(performance); performance.now = () => tick() + ms; window.ahead = true; };
  for (const frame of window.frames()) if (frame !== window.mainFrame()) await frame.evaluate(jump, seconds * 1000).catch(() => {});
}
const kept = () => window.frameLocator('#picture iframe').locator('body').evaluate(() => window.ahead === true);
async function own(tag, kind, step) {
  let buttons = [];
  await step('its own buttons', async () => { buttons = (await mine().allInnerTexts()).map(label); return buttons.join(' | ') || 'none'; });
  const start = buttons.find((one) => /start/i.test(one));
  if (kind === 'score') {
    await step('the clock at 20 minutes', async () => {
      if (!start || !await pressOwn(start)) return 'NOT TRIED, there is no button that starts it';
      const first = await clock();
      if (first === null) return 'NOT TRIED, no clock was found in the graphic';
      let from = first;
      for (let left = 10; left && (from === null || from <= first); left -= 1) { await wait(1); from = await clock(); }
      if (from === null || from <= first) return `NOT TRIED, the clock stayed at ${first} s`;
      await ahead(19 * 60 + 56 - from);
      const seen = [];
      for (let n = 1; n <= 3; n += 1) { await wait(n === 1 ? 1 : 3); seen.push(`${await clock()} s in ${await see(`${tag} clock ${n}`)}`); }
      if (!await kept()) return `NOT TRIED, the graphic loaded again and lost the time of this test: ${seen.join(', ')}`;
      return `started at ${from} s, then ${seen.join(', ')} (1200 s is 20:00)`;
    });
    const next = buttons.find((one) => /next|period/i.test(one));
    if (next) await step(`"${next}" after 20 minutes`, async () => (await pressOwn(next) ? see(`${tag} ${next} after 20 minutes`) : 'it cannot be pressed now'));
  }
  // The clock went first: a button such as the end of the match may stop it for good.
  for (const name of buttons.filter((one) => one !== start).slice(0, 12)) await step(`"${name}"`, async () => (await pressOwn(name) ? see(`${tag} ${name}`) : 'it cannot be pressed now'));
  if (kind === 'table') await step('five rows', async () => {
    const rows = panel().locator('.ftable tbody tr');
    const cells = [];
    for (let i = 0; i < await rows.count(); i += 1) {
      if (!/^\D*[678]\b|^[678](th|\.)/i.test(await rows.nth(i).locator('th').first().innerText().catch(() => ''))) continue;
      for (const cell of await rows.nth(i).locator('input').all()) cells.push({ cell, was: await cell.inputValue() });
    }
    if (!cells.length) return 'NOT TRIED, the rows 6 to 8 were not found';
    // A control panel can take a field away once another one is empty.
    const gone = [];
    const fill = async (textOf) => { for (const [n, one] of cells.entries()) await one.cell.fill(textOf(one), { timeout: 5000 }).catch(() => { if (!gone.includes(n + 1)) gone.push(n + 1); }); };
    await fill(() => '');
    await press(await find('update'));
    await wait(1);
    const seen = await see(`${tag} five rows`);
    await fill(({ was }) => was);
    await press(await find('update'));
    return `${cells.length - gone.length} of ${cells.length} fields emptied${gone.length ? ` (NOT TRIED: field ${gone.join(', ')} could not be filled)` : ''}, ${seen}`;
  });
}

/** Every button, long and short words, out and in again: a picture of each. What cannot be tried is told. */
async function tryIt(tag, kind, whole) {
  const step = async (what, work) => { try { note(`  ${what}: ${await work()}`); } catch (error) { note(`  ${what}: NOT TRIED, ${error.message.split('\n')[0]}`); } };
  await step('as made', async () => { await keep(whole); return see(`${tag} as made`); });
  let all = [];
  await step('its buttons', async () => { all = await names(); return all.join(' | ') || 'none'; });
  const common = /\b(play|stop|update|next|live)\b/i;
  let steps = 0; // how often Next adds something, before it takes the graphic out
  const shown = () => panel().locator('.card.on-air').count();
  await step('Next, pressed until nothing changes', async () => {
    const next = await find('next');
    const seen = [];
    let before = await part();
    const tells = await shown();
    for (let n = 1; next && n <= 10 && await press(next); n += 1) {
      const now = await part();
      if (now.equals(before)) break;
      before = now;
      if (!tells || await shown()) steps = n;
      seen.push(await see(`${tag} Next ${n}`));
    }
    return seen.join(', ') || 'nothing changed, or there is no such button';
  });
  for (const name of all.filter((one) => !common.test(one)).slice(0, 8)) await step(`"${name}"`, async () => (await press(name) ? see(`${tag} button`) : 'it cannot be pressed'));
  await step('Stop', async () => (await press(await find('stop')) ? see(`${tag} Stop`) : 'no such button'));
  await step('Play again', async () => (await press(await find('play')) ? see(`${tag} Play again`) : 'no such button'));
  await own(tag, kind, step);
  // Words only. Numbers, times and lists of lines stay.
  const boxes = panel().locator('.field input[type="text"]:visible, .field input:not([type]):visible');
  const words = [];
  await step('fields with words', async () => {
    for (let i = 0; i < await boxes.count(); i += 1) if (/^[^\d|]{3,60}$/.test(await boxes.nth(i).inputValue()) && await boxes.nth(i).isEditable()) words.push({ i, was: await boxes.nth(i).inputValue() });
    return words.length;
  });
  if (!words.length) return;
  const fill = async (textOf) => {
    for (const [n, { i, was }] of words.entries()) await boxes.nth(i).fill(textOf(n) ?? was);
    await press(await find('update'));
    await wait(1);
  };
  // From the beginning again, and with the first long words on to the last step: a quiz shows its answers late.
  if (steps) await step('from the beginning', async () => { await press(await find('stop')); await press(await find('play')); return `then Next ${steps} times`; });
  await step('long words', async () => { await fill(() => LONG); return see(`${tag} long words`); });
  if (steps) await step('long words, everything shown', async () => {
    for (let n = 0; n < steps; n += 1) if (!await press(await find('next'))) return `NOT TRIED, Next could not be pressed after ${n} of ${steps}`;
    return see(`${tag} long words, everything shown`);
  });
  await step('short words', async () => { await fill(() => SHORT); return see(`${tag} short words`); });
  for (const [n, { was }] of words.slice(0, 6).entries()) await step(`the field with "${was}" empty`, async () => { await fill((at) => (at === n ? '' : null)); return see(`${tag} field ${n + 1} empty`); });
  await step('as before', async () => { await fill(() => null); return see(`${tag} as before`); });
}

try {
  note(`# Quality trial with ${id}, ${new Date().toISOString()}, ${process.platform}`);
  await window.waitForSelector('#agents .row', { state: 'attached' });
  await wait(process.env.CREATOR_APP ? 2 : 15);
  // Its own data folder does not have the part yet that Claude Code needs.
  const part = window.locator('#agents .row:has-text("Claude") button:has-text("Get it")');
  if (id === 'claude' && (await view()).agents.find((one) => one.id === id)?.part) {
    if (!await part.isVisible()) await window.click('#settings');
    await part.click();
    for (let left = 150; left && (await view()).agents.find((one) => one.id === id).part; left -= 1) await wait(1);
    if (await window.locator('#options[open]').count()) await window.keyboard.press('Escape');
  }
  const about = (await view()).agents.find((one) => one.id === id);
  note(`- ${about?.name} ${about?.version}, Creator ${(await view()).version}, problem: ${about?.problem ?? 'none'}`);
  if (!about || about.problem) throw new Error(`${id} cannot be used here`);
  await act('agent', id);

  let project;
  const [from, to = 9] = which.split('-').map(Number);
  for (const [i, [short, text, logo]] of (more ? TOGETHER : REQUESTS).entries()) {
    if (i + 1 < from || i + 1 > to) continue;
    const tag = more ? `more ${i + 1} ${short}` : `${i + 1} ${short}`;
    request = tag;
    note(`\n## ${tag}`);
    try {
      if (!more || !project) {
        if (await window.isVisible('#home')) await window.click('#home');
        project = `Agent trial quality ${id} ${more ? 'more' : i + 1} ${new Date().toISOString().slice(11, 16).replace(':', '')}`;
        if (await window.isVisible('#without')) await window.click('#without');
        // On a new computer a finished show opens first.
        const { begins, project: there } = await view();
        if (begins || there) { await window.waitForSelector('#strip button:has-text("Thank you")'); await window.click('#home'); }
        await window.click('#newproject');
        await window.fill('#name', project);
        await window.click('#new button');
        await window.waitForSelector('#work:not([hidden])');
      }
      const had = (await view()).graphics.map((one) => one.name);
      if ((await view()).agent !== id) await act('agent', id);
      if (logo) {
        await window.evaluate((svg) => window.creator.add([new File([svg], 'Kampus Live logo.svg', { type: 'image/svg+xml' })]), logo);
        await wait(2);
      }
      let { now, asks } = await say('first try', text, 20);
      if (!now.graphics.length && asks) {
        note('- It asked instead of making the graphic.');
        ({ now } = await say('after its question', 'Choose yourself what you think is best, and make it now.', 20));
      }
      note(`- The switch: ${await window.locator('#steps [aria-checked="true"]').innerText().catch(() => 'not seen')}, the model: ${now.model?.name ?? now.model ?? 'not told'}`);
      const made = now.graphics.filter((one) => !had.includes(one.name));
      if (!made.length) { note(`- NO GRAPHIC. ${await see(`${tag} no graphic`)}`); continue; }
      // The new one, when the project has more of them.
      if (now.graphics.length > 1) await window.locator('#strip button').nth(now.graphics.findIndex((one) => one.name === made[0].name)).click({ timeout: 5000 }).catch((error) => note(`- The new graphic could not be chosen: ${error.message.split('\n')[0]}`));
      await wait(5);
      await tryIt(`${tag} try 1`, short, tag);
      for (let n = 1; n <= (more ? 1 : 2); n += 1) {
        note(`- JUDGE ${i + 1}-${n}: write "ok" or a correction in plain words into fix-${i + 1}-${n}.txt${missing ? `. ${missing} PICTURES DID NOT COME, so this cannot be passed: write "not seen"` : ''}`);
        missing = 0;
        const fix = await told(`fix-${i + 1}-${n}.txt`, more ? 8 : 20);
        note(`  said: ${fix ?? 'nothing in time, so it goes on'}`);
        if (/^not seen/i.test(fix ?? '')) { note('  NOT JUDGED'); break; }
        const fine = !fix || /^ok\b/i.test(fix);
        if (fine && !more) break;
        await say(`correction ${n}`, fine ? 'Make the biggest text a little larger. Change nothing else.' : fix, 15);
        await wait(5);
        await tryIt(`${tag} try ${n + 1}`, short, tag);
      }
      if (more) continue;
      // Closed and opened again.
      await window.click('#home');
      await window.click(`#list button:has-text("${project}")`);
      await window.waitForSelector('#work:not([hidden])');
      await wait(6);
      await keep(tag);
      note(`- Opened again: ${await see(`${tag} opened again`)}`);
      await stands(`${tag} opened again`);
    } catch (error) {
      note(`- THIS REQUEST STOPPED: ${error.message.split('\n')[0]} (picture: ${await see(`${tag} stopped`).catch(() => 'none')})`);
      await act('stop').catch(() => {});
      await wait(5);
    }
  }
} catch (error) {
  note(`\n## The trial itself stopped\n${error.stack}`);
  process.exitCode = 1;
}
// An agent that still works would make it ask, and nobody is here to answer.
await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); }).catch(() => {});
await app.close();
note('\n## After closing');
process.exit();
