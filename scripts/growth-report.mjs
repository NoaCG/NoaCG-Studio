#!/usr/bin/env node
// gate: workflow weekly-audit.yml
// guards: scripts/growth-controls.mjs, scripts/growth-ceilings.json, scripts/e2e-durations.json
// THE WEEKLY GROWTH REPORT - D7's measurement, attribution and ownership half
// (docs/work-specs/cicd-improvement/spec.md D7 and AC-9; the rules are in growth-controls.mjs).
//
//   node scripts/growth-report.mjs collect [--days 7] [--budget 550] [--previous prev.json]
//        [--clocks clocks.json] [--ledger <wave file>] [--out report.json] [--summary file] [--now ISO]
//        [--issue]                                            # keep the weekly rolling issue
//   node scripts/growth-report.mjs ages [--ledger <wave file>] [--issue]   # items past their age ceiling
//   node scripts/growth-report.mjs fetch --out report.json     # the newest complete report (the capacity line's)
//   node scripts/growth-report.mjs fetch --newest --out f.json # the newest report, whatever its state
//   node scripts/growth-report.mjs health [--issue]           # say when to re-run a partial report, or alarm the owner
//   node scripts/growth-report.mjs health --week [--rerun-attempt n]  # which week a run measures (weekly-audit)
//
// `collect` reads this repository's Actions runs for the window (ending six hours ago, so runs
// have finished) and prices every job's runner-minutes into its tier: offline, backend,
// graphics, fixed overhead. Every completed run is counted; failed, cancelled and re-run attempts
// count, because they held runners. It reads at most `--budget` API calls: run lists in full,
// then the jobs of an evenly spread sample of each (workflow, event) stratum, scaled to the
// stratum's exact run count. A stratum it could not sample, or a read that failed, makes that
// tier's evidence partial, never zero. Sampled post-landing runs form the series an indirect
// slowdown is found and attributed in. Open pull requests' clocks give the per-item age alarms;
// an even spread of the window's merged pull requests gives the pooled ready and queue samples,
// carried forward report to report for the 28-day window; `--clocks` adds receipts-based samples
// and phase ledgers (the plan-run ledger and worker receipts are not in the repository).
// Breaches carry over from `--previous`, and only complete evidence clears one.
//
// The report is a step summary and a JSON artifact (`growth-report`); the capacity line in
// ci.yml fetches the newest complete one, so its stops and its measurement reach every pull request.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  TIERS, ageAlarms, applySlowdown, planBreaches, assessTiers, carryBreaches, costBreaches, detectSlowdown, envelopeBreach, exceptionStatus,
  expiringSoon, inRepeatedHour, phaseClock, phasesFromLedger, pooledTiming, prClock, queueClock, reportCadence, sustained, tableFreshness, tierOfJob, weeklyMarkdown,
} from './growth-controls.mjs';
import { knownCoversOnDisk } from './e2e-capacity.mjs';
import { CONFIGURED_HEADERS, SPEC_HEADERS } from './e2e-lists.mjs';
import { quarantineIncidents, readStore, STORE_PATH as QUARANTINE_STORE } from './e2e-quarantine.mjs';
import { measured } from './measured.mjs';
import { alarmOwner, findAlarmIssue, routeOrWarn } from './alarm-owner.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = process.env.GH_REPO || process.env.GITHUB_REPOSITORY || 'NoaCG/NoaCG-Studio';
const DAY = 86_400_000;

// The transient-error retry moved to gh-retry.mjs so e2e-durations.mjs can share it without an
// import cycle; re-exported here for this file's callers and tests.
export { RETRY, sleepSync, transient, withRetries } from './gh-retry.mjs';
import { sleepSync, withRetries } from './gh-retry.mjs';

/** A bounded reader over `gh api`: it counts calls (retries included) and refuses past its budget. */
export function makeReader(budget, run = (args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 << 20, windowsHide: true }), { sleep = sleepSync } = {}) {
  const reader = { calls: 0, failures: 0, retries: 0, exhausted: false, held: 0, reserved: 0 };
  // A retry is a call against the budget too: the budget protects the token's hourly limit.
  const retried = withRetries(run, { sleep, onAttempt: () => { if (reader.calls >= budget) { reader.exhausted = true; return false; } reader.calls += 1; reader.retries += 1; return true; } });
  reader.get = (route) => {
    if (reader.calls >= budget) { reader.exhausted = true; return null; }
    // Calls kept for a later kind of read (`reserved`): this one goes unmade, and its caller says so.
    if (reader.calls >= budget - reader.reserved) { reader.held += 1; return null; }
    reader.calls += 1;
    try { return JSON.parse(retried(['api', '-X', 'GET', route])); } catch { reader.failures += 1; return null; }
  };
  return reader;
}

const minutes = (j) => (j.started_at && j.completed_at ? Math.max(0, (Date.parse(j.completed_at) - Date.parse(j.started_at)) / 60_000) : 0);
// A re-run attempt lists the jobs it did not re-run again, with the earlier attempt's times: those
// copies never ran, so a job counts once per name and start and end within its run.
const ranJobs = (jobs) => [...new Map(jobs.map((j) => [`${j.name}\n${j.started_at}\n${j.completed_at}`, j])).values()];

/** Evenly spread `k` of `n` indices, always including the first and the last. */
export function spread(n, k) {
  if (k >= n) return [...Array(n).keys()];
  if (k <= 1) return [n - 1];
  return [...new Set([...Array(k).keys()].map((i) => Math.round((i * (n - 1)) / (k - 1))))];
}

/**
 * Price sampled runs into tiers and scale each stratum to its run count. Pure.
 * `runs` are `{ id, workflow, event, branch, sha, created, conclusion, jobs|null }`, `jobs` null
 * when the run was not sampled (or its read failed: `failed: true`).
 */
export function priceRuns(runs, { days }) {
  const strata = {};
  for (const r of runs) (strata[`${r.workflow}|${r.event}`] ??= []).push(r);
  const totals = Object.fromEntries(TIERS.map((t) => [t, { landing: 0, scheduled: 0, partial: [] }]));
  const jobs = {};
  for (const [key, list] of Object.entries(strata)) {
    const sampled = list.filter((r) => r.jobs);
    const event = key.split('|')[1];
    const bucket = event === 'schedule' ? 'scheduled' : 'landing';
    const missing = list.filter((r) => r.failed).length;
    const unfinished = list.filter((r) => r.status && r.status !== 'completed').length;
    if (sampled.length === 0) { for (const t of TIERS) totals[t].partial.push(`${key}: ${list.length} run(s) not sampled`); continue; }
    if (missing) for (const t of TIERS) totals[t].partial.push(`${key}: ${missing} read(s) failed`);
    const unread = list.filter((r) => r.unread).length;
    if (unread) for (const t of TIERS) totals[t].partial.push(`${key}: ${unread} planned read(s) not made, the call budget ran out`);
    const cutShort = list.filter((r) => r.cutShort).length;
    if (cutShort) for (const t of TIERS) totals[t].partial.push(`${key}: ${cutShort} run(s) with more jobs than were read`);
    if (unfinished) for (const t of TIERS) totals[t].partial.push(`${key}: ${unfinished} run(s) still unfinished`);
    const perRun = Object.fromEntries(TIERS.map((t) => [t, 0]));
    const perJob = {};
    for (const r of sampled) for (const j of ranJobs(r.jobs)) { perRun[tierOfJob(r.workflow, j.name)] += minutes(j); perJob[`${r.workflow}/${j.name}`] = (perJob[`${r.workflow}/${j.name}`] ?? 0) + minutes(j); }
    for (const t of TIERS) totals[t][bucket] += (perRun[t] / sampled.length) * list.length;
    for (const [k, v] of Object.entries(perJob)) { jobs[k] ??= { landing: 0, scheduled: 0 }; jobs[k][bucket] += (v / sampled.length) * list.length; }
  }
  const landings = runs.filter((r) => r.workflow === 'ci.yml' && r.event === 'push' && r.branch === 'main').length;
  const tiers = {};
  for (const t of TIERS) {
    const partial = totals[t].partial;
    tiers[t] = {
      perLanding: landings ? totals[t].landing / landings : null,
      perDay: totals[t].scheduled / days,
      evidence: landings && partial.length === 0 ? 'complete' : 'partial',
      // With a stratum unsampled the number is a lower bound, never the cost: it may raise a
      // breach, and it can never clear one (buildReport's `confirmed`).
      ...(partial.length ? { lowerBound: true } : {}),
      ...(partial.length ? { why: partial.slice(0, 4).join('; ') + (partial.length > 4 ? ` and ${partial.length - 4} more` : '') } : {}),
      totalLanding: totals[t].landing,
      totalScheduled: totals[t].scheduled,
    };
  }
  // Per-job cost, so an exception's credit can be capped at what the job it covers costs.
  const perJobCost = Object.fromEntries(Object.entries(jobs).map(([k, v]) => [k, { perLanding: landings ? v.landing / landings : 0, perDay: v.scheduled / days }]));
  return { landings, tiers, jobs: perJobCost };
}

