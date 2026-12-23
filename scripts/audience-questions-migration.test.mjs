// guards: supabase/migrations/0172_audience_upvotes_schema.sql
// guards: supabase/migrations/0173_audience_questions_and_upvotes.sql
//
// Static guards on migrations 0172 and 0173, questions and answers (audience-question-types AC-5).
// 0173's own self-check CALLS every function against a throwaway production; these hold the shape a
// reviewer relies on when reading it: one upvote per phone per question refused by the table and by
// the function, only an approved question ever answered to a phone, no name, count or device with it,
// and no client's table locked beyond the live-path budget.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { classifyMigration, livePathProblem } from './db-push.mjs';

const read = (file) => readFile(new URL(`../supabase/migrations/${file}.sql`, import.meta.url), 'utf8');
const schema = await read('0172_audience_upvotes_schema');
const sql = await read('0173_audience_questions_and_upvotes');
const code = sql.replace(/--[^\n]*/g, '');

const body = (name) => {
  const m = new RegExp(String.raw`create or replace function public\.${name}\([\s\S]*?\$\$;`, 'i').exec(code);
  assert.ok(m, `${name} is not defined in 0173`);
  return m[0];
};

test('one upvote per phone per question, refused twice: by the primary key and by the function', () => {
  assert.match(schema, /primary key \(submission_id, device_token\)/);
  const fn = body('audience_upvote');
  assert.match(fn, /on conflict \(submission_id, device_token\) do nothing/);
  assert.match(fn, /if v_rows = 0 then\s*raise exception 'your upvote is already in'/);
  assert.doesNotMatch(fn, /do update/);
});

test('an upvote counts only for an approved question of the live round, with the switch on', () => {
  const fn = body('audience_upvote');
  assert.match(fn, /x\.id = p_question and x\.status = 'approved'/);
  assert.match(fn, /r\.show_id = v_show and r\.closed_at is null/);
  assert.match(fn, /if v_round is null or v_on is not true then/);
  assert.match(fn, /feature_denied_for\(v_owner, 'audience'\)/);
  assert.match(fn, /limit 3000/);
});

test('a phone is handed approved questions only: their words, and whether it upvoted them', () => {
  const join = body('audience_join_by_slug');
  assert.match(join, /if v_round\.upvotes is not null and not v_denied then/);
  assert.match(join, /x\.round_id = v_round\.id and x\.status = 'approved'/);
  const questions = join.slice(join.indexOf("jsonb_build_object('questions'"), join.indexOf("brand := v_state->'brand'"));
  assert.equal(/author|count\(|'device|status',/i.test(questions), false);
  assert.equal(/correct/i.test(join), false);
});

test('the switch and the counts need the control slug, and the table is closed to every client', () => {
  for (const name of ['audience_set_upvotes', 'audience_question_upvotes']) assert.match(body(name), /public\.audience_owner_for_control\(p_slug\)/);
  assert.equal(/device/i.test(body('audience_question_upvotes')), false);
  assert.match(schema, /alter table public\.audience_upvotes enable row level security;/);
  assert.match(schema, /revoke all on table public\.audience_upvotes from public, anon, authenticated;/);
  assert.doesNotMatch(schema, /create policy|grant /i);
});

test('both files pass the live-path gate; the locks are alone in the short one', () => {
  for (const [version, name, text] of [['0172', 'audience_upvotes_schema', schema], ['0173', 'audience_questions_and_upvotes', sql]]) {
    const classified = classifyMigration(version, name, text);
    assert.equal(classified.blocked, false, JSON.stringify(classified.findings));
    assert.equal(classified.livePath.is, true);
    assert.equal(livePathProblem(classified), null);
  }
  assert.doesNotMatch(code, /alter table|create table|create (unique )?index|create trigger|create policy/i);
  assert.match(sql.trimEnd(), /set lock_timeout = '2s';\nset statement_timeout = '1s';$/);
});
