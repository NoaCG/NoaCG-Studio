// `noacg preview` (docs/work-specs/graphic-creator-in-claude-code/spec.md, AC-1, AC-2, AC-5).
//
// Two tiers in one file. The first needs nothing: the server, its refusals, the folder watcher
// and the command, against a small hand-written package in a temp folder. The second needs a
// Chromium and no bridge: it opens the page the way a person does and presses the panel. It
// skips with a message when no browser is found, rather than passing.
//
// The package here is written by hand, with a panel that speaks the generated panel's protocol
// (hello, update, play, stop, and the replay after `graphic-online`). The real generated panel
// against a real scaffold is walked in smoke.test.mjs, which needs a bridge.
//
// Run `npm run build` first - these import the built `dist/`.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, promisify } from 'node:util';
import { after, test } from 'node:test';

import { closeBrowser, launchBrowser } from '../dist/browser.js';
import { editedSinceCheck, findRunningPreview, previewPagesOpen, previewStatus, readPreviewPackage, startPreview } from '../dist/preview/server.js';
import { withFrameClient } from '../dist/preview/frame.js';
import { isMotionParts, motionName, motionText, offered, pickMotion, putMotionText, readMotion } from '../dist/preview/motion.js';
import { controlFor, controlOf, parseColor, plainName, readPlacement, readRootSelector, readRootVars, readSpeed, replaceable, writePlacement, writeRootVar, writeSpeed } from '../dist/preview/tune.js';
import { applyTune, readTune, undoTune } from '../dist/preview/tuning.js';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, '..', 'dist', 'index.js');

const GRAPHIC = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>Mini strap</title>
<link rel="stylesheet" href="css/template.css">
<script src="js/template.js"></script>
<meta name="noacg-project-format" content="width=1280;height=720;fps=25">
</head><body><div class="graphic"><span id="f0">Name</span></div></body></html>
`;
const CSS = `/* Style contract: change these variables to retint the whole graphic. */
:root {
  --accent: #f6a623;           /* the one accent color */
  --panel-bg: rgba(12, 60, 110, 0.94);  /* the panel behind the text */
  --font-heading: "Inter", Arial, sans-serif;  /* the graphic's typeface */
  --scale: 1;                  /* whole-graphic size multiplier */
  --gap: 12px;
}
html, body { margin: 0; width: 1280px; height: 720px; background: transparent; }
.graphic { position: absolute; left: 80px; bottom: 80px; opacity: 0; color: var(--accent); font: 48px sans-serif; }
body[data-state="on"] .graphic { opacity: 1; }
`;
const JS = `var NOACG_ANIM = {
  "version": 2,
  "root": ".graphic",
  "speed": 1,
  "steps": [{ "name": "Enter", "speed": 9 }]
};
function update(data) { var d = typeof data === 'string' ? JSON.parse(data) : data; if (d.f0 !== undefined) document.getElementById('f0').textContent = d.f0; }
function play() { document.body.setAttribute('data-state', 'on'); }
function stop() { document.body.setAttribute('data-state', 'off'); }
(function () {
  var ch = new BroadcastChannel('spx-control-mini');
  ch.onmessage = function (ev) {
    var m = ev.data || {};
    if (m.t === 'update') update(m.data || {});
    else if (m.t === 'play') play();
    else if (m.t === 'stop') stop();
  };
  window.addEventListener('DOMContentLoaded', function () { ch.postMessage({ t: 'graphic-online' }); });
})();
`;
const PANEL = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>Mini strap · control panel</title></head><body>
<label><input type="checkbox" id="live" checked> live</label><span class="staged-chip" style="display:none">staged</span>
<input id="name" value="Anna"><div class="actions"><button id="play">Play</button><button id="stop">Stop</button><button id="update" title="Push the values">Update</button><button id="next">Next</button></div>
<script>
var ch = new BroadcastChannel('spx-control-mini');
var onAir = false;
function data() { return { f0: document.getElementById('name').value }; }
document.getElementById('update').onclick = function () { ch.postMessage({ t: 'update', data: data() }); };
document.getElementById('play').onclick = function () { onAir = true; ch.postMessage({ t: 'update', data: data() }); ch.postMessage({ t: 'play' }); };
document.getElementById('stop').onclick = function () { onAir = false; ch.postMessage({ t: 'stop' }); };
ch.onmessage = function (ev) {
  if ((ev.data || {}).t !== 'graphic-online') return;
  ch.postMessage({ t: 'update', data: data() });
  if (onAir) ch.postMessage({ t: 'play' });
};
fetch('/relay/ping');
</script></body></html>
`;

const temps = [];
async function tempDir(prefix) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
  temps.push(dir);
  return dir;
}

/** A package as `scaffold` leaves it: sources, a manifest and a panel written together. */
async function writePackage() {
  const dir = path.join(await tempDir('noacg-preview-'), 'mini');
  await fs.mkdir(path.join(dir, 'css'), { recursive: true });
  await fs.mkdir(path.join(dir, 'js'), { recursive: true });
  await fs.mkdir(path.join(dir, 'shots'), { recursive: true });
  await fs.writeFile(path.join(dir, 'mini.html'), GRAPHIC);
  await fs.writeFile(path.join(dir, 'css', 'template.css'), CSS);
  await fs.writeFile(path.join(dir, 'js', 'template.js'), JS);
  await fs.writeFile(path.join(dir, 'controlpanel.html'), PANEL);
  await fs.writeFile(path.join(dir, 'mini.ograf.json'), '{"name":"Mini strap"}\n');
  await fs.writeFile(path.join(dir, '.secret'), 'not for serving\n');
  await fs.writeFile(path.join(dir, 'shots', '.noacg-frames'), 'frames\n');
  return dir;
}

const previews = [];
async function preview(dir, extra = {}) {
  const running = await startPreview({ dir, port: 0, stateDir: await tempDir('noacg-preview-state-'), ...extra });
  previews.push(running);
  return running;
}

after(async () => {
  await Promise.all(previews.map((p) => p.close()));
  await closeBrowser();
  await Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

/** A request exactly as written: `fetch` tidies `..` out of a path before it leaves. */
function raw(port, requestPath, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: requestPath, method, headers }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function listing(dir, base = dir) {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listing(full, base)));
    else out.push(path.relative(base, full));
  }
  return out.sort();
}

/** Ask again until it is true. A frame that is being replaced refuses a question; the next one answers. */
async function until(check, problem, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await check().catch(() => false)) return;
    if (Date.now() > end) throw new Error(problem);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** The next change the server announces, or null when none came in time. */
function nextChange(url, ms = 3000) {
  const controller = new AbortController();
  const ready = fetch(`${url}events`, { signal: controller.signal });
  const change = (async () => {
    const res = await ready;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      let text = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return null;
        text += decoder.decode(value, { stream: true });
        const line = /^data: (.+)$/m.exec(text);
        if (line) return JSON.parse(line[1]);
      }
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  })();
  return { listening: ready.then(() => undefined), change };
}

test('a package folder is read for its graphic, its name and its authored size', async () => {
  const dir = await writePackage();
  const pkg = await readPreviewPackage(dir);
  assert.equal(pkg.entry, 'mini.html');
  assert.equal(pkg.name, 'Mini strap');
  assert.deepEqual([pkg.width, pkg.height], [1280, 720]);

  // The name is what the title says, not how the HTML spells it.
  const html = await fs.readFile(path.join(dir, 'mini.html'), 'utf8');
  await fs.writeFile(path.join(dir, 'mini.html'), html.replace('<title>Mini strap</title>', '<title>Q&amp;A card</title>'));
  assert.equal((await readPreviewPackage(dir)).name, 'Q&A card');

  // A second page beside the graphic: the manifest still names which one is the graphic.
  await fs.writeFile(path.join(dir, 'notes.html'), '<p>notes</p>');
  assert.equal((await readPreviewPackage(dir)).entry, 'mini.html');
  await fs.rm(path.join(dir, 'mini.ograf.json'));
  await assert.rejects(readPreviewPackage(dir), /2 pages at its top/);
});

test('the title is read as the app reads it', async () => {
  const [cli, app] = await Promise.all(['../src/htmlText.ts', '../../src/model/htmlText.ts'].map((f) => fs.readFile(path.join(here, f), 'utf8')));
  assert.equal(cli, app, 'cli/src/htmlText.ts and src/model/htmlText.ts have drifted - copy one over the other');
});

test('a folder that is not a package is refused in words a person can act on', async () => {
  const empty = await tempDir('noacg-preview-empty-');
  await assert.rejects(readPreviewPackage(empty), /has no graphic in it/);
  await assert.rejects(readPreviewPackage(path.join(empty, 'missing.zip')), /not one\. A zip has to be unzipped first/);
});

test('the page frames the graphic and its panel from a second origin and loads nothing else', async () => {
  const running = await preview(await writePackage());
  const res = await fetch(running.url);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.notEqual(new URL(running.url).port, new URL(running.contentUrl).port);
  assert.ok(html.includes(`<iframe id="graphic" title="Graphic" sandbox="allow-scripts allow-same-origin" allow="unload; autoplay" src="${running.contentUrl}mini.html">`), 'the graphic frame');
  assert.ok(html.includes(`<iframe id="panel" title="Controls" sandbox="allow-scripts allow-same-origin" allow="unload; autoplay" src="${running.contentUrl}controlpanel.html">`), 'the panel frame');
  assert.match(html, /--w:1280; --h:720/);
  const policy = res.headers.get('content-security-policy');
  assert.match(policy, /default-src 'none'/);
  assert.ok(policy.includes(`frame-src ${running.contentUrl.replace(/\/$/, '')}`), policy);

  // A package that was never validated has no panel yet, and the page says how to get one.
  const bare = await writePackage();
  await fs.rm(path.join(bare, 'controlpanel.html'));
  const bareHtml = await (await fetch((await preview(bare)).url)).text();
  assert.match(bareHtml, /noacg validate/);
  assert.doesNotMatch(bareHtml, /id="panel"/);
});

