// guards: scripts/e2e-selection-misses.mjs, docs/work-specs/cicd-improvement/evidence/phase-ci07.md
// The AC-4 miss audit (cicd-improvement ci07, evidence/phase-ci07.md Rules A1 to A5 and Q5): red full
// runs on main against their culprits' ORIGINAL plans, and the audit window from the latest reset.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  auditStatus,
  BudgetSpent,
  budgetedGh,
  configuredRetryPassed,
  ghStrict,
  classifyAgainst,
  configuredFailures,
  coverageChange,
  latestReset,
  mergeConfigured,
  newlyFailing,
  originalPlanOf,
  judge,
  parsePrintedPlan,
  plansToJudge,
  ranElsewhere,
  retriedSpecs,
  retryPassed,
  resetOf,
  SELECTION_CODE,
  summarize,
} from './e2e-selection-misses.mjs';

const subset = (specs, extra = {}) => ({ mode: 'subset', specs, quarantined: [], ...extra });

test('a spec counts for the run that turned it red, not for the landings that inherited a red main', () => {
  const runs = [
    { sha: 'a', conclusion: 'success', specs: [] },
    { sha: 'b', conclusion: 'failure', specs: ['e2e/x.spec.ts'] },
    { sha: 'c', conclusion: 'failure', specs: ['e2e/x.spec.ts', 'e2e/y.spec.ts'] },
  ];
  assert.deepEqual(newlyFailing(runs), [{ sha: 'b', specs: ['e2e/x.spec.ts'] }, { sha: 'c', specs: ['e2e/y.spec.ts'] }]);
  // A run whose failure set is unread keeps what came before: the next red run inherits, not introduces.
  const unread = [runs[1], { sha: 'u', conclusion: 'failure', specs: null }, { sha: 'd', conclusion: 'failure', specs: ['e2e/x.spec.ts'] }];
  assert.deepEqual(newlyFailing(unread), [{ sha: 'b', specs: ['e2e/x.spec.ts'] }, { sha: 'd', specs: [] }]);
});

test('Rule A1: the original plan is the one the merge-group CI run printed, read from its plan job log', () => {
  const log = '2026-11-01T03:57:02.1Z echo "plan: $PLAN"\n2026-11-01T03:57:02.7Z plan: {"mode":"subset","specs":["a.spec.ts"],"quarantined":[]}\n';
  assert.deepEqual(parsePrintedPlan(log), subset(['a.spec.ts']));
  assert.equal(parsePrintedPlan('no plan here'), null);
  assert.equal(parsePrintedPlan('plan: {"mode":"subset","specs":'), null, 'a cut line is unread, not empty');
  assert.equal(parsePrintedPlan('plan: {"specs":[]}'), null, 'no mode is not a plan');
  const calls = [];
  const gh = (args) => { calls.push(args[0]); return args[0].includes('/runs?head_sha=') ? [11] : [22]; };
  const plan = originalPlanOf('abc', { repo: 'o/r', gh, rawLog: (job) => (job === 22 ? log : '') });
  assert.deepEqual(plan, subset(['a.spec.ts']));
  assert.match(calls[0], /runs\?head_sha=abc&event=merge_group/);
  assert.equal(originalPlanOf('abc', { repo: 'o/r', gh: () => [], rawLog: () => log }), null, 'no merge-group run: unread');
  assert.equal(originalPlanOf('abc', { repo: 'o/r', gh: () => { throw new Error('403'); }, rawLog: () => log }), null);
});

test('Rule A2: offline, the newest candidate decides alone: quarantined, full, selected, miss or unknown; a flake keeps its verdict', () => {
  const spec = 'e2e/x.spec.ts';
  const verdict = (plans) => classifyAgainst(spec, plans).verdict;
  assert.equal(verdict([subset([], { quarantined: [spec] })]), 'quarantined');
  assert.equal(verdict([{ mode: 'full', specs: [], quarantined: [spec] }]), 'quarantined', 'a full plan still left the quarantined spec out');
  assert.equal(verdict([{ mode: 'full', specs: [] }]), 'full');
  assert.equal(verdict([subset(['x.spec.ts'])]), 'selected');
  assert.equal(verdict([subset(['y.spec.ts'])]), 'miss');
  assert.equal(verdict([null]), 'unknown', 'an unread plan never reads as selected or miss');
  assert.equal(verdict([]), 'unknown', 'no candidate read at all');
  // Newest first. An older landing that ran the spec and passed was cleared by that pass: a newer
  // landing that left it out is the miss, whatever the older plans said.
  assert.equal(verdict([subset([]), subset(['x.spec.ts'])]), 'miss');
  assert.equal(verdict([subset([]), { mode: 'full', specs: [] }]), 'miss');
  assert.equal(verdict([subset(['x.spec.ts']), subset([])]), 'selected', 'the newest ran it on the failing tree');
  assert.equal(verdict([subset(['x.spec.ts']), null]), 'selected', 'an unread older range does not change the newest answer');
  assert.equal(verdict([null, subset(['x.spec.ts'])]), 'unknown');
  const flake = classifyAgainst(spec, [subset([])], { flaky: new Set(['x.spec.ts']) });
  assert.deepEqual([flake.verdict, flake.flake], ['miss', true], 'a quarantined flake is investigated, not dropped');
  assert.deepEqual(classifyAgainst(spec, [subset([]), subset(['x.spec.ts'])]).answers, ['not-selected', 'selected'], 'every candidate answer is kept for the record');
  assert.equal(classifyAgainst('job: Build', [subset([])]).verdict, 'not-a-spec');
});

