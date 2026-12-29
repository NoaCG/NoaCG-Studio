// Writes dist/bridge-files.json: every file the /bridge page is made of, with its size and checksum.
//
// The `noacg` command judges a graphic with that page (docs/AGENT_CLI.md). NoaCG Creator keeps a copy of
// it, so that a graphic can be checked while this site cannot be reached
// (docs/work-specs/creator-offline-check/spec.md). The list is how it gets a whole copy: the page loads
// most of its code later, when a call needs it, so what one check happened to load is not enough.
//
// `headers` are the response headers the site gives each file, because the frames in the page inherit its
// Content-Security-Policy: the same files without it pass a graphic that the site refuses.
//
// Runs after `vite build` and write-version.mjs, in `build` and in `build:vercel`. The checksums are of the
// files as they are served, with their references pinned to the deployment (skewProtectionPlugin.mjs).
// It fails the build rather than write a list that misses a file.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getTransformedRoutes } from '@vercel/routing-utils';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIST = 'bridge-files.json';
const LICENCES = 'bridge-licences.txt';
/** As the site sends them. */
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.wasm': 'application/wasm',
};

const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the
following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR
THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

/** What Vercel itself adds to every file: a graphic's frame, which has no origin of its own, may read
 *  it. (It adds others too, about caching and HTTPS, that change nothing for a page kept whole.) */
const OPEN = { 'Access-Control-Allow-Origin': '*' };

/** The files that `entry` can load, lazy ones too, from Vite's manifest. */
export function closure(manifest, entry) {
  const files = new Set();
  const seen = new Set();
  const open = [entry];
  while (open.length) {
    const key = open.pop();
    if (seen.has(key)) continue;
    seen.add(key);
    const chunk = manifest[key];
    if (!chunk) throw new Error(`bridge files: Vite's manifest has no "${key}"`);
    for (const file of [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])]) files.add(file);
    open.push(...(chunk.imports ?? []), ...(chunk.dynamicImports ?? []));
  }
  return [...files];
}

/** The response headers that vercel.json gives `url`, later rules over earlier ones, by the patterns
 *  Vercel itself makes of them. */
export function headersFor(url, { headers = [] }) {
  const { routes, error } = getTransformedRoutes({ headers });
  if (error) throw new Error(`bridge files: ${error.message}`);
  const out = {};
  for (const { src, headers: given, has, missing } of routes ?? []) {
    if (!src || !new RegExp(src).test(url)) continue;
    if (has || missing) throw new Error(`bridge files: vercel.json gives ${url} a header only for some requests, which a list cannot say`);
    Object.assign(out, given);
  }
  return out;
}

/** Every use of a built file's name in `text`, found without the manifest. */
const namesIn = (text, built) => [...text.matchAll(/[\w.-]+\.(?:js|css|woff2|wasm|svg|png|json)\b/g)].map(([name]) => name).filter((name) => built.has(name));

/** The list for the build in `dist`. */
export function bridgeFiles(dist, { root = ROOT } = {}) {
  const read = (file) => readFileSync(path.join(dist, file));
  const manifest = JSON.parse(read('.vite/manifest.json'));
  const vercel = JSON.parse(readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  const { commit, builtAt: made } = JSON.parse(read('version.json'));
  const bridge = Number(/export const BRIDGE_V = (\d+)/.exec(readFileSync(path.join(root, 'src/bridge/bridgeApi.ts'), 'utf8'))?.[1]);
  if (!commit || !made || !bridge) throw new Error('bridge files: no commit, build time or protocol version');

  const code = closure(manifest, 'bridge.html');
  // The bundled fonts are asked for by name while a package is written, so the manifest has none of them.
  const fonts = readdirSync(path.join(dist, 'fonts')).map((name) => `fonts/${name}`);
  const names = [...new Set(['bridge.html', 'version.json', LICENCES, ...code, ...fonts])].sort();
  const missing = names.filter((name) => !existsSync(path.join(dist, name)));
  if (missing.length) throw new Error(`bridge files: not in the build: ${missing.join(', ')}`);

  // A second look that does not trust the manifest: no listed file names a built file outside the list.
  const built = new Map(readdirSync(path.join(dist, 'assets')).map((name) => [name, `assets/${name}`]));
  for (const name of names.filter((one) => /\.(html|js|css)$/.test(one))) {
    const outside = namesIn(read(name).toString('utf8'), built).filter((one) => !names.includes(built.get(one)));
    if (outside.length) throw new Error(`bridge files: ${name} loads ${outside.join(', ')}, which Vite's manifest does not say`);
  }

  return {
    v: 1,
    bridge,
    commit,
    made,
    files: names.map((name) => {
      const bytes = read(name);
      const type = TYPES[path.extname(name)];
      if (!type) throw new Error(`bridge files: no content type for ${name}`);
      const url = name === 'bridge.html' ? '/bridge' : `/${name}`;
      return { path: url, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), headers: { 'Content-Type': type, ...OPEN, ...headersFor(url, vercel) } };
    }),
  };
}