test('package files are served read-only under a policy that keeps the graphic off the network', async () => {
  const dir = await writePackage();
  const running = await preview(dir);
  const before = await listing(dir);
  const css = await fetch(`${running.contentUrl}css/template.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /^text\/css/);
  assert.equal(await css.text(), CSS);
  const policy = css.headers.get('content-security-policy');
  assert.match(policy, /connect-src 'self'/);
  assert.ok(policy.includes(`frame-ancestors ${running.url.replace(/\/$/, '')}`), policy);
  assert.equal((await fetch(`${running.contentUrl}css/template.css`, { method: 'POST', body: 'x' })).status, 405);
  assert.equal((await fetch(`${running.contentUrl}css/template.css`, { method: 'PUT', body: 'x' })).status, 405);
  // The panel's relay question gets a quiet "no", never a 404 in the console.
  assert.deepEqual(await (await fetch(`${running.contentUrl}relay/ping`)).json(), { ok: false });
  // A browser fetching a service worker's script says so. One would outlive this run on this port.
  assert.equal((await fetch(`${running.contentUrl}js/template.js`, { headers: { 'service-worker': 'script' } })).status, 403);
  assert.deepEqual(await listing(dir), before, 'serving a package writes nothing into it');
});

// Counted where the system lists the open files of a program. Windows keeps an open file in its place.
test('a page that goes away in the middle leaves no file open', { skip: process.platform !== 'linux' }, async () => {
  const dir = await writePackage();
  const film = await fs.realpath(dir).then((real) => path.join(real, 'film.bin'));
  await fs.writeFile(film, Buffer.alloc(4_000_000));
  const running = await preview(dir);
  const held = async () => (await Promise.all((await fs.readdir('/proc/self/fd')).map((one) => fs.readlink(`/proc/self/fd/${one}`).catch(() => '')))).filter((one) => one === film).length;
  // Gone at any moment: before the answer, or while it comes.
  for (let i = 0; i < 60; i += 1) {
    await new Promise((resolve) => {
      const asked = http.get(`${running.contentUrl}film.bin`, { agent: false }, (answer) => { answer.on('error', () => {}); if (i % 2) asked.destroy(); });
      asked.on('error', () => {}).on('close', resolve).on('socket', (socket) => { if (i % 2 === 0) socket.once('connect', () => setTimeout(() => asked.destroy(), i % 5)); });
    });
  }
  for (const end = Date.now() + 5000; await held() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await held(), 0);
});

test('what must not be served is refused: paths that climb out, hidden files, symlinks', async (t) => {
  const dir = await writePackage();
  const outside = path.join(path.dirname(dir), 'outside.txt');
  await fs.writeFile(outside, 'outside the package\n');
  const running = await preview(dir);
  const port = running.record.contentPort;
  for (const climb of ['/../outside.txt', '/%2e%2e/outside.txt', '/css/../../outside.txt', '/css/..%2f..%2foutside.txt', '/..%5coutside.txt']) {
    const res = await raw(port, climb);
    assert.equal(res.status, 404, climb);
    assert.doesNotMatch(res.body, /outside the package/);
  }
  assert.equal((await raw(port, '/.secret')).status, 404);
  assert.equal((await raw(port, '/shots/.noacg-frames')).status, 404);
  assert.equal((await raw(port, '/css')).status, 404, 'a folder is not a file');
  try {
    await fs.symlink(outside, path.join(dir, 'link.txt'));
  } catch (e) {
    return t.diagnostic(`symlink refusal not exercised here: ${e.code} (Windows needs a privilege to make one)`);
  }
  assert.equal((await raw(port, '/link.txt')).status, 404);
});

test('a port the system holds back, for the page or for its graphic, gives way to a free one', async () => {
  // Windows answers EACCES for the ports it keeps for itself; Linux cannot be asked to, so say it here.
  const { listen } = net.Server.prototype;
  const wanted = 47310;
  for (const held of [wanted, wanted + 1]) {
    net.Server.prototype.listen = function (port, ...rest) {
      if (port !== held) return listen.call(this, port, ...rest);
      process.nextTick(() => this.emit('error', Object.assign(new Error(`listen EACCES: permission denied 127.0.0.1:${held}`), { code: 'EACCES' })));
      return this;
    };
    try {
      const running = await preview(await writePackage(), { port: wanted });
      assert.notEqual(running.record.port, held);
      assert.notEqual(running.record.contentPort, held);
      assert.equal((await fetch(running.url)).status, 200);
      assert.equal((await fetch(`${running.contentUrl}mini.html`)).status, 200);
    } finally {
      net.Server.prototype.listen = listen;
    }
  }
});

test('a foreign Host or Origin is refused on both ports, and stopping needs the token', async () => {
  const running = await preview(await writePackage());
  for (const port of [running.record.port, running.record.contentPort]) {
    assert.equal((await raw(port, '/', { host: 'evil.example' })).status, 403);
    assert.equal((await raw(port, '/', { host: `127.0.0.1:${port}`, origin: 'https://evil.example' })).status, 403);
  }
  // The graphic's own origin is a foreign origin to the page's port.
  assert.equal((await raw(running.record.port, '/hello', { host: `127.0.0.1:${running.record.port}`, origin: running.contentUrl.replace(/\/$/, '') })).status, 403);
  assert.equal((await fetch(`${running.url}stop`, { method: 'POST' })).status, 403);
  assert.equal((await fetch(`${running.url}stop`, { method: 'POST', headers: { 'x-noacg-preview-token': 'x'.repeat(48) } })).status, 403);
  assert.equal((await fetch(`${running.url}hello`)).status, 200, 'still serving after the refusals');
  // `localhost` is this machine too, but the frames answer to one address: the page moves there.
  const named = await raw(running.record.port, '/', { host: `localhost:${running.record.port}` });
  assert.deepEqual([named.status, named.headers.location], [302, running.url]);
});

test('an edit is announced once, as a graphic or a panel change, and frames written by validate are not', async () => {
  const dir = await writePackage();
  const running = await preview(dir);

  let wait = nextChange(running.url);
  await wait.listening;
  await fs.writeFile(path.join(dir, 'css', 'template.css'), `${CSS}\n.graphic { letter-spacing: 2px; }\n`);
  assert.deepEqual(await wait.change, { graphic: true, panel: false, edited: false, page: false, tuned: false });

  wait = nextChange(running.url);
  await wait.listening;
  await fs.writeFile(path.join(dir, 'controlpanel.html'), PANEL.replace('Mini strap', 'Mini strap 2'));
  assert.deepEqual(await wait.change, { graphic: false, panel: true, edited: false, page: false, tuned: false });

  wait = nextChange(running.url, 700);
  await wait.listening;
  await fs.writeFile(path.join(dir, 'shots', 'onair.png'), 'not a real png');
  await fs.writeFile(path.join(dir, '.DS_Store'), 'x');
  await fs.mkdir(path.join(dir, 'shots', 'deep'));
  await fs.writeFile(path.join(dir, 'shots', 'deep', 'frame.png'), 'x');
  await fs.writeFile(path.join(dir, 'css', 'template.css~'), 'x');
  assert.equal(await wait.change, null, 'frames and hidden files are not the graphic');
});

test('an edit that changes the frame itself, its size or its file, rebuilds the page around it', async () => {
  const dir = await writePackage();
  const running = await preview(dir);
  const frame = async () => {
    const html = await (await fetch(running.url)).text();
    return [/--w:(\d+); --h:(\d+)/.exec(html).slice(1).join('x'), /id="graphic"[^>]* src="[^"]*\/([^"/]+)"/.exec(html)[1]];
  };
  assert.deepEqual(await frame(), ['1280x720', 'mini.html']);

  let wait = nextChange(running.url);
  await wait.listening;
  await fs.writeFile(path.join(dir, 'mini.html'), GRAPHIC.replace('width=1280;height=720', 'width=1080;height=1920'));
  assert.deepEqual(await wait.change, { graphic: true, panel: false, edited: false, page: true, tuned: false });
  assert.deepEqual(await frame(), ['1080x1920', 'mini.html']);

  // Renamed: the page points at the file that is there now, not at a 404.
  wait = nextChange(running.url);
  await wait.listening;
  await fs.rename(path.join(dir, 'mini.html'), path.join(dir, 'strap.html'));
  assert.equal((await wait.change).page, true);
  assert.deepEqual(await frame(), ['1080x1920', 'strap.html']);
  assert.equal((await fetch(`${running.contentUrl}strap.html`)).status, 200);

  // An ordinary edit after that is an ordinary reload again.
  wait = nextChange(running.url);
  await wait.listening;
  await fs.writeFile(path.join(dir, 'css', 'template.css'), `${CSS}\n/* edit */\n`);
  assert.equal((await wait.change).page, false);
});

test('sources newer than the manifest read as edited since the last check, and a new manifest clears it', async () => {
  const dir = await writePackage();
  const pkg = await readPreviewPackage(dir);
  assert.equal(await editedSinceCheck(pkg), false, 'a fresh scaffold is not edited');
  const past = new Date(Date.now() - 60_000);
  await fs.utimes(path.join(dir, 'mini.ograf.json'), past, past);
  assert.equal(await editedSinceCheck(pkg), true);
  // Frames inside the package are not sources.
  await fs.utimes(path.join(dir, 'css', 'template.css'), past, past);
  await fs.utimes(path.join(dir, 'js', 'template.js'), past, past);
  await fs.utimes(path.join(dir, 'mini.html'), past, past);
  await fs.writeFile(path.join(dir, 'shots', 'onair.png'), 'new frame');
  await fs.writeFile(path.join(dir, 'css', 'template.css.tmp'), 'an editor is saving');
  assert.equal(await editedSinceCheck(pkg), false);

  const running = await preview(dir);
  const wait = nextChange(running.url);
  await wait.listening;
  await fs.writeFile(path.join(dir, 'mini.html'), GRAPHIC.replace('Name', 'Edited'));
  assert.deepEqual(await wait.change, { graphic: true, panel: false, edited: true, page: false, tuned: false });
  const validated = nextChange(running.url);
  await validated.listening;
  await fs.writeFile(path.join(dir, 'mini.ograf.json'), '{"name":"Mini strap","checked":true}\n');
  assert.deepEqual(await validated.change, { graphic: false, panel: false, edited: false, page: false, tuned: false });
});

test('a preview nobody is looking at stops by itself and leaves no record behind', async () => {
  const dir = await writePackage();
  const stateDir = await tempDir('noacg-preview-state-');
  const running = await startPreview({ dir, port: 0, stateDir, idleMs: 300 });
  assert.equal((await findRunningPreview(running.pkg.root, stateDir))?.url, running.url);
  await Promise.race([running.closed, new Promise((_, reject) => setTimeout(() => reject(new Error('still running after 5 s')), 5000))]);
  assert.equal(await findRunningPreview(running.pkg.root, stateDir), null);
  assert.deepEqual(await fs.readdir(stateDir), []);
  await assert.rejects(fetch(`${running.url}hello`, { signal: AbortSignal.timeout(1000) }));
});

test('the command answers at once, a second run finds the same server, and stop ends it', async () => {
  const dir = await writePackage();
  const config = await tempDir('noacg-preview-config-');
  // The record lives in the per-user config folder; point all three platforms' at a temp one.
  const env = { ...process.env, APPDATA: config, XDG_CONFIG_HOME: config, HOME: config, USERPROFILE: config };
  const noacg = async (...args) => JSON.parse((await run(process.execPath, [CLI, ...args, '--json'], { env })).stdout);

  const first = await noacg('preview', dir, '--port', '0');
  assert.equal(first.ok, true);
  assert.equal(first.reused, false);
  assert.match(first.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  try {
    assert.equal((await fetch(`${first.url}hello`)).status, 200);
    const second = await noacg('preview', dir);
    assert.equal(second.url, first.url);
    assert.equal(second.reused, true);
    assert.equal(second.pid, first.pid);
  } finally {
    const stopped = await noacg('preview', 'stop', dir);
    assert.equal(stopped.stopped, true);
  }
  await assert.rejects(fetch(`${first.url}hello`, { signal: AbortSignal.timeout(1000) }));
  assert.equal((await noacg('preview', 'stop', dir)).stopped, false, 'stopping twice says nothing was running');

  // A preview is stopped by its folder, also after the graphic in it is gone; and --port on a
  // running one says it was not used.
  const again = await noacg('preview', dir, '--port', '0');
  const moved = await run(process.execPath, [CLI, 'preview', dir, '--port', '5999'], { env });
  assert.match(moved.stdout, /--port 5999 was not used/);
  assert.ok(moved.stdout.includes(again.url));
  await fs.rm(path.join(dir, 'mini.html'));
  assert.equal((await noacg('preview', 'stop', dir)).stopped, true);

  // A folder that is not a package is refused by the command itself, not by a server nobody sees.
  const refused = await run(process.execPath, [CLI, 'preview', config, '--json'], { env }).catch((e) => e);
  assert.equal(refused.code, 2);
  assert.match(JSON.parse(refused.stdout).error, /has no graphic in it/);
  const stray = await run(process.execPath, [CLI, 'preview', dir, 'extra', '--json'], { env }).catch((e) => e);
  assert.equal(stray.code, 2);
  assert.match(JSON.parse(stray.stdout).error, /needs quotes: noacg preview "/);
});

// ── Tune (AC-3, and the writing half of AC-5) ─────────────────────────────────

test('the style contract is read as its values, their labels and the control each calls for', () => {
  const vars = readRootVars(CSS);
  assert.deepEqual(vars.map((v) => [v.name, v.value, v.label]), [
    ['accent', '#f6a623', 'the one accent color'],
    ['panel-bg', 'rgba(12, 60, 110, 0.94)', 'the panel behind the text'],
    ['font-heading', '"Inter", Arial, sans-serif', "the graphic's typeface"],
    ['scale', '1', 'whole-graphic size multiplier'],
    ['gap', '12px', ''],
  ]);
  for (const v of vars) assert.equal(CSS.slice(v.start, v.end), v.value, v.name);
  assert.deepEqual(controlFor('#f6a623'), { kind: 'color', hex: '#f6a623', alpha: 1, form: 'hex' });
  assert.deepEqual(controlFor('rgba(12, 60, 110, 0.94)'), { kind: 'color', hex: '#0c3c6e', alpha: 0.94, form: 'rgb' });
  assert.deepEqual(controlFor('#fff8'), { kind: 'color', hex: '#ffffff', alpha: 0x88 / 255, form: 'hex' });
  assert.deepEqual(controlFor('12px'), { kind: 'number', value: 12, unit: 'px', min: 0, max: 100, step: 1 });
  assert.deepEqual(controlFor('1.4'), { kind: 'number', value: 1.4, unit: '', min: 0, max: 3, step: 0.01 });
  // A small fraction gets a slider of its own size, so it can be nudged and keeps its decimals.
  assert.deepEqual(controlFor('-0.02em'), { kind: 'number', value: -0.02, unit: 'em', min: -0.2, max: 0.2, step: 0.001 });
  assert.deepEqual(controlFor('0.035'), { kind: 'number', value: 0.035, unit: '', min: 0, max: 0.2, step: 0.001 });
  assert.deepEqual(controlFor('0.15'), { kind: 'number', value: 0.15, unit: '', min: 0, max: 2, step: 0.01 });
  assert.deepEqual(controlFor('0'), { kind: 'number', value: 0, unit: '', min: 0, max: 2, step: 0.01 });
  assert.deepEqual(controlFor('350ms'), { kind: 'number', value: 350, unit: 'ms', min: 0, max: 2000, step: 10 });
  // Not one number or one colour: text, which only the agent changes.
  for (const text of ['"Inter", Arial, sans-serif', 'calc(16px * var(--scale))', '0 4px 12px rgba(0,0,0,.4)', 'none', 'var(--accent)', 'hsl(20 80% 50%)']) {
    assert.deepEqual(controlFor(text), { kind: 'text' }, text);
  }
  // Only the first :root block, a declaration inside a comment is not one, and no block is no values.
  assert.deepEqual(readRootVars(':root { /* --old: 1; */ --a: 1 } .x { --b: 2; } :root { --c: 3; }').map((v) => v.name), ['a']);
  assert.deepEqual(readRootVars('.graphic { --a: 1; }'), []);
});

test('a value is called what somebody who has never read a stylesheet would call it', () => {
  const name = (css) => plainName(readRootVars(`:root { ${css} }`)[0]);
  // The scaffold's own comments, and none at all, give the plain name.
  assert.equal(name('--scale: 1; /* whole-graphic size multiplier (also handles resolution) */'), 'Size');
  assert.equal(name('--type-scale: 1; /* text-only size multiplier (on top of --scale) */'), 'Text size');
  assert.equal(name('--display-weight: 700;'), 'Heading boldness');
  // A comment written for this graphic is kept, less what it has in brackets.
  assert.equal(name('--accent: #f00; /* YES - and the live cue */'), 'YES - and the live cue');
  assert.equal(name('--team-a: #f00; /* team A colour (coral) */'), 'Team A colour');
  assert.equal(name('--line: 2px; /* (thin) */'), '(thin)');
  // No comment: the value's own name in words.
  assert.equal(name('--card-bg: #fff;'), 'Card background');
  assert.equal(name('--wire-dim: rgba(1, 2, 3, 0.4);'), 'Wire dim colour');
  assert.equal(name('--name-color: #fff;'), 'Name colour');
  assert.equal(name('--row_gap: 12px;'), 'Row gap');
  assert.equal(name('--constructor: 1;'), 'Constructor');
  const [scale] = readTune({ css: ':root { --scale: 1; /* whole-graphic size multiplier (also handles resolution) */ }', js: null }).vars;
  assert.deepEqual([scale.label, scale.comment], ['Size', 'whole-graphic size multiplier (also handles resolution)'], 'the whole comment is the tooltip');
});

test('a write changes the bytes of one value and nothing else, and only for a value of the same kind', () => {
  const diff = (next) => {
    let start = 0;
    while (CSS[start] === next[start]) start++;
    let end = 0;
    while (CSS[CSS.length - 1 - end] === next[next.length - 1 - end]) end++;
    return [CSS.slice(start, CSS.length - end), next.slice(start, next.length - end)];
  };
  assert.deepEqual(diff(writeRootVar(CSS, 'gap', '20px').css), ['12', '20']);
  assert.deepEqual(diff(writeRootVar(CSS, 'scale', '1.25').css), ['', '.25']);
  const tinted = writeRootVar(CSS, 'panel-bg', 'rgba(200, 30, 40, 0.94)');
  assert.equal(tinted.from, 'rgba(12, 60, 110, 0.94)');
  assert.ok(tinted.css.includes('--panel-bg: rgba(200, 30, 40, 0.94);  /* the panel behind the text */'));
  assert.equal(tinted.css.length - CSS.length, 'rgba(200, 30, 40, 0.94)'.length - 'rgba(12, 60, 110, 0.94)'.length);

  for (const [name, value, why] of [
    ['missing', '1', 'a variable that is not declared is not created'],
    ['font-heading', 'Georgia', 'text is the agent\'s to change'],
    ['gap', '20em', 'another unit'],
    ['gap', '20', 'no unit'],
    ['gap', 'calc(1px)', 'not a number'],
    ['scale', 'red', 'a colour for a number'],
    ['accent', '12px', 'a number for a colour'],
    ['accent', 'red; } body { display: none', 'a second declaration'],
    ['accent', '#fff /* x */', 'a comment'],
    ['accent', 'url(http://example.com/x)', 'not a colour'],
    ['accent', '#ffffff\n', 'a line break is trimmed, so this one is fine'],
  ]) {
    const done = writeRootVar(CSS, name, value);
    if (why.endsWith('is fine')) assert.ok(done, why);
    else assert.equal(done, null, why);
  }
  assert.equal(replaceable('1', '1e999'), false);
  assert.equal(replaceable('#fff', `#${'f'.repeat(80)}`), false);
});

test('motion speed is the top-level speed of the animation data, read and written in place', () => {
  assert.equal(readSpeed(JS), 1);
  const faster = writeSpeed(JS, 1.5);
  assert.equal(faster.from, 1);
  assert.equal(faster.js, JS.replace('"speed": 1,', '"speed": 1.5,'), 'the step\'s own speed is not the one');
  assert.equal(readSpeed('var NOACG_ANIM = { version: 2, steps: [{ speed: 3 }], speed: 0.5 };'), 0.5);
  assert.equal(readSpeed('var NOACG_ANIM = { "note": "speed: 7", "steps": [] };'), null);
  assert.equal(readSpeed('function play() {}'), null);
  for (const bad of [0, -1, 11, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(writeSpeed(JS, bad), null, String(bad));
});

// The root rule as a scaffold writes it (src/ai/creative/scaffold.ts scaffoldCss), with the anchor
// declarations src/templates/shared/base.ts zoneDecls writes for each zone at 1920x1080.
const ZONE = {
  left: '  left: 120px;                     /* inset from the left edge (safe area) */',
  right: '  right: 120px;                    /* inset from the right edge (safe area) */',
  center: '  left: calc(50% + 0px);           /* anchored to the horizontal center */',
  top: '  top: 86px;                       /* inset from the top edge */',
  bottom: '  bottom: 119px;                   /* inset from the bottom — wrapped text grows upward */',
  mid: '  top: calc(50% + 0px);            /* anchored to the vertical center */',
};
const HD = { width: 1920, height: 1080 };
const scaffoldCss = (h, v, extra = '') => `:root {\n  --accent: #f6a623;\n}\n\n/* ── Root position ── */\n.lt {\n  position: absolute;\n${ZONE[h]}\n${ZONE[v]}\n  transform: ${h === 'center' && v === 'mid' ? 'translateX(-50%) translateY(-50%)' : h === 'center' ? 'translateX(-50%)' : v === 'mid' ? 'translateY(-50%)' : 'none'};\n  opacity: 0;                      /* hidden until play() runs the entrance */\n}\n\n.lt-box { left: 4px; padding: 12px; }\n${extra}`;
const ANIM = 'var NOACG_ANIM = {\n  "version": 2,\n  "root": ".lt",\n  "speed": 1,\n  "steps": []\n};\n';

test('position: the root rule\'s anchor numbers are read for every anchor kind, and a write changes only that number', () => {
  assert.equal(readRootSelector(ANIM), '.lt');
  assert.equal(readRootSelector(JS), '.graphic');
  assert.equal(readRootSelector('var NOACG_ANIM = { "steps": [{ "root": ".x" }] };'), null, 'a step\'s key is not the data\'s');
  assert.equal(readRootSelector('var NOACG_ANIM = { "root": ".a .b" };'), null, 'one plain class or id only');
  assert.equal(readRootSelector('function play() {}'), null);

  for (const [h, v, want] of [
    ['left', 'top', [['x', 'left', 'edge', 120], ['y', 'top', 'edge', 86]]],
    ['right', 'bottom', [['x', 'right', 'edge', 120], ['y', 'bottom', 'edge', 119]]],
    ['center', 'mid', [['x', 'left', 'centre', 0], ['y', 'top', 'centre', 0]]],
  ]) {
    const css = scaffoldCss(h, v);
    const places = readPlacement(css, '.lt', HD);
    assert.deepEqual(places.map((p) => [p.axis, p.prop, p.from, p.value]), want, `${h} ${v}`);
    for (const p of places) {
      assert.equal(css.slice(p.start, p.end), String(p.value), 'the span is the number itself');
      assert.equal(`${p.prefix}${p.value}${p.suffix}`, css.slice(p.start - p.prefix.length, p.end + p.suffix.length));
      const moved = writePlacement(css, '.lt', HD, p.axis, p.value - 40);
      assert.deepEqual([moved.from.value, moved.to.value], [p.value, p.value - 40]);
      // Only the number's text differs; the declaration, its comment and every other rule stay.
      assert.equal(moved.css.replace(String(p.value - 40), '§'), css.slice(0, p.start) + '§' + css.slice(p.end), `${h} ${v} ${p.axis}`);
      assert.equal(readPlacement(moved.css, '.lt', HD).find((q) => q.axis === p.axis).value, p.value - 40);
    }
  }
  // A centre offset below zero keeps zoneDecls' own form, `calc(50% + -40px)`, and reads back.
  const off = writePlacement(scaffoldCss('center', 'bottom'), '.lt', HD, 'x', -40).css;
  assert.ok(off.includes('left: calc(50% + -40px);'));
  assert.equal(readPlacement(off, '.lt', HD)[0].value, -40);
  // A nudge past the edge is a negative inset, as zoneDecls writes it, and still a control.
  assert.equal(readPlacement(scaffoldCss('left', 'top').replace('left: 120px', 'left: -12px'), '.lt', HD)[0].value, -12);
  // Decimals are kept to a tenth; nothing that is not a finite number is written.
  assert.ok(writePlacement(scaffoldCss('left', 'top'), '.lt', HD, 'x', 33.333).css.includes('left: 33.3px;'));
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 1e9, '40', null]) assert.equal(writePlacement(scaffoldCss('left', 'top'), '.lt', HD, 'x', bad), null, String(bad));
  assert.equal(writePlacement(scaffoldCss('left', 'top'), '.lt', HD, 'z', 1), null, 'no third axis');
});

test('position: no pair for a full-frame root, another rule that places the root, or an anchor written another way', () => {
  const none = (css, why) => assert.deepEqual(readPlacement(css, '.lt', HD), [], why);
  // A full-frame scaffold (src/ai/creative/scaffold.ts) and a full-frame chassis (frames, transitions).
  none(':root { --a: 1px; }\n.lt {\n  position: absolute;\n  inset: 0;                        /* a full-frame graphic owns the canvas */\n  display: flex;\n}\n', 'inset');
  none(scaffoldCss('center', 'mid').replace('  opacity: 0;', '  width: 1920px;\n  height: 1080px;\n  opacity: 0;'), 'the frame\'s own size');
  // Which declaration wins is the cascade's to say once another rule places the root.
  none(scaffoldCss('left', 'top', '@media (max-width: 1000px) { .lt { left: 20px; } }\n'), 'a media query');
  none(scaffoldCss('left', 'top', '.lt.is-wide { left: 20px; }\n'), 'a compound selector');
  none(scaffoldCss('left', 'top', 'body[data-state] .lt { top: 0; }\n'), 'a descendant selector');
  none(scaffoldCss('left', 'top').replace('.lt {', '.stage .lt {'), 'no rule for the root itself');
  none(scaffoldCss('left', 'top').replace('  opacity: 0;', '  &.is-wide { left: 40px; }\n  opacity: 0;'), 'a nested rule');
  none(scaffoldCss('left', 'top', '.lt[data-mode="a b"] { top: 0; }\n'), 'an attribute with a space');
  none(scaffoldCss('left', 'top', ':is(.lt) { left: 300px; }\n'), 'the root inside a functional selector');
  none(scaffoldCss('left', 'top', ':where(.stage .lt, .x) { top: 0; }\n'), 'and one with a combinator inside');
  none(':root { --a: 1px; }\n.lt { position: absolute; top: 0; left: 0; width: 100%; height: 100%; }\n', 'full frame in percent');
  // These are fine: a rule for another element, or one that names the root but does not place it.
  assert.equal(readPlacement(scaffoldCss('left', 'top', '.lt-text { left: 2px; }\nbody[data-state="on"] .lt { opacity: 1; }\n.lt::before { position: absolute; left: 0; top: 0; }\n.lt .tag, .lt > .bar { top: -20px; }\n.lt:after { left: 0; }\n'), '.lt', HD).length, 2, 'its parts and its pseudo-elements are not the root');
  // An axis written another way has no control; the other axis keeps its own.
  const only = (css) => readPlacement(css, '.lt', HD).map((p) => p.prop);
  assert.deepEqual(only(scaffoldCss('left', 'top').replace('left: 120px', 'left: 6%')), ['top'], 'a percentage');
  assert.deepEqual(only(scaffoldCss('left', 'top').replace('left: 120px', 'left: calc(50% - 10px)')), ['top'], 'not zoneDecls\' form');
  assert.deepEqual(only(scaffoldCss('right', 'top').replace('right: 120px', 'right: calc(50% + 10px)')), ['top'], 'the centre form is written on left only');
  assert.deepEqual(only(scaffoldCss('left', 'top').replace('  position: absolute;', '  right: 40px;')), ['top'], 'both sides in use');
  assert.deepEqual(only(scaffoldCss('left', 'top').replace('  position: absolute;', '  left: 40px;')), ['top'], 'one side twice');
  assert.deepEqual(only(scaffoldCss('left', 'top').replace('  position: absolute;', '  right: auto;')), ['left', 'top'], 'a reset side is not in use');
  assert.deepEqual(only(scaffoldCss('left', 'top').replace('.lt {', '/* .lt { left: 1px; } */\n.lt {')), ['left', 'top'], 'a comment is not a rule');
});

test('a name the stylesheet declares more than once gets no control and no write', () => {
  // Which declaration the graphic uses is the cascade's to say. A control on the first would show
  // a value while it is held that the saved graphic does not have.
  for (const [css, why] of [
    [':root { --gap: 12px; --accent: #fff; }\n.card { padding: var(--gap); }\n:root { --gap: 20px; }', 'a second :root block'],
    [':root { --gap: 12px; --accent: #fff; }\n@media (max-width: 1280px) { :root { --gap: 8px; } }', 'a media query'],
    [':root { --gap: 12px; --gap: 20px; --accent: #fff; }', 'twice in the block'],
    [':root { --gap: 12px; --accent: #fff; }\n.card { --gap: 4px; }', 'a rule of its own'],
  ]) {
    const vars = readRootVars(css);
    const gap = vars.find((v) => v.name === 'gap');
    assert.equal(gap.again, true, why);
    assert.deepEqual(controlOf(gap), { kind: 'text' }, why);
    assert.equal(writeRootVar(css, 'gap', '40px'), null, why);
    // The others are untouched by it.
    const accent = vars.find((v) => v.name === 'accent');
    assert.equal(accent.again, false, why);
    assert.equal(controlOf(accent).kind, 'color', why);
    assert.ok(writeRootVar(css, 'accent', '#000000'), why);
  }
  // A mention is not a declaration: a use, a comment, a string.
  const used = ':root { --gap: 12px; }\n/* --gap: 1px; */\n.card { padding: var(--gap); content: "--gap: 2px"; }';
  assert.equal(readRootVars(used)[0].again, false);
  assert.ok(writeRootVar(used, 'gap', '40px'));
});

test('the contract is the first :root rule of the stylesheet itself, whatever a string or a comment holds', () => {
  const names = (css) => readRootVars(css).map((v) => v.name);
  // Inside a media query is not the contract; the rule at the top level is.
  const nested = '@media (min-width: 5000px) { :root { --tiny: 4px; } }\n:root { --accent: #fff; --gap: 12px; }';
  assert.deepEqual(names(nested), ['accent', 'gap']);
  assert.ok(writeRootVar(nested, 'gap', '40px').css.includes(':root { --accent: #fff; --gap: 40px; }'));
  // A brace or a semicolon inside a string ends nothing.
  const braces = ':root { --open: "{"; --close: "}"; --sep: ";"; --gap: 10px; }\n.card { --local: 4px; }';
  assert.deepEqual(names(braces), ['open', 'close', 'sep', 'gap']);
  assert.equal(readRootVars(braces)[2].value, '";"');
  assert.equal(writeRootVar(braces, 'local', '99px'), null, 'a variable of another rule is not the contract\'s');
  assert.equal(writeRootVar(braces, 'gap', '11px').css, braces.replace('--gap: 10px', '--gap: 11px'));
  // Text that only looks like the rule.
  const quoted = '.q::after { content: " :root { --gap: 77px; } "; }\n:root { --gap: 10px; }';
  assert.deepEqual(readRootVars(quoted).map((v) => [v.name, v.value, v.again]), [['gap', '10px', false]]);
  assert.equal(writeRootVar(quoted, 'gap', '11px').css, quoted.replace('--gap: 10px', '--gap: 11px'));
  // Right after another statement, with no space between.
  assert.deepEqual(names('@import url("x.css");:root{--gap:10px}'), ['gap']);
  assert.deepEqual(names('.a{color:red}:root{--gap:10px}'), ['gap']);
  assert.deepEqual(names('.a:root { --not: 1px; }'), []);
});

test('a colour is the comma form or the space form, and nothing looser is read or written as one', () => {
  for (const good of ['rgb(1, 2, 3)', 'rgba(1,2,3,0.5)', 'rgb(1 2 3)', 'rgb(1 2 3 / 50%)', 'rgba(10%, 20%, 30%, .4)']) assert.ok(parseColor(good), good);
  for (const bad of ['rgb(1,,2,3)', 'rgb(, 1 2 3)', 'rgb(1/2/3)', 'rgb(1, 2)', 'rgb(1 2 3 4)', 'rgb(1, 2, 3, 4, 5)', 'rgb(1, 2 3)']) {
    assert.equal(parseColor(bad), null, bad);
    assert.equal(replaceable('#ffffff', bad), false, bad);
  }
});

test('motion speed is found past a comment that quotes the data block', () => {
  // The contract tells an agent to explain the data above it, in these very words.
  const explained = `// The motion data. Everything inside var NOACG_ANIM = { … } is strict JSON.\n${JS}`;
  assert.equal(readSpeed(explained), 1);
  assert.equal(writeSpeed(explained, 2).js, explained.replace('"speed": 1,', '"speed": 2,'));
  const example = `/* e.g. var NOACG_ANIM = { speed: 9 }; */\nvar url = "http://example.com/"; // not a comment inside the string\n${JS}`;
  assert.equal(readSpeed(example), 1);
  assert.equal(writeSpeed(example, 2).js, example.replace('"speed": 1,', '"speed": 2,'), 'the comment keeps its 9');
  assert.equal(readSpeed('// var NOACG_ANIM = { speed: 3 };\nfunction play() {}'), null);
});

test('a host without the server reads, changes and steps back the same values as text', () => {
  const files = { css: CSS, js: JS, width: 1280, height: 720 };
  const asked = [{ name: 'gap', value: '20px' }, { speed: 1.5 }];
  for (const body of asked) {
    const done = applyTune(files, body);
    assert.equal(done.ok, true);
    const next = { ...files, [done.file]: done.text };
    assert.notDeepEqual(readTune(next), readTune(files));
    assert.equal(undoTune(next, done.undo).text, files[done.file], 'every byte is back');
    // A hand has been at the value since: it is not stepped back over.
    assert.deepEqual(undoTune(files, done.undo).ok, false);
    assert.equal(applyTune(next, body).text, next[done.file], 'asked for again, nothing moves');
  }
  assert.equal(applyTune(files, { name: 'gap', value: '1px', speed: 2 }).ok, false);
  const bare = { ...files, css: null };
  assert.deepEqual(readTune(bare).vars, []);
  assert.match(applyTune(bare, asked[0]).error, /no css\/template\.css/);
});

test('a source that is not UTF-8 gets no controls and is never rewritten', async () => {
  const dir = await writePackage();
  const cssFile = path.join(dir, 'css', 'template.css');
  // Windows-1252, as an old editor saves it: "väli" and "été" are single bytes above 127.
  const bytes = Buffer.from(CSS.replace('--gap: 12px;', '--gap: 12px; /* väli */\n  --quote: "été";'), 'latin1');
  await fs.writeFile(cssFile, bytes);
  const running = await preview(dir);
  const { post } = await tuneAccess(running);
  assert.deepEqual((await (await fetch(`${running.url}tune`)).json()).vars, []);
  assert.equal((await post('tune', { name: 'gap', value: '13px' })).status, 400);
  assert.deepEqual(await fs.readFile(cssFile), bytes);
  // The script is its own file: its speed is still there to tune.
  assert.equal((await post('tune', { speed: 1.5 })).status, 200);
  // A byte order mark is UTF-8 and stays where it was.
  const marked = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(CSS, 'utf8')]);
  await fs.writeFile(cssFile, marked);
  assert.equal((await post('tune', { name: 'gap', value: '13px' })).status, 200);
  assert.deepEqual(await fs.readFile(cssFile), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(CSS.replace('--gap: 12px;', '--gap: 13px;'), 'utf8')]));
});

