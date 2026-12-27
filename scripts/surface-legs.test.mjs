// The offline half of AC-4's legs (scripts/surface-legs.mjs): reading a catalog diff as a kind,
// a build's calls against two catalogs, answers and joins, and which branches run the legs. The
// seeded failures on a real stack are scripts/surface-legs.seeded.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  answerKeys, answerProblems, assertLocal, buildCalls, callProblems, decide, inputArgs, joinProblems, keyPaths, kindProblems,
  onlyAdds, openVersions, resultColumns, sharedProblems, surfaceChanges, topLevelKeys,
} from './surface-legs.mjs';
import { staleRow } from './cleanup-proof.mjs';
import { scanSource } from './live-surface.mjs';

const fn = (name, over = {}) => ({ name, identity: 'p_slug text', args: 'p_slug text', result: 'jsonb', acl: ['anon:EXECUTE'], definer: true, config: '', body: "select jsonb_build_object('ok', true)", ...over });
const table = (name, over = {}) => ({ name, columns: [{ name: 'id', type: 'uuid', notnull: true, default: null }], acl: ['anon:SELECT'], policies: [], triggers: [], constraints: [], ...over });
const snap = (functions = [], tables = []) => ({ functions, tables });
const kinds = (changes) => changes.map((c) => c.kind);
const base = snap([fn('control_send')], [table('control_shows'), table('realtime.messages', { policies: [{ name: 'log read', permissive: true, cmd: 'r', roles: ['anon'], using: "(realtime.topic() ~ '^log-[0-9a-f]{8}'::text)", check: null }] })]);

test('a new name is an add, wherever it is', () => {
  assert.deepEqual(kinds(surfaceChanges(base, snap([...base.functions, fn('control_new')], base.tables))), ['add']);
  assert.deepEqual(kinds(surfaceChanges(base, snap(base.functions, [...base.tables, table('control_new_table')]))), ['add']);
  const col = table('control_shows', { columns: [...base.tables[0].columns, { name: 'extra', type: 'text', notnull: false, default: null }] });
  assert.deepEqual(kinds(surfaceChanges(base, snap(base.functions, [col, base.tables[1]]))), ['add']);
});

test('an overload, a replaced body, a NOT NULL column with no default and a new trigger are changes', () => {
  assert.deepEqual(kinds(surfaceChanges(base, snap([...base.functions, fn('control_send', { identity: 'p_slug text, p_x integer', args: 'p_slug text, p_x integer' })], base.tables))), ['change']);
  assert.deepEqual(kinds(surfaceChanges(base, snap([fn('control_send', { body: 'select 1' })], base.tables))), ['change']);
  const col = table('control_shows', { columns: [...base.tables[0].columns, { name: 'must', type: 'text', notnull: true, default: null }] });
  assert.deepEqual(kinds(surfaceChanges(base, snap(base.functions, [col, base.tables[1]]))), ['change']);
  const trig = table('control_shows', { triggers: [{ name: 't', def: 'CREATE TRIGGER t ...' }] });
  assert.deepEqual(kinds(surfaceChanges(base, snap(base.functions, [trig, base.tables[1]]))), ['change']);
});

test('a drop, a revoke and a restrictive or changed policy are cleanups', () => {
  assert.deepEqual(kinds(surfaceChanges(base, snap([], base.tables))), ['cleanup']);
  assert.deepEqual(kinds(surfaceChanges(base, snap([fn('control_send', { acl: [] })], base.tables))), ['cleanup']);
  const restrictive = table('realtime.messages', { policies: [...base.tables[1].policies, { name: 'r', permissive: false, cmd: 'r', roles: ['anon'], using: "(realtime.topic() !~ '^log-'::text)", check: null }] });
  assert.deepEqual(kinds(surfaceChanges(base, snap(base.functions, [base.tables[0], restrictive]))), ['cleanup']);
  const changed = table('realtime.messages', { policies: [{ ...base.tables[1].policies[0], roles: ['authenticated'] }] });
  assert.deepEqual(kinds(surfaceChanges(base, snap(base.functions, [base.tables[0], changed]))), ['cleanup']);
});

