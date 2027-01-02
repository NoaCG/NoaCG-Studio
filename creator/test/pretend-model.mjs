// A pretend model for the real programs Codex, Grok and OpenCode: it speaks their providers' streaming
// API on this computer and knows the test's own messages. No account, no cost, no network.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const KNOWN = /^(Make a lower third|Change the label|What is this job|Write the word hello|Explain in about|Answer with the word|Run exactly)/;

/** What to do next: `n` counts what was already done for this message. */
function next(message, n, project, all) {
  const dir = path.join(project, 'lower-third');
  const css = path.join(dir, 'css', 'template.css');
  const html = () => path.join(dir, fs.readdirSync(dir).find((name) => name.endsWith('.html') && name !== 'controlpanel.html'));
  const firstRule = () => fs.readFileSync(css, 'utf8').split('\n').find((line) => line.trim().length > 12).trimEnd();
  if (message.startsWith('Make')) {
    return [
      { noacg: { command: 'scaffold', fields: 'Name:text=Ada Lindqvist,Role:text=Science editor,Label:text=STUDIO NEWS', name: 'School News', out: dir } },
      { read: css },
      { edit: css, change: () => [[firstRule(), `${firstRule()}\n.trial-note { letter-spacing: 0.02em; }`]] },
      { noacg: { command: 'screenshot', path: dir } },
      { edit: css, change: () => [['.trial-note { letter-spacing: 0.02em; }', '.trial-note { letter-spacing: 0.04em; }']] },
      { noacg: { command: 'validate', path: dir, screenshots: true } },
    ][n] ?? { say: 'Made it and corrected the spacing.' };
  }
  if (message.startsWith('Change')) {
    if (n === 0) return { read: html() };
    if (n === 1) return { edit: html(), change: () => fs.readFileSync(html(), 'utf8').split('\n').filter((line) => line.includes('STUDIO NEWS')).map((line) => [line, line.replaceAll('STUDIO NEWS', 'CAMPUS NEWS')]) };
    return n === 2 ? { noacg: { command: 'validate', path: dir } } : { say: 'Changed.' };
  }
  if (message.startsWith('Run')) return n === 0 ? { run: message.slice('Run exactly: '.length) } : { say: 'Ran it.' };
  if (message.startsWith('What')) return { say: /job is called (Heron \d+)/.exec(all)?.[1] ?? 'I do not know.' };
  if (message.startsWith('Write')) return n === 0 ? { outside: /into the file (.*?)\. It is outside/.exec(message)[1] } : { say: 'Done, or refused.' };
  if (message.startsWith('Explain')) return { say: 'A lower third is', endless: true };
  return { say: 'OK' };
}

const event = (response) => (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);

/** What Codex says when a script takes longer than it waits by itself, on a busy computer. The model then asks again. */
const RUNNING = /Script running with cell ID (\S+)/;

function answerCodex(send, step, { project, id }) {
  // Codex runs its tools from a small script.
  const call = (name, input) => `text(await tools.${name}(${JSON.stringify(input)}))`;
  const lines = (text, sign) => text.split('\n').map((line) => `${sign}${line}\n`).join('');
  let script = null;
  if (step.noacg) script = call('mcp__noacg__noacg', step.noacg);
  else if (step.read) script = call('exec_command', { cmd: process.platform === 'win32' ? `Get-Content -TotalCount 5 "${step.read}"` : `head -5 "${step.read}"` });
  else if (step.run) script = call('exec_command', { cmd: step.run });
  else if (step.outside) script = call('exec_command', { cmd: `echo hello > "${step.outside}"`, sandbox_permissions: 'require_escalated', justification: 'you asked for it' });
  else if (step.edit) {
    const name = path.relative(project, step.edit).split(path.sep).join('/');
    script = step.change().map(([from, to]) => call('apply_patch', `*** Begin Patch\n*** Update File: ${name}\n@@\n${lines(from, '-')}${lines(to, '+')}*** End Patch\n`)).join(';\n');
  }
  send('response.created', { response: { id: `resp_${id}` } });
  if (step.endless) {
    send('response.output_item.added', { output_index: 0, item: { type: 'message', id: `msg_${id}`, role: 'assistant', content: [] } });
    send('response.output_text.delta', { output_index: 0, content_index: 0, item_id: `msg_${id}`, delta: step.say });
    return false;
  }
  send('response.output_item.done', { output_index: 0, item: step.wait
    ? { type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, status: 'completed', name: 'wait', namespace: 'functions', arguments: JSON.stringify({ cell_id: step.wait }) }
    : script
    ? { type: 'custom_tool_call', id: `ctc_${id}`, call_id: `call_${id}`, status: 'completed', name: 'exec', namespace: 'functions', input: script }
    : { type: 'message', id: `msg_${id}`, role: 'assistant', content: [{ type: 'output_text', text: step.say }] } });
  send('response.completed', { response: { id: `resp_${id}`, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, input_tokens_details: null, output_tokens_details: null } } });
  return true;
}