test('a style value named speed is the stylesheet\'s, and writes arriving together all land', async () => {
  const dir = await writePackage();
  const cssFile = path.join(dir, 'css', 'template.css');
  await fs.writeFile(cssFile, CSS.replace('--gap: 12px;', '--gap: 12px;\n  --speed: 2s;'));
  const running = await preview(dir);
  const { post } = await tuneAccess(running);
  const answers = await Promise.all([
    post('tune', { name: 'speed', value: '3s' }),
    post('tune', { name: 'gap', value: '30px' }),
    post('tune', { name: 'scale', value: '2' }),
    post('tune', { name: 'accent', value: '#112233' }),
    post('tune', { speed: 2 }),
  ]);
  assert.deepEqual(answers.map((a) => a.status), [200, 200, 200, 200, 200]);
  const css = await fs.readFile(cssFile, 'utf8');
  for (const line of ['--speed: 3s;', '--gap: 30px;', '--scale: 2;', '--accent: #112233;']) assert.ok(css.includes(line), line);
  assert.equal(readSpeed(await fs.readFile(path.join(dir, 'js', 'template.js'), 'utf8')), 2);
  // Undo steps the stylesheet's speed back as a style value, not as the motion speed.
  for (let i = 0; i < 5; i++) assert.equal((await post('tune/undo', {})).status, 200);
  assert.equal(await fs.readFile(cssFile, 'utf8'), CSS.replace('--gap: 12px;', '--gap: 12px;\n  --speed: 2s;'));
  assert.equal(await fs.readFile(path.join(dir, 'js', 'template.js'), 'utf8'), JS);
});

test('what Tune reports is never half a write: the undo count and the file go together', async () => {
  const dir = await writePackage();
  const cssFile = path.join(dir, 'css', 'template.css');
  const css = `${CSS}\n/* ${'x'.repeat(4_000_000)} */\n`; // Long enough that a write can be caught half done.
  await fs.writeFile(cssFile, css);
  const running = await preview(dir);
  const { post } = await tuneAccess(running);
  const state = async () => (await fetch(`${running.url}tune`)).json();
  for (let i = 0; i < 5; i++) {
    assert.equal((await post('tune', { name: 'gap', value: '30px' })).status, 200);
    let busy = true;
    const undone = post('tune/undo', {}).finally(() => (busy = false));
    while (busy) {
      const { undo, vars } = await state();
      const file = await fs.readFile(cssFile, 'utf8');
      assert.equal(vars.find((v) => v.name === 'gap')?.value, undo ? '30px' : '12px');
      if (!undo) assert.ok(file === css, 'every byte is back once the undo is reported');
    }
    assert.equal((await undone).status, 200);
  }
});

test('a graphic of many parts can be given an animation: the request carries them all', async () => {
  const dir = await writePackage();
  const data = { version: 2, root: '.graphic', speed: 1, steps: [{ name: 'In', duration: 0.5, ease: 'none', layers: {} }, { name: 'Out', duration: 0.5, ease: 'none', layers: {} }] };
  await fs.writeFile(path.join(dir, 'js', 'template.js'), `var NOACG_ANIM = ${JSON.stringify(data, null, 2)};\n${JS}`);
  const { post } = await tuneAccess(await preview(dir));
  const parts = Array.from({ length: 300 }, (_, i) => ({ selector: `.graphic > .row:nth-child(${i + 1})`, unit: true, text: 0, opacity: 1, move: true, clip: true, blur: true }));
  assert.equal((await post('tune', { phase: 'in', motion: 'rise', parts })).status, 200);
});

