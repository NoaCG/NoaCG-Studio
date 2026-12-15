// guards: supabase/migrations/0159_audience_quiz_leaderboard.sql
//
// Static guards on migration 0159, the quiz leaderboard's server half (audience-question-types
// AC-8). The migration's own self-check calls every function against a throwaway production; these
// hold the shape a reviewer relies on when reading it: a nickname leaves the server only once
// approved, only closed rounds count and each once, no device token is ever answered, only the
// nickname door can label a row a nickname, and the file locks no client's table.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { classifyMigration, livePathProblem } from './db-push.mjs';

const sql = await readFile(new URL('../supabase/migrations/0159_audience_quiz_leaderboard.sql', import.meta.url), 'utf8');
const code = sql.replace(/--[^\n]*/g, '');

const body = (name) => {
  const m = new RegExp(String.raw`create (?:or replace )?function public\.${name}\([\s\S]*?\$\$;`, 'i').exec(code);
  assert.ok(m, `${name} is not defined in 0159`);
  return m[0];
};

test('the points read answers approved, named, non-anonymous phones only, and never a device', () => {
  const fn = body('audience_quiz_points');
  assert.match(fn, /public\.audience_owner_for_control\(p_slug\)/);
  assert.match(fn, /n\.status = 'approved' and not n\.anonymize and btrim\(n\.broadcast_body\) <> ''/);
  // The newest nickname decides, so a pending newer one makes the phone unnamed.
  assert.match(fn, /distinct on \(x\.device_token\)[\s\S]*order by x\.device_token, x\.created_at desc, x\.id desc/);
  assert.match(fn, /x\.device_token not like 'operator\\_%'/);
  // The answer: one jsonb list of name and points, no device token in it.
  const answer = fn.slice(fn.indexOf('jsonb_agg'));
  assert.match(answer, /jsonb_build_object\('name', d\.name, 'points', d\.points\)/);
  assert.equal(/device/i.test(answer), false);
  assert.match(fn, /returns jsonb/);
});

test('only closed rounds of the production count, each once, from phones', () => {
  const fn = body('audience_quiz_points');
  assert.match(fn, /r\.show_id = v_show and r\.closed_at is not null/);
  assert.match(fn, /select distinct on \(r\.id\)/);
  assert.match(fn, /v\.source = 'phone'/);
  assert.match(fn, /jsonb_array_length\(p_answers\) > 200/);
});

test('only the nickname door labels a row a nickname, with its own burst cap', () => {
  const guard = body('audience_guard');
  assert.match(guard, /if nickname_row and not operator_row then[\s\S]*new\.source\s+:= 'Nickname';[\s\S]*elsif lower\(coalesce\(new\.source, ''\)\) = 'nickname' then\s*new\.source := null;/);
  assert.match(guard, /coalesce\(x\.source, ''\) <> 'Nickname'/);
  const nick = body('audience_nickname');
  assert.match(nick, /\(v_state->>'nicknames'\)::boolean/);
  assert.match(nick, /char_length\(v_name\) > 24/);
  assert.match(nick, /set_config\('noacg\.audience_nickname', 'on', true\)[\s\S]*set_config\('noacg\.audience_nickname', 'off', true\)/);
  assert.match(code, /grant execute on function public\.audience_nickname\(text, text, text\) to anon, authenticated;/);
  // Each nickname is stamped with the clock when it is sent, not the transaction's start, so two
  // sends in one transaction (the self-check's) still have a newest one; ids are random.
  assert.match(nick, /insert into public\.audience_submissions \(show_id, author, body, device_token, round_id, created_at\)\s*values \(v_show, '', v_name, p_device, null, clock_timestamp\(\)\)/);
  assert.match(code, /grant execute on function public\.audience_quiz_points\(text, jsonb\) to anon, authenticated;/);
});

test('the join resolve still hands a phone no answer key, and says which messages are nicknames', () => {
  const join = body('audience_join_by_slug');
  assert.equal(/correct/i.test(join), false);
  assert.match(join, /'nickname', coalesce\(x\.source = 'Nickname' and x\.round_id is null, false\)/);
  assert.match(join, /'nicknames', \(coalesce\(\(v_state->>'nicknames'\)::boolean, false\) and not v_denied\)/);
  assert.match(body('audience_set_join'), /v_key not in \('presenter', 'brand', 'nicknames'\)/);
});

test('functions only: it passes the live-path gate and ends at ordinary timeouts (#3688)', () => {
  const classified = classifyMigration('0159', 'audience_quiz_leaderboard', sql);
  assert.equal(classified.blocked, false, JSON.stringify(classified.findings));
  assert.equal(classified.livePath.is, true);
  assert.equal(livePathProblem(classified), null);
  assert.doesNotMatch(code, /alter table|create (unique )?index|create trigger|create policy/i);
  assert.match(sql.trimEnd(), /set lock_timeout = '2s';\nset statement_timeout = '1s';$/);
});
