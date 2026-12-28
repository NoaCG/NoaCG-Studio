// The NoaCG tools as an agent gets them in the window, asked over their own protocol.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { AGENTS } from '../src/agents.mjs';
import { toolServer } from '../src/connect.mjs';

/** A PNG of 1200 by 700 pixels with soft colors and grain. */
function large() {
  const [width, height] = [1200, 700];
  const part = (name, data) => {
    const all = Buffer.concat([Buffer.alloc(4), Buffer.from(name), data, Buffer.alloc(4)]);
    all.writeUInt32BE(data.length, 0);
    all.writeUInt32BE(crc32(all.subarray(4, -4)), all.length - 4);
    return all;
  };
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let i = 0, grain = 1; i < rows.length; i += 1) {
    grain = (grain * 16807) % 2147483647;
    rows[i] = i % (width * 3 + 1) ? 60 + (80 * i) / rows.length + (grain % 12) : 0;
  }
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), part('IHDR', head), part('IDAT', deflateSync(rows)), part('IEND', Buffer.alloc(0))]);
}

test('a picture from the image model of the agent goes into the graphic, and one from elsewhere does not', async (t) => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-tools-')));
  const project = path.join(root, 'project');
  const graphic = path.join(project, 'strap');
  const made = path.join(root, 'codex', 'generated_images', 'one');
  for (const folder of [graphic, made]) fs.mkdirSync(folder, { recursive: true });
  const icon = new URL('../app/ui/icon.png', import.meta.url);
  fs.copyFileSync(icon, path.join(made, 'stage.png'));
  fs.copyFileSync(icon, path.join(root, 'private.png'));
  fs.writeFileSync(path.join(graphic, 'index.html'), '<script>window.SPXGCTemplateDefinition = { "DataFields": [] };</script>');

  const { command, args } = toolServer(AGENTS.codex, project, { CODEX_HOME: path.join(root, 'codex') });
  const given = (kept) => toolServer(AGENTS.codex, project, { NOACG_KEPT_PAGE: kept }).env.find(({ name }) => name === 'NOACG_KEPT_PAGE')?.value;
  assert.deepEqual([given('/data/page'), given(undefined)], ['/data/page', undefined], 'its tools find the kept page');
  const server = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'] });
  const ended = new Promise((resolve) => { server.once('exit', resolve); });
  t.after(async () => { server.kill(); await ended; fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const waiting = new Map();
  createInterface({ input: server.stdout }).on('line', (line) => { const { id, result, error } = JSON.parse(line); waiting.get(id)?.(result ?? { isError: true, error }); });
  const tell = (message) => server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const ask = (id, method, params) => new Promise((resolve) => { waiting.set(id, resolve); tell({ id, method, params }); });
  await ask(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  tell({ method: 'notifications/initialized' });
  const picture = (id, file) => ask(id, 'tools/call', { name: 'noacg', arguments: { command: 'picture', file, path: graphic } });

  const taken = await picture(2, path.join(made, 'stage.png'));
  assert.ok(!taken.isError, JSON.stringify(taken));
  assert.ok(fs.existsSync(path.join(graphic, 'images', 'stage.png')));
  // One as large as an image model makes them: it arrives smaller, or a few of them would fill the graphic.
  fs.writeFileSync(path.join(made, 'crowd.png'), large());
  const smaller = await picture(4, path.join(made, 'crowd.png'));
  assert.match(smaller.content[0].text, /^images\/crowd\.webp [^]*Written as WebP/);
  assert.ok(fs.statSync(path.join(graphic, 'images', 'crowd.webp')).size < fs.statSync(path.join(made, 'crowd.png')).size / 2);
  assert.equal((await picture(3, path.join(root, 'private.png'))).isError, true);
  assert.equal(fs.existsSync(path.join(graphic, 'images', 'private.png')), false);
});
