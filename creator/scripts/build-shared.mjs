#!/usr/bin/env node
// Makes src/shared/ from NoaCG Studio's own source. Creator has no build step, so the result is kept
// in the repository. Run it after a change in what scripts/shared*.ts take. Needs `npm ci` in ../cli.
//   node scripts/build-shared.mjs [--check]
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const { build } = createRequire(path.join(here, '..', '..', 'cli', 'package.json'))('esbuild');
const raw = { name: 'raw', setup(on) {
  on.onResolve({ filter: /\?raw$/ }, ({ path: name, resolveDir }) => ({ path: path.resolve(resolveDir, name.slice(0, -4)), namespace: 'raw' }));
  on.onLoad({ filter: /.*/, namespace: 'raw' }, ({ path: file }) => ({ contents: fs.readFileSync(file, 'utf8'), loader: 'text' }));
} };
const read = new Set();
const bundle = async (name) => {
  const { outputFiles: [{ text }], metafile } = await build({
    entryPoints: [path.join(here, name)], bundle: true, write: false, format: 'esm', platform: 'node', target: 'node22', charset: 'utf8',
    external: ['jszip'], plugins: [raw], absWorkingDir: root, logLevel: 'error', metafile: true,
  });
  if (name === 'shared.ts') for (const [one, { bytesInOutput }] of Object.values(metafile.outputs).flatMap(({ inputs }) => Object.entries(inputs))) if (bytesInOutput) read.add(one.replace(/^raw:/, '').replace(`${root}${path.sep}`, '').replaceAll('\\', '/'));
  return text;
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-shared-'));
const file = path.join(scratch, 'kits.mjs');
fs.writeFileSync(file, await bundle('shared-kits.ts'));
const { kits } = await import(pathToFileURL(file));
fs.rmSync(scratch, { recursive: true, force: true });

const made = {
  'studio.mjs': `// Made by scripts/build-shared.mjs from NoaCG Studio's source. Do not edit.\n${await bundle('shared.ts')}`,
  'kits.json': `${JSON.stringify(kits, null, 1)}\n`,
};
const target = path.join(here, '..', 'src', 'shared');
const current = (name) => { try { return fs.readFileSync(path.join(target, name), 'utf8'); } catch { return ''; } };
const old = Object.keys(made).filter((name) => current(name).replaceAll('\r\n', '\n') !== made[name]);
if (process.argv.includes('--check')) {
  if (old.length) { console.error(`Not up to date: ${old.join(', ')}. Run node scripts/build-shared.mjs`); process.exitCode = 1; }
  // A file that starts no test when it changes would leave studio.mjs out of date without a word. The kits
  // read the whole catalog, and a change there is not worth this test: the next change to Creator takes it over.
  const workflow = (name) => fs.readFileSync(path.join(root, '.github', 'workflows', name), 'utf8');
  const listed = [...workflow('creator.yml').split(/^concurrency:/m)[0].matchAll(/^ +- '([^!'][^']*)'/gm)].map(([, one]) => one.replace(/\/\*\*$/, ''));
  const selector = workflow('ci.yml').match(/- name: Does this change touch Creator\?[\s\S]*?git diff --quiet([\s\S]*?); then/)?.[1].split(/[\s\\]+/) ?? [];
  for (const [name, list] of [['creator.yml', listed], ['ci.yml', selector]]) {
    const missing = [...read].filter((one) => !list.some((entry) => entry && (one === entry || one.startsWith(`${entry}/`))));
    if (missing.length) { console.error(`${name} starts no test when these change: ${missing.join(', ')}`); process.exitCode = 1; }
  }
} else for (const name of old) fs.writeFileSync(path.join(target, name), made[name]);
