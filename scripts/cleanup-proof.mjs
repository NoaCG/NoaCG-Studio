// THE DEPENDENCY PROOF: may a cleanup migration remove what it removes? (#756;
// docs/work-specs/live-safe-migrations/spec.md L5 and AC-7.)
//
// A page stays open for days, so a function nobody's code calls any more may still be called by a
// renderer that loaded last week. scripts/db-push.mjs asks here before it applies a
// `-- live-path cleanup: ...; unused since <commit>` file. Four checks, and each one alone holds it:
//
//   build, now         no shipped source names what it removes, and no database function that stays
//                      calls it.
//   build, history     the commit is on main, and neither it nor any commit built on it since names
//                      what the file removes.
//   runtime, registry  every client seen in the last PROOF_DAYS runs that commit or a later one from
//                      main, and so does the build the site serves now. A released program (NoaCG
//                      Bridge, the Companion module) is judged by its own source at its release tag.
//                      An unknown build could call anything, so it holds. The commit has been on main
//                      that long too, for the pages that report nothing (the audience's, an editor).
//   registry health    every production that was sent commands in that time has the reports to match,
//                      and every build stamped on those commands is cleared too. A record that went
//                      silent is not evidence that nobody is there.
//
// Whatever cannot be read holds. A false positive only costs dead weight; a false negative costs a
// show, so nothing here guesses in a cleanup's favour.
//
// Node builtins and scripts/live-surface.mjs only: the 30-minute retry runs it with no install.
import { spawnSync } from 'node:child_process';

import { ROOT, checkoutTree, clientReach, gitTree, readBlobs, scanSource } from './live-surface.mjs';

/** How long a client counts as running after it was last seen: a closed lid, an offline night. */
export const PROOF_DAYS = 14;
/** A page reports every five minutes, so its commands may run this far ahead of its last report. */
export const REPORT_SLACK_S = 30 * 60;
export const CHECKS = { now: 'build, now', history: 'build, history', registry: 'runtime, registry', health: 'registry health' };

/** What NoaCG ships that can call the database: the site, its /api routes, the Companion module, and
 *  the command line tool with NoaCG Bridge in it. */
export const SHIPPED_SOURCE = ['src', 'api', 'companion-module/src', 'cli/src'];
/** The released programs, by the role control_running_clients gives them. */
const PROGRAMS = {
  bridge: { tag: 'bridge-v', dir: 'cli/src', label: 'NoaCG Bridge' },
  panel: { tag: 'companion-v', dir: 'companion-module/src', label: 'the Companion module' },
};
const PAGE_ROLES = ['production', 'multiview', 'page'];
const CODE = /\.(?:m?[jt]sx?)$/;
const TEST = /\.(?:test|spec)\.\w+$/;
const ships = (file) => CODE.test(file) && !TEST.test(file);

// ── What a cleanup takes, and who names it ───────────────────────────────────────────────────────
//
// `takes` is a list of `{ kind: 'function' | 'table' | 'column' | 'topic' | 'path', name, table?, gone }`
// (liveKindNeeds in db-push.mjs), or null when the file does something no name can be read from.
// `gone` is false where the thing stays and only loses something (a privilege, a policy, an overload).

export const describeTaken = (t) => (t.kind === 'column' ? `${t.table}.${t.name}` : t.kind === 'topic' ? `${t.name}*` : t.name);

/** What graphics exported from 2026-07-21 to 2026-08-05 call from a playout machine
 *  (docs/CLOUD_PLAYOUT.md). They report nothing and no wait covers a file, so these always hold. */
const EXPORTED = ['control_show_by_slug', 'control_tail', 'control_report'];

/** Whether `text` asks for the site path `path`, and not for a longer one that starts the same. */
const namesPath = (text, path) => text.split(path).slice(1).some((after) => !/^[\w.-]/.test(after));

/** Whether a string literal may name `t`: in full, as a template that can spell it (`${x}_v2`, or the
 *  end of a path), or as the start of a name put together (`'control_' + x`). */
