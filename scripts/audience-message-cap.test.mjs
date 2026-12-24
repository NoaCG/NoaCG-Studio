// guards: supabase/migrations/0179_audience_message_cap.sql
// guards: src/audience/audienceData.ts
//
// Static guards on migration 0179, the message caps (issue #4094). Its self-check sends through the
// real call and reaches both caps; these hold what spans the server and the phone page: a cap's
// refusal gets through audience_submit and the page has words for it.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { classifyMigration, livePathProblem } from './db-push.mjs';

const { ROOM_BUSY, TOO_MANY_MESSAGES } = await import('../src/audience/audienceTypes.ts');
const sql = await readFile(new URL('../supabase/migrations/0179_audience_message_cap.sql', import.meta.url), 'utf8');
const client = await readFile(new URL('../src/audience/audienceData.ts', import.meta.url), 'utf8');

const body = (name) => {
  const m = new RegExp(String.raw`create or replace function public\.${name}\([\s\S]*?end \$\$;`, 'i').exec(sql);
  assert.ok(m, `${name} is not defined in 0179`);
  return m[0];
};

test('each cap refuses in words that reach the phone page', () => {
  const raised = new Set([...body('audience_guard').matchAll(/raise exception '(too many [^']+)'/g)].map((m) => m[1]));
  assert.deepEqual([...raised], ['too many messages at once', 'too many messages from this phone']);
  const submit = body('audience_submit');
  for (const words of raised) {
    assert.ok(submit.includes(`'${words}'`), `audience_submit hides "${words}"`);
    assert.ok(client.includes(`/${words}/.test(message)`), `the phone page has no words for "${words}"`);
  }
  assert.equal(ROOM_BUSY, 'Many people are sending right now. Try again in a moment.');
  assert.equal(TOO_MANY_MESSAGES, 'Too many messages. Wait a moment.');
});

test('a production takes 100 messages in 10 seconds, and one phone still 3 in 30', () => {
  const guard = body('audience_guard');
  assert.match(guard, /recent_show >= 100 then/);
  assert.match(guard, /interval '30 seconds';\s*if recent_device >= 3 then/);
  assert.match(guard, /recent_round >= 300 then/);
});

test('functions only: it passes the live-path gate', () => {
  const classified = classifyMigration('0179', 'audience_message_cap', sql);
  assert.equal(classified.blocked, false, JSON.stringify(classified.findings));
  assert.equal(classified.livePath.is, true);
  assert.equal(livePathProblem(classified), null);
});