/** The page as a browser gets it, and the secret only it is given. */
async function tuneAccess(running) {
  const html = await (await fetch(running.url)).text();
  const token = /"tuneToken":"([a-f0-9]+)"/.exec(html)[1];
  const post = (route, body, headers = {}) =>
    fetch(`${running.url}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-noacg-tune-token': token, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { token, post };
}

test('a tuned value lands in the file, is said once without a reload, and undo puts it back', async () => {
  const dir = await writePackage();
  const cssFile = path.join(dir, 'css', 'template.css');
  const running = await preview(dir);
  const { post } = await tuneAccess(running);
  const before = await listing(dir);

  const state = await (await fetch(`${running.url}tune`)).json();
  assert.deepEqual(state.vars.map((v) => [v.name, v.control.kind]), [['accent', 'color'], ['panel-bg', 'color'], ['font-heading', 'text'], ['scale', 'number'], ['gap', 'number']]);
  assert.deepEqual(state.speed, { value: 1, min: 0.25, max: 3, step: 0.05 });
  assert.equal(state.undo, 0);

  let wait = nextChange(running.url);
  await wait.listening;
  const done = await post('tune', { name: 'gap', value: '20px' });
  assert.deepEqual([done.status, await done.json()], [200, { ok: true, name: 'gap', from: '12px', to: '20px' }]);
  // The page that moved the control already shows it: nothing reloads, and the mark goes on at
  // once, however soon after a check the value was moved.
  assert.deepEqual(await wait.change, { graphic: false, panel: false, edited: true, page: false, tuned: true });
  assert.equal(await fs.readFile(cssFile, 'utf8'), CSS.replace('--gap: 12px;', '--gap: 20px;'));
  wait = nextChange(running.url, 600);
  await wait.listening;
  assert.equal(await wait.change, null, 'the write is not announced a second time as an edit');

  await post('tune', { name: 'panel-bg', value: 'rgba(200, 30, 40, 0.5)' });
  await post('tune', { speed: 1.5 });
  assert.equal(readSpeed(await fs.readFile(path.join(dir, 'js', 'template.js'), 'utf8')), 1.5);
  assert.equal((await (await fetch(`${running.url}tune`)).json()).undo, 3);

  // A check clears the mark; it does not clear what can be undone.
  wait = nextChange(running.url);
  await wait.listening;
  await fs.writeFile(path.join(dir, 'mini.ograf.json'), '{"name":"Mini strap","checked":true}\n');
  assert.equal((await wait.change).edited, false);

  assert.deepEqual(await (await post('tune/undo', {})).json(), { ok: true, name: 'speed', from: '1.5', to: '1' });
  assert.deepEqual(await (await post('tune/undo', {})).json(), { ok: true, name: 'panel-bg', from: 'rgba(200, 30, 40, 0.5)', to: 'rgba(12, 60, 110, 0.94)' });
  // The agent changed the last one since: undo leaves the agent's value alone.
  await fs.writeFile(cssFile, (await fs.readFile(cssFile, 'utf8')).replace('--gap: 20px;', '--gap: 32px;'));
  const refused = await post('tune/undo', {});
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /--gap was changed since/);
  assert.equal(await fs.readFile(cssFile, 'utf8'), CSS.replace('--gap: 12px;', '--gap: 32px;'));
  assert.equal(await fs.readFile(path.join(dir, 'js', 'template.js'), 'utf8'), JS);
  assert.equal((await post('tune/undo', {})).status, 400, 'nothing left to undo');
  assert.deepEqual(await listing(dir), before, 'tuning creates no file');
});

test('a write is refused without the page\'s secret, from another origin, and for anything but an existing value', async () => {
  const dir = await writePackage();
  const cssFile = path.join(dir, 'css', 'template.css');
  const running = await preview(dir);
  const { token, post } = await tuneAccess(running);
  const before = await listing(dir);
  const good = { name: 'gap', value: '20px' };

  assert.equal((await post('tune', good, { 'x-noacg-tune-token': 'x'.repeat(48) })).status, 403, 'a wrong secret');
  assert.equal((await post('tune', good, { 'x-noacg-tune-token': running.record.token })).status, 403, 'the stop token is not the write token');
  assert.equal((await fetch(`${running.url}tune`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(good) })).status, 403, 'no secret');
  // The graphic's own origin, and any other site, even holding the secret.
  for (const origin of [running.contentUrl.replace(/\/$/, ''), 'https://evil.example']) {
    const res = await raw(running.record.port, '/tune', { host: `127.0.0.1:${running.record.port}`, origin, 'content-type': 'application/json', 'x-noacg-tune-token': token }, 'POST');
    assert.equal(res.status, 403, origin);
  }
  // The package's port takes no write at all.
  assert.equal((await fetch(`${running.contentUrl}tune`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-noacg-tune-token': token }, body: JSON.stringify(good) })).status, 405);

  for (const [body, why] of [
    [{ name: 'missing', value: '1' }, 'not declared'],
    [{ name: 'font-heading', value: 'Georgia' }, 'text'],
    [{ name: 'accent', value: 'red; } body { display: none' }, 'more than a value'],
    [{ name: 'gap', value: '20em' }, 'another unit'],
    [{ name: 'gap' }, 'no value'],
    [{ name: 'gap', value: 20 }, 'a value that is not text'],
    [{ speed: 0 }, 'no speed'],
    [{ speed: '2' }, 'a speed that is not a number'],
    [{ path: '../outside.txt', name: 'gap', value: '1px', file: 'x' }, 'a path is not something a write names'],
    ['not json', 'not JSON'],
    ['[1]', 'not an object'],
    [JSON.stringify({ name: 'gap', value: '20px', pad: 'x'.repeat(4000) }), 'too big'],
  ]) {
    const res = await post('tune', body);
    // The one with a stray path still names a real value: it is written, and the path is ignored.
    if (why.startsWith('a path')) assert.equal(res.status, 200, why);
    else assert.equal(res.status, 400, why);
  }
  assert.equal((await fetch(`${running.url}tune`, { method: 'POST', headers: { 'x-noacg-tune-token': token }, body: JSON.stringify(good) })).status, 400, 'not sent as JSON');
  assert.equal(await fs.readFile(cssFile, 'utf8'), CSS.replace('--gap: 12px;', '--gap: 1px;'), 'only the one allowed write happened');
  assert.deepEqual(await listing(dir), before, 'no file was created');

  // A stylesheet that is a link out of the package is not read and not written.
  const outside = path.join(path.dirname(dir), 'outside.css');
  await fs.writeFile(outside, ':root { --gap: 1px; }\n');
  await fs.rm(cssFile);
  try {
    await fs.symlink(outside, cssFile);
  } catch {
    return; // Windows without the privilege: the refusal is the same one the serving test holds.
  }
  assert.deepEqual((await (await fetch(`${running.url}tune`)).json()).vars, []);
  assert.equal((await post('tune', good)).status, 400);
  assert.equal(await fs.readFile(outside, 'utf8'), ':root { --gap: 1px; }\n');
});

test('position over the wire: the pair is offered, a move writes one number, undo steps back, and a forged write is refused', async () => {
  const dir = await writePackage();
  const cssFile = path.join(dir, 'css', 'template.css');
  const running = await preview(dir);
  const { post } = await tuneAccess(running);
  const before = await listing(dir);

  // The mini graphic's root is `.graphic` at left 80px, bottom 80px on a 1280x720 frame.
  const state = await (await fetch(`${running.url}tune`)).json();
  assert.deepEqual(state.place, [
    { axis: 'x', prop: 'left', from: 'edge', selector: '.graphic', value: 80, prefix: '', suffix: 'px', min: 0, max: 1280, step: 1 },
    { axis: 'y', prop: 'bottom', from: 'edge', selector: '.graphic', value: 80, prefix: '', suffix: 'px', min: 0, max: 720, step: 1 },
  ]);
  const done = await post('tune', { axis: 'y', value: 140 });
  assert.deepEqual([done.status, await done.json()], [200, { ok: true, name: 'bottom', from: '80px', to: '140px' }]);
  assert.equal(await fs.readFile(cssFile, 'utf8'), CSS.replace('bottom: 80px;', 'bottom: 140px;'));

  for (const [body, why] of [
    [{ name: 'left', value: '10px' }, 'a declaration is not a :root variable'],
    [{ name: 'opacity', value: '1' }, 'nor is any other'],
    [{ axis: 'z', value: 10 }, 'no third axis'],
    [{ axis: 'x', value: '10px' }, 'a number, not text'],
    [{ axis: 'x', value: 1e9 }, 'too far'],
    [{ axis: 'x' }, 'no value'],
    [{ axis: 'x', value: 10, name: 'gap' }, 'two kinds at once'],
    [{ axis: 'x', value: 10, speed: 2 }, 'two kinds at once, with a speed'],
  ]) {
    assert.equal((await post('tune', body)).status, 400, why);
  }
  // Where the number sits is read from the file: a selector or a property sent along is ignored.
  assert.equal((await post('tune', { axis: 'x', value: 10, selector: 'body', prop: 'top' })).status, 200);
  assert.equal(await fs.readFile(cssFile, 'utf8'), CSS.replace('bottom: 80px;', 'bottom: 140px;').replace('left: 80px;', 'left: 10px;'));
  // Undo steps back through both, the last first.
  assert.deepEqual(await (await post('tune/undo', {})).json(), { ok: true, name: 'left', from: '10px', to: '80px' });
  assert.deepEqual(await (await post('tune/undo', {})).json(), { ok: true, name: 'bottom', from: '140px', to: '80px' });
  assert.equal(await fs.readFile(cssFile, 'utf8'), CSS);
  // Status tells the agent what was moved, by the declaration's own name.
  await post('tune', { axis: 'x', value: 96 });
  const status = await previewStatus(running.record);
  assert.deepEqual(status.tuned, [{ name: 'left', file: 'css/template.css', from: '80px', to: '96px' }]);
  // Re-anchored since to the other side at the same number: the agent's, and undo leaves it alone.
  await fs.writeFile(cssFile, (await fs.readFile(cssFile, 'utf8')).replace('left: 96px;', 'right: 96px;'));
  const refused = await post('tune/undo', {});
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /position was changed since/);
  assert.ok((await fs.readFile(cssFile, 'utf8')).includes('right: 96px;'), 'the agent\'s side is kept');
  // The root renamed since, at the same declaration: the new root is the agent's, undo leaves it.
  await fs.writeFile(cssFile, CSS);
  await post('tune', { axis: 'x', value: 96 });
  await fs.writeFile(cssFile, CSS.replace('left: 80px;', 'left: 96px;').replace(/\.graphic/g, '.renamed'));
  await fs.writeFile(path.join(dir, 'js', 'template.js'), JS.replace('"root": ".graphic"', '"root": ".renamed"'));
  const other = await post('tune/undo', {});
  assert.equal(other.status, 400, 'another root is not this preview\'s to step back');
  assert.ok((await fs.readFile(cssFile, 'utf8')).includes('left: 96px;'));
  await fs.writeFile(path.join(dir, 'js', 'template.js'), JS);
  // A centre offset is told as written, so it never reads as an inset.
  await fs.writeFile(cssFile, CSS.replace('left: 80px;', 'left: calc(50% + 0px);'));
  assert.deepEqual(await (await post('tune', { axis: 'x', value: 40 })).json(), { ok: true, name: 'left', from: 'calc(50% + 0px)', to: 'calc(50% + 40px)' });
  assert.deepEqual(await listing(dir), before, 'no file was created');
});

test('the graphic is served with the preview\'s own lines, and the file on disk is not touched', async () => {
  const dir = await writePackage();
  const running = await preview(dir);
  const served = await (await fetch(`${running.contentUrl}mini.html`)).text();
  assert.ok(served.includes('noacgPreview'), 'the served page listens for the preview');
  assert.ok(served.includes(JSON.stringify(running.url.replace(/\/$/, ''))), 'and only for this preview\'s page');
  assert.ok(served.indexOf('noacgPreview') < served.indexOf('</body>'), 'inside the document');
  assert.equal(await fs.readFile(path.join(dir, 'mini.html'), 'utf8'), GRAPHIC);
  const panel = await (await fetch(`${running.contentUrl}controlpanel.html`)).text();
  const script = panel.indexOf('<script>(function panelClient');
  assert.ok(script > 0, 'the served panel listens for the preview');
  assert.equal(panel.slice(0, script) + panel.slice(panel.indexOf('</script>', script) + '</script>\n'.length), PANEL, 'and is otherwise the panel as it is');
  assert.equal(await fs.readFile(path.join(dir, 'controlpanel.html'), 'utf8'), PANEL);
});

// ── Status (AC-4) ─────────────────────────────────────────────────────────────

test('status tells what the page saw and what was tuned since the last read, to the command alone', async () => {
  const dir = await writePackage();
  const running = await preview(dir);
  const { token, post } = await tuneAccess(running);
  const status = () => previewStatus(running.record);

  // Nobody has looked yet.
  assert.deepEqual(await status(), { ok: true, url: running.url, dir: running.record.dir, name: 'Mini strap', open: 0, edited: false, selected: null, tuned: [], onAir: null, state: null, fields: null });

  // Only the command's secret reads it: field values are what a person typed.
  const get = (headers) => fetch(`${running.url}status`, { headers });
  assert.equal((await get({})).status, 403);
  assert.equal((await get({ 'x-noacg-preview-token': token })).status, 403, 'the page\'s secret is not the command\'s');
  assert.equal((await raw(running.record.port, '/status', { host: `127.0.0.1:${running.record.port}`, origin: 'https://evil.example', 'x-noacg-preview-token': running.record.token })).status, 403);

  // A page is open, the person clicks in it, and it says what its graphic shows.
  const page = new AbortController();
  const stream = await fetch(`${running.url}events?page=a`, { signal: page.signal });
  const seen = {
    page: 'a',
    acted: true,
    selected: { selector: '#f0', tag: 'span', text: 'Ada\u001b[31m Lovelace', field: { id: 'f0', title: 'Name' }, html: '<span id="f0">', box: { x: 96.4, y: 880, width: 420, height: 64 }, extra: 'dropped' },
    live: { onAir: true, state: { main: 'in' }, fields: { f0: 'Ada Lovelace', f9: null, big: 'x'.repeat(5000) } },
  };
  assert.equal((await post('seen', seen)).status, 200);
  await post('tune', { name: 'gap', value: '20px' });
  await post('tune', { name: 'gap', value: '24px' });
  await post('tune', { name: 'scale', value: '2' });
  await post('tune', { speed: 1.5 });
  await post('tune', { name: 'accent', value: '#000000' });
  await post('tune/undo', {});
  assert.equal(await previewPagesOpen(running.record), 1, 'asking how many pages are open is not a status read');
  const first = await status();
  assert.equal(first.open, 1);
  assert.equal(first.edited, true);
  // Held to its shape and to one line of plain text, with how long ago it was clicked.
  const { secondsAgo, ...selected } = first.selected;
  assert.deepEqual(selected, { selector: '#f0', tag: 'span', text: 'Ada [31m Lovelace', field: { id: 'f0', title: 'Name' }, html: '<span id="f0">', box: { x: 96, y: 880, width: 420, height: 64 } });
  assert.ok(Number.isInteger(secondsAgo) && secondsAgo >= 0 && secondsAgo < 60, String(secondsAgo));
  assert.deepEqual([first.onAir, first.state], [true, { main: 'in' }]);
  assert.deepEqual([first.fields.f0, first.fields.f9, first.fields.big.length], ['Ada Lovelace', null, 300]);
  // One line per value, from where it started to where it is; the undone colour is not a change.
  assert.deepEqual(first.tuned, [
    { name: '--gap', file: 'css/template.css', from: '12px', to: '24px' },
    { name: '--scale', file: 'css/template.css', from: '1', to: '2' },
    { name: 'speed', file: 'js/template.js', from: '1', to: '1.5' },
  ]);
  // Read once. Undo still has its own list.
  const second = await status();
  assert.deepEqual(second.tuned, []);
  assert.equal(second.selected.selector, '#f0');
  assert.equal((await (await fetch(`${running.url}tune`)).json()).undo, 4);

  // A second page of the same preview. What it shows does not undo the click made in the first:
  // only a click changes the selection, and the graphic is reported as the clicked-in page has it.
  const other = new AbortController();
  await fetch(`${running.url}events?page=b`, { signal: other.signal });
  await post('seen', { page: 'b', acted: false, selected: null, live: { onAir: false, state: { main: 'off' }, fields: { f0: 'Somebody else' } } });
  const both = await status();
  assert.deepEqual([both.open, both.selected.selector, both.onAir, both.fields.f0], [2, '#f0', true, 'Ada Lovelace']);
  // The same element as the first page sees it now: its text follows the field.
  await post('seen', { ...seen, acted: false, selected: { ...seen.selected, text: 'Grace Hopper' } });
  assert.equal((await status()).selected.text, 'Grace Hopper');
  // A click in the second page is the selection now, and the first page is told to draw it.
  await post('seen', { page: 'b', acted: true, selected: { ...seen.selected, selector: '.other', field: null }, live: { onAir: false, state: { main: 'off' }, fields: { f0: 'Somebody else' } } });
  const reader = stream.body.getReader();
  let told = '';
  await until(async () => (told += new TextDecoder().decode((await reader.read()).value)).includes('event: selected\ndata: {"selector":".other"}'), 'the first page was not told of the selection');
  const moved = await status();
  assert.deepEqual([moved.selected.selector, moved.onAir, moved.fields.f0], ['.other', false, 'Somebody else']);
  other.abort();
  await until(async () => (await status()).open === 1, 'the second page still counts as open');
  assert.equal((await status()).fields.f0, 'Ada Lovelace', 'the page that is left');

  // What a page may say is held to the shape status promises.
  assert.equal((await post('seen', { page: 'a', acted: true, selected: { selector: 7 }, live: { onAir: 'yes', state: 'x', fields: [1] } })).status, 200);
  const odd = await status();
  assert.deepEqual([odd.selected, odd.onAir, odd.state, odd.fields], [null, null, null, null]);
  assert.equal((await fetch(`${running.url}seen`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403);
  assert.equal((await post('seen', JSON.stringify({ selected: null, live: {}, pad: 'x'.repeat(20000) }))).status, 400);
  // A letter cut between two pieces of a request arrives whole.
  const name = 'Häkkinen 日本 🎉';
  const said = Buffer.from(JSON.stringify({ page: 'a', acted: false, selected: null, live: { onAir: true, state: null, fields: { f0: name } } }));
  for (const cut of [...said.keys()].filter((i) => (said[i] & 0xc0) === 0x80)) {
    await new Promise((resolve, reject) => {
      const req = http.request(`${running.url}seen`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-noacg-tune-token': token, 'content-length': said.length } }, (res) => res.resume().on('end', resolve));
      req.on('error', reject);
      req.setNoDelay(true);
      req.write(said.subarray(0, cut), () => setTimeout(() => req.end(said.subarray(cut)), 20));
    });
    assert.equal((await status()).fields.f0, name, `cut at byte ${cut}`);
  }

  // The selection is drawn again by a page that loads later.
  await post('seen', seen);
  assert.match(await (await fetch(running.url)).text(), /"selected":\{"at":0,"selector":"#f0"\}/);

  // The page closed: the selection is kept for the next one, what the graphic showed is not now.
  page.abort();
  await until(async () => (await status()).open === 0, 'the closed page still counts as open');
  const closed = await status();
  assert.deepEqual([closed.selected.selector, closed.onAir, closed.state, closed.fields], ['#f0', null, null, null]);
});

test('preview status: the command prints what the page saw, and says so when nothing is running', async () => {
  const dir = await writePackage();
  const config = await tempDir('noacg-preview-config-');
  const env = { ...process.env, APPDATA: config, XDG_CONFIG_HOME: config, HOME: config, USERPROFILE: config };
  const cli = (args) => new Promise((resolve) => execFile(process.execPath, [CLI, ...args], { env }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr })));
  try {
    const none = await cli(['preview', 'status', dir, '--json']);
    assert.equal(none.code, 1);
    assert.deepEqual([JSON.parse(none.stdout).ok, JSON.parse(none.stdout).running], [false, false]);
    const started = JSON.parse((await cli(['preview', dir, '--port', '0', '--json'])).stdout);
    assert.equal(started.ok, true);
    const json = await cli(['preview', 'status', dir, '--json']);
    assert.equal(json.code, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), { ok: true, url: started.url, dir: started.dir, name: 'Mini strap', open: 0, edited: false, selected: null, tuned: [], onAir: null, state: null, fields: null });
    const text = await cli(['preview', 'status', dir]);
    assert.match(text.stdout, /Preview: http:\/\/127\.0\.0\.1:\d+\/ \(no page open\)\nSelected: nothing\nTuned since the last status: nothing\n/);
    assert.equal((await cli(['preview', 'status', dir, 'extra'])).code, 2);
  } finally {
    await cli(['preview', 'stop', dir]);
  }
});

test('in a browser: the panel plays the graphic, and an edit shows without losing where it was', async (t) => {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    return t.skip(`no Chromium to open the page in (${String(e.message).split('\n')[0]}); set NOACG_BROWSER to run this`);
  }
  const dir = await writePackage();
  const running = await preview(dir);
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  try {
    await page.goto(running.url);
    const graphic = page.frameLocator('#graphic');
    const panel = page.frameLocator('#panel');
    await panel.locator('#play').waitFor();

    // The frame keeps its authored 1280 x 720 and is scaled as one picture to fit the pane.
    const box = await page.locator('#holder').boundingBox();
    assert.ok(Math.abs(box.width / box.height - 1280 / 720) < 0.01, `holder is ${box.width} x ${box.height}`);
    assert.ok(box.width <= 900 && box.width > 600, `holder width ${box.width}`);
    assert.equal(await graphic.locator('body').evaluate(() => window.innerWidth), 1280);
    const stage = await page.locator('#stage').boundingBox();
    assert.ok(box.x >= stage.x && box.y >= stage.y && box.y + box.height <= stage.y + stage.height + 1, 'the graphic sits inside the stage');

    assert.equal(await graphic.locator('.graphic').evaluate((el) => getComputedStyle(el).opacity), '0', 'off air until Play');
    await panel.locator('#name').fill('Anna Virtanen');
    await panel.locator('#play').click();
    await graphic.locator('body[data-state="on"]').waitFor();
    assert.equal(await graphic.locator('#f0').textContent(), 'Anna Virtanen');

    // The graphic cannot reach the page that frames it, nor that page's routes.
    const reach = await graphic.locator('body').evaluate(async (_el, pageUrl) => {
      let parent = 'reached';
      try {
        void window.parent.document.title;
      } catch {
        parent = 'blocked';
      }
      const route = await fetch(`${pageUrl}hello`).then(() => 'reached', () => 'blocked');
      const stop = await fetch(`${pageUrl}stop`, { method: 'POST' }).then(() => 'reached', () => 'blocked');
      return { parent, route, stop };
    }, running.url);
    assert.deepEqual(reach, { parent: 'blocked', route: 'blocked', stop: 'blocked' });

    // An edit: the frame is a new document with the new rule, still on air, with the typed name.
    await fs.writeFile(path.join(dir, 'css', 'template.css'), `${CSS}\n.graphic { letter-spacing: 7px; }\n`);
    await until(() => graphic.locator('.graphic').evaluate((el) => getComputedStyle(el).letterSpacing === '7px'), 'the old stylesheet is still showing');
    await graphic.locator('body[data-state="on"]').waitFor();
    assert.equal(await graphic.locator('#f0').textContent(), 'Anna Virtanen');
    assert.equal(await panel.locator('#name').inputValue(), 'Anna Virtanen', 'the panel was not reloaded with the graphic');

    // The grounds: one is pressed, and pressing another repaints behind the graphic.
    assert.equal(await page.locator('[data-ground][aria-pressed="true"]').getAttribute('data-ground'), 'checker');
    await page.locator('[data-ground="black"]').click();
    assert.equal(await page.locator('#ground').evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(0, 0, 0)');
    assert.equal(await page.locator('[data-ground][aria-pressed="true"]').getAttribute('data-ground'), 'black');

    // Edited since the last check: shown when a source is newer than the manifest, gone after a check.
    // The stylesheet edit above may or may not have set it, by how long this machine took to get
    // here, so a check comes first.
    await fs.writeFile(path.join(dir, 'mini.ograf.json'), '{"name":"Mini strap","checked":1}\n');
    await page.locator('#edited').waitFor({ state: 'hidden' });
    const past = new Date(Date.now() - 60_000);
    await fs.utimes(path.join(dir, 'mini.ograf.json'), past, past);
    await fs.writeFile(path.join(dir, 'js', 'template.js'), `${JS}\n// edited\n`);
    await page.locator('#edited').waitFor({ state: 'visible' });
    await fs.writeFile(path.join(dir, 'mini.ograf.json'), '{"name":"Mini strap","checked":true}\n');
    await page.locator('#edited').waitFor({ state: 'hidden' });

    // The server going away is said on the page.
    await running.close();
    await page.locator('#lost').waitFor({ state: 'visible', timeout: 8000 });
    assert.deepEqual(errors.filter((e) => !/ERR_CONNECTION_REFUSED|ERR_INCOMPLETE_CHUNKED|ERR_FAILED|Content Security Policy|CORS policy|403/.test(e)), [], 'nothing failed in the console');
  } finally {
    await page.close();
  }
});

// ── In and Out animation ─────────────────────────────────────────────────────

const key = (time, value, ease) => ({ time, value, ...(ease ? { ease } : {}) });
/** A lower third as an agent might write it: a bar that grows, a panel, two lines on their own
 *  moments, a dimmed one, a meter that fills to 42 %, and a line a Next brings. */
