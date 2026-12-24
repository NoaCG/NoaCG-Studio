// guards: scripts/workflow-yaml.mjs, .github/workflows/**, .github/actions/**
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

import { parseWorkflow } from './workflow-yaml.mjs';

test('the YAML that workflows are written in reads as data', () => {
  assert.deepEqual(parseWorkflow([
    '# a comment', 'name: "A: b" # not this', "on: [push, 'pull_request']", 'jobs:', '    a-b:', '        if: ${{ x == \'#1\' }}',
    '        needs: { one: [1, 2], two: }', '        steps:', '        - run: |', '            # kept', '            echo "a: b"', '',
    '              more', '        - uses: x@v1', '          with:', '            key: a', '              folded', '        - >-', '          one', '          two', '    c:',
    '        list: [', '          a, # why', '          "b, c"', '        ]',
  ].join('\n')), {
    name: 'A: b', on: ['push', 'pull_request'],
    jobs: {
      'a-b': { if: "${{ x == '#1' }}", needs: { one: ['1', '2'], two: null }, steps: [{ run: '# kept\necho "a: b"\n\n  more' }, { uses: 'x@v1', with: { key: 'a folded' } }, 'one two'] },
      c: { list: ['a', 'b, c'] },
    },
  });
  assert.deepEqual(parseWorkflow(''), {});
});

test('what it does not read, it refuses rather than misreads', () => {
  for (const text of ['a: &x 1', 'a: *x', 'a: !t 1', 'a:\n\tb: 1', 'a: 1\n---\nb: 2', 'a: [1, 2', 'a: "b', 'a: 1\na: 2', '  a: 1\nb: 2']) assert.throws(() => parseWorkflow(text), text);
});

test('every workflow and action of this repository reads, with its jobs or steps', () => {
  const dir = new URL('../.github/', import.meta.url);
  const files = readdirSync(dir, { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).filter((f) => /^(workflows|actions)\/.*\.ya?ml$/.test(f));
  assert.ok(files.length > 30);
  for (const f of files) {
    const doc = parseWorkflow(readFileSync(new URL(f, dir), 'utf8'));
    if (f.startsWith('workflows/')) for (const [k, job] of Object.entries(doc.jobs)) assert.ok(job['runs-on'] ?? job.uses, `${f} ${k}`);
    else assert.ok(doc.runs, f);
  }
});
