// Prove a production's data file on real Windows: the file window itself, a file another program
// holds open, and a file on a network share (cli/src/playout/dataFile.ts). The tests use a stand-in
// for the window; this one drives the real one with keys. Run by .github/workflows/data-file-proof.yml.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDataFiles } from '../../dist/playout/dataFile.js';

if (process.platform !== 'win32') throw new Error('Run this on Windows.');

const TITLE = 'Choose the file NoaCG reads';
const ref = (source) => ({ production: 'proof', source });
const dir = await mkdtemp(path.join(tmpdir(), 'noacg data ä '));
const files = createDataFiles({ file: path.join(dir, 'data-files.json') });

function shell(script, env = {}) {
  const args = ['-NoProfile', '-NonInteractive', '-STA', '-Command', "$ErrorActionPreference = 'Stop'; " + script];
  const child = spawn('powershell.exe', args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = [];
  child.stdout.on('data', (d) => lines.push(String(d)));
  const done = new Promise((resolve, reject) => child.on('exit', (code) => {
    if (code) reject(new Error('PowerShell ended with ' + code + ': ' + lines.join('')));
    else resolve(lines.join(''));
  }));
  return { child, lines, done };
}

/** Wait for the window, then paste `text` (if any) and press `keys` in it. */
const press = (keys, text = '') => shell([
  'Add-Type -AssemblyName System.Windows.Forms',
  '$shell = New-Object -ComObject WScript.Shell',
  '$until = (Get-Date).AddSeconds(60)',
  "while (-not $shell.AppActivate($env:PROOF_TITLE)) { if ((Get-Date) -gt $until) { throw 'the file window did not open' }; Start-Sleep -Milliseconds 200 }",
  'Start-Sleep -Milliseconds 1500',
  "if ($env:PROOF_TEXT) { [Windows.Forms.Clipboard]::SetText($env:PROOF_TEXT); [Windows.Forms.SendKeys]::SendWait('^a'); [Windows.Forms.SendKeys]::SendWait('^v'); Start-Sleep -Milliseconds 300 }",
  '[Windows.Forms.SendKeys]::SendWait($env:PROOF_KEYS)',
].join('\n'), { PROOF_TITLE: TITLE, PROOF_TEXT: text, PROOF_KEYS: keys }).done;

async function pick(source, file) {
  const [answer] = await Promise.all([files.choose(ref(source), {}), press('{ENTER}', file)]);
  return answer;
}

/** Keep `file` open in another program, sharing it as `share` says, while `work` runs. */
async function held(file, share, work) {
  const holder = shell(
    "$f = [IO.File]::Open($env:PROOF_FILE, 'Open', 'ReadWrite', $env:PROOF_SHARE); 'open'; [void][Console]::In.ReadLine(); $f.Close()",
    { PROOF_FILE: file, PROOF_SHARE: share },
  );
  while (!holder.lines.join('').includes('open')) await new Promise((r) => setTimeout(r, 100));
  try {
    await work();
  } finally {
    holder.child.stdin.end('\n');
    await holder.done;
  }
}

const text = (answer) => Buffer.from(answer.bytes ?? '', 'base64').toString('utf8');
const step = async (name, work) => { await work(); console.log('ok - ' + name); };

const scores = path.join(dir, "Tulokset ä 'A'.csv");
await writeFile(scores, 'a,b\n1,2');

await step('a file with letters and quotes in its name is picked in the real window and read', async () => {
  const chosen = await pick('one', scores);
  assert.equal(chosen.file?.name, path.basename(scores), JSON.stringify(chosen));
  assert.equal(text(await files.read(ref('one'))), 'a,b\n1,2');
});
await step('Escape closes the window and keeps the earlier choice', async () => {
  const [answer] = await Promise.all([files.choose(ref('one'), {}), press('{ESC}')]);
  assert.deepEqual(answer, { cancelled: true });
  assert.equal(text(await files.read(ref('one'))), 'a,b\n1,2');
});
await step('a page that leaves closes the window', async () => {
  const page = new AbortController();
  const asked = files.choose(ref('one'), {}, page.signal);
  await press('{TAB}');
  page.abort();
  assert.deepEqual(await asked, { cancelled: true });
  await shell([
    '$s = New-Object -ComObject WScript.Shell',
    '$until = (Get-Date).AddSeconds(10)',
    "while ($s.AppActivate($env:PROOF_TITLE)) { if ((Get-Date) -gt $until) { throw 'the window is still open' }; Start-Sleep -Milliseconds 200 }",
  ].join('\n'), { PROOF_TITLE: TITLE }).done;
});
await step('a file open in a program that lets others read, as Excel does, is read', () =>
  held(scores, 'Read', async () => assert.equal(text(await files.read(ref('one'))), 'a,b\n1,2')));
await step('a file a program shares with nobody is busy, and is read once it lets go', async () => {
  await held(scores, 'None', async () => assert.equal((await files.read(ref('one'))).problem?.code, 'busy'));
  assert.equal(text(await files.read(ref('one'))), 'a,b\n1,2');
});
await step('a file on a network share is picked and read', async () => {
  // This computer's own drive, through its administrative share.
  const shared = '\\\\localhost\\' + scores[0] + '$' + scores.slice(2);
  const chosen = await pick('share', shared);
  assert.equal(chosen.file?.size, 7, JSON.stringify(chosen));
  assert.equal(text(await files.read(ref('share'))), 'a,b\n1,2');
});