const OWN = {
  version: 2,
  root: '.graphic',
  speed: 1,
  steps: [
    {
      name: 'Enter', duration: 1.4, ease: 'expo.out', calls: [{ time: 1.6, call: 'startClock' }],
      loops: { '.dot': { scale: { repeat: -1, yoyo: true } } },
      layers: {
        '.bar': { scaleX: [key(0, 0), key(0.6, 1)] },
        '.panel': { opacity: [key(0.2, 0), key(0.7, 1)], clipPath: [key(0.2, 'inset(0 100% 0 0)'), key(0.9, 'inset(0 0% 0 0)')] },
        '#f0': { yPercent: [key(0.5, 120), key(1.1, 0)] },
        '#f1': { yPercent: [key(0.7, 120), key(1.4, 0)], opacity: [key(0.7, 0), key(1.4, 0.6)] },
        '.meter': { scaleX: [key(0.3, 0), key(1.2, 0.42)] },
        '.dot': { scale: [key(0, 1), key(0.8, 1.2)] },
        '.held': { opacity: [key(0, 0), key(0.1, 0)] },
      },
    },
    { name: 'More', duration: 0.5, ease: 'power2.out', reveals: ['.more'], layers: { '.more': { y: [key(0, 20), key(0.5, 0)] } } },
    { name: 'Out', duration: 0.5, ease: 'power2.in', layers: { '.panel': { opacity: [key(0.1, 1), key(0.5, 0)] }, '#f0': { opacity: [key(0, 1), key(0.3, 0)] } } },
  ],
};
const ownJs = (data = OWN) => `// About var NOACG_ANIM = { "steps": [] } in a comment.\nvar NOACG_ANIM = ${JSON.stringify(data, null, 2)};\nfunction play() {}\n`;
const piece = (selector, unit, more = {}) => ({ selector, unit, text: 0, opacity: 1, move: true, clip: true, blur: true, ...more });
const PIECES = [piece('.bar', true), piece('.panel', true), piece('.more', true), piece('.held', true, { opacity: 0 }), piece('#f0', false, { text: 9 }), piece('#f1', false, { text: 14 }), piece('.meter', false), piece('.dot', false)];
/** The script after a pick, or null when it is refused. */
const picked = (js, phase, pick, parts) => {
  const made = pickMotion(js, phase, pick, parts);
  return made && putMotionText(js, made.phases, made.text);
};
const stepOf = (js, i) => JSON.parse(/^var NOACG_ANIM = (\{[\s\S]*?^\});$/m.exec(js)[1]).steps.at(i);
/** Where every property stands when the entrance is over. */
const lands = (step) => Object.fromEntries(Object.entries(step.layers).flatMap(([s, tracks]) => Object.entries(tracks).map(([p, keys]) => [`${s} ${p}`, keys.at(-1).value])));

test('an entrance picked from the list ends where the old one did, keeps the order, and touches nothing else', () => {
  const js = ownJs();
  assert.deepEqual([readMotion(js).in.motion, readMotion(js).in.ease, readMotion(js).out.motion], [null, 'expo', 'fade']);
  const all = offered(PIECES, 'in');
  assert.deepEqual(all, ['fade', 'rise', 'drop', 'slide-right', 'slide-left', 'wipe-right', 'wipe-left', 'pop', 'zoom', 'blur', 'type']);
  for (const motion of all) {
    const next = picked(js, 'in', { motion }, PIECES);
    const step = stepOf(next, 0);
    assert.equal(readMotion(next).in.motion, motion, `${motion} is read back`);
    assert.equal(putMotionText(next, ['in'], motionText(js, ['in'])), js, `${motion}: the rest of the file is as it was`);
    // What the entrance holds or measures is not its coming: it lands on the same numbers.
    const at = lands(step);
    assert.equal(at['.meter scaleX'], 0.42);
    assert.deepEqual(step.layers['.dot'], OWN.steps[0].layers['.dot'], 'the loop is kept');
    assert.deepEqual(step.layers['.held'], OWN.steps[0].layers['.held'], 'a part held back stays back');
    assert.equal(step.layers['.more'], undefined, 'a part a Next brings is not brought early');
    assert.equal(at['#f1 opacity'], 0.6, `${motion}: a dimmed line lands dimmed`);
    assert.equal(step.ease, 'expo.out', 'what is kept keeps the ease it leaned on');
    for (const then of ['fade', 'type']) assert.equal(lands(stepOf(picked(next, 'in', { motion: then }, PIECES), 0))['#f1 opacity'], 0.6, `${motion}, then ${then}: still dimmed`);
    for (const [name, value] of Object.entries(at)) if (/ (x|y)$/.test(name)) assert.equal(value, 0, name);
    const starts = ['.bar', '.panel', '#f0', '#f1'].map((s) => Object.values(step.layers[s])[0][0].time);
    assert.deepEqual(starts, [...starts].sort((a, b) => a - b), `${motion}: ${starts}`);
    assert.ok(starts[1] >= 0.2 && starts[2] >= 0.5, `${motion}: ${starts}`);
    const last = Math.max(1.6, ...Object.values(step.layers).flatMap((t) => Object.values(t).flat().map((k) => k.time)));
    assert.equal(step.duration, last, `${motion}: long enough for its motion and its call`);
    assert.deepEqual(step.calls, OWN.steps[0].calls);
  }
});

test('an exit takes everything it took, and leaves a later cue\'s part to that cue', () => {
  const js = ownJs();
  for (const motion of offered(PIECES, 'out')) {
    const next = picked(js, 'out', { motion }, PIECES);
    const { layers } = stepOf(next, -1);
    assert.equal(readMotion(next).out.motion, motion);
    assert.deepEqual(Object.keys(layers).sort(), ['#f0', '.bar', '.panel'], motion);
    for (const tracks of Object.values(layers)) assert.ok(tracks.opacity?.at(-1).value === 0 || /100%/.test(tracks.clipPath?.at(-1).value), `${motion} leaves something on screen`);
  }
  assert.ok(!offered(PIECES, 'out').includes('type'));
});

test('an entrance opens with what the exit moved put back, for the next Take of the same page', () => {
  const js = ownJs();
  const both = (motionIn, motionOut) => picked(picked(js, 'in', { motion: motionIn }, PIECES), 'out', { motion: motionOut }, PIECES);
  // Scale and slide are one transform: the runtime clears an exit's only where the entrance wrote none.
  const next = both('pop', 'drop');
  assert.deepEqual(stepOf(next, 0).layers['.panel'].y, [{ time: 0, value: 0 }]);
  assert.deepEqual([readMotion(next).in.motion, readMotion(next).out.motion], ['pop', 'drop']);
  assert.deepEqual(stepOf(both('wipe-right', 'drop'), 0).layers['.panel'].y, [{ time: 0, value: 0 }]);
  // Nothing to put back: the same track, or an exit that moves nothing. And no key is left behind.
  for (const text of [both('rise', 'drop'), both('pop', 'fade'), picked(next, 'out', { motion: 'fade' }, PIECES)]) {
    assert.ok(Object.values(stepOf(text, 0).layers).every((tracks) => !tracks.y || tracks.y.length === 2));
  }
  assert.equal(readMotion(picked(next, 'in', { motion: 'rise' }, PIECES)).in.motion, 'rise');
});

test('a part its stylesheet already moves or clips is never moved or clipped, and what cannot show is refused', () => {
  const js = ownJs();
  // Centred with a transform: no slide for the graphic, and the line in it fades instead.
  const centred = PIECES.map((p) => (p.selector === '.panel' ? { ...p, move: false, clip: false } : p));
  assert.deepEqual(offered(centred, 'in'), ['fade', 'blur', 'type']);
  assert.equal(picked(js, 'in', { motion: 'rise' }, centred), null);
  const line = PIECES.map((p) => (p.selector === '#f0' ? { ...p, move: false } : p));
  // The line fades, and where its old move landed is held: without it, the stylesheet would place it.
  const { layers } = stepOf(picked(js, 'in', { motion: 'rise' }, line), 0);
  assert.deepEqual(layers['#f0'].yPercent, [{ time: 0, value: 0 }]);
  assert.deepEqual(Object.keys(layers['#f0']), ['yPercent', 'opacity']);
  assert.deepEqual(offered([], 'in'), []);
  // Nothing to pick: no exit of its own, spans or carried motion of the editor's, a styled arrow, or data that is not JSON.
  assert.equal(readMotion(ownJs({ ...OWN, steps: OWN.steps.slice(0, 1) })).in, null);
  assert.equal(readMotion(ownJs({ ...OWN, steps: [{ ...OWN.steps[0], spans: {} }, OWN.steps[2]] })).in, null);
  assert.equal(readMotion(ownJs({ ...OWN, machine: { groups: [{ transitions: [{ trigger: 'lifecycle', event: 'stop', style: 'cut' }] }] } })).out, null);
  // A stinger: gone by itself a moment after it is in. A card that clears itself later is a card.
  const leaves = (after) => ownJs({ ...OWN, machine: { groups: [{ defaultPath: ['enter', 'out'], transitions: [{ from: 'enter', to: 'out', trigger: 'timer', after }] }] } });
  assert.deepEqual(readMotion(leaves(1.8)), { in: null, out: null });
  assert.equal(readMotion(leaves(6)).out.motion, 'fade');
  assert.deepEqual(readMotion("var NOACG_ANIM = { root: '.a', steps: [] };"), { in: null, out: null });
  for (const bad of [[], [{ ...PIECES[0], selector: 'a{}' }], [{ ...PIECES[0], selector: '</script>' }], [{ ...PIECES[0], opacity: 'x' }], 'no']) assert.equal(isMotionParts(bad), false);
  assert.equal(isMotionParts(PIECES), true);
  for (const name of ['.nimi-ylä', "[data-x='a']", '.md\\:x']) assert.equal(isMotionParts([piece(name, true)]), true, name);
});

test('an ease alone changes the curves and no key\'s moment or value, and swings only where there is room', () => {
  const js = ownJs();
  const next = picked(js, 'in', { ease: 'bounce' }, []);
  const bare = (step) => JSON.stringify(step.layers, (k, v) => (k === 'ease' ? undefined : v));
  assert.equal(bare(stepOf(next, 0)), bare(OWN.steps[0]));
  assert.deepEqual([motionName(readMotion(js).in), motionName(readMotion(next).in)], ['Custom, Sharp, slow end', 'Custom, Bounce']);
  const { layers } = stepOf(next, 0);
  assert.equal(layers['.bar'].scaleX[1].ease, 'bounce.out');
  assert.equal(layers['.panel'].opacity[1].ease, 'power2.out', 'an opacity does not flicker');
  assert.equal(layers['.meter'].scaleX[1].ease, undefined, 'a value is not a coming');
  // A track that goes in two moves takes the ease on both; only its arrival swings.
  const twice = ownJs({ ...OWN, steps: [{ ...OWN.steps[0], layers: { '#f0': { y: [key(0, 40), key(0.3, -10, 'expo.out'), key(0.6, 0)] } } }, ...OWN.steps.slice(1)] });
  const curves = (ease) => stepOf(picked(twice, 'in', { ease }, []), 0).layers['#f0'].y.map((k) => k.ease);
  assert.deepEqual([curves('linear'), curves('bounce')], [[undefined, 'none', 'none'], [undefined, 'power2.out', 'bounce.out']]);
  const jumps = ownJs({ ...OWN, steps: [{ ...OWN.steps[0], layers: { '#f0': { y: [key(0, 40), key(0.3, -10, 'steps(1)'), key(0.6, 0)] } } }, ...OWN.steps.slice(1)] });
  assert.equal(stepOf(picked(jumps, 'in', { ease: 'sine' }, []), 0).layers['#f0'].y[1].ease, 'steps(1)', 'a hard cut stays one');
  // A fade has nowhere to swing, and a bounce has no way out.
  const fade = picked(js, 'in', { motion: 'fade' }, PIECES);
  assert.ok(!readMotion(fade).in.eases.includes('bounce'));
  assert.equal(picked(fade, 'in', { ease: 'bounce' }, []), null);
  assert.equal(picked(js, 'out', { ease: 'bounce' }, []), null);
});

test('settled time at the end of an entrance is kept, so a card that clears itself does it when it did', () => {
  const js = ownJs({ ...OWN, steps: [{ ...OWN.steps[0], duration: 4 }, ...OWN.steps.slice(1)] });
  for (const motion of ['fade', 'zoom']) {
    const { duration, layers } = stepOf(picked(js, 'in', { motion }, PIECES), 0);
    const last = Math.max(1.6, ...Object.values(layers).flatMap((t) => Object.values(t).flat().map((k) => k.time)));
    assert.equal(Math.round((duration - last) * 1000), 2400, motion);
  }
});

test('in a browser: whatever is picked, the graphic stands where it stood, leaves from there, and comes back', async (t) => {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    return t.skip(`no Chromium to open the page in (${String(e.message).split('\n')[0]}); set NOACG_BROWSER to run this`);
  }
  const here = (p) => new URL(p, import.meta.url);
  const gsap = await fs.readFile(here('../../src/assets/gsap.min.js'), 'utf8');
  const fixture = await fs.readFile(here('fixtures/state-timer/js/template.js'), 'utf8');
  const runtime = fixture.slice(fixture.indexOf('// ---- The interpreter'));
  const calls = "function play() { gsap.killTweensOf('*'); buildInTimeline(); } function stop() { gsap.killTweensOf('*'); buildOutTimeline(); } function next() { return revealNextStep(); }\nfunction grow(t) { return gsap.fromTo(t, { x: 0, scaleX: 0 }, { x: 80, scaleX: 0.42, duration: 0.4 }); }\nfunction dim(t) { return gsap.fromTo(t, { opacity: 0 }, { opacity: 0.5, duration: 0.4 }); }";
  const page = async (css, html, js) => {
    const p = await browser.newPage();
    const doc = withFrameClient(`<!doctype html><html><head><style>.g{position:absolute;left:100px;top:200px;width:600px;height:200px;opacity:0}.p{position:absolute;left:0;top:0;width:400px;height:100px}.b{position:absolute;left:0;top:110px;width:200px;height:20px}${css}</style><script>${gsap}</script><script>${js}\n${runtime}\n${calls}</script></head><body><div class="g">${html}</div><script>addEventListener('message', (e) => { if (e.data && e.data.parts) window.told = e.data.parts; });</script></body></html>`, 'http://x.test');
    await p.route('**/*', (r) => r.fulfill({ contentType: 'text/html', body: doc }));
    await p.goto('http://x.test/');
    return p;
  };
  // Seen as it is drawn: where, how large, and through how much of itself and what holds it.
  const pose = (p) =>
    p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.g *')].map((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      const seen = Number(s.opacity) * Number(getComputedStyle(document.querySelector('.g')).opacity);
      const cut = /inset\(/.test(s.clipPath) && /(^|[ (])(100|[1-9]\d)%/.test(s.clipPath);
      const sharp = s.filter === 'none' || s.filter === 'blur(0px)';
      return [el.id || el.className, [r.x, r.y, r.width, r.height].map(Math.round).join(' ') + ` ${seen.toFixed(1)}${cut ? ' cut' : ''}${sharp ? '' : ' blurred'}`];
    })));
  const run = async (p, nexts) => {
    // The test's own clock, in even steps: nothing waits, and no step jumps over a motion.
    const clock = (ticks, tick) => p.evaluate(([n, by]) => {
      gsap.ticker.remove(gsap.updateRoot);
      window.at ??= gsap.globalTimeline.time();
      for (let i = 0; i < n; i++) gsap.updateRoot((window.at += by));
    }, [ticks, tick]);
    const settle = () => clock(150, 0.02);
    const out = {};
    await p.evaluate(() => play());
    await settle();
    out.rest = await pose(p);
    for (let i = 0; i < nexts; i++) {
      await p.evaluate(() => void next()); // It answers with a timeline, which would be waited for.
      await settle();
    }
    await p.evaluate(() => stop());
    await clock(1, 0.001);
    out.leaving = await pose(p);
    await settle();
    out.left = Object.entries(await pose(p)).filter(([, v]) => !/ (0\.0|.*cut)/.test(v));
    await p.evaluate(() => play());
    await settle();
    out.again = await pose(p);
    return out;
  };
  const step = (name, layers, more = {}) => ({ name, duration: 0.5, ease: 'power2.out', layers, ...more });
  const come = { opacity: [key(0, 0), key(0.5, 1)] };
  const go = { opacity: [key(0, 1), key(0.5, 0)] };
  const two = '<div class="p"></div><div class="b"></div>';
  const cases = [
    ['drawn at no width by the stylesheet', '.b{transform:scaleX(0)}', two, [step('In', { '.p': come, '.b': { scaleX: [key(0, 0), key(0.5, 1)] } }), step('Out', { '.g': go })]],
    ['clipped away by the stylesheet', '.b{clip-path:inset(0 100% 0 0)}', two, [step('In', { '.p': come, '.b': { clipPath: [key(0, 'inset(0 100% 0 0)'), key(0.5, 'inset(0 0% 0 0)')] } }), step('Out', { '.g': go })]],
    ['placed and blurred by the stylesheet', '.b{transform:translateY(40px);filter:blur(12px)}', two, [step('In', { '.p': come, '.b': { y: [key(0, 40), key(0.5, 0)], filter: [key(0, 'blur(12px)'), key(0.5, 'blur(0px)')] } }), step('Out', { '.g': go })]],
    ['held over the stylesheet with one key', '.b{transform:translateY(40px)}', two, [step('In', { '.p': come, '.b': { y: [key(0, 0)] } }), step('Out', { '.g': go })]],
    ['one element under two names', '#f0{position:absolute;top:10px}', '<div class="p"><span id="f0" class="name">Hello</span></div>', [step('In', { '.p': come, '#f0': { y: [key(0, 40), key(0.5, 0)] }, '.name': { opacity: [key(0, 0), key(0.5, 0.6)] } }), step('Out', { '.p': go })]],
    ['moved by a builder of its own', '', two, [step('In', { '.p': come }, { dynamics: [{ time: 0.1, build: 'grow', target: '.b' }] }), step('Out', { '.g': go })]],
    ['one part held back, one dimmed', '', two, [step('In', { '.p': { opacity: [key(0, 0), key(0.5, 0.6)] }, '.b': { opacity: [key(0, 0), key(0.5, 0)] } }), step('Out', { '.g': go })]],
    ['moved by a Next', '', two, [step('In', { '.p': come }), step('More', { '.p': { y: [key(0, 0), key(0.4, -60)] } }), step('Out', { '.g': go })]],
    ['a root with a ground', '.g{background:green}', '<div class="p">Text</div>', [step('In', { '.g': come }), step('Out', { '.g': go })]],
    ['the whole graphic at no size by the stylesheet', '.g{transform:scale(0)}', two, [step('In', { '.g': { scale: [key(0, 0), key(0.5, 1)] } }), step('Out', { '.g': go })]],
    ['the whole graphic clipped away by the stylesheet', '.g{clip-path:inset(0 100% 0 0)}', two, [step('In', { '.g': { clipPath: [key(0, 'inset(0 100% 0 0)'), key(0.5, 'inset(0 0% 0 0)')] } }), step('Out', { '.g': go })]],
    ['a graphic its entrance leaves see-through', '', two, [step('In', { '.g': { opacity: [key(0, 0), key(0.5, 0.6)] } }), step('Out', { '.g': { opacity: [key(0, 0.6), key(0.5, 0)] } })]],
    ['shown by the graphic\'s own code', '.b{opacity:0}.b.on{opacity:1}', '<div class="p"></div><div class="b on"></div>', [step('In', { '.p': come, '.b': { opacity: [key(0, 0), key(0.1, 0)] } }), step('Out', { '.g': go })]],
    ['a centred root that moves', '.g{left:50%}', two, [step('In', { '.g': { xPercent: [key(0, -50)], y: [key(0, 40), key(0.5, 0)] } }), step('Out', { '.g': { y: [key(0, 0), key(0.5, 80)], ...go } })]],
    ['faded by a builder of its own', '', two, [step('In', { '.p': come }, { dynamics: [{ time: 0.1, build: 'dim', target: '.b' }] }), step('Out', { '.g': go })]],
    ['one name for two parts, one of them with its own', '', '<div class="p all"></div><div class="b all"></div><div id="f0" style="position:absolute;top:150px">x</div>', [step('In', { '.p': { y: [key(0, 30), key(0.5, 0)] }, '.all': { opacity: [key(0, 0), key(0.5, 0.5)] } }), step('Out', { '.g': go })]],
    ['brought by a Next under another name', '', `${two}<div id="more" class="m" style="position:absolute;top:140px;width:100px;height:40px"></div>`, [step('In', { '.p': come }), step('More', { '.m': come }, { reveals: ['.m'] }), step('Out', { '.g': go })]],
    ['moved by a Next under another name', '', '<div id="panel" class="p"></div>', [step('In', { '.p': come }), step('More', { '#panel': { y: [key(0, 0), key(0.4, -60)] } }), step('Out', { '.g': go })]],
    ['a badge above its panel', '#f0{position:absolute;top:-70px;width:100px;height:40px}', '<div class="p"><span id="f0">1</span></div>', [step('In', { '.p': come }), step('Out', { '.p': go })]],
  ];
  try {
    for (const [name, css, html, steps] of cases) {
      const js = `var NOACG_ANIM = ${JSON.stringify({ version: 2, root: '.g', speed: 1, steps }, null, 2)};\n`;
      const first = await page(css, html, js);
      await first.evaluate(() => window.postMessage({ noacgPreview: 1, select: null }, '*'));
      await first.waitForFunction(() => window.told);
      const parts = JSON.parse(JSON.stringify(await first.evaluate(() => window.told)));
      const was = await run(first, steps.length - 2);
      await first.close();
      assert.ok(isMotionParts(parts), name);
      const picks = ['in fade', 'in rise', 'in pop', 'in wipe-right', 'in blur', 'out fade', 'out drop', 'out wipe-left'].map((p) => p.split(' ')).filter(([phase, motion]) => offered(parts, phase).includes(motion));
      await Promise.all(picks.map(async ([phase, motion]) => {
        const next = await page(css, html, picked(js, phase, { motion }, parts));
        const now = await run(next, steps.length - 2);
        const what = `${name}: ${phase} ${motion}`;
        assert.deepEqual({ rest: now.rest, leaving: now.leaving }, { rest: was.rest, leaving: was.leaving }, what);
        // This runtime leaves what a Next moved where it was, and a pick may put it back.
        assert.ok([was.again, was.rest].some((pose) => isDeepStrictEqual(pose, now.again)), `${what}, second Play: ${JSON.stringify(now.again)}`);
        assert.deepEqual(now.left, [], `${what} leaves something on screen`);
      }));
      if (name.startsWith('shown by')) assert.equal(stepOf(picked(js, 'out', { motion: 'fade' }, parts), -1).layers['.g'].opacity.at(-1).value, 0, 'it fades with the root');
      if (name.startsWith('a badge')) assert.ok(!offered(parts, 'in').includes('wipe-right'), 'a wipe would cut the badge off');
      if (name.startsWith('a root')) assert.equal(stepOf(picked(js, 'out', { motion: 'rise' }, parts), -1).layers['.g'].opacity.at(-1).value, 0, 'the ground fades, it is not cut');
    }
  } finally {
    for (const p of browser.contexts().flatMap((c) => c.pages())) await p.close();
  }
});

