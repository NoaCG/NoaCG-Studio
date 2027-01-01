// guards: src/backend/teamProductions.ts, src/model/teamOutbox.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import * as readLog from '../src/backend/readLog.ts';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as cuePress from '../src/model/cuePress.ts';
import * as history from '../src/model/rundownHistory.ts';
import * as teamMerge from '../src/model/teamShowMerge.ts';
import { rowChosen } from '../src/model/rowChoice.ts';
import { rolldown } from 'rolldown';
import * as pacing from '../src/backend/pacing.ts';
import * as copySettle from '../src/model/copySettle.ts';
import * as unitPatch from '../src/backend/unitPatch.ts';

const bundle = await rolldown({ input: 'src/backend/assets.ts', platform: 'neutral', logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
const assets = await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);

const source = readFileSync(new URL('../src/backend/teamProductions.ts', import.meta.url), 'utf8');
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

/** Execute the real save controller with a delayed disk and RPC, without an account/server. */
/** The functions these tests' database does not have: it is one behind on migrations, so records are
 *  whole and a pass reads the three team lists apart. */
const NOT_HERE = new Set(['team_designs_state', 'team_overview']);
const NO_FUNCTION = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };

/** `env` (#2715): `start` runs the controller's own start, with `globals` (the browser's timers and
 *  events), `teams` and `from` (the reads a start makes) standing in for the page; `hasSession` (#3130)
 *  answers whether the page holds a session. */
function harness(pending = true, graphics = [], storage = undefined, settle = { settleGraphics: (graphics) => ({ graphics, changed: false }) }, retainFails = { left: 0 }, cues = undefined, extra = {}, env = {}) {
  const disk = deferred();
  const request = deferred();
  const requests = [];
  const names = [];
  const answers = [];
  const shown = [];
  let local = { id: 'show', teamId: 'team', version: 2, name: 'First edit', graphics, ...(cues ? { cues } : {}), ...extra };
  let retained = 'outbox' in env ? env.outbox : { local };
  const stubs = {
    './supabase': { CLOUD_NO_ANSWER: 'no answer', cloudFailureWords: words => (words === 'Failed to fetch' ? 'no answer' : words), hasSession: env.hasSession ?? (async () => true), NO_SESSION: 'no session', getSupabase: async () => ({ storage, from: env.from, rpc: async (name, args) => { if (name === 'team_overview' && env.overview) return env.overview(); if (NOT_HERE.has(name)) return NO_FUNCTION; requests.push(args); names.push(name); return answers.length ? answers.shift() : request.promise; } }) },
    './teams': env.teams ?? {},
    './assets': assets,
    './readLog': readLog,
    './pacing': pacing,
    // Saves in parts (live-publishing G4) are off here: the whole save these tests pin.
    './partialWrites': { partialWritesOn: async () => env.inParts ?? false, unitPace: async () => {}, noteWritten: () => {} },
    './unitPatch': unitPatch,
    // Team designs (live-publishing G5) are not installed here: records are whole, as these tests pin.
    './teamDesigns': { forgetDesigns: () => {}, savesSplit: () => false, splitRecord: async () => null, resolveRecord: async (_id, doc) => doc },
    '../model/shows': { separateMergedScenes: show => show, readablePersonalShowIds: () => null },
    './sync': { libraryHasArrived: () => false },
    '../model/teamShows': { loadTeamShows: () => [local], applyServerTeamShow: doc => { local = doc; shown.push(doc); }, clearTeamShows: () => {}, applyServerTeamShows: () => {}, setTeamShowsStatus: () => {}, onTeamShowEdit: () => () => {} },
    '../model/rundownHistory': history,
    '../model/cuePress': cuePress,
    '../model/teamShowMerge': teamMerge,
    // The send-time settle (live-publishing W2) is copy-settle.test.mjs's; nothing here differs in design.
    '../model/copySettle': settle,
    '../model/durableStore': { canAuthorAccount: () => true, isDurableStoreActive: () => false, libraryInUse: () => 'owner', commitDurableKey: (key) => key === 'spx-gfx-team-outbox' ? disk.promise : Promise.resolve(null) },
    '../model/teamOutbox': env.outboxModule ?? {
      retainTeamEdit: (_owner, _id, edit) => {
        if (retainFails.left > 0) { retainFails.left -= 1; throw new Error('Browser storage is full.'); }
        retained = { ...edit, tab: 'this-tab' }; // as the real outbox stamps it
      },
      // As the real outbox does once the takeover has landed: this tab holds it, and can give it back.
      takeOverTeamEdit: async (_owner, _id, edit) => { retained = { ...edit, tab: 'this-tab' }; return () => { retained = edit; }; },
      pendingTeamEdits: () => retained ? { show: retained } : {},
      acknowledgeTeamEdit: (_owner, _id, sent) => { if (JSON.stringify(retained?.local) === JSON.stringify(sent)) retained = null; },
      forgetTeamEdit: () => { retained = null; },
      outboxTab: () => 'this-tab',
    },
  };
  // Only seed the controller's existing revision and announce real edits. No save implementation
  // is duplicated here: flushTeamProduction/pushSave are the production module's own functions.
  const setup = `
    export function seedForTest(doc: Show, pending: boolean) {
      running ??= { userId: 'owner', stop: () => {} };
      server.set(doc.id, { token: 'base', doc, teamId: 'team', updatedBy: 'owner' });
      if (pending) { dirty.add(doc.id); setSaving(doc.id, 'pending'); }
    }
    export function editForTest(id: string, draft?: TeamCueDraftText, previous?: Show) { scheduleSave(id, draft, previous); }
    export function pushForTest(id: string) { return pushSave(id); }
    export function seedTokenForTest(id: string, token: string) { server.set(id, { ...server.get(id)!, token }); }
    export function seedBaseForTest(doc: Show) { server.set(doc.id, { token: 'base', doc, teamId: 'team', updatedBy: 'owner' }); }
    export function seedHeadForTest(doc: Show, token: string, updatedBy: string) { server.set(doc.id, { token, doc, teamId: 'team', updatedBy }); }
    export function forgetForTest(id: string) { forgetHeldEdit(running!, id); }
    export function pacingForTest() { return { readFailures, readsResumeAt, saveFailures, savesResumeAt }; }
    export function noteReadForTest(failed: boolean) { noteRead(failed); }
    export function noteSaveForTest(failed: boolean) { noteSave(failed); }
  `;
  const compiled = ts.transpileModule(source + setup, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, require: name => {
    assert.ok(name in stubs, `unexpected dependency: ${name}`);
    return stubs[name];
  }, setTimeout: () => 1, clearTimeout: () => {}, CustomEvent, performance, ...env.globals });
  if (env.start) exports.startTeamSync('owner');
  exports.seedForTest(local, pending);
  return {
    controller: exports, disk, request, requests, names, answers,
    local: () => local,
    /** Every copy the controller put on screen, in order. */
    shown: () => shown,
    edit(name) { local = { ...local, name }; exports.editForTest(local.id); },
    /** An edit as the page makes one: the record carries the time of it. */
    change(updatedAt, patch) { local = { ...local, ...patch, updatedAt }; exports.editForTest(local.id); },
    connectWords(recipe) {
      const previous = local;
      local = { ...local, collections: [recipe] };
      exports.editForTest(local.id, undefined, previous);
    },
    typeCue(cueId, label, values) {
      const previous = local;
      local = { ...local, cues: local.cues.map(cue => cue.id === cueId ? { ...cue, label, values: values ?? cue.values } : cue) };
      exports.editForTest(local.id, {
        cueId, before: history.cueTextKey(previous, cueId), after: history.cueTextKey(local, cueId),
      }, previous);
    },
    retained: () => retained?.local ?? null,
    outboxEntry: () => retained,
    /** Another tab of this account wrote its edit to the shared outbox. */
    leaveInOutbox(edit) { retained = edit; },
  };
}

test('team flush includes an edit made while its browser-storage commit was pending', async () => {
  const h = harness();
  const saving = h.controller.flushTeamProduction('show');
  h.edit('Newest edit');
  h.disk.resolve(null);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].p_doc.name, 'Newest edit');
  h.request.resolve({ data: { saved: true, updated_at: 'confirmed', updated_by: 'owner' }, error: null });
  assert.equal(await saving, null);
  assert.equal(h.retained(), null);
  assert.equal(h.controller.getTeamState().saving.show, undefined);
});

test('two CAS refusals retire the observed prefix of a still-checked cue draft', async () => {
  const cue = { id: 'cue', sourceId: 'g', label: 'A', values: {} };
  const h = harness(false, [], undefined, undefined, undefined, [cue]);
  const base = h.local();
  h.typeCue(cue.id, 'B');
  h.disk.resolve(null);
  const pushed = h.controller.pushForTest(base.id);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.requests[0]?.p_doc.cues[0]?.label, 'B');
  h.typeCue(cue.id, 'C');
  const advanced = { ...base, cues: [{ ...cue, label: 'B', accentColor: '#9900CC' }] };
  const remote = { ...base, cues: [{ ...cue, accentColor: '#6600CC' }] };
  h.answers.push(
    { data: { saved: false, updated_at: 'second-head', doc: remote }, error: null },
    { data: { saved: true, updated_at: 'accepted' }, error: null },
  );
  h.request.resolve({ data: { saved: false, updated_at: 'first-head', doc: advanced }, error: null });
  await pushed;
  assert.deepEqual(h.requests.map(request => request.p_doc.cues[0]?.label), ['B', 'C', 'A']);
  assert.equal(h.requests[2].p_doc.cues[0].accentColor, '#6600CC');
});

for (const scenario of ['two refusals', 'typing during the first save', 'only the hidden word', 'competing text', 'connected after first merge']) {
  test('a team draft follows the stored words after hidden-word cleanup: ' + scenario, async () => {
    const words = f2 => ({ f0: 'YOUR WORDS', f1: 'One word?', f2 });
    const connected = scenario === 'connected after first merge';
    const recipe = { id: 'r-words', v: 1, fields: {} };
    const cue = {
      id: 'c-word', sourceId: 'g-cloud', label: 'Words: One word?', values: words('keep | 1'),
      ...(connected ? { selection: { v: 1, recipe: recipe.id, key: ['words'] } } : {}),
    };
    const fields = ['Label', 'Question', 'Words'].map((title, index) => ({ field: 'f' + index, title, ftype: 'textfield' }));
    const graphic = { id: 'g-cloud', name: 'House Word Cloud', type: 'x', savedAt: '', template: { name: 'House Word Cloud', fields } };
    const question = { id: 'q-word', type: 'word', text: 'One word?' };
    const h = harness(false, [graphic], undefined, undefined, undefined, [cue], {
      questions: [question], resultCues: { 'q-word': cue.id }, ...(connected ? { collections: [recipe] } : {}),
    });
    const base = h.local(), receipt = h.controller.beginTeamRundownEdit(base.id);
    const onlyHidden = scenario === 'only the hidden word';
    const initial = onlyHidden ? 'keep | 1\napple | 1' : 'keep | 1\napple | 1\nnew | 1';
    h.typeCue(cue.id, cue.label, words(initial));
    const submitted = history.cueTextKey(h.local(), cue.id);
    h.controller.bindTeamCueDraft(receipt, cue.id, submitted);
    h.disk.resolve(null);
    const pushed = h.controller.pushForTest(base.id);
    await new Promise(resolve => setImmediate(resolve));
    if (scenario === 'typing during the first save') h.typeCue(cue.id, cue.label, words(initial + '\nnewer | 1'));
    if (connected) h.connectWords({ ...recipe, fields: { f2: { from: 'words' } } });
    const first = {
      ...base,
      questions: [{ ...question, hidden: ['apple'] }],
      cues: scenario === 'competing text' ? [{ ...cue, values: words('changed elsewhere | 3') }] : [cue],
    };
    const second = { ...first, cues: [{ ...first.cues[0], accentColor: '#6600CC' }] };
    h.answers.push(
      { data: { saved: false, updated_at: '2026-11-15T12:02:00.000Z', doc: second }, error: null },
      { data: { saved: true, updated_at: '2026-11-15T12:03:00.000Z' }, error: null },
    );
    h.request.resolve({ data: { saved: false, updated_at: '2026-11-15T12:01:00.000Z', doc: first }, error: null });
    await pushed;
    let expected = 'keep | 1\nnew | 1';
    if (scenario === 'typing during the first save') expected += '\nnewer | 1';
    if (onlyHidden || connected) expected = 'keep | 1';
    if (scenario === 'competing text') expected = 'changed elsewhere | 3';
    assert.deepEqual(h.requests.map(request => request.p_doc.cues[0].values.f2), [initial, expected, expected]);
    assert.equal(h.requests.at(-1).p_doc.cues[0].accentColor, '#6600CC');
    const confirmed = h.controller.confirmedTeamCueText(receipt, cue.id, submitted);
    const accepted = history.cueTextKey(h.requests.at(-1).p_doc, cue.id);
    assert.equal(confirmed, scenario === 'two refusals' || onlyHidden ? accepted : null);
    assert.equal(h.controller.confirmedTeamCueText({ ...receipt, draftLineage: Symbol() }, cue.id, submitted), null);
  });
}

test('an unrelated follow-up acknowledgement preserves the exact normalized team receipt', async () => {
  const words = f2 => ({ f0: 'YOUR WORDS', f1: 'One word?', f2 });
  const cue = { id: 'c-word', sourceId: 'g-cloud', label: 'Words', values: words('keep | 1') };
  const other = { id: 'c-other', sourceId: 'g-cloud', label: 'Other', values: words('other | 1') };
  const fields = ['Label', 'Question', 'Words'].map((title, index) => ({ field: 'f' + index, title, ftype: 'textfield' }));
  const graphic = { id: 'g-cloud', name: 'House Word Cloud', type: 'x', savedAt: '', template: { name: 'House Word Cloud', fields } };
  const question = { id: 'q-word', type: 'word', text: 'One word?' };
  const h = harness(false, [graphic], undefined, undefined, undefined, [cue, other], {
    questions: [question], resultCues: { 'q-word': cue.id },
  });
  const base = h.local(), receipt = h.controller.beginTeamRundownEdit(base.id);
  h.typeCue(cue.id, cue.label, words('keep | 1\napple | 1\nnew | 1'));
  const submitted = history.cueTextKey(h.local(), cue.id);
  h.controller.bindTeamCueDraft(receipt, cue.id, submitted);
  const edited = history.rundownSlice(h.local());
  const saved = h.controller.commitTeamRundownEdit(receipt, () => edited);
  h.disk.resolve(null);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.requests.length, 1);
  const retryResponse = deferred();
  h.answers.push(retryResponse.promise);
  const them = { ...base, questions: [{ ...question, hidden: ['apple'] }] };
  h.request.resolve({ data: { saved: false, updated_at: '2026-11-15T12:01:00Z', doc: them }, error: null });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].p_doc.cues[0].values.f2, 'keep | 1\nnew | 1');
  const accepted = history.cueTextKey(h.requests[1].p_doc, cue.id);
  h.edit('Unrelated production edit');
  retryResponse.resolve({ data: { saved: true, updated_at: '2026-11-15T12:02:00Z' }, error: null });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.controller.confirmedTeamCueText(receipt, cue.id, submitted), accepted, 'owned retry initially acknowledged');
  h.answers.push({ data: { saved: true, updated_at: '2026-11-15T12:03:00Z' }, error: null });
  await h.controller.pushForTest(base.id);
  assert.equal(await saved, history.RUNDOWN_CHANGED);
  assert.equal(h.requests.length, 3);
  assert.equal(h.requests[2].p_doc.name, 'Unrelated production edit');
  assert.equal(history.cueTextKey(h.requests[2].p_doc, cue.id), accepted, 'follow-up kept normalized cue bytes');
  assert.equal(h.controller.confirmedTeamCueText(receipt, cue.id, submitted), accepted, 'original flush should still have its exact normalization receipt');
  assert.equal(h.controller.confirmedTeamCueText({ ...receipt, draftLineage: Symbol() }, cue.id, submitted), null);

  // An observed conflicting cue revokes the acknowledgement even if the next revision has
  // the exact old text again. This proof never gets into a write or authorizes a retry.
  const confirmed = h.requests[2].p_doc;
  const foreignCue = { ...confirmed.cues[0], label: 'Edited elsewhere' };
  h.edit('Second unrelated production edit');
  h.answers.push(
    { data: { saved: false, updated_at: '2026-11-15T12:04:00Z', doc: { ...confirmed, cues: [foreignCue, other] } }, error: null },
    { data: { saved: true, updated_at: '2026-11-15T12:05:00Z' }, error: null },
  );
  await h.controller.pushForTest(base.id);
  assert.equal(h.controller.confirmedTeamCueText(receipt, cue.id, submitted), null);
  h.edit('Third unrelated production edit');
  h.answers.push(
    { data: { saved: false, updated_at: '2026-11-15T12:06:00Z', doc: confirmed }, error: null },
    { data: { saved: true, updated_at: '2026-11-15T12:07:00Z' }, error: null },
  );
  await h.controller.pushForTest(base.id);
  assert.equal(history.cueTextKey(h.requests.at(-1).p_doc, cue.id), accepted);
  assert.equal(h.controller.confirmedTeamCueText(receipt, cue.id, submitted), null);
});

test('per-edit receipt requires an advanced revision and the exact intended rundown', async () => {
  const h = harness();
  const receipt = h.controller.beginTeamRundownEdit('show');
  const intended = history.rundownSlice(h.local());
  const saved = h.controller.commitTeamRundownEdit(receipt, () => intended);
  h.disk.resolve(null);
  await new Promise(resolve => setImmediate(resolve));
  h.request.resolve({ data: { saved: true, updated_at: 'confirmed' }, error: null });
  assert.equal(await saved, null);
  const wrong = { ...intended, graphics: [{ id: 'other' }] };
  assert.equal(await h.controller.commitTeamRundownEdit(receipt, () => wrong), history.RUNDOWN_CHANGED);
  assert.match(await h.controller.commitTeamRundownEdit(h.controller.beginTeamRundownEdit('show'), () => intended), /not been confirmed/);
});

