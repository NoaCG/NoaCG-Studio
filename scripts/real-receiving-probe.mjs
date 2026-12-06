import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import JSZip from 'jszip';

const mode = process.argv[2];
const out = process.env.RECEIVING_OUTPUT;
const artifact = process.env.WALKTHROUGH_ARTIFACT;
const kit = 'docs/work-specs/editor-r1-5/e6c';
const hosted = 'hosted_svg_rehearsal_1366';
const stepped = 'e6c_receiving_fit';
const long = JSON.parse(readFileSync(join(kit, 'operator-data.json'), 'utf8'));
const transcript = [];
const evidence = { mode, at: new Date().toISOString(), packages: [], frames: [], errors: [], transcript };
assert.ok(out && artifact);
assert.ok(mode === 'casparcg' || mode === 'ograf');
mkdirSync(out, { recursive: true });

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const hostedDir = readdirSync(artifact).find(name => name.endsWith('1366x768'));
const hostedPath = join(artifact, hostedDir, hosted + '_' + mode + '.zip');
const hostedReceipt = JSON.parse(readFileSync(join(artifact, hostedDir, 'receipt.json'), 'utf8'));
const kitManifest = JSON.parse(readFileSync(join(kit, 'receiving-manifest.json'), 'utf8'));
const target = mode === 'casparcg' ? 'CasparCG export' : 'OGraf (EBU) export';
const entries = [
  { title: 'hosted-svg', name: hosted, path: hostedPath, f0: 'Mira Chen', update: 'Mira Chen Off Air',
    pin: hostedReceipt.initialVersion.commit, expectedHash: hostedReceipt.outputs.find(item => item.target === target).sha256 },
  { title: 'stepped-fit', name: stepped, path: join(kit, mode + '.zip'), f0: 'Harbour bulletin', update: long.f0,
    pin: kitManifest.sourcePublicationCommit, expectedHash: kitManifest.packages.find(item => item.target === mode).sha256 },
];
for (const item of entries) {
  item.bytes = readFileSync(item.path);
  assert.equal(sha256(item.bytes), item.expectedHash, item.title + ' checksum');
  evidence.packages.push({ label: item.title, source: item.pin, sha256: item.expectedHash });
}

async function until(label, attempt, limit = 14_000) {
  const end = Date.now() + limit;
  let previous;
  while (Date.now() < end) {
    try { const reply = await attempt(); if (reply) return reply; }
    catch (error) { previous = error; }
    await sleep(140);
  }
  throw new Error(label + (previous ? ': ' + previous.message : ' timed out'));
}

