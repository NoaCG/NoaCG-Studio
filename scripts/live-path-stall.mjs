#!/usr/bin/env node
// How long a migration file delays a Take while it applies, measured on a LOCAL Supabase stack
// (docs/work-specs/live-safe-migrations/spec.md, AC-3's measurement; issue #756).
//
//   node scripts/live-path-stall.mjs <file.sql> [<file.sql> ...] [--runs 5] [--baseline-s 8]
//        [--db postgresql://postgres:postgres@127.0.0.1:54322/postgres] [--api http://127.0.0.1:54321]
//        [--anon <the local stack's anon key>] [--blocker-ms 90] [--json out.json]
//
// THE STACK must stand where production does: every migration before the first file applied, and
// the files themselves not. Copy supabase/ aside, move the files out of its migrations folder,
// `supabase start` it, then pass the moved files here in number order.
//
// WHAT RUNS. Four throwaway productions, and one press every 50 ms through PostgREST, round robin
// (each production sees one press per 200 ms, under the 50-in-5-s burst cap): `control_send_seq`,
// the protocol-2 Take, alternating play and stop on one graphic with the fast road on, so each press
// writes the head, a log row, a `seq-` frame and a `cmd-` frame. Beside it, the renderer heartbeat
// `control_output_seen` every 250 ms, the one live call that writes `control_shows` (ROW EXCLUSIVE),
// which a trigger or policy change on that table makes wait. A press answered with a retry code
// (PGRST002 while PostgREST reloads its schema cache, 55P03, 57014, a 5xx) is sent again after 50 ms,
// as the page's failedSends.ts does, and its delay runs to the answer that landed it.
//
// WHAT IS MEASURED. Per file and run: a baseline window with nothing applying, then the file applied
// as `supabase db push` applies it (its statements and the ledger insert in one transaction, by
// psql), with the presses running from 1 s before the apply until 3 s after its commit, which covers
// PostgREST's reload. A press counts for the apply window when it was in flight at any moment of it.
// Reported: max and p95 of the press round trip (press to the committed answer, or to giving up
// after 10 s) in both windows, the baseline leaving out its first second of new connections; the
// added delay (window max minus baseline max), the apply's own time, presses resent and failed,
// and frames: every landed press must have left exactly one row on `seq-` and one on `cmd-` in
// realtime.messages (a lost frame is the 0071 trigger swallowing a 250 ms lock timeout).
// With --blocker-ms, each apply starts while another session holds an uncommitted ordinary write to
// a throwaway control_shows row until that long after the file starts (spec AC-3's blocker: it conflicts with a trigger or
// policy change on the table and with no client's lock), so the file waits for its lock first.
// Run 1 is the file's real first application; later runs apply the same file again over itself,
// the same statements, locks and reload (each of 0132 to 0135 is `create or replace` and its
// self-check cleans up), and the ledger insert skips the existing row.
//
// SAFETY. Every URL must name this machine; anything else is refused before a connection opens.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

const LOCAL_ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const PRESS_EVERY_MS = 50;
const HEARTBEAT_EVERY_MS = 250;
const PRODUCTIONS = 4;
const LEAD_MS = 1000;
const TAIL_MS = 3000;
const WARMUP_MS = 1000;
const RESEND_AFTER_MS = 50;
const RESEND_CODES = new Set(['57014', '55P03', '40001', '40P01', '53300', 'PGRST000', 'PGRST001', 'PGRST002', 'PGRST003']);

/** Refuse any URL that does not name this machine. */
export function assertLocal(url) {
  const host = new URL(url).hostname;
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    throw new Error(`refused: ${url} is not this machine; this script only measures a local stack`);
  }
  return url;
}

/** The p-th percentile (nearest rank) of a list of numbers, or null for none. */
export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

/**
 * The figures for one window: the presses in flight at any moment of [from, to], each
 * `{ at, done, ok, resent }` in ms on one clock (`done` null when it never landed).
 */
export function windowFigures(presses, from, to) {
  const inWindow = presses.filter((p) => p.at <= to && (p.done ?? Infinity) >= from);
  const landed = inWindow.filter((p) => p.ok);
  // A press that gave up counts its whole wait too: it is at least that late, so a stall long
  // enough to fail every press can never read as no delay.
  const delays = inWindow.filter((p) => p.done !== null).map((p) => p.done - p.at);
  return {
    presses: inWindow.length,
    failed: inWindow.length - landed.length,
    resent: inWindow.filter((p) => p.resent).length,
    maxMs: delays.length ? Math.max(...delays) : null,
    p95Ms: percentile(delays, 95),
  };
}