test('a Realtime policy is an add only for a prefix no existing topic overlaps', () => {
  const withPolicy = (using) => snap(base.functions, [base.tables[0], table('realtime.messages', { policies: [...base.tables[1].policies, { name: 'n', permissive: true, cmd: 'r', roles: ['anon'], using, check: null }] })]);
  assert.deepEqual(kinds(surfaceChanges(base, withPolicy("(realtime.topic() ~ '^new-[0-9a-f]{8}'::text)"))), ['add']);
  assert.deepEqual(kinds(surfaceChanges(base, withPolicy("(realtime.topic() ~ '^log-x'::text)"))), ['cleanup']);
});

test('an off-surface object changing is not the legs\' business', () => {
  const plain = snap([fn('community_list')], []);
  assert.deepEqual(surfaceChanges(plain, snap([fn('community_list', { body: 'select 2' })], [])), []);
});

test('the snapshot leg holds a file whose diff needs a stronger kind than it declares', () => {
  const overload = [{ kind: 'change', why: 'x overloads x' }];
  assert.deepEqual(kindProblems('a.sql', '-- live-path change: x\nselect 1;', overload), []);
  assert.match(kindProblems('a.sql', '-- live-path add: x\nselect 1;', overload)[0], /declares `add` but its real surface diff is a change: x overloads x/);
  assert.match(kindProblems('a.sql', 'select 1;', overload)[0], /declares no kind but changes the live surface/);
  assert.deepEqual(kindProblems('a.sql', 'select 1;', [{ kind: 'add', why: 'new' }]), []);
});

test('reading a function: arguments, result columns and answer keys', () => {
  assert.deepEqual(inputArgs({ args: "p_slug text, p_n integer DEFAULT 1, OUT x int" }), [{ name: 'p_slug', defaulted: false }, { name: 'p_n', defaulted: true }]);
  assert.deepEqual(resultColumns({ result: 'TABLE(id uuid, last_event_id bigint)', args: 'p text' }), ['id', 'last_event_id']);
  assert.deepEqual([...answerKeys({ body: "return jsonb_build_object('ok', true, 'key_id', v.id); -- 'gone', 1", result: 'jsonb' })], ['ok', 'key_id']);
  assert.deepEqual([...answerKeys({ body: 'select to_jsonb(x) from (select s.ver as ver, s.rev::text as "rev", cast(n as text)) x', result: 'jsonb' })], ['ver', 'rev']);
});

// Issue #4367: team_designs_put answers text[], and its internal alias `earlier` read as a lost key.
test('an alias is no answer key only where the result has no named parts and the body makes no JSON', () => {
  const lost = (result, body, now = 'select 1', nowResult = result) => callProblems(calls(['f'], ['earlier']), snap([fn('f', { result, body })]), snap([fn('f', { result: nowResult, body: now })]), { label: 'b' });
  const caught = ["b reads f's answer key earlier, which the new schema no longer answers"];
  const alias = 'select sum(n) from (select 1 as earlier, 2 as n) x';
  for (const result of ['smallint', 'integer', 'bigint', 'numeric', 'real', 'double precision', 'boolean', 'uuid', 'void', 'text[]']) assert.deepEqual(lost(result, alias), [], result);
  // Every other result may name its parts, plain text included: text can carry JSON.
  for (const result of ['jsonb', 'json', 'text', 'record', 'jsonb[]', 'SETOF control_shows', 'control_shows', 'trigger']) assert.deepEqual(lost(result, alias), caught, result);
  assert.deepEqual(lost('jsonb', alias, alias, 'integer'), caught);
  // A stored record: the JSON name is still caught, and so is an alias that becomes one.
  assert.deepEqual(lost('void', "update t set doc = jsonb_build_object('earlier', 1)"), caught);
  assert.deepEqual(lost('text[]', "update t set doc = jsonb_set(doc, '{a}', f('earlier', 1))"), caught);
  for (const make of ['to_jsonb(x)', 'to_json(x)', 'row_to_json(x)', 'jsonb_agg(x)', 'json_agg (x)', 'jsonb_agg_strict(x)', 'array_to_json(array_agg(x))', 'jsonb_object_agg(x.n, x)', "jsonb_build_object('a', x)", 'jsonb_build_array(x)', 'JSON_ARRAYAGG(x)', 'json_build_object(1, x)', 'json_array(x)', 'json_object(1: x)', 'json_objectagg(x.n : x)', "json_build_array('a -- b', x)", "concat('a -- b', to_jsonb(x))"]) {
    assert.deepEqual(lost('void', `insert into t select ${make}\n from (select 1 as earlier) x`), caught, make);
  }
});

