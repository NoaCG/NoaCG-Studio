// Prove a production's data file on real Windows: the file window itself, a file another program
// holds open, and a file on a network share (cli/src/playout/dataFile.ts). The tests use a stand-in
// for the window; this one drives the real one. Run by .github/workflows/data-file-proof.yml.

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
  const child = spawn('powershell.exe', args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const lines = [];
  child.stdout.on('data', (d) => lines.push(String(d)));
  const done = new Promise((resolve, reject) => child.on('exit', (code) => {
    if (code) reject(new Error('PowerShell ended with ' + code + ': ' + lines.join('')));
    else resolve(lines.join(''));
  }));
  return { child, lines, done };
}

// The window is found by its title and answered with the messages its own controls send, so it does
// not matter which window has the keyboard.
const WINDOW = String.raw`
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class Win {
  public delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h, int id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, string l, uint f, uint ms, out IntPtr r);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
}
'@
function Find-Picker { [Win]::FindWindow([NullString]::Value, $env:PROOF_TITLE) }
function Wait-Picker([bool]$open, [int]$seconds) {
  $until = (Get-Date).AddSeconds($seconds)
  while (($(Find-Picker) -ne [IntPtr]::Zero) -ne $open) { if ((Get-Date) -gt $until) { throw "the file window is open: $(-not $open)" }; Start-Sleep -Milliseconds 200 }
}
`;

/** Wait for the window, then type `text` as its file name (if any) and press `button` (1 Open, 2 Cancel, 0 none). */
const press = (button, text = '') => shell(WINDOW + String.raw`
Wait-Picker $true 60
Start-Sleep -Milliseconds 1500
$picker = Find-Picker
if ($env:PROOF_TEXT) {
  $box = [Win]::GetDlgItem($picker, 0x47C)
  $combo = [Win]::FindWindowEx($box, [IntPtr]::Zero, 'ComboBox', [NullString]::Value)
  $edit = [Win]::FindWindowEx($combo, [IntPtr]::Zero, 'Edit', [NullString]::Value)
  if ($edit -eq [IntPtr]::Zero) { throw 'the file window has no file name box' }
  $r = [IntPtr]::Zero
  [void][Win]::SendMessageTimeout($edit, 0x0C, [IntPtr]::Zero, $env:PROOF_TEXT, 2, 5000, [ref]$r)
  Start-Sleep -Milliseconds 500
}
if ([int]$env:PROOF_BUTTON) { [void][Win]::PostMessage($picker, 0x111, [IntPtr][int]$env:PROOF_BUTTON, [Win]::GetDlgItem($picker, [int]$env:PROOF_BUTTON)) }
`, { PROOF_TITLE: TITLE, PROOF_TEXT: text, PROOF_BUTTON: String(button) }).done;

/** What is on the screen, for a step that hangs. */
const look = () => shell(WINDOW + String.raw`
[void][Win]::EnumWindows({ param($h, $l) $s = [Text.StringBuilder]::new(200); [void][Win]::GetWindowText($h, $s, 200); if ([Win]::IsWindowVisible($h) -and $s.Length) { [Console]::Out.WriteLine('window: ' + $s) }; $true }, [IntPtr]::Zero)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [Windows.Forms.SystemInformation]::VirtualScreen
$i = [Drawing.Bitmap]::new($b.Width, $b.Height)
[Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size)
$i.Save($env:PROOF_PICTURE)
`, { PROOF_PICTURE: path.resolve('data-file-proof.png') }).done;

async function pick(source, file) {
  const [answer] = await Promise.all([files.choose(ref(source), {}), press(1, file)]);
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
const step = async (name, work) => {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('still waiting after 90 s')), 90_000); });
  try {
    await Promise.race([work(), late]);
    console.log('ok - ' + name);
  } catch (error) {
    console.error('not ok - ' + name + '\n' + (error?.stack ?? error));
    await look().then(console.error, console.error);
    process.exit(1);
  } finally {
    clearTimeout(timer);
  }
};

const scores = path.join(dir, "Tulokset ä 'A'.csv");
await writeFile(scores, 'a,b\n1,2');

await step('a file with letters and quotes in its name is picked in the real window and read', async () => {
  const chosen = await pick('one', scores);
  assert.equal(chosen.file?.name, path.basename(scores), JSON.stringify(chosen));
  assert.equal(text(await files.read(ref('one'))), 'a,b\n1,2');
});
await step('Cancel closes the window and keeps the earlier choice', async () => {
  const [answer] = await Promise.all([files.choose(ref('one'), {}), press(2)]);
  assert.deepEqual(answer, { cancelled: true });
  assert.equal(text(await files.read(ref('one'))), 'a,b\n1,2');
});
await step('a page that leaves closes the window', async () => {
  const page = new AbortController();
  const asked = files.choose(ref('one'), {}, page.signal);
  await press(0);
  page.abort();
  assert.deepEqual(await asked, { cancelled: true });
  await shell(WINDOW + 'Wait-Picker $false 10', { PROOF_TITLE: TITLE }).done;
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
