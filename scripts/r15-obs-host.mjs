import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import JSZip from 'jszip';

const packages = process.env.R15_PACKAGES;
const out = process.env.HOST_OUT;
const pin = process.env.R15_PIN;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = JSON.parse(readFileSync(join(packages, 'receipt.json'), 'utf8'));
const bytes = readFileSync(join(packages, 'html-overlay.zip'));
assert.equal(manifest.pin, pin);
assert.equal(sha(bytes), manifest.packages.find(pkg => pkg.name === 'html-overlay').sha256);
const step = JSON.parse(readFileSync('docs/work-specs/editor-r1-5/e6c/operator-data.json', 'utf8'));
const zip = await JSZip.loadAsync(bytes);
const files = new Map(await Promise.all(Object.values(zip.files).filter(file => !file.dir).map(async file =>
  [file.name, await file.async('nodebuffer')])));
const entry = [...files.keys()].find(path => path.endsWith('.html') && !/controlpanel/i.test(path));
assert.ok(entry);
const receipt = { pin, checksum: sha(bytes), host: null, controls: [], missing: [], states: {}, frames: {} };
const commands = [];
let last;
const wrapper = '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}iframe{display:block;width:1920px;height:1080px;border:0}</style><iframe src="/pkg/'
  + encodeURI(entry) + '"></iframe><script>' + String(function bootstrap() {
    const frame = document.querySelector('iframe');
    let after = 0;
    const problems = [];
    async function loop() {
      try {
        const win = frame.contentWindow;
        const doc = win.document;
        if (typeof win.play !== 'function') return;
        for (const command of await (await fetch('/commands?after=' + after)).json()) {
          after = command.number;
          if (command.delay) await new Promise(resolve => setTimeout(resolve, command.delay));
          if (command.method === 'update') win.update(JSON.stringify(command.data));
          else win[command.method]();
        }
        const field = doc.querySelector('#f0'), card = doc.querySelector('.info-card'), box = doc.querySelector('.info-card-box');
        if (!field || !box || !card) return;
        const child = doc.querySelector('#f1');
        const style = win.getComputedStyle(field), childBox = child.getBoundingClientRect();
        const observation = { after, text: field.textContent, step: child.textContent,
          stepPainted: childBox.width > 0 && childBox.height > 0 && win.getComputedStyle(child).opacity !== '0',
          opacity: Number(win.getComputedStyle(card).opacity), mask: win.getComputedStyle(box).clipPath,
          width: field.getBoundingClientRect().width, room: field.parentElement.getBoundingClientRect().width,
          font: style.fontFamily, logo: doc.querySelector('#f5')?.naturalWidth, fonts: doc.fonts.status, ua: win.navigator.userAgent, problems };
        await fetch('/state', { method: 'POST', body: JSON.stringify(observation) });
      } catch (error) { problems.push(String(error)); }
      finally { setTimeout(loop, 44); }
    }
    loop();
  }) + '; bootstrap();</script>';
const listener = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1:8777');
  if (url.pathname === '/') { res.setHeader('content-type', 'text/html'); return res.end(wrapper); }
  if (url.pathname === '/commands') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify(commands.filter(command => command.number > Number(url.searchParams.get('after'))))); }
  if (url.pathname === '/state' && req.method === 'POST') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    last = JSON.parse(Buffer.concat(chunks).toString());
    return res.end();
  }
  if (url.pathname.endsWith('/relay/ping') || url.pathname === '/favicon.ico') { res.statusCode = 204; return res.end(); }
  const key = decodeURIComponent(url.pathname.replace(/^\/pkg\//, ''));
  const file = files.get(key);
  if (!file) { receipt.missing.push(url.pathname); res.statusCode = 404; return res.end(); }
  res.setHeader('content-type', key.endsWith('.html') ? 'text/html' : 'application/octet-stream');
  return res.end(file);
});
await new Promise(resolve => listener.listen(8777, '127.0.0.1', resolve));

async function until(label, action, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await action();
    if (value) return value;
    await sleep(120);
  }
  throw Error('Timed out: ' + label + ' ' + JSON.stringify(last));
}

let socket;
try {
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
    inputSettings: { url: 'http://127.0.0.1:8777/', width: 1920, height: 1080, shutdown: false, fps: 25 }, sceneItemEnabled: true });
  const control = (method, data, delay) => {
    const number = commands.length + 1;
    const entry = { number, method, data, delay };
    commands.push(entry); receipt.controls.push(entry);
    return number;
  };
  const decimal = (state) => state?.opacity === 1 && state.mask === 'inset(0px 0% 0px 0px)';
  const wait = (name, number, condition) => until(name, () => last?.after >= number && condition(last) && structuredClone(last));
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
  await wait('OBS CEF loaded', 0, decimal);
  await wait('initial Out', control('stop'), state => state.opacity === 0);
  const light = await frame('obs-light-underlay');
  receipt.states.held = await wait('updated take', (control('update', step), control('play')), state => decimal(state) && state.text === step.f0 && state.fonts === 'loaded' && state.logo === 32);
  assert.match(receipt.states.held.font, /Oswald/);
  assert.ok(receipt.states.held.width <= receipt.states.held.room);
  const lightIn = await compare('obs-light-in', light, true);
  receipt.states.next = await wait('next', control('next'), state => state.step === step.f1 && state.stepPainted);
  await compare('obs-next', { path: join(out, 'obs-light-in.png'), sha256: lightIn.sha256 }, true);
  await wait('Out', control('stop'), state => state.opacity === 0);
  await compare('obs-light-out', light, false);
  await request('SetInputSettings', { inputName: 'Underlay', inputSettings: { color: 4282662975 }, overlay: true });
  const dark = await until('dark underlay', async () => {
    const image = await frame('obs-dark-underlay');
    return diff(light, image) > 1800000 ? image : null;
  });
  await wait('entry interrupted with Out', (control('play'), control('stop', undefined, 80)), state => state.opacity === 0);
  await compare('obs-interrupted-entry', dark, false);
  await wait('replay', control('play'), decimal);
  await wait('Out interrupted with replay', (control('stop'), control('play', undefined, 80)), decimal);
  await compare('obs-dark-replay', dark, true);
  await wait('final Out', control('stop'), state => state.opacity === 0);
  await compare('obs-final-out', dark, false);
  assert.deepEqual(last.problems, []);
  assert.deepEqual(receipt.missing, []);
  receipt.result = 'passed';
} catch (error) {
  receipt.failure = String(error);
  receipt.last = last;
  throw error;
} finally {
  writeFileSync(join(out, 'obs-receipt.json'), JSON.stringify(receipt, null, 2));
  socket?.close();
  listener.closeAllConnections();
  listener.close();
}
