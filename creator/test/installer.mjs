#!/usr/bin/env node
// The file that people download, on a Windows without NoaCG Creator: it installs without a question, the
// program opens, a second run is an update, an open program stops the update, and removing it leaves the projects.
//   node test/installer.mjs <NoaCG-Creator-…-Setup.exe> [folder for pictures]
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [setup, pictures] = process.argv.slice(2);
const { LOCALAPPDATA, APPDATA, USERPROFILE } = process.env;
const folder = path.join(LOCALAPPDATA, 'Programs', 'NoaCG Creator');
const program = path.join(folder, 'NoaCG Creator.exe');
const link = path.join(APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'NoaCG Creator.lnk');
const KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\NoaCG Creator';
const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const run = (file, ...args) => spawnSync(file, args, { stdio: 'inherit', timeout: 300_000 }).status;
const later = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const step = (text) => console.log(`${new Date().toISOString().slice(11, 19)} ${text}`);

assert.ok(!fs.existsSync(folder), 'this computer has Creator already');
step('Install');
assert.equal(run(setup, '/S'), 0);
assert.ok(fs.existsSync(program) && fs.existsSync(link));
assert.match(execFileSync('reg', ['query', KEY, '/v', 'DisplayVersion'], { encoding: 'utf8' }), new RegExp(version.replaceAll('.', '\\.')));
const about = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${program}').VersionInfo | ForEach-Object { $_.ProductName + '|' + $_.CompanyName + '|' + $_.ProductVersion }`], { encoding: 'utf8' }).trim();
assert.equal(about, `NoaCG Creator|NoaCG|${version}`);

step('Open it, and make a project');
// On a computer of GitHub's, noacg.studio cannot be reached meanwhile: it checks with the page that came along.
const hosts = process.env.CI && path.join(process.env.SystemRoot, 'System32', 'drivers', 'etc', 'hosts');
const before = hosts && fs.readFileSync(hosts);
if (hosts) fs.appendFileSync(hosts, '\r\n127.0.0.1 noacg.studio\r\n');
execFileSync(process.execPath, [fileURLToPath(new URL('window-package.mjs', import.meta.url)), program, ...(pictures ? [pictures] : [])], { stdio: 'inherit', timeout: 300_000, env: { ...process.env, ...(hosts && { WITHOUT_SITE: '1' }) } });
if (hosts) fs.writeFileSync(hosts, before);
if (pictures) execFileSync(process.execPath, [fileURLToPath(new URL('on-screen.mjs', import.meta.url)), program, pictures], { stdio: 'inherit', timeout: 180_000 });
if (process.env.WITH_CODEX) {
  step('Its own copy of everything works with the real Codex and a pretend model');
  const inside = path.join(folder, 'resources', 'app', 'test');
  fs.mkdirSync(inside);
  for (const name of ['programs.mjs', 'pretend-model.mjs', 'listening.mjs']) fs.copyFileSync(new URL(name, import.meta.url), path.join(inside, name));
  execFileSync(program, [path.join(inside, 'programs.mjs')], { stdio: 'inherit', timeout: 600_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
}
const projects = path.join(USERPROFILE, 'Documents', 'NoaCG Creator');
const made = fs.readdirSync(projects);
assert.ok(made.length);

step('Update while it is open: nothing changes');
fs.writeFileSync(path.join(folder, 'resources', 'left over.txt'), 'of an older version');
const open = spawn(program, { stdio: 'ignore' });
await later(8000);
assert.equal(run(setup, '/S'), 3);
assert.ok(fs.existsSync(path.join(folder, 'resources', 'left over.txt')) && open.exitCode === null);
spawnSync('taskkill', ['/PID', String(open.pid), '/T', '/F']);
await later(3000);

step('Update');
assert.equal(run(setup, '/S'), 0);
assert.ok(fs.existsSync(program) && !fs.existsSync(path.join(folder, 'resources', 'left over.txt')));

step('Remove it');
const signIn = path.join(APPDATA, 'NoaCG Creator', 'sign-in');
const speech = path.join(APPDATA, 'NoaCG Creator', 'speech');
const claude = ['claude-key', 'parts', path.join('claude', 'tmp')].map((name) => path.join(APPDATA, 'NoaCG Creator', name));
const notes = path.join(APPDATA, 'NoaCG Creator', 'claude', 'claude');
for (const one of [signIn, path.join(speech, 'one'), path.join(claude[1], 'one'), claude[2], notes]) fs.mkdirSync(one, { recursive: true });
fs.writeFileSync(claude[0], 'no real key');
// It copies itself away and ends at once, so the end is waited for.
run(path.join(folder, 'Uninstall.exe'), '/S');
for (let waited = 0; fs.existsSync(folder) && waited < 90; waited += 1) await later(1000);
assert.ok(!fs.existsSync(folder) && !fs.existsSync(link));
assert.notEqual(spawnSync('reg', ['query', KEY]).status, 0);
assert.deepEqual(fs.readdirSync(projects), made, 'the projects stay');
assert.ok(fs.existsSync(path.join(APPDATA, 'NoaCG Creator')), 'the chats stay without a yes');
assert.ok(!fs.existsSync(signIn), 'the sign-in goes');
assert.deepEqual(claude.filter((one) => fs.existsSync(one)), [], 'the API key and the program of Claude go');
assert.ok(fs.existsSync(notes), 'the chats with Claude stay without a yes');
assert.ok(!fs.existsSync(speech), 'the large download for dictation goes');
step('All of it went through.');
