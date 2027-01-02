// guards: src/control/readiness.ts, src/control/payloadVersion.ts
//
// READY (Phase 6 Step 3, docs/work-specs/playout-ready/spec.md). The output's own answer, the
// operator's reading of every output (both surfaces take their words from `describeReadiness`),
// the expected outputs, and the version stamp publishing writes. All pure, run here in Node.

import test from 'node:test';
import assert from 'node:assert/strict';

const {
  outputReadiness,
  readOutputReady,
  describeReadiness,
  readReadyStamp,
  stampWithScenes,
  rememberOutputs,
  forgetOutput,
  outputStateWords,
  NOT_ANSWERING_MS,
  RESTART_OVERLAP_MS,
  MAX_ISSUES,
} = await import('../src/control/readiness.ts');
const { loadReadyMemory, saveReadyMemory } = await import('../src/model/readyMemory.ts');
const { stampPayload, changedGraphics, readPayloadVersion, versionLabel } = await import('../src/control/payloadVersion.ts');
const sceneDigests = await import('../src/model/obsScenes.ts');

const ok = { done: true, error: null, silent: false, fontsFailed: [], fontsLoading: [], imagesBroken: [] };
const V12 = { n: 12, h: 'aaaa' };
const V13 = { n: 13, h: 'bbbb' };
const NOW = 1_800_000_000_000;

/** An output entry as readLiveEntry hands it on. */
function output(over = {}) {
  return {
    kind: 'output',
    id: 'out1',
    engine: 'CasparCG · Chromium 71',
    build: 'abc1234',
    proto: 2,
    surface: 'output',
    log: true,
    cmd: null,
    at: NOW,
    ready: { n: 4, of: 4, v: V12, is: [] },
    ...over,
  };
}
const FALLBACK = { tone: 'ok', label: '● 1 output · CasparCG · Chromium 71', short: '● 1 output', why: 'fallback', outputs: 1, source: 'presence', show: true };
const read = (over = {}) =>
  describeReadiness({ presence: 'joined', peers: [output()], expected: [], published: V12, fallback: FALLBACK, now: NOW, ...over });

test('an output counts its graphics as they finish, and names what fails', () => {
  const graphics = ['Strap', 'Glass Quiz', 'Bug', 'Clock'];
  const checks = new Map([
    ['Strap', ok],
    ['Glass Quiz', { ...ok, error: 'SyntaxError: Unexpected token ?' }],
  ]);
  const preparing = outputReadiness({ graphics, checks, version: V12 });
  assert.equal(preparing.n, 2);
  assert.equal(preparing.of, 4);
  assert.equal(outputStateWords(preparing), 'Preparing 2 of 4 (v12)');

  checks.set('Bug', { ...ok, fontsFailed: ['Manrope'], imagesBroken: ['logo.png'] });
  checks.set('Clock', { ...ok, silent: true, fontsLoading: ['Manrope'] });
  const done = outputReadiness({ graphics, checks, version: V12, catchingUp: true });
  assert.equal(done.n, 4);
  assert.deepEqual(
    done.is.map((i) => `${i.k}:${i.g ?? ''}:${i.d ?? ''}`),
    ['script:Glass Quiz:SyntaxError: Unexpected token ?', 'silent:Clock:', 'font:Bug:Manrope', 'image:Bug:logo.png', 'sync::'],
    'script errors first, a typeface named once, then images, then sync',
  );
  assert.equal(outputStateWords(done), 'Not ready: Glass Quiz (script error), Clock (did not answer) (v12)');
});

test('a font the stage released a graphic without counts only while it is still missing', () => {
  const held = new Map([
    ['Strap', { fonts: ['Oswald'], late: false }],
    ['Bug', { fonts: ['Inter'], late: true }],
  ]);
  const r = outputReadiness({ graphics: ['Strap', 'Bug'], checks: new Map([['Strap', ok], ['Bug', ok]]), held, version: null });
  assert.deepEqual(r.is, [{ k: 'font', g: 'Strap', d: 'Oswald' }]);
  assert.equal(outputStateWords(r), 'Using a fallback font for Oswald');
});

test('an entry carries at most a handful of issues, and a garbled one is read defensively', () => {
  const checks = new Map(Array.from({ length: 9 }, (_, i) => [`g${i}`, { ...ok, error: 'boom' }]));
  const r = outputReadiness({ graphics: [...checks.keys()], checks, version: null });
  assert.equal(r.is.length, MAX_ISSUES);
  assert.equal(readOutputReady(null), undefined);
  assert.equal(readOutputReady({ n: 'x', of: 2 }), undefined);
  const odd = readOutputReady({ n: 9, of: 2, v: { n: 'v', h: 1 }, is: [{ k: 'nope' }, { k: 'font', d: 'Manrope' }], chg: { s: 'weird' } });
  assert.deepEqual(odd, { n: 2, of: 2, v: null, is: [{ k: 'font', d: 'Manrope' }] });
});

