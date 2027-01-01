#!/usr/bin/env node
// Apply this repository's pending migrations to the hosted project, WITHOUT a human in the loop -
// unless a statement can actually lose something, in which case stop and say exactly what.
//
// WHY THIS EXISTS. The rule used to be "a production migration needs the user, in that message".
// That rule protected nothing. On 2026-08-25 `0051_client_table_grants.sql` sat applied-on-main and
// unapplied-on-production for hours; nothing anywhere said so, and `supabase/README.md` had already
// written down what a ledger out of step costs: it is silent until the NEXT push, which then finds
// several files pending, re-runs them against the live database, and fails partway through because
// `create policy` and `create trigger` have no `if not exists`. So the delay was not caution. It
// was the mechanism by which a small, safe change turned into a compound one.
//
// A rule whose only justification is "ask me first" is a missing mechanism. This is the mechanism.
// What a human was actually being asked for is a judgement about RISK, so that judgement is made
// here, on the statements themselves, and the human is spent only on the cases where it is real.
//
// WHAT IT WILL DO ON ITS OWN. Grants, policies, additive columns/tables/indexes, functions,
// triggers, comments, backfills - anything whose failure mode is "the transaction rolls back and
// nothing changed".
//
// WHAT IT REFUSES, reporting instead of applying: DROP of any object, TRUNCATE, DELETE FROM, an
// ALTER COLUMN ... TYPE, a RENAME, DISABLE ROW LEVEL SECURITY, ALTER ... OWNER TO, ALTER DATABASE,
// and a REVOKE from a role on an object this same migration did not create. It also refuses any
// statement it does not recognise at all - a guard that has to be right when nobody is watching
// fails CLOSED, and `scripts/db-push.test.mjs` keeps the recognised set honest by classifying every
// migration in the repo.
//
// AND IT REFUSES A MIGRATION FROM 0068 ON THAT DOES NOT SET ITS OWN `lock_timeout` (at most 5 s) AND
// `statement_timeout` before its first statement, so no migration can queue a live show's Takes
// behind a lock (FIRST_TIMED_MIGRATION says why the file, and not this script, has to set them). A
// push that fails on that lock timeout (SQLSTATE 55P03) is retried twice, then reported as what it
// is: nothing in that file applied, and the next landing tries again.
//
// Overriding is per-version and explicit: `--allow 0052` says "I read 0052 and I accept what it
// does". There is no blanket override, because a blanket override is the old rule again.
//
// A LIVE-PATH MIGRATION WAITS FOR A QUIET WINDOW. One that touches the contract renderers and
// operator pages hold open for hours (LIVE_PATH_PREFIX says what that is) applies on its own only
// when no production is on air (QUIET_WINDOW_SQL says what that is). Otherwise it is HELD, with every
// later file that touches what it touches (liveHold); the other files apply past it, and the next
// landing, or the retry every 30 minutes (.github/workflows/held-retry.yml), tries again; `--live 0068` applies it at once, after printing who is live. A hold is not a
// failure (exit 0 with a warning) until it is a day old or an ordinary migration waits with it; then
// it exits 1, so the post-land run goes red and a person sees it.
//
// A CLEANUP ALSO WAITS FOR ITS PROOF: a file that removes something clients once called is held until
// nothing running can still call it (scripts/cleanup-proof.mjs), whatever the window says.
//
// WHAT IT IS NOT, stated so nobody reads more into a green run than is there. This guard is about
// LOSS, not about EXPOSURE. A migration that grants a client role new reach, or replaces a
// SECURITY DEFINER function's body, or adds a permissive policy, is applied without comment - those
// are product decisions written in SQL, and refusing every one of them would make the override
// routine, which is how a guard stops meaning anything. Exposure has its own guards, offline and in
// the build: `scripts/client-grants-migration.test.mjs` (a policy that admits a role no migration
// granted), `scripts/definer-grants.test.mjs` (a definer function that ships with the bootstrap's
// EXECUTE grant), and `npm run check:advisors` against the live project. A `select some_function()`
// is likewise taken at face value; what a function does when called is not visible in the statement
// that calls it.
//
// It also refuses to push onto a DRIFTED ledger. `supabase db push` keys each migration by the
// four-digit version in its filename; an MCP `apply_migration` or an SQL-editor paste records a
// generated timestamp instead, and the damage stays invisible until the next push (supabase/AGENTS.md).
// A remote version that is not four digits, or a remote version with no file on disk, stops
// everything here rather than at the half-applied point.
//
// PROOF, NOT ASSERTION. It snapshots the grant matrix, the columns, the policies and the ledger
// BEFORE and AFTER, and prints the difference. "Applied cleanly" is the CLI's opinion; the diff is
// the evidence. For a grants-only migration the expected diff is a specific set of privileges and
// exactly one ledger row - anything else is a finding.
//
//   npm run db:push                  # plan, refuse if anything is dangerous, otherwise apply
//   npm run db:push -- --dry-run     # plan and snapshot only; never writes
//   npm run db:push -- --allow 0052  # apply, accepting 0052's dangerous statements by name
//   npm run db:push -- --live 0068   # apply live-path 0068 now, even with a production live
//   npm run db:push -- --json        # one JSON object, for a caller that wants the plan
//   npm run db:push -- --ref <ref>   # a DIFFERENT project: staging, rather than production
//
// The target is the project `VITE_SUPABASE_URL` names - deliberately NOT the Supabase CLI's own
// link state, which is per-checkout and untracked, so a worktree linked to staging cannot make this
// quietly answer about the wrong database. `--ref` names another project outright, and
// `SUPABASE_PROJECT_REF` does the same through the environment (the escape hatch
// scripts/supabase-advisors.mjs offers). The FLAG exists because the environment form is not
// portable: `VAR=x npm run …` is a shell-ism PowerShell does not have, and the machine this runs
// on is a Windows laptop - so a refusal that tells a person how to re-run it by hand has to print
// something they can paste.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

import { cleanupProof, newCleanupProblems, PROOF_DAYS, productionCommit, readRunning, repository, rollbackFloor, sourceProblems } from './cleanup-proof.mjs';
import { EMPTY as NO_CLIENT, liveSurface } from './live-surface.mjs';
import { RETRY_TITLE, SETTLED_TITLE } from './migration-notices.mjs';
import { ambientEnv } from './read-dotenv.mjs';
import { productionRef } from './supabase-projects.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = resolve(ROOT, 'supabase/migrations');
const API_TIMEOUT_MS = 30_000;

// ── Lexing ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Split a migration into statements, respecting everything in PostgreSQL that can contain a
 * semicolon: line comments, NESTED block comments, single-quoted strings (with `''` and, after an
 * `E` prefix, backslash escapes), quoted identifiers, and dollar-quoted bodies with arbitrary tags.
 *
 * A naive `text.split(';')` would cut every `do $$ ... ; ... $$` block into pieces and then classify
 * the pieces, which is the one way this guard could report "safe" about a statement it never saw
 * whole. Each statement is returned with its 1-based index and its source line, so a refusal can
 * point at the file.
 */
export function splitStatements(text) {
  const statements = [];
  let start = 0;
  let line = 1;
  let startLine = 1;
  let i = 0;

  const push = (end) => {
    const raw = text.slice(start, end);
    if (raw.trim()) statements.push({ raw, index: statements.length + 1, line: startLine });
    start = end + 1;
    startLine = line;
  };

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];

    if (ch === '\n') {
      line++;
      if (start === i) startLine = line; // leading blank lines belong to the next statement
      i++;
      continue;
    }

    if (ch === '-' && next === '-') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < text.length && depth > 0) {
        if (text[i] === '/' && text[i + 1] === '*') { depth++; i += 2; continue; }
        if (text[i] === '*' && text[i + 1] === '/') { depth--; i += 2; continue; }
        if (text[i] === '\n') line++;
        i++;
      }
      continue;
    }

    if (ch === "'") {
      const escaped = /[eE]$/.test(text.slice(Math.max(0, i - 1), i));
      i++;
      while (i < text.length) {
        if (text[i] === '\n') line++;
        if (escaped && text[i] === '\\') { i += 2; continue; }
        if (text[i] === "'") {
          if (text[i + 1] === "'") { i += 2; continue; }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    if (ch === '"') {
      i++;
      while (i < text.length) {
        if (text[i] === '\n') line++;
        if (text[i] === '"') {
          if (text[i + 1] === '"') { i += 2; continue; }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    if (ch === '$') {
      const tag = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(text.slice(i));
      // `$1` in a plpgsql body and `$` in an operator are not dollar quotes; only a complete
      // `$tag$` opens one, and the same tag closes it.
      if (tag) {
        const close = text.indexOf(tag[0], i + tag[0].length);
        const end = close === -1 ? text.length : close + tag[0].length;
        line += (text.slice(i, end).match(/\n/g) || []).length;
        i = end;
        continue;
      }
    }

    if (ch === ';') {
      push(i);
      i++;
      continue;
    }

    i++;
  }
  push(text.length);
  return statements;
}

/**
 * A statement reduced to what the rules may look at: comments gone, string contents blanked,
 * whitespace collapsed and text lowercased. Readers comparing exact object identities can retain
 * quoted identifiers with their original case. Dollar-quoted bodies are lifted into `bodies`
 * rather than blanked, because a `do $$ begin drop table x; end $$` executes its body and a trigger
 * function's body executes later - both have to be scanned, and neither is visible in `code`.
 */
export function normalize(raw, { preserveQuotedIdentifiers = false } = {}) {
  let code = '';
  const bodies = [];
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (ch === '-' && next === '-') {
      while (i < raw.length && raw[i] !== '\n') i++;
      code += ' ';
      continue;
    }
    if (ch === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < raw.length && depth > 0) {
        if (raw[i] === '/' && raw[i + 1] === '*') { depth++; i += 2; continue; }
        if (raw[i] === '*' && raw[i + 1] === '/') { depth--; i += 2; continue; }
        i++;
      }
      code += ' ';
      continue;
    }
    if (ch === "'") {
      const escaped = /[eE]$/.test(code);
      i++;
      while (i < raw.length) {
        if (escaped && raw[i] === '\\') { i += 2; continue; }
        if (raw[i] === "'") {
          if (raw[i + 1] === "'") { i += 2; continue; }
          i++;
          break;
        }
        i++;
      }
      code += "''";
      continue;
    }
    if (ch === '"') {
      const start = i;
      let ident = '';
      i++;
      while (i < raw.length) {
        if (raw[i] === '"') {
          if (raw[i + 1] === '"') { ident += '"'; i += 2; continue; }
          i++;
          break;
        }
        ident += raw[i];
        i++;
      }
      // A quoted identifier keeps its text: `alter table "documents" drop column "x"` must read
      // exactly like the unquoted form to the rules below.
      code += preserveQuotedIdentifiers ? raw.slice(start, i) : ident;
      continue;
    }
    if (ch === '$') {
      const tag = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(raw.slice(i));
      if (tag) {
        const close = raw.indexOf(tag[0], i + tag[0].length);
        const end = close === -1 ? raw.length : close;
        bodies.push(raw.slice(i + tag[0].length, end));
        code += ' $body$ ';
        i = close === -1 ? raw.length : end + tag[0].length;
        continue;
      }
    }
    code += ch;
    i++;
  }
  return {
    code: preserveQuotedIdentifiers
      ? code.replace(/"(?:[^"]|"")*"|\s+|[^"\s]+/g, (part) => {
        if (part.startsWith('"')) return part;
        return part.trim() ? part.toLowerCase() : ' ';
      }).trim()
      : code.replace(/\s+/g, ' ').trim().toLowerCase(),
    // A body is normalized the same way, minus its own nesting: prose in a body's comment reads
    // exactly like SQL to a regex, and `raise exception 'we do not drop tables'` is not a DROP.
    bodies: bodies.map((b) => normalize(b).code),
  };
}

// ── Rules ────────────────────────────────────────────────────────────────────────────────────────

/**
 * `public.documents`, `"documents"` and `documents(uuid, text)` all name the same thing to the rules.
 *
 * Trimming FIRST is load-bearing: in `revoke all on public.a, public.b` every object after the comma
 * arrives with a leading space, and a `public.` prefix that survives it makes the name miss what the
 * migration created - which turns a same-migration lock-down into a refusal.
 */
