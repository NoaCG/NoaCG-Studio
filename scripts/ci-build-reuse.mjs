#!/usr/bin/env node
// SHOULD MAIN'S PUSH RUN BUILD AGAIN? An A/B experiment, owner-approved 2026-12-22
// (docs/work-specs/cicd-followup/evidence/build-reuse-experiment.md, Rules R1-R8).
//
//   node scripts/ci-build-reuse.mjs      (ci.yml's Build job, first step after checkout)
//
// The merge queue runs ci.yml on the exact commit main then receives, so on a push to main the
// Build job tests a SHA whose Build already ran. For half of main's commits (the last hex digit of
// the SHA is even) this step looks for that merge-group run and, when its `Build` job really built
// and passed on the same SHA, says so; ci.yml then skips the rest of the job. The other half always
// builds, as the concurrent control. `CI_REUSE_MAIN_BUILD=off` (a repository variable) turns reuse
// off. ci.yml, not this script, keeps every event but a push to main building (R1).
//
// IT FAILS TOWARD BUILDING. Anything short of an exact SHA match with a completed, successful
// Build whose build step passed (no run, a red, skipped or unfinished Build, an API error, a
// missing token) builds in full, and the script exits 0 whatever happens: ci.yml also marks the
// step continue-on-error, and an unset output builds. It never retries or waits.
//
// On every event it writes one `Build reuse` notice (R6, R7): the decision, why, the checked-out
// commit's tree and parents, and the source run. Annotations can be read back through the API,
// which is how the experiment is measured and its stop rule checked.
//
// Reads (env): GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_SHA, GH_REPO or GITHUB_REPOSITORY,
// REUSE_SWITCH (the variable). Writes: GITHUB_OUTPUT (`reused`), GITHUB_STEP_SUMMARY.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BUILD_JOB = 'Build';
export const BUILD_STEP = 'Build (typecheck + lint + bundle)';

/** R2: the reuse half is a SHA whose last hex digit is even. */
export const inReuseHalf = (sha) => /^[0-9a-f]{40}$/.test(sha ?? '') && /[02468ace]$/.test(sha);

/** R1-R3: may this run reuse at all? Pure. */
export function eligibility({ event, ref, sha, killSwitch }) {
  if (event !== 'push' || ref !== 'refs/heads/main') return { eligible: false, reason: 'not-main-push' };
  if (String(killSwitch ?? '').trim().toLowerCase() === 'off') return { eligible: false, reason: 'switched-off' };
  if (!inReuseHalf(sha)) return { eligible: false, reason: 'control-half' };
  return { eligible: true, reason: '' };
}

/** R4: did this job really build, and pass? */
const builtGreen = (job) => job.status === 'completed' && job.conclusion === 'success'
  && (job.steps ?? []).some((s) => s?.name === BUILD_STEP && s.conclusion === 'success');

/** R4: the newest merge-group run on exactly this SHA whose one `Build` job built and passed, as { run, job }, or null. */
export function findSource(sha, runs, jobsOf) {
  const candidates = (runs ?? [])
    .filter((r) => r?.event === 'merge_group' && r?.head_sha === sha)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  for (const run of candidates) {
    const builds = (jobsOf(run.id) ?? []).filter((j) => j?.name === BUILD_JOB);
    if (builds.length === 1 && builtGreen(builds[0])) return { run, job: builds[0] };
  }
  return null;
}

// A stalled API call must not hold the job: past 30 s it throws, which builds (R5).
const gh = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, windowsHide: true }));

/** The whole decision. Never throws: any error builds (R5). */
export function decide(env, { api = gh } = {}) {
  const sha = env.GITHUB_SHA ?? '';
  const { eligible, reason } = eligibility({ event: env.GITHUB_EVENT_NAME, ref: env.GITHUB_REF, sha, killSwitch: env.REUSE_SWITCH });
  if (!eligible) return { reused: false, reason };
  const repo = env.GH_REPO || env.GITHUB_REPOSITORY;
  try {
    const runs = api(`repos/${repo}/actions/workflows/ci.yml/runs?event=merge_group&head_sha=${sha}&per_page=20`).workflow_runs;
    const found = findSource(sha, runs, (id) => api(`repos/${repo}/actions/runs/${id}/jobs?per_page=100`).jobs);
    if (!found) return { reused: false, reason: 'no-green-build' };
    const { run, job } = found;
    return { reused: true, reason: 'reused', source: { run: run.id, attempt: run.run_attempt ?? 1, sha: run.head_sha, job: job.id, url: run.html_url || `https://github.com/${repo}/actions/runs/${run.id}` } };
  } catch (error) {
    return { reused: false, reason: 'api-error', error: error instanceof Error ? error.message.split('\n')[0] : String(error) };
  }
}

/** R6, R7: the one machine-readable line, on both outcomes. Pure. */
export function annotation({ reused, reason, source }, { commit, tree, parents }) {
  const fields = { decision: reused ? 'reuse' : 'build', reason, commit, tree, parents, source_run: source?.run ?? '', source_attempt: source?.attempt ?? '', source_sha: source?.sha ?? '', source_job: source?.job ?? '' };
  return `::notice title=Build reuse::${Object.entries(fields).map(([k, v]) => `${k}=${v}`).join(' ')}`;
}

/** The checked-out commit, its tree and parents (comma-separated), or `unreadable`. */
function identity() {
  try {
    const [commit, tree, ...parents] = execFileSync('git', ['log', '-1', '--format=%H %T %P', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim().split(/\s+/);
    return { commit, tree, parents: parents.join(',') };
  } catch {
    return { commit: 'unreadable', tree: 'unreadable', parents: 'unreadable' };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const write = (file, text) => { if (file) { try { appendFileSync(file, text); } catch { /* a summary is not worth failing for */ } } };
  const id = identity();
  const verdict = decide(process.env);
  console.log(annotation(verdict, id));
  const why = verdict.reused ? `reused the merge-group Build that passed on this commit, ${verdict.source.url}` : `runs in full (${verdict.reason}${verdict.error ? `: ${verdict.error}` : ''})`;
  write(process.env.GITHUB_STEP_SUMMARY, `Build ${why}.\n\nChecked out ${id.commit}: tree ${id.tree}, parents ${id.parents || 'none'}.\n`);
  // R5: the last write, after the whole decision.
  if (verdict.reused) write(process.env.GITHUB_OUTPUT, 'reused=true\n');
}