function readGraphic(root) {
  const read = key => {
    const node = root.querySelector('#' + key);
    if (!node) return null;
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    let opacity = 1;
    let visible = true;
    for (let element = node; element; element = element.parentElement) {
      const current = getComputedStyle(element);
      opacity *= Number(current.opacity);
      if (current.display === 'none' || current.visibility === 'hidden') visible = false;
    }
    const range = document.createRange();
    range.selectNodeContents(node);
    const textBox = range.getBoundingClientRect();
    const textWidth = textBox.width;
    const painted = textBox.width && textBox.height ? textBox : rect;
    const [fullWidth, fullHeight] = [painted.width, painted.height];
    let left = Math.max(0, painted.left), top = Math.max(0, painted.top);
    let right = Math.min(innerWidth, painted.right), bottom = Math.min(innerHeight, painted.bottom);
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const current = getComputedStyle(parent);
      const bounds = parent.getBoundingClientRect();
      if (current.overflowX !== 'visible') { left = Math.max(left, bounds.left); right = Math.min(right, bounds.right); }
      if (current.overflowY !== 'visible') { top = Math.max(top, bounds.top); bottom = Math.min(bottom, bounds.bottom); }
    }
    const visibleFraction = fullWidth && fullHeight
      ? Math.max(0, right - left) * Math.max(0, bottom - top) / (fullWidth * fullHeight) : 0;
    return { text: node.textContent, opacity: visible ? opacity : 0, width: rect.width, visibleFraction,
      fitSlotWidth: node.closest('.e6c-fit-slot')?.getBoundingClientRect().width ?? null,
      height: rect.height, textWidth, x: rect.x, y: rect.y, font: style.fontFamily, fontSize: style.fontSize,
      fontAvailable: document.fonts.check(style.fontSize + ' ' + style.fontFamily), imageWidth: node.naturalWidth ?? null };
  };
  return { fields: Object.fromEntries(['f0', 'f1', 'f2', 'f5'].map(key => [key, read(key)])),
    fonts: document.fonts.status, viewport: [innerWidth, innerHeight], ua: navigator.userAgent };
}
const script = '(' + readGraphic.toString() + ')';
const matchesText = (observed, expected) => observed?.trim().toLowerCase() === expected.trim().toLowerCase();
const displayed = field => field && field.opacity >= 0.99 && field.visibleFraction > 0.8;
const off = field => !field || field.opacity <= 0.01 || field.visibleFraction <= 0.01;
const interrupted = field => {
  const coverage = (field?.opacity ?? 0) * (field?.visibleFraction ?? 0);
  return coverage > 0.03 && coverage < 0.96;
};
async function settledReveal(label, read, expected) {
  let previous, stillSince = 0, last;
  try {
    return await until(label, async () => {
      const state = await read();
      const f1 = state?.fields.f1;
      last = f1;
      if (!displayed(f1) || !matchesText(f1.text, expected)) {
        previous = undefined;
        return null;
      }
      const signature = JSON.stringify([f1.x, f1.y, f1.opacity, f1.visibleFraction]);
      if (signature !== previous) {
        previous = signature;
        stillSince = Date.now();
        return null;
      }
      return Date.now() - stillSince >= 270 && state;
    });
  } catch (error) {
    throw new Error(error.message + ' Last measured field: ' + JSON.stringify(last));
  }
}
const checkRecord = (record, expected) => displayed(record?.fields.f0) && matchesText(record.fields.f0.text, expected);

