// An agent's own questions, its faults in plain words, and its own sign-in.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { AGENTS } from '../src/agents.mjs';
import { signIn } from '../src/connect.mjs';
import { answersIn, contentOf, lacksNumber, readForm } from '../src/form.mjs';
import { plainly } from '../src/trouble.mjs';

const object = (properties, required = []) => ({ type: 'object', properties, required });

test('several questions, with several choices and own words', () => {
  const form = readForm('Please answer the following questions.', object({
    question_0: { type: 'array', title: 'Shows', description: 'Which shows is it for?', items: { anyOf: [{ const: 'News', title: 'News' }, { const: 'Sports', title: 'Sports' }] } },
    question_0_custom: { type: 'string', title: 'Other' },
    count: { type: 'integer', title: 'How many?' },
    ready: { type: 'boolean', title: 'Is it ready?' },
  }));
  assert.deepEqual(form.questions.map(({ text, many, own }) => [text, many, own]), [['Which shows is it for?', true, 'question_0_custom'], ['How many?', false, 'count'], ['Is it ready?', false, null]]);
  const answers = { question_0: { picks: [0, 1], own: ' Weather ' }, count: { own: '3' }, ready: { picks: [1] } };
  assert.deepEqual(contentOf(form, answers), { question_0: ['News', 'Sports'], question_0_custom: 'Weather', count: 3, ready: false });
  assert.deepEqual(answersIn(form, answers).map(({ answer }) => answer), ['News, Sports, Weather', '3', 'No']);
  assert.deepEqual(contentOf(form, { count: { own: '5 seconds' } }), { count: 5 });
  assert.deepEqual([contentOf(form, { count: { own: '1 500' } }), contentOf(form, { count: { own: '-2,5' } })], [{ count: 1500 }, { count: -2.5 }]);
  assert.deepEqual([lacksNumber(form, { count: { own: 'many' } }), lacksNumber(form, answers), lacksNumber(form, {})], [true, false, false]);
  assert.deepEqual([contentOf(form, { count: { own: 'many' }, other: { own: 'x' } }), contentOf(form, null)], [{}, {}]);
});

test('the note of Codex belongs to its question, which is in the title', () => {
  const { questions } = readForm('Codex needs your input to continue.', object({ q1: { type: 'string', title: 'Which logo should it be?', description: 'Logo', oneOf: [{ const: 'Old', title: 'Old' }] }, q1_note: { type: 'string', title: 'Additional answer or note' } }, ['q1']));
  assert.deepEqual(questions.map(({ text, own }) => [text, own]), [['Which logo should it be?', 'q1_note']]);
});

test('a secret or a form with parts that cannot be shown is not asked', () => {
  assert.equal(readForm('Key', object({ key: { type: 'string', format: 'password' } })), null);
  assert.equal(readForm('Key', object({ key: { type: 'string', _meta: { codex: { isSecret: true } } } })), null);
  assert.equal(readForm('Key', object({ key: { type: 'object' } }, ['key'])), null);
  assert.equal(readForm('Nothing', undefined), null);
});

