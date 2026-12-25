#!/usr/bin/env node
// HOW MANY SHOWS NOACG CARRIES AT ONCE, measured on a local stack (docs/CLOUD_PLAYOUT.md,
// "Concurrency budget").
//
//   node scripts/capacity-load.mjs --shows 100 [--pages 2] [--outputs 1] [--phones 30] \
//     [--take-every 10] [--seconds 40] [--teams <rows>] [--cpus 0,1] [--open-question]
//
// It seeds that many published team productions, then sends what the real pages send: each operator
// page and each output holds one Realtime socket and makes its regular reads, each phone reads the
// join page at its own pace, and each show gets a Take and an Out in turn. It prints the answer times, how
// long a press took to reach every follower, the frames that never came, and the CPU used.
//
// WHAT THE NUMBERS MEAN. Requests, messages and database work per show are the product's and hold
// anywhere. Speed is this machine's. `--cpus` confines the database and PostgREST to those cores,
// as the hosted database machine holds both (every size up to Medium has 2 shared cores).
//
// THE REQUEST MIX (`pageReads`, `OUTPUT_READS`) was counted from real pages on 2026-12-24
// (docs/research/capacity-2026-12-24.md), and its three team reads became `team_overview` that day.
// Count it again when a poll changes.
//
// It writes thousands of rows and changes Realtime's limits, so it refuses anything but a local
// stack: there is no option that lets it reach a hosted project.

import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { isLocalStackUrl } from './configured-target.mjs';
import { quantile } from './vote-load.mjs';

/** What Supabase allows a paid project, per second and at once (checked 2026-12-24). */
export const HOSTED_REALTIME = { connections: 10_000, messagesPerSecond: 2_500, joinsPerSecond: 2_500 };

const uuidOf = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ids = {
  owner: (n) => uuidOf('a', n),
  team: (n) => uuidOf('b', n),
  show: (n) => uuidOf('c', n),
};
const slugs = (n) => ({ control: `capctl${n}`, output: `capout${n}`, join: `capjoin${n}` });

const rpc = (fn, args) => ({ method: 'POST', path: `/rpc/${fn}`, body: JSON.stringify(args) });
const get = (path) => ({ method: 'GET', path });

/** One production page's regular requests: how many a minute, and what each asks. Measured. The inbox
 *  is asked for at the full pace only in a production that uses the audience (src/components/home/useAudienceInbox.ts). */
export const pageReads = (audience) => [
  { kind: 'team_overview', perMinute: 4, ask: () => get('/rpc/team_overview') },
  { kind: 'team_production_rev', perMinute: 2, ask: (n) => get(`/team_productions?select=rev,identity:updated_at&id=eq.${ids.show(n)}`) },
  { kind: 'control_shows', perMinute: 4, ask: (n) => get(`/control_shows?select=output_seen_at&id=eq.${ids.show(n)}`) },
  { kind: 'audience_changes', perMinute: audience ? 4 : 0.5, ask: (n) => rpc('audience_changes', { p_slug: slugs(n).control, p_since: new Date(Date.now() - 45_000).toISOString() }) },
  { kind: 'auto_publish_state', perMinute: 2, ask: () => rpc('auto_publish_state', {}) },
  { kind: 'control_tail_seq', perMinute: 2, ask: (n, s) => rpc('control_tail_seq', { p_slug: slugs(n).control, p_after: s.seq, p_epoch: null }) },
  { kind: 'panel_list', perMinute: 2, ask: (n) => rpc('panel_list', { p_slug: slugs(n).control }) },
  { kind: 'partial_writes_state', perMinute: 1, ask: () => rpc('partial_writes_state', {}) },
];

