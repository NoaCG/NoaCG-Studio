#!/usr/bin/env node
// Real updates of the real program, from one exe to the next, with everything that can go wrong on the way. The list of
// releases and the files come from this computer, and a Sigstore of this test signs them: both are built into these
// exes and into no other. On Windows it also presses the keys of a real console window. Needs `npm ci` in ../creator
// for that Sigstore, and `npm run build` here.
//   node test/updates-exe.mjs
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { pretendSigstore } from '../../creator/test/pretend-proof.mjs';
import { MAKER } from '../dist/update/ours.js';

const WINDOWS = process.platform === 'win32';
const root = fileURLToPath(new URL('..', import.meta.url));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'noacg bridge '));
const [LISTS, PORT] = [48765, 48901];
const began = Date.now();
const step = (text) => console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s ${text}`);
const later = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const until = async (what, is, seconds = 60) => { for (const end = Date.now() + seconds * 1000; Date.now() < end; await later(100)) { const it = await is(); if (it) return it; } throw new Error(`Not within ${seconds} s: ${what}`); };

// The programs.
const { root: keys, sign } = await pretendSigstore();
const stranger = (await pretendSigstore()).root;
const only = (what) => `if (process.argv.includes('--handover')) { ${what} }`;
const PROGRAMS = {
  '0.20.0': '',
  '0.21.0': '',
  '0.22.0': only('process.exit(3);'),
  '0.23.0': only("setTimeout(() => { throw new Error('a fault later on'); }, 6000);"),
  '0.24.0': only('for (;;);'),
  '0.25.0': 'process.exit(1);',
  // Its keys are others, as those of a file that was opened years later.
  '0.20.1': '',
};
const build = async (version) => {
  const out = path.join(work, 'built', version);
  const test = path.join(work, `${version}.json`);
  fs.writeFileSync(test, JSON.stringify({ releases: `http://127.0.0.1:${LISTS}/releases`, root: version === '0.20.1' ? stranger : keys, perSecond: 20_000_000 }));
  await promisify(execFile)(process.execPath, [path.join(root, 'scripts', 'build-bridge-exe.mjs'), '--no-check', '--version', version, '--out', out, '--test-updates', test, '--test-code', PROGRAMS[version]]);
  return path.join(out, WINDOWS ? `NoaCG-Bridge-${version}.exe` : 'noacg-bridge');
};
const files = {};
await Promise.all(Object.keys(PROGRAMS).map(async (version) => { files[version] = await build(version); }));
step(`${Object.keys(files).length} programs built`);

// The releases.
const sum = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const nameOf = (version) => `NoaCG-Bridge-${version}.exe`;
const proofs = {};
for (const version of Object.keys(files)) proofs[version] = await sign(MAKER, [{ name: nameOf(version), sha256: sum(files[version]) }]);
let offered = []; let online = true; let spoil = false; let slow = false; let titles = {};
const server = http.createServer((request, response) => {
  if (!online) return request.socket.destroy();
  if (request.url === '/releases') return response.end(JSON.stringify(offered.map((version) => ({ tag_name: `bridge-v${version}`, name: titles[version] ?? `NoaCG Bridge ${version}`, draft: false, prerelease: false, published_at: '2026-01-01T00:00:00Z', assets: ['', '.sigstore.json'].map((end) => ({ name: nameOf(version) + end, size: end ? 1 : fs.statSync(files[version]).size, browser_download_url: `http://127.0.0.1:${LISTS}/${version}${end}` })) }))));
  const version = request.url.slice(1).replace('.sigstore.json', '');
  if (request.url.endsWith('.json')) return response.end(proofs[version]);
  const file = fs.createReadStream(files[version]);
  // Five megabytes a second, so that there is time to stop it.
  if (slow) return void (async () => { for await (const part of file) { response.write(part); await later((part.length / 5e6) * 1000); } response.end(); })();
  if (!spoil) return file.pipe(response);
  file.on('data', (part) => { if (spoil) { part[0] ^= 1; spoil = false; } response.write(part); }).on('end', () => response.end());
}).listen(LISTS, '127.0.0.1');
const offer = (...versions) => { offered = versions; titles = {}; };

