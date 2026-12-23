// The rules that decide what an agent may do alone, and the measurements the result rests on.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { AGENTS, agentEnv, codexProtection, findAgent, fits, startable } from '../src/agents.mjs';
import { onlyLabel } from '../src/files.mjs';
import { decide, insideProject } from '../src/policy.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-rules-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const project = path.join(root, 'project');
const elsewhere = path.join(root, 'elsewhere');
fs.mkdirSync(project);
fs.mkdirSync(elsewhere);
const link = (name, target) => fs.symlinkSync(target, path.join(project, name), 'junction');
link('way-out', elsewhere);
link('nowhere', path.join(elsewhere, 'later'));

test('inside means inside, links included', () => {
  for (const file of ['a.html', 'new/deep/b.css', path.join(project, 'a.html'), 'x/../a.html']) assert.equal(insideProject(project, file), true, file);
  for (const file of ['../a', '../project-2/a', path.join(elsewhere, 'a'), 'way-out/a', 'nowhere/a', 'nowhere', '.claude/settings.json', '.mcp.json', 'x/.git/hooks/y', 'a.html:stream', '', undefined]) assert.equal(insideProject(project, file), false, String(file));
});

const edit = (file) => ({ kind: 'edit', locations: [{ path: file }] });
const codex = (args) => ({ kind: 'execute', rawInput: { server: 'noacg', tool: 'noacg', arguments: args } });
const claude = (args) => ({ kind: 'other', _meta: { claudeCode: { toolName: 'mcp__noacg__noacg' } }, rawInput: args });

test('project edits and NoaCG tools go ahead, the rest is asked', () => {
  const allowed = [
    edit(path.join(project, 'a.html')),
    { kind: 'read', rawInput: { file_path: 'a.html' } },
    codex({ command: 'scaffold', out: path.join(project, 'x') }),
    claude({ command: 'validate', path: 'x', background: 'checker' }),
    claude({ command: 'docs', topic: 'skill' }),
    { ...claude({ command: 'docs', topic: 'skill' }), _meta: { claudeCode: { toolName: 'mcp__plugin_noacg-mcp_noacg__noacg' } } },
    { kind: 'other', name: 'noacg__noacg', rawInput: { command: 'inspect', path: 'x' } },
  ];
  const asked = [
    edit(path.join(elsewhere, 'a.html')),
    { kind: 'edit', locations: [{ path: 'a.html' }, { path: path.join(elsewhere, 'b') }] },
    { kind: 'edit', locations: [{ path: 'a.html' }], rawInput: { file_path: path.join(elsewhere, 'b') } },
    { kind: 'edit' },
    { kind: 'execute', title: 'noacg: noacg', rawInput: { command: 'validate' } },
    { kind: 'execute', rawInput: { command: 'rm -rf x' } },
    { kind: 'fetch' },
    {},
    codex({ command: 'scaffold', out: elsewhere }),
    codex({ command: 'save', path: 'x' }),
    codex({ command: 'pack', paths: ['x'], out: 'x.noacgpack.json' }),
    { kind: 'search', rawInput: { path: '.', pattern: '../../**' } },
    codex({ command: 'screenshot', path: 'x', background: path.join(elsewhere, 'a.png') }),
    codex({ command: 'something-new' }),
    { rawInput: { server: 'other', tool: 'noacg', arguments: { command: 'docs' } } },
    { _meta: { claudeCode: { toolName: 'mcp__other__noacg' } }, title: 'noacg: noacg', rawInput: { command: 'docs' } },
  ];
  for (const call of allowed) assert.equal(decide(call, project).allow, true, JSON.stringify(call));
  for (const call of asked) assert.equal(decide(call, project).allow, false, JSON.stringify(call));
});

