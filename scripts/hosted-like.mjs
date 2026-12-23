// HOSTED-LIKE LOCAL MODE: the local Supabase stack, made to behave like the free hosted project
// in the two ways the configured suite can feel (issue #2684, row E).
//
//   node scripts/hosted-like.mjs up [--delay-ms 100] [--cap-mb 500]   start the proxy and the cap
//   node scripts/hosted-like.mjs probe                                time a real query, both ways
//   node scripts/hosted-like.mjs cap-selfcheck                        prove the cap refuses writes
//   node scripts/hosted-like.mjs verdict                              fail if the cap was reached
//   node scripts/hosted-like.mjs down                                 stop the proxy and the watcher
//
// It runs after `.github/actions/configured-stack` (or `configured-stack.mjs up` and the same env by
// hand): VITE_SUPABASE_URL and the keys name the local stack, NOACG_STACK_PROJECT names its
// containers, and E2E_EMAIL / E2E_PASSWORD are a test account that can sign in.
//
// WHY. hosted-latency.yml ran the configured suite against the hosted staging project, the only
// place a latency-shaped regression could show before a user found one (a sync pass that made one
// round trip per tombstone passed at 1 ms and failed six specs at 207 ms, 2026-08-24). Staging is
// paused, so this mode stands in for it.
//
// 1. LATENCY. A TCP proxy in front of the stack's API holds every chunk DELAY ms in each direction,
//    order kept, so a request on a reused connection gains 2 x DELAY: about 200 ms, what a runner
//    measured to hosted staging. TCP rather than HTTP, so REST, auth, storage and the Realtime
//    websocket all pay it with no protocol code. Not toxiproxy: it does the same thing per
//    connection, but it is a binary or an image to fetch and an API to drive, where this is the
//    proxy the #2684 diagnoses already used
//    (docs/work-specs/live-publishing/evidence/phase-9-latency-diagnosis/tools/delayproxy.mjs).
//    The proxied URL is still 127.0.0.1:<port>, so e2e/_configured-guard.ts admits it as local.
//    What it does not model: a TLS handshake on a new connection, and a slow or sick server.
//
// 2. SIZE. Supabase's free plan allows a 500 MB database and puts a project over it into read-only
//    mode. A watcher polls pg_database_size('postgres') every 2 s and, over the cap, sets a flag
//    that PostgREST's pre-request function reads: from then on every write through PostgREST (the
//    app's data path) is refused with 25006, Postgres's code for a write in a read-only
//    transaction. `verdict` then fails the job, so a run that outgrew the free plan says so instead
//    of passing on a database no free project could hold. Between two polls a run can overshoot by
//    a few MB.
//    Why a pre-request function and not `default_transaction_read_only`, the setting a read-only
//    project gets: PostgREST opens every write as `BEGIN ... READ WRITE`, which overrides that
//    default (measured on the local stack: the write went through). Auth and storage keep writing;
//    the verdict fails the run all the same. `cap-selfcheck` proves the refusal on every run.
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { isLocalStackUrl } from './configured-target.mjs';
import { median } from './staging-health.mjs';

export const DEFAULT_DELAY_MS = 100;
export const FREE_PLAN_DB_MB = 500;
export const MB = 1024 * 1024;
/** What the probe reads: a signed-in user's documents, through PostgREST and RLS. */
export const PROBE_PATH = '/rest/v1/documents?select=id&limit=1';
/** A proxied median outside this band means the mode is not what it says it is. */
export const PROBE_BAND_MS = [150, 400];
const POLL_MS = 2_000;
const STALE_POLL_MS = 30_000;

// ── latency ─────────────────────────────────────────────────────────────────────────────────

