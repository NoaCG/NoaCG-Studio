// Protocol and fault-injection tests only. No account data or model calls.
// A live round trip through the real CLI is a separate acceptance criterion.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { promises as fs } from 'node:fs';
import { discover, runAgent } from './providers.mjs';

const fake = String.raw`
const fs = require('node:fs')
const args = process.argv.slice(2)
const write = event => console.log(JSON.stringify(event))
if (process.env.CLAUDE_CODE_OAUTH_TOKEN || process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) process.exit(54)
if (args.includes('--version')) {
  console.log('CLI '+(process.env.CLAUDE_CONFIG_DIR ? '2.1.330' : process.env.CODEX_HOME ? '0.179.0-alpha.3' : '1.5.31')+' hidden-diagnostic')
  process.exit(0)
}
if (args.includes('auth') && fs.existsSync(process.env.CLAUDE_CONFIG_DIR+'/status.json')) {
  const {code,output}=JSON.parse(fs.readFileSync(process.env.CLAUDE_CONFIG_DIR+'/status.json'))
  console.log(output)
  process.exit(code)
}
if (args.includes('status') || args.includes('--status')) {
  if (args.includes('auth')) write({loggedIn:true,authMethod:'claude.ai'})
  else if(process.env.CODEX_HOME && fs.existsSync(process.env.CODEX_HOME+'/api-login')) console.error('API key configured - [redacted]')
  else console.error('Logged in using ChatGPT')
  process.exit(0)
}
const message = fs.readFileSync(0,'utf8').trim()
const brief=args.includes('--input-format')?JSON.parse(message).message.content:message
if (brief.startsWith('Reply with exactly NOACG_READY') || brief.includes('Current brief:')) {
  const answer=brief.startsWith('Reply with exactly NOACG_READY')?'NOACG_READY':JSON.stringify({
    message:'Here is the draft.',
    changes:brief.endsWith('field exactly as they are.')?
      [{id:JSON.parse(brief.split('\nContext: ').at(-1).split('\nCurrent brief:')[0]).graphics[0].id,values:{f0:'Daniel Smith'}}]:
      [{create:'lower-third',name:'Guest',values:{name:'Alex Johnson',title:'Head Coach'},motion:'Alive'}]
  })
  if(args.includes('--print')) write({result:answer,is_error:false})
  else if(args.includes('--input-format')) write({event:'result',result:{status:'SUCCESS',response:answer}})
  else {write({type:'item.completed',item:{type:'agent_message',text:answer}});write({type:'turn.completed'})}
  process.exit(0)
}
if(message.startsWith('fault ')){
  console.error(message.slice(6)+' secret-diagnostic')
  process.exit(1)
}
if (message === 'wait') setInterval(()=>{},1000)
else if (message === 'bad') {
  console.error('401 invalid API key: ' + process.env.CODEX_API_KEY)
  process.exit(1)
} else if (message === 'large') console.log('a'.repeat(2100000))
else if (message === 'leak') {
  write({type:'item.completed',item:{type:'agent_message',text:process.env.CODEX_API_KEY}})
  write({type:'turn.completed'})
} else if (args.includes('--print')) write({result:'claude',is_error:false})
else if (args.includes('--input-format')) write({event:'result',result:{status:'SUCCESS',response:JSON.parse(message).message.content}})
else {
  const reply=JSON.stringify({
    args, message, cwd:process.cwd(),
    hasKey:!!process.env.CODEX_API_KEY, home:process.env.CODEX_HOME,
    private:!!(process.env.OPENAI_API_KEY || process.env.NOACG_TEST_AGENT_KEY || process.env.ANTHROPIC_API_KEY),
  })
  write({type:'item.completed',item:{type:'agent_message',text:'not the final answer'}})
  write({type:'item.completed',item:{type:'agent_message',text:reply}})
  if (message !== 'incomplete') write({type:'turn.completed',usage:{input_tokens:9,cached_input_tokens:2,output_tokens:8,reasoning_output_tokens:3}})
}
`;

// Use an isolated PATH and profile even on a developer machine with real subscriptions.
async function install(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'creator cli & files-'));
  const keys = {
    PATH: root,
    CODEX_HOME: root,
    CLAUDE_CONFIG_DIR: root,
    CLAUDE_CODE_OAUTH_TOKEN: 'ignored-oauth-sentinel',
    ANTHROPIC_AUTH_TOKEN: 'ignored-auth-sentinel',
    GEMINI_API_KEY: 'ignored-gemini-sentinel',
    GOOGLE_API_KEY: 'ignored-google-sentinel',
    CODEX_API_KEY: 'other-key',
    OPENAI_API_KEY: 'test-api-sentinel',
    ANTHROPIC_API_KEY: 'unrelated',
  };
  const previous = new Map(Object.keys(keys).map((k) => [k, process.env[k]]));
  t.after(async () => {
    for (const [k, v] of previous) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await fs.rm(root, { recursive: true, force: true });
  });
  Object.assign(process.env, keys);
  for (const name of ['codex', 'claude', 'agy']) {
    if (process.platform === 'win32') {
      if (name === 'agy') continue;
      await fs.writeFile(path.join(root, name + '.cmd'), '@exit /b 1');
      const js = path.join(
        root,
        'node_modules',
        name === 'codex' ? '@openai/codex/bin/codex.js' : '@anthropic-ai/claude-code/cli.js',
      );
      await fs.mkdir(path.dirname(js), { recursive: true });
      await fs.writeFile(js, fake);
    } else await fs.writeFile(path.join(root, name), '#!' + process.execPath + '\n' + fake, { mode: 0o700 });
  }
  return root;
}

