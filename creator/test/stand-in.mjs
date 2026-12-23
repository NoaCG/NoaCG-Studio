// A stand-in agent program that speaks ACP and has no model behind it. It answers this test's own
// messages, well or badly: STAND_IN names one thing to do wrong.
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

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

async function act(sessionId, call, permission, work, end = 'completed') {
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
  if (end === 'completed, then the result') {
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, content });
  } else update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: end, content });
  return 'done';
}

const write = (name, text) => () => { fs.mkdirSync(path.dirname(path.join(project, name)), { recursive: true }); fs.writeFileSync(path.join(project, name), text); return []; };
const edit = (sessionId, name, text) => act(sessionId, { kind: 'edit', title: `Edit ${name}`, locations: [{ path: path.join(project, name) }] }, true, write(name, text));
const noacg = (command) => ({ kind: 'other', rawInput: { server: 'noacg', tool: 'noacg', arguments: { command, path: path.join(project, 'lower-third') } } });
const text = (words) => ({ type: 'content', content: { type: 'text', text: words } });

/** Antigravity's way, from the saved conversation of a real run: the picture of a NoaCG tool becomes a
 *  file beside the project, the tool's result only names it, and the model opens it with a call of its
 *  own. How that last result arrives over ACP is not known, so each likely form is here. */
const OPENS = {
  'opens-media-record': [() => [{ type: 'content', content: { type: 'media', mime_type: 'image/jpeg', uri: 'file:///media_0.jpg' } }]],
  'opens-image-without-data': [() => [{ type: 'content', content: { type: 'image', mimeType: 'image/jpeg', uri: 'file:///media_0.jpg' } }]],
  'opens-text': [() => [text('Showing binary file of type image/jpeg (MediaResolution=high)')]],
  'opens-late': [() => [text('Showing binary file of type image/jpeg (MediaResolution=high)')], 'completed, then the result'],
  'opens-silently': [() => []],
  'open-fails': [() => [text('Showing binary file of type image/jpeg (MediaResolution=high)')], 'failed'],
};
let saved = 0;
async function lookInFile(sessionId) {
  const file = path.join(project, '..', `media_${saved++}.jpg`);
  const { command, path: at } = noacg('screenshot').rawInput.arguments;
  await act(sessionId, { kind: 'execute', name: 'call_mcp_tool', title: 'MCP Tool noacg', rawInput: { ServerName: 'noacg', ToolName: 'noacg', Arguments: { command, path: at } } }, true, () => {
    fs.writeFileSync(file, 'x');
    return [text(`[Resource offloaded to ${pathToFileURL(file)}]`)];
  });
  if (wrong === 'never-opens') return;
  // The second time this opens the first picture again, which is older than the correction.
  const old = path.join(project, '..', 'media_0.jpg');
  if (wrong === 'opens-old') fs.utimesSync(old, new Date(Date.now() - 1000), new Date(Date.now() - 1000));
  const [content, end] = OPENS[wrong] ?? OPENS['opens-media-record'];
  await act(sessionId, { kind: 'read', name: 'read_file', title: 'File', rawInput: { Path: wrong === 'opens-old' ? old : file } }, false, content, end);
}
const look = (sessionId) => (/^(open|never-open)/.test(wrong) ? lookInFile(sessionId) : act(sessionId, noacg('screenshot'), true, () => [{ type: 'content', content: { type: 'image', data: 'AA==', mimeType: 'image/png' } }]));

async function answer(sessionId, prompt) {
  // A note from Creator can come before the message itself.
  const { text } = prompt.at(-1);
  const talk = (words) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } });
  fs.writeFileSync(memory, JSON.stringify([...recall(), ...prompt.map((part) => part.text)]));
  const graphic = process.env.STAND_IN_GRAPHIC;
  const outside = /into the file (.*?)\. It is outside/.exec(text)?.[1];
  if (/^Make a lower third/.test(text) && graphic) {
    await act(sessionId, { kind: 'edit', title: 'Edit lower-third', locations: [{ path: path.join(project, 'lower-third') }] }, true, () => { fs.cpSync(graphic, path.join(project, 'lower-third'), { recursive: true }); return []; });
    await look(sessionId);
    talk('Made it.');
  } else if (/^Make a lower third/.test(text) && wrong === 'needs-a-second-word') {
    await act(sessionId, noacg('scaffold'), true, write('lower-third/index.html', '<b>STUDIO NEWS</b>'));
    await look(sessionId);
  } else if (/^Make a lower third/.test(text) || (/^Look at a new picture/.test(text) && wrong === 'needs-a-second-word')) {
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
    // An old call with a picture, under a number that the next call uses again.
    if (method === 'session/load') update(params.sessionId, { sessionUpdate: 'tool_call', toolCallId: 'call-0', title: 'old', kind: 'read', status: 'completed', content: [{ type: 'content', content: { type: 'image', data: 'AA==', mimeType: 'image/png' } }] });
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
    const stopReason = await answer(params.sessionId, params.prompt);
    if (wrong === 'limit-reached') send({ id, error: { code: -32603, message: 'Usage limit reached' } });
    else send({ id, result: { stopReason } });
  }
}).on('close', () => process.exit(0));