/** One file's runs folded into the figures the receipt carries; a figure no run has is null. */
export function fileFigures(runs) {
  const max = (key) => {
    const values = runs.map((r) => r[key]).filter((v) => typeof v === 'number' && Number.isFinite(v));
    return values.length ? Math.max(...values) : null;
  };
  return {
    runs: runs.length,
    baselineMaxMs: max('baselineMaxMs'),
    windowMaxMs: max('windowMaxMs'),
    windowP95Ms: max('windowP95Ms'),
    addedMs: max('addedMs'),
    heartbeatMaxMs: max('heartbeatMaxMs'),
    applyMaxMs: max('applyMs'),
    failed: runs.reduce((n, r) => n + r.failed, 0),
    heartbeatsFailed: runs.reduce((n, r) => n + (r.heartbeatsFailed ?? 0), 0),
    resent: runs.reduce((n, r) => n + r.resent, 0),
    lostFrames: runs.reduce((n, r) => n + r.lostFrames, 0),
    missingRows: runs.reduce((n, r) => n + (r.missingRows ?? 0), 0),
  };
}

function args(argv) {
  const out = { files: [], runs: 5, baselineS: 8, blockerMs: 0, db: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres', api: 'http://127.0.0.1:54321', anon: LOCAL_ANON, json: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--runs') out.runs = Number(argv[++i]);
    else if (a === '--baseline-s') out.baselineS = Number(argv[++i]);
    else if (a === '--db') out.db = argv[++i];
    else if (a === '--api') out.api = argv[++i];
    else if (a === '--anon') out.anon = argv[++i];
    else if (a === '--json') out.json = argv[++i];
    else if (a === '--blocker-ms') out.blockerMs = Number(argv[++i]);
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else out.files.push(a);
  }
  if (!out.files.length) throw new Error('name at least one migration file');
  for (const [name, value, min] of [['--runs', out.runs, 1], ['--baseline-s', out.baselineS, 1], ['--blocker-ms', out.blockerMs, 0]]) {
    if (!Number.isInteger(value) || value < min) throw new Error(`${name} takes a whole number from ${min}`);
  }
  assertLocal(out.db);
  assertLocal(out.api);
  return out;
}