/** Copy `from` to `to`, each chunk `delayMs` after it arrived, in order. */
function delayedPipe(from, to, delayMs) {
  let chain = Promise.resolve();
  from.on('data', (chunk) => {
    const due = Date.now() + delayMs;
    chain = chain.then(() => new Promise((done) => setTimeout(() => {
      if (!to.destroyed) to.write(chunk);
      done();
    }, Math.max(0, due - Date.now()))));
  });
  // The end of the stream waits behind the data still held, so a server that answers and closes
  // (`Connection: close`, an error page, a websocket close frame) still delivers its last bytes.
  // `end` flushes what is written; destroying here would throw it away.
  const finish = () => { chain = chain.then(() => to.end()); };
  from.on('end', finish);
  from.on('close', finish);
  from.on('error', () => to.destroy());
}

/** A delaying TCP proxy on 127.0.0.1:`port` (0 picks one) to `target`. Resolves to its port. */
export function startDelayProxy({ target, delayMs, port = 0 }) {
  const server = net.createServer({ noDelay: true }, (client) => {
    const upstream = net.connect({ host: target.host, port: target.port, noDelay: true });
    delayedPipe(client, upstream, delayMs);
    delayedPipe(upstream, client, delayMs);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ port: server.address().port, close: () => new Promise((r) => server.close(r)) }));
  });
}

// ── size ────────────────────────────────────────────────────────────────────────────────────

/** The refusal a write meets over the cap: Postgres's own code for a write in a read-only transaction. */
export const REFUSAL = "the database is over the free plan's size (hosted-like cap), so it is read-only";

/**
 * SQL that installs the refusal as PostgREST's pre-request function. It runs before every request;
 * in a read-write transaction (a write, or a volatile RPC: PostgREST opens a GET read-only) it
 * raises 25006 once the flag is set. The `x-hosted-like-probe: refuse` header makes it raise on any
 * request, so `up` can prove PostgREST loaded it without setting the flag.
 */
export const INSTALL_SQL = `
create schema if not exists hosted_like;
create table if not exists hosted_like.cap (id int primary key default 1 check (id = 1), over_cap boolean not null default false);
insert into hosted_like.cap default values on conflict (id) do update set over_cap = false;
create or replace function hosted_like.refuse_writes() returns void language plpgsql as $fn$
begin
  if coalesce(current_setting('request.headers', true)::json ->> 'x-hosted-like-probe', '') = 'refuse'
     or (current_setting('transaction_read_only') = 'off' and (select over_cap from hosted_like.cap)) then
    raise exception using errcode = '25006', message = '${REFUSAL.replace(/'/g, "''")}';
  end if;
end
$fn$;
grant usage on schema hosted_like to anon, authenticated, service_role;
grant select on hosted_like.cap to anon, authenticated, service_role;
grant execute on function hosted_like.refuse_writes() to anon, authenticated, service_role;
alter role authenticator set pgrst.db_pre_request = 'hosted_like.refuse_writes';
notify pgrst, 'reload config';
`;

/** SQL that takes the hook out again (`down`, for a stack that lives on after the run). */
export const UNINSTALL_SQL = `
alter role authenticator reset pgrst.db_pre_request;
notify pgrst, 'reload config';
update hosted_like.cap set over_cap = false;
`;

/** Set or clear the flag. Visible to the next request at once: it is a row, not a setting. */
export const flagSql = (on) => `update hosted_like.cap set over_cap = ${on ? 'true' : 'false'};`;

/** The stack's database container, found by its project label as configured-stack does. */
function dbContainer(project = process.env.NOACG_STACK_PROJECT) {
  if (!project) throw new Error('NOACG_STACK_PROJECT is not set: start the stack with scripts/configured-stack.mjs up first');
  const r = spawnSync('docker', ['ps', '--filter', `label=com.supabase.cli.project=${project}`, '--filter', 'name=supabase_db_', '--format', '{{.Names}}'], { encoding: 'utf8', windowsHide: true });
  const names = r.stdout.trim().split('\n').filter(Boolean);
  if (names.length !== 1) throw new Error(`expected one database container for ${project}, found ${names.length}: ${r.stderr.trim()}`);
  return names[0];
}

