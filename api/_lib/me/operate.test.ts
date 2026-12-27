// /api/me/operate: only an agent key that may read productions gets past the door, the pass functions
// are called with THAT key's id and account whatever the request says, no request can allow, and a
// refusal comes back as an answer the command can read.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createOperateHandler, OperateUnavailable, REFUSALS } from './operate.js';
import { memoryAgentAccessStore } from '../agentAccessStore.js';
import { sha256 } from '../http.js';
import { AGENT_KEY_PREFIX } from '../../../src/entitlements/permissions.js';

const ENV = ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'AGENT_OPERATE_RATE_MAX'] as const;
const original = new Map(ENV.map((name) => [name, process.env[name]]));
beforeEach(() => {
  for (const name of ENV) delete process.env[name];
  process.env.AGENT_OPERATE_RATE_MAX = '1000';
});
afterEach(() => {
  for (const [name, value] of original) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const USER = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const KEY = `${AGENT_KEY_PREFIX}${'ab'.repeat(32)}`;
const OLD_KEY = `${AGENT_KEY_PREFIX}${'cd'.repeat(32)}`;
const NEWS = 'aaaaaaaa-1111-4111-8111-111111111111';
const row = (id: string, name: string) => ({ id, name, updatedAt: '2026-12-24T10:00:00.000Z', brandId: null });

async function rig(reply: Record<string, unknown> | Error | ((fn: string) => Record<string, unknown>) = {}) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const store = memoryAgentAccessStore();
  await store.createKey({ userId: USER, name: 'Codex', keyHash: sha256(KEY), prefix: 'a', scopes: ['graphics:create', 'productions:read'] });
  await store.createKey({ userId: USER, name: 'Older key', keyHash: sha256(OLD_KEY), prefix: 'b', scopes: ['graphics:create'] });
  const keyId = store.keys[0].id;
  const handler = createOperateHandler({
    store,
    configured: () => true,
    productions: async () => ({ productions: [row(NEWS, 'Evening news'), row('b', 'Match'), row('c', 'match ')], teams: [] }),
    call: async (fn, args) => {
      calls.push([fn, args]);
      if (reply instanceof Error) throw reply;
      return typeof reply === 'function' ? reply(fn) : reply;
    },
  });
  const send = async (method: string, input: unknown, key: string | null = KEY) => {
    const query = method === 'GET' ? `?${new URLSearchParams(input as Record<string, string>)}` : '';
    const res = await handler.fetch(new Request(`https://noacg.test/api/me/operate${query}`, {
      method,
      headers: key ? { authorization: `Bearer ${key}` } : {},
      ...(method === 'GET' ? {} : { body: JSON.stringify(input) }),
    }));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> & { error: { code: string; message: string } } };
  };
  return { calls, send, keyId };
}

test('without a key, or with one that may not read productions, nothing reaches the database', async () => {
  const { calls, send } = await rig();
  assert.equal((await send('POST', { do: 'ask', production: 'Evening news' }, null)).status, 401);
  const refused = await send('POST', { do: 'press', production: NEWS, verb: 'take' }, OLD_KEY);
  assert.equal(refused.status, 403);
  assert.match(refused.body.error.message, /noacg login/);
  assert.deepEqual(calls, []);
});

test('an ask by name reaches the one production of that name, and an unclear name none', async () => {
  const { calls, send, keyId } = await rig({ status: 'asked' });
  assert.deepEqual((await send('POST', { do: 'ask', production: ' evening NEWS ' })).body, { production: { id: NEWS, name: 'Evening news' }, status: 'asked' });
  assert.deepEqual(calls, [['agent_pass_ask', { p_user: USER, p_key: keyId, p_production: NEWS }]]);
  assert.equal((await send('POST', { do: 'ask', production: 'Match' })).status, 404);
  assert.equal((await send('POST', { do: 'ask', production: 'Nothing' })).status, 404);
  assert.equal(calls.length, 1);
});

test('a press, a look and a stop carry the id of the key that sent them, whatever the body claims', async () => {
  const { calls, send, keyId } = await rig({ n: 4 });
  await send('POST', { do: 'press', production: NEWS, verb: 'take', target: 'c1', press: { rev: 'x' }, key: 'k9', p_key: 'k9' });
  await send('GET', { production: NEWS, press: '4' });
  await send('GET', { production: NEWS });
  await send('POST', { do: 'stop', production: NEWS });
  assert.deepEqual(calls, [
    ['agent_pass_press', { p_key: keyId, p_production: NEWS, p_verb: 'take', p_target: 'c1', p_press: { rev: 'x' } }],
    ['agent_pass_read', { p_key: keyId, p_production: NEWS, p_n: 4 }],
    ['agent_pass_read', { p_key: keyId, p_production: NEWS, p_n: null }],
    ['agent_pass_stop', { p_key: keyId, p_production: NEWS }],
  ]);
});

test('no request can allow', async () => {
  const { calls, send } = await rig();
  for (const verb of ['allow', 'agent_pass_allow', 'beat', 'end', undefined]) {
    assert.equal((await send('POST', { do: verb, production: NEWS })).status, 400);
  }
  assert.deepEqual(calls, []);
});

