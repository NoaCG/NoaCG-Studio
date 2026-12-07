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
//        SUPABASE_SERVICE_ROLE_KEY, SUPABASE_DB_URL). `--build` defaults to the commit
//        https://noacg.studio/version.json names; `--companion` to the newest `companion-v*` tag.
//
// THE LEGS, in this order on one stack:
//   old schema   the branch head's live-client calls must exist in the old schema, with the
//                argument names they pass, so new code works before its migration applies.
//   snapshot     each held file applied as `db push` applies it (one transaction with its ledger
//                row); the surface catalog before and after must need no stronger kind than the
//                file's `-- live-path <kind>:` header declares.
//   old build    each old build's live-client calls against the new schema: every function, table
//                and column still there, the argument names still accepted, and no result column
//                or answer key it names gone. Today the builds are production's alone: L5's floor
//                read, which would list every build seen in 14 days, is not built yet.
//   companion    the released Companion module's protocol (pair, hello, press, seen) called before
//                and after: no call that answered may fail, and no answer key the module's source
//                names may go.
//   join         an anonymous Realtime join on each surface topic prefix, before and after: a
//                prefix that admitted the old client must still admit it.
//
// A name counts as read by a build when its live code holds the word (a plain match, so a false
// positive can only hold the branch, as L5's check 2).

import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyMigration, livePathKind, LIVE_PATH_FUNCTIONS, LIVE_PATH_PREFIX, LIVE_PATH_TABLES } from './db-push.mjs';
import { clientReach, deriveClientSurface, gitTree, LIVE_CLIENTS, ROOT } from './live-surface.mjs';

const MIGRATIONS = 'supabase/migrations';
const MIGRATION_FILE = /^(\d+)_(.+)\.sql$/;
/** The files whose change runs the job for its seeded failures even with no surface migration. */
export const LEGS_FILES = ['scripts/surface-legs.mjs', 'scripts/surface-legs.seeded.mjs', 'scripts/surface-legs-fixtures/'];
export const COMPANION_ENTRY = 'companion-module/src/main.ts';
export const KINDS = ['add', 'change', 'cleanup'];
const rank = (kind) => KINDS.indexOf(kind);

// ── Deciding ──────────────────────────────────────────────────────────────────────────────────

const git = (args, root = ROOT) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });

/**
 * What this branch's legs have to do, from the diff against `base`: `files` are the migrations it
 * adds that touch the live surface, `edited` the existing ones it changes (the legs cannot replay a
 * file the old schema already holds, so they fail), `legs` whether the legs' own code changed.
 * `run` is false only when the base is usable and none of these hold.
 */
export function decide(base, root = ROOT) {
  if (!base || git(['cat-file', '-e', `${base}^{commit}`], root).status !== 0) {
    return { run: true, legs: true, files: [], edited: [], why: `base '${base ?? ''}' is not usable here, so the legs run` };
  }
  const listed = git(['diff', '--name-status', '--no-renames', base, 'HEAD', '--', MIGRATIONS, ...LEGS_FILES], root);
  if (listed.status !== 0) return { run: true, legs: true, files: [], edited: [], why: `git diff failed: ${listed.stderr.trim()}` };
  const files = [];
  const edited = [];
  let legs = false;
  for (const line of listed.stdout.split('\n').filter(Boolean)) {
    const [status, path] = line.split('\t');
    if (!path.startsWith(`${MIGRATIONS}/`)) { legs = true; continue; }
    const m = MIGRATION_FILE.exec(basename(path));
    if (!m || status === 'D') continue;
    const text = readFileSync(join(root, path), 'utf8');
    if (!classifyMigration(m[1], m[2], text).livePath.is) continue;
    (status === 'A' ? files : edited).push(path);
  }
  files.sort();
  const run = legs || files.length > 0 || edited.length > 0;
  const why = files.length || edited.length
    ? `surface migrations: ${[...files, ...edited].map((f) => basename(f)).join(', ')}`
    : legs ? 'no surface migration; the legs\' own code changed, so their seeded failures run' : 'no surface migration: the legs do not run';
  return { run, legs, files, edited, why };
}

