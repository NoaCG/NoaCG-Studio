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
const { build } = createRequire(path.join(here, '..', '..', 'cli', 'package.json'))('esbuild');
const raw = { name: 'raw', setup(on) {
  on.onResolve({ filter: /\?raw$/ }, ({ path: name, resolveDir }) => ({ path: path.resolve(resolveDir, name.slice(0, -4)), namespace: 'raw' }));
  on.onLoad({ filter: /.*/, namespace: 'raw' }, ({ path: file }) => ({ contents: fs.readFileSync(file, 'utf8'), loader: 'text' }));
} };
const bundle = async (name) => {
  const { outputFiles: [{ text }] } = await build({
    entryPoints: [path.join(here, name)], bundle: true, write: false, format: 'esm', platform: 'node', target: 'node22', charset: 'utf8',
    external: ['jszip'], plugins: [raw], absWorkingDir: path.join(here, '..', '..'), logLevel: 'error',
  });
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
} else for (const name of old) fs.writeFileSync(path.join(target, name), made[name]);