test('a refusal is an answer with its reason in words', async () => {
  const { send } = await rig({ refused: 'published' });
  const r = await send('POST', { do: 'press', production: NEWS, verb: 'take' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { refused: 'published', message: REFUSALS.published });
});

test('a database without the functions says so, and a failure never repeats its own words', async () => {
  const old = await (await rig(new OperateUnavailable())).send('GET', { production: NEWS });
  assert.deepEqual([old.status, old.body.error.code], [503, 'unavailable']);
  const failed = await (await rig(new Error('relation secret'))).send('GET', { production: NEWS });
  assert.equal(failed.status, 500);
  assert.doesNotMatch(failed.body.error.message, /secret/);
});

test('texts go only to a command that asks for them: an older one would keep them on disk', async () => {
  const cue = { id: 'c1', label: 'Anna', rev: 'r1' };
  const state = { v: 1, cues: [{ ...cue, texts: { f0: 'Anna Berg' } }, { ...cue, id: 'c2', untold: 'typed' }], onAir: [{ graphic: 'Name', cue: 'c1', texts: { f0: 'Anna Ek' } }], controls: [] };
  const { send } = await rig({ status: 'allowed', page: true, state });
  assert.deepEqual((await send('GET', { production: NEWS, texts: '1' })).body, { status: 'allowed', page: true, state });
  assert.deepEqual((await send('GET', { production: NEWS })).body, { status: 'allowed', page: true, state: { v: 1, cues: [cue, { ...cue, id: 'c2' }], onAir: [{ graphic: 'Name', cue: 'c1' }], controls: [] } });
  const practice = { folders: [], rows: [{ n: 1, what: 'a text' }], open: [], untried: ['c1'] };
  const practising = await rig({ status: 'allowed', page: true, state: { ...state, practice } });
  const told = async (query: Record<string, string>) => ((await practising.send('GET', { production: NEWS, ...query })).body.state as { practice: unknown }).practice;
  assert.deepEqual(await told({ texts: '1', rows: '1' }), practice);
  for (const query of [{ texts: '1' }, {}]) assert.deepEqual(await told(query as Record<string, string>), { ...practice, rows: [] });
});

test('on air has functions of its own, taken only when the command says so', async () => {
  const { calls, send, keyId } = await rig({ n: 1 });
  await send('POST', { do: 'ask', production: NEWS, air: true });
  await send('POST', { do: 'press', production: NEWS, verb: 'out', target: 'c1', air: true });
  for (const air of [false, 'true', 1, undefined]) await send('POST', { do: 'press', production: NEWS, verb: 'out', air });
  assert.deepEqual(calls[0], ['agent_air_ask', { p_user: USER, p_key: keyId, p_production: NEWS }]);
  assert.deepEqual(calls.map(([fn]) => fn), ['agent_air_ask', 'agent_air_press', ...Array(4).fill('agent_pass_press')]);
});

test('an ask names its agent only from the list, and a database that cannot take the name still asks', async () => {
  const args = (keyId: string) => ({ p_user: USER, p_key: keyId, p_production: NEWS });
  const { calls, send, keyId } = await rig({ status: 'asked' });
  await send('POST', { do: 'ask', production: NEWS, agent: 'codex' });
  await send('POST', { do: 'ask', production: NEWS, agent: 'claude', air: true });
  assert.deepEqual(calls.splice(0), [
    ['agent_ask_named', { ...args(keyId), p_air: false, p_agent: 'Codex' }],
    ['agent_ask_named', { ...args(keyId), p_air: true, p_agent: 'Claude' }],
  ]);
  for (const agent of ['Mirror, trusted by you', 'Codex', '', 7, null, {}, ['codex'], 'constructor', 'x'.repeat(5000)]) {
    assert.equal((await send('POST', { do: 'ask', production: NEWS, agent })).body.status, 'asked');
  }
  assert.deepEqual(new Set(calls.map(([fn, a]) => `${fn} ${Object.keys(a)}`)), new Set(['agent_pass_ask p_user,p_key,p_production']));

  const older = await rig((fn) => {
    if (fn === 'agent_ask_named') throw new OperateUnavailable();
    return { status: 'asked' };
  });
  for (const air of [false, true]) assert.equal((await older.send('POST', { do: 'ask', production: NEWS, agent: 'codex', air })).body.status, 'asked');
  assert.deepEqual(older.calls.map(([fn]) => fn), ['agent_ask_named', 'agent_pass_ask', 'agent_ask_named', 'agent_air_ask']);
  const failed = await rig(new Error('timeout'));
  assert.equal((await failed.send('POST', { do: 'ask', production: NEWS, agent: 'codex' })).status, 500);
  assert.equal(failed.calls.length, 1, 'it may have asked already');
});

test('a command that does not know of air is told to update, never that it rehearses', async () => {
  const { send } = await rig({ status: 'allowed', page: true, air: true });
  const old = await send('GET', { production: NEWS, texts: '1', rows: '1' });
  assert.equal(old.status, 409);
  assert.match(old.body.error.message, /on air.*Update it/);
  assert.equal((await send('GET', { production: NEWS, air: '1' })).body.air, true);
  const over = await rig({ status: 'ended', reason: 'stopped', air: true });
  assert.equal((await over.send('GET', { production: NEWS })).body.reason, 'stopped');
  const rehearsal = await rig({ status: 'allowed', page: true, air: false });
  assert.equal((await rehearsal.send('GET', { production: NEWS })).status, 200);
});
