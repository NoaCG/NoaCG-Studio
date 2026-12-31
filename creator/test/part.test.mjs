// Anthropic's parts, fetched when a person asks for them: whole and unchanged, or not at all.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import test from 'node:test';
import { fetchParts } from '../src/part.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator part '));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
fs.mkdirSync(path.join(root, 'package'));
fs.writeFileSync(path.join(root, 'package', 'package.json'), '{"name":"x"}');
const packed = execFileSync('tar', ['-cz', '-f', '-', 'package'], { cwd: root });
const sum = (bytes) => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
const [sdk, program] = ['@anthropic-ai/a', '@anthropic-ai/b'].map((name) => ({ name, resolved: `https://registry.npmjs.org/${name}.tgz`, integrity: sum(packed) }));
const gives = (bytes, status = 200) => async () => new Response(bytes, { status, headers: { 'content-length': String(bytes.length) } });

test('both are put in their place, and an earlier version and an attempt that was cut off go', async () => {
  const all = path.join(root, 'parts');
  for (const name of ['part-1', 'new-abc']) fs.mkdirSync(path.join(all, name), { recursive: true });
  const heard = [];
  await fetchParts(path.join(all, 'part-2'), [sdk, program], gives(packed), (part) => heard.push(part));
  assert.deepEqual(fs.readdirSync(all), ['part-2']);
  for (const { name } of [sdk, program]) assert.equal(fs.readFileSync(path.join(all, 'part-2', 'node_modules', ...name.split('/'), 'package.json'), 'utf8'), '{"name":"x"}');
  assert.equal(heard.at(-1), 1);
});

test('another one, a refusal, half of it and no connection leave nothing behind, and say why', async () => {
  const all = path.join(root, 'none');
  const get = (rows, ask) => fetchParts(path.join(all, 'part'), rows, ask);
  await assert.rejects(get([sdk, program], gives(Buffer.concat([packed, Buffer.from('x')]))), /not the version/);
  await assert.rejects(get([sdk, program], gives(packed.subarray(0, 20))), /not the version/);
  await assert.rejects(get([sdk, program], gives(Buffer.from('no'), 503)), /Check your internet connection.*503/);
  await assert.rejects(get([sdk, program], () => Promise.reject(new Error('offline'))), /offline/);
  // The first one is right and the second one is not.
  let asked = 0;
  await assert.rejects(get([sdk, program], (...how) => gives((asked += 1) === 1 ? packed : Buffer.from('x'))(...how)), /not the version/);
  const broken = Buffer.from('not an archive');
  await assert.rejects(get([{ ...sdk, integrity: sum(broken) }], gives(broken)), /could not be unpacked/);
  await assert.rejects(get([sdk, { name: 'x' }], gives(packed)), /does not make Claude Code/);
  assert.deepEqual(fs.existsSync(all) ? fs.readdirSync(all) : [], []);
});

test('a full disk is said, whenever the disk says it', async (t) => {
  for (const size of [4096, 16_384, 65_536]) {
    let room = 5;
    t.mock.method(fs, 'createWriteStream', () => new Writable({ highWaterMark: 16_384, write(_bytes, _how, done) { setImmediate(done, (room -= 1) > 0 ? null : Object.assign(new Error('no space left'), { code: 'ENOSPC' })); } }));
    const many = async () => new Response(new ReadableStream({ async start(to) { for (let i = 0; i < 40; i += 1) { to.enqueue(new Uint8Array(size)); if (i % 8 === 0) await new Promise(setImmediate); } to.close(); } }));
    await assert.rejects(fetchParts(path.join(root, 'full', 'part'), [sdk], many), { code: 'ENOSPC' });
    t.mock.restoreAll();
  }
});
