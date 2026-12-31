#!/usr/bin/env node
// Whether a Bridge that is about to be published can reach the ones out there: it accepts its own proof, and each older
// Bridge accepts it and starts it. The proof lies beside the exe. Needs `npm run build` here.
//   node test/released.mjs <NoaCG-Bridge-….exe> [an older NoaCG-Bridge-….exe that updates itself]…
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { toolsHome } from '../dist/playout/audio/tools.js';
import { Store } from '../dist/update/store.js';

const [exe, ...older] = process.argv.slice(2).map((one) => path.resolve(one));
for (const one of [exe, ...older]) assert.ok(fs.existsSync(one), `${one} is not there`);
const versionOf = (file) => /NoaCG-Bridge-(\d+\.\d+\.\d+)\.exe$/.exec(file)[1];
const version = versionOf(exe);
const PORT = 48902;
for (const opened of [exe, ...older]) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'noacg released '));
  const env = { ...process.env, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home };
  const store = new Store(toolsHome(env, process.platform, 'update'));
  fs.mkdirSync(store.folder, { recursive: true });
  for (const end of ['', '.sigstore.json']) fs.copyFileSync(exe + end, store.exe(version) + end);
  assert.equal(spawnSync(opened, ['--update-check', version], { env }).status, 10, `NoaCG Bridge ${versionOf(opened)} does not accept ${version}`);
  console.log(`NoaCG Bridge ${versionOf(opened)} accepts ${version}`);
  if (opened === exe) continue;
  await store.accept(version, versionOf(opened));
  const child = spawn(opened, ['--no-open', '--port', String(PORT)], { env, stdio: 'inherit', detached: process.platform !== 'win32' });
  let runs;
  for (const end = Date.now() + 60_000; runs !== version && Date.now() < end; await new Promise((resolve) => { setTimeout(resolve, 500); })) {
    runs = await fetch(`http://127.0.0.1:${PORT}/health`).then((answer) => answer.json()).then((health) => health.version, () => undefined);
  }
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
  else process.kill(-child.pid, 'SIGINT');
  await new Promise((resolve) => { child.once('exit', resolve); });
  assert.equal(runs, version, `NoaCG Bridge ${versionOf(opened)} does not start it`);
  console.log(`NoaCG Bridge ${versionOf(opened)} starts it`);
}