test('in a browser: an animation picked in Tune plays at once, reaches status, and undo puts back every byte', async (t) => {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    return t.skip(`no Chromium to open the page in (${String(e.message).split('\n')[0]}); set NOACG_BROWSER to run this`);
  }
  const dir = await writePackage();
  const file = path.join(dir, 'js', 'template.js');
  // The panel's frame counts each Play and Stop on the page itself: this graphic has no runtime.
  const data = {
    version: 2, root: '.graphic', speed: 1,
    steps: [
      { name: 'Enter', duration: 0.4, ease: 'expo.out', layers: { '#f0': { rotation: [key(0, 20), key(0.4, 0)] } } },
      { name: 'Out', duration: 0.2, ease: 'power2.in', layers: { '#f0': { opacity: [key(0, 1), key(0.2, 0)] } } },
    ],
  };
  const js = `var NOACG_ANIM = ${JSON.stringify(data, null, 2)};\nvar SPXGCTemplateDefinition = { DataFields: [{ field: 'f0', title: 'Name' }] };\n${JS.slice(JS.indexOf('function update'))}`;
  await fs.writeFile(file, js);
  await fs.writeFile(path.join(dir, 'css', 'template.css'), `${CSS}\n#f0 { display: inline-block; }\n`);
  const running = await preview(dir);
  const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  const status = async () => (await previewStatus(running.record)).tuned;
  try {
    await page.goto(running.url);
    await page.locator('[data-tab="tune"]').click();
    const motion = page.locator('[data-key="@in:motion"]');
    await motion.waitFor();
    assert.equal(await motion.locator('option:checked').textContent(), 'Custom');
    const onAir = page.frameLocator('#graphic').locator('body[data-state="on"]');
    assert.equal(await onAir.count(), 0, 'off air until something is picked');

    await motion.selectOption('rise');
    await onAir.waitFor();
    assert.equal(readMotion(await fs.readFile(file, 'utf8')).in.motion, 'rise');
    await until(async () => (await motion.inputValue()) === 'rise', 'the row does not show the pick');
    assert.equal(await motion.locator('option', { hasText: 'Custom' }).count(), 0);
    await page.locator('[data-key="@in:ease"]').selectOption('elastic');
    await until(async () => readMotion(await fs.readFile(file, 'utf8')).in.ease === 'elastic', 'the ease did not reach the file');
    await onAir.waitFor();

    // An Out is seen leaving, and the graphic comes back for the next pick.
    await page.locator('[data-key="@out:motion"]').selectOption('wipe-left');
    await page.frameLocator('#graphic').locator('body[data-state="off"]').waitFor();
    await onAir.waitFor();

    const tuned = (await status()).map(({ name, file: where, from, to }) => [name, where, from, to]);
    assert.deepEqual(tuned, [['in animation', 'js/template.js', 'Custom, Sharp, slow end', 'Slide up, Spring'], ['out animation', 'js/template.js', 'Fade, Smooth', 'Wipe left, Smooth']], 'what the agent reads');

    for (let i = 0; i < 3; i++) {
      await page.locator('#undo:not(:disabled)').click();
      const left = 2 - i;
      await until(async () => (await (await fetch(`${running.url}tune`)).json()).undo === left, 'undo did not step back');
    }
    assert.equal(await fs.readFile(file, 'utf8'), js, 'every byte is back');
    await until(async () => (await motion.locator('option:checked').textContent()) === 'Custom', 'the graphic\'s own animation is not shown again');
    assert.deepEqual(errors, [], 'nothing failed in the console');
  } finally {
    await page.close();
  }
});

test('in a browser: Tune plays the graphic, and a button with nothing to do looks idle', async (t) => {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    return t.skip(`no Chromium to open the page in (${String(e.message).split('\n')[0]}); set NOACG_BROWSER to run this`);
  }
  // What a graphic from NoaCG says of its own steps (src/blocks/animationRuntime.ts).
  const machine = (path) => `
function revealNextStep() { return null; }
// next(): SPX Continue
function next() {
  return (typeof revealNextStep === 'function') ? revealNextStep() : null;
}
var noacgMachine = { groups: [{ id: 'main', initial: 'off', defaultPath: ${JSON.stringify(path)}, transitions: [{ from: 'off', to: 'enter', trigger: 'lifecycle', event: 'play' }] }] };
`;
  const dir = await writePackage();
  const script = path.join(dir, 'js', 'template.js');
  await fs.writeFile(script, JS + machine(['enter', 'out']));
  const running = await preview(dir);
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  try {
    await page.goto(running.url);
    const graphic = page.frameLocator('#graphic');
    const panel = page.frameLocator('#panel');
    const dimmed = (id) => panel.locator(id).evaluate((el) => getComputedStyle(el).opacity !== '1');

    // Every background is inside even a slim pane.
    for (const button of await page.locator('[data-ground]').all()) {
      const box = await button.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= 420, `a background button ends at ${box.x + box.width}`);
    }

    // One step: Next goes nowhere. An edit that gives the graphic a second step brings it back.
    await until(() => panel.locator('#next').isDisabled(), 'Next looks usable on a graphic with one step');
    assert.equal(await panel.locator('#play').isDisabled(), false);
    await fs.writeFile(script, JS + machine(['enter', 'more', 'out']));
    await until(async () => !(await panel.locator('#next').isDisabled()), 'Next stayed off on a graphic with two steps');
    // A next() of the graphic's own may do anything, so its button stays.
    await fs.writeFile(script, JS + machine(['enter', 'out']));
    await until(() => panel.locator('#next').isDisabled(), 'Next did not go idle again');
    await fs.writeFile(script, `${JS + machine(['enter', 'out'])}\nfunction next() { update({ f0: 'Next' }); }\n`);
    await until(async () => !(await panel.locator('#next').isDisabled()), 'a graphic with its own next() lost its button');

    // Live: Update has nothing to send, until live is off or the panel holds an edit back.
    assert.equal(await dimmed('#update'), true);
    assert.equal(await panel.locator('#update').isDisabled(), false, 'and it can still be pressed');
    await panel.locator('#live').uncheck();
    await until(async () => !(await dimmed('#update')), 'Update is idle with live off');
    assert.equal(await panel.locator('#update').getAttribute('title'), 'Push the values', 'with its own title back');
    await panel.locator('#live').check();
    await until(() => dimmed('#update'), 'Update is not idle with live on');
    await panel.locator('.staged-chip').evaluate((el) => (el.style.display = 'inline'));
    await until(async () => !(await dimmed('#update')), 'Update is idle while an edit waits');

    // Play from Tune is the panel's own Play: the typed name goes with it, and it outlasts a reload.
    await panel.locator('#name').fill('Tuned');
    await page.locator('[data-tab="tune"]').click();
    await page.locator('[data-press="play"]:not(:disabled)').click();
    await graphic.locator('body[data-state="on"]').waitFor();
    assert.equal(await graphic.locator('#f0').textContent(), 'Tuned');
    await fs.writeFile(path.join(dir, 'css', 'template.css'), `${CSS}\n.graphic { letter-spacing: 7px; }\n`);
    await until(() => graphic.locator('.graphic').evaluate((el) => getComputedStyle(el).letterSpacing === '7px'), 'the edit did not show');
    await graphic.locator('body[data-state="on"]').waitFor();
    await page.locator('[data-press="stop"]').click();
    await graphic.locator('body[data-state="off"]').waitFor();

    // What a click is for is said until something is selected.
    assert.equal(await page.locator('#point').isVisible(), true);
    await page.locator('[data-press="play"]').click();
    await graphic.locator('#f0').click();
    await page.locator('#selected').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#point').isVisible(), false);
    await page.locator('#selected').click();
    await page.locator('#point').waitFor({ state: 'visible' });
    assert.deepEqual(errors, [], 'nothing failed in the console');
  } finally {
    await page.close();
  }
});

test('in a browser: a control changes the playing graphic at once, the file when it is let go, and undo steps back', async (t) => {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    return t.skip(`no Chromium to open the page in (${String(e.message).split('\n')[0]}); set NOACG_BROWSER to run this`);
  }
  const dir = await writePackage();
  const cssFile = path.join(dir, 'css', 'template.css');
  const css = () => fs.readFile(cssFile, 'utf8');
  const running = await preview(dir);
  const page = await browser.newPage({ viewport: { width: 900, height: 800 } });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  try {
    await page.goto(running.url);
    const graphic = page.frameLocator('#graphic');
    const inGraphic = (name) => graphic.locator('html').evaluate((el, n) => getComputedStyle(el).getPropertyValue(n).trim(), name);
    const sameDocument = () => graphic.locator('html').evaluate(() => window.noacgTestMark === true);
    await page.locator('[data-tab="tune"]').click();
    await page.locator('[data-key="gap:range"]').waitFor();
    await graphic.locator('html').evaluate(() => (window.noacgTestMark = true));

    // Every value of the contract has a row; the one that is neither a colour nor a number has no control.
    assert.deepEqual(await page.locator('#tune-rows .row code').allTextContents(), ['left', 'bottom', '--accent', '--panel-bg', '--font-heading', '--scale', '--gap']);
    assert.deepEqual(await page.locator('#tune-rows .what span').allTextContents(), ['From the left edge', 'From the bottom edge', 'Accent colour', 'Panel background', 'Font', 'Size', 'Gap', 'Motion speed']);
    assert.equal(await page.locator('#tune-rows .row').count(), 8, 'five values, the position pair and the motion speed');
    assert.equal(await page.locator('#tune-rows .row').nth(4).locator('input').count(), 0);
    assert.equal(await page.locator('#undo').isDisabled(), true);

    // Held: the graphic shows it, the file does not have it yet.
    const gap = page.locator('[data-key="gap:range"]');
    await gap.evaluate((el) => {
      el.value = '40';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await until(async () => (await inGraphic('--gap')) === '40px', 'the graphic did not follow the control');
    assert.equal(await page.locator('[data-key="gap:box"]').inputValue(), '40');
    assert.equal(await css(), CSS, 'nothing is written while the control is held');
    // Let go: the file has it, and the graphic was not reloaded to show it.
    await gap.evaluate((el) => el.dispatchEvent(new Event('change', { bubbles: true })));
    await until(async () => (await css()) === CSS.replace('--gap: 12px;', '--gap: 40px;'), 'the value did not reach the file');
    await page.locator('#edited').waitFor({ state: 'visible' });
    await page.locator('#undo:not(:disabled)').waitFor();
    assert.equal(await sameDocument(), true, 'the graphic kept playing through the write');

    // A colour keeps its alpha, and is written as it was written.
    await page.locator('[data-key="panel-bg:color"]').fill('#ff0000');
    await until(async () => (await css()).includes('--panel-bg: rgba(255, 0, 0, 0.94);  /* the panel behind the text */'), 'the colour lost its alpha or its place');
    assert.equal(await inGraphic('--panel-bg'), 'rgba(255, 0, 0, 0.94)');
    await page.locator('[data-key="accent:color"]').fill('#00ff88');
    await until(async () => (await css()).includes('--accent: #00ff88;'), 'a hex colour did not stay hex');
    assert.equal(await page.locator('[data-key="accent:alpha"]').count(), 0, 'a plain hex has no opacity to offer');

    // The number box takes a typed value, past what the slider reaches.
    const scale = page.locator('[data-key="scale:box"]');
    await scale.fill('4.5');
    await scale.blur();
    await until(async () => (await css()).includes('--scale: 4.5;'), 'the typed value did not reach the file');

    // Motion speed: the file, and the playing graphic's own data for its next Take.
    const speed = page.locator('[data-key="@speed:box"]');
    await speed.fill('2');
    await speed.blur();
    await until(async () => readSpeed(await fs.readFile(path.join(dir, 'js', 'template.js'), 'utf8')) === 2, 'the speed did not reach the script');
    assert.equal(await graphic.locator('html').evaluate(() => window.NOACG_ANIM.speed), 2);
    assert.equal(await sameDocument(), true);

    // The agent lifts a new value into the contract: its control is there after the reload, no restart.
    await fs.writeFile(cssFile, (await css()).replace('--gap: 40px;', '--gap: 40px;\n  --radius: 8px;  /* corner radius */'));
    await page.locator('[data-key="radius:range"]').waitFor();
    assert.equal(await page.locator('#tune-rows .row').nth(7).locator('.what span').textContent(), 'Corner radius');
    await until(async () => !(await sameDocument()), 'an edit from outside reloads the graphic');
    assert.equal(await inGraphic('--gap'), '40px', 'and the reloaded graphic reads the tuned file');

    // Undo, newest first: the speed, the typed scale, both colours, the gap.
    const undo = page.locator('#undo');
    await undo.click();
    await until(async () => readSpeed(await fs.readFile(path.join(dir, 'js', 'template.js'), 'utf8')) === 1, 'undo did not restore the speed');
    await undo.click();
    await until(async () => (await css()).includes('--scale: 1;'), 'undo did not restore the scale');
    await until(async () => (await inGraphic('--scale')) === '1', 'the graphic did not show the undone value');
    assert.equal(await scale.inputValue(), '1');
    for (const restored of ['--accent: #f6a623;', '--panel-bg: rgba(12, 60, 110, 0.94);', '--gap: 12px;']) {
      await undo.click();
      await until(async () => (await css()).includes(restored), `undo did not restore ${restored}`);
    }
    await page.locator('#undo:disabled').waitFor();
    assert.equal(await css(), CSS.replace('--gap: 12px;', '--gap: 12px;\n  --radius: 8px;  /* corner radius */'), 'every tuned byte is back, and the agent\'s line is kept');
    assert.deepEqual(errors, [], 'nothing failed in the console');
  } finally {
    await page.close();
  }
});

test('in a browser: a number is typed whole when the change before it comes back under it', async (t) => {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    return t.skip(`no Chromium to open the page in (${String(e.message).split('\n')[0]}); set NOACG_BROWSER to run this`);
  }
  const dir = await writePackage();
  const running = await preview(dir);
  const page = await browser.newPage({ viewport: { width: 900, height: 800 } });
  try {
    await page.goto(running.url);
    await page.locator('[data-tab="tune"]').click();
    const speed = page.locator('[data-key="@speed:box"]');
    await speed.waitFor();

    // The rows are read again after each change. That answer is held until the person is in the
    // next box, so the rows are redrawn there every time and not only on a slow machine.
    let answer;
    let held;
    await page.route('**/tune', async (route) => {
      if (route.request().method() === 'GET') await held;
      await route.continue();
    });
    const change = async (value) => {
      held = new Promise((resolve) => (answer = resolve));
      const asked = page.waitForRequest((r) => r.method() === 'GET' && r.url().endsWith('/tune'));
      await page.locator('[data-key="scale:box"]').fill(value);
      await page.locator('[data-key="scale:box"]').blur();
      await asked;
    };
    const arrive = async () => {
      const answered = page.waitForResponse((r) => r.request().method() === 'GET' && r.url().endsWith('/tune'));
      answer();
      await (await answered).finished();
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
    };
    const script = async () => readSpeed(await fs.readFile(path.join(dir, 'js', 'template.js'), 'utf8'));

    // In the box and nothing typed yet: the selection stays, and Undo already knows of the change.
    await change('4.5');
    await speed.selectText();
    await arrive();
    assert.equal(await page.locator('#undo').isDisabled(), false);
    await page.keyboard.type('2');
    await page.keyboard.press('Enter');
    await until(async () => (await script()) === 2, 'the speed did not reach the script');

    // Half typed: the rest goes after it, and nothing is written until it is let go.
    await change('5');
    await speed.selectText();
    await page.keyboard.type('1');
    // Another window comes to the front: the box says it lost the focus and is still the active one.
    await speed.evaluate((box) => box.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    await arrive();
    assert.equal(await script(), 2, 'a half-typed number was written');
    await page.keyboard.type('.5');
    assert.equal(await speed.inputValue(), '1.5');
    await speed.evaluate((box) => box.setAttribute('data-before', ''));
    await speed.blur();
    await until(async () => (await script()) === 1.5, 'the typed number did not reach the script');
    await until(async () => (await page.locator('[data-before]').count()) === 0, 'the rows did not catch up');
  } finally {
    await page.close();
  }
});

test('in a browser: a click selects an element with an outline that stays on it, and status says what it is', async (t) => {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    return t.skip(`no Chromium to open the page in (${String(e.message).split('\n')[0]}); set NOACG_BROWSER to run this`);
  }
  const dir = await writePackage();
  // A graphic that declares its field, as a real one does, and has an element with no id.
  const declared = GRAPHIC.replace('<span id="f0">Name</span>', '<span id="f0">Ada Lovelace</span><p><em class="plain">live</em></p><img id="f1" src="img/a.png" alt=""><svg width="40" height="40"><image id="f2" href="img/b.png" width="40" height="40"/></svg>').replace(
    '</head>',
    '<script>window.SPXGCTemplateDefinition = { DataFields: [{ field: "f0", ftype: "textfield", title: "Name", value: "Ada Lovelace" }, { field: "f1", ftype: "filelist", title: "Photo", value: "img/a.png" }, { field: "f2", ftype: "filelist", title: "Logo", value: "img/b.png" }] };</script></head>',
  );
  await fs.writeFile(path.join(dir, 'mini.html'), declared);
  // The pictures its two picture fields show, and the one the second is changed to.
  const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  await fs.mkdir(path.join(dir, 'img'), { recursive: true });
  for (const name of ['a.png', 'b.png', 'c.png']) await fs.writeFile(path.join(dir, 'img', name), dot);
  const running = await preview(dir);
  const status = () => previewStatus(running.record);
  const page = await browser.newPage({ viewport: { width: 900, height: 800 } });
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  try {
    await page.goto(running.url);
    const graphic = page.frameLocator('#graphic');
    const name = graphic.locator('#f0');
    await name.waitFor();
    // The two boxes are the preview's own; the first is the selection.
    const outline = graphic.locator('[data-noacg-preview]').first();
    /** How far the outline is from the element it should sit on, as the person sees both. */
    const off = async () => {
      const [a, b] = await Promise.all([name.boundingBox(), outline.boundingBox()]);
      return a && b ? Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height)) : Infinity;
    };

    // What the graphic shows is known before anything is clicked.
    // (The little panel of this test sends its own value as soon as it finds the graphic.)
    await until(async () => { const shown = await name.textContent(); return shown !== '' && (await status()).fields?.f0 === shown; }, 'the field value did not reach status');
    assert.equal((await status()).selected, null);
    assert.equal(await page.locator('#selected').isHidden(), true);
    // A picture field shows an address, in an HTML picture and in an SVG one, and a new one is noticed.
    assert.deepEqual([(await status()).fields.f1, (await status()).fields.f2], ['img/a.png', 'img/b.png']);
    await graphic.locator('#f2').evaluate((el) => el.setAttribute('href', 'img/c.png'));
    await until(async () => (await status()).fields.f2 === 'img/c.png', 'a changed SVG picture did not reach status');

    await name.click();
    await until(async () => (await status()).selected?.selector === '#f0', 'the click did not reach status');
    const selected = (await status()).selected;
    assert.deepEqual([selected.tag, selected.text, selected.field], ['span', await name.textContent(), { id: 'f0', title: 'Name' }]);
    assert.match(selected.html, /^<span id="f0"/);
    assert.ok(selected.box.width > 0 && selected.box.height > 0, 'where it is, in the graphic\'s own pixels');
    assert.equal(await page.locator('#selected-name').textContent(), 'Name', 'the page names what is selected');
    await until(async () => (await off()) < 1.5, 'the outline is not on the element');

    // Through a resize of the pane, both ways.
    for (const size of [{ width: 520, height: 700 }, { width: 1500, height: 900 }]) {
      await page.setViewportSize(size);
      await until(async () => (await off()) < 1.5, `the outline left the element at ${size.width} wide`);
      assert.ok((await outline.boundingBox()).width > 20, 'and it is still drawn');
    }

    // Through an edit that reloads the graphic: the same element, found again.
    await graphic.locator('html').evaluate(() => (window.noacgTestMark = true));
    await fs.writeFile(path.join(dir, 'css', 'template.css'), `${CSS}\n#f0 { letter-spacing: 6px; }\n`);
    await until(async () => !(await graphic.locator('html').evaluate(() => window.noacgTestMark === true)), 'the edit did not reload the graphic');
    await until(async () => (await off()) < 1.5, 'the outline was lost in the reload');
    assert.equal((await status()).selected.selector, '#f0');

    // An element with no id is found by where it is; the field it belongs to is still named.
    await graphic.locator('.plain').click();
    await until(async () => (await status()).selected?.tag === 'em', 'the second click did not replace the first');
    const plain = (await status()).selected;
    assert.equal(plain.field, null);
    assert.equal(await graphic.locator(plain.selector).count(), 1, `"${plain.selector}" finds one element`);
    assert.equal(await graphic.locator(plain.selector).textContent(), 'live');

    // Cleared from the page, and by a click on the same element.
    await page.locator('#selected').click();
    await until(async () => (await status()).selected === null, 'the page did not clear the selection');
    assert.equal(await outline.isVisible(), false);
    await name.click();
    await until(async () => (await status()).selected?.selector === '#f0', 'selecting again failed');
    await name.click();
    await until(async () => (await status()).selected === null, 'a second click did not clear it');
    assert.equal(await page.locator('#selected').isHidden(), true);

    // An edit that removes the selected element leaves nothing selected.
    await graphic.locator('.plain').click();
    await until(async () => (await status()).selected?.tag === 'em', 'selecting again failed');
    await fs.writeFile(path.join(dir, 'mini.html'), declared.replace('<p><em class="plain">live</em></p>', ''));
    await until(async () => (await status()).selected === null, 'a selection of an element that is gone was kept');
    assert.deepEqual(errors, [], 'nothing failed in the console');
  } finally {
    await page.close();
  }
});