const bareName = (name) => name.trim().replace(/^public\./, '').replace(/\(.*$/, '').trim();

/** Split on commas outside parentheses and brackets (`array['a','b']` is one default). */
const splitTopLevel = (list) => {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of list) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { parts.push(current); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
};

/** Split a comma-separated object list without cutting inside an argument list: a function is named
 *  `f(uuid, text)`, and splitting that on commas invents two objects called `uuid` and `text)`. */
function splitObjects(list) {
  return splitTopLevel(list).map((p) => bareName(p)).filter(Boolean);
}

/**
 * Objects a migration brings into existence, by name.
 *
 * Two rules lean on this, for the same reason. A REVOKE on an object this migration created takes
 * nothing away - it did not exist a statement ago, so no privilege can be in use. And a DROP of an
 * object this migration also creates is a REPLACEMENT, not a removal: `drop trigger if exists x …;
 * create trigger x …` and `drop constraint … ; add constraint …` are how a migration redefines
 * something that has no `create or replace`, and net they change nothing about what exists. A table
 * is the exception, because its rows do not come back: see `ownTables`.
 */
function createdObjects(statements) {
  const created = new Set();
  const patterns = [
    /\bcreate\s+(?:or\s+replace\s+)?(?:unique\s+)?(?:materialized\s+)?(?:table|function|procedure|view|index|sequence|type|schema|publication)\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?([\w.]+)/g,
    /\bcreate\s+(?:or\s+replace\s+)?(?:constraint\s+)?trigger\s+([\w.]+)/g,
    /\bcreate\s+policy\s+([\w.]+)/g,
    /\badd\s+constraint\s+([\w.]+)/g,
  ];
  for (const { code } of statements) {
    for (const re of patterns) {
      let m;
      re.lastIndex = 0;
      while ((m = re.exec(code))) created.add(bareName(m[1]));
    }
  }
  return created;
}

/** The tables a `drop table` names. */
const DROPPED_TABLES = /^drop\s+table\s+(?:if\s+exists\s+)?([^;]+?)(?:\s+(?:cascade|restrict))?\s*(?:;|$)/;

/** The tables `statements` create that `earlier` files did not, by each name a drop may use: dropping
 *  one of these loses nothing. A temporary table never answers to `public.`, and a dropped one is no
 *  longer there to answer: the next drop of its name reaches the permanent table. */
function ownTables(statements, earlier) {
  const own = new Set();
  for (const { code } of statements) {
    const dropped = DROPPED_TABLES.exec(code || '');
    if (dropped) for (const t of dropped[1].split(',')) for (const n of [bareName(t), `public.${bareName(t)}`, `pg_temp.${bareName(t)}`]) own.delete(n);
    const m = /^create (?:unlogged |((?:global |local )?temp(?:orary)? ))?table (?:if not exists )?([\w.]+)/.exec(code || '');
    if (!m) continue;
    const name = bareName(m[2]);
    if (m[1]) own.add(name).add(name.startsWith('pg_temp.') ? name : `pg_temp.${name}`);
    else if (!earlier.has(name)) own.add(name).add(`public.${name}`);
  }
  return own;
}

/** `drop default` / `drop not null` / `drop identity` relax a column constraint and remove no
 *  object, so they are not in the DROP class at all. */
const KEPT_AFTER_DROP = /^\s*(?:default|not\s+null|identity|expression|generated)\b/;

/** The name a DROP names, skipping the object keyword and `if exists`. */
const DROPPED_NAME = /^\s*(?:table|column|schema|function|procedure|view|materialized\s+view|index|trigger|policy|constraint|type|sequence|extension|role|database|publication|domain|rule)?\s*(?:if\s+exists\s+)?([\w."]+)/;

const DANGER_RULES = [
  {
    id: 'truncate',
    why: 'TRUNCATE empties a table and cannot be rolled back into existence by a later migration',
    test: (code) => /\btruncate\b/.test(code),
  },
  {
    id: 'delete',
    why: 'DELETE FROM removes rows',
    test: (code) => {
      const deleted = [...code.matchAll(/\bdelete\s+from\s+([\w.]+)/g)].map((m) => bareName(m[1]));
      if (!deleted.length) return false;
      // A self-check that inserts a throwaway row, calls the thing and deletes the row again is
      // the shape supabase/AGENTS.md asks for ("a self-check proves SHAPE, never behaviour - so
      // CALL the thing"). Deleting from a table the same block just inserted into is that shape.
      const inserted = new Set([...code.matchAll(/\binsert\s+into\s+([\w.]+)/g)].map((m) => bareName(m[1])));
      return deleted.some((table) => !inserted.has(table));
    },
  },
  {
    id: 'column-type',
    why: 'ALTER COLUMN ... TYPE rewrites every row and can fail or lose precision on live data',
    test: (code) => /\balter\s+column\s+[\w"]+\s+(?:set\s+data\s+)?type\b/.test(code),
  },
  {
    id: 'rename',
    why: 'a RENAME breaks every caller that still uses the old name, silently and immediately',
    test: (code) => /\brename\b/.test(code),
  },
  {
    id: 'disable-rls',
    why: 'DISABLE ROW LEVEL SECURITY turns a table\'s only row boundary off',
    test: (code) => /\bdisable\s+row\s+level\s+security\b/.test(code),
  },
  {
    id: 'owner',
    why: 'OWNER TO changes who a SECURITY DEFINER function runs as',
    test: (code) => /\bowner\s+to\b/.test(code),
  },
  {
    id: 'alter-database',
    why:
      'ALTER DATABASE sets something `supabase db reset` does NOT wipe, so it survives every ' +
      'reset and quietly does a later fix\'s work for it (supabase/AGENTS.md)',
    test: (code) => /\balter\s+database\b/.test(code),
  },
  {
    id: 'drop',
    why: 'DROP removes an object this migration does not put back',
    test: (code, ctx) => {
      const re = /\bdrop\b/g;
      let m;
      while ((m = re.exec(code))) {
        const rest = code.slice(m.index + 4);
        if (KEPT_AFTER_DROP.test(rest)) continue;
        const tables = DROPPED_TABLES.exec(`drop${rest}`);
        if (tables) {
          if (tables[1].split(',').every((t) => ctx.ownTables.has(t.trim()))) continue;
          return true;
        }
        const named = DROPPED_NAME.exec(rest);
        if (named && ctx.created.has(bareName(named[1]))) continue;
        return true;
      }
      return false;
    },
  },
  {
    // Not a loss but an apply that fails, found here so it fails the build instead of the landing.
    id: 'concurrently-in-batch',
    why:
      'the Supabase CLI runs a statement outside the file\'s transaction only when it starts with ' +
      '`create [unique] index concurrently` or `reindex ... concurrently`; any other CONCURRENTLY ' +
      '(`drop index concurrently`, one inside a DO block) runs inside it, where Postgres refuses it ' +
      '(supabase/AGENTS.md, "A concurrent statement runs on its own")',
    test: (code) => /\bconcurrently\b/.test(code) && !CONCURRENTLY_APPLIES.test(code),
  },
];

/**
 * The statements that may say CONCURRENTLY. The first two are the ones the CLI runs on their own,
 * outside the file's transaction, matched at the start of a top-level statement as its splitter
 * reads it (read from CLI 2.111; its list also holds `vacuum`, `alter system` and `cluster`, which
 * no migration here uses). `refresh materialized view concurrently` is not on the CLI's list and
 * needs not be: Postgres allows that one in a transaction.
 */
const CONCURRENTLY_APPLIES =
  /^\s*(?:create\s+(?:unique\s+)?index\s+concurrently\b|reindex\b.*\sconcurrently\b|refresh\s+materialized\s+view\b)/;

/** Rules that judge what a statement does to the SCHEMA, as opposed to what it does to rows. Only
 *  these are applied to a function body: `create function` does not run its body, so a retention
 *  cron that deletes old rows is future behaviour, not something this push removes. A `do $$ … $$`
 *  block runs NOW, so every rule applies to it. */
const DDL_RULE_IDS = new Set(['truncate', 'column-type', 'rename', 'disable-rls', 'owner', 'alter-database', 'drop']);

/** Statement verbs this may apply unattended. Anything outside the list is UNKNOWN, which refuses. */
const SAFE_VERBS = [
  /^create\b/,
  /^alter\s+(table|function|procedure|index|sequence|type|schema|extension|publication|policy|trigger|view|default\s+privileges)\b/,
  /^comment\s+on\b/,
  /^grant\b/,
  // A DROP only reaches this list when the danger rule above already cleared it - which happens in
  // exactly one case: the same migration creates the object back. That is the drop-and-recreate
  // idiom for a trigger, a policy or a constraint, none of which has a `create or replace`.
  /^drop\b/,
  /^insert\s+into\b/,
  /^update\b/,
  /^do\b/,
  /^select\b/,
  /^with\b/,
  /^set\b/,
  /^reset\b/,
  /^begin\b/,
  /^commit\b/,
  /^analyze\b/,
  /^vacuum\b/,
];

/**
 * Which roles a REVOKE takes a privilege away from, and which objects it takes it from.
 *
 * The distinction that makes unattended revokes tolerable at all: the fourteen tables added from
 * 0010 on all say `revoke all ... from public, anon, authenticated` immediately after creating
 * themselves. That is the standard lock-down idiom and it removes nothing, because the object is
 * one statement old. A revoke naming an object from an EARLIER migration is the other thing
 * entirely - it withdraws a privilege something live may be using - and that is what stops here.
 */
function revokeTargets(code) {
  const m = /^revoke\s+(?:grant\s+option\s+for\s+)?(.+?)\s+on\s+(.+?)\s+from\s+(.+?)\s*$/.exec(code);
  if (!m) return null;
  const [, privileges, target, roles] = m;
  // `on all tables in schema public` cannot be limited to this migration's own objects.
  if (/\ball\s+\w+\s+in\s+schema\b/.test(target)) return { privileges, objects: null, roles };
  const objects = splitObjects(target.replace(/^(table|function|procedure|schema|sequence|routine|type|database)\s+/, ''));
  return { privileges, objects, roles };
}

/**
 * Classify ONE statement against a set of objects the same migration creates, and the tables it made
 * itself before this statement (`ownTables`).
 * Returns `{ verdict: 'safe' | 'dangerous' | 'unknown', reasons: [{ id, why }] }`.
 */
export function classifyStatement(raw, created = new Set(), own = new Set()) {
  const { code, bodies } = normalize(raw);
  if (!code) return { verdict: 'safe', reasons: [], code };

  if (code.startsWith('revoke')) {
    const target = revokeTargets(code);
    if (!target) {
      return { verdict: 'unknown', reasons: [{ id: 'revoke', why: 'a REVOKE this could not parse' }], code };
    }
    if (target.objects && target.objects.every((o) => created.has(o))) {
      return { verdict: 'safe', reasons: [], code };
    }
    const named = target.objects ? target.objects.join(', ') : 'every object in the schema';
    return {
      verdict: 'dangerous',
      reasons: [{
        id: 'revoke',
        why: `withdraws "${target.privileges}" from ${target.roles} on ${named}, which this migration did not create`,
      }],
      code,
    };
  }

  const ctx = { created, ownTables: own };
  const reasons = [];
  const scan = (text, rules, where) => {
    for (const rule of rules) {
      if (rule.test(text, ctx) && !reasons.some((r) => r.id === rule.id)) {
        reasons.push({ id: rule.id, why: where ? `${rule.why} (inside ${where})` : rule.why });
      }
    }
  };
  scan(code, DANGER_RULES, '');
  // A dollar-quoted body is SQL this push is responsible for and it never appears in `code`. A
  // `do $$ … $$` block executes NOW, so it faces every rule; a function body executes later, so it
  // faces only the ones about the schema (see DDL_RULE_IDS).
  const bodyRules = code.startsWith('do ') || code === 'do' ? DANGER_RULES : DANGER_RULES.filter((r) => DDL_RULE_IDS.has(r.id));
  for (const body of bodies) scan(body, bodyRules, 'a dollar-quoted body');
  if (reasons.length) return { verdict: 'dangerous', reasons, code };

  if (!SAFE_VERBS.some((re) => re.test(code))) {
    return {
      verdict: 'unknown',
      reasons: [{ id: 'unrecognised', why: 'not a statement shape this guard knows how to judge' }],
      code,
    };
  }
  return { verdict: 'safe', reasons: [], code };
}

// ── Session timeouts ─────────────────────────────────────────────────────────────────────────────

/**
 * EVERY MIGRATION FROM THIS VERSION ON SETS ITS OWN `lock_timeout` AND `statement_timeout`.
 *
 * Why: a statement that needs a strong lock (an `alter table`, a trigger, a policy) queues behind
 * any open reader, and every Take on air then queues behind IT. Measured on a preview branch
 * (docs/PLAYOUT_ISOLATION_RESEARCH.md §5.3): an instant `add column` on `control_events` behind a
 * 12 s reader failed 12 of 38 sends; with `set lock_timeout = '2s'` it gave up after 2.2 s and none
 * failed.
 *
 * Why IN THE FILE rather than applied from outside: nothing outside reaches the CLI's session.
 * `supabase db push --linked` (2.111) ignores `PGOPTIONS` and a `PGSERVICEFILE` service, runs
 * `RESET ALL` before each file, and on a hosted project logs in as `cli_login_postgres`, whose own
 * defaults are `lock_timeout = 0` and `statement_timeout = 2min` (all measured on a preview branch,
 * 2026-09-29). A `set` at the top of the file applies to exactly that file, because the CLI runs
 * each file in one transaction, and it travels with the SQL to every other route that runs it.
 *
 * The exception is a statement Postgres refuses inside a transaction or a pipeline. The CLI (2.111)
 * commits what came before `create index concurrently` (also `reindex ... concurrently`, `vacuum`,
 * `alter system`, `cluster`; NOT `drop index concurrently`, which still fails inside the batch), runs
 * that statement alone, then runs the rest of the file with its ledger row in one transaction, all on
 * one session, so the file's `set`s still cover every part (measured: 0074's build timed out on the
 * lock_timeout its first step set). A failure after the first step leaves that step applied with
 * no ledger row, so such a file must be safe to run again from its top. 0074 is the worked example.
 * How to write such a file so every path runs it, a local reset included: supabase/AGENTS.md, "A
 * concurrent statement runs on its own", which the `concurrently-in-batch` rule enforces.
 *
 * Older files are exempt: they are applied everywhere already.
 */
export const FIRST_TIMED_MIGRATION = '0068';
/** The longest `lock_timeout` a migration may set without `--allow`: longer is a queue again. */
export const MAX_LOCK_TIMEOUT_MS = 5000;

const GUC_UNITS_MS = { us: 0.001, ms: 1, s: 1000, min: 60_000, h: 3_600_000, d: 86_400_000 };

/** A Postgres time setting in milliseconds; a bare number is milliseconds. null if unreadable. */
export function timeoutMs(value) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(us|ms|s|min|h|d)?\s*$/i.exec(value);
  return m ? Number(m[1]) * GUC_UNITS_MS[(m[2] || 'ms').toLowerCase()] : null;
}

/**
 * The timeouts a migration sets before its first real statement: the leading run of `set`
 * statements only, because a `set lock_timeout` after the `alter table` protects nothing.
 */
export function leadingTimeouts(statements) {
  const found = {};
  for (const { raw } of statements) {
    const text = raw.replace(/^(?:\s|--[^\n]*|\/\*[\s\S]*?\*\/)*/, '');
    if (!/^set\s/i.test(text)) break;
    const m = /^set\s+(?:session\s+|local\s+)?(lock_timeout|statement_timeout)\s*(?:=|to)\s*'?([^';]*?)'?\s*$/i.exec(text.trim());
    if (m) found[m[1].toLowerCase()] = m[2].trim();
  }
  return found;
}

/** The refusal for a migration from FIRST_TIMED_MIGRATION on, or null when it sets both. */
function missingTimeouts(version, statements) {
  if (!/^[0-9]+$/.test(version) || version < FIRST_TIMED_MIGRATION) return null;
  const set = leadingTimeouts(statements);
  const problems = [];
  const lock = set.lock_timeout === undefined ? null : timeoutMs(set.lock_timeout);
  if (set.lock_timeout === undefined) problems.push('sets no lock_timeout before its first statement');
  else if (!lock || lock > MAX_LOCK_TIMEOUT_MS) {
    problems.push(`sets lock_timeout = '${set.lock_timeout}', and anything but 1ms to ${MAX_LOCK_TIMEOUT_MS / 1000}s lets a statement queue behind a reader with every Take behind it`);
  }
  if (set.statement_timeout === undefined) problems.push('sets no statement_timeout before its first statement');
  else if (!timeoutMs(set.statement_timeout)) {
    problems.push(`sets statement_timeout = '${set.statement_timeout}', which is no bound at all; a long backfill states how long instead`);
  }
  if (!problems.length) return null;
  return {
    id: 'timeouts',
    why:
      `${problems.join(', and ')}. Start the file with \`set lock_timeout = '2s';\` and ` +
      "`set statement_timeout = '30s';` (a longer statement_timeout is the file's own override, for a " +
      'real backfill). supabase/AGENTS.md, "Every migration sets its own timeouts"',
  };
}

/**
 * FROM THIS VERSION ON, A LARGE FILE LEAVES THE LEDGER INSERT ROOM TO ARRIVE. After a file's last
 * statement the CLI sends an insert that carries the whole file's text into its ledger. The insert
 * runs under the file's last `statement_timeout`, and Postgres starts that clock at the insert's
 * first bytes. A TCP connection that sat idle through a self-check sends about 14.5 KB (ten segments)
 * and then waits a network round trip before it sends the rest, so a larger insert under 30 ms fails
 * whenever the database is further away than that, and a retry meets the same wait. 0164 first
 * shipped at 55 KB with a 30 ms ending and failed every production push (#3677). Measured with CLI
 * 2.111.0 and 100 ms of delay: 8 KB applied, 16 KB and up did not. A local stack on Docker Desktop
 * for Windows has no distance and still waits about 40 ms there: 13 KB took 1 ms, 16 KB 43 ms. The
 * older files that end short (0075, 0139, 0140, 0142, 0143) are applied and never edited, so a
 * local stack and a new hosted project apply copies with room added (withLedgerRoom).
 */
export const FIRST_LEDGER_ROOM_MIGRATION = '0164';
/** The largest file that may end under a statement_timeout shorter than LEDGER_ROOM_MS: it fits that
 *  first send, with room for the quoting the insert adds. */
export const LEDGER_SHORT_MAX_BYTES = 12_000;
/** The shortest last statement_timeout that leaves a larger file's ledger insert room. */
export const LEDGER_ROOM_MS = 1000;

/** The size and last statement_timeout of a file whose ledger insert has no room, or null. */
function shortLedger(statements, text) {
  const bytes = Buffer.byteLength(text);
  if (bytes <= LEDGER_SHORT_MAX_BYTES) return null;
  let last = Infinity;
  for (const { raw, code } of statements) {
    for (const [name, ms] of timeoutSettings(raw, code) ?? []) if (name === 'statement_timeout') last = ms;
  }
  return last >= LEDGER_ROOM_MS ? null : { bytes, last };
}

/** The text a local stack or a new hosted project (scripts/new-project.mjs) applies: a file whose
 *  ledger insert has no room gets a last statement_timeout that covers only that insert; any other
 *  file is returned as it is. Never for a project in use: there the short ending bounds how long a
 *  live table stays locked. */
export function withLedgerRoom(text) {
  return shortLedger(splitStatements(text), text) ? `${text}\nset statement_timeout = '${LEDGER_ROOM_MS}ms';\n` : text;
}

/** The refusal for a large file that ends under a short statement_timeout, or null. */
function missingLedgerRoom(version, statements, text) {
  if (!/^[0-9]+$/.test(version) || version < FIRST_LEDGER_ROOM_MIGRATION) return null;
  const short = shortLedger(statements, text);
  if (!short) return null;
  const { bytes, last } = short;
  return {
    id: 'ledger-room',
    why:
      `ends under statement_timeout = ${last} ms, and the CLI's ledger insert, which carries all ${bytes} bytes of ` +
      `this file over the network, runs under it. Above ${LEDGER_SHORT_MAX_BYTES} bytes the last statement_timeout is at ` +
      `least ${LEDGER_ROOM_MS / 1000}s; if the file locks a live-path table, put that lock in its own small file. ` +
      'supabase/AGENTS.md, "A large file leaves the ledger insert room"',
  };
}

// ── The live-path class ──────────────────────────────────────────────────────────────────────────

/**
 * THE LIVE-PATH CONTRACT: what renderers and operator pages hold open for hours without reloading
 * (supabase/AGENTS.md, "Live-path migrations wait for a quiet window"). A migration that changes it
 * can hurt a show already on air even when it loses nothing: 0056 redefined `control_send_many` and
 * silently dropped the `live_cue` mirror, a changed signature failed every send from open pages,
 * and 0066 revoked a read three hours after 0064 while renderers still depended on it
 * (docs/PLAYOUT_ISOLATION_RESEARCH.md §5.3, §11).
 *
 * - every table and function in `public` whose name starts with `control_`: the RPCs the pages call
 *   (`control_send_many`, `control_show_by_slug`, `control_output_*`, `control_tail`, …), the
 *   functions and triggers behind them, and the tables they read and write (`control_shows`,
 *   `control_events`, and `control_heads` or whatever comes next under the same prefix);
 * - `realtime.messages`, whose policies admit the `cmd-`, `log-`, `live-` and `seq-` topics;
 * - the predicates the policies on those tables call and the trigger functions they share
 *   (`set_updated_at`, and `production_authoring_guard` from 0115, which a control_shows trigger
 *   and two others call). These
 *   are named everywhere else too, so only a statement ABOUT them counts (defining, dropping,
 *   altering, granting or revoking the function), not every policy that calls one.
 *
 * That is the SERVER HALF. The CLIENT HALF is derived (scripts/live-surface.mjs, spec L1): every
 * function, table and topic the live pages call, now or anywhere in main's history, joins with no
 * edit here. A client function counts like the server functions above, by a statement about it; a
 * client table only where the statement acts on it (after `table`, `into`, `update`, `delete from`,
 * `references`, `truncate` or `view`, or the `on` of a policy, trigger, index, rule, grant or
 * revoke head), since policies and bodies everywhere read tables such as `teams`. Any client name
 * in a `drop`, `grant` or `revoke` counts, wherever it stands in the list.
 * Files before FIRST_LIVE_SAFE_MIGRATION were written before the client half: for them the header
 * rule counts the server half only (livePathProblem), while the hold counts both.
 */
export const LIVE_PATH_PREFIX = 'control_';
export const LIVE_PATH_SERVER_TABLES = ['realtime.messages'];
export const LIVE_PATH_SERVER_FUNCTIONS = ['is_suspended', 'feature_denied', 'is_team_member', 'set_updated_at', 'production_authoring_guard'];
/** The client half in force (scripts/live-surface.mjs), and the server and client halves together. */
let liveClient = NO_CLIENT;
export let LIVE_PATH_TABLES = LIVE_PATH_SERVER_TABLES;
export let LIVE_PATH_FUNCTIONS = LIVE_PATH_SERVER_FUNCTIONS;
/** Files from this version on must declare the class; older ones are applied everywhere already. */
export const FIRST_LIVE_PATH_MIGRATION = '0068';
/** How recent a renderer heartbeat or an operator command must be to count (QUIET_WINDOW_SQL). */
export const QUIET_MINUTES = 10;
/** A hold older than this turns the post-land run red, the channel a refusal already uses. */
export const HOLD_ALARM_HOURS = 24;
/** The same for a cleanup, which waits out its proof's two weeks first. */
export const CLEANUP_ALARM_DAYS = PROOF_DAYS + 7;

/** Statement verbs that change the contract or take a lock on it. `select`, `do`, `set` and
 *  `comment` do neither; a `do` block's body is not scanned here (dynamic DDL is not a shape this
 *  repository writes). */
const LIVE_PATH_VERBS = /^(?:create|alter|drop|grant|revoke|insert|update|delete|truncate)\b/;
const alternation = (names) => (names.length ? names.map((n) => n.replace('.', '\\.')).join('|') : '(?!)');
let LIVE_PATH_NAME;
let CLIENT_ON; // a client table after the `on` of a policy, trigger, index, rule, grant or revoke head
let CLIENT_LISTED; // a client name or live function in a drop, grant or revoke, whose object lists run on

/** Is this name in the server half (an old file's header rule counts only these)? */
export const isServerLiveName = (name) => name.startsWith(LIVE_PATH_PREFIX) || LIVE_PATH_SERVER_TABLES.includes(name) || LIVE_PATH_SERVER_FUNCTIONS.includes(name);

/** The live-path objects one normalized statement changes or locks, or [] when it touches none. */
export function livePathNames(code) {
  if (!LIVE_PATH_VERBS.test(code)) return [];
  const names = new Set();
  for (const m of code.matchAll(LIVE_PATH_NAME)) names.add(m.slice(1).find(Boolean));
  const on = CLIENT_ON.exec(code);
  if (on) names.add(on[1]);
  if (/^(?:drop|grant|revoke)\b/.test(code)) for (const m of code.matchAll(CLIENT_LISTED)) names.add(m[1]);
  return [...names];
}

/** What the `-- live-path: <what it changes>` line in the file's leading comment says, or null.
 *  From FIRST_LIVE_SAFE_MIGRATION on the line also names its kind (livePathKind). */
export function livePathHeader(text) {
  return livePathKind(text)?.what ?? null;
}

/** What the build refuses about a file's live-path declaration, or null. Pure; the test runs it
 *  over the real folder, so a missing or stale header fails before anything lands. */
export function livePathProblem(migration) {
  const { version, livePath } = migration;
  if (!/^[0-9]+$/.test(version) || version < FIRST_LIVE_PATH_MIGRATION) return null;
  // A file written before the client half was derived answers for the server half only.
  const owed = version < FIRST_LIVE_SAFE_MIGRATION ? livePath.statements.filter((s) => s.names.some(isServerLiveName)) : livePath.statements;
  if (owed.length && !livePath.declared) {
    const first = owed[0];
    return (
      `changes the live-path contract (${first.names.join(', ')} at line ${first.line}) but does not ` +
      `say so: add \`-- live-path${version >= FIRST_LIVE_SAFE_MIGRATION ? ' add|change|cleanup' : ''}: <what it changes on the live path>\` to its header comment ` +
      '(supabase/AGENTS.md, "Live-path migrations wait for a quiet window")'
    );
  }
  if (livePath.declared && !livePath.statements.length) {
    return 'declares `-- live-path:` but no statement touches a live-path object; remove the stale line';
  }
  return null;
}

// ── The live-path lock gate (L3, AC-3's static half) ─────────────────────────────────────────────

/**
 * FROM THIS VERSION ON, A LIVE-PATH FILE HOLDS A TAKE FOR 200 MS AT MOST (docs/work-specs/
 * live-safe-migrations/spec.md, L3 and AC-3). The live functions give up on their own locks after
 * 250 ms (`control_send_seq` on `control_events`, the frame trigger on `realtime.messages`, 0071),
 * so a migration that made one wait that long would fail a Take or drop a frame. Older files are
 * grandfathered: #3048 measured 0132 to 0135 well inside the bound, and they are applied everywhere.
 *
 * The *tail* of a file is everything from the first statement that locks an existing live-path
 * table at SHARE or stronger (a mode a client's read or write waits for) to its commit; a client
 * waits at most for the tail. Every lock wait happens inside some statement's
 * `statement_timeout`, so the tail's bound is the sum of the `statement_timeout`s in force at its
 * statements, the CLI's ledger insert included.
 */
export const FIRST_LIVE_SAFE_MIGRATION = '0136';
/** The longest `lock_timeout` a live-path file may run a statement under (outside a concurrent
 *  index build's own statement). */
export const LIVE_LOCK_TIMEOUT_MS = 100;
/** The longest a tail may hold, before the live functions' own lock timeouts are counted. */
export const LIVE_TAIL_BUDGET_MS = 200;
/** How far below the shortest live-function lock timeout a tail must stay (the commit's own time). */
export const LIVE_MARGIN_MS = 50;

/**
 * The shortest `lock_timeout` a function defined in `texts` (the migrations) sets for itself:
 * `set_config('lock_timeout', …)` in a body or a `set lock_timeout` clause on the function. Read
 * only from `create function` and `alter function` statements, so a migration's own top-level settings do not count, and
 * over every definition, current or replaced, so a shorter one tightens the gate by itself and a
 * replaced one never loosens it. One floor for every table, which is stricter than the spec's
 * per-table rule. Returns Infinity when no function sets one.
 */
export function liveFunctionLockFloor(texts) {
  let floor = Infinity;
  for (const text of texts) {
    for (const { raw } of splitStatements(text)) {
      if (!/^(?:create (?:or replace )?|alter )(?:function|procedure)\b/.test(normalize(raw).code)) continue;
      const values = [
        ...raw.matchAll(/set_config\s*\(\s*'lock_timeout'\s*,\s*'([^']*)'/gi),
        ...raw.matchAll(/\bset\s+(?:local\s+)?lock_timeout\s*(?:=|to)\s*(?:'([^']*)'|([\w.]+))/gi),
      ];
      for (const [, quoted, bare] of values) {
        const ms = timeoutMs(quoted ?? bare);
        if (ms) floor = Math.min(floor, ms);
      }
    }
  }
  return floor;
}

/** The tail budget for a lock floor: 200 ms, or the floor less the margin when that is tighter. */
export const liveTailBudget = (floorMs) => Math.min(LIVE_TAIL_BUDGET_MS, floorMs - LIVE_MARGIN_MS);

const MODE_RANK = {
  'access share': 1, 'row share': 2, 'row exclusive': 3, 'share update exclusive': 4,
  share: 5, 'share row exclusive': 6, exclusive: 7, 'access exclusive': 8,
};
/** SHARE and stronger conflict with a client's ROW EXCLUSIVE write, so they start the tail. */
const TAIL_RANK = MODE_RANK.share;

/** Any live-path object named in normalized SQL, built from LIVE_PATH_PREFIX and LIVE_PATH_TABLES
 *  (setLiveSurface). */
let LIVE_OBJECT_NAMED;

/** Is this bare (schema-less unless `realtime.`) name a live-path table? */
const isLiveTable = (name) => name.startsWith(LIVE_PATH_PREFIX) || LIVE_PATH_TABLES.includes(name);

/** The timeouts a `set`, `reset` or top-level `select set_config(…)` sets, as [name, ms] pairs, with
 *  Infinity for no bound (`0`, `default`, a reset, or a form this cannot read, so an unreadable
 *  setting can only tighten). [] for another `set`; null for any other statement. */
function timeoutSettings(raw, code) {
  const text = raw.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').trim().replace(/;$/, '').trim();
  let m = /^set\s+(?:session\s+|local\s+)?(lock_timeout|statement_timeout)\s*(?:=|to)\s*'?([^';]*?)'?$/i.exec(text);
  if (m) return [[m[1].toLowerCase(), /^default$/i.test(m[2].trim()) ? Infinity : timeoutMs(m[2]) || Infinity]];
  m = /^reset\s+(lock_timeout|statement_timeout|all)$/i.exec(text);
  if (m) return m[1].toLowerCase() === 'all' ? [['lock_timeout', Infinity], ['statement_timeout', Infinity]] : [[m[1].toLowerCase(), Infinity]];
  m = /^select\s+(?:pg_catalog\.)?set_config\s*\(\s*'(lock_timeout|statement_timeout)'\s*,\s*'([^']*)'\s*,\s*(?:true|false)\s*\)$/i.exec(text);
  if (m) return [[m[1].toLowerCase(), timeoutMs(m[2]) || Infinity]];
  const named = ['lock_timeout', 'statement_timeout'].filter((n) => text.toLowerCase().includes(n));
  if (/^(?:set|reset)\b/.test(code) || (/^select\b/.test(code) && /\bset_config\b/.test(code) && named.length)) {
    return named.map((n) => [n, Infinity]);
  }
  return null;
}

/**
 * The existing live-path tables one normalized statement locks, with the mode, or [] for none.
 * `created` holds what the file itself creates: a table no client has used yet waits for nobody.
 * A statement that names a live-path object in a form this does not know counts as ACCESS
 * EXCLUSIVE, so a new form can only hold.
 */
