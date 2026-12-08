// guards: supabase/migrations/0143_typed_follow_schema.sql
//
// A RE-IMPORT WITH A NEW SCHEMA STOPS THE SERVER'S TYPED FOLLOW (#3278, item 3). What 0143 does when
// called is its own self-check (a published schema that is the envelope's follows, another stops
// it on a tree write and on a beat, the same one again resumes it, an entry from an older build is
// followed), which runs wherever the migration applies, the configured suite's local stack
// included. Here its text is held to 0139's function and to the page's publish: it is 0139's body
// with the one check, and it reads the key the publish writes.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './lib/tsResolve.mjs';

const { classifyMigration } = await import('./db-push.mjs');

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const sql = read('../supabase/migrations/0143_typed_follow_schema.sql');
const before = read('../supabase/migrations/0139_typed_follow.sql');

/** One function's whole definition, from its `create or replace` to the end of its `$$` block. */
function definition(text, name) {
  const start = text.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} is defined`);
  const open = text.indexOf('$$', start);
  return text.slice(start, text.indexOf('$$', open + 2) + 2);
}

const check = / {6}-- 0143: an envelope made for another schema[\s\S]*? {8}continue;\n {6}end if;\n/;

test('it is 0139\'s follow with one check before a write: the panel read once, and a skip for another schema', () => {
  const now = definition(sql, 'control_typed_follow_write');
  const then = definition(before, 'control_typed_follow_write');
  const added = now.match(check);
  assert.ok(added, 'the check is there');
  const without = now
    .replace(added[0], '')
    .replace('  v_panel jsonb;\n  v_entry jsonb;\n', '');
  assert.equal(without, then, 'nothing else of 0139\'s body changed');
  // The check comes once a write is due (the envelope moved), before the cap and the write, so a
  // call that owes nothing never reads the panel; the panel is read once per call.
  assert.ok(now.indexOf(added[0]) > now.indexOf('if v_env is null then continue; end if;'));
  assert.ok(now.indexOf(added[0]) < now.indexOf('if v_recent is null then'));
  assert.match(added[0], /if v_panel is null then\s+select coalesce\(s\.panel, '\[\]'::jsonb\) into v_panel from public\.control_shows s where s\.id = p_show;/);
  // A key that is there and differs skips; no key follows as before; the graphic stays listed.
  assert.match(added[0], /v_entry \? 'typedSchema'\s+and v_entry->'typedSchema' is distinct from v_base\.msg->'typed'->'schema' then\s+continue;/);
  assert.doesNotMatch(added[0], /delete from/);
});

test('it reads the key the publish writes, and the grants stay 0139\'s', () => {
  assert.match(read('../src/control/hostedControl.ts'), /\.\.\.typedSchemaOf\(template\.ograf\),/);
  assert.match(sql, /revoke execute on function public\.control_typed_follow_write\(uuid, jsonb\) from public, anon, authenticated;\ngrant execute on function public\.control_typed_follow_write\(uuid, jsonb\) to service_role;/);
  assert.match(before, /revoke execute on function public\.control_typed_follow_write\(uuid, jsonb\) from public, anon, authenticated;\ngrant execute on function public\.control_typed_follow_write\(uuid, jsonb\) to service_role;/);
});

test('its self-check stops the follow for another schema, resumes it for the same, and follows an older build\'s entry', () => {
  assert.match(sql, /'0143 self-check failed: a follow wrote for another schema, or left the list/);
  assert.match(sql, /'0143 self-check failed: the same schema again did not resume the follow'/);
  assert.match(sql, /'0143 self-check failed: an entry without the schema was not followed'/);
  assert.match(sql, /'0143 self-check failed: a follow wrote for a graphic that takes no typed data'/);
});

test('it passes the live-path gate as a change', () => {
  const verdict = classifyMigration('0143', 'typed_follow_schema', sql);
  assert.deepEqual(verdict.findings, []);
  assert.equal(verdict.livePath?.kind, 'change');
});