/** The local stack's database password: the CLI's published default, the same for every stack. */
const DB_PASSWORD = 'postgres';

/**
 * Run SQL inside the stack's database container; resolves to the trimmed output. As
 * `supabase_admin`, the stack's superuser: `postgres` may not alter GoTrue's and storage's reserved
 * roles. Asynchronous on purpose: the watcher shares its process with the proxy, and a blocking
 * `docker exec` every 2 s would hold every proxied chunk for its duration.
 */
export function psql(sql, container = dbContainer()) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', ['exec', '-e', `PGPASSWORD=${DB_PASSWORD}`, '-i', container, 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-tAq'], { windowsHide: true });
    let out = '', err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(`psql failed (${code}): ${err.trim()}`))));
    child.stdin.end(sql);
  });
}

export const dbBytes = async (container) => Number(await psql(`select pg_database_size('postgres');`, container));

/** Over `capBytes`? The rule, apart from the database, so it can be tested. */
export const overCap = (bytes, capBytes) => bytes > capBytes;

// ── state ───────────────────────────────────────────────────────────────────────────────────

const stateDir = () => join(process.env.RUNNER_TEMP || tmpdir(), 'noacg-hosted-like', process.env.NOACG_STACK_PROJECT || 'default');
const statePath = () => join(stateDir(), 'state.json');
const readState = () => (existsSync(statePath()) ? JSON.parse(readFileSync(statePath(), 'utf8')) : null);
// Written whole and renamed into place: other steps read it while the watcher rewrites it.
const writeState = (s) => {
  const tmp = `${statePath()}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2));
  renameSync(tmp, statePath());
};
const fmtMb = (bytes) => `${(bytes / MB).toFixed(1)} MB`;

function summary(lines) {
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n\n`);
}

function exportEnv(pairs) {
  if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, Object.entries(pairs).map(([k, v]) => `${k}=${v}\n`).join(''));
  else for (const [k, v] of Object.entries(pairs)) console.log(`export ${k}=${v}`);
}

// ── commands ────────────────────────────────────────────────────────────────────────────────

function arg(args, name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
}

/** The local stack this run points at, refusing anything that is not one. */
function directUrl() {
  const url = process.env.HOSTED_LIKE_DIRECT_URL || process.env.VITE_SUPABASE_URL;
  if (!isLocalStackUrl(url)) throw new Error(`hosted-like mode runs on a local stack only; VITE_SUPABASE_URL is ${url ? new URL(url).host : 'unset'}`);
  return url.replace(/\/$/, '');
}

async function up(args) {
  const previous = readState();
  if (previous?.pid && alive(previous.pid)) throw new Error('hosted-like mode is already up for this stack; run `down` first');
  const direct = directUrl();
  const delayMs = Number(arg(args, 'delay-ms', DEFAULT_DELAY_MS));
  const capBytes = Number(arg(args, 'cap-mb', FREE_PLAN_DB_MB)) * MB;
  await psql(INSTALL_SQL); // also fails here, not in the background, when the stack is not there
  await hookLoaded(direct);
  mkdirSync(stateDir(), { recursive: true });
  rmSync(statePath(), { force: true });
  const log = openSync(join(stateDir(), 'serve.log'), 'w');
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'serve', '--target', direct, '--delay-ms', String(delayMs), '--cap-bytes', String(capBytes)], {
    detached: true, stdio: ['ignore', log, log], env: process.env, windowsHide: true,
  });
  child.unref();
  const deadline = Date.now() + 15_000;
  let started;
  while (!(started = readState())?.port) {
    if (Date.now() > deadline || child.exitCode !== null) throw new Error(`the proxy did not start; see ${join(stateDir(), 'serve.log')}`);
    await sleep(100);
  }
  const { port, peakBytes } = started;
  const proxied = `http://127.0.0.1:${port}`;
  // Both URL spellings, not the browser's alone: the api/ handlers the dev server mounts read
  // SUPABASE_URL first. The keys stay as the stack action exported them; the proxy does not change
  // them.
  exportEnv({
    VITE_SUPABASE_URL: proxied,
    SUPABASE_URL: proxied,
    HOSTED_LIKE_DIRECT_URL: direct,
  });
  console.log(`Hosted-like mode up: ${proxied} -> ${direct}, ${delayMs} ms each way; database cap ${fmtMb(capBytes)} (now ${fmtMb(peakBytes)}).`);
}

