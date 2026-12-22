// guards: src/control/verbDispatch.ts, src/control/verbView.ts, src/control/serverState.ts
//
// ONE DISPATCHER FOR THE VERBS, in Node (production-page refactor spec §4.2's "Panel and keyboard"
// row, phase 12): what each verb does from a key, the button that wears it or a hardware panel's key,
// decided from the verb bar's view. `u` (update) and `n` (next) are pinned here as well as offline in
// e2e/live-actions-first.spec.ts. The keyboard's key-to-verb map is components/playoutKeys.ts.

import test from 'node:test';
import assert from 'node:assert/strict';

const { decideVerb } = await import('../src/control/verbDispatch.ts');
const { panelSnapshot, verbView } = await import('../src/control/verbView.ts');
const { NO_OWNERSHIP } = await import('../src/control/serverState.ts');
const { judgePress } = await import('../src/control/panelFeedback.ts');

const cue = (id, extra = {}) => ({ id, sourceId: `g-${id}`, label: id.toUpperCase(), values: {}, ...extra });
const c1 = cue('c1');
const c2 = cue('c2', { folderId: 'F' });
const v1 = cue('v1', { source: 'playout', sourceId: 'clip' });
const cues = [c1, c2, v1];
const folderF = { id: 'F', name: 'Opening', collapsed: true };
const rows = [
  { kind: 'cue', id: 'c1', cue: c1, folderId: null },
  { kind: 'folder', id: 'folder-row-F', folder: folderF, runCues: [c2] },
  { kind: 'cue', id: 'v1', cue: v1, folderId: null },
];
const rowOf = new Map([['c1', 'c1'], ['c2', 'folder-row-F'], ['v1', 'v1']]);

/** The dispatcher's view of a render: c1 selected on Strap, nothing up, unless told otherwise. */
function view(extra = {}, more = {}) {
  const v = verbView({
    spaceMode: 'take',
    published: false,
    cues,
    selectedCue: c1,
    selectedGraphic: 'Strap',
    liveCue: {},
    selectedPlayoutLive: false,
    selectedItemKind: null,
    editTarget: 'preview',
    previewCueId: 'c1',
    casparOn: true,
    bridgeDown: false,
    takeBlocked: null,
    advances: true,
    folder: null,
    clearing: false,
    anyUp: false,
    unnamedUp: () => false,
    ...extra,
  });
  return {
    ...v,
    cues,
    items: [{ id: 'clip', kind: 'media' }],
    rows,
    rowOf,
    folderId: extra.folder ? 'F' : null,
    step: extra.folder?.step ?? null,
    onAirNow: () => false,
    stepBlocked: () => null,
    directBlocked: () => null,
    ownership: () => NO_OWNERSHIP,
    timing: () => ({}),
    ...more,
  };
}
const press = (extra = {}) => ({ repeat: false, ...extra });
const live = { liveCue: { Strap: 'c1' } };

test('SPACE takes the selected cue, takes it off when it is the one on air and stages it, or previews it first', () => {
  assert.deepEqual(decideVerb('take', press(), view()), { do: 'take', cue: c1 });
  assert.deepEqual(decideVerb('take', press(), view(live)), { do: 'out-and-stage', cueId: 'c1' });
  assert.deepEqual(decideVerb('take', press(), view({ spaceMode: 'preview-then-take', previewCueId: null })), { do: 'stage', cueId: 'c1' });
  assert.deepEqual(decideVerb('take', press(), view({ spaceMode: 'preview-then-take' })), { do: 'take', cue: c1 });
  // The button IS the key: it presses the same verb with no press at all.
  assert.deepEqual(decideVerb('take', undefined, view()), { do: 'take', cue: c1 });
});