function literalNames(s, t) {
  if (t.kind === 'topic') return s.value === t.name;
  // A template counts when it can spell the path (`/api/data/${verb}`), not when it is all holes.
  if (t.kind === 'path') return namesPath(s.value, t.name) || (/\w/.test(s.value) && Boolean(s.pattern) && new RegExp(`^${s.pattern}$`).test(t.name));
  if (new RegExp(`(?<![\\w$])${t.name}(?![\\w$])`).test(s.value)) return true;
  if (!s.pattern) return /^[a-z][a-z0-9_]*_$/.test(s.value) && t.name.startsWith(s.value);
  const [value, pattern] = [s.value, s.pattern].map((x) => x.split('/').pop());
  return /^[a-z0-9_]{3,}$/.test(value) && /_/.test(value) && /[a-z]/.test(value) && new RegExp(`^${pattern}$`).test(t.name);
}

/** Which of `takes` one file names: in a string literal, and with `words` as any identifier too. */
function namedInText(text, takes, { words = false } = {}) {
  // Cheap first: a template's own text can be any part of a name, so only a file with neither the
  // name, a template nor the start of a name can be skipped unread.
  if (!/`|_['"]/.test(text) && !takes.some((t) => text.includes(t.name))) return [];
  const { strings, masked } = scanSource(text);
  const idents = words ? new Set(masked.match(/[A-Za-z_$][\w$]*/g)) : new Set();
  return takes.filter((t) => idents.has(t.name) || strings.some((s) => literalNames(s, t)));
}

/**
 * Which of `takes` the source in `tree` names, as `{ item, where }`. Pure.
 *
 * A function, table or topic is looked for in every string literal of every shipped file, live page
 * or not: what goes away is gone for the editor and the /api routes too. A column's name is often
 * an ordinary word (`title`), so here it counts only in the code the live pages reach.
 */
export function namedIn(tree, takes, dirs = SHIPPED_SOURCE) {
  const found = [];
  const literal = takes.filter((t) => t.kind !== 'column');
  if (literal.length) {
    for (const file of dirs.flatMap((d) => tree.list(d)).filter(ships)) {
      for (const item of namedInText(tree.read(file) ?? '', literal)) found.push({ item, where: file });
    }
  }
  const columns = takes.filter((t) => t.kind === 'column');
  if (columns.length) {
    const { words } = clientReach(tree);
    for (const item of columns) if (words.has(item.name)) found.push({ item, where: 'code the live pages run' });
  }
  return found;
}

/** A released program is small and whole, so every word of its source counts, comments aside. */
function programNames(tree, dir, takes) {
  const named = new Set(tree.list(dir).filter(ships).flatMap((file) => namedInText(tree.read(file) ?? '', takes, { words: true })));
  return takes.filter((t) => named.has(t));
}

/** `bodies` (what it is -> `{ sql, caller, on }`) of the database code that stays: a dropped table or
 *  function it names fails when it runs, and Postgres does not refuse the drop. What only loses
 *  something matters to code that runs with the caller's rights (`caller`: a policy, a function
 *  that is not `security definer`), except a policy `on` that very table; a lost overload to all. */
function namedInDatabase(bodies, takes) {
  const found = [];
  const word = (text, name) => new RegExp(`(?<![\\w$])${name}(?![\\w$])`, 'i').test(text);
  for (const item of takes.filter((t) => t.kind !== 'topic')) {
    for (const [where, { sql, caller, on }] of bodies) {
      if (!item.gone && !item.overload && (!caller || on === item.name)) continue;
      const text = sql.replace(/--[^\n]*/g, ' ');
      if (word(text, item.name) && (item.kind !== 'column' || word(text, item.table))) found.push({ item, where });
    }
  }
  return found;
}

const listFound = (found) => {
  const by = new Map();
  for (const { item, where } of found) by.set(describeTaken(item), [...(by.get(describeTaken(item)) ?? []), where]);
  return [...by].map(([name, wheres]) => `${name} in ${wheres.slice(0, 3).join(', ')}${wheres.length > 3 ? ` and ${wheres.length - 3} more` : ''}`).join('; ');
};

// ── The repository ───────────────────────────────────────────────────────────────────────────────

/** The questions the proof asks of git, so a test can answer them from a fixture. Each throws when
 *  git cannot answer, and the caller holds. */
export function repository(root = ROOT, main = 'origin/main') {
  const git = (args, { input, ok = [0], env } = {}) => {
    const r = spawnSync('git', args, { cwd: root, input, encoding: 'utf8', maxBuffer: 1 << 30, windowsHide: true, env: { ...process.env, ...env } });
    if (r.error || !ok.includes(r.status)) throw new Error(`git ${args[0]} failed: ${(r.error?.message || r.stderr || `exit ${r.status}`).trim().split('\n').pop()}`);
    return r;
  };
  const lines = (r) => r.stdout.split('\n').filter(Boolean);
  let local = null;
  let promisor = null;
  /** The workflows clone without file contents, and git then fetches them one by one: ask for all
   *  of them at once. Only speed depends on it. */
  const fetchBlobs = (oids) => {
    try {
      promisor ??= git(['config', '--get', 'remote.origin.promisor'], { ok: [0, 1] }).stdout.trim() === 'true';
      if (!promisor) return;
      local ??= new Set(lines(git(['cat-file', '--batch-all-objects', '--batch-check=%(objectname)'])));
      const missing = [...new Set(oids)].filter((o) => !/^0+$/.test(o) && !local.has(o));
      if (!missing.length) return;
      git(['-c', 'fetch.negotiationAlgorithm=noop', 'fetch', 'origin', '--quiet', '--no-tags', '--no-write-fetch-head', '--filter=blob:none', '--stdin'], { input: `${missing.join('\n')}\n` });
      for (const o of missing) local.add(o);
    } catch { /* git fetches each one as it is read */ }
  };
  /** Asked once each: many clients run the same few builds, and a proof is over in seconds. */
  const once = (ask) => {
    const known = new Map();
    return (...args) => { const key = args.join(' '); if (!known.has(key)) known.set(key, ask(...args)); return known.get(key); };
  };
  const commit = once((rev) => {
    const r = git(['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], { ok: [0, 1, 128] });
    return r.status === 0 ? r.stdout.trim() : null;
  });
  return {
    /** The full id a short one, a tag or a ref names, or null when it names none or several. */
    commit,
    main: () => {
      const tip = commit(main);
      if (!tip) throw new Error(`${main} is not here to compare with`);
      return tip;
    },
    migrationsOnMain: () => lines(git(['ls-tree', '--name-only', main, 'supabase/migrations/'])).map((f) => f.split('/').pop()),
    isAncestor: once((a, b) => git(['merge-base', '--is-ancestor', a, b], { ok: [0, 1] }).status === 0),
    /** `ids` by commit date, the newest first. */
    newestFirst: (ids) => (ids.length ? lines(git(['rev-list', '--no-walk=sorted', '--stdin'], { input: `${ids.join('\n')}\n` })) : []),
    checkout: () => checkoutTree(root),
    /** The tree at `rev`, under `dirs`. */
    tree: (rev, dirs = SHIPPED_SOURCE) => {
      fetchBlobs(lines(git(['ls-tree', '-r', rev, '--', ...dirs])).map((l) => l.split(/\s+/)[2]));
      return gitTree(rev, root, dirs);
    },
    /**
     * Every version of every shipped file in `since` and in each commit of main built on it, the
     * ones inside merged branches included: `{ at, file, text }`, oldest first, each text once. A
     * merge is compared with every parent, so a file no listing shows is the parent's own.
     */
    versionsSince: (since) => {
      const versions = lines(git(['ls-tree', '-r', since, '--', ...SHIPPED_SOURCE])).map((l) => ({ at: since, oid: l.split(/\s+/)[2], file: l.slice(l.indexOf('\t') + 1) }));
      let at = since;
      for (const l of lines(git(['log', '-m', '--reverse', '--raw', '--no-abbrev', '--no-renames', '--ancestry-path', '--format=%H', `${since}..${main}`, '--', ...SHIPPED_SOURCE]))) {
        if (!l.startsWith(':')) { at = l; continue; }
        const [, , , oid, status] = l.split(/\s+/);
        if (status !== 'D') versions.push({ at, oid, file: l.slice(l.indexOf('\t') + 1) });
      }
      const seen = new Set();
      const shipped = versions.filter(({ oid, file }) => ships(file) && !seen.has(oid) && seen.add(oid));
      fetchBlobs(shipped.map((v) => v.oid));
      const texts = readBlobs(shipped.map((v) => v.oid), root);
      return shipped.map(({ at: commitId, oid, file }) => ({ at: commitId, file, text: texts.get(oid) }));
    },
    /** When `since` reached main (seconds): its own time when it is on main's own line, else that of
     *  the merge that brought it. Throws when neither can be told. */
    landedAt: (since) => {
      // Asked apart: with --first-parent, git does not follow the branch from its merge back to `since`.
      const built = new Set(lines(git(['rev-list', '--ancestry-path', `${since}..${main}`])));
      const [first, time] = lines(git(['log', '--first-parent', '--format=%H %ct', `${since}..${main}`])).map((l) => l.split(' ')).findLast(([id]) => built.has(id)) ?? [];
      if (first && commit(`${first}^1`) !== since) return Number(time);
      if (!first && commit(main) !== since) throw new Error(`when ${since.slice(0, 9)} reached main cannot be told`);
      return Number(git(['log', '-1', '--format=%ct', since]).stdout);
    },
  };
}

/** The commit production serves, from the live site's version.json. */
export async function productionCommit(url = 'https://noacg.studio/version.json') {
  const response = await fetch(url, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const { commit } = await response.json();
  if (!/^[0-9a-f]{7,40}$/i.test(commit ?? '')) throw new Error(`${url} names no commit`);
  return commit;
}

// ── The database ─────────────────────────────────────────────────────────────────────────────────

/** Everything the two runtime checks read, in one round trip. `sends` leaves out a renderer's own
 *  report and a data feed's rows, as the quiet window does. */
export const RUNNING_SQL = `
select jsonb_build_object(
  'now', extract(epoch from now()),
  'oldest', (select extract(epoch from min(c.first_seen_at)) from public.control_clients c),
  'clients', (select coalesce(jsonb_agg(jsonb_build_object('show', r.show_id, 'role', r.role, 'client', left(r.client_id, 8), 'build', r.build,
                                                           'seen', extract(epoch from r.last_seen_at))), '[]'::jsonb)
                from public.control_running_clients(interval '${PROOF_DAYS} days') r),
  'sends', (select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from (
              select e.show_id as show, e.msg ? 'snd' as stamped,
                     case when e.msg->'snd'->>'b' ~ '^[0-9a-f]{7,40}$' then e.msg->'snd'->>'b' else 'unknown' end as build, extract(epoch from max(e.created_at)) as at
                from public.control_events e
               where e.created_at > now() - interval '${PROOF_DAYS} days'
                 and not (e.msg ? 'src') and coalesce(e.msg->>'t', '') <> 'live'
               group by 1, 2, 3) s)
) as running`;

/** RUNNING_SQL's answer through `read`, or `{ error }`. */
export async function readRunning(read) {
  try {
    const running = (await read(RUNNING_SQL))?.[0]?.running;
    if (typeof running?.now !== 'number' || !Array.isArray(running.clients) || !Array.isArray(running.sends)) throw new Error('unexpected answer shape');
    return running;
  } catch (error) {
    return { error: error?.message || String(error) };
  }
}

const day = (epoch) => new Date(epoch * 1000).toISOString().slice(0, 16).replace('T', ' ');

// ── The proof ────────────────────────────────────────────────────────────────────────────────────

/** A judge of builds: null when a web build is `since` or a later commit of main, else why not. */
function buildJudge(repo, since) {
  const seen = new Map();
  return (build) => {
    if (!seen.has(build)) {
      const id = /^[0-9a-f]{7,40}$/.test(build ?? '') ? repo.commit(build) : null;
      seen.set(build, !id ? `of ${build && build !== 'unknown' ? `unrecognised build ${build}` : 'unknown build'}`
        : !repo.isAncestor(since, id) ? `on build ${build}, from before ${since.slice(0, 9)}`
          : !repo.isAncestor(id, repo.main()) ? `on build ${build}, which is not on main` : null);
    }
    return seen.get(build);
  };
}

/** The same for a released program's version. */
function programJudge(repo, takes) {
  const seen = new Map();
  return (role, version) => {
    const { tag, dir, label } = PROGRAMS[role];
    const key = `${tag}${version}`;
    if (!seen.has(key)) {
      const id = /^[\w.+-]+$/.test(version ?? '') && version !== 'unknown' ? repo.commit(`refs/tags/${key}`) : null;
      const named = id ? programNames(repo.tree(id, [dir]), dir, takes) : [];
      seen.set(key, !id ? `of unknown version${version && version !== 'unknown' ? ` ${version}` : ''}`
        : named.length ? `${version}, and ${label} ${version} names ${named.map(describeTaken).join(', ')}` : null);
    }
    return seen.get(key);
  };
}

/** Why `since` has not been on main for the whole window, or null. */
function tooYoung(repo, since, now) {
  const landed = repo.landedAt(since);
  const clear = landed + PROOF_DAYS * 86_400;
  return clear > now ? `${since.slice(0, 9)} reached main on ${day(landed)} UTC, and a page opened before that may still be open: wait until ${day(clear)} UTC` : null;
}

function registryProblems({ running, repo, since, takes, serving }) {
  const web = buildJudge(repo, since);
  const program = programJudge(repo, takes);
  const problems = [];
  const holding = new Map(); // one line per production, role and reason, with when it was last seen
  for (const c of running.clients) {
    const why = PROGRAMS[c.role] ? program(c.role, c.build) : web(c.build);
    if (!why) continue;
    const key = `${c.role} ${why} on production ${c.show}`;
    if (!(holding.get(key)?.seen >= c.seen)) holding.set(key, { seen: c.seen, client: c.client });
  }
  const latest = [...holding].sort((a, b) => b[1].seen - a[1].seen);
  if (latest.length) {
    const shown = latest.slice(0, 5).map(([key, { seen, client }]) => `${key} (${client}, last seen ${day(seen)} UTC)`);
    problems.push(`${latest.length} still running: ${shown.join('; ')}${latest.length > 5 ? `; and ${latest.length - 5} more` : ''}. ` +
      `Clear on ${day(latest[0][1].seen + PROOF_DAYS * 86_400)} UTC at the earliest, if none of them comes back`);
  }
  // Not every page is on record: the audience's page and an open editor report nothing.
  const landed = tooYoung(repo, since, running.now);
  if (landed) problems.push(landed);
  // What the site serves is what the next page to open runs, whoever is running now.
  const served = serving.error ? `could not be read (${serving.error})` : web(serving.commit) && `is ${web(serving.commit)}`;
  if (served) problems.push(`what the site serves now ${served}`);
  return problems;
}

function healthProblems({ running, repo, since }) {
  const problems = [];
  const last = (rows, at) => rows.reduce((m, r) => Math.max(m, at(r)), -Infinity);
  // A record younger than the window says nothing about the days before it, unless nothing happened.
  if (running.oldest === null || running.oldest === undefined ? running.clients.length || running.sends.length : running.oldest > running.now - PROOF_DAYS * 86_400) {
    problems.push(`the record of running pages ${running.oldest ? `starts at ${day(running.oldest)} UTC` : 'is empty'}, so it does not cover the last ${PROOF_DAYS} days`);
  }
  const silent = [];
  for (const show of new Set(running.sends.map((s) => s.show))) {
    const sends = running.sends.filter((s) => s.show === show);
    const clients = running.clients.filter((c) => c.show === show);
    // A stamped command came from an operator page, so an output's reports do not answer for it.
    const paged = last(sends.filter((s) => s.stamped), (s) => s.at);
    const pages = last(clients.filter((c) => PAGE_ROLES.includes(c.role)), (c) => c.seen);
    const any = last(sends, (s) => s.at);
    const anyone = last(clients, (c) => c.seen);
    if (paged > pages + REPORT_SLACK_S) silent.push(`${show} (a page sent a command at ${day(paged)} UTC, ${pages > 0 ? `its pages last reported at ${day(pages)}` : 'no page of it ever reported'})`);
    else if (any > anyone + REPORT_SLACK_S) silent.push(`${show} (a command at ${day(any)} UTC, ${anyone > 0 ? `nothing reported after ${day(anyone)}` : 'nothing of it on record'})`);
  }
  if (silent.length) problems.push(`the record is not whole for ${silent.length} production(s): ${silent.slice(0, 5).join('; ')}${silent.length > 5 ? `; and ${silent.length - 5} more` : ''}`);
  const web = buildJudge(repo, since);
  const senders = new Map();
  for (const s of running.sends.filter((x) => x.stamped)) {
    const why = web(s.build);
    if (why && !(senders.get(why)?.at >= s.at)) senders.set(why, s);
  }
  if (senders.size) problems.push(`commands were sent by a page ${[...senders].slice(0, 5).map(([why, s]) => `${why} (production ${s.show}, ${day(s.at)} UTC)`).join('; ')}${senders.size > 5 ? `; and ${senders.size - 5} more` : ''}`);
  return problems;
}

/** Check 1, and the part of a cleanup nobody could prove anything about. */
function nowProblems({ repo, takes, bodies }) {
  const exported = takes.filter((t) => t.kind === 'function' && EXPORTED.includes(t.name)).map((item) => ({ item, where: 'graphics exported in summer 2026' }));
  const found = [...namedIn(repo.checkout(), takes), ...namedInDatabase(bodies, takes), ...exported];
  return found.length ? [`still named: ${listFound(found)}`] : [];
}

/** Check 2. `since` is the full id, already known to be on main. */
function historyProblems({ repo, takes, since }) {
  if (!takes.length) return [];
  // A column counts in any shipped file here: which code a page reached in each old build is not
  // worked out, and holding too much is the safe side.
  let first = null;
  const found = [];
  for (const { at, file, text } of repo.versionsSince(since)) {
    if (first && at !== first) break;
    const columns = takes.filter((t) => t.kind === 'column');
    const named = [...namedInText(text, takes.filter((t) => t.kind !== 'column')), ...(columns.length ? namedInText(text, columns, { words: true }) : [])];
    if (named.length) first = at;
    found.push(...named.map((item) => ({ item, where: file })));
  }
  return first ? [`${first.slice(0, 9)} on main names ${listFound(found)}, so ${since.slice(0, 9)} is not from after the last use`] : [];
}

const UNREADABLE = 'what the file removes cannot be read from it (a cascade, dynamic SQL, or a form the kind check does not know), so nothing can be proven about it';

const attempt = (check, run) => {
  try {
    return run().map((why) => ({ check, why }));
  } catch (error) {
    return [{ check, why: `could not be read: ${error?.message || error}` }];
  }
};

/**
 * The two build checks: `[{ check, why }]`, empty when both pass. `cleanup` is
 * `{ since, takes, bodies }`.
 */
export function sourceProblems(cleanup, repo, { history = true } = {}) {
  const { takes, bodies = new Map() } = cleanup;
  if (!takes) return [{ check: CHECKS.now, why: UNREADABLE }];
  return [
    ...attempt(CHECKS.now, () => nowProblems({ repo, takes, bodies })),
    ...attempt(CHECKS.history, () => {
      const since = cleanup.since ? repo.commit(cleanup.since) : null;
      if (!since || !repo.isAncestor(since, repo.main())) return [`the commit it names (${cleanup.since ?? 'none'}) is not on main`];
      return history ? historyProblems({ repo, takes, since }) : [];
    }),
  ];
}

/**
 * What the build refuses in a cleanup that is not on main yet: both build checks, and a commit too
 * young for any page to have aged out, so that a landed cleanup does not hold what touches it for
 * two weeks. A column's history waits for the proof: its name may be an ordinary word elsewhere.
 */
export function newCleanupProblems(cleanup, repo, now = Date.now() / 1000) {
  const problems = sourceProblems(cleanup, repo, { history: false });
  if (!cleanup.takes || problems.some((p) => p.check === CHECKS.history)) return problems;
  const since = repo.commit(cleanup.since);
  return [
    ...problems,
    ...attempt(CHECKS.history, () => historyProblems({ repo, takes: cleanup.takes.filter((t) => t.kind !== 'column'), since })),
    ...attempt(CHECKS.registry, () => [tooYoung(repo, since, now)].filter(Boolean)),
  ];
}

/**
 * Whether nothing depends on what `cleanup` removes: `[{ check, why }]`, empty when it may apply.
 * `running` is readRunning's answer, `serving` `{ commit }` or `{ error }`. The walk through main's
 * history waits until the other three pass, since a cleanup waits days for them.
 */
export function cleanupProof(cleanup, { repo, running, serving }) {
  const early = sourceProblems(cleanup, repo, { history: false });
  const since = early.some((p) => p.check === CHECKS.history) ? null : repo.commit(cleanup.since);
  if (!cleanup.takes || !since) return early;
  const read = (check, problems) => attempt(check, () => {
    if (running.error) throw new Error(running.error);
    return problems({ running, repo, since, takes: cleanup.takes, serving });
  });
  const problems = [...early, ...read(CHECKS.registry, registryProblems), ...read(CHECKS.health, healthProblems)];
  return problems.length ? problems : attempt(CHECKS.history, () => historyProblems({ repo, takes: cleanup.takes, since }));
}

/**
 * The same question for a site path or `/api` route (L11), which goes the moment its pull request
 * lands, so CI asks it before that. CI holds no key to the database: `row` is the public
 * `running_versions` row (0199) or `{ error }`, a list of versions with no production behind them.
 */
export function pathProof({ path, since: named }, { repo, row, serving, now = Date.now() / 1000 }) {
  const takes = [{ kind: 'path', name: path, gone: true }];
  const problems = newCleanupProblems({ since: named, takes }, repo, now);
  const since = problems.some((p) => p.check === CHECKS.history) ? null : repo.commit(named);
  if (!since) return problems;
  return [
    ...problems,
    ...attempt(CHECKS.registry, () => {
      if (row.error) throw new Error(row.error);
      const web = buildJudge(repo, since);
      const program = programJudge(repo, takes);
      const served = serving.error ? `what the site serves now could not be read (${serving.error})` : web(serving.commit) && `the site serves a page ${web(serving.commit)}`;
      const open = [...row.builds.map(web), ...row.bridges.map((v) => program('bridge', v)), ...row.panels.map((v) => program('panel', v))].filter(Boolean);
      return [...(open.length ? [`${open.length} version(s) still running: ${open.slice(0, 5).join('; ')}${open.length > 5 ? `; and ${open.length - 5} more` : ''}`] : []), ...(served ? [served] : [])];
    }),
    ...attempt(CHECKS.health, () => {
      if (row.error) throw new Error(row.error);
      const stale = staleRow(row, now);
      return [
        ...(row.complete === true ? [] : ['the record of running pages is not whole']),
        ...(stale ? [stale] : []),
      ];
    }),
  ];
}

/** The row is written once a day; two hours of slack for a late job. */
const ROW_MAX_AGE_S = 26 * 3600;

/** Why the public row is too old to prove anything (0199 rewrites it daily), or null. `now` in seconds. */
export function staleRow(row, now) {
  return now - Date.parse(row.as_of) / 1000 <= ROW_MAX_AGE_S ? null : `the list of running versions was written ${row.as_of}, more than ${ROW_MAX_AGE_S / 3600} hours ago`;
}

/** The public row, read as anyone may: the site's /panel.json names the backend and its public key. */
export async function readRunningVersions(site = 'https://noacg.studio') {
  try {
    const get = async (url, headers = {}) => {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(`${new URL(url).pathname} answered ${response.status}`);
      return response.json();
    };
    const { supabaseUrl, supabaseKey } = await get(`${site}/panel.json`);
    const [row] = await get(`${supabaseUrl}/rest/v1/running_versions?select=as_of,builds,bridges,panels,complete`, { apikey: supabaseKey });
    if (![row?.builds, row?.bridges, row?.panels].every(Array.isArray) || Number.isNaN(Date.parse(row.as_of))) throw new Error('unexpected answer shape');
    return row;
  } catch (error) {
    return { error: error?.message || String(error) };
  }
}

/** After a cleanup, an older deployment could call what is gone: the oldest commits production may
 *  be rolled back to (L14), as full ids. One unless two cleanups name commits on separate branches. */
export function rollbackFloor(sinces, repo) {
  const ids = [...new Set(sinces.map((s) => repo.commit(s) ?? s))];
  return ids.filter((a) => !ids.some((b) => b !== a && repo.isAncestor(a, b)));
}
