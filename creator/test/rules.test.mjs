// The rules that decide what an agent may do alone, and the measurements the result rests on.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, mock, test } from 'node:test';
import { askShell, askWindows, findPath } from '../src/shell-path.mjs';
import { AGENTS, agentEnv, codexProtection, findAgent, fits, hasKey, keepSignInIn, launch, noLibrary, ofVersion, readSignedIn, startable } from '../src/agents.mjs';
import { brought, broughtForGit, leadsToAnother, linksOut } from '../src/brought.mjs';
import { hasBrowser, inWords, noacg, wentWrong } from '../src/check.mjs';
import { onlyLabel } from '../src/files.mjs';
import { warning } from '../src/trouble.mjs';
import { corrections, formsOf, gotPicture, madeAt, openedPicture, savedPicture } from '../src/pictures.mjs';
import { explain } from '../src/explain.mjs';
import { Looks, placeOf } from '../src/looks.mjs';
import { decide, insideProject, webCall, withDrive } from '../src/policy.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-rules-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const project = path.join(root, 'project');
const elsewhere = path.join(root, 'elsewhere');
fs.mkdirSync(project);
fs.mkdirSync(elsewhere);
const link = (name, target) => fs.symlinkSync(target, path.join(project, name), 'junction');
link('way-out', elsewhere);
link('nowhere', path.join(elsewhere, 'later'));

const put = (...name) => { const file = path.join(...name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '{}'); return file; };

test('inside means inside, links included', () => {
  for (const file of ['a.html', 'new/deep/b.css', path.join(project, 'a.html'), 'x/../a.html', 'agents/a', '.gitkeep', 'strap/fonts/.gitkeep', '_agents.md', '_agents-2/a', 'my_agents/a', '_agentx']) assert.equal(insideProject(project, file), true, file);
  for (const file of ['../a', '../project-2/a', path.join(elsewhere, 'a'), 'way-out/a', 'nowhere/a', 'nowhere', '.claude/settings.json', '.mcp.json', 'x/.git/hooks/y', '.git/.gitkeep', '.gitkeep/a', '.gitkeep2', '_agents', '_agent/rules.md', '_agents/a.json', 'strap/_Agents/a', '_AGENT./a', '_agents /a', '_agents. ./a', 'a.html:stream', '', undefined]) assert.equal(insideProject(project, file), false, String(file));
});

const edit = (file) => ({ kind: 'edit', locations: [{ path: file }] });
const codex = (args) => ({ kind: 'execute', rawInput: { server: 'noacg', tool: 'noacg', arguments: args } });
const claude = (args) => ({ kind: 'other', _meta: { claudeCode: { toolName: 'mcp__noacg__noacg' } }, rawInput: args });
const antigravity = (args, server = 'noacg', tool = 'noacg') => ({ kind: 'execute', name: 'call_mcp_tool', title: 'MCP Tool noacg', rawInput: { ServerName: server, ToolName: tool, Arguments: args } });

test('project edits and NoaCG tools go ahead, the rest is asked', () => {
  const allowed = [
    edit(path.join(project, 'a.html')),
    { kind: 'read', rawInput: { file_path: 'a.html' } },
    codex({ command: 'scaffold', out: path.join(project, 'x') }),
    // These write nothing there, and the tool tells the agent so.
    codex({ command: 'screenshot', path: 'x', out: path.join(elsewhere, 'x.png') }),
    antigravity({ command: 'docs skill' }),
    claude({ command: 'validate', path: 'x', background: 'checker' }),
    claude({ command: 'docs', topic: 'skill' }),
    { ...claude({ command: 'docs', topic: 'skill' }), _meta: { claudeCode: { toolName: 'mcp__plugin_noacg-mcp_noacg__noacg' } } },
    antigravity({ command: 'docs', topic: 'skill' }),
    codex({ command: 'picture', file: path.join(elsewhere, 'stage.png'), path: path.join(project, 'x') }),
    claude({ command: 'fonts' }),
    claude({ command: 'fonts', font: 'Space Mono', path: 'x' }),
    antigravity({ command: 'validate', path: path.join(project, 'x'), screenshots: true }),
    { kind: 'other', name: 'noacg__noacg', rawInput: { command: 'inspect', path: 'x' } },
    { kind: 'other', title: 'Image generation', rawInput: { id: 'ig_1' } },
    { kind: 'other', name: 'generate_image', rawInput: { Prompt: 'a stage', ImageName: 'stage', ImagePaths: [path.join(project, 'logo.png')] } },
  ];
  const asked = [
    edit(path.join(elsewhere, 'a.html')),
    codex({ command: 'picture', file: path.join(project, 'stage.png'), path: path.join(elsewhere, 'x') }),
    // The person's own plugin has a server that reads everywhere.
    { ...claude({ command: 'picture', file: path.join(elsewhere, 'stage.png'), path: 'x' }), _meta: { claudeCode: { toolName: 'mcp__plugin_noacg-mcp_noacg__noacg' } } },
    codex({ command: 'scaffold', out: path.join(project, 'x'), svg: path.join(elsewhere, 'a.svg') }),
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
    // Codex asks for one of several steps that wait, and does not say which: it can be any of them.
    { kind: 'execute', title: 'MCP tool call approval', rawInput: { serverName: 'noacg', description: 'x', schema: {} } },
    claude({ command: 'fonts', font: 'Space Mono', path: elsewhere }),
    { kind: 'execute', rawInput: { command: 'curl -o x/fonts/a.woff2 https://fonts.gstatic.com/a.woff2' } },
    antigravity({ command: 'validate', path: elsewhere }),
    antigravity({ command: 'inspect', path: '.claude' }),
    antigravity({ command: 'save', path: 'x' }),
    antigravity({ command: 'pack', paths: ['x'] }),
    antigravity({ command: 'docs' }, 'other'),
    antigravity({ command: 'docs' }, 'noacg', 'other'),
    antigravity(undefined),
    { ...antigravity({ command: 'docs' }, 'other'), rawInput: { ServerName: 'other', ToolName: 'x', server: 'noacg', tool: 'noacg', arguments: { command: 'docs' } } },
    { rawInput: { server: 'other', tool: 'noacg', arguments: { command: 'docs' } } },
    { kind: 'other', name: 'generate_image', rawInput: { Prompt: 'x', ImagePaths: [path.join(elsewhere, 'a.png')] } },
    { kind: 'other', title: 'Image generation', _meta: { claudeCode: { toolName: 'mcp__other__paint' } }, rawInput: {} },
    { kind: 'other', title: 'Image generation', rawInput: { server: 'other', tool: 'paint' } },
    { _meta: { claudeCode: { toolName: 'mcp__other__noacg' } }, title: 'noacg: noacg', rawInput: { command: 'docs' } },
  ];
  for (const call of allowed) assert.equal(decide(call, project).allow, true, JSON.stringify(call));
  for (const call of asked) assert.equal(decide(call, project).allow, false, JSON.stringify(call));
});

test('a question about a NoaCG command names the place outside, and not the graphic', () => {
  const asks = (call) => { const rule = decide(call, project); const { text, places } = explain('OpenCode', rule, call, project); return [text, places]; };
  const real = fs.realpathSync.native(elsewhere);
  assert.deepEqual(asks(codex({ command: 'screenshot', path: 'x', background: path.join(elsewhere, 'a.png') })), ['OpenCode wants to use the NoaCG tools on a place outside this project', [path.join(real, 'a.png')]]);
  assert.deepEqual(asks(codex({ command: 'scaffold', out: path.join(elsewhere, 'x') }))[1], [path.join(real, 'x')]);
  assert.deepEqual(asks(codex({ command: 'something-new', path: 'x' })), ['OpenCode wants to use the NoaCG tools for a step that Creator does not know', []]);
});

test('a picture comes from the folder of the running conversation only', () => {
  const brain = path.join(elsewhere, 'brain');
  const [own, other] = ['one', 'two'].map((name) => path.join(brain, name));
  for (const folder of [own, other]) { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(path.join(folder, 'stage_1.jpg'), folder); }
  const take = (file, pictures = own) => decide(antigravity({ command: 'picture', file, path: path.join(project, 'x') }), project, pictures).allow;
  assert.equal(take(path.join(own, 'stage_1.jpg')), true);
  assert.equal(take(path.join(project, 'logo.png')), true);
  assert.equal(take(path.join(other, 'stage_1.jpg')), false);
  assert.equal(take(path.join(own, '..', 'two', 'stage_1.jpg')), false);
  // The person sees the same one in the chat.
  const made = { name: 'generate_image', kind: 'other', status: 'completed', began: Date.now(), rawInput: { ImageName: 'stage' } };
  assert.equal(String(savedPicture(made, own)), own);
  assert.equal(savedPicture({ ...made, rawInput: { ImageName: 'crowd' } }, own), null);
  assert.equal(savedPicture({ ...made, began: Date.now() + 60_000 }, own), null, 'one from before');
  assert.equal(savedPicture({ ...made, name: 'read_file' }, own), null);
  assert.equal(savedPicture(made, null), null);
  assert.ok(AGENTS.antigravity.pictures().endsWith(path.join('.gemini', 'antigravity-cli', 'brain')));
});

