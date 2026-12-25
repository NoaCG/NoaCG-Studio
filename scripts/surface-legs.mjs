#!/usr/bin/env node
// AC-4's CI compatibility legs (docs/work-specs/live-safe-migrations/spec.md L4; issue #756): a
// branch with a surface migration is proven against old and new code on a LOCAL Supabase stack
// before it queues. Nothing here changes what runs in production.
//
//   node scripts/surface-legs.mjs decide --base <sha>
//        Which migrations this branch adds that touch the live surface (db-push's live-path test,
//        with the surface scripts/live-surface.mjs derives). Writes `run`, `legs` and `files` to
//        $GITHUB_OUTPUT when set. A missing base fails toward running.
//   node scripts/surface-legs.mjs hold-back --files <a.sql,b.sql> --to <dir>
//        Moves those files out of supabase/migrations, so the stack comes up at the old schema.
//   node scripts/surface-legs.mjs run --held <dir> [--build <commit> ...] [--companion <tag>]
//        The legs, on the stack the environment names (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY,
//        SUPABASE_DB_URL), all on this machine; no admin key is read. `--build` defaults to the commit
//        https://noacg.studio/version.json names, and then every older build and Companion version
//        still open is checked too (the public `running_versions` row, 0199). `--companion` defaults
//        to the newest `companion-v*` tag.
//
// THE LEGS, in this order on one stack:
//   old schema   the branch head's live-client calls must exist in the old schema, with the
//                argument names they pass, so new code works before its migration applies. A call
//                to a missing function that production's build already makes, with the same argument
//                names, is not this branch's: it is reported and does not fail the leg.
//   snapshot     each held file applied as `db push` applies it (one transaction with its ledger
//                row); the surface catalog before and after must need no stronger kind than the
//                file's `-- live-path <kind>:` header declares.
//   old build    each old build's live-client calls against the new schema: every function, table
//                and column still there, the argument names still accepted, and no result column
//                or answer key it names gone. The builds are production's and each other one still
//                open, about a second each; those are read only when the branch changes an object
//                that was there before, since a new object cannot break them.
//   companion    each released Companion module's protocol (pair, hello, press, seen) called before
//                and after: no call that answered may fail, and no answer key the module's source
//                names may go.
//   join         an anonymous Realtime join on each surface topic prefix, before and after: a
//                prefix that admitted the old client must still admit it.
//
// A name counts as read by a build when its live code holds the word (a plain match, so a false
// positive can only hold the branch, as L5's check 2).

import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyMigration, livePathKind, normalize, splitStatements, LIVE_PATH_FUNCTIONS, LIVE_PATH_PREFIX, LIVE_PATH_TABLES } from './db-push.mjs';
import { productionCommit, readRunningVersions, repository, staleRow } from './cleanup-proof.mjs';
import { clientSurface, gitTree, LIVE_CLIENTS, ROOT, scanSource } from './live-surface.mjs';
import { assertLocal } from './live-path-stall.mjs';

const MIGRATIONS = 'supabase/migrations';
const MIGRATION_FILE = /^(\d+)_(.+)\.sql$/;
/** The files whose change runs the job for its seeded failures even with no surface migration. */
export const LEGS_FILES = [
  'scripts/surface-legs.mjs', 'scripts/surface-legs.seeded.mjs', 'scripts/surface-legs-fixtures/',
  // What the legs stand on: the surface, the kinds, the stack and the job itself.
  'scripts/live-surface.mjs', 'scripts/db-push.mjs', 'scripts/cleanup-proof.mjs', 'scripts/configured-stack.mjs', 'scripts/local-stack.mjs', '.github/actions/configured-stack/', '.github/workflows/ci.yml',
];
export const COMPANION_ENTRY = 'companion-module/src/main.ts';
export const KINDS = ['add', 'change', 'cleanup'];
const rank = (kind) => KINDS.indexOf(kind);

// ── Deciding ──────────────────────────────────────────────────────────────────────────────────

const git = (args, root = ROOT) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });

/**
 * What this branch's legs have to do, from the diff against `base` (or, when that is unusable, the
 * merge base with origin/main). `surface` are the migrations it adds that touch the live surface;
 * `files` are those and every migration it adds after the first of them, all held back so the old
 * schema is what production has and applied again in number order; `edited` are existing surface
 * migrations it changes (the old schema already holds them, so the legs fail); `legs` says the
 * legs' own code changed. With no usable base at all, `blind` is set and the run fails rather
 * than pass with nothing checked.
 */
export function decide(base, root = ROOT) {
  const usable = (rev) => rev && git(['cat-file', '-e', `${rev}^{commit}`], root).status === 0;
  let from = base;
  let note = '';
  if (!usable(from)) {
    from = git(['merge-base', 'origin/main', 'HEAD'], root).stdout.trim();
    note = `base '${base ?? ''}' is not usable here, so the diff is from origin/main's merge base; `;
    if (!usable(from)) return { run: true, legs: true, blind: true, surface: [], files: [], edited: [], why: `no usable base ('${base ?? ''}', nor a merge base with origin/main): the legs cannot tell what to prove, so they fail` };
  }
  const listed = git(['diff', '--name-status', '--no-renames', from, 'HEAD', '--', MIGRATIONS, ...LEGS_FILES], root);
  if (listed.status !== 0) return { run: true, legs: true, blind: true, surface: [], files: [], edited: [], why: `git diff failed: ${listed.stderr.trim()}` };
  const added = [];
  const surface = [];
  const edited = [];
  let legs = false;
  for (const line of listed.stdout.split('\n').filter(Boolean)) {
    const [status, path] = line.split('\t');
    if (!path.startsWith(`${MIGRATIONS}/`)) { legs = true; continue; }
    const m = MIGRATION_FILE.exec(basename(path));
    if (!m || status === 'D') continue;
    if (status === 'A') added.push(path);
    const text = readFileSync(join(root, path), 'utf8');
    if (!classifyMigration(m[1], m[2], text).livePath.is) continue;
    (status === 'A' ? surface : edited).push(path);
  }
  surface.sort();
  const files = surface.length ? added.sort().filter((f) => f >= surface[0]) : [];
  const run = legs || surface.length > 0 || edited.length > 0;
  const why = note + (surface.length || edited.length
    ? `surface migrations: ${[...surface, ...edited].map((f) => basename(f)).join(', ')}`
    : legs ? 'no surface migration; the legs\' own code changed, so their seeded failures run' : 'no surface migration: the legs do not run');
  return { run, legs, blind: false, surface, files, edited, why };
}