const calls = (functions, words, args = new Map(), tables = [], columns = {}) => ({ surface: { functions, tables, columns, topics: [] }, words: new Set(words), strings: new Set(), args });

test('a call\'s argument names: nested objects read past, a spread or computed key unknowable', () => {
  const keys = (src) => { const at = src.indexOf('{') + 1; return topLevelKeys(scanSource(src).masked, at); };
  assert.deepEqual(keys("rpc('a', { p_slug: slug, p_patch: { brand }, p_n: f(1, 2), p_s: '}' })"), ['p_slug', 'p_patch', 'p_n', 'p_s']);
  assert.deepEqual(keys("rpc('a', { p_slug })"), ['p_slug']);
  assert.equal(keys("rpc('a', { ...rest, p: 1 })"), null);
  assert.equal(keys("rpc('a', { [k]: 1 })"), null);
});

test('an old build fails where its call, arguments, result column or answer key went', () => {
  const before = snap([fn('control_send', { body: "select jsonb_build_object('ok', true, 'rev', 1)", result: 'TABLE(id uuid, seq bigint)' })]);
  const build = calls(['control_send'], ['rev', 'seq'], new Map([['control_send', [['p_slug']]]]));
  assert.deepEqual(callProblems(build, before, before, { label: 'b' }), []);
  assert.deepEqual(callProblems(build, before, snap([]), { label: 'b' }), ['b calls control_send, which the new schema drops']);
  const renamed = snap([fn('control_send', { identity: 'p_show text', args: 'p_show text', result: 'TABLE(id uuid)', body: "select jsonb_build_object('ok', true)" })]);
  assert.deepEqual(callProblems(build, before, renamed, { label: 'b' }), [
    'b calls control_send(p_slug), which the new schema does not accept: control_send(p_show text)',
    "b reads control_send's result column seq, which the new schema drops",
    "b reads control_send's answer key rev, which the new schema no longer answers",
  ]);
  // A key the build never names may go.
  assert.deepEqual(callProblems(calls(['control_send'], []), before, renamed, { label: 'b' }), []);
  // A new argument with a default keeps an old call working.
  const widened = snap([fn('control_send', { identity: 'p_slug text, p_x integer', args: 'p_slug text, p_x integer DEFAULT 0', body: before.functions[0].body, result: before.functions[0].result })]);
  assert.deepEqual(callProblems(build, before, widened, { label: 'b' }), []);
});

test('the old-schema leg names what the branch calls that the old schema lacks', () => {
  const old = snap([fn('control_send')], [table('control_shows')]);
  const branch = calls(['control_send', 'control_new'], [], new Map(), ['control_shows'], { control_shows: ['id', 'brand_new'] });
  assert.deepEqual(callProblems(branch, old, old, { label: 'the branch', onlyAfter: true }), [
    'the branch calls control_new, which the old schema lacks',
    'the branch uses control_shows.brand_new, which the old schema lacks',
  ]);
});

test('the old-schema leg allows a missing function only when every old build already calls it the same way', () => {
  const old = snap([fn('control_send')], [table('control_shows')]);
  const call = (...shapes) => calls(['control_send', 'control_new'], [], new Map([['control_new', shapes]]));
  const lacks = ['the branch calls control_new, which the old schema lacks'];
  const run = (branch, live) => callProblems(branch, old, old, { label: 'the branch', onlyAfter: true, live });
  const branch = call(['p_show', 'p_token']);
  assert.deepEqual(run(branch, [call(['p_token', 'p_show'])]), []);
  assert.deepEqual(run(branch, []), lacks, 'no old build to compare with');
  assert.deepEqual(run(branch, [calls(['control_send'], [])]), lacks, 'a call the branch adds');
  assert.deepEqual(run(branch, [call(['p_show'])]), lacks, 'other argument names');
  assert.deepEqual(run(call(['p_show'], ['p_show', 'p_x']), [call(['p_show'])]), lacks, 'a second call with new names');
  assert.deepEqual(run(branch, [branch, calls(['control_send'], [])]), lacks, 'one old build does not make it');
  assert.deepEqual(run({ ...branch, mentions: new Map([['control_new', 2]]) }, [{ ...branch, mentions: new Map([['control_new', 1]]) }]), lacks, 'a call that cannot be read');
  assert.deepEqual(run(calls(['control_new'], []), [calls(['control_new'], [])]), lacks, 'a name with no readable call');
  // Only a missing function is allowed: wrong names on one that exists, or a missing column, still fail.
  const wrong = calls(['control_send'], [], new Map([['control_send', [['p_show']]]]), ['control_shows'], { control_shows: ['brand_new'] });
  assert.deepEqual(run(wrong, [wrong]), [
    'the branch calls control_send(p_show), which the old schema does not accept: control_send(p_slug text)',
    'the branch uses control_shows.brand_new, which the old schema lacks',
  ]);
  // The other legs never take the allowance.
  assert.deepEqual(callProblems(call(['p_show']), snap([fn('control_new')]), snap([]), { label: 'b', live: [call(['p_show'])] }), ['b calls control_new, which the new schema drops']);
});