/** Run psql against the local stack; resolves with stdout, rejects with stderr. */
function psql(db, sqlArgs, input) {
  return new Promise((resolve, reject) => {
    const child = spawn('psql', [db, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', ...sqlArgs], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err.trim() || `psql exited ${code}`))));
    child.stdin.end(input ?? '');
  });
}

const now = () => performance.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function setup(db) {
  const owner = randomUUID();
  const shows = Array.from({ length: PRODUCTIONS + 1 }, () => ({ id: randomUUID() }));
  const sql = [
    `insert into auth.users (id, email, aud, role) values ('${owner}', 'stall-${owner}@example.invalid', 'authenticated', 'authenticated');`,
    ...shows.map((s) => `insert into public.control_shows (id, owner_id, title) values ('${s.id}', '${owner}', 'stall measurement');`),
    `select string_agg(id::text || ' ' || slug || ' ' || output_slug, E'\\n') from public.control_shows where owner_id = '${owner}';`,
  ].join('\n');
  const rows = (await psql(db, ['--single-transaction', '-f', '-'], sql)).split('\n').filter(Boolean);
  const all = rows.map((r) => {
    const [id, slug, outputSlug] = r.split(' ');
    return { id, slug, outputSlug };
  });
  return { owner, shows: all.slice(0, PRODUCTIONS), spare: all[PRODUCTIONS].id, sender: randomUUID(), press: Date.now() };
}

async function teardown(db, owner) {
  await psql(db, ['-f', '-'], `delete from public.control_shows where owner_id = '${owner}';\ndelete from auth.users where id = '${owner}';\n`);
}

async function rpc(api, anon, name, body) {
  try {
    const res = await fetch(`${api}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: anon, authorization: `Bearer ${anon}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const text = await res.text();
      let body = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        /* a void function answers nothing */
      }
      return { ok: true, body };
    }
    let code = '';
    try {
      code = (await res.json()).code ?? '';
    } catch {
      /* no JSON body */
    }
    return { ok: false, retry: res.status >= 500 || RESEND_CODES.has(code), status: res.status, code };
  } catch (error) {
    return { ok: false, retry: true, status: 0, code: String(error?.cause?.code ?? error) };
  }
}

/**
 * What a 2xx answer of `control_send_seq` means. A refusal (`stale`, `superseded`) also comes back
 * as 200 with `ok: false`: the press did not land, and counting it as landed would measure a call
 * that inserts and broadcasts nothing. Only an answer with `seq_from` wrote log rows now; a
 * duplicate landed earlier and one whose graphics were all skipped writes none.
 */
export function takeOutcome(body) {
  if (!body || typeof body !== 'object' || body.ok !== true) {
    return { landed: false, wrote: false, why: `refused ${body && typeof body === 'object' ? (body.refused ?? 'without a reason') : 'with no answer'}` };
  }
  return { landed: true, wrote: typeof body.seq_from === 'number' };
}

/** Presses every PRESS_EVERY_MS and heartbeats every HEARTBEAT_EVERY_MS until stop() is called. */
function load(cfg, stack) {
  const presses = [];
  const beats = [];
  const errors = [];
  // ONE sender for the whole measurement, its press numbers rising across runs and files: a new
  // sender on a graphic another sender moved is refused as stale, as a second screen would be.
  let running = true;
  const inflight = new Set();
  const track = (p) => {
    inflight.add(p);
    p.finally(() => inflight.delete(p));
  };

  const take = (n) => {
    const show = stack.shows[n % PRODUCTIONS];
    const record = { at: now(), done: null, ok: false, resent: false, show: show.id };
    presses.push(record);
    const body = {
      p_slug: show.slug,
      p_items: [{ graphic: 'G', fast: true, msg: { t: Math.floor(n / PRODUCTIONS) % 2 ? 'stop' : 'play' } }],
      p_sender: { id: stack.sender, press: ++stack.press },
    };
    const attempt = async () => {
      for (;;) {
        const r = await rpc(cfg.api, cfg.anon, 'control_send_seq', body);
        if (r.ok) {
          const outcome = takeOutcome(r.body);
          record.ok = outcome.landed;
          record.wrote = outcome.wrote;
          record.done = now();
          if (!outcome.landed) errors.push(outcome.why);
          return;
        }
        if (!r.retry || now() - record.at > 10_000) {
          record.done = now();
          errors.push(`${r.status} ${r.code}`);
          return;
        }
        record.resent = true;
        await sleep(RESEND_AFTER_MS);
      }
    };
    track(attempt());
  };
  const beat = (n) => {
    const show = stack.shows[n % PRODUCTIONS];
    const record = { at: now(), done: null, ok: false, resent: false };
    beats.push(record);
    track(
      (async () => {
        for (;;) {
          const r = await rpc(cfg.api, cfg.anon, 'control_output_seen', { p_output_slug: show.outputSlug });
          if (r.ok || !r.retry || now() - record.at > 10_000) {
            record.ok = r.ok;
            record.done = now();
            if (!r.ok) errors.push(`heartbeat ${r.status} ${r.code}`);
            return;
          }
          record.resent = true;
          await sleep(RESEND_AFTER_MS);
        }
      })(),
    );
  };

  const t0 = now();
  let n = 0;
  let b = 0;
  const tick = () => {
    if (!running) return;
    while (t0 + n * PRESS_EVERY_MS <= now()) take(n++);
    while (t0 + b * HEARTBEAT_EVERY_MS <= now()) beat(b++);
    setTimeout(tick, Math.max(0, Math.min(t0 + n * PRESS_EVERY_MS, t0 + b * HEARTBEAT_EVERY_MS) - now()));
  };
  tick();
  return {
    presses,
    beats,
    errors,
    async stop() {
      running = false;
      await Promise.all([...inflight]);
    },
  };
}

async function frames(db, stack) {
  const ids = stack.shows.map((s) => `'${s.id}'`).join(',');
  const out = await psql(
    db,
    ['-c', `select (select count(*) from public.control_events where show_id in (${ids}) and msg->>'t' in ('play','stop')),
                   (select count(*) from realtime.messages where topic in (select 'seq-' || id from unnest(array[${ids}]::uuid[]) id)),
                   (select count(*) from realtime.messages where topic in (select 'cmd-' || id from unnest(array[${ids}]::uuid[]) id))`],
  );
  const [rows, seq, cmd] = out.split('|').map(Number);
  return { rows, seq, cmd };
}

async function applyOnce(db, file) {
  const text = readFileSync(file, 'utf8');
  // The CLI runs such a statement outside the file's transaction (supabase/AGENTS.md, "A concurrent
  // statement runs on its own"); one transaction here would fail it and measure other locks.
  if (/^\s*(?:create\s+(?:unique\s+)?index|reindex)\b[^;]*\bconcurrently\b/im.test(text)) {
    throw new Error(`${basename(file)} has a concurrent statement, which this harness does not apply the CLI's way`);
  }
  const name = basename(file, '.sql');
  const version = name.split('_')[0];
  const ledger = `insert into supabase_migrations.schema_migrations (version, name, statements) values ('${version}', '${name.slice(version.length + 1)}', array[]::text[]) on conflict (version) do nothing;`;
  const start = now();
  await psql(db, ['--single-transaction', '-f', '-'], `${text}\n;\n${ledger}\n`);
  return { start, end: now() };
}

/**
 * An uncommitted write to a throwaway production of our own, open on its own session. Resolves once
 * the row is written (the lock held); `release()` commits it. psql reads a pipe line by line, so the
 * commit goes in only when it is asked for.
 */
function blocker(db, showId) {
  const child = spawn('psql', [db, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const closed = new Promise((resolve, reject) => child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`the blocker exited ${code}`)))));
  const held = new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
      if (out.includes('locked')) resolve();
    });
    closed.then(() => reject(new Error('the blocker never took its lock')), reject);
  });
  child.stdin.write(`begin;\nupdate public.control_shows set title = title where id = '${showId}';\nselect 'locked';\n`);
  return held.then(() => ({
    release() {
      child.stdin.end('commit;\n');
      return closed;
    },
  }));
}