test('the operator reads the plan’s words for every state', () => {
  assert.equal(read({ peers: [output({ ready: { n: 18, of: 24, v: V12, is: [] } })] }).summary.label, '○ Preparing 18 of 24');
  const ready = read();
  assert.equal(ready.summary.label, '● Ready for playout · 1 of 1 output');
  assert.equal(ready.summary.short, '● Ready 1/1');
  assert.equal(ready.summary.tone, 'ok');
  assert.equal(ready.outputs[0].state, 'Ready for playout');

  const broken = read({ peers: [output({ ready: { n: 4, of: 4, v: V12, is: [{ k: 'script', g: 'Glass Quiz', d: 'boom' }] } })] });
  assert.equal(broken.summary.label, '▲ Not ready: Glass Quiz (script error)');
  assert.equal(broken.summary.tone, 'warn');
  // The production page's status reads these, never the label's words.
  assert.equal(broken.outputs[0].broken, 'Not ready: Glass Quiz', 'marked for the production page, which reads it red');
  assert.deepEqual(broken.summary.broken, { line: 'Not ready: Glass Quiz (script error)', short: 'Not ready: Glass Quiz' });
  assert.equal(broken.summary.lead, 'Not ready: Glass Quiz (script error)');
  assert.equal(ready.outputs[0].broken, undefined);
  assert.equal(ready.summary.broken, null);
  assert.equal(ready.summary.lead, 'Ready for playout · 1 of 1 output');
  const loading = read({ peers: [output({ ready: { n: 18, of: 24, v: V12, is: [] } })] });
  assert.deepEqual([loading.summary.lead, loading.summary.preparing], ['Preparing 18 of 24', true]);
  assert.equal(ready.summary.preparing, false);
  assert.match(broken.outputs[0].detail[0], /Glass Quiz threw an error while loading: boom/);

  const font = read({ peers: [output({ ready: { n: 4, of: 4, v: V12, is: [{ k: 'font', g: 'Strap', d: 'Manrope' }] } })] });
  assert.equal(font.summary.label, '▲ Using a fallback font for Manrope');
  // A font host out of reach is said once, with every typeface it costs.
  const fonts = read({
    peers: [output({ log: false, ready: { n: 4, of: 4, v: V12, is: [{ k: 'font', g: 'A', d: 'Space Grotesk' }, { k: 'font', g: 'A', d: 'JetBrains Mono' }, { k: 'font', g: 'B', d: 'Inter' }] } })],
  });
  assert.equal(fonts.outputs[0].state, 'Commands may arrive up to 30 s late');
  // What to do about the headline first, then what else is wrong.
  assert.match(fonts.outputs[0].detail[0], /not on the live channel/);
  assert.equal(fonts.outputs[0].detail[1], 'Also: Using a fallback font for Space Grotesk, JetBrains Mono and Inter.');

  const late = read({ peers: [output({ log: false })] });
  assert.equal(late.summary.label, '▲ Commands may arrive up to 30 s late');
});

test('behind means an older version, never merely a newer number for the same graphics', () => {
  assert.equal(read({ published: V13 }).summary.label, '▲ Behind: showing v12');
  // A cue-only publish moves n but not h: the output holds what airs.
  assert.equal(read({ published: { n: 13, h: 'aaaa' } }).summary.label, '● Ready for playout · 1 of 1 output');
  // A page that opened before a publish learns it from an output that booted after it.
  const learned = read({ published: { n: 11, h: 'zzzz' } });
  assert.equal(learned.summary.label, '● Ready for playout · 1 of 1 output');
  // An output that booted a payload from before stamps, with a stamped one published, is behind.
  assert.equal(read({ peers: [output({ ready: { n: 4, of: 4, v: null, is: [] } })] }).summary.label, '▲ Behind: showing an older version');
  // With nothing published that carries a stamp, nothing is ever behind.
  assert.equal(read({ published: null, peers: [output({ ready: { n: 4, of: 4, v: null, is: [] } })] }).summary.label, '● Ready for playout · 1 of 1 output');
});

test('an output that should be there and is not is red once it has been gone long enough', () => {
  const expected = [
    { id: 'gone', name: 'CasparCG 1-20', seen: NOW - 5_000 },
    { id: 'out1', name: 'CasparCG · Chromium 71', seen: NOW },
  ];
  const leaving = read({ expected });
  assert.equal(leaving.summary.tone, 'idle');
  assert.equal(leaving.outputs[0].state, 'not answering (5 s)');
  assert.equal(leaving.summary.label, '○ CasparCG 1-20 not answering (5 s)');
  const dead = read({ expected: [{ ...expected[0], seen: NOW - 40_000 }, expected[1]] });
  assert.equal(dead.summary.tone, 'bad');
  assert.equal(dead.summary.label, '✕ CasparCG 1-20 not answering (40 s) · 1 of 2 outputs ready');
  assert.equal(dead.summary.short, '✕ 1/2 ready');
  assert.equal(dead.outputs[0].gone, true);
  assert.equal(dead.summary.lost, 'CasparCG 1-20', 'the status names the lost output');
  assert.equal(leaving.summary.lost, undefined, 'a moment away is not lost yet');
  assert.ok(NOT_ANSWERING_MS <= 40_000);
  // With every output gone, the line still speaks (it used to fall back to "no output connected").
  const allGone = read({ peers: [], expected: [{ ...expected[0], seen: NOW - 3 * 60_000 }] });
  assert.equal(allGone.summary.label, '✕ CasparCG 1-20 not answering (3 min) · 0 of 1 output ready');
});

