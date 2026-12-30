// guards: scripts/configured-stack.mjs, scripts/local-stack.mjs
// The configured stack's allocation and isolation rules (cf04): pure parts, no Docker.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { holding, imageProblems, isStackProcess, pinImages, readClaims, parseRanges, projectIdOf, REALTIME_VERSION, REST_VERSION, reservedValue, setTomlKey, slotConfig, slotPorts, socketsOn, SLOTS } from './configured-stack.mjs';
import { splitStatements } from './db-push.mjs';
import { copyWithLedgerRoom, SESSION_TIMEOUTS_RESET, startArgs } from './local-stack.mjs';

test('slot 0 is the CLI default block and every slot block is disjoint', () => {
  const p = slotPorts(0);
  assert.deepEqual([p.shadow, p.api, p.db, p.studio, p.inbucket, p.analytics, p.pooler], [54320, 54321, 54322, 54323, 54324, 54327, 54329]);
  const seen = new Set();
  for (let s = 0; s < SLOTS; s++) {
    const b = slotPorts(s);
    for (let x = b.first; x <= b.last; x++) { assert.ok(!seen.has(x), `port ${x} in two slots`); seen.add(x); }
    for (const k of ['shadow', 'api', 'db', 'studio', 'inbucket', 'analytics', 'pooler']) assert.ok(b[k] >= b.first && b[k] <= b.last);
  }
  assert.throws(() => slotPorts(SLOTS));
  assert.throws(() => slotPorts(-1));
});

