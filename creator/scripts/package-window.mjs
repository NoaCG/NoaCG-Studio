#!/usr/bin/env node
// Makes a folder with the window in it: nothing to install, only to double-click.
//   node scripts/package-window.mjs <new folder> [folder of @noacg/cli, by default ../cli] [--without-page] [--for=linux-x64]
// It is for Windows unless --for names another system: linux-x64, darwin-arm64 or darwin-x64. Those for a Mac
// can only be made on one, because a Mac starts nothing without a signature, and only its own tool makes one.
// The page of noacg.studio that checks graphics goes along, for a computer that cannot reach it. --without-page
// leaves it out, for a test that does not need it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { logo, name as nameProgram } from './icon.mjs';
import { licences } from './licences.mjs';
import { refuseNotOurs } from './not-ours.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const [folder, tools] = process.argv.slice(2).filter((one) => !one.startsWith('--'));
const [system, processor] = (process.argv.find((one) => one.startsWith('--for='))?.slice(6) ?? 'win32-x64').split('-');
const windows = system === 'win32';
const mac = system === 'darwin';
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
execFileSync(process.execPath, [path.join(installer, 'install.js')], { stdio: 'inherit', env: { ...process.env, ELECTRON_INSTALL_PLATFORM: system, ELECTRON_INSTALL_ARCH: processor } });
// A Mac's program holds links to its own parts, which have to stay as they are.
fs.cpSync(path.join(installer, 'dist'), target, { recursive: true, verbatimSymlinks: true });
fs.rmSync(installer, { recursive: true, force: true });
const { version: ours } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const bundle = path.join(target, 'NoaCG Creator.app');
if (windows) {
  fs.renameSync(path.join(target, 'electron.exe'), path.join(target, 'NoaCG Creator.exe'));
  nameProgram(path.join(target, 'NoaCG Creator.exe'), ours);
} else if (mac) nameBundle();
else fs.renameSync(path.join(target, 'electron'), path.join(target, 'noacg-creator'));
fs.renameSync(path.join(target, 'LICENSE'), path.join(target, 'LICENSE.electron.txt'));
const resources = mac ? path.join(bundle, 'Contents', 'Resources') : path.join(target, 'resources');
fs.rmSync(path.join(resources, 'default_app.asar'), { force: true });