test('strict inverse adopts a conflicting teammate rundown without merging or overwriting it', async () => {
  const h = harness(false), expected = history.rundownSlice(h.local());
  const theirs = { ...h.local(), graphics: [{ id: 'new', name: 'Teammate graphic' }] };
  h.answers.push({ data: { saved: false, updated_at: 'teammate', doc: theirs }, error: null });
  const result = await h.controller.restoreTeamRundown('show', expected, expected, () => true);
  assert.equal(result.status, 'refused'); assert.equal(result.error, history.RUNDOWN_CHANGED);
  assert.equal(h.requests.length, 1); assert.deepEqual(h.local().graphics, theirs.graphics);
});

test('strict inverse retries metadata-only conflict once and preserves newer metadata', async () => {
  const h = harness(false), expected = history.rundownSlice(h.local());
  h.answers.push(
    { data: { saved: false, updated_at: 'metadata', doc: { ...h.local(), name: 'Teammate renamed', data: { score: 9 } } }, error: null },
    { data: { saved: true, updated_at: 'inverse' }, error: null },
  );
  const result = await h.controller.restoreTeamRundown('show', expected, expected, () => true);
  assert.equal(result.status, 'saved'); assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].p_expected, 'metadata'); assert.equal(h.local().name, 'Teammate renamed'); assert.deepEqual(h.local().data, { score: 9 });
});

test('network/permission failure leaves the expected data and allows a checked retry', async () => {
  const h = harness(false), expected = history.rundownSlice(h.local());
  h.answers.push({ data: null, error: { message: 'permission denied' } });
  const result = await h.controller.restoreTeamRundown('show', expected, expected, () => true);
  assert.equal(result.status, 'failed'); assert.equal(result.error, 'permission denied');
  assert.equal(history.sameRundown(history.rundownSlice(h.local()), expected), true);
  h.answers.push({ data: { saved: true, updated_at: 'retry' }, error: null });
  assert.equal((await h.controller.restoreTeamRundown('show', expected, expected, () => true)).status, 'saved');
});

test('a goal of this page while an Undo is out: the edit is undone and the goal stays, one lost answer included (#4592)', async () => {
  const graphics = [{ id: 'g', name: 'G', template: { fields: [] } }];
  const cues = (label, home) => [{ id: 'score', sourceId: 'g', label, values: { home } }];
  const run = async (answers, goalAt = -1, beside = () => {}) => {
    const h = harness(false, graphics, undefined, undefined, undefined, cues('Edited', '0'));
    const slice = label => history.rundownSlice({ ...h.local(), cues: cues(label, '0') });
    const presses = [];
    answers.forEach((answer, at) => h.answers.push({ then(done) {
      if (at === goalAt) { beside(h); h.typeCue('score', 'Edited', { home: '1' }); presses.push({ cueId: 'score', values: { home: '1' }, was: { home: '0' } }); }
      done(typeof answer === 'function' ? answer(h.local()) : answer);
    } }));
    const result = await h.controller.restoreTeamRundown('show', slice('Edited'), slice('Score'), () => true, () => presses);
    return { h, result, shown: [h.local().cues[0].label, h.local().cues[0].values.home] };
  };
  const lost = { data: null, error: { message: 'Failed to fetch' } };
  const saved = { data: { saved: true, updated_at: 'inverse' }, error: null };
  const held = label => local => ({ data: { saved: false, updated_at: 'held', doc: { ...local, cues: cues(label, '0') } }, error: null });

  const taken = await run([lost, held('Score')]);
  assert.equal(taken.result.status, 'saved'); assert.equal(taken.h.requests.length, 2);
  assert.deepEqual(taken.shown, ['Score', '0']);
  const twice = await run([lost, lost]);
  assert.equal(twice.result.status, 'failed'); assert.equal(twice.h.requests.length, 2, 'asked once more, never on and on');
  assert.deepEqual(twice.shown, ['Edited', '0']);

  for (const answers of [[saved], [lost, held('Score')], [lost, saved], [held('Edited'), saved]]) {
    const { h, result, shown } = await run(answers, 0);
    assert.equal(result.status, 'saved');
    assert.deepEqual(shown, ['Score', '1']);
    // The goal is still owed, over the undone rundown: a reload never brings the edit back.
    assert.equal(h.outboxEntry().local.cues[0].values.home, '1');
    assert.deepEqual([h.outboxEntry().base.cues[0].label, h.outboxEntry().base.cues[0].values.home], ['Score', '0']);
  }
  // An edit beside the rundown waits for the ordinary save, which merges it: never written over.
  for (const answers of [[saved], [held('Edited'), saved]]) {
    const { h, result } = await run(answers, 0, h => h.edit('Renamed'));
    assert.equal(result.status, 'refused');
    assert.equal(h.local().name, 'Renamed'); assert.equal(h.retained().name, 'Renamed');
    assert.equal(h.local().cues[0].values.home, '1');
  }
  const theirs = await run([held('Theirs')], 0);
  assert.equal(theirs.result.error, history.RUNDOWN_CHANGED);
  assert.deepEqual(theirs.shown, ['Theirs', '1']);
});

test('inverse refuses pending writes and never adopts over a newer local edit during RPC', async () => {
  const waiting = harness(), expected = history.rundownSlice(waiting.local());
  assert.equal((await waiting.controller.restoreTeamRundown('show', expected, expected, () => true)).status, 'refused');
  assert.equal(waiting.requests.length, 0);
  const h = harness(false), saving = h.controller.restoreTeamRundown('show', expected, expected, () => true);
  await new Promise(resolve => setImmediate(resolve)); h.edit('Newer local edit');
  h.request.resolve({ data: { saved: true, updated_at: 'inverse' }, error: null });
  assert.equal((await saving).status, 'refused'); assert.equal(h.local().name, 'Newer local edit'); assert.equal(h.retained().name, 'Newer local edit');
  assert.equal(h.controller.beginTeamRundownEdit('show').token, 'base', 'newer work must still conflict and merge against its original base');
});

test('a malformed or newer-format conflict cannot erase the current team document', async () => {
  for (const doc of [null, { version: 3, graphics: [] }]) {
    const h = harness(false), expected = history.rundownSlice(h.local());
    h.answers.push({ data: { saved: false, updated_at: 'unknown', doc }, error: null });
    assert.equal((await h.controller.restoreTeamRundown('show', expected, expected, () => true)).status, 'failed');
    assert.equal(h.local().name, 'First edit');
  }
});

test('team flush refuses cloud confirmation when the browser-storage commit fails', async () => {
  const h = harness();
  const saving = h.controller.flushTeamProduction('show');
  h.disk.resolve('Browser storage is full.');
  assert.equal(await saving, 'Browser storage is full.');
  assert.equal(h.requests.length, 0);
  assert.equal(h.retained().name, 'First edit');
  assert.equal(h.controller.getTeamState().saving.show, 'failed');
});

test('a reference outside this team\'s folder is never downloaded with the reader\'s rights', async () => {
  const private_ = `${assets.STORAGE_SENTINEL}reader-uid/abcd1234`;
  const graphic = data => [{ id: 'g', template: { assets: [{ path: 'a.png', data }] } }];
  const h = harness(false, [], {
    from: () => ({
      upload: async () => ({ error: null }),
      download: async () => { throw new Error('must not read outside the team folder'); },
    }),
  });
  h.answers.push(
    { data: { saved: false, updated_at: 'teammate', doc: { ...h.local(), graphics: graphic(private_) } }, error: null },
    { data: { saved: true, updated_at: 'inverse' }, error: null },
  );
  const expected = history.rundownSlice(h.local());
  await h.controller.restoreTeamRundown('show', expected, expected, () => true);
  assert.equal(h.local().graphics[0].template.assets[0].data, private_);
});

test('a failed save waits longer each time, and one success returns to the normal rate', async () => {
  const h = harness();
  h.answers.push({ data: null, error: { message: 'canceling statement due to statement timeout' } });
  const failing = h.controller.flushTeamProduction('show');
  h.disk.resolve(null);
  await failing;
  const first = h.controller.pacingForTest();
  assert.equal(first.saveFailures, 1);
  assert.ok(first.savesResumeAt > Date.now(), 'the next save must wait');
  assert.equal(h.controller.getTeamState().saving.show, 'failed');
  h.controller.noteSaveForTest(true);
  assert.equal(h.controller.pacingForTest().saveFailures, 2);
  h.controller.noteSaveForTest(false);
  assert.equal(h.controller.pacingForTest().saveFailures, 0);
  assert.equal(h.controller.pacingForTest().savesResumeAt, 0);
});

test('failed reads push the poll back, and one good read restores it', () => {
  const h = harness(false);
  h.controller.noteReadForTest(true);
  const once = h.controller.pacingForTest().readsResumeAt;
  h.controller.noteReadForTest(true);
  h.controller.noteReadForTest(true);
  assert.ok(h.controller.pacingForTest().readsResumeAt > once + 15_000, 'three failures wait longer than one');
  h.controller.noteReadForTest(false);
  assert.equal(h.controller.pacingForTest().readsResumeAt, 0);
  assert.equal(h.controller.pacingForTest().readFailures, 0);
});

test('a save sends references, and a teammate\'s refused document comes back with its files', async () => {
  const uploads = [];
  const png = 'data:image/png;base64,QUJD';
  const key = assets.sharedAssetKey('team/team', png);
  const reference = assets.STORAGE_SENTINEL + key;
  const graphic = data => [{ id: 'g', template: { assets: [{ path: 'a.png', data }] } }];
  const h = harness(false, graphic(png), {
    from: () => ({
      upload: async (uploaded) => { uploads.push(uploaded); return { error: null }; },
      download: async () => { throw new Error('this tab already holds the file'); },
    }),
  });
  h.answers.push(
    { data: { saved: false, updated_at: 'teammate', doc: { ...h.local(), name: 'Theirs', graphics: graphic(reference) } }, error: null },
    { data: { saved: true, updated_at: 'inverse' }, error: null },
  );
  const expected = history.rundownSlice(h.local());
  assert.equal((await h.controller.restoreTeamRundown('show', expected, expected, () => true)).status, 'saved');
  assert.deepEqual(uploads, [key], 'bytes go up once, whatever the number of saves');
  for (const sent of h.requests) assert.equal(sent.p_doc.graphics[0].template.assets[0].data, reference);
  assert.equal(h.local().graphics[0].template.assets[0].data, png, 'the tab keeps real bytes');
  assert.equal(h.local().name, 'Theirs');
});

// live-publishing W2 (designs/G1.md section 3, R4): the save settles the record against the server's
// copy it started from before it sends, and the tab and its retained edit hold what was sent.
test('a team save drops a design an older page pulled from the library, before the first attempt', async () => {
  const tpl = (html) => ({ name: 'Strap', html, css: '', js: '', assets: [], fields: [] });
  const base = { id: 'g1', name: 'Strap', type: 'lower-third', savedAt: '2026-11-01T00:00:00.000Z', designAt: '2026-11-01T00:00:00.000Z', template: tpl('<p>base</p>'), layer: 20 };
  const pulled = { ...base, template: tpl('<p>pulled</p>'), savedAt: '2026-11-02T00:00:00.000Z', designAt: '2026-11-01T00:00:00.000Z', layer: 31 };
  const h = harness(true, [pulled], undefined, copySettle);
  h.controller.seedBaseForTest({ id: 'show', teamId: 'team', version: 2, name: 'First edit', graphics: [base] });
  const saving = h.controller.flushTeamProduction('show');
  h.disk.resolve(null);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.requests.length, 1);
  const sent = h.requests[0].p_doc.graphics[0];
  assert.equal(sent.template.html, '<p>base</p>', 'the pulled design never goes up');
  assert.equal(sent.layer, 31, 'the placement edit beside it does');
  assert.equal(h.local().graphics[0].template.html, '<p>base</p>', 'the tab shows what was sent');
  assert.equal(h.retained().graphics[0].template.html, '<p>base</p>', 'the retained edit is the settled one');
  h.request.resolve({ data: { saved: true, updated_at: 'confirmed', updated_by: 'owner' }, error: null });
  assert.equal(await saving, null);
  assert.equal(h.retained(), null);
});

// A publish or export stops when its flush failed before settling (storage refused): the record still
// owes the settle, and teamSettleOwed says so. Once settled, or with nothing pulled, nothing is owed.
test('a flush that storage refused leaves the settle owed, so a team publish stops on it', async () => {
  const tpl = (html) => ({ name: 'Strap', html, css: '', js: '', assets: [], fields: [] });
  const base = { id: 'g1', name: 'Strap', type: 'lower-third', savedAt: '2026-11-01T00:00:00.000Z', designAt: '2026-11-01T00:00:00.000Z', template: tpl('<p>base</p>'), layer: 20 };
  const pulled = { ...base, template: tpl('<p>pulled</p>'), savedAt: '2026-11-02T00:00:00.000Z', designAt: '2026-11-01T00:00:00.000Z' };
  const h = harness(true, [pulled], undefined, copySettle);
  h.controller.seedBaseForTest({ id: 'show', teamId: 'team', version: 2, name: 'First edit', graphics: [base] });
  assert.equal(h.controller.teamSettleOwed('show'), true);
  const saving = h.controller.flushTeamProduction('show');
  h.disk.resolve('Browser storage is full.');
  assert.equal(await saving, 'Browser storage is full.');
  assert.equal(h.requests.length, 0);
  assert.equal(h.controller.teamSettleOwed('show'), true, 'the failed flush did not settle');

  const clean = harness(true, [base], undefined, copySettle);
  clean.controller.seedBaseForTest({ id: 'show', teamId: 'team', version: 2, name: 'First edit', graphics: [base] });
  assert.equal(clean.controller.teamSettleOwed('show'), false, 'nothing pulled, nothing owed');
});

// A settle whose retained-edit write throws (browser storage full) is a failed save like any other:
// the edit stays dirty, the save is no longer in flight, and the next flush goes up settled.
test('a settle whose outbox write throws fails the save and never leaves it in flight', async () => {
  const tpl = (html) => ({ name: 'Strap', html, css: '', js: '', assets: [], fields: [] });
  const base = { id: 'g1', name: 'Strap', type: 'lower-third', savedAt: '2026-11-01T00:00:00.000Z', designAt: '2026-11-01T00:00:00.000Z', template: tpl('<p>base</p>'), layer: 20 };
  const pulled = { ...base, template: tpl('<p>pulled</p>'), savedAt: '2026-11-02T00:00:00.000Z', designAt: '2026-11-01T00:00:00.000Z' };
  const fails = { left: 1 };
  const h = harness(true, [pulled], undefined, copySettle, fails);
  h.controller.seedBaseForTest({ id: 'show', teamId: 'team', version: 2, name: 'First edit', graphics: [base] });
  const first = h.controller.flushTeamProduction('show');
  h.disk.resolve(null);
  assert.match(await first, /Browser storage is full\./);
  assert.equal(h.requests.length, 0);
  assert.equal(h.controller.getTeamState().saving.show, 'failed');
  h.edit('Second edit');
  const second = h.controller.flushTeamProduction('show');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.requests.length, 1, 'the next save goes out: nothing is left in flight');
  assert.equal(h.requests[0].p_doc.graphics[0].template.html, '<p>base</p>');
  h.request.resolve({ data: { saved: true, updated_at: 'confirmed', updated_by: 'owner' }, error: null });
  assert.equal(await second, null);
});

