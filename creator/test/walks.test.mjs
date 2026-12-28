import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { run, walkAll } from './walks.mjs';

/** Walks that end as they are told, and which of them ran into which folder. */
const walks = (...ends) => {
  const ran = [];
  return { ran, one: async (walk, folder) => { ran.push(path.basename(folder)); return ends.shift(); } };
};
const noScreen = process.platform === 'linux' && !fs.existsSync('/usr/bin/xvfb-run') && 'without xvfb-run';
const good = { good: true, said: '' };
const stopped = { good: false, said: 'Gtk warning\nAfter "1c3 two graphics": AssertionError: 0 !== 1\n    at another\n' };

test('without a stop each walk runs once', async () => {
  const { ran, one } = walks(good, good);
  assert.deepEqual(await walkAll(['window', 'window-speak'], 'p', one), { good: true, again: null });
  assert.deepEqual(ran, ['window', 'window-speak']);
});

test('a walk that stops once runs again, and what stopped it is told', async () => {
  const { ran, one } = walks(stopped, good, good);
  assert.deepEqual(await walkAll(['window', 'window-speak'], 'p', one), { good: true, again: { walk: 'window', step: '1c3 two graphics', error: 'AssertionError: 0 !== 1' } });
  assert.deepEqual(ran, ['window', 'window, second try', 'window-speak']);
});

test('a walk that stops twice ends the run', async () => {
  const { ran, one } = walks(stopped, stopped, good);
  assert.equal((await walkAll(['window', 'window-speak'], 'p', one)).good, false);
  assert.deepEqual(ran, ['window', 'window, second try']);
});

test('there is one second try in a run', async () => {
  const { ran, one } = walks(stopped, good, { good: false, said: '' });
  assert.equal((await walkAll(['window', 'window-speak'], 'p', one)).good, false);
  assert.deepEqual(ran, ['window', 'window, second try', 'window-speak']);
});

test('what a walk says is heard, and how it ended', { skip: noScreen }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-walks-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'walk.mjs');
  fs.writeFileSync(file, "console.error(`After \"${process.argv[2]}\":`, 'gone'); process.exitCode = 1;");
  const { good, said } = await run(file, 'here');
  assert.equal(good, false);
  assert.match(said, /^After "here": gone$/m);
});

test('a program that a walk leaves behind keeps nobody waiting', { skip: noScreen }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-walks-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'walk.mjs');
  // Detached: on Windows the others end with the program that started them.
  fs.writeFileSync(file, `import { spawn } from 'node:child_process';
const left = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit', detached: true, windowsHide: true });
left.unref();
console.log('left ' + left.pid);
process.exit(0);`);
  const pipes = () => process.getActiveResourcesInfo().filter((one) => one === 'PipeWrap').length;
  const before = pipes();
  const { good, said } = await run(file, 'here');
  t.after(() => process.kill(Number(/left (\d+)/.exec(said)[1])));
  assert.equal(good, true);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(pipes(), before);
});
