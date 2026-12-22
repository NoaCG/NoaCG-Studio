#!/usr/bin/env node
// Apply every migration to a brand new hosted Supabase project.
//
//   npm run db:new -- --ref <project-ref>
//
// WHY NOT `supabase db push`. It can stop at 0139 with SQLSTATE 57014: the CLI's ledger insert
// carries the whole file and runs under the file's last statement_timeout, and five applied files are
// too large to arrive in the 30 to 50 ms theirs allows (FIRST_LEDGER_ROOM_MIGRATION in db-push.mjs).
// A push that keeps one busy connection may get past them; a retry starts a new one and stops again.
// This pushes the copy that local stacks start from, where those files end with room.
//
// ONLY A PROJECT NOBODY USES. The short endings bound how long a live table stays locked, so a
// project that has an account is refused and keeps to `npm run db:push`. A first push that stopped
// halfway left no account behind, so running this again picks up the files still pending.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUSH_ARGS, query, runSupabase, unreachable } from './db-push.mjs';
import { copyWithLedgerRoom } from './local-stack.mjs';
import { ambientEnv } from './read-dotenv.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const IN_USE_SQL = 'select exists (select 1 from auth.users) as in_use';

/** Push to `ref`, or say why not. `ask` and `run` stand in for the Management API and the CLI in tests. */
export async function pushNewProject(argv, token, { ask = query, run = runSupabase, say = console.error } = {}) {
  const [flag, ref = '', ...rest] = argv;
  if (flag !== '--ref' || !/^[a-z0-9]+$/i.test(ref) || rest.length) {
    say('Usage: npm run db:new -- --ref <project-ref>');
    return 2;
  }
  if (!token) {
    say('SUPABASE_ACCESS_TOKEN is not set (see .env.example).');
    return 2;
  }
  let rows;
  try {
    rows = await ask(ref, token, IN_USE_SQL);
  } catch (error) {
    say(`Nothing was pushed to ${ref}: ${unreachable(error) ?? error.message}`);
    return 1;
  }
  // Anything but a clear "no account" counts as in use.
  if (rows[0]?.in_use !== false) {
    say(`Nothing was pushed: ${ref} already has accounts, so it is in use. Update it with: npm run db:push -- --ref ${ref}`);
    return 1;
  }
  const cwd = mkdtempSync(join(tmpdir(), 'noacg-db-new-'));
  try {
    copyWithLedgerRoom(join(ROOT, 'supabase'), join(cwd, 'supabase'));
    return run(['link', '--project-ref', ref], token, { cwd }) || run(PUSH_ARGS, token, { cwd });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await pushNewProject(process.argv.slice(2), ambientEnv(ROOT).SUPABASE_ACCESS_TOKEN);
}