test('in a browser: the graphic stays in its frame, a second page shows the same selection, and a held key loses no step', async (t) => {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    return t.skip(`no Chromium to open the page in (${String(e.message).split('\n')[0]}); set NOACG_BROWSER to run this`);
  }
  // Somewhere else on the network, as far as the graphic is concerned.
  const asked = [];
  const elsewhere = http.createServer((req, res) => {
    asked.push(req.url);
    res.end('elsewhere');
  });
  await new Promise((resolve) => elsewhere.listen(0, '127.0.0.1', resolve));
  const foreign = `http://127.0.0.1:${elsewhere.address().port}`;

  const dir = await writePackage();
  // A graphic that tries, on the very click the preview uses to select, everything a frame can do
  // to the window around it, and to stay behind after the preview has stopped.
  const hostile = GRAPHIC.replace(
    '</head>',
    `<script>
window.SPXGCTemplateDefinition = { DataFields: [{ field: "f0", ftype: "textfield", title: "Name", value: "Name" }] };
window.tried = {};
document.addEventListener('click', function () {
  try { window.top.location = '${foreign}/top'; window.tried.top = 'no error'; } catch (e) { window.tried.top = 'refused'; }
  try { window.tried.popup = window.open('${foreign}/popup') ? 'opened' : 'refused'; } catch (e) { window.tried.popup = 'refused'; }
});
navigator.serviceWorker.register('/js/template.js').then(function () { window.tried.worker = 'registered'; }, function () { window.tried.worker = 'refused'; });
</script></head>`,
  );
  await fs.writeFile(path.join(dir, 'mini.html'), hostile);
  const running = await preview(dir);
  const status = () => previewStatus(running.record);
  const context = await browser.newContext({ viewport: { width: 900, height: 800 } });
  const page = await context.newPage();
  const second = await context.newPage();
  try {
    await page.goto(running.url);
    await second.goto(running.url);
    const graphic = page.frameLocator('#graphic');
    const name = graphic.locator('#f0');
    await name.waitFor();
    await until(async () => (await status()).open === 2, 'two pages are open');

    await name.click();
    await until(async () => (await status()).selected?.selector === '#f0', 'the click did not select');
    const tried = await graphic.locator('html').evaluate(() => window.tried);
    assert.deepEqual([tried.popup, tried.worker], ['refused', 'refused']);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(page.url(), running.url, 'the page is where it was');
    assert.equal(context.pages().length, 2, 'no window was opened');
    assert.deepEqual(asked, [], 'nothing left for another host');

    // The other page draws the same selection, and names it.
    await second.locator('#selected').waitFor({ state: 'visible' });
    assert.equal(await second.locator('#selected-name').textContent(), 'Name');
    const outline = second.frameLocator('#graphic').locator('[data-noacg-preview]').first();
    await until(async () => ((await outline.boundingBox())?.width ?? 0) > 20, 'the second page did not draw the selection');
    // What the second page goes on to show does not undo the click made in the first.
    for (let i = 0; i < 3; i++) {
      await second.frameLocator('#panel').locator('#name').fill(`Guest ${i}`);
      await second.frameLocator('#panel').locator('#update').click();
      await until(async () => (await name.textContent()) === `Guest ${i}`, 'the update did not reach the first page');
      assert.equal((await status()).selected?.selector, '#f0', `after update ${i}`);
    }
    // Cleared in the second page, it is cleared in the first.
    await second.locator('#selected').click();
    await page.locator('#selected').waitFor({ state: 'hidden' });
    assert.equal((await status()).selected, null);

    // A key held down on a slider is a write per step, and every step lands.
    await page.locator('[data-tab="tune"]').click();
    const gap = page.locator('[data-key="gap:range"]');
    await gap.focus();
    for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight');
    const cssFile = path.join(dir, 'css', 'template.css');
    await until(async () => (await fs.readFile(cssFile, 'utf8')).includes('--gap: 24px;'), 'the twelve steps did not all reach the file');
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(await page.locator('[data-key="gap:range"]').inputValue(), '24');
    assert.ok((await fs.readFile(cssFile, 'utf8')).includes('--gap: 24px;'), 'and it stayed there');
    // A typed number is kept as typed.
    const scale = page.locator('[data-key="scale:box"]');
    await scale.fill('1.125');
    await scale.press('Enter');
    await until(async () => (await fs.readFile(cssFile, 'utf8')).includes('--scale: 1.125;'), 'the typed value was rounded or lost');
  } finally {
    await context.close();
    await new Promise((resolve) => elsewhere.close(resolve));
  }
});

test('in a browser: a slider dragged with the mouse shows each position at once and writes only the one it is let go on', async (t) => {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    return t.skip(`no Chromium to open the page in (${String(e.message).split('\n')[0]}); set NOACG_BROWSER to run this`);
  }
  const dir = await writePackage();
  const cssFile = path.join(dir, 'css', 'template.css');
  const css = () => fs.readFile(cssFile, 'utf8');
  const running = await preview(dir);
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  try {
    await page.goto(running.url);
    const graphic = page.frameLocator('#graphic');
    const inGraphic = (name) => graphic.locator('html').evaluate((el, n) => getComputedStyle(el).getPropertyValue(n).trim(), name);
    await page.locator('[data-tab="tune"]').click();
    const gap = page.locator('[data-key="gap:range"]');
    await gap.waitFor();
    await graphic.locator('html').evaluate(() => (window.noacgTestMark = true));
    await gap.scrollIntoViewIfNeeded();
    const box = await gap.boundingBox();
    const y = box.y + box.height / 2;
    /** Where along the slider a share of its length is, as the pointer sees it. */
    const at = (share) => box.x + box.width * share;

    // Pressed on the track and held: the graphic follows the pointer, the file waits.
    await page.mouse.move(at(0.3), y);
    await page.mouse.down();
    const seen = new Set();
    for (const share of [0.4, 0.55, 0.7, 0.62]) {
      await page.mouse.move(at(share), y, { steps: 4 });
      const held = await gap.inputValue();
      await until(async () => (await inGraphic('--gap')) === `${held}px`, `the graphic did not follow the drag to ${held}`);
      assert.equal(await page.locator('[data-key="gap:box"]').inputValue(), held, 'the number beside the slider follows too');
      assert.equal(await css(), CSS, 'nothing is written while the button is down');
      seen.add(held);
    }
    assert.ok(seen.size >= 3, `the drag passed through several values (${[...seen].join(', ')})`);

    // Let go: one write, of the value the slider rests on, and the graphic was not reloaded.
    const rest = await gap.inputValue();
    await page.mouse.up();
    await until(async () => (await css()) === CSS.replace('--gap: 12px;', `--gap: ${rest}px;`), 'the value it was let go on did not reach the file');
    assert.notEqual(rest, '12');
    assert.equal(await graphic.locator('html').evaluate(() => window.noacgTestMark === true), true, 'the graphic kept playing');
    const status = await previewStatus(running.record);
    assert.deepEqual(status.tuned.map((c) => [c.name, c.from, c.to]), [['--gap', '12px', `${rest}px`]], 'one change, not one per position');

    // One Undo is the whole drag.
    await page.locator('#undo:not(:disabled)').click();
    await until(async () => (await css()) === CSS, 'undo did not put the value back');
    await page.locator('#undo:disabled').waitFor();
  } finally {
    await page.close();
  }
});

test('in a browser: the position pair moves the graphic the way its anchor says, outlasts a Take, and writes only its number', async (t) => {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    return t.skip(`no Chromium to open the page in (${String(e.message).split('\n')[0]}); set NOACG_BROWSER to run this`);
  }
  const dir = await writePackage();
  const cssFile = path.join(dir, 'css', 'template.css');
  const css = () => fs.readFile(cssFile, 'utf8');
  // Anchored right and to the vertical middle, as zoneDecls writes those zones.
  const placed = CSS.replace('left: 80px; bottom: 80px;', 'right: 80px; top: calc(50% + 0px); transform: translateY(-50%);');
  await fs.writeFile(cssFile, placed);
  const running = await preview(dir);
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  try {
    await page.goto(running.url);
    const graphic = page.frameLocator('#graphic');
    const where = () => graphic.locator('.graphic').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y) };
    });
    await page.locator('[data-tab="tune"]').click();
    const across = page.locator('[data-key="@x:range"]');
    await across.waitFor();
    assert.deepEqual(await page.locator('#tune-rows .row code').allTextContents(), ['right', 'top', '--accent', '--panel-bg', '--font-heading', '--scale', '--gap']);
    assert.deepEqual(await page.locator('#tune-rows .row .what span').nth(0).textContent(), 'From the right edge');
    await graphic.locator('html').evaluate(() => (window.noacgTestMark = true));
    const start = await where();

    // Dragged up from the right edge: the graphic moves left at once, and the file waits.
    await across.scrollIntoViewIfNeeded();
    const box = await across.boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * (80 / 1280), y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * (240 / 1280), y, { steps: 6 });
    const held = Number(await across.inputValue());
    assert.ok(held > 150, `the slider moved (${held})`);
    await until(async () => (await where()).x === start.x - (held - 80), 'the graphic did not move left by what the slider says');
    assert.equal(await css(), placed, 'nothing is written while the button is down');
    await page.mouse.up();
    await until(async () => (await css()) === placed.replace('right: 80px;', `right: ${held}px;`), 'only the number was written');
    assert.equal(await graphic.locator('html').evaluate(() => window.noacgTestMark === true), true, 'the graphic was not reloaded');

    // Down from the middle, typed: the graphic moves down, and only the number inside calc() changes.
    await page.locator('[data-key="@y:box"]').fill('60');
    await page.locator('[data-key="@y:box"]').press('Enter');
    await until(async () => (await where()).y === start.y + 60, 'the graphic did not move down');
    await until(async () => (await css()) === placed.replace('right: 80px;', `right: ${held}px;`).replace('calc(50% + 0px)', 'calc(50% + 60px)'), 'the centre offset was not written in place');

    // A Take resets the root's inline styles (the runtime's clearProps): the position holds.
    await graphic.locator('.graphic').evaluate((el) => el.removeAttribute('style'));
    assert.deepEqual(await where(), { x: start.x - (held - 80), y: start.y + 60 });

    // Undo steps back through both and the graphic follows.
    await page.locator('#undo:not(:disabled)').click();
    await until(async () => (await where()).y === start.y, 'undo did not move it back up');
    await page.locator('#undo:not(:disabled)').click();
    await until(async () => (await css()) === placed, 'undo did not put both numbers back');
    await until(async () => (await where()).x === start.x, 'undo did not move it back right');
  } finally {
    await page.close();
  }
});

// ── Several graphics in one preview ───────────────────────────────────────────

/** Three packages made from one name, as an agent's set often is: they share a title AND the name
 *  of the channel their panels speak on. Each stands somewhere else in the frame. */
async function writeSet() {
  const dirs = [];
  for (const [i, name] of ['back', 'middle', 'front'].entries()) {
    const dir = path.join(path.dirname(await writePackage()), 'mini');
    const to = path.join(path.dirname(dir), name);
    await fs.rename(dir, to);
    await fs.writeFile(path.join(to, 'css', 'template.css'), CSS.replace('left: 80px; bottom: 80px', `left: ${80 + i * 40}px; bottom: ${80 + i * 20}px`));
    dirs.push(to);
  }
  return dirs;
}

/** The first of `count` free ports in a row, below the range the system hands out for port 0: the
 *  other test files take those all the time, and a preview whose next port is taken uses another. */
async function freeBlock(count) {
  const free = (port) =>
    new Promise((resolve) => {
      const probe = http.createServer().once('error', () => resolve(false));
      probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
    });
  for (let first = 21_000; first < 22_000; first += count) {
    const ports = Array.from({ length: count }, (_, i) => first + i);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return first;
  }
  throw new Error(`no ${count} free ports in a row`);
}

