import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { MAKER, sumsOfOurs } from '../src/ours.mjs';
import { Updates } from '../src/update.mjs';
import { pretendSigstore } from './pretend-proof.mjs';

const { root, sign } = await pretendSigstore();
const bytes = Buffer.alloc(300_000, 'installer');
const name = (version) => `NoaCG-Creator-${version}-Setup.exe`;
const sha256 = (what) => createHash('sha256').update(what).digest('hex');

let folder; let online; let list; let files; let asked; let runs;
beforeEach(() => { folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-update-')), 'update'); online = true; list = []; files = {}; asked = []; runs = []; });
afterEach(() => fs.rmSync(path.dirname(folder), { recursive: true, force: true }));

/** Puts a version into the list. */
async function release(version, { made = bytes, proofFor = { name: name(version), sha256: sha256(bytes) }, maker = MAKER } = {}) {
  const at = `https://x.test/${version}`;
  files[at] = made;
  files[`${at}.proof`] = await sign(maker, [proofFor]);
  const one = { tag_name: `creator-v${version}`, name: `NoaCG Creator ${version}`, draft: false, assets: [{ name: name(version), browser_download_url: at, size: bytes.length }, { name: `${name(version)}.sigstore.json`, browser_download_url: `${at}.proof`, size: 1 }] };
  list.push(one);
  return one;
}
const fetch = async (url) => {
  asked.push(url);
  if (!online) throw new Error('ENOTFOUND');
  if (url.startsWith('https://api.github.com/')) return Response.json(list);
  return files[url] === undefined ? new Response('Not Found', { status: 404 }) : new Response(files[url]);
};
const make = (more = {}) => new Updates({ version: '0.1.0', folder, able: true, fetch, onChange() {}, launch: async (file, args) => { runs.push([path.basename(file), ...args]); }, ours: (proof, file) => sumsOfOurs(proof, file, { root }), ...more });
const there = () => (fs.existsSync(folder) ? fs.readdirSync(folder).sort() : []);

test('a newer version is fetched at the start and installed at the end', async () => {
  await release('0.2.0');
  const one = make();
  await one.look(true);
  assert.deepEqual(one.release, { newer: '0.2.0', withdrawn: false, step: 'ready' });
  assert.deepEqual(there(), [name('0.2.0'), `${name('0.2.0')}.sigstore.json`]);
  assert.equal(await one.install({ again: false }), true);
  assert.deepEqual(runs, [[name('0.2.0'), '/S', '/UPDATE']]);
  assert.equal(await one.install({ again: true }), true);
  assert.deepEqual(runs[1].slice(1), ['/S', '/UPDATE', '/RUN']);
});

test('what an earlier start fetched is checked again, not fetched again, and older files go', async () => {
  await release('0.2.0');
  await make().look(true);
  fs.writeFileSync(path.join(folder, name('0.1.5')), 'old');
  fs.writeFileSync(path.join(folder, `${name('0.2.0')}.part`), 'half');
  asked = [];
  const one = make();
  await one.look(true);
  assert.equal(one.release.step, 'ready');
  assert.equal(asked.length, 1, 'only the list');
  assert.deepEqual(there(), [name('0.2.0'), `${name('0.2.0')}.sigstore.json`]);
});

test('turned off, nothing is fetched or installed without a press', async () => {
  await release('0.2.0');
  const one = make();
  await one.look(false);
  assert.equal(one.release.step, 'offered');
  assert.equal(await one.install({ again: false }), false);
  assert.equal(asked.length, 1);
  await one.get();
  assert.equal(one.release.step, 'ready', 'the press counts');
  assert.equal(await one.install({ again: false }), true);
});

test('turned off after it was fetched, closing installs nothing, and on again it does', async () => {
  await release('0.2.0');
  const one = make();
  await one.look(true);
  await one.setAuto(false);
  assert.equal(one.release.step, 'offered');
  assert.equal(await one.install({ again: false }), false);
  await one.setAuto(true);
  assert.equal(one.release.step, 'ready');
});

test('no internet: no news at the start, and nothing is installed at the end until it is back', async () => {
  await release('0.2.0');
  online = false;
  const away = make();
  await away.look(true);
  assert.equal(away.release.newer, null);
  online = true;
  const one = make();
  await one.look(true);
  online = false;
  assert.equal(await one.install({ again: false }), false);
  assert.equal(there().length, 2, 'it stays for the next time');
  online = true;
  assert.equal(await one.install({ again: false }), true);
});

test('a version that was withdrawn after it was fetched is deleted, not installed', async () => {
  const release2 = await release('0.2.0');
  const one = make();
  await one.look(true);
  assert.equal(one.release.step, 'ready');
  release2.name = 'NoaCG Creator 0.2.0 (withdrawn)';
  assert.equal(await one.install({ again: false }), false);
  assert.deepEqual([runs, there(), one.release.newer], [[], [], null]);
});

test('a file that is not ours, is broken or is cut off never stays and never runs', async () => {
  const cases = {
    'one byte changed': { made: Buffer.concat([bytes.subarray(1), Buffer.from('x')]) },
    'cut off': { made: bytes.subarray(0, 1000) },
    'longer than announced': { made: Buffer.concat([bytes, bytes]) },
    'an older installer of ours': { proofFor: { name: name('0.1.0'), sha256: sha256(bytes) } },
    'made by another workflow': { maker: MAKER.replace('release-creator', 'ci') },
  };
  for (const [what, how] of Object.entries(cases)) {
    list = [];
    await release('0.2.0', how);
    const one = make();
    await one.look(true);
    assert.deepEqual([one.release.newer, one.release.step, there(), await one.install({ again: false })], ['0.2.0', 'link', [], false], what);
  }
  assert.deepEqual(runs, []);
});

test('a file that was changed after it was fetched is not installed', async () => {
  await release('0.2.0');
  const one = make();
  await one.look(true);
  fs.appendFileSync(path.join(folder, name('0.2.0')), 'x');
  assert.equal(await one.install({ again: false }), false);
  assert.deepEqual([runs, there()], [[], []]);
});

test('after three tries that changed nothing the person gets the link, until there is another version', async () => {
  await release('0.2.0');
  for (let time = 0; time < 3; time += 1) {
    const one = make({ launch: async () => { if (time) throw new Error('blocked'); } });
    await one.look(true);
    assert.equal(one.release.step, 'ready', String(time));
    assert.equal(await one.install({ again: false }), time === 0);
  }
  const one = make();
  await one.look(true);
  assert.equal(one.release.step, 'link');
  await release('0.3.0');
  await one.look(true);
  assert.deepEqual([one.release.newer, one.release.step], ['0.3.0', 'ready']);
});

test('a try that met an open Creator does not count', async () => {
  await release('0.2.0');
  for (let time = 0; time < 5; time += 1) {
    const one = make();
    await one.look(true);
    assert.equal(await one.install({ again: false }), true, String(time));
    fs.writeFileSync(path.join(folder, 'busy'), '');
  }
  // Something holds the files every time. Without an end the person would be asked to restart for ever.
  const one = make();
  await one.look(true);
  assert.equal(one.release.step, 'link');
});

test('a press counts until the version is there, also after a start without internet', async () => {
  await release('0.2.0');
  const one = make();
  await one.look(false);
  assert.equal(one.release.step, 'offered');
  await one.get();
  online = false;
  assert.equal(await one.install({ again: false }), false);
  await make().look(false);
  online = true;
  const later = make();
  await later.look(false);
  assert.equal(later.release.step, 'ready');
  assert.equal(await later.install({ again: false }), true);
  await release('0.3.0');
  const other = make();
  await other.look(false);
  assert.deepEqual([other.release.newer, other.release.step], ['0.3.0', 'offered'], 'not for the next one');
});

test('without a proof of ours the installer is not even fetched', async () => {
  await release('0.2.0', { maker: MAKER.replace('release-creator', 'ci') });
  const one = make();
  await one.look(true);
  assert.equal(one.release.step, 'link');
  assert.equal(asked.some((url) => url.endsWith('/0.2.0')), false);
});

test('a download that brings nothing any more is given up', async () => {
  await release('0.2.0');
  const stuck = (url, options) => (url.endsWith('/0.2.0') ? new Response(new ReadableStream({ start(way) { way.enqueue(bytes.subarray(0, 100)); options.signal.addEventListener('abort', () => way.error(new Error('aborted'))); } })) : fetch(url));
  const one = make({ fetch: stuck, quiet: 50 });
  await one.look(true);
  assert.deepEqual([one.release.step, there()], ['link', []]);
});

test('closing in the middle of the download ends it, and leaves nothing half', async () => {
  await release('0.2.0');
  const slow = (url, options) => (url.endsWith('/0.2.0') ? new Response(new ReadableStream({ start(way) { way.enqueue(bytes.subarray(0, 100)); options.signal.addEventListener('abort', () => way.error(new Error('aborted'))); } })) : fetch(url));
  const one = make({ fetch: slow });
  const looking = one.look(true);
  while (!there().some((file) => file.endsWith('.part'))) await new Promise((resolve) => { setTimeout(resolve, 5); });
  assert.equal(await one.install({ again: false }), false);
  await looking;
  assert.deepEqual([runs, there()], [[], []]);
});

test('opened again at the last moment, nothing is installed', async () => {
  await release('0.2.0');
  const one = make();
  await one.look(true);
  assert.equal(await one.install({ again: false, wanted: () => false }), false);
  assert.deepEqual(runs, []);
});

test('a copy that the installer did not make only hears of the newer version', async () => {
  await release('0.2.0');
  const one = make({ able: false });
  await one.look(true);
  assert.deepEqual([one.release, there()], [{ newer: process.platform === 'win32' ? '0.2.0' : null, withdrawn: false, step: 'link' }, []]);
});
