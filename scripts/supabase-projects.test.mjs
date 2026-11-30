// guards: scripts/supabase-projects.mjs, scripts/migration-drift.mjs, .github/workflows/post-land.yml, .github/workflows/hosted-latency.yml
//
// A paused staging project must read as a skip everywhere staging is used, never as a red run.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { stagingPaused } from './supabase-projects.mjs';

test('only an explicit true pauses staging', () => {
  for (const value of ['true', 'TRUE', ' true\n']) assert.equal(stagingPaused({ STAGING_PAUSED: value }), true, value);
  for (const value of [undefined, '', 'false', '1', 'yes']) assert.equal(stagingPaused({ STAGING_PAUSED: value }), false, String(value));
  assert.equal(stagingPaused(), false);
});

test('the drift check skips staging when paused instead of asking the API', () => {
  const source = readFileSync(new URL('./migration-drift.mjs', import.meta.url), 'utf8');
  assert.match(source, /stagingPaused\(env\)\s*\?\s*\{ status: 'skipped'/);
});

test('the landing push skips staging when paused, and still pushes production', () => {
  const source = readFileSync(new URL('../.github/workflows/post-land.yml', import.meta.url), 'utf8');
  assert.match(source, /STAGING_PAUSED: \$\{\{ vars\.STAGING_PAUSED \}\}/);
  const push = source.slice(source.indexOf('node scripts/db-push.mjs || status=$?'));
  assert.ok(push.indexOf('STAGING_PAUSED') < push.indexOf('--ref'), 'the staging push sits behind the pause check');
});

test('the hosted suite and its verdict skip when paused, and a job says why', () => {
  const source = readFileSync(new URL('../.github/workflows/hosted-latency.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.match(source, /paused:\n\s+name: Staging is paused\n\s+if: \$\{\{ vars\.STAGING_PAUSED == 'true' \}\}/);
  assert.match(source, /hosted:\n\s+name: [^\n]+\n\s+if: \$\{\{ vars\.STAGING_PAUSED != 'true' \}\}/);
  assert.match(source, /verdict:[\s\S]*?if: \$\{\{ !cancelled\(\) && !inputs\.spec && vars\.STAGING_PAUSED != 'true' \}\}/);
});
