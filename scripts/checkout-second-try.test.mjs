// gate: build
// guards: .github/workflows/ci.yml, .github/workflows/creator.yml, .github/workflows/reviewed.yml, .github/workflows/configured-suite.yml
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// A download that stands still held a job until its own limit, and the change left the merge queue
// (reviewed.yml has the story). One without its second step would do so again.
test('every checkout that a landing waits for has a limit and a second try with the same settings', () => {
  for (const name of ['ci', 'creator', 'reviewed', 'configured-suite']) {
    const workflow = readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const steps = workflow.split(/\n(?= {6}- )/).map((step) => step.split('\n').filter((line) => /^ {6}(- | {2}\S| {4}\S)/.test(line) && !/^\s*#/.test(line)));
    const at = steps.flatMap((step, index) => (step[0]?.startsWith('      - uses: actions/checkout@') ? [index] : []));
    assert.ok(at.length > 0 && at.length % 2 === 0, name);
    for (let pair = 0; pair < at.length; pair += 2) {
      const [first, second] = [steps[at[pair]], steps[at[pair + 1]]];
      assert.equal(at[pair + 1], at[pair] + 1, `${name}: the second try comes right after the first`);
      assert.deepEqual(first.slice(1, 4), ['        id: code', '        timeout-minutes: 2', '        continue-on-error: true'], name);
      assert.equal(second[1], "        if: ${{ steps.code.outcome != 'success' }}", name);
      assert.equal(second[0], first[0], name);
      assert.deepEqual(second.slice(2), first.slice(4), `${name}: the same settings`);
    }
  }
});
