import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync, openSync, closeSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';
import JSZip from 'jszip';
const { R15_PACKAGES: packages, HOST_OUT: out, R15_PIN: pin, RUNNER_TEMP: scratch } = process.env;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = JSON.parse(readFileSync(join(packages, 'receipt.json'), 'utf8'));
const bytes = readFileSync(join(packages, 'html-overlay.zip'));
assert.equal(manifest.pin, pin);
assert.equal(sha(bytes), manifest.packages.find(pkg => pkg.name === 'html-overlay').sha256);
const step = JSON.parse(readFileSync('docs/work-specs/editor-r1-5/e6c/operator-data.json', 'utf8'));
const zip = await JSZip.loadAsync(bytes);
const script = Object.keys(zip.files).find(path => path.endsWith('/relay.py'));
assert.ok(script);
const baseDir = dirname(script) + '/';
const overlay = Object.keys(zip.files).find(path => path.startsWith(baseDir) && path.endsWith('.html') && !/controlpanel/i.test(path));
assert.ok(overlay);
const deployed = join(scratch, 'r15-overlay-exact');
for (const file of Object.values(zip.files).filter(file => !file.dir)) {
  assert.ok(file.name.startsWith(baseDir) && !file.name.split('/').includes('..'));
  const dest = join(deployed, file.name.slice(baseDir.length));
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, await file.async('nodebuffer'));
}
const address = 'http://localhost:8787';
const receipt = { pin, checksum: sha(bytes), relaySha256: sha(readFileSync(join(deployed, 'relay.py'))), host: null, controls: [], frames: {}, errors: [] };
let relay, browser, socket;
async function until(label, action, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await action();
    if (value) return value;
    await sleep(120);
  }
  throw Error('Timed out: ' + label);
}
try {
  const fd = openSync(join(out, 'relay.log'), 'w');
  try {
    relay = spawn('python3', ['-u', 'relay.py', '8787'], {
      cwd:deployed, env:{...process.env,BROWSER:'/bin/true'}, stdio:['ignore',fd,fd],
    });
  } finally { closeSync(fd); }
  const health = async () => await (await fetch(address + '/relay/ping')).json();
  await until('actual exported Python relay listening', () => health().then(r => r.ok && r.v === 1).catch(() => false));
  browser = await chromium.launch();
  const ui = await browser.newPage({ viewport:{width:1366,height:768} });
  ui.on('pageerror', error => receipt.errors.push(error.message));
  await ui.goto(address + '/controlpanel.html');
  const controls = {
    in: ui.getByRole('button',{name:'▶ Play', exact:true}),
    next: ui.getByRole('button',{name:'» Next', exact:true}),
    out: ui.getByRole('button',{name:'■ Stop', exact:true}),
    update: ui.getByRole('button',{name:'✎ Update', exact:true}),
  };
  await expect(controls.in).toBeVisible();
  const command = async verb => {
    const from = (await health()).head;
    const rs = ui.waitForResponse(r => r.url().endsWith('/relay/send') && r.request().method() === 'POST' && r.ok());
    await controls[verb].click();
    await rs;
    const rows = await until('relay command ' + verb, async () => {
      const now = await (await fetch(address + '/relay/log?after=' + from)).json();
      return now.head > from ? now.rows : null;
    });
    receipt.controls.push({verb, rows});
  };
  const pending = new Map();
  let ready = false;
  socket = await until('OBS WebSocket', () => new Promise(resolve => {
    const ws = new WebSocket('ws://127.0.0.1:4455');
    ws.addEventListener('open', () => resolve(ws), { once: true });
    ws.addEventListener('error', () => resolve(null), { once: true });
    ws.addEventListener('message', ({ data }) => {
      const { op, d } = JSON.parse(data);
      if (op === 0) {
        const digest = value => createHash('sha256').update(value).digest('base64');
        const authentication = d.authentication
          ? digest(digest(process.env.OBS_PASSWORD + d.authentication.salt) + d.authentication.challenge) : undefined;
        ws.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, authentication, eventSubscriptions: 0 } }));
      } else if (op === 2) ready = true;
      else if (op === 7) pending.get(d.requestId)?.(d);
    });
  }), 30000);
  await until('OBS identification', () => ready);
  const request = async (requestType, requestData = {}) => {
    const requestId = randomUUID();
    let alarm;
    const d = await new Promise((resolve, reject) => {
      pending.set(requestId, resolve);
      alarm = setTimeout(() => reject(Error('OBS request timed out: ' + requestType)), 10000);
      socket.send(JSON.stringify({ op: 6, d: { requestType, requestData, requestId } }));
    }).finally(() => { pending.delete(requestId); clearTimeout(alarm); });
    assert.ok(d.requestStatus.result, requestType + ': ' + JSON.stringify(d.requestStatus));
    return d.responseData ?? {};
  };
  receipt.host = await request('GetVersion');
  await request('SetVideoSettings', { fpsNumerator: 25, fpsDenominator: 1, baseWidth: 1920, baseHeight: 1080, outputWidth: 1920, outputHeight: 1080 });
  const sceneName = 'R1.5 off-air browser output';
  await request('CreateScene', { sceneName });
  await request('SetCurrentProgramScene', { sceneName });
  await request('CreateInput', { sceneName, inputName: 'Underlay', inputKind: 'color_source_v3',
    inputSettings: { color: 4293717228, width: 1920, height: 1080 }, sceneItemEnabled: true });
  await request('CreateInput', { sceneName, inputName: 'Candidate browser source', inputKind: 'browser_source',
    inputSettings: { url: address + '/' + encodeURI(overlay.slice(baseDir.length)), width: 1920, height: 1080, shutdown: false, fps: 25 }, sceneItemEnabled: true });
  const frame = async name => {
    const { imageData } = await request('GetSourceScreenshot', { sourceName: sceneName, imageFormat: 'png', imageWidth: 1920, imageHeight: 1080 });
    const data = Buffer.from(imageData.split(',')[1], 'base64');
    const path = join(out, name + '.png');
    writeFileSync(path, data);
    return { path, sha256: sha(data) };
  };
  const diff = (reference, sample) => Number(execFileSync('python3', ['-c',
    'from PIL import Image,ImageChops; import sys; a,b=[Image.open(p).convert("RGB") for p in sys.argv[1:]]; assert a.size==b.size==(1920,1080); print(sum(1 for c in ImageChops.difference(a,b).getdata() if max(c)>3))',
    reference.path, sample.path], { encoding: 'utf8' }).trim());
  const compare = (name, base, visible) => until(name, async () => {
    const image = await frame(name);
    const changed = diff(base, image);
    if (visible ? changed > 800 : changed < 40) return receipt.frames[name] = { changed, sha256: image.sha256 };
    return null;
  });
