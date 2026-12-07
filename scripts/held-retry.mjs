#!/usr/bin/env node
// THE 30-MINUTE RETRY OF HELD MIGRATIONS (L7 of docs/work-specs/live-safe-migrations/spec.md, #3089).
//
//   node scripts/held-retry.mjs    # in Actions: writes run=true|false and standing=<json> to GITHUB_OUTPUT
//
// A live-path migration that finds a production on air is HELD by db-push, and post-land retries it
// only on the next landing, which can be days away. The retry workflow runs every 30 minutes, and
// this decides whether a tick has anything to do, so a tick with nothing held costs one small job
// and no production access (no token, no `production` deployment record).
//
// WHAT "PENDING" MEANS. In Actions, every db-push run ends with one line: `Migrations to retry`
// (RETRY_TITLE) when a later run may finish its work with nobody acting (files still held after a
// clean push, a lock it could not get, a project that did not answer), or `Migrations settled`
// otherwise (applied, up to date, refused, or a failed push: those need a person or nothing). So
// the newest run on main, by when it started (a landing's post-land, or an earlier tick, scheduled or
// dispatched by hand: the runs are listed by branch, never by event), says it:
//   - a retry line: run, and pass on the alarms it raised (`standing`);
//   - only settled lines (or post-land's "no token" notice): nothing to retry until a landing;
//   - a tick whose `held` job decided "nothing held" and so skipped its push: nothing;
//   - anything else says nothing (cancelled; a setup step failed before db-push ran; a tick that
//     backed off for a landing or whose `held` job failed): look one run further back.
// Nothing readable, or any error here: run anyway. db-push on an up-to-date project is a no-op, and
// a retry that silently stops is the failure this exists to prevent.
//
// A LANDING IN FLIGHT WINS. While a post-land run is queued or running, the tick does nothing: that
// run pushes the same files, and a tick queued behind it in the shared `post-land` concurrency group
// could cancel a landing's pending run.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { withRetries } from './gh-retry.mjs';
import { RETRY_TITLE, SETTLED_TITLE } from './migration-notices.mjs';

export const MIGRATE_JOB = 'Apply migrations';
export const GATE_JOB = 'Anything held';
export const DECISION_TITLE = 'Held retry decision';
/** post-land's own notice when the environment has no token: db-push never ran, and nothing will. */
const NO_TOKEN_TITLE = 'Migrations';
const LOOK_BACK = 8;
const BUSY = new Set(['queued', 'in_progress', 'waiting', 'pending', 'requested']);

/** The JSON messages of the annotations titled `title`; one that does not parse is null. */
function messages(annotations = [], title) {
  return annotations.filter((a) => a.title === title).map((a) => {
    try {
      const value = JSON.parse(a.message);
      return value && typeof value === 'object' ? value : null;
    } catch {
      return null;
    }
  });
}

/** The `Migrations to retry` lines among a job's annotations, parsed. An unreadable one still counts
 *  as something to retry, with no alarm. */
export function retryLines(annotations = []) {
  return messages(annotations, RETRY_TITLE).map((line) => line ?? { why: 'unreadable' });
}

/**
 * What one run says, or null when it says nothing. `migrate` is its migrate job, `{ conclusion,
 * annotations }`; `gate` is `{ annotations }` of a tick's `held` job, read only when the push was skipped. Pure.
 */
export function stateOf(migrate, gate = null) {
  if (!migrate) return null;
  if (migrate.conclusion === 'skipped') {
    return messages(gate?.annotations, DECISION_TITLE).some((d) => d?.reason === 'nothing') ? { pending: false, standing: [], why: 'the last tick found nothing held' } : null;
  }
  if (migrate.conclusion !== 'success' && migrate.conclusion !== 'failure') return null;
  const lines = retryLines(migrate.annotations);
  if (!lines.length) {
    const settled = (migrate.annotations ?? []).some((a) => a.title === SETTLED_TITLE || a.title === NO_TOKEN_TITLE);
    return settled ? { pending: false, standing: [], why: 'the last push left nothing to retry' } : null;
  }
  const standing = lines.filter((l) => typeof l.ref === 'string' && typeof l.alarm === 'string').map(({ ref, alarm }) => ({ ref, alarm }));
  const what = lines.map((l) => `${l.ref ?? '?'}: ${l.why}${l.held?.length ? ` ${l.held.join(',')}` : ''}`).join('; ');
  return { pending: true, standing, why: `the last push left work to retry (${what})` };
}

