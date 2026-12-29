// gate: build
// guards: .github/workflows/ci.yml, .github/workflows/creator.yml, .github/workflows/reviewed.yml, .github/workflows/configured-suite.yml
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// A download that stands still held a job until its own limit, and the change left the merge queue
// (reviewed.yml has the story). On 2026-12-28 one of four second tries stood still as well,
// for 18 minutes, and turned main red. So every try has a limit and there are three.
test('every checkout that a landing waits for has a limit and two more tries with the same settings', () => {
  const missed = (...ids) => `        if: \${{ ${ids.map((id) => `steps.${id}.outcome != 'success'`).join(' && ')} }}`;
  const limit = (minutes) => `        timeout-minutes: ${minutes}`;
  const goesOn = '        continue-on-error: true';
  for (const name of ['ci', 'creator', 'reviewed', 'configured-suite']) {
    const workflow = readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const steps = workflow.split(/\n(?= {6}- )/).map((step) => step.split('\n').filter((line) => /^ {6}(- | {2}\S| {4}\S)/.test(line) && !/^\s*#/.test(line)));
    const at = steps.flatMap((step, index) => (step[0]?.startsWith('      - uses: actions/checkout@') ? [index] : []));
    assert.ok(at.length > 0 && at.length % 3 === 0, name);
    for (let i = 0; i < at.length; i += 3) {
      assert.deepEqual(at.slice(i, i + 3), [at[i], at[i] + 1, at[i] + 2], `${name}: each try comes right after the one before`);
      const [first, second, third] = at.slice(i, i + 3).map((index) => steps[index]);
      assert.deepEqual(first.slice(1, 4), ['        id: code', limit(1), goesOn], name);
      assert.deepEqual(second.slice(1, 5), ['        id: again', missed('code'), limit(1), goesOn], name);
      assert.deepEqual(third.slice(1, 3), [missed('code', 'again'), limit(2)], `${name}: the last one may fail the job`);
      for (const [step, own] of [[second, 5], [third, 3]]) assert.deepEqual([step[0], ...step.slice(own)], [first[0], ...first.slice(4)], `${name}: the same settings`);
    }
  }
});