/** One output's regular requests. Measured. */
export const OUTPUT_READS = [
  { kind: 'control_output_tail_seq', perMinute: 2, ask: (n, s) => rpc('control_output_tail_seq', { p_output_slug: slugs(n).output, p_after: s.seq, p_epoch: null }) },
  { kind: 'control_output_version', perMinute: 2, ask: (n) => rpc('control_output_version', { p_output_slug: slugs(n).output }) },
  { kind: 'control_output_checkin', perMinute: 1, ask: (n, s) => rpc('control_output_checkin', { p_output_slug: slugs(n).output, p_session: s.session, p_info: { program: 'obs', streaming: true, visible: true } }) },
];

/** One phone's read, at the pace of JOIN_POLL (src/audience/joinSurface.ts): slower while nothing is asked. */
export const phoneReads = (question) => [
  { kind: 'audience_join', perMinute: question ? 12 : 3, ask: (n, s) => rpc('audience_join_by_slug', { p_join_slug: slugs(n).join, p_device: s.device }) },
];

export const perMinute = (reads) => reads.reduce((sum, r) => sum + r.perMinute, 0);

/** The requests and Realtime connections this many shows ask for, before any press. */
export function demand({ shows, pages, outputs, phones, question, takeEvery }) {
  const presses = takeEvery > 0 ? shows / takeEvery : 0;
  return {
    connections: shows * (pages + outputs),
    requestsPerSecond: (shows * (pages * perMinute(pageReads(phones > 0 || question)) + outputs * perMinute(OUTPUT_READS) + phones * perMinute(phoneReads(question)))) / 60
      + presses * (1 + outputs),
  };
}

/** p50, p95, p99 and slowest of a list of milliseconds. */
export function spread(ms) {
  const sorted = [...ms].sort((a, b) => a - b);
  const at = (q) => (sorted.length ? Math.round(quantile(sorted, q) * 10) / 10 : null);
  return { n: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
}

/** A signed-in person's token, for the stack's own JWT secret. */
export function mintToken(secret, sub, now = Date.now()) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub, role: 'authenticated', aud: 'authenticated', exp: Math.floor(now / 1000) + 7200 })}`;
  return `${head}.${createHmac('sha256', secret).update(head).digest('base64url')}`;
}

/**
 * The rows. `teams` productions exist, of which the first `shows` are live; every one has a team of
 * two, a record and a published output (full size only for the live ones) and, with `question`, an open
 * poll. Runs again without harm: it deletes its own rows first, by their ids.
 */
export function seedSql({ teams, shows = teams, outputKb = 350, recordKb = 350, question = false }) {
  // md5 text does not compress away, as real templates mostly do not either (about 2 to 1).
  const blob = (kb) => `(select string_agg(md5(i::text || g.n::text), '') from generate_series(1, case when g.n <= ${shows} then ${Math.round((kb * 1024) / 32)} else 1 end) i)`;
  return `
set statement_timeout = 0;
set client_min_messages = warning;
set session_replication_role = replica;
delete from public.audience_rounds where show_id::text like 'c0000000-%';
delete from public.control_events where show_id::text like 'c0000000-%';
delete from public.control_heads where show_id::text like 'c0000000-%';
delete from public.control_output_sessions where show_id::text like 'c0000000-%';
delete from public.panel_rooms where show_id::text like 'c0000000-%';
delete from public.control_shows where id::text like 'c0000000-%';
delete from public.team_productions where id::text like 'c0000000-%';
delete from public.team_members where team_id::text like 'b0000000-%';
delete from public.teams where id::text like 'b0000000-%';
delete from auth.users where id::text like 'a0000000-%';
create temp table g as select n, lpad(n::text, 12, '0') k from generate_series(1, ${teams}) n;
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
  select '00000000-0000-0000-0000-000000000000', ('a0000000-0000-4000-8000-' || k)::uuid, 'authenticated', 'authenticated', 'cap' || n || '@example.com', now(), now() from g;
insert into public.teams (id, name, owner_id, join_code)
  select ('b0000000-0000-4000-8000-' || k)::uuid, 'Capacity ' || n, ('a0000000-0000-4000-8000-' || k)::uuid, 'cap' || n from g;