test('discovery and explicit subscriptions use constrained CLI stdin, never inherit API keys', async (t) => {
  const root = await install(t);
  const clients = await discover();
  assert.equal(clients.find((x) => x.id === 'codex').version, '0.179.0-alpha.3');
  assert.equal(clients.find((x) => x.id === 'codex').status, 'ready');
  assert.equal(clients.find((x) => x.id === 'codex-api').status, 'ready');
  assert.equal(clients.find((x) => x.id === 'claude').status, 'experimental');
  const prompt = 'Change “North & South”\n<logo> $HOME | %USERNAME%';
  const reply = JSON.parse(await runAgent({ id: 'codex', prompt }));
  assert.equal(reply.message, prompt);
  assert(!reply.args.includes(prompt));
  assert.equal(reply.hasKey, false);
  assert.equal(reply.private, false);
  assert.equal(reply.home, root);
  for (const option of [
    'read-only',
    '--ignore-user-config',
    '--skip-git-repo-check',
    '--ephemeral',
    'features.shell_tool=false',
    'features.hooks=false',
  ])
    assert(reply.args.includes(option));
  await assert.rejects(fs.stat(reply.cwd), { code: 'ENOENT' });
  assert.equal(await runAgent({ id: 'claude', prompt }), 'claude');
  if (process.platform !== 'win32') assert.equal(await runAgent({ id: 'agy', prompt }), prompt);
});

test('a saved API login is refused in subscription mode', async (t) => {
  const root = await install(t);
  await fs.writeFile(path.join(root, 'api-login'), '');
  await assert.rejects(runAgent({ id: 'codex', prompt: 'sample' }), /No ChatGPT login/);
});

test('API billing is separate, usage is measurable and missing keys cannot fall back to subscription', async (t) => {
  await install(t);
  let receipt;
  const reply = JSON.parse(
    await runAgent({
      id: 'codex-api',
      prompt: 'sample',
      onUsage: (data) => {
        receipt = data;
      },
    }),
  );
  assert.deepEqual(receipt, {
    input_tokens: 9,
    cached_input_tokens: 2,
    output_tokens: 8,
    reasoning_output_tokens: 3,
  });
  assert.equal(reply.private, false);
  assert.equal(reply.hasKey, true);
  assert.equal(path.resolve(reply.home), path.resolve(reply.cwd));
  assert(!JSON.stringify(reply.args).includes('test-api-sentinel'));
  delete process.env.OPENAI_API_KEY;
  await assert.rejects(runAgent({ id: 'codex-api', prompt: 'sample' }), /No API key/);
});

test('rejects damaged replies, credentials and oversized output, suppresses raw provider diagnostics', async (t) => {
  await install(t);
  const run = (prompt) => runAgent({ id: 'codex-api', prompt });
  await assert.rejects(
    run('bad'),
    (err) => err.message.includes('rejected') && !err.message.includes('test-api-sentinel'),
  );
  await assert.rejects(run('leak'), /unsafe provider output/);
  await assert.rejects(run('incomplete'), /did not complete/);
  await assert.rejects(run('large'), /too large/);
  await assert.rejects(runAgent({ id: 'other', prompt: 'sample' }), /Unsupported/);
  await assert.rejects(run(''), /Provide/);
});

test('cancellation stops a process and missing binaries have actionable setup', async (t) => {
  await install(t);
  await assert.rejects(
    runAgent({ id: 'codex-api', prompt: 'wait', signal: AbortSignal.timeout(200) }),
    /cancelled/,
  );
  process.env.PATH = '';
  assert((await discover()).every((x) => x.status === 'missing' && x.setup.length > 10));
});

