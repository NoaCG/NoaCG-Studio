// A browser that starts and never answers is closed and started once more, and then the command ends with a reason.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { BrowserDidNotStart, browserLeft, closeBrowser, launchBrowser } from '../dist/browser.js';

const skip = process.platform === 'win32' && 'the stand-ins are shell scripts';
const runs = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** A browser that writes down each of its starts and then does `after`. */
function standIn(t, after) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noacg-browser-'));
  const file = path.join(dir, 'browser');
  fs.writeFileSync(file, `#!/bin/sh\necho $$ >> "${dir}/starts"\n${after}\n`, { mode: 0o755 });
  const read = () => fs.readFileSync(path.join(dir, 'starts'), 'utf8').trim().split('\n').map(Number);
  const before = process.env.NOACG_BROWSER;
  process.env.NOACG_BROWSER = file;
  const { write } = process.stderr;
  let said = '';
  process.stderr.write = (text) => { said += text; return true; };
  t.after(async () => {
    process.stderr.write = write;
    await closeBrowser();
    // Those that were given up here, so that the test need not wait until they are asked long enough.
    for (const pid of fs.existsSync(`${dir}/starts`) ? read() : []) try { process.kill(pid, 'SIGKILL'); } catch { /* it ended */ }
    if (before === undefined) delete process.env.NOACG_BROWSER; else process.env.NOACG_BROWSER = before;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { file, said: () => said, starts: read };
}

test('a browser that never answers is started twice, and only what was started here is ended', { skip }, async (t) => {
  const { file, said, starts } = standIn(t, 'exec sleep 60');
  // The same program, started by somebody else.
  const other = spawn(file, { stdio: 'ignore' });
  t.after(() => other.kill());
  while (!fs.existsSync(path.join(path.dirname(file), 'starts'))) await new Promise((next) => setTimeout(next, 20));

  // Whoever asks meanwhile waits for the same one.
  const [error, same] = await Promise.all([1, 2].map(() => launchBrowser({ first: 1000, again: 1500 }).then(() => null, (e) => e)));
  assert.equal(error, same);
  assert.ok(error instanceof BrowserDidNotStart);
  assert.match(error.message, /is installed but could not start here\. It started and did not answer\. Close other programs or restart the computer/);
  assert.doesNotMatch(error.message, /sandbox/);
  assert.match(error.way('doctor'), /restart the computer, then run doctor again/);
  assert.equal(said().match(/^Browser: .* did not answer within 1 s, so it is started once more$/gm)?.length, 1);
  assert.equal(starts().length, 3);
  // Then the command does not wait for it, but ends the process, which ends what it started.
  assert.equal(browserLeft(), true);
  const command = "const { launchBrowser } = await import(process.argv[1]); await launchBrowser({ first: 500, again: 500 }).catch(() => process.exit(3));";
  const { status } = spawnSync(process.execPath, ['--input-type=module', '-e', command, new URL('../dist/browser.js', import.meta.url).href], { timeout: 20_000 });
  assert.equal(status, 3);
  const own = starts().slice(-2);
  assert.equal(starts().length, 5);
  // The system takes a moment to clear away a process that lost its parent.
  for (const end = Date.now() + 10_000; own.some(runs) && Date.now() < end; ) await new Promise((next) => setTimeout(next, 50));
  assert.deepEqual([runs(starts()[0]), ...own.map(runs)], [true, false, false]);
});

test('the second start is enough', { skip }, async (t) => {
  const real = process.env.NOACG_BROWSER ?? ['/opt/google/chrome/chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((one) => fs.existsSync(one));
  if (!real) return t.skip('no Chrome here');
  const { starts } = standIn(t, `[ $(wc -l < "$(dirname "$0")/starts") -gt 1 ] || exec sleep 60\nexec "${real}" "$@"`);
  const browser = await launchBrowser({ first: 1000, again: 60_000 });
  assert.equal(browser.isConnected(), true);
  assert.equal(starts().length, 2);
});
