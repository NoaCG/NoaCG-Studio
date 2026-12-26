// guards: src/export/controllerPins.ts, src/export/showExport.ts, src/control/productionControllerHtml.ts
//
// THE EXPORTED CONTROLLER'S PIN STRIP (docs/work-specs/show-control-surfaces/spec.md AC-7): the
// export's pin list keeps pin order, draws a chip only for a pinned cue the controller airs, and
// names everything else it cannot honour once, never redirected; with nothing pinned the controller
// carries no strip at all (D4). The chips' presses are e2e/exports.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const { controllerPins } = await import('../src/export/controllerPins.ts');
const { withPinnedItem } = await import('../src/model/profile.ts');

const bundle = await rolldown({ input: fileURLToPath(new URL('../src/control/productionControllerHtml.ts', import.meta.url)), platform: 'neutral', logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm' });
const { renderProductionControllerHtml } = await import(`data:text/javascript;base64,${Buffer.from(output[0].code).toString('base64')}`);

const cues = [
  { id: 'sponsor', sourceId: 'g1', label: 'Sponsor', values: {} },
  { id: 'count', sourceId: 'g2', label: 'Count bug', values: {}, selection: { v: 1, recipe: 'r', key: [1] } },
  { id: 'typed', sourceId: 'g1', label: 'Typed strap', values: {}, typed: {} },
  { id: 'clip', sourceId: 'p1', label: 'Opener clip', values: {}, source: 'playout' },
  { id: 'osc', sourceId: '', label: 'Lights', values: {}, source: 'control' },
  { id: 'orphan', sourceId: 'gone', label: 'Old strap', values: {} },
  { id: 'title', sourceId: 'g1', label: 'Title', values: {} },
];
const folders = [{ id: 'f1', name: 'Results', mode: 'together' }];
const pinned = (items) => items.reduce((p, item) => withPinnedItem(p, item, true), undefined);
const emitted = new Set(['sponsor', 'title']);

test('a pinned cue the controller airs is a chip; a folder and a live candidate are named as left out', () => {
  const profile = pinned([
    { kind: 'folder', id: 'f1' },
    { kind: 'cue', id: 'sponsor' },
    { kind: 'cue', id: 'count' },
  ]);
  assert.deepEqual(controllerPins(profile, cues, folders, emitted), {
    pinCues: ['sponsor'],
    pinsLeftOut: [
      { name: 'Results', why: 'folder' },
      { name: 'Count bug', why: 'live candidate' },
    ],
  });
});

test('chips keep pin order, every other cue says its own reason, and a gone target is dropped', () => {
  const profile = pinned([
    { kind: 'cue', id: 'title' },
    { kind: 'cue', id: 'typed' },
    { kind: 'cue', id: 'deleted' },
    { kind: 'cue', id: 'clip' },
    { kind: 'folder', id: 'removed' },
    { kind: 'cue', id: 'osc' },
    { kind: 'cue', id: 'orphan' },
    { kind: 'cue', id: 'sponsor' },
  ]);
  assert.deepEqual(controllerPins(profile, cues, folders, emitted), {
    pinCues: ['title', 'sponsor'],
    pinsLeftOut: [
      { name: 'Typed strap', why: 'typed data' },
      { name: 'Opener clip', why: 'server cue' },
      { name: 'Lights', why: 'control cue' },
      { name: 'Old strap', why: 'graphic missing' },
    ],
  });
});

test('nothing pinned, or a profile from a newer build, gives the controller nothing', () => {
  assert.deepEqual(controllerPins(undefined, cues, folders, emitted), {});
  assert.deepEqual(controllerPins({ ...pinned([{ kind: 'cue', id: 'sponsor' }]), v: 2 }, cues, folders, emitted), {});
});

const payload = (over = {}) => ({ show: 'Night', graphics: [], cues: [{ id: 'sponsor', label: 'Sponsor', graphic: 'Sponsor', values: {}, note: '' }], width: 1920, height: 1080, ...over });

test('the controller draws the strip and the one left-out line only when something is pinned (D4)', () => {
  const bare = renderProductionControllerHtml(payload());
  assert.doesNotMatch(bare, /data-testid="pin-strip"/);
  assert.doesNotMatch(bare, /data-testid="pin-left-out"/);

  const html = renderProductionControllerHtml(payload({ pinCues: ['sponsor'], pinsLeftOut: [{ name: 'Results <A>', why: 'folder' }, { name: 'Count bug', why: 'live candidate' }] }));
  assert.match(html, /<div class="pin-strip" id="pin-strip" data-testid="pin-strip"><\/div>/);
  assert.match(html, /<p class="pin-left-out" data-testid="pin-left-out">Left out here: Results &lt;A&gt; \(folder\), Count bug \(live candidate\)\.<\/p>/);
  assert.equal(html.match(/data-testid="pin-left-out"/g).length, 1, 'said once');
  assert.ok(html.indexOf('id="pin-strip"') < html.indexOf('id="live-stack"'), 'the strip tops the control area');

  // Every pin left out: the line alone, no empty strip.
  const leftOnly = renderProductionControllerHtml(payload({ pinsLeftOut: [{ name: 'Results', why: 'folder' }] }));
  assert.doesNotMatch(leftOnly, /data-testid="pin-strip"/);
  assert.match(leftOnly, /data-testid="pin-left-out"/);
});

test('the exported controller replaces on one layer, never across OBS scenes, by the names it knows (#4554)', async () => {
  const { controllerReplaces } = await import('../src/export/controllerPins.ts');
  const g = (pool, layer) => ({ name: `T ${pool}`, pool, layer });
  const graphics = [g('A', 5), g('B', 5), g('C', 5), g('D', 6)];
  assert.deepEqual(controllerReplaces(graphics, []), [['T B', 'T C'], ['T A', 'T C'], ['T A', 'T B'], []]);
  const scenes = [{ id: 's', graphics: ['A', 'C'] }, { id: 't', graphics: ['B'] }];
  assert.deepEqual(controllerReplaces(graphics, scenes), [['T C'], [], ['T A'], []]);
});
