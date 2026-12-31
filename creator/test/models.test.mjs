// Which models stand first in the list, and which one is suggested. The names are those that the agents really tell.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGENTS } from '../src/agents.mjs';
import { isOne, olderOnes, suggestedOne } from '../src/models.mjs';

const rows = (...names) => names.map((name) => ({ value: name.toLowerCase().replaceAll(' ', '-'), name }));
const agent = (id) => AGENTS[id];

test('a model with a newer one of its kind is an older one, whatever way its name is written', () => {
  const codex = rows('GPT-6.3-Astra', 'GPT-6.2-Sol', 'GPT-6.2-Astra', 'GPT-6-Astra', 'GPT-6.1-Sol', 'GPT-6.1 Terra', 'GPT-6-Sol', 'GPT-6-Luna', 'GPT-5.6-Sol', 'GPT-5.6-Luna', 'GPT-5.5');
  assert.deepEqual([...olderOnes(codex)].sort(), ['gpt-5.5', 'gpt-5.6-luna', 'gpt-5.6-sol', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6.1-sol', 'gpt-6.2-astra']);
  assert.equal(suggestedOne(agent('codex'), codex), 'gpt-6.3-astra');
  // 6.10 is newer than 6.9.
  assert.deepEqual([...olderOnes(rows('GPT-6.9-Sol', 'GPT-6.10-Sol'))], ['gpt-6.9-sol']);
});

test('a name without a number is always shown, and so is one of another company', () => {
  const google = rows('Gemini Neon', 'Gemini Carbon', 'Gemini 3.1 Flash', 'Gemini 3 Flash', 'Gemini 3.1 Pro');
  assert.deepEqual([...olderOnes(google)], ['gemini-3-flash']);
  assert.equal(suggestedOne(agent('antigravity'), google), 'gemini-neon');
  const several = [{ value: 'a/sol-5', name: 'Sol 5' }, { value: 'b/sol-6', name: 'Sol 6' }, { value: 'b/sol-5', name: 'Sol 5' }];
  assert.deepEqual([...olderOnes(several)], ['b/sol-5']);
  assert.equal(suggestedOne({}, google), undefined);
});

test('only the tried model begins at the suggested level', () => {
  const { begins } = agent('codex');
  assert.deepEqual(rows('GPT-6.3-Astra', 'GPT-6.2-Sol', 'GPT-6-Luna').map((one) => isOne(begins.models, one)), [true, false, false]);
  assert.equal(begins.level, 'medium');
});
