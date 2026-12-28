// The NoaCG tools as an agent gets them in the window, asked over their own protocol.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { AGENTS } from '../src/agents.mjs';
import { toolServer } from '../src/connect.mjs';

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
  assert.equal((await picture(3, path.join(root, 'private.png'))).isError, true);
  assert.equal(fs.existsSync(path.join(graphic, 'images', 'private.png')), false);
});