test('faults are told in plain words, whichever way an agent names them', () => {
  const kind = (error) => plainly('Codex', error).kind;
  assert.equal(kind({ message: 'Internal error', data: { codexErrorInfo: 'usageLimitExceeded' } }), 'limit');
  assert.equal(kind({ code: -32003, message: 'x' }), 'limit');
  // A plan without Codex is not one that is used up.
  const without = plainly('Codex', { message: 'Internal error', data: { codexErrorInfo: 'usageLimitExceeded', message: 'To use Codex with your ChatGPT plan, upgrade to Plus: https://chatgpt.com/explore/plus.' } });
  assert.deepEqual([without.kind, without.text], ['plan', 'Your plan does not include Codex. It needs ChatGPT Plus or a larger plan. The project is safe. Change the plan, or go on with another agent.']);
  assert.equal(kind({ message: "You've hit your usage limit. Upgrade to Plus to continue using Codex.", data: { codexErrorInfo: 'usageLimitExceeded' } }), 'limit');
  assert.equal(kind({ code: -32000, message: 'Authentication required' }), 'sign-in');
  assert.equal(kind({ message: 'x', data: { codexErrorInfo: { responseStreamConnectionFailed: { httpStatusCode: null } } } }), 'offline');
  // As Claude Code names a connection that is cut in the middle of an answer.
  assert.equal(kind({ message: 'Internal error: API Error: Connection dropped (ECONNRESET).', data: { errorKind: 'server_error' } }), 'offline');
  assert.equal(kind({ message: 'x', data: { errorKind: 'server_error' } }), 'busy');
  assert.equal(kind({ message: 'Codex: session/new took longer than 120 seconds' }), 'slow');
  assert.equal(kind({ message: 'Codex stopped (code 1)' }), 'gone');
  assert.equal(kind({ message: 'Codex stopped (code 1)', detail: 'Error: not signed in' }), 'sign-in');
  assert.equal(kind({ message: 'write ENOSPC' }), 'disk');
  assert.equal(kind({ message: 'API Error: 529 overloaded' }), 'busy');
  assert.equal(kind({ message: 'HTTP 503' }), 'busy');
  assert.equal(kind({ message: 'The agent ended', detail: 'at run (index.js:512:7)' }), null);
  assert.equal(kind({ message: 'logo 500.png cannot be read' }), null);
  // A program that does not know how it is started closes the connection too. The internet is not to blame.
  const refused = plainly('OpenCode', { message: 'ACP connection closed', detail: 'Unrecognized flag: --hostname in command opencode acp' });
  assert.deepEqual([refused.kind, /internet/.test(refused.text)], ['version', false]);
  for (const [why, is] of [['fetch failed ENOTFOUND', 'offline'], ['usage limit reached', 'limit']]) assert.equal(kind({ message: why, detail: 'warning: unknown option "x" in the settings' }), is);
  assert.deepEqual(plainly('Codex', { message: 'Something else', detail: 'why' }), { kind: null, text: 'Something else', details: 'why' });
});

test('the sign-in opens the program in a window of its own', { timeout: 30_000 }, async () => {
  // What it says first does not keep the program from starting.
  const agent = { name: 'Stand-in', signIn: 'Open a terminal.', hint: AGENTS.opencode.hint, ways: [{ args: ['auth', 'login'] }] };
  for (const line of agent.hint) assert.match(line, /^[\w ,./]+$/);
  if (process.platform !== 'win32') {
    await assert.rejects(signIn(agent, { platform: 'linux' }), /Open a terminal/);
    // The file that Terminal would open on a Mac, run by the shell that Terminal would run it with.
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "creator's sign & in "));
    const file = path.join(folder, 'agent');
    fs.writeFileSync(file, '#!/bin/bash\necho "$1 $2 ${OPENAI_API_KEY:-no key} $KEPT" > "$(dirname "$0")/said.txt"\nexit 1\n', { mode: 0o755 });
    let opened;
    const open = (command) => { opened = command; assert.ok(fs.readFileSync(command, 'utf8').includes(agent.hint[1])); spawn(command, { env: { ...process.env, OPENAI_API_KEY: 'x', KEPT: 'kept' }, stdio: 'ignore' }); };
    // Terminal's `open` ends with 0 whatever becomes of the sign-in.
    await signIn(agent, { platform: 'darwin', file, open: (command) => { open(command); return spawn('true'); } });
    assert.equal(fs.readFileSync(path.join(folder, 'said.txt'), 'utf8').trim(), 'auth login no key kept');
    assert.equal(fs.existsSync(path.dirname(opened)), false);
    // A program from before a newer way to sign in gets the older one.
    for (const [version, said] of [['1.5.27', 'acp --login'], ['1.5.28', 'login']]) {
      fs.writeFileSync(file, `#!/bin/bash\n[ "$1" = --version ] && echo ${version} && exit\necho "$*" > "$(dirname "$0")/said.txt"\n`, { mode: 0o755 });
      await signIn({ ...agent, ways: [{ args: ['login'], since: '1.5.28', before: ['acp', '--login'] }] }, { platform: 'darwin', file, open: (command) => { open(command); return spawn('true'); } });
      assert.equal(fs.readFileSync(path.join(folder, 'said.txt'), 'utf8').trim(), said, version);
    }
    await assert.rejects(signIn(agent, { platform: 'darwin', file, open: () => spawn('false') }), /Open a terminal/);
    return fs.rmSync(folder, { recursive: true, force: true });
  }
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'creator sign & in '));
  const file = path.join(folder, 'agent.cmd');
  fs.writeFileSync(file, '@echo %1 %2> "%~dp0said.txt"\r\n');
  await signIn(agent, { file });
  assert.equal(fs.readFileSync(path.join(folder, 'said.txt'), 'utf8').trim(), 'auth login');
  fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});