// #2565: refreshOnce reads teammates' documents. An edit made while that read is out, on the
// production being read or any other, keeps its local record and its base; a skipped production is
// read again on a later pass.
function refreshHarness(env = {}) {
  const docs = [];
  const fetched = [];
  const answers = [];
  const shows = new Map(['show', 'other'].map(id => [id, { id, teamId: 'team', version: 2, name: 'First', graphics: [] }]));
  const head = (id, token) => ({ id, team_id: 'team', updated_at: token, updated_by: 'mate' });
  let heads = [head('show', 'base'), head('other', 'base')];
  // Once the pass under test is reading, a pass started meanwhile (a move asks for one) waits.
  const reads = { held: false, headsHeld: false };
  const outbox = {};
  const headReads = [];
  // The one question about deleted productions: its filters, and the answer the test gives.
  const askedDeleted = [];
  const teamsQuery = () => {
    const filters = [];
    const query = {
      eq: (col, value) => { filters.push([col, value]); return query; },
      in: (col, values) => { filters.push([col, [...values]]); return query; },
      then: (resolve, reject) => { askedDeleted.push(filters); return Promise.resolve(env.deletedAnswer()).then(resolve, reject); },
    };
    return query;
  };
  const sb = {
    from: (table) => ({
      select: (cols) => table === 'teams' ? teamsQuery()
        : table === 'documents' ? { in: async () => env.ownAnswer?.() ?? { data: [], error: null } } : cols.includes('doc')
        ? { in: (_col, ids) => { fetched.push(ids); const d = deferred(); docs.push(d); return d.promise; } }
        : { order: () => { if (!reads.headsHeld) return Promise.resolve({ data: heads, error: null }); const d = deferred(); headReads.push(d); return d.promise; } },
      insert: (row) => ({ select: () => ({ single: async () => ({ data: { id: row.id, team_id: row.team_id, updated_at: 'moved', updated_by: 'owner' }, error: null }) }) }),
      delete: () => ({ eq: (_col, id) => ({ select: async () => { heads = heads.filter(h => h.id !== id); return { data: [{ id }], error: null }; } }) }),
    }),
    // A database before team designs (live-publishing G5): the state call answers that it is absent.
    rpc: async (name) => (NOT_HERE.has(name) ? NO_FUNCTION : answers.shift()),
  };
  const teams = () => reads.held ? new Promise(() => {}) : Promise.resolve({ teams: env.teams ?? [], members: [], error: null });
  const stubs = {
    './supabase': { CLOUD_NO_ANSWER: 'no answer', cloudFailureWords: words => (words === 'Failed to fetch' ? 'no answer' : words), hasSession: async () => env.session ?? true, getSupabase: async () => sb },
    './teams': { listMyTeams: teams, listMyTeamMembers: teams },
    './assets': assets,
    './readLog': readLog,
    './pacing': pacing,
    './partialWrites': { partialWritesOn: async () => false, unitPace: async () => {}, noteWritten: () => {} },
    './unitPatch': {},
    // Team designs (live-publishing G5) are not installed here: records are whole, as these tests pin.
    './teamDesigns': { forgetDesigns: () => {}, savesSplit: () => false, splitRecord: async () => null, resolveRecord: async (_id, doc) => doc },
    '../model/shows': { deleteShow: () => {}, readablePersonalShowIds: () => env.personal ?? null },
    './sync': { libraryHasArrived: () => env.arrived ?? false },
    '../model/teamShows': {
      loadTeamShows: () => [...shows.values()],
      applyServerTeamShow: doc => { shows.set(doc.id, doc); },
      // As model/teamShows.ts: the list replaces every record; a kept one stays as this tab has it.
      applyServerTeamShows: (list, keep) => {
        const next = new Map(list.map(s => [s.id, keep.has(s.id) && shows.has(s.id) ? shows.get(s.id) : s]));
        shows.clear();
        for (const [id, s] of next) shows.set(id, s);
      },
      removeTeamShow: id => { shows.delete(id); },
      setTeamShowsStatus: () => {},
    },
    '../model/rundownHistory': history,
    '../model/cuePress': cuePress,
    '../model/teamShowMerge': teamMerge,
    '../model/copySettle': { settleGraphics: (graphics) => ({ graphics, changed: false }) },
    '../model/durableStore': { canAuthorAccount: () => true, isDurableStoreActive: () => env.durable ?? false, libraryInUse: () => env.library ?? 'owner', commitDurableKey: async () => null },
    '../model/teamOutbox': { retainTeamEdit: () => {}, takeOverTeamEdit: async (_owner, id, edit) => { outbox[id] = { ...edit, tab: 'this-tab' }; return () => { outbox[id] = edit; }; }, acknowledgeTeamEdit: () => {}, pendingTeamEdits: () => outbox, forgetTeamEdit: (_owner, id) => { delete outbox[id]; }, outboxTab: () => 'this-tab' },
  };
  const setup = `
    export function seedForTest(doc: Show) {
      running = { userId: 'owner', stop: () => {} };
      server.set(doc.id, { token: 'base', doc, teamId: 'team', updatedBy: 'owner' });
    }
    export function editForTest(id: string) { scheduleSave(id); }
    export function refreshForTest() { return refreshOnce(); }
    export function knownForTest(id: string) { return server.get(id); }
    export function signOutForTest() { running = null; }
  `;
  const compiled = ts.transpileModule(source + setup, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, require: name => {
    assert.ok(name in stubs, `unexpected dependency: ${name}`);
    return stubs[name];
  }, setTimeout: () => 1, clearTimeout: () => {}, ...(env.window ? { window: env.window, CustomEvent, performance } : {}) });
  for (const show of shows.values()) exports.seedForTest(show);
  return {
    controller: exports, docs, fetched, answers, reads, headReads, outbox, askedDeleted,
    heads: () => heads,
    settle: () => new Promise(resolve => setImmediate(resolve)),
    name: id => shows.get(id)?.name,
    edit(id, name) { shows.set(id, { ...shows.get(id), name }); exports.editForTest(id); },
    /** A teammate saved `show`: its head moves, and this is the row the read answers with. */
    teammateSaved(token, name) {
      heads = [head('show', token), heads[1]];
      return { ...head('show', token), doc: { id: 'show', version: 2, name, graphics: [] } };
    },
  };
}

test('an edit made while teammates\' documents are read keeps its text and base, and is read again later (#2565)', async () => {
  const h = refreshHarness();
  const row = h.teammateSaved('t2', 'Theirs');
  const began = Date.now();
  const pass = h.controller.refreshForTest();
  while (h.docs.length === 0) await h.settle();
  assert.deepEqual(h.fetched[0], ['show']);
  h.edit('show', 'Mine'); // typed while the read is out, on the production being read
  h.edit('other', 'Mine too'); // and on one that is not being read
  h.docs[0].resolve({ data: [row], error: null });
  await pass;
  assert.equal(h.name('show'), 'Mine', 'the typed text stays on the page');
  assert.equal(h.controller.teamReadSince('show', began), false, "so this read did not bring the teammate's save in (#5059)");
  assert.equal(h.name('other'), 'Mine too', 'an edit to a production not being read stays too');
  assert.equal(h.controller.knownForTest('other').token, 'base');
  assert.equal(h.controller.knownForTest('show').token, 'base', 'the save still carries the token its edit started from');
  assert.equal(h.controller.knownForTest('show').doc.name, 'First');

  // The edit is confirmed (here over the teammate's save, as a merge would leave it), then a
  // teammate saves again: the next pass reads the production, so nothing is stuck.
  h.answers.push({ data: { saved: true, updated_at: 't3', updated_by: 'owner' }, error: null });
  assert.equal(await h.controller.flushTeamProduction('show'), null);
  const later = h.teammateSaved('t4', 'Theirs again');
  const next = h.controller.refreshForTest();
  while (h.docs.length === 1) await h.settle();
  assert.deepEqual(h.fetched[1], ['show']);
  // A read counts from its start: it may lack what was saved after it.
  await new Promise((r) => setTimeout(r, 5));
  const after = Date.now();
  h.docs[1].resolve({ data: [later], error: null });
  await next;
  assert.deepEqual([began, after].map((at) => h.controller.teamReadSince('show', at)), [true, false]);
  assert.equal(h.name('show'), 'Theirs again');
  assert.equal(h.controller.knownForTest('show').token, 't4');
});

/** What a refresh announced to the audience plane (audience/localAudience.ts, #3553). */
function announcing(env) {
  const window = new EventTarget();
  const said = [];
  const details = [];
  window.addEventListener('spx-productions-gone', (e) => { details.push(e.detail); said.push(JSON.parse(JSON.stringify(e.detail))); });
  return { h: refreshHarness({ ...env, window }), said, details };
}
/** What every read says of the harness's team productions. */
const TEAM_READ = { team: ['show', 'other'], teamOf: { show: 'team', other: 'team' }, memberOf: [] };

test('a complete team read tells the audience plane every production the account has, once, with its whole library (#3553)', async () => {
  const { h, said } = announcing({ durable: true, arrived: true, personal: ['mine', 'deleted-mine'] });
  await h.controller.refreshForTest();
  await h.controller.refreshForTest();
  assert.deepEqual(said, [
    { present: { account: 'owner', personal: ['mine', 'deleted-mine'], ...TEAM_READ } },
    // Later reads only say which productions are the team's: the page's copy of the library may lag.
    { present: { account: 'owner', ...TEAM_READ } },
  ]);
});

test('the personal list is left out whenever it could be wrong, and another library hears nothing (#3553)', async () => {
  for (const env of [
    { durable: false, arrived: true, personal: ['mine'] }, // the degraded fallback
    { durable: true, arrived: false, personal: ['mine'] }, // the library has not arrived
    { durable: true, arrived: true, personal: null }, // no list, or one that does not read
  ]) {
    const { h, said } = announcing(env);
    await h.controller.refreshForTest();
    assert.deepEqual(said, [{ present: { account: 'owner', ...TEAM_READ } }], JSON.stringify(env));
  }
  const { h, said } = announcing({ durable: true, arrived: true, personal: ['mine'], library: 'someone-else' });
  await h.controller.refreshForTest();
  assert.deepEqual(said, []);
});

test('a team production counts as deleted only when one read shows this account in its team without it (#3553)', async () => {
  const asked = [{ id: 'gone', team: 'team' }, { id: 'there', team: 'team' }, { id: 'elsewhere', team: 'left' }];
  const row = (id, ...productions) => ({ id, team_members: [{ user_id: 'owner' }], team_productions: productions.map((p) => ({ id: p })) });
  const ask = async (env) => {
    const { h, details } = announcing({ durable: true, arrived: true, teams: [{ id: 'team' }], deletedAnswer: () => ({ data: [row('team', 'there')], error: null }), ...env });
    await h.controller.refreshForTest();
    assert.deepEqual([...details[0].present.memberOf], (env.teams ?? [{ id: 'team' }]).map((t) => t.id));
    return { ids: [...(await details[0].present.deleted(asked))], questions: h.askedDeleted, h };
  };

  const { ids, questions } = await ask({});
  assert.deepEqual(ids, ['gone'], 'not the one still there, and not one of a team this account is not in');
  assert.deepEqual(JSON.parse(JSON.stringify(questions)), [[
    ['team_members.user_id', 'owner'], ['id', ['team', 'left']], ['team_productions.id', ['gone', 'there', 'elsewhere']],
  ]]);

  for (const [why, env] of Object.entries({
    'removed from the team: it is not in the answer': { deletedAnswer: () => ({ data: [], error: null }) },
    'the read failed': { deletedAnswer: () => ({ data: null, error: { message: 'down' } }) },
    'an error beside rows': { deletedAnswer: () => ({ data: [row('team')], error: { message: 'cut short' } }) },
    'an answer without the productions': { deletedAnswer: () => ({ data: [{ id: 'team' }], error: null }) },
    "the account's own library in the cloud has it": { ownAnswer: () => ({ data: [{ id: 'gone' }], error: null }) },
    "the read of the account's own library failed": { ownAnswer: () => ({ data: null, error: { message: 'down' } }) },
    'the library on this browser has not arrived': { arrived: false },
    'the degraded storage fallback': { durable: false },
  })) assert.deepEqual((await ask(env)).ids, [], why);

  // In this account's own library here, live or a tombstone: not even asked about.
  const back = await ask({ personal: ['gone'] });
  assert.deepEqual(back.ids, []);
  assert.deepEqual([...back.questions[0][2][1]], ['there', 'elsewhere']);

  // Signed out while the answer was on its way.
  let answer;
  const late = announcing({ durable: true, arrived: true, deletedAnswer: () => new Promise((r) => { answer = r; }) });
  await late.h.controller.refreshForTest();
  const pending = late.details[0].present.deleted(asked);
  while (!answer) await late.h.settle();
  late.h.controller.signOutForTest();
  answer({ data: [row('team')], error: null });
  assert.deepEqual([...(await pending)], []);
});

test('a move into a team tells the audience plane at once (#3553)', async () => {
  const { h, said } = announcing({});
  const moved = await h.controller.moveProductionToTeam({ id: 'solo', version: 2, name: 'Solo', graphics: [] }, 'team');
  assert.equal(moved.error, null);
  assert.deepEqual(said[0], { toTeam: ['solo'] });
});

test('a save confirmed while teammates\' documents are read is not undone by the older read (#2565)', async () => {
  const h = refreshHarness();
  const row = h.teammateSaved('t2', 'Theirs');
  const pass = h.controller.refreshForTest();
  while (h.docs.length === 0) await h.settle();
  h.edit('show', 'Mine');
  h.answers.push({ data: { saved: true, updated_at: 't3', updated_by: 'owner' }, error: null });
  assert.equal(await h.controller.flushTeamProduction('show'), null);
  h.docs[0].resolve({ data: [row], error: null });
  await pass;
  assert.equal(h.name('show'), 'Mine');
  assert.equal(h.controller.knownForTest('show').token, 't3');
  assert.equal(h.controller.getTeamState().heads.show.updatedAt, 't3', 'the shown head is the confirmed one (#2566)');
});

test('a production moved in or deleted while teammates\' documents are read stays as this tab left it (#2566)', async () => {
  const h = refreshHarness();
  const row = h.teammateSaved('t2', 'Theirs');
  const pass = h.controller.refreshForTest();
  while (h.docs.length === 0) await h.settle();
  h.reads.held = true;
  const moved = await h.controller.moveProductionToTeam({ id: 'moved', version: 2, name: 'Moved', graphics: [] }, 'team');
  assert.equal(moved.error, null);
  assert.equal((await h.controller.deleteTeamProduction({ id: 'show' }, async () => null)).error, null);
  h.docs[0].resolve({ data: [row], error: null });
  await pass;
  assert.equal(h.name('moved'), 'Moved', 'the moved production stays on the page');
  assert.equal(h.controller.knownForTest('moved').token, 'moved', 'and keeps its revision, so its next edit can save');
  assert.equal(h.controller.getTeamState().heads.moved.updatedAt, 'moved');
  assert.equal(h.name('show'), undefined, 'the deleted production does not come back');
  assert.equal(h.controller.knownForTest('show'), undefined);
  assert.equal(h.controller.getTeamState().heads.show, undefined);
});

test('a rundown undo saved while teammates\' documents are read is not undone by the older read (#2565)', async () => {
  const h = refreshHarness();
  const row = h.teammateSaved('t2', 'Theirs');
  const pass = h.controller.refreshForTest();
  while (h.docs.length === 0) await h.settle();
  const expected = history.rundownSlice({ id: 'show', graphics: [] });
  h.answers.push({ data: { saved: true, updated_at: 't3', updated_by: 'owner' }, error: null });
  assert.equal((await h.controller.restoreTeamRundown('show', expected, expected, () => true)).status, 'saved');
  h.docs[0].resolve({ data: [row], error: null });
  await pass;
  assert.equal(h.name('show'), 'First');
  assert.equal(h.controller.knownForTest('show').token, 't3');
});

test('a move or a save made while the heads are read is not undone by that older list (#2565 /so)', async () => {
  const h = refreshHarness();
  h.reads.headsHeld = true;
  const pass = h.controller.refreshForTest();
  while (h.headReads.length === 0) await h.settle();
  const listed = h.heads(); // the list as the server answered before the move and the save
  h.reads.held = true;
  h.reads.headsHeld = false;
  assert.equal((await h.controller.moveProductionToTeam({ id: 'moved', version: 2, name: 'Moved', graphics: [] }, 'team')).error, null);
  h.edit('show', 'Mine');
  h.answers.push({ data: { saved: true, updated_at: 't3', updated_by: 'owner' }, error: null });
  assert.equal(await h.controller.flushTeamProduction('show'), null);
  h.headReads[0].resolve({ data: listed, error: null });
  // The old list makes `show` look stale; the read answers with the row as it was then.
  while (h.docs.length === 0) await h.settle();
  h.docs[0].resolve({ data: [{ ...listed[0], doc: { id: 'show', version: 2, name: 'First', graphics: [] } }], error: null });
  await pass;
  assert.equal(h.name('moved'), 'Moved', 'the moved production stays on the page');
  assert.equal(h.controller.knownForTest('moved').token, 'moved');
  assert.equal(h.name('show'), 'Mine');
  assert.equal(h.controller.getTeamState().heads.show.updatedAt, 't3', 'the shown head is the confirmed one');
});

test('an edit the pass restores from the outbox shows the head the server just listed (#2565 /so delta)', async () => {
  const h = refreshHarness();
  await h.controller.refreshForTest();
  assert.equal(h.controller.getTeamState().heads.show.updatedAt, 'base');
  h.teammateSaved('t2', 'Theirs');
  const first = { id: 'show', teamId: 'team', version: 2, name: 'First', graphics: [] };
  h.outbox.show = { token: 'base', base: first, local: { ...first, name: 'Mine' }, teamId: 'team', updatedBy: 'owner' };
  await h.controller.refreshForTest();
  assert.equal(h.name('show'), 'Mine');
  assert.equal(h.controller.knownForTest('show').token, 'base', 'the restored edit keeps its base, so its save merges');
  assert.equal(h.controller.getTeamState().heads.show.updatedAt, 't2');
});

test('a production this tab deletes while the heads are read is not brought back by its outbox edit (#2568)', async () => {
  const h = refreshHarness();
  const first = { id: 'show', teamId: 'team', version: 2, name: 'First', graphics: [] };
  // A tab's first pass: the edit is in the outbox, neither dirty nor on its way.
  h.outbox.show = { token: 'base', base: first, local: { ...first, name: 'Mine' }, teamId: 'team', updatedBy: 'owner' };
  h.reads.headsHeld = true;
  const pass = h.controller.refreshForTest();
  while (h.headReads.length === 0) await h.settle();
  const listed = h.heads(); // the list as the server answered before the delete
  h.reads.held = true;
  h.reads.headsHeld = false;
  assert.equal((await h.controller.deleteTeamProduction({ id: 'show' }, async () => null)).error, null);
  assert.deepEqual(Object.keys(h.outbox), [], 'its held edit went with it');
  // Another window of this account still held the edit and writes it back.
  h.outbox.show = { token: 'base', base: first, local: { ...first, name: 'Mine' }, teamId: 'team', updatedBy: 'owner' };
  h.headReads[0].resolve({ data: listed, error: null });
  // The old list makes `show` look unread; the read answers with the row as it was then.
  let done = false;
  void pass.then(() => { done = true; });
  while (!done && h.docs.length === 0) await h.settle();
  h.docs[0]?.resolve({ data: [{ ...listed[0], doc: { id: 'show', version: 2, name: 'First', graphics: [] } }], error: null });
  await pass;
  assert.equal(h.name('show'), undefined, 'the deleted production stays off the page');
  assert.equal(h.controller.knownForTest('show'), undefined);
  assert.equal(h.controller.getTeamState().heads.show, undefined);
  assert.equal(h.controller.getTeamState().saving.show, undefined, 'and no save is owed for it');
  assert.deepEqual(h.fetched.at(-1), ['show'], 'the row the old list named was read and not taken');
  h.reads.held = false;
  await h.controller.refreshForTest();
  assert.equal(h.name('show'), undefined, 'a later pass does not restore it either');
  assert.equal(h.controller.getTeamState().saving.show, undefined);
  assert.equal(h.controller.getTeamState().notes.show, undefined);
});

