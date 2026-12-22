// guards: src/backend/savedRevision.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = new URL('../src/backend/savedRevision.ts', import.meta.url);
const compiled = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

const earlierToken = '2026-11-17T14:00:00.000Z';
const laterToken = '2026-11-17T14:00:01.000Z';
const show = { id: 'team-production', teamId: 'team', updatedAt: earlierToken };

function teamRead() {
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  let token = earlierToken;
  const client = {
    from(table) {
      assert.equal(table, 'team_productions');
      return this;
    },
    select(columns) {
      assert.equal(columns, 'rev, identity:updated_at');
      return this;
    },
    eq(column, value) {
      assert.equal(column, 'id');
      assert.equal(value, show.id);
      return this;
    },
    maybeSingle() {
      started.resolve();
      return response.promise;
    },
  };
  const stubs = {
    './supabase': { getSupabase: async () => client },
    './teamProductions': { teamConfirmedToken: () => token, teamEditOwed: () => false },
    './syncController': {},
    './partialWrites': { writtenRevision: () => null },
    './recordFollow': {},
  };
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    require(name) {
      assert.ok(Object.hasOwn(stubs, name), `unexpected dependency: ${name}`);
      return stubs[name];
    },
  }, { filename: source.pathname });
  return {
    answer: exports.confirmedRevision(show),
    started: started.promise,
    adopt(newToken) { token = newToken; },
    finish(rev, identity) { response.resolve({ data: { rev, identity }, error: null }); },
  };
}

test('a team revision read waits for the server when this tab adopts another save during the read', async () => {
  const read = teamRead();
  await read.started;
  read.adopt(laterToken);
  read.finish(42, laterToken);

  // The token now matches the response, but the caller still holds the earlier show.
  assert.deepEqual({ ...await read.answer }, { wait: 'server' });
});

test('a team revision read confirms the stored revision when the matching token stays the same', async () => {
  const read = teamRead();
  await read.started;
  read.finish(41, earlierToken);

  assert.deepEqual({ ...await read.answer }, { rev: 41 });
});