test('SPACE on a server cue waits while the Bridge is down or the server is off; nothing selected does nothing', () => {
  assert.deepEqual(decideVerb('take', press(), view({ selectedCue: v1, selectedGraphic: null, bridgeDown: true })), { do: 'none' });
  assert.deepEqual(decideVerb('take', press(), view({ selectedCue: v1, selectedGraphic: null, casparOn: false })), { do: 'none' });
  assert.deepEqual(decideVerb('take', press(), view({ selectedCue: null, selectedGraphic: null })), { do: 'none' });
  // A refused Take still goes to the verb, which says why (control/serverVerbs.ts).
  assert.deepEqual(decideVerb('take', press(), view({ takeBlocked: 'No room' })), { do: 'take', cue: c1 });
});

test('R re-takes only the cue that is on air', () => {
  assert.deepEqual(decideVerb('retake', press(), view(live)), { do: 'take', cue: c1 });
  assert.deepEqual(decideVerb('retake', press(), view({ liveCue: { Strap: 'c2' } })), { do: 'none' });
  assert.deepEqual(decideVerb('retake', press(), view()), { do: 'none' });
});

test('U updates only while the edited cue is on air', () => {
  assert.deepEqual(decideVerb('update', press(), view(live)), { do: 'update' });
  assert.deepEqual(decideVerb('update', press(), view()), { do: 'none' });
  assert.deepEqual(decideVerb('update', press(), view({ liveCue: { Strap: 'c2' } })), { do: 'none' });
  assert.deepEqual(decideVerb('update', press(), view({ liveCue: { Strap: 'c2' }, editTarget: 'air' })), { do: 'update' });
});

test('N moves the live layer on only while it can advance; 0 takes the layer off while it is up', () => {
  assert.deepEqual(decideVerb('next', press(), view(live)), { do: 'next' });
  assert.deepEqual(decideVerb('next', press(), view({ ...live, advances: false })), { do: 'none' });
  assert.deepEqual(decideVerb('next', press(), view()), { do: 'none' });
  assert.deepEqual(decideVerb('out', press(), view({ liveCue: { Strap: 'c2' } })), { do: 'out' });
  assert.deepEqual(decideVerb('out', press(), view()), { do: 'none' });
});

test("the cue verbs answer the dispatcher's view, never a second rule: each is on exactly when its button is", () => {
  for (const extra of [{}, live, { liveCue: { Strap: 'c2' } }, { ...live, advances: false }, { liveCue: { Strap: 'c2' }, editTarget: 'air' }]) {
    const v = view(extra);
    assert.equal(decideVerb('retake', press(), v).do !== 'none', !v.disabled.retake);
    assert.equal(decideVerb('update', press(), v).do !== 'none', !v.disabled.update);
    assert.equal(decideVerb('next', press(), v).do !== 'none', !v.disabled.next);
    assert.equal(decideVerb('out', press(), v).do !== 'none', !v.disabled.out);
  }
});

const folder = (extra = {}) => ({ name: 'Opening', up: false, stepped: false, owesOut: false, step: null, stepBlocked: null, takeBlocked: null, serverMembers: false, labelOf: (id) => id, ...extra });
const heldView = (f, extra = {}, more = {}) => view({ selectedCue: null, selectedGraphic: null, folder: f, ...extra }, more);