// One operator's computer.
const home = path.join(work, 'home');
const env = { ...process.env, APPDATA: path.join(home, 'roaming'), LOCALAPPDATA: path.join(home, 'local'), XDG_CONFIG_HOME: path.join(home, 'config'), XDG_CACHE_HOME: path.join(home, 'cache') };
const kept = WINDOWS ? path.join(home, 'local', 'NoaCG', 'Bridge', 'update') : path.join(home, 'cache', 'noacg-bridge', 'update');
const state = () => JSON.parse(fs.readFileSync(path.join(kept, 'state.json'), 'utf8'));
const has = (version) => fs.existsSync(path.join(kept, nameOf(version)));
const health = () => fetch(`http://127.0.0.1:${PORT}/health`).then((answer) => answer.json(), () => null);
const ask = (route, body) => fetch(`http://127.0.0.1:${PORT}${route}`, { method: 'POST', headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((answer) => answer.json());
const all = [];
/** The real console windows of Windows, and what presses their keys. */
const windows = [];
let press;
/** Opens a file as the operator does, but with its words in a pipe. */
const open = (version, ...more) => {
  const child = spawn(files[version], ['--no-open', '--port', String(PORT), '--token', 'test-token', ...more], { env, stdio: ['pipe', 'pipe', 'pipe'], detached: !WINDOWS });
  all.push(child);
  const one = { child, text: '', ended: new Promise((resolve) => { child.once('exit', resolve); }) };
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => { one.text += part; });
  return one;
};
const runs = async (version, one) => { const said = await until(`${version} answers\n${one?.text}`, health); assert.equal(said.version, version, one?.text); };
const gone = () => until('the port is free', async () => !await health());
/** Ends all of it at once, as a computer that goes off. */
const cut = async (one) => { if (WINDOWS) spawnSync('taskkill', ['/PID', String(one.child.pid), '/T', '/F']); else try { process.kill(-one.child.pid, 'SIGKILL'); } catch { /* ended */ } await one.ended; await gone(); };
const wants = async (step_) => until(`the page reads ${step_}`, async () => { const { update: now } = await ask('/update', { do: 'look' }); return now.step === step_ && now; }, 240);
const get = async (version) => { const now = await wants('offered'); assert.equal(now.newer, version); await ask('/update', { do: 'get' }); };

try {
  step('A newer version is offered, got by a press while commands are answered, and used from the next start on');
  offer('0.21.0');
  let bridge = open('0.20.0');
  await runs('0.20.0', bridge);
  await later(500);
  assert.ok(!has('0.21.0'));
  const opened = sum(files['0.20.0']);
  const answers = async (count) => { const times = []; for (let i = 0; i < count; i += 1) { const from = performance.now(); await ask('/osc', {}); times.push(performance.now() - from); await later(20); } return times.sort((a, b) => a - b)[Math.floor(count * 0.95)]; };
  const before = await answers(200);
  await get('0.21.0');
  const during = await answers(200);
  step(`95 of 100 commands were answered within ${before.toFixed(1)} ms before and ${during.toFixed(1)} ms during the download`);
  assert.ok(during < before + 50);
  await wants('ready');
  assert.equal((await health()).version, '0.20.0', 'the running one goes on');
  await cut(bridge);
  online = false;
  bridge = open('0.20.0');
  await runs('0.21.0', bridge);
  assert.match(bridge.text, /0\.21\.0 is running[^]*update of version 0\.20\.0, which you opened/);
  await until('it is remembered that it works', () => state().next.worked);
  assert.equal(sum(files['0.20.0']), opened);
  online = true;

  step('A second one meets the port, and says so');
  const second = open('0.20.0');
  await until('it says why', () => /already uses port/.test(second.text));
  await cut2(second);
  await cut(bridge);
  assert.deepEqual(state().bad, []);

  step('A version that ends at once: the last good one runs instead');
  offer('0.22.0');
  bridge = open('0.20.0');
  await runs('0.21.0', bridge);
  await get('0.22.0');
  await wants('ready');
  await cut(bridge);
  bridge = open('0.20.0');
  await runs('0.21.0', bridge);
  assert.match(bridge.text, /0\.22\.0 did not start/);
  assert.deepEqual(state().bad, ['0.22.0']);

  step('A version that crashes later on: nothing starts over, and the next opening uses the good one');
  offer('0.23.0');
  await cut(bridge);
  bridge = open('0.20.0');
  await runs('0.21.0', bridge);
  await get('0.23.0');
  await wants('ready');
  await cut(bridge);
  bridge = open('0.20.0');
  await runs('0.23.0', bridge);
  assert.notEqual(await bridge.ended, 0);
  await later(1500);
  assert.equal(await health(), null);
  assert.ok(state().bad.includes('0.23.0'));
  bridge = open('0.20.0');
  await runs('0.21.0', bridge);

  step('A version that hangs: given up after half a minute');
  offer('0.24.0');
  await cut(bridge);
  bridge = open('0.20.0');
  await runs('0.21.0', bridge);
  await get('0.24.0');
  await wants('ready');
  await cut(bridge);
  bridge = open('0.20.0');
  await until('the good one answers', health, 60);
  assert.equal((await health()).version, '0.21.0');

  step('A version that does not start on this computer, and one with a wrong byte: never used');
  offer('0.25.0');
  await cut(bridge);
  bridge = open('0.20.0');
  await runs('0.21.0', bridge);
  await get('0.25.0');
  await wants('link');
  assert.match(bridge.text, /0\.25\.0 could not be got: It does not start on this computer/);
  offer('0.22.0');
  await cut(bridge);
  bridge = open('0.20.0');
  await runs('0.21.0', bridge);
  spoil = true;
  fs.rmSync(path.join(kept, nameOf('0.22.0')), { force: true });
  await get('0.22.0');
  await wants('link');
  assert.match(bridge.text, /not the file that NoaCG made/);
  assert.ok(!has('0.22.0'));

  step('The good one is changed on the disk: the opened file runs itself');
  await cut(bridge);
  const changed = path.join(kept, nameOf('0.21.0'));
  const whole = fs.readFileSync(changed);
  fs.writeFileSync(changed, Buffer.concat([whole, Buffer.from('x')]));
  bridge = open('0.20.0');
  await runs('0.20.0', bridge);
  fs.writeFileSync(changed, whole);

  step('Withdrawn: not used from the next start on');
  offer('0.21.0');
  titles = { '0.21.0': 'NoaCG Bridge 0.21.0 (withdrawn)' };
  await cut(bridge);
  bridge = open('0.20.0');
  await runs('0.21.0', bridge);
  await until('it says so', () => /was withdrawn/.test(bridge.text));
  await cut(bridge);
  bridge = open('0.20.0');
  await runs('0.20.0', bridge);
  await cut(bridge);

  step('An opened file whose keys are too old does not accept it, and the page shows the way to the download');
  fs.rmSync(kept, { recursive: true, force: true });
  offer('0.21.0');
  bridge = open('0.20.1');
  await runs('0.20.1', bridge);
  await get('0.21.0');
  await wants('link');
  await cut(bridge);

  step('A stop during the download ends both');
  bridge = open('0.20.0');
  await runs('0.20.0', bridge);
  await get('0.21.0');
  await until('it comes', () => fs.existsSync(path.join(kept, `${nameOf('0.21.0')}.part`)));
  await stop(bridge);
  await until('the update process ended', () => { try { fs.rmSync(path.join(kept, `${nameOf('0.21.0')}.part`), { force: true }); return !fs.existsSync(path.join(kept, `${nameOf('0.21.0')}.part`)); } catch { return false; } });

  step('Ctrl+C ends the opened file and the version that it started, and is no fault');
  bridge = open('0.20.0');
  await runs('0.20.0', bridge);
  await get('0.21.0');
  await wants('ready');
  await cut(bridge);
  bridge = open('0.20.0');
  await runs('0.21.0', bridge);
  await stop(bridge);
  assert.deepEqual(state().bad, []);

  step('An option that is wrong is told as always');
  bridge = open('0.20.0', '--vmix-port', '99999999');
  await until('it says why', () => /--vmix-port is a port number/.test(bridge.text));
  assert.equal(bridge.text.match(/could not start/g).length, 1);
  await cut2(bridge);
  assert.deepEqual(state().bad, []);

  step('What the release asks before it publishes');
  const [older, newer] = ['0.20.0', '0.21.0'].map((version) => path.join(work, nameOf(version)));
  fs.copyFileSync(files['0.20.0'], older);
  fs.copyFileSync(files['0.21.0'], newer);
  // Not spawnSync: they ask this program for the list.
  const released = () => promisify(execFile)(process.execPath, [path.join(root, 'test', 'released.mjs'), newer, older], { timeout: 180_000 });
  fs.writeFileSync(`${newer}.sigstore.json`, proofs['0.22.0']);
  await assert.rejects(released(), /0\.21\.0 does not accept 0\.21\.0/);
  fs.writeFileSync(`${newer}.sigstore.json`, proofs['0.21.0']);
  assert.match((await released()).stdout, /0\.20\.0 starts it/);

  if (WINDOWS) await window();
  step('All of it went through.');
} catch (error) {
  step(`There now: ${JSON.stringify({ health: await health(), kept: fs.existsSync(kept) && fs.readdirSync(kept), state: fs.existsSync(kept) && state() })}`);
  for (const id of windows.slice(-1)) console.log(`The last window:\n${press(id, 'text').replace(/ {3,}/g, '\n')}\n${execFileSync('tasklist', ['/FI', 'IMAGENAME eq NoaCG-Bridge*'], { encoding: 'utf8' })}`);
  throw error;
} finally {
  for (const pid of [...all.map((one) => one.pid), ...windows]) if (WINDOWS) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']); else try { process.kill(-pid, 'SIGKILL'); } catch { /* ended */ }
  server.close();
  server.closeAllConnections();
  try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* the computer goes away */ }
}