test('a save asked for while the delete is out does not go (#2568)', async () => {
  const h = refreshHarness();
  h.edit('show', 'Mine');
  const unsent = { data: { saved: true, updated_at: 't3', updated_by: 'owner' }, error: null };
  h.answers.push(unsent);
  const deleting = h.controller.deleteTeamProduction({ id: 'show' }, async () => null);
  const flushing = h.controller.flushTeamProduction('show');
  assert.equal((await deleting).error, null);
  await flushing;
  assert.deepEqual(h.answers, [unsent], 'no save was sent');
  assert.equal(h.name('show'), undefined);
  assert.equal(h.controller.getTeamState().saving.show, undefined);
});

test('a production deleted with an unsaved edit leaves no save owed (#2568)', async () => {
  const h = refreshHarness();
  h.edit('show', 'Mine');
  assert.equal(h.controller.getTeamState().saving.show, 'pending');
  assert.equal((await h.controller.deleteTeamProduction({ id: 'show' }, async () => null)).error, null);
  await h.controller.refreshForTest();
  assert.equal(h.name('show'), undefined);
  assert.equal(h.controller.getTeamState().saving.show, undefined);
  assert.equal(h.controller.getTeamState().notes.show, undefined);
});

test('a delete refused while an output is open keeps the production and its unsaved edit (#4405)', async () => {
  const h = refreshHarness();
  h.edit('show', 'Mine');
  for (const unpublish of [async () => 'Its output may still be open.', async () => { throw new Error('offline'); }]) {
    assert.match((await h.controller.deleteTeamProduction({ id: 'show' }, unpublish)).error, /may still be open|Could not reach/);
    assert.equal(h.name('show'), 'Mine');
    assert.equal(h.controller.getTeamState().saving.show, 'pending', 'the edit is still owed');
  }
  h.answers.push({ data: { saved: true, updated_at: 't3', updated_by: 'owner' }, error: null });
  assert.equal(await h.controller.flushTeamProduction('show'), null);
  assert.equal(h.answers.length, 0, 'and it saves');
});

test('a production is not deleted while its save is on the way (#2568)', async () => {
  const h = harness(false);
  h.edit('Mine');
  const saving = h.controller.pushForTest('show');
  h.disk.resolve(null);
  while (h.requests.length === 0) await new Promise(resolve => setImmediate(resolve));
  assert.match((await h.controller.deleteTeamProduction({ id: 'show' }, async () => null)).error, /finish saving/);
  assert.equal(h.local().name, 'Mine', 'the production stays as it was');
  h.request.resolve({ data: { saved: true, updated_at: 't2', updated_by: 'owner' }, error: null });
  await saving;
});

// #2615 (evidence/fix-2615.md): a refusal from the v2 functions carries the token alone; the page
// reads what changed since the version it last read, applies it to the stored form it kept, merges
// as before and saves again.
const plain = (value) => JSON.parse(JSON.stringify(value));
/** The record as the server stores it: without the tab's `teamId`. */
const storedOf = (show) => { const copy = { ...show }; delete copy.teamId; return copy; };
const refusal = (at) => ({ data: { saved: false, updated_at: at, updated_by: 'mate', rev: 9 }, error: null });
const changes = (at, ops) => ({ data: { updated_at: at, updated_by: 'mate', rev: 9, ops }, error: null });
const everyMember = (doc) => Object.entries(doc).map(([m, v]) => ({ m, set: v, u: `h-${m}` }));

test('a refusal without the document reads what changed, merges and saves; the next read sends the kept map (#2615)', async () => {
  const cue = { id: 'cue', sourceId: 'g', label: 'A', values: {} };
  const h = harness(false, [], undefined, undefined, undefined, [cue]);
  const stored = storedOf(h.local());
  h.typeCue(cue.id, 'B');
  h.disk.resolve(null);
  const theirs = { ...stored, name: 'Theirs' };
  h.answers.push(refusal('t1'), changes('t1', everyMember(theirs)), { data: { saved: true, updated_at: 't2', updated_by: 'owner' }, error: null });
  await h.controller.pushForTest('show');
  assert.deepEqual(h.names, ['team_production_save_v2', 'team_production_changes', 'team_production_save_v2']);
  assert.deepEqual(plain(h.requests[1].p_map), { f: 's1', m: {} }, 'the first read of a session sends an empty map');
  assert.equal(h.requests[2].p_expected, 't1', 'the token read is the token saved against');
  assert.equal(h.requests[2].p_doc.name, 'Theirs', "the teammate's change is kept");
  assert.equal(h.requests[2].p_doc.cues[0].label, 'B', 'and this tab\'s edit is on it');

  // A second refusal: only the changed cue comes back, applied to the kept form.
  h.typeCue(cue.id, 'C');
  const changed = { ...cue, label: 'B', accentColor: '#123456' };
  h.answers.push(refusal('t3'), changes('t3', [{ m: 'cues', by: 'id', put: [{ v: changed, d: 'h-cue2' }], del: [], order: ['cue'], len: 1 }]),
    { data: { saved: true, updated_at: 't4', updated_by: 'owner' }, error: null });
  await h.controller.pushForTest('show');
  assert.deepEqual(h.names.slice(3), ['team_production_save_v2', 'team_production_changes', 'team_production_save_v2']);
  assert.deepEqual(Object.keys(h.requests[4].p_map.m).sort(), Object.keys(theirs).sort(), 'the read sends the map of the version it kept');
  assert.equal(h.requests[4].p_map.m.name, 'h-name');
  const sent = h.requests[5].p_doc;
  assert.equal(sent.cues[0].accentColor, '#123456', "the teammate's change to the cue arrives");
  assert.equal(sent.cues[0].label, 'C', "and this tab's newest text is on it");
  assert.equal(sent.name, 'Theirs', 'members the read left out come from the kept form');
  assert.equal(h.retained(), null);
});

test('a row chosen here beside a count saved there: whole, also after a save without an answer and a quick Undo (#5372)', async () => {
  const field = (id, title, ftype = 'textfield') => ({ field: id, title, ftype, value: '' });
  const graphics = [{ id: 'g', name: 'G', template: { fields: [field('f0', 'District'), field('f1', 'Points', 'number')] } }];
  const datasets = [{ id: 'd', name: 'D', kind: 'generic', columns: [{ key: 'd', label: 'District' }, { key: 'p', label: 'Points' }], rows: ['Old Town', 'Harbour'].map((d, i) => ({ id: `r${i}`, values: { d, p: '0' } })) }];
  const cues = (f0, f1) => [{ id: 'cue', sourceId: 'g', label: 'A', values: { f0, f1 } }];
  const saved = { data: { saved: true, updated_at: 't9', updated_by: 'owner' }, error: null };
  const run = async (script) => {
    const h = harness(false, graphics, undefined, undefined, undefined, cues('Old Town', '0'), { datasets });
    const theirs = { ...storedOf(h.local()), cues: cues('Old Town', '3'), updatedAt: '2027-01-01T12:00:01.000Z' };
    h.disk.resolve(null);
    rowChosen('show', [['cue', { f0: 'Harbour', f1: '0' }]], h.local().cues);
    h.change('2027-01-01T12:00:00.000Z', { cues: cues('Harbour', '0') });
    await script(h, [refusal('t1'), changes('t1', everyMember(theirs)), saved]);
    return plain(h.requests.at(-1).p_doc.cues[0].values);
  };
  assert.deepEqual(await run(async (h, answers) => { h.answers.push(...answers); await h.controller.pushForTest('show'); }), { f0: 'Harbour', f1: '0' });
  assert.deepEqual(await run(async (h, answers) => {
    h.answers.push({ data: null, error: { message: 'TypeError: Failed to fetch' } });
    await h.controller.pushForTest('show');
    h.answers.push(...answers);
    await h.controller.pushForTest('show');
  }), { f0: 'Old Town', f1: '3' }, 'the other person may have answered our choice');
  assert.deepEqual(await run(async (h, [refused, ...rest]) => {
    const push = h.controller.pushForTest('show');
    await new Promise((resolve) => setImmediate(resolve));
    h.change('2027-01-01T12:00:02.000Z', { cues: cues('Old Town', '0') });
    h.answers.push(...rest);
    h.request.resolve(refused);
    await push;
  }), { f0: 'Old Town', f1: '3' }, 'the count is back with its row');
});

test('a kept form that will not take the answer is read again whole (#2615)', async () => {
  const cue = { id: 'cue', sourceId: 'g', label: 'A', values: {} };
  const h = harness(false, [], undefined, undefined, undefined, [cue]);
  const stored = storedOf(h.local());
  h.typeCue(cue.id, 'B');
  h.disk.resolve(null);
  h.answers.push(refusal('t1'), changes('t1', everyMember(stored)), { data: { saved: true, updated_at: 't2' }, error: null });
  await h.controller.pushForTest('show');
  h.typeCue(cue.id, 'C');
  const theirs = { ...stored, name: 'Theirs', cues: [{ ...cue, label: 'B' }] };
  h.answers.push(refusal('t3'),
    // A keyed answer for a member the kept form holds as plain: applyPatch refuses it.
    changes('t3', [{ m: 'name', by: 'id', put: [], del: [], order: [], len: 0 }]),
    changes('t3', everyMember(theirs)),
    { data: { saved: true, updated_at: 't4' }, error: null });
  await h.controller.pushForTest('show');
  assert.deepEqual(h.names.slice(3), ['team_production_save_v2', 'team_production_changes', 'team_production_changes', 'team_production_save_v2']);
  assert.notDeepEqual(plain(h.requests[4].p_map.m), {});
  assert.deepEqual(plain(h.requests[5].p_map), { f: 's1', m: {} });
  assert.equal(h.requests[6].p_doc.name, 'Theirs');
  assert.equal(h.requests[6].p_doc.cues[0].label, 'C');
});

test('a read that fails fails the save attempt and keeps the edit on screen and owed (#2615)', async () => {
  const h = harness(false);
  h.edit('Mine');
  h.disk.resolve(null);
  h.answers.push(refusal('t1'), { data: null, error: { message: 'canceling statement due to statement timeout' } });
  await h.controller.pushForTest('show');
  assert.deepEqual(h.names, ['team_production_save_v2', 'team_production_changes']);
  assert.equal(h.local().name, 'Mine');
  assert.equal(h.retained().name, 'Mine', 'the edit stays in the outbox');
  assert.equal(h.controller.getTeamState().saving.show, 'failed');
  assert.match(h.controller.getTeamState().notes.show, /statement timeout/);
  assert.equal(h.controller.teamEditOwed('show'), true);
});

test('an older database: the old functions for the rest of the session, their refusal document used (#2615)', async () => {
  const h = harness(false);
  h.edit('Mine');
  h.disk.resolve(null);
  const stored = storedOf(h.local());
  h.answers.push({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } },
    { data: { saved: false, updated_at: 't1', updated_by: 'mate', doc: { ...stored, name: 'First edit', graphics: [], extra: 'theirs' } }, error: null },
    { data: { saved: true, updated_at: 't2' }, error: null });
  await h.controller.pushForTest('show');
  assert.deepEqual(h.names, ['team_production_save_v2', 'team_production_save', 'team_production_save']);
  assert.equal(h.requests[2].p_doc.extra, 'theirs');
  assert.equal(h.requests[2].p_doc.name, 'Mine');
  h.edit('Again');
  h.answers.push({ data: { saved: true, updated_at: 't3' }, error: null });
  await h.controller.pushForTest('show');
  assert.deepEqual(h.names.slice(3), ['team_production_save'], 'no second try of the v2 function');
});

test('undo reads a refusal the same way, and a failed read leaves the rundown as it was (#2615)', async () => {
  const h = harness(false), expected = history.rundownSlice(h.local());
  const stored = storedOf(h.local());
  h.answers.push(refusal('t1'), { data: null, error: { message: 'read failed' } });
  const result = await h.controller.restoreTeamRundown('show', expected, expected, () => true);
  assert.deepEqual(plain(result), { status: 'failed', error: 'read failed' });
  assert.equal(history.sameRundown(history.rundownSlice(h.local()), expected), true);
  h.answers.push(refusal('t1'), changes('t1', everyMember({ ...stored, name: 'Theirs' })), { data: { saved: true, updated_at: 't2' }, error: null });
  assert.equal((await h.controller.restoreTeamRundown('show', expected, expected, () => true)).status, 'saved');
  assert.equal(h.local().name, 'Theirs');
  assert.deepEqual(h.names.slice(2), ['team_production_save_v2', 'team_production_changes', 'team_production_save_v2']);
});

test('a database with the v2 saves but no read: the old saves for the rest of the session (#2615)', async () => {
  const h = harness(false);
  h.edit('Mine');
  h.disk.resolve(null);
  h.answers.push(refusal('t1'), { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
  await h.controller.pushForTest('show');
  assert.equal(h.controller.getTeamState().saving.show, 'failed');
  assert.equal(h.retained().name, 'Mine');
  h.answers.push({ data: { saved: true, updated_at: 't2' }, error: null });
  await h.controller.pushForTest('show');
  assert.deepEqual(h.names, ['team_production_save_v2', 'team_production_changes', 'team_production_save']);
});

test('a read answered after the session ended is dropped, and the next session reads whole (#2615)', async () => {
  const h = harness(false);
  h.edit('Mine');
  h.disk.resolve(null);
  const stored = storedOf(h.local());
  h.answers.push(refusal('t1'));
  const pushed = h.controller.pushForTest('show');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.names, ['team_production_save_v2', 'team_production_changes'], 'the read is out');
  h.controller.stopTeamSync();
  h.request.resolve(changes('t1', everyMember(stored)));
  await pushed;
  // A new session: its first read must not find a kept form the old session's answer left.
  h.controller.seedForTest(h.local(), true);
  h.answers.push(refusal('t2'), changes('t2', everyMember(stored)), { data: { saved: true, updated_at: 't3' }, error: null });
  await h.controller.pushForTest('show');
  assert.deepEqual(plain(h.requests[3].p_map), { f: 's1', m: {} });
});

// #2715, as the trace of a failing five-person check shows it (endurance run 47580928578, run 15):
// the editor whose browser went offline typed four texts there, and each save failed at the fetch,
// doubling the production's wait (#2618). Back online, its save carried the token from before and
// was refused four times running while two teammates kept saving; that counted as one more failure,
// so the next try waited 22 to 38 s and the check's deadline passed with the text typed before the
// connection went still in the record. Online, the waits the offline failures built are forgotten.
async function offlineThenOnline({ online = true } = {}) {
  const timers = [];
  const listeners = {};
  const globals = {
    setTimeout: (run, ms) => timers.push({ run, ms, live: true }),
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
    setInterval: () => 0,
    clearInterval: () => {},
    window: { addEventListener: (name, run) => { listeners[name] = run; }, removeEventListener: () => {}, dispatchEvent: () => true },
    document: { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} },
  };
  // Every read answers: being back online is not what the save waits for.
  const teams = { listMyTeams: async () => ({ teams: [], error: null }), listMyTeamMembers: async () => ({ members: [], error: null }) };
  const heads = [{ id: 'show', team_id: 'team', updated_at: 'base', updated_by: 'owner' }];
  const from = () => ({ select: () => ({ order: async () => ({ data: heads, error: null }) }) });
  const h = harness(false, [], undefined, undefined, undefined, undefined, {}, { start: true, globals, teams, from });
  const stored = storedOf(h.local());
  h.edit('Typed offline');
  h.disk.resolve(null);
  // Each typed text flushes its save at once (useRundownHistory's commit), so the saves are pushed
  // here directly; the retry timers between them are not run.
  for (let i = 0; i < 4; i++) {
    h.answers.push({ data: null, error: { message: 'TypeError: Failed to fetch' } });
    await h.controller.pushForTest('show');
  }
  const waiting = () => timers.filter(t => t.live);
  assert.equal(h.controller.getTeamState().saving.show, 'failed');
  assert.ok(Math.min(...waiting().map(t => t.ms)) >= 12_000, 'offline, the retry waits out the backoff');
  if (online) {
    listeners.online();
    await new Promise(resolve => setImmediate(resolve));
  }
  return { h, stored, waiting, listeners };
}

test('back online, a team save that failed offline is set to go on its debounce, not after its backoff (#2715)', async () => {
  const { h, waiting } = await offlineThenOnline();
  const next = waiting();
  assert.equal(next.length, 1, 'one save is set to go');
  assert.ok(next[0].ms <= 600, `back online, the save goes within its debounce, not in ${next[0].ms} ms`);
  h.answers.push({ data: { saved: true, updated_at: 'back' }, error: null });
  next[0].live = false;
  next[0].run();
  for (let i = 0; i < 5 && h.controller.getTeamState().saving.show; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.requests.at(-1).p_doc.name, 'Typed offline');
  assert.equal(h.controller.getTeamState().saving.show, undefined, 'the typed text is saved');
});

