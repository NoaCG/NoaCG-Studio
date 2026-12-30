#!/usr/bin/env node
// Windows' own virus scanner (Microsoft Defender) looks at the installer and at every file in it, with the newest
// list of what is harmful. First it has to find a file that is harmless and made for such tests, or its silence
// about ours would mean nothing.
//   node test/scan.mjs <NoaCG-Creator-…-Setup.exe>
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const setup = path.resolve(process.argv[2]);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-'));
const defender = path.join(process.env.ProgramFiles, 'Windows Defender', 'MpCmdRun.exe');
const list = () => execFileSync('powershell', ['-NoProfile', '-Command', "(Get-MpComputerStatus) | ForEach-Object { $_.AntivirusSignatureVersion + ' of ' + $_.AntivirusSignatureLastUpdated }"], { encoding: 'utf8' }).trim();
/** Whether it found something. It changes nothing, and looks also where it was told not to. */
const finds = (at) => {
  const { status, stdout, error } = spawnSync(defender, ['-Scan', '-ScanType', '3', '-File', at, '-DisableRemediation'], { encoding: 'utf8', timeout: 600_000 });
  if (error) throw error;
  console.log(`${path.basename(at)}: ${status}\n${stdout.trim()}`);
  assert.ok([0, 2].includes(status), `The scanner did not work: ${status}`);
  return status === 2;
};

spawnSync(defender, ['-SignatureUpdate'], { stdio: 'inherit', timeout: 300_000 });
console.log(`Its list: ${list()}`);
const probe = path.join(root, 'probe');
fs.mkdirSync(probe);
// In two parts, so that this file is not taken for one.
fs.writeFileSync(path.join(probe, 'eicar.com'), ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-', 'ANTIVIRUS-TEST-FILE!$H+H*'].join(''));
assert.equal(finds(probe), true, 'It does not find its own test file');
const inside = path.join(root, 'inside');
execFileSync('7z', ['x', '-y', `-o${inside}`, setup], { stdio: 'ignore' });
assert.ok(fs.readdirSync(inside, { recursive: true }).length > 1000, 'the installer was not unpacked');
assert.equal(finds(setup), false, 'Something in the installer looks harmful');
assert.equal(finds(inside), false, 'Something in the program looks harmful');
console.log('Nothing harmful found.');