/** Post-landing series per tier, oldest first, from sampled push runs on main. Pure. */
export function seriesOf(runs) {
  const out = Object.fromEntries(TIERS.map((t) => [t, []]));
  const pushes = runs.filter((r) => r.jobs && r.event === 'push' && r.branch === 'main' && (r.workflow === 'ci.yml' || r.workflow === 'configured-suite.yml'))
    .sort((a, b) => a.created.localeCompare(b.created));
  for (const r of pushes) {
    const per = Object.fromEntries(TIERS.map((t) => [t, 0]));
    const names = Object.fromEntries(TIERS.map((t) => [t, new Set()]));
    // `filter=all` returns every attempt's jobs: cost counts each that ran, but a series point is the work
    // of one attempt, or a re-run landing would read as a slowdown.
    const last = Math.max(1, ...r.jobs.map((j) => j.attempt ?? 1));
    for (const j of r.jobs.filter((x) => (x.attempt ?? 1) === last)) { const t = tierOfJob(r.workflow, j.name); per[t] += minutes(j); names[t].add(j.name); }
    // A run with unread jobs reads fast: as a baseline it would fake a slowdown, so it is never complete.
    const complete = r.conclusion === 'success' && !r.cutShort && r.jobs.every((j) => j.status === 'completed');
    for (const t of TIERS) {
      if (!(per[t] > 0)) continue;
      // Only equal work is compared: a point's workload is its workflow and that tier's job names,
      // and a selected, affected or subset run's size is not in its names, so it is never a complete point.
      const varies = [...names[t]].some((n) => /\b(selected|affected|subset)\b/i.test(n));
      out[t].push({ sha: r.sha, at: r.created, complete: complete && !varies, value: per[t], workload: `${r.workflow}|${[...names[t]].sort().join('|')}` });
    }
  }
  return out;
}

/** Assemble the report from collected facts. Pure, so the whole report replays from fixtures. */
export function buildReport({ ceilings, runs, days, windowEnd, now, previous = null, openItems = [], openComplete = true, listComplete = true, timingComplete = true, clocksRead = false, known = null, finished = [], pending = [], tableRecordedAt, collection, quarantine = null }) {
  const priced = priceRuns(runs, { days });
  // An incomplete run list makes every tier partial BEFORE anything is judged from it.
  if (!listComplete) for (const t of TIERS) Object.assign(priced.tiers[t], { evidence: 'partial', lowerBound: true, why: 'the run list was cut short' });
  let measurement = { source: 'weekly growth report', windowStart: new Date(Date.parse(windowEnd) - days * DAY).toISOString().slice(0, 10), windowEnd: windowEnd.slice(0, 10), measuredTo: windowEnd, landings: priced.landings, tiers: {}, jobs: priced.jobs };
  for (const t of TIERS) measurement.tiers[t] = Object.fromEntries(Object.entries(priced.tiers[t]).filter(([k]) => !k.startsWith('total')));
  const series = seriesOf(runs);
  const slowdowns = {};
  for (const t of TIERS) {
    if (!(measurement.tiers[t].perLanding > 0)) continue;
    const s = detectSlowdown(series[t]);
    if (s.found) { slowdowns[t] = s; measurement = applySlowdown(measurement, t, s); }
  }
  const today = now.slice(0, 10);
  const prevStops = previous?.stops ?? {};
  const assessment = assessTiers({ ceilings, measurement, items: [], today, stops: prevStops, known });
  const perDayLandings = priced.landings / days;
  const aggregate = {
    perDay: TIERS.reduce((a, t) => a + (measurement.tiers[t].perLanding ?? 0) * perDayLandings + measurement.tiers[t].perDay, 0),
    allocatedPerDay: TIERS.reduce((a, t) => a + ceilings.tiers[t].perLanding * perDayLandings + ceilings.tiers[t].perDay, 0),
  };
  const table = tableFreshness({ recordedAt: tableRecordedAt, today, boundDays: ceilings.freshnessDays, pending });
  const ex = exceptionStatus(ceilings.exceptions, today, ceilings.exceptionMaxDays, known);
  const soon = new Set(expiringSoon(ex.active, today).map((e) => e.id));
  const exceptions = [
    ...ex.active.map((e) => ({ ...e, state: 'active', soon: soon.has(e.id) })),
    ...ex.expired.map((e) => ({ ...e, state: 'expired, counted again' })),
    ...ex.invalid.map((e) => ({ ...e, state: 'invalid, covers nothing' })),
  ];
  // Finished samples accumulate across reports for the rolling 28-day window: this week's plus
  // the ones last week's report carried, each read once.
  const cutoff = Date.parse(now) - ceilings.timing.pooledWindowDays * DAY;
  const seen = new Set();
  const samples = [...finished, ...(previous?.timingSamples ?? [])].filter((x) => {
    const key = `${x.measure}|${x.id ?? ''}|${x.finishedAt}`;
    if (seen.has(key) || Date.parse(x.finishedAt) < cutoff) return false;
    seen.add(key);
    return true;
  });
  const timing = ['prReady', 'phase', 'queue'].map((m) => {
    const t = pooledTiming(samples.filter((s) => s.measure === m), m, ceilings, now);
    const before = previous?.timing?.find((p) => p.measure === m);
    return { ...t, sustained: sustained(before, t) };
  });
  const current = [
    ...costBreaches(assessment),
    ...envelopeBreach(aggregate, ceilings),
    ...timing.filter((t) => t.sustained).map((t) => ({ key: `latency:${t.measure}`, kind: 'latency', subject: t.measure, detail: `${t.measure} pooled p50 ${t.pooled.p50} / p90 ${t.pooled.p90} over p50 ${t.ceiling.p50} / p90 ${t.ceiling.p90} two adequately sampled weeks running` })),
    ...ageAlarms(openItems, ceilings, now),
    ...(table.stale ? [{ key: 'table:stale', kind: 'table', subject: 'e2e-durations', detail: table.reason }] : []),
    ...exceptions.filter((e) => e.soon).map((e) => ({ key: `exception:${e.id}`, kind: 'exception', subject: e.id, due: e.expires, detail: `exception ${e.id} expires ${e.expires}; expiry restores refusal; renewal needs a measured repayment (${e.repayment ?? 'no repayment named'})` })),
    ...ex.invalid.map((e) => ({ key: `exception-invalid:${e.id}`, kind: 'exception', subject: e.id, detail: `exception ${e.id} covers nothing: ${e.problems.join('; ')}` })),
    ...planBreaches(ceilings, measurement, today),
  ];
  const cadence = previous ? reportCadence({ generatedAt: previous.generatedAt, today, maxAgeDays: ceilings.reportMaxAgeDays }) : { overdue: false };
  if (cadence.overdue) current.push({ key: 'report:missing', kind: 'report', subject: 'weekly', detail: `${cadence.reason}: a week went unreported` });
  // What this week's evidence can clear: a cost breach needs its tier completely measured, a
  // latency breach an adequate pool, an age breach a complete read of the open items.
  // A breach clears only on a measurement that is complete AND in bounds for its subject. Every
  // kind is named; anything else stays.
  const confirmed = (b) => {
    const [kind, subject] = b.key.split(':');
    if (kind === 'cost') { const share = assessment.tiers[subject]?.share; return measurement.tiers[subject]?.evidence === 'complete' && Number.isFinite(share) && share <= 1; }
    if (kind === 'latency') { const t = timing.find((x) => x.measure === subject); return Boolean((subject === 'phase' ? clocksRead : timingComplete) && t?.adequate && !t.above); }
    if (kind === 'envelope') return TIERS.every((t) => measurement.tiers[t]?.evidence === 'complete') && envelopeBreach(aggregate, ceilings).length === 0;
    // An age item: its read was complete (open PRs from GitHub, phases from a clocks file that was read).
    if (kind === 'age') return b.category === 'phase' ? clocksRead : openComplete;
    // Re-derived in full from files every week: the table's date, the exception ledger, this
    // report, and the reduction plan against the ceilings (a step stays raised while its line is
    // above its target, and gives way to the next step when that one is due).
    return ['table', 'exception', 'exception-invalid', 'report', 'plan'].includes(kind);
  };
  const carried = carryBreaches({ previous: previous?.breaches ?? [], current, today, owner: ceilings.owner, confirmed });
  const report = {
    generatedAt: now, ceilingsVersion: ceilings.version, owner: ceilings.owner, measurement, slowdowns,
    assessment: { status: assessment.status, tiers: Object.fromEntries(TIERS.map((t) => [t, { status: assessment.tiers[t].status, why: assessment.tiers[t].why, evidence: assessment.tiers[t].evidence, share: assessment.tiers[t].share }])) },
    aggregate, table, exceptions: exceptions.map(({ id, tier, covers, expires, repayment, state, soon: s, problems }) => ({ id, tier, covers, expires, repayment, state, soon: s, problems })),
    timing, timingSamples: samples, unknownClocks: openItems.filter((i) => i.clock.source === 'unknown').map((i) => i.id),
    breaches: carried.breaches, stops: carried.stops, cleared: carried.cleared, collection, quarantine, ceilings: { tiers: ceilings.tiers, envelopeRunnerMinutesPerDay: ceilings.envelopeRunnerMinutesPerDay, timing: ceilings.timing },
  };
  return { report, markdown: weeklyMarkdown({ ...report, ceilings: { ...report.ceilings }, assessment: { tiers: Object.fromEntries(TIERS.map((t) => [t, assessment.tiers[t]])) } }) };
}

