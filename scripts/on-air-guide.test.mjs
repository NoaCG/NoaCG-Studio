// guards: src/export/onAirGuide.ts, src/control/obsEventReceiver.ts, docs/BRIDGE.md
//
// THE `noacg` PAYLOAD AN OPERATOR COPIES (#761 step 4). GETTING-ON-AIR.md and docs/BRIDGE.md both
// print a Companion "Custom - Send Vendor Request" for the OBS event. An operator pastes it as is,
// so each one must parse and must be the envelope the graphic's OBS EVENT block accepts, and the
// guide may describe the event only in the package whose graphics carry that block (the overlay
// flavour, the one that also bundles the launcher).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { onAirGuideMd } from '../src/export/onAirGuide.ts';
import { OBS_EVENT_NAME, obsEventReceiverJs } from '../src/control/obsEventReceiver.ts';

const VOCABULARY = new Set(['update', 'play', 'stop', 'next', 'event', 'snap']);

/** The request data as the OBS module sends it: vendor obs-browser, request emit_event. */
function assertEnvelope(raw, where) {
  const data = JSON.parse(raw);
  assert.equal(data.event_name, OBS_EVENT_NAME, `${where}: event_name`);
  const e = data.event_data;
  assert.equal(e.v, 1, `${where}: v`);
  assert.equal(typeof e.graphic, 'string', `${where}: graphic`);
  assert.ok(Array.isArray(e.msgs) && e.msgs.length > 0, `${where}: msgs`);
  for (const m of e.msgs) assert.ok(VOCABULARY.has(m.t), `${where}: message ${m.t}`);
}

test('the overlay guide carries the OBS section with a payload the graphic accepts', () => {
  const guide = onAirGuideMd({ localController: true, controlPanel: 'controlpanel.html' });
  const at = guide.indexOf('## OBS: Bitfocus Companion or NoaCG Bridge');
  assert.ok(at > 0, 'the section is there');
  const section = guide.slice(at, guide.indexOf('\n## ', at + 1));
  assert.match(section, /\*\*Custom - Send Vendor Request\*\*/);
  assert.match(section, /\*\*vendorName:\*\* `obs-browser`/);
  assert.match(section, /\*\*requestType:\*\* `emit_event`/);
  // Where the operator finds the name: the meta the export writes and the Bridge reads.
  assert.match(section, /<meta name="noacg-graphic"/);
  assert.match(section, /Shutdown source\s+when not visible/);
  const payload = section.match(/^ {6}(\{"event_name".*\})$/m);
  assert.ok(payload, 'the request data is an indented code line');
  assertEnvelope(payload[1], 'GETTING-ON-AIR.md');
  // Each message the table names is one the block applies.
  for (const [, t] of section.matchAll(/^\| `\{"t": "(\w+)"/gm)) assert.ok(VOCABULARY.has(t), t);
  // The block the section describes listens for exactly this event name.
  assert.match(obsEventReceiverJs('Lower third'), new RegExp(`addEventListener\\(["']${OBS_EVENT_NAME}["']`));
  assert.ok(!/—/.test(section), 'no em dashes in the section');
});

test('a package whose graphics carry no OBS event block does not describe it', () => {
  for (const opts of [undefined, { controlPanel: 'controlpanel.html' }, { controlPanel: 'show_controlpanel.shtml', spxNotes: 'x' }]) {
    const guide = onAirGuideMd(opts);
    assert.ok(!guide.includes('emit_event'), JSON.stringify(opts));
    assert.ok(!guide.includes('noacg-graphic'), JSON.stringify(opts));
  }
});

test('docs/BRIDGE.md prints the same payload, and it parses', () => {
  const doc = readFileSync(new URL('../docs/BRIDGE.md', import.meta.url), 'utf8');
  const at = doc.indexOf('**The `noacg` payload, for Companion.**');
  assert.ok(at > 0, 'the payload section is there');
  const block = doc.slice(at).match(/```json\n\s*(\{.*\})\n\s*```/);
  assert.ok(block, 'a json block follows');
  assertEnvelope(block[1], 'docs/BRIDGE.md');
});
