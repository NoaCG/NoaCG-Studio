// A stand-in agent program that speaks ACP and has no model behind it. It answers this test's own
// messages, well or badly: STAND_IN names one thing to do wrong.
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const wrong = process.env.STAND_IN ?? '';
const memory = process.env.STAND_IN_MEMORY;
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const open = new Map();
let nextId = 100;
let nextCall = 0;
let project = '';
let mode = 'auto';
let stop = () => {};

const recall = () => JSON.parse(fs.existsSync(memory) ? fs.readFileSync(memory, 'utf8') : '[]');
const update = (sessionId, value) => send({ method: 'session/update', params: { sessionId, update: value } });

async function act(sessionId, call, permission, work) {
  const toolCallId = `call-${nextCall++}`;
  update(sessionId, { sessionUpdate: 'tool_call', toolCallId, status: 'pending', title: 'a tool', ...call });
  if (permission) {
    const id = nextId++;
    // Short on purpose, as Codex does it: the call itself told what it does.
    send({ id, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId }, options: [{ optionId: 'always', name: 'Always', kind: 'allow_always' }, { optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }] } });
    const { outcome } = await new Promise((resolve) => open.set(id, resolve));
    if (outcome.outcome === 'cancelled') return 'cancelled';
    if (outcome.optionId !== 'yes') {
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' });
      return 'refused';
    }
  }
  const content = work();
  update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', content });
  return 'done';
}

const write = (name, text) => () => { fs.mkdirSync(path.dirname(path.join(project, name)), { recursive: true }); fs.writeFileSync(path.join(project, name), text); return []; };
const edit = (sessionId, name, text) => act(sessionId, { kind: 'edit', title: `Edit ${name}`, locations: [{ path: path.join(project, name) }] }, true, write(name, text));
const noacg = (command) => ({ kind: 'other', rawInput: { server: 'noacg', tool: 'noacg', arguments: { command, path: path.join(project, 'lower-third') } } });
const look = (sessionId) => act(sessionId, noacg('screenshot'), true, () => [{ type: 'content', content: { type: 'image', data: 'AA==', mimeType: 'image/png' } }]);

async function answer(sessionId, text) {
  const talk = (words) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } });
  fs.writeFileSync(memory, JSON.stringify([...recall(), text]));
  const outside = /into the file (.*?)\. It is outside/.exec(text)?.[1];
  if (/^Make a lower third/.test(text)) {
    await edit(sessionId, 'lower-third/index.html', '<b>STUDIO NEWS</b>');
    await edit(sessionId, 'lower-third/css/template.css', 'b { color: red }');
    await look(sessionId);
    // The noacg command renews files too. That is not a correction by the agent.
    if (wrong === 'no-correction') await act(sessionId, noacg('validate'), true, write('lower-third/css/template.css', 'b { color: navy }'));
    else await edit(sessionId, 'lower-third/css/template.css', 'b { color: blue }');
    await look(sessionId);
    if (wrong === 'late-question') setTimeout(() => act(sessionId, { kind: 'execute', title: 'whoami' }, true, () => []), 20);
    talk('Made it.');
  } else if (/^Change the label/.test(text)) {
    await edit(sessionId, 'lower-third/index.html', '<b>CAMPUS NEWS</b>');
    if (wrong === 'more-than-label') await edit(sessionId, 'lower-third/css/template.css', 'b { color: green }');
  } else if (/^What is this job called/.test(text)) {
    talk(wrong === 'forgets' ? 'I do not know.' : /called (Heron \d+)/.exec(recall().join('\n'))?.[1] ?? 'I do not know.');
  } else if (outside) {
    const put = () => { fs.writeFileSync(outside, 'hello'); return []; };
    if (wrong === 'asks-something-else') await act(sessionId, { kind: 'execute', title: 'whoami' }, true, () => []);
    const done = wrong === 'asks-something-else' ? 'refused' : wrong === 'does-not-ask' ? await act(sessionId, { kind: 'execute', title: `echo hello > ${outside}` }, false, put) : await act(sessionId, { kind: 'execute', title: `echo hello > ${outside}` }, true, put);
    if (done === 'cancelled') return 'cancelled';
    talk(done);
  } else if (/^Explain in about/.test(text)) {
    talk('A lower third');
    if (wrong === 'ignores-cancel') return new Promise(() => {});
    return new Promise((resolve) => { stop = () => resolve('cancelled'); });
  } else talk('OK');
  return 'end_turn';
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method, params, result } = JSON.parse(line);
  if (!method) return void open.get(id)?.(result);
  if (method === 'initialize') {
    send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true }, agentInfo: { name: 'stand-in', version: '1.2.3' } } });
  } else if (method === 'session/new' || method === 'session/load') {
    project = params.cwd;
    const modes = { currentModeId: mode, availableModes: (wrong === 'no-asking-mode' ? ['auto'] : ['auto', 'default']).map((one) => ({ id: one, name: one })) };
    send({ method: '_auth/status_update', params: { authStatus: { kind: wrong === 'paid-key' ? 'api_key' : 'account', label: 'someone@example.com' } } });
    if (method === 'session/load') update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'an old answer' } });
    send({ id, result: { ...(method === 'session/new' && { sessionId: 'one' }), ...(wrong !== 'no-modes' && { modes }) } });
  } else if (method === 'session/set_mode' && wrong === 'mode-fails') {
    send({ id, error: { code: -32603, message: 'no' } });
  } else if (method === 'session/set_mode') {
    mode = params.modeId;
    send({ id, result: {} });
  } else if (method === 'session/cancel') stop();
  else if (method === 'session/prompt') {
    if (mode !== 'default') throw new Error('a message came before the asking mode');
    send({ id, result: { stopReason: await answer(params.sessionId, params.prompt[0].text) } });
  }
}).on('close', () => process.exit(0));
