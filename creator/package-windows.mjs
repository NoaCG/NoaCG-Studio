import { identify } from './build-info.mjs';
// Builds the UI from a clean Git checkout. The second argument is an optional offline
// copy of the exact official archive. Both paths use the same pinned checksum.
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';

const root = import.meta.dirname;
const originalDir = process.cwd();
const [output = path.join(root, 'NoaCG-Creator-Windows-x64.zip'), offline] = process.argv.slice(2);
if (!output.toLowerCase().endsWith('.zip') || process.argv.length > 4)
  throw new Error('Usage: node creator/package-windows.mjs [output.zip] [official-node.zip]');

// Build from this checkout so a stale dist cannot be attributed to HEAD.
const info = identify();
if (!info.clean || !info.commit) throw Error('Package from a clean Git checkout at a known commit.');
await import('./build.mjs');
const version = 'v24.24.0';
const release = 'node-' + version + '-win-x64';
const url = 'https://nodejs.org/dist/' + version + '/' + release + '.zip';
// https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
const expected = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function nodeRuntime() {
  let bytes;
  if (offline) {
    bytes = await readFile(path.resolve(originalDir, offline));
  } else {
    console.log('Downloading ' + url);
    const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error('Node.js download failed: HTTP ' + response.status);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (sha256(bytes) !== expected) throw new Error('SHA-256 mismatch for ' + release + '.zip');
  return JSZip.loadAsync(bytes);
}

const zip = new JSZip();
function add(name, bytes) {
  // Avoid implicit directory entries stamped with the current time.
  zip.file('NoaCG Creator/' + name, bytes, {
    createFolders: false,
    date: new Date('2000-01-01T00:00:00Z'),
  });
}
async function copy(name, source = name) {
  const bytes = await readFile(path.join(root, source));
  add(name, name.endsWith('.cmd') ? bytes.toString().replace(/\r?\n/g, '\r\n') : bytes);
}

// Explicit production files only. Do not copy the checkout, node_modules,
// project files, credentials, build metadata or a developer's environment.
for (const name of [
  'Start-Creator.cmd',
  'Qualify-Agents.cmd',
  'qualify.mjs',
  'QUALIFY.md',
  'README.md',
  'THIRD-PARTY-NOTICES.txt',
  'server.mjs',
  'storage.mjs',
  'guidance.mjs',
  'providers.mjs',
  'author.mjs',
  'draft-tools.mjs',
  'verify-export.mjs',
  'dist/draft-cli.mjs',
  'dist/draft-licenses.txt',
  'transcribe.mjs',
  'dist/index.html',
  'dist/build.json',
  'dist/bridge.html',
  'dist/noacg-mark-512.png',
  'dist/skill.txt',
  'dist/THIRD-PARTY-NOTICES.md',
])
  await copy(name);
await copy('LICENSE', '../LICENSE');
await copy('licenses/NoaCG-Agent-Toolkit.txt', '../cli/LICENSE');
await copy('licenses/OFL.txt', '../src/assets/OFL.txt');

for (const [dir, allowed] of [
  ['dist/assets', /^[\w-]+-[\w-]{8}\.(js|css)$/],
  ['dist/fonts', /^[\w-]+\.woff2$/],
]) {
  const files = await readdir(path.join(root, dir), { withFileTypes: true });
  if (!files.length) throw new Error('Missing build outputs in ' + dir);
  for (const file of files.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!file.isFile() || !allowed.test(file.name))
      throw new Error('Unexpected build output: ' + dir + '/' + file.name);
    await copy(dir + '/' + file.name);
  }
}

async function includeTree(dest, source) {
  const entries = await readdir(path.join(root, source), {
    withFileTypes: true,
  });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const name = dest + '/' + entry.name;
    const from = source + '/' + entry.name;
    if (entry.isDirectory()) await includeTree(name, from);
    else if (entry.isFile()) await copy(name, from);
    else throw Error('Unexpected package entry ' + from);
  }
}
await includeTree('dist/skill', 'dist/skill');
await includeTree('node_modules/playwright-core', '../cli/node_modules/playwright-core');
await copy('licenses/MCP-SDK.txt', '../cli/node_modules/@modelcontextprotocol/sdk/LICENSE');
await copy('licenses/JSZip.txt', '../cli/node_modules/jszip/LICENSE.markdown');
const node = await nodeRuntime();
for (const name of ['node.exe', 'LICENSE']) {
  add('runtime/' + name, await node.file(release + '/' + name).async('nodebuffer'));
}

const archive = await zip.generateAsync({
  type: 'nodebuffer',
  compression: 'DEFLATE',
  platform: 'DOS',
});
if (JSON.stringify(info) !== JSON.stringify(identify())) throw Error('Checkout changed during packaging.');
await writeFile(path.resolve(originalDir, output), archive, { flag: 'wx' });
console.log('Source commit ' + info.commit);
console.log('SHA-256 ' + sha256(archive) + '  ' + output);