test('Rule A3: a configured failure is judged against the printed configured manifest; before ci06 it had none', () => {
  const spec = 'e2e/configured/grants.spec.ts';
  const withManifest = (specs, quarantined = []) => subset([], { configured: { mode: specs.length ? 'subset' : 'none', specs, quarantined } });
  const opts = { kind: 'configured' };
  assert.equal(classifyAgainst(spec, [withManifest(['grants.spec.ts'])], opts).verdict, 'selected');
  assert.equal(classifyAgainst(spec, [withManifest([], [spec])], opts).verdict, 'quarantined');
  assert.equal(classifyAgainst(spec, [withManifest([])], opts).verdict, 'miss');
  // No merge group ran it, so each candidate's own pull request must have selected it.
  assert.equal(classifyAgainst(spec, [withManifest(['grants.spec.ts']), withManifest([])], opts).verdict, 'miss', 'an older landing that left it out may be the culprit');
  assert.equal(classifyAgainst(spec, [withManifest(['grants.spec.ts']), withManifest(['grants.spec.ts'])], opts).verdict, 'selected');
  assert.equal(classifyAgainst(spec, [withManifest(['grants.spec.ts']), null], opts).verdict, 'unknown');
  assert.equal(classifyAgainst(spec, [subset([])], opts).verdict, 'no-selection', 'a pre-ci06 plan carries no manifest');
  assert.equal(classifyAgainst(spec, [{ mode: 'full', specs: [] }], opts).verdict, 'no-selection', 'an offline full plan is not a configured selection');
  assert.equal(classifyAgainst(spec, [subset([]), null], opts).verdict, 'unknown');
  // The configured question reads the pull request's run: the merge group skips the configured job.
  const asked = [];
  const gh = (args) => { asked.push(args[0]); return [1]; };
  originalPlanOf('prhead', { repo: 'o/r', gh, rawLog: () => '', event: 'pull_request' });
  assert.match(asked[0], /head_sha=prhead&event=pull_request/);
  assert.equal(originalPlanOf(null, { repo: 'o/r', gh, rawLog: () => 'plan: {"mode":"subset","specs":[]}', event: 'pull_request' }), null, 'no pull request head: unread');
  const log = [
    '2026-10-31T22:32:33.4Z Ran 118 tests (118 passed, 0 failed, 0 flaky), 1 skipped.',
    '2026-10-31T22:32:33.5Z failure set (ede21a9ed8c4):',
    '2026-10-31T22:32:33.5Z   connector-grants.spec.ts::a deployment answers 503',
    '2026-10-31T22:32:33.5Z   account.spec.ts::signs in',
    '2026-10-31T22:32:33.6Z ##[group]Run actions/upload-artifact@v4',
    '2026-10-31T22:32:33.7Z   other.spec.ts::not in the set',
  ].join('\n');
  // The failure set fingerprints a run and holds skips: alone it names no failure.
  assert.deepEqual(configuredFailures(log), []);
  const annotated = [
    '2026-10-06T00:30:00.1Z ##[error]0 failed, 1 flaky.',
    '2026-10-06T00:30:00.2Z ##[error]live-health.spec.ts - an output says who it is (failed then passed)',
    '2026-10-06T00:30:00.3Z ##[error]bridge-real-server.spec.ts - airs a template (skipped)',
    log,
  ].join('\n');
  assert.deepEqual(configuredFailures(annotated), ['e2e/configured/live-health.spec.ts'], 'an older log: the annotated real failures only');
  const capped = `${annotated}\n2026-10-06T00:30:00.4Z ##[error]4 further spec(s) were not clean - the full list is in this log.`;
  assert.deepEqual(configuredFailures(capped, { allowedSkips: new Set(['connector-grants.spec.ts']) }), ['e2e/configured/account.spec.ts', 'e2e/configured/live-health.spec.ts'], 'past the cap: the set minus allowed skips joins');
  const exact = `${capped}\n2026-11-02T00:00:00.5Z failing specs:\n2026-11-02T00:00:00.6Z   panel-lease.spec.ts::two writers\n2026-11-02T00:00:00.7Z ##[group]Run next`;
  assert.deepEqual(configuredFailures(exact), ['e2e/configured/panel-lease.spec.ts'], 'the uncapped list, when the verdict prints it, is read alone');
  assert.match(readFileSync(new URL('./configured-verdict.mjs', import.meta.url), 'utf8'), /out\('failing specs:'\);\n\s+for \(const spec of v\.failing\) out\(` {2}\$\{spec\.file\}::\$\{spec\.title\}`\);/, 'the verdict prints the uncapped list');
  // Past the verdict's annotation cap, the log names the rest: both are merged, never one alone.
  assert.deepEqual(mergeConfigured(['e2e/configured/account.spec.ts', 'job: Configured E2E (authenticated, local Supabase)', 'job: Configured E2E shard 4/4'], configuredFailures(exact)),
    ['e2e/configured/account.spec.ts', 'e2e/configured/panel-lease.spec.ts', 'job: Configured E2E shard 4/4']);
  assert.deepEqual(mergeConfigured(['job: Configured E2E (x)'], []), ['job: Configured E2E (x)'], 'no log set: the items stand');
});

