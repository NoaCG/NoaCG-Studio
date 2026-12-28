// The command when the site cannot be reached (cli/src/keptPage.ts): a program that keeps copies of the
// /bridge page names their folder in NOACG_KEPT_PAGE, and then a graphic is judged by such a copy.
//
// The rules are R1 to R7 of docs/work-specs/creator-offline-check/spec.md. The site here is a server of
// this file's own with a small page that speaks the bridge's protocol, so nothing leaves the machine.
// The real page is walked in creator/test/page.mjs. Needs a browser; run `npm run build` first.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BridgeClient } from '../dist/bridgeClient.js';
import { closeBrowser, launchBrowser, newBenchContext } from '../dist/browser.js';
import { findKeptPage, noted, noteSite } from '../dist/keptPage.js';
import { shoot, shootSequence } from '../dist/screenshot.js';
import { drawStinger } from '../dist/stinger/draw.js';

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'index.js');
const OLD = { commit: 'a'.repeat(40), made: '2026-12-01T10:00:00.000Z' };
const NOW = { commit: 'b'.repeat(40), made: '2026-12-20T10:00:00.000Z' };
const NEW = { commit: 'c'.repeat(40), made: '2026-12-27T10:00:00.000Z' };
const HTML = { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "form-action 'self'" };

let browser = true;
try {
  await launchBrowser();
} catch (error) {
  if (process.env.CI) throw error;
  browser = false;
}
const needsBrowser = { skip: browser ? false : 'no browser on this machine' };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'noacg-kept-page-'));
after(async () => {
  await closeBrowser();
  fs.rmSync(root, { recursive: true, force: true });
});
const newFolder = () => fs.mkdtempSync(path.join(root, 'pages-'));

/** The files of one build of a page that speaks the protocol. `types` is what its registry holds. */
const pageOf = (build, types = []) => ({
  '/bridge': `<!doctype html><script>
    const get = (url, more) => fetch(url, more).then((r) => r.status, () => 'lost');
    window.noacgBridge = {
      hello: async () => ({ channel: 'noacg-bridge', v: 1, app: await (await fetch('/version.json')).json(), origin: location.origin }),
      types: async () => ${JSON.stringify(types)},
      get,
      scaffold: async () => { await get('/fonts/a.woff2'); return { template: {}, notes: [] }; },
      fonts: async () => { await get('/fonts/a.woff2'); return []; },
      unasked: async () => { void get('/fonts/a.woff2'); setInterval(() => get('https://elsewhere.test/'), 200); await new Promise((next) => setTimeout(next, 100)); return 'a verdict'; },
      busy: async () => { const font = get('/fonts/a.woff2'); await new Promise((next) => setTimeout(next, 50)); for (const end = Date.now() + 2500; Date.now() < end;); return font; },
      whole: async (url) => (await (await fetch(url)).arrayBuffer()).byteLength,
      several: async () => Promise.all(['a', 'b', 'c'].map((name) => get('/fonts/' + name))),
      wander: async () => [await get('/font/other.woff2'), await get('/api/picture'), await get('/version.json', { method: 'POST' })],
    };
    window.__noacgBridgeReady = true;
  </script>`,
  '/version.json': JSON.stringify({ commit: build.commit, ref: 'main', builtAt: build.made }),
  '/fonts/a.woff2': 'a font',
});

/** A site. `state.answer(url)` can answer instead of the page: a status, 'silent', 'cut', 'late', 'drips'
 *  (a piece every 600 ms, four of them), 'stalls' (one piece and no more), or { after } so many ms. */
async function site(t, build = NOW) {
  const state = { build, answer: () => null, asked: [] };
  const held = new Set();
  const server = http.createServer((req, res) => {
    state.asked.push(req.url);
    const instead = state.answer(req.url);
    if (instead === 'silent') return;
    if (instead === 'cut') return void req.socket.destroy();
    if (instead === 'late') return void setTimeout(() => req.socket.destroy(), 4500);
    if (instead === 'drips' || instead === 'stalls') {
      res.writeHead(200, { 'Content-Length': 4 * 65536 });
      const piece = (last) => res[last ? 'end' : 'write'](Buffer.alloc(65536));
      piece();
      if (instead === 'drips') for (const n of [1, 2, 3]) setTimeout(piece, n * 600, n === 3);
      return;
    }
    if (instead?.after) return void setTimeout(() => res.end('slow'), instead.after);
    const body = pageOf(state.build)[req.url];
    res.writeHead(instead ?? (body === undefined ? 404 : 200), req.url === '/bridge' ? HTML : {});
    res.end(instead ? '' : body);
  });
  server.on('connection', (socket) => held.add(socket.on('close', () => held.delete(socket))));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  state.url = `http://127.0.0.1:${port}`;
  state.down = () => new Promise((resolve) => {
    server.close(resolve);
    for (const socket of held) socket.destroy();
  });
  state.up = () => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  t.after(() => state.down().catch(() => undefined));
  return state;
}

