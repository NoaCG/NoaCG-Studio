#!/usr/bin/env node
// Makes a folder for Windows with its own Node, so that a person only has to double-click.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { refuseNotOurs } from './not-ours.mjs';

const NODE = 'v24.24.0';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2] && path.resolve(process.argv[2]);
if (!target || fs.existsSync(target)) {
  console.error('Usage: node scripts/package-windows.mjs <new folder>');
  process.exit(2);
}

const get = async (name) => {
  const answer = await fetch(`https://nodejs.org/dist/${NODE}/${name}`);
  if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
  return Buffer.from(await answer.arrayBuffer());
};
const [exe, sums, licence] = await Promise.all([get('win-x64/node.exe'), get('SHASUMS256.txt'), fetch(`https://raw.githubusercontent.com/nodejs/node/${NODE}/LICENSE`).then((answer) => answer.text())]);
const sum = createHash('sha256').update(exe).digest('hex');
if (!sums.toString().split('\n').includes(`${sum}  win-x64/node.exe`)) throw new Error('node.exe does not match its checksum');

const app = path.join(target, 'app');
fs.mkdirSync(path.join(target, 'node'), { recursive: true });
fs.writeFileSync(path.join(target, 'node', 'node.exe'), exe);
fs.writeFileSync(path.join(target, 'node', 'LICENSE'), licence);
for (const name of ['src', 'package.json', 'package-lock.json', 'README.md']) fs.cpSync(path.join(root, name), path.join(app, name), { recursive: true });
execFileSync('npm', ['ci', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund', '--os=win32', '--cpu=x64'], { cwd: app, stdio: 'inherit', shell: process.platform === 'win32' });
// npm brings it along with the adapter.
fs.rmSync(path.join(app, 'node_modules', '@anthropic-ai'), { recursive: true, force: true });
refuseNotOurs(path.join(app, 'node_modules'));

const script = (command) => ['@echo off', 'chcp 65001 >nul', 'cd /d "%~dp0"', `"node\\node.exe" "app\\src\\main.mjs" ${command}`, 'echo.', 'pause', ''].join('\r\n');
fs.writeFileSync(path.join(target, '1 Check setup.cmd'), script('check'));
fs.writeFileSync(path.join(target, '2 Run the test.cmd'), script('run'));
fs.writeFileSync(path.join(target, 'Read me.txt'), [
  'NoaCG agent test',
  '',
  '1. Double-click "1 Check setup". It looks for Codex, Antigravity, Grok and OpenCode and sends nothing.',
  '2. Do what it says is missing, then check again.',
  '3. Double-click "2 Run the test". It says how much it will send and starts only after you type yes.',
  '4. Stay near. When an agent wants to do something outside its rules, the question comes in the window.',
  '5. The result is in the folder "NoaCG agent test" in your user folder: open result.html.',
  '',
  'Nothing is installed. To remove it, delete this folder and the result folder.',
  '',
].join('\r\n'));
console.log(`\n${target}`);
