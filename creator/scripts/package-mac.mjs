#!/usr/bin/env node
// Makes the file for Macs with an Apple chip, and its checksum, from a folder of package-window.mjs --for=darwin-arm64.
//   node scripts/package-mac.mjs <folder of package-window.mjs> <folder for the result>
// Only on a Mac: `ditto` keeps the links and the signature of the program.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const [from, to] = process.argv.slice(2).map((one) => path.resolve(one));
if (!to || !fs.existsSync(path.join(from, 'NoaCG Creator.app'))) {
  console.error('Usage: node scripts/package-mac.mjs <folder of package-window.mjs> <folder for the result>');
  process.exit(2);
}
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-mac-'));
const made = path.join(scratch, 'NoaCG Creator');
fs.mkdirSync(made);
// "try" is for a round with a signed-in agent, not for the people who download it.
for (const one of fs.readdirSync(from).filter((name) => name !== 'try')) execFileSync('ditto', [path.join(from, one), path.join(made, one)]);
execFileSync('codesign', ['--verify', '--deep', '--strict', path.join(made, 'NoaCG Creator.app')], { stdio: 'inherit' });
fs.mkdirSync(to, { recursive: true });
const name = `NoaCG-Creator-${version}-mac-arm64.zip`;
const out = path.join(to, name);
fs.rmSync(out, { force: true });
execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', made, out]);
fs.rmSync(scratch, { recursive: true, force: true });
const sum = crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex');
fs.writeFileSync(`${out}.sha256`, `${sum}  ${name}\n`);
console.log(`${out}\n${sum}`);