test('two outputs of one name are told apart, and the order is the order they were first seen', () => {
  const view = read({
    peers: [output({ id: 'b', engine: 'OBS · Chromium 127' }), output({ id: 'a', engine: 'OBS · Chromium 127' })],
    expected: [
      { id: 'a', name: 'OBS · Chromium 127', seen: NOW },
      { id: 'b', name: 'OBS · Chromium 127', seen: NOW },
    ],
  });
  assert.deepEqual(view.outputs.map((l) => `${l.id}:${l.name}`), ['a:OBS · Chromium 127', 'b:OBS · Chromium 127 #2']);
  assert.equal(view.summary.label, '● Ready for playout · 2 of 2 outputs');
});

test('the stamp crowns an all-ready summary only while it is of the published version', () => {
  const stamp = { at: new Date(2026, 9, 1, 14, 2).getTime(), v: V12, outputs: 1, ready: 1, warnings: 0, problems: 0 };
  assert.equal(read({ stamp }).summary.label, '● Ready for Live · 1 of 1 output · checked 14:02');
  assert.equal(read({ stamp: { ...stamp, warnings: 1 } }).summary.label, '● Ready for playout · 1 of 1 output');
  assert.equal(read({ stamp: { ...stamp, v: { n: 11, h: 'old' } } }).summary.label, '● Ready for playout · 1 of 1 output');
});

test('#3541: a scene link that missed a scene-only publish reads behind where its scope differs', () => {
  const { sceneScopeDigest } = sceneDigests;
  // v13 moved the Bug into the Desk scene: the same graphics (same h), another membership.
  const V13same = { n: 13, h: 'aaaa' };
  const scenes = { v: V13same, list: [{ id: 'desk', name: 'Desk', graphics: ['Strap', 'Bug'] }] };
  const missed = output({ scene: { id: 'desk', known: true, k: sceneScopeDigest(['Strap']) } });
  assert.equal(read({ published: V13same, scenes, peers: [missed] }).summary.label, '▲ Behind: showing v12');
  // The same membership, in any order: nothing it plays differs.
  const same = output({ scene: { id: 'desk', known: true, k: sceneScopeDigest(['Bug', 'Strap']) } });
  assert.equal(read({ published: V13same, scenes, peers: [same] }).summary.label, '● Ready for playout · 1 of 1 output');
  // A link of a build before the scope report cannot say, and some of those never move their number
  // on a publish of the same graphics: no evidence.
  assert.equal(read({ published: V13same, scenes, peers: [output({ scene: { id: 'desk', known: true } })] }).summary.label, '● Ready for playout · 1 of 1 output');
  // A scene the publish added: the link held nothing, and it now has graphics.
  const added = output({ scene: { id: 'desk', known: false, k: sceneScopeDigest([]) } });
  assert.equal(read({ published: V13same, scenes, peers: [added] }).summary.label, '▲ Behind: showing v12');
  // A full-program output whose graphics did not change stays current.
  assert.equal(read({ published: V13same, scenes }).summary.label, '● Ready for playout · 1 of 1 output');
  // On the published number it is current, whatever it reports; published scenes not known yet: no evidence.
  assert.equal(read({ published: V12, scenes, peers: [missed] }).summary.label, '● Ready for playout · 1 of 1 output');
  assert.equal(read({ published: V13same, scenes: null, peers: [missed] }).summary.label, '● Ready for playout · 1 of 1 output');
  // Scenes of another version than the one judged (another page published since): no evidence.
  assert.equal(read({ published: { n: 14, h: 'aaaa' }, scenes, peers: [missed] }).summary.label, '● Ready for playout · 1 of 1 output');
  // A change it still reports from the publish before, of the same graphics, does not hide it.
  const stale = output({ scene: missed.scene, ready: { n: 4, of: 4, v: V12, is: [], chg: { s: 'preparing', v: V12, of: 1, n: 0 } } });
  assert.equal(read({ published: V13same, scenes, peers: [stale] }).summary.label, '▲ Behind: showing v12');
  // An earlier Ready for Live check does not stand over it.
  const stamp = { at: new Date(2026, 9, 1, 14, 2).getTime(), v: V12, outputs: 1, ready: 1, warnings: 0, problems: 0 };
  assert.equal(read({ published: V13same, scenes, peers: [missed], stamp }).summary.label, '▲ Behind: showing v12');
  // A stamp from before it says nothing of scenes, and stands as before.
  assert.equal(read({ published: V13same, scenes, peers: [same], stamp }).summary.label, '● Ready for Live · 1 of 1 output · checked 14:02');
  // A check of v12 with its scenes stands over a publish that kept them (a cue-only one), not over
  // one that moved a graphic between scenes, even once every link has taken it.
  const before = { v: V12, list: [{ id: 'desk', name: 'Desk', graphics: ['Strap'] }] };
  const checked = stampWithScenes(stamp, before);
  assert.equal(typeof checked.s, 'string');
  assert.equal(stampWithScenes(stamp, scenes), stamp, 'scenes of another version say nothing of this check');
  const took = output({ ready: { n: 4, of: 4, v: V13same, is: [] }, scene: { id: 'desk', known: true, k: sceneScopeDigest(['Strap', 'Bug']) } });
  assert.equal(read({ published: V13same, scenes, peers: [took], stamp: checked }).summary.label, '● Ready for playout · 1 of 1 output');
  const kept = { v: V13same, list: before.list };
  const onKept = output({ ready: { n: 4, of: 4, v: V13same, is: [] }, scene: { id: 'desk', known: true, k: sceneScopeDigest(['Strap']) } });
  assert.equal(read({ published: V13same, scenes: kept, peers: [onKept], stamp: checked }).summary.label, '● Ready for Live · 1 of 1 output · checked 14:02');
  // It survives the trip through Presence and this browser's memory.
  assert.equal(readReadyStamp(checked).s, checked.s);
  const stored = new Map();
  const previous = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k) };
  try {
    saveReadyMemory('stamp-scenes', { outputs: [], stamp: checked });
    assert.equal(loadReadyMemory('stamp-scenes').stamp.s, checked.s);
  } finally {
    globalThis.localStorage = previous;
  }
});

