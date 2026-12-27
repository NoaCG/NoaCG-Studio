// What the Bridge's own window says and does (cli/src/commands/bridge.ts, docs/work-specs/studio-day-playout
// D8, D19): one line per step, how to pair another browser, and Enter for a new one-time link. The real
// program, started the way the exe starts it, over a scratch config folder - never the operator's own.
// Run `npm run build` first.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { connectStep } from '../dist/commands/bridge.js';
import { stopper } from '../dist/playout/stopServer.js';

const ENTRY = fileURLToPath(new URL('../dist/playoutEntry.js', import.meta.url));
const READY = /Press Ctrl\+C to stop\./;
const FAILED = /could not start/;

/**
 * A loopback port that was free a moment ago: the window prints the port it listens on, so 0 will
 * not do. Only a moment ago - between this close and the Bridge's own listen, another test file
 * running beside this one can take it (`node --test` runs files in parallel), which is what
 * `startBridge` retries on.
 */
const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

/**
 * Start the Bridge until it is listening, on a fresh port each time the one picked was taken
 * before it bound (run 37118148332: the port was in use, and the window never said "Press Ctrl+C").
 * Any other refusal to start fails the test with the window's own words.
 */
async function startBridge(opts, attempts = 5) {
  for (let attempt = 1; ; attempt += 1) {
    const bridge = await launchBridge(opts, await freePort());
    const started = await bridge.settled();
    if (started) return bridge;
    const taken = /already uses port/.test(bridge.text());
    await bridge.stop();
    if (!taken || attempt >= attempts) assert.fail(`the Bridge did not start (attempt ${attempt}):\n${bridge.text()}`);
  }
}

