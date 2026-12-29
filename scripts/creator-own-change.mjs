// Usage: node scripts/creator-own-change.mjs <workflow file>
//
// GitHub starts a workflow of Creator for a push when a file of its `paths` changed since the last push. For a new
// branch, or one that just merged main in, that counts everything others landed on main as well. This looks at the
// branch's own change, from where it left main, and writes `untouched=true` when none of the listed files is in it.
// Anything it cannot tell writes `untouched=false`, and the workflow runs.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The `paths` of `on: push:` as git pathspecs. */
export function pathsOf(workflow) {
  const lines = workflow.split(/\r?\n/);
  const start = lines.indexOf('    paths:');
  if (start < 0) return [];
  const paths = [];
  for (const line of lines.slice(start + 1)) {
    const path = line.match(/^ {6}- '(.*)'$/)?.[1];
    if (path) paths.push(path.startsWith('!') ? `:(exclude,glob)${path.slice(1)}` : `:(glob)${path}`);
    else if (!/^\s*(#.*)?$/.test(line)) break;
  }
  return paths;
}

export function untouched(file, { cwd = process.cwd(), main = 'origin/main' } = {}) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    const paths = pathsOf(git('show', `HEAD:${file}`));
    if (!paths.length) return false;
    return git('diff', '--name-only', '--no-renames', git('merge-base', main, 'HEAD'), 'HEAD', '--', ...paths) === '';
  } catch (error) {
    console.log(`No answer, so everything runs: ${error.message}`);
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const answer = untouched(process.argv[2]);
  console.log(answer ? '::notice::This branch changes nothing that this workflow tests. Nothing else runs.' : 'This branch changes what this workflow tests.');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `untouched=${answer}\n`);
}