await until('Browser Source loaded', async () => {
    const log = readFileSync(join(out, 'relay.log'), 'utf8');
    return log.includes('GET /' + overlay.slice(baseDir.length) + ' ') && log.includes('GET /relay/log?after=');
  });
  await command('out'); await sleep(1100);
  const baseline = await frame('relay-light-underlay');
  await command('in'); await compare('relay-in', baseline, true);
  await sleep(900);
  await frame('relay-before-update');
  await ui.locator('.field[data-key="f0"] input').fill(step.f0);
  await ui.locator('.field[data-key="f1"] input').fill(step.f1);
  await command('update'); await compare('relay-update', {path:join(out,'relay-before-update.png')}, true);
  await sleep(200);
  await frame('relay-before-next');
  await command('next'); await compare('relay-next', {path:join(out,'relay-before-next.png')}, true);
  await command('out'); await compare('relay-out', baseline, false);
  await request('SetInputSettings', { inputName:'Underlay', inputSettings:{color:4282662975},overlay:true });
  const dark = await until('dark underlay', async () => {
    const image = await frame('relay-dark-underlay');
    return diff(baseline,image) > 1800000 ? image : null;
  });
  await command('in'); await compare('relay-replay', dark, true);
  await command('out'); await compare('relay-final-out', dark, false);
  assert.deepEqual(receipt.errors, []);
  receipt.result = 'passed';
} catch (error) {
  receipt.failure = String(error);
  throw error;
} finally {
  writeFileSync(join(out,'obs-relay-receipt.json'),JSON.stringify(receipt,null,2));
  socket?.close();
  await browser?.close();
  relay?.kill();
}