test('back online, a team save refused four times by busy teammates tries again within its first backoff (#2715)', async () => {
  const { h, stored, waiting } = await offlineThenOnline();
  for (let i = 1; i <= 4; i++) h.answers.push(refusal(`t${i}`), changes(`t${i}`, everyMember(stored)));
  await h.controller.pushForTest('show');
  assert.equal(h.controller.getTeamState().notes.show, 'Teammates keep saving this production - your edit is on screen but not saved yet.');
  const retry = waiting();
  assert.equal(retry.length, 1, 'one retry is set');
  assert.ok(retry[0].ms <= 2_500, `the retry waits its first backoff, not ${retry[0].ms} ms`);
  h.answers.push({ data: { saved: true, updated_at: 't5' }, error: null });
  retry[0].live = false;
  retry[0].run();
  // The retry goes through the debounce, as every save does.
  const debounced = waiting();
  assert.equal(debounced.length, 1);
  debounced[0].live = false;
  debounced[0].run();
  for (let i = 0; i < 5 && h.controller.getTeamState().saving.show; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.requests.at(-1).p_doc.name, 'Typed offline');
  assert.equal(h.controller.getTeamState().saving.show, undefined, 'the typed text is saved');
});

test('back online, a team save already on its way is not sent twice and its failure waits only its first backoff (#2715)', async () => {
  const { h, waiting, listeners } = await offlineThenOnline({ online: false });
  // The connection is back and a save is out before the browser says so; the server has not answered.
  const out = h.controller.pushForTest('show');
  for (let i = 0; i < 10 && h.requests.length < 5; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.requests.length, 5, 'the save is out');
  const before = waiting();
  listeners.online();
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(waiting(), before, 'no second save is set while one is out');
  assert.equal(h.requests.length, 5, 'no second save is sent');
  h.request.resolve({ data: null, error: { message: 'TypeError: Failed to fetch' } });
  await out;
  const retry = waiting();
  assert.equal(retry.length, 1, 'one retry is set');
  assert.ok(retry[0].ms <= 2_500, `the failure counts from the online, not after four more: ${retry[0].ms} ms`);
});

// #4318: a pass reads the teams, their members and their productions in one request.
test('a pass reads the teams in one request, keeps them when it fails, and reads the three lists where there is no such function', async () => {
  const globals = {
    setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    window: { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true },
    document: { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} },
  };
  const pass = (overview) => {
    const lists = { asked: 0 };
    const list = (answer) => async () => { lists.asked += 1; return { ...answer, error: null }; };
    const teams = {
      listMyTeams: list({ teams: [{ id: 'team', name: 'Apart' }] }), listMyTeamMembers: list({ members: [] }),
      toTeam: (row) => ({ id: row.id, name: row.name }), toMember: (row) => ({ teamId: row.team_id, userId: row.user_id }),
    };
    const head = { id: 'show', team_id: 'team', updated_at: 'base', updated_by: 'owner' };
    const from = () => ({ select: () => ({ order: async () => { lists.asked += 1; return { data: [head], error: null }; } }) });
    let asked = 0;
    const h = harness(false, [], undefined, undefined, undefined, undefined, {}, { start: true, globals, teams, from, outbox: null, overview: () => { asked += 1; return overview(head); } });
    return { h, lists, asked: () => asked };
  };
  const names = (h) => h.controller.getTeamState().teams.map((team) => team.name);

  let answer = (head) => ({ data: { teams: [{ id: 'team', name: 'Together' }], members: [{ team_id: 'team', user_id: 'owner' }], productions: [head] }, error: null });
  const one = pass((head) => answer(head));
  await one.h.controller.refreshTeams();
  assert.deepEqual(names(one.h), ['Together']);
  // Another page's save is looked for in reads that started after it (#5059).
  assert.equal(one.h.controller.teamReadSince('show', Date.now() + 1), false);
  assert.equal(one.h.controller.teamReadSince('show', 0), true);
  await new Promise((r) => setTimeout(r, 2));
  const failing = Date.now();
  assert.equal(one.h.controller.getTeamState().members.length, 1);
  assert.equal(one.lists.asked, 0, 'no list is read apart');
  for (const bad of [{ data: null, error: { code: '57014', message: 'too slow' } }, { data: null, error: { message: '' } }, { data: null, error: null }, { data: [], error: null }]) {
    answer = () => bad;
    await one.h.controller.refreshTeams();
    assert.ok(one.h.controller.getTeamState().loadError);
    assert.deepEqual(names(one.h), ['Together'], 'a failed read empties nothing');
    assert.equal(one.h.controller.teamReadSince('show', failing), false, 'and brought nothing in');
  }
  assert.equal(one.lists.asked, 0, 'and a failure is not a missing function');

  const old = pass(() => NO_FUNCTION);
  await old.h.controller.refreshTeams();
  await old.h.controller.refreshTeams();
  assert.deepEqual(names(old.h), ['Apart']);
  assert.equal(old.asked(), 1, 'a missing function is asked for once');
});

// #3130: a page whose access token ran out while its refresh failed holds no session it can send,
// and the library then sends every read and save as anonymous, which the server refuses and logs.
// Without a session the controller asks nothing: the reads answer an error (never an empty list,
// which would drop the team productions on screen), and the edit stays for the next good read,
// with no wait grown: the server was not asked.
test('without a session, team reads and saves ask nothing and the edit stays pending', async () => {
  const asked = [];
  let live = false;
  const from = (table) => {
    asked.push(table);
    const b = { select: () => b, order: async () => ({ data: [], error: null }) };
    return b;
  };
  const h = harness(true, [], undefined, undefined, undefined, undefined, {}, { from, hasSession: async () => live });
  const heads = await h.controller.listTeamProductionHeads();
  assert.equal(heads.error, 'no session', 'an error, not "no team productions"');
  const saving = h.controller.pushForTest('show');
  h.disk.resolve(null);
  await saving;
  assert.deepEqual(asked, [], 'no read went out');
  assert.deepEqual(h.names, [], 'no save went out');
  assert.equal(h.controller.getTeamState().saving.show, 'failed');
  assert.equal(h.controller.getTeamState().notes.show, 'no session');
  assert.equal(h.retained()?.name, 'First edit', 'the edit is kept for the next good read');
  const pacing = h.controller.pacingForTest();
  assert.equal(pacing.saveFailures, 0, 'the server was not asked: no wait grows');
  assert.equal(pacing.savesResumeAt, 0);
  live = true;
  assert.equal((await h.controller.listTeamProductionHeads()).error, null);
  assert.deepEqual(asked, ['team_productions'], 'with a session the read goes as before');
});

// #3092: the Interaction window closed a second after preparing a cue, with its team save still
// out. The production page, a second tab of the same account, restored that window's outbox edit
// on its reads while the window was still sending it, sent it too, and its confirmation cleared the
// one outbox slot, newer edit and all. Now an edit is restored only once the tab that wrote it is
// gone, and a tab that closes owing a save says so, so the others read as soon as it has.
function twoTabs({ visibility = 'hidden', retainFails = { left: 0 } } = {}) {
  const timers = [];
  const listeners = {};
  const channels = [];
  class FakeChannel {
    constructor(name) { this.name = name; this.posted = []; channels.push(this); }
    postMessage(data) { this.posted.push(data); }
    close() { this.closed = true; }
  }
  // The browser's locks: a held name waits a request until it is let go.
  const held = new Map();
  const locks = {
    request: (name, options, maybeRun) => {
      const run = maybeRun ?? options;
      if (maybeRun && options.ifAvailable && held.has(name)) return Promise.resolve(run(null));
      if (held.has(name)) return held.get(name).released.then(() => run({ name }));
      const got = run({ name });
      if (got && typeof got.then === 'function') {
        let release;
        held.set(name, { released: new Promise(done => { release = done; }) });
        got.then(() => { held.delete(name); release(); });
      }
      return Promise.resolve(got);
    },
    query: async () => ({ held: [...held.keys()].map(name => ({ name })) }),
  };
  /** Another tab of the account, open until `close()`. */
  const otherTab = (tab) => {
    let release;
    held.set(`noacg-team-tab-${tab}`, { released: new Promise(done => { release = done; }) });
    return { close: () => { held.delete(`noacg-team-tab-${tab}`); release(); } };
  };
  const globals = {
    setTimeout: (run, ms) => timers.push({ run, ms, live: true }),
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
    setInterval: () => 0,
    clearInterval: () => {},
    BroadcastChannel: FakeChannel,
    AbortController,
    navigator: { locks },
    window: { addEventListener: (name, run) => { listeners[name] = run; }, removeEventListener: (name) => { delete listeners[name]; }, dispatchEvent: () => true },
    document: { visibilityState: visibility, addEventListener: () => {}, removeEventListener: () => {} },
  };
  const teams = { listMyTeams: async () => ({ teams: [], error: null }), listMyTeamMembers: async () => ({ members: [], error: null }) };
  const heads = [{ id: 'show', team_id: 'team', updated_at: 'base', updated_by: 'owner' }];
  let reads = 0;
  const from = () => ({ select: () => ({ order: async () => { reads += 1; return { data: heads, error: null }; } }) });
  const h = harness(false, [], undefined, undefined, retainFails, undefined, {}, { start: true, globals, teams, from, outbox: null });
  h.disk.resolve(null);
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)); };
  return { h, heads, timers, listeners, channels, held, otherTab, reads: () => reads, settle, waiting: () => timers.filter(t => t.live) };
}

test('an edit another open tab is still sending is left to that tab, then sent at once when it closes (#3092)', async () => {
  const { h, channels, otherTab, reads, settle, waiting } = twoTabs();
  await settle();
  const base = h.local();
  const theirs = { ...base, name: 'Prepared in the window' };
  const window = otherTab('window');
  h.leaveInOutbox({ token: 'base', base, local: theirs, teamId: 'team', updatedBy: 'owner', tab: 'window' });
  await h.controller.refreshTeams();
  await settle();
  assert.equal(h.controller.getTeamState().saving.show, undefined, 'a read leaves the open window its own edit');
  assert.equal(waiting().length, 0, 'and sets no save of it');
  assert.equal(h.local().name, base.name, 'nor shows it as this tab\'s');
  // The window closes owing that save: it says so while it still holds its lock.
  const before = reads();
  channels[0].onmessage({ data: { left: 'owner', tab: 'window' } });
  await settle();
  assert.equal(reads(), before, 'the read waits for the window to be gone');
  window.close();
  await settle();
  assert.equal(reads(), before + 1, 'then goes at once, not on the next poll, even in a background tab');
  assert.equal(h.controller.getTeamState().saving.show, 'pending', 'the edit the window left is owed here');
  const next = waiting();
  assert.equal(next.length, 1, 'its save is set to go');
  assert.ok(next[0].ms <= 600, `the save goes on its debounce, not in ${next[0].ms} ms`);
  h.answers.push({ data: { saved: true, updated_at: 'saved' }, error: null });
  next[0].live = false;
  next[0].run();
  await settle();
  assert.equal(h.requests.at(-1).p_doc.name, 'Prepared in the window');
  assert.equal(h.controller.getTeamState().saving.show, undefined, 'the edit is saved');
});

test('an edit from a tab that is gone, or from a build that did not name its tab, is restored on a read (#3092)', async () => {
  for (const tab of ['closed-long-ago', undefined]) {
    const { h, settle } = twoTabs();
    await settle();
    const base = h.local();
    h.leaveInOutbox({ token: 'base', base, local: { ...base, name: 'Left behind' }, teamId: 'team', updatedBy: 'owner', ...(tab ? { tab } : {}) });
    await h.controller.refreshTeams();
    await settle();
    assert.equal(h.controller.getTeamState().saving.show, 'pending', `restored (${tab ?? 'no tab'})`);
    assert.equal(h.local().name, 'Left behind');
  }
});

test('a closing tab says so only while it owes a team save, and only to its own account (#3092)', async () => {
  const { h, channels, listeners, held, reads, settle } = twoTabs({ visibility: 'visible' });
  await settle();
  assert.ok(held.has('noacg-team-tab-this-tab'), 'this tab holds its lock while it is open');
  listeners.pagehide({ persisted: false });
  assert.deepEqual(channels[0].posted, [], 'nothing owed, nothing said');
  h.edit('Typed just before closing');
  listeners.pagehide({ persisted: true });
  assert.deepEqual(channels[0].posted, [], 'a page kept for back and forward is not leaving');
  listeners.pagehide({ persisted: false });
  assert.equal(JSON.stringify(channels[0].posted), JSON.stringify([{ left: 'owner', tab: 'this-tab' }]));
  const before = reads();
  channels[0].onmessage({ data: { left: 'someone else', tab: 'x' } });
  await settle();
  assert.equal(reads(), before, "another account's closing tab is not this tab's business");
  h.controller.stopTeamSync();
  assert.equal(channels[0].closed, true, 'a stopped controller stops listening');
  await settle();
  assert.ok(!held.has('noacg-team-tab-this-tab'), 'and lets go of its lock, so another tab may send what it left');
});

test('a closed tab\'s save that had already landed is not added twice when another tab sends it again (#3092)', async () => {
  const { h, channels, settle, waiting } = twoTabs();
  await settle();
  const base = h.local();
  const cue = { id: 'message', sourceId: 'g', label: 'Five message 3', values: {} };
  const theirs = { ...base, cues: [cue] };
  h.leaveInOutbox({ token: 'base', base, local: theirs, teamId: 'team', updatedBy: 'owner', tab: 'window' });
  channels[0].onmessage({ data: { left: 'owner', tab: 'window' } });
  await settle();
  // The closed tab's request reached the server before the tab went: the record already has the cue.
  const landed = storedOf({ ...theirs, name: 'A teammate renamed it since' });
  h.answers.push(refusal('landed'), changes('landed', everyMember(landed)), { data: { saved: true, updated_at: 'again' }, error: null });
  const next = waiting();
  next[0].live = false;
  next[0].run();
  await settle();
  const sent = h.requests.filter(r => r.p_doc).at(-1).p_doc;
  assert.equal(JSON.stringify(sent.cues.map(c => c.id)), JSON.stringify(['message']), 'one cue, not two');
  assert.equal(sent.name, 'A teammate renamed it since', "the teammate's later change stands");
  assert.equal(h.controller.getTeamState().saving.show, undefined);
  assert.equal(h.controller.getTeamState().notes.show, undefined, 'nothing to report: no change was lost');
});

test('of two tabs left open, one takes over a closed tab\'s edit; the other leaves it to that one (#3092)', async () => {
  const { h, channels, held, reads, settle } = twoTabs();
  await settle();
  const base = h.local();
  h.leaveInOutbox({ token: 'base', base, local: { ...base, name: 'Left behind' }, teamId: 'team', updatedBy: 'owner', tab: 'window' });
  // The third tab already took it over.
  held.set('noacg-team-heir-window', { released: new Promise(() => {}) });
  const before = reads();
  channels[0].onmessage({ data: { left: 'owner', tab: 'window' } });
  await settle();
  assert.equal(reads(), before, 'no second read, so no second send');
});

test('an edit a closed tab left is merged onto the newer head this tab holds before it is shown (#3221)', async () => {
  const { h, heads, channels, settle, waiting } = twoTabs();
  await settle();
  const base = h.local();
  // This tab's own save lands: it now holds a head newer than the base the closed tab started from.
  h.edit('Renamed here');
  h.answers.push({ data: { saved: true, updated_at: 'mine', updated_by: 'owner' }, error: null });
  await h.controller.pushForTest('show');
  heads[0].updated_at = 'mine';
  assert.equal(h.local().name, 'Renamed here');
  const cue = { id: 'message', sourceId: 'g', label: 'Prepared in the window', values: {} };
  h.leaveInOutbox({ token: 'base', base, local: { ...base, cues: [cue] }, teamId: 'team', updatedBy: 'owner', tab: 'window' });
  const from = h.shown().length;
  channels[0].onmessage({ data: { left: 'owner', tab: 'window' } });
  await settle();
  const after = h.shown().slice(from);
  assert.ok(after.length > 0, 'the restored edit is shown');
  for (const doc of after) assert.equal(doc.name, 'Renamed here', 'the screen never drops this tab\'s newer change');
  assert.deepEqual(h.local().cues?.map(c => c.id), ['message'], 'and shows the restored edit on it');
  h.answers.push({ data: { saved: true, updated_at: 'both', updated_by: 'owner' }, error: null });
  for (const timer of waiting().filter(t => t.ms > 0)) { timer.live = false; timer.run(); }
  await settle();
  const sent = h.requests.filter(r => r.p_doc).at(-1);
  assert.equal(sent.p_doc.name, 'Renamed here', 'the server keeps this tab\'s change');
  assert.deepEqual(sent.p_doc.cues.map(c => c.id), ['message'], 'and the restored one');
  assert.equal(h.controller.getTeamState().saving.show, undefined);
});

test('a restored edit is merged onto the newer head this tab saved earlier, though a teammate has saved since (#3221)', async () => {
  const { h, heads, channels, settle, waiting } = twoTabs();
  await settle();
  const base = h.local();
  h.edit('Renamed here');
  h.answers.push({ data: { saved: true, updated_at: '2026-12-08T10:00:01.000Z', updated_by: 'owner' }, error: null });
  await h.controller.pushForTest('show');
  // A teammate saved after this tab: this pass reads their head, not the one this tab holds.
  heads[0].updated_at = '2026-12-08T10:00:02.000Z';
  const cue = { id: 'message', sourceId: 'g', label: 'Prepared in the window', values: {} };
  h.leaveInOutbox({ token: '2026-12-08T10:00:00.000Z', base, local: { ...base, cues: [cue] }, teamId: 'team', updatedBy: 'owner', tab: 'window' });
  const from = h.shown().length;
  channels[0].onmessage({ data: { left: 'owner', tab: 'window' } });
  await settle();
  const after = h.shown().slice(from);
  assert.ok(after.length > 0, 'the restored edit is shown');
  for (const doc of after) assert.equal(doc.name, 'Renamed here', 'the screen never drops this tab\'s newer change');
  assert.deepEqual(h.local().cues?.map(c => c.id), ['message']);
  h.answers.push({ data: { saved: true, updated_at: '2026-12-08T10:00:03.000Z', updated_by: 'owner' }, error: null });
  for (const timer of waiting().filter(t => t.ms > 0)) { timer.live = false; timer.run(); }
  await settle();
  const sent = h.requests.filter(r => r.p_doc).at(-1);
  assert.equal(sent.p_expected, '2026-12-08T10:00:01.000Z', 'saved against the head this tab holds');
  assert.equal(sent.p_doc.name, 'Renamed here');
  assert.deepEqual(sent.p_doc.cues.map(c => c.id), ['message']);
});