test('a held folder row: SPACE steps, takes, takes off or says why; 0 takes it off once up or started; the cue verbs act on nothing', () => {
  assert.deepEqual(decideVerb('take', press(), heldView(folder())), { do: 'folder-take', folderId: 'F' });
  // SPACE taking a folder off lands it on PREVIEW, as it does a cue (issue #3381).
  assert.deepEqual(decideVerb('take', press(), heldView(folder({ up: true }))), { do: 'folder-out-and-stage', folderId: 'F' });
  assert.deepEqual(decideVerb('take', press(), heldView(folder({ step: { kind: 'take', cueId: 'c2', off: [] } }))), { do: 'folder-step', folderId: 'F' });
  // A One-by-one folder that is up steps on; SPACE never takes all of it off.
  assert.deepEqual(decideVerb('take', press(), heldView(folder({ up: true, stepped: true, step: { kind: 'take', cueId: 'c2', off: ['c1'] } }))), { do: 'folder-step', folderId: 'F' });
  // A step goes even when its next cue is refused: the step itself says why (control/folderPlayout.ts).
  assert.deepEqual(decideVerb('take', press(), heldView(folder({ step: { kind: 'none' } }))), { do: 'folder-step', folderId: 'F' });
  assert.deepEqual(decideVerb('take', press(), heldView(folder({ takeBlocked: 'No slot' }))), { do: 'note', text: 'Take was not sent: No slot' });
  // Waiting on the Bridge is silent.
  assert.deepEqual(decideVerb('take', press(), heldView(folder({ serverMembers: true, takeBlocked: 'x' }), { bridgeDown: true })), { do: 'none' });
  assert.deepEqual(decideVerb('out', press(), heldView(folder())), { do: 'none' });
  assert.deepEqual(decideVerb('out', press(), heldView(folder({ up: true }))), { do: 'folder-out', folderId: 'F' });
  // A folder that still owes On Out messages is taken out by 0 with nothing up (issue #3628).
  assert.deepEqual(decideVerb('out', press(), heldView(folder({ owesOut: true }))), { do: 'folder-out', folderId: 'F' });
  for (const f of [folder(), folder({ up: true }), folder({ stepped: true }), folder({ owesOut: true })]) {
    const v = heldView(f);
    assert.equal(decideVerb('out', press(), v).do !== 'none', !v.disabled.out, 'the key goes exactly when the button does');
  }
  assert.deepEqual(decideVerb('out', press(), heldView(folder({ stepped: true }))), { do: 'folder-out', folderId: 'F' });
  for (const key of ['retake', 'update', 'next', 'pause', 'resume']) assert.deepEqual(decideVerb(key, press(), heldView(folder({ up: true }))), { do: 'none' }, key);
  // A held key fires once.
  assert.deepEqual(decideVerb('take', press({ repeat: true }), heldView(folder())), { do: 'none' });
});

