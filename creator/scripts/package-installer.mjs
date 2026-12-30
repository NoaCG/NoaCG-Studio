#!/usr/bin/env node
// Makes the file that people download, and its checksum, from the folder of package-window.mjs.
//   node scripts/package-installer.mjs <folder of package-window.mjs> <folder for the result> [version, for a test]
// Needs NSIS (on Ubuntu: apt install nsis).
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ico } from './icon.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const [from, to] = process.argv.slice(2, 4).map((one) => path.resolve(one));
if (!to || !fs.existsSync(path.join(from, 'NoaCG Creator.exe'))) {
  console.error('Usage: node scripts/package-installer.mjs <folder of package-window.mjs> <folder for the result>');
  process.exit(2);
}
const version = process.argv[4] ?? JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
fs.mkdirSync(to, { recursive: true });
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-installer-'));
const icon = path.join(scratch, 'icon.ico');
fs.writeFileSync(icon, Buffer.from(ico()));
const name = `NoaCG-Creator-${version}-Setup.exe`;
const out = path.join(to, name);
fs.rmSync(out, { force: true });
const [numbers, alpha = '0'] = version.split('-alpha.');
execFileSync('makensis', ['-V2', '-WX', ...Object.entries({ FROM: from, OUT: out, VERSION: version, NUMBERS: `${numbers}.${alpha}`, ICON: icon }).map(([key, value]) => `-D${key}=${value}`), path.join(root, 'scripts', 'installer.nsi')], { stdio: 'inherit' });
fs.rmSync(scratch, { recursive: true, force: true });
const sum = crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex');
fs.writeFileSync(`${out}.sha256`, `${sum}  ${name}\n`);
console.log(`${out}\n${sum}`);
