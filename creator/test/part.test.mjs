// Anthropic's part, fetched when a person asks for it: whole and unchanged, or not at all.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fetchPart } from '../src/part.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator part '));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
fs.mkdirSync(path.join(root, 'package'));
fs.writeFileSync(path.join(root, 'package', 'package.json'), '{"name":"x"}');
const packed = execFileSync('tar', ['-cz', '-f', '-', 'package'], { cwd: root });
const one = { resolved: 'https://registry.npmjs.org/x.tgz', integrity: `sha512-${createHash('sha512').update(packed).digest('base64')}` };
const gives = (bytes, status = 200) => async () => new Response(bytes, { status });

test('the right one is put in its place, and an earlier version goes', async () => {
  const all = path.join(root, 'parts');
  fs.mkdirSync(path.join(all, 'part-1'), { recursive: true });
  await fetchPart(path.join(all, 'part-2'), one, gives(packed));
  assert.deepEqual(fs.readdirSync(all), ['part-2']);
  assert.equal(fs.readFileSync(path.join(all, 'part-2', 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'package.json'), 'utf8'), '{"name":"x"}');
});

test('another one, a refusal and no connection leave nothing behind, and say why', async () => {
  const all = path.join(root, 'none');
  await assert.rejects(fetchPart(path.join(all, 'part'), one, gives(Buffer.concat([packed, Buffer.from('x')]))), /not the one Creator was tested with/);
  await assert.rejects(fetchPart(path.join(all, 'part'), one, gives('no', 503)), /Check your internet connection.*503/);
  await assert.rejects(fetchPart(path.join(all, 'part'), one, () => Promise.reject(new Error('offline'))), /offline/);
  const broken = Buffer.from('not an archive');
  await assert.rejects(fetchPart(path.join(all, 'part'), { ...one, integrity: `sha512-${createHash('sha512').update(broken).digest('base64')}` }, gives(broken)), /could not be unpacked/);
  assert.deepEqual(fs.existsSync(all) ? fs.readdirSync(all) : [], []);
});