test('#3541: the scope digest is the set of graphic names, in any order', () => {
  const { sceneScopeDigest } = sceneDigests;
  assert.equal(sceneScopeDigest(['A', 'B']), sceneScopeDigest(['B', 'A', 'A']));
  assert.notEqual(sceneScopeDigest(['A', 'B']), sceneScopeDigest(['A']));
  assert.notEqual(sceneScopeDigest(['A B']), sceneScopeDigest(['A', 'B']));
});

test('while this page waits for the outputs, the publish reads done and each output is getting the change (#5183)', () => {
  const updating = read({ published: V13, updating: true });
  assert.equal(updating.outputs[0].state, 'Getting the change');
  assert.equal(updating.summary.leadShort, 'Published, updating outputs');
  assert.equal(updating.summary.tone, 'warn', 'never green before the output says it holds the version');
  assert.match(updating.outputs[0].detail[0], /still shows v12/);
  const chg = (c) => [output({ ready: { n: 4, of: 4, v: V12, is: [], chg: { v: V13, of: 1, n: 0, ...c } } })];
  assert.equal(read({ published: V13, updating: true, peers: chg({ s: 'preparing' }) }).outputs[0].state, 'Getting the change');
  assert.equal(read({ published: V13, updating: true, peers: chg({ s: 'preparing', b: ['Scorebug'] }) }).outputs[0].state, 'Updating outputs: Scorebug loading');
  // What the output has said for good keeps its own words.
  assert.equal(read({ published: V13, updating: true, peers: chg({ s: 'waiting', n: 1, air: 2 }) }).outputs[0].state, 'Behind: showing v12');
  assert.match(read({ published: V13, updating: true, peers: chg({ s: 'failed', is: [{ k: 'script', g: 'Glass Quiz' }] }) }).outputs[0].state, /^Change failed/);
  // One that holds it is ready, though the run still waits for another.
  assert.equal(read({ published: V12, updating: true }).outputs[0].state, 'Ready for playout');
});

test('a newer version being prepared reads as the plan words it', () => {
  const chg = (c) => [output({ ready: { n: 4, of: 4, v: V12, is: [], chg: { v: V13, of: 1, n: 0, ...c } } })];
  // Behind, but on its way: amber "Updating outputs" while the change loads (live-publishing O2).
  const preparing = read({ published: V13, peers: chg({ s: 'preparing' }) });
  assert.equal(preparing.summary.label, '▲ Updating outputs');
  assert.equal(preparing.summary.tone, 'warn');
  assert.equal(preparing.summary.leadShort, 'Updating outputs');
  // …naming what is still being built, which plays its previous design if taken (D1, G2 section 5).
  const building = read({ published: V13, peers: chg({ s: 'preparing', b: ['Scorebug'] }) });
  assert.equal(building.summary.label, '▲ Updating outputs: Scorebug loading');
  assert.match(building.outputs[0].detail[0], /Scorebug plays its previous design if taken before it loads/);
  assert.deepEqual(readOutputReady({ n: 1, of: 1, v: V12, is: [], chg: { s: 'preparing', v: V13, of: 2, n: 0, b: ['A', 3, 'B'] } }).chg.b, ['A', 'B']);
  // Preparing a version that is no longer the published one is just behind.
  assert.equal(read({ published: { n: 14, h: 'cccc' }, peers: chg({ s: 'preparing' }) }).summary.label, '▲ Behind: showing v12');
  // A change that failed names its graphic, from any output: the graphic keeps the frame it has.
  const failed = read({ published: V13, peers: chg({ s: 'failed', is: [{ k: 'script', g: 'Glass Quiz' }] }) });
  assert.equal(failed.summary.label, '▲ Change failed: Glass Quiz (script error)');
  assert.equal(failed.summary.lead, 'Change failed: Glass Quiz (script error)');
  // …and the status reads it red, as a graphic that cannot play (playout-workflow-simplification D5).
  assert.deepEqual(failed.summary.broken, { line: 'Change failed: Glass Quiz (script error)', short: 'Change failed: Glass Quiz' });
  assert.match(failed.outputs[0].detail.join(' '), /Glass Quiz: v13 script error. It keeps playing its previous version here/);
  // An output that reloads whole (built before per-graphic replacement) waits for everything.
  const waiting = read({ published: V13, peers: chg({ s: 'waiting', n: 1, air: 2 }) });
  assert.equal(waiting.summary.label, '▲ Behind: showing v12');
  assert.equal(waiting.summary.leadShort, 'Waiting for clear');
  assert.match(waiting.outputs[0].detail[0], /2 graphics are on air here/);
  // Nothing on air, but its own URL did not answer, so it could not reload (issue #1051): READY says
  // that, never "0 graphics are on air here".
  const unreachable = read({ published: V13, peers: chg({ s: 'waiting', n: 1, air: 0, why: 'unreachable' }) });
  assert.equal(unreachable.summary.label, '▲ Behind: showing v12');
  assert.equal(unreachable.summary.leadShort, 'Page not reachable');
  assert.match(unreachable.outputs[0].detail[0], /v13 is prepared, but this output could not reach its own page/);
  assert.doesNotMatch(unreachable.outputs[0].detail.join(' '), /on air here/);
  // A wait reported for an older publish says nothing about the published version.
  for (const c of [{ air: 0, why: 'unreachable' }, { air: 2 }]) {
    const older = read({ published: { n: 14, h: 'cccc' }, peers: chg({ s: 'waiting', n: 1, ...c }) });
    // Behind the published version and not waiting for it: it is updating (live-publishing O2).
    assert.equal(older.summary.leadShort, 'Updating outputs');
    assert.match(older.outputs[0].detail[0], /^v14 is published\. A deferred preparation retries automatically/);
  }
  // The cause survives the wire; anything else in its place is dropped.
  assert.equal(readOutputReady({ n: 1, of: 1, v: V12, is: [], chg: { s: 'waiting', v: V13, of: 1, n: 1, air: 0, why: 'unreachable' } }).chg.why, 'unreachable');
  assert.equal(readOutputReady({ n: 1, of: 1, v: V12, is: [], chg: { s: 'waiting', v: V13, of: 1, n: 1, air: 0, why: 'x' } }).chg.why, undefined);
});