/** Code that is copied into the repository, so that Vite does not know its licence: the file, and who
 *  holds the copyright where its own first lines do not say it. */
const COPIED = [
  ['GSAP', 'src/assets/gsap.min.js'],
  ['lottie-web', 'src/assets/lottie.min.js', 'Copyright (c) 2015 Bodymovin'],
  ['qrcode-generator', 'src/templates/shared/qrEncoder.min.js'],
];

/** Code that only a worker uses, which Vite's list leaves out: these packages with everything they need. */
export const WORKER_PACKAGES = ['ag-psd'];

function workerLicences(root) {
  const done = new Map();
  const add = (name, from) => {
    if (done.has(name)) return;
    let dir = path.join(from, 'node_modules', name);
    for (let up = from; !existsSync(dir); dir = path.join(up, 'node_modules', name)) {
      if (up === path.dirname(up)) throw new Error(`bridge files: ${name} is not installed`);
      up = path.dirname(up);
    }
    const { version, license, dependencies = {} } = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const file = readdirSync(dir).find((one) => /^licen[cs]e/i.test(one));
    if (!file) throw new Error(`bridge files: ${name} has no licence file`);
    done.set(name, `# ${name} - ${version} (${license})\n\n${readFileSync(path.join(dir, file), 'utf8').trim()}`);
    for (const next of Object.keys(dependencies)) add(next, dir);
  };
  for (const name of WORKER_PACKAGES) add(name, root);
  // ag-psd says this in its source and not in its licence file.
  const apache = readFileSync(path.join(root, 'node_modules/typescript/LICENSE.txt'), 'utf8').trim();
  return [...done.values(), `# Parts of ag-psd\n\nIts print colours are taken from pdf.js (https://github.com/mozilla/pdf.js), Copyright 2012 Mozilla Foundation, and its JPEG\nreader is based on jpeg-js (https://github.com/jpeg-js/jpeg-js), Copyright 2011 notmasteryet. Both are under this licence:\n\n${apache}`];
}

/** The licences of the code and the fonts, for whoever passes the page on. */
export function licences(dist, root = ROOT) {
  const text = (file) => readFileSync(path.join(root, file), 'utf8');
  const copied = COPIED.map(([name, file, holder]) => {
    const note = /^\/\*[\s\S]*?\*\//.exec(text(file))?.[0];
    if (!note) throw new Error(`bridge files: ${file} has no licence note at its start`);
    return `# ${name}\n\n${note}${holder ? `\n\n${holder}\n\n${MIT}` : ''}`;
  });
  return [
    '# NoaCG Studio\n\nAGPL-3.0-only. The source is at https://github.com/NoaCG/NoaCG-Studio, by the commit that version.json names.',
    readFileSync(path.join(dist, '.vite/license.md'), 'utf8'),
    ...copied,
    ...workerLicences(root),
    `# Fonts\n\n${text('src/assets/OFL.txt')}`,
  ].join('\n\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = path.resolve(process.argv[2] ?? 'dist');
  writeFileSync(path.join(dist, LICENCES), licences(dist));
  const list = bridgeFiles(dist);
  writeFileSync(path.join(dist, LIST), `${JSON.stringify(list)}\n`);
  // The two files of Vite's that this read are not part of the site.
  rmSync(path.join(dist, '.vite'), { recursive: true });
  console.log(`[write-bridge-files] ${LIST}: ${list.files.length} files, ${(list.files.reduce((sum, { bytes }) => sum + bytes, 0) / 1e6).toFixed(1)} MB`);
}