test('a restored edit stays owed when keeping its merged copy in the outbox fails (#3221)', async () => {
  const retainFails = { left: 0 };
  const { h, heads, channels, settle } = twoTabs({ retainFails });
  await settle();
  const base = h.local();
  h.edit('Renamed here');
  h.answers.push({ data: { saved: true, updated_at: 'mine', updated_by: 'owner' }, error: null });
  await h.controller.pushForTest('show');
  heads[0].updated_at = 'mine';
  const cue = { id: 'message', sourceId: 'g', label: 'Prepared in the window', values: {} };
  h.leaveInOutbox({ token: 'base', base, local: { ...base, cues: [cue] }, teamId: 'team', updatedBy: 'owner', tab: 'window' });
  retainFails.left = 1;
  channels[0].onmessage({ data: { left: 'owner', tab: 'window' } });
  await settle();
  assert.equal(retainFails.left, 0, 'the merge tried to keep its copy and the write failed');
  assert.equal(h.controller.getTeamState().saving.show, 'pending', 'the restored edit is still owed, not read as saved');
});

test('a restored edit newer than the head this tab holds is shown as it was left (#3221)', async () => {
  const { h, channels, settle, waiting } = twoTabs();
  await settle();
  const base = h.local();
  h.edit('Renamed here');
  h.answers.push({ data: { saved: true, updated_at: '2026-12-08T10:00:01.000Z', updated_by: 'owner' }, error: null });
  await h.controller.pushForTest('show');
  // The closed window saved after this tab, then edited on: its base is the newer one.
  const later = { ...base, name: 'Renamed in the window' };
  h.leaveInOutbox({ token: '2026-12-08T10:00:02.000Z', base: later, local: { ...later, cues: [{ id: 'message', sourceId: 'g', label: 'x', values: {} }] }, teamId: 'team', updatedBy: 'owner', tab: 'window' });
  channels[0].onmessage({ data: { left: 'owner', tab: 'window' } });
  await settle();
  assert.equal(h.local().name, 'Renamed in the window', 'not merged back onto the older head');
  assert.deepEqual(h.local().cues?.map(c => c.id), ['message']);
  h.answers.push({ data: { saved: true, updated_at: '2026-12-08T10:00:03.000Z', updated_by: 'owner' }, error: null });
  for (const timer of waiting().filter(t => t.ms > 0)) { timer.live = false; timer.run(); }
  await settle();
  const sent = h.requests.filter(r => r.p_doc).at(-1);
  assert.equal(sent.p_expected, '2026-12-08T10:00:02.000Z', 'saved against the edit\'s own base');
  assert.equal(sent.p_doc.name, 'Renamed in the window');
});

test('a closing tab does not make this tab read while its reads are backing off, only once the wait is over (#3092)', async () => {
  const { h, channels, reads, settle, waiting } = twoTabs();
  await settle();
  const base = h.local();
  h.leaveInOutbox({ token: 'base', base, local: { ...base, name: 'Left behind' }, teamId: 'team', updatedBy: 'owner', tab: 'window' });
  h.controller.noteReadForTest(true);
  const before = reads();
  channels[0].onmessage({ data: { left: 'owner', tab: 'window' } });
  await settle();
  assert.equal(reads(), before, 'no read inside the wait');
  const retry = waiting().filter(t => t.ms > 0);
  assert.equal(retry.length, 1, 'a try is set for when the wait is over, even in a background tab');
  h.controller.noteReadForTest(false);
  retry[0].live = false;
  retry[0].run();
  await settle();
  assert.equal(reads(), before + 1);
  assert.equal(h.controller.getTeamState().saving.show, 'pending', 'the left-behind edit is taken over');
});

