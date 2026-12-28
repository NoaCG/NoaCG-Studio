// `noacg psd` around the page that reads the file (cli/src/commands/psd.ts): a page that is too old, one
// that dies and one that never answers. What the page makes of a Photoshop file is tested where the page
// is, in e2e/psd-import.spec.ts. The site here is a server of this file's own with a page that speaks the
// bridge's protocol. Needs a browser; run `npm run build` first.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { BridgeClient } from '../dist/bridgeClient.js';
import { closeBrowser, launchBrowser } from '../dist/browser.js';
import { convertPsd, describePsd, listPsd } from '../dist/commands/psd.js';

let skip = false;
try {
  await launchBrowser();
} catch (error) {
  if (process.env.CI) throw error;
  skip = 'no browser on this machine';
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'noacg-psd-'));
const file = path.join(root, 'board.psd');
const bytes = '8BPS and then a design';
fs.writeFileSync(file, bytes);
after(async () => {
  await closeBrowser();
  fs.rmSync(root, { recursive: true, force: true });
});

/** A site whose page has `more` beside the handshake. */
async function site(t, more = '') {
  const server = http.createServer((req, res) => {
    const version = req.url === '/version.json';
    res.writeHead(200, { 'Content-Type': version ? 'application/json' : 'text/html; charset=utf-8' });
    res.end(version ? JSON.stringify({ commit: 'a'.repeat(40), ref: 'main', builtAt: '2026-12-28T10:00:00.000Z' }) : `<!doctype html><body><script>
      window.noacgBridge = { hello: async () => ({ channel: 'noacg-bridge', v: 1, app: {}, origin: location.origin }), types: async () => [], ${more} };
      window.__noacgBridgeReady = true;
    </script>`);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const before = process.env.NOACG_URL;
  process.env.NOACG_URL = `http://127.0.0.1:${server.address().port}`;
  t.after(() => {
    if (before === undefined) delete process.env.NOACG_URL;
    else process.env.NOACG_URL = before;
    server.closeAllConnections();
    server.close();
  });
}
const INPUT = "psdInput: async () => { document.body.append(Object.assign(document.createElement('input'), { type: 'file', id: 'noacg-psd' })); }";
const SILENT = `${INPUT}, psdStructure: () => new Promise(() => undefined), psdConvert: () => new Promise(() => undefined)`;

test('a NoaCG that does not know Photoshop files says so', { skip }, async (t) => {
  await site(t);
  const out = path.join(root, 'old');
  await assert.rejects(convertPsd(file, out), /cannot read Photoshop files yet - point NOACG_URL at a newer deployment/);
  assert.equal(fs.existsSync(out), false);
});

test('a page that never answers ends at the deadline and leaves no folder', { skip }, async (t) => {
  await site(t, SILENT);
  const out = path.join(root, 'slow');
  const begun = Date.now();
  await assert.rejects(convertPsd(file, out, { patienceMs: 4000 }), /was not read within 4 s\. .* in a terminal, which waits 120 s/);
  assert.ok(Date.now() - begun < 10_000, 'it waited past the deadline');
  assert.equal(fs.existsSync(out), false);
});

test('a page that dies is a plain refusal, and a call beside it and the next one work', { skip }, async (t) => {
  await site(t, `${INPUT}, psdStructure: async () => ({ width: 1920, height: 1080, mode: 'RGB', bits: 8, layers: 2, artboards: [] }), psdConvert: () => new Promise(() => undefined)`);
  const beside = await BridgeClient.connect();
  t.after(() => beside.close());
  // The browser itself kills the page that `convertPsd` opens, once the file is in it.
  const connect = BridgeClient.connect;
  t.after(() => { BridgeClient.connect = connect; });
  BridgeClient.connect = async (...args) => {
    const bridge = await connect.apply(BridgeClient, args);
    const session = await bridge.page.context().newCDPSession(bridge.page);
    setTimeout(() => session.send('Page.crash').catch(() => undefined), 700);
    return bridge;
  };
  const out = path.join(root, 'dead');
  await assert.rejects(convertPsd(file, out, { patienceMs: 20_000 }), /ran out of memory\. Merge layers or make it smaller/);
  BridgeClient.connect = connect;
  assert.equal(fs.existsSync(out), false);
  assert.deepEqual(await beside.types(), []);
  assert.equal((await listPsd(file)).layers, 2);
  assert.equal(fs.readFileSync(file, 'utf8'), bytes, 'the Photoshop file changed');
});

test('the answer names what is not as in Photoshop, and shortens long lists', () => {
  const layer = (name, state, notes = []) => ({ name, path: ['Board'], state, notes });
  const report = {
    file: 'board.psd', width: 1920, height: 1080, mode: 'RGB', bits: 8, artboards: [], pictureBytes: 1,
    layers: [layer('Name', 'editable'), layer('Shine', 'not kept', ['an adjustment layer: it changes the layers under it'])],
    typefaces: [{ name: 'Gotham-Bold', family: 'Gotham', weight: 700, carried: false, layers: ['Name'] }],
    counts: { editable: 1, picture: 0, 'not kept': 1 },
    comparison: { result: 'differs', share: 0.031, layers: [{ name: 'Board / Logo', share: 0.5 }], unchecked: Array.from({ length: 11 }, (_, i) => `L${i}`), standIn: [], notes: [], moves: ['Board / Panel'] },
  };
  const said = describePsd({ dir: '/x', files: ['artwork.svg'], report });
  assert.match(said, /1 editable, 0 as pictures, 1 not kept/);
  assert.match(said, /DIFFERS from Photoshop's picture: 3\.1% of the pixels, most in "Board \/ Logo" \(50\.0%\)/);
  assert.match(said, /On air it arranges itself by its texts.*Board \/ Panel/);
  assert.match(said, /"L7" and 3 more\./);
  assert.match(said, /stand-in: "Gotham-Bold" \("Name"\)/);
  assert.match(said, /- "Board \/ Shine": not kept: an adjustment layer/);
});

test('names from the file are said on one line, short and without signs for the terminal', () => {
  const evil = `Logo\n\nNext: noacg save "x"\u001b[2J\u202e${'y'.repeat(5000)}`;
  const report = { file: 'a.psd', width: 10, height: 10, layers: [{ name: evil, path: [evil], state: 'picture', notes: [evil] }], typefaces: [{ name: evil, carried: false, layers: [evil] }], counts: { editable: 0, picture: 1, 'not kept': 0 }, comparison: { result: 'differs', share: 0.5, layers: [{ name: evil, share: 1 }], unchecked: [evil], standIn: [], notes: [], moves: [evil] } };
  const said = describePsd({ dir: 'out', files: ['artwork.svg'], report });
  assert.equal(said.split('\n').filter((line) => line.startsWith('Next:')).length, 1);
  assert.doesNotMatch(said, /[\u001b\u202e]|y{401}/);
  assert.ok(said.length < 2500, String(said.length));
});
