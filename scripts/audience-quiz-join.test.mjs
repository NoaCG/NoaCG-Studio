// guards: supabase/migrations/0127_verifiable_voting.sql
// guards: src/audience/audienceData.ts
//
// A QUIZ'S ANSWER NEVER REACHES A PHONE (docs/work-specs/audience-question-types/spec.md AC-3, D3),
// as static guards on the server and the client that talks to it. A quiz goes live as a plain vote
// (model/questions.ts `toLive`, scripts/interaction-questions.test.mjs); these hold the rest of the
// way: the client's Go live sends only the question's id, type, words, options, vote policy and,
// for questions and answers, the Upvotes switch; the newest Go live stores no correct option from
// what it is sent, so the round's `correct_option`
// stays empty; and the newest join resolve, the one read a phone makes, hands over the live round
// without its answer key whatever the round holds. A later migration that replaces either function
// must keep this, or this test names it.

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

const dir = new URL('../supabase/migrations/', import.meta.url);
const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
const strip = (sql) => sql.replace(/--[^\n]*/g, '');

/** The newest definition of a function across every migration, and the file it is in. */
async function newest(name) {
  let found = null;
  for (const file of files) {
    const code = strip(await readFile(new URL(file, dir), 'utf8'));
    const m = new RegExp(String.raw`create (?:or replace )?function public\.${name}\([\s\S]*?\$\$;`, 'gi');
    for (const hit of code.matchAll(m)) found = { file, body: hit[0] };
  }
  assert.ok(found, `${name} is not defined in any migration`);
  return found;
}

test('the join resolve hands a phone the live round without its answer key', async () => {
  const { file, body } = await newest('audience_join_by_slug');
  assert.doesNotMatch(body, /correct/i, `${file}: the join resolve names a correct option`);
  const round = /'round',\s*case[\s\S]*?jsonb_build_object\(([\s\S]*?)\)\s*end/i.exec(body);
  assert.ok(round, `${file}: the join resolve's round object was not found`);
  const keys = [...round[1].matchAll(/'([A-Za-z]+)'/g)].map((m) => m[1]);
  assert.deepEqual(keys, ['id', 'kind', 'question', 'options', 'openedAt', 'revision', 'allowChange', 'upvotes']);
});

test('Go live stores no correct option from what it is sent', async () => {
  const { file, body } = await newest('audience_go_live');
  assert.doesNotMatch(body, /correct/i, `${file}: Go live reads or writes a correct option`);
  assert.match(body, /insert into public\.audience_rounds \(show_id, kind, question, options, question_id, allow_change, upvotes\)/);
});

test('the client sends Go live only the question’s id, type, words, options, vote policy and Upvotes switch', async () => {
  const code = await readFile(new URL('../src/audience/audienceData.ts', import.meta.url), 'utf8');
  const call = /sb\.rpc\('audience_go_live', \{([\s\S]*?)\}\),\s*\);/.exec(code);
  assert.ok(call, 'the Go live call was not found');
  const sent = [...strip(call[1].replace(/\/\/[^\n]*/g, '')).matchAll(/\b([a-z_]+): /g)].map((m) => m[1]);
  assert.deepEqual(sent, ['p_slug', 'p_question', 'id', 'type', 'text', 'options', 'allow_change', 'upvotes', 'new_count']);
  assert.doesNotMatch(call[1], /correct|reveal/i);
});
