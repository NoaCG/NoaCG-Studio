#!/usr/bin/env node
// Makes src/shared/ from NoaCG Studio's own source. Creator has no build step, so the result is kept
// in the repository for a start from the source. The workflows make it anew first, so a change in Studio's
// source needs no change here. Run it before a package made by hand. Needs `npm ci` in ../cli.
//   node scripts/build-shared.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mustBeListed, readBy } from './listed.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const { build } = createRequire(path.join(here, '..', '..', 'cli', 'package.json'))('esbuild');
const raw = { name: 'raw', setup(on) {
  on.onResolve({ filter: /\?raw$/ }, ({ path: name, resolveDir }) => ({ path: path.resolve(resolveDir, name.slice(0, -4)), namespace: 'raw' }));
  on.onLoad({ filter: /.*/, namespace: 'raw' }, ({ path: file }) => ({ contents: fs.readFileSync(file, 'utf8'), loader: 'text' }));
} };
let read = [];
const bundle = async (name) => {
  const { outputFiles: [{ text }], metafile } = await build({
    entryPoints: [path.join(here, name)], bundle: true, write: false, format: 'esm', platform: 'node', target: 'node22', charset: 'utf8',
    external: ['jszip'], plugins: [raw], absWorkingDir: root, logLevel: 'error', metafile: true,
  });
  if (name === 'shared.ts') read = readBy(metafile, root);
  return text;
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-shared-'));
const file = path.join(scratch, 'kits.mjs');
fs.writeFileSync(file, await bundle('shared-kits.ts'));
const { kits, basics } = await import(pathToFileURL(file));
fs.rmSync(scratch, { recursive: true, force: true });

const made = {
  'studio.mjs': `// Made by scripts/build-shared.mjs from NoaCG Studio's source. Do not edit.\n${await bundle('shared.ts')}`,
  'kits.json': `${JSON.stringify(kits, null, 1)}\n`,
  ...basics,
};
const target = path.join(here, '..', 'src', 'shared');
const current = (name) => { try { return fs.readFileSync(path.join(target, name), 'utf8'); } catch { return ''; } };
for (const name of Object.keys(made)) if (current(name).replaceAll('\r\n', '\n') !== made[name]) {
  fs.writeFileSync(path.join(target, name), made[name]);
  console.log(`${name} is made anew`);
}
// The kits read the whole catalog, and a change there is not worth Creator's tests.
mustBeListed(read, root);