/** Ends one that never took the port. */
async function cut2(one) { if (WINDOWS) spawnSync('taskkill', ['/PID', String(one.child.pid), '/T', '/F']); else try { process.kill(-one.child.pid, 'SIGKILL'); } catch { /* ended */ } await one.ended; }
/** Ctrl+C. It reaches every program of the console, as here every program of the group. Windows: see window(). */
async function stop(one) { if (WINDOWS) return cut(one); process.kill(-one.child.pid, 'SIGINT'); assert.equal(await one.ended, 0); await gone(); }

/** A real console window of its own, with real keys. */
async function window() {
  const helper = path.join(work, 'console.ps1');
  fs.writeFileSync(helper, `param([int]$id, [string]$what)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class Con {
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool FreeConsole();
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool AttachConsole(int id);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GenerateConsoleCtrlEvent(int what, int group);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr s, uint how, uint flags, IntPtr t);
  [StructLayout(LayoutKind.Explicit, CharSet=CharSet.Unicode)] public struct Rec { [FieldOffset(0)] public short type; [FieldOffset(4)] public int down; [FieldOffset(8)] public short repeat; [FieldOffset(10)] public short key; [FieldOffset(12)] public short scan; [FieldOffset(14)] public char c; [FieldOffset(16)] public int state; }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool WriteConsoleInput(IntPtr h, Rec[] r, int n, out int done);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool ReadConsoleOutputCharacter(IntPtr h, StringBuilder s, int n, int at, out int done);
  [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
  [DllImport("user32.dll", SetLastError=true)] public static extern bool PostMessage(IntPtr w, uint what, IntPtr a, IntPtr b);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr w, uint which);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string kind, string title);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr w, StringBuilder s, int n);
  static string Kind(IntPtr w) { var s = new StringBuilder(200); GetClassName(w, s, 200); return s.ToString(); }
  public static string Do(int id, string what) {
    FreeConsole();
    if (!AttachConsole(id)) return "no console " + Marshal.GetLastWin32Error();
    int done;
    if (what == "ctrlc") { SetConsoleCtrlHandler(IntPtr.Zero, true); return GenerateConsoleCtrlEvent(0, 0) ? "ok" : "failed"; }
    // What the window's own button sends. This program leaves the console first, or it would end with it.
    // In Windows Terminal the console has only a stand-in for a window, and the one with the button is Terminal's.
    if (what == "close") {
      var w = GetConsoleWindow(); FreeConsole();
      if (Kind(w) != "ConsoleWindowClass") { var top = GetAncestor(w, 3); w = Kind(top).StartsWith("CASCADIA") ? top : FindWindow("CASCADIA_HOSTING_WINDOW_CLASS", null); }
      if (w == IntPtr.Zero) return "no window";
      return PostMessage(w, 0x10, IntPtr.Zero, IntPtr.Zero) ? "ok " + Kind(w) : "failed " + Marshal.GetLastWin32Error();
    }
    if (what == "enter") {
      var i = CreateFile("CONIN$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
      var r = new Rec[2]; for (int n = 0; n < 2; n++) { r[n].type = 1; r[n].down = 1 - n; r[n].repeat = 1; r[n].key = 13; r[n].scan = 28; r[n].c = (char)13; }
      return WriteConsoleInput(i, r, 2, out done) ? "ok" : "failed";
    }
    var o = CreateFile("CONOUT$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
    var b = new StringBuilder(20000); ReadConsoleOutputCharacter(o, b, 20000, 0, out done); return b.ToString();
  }
}
'@
$said = [Con]::Do($id, $what)
[IO.File]::WriteAllText("$PSScriptRoot\\said.txt", $said)
`);
  press = (id, what) => { spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', helper, '-id', String(id), '-what', what], { stdio: 'ignore' }); return fs.readFileSync(path.join(work, 'said.txt'), 'utf8'); };
  // `old`: in the window that Windows had before Terminal.
  const openWindow = async (old = false) => {
    const own = ['--no-open', '--port', String(PORT), '--token', 'test-token'];
    const [file, ...args] = old ? ['conhost.exe', files['0.20.0'], ...own] : [files['0.20.0'], ...own];
    execFileSync('powershell', ['-NoProfile', '-Command', `Start-Process -FilePath '${file}' -ArgumentList ${args.map((one) => `'${one}'`).join(',')}`], { env });
    const id = await until('the window opens', () => Number(/"NoaCG-Bridge-0\.20\.0\.exe","(\d+)"/.exec(execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' }))?.[1]), 20);
    windows.push(id);
    return id;
  };
  const lives = (id) => spawnSync('tasklist', ['/FI', `PID eq ${id}`, '/NH'], { encoding: 'utf8' }).stdout.includes(String(id));
  const ours = () => execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' }).split('\n').filter((line) => line.startsWith('"NoaCG-Bridge')).length;

  step('In a real window: Enter gives a new link, and Ctrl+C ends both');
  let id = await openWindow();
  await runs('0.21.0');
  assert.equal(press(id, 'enter'), 'ok');
  await until('a new link stands there', () => /A new pairing link/.test(press(id, 'text')), 30);
  assert.equal(press(id, 'ctrlc'), 'ok');
  await until('both ended', () => !lives(id) && !ours(), 20);
  assert.deepEqual(state().bad, []);

  for (const old of [false, true]) {
    step(`The window is closed${old ? ', the older kind' : ''}: both end, and it is no fault`);
    id = await openWindow(old);
    await runs('0.21.0');
    const said = press(id, 'close');
    assert.match(said, /^ok/);
    step(said);
    await until('both ended', () => !lives(id) && !ours(), 20);
    assert.deepEqual(state().bad, []);
  }

  step('Ctrl+C and a closed window before the new version is ready: no fault either');
  for (const end of ['ctrlc', 'close']) {
    const before = state();
    fs.copyFileSync(files['0.24.0'], path.join(kept, nameOf('0.24.0')));
    fs.writeFileSync(path.join(kept, `${nameOf('0.24.0')}.sigstore.json`), proofs['0.24.0']);
    fs.writeFileSync(path.join(kept, 'state.json'), JSON.stringify({ ...before, bad: [], withdrawn: [], next: { version: '0.24.0', opened: '0.20.0' } }));
    id = await openWindow();
    await until('it was started', () => ours() >= 2, 30);
    await later(2000);
    assert.match(press(id, end), /^ok/);
    await until('both ended', () => !lives(id) && !ours(), 20);
    assert.deepEqual(state().bad, []);
    assert.equal(await health(), null);
    fs.writeFileSync(path.join(kept, 'state.json'), JSON.stringify(before));
  }

  step('Ctrl+C during a download ends it too');
  offer('0.22.0');
  fs.rmSync(path.join(kept, nameOf('0.22.0')), { force: true });
  slow = true;
  id = await openWindow();
  await runs('0.21.0');
  await get('0.22.0');
  await until('it comes', async () => (await ask('/update', { do: 'look' })).update.percent > 10, 20);
  assert.equal(press(id, 'ctrlc'), 'ok');
  await until('all of it ended', () => !lives(id) && !ours(), 20);
  slow = false;
  assert.ok(!has('0.22.0'));

  step('The opened program is ended from outside: the other one ends with it');
  id = await openWindow();
  await runs('0.21.0');
  spawnSync('taskkill', ['/PID', String(id), '/F']);
  await until('both ended', () => !ours(), 20);
}
