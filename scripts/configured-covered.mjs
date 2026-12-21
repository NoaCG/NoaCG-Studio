#!/usr/bin/env node
// gate: workflow configured-suite.yml
// IS TONIGHT'S CONFIGURED RUN ALREADY DONE? configured-suite.yml runs the whole suite on every
// landing and again on a daily cron. The cron tests main's newest commit, so on most nights it
// repeats the landing's run on the same commit. This says when that run stands for the cron's.
//
//   node scripts/configured-covered.mjs    # writes `covered=<run id>` to $GITHUB_OUTPUT, or nothing
//
// The nightly's rule (nightly.yml, `covered`; docs/work-specs/cicd-followup/evidence/land-3.md) for
// the configured suite. Covered means main's push run on this exact commit is complete, green on
// its first attempt, with its verdict job green, and started within MAX_AGE_HOURS. A run still going
// is waited for: one idle runner instead of four busy ones. Everything else runs the suite, an
// unreadable answer included, so a day with no landing still gets its run.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** An older landing run does not stand for tonight's: the cron covers the days nothing lands. */
export const MAX_AGE_HOURS = 12;
/** Inside the plan job's cap on a schedule (50 minutes), with room for the packing after it. */
export const WAIT_MINUTES = 40;
/** The job in configured-suite.yml that judges the merged report. */
export const VERDICT_JOB = 'Configured E2E (authenticated, local Supabase)';

/**
 * What the newest push run says about this commit. Pure.
 *
 * @param {{ run: object | null, jobs: object[] | null, now: number }} input `run` and `jobs` as the
 *   Actions API gives them; `jobs` is read only for a completed run.
 * @returns {{ state: 'covered' | 'wait' | 'run', why: string }}
 */
export function decide({ run, jobs, now }) {
  if (!run) return { state: 'run', why: 'main has no push run on this commit' };
  const name = `push run ${run.id}`;
  if (run.run_attempt !== 1) return { state: 'run', why: `${name} was re-run` };
  const hours = (now - Date.parse(run.created_at)) / 3_600_000;
  if (!(hours <= MAX_AGE_HOURS)) return { state: 'run', why: `${name} is older than ${MAX_AGE_HOURS} hours` };
  if (run.status !== 'completed') return { state: 'wait', why: `${name} is ${run.status}` };
  if (run.conclusion !== 'success') return { state: 'run', why: `${name} ended ${run.conclusion}` };
  const verdict = jobs?.find((j) => j.name === VERDICT_JOB)?.conclusion;
  if (verdict !== 'success') return { state: 'run', why: `${name} has no green verdict job (${verdict ?? 'not found'})` };
  return { state: 'covered', why: `${name} is green on this commit` };
}

/** Ask until the answer is not `wait`, or the wait is used up. `read` returns `{ run, jobs }`. */
export async function settle({ read, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const deadline = now() + WAIT_MINUTES * 60_000;
  for (;;) {
    let answer;
    let run = null;
    try {
      const got = read();
      run = got.run;
      answer = decide({ ...got, now: now() });
    } catch (error) {
      return { state: 'run', why: `GitHub could not be read (${String(error.message).split('\n')[0]})` };
    }
    if (answer.state !== 'wait') return { ...answer, ...(answer.state === 'covered' ? { id: run.id } : {}) };
    if (now() >= deadline) return { state: 'run', why: `${answer.why} after ${WAIT_MINUTES} minutes` };
    await sleep(60_000);
  }
}

function readPushRun({ repo, sha }) {
  const get = (route) => JSON.parse(execFileSync('gh', ['api', '-X', 'GET', `repos/${repo}/actions/${route}`], { encoding: 'utf8', timeout: 60_000, maxBuffer: 64 << 20 }));
  const { workflow_runs: runs } = get(`workflows/configured-suite.yml/runs?branch=main&event=push&head_sha=${sha}&per_page=10`);
  const run = [...runs].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
  return { run, jobs: run?.status === 'completed' ? get(`runs/${run.id}/jobs?per_page=100`).jobs : null };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha, GITHUB_OUTPUT: out } = process.env;
  const answer = await settle({ read: () => readPushRun({ repo, sha }) });
  if (answer.state === 'covered') {
    console.log(`::notice title=Configured suite::Not run again: ${answer.why}. https://github.com/${repo}/actions/runs/${answer.id}`);
    if (out) appendFileSync(out, `covered=${answer.id}\n`);
  } else {
    console.log(`::notice title=Configured suite::Running the whole suite: ${answer.why}.`);
  }
}
