#!/usr/bin/env node
// WHAT MAIN'S CI SAID ABOUT ONE COMMIT, for deploy-on-green (docs/DEPLOYMENT.md, "Deploy on green").
//
//   node scripts/ci-gate.mjs <sha>                 # prints success | failure | pending | none (looks twice before none)
//   node scripts/ci-gate.mjs <sha> --wait 45       # waits up to 45 minutes while it is pending
//   node scripts/ci-gate.mjs <sha> --superseded    # prints true when that run cancelled itself for a newer landing, else false
//
// Vercel promotes a production build of main only once main's `Main green` check passes on that
// commit (the project's Deployment Checks), and ci.yml passes it exactly when the push run's
// `CI gate` did. deploy-verify asks this first, so it judges production only after the verdict
// that decides it: a green gate means production must serve the commit, a red one means
// production rightly stays on the last green build, which is CI's own alarm and not production's.
//
// "Main's CI" is the `push` run of ci.yml on that commit: the full suite that runs after the merge
// queue's run (docs/DEPLOYMENT.md, "The pipeline"). Its `CI gate` job decides, on its latest attempt
// (a re-run of failed jobs replaces the verdict). No push run yet reads `none`; a gate not finished,
// `pending`; any conclusion but success, `failure`. Reads only; exits 0 whatever it prints, and 2 when
// GitHub cannot be read.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runSuperseded } from './ci-failure-set.mjs';
import { sleepSync, withRetries } from './gh-retry.mjs';

export const GATE_JOB = 'CI gate';

/** The newest of ci.yml's push runs on a commit. */
const newestPush = (runs) => [...(runs ?? [])].filter((r) => r?.event === 'push').sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];

/** The verdict from ci.yml's push runs on one commit and the jobs of the newest one. Pure. */
export function gateState(runs, jobs = []) {
  const newest = newestPush(runs);
  if (!newest) return 'none';
  const gate = (jobs ?? []).find((j) => j?.name === GATE_JOB);
  if (!gate || gate.status !== 'completed') return 'pending';
  return gate.conclusion === 'success' ? 'success' : 'failure';
}

const gh = withRetries((path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true })));

const pushRuns = (repo, sha, api) => api(`repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&per_page=10`).workflow_runs ?? [];

/** Read GitHub once. */
export function readGate(repo, sha, { api = gh } = {}) {
  const runs = pushRuns(repo, sha, api);
  const newest = newestPush(runs);
  const jobs = newest ? api(`repos/${repo}/actions/runs/${newest.id}/jobs?per_page=100`).jobs ?? [] : [];
  return gateState(runs, jobs);
}

/**
 * Read once, and look again only at `none`. GitHub sometimes lists no runs for a commit whose run is
 * there: on 2026-12-25 it did so 36 seconds after the gate had passed, and raised a false alarm
 * (#4397). A gate takes minutes, so a run that was really missing cannot read `success` on the
 * second look; every other answer stands as first read.
 */
export function readGateAgain(repo, sha, { read = readGate, sleep = sleepSync, afterMs = 20_000 } = {}) {
  const state = read(repo, sha);
  if (state !== 'none') return state;
  sleep(afterMs);
  return read(repo, sha);
}

/** Did main's newest run on this commit cancel itself because a newer commit landed? */
export function gateSuperseded(repo, sha, { api = gh, superseded = runSuperseded } = {}) {
  const newest = newestPush(pushRuns(repo, sha, api));
  return Boolean(newest) && superseded(newest.id, { repo });
}

/** Read until the gate has a verdict or `minutes` pass. `none` waits too: the push run may not exist yet. */
export function waitForGate(repo, sha, minutes, { read = readGate, sleep = sleepSync, now = Date.now, everyMs = 30_000 } = {}) {
  const until = now() + minutes * 60_000;
  for (;;) {
    const state = read(repo, sha);
    if ((state !== 'pending' && state !== 'none') || now() >= until) return state;
    sleep(everyMs);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const [sha, flag, value] = process.argv.slice(2);
  const repo = process.env.GH_REPO || process.env.GITHUB_REPOSITORY || 'NoaCG/NoaCG-Studio';
  if (!/^[0-9a-f]{40}$/i.test(sha ?? '')) {
    console.error('usage: node scripts/ci-gate.mjs <sha> [--wait <minutes> | --superseded]');
    process.exit(2);
  }
  try {
    if (flag === '--superseded') console.log(gateSuperseded(repo, sha));
    else console.log(flag === '--wait' ? waitForGate(repo, sha, Number(value) || 0) : readGateAgain(repo, sha));
  } catch (error) {
    console.error(`Could not read main's CI for ${sha}: ${error instanceof Error ? error.message.split('\n')[0] : error}`);
    process.exit(2);
  }
}