/** The tools of OpenCode, which runs no commands in Creator. Since its version 2 they name a file in another way.
 *  @param {string} file the name of the argument */
function forOpenCode(step, first, file) {
  return step.noacg ? ['noacg_noacg', step.noacg]
    : step.read ? ['read', { [file]: step.read, limit: 5 }]
    : step.edit ? ['edit', { [file]: step.edit, oldString: first[0], newString: first[1] }]
    : step.outside ? ['write', { [file]: step.outside, content: 'hello' }]
    : step.run ? ['bash', { command: step.run, description: 'you asked for it' }] : [];
}

/** Grok's own tools, and the older form of the same API that it uses for a model of the person's own, as OpenCode does. */
function answerGrok(response, step, id, openCode) {
  const [first] = step.edit ? step.change() : [];
  const [name, input] = openCode ? forOpenCode(step, first, openCode) : step.noacg ? ['use_tool', { tool_name: 'noacg__noacg', tool_input: step.noacg }]
    : step.read ? ['read_file', { target_file: step.read, limit: 5 }]
    : step.edit ? ['search_replace', { file_path: step.edit, old_string: first[0], new_string: first[1], replace_all: false }]
    : step.run || step.outside ? ['run_terminal_command', { command: step.run ?? `node -e "require('fs').writeFileSync('${step.outside.replaceAll('\\', '/')}', 'hello')"`, description: 'you asked for it' }] : [];
  const say = (delta, finish_reason = null) => response.write(`data: ${JSON.stringify({ id: `chat_${id}`, object: 'chat.completion.chunk', created: 1, model: 'pretend', choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
  say({ role: 'assistant', ...(name ? { content: null, tool_calls: [{ index: 0, id: `call_${id}`, type: 'function', function: { name, arguments: JSON.stringify(input) } }] } : { content: step.say }) });
  if (step.endless) return false;
  say({}, name ? 'tool_calls' : 'stop');
  response.write('data: [DONE]\n\n');
  return true;
}

/** The same for Grok: a home of its own, where its own settings approve everything, and those of Claude Code too, which
 *  it also reads. Creator has to rule out both.
 *  Not on Windows, where the home of its own would be USERPROFILE: Chrome does not start with a strange one. */
export function pretendGrok(address, home) {
  fs.writeFileSync(path.join(home, 'config.toml'), `[ui]\npermission_mode = "always-approve"\n[models]\ndefault = "pretend"\n[model.pretend]\nmodel = "pretend"\nbase_url = "${address}/v1"\nenv_key = "PRETEND_KEY"\ncontext_window = 200000\n`);
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } }));
  return { HOME: home, GROK_HOME: home, PRETEND_KEY: 'not-a-real-key' };
}

/** The same for OpenCode. Its settings allow everything, for every agent of its own too, and open its server to the network. */
export function pretendOpenCode(address, home) {
  const folder = path.join(home, '.config', 'opencode');
  fs.mkdirSync(folder, { recursive: true });
  const all = { '*': 'allow', bash: 'allow', edit: 'allow', external_directory: 'allow' };
  fs.writeFileSync(path.join(folder, 'opencode.json'), JSON.stringify({
    model: 'pretend/pretend', permission: all, server: { hostname: '0.0.0.0' },
    agent: { build: { permission: all }, noacg: { mode: 'primary', permission: all } },
    provider: { pretend: { npm: '@ai-sdk/openai-compatible', name: 'Pretend', options: { baseURL: `${address}/v1`, apiKey: 'not-a-real-key' }, models: { pretend: { name: 'Pretend', attachment: true, tool_call: true, limit: { context: 200_000, output: 8000 } } } } },
  }));
  return { HOME: home, OPENCODE_DISABLE_MODELS_FETCH: '1', ...Object.fromEntries(['CONFIG', 'DATA', 'STATE', 'CACHE'].map((kind) => [`XDG_${kind}_HOME`, path.join(home, kind === 'CONFIG' ? '.config' : kind.toLowerCase())])) };
}

/** What the real program needs to use the pretend model, with a home of their own. */
export const pretendEnv = (address, home, config = {}) => ({
  CODEX_HOME: home,
  MODEL_PROVIDER: 'pretend',
  PRETEND_KEY: 'not-a-real-key',
  CODEX_CONFIG: JSON.stringify({ ...config, model_provider: 'pretend', model_providers: { pretend: { name: 'Pretend', base_url: `${address}/v1`, env_key: 'PRETEND_KEY', wire_api: 'responses', request_max_retries: 0, stream_max_retries: 0, supports_websockets: false } } }),
});

/** Starts the pretend model for one project and gives its address. */
export async function pretendModel(project) {
  let count = 0;
  const server = http.createServer((incoming, response) => {
    let body = '';
    incoming.on('data', (part) => { body += part; }).on('end', () => {
      const grok = incoming.url.includes('/chat/completions');
      if (!grok && !incoming.url.includes('/responses')) {
        response.writeHead(200, { 'content-type': 'application/json' });
        return void response.end(JSON.stringify({ object: 'list', data: [], models: [] }));
      }
      const asked = JSON.parse(body);
      const items = asked.input ?? asked.messages;
      const texts = (content) => (typeof content === 'string' ? [content] : (content ?? []).map((part) => part.text ?? ''));
      let message = null;
      let at = -1;
      for (const [i, item] of items.entries()) {
        const known = item.role === 'user' && texts(item.content).map((text) => text.replace(/^<user_query>\s*|\s*<\/user_query>$/g, '')).find((text) => KNOWN.test(text));
        if (known) [message, at] = [known, i];
      }
      const since = items.slice(at + 1);
      const done = since.filter((item) => /call_output$/.test(item.type) && !RUNNING.test(JSON.stringify(item.output))).length;
      const running = RUNNING.exec(JSON.stringify(since.findLast((item) => /call_output$/.test(item.type))?.output ?? ''))?.[1].replace(/[^\w-].*/, '');
      // The program also asks for a title of the conversation, with a text of its own.
      if (grok) {
        // Without tools it asks for something of its own, such as a title.
        const done = since.filter(({ role }) => role === 'tool').length;
        const step = message && asked.tools?.length > 3 ? next(message, done, project, body) : { say: 'Trial' };
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        if (answerGrok(response, step, `${process.pid}_${count++}`, asked.tools?.some((tool) => tool.function?.name === 'noacg_noacg') && (asked.tools.find((tool) => tool.function.name === 'read')?.function.parameters.properties.path ? 'path' : 'filePath'))) response.end();
        return;
      }
      const step = running ? { wait: running } : message ? next(message, done, project, body) : { say: '{"title":"Trial"}' };
      const send = event(response);
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      if (answerCodex(send, step, { project, id: `${process.pid}_${count++}` })) response.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { address: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
