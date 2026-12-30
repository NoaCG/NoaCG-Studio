#!/usr/bin/env node
// Real updates on a Windows without NoaCG Creator, from one installer to the next, and everything that can go wrong
// on the way. The list of releases and the files come from this computer, and the installed program is told so by
// a change in its own files. The proof is signed by a Sigstore of this test (pretend-proof.mjs). On a computer of
// GitHub's only: it makes a small disk, and it installs and removes the program.
//   node test/update.mjs <folder with first, next and broken> [folder for pictures]
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import { MAKER, sumOf } from '../src/ours.mjs';
import { pretendSigstore } from './pretend-proof.mjs';

const [from, pictures] = process.argv.slice(2);
if (pictures) fs.mkdirSync(pictures, { recursive: true });
const { LOCALAPPDATA, APPDATA, USERPROFILE } = process.env;
const programs = path.join(LOCALAPPDATA, 'Programs');
const folder = path.join(programs, 'NoaCG Creator');
const program = path.join(folder, 'NoaCG Creator.exe');
const data = path.join(APPDATA, 'NoaCG Creator');
const KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\NoaCG Creator';
const ONCE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce';
const setupIn = (which) => { const [name] = fs.readdirSync(path.join(from, which)).filter((one) => one.endsWith('.exe')); return { file: path.join(from, which, name), name, version: /Creator-(.+)-Setup/.exec(name)[1] }; };
const [first, next, broken] = ['first', 'next', 'broken'].map(setupIn);

const began = Date.now();
const step = (text) => console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s ${text}`);
const later = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const until = async (what, is, seconds = 90) => { for (const end = Date.now() + seconds * 1000; Date.now() < end; await later(200)) if (await is()) return; throw new Error(`Not within ${seconds} s: ${what}`); };
const has = (key, value) => spawnSync('reg', ['query', key, '/v', value]).status === 0;
const versionThere = () => { try { return JSON.parse(fs.readFileSync(path.join(folder, 'resources', 'app', 'package.json'), 'utf8')).version; } catch { return null; } };
const running = () => execFileSync('tasklist', ['/FI', 'IMAGENAME eq NoaCG Creator.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).split('\n').filter((line) => line.startsWith('"NoaCG')).length;
const setups = () => execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' }).split('\n').filter((line) => /^"NoaCG-Creator/.test(line)).length;
const endAll = async () => { spawnSync('taskkill', ['/IM', 'NoaCG Creator.exe', '/T', '/F']); await until('all of them ended', () => !running()); };
/** Every file of a folder with its content, in one line. */
const contents = (at) => { const sum = createHash('sha256'); for (const name of fs.readdirSync(at, { recursive: true }).sort()) { const file = path.join(at, name); sum.update(name); if (fs.statSync(file).isFile()) sum.update(fs.readFileSync(file)); } return sum.digest('hex'); };
const install = (setup, ...args) => spawnSync(setup.file, ['/S', ...args], { timeout: 300_000 }).status;
const clean = () => ['.new', '.old'].every((end) => !fs.existsSync(folder + end)) && !has(ONCE, 'NoaCG Creator');

// The releases, on this computer.
const { root, sign } = await pretendSigstore();
let list = []; let online = true; let spoil = false;
const server = http.createServer((request, response) => {
  if (!online) return request.socket.destroy();
  if (request.url === '/releases') return response.end(JSON.stringify(list));
  const setup = [first, next, broken].find((one) => request.url.startsWith(`/${one.version}/`));
  if (request.url.endsWith('proof')) return response.end(setup.proof);
  const file = fs.createReadStream(setup.file);
  if (!spoil) return file.pipe(response);
  file.on('data', (part) => { if (spoil) { part[0] ^= 1; spoil = false; } response.write(part); }).on('end', () => response.end());
}).listen(0, '127.0.0.1');
await new Promise((resolve) => { server.once('listening', resolve); });
const at = `http://127.0.0.1:${server.address().port}`;
for (const one of [next, broken]) one.proof = await sign(MAKER, [{ name: one.name, sha256: await sumOf(one.file) }]);
const release = (one) => ({ tag_name: `creator-v${one.version}`, name: `NoaCG Creator ${one.version}`, draft: false, assets: [{ name: one.name, browser_download_url: `${at}/${one.version}/setup`, size: fs.statSync(one.file).size }, { name: `${one.name}.sigstore.json`, browser_download_url: `${at}/${one.version}/proof`, size: one.proof.length }] });

