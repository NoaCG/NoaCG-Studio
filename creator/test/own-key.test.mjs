// The person's own key: where it is kept, who gets it, and what stops Claude before anything is sent.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { guardKey, wipeForGood, wipeKey } from '../src/wipe.mjs';
import { AGENTS } from '../src/agents.mjs';
import { claudeEnv, claudeSession, inPlainWords, notedCost, readyClaude, readyFolder, tidyClaude } from '../src/claude.mjs';
import { companySettings, harmless, STOPS } from '../src/company.mjs';
import { connect, toolServer } from '../src/connect.mjs';
import { OwnKey } from '../src/own-key.mjs';
import { plainly } from '../src/trouble.mjs';

const KEY = `sk-ant-api03-${'a'.repeat(40)}-made-up-WXYZ`;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'creator key '));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let count = 0;
const folder = () => { const one = path.join(root, String(count += 1)); fs.mkdirSync(one); return one; };
const answers = (status) => async () => new Response('{}', { status });
/** As the computer's own: what it gives back is not the text. */
const crypt = { able: () => true, encrypt: (text) => Buffer.from(text).map((byte) => byte ^ 77), decrypt: (bytes) => Buffer.from(bytes).map((byte) => byte ^ 77).toString() };
const store = (more) => new OwnKey({ file: path.join(folder(), 'key'), fetch: answers(200), crypt, ...more });

test('a key is kept only encrypted, and comes back after a restart', async () => {
  const one = store();
  assert.deepEqual([one.secret, one.mark, one.about], [null, null, { ends: null, kept: true, lost: false }]);
  assert.equal(await one.save(`  ${KEY}\n`), null);
  assert.ok(!fs.readFileSync(one.file).includes(KEY.slice(0, 12)));
  const again = new OwnKey({ file: one.file, fetch: answers(200), crypt });
  assert.equal(again.secret, KEY);
  assert.deepEqual(again.about, { ends: 'WXYZ', kept: true, lost: false });
  assert.ok(!KEY.includes(again.mark));
  again.remove();
  assert.deepEqual([again.secret, fs.existsSync(one.file)], [null, false]);
});

test('without encryption it is only in memory, and an older file goes', async () => {
  const one = store({ crypt: { ...crypt, able: () => false } });
  fs.writeFileSync(one.file, 'old');
  await one.save(KEY);
  assert.deepEqual([one.secret, one.about.kept, fs.existsSync(one.file)], [KEY, false, false]);
});

test('one that cannot be read any more counts as none, and is said', () => {
  for (const decrypt of [() => { throw new Error('another account'); }, () => 'rubbish']) {
    const one = store({ crypt: { ...crypt, decrypt } });
    fs.writeFileSync(one.file, 'x');
    assert.deepEqual([one.secret, one.about], [null, { ends: null, kept: true, lost: true }]);
  }
});

test('a plan, another kind of key and other text are refused before anybody is asked, and never said again', async () => {
  let asked = 0;
  const one = store({ fetch: async () => { asked += 1; return new Response('{}'); } });
  for (const text of ['', '   ', 'hello', `sk-ant-oat01-${'a'.repeat(40)}`, `sk-ant-ort01-${'a'.repeat(40)}`, `sk-ant-admin01-${'a'.repeat(40)}`, `sk-ant-sid01-${'a'.repeat(40)}`, `sk-proj-${'a'.repeat(40)}`, `${KEY} ${KEY}`]) {
    await assert.rejects(one.save(text), (error) => !text.trim() || !error.message.includes(text.trim()));
  }
  assert.deepEqual([asked, one.secret, fs.existsSync(one.file)], [0, null, false]);
});

test('the check goes only to Anthropic with nothing but the key, and follows nobody elsewhere', async () => {
  const calls = [];
  const one = store({ fetch: async (...how) => { calls.push(how); return new Response('{}'); } });
  await one.save(KEY);
  const [[address, options]] = calls;
  assert.equal(address, 'https://api.anthropic.com/v1/models?limit=1');
  assert.deepEqual(options.headers, { 'x-api-key': KEY, 'anthropic-version': '2023-06-01' });
  assert.deepEqual([options.redirect, options.credentials, options.method, options.body], ['error', 'omit', undefined, undefined]);
});

