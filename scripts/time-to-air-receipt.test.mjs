// The receipt's counting (AC-1 and AC-3 of docs/work-specs/describe-to-on-air/spec.md).
import assert from 'node:assert/strict';
import test from 'node:test';

import { actionsToAir, formatReceipt, startWalk, verdict } from './time-to-air-receipt.mjs';

/** A clock that only moves when a leg says so. */
function clock() {
  let at = 1_000;
  return { now: () => at, pass: (ms) => { at += ms; } };
}

/** A walk to air whose person does `extra` more things than the four the spec allows. */
async function toAir(extra = 0) {
  const time = clock();
  const run = startWalk('Agent', time.now);
  const act = (name, who, ms, ...kinds) => run.leg(name, who, (did) => { kinds.forEach(did); time.pass(ms); });
  await act('Save', 'agent', 7_000, 'command');
  await act('Sign in', 'person', 1_000, 'click');
  run.delivered();
  await act('Open the production', 'person', 2_000, 'link');
  for (let i = 0; i < extra; i++) await act(`Extra ${i}`, 'person', 500, 'click');
  await act('Publish', 'person', 1_000, 'click');
  await act('Add the output', 'person', 3_000, 'click', 'click', 'field');
  await act('The output settles', 'wait', 1_500);
  await act('Take', 'person', 500, 'click');
  run.readable();
  return run.walk;
}

test('an action is what a person does after the delivery; waits and earlier legs are not', async () => {
  const walk = await toAir();
  assert.deepEqual(actionsToAir(walk).map((leg) => leg.name), ['Open the production', 'Publish', 'Add the output', 'Take']);
  assert.equal(verdict([walk]), 'ok');
});

test('one more thing to press is over the limit, and the worst walk decides', async () => {
  assert.equal(verdict([await toAir(), await toAir(1)]), 'over');
});

test('the receipt prints each leg, the time from the delivery and the clicks inside an action', async () => {
  const text = formatReceipt({ Deployment: 'https://example.test', CLI: '1.2.3' }, [await toAir(), await toAir(1)]);
  assert.match(text, /^Deployment: https:\/\/example\.test$/m);
  assert.match(text, /^CLI: 1\.2\.3$/m);
  assert.match(text, /person\s+Add the output\s+3\.0 s\s+2 clicks, 1 typed field$/m);
  assert.match(text, /wait\s+The output settles\s+1\.5 s$/m);
  assert.match(text, /readable frame: 8\.0 s, 4 actions \(1 opened link, 4 clicks, 1 typed field\)/);
  assert.match(text, /At most 4 actions: yes/);
  assert.match(text, /readable frame: 8\.5 s, 5 actions/);
  assert.match(text, /At most 4 actions: NO/);
});

test('a walk that stops says where and why, keeps its legs, and is never a pass', async () => {
  const time = clock();
  const run = startWalk('App', time.now);
  run.delivered();
  await assert.rejects(run.leg('Publish', 'person', (did) => {
    did('click');
    time.pass(60_000);
    throw new Error('no answer');
  }));
  assert.equal(actionsToAir(run.walk), null);
  assert.equal(verdict([await toAir(), run.walk]), 'incomplete');
  assert.equal(verdict([]), 'incomplete');
  assert.match(formatReceipt({}, [run.walk]), /Publish\s+60\.0 s\s+1 click[\s\S]*STOPPED at "Publish": no answer/);
});

test('a wait that presses something is refused, so a press cannot hide in one', async () => {
  const run = startWalk('App');
  await assert.rejects(run.leg('Settle', 'wait', (did) => did('click')), /is a wait/);
});

test('a failure outside the roads is on the receipt too', async () => {
  assert.match(formatReceipt({}, [await toAir()], ['Cleanup: 1 production left']), /^PROBLEM: Cleanup: 1 production left$/m);
});