test('the slot config renames the project and moves every published port into the block', () => {
  const source = readFileSync(new URL('../supabase/config.toml', import.meta.url), 'utf8');
  const out = slotConfig(source, 3);
  assert.match(out, /^project_id = "noacg-studio-s3"$/m);
  assert.equal(projectIdOf(3), 'noacg-studio-s3');
  const table = (name) => {
    const lines = out.split('\n');
    const i = lines.findIndex((l) => l.trim() === `[${name}]`);
    assert.ok(i >= 0, `[${name}] missing`);
    const end = lines.findIndex((l, j) => j > i && /^\s*\[/.test(l));
    return lines.slice(i + 1, end === -1 ? undefined : end).join('\n');
  };
  assert.match(table('api'), /^port = 54621$/m);
  assert.match(table('db'), /^port = 54622$/m);
  assert.match(table('db'), /^shadow_port = 54620$/m);
  assert.match(table('studio'), /^port = 54623$/m);
  assert.match(table('inbucket'), /^port = 54624$/m);
  assert.match(table('analytics'), /^port = 54627$/m);
  assert.match(table('analytics'), /^vector_port = 54628$/m);
  assert.match(table('db.pooler'), /^port = 54629$/m);
  // Nothing else moved: the rest of the file is the source line for line.
  const strip = (t) => t.split('\n').filter((l) => !/^\s*(project_id|port|shadow_port|vector_port)\s*=/.test(l) && !/^\[(inbucket|analytics|db\.pooler)\]$/.test(l.trim()) && l.trim() !== '');
  assert.deepEqual(strip(out), strip(source));
  // And no default port survives anywhere a key sets one.
  assert.doesNotMatch(out, /^\s*\w*port\s*=\s*543\d\d/m);
});

test('setTomlKey edits in its own table only, adds a missing key and appends a missing table', () => {
  const t = 'a = 1\n[x]\nport = 1 # c\n[y]\nport = 2\n';
  assert.equal(setTomlKey(t, 'y', 'port', 9), 'a = 1\n[x]\nport = 1 # c\n[y]\nport = 9\n');
  assert.equal(setTomlKey(t, 'x', 'shadow', 5), 'a = 1\n[x]\nshadow = 5\nport = 1 # c\n[y]\nport = 2\n');
  assert.equal(setTomlKey(t, 'z', 'port', 3), 'a = 1\n[x]\nport = 1 # c\n[y]\nport = 2\n\n[z]\nport = 3\n');
  assert.equal(setTomlKey(t, '', 'a', 'v'), 'a = "v"\n[x]\nport = 1 # c\n[y]\nport = 2\n');
  assert.equal(setTomlKey('[x]\n', '', 'b', 2), 'b = 2\n[x]\n');
});

test('the reservation keeps other ranges and holds exactly the claimed blocks', () => {
  assert.deepEqual(parseRanges(''), []);
  assert.deepEqual(parseRanges('8080,54320-54329'), [[8080, 8080], [54320, 54329]]);
  assert.equal(reservedValue('', [0]), '54320-54329');
  assert.equal(reservedValue('8080', [0, 1]), '8080,54320-54329,54420-54429');
  // A released slot's block goes; a port between blocks (not ours) stays.
  assert.equal(reservedValue('54320-54329,54335,54420-54429', [1]), '54335,54420-54429');
  assert.equal(reservedValue('54320-54329', []), '');
});

const SS = [
  'ESTAB      0 0 10.1.0.4:54322   140.82.112.21:443 users:(("dockerd",pid=812,fd=40))',
  'TIME-WAIT  0 0 10.1.0.4:54327   52.1.2.3:443',
  'LISTEN     0 4096 0.0.0.0:54321 0.0.0.0:*',
  'LISTEN     0 4096 [::]:54421    [::]:*',
  'ESTAB      0 0 127.0.0.1:41000  127.0.0.1:54322 users:(("node",pid=9,fd=3))',
].join('\n');

test('the free check sees a socket on a block port in any state, by its LOCAL port only', () => {
  const on0 = socketsOn(SS, 54320, 54329);
  assert.equal(on0.length, 3); // the client to 54322 uses local port 41000: not on the block
  assert.ok(on0.some((l) => l.startsWith('TIME-WAIT')));
  assert.deepEqual(socketsOn(SS, 54420, 54429).map((l) => l.split(/\s+/)[0]), ['LISTEN']);
  assert.deepEqual(socketsOn(SS, 54520, 54529), []);
});

test('a port is held by a listener or an owned socket, not by an ownerless TIME_WAIT', () => {
  const held = holding(socketsOn(SS, 54320, 54329));
  assert.equal(held.length, 2);
  assert.ok(held.every((l) => !l.startsWith('TIME-WAIT')));
});

test('only a supabase CLI process of this workdir is the stack\'s, not every process carrying the job env', () => {
  const env = (w) => `PATH=/usr/bin\0SUPABASE_WORKDIR=${w}\0HOME=/home/runner`;
  const w = '/tmp/noacg-configured-stacks/slot-0';
  assert.equal(isStackProcess('supabase\n', env(w), w), true);
  assert.equal(isStackProcess('bash\n', env(w), w), false); // the step's shell inherits SUPABASE_WORKDIR
  assert.equal(isStackProcess('node\n', env(w), w), false);
  assert.equal(isStackProcess('supabase\n', env('/tmp/noacg-configured-stacks/slot-1'), w), false);
  assert.equal(isStackProcess('supabase\n', env(`${w}0`), w), false);
});

test('a claim released while the slots are listed is skipped, not fatal to another stack\'s teardown', () => {
  const root = mkdtempSync(join(tmpdir(), 'cf04-claims-'));
  try {
    mkdirSync(join(root, 'slot-0'));
    writeFileSync(join(root, 'slot-0', 'state.json'), JSON.stringify({ owner: 'a', slot: 0 }));
    mkdirSync(join(root, 'slot-1')); // its state.json already gone: the claim is being released
    mkdirSync(join(root, '.draft-1-2')); // a claim being written aside is not a claim
    assert.deepEqual(readClaims(root), [{ owner: 'a', slot: 0 }]);
    assert.deepEqual(readClaims(join(root, 'none')), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a local stack applies the repository\'s migrations, with only a last statement_timeout added to the large ones that end short', () => {
  const source = new URL('../supabase/migrations/', import.meta.url);
  const root = mkdtempSync(join(tmpdir(), 'stack-copy-'));
  const target = join(root, 'supabase');
  try {
    copyWithLedgerRoom(fileURLToPath(new URL('../supabase', import.meta.url)), target);
    const names = readdirSync(source);
    assert.deepEqual(readdirSync(join(target, 'migrations')), names);
    const changed = [];
    for (const name of names) {
      const [before, copied] = [new URL(name, source), join(target, 'migrations', name)].map((p) => readFileSync(p, 'utf8'));
      const newest = name === names.at(-1);
      assert.equal(copied.endsWith(SESSION_TIMEOUTS_RESET), newest, name);
      const after = newest ? copied.slice(0, -SESSION_TIMEOUTS_RESET.length) : copied;
      if (after === before) continue;
      changed.push(name.slice(0, 4));
      const [was, is] = [before, after].map((t) => splitStatements(t).map((s) => s.raw));
      assert.deepEqual(is.slice(0, -1), was, name);
      assert.match(after.slice(before.length), /^\nset statement_timeout = '1000ms';\n$/, name);
    }
    // A fresh local stack stopped at 0139 on Docker Desktop for Windows without this.
    for (const version of ['0139', '0140', '0142', '0143']) assert.ok(changed.includes(version), version);
    // A small file ends short on purpose, and one that ends with room needs nothing.
    for (const version of ['0141', '0155', '0163', '0164', '0165']) assert.ok(!changed.includes(version), version);
    assert.ok(existsSync(join(target, 'config.toml')));
    assert.ok(!existsSync(join(target, '.temp')), 'the CLI\'s own state stays with its checkout');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the seed step does not run under a short timeout the newest migration ends on (#3314, #3688)', () => {
  const root = mkdtempSync(join(tmpdir(), 'stack-seed-'));
  try {
    const live = "set lock_timeout = '2s';\nset statement_timeout = '30s';\nselect 1;\nset statement_timeout = '20ms';\n";
    mkdirSync(join(root, 'from', 'migrations'), { recursive: true });
    for (const name of ['0001_live.sql', '0002_live.sql']) writeFileSync(join(root, 'from', 'migrations', name), live);
    copyWithLedgerRoom(join(root, 'from'), join(root, 'to'));
    const copied = (name) => readFileSync(join(root, 'to', 'migrations', name), 'utf8');
    assert.equal(copied('0001_live.sql'), live, 'an earlier file ends as it does in production');
    assert.deepEqual(splitStatements(copied('0002_live.sql')).slice(-2).map((s) => s.raw.trim()), ['reset statement_timeout', 'reset lock_timeout']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('db:start takes the services to leave out as the CLI does, comma lists included', () => {
  assert.deepEqual(startArgs(['-x', 'studio,edge-runtime', '--debug']), ['-x', 'studio', '-x', 'edge-runtime', '--debug']);
  assert.deepEqual(startArgs(['--exclude', 'studio', '-x', 'vector']), ['--exclude', 'studio', '-x', 'vector']);
  assert.deepEqual(startArgs([]), []);
});

test('the stack runs a Realtime that does not lock the partition a broadcast writes to (#2204) and a PostgREST with a right clock (#5087)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stack-pin-'));
  try {
    pinImages(dir);
    assert.equal(readFileSync(join(dir, '.temp', 'realtime-version'), 'utf8'), REALTIME_VERSION);
    assert.equal(readFileSync(join(dir, '.temp', 'rest-version'), 'utf8'), REST_VERSION);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // The readiness check refuses a stack that runs another image of either.
  const row = (service, image) => `supabase_${service}_noacg-s1|running||public.ecr.aws/supabase/${image}`;
  const realtime = row('realtime', `realtime:${REALTIME_VERSION}`);
  const rest = row('rest', `postgrest:${REST_VERSION}`);
  assert.deepEqual(imageProblems([realtime, rest, 'supabase_db_noacg-s1|running||x']), []);
  assert.match(imageProblems([row('realtime', 'realtime:v2.120.3'), rest]).join(), /^supabase_realtime_noacg-s1 runs .*v2\.120\.3, not Realtime/);
  assert.match(imageProblems([realtime, row('rest', 'postgrest:v14.15')]).join(), /^supabase_rest_noacg-s1 runs .*v14\.15, not PostgREST/);
  assert.deepEqual(imageProblems(['supabase_db_noacg-s1|running||x']), ['no Realtime container is running', 'no PostgREST container is running']);
});