test('a build\'s use of a function: a call through a helper is counted, a commented-out one is not', () => {
  const build = (src) => buildCalls({
    read: (p) => ({ 'src/output/main.ts': src, 'supabase/migrations/0001_new.sql': 'create function public.control_new(p_show uuid) returns void language sql as $$ select 1 $$;' })[p] ?? null,
    list: () => ['supabase/migrations/0001_new.sql'],
  });
  const none = snap();
  const run = (src, live) => callProblems(build(src), none, none, { label: 'the branch', onlyAfter: true, live: [build(live)] });
  const literal = "await sb.rpc('control_new', { p_show: id });\n";
  const lacks = ['the branch calls control_new, which the old schema lacks'];
  assert.deepEqual(run(`${literal}later();\n`, literal), []);
  assert.deepEqual(run(`${literal}await call('control_new', { p_show: id, p_x: 1 });\n`, literal), lacks);
  assert.deepEqual(run(`${literal}await sb.rpc('control_new', { ...rest });\n`, literal), lacks);
  assert.deepEqual(run(literal, `start(); // ${literal}`), lacks);
});

test('the versions still open: commits of main and released modules, each once, and a bound', () => {
  const ids = { aaaaaaa: 'a1', bbbbbbb: 'b1', ccccccc: 'c1', ddddddd: 'd1', eeeeeee: 'e1', 'refs/tags/companion-v0.3.0': 't1', 'refs/tags/companion-v0.4.1': 't2' };
  const repo = { main: () => 'm', commit: (r) => ids[r] ?? null, isAncestor: (id) => id !== 'd1', newestFirst: (list) => [...list].sort().reverse() };
  const row = { builds: ['aaaaaaa', 'bbbbbbb', 'ccccccc', 'ddddddd', 'fffffff', 'unknown'], panels: ['0.3.0', '0.4.1', '9.9.9', 'unknown'] };
  const ask = (over) => openVersions(row, { repo, production: 'ccccccc', newestCompanion: 'companion-v0.4.1', ...over });
  assert.deepEqual(ask(), {
    builds: ['b1', 'a1'], companions: ['companion-v0.3.0'],
    skipped: ['build ddddddd', 'build fffffff', 'build unknown', 'Companion 9.9.9', 'Companion unknown'],
  });
  assert.deepEqual(ask({ max: 1 }).builds, ['b1']);
  assert.ok(ask({ max: 1 }).skipped.includes('1 older builds past the first 1'));
});

test('a list of running versions older than its daily rewrite is refused', () => {
  const at = Date.parse('2026-12-25T04:08:00Z') / 1000;
  const row = { as_of: '2026-12-25T04:08:00Z' };
  assert.equal(staleRow(row, at + 26 * 3600), null);
  assert.match(staleRow(row, at + 26 * 3600 + 1), /more than 26 hours ago/);
});

test('older builds are read only when something they could use changed, and a shared problem is said once', () => {
  assert.ok(onlyAdds(base, snap([...base.functions, fn('control_new')], base.tables)));
  assert.ok(!onlyAdds(base, snap([fn('control_send', { body: 'select null' })], base.tables)));
  assert.ok(!onlyAdds(base, snap(base.functions, [])));
  assert.deepEqual(sharedProblems([['a', ['x']], ['b', ['x', 'y']], ['c', []]]), ['x (2 still open: a, b)', 'y (1 still open: b)']);
});

