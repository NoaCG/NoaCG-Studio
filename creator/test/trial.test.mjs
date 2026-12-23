// The whole test against a stand-in agent: a good one passes, and each fault is found by its step.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { snapshot } from '../src/files.mjs';
import { clean, writeReceipt } from '../src/receipt.mjs';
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
