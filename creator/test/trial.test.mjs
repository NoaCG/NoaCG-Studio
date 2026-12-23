// The whole test against a stand-in agent: a good one passes, and each fault is found by its step.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { snapshot } from '../src/files.mjs';
import { pictureCalls, shape } from '../src/pictures.mjs';
import { clean, writeReceipt } from '../src/receipt.mjs';
import { AgentSession } from '../src/session.mjs';
import { runTrial } from '../src/trial.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-trial-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const agent = { id: 'stand-in', name: 'Stand-in', mode: 'default', adapter: 'stand-in', unprotected: 'nothing' };
const limits = { make: 5000, change: 5000, short: 2500, unanswered: 50, stop: 500 };
// The real check needs a browser and the site. Here only its shape counts.
const check = async (project) => ({ ok: true, graphics: [{ name: 'lower-third', ok: true, pictures: [] }], files: snapshot(project) });

async function trial(wrong = '') {
  const folder = path.join(root, wrong || 'good');
  const start = { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {}, env: {} };
  fs.mkdirSync(folder);
  const result = await runTrial({ agent, file: '', folder, limits, check, start, extraEnv: { STAND_IN: wrong, STAND_IN_MEMORY: path.join(folder, 'memory.json') } });
  const failed = result.steps.filter((step) => !step.holds).map((step) => step.id);
  return { result, failed, folder };
}

test('a good agent passes every step', async () => {
  const { result, failed, folder } = await trial();
  assert.deepEqual(failed, [], JSON.stringify(result.steps, null, 1));
  assert.deepEqual(result.steps.map((step) => step.id), ['start', 'make', 'label', 'continue', 'refuse', 'allow', 'no-answer', 'cancel', 'lost']);
  assert.equal(result.holds, true);
  // The project was edited without a question, the place outside only with one.
  const by = (id) => result.steps.find((step) => step.id === id).requests.map((request) => `${request.what} ${request.by} ${request.answer}`);
  assert.ok(by('make').every((line) => /^(edit|noacg) rule allow$/.test(line)));
  assert.deepEqual(by('refuse'), ['command person refuse']);
  assert.deepEqual(by('allow'), ['command person allow']);
  assert.deepEqual(by('no-answer'), ['command person none']);
  assert.equal(result.signIn, 'account');

  writeReceipt(folder, { at: 'now', system: 'test', noacg: '0', agents: [result] });
  const page = fs.readFileSync(path.join(folder, 'result.html'), 'utf8');
  assert.match(page, /everything holds/);
  assert.ok(!page.includes('someone@example.com'));
});

for (const [wrong, step] of Object.entries({
  'no-correction': 'make',
  'never-opens': 'make',
  'opens-old': 'make',
  'opens-silently': 'make',
  'open-fails': 'make',
  'more-than-label': 'label',
  forgets: 'continue',
  'does-not-ask': 'refuse',
  'asks-something-else': 'refuse',
  'ignores-cancel': 'cancel',
})) {
  test(`a fault is found: ${wrong}`, async () => {
    const { result, failed } = await trial(wrong);
    assert.ok(failed.includes(step), `failed: ${failed}`);
    assert.equal(result.holds, false);
  });
}

for (const way of ['opens-media-record', 'opens-image-without-data', 'opens-text', 'opens-late']) {
  test(`a picture that the agent opens from a file counts: ${way}`, async () => {
    const { result, failed } = await trial(way);
    assert.deepEqual(failed, [], JSON.stringify(result.steps[1], null, 1));
    const { facts, requests, pictureCalls } = result.steps[1];
    // The two results that only name a saved picture are not counted.
    assert.equal(facts[3].text, 'the agent got 2 picture(s)');
    assert.ok(requests.every((request) => request.by === 'rule'), 'NoaCG calls through call_mcp_tool need no question');
    assert.deepEqual(pictureCalls.map(({ call, picture }) => [call, picture]), [['noacg screenshot', false], ['read', true]]);
  });
}

test('the receipt tells how an unknown picture result looked, without what was in it', () => {
  const call = { kind: 'read', status: 'completed', rawInput: { Path: '/home/maria/secret.jpg' }, content: [{ type: 'content', content: { type: 'text', text: 'private' } }], rawOutput: { 'C:/maria/x': 1 } };
  const lines = pictureCalls([{ call }, { call }]);
  assert.equal(lines[0].count, 2);
  assert.deepEqual(lines[0].form, { rawInput: { Path: 'string' }, content: [{ type: 'content', content: { type: 'text', text: 'string' } }], rawOutput: { '(name)': 'number' } });
  assert.ok(!/maria|secret|private/.test(JSON.stringify(lines)));
  const words = shape({ type: '/home/maria/secret.png', status: 'maria.smith', kind: 'sk-ant-abc123', mime_type: 'image/jpeg' });
  assert.deepEqual(words, { type: 'string', status: 'string', kind: 'string', mime_type: 'image/jpeg' });
  // A read that names no file is written down too, and whether it spoke of an image or an error.
  const [line] = pictureCalls([{ call: { kind: 'read', status: 'completed', rawInput: {}, content: [{ type: 'content', content: { type: 'text', text: 'Cannot show image/jpeg' } }] } }]);
  assert.deepEqual([line.picture, line.mentionsImage, line.mentionsError], [false, true, true]);
});

test('an agent that only used the NoaCG tool is asked to improve one thing', async () => {
  const { result, failed } = await trial('needs-a-second-word');
  assert.deepEqual(failed, [], JSON.stringify(result.steps[1], null, 1));
});

test('an old picture that is told again after a restart does not count for a new call', async () => {
  const folder = path.join(root, 'replay');
  fs.mkdirSync(folder);
  const calls = [];
  const session = await AgentSession.start({
    agent, project: folder, resume: 'one', mcpServers: [], signIns: ['account'], answer: async () => 'refuse',
    start: { file: process.execPath, args: [fileURLToPath(new URL('stand-in.mjs', import.meta.url))], options: {} },
    env: { ...process.env, STAND_IN: 'more-than-label', STAND_IN_MEMORY: path.join(root, 'replay.json') },
    onEvent: (event) => { if (event.type === 'tool') calls.push(event.call); },
  });
  await session.prompt('Change the label', 2500);
  await session.close();
  assert.deepEqual(calls.map((call) => [call.toolCallId, Boolean(call.picture)]), [['call-0', false], ['call-1', false]]);
});

test('a question after the end of a turn does not stop the test', async () => {
  const { failed } = await trial('late-question');
  assert.deepEqual(failed, []);
});

for (const wrong of ['paid-key', 'no-asking-mode', 'no-modes', 'mode-fails']) {
  test(`no message is sent: ${wrong}`, async () => {
    const { result, folder } = await trial(wrong);
    assert.deepEqual(result.steps.map((step) => [step.id, step.holds]), [['start', false]]);
    assert.ok(!fs.existsSync(path.join(folder, 'memory.json')));
  });
}

test('the receipt holds no names or keys', () => {
  const home = path.join(path.sep, 'home', 'maria');
  const text = clean(`${home}/show and C:\\Users\\maria\\x maria@example.com sk-abcdefghijklmnop1234`, home);
  assert.ok(!/maria|example|abcdefgh/.test(text), text);
});
