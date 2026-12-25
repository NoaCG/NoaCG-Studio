#!/usr/bin/env node
// ONE ISSUE PER GROWTH LIMIT THAT MAIN IS OVER, after each landing (post-land.yml).
//
//   node scripts/growth-note-issues.mjs           # print what would be written
//   node scripts/growth-note-issues.mjs --issue   # write it
//
// Growth limits warn and do not stop a landing (scripts/growth-note.mjs). This makes the warning
// reach someone: the weekly CI check reads the open issues labelled `growth-note`. Three sources:
//
//   - a check that reads the files on main is run again here; its issue says what is over now, and
//     closes when nothing is;
//   - a raised test time limit is read from the last landings' diffs and recorded once each,
//     because older tests above the ceiling are not news;
//   - the agent tool's description needs the built CLI, so its note is read from the annotations of
//     this commit's checks. No note there proves nothing (the step may not have run), so that
//     issue is closed by hand, as the test time limit's is.
//
// A source that cannot be read leaves its issue as it is.
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { issueNumber, makeReader, trustedAuthor } from './alarm-owner.mjs';
import { landedPrs, MERGES } from './capacity-repay.mjs';
import { longTests, readDiff } from './check-e2e-protection.mjs';
import { SUBJECTS, titleFor } from './growth-note.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = process.env.GH_REPO || process.env.GITHUB_REPOSITORY || 'NoaCG/NoaCG-Studio';
export const LABEL = 'growth-note';
/** GitHub reads per run: the issue listing, one check listing, and the annotations of a few checks. */
export const CALLS = 20;
const RECORDED = /<!-- growth-note: #(\d+) -->/g;

/** The notes in a check's plain output, by subject. Pure. */
export function notesIn(output) {
  const out = new Map();
  for (const line of String(output ?? '').split(/\r?\n/)) {
    const subject = Object.keys(SUBJECTS).find((s) => line.startsWith(`${titleFor(s)}: `));
    if (subject) out.set(subject, [...(out.get(subject) ?? []), line.slice(titleFor(subject).length + 2)]);
  }
  return out;
}

export function issueBody(subject, lines) {
  const byHand = !SUBJECTS[subject].check;
  return [
    'This is over a growth limit. The limit warns and does not stop a landing, and it has not been raised.',
    '',
    ...lines.map((l) => `- ${l}`),
    '',
    `Read by the weekly CI check. ${byHand ? 'Close it when it has been dealt with.' : 'It closes itself when main is back under the limit.'}`,
    '',
    'Kept by `node scripts/growth-note-issues.mjs` after each landing (post-land.yml).',
  ].join('\n');
}

/**
 * What to write. `current` maps a subject to its lines now, and holds only the subjects that could
 * be read; `landings` the raised test limits of recent landings ({ pr, text }), oldest first;
 * `issues` every labelled issue, open or closed. Pure.
 */
export function planIssues({ current, landings = [], issues }) {
  const actions = [];
  const write = (subject, open, lines) => {
    const body = issueBody(subject, lines);
    if (!open) actions.push({ kind: 'open', title: titleFor(subject), body });
    else if (String(open.body ?? '').replace(/\r\n/g, '\n').trim() !== body) actions.push({ kind: 'update', number: open.number, body });
  };
  for (const [subject, how] of Object.entries(SUBJECTS)) {
    const mine = issues.filter((i) => i.title === titleFor(subject));
    const open = mine.find((i) => i.state === 'open');
    if (how.landings) {
      const seen = new Set(mine.flatMap((i) => [...String(i.body ?? '').matchAll(RECORDED)].map((m) => Number(m[1]))));
      const fresh = landings.filter((l) => !seen.has(l.pr)).map((l) => `#${l.pr}: ${l.text} <!-- growth-note: #${l.pr} -->`);
      const kept = open ? String(open.body ?? '').split(/\r?\n/).filter((l) => l.startsWith('- ')).map((l) => l.slice(2)) : [];
      if (fresh.length) write(subject, open, [...kept, ...fresh]);
      continue;
    }
    if (!current.has(subject)) continue;
    const lines = current.get(subject);
    if (lines.length) write(subject, open, lines);
    else if (open && how.check) actions.push({ kind: 'close', number: open.number });
  }
  return actions;
}