/** The first run, newest first, whose migrate job says something. Pure. */
export function previousState(runs) {
  for (const run of runs) {
    const state = run && stateOf(run.migrate, run.gate);
    if (state) return state;
  }
  return { pending: true, standing: [], why: 'no recent run says whether anything is held, so retry' };
}

/** Whether this tick pushes, and the alarms db-push may treat as already raised. Pure. */
export function decide({ state, landingBusy }) {
  if (landingBusy) return { run: false, reason: 'busy', standing: [], why: 'a landing\'s post-land run is queued or running; it retries the same files' };
  return { run: state.pending, reason: state.pending ? 'pending' : 'nothing', standing: state.pending ? state.standing : [], why: state.why };
}

/** `gh api`, with a 5xx or a dropped connection asked again (gh-retry.mjs): a blip otherwise reads
 *  as "could not tell", and the tick would push for nothing. */
const gh = withRetries((path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true })));

/** Read GitHub and decide. Any error decides "run". */
export function readAndDecide(repo, { api = gh, self = '' } = {}) {
  try {
    const landings = api(`repos/${repo}/actions/workflows/post-land.yml/runs?branch=main&event=push&per_page=${LOOK_BACK}`).workflow_runs ?? [];
    const landingBusy = landings.some((r) => BUSY.has(r.status));
    if (landingBusy) return decide({ state: null, landingBusy });
    const ticks = api(`repos/${repo}/actions/workflows/held-retry.yml/runs?branch=main&per_page=${LOOK_BACK}`).workflow_runs ?? [];
    // By when each run started: a re-run of an old job moves its updated_at, not this.
    const done = [...landings, ...ticks]
      .filter((r) => r.status === 'completed' && String(r.id) !== String(self))
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .slice(0, LOOK_BACK);
    const annotations = (job) => api(`repos/${repo}/check-runs/${job.id}/annotations?per_page=100`);
    const runs = (function* () {
      for (const run of done) {
        const jobs = api(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`).jobs ?? [];
        const job = jobs.find((j) => j.name === MIGRATE_JOB);
        if (!job) { yield null; continue; }
        const read = job.conclusion === 'success' || job.conclusion === 'failure';
        const gate = job.conclusion === 'skipped' ? jobs.find((j) => j.name === GATE_JOB) : null;
        yield {
          migrate: { conclusion: job.conclusion, annotations: read ? annotations(job) : [] },
          gate: gate ? { annotations: annotations(gate) } : null,
        };
      }
    })();
    return decide({ state: previousState(runs), landingBusy: false });
  } catch (error) {
    return { run: true, reason: 'error', standing: [], why: `could not read the earlier runs (${error instanceof Error ? error.message.split('\n')[0] : error}), so retry` };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const decision = readAndDecide(process.env.GH_REPO || process.env.GITHUB_REPOSITORY || '', { self: process.env.GITHUB_RUN_ID });
  console.log(`${decision.run ? 'Retrying' : 'Nothing to retry'}: ${decision.why}.`);
  if (decision.standing.length) console.log(`Alarms already raised: ${decision.standing.map((s) => `${s.ref} (${s.alarm})`).join('; ')}`);
  // Read back by the next tick: only "nothing" lets it stop without looking further.
  if (process.env.GITHUB_ACTIONS === 'true') console.log(`::notice title=${DECISION_TITLE}::${JSON.stringify({ run: decision.run, reason: decision.reason })}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${decision.run}\nstanding=${JSON.stringify(decision.standing)}\n`);
}
