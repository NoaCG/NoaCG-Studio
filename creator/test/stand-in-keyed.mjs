// A stand-in for Claude's program: it says what pays for it, tells what a message cost, and stops at the limit that it was
// started with, as the real one does. KEYED (JSON) names how it behaves, MEMORY is where it keeps its conversations.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createInterface } from 'node:readline';

const how = () => JSON.parse(fs.readFileSync(process.env.KEYED, 'utf8'));
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const all = () => JSON.parse(fs.existsSync(process.env.MEMORY) ? fs.readFileSync(process.env.MEMORY, 'utf8') : '{}');
const keep = (id, sum) => fs.writeFileSync(process.env.MEMORY, JSON.stringify({ ...all(), [id]: sum }));
const says = (authStatus) => send({ method: '_auth/status_update', params: { authStatus } });
const key = process.env.ANTHROPIC_API_KEY;
let sum = 0; let limit; let level = 'default'; let model = 'default'; let since = 0; let id; let prompt = null;
fs.appendFileSync(`${process.env.MEMORY}.starts`, '.');
fs.appendFileSync(`${process.env.MEMORY}.pids`, `${process.pid}\n`);
process.stderr.write(`starting with ${key}\n`);
const settings = () => [
  { id: 'model', category: 'model', type: 'select', name: 'Model', currentValue: model, options: [{ value: 'default', name: 'Default (recommended)', description: 'Opus 5.6' }, { value: 'haiku', name: 'Haiku', description: 'Haiku' }] },
  { id: 'effort', category: 'thought_level', type: 'select', name: 'Effort', currentValue: level, options: ['default', 'low', 'medium', 'high'].map((value) => ({ value, name: value })) },
];
const answers = {
  initialize: () => ({ protocolVersion: 1, agentInfo: { version: '1' }, agentCapabilities: { loadSession: true } }),
  'session/new': (params) => { id = `talk-${Object.keys(all()).length + 1}`; keep(id, 0); return begun(params); },
  'session/load': (params) => {
    if (how().lost) throw new Error('no such conversation');
    if (how().quits) process.exit(3);
    if (how().fails) throw new Error('Claude Code process exited with code 1');
    id = params.sessionId;
    sum = all()[id];
    return begun(params);
  },
  'session/set_mode': ({ modeId }) => { fs.appendFileSync(`${process.env.MEMORY}.modes`, `${modeId}\n`); return {}; },
  'session/set_config_option': ({ configId, value }) => { if (configId === 'effort') level = value; else model = value; return { configOptions: settings() }; },
};
function begun({ _meta }) {
  limit = _meta.claudeCode.options.maxBudgetUsd;
  const status = how().status === undefined ? { kind: 'api_key', detail: 'ANTHROPIC_API_KEY' } : how().status;
  if (status) setTimeout(() => says(status), 20);
  return { sessionId: id, modes: { currentModeId: how().mode ?? 'default', availableModes: ['default', 'auto'].map((name) => ({ id: name, name })) }, configOptions: settings() };
}
const tell = (update) => send({ method: 'session/update', params: { sessionId: id, update } });
const LATE = `process.stdin.resume().on('end', () => setTimeout(() => { const fs = require('node:fs'); const file = process.env.MEMORY; const [id, sum] = JSON.parse(fs.readFileSync(file + '.last', 'utf8')); fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), [id]: sum })); }, 700))`;
const { behind } = how();
if (behind) spawn(behind, ['-e', LATE], { stdio: ['pipe', 'ignore', 'ignore'] });
for await (const line of createInterface({ input: process.stdin })) {
  const { id: number, method, params } = JSON.parse(line);
  if (method === 'session/cancel') { if (prompt) send({ id: prompt, result: { stopReason: 'cancelled' } }); prompt = null; continue; }
  if (method === 'session/prompt') {
    const { costs = 1, turns, hangs, dies, crashes, command, waits } = how();
    fs.appendFileSync(`${process.env.MEMORY}.sent`, `${JSON.stringify({ limit, level, model, id })}\n`);
    if (since >= limit) { send({ id: number, error: { code: -32603, message: `Internal error: Reached maximum budget ($${limit})` } }); continue; }
    if (command) {
      const says = (text) => tell({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
      says(command[0]);
      tell({ sessionUpdate: 'tool_call', toolCallId: `call-${number}`, title: 'ls', kind: 'execute', status: 'completed', rawInput: { command: 'ls' } });
      says(command[1]);
    }
    // In small parts, as the real one does.
    else for (const text of `The key is ${key}. sk-a`.match(/.{1,7}/g)) tell({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
    for (const text of `I saw ${key.slice(0, -2)}`.match(/.{1,9}/g)) tell({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } });
    if (turns) says(turns);
    prompt = number;
    if (hangs) continue;
    if (dies) process.exit(3);
    if (waits) await new Promise((done) => { setTimeout(done, waits); });
    since += costs;
    sum += costs;
    tell({ sessionUpdate: 'usage_update', used: 1, size: 2, cost: { amount: sum, currency: 'USD' } });
    if (crashes) process.exit(3);
    setTimeout(() => {
      if (prompt !== number) return;
      prompt = null;
      send(since > limit ? { id: number, error: { code: -32603, message: `Internal error: Reached maximum budget ($${limit})` } } : { id: number, result: { stopReason: 'end_turn' } });
    }, 50);
    continue;
  }
  if (number === undefined) continue;
  try { send({ id: number, result: answers[method](params) }); } catch (error) { send({ id: number, error: { code: -32603, message: error.message } }); }
}
// The sum is kept only at an end like this one. `behind`: by a program behind this one, which ends later.
if (behind) { fs.writeFileSync(`${process.env.MEMORY}.last`, JSON.stringify([id, sum])); process.exit(0); }
if (how().stuck) setInterval(() => {}, 1000);
else { if (id) keep(id, sum); process.exit(0); }