/** Every labelled issue, open or closed. Throws when a page cannot be read: a partial list would open a duplicate. */
export function labelledIssues(reader, repo = REPO) {
  const all = [];
  for (let page = 1; ; page += 1) {
    const batch = reader.get(`repos/${repo}/issues?labels=${LABEL}&state=all&per_page=100&page=${page}`);
    if (!Array.isArray(batch)) throw new Error('the growth-note issues could not all be read: nothing is written rather than a duplicate opened');
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}

/** What each file check says about the checkout; a check that fails to run or fails is left out. */
export function currentNotes(run = (args) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: '' }, windowsHide: true })) {
  const current = new Map();
  const outputs = new Map();
  for (const [subject, { check }] of Object.entries(SUBJECTS)) {
    if (!check) continue;
    const key = check.join(' ');
    if (!outputs.has(key)) {
      const r = run([path.join(ROOT, 'scripts', check[0]), ...check.slice(1)]);
      if (r.status !== 0) console.log(`::warning title=Growth notes::${key} did not pass, so its issues stay as they are`);
      outputs.set(key, r.status === 0 ? notesIn(r.stdout) : null);
    }
    if (outputs.get(key)) current.set(subject, outputs.get(key).get(subject) ?? []);
  }
  return current;
}

/** The notes on a commit's checks, by subject; only subjects read from annotations. */
export function annotatedNotes(reader, sha, repo = REPO) {
  const out = new Map();
  const runs = reader.get(`repos/${repo}/commits/${sha}/check-runs?per_page=100`);
  for (const run of runs?.check_runs ?? []) {
    if (!run.output?.annotations_count) continue;
    for (const a of reader.get(`repos/${repo}/check-runs/${run.id}/annotations?per_page=50`) ?? []) {
      const subject = Object.keys(SUBJECTS).find((s) => SUBJECTS[s].annotation && a.title === titleFor(s));
      if (subject) out.set(subject, [a.message]);
    }
  }
  return out;
}

/** The test time limits each landing raised above the ceiling, oldest first. */
export function raisedLimits(git) {
  const landed = landedPrs(git('log', '--first-parent', `-${MERGES}`, '--format=%H%x09%s', 'HEAD'));
  return landed.reverse().flatMap(({ sha, pr }) => {
    const notes = longTests(readDiff(git('diff', '-M', `${sha}^1`, sha, '--', 'e2e')));
    return notes.length ? [{ pr, text: notes.join('; ') }] : [];
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  const reader = makeReader(CALLS);
  const issues = labelledIssues(reader);
  const current = new Map([...currentNotes(), ...annotatedNotes(reader, git('rev-parse', 'HEAD').trim())]);
  const actions = planIssues({ current, landings: raisedLimits(git), issues: issues.filter((i) => !i.pull_request && trustedAuthor(i)) });
  if (!actions.length) console.log('no growth note to write');
  const gh = (...a) => execFileSync('gh', ['api', ...a], { encoding: 'utf8', windowsHide: true });
  for (const a of actions) {
    console.log(`${a.kind} ${a.number ? `#${a.number}` : a.title}`);
    if (!process.argv.includes('--issue')) continue;
    if (a.kind === 'open') console.log(`#${issueNumber(gh('-X', 'POST', `repos/${REPO}/issues`, '-f', `title=${a.title}`, '-f', `body=${a.body}`, '-f', `labels[]=${LABEL}`))}`);
    else if (a.kind === 'update') gh('-X', 'PATCH', `repos/${REPO}/issues/${a.number}`, '-f', `body=${a.body}`);
    else gh('-X', 'PATCH', `repos/${REPO}/issues/${a.number}`, '-f', 'state=closed', '-f', 'state_reason=completed');
  }
}
