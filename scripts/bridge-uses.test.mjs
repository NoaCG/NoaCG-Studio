// guards: src/control/bridgeUses.ts
import assert from 'node:assert/strict';
import test from 'node:test';
const { deviceCues, keptUses, usesOffered, vmixPossible } = await import('../src/control/bridgeUses.ts');

const current = { adapters: ['casparcg', 'ograf', 'vmix', 'obs'], features: ['osc', 'http', 'midi', 'companion', 'ograf-cues', 'data-file'] };

test('the list is what the Bridge says it can do', () => {
  assert.deepEqual(usesOffered(current, true), ['casparcg', 'obs', 'vmix', 'ograf', 'companion', 'devices', 'files']);
  assert.deepEqual(usesOffered(current, false), ['casparcg', 'obs', 'ograf', 'companion', 'devices', 'files']);
  // An older Bridge has the OGraf adapter without OGraf cues.
  assert.deepEqual(usesOffered({ adapters: ['casparcg', 'ograf'], features: ['state', 'servers'] }, true), ['casparcg']);
  assert.deepEqual(usesOffered(null, true), ['casparcg']);
  assert.deepEqual(deviceCues({ adapters: [], features: ['http'] }), ['HTTP']);
  assert.deepEqual(deviceCues(null), []);
});

test('a damaged saved choice is none', () => {
  assert.deepEqual(keptUses(['obs', 'casparcg', 'obs', 7, 'later']), ['casparcg', 'obs']);
  for (const bad of [undefined, null, 'obs', {}, [], ['later']]) assert.equal(keptUses(bad), undefined);
});

test('vMix is ruled out only on a system known to be another one', () => {
  assert.equal(vmixPossible('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140'), true);
  assert.equal(vmixPossible('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/140'), false);
  assert.equal(vmixPossible('Mozilla/5.0 (X11; Linux x86_64) Chrome/140'), false);
  assert.equal(vmixPossible('something else'), true);
});