test('answers: a call that fails now, or a key path the client reads that went', () => {
  assert.deepEqual([...keyPaths({ ok: true, rows: [{ id: 1 }] })], ['ok', 'rows', 'rows[].id']);
  const a0 = { panel_hello: { data: { ok: true, feedback_topic: 'pfb-x', extra: 1 } }, panel_seen: { data: { ok: true } } };
  const a1 = { panel_hello: { data: { ok: true } }, panel_seen: { error: 'PGRST202 gone' } };
  assert.deepEqual(answerProblems(a0, a1, new Set(['feedback_topic']), 'C'), [
    "C: panel_hello's answer lost feedback_topic, which the module reads",
    'C: panel_seen answered before and now fails: PGRST202 gone',
  ]);
});

test('joins: a prefix that admitted the old client and refuses it now', () => {
  assert.deepEqual(joinProblems({ 'log-': true, 'cmd-': true, 'x-': false }, { 'log-': false, 'cmd-': true, 'x-': false }), ['an anonymous client can no longer join log-* (it could on the old schema)']);
});

test('the legs refuse any database that is not on this machine', () => {
  assert.throws(() => assertLocal('postgresql://postgres:x@db.example.supabase.co:5432/postgres'), /not this machine/);
  assert.equal(assertLocal('http://127.0.0.1:54321'), 'http://127.0.0.1:54321');
});

test('decide: a surface migration runs the legs, an ordinary one does not, and a bad base runs them', () => {
  const root = mkdtempSync(join(tmpdir(), 'legs-decide-'));
  const g = (...a) => assert.equal(spawnSync('git', a, { cwd: root, windowsHide: true }).status, 0, a.join(' '));
  g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  mkdirSync(join(root, 'supabase/migrations'), { recursive: true });
  writeFileSync(join(root, 'supabase/migrations/0001_a.sql'), 'create table public.a (id int);\n');
  g('add', '.'); g('commit', '-qm', 'base');
  const sha = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).stdout.trim();
  writeFileSync(join(root, 'supabase/migrations/0900_ordinary.sql'), 'create table public.community_thing (id int);\n');
  g('add', '.'); g('commit', '-qm', 'ordinary');
  assert.deepEqual({ ...decide(sha, root), why: undefined }, { run: false, legs: false, blind: false, surface: [], files: [], edited: [], why: undefined });
  writeFileSync(join(root, 'supabase/migrations/0901_live.sql'), "-- live-path add: x\ncreate function public.control_legs_x() returns int language sql as $$ select 1 $$;\n");
  g('add', '.'); g('commit', '-qm', 'live');
  // A later ordinary file is held back with it, so the stack never applies it without the surface file.
  writeFileSync(join(root, 'supabase/migrations/0902_after.sql'), 'create table public.community_after (id int);\n');
  g('add', '.'); g('commit', '-qm', 'after');
  const d = decide(sha, root);
  assert.deepEqual(d.surface, ['supabase/migrations/0901_live.sql']);
  assert.deepEqual(d.files, ['supabase/migrations/0901_live.sql', 'supabase/migrations/0902_after.sql']);
  assert.equal(d.run, true);
  // No usable base and no origin/main: run, and fail rather than pass with nothing checked.
  for (const bad of ['0'.repeat(40), '']) assert.deepEqual([decide(bad, root).run, decide(bad, root).blind], [true, true]);
});

// ── ci.yml: the plan's flag, the job and the gate ──────────────────────────────────────────────

const CI_YML = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
function step(name) {
  const lines = CI_YML.split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  assert.ok(at >= 0, `ci.yml has a step named ${name}`);
  const runAt = lines.findIndex((l, i) => i > at && l.trim() === 'run: |');
  const indent = lines[runAt].indexOf('run:');
  const body = [];
  for (const l of lines.slice(runAt + 1)) {
    if (l.trim() !== '' && l.length - l.trimStart().length <= indent) break;
    body.push(l);
  }
  const pad = Math.min(...body.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  return body.map((l) => l.slice(pad)).join('\n');
}
function bash(script, env) {
  const dir = mkdtempSync(join(tmpdir(), 'legs-ci-'));
  const out = join(dir, 'output');
  writeFileSync(out, '');
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', windowsHide: true, env: { PATH: process.env.PATH, HOME: dir, GITHUB_OUTPUT: out, ...env } });
  return { code: r.status, text: r.stdout + r.stderr, output: readFileSync(out, 'utf8') };
}

test('ci.yml: a merge group and a push say no legs; a pull request decides from its diff', () => {
  const script = step('Does this change need the surface legs?');
  for (const EVENT of ['merge_group', 'push']) assert.match(bash(script, { EVENT }).output, /^run=false\nlegs=false\nblind=false$/m);
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).stdout.trim();
  // A diff with nothing in it: no surface migration, no change to the legs.
  assert.match(bash(script, { EVENT: 'pull_request', PR_BASE: head }).output, /^run=false$/m);
  // No PR base: the merge base with origin/main stands in.
  assert.match(bash(script, { EVENT: 'pull_request', PR_BASE: '' }).output, /^blind=false$/m);
});

