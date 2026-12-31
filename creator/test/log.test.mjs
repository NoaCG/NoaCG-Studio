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

test('only what Creator expects at a place is written there', () => {
  const log = made(() => 0);
  const written = (facts) => { fs.rmSync(log.file, { force: true }); log.write('tried', facts); return read(log).trimEnd().split('  ').slice(2).join(' '); };
  assert.equal(written({ agent: 'codex', codex: '1.2.3-problem', antigravity: 'none', version: '0.1.0-alpha.1', step: 'ready', code: 'ENOSPC', kind: 'TypeError', count: 3, withdrawn: false, none: null }), 'agent=codex codex=1.2.3-problem antigravity=none version=0.1.0-alpha.1 step=ready code=ENOSPC kind=TypeError count=3 withdrawn=false');
  assert.equal(written({ code: 'ERR_HTTP2_STREAM_ERROR' }) + written({ code: 'CHANGING' }) + written({ code: 'CUP' }), 'code=ERR_HTTP2_STREAM_ERRORcode=CHANGINGcode=?');
  for (const model of ['gpt-5.5-codex', 'gemini-3-pro', 'grok-4.5', 'grok-build']) assert.equal(written({ model }), `model=${model}`);
  for (const model of ['anna-model', 'grok-anna', 'grok-build-anna', 'xai/grok-4']) assert.equal(written({ model }), 'model=?', model);
  // One short word can be a name, a key, a password or a place too.
  const fields = ['agent', 'codex', 'antigravity', 'grok', 'version', 'newer', 'release', 'build', 'system', 'processor', 'before', 'more', 'how', 'came', 'fault', 'step', 'kind', 'code', 'at', 'type', 'reason', 'other', 'constructor'];
  for (const word of ['Anna', 'anna.virtanen', 'sk-ant-api03-AbCd', 'ghp_0123456789abcdef', 'hunter2', 'wedding', 'ANNA', 'EANNA', 'Anna.js', 'Anna Virtanen', 'C:\\Users\\anna', 'a\nb', '1.2.3-anna', 'AnnaError', '', {}, [], ['codex']]) {
    for (const field of fields) assert.equal(written({ [field]: word }), `${field}=?`, `${field}: ${word}`);
  }
});

test('of an error only its kind and the places in our own code are kept', () => {
  const log = made(() => 0);
  const secret = 'The folder of "Anna\'s wedding" is not there: C:\\Users\\anna\\Documents\n    at file:///C:/Program/app/fake.mjs:1:1';
  const stack = `Error: ${secret}\n    at open (file:///C:/Program/app/src/projects.mjs:141:35)\n    at file:///C:/Users/anna/wedding.mjs:1:1\n    at async Object.do (file:///C:/Program/app/app/start.mjs:301:18)`;
  log.fault('could not open', Object.assign(new Error(secret), { stack, code: 'ENOENT' }));
  log.fault('page fault', { name: 'Anna', code: 'Virtanen', message: 'x', stack: 5 });
  // Its words are not where they should be, so nothing of it is a place.
  log.fault('page fault', { name: 'Error', message: 'other words', stack: 'Error: Hello\n    at file:///C:/Program/app/Anna.mjs:1:1' });
  log.fault('program fault', undefined);
  assert.equal(read(log), ['could not open  kind=Error  code=ENOENT  at=projects.mjs:141+start.mjs:301', 'page fault  kind=?  code=?', 'page fault  kind=Error', 'program fault'].map((line) => `1970-01-01T00:00:00.000Z  ${line}\n`).join(''));
});

test('the same fault over and over is left out after a while', () => {
  const log = made();
  for (let n = 0; n < 50; n += 1) log.fault('page fault', { name: 'TypeError' });
  assert.equal(read(log).trimEnd().split('\n').length, 20);
  assert.match(read(log), /more=left-out\n$/);
});

test('it never takes more than two files of the limit, and one that cannot be written stops nothing', () => {
  const log = made();
  for (let n = 0; n < 6000; n += 1) log.write('something happened', { number: n, kind: 'QuotaExceededError', how: 'max_turn_requests' });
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
  const agents = [{ id: 'codex', version: '1.2.3 (Codex)' }, { id: 'antigravity', version: null, problem: 'Not installed' }, { id: 'late', starting: true }];
  const see = (state, last) => log.follow({ agents, runs: [{ id: 'secret-project', name: 'Wedding', state, last }] });
  see('idle', { type: 'done', end: 'end_turn', agent: 'codex' });
  see('working');
  see('waiting');
  now = 65_000;
  see('idle', { type: 'done', end: 'end_turn', agent: 'codex', checks: [] });
  see('idle', { type: 'done', end: 'end_turn', agent: 'codex', checks: [] });
  see('working');
  see('idle', { type: 'trouble', kind: 'limit', agent: 'codex', text: 'Your plan is used up' });
  assert.deepEqual(read(log).trimEnd().split('\n').map((line) => line.slice(26)), ['agents  codex=1.2.3  antigravity=none', 'agent begins', 'agent ended  agent=codex  how=end_turn  came=done  seconds=65', 'agent begins', 'agent ended  agent=codex  how=trouble  fault=limit  seconds=0']);
});
