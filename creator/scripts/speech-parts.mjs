#!/usr/bin/env node
// Makes the files of the speech model as Creator downloads them, and src/speech.json with their checksums. By hand, when
// the model or the engine changes.
//   node scripts/speech-parts.mjs <folder with the model> <folder for the files> [address of the files]
// The model: https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models (sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8
// and silero_vad.onnx). The files keep the name of the version for good: an installed Creator knows only that one.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { TAR } from '../src/part.mjs';
import { sumOf } from '../src/speech-parts.mjs';

const ENGINE = '2.0.4';
const [model, out, from = null] = process.argv.slice(2);
const size = (file) => fs.statSync(file).size;
fs.mkdirSync(out, { recursive: true });
const files = [];
for (const name of ['encoder.int8.weights', 'encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt', 'silero_vad.onnx']) {
  const packed = path.join(out, `${name}.gz`);
  await pipeline(fs.createReadStream(path.join(model, name)), createGzip({ level: 9 }), fs.createWriteStream(packed));
  files.push({ name, bytes: size(path.join(model, name)), packed: size(packed), sum: await sumOf(packed) });
}
const engine = {};
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'speech-'));
for (const [system, needs] of [['win32-x64', /\.(node|dll)$/], ['linux-x64', /\.(node|so)$/]]) {
  const url = `https://registry.npmjs.org/sherpa-onnx-${system.replace('win32', 'win')}/-/sherpa-onnx-${system.replace('win32', 'win')}-${ENGINE}.tgz`;
  const packed = path.join(scratch, `${system}.tgz`);
  const folder = path.join(scratch, system);
  fs.writeFileSync(packed, Buffer.from(await (await fetch(url)).arrayBuffer()));
  fs.mkdirSync(folder);
  execFileSync(TAR, ['-xzf', packed, '--strip-components=1', '-C', folder]);
  const names = fs.readdirSync(folder).filter((name) => needs.test(name)).sort();
  engine[system] = { url, packed: size(packed), sum: await sumOf(packed), bytes: names.reduce((sum, name) => sum + size(path.join(folder, name)), 0), files: Object.fromEntries(await Promise.all(names.map(async (name) => [name, await sumOf(path.join(folder, name))]))) };
}
fs.rmSync(scratch, { recursive: true });
fs.writeFileSync(new URL('../src/speech.json', import.meta.url), `${JSON.stringify({ version: `parakeet-3-${ENGINE}`, model: { from, files }, engine }, null, 2)}\n`);
