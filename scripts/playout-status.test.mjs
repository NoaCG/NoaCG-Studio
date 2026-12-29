// guards: src/control/playoutStatus.ts, src/model/readyMemory.ts
//
// ONE STATUS BEFORE TAKE (docs/work-specs/playout-workflow-simplification AC-2). Every state the
// header control can show, its colour (grey quiet, green connected, amber attention, red lost or
// broken), the short text beside it, and that the check deciding it comes first in the panel.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { casparOutputTarget, describePlayoutStatus, relevantPlayout } = await import('../src/control/playoutStatus.ts');

test('CasparCG activity survives readiness-memory writes and only applies to its exact server and slot', async () => {
  const { loadReadyMemory, saveReadyMemory } = await import('../src/model/readyMemory.ts');
  const stored = new Map();
  const previous = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) };
  try {
    const settings = { host: ' 10.0.0.8 ', amcpPort: 5250, channel: 1, layer: 20 };
    const target = casparOutputTarget(settings);
    assert.notEqual(target, casparOutputTarget({ ...settings, layer: 30 }));
    assert.notEqual(target, casparOutputTarget({ ...settings, host: '10.0.0.9' }));
    saveReadyMemory('a', { outputs: [], stamp: null, casparOutput: target });
    saveReadyMemory('a', { ...loadReadyMemory('a'), outputs: [{ id: 'obs', name: 'OBS', seen: 1 }] });
    assert.equal(loadReadyMemory('a').casparOutput, target);
    assert.equal(loadReadyMemory('b').casparOutput, undefined);
    saveReadyMemory('a', { ...loadReadyMemory('a'), casparOutput: undefined });
    assert.equal(loadReadyMemory('a').casparOutput, undefined);
    // Where this browser loaded the output (#2245) is its own fact, kept beside the rest and per slot.
    // The outage note and who wrote it are kept too (#2249).
    saveReadyMemory('a', { ...loadReadyMemory('a'), casparLoaded: { target, at: 7.5, outageAt: 9, seen: true, tries: 1, reason: 'x', link: 'b1.2', triedAt: 12 } });
    assert.deepEqual(loadReadyMemory('a').casparLoaded, { target, at: 7.5, outageAt: 9, seen: true, tries: 1, reason: 'x', link: 'b1.2', triedAt: 12 });
    saveReadyMemory('a', { ...loadReadyMemory('a'), casparLoaded: { target, at: 7.5 } });
    saveReadyMemory('a', { ...loadReadyMemory('a'), outputs: [{ id: 'obs', name: 'OBS', seen: 2 }] });
    assert.deepEqual(loadReadyMemory('a').casparLoaded, { target, at: 7.5 });
    assert.equal(loadReadyMemory('a').casparOutput, undefined, 'loaded here is not seen here');
    assert.equal(loadReadyMemory('b').casparLoaded, undefined);
    saveReadyMemory('a', { ...loadReadyMemory('a'), casparLoaded: undefined });
    assert.equal(loadReadyMemory('a').casparLoaded, undefined);
    stored.set('noacg-ready-v1-a', JSON.stringify({ v: 2, casparOutput: target }));
    saveReadyMemory('a', { outputs: [], stamp: null });
    assert.equal(JSON.parse(stored.get('noacg-ready-v1-a')).v, 2, 'future memory remains read-only');
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});


const OK_BRIDGE = { state: 'ok', detail: '', version: '2.5.0 69e8ad5 Stable' };
const ours = { where: '1-20', channel: 1, holds: 'ours' };
// READY's summaries in the shape describeReadiness gives them (scripts/readiness.test.mjs pins
// `lead`, `preparing`, `broken` and `lost` there).
const readyOne = { tone: 'ok', label: '● Ready for playout · 1 of 1 output', lead: 'Ready for playout · 1 of 1 output', outputs: 1, ready: 1 };

function status(over = {}) {
  return describePlayoutStatus({ started: true, casparOn: false, bridge: null, ready: readyOne, ...over });
}
const caspar = (over = {}) => status({ casparOn: true, bridge: OK_BRIDGE, slot: ours, ...over });
const pair = (s) => [s.tone, s.text];

test('the Bridge and the output slot matter only with CasparCG switched on', () => {
  assert.deepEqual(relevantPlayout({ configured: true, casparOn: false }), { bridge: false, slot: false }, 'a paired Bridge is irrelevant to a browser-only production');
  assert.deepEqual(relevantPlayout({ configured: false, casparOn: true }), { bridge: true, slot: false }, 'CasparCG on needs the Bridge even before pairing');
  assert.deepEqual(relevantPlayout({ configured: true, casparOn: true }), { bridge: true, slot: true });
});

