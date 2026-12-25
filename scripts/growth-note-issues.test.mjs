// gate: build
// guards: scripts/growth-note.mjs, scripts/growth-note-issues.mjs, scripts/check-contract-evidence.mjs, scripts/check-file-budgets.mjs, scripts/check-goals-budget.mjs, scripts/compile-contracts.mjs, scripts/check-shared-instructions.mjs, .github/workflows/post-land.yml
// A growth limit warns and the landing goes on, so the issue afterwards is the only thing that
// reaches anyone: one per subject, never a duplicate, and never closed on an unread check.
import assert from 'node:assert/strict';
import test from 'node:test';

import { annotatedNotes, currentNotes, issueBody, labelledIssues, notesIn, planIssues, raisedLimits } from './growth-note-issues.mjs';
import { noteLine, SUBJECTS, titleFor } from './growth-note.mjs';

const WIZARD = 'wizard file length';
const TOOL = 'agent tool description size';
const issue = (subject, lines, extra = {}) => ({ number: 7, state: 'open', title: titleFor(subject), body: issueBody(subject, lines), ...extra });

test('a note is one line, an annotation on Actions, and only for a subject that gets an issue', () => {
  assert.equal(noteLine(WIZARD, 'a\n  b 10%', true), '::warning title=Growth note: wizard file length::a b 10%25');
  assert.equal(noteLine(WIZARD, 'a', false), 'Growth note: wizard file length: a');
  assert.throws(() => noteLine('something else', 'a'), /not a growth-note subject/);
  assert.deepEqual([...notesIn(`noise\n${noteLine(WIZARD, 'a', false)}\n${noteLine(WIZARD, 'b', false)}\n`)], [[WIZARD, ['a', 'b']]]);
});

test('a file limit opens one issue, rewrites it when it changes, and closes it when main is back under', () => {
  assert.deepEqual(planIssues({ current: new Map([[WIZARD, ['a']]]), issues: [] }), [{ kind: 'open', title: titleFor(WIZARD), body: issueBody(WIZARD, ['a']) }]);
  assert.deepEqual(planIssues({ current: new Map([[WIZARD, ['a']]]), issues: [issue(WIZARD, ['a'])] }), []);
  assert.deepEqual(planIssues({ current: new Map([[WIZARD, ['b']]]), issues: [issue(WIZARD, ['a'])] }).map((a) => [a.kind, a.number]), [['update', 7]]);
  assert.deepEqual(planIssues({ current: new Map([[WIZARD, []]]), issues: [issue(WIZARD, ['a'])] }), [{ kind: 'close', number: 7 }]);
  assert.deepEqual(planIssues({ current: new Map([[WIZARD, []]]), issues: [] }), []);
});

test('a check that could not be read leaves its issue open', () => {
  const current = currentNotes(() => ({ status: 1, stdout: '' }));
  assert.equal(current.size, 0);
  assert.deepEqual(planIssues({ current, issues: [issue(WIZARD, ['a'])] }), []);
});

test('a raised test limit is recorded once per landing, also after its issue was closed', () => {
  const landings = [{ pr: 10, text: 'x' }, { pr: 11, text: 'y' }];
  const [opened] = planIssues({ current: new Map(), landings: landings.slice(0, 1), issues: [] });
  assert.match(opened.body, /- #10: x/);
  const open = { number: 7, state: 'open', title: opened.title, body: opened.body };
  const [updated] = planIssues({ current: new Map(), landings, issues: [open] });
  assert.match(updated.body, /- #10: x.*\n- #11: y/);
  assert.deepEqual(planIssues({ current: new Map(), landings, issues: [{ ...open, state: 'closed', body: updated.body }] }), []);
  assert.deepEqual(planIssues({ current: new Map(), landings: [], issues: [open] }), [], 'no new landing never closes it');
});

test('a raised limit is read from each landing\'s own diff', () => {
  const diffs = { a1: '', b2: ['diff --git a/e2e/x.spec.ts b/e2e/x.spec.ts', '+  test.setTimeout(180_000);'].join('\n') };
  const git = (...args) => args[0] === 'log' ? 'a1\tMerge pull request #11 from a/b\nb2\tMerge pull request #10 from a/c' : diffs[args[3]];
  assert.deepEqual(raisedLimits(git), [{ pr: 10, text: 'e2e/x.spec.ts adds a per-test timeout of 180000 ms, above the 120000 ms ceiling' }]);
});

test('the tool description is read from the annotations, and no annotation never closes its issue', () => {
  const answers = {
    'repos/r/commits/s/check-runs?per_page=100': { check_runs: [{ id: 1, output: { annotations_count: 0 } }, { id: 2, output: { annotations_count: 2 } }] },
    'repos/r/check-runs/2/annotations?per_page=50': [{ title: 'other', message: 'no' }, { title: titleFor(TOOL), message: 'too long' }],
  };
  const notes = annotatedNotes({ get: (route) => answers[route] ?? assert.fail(route) }, 's', 'r');
  assert.deepEqual([...notes], [[TOOL, ['too long']]]);
  assert.deepEqual(planIssues({ current: annotatedNotes({ get: () => null }, 's', 'r'), issues: [issue(TOOL, ['too long'])] }), []);
});

test('every file check runs and passes on this checkout, and answers for its subjects', { timeout: 120_000 }, () => {
  assert.deepEqual([...currentNotes().keys()], Object.keys(SUBJECTS).filter((s) => SUBJECTS[s].check));
});

test('the issues are read page by page, and a page that cannot be read writes nothing', () => {
  const pages = [Array.from({ length: 100 }, (_, i) => ({ number: i })), [{ number: 100 }]];
  const get = (route) => pages[Number(/&page=(\d+)$/.exec(route)[1]) - 1] ?? null;
  assert.equal(labelledIssues({ get }, 'r').length, 101);
  pages.pop();
  assert.throws(() => labelledIssues({ get }, 'r'), /could not all be read/);
});
