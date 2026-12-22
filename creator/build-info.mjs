import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const cwd = resolve(import.meta.dirname, '..');
function git(...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}
export function identify() {
  let commit = null,
    clean = false;
  try {
    commit = git('rev-parse', '--verify', 'HEAD');
    clean = git('status', '--porcelain', '--untracked-files=normal') === '';
  } catch {
    // Source archives can still run local development builds.
  }
  const hash = (file) =>
    createHash('sha256')
      .update(readFileSync(resolve(cwd, file)))
      .digest('hex');
  return {
    commit,
    clean,
    revision: commit ? commit.slice(0, 12) + (clean ? '' : ' (modified)') : 'unversioned',
    buildNode: process.version,
    studioLock: hash('package-lock.json'),
    cliLock: hash('cli/package-lock.json'),
  };
}