test('every edit the outbox keeps names the tab that wrote it, with or without cue drafts (#3092)', () => {
  const compiled = ts.transpileModule(readFileSync(new URL('../src/model/teamOutbox.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const store = new Map();
  const outbox = {};
  vm.runInNewContext(compiled, { exports: outbox, crypto: { randomUUID: () => 'tab-1' }, require: (name) => {
    assert.equal(name, './durableStore');
    return { libraryInUse: () => 'owner', lastDurableWrite: () => undefined, durable: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) } };
  } });
  const doc = { id: 'show', teamId: 'team', graphics: [] };
  outbox.retainTeamEdit('owner', 'show', { token: 't', base: doc, local: doc, teamId: 'team', updatedBy: null, tab: 'another' });
  assert.equal(outbox.pendingTeamEdits('owner').show.tab, 'tab-1', 'stamped with this tab, whatever it was handed');
  outbox.retainTeamEdit('owner', 'show', { token: 't', base: doc, local: doc, teamId: 'team', updatedBy: null, cueDrafts: [{ cueId: 'c', before: 'a', after: 'b' }] });
  assert.equal(outbox.pendingTeamEdits('owner').show.tab, 'tab-1');
  assert.equal(outbox.outboxTab(), 'tab-1');
});

test('after a reload, an edit the old page owed is restored once the old page lets go of its lock (#3092 /so)', async () => {
  const { h, otherTab, settle, waiting } = twoTabs();
  await settle();
  const base = h.local();
  // The reloaded page's first read comes while the old document still holds its lock; its closing
  // message went before this page was listening.
  const oldPage = otherTab('old-page');
  h.leaveInOutbox({ token: 'base', base, local: { ...base, name: 'Owed before the reload' }, teamId: 'team', updatedBy: 'owner', tab: 'old-page' });
  await h.controller.refreshTeams();
  await settle();
  assert.equal(h.controller.getTeamState().saving.show, undefined, 'while the old page looks open, its edit is its own');
  oldPage.close();
  await settle();
  assert.equal(h.controller.getTeamState().saving.show, 'pending', 'once it is gone, the edit is restored here, without waiting for a poll');
  assert.equal(h.local().name, 'Owed before the reload');
  assert.ok(waiting().some(t => t.ms <= 600), 'and its save is set to go');
});

test('a tab that takes over a closed tab\'s edit names it its own at once, so a third tab leaves it (#3092 /so)', async () => {
  const { h, channels, otherTab, settle } = twoTabs();
  await settle();
  const base = h.local();
  const window = otherTab('window');
  h.leaveInOutbox({ token: 'base', base, local: { ...base, name: 'Left behind' }, teamId: 'team', updatedBy: 'owner', tab: 'window' });
  channels[0].onmessage({ data: { left: 'owner', tab: 'window' } });
  window.close();
  await settle();
  assert.equal(h.controller.getTeamState().saving.show, 'pending');
  assert.equal(h.outboxEntry().tab, 'this-tab', 'before its save goes, the outbox names this tab, which a third tab sees open');
  assert.equal(h.outboxEntry().local.name, 'Left behind');
});

// #3198: two tabs of one account editing one production shared one outbox slot, so the second
// tab's edit replaced the first's, and the first's was lost if it closed before its save landed.
// Each tab now keeps its own entry; an outbox an older build wrote is read and moved without loss.
/** `stale`: each tab reads its own copy, which hears nothing of another tab's writes. `landLater`
 *  (#3228): as IndexedDB does, a write lands after the tab goes on, in the order written, and says
 *  so on the receipt `lastDurableWrite` hands back. */
function outboxTabs(store = new Map(), { stale = false, landLater = false } = {}) {
  /** Writes not yet landed, oldest first; `landLater: 'manual'` lands them only on `landAll()`. */
  const queued = [];
  const landAll = () => { while (queued.length) queued.shift()(); };
  const compiled = ts.transpileModule(readFileSync(new URL('../src/model/teamOutbox.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const tab = (name) => {
    const outbox = {};
    const copy = new Map(store);
    let last;
    // As the browser store does: a rebase is applied to what the database holds when it lands.
    const land = (key, value, rebase) => {
      const stored = rebase ? rebase(store.get(key) ?? null).value : value;
      store.set(key, stored);
      copy.set(key, stored);
    };
    const durable = landLater ? {
      getItem: key => copy.get(key) ?? null,
      setItem: (key, value, rebase) => {
        copy.set(key, value);
        last = { settled: new Promise(done => {
          queued.push(() => { land(key, value, rebase); done(null); });
          if (landLater !== 'manual') setImmediate(() => queued.shift()?.());
        }) };
      },
    } : stale ? {
      getItem: key => copy.get(key) ?? null,
      setItem: land,
    } : { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
    vm.runInNewContext(compiled, { exports: outbox, crypto: { randomUUID: () => name }, require: () => ({ libraryInUse: () => 'owner', lastDurableWrite: () => last, durable }) });
    return outbox;
  };
  return { store, tab, landAll };
}
const outboxDoc = (name) => ({ id: 'show', teamId: 'team', name, graphics: [] });
const outboxEdit = (name, extra = {}) => ({ token: 't', base: outboxDoc('Base'), local: outboxDoc(name), teamId: 'team', updatedBy: null, ...extra });

test('two tabs editing one production each keep their own pending edit, and each confirms only its own (#3198)', () => {
  const { tab } = outboxTabs();
  const page = tab('page'), workspace = tab('workspace');
  page.retainTeamEdit('owner', 'show', outboxEdit('From the page'));
  workspace.retainTeamEdit('owner', 'show', outboxEdit('From the workspace'));
  assert.equal(page.pendingTeamEdits('owner').show.local.name, 'From the page', 'the second tab did not replace the first');
  assert.equal(workspace.pendingTeamEdits('owner').show.local.name, 'From the workspace');
  workspace.acknowledgeTeamEdit('owner', 'show', outboxDoc('From the page'));
  assert.equal(page.pendingTeamEdits('owner').show.local.name, 'From the page', "a tab cannot confirm another tab's edit");
  workspace.acknowledgeTeamEdit('owner', 'show', outboxDoc('From the workspace'));
  assert.equal(workspace.pendingTeamEdits('owner').show.local.name, 'From the page', 'its own gone, the other tab\'s is what remains');
  // The page closed: a tab opened next takes its edit over, and it is no longer the page's.
  const next = tab('next');
  assert.equal(next.pendingTeamEdits('owner', new Set(['workspace'])).show.tab, 'page');
  next.retainTeamEdit('owner', 'show', next.pendingTeamEdits('owner').show);
  assert.equal(workspace.pendingTeamEdits('owner').show.tab, 'next', 'moved, not copied');
  next.acknowledgeTeamEdit('owner', 'show', outboxDoc('From the page'));
  assert.deepEqual(Object.keys(workspace.pendingTeamEdits('owner')), [], 'confirmed once, nothing left to send again');
});

test('a read prefers an edit a closed tab left over one an open tab is still sending (#3198)', () => {
  const { tab } = outboxTabs();
  tab('open').retainTeamEdit('owner', 'show', outboxEdit('Still sending'));
  tab('closed').retainTeamEdit('owner', 'show', outboxEdit('Left behind'));
  const reader = tab('reader');
  assert.equal(reader.pendingTeamEdits('owner', new Set(['open'])).show.local.name, 'Left behind');
  assert.equal(reader.pendingTeamEdits('owner', new Set(['open', 'closed'])).show.tab, 'closed', 'with every writer open, the newest is the one watched');
});

test('an outbox an older build wrote as one slot per production is read and moved without loss (#3198)', () => {
  for (const tabName of ['old-tab', undefined]) {
    const { store, tab } = outboxTabs();
    const legacy = outboxEdit('Written by an older build', tabName ? { tab: tabName } : {});
    store.set('spx-gfx-team-outbox', JSON.stringify({ v: 1, owner: 'owner', edits: { show: legacy } }));
    const reader = tab('reader');
    const found = reader.pendingTeamEdits('owner').show;
    assert.equal(found.local.name, 'Written by an older build');
    assert.equal(found.tab, tabName ?? '', 'an edit that named no tab is restorable: it names no open tab');
    // This tab's own edit of the same production does not touch the older build's slot.
    const own = tab('own');
    own.retainTeamEdit('owner', 'show', outboxEdit('Own edit'));
    assert.equal(JSON.parse(store.get('spx-gfx-team-outbox')).edits.show.local.name, 'Written by an older build',
      'the slot an older build still reads stays where it reads it');
    own.acknowledgeTeamEdit('owner', 'show', outboxDoc('Own edit'));
    // Taking it over moves it.
    reader.retainTeamEdit('owner', 'show', reader.pendingTeamEdits('owner').show);
    const stored = JSON.parse(store.get('spx-gfx-team-outbox'));
    assert.deepEqual(Object.keys(stored.edits), [], `moved out of the old slot (${tabName ?? 'no tab'})`);
    assert.equal(stored.tabs.show.reader.local.name, 'Written by an older build', 'into this tab\'s entry, intact');
    assert.equal(stored.v, 1, 'still readable by an older build');
  }
});

test('deleting a production forgets every tab\'s edit of it (#3198)', () => {
  const { store, tab } = outboxTabs();
  tab('a').retainTeamEdit('owner', 'show', outboxEdit('A'));
  tab('b').retainTeamEdit('owner', 'show', outboxEdit('B'));
  const raw = JSON.parse(store.get('spx-gfx-team-outbox'));
  store.set('spx-gfx-team-outbox', JSON.stringify({ ...raw, edits: { show: outboxEdit('Old slot') } }));
  tab('a').forgetTeamEdit('owner', 'show');
  assert.deepEqual(Object.keys(tab('c').pendingTeamEdits('owner')), []);
});

test('a tab whose copy of the outbox is behind another tab\'s write neither drops nor brings back that tab\'s entry (#3198)', () => {
  const { store, tab } = outboxTabs(new Map(), { stale: true });
  const page = tab('page'), workspace = tab('workspace');
  page.retainTeamEdit('owner', 'show', outboxEdit('From the page'));
  workspace.retainTeamEdit('owner', 'show', outboxEdit('From the workspace'));
  const names = () => Object.values(JSON.parse(store.get('spx-gfx-team-outbox')).tabs.show ?? {}).map(edit => edit.local.name).sort();
  assert.deepEqual(names(), ['From the page', 'From the workspace'], "the workspace's write kept the page's entry it had not read");
  page.acknowledgeTeamEdit('owner', 'show', outboxDoc('From the page'));
  workspace.retainTeamEdit('owner', 'show', outboxEdit('From the workspace, again'));
  assert.deepEqual(names(), ['From the workspace, again'], "and did not bring back the page's confirmed entry");
});

test('edits closed tabs left of one production go newest first, the older builds\' slot last, so the newest stands (#3198)', () => {
  const { store, tab } = outboxTabs();
  store.set('spx-gfx-team-outbox', JSON.stringify({ v: 1, owner: 'owner', edits: { show: outboxEdit('Oldest, older build') } }));
  const first = tab('first'), second = tab('second');
  first.retainTeamEdit('owner', 'show', outboxEdit('First'));
  second.retainTeamEdit('owner', 'show', outboxEdit('Second'));
  first.retainTeamEdit('owner', 'show', outboxEdit('First, typed again'));
  const reader = tab('reader');
  const order = [];
  for (let i = 0; i < 3; i++) {
    const next = reader.pendingTeamEdits('owner').show;
    order.push(next.local.name);
    reader.retainTeamEdit('owner', 'show', next);
    reader.acknowledgeTeamEdit('owner', 'show', next.local);
  }
  assert.deepEqual(order, ['First, typed again', 'Second', 'Oldest, older build']);
});

test('of two tabs taking over one closed tab\'s edit at once, only the first keeps it (#3198)', () => {
  const { store, tab } = outboxTabs(new Map(), { stale: true });
  tab('closed').retainTeamEdit('owner', 'show', outboxEdit('Left behind'));
  const x = tab('x'), y = tab('y');
  const left = y.pendingTeamEdits('owner').show;
  x.retainTeamEdit('owner', 'show', x.pendingTeamEdits('owner').show);
  y.retainTeamEdit('owner', 'show', left);
  assert.deepEqual(Object.keys(JSON.parse(store.get('spx-gfx-team-outbox')).tabs.show), ['x'], 'one copy, so no later tab sends it again');
});

test('the team save checks compare a view of the record and give the verdict the copied comparison gave (#3293)', () => {
  // Every check in the module compares `rundownView(record)`; the cases below are what each one sees.
  const checks = source.match(/sameRundown\([^;]*?\)\)?(?=[ |;)])/g) ?? [];
  assert.equal(checks.length, 7, 'the seven checks in commitTeamRundownEdit and restoreTeamRundown');
  for (const call of checks) assert.match(call, /^sameRundown\(rundownView\(/, call);
  assert.doesNotMatch(source, /rundownSlice\(/, 'no check copies the production');

  const picture = `data:image/png;base64,${'A'.repeat(4096)}`;
  const base = {
    id: 'show', teamId: 'team', version: 2, name: 'Final', data: { score: 7 }, publication: { live: true },
    cues: [
      { id: 'a', sourceId: 'g', label: 'A', note: 'n', values: { name: 'one', score: '2' }, folderId: 'f', steps: [1, 2] },
      { id: 'b', sourceId: 'i', label: 'B', values: {}, hidden: false, count: 0 },
    ],
    folders: [{ id: 'f', name: 'Guests', mode: 'manual', collapsed: true }],
    graphics: [{ id: 'g', name: 'G', template: { html: '<p>', fields: [{ field: 'name', ftype: 'textfield', value: '' }] }, assets: [{ name: 'p.png', data: picture }], adjust: { x: 0.5, y: null } }],
    playoutItems: [{ id: 'i', kind: 'clip', path: 'AMB', loop: true }],
  };
  // The comparison the checks made before #3293, written out: a view that misses a field it read turns this red.
  const copied = show => structuredClone({
    cues: show.cues ?? [],
    folders: (show.folders ?? []).map(folder => { const kept = { ...folder }; delete kept.collapsed; return kept; }),
    graphics: show.graphics,
    playoutItems: show.playoutItems ?? [],
  });
  const slices = [copied(base), history.rundownView(base), copied({ ...base, folders: [{ id: 'f', name: 'Guests', mode: 'manual' }] })];
  const verdicts = [];
  const check = (label, change) => {
    const record = structuredClone(base);
    change(record);
    for (const [i, expected] of slices.entries()) {
      const was = history.sameRundown(copied(record), expected);
      assert.equal(history.sameRundown(history.rundownView(record), expected), was, `${label}, slice ${i}`);
      verdicts.push(was);
    }
  };
  // Every leaf of the record, changed and removed.
  const leaves = (value, path = []) => value && typeof value === 'object'
    ? Object.entries(value).flatMap(([k, v]) => leaves(v, [...path, Array.isArray(value) ? Number(k) : k]))
    : [path];
  const at = (root, path) => path.slice(0, -1).reduce((v, k) => v[k], root);
  for (const path of leaves(base)) {
    check(`${path.join('.')} changed`, s => { const o = at(s, path), k = path.at(-1); o[k] = typeof o[k] === 'string' ? `${o[k]}x` : typeof o[k] === 'number' ? o[k] + 1 : typeof o[k] === 'boolean' ? !o[k] : 'set'; });
    check(`${path.join('.')} removed`, s => { const o = at(s, path), k = path.at(-1); Array.isArray(o) ? o.splice(k, 1) : delete o[k]; });
  }
  for (const key of ['cues', 'folders', 'playoutItems', 'graphics']) {
    check(`${key} missing`, s => { delete s[key]; });
    check(`${key} empty`, s => { s[key] = []; });
  }
  check('a folder no longer collapsed', s => { delete s.folders[0].collapsed; });
  check('keys in another order', s => { s.cues[0] = Object.fromEntries(Object.entries(s.cues[0]).reverse()); });
  check('an undefined member added', s => { s.cues[0].extra = undefined; });
  check('undefined in an array', s => { s.cues[0].steps[0] = undefined; });
  check('a hole in an array', s => { s.cues[0].steps = Object.assign([], { 1: 2 }); });
  check('NaN and Infinity in values', s => { s.graphics[0].adjust.y = NaN; s.graphics[0].adjust.x = Infinity; });
  check('nothing changed', () => {});
  assert.ok(verdicts.includes(true) && verdicts.includes(false), 'the cases hold both verdicts');
});

// #3228: two open tabs that both read while a closed tab's edit was being taken over both restored
// it. The outbox kept one copy, but the tab whose takeover the store refused still marked the edit
// dirty and sent it. A tab now restores another tab's edit only once its takeover has landed.
function tabsSharingOutbox(names, { landLater = true } = {}) {
  const { store, tab, landAll } = outboxTabs(new Map(), { landLater });
  const base = { id: 'show', teamId: 'team', version: 2, name: 'First edit', graphics: [] };
  store.set('spx-gfx-team-outbox', JSON.stringify({ v: 1, owner: 'owner', edits: {}, tabs: { show: {
    closed: { token: 'base', base, local: { ...base, name: 'Left behind' }, teamId: 'team', updatedBy: 'owner', tab: 'closed' },
  } } }));
  const tabs = names.map(name => {
    const timers = [];
    const globals = {
      setTimeout: (run, ms) => timers.push({ run, ms, live: true }),
      clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
      setInterval: () => 0, clearInterval: () => {},
      BroadcastChannel: class { postMessage() {} close() {} },
      AbortController,
      window: { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true },
      document: { visibilityState: 'hidden', addEventListener: () => {}, removeEventListener: () => {} },
    };
    const teams = { listMyTeams: async () => ({ teams: [], error: null }), listMyTeamMembers: async () => ({ members: [], error: null }) };
    const heads = [{ id: 'show', team_id: 'team', updated_at: 'base', updated_by: 'owner' }];
    const from = () => ({ select: () => ({ order: async () => ({ data: heads, error: null }) }) });
    const h = harness(false, [], undefined, undefined, undefined, undefined, {}, { start: true, globals, teams, from, outboxModule: tab(name) });
    h.disk.resolve(null);
    return { h, timers, name };
  });
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
  /** Every save each tab has waiting goes now. */
  const sendAll = async () => {
    for (const { timers } of tabs) for (const timer of timers.filter(t => t.live && t.ms > 0)) { timer.live = false; timer.run(); }
    await settle();
  };
  return { store, tabs, settle, sendAll, landAll };
}

test('of two tabs that read while one closed tab\'s edit is taken over, only one restores and sends it (#3228)', async () => {
  const { store, tabs, settle, sendAll } = tabsSharingOutbox(['page', 'workspace']);
  await settle();
  const owed = tabs.filter(({ h }) => h.controller.teamEditOwed('show'));
  assert.equal(owed.length, 1, 'one tab marks the edit dirty');
  assert.equal(owed[0].h.local().name, 'Left behind');
  await sendAll();
  const sent = tabs.flatMap(({ h }) => h.requests).filter(args => args.p_doc?.name === 'Left behind');
  assert.equal(sent.length, 1, 'and only that tab sends it');
  assert.deepEqual(Object.keys(JSON.parse(store.get('spx-gfx-team-outbox')).tabs.show), [owed[0].name], 'the outbox names the tab that sends it');
});

test('a single open tab still restores and sends the edit a closed tab left (#3228)', async () => {
  const { tabs, settle, sendAll } = tabsSharingOutbox(['page']);
  await settle();
  const [{ h }] = tabs;
  assert.equal(h.controller.teamEditOwed('show'), true);
  assert.equal(h.local().name, 'Left behind');
  await sendAll();
  assert.equal(h.requests.filter(args => args.p_doc?.name === 'Left behind').length, 1);
});

test('a tab edited while its takeover lands keeps its edit, and the one taken over waits for a later read (#3228)', async () => {
  const { store, tabs, settle, landAll } = tabsSharingOutbox(['page'], { landLater: 'manual' });
  await settle();
  const [{ h }] = tabs;
  h.edit('Typed here');
  landAll();
  await settle();
  landAll();
  assert.equal(h.local().name, 'Typed here', 'the edit made here is not replaced');
  const kept = JSON.parse(store.get('spx-gfx-team-outbox')).tabs.show;
  assert.equal(kept.page.local.name, 'Typed here');
  assert.equal(kept.closed.local.name, 'Left behind', 'given back under the tab that left it, intact');
});

test('an edit taken over from the older builds\' slot is given back to that slot (#3228)', async () => {
  const { store, tab } = outboxTabs();
  store.set('spx-gfx-team-outbox', JSON.stringify({ v: 1, owner: 'owner', edits: { show: outboxEdit('Written by an older build') } }));
  const reader = tab('reader');
  const giveBack = await reader.takeOverTeamEdit('owner', 'show', reader.pendingTeamEdits('owner').show);
  assert.deepEqual(Object.keys(JSON.parse(store.get('spx-gfx-team-outbox')).edits), [], 'taken');
  giveBack();
  const stored = JSON.parse(store.get('spx-gfx-team-outbox'));
  assert.equal(stored.edits.show.local.name, 'Written by an older build', 'where an older build still open reads it');
  assert.equal(stored.tabs.show, undefined, 'and this tab keeps no copy');
});

test('a takeover leaves a newer revision an older build wrote into its slot meanwhile, and does not hold it (#3321)', async () => {
  for (const tabName of ['old-tab', undefined]) {
    const { store, tab, landAll } = outboxTabs(new Map(), { landLater: 'manual' });
    const named = tabName ? { tab: tabName } : {};
    store.set('spx-gfx-team-outbox', JSON.stringify({ v: 1, owner: 'owner', edits: { show: outboxEdit('Older revision', named) } }));
    const reader = tab('reader');
    const held = reader.takeOverTeamEdit('owner', 'show', reader.pendingTeamEdits('owner').show);
    // The older build writes its next revision into the slot before the takeover lands, on the
    // same token as it does until a save confirms one.
    store.set('spx-gfx-team-outbox', JSON.stringify({ v: 1, owner: 'owner', edits: { show: outboxEdit('Newer revision', named) } }));
    landAll();
    assert.equal(await held, null, `not held, so not restored here (${tabName ?? 'no tab'})`);
    const stored = JSON.parse(store.get('spx-gfx-team-outbox'));
    assert.equal(stored.edits.show.local.name, 'Newer revision', 'the newer revision stays in the slot');
    assert.equal(stored.tabs?.show, undefined, 'and no older copy is kept to be sent over it');
  }
  // Same words, newer cue drafts: still a newer record, still left where it is.
  const { store, tab, landAll } = outboxTabs(new Map(), { landLater: 'manual' });
  store.set('spx-gfx-team-outbox', JSON.stringify({ v: 1, owner: 'owner', edits: { show: outboxEdit('Same words') } }));
  const reader = tab('reader');
  const held = reader.takeOverTeamEdit('owner', 'show', reader.pendingTeamEdits('owner').show);
  const drafts = [{ cueId: 'cue', before: 'a', after: 'b' }];
  store.set('spx-gfx-team-outbox', JSON.stringify({ v: 1, owner: 'owner', edits: { show: outboxEdit('Same words', { cueDrafts: drafts }) } }));
  landAll();
  assert.equal(await held, null);
  assert.deepEqual(JSON.parse(store.get('spx-gfx-team-outbox')).edits.show.cueDrafts, drafts);
});

test('a takeover of an unchanged slot still moves the edit out of it (#3321)', async () => {
  const { store, tab, landAll } = outboxTabs(new Map(), { landLater: 'manual' });
  store.set('spx-gfx-team-outbox', JSON.stringify({ v: 1, owner: 'owner', edits: { show: outboxEdit('Written by an older build', { tab: 'old-tab' }) } }));
  const reader = tab('reader');
  const held = reader.takeOverTeamEdit('owner', 'show', reader.pendingTeamEdits('owner').show);
  landAll();
  assert.equal(typeof await held, 'function', 'held by this tab');
  const stored = JSON.parse(store.get('spx-gfx-team-outbox'));
  assert.equal(stored.edits.show, undefined, 'removed from the slot');
  assert.equal(stored.tabs.show.reader.local.name, 'Written by an older build');
});

test('a takeover whose write fails leaves the edit where it was, for a later read (#3228)', async () => {
  const { store, tab } = outboxTabs();
  tab('closed').retainTeamEdit('owner', 'show', outboxEdit('Left behind'));
  const compiled = ts.transpileModule(readFileSync(new URL('../src/model/teamOutbox.ts', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const reader = {};
  const durable = { getItem: key => store.get(key) ?? null, setItem: () => {} };
  vm.runInNewContext(compiled, { exports: reader, crypto: { randomUUID: () => 'reader' }, require: () => ({
    libraryInUse: () => 'owner', lastDurableWrite: () => ({ settled: Promise.resolve('Browser storage is full.') }), durable,
  }) });
  assert.equal(await reader.takeOverTeamEdit('owner', 'show', reader.pendingTeamEdits('owner').show), null, 'not this tab\'s to send');
});

// #4087: a save teammates overtook four times running waited 2 s, then 4, 10 and 20, the wait meant
// for a server in trouble, so a cue reached the record over a minute late while two people typed.
test('a save teammates keep overtaking goes again soon, eases off to a low ceiling, and holds no other save back (#4087)', async () => {
  const timers = [];
  const globals = { setTimeout: (run, ms) => timers.push({ run, ms, live: true }), clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; } };
  const h = harness(false, [], undefined, undefined, undefined, undefined, {}, { globals });
  const stored = storedOf(h.local());
  h.edit('Typed here');
  h.disk.resolve(null);
  for (let round = 0; round < 5; round++) {
    for (let i = 0; i < 4; i++) h.answers.push(refusal(`t${round}${i}`), changes(`t${round}${i}`, everyMember(stored)));
    await h.controller.pushForTest('show');
    assert.equal(h.controller.getTeamState().saving.show, round < 3 ? 'pending' : 'failed', 'it reads as saving until it goes on');
    assert.match(h.controller.getTeamState().notes.show, /Teammates keep saving/, 'and says why');
    const waiting = timers.filter(t => t.live);
    assert.equal(waiting.length, 1);
    const [least, most] = [[400, 750], [850, 1_500], [1_750, 3_000], [2_950, 5_000], [2_950, 5_000]][round];
    assert.ok(waiting[0].ms >= least && waiting[0].ms <= most, `round ${round} waits ${waiting[0].ms} ms`);
    assert.equal(h.controller.pacingForTest().savesResumeAt, 0, 'the tab\'s other productions save as usual');
  }
  // A server in trouble still makes the wait grow, and being overtaken in between forgets none of it.
  for (let i = 0; i < 3; i++) {
    h.answers.push({ data: null, error: { message: 'timeout' } });
    await h.controller.pushForTest('show');
    if (i < 2) {
      for (let k = 0; k < 4; k++) h.answers.push(refusal(`s${i}${k}`), changes(`s${i}${k}`, everyMember(stored)));
      await h.controller.pushForTest('show');
    }
  }
  assert.ok(timers.filter(t => t.live)[0].ms >= 5_900, 'the third failure waits about 8 s');
});

test('a refused save in parts reads the stored map beside the changes, not after them (#4087)', async () => {
  let mapReads = 0;
  const map = { f: 1, rev: 9, m: {} };
  const from = () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => {
    mapReads += 1;
    return { data: { rev: 9, doc_units: map, updated_at: h.names.length > 1 ? '2026-01-01T00:00:01.000Z' : '2026-01-01T00:00:00.000Z' }, error: null };
  } }) }) });
  const h = harness(false, [], undefined, undefined, undefined, undefined, {}, { inParts: true, from });
  h.controller.seedTokenForTest('show', '2026-01-01T00:00:00.000Z');
  const stored = storedOf(h.local());
  h.edit('Typed here');
  h.disk.resolve(null);
  // Notes how many maps had been asked for at the moment the changes are answered.
  let readsByThen = 0;
  const changed = { then(resolve) { readsByThen = mapReads; resolve(changes('2026-01-01T00:00:01.000Z', everyMember(stored))); } };
  h.answers.push(refusal('2026-01-01T00:00:01.000Z'), changed,
    { data: { saved: true, updated_at: '2026-01-01T00:00:02.000Z', rev: 10, units: true }, error: null });
  await h.controller.pushForTest('show');
  assert.equal(readsByThen, 2, 'the map is asked for before the changes are answered');
  assert.equal(h.controller.getTeamState().saving.show, undefined, 'saved');
  assert.deepEqual(h.names.slice(-2), ['team_production_changes', 'team_production_patch_v2'], 'the retry goes in parts');
  assert.equal(mapReads, 2, 'and the map is not read again for it');
});

test('a stored map of another version than the changes is not used: it is read again (#4087)', async () => {
  let mapReads = 0;
  const at = (second) => `2026-01-01T00:00:0${second}.000Z`;
  // The map read beside the changes is already a newer save's.
  const from = () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => {
    mapReads += 1;
    return { data: { rev: 9, doc_units: { f: 1, rev: 9, m: {} }, updated_at: at([0, 2][mapReads - 1] ?? 1) }, error: null };
  } }) }) });
  const h = harness(false, [], undefined, undefined, undefined, undefined, {}, { inParts: true, from });
  h.controller.seedTokenForTest('show', at(0));
  const stored = storedOf(h.local());
  h.edit('Typed here');
  h.disk.resolve(null);
  h.answers.push(refusal(at(1)), changes(at(1), everyMember(stored)), { data: { saved: true, updated_at: at(3), rev: 10, units: true }, error: null });
  await h.controller.pushForTest('show');
  assert.equal(mapReads, 3, 'read once more, for the version the retry starts from');
  assert.equal(h.requests.at(-1).p_expected, at(1));
  assert.equal(h.controller.getTeamState().saving.show, undefined, 'saved');
});

// #4097: a failure's line is written over the one saying a teammate's change stood, and was then
// taken away with the failure, so nobody read the first.
for (const cause of ['four refusals', 'an error']) {
  test(`the line that a teammate's change replaced yours is back once a save that failed by ${cause} lands (#4097)`, async () => {
    const h = harness(false);
    const theirs = { ...h.local(), name: 'Theirs' };
    const refused = (at) => ({ data: { saved: false, updated_at: at, updated_by: 'other', doc: theirs }, error: null });
    const accepted = { data: { saved: true, updated_at: 'landed', updated_by: 'owner' }, error: null };
    const note = () => h.controller.teamNoteText(h.controller.getTeamState().notes.show);
    const fail = async () => {
      h.answers.push(refused('t1'), ...(cause === 'an error' ? [{ data: null, error: { message: 'timeout' } }] : ['t2', 't3', 't4'].map(refused)));
      await h.controller.pushForTest('show');
      assert.match(note(), cause === 'an error' ? /timeout/ : /Teammates keep saving/, 'the failure is what shows while it lasts');
    };
    const land = async () => {
      h.answers.push(accepted);
      await h.controller.pushForTest('show');
    };
    h.edit('Mine');
    h.disk.resolve(null);
    await fail();
    // A second failure covers the first one's line, not the kept one.
    h.answers.push({ data: null, error: { message: 'offline' } });
    await h.controller.pushForTest('show');
    assert.match(note(), /offline/);
    await land();
    assert.match(note(), /^A teammate saved a newer version at .* Your change to .* was replaced by theirs\.$/);
    // Read once, it stays away: a later failure takes its own line with it.
    h.controller.dismissTeamNote('show');
    h.edit('Theirs, retitled');
    h.answers.push({ data: null, error: { message: 'offline' } });
    await h.controller.pushForTest('show');
    await land();
    assert.equal(note(), undefined);
    // OK on the failure's line does not count as reading the one under it.
    h.edit('Mine again');
    await fail();
    h.controller.dismissTeamNote('show');
    await land();
    assert.match(note(), /was replaced by theirs/);
  });
}

