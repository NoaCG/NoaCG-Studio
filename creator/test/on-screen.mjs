#!/usr/bin/env node
// What a person sees of the program outside its window: the name and the icon in the taskbar or the Dock, and in
// the list of programs. Nothing may say Electron there. It opens the program, looks, and closes it.
//   node test/on-screen.mjs <NoaCG Creator.exe, or the program in NoaCG Creator.app> <folder for pictures>
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [program, out] = process.argv.slice(2).map((one) => path.resolve(one));
fs.mkdirSync(out, { recursive: true });
const later = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const mac = process.platform === 'darwin';
const shell = (script) => {
  const file = path.join(os.tmpdir(), 'on-screen.ps1');
  fs.writeFileSync(file, `\ufeff${script}`);
  return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8', timeout: 90_000 }).trim();
};
const picture = (name) => (mac ? execFileSync('screencapture', ['-x', path.join(out, name)], { timeout: 30_000 }) : shell(`
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$all = [Windows.Forms.SystemInformation]::VirtualScreen
$bitmap = New-Object Drawing.Bitmap $all.Width, $all.Height
[Drawing.Graphics]::FromImage($bitmap).CopyFromScreen($all.Location, [Drawing.Point]::Empty, $all.Size)
$bitmap.Save('${path.join(out, name)}')`));

const opened = spawn(program, { stdio: 'ignore' });
try {
  await later(15_000);
  assert.equal(opened.exitCode, null, 'the program is open');
  let found;
  if (mac) {
    const bundle = program.split('/Contents/')[0];
    // The names of the running programs, as the Activity Monitor has them.
    found = execFileSync('ps', ['-axo', 'comm'], { encoding: 'utf8' }).split('\n').filter((one) => one.startsWith(bundle)).map((one) => path.basename(one));
    assert.ok(found.some((one) => /Helper/.test(one)), 'its helper programs run');
    // The name in the Dock and in the bar of menus.
    found.push(...execFileSync('lsappinfo', ['list'], { encoding: 'utf8' }).split('\n').filter((one) => /^\s*\d+\) "/.test(one) && /creator|electron/i.test(one)));
  } else {
    found = shell(`
Get-Process | Where-Object { $_.Path -eq '${program}' } | ForEach-Object { $_.ProcessName + ' | ' + $_.Description + ' | ' + $_.MainWindowTitle }
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$root = [Windows.Automation.AutomationElement]::RootElement
$bar = $root.FindFirst('Children', (New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ClassNameProperty), 'Shell_TrayWnd'))
if ($bar) { $bar.FindAll('Descendants', (New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ControlTypeProperty), ([Windows.Automation.ControlType]::Button))) | ForEach-Object { 'Taskbar: ' + $_.Current.Name } }`).split(/\r?\n/);
  }
  picture('on screen.png');
  // Only for the eye: the window "About" of a Mac, and what the right button shows in the taskbar.
  try {
    if (mac) execFileSync('osascript', ['-e', 'tell application "System Events" to tell process "NoaCG Creator" to click menu item 1 of menu 1 of menu bar item 2 of menu bar 1'], { timeout: 30_000 });
    else shell(`
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -Name Mouse -Namespace Test -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(uint what, uint x, uint y, uint data, UIntPtr extra);'
$bar = [Windows.Automation.AutomationElement]::RootElement.FindFirst('Children', (New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ClassNameProperty), 'Shell_TrayWnd'))
$button = $bar.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.Name -like 'NoaCG Creator*' } | Select-Object -First 1
$place = $button.Current.BoundingRectangle
[Test.Mouse]::SetCursorPos([int]($place.X + $place.Width / 2), [int]($place.Y + $place.Height / 2))
Start-Sleep 1
[Test.Mouse]::mouse_event(8, 0, 0, 0, [UIntPtr]::Zero); [Test.Mouse]::mouse_event(16, 0, 0, 0, [UIntPtr]::Zero)`);
    await later(3000);
    picture(mac ? 'about.png' : 'right button.png');
  } catch (error) { console.log(`No second picture: ${error.message.slice(0, 300)}`); }
  console.log(found.join('\n'));
  fs.writeFileSync(path.join(out, 'names on screen.txt'), found.join('\n'));
  assert.ok(found.some((one) => /NoaCG Creator/.test(one)), 'the program has its name');
  assert.deepEqual(found.filter((one) => /electron/i.test(one)), [], 'nothing says Electron');
} finally {
  if (mac) opened.kill(); else spawnSync('taskkill', ['/PID', String(opened.pid), '/T', '/F'], { stdio: 'ignore' });
  await later(3000);
}