async function measureFile(cfg, stack, file) {
  const runs = [];
  for (let run = 1; run <= cfg.runs; run++) {
    const before = await frames(cfg.db, stack);
    const loadHandle = load(cfg, stack);
    const loadStart = now();
    let blocking = null;
    let start;
    let end;
    try {
      await sleep(cfg.baselineS * 1000);
      await sleep(LEAD_MS);
      // A spare production nobody presses on: the blocker's row is no client's row.
      // The blocker commits `blockerMs` after the file starts, whatever the file is doing.
      blocking = cfg.blockerMs ? await blocker(cfg.db, stack.spare) : null;
      const applying = applyOnce(cfg.db, file).then(
        (r) => ({ r }),
        (error) => ({ error }),
      );
      if (blocking) await sleep(cfg.blockerMs);
      await blocking?.release();
      blocking = null;
      const applied = await applying;
      if (applied.error) throw applied.error;
      ({ start, end } = applied.r);
      await sleep(TAIL_MS);
    } finally {
      await blocking?.release().catch(() => {});
      await loadHandle.stop();
    }
    const baselineEnd = loadStart + cfg.baselineS * 1000;
    const after = await frames(cfg.db, stack);
    // The first WARMUP_MS pay for new connections, which no apply causes.
    const baseline = windowFigures(loadHandle.presses, loadStart + WARMUP_MS, baselineEnd);
    // A press in flight from the apply's start to TAIL_MS after its commit: the reload is in there.
    const window = windowFigures(loadHandle.presses.filter((p) => p.at > baselineEnd), start, end + TAIL_MS);
    const beatsWindow = windowFigures(loadHandle.beats.filter((p) => p.at > baselineEnd), start, end + TAIL_MS);
    const landed = after.rows - before.rows;
    const wrote = loadHandle.presses.filter((p) => p.wrote).length;
    const ms = (v) => (v === null ? null : Math.round(v));
    const result = {
      run,
      applyMs: ms(end - start),
      baselineMaxMs: ms(baseline.maxMs),
      baselineP95Ms: ms(baseline.p95Ms),
      windowPresses: window.presses,
      windowMaxMs: ms(window.maxMs),
      windowP95Ms: ms(window.p95Ms),
      addedMs: window.maxMs === null || baseline.maxMs === null ? null : Math.max(0, Math.round(window.maxMs - baseline.maxMs)),
      heartbeatMaxMs: ms(beatsWindow.maxMs),
      failed: window.failed,
      heartbeatsFailed: beatsWindow.failed,
      resent: window.resent,
      // Every press that wrote must have left its log row, and every row its two frames.
      missingRows: Math.abs(wrote - landed),
      lostFrames: Math.max(0, landed - (after.seq - before.seq)) + Math.max(0, landed - (after.cmd - before.cmd)),
      errors: [...new Set(loadHandle.errors)],
      blockerMs: cfg.blockerMs,
    };
    runs.push(result);
    console.log(`${basename(file)} run ${run}: ${JSON.stringify(result)}`);
  }
  return { file: basename(file), ...fileFigures(runs), perRun: runs };
}

async function main() {
  const cfg = args(process.argv.slice(2));
  const stack = await setup(cfg.db);
  const receipts = [];
  try {
    for (const file of cfg.files) receipts.push(await measureFile(cfg, stack, file));
  } finally {
    await teardown(cfg.db, stack.owner);
  }
  console.log('\nfile | apply max | press baseline max | press max while applying | p95 while applying | added | heartbeat max | presses failed | heartbeats failed | resent | missing rows | lost frames');
  for (const r of receipts) {
    console.log(
      `${r.file} | ${r.applyMaxMs} ms | ${r.baselineMaxMs} ms | ${r.windowMaxMs} ms | ${r.windowP95Ms} ms | ${r.addedMs} ms | ${r.heartbeatMaxMs} ms | ${r.failed} | ${r.heartbeatsFailed} | ${r.resent} | ${r.missingRows} | ${r.lostFrames}`,
    );
  }
  if (cfg.json) writeFileSync(cfg.json, `${JSON.stringify(receipts, null, 2)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
