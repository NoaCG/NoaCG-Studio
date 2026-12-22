// guards: src/control/boardProduction.ts, src/model/shows.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/tsResolve.mjs';

const { readBoardProduction, planBoardStage, boardUpdates } = await import('../src/control/boardProduction.ts');

function fixture() {
  const board = {
    version: 1, title: 'Conference', selector: 'Speaker', selected: 'a',
    records: [
      { id: 'a', label: 'Alice', values: { name: 'Alice', talk: 'Light', room: 'Stage A' } },
      { id: 'b', label: 'Ben', values: { name: 'Ben', talk: 'Sound', room: 'Stage A' } },
    ],
    controls: [
      { graphic: 'Strap', label: 'Speaker', group: 'Stage', fields: { f0: 'name', f1: 'room' } },
      { graphic: 'Slide', label: 'Next talk', group: 'Stage', fields: { f0: 'talk', f1: 'name' } },
    ],
  };
  const cues = [
    { id: 'lower', sourceId: 's1', label: 'Strap', values: { f0: 'Alice', f1: 'Custom room', f2: 'Note' } },
    { id: 'title', sourceId: 's2', label: 'Slide', values: { f0: 'Light', f1: 'Alice' } },
    { id: 'other', sourceId: 's3', label: 'Clock', values: { f0: '18:00' } },
  ];
  const graphics = cues.map(cue => ({
    id: cue.sourceId, name: cue.label,
    template: { fields: Object.keys(cue.values).map(field => ({ field, ftype: 'textfield' })) },
  }));
  return { id: 'local', name: 'Conference', data: { noacgBoard: board }, cues, graphics };
}

test('selecting a record replaces all its fields and leaves other cues and fields alone', () => {
  const show = fixture();
  const expected = readBoardProduction(show);
  const next = { ...expected.state, selected: 'b' };
  const plan = planBoardStage(show, expected, next);
  assert.deepEqual(plan.patches, [
    { id: 'lower', values: { f0: 'Ben', f1: 'Stage A' } },
    { id: 'title', values: { f0: 'Sound', f1: 'Ben' } },
  ]);
  assert.equal(plan.state.selected, 'b');
  assert.deepEqual(show, fixture());
});

test('same-record corrections keep manual overrides and Update all only touches matching live layers', () => {
  const show = fixture();
  const expected = readBoardProduction(show);
  const next = structuredClone(expected.state);
  next.records[0].values.name = 'Ali';
  const plan = planBoardStage(show, expected, next);
  assert.deepEqual(plan.patches, [
    { id: 'lower', values: { f0: 'Ali' } },
    { id: 'title', values: { f1: 'Ali' } },
  ]);
  const air = {
    liveCue: { Strap: 'lower', Slide: 'title', Clock: 'other' },
    aired: { Strap: { f0: 'Alice', f1: 'Stage A' }, Slide: { f0: 'Light', f1: 'Alice' }, Clock: { f0: '17:00' } },
  };
  show.data.noacgBoard = plan.state;
  for (const patch of plan.patches) Object.assign(show.cues.find(c => c.id === patch.id).values, patch.values);
  const updated = readBoardProduction(show);
  const patches = boardUpdates(updated, air);
  assert.deepEqual(patches, [
    { graphic: 'Strap', id: 'lower', msg: { t: 'update', data: { f0: 'Ali' } } },
    { graphic: 'Slide', id: 'title', msg: { t: 'update', data: { f1: 'Ali' } } },
  ]);
  air.liveCue.Slide = 'different';
  assert.deepEqual(boardUpdates(updated, air), patches.slice(0, 1));
  assert.deepEqual(boardUpdates(updated, air, () => ({ values: { f0: 'Pending edit' } })), []);
});

test('ambiguous, bound, published and malformed boards cannot drive a production', () => {
  for (const change of [
    show => { show.hostedSlug = 'published'; },
    show => { show.outputSlug = 'output'; },
    show => { show.teamId = 'team'; },
    show => { show.profile = { v: 999 }; },
    show => { show.data.noacgTour = {}; },
    show => { show.data.noacgBoard.version = 2; },
    show => { show.data.noacgBoard.controls[0].fields.f0 = 'missing'; },
    show => { show.data.noacgBoard.controls[0].fields.f99 = 'name'; },
    show => { show.bindings = { Strap: { f0: 'feed.name' } }; },
    show => { show.cues[0].selection = { v: 1 }; },
    show => { show.cues[0].source = 'control'; },
    show => { show.cues.push({ ...show.cues[0], id: 'copy' }); },
    show => { show.graphics.push({ ...show.graphics[0], id: 'second' }); },
    show => { show.graphics[0].template.fields.push({ field: 'f0' }); },
    show => { show.graphics[0].template.fields[0].ftype = 'number'; },
    show => { show.graphics[0].template.fields[0].ftype = 'button'; },
  ]) {
    const show = fixture();
    change(show);
    assert.equal(readBoardProduction(show), null, String(change));
  }
});

test('a replaced cue, edited board or remapping invalidates a pending approval', () => {
  const expected = readBoardProduction(fixture());
  for (const change of [
    show => { show.cues[0].id = 'replacement'; },
    show => { show.graphics[0].id = show.cues[0].sourceId = 'replacement'; },
    show => { show.data.noacgBoard.records[0].values.name = 'Different'; },
  ]) {
    const show = fixture();
    change(show);
    assert.equal(readBoardProduction(show, expected), null);
    assert.equal(typeof planBoardStage(show, expected, expected.state), 'string');
  }
  const redirect = structuredClone(expected.state);
  redirect.controls[0].fields.f0 = 'talk';
  assert.equal(typeof planBoardStage(fixture(), expected, redirect), 'string');
});
