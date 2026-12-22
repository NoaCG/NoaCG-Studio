// guards: scripts/new-project.mjs
// The first push to a new hosted project: what it refuses, and what it hands the CLI. No network.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ManagementApiError, PUSH_ARGS } from './db-push.mjs';
import { pushNewProject } from './new-project.mjs';

const REF = 'abcdefghijklmnopqrst';

/** One run with a project that answers `rows` (or throws it), and a CLI whose steps exit as told. */
async function attempt({ argv = ['--ref', REF], token = 't', rows = [{ in_use: false }], exits = [0, 0] } = {}) {
  const calls = [];
  const said = [];
  const asked = [];
  const status = await pushNewProject(argv, token, {
    ask: async (ref) => {
      asked.push(ref);
      if (rows instanceof Error) throw rows;
      return rows;
    },
    run: (args, _token, { cwd }) => {
      const dir = join(cwd, 'supabase', 'migrations');
      calls.push({ args, cwd, files: readdirSync(dir), text: readFileSync(join(dir, '0139_typed_follow.sql'), 'utf8') });
      return exits[calls.length - 1];
    },
    say: (line) => said.push(line),
  });
  return { status, calls, said: said.join('\n'), asked };
}

test('a new project is linked by its ref and pushed every migration, from a copy with ledger room', async () => {
  const { status, calls, asked } = await attempt();
  assert.equal(status, 0);
  assert.deepEqual(asked, [REF]);
  assert.deepEqual(calls.map((c) => c.args), [['link', '--project-ref', REF], PUSH_ARGS]);
  assert.deepEqual(calls[1].files, readdirSync(new URL('../supabase/migrations/', import.meta.url)));
  assert.match(calls[1].text, /set statement_timeout = '1000ms';\n$/);
  assert.ok(!existsSync(calls[1].cwd), 'the copy is removed');
});

test('a project that has an account, or does not clearly say it has none, is never pushed to', async () => {
  for (const rows of [[{ in_use: true }], [], [{}], [{ in_use: null }]]) {
    const { status, calls, said } = await attempt({ rows });
    assert.equal(status, 1);
    assert.deepEqual(calls, []);
    assert.match(said, new RegExp(`npm run db:push -- --ref ${REF}`));
  }
});

test('a project that cannot be asked is never pushed to', async () => {
  for (const rows of [new ManagementApiError(502, ''), new Error('fetch failed')]) {
    const { status, calls, said } = await attempt({ rows });
    assert.equal(status, 1);
    assert.deepEqual(calls, []);
    assert.match(said, /Nothing was pushed/);
  }
});

test('the project is always named, never guessed, and nothing is asked without a token', async () => {
  for (const given of [{ argv: [] }, { argv: ['--ref'] }, { argv: [REF] }, { argv: ['--ref', 'a.b'] }, { argv: ['--ref', REF, '--allow'] }, { token: '' }]) {
    const { status, calls, asked } = await attempt(given);
    assert.equal(status, 2);
    assert.deepEqual([calls, asked], [[], []]);
  }
});

test('a failed link or push is the exit code, and a failed link pushes nothing', async () => {
  const link = await attempt({ exits: [3] });
  assert.equal(link.status, 3);
  assert.equal(link.calls.length, 1);
  assert.equal((await attempt({ exits: [0, 5] })).status, 5);
});
