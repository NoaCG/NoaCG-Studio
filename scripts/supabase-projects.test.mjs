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

test('the hosted suite runs while staging is paused: it needs no staging project or secret', () => {
  // Since 2026-12-07 it runs on a local stack in hosted-like mode (scripts/hosted-like.mjs), so a
  // paused staging must not switch it off: that left latency unguarded from the pause onwards.
  const source = readFileSync(new URL('../.github/workflows/hosted-latency.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.doesNotMatch(source, /vars\.STAGING_PAUSED/);
  assert.doesNotMatch(source, /secrets\.STAGING_/);
  assert.match(source, /verdict:[\s\S]*?if: \$\{\{ !cancelled\(\) && !inputs\.spec \}\}/);
});
