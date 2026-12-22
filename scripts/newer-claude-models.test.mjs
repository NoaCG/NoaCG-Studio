// guards: scripts/newer-claude-models.mjs, src/ai/settings.ts

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  branchFor, check, issueBody, newerClaudes, parseClaude, pullRequestBody, suggestedClaudes, summary, withSuggestion,
} from './newer-claude-models.mjs';

const SOURCE = `[
  {
    provider: 'anthropic',
    id: 'claude-sonnet-5',
    label: 'Claude Sonnet 5',
    blurb: 'Recommended.',
  },
  {
    provider: 'anthropic',
    id: 'claude-opus-4-8',
    label: 'Claude Opus 4.8',
    blurb: 'Best.',
    role: 'fast',
  },
]`;
const price = { input: '0.000004', output: '0.00002' };
const listing = (...ids) => ids.map((id) => ({ id: `anthropic/${id}`, pricing: price }));
const NEWER_OPUS = listing('claude-sonnet-5', 'claude-opus-4.8', 'claude-opus-5.6', 'claude-opus-5');

const modules = (execute) => ({ execute, outputBudget: (n) => n, DESIGN_SPEC_TOOL: { name: 'spec', description: '', input_schema: {} } });
const deps = (over = {}) => ({
  source: SOURCE,
  list: async () => NEWER_OPUS,
  proposed: () => null,
  hasKey: true,
  load: (fn) => fn(modules(async () => ({ usage: { inputTokens: 1000, outputTokens: 2000 } }))),
  ...over,
});

test('the real suggestion list is readable', () => {
  const source = readFileSync(new URL('../src/ai/settings.ts', import.meta.url), 'utf8');
  assert.deepEqual(suggestedClaudes(source).map((entry) => entry.family).sort(), ['haiku', 'opus', 'sonnet']);
});

test('only a plain release counts as a model', () => {
  assert.deepEqual(parseClaude('claude-haiku-4-5-20251001'), { family: 'haiku', major: 4, minor: 5 });
  assert.deepEqual(parseClaude('claude-sonnet-4-20250514'), { family: 'sonnet', major: 4, minor: 0 });
  assert.deepEqual(parseClaude('anthropic/claude-opus-5.6'), { family: 'opus', major: 5, minor: 6 });
  for (const id of ['anthropic/claude-opus-5.6-fast', 'anthropic/claude-3.7-sonnet', 'openai/gpt-5.6-luna', 'claude-fable-5-2']) {
    assert.equal(parseClaude(id), null, id);
  }
});

test('versions compare as numbers, and an entry that is current stays', () => {
  const [only, ...rest] = newerClaudes(SOURCE, listing('claude-sonnet-5', 'claude-opus-5.9', 'claude-opus-5.10'));
  assert.equal(only.to.id, 'claude-opus-5-10');
  assert.deepEqual(rest, []);
  assert.deepEqual(newerClaudes(SOURCE, listing('claude-sonnet-5', 'claude-opus-4.8')), []);
});

test('a new suggestion changes one id and one label, nothing else', () => {
  const [candidate] = newerClaudes(SOURCE, NEWER_OPUS);
  assert.equal(withSuggestion(SOURCE, candidate), SOURCE.replace('claude-opus-4-8', 'claude-opus-5-6').replace('Opus 4.8', 'Opus 5.6'));
});

test('a model that answers both requests is proposed, with what they cost', async () => {
  const result = await check(deps());
  assert.equal(result.candidates[0].state, 'passed');
  assert.equal(branchFor(result.candidates[0]), 'bot/claude-opus-5-6');
  assert.match(pullRequestBody(result.candidates[0]), /Full design answer: passed .* about \$0\.044/);
  assert.match(pullRequestBody(result.candidates[0]), /planning steps for everyone/);
  assert.equal(issueBody(result), null);
  result.candidates[0].unopened = 'gh pr create failed';
  assert.match(issueBody(result), /could not be opened: gh pr create failed/);
});

test('a test that cannot start keeps the model it found and is reported', async () => {
  const result = await check(deps({ load: async () => { throw new Error('module moved'); } }));
  assert.equal(result.candidates.length, 1);
  assert.match(issueBody(result), /could not run: module moved/);
  assert.doesNotMatch(issueBody(result), /ANTHROPIC_API_KEY/);
});

test('without a key nothing is sent, and the issue says which secret is missing', async () => {
  const result = await check(deps({ hasKey: false, load: () => assert.fail('no request without a key') }));
  assert.match(issueBody(result), /ANTHROPIC_API_KEY` is not set:\n- Claude Opus 5\.6/);
  assert.match(summary(result), /not tried/);
});

test('a failed request stops the spending and proposes nothing', async () => {
  let calls = 0;
  const execute = async () => { calls += 1; throw new Error('tool_choice is not supported'); };
  const result = await check(deps({ load: (fn) => fn(modules(execute)) }));
  assert.equal(calls, 1);
  assert.equal(result.candidates[0].state, 'failed');
  assert.match(issueBody(result), /still suggest Claude Opus 4\.8[\s\S]*tool_choice is not supported/);
});

test('a model that already has a pull request is not tried again', async () => {
  const result = await check(deps({ proposed: () => 'https://x/pull/1', load: () => assert.fail('already proposed') }));
  assert.equal(result.candidates[0].state, 'proposed');
  assert.equal(issueBody(result), null);
});

test('a list that cannot be read or understood is reported, never taken for "nothing newer"', async () => {
  for (const list of [async () => { throw new Error('answered 503'); }, async () => listing('claude-opus-5.6')]) {
    assert.match(issueBody(await check(deps({ list }))), /could not run/);
  }
});