test('ci.yml: the legs job runs on the flag, reads no hosted secret and takes its stack down', () => {
  const at = CI_YML.indexOf('\n  surface-legs:\n');
  const job = CI_YML.slice(at, at + 1 + CI_YML.slice(at + 1).search(/\n {2}[a-z][\w-]*:\n/));
  assert.match(job, /if: \$\{\{ needs\.plan\.outputs\.surfaceLegs == 'true' \}\}/);
  assert.match(job, /uses: \.\/\.github\/actions\/configured-stack/);
  // The stack's account step reads all four, under set -u.
  for (const v of ['E2E_EMAIL', 'E2E_PASSWORD', 'E2E_TEAMMATE_EMAIL', 'E2E_TEAMMATE_PASSWORD']) assert.match(job, new RegExp(`\\n {6}${v}: `));
  assert.match(job, /--blind/);
  assert.match(job, /node scripts\/surface-legs\.mjs hold-back[\s\S]*configured-stack[\s\S]*node --test scripts\/surface-legs\.seeded\.mjs[\s\S]*node scripts\/surface-legs\.mjs run/);
  assert.doesNotMatch(job, /secrets\./);
  assert.match(job, /- name: Take the local stack down and prove it gone\n\s*if: always\(\)/);
});

test('ci.yml: the gate needs the legs when the plan asked for them, and only a skip when it did not', () => {
  const gate = step('Require every gate');
  const green = { BUILD_RESULT: 'success', PLAN_RESULT: 'success', E2E_RESULT: 'skipped', RETRY_RESULT: 'skipped', CATALOG_RESULT: 'skipped', FACTORY_RESULT: 'success', GUIDED_MOD_RESULT: 'skipped', TOOLKIT_FLAG: 'false', TOOLKIT_RESULT: 'skipped', CREATOR_FLAG: 'false', CREATOR_RESULT: 'skipped', CAPACITY_RESULT: '', CAPACITY_REASON: '', EVENT: 'pull_request', CONFIGURED_FLAG: 'false', CONFIGURED_RESULT: 'skipped', CONFIGURED_VERDICT: 'skipped' };
  const run = (env) => bash(gate, { ...green, ...env }).code;
  assert.equal(run({ SURFACE_FLAG: 'true', SURFACE_RESULT: 'success' }), 0);
  assert.equal(run({ SURFACE_FLAG: 'false', SURFACE_RESULT: 'skipped' }), 0);
  for (const result of ['failure', 'skipped', 'cancelled']) assert.notEqual(run({ SURFACE_FLAG: 'true', SURFACE_RESULT: result }), 0, result);
  assert.notEqual(run({ SURFACE_FLAG: 'false', SURFACE_RESULT: 'success' }), 0);
  assert.notEqual(run({ SURFACE_FLAG: '', SURFACE_RESULT: 'skipped' }), 0);
  assert.match(CI_YML, /needs: \[[^\]]*\bsurface-legs\b[^\]]*\]\n\s*runs-on: ubuntu-latest\n\s*timeout-minutes: 5/);
});

test('an old build fails where a role it calls as loses execute or a table privilege', () => {
  const before = snap([fn('control_send', { acl: ['anon:EXECUTE', 'authenticated:EXECUTE'] })], [table('control_shows', { acl: ['anon:SELECT', 'authenticated:SELECT'] })]);
  const after = snap([fn('control_send', { acl: ['authenticated:EXECUTE'] })], [table('control_shows', { acl: ['authenticated:SELECT'] })]);
  const build = calls(['control_send'], [], new Map(), ['control_shows'], { control_shows: [] });
  assert.deepEqual(callProblems(build, before, after, { label: 'b' }), [
    'b calls control_send, which the new schema no longer lets anon execute',
    'b uses table control_shows, and the new schema revokes anon:SELECT',
  ]);
  // EXECUTE through PUBLIC counts for every role.
  assert.deepEqual(callProblems(build, before, snap([fn('control_send', { acl: ['public:EXECUTE'] })], before.tables), { label: 'b' }), []);
});