// ── The database ──────────────────────────────────────────────────────────────────────────────

/** Refuse any URL that does not name this machine: the legs drop and replace live functions. */
export function assertLocal(url) {
  const host = new URL(url).hostname;
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) throw new Error(`surface legs run on a local stack only, not ${host}`);
  return url;
}

/** Run SQL through psql; returns stdout. `file` applies a file in one transaction with `then`. */
export function psql(dbUrl, { sql, file, then } = {}) {
  const args = [assertLocal(dbUrl), '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
  if (file) args.push('--single-transaction', '-f', file);
  if (sql) args.push('-c', sql);
  if (then) args.push('-c', then);
  const out = spawnSync('psql', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (out.status !== 0) throw new Error(`psql failed: ${(out.stderr || out.stdout).trim()}`);
  return out.stdout;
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
      'body', p.prosrc) order by p.proname, 2)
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
        from pg_constraint k where k.conrelid = c.oid), '[]'::json)) order by 1)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p', 'v', 'm') and (n.nspname = 'public' or (n.nspname = 'realtime' and c.relname = 'messages'))), '[]'::json))`;

/** The catalog snapshot of the stack at `dbUrl`. */
export function snapshot(dbUrl) {
  return JSON.parse(psql(dbUrl, { sql: SNAPSHOT_SQL }).trim());
}

/** The snapshot with `file` applied inside a transaction that is rolled back: what the catalog
 *  would be, with nothing left behind. */
