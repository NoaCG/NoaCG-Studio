// The copy of NoaCG's page that Creator keeps (src/page.mjs). When the `noacg` command uses a copy is
// proved in cli/test/kept-page.test.mjs, and that the verdicts are the same in test/page.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import promises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after, beforeEach } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { findKeptPage, noteSite } from '@noacg/cli/dist/keptPage.js';
import { freshPage, getPage, keepPagesIn, readyPages } from '../src/page.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'noacg-creator-page-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const SITE = 'https://site.test';
let to;
beforeEach(() => {
  process.env.NOACG_URL = SITE;
  to = fs.mkdtempSync(path.join(root, 'pages-'));
  keepPagesIn(to);
});

const OLD = { commit: 'a'.repeat(40), made: '2026-12-01T10:00:00.000Z' };
const NOW = { commit: 'b'.repeat(40), made: '2026-12-20T10:00:00.000Z' };
const NEW = { commit: 'c'.repeat(40), made: '2026-12-27T10:00:00.000Z' };
const filesOf = ({ commit }) => ({ '/bridge': `<!doctype html>${commit}`, '/version.json': '{}', '/assets/a-1.js': `go("${commit}")`, '/fonts/a.woff2': 'font' });
/** A site with this build. `change` can alter its list, `instead` an answer. */
function site(build, { change = (list) => list, instead = {} } = {}) {
  const files = filesOf(build);
  const list = change({ v: 1, bridge: 1, ...build, files: Object.entries(files).map(([name, body]) => ({ path: name, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex'), headers: {} })) });
  const asked = [];
  const answers = { ...files, '/bridge-files.json': JSON.stringify(list), ...instead };
  const get = async (url) => {
    const name = url.slice(SITE.length);
    asked.push(name);
    const body = answers[name];
    if (body instanceof Error) throw body;
    return new Response(body ?? 'gone', { status: body === undefined ? 404 : 200 });
  };
  return Object.assign(get, { asked });
}
const kept = () => fs.readdirSync(to).filter((name) => !name.startsWith('site-')).sort();

test('the whole page is kept, once', async () => {
  const fetch = site(NOW);
  assert.deepEqual(await getPage({ fetch, to }), { commit: NOW.commit, fetched: true });
  assert.deepEqual(kept(), [NOW.commit]);
  assert.equal(findKeptPage(to, SITE)?.commit, NOW.commit, 'the command takes it');
  fetch.asked.length = 0;
  assert.deepEqual(await getPage({ fetch, to }), { commit: NOW.commit, fetched: false });
  assert.deepEqual(fetch.asked, ['/bridge-files.json']);
});

test('a page that was damaged is fetched again', async () => {
  await getPage({ fetch: site(NOW), to });
  fs.writeFileSync(path.join(to, NOW.commit, 'fonts', 'a.woff2'), 'fond');
  assert.equal(findKeptPage(to, SITE), null);
  assert.equal((await getPage({ fetch: site(NOW), to })).fetched, true);
  assert.equal(findKeptPage(to, SITE)?.commit, NOW.commit);
});

test('a list or a file that is not right changes nothing', async () => {
  await getPage({ fetch: site(NOW), to });
  const file = (more) => (list) => ({ ...list, files: [...list.files, { path: '/x.js', bytes: 1, sha256: '', headers: {}, ...more }] });
  for (const [what, more] of Object.entries({
    'the site is away': { instead: { '/bridge-files.json': new Error('ENOTFOUND') } },
    'no list': { instead: { '/bridge-files.json': undefined } },
    'a page of a hotel instead of the list': { instead: { '/bridge-files.json': '<html>' } },
    'a list of another form': { change: (list) => ({ ...list, v: 2 }) },
    'a protocol that this version does not speak': { change: (list) => ({ ...list, bridge: 9 }) },
    'a build without a commit': { change: (list) => ({ ...list, commit: 'unknown' }) },
    'a commit that names another folder': { change: (list) => ({ ...list, commit: '../../away' }) },
    'a file outside the folder': { change: file({ path: '/../../away.js' }) },
    'a file of Windows outside the folder': { change: file({ path: '/..\\away.js' }) },
    'too many files': { change: (list) => ({ ...list, files: Array.from({ length: 201 }, () => list.files[0]) }) },
    'too many bytes': { change: file({ bytes: 31e6 }) },
    'a size that is no number': { change: file({ bytes: '1' }) },
    'a missing file': { instead: { '/fonts/a.woff2': undefined } },
    'a file of a newer version': { instead: { '/assets/a-1.js': 'go("other")' } },
    'a break in the middle': { instead: { '/assets/a-1.js': new Error('ECONNRESET') } },
  })) {
    await assert.rejects(getPage({ fetch: site(NEW, more), to }), undefined, what);
    assert.deepEqual(kept(), [NOW.commit], what);
  }
  assert.equal(fs.existsSync(path.join(root, 'away.js')), false);
});

test('after a file that is wrong the other downloads stop, and nothing stays behind', async () => {
  const names = Array.from({ length: 20 }, (_none, i) => `/assets/more-${i}.js`);
  const more = (list) => ({ ...list, files: [...list.files.filter((one) => one.path !== '/fonts/a.woff2'), ...names.map((name) => ({ ...list.files[2], path: name }))] });
  const whole = site(NEW, { change: more, instead: { '/version.json': undefined, ...Object.fromEntries(names.map((name) => [name, filesOf(NEW)['/assets/a-1.js']])) } });
  let running = 0;
  const slow = async (url, { signal }) => {
    if (!/more|assets/.test(url)) return whole(url);
    running += 1;
    try { await setTimeout(150, null, { signal }); return await whole(url); } finally { running -= 1; }
  };
  await assert.rejects(getPage({ fetch: slow, to }), /version\.json was answered with 404/);
  assert.equal(running, 0);
  assert.ok(whole.asked.length < 5, `${whole.asked}`);
  await setTimeout(300);
  assert.deepEqual(kept(), []);
});

test('an answer that is longer than the list says is not read to its end', async () => {
  let sent = 0;
  const endless = () => new Response(new ReadableStream({ pull(to) { sent += 1; to.enqueue(new Uint8Array(1000)); } }));
  const normal = site(NOW);
  await assert.rejects(getPage({ fetch: async (url) => (url.endsWith('/bridge') ? endless() : normal(url)), to }), /larger than/);
  await assert.rejects(getPage({ fetch: async () => endless(), to }), /larger than/);
  assert.ok(sent < 1100, `${sent}`);
  assert.deepEqual(kept(), []);
});

test('a page of the installer that cannot be copied leaves nothing behind', async () => {
  const shipped = fs.mkdtempSync(path.join(root, 'shipped-'));
  await getPage({ fetch: site(NOW), to: shipped });
  fs.writeFileSync(path.join(to, NOW.commit), 'a file in its place');
  const { rename } = promises;
  promises.rename = async () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); };
  try { await assert.rejects(readyPages(shipped), /full/); } finally { promises.rename = rename; }
  assert.deepEqual(kept(), []);
});

test('after a check with a newer page of the site, that page is fetched', async () => {
  await getPage({ fetch: site(NOW), to });
  noteSite(to, SITE, NOW);
  const same = site(NOW);
  assert.equal((await freshPage({ fetch: same })).fetched, false);
  same.asked.length = 0;
  assert.equal(await freshPage({ fetch: same }), null);
  assert.deepEqual(same.asked, [], 'nothing is asked while the page is the same');
  noteSite(to, SITE, NEW);
  // The list arrives and a file does not: the older page is there, and the command does not use it.
  assert.equal(await freshPage({ fetch: site(NEW, { instead: { '/bridge': undefined } }) }), null);
  assert.equal(findKeptPage(to, SITE), null);
  const [one, other] = await Promise.all([freshPage({ fetch: site(NEW) }), freshPage({ fetch: site(NEW) })]);
  assert.equal(one, other, 'one at a time');
  assert.equal(findKeptPage(to, SITE)?.commit, NEW.commit);
  assert.deepEqual(kept(), [NOW.commit, NEW.commit], 'a check can still be reading the one before');
});

test('at the start the site is asked, and from then on an older copy is out of date', async () => {
  await getPage({ fetch: site(NOW), to });
  noteSite(to, SITE, NOW);
  assert.equal(await freshPage({ fetch: site(NEW, { instead: { '/fonts/a.woff2': undefined } }), ask: true }), null);
  assert.equal(findKeptPage(to, SITE), null);
  assert.equal((await freshPage({ fetch: site(NEW) })).commit, NEW.commit);
});

test('a list that comes late does not take the place of what a command noted meanwhile', async () => {
  await getPage({ fetch: site(OLD), to });
  noteSite(to, SITE, OLD);
  const late = site(NOW);
  await freshPage({ fetch: async (url) => { if (url.endsWith('/bridge-files.json')) noteSite(to, SITE, NEW); return late(url); }, ask: true });
  assert.equal(findKeptPage(to, SITE), null);
  assert.equal((await freshPage({ fetch: site(NEW) })).commit, NEW.commit);
});

test('a copy that was damaged since the last start is fetched again', async () => {
  await getPage({ fetch: site(NOW), to });
  noteSite(to, SITE, NOW);
  fs.rmSync(path.join(to, NOW.commit, 'assets'), { recursive: true });
  const fetch = site(NOW);
  keepPagesIn(to, fetch);
  assert.deepEqual(await freshPage(), { commit: NOW.commit, fetched: true });
  assert.equal(await freshPage(), null, 'once in a run');
});

test('without a folder for copies nothing is fetched', async () => {
  const fetch = site(NOW);
  keepPagesIn('', fetch);
  delete process.env.NOACG_KEPT_PAGE;
  assert.equal(await freshPage({ ask: true }), null);
  assert.deepEqual(fetch.asked, []);
});

test('at the start the page of the installer is taken when it is the newest, and old ones go', async () => {
  const shipped = fs.mkdtempSync(path.join(root, 'shipped-'));
  await readyPages(shipped);
  assert.deepEqual(kept(), []);
  await getPage({ fetch: site(NOW), to: shipped });
  await getPage({ fetch: site(OLD), to });
  fs.mkdirSync(path.join(to, '.half'));
  await readyPages(shipped);
  assert.deepEqual(kept(), [NOW.commit]);
  assert.equal(findKeptPage(to, SITE)?.commit, NOW.commit);

  await getPage({ fetch: site(NEW), to });
  await readyPages(shipped);
  assert.deepEqual(kept(), [NEW.commit], 'an older installer changes nothing');
  assert.ok(findKeptPage(shipped, SITE), 'the one of the installer stays where it is');

  // The site went back to the build before.
  await getPage({ fetch: site(NOW), to });
  noteSite(to, SITE, NOW);
  await readyPages(shipped);
  assert.deepEqual(kept(), [NOW.commit, NEW.commit]);
});

test('the page of another address is not the page of this one', async () => {
  const shipped = fs.mkdtempSync(path.join(root, 'shipped-'));
  await getPage({ fetch: site(NOW), to: shipped });
  process.env.NOACG_URL = 'https://own.test';
  await readyPages(shipped);
  assert.deepEqual(kept(), []);
});