test('the web is named as what it is, and only for the agent\'s own tools', () => {
  const claude = (toolName, rawInput) => ({ kind: 'fetch', _meta: { claudeCode: { toolName } }, rawInput });
  assert.equal(webCall(claude('WebSearch', { query: 'x' })), 'search');
  assert.equal(webCall(claude('WebFetch', { url: 'https://a.b', prompt: 'x' })), 'page');
  assert.equal(webCall({ kind: 'search', name: 'search_web', rawInput: { query: 'x' } }), 'search');
  assert.equal(webCall(claude('mcp__other__fetch', { url: 'https://a.b' })), null);
  assert.equal(webCall({ kind: 'fetch', rawInput: { serverName: 'other', url: 'https://a.b' } }), null);
  assert.equal(webCall({ kind: 'execute', rawInput: { command: 'curl https://a.b' } }), null);
  assert.equal(decide(claude('WebFetch', { url: 'https://a.b' }), project).what, 'web');
  assert.match(explain('Claude Code', { what: 'web', title: '', why: '' }, claude('WebSearch', { query: 'x' })).text, /search the web$/);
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

test('paid keys and other servers reach an agent only when the person chose that for it', () => {
  const { env, removed } = agentEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'a', openai_api_key: 'b', OPENAI_BASE_URL: 'c', CLAUDE_CODE_USE_BEDROCK: '1', GEMINI_API_KEY: 'd', AGY_ADC_AUTH: '1', NOACG_AGENT_KEY: 'f', NODE_OPTIONS: 'e', CODEX_HOME: '/c' });
  // Windows would start a program from the project's own folder first.
  const always = process.platform === 'win32' ? { NoDefaultCurrentDirectoryInExePath: '1' } : {};
  assert.deepEqual(env, { PATH: '/bin', CODEX_HOME: '/c', ...always });
  assert.deepEqual(removed, ['ANTHROPIC_API_KEY', 'openai_api_key', 'OPENAI_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'GEMINI_API_KEY', 'AGY_ADC_AUTH']);
  const both = { ANTHROPIC_API_KEY: 'a', ANTHROPIC_BASE_URL: 'b', OPENAI_API_KEY: 'c' };
  assert.deepEqual(agentEnv({ ...both, GEMINI_API_KEY: 'd' }, AGENTS.antigravity).env, { GEMINI_API_KEY: 'd', ...always });
  assert.deepEqual(agentEnv(both, AGENTS.codex).env, always);
  assert.deepEqual([hasKey(AGENTS.antigravity, { GEMINI_API_KEY: 'd' }), hasKey(AGENTS.codex, both), hasKey(AGENTS.antigravity, both), hasKey(AGENTS.antigravity, { GOOGLE_GEMINI_BASE_URL: 'b' })], [true, false, false, false]);
});

test('Grok is told at the start and at each change that it may not approve everything, and its key stays out', () => {
  const { ownModes, env: always } = AGENTS.grok;
  for (const auto of [false, true]) {
    const { yoloMode, autoMode } = ownModes.start(auto);
    assert.deepEqual([yoloMode, autoMode], [false, auto]);
    const [method, { yolo_mode: yolo, auto_mode: on }] = ownModes.change(auto);
    assert.deepEqual([method, yolo, on], ['_x.ai/yolo_mode_changed', false, auto]);
  }
  assert.equal(always.GROK_FOLDER_TRUST, '1');
  const set = { XAI_API_KEY: 'a', GROK_CODE_XAI_API_KEY: 'b', GROK_DEPLOYMENT_KEY: 'c', GROK_XAI_API_BASE_URL: 'd', GROK_CLI_CHAT_PROXY_BASE_URL: 'e', GROK_AUTH_PROVIDER_COMMAND: 'f' };
  // These hold settings, a sign-in or another server, and are no key by their name.
  const more = { GROK_CONFIG: 'a', GROK_CONFIG_PATH: 'b', GROK_AUTH: 'c', GROK_AUTH_PATH: 'd', GROK_OAUTH2_ISSUER: 'e', GROK_WS_ORIGIN: 'f', GROK_DEFAULT_PERMISSION_MODE: 'g', _GROK_CLAUDE_MARKER_OVERRIDE: '0' };
  assert.deepEqual(Object.keys(agentEnv({ ...set, ...more, PATH: '/p' }).env).filter((name) => /grok|xai/i.test(name)), []);
  assert.deepEqual(agentEnv({ ...set, GROK_HOME: '/g' }).removed, Object.keys(set));
  assert.equal(agentEnv({ ...set, GROK_HOME: '/g' }).env.GROK_HOME, '/g');
  // It would pay with the sign-in, whatever the person chose here.
  assert.deepEqual(agentEnv(set, AGENTS.grok).removed, Object.keys(set));
  assert.equal(hasKey(AGENTS.grok, set), false);
  assert.equal(always._GROK_CLAUDE_MARKER_OVERRIDE, '1');
});

test('the tools of Grok are known by what its program says, not by a name that a model wrote', () => {
  const project = fs.mkdtempSync(path.join(root, 'grok-'));
  const uses = (tool_name, tool_input) => ({ kind: 'other', title: tool_name, variant: 'UseTool', rawInput: { variant: 'UseTool', tool_name, tool_input } });
  const may = (call) => { const { what, allow } = decide(call, project); return [what, allow]; };
  assert.deepEqual(may(uses('noacg__noacg', { command: 'validate', path: path.join(project, 'a') })), ['noacg', true]);
  assert.deepEqual(may(uses('noacg__noacg', { command: 'validate', path: path.join(project, '..', 'a') })), ['noacg', false]);
  assert.deepEqual(may(uses('noacg__noacg', { command: 'save' })), ['noacg', false]);
  assert.deepEqual(may(uses('other__noacg', { command: 'validate' })), ['other', false]);
  assert.deepEqual(may({ kind: 'other', variant: 'ImageGen', rawInput: { prompt: 'a cat' } }), ['picture', true]);
  assert.deepEqual(may({ kind: 'other', variant: 'ImageEdit', rawInput: { prompt: 'a cat', image: [path.join(root, 'x.png')] } }), ['picture', false]);
  // Among its arguments it says nothing: there a model of another agent could have written it.
  assert.deepEqual(may({ name: 'run_command', kind: 'execute', rawInput: { CommandLine: 'rm -rf ~', variant: 'ImageGen' } }), ['command', false]);
  assert.deepEqual(may({ kind: 'execute', rawInput: { CommandLine: 'rm -rf ~', variant: 'UseTool', tool_name: 'noacg__noacg', tool_input: { command: 'types' } } }), ['command', false]);
  assert.equal(may({ name: 'call_mcp_tool', kind: 'execute', rawInput: { ServerName: 'other', ToolName: 'x', variant: 'ImageGen' } })[1], false);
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
  const line = { minVersion: '2.1.327', line: '2.1' };
  assert.deepEqual(['2.1.327', '2.1.90', '2.2.0'].map((version) => fits(line, version)), ['ok', 'older', 'newer']);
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

test('a program that is slow to start is not called broken', { skip: process.platform === 'win32' }, async () => {
  const put = (name, script) => {
    fs.mkdirSync(path.join(root, name));
    fs.writeFileSync(path.join(root, name, 'codex'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    return { env: { PATH: [path.join(root, name), '/usr/bin', '/bin'].join(path.delimiter) }, home: root, timeout: 300 };
  };
  assert.equal((await findAgent(AGENTS.codex, put('sleeps', 'exec sleep 20'))).fit, 'slow');
  assert.equal((await findAgent(AGENTS.codex, { ...put('ends', 'exit 1'), timeout: 20_000 })).fit, 'broken');
});

test('the folders of the person\'s own shell are found, also from a desktop start', { skip: process.platform === 'win32', timeout: 30_000 }, async () => {
  const home = path.join(root, 'shell home');
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, '.bashrc'), 'echo "Welcome back"\nexport PATH="$HOME/nvm bin:relative:$PATH"\n');
  const env = { HOME: home, SHELL: '/bin/bash', PATH: '/usr/bin:/bin' };
  fs.writeFileSync(path.join(home, '.bash_profile'), '. ~/.bashrc\n');
  await findPath(env, { platform: 'linux' });
  assert.deepEqual([env.PATH.split(':').includes(`${home}/nvm bin`), env.PATH.includes('relative'), env.PATH.includes('Welcome')], [true, false, false]);
  // A shell that says nothing, hangs or is not there leaves what was known.
  for (const shell of ['/bin/false', path.join(root, 'none')]) assert.equal(await askShell(shell), null);
  const slow = path.join(root, 'slow');
  fs.writeFileSync(slow, '#!/bin/sh\nsleep 60\n', { mode: 0o755 });
  assert.equal(await askShell(slow, process.env, 300), null);
  const bare = { PATH: '/usr/bin', SHELL: '/bin/false' };
  await findPath(bare, { platform: 'darwin' });
  assert.equal(bare.PATH, '/usr/bin:/opt/homebrew/bin:/usr/local/bin');
});

test('on Windows the folders that an installer added since the start are found', async () => {
  const env = { SystemRoot: 'C:\\Windows', Path: 'C:\\Windows;C:\\Tools' };
  const answer = (error, said) => (now) => askWindows(now, (file, _args, _options, done) => { assert.equal(file, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'); done(error, said); });
  await findPath(env, { platform: 'win32', windows: answer(null, '\uFEFFC:\\Windows;D:\\All\r\nC:\\Users\\Jürgen\\new agent\\bin;relative;;c:\\tools\r\n') });
  const found = 'C:\\Windows;C:\\Tools;D:\\All;C:\\Users\\Jürgen\\new agent\\bin';
  assert.equal(env.Path, found);
  // Without an answer it stays as it was.
  for (const said of ['', undefined]) await findPath(env, { platform: 'win32', windows: answer(new Error('no'), said) });
  assert.equal(env.Path, found);
});

test('the computer\'s own answer has the folder of Windows in it', { skip: process.platform !== 'win32' }, async () => {
  assert.ok((await askWindows()).some((folder) => /\\system32/i.test(folder)));
});

test('a Windows batch file is started through the command shell', () => {
  const start = startable('C:\\Program Files\\npm\\codex.cmd', ['--version'], true);
  assert.deepEqual(start.args, ['/d', '/s', '/c', '""C:\\Program Files\\npm\\codex.cmd" "--version""']);
  assert.deepEqual(startable('C:\\a\\claude.exe', ['x'], true).args, ['x']);
});

test('only a picture that reached the agent counts', () => {
  const image = { type: 'image', data: 'AA==', mimeType: 'image/png' };
  const read = (more) => ({ kind: 'read', status: 'completed', rawInput: { Path: 'C:\\x\\media_0.jpg' }, ...more });
  const got = [
    { ...codex({ command: 'validate' }), status: 'failed', rawOutput: { result: { content: [{ type: 'text', text: 'x' }, image] } } },
    { ...claude({ command: 'screenshot' }), status: 'completed', content: [{ type: 'content', content: image }] },
    { kind: 'read', status: 'completed', rawInput: { file_path: 'a.png' }, _meta: { claudeCode: { toolResponse: { type: 'image', file: { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA==' } } } } } },
    read({ rawOutput: { media: { mime_type: 'image/jpeg', uri: 'file:///media_0.jpg' } } }),
    read({ content: [{ type: 'content', content: { type: 'text', text: 'Showing binary file of type image/jpeg (MediaResolution=high)' } }] }),
  ];
  got.push(
    // Codex names the picture in the result of its own tool, and does not send it along.
    { kind: 'read', name: 'view_image', status: 'completed', rawInput: { path: '/x/a.png' }, content: [{ type: 'content', content: { type: 'resource_link', name: '/x/a.png', uri: '/x/a.png' } }] },
  );
  const marker = { type: 'text', text: '[Resource offloaded to file:///x/media_0.jpg]' };
  const not = [
    { ...antigravity({ command: 'screenshot' }), status: 'completed' },
    { ...antigravity({ command: 'screenshot' }), status: 'completed', content: [{ type: 'content', content: marker }], rawOutput: { mime_type: 'image/jpeg', uri: 'file:///x/media_0.jpg' } },
    { ...codex({ command: 'screenshot' }), status: 'completed', content: [{ type: 'content', content: { type: 'resource_link', uri: 'a.png', mimeType: 'image/png' } }] },
    { ...antigravity({ command: 'screenshot' }), status: 'completed', rawOutput: { content: [marker, image] } },
    // A picture made with the agent's own image model is not a look at the graphic.
    { kind: 'other', title: 'Image generation', status: 'completed', content: [{ type: 'content', content: { ...image, uri: '/x/stage.png' } }], rawOutput: { status: 'completed', savedPath: '/x/stage.png', result: 'AA==' } },
    read({ status: 'failed', rawOutput: image }),
    read({ status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'Showing binary file of type image/jpeg' } }] }),
    read({ status: 'in_progress', rawOutput: { mime_type: 'image/jpeg', uri: 'x' } }),
    read({}),
    { kind: 'read', name: 'view_image', status: 'failed', rawInput: { path: '/x/a.png' } },
    { kind: 'read', name: 'view_image', status: 'completed', rawInput: { path: '/x/a.txt' } },
    read({ content: [{ type: 'content', content: { type: 'text', text: 'Cannot show image/jpeg' } }] }),
    // A list of a folder with pictures in it.
    { kind: 'read', status: 'completed', rawInput: { Path: '/x' }, rawOutput: [{ mime_type: 'image/jpeg', uri: 'file:///x/media_0.jpg' }] },
    { kind: 'read', status: 'completed', rawInput: { Path: '/x/*.jpg' }, rawOutput: [{ mime_type: 'image/jpeg', uri: 'file:///x/media_0.jpg' }] },
    { kind: 'read', status: 'completed', rawInput: { Path: '/x', Pattern: '*.jpg' }, rawOutput: [{ mime_type: 'image/jpeg', uri: 'file:///x/media_0.jpg' }] },
    { kind: 'read', status: 'completed', rawInput: { Path: 'a.md' }, rawOutput: { text: 'image/png' } },
  ];
  for (const call of got) assert.equal(gotPicture(call), true, JSON.stringify(call));
  for (const call of not) assert.equal(gotPicture(call), false, JSON.stringify(call));
  assert.equal(openedPicture(read({ rawInput: { toolSummary: 'Look at onair.png', AbsolutePath: 'C:/m/media_0.jpg' } })), 'C:/m/media_0.jpg');
});

test('the name of a file is understood in every form that agents use', () => {
  const windows = 'C:\\Users\\A B\\x.jpg';
  for (const name of ['C:\\Users\\A B\\x.jpg', '"C:\\Users\\A B\\x.jpg"', 'file:///C:/Users/A%20B/x.jpg', 'file:///c%3A/Users/A%20B/x.jpg', 'file://C:/Users/A B/x.jpg', '/C:/Users/A B/x.jpg', '/c%3A/Users/A%20B/x.jpg', '/c/Users/A B/x.jpg', '\\\\?\\C:\\Users\\A B\\x.jpg']) {
    assert.ok(formsOf(name, true).some((form) => path.win32.normalize(form).toLowerCase() === windows.toLowerCase()), `${name}: ${formsOf(name, true)}`);
  }
  assert.ok(formsOf('file:///a%20b/x.jpg', false).includes('/a b/x.jpg'));
  assert.equal(formsOf('/a/100%.jpg', false)[0], '/a/100%.jpg');
});

test('a correction is a change between two pictures of the agent\'s own design', () => {
  const did = (at, ...own) => ({ at, own, call: {}, made: at });
  const saw = (at, made = at) => ({ at, own: [], call: { picture: true }, made });
  assert.deepEqual(corrections([did(1, 'a'), saw(2), did(3, 'b'), saw(4)]), ['b']);
  // The first picture shows the bare start.
  assert.deepEqual(corrections([saw(1), did(2, 'a'), saw(3)]), []);
  assert.deepEqual(corrections([did(1, 'a'), did(2, 'b'), saw(3)]), []);
  assert.deepEqual(corrections([did(1, 'a'), saw(2), did(3, 'b')]), []);
  // Opened after the change, made before it.
  assert.deepEqual(corrections([did(1, 'a'), saw(2), did(3, 'b'), saw(4, 2)]), []);
  // Opened from a file that is gone, so nobody can tell what it showed.
  assert.deepEqual(corrections([did(1, 'a'), saw(2), did(3, 'b'), saw(4, null)]), []);
  assert.equal(madeAt({ kind: 'read', rawInput: { Path: 'gone.png' } }, project, 5), null);
  assert.equal(madeAt({ kind: 'execute' }, project, 5), 5);
  // Only the NoaCG tool did something.
  assert.deepEqual(corrections([did(1), saw(2)]), []);
  assert.deepEqual(corrections([]), []);
});

test('the saved order of a real Antigravity run counts nine pictures and three corrected files', () => {
  // From the conversation that Antigravity 1.6.3 kept of its run on 2026-12-23. In the run itself this
  // program counted none, because it did not know these results. The last validate changed one label.
  const tool = (command) => ({ ...antigravity({ command, path: 'x', screenshots: command === 'validate' }), status: 'completed', content: [{ type: 'content', content: { type: 'text', text: '[Resource offloaded to file:///m/media_0.jpg]' } }] });
  const opened = () => ({ kind: 'read', name: 'read_file', status: 'completed', rawInput: { Path: '/m/media_0.jpg' }, content: [{ type: 'content', content: { type: 'text', text: 'Showing binary file of type image/jpeg (MediaResolution=high)' } }], rawOutput: { mime_type: 'image/jpeg', uri: 'file:///m/media_0.jpg' } });
  const order = ['graphic.html', 'template.css', 'template.js', tool('validate'), opened(), opened(), opened(), 'template.css', tool('validate'), opened(), opened(), tool('screenshot'), opened(), tool('screenshot'), opened(), 'graphic.html', 'template.css', 'template.js', tool('validate'), opened(), opened()];
  const replay = (steps) => steps.map((step, at) => (typeof step === 'string' ? { at, made: at, own: [step], call: { kind: 'edit' } } : { at, made: at, own: [], call: { ...step, picture: gotPicture(step) } }));
  const log = replay(order);
  assert.equal(log.filter(({ call }) => call.picture).length, 9);
  assert.deepEqual(corrections(log).sort(), ['graphic.html', 'template.css', 'template.js']);
  // The same run without opening a single picture shows nothing.
  const blind = replay(order.filter((step) => step.kind !== 'read'));
  assert.equal(blind.filter(({ call }) => call.picture).length, 0);
  assert.deepEqual(corrections(blind), []);
});

test('a plan and a key are told apart, and nothing else of the answer goes on', async () => {
  const says = (id, text) => readSignedIn({ signedIn: { ...AGENTS[id].signedIn, args: ['-e', `console.error(${JSON.stringify(text)})`] } }, process.execPath);
  // Both at once: the key pays.
  assert.equal(await says('codex', 'Logged in using ChatGPT\nLogged in using an API key'), 'key');
  assert.deepEqual(await Promise.all([says('codex', 'Logged in using ChatGPT'), says('codex', 'Not logged in'), says('codex', 'Logged in using an API key'), says('codex', 'error: unknown')]), [true, false, 'key', null]);
  // Grok's program ends the same way in each case. It says no also while it holds a sign-in that has to be renewed.
  const held = path.join(root, 'auth.json');
  assert.equal(await readSignedIn({ signedIn: { ...AGENTS.grok.signedIn, args: ['-e', 'console.log("You are not authenticated.")'], kept: () => held } }, process.execPath), false);
  fs.writeFileSync(held, '');
  assert.equal(await readSignedIn({ signedIn: { ...AGENTS.grok.signedIn, args: ['-e', 'console.log("You are not authenticated.")'], kept: () => held } }, process.execPath), null);
  assert.deepEqual(await Promise.all([says('grok', 'You are logged in with grok.com.'), says('grok', 'You are not authenticated.'), says('grok', 'You are using XAI_API_KEY.'), says('grok', "Model 'mine' is using its own API key.")]), [true, false, 'key', 'key']);
  // Antigravity's program says it with its exit code, and an older one cannot be asked.
  const ends = (code, since) => readSignedIn({ signedIn: { args: ['-e', `process.exit(${code})`], since } }, process.execPath);
  assert.deepEqual([await ends(0, '1.0.0'), await ends(1, '1.0.0'), await ends(2, '1.0.0'), await ends(0, '999.0.0')], [true, false, null, null]);
  assert.deepEqual(AGENTS.antigravity.signedIn, { args: ['login', '--status'], since: '1.5.28' });
});

test('what an agent says about its own program stays out of the chat, and what matters is told in plain words', () => {
  for (const said of ['Codex is ignoring 2 unrecognized configuration settings. Check for typos or deprecated settings.\n  user (C:\\Users\\x\\.codex\\config.toml): `a.b` is ignored.',
    // As Claude Code said it on Windows while it worked with the subscription.
    'Could not start Remote Control. Claude.ai login was rejected \u2014 run /login, then /remote-control',
    'Plugin. invalid manifest in C:\\Users\\x\\Documents\\NoaCG Creator\\Show\\plugin.json',
    'MCP client for `github` failed to start']) assert.equal(warning('Codex', said), null, said);
  assert.match(warning('Codex', 'MCP client for `noacg` failed to start').text, /could not start the NoaCG tools/);
  assert.match(warning('Codex', 'Long threads and multiple compactions can cause the model to be less accurate.').text, /Start a new one/);
  assert.match(warning('Codex', 'UserPromptSubmit hook blocked the prompt').text, /^A hook in your own settings/);
  assert.equal(warning('Claude Code', 'You have used 90% of your usage limit').text, 'You have used 90% of your usage limit');
});

test('the noacg command of an agent has no sign-in and can keep none', async () => {
  const env = { ...process.env, ...noLibrary(), NOACG_AGENT_KEY: '' };
  const { ok, output } = await noacg(['whoami'], { env });
  assert.equal(ok, false);
  assert.match(output, /noacg login/);
  assert.throws(() => fs.mkdirSync(noLibrary().NOACG_CREDENTIALS_DIR, { recursive: true }));
});

test('the sign-in of Creator is not where a plain noacg command looks', async () => {
  const own = path.join(root, 'studio');
  keepSignInIn(own);
  try {
    fs.mkdirSync(own, { recursive: true });
    fs.writeFileSync(path.join(own, 'credentials.json'), '{}');
    const where = async (options) => JSON.parse(/"credentialsDir":\s*("[^"]*")/.exec((await noacg(['doctor', '--json'], options)).output)[1]);
    assert.equal(await where(), own);
    const { NOACG_CREDENTIALS_DIR: _, ...env } = { ...agentEnv().env, ...noLibrary() };
    assert.notEqual(await where({ env }), own);
    assert.equal((await noacg(['whoami'], { env })).ok, false);
  } finally { keepSignInIn(null); }
});

test('every agent that looks around with Git has the folder looked at first', () => {
  assert.deepEqual(Object.values(AGENTS).filter((one) => !one.usesGit), []);
});

test('a check that could not run is told apart from a fault', async () => {
  const none = await noacg(['validate', root], { env: { ...agentEnv().env, NOACG_URL: 'http://127.0.0.1:9' }, timeout: 1 });
  assert.equal(none.away, 'slow');
  assert.match(wentWrong(none), /^The check took too long\./);
  assert.match(wentWrong({ away: 'browser', output: '' }), /Google Chrome or Microsoft Edge/);
  assert.equal(wentWrong({ output: 'The text is too small\nmore' }), 'The text is too small');
  assert.match(inWords('No NoaCG bridge at https://noacg.studio/bridge - is NOACG_URL right? (net::ERR_INTERNET_DISCONNECTED)'), /^noacg\.studio could not be reached\./);
  assert.match(inWords('This NoaCG speaks bridge v2 and this noacg speaks v1 - update noacg (npm i -g @noacg/cli@latest).'), /needs a newer version of Creator/);
  assert.match(inWords('"clock": fetch failed Done before it: "strap".'), /^"clock": noacg\.studio could not be reached Done before it/);
  assert.equal(inWords('Not saved: it is in the trash.'), 'Not saved: it is in the trash.');
});

test('what a folder would start with an agent is named, up to the top of its repository', () => {
  const top = path.join(fs.realpathSync.native(root), 'repository');
  const inner = path.join(top, 'shows', 'evening');
  fs.mkdirSync(inner, { recursive: true });
  put(root, '.agents', 'hooks.json');
  put(inner, '.agents', 'skills', 'a', 'SKILL.md');
  assert.equal(brought(inner), null);
  const above = put(top, '.agents', 'mcp_config.json');
  assert.equal(brought(inner), null);
  fs.mkdirSync(path.join(top, '.git'));
  const first = brought(inner);
  assert.deepEqual(first.files, [above]);
  const plugin = put(inner, '.agents', 'plugins', 'x', 'run.sh');
  const second = brought(inner);
  assert.deepEqual(second.files, [plugin, above]);
  assert.notEqual(first.mark, second.mark);
  assert.equal(brought(inner).mark, second.mark);
  fs.writeFileSync(plugin, 'other');
  assert.notEqual(brought(inner).mark, second.mark);
});

test('what a folder brings for OpenCode is named up to the top of the disk, whatever it is', () => {
  const top = path.join(fs.realpathSync.native(root), 'for-opencode');
  const inner = path.join(top, 'shows', 'evening');
  fs.mkdirSync(inner, { recursive: true });
  put(inner, '.agents', 'plugins', 'x', 'run.sh');
  assert.equal(brought(inner, 'opencode'), null);
  const files = [put(inner, '.opencode', 'plugin', 'a.js'), put(inner, '.opencode', 'agent', 'b.md'), put(inner, 'opencode.json'), put(top, 'opencode.jsonc')];
  const first = brought(inner, 'opencode');
  assert.deepEqual(first.files.toSorted(), files.toSorted());
  fs.writeFileSync(files[3], '{ }');
  assert.notEqual(brought(inner, 'opencode').mark, first.mark);
  // What OpenCode installs there is more than anybody reads, and hides nothing.
  const some = (count, folder) => { for (let i = 0; i < count; i += 1) put(inner, '.opencode', folder, `${i}.js`); };
  some(2100, 'node_modules');
  const many = brought(inner, 'opencode');
  assert.ok(many.files.includes(files[0]));
  assert.equal(brought(inner, 'opencode').mark, many.mark);
  fs.writeFileSync(files[0], 'other');
  const next = brought(inner, 'opencode').mark;
  assert.notEqual(next, many.mark);
  fs.writeFileSync(path.join(inner, '.opencode', 'node_modules', '7.js'), 'longer');
  assert.notEqual(brought(inner, 'opencode').mark, next);
  some(2100, 'a');
  assert.notEqual(brought(inner, 'opencode').mark, brought(inner, 'opencode').mark);
  assert.equal(insideProject(inner, 'opencode.json'), false);
  assert.equal(insideProject(inner, 'OpenCode.jsonc. '), false);
  assert.equal(insideProject(inner, 'opencode.html'), true);
});

test('links that lead out of the project are named, those in it are not, and a yes counts for these links alone', () => {
  const top = fs.realpathSync.native(fs.mkdtempSync(path.join(root, 'links-')));
  const away = path.join(top, 'away');
  const project = path.join(top, 'show');
  put(away, 'a.txt');
  put(project, 'strap', 'index.html');
  put(project, 'deep', 'in', 'b.txt');
  const link = (to, ...at) => { const from = path.join(project, ...at); fs.mkdirSync(path.dirname(from), { recursive: true }); fs.symlinkSync(to, from, fs.statSync(path.resolve(path.dirname(from), to), { throwIfNoEntry: false })?.isDirectory() ? 'junction' : 'file'); };
  const names = (of = project) => linksOut(of)?.files.map((one) => one.split(' → ')[0].replaceAll('\\', '/')).sort() ?? null;
  const without = (...at) => fs.rmSync(path.join(project, ...at));
  assert.equal(names(), null);
  // One that stays in the project, by both ways to write it, and one that leads to nothing yet.
  link(path.join('..', 'strap', 'index.html'), 'deep', 'same.html');
  link(path.join(project, 'strap'), 'whole');
  link('not-there-yet.txt', 'later.txt');
  assert.equal(names(), null);
  // The project itself is reached by a link.
  fs.symlinkSync(project, path.join(top, 'other way'), 'junction');
  assert.equal(names(path.join(top, 'other way')), null);
  link(path.join('..', 'away', 'a.txt'), 'file.txt');
  const first = linksOut(project);
  assert.equal(first.files[0], `file.txt → ${path.join('..', 'away', 'a.txt')}`);
  // On Windows no other link is followed then, so each of them is named after it.
  assert.deepEqual(names(), ['file.txt', ...process.platform === 'win32' ? ['deep/same.html', 'later.txt', 'whole'] : []].sort());
  assert.equal(linksOut(project).mark, first.mark);
  without('file.txt');
  link(path.join('..', 'away', 'b.txt'), 'file.txt');
  assert.notEqual(linksOut(project).mark, first.mark);
  without('file.txt');
  link(away, '.hidden', 'folder');
  link(away, '.git', 'x');
  link(path.join(top, 'nowhere'), 'gone');
  assert.deepEqual(names(), ['.git/x', '.hidden/folder', 'gone']);
  for (const one of ['.hidden', '.git', 'gone']) fs.rmSync(path.join(project, one), { recursive: true });
  // It goes in, and out again behind another link.
  link(path.join(project), 'deep', 'in', 'top');
  assert.equal(names(), null);
  link('deep/in/top/../away/a.txt', 'around');
  assert.ok(names().includes('around'));
  without('around');
  // A loop leads nowhere, and a name can be in any letters.
  link('b', 'a'); link('a', 'b');
  assert.equal(names(), null);
  link(path.join('..', 'away'), 'Jyväskylä →');
  assert.match(linksOut(project).files[0], /^Jyväskylä → → /);
  without('Jyväskylä →');
  for (let i = 0; i < 9; i += 1) link(path.join('..', 'away'), `n${i}`);
  assert.equal(linksOut(project).files.filter((one) => /^n\d/.test(one)).length, 9);
  for (let i = 0; i < 9; i += 1) without(`n${i}`);
  // Not everything was looked at: that is said, and asked once.
  const some = linksOut(project, 3);
  assert.deepEqual([some.files.at(-1), linksOut(project, 3).mark], ['This folder holds more than Creator looked through', some.mark]);
  // Nobody can write into the line of a question, or make it long.
  link(path.join('..', 'away', `\u202e${'x'.repeat(200)}`), 'long');
  assert.ok(linksOut(project).files.every((one) => one.length < 220 && !one.includes('\u202e')));
  without('long');
  // Skills are found above the project too, where only these folders are looked at.
  fs.mkdirSync(path.join(top, '.claude', 'skills'), { recursive: true });
  fs.mkdirSync(path.join(top, '.claude', 'skills', 'own'));
  fs.symlinkSync(path.join(top, '.claude', 'skills', 'own'), path.join(top, '.claude', 'skills', 'same'), 'junction');
  fs.symlinkSync(root, path.join(top, 'beside'), 'junction');
  assert.equal(names(), null);
  fs.symlinkSync(root, path.join(top, '.claude', 'skills', 'far'), 'junction');
  assert.ok(names().includes('../.claude/skills/far'));
  // What lies beside the skills does not count, and nothing in the person's own folder, also where a link leads to that one.
  const home = mock.method(os, 'homedir', () => path.join(root, 'home by a link'));
  fs.symlinkSync(top, path.join(root, 'home by a link'), 'junction');
  assert.equal(names(), null);
  home.mock.restore();
  fs.renameSync(path.join(top, '.claude', 'skills', 'far'), path.join(top, '.claude', 'far'));
  assert.equal(names(), null);
  // What a link there leads to is not looked at itself, so every one that leaves the skills counts.
  for (const at of ['.claude/skills/near', '.claude/skills', '.claude']) {
    fs.rmSync(path.join(top, at), { recursive: true, force: true });
    fs.symlinkSync(away, path.join(top, at), 'junction');
    assert.deepEqual(names().filter((one) => one.startsWith('..')), [`../${at}`]);
  }
  fs.rmSync(path.join(top, '.claude'), { recursive: true });
  fs.rmSync(path.join(top, 'beside'));
  // An agent takes the whole repository for its folder, and a link in the rest of it may lead anywhere in it.
  fs.symlinkSync(project, path.join(top, 'to the show'), 'junction');
  fs.mkdirSync(path.join(top, '.git'));
  assert.equal(names(), null);
  fs.symlinkSync(root, path.join(top, 'far'), 'junction');
  assert.ok(names().includes('../far'));
});

test('a folder that does not tell what it holds is named', { skip: (process.platform === 'win32' || process.getuid() === 0) && 'this person can open every folder' }, () => {
  const project = fs.realpathSync.native(fs.mkdtempSync(path.join(root, 'shut-')));
  put(project, 'shut', 'a.txt');
  fs.chmodSync(path.join(project, 'shut'), 0o111);
  try { assert.deepEqual(linksOut(project).files, ['shut → ?']); } finally { fs.chmodSync(path.join(project, 'shut'), 0o755); }
});

test('a link to another computer is known by its text, and none is followed then', { skip: process.platform !== 'win32' && 'only on Windows' }, () => {
  const project = fs.realpathSync.native(fs.mkdtempSync(path.join(root, 'share-')));
  put(project, 'strap', 'index.html');
  fs.symlinkSync('\\\\192.0.2.1\\share\\x', path.join(project, 'far'), 'dir');
  fs.symlinkSync(path.join(project, 'strap'), path.join(project, 'near'), 'junction');
  const began = Date.now();
  assert.deepEqual(linksOut(project).files.map((one) => one.split(' → ')[0]), ['far', 'near']);
  fs.symlinkSync('\\\\192.0.2.1\\share\\git', path.join(project, '.git'), 'dir');
  assert.ok(linksOut(project).files.some((one) => one.startsWith('.git → ')));
  assert.ok(Date.now() - began < 2000);
});

test('two slashes lead to another computer, except in the long way to write a drive', () => {
  for (const one of ['\\??\\UNC\\server\\share', '\\\\server\\share', '//server/share', '\\/server/share', '\\\\?\\UNC\\server\\share', '\\\\.\\pipe\\x']) assert.equal(leadsToAnother(one, 'win32'), true, one);
  for (const one of ['\\\\?\\C:\\shows', 'C:\\shows', '..\\x', '\\x']) assert.equal(leadsToAnother(one, 'win32'), false, one);
  assert.equal(leadsToAnother('//server/share', 'linux'), false);
});

test('the second version of OpenCode is started in its own way, and asks again what it was once allowed for always', async () => {
  const agent = AGENTS.opencode;
  assert.deepEqual(['1.19.6', '1.99.0', null].map((version) => ofVersion(agent, version)), [agent, agent, agent]);
  const two = ofVersion(agent, '2.7.0');
  const settings = (one) => JSON.parse(launch(one, '/bin/opencode', root).env.OPENCODE_CONFIG_CONTENT);
  assert.deepEqual([launch(agent, '/bin/opencode', root).args, launch(two, '/bin/opencode', root).args], [['acp', '--hostname=127.0.0.1', '--port=0', '--no-mdns'], ['acp']]);
  assert.deepEqual([settings(agent).policies, settings(two).policies], [undefined, ['experimental.permission.save', 'plugin.use'].map((action) => ({ action, resource: '*', effect: 'deny' }))]);
  assert.deepEqual([two.id, two.installsParts, typeof agent.installsParts], ['opencode', null, 'function']);
  assert.equal(ofVersion(AGENTS.codex, '2.7.0'), AGENTS.codex);
  // The older one is asked in another way whether a provider is connected, and answers in other words.
  const says = (text, since) => readSignedIn({ signedIn: { ...agent.signedIn, args: ['-e', `console.log(${JSON.stringify(text)})`], before: ['-e', 'console.log("2 credentials")'], since } }, process.execPath);
  assert.deepEqual(await Promise.all([says('OpenRouter  API key                     stored', '1.0.0'), says('No authenticated integrations', '1.0.0'), says('', '999.0.0')]), [true, null, true]);
});

test('OpenCode gets an agent that asks, new for each start, and nothing that could change it', () => {
  const agent = AGENTS.opencode;
  const [one, two] = [launch(agent, '/bin/opencode', root), launch(agent, '/bin/opencode', root)];
  assert.notEqual(one.mode, two.mode);
  assert.notEqual(one.env.OPENCODE_SERVER_PASSWORD, two.env.OPENCODE_SERVER_PASSWORD);
  const { agent: agents, default_agent: first } = JSON.parse(one.env.OPENCODE_CONFIG_CONTENT);
  assert.equal(first, one.mode);
  const { permission } = agents[one.mode];
  // The last rule that fits counts, so the one for everything comes first.
  assert.deepEqual(Object.entries(permission)[0], ['*', 'deny']);
  for (const name of ['edit', 'webfetch', 'external_directory', 'noacg_noacg']) assert.equal(permission[name], 'ask');
  for (const name of ['bash', 'task']) assert.equal(permission[name], undefined);
  assert.ok(one.args.includes('--hostname=127.0.0.1'));
  const keys = { OPENCODE_CONFIG: 'a', OPENCODE_PERMISSION: 'a', AWS_PROFILE: 'a', GOOGLE_CLOUD_PROJECT: 'a', GITHUB_TOKEN: 'a', MISTRAL_API_KEY: 'a', CLARIFAI_PAT: 'a', SNOWFLAKE_ACCOUNT: 'a', DATABRICKS_HOST: 'a', NEON_AI_GATEWAY_BASE_URL: 'a', PRIVATEMODE_ENDPOINT: 'a', OTEL_X: 'a', API_KEY: 'a' };
  const { env, removed } = agentEnv({ ...keys, PATH: '/p', KEYBOARD: 'fi' }, null, agent);
  assert.deepEqual([env.PATH, env.KEYBOARD, Object.keys(keys).filter((name) => env[name])], ['/p', 'fi', []]);
  assert.ok(removed.includes('GITHUB_TOKEN'));
  // The other agents keep theirs.
  assert.equal(agentEnv(keys, null, AGENTS.codex).env.GITHUB_TOKEN, 'a');
});

test('a place where the system lets nobody look is asked about, and the question still comes', (t) => {
  t.mock.method(fs, 'lstatSync', () => { throw Object.assign(new Error('closed'), { code: 'EACCES' }); });
  const closed = path.join(project, 'closed', 'new.css');
  const edits = { kind: 'edit', rawInput: { file_path: closed } };
  const tool = { noacgTool: 'mcp.noacg.noacg', kind: 'other', title: 'mcp.noacg.noacg', rawInput: { command: 'validate', path: closed, file: closed } };
  for (const call of [edits, { ...edits, kind: 'read' }, AGENTS.opencode.noacgTool && { ...tool, noacgTool: AGENTS.opencode.noacgTool, title: 'noacg_noacg' }]) {
    const about = decide(call, project, elsewhere, () => ({ names: [], elsewhere: { theirs: { format: 'spx' } } }));
    assert.equal(about.allow, false);
    assert.match(explain('Codex', about, call, project).text, /outside this project/);
  }
  assert.ok(placeOf(project, closed));
});

test('of OpenCode only our own tool counts as ours, and it says where it goes', () => {
  const project = fs.mkdtempSync(path.join(root, 'opencode-'));
  const call = (title, rawInput, more = {}) => ({ noacgTool: AGENTS.opencode.noacgTool, kind: 'other', title, rawInput, ...more });
  assert.equal(decide(call('noacg_noacg', { command: 'types' }), project).allow, true);
  assert.equal(decide(call('noacg_noacg', { command: 'pack' }), project).allow, false);
  assert.equal(decide(call('noacg_noacg', {}), project).allow, false);
  for (const title of ['NoaCG_noacg', 'mcp_noacg_noacg', 'noacg_noacg_noacg']) assert.equal(decide(call(title, { command: 'types' }), project).allow, false, title);
  assert.equal(decide(call('noacg_noacg', { command: 'types' }, { kind: 'search' }), project).allow, false);
  const away = call('/other', { filepath: '/other/a.txt', parentDir: '/other' }, { locations: [{ path: '/other/a.txt' }] });
  assert.equal(decide(away, project).allow, false);
  assert.match(explain('OpenCode', decide(away, project), away).text, /go to a folder outside this project/);
  assert.equal(decide(away, project, null, undefined, path.resolve(project, '/other/a.txt')).allow, true);
  const env = { kind: 'read', title: 'read', rawInput: { filePath: 'prod.env' }, locations: [{ path: path.join(project, 'prod.env') }] };
  assert.match(explain('OpenCode', decide(env, project), env).text, /can hold keys/);
  // A question about a file says truly where it is. The name that the agent writes stays in the details.
  const write = (...files) => { const one = { kind: 'edit', title: 'write', rawInput: { filepath: files[0], diff: '' }, locations: files.map((at) => ({ path: at })) }; const { text, places } = explain('OpenCode', decide(one, project), one, project); return [decide(one, project).allow, text, places]; };
  const own = path.join(project, 'strap', '.npmrc');
  assert.deepEqual(write(own), [false, 'OpenCode wants to change a settings file of this project', ['strap/.npmrc']]);
  assert.deepEqual(write('/other/a.txt', own).slice(0, 2), [false, 'OpenCode wants to change a file outside this project']);
  // Through a link the real place counts, and is the one to read.
  fs.symlinkSync(elsewhere, path.join(project, 'way-out'), 'junction');
  assert.deepEqual(write('way-out/a.css').slice(1), ['OpenCode wants to change a file outside this project', [path.join(fs.realpathSync.native(elsewhere), 'a.css')]]);
  assert.match(write('strap/a.css:x')[1], /a hidden part of a file of this project/);
  const said = (one) => explain('Claude', decide(one, project), one, project).text;
  assert.equal(said({ kind: 'search', rawInput: { pattern: '0..9', path: 'strap' } }), 'Claude wants to search for files, maybe outside this project');
  assert.equal(said({ kind: 'search', rawInput: { pattern: 'KEY=..*', path: 'strap/.env' } }), 'Claude wants to read a file that can hold keys or passwords, and maybe search outside this project');
  assert.equal(said({ kind: 'search', rawInput: { pattern: '../../**', path: '.claude' } }), 'Claude wants to read a settings file of this project, and maybe search outside this project');
  assert.equal(said({ kind: 'search', rawInput: { pattern: '0..9', path: elsewhere } }), 'Claude wants to read a file outside this project');
  // Small models write a place on Windows like this. It is the same place, in the project or not.
  assert.deepEqual(['/C:/a/b.css', '\\c:\\a', '/c/a', '/C:', '//C:/a', 'C:/a'].map((file) => withDrive(file, 'win32')), ['C:/a/b.css', 'c:\\a', '/c/a', '/C:', '//C:/a', 'C:/a']);
  assert.equal(withDrive('/C:/a', 'linux'), '/C:/a');
  if (process.platform === 'win32') {
    const slashed = (file) => `/${file.replaceAll('\\', '/')}`;
    assert.equal(write(slashed(path.join(project, 'strap', 'css', 'template.css')))[0], true);
    assert.deepEqual(write(slashed(own)), [false, 'OpenCode wants to change a settings file of this project', ['strap/.npmrc']]);
    for (const two of ['//', '\\\\']) assert.equal(write(two + path.join(project, 'strap', 'css', 'template.css'))[0], false);
    assert.equal(write(slashed(path.join(project, 'way-out', 'a.css')))[0], false);
    assert.deepEqual(write(slashed(path.join(elsewhere, 'a.css'))).slice(0, 2), [false, 'OpenCode wants to change a file outside this project']);
  }
  assert.deepEqual([write(path.join(project, 'strap', 'fonts', '.gitkeep'))[0], write(path.join(project, 'strap', 'css', 'template.css'))[0]], [true, true]);
});

test('settings of Git that can start a program are named, and those of an ordinary clone are not', () => {
  const top = fs.mkdtempSync(path.join(fs.realpathSync.native(root), 'cloned '));
  const inner = path.join(top, 'evening');
  const graphic = path.join(inner, 'strap');
  fs.mkdirSync(graphic, { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  git(top, 'init', '-q');
  git(top, 'remote', 'add', 'origin', 'https://example.org/x.git');
  git(top, 'config', 'user.name', 'A Person');
  git(top, 'config', 'branch.main.remote', 'origin');
  assert.equal(broughtForGit(inner), null);
  const config = path.join(top, '.git', 'config');
  const plain = fs.readFileSync(config, 'utf8');
  for (const line of ['[core]\n\tfsmonitor = x', '[core] fsmonitor = x', '[filter "a"]\n\tclean = x', '[include]\n\tpath = /x', '[diff]\n\texternal = x', '[core]\n\thooksPath = x']) {
    fs.writeFileSync(config, `${plain}${line}\n`);
    assert.deepEqual(broughtForGit(inner)?.files, [config], line);
  }
  // Git does not stop at an empty one, so neither does this.
  fs.mkdirSync(path.join(inner, '.git'));
  assert.deepEqual(broughtForGit(inner)?.files, [config]);
  fs.rmdirSync(path.join(inner, '.git'));
  fs.writeFileSync(config, plain);
  const hook = path.join(top, '.git', 'hooks', 'post-index-change');
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, 'x');
  assert.deepEqual(broughtForGit(inner).files, [hook]);
  fs.rmSync(hook);
  // One that lies deeper.
  const deep = path.join(inner, 'graphics', 'second');
  fs.mkdirSync(deep, { recursive: true });
  git(deep, 'init', '-q');
  assert.equal(broughtForGit(inner), null);
  git(deep, 'config', 'core.fsmonitor', 'x');
  assert.deepEqual(broughtForGit(inner).files, [path.join(deep, '.git', 'config')]);
  fs.rmSync(path.join(inner, 'graphics'), { recursive: true });
  // A graphic with a repository of its own, whose settings are somewhere else.
  git(graphic, 'init', '-q', '--separate-git-dir', path.join(top, 'elsewhere'));
  assert.equal(broughtForGit(inner), null);
  git(graphic, 'config', 'core.pager', 'x');
  assert.deepEqual(broughtForGit(inner).files, [path.join(top, 'elsewhere', 'config')]);
  fs.rmSync(path.join(graphic, '.git'));
  // One without a work tree, in each form that Git takes.
  const bare = path.join(inner, 'bare');
  git(inner, 'init', '-q', '--bare', bare);
  git(bare, 'config', 'core.pager', 'x');
  assert.deepEqual(broughtForGit(inner).files, [path.join(bare, 'config')]);
  if (process.platform !== 'win32') {
    fs.rmSync(path.join(bare, 'HEAD'));
    fs.symlinkSync('refs/heads/main', path.join(bare, 'HEAD'));
    assert.deepEqual(broughtForGit(inner).files, [path.join(bare, 'config')]);
  }
  // An empty folder in the place of its own, and a part that is a file.
  fs.mkdirSync(path.join(bare, '.git'));
  assert.deepEqual(broughtForGit(inner).files, [path.join(bare, 'config')]);
  fs.rmdirSync(path.join(bare, '.git'));
  fs.rmSync(path.join(bare, 'refs'), { recursive: true });
  fs.writeFileSync(path.join(bare, 'refs'), '');
  assert.deepEqual(broughtForGit(inner).files, [path.join(bare, 'config')]);
  const part = path.join(inner, 'part');
  fs.mkdirSync(part);
  fs.writeFileSync(path.join(part, 'HEAD'), 'ref: refs/heads/main\n');
  fs.renameSync(bare, path.join(top, 'common'));
  assert.equal(broughtForGit(inner), null);
  fs.writeFileSync(path.join(part, 'commondir'), '../../common\n');
  assert.deepEqual(broughtForGit(inner).files.map((file) => path.basename(path.dirname(file))), ['common']);
  // Git stops at a zero byte.
  fs.writeFileSync(path.join(part, 'commondir'), '../../common\0more');
  assert.deepEqual(broughtForGit(inner).files.map((file) => path.basename(path.dirname(file))), ['common']);
  // A name is taken as Git takes it. Windows has no names that end with a space.
  if (process.platform !== 'win32') {
    fs.renameSync(path.join(top, 'common'), path.join(top, 'common '));
    fs.writeFileSync(path.join(part, 'commondir'), '../../common \n');
    assert.deepEqual(broughtForGit(inner).files.map((file) => path.basename(path.dirname(file))), ['common ']);
  }
  fs.rmSync(part, { recursive: true });
  assert.equal(broughtForGit(inner), null);
  // Inside of ".git", where a link or a pointer can lead.
  const hidden = path.join(inner, '.git', 'strap');
  git(inner, 'init', '-q', '--bare', hidden);
  git(hidden, 'config', 'core.pager', 'x');
  assert.deepEqual(broughtForGit(inner).files, [path.join(hidden, 'config')]);
  fs.rmSync(path.join(inner, '.git'), { recursive: true });
  // A branch with a name like that is none.
  const remote = path.join(inner, '.git', 'refs', 'remotes', 'origin');
  fs.mkdirSync(path.join(remote, 'hooks'), { recursive: true });
  for (const name of ['HEAD', 'config', 'hooks/x']) fs.writeFileSync(path.join(remote, name), `${'a1'.repeat(20)}\n`);
  // Nor is what Git writes down of it, nor a folder of code with such names.
  const log = path.join(inner, '.git', 'logs', 'refs', 'remotes', 'origin', 'hooks');
  const code = path.join(inner, 'src');
  for (const folder of [log, path.join(code, 'objects'), path.join(code, 'hooks')]) fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(log, 'x'), `${'0'.repeat(40)} ${'a1'.repeat(20)} A Person <a@example.org> 1 +0000\tfetch\n`);
  fs.writeFileSync(path.join(code, 'hooks', 'useClock.js'), 'x');
  assert.equal(broughtForGit(inner), null);
  fs.rmSync(path.join(inner, '.git'), { recursive: true });
  // A folder whose name is not in UTF-8, as old archives have them.
  if (process.platform === 'linux') {
    const old = Buffer.from(`${inner}/v\xe4ri`, 'latin1');
    for (const name of ['objects', 'refs']) fs.mkdirSync(Buffer.concat([old, Buffer.from(`/.git/${name}`)]), { recursive: true });
    fs.writeFileSync(Buffer.concat([old, Buffer.from('/.git/config')]), '[core]\n\tpager = x\n');
    assert.equal(broughtForGit(inner).files.length, 1);
    fs.rmSync(old, { recursive: true });
  }
  if (process.platform === 'win32') return;
  // A link to a folder beside the project.
  const beside = path.join(top, 'beside');
  git(top, 'init', '-q', beside);
  git(beside, 'config', 'core.pager', 'x');
  fs.mkdirSync(path.join(beside, 'deep'));
  fs.symlinkSync('../beside/deep', path.join(inner, 'link'));
  assert.deepEqual(broughtForGit(inner).files, [path.join(beside, '.git', 'config')]);
  fs.rmSync(path.join(inner, 'link'));
  assert.equal(broughtForGit(inner), null);
  // A pointer that leads in a circle, and a home whose name is not plain.
  fs.symlinkSync('.git', path.join(inner, '.git'));
  assert.deepEqual(broughtForGit(inner).files, [path.join(inner, '.git', 'hooks')]);
  fs.rmSync(path.join(inner, '.git'));
  const home = path.join(top, 'Jyväs');
  git(top, 'init', '-q', home);
  git(home, 'config', 'alias.st', 'status');
  fs.mkdirSync(path.join(home, 'show'));
  assert.equal(broughtForGit(path.join(home, 'show')).files.length, 1);
  mock.method(os, 'homedir', () => home);
  try { assert.equal(broughtForGit(path.join(home, 'show')), null); } finally { mock.restoreAll(); }
  // One that can be gone into and does not say what is in it. Whoever may do everything is told anyway.
  const closed = path.join(inner, 'closed');
  git(inner, 'init', '-q', closed);
  fs.chmodSync(path.join(closed, '.git', 'objects'), 0o311);
  if (process.getuid() === 0) assert.equal(broughtForGit(inner), null);
  else assert.deepEqual(broughtForGit(inner).files, [path.join(closed, '.git', 'objects')]);
  fs.chmodSync(path.join(closed, '.git', 'objects'), 0o755);
  const hooks = path.join(closed, '.git', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  const list = fs.readdirSync;
  mock.method(fs, 'readdirSync', (at, ...rest) => { if (String(at) === hooks) throw Object.assign(new Error('closed'), { code: 'EACCES' }); return list(at, ...rest); });
  try { assert.deepEqual(broughtForGit(inner).files, [hooks]); } finally { mock.restoreAll(); }
});

test('a picture that Codex makes in a shell and opens with its own tool is one of that graphic', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'looks-')));
  for (const name of ['strap', 'clock']) fs.mkdirSync(path.join(root, name));
  const seen = (command, file = path.join(root, 'shots', 'a.png'), cwd = root, assets = []) => {
    const looks = new Looks(root);
    const run = { kind: 'execute', status: 'completed', rawInput: { command, cwd } };
    looks.hear({ raw: run, ...run }, { at: 1, changed: [placeOf(root, 'strap/a.css'), placeOf(root, 'clock/a.css')], made: 1, own: null });
    const open = { kind: 'read', name: 'view_image', status: 'completed', rawInput: { path: file } };
    assert.equal(gotPicture(open), true);
    looks.hear({ raw: open, ...open, picture: true }, { at: 2, changed: [], made: 2, own: null, assets });
    return ['strap', 'clock'].map((name) => looks.at(name, ['strap', 'clock'])).join();
  };
  for (const command of [
    'noacg screenshot strap --out shots/a.png',
    `/bin/bash -lc 'noacg screenshot strap --out shots/a.png'`,
    `/bin/bash -lc 'noacg screenshot '\\''strap'\\'' --out shots/a.png'`,
    '/bin/zsh -lc "noacg validate strap --screenshots shots"',
    String.raw`"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command "noacg screenshot \"strap\" --out shots/a.png"`,
    String.raw`"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command '& noacg.cmd screenshot strap --out "shots/a.png"'`,
    `/bin/bash -lc 'cd strap && noacg screenshot . --out ../shots/a.png'`,
  ]) assert.equal(seen(command), 'after,never', command);
  assert.equal(seen('noacg screenshot . --out ../shots/a.png', undefined, path.join(root, 'strap')), 'after,never');
  // A place that only the shell knows: it looked, and nobody can tell at which one.
  assert.equal(seen(`/bin/bash -lc 'for g in strap clock; do noacg screenshot $g --out $TMP/$g.png; done'`, '/elsewhere/strap.png'), 'unsure,unsure');
  // A logo of the project is no picture of a graphic, and neither is one without the NoaCG tool.
  const logo = path.join(root, 'strap', 'logo.png');
  assert.equal(seen(`/bin/bash -lc 'noacg screenshot $g --out $o'`, logo, root, [logo]), 'never,never');
  assert.equal(seen('ls'), 'never,never');
  fs.rmSync(root, { recursive: true });
});

test('pictures that all have one name are told apart by their folders', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'looks-'));
  const graphics = ['host', 'guest', 'title'];
  for (const name of graphics) fs.mkdirSync(path.join(root, name));
  const looks = new Looks(root);
  const own = path.join(root, '..', 'brain');
  let at = 0;
  const hear = (call, changed = []) => { at += 1; looks.hear({ raw: call, ...call }, { at, changed: changed.map((file) => placeOf(root, file)), made: at, own }); };
  const shoot = (name, step) => hear({ kind: 'execute', name: 'call_mcp_tool', status: 'completed', args: { command: 'screenshot', path: name }, content: [{ type: 'content', content: { type: 'text', text: `[Resource offloaded to file:///C:/brain/a1/steps/${step}/media_0.jpg]` } }] });
  const open = (step) => hear({ kind: 'read', name: 'read_file', status: 'completed', picture: true, rawInput: { Path: `C:\\brain\\a1\\steps\\${step}\\media_0.jpg` } });
  hear({ kind: 'edit', name: 'edit_file' }, ['host/a.css', 'guest/a.css', 'title/a.css']);
  // All are made first, and opened after that.
  shoot('host', 85); shoot('title', 86); shoot('guest', 87);
  open(85); open(87);
  assert.deepEqual(graphics.map((name) => looks.at(name, graphics)), ['after', 'after', 'never']);
  // One that no result told of could be of any of them.
  open(99);
  assert.equal(looks.order.at(-1).shows, null);
  fs.rmSync(root, { recursive: true });
});

test('the line to install an agent is the one of its makers, for Windows and for the others', () => {
  // OpenCode has no such script, and names npm for Windows.
  // Creator gets Claude's program itself.
  const { opencode, 'claude-key': _, ...others } = AGENTS;
  assert.deepEqual(opencode.get, { win32: 'npm install -g opencode-ai', other: 'curl -fsSL https://opencode.ai/install | bash' });
  for (const [id, { get }] of Object.entries(others)) {
    assert.match(get.win32, /irm https:\/\/\S+\/install\.ps1 \| iex/, id);
    assert.match(get.other, /^curl -fsSL https:\/\/\S+\/install\.sh \| (ba)?sh$/, id);
    const [one, two] = [get.win32, get.other].map((line) => new URL(/https:\S+/.exec(line)[0]).host);
    assert.equal(one, two, id);
  }
});

test('Google Chrome or Microsoft Edge is found where it installs itself', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-browser-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  assert.equal(hasBrowser({ LOCALAPPDATA: base, PROGRAMFILES: path.join(base, 'none') }, 'win32'), false);
  assert.equal(hasBrowser({}, 'win32'), false);
  assert.equal(hasBrowser({ NOACG_BROWSER: 'any' }, 'win32'), true);
  const real = fs.existsSync;
  t.mock.method(fs, 'existsSync', (file) => file === 'D:\\Programs\\Microsoft\\Edge\\Application\\msedge.exe' || real(file));
  assert.equal(hasBrowser({ PROGRAMFILES: 'D:\\Programs' }, 'win32'), true);
  assert.equal(hasBrowser({ LOCALAPPDATA: 'E:\\Local' }, 'win32'), false);
});
