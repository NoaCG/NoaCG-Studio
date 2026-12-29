// A stand-in agent program that speaks ACP, has no model behind it, and delivers one of the finished shows of
// test/shows, as a real agent would: the running order first, then graphic by graphic, each looked at.
//   STAND_IN_SHOW   the folder of one built show, with `first` and `second` in it (test/shows/make.mjs)
//   STAND_IN_WAY    one thing to do otherwise: see WAYS
//   STAND_IN_LIST   ends its turn after the running order, as Creator asks for, and goes on after the answer
//   STAND_IN_PAUSE  milliseconds before each graphic, so that somebody can watch the set grow
// What it does follows from the project and the message: an empty project gets the show, "Make the rest" gets
// what is missing, the request of `second` gets the second version, and anything else gets an answer only.
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { SHOWS } from './shows/shows.mjs';

const from = process.env.STAND_IN_SHOW;
const way = process.env.STAND_IN_WAY ?? '';
const pause = Number(process.env.STAND_IN_PAUSE ?? 0);
const show = SHOWS[path.basename(from)];
const WAYS = {
  '': 'everything as it should be',
  stops: 'ends its turn after half of the graphics, as if it was done',
  limit: 'the plan is used up after half of the graphics',
  crashes: 'the program ends after half of the graphics',
  waits: 'goes on after half of the graphics only when it is stopped',
  bare: 'begins the last graphic with a template and leaves it so',
  'no-order': 'writes no running order',
  'order-last': 'writes the running order after the graphics',
  'other-name': 'the running order calls the last graphic by a name that it does not have',
  fault: 'the second graphic cannot be taken on air',
  torn: 'stops in the middle of writing the running order',
  deletes: 'takes the running order away and says that all is well',
};
if (!show || !(way in WAYS)) throw new Error(`Set STAND_IN_SHOW to a built show, and STAND_IN_WAY to one of: ${Object.keys(WAYS).filter(Boolean).join(', ')}.`);

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const open = new Map();
let nextId = 100;
let nextCall = 0;
let project = '';
let mode = 'auto';
let stopped = false;
let stop = () => {};
const wait = (time) => new Promise((resolve) => { setTimeout(resolve, time); });

/** One use of a tool. In the asking mode it waits for the person. @returns whether it was done */
async function act(sessionId, call, work) {
  const toolCallId = `show-${nextCall++}`;
  const update = (value) => send({ method: 'session/update', params: { sessionId, update: { toolCallId, ...value } } });
  update({ sessionUpdate: 'tool_call', status: 'pending', ...call });
  if (mode !== 'review') {
    const id = nextId++;
    send({ id, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId }, options: [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }] } });
    const { outcome } = await new Promise((resolve) => open.set(id, resolve));
    if (outcome.optionId !== 'yes') { update({ sessionUpdate: 'tool_call_update', status: 'failed' }); return false; }
  }
  update({ sessionUpdate: 'tool_call_update', status: 'completed', content: work() ?? [] });
  return true;
}

const edit = (sessionId, name, work) => act(sessionId, { kind: 'edit', title: `Edit ${name}`, locations: [{ path: path.join(project, name) }] }, work);
const look = (sessionId, name) => act(sessionId, { kind: 'other', title: 'noacg screenshot', rawInput: { server: 'noacg', tool: 'noacg', arguments: { command: 'screenshot', path: path.join(project, name) } } },
  () => [{ type: 'content', content: { type: 'image', data: 'AA==', mimeType: 'image/png' } }]);

