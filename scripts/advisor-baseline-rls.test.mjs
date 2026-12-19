// guards: supabase/migrations/**, supabase/advisor-baseline.json
//
// The live advisor runs after the migration has already landed. Catch the policy-free table
// finding from #1097 earlier by reading the same checked-in migrations and the same baseline.
// This models top-level DDL for ordinary or unlogged tables, with public as the default schema
// for unqualified names. It does not interpret procedural/dynamic SQL, custom search paths,
// multi-action ALTER TABLE or other Supabase advisories. The live advisor still runs.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

import { normalize, splitStatements } from './db-push.mjs';

const identifier = '"(?:[^"]|"")*"|[a-z_][\\w$]*';
const tableName = `(?:${identifier})(?:\\s*\\.\\s*(?:${identifier}))?`;
const createTable = new RegExp(`^create (?:unlogged )?table (?:if not exists )?(${tableName})(?= |\\(|$)`);
const alterTable = new RegExp(`^alter table (?:if exists )?(?:only )?(${tableName})(?:\\s*\\*)? (.+)$`, 's');
const dropTable = new RegExp(`^drop table (?:if exists )?(${tableName}(?:\\s*,\\s*${tableName})*)(?: cascade| restrict)?$`);
const createPolicy = new RegExp(`^create policy (${identifier}) on (${tableName})(?= |$)`);
const dropPolicy = new RegExp(`^drop policy (?:if exists )?(${identifier}) on (${tableName})(?: cascade| restrict)?$`);
const renamePolicy = new RegExp(`^alter policy (${identifier}) on (${tableName}) rename to (${identifier})$`);
const renameTable = new RegExp(`^rename to (${identifier})$`);
const moveTable = new RegExp(`^set schema (${identifier})$`);

function identifierText(token) {
  return token.startsWith('"') ? token.slice(1, -1).replaceAll('""', '"') : token;
}

function tableIdentity(reference) {
  const parts = reference.match(new RegExp(identifier, 'g')).map(identifierText);
  return parts.length === 2 ? parts : ['public', parts[0]];
}

function replayTables(migrations) {
  const tables = new Map();
  const tableKey = (reference) => JSON.stringify(tableIdentity(reference));
  for (const { file, sql } of migrations) {
    for (const { raw, line } of splitStatements(sql)) {
      const { code } = normalize(raw, { preserveQuotedIdentifiers: true });
      let match;
      if ((match = createTable.exec(code))) {
        const key = tableKey(match[1]);
        if (!tables.has(key)) {
          const [schema, name] = tableIdentity(match[1]);
          tables.set(key, { schema, name, file, line, rls: false, policies: new Set() });
        }
      } else if ((match = alterTable.exec(code))) {
        const key = tableKey(match[1]);
        const table = tables.get(key);
        if (!table) continue;
        const action = match[2];
        if (action === 'enable row level security') table.rls = true;
        else if (action === 'disable row level security') table.rls = false;
        else if ((match = renameTable.exec(action)) || (match = moveTable.exec(action))) {
          tables.delete(key);
          if (action.startsWith('rename ')) table.name = identifierText(match[1]);
          else table.schema = identifierText(match[1]);
          tables.set(JSON.stringify([table.schema, table.name]), table);
        }
      } else if ((match = dropTable.exec(code))) {
        for (const name of match[1].match(new RegExp(tableName, 'g'))) tables.delete(tableKey(name));
      } else if ((match = createPolicy.exec(code))) {
        tables.get(tableKey(match[2]))?.policies.add(identifierText(match[1]));
      } else if ((match = dropPolicy.exec(code))) {
        tables.get(tableKey(match[2]))?.policies.delete(identifierText(match[1]));
      } else if ((match = renamePolicy.exec(code))) {
        const policies = tables.get(tableKey(match[2]))?.policies;
        if (policies?.delete(identifierText(match[1]))) policies.add(identifierText(match[3]));
      }
    }
  }
  return tables;
}

function missingRecords(migrations, baseline) {
  return [...replayTables(migrations).values()]
    .filter(({ schema, rls, policies }) => schema === 'public' && rls && !policies.size)
    .map(({ schema, name, file, line }) => ({ key: `rls_enabled_no_policy_${schema}_${name}`, file, line }))
    .filter(({ key }) => !baseline.has(key));
}

const dir = new URL('../supabase/migrations/', import.meta.url);
const files = (await readdir(dir)).filter((file) => /^\d{4}_.+\.sql$/.test(file)).sort();
const migrations = await Promise.all(files.map(async (file) => ({
  file,
  sql: await readFile(new URL(file, dir), 'utf8'),
})));
const baseline = JSON.parse(await readFile(new URL('../supabase/advisor-baseline.json', import.meta.url), 'utf8'));
const recorded = new Set(Object.keys(baseline.entries));

test('0090 would fail before land until the advisor finding for connector_grants was recorded', () => {
  const migration = migrations.find(({ file }) => file === '0090_connector_grants.sql');
  assert.ok(migration, 'the historical migration is the regression fixture');
  const key = 'rls_enabled_no_policy_public_connector_grants';
  const withoutRecord = new Set(recorded);
  withoutRecord.delete(key);
  assert.deepEqual(missingRecords([migration], withoutRecord).map((finding) => finding.key), [key]);
  assert.deepEqual(missingRecords([migration], recorded), []);
});

test('the replay follows quoted names, schema changes and policies across files', () => {
  const earlier = { file: '0001_fixture.sql', sql: `
    create table private."Cue,  ""Board""" (id int);
    create table public."Cue,  ""Board""" (id int);
    alter table only public . "Cue,  ""Board""" enable row level security;
    create policy "select on cue" on private."Cue,  ""Board""" using (true);
    create policy "select on cue" on public."Cue,  ""Board""" using (true);
    create unlogged table public.obsolete (id int);
    alter table public.obsolete enable row level security;
    create table disabled (id int);
    alter table disabled enable row level security;
    create table private.filing (id int);
    alter table private.filing enable row level security;
  ` };
  const later = { file: '0002_fixture.sql', sql: `
    alter policy "select on cue" on "Cue,  ""Board""" rename to newer;
    drop policy if exists newer on public."Cue,  ""Board""";
    drop table private."Cue,  ""Board""", public.obsolete restrict;
    alter table disabled disable row level security;
    alter table private.filing set schema public;
    alter table public.filing rename to Latest;
    do $fixture$ begin
      raise notice 'create policy hidden on public.latest using (true);';
    end; $fixture$;
  ` };
  assert.deepEqual(missingRecords([earlier], new Set()).map(({ key }) => key), [
    'rls_enabled_no_policy_public_obsolete',
    'rls_enabled_no_policy_public_disabled',
  ]);
  assert.deepEqual(missingRecords([earlier, later], new Set()).map(({ key }) => key), [
    'rls_enabled_no_policy_public_Cue,  "Board"',
    'rls_enabled_no_policy_public_latest',
  ]);
});

test('every public policy-free table in the migrations has a recorded advisor finding', () => {
  assert.ok(migrations.length > 0, 'read the checked-in migrations');
  const missing = missingRecords(migrations, recorded);
  assert.deepEqual(missing.map(({ key, file, line }) => `${file}:${line}: ${key}`), [],
    'A table with RLS enabled but no policies will be reported by the live advisor after landing. ' +
    'If this is intentional, document why and record the exact key in supabase/advisor-baseline.json in the same PR.');
});