test('Rule A4: a landing resets the audit for selector code, a focus or critical header line, or a declared trailer', () => {
  const base = { sha: 's', date: '2026-11-01T00:00:00Z', files: ['src/a.ts', 'scripts/e2e-traced.json'], headerLines: [], messages: 'feat: a thing' };
  assert.equal(resetOf(base), null, 'product code and a trace refresh are audited, not a reset');
  assert.match(resetOf({ ...base, files: ['scripts/e2e-affected.mjs'] }).reason, /^selector code: scripts\/e2e-affected\.mjs$/);
  for (const f of SELECTION_CODE) assert.ok(resetOf({ ...base, files: [f] }), f);
  assert.match(resetOf({ ...base, headerLines: ['+// focus'] }).reason, /critical\/shared membership: 1 header line/);
  assert.match(resetOf({ ...base, headerLines: ['-// critical: site-entry'] }).reason, /critical\/shared membership/);
  assert.equal(resetOf({ ...base, headerLines: ['+// covers: src/x/**', '+// focus set, like the rest'] }), null, 'an additive header is not a reset');
  assert.match(resetOf({ ...base, headerLines: ['-// covers: src/x/**'] }).reason, /protection removed or changed: 1 covers line/, 'a removed covers line narrows protection');
  assert.match(resetOf({ ...base, headerLines: ['-// covers: src/x/**', '+// covers: src/x/a.ts'] }).reason, /protection removed or changed/, 'a changed covers line is a reset');
  assert.match(resetOf({ ...base, headerLines: ['-// covers: none - runs only behind BRIDGE_REAL=1'] }).reason, /protection removed or changed/);
  assert.match(resetOf({ ...base, messages: 'fix: map svg.ts\n\nSelection-audit-reset: mapping corrected after miss #927\n' }).reason, /declared: mapping corrected after miss #927/);
  // From git, newest first: the first reset wins, and a shallow boundary is history unread.
  const git = (...a) => {
    if (a[0] === 'log' && a[1] === '--first-parent') return 'c3 2026-11-01T00:00:00Z c2\nc2 2026-10-30T00:00:00Z c1\nc1 2026-10-29T00:00:00Z\n';
    if (a[0] === 'diff' && a[1] === '--name-only') return a[4] === 'c2' ? 'scripts/e2e-lists.mjs\n' : 'src/x.ts\n';
    return '';
  };
  assert.deepEqual(latestReset({ git }), { reset: { sha: 'c2', date: '2026-10-30T00:00:00Z', reason: 'selector code: scripts/e2e-lists.mjs' }, read: true });
  const none = (...a) => (a[0] === 'log' && a[1] === '--first-parent' ? 'c3 2026-11-01T00:00:00Z c2\nc2 2026-10-30T00:00:00Z\n' : a[0] === 'diff' ? 'src/x.ts\n' : '');
  assert.deepEqual(latestReset({ git: none }), { reset: null, read: false });
  assert.deepEqual(latestReset({ git: () => { throw new Error('no git'); } }), { reset: null, read: false });
});

// Fix #2751 (docs/work-specs/cicd-followup/evidence/phase-fix-2751.md, Rules R1 to R12): a covers
// change resets only when a file in the landing's tree loses a spec it had, or a spec is deleted.
const header = (values) => `${values.map((v) => `// covers: ${v}`).join('\n')}\nimport { test } from '@playwright/test';\n`;
const removedLines = (values) => values.map((v) => `-// covers: ${v}`);
const landingOf = (changed, tree, extra = {}) => {
  const texts = new Map(changed.flatMap((c) => [[`before:${c.spec}`, c.before], [`after:${c.spec}`, c.after]]));
  const read = (side) => (spec) => {
    const t = texts.get(`${side}:${spec}`);
    if (t instanceof Error) throw t;
    return typeof t === 'string' ? t : header(t);
  };
  const covers = coverageChange({ changed: changed.map(({ status = 'M', spec }) => ({ status, spec })), before: read('before'), after: read('after'), tree: () => tree });
  return { sha: 's', date: '2026-11-25T00:00:00Z', files: changed.map((c) => c.spec), headerLines: changed.flatMap((c) => (Array.isArray(c.before) ? removedLines(c.before) : [])), messages: 'feat: x', covers, ...extra };
};

// Real landings on main, cut down to what decides them: each modified spec's covers lines that
// changed (a line kept verbatim on both sides cannot lose a file), the new lines that match the
// files in question, and the files at the landing that the changed old lines matched (a file no
// old line matched cannot lose the spec). Read with `git show` and `git ls-tree -r` on 2026-11-25.
const HISTORY = {
  // #2743: an append inside a brace glob.
  '3d2c2c11': { resets: false, changed: [
    { spec: 'e2e/configured/panel-relay.spec.ts', before: ['supabase/migrations/{0073_panel_relay,0077_direct_cue_trigger,0081_panel_lease,0110_panel_last_press}.sql'], after: ['supabase/migrations/{0073_panel_relay,0077_direct_cue_trigger,0081_panel_lease,0110_panel_last_press,0128_panel_seen}.sql'], files: ['supabase/migrations/0073_panel_relay.sql', 'supabase/migrations/0077_direct_cue_trigger.sql', 'supabase/migrations/0081_panel_lease.sql', 'supabase/migrations/0110_panel_last_press.sql'] },
  ] },
  // #2629: an append inside a brace glob.
  'bedd28f8': { resets: false, changed: [
    { spec: 'e2e/bridge-connect.spec.ts', before: ['src/components/{SettingsDialog,BridgePairPage,RecentServers,InfoLine,CopyPairingLink}.tsx'], after: ['src/components/{SettingsDialog,BridgePairPage,RecentServers,InfoLine,CopyPairingLink,MediaFolderSetting}.tsx'], files: ['src/components/BridgePairPage.tsx', 'src/components/CopyPairingLink.tsx', 'src/components/InfoLine.tsx', 'src/components/RecentServers.tsx', 'src/components/SettingsDialog.tsx'] },
  ] },
  // #2661: a folder that moved with its pattern; the old folder is gone from the landing's tree.
  '79edf4da': { resets: false, changed: [
    { spec: 'e2e/downloads.spec.ts', before: [], after: ['svg-templates.html, scripts/svg-files.mjs'], files: [] },
    { spec: 'e2e/svg-examples.spec.ts', before: ['public/docs/examples/svg-examples/**'], after: ['public/downloads/svg/examples/**'], files: ['public/downloads/svg/examples/alert.svg'] },
  ] },
  // #2294: a line split in two with a path appended; SyncStatus.tsx is still matched by the brace glob.
  '361cb6f6': { resets: false, changed: [
    { spec: 'e2e/sync-dot.spec.ts', before: ['src/components/SyncStatus.tsx, src/backend/{supabase,syncController,teamProductions}.ts'], after: ['src/components/{SyncStatus,AccountSaveNotice}.tsx, src/components/editorFoundation/EditorFoundation.tsx', 'src/backend/{supabase,syncController,teamProductions}.ts', 'src/components/editorFoundation/foundation.css'], files: ['src/backend/supabase.ts', 'src/backend/syncController.ts', 'src/backend/teamProductions.ts', 'src/components/SyncStatus.tsx'] },
  ] },
  // #2314: a path rewritten into a brace glob that still matches it, and lines added.
  'cdc1011e': { resets: false, changed: [
    { spec: 'e2e/auth.spec.ts', before: [], after: ['src/components/home/ProductionAudienceWorkspace.tsx'], files: [] },
    { spec: 'e2e/configured/audience-live.spec.ts', before: [], after: ['src/components/home/InteractionQuestions.tsx, src/model/questions.ts', 'supabase/migrations/0111_audience_questions.sql'], files: [] },
    { spec: 'e2e/production-audience.spec.ts', before: ['src/components/home/ProductionAudienceWorkspace.tsx'], after: ['src/components/home/{ProductionAudienceWorkspace,InteractionQuestions}.tsx', 'src/model/questions.ts'], files: ['src/components/home/ProductionAudienceWorkspace.tsx'] },
    { spec: 'e2e/production-chat-intake.spec.ts', before: ['src/components/home/ProductionAudienceWorkspace.tsx'], after: ['src/components/home/{ProductionAudienceWorkspace,InteractionQuestions}.tsx'], files: ['src/components/home/ProductionAudienceWorkspace.tsx'] },
  ] },
  // #2362: five hosted-control configured specs deleted.
  '78ce3f35': { resets: true, changed: ['dashboard-hosted-walk', 'hosted-control-profile', 'hosted-control-recovery', 'hosted-reveal-after-reload', 'hosted-space-modes'].map((n) => ({ status: 'D', spec: `e2e/configured/${n}.spec.ts` })) },
};

test('#2751 real landings: appends, line splits and a moved folder do not reset; deleted specs do', () => {
  for (const [sha, { resets, changed }] of Object.entries(HISTORY)) {
    const tree = [...new Set(changed.flatMap((c) => c.files ?? []))];
    const landing = landingOf(changed, tree, { sha });
    assert.ok(landing.headerLines.length || changed.some((c) => c.status === 'D'), `${sha}: the old line rule reset it`);
    assert.equal(Boolean(resetOf(landing)), resets, sha);
  }
  assert.match(resetOf(landingOf(HISTORY['78ce3f35'].changed, [])).reason, /^spec deleted: e2e\/configured\/dashboard-hosted-walk\.spec\.ts, .*hosted-space-modes\.spec\.ts$/);
});

test('#2751 reference model: a covers change resets exactly when a file at the landing loses the spec', () => {
  // The model, written from Rules R5, R6 and R8 by hand: what each covers value selects in this
  // tree, as a set. A spec's protection is the union of its lines; `covers: none` selects nothing.
  const tree = ['a/x.ts', 'a/y.ts', 'b/z.ts'];
  const selects = {
    'a/x.ts': ['a/x.ts'],
    'a/**': ['a/x.ts', 'a/y.ts'],
    'a/{x,y}.ts': ['a/x.ts', 'a/y.ts'],
    'a/**, !a/y.ts': ['a/x.ts'],
    'b/z.ts': ['b/z.ts'],
    'gone/**': [], // a folder only the parent had (R6)
  };
  const values = Object.keys(selects);
  const headers = [[], ...values.map((v) => [v]), ...values.flatMap((v, i) => values.slice(i + 1).map((w) => [v, w]))];
  const text = (h) => (h.length ? header(h) : '// covers: none - nothing in this tree selects it\n');
  const covered = (h) => new Set(h.flatMap((v) => selects[v]));
  let resets = 0;
  for (const before of headers) {
    for (const after of headers) {
      const lost = [...covered(before)].filter((f) => !covered(after).has(f));
      const landing = landingOf([{ spec: 'e2e/s.spec.ts', before: text(before), after: text(after) }], tree, { headerLines: removedLines(before) });
      const reset = resetOf(landing);
      assert.equal(Boolean(reset), lost.length > 0, `${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
      if (lost.length) {
        resets += 1;
        assert.equal(reset.reason, `protection narrowed: e2e/s.spec.ts no longer covers ${lost.length} file(s), e.g. ${lost[0]}`);
      }
    }
  }
  assert.ok(resets > 100 && resets < headers.length ** 2 - 100, `both answers are exercised (${resets} resets)`);
  // R4: a deleted spec resets whatever its header said; R9: an added spec is not read.
  for (const h of headers) {
    assert.match(resetOf(landingOf([{ status: 'D', spec: 'e2e/s.spec.ts' }], tree)).reason, /^spec deleted: e2e\/s\.spec\.ts$/);
    assert.equal(resetOf(landingOf([{ status: 'A', spec: 'e2e/s.spec.ts', after: text(h) }], tree)), null);
    // Any other status (a type change) is read like a modification.
    assert.equal(Boolean(resetOf(landingOf([{ status: 'T', spec: 'e2e/s.spec.ts', before: text(h), after: text([]) }], tree))), covered(h).size > 0);
  }
  // R7: a spec that cannot be read or parsed on either side resets, never reads as additive.
  for (const [before, after] of [[new Error('git show failed'), ['a/**']], [['a/**'], new Error('git show failed')], ['// cover: a/**\n', ['a/**']], [['a/**'], '// covers: !a/**\n']]) {
    assert.match(resetOf(landingOf([{ spec: 'e2e/s.spec.ts', before, after }], tree)).reason, /^protection removed or changed: e2e\/s\.spec\.ts not evaluated \(/);
  }
  // R1 to R3 stand beside it, exactly as before.
  const quiet = landingOf([{ spec: 'e2e/s.spec.ts', before: ['a/**'], after: ['a/**', 'b/z.ts'] }], tree);
  assert.equal(resetOf(quiet), null);
  assert.match(resetOf({ ...quiet, files: [...quiet.files, 'scripts/e2e-lists.mjs'] }).reason, /^selector code: scripts\/e2e-lists\.mjs$/);
  assert.match(resetOf({ ...quiet, headerLines: ['+// focus'] }).reason, /^critical\/shared membership/);
  assert.match(resetOf({ ...quiet, messages: 'x\n\nSelection-audit-reset: remapped\n' }).reason, /^declared: remapped$/);
});

test('#2751 from git: every modified spec is read at both commits and expanded against the landing tree', () => {
  const texts = {
    'p:e2e/a.spec.ts': header(['src/a/**']),
    // An import inserted above the header ends the leading comment block: the covers line no longer
    // counts, though the diff removes no covers line.
    'c:e2e/a.spec.ts': `import { test } from '@playwright/test';\n${header(['src/a/**'])}`,
    'p:e2e/b.spec.ts': header(['src/b.ts']),
    'c:e2e/b.spec.ts': header(['src/{b,c}.ts']),
  };
  let treeReads = 0;
  const git = (specs) => (...a) => {
    if (a[0] === 'log' && a[1] === '--first-parent') return 'c 2026-11-25T00:00:00Z p\n';
    if (a[0] === 'diff' && a[1] === '--name-only') return specs.join('\n');
    if (a[0] === 'diff' && a[1] === '--name-status') return specs.map((s) => `M\t${s}`).join('\n');
    if (a[0] === 'diff') return '+import { test } from \'@playwright/test\';\n';
    if (a[0] === 'show') { if (!(a[1] in texts)) throw new Error('fatal: path not in tree'); return texts[a[1]]; }
    if (a[0] === 'ls-tree') {
      treeReads += 1;
      // The tree is the landing's (R5, R6): the parent's would still hold files that have moved.
      assert.equal(a[3], 'c', 'the tree is read at the landing commit');
      return 'src/a/one.ts\nsrc/b.ts\nsrc/c.ts\n';
    }
    return '';
  };
  assert.equal(latestReset({ git: git(['e2e/b.spec.ts']) }).reset, null, 'a rewrite into a brace glob that still matches is no reset');
  assert.deepEqual(latestReset({ git: git(['e2e/a.spec.ts', 'e2e/b.spec.ts']) }).reset,
    { sha: 'c', date: '2026-11-25T00:00:00Z', reason: 'protection narrowed: e2e/a.spec.ts no longer covers 1 file(s), e.g. src/a/one.ts' });
  assert.equal(treeReads, 2, 'the tree is read once per landing evaluated');
  // R7: a tree that cannot be read is no evaluation either, so a narrowing it would have shown resets.
  const noTree = (...a) => (a[0] === 'ls-tree' ? (() => { throw new Error('fatal: not a tree object'); })() : git(['e2e/a.spec.ts'])(...a));
  assert.match(latestReset({ git: noTree }).reset.reason, /^protection removed or changed: e2e\/a\.spec\.ts not evaluated \(fatal: not a tree object\)$/);
  assert.match(latestReset({ git: git(['e2e/missing.spec.ts']) }).reset.reason, /^protection removed or changed: e2e\/missing\.spec\.ts not evaluated \(fatal: path not in tree\)$/);
});

test('Rule A5: clean only with no miss, no unknown and the history read; the days since the reset are reported', () => {
  const reset = { reset: { sha: 'c2', date: '2026-10-25T10:00:00Z', reason: 'selector code' }, read: true };
  const ok = auditStatus({ rows: [{ verdict: 'selected' }, { verdict: 'quarantined' }], incidents: [], reset, today: '2026-11-08' });
  assert.deepEqual(ok, { status: 'clean', misses: 0, unknown: 0, unread: 0, blocking: [], days: 14 });
  assert.equal(auditStatus({ rows: [{ verdict: 'miss' }], incidents: [], reset, today: '2026-11-08' }).status, 'misses');
  assert.equal(auditStatus({ rows: [{ verdict: 'unknown' }], incidents: [], reset, today: '2026-11-08' }).status, 'misses');
  assert.equal(auditStatus({ rows: [], incidents: [], reset: { reset: null, read: false }, today: '2026-11-08' }).status, 'misses', 'unread history is never clean');
  const text = summarize({ rows: [], status: ok, reset });
  assert.match(text, /Latest audit reset: c2 at 2026-10-25T10:00:00Z \(selector code\); 14 day\(s\) since\. Days are reported, not read as qualification\./);
});

test('Rule Q5: any open quarantine incident blocks the audit, whatever the miss count', () => {
  const reset = { reset: { sha: 'c2', date: '2026-10-25T00:00:00Z', reason: 'r' }, read: true };
  const critical = { spec: 'e2e/flows.spec.ts', severity: 'critical', overdue: false };
  const fresh = { spec: 'e2e/y.spec.ts', severity: 'affected', overdue: false };
  assert.deepEqual(auditStatus({ rows: [], incidents: [critical, fresh], reset, today: '2026-11-08' }).blocking, ['e2e/flows.spec.ts', 'e2e/y.spec.ts']);
  assert.equal(auditStatus({ rows: [], incidents: [fresh], reset, today: '2026-11-08' }).status, 'blocked', 'an affected incident inside its repair date still blocks narrowing');
  assert.equal(auditStatus({ rows: [], incidents: [], reset, today: '2026-11-08' }).status, 'clean');
});

test('an unread API answer throws, so it is counted unknown and never read as nothing red', () => {
  assert.throws(() => ghStrict(['repos/o/r/actions/runs?bogus=', '--hostname', 'invalid.invalid']), /gh api .* failed/);
});

test('a collection pass spends at most its call budget, log reads included', () => {
  const gh = budgetedGh(2, () => ['ok']);
  gh(['a']);
  gh(['logs'], { raw: true });
  assert.throws(() => gh(['b']), /call budget of 2 spent/);
  assert.equal(gh.used(), 2);
});

test('a spent call budget is never an unreadable plan: originalPlanOf lets it through instead of answering null', () => {
  const rawLog = () => 'plan: {"mode":"subset","specs":["a.spec.ts"],"quarantined":[]}';
  // Budget runs out on the jobs call: the run is listed, its plan job never is.
  const gh = budgetedGh(1, () => [42]);
  assert.throws(() => originalPlanOf('abc', { repo: 'o/r', gh, rawLog }), BudgetSpent);
  // A plan GitHub truly cannot give (a failed call, no run, no plan job, no plan line) is still null, so unknown.
  assert.equal(originalPlanOf('abc', { repo: 'o/r', gh: () => { throw new Error('gh api failed: HTTP 404'); }, rawLog }), null);
  assert.equal(originalPlanOf('abc', { repo: 'o/r', gh: () => [], rawLog }), null);
  assert.equal(originalPlanOf('abc', { repo: 'o/r', gh: () => [7], rawLog: () => 'no plan here' }), null);
  assert.equal(classifyAgainst('e2e/a.spec.ts', [null]).verdict, 'unknown');
  assert.deepEqual(originalPlanOf('abc', { repo: 'o/r', gh: () => [7], rawLog }).specs, ['a.spec.ts']);
});

test('a window the budget did not finish is incomplete: never clean, never a bare miss count, and it says what was left', () => {
  const reset = { reset: { sha: 'c2', date: '2026-10-25T00:00:00Z', reason: 'r' }, read: true };
  const rows = [
    { runId: 1, workflow: 'ci.yml', spec: 'e2e/a.spec.ts', verdict: 'selected', flake: false, culprits: ['s1'] },
    { runId: 2, workflow: 'configured-suite.yml', spec: 'failure set unread', verdict: 'unread', flake: false, culprits: ['s2'] },
    { runId: 3, workflow: 'configured-suite.yml', spec: 'e2e/configured/b.spec.ts', verdict: 'unread', flake: false, culprits: ['s3'] },
    { runId: '-', workflow: 'configured-suite.yml', spec: 'job: configured-suite.yml runs unread', verdict: 'unread', flake: false, culprits: [] },
  ];
  const status = auditStatus({ rows, incidents: [], reset, today: '2026-11-08' });
  assert.deepEqual([status.status, status.unknown, status.misses, status.unread], ['incomplete', 0, 0, 3]);
  assert.equal(auditStatus({ rows: [...rows, { verdict: 'miss' }], incidents: [], reset, today: '2026-11-08' }).status, 'incomplete', 'a miss found before the budget ran out does not make the window complete');
  assert.equal(auditStatus({ rows, incidents: [{ spec: 'e2e/q.spec.ts' }], reset, today: '2026-11-08' }).status, 'blocked');
  const text = summarize({ rows, status, reset, calls: { used: 100, limit: 100 } });
  assert.match(text, /^### Selection miss audit: incomplete$/m);
  assert.match(text, /Incomplete: the call budget of 100 ran out after 100 call\(s\), so the configured-suite\.yml runs list, 1 red run failure set\(s\) and 1 failing item\(s\) were left unread\./);
  assert.doesNotMatch(text, /could not be read|could not give/, 'nothing the budget left is reported as unreadable');
  const whole = summarize({ rows: rows.slice(0, 1), status: auditStatus({ rows: rows.slice(0, 1), incidents: [], reset, today: '2026-11-08' }), reset, calls: { used: 40, limit: 100 } });
  assert.doesNotMatch(whole, /Incomplete/);
  assert.match(whole, /^Read in full: 40 of a budget of 100 call\(s\)\.$/m);
});

test('budgetedGh refuses with BudgetSpent, the one error the audit reads as not read rather than unreadable', () => {
  const gh = budgetedGh(0, () => ['ok']);
  assert.throws(() => gh(['a']), (e) => e instanceof BudgetSpent && /call budget of 0 spent/.test(e.message));
  assert.equal(gh.limit, 0);
});

// The CLI end to end against a stand-in `gh` on PATH: one red ci.yml run in the window, nothing
// before it (so no git range is read), and a merge-group CI run whose plan job prints no plan.
function auditWithFakeGh(calls, mode = 'plain') {
  // The child must not write its made-up report into a CI job's step summary.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'GITHUB_STEP_SUMMARY' && k !== 'GITHUB_ACTIONS'));
  const dir = mkdtempSync(path.join(tmpdir(), 'audit-gh-'));
  const now = new Date(Date.now() - 86_400_000).toISOString();
  const before = new Date(Date.now() - 8 * 86_400_000).toISOString();
  const later = new Date(Date.now() - 43_200_000).toISOString();
  // plain: no rerun evidence. retry: the run's own retry passed and printed the spec. retry-unlisted:
  // the retry passed but printed no such spec. retry-log-fails: GitHub will not give the retry log. retry-old-gh: as retry, with a gh that does not know the escape-sequence flag.
// elsewhere: a green merge-group run on the commit ran it; elsewhere-pr: only a pull_request run did.
// context: a red run before the window already failed the spec, which the judged run inherits;
// context2: and a second judged run fails it again after that. miss: the retry failed the spec
// again and the culprit's readable plan left it out.
  writeFileSync(path.join(dir, 'gh'), `#!/usr/bin/env node
const mode = ${JSON.stringify(mode)};
const a = process.argv.slice(3); const url = a[0];
const out = (...v) => { for (const x of v) console.log(JSON.stringify(x)); };
const retried = mode.startsWith('retry') && mode !== 'retry-unlisted' ? ['e2e/a.spec.ts'] : [];
// gh as GitHub's runners carry it refuses a log's colour codes without the flag; an older gh does
// not know the flag (retry-old-gh).
const flag = '--allow-escape-sequences';
const refuse = (why) => { process.stderr.write(why); process.exit(1); };
if (mode === 'retry-old-gh' ? a.includes(flag) : /\\/logs$/.test(url) && !a.includes(flag)) refuse(mode === 'retry-old-gh' ? 'unknown flag: ' + flag : 'the response contains terminal escape sequences; pass ' + flag);
if (/workflows\\/ci\\.yml\\/runs\\?head_sha=/.test(url)) out({ id: 11, event: 'push', conclusion: 'failure' }, ...(mode === 'elsewhere' ? [{ id: 12, event: 'merge_group', conclusion: 'success' }] : mode === 'elsewhere-pr' ? [{ id: 12, event: 'pull_request', conclusion: 'success' }] : []));
else if (/workflows\\/ci\\.yml\\/runs/.test(url)) out(...(mode.startsWith('context') ? [{ id: 10, head_sha: 'e'.repeat(40), conclusion: 'failure', created_at: '${before}' }] : []), { id: 11, head_sha: 'f'.repeat(40), conclusion: 'failure', created_at: '${now}' }, ...(mode === 'context2' ? [{ id: 13, head_sha: 'd'.repeat(40), conclusion: 'failure', created_at: '${later}' }] : []));
else if (/runs\\/1[03]\\/jobs/.test(url)) out({ id: 21, name: 'E2E 1/4 (subset)', conclusion: 'failure' });
else if (/jobs\\/22\\/logs/.test(url) && mode === 'retry-log-fails') { process.stderr.write('HTTP 500'); process.exit(1); }
else if (/runs\\/11\\/jobs/.test(url)) out({ id: 21, name: 'E2E 1/4 (subset)', conclusion: 'failure' }, ...(mode.startsWith('retry') ? [{ id: 22, name: 'E2E retry (failed specs, same commit)', conclusion: 'success' }] : mode === 'miss' ? [{ id: 22, name: 'E2E retry (failed specs, same commit)', conclusion: 'failure' }] : []));
else if (/check-runs\\/22\\/annotations/.test(url)) out({ path: 'e2e/a.spec.ts', annotation_level: 'failure' });
else if (/jobs\\/41\\/logs/.test(url) && mode === 'miss') process.stdout.write('plan: {"mode":"subset","specs":["b.spec.ts"],"quarantined":[]}\\n');
else if (/check-runs\\/21\\/annotations/.test(url)) out({ path: 'e2e/a.spec.ts', annotation_level: 'failure' });
else if (/jobs\\/22\\/logs/.test(url)) process.stdout.write('2026-12-13T00:00:00Z ' + JSON.stringify({ specs: retried, filters: [], unreported: [], unreportedFilters: [] }) + '\\n');
else if (/actions\\/runs\\?head_sha=/.test(url)) out(31);
else if (/runs\\/31\\/jobs/.test(url)) out(41);
else if (/runs\\/12\\/jobs/.test(url)) out(42);
else if (/jobs\\/41\\/logs/.test(url)) process.stdout.write('no plan printed\\n');
else if (/jobs\\/42\\/logs/.test(url)) process.stdout.write('plan: {"mode":"subset","specs":["a.spec.ts"],"quarantined":[]}\\n');
`);
  chmodSync(path.join(dir, 'gh'), 0o755);
  try {
    const res = spawnSync(process.execPath, [new URL('./e2e-selection-misses.mjs', import.meta.url).pathname, '--days', '7', '--calls', String(calls), '--workflow', 'ci.yml', '--landings', '1', '--json'],
      { encoding: 'utf8', timeout: 60_000, windowsHide: true, env: { ...env, PATH: `${dir}${path.delimiter}${process.env.PATH}`, GH_REPO: 'o/r' } });
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const posix = { skip: process.platform === 'win32' && 'the stand-in gh is a POSIX shebang script' };
const verdicts = (audit) => audit.rows.map((r) => [r.spec, r.verdict]);

test('end to end: a budget spent mid-window reports the run incomplete, never unknown; a plan GitHub has not got stays unknown', posix, () => {
  // 3 calls: the runs list, the red run's jobs and its annotations; the rerun evidence is never reached.
  const spent = auditWithFakeGh(3);
  assert.deepEqual(verdicts(spent), [['e2e/a.spec.ts', 'unread']]);
  assert.equal(spent.status.unread, 1);
  assert.equal(spent.status.unknown, 0);
  assert.notEqual(spent.status.status, 'clean');
  assert.deepEqual([spent.calls, spent.budget], [3, 3]);
  // 4 calls: the runs on the commit are read (no other run), the culprit's plan is not.
  assert.deepEqual(verdicts(auditWithFakeGh(4)), [['e2e/a.spec.ts', 'unread']]);
  // 2 calls: the failure set itself is the part left unread.
  assert.deepEqual(verdicts(auditWithFakeGh(2)), [['failure set unread', 'unread']]);
  // Enough calls: the plan job's log has no plan, which is a plan GitHub cannot give: unknown.
  const full = auditWithFakeGh(100);
  assert.deepEqual(verdicts(full), [['e2e/a.spec.ts', 'unknown']]);
  assert.equal(full.status.unread, 0);
  assert.equal(full.calls, 7);
});

test('end to end, rerun rule: a spec that passed on a rerun of the same commit is listed, not counted; no rerun keeps the verdict', posix, () => {
  // RR2: the run's own retry passed and printed the spec. No plan is read for it.
  const retry = auditWithFakeGh(100, 'retry');
  assert.deepEqual(verdicts(retry), [['e2e/a.spec.ts', 'passed-on-rerun']]);
  assert.deepEqual([retry.status.misses, retry.status.unknown, retry.rows[0].flake, retry.calls], [0, 0, true, 4]);
  // RR9: with exactly the calls RR2 needed, the excusal stands; the budget runs out on nothing it needs.
  assert.deepEqual(verdicts(auditWithFakeGh(4, 'retry')), [['e2e/a.spec.ts', 'passed-on-rerun']]);
  assert.deepEqual(verdicts(auditWithFakeGh(4, 'retry-old-gh')), [['e2e/a.spec.ts', 'passed-on-rerun']], 'an older gh is asked again without the flag');
  // RR2 needs the spec among the retry's printed specs: a green retry alone is no evidence.
  assert.deepEqual(verdicts(auditWithFakeGh(100, 'retry-unlisted')), [['e2e/a.spec.ts', 'unknown']]);
  // RR4: a green merge-group run on the same commit printed a plan that ran the spec.
  const elsewhere = auditWithFakeGh(100, 'elsewhere');
  assert.deepEqual(verdicts(elsewhere), [['e2e/a.spec.ts', 'passed-on-rerun']]);
  assert.equal(elsewhere.status.unknown, 0);
  // RR9: the budget runs out reading the other run's plan: unread, never excused or unknown.
  assert.deepEqual(verdicts(auditWithFakeGh(5, 'elsewhere')), [['e2e/a.spec.ts', 'unread']]);
  // A pull_request run tests a merge ref, not the commit: no evidence.
  assert.deepEqual(verdicts(auditWithFakeGh(100, 'elsewhere-pr')), [['e2e/a.spec.ts', 'unknown']]);
  // Failed on every attempt (the retry failed it again) and the culprit's plan left it out: a miss, as before.
  const miss = auditWithFakeGh(100, 'miss');
  assert.deepEqual([verdicts(miss), miss.status.misses], [[['e2e/a.spec.ts', 'miss']], 1]);
  // RR8: a retry log GitHub will not give is no evidence, and the run's failure set still stands.
  const refused = auditWithFakeGh(100, 'retry-log-fails');
  assert.deepEqual(verdicts(refused), [['e2e/a.spec.ts', 'unknown']]);
  // ...and the report names the read that failed, so an unknown has a cause to look up.
  assert.deepEqual(refused.failures, ['gh api repos/o/r/actions/jobs/22/logs failed: HTTP 500']);
  const text = summarize({ rows: refused.rows, status: refused.status, reset: refused.reset, calls: { used: 1, limit: 2, failures: refused.failures } });
  assert.match(text, /^1 GitHub read\(s\) failed, .* The first: gh api .*HTTP 500$/m);
});

test('end to end, RR9: rerun evidence the budget stopped on the last context run leaves the window incomplete, never clean', posix, () => {
  // 5 calls: the runs list, both red runs' jobs and annotations; the context run's rerun evidence is not read.
  const spent = auditWithFakeGh(5, 'context');
  assert.deepEqual(verdicts(spent), [['e2e/a.spec.ts', 'unread']]);
  assert.equal(spent.rows[0].runId, 10);
  assert.equal(spent.status.unread, 1);
  // With the evidence read (none), the judged run only inherited the spec: nothing to judge.
  const full = auditWithFakeGh(100, 'context');
  assert.deepEqual([verdicts(full), full.status.unread], [[], 0]);
  // 8 calls: the middle judged run inherits the spec and the next run fails it again, so its rerun
  // evidence is read (RR7); the budget stops that read, which is listed, not dropped.
  const middle = auditWithFakeGh(8, 'context2');
  assert.deepEqual([verdicts(middle), middle.rows[0]?.runId, middle.status.unread], [[['e2e/a.spec.ts', 'unread']], 11, 1]);
  assert.deepEqual(verdicts(auditWithFakeGh(100, 'context2')), []);
});

test('offline reads only the newest culprit plan, which alone decides; configured still reads every candidate', () => {
  const plans = { n: subset(['a.spec.ts']), m: subset([]), o: null, q: subset([], { quarantined: ['e2e/a.spec.ts'] }), f: { mode: 'full', specs: [], quarantined: [] } };
  for (const order of [['n', 'm', 'o'], ['m', 'n'], ['o', 'n'], ['q', 'n'], ['f', 'm'], ['m']]) {
    const asked = [];
    const read = (sha) => { asked.push(sha); return plans[sha]; };
    const { plans: few, complete } = plansToJudge(order, { kind: 'offline', rangeRead: true, read });
    assert.deepEqual([asked, complete], [[order[0]], true], 'one plan read');
    const all = order.map((k) => plans[k]);
    assert.equal(classifyAgainst('e2e/a.spec.ts', few).verdict, classifyAgainst('e2e/a.spec.ts', all).verdict, `same verdict for ${order}`);
  }
  const asked = [];
  const conf = plansToJudge(['n', 'm'], { kind: 'configured', rangeRead: false, read: (sha) => { asked.push(sha); return plans[sha]; } }).plans;
  assert.deepEqual([asked, conf.length, conf.at(-1)], [['n', 'm'], 3, null]);
});

test('a budget spent partway through the culprits keeps what it read: a configured miss already found stands, the rest is unread', () => {
  const plan = (specs) => ({ mode: 'subset', specs: [], quarantined: [], configured: { specs, quarantined: [] } });
  const reader = (list, budget) => { let left = budget; return (sha) => { if (left-- <= 0) throw new BudgetSpent(0); return list[sha]; }; };
  const list = { a: plan([]), b: plan(['x.spec.ts']), c: plan(['x.spec.ts']) };
  const leftOut = plansToJudge(['a', 'b', 'c'], { kind: 'configured', rangeRead: true, read: reader(list, 1) });
  assert.deepEqual([leftOut.plans.length, leftOut.complete], [1, false]);
  assert.equal(judge('e2e/configured/x.spec.ts', leftOut, { kind: 'configured' }).verdict, 'miss', 'one candidate that left the spec out decides');
  const keptIn = plansToJudge(['b', 'c', 'a'], { kind: 'configured', rangeRead: true, read: reader(list, 2) });
  assert.equal(judge('e2e/configured/x.spec.ts', keptIn, { kind: 'configured' }).verdict, 'unread', 'the unread candidate could still leave it out');
  assert.equal(judge('job: E2E 1/4', keptIn, { kind: 'configured' }).verdict, 'not-a-spec');
  const offline = plansToJudge(['n'], { kind: 'offline', rangeRead: true, read: reader({}, 0) });
  assert.deepEqual([offline, judge('e2e/a.spec.ts', offline, {}).verdict], [{ plans: [], complete: false }, 'unread']);
  assert.equal(judge('e2e/a.spec.ts', { plans: [null], complete: true }, {}).verdict, 'unknown', 'a plan GitHub could not give stays unknown');
});

test('RR7: a spec excused at a run leaves its set, so a later run that fails it again introduces it', () => {
  const runs = [
    { sha: 'a', conclusion: 'success', specs: [] },
    { sha: 'n', conclusion: 'failure', specs: ['e2e/s.spec.ts', 'job: Factory gates'], excused: new Set(['e2e/s.spec.ts']) },
    { sha: 'n1', conclusion: 'failure', specs: ['e2e/s.spec.ts', 'job: Factory gates'] },
  ];
  assert.deepEqual(newlyFailing(runs).map((r) => r.specs), [['e2e/s.spec.ts', 'job: Factory gates'], ['e2e/s.spec.ts']]);
  // Without the excusal the second failure is inherited, as before.
  assert.deepEqual(newlyFailing(runs.map((r) => ({ ...r, excused: undefined }))).map((r) => r.specs), [['e2e/s.spec.ts', 'job: Factory gates'], []]);
});

test('RR2: a green retry excuses only shard-annotated specs it printed among its specs, never unreported files', () => {
  const log = `2026-12-13T00:00:00Z ${JSON.stringify({ specs: ['e2e/a.spec.ts'], filters: [], unreported: ['e2e/b.spec.ts'], unreportedFilters: [] })}\n`;
  const printed = retriedSpecs(log);
  assert.deepEqual([...printed], ['e2e/a.spec.ts']);
  assert.equal(retriedSpecs('no such line'), null);
  assert.equal(retriedSpecs('{"specs": oops'), null);
  const shardItems = ['e2e/a.spec.ts', 'e2e/b.spec.ts', 'e2e/c.spec.ts', 'job: E2E 2/4 (subset)'];
  assert.deepEqual([...retryPassed({ retry: { conclusion: 'success' }, shardItems, printed })], ['e2e/a.spec.ts'], 'b was a first run, c (a load error) was never retried');
  assert.equal(retryPassed({ retry: { conclusion: 'failure' }, shardItems, printed }).size, 0);
  assert.equal(retryPassed({ retry: undefined, shardItems, printed }).size, 0);
  assert.equal(retryPassed({ retry: { conclusion: 'success' }, shardItems, printed: null }).size, 0, 'an unreadable retry log is no evidence');
});

test('RR3: a configured spec passed on its in-run retry only when every failing test of it ended passed', () => {
  const log = (block, errors, capped = false) => [
    ...errors.map((e) => `2026-12-13T00:00:00Z ##[error]${e}`),
    ...(capped ? ['##[error]3 further spec(s) were not clean - the full list is in this log.'] : []),
    'failure set (abc):',
    ...(block ? ['failing specs:', ...block.map((b) => `  ${b}`)] : []),
  ].join('\n');
  const both = ['flaky.spec.ts::same title', 'flaky.spec.ts::same title', 'real.spec.ts::t'];
  const errs = ['flaky.spec.ts - same title (failed then passed)', 'flaky.spec.ts - same title (failed then passed)', 'real.spec.ts - t (failed then failed)'];
  assert.deepEqual([...configuredRetryPassed(log(both, errs))], ['e2e/configured/flaky.spec.ts']);
  assert.equal(configuredRetryPassed(log(both, errs.slice(1))).size, 0, 'two entries, one annotation: the other test is unseen');
  assert.equal(configuredRetryPassed(log(both, [errs[0], 'flaky.spec.ts - same title (failed then failed)', errs[2]])).size, 0, 'one test failed both times');
  assert.equal(configuredRetryPassed(log(both, errs, true)).size, 0, 'past the annotation cap nothing is evidence');
  assert.equal(configuredRetryPassed(log(null, errs)).size, 0, 'an older log without the exact block is no evidence');
  assert.equal(configuredRetryPassed(log(['x.spec.ts::t'], ['x.spec.ts - t (timedOut then passed)'])).size, 0, 'a status the pattern does not read is no evidence');
  assert.equal(configuredRetryPassed(log(['x.spec.ts::t'], ['x.spec.ts - t (passed)'])).size, 0);
});

test('RR4: another green run counts only when it ran the spec', () => {
  const spec = 'e2e/a.spec.ts';
  assert.equal(ranElsewhere(spec, { kind: 'offline', plan: subset(['a.spec.ts']) }), true);
  assert.equal(ranElsewhere(spec, { kind: 'offline', plan: { mode: 'full', specs: [], quarantined: [] } }), true);
  assert.equal(ranElsewhere(spec, { kind: 'offline', plan: subset([]) }), false, 'a merge group that did not select it gives no evidence');
  assert.equal(ranElsewhere(spec, { kind: 'offline', plan: subset(['a.spec.ts'], { quarantined: [spec] }) }), false);
  assert.equal(ranElsewhere(spec, { kind: 'offline', plan: { mode: 'full', specs: [], quarantined: [spec] } }), false);
  assert.equal(ranElsewhere(spec, { kind: 'offline', plan: null }), false);
  const full = { mode: 'full', specs: [], quarantined: [] };
  assert.equal(ranElsewhere('e2e/catalog/calibration.spec.ts', { kind: 'offline', plan: full }), false, 'the shards never run a catalog spec');
  assert.equal(ranElsewhere('e2e/catalog/a.spec.ts', { kind: 'offline', plan: subset(['a.spec.ts']) }), false, 'a same-named file is not the selected spec');
  const c = 'e2e/configured/b.spec.ts';
  assert.equal(ranElsewhere(c, { kind: 'configured', allowedSkips: new Set(), quarantined: new Set() }), true);
  assert.equal(ranElsewhere(c, { kind: 'configured', allowedSkips: new Set(['b.spec.ts']), quarantined: new Set() }), false);
  assert.equal(ranElsewhere(c, { kind: 'configured', allowedSkips: new Set(), quarantined: new Set([c]) }), false);
  assert.equal(ranElsewhere(c, { kind: 'configured', allowedSkips: null, quarantined: null }), false, 'an unread manifest is no evidence');
});

test('passed-on-rerun is listed in the summary and the table, and counts neither as a miss nor as unknown', () => {
  const reset = { reset: { sha: 'c2', date: '2026-10-25T00:00:00Z', reason: 'r' }, read: true };
  const rows = [{ runId: 1, workflow: 'ci.yml', spec: 'e2e/a.spec.ts', verdict: 'passed-on-rerun', flake: true, culprits: ['s1'] }];
  const status = auditStatus({ rows, incidents: [], reset, today: '2026-11-08' });
  assert.deepEqual([status.status, status.misses, status.unknown], ['clean', 0, 0]);
  assert.equal(auditStatus({ rows, incidents: [{ spec: 'e2e/a.spec.ts' }], reset, today: '2026-11-08' }).status, 'blocked', 'a quarantine incident still blocks');
  const text = summarize({ rows, status, reset });
  assert.match(text, /^1 of them failed and then passed on a rerun of the same commit: listed, not counted/m);
  assert.match(text, /\| `e2e\/a\.spec\.ts` \| s1 \| passed-on-rerun \(flake: investigate\) - failed, then passed on a rerun of the same commit/);
});