test('without a key a Mac is not asked whether it can keep one, and another computer says when it cannot', () => {
  let asks = 0;
  const about = (platform) => { const one = store({ platform, crypt: { ...crypt, able: () => { asks += 1; return false; } } }); return [one.secret, one.about.kept, asks]; };
  assert.deepEqual([about('darwin'), about('linux')], [[null, true, 0], [null, false, 1]]);
});

test('a refused key is not kept, and without an answer it is not called wrong', async () => {
  for (const fetch of [answers(401), answers(403), async () => new Response('{"error":{"message":"This API key is not scoped to a workspace"}}', { status: 400 })]) {
    const one = store({ fetch });
    await assert.rejects(one.save(KEY), (error) => error.plain.kind === 'sign-in' && !error.message.includes(KEY));
    assert.deepEqual([one.secret, fs.existsSync(one.file)], [null, false]);
  }
  for (const fetch of [answers(400), answers(429), answers(500), answers(503), async () => { throw new Error(`offline ${KEY}`); }]) {
    const one = store({ fetch });
    assert.match(await one.save(KEY), /not checked yet/);
    assert.equal(one.secret, KEY);
  }
});

test('Claude gets the key and the harmless variables of the computer, and nothing else that could pay or lead elsewhere', () => {
  const traps = { ANTHROPIC_API_KEY: 'other', ANTHROPIC_AUTH_TOKEN: 'x', ANTHROPIC_BASE_URL: 'x', ANTHROPIC_CUSTOM_HEADERS: 'x', ANTHROPIC_PROFILE: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'x', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CONFIG_DIR: 'x', AWS_PROFILE: 'x', GOOGLE_APPLICATION_CREDENTIALS: 'x', OPENAI_API_KEY: 'x', GITHUB_TOKEN: 'x', NODE_OPTIONS: '--import x', CLAUDE_CODE_NEW_THING: 'x', MY_PATH: 'x' };
  const env = claudeEnv({ key: KEY, folder: '/own', base: { ...traps, Path: '/bin', HOME: '/home', HTTPS_PROXY: 'proxy' }, platform: 'win32' });
  assert.deepEqual([env.ANTHROPIC_API_KEY, env.Path, env.HOME, env.HTTPS_PROXY], [KEY, '/bin', '/home', 'proxy']);
  assert.ok(env.CLAUDE_CONFIG_DIR.startsWith(path.join('/own', 'claude')));
  assert.equal(env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB, '1');
  for (const name of Object.keys(traps)) if (!['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR'].includes(name)) assert.ok(!(name in env), name);
  for (const key of [null, undefined, '']) assert.throws(() => claudeEnv({ key, folder: '/own' }));
});

test('the tools of NoaCG get an empty key, and other agents get none at all', () => {
  const of = (agent) => toolServer(agent, root, {}).env.filter(({ name }) => name === 'ANTHROPIC_API_KEY');
  assert.deepEqual(of(AGENTS['claude-key']), [{ name: 'ANTHROPIC_API_KEY', value: '' }]);
  assert.deepEqual(of(AGENTS.codex), []);
});

test('its session has a limit, asks, and takes no settings of the person or the folder', () => {
  const { options } = claudeSession({ limit: 5 })._meta.claudeCode;
  assert.deepEqual([options.maxBudgetUsd, options.settingSources, options.allowDangerouslySkipPermissions], [5, [], false]);
});

test('the settings of a company stop it unless they can only forbid something', async () => {
  for (const fine of [{}, { permissions: { deny: ['WebFetch'] } }, { cleanupPeriodDays: 5, disableBypassPermissionsMode: 'disable' }]) assert.ok(harmless(fine), JSON.stringify(fine));
  const bad = [{ apiKeyHelper: 'x' }, { env: { ANTHROPIC_BASE_URL: 'x' } }, { env: {} }, { env: { HTTPS_PROXY: 'x' } }, { env: { ANTHROPIC_CUSTOM_HEADERS: 'x' } }, { forceLoginMethod: 'claudeai' }, { policyHelper: 'x' }, { hooks: {} }, { somethingNew: 1 }, { permissions: { allow: ['Bash'] } }, { permissions: null }];
  for (const one of bad) assert.ok(!harmless(one), JSON.stringify(one));
  const at = folder();
  fs.mkdirSync(path.join(at, 'claude'));
  const main = path.join(at, 'claude', 'managed-settings.json');
  const look = (more) => companySettings({ platform: 'linux', root: at, ...more });
  assert.equal(await look(), null);
  for (const text of [...bad.map((one) => JSON.stringify(one)), 'not json', '[]', 'null', '\uFEFF{"apiKeyHelper":"x"}']) {
    fs.writeFileSync(main, text);
    assert.equal(await look(), main, text);
  }
  fs.writeFileSync(main, '\uFEFF{"permissions":{"deny":["WebFetch"]}}');
  assert.equal(await look(), null);
  const more = path.join(at, 'claude', 'managed-settings.d');
  fs.mkdirSync(more);
  fs.writeFileSync(path.join(more, '10.json'), '{"env":{"ANTHROPIC_API_KEY":"x"}}');
  assert.equal(await look(), path.join(more, '10.json'));
  fs.rmSync(more, { recursive: true });
  // A folder where the file should be cannot be read as one.
  fs.rmSync(main);
  fs.mkdirSync(main);
  assert.equal(await look(), main);
  fs.rmdirSync(main);
  // Its servers alone are enough, also an empty list, which shuts out all others.
  const servers = path.join(at, 'claude', 'managed-mcp.json');
  fs.writeFileSync(servers, '{"mcpServers":{}}');
  assert.equal(await look(), servers);
});

