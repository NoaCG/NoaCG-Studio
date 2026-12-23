// The person's yes: it must be for what was shown, and for this question only.
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as later } from 'node:timers/promises';
import { describe, questions } from '../src/ask.mjs';

test('a question shows what the title leaves out', () => {
  const text = describe({ title: 'Edit files\u001b[2K', what: 'edit', why: 'outside the project' }, { locations: [{ path: '/elsewhere/a.txt' }], rawInput: { server: 'noacg', arguments: { command: 'save' } } });
  assert.match(text, /\/elsewhere\/a\.txt/);
  assert.match(text, /"command":"save"/);
  assert.ok(!text.includes('\u001b'));
});

test('a late answer does not reach the next question', async () => {
  const input = new PassThrough();
  const window = questions({ input, output: new PassThrough(), limit: 60 });
  const request = { title: 'x', what: 'command', why: 'a command' };
  assert.equal(await window.person(request, {}), 'refuse');
  input.write('y\n');
  await later(20);
  const next = window.person(request, {});
  await later(10);
  input.write('n\n');
  assert.equal(await next, 'refuse');
  const last = window.person(request, {});
  await later(10);
  input.write('Y\n');
  assert.equal(await last, 'allow');
  window.close();
});