test('before the first publish: grey "Not published", green "CasparCG ready" when native cues can air', () => {
  assert.deepEqual(pair(status({ started: false, ready: null })), ['idle', 'Not published']);
  // A Bridge paired in this browser says nothing about a browser-only production.
  assert.deepEqual(pair(status({ started: false, bridge: { state: 'bridge', detail: '' }, ready: null })), ['idle', 'Not published']);
  assert.deepEqual(pair(caspar({ started: false, ready: null })), ['ok', 'CasparCG ready']);
  assert.deepEqual(pair(caspar({ started: false, bridge: { state: 'bridge', detail: 'Start NoaCG Bridge.' }, ready: null })), ['bad', 'Bridge not running']);
  assert.deepEqual(pair(caspar({ started: false, bridge: { state: 'config', detail: '' }, ready: null })), ['idle', 'Pair NoaCG Bridge']);
  // The slot is not read before a publish: there is no output URL to load yet.
  assert.equal(caspar({ started: false, slot: { ...ours, holds: 'other' }, ready: null }).checks.some((c) => c.key === 'slot'), false);
});

test('published: quiet until something reports, green "Ready" once a renderer does (live-publishing O2)', () => {
  assert.deepEqual(pair(status({ ready: null })), ['idle', 'Not connected'], 'a page opened before the studio is up is not an alarm');
  assert.deepEqual(pair(status()), ['ok', 'Ready']);
  assert.deepEqual(pair(status({ publishing: true, ready: null })), ['idle', 'Publishing…']);
  const preparing = status({ ready: { tone: 'idle', label: '○ Preparing 0 of 4', lead: 'Preparing 0 of 4', preparing: true, outputs: 1, ready: 0 } });
  assert.deepEqual(pair(preparing), ['idle', 'Preparing 0 of 4']);
});

test('CasparCG: on its slot and reporting is Ready; the Bridge alone never is', () => {
  assert.deepEqual(pair(caspar()), ['ok', 'Ready']);
  assert.deepEqual(pair(caspar({ ready: null })), ['idle', 'Loading…']);
  assert.deepEqual(pair(caspar({ slot: { ...ours, holds: 'empty' }, ready: null })), ['idle', 'Not loaded'], 'never loaded this session: Load is due, nothing is wrong');
  assert.deepEqual(pair(caspar({ slot: undefined, ready: null })), ['idle', 'Graphics not connected']);
  // OBS carries the graphics, the Bridge carries clips: an empty slot is not a fault.
  assert.deepEqual(pair(caspar({ slot: { ...ours, holds: 'empty' } })), ['ok', 'Ready']);
});

test('amber is attention: waiting for clear, slow commands, an old Bridge', () => {
  // The header shows READY's own short form of the line (readiness.ts `leadShort`); the panel the line.
  const behind = status({ ready: { tone: 'warn', label: '▲ Behind: showing v2', lead: 'Behind: showing v2', leadShort: 'Waiting for clear', outputs: 1, ready: 0 } });
  assert.deepEqual(pair(behind), ['warn', 'Waiting for clear']);
  assert.equal(behind.checks[0].label, 'Behind: showing v2', 'the panel keeps READY\'s own line');
  // Per-graphic replacement names what waits, also when the line leads with its output's name.
  const two = status({ ready: { tone: 'warn', label: '▲ CasparCG 1-20: Waiting for clear: Scorebug +1', lead: 'CasparCG 1-20: Waiting for clear: Scorebug +1', leadShort: 'Waiting for clear: Scorebug +1', outputs: 2, ready: 1 } });
  assert.deepEqual(pair(two), ['warn', 'Waiting for clear: Scorebug +1']);
  assert.equal(two.checks[0].label, 'CasparCG 1-20: Waiting for clear: Scorebug +1');
  // A line without a short form is its own short form: never parsed for words an output's or a
  // graphic's name could also contain ("An image did not load in Behind the Scenes").
  const image = status({ ready: { tone: 'warn', label: '▲ An image did not load in Behind the Scenes', lead: 'An image did not load in Behind the Scenes', outputs: 1, ready: 0 } });
  assert.deepEqual(pair(image), ['warn', 'An image did not load in Behind the Scenes']);
  const slow = status({ ready: { tone: 'warn', label: '▲ Commands may arrive up to 30 s late', lead: 'Commands may arrive up to 30 s late', leadShort: 'Commands slow', outputs: 1, ready: 0 } });
  assert.deepEqual(pair(slow), ['warn', 'Commands slow']);
  assert.deepEqual(pair(caspar({ bridge: { state: 'outdated', detail: '' } })), ['warn', 'Update NoaCG Bridge']);
});