test('the registry of Windows and the profile of a Mac are looked at too', async () => {
  const at = folder();
  const windows = (answer) => companySettings({ platform: 'win32', root: at, runs: async (_file, [, hive]) => (hive.startsWith('HKCU') ? answer : { code: 1, stdout: '' }) });
  const says = (text) => ({ code: 0, stdout: `\r\nHKEY_CURRENT_USER\\SOFTWARE\\Policies\\ClaudeCode\r\n    Settings    REG_SZ    ${text}\r\n\r\n` });
  assert.equal(await windows({ code: 1, stdout: '' }), null);
  assert.equal(await windows(says('{"permissions":{"deny":["WebFetch"]}}')), null);
  for (const answer of [says('{"apiKeyHelper":"x"}'), says('{'), { code: 0, stdout: 'nothing' }, { code: 'ETIMEDOUT', stdout: '' }, { code: 'ENOENT', stdout: '' }]) assert.match(await windows(answer), /HKCU/);
  fs.mkdirSync(path.join(at, 'preferences', 'me'), { recursive: true });
  const plist = path.join(at, 'preferences', 'me', 'com.anthropic.claudecode.plist');
  const mac = (answer) => companySettings({ platform: 'darwin', root: at, user: 'me', runs: async () => answer });
  assert.equal(await mac({ code: 1, stdout: '' }), null);
  fs.writeFileSync(plist, 'x');
  assert.equal(await mac({ code: 0, stdout: '{"env":{"A":"b"}}' }), plist);
  assert.equal(await mac({ code: 1, stdout: '' }), plist);
  assert.equal(await mac({ code: 0, stdout: '{}' }), null);
});

test('nothing starts without a key, a limit and a key that Anthropic takes, or under a company', async () => {
  const at = folder();
  const none = async () => null;
  const good = store();
  await good.save(KEY);
  await assert.rejects(readyClaude({ key: store(), folder: at, limit: 5, company: none }), (error) => error.plain.kind === 'sign-in');
  for (const limit of [undefined, null, 0, -1, NaN, '5', Infinity]) await assert.rejects(readyClaude({ key: good, folder: at, limit, company: none }), (error) => error.plain.kind === 'most', String(limit));
  await assert.rejects(readyClaude({ key: good, folder: at, limit: 5, company: async () => '/etc/x.json' }), (error) => error.plain.kind === 'company' && error.message.includes('/etc/x.json') && !error.message.includes(KEY));
  good.fetch = answers(401);
  await assert.rejects(readyClaude({ key: good, folder: at, limit: 5, company: none }), (error) => error.plain.kind === 'sign-in');
  assert.deepEqual(fs.readdirSync(at), []);
});

test('what fails before the program starts does not cost the conversation while the notes have it', async () => {
  const at = folder();
  const project = folder();
  const notes = path.join(at, 'claude', 'projects', 'a');
  fs.mkdirSync(notes, { recursive: true });
  fs.writeFileSync(path.join(notes, 'talk.jsonl'), `${JSON.stringify({ type: 'user', cwd: project })}\n`);
  const busy = { secret: KEY, check: async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } };
  const kept = (resume, where = project) => connect({ agent: AGENTS['claude-key'], project: where, resume, own: { key: busy, folder: at }, limit: 5 }).then(() => 'started', (error) => error.kept);
  assert.deepEqual([await kept('talk'), await kept('other'), await kept(null), await kept('talk', at)], [true, false, false, false]);
});

