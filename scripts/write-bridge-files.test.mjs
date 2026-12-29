// guards: scripts/write-bridge-files.mjs, vercel.json, package.json
//
// The list of the files the /bridge page is made of. That it is the whole page, in a real build and a
// real browser, is proved in scripts/deploy-skew-build.test.mjs.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { bridgeFiles, closure, headersFor, licences, WORKER_PACKAGES } from './write-bridge-files.mjs';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

test('the list holds what the page loads later, and what that loads', () => {
  const manifest = {
    'bridge.html': { file: 'assets/bridge.js', css: ['assets/bridge.css'], imports: ['_shared.js'], dynamicImports: ['src/late.ts'] },
    '_shared.js': { file: 'assets/shared.js' },
    'src/late.ts': { file: 'assets/late.js', assets: ['assets/late.wasm'], imports: ['_shared.js'], dynamicImports: ['bridge.html'] },
    'app.html': { file: 'assets/app.js' },
  };
  assert.deepEqual(closure(manifest, 'bridge.html').sort(), ['assets/bridge.css', 'assets/bridge.js', 'assets/late.js', 'assets/late.wasm', 'assets/shared.js']);
  assert.throws(() => closure({ 'bridge.html': { file: 'a.js', imports: ['_gone.js'] } }, 'bridge.html'), /_gone\.js/);
});

test('each file gets the headers vercel.json gives its address', () => {
  const vercel = JSON.parse(read('vercel.json'));
  const page = headersFor('/bridge', vercel);
  assert.match(page['Content-Security-Policy'], /form-action 'self'/);
  assert.match(page['X-Robots-Tag'], /noindex/);
  assert.equal(headersFor('/fonts/inter.woff2', vercel)['Access-Control-Allow-Origin'], '*');
  assert.equal(headersFor('/output', vercel)['X-Frame-Options'], undefined, 'the rule that leaves /output out');
  const some = { headers: [{ source: '/app', has: [{ type: 'host', value: 'x' }], headers: [{ key: 'X-A', value: '1' }] }] };
  assert.deepEqual(headersFor('/bridge', some), {}, 'a rule about another address is not looked at');
  assert.throws(() => headersFor('/app', some), /only for some requests/);
});

test('a build that would give an incomplete list fails', (t) => {
  const dist = mkdtempSync(path.join(tmpdir(), 'noacg-bridge-files-'));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  for (const dir of ['.vite', 'assets', 'fonts']) mkdirSync(path.join(dist, dir));
  const put = (name, text) => writeFileSync(path.join(dist, name), text);
  put('.vite/manifest.json', JSON.stringify({ 'bridge.html': { file: 'assets/bridge.js' } }));
  put('version.json', JSON.stringify({ commit: 'abc', builtAt: '2026-12-27T10:00:00.000Z' }));
  put('bridge.html', '<script src="/assets/bridge.js?dpl=1"></script>');
  put('fonts/inter.woff2', 'font');
  put('assets/bridge.js', 'go()');
  assert.throws(() => bridgeFiles(dist), /not in the build: bridge-licences\.txt/);
  put('bridge-licences.txt', 'MIT');
  const list = bridgeFiles(dist);
  assert.deepEqual(list.files.map((file) => file.path), ['/assets/bridge.js', '/bridge-licences.txt', '/bridge', '/fonts/inter.woff2', '/version.json']);
  assert.equal(list.commit, 'abc');
  // A file that the page's code names and Vite's manifest leaves out.
  put('assets/worker.js', '');
  put('assets/bridge.js', 'new Worker("/assets/worker.js?dpl=1")');
  assert.throws(() => bridgeFiles(dist), /assets\/bridge\.js loads worker\.js/);
});

test('the licences name the code that only a worker uses, which Vite does not see', (t) => {
  const dist = mkdtempSync(path.join(tmpdir(), 'noacg-bridge-licences-'));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  mkdirSync(path.join(dist, '.vite'));
  writeFileSync(path.join(dist, '.vite/license.md'), '## zod');
  const said = licences(dist);
  for (const one of [/# ag-psd - [\d.]+ \(MIT\)[\s\S]*Agamnentzar/, /# pako - [\d.]+ \(\(?MIT[\s\S]*Vitaly Puzrin/, /# base64-js - [\d.]+ \(MIT\)[\s\S]*Jameson Little/, /pdf\.js[\s\S]*Mozilla Foundation[\s\S]*jpeg-js[\s\S]*notmasteryet[\s\S]*Apache License/]) assert.match(said, one);
  // Another package in the worker's code belongs in the list too.
  const used = ['worker.ts', 'read.ts', 'limits.ts', 'types.ts'].flatMap((file) => [...read(`src/assets/psd/${file}`).matchAll(/^import .* from '([^.'][^']*)'/gm)].map(([, name]) => name));
  assert.deepEqual([...new Set(used)], WORKER_PACKAGES);
});

test('both builds of the site write the list, after the version it carries', () => {
  const { scripts } = JSON.parse(read('package.json'));
  for (const name of ['build', 'build:vercel']) assert.match(scripts[name], /vite build && .*write-version\.mjs && node scripts\/write-bridge-files\.mjs/, name);
});
