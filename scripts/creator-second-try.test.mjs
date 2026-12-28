// gate: build
// guards: scripts/creator-second-try.mjs, .github/workflows/creator.yml, .github/workflows/ci.yml
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { plan, toldIn } from './creator-second-try.mjs';

const read = (name) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const told = { walk: 'window', step: '1c3 two graphics', error: 'AssertionError: 0 !== 1 ```', os: 'Windows' };
const RUN = 'https://github.com/o/r/actions/runs/1';
const title = 'Creator\'s window test needed a second try after "1c3 two graphics" (window, Windows)';
const bot = { login: 'github-actions[bot]' };

test('each machine that needed a second try is told, and the others are not', () => {
  assert.deepEqual(toldIn({ 'Linux-window': '', 'Windows-window': JSON.stringify(told) }), [told]);
  assert.deepEqual(toldIn({}), []);
});

test('the first time opens an issue, and the next one of the same place is a comment on it', () => {
  const first = plan(told, [{ number: 3, title: `${title} `, user: bot }, { number: 4, title, user: { login: 'someone' } }], RUN);
  assert.equal(first.path, 'issues');
  assert.equal(first.body.title, title);
  assert.ok(first.body.body.split('\n').includes(`Run: ${RUN}`));
  assert.ok(first.body.body.includes("0 !== 1 '''"), 'an error cannot end its own block');
  const next = plan(told, [{ number: 5, title, user: bot }], RUN);
  assert.equal(next.path, 'issues/5/comments');
  assert.ok(next.body.body.split('\n').includes(`Run: ${RUN}`));
  assert.equal(plan({ ...told, os: 'Linux' }, [{ number: 5, title, user: bot }], RUN).path, 'issues');
});

test('every machine of the window test can tell, and the job that files may write issues', () => {
  const creator = read('creator.yml');
  const outputs = [...creator.matchAll(/^ {6}(\S+): \$\{\{ steps\.walk\.outputs\.(\S+) \}\}$/gm)].map(([, name, step]) => { assert.equal(name, step); return name; });
  assert.deepEqual(outputs, ['Linux-window', 'Linux-rest', 'Windows-window', 'Windows-rest', 'macOS-window']);
  const job = creator.slice(creator.indexOf('\n  second-try:\n'));
  for (const name of outputs) assert.ok(job.includes(`needs.window.outputs.${name}`), name);
  assert.match(job, /\n {6}issues: write\n/);
  const caller = read('ci.yml').match(/\n {2}creator:\n((?: {4}[^\n]*\n)+)/)[1];
  assert.match(caller, /^ {4}uses: \.\/\.github\/workflows\/creator\.yml$/m);
  assert.match(caller, /^ {4}permissions:\n(?: {6}[^\n]*\n)* {6}issues: write\b/m);
});
