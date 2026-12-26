#!/usr/bin/env node
// Five new requests for one signed-in agent, each in a project of its own in Creator's window. Not for
// the automatic checks: it uses the plan of whoever is signed in. It never signs in, and adds nothing to
// NoaCG Studio.
//   node window-quality.mjs <program> <new folder for the report> <claude|codex|antigravity> [first request, 1 to 5]
// After each graphic it waits for a file fix-<n>.txt in that folder: "ok", or a correction in plain words.
// "page <folder>" in place of the program makes one page of the pictures of all agents, without their names
// and in a mixed order, from the reports in that folder. "which is which.txt" beside it tells them apart.
// A question of the agent waits for answer-<n>.txt with "allow" or "refuse".
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const [program, given, id, from = '1'] = process.argv.slice(2);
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
const window = await app.firstWindow();
window.setDefaultTimeout(60_000);
const act = (...args) => window.evaluate((all) => window.creator.do(...all), args);
const view = () => act('view');
let pictures = 0;
const see = async (name) => { pictures += 1; const file = `${String(pictures).padStart(3, '0')} ${name}.png`; await window.screenshot({ path: path.join(out, file) }); return file; };
/** What whoever runs this wrote into a file, or null when nobody did in time. */
async function told(name, minutes) {
  const file = path.join(out, name);
  for (const end = Date.now() + minutes * 60_000; !fs.existsSync(file) && Date.now() < end;) await wait(1);
  await wait(0.5);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim() : null;
}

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

/** Every button, long and short words, out and in again: a picture of each. What cannot be tried is told. */
async function tryIt(tag) {
  const step = async (what, work) => { try { note(`  ${what}: ${await work()}`); } catch (error) { note(`  ${what}: NOT TRIED, ${error.message.split('\n')[0]}`); } };
  await step('as made', () => see(`${tag} as made`));
  let all = [];
  await step('its buttons', async () => { all = await names(); return all.join(' | ') || 'none'; });
  const common = /\b(play|stop|update|next|live)\b/i;
  await step('Next, pressed until nothing changes', async () => {
    const next = await find('next');
    const seen = [];
    const looks = () => window.locator('#picture').screenshot();
    let before = await looks();
    for (let n = 1; next && n <= 10 && await press(next); n += 1) {
      const now = await looks();
      if (now.equals(before)) break;
      before = now;
      seen.push(await see(`${tag} Next ${n}`));
    }
    return seen.join(', ') || 'nothing changed, or there is no such button';
  });
  for (const name of all.filter((one) => !common.test(one)).slice(0, 8)) await step(`"${name}"`, async () => (await press(name) ? see(`${tag} button`) : 'it cannot be pressed'));
  await step('Stop', async () => (await press(await find('stop')) ? see(`${tag} Stop`) : 'no such button'));
  await step('Play again', async () => (await press(await find('play')) ? see(`${tag} Play again`) : 'no such button'));
  // Words only. Numbers, times and lists of lines stay.
  const boxes = panel().locator('.field input[type="text"]:visible, .field input:not([type]):visible');
  const words = [];
  await step('fields with words', async () => {
    for (let i = 0; i < await boxes.count(); i += 1) if (/^[^\d|]{3,60}$/.test(await boxes.nth(i).inputValue()) && await boxes.nth(i).isEditable()) words.push({ i, was: await boxes.nth(i).inputValue() });
    return words.length;
  });
  if (!words.length) return;
  for (const [what, text] of [['long words', LONG], ['short words', SHORT], ['one field empty', null], ['as before', undefined]]) {
    await step(what, async () => {
      for (const [n, { i, was }] of words.entries()) await boxes.nth(i).fill(text === undefined || (text === null && n) ? was : text ?? '');
      await press(await find('update'));
      await wait(1);
      return see(`${tag} ${what}`);
    });
  }
}

try {
  note(`# Quality trial with ${id}, ${new Date().toISOString()}, ${process.platform}`);
  await window.waitForSelector('#agents .row', { state: 'attached' });
  await wait(process.env.CREATOR_APP ? 2 : 15);
  // Its own data folder does not have the part yet that Claude Code needs.
  const part = window.locator('#agents .row:has-text("Claude Code") button:has-text("Get it")');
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

  for (const [i, [short, text, logo]] of REQUESTS.entries()) {
    if (i + 1 < Number(from)) continue;
    const tag = `${i + 1} ${short}`;
    note(`\n## ${tag}`);
    try {
      if (await window.isVisible('#home')) await window.click('#home');
      const project = `Agent trial quality ${id} ${i + 1} ${new Date().toISOString().slice(11, 16).replace(':', '')}`;
      await window.fill('#name', project);
      await window.click('#new button');
      await window.waitForSelector('#work:not([hidden])');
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
      if (!now.graphics.length) { note(`- NO GRAPHIC. ${await see(`${tag} no graphic`)}`); continue; }
      await wait(5);
      await tryIt(`${tag} try 1`);
      for (let n = 1; n <= 2; n += 1) {
        note(`- JUDGE ${i + 1}-${n}: write "ok" or a correction in plain words into fix-${i + 1}-${n}.txt`);
        const fix = await told(`fix-${i + 1}-${n}.txt`, 20);
        note(`  said: ${fix ?? 'nothing in 20 minutes, so it goes on'}`);
        if (!fix || /^ok\b/i.test(fix)) break;
        await say(`correction ${n}`, fix, 15);
        await wait(5);
        await tryIt(`${tag} try ${n + 1}`);
      }
      // Closed and opened again.
      await window.click('#home');
      await window.click(`#list button:has-text("${project}")`);
      await window.waitForSelector('#work:not([hidden])');
      await wait(6);
      fs.mkdirSync(path.join(out, 'last'), { recursive: true });
      await window.locator('#picture').screenshot({ path: path.join(out, 'last', `${tag}.png`) });
      note(`- Opened again: ${await see(`${tag} opened again`)}`);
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
await app.close();
note('\n## After closing');
process.exit();
