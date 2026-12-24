// guards: src/model/showOpen.ts, cli/src/showRows.ts
// What is still open in a delivered show (docs/work-specs/agent-whole-show/spec.md O1, AC-8): each entry goes
// when its cause does, and the command says what the production page says of the same delivery.
import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { showOpen } = await import('../src/model/showOpen.ts');
const { deliveredProduction } = await import('../src/model/productionDelivery.ts');
const { readShowRow } = await import('../src/model/deliveredCues.ts');
const { readLocked } = await import('../src/model/controlCue.ts');
const { leftToDo } = await import('../cli/src/showRows.ts');

const devices = [{ name: 'Desk' }, { name: 'Sound', host: '10.0.0.2' }, { name: 'Unused' }];
const raw = [
  { label: 'Lights', osc: { device: 'Desk', address: '/go' } },
  { label: 'Lights off', osc: { device: 'Desk', address: '/off' } },
  { label: 'Fade', osc: { device: 'Sound', address: '/fade' } },
  { label: 'Sting', midi: { type: 'note-on', channel: 1, data1: 60 } },
  { label: 'Film', clip: { name: 'Film' } },
];
let n = 0;
const show = deliveredProduction({
  id: 'p', at: '2026-12-24T10:00:00.000Z', mintId: () => `id-${++n}`, graphics: [],
  request: { name: 'Gala', devices, cues: raw.map((r) => ({ label: r.label, ...readShowRow(r, devices) })) },
});
const labels = (ids) => ids.map((id) => show.cues.find((c) => c.id === id).label);

test('the page and the command name the same open work', () => {
  const open = showOpen(show.cues, show.oscDestinations);
  assert.deepEqual(labels(open.locked), ['Lights', 'Lights off', 'Fade', 'Sting']);
  assert.deepEqual(labels(open.files), ['Film']);
  assert.deepEqual(open.devices.map((d) => [d.name, ...labels([d.cueId])]), [['Desk', 'Lights']]);
  assert.deepEqual(labels(open.outputs), ['Sting']);
  const said = leftToDo({ cues: raw, devices, sheets: [{ name: 'results' }] });
  assert.equal(said.length, 5);
  for (const [i, part] of [/^4 cues are locked/, /^1 cue waits/, /MIDI output of 1 cue/, /address of "Desk" in/, /reads "results"/].entries()) assert.match(said[i], part);
});

test('each entry goes when its cause does, and a cue a person made is never in it', () => {
  const at = show.oscDestinations.map((d) => ({ ...d, host: d.host || '10.0.0.3' }));
  assert.deepEqual(showOpen(show.cues, at).devices, []);
  const done = show.cues.map((c) => ({ ...c, control: readLocked(c.control)?.message ?? { v: 1, kind: 'playout' } }));
  assert.deepEqual(showOpen(done, show.oscDestinations), { locked: [], files: [], devices: [], outputs: [] });
  assert.deepEqual(showOpen(undefined, undefined), { locked: [], files: [], devices: [], outputs: [] });
  assert.deepEqual(leftToDo({ cues: [{ graphic: 'Strap', label: 'Anna' }], devices }), []);
});
