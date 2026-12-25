// Windows PowerShell for the few things Node cannot ask Windows itself: its file and folder
// windows, and where a known folder is. A value never goes into the script's text; it goes in `env`.

import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Started from PowerShell 7, the Bridge has that version's module folders, which this one cannot load. */
const { PSModulePath: _otherVersion, ...ownEnv } = process.env;

export async function powershell(script: string, options: { env?: Record<string, string>; signal?: AbortSignal; timeout?: number } = {}): Promise<string> {
  const executable = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await run(executable, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command',
    "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); " + script,
  ], {
    windowsHide: true,
    signal: options.signal,
    timeout: options.timeout ?? 0,
    env: { ...ownEnv, ...options.env },
    maxBuffer: 65536,
  });
  return stdout.trimEnd();
}

/** Show one Windows Forms dialog in front of the browser and answer what `result` reads from it, or
 *  undefined when the person closed it. `setup` makes the dialog as `$picker`. */
export async function windowsDialog(
  title: string, setup: string[], result: string, options: { env?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<string | undefined> {
  const answer = await powershell([
    'Add-Type -AssemblyName System.Windows.Forms',
    '$owner = [Windows.Forms.Form]::new()',
    '$owner.TopMost = $true',
    `$owner.Text = '${title}'`,
    "$owner.StartPosition = 'CenterScreen'",
    "$owner.FormBorderStyle = 'FixedDialog'",
    '$owner.ClientSize = [System.Drawing.Size]::new(300, 48)',
    ...setup,
    `try { $owner.Show(); $owner.Activate(); if ($picker.ShowDialog($owner) -eq [Windows.Forms.DialogResult]::OK) { ConvertTo-Json -Compress -InputObject ${result} } }`,
    'finally { $picker.Dispose(); $owner.Dispose() }',
  ].join('\n'), options);
  return answer ? JSON.parse(answer) as string : undefined;
}