const orderOf = (version) => JSON.parse(fs.readFileSync(path.join(from, version, 'rundown.json'), 'utf8'));
const order = (sessionId, value) => edit(sessionId, 'rundown.json', () => { fs.writeFileSync(path.join(project, 'rundown.json'), typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`); });

/** The ones that it only began. */
const bare = new Set();
async function graphic(sessionId, version, { folder }, { spoil, unseen } = {}) {
  if (pause) await wait(pause);
  const begun = bare.has(folder);
  bare[unseen ? 'add' : 'delete'](folder);
  const begin = (_, name, work) => act(sessionId, { kind: 'other', title: 'noacg scaffold', rawInput: { server: 'noacg', tool: 'noacg', arguments: { command: 'scaffold', out: path.join(project, name) } } }, work);
  await (unseen ? begin : edit)(sessionId, folder, () => {
    fs.cpSync(path.join(from, version, folder), path.join(project, folder), { recursive: true });
    // What it began it now makes its own.
    if (begun) fs.appendFileSync(path.join(project, folder, 'js', 'template.js'), '\n// Made.\n');
    if (spoil) fs.appendFileSync(path.join(project, folder, 'js', 'template.js'), '\nwindow.play = function () { throw new Error("broken on purpose"); };\n');
  });
  if (!unseen) await look(sessionId, folder);
}

/** The first request. @returns how the turn ended */
async function deliver(sessionId) {
  const listed = process.env.STAND_IN_LIST && fs.existsSync(path.join(project, 'rundown.json'));
  const rundown = orderOf('first');
  if (way === 'other-name') {
    const wrong = show.graphics.at(-1).name;
    rundown.cues = rundown.cues.map((one) => (one.graphic === wrong ? { ...one, graphic: `${wrong} 2` } : one));
  }
  if (!listed && !['no-order', 'order-last'].includes(way)) await order(sessionId, rundown);
  if (process.env.STAND_IN_LIST && !listed) return 'end_turn';
  const half = Math.ceil(show.graphics.length / 2);
  for (const [i, one] of show.graphics.entries()) {
    if (stopped) return 'cancelled';
    if (i === half) {
      if (way === 'stops') return 'end_turn';
      if (way === 'limit') return 'limit';
      if (way === 'crashes') process.exit(3);
      if (way === 'waits') return new Promise((resolve) => { stop = () => resolve('cancelled'); });
    }
    await graphic(sessionId, 'first', one, { spoil: way === 'fault' && i === 1, unseen: way === 'bare' && one === show.graphics.at(-1) });
  }
  if (way === 'order-last') await order(sessionId, rundown);
  const text = JSON.stringify(rundown, null, 2);
  if (way === 'torn') await order(sessionId, text.slice(0, text.length / 2));
  if (way === 'deletes') await edit(sessionId, 'rundown.json', () => { fs.rmSync(path.join(project, 'rundown.json')); });
  return 'end_turn';
}

async function answer(sessionId, prompt) {
  // A note from Creator can come before the message itself.
  const { text } = prompt.at(-1);
  const talk = (words) => send({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } } } });
  stopped = false;
  stop = () => { stopped = true; };
  // After an undo only the message says that one is as it began.
  if (/^Make the rest/.test(text)) for (const { name, folder } of show.graphics) if (text.includes(`“${name}”`) && fs.existsSync(path.join(project, folder))) bare.add(folder);
  const missing = show.graphics.filter(({ folder }) => bare.has(folder) || !fs.existsSync(path.join(project, folder)));
  let end = 'end_turn';
  if (text.includes(show.second.request)) {
    for (const one of show.second.graphics ?? []) await graphic(sessionId, 'second', one);
    await order(sessionId, orderOf('second'));
  } else if (missing.length === show.graphics.length) end = await deliver(sessionId);
  else if (/^Make the rest/.test(text)) for (const one of missing) await graphic(sessionId, 'first', one);
  else { talk('Nothing to do.'); return end; }
  if (end === 'end_turn') talk('Everything is there, in the order of the show.');
  return end;
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method, params, result } = JSON.parse(line);
  if (!method) return void open.get(id)?.(result);
  if (method === 'initialize') send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true }, agentInfo: { name: 'stand-in-show', version: '1.0.0' } } });
  else if (method === 'session/new' || method === 'session/load') {
    project = params.cwd;
    send({ method: '_auth/status_update', params: { authStatus: { kind: 'account', label: 'someone@example.com' } } });
    send({ id, result: { ...(method === 'session/new' && { sessionId: 'one' }), modes: { currentModeId: mode, availableModes: ['auto', 'default', 'review'].map((one) => ({ id: one, name: one })) }, configOptions: [] } });
  } else if (method === 'session/set_mode') { mode = params.modeId; send({ id, result: {} }); }
  else if (method === 'session/set_config_option') send({ id, result: { configOptions: [] } });
  else if (method === 'session/cancel') stop();
  else if (method === 'session/prompt') {
    const stopReason = await answer(params.sessionId, params.prompt);
    if (stopReason === 'limit') send({ id, error: { code: -32603, message: 'Internal error', data: { errorKind: 'rate_limit', details: 'You\'ve hit your session limit' } } });
    else send({ id, result: { stopReason } });
  }
}).on('close', () => process.exit(0));
