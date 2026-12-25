// guards: benchmarks/harness/lib/codex.mjs, benchmarks/harness/short/**, benchmarks/harness/lib/subscription.mjs, benchmarks/harness/lib/ledger.mjs, scripts/short-bench.mjs
//
// THE SHORT-PROMPT SET of #3433 (docs/work-specs/agent-polished-default/spec.md D2, AC-1), at zero
// tokens: the brief file's shape, the S phases the ledger takes and the harness bench refuses, and
// how a cloud session's children reach the subscription without a key.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadJudge } from '../benchmarks/harness/lib/judge.mjs';
import { EARLIER_BRIEF_FILES, ladderJudge } from '../benchmarks/harness/lib/ladder.mjs';
import { appendEntry, emptyLedger } from '../benchmarks/harness/lib/ledger.mjs';
import { assertNoKeys, SESSION_PROXY, sessionProxyEnv, subscriptionEnv } from '../benchmarks/harness/lib/subscription.mjs';
import { refuseBuild } from './harness-bench.mjs';
import { compareStages, funding, ranIn, resumeRefusal, setBriefs, SHORT_BRIEFS, shortPhase, skillHash, tallyShort } from './short-bench.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'short-bench-'));

test('the short set is sixteen one-line, typeless briefs with ids of their own', () => {
  const file = JSON.parse(readFileSync(SHORT_BRIEFS, 'utf8'));
  assert.equal(file.version, 1);
  const briefs = file.briefs;
  assert.equal(briefs.length, 16, 'D2: sixteen short briefs');
  const ids = briefs.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  const earlier = new Set(EARLIER_BRIEF_FILES.filter((f) => existsSync(path.join(ROOT, f))).flatMap((f) => {
    const doc = JSON.parse(readFileSync(path.join(ROOT, f), 'utf8'));
    return (Array.isArray(doc) ? doc : doc.briefs ?? []).map((b) => b.id);
  }));
  for (const b of briefs) {
    assert.match(b.id, /^short-[a-z0-9-]+$/, `${b.id}: a stable short- id`);
    assert.ok(!earlier.has(b.id), `${b.id} is already a brief elsewhere`);
    assert.equal(b.kind, 'noacg', `${b.id}: a library graphic`);
    assert.equal(b.type, null, `${b.id}: typeless, as the agent door has no type picker`);
    assert.equal(typeof b.prompt, 'string');
    assert.ok(b.prompt.trim().length > 0 && b.prompt.length <= 120, `${b.id}: a short prompt (${b.prompt.length} characters)`);
    assert.ok(!/\n/.test(b.prompt), `${b.id}: one line`);
    assert.ok(b.stress && typeof b.stress === 'object' && !Array.isArray(b.stress), `${b.id}: stress is an object`);
    for (const [k, v] of Object.entries(b.stress)) assert.equal(typeof v, 'string', `${b.id}: stress ${k} is a string`);
    assert.ok(Array.isArray(b.expect?.actions), `${b.id}: expect.actions is a list`);
    assert.equal(typeof b.judge, 'string', `${b.id}: a judge note`);
  }
  // The tuning and sealed exam briefs are 221 characters and up: the set must be well under them.
  assert.ok(Math.max(...briefs.map((b) => b.prompt.length)) < 120);
  assert.deepEqual(setBriefs('short', ['short-up-next']).map((b) => b.id), ['short-up-next']);
  assert.throws(() => setBriefs('short', ['nope']), /no short brief nope/);
});

test('S phases: the ledger takes them, the harness bench does not build them', () => {
  assert.equal(shortPhase('S1'), 'S1');
  for (const bad of ['S01', 'L1', 'H3', 'short', '', undefined]) assert.throws(() => shortPhase(bad), /short-prompt phase/);
  const ledger = emptyLedger();
  appendEntry(ledger, { kind: 'session', phase: 'S1', stage: 'baseline', arm: 'baseline', funding: 'subscription', outcome: 'delivered', brief: 'short-up-next' });
  assert.throws(() => appendEntry(ledger, { kind: 'session', phase: 'S1', funding: 'subscription', outcome: 'delivered', listCostCents: 5 }), /a cost on an entry the credit did not fund/);
  assert.match(refuseBuild(emptyLedger(), 'S1', ['subscription']), /scripts\/short-bench\.mjs/);
});