export function snapshotWith(dbUrl, file) {
  const args = [assertLocal(dbUrl), '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', 'begin', '-f', file, '-c', SNAPSHOT_SQL, '-c', 'rollback'];
  const out = spawnSync('psql', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (out.status !== 0) throw new Error(`psql failed: ${(out.stderr || out.stdout).trim()}`);
  return JSON.parse(out.stdout.trim().split('\n').at(-1));
}

// ── Reading a snapshot ────────────────────────────────────────────────────────────────────────

/** The literal keys a function body could answer with: each `'word'` followed by a comma (the key
 *  position of jsonb_build_object and json_build_object), and `as word` column aliases. */
export function answerKeys(body) {
  const keys = new Set();
  const text = String(body ?? '').replace(/--[^\n]*/g, ' ');
  for (const m of text.matchAll(/'([a-z_][a-z0-9_]*)'\s*,/gi)) keys.add(m[1]);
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
 */
export function buildCalls(tree, entries = LIVE_CLIENTS) {
  const surface = deriveClientSurface(tree);
  const reach = clientReach(tree, entries);
  const args = new Map();
  for (const text of reach.texts) {
    for (const m of text.matchAll(/\brpc\s*(?:<[^>]*>)?\(\s*['"`]([a-z_][a-z0-9_]*)['"`]\s*,\s*\{([^{}]*)\}/g)) {
      const names = [...m[2].matchAll(/(?:^|,)\s*([A-Za-z_$][\w$]*)\s*(?=[:,]|$)/g)].map((x) => x[1]);
      if (names.length) args.set(m[1], [...(args.get(m[1]) ?? []), names]);
    }
  }
  if (entries !== LIVE_CLIENTS) {
    // A single client: only the functions its own reach names.
    surface.functions = surface.functions.filter((f) => reach.words.has(f) || reach.strings.some((s) => s.value === f));
    surface.tables = surface.tables.filter((t) => reach.strings.some((s) => s.value === t));
  }
  return { surface, words: reach.words, strings: new Set(reach.strings.map((s) => s.value)), args };
}

/** Whether `fns` (one name's overloads) accepts a call passing exactly `names`. */
const accepts = (fns, names) => fns.some((f) => {
  const ins = inputArgs(f);
  return names.every((n) => ins.some((a) => a.name === n)) && ins.every((a) => a.defaulted || names.includes(a.name));
});

/**
 * Where a build's calls stop working between two catalogs: problems for what worked on `before`
 * and does not on `after`. The old-schema leg passes (old catalog, old catalog) as a single
 * catalog check through `onlyAfter`.
 */
export function callProblems(calls, before, after, { label, onlyAfter = false } = {}) {
  const problems = [];
  const reads = (name) => calls.words.has(name) || calls.strings.has(name);
  const fb = group(before.functions);
  const fa = group(after.functions);
  const tb = byName(before.tables);
  const ta = byName(after.tables);
  for (const name of calls.surface.functions) {
    const now = fa.get(name);
    if (!now) { if (onlyAfter || fb.has(name)) problems.push(`${label} calls ${name}, which ${onlyAfter ? 'the old schema lacks' : 'the new schema drops'}`); continue; }
    for (const names of calls.args.get(name) ?? []) {
      if (!accepts(now, names) && (onlyAfter || accepts(fb.get(name) ?? [], names))) {
        problems.push(`${label} calls ${name}(${names.join(', ')}), which ${onlyAfter ? 'the old schema' : 'the new schema'} does not accept: ${now.map((f) => `${name}(${f.args})`).join(' | ')}`);
      }
    }
    if (onlyAfter) continue;
    const was = fb.get(name) ?? [];
    const lostCols = new Set(was.flatMap(resultColumns));
    for (const c of now.flatMap(resultColumns)) lostCols.delete(c);
    for (const c of lostCols) if (reads(c)) problems.push(`${label} reads ${name}'s result column ${c}, which the new schema drops`);
    const lostKeys = new Set(was.flatMap((f) => [...answerKeys(f.body)]));
    for (const f of now) for (const k of answerKeys(f.body)) lostKeys.delete(k);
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
  const need = { url: 'VITE_SUPABASE_URL', anon: 'VITE_SUPABASE_ANON_KEY', service: 'SUPABASE_SERVICE_ROLE_KEY', db: 'SUPABASE_DB_URL' };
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

const LEGS_EMAIL = 'surface-legs@noacg.local';

/**
 * The released Companion module's protocol, as the module and a page make it: a page starts
 * pairing and claims the production, the module finishes pairing, then hello, press and seen.
 * Returns `{ call: { data } | { error } }`, and the panel's topics.
 */
export async function companionAnswers(stack) {
  const createClient = await supabase();
  const opts = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(stack.url, stack.service, opts);
  let owner = null;
  for (let page = 1; !owner && page <= 20; page++) {
    const { data } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    owner = data.users.find((u) => u.email === LEGS_EMAIL)?.id ?? null;
    if (data.users.length < 200) break;
  }
  if (!owner) {
    const { data, error } = await admin.auth.admin.createUser({ email: LEGS_EMAIL, password: randomUUID(), email_confirm: true });
    if (error) throw new Error(`cannot create the legs' account: ${error.message}`);
    owner = data.user.id;
  }
  const { data: show, error } = await admin.from('control_shows')
    .insert({ id: randomUUID(), owner_id: owner, title: 'Surface legs', output: { v: 1, graphics: [], cues: [] } })
    .select('id, slug').single();
  if (error) throw new Error(`cannot create the legs' production: ${error.message}`);
  const call = async (c, name, args) => {
    const { data, error: e } = await c.rpc(name, args);
    return e ? { error: `${e.code ?? ''} ${e.message}`.trim() } : { data };
  };
  const page = createClient(stack.url, stack.anon, opts);
  const module = createClient(stack.url, stack.anon, opts);
  const out = {};
  out.panel_pair_start = await call(page, 'panel_pair_start', { p_slug: show.slug });
  out.panel_claim = await call(page, 'panel_claim', { p_slug: show.slug, p_page: 'surfacelegspage1', p_where: 'control', p_label: 'Surface legs' });
  out.panel_pair_finish = await call(module, 'panel_pair_finish', { p_code: out.panel_pair_start.data?.code ?? '', p_label: 'Surface legs deck' });
  const key = out.panel_pair_finish.data?.key ?? '';
  out.panel_hello = await call(module, 'panel_hello', { p_key: key });
  out.panel_press = await call(module, 'panel_press', { p_key: key, p_press: { verb: 'take', target: 'cue_a', seen: 1, id: 'abcdef:1' } });
  out.panel_seen = await call(module, 'panel_seen', { p_key: key, p_version: '0.0.0', p_status: 'ok' });
  await admin.from('control_shows').delete().eq('id', show.id);
  return out;
}

/** A topic name a prefix's policy could admit, in each shape the live topics use. */
const topicShapes = (prefix) => [`${prefix}${randomUUID()}`, `${prefix}${randomBytes(16).toString('hex')}`];

/** Whether an anonymous client joins each prefix's private topic, on a fresh socket each time
 *  (Realtime keeps a join's answer for its connection). */
export async function joins(stack, prefixes) {
  const createClient = await supabase();
  const out = {};
  for (const prefix of prefixes) {
    out[prefix] = false;
    for (const topic of topicShapes(prefix)) {
      const c = createClient(stack.url, stack.anon, { auth: { persistSession: false, autoRefreshToken: false } });
      const status = await new Promise((done) => {
        const timer = setTimeout(() => done('NO ANSWER'), 8000);
        c.channel(topic, { config: { private: true } }).subscribe((s) => {
          if (s === 'SUBSCRIBED' || s === 'CHANNEL_ERROR' || s === 'CLOSED') { clearTimeout(timer); done(s); }
        });
      });
      await c.removeAllChannels();
      c.realtime.disconnect();
      if (status === 'SUBSCRIBED') { out[prefix] = true; break; }
    }
  }
  return out;
}

/** Topic prefixes the old schema's realtime.messages policies admit. */
export function catalogPrefixes(snap) {
  const messages = snap.tables.find((t) => t.name === 'realtime.messages');
  return [...new Set((messages?.policies ?? []).flatMap((p) => [...policyPrefixes(p)]))].sort();
}

// ── Applying a held file ─────────────────────────────────────────────────────────────────────

/** Apply one migration as `supabase db push` does: its statements and its ledger row in one
 *  transaction. */
export function applyMigration(dbUrl, file) {
  const m = MIGRATION_FILE.exec(basename(file));
  if (!m) throw new Error(`${file} is not a migration file name`);
  const ledger = `insert into supabase_migrations.schema_migrations (version, name) values ('${m[1]}', '${m[2].replace(/'/g, "''")}')`;
  psql(dbUrl, { file, then: ledger });
}

// ── The run ──────────────────────────────────────────────────────────────────────────────────

/** Production's build commit, from its version.json. */
export async function productionCommit(url = 'https://noacg.studio/version.json') {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const { commit } = await res.json();
  if (!/^[0-9a-f]{40}$/.test(commit ?? '')) throw new Error(`${url} names no commit`);
  return commit;
}

/** The newest released Companion module's tag. */
export function companionTag(root = ROOT) {
  const tags = git(['tag', '--list', 'companion-v*', '--sort=-v:refname'], root).stdout.split('\n').filter(Boolean);
  if (!tags.length) throw new Error('no companion-v* tag here: fetch tags');
  return tags[0];
}

/**
 * All five legs over a stack at the old schema. `held` are the branch's surface files in number
 * order; `branch` and `builds` are trees ({ read, list }, see live-surface.mjs) with a label;
 * `companion` the released module's tree. Returns `{ legs: { name: problems[] }, log }`.
 */
export async function runLegs({ stack, held, branch, builds, companion, say = () => {} }) {
  const legs = { 'old schema': [], snapshot: [], 'old build': [], companion: [], join: [] };
  const s0 = snapshot(stack.db);
  legs['old schema'] = callProblems(buildCalls(branch.tree), s0, s0, { label: `the branch (${branch.label})`, onlyAfter: true });
  say(`old schema: ${legs['old schema'].length ? 'FAILED' : 'passed'}`);

  const moduleCalls = companion ? buildCalls(companion.tree, [COMPANION_ENTRY]) : null;
  const a0 = companion ? await companionAnswers(stack) : null;
  const prefixes = catalogPrefixes(s0);
  const j0 = await joins(stack, prefixes);

  let before = s0;
  for (const file of held) {
    applyMigration(stack.db, file);
    const after = snapshot(stack.db);
    const changes = surfaceChanges(before, after);
    legs.snapshot.push(...kindProblems(basename(file), readFileSync(file, 'utf8'), changes));
    say(`snapshot: ${basename(file)} declares ${livePathKind(readFileSync(file, 'utf8'))?.kind ?? 'no kind'}; its diff: ${changes.map((c) => `${c.kind} (${c.why})`).join('; ') || 'nothing on the surface'}`);
    before = after;
  }
  const s1 = before;
  await reloadApi(stack);

  for (const b of builds) legs['old build'].push(...callProblems(buildCalls(b.tree), s0, s1, { label: `the ${b.label} build` }));
  say(`old build (${builds.map((b) => b.label).join(', ')}): ${legs['old build'].length ? 'FAILED' : 'passed'}`);
  if (companion) {
    legs.companion.push(...callProblems(moduleCalls, s0, s1, { label: `Companion ${companion.label}` }));
    legs.companion.push(...answerProblems(a0, await companionAnswers(stack), moduleCalls.words, `Companion ${companion.label}`));
    say(`companion (${companion.label}): ${legs.companion.length ? 'FAILED' : 'passed'}`);
  }
  legs.join = joinProblems(j0, await joins(stack, prefixes));
  say(`join (${prefixes.map((p) => `${p}*`).join(', ')}): ${legs.join.length ? 'FAILED' : 'passed'}`);
  return { legs, s0, s1 };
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
      appendFileSync(process.env.GITHUB_OUTPUT, `run=${d.run}\nlegs=${d.legs}\nfiles=${d.files.join(',')}\nedited=${d.edited.join(',')}\n`);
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
    const edited = (arg(argv, '--edited') ?? '').split(',').filter(Boolean);
    if (edited.length) {
      console.error(`::error title=Surface legs::${edited.join(', ')} edit an existing migration on the live surface. The old schema already holds it, so no leg can prove the edit: put the change in a new file.`);
      return 1;
    }
    const heldDir = arg(argv, '--held');
    const held = heldDir ? spawnSync('ls', [heldDir], { encoding: 'utf8' }).stdout.split('\n').filter((f) => MIGRATION_FILE.test(f)).sort().map((f) => join(heldDir, f)) : [];
    if (!held.length) {
      console.log('surface legs: no surface migration on this branch, so the legs are skipped.');
      return 0;
    }
    const stack = stackEnv();
    let commits = all(argv, '--build');
    if (!commits.length) {
      try { commits = [await productionCommit()]; } catch (error) {
        console.error(`::error title=Surface legs::cannot read production's build commit (${error.message}); pass --build <commit>`);
        return 1;
      }
    }
    for (const c of commits) {
      if (git(['cat-file', '-e', `${c}^{commit}`]).status !== 0) git(['fetch', '--quiet', 'origin', c]);
    }
    const tag = arg(argv, '--companion') ?? companionTag();
    console.log(`surface legs: ${held.length} held file(s); old builds: ${commits.map((c) => c.slice(0, 9)).join(', ')} (production's; L5's floor read, which would add every build seen in 14 days, is not built yet); Companion ${tag}`);
    const { legs } = await runLegs({
      stack,
      held,
      branch: { label: 'head', tree: gitTree('HEAD') },
      builds: commits.map((c) => ({ label: c.slice(0, 9), tree: gitTree(c) })),
      companion: { label: tag, tree: gitTree(tag) },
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