async function caspar() {
  const work = process.env.CASPAR_WORK;
  const amcp = async (command, wait = 4_000) => {
    const reply = await new Promise((resolve, reject) => {
      const socket = connect({ host: '127.0.0.1', port: 5250 }, () => socket.write(command + '\r\n'));
      let buffer = '';
      socket.setTimeout(wait);
      socket.on('error', reject);
      socket.on('timeout', () => socket.destroy(new Error('AMCP timed out: ' + command)));
      socket.on('data', chunk => {
        buffer += chunk.toString('utf8');
        const multiline = /^[0-9]{3}/.test(buffer) && buffer.startsWith('201');
        if (buffer.split('\r\n').length >= (multiline ? 3 : 2)) {
          socket.destroy();
          resolve(buffer.trim());
        }
      });
    });
    transcript.push({ command, reply });
    console.log(command, reply.split('\n')[0]);
    assert.match(reply, /^2\d\d /, command);
    return reply;
  };
  evidence.amcpVersion = await until('CasparCG AMCP startup', () => amcp('VERSION'), 35_000);
  const remote = 'http://127.0.0.1:8083';
  const inspect = async name => {
    const response = await fetch(remote + '/json/list', { signal: AbortSignal.timeout(2_500) });
    assert.ok(response.ok);
    const target = (await response.json()).find(item => item.type === 'page' && String(item.url).includes(name) && item.webSocketDebuggerUrl);
    if (!target) return null;
    return await new Promise((resolve, reject) => {
      const ws = new WebSocket(target.webSocketDebuggerUrl);
      const timer = setTimeout(() => { ws.close(); reject(new Error('CasparCG CEF evaluation timed out')); }, 3_000);
      ws.addEventListener('open', () => ws.send(JSON.stringify({
        id: 1, method: 'Runtime.evaluate', params: { expression: script + '(document)', returnByValue: true },
      })));
      ws.addEventListener('message', event => {
        const payload = JSON.parse(event.data);
        if (payload.id !== 1) return;
        clearTimeout(timer);
        ws.close();
        if (payload.error || payload.result?.exceptionDetails) reject(new Error('CEF evaluation rejected'));
        else resolve(payload.result?.result?.value);
      });
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CEF inspection connection failed')); });
    });
  };
  const analyse = [
    'import json, sys',
    'from PIL import Image, ImageChops',
    'with Image.open(sys.argv[1]) as png:',
    '    image = png.convert("RGB")',
    '    corner = image.getpixel((0, 0))',
    '    diff = ImageChops.difference(image, Image.new("RGB", image.size, corner))',
    '    print(json.dumps({"size": image.size, "corner": corner, "graphicBounds": diff.getbbox()}))',
  ].join('\n');
  const frame = async (name, data) => {
    const expectedBackground = name.endsWith('-in') ? '32,48,64' : '229,229,229';
    const clear = name.endsWith('-out');
    let attempts = 0, previous;
    const captured = await until('stable CasparCG mixer frame ' + name, async () => {
      const file = name + '-sample-' + ++attempts;
      const png = join(work, 'media', file + '.png');
      await amcp('PRINT 1 ' + file);
      const bytes = await until('CasparCG wrote ' + file, () => {
        if (statSync(png).size < 100) return null;
        const raw = readFileSync(png);
        return raw.includes(Buffer.from('IEND')) ? raw : null;
      }, 3_000);
      const pixels = JSON.parse(execFileSync('/usr/bin/python3', ['-c', analyse, png], { encoding: 'utf8' }));
      assert.deepEqual(pixels.size, [1920, 1080]);
      const correct = pixels.corner.join(',') === expectedBackground && (pixels.graphicBounds === null) === clear;
      if (!correct) { previous = undefined; return null; }
      const digest = sha256(bytes);
      if (digest === previous) return { bytes, digest, pixels };
      previous = digest;
      return null;
    });
    writeFileSync(join(out, name + '.png'), captured.bytes);
    evidence.frames.push({ name, sha256: captured.digest, pixels: captured.pixels, samples: attempts, data });
  };
  const data = payload => JSON.stringify(JSON.stringify(payload));
  for (const item of entries) {
    const zip = await JSZip.loadAsync(item.bytes);
    const html = Object.values(zip.files).find(file => !file.dir && basename(file.name) === item.name + '.html');
    assert.ok(html, item.name + ' CasparCG HTML');
    writeFileSync(join(work, 'template', item.name + '.html'), await html.async('nodebuffer'));
    const add = payload => amcp('CG 1-10 ADD 1 "' + item.name + '" 1 ' + data(payload));
    const readOn = expected => until(item.title + ' painted name ' + expected, async () => {
      const rendered = await inspect(item.name);
      return checkRecord(rendered, expected) && rendered;
    });
    const readOff = () => until(item.title + ' went off', async () => {
      const rendered = await inspect(item.name);
      return off(rendered?.fields.f0) && (rendered ?? true);
    });
    await amcp('PLAY 1-1 #203040');
    await add({ f0: item.f0 });
    const appeared = await readOn(item.f0);
    assert.deepEqual(appeared.viewport, [1920, 1080]);
    await frame(item.title + '-in', appeared);
    const update = item.title === 'stepped-fit' ? long : { f0: item.update };
    await amcp('CG 1-10 UPDATE 1 ' + data(update));
    const updated = await readOn(item.update);
    if (item.title === 'stepped-fit') {
      assert.ok(updated.fields.f0.fontAvailable);
      assert.ok(updated.fields.f0.textWidth <= updated.fields.f0.fitSlotWidth, JSON.stringify(updated.fields.f0));
      assert.ok(updated.fields.f5.imageWidth > 0);
      assert.ok(off(updated.fields.f1), 'update must not reveal the next step');
    }
    await amcp('PLAY 1-1 #E5E5E5');
    await frame(item.title + '-update-light', updated);
    if (item.title === 'stepped-fit') {
      await amcp('CG 1-10 NEXT 1');
      const next = await settledReveal('CasparCG painted a settled first reveal', () => inspect(item.name), long.f1);
      await frame(item.title + '-next', next);
    }
    await amcp('CG 1-10 STOP 1');
    await frame(item.title + '-out', await readOff());
    await amcp('CG 1-10 CLEAR');
    await add(update);
    const replay = await readOn(item.update);
    if (item.title === 'stepped-fit') assert.ok(off(replay.fields.f1), 'replay reset the revealed step');
    await frame(item.title + '-replay', replay);
    const moving = label => until(item.title + ' ' + label, async () => {
      const observed = await inspect(item.name);
      return interrupted(observed?.fields.f0) && observed;
    });
    await amcp('CG 1-10 STOP 1');
    const interruptedOut = await moving('mid-exit');
    await add(update);
    await frame(item.title + '-interrupt-out-with-take', { interruptedOut, settled: await readOn(item.update) });
    await amcp('CG 1-10 CLEAR');
    await add(update);
    const interruptedIn = await moving('mid-entry');
    await amcp('CG 1-10 STOP 1');
    await frame(item.title + '-interrupt-take-with-out', { interruptedIn, settled: await readOff() });
    await amcp('CG 1-10 CLEAR');
  }
  await amcp('CLEAR 1');
}

