// The CLI dialogue here is explicitly scripted. The MCP server, package round trip,
// browser, Studio validation and OGraf host all run locally with no provider account.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { serve } from './server.mjs';

const cli = createRequire(new URL('../cli/package.json', import.meta.url));
const client = cli.resolve('@modelcontextprotocol/sdk/client/index.js');
const transport = cli.resolve('@modelcontextprotocol/sdk/client/stdio.js');

async function scriptCli(t, dir) {
  const script = String.raw`
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {Client}=require(${JSON.stringify(client)});
const {StdioClientTransport}=require(${JSON.stringify(transport)});
async function main(){
  const args=process.argv.slice(2);
  if(args.includes('status'))return console.error('Logged in using ChatGPT');
  assert(!process.env.OPENAI_API_KEY && !process.env.CODEX_API_KEY && !process.env.NOACG_AGENT_KEY);
  assert(args.includes('read-only') && args.includes('features.shell_tool=false'));
  const config=args.find(a=>a.startsWith('mcp_servers={noacg='));
  const tools=JSON.parse(config.split(',args=')[1].split(',enabled_tools=')[0]);
  assert(config.includes('check={approval_mode="approve"}'));
  const prompt=fs.readFileSync(0,'utf8');
  assert(prompt.includes('Motion follows the show') && !prompt.includes('noacg save ./opener'));
  assert(prompt.includes('Super Hot') && prompt.includes('Cinematic'));
  const {name}=JSON.parse(fs.readFileSync(tools[2]+'/input.json','utf8')).template||{};
  fs.writeFileSync(process.env.CODEX_HOME+'/session',tools[2]);
  if(prompt.endsWith('wait\n'))return setInterval(()=>{},1000);
  const c=new Client({name:'fixture',version:'1'});
  const server=new StdioClientTransport({command:process.execPath,args:tools,env:{...process.env}});
  await c.connect(server);
  try{
    const call=(name,args={})=>c.callTool({name,arguments:args},undefined,{timeout:120_000});
    const names=(await c.listTools()).tools.map(t=>t.name);
    assert(!names.includes('save') && !names.includes('command'));
    assert((await call('docs',{topic:'match-board'})).content[0].text.includes('@noacg-dashboard'));
    assert((await call('docs',{topic:'../input'})).isError);
    if(!name){
      assert(!(await call('scaffold',{name:'Finals',type:'lower-third'})).isError);
      assert((await call('reference_image')).content[0].type==='image');
    }
    assert((await call('source',{file:'../input.json'})).isError);
    const css=(await call('source',{file:'css'})).content[0].text.split('\n').slice(1).join('\n');
    assert(css.length>80);
    if(!name){
      // Force a real invisible frame and require actionable feedback before repair.
      assert(!(await call('edit',{file:'css',content:css+'\nbody { opacity: 0 !important; }'})).isError);
      const rejected=await call('check');
      assert(!rejected.isError,rejected.content[0].text);
      const report=JSON.parse(rejected.content[0].text);
      assert(!report.ok && (report.failure || report.validation),rejected.content[0].text);
      assert(!fs.existsSync(tools[2]+'/checked.json'));
      assert(!(await call('edit',{file:'css',content:css+'\n/* New visual rule */\n#f0 { letter-spacing: 1px; }'})).isError);
      const result=await call('check');
      assert(!result.isError && JSON.parse(result.content[0].text).ok,result.content[0].text);
      assert(JSON.parse(result.content[0].text).lifecycle.clearAfterStop);
      assert(result.content.filter(i=>i.type==='image').length>=5);
      assert(fs.existsSync(tools[2]+'/checked.json'));
      assert((await call('play',{events:['out']})).content[1].type==='image');
    }else{
      assert(css.includes('New visual rule'));
      if(prompt.endsWith('inspect the show\n')){
        assert((await call('edit',{file:'css',content:'body{}'})).isError);
        const first=await call('check');
        assert.equal(first.content.filter(i=>i.text?.startsWith('Dashboard record ')).length,2);
        assert((await call('edit',{file:'js',content:''})).isError);
        assert((await call('edit',{file:'html',content:''})).isError);
      }
      assert(!(await call('edit',{file:'css',before:'1px; }',content:'3px; }'})).isError);
      assert(!fs.existsSync(tools[2]+'/checked.json'));
      if(prompt.endsWith('inspect the show\n')){
        const second=await call('check');
        assert(JSON.parse(second.content[0].text).ok);
        assert.equal(second.content.filter(i=>i.text?.startsWith('Dashboard record ')).length,2);
      }
      if(prompt.endsWith('recover\n')){
        const result=await call('check');
        assert(!result.isError && JSON.parse(result.content[0].text).ok);
        assert(!(await call('edit',{file:'css',content:'body { opacity:0!important }'})).isError);
        assert(!fs.existsSync(tools[2]+'/checked.json'));
        process.exitCode=1;
        return;
      }
    }
    console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Agent fixture'}}));
    console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:100,output_tokens:20}}));
  }finally{await c.close();}
}
main().catch(e=>{fs.writeFileSync(process.env.CODEX_HOME+'/failure',e.stack);process.exit(1)});
`;
  const env = {
    PATH: dir,
    CODEX_HOME: dir,
    OPENAI_API_KEY: 'sentinel',
    CODEX_API_KEY: 'sentinel',
    NOACG_AGENT_KEY: 'sentinel',
    NOACG_BROWSER: process.env.CHROMIUM || process.env.NOACG_BROWSER,
  };
  for (const [k, v] of Object.entries(env)) {
    const old = process.env[k];
    if (v) process.env[k] = v;
    t.after(() => {
      if (old === undefined) delete process.env[k];
      else process.env[k] = old;
    });
  }
  if (process.platform === 'win32') {
    await writeFile(path.join(dir, 'codex.cmd'), '@exit /b 1');
    const folder = path.join(dir, 'node_modules/@openai/codex/bin');
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, 'codex.js'), script);
  } else await writeFile(path.join(dir, 'codex'), '#!' + process.execPath + '\n' + script, { mode: 0o700 });
}