test("what a panel's Take key is told it does (`space`) is what a press of it does: the key's words read this", () => {
  const facts = { title: '', cursorRow: 'folder-row-F', cues, live: new Set(), refused: new Set(), taking: new Set(), folderRows: [], clip: null, configured: false, rowCount: 3, rows: [] };
  const told = (v) => {
    const { space, allowed } = panelSnapshot(v, facts);
    return [space, allowed.take, decideVerb('take', press(), v)];
  };
  assert.deepEqual(told(view()), ['take', true, { do: 'take', cue: c1 }]);
  assert.deepEqual(told(view(live)), ['take-off', true, { do: 'out-and-stage', cueId: 'c1' }]);
  // Another cue on air, on this layer or any other: the press still takes the selected one.
  assert.deepEqual(told(view({ liveCue: { Strap: 'c2' } })), ['take', true, { do: 'take', cue: c1 }]);
  assert.deepEqual(told(view({ liveCue: { Other: 'c2' } })), ['take', true, { do: 'take', cue: c1 }]);
  assert.deepEqual(told(view({ spaceMode: 'preview-then-take', previewCueId: null })), ['preview', true, { do: 'stage', cueId: 'c1' }]);
  assert.deepEqual(told(view({ selectedCue: null, selectedGraphic: null })), [null, false, { do: 'none' }]);
  // A held folder: `live` names none of it, so only `space` can say a press takes it off.
  assert.deepEqual(told(heldView(folder({ up: true }))), ['take-off', true, { do: 'folder-out-and-stage', folderId: 'F' }]);
  // 'preview-then-take' mode: a folder not on PREVIEW goes there first, a One-by-one one too; once
  // there, the press takes it or steps it (issue #3381).
  const ptt = (f) => heldView(f, { spaceMode: 'preview-then-take' });
  assert.deepEqual(told(ptt(folder())), ['preview', true, { do: 'stage-folder', folderId: 'F' }]);
  assert.deepEqual(told(ptt(folder({ staged: true }))), ['take', true, { do: 'folder-take', folderId: 'F' }]);
  assert.deepEqual(told(ptt(folder({ step: { kind: 'take', cueId: 'c2', off: [] } }))), ['preview', true, { do: 'stage-folder', folderId: 'F' }]);
  assert.deepEqual(told(ptt(folder({ staged: true, step: { kind: 'take', cueId: 'c2', off: [] } }))), ['take', true, { do: 'folder-step', folderId: 'F' }]);
  // Part of it up, and its next cue never shown: still PREVIEW first.
  assert.deepEqual(told(ptt(folder({ up: true, stepped: true, step: { kind: 'take', cueId: 'c2', off: ['c1'] } }))), ['preview', true, { do: 'stage-folder', folderId: 'F' }]);
  // Taking it off and back to the top never waits for a preview.
  assert.deepEqual(told(ptt(folder({ up: true }))), ['take-off', true, { do: 'folder-out-and-stage', folderId: 'F' }]);
  assert.deepEqual(told(ptt(folder({ up: true, step: { kind: 'top', off: ['c2'] } }))), ['take-off', true, { do: 'folder-step', folderId: 'F' }]);
  // A folder whose Take would be refused still previews: PREVIEW airs nothing.
  assert.deepEqual(decideVerb('take', press(), ptt(folder({ takeBlocked: 'No slot' }))), { do: 'stage-folder', folderId: 'F' });
  assert.deepEqual(decideVerb('take', press({ repeat: true }), ptt(folder())), { do: 'none' });
  const step = (s, extra = {}) => heldView(folder({ step: s, ...extra }));
  assert.deepEqual(told(step({ kind: 'top', off: ['c2'] }, { up: true })), ['take-off', true, { do: 'folder-step', folderId: 'F' }]);
  // Up and with a next cue, the press takes that cue; with everything on air it is refused, greying the key.
  assert.deepEqual(told(step({ kind: 'take', cueId: 'c2', off: ['c1'] }, { up: true, stepped: true })), ['take', true, { do: 'folder-step', folderId: 'F' }]);
  assert.deepEqual(told(step({ kind: 'none' }, { up: true })), ['take', false, { do: 'folder-step', folderId: 'F' }]);
  // Its step back to the top, which airs nothing: the bar paints it as a preview, but no panel key may say so.
  assert.deepEqual(told(step({ kind: 'top', off: [] }, { stepped: true })), ['from-the-top', true, { do: 'folder-step', folderId: 'F' }]);
});

test('H, All out and a trigger fire once per press, never on a held key', () => {
  assert.deepEqual(decideVerb('hold', press(), view()), { do: 'hold' });
  assert.deepEqual(decideVerb('hold', press({ repeat: true }), view()), { do: 'none' });
  assert.deepEqual(decideVerb('all-out', press(), view()), { do: 'all-out' });
  assert.deepEqual(decideVerb('all-out', press({ repeat: true }), view()), { do: 'none' });
  assert.deepEqual(decideVerb('trigger-cue', press({ repeat: true, cue: 'c1' }), view()), { do: 'none' });
});

test('a trigger takes its cue direct, out of its folder; a refusal or a down Bridge is said, never sent', () => {
  const d = decideVerb('trigger-cue', press({ cue: 'c2' }), view());
  assert.equal(d.do, 'trigger');
  assert.equal(d.label, 'Play now C2');
  assert.equal(d.refused, null);
  assert.equal(d.cue.folderId, undefined);
  assert.equal(decideVerb('trigger-cue', press({ cue: 'c1' }), view({}, { directBlocked: () => 'Not on this server' })).refused, 'Play now C1 was not sent: Not on this server');
  assert.equal(decideVerb('trigger-cue', press({ cue: 'v1' }), view({ bridgeDown: true })).refused, 'Play now V1 was not sent: NoaCG Bridge is not connected.');
  assert.equal(decideVerb('trigger-cue', press({ cue: 'c1' }), view({ bridgeDown: true })).refused, null);
  assert.deepEqual(decideVerb('trigger-cue', press({ cue: 'gone' }), view()), { do: 'none' });
});

