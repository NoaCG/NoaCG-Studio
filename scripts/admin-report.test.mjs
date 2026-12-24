// guards: scripts/admin-report.sql
//
// The weekly product brief is the health view since the admin dashboard was retired. #3224 went
// unseen for two months because it counted AI results by status over seven days only: every Lite
// result was the same refusal, and nothing showed it repeating. Static assertions over the query
// text, like the migration tests: offline, in every checkout, with no database.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const sql = await readFile(new URL('./admin-report.sql', import.meta.url), 'utf8');
const statements = sql.replace(/--[^\n]*/g, '');
const section = statements.match(/\bai_results as \(([\s\S]*?)\n\), /)?.[1] ?? '';

test('AI results are counted per week, per profile and per reason', () => {
  assert.ok(section, 'the ai_results section exists');
  assert.match(section, /date_trunc\('week', g\.created_at\)/);
  assert.match(section, /coalesce\(nullif\(g\.rejection_reason, ''\), g\.status\) as reason/);
  assert.match(section, /group by 1, 2, 3, 4, 5/);
  assert.match(section, /g\.profile, g\.status/);
  // Enough weeks to see a run, bounded so the report stays small.
  assert.match(section, /date_trunc\('week', now\(\)\) - interval '8 weeks'/);
  // Finished weeks only, so a partial week never reads as a failing profile.
  assert.match(section, /g\.created_at < date_trunc\('week', now\(\)\)/);
});

test('internal accounts are told apart, not mixed into the external numbers', () => {
  assert.match(section, /left join public\.admin_internal_user_ids\(\) i\(user_id\) on i\.user_id = g\.user_id/);
  assert.match(section, /\(i\.user_id is not null\) as internal/);
});

test('the section reaches the report and carries counts, never a user id', () => {
  assert.match(statements, /'ai_results_by_week', coalesce\(\(select jsonb_agg\(to_jsonb\(r\)/);
  const selected = section.split(/\bfrom public\.ai_generations\b/)[0];
  assert.match(selected, /count\(distinct g\.user_id\) as accounts/);
  assert.doesNotMatch(selected.replace('count(distinct g.user_id)', ''), /\bg\.user_id\b/);
});

test('the old seven-day status-only count is gone, so two AI sections cannot drift', () => {
  assert.doesNotMatch(statements, /quality_all_accounts|\bquality as \(/);
});

test('the monthly review sample is reported as counts, with nothing of an item (#3436, AC-7)', () => {
  const sample = statements.match(/'review_sample', \(([\s\S]*?)\n {4}from public\.agent_review_items i where i\.sampled_at is not null\)/)?.[1] ?? '';
  assert.match(sample, /'without_feedback', count\(\*\) filter \(where not exists \(\s*select 1 from public\.agent_review_feedback r where r\.item_id = i\.id\)\)/);
  assert.doesNotMatch(sample, /brief|note|user_id|document_ids|\bi\.id\b(?!\)\))/);
});