test('an amber line from the outputs\' health has words, in the header and in the panel', async () => {
  const { describeOutputHealth } = await import('../src/control/livePath.ts');
  const { describeReadiness } = await import('../src/control/readiness.ts');
  const now = Date.parse('2026-12-27T15:00:00Z');
  const older = { id: 'a', kind: 'output', engine: 'OBS · Chromium 127', since: now - 60_000 };
  const cases = {
    // An output closed just before this page was opened: its last web heartbeat still counts as fresh.
    'closed before this page opened': { peers: [], seenAt: new Date(now - 40_000).toISOString() },
    'an older output off the log': { peers: [{ ...older, log: false }], seenAt: null },
    'an older output off the fast road': { peers: [{ ...older, log: true, cmd: false }], seenAt: null },
  };
  for (const [name, heard] of Object.entries(cases)) {
    const fallback = describeOutputHealth({ presence: 'joined', heartbeatLive: true, now, ...heard });
    assert.equal(fallback.tone, 'warn', name);
    const { summary } = describeReadiness({ presence: 'joined', peers: heard.peers, expected: [], published: null, fallback, now });
    const said = status({ ready: summary });
    assert.deepEqual(pair(said), ['warn', 'Commands slow'], name);
    assert.match(said.checks[0].label, /ommands may arrive/, name);
  }
  assert.notEqual(status({ ready: { tone: 'warn', label: '▲ x', outputs: 1, ready: 0 } }).text, '', 'never a triangle alone');
});

test('only an output that hears presses by its 30 s read is late, for the pages that say nothing else about outputs', async () => {
  const { describeOutputHealth, OUTPUT_FRESH_MS } = await import('../src/control/livePath.ts');
  const now = Date.parse('2026-12-29T02:00:00Z');
  const out = (id, more = {}) => ({ id, kind: 'output', engine: 'OBS · Chromium 127', since: now - 60_000, log: true, cmd: true, ...more });
  const beat = (ago) => new Date(now - ago).toISOString();
  const late = (heard) => describeOutputHealth({ presence: 'joined', peers: [], seenAt: null, heartbeatLive: true, now, ...heard }).late === true;
  assert.equal(late({ peers: [out('a', { log: false })] }), true);
  assert.equal(late({ peers: [out('a'), out('b', { log: false })] }), true, 'one of two');
  assert.equal(late({ seenAt: beat(20_000) }), true, 'checks in and is not on the channel');
  assert.equal(late({ seenAt: beat(1_000), outputLeftAt: now - 60_000 }), true, 'left the channel and still checks in');
  assert.equal(late({ peers: [out('a')] }), false, 'healthy');
  assert.equal(late({ peers: [out('a', { cmd: false })] }), false, 'the fast road only: some hundred ms');
  assert.equal(late({ seenAt: beat(20_000), outputLeftAt: now - 19_000 }), false, 'closed: its last beat');
  assert.equal(late({ seenAt: beat(OUTPUT_FRESH_MS + 1) }), false, 'an old beat');
  assert.equal(late({}), false, 'nobody ever');
  assert.equal(late({ presence: 'down', seenAt: beat(20_000) }), false, 'this page is not on the channel itself: not known');
});