// ---------------------------------------------------------------------------------------------
// I/O.

export function listRuns(reader, from, to) {
  const runs = [];
  let complete = true;
  // Six-hour slices: `created=` returns at most 1,000 runs per query, and a busy day has more
  // than that. A slice that still reports more than it can page is an incomplete list.
  const SLICE = DAY / 4;
  for (let a = Math.floor(from / SLICE) * SLICE; a < to; a += SLICE) {
    const range = `${new Date(a).toISOString().slice(0, 19)}Z..${new Date(a + SLICE - 1000).toISOString().slice(0, 19)}Z`;
    for (let page = 1; ; page++) {
      const body = reader.get(`repos/${REPO}/actions/runs?created=${range}&per_page=100&page=${page}&exclude_pull_requests=true`);
      if (!body) return { runs, complete: false };
      if ((body.total_count ?? 0) > 1000) complete = false;
      for (const r of body.workflow_runs ?? []) {
        const at = Date.parse(r.created_at);
        if (at < from || at >= to) continue;
        runs.push({ id: r.id, workflow: String(r.path ?? '').split('/').pop().replace(/@.*$/, ''), event: r.event, branch: r.head_branch, sha: r.head_sha, created: r.created_at, conclusion: r.conclusion, status: r.status, jobs: null });
      }
      if ((body.workflow_runs ?? []).length < 100) break;
      // The last permitted page, still full: a slice that does not say how long it is may hold more.
      if (page >= 10) { if (!Number.isFinite(body.total_count)) complete = false; break; }
    }
  }
  return { runs, complete };
}

/**
 * A job's start and end. In the hour GitHub's clock repeats, its stamps can read an hour late, so
 * there they come from its first and last step, whose times are the runner's own.
 */
export function jobTimes(j) {
  const steps = (j.steps ?? []).filter((x) => x.started_at && x.completed_at);
  const from = steps.map((x) => x.started_at).sort()[0];
  const to = steps.map((x) => x.completed_at).sort().at(-1);
  return {
    started_at: j.started_at && inRepeatedHour(j.started_at) ? from ?? j.started_at : j.started_at,
    completed_at: j.completed_at && inRepeatedHour(j.completed_at) ? to ?? j.completed_at : j.completed_at,
  };
}

export function readJobs(reader, run) {
  const jobs = [];
  for (let page = 1; page <= 3; page++) {
    const body = reader.get(`repos/${REPO}/actions/runs/${run.id}/jobs?filter=all&per_page=100&page=${page}`);
    if (!body) return null;
    jobs.push(...(body.jobs ?? []).map((j) => ({ name: j.name, status: j.status, ...jobTimes(j), attempt: j.run_attempt ?? 1 })));
    if ((body.jobs ?? []).length < 100) return { jobs, complete: true };
  }
  // Still full at the last permitted page: later jobs went unread, so the run is a lower bound.
  return { jobs, complete: false };
}

/**
 * Open pull requests' clocks: the stamp-based ready clock (worker receipts live outside the
 * repository) and the queue clock. A PR whose commits or statuses could not all be read gets an
 * unknown clock, never a later start; `complete` says whether every read succeeded.
 */
function openItems(reader, now, carried = {}) {
  const prs = reader.get(`repos/${REPO}/pulls?state=open&per_page=100`);
  if (!prs) return { items: [], pending: [], complete: false, unread: null };
  const items = [];
  const pending = [];
  const unread = [];
  let complete = prs.length < 100;
  for (const pr of prs) {
    if (/^bot\/e2e-durations/.test(pr.head?.ref ?? '')) pending.push({ number: pr.number, opened: pr.created_at.slice(0, 10) });
    const id = `#${pr.number}`;
    // A timeline over 100 events needs paging, or its queue events go missing (ci01 traps).
    const events = [];
    let timelineRead = true;
    for (let page = 1; page <= 5; page++) {
      const body = reader.get(`repos/${REPO}/issues/${pr.number}/timeline?per_page=100&page=${page}`);
      if (!body) { timelineRead = false; break; }
      events.push(...body);
      if (body.length < 100) break;
      // Still full at the last permitted page: unread history could hold the queue entry.
      if (page === 5) timelineRead = false;
    }
    const ready = readyClock(reader, pr, now, { forcePushed: !timelineRead || events.some((e) => e.event === 'head_ref_force_pushed'), carried: carried[id] });
    if (!ready.complete || !timelineRead) { complete = false; unread.push(id); }
    items.push({ id, category: 'prReady', clock: ready.clock });
    if (!timelineRead) continue;
    const queued = events.filter((e) => e.event === 'added_to_merge_queue').map((e) => e.created_at);
    if (queued.length) items.push({ id: `${id} queue`, category: 'queue', clock: queueClock({ queued, now }) });
  }
  return { items, pending, complete: complete && prs.length < 100, unread: prs.length < 100 ? unread : null };
}

/** A commit's first passing review stamps, every page of its statuses read; null when they could not all be. */
function reviewStamps(reader, sha) {
  const stamps = [];
  // The first stamp can sit past the first hundred.
  for (let page = 1; page <= 5; page++) {
    const statuses = reader.get(`repos/${REPO}/commits/${sha}/statuses?per_page=100&page=${page}`);
    if (!statuses) return null;
    for (const st of statuses) if (st.context === 'noacg/reviewed' && st.state === 'success') stamps.push({ at: st.created_at, head: sha });
    if (statuses.length < 100) return stamps;
  }
  return null;
}

/** GitHub lists at most this many commits of one pull request, and does not say that it stopped. */
const PR_COMMITS_LISTED = 250;

/** The shas of a PR's commits, every page read; null when they could not all be, or GitHub's list may be cut short. */
function prCommits(reader, number) {
  const shas = [];
  while (shas.length < PR_COMMITS_LISTED) {
    const commits = reader.get(`repos/${REPO}/pulls/${number}/commits?per_page=100&page=${shas.length / 100 + 1}`);
    if (!Array.isArray(commits)) return null;
    shas.push(...commits.map((c) => c.sha));
    if (commits.length < 100) return shas.length < PR_COMMITS_LISTED ? shas : null;
  }
  return null;
}

/**
 * The heads a rewritten PR had before: each pull request run of its branch since it opened names
 * the head it tested, and a commit's stamps stay readable after the branch leaves it. Null when
 * the runs could not all be read.
 */
function earlierHeads(reader, pr) {
  const body = reader.get(`repos/${REPO}/actions/runs?event=pull_request&branch=${encodeURIComponent(pr.head?.ref ?? '')}&created=${encodeURIComponent(`>=${pr.created_at}`)}&per_page=100`);
  if (!Array.isArray(body?.workflow_runs) || !(body.total_count <= body.workflow_runs.length)) return null;
  return [...new Set(body.workflow_runs.map((r) => r.head_sha))];
}

/**
 * One PR's ready clock from the stamps on its commits, never later than a start an earlier read
 * already saw (`carried`). A rewritten head can drop the commit that carried the first stamp: then,
 * with no carried start, the stamps are read from the heads its runs tested; if those show none
 * either, the clock is unknown and the read incomplete, so it neither raises a late alarm nor
 * clears an existing one.
 */