test("a panel's select key moves the cursor to the drawn row: a folder header holds the folder, a hidden cue is still the cue", () => {
  assert.deepEqual(decideVerb('select-cue', press({ cue: 'c1' }), view()), { do: 'select-cue', cueId: 'c1', reveal: 'cue-c1' });
  assert.deepEqual(decideVerb('select-cue', press({ cue: 'folder-row-F' }), view()), { do: 'select-folder', folderId: 'F', rowId: 'folder-row-F', reveal: 'folder-row-F' });
  assert.deepEqual(decideVerb('select-cue', press({ cue: 'c2' }), view()), { do: 'select-cue', cueId: 'c2', reveal: 'folder-row-F' });
  assert.deepEqual(decideVerb('select-cue', press({ cue: 'gone' }), view()), { do: 'none' });
  assert.deepEqual(decideVerb('select-cue', press(), view()), { do: 'none' });
});

test("a panel's Take key airs its cue whatever the mode, takes it off when it is on air now, and stays quiet when refused", () => {
  assert.deepEqual(decideVerb('take-cue', press({ cue: 'c2' }), view({ spaceMode: 'preview-then-take' })), { do: 'take', cue: c2 });
  let asked = 0;
  const onAir = view({}, { onAirNow: (c) => (asked += 1) > 0 && c.id === 'c2' });
  assert.deepEqual(decideVerb('take-cue', press({ cue: 'c2' }), onAir), { do: 'take-off', cue: c2 });
  // Asked at the press, from the store as it stands.
  assert.equal(asked, 1);
  assert.deepEqual(decideVerb('take-cue', press({ cue: 'c1' }), view({}, { stepBlocked: () => 'No' })), { do: 'none' });
  // On air and refused: taking it off is never refused.
  assert.deepEqual(decideVerb('take-cue', press({ cue: 'c1' }), view({}, { onAirNow: () => true, stepBlocked: () => 'No' })), { do: 'take-off', cue: c1 });
  assert.deepEqual(decideVerb('take-cue', press({ cue: 'c1', repeat: true }), view()), { do: 'none' });
});

test("the rundown's editing keys are the editor's (the page asks it first): here they air nothing", () => {
  for (const key of ['copy', 'cut', 'paste', 'select-clear', 'extend-prev', 'extend-next', 'folder-new', 'folder-toggle']) {
    assert.deepEqual(decideVerb(key, press(), view(live)), { do: 'none' }, key);
    assert.deepEqual(decideVerb(key, press(), heldView(folder({ up: true }))), { do: 'none' }, key);
  }
});

test('the arrows walk the rundown one row; an unknown verb does nothing', () => {
  assert.deepEqual(decideVerb('select-next', press(), view()), { do: 'walk', step: 1 });
  assert.deepEqual(decideVerb('select-prev', press(), view()), { do: 'walk', step: -1 });
  assert.deepEqual(decideVerb('nothing-of-the-kind', press(), view()), { do: 'none' });
});

test("Pause and Resume reach only the clip this page has up; P pauses or resumes the clip the store says, at the press", () => {
  const clipUp = view({ selectedCue: v1, selectedGraphic: null, selectedPlayoutLive: true, selectedItemKind: 'media' });
  assert.deepEqual(decideVerb('pause', press(), clipUp), { do: 'server', cue: v1, verb: 'pause', label: 'Pause' });
  assert.deepEqual(decideVerb('resume', press(), clipUp), { do: 'server', cue: v1, verb: 'resume', label: 'Resume' });
  assert.deepEqual(decideVerb('pause', press(), view(live)), { do: 'none' });
  const slot = { adapter: 'casparcg', channel: 2, layer: 10 };
  const ownership = { ...NO_OWNERSHIP, onAir: { clip: { cueId: 'v1', slot } } };
  let reads = 0;
  const reading = (paused) => view({ selectedCue: v1, selectedGraphic: null }, { ownership: () => (reads += 1, ownership), timing: () => ({ '2-10': { paused } }) });
  // P names no clip and goes by the selection; a panel's key names the clip its clock follows.
  assert.deepEqual(decideVerb('pause-toggle', press(), reading(false)), { do: 'server', cue: v1, verb: 'pause', label: 'Pause' });
  assert.deepEqual(decideVerb('pause-toggle', press({ cue: 'v1' }), { ...reading(true), selectedCue: c1 }), { do: 'server', cue: v1, verb: 'resume', label: 'Resume' });
  assert.equal(reads, 2);
  assert.deepEqual(decideVerb('pause-toggle', press(), view()), { do: 'none' });
});