test('Windows report auth cases use the sanitized status only, even when the shell has a Claude token', async (t) => {
  const dir = await install(t);
  const fixture = async (code, response) => {
    const output = typeof response === 'string' ? response : JSON.stringify(response);
    await fs.writeFile(path.join(dir, 'status.json'), JSON.stringify({ code, output }));
    const providers = await discover();
    assert.doesNotMatch(JSON.stringify(providers), /sentinel|hidden-diagnostic|secret-diagnostic/);
    const status = providers.find((x) => x.id === 'claude');
    assert.equal(status.installed, true);
    assert.equal(status.version, '2.1.330');
    return status;
  };
  const signedOut = { loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' };
  const oauth = await fixture(1, signedOut);
  assert.match(oauth.detail, /environment token.*claude auth login/);
  assert.equal(oauth.authenticated, false);
  await assert.rejects(runAgent({ id: 'claude', prompt: 'hello' }), /claude auth login/);
  assert.match((await fixture(0, { loggedIn: true, authMethod: 'oauth_token' })).detail, /environment token/);
  assert.match(
    (await fixture(0, { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'bedrock' })).detail,
    /billing source/,
  );
  assert.match((await fixture(0, { loggedIn: true, authMethod: 'api_key' })).detail, /personal Claude/);
  assert.match((await fixture(0, 'secret-diagnostic')).detail, /Unrecognized/);
  assert.match((await fixture(1, 'unknown flag secret-diagnostic')).detail, /Incompatible/);
  const saved = await fixture(0, {
    loggedIn: true,
    authMethod: 'claude.ai',
    apiProvider: 'firstParty',
    subscriptionType: 'max',
  });
  assert.equal(saved.authenticated, true);
  assert.equal(await runAgent({ id: 'claude', prompt: 'hello' }), 'claude');
  delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
  assert.match((await fixture(1, signedOut)).detail, /No saved Claude login/);
});
test('CLI errors expose a safe next step and no vendor output', async (t) => {
  await install(t);
  for (const [raw, expected] of [
    ['Could not find home directory', /normal Windows account/],
    ['EACCES', /access denied/],
    ['unexpected argument', /Update the CLI/],
    ['401', /codex login/],
    ['429', /usage limit/],
    ['503', /temporarily unavailable/],
    ['certificate error', /network/],
  ])
    await assert.rejects(
      runAgent({ id: 'codex', prompt: 'fault ' + raw }),
      (e) => expected.test(e.message) && !e.message.includes('secret-diagnostic'),
    );
});
test(
  'Windows qualification driver exercises each chat adapter and real Creator UI with scripted CLI replies',
  { timeout: 140000 },
  async (t) => {
    const { chromium } = await import('@playwright/test');
    const { qualify } = await import('./qualify.mjs');
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
    t.after(() => browser.close());
    await install(t);
    // Only a native agy.exe is accepted on Windows. Do not resolve a real account during fixture tests.
    for (const id of process.platform === 'win32' ? ['codex', 'claude'] : ['codex', 'claude', 'agy']) {
      const result = await qualify(browser, id);
      assert.equal(result.ok, true, JSON.stringify(result));
    }
  },
);

test(
  'Agent dialog requires a valid reply, resets on recheck and blocks paid probes',
  { timeout: 45000 },
  async (t) => {
    const { chromium, expect } = await import('@playwright/test');
    const { serve } = await import('./server.mjs');
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
    t.after(() => browser.close());
    const dir = await install(t);
    const { server, origin } = await serve({ dir: path.join(dir, 'projects') });
    t.after(() => server.close());
    const p = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    p.setDefaultTimeout(7500);
    const fixture = path.join(dir, 'status.json');
    await fs.writeFile(
      fixture,
      JSON.stringify({ code: 1, output: JSON.stringify({ loggedIn: false, authMethod: 'none' }) }),
    );
    await p.goto(origin);
    await p.getByRole('button', { name: 'Connect agent' }).first().click();
    const provider = (id) => p.locator('[data-provider="' + id + '"]');
    const claude = provider('claude');
    const codex = provider('codex');
    await expect(claude.getByRole('status')).toHaveText('Installed');
    await expect(claude).toContainText('environment token');
    await expect(claude).toContainText('claude auth login');
    await expect(claude.getByRole('button')).toHaveCount(0);
    await expect(provider('codex-api').getByRole('button', { name: 'Test connection' })).toHaveCount(0);
    await expect(codex.getByRole('status')).toHaveText('Signed in');
    await codex.getByRole('button', { name: 'Test connection' }).click();
    await expect(codex.getByRole('status')).toHaveText('Tested this session');
    if (process.env.CREATOR_FIXTURE_SCREENSHOT)
      await p.screenshot({ path: process.env.CREATOR_FIXTURE_SCREENSHOT });
    await fs.unlink(fixture);
    await p.getByRole('button', { name: 'Check again' }).click();
    await expect(claude.getByRole('status')).toHaveText('Signed in');
    await expect(codex.getByRole('status')).toHaveText('Signed in');
    await p.route('**/test-agent', (route) =>
      route.fulfill({ status: 422, json: { error: 'No valid reply.' } }),
    );
    await claude.getByRole('button', { name: 'Test connection' }).click();
    await expect(claude.getByRole('status')).toHaveText('Test failed');
    await expect(claude.getByRole('alert')).toHaveText('No valid reply.');
  },
);

test('Installed but inaccessible CLI does not offer connection or billing', async (t) => {
  const dir = await install(t);
  if (process.platform === 'win32') {
    await fs.unlink(path.join(dir, 'node_modules/@openai/codex/bin/codex.js'));
  } else await fs.chmod(path.join(dir, 'codex'), 0o600);
  const clients = (await discover()).filter((a) => a.id.startsWith('codex'));
  for (const client of clients) {
    assert.equal(client.installed, true);
    assert.equal(client.status, 'unknown');
    assert.match(client.detail, /ermission|inaccessible/);
  }
  await assert.rejects(runAgent({ id: 'codex', prompt: 'hello' }), /ermission|inaccessible/);
});