function readyClock(reader, pr, now, { forcePushed = false, carried = null, mergedAt = null } = {}) {
  const commits = prCommits(reader, pr.number);
  const stamps = carried ? [{ at: carried }] : [];
  const read = new Set();
  const readAll = (shas) => shas.every((sha) => {
    if (read.has(sha)) return true;
    read.add(sha);
    const got = reviewStamps(reader, sha);
    stamps.push(...(got ?? []));
    return got !== null;
  });
  let known = commits !== null && readAll(commits);
  if (known && forcePushed && !carried) {
    const heads = earlierHeads(reader, pr);
    known = heads !== null && readAll(heads) && stamps.length > 0;
  }
  if (!known) return { complete: false, clock: { start: null, source: 'unknown', state: mergedAt ? 'finished' : 'unfinished', minutes: null } };
  return { complete: true, clock: prClock({ stamps, openedAt: pr.created_at, mergedAt, now: mergedAt ?? now }) };
}

/** Starts an earlier read saw, from the rolling age issue's lines or last week's report. */
export function carriedStarts(text) {
  const out = {};
  for (const m of String(text ?? '').matchAll(/prReady (#\d+) unfinished[^\n]*?\(clock from \w+ (\d{4}-\d{2}-\d{2}T[\d:.]+Z)\)/g)) if (!out[m[1]] || m[2] < out[m[1]]) out[m[1]] = m[2];
  return out;
}

/**
 * The dates the open alarm issue already set, per item (`prReady #9`, `queue #9 queue`, `phase
 * ci18`): one bounded correction keeps its first date until the item recovers, never a new one
 * on every check.
 */
export function carriedDues(text) {
  const out = {};
  for (const m of String(text ?? '').matchAll(/^- (\S+) (.+?) unfinished for [^\n]*?act by (\d{4}-\d{2}-\d{2})/gm)) {
    const key = `${m[1]} ${m[2]}`;
    if (!out[key] || m[3] < out[key]) out[key] = m[3];
  }
  return out;
}

/** The category a PR's timing sample is reported under: which line of work opened it. */
export const categoryOf = (ref = '') => (/^claude\/plan-jev/.test(ref) ? 'jev-plan' : /^claude\/plan-cicd/.test(ref) ? 'cicd-plan' : /^bot\//.test(ref) ? 'bot' : /^quarantine\//.test(ref) ? 'quarantine' : 'other');

/**
 * Finished pull requests of the window, an even spread of at most `limit`: their ready clock
 * (stamp-based; receipts live outside the repository) and queue clock at landing, as pooled
 * samples. A PR whose start cannot be read is listed as unknown, never sampled as zero.
 */
export function finishedPrs(reader, from, to, limit, carried = {}) {
  const merged = [];
  let complete = true;
  for (let page = 1; ; page++) {
    const body = reader.get(`repos/${REPO}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`);
    if (!body || page > 5) { complete = false; break; }
    merged.push(...body.filter((p) => p.merged_at && Date.parse(p.merged_at) >= from && Date.parse(p.merged_at) < to));
    if (body.length < 100 || Date.parse(body.at(-1).updated_at) < from) break;
  }
  merged.sort((a, b) => a.merged_at.localeCompare(b.merged_at));
  const samples = [];
  const unknown = [];
  for (const i of spread(merged.length, limit)) {
    const pr = merged[i];
    // Merged in the hour GitHub's clock repeats: the time is off by an hour or not, so it is no sample.
    if (inRepeatedHour(pr.merged_at)) { unknown.push(`#${pr.number}`); continue; }
    const category = categoryOf(pr.head?.ref);
    const events = reader.get(`repos/${REPO}/issues/${pr.number}/timeline?per_page=100`);
    const timelineRead = Array.isArray(events) && events.length < 100;
    // A start an earlier read recorded outlives a rewritten head here too, so a repaired PR keeps its sample.
    const read = readyClock(reader, pr, pr.merged_at, { forcePushed: !timelineRead || events.some((e) => e.event === 'head_ref_force_pushed'), mergedAt: pr.merged_at, carried: carried[`#${pr.number}`] ?? null });
    const ready = read.clock;
    // Never stamped is a measurement (unknown, reported); a failed or rewritten read is not complete.
    if (!read.complete) complete = false;
    if (ready.source === 'unknown' || inRepeatedHour(ready.start)) unknown.push(`#${pr.number}`);
    else samples.push({ measure: 'prReady', id: `#${pr.number}`, category, value: ready.minutes, finishedAt: pr.merged_at, source: ready.source });
    if (!timelineRead) { complete = false; continue; }
    const queued = events.filter((e) => e.event === 'added_to_merge_queue').map((e) => e.created_at);
    if (queued.length && !inRepeatedHour([...queued].sort()[0])) samples.push({ measure: 'queue', id: `#${pr.number}`, category, value: queueClock({ queued, mergedAt: pr.merged_at, now: pr.merged_at }).minutes, finishedAt: pr.merged_at, source: 'timeline' });
  }
  return { samples, unknown, merged: merged.length, complete };
}

/** Finished samples and phase ledgers handed in as JSON: `{ samples: [...], phases: [{ id, events }] }`. */
function readClocks(file, now, ledgerFile = null) {
  const read = Boolean((file && existsSync(file)) || (ledgerFile && existsSync(ledgerFile)));
  if (!read) return { finished: [], open: [], read: false };
  const body = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const finished = [...(body.samples ?? [])];
  const open = [];
  const phases = [...(body.phases ?? []), ...(ledgerFile && existsSync(ledgerFile) ? phasesFromLedger(readFileSync(ledgerFile, 'utf8')) : [])];
  for (const p of phases) {
    const clock = phaseClock({ events: p.events, now });
    if (clock.state === 'finished') finished.push({ measure: 'phase', category: p.category ?? 'phase', value: clock.hours, finishedAt: p.events.at(-1).at });
    else open.push({ id: p.id, category: 'phase', clock });
  }
  return { finished, open, read: true };
}

/**
 * Sample each stratum's completed runs for their jobs, round-robin within what is left of the
 * budget. Mutates the runs: `jobs` when read, `cutShort` when read past the page cap, `unread`
 * when the budget stopped a planned read, `failed` when the read failed.
 */
export function sampleJobs(reader, runs, budget) {
  const strata = {};
  for (const r of runs) (strata[`${r.workflow}|${r.event}`] ??= []).push(r);
  const keys = Object.keys(strata);
  const left = Math.max(0, budget - reader.calls);
  // The plan never exceeds what is left of the budget (Rule E8): one read per stratum first, then
  // rounds of shares by weight (post-landing CI runs count twice: they are the slowdown series),
  // never more than a stratum's completed runs. A planned read is left unread only when a read
  // needs extra pages; a stratum the budget cannot reach stays unsampled (Rule E6).
  const weight = (key) => (key === 'ci.yml|push' || key === 'configured-suite.yml|push' ? 2 : 1);
  const done = Object.fromEntries(keys.map((key) => [key, strata[key].filter((r) => r.status === 'completed')]));
  const share = Object.fromEntries(keys.map((key) => [key, 0]));
  let rem = left;
  for (let pass = 0; rem > 0; pass++) {
    let moved = false;
    for (const key of keys) {
      const add = Math.min(pass === 0 ? 1 : weight(key), rem, done[key].length - share[key]);
      if (add <= 0) continue;
      share[key] += add;
      rem -= add;
      moved = true;
    }
    if (!moved) break;
  }
  // Round-robin, so a budget that runs out leaves every stratum sampled rather than the last few
  // empty.
  const plan = keys.map((key) => {
    const list = done[key].sort((a, b) => a.created.localeCompare(b.created));
    return { list, picks: share[key] > 0 ? spread(list.length, share[key]) : [] };
  });
  for (let round = 0; plan.some((p) => p.picks.length > round); round++) {
    for (const { list, picks } of plan) {
      if (round >= picks.length) continue;
      const run = list[picks[round]];
      const read = readJobs(reader, run);
      // A planned read the budget stopped is unread, never silently unsampled: a thin sample left by
      // an exhausted budget is partial evidence, so it cannot clear a stop.
      if (read) { run.jobs = read.jobs; if (!read.complete) run.cutShort = true; } else if (reader.exhausted) run.unread = true; else run.failed = true;
    }
  }
  return { strata, keys };
}

/** The share of a collection's calls that only job reads may spend. */
const JOB_CALL_SHARE = 0.4;

export function collect({ days = 7, budget = 550, now = new Date().toISOString(), previous = null, clocksFile = null, ledgerFile = null, ceilings, attempt = 1, firstTryAt = null }) {
  const reader = makeReader(budget);
  const to = Date.parse(now) - 6 * 3_600_000;
  const from = to - days * DAY;
  const listed = listRuns(reader, from, to);
  // Runs still queued or running at collection stay in their stratum, unsampled: their cost is
  // unknown, so the tiers they touch are partial and cannot establish recovery.
  const runs = listed.runs;
  // Jobs are the cost evidence every tier is judged on, so clocks never take the calls kept for them.
  reader.reserved = Math.floor(budget * JOB_CALL_SHARE);
  const open = openItems(reader, now, previous?.openStarts ?? {});
  // About a third of the budget for finished PRs' clocks (about five reads each), the rest for jobs.
  const done = finishedPrs(reader, from, to, Math.max(5, Math.floor(budget / 15)), previous?.openStarts ?? {});
  reader.reserved = 0;
  const { strata, keys } = sampleJobs(reader, runs, budget);
  const clocks = readClocks(clocksFile, now, ledgerFile);
  const table = JSON.parse(readFileSync(path.join(ROOT, 'scripts', 'e2e-durations.json'), 'utf8'));
  const unfinished = runs.filter((r) => r.status !== 'completed').length;
  const sampled = runs.filter((r) => r.jobs).length;
  const collection = `${reader.calls} API call(s) of ${budget}, ${runs.length - unfinished} completed run(s) in ${keys.length} strata, ${sampled} sampled, ${unfinished} still running at the window end${reader.exhausted ? ', BUDGET EXHAUSTED' : ''}${reader.held ? `, ${reader.held} clock read(s) not made to keep calls for jobs` : ''}${listed.complete ? '' : ', RUN LIST INCOMPLETE'}${reader.failures ? `, ${reader.failures} failed read(s)` : ''}${reader.retries ? `, ${reader.retries} transient error(s) retried` : ''}`;
  // The quarantine's open incidents, counted in this report (ci07): a store it cannot read is 'unread'.
  let quarantine;
  try {
    quarantine = quarantineIncidents(readStore(QUARANTINE_STORE, { strict: true }), { headers: SPEC_HEADERS, configured: CONFIGURED_HEADERS, today: now.slice(0, 10), owner: ceilings.owner });
  } catch { quarantine = 'unread'; }
  const built = buildReport({ ceilings, runs, days, windowEnd: new Date(to).toISOString(), now, previous, openItems: [...open.items, ...clocks.open], openComplete: open.complete, listComplete: listed.complete, timingComplete: done.complete, clocksRead: clocks.read, known: knownCoversOnDisk(ROOT), finished: [...done.samples, ...clocks.finished], pending: open.pending, tableRecordedAt: table.source?.recordedAt, collection, quarantine });
  built.report.unknownClocks.push(...done.unknown);
  // First observed ready starts of open PRs, carried so a rewritten head never restarts one.
  built.report.openStarts = { ...(previous?.openStarts ?? {}) };
  for (const i of open.items) if (i.category === 'prReady' && i.clock.start && (!built.report.openStarts[i.id] || i.clock.start < built.report.openStarts[i.id])) built.report.openStarts[i.id] = i.clock.start;
  // A closed PR's start is kept for 30 days: it may only be sampled as merged in a later week.
  for (const id of Object.keys(built.report.openStarts)) if (!open.items.some((i) => i.id === id) && open.complete && Date.parse(built.report.openStarts[id]) < Date.parse(now) - 30 * DAY) delete built.report.openStarts[id];
  // Which try of this week's report this is: a partial one is re-run (`health`) a bounded number of times.
  built.report.attempt = attempt;
  // When this week's first try ran: every re-run carries from the report published before it.
  built.report.firstTryAt = firstTryAt ?? now;
  built.report.finishedPrs = { merged: done.merged, sampled: done.samples.filter((x) => x.measure === 'prReady').length + done.unknown.length };
  built.report.strata = Object.fromEntries(keys.map((key) => [key, { runs: strata[key].length, sampled: strata[key].filter((r) => r.jobs).length }]));
  return built;
}

/** An open alarm issue by exact title, opened by a bot or a repository member (scripts/alarm-owner.mjs). */
export function findIssue(title, gh = (args) => execFileSync('gh', args, { encoding: 'utf8', windowsHide: true })) {
  return findAlarmIssue(title, { repo: REPO, gh });
}

/**
 * Keep ONE rolling issue per alarm title: open or update it with `body`, assigned to the owner's
 * `login`, or close it when `body` is empty. Only a run about main may raise or withdraw an alarm
 * (the caller checks the ref).
 */
export function rollingIssue(title, body, login, gh = (args) => execFileSync('gh', args, { encoding: 'utf8', windowsHide: true })) {
  const found = findIssue(title, gh);
  // A raised alarm is routed to its owner (scripts/alarm-owner.mjs); a closed one needs no one.
  // A refused route warns: the alarm is already written.
  if (body && found) { gh(['api', '-X', 'PATCH', `repos/${REPO}/issues/${found.number}`, '-f', `body=${body}`]); return `updated #${found.number}; ${routeOrWarn(found.number, { login, repo: REPO, gh })}`; }
  if (body) { const made = JSON.parse(gh(['api', '-X', 'POST', `repos/${REPO}/issues`, '-f', `title=${title}`, '-f', `body=${body}`])); return `opened #${made.number}; ${routeOrWarn(made.number, { login, repo: REPO, gh })}`; }
  if (found) { gh(['api', '-X', 'POST', `repos/${REPO}/issues/${found.number}/comments`, '-f', 'body=Nothing overdue any more; closing.']); gh(['api', '-X', 'PATCH', `repos/${REPO}/issues/${found.number}`, '-f', 'state=closed']); return `closed #${found.number}`; }
  return 'nothing to raise';
}

export const AGE_ISSUE = 'Delivery items past their age ceiling';
export const PHASE_AGE_ISSUE = 'Plan phases past their age ceiling';
/** The phase alarm issue of one plan: keyed by its wave file, so concurrent plans never share one. */
export const phaseIssueTitle = (ledgerFile) => `${PHASE_AGE_ISSUE}: ${path.basename(String(ledgerFile)).replace(/\.[^.]+$/, '')}`;
export const WEEKLY_ISSUE = 'Growth controls: weekly actions';

/** The per-item age check alone: cheap enough to run after every landing. */
export function ages({ ceilings, now = new Date().toISOString(), budget = 400, reader = makeReader(budget), ledger = null, carried = {}, existing = '', existingPhase = '' }) {
  const open = openItems(reader, now, carried);
  const head = (what) => `Owner: ${ceilings.owner}. Checked ${now} (${reader.calls} API calls). Each ${what} below is past its age ceiling (docs/work-specs/cicd-improvement/evidence/phase-ci01.md section 4.3) and needs a corrective action by its date: land it, unblock it or close it with a reason. A date already passed is a missed correction.`;
  const today = now.slice(0, 10);
  const line = (a) => `- ${a.detail}. Owner ${a.owner}; act by ${a.due}${a.due < today ? ' (missed)' : ''}.`;
  const text = (what, list) => (list.length ? [head(what), '', ...list.map(line)].join('\n') : '');
  // An item still overdue keeps the date its first alarm set: the correction is bounded, so a
  // later check never moves it.
  const keepDue = (actions, dues) => actions.map((a) => { const first = dues[`${a.category} ${a.subject}`]; return first && first < a.due ? { ...a, due: first } : a; });
  const prActions = keepDue(ageAlarms(open.items, ceilings, now), carriedDues(existing));
  // A partial read is not "nothing overdue". The open PR list itself unread: leave the issue as
  // it is. Some PRs unread: raise what was read and keep the issue's existing lines for the
  // unread ones, so neither their action nor their recorded start is lost.
  let body;
  if (!open.complete && (open.unread === null || prActions.length === 0)) body = null;
  else {
    const kept = open.complete ? [] : String(existing ?? '').split('\n').filter((l) => open.unread.some((id) => new RegExp(`^- prReady ${id} |^- queue ${id} queue `).test(l)));
    body = prActions.length || kept.length ? [head('pull request'), '', ...prActions.map(line), ...kept].join('\n') : '';
  }
  // Phases come only from the plan-run ledger the coordinator passes, so they keep an issue of
  // their own: a check without the ledger (after a landing) never touches a phase alarm.
  let phaseBody;
  let phaseActions = [];
  if (ledger !== null) {
    const phases = phasesFromLedger(ledger).map((p) => ({ id: p.id, category: 'phase', clock: phaseClock({ events: p.events, now }) }));
    phaseActions = keepDue(ageAlarms(phases, ceilings, now), carriedDues(existingPhase));
    phaseBody = text('plan phase', phaseActions);
  }
  return { actions: [...prActions, ...phaseActions], body, phaseBody, calls: reader.calls, complete: open.complete };
}

/**
 * The newest published report: the newest live `growth-report` artifact made on main. One call
 * lists every artifact of that name, expired ones included, so the first week (no report ever)
 * is told apart from an outage that outlived the 35-day retention: the first writes
 * `{ "none": true }`, the second writes nothing and fails, so neither the weekly run nor the gate
 * can mistake a long gap for a clean start.
 */
/** The most artifact pages the report search reads; past it the search fails rather than guess. */
export const ARTIFACT_PAGES = 30;

/** Main's `growth-report` artifacts of THIS repository, newest first, every page read. */
export function listReports(gh) {
  // Every page (Rule E22): branch dispatches upload reports too, so main's newest may sit past the
  // first page, and only a finished listing can show that no report was ever published.
  const listed = [];
  for (let page = 1; ; page++) {
    if (page > ARTIFACT_PAGES) throw new Error(`the growth-report artifact listing runs past ${ARTIFACT_PAGES} pages: an unfinished listing never establishes a first week`);
    const body = JSON.parse(gh(['api', '-X', 'GET', `repos/${REPO}/actions/artifacts?name=growth-report&per_page=100&page=${page}`]));
    const got = body.artifacts ?? [];
    listed.push(...got);
    // A listing that does not say how long it is ends only on a short page.
    if (got.length < 100 || (Number.isFinite(body.total_count) && listed.length >= body.total_count)) break;
  }
  return listed
    // main of THIS repository: a fork's pull request can upload an artifact of the same name from
    // its own branch called main, and its run carries the fork as its head repository.
    .filter((a) => a.workflow_run?.head_branch === 'main' && a.workflow_run?.repository_id != null && a.workflow_run.head_repository_id === a.workflow_run.repository_id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** One published report's JSON, downloaded from its run. */
export function downloadReport(artifact, gh) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'growth-'));
  gh(['run', 'download', String(artifact.workflow_run.id), '-n', 'growth-report', '-D', dir, '-R', REPO]);
  const file = readdirSync(dir).find((f) => f.endsWith('.json'));
  return readFileSync(path.join(dir, file), 'utf8');
}

const ghRun = (args) => execFileSync('gh', args, { encoding: 'utf8', windowsHide: true });

export function fetchLatest(out, gh = withRetries(ghRun), restart = null, before = null) {
  // `before` (a re-run): the newest report published before this week's first try, the one that
  // try carried from.
  // The listing includes expired reports, so nothing before it means nothing was ever published
  // before: a first week, exactly as the first try found it; expired ones fall to the checks below.
  const all = listReports(gh).filter((a) => !before || Date.parse(a.created_at) < Date.parse(before));
  if (all.length === 0) {
    writeFileSync(out, `${JSON.stringify({ none: true })}\n`);
    return null;
  }
  const live = all.find((a) => !a.expired);
  // The only way back after every report expired: a reviewed restart recorded in the ceilings file
  // (a new version with its revision), dated after the newest report. Then it is a first week again.
  if (!live && restart?.at && restart.at > all[0].created_at) {
    writeFileSync(out, `${JSON.stringify({ none: true, restart })}\n`);
    return null;
  }
  if (!live) throw new Error(`every growth report has expired (newest ${all[0].created_at}): weeks went unreported, which is not a first week`);
  writeFileSync(out, downloadReport(live, gh));
  return { run: live.workflow_run.id, file: out };
}

// ---------------------------------------------------------------------------------------------
// A BAD REPORT NEVER TIGHTENS THE LINE (owner request 2026-11-11, run issue #1967).
//
// A report is one of four states, from what it already records:
//   missing   no report could be read (none published, every one expired, a failed fetch);
//   partial   a tier's evidence is not complete (a failed or unmade read, an incomplete run list);
//   stale     complete, but generated more than `reportMaxAgeDays` (8: the Monday schedule plus a
//             day's grace) before now, or measured to a window end over `freshnessDays` (8) old;
//   complete  every tier completely measured, and fresh.
// The capacity line judges a pull request against the newest COMPLETE report (age aside), at the
// normal 95% line, so a pull request is refused only for its own measured cost against that line.
// The bad report raises one owner alarm (`health`, after each landing), never a refusal.

/** Whether a report's every tier is completely measured (age aside). Pure. */
export function reportComplete(report) {
  const tiers = report?.measurement?.tiers;
  return Boolean(tiers) && TIERS.every((t) => tiers[t]?.evidence === 'complete' && Number.isFinite(tiers[t]?.perLanding) && Number.isFinite(tiers[t]?.perDay));
}

/** A report's state and why, from what it records. Pure. */
export function classifyReport(report, { now, maxAgeDays, freshnessDays }) {
  if (!report || report.none || !report.measurement?.tiers) return { state: 'missing', why: report?.why ?? 'no weekly growth report could be read' };
  if (!reportComplete(report)) {
    const t = TIERS.find((x) => report.measurement.tiers[x]?.evidence !== 'complete');
    return { state: 'partial', why: `${t} evidence ${report.measurement.tiers[t]?.evidence ?? 'missing'}: ${report.measurement.tiers[t]?.why ?? 'not measured'} (${report.collection ?? 'no collection record'})` };
  }
  const age = Math.floor((Date.parse(now) - Date.parse(report.generatedAt)) / DAY);
  const measured = Math.floor((Date.parse(now.slice(0, 10)) - Date.parse(String(report.measurement.windowEnd).slice(0, 10))) / DAY);
  if (!(age <= maxAgeDays)) return { state: 'stale', why: `generated ${String(report.generatedAt).slice(0, 10)}, ${Number.isFinite(age) ? age : '?'} days ago (bound ${maxAgeDays})` };
  if (!(measured <= freshnessDays)) return { state: 'stale', why: `measured to ${report.measurement.windowEnd}, ${Number.isFinite(measured) ? measured : '?'} days ago (bound ${freshnessDays})` };
  return { state: 'complete', why: '' };
}

/**
 * What a report that is not complete still proves: each tier's measured cost is at least what it
 * read (partial cost is a lower bound). The gate names a floor above the judged cost as a warning
 * and never refuses on it (land-2 B5: weaker evidence never makes the gate stricter). Pure.
 */
export function lowerBounds(report) {
  const out = {};
  for (const t of TIERS) {
    const m = report?.measurement?.tiers?.[t];
    // Each figure on its own: a week with no landings still proves its daily cost.
    const perLanding = Number.isFinite(m?.perLanding) ? m.perLanding : 0;
    const perDay = Number.isFinite(m?.perDay) ? m.perDay : 0;
    if (perLanding > 0 || perDay > 0) out[t] = { perLanding, perDay };
  }
  return out;
}

/** The per-tier larger of two floors (either may be null). Pure. */
export function maxBounds(a, b) {
  if (!a) return b && Object.keys(b).length ? b : null;
  const out = { ...a };
  for (const [t, m] of Object.entries(b ?? {})) out[t] = out[t] ? { perLanding: Math.max(out[t].perLanding, m.perLanding), perDay: Math.max(out[t].perDay, m.perDay) } : m;
  return out;
}

/** At most this many tries of one week's report: the scheduled one and two re-runs. */
export const MAX_ATTEMPTS = 3;

/**
 * The most reports read to find the newest complete one: 35-day retention holds five weekly
 * reports, each with up to MAX_ATTEMPTS tries, so every retained try is in reach.
 */
export const GATE_CANDIDATES = 5 * MAX_ATTEMPTS;

/**
 * What the capacity line judges against: the newest report and its state, and the newest
 * complete report (itself when it is complete). Never throws: a failed listing or download is a
 * missing report, which the gate judges on the frozen seed and the owner alarm names.
 */
export function gateReport({ gh = withRetries(ghRun), now = new Date().toISOString(), ceilings, candidates = GATE_CANDIDATES }) {
  const bounds = { now, maxAgeDays: ceilings.reportMaxAgeDays, freshnessDays: ceilings.freshnessDays };
  let all;
  try { all = listReports(gh).filter((a) => !a.expired); } catch (e) {
    return { newest: { run: null, generatedAt: null, attempt: null, state: 'missing', readFailed: true, why: `the report listing failed: ${String(e?.message ?? e).split('\n')[0]}` }, judged: null };
  }
  let newest = null;
  // Every report newer than the judged complete one proves a floor; the gate names the highest.
  let floor = null;
  let stops;
  for (const a of all.slice(0, candidates)) {
    let report = null;
    try { report = JSON.parse(downloadReport(a, gh)); } catch { /* unreadable: not complete */ }
    const c = classifyReport(report, bounds);
    if (report && !reportComplete(report)) floor = maxBounds(floor, lowerBounds(report));
    if (report && stops === undefined) stops = report.stops ?? {};
    // The stops are those of the newest report that could be read, whatever its state (E20,
    // E21): it carried every breach forward, kept what it could not re-measure and cleared only
    // on evidence. An unreadable report is skipped, never taken as having none.
    newest ??= { run: a.workflow_run.id, generatedAt: report?.generatedAt ?? a.created_at, attempt: report?.attempt ?? 1, firstTryAt: report?.firstTryAt ?? report?.generatedAt ?? null, stops: null, floor: null, ...(report ? c : { state: 'missing', readFailed: true, why: `the report of run ${a.workflow_run.id} could not be read` }) };
    newest.floor = floor;
    newest.stops = stops ?? null;
    if (reportComplete(report)) return { newest, judged: { run: a.workflow_run.id, generatedAt: report.generatedAt, report } };
  }
  return { newest: newest ?? { run: null, generatedAt: null, attempt: null, state: 'missing', why: 'no live weekly growth report has been published on main' }, judged: null };
}


/**
 * The file the capacity line reads: the judged report with a `gate` record, or none. The newest
 * report's stops, when it was read, are the gate's (Rule E21).
 */
export function gateFile(out, picked) {
  const gate = { newest: picked.newest, judgedOn: picked.judged ? { run: picked.judged.run, generatedAt: picked.judged.generatedAt } : null };
  writeFileSync(out, `${JSON.stringify(picked.judged ? { ...picked.judged.report, gate } : { none: true, gate })}\n`);
}

/** A re-run waits this long after the try before it, so the two never share the token's hourly API limit. */
export const RERUN_GAP_MINUTES = 65;
/** Re-runs happen within a day of the week's first try: past this, a still-partial report is alarmed, not re-run. */
export const RERUN_WINDOW_HOURS = 24;
export const REPORT_ISSUE = 'Growth report not complete';

/**
 * What to do about the newest report, run after every landing. Pure.
 * - complete: close the alarm.
 * - partial with tries left, within a day of it: re-run it (once the gap has passed and no run is
 *   under way); no alarm yet.
 * - partial with no tries left, stale or missing: one alarm for that report.
 */
export function healthAction({ newest, judgedOn = null, now, running = false }) {
  if (newest.state === 'complete') return { kind: 'close' };
  // This check could not read the report: a failure of the check, not a bad report. The next landing reads again.
  if (newest.readFailed) return { kind: 'wait', why: newest.why };
  const waited = (Date.parse(now) - Date.parse(newest.generatedAt)) / 60_000;
  const sinceFirst = (Date.parse(now) - Date.parse(newest.firstTryAt ?? newest.generatedAt)) / 60_000;
  if (newest.state === 'partial' && (newest.attempt ?? 1) < MAX_ATTEMPTS && sinceFirst <= RERUN_WINDOW_HOURS * 60) {
    if (running) return { kind: 'wait', why: 'a re-run is already under way' };
    if (!(waited >= RERUN_GAP_MINUTES)) return { kind: 'wait', why: `the re-run waits ${RERUN_GAP_MINUTES} minutes after try ${newest.attempt ?? 1} for the API limit` };
    return { kind: 'rerun', attempt: (newest.attempt ?? 1) + 1 };
  }
  const key = `<!-- growth-report: ${newest.run ?? 'none'} ${newest.state} -->`;
  const tries = newest.state === 'partial' ? ` after ${newest.attempt ?? 1} ${(newest.attempt ?? 1) === 1 ? 'try' : 'tries'}` : '';
  const judged = judgedOn ? `The capacity line judges pull requests against the newest complete report, run ${judgedOn.run} (${String(judgedOn.generatedAt).slice(0, 10)}), at its normal line; no pull request is refused because of this report.` : 'No complete report exists, so the capacity line judges pull requests against the frozen measurement in scripts/growth-ceilings.json at its normal line, each on its own cost; no pull request is refused because of this.';
  const body = [
    key,
    `The newest weekly growth report is **${newest.state}**${tries}: ${newest.why}.${newest.run ? ` Run: https://github.com/${REPO}/actions/runs/${newest.run}.` : ''}`,
    '',
    judged,
    '',
    'What to do: find why the report is not complete (the run\'s step summary names it), fix that, then run weekly-audit by hand. This issue closes itself after a landing once the newest report is complete.',
  ].join('\n');
  return { kind: 'alarm', key, body };
}

/**
 * Which week a run measures, so it carries from the report before that week (never from the
 * week itself, which would compare the week's timing with itself). A run while the newest report
 * is partial and its week's first try is under six days old is another try of that week: it carries from the report
 * before that week's first try. A re-run dispatched by `health` says its own try. Otherwise a
 * new week: carry from the newest report. Pure.
 */
export function weekOf(newest, now, rerunAttempt = null) {
  // Unread is unknown, never a new week: a new week would carry from this week's own try.
  if (newest?.readFailed) return { needed: false, failed: true, attempt: rerunAttempt ?? 1, firstTryAt: null };
  const first = newest?.firstTryAt ?? newest?.generatedAt ?? '';
  const age = (Date.parse(now) - Date.parse(first)) / DAY;
  const retry = rerunAttempt != null || (newest?.state === 'partial' && age < 6);
  if (!retry) return { needed: true, attempt: 1, firstTryAt: null };
  if (rerunAttempt != null && !rerunStillNeeded(newest, rerunAttempt)) return { needed: false, attempt: rerunAttempt, firstTryAt: null };
  return { needed: true, attempt: rerunAttempt ?? (newest.attempt ?? 1) + 1, firstTryAt: first };
}

/**
 * What another try of a week carries from: timing and samples from the report before the week,
 * so the week is never compared with itself; breaches and stops from the week's newest try, so a
 * breach an earlier try found is carried, never dropped without evidence (Rule E20). Pure.
 */
export function previousForTry(before, tried) {
  // A first week has nothing before it: the try's own date stands in, so no "missing week" is invented.
  return { ...(before ?? {}), generatedAt: before?.generatedAt ?? tried?.generatedAt, breaches: tried?.breaches ?? [], stops: tried?.stops ?? {}, openStarts: { ...(before?.openStarts ?? {}), ...(tried?.openStarts ?? {}) } };
}

/** In a re-run (try `attempt`): whether the newest report is still the partial try before it. Pure. */
export function rerunStillNeeded(newest, attempt) {
  return newest.state === 'partial' && (newest.attempt ?? 1) === attempt - 1 && attempt <= MAX_ATTEMPTS;
}

/** Raise, keep or close the report alarm: one notification per bad report, never one per landing. */
export function reportAlarm(action, login, gh = withRetries(ghRun)) {
  if (action.kind !== 'alarm' && action.kind !== 'close') return 'no alarm';
  const found = findIssue(REPORT_ISSUE, gh);
  if (action.kind === 'close') {
    if (!found) return 'no report alarm open';
    gh(['api', '-X', 'POST', `repos/${REPO}/issues/${found.number}/comments`, '-f', 'body=The newest weekly growth report is complete again; closing.']);
    gh(['api', '-X', 'PATCH', `repos/${REPO}/issues/${found.number}`, '-f', 'state=closed']);
    return `closed #${found.number}`;
  }
  // The same bad report already alarmed: nothing new to say, and nobody is notified again.
  if (found && String(found.body ?? '').includes(action.key)) return `#${found.number} already names this report`;
  if (found) {
    gh(['api', '-X', 'PATCH', `repos/${REPO}/issues/${found.number}`, '-f', `body=${action.body}`]);
    // A new bad report on an open alarm: one comment, which notifies the assignee once.
    gh(['api', '-X', 'POST', `repos/${REPO}/issues/${found.number}/comments`, '-f', `body=${action.body.split('\n')[1]}`]);
    return `updated #${found.number}; ${routeOrWarn(found.number, { login, repo: REPO, gh })}`;
  }
  const made = JSON.parse(gh(['api', '-X', 'POST', `repos/${REPO}/issues`, '-f', `title=${REPORT_ISSUE}`, '-f', `body=${action.body}`]));
  return `opened #${made.number}; ${routeOrWarn(made.number, { login, repo: REPO, gh })}`;
}

/** Whether a weekly-audit run is queued or running on main, so a re-run is never started twice. */
function auditRunning(gh) {
  for (const status of ['queued', 'in_progress']) {
    const body = JSON.parse(gh(['api', '-X', 'GET', `repos/${REPO}/actions/workflows/weekly-audit.yml/runs?branch=main&status=${status}&per_page=1`]));
    if ((body.total_count ?? 0) > 0) return true;
  }
  return false;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  const value = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  if (command === 'fetch' && args.includes('--newest')) {
    // The newest report whatever its state: last week's breaches and stops to carry forward.
    const ceilings = JSON.parse(readFileSync(path.join(ROOT, 'scripts', 'growth-ceilings.json'), 'utf8'));
    const got = fetchLatest(value('--out') ?? 'growth-report.json', undefined, ceilings.reportRestart ?? null, value('--before') || null);
    console.log(got ? `growth report from weekly-audit run ${got.run} -> ${got.file}` : 'no published growth report found');
  } else if (command === 'fetch') {
    // What the capacity line judges against: the newest complete report.
    const ceilings = JSON.parse(readFileSync(path.join(ROOT, 'scripts', 'growth-ceilings.json'), 'utf8'));
    const picked = gateReport({ ceilings, now: value('--now') ?? new Date().toISOString() });
    gateFile(value('--out') ?? 'growth-report.json', picked);
    const n = picked.newest;
    console.log(`newest growth report: ${n.run ? `run ${n.run}` : 'none'}, ${n.state}${n.why ? ` (${n.why})` : ''}; judged on ${picked.judged ? `run ${picked.judged.run}` : 'the frozen seed in growth-ceilings.json'}`);
    if (n.state !== 'complete') console.log(`::warning title=Growth report::the newest weekly growth report is ${n.state}; pull requests are judged against ${picked.judged ? `the newest complete report (run ${picked.judged.run})` : 'the frozen seed'} and the owner alarm is raised after landing`);
  } else if (command === 'health') {
    // After each landing (post-land.yml) and after each report (weekly-audit.yml): re-run a
    // partial report while tries are left, otherwise alarm the owner once about the bad report.
    const ceilings = JSON.parse(readFileSync(path.join(ROOT, 'scripts', 'growth-ceilings.json'), 'utf8'));
    const now = value('--now') ?? new Date().toISOString();
    const gh = withRetries(ghRun);
    const picked = gateReport({ ceilings, now, gh });
    if (args.includes('--week')) {
      // Before a report is collected: which week it measures, and whether a re-run is still needed.
      const rerun = value('--rerun-attempt') ? Number(value('--rerun-attempt')) : null;
      const week = weekOf(picked.newest, now, rerun);
      console.log(`${rerun ? `re-run try ${rerun}` : 'run'}: ${week.needed ? `try ${week.attempt}${week.firstTryAt ? `, carrying from the report before ${week.firstTryAt}` : ', a new week'}` : 'not needed, the newest report has moved on'}`);
      if (week.failed) {
        // No report is published from an unknown week: the run fails, and the report's age alarms the owner.
        console.log(`::error title=Weekly growth report::the newest report could not be read (${picked.newest.why}), so this run cannot tell which week it measures`);
        process.exit(1);
      }
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `needed=${week.needed}\nattempt=${week.attempt}\nfirst_try=${week.firstTryAt ?? ''}\n`);
      process.exit(0);
    }
    let running = false;
    if (picked.newest.state === 'partial') { try { running = auditRunning(gh); } catch { running = true; } }
    const action = healthAction({ newest: picked.newest, judgedOn: picked.judged, now, running });
    console.log(`newest growth report: ${picked.newest.run ? `run ${picked.newest.run}` : 'none'}, ${picked.newest.state}; ${action.kind}${action.why ? ` (${action.why})` : ''}`);
    // The re-run itself is dispatched by the workflow step (post-land.yml), from this output.
    if (action.kind === 'rerun' && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `rerun=${action.attempt}\n`);
    if (args.includes('--issue')) console.log(reportAlarm(action, alarmOwner(ceilings).login, gh));
  } else if (command === 'ages') {
    const ceilings = JSON.parse(readFileSync(path.join(ROOT, 'scripts', 'growth-ceilings.json'), 'utf8'));
    const ledgerFile = value('--ledger');
    // Starts the open alarm issue already records outlive a rewritten head.
    // An alarm issue that could not be read is unknown, never empty: rewriting it would drop the
    // lines of the PRs this run could not re-read.
    let existing = '';
    let existingRead = true;
    try { existing = findIssue(AGE_ISSUE)?.body ?? ''; } catch { existingRead = false; }
    let existingPhase = '';
    let phaseRead = true;
    if (ledgerFile) { try { existingPhase = findIssue(phaseIssueTitle(ledgerFile))?.body ?? ''; } catch { phaseRead = false; } }
    const result = ages({ ceilings, now: value('--now') ?? new Date().toISOString(), ledger: ledgerFile ? readFileSync(ledgerFile, 'utf8') : null, carried: carriedStarts(existing), existing, existingPhase });
    if (result.phaseBody !== undefined) {
      console.log(result.phaseBody || 'no plan phase past its age ceiling');
      // One issue per plan's ledger, so a run checking its own plan never closes another's alarm.
      // An issue that could not be read keeps its first dates: it is left as it was.
      if (args.includes('--issue') && phaseRead) console.log(rollingIssue(phaseIssueTitle(ledgerFile), result.phaseBody, alarmOwner(ceilings).login));
      if (!phaseRead) console.log('::warning title=Plan phase alarms::the open phase alarm issue could not be read; it is left as it was');
    }
    if (result.body === null || !existingRead) {
      console.log(`::warning title=Delivery age alarms::${existingRead ? `the open items could not all be read (${result.calls} API calls)` : 'the open alarm issue could not be read'}; the alarm issue is left as it was`);
      process.exit(1);
    }
    console.log(result.body || `no pull request past its age ceiling (${result.calls} API calls)`);
    if (args.includes('--issue')) console.log(rollingIssue(AGE_ISSUE, result.body, alarmOwner(ceilings).login));
  } else if (command === 'collect') {
    const ceilings = JSON.parse(readFileSync(path.join(ROOT, 'scripts', 'growth-ceilings.json'), 'utf8'));
    const previousFile = value('--previous');
    if (previousFile && !existsSync(previousFile)) {
      // Publishing without last week would reset every breach and drop every growth stop. Fail
      // instead: no artifact is published, the gate keeps reading the last good report, and its
      // age makes the missing week an owned failure.
      console.log(`::error title=Weekly growth report::last week's report (${previousFile}) could not be read; not publishing a report that would reset breaches and stops`);
      process.exit(1);
    }
    const read = previousFile ? JSON.parse(readFileSync(previousFile, 'utf8')) : null;
    let previous = read && !read.none ? read : null;
    // Another try of a week: timing and samples come from the report before the week (above), so
    // the week is never compared with itself; breaches and stops come from the newest try, so a
    // breach an earlier try found is carried, never dropped without evidence (Rule E20).
    const triedFile = value('--breaches-from');
    if (triedFile) {
      if (!existsSync(triedFile)) { console.log(`::error title=Weekly growth report::the week's newest try (${triedFile}) could not be read; not publishing a try that would drop its breaches`); process.exit(1); }
      previous = previousForTry(previous, JSON.parse(readFileSync(triedFile, 'utf8')));
    }
    const { report, markdown } = collect({ days: Number(value('--days') ?? 7), budget: Number(value('--budget') ?? 550), now: value('--now') ?? new Date().toISOString(), previous, clocksFile: value('--clocks'), ledgerFile: value('--ledger'), ceilings, attempt: Number(value('--attempt') ?? 1), firstTryAt: value('--first-try') || null });
    measured(report.measurement.landings, 'landings in the growth window');
    console.log(markdown);
    if (value('--out')) writeFileSync(value('--out'), `${JSON.stringify(report, null, 2)}\n`);
    if (value('--summary')) appendFileSync(value('--summary'), `${markdown}\n`);
    if (args.includes('--issue')) console.log(rollingIssue(WEEKLY_ISSUE, report.breaches.length ? markdown : '', alarmOwner(ceilings).login));
  } else {
    console.error('usage: growth-report.mjs collect|ages|fetch|health [...] (see the header)');
    process.exit(2);
  }
}