insert into public.team_members (team_id, user_id, display_name, role)
  select ('b0000000-0000-4000-8000-' || k)::uuid, ('a0000000-0000-4000-8000-' || k)::uuid, 'Owner', 'owner' from g
  union all
  select ('b0000000-0000-4000-8000-' || k)::uuid, ('a0000000-0000-4000-8000-' || lpad((n % ${teams} + 1)::text, 12, '0'))::uuid, 'Mate', 'member' from g where ${teams} > 1;
insert into public.team_productions (id, team_id, doc, rev, updated_by)
  select ('c0000000-0000-4000-8000-' || k)::uuid, ('b0000000-0000-4000-8000-' || k)::uuid,
         jsonb_build_object('name', 'Capacity ' || n, 'blob', ${blob(recordKb)}), 1, ('a0000000-0000-4000-8000-' || k)::uuid from g;
insert into public.control_shows (id, owner_id, team_id, title, slug, output_slug, join_slug, output, published_ver, audience_state)
  select ('c0000000-0000-4000-8000-' || k)::uuid, ('a0000000-0000-4000-8000-' || k)::uuid, ('b0000000-0000-4000-8000-' || k)::uuid,
         'Capacity ' || n, 'capctl' || n, 'capout' || n, 'capjoin' || n,
         jsonb_build_object('v', 1, 'ver', jsonb_build_object('n', 1, 'h', 'cap'), 'blob', ${blob(outputKb)}),
         jsonb_build_object('n', 1, 'h', 'cap'),
         jsonb_build_object('v', 1, 'open', ${question}, 'mode', ${question ? "'poll'" : "'waiting'"}, 'prompt', 'Send us your question', 'rev', 0)
    from g;
insert into public.control_heads (show_id) select ('c0000000-0000-4000-8000-' || k)::uuid from g;
${question ? `insert into public.audience_rounds (show_id, kind, question, options)
  select ('c0000000-0000-4000-8000-' || k)::uuid, 'poll', 'Which colour?', '["Red","Blue","Green","Gold"]'::jsonb from g;` : ''}