test('per-graphic replacement: a change waiting for clear names its graphic, and only while it waits', () => {
  const chg = (c) => [output({ ready: { n: 4, of: 4, v: V12, is: [], chg: { v: V13, of: 2, n: 2, ...c } } })];
  // O3 (live-publishing G2 section 5): prepared and on air, it takes its new design at its next
  // Take, and the light stays green saying so.
  const one = read({ published: V13, peers: chg({ s: 'waiting', air: 1, w: ['Scorebug'] }) });
  assert.equal(one.summary.label, '● Scorebug: new design at next Take');
  assert.equal(one.summary.tone, 'ok');
  assert.equal(one.outputs[0].state, 'Scorebug: new design at next Take');
  assert.match(one.outputs[0].detail[0], /Scorebug takes v13 at its next Take/);
  assert.equal(one.summary.broken, null);
  const three = read({ published: V13, peers: chg({ s: 'waiting', air: 3, w: ['Scorebug', 'Clock', 'Bug'] }) });
  assert.equal(three.outputs[0].state, 'Scorebug +2: new design at next Take');
  assert.equal(read({ published: V13, peers: chg({ s: 'waiting', air: 2, w: ['Scorebug', 'Clock'] }) }).outputs[0].state, 'Scorebug and Clock: new design at next Take');
  // A failure and a wait at once: the failure leads, the wait follows it.
  const both = read({ published: V13, peers: chg({ s: 'failed', is: [{ k: 'silent', g: 'Quiz' }], w: ['Scorebug'] }) });
  assert.equal(both.outputs[0].state, 'Change failed: Quiz (did not answer)');
  assert.match(both.outputs[0].detail.join(' '), /Also: Scorebug: new design at next Take/);
  // The wait is for the published version only: a publish since makes it plain behind.
  assert.equal(read({ published: { n: 14, h: 'cccc' }, peers: chg({ s: 'waiting', air: 1, w: ['Scorebug'] }) }).summary.label, '▲ Behind: showing v12');
  // Every graphic holds the published version: nothing waits and the line says nothing of it.
  assert.equal(read({ published: V13, peers: [output({ ready: { n: 4, of: 4, v: V13, is: [] } })] }).summary.label, '● Ready for playout · 1 of 1 output');
  // `w` survives the wire, capped and trimmed, and an older entry without it reads as before.
  const wire = readOutputReady({ n: 1, of: 1, v: V12, is: [], chg: { s: 'waiting', v: V13, of: 1, n: 1, air: 1, w: ['Scorebug', 7, 'x'.repeat(100)] } });
  assert.deepEqual(wire.chg.w, ['Scorebug', 'x'.repeat(80)]);
  assert.equal(readOutputReady({ n: 1, of: 1, v: V12, is: [], chg: { s: 'waiting', v: V13, of: 1, n: 1, air: 1 } }).chg.w, undefined);
});

test('without Presence, or with only outputs from before READY, Step 1’s line stands', () => {
  assert.equal(read({ presence: 'down' }).summary.label, FALLBACK.label);
  assert.equal(read({ presence: 'joined', peers: [] }).summary.label, FALLBACK.label);
  const old = read({ peers: [output({ ready: undefined })] });
  assert.equal(old.summary.label, FALLBACK.label);
  assert.equal(old.outputs[0].state, 'Connected, but loaded before READY existed');
});