/** Keep a page as a program would: its files, and kept.json with the list and where it came from. */
function keep(folder, from, build, { list = {}, files = pageOf(build) } = {}) {
  const dir = path.join(folder, build.commit);
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), body);
  }
  const entry = ([name, body]) => ({ path: name, bytes: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex'), headers: name === '/bridge' ? HTML : {} });
  fs.writeFileSync(path.join(dir, 'kept.json'), JSON.stringify({ from, list: { v: 1, bridge: 1, ...build, files: Object.entries(files).map(entry), ...list } }));
  return dir;
}

const run = (args, env) => new Promise((resolve) => {
  const began = Date.now();
  execFile(process.execPath, [cli, ...args], { env: { ...process.env, NOACG_AGENT_KEY: '', NOACG_KEPT_PAGE: '', ...env } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr, took: Date.now() - began }));
});
const doctor = async (url, folder) => {
  const r = await run(['doctor', '--json'], { NOACG_URL: url, NOACG_KEPT_PAGE: folder });
  return { ...r, report: JSON.parse(r.stdout) };
};
/** A client in this process, with the environment as it is set for the call. */
async function connect(t, url, folder, opts) {
  const before = { NOACG_URL: process.env.NOACG_URL, NOACG_KEPT_PAGE: process.env.NOACG_KEPT_PAGE };
  process.env.NOACG_URL = url;
  process.env.NOACG_KEPT_PAGE = folder ?? '';
  try {
    const client = await BridgeClient.connect(opts);
    t.after(() => client.close());
    return client;
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

// ── Which kept page may be used (R1, R2, R4) ─────────────────────────────────────────────────────

test('without a note any kept page of the address will do, and the newest is taken', () => {
  const folder = newFolder();
  assert.equal(findKeptPage(folder, 'https://a.test'), null, 'none is kept');
  keep(folder, 'https://a.test', OLD);
  keep(folder, 'https://a.test', NOW);
  assert.equal(findKeptPage(folder, 'https://a.test')?.commit, NOW.commit);
  assert.equal(findKeptPage(folder, 'https://b.test'), null, 'it is the page of one address');
  assert.equal(findKeptPage(path.join(folder, 'none'), 'https://a.test'), null);
});

test('a kept page older than the page used last is not used', () => {
  const folder = newFolder();
  keep(folder, 'https://a.test', OLD);
  noteSite(folder, 'https://a.test', NOW);
  noteSite(folder, 'https://b.test', OLD);
  assert.equal(fs.readdirSync(folder).filter((name) => name.startsWith('site-')).length, 2, 'a file for each address, so none writes over another');
  assert.equal(findKeptPage(folder, 'https://a.test'), null);
  keep(folder, 'https://a.test', NEW);
  assert.equal(findKeptPage(folder, 'https://a.test')?.commit, NEW.commit, 'a later one is');
  keep(folder, 'https://a.test', NOW);
  assert.equal(findKeptPage(folder, 'https://a.test')?.commit, NOW.commit, 'and the noted one comes before it');
  // The site went back to an older build: then that is the page to match.
  noteSite(folder, 'https://a.test', OLD);
  assert.equal(findKeptPage(folder, 'https://a.test')?.commit, OLD.commit);
});

test('a note that cannot be read, or a site that does not say its build, lets no kept page fit', () => {
  const folder = newFolder();
  keep(folder, 'https://a.test', NOW);
  noteSite(folder, 'https://a.test', null);
  assert.equal(findKeptPage(folder, 'https://a.test'), null);
  fs.writeFileSync(path.join(folder, fs.readdirSync(folder).find((name) => name.startsWith('site-'))), '{"from":"https://a.t');
  assert.equal(findKeptPage(folder, 'https://a.test'), null);
  noteSite(folder, 'https://a.test', NOW);
  assert.equal(findKeptPage(folder, 'https://a.test')?.commit, NOW.commit, 'the next note repairs it');
});

test('a kept page is whole or it is none', () => {
  const change = (name, body) => (dir) => fs.writeFileSync(path.join(dir, name), body);
  const damage = {
    'a changed file': change('fonts/a.woff2', 'b font'),
    'a shorter file': change('fonts/a.woff2', 'a'),
    'a missing file': (dir) => fs.rmSync(path.join(dir, 'fonts/a.woff2')),
    'no list yet': (dir) => fs.rmSync(path.join(dir, 'kept.json')),
    'half a list': change('kept.json', '{"from":"https://a.test","li'),
  };
  for (const [what, harm] of Object.entries(damage)) {
    const folder = newFolder();
    harm(keep(folder, 'https://a.test', NOW));
    assert.equal(findKeptPage(folder, 'https://a.test'), null, what);
    keep(folder, 'https://a.test', OLD);
    assert.equal(findKeptPage(folder, 'https://a.test')?.commit, OLD.commit, `${what}: another whole page still fits`);
  }
  for (const [what, list] of Object.entries({
    'a list of another form': { v: 2 },
    'a protocol this command does not speak': { bridge: 99 },
    'no build date': { made: 'soon' },
    'a file outside the folder': { files: [{ path: '/../site.json', bytes: 1, sha256: '', headers: {} }] },
    'no page in it': { files: [] },
  })) {
    const folder = newFolder();
    keep(folder, 'https://a.test', NOW, { list });
    assert.equal(findKeptPage(folder, 'https://a.test'), null, what);
  }
});

// ── The site first, then the kept page (D2, R1, R6) ──────────────────────────────────────────────

test('the site is used when it answers, and is noted', needsBrowser, async (t) => {
  const s = await site(t);
  const folder = newFolder();
  keep(folder, s.url, NEW);
  const { report, stderr, code } = await doctor(s.url, folder);
  assert.equal(code, 0, stderr);
  assert.deepEqual(report.page, { from: 'site', ...NOW });
  assert.match(stderr, new RegExp(`^Page: site, commit ${NOW.commit}, made ${NOW.made}$`, 'm'));
  assert.deepEqual(noted(folder, s.url), { from: s.url, ...NOW });
});

test('without the setting nothing is kept, noted or said', needsBrowser, async (t) => {
  const s = await site(t);
  const { report, stderr } = await doctor(s.url, '');
  assert.equal(report.page, undefined);
  assert.doesNotMatch(stderr, /^Page:/m);
  await s.down();
  const { code, report: away } = await doctor(s.url, '');
  assert.notEqual(code, 0);
  assert.match(away.bridgeError, /^No NoaCG bridge at /);
});

for (const [how, answer, most] of [
  ['refuses the connection', null, 8],
  ['answers 403', () => 403, 8],
  ['answers 503', () => 503, 8],
  ['breaks off the first answer', () => 'cut', 8],
  ['never answers', () => 'silent', 20],
  ['breaks off before the page is ready', (url) => (url === '/version.json' ? 'cut' : null), 8],
  ['falls silent before the page is ready', (url) => (url === '/version.json' ? 'silent' : null), 24],
]) {
  test(`the kept page is used when the site ${how}`, needsBrowser, async (t) => {
    const s = await site(t);
    const folder = newFolder();
    keep(folder, s.url, NOW);
    if (answer) s.answer = answer;
    else await s.down();
    const { report, stderr, took, code } = await doctor(s.url, folder);
    assert.equal(code, 0, stderr);
    assert.deepEqual(report.page, { from: 'kept', ...NOW });
    assert.match(stderr, new RegExp(`^Page: kept, commit ${NOW.commit}`, 'm'));
    assert.ok(took < most * 1000, `ready after ${took} ms`);
    assert.equal(noted(folder, s.url), null, 'a kept page is not noted as the page of the site');
  });
}

test('an older kept page does not stand in for a site that had a newer one', needsBrowser, async (t) => {
  const s = await site(t);
  const folder = newFolder();
  keep(folder, s.url, OLD);
  await doctor(s.url, folder);
  await s.down();
  const { report, code } = await doctor(s.url, folder);
  assert.notEqual(code, 0);
  assert.equal(report.page, undefined);
  assert.match(report.bridgeError, /^No NoaCG bridge at /);
});

test('a site that speaks a newer protocol is reached: the command asks for its update', needsBrowser, async (t) => {
  const folder = newFolder();
  const real = pageOf(NOW)['/bridge'];
  const server = http.createServer((req, res) => {
    res.writeHead(200, req.url === '/bridge' ? HTML : {});
    res.end(req.url === '/bridge' ? real.replace('v: 1', 'v: 2') : pageOf(NOW)[req.url]);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  keep(folder, url, OLD);
  const { report } = await doctor(url, folder);
  assert.match(report.bridgeError, /update noacg/);
  assert.equal(noted(folder, url)?.commit, NOW.commit);
  assert.equal(findKeptPage(folder, url), null, 'and a page older than that one no longer stands in for it');
});

// ── What the kept page answers (R3), and what goes into a library (D5) ───────────────────────────

test('a kept page answers what its list names and asks the network for nothing', needsBrowser, async (t) => {
  const s = await site(t);
  const folder = newFolder();
  keep(folder, s.url, NOW);
  s.answer = (url) => (url === '/bridge' ? 503 : null);
  const client = await connect(t, s.url, folder);
  assert.equal(client.source.from, 'kept');
  s.asked.length = 0;
  assert.deepEqual(await client.call('wander'), [404, 'lost', 'lost'], 'an unlisted file is 404; /api/ and a POST are refused');
  assert.equal(await client.call('get', '/fonts/a.woff2'), 200);
  assert.deepEqual(s.asked, []);
  const answer = await client.page.reload();
  assert.equal((await answer.allHeaders())['content-security-policy'], "form-action 'self'", 'with the headers of the site');
});

test('what goes into a library is checked by the site alone', needsBrowser, async (t) => {
  const s = await site(t);
  const folder = newFolder();
  keep(folder, s.url, NOW);
  await s.down();
  const pkg = path.join(root, 'graphic');
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, 'index.html'), '<!doctype html><title>One</title>');
  const env = { NOACG_URL: s.url, NOACG_KEPT_PAGE: folder, NOACG_AGENT_KEY: `noacg_ak_${'ab'.repeat(32)}` };
  for (const args of [['save', pkg], ['pack', pkg, '--name', 'One', '--save']]) {
    const { code, stdout, stderr } = await run(args, env);
    assert.notEqual(code, 0, args[0]);
    assert.match(stdout + stderr, /No NoaCG bridge at /, args[0]);
    assert.doesNotMatch(stderr, /^Page: kept/m, args[0]);
  }
});

// ── A page that breaks off (R5) ──────────────────────────────────────────────────────────────────

test('a part of the page that is lost on the way ends the check, with and without the setting', needsBrowser, async (t) => {
  for (const folder of [undefined, newFolder()]) {
    for (const lost of ['cut', 403, 429, 503]) {
      const s = await site(t);
      const client = await connect(t, s.url, folder);
      assert.deepEqual(await client.call('types'), []);
      s.answer = (url) => (url === '/fonts/a.woff2' ? lost : null);
      await assert.rejects(client.call('fonts'), /^Error: No NoaCG bridge at .*could not be reached/, `${lost}`);
      await assert.rejects(client.call('types'), /could not be reached/, 'and nothing after it is a verdict either');
    }
  }
});

test('a site that falls silent after its page is ready ends what waits for it', needsBrowser, async (t) => {
  const s = await site(t);
  s.answer = (url) => (url === '/fonts/a.woff2' ? 'silent' : null);
  for (const call of ['fonts', 'unasked']) {
    const client = await connect(t, s.url);
    client.site.silentMs = 1000;
    const began = Date.now();
    await assert.rejects(client.call(call), /^Error: No NoaCG bridge at .*a\.woff2: no answer for 1 s/, call);
    assert.ok(Date.now() - began < 6000, `${call} ended after ${Date.now() - began} ms`);
  }
  const client = await connect(t, s.url);
  client.site.silentMs = 1000;
  s.answer = () => 'stalls';
  await assert.rejects(client.call('whole', '/fonts/a.woff2'), /no answer for 1 s/, 'it stops in the middle of a file');
});

test('a slow site and a graphic that blocks its page are not a silent site', needsBrowser, async (t) => {
  const s = await site(t);
  const client = await connect(t, s.url);
  client.site.silentMs = 1000;
  s.answer = (url) => ({ '/fonts/a': { after: 800 }, '/fonts/b': { after: 1600 }, '/fonts/c': { after: 2400 } })[url] ?? null;
  assert.deepEqual(await client.call('several'), [200, 200, 200]);
  s.answer = () => 'drips';
  assert.equal(await client.call('whole', '/fonts/a.woff2'), 4 * 65536);
  s.answer = () => null;
  assert.equal(await client.call('busy'), 200);
  assert.equal(client.site.broke, undefined);
});

test('a command whose page breaks off after it was ready writes nothing', needsBrowser, async (t) => {
  const s = await site(t);
  s.answer = (url) => (url === '/fonts/a.woff2' ? 'cut' : null);
  const out = path.join(root, 'made');
  const { code, stderr } = await run(['scaffold', '--type', 'x', '--out', out], { NOACG_URL: s.url });
  assert.notEqual(code, 0);
  assert.match(stderr, /could not be reached while it was in use/);
  assert.equal(fs.existsSync(out), false);
});

test('a font that is lost while the shutter waits for it leaves no picture', needsBrowser, async (t) => {
  // Asked for once the page has loaded, so nothing but the shutter waits for it.
  const html = `<!doctype html><style>@font-face { font-family: One; src: url(/fonts/b.woff2); }</style><p>One</p><script>
    window.update = () => { document.querySelector('p').style.fontFamily = 'One'; };
    window.play = () => {};
    addEventListener('load', () => setTimeout(update, 50));
  </script>`;
  const lost = async (make) => {
    for (const how of ['late', 'silent']) {
      const s = await site(t);
      s.answer = (url) => (url === '/fonts/b.woff2' ? how : null);
      const file = path.join(root, `${how}-${make.name}.png`);
      await assert.rejects(make({ origin: s.url, silentMs: 1000 }, file), how === 'late' ? /could not be reached while it was in use/ : /no answer for 1 s/, make.name);
      assert.equal(fs.existsSync(file), false, make.name);
    }
  };
  const size = { width: 640, height: 360 };
  await lost(async function still(from, file) {
    const bench = await newBenchContext(await launchBrowser(), from);
    try { await shoot(bench, from.origin, html, file, { ...size, settleMs: 0 }); } finally { await bench.close(); }
  });
  await lost(async function sequence(from, file) { await shootSequence(from, html, file, { ...size, data: {}, ops: [], buttons: [] }); });
});

test('a font that only the data of a Take needs ends the picture too', needsBrowser, async (t) => {
  const s = await site(t);
  const html = `<!doctype html><style>@font-face { font-family: One; src: url(/fonts/b.woff2); }</style><p>-</p><script>
    window.update = () => { document.querySelector('p').textContent = 'New'; document.querySelector('p').style.fontFamily = 'One'; };
    window.play = () => {};
  </script>`;
  const shoot = (file) => shootSequence({ origin: s.url }, html, file, { width: 640, height: 360, data: { f0: 'New' }, ops: [{ kind: 'wait', ms: 500 }], buttons: [] });
  const [lost, missing] = ['lost.png', 'missing.png'].map((name) => path.join(root, name));
  await shoot(missing);
  assert.ok(fs.existsSync(missing), 'one that is not there says something about the graphic');
  s.answer = (url) => (url === '/fonts/b.woff2' ? 'cut' : null);
  await assert.rejects(shoot(lost), /could not be reached while it was in use/);
  assert.equal(fs.existsSync(lost), false);
  // A stinger draws its frames in a context of its own.
  const bridge = { origin: s.url, site: { origin: s.url }, compose: async () => html };
  await assert.rejects(drawStinger(bridge, { resolution: { width: 640, height: 360 } }, { num: 2, den: 1 }, { f0: 'New' }, 1), /could not be reached while it was in use/);
});

test('a missing file, a refused address and a cancelled request are no broken page', needsBrowser, async (t) => {
  const s = await site(t);
  const client = await connect(t, s.url);
  assert.deepEqual(await client.call('wander'), [404, 'lost', 'lost']);
  s.answer = (url) => (url === '/slow' ? 'silent' : null);
  await client.page.evaluate(async () => {
    const stop = new AbortController();
    const asked = fetch('/slow', { signal: stop.signal }).catch(() => undefined);
    setTimeout(() => stop.abort(), 100);
    await asked;
  });
  assert.deepEqual(await client.call('types'), []);
});

// ── A session of the agent's tools (R1, R7) ──────────────────────────────────────────────────────

test('a session asks the site first with every call that follows a kept or a broken page', needsBrowser, async (t) => {
  const s = await site(t);
  const folder = newFolder();
  keep(folder, s.url, NOW, { files: pageOf(NOW, [{ id: 'kept-type' }]) });
  const transport = new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], env: { ...process.env, NOACG_URL: s.url, NOACG_KEPT_PAGE: folder, NOACG_AGENT_KEY: `noacg_ak_${'ab'.repeat(32)}` }, stderr: 'ignore' });
  const client = new Client({ name: 'noacg-cli-test', version: '0' });
  await client.connect(transport);
  t.after(() => client.close());
  const call = async (args) => {
    const { content, isError } = await client.callTool({ name: 'noacg', arguments: args });
    return { said: content.map((one) => one.text ?? '').join('\n'), isError };
  };
  await s.down();
  const kept = await call({ command: 'types' });
  assert.match(kept.said, /kept-type/);
  assert.match(kept.said, /could not be reached, so this rests on a kept copy of its page, from 2026-12-20\./);
  const saved = await call({ command: 'save', path: root });
  assert.ok(saved.isError);
  assert.match(saved.said, /No NoaCG bridge at/, 'a save does not take the kept page');
  const [one, other, docs] = await Promise.all([call({ command: 'types' }), call({ command: 'types' }), call({ command: 'docs', topic: 'skill' })]);
  for (const { said } of [one, other]) assert.match(said, /kept-type[^]*rests on a kept copy/, 'calls at once each say it');
  assert.equal(docs.isError, undefined);
  assert.doesNotMatch(docs.said, /rests on a kept copy/, 'nor does one say it that opened no page');
  // A save waits for the site as long as ever, and holds up nobody.
  await s.up();
  s.answer = () => 'silent';
  let waits = true;
  const late = call({ command: 'save', path: root }).then(() => { waits = false; }, () => undefined);
  const beside = await call({ command: 'types' });
  assert.match(beside.said, /kept-type[^]*rests on a kept copy/, 'a save beside it changes nothing');
  assert.ok(waits, 'and it did not wait for the save');
  await s.down();
  await late;
  s.answer = () => null;

  await s.up();
  s.build = NEW;
  const back = await call({ command: 'types' });
  assert.equal(back.said, '[]', 'the site is back, and is used');
  // The page is open and the site breaks off under it.
  s.answer = () => 503;
  const broken = await call({ command: 'fonts' }).catch((e) => ({ said: String(e) }));
  assert.doesNotMatch(broken.said, /kept copy/);
  s.answer = () => 'cut';
  const older = await call({ command: 'scaffold', out: path.join(root, 'new'), type: 'x' });
  assert.ok(older.isError);
  assert.equal(fs.existsSync(path.join(root, 'new')), false);
});

