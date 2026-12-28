// The check's browser starts with the same network limits as Creator's window (cli/src/browser.ts):
// where the site is reached without a proxy, its pages connect to the site and to nothing else. The
// servers here are this file's own. Needs a browser; run `npm run build` first.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import { after, test } from 'node:test';
import { closeBrowser, launchBrowser, newBenchContext } from '../dist/browser.js';

let browser = null;
try {
  browser = await launchBrowser();
} catch (error) {
  if (process.env.CI) throw error;
}
const needsBrowser = { skip: browser ? false : 'no browser on this machine' };

/** A server that counts what connects to it. */
async function listen(host = '127.0.0.1') {
  const server = http.createServer((_, res) => res.writeHead(200, { 'Content-Type': 'text/html', 'Access-Control-Allow-Origin': '*' }).end('<!doctype html>here'));
  const heard = { connections: 0 };
  server.on('connection', () => (heard.connections += 1));
  await new Promise((ready) => server.listen(0, host, ready));
  return { server, heard, port: server.address().port };
}
const site = await listen();
const other = await listen();
after(async () => {
  await closeBrowser();
  for (const { server } of [site, other]) {
    server.closeAllConnections();
    server.close();
  }
});

/** In the page, or in a frame that it makes. */
const hasPeers = (page) => page.evaluate(() => [window, document.body.appendChild(document.createElement('iframe')).contentWindow].some((w) => 'RTCPeerConnection' in w || 'webkitRTCPeerConnection' in w));

/** A page of the site in a contained context whose request rules are off, so that the browser's own limits show. */
async function openPage(more = {}, host = '127.0.0.1') {
  const origin = `http://${host}:${site.port}`;
  const bench = await newBenchContext(browser, { origin, ...more });
  await bench.context.unrouteAll();
  const page = await bench.newPage();
  await page.goto(`${origin}/page`);
  const reach = (port) => page.evaluate((url) => fetch(url).then((r) => r.status, () => 'not reached'), `http://${host}:${port}/`);
  assert.equal(await hasPeers(page), false);
  return { bench, reach };
}

for (const host of ['127.0.0.1', 'localhost']) {
  test(`a page reaches the site at ${host}, and no other address of this computer`, needsBrowser, async () => {
    const { bench, reach } = await openPage({}, host);
    other.heard.connections = 0;
    assert.equal(await reach(site.port), 200);
    assert.equal(await reach(other.port), 'not reached');
    assert.equal(other.heard.connections, 0);
    await bench.close();
  });
}

test('a page that a program kept asks nothing of the network', needsBrowser, async () => {
  const origin = `http://127.0.0.1:${other.port}`;
  const files = new Map([['/page', { headers: { 'Content-Type': 'text/html' }, body: Buffer.from('<!doctype html>kept') }]]);
  const bench = await newBenchContext(browser, { origin, kept: { files } });
  const page = await bench.newPage();
  other.heard.connections = 0;
  await page.goto(`${origin}/page`);
  assert.equal(await page.textContent('body'), 'kept');
  assert.equal(await hasPeers(page), false);
  await bench.context.unrouteAll();
  assert.equal(await page.evaluate(() => fetch('/page').then((r) => r.status, () => 'not reached')), 'not reached');
  assert.equal(other.heard.connections, 0);
  await bench.close();
});

test('where the site is not reached without a proxy, the browser keeps the way it finds in the system', needsBrowser, async () => {
  const { bench, reach } = await openPage({ direct: Promise.resolve(false) });
  assert.equal(await reach(site.port), 200);
  assert.equal(await reach(other.port), 200, 'the context has no proxy of its own');
  await bench.close();
});

test('the browser starts with the limits of the window, and with all that Playwright asks for', () => {
  // Node.js in the place of the browser ends at once, and Playwright's log says how it was started.
  const start = "import(process.argv[1]).then((m) => m.launchBrowser()).catch(() => undefined)";
  const { stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', start, new URL('../dist/browser.js', import.meta.url).href], {
    env: { ...process.env, NOACG_BROWSER: process.execPath, DEBUG: 'pw:browser' },
    encoding: 'utf8',
  });
  const said = stderr.split('\n').find((line) => line.includes('<launching>'))?.split(' ') ?? [];
  const values = (name) => said.filter((arg) => arg.startsWith(`--${name}=`)).map((arg) => arg.slice(name.length + 3).split(','));
  // Of a switch given twice the browser reads the last one only.
  assert.deepEqual(values('webrtc-ip-handling-policy').at(-1), ['disable_non_proxied_udp']);
  assert.ok(values('enable-features').at(-1).includes('NoStatePrefetchHoldback'));
  assert.ok(values('blink-settings').at(-1).includes('dnsPrefetchingEnabled=false'));
  for (const name of ['enable-features', 'blink-settings']) {
    const all = values(name);
    assert.equal(all.length, 2, `Playwright gives --${name} too`);
    assert.deepEqual(all[0].filter((value) => !all[1].includes(value)), [], `nothing that Playwright gives --${name} is lost`);
  }
});