test('red is for loss and faults, named, and the deciding check comes first', () => {
  const cases = [
    [status({ ready: { tone: 'bad', label: '✕ OBS not answering (40 s)', lead: 'OBS not answering (40 s)', outputs: 1, ready: 0, lost: 'OBS' } }), 'OBS lost'],
    [status({ ready: null, noOutputTake: true }), 'No output'],
    [caspar({ bridge: { state: 'bridge', detail: 'Start NoaCG Bridge.' } }), 'Bridge not running'],
    [caspar({ bridge: { state: 'server', detail: 'CasparCG at 10.0.0.5:5250 does not answer.' } }), 'CasparCG not answering'],
    [caspar({ slot: { ...ours, holds: 'other' } }), 'Another production on 1-20'],
    [caspar({ slot: { ...ours, holds: 'empty' }, slotLost: true, ready: null }), 'Not on 1-20'],
    [caspar({ slot: { ...ours, holds: 'failed', detail: 'CasparCG refused the command: 401 INFO ERROR.' }, ready: null }), 'Cannot read 1-20'],
    [status({ ready: { tone: 'warn', label: '▲ Not ready: Hairline (script error)', lead: 'Not ready: Hairline (script error)', outputs: 1, ready: 0, broken: { line: 'Not ready: Hairline (script error)', short: 'Not ready: Hairline' } } }), 'Not ready: Hairline'],
    [status({ ready: { tone: 'warn', label: '▲ Change failed: Lower Third (script error)', lead: 'Change failed: Lower Third (script error)', outputs: 1, ready: 0, broken: { line: 'Change failed: Lower Third (script error)', short: 'Change failed: Lower Third' } } }), 'Change failed: Lower Third'],
    [status({ playbackCheck: { key: 'playback', tone: 'bad', label: 'Photo cannot Take', short: 'Cue settings unavailable' } }), 'Cue settings unavailable'],
  ];
  for (const [s, text] of cases) {
    assert.deepEqual(pair(s), ['bad', text]);
    assert.equal(s.checks[0].tone, 'bad', `${text}: the deciding check comes first`);
  }
  // A Bridge fault means nothing with CasparCG off.
  assert.deepEqual(pair(status({ bridge: { state: 'bridge', detail: '' } })), ['ok', 'Ready']);
});

test('a lost output loading again by itself is amber, and red with the reason once out of tries (#1657)', () => {
  const lost = { slot: { ...ours, holds: 'empty' }, slotLost: true, ready: null };
  assert.deepEqual(pair(caspar({ ...lost, slotReload: { state: 'reloading' } })), ['warn', 'Reloading…']);
  const failed = caspar({ ...lost, slotReload: { state: 'failed', detail: 'CasparCG refused the command: 404 PLAY FAILED.' } });
  assert.deepEqual(pair(failed), ['bad', 'Not on 1-20']);
  assert.equal(failed.checks[0].advice, 'Loading it again did not bring it back. CasparCG refused the command: 404 PLAY FAILED.');
  // A slot never seen ours this session is never said to be reloading.
  assert.deepEqual(pair(caspar({ ...lost, slotLost: false, slotReload: { state: 'reloading' } })), ['idle', 'Not loaded']);
});

test('PROGRAM says what is known of the last command, and never more (data-sources C6, AC-16)', async () => {
  const { programAir } = await import('../src/control/playoutStatus.ts');
  const at = Date.UTC(2026, 9, 22, 12, 3, 4);
  const hms = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const air = (f) => programAir({ published: true, sending: 0, owed: false, loggedAt: null, lost: false, ...f });
  // Unpublished: a local simulation, whatever else is true.
  assert.equal(programAir({ published: false, sending: 2, owed: true, loggedAt: at, lost: true }).state, 'local');
  assert.equal(air({}).state, 'idle', 'nothing pressed yet: nothing to say');
  assert.equal(air({}).text, '');
  assert.equal(air({ sending: 1, owed: true, loggedAt: at }).state, 'pending', 'a send in flight outranks the last answer');
  // #2655 R6: a Take sent until it lands says so, with Stop sending, ahead of everything else.
  const still = air({ sending: 1, stillSending: true, unsent: 2, lost: true, loggedAt: at });
  assert.deepEqual([still.state, still.text, still.stoppable], ['pending', 'still sending', true]);
  assert.equal(air({ sending: 1, loggedAt: at }).stoppable, undefined, 'a send inside the old window offers no stop');
  const logged = air({ loggedAt: at });
  assert.equal(logged.state, 'logged');
  assert.equal(logged.text, `logged ${hms(at)}`);
  // A logged command is a write the log took, never a picture somebody saw.
  assert.match(logged.title, /not confirmed here/);
  assert.doesNotMatch(logged.text, /on air/i);
  // A failed send still owed outranks a later logged one: its graphic's air is not known.
  assert.equal(air({ owed: true, loggedAt: at }).state, 'unknown');
  // A lost connection outranks everything, and names the last time the log took a command.
  const lost = air({ sending: 1, owed: true, loggedAt: at, lost: true });
  assert.equal(lost.state, 'stale');
  assert.equal(lost.text, `last logged ${hms(at)}`);
  assert.equal(air({ lost: true }).state, 'stale');
  assert.equal(air({ lost: true }).text, '', 'nothing logged: no time is claimed');
});