test('a cloud session\'s children reach the subscription through its proxy, and nothing else of ours', () => {
  const cloud = { CLAUDE_CODE_REMOTE: 'true', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_1', ANTHROPIC_BASE_URL: 'https://proxy.example', HTTPS_PROXY: 'http://p:1', NODE_EXTRA_CA_CERTS: '/ca.pem', OPENAI_API_KEY: 'k', ANTHROPIC_BENCH_API_KEY: 'b', GH_TOKEN: 'g' };
  assert.equal(sessionProxyEnv({ ANTHROPIC_BASE_URL: 'https://x' }), null, 'not a cloud session');
  assert.equal(sessionProxyEnv({ CLAUDE_CODE_REMOTE: 'true', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_1' }), null, 'no proxy to use');
  assert.equal(sessionProxyEnv({ CLAUDE_CODE_REMOTE: 'true', ANTHROPIC_BASE_URL: 'https://x' }), null, 'no cloud session id');
  assert.deepEqual(sessionProxyEnv(cloud), { ANTHROPIC_BASE_URL: 'https://proxy.example', [SESSION_PROXY]: '1', HTTPS_PROXY: 'http://p:1', NODE_EXTRA_CA_CERTS: '/ca.pem' });

  const home = tmp();
  const env = subscriptionEnv({ token: null, sessionProxy: true, home, pathDirs: ['/bin'], from: cloud });
  assert.equal(env.ANTHROPIC_BASE_URL, 'https://proxy.example');
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
  for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_BENCH_API_KEY', 'GH_TOKEN', 'CLAUDE_CODE_REMOTE', 'CLAUDE_CODE_REMOTE_SESSION_ID']) assert.equal(env[k], undefined, `${k} stays out`);
  assert.doesNotThrow(() => assertNoKeys(env));
  // The base URL passes only beside the marker and without a token; any key still refuses.
  assert.throws(() => assertNoKeys({ ...env, ANTHROPIC_API_KEY: 'k' }), /ANTHROPIC_API_KEY/);
  assert.throws(() => assertNoKeys({ ...env, CLAUDE_CODE_OAUTH_TOKEN: 't' }), /ANTHROPIC_BASE_URL/);
  assert.throws(() => assertNoKeys({ ANTHROPIC_BASE_URL: 'https://gateway.example' }), /ANTHROPIC_BASE_URL/);
  // Asked for outside a cloud session, or not asked for: the token is still required.
  assert.throws(() => subscriptionEnv({ token: null, sessionProxy: true, home, pathDirs: [], from: {} }), /CLAUDE_CODE_OAUTH_TOKEN/);
  assert.throws(() => subscriptionEnv({ token: null, home, pathDirs: [], from: cloud }), /CLAUDE_CODE_OAUTH_TOKEN/);
  // With a token, the token is used and the proxy is not.
  const owned = subscriptionEnv({ token: 'oauth', sessionProxy: true, home, pathDirs: [], from: cloud });
  assert.equal(owned.CLAUDE_CODE_OAUTH_TOKEN, 'oauth');
  assert.equal(owned.ANTHROPIC_BASE_URL, undefined);
});

test('the bench funds its children with the token first, a cloud session\'s proxy second, else nothing', () => {
  const cloud = { CLAUDE_CODE_REMOTE: 'true', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_1', ANTHROPIC_BASE_URL: 'https://proxy.example' };
  assert.deepEqual(funding({ token: 't', from: cloud }), { token: 't', sessionProxy: false });
  assert.deepEqual(funding({ token: undefined, from: cloud }), { token: null, sessionProxy: true });
  assert.throws(() => funding({ token: undefined, from: { CLAUDE_CODE_REMOTE: 'true' } }), /no Claude Code cloud session proxy/);
  assert.throws(() => funding({ token: undefined, from: {} }), /nothing can reach the subscription/);
});

test('two stages in one run directory: each tallies alone, over the whole set, and a resumed run skips what ran', () => {
  const runDir = tmp();
  const fingerprint = ladderJudge(ROOT).fingerprint;
  const cell = (brief, arm, outcome) => {
    const dir = path.join(runDir, 'cells', `${brief}.${arm}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'cell.json'), JSON.stringify({ brief, arm, model: 'm', outcome, notionalUsd: 1, wallSeconds: 100, shape: { ok: true }, validation: { ok: true, errors: [] }, operator: { missing: [] } }));
  };
  cell('short-up-next', 'baseline', 'delivered');
  cell('short-up-next', 'polished', 'delivered');
  cell('short-guest-quote', 'polished', 'paused');
  const reading = (id, airable) => JSON.stringify({ judge: fingerprint, task: 'single', id, brief: id.split('.')[0], answer: { airable, basicMistakes: [] } });
  writeFileSync(path.join(runDir, 'judgements.jsonl'), [1, 2, 3].flatMap(() => [reading('short-up-next.baseline', true), reading('short-up-next.polished', false)]).join('\n') + '\n');
  assert.throws(() => tallyShort({ runDir }), /name one with --stage/);
  const base = tallyShort({ runDir, stage: 'baseline' });
  const pol = tallyShort({ runDir, stage: 'polished' });
  assert.equal(base.all.briefs, 16, 'the whole set, so a missing brief shows');
  assert.equal(base.verdict, 'incomplete');
  assert.equal(base.rows.find((r) => r.brief === 'short-up-next').usable, true);
  assert.equal(pol.rows.find((r) => r.brief === 'short-up-next').usable, false, "the polished cell is judged by its own readings only");
  assert.equal(ranIn(runDir, 'short-up-next.baseline'), true);
  assert.equal(ranIn(runDir, 'short-guest-quote.polished'), false, 'a paused cell runs again');
  assert.equal(ranIn(runDir, 'short-quick-poll.baseline'), false);
});

test('the intensity set is three short prompts, each plain, turned down and turned up', () => {
  const ids = setBriefs('intensity').map((b) => b.id);
  assert.equal(ids.length, 9);
  for (const id of ids.filter((i) => i.endsWith('-plain'))) {
    const stem = id.slice(0, -'plain'.length);
    assert.ok(ids.includes(`${stem}subtle`) && ids.includes(`${stem}impressive`), `${id} has no quieter or stronger pair`);
  }
  const short = setBriefs('short').map((b) => b.prompt);
  for (const b of setBriefs('intensity').filter((x) => x.id.endsWith('-plain'))) assert.ok(short.includes(b.prompt), `${b.id} is not the short set's prompt`);
});

test('the tuning set is the harness\'s 15 long library briefs, and a stage resumes only as it started', () => {
  const tuning = setBriefs('tuning');
  assert.equal(tuning.length, 15, 'the OGraf brief stays out, as in the harness');
  assert.ok(tuning.every((b) => b.kind === 'noacg'));
  assert.throws(() => setBriefs('exam'), /--set exam/);
  const summary = { phase: 'S2', set: 'short', stages: { polished: { model: 'm', effort: 'high', plugin: 'cli/plugin' }, baseline: { model: 'm', effort: 'high' } } };
  const asked = { phase: 'S2', set: 'short', stage: 'polished', model: 'm', effort: 'high', plugin: 'cli/plugin' };
  assert.equal(resumeRefusal(summary, asked), null);
  assert.equal(resumeRefusal({}, asked), null, 'a new directory');
  assert.equal(resumeRefusal(summary, { ...asked, stage: 'other', effort: 'max' }), null, 'a new stage');
  assert.match(resumeRefusal(summary, { ...asked, effort: 'max' }), /another effort/);
  assert.match(resumeRefusal(summary, { ...asked, model: 'x', plugin: 'old/plugin' }), /another model and plugin/);
  assert.equal(resumeRefusal(summary, { ...asked, stage: 'baseline' }), null, 'a stage recorded before plugins were is the default plugin');
  assert.match(resumeRefusal(summary, { ...asked, phase: 'S3' }), /S2 run, not S3/);
  assert.match(resumeRefusal(summary, { ...asked, set: 'tuning' }), /short set, not tuning/);
  const hashed = { ...summary, stages: { polished: { ...summary.stages.polished, skill: 'aaa' } } };
  assert.equal(resumeRefusal(hashed, { ...asked, skill: 'aaa' }), null);
  assert.match(resumeRefusal(hashed, { ...asked, skill: 'bbb' }), /another skill/, 'a skill edited in place is another skill');
  const plugin = tmp();
  mkdirSync(path.join(plugin, 'skills', 'g'), { recursive: true });
  writeFileSync(path.join(plugin, 'skills', 'g', 'SKILL.md'), 'one');
  const docs = tmp();
  const first = skillHash(plugin, docs);
  writeFileSync(path.join(plugin, 'skills', 'g', 'SKILL.md'), 'two');
  assert.notEqual(skillHash(plugin, docs), first);
  writeFileSync(path.join(plugin, 'skills', 'g', 'SKILL.md'), 'one');
  writeFileSync(path.join(docs, 'SKILL.md'), 'docs');
  assert.notEqual(skillHash(plugin, docs), first, 'the skill noacg docs prints counts too');
});

test('the comparison counts the exam judge\'s combined pair answers, a tie as no win, and lists what was not paired', () => {
  const runDir = tmp();
  const cell = (brief, arm, extra = {}) => {
    const dir = path.join(runDir, 'cells', `${brief}.${arm}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'cell.json'), JSON.stringify({ brief, arm, outcome: 'delivered', capture: { frames: 20 }, validation: { ok: true, errors: [] }, operator: { missing: [] }, ...extra }));
  };
  for (const b of ['short-up-next', 'short-guest-quote', 'short-quick-poll', 'short-darts-score']) cell(b, 'baseline');
  cell('short-up-next', 'polished');
  cell('short-guest-quote', 'polished', { operator: { missing: ['pause'] } });
  cell('short-quick-poll', 'polished');
  cell('short-news-ticker', 'polished');
  cell('short-darts-score', 'polished', { outcome: 'not-ready' });
  cell('short-episode-title', 'baseline');
  cell('short-episode-title', 'polished', { outcome: 'paused', capture: undefined });
  {
    const fp = loadJudge(path.join(ROOT, 'benchmarks', 'harness', 'judge')).fingerprint;
    const pair = (n, o, combined, airableNew = true) => JSON.stringify({ judge: fp, task: 'pairwise', id: `${o}|${n}`, combined, orders: [{ a: n, b: o, answer: { airable: { A: airableNew, B: true } } }, { a: o, b: n, answer: { airable: { A: true, B: true } } }] });
    writeFileSync(path.join(runDir, 'judgements.jsonl'), [
      pair('short-up-next.polished', 'short-up-next.baseline', 'short-up-next.polished'),
      pair('short-guest-quote.polished', 'short-guest-quote.baseline', 'tie', false),
      JSON.stringify({ judge: 'another-judge', task: 'pairwise', id: 'short-quick-poll.baseline|short-quick-poll.polished', combined: 'short-quick-poll.polished', orders: [] }),
    ].join('\n') + '\n');
    writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify({ phase: 'S2', set: 'short' }));
    const c = compareStages({ runDir, newStage: 'polished', oldStage: 'baseline' });
    assert.equal(c.briefs, 16);
    assert.equal(c.judged, 3, "two pairs and one default; another judge's answer does not count");
    assert.deepEqual(c.won, { polished: 1, baseline: 1, tie: 1 });
    assert.deepEqual(c.preferredByJudge, { polished: 1, baseline: 0 }, 'a default is not the judge preferring');
    assert.deepEqual(c.wonByDefault, ['short-darts-score (baseline)'], 'a stage that did not hand in loses its brief');
    assert.ok(c.notPaired.includes('short-news-ticker'), 'a brief one stage has not run yet decides nothing');
    assert.ok(c.notPaired.includes('short-episode-title'), 'a paused cell may still run: it decides nothing');
    assert.equal(c.complete, false);
    assert.ok(c.notPaired.includes('short-quick-poll'), 'both captured and not answered: undecided, never a default');
    assert.equal(c.newBasicMistakes, null, 'no singles here');
    assert.deepEqual(c.validatorOrMissing.polished, ['short-guest-quote']);
    assert.deepEqual(c.pairNotAirable.polished, ['short-guest-quote']);
    assert.deepEqual(c.pairNotAirable.baseline, []);
  }
});

test('the basic-mistake count stays open while any delivered graphic lacks its singles', () => {
  const runDir = tmp();
  const ids = setBriefs('short').map((b) => b.id);
  for (const b of ids) for (const a of ['baseline', 'polished']) {
    const dir = path.join(runDir, 'cells', `${b}.${a}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'cell.json'), JSON.stringify({ brief: b, arm: a, outcome: 'delivered', capture: { frames: 20 }, shape: { ok: true }, validation: { ok: true, errors: [] }, operator: { missing: [] } }));
  }
  const fp = ladderJudge(ROOT).fingerprint;
  const exam = loadJudge(path.join(ROOT, 'benchmarks', 'harness', 'judge')).fingerprint;
  const single = (id) => JSON.stringify({ judge: fp, task: 'single', id, brief: id.split('.')[0], answer: { airable: true, basicMistakes: [] } });
  const pair = (b) => JSON.stringify({ judge: exam, task: 'pairwise', id: `${b}.baseline|${b}.polished`, combined: 'tie', orders: [] });
  // Every pair answered; every graphic has its singles but the new guest quote.
  const lines = [...ids.map(pair), ...[1, 2, 3].flatMap(() => ids.flatMap((b) => [single(`${b}.baseline`), ...(b === 'short-guest-quote' ? [] : [single(`${b}.polished`)])]))];
  writeFileSync(path.join(runDir, 'judgements.jsonl'), `${lines.join('\n')}\n`);
  writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify({ phase: 'S3', set: 'short' }));
  const c = compareStages({ runDir, newStage: 'polished', oldStage: 'baseline' });
  assert.equal(c.notPaired.length, 0, 'every pair is decided');
  assert.deepEqual(c.singlesMissing, ['short-guest-quote.polished'], 'named by cell, so the stage to judge is plain');
  assert.equal(c.complete, false, 'only the missing singles keep the count open');
  const done = [...lines, ...[1, 2, 3].map(() => single('short-guest-quote.polished'))];
  writeFileSync(path.join(runDir, 'judgements.jsonl'), `${done.join('\n')}\n`);
  assert.equal(compareStages({ runDir, newStage: 'polished', oldStage: 'baseline' }).complete, true);
});

test('the timer recipe round: five briefs that never name an end time, scored from the operator surface (agent-graphic-recipes AC-3)', async () => {
  const briefs = setBriefs('recipe-timer');
  assert.ok(briefs.length >= 5, 'AC-3 needs at least five briefs');
  for (const b of briefs) assert.doesNotMatch(b.prompt, /\d{1,2}[:.]\d{2}|\b(ends?|until|reset)\b/i, `${b.id} would hand the agent the extra`);
  const { CHECKLISTS, scoreCell } = await import('../benchmarks/agent/recipes/checklist.mjs');
  const withRecipe = { descriptors: [{ label: 'Length (minutes)', kind: 'number' }, { label: 'Ends at (HH:MM)', kind: 'text' }], buttons: [{ event: 'start', label: 'Start' }, { event: 'pause', label: 'Pause' }, { event: 'reset', label: 'Reset' }] };
  assert.equal(scoreCell(CHECKLISTS.timer, withRecipe).all, true);
  // Today's countdown type: a length in minutes, Pause and Resume, the clock starting at the Take.
  const countdown = { descriptors: [{ label: 'Timer (minutes)', kind: 'number' }], buttons: [{ event: 'pause', label: 'Pause clock' }, { event: 'resume', label: 'Resume clock' }] };
  assert.deepEqual(scoreCell(CHECKLISTS.timer, countdown).items, { 'target time input': false, 'start button': false, 'pause button': true, 'reset button': false });
  // A number labelled "End" is a length, not a clock time; a graphic not handed in fails every item.
  assert.equal(scoreCell(CHECKLISTS.timer, { descriptors: [{ label: 'Minutes to end', kind: 'number' }], buttons: [] }).items['target time input'], false);
  assert.equal(scoreCell(CHECKLISTS.timer, null).all, false);
  // The winner recipe's own names for its inputs and buttons (references/recipes/winner.md).
  const winner = {
    descriptors: [{ label: 'What was won', kind: 'text' }, { label: 'Winner', kind: 'text' }, { label: 'Detail', kind: 'text', defaultValue: '' }, { label: 'Picture', kind: 'image', defaultValue: '' }],
    buttons: [{ event: 'reveal', label: 'Reveal' }, { event: 'hide', label: 'Hide name' }],
  };
  assert.equal(scoreCell(CHECKLISTS.winner, winner).all, true);
});

test('Codex requires a subscription, a fresh directory and one engine per stage', async () => {
  const { codexArm, codexEnv } = await import('../benchmarks/harness/lib/codex.mjs');
  const spec = { executable: 'codex', model: 'builder', effort: 'high', pluginDir: path.resolve('cli/plugin') };
  const clean = codexEnv({ PATH: 'bin', OPENAI_API_KEY: 'unused', NOACG_AGENT_KEY: 'unused', OTHER_SECRET: 'unused' });
  assert.deepEqual(clean, { PATH: 'bin' });
  const denied = codexArm({ ...spec, check: () => ({ status: 0, stdout: 'Using an API key', stderr: '' }) });
  assert.throws(() => denied.preflight(), /subscription/);
  const old = { stages: { run: { model: spec.model } } };
  assert.match(resumeRefusal(old, { stage: 'run', model: spec.model, engine: 'codex' }), /engine/);
  const cellDir = mkdtempSync(path.join(os.tmpdir(), 'codex-build-'));
  let launches = 0;
  const arm = codexArm({
    ...spec, check: () => ({ status: 0, stdout: '', stderr: 'Logged in using ChatGPT' }),
    run: async (_file, args, { cwd, input }) => {
      launches++;
      assert.ok(args.includes('workspace-write'));
      assert.ok(args.includes('model_reasoning_effort="high"'));
      assert.ok(existsSync(path.join(cwd, 'noacg-graphic', 'SKILL.md')));
      assert.ok(input.includes('test graphic'));
      writeFileSync(path.join(cwd, '..', 'response.md'), 'NOT READY: unreadable');
      for (const ext of ['json', 'zip']) writeFileSync(path.join(cwd, 'outputs', 'record.' + ext), '');
      return { status: 0, stdout: JSON.stringify({ type: 'turn.completed' }) };
    },
  });
  const request = { cellDir, brief: { prompt: 'test graphic' } };
  await assert.rejects(arm.run(request), /subscription/);
  arm.preflight();
  const result = await arm.run(request);
  assert.equal(result.outcome, 'not-ready');
  assert.deepEqual(result.reads, []);
  await assert.rejects(arm.run(request), /EEXIST/);
  assert.equal(launches, 1);
});

test('only completed Codex image views with matching output in the coverage directory count', async () => {
  const { inspectedPictures } = await import('../benchmarks/harness/lib/codex.mjs');
  const { pathToFileURL } = await import('node:url');
  const ctx = { sessionId: 'own', model: 'builder', effort: 'high', work: os.tmpdir() };
  const view = (name, thread = 'own') => ({ type: 'event_msg', payload: {
    type: 'item_completed', thread_id: thread, started_at_ms: 100,
    item: { type: 'ImageView', path: pathToFileURL(path.join(ctx.work, 'outputs', 'coverage', name)).href },
  } });
  const result = { type: 'response_item', payload: { type: 'custom_tool_call_output', output: [{ type: 'input_image', image_url: 'data:image/png;base64,abc' }] } };
  const log = [{ type: 'turn_context', payload: ctx }, view('a.jpg'), result, view('b.jpg', 'other'), result,
    view('../b.jpg'), result, view('bad.jpg'), view('ambiguous.jpg'), result, view('no-result.jpg')].map((e) => JSON.stringify(e)).join('\n');
  const [opened, ...extra] = inspectedPictures(log, ctx);
  assert.deepEqual(extra, []);
  assert.equal(opened.file, 'a.jpg');
  assert.equal(opened.at, 100);
  assert.match(opened.returned, /^[a-f0-9]{64}$/);
  assert.throws(() => inspectedPictures(log, { ...ctx, effort: 'low' }), /model or effort/);

  // Several views can return in one response while coverage is still writing files.
  const second = { type: 'input_image', image_url: 'data:image/png;base64,xyz' };
  const group = { ...result, payload: { ...result.payload, output: [
    result.payload.output[0], { type: 'output_text', text: 'next' }, second,
  ] } };
  const grouped = [{ type: 'turn_context', payload: ctx }, view('a.jpg'), view('b.jpg'), group];
  const [a, b] = inspectedPictures(grouped.map((e) => JSON.stringify(e)).join('\n'), ctx);
  assert.deepEqual(a, opened);
  assert.equal(b.file, 'b.jpg');
  const { createHash } = await import('node:crypto');
  assert.equal(b.returned, createHash('sha256').update(Buffer.from('xyz', 'base64')).digest('hex'));
});

test('Codex counts unchanged images across passes and refuses stale or late views', async () => {
  const { inspectedFiles } = await import('../benchmarks/harness/lib/codex.mjs');
  const { createHash } = await import('node:crypto');
  const work = mkdtempSync(path.join(os.tmpdir(), 'codex-images-'));
  const calls = [100, 200, 300].map((ms) => ({
    at: new Date(ms).toISOString(), ms: 10, exit: 0, args: [ms === 300 ? 'record' : 'coverage'], digest: ms === 100 ? 'one' : 'two',
  }));
  for (const folder of ['passes/100', 'passes/200', 'outputs/coverage']) {
    const dir = path.join(work, folder);
    mkdirSync(dir, { recursive: true });
    const first = folder === 'passes/100';
    const frames = ['same.jpg', 'changed.jpg'].map((file) => {
      const bytes = first && file === 'changed.jpg' ? 'old' : 'new';
      writeFileSync(path.join(dir, file), bytes);
      return { file, sha256: createHash('sha256').update(bytes).digest('hex') };
    });
    writeFileSync(path.join(dir, 'review.json'), JSON.stringify({ digest: first ? 'one' : 'two', frames }));
  }
  const views = [{ file: 'same.jpg', at: 140 }, { file: 'changed.jpg', at: 150 }];
  const check = (at) => inspectedFiles(work, calls, [...views, { file: 'changed.jpg', at }]);
  for (const at of [80, 205, 310]) assert.deepEqual(check(at), ['same.jpg']);
  assert.deepEqual(check(220), ['same.jpg', 'changed.jpg']);
  for (const bytes of ['old', 'new']) {
    const returned = createHash('sha256').update(bytes).digest('hex');
    const during = inspectedFiles(work, calls, [{ file: 'changed.jpg', at: 205, returned }]);
    assert.deepEqual(during, bytes === 'new' ? ['changed.jpg'] : []);
  }
  assert.deepEqual(inspectedFiles(work, calls.slice(0, 2), views), []);
  // The picture viewed as changed.jpg stood for kept.jpg too, which still holds it: the last review
  // says so, and only for the name it was listed under.
  const outputs = path.join(work, 'outputs', 'coverage');
  const last = JSON.parse(readFileSync(path.join(outputs, 'review.json'), 'utf8'));
  writeFileSync(path.join(outputs, 'kept.jpg'), 'old');
  const kept = (seenAs) => writeFileSync(path.join(outputs, 'review.json'), JSON.stringify({ ...last, frames: [...last.frames, { file: 'kept.jpg', sha256: createHash('sha256').update('old').digest('hex'), seenAs }] }));
  kept([{ file: 'changed.jpg', ago: 1 }]);
  assert.deepEqual(inspectedFiles(work, calls, views), ['same.jpg', 'kept.jpg']);
  kept([{ file: 'same.jpg', ago: 1 }]);
  assert.deepEqual(inspectedFiles(work, calls, views), ['same.jpg']);
});