/**
 * Wait until PostgREST has loaded the pre-request function (a config reload is asynchronous): a
 * request carrying the probe header is refused with 25006 once it has. The mode is not up before.
 */
async function hookLoaded(direct) {
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  const deadline = Date.now() + 15_000;
  let last = '';
  while (Date.now() < deadline) {
    const r = await fetch(`${direct}${PROBE_PATH}`, { headers: { apikey: key, authorization: `Bearer ${key}`, 'x-hosted-like-probe': 'refuse' } });
    const body = await r.json().catch(() => null);
    if (body?.code === '25006') return;
    last = `${r.status} ${body?.code ?? ''}`;
    await sleep(200);
  }
  throw new Error(`PostgREST did not load the size cap's pre-request function within 15 s (last answer ${last}), so writes over the cap would not be refused`);
}

async function serve(args) {
  const target = new URL(arg(args, 'target'));
  const delayMs = Number(arg(args, 'delay-ms'));
  const capBytes = Number(arg(args, 'cap-bytes'));
  const container = dbContainer();
  const proxy = await startDelayProxy({ target: { host: target.hostname, port: Number(target.port) }, delayMs });
  const state = { pid: process.pid, port: proxy.port, delayMs, capBytes, peakBytes: await dbBytes(container), latched: null, pollErrors: 0 };
  writeState(state);
  const poll = async () => {
    try {
      const bytes = await dbBytes(container);
      state.peakBytes = Math.max(state.peakBytes, bytes);
      state.lastOkPoll = new Date().toISOString();
      if (!state.latched && overCap(bytes, capBytes)) {
        await psql(flagSql(true), container);
        state.latched = { at: new Date().toISOString(), bytes };
        console.log(`::error title=Database over the free plan's size::${fmtMb(bytes)} is over the ${fmtMb(capBytes)} cap. Writes through PostgREST are now refused, as a free project would refuse them.`);
      }
    } catch (e) {
      state.pollErrors += 1;
      console.log(`size poll failed: ${e.message}`);
    }
    writeState(state);
    // On after the latch too, so the peak stays true while auth and storage go on writing.
    setTimeout(poll, POLL_MS);
  };
  setTimeout(poll, POLL_MS);
  process.on('SIGTERM', () => proxy.close().then(() => process.exit(0)));
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Sign in directly (untimed) as the test account; returns its request headers. */
async function signedInHeaders(direct) {
  const r = await fetch(`${direct}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: process.env.VITE_SUPABASE_ANON_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD }),
  });
  const body = await r.json().catch(() => ({}));
  if (!body.access_token) throw new Error(`the test account could not sign in (${r.status}); E2E_EMAIL and E2E_PASSWORD must name an account on this stack`);
  return { apikey: process.env.VITE_SUPABASE_ANON_KEY, authorization: `Bearer ${body.access_token}` };
}

/** Times `tries` reads over one kept-alive connection, after one untimed read that opens it. */
export async function timeReads(base, headers, tries = 20) {
  const once = async () => {
    const t0 = performance.now();
    const r = await fetch(`${base}${PROBE_PATH}`, { headers });
    await r.text();
    if (r.status !== 200) throw new Error(`the probe answered ${r.status}, so its time would be the time of a refusal`);
    return performance.now() - t0;
  };
  await once();
  const samples = [];
  for (let i = 0; i < tries; i++) samples.push(Math.round(await once()));
  return { median: median(samples), samples };
}

async function probe() {
  const state = readState();
  if (!state?.port || !alive(state.pid)) throw new Error('hosted-like mode is not up; run `up` first');
  const direct = directUrl();
  const headers = await signedInHeaders(direct);
  const near = await timeReads(direct, headers);
  const far = await timeReads(`http://127.0.0.1:${state.port}`, headers);
  summary([
    '### Hosted-like latency',
    '',
    `The signed-in test account reading \`documents\` through PostgREST and RLS, 20 requests over one connection:`,
    `**~${far.median} ms/request through the proxy** (${state.delayMs} ms each way), ~${near.median} ms direct.`,
    `Hosted staging measured ~207 ms from a runner (2026-08-24), the latency this mode stands in for.`,
  ]);
  const [lo, hi] = PROBE_BAND_MS;
  if (far.median < lo || far.median > hi) {
    console.log(`::error title=Latency is not hosted-like::The proxied median is ${far.median} ms, outside ${lo} to ${hi} ms, so this run would not measure what it says.`);
    process.exit(1);
  }
}

/** Insert one document as the signed-in account; returns the HTTP status and the error code. */
async function insertDoc(base, headers, name) {
  const r = await fetch(`${base}/rest/v1/documents`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json', prefer: 'return=representation' },
    body: JSON.stringify({ kind: 'look', name }),
  });
  const body = await r.json().catch(() => null);
  return { status: r.status, code: body?.code ?? null, id: Array.isArray(body) ? body[0]?.id : null };
}

async function capSelfcheck() {
  const direct = directUrl();
  const container = dbContainer();
  const headers = await signedInHeaders(direct);
  const made = [];
  const fail = (why) => { throw new Error(`the size cap does not refuse writes: ${why}`); };
  try {
    const before = await insertDoc(direct, headers, 'hosted-like cap check: before');
    if (before.status !== 201) fail(`a write below the cap was refused (${before.status} ${before.code})`);
    made.push(before.id);

    // A cap just above today's size, then rows until the database passes it, then the watcher's own
    // rule. Not one fixed fill: Postgres can hand back several MB of its own while the check runs
    // (a stack minutes old shrank by 6.7 MB under a 10 MB fill), which left the total under the cap.
    const startBytes = await dbBytes(container);
    const capBytes = startBytes + 4 * MB;
    await psql('drop schema if exists hosted_like_fill cascade; create schema hosted_like_fill; create table hosted_like_fill.rows (v text);', container);
    const seen = { bytes: startBytes };
    for (let fills = 0; fills < 5 && !overCap(seen.bytes, capBytes); fills++) {
      await psql('insert into hosted_like_fill.rows select md5(random()::text) || md5(random()::text) || md5(random()::text) from generate_series(1, 80000);', container);
      seen.bytes = await dbBytes(container);
    }
    if (!overCap(seen.bytes, capBytes)) fail(`${fmtMb(seen.bytes)} did not pass a ${fmtMb(capBytes)} cap, so the cap never acted`);
    await psql(flagSql(true), container);

    const after = await insertDoc(direct, headers, 'hosted-like cap check: over the cap');
    if (after.id) made.push(after.id);
    if (after.code !== '25006') fail(`over the cap, a write answered ${after.status} ${after.code} instead of 25006 (read-only)`);

    await psql(`drop schema hosted_like_fill cascade;\n${flagSql(false)}`, container);
    const again = await insertDoc(direct, headers, 'hosted-like cap check: after');
    if (again.status !== 201) fail(`after the cap was lifted, a write was still refused (${again.status} ${again.code})`);
    made.push(again.id);

    summary([
      '### Hosted-like size cap',
      '',
      `Self-check: with the cap set to ${fmtMb(capBytes)} (${fmtMb(startBytes)} + 4 MB), a fill to ${fmtMb(seen.bytes)} latched it and a write through PostgREST as the test account was refused with **${after.status} ${after.code}** (read-only), as a free project over its quota refuses. Lifted again, writes pass. The suite runs under the real cap, set by \`up\`.`,
    ]);
  } finally {
    await psql(`drop schema if exists hosted_like_fill cascade;\n${flagSql(false)}`, container);
    // As the superuser, and checked: a row left behind would sit in the test account's library
    // through the suite.
    const ids = made.filter(Boolean);
    if (ids.length) {
      const gone = Number(await psql(`with d as (delete from public.documents where id in (${ids.map((id) => `'${id}'`).join(', ')}) returning 1) select count(*) from d;`, container));
      // Not a throw: that would hide the error the self-check may already be failing with.
      if (gone !== ids.length) {
        console.log(`::error title=Self-check left test documents::${ids.length - gone} of its ${ids.length} test document(s) were not removed.`);
        process.exitCode = 1;
      }
    }
  }
}

function verdict() {
  const state = readState();
  if (!state) { console.log('::error title=Hosted-like mode never started::No state file, so this run did not have the added latency or the size cap.'); process.exit(1); }
  const lines = ['### Hosted-like database size', '', `Peak \`pg_database_size\`: **${fmtMb(state.peakBytes)}** against the free plan's ${fmtMb(state.capBytes)}.`];
  let bad = false;
  if (state.latched) {
    lines.push('', `The cap was reached at ${state.latched.at} (${fmtMb(state.latched.bytes)}); every write through PostgREST after it was refused.`);
    console.log(`::error title=Database over the free plan's size::The run grew the database to ${fmtMb(state.latched.bytes)}, over ${fmtMb(state.capBytes)}. A free project would have gone read-only here.`);
    bad = true;
  }
  if (!alive(state.pid)) {
    console.log('::error title=The hosted-like proxy died::The proxy and size watcher stopped during the run, so its requests after that point failed or the cap went unwatched.');
    bad = true;
  }
  // A watcher that stopped measuring is a cap that stopped working: no successful poll in the last
  // STALE_POLL_MS (or none at all) fails the run rather than passing it unwatched.
  const lastOk = state.lastOkPoll ? Date.parse(state.lastOkPoll) : 0;
  if (Date.now() - lastOk > STALE_POLL_MS) {
    console.log(`::error title=The size cap was not watched::No size poll succeeded ${lastOk ? `since ${state.lastOkPoll}` : 'during the run'} (${state.pollErrors} failed), so the database could have outgrown the cap unrefused.`);
    bad = true;
  }
  const log = join(stateDir(), 'serve.log');
  if (existsSync(log)) {
    const tail = readFileSync(log, 'utf8').trim().split('\n').slice(-20).join('\n');
    if (tail) console.log(`The watcher's log (${state.pollErrors} failed poll(s)), last lines:\n${tail}`);
  }
  summary(lines);
  if (bad) process.exit(1);
}

async function down() {
  const state = readState();
  if (state?.pid && alive(state.pid)) {
    process.kill(state.pid, 'SIGTERM');
    // Gone before this returns, so a following `up` or the stack's teardown does not meet it.
    const deadline = Date.now() + 5_000;
    while (alive(state.pid) && Date.now() < deadline) await sleep(50);
    if (alive(state.pid)) process.kill(state.pid, 'SIGKILL');
  }
  // The stack may live on after the run (a developer's), so the hook goes too.
  try { await psql(UNINSTALL_SQL); } catch (e) { console.log(`hosted-like down: the pre-request hook was not removed: ${e.message}`); }
  console.log(state ? `Hosted-like mode down (pid ${state.pid}).` : 'Hosted-like mode was not up.');
}

const commands = { up, serve, probe, 'cap-selfcheck': capSelfcheck, verdict, down };
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [name, ...args] = process.argv.slice(2);
  const command = commands[name];
  if (!command) {
    console.error(`usage: node scripts/hosted-like.mjs ${Object.keys(commands).filter((c) => c !== 'serve').join('|')}`);
    process.exit(2);
  }
  Promise.resolve(command(args)).catch((e) => {
    console.log(`::error title=hosted-like ${name} failed::${e.message}`);
    process.exit(1);
  });
}