test('TAKE names where it sends: this page, the outputs and the CasparCG slot, or a server slot (C6)', async () => {
  const { takeTargets } = await import('../src/control/playoutStatus.ts');
  const t = (f) => takeTargets({ published: true, outputs: 0, caspar: null, casparLoaded: false, server: null, ...f });
  assert.equal(t({ published: false, outputs: 3, caspar: '1-20', casparLoaded: true }), 'To: this page only');
  assert.equal(t({ outputs: 1 }), 'To: 1 output');
  assert.equal(t({ outputs: 2, caspar: '1-20', casparLoaded: true }), 'To: 2 outputs · CasparCG 1-20');
  assert.equal(t({ caspar: '1-20' }), 'To: 0 outputs · CasparCG 1-20 (not loaded)');
  assert.equal(t({ published: false, server: '2-10' }), 'To: CasparCG 2-10');
  assert.equal(t({ outputs: 1, serverToo: true }), 'To: 1 output · server cues');
});

test('a picture that may no longer be air says which hop is lost: this page, NoaCG Bridge, or CasparCG behind it (C6)', async () => {
  const { staleWords } = await import('../src/control/playoutStatus.ts');
  assert.equal(staleWords(false, null), null);
  assert.equal(staleWords(true, null).tag, 'CONNECTION LOST · NOT LIVE');
  assert.equal(staleWords(true, 'server').tag, 'CONNECTION LOST · NOT LIVE', 'the page itself first');
  assert.equal(staleWords(false, 'bridge').tag, 'BRIDGE NOT ANSWERING · NOT LIVE');
  // The Bridge answered but CasparCG behind it did not: name CasparCG, not the Bridge.
  assert.equal(staleWords(false, 'server').tag, 'CASPARCG NOT ANSWERING · NOT LIVE');
  assert.match(staleWords(false, 'server').badge, /^CasparCG is not answering/);
  assert.match(staleWords(false, 'bridge').badge, /^NoaCG Bridge is not answering/);
});

test('automatic updates: a save being published reads amber, one not reaching the outputs red, never green (G3 section 9)', () => {
  const amber = status({ autoPublish: { tone: 'amber', line: 'Publishing your changes' } });
  assert.equal(amber.tone, 'warn');
  assert.equal(amber.text, 'Updating outputs');
  const red = status({ autoPublish: { tone: 'red', line: 'The newest save is not on the outputs yet: the server did not answer.' } });
  assert.equal(red.tone, 'bad');
  assert.equal(red.text, 'Saved, not on the outputs');
  assert.match(red.checks[0].label, /the server did not answer/);
  assert.equal(status({ autoPublish: null }).tone, 'ok');
});

test('an output opened before automatic updates reads amber with its name until it switches over (G3 section 7)', () => {
  const old = status({ oldOutputs: ['Studio A'] });
  assert.equal(old.tone, 'warn');
  assert.equal(old.text, 'Reload Studio A when nothing is on air');
  assert.match(old.checks[0].label, /switches over by itself the next time nothing is on air there/);
  assert.equal(status({ oldOutputs: [] }).tone, 'ok');
});

test('a graphic added since the publish reads amber by name, never green "Ready" (studio session, 2026-11-23)', () => {
  // A Join card and a results card added to a published rundown read "Ready" and did not play.
  const one = status({ unpublished: ['House Join Card'] });
  assert.equal(one.tone, 'warn');
  assert.equal(one.text, 'Publish to play House Join Card');
  assert.match(one.checks[0].label, /^House Join Card is not on the outputs yet, so a Take will not play it\.$/);
  assert.match(one.checks[0].advice, /What is on air stays on air/);
  const many = status({ unpublished: ['Join', 'Results', 'Lower third', 'Bug', 'Clock'] });
  assert.equal(many.text, '5 graphics not published');
  assert.match(many.checks[0].label, /^Join, Results, Lower third and 2 more are not on the outputs yet/);
  assert.equal(status({ unpublished: [] }).tone, 'ok');
  assert.equal(status({ unpublished: null }).tone, 'ok');
  // Automatic updates own their own words for a save on its way; a publish running is grey.
  assert.equal(status({ unpublished: ['Join'], autoPublish: { tone: 'amber', line: null } }).text, 'Updating outputs');
  assert.equal(status({ unpublished: ['Join'], publishing: true }).tone, 'idle');
});