const app = path.join(resources, 'app');
for (const name of ['app', 'src', 'package.json', 'package-lock.json', 'README.md']) fs.cpSync(path.join(root, name), path.join(app, name), { recursive: true });
const options = ['--omit=optional', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', `--os=${system}`, `--cpu=${processor}`];
// A round with a signed-in agent, for somebody who tries this version. The program itself can run it.
fs.mkdirSync(path.join(target, 'try'));
for (const name of ['window-agents.mjs', 'window-quality.mjs']) fs.copyFileSync(path.join(root, 'test', name), path.join(target, 'try', name));
npm(app, 'ci', ...options);
// The NoaCG tools of this repository, until the ones that the window needs are released.
npm(cli, 'pack', '--silent', '--pack-destination', scratch);
npm(app, 'install', '--no-save', '--no-package-lock', ...options, path.join(scratch, fs.readdirSync(scratch).find((name) => name.endsWith('.tgz'))));
// Windows' voice typing is started through koffi. It is optional, because only Windows needs it, and npm
// installs its ready part only on the system that it is for. So both are unpacked here.
const { packages } = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
for (const name of windows ? ['koffi', '@koromix/koffi-win32-x64'] : []) {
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
// npm brings it along with the adapter.
fs.rmSync(path.join(app, 'node_modules', '@anthropic-ai'), { recursive: true, force: true });
// Of the reader for PDF files Creator uses two scripts (app/pages.mjs). The rest is three times as large, and has licences of its own.
const reader = path.join(app, 'node_modules', 'pdfjs-dist');
for (const name of fs.readdirSync(reader)) if (!['LICENSE', 'package.json', 'build'].includes(name)) fs.rmSync(path.join(reader, name), { recursive: true });
for (const name of fs.readdirSync(path.join(reader, 'build'))) if (!['pdf.min.mjs', 'pdf.worker.min.mjs'].includes(name)) fs.rmSync(path.join(reader, 'build', name));
refuseNotOurs(path.join(app, 'node_modules'));
fs.writeFileSync(path.join(target, 'Licences.txt'), licences(path.join(app, 'node_modules')));
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(target, 'LICENSE.txt'));
// Help shows them, and a Mac's program is moved to another folder.
if (mac) {
  fs.mkdirSync(path.join(resources, 'licences'));
  for (const name of ['Licences.txt', 'LICENSE.txt', 'LICENSE.electron.txt', 'LICENSES.chromium.html']) fs.renameSync(path.join(target, name), path.join(resources, 'licences', name));
}
const [commit, date] = execFileSync('git', ['show', '-s', '--format=%H %cs', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim().split(' ');
fs.writeFileSync(path.join(app, 'build.json'), JSON.stringify({ commit, date }));
// With the program's own code and tools, so that it is a page that they know.
if (!process.argv.includes('--without-page')) {
  const { getPage } = await import(pathToFileURL(path.join(app, 'src', 'page.mjs')).href);
  const { commit: made } = await getPage({ fetch, to: path.join(app, 'page') });
  // What it adds to the download, where every file is packed by itself.
  const place = path.join(app, 'page', made);
  const packed = fs.readdirSync(place, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).reduce((sum, one) => sum + gzipSync(fs.readFileSync(path.join(one.parentPath, one.name))).length, 0);
  if (packed >= 4e6) throw new Error(`The page adds ${(packed / 1e6).toFixed(1)} MB to the download, and it has to stay under 4 MB`);
  console.log(`The page of noacg.studio: ${made}, ${(packed / 1e6).toFixed(1)} MB in the download`);
}
// Descriptions of types and maps to sources never run, and they are half of all files.
for (const file of fs.readdirSync(path.join(app, 'node_modules'), { recursive: true })) if (/\.(d\.[cm]?ts|map)$/.test(file)) fs.rmSync(path.join(app, 'node_modules', file));

if (windows) fs.writeFileSync(path.join(target, 'Read me first.txt'), [
  'NoaCG Creator',
  '',
  'Double-click "NoaCG Creator.exe". Windows may say that it does not know the program: choose',
  '"More info", then "Run anyway".',
  '',
  'It needs Google Chrome or Microsoft Edge to make graphics. Windows has Edge already.',
  '',
  'To make graphics in a chat, you also need Codex, Antigravity, Grok or OpenCode on this computer, signed in',
  'to your own account. Your messages use that account.',
  'Or use Claude with your own Anthropic API key. Each message is billed to that key.',
  '',
  'Your projects are ordinary folders in Documents, in "NoaCG Creator".',
  '',
  'It puts one entry in the Start menu, because Windows shows messages only for programs that are there.',
  'Nothing else is installed. To remove it, delete this folder, that entry and the folder "NoaCG Creator"',
  'in %APPDATA%.',
  '',
].join('\r\n'));
if (mac) fs.writeFileSync(path.join(target, 'Read me first.txt'), [
  'NoaCG Creator for Macs with an Apple chip',
  '',
  'Move "NoaCG Creator" to your Applications folder and open it there.',
  '',
  'The first time, the Mac says that it could not check the program, because this version is not signed with Apple',
  'yet. Press "Done". Then open System Settings, "Privacy & Security", scroll down to "NoaCG Creator" and',
  'press "Open Anyway".',
  '',
  'It needs Google Chrome or Microsoft Edge to make graphics.',
  '',
  'To make graphics in a chat, you also need Codex, Antigravity, Grok or OpenCode on this Mac, signed in',
  'to your own account. Your messages use that account.',
  'Or use Claude with your own Anthropic API key. Each message is billed to that key.',
  '',
  'Your projects are ordinary folders in Documents, in "NoaCG Creator". The Mac asks once whether Creator may',
  'use that folder.',
  '',
  'To remove it, delete the program and the folder "NoaCG Creator" in Library, Application Support, in your',
  'home folder.',
  '',
].join('\n'));
// After the last change to it. This signature names nobody: it only says that the parts belong together.
if (mac) execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' });
console.log(target);

/** Electron's program for the Mac under Creator's name, version and icon. */
function nameBundle() {
  fs.renameSync(path.join(target, 'Electron.app'), bundle);
  const contents = path.join(bundle, 'Contents');
  fs.renameSync(path.join(contents, 'MacOS', 'Electron'), path.join(contents, 'MacOS', 'NoaCG Creator'));
  const set = (key, value, of = contents) => execFileSync('plutil', ['-replace', key, '-string', value, path.join(of, 'Info.plist')]);
  // Its helper programs stand in the Activity Monitor. Electron finds them by the name of the program.
  const frameworks = path.join(contents, 'Frameworks');
  for (const old of fs.readdirSync(frameworks).filter((one) => /^Electron Helper.*\.app$/.test(one)).map((one) => one.slice(0, -4))) {
    const now = old.replace('Electron', 'NoaCG Creator');
    const inside = path.join(frameworks, `${now}.app`, 'Contents');
    fs.renameSync(path.join(frameworks, `${old}.app`), path.join(frameworks, `${now}.app`));
    fs.renameSync(path.join(inside, 'MacOS', old), path.join(inside, 'MacOS', now));
    const part = /\((\w+)\)/.exec(now)?.[1];
    for (const [key, value] of Object.entries({ CFBundleName: now, CFBundleDisplayName: now, CFBundleExecutable: now, CFBundleIdentifier: `studio.noacg.creator.helper${part ? `.${part}` : ''}` })) set(key, value, inside);
  }
  for (const [key, value] of Object.entries({
    CFBundleName: 'NoaCG Creator', CFBundleDisplayName: 'NoaCG Creator', CFBundleExecutable: 'NoaCG Creator', CFBundleIdentifier: 'studio.noacg.creator',
    CFBundleShortVersionString: ours.split('-')[0], CFBundleVersion: ours.split('-')[0], CFBundleIconFile: 'creator.icns',
    NSHumanReadableCopyright: '© NoaCG',
    NSDocumentsFolderUsageDescription: 'Your projects are kept in Documents, in "NoaCG Creator".',
    // The Mac names Creator also when a program of the agent asks.
    ...Object.fromEntries(['DesktopFolder', 'DownloadsFolder', 'NetworkVolumes', 'RemovableVolumes'].map((place) => [`NS${place}UsageDescription`, 'For files that you add to a project, and for what your agent does there.'])),
    ...Object.fromEntries(['Microphone', 'Camera', 'AudioCapture', 'BluetoothAlways', 'BluetoothPeripheral'].map((what) => [`NS${what}UsageDescription`, 'Creator itself does not use this. A program that your agent started asks for it.'])),
  })) set(key, value);
  const pictures = path.join(scratch, 'creator.iconset');
  fs.mkdirSync(pictures);
  for (const [name, size] of [['16x16', 16], ['16x16@2x', 32], ['32x32', 32], ['32x32@2x', 64], ['128x128', 128], ['128x128@2x', 256], ['256x256', 256], ['256x256@2x', 512], ['512x512', 512], ['512x512@2x', 1024]]) fs.copyFileSync(logo(size), path.join(pictures, `icon_${name}.png`));
  execFileSync('iconutil', ['-c', 'icns', pictures, '-o', path.join(contents, 'Resources', 'creator.icns')]);
}
