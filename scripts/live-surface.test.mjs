// guards: src/**, companion-module/src/**, api/**, supabase/migrations/**, scripts/live-surface.json
//
// AC-1 of docs/work-specs/live-safe-migrations/spec.md: the live surface is what live clients call.
// The real checkout's surface holds what the live pages call and not what only the join page or
// the community pages call; a fixture tree shows a new call joining with no edit to db-push, a
// deleted call staying, and each reach rule on its own.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  classifyMigration,
  livePathProblem,
  setLiveSurface,
} from './db-push.mjs';
import {
  EMPTY,
  clientSurface,
  LIVE_CLIENTS,
  RECORD,
  checkoutTree,
  deriveClientSurface,
  liveReach,
  liveSurface,
  readRecord,
  recordProblems,
  scanSource,
  withServerReach,
  writeRecord,
} from './live-surface.mjs';

const real = liveSurface();

test('AC-1: the printed surface holds what live pages call, and not the join or community pages', () => {
  for (const f of ['panel_press', 'panel_hello', 'panel_release', 'control_send_many', 'control_output_seen', 'auto_publish_state']) {
    assert.ok(real.functions.includes(f), `${f} is in the surface`);
  }
  for (const f of ['community_list', 'audience_vote']) assert.ok(!real.functions.includes(f), `${f} is not in the surface`);
  // What the production page writes to control_shows (src/control/hostedControl.ts publishedColumns,
  // writeControlShow, the join link and the team stamp).
  for (const c of ['bindings', 'sources', 'collections', 'output', 'panel', 'join_slug', 'team_id']) {
    assert.ok(real.columns.control_shows?.includes(c), `control_shows.${c} is in the surface`);
  }
  assert.deepEqual(['cmd-', 'live-', 'log-', 'pfb-', 'pnp-', 'seq-'].filter((t) => !real.topics.includes(t)), []);
});

test('the record holds everything the live clients call now', () => {
  assert.deepEqual(recordProblems(undefined, { base: undefined }), []);
});

/** An in-memory tree for deriveClientSurface. */
const tree = (files) => ({
  read: (f) => files[f] ?? null,
  list: (dir) => Object.keys(files).filter((f) => f.startsWith(`${dir}/`)),
});
/** What a tree's clients call, with the server side those calls reach, as db-push sees it. */
const surfaceOf = (files) => withServerReach(deriveClientSurface(tree(files)), Object.keys(files).filter((f) => f.endsWith('.sql')).sort().map((f) => files[f]));
const MIGRATION = {
  'supabase/migrations/0001_x.sql': [
    'create function public.example_live() returns int language sql as $$ select 1 $$;',
    'create function public.control_example() returns int language sql as $$ select 1 $$;',
    'create function public.only_joiners() returns int language sql as $$ select 1 $$;',
    "create function public.press_it() returns void language plpgsql as $$ begin perform realtime.send('{}', 'x', 'zap-' || 'a', true); end $$;",
    'create function public.save_v2() returns int language sql as $$ select 1 $$;',
    'create table public.watched (id uuid primary key, label text, hidden text);',
    "create policy p on realtime.messages for select using (realtime.topic() ~ '^zap-[0-9a-f]+$');",
  ].join('\n'),
};
const renderer = (body) => ({ 'src/output/main.ts': `import { go } from './calls';\ngo();\n`, 'src/output/calls.ts': body });
/** The other live pages, empty: the gate refuses a tree where one is missing. */
const PAGES = Object.fromEntries(LIVE_CLIENTS.filter((e) => e !== 'src/output/main.ts').map((e) => [e, '\n']));

