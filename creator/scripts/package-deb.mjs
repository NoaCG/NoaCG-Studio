#!/usr/bin/env node
// Makes the file for Ubuntu and Debian from a folder of package-window.mjs --for=linux-x64.
//   node scripts/package-deb.mjs <folder of package-window.mjs> <folder for the result>
// A plain folder would not do: Ubuntu lets Electron protect itself only when its helper belongs to the system.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const [from, to] = process.argv.slice(2).map((one) => path.resolve(one));
if (!to || !fs.existsSync(path.join(from, 'noacg-creator'))) {
  console.error('Usage: node scripts/package-deb.mjs <folder of package-window.mjs> <folder for the result>');
  process.exit(2);
}
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const made = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-deb-'));
fs.chmodSync(made, 0o755);
const write = (name, text, mode = 0o644) => { const file = path.join(made, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); };
fs.cpSync(from, path.join(made, 'opt', 'noacg-creator'), { recursive: true });
fs.chmodSync(path.join(made, 'opt', 'noacg-creator', 'chrome-sandbox'), 0o4755);
write('usr/share/applications/noacg-creator.desktop', ['[Desktop Entry]', 'Type=Application', 'Name=NoaCG Creator', 'Comment=Make broadcast graphics with your own AI agent', 'Exec=/opt/noacg-creator/noacg-creator', 'Icon=noacg-creator', 'Categories=Graphics;AudioVideo;', ''].join('\n'));
write('usr/share/icons/hicolor/256x256/apps/noacg-creator.png', fs.readFileSync(path.join(root, 'app', 'ui', 'icon.png')));
// 0.1.0~alpha.1 comes before 0.1.0 for apt.
write('DEBIAN/control', ['Package: noacg-creator', `Version: ${version.replace('-', '~')}`, 'Architecture: amd64', 'Maintainer: NoaCG <contact.noacg@gmail.com>', 'Homepage: https://noacg.studio/creator', 'Depends: libgtk-3-0t64 | libgtk-3-0, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0t64 | libatspi2.0-0, libuuid1, libsecret-1-0, libgbm1, libasound2t64 | libasound2', 'Section: graphics', 'Priority: optional', 'Description: Make broadcast graphics with your own AI agent', ''].join('\n'));
fs.mkdirSync(to, { recursive: true });
const name = `NoaCG-Creator-${version}-amd64.deb`;
const out = path.join(to, name);
execFileSync('dpkg-deb', ['--root-owner-group', '-Zzstd', '-z15', '--build', made, out], { stdio: 'inherit' });
fs.rmSync(made, { recursive: true, force: true });
const sum = crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex');
fs.writeFileSync(`${out}.sha256`, `${sum}  ${name}\n`);
console.log(`${out}\n${sum}`);
