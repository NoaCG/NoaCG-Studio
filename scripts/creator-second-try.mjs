#!/usr/bin/env node
// ONE ISSUE PER PLACE WHERE CREATOR'S WINDOW TEST NEEDED A SECOND TRY (creator.yml).
//
//   TOLD='{"Windows-window":"{…}"}' node scripts/creator-second-try.mjs
//
// The second try lets a landing go on (creator/test/walks.mjs), so without this nobody would hear of
// the first one. Each time is written down: as a new issue, or as a comment on the open one of the
// same place.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BOT = 'github-actions[bot]';
const fence = (text) => ['```', String(text).replaceAll('```', "'''"), '```'].join('\n');

/** What the walks told: the outputs of the job, one for each machine that needed a second try. */
export const toldIn = (outputs) => Object.values(outputs ?? {}).filter(Boolean).map((one) => JSON.parse(one));

/** What to write for one of them. `issues` are the open ones. Pure. */
export function plan({ walk, step, error, os }, issues, run) {
  const title = `Creator's window test needed a second try after "${step}" (${walk}, ${os})`;
  const once = [`Run: ${run}`, '', fence(error)].join('\n');
  const open = issues.find((one) => one.title === title && one.user?.login === BOT);
  if (open) return { path: `issues/${open.number}/comments`, body: { body: `Once more.\n\n${once}` } };
  return { path: 'issues', body: { title, labels: ['area: ci', 'type: bug'], body: [
    `\`creator/test/${walk}.mjs\` stopped after "${step}" and went through when it ran again, so the landing went on. That is a fault of the window or of the test, and it can stop a landing when it comes twice.`,
    '', once, '', 'The pictures of both tries are with the run for seven days. Each further time is a comment here. Close this once it is repaired.',
  ].join('\n') } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repo = process.env.GITHUB_REPOSITORY;
  const run = `${process.env.GITHUB_SERVER_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  const gh = (args, input) => JSON.parse(execFileSync('gh', ['api', ...args], { encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024, windowsHide: true }));
  for (const told of toldIn(JSON.parse(process.env.TOLD))) {
    const issues = gh(['--paginate', '--slurp', `repos/${repo}/issues?state=open&creator=${encodeURIComponent(BOT)}&per_page=100`]).flat();
    const { path: where, body } = plan(told, issues, run);
    console.log(gh(['-X', 'POST', `repos/${repo}/${where}`, '--input', '-'], JSON.stringify(body)).html_url);
  }
}