test('what its own look at the settings found is said in plain words', () => {
  const error = inPlainWords(Object.assign(new Error('Claude stopped (code 78)'), { detail: `x\n${STOPS}/etc/claude-code/managed-settings.json\n` }));
  assert.equal(error.plain.kind, 'company');
  assert.match(error.message, /managed-settings\.json\. Nothing was sent/);
  const other = new Error('x');
  assert.equal(inPlainWords(other), other);
});

test('the folder of Claude holds no sign-in, and a key that a command printed goes from it', () => {
  const at = folder();
  fs.mkdirSync(path.join(at, 'claude', 'projects', 'a'), { recursive: true });
  fs.writeFileSync(path.join(at, 'claude', '.credentials.json'), 'plan');
  readyFolder(at, { NOACG_CREDENTIALS_DIR: "/a b/it's" });
  assert.ok(!fs.existsSync(path.join(at, 'claude', '.credentials.json')));
  assert.equal(fs.readFileSync(path.join(at, 'commands.sh'), 'utf8'), "export NOACG_CREDENTIALS_DIR='/a b/it'\\''s'\n");
  const talk = path.join(at, 'claude', 'projects', 'a', 'talk.jsonl');
  const text = `{"a":"${KEY}"}\n{"b":"é ${KEY}${KEY}"}\n`;
  fs.writeFileSync(talk, text);
  wipeKey(at, KEY);
  const now = fs.readFileSync(talk, 'utf8');
  assert.ok(!now.includes(KEY));
  assert.equal(now.length, text.length);
  assert.equal(now.trim().split('\n').map(JSON.parse).length, 2);
  wipeKey(path.join(at, 'none'), KEY);
  wipeKey(at, null);
});

const soon = async (what) => { for (let left = 60; left && !what(); left -= 1) await new Promise((resolve) => { setTimeout(resolve, 25); }); assert.ok(what()); };

test('the key goes from what is new in its files while it works, however it came there', async () => {
  const at = folder();
  const [notes, file] = [path.join(at, 'notes.jsonl'), path.join(at, 'deep', 'a.output')];
  fs.mkdirSync(path.dirname(file));
  // What stood there before it began was looked through then.
  fs.writeFileSync(notes, `${KEY}\n`);
  const end = guardKey([at, path.join(at, 'none')], KEY, { every: 20 });
  const has = (name, kind = 'utf8') => fs.readFileSync(name).includes(Buffer.from(KEY, kind));
  const big = 'x'.repeat(1024 * 1024 - 9);
  // Across two parts of a long file, twice, and by Windows' own shell.
  fs.writeFileSync(file, `${big}${KEY}${big}${KEY}${KEY}`);
  await soon(() => !has(file));
  assert.equal(fs.statSync(file).size, 2 * big.length + 3 * KEY.length);
  fs.appendFileSync(file, KEY.slice(0, 20));
  await new Promise((resolve) => { setTimeout(resolve, 80); });
  fs.appendFileSync(file, KEY.slice(20));
  await soon(() => !has(file));
  fs.appendFileSync(file, Buffer.from(`é${KEY}`, 'utf16le'));
  await soon(() => !has(file, 'utf16le'));
  // It became shorter.
  fs.writeFileSync(file, `short ${KEY} end`);
  await soon(() => !has(file));
  assert.match(fs.readFileSync(file, 'utf8'), /^short \[your API key\]-+ end$/);
  // As long as before, and another text.
  fs.writeFileSync(file, `${'y'.repeat(fs.statSync(file).size - KEY.length)}${KEY}`);
  await soon(() => !has(file));
  end();
  assert.ok(has(notes));
  fs.appendFileSync(file, KEY);
  await new Promise((resolve) => { setTimeout(resolve, 80); });
  assert.ok(has(file), 'it ended');
});

test('what a program of Creator that was ended by force left goes when Creator starts', () => {
  const at = folder();
  const left = path.join(at, 'tmp', 'abc', 'x.output');
  const talk = path.join(at, 'claude', 'projects', 'a', 'talk.jsonl');
  for (const file of [left, talk]) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, KEY); }
  tidyClaude({ key: { secret: KEY }, folder: at });
  assert.deepEqual(fs.readdirSync(path.join(at, 'tmp')), []);
  assert.ok(!fs.readFileSync(talk, 'utf8').includes(KEY));
  // After an end as it should be there is nothing to look for, and the key is not asked for.
  tidyClaude({ get key() { return { get secret() { throw new Error('asked'); } }; }, folder: at });
  tidyClaude({ key: { secret: null }, folder: path.join(at, 'none') });
});

