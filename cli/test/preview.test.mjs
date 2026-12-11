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
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { after, test } from 'node:test';

import { closeBrowser, launchBrowser } from '../dist/browser.js';
import { editedSinceCheck, findRunningPreview, readPreviewPackage, startPreview } from '../dist/preview/server.js';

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
const CSS = `:root { --accent: #f6a623; --scale: 1; }
html, body { margin: 0; width: 1280px; height: 720px; background: transparent; }
.graphic { position: absolute; left: 80px; bottom: 80px; opacity: 0; color: var(--accent); font: 48px sans-serif; }
body[data-state="on"] .graphic { opacity: 1; }
`;
const JS = `function update(data) { var d = typeof data === 'string' ? JSON.parse(data) : data; if (d.f0 !== undefined) document.getElementById('f0').textContent = d.f0; }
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
<input id="name" value="Anna"><button id="update">Update</button><button id="play">Play</button><button id="stop">Stop</button>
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

  // A second page beside the graphic: the manifest still names which one is the graphic.
  await fs.writeFile(path.join(dir, 'notes.html'), '<p>notes</p>');
  assert.equal((await readPreviewPackage(dir)).entry, 'mini.html');
  await fs.rm(path.join(dir, 'mini.ograf.json'));
  await assert.rejects(readPreviewPackage(dir), /2 pages at its top/);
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
  assert.ok(html.includes(`<iframe id="graphic" title="Graphic" allow="unload; autoplay" src="${running.contentUrl}mini.html">`), 'the graphic frame');
  assert.ok(html.includes(`<iframe id="panel" title="Controls" allow="unload; autoplay" src="${running.contentUrl}controlpanel.html">`), 'the panel frame');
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
  assert.deepEqual(await listing(dir), before, 'serving a package writes nothing into it');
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
  assert.deepEqual(await wait.change, { graphic: true, panel: false, edited: false, page: false });

  wait = nextChange(running.url);
  await wait.listening;
  await fs.writeFile(path.join(dir, 'controlpanel.html'), PANEL.replace('Mini strap', 'Mini strap 2'));
  assert.deepEqual(await wait.change, { graphic: false, panel: true, edited: false, page: false });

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
  assert.deepEqual(await wait.change, { graphic: true, panel: false, edited: false, page: true });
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
  assert.deepEqual(await wait.change, { graphic: true, panel: false, edited: true, page: false });
  const validated = nextChange(running.url);
  await validated.listening;
  await fs.writeFile(path.join(dir, 'mini.ograf.json'), '{"name":"Mini strap","checked":true}\n');
  assert.deepEqual(await validated.change, { graphic: false, panel: false, edited: false, page: false });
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
