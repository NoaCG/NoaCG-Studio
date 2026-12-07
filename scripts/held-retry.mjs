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
// WHAT "PENDING" MEANS. db-push leaves one `Migrations to retry` notice (RETRY_TITLE) whenever a later
// run may finish its work with nobody acting: files still held, a lock it could not get, a project
// that did not answer. A refusal, a drifted ledger and a clean push leave none: they need a person,
// or nothing. So the newest run that pushed (a landing's post-land, or an earlier retry) says it:
//   - its migrate job left that notice: run, and pass on the alarms it raised (`standing`);
//   - it pushed and left none: nothing to retry until the next landing;
//   - it was a retry tick that skipped its push: that tick already found nothing, so nothing;
//   - cancelled, or no migrate job: look one run further back.
// Runs are ordered by when they finished, so a landing that finishes after a tick decides.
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

import { RETRY_TITLE } from './db-push.mjs';

export const MIGRATE_JOB = 'Apply migrations';
const LOOK_BACK = 8;
const BUSY = new Set(['queued', 'in_progress', 'waiting', 'pending', 'requested']);

/** The `Migrations to retry` lines among a job's annotations, parsed. An unreadable one still counts
 *  as something to retry, with no alarm. */
export function retryLines(annotations = []) {
  return annotations
    .filter((a) => a.title === RETRY_TITLE)
    .map((a) => {
      try {
        const line = JSON.parse(a.message);
        return line && typeof line === 'object' ? line : { why: 'unreadable' };
      } catch {
        return { why: 'unreadable' };
      }
    });
}

/**
 * What one run's migrate job says, or null when it says nothing (cancelled, still running, absent).
 * `migrate` is `{ conclusion, annotations }`. Pure.
 */
export function stateOf(migrate) {
  if (!migrate) return null;
  if (migrate.conclusion === 'skipped') return { pending: false, standing: [], why: 'the last retry found nothing held' };
  if (migrate.conclusion !== 'success' && migrate.conclusion !== 'failure') return null;
  const lines = retryLines(migrate.annotations);
  if (!lines.length) return { pending: false, standing: [], why: 'the last push left nothing to retry' };
  const standing = lines.filter((l) => typeof l.ref === 'string' && typeof l.alarm === 'string').map(({ ref, alarm }) => ({ ref, alarm }));
  const what = lines.map((l) => `${l.ref ?? '?'}: ${l.why}${l.held?.length ? ` ${l.held.join(',')}` : ''}`).join('; ');
  return { pending: true, standing, why: `the last push left work to retry (${what})` };
}

/** The first run, newest first, whose migrate job says something. Pure. */
export function previousState(migrates) {
  for (const m of migrates) {
    const state = stateOf(m);
    if (state) return state;
  }
  return { pending: true, standing: [], why: 'no recent run says whether anything is held, so retry' };
}

/** Whether this tick pushes, and the alarms db-push may treat as already raised. Pure. */
export function decide({ state, landingBusy }) {
  if (landingBusy) return { run: false, standing: [], why: 'a landing\'s post-land run is queued or running; it retries the same files' };
  return { run: state.pending, standing: state.pending ? state.standing : [], why: state.why };
}

function gh(path) {
  return JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true }));
}

/** Read GitHub and decide. Any error decides "run". */
export function readAndDecide(repo, { api = gh, self = '' } = {}) {
  try {
    const landings = api(`repos/${repo}/actions/workflows/post-land.yml/runs?branch=main&event=push&per_page=${LOOK_BACK}`).workflow_runs ?? [];
    const landingBusy = landings.some((r) => BUSY.has(r.status));
    if (landingBusy) return decide({ state: null, landingBusy });
    const ticks = api(`repos/${repo}/actions/workflows/held-retry.yml/runs?branch=main&per_page=${LOOK_BACK}`).workflow_runs ?? [];
    const done = [...landings, ...ticks]
      .filter((r) => r.status === 'completed' && String(r.id) !== String(self))
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
      .slice(0, LOOK_BACK);
    const migrates = (function* () {
      for (const run of done) {
        const job = (api(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`).jobs ?? []).find((j) => j.name === MIGRATE_JOB);
        if (!job) { yield null; continue; }
        const read = job.conclusion === 'success' || job.conclusion === 'failure';
        yield { conclusion: job.conclusion, annotations: read ? api(`repos/${repo}/check-runs/${job.id}/annotations?per_page=100`) : [] };
      }
    })();
    return decide({ state: previousState(migrates), landingBusy: false });
  } catch (error) {
    return { run: true, standing: [], why: `could not read the earlier runs (${error instanceof Error ? error.message.split('\n')[0] : error}), so retry` };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const decision = readAndDecide(process.env.GH_REPO || process.env.GITHUB_REPOSITORY || '', { self: process.env.GITHUB_RUN_ID });
  console.log(`${decision.run ? 'Retrying' : 'Nothing to retry'}: ${decision.why}.`);
  if (decision.standing.length) console.log(`Alarms already raised: ${decision.standing.map((s) => `${s.ref} (${s.alarm})`).join('; ')}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${decision.run}\nstanding=${JSON.stringify(decision.standing)}\n`);
}