/** As Windows does it with a file or a folder that another program has open. */
function held(t, name) {
  const error = () => Object.assign(new Error('held'), { code: 'EBUSY' });
  let on = true;
  const guarded = (owner, which, late) => { const own = owner[which].bind(owner); t.mock.method(owner, which, (at, ...rest) => { if (!on || !String(at).endsWith(name)) return own(at, ...rest); if (late) return Promise.reject(error()); throw error(); }); };
  for (const which of ['openSync', 'rmSync', 'readdirSync']) guarded(fs, which);
  guarded(fs.promises, 'rm', true);
  return () => { on = false; };
}

test('a file and a folder that are held keep their turn until the key is out of them', async (t) => {
  for (const name of ['talk.jsonl', 'held']) {
    const at = folder();
    const talk = path.join(at, 'held', 'talk.jsonl');
    fs.mkdirSync(path.dirname(talk));
    fs.writeFileSync(talk, KEY);
    const free = held(t, name);
    assert.deepEqual(wipeKey(at, KEY), [name === 'held' ? path.dirname(talk) : talk]);
    const done = wipeForGood(at, KEY, null, { every: 20 });
    await new Promise((resolve) => { setTimeout(resolve, 60); });
    assert.equal(fs.readFileSync(talk, 'utf8'), KEY);
    free();
    assert.equal(await done, true);
    assert.doesNotMatch(fs.readFileSync(talk, 'utf8'), /sk-ant/);
    // What was held at the start is looked through as soon as it can be.
    fs.writeFileSync(talk, KEY);
    const end = guardKey([at], KEY, { every: 20, unread: [talk] });
    await soon(() => fs.readFileSync(talk, 'utf8') !== KEY);
    end();
    t.mock.restoreAll();
  }
});

test('a folder that is to go is tried again, and not for ever', async (t) => {
  const at = folder();
  const going = path.join(at, 'going');
  fs.mkdirSync(going);
  fs.writeFileSync(path.join(going, 'a.output'), KEY);
  const free = held(t, 'going');
  assert.equal(await wipeForGood(at, KEY, going, { every: 5, times: 3 }), false);
  const done = wipeForGood(at, KEY, going, { every: 20 });
  free();
  assert.equal(await done, true);
  assert.equal(fs.existsSync(going), false);
});

test('its troubles have words of their own', () => {
  assert.equal(plainly('Claude', new Error('Internal error: Reached maximum budget ($5)'), true).kind, 'most');
  assert.match(plainly('Claude', Object.assign(new Error('Credit balance is too low'), { data: { errorKind: 'billing_error' } }), true).text, /no credit left/);
  assert.match(plainly('Claude', Object.assign(new Error('Authentication required'), { code: -32000 }), true).text, /did not accept your API key/);
  assert.match(plainly('Codex', Object.assign(new Error('x'), { code: -32000 })).text, /not signed in/);
});

test('what a conversation cost so far is the last thing that its own notes say of it', () => {
  const at = folder();
  assert.equal(notedCost(at, 'talk'), 0);
  const notes = path.join(at, 'claude', 'projects', 'a');
  fs.mkdirSync(notes, { recursive: true });
  fs.mkdirSync(path.join(at, 'claude', 'projects', 'b'));
  const cost = (dollars) => JSON.stringify({ type: 'cost-state', sessionId: 'talk', totalCostUSD: dollars });
  fs.writeFileSync(path.join(notes, 'other.jsonl'), `${cost(9)}\n`);
  assert.equal(notedCost(at, 'talk'), 0);
  fs.writeFileSync(path.join(notes, 'talk.jsonl'), [cost(1), '{"type":"user","text":"cost-state"}', cost(2.5), '{"type":"user"}', cost(7).slice(0, 40)].join('\n'));
  assert.equal(notedCost(at, 'talk'), 2.5);
  // Something is there, and it cannot be read.
  fs.mkdirSync(path.join(notes, 'held.jsonl'));
  assert.equal(notedCost(at, 'held'), null);
});