/** The first version, which looks for releases here. */
const firstAgain = () => {
  assert.equal(install(first), 0);
  const src = path.join(folder, 'resources', 'app', 'src');
  const text = fs.readFileSync(path.join(src, 'newer.mjs'), 'utf8');
  const told = text.replace(/https:\/\/api\.github\.com[^']*/, `${at}/releases`);
  assert.notEqual(told, text);
  fs.writeFileSync(path.join(src, 'newer.mjs'), told);
  fs.writeFileSync(path.join(src, 'trusted-root.json'), JSON.stringify(root));
  fs.rmSync(path.join(data, 'update'), { recursive: true, force: true });
};
let app; let window;
const open = async () => {
  app = await _electron.launch({ executablePath: program });
  window = await app.firstWindow();
  window.setDefaultTimeout(60_000);
  await window.waitForSelector('#agents .row >> nth=1', { state: 'attached' });
};
const see = async (name) => { if (pictures) await window.screenshot({ path: path.join(pictures, `${name}.png`) }); };
const notice = (step_) => until(`the notice says ${step_}`, () => window.evaluate(async (wanted) => { const { release: now } = await window.creator.do('view'); return Boolean(now.newer) && now.step === wanted; }, step_));
/** A folder that a program stands in cannot be renamed or removed. */
const hold = (where) => { const holder = spawn('ping', ['-n', '900', '127.0.0.1'], { cwd: where, stdio: 'ignore' }); return () => new Promise((resolve) => { holder.once('exit', resolve); holder.kill(); }); };
const ended = () => until('the installer ended', () => !setups(), 180);

try {
  assert.ok(!fs.existsSync(folder), 'this computer has Creator already');
  step(`From ${first.version} to ${next.version}`);
  firstAgain();
  list = [release(next)];
  await open();
  await window.evaluate(async () => { await window.creator.do('close'); await window.creator.do('create', 'Kept'); });
  const documents = path.join(USERPROFILE, 'Documents', 'NoaCG Creator');
  await notice('offered');
  await see('out');
  assert.ok(!fs.existsSync(path.join(data, 'update', next.name)), 'nothing is fetched before the press');
  await window.click('#getnewer');
  await notice('ready');
  await see('ready');
  await app.close();
  const projects = contents(documents);
  const chats = contents(path.join(data, 'projects'));
  await until('the new version is in place', () => versionThere() === next.version && !setups(), 180);
  assert.ok(clean());
  assert.equal(running(), 0, 'closed stays closed');
  assert.equal(contents(documents), projects, 'the projects are the same');
  assert.equal(contents(path.join(data, 'projects')), chats, 'the chats and undo steps are the same');
  assert.match(execFileSync('reg', ['query', KEY, '/v', 'DisplayVersion'], { encoding: 'utf8' }), new RegExp(next.version.replaceAll('.', '\\.')));
  await open();
  const now = await window.evaluate(async () => { await window.creator.do('close'); return window.creator.do('view'); });
  assert.equal(now.version, next.version);
  assert.ok(now.projects.some(({ name }) => name === 'Kept'));
  await see('updated');
  // From here on by itself.
  await window.evaluate(() => window.creator.do('news', 'updates', true));
  await app.close();

  step('"Restart now" opens the new version');
  firstAgain();
  await open();
  await notice('ready');
  const closed = new Promise((resolve) => { app.once('close', resolve); });
  await window.click('#getnewer');
  await closed;
  await until('it opened again', () => versionThere() === next.version && !setups() && running() > 0, 180);
  await later(5000);
  assert.ok(running() > 0);
  await endAll();

  step('No internet at the end: nothing happens, and the next end installs it');
  firstAgain();
  await open();
  await notice('ready');
  online = false;
  await app.close();
  await later(3000);
  assert.deepEqual([setups(), versionThere()], [0, first.version]);
  online = true;

  step('Withdrawn after it was fetched: it never starts');
  await open();
  await notice('ready');
  list = [{ ...release(next), name: 'withdrawn' }];
  await app.close();
  await later(3000);
  assert.deepEqual([setups(), versionThere(), fs.readdirSync(path.join(data, 'update'))], [0, first.version, []]);

  step('One byte is wrong: it is thrown away');
  list = [release(next)];
  spoil = true;
  await open();
  await notice('link');
  assert.deepEqual(fs.readdirSync(path.join(data, 'update')), []);
  await app.close();

  step('A new version that does not start: the old one stays, and opens again');
  list = [release(broken)];
  const before = contents(folder);
  await open();
  await notice('ready');
  await window.click('#getnewer');
  await until('the installer began', () => setups() > 0);
  // Something holds the new folder for a moment longer. The old version is there, and nothing of the new one is left.
  await until('the new files are there', () => ['NoaCG Creator.exe', path.join('resources', 'app')].every((one) => fs.existsSync(path.join(`${folder}.new`, one))));
  const letLast = hold(path.join(`${folder}.new`, 'resources'));
  await until('the installer takes the new files away', () => !fs.existsSync(path.join(`${folder}.new`, 'NoaCG Creator.exe')), 180);
  await later(1500);
  await letLast();
  await ended();
  await until('the old one opened again', () => running() > 0);
  assert.equal(versionThere(), first.version);
  assert.ok(clean());
  await endAll();
  assert.equal(contents(folder), before);

  step('The installer is ended in the middle: the old version is whole, and the next try works');
  const cut = spawn(next.file, ['/S', '/UPDATE'], { stdio: 'ignore' });
  await until('it unpacks', () => fs.existsSync(path.join(`${folder}.new`, 'resources')));
  spawnSync('taskkill', ['/PID', String(cut.pid), '/T', '/F']);
  await later(1000);
  assert.equal(contents(folder), before);

  step('Two installers at once: the second one gives up');
  const one = spawn(next.file, ['/S', '/UPDATE'], { stdio: 'ignore' });
  const done = new Promise((resolve) => { one.once('exit', resolve); });
  await later(1500);
  assert.equal(install(next, '/UPDATE'), 3);
  // The one of "Restart now" lets the other finish, and opens Creator.
  assert.equal(install(next, '/UPDATE', '/RUN'), 3);
  assert.equal(await done, 0);
  assert.equal(versionThere(), next.version);
  assert.ok(clean());
  await until('Creator opened', () => running() > 0);
  await endAll();

  step('A program of the old version still runs, as an agent left behind would: it waits for its end');
  firstAgain();
  const left = spawn(program, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'ignore', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  const waits = spawn(next.file, ['/S', '/UPDATE'], { stdio: 'ignore' });
  const waited = new Promise((resolve) => { waits.once('exit', resolve); });
  await until('it wants to swap', () => has(ONCE, 'NoaCG Creator'), 180);
  await later(3000);
  assert.deepEqual([versionThere(), waits.exitCode], [first.version, null]);
  left.kill();
  assert.equal(await waited, 0);
  assert.equal(versionThere(), next.version);

  step('Creator stays open: after a while it gives up, changes nothing, and says so');
  firstAgain();
  const busy = path.join(data, 'update', next.name);
  fs.mkdirSync(path.dirname(busy), { recursive: true });
  fs.copyFileSync(next.file, busy);
  // Without internet it leaves the installer of this test where it is.
  online = false;
  const stays = spawn(program, { stdio: 'ignore' });
  await later(8000);
  assert.equal(install({ file: busy }, '/UPDATE'), 2);
  assert.ok(fs.existsSync(path.join(data, 'update', 'busy')));
  assert.deepEqual([versionThere(), stays.exitCode, clean()], [first.version, null, true]);
  await endAll();

  step('The computer went off between the two renames: Windows puts the old one back at the next start');
  fs.renameSync(folder, `${folder}.old`);
  assert.equal(install({ file: busy }, '/REPAIR'), 0);
  assert.equal(versionThere(), first.version);
  assert.ok(clean());

  step('Something holds the new files and then the old ones too: the program is back after the next start of Windows');
  const whole = contents(folder);
  const stuck = spawn(busy, ['/S', '/UPDATE'], { stdio: 'ignore' });
  const gaveUp = new Promise((resolve) => { stuck.once('exit', resolve); });
  await until('the new files are there', () => fs.existsSync(path.join(`${folder}.new`, 'resources')));
  const letNew = hold(path.join(`${folder}.new`, 'resources'));
  await until('the old one was moved', () => fs.existsSync(`${folder}.old`), 180);
  const letOld = hold(path.join(`${folder}.old`, 'resources'));
  assert.equal(await gaveUp, 2);
  assert.deepEqual([versionThere(), contents(`${folder}.old`)], [null, whole]);
  await Promise.all([letNew(), letOld()]);
  fs.rmSync(`${folder}.new`, { recursive: true, force: true });
  // What Windows does at the next start: it takes the line away, and then runs it.
  const line = /REG_SZ\s+(.+?)\r?\n/.exec(execFileSync('reg', ['query', ONCE, '/v', 'NoaCG Creator'], { encoding: 'utf8' }))[1];
  execFileSync('reg', ['delete', ONCE, '/v', 'NoaCG Creator', '/f']);
  assert.equal(spawnSync(line, { shell: true, timeout: 120_000 }).status, 0, line);
  assert.equal(contents(folder), whole);
  assert.ok(clean());

  step('Only the new files are held: the old version is back at once');
  const held = spawn(busy, ['/S', '/UPDATE'], { stdio: 'ignore' });
  const failed = new Promise((resolve) => { held.once('exit', resolve); });
  await until('the new files are there', () => fs.existsSync(path.join(`${folder}.new`, 'resources')));
  const letGo = hold(path.join(`${folder}.new`, 'resources'));
  assert.equal(await failed, 2);
  assert.equal(contents(folder), whole);
  assert.ok(!has(ONCE, 'NoaCG Creator'));
  await letGo();
  fs.rmSync(`${folder}.new`, { recursive: true, force: true });

  step('The disk is full: the old version stays');
  fs.rmSync(path.join(data, 'update', 'busy'), { force: true });
  const size = fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).reduce((sum, file) => sum + Math.ceil(fs.statSync(path.join(file.parentPath, file.name)).size / 4096) * 4096, 0);
  const disk = path.join(os.tmpdir(), 'small.vhdx');
  const script = path.join(os.tmpdir(), 'disk.txt');
  const mount = path.join(os.tmpdir(), 'small');
  const diskpart = (...lines) => { fs.writeFileSync(script, lines.join('\r\n')); return execFileSync('diskpart', ['/s', script], { encoding: 'utf8', timeout: 120_000 }); };
  fs.mkdirSync(mount);
  diskpart(`create vdisk file="${disk}" maximum=${Math.ceil(size / 1e6 * 1.5)} type=expandable`, 'attach vdisk', 'create partition primary', 'format fs=ntfs quick', `assign mount="${mount}"`);
  fs.cpSync(folder, path.join(mount, 'NoaCG Creator'), { recursive: true });
  const aside = `${programs} aside`;
  fs.renameSync(programs, aside);
  try {
    fs.symlinkSync(mount, programs, 'junction');
    const was = contents(folder);
    const small = () => { const { blocks, bfree, bsize } = fs.statfsSync(programs); assert.ok(blocks * bsize < size * 2, 'the small disk is gone'); return Math.round(bfree * bsize / 1e6); };
    step(`${small()} MB are free, and the new version needs ${Math.round(size / 1e6)}`);
    assert.equal(install({ file: busy }, '/UPDATE'), 2);
    small();
    assert.equal(contents(folder), was);
    assert.ok(clean());
    assert.ok(!fs.existsSync(path.join(data, 'update', 'busy')), 'it did not come as far as changing places');
  } finally {
    fs.rmdirSync(programs);
    fs.renameSync(aside, programs);
    // The computer goes away, so a disk that stays or that Windows took away already is no fault.
    try { diskpart(`select vdisk file="${disk}"`, 'detach vdisk'); } catch { /* as above */ }
  }
  step('All of it went through.');
} catch (error) {
  step(`There now: ${JSON.stringify({ version: versionThere(), running: running(), setups: setups(), programs: fs.readdirSync(programs), update: fs.existsSync(path.join(data, 'update')) && fs.readdirSync(path.join(data, 'update')) })}`);
  if (window) await see('fault').catch(() => {});
  throw error;
} finally {
  spawnSync('taskkill', ['/IM', 'NoaCG Creator.exe', '/T', '/F']);
  server.close();
}