/** Launch the Bridge, with stdin a keyboard (`isTTY`) or not, and read its window as it prints. */
async function launchBridge({ keyboard }, port) {
  const dir = await mkdtemp(path.join(tmpdir(), 'noacg-window-'));
  // The test's stdin is a pipe; `keyboard` makes the Bridge see it as the window's keyboard.
  const args = [...(keyboard ? ['--import', 'data:text/javascript,process.stdin.isTTY=true'] : []), ENTRY, '--port', String(port), '--no-open'];
  const child = spawn(process.execPath, args, {
    env: { ...process.env, APPDATA: dir, HOME: dir, XDG_CONFIG_HOME: dir, NOACG_URL: 'https://noacg.studio' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const exited = new Promise((r) => child.once('exit', r));
  let text = '';
  child.stdout.on('data', (b) => (text += b.toString()));
  child.stderr.on('data', (b) => (text += b.toString()));
  const wait = async (done) => {
    for (let i = 0; i < 200 && !done(); i += 1) await new Promise((r) => setTimeout(r, 50));
  };
  const until = async (re) => {
    await wait(() => re.test(text));
    assert.match(text, re);
  };
  // True once the window says it is listening, false once it says it could not start.
  const settled = async () => {
    await wait(() => READY.test(text) || FAILED.test(text));
    return READY.test(text);
  };
  const stop = async () => {
    // Forced, so the test never waits on the Bridge's own graceful close.
    child.kill('SIGKILL');
    await exited;
    await rm(dir, { recursive: true, force: true });
  };
  return { port, child, exited, text: () => text, until, settled, stop };
}

const pair = async (port, code) =>
  (await fetch(`http://127.0.0.1:${port}/pair`, { method: 'POST', headers: { Origin: 'https://noacg.studio', 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })).status;

test('the window says one line per step, and Enter prints a new link that pairs another browser', async () => {
  const bridge = await startBridge({ keyboard: true });
  try {
    await bridge.until(/Press Ctrl\+C to stop\./);
    const window = bridge.text();
    assert.match(window, /1\. Pair your browser with this link\. It works once, within two minutes\./);
    assert.match(window, /To pair another browser, copy the link into it, or press Enter here for a new one\./);
    assert.ok(window.replaceAll('\r', '').includes(connectStep().join('\n')), window);
    assert.doesNotMatch(window, /—/, 'no em dash in what an operator reads');
    const first = window.match(/app\?bridge=\d+&code=([0-9a-f]+)/)[1];

    bridge.child.stdin.write('\n');
    await bridge.until(/A new pairing link\. It works once, within two minutes:\s+\S+code=[0-9a-f]+/);
    const second = bridge.text().match(/A new pairing link[^\n]*\n\s+\S+code=([0-9a-f]+)/)[1];
    assert.notEqual(second, first);
    // Both open: the new link never spends the one another browser was about to use.
    assert.equal(await pair(bridge.port, second), 200);
    assert.equal(await pair(bridge.port, first), 200);
    assert.equal(await pair(bridge.port, second), 401, 'and each works once');
  } finally {
    await bridge.stop();
  }
});

test('the second step names vMix on Windows only, where it runs', () => {
  assert.deepEqual(connectStep('win32'), ['  2. vMix and OBS on this computer connect by themselves. For CasparCG, enter', '     the IP address of your server on that page.']);
  for (const platform of ['darwin', 'linux']) assert.equal(connectStep(platform).join(' ').replace(/\s+/g, ' ').trim(), '2. OBS on this computer connects by itself. For CasparCG, enter the IP address of your server on that page.');
});

test('a Bridge that cannot start says why, and promises only what its window does', { skip: process.platform === 'win32' && 'the window is held open there' }, async () => {
  const bridge = await startBridge({ keyboard: false });
  const second = await launchBridge({ keyboard: false }, bridge.port);
  try {
    assert.equal(await Promise.race([second.exited, new Promise((r) => setTimeout(r, 10_000, 'still running').unref())]), 2);
    assert.match(second.text(), /could not start: another program on this computer already uses port \d+, most likely a NoaCG Bridge that is already running\./);
    assert.doesNotMatch(second.text(), /window closes/);
    assert.equal((await fetch(`http://127.0.0.1:${bridge.port}/health`)).ok, true, 'and the first goes on');
  } finally {
    await second.stop();
    await bridge.stop();
  }
});

test('with no keyboard behind it, the window does not offer Enter', async () => {
  const bridge = await startBridge({ keyboard: false });
  try {
    await bridge.until(/Press Ctrl\+C to stop\./);
    assert.match(bridge.text(), /To pair another browser, copy the link into it\.\n/);
    assert.doesNotMatch(bridge.text(), /press Enter/);
  } finally {
    await bridge.stop();
  }
});

const opened = (port) =>
  new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => resolve(socket));
    socket.on('error', reject);
  });

test('a stopped Bridge exits while a browser holds a connection it never used', { skip: process.platform === 'win32' && 'a signal there kills the process at once' }, async () => {
  const bridge = await startBridge({ keyboard: false });
  const spare = await opened(bridge.port);
  try {
    // Answered, so the Bridge has taken the spare connection too, which came before it.
    assert.equal((await fetch(`http://127.0.0.1:${bridge.port}/health`)).ok, true);
    bridge.child.kill('SIGTERM');
    // The spare connection stays open here for as long as the Bridge keeps it.
    assert.equal(await Promise.race([bridge.exited, new Promise((r) => setTimeout(r, 10_000, 'still running').unref())]), 0);
  } finally {
    spare.destroy();
    await bridge.stop();
  }
});

test('a Bridge stopped while a server does not answer finishes that answer first, and a second signal ends it', { skip: process.platform === 'win32' && 'a signal there kills the process at once' }, async () => {
  const bridge = await startBridge({ keyboard: false });
  let asked;
  const reached = new Promise((r) => { asked = r; });
  const silent = createServer((socket) => { socket.on('error', () => {}); asked(socket); });
  await new Promise((r) => silent.listen(0, '127.0.0.1', r));
  try {
    const code = bridge.text().match(/code=([0-9a-f]+)/)[1];
    const headers = { Origin: 'https://noacg.studio', 'Content-Type': 'application/json' };
    const { token } = await (await fetch(`http://127.0.0.1:${bridge.port}/pair`, { method: 'POST', headers, body: JSON.stringify({ code }) })).json();
    const reply = fetch(`http://127.0.0.1:${bridge.port}/amcp`, { method: 'POST', headers: { ...headers, Authorization: `Bearer ${token}` }, body: JSON.stringify({ target: { adapter: 'casparcg', host: '127.0.0.1', port: silent.address().port }, command: 'VERSION' }) }).then((r) => r.status, () => 'cut');
    const socket = await reached;
    bridge.child.kill('SIGTERM');
    assert.equal(await Promise.race([bridge.exited, new Promise((r) => setTimeout(r, 300, 'waiting'))]), 'waiting');
    bridge.child.kill('SIGTERM');
    assert.equal(await bridge.exited, 0);
    assert.equal(await reply, 'cut');
    socket.destroy();
  } finally {
    silent.close();
    await bridge.stop();
  }
});

// Runs a program in a terminal of its own (its arguments), passes on what it prints, closes the
// terminal at the first line it is sent, and says how the program ended.
const TERMINAL = `
import os, pty, select, sys
pid, fd = pty.fork()
if pid == 0: os.execvp(sys.argv[1], sys.argv[1:])
while True:
    ready = select.select([fd, 0], [], [])[0]
    if 0 in ready: break
    os.write(1, os.read(fd, 65536))
os.close(fd)
print('ended', os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]), flush=True)
`;

for (const [what, program] of [['the one-file Bridge', [ENTRY]], ['noacg bridge', [fileURLToPath(new URL('../dist/index.js', import.meta.url)), 'bridge']]]) {
  test(`closing the terminal window lets every action in progress finish, then stops ${what}`, { skip: process.platform === 'win32' && 'Windows ends the program with its window' }, async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'noacg-terminal-'));
    const token = 'terminal-test-token-0123456789abcdef';
    const sockets = [];
    const slow = createServer((socket) => { socket.on('error', () => {}); sockets.push(socket); });
    await new Promise((r) => slow.listen(0, '127.0.0.1', r));
    const port = await freePort();
    const terminal = spawn('python3', ['-c', TERMINAL, process.execPath, ...program, '--no-open', '--port', String(port), '--token', token], {
      env: { ...process.env, HOME: dir, XDG_CONFIG_HOME: dir, NOACG_URL: 'https://noacg.studio' },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    let text = '';
    terminal.stdout.on('data', (b) => (text += b.toString()));
    const until = async (what, done) => {
      for (let i = 0; i < 200 && !done(); i += 1) await new Promise((r) => setTimeout(r, 50));
      assert.ok(done(), `${what}:\n${text}`);
    };
    try {
      await until('started', () => READY.test(text));
      const ask = () => fetch(`http://127.0.0.1:${port}/amcp`, {
        method: 'POST',
        headers: { Origin: 'https://noacg.studio', 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ target: { adapter: 'casparcg', host: '127.0.0.1', port: slow.address().port }, command: 'VERSION' }),
      }).then(async (r) => (await r.json()).ok, () => 'cut');
      const replies = [ask(), ask()];
      await until('both reached the server', () => sockets.length === 2);
      terminal.stdin.write('close\n');
      // One after the other: the first answer is logged to a window that is gone.
      for (const socket of sockets) {
        await new Promise((r) => setTimeout(r, 400));
        socket.write('201 VERSION OK\r\n2.5.0\r\n');
      }
      assert.deepEqual(await Promise.all(replies), [true, true]);
      await until('ended', () => /ended/.test(text));
      assert.match(text, /ended 0/);
    } finally {
      terminal.kill('SIGKILL');
      for (const socket of sockets) socket.destroy();
      slow.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test('a stop lets an answer finish, and does not wait for one that never comes', async () => {
  for (const [graceMs, answers] of [[10_000, true], [50, false]]) {
    let finish;
    const asked = new Promise((resolve) => { finish = resolve; });
    const server = createHttpServer((_req, res) => finish(res));
    const stop = stopper(server, graceMs);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const spare = await opened(server.address().port);
    const reply = fetch(`http://127.0.0.1:${server.address().port}/`).then((r) => r.text(), () => 'cut');
    const res = await asked;
    const stopped = new Promise((r) => stop(r));
    if (answers) res.end('done');
    assert.equal(await reply, answers ? 'done' : 'cut');
    await stopped;
    spare.destroy();
  }
});
