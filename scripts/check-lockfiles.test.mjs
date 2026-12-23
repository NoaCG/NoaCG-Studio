import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { lockfilesToCheck, pinnedNpm } from './check-lockfiles.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const LOCKS = ['package-lock.json', 'cli/package-lock.json', 'player-host/package-lock.json'];

test('a changed lockfile or the package.json beside it is asked about, and nothing else', () => {
  assert.deepEqual(lockfilesToCheck(LOCKS, ['cli/package-lock.json', 'src/main.ts']), ['cli/package-lock.json']);
  assert.deepEqual(lockfilesToCheck(LOCKS, ['package.json']), ['package-lock.json']);
  assert.deepEqual(lockfilesToCheck(LOCKS, ['src/main.ts']), []);
});

test('with nothing to compare against, every lockfile is asked about', () => {
  assert.deepEqual(lockfilesToCheck(LOCKS, null), LOCKS);
});

test('the pin is one exact version, and a range is refused', () => {
  assert.match(pinnedNpm(read('package.json')), /^\d+\.\d+\.\d+$/);
  for (const npm of ['11.x', '^11.21.3', undefined]) assert.throws(() => pinnedNpm(JSON.stringify({ engines: { npm } })), /one exact version/);
});

test('every install in the gating CI uses the pinned npm', () => {
  const installs = ['.github/actions/node-modules/action.yml', '.github/workflows/ci.yml']
    .flatMap((path) => read(path).split('\n').filter((line) => /^\s*run: .*\bnpm\b.* ci\b/.test(line)));
  assert.equal(installs.length, 3);
  for (const line of installs) assert.match(line, /npx --yes --prefer-offline "npm@\$\(node -p '[^']*engines\.npm'\)" (--prefix cli )?ci /);
});