test('a new rpc call in the output renderer makes a migration on it a surface migration, with no db-push edit', () => {
  const before = deriveClientSurface(tree({ ...MIGRATION, ...renderer('export function go() {}\n') }));
  assert.ok(!before.functions.includes('example_live'));
  const after = deriveClientSurface(tree({
    ...MIGRATION,
    ...renderer("export async function go() {\n  await sb.rpc('control_example');\n  await sb.rpc('example_live');\n}\n"),
  }));
  assert.deepEqual(after.functions, ['control_example', 'example_live']);
  const kept = setLiveSurface(before);
  try {
    for (const [surface, live] of [[before, false], [after, true]]) {
      setLiveSurface(surface);
      const m = classifyMigration('0136', 'x', "set lock_timeout = '100ms';\nset statement_timeout = '5s';\ncreate or replace function public.example_live() returns int language sql as $$ select 2 $$;");
      assert.equal(m.livePath.is, live);
      assert.equal(Boolean(livePathProblem(m)), live, 'with no header, a surface file fails the build');
    }
    // control_example is surface through the prefix as well; example_live only through the call.
    setLiveSurface(before);
    assert.ok(classifyMigration('0136', 'x', 'create or replace function public.control_example() returns int language sql as $$ select 2 $$;').livePath.is);
  } finally {
    setLiveSurface(kept);
  }
});

test('a call deleted later stays in the surface through the record, and an unrecorded call fails the gate', () => {
  const root = mkdtempSync(join(tmpdir(), 'live-surface-'));
  const put = (files) => { for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), text); } };
  try {
    put({ ...MIGRATION, ...PAGES, ...renderer("export async function go() {\n  await sb.rpc('example_live');\n}\n") });
    assert.match(recordProblems(root, { base: undefined }).join('\n'), /live clients call example_live, which scripts\/live-surface\.json does not record/);
    writeRecord(deriveClientSurface(checkoutTree(root)), root);
    assert.deepEqual(recordProblems(root, { base: undefined }), []);
    put(renderer('export function go() {}\n'));
    assert.ok(!deriveClientSurface(checkoutTree(root)).functions.includes('example_live'), 'the head no longer calls it');
    assert.ok(liveSurface(root).functions.includes('example_live'), 'the surface keeps it');
    // A branch that drops it from the record is refused against origin/main's record.
    const base = JSON.stringify(readRecord(root));
    writeRecord(EMPTY, root);
    assert.match(recordProblems(root, { base }).join('\n'), /lacks example_live, which origin\/main records/);
    assert.match(recordProblems(root, { base: null }).join('\n'), /cannot read origin\/main/);
    // A live page whose entry moved is refused, not quietly dropped.
    rmSync(join(root, 'src/bridge/main.ts'));
    assert.match(recordProblems(root, { base: undefined }).join('\n'), /a live client's entry is gone: src\/bridge\/main\.ts/);
    // A record that does not parse stops db-push rather than dropping every name.
    writeFileSync(join(root, RECORD), '{ "functions": [,] }');
    assert.throws(() => readRecord(root), SyntaxError);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  assert.equal(RECORD, 'scripts/live-surface.json');
});

test('reach is per declaration: an unused export of an imported module calls nothing', () => {
  const s = deriveClientSurface(tree({
    ...MIGRATION,
    'src/output/main.ts': "import { live } from './shared';\nlive();\n",
    'src/output/shared.ts': "export function live() {\n  return sb.rpc('example_live');\n}\n\nexport function join() {\n  return sb.rpc('only_joiners');\n}\n",
  }));
  assert.deepEqual(s.functions, ['example_live']);
});

test('a union type is erased, and a call only the join page makes is left out by reach', () => {
  const files = {
    ...MIGRATION,
    'supabase/migrations/0002_v.sql': 'create function public.audience_vote() returns int language sql as $$ select 1 $$;',
    'src/output/main.ts': "import { client } from './client';\nclient().operate();\n",
    'src/output/client.ts': [
      "export async function write(fn: 'only_joiners' | 'example_live', args: object) {",
      '  return sb.rpc(fn, args);',
      '}',
      '',
      'export function client() {',
      '  return {',
      "    operate: () => sb.rpc('control_example'),",
      '  };',
      '}',
      '',
    ].join('\n'),
    // The join page's own client, which no live page imports, holds the vote.
    'src/join/main.ts': "import { joinClient } from '../output/joinClient';\njoinClient().vote();\n",
    'src/output/joinClient.ts': [
      "import { client, write } from './client';",
      '',
      'export function joinClient() {',
      "  return { ...client(), vote: () => write('audience_vote', {}) };",
      '}',
      '',
    ].join('\n'),
  };
  assert.deepEqual(deriveClientSurface(tree(files)).functions, ['control_example']);
  // The scanner does see the vote where a page does reach it: it is left out by reach, not missed.
  assert.deepEqual(clientSurface(tree(files), ['src/join/main.ts']).surface.functions, ['audience_vote', 'control_example']);
});

