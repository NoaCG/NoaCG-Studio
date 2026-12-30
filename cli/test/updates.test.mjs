// A newer Bridge that the running one gets by itself (issue #5168): what is offered, what an opened Bridge starts, and
// what the two say to each other. The real programs do the same on Windows in test/updates-exe.mjs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { Out } from '../dist/output.js';
import { runNewer } from '../dist/update/launch.js';
import { MAKER, sumsOfOurs } from '../dist/update/ours.js';
import { after, fileOf, PROOF, read } from '../dist/update/releases.js';
import { choose, Store } from '../dist/update/store.js';
import { Updates } from '../dist/update/updates.js';
import { getUpdate } from '../dist/update/worker.js';

const sum = (bytes) => createHash('sha256').update(bytes).digest('hex');
/** A proof of this test: the checksum and the name, in plain words. The real one is tried below. */
const ours = (proof, name) => { const said = JSON.parse(proof); return said.name === name ? [said.sum] : []; };
const proofOf = (version, bytes) => JSON.stringify({ name: fileOf(version), sum: sum(bytes) });
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const until = async (is) => { for (let i = 0; i < 400; i += 1) { if (await is()) return; await wait(10); } assert.fail(`never: ${is}`); };

let folder; let store;
beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), 'noacg-updates-')); store = new Store(path.join(folder, 'update'), ours); });
afterEach(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

const release = (version, more = {}) => ({ tag_name: `bridge-v${version}`, name: `NoaCG Bridge ${version}`, draft: false, prerelease: false, published_at: '2026-01-01T00:00:00Z', assets: [fileOf(version), fileOf(version) + PROOF].map((name) => ({ name, size: 9, browser_download_url: `http://x/${name}` })), ...more });

test('the newest version of the Bridge itself is offered, and nothing that is withdrawn, a draft or older', () => {
  assert.deepEqual([after('0.10.0', '0.9.9'), after('0.9.9', '0.10.0'), after('1.0.0', '1.0.0'), after('1.0', '0.9.0')], [true, false, false, false]);
  const list = [release('0.21.0'), release('0.23.0', { name: 'NoaCG Bridge 0.23.0 (withdrawn)' }), release('0.24.0', { draft: true }), release('0.25.0', { prerelease: true }), release('0.22.0'), { ...release('0.30.0'), tag_name: 'cli-v0.30.0' }, release('0.19.0')];
  const { newest, withdrawn } = read(list, '0.20.0');
  assert.deepEqual([newest.version, newest.files.proof, withdrawn], ['0.22.0', `http://x/${fileOf('0.22.0')}${PROOF}`, ['0.23.0']]);
  assert.equal(read(list, '0.22.0').newest, null);
  assert.equal(read([{ ...release('0.21.0'), assets: release('0.21.0').assets.slice(0, 1) }], '0.20.0').newest.files, null, 'without a proof only by hand');
});

test('a file counts only with the word of GitHub about our own release job, by its name and content', () => {
  const real = fs.readFileSync(new URL('../../creator/test/real-proof.json', import.meta.url), 'utf8');
  assert.throws(() => sumsOfOurs(real, 'x'), /made by/);
  const maker = /made by (.+)$/.exec((() => { try { sumsOfOurs(real, 'x'); } catch (error) { return error.message; } })())[1];
  assert.deepEqual(sumsOfOurs(real, 'x', { maker }), [], 'another file of that maker');
  assert.match(MAKER, /^https:\/\/github\.com\/NoaCG\/NoaCG-Studio\/\.github\/workflows\/release-bridge\.yml@refs\/heads\/main$/);
  assert.ok(fs.existsSync(new URL('../../.github/workflows/release-bridge.yml', import.meta.url)), 'every Bridge out there compares this name');
  assert.equal(fs.readFileSync(new URL('../src/update/trusted-root.json', import.meta.url), 'utf8'), fs.readFileSync(new URL('../../creator/src/trusted-root.json', import.meta.url), 'utf8'), 'the same keys as Creator');
});

test('the opened file starts the newest accepted version, then the last good one, and never one that it should not', () => {
  const state = { auto: false, next: { version: '0.25.0', opened: '0.19.0' }, good: { version: '0.24.0', opened: '0.19.0' }, bad: [], withdrawn: [] };
  assert.deepEqual(choose(state, '0.19.0'), ['0.25.0', '0.24.0']);
  assert.deepEqual(choose({ ...state, bad: ['0.25.0'] }, '0.19.0'), ['0.24.0']);
  assert.deepEqual(choose({ ...state, withdrawn: ['0.24.0'] }, '0.19.0'), ['0.25.0']);
  assert.deepEqual(choose(state, '0.18.0'), [], 'an older file was opened on purpose');
  assert.deepEqual(choose(state, '0.24.0'), ['0.25.0'], 'a newer file was opened by hand');
  assert.deepEqual(choose(state, '0.25.0'), []);
});

test('the version that worked is kept for the next one, and what a newer Bridge wrote is left as it is', async () => {
  await store.change(() => ({ later: 'kept' }));
  await store.accept('0.21.0', '0.20.0');
  await store.accept('0.22.0', '0.20.0');
  assert.equal((await store.read()).good, undefined, '0.21.0 never ran');
  await store.worked('0.22.0');
  await store.accept('0.23.0', '0.20.0');
  await store.failed('0.23.0');
  const { next, good, bad, later } = await store.read();
  assert.deepEqual([next.version, good.version, bad, later], ['0.23.0', '0.22.0', ['0.23.0'], 'kept']);
  await store.accept('0.24.0', '0.20.0');
  assert.equal((await store.read()).good.version, '0.22.0', 'one that failed is never the good one');
  await store.accept('0.23.0', '0.20.0');
  assert.deepEqual((await store.read()).bad, [], 'pressed again');
  fs.writeFileSync(path.join(store.folder, 'state.json'), '{"next":');
  assert.deepEqual(choose(await store.read(), '0.20.0'), []);
});

/** A Bridge of this test: a script over the channel. */
const script = (code) => () => spawn(process.execPath, ['-e', `const say = (t, more) => new Promise((r) => process.send({ t, ...more }, r)); const go = new Promise((r) => process.on('message', r)); (async () => { ${code} })();`], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
const have = async (version, opened = '0.20.0') => { await store.accept(version, opened); fs.writeFileSync(store.exe(version), version); fs.writeFileSync(store.exe(version) + PROOF, proofOf(version, version)); };
const opens = (programs, patience = 30) => {
  const started = [];
  const log = [];
  return runNewer({ store, own: '0.20.0', out: Object.assign(new Out(false), { log: (line) => log.push(line) }), patience, start: (file) => { const version = /Bridge-(.+)\.exe/.exec(file)[1]; started.push(version); return programs[version](); } }).then((code) => ({ code, started, log }));
};
const WORKS = script("await say('ready'); const said = await go; await say('stopping'); process.exit(said.version === '0.20.0' && said.file ? 0 : 9);");

test('a version that works runs instead of the opened file, and its exit code counts', async () => {
  await have('0.21.0');
  assert.deepEqual(await opens({ '0.21.0': WORKS }), { code: 0, started: ['0.21.0'], log: [] });
  assert.deepEqual((await store.read()).bad, []);
});

test('one that ends, hangs or is not there leads to the last good one, and then to the opened file', async () => {
  await have('0.21.0');
  await store.worked('0.21.0');
  await have('0.22.0');
  const first = await opens({ '0.21.0': WORKS, '0.22.0': script('process.exit(0);') });
  assert.deepEqual([first.code, first.started, first.log.length], [0, ['0.22.0', '0.21.0'], 1]);
  assert.deepEqual((await opens({ '0.21.0': WORKS })).started, ['0.21.0'], 'and is not tried by itself again');
  const second = await opens({ '0.21.0': script('for (;;);') }, 1);
  assert.deepEqual([second.code, second.started], [null, ['0.21.0']]);
  await have('0.23.0');
  assert.equal((await opens({ '0.23.0': () => spawn(path.join(folder, 'nowhere'), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }) })).code, null);
  assert.deepEqual((await store.read()).bad, ['0.22.0', '0.21.0', '0.23.0']);
});

test('after it took the port nothing is started over, and a crash counts at the next opening', async () => {
  await have('0.21.0');
  assert.deepEqual(await opens({ '0.21.0': script("await say('ready'); await go; process.exit(7);") }), { code: 7, started: ['0.21.0'], log: [] });
  assert.deepEqual((await opens({})).code, null);
});

test('a wrong option, a taken port and an end on purpose are no fault of the version', async () => {
  await have('0.21.0');
  assert.equal((await opens({ '0.21.0': script("await say('cannot', { usage: true }); process.exit(2);") })).code, null);
  assert.equal((await opens({ '0.21.0': script("await say('ready'); await go; await say('stopping'); process.exit(2);") })).code, 2);
  assert.deepEqual((await store.read()).bad, []);
});

test('a window that is closed before the version was ready is no fault of the version, and nothing else starts', async () => {
  await have('0.21.0');
  await store.worked('0.21.0');
  await have('0.22.0');
  // As Windows ends it. No other system knows such a number.
  const closed = (code) => () => { const child = Object.assign(new EventEmitter(), { pid: 1, kill: () => {} }); setTimeout(() => child.emit('exit', code), 10); return child; };
  for (const code of [0xc000013a, 0x40010004]) assert.deepEqual(await opens({ '0.22.0': closed(code) }), { code: 0, started: ['0.22.0'], log: [] });
  assert.deepEqual((await store.read()).bad, []);
});

test('Ctrl+C while a version is looked at starts nothing', async () => {
  await have('0.21.0');
  const proven = store.proven.bind(store);
  for (const result of [true, false]) {
    store.proven = async (version) => { process.emit('SIGINT'); return result && proven(version); };
    assert.deepEqual(await opens({}), { code: 0, started: [], log: [] });
  }
});

test('a file that changed since is not started, and is no failed try either', async () => {
  await have('0.21.0');
  fs.appendFileSync(store.exe('0.21.0'), 'x');
  assert.deepEqual(await opens({}), { code: null, started: [], log: [] });
  assert.deepEqual([(await store.read()).bad, (await store.read()).next], [[], undefined]);
});

/** GitHub, on this computer. */
async function github(bytes, proof, { stall = false } = {}) {
  const asked = [];
  const server = http.createServer((request, response) => {
    asked.push(request.url);
    if (request.url === '/proof') return void response.end(proof);
    response.write(bytes.subarray(0, 10));
    if (!stall) response.end(bytes.subarray(10));
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const at = `http://127.0.0.1:${server.address().port}`;
  return { asked, files: { version: '0.21.0', from: `${at}/exe`, proof: `${at}/proof`, size: bytes.length }, close: () => { server.closeAllConnections(); server.close(); } };
}
const opened = { version: '0.20.0', file: '/opened' };

test('a version is got, checked by the opened file too, and started once', async () => {
  const bytes = Buffer.alloc(300_000, 7);
  const { files, asked, close } = await github(bytes, proofOf('0.21.0', bytes));
  const runs = [];
  const ends = async (...run) => { runs.push(run); return true; };
  const percents = [];
  fs.mkdirSync(store.folder, { recursive: true });
  fs.writeFileSync(path.join(store.folder, 'NoaCG-Bridge-0.18.0.exe'), 'old');
  fs.mkdirSync(path.join(folder, 'midi'));
  try {
    const began = Date.now();
    await getUpdate(store, { files, running: '0.20.0', opened }, (done) => percents.push(done), { ends, perSecond: 400_000 });
    assert.ok(Date.now() - began > 200, 'not faster than allowed');
    assert.deepEqual(runs, [['/opened', ['--update-check', '0.21.0'], 10], [store.exe('0.21.0'), ['--help'], 0]]);
    assert.equal(percents.at(-1), 100);
    assert.deepEqual(fs.readdirSync(store.folder).sort(), [fileOf('0.21.0'), fileOf('0.21.0') + PROOF]);
    await store.accept('0.21.0', '0.20.0');
    assert.ok(fs.existsSync(path.join(folder, 'midi')), 'what the Bridge unpacked beside it stays');
    await getUpdate(store, { files, running: '0.20.0', opened }, () => {}, { ends });
    assert.deepEqual(asked, ['/proof', '/exe'], 'got once');
  } finally { close(); }
});

test('what is not ours, stands still, or does not start here is never used', async () => {
  const bytes = Buffer.alloc(1000, 7);
  const yes = async () => true;
  const refused = async (server, how, why) => {
    try { await assert.rejects(getUpdate(store, { files: { ...server.files, ...how.files }, running: '0.20.0', opened }, () => {}, { ends: yes, ...how }), why); } finally { server.close(); }
  };
  await refused(await github(bytes, proofOf('0.21.0', Buffer.from('other'))), {}, /not the file/);
  assert.deepEqual(fs.readdirSync(store.folder), []);
  const other = await github(bytes, proofOf('0.22.0', bytes));
  await refused(other, {}, /another file/);
  assert.deepEqual(other.asked, ['/proof'], 'the large file is not even asked for');
  await refused(await github(bytes, proofOf('0.21.0', bytes), { stall: true }), { quiet: 100 }, /abort/i);
  await refused(await github(bytes, proofOf('0.21.0', bytes)), { files: { size: 500 } }, /More than/);
  await refused(await github(bytes, proofOf('0.21.0', bytes)), { ends: async (file) => file !== '/opened' }, /does not accept/);
  await refused(await github(bytes, proofOf('0.21.0', bytes)), { ends: async (file) => file === '/opened' }, /does not start/);
});

const made = [];
afterEach(() => { for (const one of made.splice(0)) one.close(); });
function running(list, says = "process.once('message', () => process.send({ t: 'ready' }));") {
  const log = []; const jobs = [];
  const one = new Updates({ version: '0.20.0', opened, store, log: (line) => log.push(line), list: async () => list(), worker: () => { jobs.push(1); return spawn(process.execPath, ['-e', says], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }); } });
  made.push(one);
  return { one, log, jobs, step: async () => (await one.view()).step };
}

test('nothing is got without a press, and the press is answered at once', async () => {
  const { one, log, jobs, step } = running(() => [release('0.21.0')]);
  await one.look();
  assert.deepEqual(await one.view(), { version: '0.20.0', opened: '0.20.0', newer: '0.21.0', withdrawn: false, auto: false, step: 'offered' });
  assert.deepEqual([jobs.length, log.length], [0, 1]);
  one.get();
  one.get();
  assert.equal(await step(), 'fetching');
  await until(async () => await step() === 'ready');
  assert.equal(jobs.length, 1);
  assert.deepEqual((await store.read()).next, { version: '0.21.0', opened: '0.20.0' });
});

test('the switch pressed just as a version arrives: both are kept', async () => {
  for (let i = 0; i < 10; i += 1) {
    await store.change(() => ({ auto: false, next: undefined }));
    const { one, step } = running(() => [release('0.21.0')]);
    await one.look();
    one.get();
    while (await step() === 'fetching') await one.setAuto(true);
    const { auto, next } = await store.read();
    assert.deepEqual([auto, next?.version], [true, '0.21.0']);
  }
});

test('a version that the next start would not use is offered again', async () => {
  await have('0.21.0');
  const { one, step } = running(() => [release('0.21.0')]);
  await one.look();
  assert.equal(await step(), 'ready');
  fs.rmSync(store.exe('0.21.0'));
  await one.look();
  assert.equal(await step(), 'offered', 'a virus scanner took it');
  await have('0.21.0', '0.20.5');
  await one.look();
  assert.equal(await step(), 'offered', 'it was got with a newer file than the opened one');
});

test('whatever GitHub answers, the Bridge goes on', async () => {
  for (const list of [[{}], [null], [{ tag_name: 'bridge-v0.21.0' }]]) {
    const { one } = running(() => list);
    one.start();
    await wait(50);
    assert.equal((await one.view()).newer, null);
  }
});

test('a Bridge that stops while it asks GitHub starts nothing any more', async () => {
  await store.change(() => ({ auto: true }));
  let answer;
  const { one, jobs } = running(() => new Promise((resolve) => { answer = resolve; }));
  const look = one.look();
  one.close();
  answer([release('0.21.0')]);
  await look;
  assert.equal(jobs.length, 0);
});

test('the switch takes a version by itself once it is public for three days, and none that failed', async () => {
  let published_at = new Date().toISOString();
  const { one, jobs, step } = running(() => [release('0.21.0', { published_at })]);
  await one.look();
  await one.setAuto(true);
  assert.deepEqual([jobs.length, (await one.view()).auto], [0, true]);
  published_at = new Date(Date.now() - 4 * 86_400_000).toISOString();
  await store.failed('0.21.0');
  await one.look();
  assert.equal(jobs.length, 0);
  await store.change(() => ({ bad: [] }));
  await one.look();
  assert.equal(jobs.length, 1);
  await until(async () => await step() === 'ready');
});

test('a download that fails leaves the way to the page, and a stop ends it', async () => {
  const failing = running(() => [release('0.21.0')], 'process.exit(1)');
  await failing.one.look();
  failing.one.get();
  await until(async () => await failing.step() === 'link');
  assert.equal((await store.read()).next, undefined);
  const slow = running(() => [release('0.21.0')], 'setInterval(() => {}, 1000)');
  await slow.one.look();
  slow.one.get();
  slow.one.close();
  assert.equal(slow.one.child, null);
});

test('a version that was withdrawn is said, and is not used from the next start on', async () => {
  await have('0.21.0');
  const { one, log } = running(() => [release('0.20.0', { name: 'withdrawn' }), release('0.21.0', { name: 'withdrawn' })]);
  await one.look();
  assert.deepEqual([(await one.view()).withdrawn, (await one.view()).newer, log.length], [true, null, 1]);
  assert.deepEqual(choose(await store.read(), '0.20.0'), []);
  const later = running(() => [release('0.20.0')]);
  await later.one.look();
  assert.deepEqual([(await store.read()).withdrawn, (await later.one.view()).withdrawn], [['0.21.0'], false], 'no longer in the list, and offered again');
});

test('without the internet nothing changes', async () => {
  const { one, log } = running(() => null);
  await one.look();
  assert.deepEqual([(await one.view()).newer, log], [null, []]);
});