async function ograf() {
  const base = 'http://127.0.0.1:8080';
  const apiRoot = '/api/ograf/v1';
  async function api(method, path, body) {
    const response = await fetch(base + path, { method, signal: AbortSignal.timeout(9_000),
      body: body instanceof FormData ? body : body && JSON.stringify(body),
      headers: body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : undefined,
    });
    const raw = await response.text();
    let parsed;
    try { parsed = JSON.parse(raw); } catch { parsed = raw.slice(0, 400); }
    transcript.push({ method, path, http: response.status, reply: parsed });
    console.log(method, path, response.status, typeof parsed === 'object' ? parsed?.statusCode ?? '' : '');
    assert.ok(response.ok, path + ' answered ' + response.status + ' ' + raw.slice(0, 350));
    if (typeof parsed?.statusCode === 'number') assert.equal(parsed.statusCode, 200, path);
    return parsed;
  }
  await until('SuperFlyTV OGraf API startup', () => api('GET', apiRoot + '/graphics'), 40_000);
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', error => evidence.errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) evidence.errors.push(response.status() + ' ' + response.url());
  });
  try {
    await page.goto(base + '/renderer/default/');
    await page.bringToFront();
    const renderer = await until('external OGraf renderer registration', async () =>
      (await api('GET', apiRoot + '/renderers')).renderers?.[0]);
    const rendererPath = apiRoot + '/renderers/' + encodeURIComponent(renderer.id);
    const reply = await api('GET', rendererPath);
    const renderTarget = reply.renderer?.renderTargetSchema?.default ?? { layerId: '1' };
    const path = rendererPath + '/target/graphicInstance';
    evidence.renderer = { id: renderer.id, target: renderTarget, browser: browser.version() };
    const background = color => page.evaluate(color => { document.documentElement.style.backgroundColor = color; }, color);
    const clear = () => api('PUT', path + '/clear', { filters: [{ renderTarget }] });
    for (const item of entries) {
      const form = new FormData();
      form.set('graphic', new Blob([item.bytes], { type: 'application/zip' }), basename(item.path));
      const uploaded = await api('POST', '/api/serverApi/internal/graphics/graphic', form);
      const graphicId = uploaded.graphics?.[0]?.id;
      assert.ok(graphicId, 'the real OGraf server returned the uploaded manifest id');
      const { graphic } = await api('GET', apiRoot + '/graphics/' + encodeURIComponent(graphicId));
      assert.ok(graphic.supportsRealTime);
      assert.equal(graphic.stepCount, item.title === 'stepped-fit' ? 5 : 1);
      const read = () => page.evaluate(({ script, graphicId }) => {
        const host = [...document.querySelectorAll('[data-noacg-graphic]')].find(node => node.getAttribute('data-noacg-graphic') === graphicId);
        return host?.shadowRoot ? eval(script)(host.shadowRoot) : null;
      }, { script, graphicId });
      const step = async (name, state) => {
        const file = item.title + '-' + name;
        const bytes = await page.screenshot({ path: join(out, file + '.png') });
        evidence.frames.push({ name: file, sha256: sha256(bytes), data: state });
      };
      const loaded = await api('POST', path + '/load', { renderTarget, graphicId, params: { data: { f0: item.f0 } } });
      assert.ok(loaded.graphicInstanceId, 'renderer instance id');
      const call = (action, params = {}) => api('POST', path + '/' + action, { renderTarget, graphicInstanceId: loaded.graphicInstanceId, params });
      const readOn = expected => until(item.title + ' rendered ' + expected, async () => {
        const state = await read();
        return checkRecord(state, expected) && state;
      });
      const readOff = () => until(item.title + ' rendered Out', async () => {
        const state = await read();
        return off(state?.fields.f0) && (state ?? true);
      });
      await background('#203040');
      await call('playAction', { goto: 0 });
      await step('in', await readOn(item.f0));
      await call('updateAction', { data: item.title === 'stepped-fit' ? long : { f0: item.update } });
      const updated = await readOn(item.update);
      if (item.title === 'stepped-fit') {
        assert.ok(updated.fields.f0.fontAvailable);
      assert.ok(updated.fields.f0.textWidth <= updated.fields.f0.fitSlotWidth, JSON.stringify(updated.fields.f0));
        assert.ok(updated.fields.f5.imageWidth > 0);
        assert.ok(off(updated.fields.f1));
      }
      await background('#e5e5e5');
      await step('update-light', updated);
      if (item.title === 'stepped-fit') {
        const next = await call('playAction', { delta: 1 });
        assert.equal(next.currentStep, 1);
        await step('next', await settledReveal('external OGraf renderer painted a settled first reveal', read, long.f1));
      }
      await call('stopAction');
      await step('out', await readOff());
      await call('playAction', { goto: 0 });
      const replay = await readOn(item.update);
      if (item.title === 'stepped-fit') assert.ok(off(replay.fields.f1));
      await step('replay', replay);
      const moving = label => until(item.title + ' ' + label, async () => {
        const observed = await read();
        return interrupted(observed?.fields.f0) && observed;
      });
      await call('stopAction');
      const interruptedOut = await moving('mid-exit');
      await call('playAction', { goto: 0 });
      await step('interrupt-out-with-take', { interruptedOut, settled: await readOn(item.update) });
      await call('stopAction');
      await readOff();
      await call('playAction', { goto: 0 });
      const interruptedIn = await moving('mid-entry');
      await call('stopAction');
      await step('interrupt-take-with-out', { interruptedIn, settled: await readOff() });
      await clear();
      await until('external OGraf renderer disposed the instance', async () => !(await read()));
    }
    assert.deepEqual(evidence.errors, []);
  } finally { await browser.close(); }
}

try {
  await (mode === 'casparcg' ? caspar() : ograf());
  evidence.result = 'passed';
} catch (error) {
  evidence.result = 'failed';
  evidence.failure = error.stack ?? String(error);
  throw error;
} finally {
  writeFileSync(join(out, 'receiving.json'), JSON.stringify(evidence, null, 2));
}
