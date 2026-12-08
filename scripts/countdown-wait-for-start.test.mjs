// guards: src/templates/behaviours/countdown.ts, src/templates/importedDesign/behaviour.ts
//
// A COUNTDOWN THAT WAITS FOR START (#785). The compiled behaviour, pure: with `manualStart` the
// clock group rests in `armed` and the entrance drops the `startClock` svg.ts appends, so the Take
// shows the full length and Start begins the count. Without it nothing changes: the entrance
// keeps `startClock`, the group rests in `running`, and the table carries no option key, so every
// countdown saved before keeps its bytes. The browser half is e2e/import-svg-behaviour.spec.ts.
//
//   node --test scripts/countdown-wait-for-start.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { rawSuffix } from './rolldown-raw.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = await rolldown({ input: path.join(root, 'src/templates/importedDesign/behaviour.ts'), platform: 'neutral', plugins: [rawSuffix], logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'esm', codeSplitting: false });
await bundle.close();
const { compileBinding } = await import(`data:text/javascript;base64,${Buffer.from(output[0].code, 'utf8').toString('base64')}`);

const fields = [{ field: 'f0', ftype: 'number', title: 'Clock', value: '5' }];
/** The data svg.ts hands the behaviour: its lifecycle calls already on the entrance and exit. */
const data = () => ({
  version: 2,
  steps: [
    { name: 'In', duration: 0.8, calls: [{ time: 0.8, call: 'startClock' }], layers: {} },
    { name: 'Out', duration: 0.4, calls: [{ time: 0, call: 'stopClock' }], layers: {} },
  ],
});
const compile = (options) => compileBinding(fields, { recipe: 'countdown', ...(options ? { options } : {}), fields: { clock: 0 }, layers: {} });
const calls = (behaviour) => behaviour.steps(data()).steps.map((s) => (s.calls ?? []).map((c) => c.call));
const clockInitial = (behaviour) => behaviour.type({ name: 'Timer', fields: [] }).machine.parallel.find((g) => g.id === 'clock').initial;

test('a countdown that waits for Start rests armed and its entrance does not start the clock', () => {
  const held = compile({ manualStart: true });
  const [entrance, exit] = calls(held);
  assert.ok(entrance.includes('noacgClockReset'), 'the entrance still shows the full length');
  assert.ok(!entrance.includes('startClock'), 'the Take does not start the count');
  assert.ok(exit.includes('stopClock'), 'Out still stops it');
  assert.equal(clockInitial(held), 'armed');
  assert.match(held.js(1), /"manualStart":\s*true/);
});

test('a countdown that did not choose it starts on the Take and emits no option key', () => {
  const plain = compile();
  assert.ok(calls(plain)[0].includes('startClock'));
  assert.equal(clockInitial(plain), 'running');
  assert.doesNotMatch(plain.js(1), /manualStart/);
  assert.equal(plain.js(1), compile({}).js(1), 'an empty option set compiles exactly as none');
});