test('a scene link left over after OBS scenes were switched off is listed and hides nothing (#5465)', () => {
  const link = (id, over = {}) => output({ id, engine: 'OBS · Chromium 150', scene: { id: 'desk', known: false }, ready: { n: 0, of: 0, v: V13, is: [{ k: 'scene', g: 'Scene link', d: 'desk' }] }, ...over });
  const main = output({ engine: 'OBS · Chromium 150', ready: { n: 4, of: 4, v: V13, is: [] } });
  const none = { v: V13, list: [] };
  const view = (over) => read({ published: V13, scenes: none, peers: [main, link('a'), link('b')], ...over });

  const off = view();
  assert.equal(off.summary.label, '● Ready for playout · 1 of 1 output');
  assert.equal(off.summary.broken, null);
  assert.deepEqual(off.outputs.map((l) => `${l.tone}:${l.state}`), ['ok:Ready for playout', ...Array(2).fill('idle:Old scene link. Remove this source in OBS.')]);
  // A real fault of the output in use stands out again.
  const fault = view({ peers: [{ ...main, ready: { ...main.ready, is: [{ k: 'script', g: 'Quiz' }] } }, link('a')] });
  assert.deepEqual(fault.summary.broken, { line: 'Not ready: Quiz (script error)', short: 'Not ready: Quiz' });
  // Alone it is all there is, and nothing plays the production.
  assert.deepEqual(view({ peers: [link('a')] }).summary.broken, { line: 'Old scene link. Remove this source in OBS.', short: 'Old scene link' });
  // With scenes on, a link that names none is a mistake. Scenes of another version, or none known, are no evidence.
  for (const scenes of [{ v: V13, list: [{ id: 'sofa', graphics: [] }] }, { v: V12, list: [] }, null]) {
    assert.match(view({ scenes }).summary.broken.line, /Not ready: Scene link \(no such OBS scene\)/);
  }
  // Made in the production and not published yet, it is no old link: the publish gives it its scene.
  for (const peers of [[link('a')], [main, link('a')]]) {
    assert.deepEqual(view({ peers, scenes: { ...none, draft: new Set(['desk']) } }).outputs.at(-1).state, 'Publish to load');
  }
  // Published since, and the link still holds the version before it: behind, with nothing left to publish.
  const late = link('a', { ready: { n: 0, of: 0, v: V12, is: [{ k: 'scene', g: 'Scene link', d: 'desk' }] } });
  assert.match(view({ peers: [late], scenes: { v: V13, list: [{ id: 'desk', graphics: ['Strap'] }], draft: new Set(['desk']) } }).outputs[0].state, /^(Behind|Updating)/);
  // The same page sent on to the whole production's link is the main output from then on, and missed when it goes.
  const moved = rememberOutputs([{ id: 'out1', name: 'OBS', seen: 1, scene: 'desk' }], [main], 2, new Set(['out1']), none);
  assert.deepEqual(rememberOutputs(moved, [], 3, new Set(['out1']), none).map((e) => e.id), ['out1']);

  // Closing one is no loss, whichever came first: the switch, or the source removed in OBS.
  const held = link('a', { scene: { id: 'desk', known: true }, ready: { n: 1, of: 1, v: V12, is: [] } });
  const on = { v: V12, list: [{ id: 'desk', graphics: ['Strap'] }] };
  const before = rememberOutputs([], [output(), held], 1, new Set(), on);
  assert.deepEqual(before.map((e) => e.id), ['out1', 'a']);
  const emptied = rememberOutputs(before, [main, link('a')], 2, new Set(['out1', 'a']), none);
  assert.deepEqual(emptied.map((e) => e.id), ['out1']);
  assert.deepEqual(rememberOutputs(emptied, [main], 3, new Set(['out1', 'a']), none).map((e) => e.id), ['out1']);
  const removed = rememberOutputs(before, [output()], 2, new Set(['out1', 'a']), on);
  assert.deepEqual(removed.map((e) => e.id), ['out1', 'a'], 'while its scene is published, a link that goes is missed');
  assert.deepEqual(rememberOutputs(removed, [main], 3, new Set(['out1']), none).map((e) => e.id), ['out1']);
  // The whole production's link that goes is always missed.
  assert.deepEqual(rememberOutputs(emptied, [], 3, new Set(['out1']), none).map((e) => e.id), ['out1']);
});

test('expected outputs: kept, refreshed, replaced by a new page of the same name, forgotten', () => {
  let exp = rememberOutputs([], [output({ id: 'a', name: 'CasparCG 1-20' }), output({ id: 'b', engine: 'OBS · Chromium 127' })], 1);
  assert.deepEqual(exp.map((e) => `${e.id}:${e.name}:${e.seen}`), ['a:CasparCG 1-20:1', 'b:OBS · Chromium 127:1']);
  // The CasparCG layer is played again: a new page, a new id, the same name. It takes a's place.
  exp = rememberOutputs(exp, [output({ id: 'c', name: 'CasparCG 1-20' }), output({ id: 'b', engine: 'OBS · Chromium 127' })], 2);
  assert.deepEqual(exp.map((e) => `${e.id}:${e.seen}`), ['c:2', 'b:2']);
  // An operator page on the topic is never an output.
  exp = rememberOutputs(exp, [output({ id: 'op', kind: 'operator' })], 3);
  assert.equal(exp.length, 2);
  assert.deepEqual(forgetOutput(exp, 'c').map((e) => e.id), ['b']);
});