test('a graphic this page adds to the outputs by itself reads amber "Adding", and its refusal says why (live-production-reliability P2)', () => {
  const adding = status({ unpublished: ['House Join Card'], addsNew: { refusal: null } });
  assert.equal(adding.tone, 'warn', 'never green while the outputs lack it');
  assert.equal(adding.text, 'Adding House Join Card');
  assert.equal(adding.checks[0].label, 'Adding House Join Card to the outputs. Nothing else changes there.');
  assert.equal(status({ unpublished: ['Join', 'Results'], addsNew: { refusal: null } }).text, 'Adding 2 graphics');
  const refused = status({ unpublished: ['House Join Card'], addsNew: { refusal: 'it is in an OBS scene' } });
  assert.equal(refused.tone, 'warn');
  assert.equal(refused.text, 'Publish to play House Join Card');
  assert.equal(refused.checks[0].label, 'House Join Card is not on the outputs yet: it is in an OBS scene.');
  assert.match(refused.checks[0].advice, /^Publish changes\./);
  assert.equal(status({ unpublished: [], addsNew: { refusal: null } }).tone, 'ok');
});

test('PROGRAM counts the bound presses not yet landed ahead of every other published state, and says nothing of them at 0 (#2617 R7)', async () => {
  const { programAir } = await import('../src/control/playoutStatus.ts');
  const at = Date.UTC(2026, 10, 20, 21, 0, 0);
  const air = (f) => programAir({ published: true, sending: 0, owed: false, loggedAt: at, lost: false, ...f });
  assert.deepEqual([air({ unsent: 1 }).text, air({ unsent: 1 }).state], ['1 press unsent', 'pending']);
  assert.equal(air({ unsent: 3, sending: 2, owed: true, lost: true }).text, '3 presses unsent');
  assert.deepEqual(air({ unsent: 0 }), air({}));
  assert.equal(programAir({ published: false, sending: 0, owed: false, loggedAt: null, lost: false, unsent: 2 }).state, 'local');
});

test('a normal Take leaves the header on Ready; a late confirmation still goes amber, then red (#3417)', async () => {
  const { confirmLines } = await import('../src/control/runConfirm.ts');
  const desk = { id: 'out-a', name: 'Desk A', run: { o: 'out-a', p: 10, h: {}, e: 'ep1' }, present: true, speaks: true };
  const taken = (now) => status({ confirm: confirmLines({ now, owed: [{ at: 11, graphic: 'Bug', learnedAt: 1_000 }], outputs: [desk], presenceJoined: true }) });
  const pending = taken(2_000);
  assert.deepEqual(pair(pending), ['ok', 'Ready'], 'no text or colour change on a normal Take');
  assert.ok(pending.checks.some((c) => c.key === 'confirm' && c.tone === 'idle' && /Bug: sent, waiting for Desk A/.test(c.label)), 'the panel lists the wait');
  assert.deepEqual(pair(taken(6_000)), ['warn', 'Waiting for Desk A']);
  assert.deepEqual(pair(taken(16_500)), ['bad', 'Desk A did not confirm']);
  // Whatever the header read before the Take, it keeps: grey stays grey with its own words, never green.
  assert.deepEqual(pair(status({ ready: null, confirm: [{ tone: 'idle', output: 'Desk A', graphic: 'Bug', short: 'Confirming…', label: 'Bug: sent, waiting for Desk A', quiet: true }] })), ['idle', 'Not connected']);
  // A grey wait that is not a Take (a page still joining the outputs) still replaces the header.
  assert.deepEqual(pair(status({ confirm: [{ tone: 'idle', output: 'Desk A', graphic: null, short: 'Confirming…', label: 'Desk A: connecting to the outputs' }] })), ['idle', 'Confirming…']);
});

test('the seed after opening or republishing keeps the header grey, never green, while outputs answer (E1, #3417)', async () => {
  const { confirmLines } = await import('../src/control/runConfirm.ts');
  const desk = { id: 'out-a', name: 'Desk A', run: { o: 'out-a', p: 10, h: {}, e: 'ep1' }, present: true, speaks: true };
  const opened = status({ confirm: confirmLines({ now: 10_000, owed: [{ at: 30, graphic: null, learnedAt: 0 }], outputs: [desk], presenceJoined: true }) });
  assert.deepEqual(pair(opened), ['idle', 'Confirming…']);
});
