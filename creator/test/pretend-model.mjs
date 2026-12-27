// A pretend model for the real Claude Code and Codex programs: it speaks both providers' streaming
// APIs on this computer and knows the test's own messages. No account, no cost, no network.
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

function answerClaude(send, step, { body, request, id }) {
  let tool = null;
  if (step.noacg) tool = ['mcp__noacg__noacg', step.noacg];
  else if (step.read) tool = ['Read', { file_path: step.read }];
  else if (step.run) tool = ['Bash', { command: step.run, description: 'Runs it' }];
  else if (step.outside) tool = ['Write', { file_path: step.outside, content: 'hello' }];
  else if (step.edit) {
    const [from, to] = step.change()[0];
    tool = ['Edit', from.includes('STUDIO NEWS') ? { file_path: step.edit, old_string: 'STUDIO NEWS', new_string: 'CAMPUS NEWS', replace_all: true } : { file_path: step.edit, old_string: from, new_string: to }];
  }
  // Claude Code offers the tools of a server only after a search for them.
  if (step.noacg && !body.includes('"tool_name":"mcp__noacg__noacg"') && !request.tools.some((one) => one.name === tool[0] && !one.defer_loading)) tool = ['ToolSearch', { query: 'select:mcp__noacg__noacg', max_results: 3 }];
  send('message_start', { message: { id: `msg_${id}`, type: 'message', role: 'assistant', model: request.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  send('content_block_start', { index: 0, content_block: tool ? { type: 'tool_use', id: `toolu_${id}`, name: tool[0], input: {} } : { type: 'text', text: '' } });
  send('content_block_delta', { index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(tool[1]) } : { type: 'text_delta', text: step.say } });
  if (step.endless) return false;
  send('content_block_stop', { index: 0 });
  send('message_delta', { delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
  send('message_stop', {});
  return true;
}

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

/** What the real programs need to use the pretend model, with a home of their own. */
export const pretendEnv = (id, address, home, config = {}) => (id === 'claude' ? {
  CLAUDE_CONFIG_DIR: home,
  ANTHROPIC_BASE_URL: address,
  ANTHROPIC_API_KEY: 'not-a-real-key',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  DISABLE_AUTOUPDATER: '1',
} : {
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
      const claude = incoming.url.includes('/v1/messages');
      const counting = incoming.url.includes('count_tokens');
      if (counting || (!claude && !incoming.url.includes('/responses'))) {
        response.writeHead(200, { 'content-type': 'application/json' });
        return void response.end(JSON.stringify(counting ? { input_tokens: 10 } : { object: 'list', data: [], models: [] }));
      }
      const request = JSON.parse(body);
      const items = claude ? request.messages : request.input;
      const texts = (content) => (typeof content === 'string' ? [content] : (content ?? []).map((part) => part.text ?? ''));
      let message = null;
      let at = -1;
      for (const [i, item] of items.entries()) {
        const known = item.role === 'user' && texts(item.content).find((text) => KNOWN.test(text));
        if (known) [message, at] = [known, i];
      }
      const since = items.slice(at + 1);
      const done = claude
        ? since.filter((item) => item.role === 'assistant' && !JSON.stringify(item.content).includes('"ToolSearch"')).length
        : since.filter((item) => /call_output$/.test(item.type) && !RUNNING.test(JSON.stringify(item.output))).length;
      const running = !claude && RUNNING.exec(JSON.stringify(since.findLast((item) => /call_output$/.test(item.type))?.output ?? ''))?.[1].replace(/[^\w-].*/, '');
      // Both programs also ask for a title of the conversation, without tools or with a text of their own.
      const step = running ? { wait: running } : message && (!claude || request.tools?.length) ? next(message, done, project, body) : { say: '{"title":"Trial"}' };
      const send = event(response);
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      if ((claude ? answerClaude : answerCodex)(send, step, { body, request, project, id: `${process.pid}_${count++}` })) response.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { address: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