test('a restarted output that joins before its old entry drops takes the old row; a real loss stays red (#2611)', () => {
  const caspar = (id) => output({ id, name: 'CasparCG 1-20' });
  const obs = output({ id: 'b', engine: 'OBS · Chromium 127' });
  const T = NOW - 10 * 60_000;
  const ids = (list) => list.map((e) => e.id);
  // The page opens on an empty view, then the first sync finds both: nothing was seen before them.
  let exp = rememberOutputs([], [], T - 1000, new Set());
  exp = rememberOutputs(exp, [caspar('a'), obs], T, new Set());
  assert.ok(exp.every((e) => !e.beside));
  // The machine restarts without closing its socket: the new id joins while 'a' still lingers.
  exp = rememberOutputs(exp, [caspar('a'), obs, caspar('c')], T + 30_000, new Set(['a', 'b']));
  assert.deepEqual(ids(exp), ['a', 'b', 'c'], 'both present: nothing to retire yet');
  assert.deepEqual(exp[2].beside, { at: T + 30_000, ids: ['a'] });
  // Realtime drops the dead entry a minute later: the new id takes the old row, in its place.
  exp = rememberOutputs(exp, [obs, caspar('c')], T + 90_000, new Set(['a', 'b', 'c']));
  assert.deepEqual(exp.map((e) => `${e.id}:${e.name}`), ['c:CasparCG 1-20', 'b:OBS · Chromium 127']);
  const after = read({ peers: [caspar('c'), obs], expected: exp });
  assert.ok(after.outputs.every((o) => !o.gone), 'no "not answering" row is left');
  assert.equal(after.summary.lost, undefined);

  // A reload keeps its id: the rows stay as they were.
  assert.deepEqual(rememberOutputs(exp, [obs, caspar('c')], T + 100_000, new Set(['b', 'c'])), exp.map((e) => ({ ...e, seen: T + 100_000 })));

  // Two outputs of one name, the second played well before the first really dies: it stays red.
  let two = rememberOutputs([], [caspar('x')], T, new Set());
  two = rememberOutputs(two, [caspar('x'), caspar('y')], T + 1000, new Set(['x']));
  two = rememberOutputs(two, [caspar('y')], T + 1000 + RESTART_OVERLAP_MS + 1, new Set(['x', 'y']));
  assert.deepEqual(ids(two), ['x', 'y']);
  const lost = read({ peers: [caspar('y')], expected: two.map((e) => (e.id === 'x' ? { ...e, seen: NOW - NOT_ANSWERING_MS - 1000 } : e)) });
  assert.equal(lost.summary.tone, 'bad');
  assert.equal(lost.summary.lost, 'CasparCG 1-20');

  // Both found together when the page opened: a real loss of one stays red.
  let opened = rememberOutputs([], [caspar('x'), caspar('y')], T, new Set());
  opened = rememberOutputs(opened, [caspar('y')], T + 5000, new Set(['x', 'y']));
  assert.deepEqual(ids(opened), ['x', 'y']);

  // One of two is played again after its old page left cleanly: it takes its own row, and is never
  // offered for the other. The other then really crashes: red.
  let again = rememberOutputs([], [caspar('x'), caspar('y')], T, new Set());
  again = rememberOutputs(again, [caspar('x')], T + 1000, new Set(['x', 'y']));
  again = rememberOutputs(again, [caspar('x'), caspar('y2')], T + 5000, new Set(['x']));
  assert.deepEqual(ids(again), ['x', 'y2']);
  again = rememberOutputs(again, [caspar('y2')], T + 20_000, new Set(['x', 'y2']));
  assert.deepEqual(ids(again), ['x', 'y2']);

  // A restart while an older row of that name has long been gone: the new id takes that row, still
  // noting the lingering twin, so the twin's row is retired when it drops.
  let stale = rememberOutputs([{ id: 'z', name: 'CasparCG 1-20', seen: T - 3_600_000 }], [], T - 1000, new Set());
  stale = rememberOutputs(stale, [caspar('a')], T, new Set());
  stale = rememberOutputs(stale, [caspar('a'), caspar('c')], T + 1000, new Set(['a']));
  stale = rememberOutputs(stale, [caspar('c')], T + 60_000, new Set(['a', 'c']));
  assert.deepEqual(ids(stale), ['c']);

  // The twin is found gone when the page opens again: when it went is unknown, so it stays red.
  let closed = rememberOutputs([], [caspar('a')], T, new Set());
  closed = rememberOutputs(closed, [caspar('a'), caspar('c')], T + 1000, new Set(['a']));
  closed = rememberOutputs(closed, [caspar('c')], T + 3 * 3_600_000, new Set());
  assert.deepEqual(ids(closed), ['a', 'c']);

  // Two dead pages of one name and one restart: it takes one place only.
  let pair = rememberOutputs([], [caspar('p'), caspar('q')], T, new Set());
  pair = rememberOutputs(pair, [caspar('p'), caspar('q'), caspar('r')], T + 1000, new Set(['p', 'q']));
  pair = rememberOutputs(pair, [caspar('r')], T + 2000, new Set(['p', 'q', 'r']));
  assert.deepEqual(ids(pair), ['r', 'q']);
});

