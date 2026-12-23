#!/usr/bin/env node
// gate: build
// guards: package.json, package-lock.json, */package.json, */package-lock.json, cli/plugin-preview/**
//
// Would the npm that CI installs with accept every lockfile this branch changed?
//
// npm versions disagree about what a valid lockfile is. An `npm audit fix` by npm 11.6.2 pruned two
// optional peers from player-host/package-lock.json and its own `npm ci` accepted the result; CI's
// 11.19.0 refused it, and 26 checks went red from one file that had passed here (#521, #804).
//
// `engines.npm` in package.json is the one version: ci.yml's jobs install with it, npm warns when
// another version installs here, and this gate asks it about each changed lockfile. A dry run
// installs nothing and takes about a second. A branch that changed no manifest asks nothing, so an
// ordinary build needs no registry; without origin/main to compare with, every lockfile is asked.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { measured } from './measured.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The pinned npm of a package.json's text. Exact, because a range is the disagreement again. */
export function pinnedNpm(text) {
  const version = JSON.parse(text).engines?.npm;
  if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error(`engines.npm in package.json must be one exact version, got ${version}`);
  return version;
}

/** The lockfiles to ask about: those whose folder has a changed manifest, or all when `changed` is null. */
export function lockfilesToCheck(lockfiles, changed) {
  if (changed === null) return lockfiles;
  const paths = new Set(changed);
  return lockfiles.filter((lock) => paths.has(lock) || paths.has(lock.replace(/package-lock\.json$/, 'package.json')));
}

function git(args) {
  const res = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  return res.status === 0 ? res.stdout.trim() : null;
}

/** Paths changed since main, uncommitted ones included; null when every lockfile is in question. */
function changedSinceMain(npm) {
  const base = git(['merge-base', 'origin/main', 'HEAD']);
  if (!base) return null;
  // Another npm may judge an unchanged lockfile differently.
  const before = git(['show', `${base}:package.json`]);
  if (before === null || JSON.parse(before).engines?.npm !== npm) return null;
  return git(['diff', '--name-only', base])?.split('\n') ?? null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const npm = pinnedNpm(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
  const lockfiles = (git(['ls-files', '--', 'package-lock.json', '**/package-lock.json']) ?? '').split('\n').filter(Boolean);
  measured(lockfiles.length, 'lockfiles');
  const asked = lockfilesToCheck(lockfiles, changedSinceMain(npm));
  for (const lock of asked) {
    // One string through a shell: npx is a .cmd on Windows. The version is digits and dots only.
    const res = spawnSync(`npx --yes --prefer-offline npm@${npm} ci --dry-run --ignore-scripts --no-audit --no-fund --loglevel=error`, {
      cwd: resolve(ROOT, dirname(lock)), encoding: 'utf8', shell: true, windowsHide: true,
    });
    if (res.status === 0) continue;
    process.exitCode = 1;
    const said = `${res.stderr}${res.stdout}`.trim();
    // Only EUSAGE is a verdict on the lockfile. Anything else (no registry) leaves it unchecked.
    if (!/npm error code EUSAGE/.test(said)) console.error(`${lock}: not checked, npm ${npm} could not answer:\n${said}\n`);
    else console.error(`${lock}: npm ${npm}, which CI installs with, refuses it:\n${said}\n` +
      `  Rewrite it with that npm, in ${dirname(lock)}:  npx npm@${npm} install --package-lock-only\n`);
  }
  if (!process.exitCode) console.log(asked.length ? `npm ${npm} accepts ${asked.join(', ')}` : 'no lockfile or its package.json changed since main');
}