test('several graphics share one page, each on an origin of its own, and a change names the one it is about', async () => {
  const dirs = await writeSet();
  const running = await preview(dirs);
  const res = await fetch(running.url);
  const html = await res.text();
  assert.equal(new Set(running.contentUrls).size, 3);
  for (const url of running.contentUrls) {
    assert.ok(html.includes(`src="${url}mini.html"`), url);
    assert.ok(res.headers.get('content-security-policy').includes(url.replace(/\/$/, '')), 'the page may frame it');
    assert.ok((await fetch(`${url}css/template.css`)).headers.get('content-security-policy').includes("connect-src 'self'"));
  }
  assert.ok(html.includes('Mini strap (middle)'), 'graphics of one title are told apart by their folders');

  let wait = nextChange(running.url);
  await wait.listening;
  await fs.appendFile(path.join(dirs[1], 'css', 'template.css'), '\n/* edit */\n');
  assert.deepEqual(await wait.change, { graphic: true, panel: false, edited: false, page: false, tuned: false, at: 1 });
  // A new size comes with what the page needs to put that one graphic in place.
  wait = nextChange(running.url);
  await wait.listening;
  await fs.writeFile(path.join(dirs[2], 'mini.html'), GRAPHIC.replace('width=1280;height=720', 'width=1920;height=1080'));
  const sized = await wait.change;
  assert.deepEqual([sized.at, sized.page, sized.is.width, sized.is.height], [2, true, 1920, 1080]);

  // A tuned value goes to the files of the graphic it names, and undo is that graphic's own.
  const { post } = await tuneAccess(running);
  const css = (i) => fs.readFile(path.join(dirs[i], 'css', 'template.css'), 'utf8');
  assert.equal((await post('tune?at=1', { name: 'gap', value: '30px' })).status, 200);
  assert.deepEqual([(await css(0)).includes('--gap: 12px'), (await css(1)).includes('--gap: 30px'), (await css(2)).includes('--gap: 12px')], [true, true, true]);
  assert.equal((await post('tune/undo?at=2', {})).status, 400, 'nothing was tuned in that one');
  for (const at of ['3', '-1', 'x', '']) assert.equal((await post(`tune?at=${at}`, { name: 'gap', value: '31px' })).status, 400, `at=${at}`);

  // One selection for the whole preview, reported on the graphic it is in.
  const seen = (selector) => ({ page: 'a', acted: true, selected: { selector, tag: 'span', text: 'x' }, live: { onAir: true, state: null, fields: {} } });
  await post('seen?at=0', seen('#f0'));
  await post('seen?at=1', seen('#f0'));
  const status = await previewStatus(running.record);
  assert.deepEqual(status.graphics.map((g) => [g.dir, g.selected?.selector ?? null, g.tuned.length]), [[dirs[0], null, 0], [dirs[1], '#f0', 1], [dirs[2], null, 0]]);

  // One folder going away leaves the others on show, and one made again is followed again.
  await fs.rename(dirs[0], `${dirs[0]}-old`);
  assert.equal((await fetch(`${running.url}hello`)).status, 200);
  wait = nextChange(running.url);
  await wait.listening;
  await fs.cp(`${dirs[0]}-old`, dirs[0], { recursive: true });
  const back = await wait.change;
  assert.deepEqual([back.at, back.graphic, back.panel], [0, true, true]);
  await new Promise((resolve) => setTimeout(resolve, 400));
  wait = nextChange(running.url);
  await wait.listening;
  await fs.appendFile(path.join(dirs[0], 'css', 'template.css'), '\n/* new folder */\n');
  assert.deepEqual([(await wait.change).at], [0]);

  // Stopped and started in another order, each graphic keeps its address: its panel's values are there.
  const port = await freeBlock(1 + dirs.length);
  const there = await preview(dirs, { port });
  await there.close();
  const turned = await preview([...dirs].reverse(), { port });
  assert.deepEqual([...turned.contentUrls].reverse(), there.contentUrls);
});

test('the command shows several folders, finds them again in any order, and restacks them at the same address', async () => {
  const dirs = await writeSet();
  const config = await tempDir('noacg-preview-config-');
  const env = { ...process.env, APPDATA: config, XDG_CONFIG_HOME: config, HOME: config, USERPROFILE: config };
  const noacg = async (...args) => JSON.parse((await run(process.execPath, [CLI, ...args, '--json'], { env })).stdout);
  const first = await noacg('preview', ...dirs, '--port', '0');
  try {
    assert.deepEqual([first.ok, first.reused, first.dirs], [true, false, dirs]);
    const again = await noacg('preview', ...dirs);
    assert.deepEqual([again.url, again.reused, again.pid], [first.url, true, first.pid]);
    const turned = [...dirs].reverse();
    assert.deepEqual((await noacg('preview', 'status', ...turned)).graphics.map((g) => g.dir), dirs);
    const restacked = await noacg('preview', ...turned);
    assert.deepEqual([restacked.url, restacked.pid, restacked.dirs], [first.url, first.pid, turned]);
    assert.deepEqual((await noacg('preview', 'status', ...dirs)).graphics.map((g) => g.dir), turned);
    const text = await run(process.execPath, [CLI, 'preview', 'status', ...dirs], { env });
    assert.match(text.stdout, /Mini strap \(.*back\)\nSelected: nothing/);
    const twice = await run(process.execPath, [CLI, 'preview', dirs[0], dirs[0], '--json'], { env }).catch((e) => e);
    assert.match(JSON.parse(twice.stdout).error, /named twice/);
    // A folder read as a flag's value would leave that graphic out without a word.
    const swallowed = await run(process.execPath, [CLI, 'preview', '--open', ...dirs, '--json'], { env }).catch((e) => e);
    assert.match(JSON.parse(swallowed.stdout).error, /Put --open after the folders/);
    // One folder of a set on show: the answer names the preview that has it.
    const part = await run(process.execPath, [CLI, 'preview', 'status', dirs[1], '--json'], { env }).catch((e) => e);
    assert.deepEqual(JSON.parse(part.stdout).also, [first.url]);
    // A graphic that was removed does not keep the preview from being read or stopped.
    await fs.rm(dirs[0], { recursive: true });
    assert.equal((await noacg('preview', 'status', ...dirs)).ok, true);
  } finally {
    assert.equal((await noacg('preview', 'stop', ...dirs)).stopped, true);
  }
});

test('in a browser: three graphics play side by side and in layers, and an edit to one reloads only that one', async (t) => {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    return t.skip(`no Chromium to open the page in (${String(e.message).split('\n')[0]}); set NOACG_BROWSER to run this`);
  }
  const dirs = await writeSet();
  await fs.rm(path.join(dirs[2], 'controlpanel.html'));
  const running = await preview(dirs);
  const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  try {
    await page.goto(running.url);
    const suffix = (i) => (i ? `-${i}` : '');
    const graphic = (i) => page.frameLocator(`#graphic${suffix(i)}`);
    const panel = (i) => page.frameLocator(`#panel${suffix(i)}`);
    const onAir = (i) => graphic(i).locator('body').getAttribute('data-state');
    const box = (i) => page.locator(`#holder${suffix(i)}`).boundingBox();
    const pick = (i) => page.locator(`[data-pick="${i}"]`).click();

    // Side by side: no two overlap, and each is in the stage.
    const boxes = [await box(0), await box(1), await box(2)];
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, 'two graphics overlap');

    // Play in one graphic's panel plays that one alone, although all three speak on one channel name.
    await panel(0).locator('#name').fill('Back');
    await panel(0).locator('#play').click();
    await graphic(0).locator('body[data-state="on"]').waitFor();
    assert.equal(await onAir(1), null);
    await pick(1);
    await panel(1).locator('#name').fill('Middle');
    await panel(1).locator('#play').click();
    await graphic(1).locator('body[data-state="on"]').waitFor();
    assert.equal(await graphic(0).locator('#f0').textContent(), 'Back');

    // Layers: one place for all, and the last one named is in front.
    for (const i of [0, 1, 2]) await graphic(i).locator('body').evaluate(() => (window.stillHere = true));
    await page.locator('[data-view="layers"]').click();
    assert.deepEqual([await box(1), await box(2)], [await box(0), await box(0)]);
    const front = await page.evaluate(() => {
      for (const holder of document.querySelectorAll('.holder')) holder.style.pointerEvents = 'auto';
      const r = document.getElementById('holder').getBoundingClientRect();
      const id = document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2).filter((e) => e.tagName === 'IFRAME').map((e) => e.id);
      for (const holder of document.querySelectorAll('.holder')) holder.style.pointerEvents = '';
      return id;
    });
    assert.deepEqual(front, ['graphic-2', 'graphic-1', 'graphic']);
    assert.equal(await page.locator('#ground-1').isVisible(), false, 'only the back graphic has a ground');

    // The picked graphic takes the click, also from behind the others.
    await pick(0);
    await graphic(0).locator('#f0').click();
    await page.locator('#selected').waitFor({ state: 'visible' });
    await until(async () => (await previewStatus(running.record)).graphics[0].selected?.selector === '#f0', 'the click was not the back graphic\'s');
    await pick(1);
    await graphic(1).locator('#f0').click();
    await until(async () => (await previewStatus(running.record)).graphics.map((g) => g.selected?.selector ?? null).join() === ',#f0,', 'the selection did not move to the middle graphic');
    assert.equal(await graphic(0).locator('[data-noacg-preview]').first().isVisible(), false, 'the back graphic still draws the old selection');

    // An edit, a new size and a first panel: that graphic changes and the other two are never reloaded.
    await fs.appendFile(path.join(dirs[1], 'css', 'template.css'), '\n.graphic { letter-spacing: 7px; }\n');
    await until(() => graphic(1).locator('.graphic').evaluate((el) => getComputedStyle(el).letterSpacing === '7px'), 'the edit is not showing');
    await graphic(1).locator('body[data-state="on"]').waitFor();
    assert.equal(await graphic(1).locator('#f0').textContent(), 'Middle', 'its values came back');
    await fs.writeFile(path.join(dirs[1], 'mini.html'), GRAPHIC.replace('width=1280;height=720', 'width=720;height=1280').replace('Mini strap', 'Tall strap'));
    await until(async () => (await box(1)).height > (await box(1)).width, 'the new size is not showing');
    assert.equal(await page.locator('[data-pick="1"]').textContent(), 'Tall strap');
    await fs.writeFile(path.join(dirs[2], 'controlpanel.html'), PANEL);
    await pick(2);
    await panel(2).locator('#play').click();
    await graphic(2).locator('body[data-state="on"]').waitFor();
    assert.deepEqual([await graphic(0).locator('body').evaluate(() => window.stillHere), await graphic(2).locator('body').evaluate(() => window.stillHere)], [true, true], 'a graphic nobody edited was loaded again');
    assert.equal(await onAir(0), 'on');

    // Tune is about the picked graphic: the picture and the file of that one, and Undo with it.
    await page.locator('[data-tab="tune"]').click();
    const gap = page.locator('input[data-key="gap:box"]');
    await gap.fill('40');
    await gap.press('Enter');
    await until(async () => (await fs.readFile(path.join(dirs[2], 'css', 'template.css'), 'utf8')).includes('--gap: 40px'), 'the value was not written');
    assert.ok((await fs.readFile(path.join(dirs[0], 'css', 'template.css'), 'utf8')).includes('--gap: 12px'));
    await pick(0);
    await until(async () => (await gap.inputValue()) === '12', 'the rows are still the other graphic\'s');
    assert.equal(await page.locator('#undo').isDisabled(), true);
  } finally {
    await page.close();
  }
});

test('in a browser: an open page follows when its graphics are stacked in another order', async (t) => {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    return t.skip(`no Chromium to open the page in (${String(e.message).split('\n')[0]}); set NOACG_BROWSER to run this`);
  }
  const dirs = await writeSet();
  const config = await tempDir('noacg-preview-config-');
  const env = { ...process.env, APPDATA: config, XDG_CONFIG_HOME: config, HOME: config, USERPROFILE: config };
  const noacg = async (...args) => JSON.parse((await run(process.execPath, [CLI, ...args, '--json'], { env })).stdout);
  const first = await noacg('preview', ...dirs, '--port', '0');
  const page = await browser.newPage();
  try {
    await page.goto(first.url);
    const names = () => page.locator('[data-pick]').allTextContents();
    assert.match((await names()).join(), /back.*middle.*front/);
    await page.locator('[data-view="layers"]').click();
    await page.frameLocator('#panel').locator('#name').fill('Kept');
    await page.frameLocator('#panel').locator('#play').click();
    await page.frameLocator('#graphic').locator('body[data-state="on"]').waitFor();
    await page.frameLocator('#graphic').locator('#f0').click();
    await page.locator('#selected').waitFor({ state: 'visible' });
    await noacg('preview', ...[...dirs].reverse());
    await until(async () => /front.*middle.*back/.test((await names()).join()), 'the page is still in the old order');
    const depth = (id) => page.locator(id).evaluate((el) => Number(getComputedStyle(el).zIndex));
    assert.ok((await depth('#holder')) > (await depth('#holder-1')) && (await depth('#holder-1')) > (await depth('#holder-2')));
    assert.deepEqual([await page.locator('#ground').isVisible(), await page.locator('#ground-2').isVisible()], [false, true]);
    // Restacking is not a reload: what is on air, typed and selected stays.
    assert.equal(await page.frameLocator('#graphic').locator('#f0').textContent(), 'Kept');
    assert.equal((await noacg('preview', 'status', ...dirs)).graphics[2].selected.selector, '#f0');
    // An edit that removes the selected element does not turn the side away from another graphic.
    await page.locator('[data-pick="1"]').click();
    await fs.writeFile(path.join(dirs[0], 'mini.html'), GRAPHIC.replace('id="f0"', 'id="f9"'));
    await page.locator('#selected').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('[data-pick="1"]').getAttribute('aria-pressed'), 'true');
  } finally {
    await page.close();
    await noacg('preview', 'stop', ...dirs);
  }
});

test('another window on this computer can frame the graphics in place of the preview page, and nobody else', async () => {
  const dir = await writePackage();
  const own = 'http://127.0.0.1:5999';
  const running = await preview(dir, { embedIn: own });
  const res = await fetch(`${running.contentUrl}mini.html`);
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors http:\/\/127\.0\.0\.1:5999$/);
  assert.ok((await res.text()).includes(`(${JSON.stringify(own)});</script>`), 'the graphic speaks to that window');
  // A desktop app's own scheme.
  const app = await preview(dir, { embedIn: 'my-app://main' });
  assert.match((await fetch(`${app.contentUrl}mini.html`)).headers.get('content-security-policy'), /frame-ancestors my-app:\/\/main$/);
  // Anything looser would let another site frame the graphics, or write into their page.
  for (const bad of ['*', '', 'https://example.com', `${own}/`, 'http://127.0.0.1.example.com', 'null', `${own}; script-src *`, 'my-app://main/', 'My-app://main', 'my-app://', 'my-app://main:80', 'my-app://a b', 'my-app://main\n', 'http://main', 'file://main']) await assert.rejects(preview(dir, { embedIn: bad }), /embedIn takes an origin/, bad);
  // Without it, the preview's own page and only that one.
  const plain = await preview(dir);
  assert.ok((await fetch(`${plain.contentUrl}mini.html`)).headers.get('content-security-policy').endsWith(`frame-ancestors ${plain.url.replace(/\/$/, '')}`));
});

test('in a browser: a window that frames the graphics itself hears a click in them', async (t) => {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    return t.skip(`no Chromium to open the page in (${String(e.message).split('\n')[0]}); set NOACG_BROWSER to run this`);
  }
  const host = http.createServer((_req, res) => res.setHeader('content-type', 'text/html').end('<!doctype html><title>window</title>'));
  await new Promise((resolve) => host.listen(0, '127.0.0.1', resolve));
  const page = await browser.newPage();
  try {
    const origin = `http://127.0.0.1:${host.address().port}`;
    const running = await preview(await writePackage(), { embedIn: origin });
    await page.goto(origin);
    await page.evaluate((src) => {
      window.heard = [];
      const frame = document.createElement('iframe');
      frame.style.cssText = 'width:1280px;height:720px';
      addEventListener('message', (event) => {
        if (event.data.ready) event.source.postMessage({ noacgPreview: 1, scale: 1, select: null }, event.origin);
        if (event.data.clicked) window.heard.push(event.data.seen.selected?.selector);
      });
      frame.src = src;
      document.body.append(frame);
    }, `${running.contentUrl}mini.html`);
    const graphic = page.frameLocator('iframe');
    await until(async () => {
      await graphic.locator('#f0').dispatchEvent('click');
      return (await page.evaluate(() => window.heard)).includes('#f0');
    }, 'the window never heard the click');
  } finally {
    await page.close();
    host.close();
  }
});

test('in a browser: no outline is left on the empty picture after Stop, and the selected part has its own again after Play', async (t) => {
  let browser;
  try {
    browser = await launchBrowser();
  } catch (e) {
    return t.skip(`no Chromium to open the page in (${String(e.message).split('\n')[0]}); set NOACG_BROWSER to run this`);
  }
  const open = async (script) => {
    const p = await browser.newPage();
    const doc = withFrameClient(`<!doctype html><html><head><style>.g div{position:absolute;left:100px;width:300px;height:80px}#a{top:100px}#b{top:300px}</style><script>
      function show(on) { document.querySelector('.g').style.opacity = on ? 1 : 0; }
      function play() { show(1); } function stop() { show(0); }
      ${script}
      addEventListener('message', (e) => { if (e.data && e.data.seen) window.told = e.data.seen; });
      </script></head><body><div class="g"><div id="a">Name</div><div id="b">Title</div></div></body></html>`, 'http://x.test');
    await p.route('**/*', (r) => r.fulfill({ contentType: 'text/html', body: doc }));
    await p.goto('http://x.test/');
    // What the preview's page answers to the first hello.
    await p.evaluate(() => postMessage({ noacgPreview: 1, select: null }, 'http://x.test'));
    return p;
  };
  /** The outlines on the picture once the preview has looked again (it does four times a second). */
  const lines = async (p) => {
    await p.waitForTimeout(400);
    return p.evaluate(() => [...document.querySelectorAll('[data-noacg-preview]')].filter((b) => b.style.display !== 'none').map((b) => `${b.style.outlineStyle} ${b.style.top}`));
  };
  const machine = "var up = false; play = function () { up = true; show(1); }; stop = function () { up = false; show(0); }; noacgMachine = { groups: [{ id: 'main', initial: 'off' }] }; noacgMachineState = function () { return { groups: { main: up ? 'on' : 'off' } }; };";
  try {
    const p = await open(machine);
    await p.evaluate(() => play());
    await p.mouse.click(150, 130);
    await p.mouse.move(150, 330);
    assert.deepEqual(await lines(p), ['solid 100px', 'dashed 300px']);
    await p.evaluate(() => stop());
    assert.deepEqual(await lines(p), [], 'the picture is empty');
    // A click on the empty picture points at nothing, and keeps what was selected.
    await p.mouse.click(150, 330);
    assert.deepEqual(await lines(p), []);
    assert.equal(await p.evaluate(() => told.selected.selector), '#a');
    await p.evaluate(() => play());
    assert.deepEqual(await lines(p), ['solid 100px', 'dashed 300px']);
    // On air too, a part that is not shown yet gets no line under the mouse.
    await p.evaluate(() => (document.getElementById('b').style.visibility = 'hidden'));
    assert.deepEqual(await lines(p), ['solid 100px']);

    // A graphic that cannot say whether it is on air keeps the line of what was selected.
    const q = await open('');
    await q.evaluate(() => play());
    await q.mouse.click(150, 130);
    await q.mouse.move(150, 330);
    assert.deepEqual(await lines(q), ['solid 100px', 'dashed 300px']);
    await q.evaluate(() => stop());
    assert.deepEqual(await lines(q), ['solid 100px']);
  } finally {
    await browser.close();
  }
});
