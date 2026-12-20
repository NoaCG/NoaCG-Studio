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
if (args.includes('status') || args.includes('--status')) {
  if (args.includes('auth')) write({loggedIn:true,authMethod:'claude.ai'})
  else if(process.env.CODEX_HOME && fs.existsSync(process.env.CODEX_HOME+'/api-login')) console.error('API key configured - [redacted]')
  else console.error('Logged in using ChatGPT')
  process.exit(0)
}
const message = fs.readFileSync(0,'utf8').trim()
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
