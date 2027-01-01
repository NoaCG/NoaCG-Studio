// Which agents Creator works with. A program by somebody else may not offer Claude sign-in or run on a person's
// Claude plan: only the person's own API key may pay for Claude. So nothing here may bring the plan back by accident.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { refuseNotOurs } from '../scripts/not-ours.mjs';
import { AGENTS, FORMER, rules } from '../src/agents.mjs';

const root = path.join(import.meta.dirname, '..');
const NAMES = /@anthropic-ai\/|claude-agent-acp|claude-agent-sdk|claude-code|claude\.(ai|com)|anthropic\.com|['"`]claude(-key)?['"`]|\.claude\//i;
const ALLOWED = ['https://api.anthropic.com/v1/models?limit=1', 'https://platform.claude.com/keys/api-keys', 'https://platform.claude.com/spending/cost', 'https://code.claude.com/docs/en/data-usage'];
/** The files that work with Claude and its key. No other one names its programs or its addresses. */
const ITS_OWN = ['claude.mjs', 'claude-first.mjs', 'company.mjs', 'own-key.mjs', 'part.mjs', 'part-hook.mjs'].map((name) => path.join('src', name));

test('the agents are Codex, Antigravity, Grok, OpenCode and Claude with a key, and Claude with a plan has only its name left', () => {
  assert.deepEqual(Object.keys(AGENTS), ['codex', 'antigravity', 'grok', 'opencode', 'claude-key']);
  assert.deepEqual(Object.values(AGENTS).map(({ command }) => command), ['codex', 'agy', 'grok', 'opencode', undefined]);
  assert.deepEqual(FORMER, { claude: 'Claude' });
});

test('who chooses Grok is told of the credit that xAI asks for, and nobody else is', () => {
  for (const auto of [false, true]) {
    assert.match(rules(AGENTS.grok, auto).more, /“Created with Grok”/);
    for (const other of [AGENTS.codex, AGENTS.antigravity, AGENTS.opencode]) assert.doesNotMatch(rules(other, auto).more, /undefined|Created with/);
  }
});

test('the only package for Claude is the free one, and what it needs of Anthropic is fetched by the person', () => {
  const { dependencies, optionalDependencies, devDependencies } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys({ ...dependencies, ...optionalDependencies, ...devDependencies }).filter((name) => /claude|anthropic/i.test(name)), ['@agentclientprotocol/claude-agent-acp']);
});

test('nothing in the program can sign in to a Claude plan, and only the files for it name Claude', () => {
  const files = ['src', 'app', 'scripts'].flatMap((folder) => fs.readdirSync(path.join(root, folder), { recursive: true }).map((file) => path.join(folder, file))).filter((file) => /\.(mjs|cjs|js|ts|nsi|html|css)$/.test(file) && !file.startsWith(path.join('src', 'shared')));
  assert.ok(files.length > 50);
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotMatch(text, /claude (auth|update|login)|setup-token|CLAUDE_CODE_OAUTH_TOKEN|claude\.ai|\.claude\/local/i, file);
    const addresses = [...text.matchAll(/https:\/\/[\w.-]*(claude|anthropic)[\w.-]*[^\s'"`)]*/g)].map(([address]) => address);
    for (const address of addresses) assert.ok(ALLOWED.includes(address), `${file}: ${address}`);
    if (ITS_OWN.includes(file)) continue;
    const others = text
      .replace("export const FORMER = { claude: 'Claude' };", '')
      .replace(/^AGENTS\['claude-key'\] = \{$.*?^\};$/ms, '')
      .replace("(@anthropic-ai|claude|claude\\.exe)$/.test(file)", '').replace("'node_modules', '@anthropic-ai'", '')
      // The words about privacy name where Anthropic says what it keeps.
      .replace('<a href="https://code.claude.com/docs/en/data-usage">Anthropic</a>', '')
      // Where the window's program keeps the key and what belongs to it.
      .replace("path.join(data, 'claude-key')", '').replace("path.join(data, 'claude')", '');
    assert.doesNotMatch(others, NAMES, file);
  }
});

test('packing stops when such a package is there, also below another one', (t) => {
  const modules = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-pack-'));
  t.after(() => fs.rmSync(modules, { recursive: true, force: true }));
  for (const name of ['codex-acp', 'claude-agent-acp']) fs.mkdirSync(path.join(modules, '@agentclientprotocol', name), { recursive: true });
  refuseNotOurs(modules);
  for (const name of [['@anthropic-ai', 'some-sdk'], ['other', 'node_modules', '@anthropic-ai', 'some-sdk'], ['other', 'claude.exe']]) {
    const folder = path.join(modules, ...name);
    fs.mkdirSync(folder, { recursive: true });
    assert.throws(() => refuseNotOurs(modules), /may not go out/);
    fs.rmSync(folder, { recursive: true });
    fs.rmSync(path.join(modules, name[0]), { recursive: true });
  }
});