export function liveLocks(code, created = new Set()) {
  const existing = (name) => {
    const bare = bareName(name);
    return isLiveTable(bare) && !created.has(bare) ? bare : null;
  };
  const on = (name, mode) => { const t = existing(name); return t ? [{ table: t, mode }] : []; };
  const onAll = (list, mode) => splitObjects(list).flatMap((t) => on(t, mode));
  const references = (mode) => [...code.matchAll(/\breferences\s+([\w.]+)/g)].flatMap((m) => on(m[1], mode));
  let m;
  if (/^(?:set|reset|notify|do|comment on (?:function|procedure|schema|type))\b/.test(code)) return [];
  if (/^(?:create|alter|drop) (?:or replace )?(?:function|procedure)\b/.test(code)) {
    // Replacing a function takes no table lock; dropping one with CASCADE drops the triggers and
    // policies that use it, under ACCESS EXCLUSIVE on their tables.
    return /^drop\b.*\bcascade\b/.test(code) ? [{ table: '(cascade)', mode: 'access exclusive' }] : [];
  }
  if (/^(?:grant|revoke)\b.*\bon (?:all )?(?:functions?|procedures?|routines?|schema|sequences?|types?)\b/.test(code)) return [];
  if ((m = /^alter table (?:if exists )?(?:only )?([\w.]+) (.*)$/.exec(code))) {
    const rest = m[2];
    const mode = /^validate constraint \w+$/.test(rest) || /^set \(/.test(rest)
      ? 'share update exclusive'
      : /^(?:enable|disable) trigger\b/.test(rest) ? 'share row exclusive' : 'access exclusive';
    return [...on(m[1], mode), ...references('share row exclusive')];
  }
  if ((m = /^create (?:or replace )?(?:constraint )?trigger \w+ .*? on ([\w.]+)/.exec(code))) return on(m[1], 'share row exclusive');
  if ((m = /^drop trigger (?:if exists )?\w+ on ([\w.]+)/.exec(code))) return on(m[1], 'access exclusive');
  if ((m = /^(?:create|alter|drop) policy (?:if exists )?\w+ on ([\w.]+)/.exec(code))) return on(m[1], 'access exclusive');
  if ((m = /^create (?:unique )?index concurrently (?:if not exists )?(?:\w+ )?on (?:only )?([\w.]+)/.exec(code))) return on(m[1], 'share update exclusive');
  if ((m = /^create (?:unique )?index (?:if not exists )?(?:\w+ )?on (?:only )?([\w.]+)/.exec(code))) return on(m[1], 'share');
  // An index is named for itself, not its table: in a live-path file, count it on the live path.
  if (/^(?:drop index (?!concurrently)|alter index|reindex (?!.*\bconcurrently\b))/.test(code)) return [{ table: '(an index)', mode: 'access exclusive' }];
  if (/^drop index concurrently\b/.test(code)) return [];
  if ((m = /^lock (?:table )?(?:only )?(.+?)(?: in ([a-z ]+?) mode)?(?: nowait)?$/.exec(code))) {
    return onAll(m[1], m[2] || 'access exclusive');
  }
  if ((m = /^comment on (?:table|view|column) ([\w.]+)/.exec(code))) {
    const parts = m[1].split('.');
    return on(/^comment on column/.test(code) ? parts.slice(0, -1).join('.') : m[1], 'share update exclusive');
  }
  if (/^create (?:unlogged |temp |temporary )?table\b/.test(code)) return references('share row exclusive');
  if ((m = /^(?:create (?:or replace )?|drop |alter )(?:materialized )?view (?:if (?:not )?exists )?([\w.]+)/.exec(code))) return on(m[1], 'access exclusive');
  if ((m = /^truncate (?:table )?(?:only )?(.+?)(?: restart identity| continue identity)?(?: cascade| restrict)?$/.exec(code))) {
    return onAll(m[1], 'access exclusive');
  }
  if ((m = /^insert into ([\w.]+)/.exec(code)) || (m = /^update (?:only )?([\w.]+)/.exec(code)) || (m = /^delete from (?:only )?([\w.]+)/.exec(code))) {
    return on(m[1], 'row exclusive');
  }
  if (/^(?:select|with)\b/.test(code)) {
    const mode = /\bfor (?:update|share|no key update|key share)\b/.test(code) ? 'row share' : 'access share';
    return [...code.matchAll(/\b(?:from|join)\s+([\w.]+)/g)].flatMap((x) => on(x[1], mode));
  }
  const named = livePathNames(code)[0] || LIVE_OBJECT_NAMED.exec(code)?.[1];
  return named ? [{ table: named, mode: 'access exclusive' }] : [];
}

/** What a statement on an existing live-path table costs in proportion to the table, or null. */
function slowWork(code, created) {
  let m = /^alter table (?:if exists )?(?:only )?([\w.]+) (.*)$/.exec(code);
  const name = m ? bareName(m[1]) : null;
  if (m && isLiveTable(name) && !created.has(name)) {
    const rest = m[2];
    if (/\b(?:set data type|type) \w/.test(rest) && /\balter column\b/.test(rest)) return 'a column type change rewrites the table';
    if (/\bset not null\b/.test(rest)) return '`set not null` scans the table';
    if (/\bset (?:logged|unlogged|tablespace|without oids|access method)\b/.test(rest)) return 'it rewrites the table';
    if (/\badd (?:constraint \w+ )?(?:unique|primary key|exclude)\b/.test(rest) && !/\busing index\b/.test(rest)) return 'a unique, primary key or exclusion constraint builds an index under the lock';
    if (/\badd (?:constraint \w+ )?(?:check|foreign key)\b/.test(rest) && !/\bnot valid\b/.test(rest)) return 'a constraint added without `not valid` is validated under the lock';
    if (/\badd (?:column )?(?:if not exists )?\w+ /.test(rest)) {
      if (/\bgenerated\b|\bserial\b|\bbigserial\b|\bsmallserial\b/.test(rest)) return 'a generated, identity or serial column rewrites or fills the table';
      if (/\b(?:unique|primary key)\b/.test(rest)) return 'a unique or primary key column builds an index under the lock';
      if (/\breferences\b/.test(rest) && !/\bnot valid\b/.test(rest)) return 'a foreign key column is validated under the lock';
      const def = /\bdefault (.*?)(?:\b(?:not null|null|check|references|constraint)\b|,|$)/.exec(rest);
      if (def && /[a-z_]\w*\s*\(/.test(def[1].replace(/\b(?:now|current_timestamp|transaction_timestamp|statement_timestamp)\s*\(\s*\)/g, ''))) {
        return 'a default that calls a function may be volatile and fill every row';
      }
    }
  }
  if ((m = /^create (?:unique )?index (?!concurrently)(?:if not exists )?(?:\w+ )?on (?:only )?([\w.]+)/.exec(code)) && isLiveTable(bareName(m[1])) && !created.has(bareName(m[1]))) {
    return 'a plain `create index` blocks every write while it builds; use `create index concurrently` (0074)';
  }
  if (/^(?:cluster|vacuum full)\b/.test(code) && LIVE_OBJECT_NAMED.test(code)) return 'it rewrites the table';
  if (/^alter domain\b.*\badd constraint\b/.test(code) && !/\bnot valid\b/.test(code)) return 'a domain constraint is checked against every column that uses it';
  if (/^insert into\b.*\bselect\b/.test(code) && [...code.matchAll(/\bfrom\s+([\w.]+)/g)].some((x) => isLiveTable(bareName(x[1])))) {
    return 'an `insert ... select` from a live-path table is a backfill';
  }
  return null;
}

/**
 * What locks a row a client uses, in one statement or `do` body, or null. A file may lock only the
 * rows it inserted (L3): the static form of that is "it inserts into the same table first". A call
 * of a live function works on rows the caller names; it passes only after the same code inserted a
 * throwaway row into a live-path table, the shape 0075's self-check has.
 */
function clientRowLock(code, inserted, runs) {
  // Rows of a table are the file's own once an earlier statement, or an earlier part of this one,
  // inserted into it: order counts, so an update before its insert locks clients' rows.
  const here = plainInserts(code);
  // A throwaway row makes a live call safe only in the server half's tables, where the live
  // functions work: a row inserted into a client table such as `teams` says nothing about them.
  const owned = (t, at) => inserted.has(t) || here.some((i) => (t ? i.table === t : isServerTable(i.table)) && i.at < at);
  /** A live-path table whose rows at `at` may be a client's. */
  const foreign = (t, at) => isLiveTable(t) && !owned(t, at);
  for (const m of code.matchAll(/(?:^|[\s(;])(update (?:only )?|delete from (?:only )?|merge into (?:only )?)([\w.]+)/g)) {
    const t = bareName(m[2]);
    if (foreign(t, m.index)) return `\`${m[1].trim()} ${t}\` changes rows clients use`;
  }
  for (const m of code.matchAll(/\binsert into ([\w.]+)[^;]*?\bon conflict\b[^;]*?\bdo update\b/g)) {
    const t = bareName(m[1]);
    if (foreign(t, m.index)) return `an upsert into ${t} changes rows clients use`;
  }
  if (/\bfor (?:update|share|no key update|key share)\b/.test(code)) {
    for (const m of code.matchAll(/\b(?:from|join)\s+([\w.]+)/g)) {
      const t = bareName(m[1]);
      if (foreign(t, m.index)) return `a locking read of ${t} locks rows clients use`;
    }
  }
  // Only code that runs now calls anything: a policy or a default names a function for later.
  // Blanking (not deleting) the table references keeps the offsets the order check reads.
  const call = runs && LIVE_CALL.exec(code.replace(LIVE_TABLE_REFERENCE, (r) => ' '.repeat(r.length)));
  if (call && ![...inserted].some(isServerTable) && !owned(null, call.index)) return `a call of ${call[1]} works on rows clients use`;
  return null;
}

/** A table the live functions themselves work in: the server half's. */
const isServerTable = (name) => name.startsWith(LIVE_PATH_PREFIX) || LIVE_PATH_SERVER_TABLES.includes(name);

/** Where a statement or body inserts new rows, as `{ table, at }`. Only a plain `insert ... values`
 *  counts: an `insert ... select` may insert none, and with `on conflict` the row may be a client's. */
const plainInserts = (code) =>
  [...code.matchAll(/\binsert into ([\w.]+)([^;]*)/g)]
    .filter((m) => /^\s*(?:as \w+\s*)?(?:\([^)]*\)\s*)?(?:default\s+)?values\b/.test(m[2]) && !/\bon conflict\b/.test(m[2]))
    .map((m) => ({ table: bareName(m[1]), at: m.index }));

/** A call of a live function, and the table references to take out before looking for one
 *  (setLiveSurface). */
let LIVE_CALL;
let LIVE_TABLE_REFERENCE;

/**
 * Put a client half in force: the derived one at load, a fixture's in a test. Every matcher that
 * names live objects is rebuilt from the server half and this. Returns the client half it replaced.
 */
export function setLiveSurface(client) {
  const replaced = liveClient;
  liveClient = client;
  const clientTables = client.tables.filter((t) => !isServerLiveName(t));
  const clientFunctions = client.functions.filter((f) => !isServerLiveName(f));
  LIVE_PATH_TABLES = [...LIVE_PATH_SERVER_TABLES, ...clientTables];
  LIVE_PATH_FUNCTIONS = [...LIVE_PATH_SERVER_FUNCTIONS, ...clientFunctions];
  const prefixed = `${LIVE_PATH_PREFIX}\\w+`;
  LIVE_PATH_NAME = new RegExp(
    `(?<![\\w.$])(?:public\\.)?(${prefixed})` +
      `|\\b(${alternation(LIVE_PATH_SERVER_TABLES)})\\b` +
      `|\\b(?:table|into|update|delete from|references|truncate|view)\\s+(?:only\\s+)?(?:if\\s+(?:not\\s+)?exists\\s+)?(?:only\\s+)?(?:public\\.)?(${alternation(clientTables)})\\b` +
      // `execute function public.set_updated_at()` in a trigger on another table only CALLS it.
      `|(?<!execute )\\bfunction\\s+(?:if\\s+exists\\s+)?(?:public\\.)?(${alternation(LIVE_PATH_FUNCTIONS)})\\b`,
    'g',
  );
  // `[^(]*?`: the head ends where a `using (` or a column list starts, so a join's `on` inside a
  // policy that only reads a client table does not count.
  CLIENT_ON = new RegExp(`^(?:(?:create|alter|drop)\\s[^(]*?\\b(?:policy|trigger|index|rule)\\b|grant\\b|revoke\\b)[^(]*?\\son\\s+(?:table\\s+)?(?:only\\s+)?(?:public\\.)?(${alternation(clientTables)})\\b`);
  CLIENT_LISTED = new RegExp(`(?<![\\w.$])(?:public\\.)?(${alternation([...clientTables, ...LIVE_PATH_FUNCTIONS])})\\b`, 'g');
  const objects = `${prefixed}|${alternation(LIVE_PATH_TABLES)}`;
  LIVE_OBJECT_NAMED = new RegExp(`\\b(${objects})\\b`);
  LIVE_CALL = new RegExp(`(?<![\\w.])(?:public\\.)?(${prefixed}|${alternation(clientFunctions)})\\s*\\(`);
  const tables = `(?:${prefixed}|${alternation(clientTables)})`;
  LIVE_TABLE_REFERENCE = new RegExp(
    `\\b(?:(?:insert into|update|delete from|into|table)\\s+(?:only\\s+)?(?:public\\.)?${tables}\\b` +
      // After FROM or JOIN a name followed by an argument list is a function called there.
      `|(?:from|join)\\s+(?:only\\s+)?(?:public\\.)?${tables}(?!\\w|\\s*\\())`,
    'g',
  );
  return replaced;
}
setLiveSurface(liveSurface());

/** Statements that may stand in a tail: catalog changes and settings, nothing that reads or writes
 *  rows or runs code now. */
const TAIL_FORBIDDEN = /^(?:do|select|with|insert|update|delete|merge|call|copy|perform|execute|vacuum|analyze|cluster|refresh)\b/;

/**
 * Why a live-path file from FIRST_LIVE_SAFE_MIGRATION on could delay a Take past L3's bound, as a
 * list of `{ line, why }` (empty when it is safe), with the tail's statements. Pure. `earlier`
 * names the tables earlier migrations created, so `create table if not exists` of one is no new table. `budgetMs` is liveTailBudget(the live functions' floor).
 *
 * A concurrent index build splits the file where the CLI commits (before and after it): each part
 * has its own tail and budget, the build's own statement may set longer timeouts, and the last part
 * carries the ledger insert.
 */
export function liveLockProblems(statements, { budgetMs = LIVE_TAIL_BUDGET_MS, livePath = true, earlier = new Set() } = {}) {
  const problems = [];
  const tailStatements = [];
  const say = (s, why) => problems.push({ line: s.line, why });
  const settings = { lock_timeout: Infinity, statement_timeout: Infinity };
  const inserted = new Set();
  // New for the lock gate: a table or view this file creates that no earlier migration did. A
  // `create or replace view` names one that may exist, so it never counts.
  const fresh = new Set(statements.flatMap(({ code }) =>
    [/^create (?:unlogged |temp |temporary )?table (?:if not exists )?([\w.]+)/, /^create (?:materialized )?view (?:if not exists )?([\w.]+)/]
      .map((re) => re.exec(code || '')?.[1]).filter(Boolean).map(bareName))
    .filter((t) => !earlier.has(t)));
  let tail = null; // { sum, start }
  let leading = new Set(); // timeouts set by the `set`s immediately before this statement
  let reportedLock = null;
  const closeTail = (ledger) => {
    if (!tail) return;
    const sum = tail.sum + (ledger ? settings.statement_timeout : 0);
    if (sum > budgetMs) {
      say(tail.start, `its tail (from line ${tail.start.line}${ledger ? ' to the commit, the ledger insert included' : ' to the concurrent build'}) runs under statement_timeouts that sum to ${sum === Infinity ? 'no bound' : `${sum} ms`}, above ${budgetMs} ms`);
    }
    tail = null;
  };

  for (const s of statements) {
    const { code } = s;
    if (!code) continue;
    const set = timeoutSettings(s.raw, code);
    if (set) {
      for (const [name, ms] of set) { settings[name] = ms; leading.add(name); }
      continue;
    }
    const before = leading;
    leading = new Set();

    // Rows: before or inside the tail, nothing locks a row a client uses (inside a `do` body too).
    if (!/^create (?:or replace )?(?:function|procedure)\b/.test(code)) {
      const runs = /^(?:select|with|call|insert|update|delete)\b/.test(code);
      const row = clientRowLock(code, inserted, runs) || (/^do\b/.test(code) && (s.bodies || []).map((b) => clientRowLock(b, inserted, true)).find(Boolean));
      if (row) say(s, `${row}; a file may lock only rows it inserted itself`);
    }
    for (const { table } of [code, ...(s.bodies || [])].flatMap(plainInserts)) inserted.add(table);
    if (!livePath) continue;

    const slow = slowWork(code, fresh);
    if (slow) say(s, `${slow}, holding every Take behind it`);

    const concurrent = CONCURRENTLY_APPLIES.test(code) && !/^refresh\b/.test(code);
    if (concurrent) { closeTail(false); continue; } // the CLI commits around it; its own timeouts are free
    // Said once per setting, at the first statement that runs under it.
    if (settings.lock_timeout > LIVE_LOCK_TIMEOUT_MS && reportedLock !== settings.lock_timeout) {
      reportedLock = settings.lock_timeout;
      say(s, `runs under lock_timeout = ${settings.lock_timeout === Infinity ? 'no bound' : `${settings.lock_timeout} ms`}, above ${LIVE_LOCK_TIMEOUT_MS} ms`);
    }

    const strong = liveLocks(code, fresh).find((l) => MODE_RANK[l.mode] >= TAIL_RANK || !MODE_RANK[l.mode]);
    if (!tail && strong) {
      tail = { sum: 0, start: s };
      if (!before.has('lock_timeout') || !before.has('statement_timeout')) {
        say(s, `starts the tail (${strong.mode} on ${strong.table}) without setting lock_timeout and statement_timeout immediately before it; a function called earlier may have left its own in force`);
      }
      if (!(settings.statement_timeout > settings.lock_timeout)) {
        say(s, 'starts the tail with a statement_timeout not above its lock_timeout, so a lock it cannot get is cancelled (57014) rather than timed out (55P03)');
      }
    }
    if (tail) {
      if (TAIL_FORBIDDEN.test(code)) say(s, 'reads, writes or runs code inside the tail; a self-check, a `do` block or a backfill goes before the first statement that locks a live-path table, or in its own file');
      tail.sum += settings.statement_timeout;
      tailStatements.push(s.raw);
    }
  }
  const ledgerInTail = livePath && tail !== null;
  if (livePath) closeTail(true);
  return { problems, tail: tailStatements, ledgerInTail };
}

// ── The live-path kinds (L2, AC-2) ───────────────────────────────────────────────────────────────

/**
 * FROM FIRST_LIVE_SAFE_MIGRATION ON, A LIVE-PATH FILE SAYS WHICH OF THREE KINDS IT IS
 * (docs/work-specs/live-safe-migrations/spec.md, L2 and AC-2), and the build checks the claim:
 *
 * - *add*: only new names no running client can call. It fits any file.
 * - *change*: alters what an existing surface object does or answers (a replaced, re-created or
 *   overloaded function, a new trigger, constraint, default, grant or policy on an existing table).
 *   Its later proof is the old-build leg (L4).
 * - *cleanup*: removes, renames or narrows (a drop, a revoke, a restrictive policy, any changed
 *   policy on an existing Realtime topic). Its proof is the dependency proof (L5), so its
 *   header names the commit since which nothing calls what it removes.
 *
 * A change and a cleanup need different proofs, so they never share a file. A file may declare a
 * stronger kind than it needs only along one line: an add-only file may say change or cleanup.
 * A rename is refused in every kind: add the new name, clean up the old one later.
 *
 * The kind is judged per object, on its state before and after the file, so a drop and re-create
 * or a revoke the file grants back is what it nets to, not what each statement says. The state
 * before is replayed from the earlier migrations. Every kind still waits for the quiet window (L6 is
 * a later step), and a cleanup for its dependency proof first (scripts/cleanup-proof.mjs).
 */
const LIVE_KINDS = ['add', 'change', 'cleanup'];

/** The kind line in the file's leading comment: `{ kind, what, since }`, `{ kind: null }` for a
 *  plain `-- live-path:` line or a word that is not a kind, or null with no live-path line. */
export function livePathKind(text) {
  const bom = String.fromCharCode(0xfeff);
  const lines = (text.startsWith(bom) ? text.slice(1) : text).split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (/^\s*$/.test(line)) continue;
    if (!/^\s*--/.test(line)) break;
    const m = /^\s*--\s*live-path(?:\s+(\w+))?\s*:\s*(\S.*?)\s*$/i.exec(line);
    if (!m || m[1]?.toLowerCase() === 'batch') continue;
    const word = m[1]?.toLowerCase();
    if (!LIVE_KINDS.includes(word)) return { kind: null, word: word || null, what: m[2], line: i + 1 };
    const since = word === 'cleanup' ? /;\s*unused since\s+([0-9a-f]{7,40})\s*$/i.exec(m[2])?.[1] ?? null : null;
    return { kind: word, what: m[2], since, line: i + 1 };
  }
  return null;
}

const isLiveFunction = (name) => name.startsWith(LIVE_PATH_PREFIX) || LIVE_PATH_FUNCTIONS.includes(name);
/** Function and table privileges a new object starts with on Supabase: PUBLIC's EXECUTE for a
 *  function, and the default privileges' grants to the API roles. */
const API_ROLES = ['anon', 'authenticated', 'service_role'];
const TABLE_PRIVILEGES = ['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger'];
const defaultAcl = (type) => new Set(type === 'function'
  ? ['public', ...API_ROLES].map((r) => `${r}:execute`)
  : API_ROLES.flatMap((r) => TABLE_PRIVILEGES.map((p) => `${r}:${p}`)));

/** A function's identity arguments, as PostgreSQL compares them: types only, OUT ones left out,
 *  each in one spelling (`int4[]` and `integer[]` are one type; a length or precision is not part
 *  of a function's identity). */
const TYPE_ALIASES = {
  int: 'integer', int4: 'integer', int8: 'bigint', int2: 'smallint', bool: 'boolean', decimal: 'numeric',
  varchar: 'character varying', char: 'character', float8: 'double precision', float4: 'real',
  timestamptz: 'timestamp with time zone', timestamp: 'timestamp without time zone',
  timetz: 'time with time zone', time: 'time without time zone',
};
const TYPE_STARTS = new Set(['double', 'character', 'timestamp', 'time', 'bit', 'interval', 'national']);
const canonicalType = (spelled) => {
  let type = spelled.replace(/^(?:pg_catalog|public)\./, '').replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  let dims = '';
  type = type.replace(/\s*\[[\d\s]*\]/g, () => { dims += '[]'; return ''; }).trim();
  if (/^_\w+$/.test(type)) { type = type.slice(1); dims += '[]'; }
  if (/ array$/.test(type)) { type = type.slice(0, -6); dims += '[]'; }
  return (TYPE_ALIASES[type] || type) + dims;
};
export function functionSignature(args) {
  return splitTopLevel(args)
    .map((a) => a.trim().replace(/\s+(?:default\b|=).*$/, '').trim())
    .filter((a) => a && !/^out\s/.test(a))
    .map((a) => {
      let words = a.replace(/^(?:in|inout|variadic)\s+/, '').split(/\s+/);
      if (words.length > 1 && !TYPE_STARTS.has(words[0]) && !/^[[(]|^array$/.test(words[1])) words = words.slice(1);
      return canonicalType(words.join(' '));
    })
    .join(',');
}
/** `name(args)` at the start of `text`, as [name, signature or null when no list is given]. */
function namedFunction(text) {
  const m = /^([\w.]+)\s*(\()?/.exec(text);
  if (!m) return null;
  const name = bareName(m[1]);
  if (!m[2]) return [name, null];
  let depth = 0;
  for (let i = m[0].length - 1; i < text.length; i++) {
    if (text[i] === '(') depth++;
    if (text[i] === ')' && --depth === 0) return [name, functionSignature(text.slice(m[0].length, i))];
  }
  return [name, null];
}

/** The Realtime topic prefixes a policy on realtime.messages admits, read from its raw text: each
 *  `realtime.topic() ~ '^<literal>…'`. null when any use of the topic is in another form (a `like`,
 *  an alternation, a function), or none is made, since then what it admits cannot be read. */
function policyTopics(raw) {
  const uses = [...raw.matchAll(/realtime\s*\.\s*topic\s*\(\s*\)/gi)];
  if (!uses.length) return null;
  const prefixes = [];
  for (const use of uses) {
    const m = /^\s*~\s*'\^([a-z0-9_-]+)([^']*)'/i.exec(raw.slice(use.index + use[0].length));
    // The literal ends where the pattern stops being literal; an alternation or a quantifier on its
    // last character means it is not a plain prefix.
    if (!m || /^[|?*+{]/.test(m[2]) || /\|/.test(m[2])) return null;
    prefixes.push(m[1].toLowerCase());
  }
  return prefixes;
}

/**
 * Whether a policy admits only its topics: it has a USING or WITH CHECK clause, and each one it has
 * (they govern different commands) tests `realtime.topic()` with nothing but AND around it. An OR,
 * a NOT or a CASE may admit what the prefixes do not say, so such a policy is never a new topic.
 */
function topicBounded(code) {
  const clauses = [];
  for (const m of code.matchAll(/\b(?:using|with check)\s*\(/g)) {
    let depth = 0;
    let end = m.index + m[0].length - 1;
    for (; end < code.length; end++) {
      if (code[end] === '(') depth++;
      if (code[end] === ')' && --depth === 0) break;
    }
    clauses.push(code.slice(m.index + m[0].length, end));
  }
  return clauses.length > 0 && clauses.every((c) => /\brealtime\s*\.\s*topic\s*\(\s*\)/.test(c) && !/\b(?:or|not|case)\b/.test(c));
}

/** A statement as the state compares it: comments gone, whitespace collapsed, string literals
 *  kept (a policy that changes only its topic pattern is a changed policy). */
const literalCode = (raw) => raw.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ').trim().replace(/;$/, '').toLowerCase();

/** An empty replay state: what exists on the surface, and how. */
const emptyState = () => ({
  functions: new Map(), // name -> Set(signature)
  defined: new Map(), // name(signature) -> line the replay last defined it (file replay only)
  lines: new Map(), // object key -> first line that touched it (file replay only)
  acl: new Map(), // object -> { known: bool, grants: Set('role:privilege') }
  tables: new Set(['realtime.messages']),
  views: new Map(), // name -> code
  policies: new Map(), // `table policy` -> { code, restrictive, topics }
  triggers: new Map(), // `table trigger` -> code
  indexes: new Map(), // name -> { table, unique }
  bodies: new Map(), // name(signature) -> the statement that last defined it
  jobs: new Map(), // scheduled job -> the statement that last scheduled it
});
const cloneState = (s) => ({
  functions: new Map([...s.functions].map(([k, v]) => [k, new Set(v)])),
  defined: new Map(),
  lines: new Map(),
  acl: new Map([...s.acl].map(([k, v]) => [k, { known: v.known, grants: new Set(v.grants) }])),
  tables: new Set(s.tables), views: new Map(s.views), policies: new Map(s.policies),
  triggers: new Map(s.triggers), indexes: new Map(s.indexes),
  bodies: new Map(s.bodies), jobs: new Map(s.jobs),
});

/** What a statement does to the scheduled jobs: `cron.schedule('name', …)` sets one, and an
 *  unschedule by that name, or by a `jobname = 'name'` lookup, removes it. */
function scheduledJobs(jobs, raw) {
  const text = raw.replace(/--[^\n]*/g, ' ');
  if (/\bcron\s*\.\s*unschedule\b/i.test(text)) {
    for (const m of text.matchAll(/(?:\bunschedule\s*\(|\bjobname\s*=)\s*'([^']+)'/gi)) jobs.delete(m[1]);
  }
  for (const m of text.matchAll(/\bcron\s*\.\s*schedule\s*\(\s*'([^']+)'/gi)) jobs.set(m[1], text.slice(m.index));
}

/** Apply one statement to the state. Returns true when the state models this statement's whole
 *  effect, so its kind comes from comparing states; false leaves it to the statement rules. */
function replay(state, { code, raw, line }) {
  const mark = (key) => { if (!state.lines.has(key)) state.lines.set(key, line); };
  let m;
  if (/\bcron\s*\.\s*(?:un)?schedule\b/i.test(raw)) scheduledJobs(state.jobs, raw);
  if ((m = /^create (?:or replace )?(?:function|procedure) (.+)$/.exec(code))) {
    const [name, sig] = namedFunction(m[1]);
    const sigs = state.functions.get(name) ?? new Set();
    const key = sig ?? '';
    if (!sigs.has(key) && !state.functions.has(name)) state.acl.set(name, { known: true, grants: defaultAcl('function') });
    sigs.add(key);
    state.functions.set(name, sigs);
    mark(name);
    state.defined.set(`${name}(${key})`, line);
    state.bodies.set(`${name}(${key})`, raw);
    return true;
  }
  if ((m = /^drop function (?:if exists )?(.+?)(?: cascade| restrict)?$/.exec(code))) {
    for (const part of splitTopLevel(m[1])) {
      const [name, sig] = namedFunction(part.trim()) ?? [];
      if (!name || !state.functions.has(name)) continue;
      mark(name);
      const sigs = state.functions.get(name);
      for (const s of sig === null ? [...sigs] : [sig]) { sigs.delete(s); state.bodies.delete(`${name}(${s})`); }
      if (!sigs.size) { state.functions.delete(name); state.acl.delete(name); }
    }
    return !/\bcascade$/.test(code);
  }
  if ((m = /^(grant|revoke) (?!.*\bgrant option for\b)(.+?) on (?:(function|procedure|routine|table) )?(?!all )(.+?) (?:to|from) (.+?)(?: with grant option| cascade| restrict| granted by \w+)*$/.exec(code))) {
    const [, verb, privs, type, objects, roles] = m;
    // Column privileges, and those on a sequence, type, schema or the like, are not modelled.
    if (/\(/.test(privs) || (!type && /^(?:sequence|type|domain|schema|database|language|large object|foreign|tablespace|parameter)\b/.test(objects))) return false;
    const fn = type === 'function' || type === 'procedure' || type === 'routine';
    const names = splitTopLevel(objects).map((o) => (fn ? namedFunction(o.trim())?.[0] : bareName(o))).filter(Boolean);
    const list = privs.split(',').map((p) => p.trim().replace(/ privileges$/, ''));
    const expanded = list.includes('all') ? (fn ? ['execute'] : TABLE_PRIVILEGES) : list;
    for (const name of names) {
      mark(name);
      const acl = state.acl.get(name) ?? { known: false, grants: new Set() };
      state.acl.set(name, acl);
      for (const role of roles.split(',').map((r) => r.trim())) {
        for (const p of expanded) {
          const grant = `${role}:${p}`;
          if (verb === 'grant') { acl.grants.add(grant); acl.revoked?.delete(grant); }
          else { acl.grants.delete(grant); (acl.revoked ??= new Set()).add(grant); }
        }
      }
    }
    return true;
  }
  if ((m = /^create (?:unlogged )?table (if not exists )?([\w.]+)/.exec(code))) {
    const name = bareName(m[2]);
    mark(name);
    if (!state.tables.has(name)) { state.tables.add(name); state.acl.set(name, { known: true, grants: defaultAcl('table') }); }
    return false; // a foreign key in it is judged by the statement rules
  }
  if ((m = /^drop table (?:if exists )?(.+?)(?: cascade| restrict)?$/.exec(code))) {
    for (const t of splitObjects(m[1])) {
      mark(t);
      state.tables.delete(t);
      state.acl.delete(t);
      for (const key of [...state.policies.keys(), ...state.triggers.keys()]) if (key.startsWith(`${t}|`)) { state.policies.delete(key); state.triggers.delete(key); }
    }
    return !/\bcascade$/.test(code);
  }
  if ((m = /^create (or replace )?(?:materialized )?view (?:if not exists )?([\w.]+)/.exec(code))) {
    const name = bareName(m[2]);
    mark(name);
    if (!state.views.has(name)) state.acl.set(name, { known: true, grants: defaultAcl('table') });
    state.views.set(name, literalCode(raw));
    return true;
  }
  if ((m = /^drop (?:materialized )?view (?:if exists )?(.+?)(?: cascade| restrict)?$/.exec(code))) {
    for (const v of splitObjects(m[1])) { mark(v); state.views.delete(v); }
    return !/\bcascade$/.test(code);
  }
  if ((m = /^create policy (.+?) on ([\w.]+)/.exec(code))) {
    mark(`${bareName(m[2])}|${m[1]}`);
    state.policies.set(`${bareName(m[2])}|${m[1]}`, {
      code: literalCode(raw), restrictive: /\bas restrictive\b/.test(code), topics: policyTopics(raw),
      bounded: topicBounded(code),
    });
    return true;
  }
  if ((m = /^alter policy (.+?) on ([\w.]+) (?!rename\b)/.exec(code))) {
    const key = `${bareName(m[2])}|${m[1]}`;
    mark(key);
    const before = state.policies.get(key);
    state.policies.set(key, { code: `${before?.code ?? ''} ${literalCode(raw)}`, restrictive: before?.restrictive ?? false, topics: policyTopics(raw) ?? null });
    return true;
  }
  if ((m = /^drop policy (?:if exists )?(.+?) on ([\w.]+)/.exec(code))) {
    mark(`${bareName(m[2])}|${m[1]}`);
    state.policies.delete(`${bareName(m[2])}|${m[1]}`);
    return true;
  }
  if ((m = /^create (?:or replace )?(?:constraint )?trigger (\w+) .*? on ([\w.]+)/.exec(code))) {
    mark(`${bareName(m[2])}|${m[1]}`);
    state.triggers.set(`${bareName(m[2])}|${m[1]}`, literalCode(raw).replace(/^create (?:or replace )?/, 'create '));
    return true;
  }
  if ((m = /^drop trigger (?:if exists )?(\w+) on ([\w.]+)/.exec(code))) {
    mark(`${bareName(m[2])}|${m[1]}`);
    state.triggers.delete(`${bareName(m[2])}|${m[1]}`);
    return !/\bcascade$/.test(code);
  }
  if ((m = /^create (unique )?index (?:concurrently )?(if not exists )?(\w+) on (?:only )?([\w.]+)/.exec(code))) {
    mark(m[3]);
    if (!m[2] || !state.indexes.has(m[3])) state.indexes.set(m[3], { table: bareName(m[4]), unique: Boolean(m[1]), def: literalCode(raw).replace(/^.*? on (?:only )?/, '') });
    return true;
  }
  if ((m = /^drop index (?:concurrently )?(?:if exists )?(.+?)(?: cascade| restrict)?$/.exec(code))) {
    for (const i of splitObjects(m[1])) { mark(i); state.indexes.delete(i); }
    return !/\bcascade$/.test(code);
  }
  return false;
}

/** The surface replayed from earlier files, by version, once per process. It replays in number
 *  order although a held file may apply after later ones (L7): that is the same state only because
 *  a later file applied past a hold touches nothing the held file touches (liveHold). */
const stateBefore = new Map();
export function checkoutStateBefore(version) {
  if (!stateBefore.has(version)) {
    // Start from the latest version already replayed below this one, so a run over many files
    // replays each earlier file once.
    const from = [...stateBefore.keys()].filter((v) => v < version).sort().pop();
    const state = from ? cloneState(stateBefore.get(from)) : emptyState();
    for (const m of checkoutMigrations()) {
      if ((from && m.version < from) || m.version >= version) continue;
      for (const s of splitStatements(m.text)) replay(state, { ...s, ...normalize(s.raw) });
    }
    state.defined.clear();
    state.lines.clear();
    stateBefore.set(version, state);
  }
  return stateBefore.get(version);
}

/** A foreign key to an existing surface table is an add only when it cascades or nulls on delete
 *  and points at the primary key (no column list, or `(id)`): it installs action triggers on that
 *  table, and with `no action` or `restrict` an old client's delete starts failing. */
function foreignKeyKinds(code, before) {
  const out = [];
  for (const m of code.matchAll(/\breferences ([\w.]+)\s*(\(([^)]*)\))?([^,()]*)/g)) {
    const t = bareName(m[1]);
    if (!isLiveTable(t) || !before.tables.has(t)) continue;
    const pk = !m[2] || m[3].trim() === 'id';
    const action = /\bon delete (cascade|set null)\b/.exec(m[4])?.[1];
    // `set null` keeps an old client's delete working only when every referencing column can be null.
    const nulls = action !== 'set null' || referencingColumns(code, m.index).every((c) => c.nullable);
    if (!pk || !action || !nulls) {
      out.push({ kind: 'change', why: `a foreign key to ${t} ${!pk ? 'on a column other than its primary key' : !action ? 'without `on delete cascade` or `on delete set null`' : 'with `on delete set null` on a `not null` column'} changes what an old client's delete or update of ${t} does` });
    }
  }
  return out;
}

/** The columns of the foreign key whose `references` stands at `at`, each with whether it may be
 *  null: the column definition it sits in, or the `foreign key (…)` list with each column's own
 *  definition in the same statement. */
function referencingColumns(code, at) {
  let depth = 0;
  let start = at;
  while (start > 0) {
    const ch = code[--start];
    if (ch === ')') depth++;
    else if (ch === '(' && depth-- === 0) break;
    else if (ch === ',' && depth === 0) break;
  }
  const item = code.slice(start + 1, at).trim()
    .replace(/^alter table .*? add (?:column )?(?:if not exists )?/, '').replace(/^constraint \w+ /, '');
  const strict = (def) => /\b(?:not null|primary key)\b/.test(def);
  const listed = /^foreign key \(([^)]*)\)/.exec(item);
  if (!listed) return [{ name: item.split(' ')[0], nullable: !strict(item) }];
  return listed[1].split(',').map((c) => c.trim()).map((name) => {
    const def = new RegExp(`(?:^|[(,])\\s*${name}\\s[^,]*`).exec(code)?.[0] ?? '';
    return { name, nullable: !strict(def) };
  });
}

/** The kinds one statement needs that the state comparison does not see. */
function statementKinds(s, before, fresh, isTable) {
  const { code } = s;
  let m;
  const out = [];
  // Moving an object to another schema renames it for every caller.
  if (/^alter (?:table|function|procedure|view|materialized view|index|policy|trigger|type|sequence|schema)\b.* (?:rename|set schema)\b/.test(code)) {
    return [{ kind: 'rename', why: 'renames a live-path object; add the new name, and clean up the old one in a later file' }];
  }
  out.push(...foreignKeyKinds(code, before));
  // A new table is judged by the state; only its foreign keys are judged here.
  if (/^create (?:unlogged )?table\b/.test(code)) return out;
  if (/^(?:grant|revoke)\b/.test(code)) {
    return [...out, /^revoke\b/.test(code)
      ? { kind: 'cleanup', takes: null, why: 'a revoke on a live-path object in a form the kind check does not model (a column, a sequence, a type)' }
      : { kind: 'change', why: 'a grant on a live-path object in a form the kind check does not model (a column, a sequence, a type)' }];
  }
  if ((m = /^alter table (?:if exists )?(?:only )?([\w.]+) (.*)$/.exec(code))) {
    const t = bareName(m[1]);
    if (!isTable(t) || fresh.has(t)) return out;
    let c;
    for (const action of splitTopLevel(m[2]).map((a) => a.trim())) {
      if (/^add (?:column )?(?:if not exists )?(?!constraint\b|check\b|unique\b|primary key\b|foreign key\b|exclude\b)\w+ /.test(action)) {
        if (/\b(?:references|check|unique|primary key)\b/.test(action)) out.push({ kind: 'change', why: `a new column on ${t} with a constraint changes what old clients' writes may do` });
        else if (/\bnot null\b/.test(action) && !/\bdefault\b/.test(action)) out.push({ kind: 'change', why: `a \`not null\` column without a default on ${t} fails an old client's insert` });
        else out.push({ kind: 'add', why: `a new column on ${t}` });
      } else if (/^add\b|^alter column \w+ (?:set default|set not null|drop not null|type|set data type)\b|^validate constraint\b|^(?:enable|disable) (?:always |replica )?trigger\b|^alter column \w+ (?:set statistics|set storage|set compression)\b/.test(action)) {
        out.push({ kind: 'change', why: `\`${action.slice(0, 60)}\` changes what ${t} does for an old client` });
      } else if ((c = /^drop constraint (?:if exists )?(\w+)/.exec(action)) && fresh.readds(t, c[1])) {
        out.push({ kind: 'change', why: `replaces the constraint ${c[1]} on ${t}` });
      } else if (/^drop (?:column|constraint)\b|^alter column \w+ drop default\b|^(?:enable|force) row level security\b/.test(action)) {
        const column = /^drop column (?:if exists )?(\w+)(?: restrict)?$/.exec(action)?.[1];
        const takes = /\bcascade$/.test(action) ? null : [column ? { kind: 'column', table: t, name: column, gone: true } : { kind: 'table', name: t, gone: false }];
        out.push({ kind: 'cleanup', takes, why: `\`${action.slice(0, 60)}\` removes or narrows what ${t} does for an old client` });
      } else {
        out.push({ kind: 'cleanup', takes: null, why: `\`${action.slice(0, 60)}\` on ${t} is a form the kind check does not know, so it needs the strongest proof` });
      }
    }
    return out;
  }
  if ((m = /^alter (?:function|procedure) (.+)$/.exec(code))) {
    const [name] = namedFunction(m[1]) ?? [];
    if (name && before.functions.has(name)) out.push({ kind: 'change', why: `alters the existing ${name}` });
    return out;
  }
  if ((m = /^(?:insert into |update (?:only )?|delete from (?:only )?)([\w.]+)/.exec(code))) {
    const t = bareName(m[1]);
    if (isLiveTable(t) && !fresh.has(t)) out.push({ kind: 'change', why: `writes rows of ${t}, which changes what old clients read` });
    return out;
  }
  if ((m = /^alter publication \w+ add (?:table )?(.+)$/.exec(code))) {
    return splitObjects(m[1]).every((x) => fresh.has(x) || !isLiveTable(x))
      ? out
      : [...out, { kind: 'change', why: 'an existing live-path table in the publication sends old clients new events' }];
  }
  if (/^create (?:type|domain|sequence)\b/.test(code)) return out;
  if (/^alter (?:type|domain|sequence)\b/.test(code)) return [...out, { kind: 'change', why: 'alters an existing live-path type' }];
  return [...out, { kind: 'cleanup', takes: null, why: 'a form the kind check does not know, so it needs the strongest proof' }];
}

/** The keys of two maps whose values differ (by `sign`), as [key, before, after]. */
function* changed(before, after, sign = (v) => v) {
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const was = before.get(key);
    const is = after.get(key);
    if (sign(was) !== sign(is)) yield [key, was, is];
  }
}

/**
 * What each live-path statement of a file needs, as `{ line, kind, why }`: 'add', 'change',
 * 'cleanup' or 'rename' (refused in every kind). Pure given `before`, the replayed state of the
 * earlier migrations. A cleanup also says what it `takes`, in the names a client could use, for the
 * dependency proof (scripts/cleanup-proof.mjs); null when no name can be read. `all` judges every
 * object of the file, live-path or not.
 */
export function liveKindNeeds(statements, before, { all = false } = {}) {
  const isFunction = all ? () => true : isLiveFunction;
  const isTable = all ? () => true : isLiveTable;
  const judged = all ? (code) => /^(?:drop|revoke|alter)\b/.test(code) : (code) => livePathNames(code).length > 0;
  const after = cloneState(before);
  // A table this file creates that no earlier file did: what is done to it waits for nobody.
  // Constraints the file adds, by table: a drop of one it adds again is a replacement, not a removal.
  const added = new Set(statements.flatMap(({ code }) => {
    const on = /^alter table (?:if exists )?(?:only )?([\w.]+) /.exec(code || '');
    return on ? [...code.matchAll(/\badd constraint (\w+)/g)].map((x) => `${bareName(on[1])}|${x[1]}`) : [];
  }));
  const fresh = {
    has: (t) => after.tables.has(t) && !before.tables.has(t),
    readds: (t, name) => added.has(`${t}|${name}`),
  };
  const needs = [];
  for (const s of statements) {
    if (!s.code) continue;
    const modelled = replay(after, s);
    if (!modelled && judged(s.code)) for (const k of statementKinds(s, before, fresh, isTable)) needs.push({ line: s.line, ...k });
  }
  const at = (key) => after.lines.get(key) ?? statements.find((s) => s.code)?.line ?? 1;
  const need = (key, kind, why, takes) => needs.push({ line: at(key), kind, why, ...(kind === 'cleanup' && { takes }) });
  // What stays and only loses something is `gone: false`: code may go on naming it.
  const fewer = (kind, name) => [{ kind, name, gone: false }];

  // Functions: a removed signature is a cleanup, a replaced or added one beside an old name a change.
  for (const name of new Set([...before.functions.keys(), ...after.functions.keys()])) {
    if (!isFunction(name)) continue;
    const was = before.functions.get(name) ?? new Set();
    const is = after.functions.get(name) ?? new Set();
    for (const sig of was) if (!is.has(sig)) need(name, 'cleanup', `removes ${name}(${sig}), which old clients may call`, [{ kind: 'function', name, gone: !is.size, ...(is.size && { overload: true }) }]);
    if (!was.size) { if (is.size) need(name, 'add', `a new function ${name}`); continue; }
    for (const sig of is) {
      if (!was.has(sig)) need(name, 'change', `${name}(${sig}) beside the existing ${name}: an old client's named-argument call may become ambiguous (PGRST203)`);
      else if (after.defined.has(`${name}(${sig})`)) need(name, 'change', `replaces the existing ${name}(${sig})`);
    }
  }
  // Privileges on what existed before: fewer is a cleanup, more a change.
  for (const [name, acl] of after.acl) {
    if (!(isFunction(name) || isTable(name))) continue;
    const was = before.acl.get(name);
    const existed = before.functions.has(name) || before.views.has(name) || (before.tables.has(name) && !fresh.has(name));
    if (!existed) continue;
    const had = was?.grants ?? new Set();
    // Without a known start (a table no migration created), a revoke the file does not grant back
    // may take away something a client holds.
    const lost = was?.known ? [...had].filter((g) => !acl.grants.has(g)) : [...(acl.revoked ?? [])];
    const gained = [...acl.grants].filter((g) => !had.has(g));
    if (lost.length) need(name, 'cleanup', `takes ${lost.join(', ')} away from ${name}`, fewer(before.functions.has(name) ? 'function' : 'table', name));
    if (gained.length) need(name, 'change', `grants ${gained.join(', ')} on the existing ${name}`);
  }
  // Policies.
  const oldTopics = [...before.policies].filter(([k]) => k.startsWith('realtime.messages|')).flatMap(([, p]) => p.topics ?? []);
  for (const [key, was, is] of changed(before.policies, after.policies, (p) => p?.code)) {
    const [table, name] = key.split('|');
    if (!isTable(table)) continue;
    if (!was && fresh.has(table)) { need(key, 'add', `a policy on the new table ${table}`); continue; }
    if (table === 'realtime.messages') {
      const topics = [...new Set([...(was ? was.topics ?? [null] : []), ...(is ? is.topics ?? [null] : [])])];
      const overlap = is?.topics?.find((p) => oldTopics.some((o) => o.startsWith(p) || p.startsWith(o)));
      if (!was && !is.restrictive && is.bounded && is.topics && !overlap) need(key, 'add', `a policy ${name} on the new topic${is.topics.length > 1 ? 's' : ''} ${is.topics.map((p) => `${p}…`).join(', ')}`);
      else need(key, 'cleanup', `${!was ? 'a new' : is ? 'a changed' : 'a removed'} policy ${name} on ${is?.topics && !overlap ? 'realtime.messages' : `an existing Realtime topic${overlap ? ` (${overlap}…)` : ''}`}: Realtime keeps a channel's answer until it rejoins, so only the dependency proof protects a show`, topics.includes(null) ? null : topics.flatMap((t) => fewer('topic', t)));
      continue;
    }
    // Permissive policies are OR-ed, so a new one can only widen. A changed one may narrow, and the
    // check cannot tell a tighter predicate (0066 narrowed control_events_read by ALTER POLICY and
    // cut off renderers), so it is a cleanup; widen with a new policy instead.
    if (!is) need(key, 'cleanup', `removes the policy ${name} on ${table}`, fewer('table', table));
    else if (is.restrictive) need(key, 'cleanup', `a restrictive policy ${name} on ${table} narrows what old clients may do`, fewer('table', table));
    else if (was) need(key, 'cleanup', `changes the policy ${name} on ${table}, which may narrow what old clients may do; add a new permissive policy to widen`, fewer('table', table));
    else need(key, 'change', `a new policy ${name} on ${table}`);
  }
  // Triggers, views and indexes.
  for (const [key, was, is] of changed(before.triggers, after.triggers)) {
    const [table, name] = key.split('|');
    if (!isTable(table)) continue;
    if (fresh.has(table)) need(key, 'add', `a trigger on the new table ${table}`);
    else if (!is) need(key, 'cleanup', `removes the trigger ${name} on ${table}`, fewer('table', table));
    else need(key, 'change', `${was ? 'replaces the' : 'a new'} trigger ${name} on ${table}`);
  }
  for (const [name, was, is] of changed(before.views, after.views)) {
    if (isTable(name)) need(name, !was ? 'add' : !is ? 'cleanup' : 'change', `${!was ? 'a new' : !is ? 'removes the' : 'replaces the'} view ${name}`, [{ kind: 'table', name, gone: true }]);
  }
  for (const [name, was, is] of changed(before.indexes, after.indexes, (i) => i && `${i.table} ${i.unique} ${i.def}`)) {
    const { table, unique } = is ?? was;
    if (!isTable(table) || fresh.has(table)) continue;
    // A unique index restricts writes, so a new one, or one rebuilt on other columns, is a change.
    if (!is) need(name, 'cleanup', `removes the index ${name} on ${table}`, []); // no client names an index
    else if (unique) need(name, 'change', `${!was ? 'a unique index on' : was.unique ? `rebuilds the unique index ${name} differently on` : `makes the index ${name} unique on`} ${table}, which may fail an old client's write`);
    else if (!was) need(name, 'add', `a new index on ${table}`);
  }
  // Tables: a dropped one is a cleanup; a new one is an add. One dropped and made again has lost its
  // rows, and perhaps columns, which the state does not keep.
  for (const { code, line } of statements) {
    const dropped = /^drop table (?:if exists )?(.+?)(?: cascade| restrict)?$/.exec(code || '');
    for (const t of dropped ? splitObjects(dropped[1]) : []) {
      if (isTable(t) && before.tables.has(t) && after.tables.has(t)) needs.push({ line, kind: 'cleanup', takes: null, why: `drops the table ${t} and makes it again, without its rows` });
    }
  }
  for (const t of before.tables) if (isTable(t) && !after.tables.has(t)) need(t, 'cleanup', `removes the table ${t}`, [{ kind: 'table', name: t, gone: true }]);
  for (const t of after.tables) if (isTable(t) && fresh.has(t)) need(t, 'add', `a new table ${t}`);
  return needs.sort((a, b) => a.line - b.line);
}

/** A file that takes something away from a live client, by its header or by what it does. */
export const isCleanup = (m) => Boolean(m.livePath?.kind === 'cleanup' || m.livePath?.needs?.some((n) => n.kind === 'cleanup'));

/** The SQL a replayed state still runs, by what holds it, for namedInDatabase. */
const databaseCode = (state) => new Map([
  ...[...state.bodies].map(([name, sql]) => [`the database function ${name}`, { sql, caller: !/\bsecurity\s+definer\b/i.test(sql) }]),
  ...[...state.jobs].map(([name, sql]) => [`the scheduled job ${name}`, { sql, caller: false }]),
  ...[...state.policies].map(([key, { code }]) => [`the policy ${key.split('|')[1]} on ${key.split('|')[0]}`, { sql: code, caller: true, on: key.split('|')[0] }]),
  ...[...state.views].map(([name, sql]) => [`the view ${name}`, { sql, caller: /\bsecurity_invoker\b/i.test(sql), on: name }]),
]);

/**
 * What the dependency proof asks about: `{ since, takes, bodies }`, `bodies` being the database
 * functions, policies, views and scheduled jobs that are there once the file has applied. `takes` is null when part of the file runs a
 * change nothing here can read.
 */
export function cleanupOf(version, text) {
  const statements = splitStatements(text).map((s) => ({ ...s, ...normalize(s.raw) }));
  const before = checkoutStateBefore(version);
  // Everything it removes, not only what is live-path: the rest is gone for the editor too.
  const takes = liveKindNeeds(statements, before, { all: true }).filter((n) => /^(?:cleanup|rename)$/.test(n.kind)).map((n) => n.takes ?? null);
  const hidden = statements.some((s) => {
    const { text: sql, literals } = objectText(s.raw);
    return !FUNCTION_DEFINITION.test(sql) && (DYNAMIC_SQL.test(literals) || (/^\s*do\b/.test(sql) && RUNS_DDL.test(literals)));
  });
  const after = cloneState(before);
  for (const s of statements) if (s.code) replay(after, s);
  return {
    since: livePathKind(text)?.since ?? null,
    takes: hidden || takes.includes(null) ? null : takes.flat(),
    bodies: databaseCode(after),
  };
}

/**
 * What the build refuses in a cleanup: shipped code that still names what `text` removes for good, a
 * removal nothing can read, or a commit that is not on main or still used it. What the file only
 * narrows (`gone: false`) may still be named by code that no longer needs it, so that waits for the
 * proof before it applies instead. `landed`: only that nothing calls again what is gone.
 */
export function cleanupBuildProblems(version, text, { repo = repository(), landed = false, now = checkoutStateBefore('999999') } = {}) {
  const cleanup = cleanupOf(version, text);
  // A later file may have made a name again, for a new use. A column's name may be a new word for
  // something else, and the replay keeps no columns.
  const back = (t) => (t.kind === 'function' ? now.functions.has(t.name) : t.kind === 'column' || now.tables.has(t.name) || now.views.has(t.name));
  const takes = cleanup.takes?.filter((t) => t.gone && !(landed && back(t))) ?? null;
  return landed ? sourceProblems({ ...cleanup, takes, bodies: databaseCode(now) }, repo, { history: false }) : newCleanupProblems({ ...cleanup, takes }, repo);
}

/** Why a live-path file's declared kind does not fit what it does, as `{ line, why }`. */
function liveKindProblems(header, needs) {
  if (!header || !header.kind) {
    return [{ line: header?.line ?? 1, why: `${header?.word ? `\`live-path ${header.word}:\` is not a kind` : 'a live-path file declares no kind'}: start its header with \`-- live-path add: <what>\`, \`-- live-path change: <what>\` or \`-- live-path cleanup: <what>; unused since <commit>\`${needs.length ? ` (it needs ${strongest(needs)}: ${needs.find((n) => n.kind === strongest(needs))?.why})` : ''}` }];
  }
  const problems = [];
  if (header.kind === 'cleanup' && !header.since) problems.push({ line: header.line, why: 'a cleanup names the commit since which nothing calls what it removes: end its header with `; unused since <commit>`' });
  for (const n of needs) {
    if (n.kind === 'rename') problems.push({ line: n.line, why: `${n.why}; a rename is refused in every kind` });
    else if (n.kind !== 'add' && n.kind !== header.kind) problems.push({ line: n.line, why: `${n.why}: that is a *${n.kind}*, not a *${header.kind}*${header.kind !== 'add' ? '; a change and a cleanup need different proofs, so put them in separate files' : ''}` });
  }
  return problems;
}
const strongest = (needs) => (needs.some((n) => n.kind === 'cleanup') ? 'cleanup' : needs.some((n) => n.kind === 'change') ? 'change' : 'add');

let checkoutTexts = null;
/** The checkout's migrations with their text, read once per process. */
const checkoutMigrations = () =>
  (checkoutTexts ??= localMigrations().map((m) => ({ version: m.version, text: readFileSync(resolve(MIGRATIONS, m.file), 'utf8') })));

let folderCatalog = null;
/** The checkout's object catalog (objectCatalog), once. */
const checkoutCatalog = () => (folderCatalog ??= objectCatalog(checkoutMigrations().map((m) => m.text)));

let folderTables = null;
/** The tables and views the checkout's migrations before `version` create. */
function checkoutTablesBefore(version) {
  folderTables ??= checkoutMigrations().map((m) => ({
    version: m.version,
    tables: [...m.text.toLowerCase()
      .matchAll(/\bcreate\s+(?:or\s+replace\s+)?(?:unlogged\s+)?(?:materialized\s+)?(?:table|view)\s+(?:if\s+not\s+exists\s+)?([\w.]+)/g)]
      .map((m) => bareName(m[1])),
  }));
  return new Set(folderTables.filter((m) => m.version < version).flatMap((m) => m.tables));
}

/**
 * A TABLE THAT JOINS THE LIVE SURFACE LATER (#3283). A table an ordinary migration created, which a
 * live page starts reading afterwards, joins with a later `-- live-path add:` file that names it
 * (0148 for `usernames`, created by 0141). The file that created it was off the live path when it
 * shipped and stays so: it does not count that table. Every other file on the table counts it as
 * usual, and with no declaring file the creating one counts it too, so the declaration is owed.
 * Files before FIRST_LIVE_SAFE_MIGRATION keep their class as it was.
 *
 * A CLIENT FUNCTION joins the same way (#2300): a function a server-first file created, which a
 * live page starts calling in the change after it, joins with a later declaring file (0153 for
 * `host_set`, created by 0150). An applied file is never edited (the surface legs refuse it), so
 * the declaration is the only place the join can be said.
 *
 * Returns each client table's or function's join: the first of `migrations` that declares the
 * live-path class and names it.
 */
export function liveJoins(migrations) {
  const joins = new Map();
  for (const m of [...migrations].sort((a, b) => (a.version < b.version ? -1 : 1))) {
    if (!livePathKind(m.text)) continue;
    for (const s of splitStatements(m.text)) {
      for (const n of livePathNames(normalize(s.raw).code)) {
        if ((LIVE_PATH_TABLES.includes(n) || LIVE_PATH_FUNCTIONS.includes(n)) && !isServerLiveName(n) && !joins.has(n)) joins.set(n, m.version);
      }
    }
  }
  return joins;
}

let folderJoins = null;
let folderJoinsClient = null;
/** The checkout's joins (liveJoins), once per client half in force. */
function checkoutLiveJoins() {
  if (folderJoinsClient !== liveClient) {
    folderJoins = liveJoins(checkoutMigrations());
    folderJoinsClient = liveClient;
  }
  return folderJoins;
}

let folderLockFloor = null;
/** The live functions' lock floor read from this checkout's migrations, once. */
function checkoutLockFloor() {
  folderLockFloor ??= liveFunctionLockFloor(checkoutMigrations().map((m) => m.text));
  return folderLockFloor;
}

/** Classify a whole migration file. `dangerous` and `unknown` statements are both blockers; they
 *  are reported apart because they mean different things to whoever reads the refusal. The
 *  live-path class is separate and composes with them: it never refuses, it decides WHEN. */
export function classifyMigration(version, name, text, { lockFloorMs, earlierTables, earlierState, joins } = {}) {
  const statements = splitStatements(text).map((s) => ({ ...s, ...normalize(s.raw) }));
  const created = createdObjects(statements);
  const header = livePathKind(text);
  // A table or client function this file creates and a later file declares live (liveJoins) is
  // not live here.
  const joined = joins ?? checkoutLiveJoins();
  // Older files keep their class: the hold counts both halves there (livePathProblem).
  const joinsLater = (n) => version >= FIRST_LIVE_SAFE_MIGRATION && created.has(n) && joined.has(n) && version < joined.get(n);
  const livePath = {
    declared: header?.what ?? null,
    kind: header?.kind ?? null,
    statements: statements
      .map((s) => ({ line: s.line, excerpt: s.code.slice(0, 140), names: livePathNames(s.code).filter((n) => !joinsLater(n)) }))
      .filter((s) => s.names.length),
  };
  // A declared file counts even with no matching statement. The build refuses that combination
  // from FIRST_LIVE_PATH_MIGRATION on (a stale marker), so this only errs toward holding.
  livePath.is = Boolean(livePath.declared || livePath.statements.length);
  const findings = [];
  const timeouts = missingTimeouts(version, statements);
  if (timeouts) {
    findings.push({ verdict: 'dangerous', line: statements[0]?.line ?? 1, index: 1, excerpt: statements[0]?.code.slice(0, 140) ?? '', reasons: [timeouts] });
  }
  const room = missingLedgerRoom(version, statements, text);
  if (room) {
    const end = statements.at(-1);
    findings.push({ verdict: 'dangerous', line: end.line, index: end.index, excerpt: end.code.slice(0, 140), reasons: [room] });
  }
  // The live-path lock gate, from FIRST_LIVE_SAFE_MIGRATION on. Its row rule reads every file
  // there, since a locking read of a live table does not make a file live-path by itself.
  const gated = /^[0-9]+$/.test(version) && version >= FIRST_LIVE_SAFE_MIGRATION;
  const earlier = earlierTables ?? checkoutTablesBefore(version);
  let tail = [];
  let ledgerInTail = false;
  if (gated) {
    const budgetMs = liveTailBudget(lockFloorMs ?? checkoutLockFloor());
    const gate = liveLockProblems(statements, { budgetMs, livePath: livePath.is, earlier });
    // A file the gate refused (applied with --allow) may hold slow work in its tail, so its 57014 is
    // not read as a lock wait.
    if (!gate.problems.length) {
      tail = gate.tail;
      ledgerInTail = gate.ledgerInTail;
    }
    for (const p of gate.problems) {
      findings.push({
        verdict: 'dangerous', line: p.line, index: 0, excerpt: '',
        reasons: [{ id: 'live-path-locks', why: `${p.why}. supabase/AGENTS.md, "A live-path file holds a Take for a fifth of a second at most"` }],
      });
    }
  }
  // The kind (L2, AC-2), from FIRST_LIVE_SAFE_MIGRATION on: what the header claims must fit what
  // the file does to the surface.
  if (gated && livePath.is) {
    const needs = liveKindNeeds(statements, earlierState ?? checkoutStateBefore(version));
    livePath.needs = needs;
    for (const p of liveKindProblems(header, needs)) {
      findings.push({
        verdict: 'dangerous', line: p.line, index: 0, excerpt: '',
        reasons: [{ id: 'live-path-kind', why: `${p.why}. supabase/AGENTS.md, "A live-path file declares its kind"` }],
      });
    }
  }
  for (const [n, statement] of statements.entries()) {
    const own = /\bdrop\b/i.test(statement.raw) ? ownTables(statements.slice(0, n), earlier) : new Set();
    const { verdict, reasons } = classifyStatement(statement.raw, created, own);
    if (verdict !== 'safe') {
      findings.push({
        verdict,
        line: statement.line,
        index: statement.index,
        excerpt: statement.code.slice(0, 140),
        reasons,
      });
    }
  }
  return {
    version, name, statements: statements.length, findings, blocked: findings.length > 0, livePath,
    liveTail: gated && livePath.is && tail.length ? tail : null,
    liveLedgerIndex: ledgerInTail && !findings.length ? statements.length : null,
  };
}

/**
 * WHICH PRODUCTIONS ARE ON AIR. A renderer heartbeat alone is not enough: a CasparCG server left
 * running with the NoaCG output loaded beats every minute for days after the show, with nothing on
 * air and nobody at a rundown, and held every live-path migration for as long as it ran (0102 and
 * 0104 were applied by hand). So a production counts only while its renderer beats AND one of these
 * holds, each answered as `why`:
 *
 * - `no command head`: no `control_heads` row, so nothing here can say what is on air;
 * - `graphic on air`: a graphic whose last command put it on (`on`, from play or snap; stop clears it);
 * - `live cue`: a layer with a cue, read through `control_live_cue_view`, the same rule the pages'
 *   reads use, so a stale column under a newer head cue counts as the head says;
 * - `recent command`: an operator command, staging or renderer report in the last QUIET_MINUTES.
 *   A data feed's rows carry `src` and do not count: a feed left running into an idle production
 *   airs nothing.
 *
 * The first three do not count while every output is OFF SCREEN: OBS says the source is in no scene
 * it shows, and that it neither streams nor records (owner decision of 2026-12-23). It takes all four
 * answers, from every output seen in the last QUIET_MINUTES; an output that answers less (CasparCG,
 * vMix, a browser) counts as before. So does one that leaves no session row: one 0140's daily cap
 * turned away, and one on the old heartbeat, which 0170 notes in `control_clients`. Until 0170 is
 * applied nothing is off screen, since such an output could go unseen; the table is read as text
 * because 0169 and 0170 themselves wait on this query.
 *
 * A command still holds for QUIET_MINUTES, so a source hidden between two uses holds while somebody
 * operates. Past that it does not, unless OBS streams or records. The virtual camera is reported as
 * streaming (src/output/checkin.ts); a show that leaves OBS by NDI or SDI says neither. A source shown
 * again is known at its next check-in (a minute; five for an output without a command for a day;
 * QUIET_MINUTES if the check-ins fail).
 *
 * A really airing show has something on air, so it still holds, and a function this reads that a
 * later migration renames makes the query fail, which holds too.
 */
export const QUIET_WINDOW_SQL = `
with on_air as (
  select s.id, s.output_seen_at,
    h.show_id is null as no_head,
    exists (select 1 from jsonb_each(h.graphics) g
            where jsonb_typeof(g.value) = 'object' and g.value->'on' = 'true'::jsonb) as graphic_on,
    exists (select 1 from jsonb_each(case when jsonb_typeof(c.cue->'layers') = 'object' then c.cue->'layers' else '{}'::jsonb end) l
            where coalesce(jsonb_typeof(l.value->'cue'), 'null') <> 'null')
      or coalesce(jsonb_typeof(c.cue->'cue'), 'null') <> 'null' as cue_on,
    exists (select 1 from public.control_events e
            where e.show_id = s.id and e.created_at > now() - interval '${QUIET_MINUTES} minutes'
              and not (e.msg ? 'src')) as commanded,
    coalesce((select bool_and(o.program = 'obs' and o.page_visible is false and o.source_active is false
                              and o.obs_streaming is false and o.obs_recording is false)
                     and max(o.last_seen_at) >= s.output_seen_at
              from public.control_output_sessions o
              where o.show_id = s.id and o.last_seen_at > now() - interval '${QUIET_MINUTES} minutes'), false)
      and (select count(*) from public.control_output_sessions o
           where o.show_id = s.id and o.started_at > now() - interval '1 day ${QUIET_MINUTES} minutes') < 100
      and case when to_regprocedure('public.control_client_note(uuid,text,text,text,smallint)') is null then false
          else xmlexists('/table/row' passing query_to_xml(format(
            'select 1 from public.control_clients where show_id = %L and role = ''output'' and last_seen_at > now() - interval ''${QUIET_MINUTES} minutes''',
            s.id), false, false, '')) is not true end as off_screen
  from public.control_shows s
  left join public.control_heads h on h.show_id = s.id
  cross join lateral (select public.control_live_cue_view(s.live_cue, h.graphics) as cue) c
  where s.output_seen_at > now() - interval '${QUIET_MINUTES} minutes'
)
select id::text as id,
  case when off_screen then 'recent command' when no_head then 'no command head'
       when graphic_on then 'graphic on air' when cue_on then 'live cue' else 'recent command' end as why
from on_air
where ((no_head or graphic_on or cue_on) and not off_screen) or commanded
order by output_seen_at desc`;

// ── The daily update window (docs/work-specs/live-safe-migrations/spec.md) ──────────────────────

/**
 * THE DAILY UPDATE WINDOW, 04:45 to 04:50 Europe/Helsinki (owner decision of 2026-12-17). Productions
 * are live almost all the time, and an open output with a graphic left on counts as on air under
 * QUIET_WINDOW_SQL (since 2026-12-23 only while OBS shows, streams or records it, or cannot say), so live-path files sat held for days (0152 to 0159). Inside the window only an
 * operator command in the last WINDOW_COMMAND_MINUTES holds them (WINDOW_QUIET_SQL); outside it,
 * nothing changes. The window counts at the moment the push reads it, whatever started the run.
 * api/_lib/updateWindow.ts starts a run at that minute and computes the same window
 * (scripts/update-window.test.mjs proves they agree).
 */
export const WINDOW_ZONE = 'Europe/Helsinki';
export const WINDOW_START_MINUTE = 4 * 60 + 45;
export const WINDOW_MINUTES = 5;
export const WINDOW_COMMAND_MINUTES = 15;
/** The Live dashboard's skip switch: `{ "date": "YYYY-MM-DD" }`, the Helsinki date of the window to skip. */
export const WINDOW_SKIP_KEY = 'update_window_skip';
/** What the last read of the window held, for the dashboard's "would apply". */
export const HELD_KEY = 'held_migrations';

const windowClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: WINDOW_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Whether `now` (ms) is inside the window, and the Helsinki date it falls on. Pure. */
export function updateWindow(now = Date.now()) {
  const p = Object.fromEntries(windowClock.formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  const minute = Number(p.hour) * 60 + Number(p.minute);
  return { open: minute >= WINDOW_START_MINUTE && minute < WINDOW_START_MINUTE + WINDOW_MINUTES, date: `${p.year}-${p.month}-${p.day}` };
}

/**
 * QUIET INSIDE THE WINDOW: a production holds live-path files only while an operator has sent it a
 * command in the last WINDOW_COMMAND_MINUTES, whether or not its output is open. A command is any
 * `control_events` row except a renderer's own report (`t = 'live'`) and a data feed's rows (`src`):
 * Take, Out, Update, an action, staging, a path check. A heartbeat, a graphic left on, a live cue
 * and a missing command head do not hold here.
 */
export const WINDOW_QUIET_SQL = `
select s.id::text as id, 'recent command' as why
from public.control_shows s
where exists (select 1 from public.control_events e
              where e.show_id = s.id and e.created_at > now() - interval '${WINDOW_COMMAND_MINUTES} minutes'
                and not (e.msg ? 'src') and coalesce(e.msg->>'t', '') <> 'live')
order by s.id`;

export const WINDOW_SKIP_SQL = `select value->>'date' as date from public.system_settings where key = '${WINDOW_SKIP_KEY}'`;

/**
 * The quiet window, read through the same Management API query the push uses: which productions
 * are on air. Outside the daily window that is QUIET_WINDOW_SQL; inside it, WINDOW_QUIET_SQL, unless
 * the skip switch names today's window or cannot be read (then QUIET_WINDOW_SQL, as outside). `read`
 * and `now` are injected so the decision is testable. Any failure to read the productions is
 * `ok: false`, and that HOLDS: a window nobody could read is not a quiet one.
 */
export async function readQuietWindow(read, { now = Date.now() } = {}) {
  const window = updateWindow(now);
  let rule = 'normal';
  let skip = null;
  if (window.open) {
    try {
      const rows = await read(WINDOW_SKIP_SQL);
      if (!Array.isArray(rows)) throw new Error('unexpected answer shape');
      skip = rows.some((r) => r?.date === window.date) ? 'skipped' : null;
    } catch {
      skip = 'unreadable';
    }
    if (!skip) rule = 'window';
  }
  const how = { rule, ...(skip ? { skip } : {}) };
  try {
    const rows = await read(rule === 'window' ? WINDOW_QUIET_SQL : QUIET_WINDOW_SQL);
    if (!Array.isArray(rows) || rows.some((r) => typeof r?.id !== 'string')) throw new Error('unexpected answer shape');
    return { ok: true, shows: rows.map((r) => r.id), why: Object.fromEntries(rows.map((r) => [r.id, r.why])), ...how };
  } catch (error) {
    return { ok: false, error: error?.message || String(error), ...how };
  }
}

/** The held files a quiet moment alone would let through: not a cleanup that waits for its proof or a
 *  person, nor what waits behind one. */
export function waitingForQuiet({ held, why }) {
  const root = (version) => (why.get(version)?.behind ? root(why.get(version).behind) : why.get(version));
  return held.filter((m) => root(m.version)?.live);
}

/** The `held_migrations` row this read leaves for the Live dashboard: the versions held, and when. */
export function heldRecordSql(held, at = Date.now()) {
  const value = JSON.stringify({ at: new Date(at).toISOString(), held: held.map((m) => m.version) }).replace(/'/g, "''");
  return `insert into public.system_settings (key, value) values ('${HELD_KEY}', '${value}'::jsonb) ` +
    'on conflict (key) do update set value = excluded.value, updated_at = now()';
}

// ── Which objects a file touches (L7) ────────────────────────────────────────────────────────────

/**
 * A migration's text as its object names read: comments gone, string literals KEPT (a name in
 * `has_function_privilege('anon', 'public.f()', 'execute')` is a use of it), dollar-quoted bodies
 * read as code, lowercased. `literals` is the same text with every string literal reduced to its
 * first word, so an `execute` of a built string is told apart from prose in a message.
 */
export function objectText(raw) {
  let text = '';
  let literals = '';
  for (let i = 0; i < raw.length;) {
    const ch = raw[i];
    if (ch === '-' && raw[i + 1] === '-') {
      while (i < raw.length && raw[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && raw[i + 1] === '*') {
      const end = raw.indexOf('*/', i + 2);
      i = end === -1 ? raw.length : end + 2;
      text += ' ';
      literals += ' ';
      continue;
    }
    if (ch === "'") {
      const escaped = /(?:^|[^\w$])[eE]$/.test(raw.slice(Math.max(0, i - 2), i));
      let j = i + 1;
      while (j < raw.length) {
        if (escaped && raw[j] === '\\') { j += 2; continue; }
        if (raw[j] === "'" && raw[j + 1] === "'") { j += 2; continue; }
        if (raw[j] === "'") break;
        j++;
      }
      const body = raw.slice(i + 1, j);
      text += ` '${body}' `;
      literals += ` '${(/^\s*(\w*)/.exec(body)[1] || '').toLowerCase()}' `;
      i = j + 1;
      continue;
    }
    if (ch === '"') {
      const end = raw.indexOf('"', i + 1);
      const ident = raw.slice(i + 1, end === -1 ? raw.length : end);
      text += ident;
      literals += ident;
      i = end === -1 ? raw.length : end + 1;
      continue;
    }
    text += ch;
    literals += ch;
    i++;
  }
  return { text: text.toLowerCase(), literals: literals.toLowerCase() };
}

const OBJECT_TOKEN = /(?<![\w$.])([a-z_][\w$]*)(?:\s*\.\s*([a-z_][\w$]*))?(\s*\()?/g;
/** Dynamic SQL: an EXECUTE of anything but a literal `set` or `reset`, whose objects cannot be read.
 *  Run on the literal-reduced text, so `'EXECUTE'` in a privilege check and prose in a message are
 *  not it. */
const DYNAMIC_SQL = /\bexecute\s+(?!function\b|procedure\b|on\b|format\s*\(\s*'(?:set|reset)'|'(?:set|reset)')/;

/** The names `text` uses, as `[name, called]`, `public.` dropped and other schemas kept. */
function* tokens(text) {
  for (const m of text.matchAll(OBJECT_TOKEN)) {
    if (m[2]) yield [m[1] === 'public' ? m[2] : `${m[1]}.${m[2]}`, Boolean(m[3])];
    else yield [m[1], Boolean(m[3])];
  }
}

const CREATED_OBJECT = /\bcreate\s+(?:or\s+replace\s+)?(?:unique\s+|unlogged\s+|constraint\s+)?(?:materialized\s+)?(?:table|function|procedure|view|index|sequence|type|domain|schema|trigger)\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?([\w.]+)/g;
const RENAMED_TO = /\brename\s+to\s+([\w.]+)/g;
/** A change to the schema inside code that runs: a `do` block, or a function a statement calls. */
const RUNS_DDL = /\b(?:(?:create|alter|drop)\s+(?:or\s+replace\s+)?(?:unique\s+|unlogged\s+|temp\s+|temporary\s+)?(?:materialized\s+)?(?:table|function|procedure|view|index|sequence|type|domain|schema|trigger|policy|extension|publication|rule)\b|(?:grant|revoke)\s+[\w\s,]+?\s+on\b|comment\s+on\b)/;
const FUNCTION_DEFINITION = /^\s*create\s+(?:or\s+replace\s+)?(?:function|procedure)\s+([\w.]+)/;
const TRIGGER_DEFINITION = /^\s*create\s+(?:or\s+replace\s+)?(?:constraint\s+)?trigger\s+\w+\s[\s\S]*?\bon\s+([\w.]+)[\s\S]*?\bexecute\s+(?:function|procedure)\s+([\w.]+)/;
const POLICY_DEFINITION = /^\s*(?:create|alter)\s+policy\s+.+?\s+on\s+([\w.]+)/;
const REFERENCES = /\breferences\s+([\w.]+)/g;
/** Rows a statement writes, wherever it does it (a `do` block's self-check included). */
const ROW_WRITES = [
  /\binsert\s+into\s+([\w.]+)/g,
  /\bupdate\s+(?:only\s+)?([\w.]+)\s+(?:as\s+\w+\s+|\w+\s+)?set\b/g,
  /\bdelete\s+from\s+(?:only\s+)?([\w.]+)/g,
  /\btruncate\s+(?:table\s+)?(?:only\s+)?([\w.]+)/g,
  /\bmerge\s+into\s+([\w.]+)/g,
];
/** Statements that reach every object at once, so what they touch cannot be read by name. */
const REACHES_ALL = /^\s*(?:alter\s+default\s+privileges|(?:grant|revoke)\s+.*?\bon\s+all\s+\w+\s+in\s+schema|alter\s+publication\s+\w+\s+set\b)/;

const add = (map, key, values) => { const set = map.get(key) ?? new Set(); for (const v of values) set.add(v); map.set(key, set); return set; };
const rowWrites = (text) => ROW_WRITES.flatMap((re) => [...text.matchAll(re)].map((m) => bareName(m[1])));

/**
 * What the checkout's migrations define, read once: every object name any of them creates (and the
 * live tables, which none does) and, per object, what using it reaches: a function's every
 * definition (its body's names, and the rows it writes), a table's trigger functions, the names its
 * policies use (a check under `set local role` runs them) and the tables whose foreign keys point
 * at it (a delete there cascades). `fires` maps a table to what a write to it also writes through:
 * its trigger functions and the tables whose foreign keys point at it. `opaque` maps a function
 * whose body runs dynamic SQL or changes the schema to why its effect cannot be read.
 */
export function objectCatalog(texts) {
  const universe = new Set(LIVE_PATH_TABLES);
  for (const raw of texts) {
    const { text } = objectText(raw);
    for (const re of [CREATED_OBJECT, RENAMED_TO]) for (const m of text.matchAll(re)) universe.add(bareName(m[1]));
  }
  const reaches = new Map(); // object -> names using it reads
  const writes = new Map(); // function -> rows its body writes
  const fires = new Map(); // table -> trigger functions and referencing tables
  const opaque = new Map(); // function -> why running it cannot be read
  const link = (table, through) => { add(reaches, table, [through]); add(fires, table, [through]); };
  for (const raw of texts) {
    for (const { raw: statement } of splitStatements(raw)) {
      const { text, literals } = objectText(statement);
      const named = [...tokens(text)].map(([t]) => t).filter((t) => universe.has(t));
      const trigger = TRIGGER_DEFINITION.exec(text);
      if (trigger) link(bareName(trigger[1]), bareName(trigger[2]));
      const policy = POLICY_DEFINITION.exec(text);
      if (policy) add(reaches, bareName(policy[1]), named);
      const table = /^\s*(?:create|alter)\s+(?:unlogged\s+)?table\s+(?:if\s+(?:not\s+)?exists\s+)?(?:only\s+)?([\w.]+)/.exec(text);
      if (table) {
        for (const r of text.matchAll(REFERENCES)) link(bareName(r[1]), bareName(table[1]));
        // A default, check or generated column runs what it names on every write to the table.
        const t = bareName(table[1]);
        add(reaches, t, named.filter((n) => n !== t));
      }
      const fn = FUNCTION_DEFINITION.exec(text);
      if (!fn) continue;
      const name = bareName(fn[1]);
      add(reaches, name, named.filter((t) => t !== name));
      add(writes, name, rowWrites(text));
      if (DYNAMIC_SQL.test(literals)) opaque.set(name, 'runs dynamic SQL');
      else if (RUNS_DDL.test(literals.replace(/^\s*create\s+(?:or\s+replace\s+)?(?:function|procedure)\b/, ''))) opaque.set(name, 'changes the schema when it runs');
    }
  }
  return { universe, reaches, writes, fires, opaque };
}

const flat = (t) => t.replace(/\s+/g, ' ').trim().replace(/;$/, '');

/**
 * What one statement changes: the object a definition, alteration, drop, grant, revoke or comment
 * names (with the table under an index, trigger or policy, and the tables a foreign key points at,
 * which it gives triggers), and the rows any statement writes, its called functions' writes
 * included. null when the statement's form is not read here, so the file is unreadable.
 */
function statementWrites(text, literals, catalog) {
  if (REACHES_ALL.test(text)) return null;
  const out = new Set();
  const named = (list) => { for (const o of splitObjects(list)) out.add(o); };
  let m;
  if ((m = /^\s*(create|alter|drop)\s+(?:or\s+replace\s+)?(?:unique\s+|unlogged\s+|constraint\s+|temporary\s+|temp\s+)?(?:materialized\s+)?(function|procedure|routine|table|view|index|sequence|type|domain|schema|trigger|policy|extension|publication|rule|aggregate|operator)\s+(?:concurrently\s+)?(?:if\s+(?:not\s+)?exists\s+)?(?:only\s+)?(.+)$/.exec(text))) {
    const [, verb, kind, rest] = m;
    // A drop names a list; a trigger, policy or rule is named with the table it is on.
    if (verb === 'drop' && !/^(?:trigger|policy|rule)$/.test(kind)) named(rest.replace(/\s+(?:cascade|restrict)\s*$/, ''));
    else out.add(bareName(/^[\w.]+/.exec(rest)?.[0] ?? ''));
    const on = /^(?:index|trigger|policy|rule)$/.test(kind) && /\bon\s+(?:only\s+)?([\w.]+)/.exec(rest);
    if (on) out.add(bareName(on[1]));
    for (const r of text.matchAll(RENAMED_TO)) out.add(bareName(r[1]));
    if (kind === 'publication') for (const t of rest.matchAll(/\btable\s+([\w.,\s]+?)(?:;|$|\bwhere\b)/g)) named(t[1]);
    if (kind === 'table' || kind === 'publication') for (const r of text.matchAll(REFERENCES)) out.add(bareName(r[1]));
    // A definition's body runs later, not now, and a dropped one never; anything else may run what
    // it calls.
    if (/^(?:function|procedure)$/.test(kind)) return out;
  } else if ((m = /^\s*(?:grant|revoke)\s+.+?\s+on\s+(?:(?:function|procedure|routine|table|sequence|type|schema|domain)\s+)?(.+?)\s+(?:to|from)\s+[\w\s,]+$/.exec(text))) {
    named(m[1]);
  } else if ((m = /^\s*comment\s+on\s+(?:column\s+([\w]+(?:\.[\w]+)?)\.\w+|\w+(?:\s+view)?\s+([\w.]+(?:\s*\([^)]*\))?)(?:\s+on\s+([\w.]+))?)/.exec(text))) {
    for (const o of m.slice(1)) if (o) out.add(bareName(o));
  } else if (/^\s*(?:set|reset|begin|commit|start\s+transaction|notify|analyze|vacuum)\b/.test(text)) {
    return out;
  } else if (/^\s*(?:select|do|with|insert|update|delete|truncate|merge|call|perform|refresh|alter\s+publication)\b/.test(text)) {
    // Code that runs here may change the schema anywhere inside it, which is not read statement by
    // statement.
    if (RUNS_DDL.test(literals)) return null;
  } else {
    return null;
  }
  if ((m = /^\s*alter\s+publication\s+\w+\s+(?:add|drop)\s+table\s+(.+)$/.exec(text))) named(m[1]);
  for (const t of rowWrites(text)) out.add(t);
  // What it calls runs now, and a write runs the table's triggers and cascades: their writes are
  // this statement's.
  const seen = new Set();
  const queue = [...[...tokens(text)].filter(([t, called]) => called && catalog.writes.has(t)).map(([t]) => t), ...out];
  while (queue.length) {
    const o = queue.pop();
    if (seen.has(o)) continue;
    seen.add(o);
    for (const t of catalog.writes.get(o) ?? []) { out.add(t); queue.push(t); }
    for (const g of catalog.reaches.get(o) ?? []) if (catalog.writes.has(g)) queue.push(g);
    for (const f of catalog.fires.get(o) ?? []) {
      if (!catalog.writes.has(f)) out.add(f); // a referencing table
      queue.push(f);
    }
  }
  return out;
}

/**
 * The objects a migration touches, as `{ reads, writes, unreadable }`. `writes`: what its statements
 * change (statementWrites). `reads`: every object of the catalog it names, and every
 * schema-qualified name that is not a call (`auth.users`), with its writes, closed over what using
 * each one reaches (objectCatalog), so a file that calls a function reads what that function reads.
 * `unreadable` says why what it touches cannot be read (dynamic SQL here or in a function it
 * reaches, a schema change in code that runs, a statement form this does not read, one that
 * reaches every object), or is null. Pure.
 *
 * Two files commute when neither writes what the other reads or writes (L7): a file that only reads
 * what a held file also only reads does not wait for it.
 */
export function migrationObjects(raw, catalog) {
  const writes = new Set();
  const reads = new Set();
  // Dropping a function runs nothing: only what names the function depends on it, so what its body
  // reaches is left out, or a cleanup would hold every later file for the days its proof takes.
  const dropped = new Set();
  let unreadable = null;
  for (const { raw: statement, line } of splitStatements(raw)) {
    const { text, literals } = objectText(statement);
    if (!text.trim()) continue;
    if (/^\s*drop\s+(?:function|procedure)\b/.test(text)) {
      for (const o of statementWrites(flat(text), flat(literals), catalog)) dropped.add(o);
      continue;
    }
    for (const [t, called] of tokens(text)) if (catalog.universe.has(t) || (t.includes('.') && !called)) reads.add(t);
    if (DYNAMIC_SQL.test(literals)) unreadable ??= `it runs dynamic SQL at line ${line}`;
    const w = statementWrites(flat(text), flat(literals), catalog);
    if (w) for (const o of w) writes.add(o);
    else unreadable ??= `the check cannot read what line ${line} touches`;
  }
  for (const o of writes) reads.add(o);
  const queue = [...reads];
  while (queue.length) {
    for (const next of catalog.reaches.get(queue.pop()) ?? []) if (!reads.has(next)) { reads.add(next); queue.push(next); }
  }
  const reached = [...reads].find((n) => catalog.opaque.has(n));
  if (reached) unreadable ??= `it reaches ${reached}, which ${catalog.opaque.get(reached)}`;
  for (const o of dropped) { reads.add(o); writes.add(o); }
  return { reads, writes, unreadable };
}

/** Why `later` cannot apply before `held`, as the objects one changes and the other uses, or []. */
export function touching(held, later) {
  const meet = (a, b) => [...a].filter((n) => b.has(n));
  return [...new Set([...meet(later.writes, held.reads), ...meet(held.writes, later.reads)])].sort();
}

/** A migration whose objects were not read touches everything. */
const UNREAD = { reads: new Set(), writes: new Set(), unreadable: 'what it touches was not read' };

/** Why the later of two migrations cannot apply before the earlier one, or null when they commute:
 *  `{ unreadable }` when either one's objects cannot be read, else `{ via }`, what they share. */
function conflict(earlier, later) {
  const [a, b] = [earlier.objects ?? UNREAD, later.objects ?? UNREAD];
  if (a.unreadable) return { unreadable: `${earlier.version} cannot be read: ${a.unreadable}` };
  if (b.unreadable) return { unreadable: b.unreadable };
  const via = touching(a, b);
  return via.length ? { via } : null;
}

/**
 * Which pending migrations this run applies and which it holds, and why each is held. Pure.
 *
 * A live-path file applies only when the window is quiet, or when it is named with `--live`. A
 * cleanup first needs its proof (`proofs`: version -> cleanupProof's problems), and one with no
 * answer there has none. A held file holds every later file that touches it: one that writes what a held
 * file reads or writes, or reads what it writes (`touching`, on `m.objects` from
 * migrationObjects), or whose objects, or a held file's, cannot be read. Such a file joins the hold,
 * so a file touching it is held in turn (a chained hold). Every other file applies past the hold,
 * out of number order: files that touch nothing in common commute (L7). `why` maps each held
 * version to `{ proof }`, `{ allow: true }`, `{ live: true }` or `{ behind, via | unreadable }`.
 */
export function liveHold(migrations, { live = new Set(), window = null, proofs = new Map() } = {}) {
  const why = new Map();
  const quiet = Boolean(window?.ok && window.shows.length === 0);
  const own = (m) => {
    if (!m.livePath?.is || live.has(m.version)) return null;
    if (isCleanup(m)) {
      const proof = proofs.get(m.version) ?? [{ check: 'dependency proof', why: 'not read' }];
      if (proof.length) return { proof };
      if (m.needsAllow) return { allow: true };
    }
    return quiet ? null : { live: true };
  };
  const apply = [];
  const held = [];
  for (const m of migrations) {
    let reason = own(m);
    for (const h of reason ? [] : held) {
      const c = conflict(h, m);
      if (c) { reason = { behind: h.version, ...c }; break; }
    }
    if (reason) { held.push(m); why.set(m.version, reason); } else apply.push(m);
  }
  return { apply, held, why };
}

/**
 * A pending file below a version the project already holds applies out of number order: a file
 * held earlier (L7), or one that landed late. That is safe only when it touches none of the later
 * files already applied, the same rule that let them apply past it. Returns, per such file, the
 * applied versions it touches and why, as `{ version, after: [{ version, why }] }`. Pure.
 */
export function outOfOrder(pending, applied) {
  const out = [];
  for (const m of pending) {
    const after = [];
    for (const a of applied.filter((x) => x.version > m.version)) {
      const c = conflict(m, a);
      if (c) after.push({ version: a.version, why: c.unreadable ?? c.via.join(', ') });
    }
    if (after.length) out.push({ version: m.version, after });
  }
  return out;
}

/** One line on why a held migration waits, for the report. */
export function holdReason(reason) {
  if (reason.live) return 'live-path, waiting for a quiet window';
  if (reason.allow) return 'nothing uses what it removes any more, and a removal needs a person to accept it by name (--allow)';
  if (reason.proof) return `waiting for proof that nothing uses what it removes:${reason.proof.map((p) => `\n    ${p.check}: ${p.why}`).join('')}`;
  if (reason.unreadable) return `held with ${reason.behind}: ${reason.unreadable}, so it counts as touching it`;
  const shown = reason.via.slice(0, 6).join(', ') + (reason.via.length > 6 ? ` and ${reason.via.length - 6} more` : '');
  return `held with ${reason.behind}: one changes what the other uses (${shown})`;
}

/** Is a hold that began at `since` (ISO time, or null when nobody could tell) overdue at `now`?
 *  Unknown counts as overdue: an alarm that cannot tell stays loud rather than silent. */
export function holdOverdue(since, now = Date.now(), hours = HOLD_ALARM_HOURS) {
  const t = since ? Date.parse(since) : NaN;
  return Number.isNaN(t) || now - t > hours * 3_600_000;
}

/**
 * Why a hold needs a person now, or [] while waiting is fine. Pure. A hold that has lasted about
 * a day needs one; so does a hold with an ORDINARY migration behind it, because only the
 * live-path file promised that the app landed with it works without it. A cleanup cannot apply before
 * its proof's whole window has passed, so it has CLEANUP_ALARM_DAYS, and needs one at once when only a
 * person's `--allow` is missing. `since` is the hold's start, or a function giving a file's.
 */
export function holdAlarms(held, since, now = Date.now(), why = new Map()) {
  const start = typeof since === 'function' ? since : () => since;
  const alarms = [];
  const timed = held.find((m) => !isCleanup(m));
  if (timed && holdOverdue(start(timed), now)) alarms.push(`held for more than ${HOLD_ALARM_HOURS} hours`);
  const cleanups = held.filter(isCleanup);
  const listed = (ms) => ms.map((m) => m.version).join(', ');
  const unaccepted = cleanups.filter((m) => why.get(m.version)?.allow);
  if (unaccepted.length) alarms.push(`${listed(unaccepted)} removes something and is proven unused, so it waits only for --allow`);
  const stuck = cleanups.filter((m) => !unaccepted.includes(m) && holdOverdue(start(m), now, CLEANUP_ALARM_DAYS * 24));
  if (stuck.length) alarms.push(`cleanup ${listed(stuck)} held for more than ${CLEANUP_ALARM_DAYS} days`);
  const ordinary = held.filter((m) => !m.livePath?.is).length;
  if (ordinary) alarms.push(`${ordinary} ordinary migration(s) wait with it, which the app that landed them may need`);
  return alarms;
}

/** When a migration file reached this branch: the first-parent commit that added it. null in a
 *  shallow checkout (whose one commit "adds" every file) or for a file git does not know. */
function landedAt(file) {
  const git = (args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  if ((git(['rev-parse', '--is-shallow-repository']).stdout ?? '').trim() !== 'false') return null;
  const out = git(['log', '--first-parent', '--no-renames', '--diff-filter=A', '--format=%cI', '--', `supabase/migrations/${file}`]).stdout ?? '';
  return out.trim().split('\n').filter(Boolean).pop() || null;
}

/** A throwaway Supabase project directory holding every migration EXCEPT the held ones, so the
 *  CLI's own `db push` (which has no "up to version") applies exactly the files this run applies. */
export function stagedWorkdir(keep) {
  const dir = mkdtempSync(join(tmpdir(), 'noacg-db-push-'));
  const migrations = join(dir, 'supabase', 'migrations');
  mkdirSync(migrations, { recursive: true });
  for (const file of ['config.toml', 'seed.sql']) {
    const from = resolve(ROOT, 'supabase', file);
    if (existsSync(from)) copyFileSync(from, join(dir, 'supabase', file));
  }
  for (const file of keep) copyFileSync(resolve(MIGRATIONS, file), join(migrations, file));
  return dir;
}

// ── The hosted project ───────────────────────────────────────────────────────────────────────────

/** Migration files on disk, by the CLI's own filename rule (`<digits>_<name>.sql`). */
export function localMigrations(dir = MIGRATIONS) {
  return readdirSync(dir)
    .map((file) => ({ file, m: /^([0-9]+)_(.*)\.sql$/.exec(file) }))
    .filter(({ m }) => m)
    .map(({ file, m }) => ({ version: m[1], name: m[2], file }))
    .sort((a, b) => a.version.localeCompare(b.version));
}

/** A Management API answer that was not OK, keeping its status so `unreachable` can read it. */
export class ManagementApiError extends Error {
  constructor(status, apiMessage) {
    super(`management API answered ${status}: ${apiMessage}`);
    this.status = status;
    this.apiMessage = apiMessage;
  }
}

/**
 * Why the project could not be asked at all, in plain words, or null when the error is not that.
 *
 * Post-land failed eight times in 14 days (2026-11-27 to 12-06) on exactly two answers, both before
 * anything was pushed. Seven were 400 "Database is possibly not accessible at the moment" from the
 * STAGING project while it sat paused to free a free-tier slot (runs 45972837802, 45978566957,
 * 46126265271, 46436847625, 46444163934, 46457337031, 46493724215); `STAGING_PAUSED` now skips
 * that push. One was a 502 for production that the advisors call hit in the same minute (run
 * 47616961109): Supabase's own outage. Both used to surface as a stack trace. The run still fails,
 * because production may now lack a migration the landed app expects; it just says why.
 */
export function unreachable(error) {
  if (error?.name === 'AbortError') {
    return `Supabase's Management API did not answer within ${API_TIMEOUT_MS / 1000} s. That is on Supabase's side, not a defect in this repository.`;
  }
  if (!(error instanceof ManagementApiError)) return null;
  if (error.status >= 500) {
    return `Supabase's Management API failed (HTTP ${error.status}). That is an outage on Supabase's side, not a defect in this repository.`;
  }
  if (error.status === 400 && /not accessible/i.test(error.apiMessage)) {
    return `Supabase says the database is not accessible ("${error.apiMessage}"), which is what a paused or restarting project answers. If this is staging, paused on purpose, set the STAGING_PAUSED repository variable to true.`;
  }
  return null;
}

/** One Management API query. An explicit AbortController with a timer this CLEARS, rather than
 *  `AbortSignal.timeout()`: that helper leaves a live libuv handle behind and exiting while it is
 *  closing aborts the process on Windows (the trap scripts/migration-drift.mjs hit first). */
export async function query(ref, token, sql) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: sql }),
      signal: controller.signal,
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new ManagementApiError(response.status, body?.message || '');
    if (!Array.isArray(body)) throw new Error(body?.message || 'unexpected response shape');
    return body;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * CAN THE POOLER'S ADDRESS BE READ? `link` asks for it, ignores every failure without a word and
 * still says "Finished"; on a machine without IPv6, such as a GitHub runner, the push then stops
 * with "IPv6 is not supported" (2027-01-01). So the same lookup is made here and its outcome said:
 * the HTTP status or the kind of failure, never the answer's own text, because the log is public.
 * Advisory: it never decides whether anything is pushed.
 */
export async function poolerLookup(ref, token, ask = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const response = await ask(`https://api.supabase.com/v1/projects/${ref}/config/database/pooler`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    if (!response.ok) return `NOT readable, HTTP ${response.status}`;
    const body = await response.json().catch(() => null);
    return Array.isArray(body) && body.some((c) => c?.database_type === 'PRIMARY' && c.connection_string)
      ? 'readable'
      : 'NOT usable, the answer names no primary database';
  } catch (error) {
    return `NOT readable, ${error?.name === 'AbortError' ? 'no answer in time' : 'the request failed'}`;
  } finally {
    clearTimeout(timer);
  }
}

/** Where `link` saves that address, which is all the push reads. */
const POOLER_URL_FILE = join('supabase', '.temp', 'pooler-url');

/**
 * Everything worth diffing, in ONE round trip, as sorted arrays of flat strings so a before/after
 * comparison is a set difference rather than a tree walk.
 *
 * Function EXECUTE is in here beside table privileges because the two have gone wrong together
 * before: Supabase's bootstrap grants both, and 0041/0042 were each an accidental function grant.
 */
const SNAPSHOT_SQL = `
select jsonb_build_object(
  'table_grants', (
    select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from (
      select grantee || ' ' || privilege_type || ' on ' || table_name as x
      from information_schema.role_table_grants
      where table_schema = 'public' and grantee in ('anon', 'authenticated', 'service_role')
    ) t),
  'function_grants', (
    select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from (
      select r || ' execute on ' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as x
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace,
      lateral unnest(array['anon', 'authenticated', 'service_role']) r
      where n.nspname = 'public' and has_function_privilege(r, p.oid, 'execute')
    ) t),
  'columns', (
    select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from (
      select table_name || '.' || column_name || ' ' || data_type
             || case when is_nullable = 'NO' then ' not null' else '' end as x
      from information_schema.columns where table_schema = 'public'
    ) t),
  'policies', (
    select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from (
      select schemaname || '.' || tablename || ' ' || policyname || ' ' || cmd || ' ' || roles::text
             || ' ' || md5(coalesce(qual, '') || '|' || coalesce(with_check, '')) as x
      from pg_policies where schemaname in ('public', 'storage')
    ) t),
  'ledger', (
    select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from (
      select version || ' ' || coalesce(name, '') as x from supabase_migrations.schema_migrations
    ) t)
) as snapshot`;

const snapshot = async (ref, token) => (await query(ref, token, SNAPSHOT_SQL))[0].snapshot;

/** Set difference over the snapshot's flat string arrays: what appeared, and what went away. */
function diffSnapshots(before, after) {
  const out = {};
  for (const key of Object.keys(after)) {
    const had = new Set(before[key] || []);
    const has = new Set(after[key] || []);
    const added = [...has].filter((x) => !had.has(x)).sort();
    const removed = [...had].filter((x) => !has.has(x)).sort();
    if (added.length || removed.length) out[key] = { added, removed };
  }
  return out;
}

// ── The CLI ──────────────────────────────────────────────────────────────────────────────────────

/**
 * THE CLI VERSION PRODUCTION IS PUSHED WITH: the one CI applies every migration with
 * (setup-cli's `version:` in .github, kept equal by db-push.test.mjs), so a hand-run push and
 * post-land run the same build. A hand run once used whatever global CLI happened to be installed,
 * and 2.112.0's `link` rejects the Management API's key timestamps, so nothing pushed (2026-12-07).
 */
export const SUPABASE_CLI = '2.111.0';

/** Whether `supabase --version` output names exactly the pinned build. */
export const isPinnedCli = (versionOutput) => String(versionOutput ?? '').trim().split(/\s+/)[0] === SUPABASE_CLI;

/** The command for the CLI, given how `supabase --version` went: the global install only when it
 *  ran and is the pinned build, else that build through npx. */
export const pickCli = (probe) => (!probe.error && probe.status === 0 && isPinnedCli(probe.stdout)
  ? ['supabase', []]
  : ['npx', ['--yes', `supabase@${SUPABASE_CLI}`]]);

/**
 * Run the Supabase CLI at SUPABASE_CLI: the global install when it is that build (CI installs it),
 * else `npx supabase@<pin>`, never a different global version.
 *
 * On Windows the global install is a `.cmd` shim, and `spawnSync` refuses to start a batch file
 * directly (EINVAL, since the command-injection fix in 18.20/20.12) - it has to go through the
 * command interpreter. Doing that EXPLICITLY rather than with `shell: true` is the same execution
 * and no DEP0190: the deprecation exists because `shell: true` concatenates arguments without
 * escaping them, which is precisely the risk the check below removes. Every argument this script
 * passes is a flag or a project ref; anything else is a bug worth stopping for.
 */
let cliCommand = null;

/**
 * THE REAL PUSH IS NON-INTERACTIVE. Run by hand in a terminal, `supabase db push` asks "Do you want
 * to push these migrations? [Y/n]", but that run is CAPTURED (stdout piped, stdin inherited), so the
 * question vanished into the pipe while the CLI waited on the keyboard: a hand-run push hung after
 * "Finished supabase link." with nothing on screen (2026-10-02). Post-land has no terminal, so it
 * never asked there. This script has already shown the plan and its own refusals by then, so the
 * CLI's second question adds nothing.
 */
/** `--include-all` lets a held file apply after later ones did (L7): the CLI otherwise refuses a
 *  pending version below the remote's last. The directory it pushes from holds only the applied
 *  files and this run's (stagedWorkdir), and ledgerDrift has already refused a remote version with
 *  no file, so it can apply nothing else. */
export const PUSH_ARGS = ['db', 'push', '--linked', '--yes', '--include-all'];
export const DRY_RUN_ARGS = [...PUSH_ARGS.filter((a) => a !== '--yes'), '--dry-run'];

export function runSupabase(args, token, { capture = false, cwd = ROOT } = {}) {
  for (const arg of args) {
    if (!/^[A-Za-z0-9._-]+$/.test(arg)) throw new Error(`refusing to run the CLI with argument "${arg}"`);
  }
  const env = { ...process.env, SUPABASE_ACCESS_TOKEN: token };
  // `cwd` is the Supabase project directory the CLI reads: the checkout, or a staged copy that
  // leaves out held migrations (stagedWorkdir). A directory, not a `--workdir` argument, so the
  // argument check above stays as strict as it is.
  const spawn = (command, commandArgs, options = {}) =>
    (process.platform === 'win32'
      ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', [command, ...commandArgs].join(' ')],
        { cwd, env, encoding: 'utf8', windowsVerbatimArguments: true, ...options, windowsHide: true })
      : spawnSync(command, commandArgs, { cwd, env, encoding: 'utf8', ...options, windowsHide: true }));

  // Decide ONCE, with a probe, which command to use - never by retrying a failed run through the
  // other one. A `db push` that exits non-zero must not be attempted a second time just because
  // this could not tell "the CLI is missing" from "the CLI said no".
  if (cliCommand === null) {
    const probe = spawn('supabase', ['--version'], { stdio: ['ignore', 'pipe', 'ignore'] });
    cliCommand = pickCli(probe);
  }
  const [command, prefix] = cliCommand;
  // CAPTURED, then echoed, when the caller has to read what the CLI said: a lock timeout is told
  // apart from a broken migration only by its SQLSTATE in the CLI's error text.
  const result = spawn(command, [...prefix, ...args], { stdio: capture ? ['inherit', 'pipe', 'pipe'] : 'inherit' });
  if (result.error) throw result.error;
  if (!capture) return result.status ?? 1;
  process.stdout.write(result.stdout || '');
  process.stderr.write(result.stderr || '');
  return { status: result.status ?? 1, output: `${result.stdout || ''}\n${result.stderr || ''}` };
}

const STATEMENT_TIMEOUT_ERROR = 'canceling statement due to statement timeout (SQLSTATE 57014)';
// Supabase CLI 2.111.0 appends this SQL at the zero-based index after all file statements.
const MIGRATION_LEDGER_INSERT = 'INSERT INTO supabase_migrations.schema_migrations(version, name, statements) VALUES($1, $2, $3)';

function ledgerStatementTimedOut(output, ledgerIndex) {
  if (!Number.isInteger(ledgerIndex)) return false;
  const lines = stripVTControlCharacters(output).split(/\r?\n/).map((line) => line.trim());
  const start = lines.findIndex((line) => line.startsWith('ERROR: ') || line.startsWith('{"error"'));
  if (start < 0) return false;
  let detail = lines.slice(start, start + 3);
  if (lines[start].startsWith('{')) {
    try {
      const message = JSON.parse(lines[start]).error?.message;
      if (typeof message !== 'string') return false;
      detail = message.split(/\r?\n/).map((line) => line.trim());
    } catch { return false; }
  }
  const [error, at, statement] = detail;
  return error === `ERROR: ${STATEMENT_TIMEOUT_ERROR}`
    && at === `At statement: ${ledgerIndex}` && statement === MIGRATION_LEDGER_INSERT;
}

/**
 * Find the file the CLI was applying if it hit a lock timeout or a gate-accepted tail timeout.
 * The final ledger insert gets the same bounded retry when the CLI identifies that exact statement.
 *
 * That failure is not a broken migration. The file runs in one transaction, so none of it applied;
 * the files before it did, with their ledger rows. Running the same push again later is the fix.
 * A file with a concurrent index build is the exception (FIRST_TIMED_MIGRATION): what came before
 * the build stays applied, and the file is written to run again from its top.
 */
export function lockTimeoutFailure(output, gated = new Map()) {
  const applying = [...output.matchAll(/Applying migration (\S+?\.sql)/g)];
  const application = applying.at(-1);
  const file = application?.[1] ?? null;
  // The server's words only: the CLI also echoes the failing statement, and a migration's own text
  // may mention a lock timeout.
  if (/SQLSTATE 55P03|canceling statement due to lock timeout/.test(output)) return { file: file || 'a pending migration' };
  if (!application) return null;
  // A statement timeout (57014) on a TAIL statement of a file the live-path lock gate passed is a
  // lock wait too (L3): a tail holds only catalog statements, and its first statement's
  // statement_timeout is above its lock_timeout, so only a wait can run it out. Anywhere else it
  // may be slow work, or an operator's cancel, which a retry would only repeat.
  const tail = gated.get(/^([0-9]+)_/.exec(file)?.[1]);
  if (!tail || !output.includes(STATEMENT_TIMEOUT_ERROR)) return null;
  const { statements, ledgerIndex } = Array.isArray(tail) ? { statements: tail } : tail;
  if (!Array.isArray(statements) || !statements.length) return null;
  if (ledgerStatementTimedOut(output.slice(application.index), ledgerIndex)) return { file, ledger: true };
  const flat = (text) => text.replace(/\s+/g, ' ').trim();
  // The CLI echoes the statement JSON-escaped, after the error.
  const echoed = flat(output.slice(output.indexOf('SQLSTATE 57014')).replace(/\\[nt]/g, ' '));
  return statements.some((raw) => echoed.includes(flat(raw.replace(/--[^\n]*/g, ' ')).slice(0, 60))) ? { file } : null;
}

/** Waits before the second and third attempt after a lock timeout. A reader that holds a table
 *  for a minute is rare; one that holds it for a few seconds is an ordinary busy moment. L3 asks
 *  for at most three tries a run, at least 10 s apart, so no single request meets two of them. */
export const LOCK_RETRY_WAITS_MS = [10_000, 30_000];

/**
 * Push, and push again after a retryable timeout, at most LOCK_RETRY_WAITS_MS.length more times. `runOnce`
 * answers `{ status, output }`; `sleep` waits. Both are injected so the test can hold a lock.
 * Returns the last status and the lock failure that ended it, or null.
 */
export async function pushWithLockRetries(runOnce, { waits = LOCK_RETRY_WAITS_MS, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), gated = new Map(), say = () => {} } = {}) {
  for (let attempt = 0; ; attempt++) {
    const run = await runOnce();
    const locked = run.status === 0 ? null : lockTimeoutFailure(run.output, gated);
    if (!locked || attempt >= waits.length) return { status: run.status, locked, attempts: attempt + 1 };
    const reason = locked.ledger
      ? `${locked.file}'s final ledger write timed out.`
      : `${locked.file} could not get a lock in time; nothing in it was applied.`;
    say(`\n${reason} Trying again in ${waits[attempt] / 1000}s…\n`);
    await sleep(waits[attempt]);
  }
}

const flag = (argv, name) => argv.includes(name);
/** A flag's value, with a trailing `--allow` (no version after it) reading as absent rather than
 *  crashing - the difference between "you forgot the version" and a stack trace. */
const value = (argv, name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] || '' : '');
/** A flag's comma-separated migration versions (`--allow 0052,0053`), as a set. */
const versions = (argv, name) => new Set(value(argv, name).split(',').map((v) => v.trim()).filter(Boolean));

const SWITCHES = new Set(['--json', '--dry-run', '--help', '-h']);
const VALUED = new Set(['--allow', '--live', '--ref']);

/**
 * THE ARGUMENTS THIS RUN WAS NOT BUILT FOR. With no flag at all this command plans AND APPLIES to
 * production, so a flag it does not know must stop it before it contacts anything: on
 * 2026-09-30 a `--help` that nothing read ran a real plan against production. Returns the
 * unknown arguments; a valued flag consumes the argument after it.
 */
export function unknownArgs(argv) {
  const unknown = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (VALUED.has(argv[i])) i += 1;
    else if (!SWITCHES.has(argv[i])) unknown.push(argv[i]);
  }
  return unknown;
}

const USAGE = [
  'npm run db:push                  plan, refuse anything dangerous, otherwise APPLY to production',
  'npm run db:push -- --dry-run     plan and snapshot only; never writes',
  "npm run db:push -- --allow NNNN  apply, accepting NNNN's refused statements by name",
  'npm run db:push -- --live NNNN   apply live-path NNNN now, even with a production live or, for a cleanup, without its proof',
  'npm run db:push -- --json        one JSON object, for a caller that wants the plan',
  'npm run db:push -- --ref <ref>   a DIFFERENT project: staging, rather than production',
].join('\n');

/**
 * Is the remote ledger still the one this repository's filenames describe? Pure, so the refusal
 * that protects the worst documented failure is testable without a database.
 *
 * `supabase db push` keys each migration by the four-digit version in its filename. A Supabase MCP
 * `apply_migration` or an SQL-editor paste mints a generated timestamp instead, and `list_migrations`
 * keeps looking fine because it prints whatever is in the table. The damage arrives at the NEXT
 * push, which sees those files as pending and re-runs them against the live database - and
 * `create policy` and `create trigger` have no `if not exists`, so it dies partway through. That is
 * the moment this refusal exists to prevent, so it fires before anything is applied and points at
 * the repair: fix the ledger's version/name columns, never re-run the SQL (supabase/AGENTS.md).
 *
 * A four-digit version with no file on disk is the same disease read from the other end - either an
 * applied migration was deleted or renamed, or something wrote a version this repo never had.
 */
export function ledgerDrift(remote, localVersions) {
  const badVersions = remote.filter((r) => !/^[0-9]{4}$/.test(r.version));
  const onDisk = new Set(localVersions);
  const orphans = remote.filter((r) => /^[0-9]{4}$/.test(r.version) && !onDisk.has(r.version));
  if (!badVersions.length && !orphans.length) return null;
  return {
    status: 'drifted',
    badVersions: badVersions.map((r) => `${r.version} (${r.name})`),
    orphans: orphans.map((r) => `${r.version} (${r.name})`),
  };
}

/** Whether every finding on a file is a removal the guard could read. */
export const onlyRemoves = (m) => m.findings.every((f) => f.verdict === 'dangerous' && f.reasons.every((r) => r.id === 'drop' || r.id === 'revoke'));

/** A cleanup that only removes is held until its proof and a person's `--allow`; the push goes past
 *  it. Every other blocked file refuses the whole push. */
export const heldForProof = (m) => isCleanup(m) && onlyRemoves(m);

/** Decide the whole push without changing anything - so a caller, and the test, can read the plan. */
export async function plan({ ref, token, allow = new Set(), live = new Set() }) {
  const remote = (await query(ref, token, 'select version, name from supabase_migrations.schema_migrations'))
    .map((row) => ({ version: String(row.version), name: row.name || '' }));

  const local = localMigrations();
  const drifted = ledgerDrift(remote, local.map((m) => m.version));
  if (drifted) return drifted;

  const applied = new Set(remote.map((r) => r.version));
  const pending = local.filter((m) => !applied.has(m.version));
  if (!pending.length) return { status: 'up-to-date', applied: applied.size };

  const catalog = checkoutCatalog();
  const textOf = new Map(checkoutMigrations().map((m) => [m.version, m.text]));
  const migrations = pending.map((m) => {
    const text = textOf.get(m.version);
    return { ...classifyMigration(m.version, m.name, text), file: m.file, objects: migrationObjects(text, catalog) };
  });
  // A file going in below the project's last version must commute with the later ones there.
  const later = local.filter((m) => applied.has(m.version) && m.version > pending[0].version)
    .map((m) => ({ version: m.version, objects: migrationObjects(textOf.get(m.version), catalog) }));
  for (const { version, after } of outOfOrder(migrations, later)) {
    const m = migrations.find((x) => x.version === version);
    m.blocked = true;
    m.findings.push({
      verdict: 'dangerous', line: 1, index: 0, excerpt: '',
      reasons: [{ id: 'out-of-order', why: `the project already holds ${after.map((a) => `${a.version} (${a.why})`).join('; ')}, which this file touches, so applying it now could give a different result than number order. supabase/AGENTS.md, "What waits with it"` }],
    });
  }
  for (const m of migrations) m.needsAllow = m.blocked && !allow.has(m.version);
  // A cleanup waits days for its proof, so the removals a person accepts with `--allow` hold that
  // file (liveHold) instead of refusing every other one meanwhile. Any other finding is refused now.
  const blocked = migrations.filter((m) => m.needsAllow && (live.has(m.version) || !heldForProof(m)));
  return {
    status: blocked.length ? 'refused' : 'ready',
    migrations,
    blocked,
    pending: pending.map((m) => m.file),
    appliedFiles: local.filter((m) => applied.has(m.version)).map((m) => m.file),
    cleanups: new Map(migrations.filter(isCleanup).map((m) => [m.version, cleanupOf(m.version, textOf.get(m.version))])),
  };
}

function describe(migration) {
  const lines = [`  ${migration.version}_${migration.name}.sql  (${migration.statements} statements)`];
  for (const f of migration.findings) {
    lines.push(`    ${f.verdict === 'unknown' ? 'UNKNOWN' : 'REFUSED'} at line ${f.line}: ${f.reasons.map((r) => r.why).join('; ')}`);
    lines.push(`      ${f.excerpt}${f.excerpt.length >= 140 ? '…' : ''}`);
  }
  const { livePath } = migration;
  if (livePath.is) {
    const touches = [...new Set(livePath.statements.flatMap((s) => s.names))].join(', ') || 'nothing the classifier names';
    lines.push(`    LIVE-PATH${livePath.kind ? ` ${livePath.kind.toUpperCase()}` : ''}: ${livePath.declared || '(no header)'}  [touches ${touches}]`);
  }
  return lines.join('\n');
}

/** Who was live, for a CI log: production ids only, never titles. */
function describeWindow(ref, quiet) {
  const rule = quiet.rule === 'window'
    ? `\nUpdate window open (04:45 Helsinki): only an operator command in the last ${WINDOW_COMMAND_MINUTES} minutes holds a live-path file.`
    : quiet.skip === 'skipped' ? '\nUpdate window open, but skipped for today on the Live dashboard, so the usual rule applies.'
      : quiet.skip === 'unreadable' ? '\nUpdate window open, but its skip switch could not be read, so the usual rule applies.' : '';
  return rule + windowLine(ref, quiet);
}

function windowLine(ref, quiet) {
  if (!quiet.ok) return `\nQuiet window on ${ref}: could not be read (${quiet.error}), so it counts as NOT quiet.`;
  if (!quiet.shows.length) return `\nQuiet window on ${ref}: no production on air.`;
  const shown = quiet.shows.slice(0, 20).map((id) => (quiet.why?.[id] ? `${id} (${quiet.why[id]})` : id)).join(', ');
  const more = quiet.shows.length > 20 ? ` and ${quiet.shows.length - 20} more` : '';
  return `\nQuiet window on ${ref}: ${quiet.shows.length} production(s) on air: ${shown}${more}.`;
}

// THE LINES THE 30-MINUTE RETRY READS (L7; scripts/migration-notices.mjs, scripts/held-retry.mjs).
// In Actions every run ends with one: RETRY_TITLE when a later run may finish the work with nobody
// acting, SETTLED_TITLE otherwise.

/** That line: a notice whose message is one JSON object, `{ ref, why, held, alarm }`. `alarm` is the
 *  hold's exact alarm (first held file and every reason), or null; the retry compares it whole. */
export function retryNotice({ ref, why, held = [], alarm = null }) {
  return `::notice title=${RETRY_TITLE}::${JSON.stringify({ ref, why, held, alarm })}`;
}

export function timeoutRetryDetails(ref, { file }) {
  return { ref, why: 'lock', held: [/([0-9]+)_/.exec(file)?.[1]].filter(Boolean) };
}

/** Whether this process leaves notices (in Actions, not with --json or --dry-run), and whether it
 *  left a retry line; main's caller prints the settled line when it did not. */
const notices = { off: false, retry: false };
const noticing = () => process.env.GITHUB_ACTIONS === 'true' && !notices.off;

/** Leave the retry line, once per reason, when this process leaves notices at all. */
function sayRetry(line) {
  if (!noticing()) return;
  notices.retry = true;
  console.log(retryNotice(line));
}

/** The hold's alarm as one string, so a later run can tell the same alarm from a new one. */
export function alarmKey(held, alarms) {
  return alarms.length ? `${held[0].file}: ${alarms.join('; ')}` : null;
}

/** The alarms an earlier run already raised, from HOLD_ALARM_STANDING: a JSON list of
 *  `{ ref, alarm }` that only the scheduled retry sets. Anything unreadable is no list, so the
 *  alarm stays loud. */
export function standingAlarms(text) {
  try {
    const list = JSON.parse(text || '[]');
    return Array.isArray(list) ? list.filter((x) => x && typeof x.ref === 'string' && typeof x.alarm === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Say what is held and how to apply it, and decide the exit code. 0 while the hold is young and
 * holds only live-path files: the class requires the landed app to work without them, so waiting
 * is not a failure. 1 once it is older than HOLD_ALARM_HOURS, or as soon as an ORDINARY migration
 * waits behind it (a later landing's app may need that one, and nothing promised it would not),
 * so a red post-land run reaches a person exactly as a refusal does. A dry run reports and exits 0.
 *
 * `standing` lists alarms an earlier run already turned red (the scheduled retry passes them). The
 * SAME alarm on the same ref is then reported as a warning and exits 0, so a retry every 30 minutes
 * does not go red 48 times a day for one alarm; a new or changed alarm (another file joins, the hold
 * crosses a day) is red at once. Landing runs pass none and stay red as before. This is temporary:
 * L8 of the live-safe-migrations spec retires the red alarm altogether.
 */
export function reportHold(hold, { quiet, ref, target, dryRun, standing = [], retry = true, since = (m) => landedAt(m.file) }) {
  const { held, apply, why } = hold;
  const first = held[0];
  const { file } = first;
  const alarms = holdAlarms(held, since, Date.now(), why);
  const alarm = alarmKey(held, alarms);
  const stillStanding = Boolean(alarm) && standing.some((s) => s.ref === ref && s.alarm === alarm);
  const windowWhy = quiet.ok ? `productions were live on ${ref}` : `the quiet window on ${ref} could not be read`;
  const own = why.get(first.version) ?? {};
  const waits = own.proof ? 'for proof that nothing uses what it removes' : own.allow ? 'for a person to accept what it removes' : `for a quiet window (${windowWhy})`;
  // The command never names an unproven cleanup beside a file a person may well apply, nor a file
  // behind one: naming a cleanup skips its proof.
  const unproven = new Set();
  for (const m of held) if (why.get(m.version)?.proof || unproven.has(why.get(m.version)?.behind)) unproven.add(m.version);
  const skipsProof = held.every((m) => unproven.has(m.version));
  const ready = skipsProof ? held : held.filter((m) => !unproven.has(m.version));
  const list = (ms) => ms.map((m) => m.version).join(',');
  const named = list(ready.filter((m) => m.livePath.is && !why.get(m.version)?.allow));
  const accept = list(ready.filter((m) => m.needsAllow));
  const command = `npm run db:push --${target}${named ? ` --live ${named}` : ''}${accept ? ` --allow ${accept}` : ''}`;
  const skipping = 'Naming it skips the proof: whatever its proof lists can fail on air.';
  console.error(`\nHELD: ${file} is a live-path migration (${first.livePath.declared || 'no header'}) and ${own.proof || own.allow ? holdReason(own) : windowWhy}.`);
  for (const m of held.slice(1)) console.error(`  ${m.file}: ${holdReason(why.get(m.version))}`);
  const past = apply.filter((m) => m.version > first.version);
  if (past.length) console.error(`  Applied past the hold, touching nothing held: ${past.map((m) => m.file).join(', ')}`);
  const began = typeof since === 'function' ? since(first) : since;
  console.error(`  In the repository since ${began || 'an unknown time (a shallow checkout, or a file git does not know)'}.`);
  console.error(`  The next landing, the retry every 30 minutes or the daily update window (04:45 Helsinki) applies it once nothing holds it. To apply ${skipsProof || !unproven.size ? 'it' : list(ready)} now,`);
  console.error(`  at a moment you judge safe: ${command}`);
  if (skipsProof) console.error(`  ${skipping}`);
  if (alarms.length) console.error(`  NEEDS A PERSON: ${alarms.join('; ')}. Apply it by name when no show is on air.${stillStanding ? ' (An earlier run already raised this alarm, so this run does not fail again.)' : ''}`);
  if (process.env.GITHUB_ACTIONS === 'true') {
    const level = alarms.length && !stillStanding ? 'error' : 'warning';
    const behind = held.length > 1 ? ` ${held.length - 1} later file(s) that touch it wait with it.` : '';
    const needs = alarms.length ? `Needs a person: ${alarms.join('; ')}.${stillStanding ? ' Raised by an earlier run and still standing.' : ''} ` : 'The next landing or the 30-minute retry tries again. ';
    console.log(`::${level} title=Live-path migration held::${file} waits ${waits}.${behind} ${needs}Apply now: ${command}${skipsProof ? ` ${skipping}` : ''}`);
    // Not after a failed push: that failure needs a person, and a retry would only repeat it.
    if (!dryRun && retry) sayRetry({ ref, why: 'held', held: held.map((m) => m.version), alarm });
  }
  return alarms.length && !stillStanding && !dryRun ? 1 : 0;
}

/** The dependency proof of each pending cleanup: version -> the problems that hold it. */
async function proveCleanups(cleanups, read) {
  const repo = repository();
  const running = await readRunning(read);
  const serving = await productionCommit().then((commit) => ({ commit }), (error) => ({ error: error?.message || String(error) }));
  return new Map([...cleanups].map(([version, cleanup]) => [version, cleanupProof(cleanup, { repo, running, serving })]));
}

/** The line on how far back production may be rolled once `versions` have applied (L14), or null
 *  when none of them is a cleanup. */
export function rollbackLine(versions, { texts = new Map(checkoutMigrations().map((m) => [m.version, m.text])), repo = repository() } = {}) {
  const sinces = versions.map((v) => livePathKind(texts.get(v) ?? '')).filter((h) => h?.kind === 'cleanup' && h.since).map((h) => h.since);
  if (!sinces.length) return null;
  let floor = sinces;
  try { floor = rollbackFloor(sinces, repo); } catch { /* git cannot compare them: name them all */ }
  return `Roll production back no further than ${floor.map((c) => c.slice(0, 9)).join(' and ')}: an older deployment may call what a cleanup has removed.`;
}

async function main(argv) {
  const unknown = unknownArgs(argv);
  if (unknown.length) {
    console.error(`Cannot push: unknown argument(s) ${unknown.join(' ')}. Nothing was read or written.\n\n${USAGE}`);
    return 2;
  }
  if (flag(argv, '--help') || flag(argv, '-h')) {
    console.log(USAGE);
    return 0;
  }
  const env = ambientEnv(ROOT);
  const asJson = flag(argv, '--json');
  const dryRun = flag(argv, '--dry-run');
  const allow = versions(argv, '--allow');
  const live = versions(argv, '--live');

  const token = env.SUPABASE_ACCESS_TOKEN || '';
  const named = value(argv, '--ref');
  // A ref reaches the Supabase CLI as an argument, and `runSupabase` refuses anything that is not
  // a flag or a plain ref. Checking it HERE says why, instead of throwing three steps later.
  if (named && !/^[a-z0-9]+$/i.test(named)) {
    console.error(`Cannot push: "${named}" is not a project ref (letters and digits, no scheme, no dots).`);
    return 2;
  }
  const ref = named || env.SUPABASE_PROJECT_REF || productionRef(env);
  if (!ref || !token) {
    const detail = !ref
      ? 'no project ref: pass --ref, set SUPABASE_PROJECT_REF, or put VITE_SUPABASE_URL in .env'
      : 'SUPABASE_ACCESS_TOKEN is not set (see .env.example)';
    console.error(`Cannot push: ${detail}`);
    return 2;
  }

  let decision;
  try {
    decision = await plan({ ref, token, allow, live });
  } catch (error) {
    const reason = unreachable(error);
    if (!reason) throw error;
    const retry = named ? `npm run db:push -- --ref ${ref}` : 'npm run db:push';
    const text = `Nothing was pushed to ${ref}: ${reason} The next landing or the 30-minute retry tries again, or run ${retry} once it answers.`;
    if (asJson) console.log(JSON.stringify({ status: 'unreachable', ref, reason }));
    // In Actions the annotation is the message: it reaches the run's summary, not just its log.
    if (!asJson && process.env.GITHUB_ACTIONS === 'true') {
      console.log(`::error title=Migrations not applied::${text}`);
      sayRetry({ ref, why: 'unreachable' });
    } else console.error(text);
    return 1;
  }

  if (decision.status === 'drifted') {
    console.error(`REFUSED: the ledger on ${ref} does not match this repository.`);
    for (const v of decision.badVersions) console.error(`  not a four-digit version: ${v}`);
    for (const v of decision.orphans) console.error(`  applied on the project, no file on disk: ${v}`);
    console.error('\nPushing onto a drifted ledger re-runs files that already ran and fails partway');
    console.error('through (`create policy` has no `if not exists`). Repair the ledger\'s version/name');
    console.error('columns to match the filenames - never re-run the SQL. supabase/AGENTS.md.');
    if (asJson) console.log(JSON.stringify(decision));
    return 1;
  }

  if (decision.status === 'up-to-date') {
    console.log(`${ref} holds all ${decision.applied} migration(s). Nothing to push.`);
    if (asJson) console.log(JSON.stringify(decision));
    return 0;
  }

  console.log(`Pending on ${ref}: ${decision.migrations.length} migration(s)\n`);
  for (const m of decision.migrations) console.log(describe(m));
  // Said for a held file too, so a lookup that fails is known before the quiet window comes.
  console.log(`\nPooler address: ${await poolerLookup(ref, token)}.`);
  for (const version of allow) {
    const m = decision.migrations.find((x) => x.version === version);
    // Say when an --allow did nothing. A typo (`--allow 052`) would otherwise read as an accepted
    // override right up until the push refuses, and the refusal would look like the flag was ignored.
    if (!m) console.log(`\n  --allow ${version}: no pending migration has that version - check the number.`);
    else if (!m.blocked) console.log(`\n  --allow ${version}: nothing to accept; it has no refusals.`);
    else console.log(`\n  --allow ${version}: accepting the ${m.findings.length} refusal(s) above.`);
  }

  // Carry the ref through every command this prints, or a pasted command applies to production
  // instead of whatever this run was actually pointed at - the one paste that must never go to the
  // wrong database.
  const target = ref === productionRef(env) ? '' : ` --ref ${ref}`;

  if (decision.status === 'refused') {
    console.error('\nREFUSED. These statements can remove something, or can queue every Take behind a');
    console.error('lock, and nothing here can tell whether that is intended. Read them, then fix the');
    console.error('file or re-run naming the versions you accept:');
    console.error(`  npm run db:push --${target} --allow ${decision.blocked.map((m) => m.version).join(',')}`);
    if (asJson) console.log(JSON.stringify(decision));
    return 1;
  }

  // The proof takes a while, so it comes before the window is read.
  const proofs = decision.cleanups.size ? await proveCleanups(decision.cleanups, (sql) => query(ref, token, sql)) : new Map();
  // THE LIVE-PATH CLASS. The window is read only when a live-path file is pending, and read just
  // before the push; a named (`--live`) file applies whatever it says, after printing who is live.
  const quiet = decision.migrations.some((m) => m.livePath.is)
    ? await readQuietWindow((sql) => query(ref, token, sql))
    : null;
  if (quiet) console.log(describeWindow(ref, quiet));
  for (const [version, problems] of proofs) {
    if (!problems.length) console.log(`\nDependency proof for ${version}: nothing uses what it removes.`);
    else if (live.has(version)) console.log(`\n  --live ${version}: skipping its dependency proof, which says:${problems.map((p) => `\n    ${p.check}: ${p.why}`).join('')}`);
  }
  const hold = liveHold(decision.migrations, { live, window: quiet, proofs });
  for (const version of live) {
    const m = decision.migrations.find((x) => x.version === version);
    // Say it after the decision: a named file behind an earlier, unnamed live-path file is held
    // with it, and a log that said "applying" would be believed.
    if (!m) console.log(`\n  --live ${version}: no pending migration has that version - check the number.`);
    else if (!m.livePath.is) console.log(`\n  --live ${version}: not a live-path migration; it applies like any other.`);
    else if (hold.held.includes(m)) console.log(`\n  --live ${version}: still HELD, behind ${hold.why.get(version).behind}, which it touches; name that one too.`);
    else console.log(`\n  --live ${version}: applying it now, whatever the quiet window says.`);
  }
  // For the Live dashboard's update-window line; a failure here never stops the push.
  if (quiet && !dryRun) {
    try {
      await query(ref, token, heldRecordSql(waitingForQuiet(hold)));
    } catch (error) {
      console.log(`\n  Could not record the held list for the Live dashboard: ${error?.message || error}`);
    }
  }
  decision.livePath = { apply: hold.apply.map((m) => m.version), held: hold.held.map((m) => m.version), why: Object.fromEntries(hold.why), window: quiet };
  const holdStatus = (retry = true) => reportHold(hold, { quiet, ref, target, dryRun, retry, standing: standingAlarms(process.env.HOLD_ALARM_STANDING) });
  if (hold.held.length) {
    console.log(`\nApplying ${hold.apply.length} migration(s) and holding ${hold.held.length} (live-path, and what touches it; see below).`);
  }
  if (!hold.apply.length) {
    const status = holdStatus();
    if (asJson) console.log(JSON.stringify(decision));
    return status;
  }

  // The applied files and the ones this run applies, so the CLI applies exactly those and none
  // of the held ones. With nothing held, the checkout itself, exactly as before the class existed.
  const cwd = hold.held.length
    ? stagedWorkdir([...decision.appliedFiles, ...hold.apply.map((m) => m.file)])
    : ROOT;
  try {
    const status = await push({ ref, token, dryRun, asJson, decision, apply: hold.apply, cwd, production: ref === productionRef(env) });
    if (!hold.held.length) return status;
    // A failed push still reports the hold, for a person; only a clean one asks for a retry (a lock
    // timeout asked for its own in push).
    const held = holdStatus(status === 0);
    return status || held;
  } finally {
    if (cwd !== ROOT) rmSync(cwd, { recursive: true, force: true });
  }
}

/** Snapshot, push `apply` from `cwd`, snapshot again, and prove the ledger took exactly `apply`. */
async function push({ ref, token, dryRun, asJson, decision, apply, cwd, production }) {
  console.log('\nSnapshotting before…');
  const before = await snapshot(ref, token);

  if (dryRun) {
    console.log('--dry-run: asking the CLI what it would do, and stopping.\n');
    const linkedForDryRun = runSupabase(['link', '--project-ref', ref], token, { cwd });
    const status = linkedForDryRun === 0 ? runSupabase(DRY_RUN_ARGS, token, { cwd }) : linkedForDryRun;
    if (asJson) console.log(JSON.stringify({ ...decision, dryRun: true }));
    return status;
  }

  console.log(`\nLinking to ${ref} and pushing…\n`);
  // Link explicitly rather than trusting whatever this checkout was last pointed at: `db push`
  // takes no --project-ref, so the link IS the target, and a stale one is how a staging push
  // becomes a production push.
  const linked = runSupabase(['link', '--project-ref', ref], token, { cwd });
  if (linked !== 0) {
    console.error(`\nsupabase link failed (exit ${linked}). Nothing was pushed.`);
    sayRetry({ ref, why: 'unreachable' });
    return linked;
  }
  if (!existsSync(join(cwd, POOLER_URL_FILE))) {
    console.log('supabase link saved no pooler address, so the push needs IPv6 (see "Pooler address" above).');
  }
  // A LOCK OR ACCEPTED TAIL TIMEOUT IS RETRIED. Every migration from 0068 on gives up on a
  // lock after a couple of seconds rather than queueing Takes behind it, so "could not get the
  // lock" is an expected, harmless outcome at a busy moment, and pushing again picks up exactly
  // the files still pending.
  const { status: pushed, locked } = await pushWithLockRetries(
    () => runSupabase(PUSH_ARGS, token, { capture: true, cwd }),
    {
      gated: new Map(apply.filter((m) => m.liveTail).map((m) => [m.version, {
        statements: m.liveTail,
        ledgerIndex: m.liveLedgerIndex,
      }])),
      say: (text) => console.error(text),
    },
  );

  console.log('\nSnapshotting after…');
  const after = await snapshot(ref, token);
  const changes = diffSnapshots(before, after);
  // For the retry's advisor step: ask them only when this push wrote a ledger row.
  if (changes.ledger?.added?.length && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'applied=true\n');

  console.log(`\n── What changed on ${ref} ──────────────────────────────────────────`);
  if (!Object.keys(changes).length) {
    console.log('  nothing: no privilege, column, policy or ledger row differs.');
  }
  for (const [key, { added, removed }] of Object.entries(changes)) {
    console.log(`  ${key}: +${added.length} -${removed.length}`);
    for (const x of added) console.log(`    + ${x}`);
    for (const x of removed) console.log(`    - ${x}`);
  }

  if (locked) {
    if (locked.ledger) console.error(
      `\nLEDGER TIMEOUT: ${locked.file}'s final ledger write timed out ${LOCK_RETRY_WAITS_MS.length + 1} times. ` +
        'The final transaction rolled back. The next landing or the 30-minute retry tries again.',
    );
    else console.error(
      `\nLOCK TIMEOUT: ${locked.file} could not get a lock within its lock_timeout, ` +
        `${LOCK_RETRY_WAITS_MS.length + 1} times. Nothing in that file was applied (unless it builds an ` +
        'index concurrently: then the statements before the build were, and a failed build leaves an ' +
        'invalid index the file drops when it runs again), and nothing after it ' +
        'was attempted; the diff above is what did land. Something held the table longer than the ' +
        'migration may wait, which is the guard working, not a broken migration. The next landing ' +
        'or the 30-minute retry tries again, or re-run this job.',
    );
    sayRetry(timeoutRetryDetails(ref, locked));
    return pushed;
  }
  if (pushed !== 0) {
    console.error(`\nsupabase db push exited ${pushed}. The diff above is what actually landed.`);
    return pushed;
  }

  // The push says it worked; the ledger says what it wrote. A version that is not four digits
  // here means something applied the file by a route that is not `db push`.
  const ledgerAdded = changes.ledger?.added || [];
  const expected = apply.map((m) => m.version);
  const wrote = ledgerAdded.map((row) => row.split(' ')[0]).sort();
  if (wrote.join(',') !== expected.sort().join(',')) {
    console.error(`\nLEDGER MISMATCH: expected rows for ${expected.join(', ')}, got ${wrote.join(', ') || 'none'}.`);
    return 1;
  }
  console.log(`\nApplied ${expected.length} migration(s): ${expected.join(', ')}.`);
  const cleaned = production && apply.some(isCleanup) ? rollbackLine([...decision.appliedFiles.map((f) => f.slice(0, 4)), ...expected]) : null;
  if (cleaned) {
    console.log(cleaned);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${cleaned}\n`);
  }
  if (asJson) console.log(JSON.stringify({ ...decision, changes }));
  if (process.env.GITHUB_ACTIONS !== 'true' && production) askAdvisorsAfterHandApply(asJson);
  return 0;
}

/**
 * A migration applied BY HAND (a held live-path one, `--live NNNN`) is checked by the advisors here,
 * while the person who applied it is still at the keyboard. Post-land asks them after every push it
 * makes itself; without this a hand-applied migration was first seen by the next, unrelated landing,
 * which then went red for something it did not ship (0072, applied by hand: eight landings red in a
 * row). The findings never undo the apply - the migration stays applied - so this only reports.
 * With `--json` its words go to stderr, so stdout stays the one JSON document.
 */
function askAdvisorsAfterHandApply(asJson) {
  (asJson ? console.error : console.log)('\nAsking the Supabase advisors about what was just applied (scripts/supabase-advisors.mjs)…');
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/supabase-advisors.mjs')], { stdio: ['ignore', asJson ? 2 : 1, 2], env: process.env, windowsHide: true });
  if (r.status === 1) {
    console.error(
      '\nNEW ADVISOR FINDINGS since supabase/advisor-baseline.json (above). The next landing\'s post-land run ' +
        'fails on them until they are fixed, or accepted by re-recording the baseline with the judgement ' +
        'written down (`node scripts/supabase-advisors.mjs --update-baseline`, docs/STACK_FRESHNESS.md). ' +
        'Do that now, on a branch, so the next landing stays green.',
    );
  } else if (r.status !== 0) {
    console.error(`\nThe advisors could not be asked (exit ${r.status}); run \`npm run check:advisors\` before the next landing.`);
  }
}

// Only run when invoked directly - the test imports the classifier from this same file.
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const argv = process.argv.slice(2);
  if (flag(argv, '--json') || flag(argv, '--dry-run')) notices.off = true;
  process.exitCode = await main(argv);
  if (noticing() && !notices.retry) console.log(`::notice title=${SETTLED_TITLE}::nothing for a later run to retry`);
}
