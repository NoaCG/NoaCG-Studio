// A walk through the finished program, as somebody uses it who has never had it before. Nothing of the program is
// replaced, except where a step says so: an agent that only waits, and the answers of NoaCG Studio.
//   node look.mjs <program> <folder for the results> [show]      with "show" only the first start and its show
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const creator = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'creator');
const { _electron } = createRequire(path.join(creator, 'package.json'))('playwright-core');
const [program, out, only] = process.argv.slice(2).map((one, i) => (i < 2 ? path.resolve(one) : one));
fs.mkdirSync(out, { recursive: true });
const windows = process.platform === 'win32'; const mac = process.platform === 'darwin';
const inside = mac ? path.join(program.split('/Contents/')[0], 'Contents', 'Resources', 'app') : path.join(path.dirname(program), 'resources', 'app');
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'final look ')));
const data = path.join(base, 'data');
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const results = []; let at = '';
const good = (text) => { results.push(`OK    ${text}`); console.log(`OK    ${text}`); };
const note = (text) => { results.push(`      ${text}`); console.log(`      ${text}`); };
const until = async (what, is, seconds = 30) => { let now; for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(150)) { now = await Promise.resolve().then(is).catch((error) => { now = error.message; return false; }); if (now) return now; } throw new Error(`Not within ${seconds} s: ${what}`); };
let app; let child; let real; let window; let pageFaults = [];
const see = (name) => window.screenshot({ path: path.join(out, `${name}.png`) }).catch((error) => note(`no picture ${name}: ${error.message.split('\n')[0]}`));
const view = () => window.evaluate(() => window.creator.do('view'));
const shell = (script) => { const file = path.join(base, 'one.ps1'); fs.writeFileSync(file, `\ufeff${script}`); return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8', timeout: 90_000 }).trim(); };
/** The whole screen, with the questions that the system itself draws. */
const screen = (name) => {
  const file = path.join(out, `${name}.png`);
  try {
    if (mac) execFileSync('screencapture', ['-x', file], { timeout: 30_000 });
    else if (windows) shell(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$all = [Windows.Forms.SystemInformation]::VirtualScreen
$bitmap = New-Object Drawing.Bitmap $all.Width, $all.Height
[Drawing.Graphics]::FromImage($bitmap).CopyFromScreen($all.Location, [Drawing.Point]::Empty, $all.Size)
$bitmap.Save('${file}')`);
    else spawnSync('import', ['-window', 'root', file]);
  } catch (error) { note(`no picture ${name}: ${error.message.split('\n')[0]}`); }
};
async function open(env = {}) {
  app = await _electron.launch({ executablePath: program, args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), `--user-data-dir=${data}`], env: { ...process.env, ...env } });
  child = app.process();
  // On Windows the process that was started is the shell around it.
  real = await app.evaluate(() => process.pid);
  window = await app.firstWindow();
  window.setDefaultTimeout(30_000);
  window.on('pageerror', (error) => pageFaults.push(`${at}: ${error.message}`));
  await window.waitForSelector('#needed:not([hidden]), #projects:not([hidden]), #work:not([hidden])');
}
const own = (work, given) => app.evaluate(({ BrowserWindow }, [code, one]) => (0, eval)(`(${code})`)(BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().startsWith('noacg-creator:')), one), [work.toString(), given]);
const failed = [];
async function step(name, work) {
  if (process.env.ONLY && !process.env.ONLY.includes(name[0])) return;
  at = name; console.log(`\n${name}`); results.push('', name);
  try { await work(); } catch (error) { failed.push(name); results.push(`FAULT ${error.message}`); console.log(`FAULT ${error.stack}`); if (window) await see(`FAULT ${name.replace(/[^\w ]/g, '')}`); screen(`FAULT ${name.replace(/[^\w ]/g, '')} screen`); if (/^[679]/.test(name) && child?.exitCode === null) { if (windows) spawnSync('taskkill', ['/PID', String(real), '/T', '/F']); else try { process.kill(real, 'SIGKILL'); } catch { /* ended */ } await wait(2000); }  }
}
const frames = (origin, panel) => window.frames().find((one) => one.url().startsWith(origin) && one.url().includes('controlpanel.html') === panel);
const parts = async (title) => { const { origin } = (await view()).graphics.find((one) => one.title === title); return { picture: () => frames(origin, false), panel: () => frames(origin, true) }; };
const choose = async (title) => { await window.click(`#strip button:has(span:text-is("${title}"))`); await until(`${title} is shown`, async () => (await window.textContent('#which').catch(() => '')).includes(title)); };

let documents;
await step('1 First start and the sample show', async () => {
  const began = Date.now();
  await open();
  documents = path.join(await app.evaluate(({ app: a }) => a.getPath('documents')), 'NoaCG Creator');
  const { version, build } = await view();
  note(`version ${version}, build ${build?.commit ?? '(says none)'}`);
  if (process.env.COMMIT && !only) assert.equal(build.commit, process.env.COMMIT);
  await see('1a first window');
  if (await window.isVisible('#without')) await window.click('#without');
  await window.waitForSelector('#strip button:has-text("Thank you")', { timeout: 100_000 });
  good(`the show is there ${((Date.now() - began) / 1000).toFixed(1)} s after the start`);
  const now = await view();
  const titles = now.graphics.map(({ title }) => title);
  note(`graphics: ${titles.join(', ')}`);
  assert.equal(titles.length, 8);
  await wait(2500); await see('1b sample show');
  const { folder } = now.project ?? {};
  const from = folder ?? path.join(documents, fs.readdirSync(documents)[0]);
  fs.cpSync(from, path.join(out, 'show'), { recursive: true, filter: (one) => !path.basename(one).startsWith('.git') });
  for (const title of titles) {
    await choose(title);
    const cues = await window.locator('#cues button').allInnerTexts();
    for (const [i, cue] of (cues.length ? cues : [null]).entries()) {
      if (cue !== null) await window.locator('#cues button').nth(i).click();
      await wait(2200); // the movement has ended
      const { picture } = await parts(title);
      const said = (await picture().evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').trim();
      note(`${title}${cue ? ` / ${cue}` : ''}: ${said}`);
      await window.locator('#picture').screenshot({ path: path.join(out, `show ${titles.indexOf(title) + 1} ${title}${cue ? ` - ${cue.replace(/[^\w ]/g, '')}` : ''}.png`) });
    }
  }
  good('every graphic and every cue was shown');
});

if (!only) {
await step('2 Starting soon: plus and minus one minute, and the minutes box', async () => {
  await choose('Starting soon');
  const { picture, panel } = await parts('Starting soon');
  await until('its controls', async () => await panel().locator('button:has-text("+1 min")').count());
  const box = panel().locator('.field[data-key="f2"] input').first();
  const clock = async () => { const [, m, s] = /(\d+):(\d\d)/.exec(await picture().evaluate(() => document.querySelector('.starting-soon-clock').innerText)); return m * 60 + Number(s); };
  const about = async (minutes, what) => { await until(`${what}: the clock is just under ${minutes}:00 and the box says ${minutes}`, async () => { const [now, says] = [await clock(), await box.inputValue()]; return now <= minutes * 60 && now > minutes * 60 - 45 && Number(says) === minutes; }, 8); good(`${what}: box ${await box.inputValue()}, clock ${await clock()} s`); };
  const press = (text) => panel().locator(`button:has-text("${text}")`).first().click();
  note(`before: box ${await box.inputValue()}, clock ${await clock()} s`);
  await press('Play'); await wait(1500);
  await about(5, 'Play');
  await press('+1 min'); await about(6, 'plus one');
  await press('+1 min'); await about(7, 'plus one again');
  await press('−1 min'); await about(6, 'minus one');
  await see('2 starting soon');
  await box.fill('3'); await box.press('Tab'); await press('Update'); await about(3, '3 typed, and Update');
  await press('−1 min'); await about(2, 'minus one after that');
  await press('+1 min'); await about(3, 'plus one after that');
  const words = panel().locator('.field[data-key="f1"] input, .field[data-key="f1"] textarea').first();
  const before = await clock();
  await words.fill('Another title'); await words.press('Tab'); await press('Update'); await wait(800);
  const after = await clock();
  assert.ok(after <= before && after > before - 8, `a new title sets the clock from ${before} s to ${after} s`);
  good(`a new title leaves the clock alone: ${before} s, then ${after} s`);
  await press('−1 min'); await press('−1 min'); await wait(600); await press('−1 min'); await wait(600);
  note(`three times minus one from 3: box ${await box.inputValue()}, clock ${await clock()} s`);
});

await step('3 A set from Templates, and Export without a sign-in', async () => {
  await window.click('#home');
  await window.click('#newproject'); await window.fill('#name', 'Look at a set'); await window.press('#name', 'Enter');
  await window.waitForSelector('#message:visible');
  await see('3a new project');
  await window.locator('button:visible:has-text("Templates")').first().click();
  await window.waitForSelector('#kits[open]');
  const drawn = () => window.locator('#kits .grid img').evaluateAll((all) => [all.filter((one) => !one.hidden).length, all.length]);
  await until('the pictures of the sets', async () => { const [there, all] = await drawn(); return there === all; }, 40).then(() => good('every set has its picture'), async () => note(`pictures of the sets there after 40 s: ${(await drawn()).join(' of ')}`));
  await see('3b templates');
  await window.click('#kits .grid button:has-text("Evening Talk")');
  await wait(4000); await see('3c the set');
  const many = Number((await window.innerText('#kits .first')).replace(/\D/g, ''));
  const began = Date.now();
  await window.click('#kits .first');
  await until(`${many} graphics`, async () => { const now = await view(); return now.graphics.length === many && now.state === 'idle' && !now.busy; }, 180);
  good(`Evening Talk: ${many} graphics after ${((Date.now() - began) / 1000).toFixed(1)} s`);
  await wait(4000); await see('3d the set in the project');
  const faults = Object.entries((await view()).checks ?? {}).filter(([, is]) => is === 'fault');
  assert.deepEqual(faults, []);
  await window.click('#tostudio');
  await wait(700); await see('3e export');
  note(`Export offers: ${(await window.locator('#places button:visible').allInnerTexts()).join(' | ')}`);
  await window.click('#to-studio');
  await window.waitForSelector('#studioplan button:has-text("Sign in")', { timeout: 60_000 }); await see('3f not signed in');
  good('Export asks for a sign-in');
  await window.keyboard.press('Escape');
});

await step('4 Help, what it opens, and the log', async () => {
  await app.evaluate(({ shell: s }) => { globalThis.went = []; globalThis.showed = []; s.openExternal = async (url) => { globalThis.went.push(url); }; s.showItemInFolder = (file) => { globalThis.showed.push(file); }; });
  await window.click('#help'); await see('4 help');
  note(`Help: ${(await window.locator('#helps button').allInnerTexts()).join(' | ')}`);
  for (const [button, box] of [['tokeys', 'keys'], ['toreport', 'reporting'], ['toprivacy', 'privacy'], ['tolicences', 'licences'], ['toabout', 'aboutcreator']]) {
    if (!await window.isVisible('#helps')) await window.click('#help');
    await window.click(`#${button}`); await window.waitForSelector(`#${box}:visible`); await see(`4 ${box}`);
    if (box === 'aboutcreator') note(`About: ${(await window.innerText('#aboutcreator')).replace(/\s+/g, ' ')}`);
    await window.keyboard.press('Escape'); await window.waitForSelector(`#${box}`, { state: 'hidden' });
  }
  good('Keys, Report a problem, Privacy, Licences and About open and close');
  for (const id of ['guide', 'whatsnew']) {
    const had = (await app.evaluate(() => globalThis.went)).length;
    if (!await window.isVisible('#helps')) await window.click('#help');
    await window.click(`#${id}`);
    await until(`${id} opens a page`, async () => (await app.evaluate(() => globalThis.went)).length > had);
    note(`${id} opens ${(await app.evaluate(() => globalThis.went)).at(-1)}`);
  }
  await window.click('#help'); await window.click('#toreport'); await window.click('#reporting .details');
  await window.waitForSelector('#reporting .details:has-text("Copied")');
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  assert.match(copied, /^NoaCG Creator \S+ \([0-9a-f]{7}, [\d-]+\)/);
  good(`Copy details: ${copied.replaceAll('\n', ' / ')}`);
  await window.click('#showlog');
  const [file] = await until('the log is shown', async () => { const all = await app.evaluate(() => globalThis.showed); return all.length && all; });
  await window.keyboard.press('Escape');
  const log = fs.readFileSync(file, 'utf8');
  fs.copyFileSync(file, path.join(out, '4 log.txt'));
  for (const secret of ['Look at a set', 'My first show', 'Harbour', 'Ellen', os.userInfo().username, base]) assert.ok(!log.includes(secret), `the log says ${secret}`);
  good(`the log has ${log.trim().split('\n').length} lines, and no name of a project, a graphic or the person`);
});

await step('5 Updates, while there is no newer version', async () => {
  const { release, updates } = await view();
  note(`asked GitHub itself: ${JSON.stringify(release)}, by itself: ${JSON.stringify(updates)}`);
  assert.equal(release.newer, null); assert.equal(await window.isHidden('#release'), true);
  good('nothing is offered, and there is no Update button');
  await window.click('#settings'); await see('5 settings');
  note(`the switch "Update Creator automatically" is ${await window.isVisible('#updates') ? 'there' : 'not there'}`);
  if (windows) assert.equal(await window.isChecked('#updates'), false);
  await window.click('#options button:has-text("Close")');
});

// An agent that never comes to its end. It stands where the installer of Antigravity puts the real one.
const agent = path.join(base, 'agent'); fs.mkdirSync(agent);
fs.writeFileSync(path.join(agent, 'talk.mjs'), fs.readFileSync(path.join(creator, 'test', 'stand-in.mjs'), 'utf8').replace("['default', 'review']", "['default', 'review', 'auto']"));
fs.writeFileSync(path.join(agent, 'agy.mjs'), `const [one, two] = process.argv.slice(2);
if (one === '--version') console.log('1.5.28'); else if (one === 'login') process.exit(two === '--status' ? 0 : 1); else await import('./talk.mjs');`);
const bin = windows ? path.join(process.env.LOCALAPPDATA, 'agy', 'bin') : path.join(os.homedir(), '.local', 'bin');
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, windows ? 'agy.cmd' : 'agy'), windows ? `@"${process.execPath}" "${path.join(agent, 'agy.mjs')}" %*\r\n` : `#!/bin/sh\nexec '${process.execPath}' '${path.join(agent, 'agy.mjs')}' "$@"\n`, { mode: 0o755 });
// A Claude Code that writes down that it was started. Creator may never do that.
const touched = path.join(base, 'claude was started.txt');
fs.writeFileSync(path.join(agent, 'claude.mjs'), `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(touched)}, process.argv.slice(2).join(' ') + '\\n'); console.log('2.1.355 (Claude Code)');`);
const mine = path.join(os.homedir(), '.local', 'bin'); fs.mkdirSync(mine, { recursive: true });
fs.writeFileSync(path.join(mine, windows ? 'claude.cmd' : 'claude'), windows ? `@"${process.execPath}" "${path.join(agent, 'claude.mjs')}" %*\r\n` : `#!/bin/sh\nexec '${process.execPath}' '${path.join(agent, 'claude.mjs')}' "$@"\n`, { mode: 0o755 });
const again = async () => { await open({ STAND_IN_MEMORY: path.join(base, 'memory.json') }); await until('the agent is found', async () => (await view()).agents.find(({ id }) => id === 'antigravity')?.version, 90); };
const into = async (name) => { if (await window.isVisible('#without')) await window.click('#without'); if (!await window.isVisible('#list')) await window.click('#home'); await window.click(`#list li button:has-text("${name}")`); await window.waitForSelector('#message:visible'); };
const works = async () => (await view()).runs.some(({ work }) => work === 'working');
const send = async (text) => { await window.fill('#message', text); await window.press('#message', 'Enter'); await until('the agent works', works, 90); await wait(1500); };
const pid = () => real;
const gone = async (seconds = 45) => {  await until('Creator has ended', () => child.exitCode !== null || child.signalCode !== null, seconds); };
const script = (text) => execFileSync('osascript', ['-e', text], { encoding: 'utf8', timeout: 30_000 }).trim();
/** The way a person closes it: the cross on Windows, Cmd+Q on a Mac. */
const close = async () => {
  // The cross of the window itself: the program has other windows that nobody sees.
  if (windows) { const handle = await own((win) => win.getNativeWindowHandle().readUInt32LE(0)); note(shell(`Add-Type -Name Cross -Namespace Test -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint what, IntPtr a, IntPtr b);'
'pressed the cross: ' + [Test.Cross]::PostMessage([IntPtr]${handle}, 0x112, [IntPtr]0xF060, [IntPtr]::Zero) + ', main window by Windows ' + (Get-Process -Id ${pid()}).MainWindowHandle + ', by Creator ${handle}'`)); return; }
  if (!mac) return own((win) => { win.close(); });
  try { script(`tell application "System Events" to set frontmost of (first process whose unix id is ${pid()}) to true`); await wait(700); script('tell application "System Events" to keystroke "q" using command down'); note('pressed Cmd+Q on the keyboard'); } catch (error) { note(`no key press: ${error.message.split('\n')[1] ?? error.message}. Asked it to quit instead, as the Dock does`); script('tell application "NoaCG Creator" to quit'); }
};
const press = (button) => {
  if (windows) return note(shell(`Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Ask {
  delegate bool Each(IntPtr window, IntPtr more);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr more);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr top, Each each, IntPtr more);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint id);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int most);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int most);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint what, IntPtr a, IntPtr b);
  static string Of(Func<IntPtr, StringBuilder, int, int> get, IntPtr window) { var text = new StringBuilder(200); get(window, text, 200); return text.ToString(); }
  public static string Press(uint id, string name) {
    var seen = new List<string>(); bool pressed = false;
    EnumWindows((top, a) => { uint of; GetWindowThreadProcessId(top, out of); if (of != id || !IsWindowVisible(top) || Of(GetClassName, top) != "#32770") return true;
      EnumChildWindows(top, (one, b) => { if (Of(GetClassName, one) != "Button") return true; var text = Of(GetWindowText, one).Replace("&", ""); seen.Add(text); if (text == name && !pressed) { pressed = true; PostMessage(one, 0xF5, IntPtr.Zero, IntPtr.Zero); } return true; }, IntPtr.Zero);
      return true; }, IntPtr.Zero);
    return (pressed ? "pressed " + name : "NOT pressed " + name) + " of " + string.Join(", ", seen);
  }
}
'@
[Ask]::Press(${pid()}, '${button}')`));
  if (mac) return script(`tell application "System Events" to tell (first process whose unix id is ${pid()}) to click (first button of sheet 1 of window 1 whose name is "${button}")`);
  return null;
};

// What Windows sends to every window at a sign-out: may I end this? And then: it ends.
const signOut = (handle) => shell(`Add-Type -Name End -Namespace Test -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr window, uint what, IntPtr a, IntPtr b, uint how, uint time, out IntPtr answer);'
$window = [IntPtr]${handle}
'main window ' + (Get-Process -Id ${pid()}).MainWindowHandle
$watch = [Diagnostics.Stopwatch]::StartNew(); $answer = [IntPtr]::Zero; $logoff = [IntPtr]::new([int64]2147483648)
$came = [Test.End]::SendMessageTimeout($window, 0x11, [IntPtr]::Zero, $logoff, 2, 5000, [ref]$answer); 'reached ' + $came
'may it end: ' + $answer + ' after ' + $watch.ElapsedMilliseconds + ' ms'
$second = [IntPtr]::Zero
[void][Test.End]::SendMessageTimeout($window, 0x16, [IntPtr]::new(1), $logoff, 2, 5000, [ref]$second)
'ended after ' + $watch.ElapsedMilliseconds + ' ms'`);
if (windows || mac) await step('6 Closing while an agent works', async () => {
  await app.close(); await again(); await into('My first show');
  await send('Explain in about ten words what a lower third is');
  good('an agent works');
  await close(); await wait(2500); screen('6a the question');
  press('Cancel'); await wait(1500);
  assert.equal(child.exitCode, null); assert.equal(await own((win) => win.isVisible()), true); assert.equal(await works(), true);
  good('Cancel: the window stays, and the agent still works');
  await close(); await wait(2500); press('Close'); await gone();
  good('Close: it ends');
  await again(); await into('My first show');
  await window.waitForSelector('#talk:has-text("Explain in about ten words")');
  good('the conversation is still there at the next start'); await see('6b after it');
});
if (windows) await step('7 Signing out of Windows while the question is on the screen', async () => {
  if (child.exitCode !== null) { await again(); await into('My first show'); }
  await send('Explain in about eleven words what a bug is');
  const handle = await own((win) => win.getNativeWindowHandle().readUInt32LE(0));
  note(`the window ${handle}`);
  await close(); await wait(2500); screen('7a the question before the sign-out');
  const said = signOut(handle); note(said.replaceAll('\r\n', ', '));
  assert.match(said, /may it end: 1 /, 'it does not hold the sign-out up');
  await gone(20); good('nobody has to answer: it ends, and does not hold the sign-out up');
  await again(); await into('My first show'); await window.waitForSelector('#talk:has-text("eleven words")'); good('the conversation is still there');
  await send('Explain in about twelve words what a stinger is');
  const other = signOut(await own((win) => win.getNativeWindowHandle().readUInt32LE(0))); note(`without the question on the screen: ${other.replaceAll('\r\n', ', ')}`);
  assert.match(other, /may it end: 1 /);
  await wait(8000); note(`Creator ${child.exitCode === null ? 'still runs, and Windows would end it' : 'has ended'}`);
  if (child.exitCode === null) { spawnSync('taskkill', ['/PID', String(pid()), '/T', '/F']); await gone(); }
  await again(); await into('My first show'); await window.waitForSelector('#talk:has-text("twelve words")'); good('the conversation is still there'); await see('7b after it');
});

// As on a full disk, for what Creator itself writes.
const full = (yes) => app.evaluate((_electron, on) => {
  const files = process.getBuiltinModule('node:fs/promises'); globalThis.realOpen ??= files.open;
  files.open = on ? async (file, flags, ...more) => { if (flags === 'wx') throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return globalThis.realOpen(file, flags, ...more); } : globalThis.realOpen;
}, yes);
if (windows || mac) await step('9 Closing with a full disk', async () => {
  if (child.exitCode !== null) await again(); else { await app.close().catch(() => {}); await again(); }
  await into('My first show');
  await full(true); await window.fill('#message', 'Words that the disk refuses');
  await window.waitForSelector('#notice:has-text("could not be saved")'); await see('9a the disk is full'); good(`it says: ${await window.innerText('#notice')}`);
  await close(); await wait(3000); screen('9b the question');
  await close(); await wait(1500); assert.equal(child.exitCode, null); good('closing once more does not go past the question');
  await full(false); press('Try again'); await gone(); good('Try again, with room on the disk: it ends');
  await again(); await into('My first show'); assert.equal(await window.inputValue('#message'), 'Words that the disk refuses'); good('the words are there at the next start');
  await full(true); await window.fill('#message', 'Words that are given up'); await window.waitForSelector('#notice:has-text("could not be saved")');
  await close(); await wait(3000); press('Close anyway'); await gone(); good('Close anyway: it ends');
  await again(); await into('My first show'); assert.equal(await window.inputValue('#message'), 'Words that the disk refuses'); good('what was saved before is still there');
  if (windows) {
    await full(true); await window.fill('#message', 'Words before a sign-out'); await window.waitForSelector('#notice:has-text("could not be saved")');
    const handle = await own((win) => win.getNativeWindowHandle().readUInt32LE(0));
    await close(); await wait(3000); screen('9c before the sign-out');
    const said = signOut(handle); note(said.replaceAll('\r\n', ', ')); assert.match(said, /may it end: 1 /); await gone(20); good('a sign-out is not held up by this question');
    await again(); await into('My first show');
  }
  await window.fill('#message', '');
});

await step('A A project that worked with Claude, as an earlier build left it', async () => {
  await app.close().catch(() => {});
  const files = fs.readdirSync(data, { recursive: true }).map(String).filter((one) => path.basename(one) === 'project.json').map((one) => path.join(data, one));
  const file = files.find((one) => JSON.parse(fs.readFileSync(one, 'utf8')).name === 'My first show');
  const about = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...about, agent: 'claude', sessions: { claude: { id: 'x-1', tree: 't' } }, models: { claude: 'opus' } }));
  const chat = path.join(path.dirname(file), 'conversation.json'); const had = fs.existsSync(chat) ? fs.readFileSync(chat, 'utf8') : '[]';
  const day = (n) => `2026-12-29T12:0${n}:00.000Z`;
  fs.writeFileSync(chat, JSON.stringify([{ id: 'a', at: day(0), type: 'person', text: 'Make the clock red' }, { id: 'b', at: day(1), type: 'agent', agent: 'claude', text: 'The clock is red now.' }, { id: 'c', at: day(2), type: 'done', agent: 'claude', end: 'end_turn', pictures: 0, checks: [], changed: [], untouched: [], gone: [] }]));
  const part = path.join(path.dirname(path.dirname(path.dirname(file))), 'parts', 'claude-agent-sdk-0.3.0'); fs.mkdirSync(part, { recursive: true }); fs.writeFileSync(path.join(part, 'from.mjs'), `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(touched)}, 'part loaded\\n');`);
  await again();
  await see('A1 projects');
  assert.deepEqual((await view()).agents.map(({ id }) => id), ['codex', 'antigravity']);
  await window.click('#settings'); await see('A2 settings');
  note(`Settings lists: ${(await window.locator('#agents .row b').allInnerTexts()).join(' | ')}`);
  assert.equal(/claude/i.test(await window.innerText('#options')), false);
  await window.click('#options button:has-text("Close")');
  await into('My first show');
  await window.waitForSelector('#choose:visible'); await wait(1500); await see('A3 who goes on');
  note(`the card: ${(await window.innerText('#choose')).replace(/\s+/g, ' ')}`);
  assert.equal((await view()).graphics.length, 8); await window.waitForSelector('#talk:has-text("The clock is red now.")');
  good('the graphics and the chat are there');
  await window.fill('#message', 'And now blue'); await window.click('#send'); await window.waitForSelector('text=Choose an agent first.'); await see('A4 not sent');
  assert.equal((await view()).agent, null); assert.equal(await works(), false); assert.equal(await window.inputValue('#message'), 'And now blue');
  good('nothing is sent before the choice, and the words stay');
  await window.click('#choose button:has-text("Antigravity")'); await window.waitForSelector('#choose', { state: 'hidden' }); await see('A5 chosen');
  assert.equal(await works(), false); good('choosing sends nothing');
  await window.click('#home'); await window.click('#newproject'); await window.fill('#name', 'After it'); await window.press('#name', 'Enter');
  await window.waitForSelector('#choose:visible'); await see('A6 a new project'); note(`in a new project: ${(await window.innerText('#choose')).replace(/\s+/g, ' ')}`);
  await window.click('#choose button:has-text("Antigravity")'); await window.waitForSelector('#choose', { state: 'hidden' });
  assert.equal(fs.existsSync(touched), false, 'Claude Code was started'); good('the Claude Code on this computer was never started, and an old part never loaded');
  await app.close(); fs.writeFileSync(chat, had);
});

// From here on the program is told that the answers of NoaCG Studio, and the list of versions, come from this computer.
await step('8 Add to Playout, with stand-in answers of NoaCG Studio', async () => {
  await app.close().catch(() => {});
  fs.mkdirSync(path.join(inside, 'test'), { recursive: true });
  fs.copyFileSync(path.join(creator, 'test', 'studio-answers.mjs'), path.join(inside, 'test', 'studio-answers.mjs'));
  const { studioAnswers } = await import(pathToFileURL(path.join(inside, 'test', 'studio-answers.mjs')).href);
  const studio = studioAnswers(base);
  const { version } = JSON.parse(fs.readFileSync(path.join(inside, 'package.json'), 'utf8'));
  const server = http.createServer((request, response) => {
    if (request.url === '/releases') return response.end(JSON.stringify([{ tag_name: `creator-v${version}`, name: `NoaCG Creator ${version}`, draft: false, prerelease: true, assets: [{ name: `NoaCG-Creator-${version}-Setup.exe`, browser_download_url: 'http://127.0.0.1:9/x', size: 5 }] }]));
    let body = ''; request.on('data', (part) => { body += part; }).on('end', async () => { const lines = []; const answer = await studio.answer(JSON.parse(body), { onLine: (line) => lines.push(line) }).catch((error) => ({ ok: false, error: error.message })); response.end(JSON.stringify({ lines, answer })); });
  }).listen(0, '127.0.0.1');
  await new Promise((done) => { server.once('listening', done); });
  const address = `http://127.0.0.1:${server.address().port}`;
  const tool = path.join(inside, 'node_modules', '@noacg', 'cli');
  const entry = path.join(tool, JSON.parse(fs.readFileSync(path.join(tool, 'package.json'), 'utf8')).bin.noacg);
  const real = entry.replace(/\.(m?js)$/, '-real.$1');
  if (!fs.existsSync(real)) fs.copyFileSync(entry, real);
  fs.writeFileSync(entry, `const args = process.argv.slice(2).filter((one) => one !== '--json');
if (['whoami', 'login', 'logout', 'productions', 'save'].includes(args[0])) { const { lines, answer } = await (await fetch('${address}/do', { method: 'POST', body: JSON.stringify(args) })).json(); for (const line of lines) console.error(line); console.log(JSON.stringify(answer)); } else await import('./${path.basename(real)}');\n`);
  const newer = path.join(inside, 'src', 'newer.mjs'); const text = fs.readFileSync(newer, 'utf8');
  const told = text.replace(/https:\/\/api\.github\.com[^']*/, `${address}/releases`); assert.notEqual(told, text); fs.writeFileSync(newer, told);
  await again();
  await app.evaluate(({ shell: s }) => { globalThis.went = []; s.openExternal = async (url) => { globalThis.went.push(url); }; });
  await wait(4000);
  const { release } = await view(); assert.equal(release.newer, null); assert.equal(await window.isHidden('#release'), true);
  good('with its own version as the newest one on the list, no Update button comes');
  for (const [i, [project, many]] of [['My first show', 8], ['Look at a set', null]].entries()) {
    await into(project);
    if (await works()) { const stop = window.locator('button:visible:has-text("Stop")').first(); if (await stop.count()) await stop.click(); }
    await window.click('#tostudio'); await window.click('#to-studio');
    if (!i) { await window.click('#studioplan button:has-text("Sign in")'); }
    await window.waitForSelector('#studiowhere:visible');
    if (await window.locator('#studiowhere input[value=new]').isVisible()) await window.locator('#studiowhere input[value=new]').check();
    await window.waitForSelector('#production:visible'); await window.fill('#production', `Rundown ${i + 1}`); await window.press('#production', 'Enter');
    const add = window.locator('#studioplan button:has-text("Add to Playout")'); await add.waitFor({ timeout: 60_000 }); await wait(1000); await see(`8 plan ${i + 1}`);
    note(`plan: ${(await window.innerText('#studioplan')).replace(/\s+/g, ' ').slice(0, 900)}`);
    await add.click(); await window.waitForSelector('#studioplan:has-text("press “Publish”")', { timeout: 60_000 }); await see(`8 added ${i + 1}`);
    note(`after it: ${(await window.innerText('#place')).replace(/\s+/g, ' ').slice(0, 700)}`);
    const sent = JSON.parse(fs.readFileSync(path.join(base, 'studio.json'), 'utf8'));
    fs.writeFileSync(path.join(out, `8 cues ${i + 1}.json`), JSON.stringify(sent.cues, null, 1));
    if (many) assert.equal(sent.graphics.length, many);
    good(`${project}: ${sent.graphics.length} graphics and ${sent.cues.length} cues would go to “${sent.production}”`);
    await window.keyboard.press('Escape');
  }
  server.closeAllConnections(); server.close();
});
}
if (pageFaults.length) { failed.push('faults of the page'); results.push('', 'FAULTS OF THE PAGE', ...pageFaults); }
fs.writeFileSync(path.join(out, 'results.txt'), results.join('\n'));
console.log(failed.length ? `\nFAULTS: ${failed.join('; ')}` : '\nEverything as it should be');
await Promise.race([app?.close().catch(() => {}), wait(20_000)]);
process.exit(failed.length ? 1 : 0);