set session_replication_role = origin;
analyze public.team_productions; analyze public.team_members; analyze public.teams;
analyze public.control_shows; analyze public.control_heads; analyze public.audience_rounds;`;
}

/** The stack's containers and what is needed to reach and measure them. `url` must be this stack's. */
function stack(url) {
  const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', windowsHide: true }).trim();
  const names = docker('ps', '--filter', 'name=supabase_', '--format', '{{.Names}}').split('\n');
  const find = (part) => {
    const hits = names.filter((n) => n.startsWith(`supabase_${part}_`));
    if (hits.length !== 1) throw new Error(`expected one running supabase_${part} container on this machine, found ${hits.length}`);
    return hits[0];
  };
  const port = new URL(url).port;
  if (!docker('port', find('kong')).split('\n').some((line) => line.endsWith(`:${port}`))) throw new Error(`the stack that is running does not answer on ${url}`);
  const db = find('db');
  const rest = find('rest');
  const realtime = find('realtime');
  const ipOf = (name) => docker('inspect', name, '--format', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}');
  const idOf = (name) => docker('inspect', name, '--format', '{{.Id}}');
  // psql over the network as the admin the CLI creates: a socket login asks for a password.
  const sql = (text) =>
    execFileSync('docker', ['exec', '-i', '-e', 'PGPASSWORD=postgres', db, 'psql', '-h', '127.0.0.1', '-U', 'supabase_admin', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtA', '-f', '-'],
      { input: text, encoding: 'utf8', windowsHide: true, maxBuffer: 1e8, stdio: ['pipe', 'pipe', 'inherit'] }).trim();
  return { docker, db, rest, realtime, ipOf, idOf, sql };
}

/** CPU seconds a container has used, from its control group (v1 or v2). */
export function cpuSeconds(id, read = (path) => readFileSync(path, 'utf8')) {
  for (const [path, value] of [
    [`/sys/fs/cgroup/cpuacct/docker/${id}/cpuacct.usage`, (t) => Number(t) / 1e9],
    [`/sys/fs/cgroup/system.slice/docker-${id}.scope/cpu.stat`, (t) => Number(/usage_usec (\d+)/.exec(t)?.[1]) / 1e6],
    [`/sys/fs/cgroup/docker/${id}/cpu.stat`, (t) => Number(/usage_usec (\d+)/.exec(t)?.[1]) / 1e6],
  ]) {
    try { return value(read(path)); } catch { /* the other layout */ }
  }
  return NaN;
}

/** Raise the local Realtime's limits to the hosted ones. It writes its own small ones back at every
 *  start, so a trigger holds these, and one restart makes them the limits it reads. */
async function hostedLimits(s) {
  const { connections, messagesPerSecond, joinsPerSecond } = HOSTED_REALTIME;
  s.sql(`set client_min_messages = warning; create or replace function _realtime.capacity_limits() returns trigger language plpgsql as $$ begin
      new.max_concurrent_users := ${connections}; new.max_events_per_second := ${messagesPerSecond};
      new.max_joins_per_second := ${joinsPerSecond}; new.max_bytes_per_second := 100000000; return new; end $$;
    drop trigger if exists capacity_limits on _realtime.tenants;
    create trigger capacity_limits before insert or update on _realtime.tenants for each row execute function _realtime.capacity_limits();`);
  const now = () => s.sql('select max_concurrent_users from _realtime.tenants limit 1');
  if (Number(now()) === connections) return;
  s.docker('restart', s.realtime);
  for (let i = 0; i < 60; i += 1) {
    await sleep(1_000);
    if (s.docker('inspect', s.realtime, '--format', '{{.State.Health.Status}}') === 'healthy' && Number(now()) === connections) return;
  }
  throw new Error('Realtime did not come back with the hosted limits within a minute');
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** One page's or output's Realtime socket: the same two topics a real one joins, seq- and live-. */
function follow({ host, key, token, show, name, onFrame, onDrop, stats }) {
  return new Promise((settle) => {
    const ws = new WebSocket(`ws://${host}:4000/socket/websocket?apikey=${key}&vsn=1.0.0`, { perMessageDeflate: false, headers: { host: 'realtime-dev.local', 'x-api-key': key } });
    let ref = 0;
    let joined = 0;
    const send = (topic, event, payload) => ws.send(JSON.stringify({ topic, event, payload, ref: String((ref += 1)), join_ref: topic === 'phoenix' ? undefined : '1' }));
    const live = `realtime:live-${show}`;
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!ok) { stats.failedJoins += 1; ws.leaving = true; ws.terminate(); }
      settle(ok ? { ws, track } : null);
    };
    const timer = setTimeout(() => done(false), 30_000);
    const track = (note) => { if (ws.readyState === 1) send(live, 'presence', { type: 'presence', event: 'track', payload: { id: name, role: 'page', build: 'capacity', at: Date.now(), note, fill: 'x'.repeat(400) } }); };
    ws.on('open', () => {
      for (const [topic, presence] of [[`realtime:seq-${show}`, false], [live, true]]) {
        send(topic, 'phx_join', { config: { broadcast: { ack: false, self: false }, presence: { key: name, enabled: presence }, postgres_changes: [], private: true }, access_token: token });
      }
      ws.beat = setInterval(() => ws.readyState === 1 && send('phoenix', 'heartbeat', {}), 25_000);
    });
    ws.on('message', (raw) => {
      if (ws.leaving) return;
      const m = JSON.parse(raw);
      if (m.event === 'phx_reply' && m.topic !== 'phoenix' && m.payload?.status === 'ok' && joined < 2) {
        joined += 1;
        if (joined === 2) { track('here'); done(true); }
      } else if (m.event === 'phx_reply' && m.payload?.status === 'error') {
        stats.refusals.add(JSON.stringify(m.payload.response).slice(0, 160));
        done(false);
      } else if (m.event === 'broadcast') {
        stats.delivered += 1;
        onFrame(m.payload);
      } else if (m.event === 'presence_diff') stats.presence += 1;
      else if (m.event === 'system' && m.payload?.status === 'error') stats.refusals.add(String(m.payload.message).slice(0, 160));
    });
    ws.on('close', () => { clearInterval(ws.beat); if (ws.leaving) return; stats.dropped += 1; done(false); onDrop(); });
    ws.on('error', (e) => { stats.refusals.add(e.message); done(false); });
  });
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (name, fallback) => (argv.includes(`--${name}`) ? Number(argv[argv.indexOf(`--${name}`) + 1]) : fallback);
  const text = (name) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : undefined);
  const plan = { shows: flag('shows', 100), pages: flag('pages', 2), outputs: flag('outputs', 1), phones: flag('phones', 0), question: argv.includes('--open-question'), takeEvery: flag('take-every', 10) };
  const seconds = flag('seconds', 40);
  const teams = Math.max(plan.shows, flag('teams', plan.shows));
  const url = process.env.VITE_SUPABASE_URL ?? '';
  const key = process.env.VITE_SUPABASE_ANON_KEY ?? '';
  if (!isLocalStackUrl(url)) throw new Error('capacity-load writes thousands of rows: VITE_SUPABASE_URL must be a stack on this machine');
  const secret = text('jwt-secret') ?? 'super-secret-jwt-token-with-at-least-32-characters-long'; // the CLI's published local default
  const s = stack(url);
  // Set every time, so a pin left by an interrupted run is not measured as the whole machine.
  const everyCpu = `0-${cpus().length - 1}`;
  const pinned = text('cpus') ?? everyCpu;
  const pin = (to) => { for (const name of [s.db, s.rest]) s.docker('update', '--cpuset-cpus', to, name); };
  pin(pinned);
  s.sql(seedSql({ teams, shows: plan.shows, question: plan.question }));
  await hostedLimits(s);

  // PostgREST and Realtime are asked directly: the CLI's gateway is not the hosted one. Its cost
  // would be read as the product's, and it stops at about 250 sockets.
  const host = s.ipOf(s.rest);
  const realtimeHost = s.ipOf(s.realtime);
  const agent = new http.Agent({ keepAlive: true, maxSockets: 2_000 });
  const times = {}; // answered requests, by kind
  const errors = {};
  let measuring = false;
  let inFlight = 0;
  let peak = 0;
  const call = (kind, { method, path, body }, token = key) => new Promise((settle) => {
    const at = performance.now();
    const counted = measuring;
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    let ended = false;
    const end = (status, data) => {
      if (ended) return;
      ended = true;
      inFlight -= 1;
      if (counted) {
        if (status >= 200 && status < 300) (times[kind] ??= []).push(performance.now() - at);
        else { const why = `${kind} ${status} ${data.slice(0, 120)}`; errors[why] = (errors[why] ?? 0) + 1; }
      }
      settle({ status, data });
    };
    const req = http.request({ agent, host, port: 3000, method, path, timeout: 15_000, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}) } }, (res) => {
      let data = '';
      res.on('data', (d) => { data += d; });
      res.on('close', () => (res.complete ? end(res.statusCode, data) : end(0, 'the answer was cut off')));
      res.on('error', () => {}); // 'close' follows and reports it
    });
    req.on('timeout', () => req.destroy(new Error('no answer in 15 s')));
    req.on('error', (e) => end(0, e.message));
    req.end(body);
  });

  const live = { delivered: 0, presence: 0, failedJoins: 0, dropped: 0, refusals: new Set() };
  let stopped = false;
  const timers = new Set();
  const every = (ms, run) => {
    // Each actor starts at its own moment and never overlaps itself, as a page does.
    const next = (wait) => {
      const t = setTimeout(async () => { timers.delete(t); if (stopped) return; await run(); if (!stopped) next(ms * (0.9 + Math.random() * 0.2)); }, wait);
      timers.add(t);
    };
    next(Math.random() * ms);
  };
  const reads = (list, n, state, token) => list.forEach((r) => every(60_000 / r.perMinute, () => call(r.kind, r.ask(n, state), token)));

  // The sockets first, a few at a time, as shows do not all start in one second.
  const waiting = new Map(); // oid -> { at, left }
  const reach = [];
  let sockets = [];
  const shows = [];
  const joinsFrom = Date.now();
  const members = [];
  for (let n = 1; n <= plan.shows; n += 1) {
    const show = { n, seq: 0, press: 0, on: false, followers: 0, sender: uuidOf('d', n) };
    shows.push(show);
    for (let i = 0; i < plan.pages + plan.outputs; i += 1) members.push({ show, output: i >= plan.pages, i });
  }
  const JOIN_TOGETHER = 20;
  for (let at = 0; at < members.length; at += JOIN_TOGETHER) {
    await Promise.all(members.slice(at, at + JOIN_TOGETHER).map(async (m) => {
      const { show, output, i } = m;
      // The team's other member is the next owner along, so two pages are two people.
      m.token = output ? key : mintToken(secret, ids.owner(i % 2 ? (show.n % teams) + 1 : show.n));
      const state = { session: uuidOf('e', show.n * 10 + i), get seq() { return show.seq; } };
      const joined = await follow({
        host: realtimeHost, key, token: m.token, show: ids.show(show.n), name: `${show.n}-${i}`, stats: live,
        onDrop: () => { if (m.joined) show.followers -= 1; },
        onFrame: (frame) => {
          for (const row of frame.payload?.rows ?? []) {
            show.seq = Math.max(show.seq, row.seq);
            const press = waiting.get(row.msg.oid);
            if (press && press.left > 0) {
              press.left -= 1;
              reach.push(performance.now() - press.at);
              if (press.left === 0) waiting.delete(row.msg.oid);
              // An output tells the server what it now shows, once per graphic it touched.
              if (output) {
                void call('control_output_report_seq', rpc('control_output_report_seq', { p_output_slug: slugs(show.n).output, p_graphic: row.graphic, p_data: { f0: 'Alexandra Riva' }, p_state: { groups: { main: 'enter' } }, p_seq: row.seq, p_event: null, p_epoch: frame.payload.epoch ?? null }));
                setTimeout(() => m.joined?.track(String(row.seq)), 2_000);
              }
            }
          }
        },
      });
      m.joined = joined;
      if (joined) sockets.push(joined.ws);
      reads(output ? OUTPUT_READS : pageReads(plan.phones > 0 || plan.question), show.n, state, m.token);
      if (joined) show.followers += 1;
    }));
  }
  const joinSeconds = (Date.now() - joinsFrom) / 1000;
  for (const show of shows) for (let p = 0; p < plan.phones; p += 1) {
    reads(phoneReads(plan.question), show.n, { device: `capacityphone${String(show.n).padStart(5, '0')}${String(p).padStart(5, '0')}` });
  }
  if (plan.takeEvery > 0) for (const show of shows) every(plan.takeEvery * 1000, async () => {
    show.on = !show.on;
    show.press += 1;
    const oid = `${show.n}-${show.press}-${Date.now()}`;
    const graphic = `Lower third ${(((show.press - 1) >> 1) % 3) + 1}`;
    const msgs = show.on
      ? [{ t: 'update', data: { f0: 'Alexandra Riva', f1: 'Chief Correspondent' } }, { t: 'play', oid }, { t: 'cue', cue: 'cue' }]
      : [{ t: 'stop', oid }, { t: 'cue', cue: null }];
    if (measuring) waiting.set(oid, { at: performance.now(), left: show.followers });
    await call('take', rpc('control_send_seq', { p_slug: slugs(show.n).control, p_items: msgs.map((msg) => ({ graphic, msg })), p_sender: { id: show.sender, press: show.press, epoch: null, base: {} } }));
  });

  await sleep(5_000);
  s.sql('select extensions.pg_stat_statements_reset()');
  const containers = { database: s.idOf(s.db), postgrest: s.idOf(s.rest), realtime: s.idOf(s.realtime) };
  const cpu = () => Object.fromEntries(Object.entries(containers).map(([name, id]) => [name, cpuSeconds(id)]));
  const before = cpu();
  const loaderBefore = process.cpuUsage();
  Object.assign(live, { delivered: 0, presence: 0 });
  measuring = true;
  const from = performance.now();
  await sleep(seconds * 1000);
  measuring = false;
  const took = (performance.now() - from) / 1000;
  const after = cpu();
  const loader = process.cpuUsage(loaderBefore);
  const { delivered, presence } = live;
  const statements = s.sql(`select json_agg(x) from (select coalesce(substring(query from '"public"\\."([a-z_0-9]+)"\\('), substring(query from 'FROM "public"\\."([a-z_]+)"'), left(query, 40)) fn,
      sum(calls) calls, round((sum(total_exec_time) / sum(calls))::numeric, 2) mean_ms, round(sum(total_exec_time)::numeric) total_ms
    from extensions.pg_stat_statements group by 1 order by 4 desc limit 25) x`);
  const backends = s.sql("select count(*) from pg_stat_activity where backend_type = 'client backend'");
  sockets = sockets.filter((ws) => ws.readyState === 1);
  // No new work, then as long as a request may take: a late frame is late, and only one that is still
  // out after that is missing.
  stopped = true;
  timers.forEach(clearTimeout);
  for (let i = 0; i < 40 && (inFlight || waiting.size); i += 1) await sleep(500);
  sockets.forEach((ws) => { ws.leaving = true; ws.terminate(); });
  agent.destroy();
  pin(everyCpu);

  const all = Object.values(times).flat();
  const failed = Object.values(errors).reduce((sum, n) => sum + n, 0);
  const wanted = demand(plan);
  const cores = Object.fromEntries(Object.keys(containers).map((k) => [k, Math.round(((after[k] - before[k]) / took) * 100) / 100]));
  console.log(JSON.stringify({
    plan: { ...plan, seconds, teams, cpus: pinned },
    wanted: { connections: wanted.connections, requestsPerSecond: Math.round(wanted.requestsPerSecond) },
    carried: { connections: sockets.length, requestsPerSecond: Math.round(all.length / took), failedPerSecond: Math.round(failed / took), framesPerSecond: Math.round(delivered / took), presencePerSecond: Math.round(presence / took) },
    joinSeconds,
    answerMs: spread(all),
    byKind: Object.fromEntries(Object.entries(times).map(([k, ms]) => [k, spread(ms)])),
    pressToFollowerMs: spread(reach),
    framesMissing: [...waiting.values()].reduce((sum, p) => sum + p.left, 0),
    coresUsed: { ...cores, loader: Math.round(((loader.user + loader.system) / 1e6 / took) * 100) / 100 },
    databaseMsPerRequest: Math.round(((cores.database + cores.postgrest) / ((all.length + failed) / took)) * 100_000) / 100,
    connectionsToDatabase: Number(backends),
    mostInFlight: peak,
    sockets: { failedJoins: live.failedJoins, dropped: live.dropped, refusals: [...live.refusals].slice(0, 5) },
    errors: Object.fromEntries(Object.entries(errors).sort((a, b) => b[1] - a[1]).slice(0, 8)),
    statements: JSON.parse(statements || '[]'),
  }, null, 1));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
  process.exit(0);
}