test("a called function's body brings the tables it reads and writes, and the functions it calls", () => {
  const s = surfaceOf({
    ...MIGRATION,
    'supabase/migrations/0002_b.sql': [
      'create table public.rooms (id uuid primary key);',
      'create table public.keys (id uuid primary key);',
      'create function public.helper() returns void language sql as $$ update public.keys set id = id $$;',
      'create function public.pressed() returns void language plpgsql as $$ begin perform 1 from public.rooms; perform public.helper(); end $$;',
    ].join('\n'),
    'src/output/main.ts': "void sb.rpc('pressed');\n",
  });
  // The helper it calls is surface too: replacing it changes what a press does.
  assert.deepEqual(s.functions, ['helper', 'pressed']);
  assert.deepEqual(s.tables, ['keys', 'rooms']);
});

test('an /api route a live page calls brings what its handler uses; the AI routes stay out', () => {
  const s = surfaceOf({
    ...MIGRATION,
    'supabase/migrations/0002_a.sql': 'create table public.snapshots (id uuid primary key);\ncreate table public.ai_runs (id uuid primary key);',
    'src/output/main.ts': "void fetch(`${base}/api/data/source`);\nvoid fetch('/api/ai/tasks/run');\n",
    'api/data/[...path].ts': "export default async function handler() {\n  return sb.from('snapshots').select('id');\n}\n",
    'api/ai/tasks/[...path].ts': "export default async function handler() {\n  return sb.from('ai_runs').select('id');\n}\n",
  });
  assert.deepEqual(s.tables, ['snapshots']);
});

test('wrappers, templates, REST paths, .js imports, Realtime tables and topics all count', () => {
  const s = surfaceOf({
    ...MIGRATION,
    'companion-module/src/main.ts': "import { Relay } from './relay.js'\nnew Relay().press()\n",
    'companion-module/src/relay.ts': [
      'export class Relay {',
      "\tpress() { return this.#rpc('press_it', {}) }",
      "\t#rpc(name: string, args: object) { return fetch(`${URL}/rest/v1/rpc/${name}`) }",
      '}',
      '',
    ].join('\n'),
    'src/output/main.ts': [
      "const name = 'save';",
      'void sb.rpc(`${name}_v2`, {});',
      "void sb.channel('t').on('postgres_changes', { event: '*', schema: 'public', table: 'watched' }, (row) => row.label);",
      '',
    ].join('\n'),
  });
  assert.deepEqual(s.functions, ['press_it', 'save_v2']);
  assert.deepEqual(s.tables, ['watched']);
  assert.deepEqual(s.columns.watched, ['label']);
  assert.deepEqual(s.topics, ['zap-'], "press_it's body builds a zap- topic a policy admits");
});

test('the scanner reads strings, templates and regexes, and says when it had to guess', () => {
  const { strings, sure } = scanSource("const a = /x\\//;\nconst b = `x-${'in'}`;\nconst c = 'z'; // 'comment'\n");
  assert.ok(sure);
  assert.deepEqual(strings.map((s) => s.value), ['in', 'x-', 'z']);
  assert.equal(scanSource('const el = <p>Don\'t</p>;\n').sure, false);
  // A JSX closing tag or self-closing element is not a regex that would swallow the next call.
  for (const jsx of ["<Foo a={b} /><Bar onClick={() => sb.rpc('panel_press')} />", "<li>a</li><li onClick={() => rpc('panel_press', {})}>b</li>"]) {
    assert.ok(scanSource(jsx).strings.some((x) => x.value === 'panel_press'), jsx);
  }
});

test('a live page whose reach breaks is visible: the real entries reach real modules', () => {
  const { files } = liveReach(['src/output/main.ts'], checkoutTree().read);
  assert.ok(files.includes('src/control/hostedControl.ts'));
  assert.ok(!files.some((f) => f.startsWith('src/community/')));
});
