// Which agents Creator works with. A program by somebody else may not offer Claude sign-in or run on a person's
// Claude plan, so nothing here may bring it back by accident.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { refuseNotOurs } from '../scripts/not-ours.mjs';
import { AGENTS, FORMER, rules } from '../src/agents.mjs';

const root = path.join(import.meta.dirname, '..');
const NOT_OURS = /@anthropic-ai\/|claude-agent-acp|claude-agent-sdk|claude-code/i;

test('the agents are Codex, Antigravity, Grok and OpenCode, and an earlier one has only its name left', () => {
  assert.deepEqual(Object.keys(AGENTS), ['codex', 'antigravity', 'grok', 'opencode']);
  assert.deepEqual(Object.values(AGENTS).map(({ command }) => command), ['codex', 'agy', 'grok', 'opencode']);
  assert.deepEqual(FORMER, { claude: 'Claude' });
});

test('who chooses Grok is told of the credit that xAI asks for, and nobody else is', () => {
  for (const auto of [false, true]) {
    assert.match(rules(AGENTS.grok, auto).more, /“Created with Grok”/);
    for (const other of [AGENTS.codex, AGENTS.antigravity, AGENTS.opencode]) assert.doesNotMatch(rules(other, auto).more, /undefined|Created with/);
  }
});

test('no package can start another one', () => {
  for (const file of ['package.json', 'package-lock.json']) assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), NOT_OURS, file);
});

test('the program holds no address, command or package to get, sign in to or start Claude, and offers it nowhere', () => {
  const files = ['src', 'app', 'scripts'].flatMap((folder) => fs.readdirSync(path.join(root, folder), { recursive: true }).map((file) => path.join(folder, file))).filter((file) => /\.(mjs|cjs|js|ts|nsi|html|css)$/.test(file) && !file.startsWith(path.join('src', 'shared')));
  assert.ok(files.length > 50);
  for (const file of files) {
    // Its name is kept in one place, and what may not be packed has to be named where that is refused.
    const text = fs.readFileSync(path.join(root, file), 'utf8')
      .replace("export const FORMER = { claude: 'Claude' };", '')
      .replace('(@anthropic-ai|claude-agent-acp)$/.test(file)', '');
    assert.doesNotMatch(text, NOT_OURS, file);
    assert.doesNotMatch(text, /claude\.(ai|com)|anthropic\.com|claude (auth|update|login)|['"`]claude['"`]|\.claude\/local/i, file);
    // In the window its name comes from FORMER alone.
    if (file.startsWith('app')) assert.doesNotMatch(text, /claude|anthropic/i, file);
  }
});

test('packing stops when such a package is there, also below another one', (t) => {
  const modules = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-pack-'));
  t.after(() => fs.rmSync(modules, { recursive: true, force: true }));
  fs.mkdirSync(path.join(modules, '@agentclientprotocol', 'codex-acp'), { recursive: true });
  refuseNotOurs(modules);
  for (const name of [['@anthropic-ai', 'some-sdk'], ['other', 'node_modules', '@agentclientprotocol', 'claude-agent-acp']]) {
    const folder = path.join(modules, ...name);
    fs.mkdirSync(folder, { recursive: true });
    assert.throws(() => refuseNotOurs(modules), /may not go out/);
    fs.rmSync(folder, { recursive: true });
    fs.rmSync(path.join(modules, name[0]), { recursive: true });
  }
});