test('what an output joined beside survives a reload of the production page', () => {
  const stored = new Map();
  const previous = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k) };
  try {
    const outputs = [{ id: 'a', name: 'A', seen: 5 }, { id: 'c', name: 'A', seen: 5, beside: { at: 3, ids: ['a'] } }];
    saveReadyMemory('show1', { outputs, stamp: null });
    assert.deepEqual(loadReadyMemory('show1').outputs, outputs);
  } finally {
    globalThis.localStorage = previous;
  }
});

test('the version stamp: a digest per graphic, one identity, a number that counts publishes', async () => {
  const graphic = (key, html) => ({ key, html, css: '', js: '', assets: [], resolution: { width: 1920, height: 1080 }, fps: 50, layer: 20 });
  const payload = { resolution: { width: 1920, height: 1080 }, graphics: [graphic('Strap', '<b>1</b>'), graphic('Bug', '<i/>')] };
  const first = await stampPayload(payload, null, new Date(0));
  assert.equal(first.n, 1);
  assert.equal(versionLabel(first), 'v1');
  assert.match(first.g.Strap, /^[0-9a-f]{16}$/);
  const again = await stampPayload(payload, first, new Date(0));
  assert.equal(again.n, 2);
  assert.equal(again.h, first.h, 'the same graphics are the same version');
  const edited = await stampPayload({ ...payload, graphics: [graphic('Strap', '<b>2</b>'), payload.graphics[1]] }, again);
  assert.notEqual(edited.h, again.h);
  assert.notEqual(edited.g.Strap, again.g.Strap);
  assert.equal(edited.g.Bug, again.g.Bug);
  assert.deepEqual(changedGraphics(again, edited, ['Strap', 'Bug', 'New']), ['Strap', 'New']);
  assert.deepEqual(changedGraphics(null, edited, ['Strap', 'Bug']), ['Strap', 'Bug'], 'nothing held: everything is new');
  assert.equal(readPayloadVersion({ n: 'x' }), null);
  assert.equal(readPayloadVersion(undefined), null);
  assert.deepEqual(readPayloadVersion({ n: 3, h: 'x', g: { a: 'y', b: 7 } }), { n: 3, at: '', h: 'x', g: { a: 'y' } });
});

test('a publish renders differently only where a graphic the stamp names has another digest now (studio-day-playout AC-5)', async () => {
  const { rendersDiffer } = await import('../src/control/payloadVersion.ts');
  assert.equal(rendersDiffer({ Strap: 'aaaa' }, { Strap: 'aaaa', Clock: 'cccc' }), false);
  assert.equal(rendersDiffer({ Strap: 'bbbb' }, { Strap: 'aaaa' }), true);
  // A graphic the published stamp does not name is the record's to report, not this.
  assert.equal(rendersDiffer({ Strap: 'aaaa', Added: 'dddd' }, { Strap: 'aaaa' }), false);
  // Graphics this page does not read from its own library are simply absent from `now`.
  assert.equal(rendersDiffer({}, { Theirs: 'eeee' }), false);
});

test('a publish never puts an older design over a newer one (publish-guard G3)', async () => {
  const { olderDesigns } = await import('../src/control/payloadVersion.ts');
  const graphic = (key, html) => ({ key, html, css: '', js: '', assets: [], resolution: { width: 1920, height: 1080 }, fps: 50, layer: 20 });
  const at = (minute) => new Date(Date.UTC(2026, 9, 9, 14, minute)).toISOString();
  const onAir = await stampPayload({ resolution: { width: 1920, height: 1080 }, graphics: [graphic('Strap', '<b>new</b>'), graphic('Bug', '<i/>')] }, null, new Date(0), { Strap: at(5), Bug: at(0) });
  assert.deepEqual(readPayloadVersion(JSON.parse(JSON.stringify(onAir))).t, { Strap: at(5), Bug: at(0) }, 'the edit times survive the wire');
  // A teammate's copy from before the edit, publishing a change elsewhere: refused, by name.
  const stale = await stampPayload({ resolution: { width: 1920, height: 1080 }, graphics: [graphic('Strap', '<b>old</b>'), graphic('Bug', '<i/>')] }, onAir, new Date(0), { Strap: at(1), Bug: at(0) });
  assert.deepEqual(olderDesigns(stale, onAir), ['Strap']);
  // The same design with another layer or sounds renders differently but is the same edit: allowed.
  const relayered = await stampPayload({ resolution: { width: 1920, height: 1080 }, graphics: [{ ...graphic('Strap', '<b>new</b>'), layer: 30 }] }, onAir, new Date(0), { Strap: at(5) });
  assert.deepEqual(olderDesigns(relayered, onAir), []);
  // A newer edit replaces it; so does anything over a payload published before edit times.
  const newer = await stampPayload({ resolution: { width: 1920, height: 1080 }, graphics: [graphic('Strap', '<b>newer</b>')] }, onAir, new Date(0), { Strap: at(9) });
  assert.deepEqual(olderDesigns(newer, onAir), []);
  const untimed = { ...onAir };
  delete untimed.t;
  assert.deepEqual(olderDesigns(stale, untimed), []);
  assert.deepEqual(olderDesigns(stale, null), []);
  // An older copy that renders exactly what is on air harms nothing.
  const same = await stampPayload({ resolution: { width: 1920, height: 1080 }, graphics: [graphic('Strap', '<b>new</b>')] }, onAir, new Date(0), { Strap: at(1) });
  assert.deepEqual(olderDesigns(same, onAir), []);
});
