import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import test from 'node:test';

import { killTargets, killTree } from './kill-tree.mjs';

test('the groups led inside the tree are killed, the root first, and nothing outside it', () => {
  const table = [
    { pid: 1, ppid: 0, pgid: 1 },
    { pid: 50, ppid: 1, pgid: 50 }, // unrelated
    { pid: 100, ppid: 1, pgid: 100 }, // the job's shell
    { pid: 101, ppid: 100, pgid: 100 }, // playwright
    { pid: 102, ppid: 101, pgid: 102 }, // its webServer shell, detached
    { pid: 103, ppid: 102, pgid: 102 }, // vite
  ];
  assert.deepEqual(killTargets(100, table), { groups: [100, 102], pids: [103, 102, 101, 100] });
});

test('a pid the table does not know is still signalled on its own and as a group', () => {
  assert.deepEqual(killTargets(7, []), { groups: [7], pids: [7] });
});

test('windows hands the tree to taskkill and signals nothing itself', () => {
  const sent = [];
  killTree(5, { platform: 'win32', table: () => { throw Error('not read'); }, kill: (...a) => sent.push(a) });
  assert.deepEqual(sent, []);
});

// The shape of #3045, with real processes: a detached job (as the queue spawns it) that starts a
// server in a process group of its own (as Playwright starts its webServer), holding a port.
const SERVER = "require('net').createServer().listen(0, '127.0.0.1', function () { console.log(process.pid + ' ' + this.address().port); });";
const JOB = `const c = require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(SERVER)}], { detached: true, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true }); setInterval(() => {}, 1000);`;

function startJob() {
  const job = spawn(process.execPath, ['-e', JOB], { detached: true, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const port = new Promise((resolve, reject) => {
    job.stdout.once('data', (chunk) => {
      const [pid, port] = String(chunk).trim().split(' ').map(Number);
      resolve({ pid, port });
    });
    job.once('error', reject);
  });
  return { job, port };
}

function listening(port) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

async function freed(port) {
  for (let i = 0; i < 40; i++) {
    if (!(await listening(port))) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

test('cancelling a job stops the server it started in its own process group', { skip: process.platform === 'win32' }, async (t) => {
  const { job, port } = startJob();
  const { pid: server, port: held } = await port;
  // A failure must not leave the server behind holding this test's output pipe open.
  t.after(() => { for (const pid of [server, job.pid]) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } });
  assert.ok(await listening(held), 'the stand-in dev server is up');
  killTree(job.pid);
  assert.ok(await freed(held), `port ${held} is still held after the job was killed`);
});