// ── The database ──────────────────────────────────────────────────────────────────────────────

export { assertLocal };

/** Run psql on the local database with `steps` (each `['-c', sql]` or `['-f', file]`) in order;
 *  returns stdout. */
function runPsql(dbUrl, steps, single = false) {
  const args = [assertLocal(dbUrl), '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', ...(single ? ['--single-transaction'] : []), ...steps.flat()];
  const out = spawnSync('psql', args, { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  if (out.status !== 0) throw new Error(`psql failed: ${(out.stderr || out.stdout).trim()}`);
  return out.stdout;
}

/** Run SQL through psql; returns stdout. `file` applies a file in one transaction with `then`. */
export function psql(dbUrl, { sql, file, then } = {}) {
  const steps = [file && ['-f', file], sql && ['-c', sql], then && ['-c', then]].filter(Boolean);
  return runPsql(dbUrl, steps, Boolean(file));
}

/** The catalog the legs compare: every public function and table, and realtime.messages. */
export const SNAPSHOT_SQL = `
select json_build_object(
  'functions', coalesce((select json_agg(json_build_object(
      'name', p.proname,
      'identity', pg_get_function_identity_arguments(p.oid),
      'args', pg_get_function_arguments(p.oid),
      'result', pg_get_function_result(p.oid),
      'acl', coalesce((select json_agg(x order by x) from (select case when a.grantee = 0 then 'public' else a.grantee::regrole::text end || ':' || a.privilege_type as x
        from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a) acl), '[]'::json),
      'definer', p.prosecdef,
      'config', coalesce(array_to_string(p.proconfig, ','), ''),
      'body', p.prosrc) order by p.proname, pg_get_function_identity_arguments(p.oid))
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind in ('f', 'p')), '[]'::json),
  'tables', coalesce((select json_agg(json_build_object(
      'name', case when n.nspname = 'public' then c.relname else n.nspname || '.' || c.relname end,
      'columns', coalesce((select json_agg(json_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod),
          'notnull', a.attnotnull, 'default', pg_get_expr(d.adbin, d.adrelid)) order by a.attnum)
        from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped), '[]'::json),
      'acl', coalesce((select json_agg(x order by x) from (select case when a.grantee = 0 then 'public' else a.grantee::regrole::text end || ':' || a.privilege_type as x
        from aclexplode(c.relacl) a) acl), '[]'::json),
      'policies', coalesce((select json_agg(json_build_object('name', po.polname, 'permissive', po.polpermissive, 'cmd', po.polcmd,
          'roles', (select array_agg(r::regrole::text order by 1) from unnest(po.polroles) r),
          'using', pg_get_expr(po.polqual, po.polrelid), 'check', pg_get_expr(po.polwithcheck, po.polrelid)) order by po.polname)
        from pg_policy po where po.polrelid = c.oid), '[]'::json),
      'triggers', coalesce((select json_agg(json_build_object('name', t.tgname, 'def', pg_get_triggerdef(t.oid)) order by t.tgname)
        from pg_trigger t where t.tgrelid = c.oid and not t.tgisinternal), '[]'::json),
      'constraints', coalesce((select json_agg(json_build_object('name', k.conname, 'def', pg_get_constraintdef(k.oid)) order by k.conname)
        from pg_constraint k where k.conrelid = c.oid), '[]'::json)) order by n.nspname, c.relname)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p', 'v', 'm') and (n.nspname = 'public' or (n.nspname = 'realtime' and c.relname = 'messages'))), '[]'::json))`;

/** The catalog snapshot of the stack at `dbUrl`. */
export function snapshot(dbUrl) {
  return JSON.parse(psql(dbUrl, { sql: SNAPSHOT_SQL }).trim());
}

/** The snapshot with `file` applied inside a transaction that is rolled back: what the catalog
 *  would be, with nothing left behind. */
export function snapshotWith(dbUrl, file) {
  const out = runPsql(dbUrl, [['-c', 'begin'], ['-f', file], ['-c', SNAPSHOT_SQL], ['-c', 'rollback']]);
  return JSON.parse(out.trim().split('\n').at(-1));
}

// ── Reading a snapshot ────────────────────────────────────────────────────────────────────────

const SQL_TYPES = new Set(['text', 'int', 'integer', 'bigint', 'smallint', 'numeric', 'boolean', 'bool', 'jsonb', 'json', 'uuid', 'date', 'timestamptz', 'timestamp', 'interval', 'real', 'double', 'varchar', 'character', 'bytea', 'regclass', 'regproc', 'regprocedure', 'public', 'record']);

/** Results with no named parts, as pg_get_function_result writes them: a number, a yes or no, an
 *  id, nothing, a plain list of texts. Plain text is not one of them: text can carry JSON. The
 *  name of an OUT parameter is read by resultColumns. */
const KEYLESS_RESULTS = new Set(['smallint', 'integer', 'bigint', 'numeric', 'real', 'double precision', 'boolean', 'uuid', 'void', 'text[]']);

/** The calls that make JSON from values. Given a row, each writes its column names as keys. */
const MAKES_JSON = /\b(?:to_jsonb?|row_to_json|array_to_json|jsonb?_(?:object_)?agg(?:_\w+)?|jsonb?_build_(?:object|array)|json_(?:object|array|objectagg|arrayagg|scalar))\s*\(/i;

/** The literal keys a function could answer with, or write into a stored record: each `'word'`
 *  followed by a comma (the key position of jsonb_build_object and json_build_object), and
 *  `as word` column aliases. Aliases are left out only where the result has no named parts and the
 *  body itself makes no JSON (issue #4367). A row handed to another function that makes JSON of it
 *  is not seen; no migration has one. The body is tested whole: a `--` may stand in a string. */
export function answerKeys({ body, result }) {
  const keys = new Set();
  const text = String(body ?? '').replace(/--[^\n]*/g, ' ');
  for (const m of text.matchAll(/'([a-z_][a-z0-9_]*)'\s*,/gi)) keys.add(m[1]);
  if (KEYLESS_RESULTS.has(result) && !MAKES_JSON.test(body)) return keys;
  for (const m of text.matchAll(/\bas\s+"?([a-z_][a-z0-9_]*)"?/gi)) if (!SQL_TYPES.has(m[1].toLowerCase())) keys.add(m[1]);
  return keys;
}

/** A function result's column names: `TABLE(a type, ...)` and OUT parameters; [] for a scalar. */
export function resultColumns(fn) {
  const cols = [];
  const table = /^TABLE\((.*)\)$/s.exec(fn.result ?? '');
  if (table) for (const part of splitTop(table[1])) cols.push(part.trim().split(/\s+/)[0].replace(/"/g, ''));
  for (const part of splitTop(fn.args ?? '')) {
    const m = /^\s*(?:OUT|INOUT)\s+"?(\w+)"?/.exec(part);
    if (m) cols.push(m[1]);
  }
  return cols;
}

/** A function's input arguments: `[{ name, defaulted }]`. */
export function inputArgs(fn) {
  return splitTop(fn.args ?? '').filter((p) => p.trim() && !/^\s*OUT\s/.test(p)).map((p) => {
    const words = p.trim().replace(/^(?:IN|INOUT|VARIADIC)\s+/, '').split(/\s+/);
    return { name: words[0].replace(/"/g, ''), defaulted: /\bDEFAULT\b/i.test(p) };
  });
}

function splitTop(text) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === "'") { const end = text.indexOf("'", i + 1); i = end < 0 ? text.length : end; }
    else if (ch === ',' && depth === 0) { parts.push(text.slice(from, i)); from = i + 1; }
  }
  if (text.slice(from).trim()) parts.push(text.slice(from));
  return parts;
}

/** Topic prefixes a realtime.messages policy admits (`realtime.topic() ~ '^cmd-...'`). */
export function policyPrefixes(policy) {
  const out = new Set();
  for (const m of `${policy.using ?? ''} ${policy.check ?? ''}`.matchAll(/'\^([a-z][a-z0-9]*(?:-[a-z0-9]+)*-)/g)) out.add(m[1]);
  return out;
}

const isSurfaceFunction = (name) => name.startsWith(LIVE_PATH_PREFIX) || LIVE_PATH_FUNCTIONS.includes(name);
const isSurfaceTable = (name) => name === 'realtime.messages' || name.startsWith(LIVE_PATH_PREFIX) || LIVE_PATH_TABLES.includes(name);
const byName = (list) => new Map(list.map((x) => [x.name, x]));
const group = (list) => { const g = new Map(); for (const f of list) g.set(f.name, [...(g.get(f.name) ?? []), f]); return g; };

/**
 * What a file did to the live surface, from the catalog before and after it: `[{ kind, why }]`,
 * one per difference. `surface` (default: the live surface in force) says which existing names
 * are live; every new name is an add.
 */
export function surfaceChanges(before, after, { isFunction = isSurfaceFunction, isTable = isSurfaceTable } = {}) {
  const out = [];
  const say = (kind, why) => out.push({ kind, why });
  const fb = group(before.functions);
  const fa = group(after.functions);
  for (const [name, now] of fa) {
    const was = fb.get(name);
    if (!was) { say('add', `new function ${name}`); continue; }
    if (!isFunction(name)) continue;
    const old = new Map(was.map((f) => [f.identity, f]));
    for (const f of now) {
      const o = old.get(f.identity);
      if (!o) { say('change', `${name}(${f.identity}) overloads the existing ${name}`); continue; }
      for (const field of ['args', 'result', 'body', 'definer', 'config']) {
        if (o[field] !== f[field]) say('change', `${name}(${f.identity}): its ${field === 'args' ? 'argument names or defaults' : field} changed`);
      }
      const gone = o.acl.filter((a) => !f.acl.includes(a));
      const added = f.acl.filter((a) => !o.acl.includes(a));
      if (gone.length) say('cleanup', `${name}(${f.identity}) revokes ${gone.join(', ')}`);
      if (added.length) say('change', `${name}(${f.identity}) grants ${added.join(', ')}`);
    }
    const identities = new Set(now.map((f) => f.identity));
    for (const o of was) if (!identities.has(o.identity)) say('cleanup', `${name}(${o.identity}) is dropped`);
  }
  for (const [name, was] of fb) if (!fa.has(name) && isFunction(name)) for (const o of was) say('cleanup', `${name}(${o.identity}) is dropped`);

  const tb = byName(before.tables);
  const ta = byName(after.tables);
  for (const [name, t] of ta) {
    const o = tb.get(name);
    if (!o) { say('add', `new table ${name}`); continue; }
    if (!isTable(name)) continue;
    const oc = byName(o.columns);
    const nc = byName(t.columns);
    for (const [col, c] of nc) {
      const was = oc.get(col);
      if (!was) { say(c.notnull && c.default === null ? 'change' : 'add', `${name}.${col} is ${c.notnull && c.default === null ? 'a new NOT NULL column with no default' : 'a new column'}`); continue; }
      if (was.type !== c.type) say('change', `${name}.${col} changes type ${was.type} to ${c.type}`);
      if (!was.notnull && c.notnull) say('change', `${name}.${col} becomes NOT NULL`);
      if (was.default !== c.default) say('change', `${name}.${col} changes its default`);
    }
    for (const col of oc.keys()) if (!nc.has(col)) say('cleanup', `${name}.${col} is dropped`);
    const gone = o.acl.filter((a) => !t.acl.includes(a));
    const added = t.acl.filter((a) => !o.acl.includes(a));
    if (gone.length) say('cleanup', `${name} revokes ${gone.join(', ')}`);
    if (added.length) say('change', `${name} grants ${added.join(', ')}`);
    const op = byName(o.policies);
    const known = new Set(o.policies.flatMap((p) => [...policyPrefixes(p)]));
    for (const [pn, p] of byName(t.policies)) {
      const was = op.get(pn);
      if (was && JSON.stringify(was) === JSON.stringify(p)) continue;
      if (was) { say('cleanup', `policy ${pn} on ${name} changes`); continue; }
      if (!p.permissive) { say('cleanup', `restrictive policy ${pn} on ${name}`); continue; }
      if (name === 'realtime.messages') {
        const prefixes = [...policyPrefixes(p)];
        if (prefixes.length && prefixes.every((x) => ![...known].some((k) => x.startsWith(k) || k.startsWith(x)))) say('add', `policy ${pn} admits the new topic prefix ${prefixes.join(', ')}`);
        else say('cleanup', `policy ${pn} on realtime.messages reaches existing topics`);
        continue;
      }
      say('change', `new policy ${pn} on ${name}`);
    }
    for (const pn of op.keys()) if (!t.policies.some((p) => p.name === pn)) say('cleanup', `policy ${pn} on ${name} is dropped`);
    for (const field of ['triggers', 'constraints']) {
      const was = byName(o[field]);
      const now = byName(t[field]);
      for (const [n, x] of now) {
        if (!was.has(n)) say('change', `new ${field.slice(0, -1)} ${n} on ${name}`);
        else if (was.get(n).def !== x.def) say('change', `${field.slice(0, -1)} ${n} on ${name} changes`);
      }
      for (const n of was.keys()) if (!now.has(n)) say('cleanup', `${field.slice(0, -1)} ${n} on ${name} is dropped`);
    }
  }
  for (const name of tb.keys()) if (!ta.has(name) && isTable(name)) say('cleanup', `${name} is dropped`);
  return out;
}

/** The snapshot leg's verdict on one file: problems, or [] when its header covers what it did. */
export function kindProblems(file, text, changes) {
  const header = livePathKind(text);
  const needed = changes.reduce((k, c) => (rank(c.kind) > rank(k) ? c.kind : k), 'add');
  const stronger = changes.filter((c) => rank(c.kind) > 0);
  if (!header?.kind) {
    return stronger.length ? [`${file} declares no kind but changes the live surface: ${stronger.map((c) => c.why).join('; ')}`] : [];
  }
  if (rank(needed) <= rank(header.kind)) return [];
  return [`${file} declares \`${header.kind}\` but its real surface diff is a ${needed}: ${changes.filter((c) => rank(c.kind) > rank(header.kind)).map((c) => c.why).join('; ')}`];
}

// ── A build's calls ───────────────────────────────────────────────────────────────────────────

/**
 * What a build's live clients use: its client surface, the words its live code holds, and the
 * argument names each of its `rpc('name', { ... })` calls passes (where the object is literal).
 * `mentions` counts how often its live strings name a function, so a call through a helper shows.
 */
export function buildCalls(tree, entries = LIVE_CLIENTS) {
  if (!entries.some((e) => tree.read(e) !== null)) throw new Error(`none of ${entries.join(', ')} is in this build: nothing to check it by`);
  const { surface, reach } = clientSurface(tree, entries);
  const args = new Map();
  for (const text of reach.texts) {
    const { masked } = scanSource(text);
    for (const m of text.matchAll(/\brpc\s*(?:<[^>]*>)?\(\s*['"`]([a-z_][a-z0-9_]*)['"`]\s*,\s*\{/g)) {
      const names = topLevelKeys(masked, m.index + m[0].length);
      if (names) args.set(m[1], [...(args.get(m[1]) ?? []), names]);
    }
  }
  const mentions = new Map();
  for (const s of reach.strings) for (const w of s.value.match(/[a-z_][a-z0-9_]*/g) ?? []) mentions.set(w, (mentions.get(w) ?? 0) + 1);
  return { surface, words: reach.words, strings: new Set(reach.strings.map((s) => s.value)), args, mentions };
}

/** The keys of an object literal whose body starts at `from` in masked source (strings blanked),
 *  at its own depth only; null when a spread or computed key makes them unknowable. */
export function topLevelKeys(masked, from) {
  const keys = [];
  let depth = 0;
  let expectKey = true;
  for (let i = from; i < masked.length; i++) {
    const ch = masked[i];
    if ('{[('.includes(ch)) { if (depth === 0 && expectKey && ch === '[') return null; depth++; continue; }
    if ('}])'.includes(ch)) { if (depth === 0) return keys; depth--; continue; }
    if (depth > 0) continue;
    if (ch === ',') { expectKey = true; continue; }
    if (!expectKey || /\s/.test(ch)) continue;
    if (masked.startsWith('...', i)) return null;
    const m = /^[A-Za-z_$][\w$]*/.exec(masked.slice(i, i + 200));
    if (m) { keys.push(m[0]); i += m[0].length - 1; }
    expectKey = false;
  }
  return null;
}

/** The roles live clients call as: the anon key, and a signed-in operator. */
const CLIENT_ROLES = ['anon', 'authenticated'];
const canExecute = (fns, role) => fns.some((f) => f.acl.includes(`${role}:EXECUTE`) || f.acl.includes('public:EXECUTE'));

/** Whether `fns` (one name's overloads) accepts a call passing exactly `names`. */
const accepts = (fns, names) => fns.some((f) => {
  const ins = inputArgs(f);
  return names.every((n) => ins.some((a) => a.name === n)) && ins.every((a) => a.defaulted || names.includes(a.name));
});

/** Whether every build in `live` calls `name` exactly as this build does: the same argument names in
 *  the calls that can be read, and the name in as many strings, so an added call that cannot be
 *  read (through a helper, or with a spread) is not taken as theirs. */
const alreadyLive = (calls, live, name) => {
  const use = (c) => [c.mentions?.get(name) ?? 0, ...(c.args.get(name) ?? []).map((names) => [...names].sort().join()).sort()].join(' ');
  return live.length > 0 && calls.args.has(name) && live.every((b) => use(b) === use(calls));
};

/**
 * Where a build's calls stop working between two catalogs: problems for what worked on `before`
 * and does not on `after`. The old-schema leg passes (old catalog, old catalog) as a single
 * catalog check through `onlyAfter`, with the old builds' calls as `live`: a function both lack and
 * every one of those builds already calls the same way is not a call the branch adds.
 */
export function callProblems(calls, before, after, { label, onlyAfter = false, live = [] } = {}) {
  const problems = [];
  const reads = (name) => calls.words.has(name) || calls.strings.has(name);
  const fb = group(before.functions);
  const fa = group(after.functions);
  const tb = byName(before.tables);
  const ta = byName(after.tables);
  for (const name of calls.surface.functions) {
    const now = fa.get(name);
    if (!now && onlyAfter && alreadyLive(calls, live, name)) continue;
    if (!now) { if (onlyAfter || fb.has(name)) problems.push(`${label} calls ${name}, which ${onlyAfter ? 'the old schema lacks' : 'the new schema drops'}`); continue; }
    for (const names of calls.args.get(name) ?? []) {
      if (!accepts(now, names) && (onlyAfter || accepts(fb.get(name) ?? [], names))) {
        problems.push(`${label} calls ${name}(${names.join(', ')}), which ${onlyAfter ? 'the old schema' : 'the new schema'} does not accept: ${now.map((f) => `${name}(${f.args})`).join(' | ')}`);
      }
    }
    if (onlyAfter) continue;
    const was = fb.get(name) ?? [];
    for (const role of CLIENT_ROLES) {
      if (canExecute(was, role) && !canExecute(now, role)) problems.push(`${label} calls ${name}, which the new schema no longer lets ${role} execute`);
    }
    const lostCols = new Set(was.flatMap(resultColumns));
    for (const c of now.flatMap(resultColumns)) lostCols.delete(c);
    for (const c of lostCols) if (reads(c)) problems.push(`${label} reads ${name}'s result column ${c}, which the new schema drops`);
    const lostKeys = new Set(was.flatMap((f) => [...answerKeys(f)]));
    for (const f of now) for (const k of answerKeys(f)) lostKeys.delete(k);
    for (const k of lostKeys) if (reads(k)) problems.push(`${label} reads ${name}'s answer key ${k}, which the new schema no longer answers`);
  }
  for (const t of calls.surface.tables) {
    const now = ta.get(t);
    if (!now) { if (onlyAfter || tb.has(t)) problems.push(`${label} uses table ${t}, which ${onlyAfter ? 'the old schema lacks' : 'the new schema drops'}`); continue; }
    const have = new Set(now.columns.map((c) => c.name));
    const had = new Set((tb.get(t)?.columns ?? []).map((c) => c.name));
    for (const c of calls.surface.columns[t] ?? []) {
      if (!have.has(c) && (onlyAfter || had.has(c))) problems.push(`${label} uses ${t}.${c}, which ${onlyAfter ? 'the old schema lacks' : 'the new schema drops'}`);
    }
    if (onlyAfter) continue;
    const lost = (tb.get(t)?.acl ?? []).filter((a) => CLIENT_ROLES.some((r) => a.startsWith(`${r}:`)) && !now.acl.includes(a));
    if (lost.length) problems.push(`${label} uses table ${t}, and the new schema revokes ${lost.join(', ')}`);
  }
  return problems;
}

// ── Answers and joins, through the stack's own API ───────────────────────────────────────────

/** Every key path of an answer: `a`, `a.b`, `a[].c`. */
export function keyPaths(value, at = '') {
  const out = new Set();
  if (Array.isArray(value)) for (const v of value) for (const p of keyPaths(v, `${at}[]`)) out.add(p);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      const p = at ? `${at}.${k}` : k;
      out.add(p);
      for (const q of keyPaths(v, p)) out.add(q);
    }
  }
  return out;
}

/** Where the answers of one client's protocol narrowed: a call that answered and now fails, or a
 *  key path that went, when the client's source names its last key. */
export function answerProblems(before, after, words, label) {
  const problems = [];
  for (const [call, was] of Object.entries(before)) {
    const now = after[call];
    if (was.error) continue;
    if (!now || now.error) { problems.push(`${label}: ${call} answered before and now fails: ${now?.error ?? 'not called'}`); continue; }
    const have = keyPaths(now.data);
    for (const p of keyPaths(was.data)) {
      const key = p.split(/[.[\]]+/).filter(Boolean).at(-1);
      if (!have.has(p) && words.has(key)) problems.push(`${label}: ${call}'s answer lost ${p}, which the module reads`);
    }
  }
  return problems;
}

/** Prefixes that admitted an old client before and refuse it now. */
export function joinProblems(before, after) {
  return Object.entries(before).filter(([p, ok]) => ok && !after[p]).map(([p]) => `an anonymous client can no longer join ${p}* (it could on the old schema)`);
}

export function stackEnv(env = process.env) {
  const need = { url: 'VITE_SUPABASE_URL', anon: 'VITE_SUPABASE_ANON_KEY', db: 'SUPABASE_DB_URL' };
  const out = {};
  for (const [k, v] of Object.entries(need)) {
    if (!env[v]) throw new Error(`${v} is not set: the legs need the local stack configured-stack exports`);
    out[k] = env[v];
  }
  assertLocal(out.url);
  assertLocal(out.db);
  return out;
}

const supabase = async () => (await import('@supabase/supabase-js')).createClient;

/** Ask PostgREST to reload its schema and wait until it answers again. */
export async function reloadApi(stack) {
  psql(stack.db, { sql: "notify pgrst, 'reload schema'" });
  await new Promise((r) => setTimeout(r, 1500));
  for (let i = 0; i < 20; i++) {
    const res = await fetch(`${stack.url}/rest/v1/`, { headers: { apikey: stack.anon } }).catch(() => null);
    if (res?.ok) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('PostgREST did not answer after a schema reload');
}

/**
 * The released Companion module's protocol, as the module and a page make it: a page starts
 * pairing and claims the production, the module finishes pairing, then hello, press and seen.
 * Returns `{ call: { data } | { error } }`, and the panel's topics.
 */
export async function companionAnswers(stack) {
  const createClient = await supabase();
  const opts = { auth: { persistSession: false, autoRefreshToken: false } };
  // The owner and the production are written straight into the local database: the legs hold no
  // admin key, so nothing here could reach a hosted project.
  const owner = randomUUID();
  const showId = randomUUID();
  const slug = psql(stack.db, { sql: `insert into auth.users (id, instance_id, aud, role, email, created_at, updated_at)
      values ('${owner}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'surface-legs-${owner}@noacg.local', now(), now());
    insert into public.control_shows (id, owner_id, title, output) values ('${showId}', '${owner}', 'Surface legs', '{"v":1,"graphics":[],"cues":[]}')
      returning slug` }).trim();
  const call = async (c, name, args) => {
    const { data, error: e } = await c.rpc(name, args);
    return e ? { error: `${e.code ?? ''} ${e.message}`.trim() } : { data };
  };
  const page = createClient(stack.url, stack.anon, opts);
  const module = createClient(stack.url, stack.anon, opts);
  const out = {};
  out.panel_pair_start = await call(page, 'panel_pair_start', { p_slug: slug });
  out.panel_claim = await call(page, 'panel_claim', { p_slug: slug, p_page: 'surfacelegspage1', p_where: 'control', p_label: 'Surface legs' });
  out.panel_pair_finish = await call(module, 'panel_pair_finish', { p_code: out.panel_pair_start.data?.code ?? '', p_label: 'Surface legs deck' });
  const key = out.panel_pair_finish.data?.key ?? '';
  out.panel_hello = await call(module, 'panel_hello', { p_key: key });
  out.panel_press = await call(module, 'panel_press', { p_key: key, p_press: { verb: 'take', target: 'cue_a', seen: 1, id: 'abcdef:1' } });
  out.panel_seen = await call(module, 'panel_seen', { p_key: key, p_version: '0.0.0', p_status: 'ok' });
  psql(stack.db, { sql: `delete from auth.users where id = '${owner}'` });
  return out;
}

/** A topic name a prefix's policy could admit, in each shape the live topics use. */
const topicShapes = (prefix) => [`${prefix}${randomUUID()}`, `${prefix}${randomBytes(16).toString('hex')}`];

/** Whether an anonymous client joins each prefix's private topic, on a fresh socket each time
 *  (Realtime keeps a join's answer for its connection). */
export async function joins(stack, prefixes) {
  const createClient = await supabase();
  const joinOnce = async (topic) => {
    const c = createClient(stack.url, stack.anon, { auth: { persistSession: false, autoRefreshToken: false } });
    const status = await new Promise((done) => {
      const timer = setTimeout(() => done('NO ANSWER'), 8000);
      c.channel(topic, { config: { private: true } }).subscribe((s) => {
        if (s === 'SUBSCRIBED' || s === 'CHANNEL_ERROR' || s === 'CLOSED') { clearTimeout(timer); done(s); }
      });
    });
    await c.removeAllChannels();
    c.realtime.disconnect();
    return status === 'SUBSCRIBED';
  };
  const joined = await Promise.all(prefixes.map(async (p) => (await Promise.all(topicShapes(p).map(joinOnce))).some(Boolean)));
  return Object.fromEntries(prefixes.map((p, i) => [p, joined[i]]));
}

/** Topic prefixes the old schema's realtime.messages policies admit. */
export function catalogPrefixes(snap) {
  const messages = snap.tables.find((t) => t.name === 'realtime.messages');
  return [...new Set((messages?.policies ?? []).flatMap((p) => [...policyPrefixes(p)]))].sort();
}

// ── Applying a held file ─────────────────────────────────────────────────────────────────────

/** A statement Postgres refuses inside a transaction, which the CLI runs on its own (db-push.mjs,
 *  above FIRST_TIMED_MIGRATION). */
const RUNS_ALONE = /^\s*(?:create\s+(?:unique\s+)?index\s+concurrently\b|reindex\b[\s\S]*\bconcurrently\b|vacuum\b|alter\s+system\b|cluster\b)/i;

/**
 * Apply one migration as `supabase db push` does: its statements and its ledger row in one
 * transaction, except that a statement that must run alone commits what came before it, runs by
 * itself, and the rest follows with the ledger row, all on one session.
 */
export function applyMigration(dbUrl, file) {
  const m = MIGRATION_FILE.exec(basename(file));
  if (!m) throw new Error(`${file} is not a migration file name`);
  const ledger = `insert into supabase_migrations.schema_migrations (version, name) values ('${m[1]}', '${m[2].replace(/'/g, "''")}');`;
  const statements = splitStatements(readFileSync(file, 'utf8'));
  if (!statements.some((st) => RUNS_ALONE.test(normalize(st.raw).code))) return psql(dbUrl, { file, then: ledger });
  const parts = [];
  let batch = [];
  const close = () => { if (batch.length) parts.push('begin;', ...batch, 'commit;'); batch = []; };
  for (const st of statements) {
    if (RUNS_ALONE.test(normalize(st.raw).code)) { close(); parts.push(`${st.raw.trim()};`); } else batch.push(`${st.raw.trim()};`);
  }
  batch.push(ledger);
  close();
  const dir = mkdtempSync(join(tmpdir(), 'surface-legs-apply-'));
  const script = join(dir, basename(file));
  writeFileSync(script, `${parts.join('\n')}\n`);
  return runPsql(dbUrl, [['-f', script]]);
}

// ── The run ──────────────────────────────────────────────────────────────────────────────────

/** The newest released Companion module's tag. */
export function companionTag(root = ROOT) {
  const tags = git(['tag', '--list', 'companion-v*', '--sort=-v:refname'], root).stdout.split('\n').filter(Boolean);
  if (!tags.length) throw new Error('no companion-v* tag here: fetch tags');
  return tags[0];
}

/** Two weeks of landings give about 200. */
const MAX_OPEN_BUILDS = 300;

/**
 * What the public row says is still open, besides `production`: `{ builds, companions, skipped }`,
 * full commit ids newest first and Companion tags. A listed version is a claim anybody holding a
 * production's link can make, so only a commit already on main counts, and nothing is fetched.
 */
export function openVersions(row, { repo, production, newestCompanion, max = MAX_OPEN_BUILDS }) {
  const skipped = [];
  const main = repo.main();
  const listed = new Set();
  for (const build of row.builds) {
    const id = /^[0-9a-f]{7,40}$/.test(build) ? repo.commit(build) : null;
    if (!id || !repo.isAncestor(id, main)) skipped.push(`build ${build}`);
    else if (id !== repo.commit(production)) listed.add(id);
  }
  const builds = repo.newestFirst([...listed]);
  if (builds.length > max) skipped.push(`${builds.length - max} older builds past the first ${max}`);
  const companions = [];
  for (const version of row.panels) {
    const tag = `companion-v${version}`;
    if (!/^[\w.-]+$/.test(version) || !repo.commit(`refs/tags/${tag}`)) skipped.push(`Companion ${version}`);
    else if (tag !== newestCompanion) companions.push(tag);
  }
  return { builds: builds.slice(0, max), companions, skipped };
}

/** Whether every function and table in `before` is in `after` just as it was. */
export function onlyAdds(before, after) {
  const same = (key) => {
    const now = new Set(after[key].map((x) => JSON.stringify(x)));
    return before[key].every((x) => now.has(JSON.stringify(x)));
  };
  return same('functions') && same('tables');
}

/** The same problem in many builds, said once. `found` is `[label, problems[]][]`. */
export function sharedProblems(found) {
  const by = new Map();
  for (const [label, problems] of found) for (const p of problems) by.set(p, [...(by.get(p) ?? []), label]);
  return [...by].map(([p, labels]) => `${p} (${labels.length} still open: ${labels.slice(0, 3).join(', ')}${labels.length > 3 ? ', ...' : ''})`);
}

/**
 * All five legs over a stack at the old schema. `held` are the branch's surface files in number
 * order; `branch` and `builds` are trees ({ read, list }, see live-surface.mjs) with a label;
 * `older` the other builds still open, whose `tree` is a function, read only when needed;
 * `companions` the released modules' trees. Returns `{ legs: { name: problems[] } }`.
 */
export async function runLegs({ stack, held, branch, builds, older = [], companions = [], say = () => {} }) {
  const legs = { 'old schema': [], snapshot: [], 'old build': [], companion: [], join: [] };
  const s0 = snapshot(stack.db);
  const branchCalls = buildCalls(branch.tree);
  const live = builds.map((b) => buildCalls(b.tree));
  const oldSchema = (over) => callProblems(branchCalls, s0, s0, { label: `the branch (${branch.label})`, onlyAfter: true, ...over });
  legs['old schema'] = oldSchema({ live });
  for (const p of oldSchema()) if (!legs['old schema'].includes(p)) say(`old schema: allowed, production's build already makes this call: ${p}`);
  say(`old schema: ${legs['old schema'].length ? 'FAILED' : 'passed'}`);

  const a0 = companions.length ? await companionAnswers(stack) : null;
  const prefixes = catalogPrefixes(s0);
  const j0 = await joins(stack, prefixes);

  let before = s0;
  for (const file of held) {
    applyMigration(stack.db, file);
    const after = snapshot(stack.db);
    const changes = surfaceChanges(before, after);
    const text = readFileSync(file, 'utf8');
    legs.snapshot.push(...kindProblems(basename(file), text, changes));
    say(`snapshot: ${basename(file)} declares ${livePathKind(text)?.kind ?? 'no kind'}; its diff: ${changes.map((c) => `${c.kind} (${c.why})`).join('; ') || 'nothing on the surface'}`);
    before = after;
  }
  await reloadApi(stack);

  for (const [i, b] of builds.entries()) legs['old build'].push(...callProblems(live[i], s0, before, { label: `the ${b.label} build` }));
  const compatible = onlyAdds(s0, before);
  if (!compatible) legs['old build'].push(...sharedProblems(older.map((b) => [b.label, callProblems(buildCalls(b.tree()), s0, before, { label: 'an older build' })])));
  const rest = !older.length ? '' : compatible ? `; ${older.length} older builds still open not read, as nothing they could use changed` : ` and ${older.length} older builds still open`;
  say(`old build (${builds.map((b) => b.label).join(', ')}${rest}): ${legs['old build'].length ? 'FAILED' : 'passed'}`);
  if (companions.length) {
    const a1 = await companionAnswers(stack);
    for (const { label, tree } of companions) {
      const calls = buildCalls(tree, [COMPANION_ENTRY]);
      legs.companion.push(...callProblems(calls, s0, before, { label: `Companion ${label}` }), ...answerProblems(a0, a1, calls.words, `Companion ${label}`));
    }
    say(`companion (${companions.map((c) => c.label).join(', ')}): ${legs.companion.length ? 'FAILED' : 'passed'}`);
  }
  legs.join = joinProblems(j0, await joins(stack, prefixes));
  say(`join (${prefixes.map((p) => `${p}*`).join(', ')}): ${legs.join.length ? 'FAILED' : 'passed'}`);
  return { legs };
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
}
const all = (argv, name) => argv.flatMap((a, i) => (a === name ? [argv[i + 1]] : []));

async function main(argv) {
  const [command] = argv;
  if (command === 'decide') {
    const d = decide(arg(argv, '--base'));
    console.log(`surface legs: ${d.why}`);
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, `run=${d.run}\nlegs=${d.legs}\nblind=${d.blind}\nfiles=${d.files.join(',')}\nedited=${d.edited.join(',')}\n`);
    }
    return 0;
  }
  if (command === 'hold-back') {
    const to = resolve(arg(argv, '--to'));
    mkdirSync(to, { recursive: true });
    for (const f of (arg(argv, '--files') ?? '').split(',').filter(Boolean)) {
      renameSync(join(ROOT, f), join(to, basename(f)));
      console.log(`held back ${f}`);
    }
    return 0;
  }
  if (command === 'run') {
    if (argv.includes('--blind')) {
      console.error('::error title=Surface legs::the plan had no usable diff base, so it cannot tell which migrations to prove. Re-run with a base (a pull request, or a dispatch with diff_base).');
      return 1;
    }
    const edited = (arg(argv, '--edited') ?? '').split(',').filter(Boolean);
    if (edited.length) {
      console.error(`::error title=Surface legs::${edited.join(', ')} edit an existing migration on the live surface. The old schema already holds it, so no leg can prove the edit: put the change in a new file.`);
      return 1;
    }
    const heldDir = arg(argv, '--held');
    const held = heldDir && existsSync(heldDir) ? readdirSync(heldDir).filter((f) => MIGRATION_FILE.test(f)).sort().map((f) => join(heldDir, f)) : [];
    if (!held.length) {
      console.log('surface legs: no surface migration on this branch, so the legs are skipped.');
      return 0;
    }
    const stack = stackEnv();
    const given = all(argv, '--build');
    const newest = arg(argv, '--companion') ?? companionTag();
    let commits = given;
    let open = { builds: [], companions: [], skipped: [] };
    if (!given.length) {
      try {
        commits = [await productionCommit()];
        const row = await readRunningVersions();
        if (row.error) throw new Error(`the public list of running versions: ${row.error}`);
        const stale = staleRow(row, Date.now() / 1000);
        if (stale) throw new Error(stale);
        open = openVersions(row, { repo: repository(), production: commits[0], newestCompanion: newest });
      } catch (error) {
        console.error(`::error title=Surface legs::cannot read which builds are open (${error.message}); re-run, or pass --build <commit>`);
        return 1;
      }
    }
    for (const c of [...commits, newest]) {
      if (git(['cat-file', '-e', `${c}^{commit}`]).status !== 0) git(['fetch', '--quiet', 'origin', c]);
      if (git(['cat-file', '-e', `${c}^{commit}`]).status !== 0) {
        console.error(`::error title=Surface legs::cannot read ${c} here, so the build it names cannot be checked`);
        return 1;
      }
    }
    const short = (c) => c.slice(0, 9);
    const tags = [newest, ...open.companions];
    console.log(`surface legs: ${held.length} held file(s); ${given.length ? 'builds as given' : "production's build"}: ${commits.map(short).join(', ')}; ${open.builds.length} older build(s) still open; Companion ${tags.join(', ')}`);
    if (open.skipped.length) console.log(`::notice title=Surface legs::listed as still open, but not checked: ${open.skipped.slice(0, 10).join(', ')}${open.skipped.length > 10 ? ` and ${open.skipped.length - 10} more` : ''}`);
    const { legs } = await runLegs({
      stack,
      held,
      branch: { label: 'head', tree: gitTree('HEAD') },
      builds: commits.map((c) => ({ label: short(c), tree: gitTree(c) })),
      older: open.builds.map((c) => ({ label: short(c), tree: () => gitTree(c) })),
      companions: tags.map((tag) => ({ label: tag, tree: gitTree(tag) })),
      say: (l) => console.log(`  ${l}`),
    });
    let failed = 0;
    for (const [leg, problems] of Object.entries(legs)) {
      for (const p of problems) { failed++; console.error(`::error title=Surface legs: ${leg}::${p}`); }
    }
    console.log(failed ? `surface legs: ${failed} problem(s)` : 'surface legs: every leg passed');
    return failed ? 1 : 0;
  }
  console.error('usage: surface-legs.mjs decide --base <sha> | hold-back --files <..> --to <dir> | run --held <dir> [--build <commit>]... [--companion <tag>] [--edited <..>]');
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => { console.error(error); process.exitCode = 1; });
}