// A DOUBLE-CLICK ON THE TAKE BUTTON IS ONE TAKE (on air 2026-11-30, "Tågi på spår"): the first
// click takes the cue, the second lands ~60 ms later on the same button, now wearing TAKE OFF, and
// pulled the graphic after 0.13 s. A click that would take off what this page took within
// TAKE_BOUNCE_MS is the second click of that double-click and does nothing; SPACE, a panel's key
// and a click a moment later still take it off.
test('a double-click on the Take button takes the cue once: the bounced click never takes it off', async () => {
  const { takeBounce, TAKE_BOUNCE_MS } = await import('../src/control/takeBounce.ts');
  let now = 1000;
  const bounce = takeBounce(() => now);
  const justTook = bounce.justTook;
  bounce.took('c1');
  now += 61;
  assert.deepEqual(decideVerb('take', press({ pointer: true }), view(live, { justTook })), { do: 'none' });
  // A panel command has no local pointer or Space provenance.
  assert.deepEqual(decideVerb('take', press(), view(live, { justTook })), { do: 'out-and-stage', cueId: 'c1' });
  // Only the cue it took: another cue's Take off goes.
  bounce.took('c2');
  assert.deepEqual(decideVerb('take', press({ pointer: true }), view(live, { justTook })), { do: 'out-and-stage', cueId: 'c1' });
  bounce.took('c1');
  now += TAKE_BOUNCE_MS;
  // A deliberate stop a moment later goes.
  assert.deepEqual(decideVerb('take', press({ pointer: true }), view(live, { justTook })), { do: 'out-and-stage', cueId: 'c1' });
  // A held folder row's TAKE OFF is the same button.
  bounce.took('F');
  now += 68;
  assert.deepEqual(decideVerb('take', press({ pointer: true }), heldView(folder({ up: true }), {}, { justTook })), { do: 'none' });
  assert.deepEqual(decideVerb('take', press(), heldView(folder({ up: true }), {}, { justTook })), { do: 'folder-out-and-stage', folderId: 'F' });
});

test('a server cue whose Take is still out is not taken again by any route, and its TAKE waits (#2384)', () => {
  const taking = (id) => id === 'v1';
  const server = { selectedCue: v1, selectedGraphic: null };
  // The second SPACE or TAKE press before the page has the Bridge's answer does nothing.
  assert.deepEqual(decideVerb('take', press(), view(server, { taking })), { do: 'none' });
  assert.deepEqual(decideVerb('take', undefined, view(server, { taking })), { do: 'none' });
  assert.deepEqual(decideVerb('retake', press(), view({ ...server, selectedPlayoutLive: true }, { taking })), { do: 'none' });
  assert.deepEqual(decideVerb('take-cue', press({ cue: 'v1' }), view({}, { taking })), { do: 'none' });
  assert.deepEqual(decideVerb('trigger-cue', press({ cue: 'v1' }), view({}, { taking })), { do: 'none' });
  // Taking it off is never held: once the page draws it on air, SPACE and a panel's key take it off.
  assert.deepEqual(decideVerb('take', press(), view({ ...server, selectedPlayoutLive: true }, { taking })), { do: 'out-and-stage', cueId: 'v1' });
  assert.deepEqual(decideVerb('take-cue', press({ cue: 'v1' }), view({}, { taking, onAirNow: () => true })), { do: 'take-off', cue: v1 });
  // Only that cue: another one goes as before, and the first press itself did go.
  assert.deepEqual(decideVerb('take', press(), view({}, { taking })), { do: 'take', cue: c1 });
  assert.deepEqual(decideVerb('take', press(), view(server)), { do: 'take', cue: v1 });
  // The button is drawn waiting while the Take is out, and as before once it is answered.
  assert.equal(view({ ...server, selectedTaking: true }).take.disabled, true);
  assert.equal(view(server).take.disabled, false);
  assert.equal(view({ ...server, selectedPlayoutLive: true, selectedTaking: true }).take.disabled, false, 'its TAKE OFF still goes');
});