test('only the label may differ', () => {
  const files = (html, extra = {}) => new Map(Object.entries({ 'a.html': html, 'b.css': 'x', ...extra }).map(([name, text]) => [name, Buffer.from(text)]));
  const before = files('<b>STUDIO NEWS</b><i title="Studio News">é</i>');
  const ok = (after) => onlyLabel(before, after, 'STUDIO NEWS', 'CAMPUS NEWS').ok;
  assert.equal(ok(files('<b>CAMPUS NEWS</b><i title="Studio News">é</i>')), true);
  assert.equal(ok(files('<b>CAMPUS NEWS</b><i title="Campus News">é</i>')), true);
  assert.equal(ok(before), false);
  assert.equal(ok(files('<b>CAMPUS NEWS</b><i title="Studio News">e</i>')), false);
  assert.equal(ok(files('<b>CAMPUS NEWS</b><i title="Studio News">é</i>', { 'b.css': 'y' })), false);
  assert.equal(ok(files('<b>CAMPUS NEWS</b><i title="Studio News">é</i>', { 'c.txt': '' })), false);
});

test('paid keys and other servers never reach an agent', () => {
  const { env, removed } = agentEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'a', openai_api_key: 'b', OPENAI_BASE_URL: 'c', CLAUDE_CODE_USE_BEDROCK: '1', GEMINI_API_KEY: 'd', NOACG_AGENT_KEY: 'f', NODE_OPTIONS: 'e', CODEX_HOME: '/c' });
  assert.deepEqual(env, { PATH: '/bin', CODEX_HOME: '/c' });
  assert.deepEqual(removed, ['ANTHROPIC_API_KEY', 'openai_api_key', 'OPENAI_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'GEMINI_API_KEY']);
});

test('Codex gets protection on Windows only where the person chose none', () => {
  const at = (name, text) => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    if (text !== undefined) fs.writeFileSync(path.join(dir, 'config.toml'), text);
    return codexProtection({ CODEX_HOME: dir }, { windows: true });
  };
  assert.deepEqual(at('none'), { windows: { sandbox: 'unelevated' } });
  assert.deepEqual(at('other', 'model = "x"\nsandbox_mode = "read-only"\n'), { windows: { sandbox: 'unelevated' } });
  assert.equal(at('chosen', '[windows]\r\nsandbox = "elevated"\r\n'), null);
  assert.equal(at('inline', 'windows = { sandbox = "elevated" }\n'), null);
  assert.deepEqual(at('another', '[windows]\nx = 1\n[mcp_servers.a]\nsandbox = "b"\n'), { windows: { sandbox: 'unelevated' } });
  assert.equal(at('mxc', '[features]\nprefer_mxc = true\n'), null);
  assert.equal(codexProtection({}, { windows: false }), null);
});

test('versions', () => {
  assert.equal(fits(AGENTS.claude, '2.1.327'), 'ok');
  assert.equal(fits(AGENTS.claude, '2.1.90'), 'older');
  assert.equal(fits(AGENTS.claude, '2.2.0'), 'newer');
  assert.equal(fits(AGENTS.codex, '1.0.0'), 'ok');
  assert.equal(fits(AGENTS.codex, null), 'older');
});

test('a copy that fits wins over an older one in front of it', { skip: process.platform === 'win32' }, async () => {
  const put = (dir, version) => {
    fs.mkdirSync(path.join(root, dir));
    fs.writeFileSync(path.join(root, dir, 'codex'), `#!/bin/sh\necho "codex-cli ${version}"\n`, { mode: 0o755 });
    return path.join(root, dir);
  };
  const env = { PATH: [put('old', '0.1.0'), put('new', '0.180.0'), '/usr/bin', '/bin'].join(path.delimiter) };
  const found = await findAgent(AGENTS.codex, { env, home: root });
  assert.deepEqual([found.file, found.version, found.fit], [path.join(root, 'new', 'codex'), '0.180.0', 'ok']);
});

test('a Windows batch file is started through the command shell', () => {
  const start = startable('C:\\Program Files\\npm\\codex.cmd', ['--version'], true);
  assert.deepEqual(start.args, ['/d', '/s', '/c', '""C:\\Program Files\\npm\\codex.cmd" "--version""']);
  assert.deepEqual(startable('C:\\a\\claude.exe', ['x'], true).args, ['x']);
});
