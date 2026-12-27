#!/usr/bin/env node
// Does the FIRST browser source of an OBS show its page when the Bridge makes it? Starts an OBS with
// scenes and no browser source, puts a page on air through the built Bridge, and looks at what OBS draws
// and at whether the page was ever asked for. Then restarts OBS and looks again.
//
//   node first-source.mjs <OBS program> <OBS settings folder> [OBS arguments]
//
// It writes OBS's settings in that folder, so use a machine or a portable OBS that is only for this.
//
// With DIRECT=1 the source is made by one obs-websocket CreateInput, without the Bridge: what to compare
// with when the fault may be OBS's own. On a Mac it is (#4618): the page is never asked for until OBS is
// started again, and this ends with exit code 1.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const [, , program, config, ...args] = process.argv;
const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(config, file)), { recursive: true });
  fs.writeFileSync(path.join(config, file), text);
};
const scene = (name) => ({ id: 'scene', versioned_id: 'scene', name, uuid: randomUUID(), settings: { id_counter: 0, custom_size: false, items: [] } });
write('global.ini', '[General]\nFirstRun=true\nEnableAutoUpdates=false\nInfoIncrement=99\nMacOSPermissionsDialogLastShown=1\nBrowserHWAccel=false\n');
write('user.ini', '[General]\nFirstRun=true\nConfirmOnExit=false\nBrowserHWAccel=false\n[Basic]\nProfile=proof\nProfileDir=proof\nSceneCollection=proof\nSceneCollectionFile=proof.json\nConfigOnNewProfile=false\n');
write('plugin_config/obs-websocket/config.json', JSON.stringify({ alerts_enabled: false, auth_required: false, first_load: false, server_enabled: true, server_port: 4455 }));
write('basic/profiles/proof/basic.ini', '[General]\nName=proof\n[Video]\nBaseCX=960\nBaseCY=540\nOutputCX=960\nOutputCY=540\nFPSType=2\nFPSNum=25\nFPSDen=1\n');
write('basic/scenes/proof.json', JSON.stringify({ name: 'proof', sources: [scene('A'), scene('B')], scene_order: [{ name: 'A' }, { name: 'B' }], current_scene: 'A', current_program_scene: 'A', current_transition: 'Cut', transitions: [] }));

let asked = 0;
let ran = 0;
const pages = http.createServer((req, res) => {
  if (req.url === '/ran') ran++;
  else if (req.url === '/page') asked++;
  res.setHeader('Content-Type', 'text/html');
  res.end('<!doctype html><body style="margin:0;background:rgb(255,0,0)"><script>fetch("/ran")</script>');
}).listen(48322, '127.0.0.1');

async function call(type, data = {}) {
  const socket = new WebSocket('ws://127.0.0.1:4455');
  try {
    return await new Promise((ok, no) => {
      setTimeout(() => no(new Error('no answer')), 8000).unref();
      socket.onerror = () => no(new Error('OBS does not answer'));
      socket.onmessage = (m) => {
        const { op, d } = JSON.parse(m.data);
        if (op === 0) socket.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, eventSubscriptions: 0 } }));
        if (op === 2) socket.send(JSON.stringify({ op: 6, d: { requestType: type, requestId: '1', requestData: data } }));
        if (op === 7) ok(d.requestStatus.result ? (d.responseData ?? {}) : { failed: d.requestStatus });
      };
    });
  } finally { socket.close(); }
}
async function until(what, ask) {
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    const got = await ask().catch(() => null);
    if (got && !got.failed) return got;
  }
  throw new Error(`${what} did not start`);
}
let obs;
let works = false;
const start = async () => {
  obs = spawn(program, ['--multi', '--disable-updater', '--disable-shutdown-check', '--disable-missing-files-check', ...args], { cwd: path.dirname(program), stdio: 'ignore' });
  const v = await until('OBS', () => call('GetVersion'));
  await sleep(4000);
  return v;
};
const picture = async (name) => {
  const shot = await call('GetSourceScreenshot', { sourceName: 'A', imageFormat: 'png', imageWidth: 64, imageHeight: 36 });
  const png = Buffer.from((shot.imageData ?? '').split(',')[1] ?? '', 'base64');
  fs.writeFileSync(`${name}.png`, png);
  return `${png.length} bytes`;
};
const token = randomUUID();
const bridge = spawn(process.execPath, [fileURLToPath(new URL('../../dist/index.js', import.meta.url)), 'bridge', '--no-open', '--port', '48321', '--token', token, '--obs-config', config], { stdio: ['ignore', 'inherit', 'inherit'] });
const act = async (action) => (await fetch('http://127.0.0.1:48321/act', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ target: { adapter: 'obs' }, action: { slot: { adapter: 'obs', scene: 'A', source: 'NoaCG proof' }, ...action } }) })).json();
try {
  const v = await start();
  console.log(`OBS ${v.obsVersion} on ${v.platform} ${v.platformDescription}`);
  console.log('before', await picture('before'), 'sources', JSON.stringify((await call('GetInputList')).inputs));
  if (process.env.DIRECT) console.log('CreateInput', JSON.stringify(await call('CreateInput', { sceneName: 'A', inputName: 'NoaCG proof', inputKind: 'browser_source', inputSettings: { url: 'http://127.0.0.1:48322/page', width: 960, height: 540 }, sceneItemEnabled: true })));
  else console.log('take', JSON.stringify(await act({ verb: 'take', item: { kind: 'url', name: 'http://127.0.0.1:48322/page' } })));
  for (const s of [3, 5, 12]) { await sleep(s * 1000); console.log(`+${s} s: asked ${asked}, ran ${ran}, picture ${await picture(`fresh-${s}`)}`); }
  works = ran > 0;
  const stopped = new Promise((r) => obs.once('exit', r));
  // Asked to end, so the scenes are saved.
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(obs.pid)]); else obs.kill('SIGINT');
  await Promise.race([stopped, sleep(15000)]);
  if (obs.exitCode === null) { console.log('OBS did not end by itself'); obs.kill('SIGKILL'); }
  await sleep(2000);
  asked = ran = 0;
  await start();
  await sleep(6000);
  console.log(`after a restart: sources ${JSON.stringify(((await call('GetInputList')).inputs ?? []).map((i) => i.inputName))}, asked ${asked}, ran ${ran}, picture ${await picture('restarted')}`);
  console.log(works ? 'RESULT: the first browser source works' : 'RESULT: the first browser source stays empty');
} finally {
  obs?.kill('SIGKILL');
  bridge.kill();
  pages.close();
}
process.exit(works ? 0 : 1);
