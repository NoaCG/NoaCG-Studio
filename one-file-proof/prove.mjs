// node prove.mjs <portable OBS folder> <work folder>: drops a one-file export onto a real OBS on Windows.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
const home = path.resolve(process.argv[2]), work = path.resolve(process.argv[3]), here = import.meta.dirname;
fs.mkdirSync(work, { recursive: true });
let bad = 0;
const check = (what, ok, more = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} ${more}`); };
async function obsCalls() {
  const socket = new WebSocket('ws://127.0.0.1:4455'), waiting = new Map();
  await new Promise((ok, no) => {
    socket.onerror = () => no(new Error('OBS does not answer'));
    socket.onmessage = (m) => { const { op, d } = JSON.parse(m.data);
      if (op === 0) socket.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, eventSubscriptions: 0 } }));
      if (op === 2) ok();
      if (op === 7) waiting.get(d.requestId)?.(d.requestStatus.result ? (d.responseData ?? {}) : Promise.reject(new Error(`${d.requestType}: ${d.requestStatus.code} ${d.requestStatus.comment}`))); };
  });
  return (requestType, requestData = {}) => new Promise((ok) => { const requestId = randomUUID(); waiting.set(requestId, ok); socket.send(JSON.stringify({ op: 6, d: { requestType, requestId, requestData } })); });
}
async function until(what, ask) { for (let i = 0; i < 60; i++) { await sleep(1000); const got = await ask().catch(() => null); if (got) return got; } throw new Error(`${what} did not start`); }
async function inPage(expression) {
  const page = (await (await fetch('http://127.0.0.1:9333/json')).json()).find((p) => p.url.includes('.html'));
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  const got = await new Promise((ok) => { ws.onmessage = (m) => ok(JSON.parse(m.data).result?.result?.value); ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } })); });
  ws.close(); return got;
}
const config = path.join(home, 'config', 'obs-studio');
const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(config, file)), { recursive: true }); fs.writeFileSync(path.join(config, file), text); };
fs.writeFileSync(path.join(home, 'portable_mode.txt'), '');
write('global.ini', '[General]\nFirstRun=true\nEnableAutoUpdates=false\nInfoIncrement=99\nBrowserHWAccel=false\n');
write('user.ini', '[General]\nFirstRun=true\nConfirmOnExit=false\nBrowserHWAccel=false\n[Basic]\nProfile=proof\nProfileDir=proof\nSceneCollection=proof\nSceneCollectionFile=proof.json\nConfigOnNewProfile=false\n');
write('plugin_config/obs-websocket/config.json', JSON.stringify({ alerts_enabled: false, auth_required: false, first_load: false, server_enabled: true, server_port: 4455 }));
write('basic/profiles/proof/basic.ini', '[General]\nName=proof\n[Video]\nBaseCX=1280\nBaseCY=720\nOutputCX=1280\nOutputCY=720\nFPSCommon=30\n');
const bin = path.join(home, 'bin', '64bit');
const obs = spawn(path.join(bin, 'obs64.exe'), ['--portable', '--multi', '--disable-updater', '--disable-shutdown-check', '--disable-missing-files-check', '--remote-debugging-port=9333'], { cwd: bin, stdio: 'ignore' });
const DROP = String.raw`
param([string]$file,[string]$shot)
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type @"
using System; using System.Threading; using System.Runtime.InteropServices;
public static class M {
 [StructLayout(LayoutKind.Sequential)] public struct R { public int L,T,Rt,B; }
 [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint f,int x,int y,uint d,UIntPtr e);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out R r);
 [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int t,bool p);
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int c);
 public static void Go(int tx,int ty){ new Thread(()=>{ Thread.Sleep(1200); SetCursorPos(40,20); Thread.Sleep(200); mouse_event(2,0,0,0,UIntPtr.Zero); Thread.Sleep(300);
  for(int i=1;i<=30;i++){ SetCursorPos(40+(tx-40)*i/30,20+(ty-20)*i/30); mouse_event(1,1,0,0,UIntPtr.Zero); Thread.Sleep(40);} Thread.Sleep(600); mouse_event(4,0,0,0,UIntPtr.Zero); }).Start(); }
}
"@
[void][M]::SetProcessDPIAware()
$h=(Get-Process obs64).MainWindowHandle
[void][M]::ShowWindow($h,9); [void][M]::MoveWindow($h,0,50,1020,700,$true); Start-Sleep 1
$f=New-Object Windows.Forms.Form; $f.FormBorderStyle='None'; $f.StartPosition='Manual'; $f.Location='0,0'; $f.Size='120,45'; $f.TopMost=$true; $f.BackColor='Orange'
$f.Add_MouseDown({ $d=New-Object Windows.Forms.DataObject; $c=New-Object Collections.Specialized.StringCollection; [void]$c.Add($file); $d.SetFileDropList($c); $e=$f.DoDragDrop($d,'Copy,Move,Link'); Write-Output "drop effect $e" | Out-Host; $f.Close() })
$t=New-Object Windows.Forms.Timer; $t.Interval=15000; $t.Add_Tick({ $f.Close() }); $t.Start()
[M]::Go(640,300); [void]$f.ShowDialog(); Start-Sleep 4
$b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $p=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($p).CopyFromScreen(0,0,0,0,$p.Size); $p.Save($shot)
`;
fs.writeFileSync(path.join(work, 'drop.ps1'), DROP);
try {
  const call = await until('OBS', obsCalls);
  await sleep(4000);
  console.log('OBS', (await call('GetVersion')).obsVersion);
  const { currentProgramSceneName: sceneName } = await call('GetCurrentProgramScene');
  const downloads = path.join(work, 'Downloads folder'); fs.mkdirSync(downloads, { recursive: true });
  const items = async () => (await call('GetSceneItemList', { sceneName })).sceneItems;
  for (const [w, h] of [[1280, 720], [1920, 1080], [2560, 1440]]) {
    for (const s of await items()) await call('RemoveInput', { inputName: s.sourceName });
    await call('SetVideoSettings', { baseWidth: w, baseHeight: h, outputWidth: w, outputHeight: h });
    await sleep(2000);
    const file = path.join(downloads, 'with_media.html');
    fs.copyFileSync(path.join(here, 'media.html'), file);
    const r = spawnSync('powershell', ['-STA', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(work, 'drop.ps1'), file, path.join(work, `desktop-${h}.png`)], { encoding: 'utf8', timeout: 60000 });
    console.log(r.stdout.trim(), r.stderr.trim().slice(0, 800));
    const real = (await items()).length === 1;
    check(`${w}x${h}: a real drop makes a source`, real);
    // What OBS's own drop code sets, so the page is still tried where the machine cannot drag.
    if (!real) await call('CreateInput', { sceneName, inputName: 'with_media.html', inputKind: 'browser_source', inputSettings: { is_local_file: true, local_file: file.replaceAll('\\', '/'), width: w, height: h } });
    await sleep(4000);
    const [item] = await items();
    const own = (await call('GetInputSettings', { inputName: item.sourceName })).inputSettings;
    check('it is the size of the canvas', own.width === w && own.height === h, JSON.stringify(own));
    const look = () => inPage(`(()=>{const v=[...document.querySelectorAll('video')],i=document.querySelector('img[src^="data:"]');return {words:document.getElementById('f0').textContent,fit:document.documentElement.style.transform,fonts:[...document.fonts].filter(f=>f.status==='loaded').map(f=>f.family+' '+f.weight),picture:i&&i.naturalWidth,videos:v.map(x=>[x.videoWidth,x.currentTime,x.error&&x.error.message]),chrome:navigator.userAgent.match(/Chrome\\/\\S+/)[0]}})()`);
    const one = await look(); await sleep(700); const two = await look();
    console.log(JSON.stringify(two));
    check('words, font and picture', two.words === 'With media' && two.fonts.length > 0 && two.picture === 300);
    check('both videos run', two.videos.length === 2 && two.videos.every((v, i) => v[0] === 640 && v[1] !== one.videos[i][1]));
    check('it fits', w === 1920 ? !two.fit || two.fit.includes('scale(1)') : two.fit.includes(`scale(${(w / 1920).toFixed(4).slice(0, 5)}`), two.fit);
    await call('SaveSourceScreenshot', { sourceName: sceneName, imageFormat: 'png', imageFilePath: path.join(work, `scene-${h}.png`), imageWidth: 960, imageHeight: 540 });
  }
  const [item] = await items(); const inputName = item.sourceName;
  const words = () => inPage("document.getElementById('f0').textContent");
  const second = path.join(downloads, 'hairline (1).html'); fs.copyFileSync(path.join(here, 'name.html'), second);
  await call('SetInputSettings', { inputName, inputSettings: { local_file: second.replaceAll('\\', '/') } }); await sleep(3000);
  check('a new file chosen shows its words', (await words()) === 'Dropped In', await words());
  fs.copyFileSync(path.join(here, 'name2.html'), second);
  await call('PressInputPropertiesButton', { inputName, propertyName: 'refreshnocache' }); await sleep(3000);
  check('the file replaced, then Refresh, shows its words', (await words()) === 'Second Words', await words());
} catch (e) { check('the run', false, e.stack); } finally { obs.kill(); fs.cpSync(path.join(config, 'logs'), path.join(work, 'logs'), { recursive: true }); }
console.log(bad ? `${bad} failed` : 'all good'); process.exit(bad ? 1 : 0);