test(
  'A source agent can revise and inspect an isolated, unsaved graphic via the local Studio bridge',
  { timeout: 140000 },
  async (t) => {
    const { dir, post, input } = await session(t);
    assert.match(
      (await post('author', { ...input, provider: 'codex-api', allowApi: true })).error,
      /ChatGPT/,
    );
    const cancel = new AbortController();
    const waiting = post('author', { ...input, brief: 'wait' }, cancel.signal);
    const start = Date.now();
    async function until(fn) {
      while (!(await fn())) {
        if (Date.now() - start > 10000) assert.fail('Timed out waiting for the local test CLI');
        await delay(50);
      }
    }
    await until(() => stat(path.join(dir, 'session')).catch(() => false));
    const interrupted = await readFile(path.join(dir, 'session'), 'utf8');
    assert.match((await post('author-status')).progress, /Connecting/);
    assert.match((await post('author', input)).error, /already working/);
    cancel.abort();
    await assert.rejects(waiting, { name: 'AbortError' });
    await until(async () => !(await post('author-status')).progress);
    await assert.rejects(stat(interrupted), { code: 'ENOENT' });
    const result = await post('author', {
      ...input,
      reference:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZsAAAAASUVORK5CYII=',
    });
    assert.equal(result.message, 'Agent fixture', result.error);
    assert.equal(result.usage.input_tokens, 100);
    assert.match(result.template.css, /New visual rule/);
    await assert.rejects(stat(await readFile(path.join(dir, 'session'), 'utf8')), { code: 'ENOENT' });
    assert.match((await post('author', { ...input, template: result.template })).error, /No checked draft/);
    const recovery = await post('author', { ...input, template: result.template, brief: 'recover' });
    assert.equal(recovery.recovered, true, recovery.error);
    assert.match(recovery.message, /Recovered.*Codex did not finish/);
    assert.match(recovery.template.css, /letter-spacing: 3px;/);
    assert.doesNotMatch(recovery.template.css, /opacity:0!important/);
    await assert.rejects(stat(await readFile(path.join(dir, 'session'), 'utf8')), { code: 'ENOENT' });
    assert.deepEqual((await post('list')).projects, []);
    assert.equal((await post('author-status')).progress, '');
  },
);

async function session(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'creator-author test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await scriptCli(t, dir);
  const { server, origin } = await serve({ dir: path.join(dir, 'projects') });
  t.after(() => server.close());
  const html = await (await fetch(origin)).text();
  const token = html.match(/creator-token" content="([a-f0-9]{64})"/)[1];
  async function post(route, body = {}, signal) {
    const res = await fetch(origin + '/' + route, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Creator': token },
      body: JSON.stringify(body),
      signal,
    });
    const failure = await readFile(path.join(dir, 'failure'), 'utf8').catch(() => null);
    if (failure) assert.fail(failure);
    return res.json();
  }
  const input = {
    provider: 'codex',
    brief: 'A test strap',
    context: { look: 'Super Hot', motion: 'Cinematic' },
  };

  return { dir, post, input };
}

test(
  'Review renders mapped data before and after repair and restricts edits to CSS',
  { timeout: 140000 },
  async (t) => {
    const { post, input } = await session(t);
    const [{ template }] = JSON.parse(await readFile(new URL('./disc-golf.json', import.meta.url), 'utf8'));
    template.css += '\n/* New visual rule */\n#f0 { letter-spacing: 1px; }';
    const inspect = {
      ...input,
      template,
      brief: 'inspect the show',
      reviewSamples: [{ f0: 'Arthur' }, { f0: 'Anne' }],
    };
    assert.match(
      (await post('author', { ...inspect, reviewSamples: [{ unknown: 'test' }] })).error,
      /mapped text/,
    );
    const repaired = await post('author', inspect);
    assert.deepEqual(
      repaired.template,
      { ...template, css: template.css.replace('1px; }', '3px; }') },
      repaired.error,
    );

    assert.deepEqual((await post('list')).projects, []);
  },
);
