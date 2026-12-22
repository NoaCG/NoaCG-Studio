#!/usr/bin/env node
// Start the local Supabase stack from a copy of supabase/ whose migrations can all apply.
//
//   npm run db:start                               every service
//   npm run db:start -- -x studio,edge-runtime     without some of them
//
// WHY NOT `supabase start`. On a fresh volume it stops at 0139 on Docker Desktop for Windows: the
// CLI's ledger insert carries the whole file and runs under the file's last statement_timeout, 30 ms,
// and a send that large waits about 40 ms on the way (FIRST_LEDGER_ROOM_MIGRATION in db-push.mjs).
// An applied migration is never edited and a live file must end short, so the room is added to the
// copy. CI's stacks start from the same copy (configured-stack.mjs).
//
// The copy keeps the project's own id and ports, so `supabase status` and `supabase stop` work from
// the checkout as before. It stays on disk because the database container mounts a file from it.
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSupabase, withLedgerRoom } from './db-push.mjs';
import { ambientEnv } from './read-dotenv.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
/** The CLI's own state in a supabase folder, never copied. */
const CLI_STATE = ['.temp', '.branches'];

/** Appended to the newest migration of a copy. The CLI creates its seed table and seeds in the session
 *  the migrations ran in, so the last file's timeouts stay in force: under a live file's 20 to 55 ms the
 *  start failed now and then with "failed to create seed table" (SQLSTATE 57014, #3314, #3688). */
export const SESSION_TIMEOUTS_RESET = '\nreset statement_timeout;\nreset lock_timeout;\n';

/** Copy the supabase folder `source` to `target`, leaving each migration's ledger insert room and the
 *  seed step the server's own timeouts. */
export function copyWithLedgerRoom(source, target) {
  for (const entry of readdirSync(source)) {
    if (!CLI_STATE.includes(entry)) cpSync(join(source, entry), join(target, entry), { recursive: true });
  }
  const migrations = join(target, 'migrations');
  const files = readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const text = readFileSync(join(migrations, file), 'utf8');
    const roomy = withLedgerRoom(text) + (file === files.at(-1) ? SESSION_TIMEOUTS_RESET : '');
    if (roomy !== text) writeFileSync(join(migrations, file), roomy);
  }
}

/** `-x a,b` as `-x a -x b`: runSupabase passes no comma to the command interpreter. */
export const startArgs = (argv) => argv.flatMap((arg, i) => (['-x', '--exclude'].includes(argv[i - 1])
  ? arg.split(',').filter(Boolean).flatMap((service, n) => (n ? ['-x', service] : [service]))
  : [arg]));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const workdir = join(ROOT, 'supabase', '.temp', 'local-stack');
  // A migration renamed since the last start must not linger in the copy.
  rmSync(join(workdir, 'supabase', 'migrations'), { recursive: true, force: true });
  copyWithLedgerRoom(join(ROOT, 'supabase'), join(workdir, 'supabase'));
  // The CLI reads .env from the folder it runs in and the copy has none: hand it what config.toml names.
  const env = ambientEnv(ROOT);
  const config = readFileSync(join(workdir, 'supabase', 'config.toml'), 'utf8');
  for (const [, name] of config.matchAll(/"env\((\w+)\)"/g)) if (env[name]) process.env[name] = env[name];
  // No access token: a local start reaches no hosted project.
  process.exitCode = runSupabase(['start', ...startArgs(process.argv.slice(2))], '', { cwd: workdir });
}
