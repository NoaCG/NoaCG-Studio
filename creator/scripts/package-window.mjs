#!/usr/bin/env node
// Makes a folder for Windows with the window in it: nothing to install, only to double-click.
//   node scripts/package-window.mjs <new folder> [folder of @noacg/cli, by default ../cli] [--without-claude]
// Claude Code is connected through a part of Anthropic's that is not open source. With --without-claude
// nothing of Anthropic's goes out, and the window says that Claude Code is not in this version yet.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { name as nameProgram } from './icon.mjs';
import { licences } from './licences.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const [folder, tools] = process.argv.slice(2).filter((one) => one !== '--without-claude');
const target = folder && path.resolve(folder);
const cli = path.resolve(tools ?? path.join(root, '..', 'cli'));
if (!target || fs.existsSync(target)) {
  console.error('Usage: node scripts/package-window.mjs <new folder> [folder of @noacg/cli]');
  process.exit(2);
}
const npm = (cwd, ...args) => execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], shell: process.platform === 'win32' });
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-package-'));

// Electron's own installer fetches the Windows files and compares their checksum. It works in a copy,
// so the Electron of this computer stays.
const installer = path.join(root, 'node_modules', '.electron-for-windows');
fs.rmSync(installer, { recursive: true, force: true });
fs.cpSync(path.join(root, 'node_modules', 'electron'), installer, { recursive: true, filter: (name) => !/^(dist|path\.txt)$/.test(path.relative(path.join(root, 'node_modules', 'electron'), name).split(path.sep)[0]) });
execFileSync(process.execPath, [path.join(installer, 'install.js')], { stdio: 'inherit', env: { ...process.env, ELECTRON_INSTALL_PLATFORM: 'win32', ELECTRON_INSTALL_ARCH: 'x64' } });
fs.cpSync(path.join(installer, 'dist'), target, { recursive: true });
fs.rmSync(installer, { recursive: true, force: true });
fs.renameSync(path.join(target, 'electron.exe'), path.join(target, 'NoaCG Creator.exe'));
nameProgram(path.join(target, 'NoaCG Creator.exe'), JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version);
fs.renameSync(path.join(target, 'LICENSE'), path.join(target, 'LICENSE.electron.txt'));
fs.rmSync(path.join(target, 'resources', 'default_app.asar'), { force: true });

const app = path.join(target, 'resources', 'app');
for (const name of ['app', 'src', 'package.json', 'package-lock.json', 'README.md']) fs.cpSync(path.join(root, name), path.join(app, name), { recursive: true });
const windows = ['--omit=optional', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--os=win32', '--cpu=x64'];
// A round with a signed-in agent, for somebody who tries this version. The program itself can run it.
fs.mkdirSync(path.join(target, 'try'));
fs.copyFileSync(path.join(root, 'test', 'window-agents.mjs'), path.join(target, 'try', 'window-agents.mjs'));
npm(app, 'ci', ...windows);
// The NoaCG tools of this repository, until the ones that the window needs are released.
npm(cli, 'pack', '--silent', '--pack-destination', scratch);
npm(app, 'install', '--no-save', '--no-package-lock', ...windows, path.join(scratch, fs.readdirSync(scratch)[0]));
// Windows' voice typing is started through koffi. It is optional, because only Windows needs it, and npm
// installs its ready part only on the system that it is for. So both are unpacked here.
const { packages } = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
for (const name of ['koffi', '@koromix/koffi-win32-x64']) {
  const { version, integrity } = packages[`node_modules/${name}`];
  const [packed] = Object.values(JSON.parse(npm(scratch, 'pack', '--json', `${name}@${version}`)));
  if (packed.integrity !== integrity) throw new Error(`${name} is not the file that package-lock.json names`);
  const place = path.join(app, 'node_modules', ...name.split('/'));
  fs.mkdirSync(place, { recursive: true });
  // Without a Windows path, which the tar of Git takes for another computer.
  execFileSync('tar', ['-xz', '--strip-components=1', '-f', '-'], { cwd: place, input: fs.readFileSync(path.join(scratch, packed.filename)) });
}
fs.rmSync(scratch, { recursive: true, force: true });
// Links, which a zip for Windows cannot hold.
fs.rmSync(path.join(app, 'node_modules', '.bin'), { recursive: true, force: true });
if (process.argv.includes('--without-claude')) for (const name of ['@anthropic-ai', '@agentclientprotocol/claude-agent-acp']) fs.rmSync(path.join(app, 'node_modules', name), { recursive: true });
fs.writeFileSync(path.join(target, 'Licences.txt'), licences(path.join(app, 'node_modules')));
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(target, 'LICENSE.txt'));
// Descriptions of types and maps to sources never run, and they are half of all files.
for (const file of fs.readdirSync(path.join(app, 'node_modules'), { recursive: true })) if (/\.(d\.[cm]?ts|map)$/.test(file)) fs.rmSync(path.join(app, 'node_modules', file));

fs.writeFileSync(path.join(target, 'Read me first.txt'), [
  'NoaCG Creator, a trial version',
  '',
  'Double-click "NoaCG Creator.exe". Windows may say that it does not know the program: choose',
  '"More info", then "Run anyway".',
  '',
  `You need ${process.argv.includes('--without-claude') ? '' : 'Claude Code, '}Codex or Antigravity on this computer, signed in to your own account.`,
  'Your messages use your own subscription.',
  '',
  'Your projects are ordinary folders in Documents, in "NoaCG Creator".',
  '',
  'It puts one entry in the Start menu, because Windows shows messages only for programs that are there.',
  'Nothing else is installed. To remove it, delete this folder, that entry and the folder "NoaCG Creator"',
  'in %APPDATA%.',
  '',
].join('\r\n'));
console.log(target);