// ── The end of a command ─────────────────────────────────────────────────────────────────────────

const chrome = [process.env.NOACG_BROWSER, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/opt/google/chrome/chrome', chromium.executablePath()].find((one) => one && fs.existsSync(one));

test('a command ends though a program that the browser started lives on', { skip: needsBrowser.skip || (process.platform === 'win32' && 'a shell script stands in for the browser') || (!chrome && 'no browser by its path') }, async (t) => {
  // As an updater would: it leaves the browser's group and keeps its output open. Playwright waits for that.
  const note = path.join(root, 'helper.pid');
  const helper = path.join(root, 'helper.cjs');
  fs.writeFileSync(helper, `const one = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'inherit' });
require('fs').writeFileSync(process.argv[2], String(one.pid));
one.unref();`);
  const stand = path.join(root, 'browser.sh');
  fs.writeFileSync(stand, '#!/bin/sh\n"$TEST_NODE" "$TEST_HELPER" "$TEST_NOTE"\nexec "$TEST_BROWSER" "$@"\n', { mode: 0o755 });
  const s = await site(t);
  const r = await run(['doctor', '--json'], { NOACG_URL: s.url, NOACG_BROWSER: stand, TEST_NODE: process.execPath, TEST_HELPER: helper, TEST_NOTE: note, TEST_BROWSER: chrome });
  const pid = Number(fs.readFileSync(note, 'utf8'));
  t.after(() => process.kill(pid));
  assert.ok(process.kill(pid, 0), 'the helper still runs');
  assert.ok(JSON.parse(r.stdout), 'the whole report came out');
  assert.ok(r.took < 40_000, `it took ${r.took} ms`);
});