test('lines two merges wrote around failed saves are all read once a save lands (#4097)', async () => {
  const cue = (id, label) => ({ id, sourceId: 'g', label, values: {} });
  const h = harness(false, [], undefined, undefined, undefined, [cue('a', 'A'), cue('b', 'B')]);
  const refused = (at, name, labels) => ({ data: { saved: false, updated_at: at, updated_by: 'other', doc: { ...h.local(), name, cues: [cue('a', labels[0]), cue('b', labels[1])] } }, error: null });
  const offline = { data: null, error: { message: 'offline' } };
  const push = (...answers) => { h.answers.push(...answers); return h.controller.pushForTest('show'); };
  const note = () => h.controller.teamNoteText(h.controller.getTeamState().notes.show);
  const replaced = () => note().match(/was replaced by theirs/g)?.length ?? 0;
  h.edit('Mine');
  h.disk.resolve(null);
  await push(refused('t1', 'Theirs', ['A', 'B']), offline);
  h.typeCue('b', 'My B');
  await push(refused('t2', 'Theirs', ['A', 'Their B']), offline);
  assert.equal(note(), 'offline');
  h.typeCue('a', 'My A');
  await push(refused('t3', 'Theirs', ['Their A', 'Their B']), { data: { saved: true, updated_at: 'landed' }, error: null });
  assert.equal(replaced(), 3, note());
  h.controller.dismissTeamNote('show');
  assert.equal(note(), undefined);
});

// #4591: a save without an answer may have landed. A teammate who set the field back since looks as if
// they never touched it, so the merge puts the edit back over them. It still does, and now says so.
const ANNA = { updated_by: 'anna' };
const scored = (value, extra = {}) => ({ id: 'cue', sourceId: 'g', label: 'Result', values: { f0: value }, ...extra });
const lines = (h) => h.controller.teamNoteText(h.controller.getTeamState().notes.show);
const CHECK = 'was put on top of it. Check it, in case it had been changed back.';
const NO_ANSWER = { data: null, error: { message: 'TypeError: Failed to fetch', code: '' } };
const refusedBy = (updated_at, doc, by = ANNA) => ({ data: { saved: false, updated_at, ...by, doc }, error: null });
const SAVED = { data: { saved: true, updated_at: 'done', updated_by: 'owner' }, error: null };

/** One page with one cue; `lost` is what its first save came to, then `rest`, one push for each list. */
async function afterLostSave(lost, rest, { globals = {}, between = () => {} } = {}) {
  const h = harness(false, [], undefined, undefined, undefined, [scored('1')], {}, { globals });
  h.disk.resolve(null);
  const base = h.local();
  h.typeCue('cue', 'Result', { f0: '2' });
  h.answers.push(...[lost].flat());
  await h.controller.pushForTest('show');
  between(h, base);
  for (const answers of rest(base)) {
    h.answers.push(...answers);
    await h.controller.pushForTest('show');
  }
  return h;
}

test('a save without an answer, then a teammate who set the field back: the edit goes on top, and the notice says so (#4591)', async () => {
  const back = (base) => [[refusedBy('two', { ...base, name: 'Anna was here' }), SAVED]];
  for (const lost of [NO_ANSWER, { data: null, error: { message: '<html>502 Bad Gateway</html>' } }, { data: null, error: { message: 'no connection', code: 'PGRST001' } },
    { data: null, error: { message: 'terminating connection', code: '57P01' } }, { data: null, error: { message: 'upstream', code: 502 } }, { data: null, error: null }]) {
    const h = await afterLostSave(lost, back);
    assert.equal(h.requests.at(-1).p_doc.cues[0].values.f0, '2', 'the merge decides as before');
    assert.equal(h.requests.at(-1).p_doc.name, 'Anna was here');
    assert.match(lines(h), /^A teammate saved a newer version at .+\. Your change to “f0” in the cue “Result” was put on top of it\. Check it, in case it had been changed back\.$/);
  }
  // The connection drops after the save has left: by the time it fails the page reads as offline.
  let online = true;
  const navigator = { get onLine() { const was = online; online = false; return was; } };
  assert.ok(lines(await afterLostSave(NO_ANSWER, back, { globals: { navigator } }))?.includes(CHECK));
  // A retry that fails offline in between does not make it certain.
  const retried = await afterLostSave(NO_ANSWER, (base) => [[NO_ANSWER], ...back(base)], { globals: { navigator: { get onLine() { return (online = !online); } } } });
  assert.ok(lines(retried)?.includes(CHECK));
});

test('nothing is said where the edit went over no teammate, or its save is known not to have landed (#4591)', async () => {
  const back = (base) => [[refusedBy('two', { ...base, name: 'Anna was here' }), SAVED]];
  const quiet = async (why, ...args) => assert.equal(lines(await afterLostSave(...args)), undefined, why);
  await quiet('it landed and they changed something else', NO_ANSWER, (base) => [[refusedBy('two', { ...base, name: 'Anna was here', cues: [scored('2')] }), SAVED]]);
  await quiet('the newer version is this account\'s own lost save, typed on since', NO_ANSWER,
    (base) => [[refusedBy('two', { ...base, cues: [scored('2')] }, { updated_by: 'owner' }), SAVED]],
    { between: (h) => h.typeCue('cue', 'Result', { f0: '3' }) });
  await quiet('the database refused it', { data: null, error: { message: 'not a member', code: '42501' } }, back);
  await quiet('offline before it left', NO_ANSWER, back, { globals: { navigator: { onLine: false } } });
  const plain = harness(false, [], undefined, undefined, undefined, [scored('1')]);
  plain.disk.resolve(null);
  const base = plain.local();
  plain.typeCue('cue', 'Result', { f0: '2' });
  plain.answers.push(refusedBy('two', { ...base, name: 'Anna was here' }), SAVED);
  await plain.controller.pushForTest('show');
  assert.equal(lines(plain), undefined, 'an ordinary refusal');
});

test('after the merge, or a save that landed, a later refusal is an ordinary one, and the line waits to be read (#4591)', async () => {
  const h = await afterLostSave(NO_ANSWER, (base) => [[refusedBy('two', base), SAVED]]);
  h.typeCue('cue', 'Result', { f0: '4' });
  h.answers.push(refusedBy('three', { ...h.requests.at(-1).p_doc, cues: [scored('5')] }), SAVED);
  await h.controller.pushForTest('show');
  const said = lines(h);
  assert.equal(said.split(CHECK).length, 2, 'said once');
  assert.ok(said.endsWith('“f0” in the cue “Result” was replaced by theirs.'), said);
  h.controller.dismissTeamNote('show');
  h.typeCue('cue', 'Result', { f0: '6' });
  h.answers.push(NO_ANSWER);
  await h.controller.pushForTest('show');
  h.answers.push(SAVED);
  await h.controller.pushForTest('show');
  h.edit('Renamed');
  h.answers.push(refusedBy('four', { ...h.local(), name: 'First edit' }), SAVED);
  await h.controller.pushForTest('show');
  assert.equal(lines(h), undefined);
});

test('no answer on the retry after a refusal: a change back since is named too (#4591)', async () => {
  const h = harness(false, [], undefined, undefined, undefined, [scored('1')]);
  h.disk.resolve(null);
  const base = h.local();
  h.typeCue('cue', 'Result', { f0: '2' });
  h.answers.push(refusedBy('two', { ...base, name: 'Anna was here' }), NO_ANSWER);
  await h.controller.pushForTest('show');
  h.answers.push(refusedBy('three', { ...base, name: 'Anna was here' }), SAVED);
  await h.controller.pushForTest('show');
  assert.ok(lines(h)?.includes(CHECK));
});

test('an edit restored from the outbox says what it was put over, met at once or as a refusal, with what it lost (#4591)', async () => {
  for (const [atOnce, by, theirs, expected] of [
    [false, 'anna', {}, 'Its change to “f0” in the cue “Result” ' + CHECK],
    [true, 'anna', {}, 'Its change to “f0” in the cue “Result” ' + CHECK],
    [false, 'anna', { name: 'Hers' }, 'Its change to the name was replaced by the newer one. Its change to “f0” in the cue “Result” ' + CHECK],
    [false, 'owner', {}, null],
  ]) {
    const { h, heads, settle, waiting } = twoTabs();
    await settle();
    const base = { ...h.local(), cues: [scored('1')] };
    const newer = { ...base, ...theirs };
    if (atOnce) h.controller.seedHeadForTest(newer, '2026-12-08T10:00:01.000Z', by);
    else h.controller.seedBaseForTest(base);
    heads[0].updated_at = atOnce ? '2026-12-08T10:00:01.000Z' : 'base';
    const local = { ...base, ...(theirs.name ? { name: 'Mine' } : {}), cues: [scored('2')] };
    h.leaveInOutbox({ token: atOnce ? '2026-12-08T10:00:00.000Z' : 'base', base, local, teamId: 'team', updatedBy: 'owner', tab: 'gone' });
    if (!atOnce) h.answers.push(refusedBy('two', newer, { updated_by: by }));
    h.answers.push(SAVED);
    await h.controller.refreshTeams();
    await settle();
    for (const timer of waiting().filter(t => t.ms > 0)) { timer.live = false; timer.run(); }
    await settle();
    const said = lines(h);
    if (expected === null) assert.equal(said, undefined, 'its own save: nothing to say');
    else {
      assert.ok(said?.startsWith('An edit whose save was not confirmed met a newer version saved at '), said);
      assert.ok(said.endsWith(expected), said);
    }
    assert.equal(h.requests.filter(r => r.p_doc).at(-1).p_doc.cues[0].values.f0, '2');
  }
});

test('a line not read yet outlives a failed save and the conflicts after it, and is said once (#4591)', async () => {
  const h = await afterLostSave(NO_ANSWER, (base) => [
    [refusedBy('two', base), NO_ANSWER],
    // Refused in the same minute with the same change back, beside a plain loss.
    [refusedBy('two', base), { data: null, error: { message: 'busy', code: '57014' } }],
  ]);
  h.edit('Mine');
  h.answers.push(refusedBy('three', { ...h.requests.at(-1).p_doc, name: 'Hers' }), SAVED);
  await h.controller.pushForTest('show');
  assert.equal(lines(h).split(CHECK).length, 2, lines(h));
  assert.match(lines(h), /the name was replaced by theirs/);
  h.edit('Mine again');
  h.answers.push(refusedBy('four', { ...h.requests.at(-1).p_doc, name: 'Hers again' }), SAVED);
  await h.controller.pushForTest('show');
  assert.equal(lines(h).split(CHECK).length, 2, 'still there after a later conflict');
});

test('two refusals in one push keep both lines, and an edit made while the save was out is named too (#4591)', async () => {
  const h = await afterLostSave(NO_ANSWER, (base) => [
    [refusedBy('two', base), refusedBy('three', { ...base, cues: [scored('9')] }), SAVED],
  ], { between: (page) => page.typeCue('cue', 'Final result', { f0: '2' }) });
  assert.match(lines(h), /change to the name and “f0” in the cue “Final result” was put on top of it.* was replaced by theirs\.$/);
  let page;
  const during = await afterLostSave(NO_ANSWER, (base) => [
    [{ then(resolve) { page.edit('Renamed meanwhile'); resolve(refusedBy('two', base)); } }, SAVED],
  ], { between: (h) => { page = h; } });
  assert.ok(lines(during).includes('change to “f0” in the cue “Result” and the name was put on top'), lines(during));
});

test('a refusal whose follow-up read fails did not land, and signing out or deleting forgets the doubt (#4591)', async () => {
  const h = await afterLostSave([{ data: { saved: false, updated_at: 'two', ...ANNA }, error: null }, NO_ANSWER],
    (base) => [[refusedBy('two', { ...base, name: 'Anna was here' }), SAVED]]);
  assert.equal(h.names[1], 'team_production_changes', 'the read after the refusal');
  assert.equal(lines(h), undefined);
  for (const forget of [(page) => page.controller.stopTeamSync(), (page, base) => page.controller.forgetForTest(base.id)]) {
    const again = await afterLostSave(NO_ANSWER, (base) => [[refusedBy('two', base), SAVED]], {
      between: (page, base) => { forget(page, base); page.controller.seedForTest(base, false); page.typeCue('cue', 'Result', { f0: '2' }); },
    });
    assert.equal(lines(again), undefined);
  }
});

test('a save in parts that gets no answer is as uncertain as a whole one (#4591)', async () => {
  const at = (second) => `2026-01-01T00:00:0${second}.000Z`;
  let read = 0;
  const from = () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { rev: 9, doc_units: { f: 1, rev: 9, m: {} }, updated_at: at(read) }, error: null }) }) }) });
  const h = harness(false, [], undefined, undefined, undefined, [scored('1')], {}, { inParts: true, from });
  h.controller.seedTokenForTest('show', at(0));
  const base = h.local();
  h.disk.resolve(null);
  h.typeCue('cue', 'Result', { f0: '2' });
  h.answers.push(NO_ANSWER);
  await h.controller.pushForTest('show');
  assert.deepEqual(h.names, ['team_production_patch_v2']);
  read = 1;
  h.answers.push(refusedBy(at(1), base), { data: { saved: true, updated_at: at(2), rev: 10, units: true }, error: null });
  await h.controller.pushForTest('show');
  assert.ok(lines(h)?.includes(CHECK), lines(h));
});

// #4674: the lost save had landed, and the next one is refused by this account's own version. That version
// is what an edit made since started from, so setting a field back is a change like any other.
const SECOND = (n) => `2026-12-28T10:00:0${n}.000Z`;
const MINE = { updated_by: 'owner' };

/** One page whose save of "2" (and of `more`) got no answer though it landed. */
async function afterLandedSave(more = []) {
  const h = harness(false, [], undefined, undefined, undefined, [scored('1')], { updatedAt: SECOND(0) });
  h.disk.resolve(null);
  h.change(SECOND(1), { cues: [scored('2')], name: 'Final' });
  h.answers.push(NO_ANSWER);
  await h.controller.pushForTest('show');
  const landed = h.requests.at(-1).p_doc;
  for (const [n, value] of more) {
    h.change(SECOND(n), { cues: [scored(value)] });
    h.answers.push(NO_ANSWER);
    await h.controller.pushForTest('show');
  }
  return { h, landed };
}

test('your own change back stays after a save that landed without an answer (#4674)', async () => {
  // Set back at once, or after another try that was not answered either.
  for (const more of [[], [[2, '3']]]) {
    const { h, landed } = await afterLandedSave(more);
    h.change(SECOND(4), { cues: [scored('1')] });
    h.answers.push(refusedBy('two', landed, MINE), SAVED);
    await h.controller.pushForTest('show');
    const sent = h.requests.at(-1);
    assert.equal(sent.p_expected, 'two');
    assert.equal(sent.p_doc.cues[0].values.f0, '1');
    assert.equal(sent.p_doc.name, 'Final', 'what was not set back stays');
    assert.equal(h.local().cues[0].values.f0, '1');
    assert.equal(lines(h), undefined);
    assert.equal(h.retained(), null);
  }
});

test('another version of this account is not taken for the lost save (#4674)', async () => {
  // Another tab, or another computer of the same person, saved: its change stands over a field not changed here.
  const { h, landed } = await afterLandedSave();
  h.change(SECOND(4), { cues: [scored('1')] });
  h.answers.push(refusedBy('two', { ...landed, updatedAt: SECOND(3), cues: [scored('7')] }, MINE), SAVED);
  await h.controller.pushForTest('show');
  assert.equal(h.requests.at(-1).p_doc.cues[0].values.f0, '7');
});

test('a save known to be refused is no starting point for the next one (#4674)', async () => {
  const h = harness(false, [], undefined, undefined, undefined, [scored('1')], { updatedAt: SECOND(0) });
  h.disk.resolve(null);
  h.change(SECOND(1), { cues: [scored('2')] });
  h.answers.push({ data: null, error: { message: 'busy', code: '57014' } });
  await h.controller.pushForTest('show');
  h.change(SECOND(2), { cues: [scored('1')] });
  assert.deepEqual([...h.outboxEntry().sent], []);
});

test('a change back typed before or after a reload stays too (#4674)', async () => {
  for (const before of [true, false]) {
    const { h: old, landed } = await afterLandedSave();
    // The outbox as the page that went away left it: with the change back, or with the lost save's edit.
    if (before) old.change(SECOND(4), { cues: [scored('1')] });
    const left = { ...old.outboxEntry(), tab: 'gone' };
    const { h, heads, settle, waiting } = twoTabs();
    await settle();
    h.controller.seedBaseForTest(left.base);
    heads[0].updated_at = 'base';
    h.leaveInOutbox(left);
    await h.controller.refreshTeams();
    await settle();
    if (!before) h.change(SECOND(4), { cues: [scored('1')] });
    h.answers.push(refusedBy('two', landed, MINE), SAVED);
    for (const timer of waiting().filter(t => t.ms > 0)) { timer.live = false; timer.run(); }
    await settle();
    const sent = h.requests.filter(r => r.p_doc).at(-1);
    assert.equal(sent.p_expected, 'two');
    assert.equal(sent.p_doc.cues[0].values.f0, '1', before ? 'typed before the reload' : 'typed after it');
    assert.equal(lines(h), undefined);
  }
});