test("a panel's Play now on a cue on air whose Take is still out is refused, as the dispatcher drops it; its Take key still takes it off (#2835)", () => {
  // v1 is on air and being re-taken: the page's panel snapshot, and a press judged against it.
  const taking = (id) => id === 'v1';
  const v = view({}, { taking, onAirNow: (c) => c.id === 'v1' });
  const panelRows = cues.map((c) => ({ id: c.id, label: c.label, kind: 'cue', source: null }));
  const facts = { title: '', cursorRow: null, cues, live: new Set(['v1']), refused: new Set(), taking: new Set(['v1']), folderRows: [], clip: null, configured: true, rowCount: 3, rows: panelRows };
  const snap = panelSnapshot(v, facts);
  const RUNS = new Set(['take-cue', 'trigger-cue']);
  const pressOf = (verb) => ({ verb, target: 'v1', seen: 1, pressId: 'p:1', claim: 1, panel: { id: 'k', label: 'Desk' } });
  // Play now sends nothing, so the panel is told so rather than answered ran.
  assert.deepEqual(decideVerb('trigger-cue', press({ cue: 'v1' }), v), { do: 'none' });
  assert.equal(judgePress(pressOf('trigger-cue'), snap, snap, RUNS)?.outcome, 'not-allowed');
  // The per-cue Take key takes it off, and its press runs.
  assert.deepEqual(decideVerb('take-cue', press({ cue: 'v1' }), v), { do: 'take-off', cue: v1 });
  assert.equal(judgePress(pressOf('take-cue'), snap, snap, RUNS), null);
  // Once the Take is answered, Play now on it runs again.
  const settled = panelSnapshot(view(), { ...facts, taking: new Set() });
  assert.equal(judgePress(pressOf('trigger-cue'), settled, settled, RUNS), null);
  assert.equal(decideVerb('trigger-cue', press({ cue: 'v1' }), view()).do, 'trigger');
});

test('Play now on an OBS cue goes while the CasparCG or vMix server is down', () => {
  const obs = view({ bridgeDown: true }, { playsOnObs: (c) => c.id === 'v1' });
  assert.equal(decideVerb('trigger-cue', press({ cue: 'v1' }), obs).refused, null);
});


test('fast Space cannot reverse its own Take, but explicit Out and different cues are immediate', async () => {
  const { takeBounce, SPACE_BOUNCE_MS } = await import('../src/control/takeBounce.ts');
  let now = 1000;
  const bounce = takeBounce(() => now);
  const local = { justTook: bounce.justTook };
  const space = press({ space: true });
  const held = view(live, local);
  bounce.took('c1');
  now += 110;
  assert.deepEqual(decideVerb('take', space, held), { do: 'none' });
  assert.equal(decideVerb('out', press(), held).do, 'out');
  assert.equal(decideVerb('all-out', press(), held).do, 'all-out');
  assert.equal(decideVerb('take', space, view({ selectedCue: c2 }, local)).do, 'take');
  now = 1000 + SPACE_BOUNCE_MS;
  assert.equal(decideVerb('take', space, held).do, 'out-and-stage');
  bounce.took('F');
  now += 110;
  assert.equal(decideVerb('take', space, heldView(folder({ up: true }), {}, local)).do, 'none');
});
