// What the log says, and above all what it can never say.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Log } from '../src/log.mjs';

const own = ['file:///C:/Program/app/', 'noacg-creator://app/'];
const made = (now) => { const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'creator log ')); return new Log({ folder, own, now }); };
const read = (log) => fs.readFileSync(log.file, 'utf8');

test('a value that is more than one short word is not written', () => {
  const log = made(() => 0);
  log.write('tried', { good: 'codex', count: 3, text: 'Anna Virtanen', path: 'C:\\Users\\anna', long: 'a'.repeat(61), line: 'a\nb', none: null });
  assert.equal(read(log), '1970-01-01T00:00:00.000Z  tried  good=codex  count=3  text=?  path=?  long=?  line=?\n');
});

test('of an error only its kind and the places in our own code are kept', () => {
  const log = made(() => 0);
  const secret = 'The folder of "Anna\'s wedding" is not there: C:\\Users\\anna\\Documents\n    at file:///C:/Program/app/fake.mjs:1:1';
  const stack = `Error: ${secret}\n    at open (file:///C:/Program/app/src/projects.mjs:141:35)\n    at file:///C:/Users/anna/wedding.mjs:1:1\n    at async Object.do (file:///C:/Program/app/app/start.mjs:301:18)`;
  log.fault('could not open', Object.assign(new Error(secret), { stack, code: 'ENOENT' }));
  log.fault('page fault', { name: 'my name is Anna', message: 'x', stack: 5 });
  log.fault('program fault', undefined);
  assert.equal(read(log), ['could not open  kind=Error  code=ENOENT  at=projects.mjs:141+start.mjs:301', 'page fault  kind=?', 'program fault'].map((line) => `1970-01-01T00:00:00.000Z  ${line}\n`).join(''));
});

test('the same fault over and over is left out after a while', () => {
  const log = made();
  for (let n = 0; n < 50; n += 1) log.fault('page fault', { name: 'TypeError' });
  assert.equal(read(log).trimEnd().split('\n').length, 20);
  assert.match(read(log), /more=left-out\n$/);
});

test('it never takes more than two files of the limit, and one that cannot be written stops nothing', () => {
  const log = made();
  for (let n = 0; n < 6000; n += 1) log.write('something happened', { number: n, word: 'a'.repeat(50) });
  const sizes = [log.file, log.before].map((file) => fs.statSync(file).size);
  assert.ok(sizes.every((size) => size < 257 * 1024), String(sizes));
  assert.match(read(log), /number=5999/);
  const file = path.join(log.folder, 'a file');
  fs.writeFileSync(file, '');
  new Log({ folder: file, own }).write('tried');
});

test('a start says when the last run did not come to its end', () => {
  const log = made();
  log.start({ version: '1' });
  log.end();
  log.start({ version: '1' });
  log.start({ version: '1' });
  assert.deepEqual(read(log).trimEnd().split('\n').map((line) => /before=not-closed/.test(line)), [false, false, false, true]);
});

test('it hears when an agent ends and how, by the kind of agent and never by the project', () => {
  let now = 0;
  const log = made(() => now);
  const agents = [{ id: 'codex', version: '1.2.3 (Codex)' }, { id: 'claude', version: null, problem: 'Not installed' }, { id: 'late', starting: true }];
  const see = (state, last) => log.follow({ agents, runs: [{ id: 'secret-project', name: 'Wedding', state, last }] });
  see('idle', { type: 'done', end: 'end_turn', agent: 'codex' });
  see('working');
  see('waiting');
  now = 65_000;
  see('idle', { type: 'done', end: 'end_turn', agent: 'codex', checks: [] });
  see('idle', { type: 'done', end: 'end_turn', agent: 'codex', checks: [] });
  see('working');
  see('idle', { type: 'trouble', kind: 'limit', agent: 'codex', text: 'Your plan is used up' });
  assert.deepEqual(read(log).trimEnd().split('\n').map((line) => line.slice(26)), ['agents  codex=1.2.3  claude=none', 'agent begins', 'agent ended  agent=codex  how=end_turn  came=done  seconds=65', 'agent begins', 'agent ended  agent=codex  how=trouble  fault=limit  seconds=0']);
});
