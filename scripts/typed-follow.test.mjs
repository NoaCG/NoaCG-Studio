// guards: src/control/typedFollow.ts, src/control/typedSend.ts
//
// A TYPED OGRAF GRAPHIC ON AIR FOLLOWS ITS BOUND VALUES (#1760), in Node: the follow sends the
// envelope the graphic aired again, with the tree's new typed values at its bound fields, whenever
// they differ from what it airs; never text, never the cue's unsent edits. Published, only the page
// whose own command last aired that graphic's typed data follows it. The browser walks are
// e2e/ograf-controls.spec.ts (unpublished) and e2e/configured/ograf-typed-data.spec.ts (a
// published source on the real log).

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { OGRAF_STANDARD, TYPED_VERSION, TYPED_READER, describeOgraf, readOgrafDeclared } = await import('../src/model/ografTyped.ts');
const { typedSendFor, typedOutputsFor } = await import('../src/control/typedSend.ts');
const { createTypedFollow } = await import('../src/control/typedFollow.ts');

const manifest = { id: 'stranger-score', name: 'Score', main: 'graphic.mjs', supportsRealTime: true, supportsNonRealTime: false, schema: { type: 'object', required: ['title'], properties: { title: { type: 'string' }, round: { type: 'integer', minimum: 0 } } } };
const declared = readOgrafDeclared({ v: 1, manifest });
const schema = describeOgraf(manifest).schema;
const envelope = (values) => ({ v: TYPED_VERSION, kind: 'values', standard: OGRAF_STANDARD.commit, schema, values });
const bindings = { Results: { round: 'match.round' } };
const joined = { showId: 's1', status: 'joined', peers: [{ kind: 'output', name: 'A', typed: TYPED_READER }] };

/** A page: its tree, what each graphic aired, its Presence, and the follow's sends and refusals.
 *  A send airs at once, as the page's own send does. */
function page({ published = false } = {}) {
  const follow = createTypedFollow();
  const sent = [];
  const refused = [];
  const state = { tree: { match: { round: 2 } }, treeRead: true, presence: joined, typedAired: { Results: envelope({ title: 'Final', round: 2 }) } };
  const pass = () =>
    follow.pass(
      {
        typedAired: state.typedAired,
        unpublished: !published,
        readable: !published || state.treeRead,
        decide: (graphic, aired) => typedSendFor({ typed: aired }, { declared, bindings: bindings[graphic], tree: state.tree, treeRead: state.treeRead, published: false, presence: joined, showId: 's1' }),
        outputs: () => typedOutputsFor({ published, presence: state.presence, showId: 's1' }),
      },
      {
        send: async (graphic, typed) => {
          sent.push({ graphic, typed });
          if (state.airsAtSend !== false) state.typedAired = { ...state.typedAired, [graphic]: typed };
          return state.leaves !== false;
        },
        refused: (graphic, reason) => refused.push(`${graphic}: ${reason}`),
      },
    );
  const mine = new Set();
  const hear = (msg, own) => {
    if (own) mine.add(msg);
    follow.heard([{ graphic: 'Results', msg }], (m) => mine.has(m));
  };
  return { state, pass, hear, sent, refused };
}

test('a moved bound number airs as a number in the aired envelope, once; air already holding it sends nothing', () => {
  const p = page();
  p.pass();
  assert.deepEqual(p.sent, [], 'air holds the tree');
  p.state.tree = { match: { round: 3 } };
  p.pass();
  p.pass();
  assert.equal(p.sent.length, 1, 'once: the send airs it');
  assert.equal(p.sent[0].graphic, 'Results');
  assert.deepEqual(p.sent[0].typed.values, { title: 'Final', round: 3 });
  assert.equal(typeof p.sent[0].typed.values.round, 'number');
  p.state.tree = { match: { round: 3 }, other: 1 };
  p.pass();
  assert.equal(p.sent.length, 1, 'an unbound part of the tree moving sends nothing');
});

test('the base is what the graphic airs, never its cue now; a tree that moved before the first look is caught up', () => {
  const p = page();
  p.state.typedAired = { Results: envelope({ title: 'Edited on air', round: 1 }) };
  p.pass();
  assert.deepEqual(p.sent.map((s) => s.typed.values), [{ title: 'Edited on air', round: 2 }]);
});

test('a value the schema refuses sends nothing and says so once per reason, then follows the next good value', () => {
  const p = page();
  p.state.tree = { match: { round: 'three' } };
  p.pass();
  p.pass();
  p.state.tree = { match: { round: 'four' } };
  p.pass();
  assert.deepEqual(p.sent, []);
  assert.equal(p.refused.length, 1);
  assert.match(p.refused[0], /^Results: round/);
  p.state.tree = { match: { round: 6 } };
  p.pass();
  assert.deepEqual(p.sent.map((s) => s.typed.values.round), [6]);
});

test('published: only the page whose own typed command last aired the graphic follows it', () => {
  const p = page({ published: true });
  p.state.tree = { match: { round: 4 } };
  p.pass();
  assert.deepEqual(p.sent, [], 'a page that opened after the Take follows nothing');
  p.hear({ t: 'update', data: {}, typed: envelope({ title: 'Final', round: 2 }) }, true);
  p.pass();
  assert.deepEqual(p.sent.map((s) => s.typed.values.round), [4], 'its own Take heard back: it follows, and catches up');
  // Another page's Update hands the graphic to that page.
  p.hear({ t: 'update', data: {}, typed: envelope({ title: 'Final', round: 4 }) }, false);
  p.state.tree = { match: { round: 5 } };
  p.pass();
  assert.equal(p.sent.length, 1);
  // A native or untyped command decides nothing.
  p.hear({ t: 'update', data: { f0: 'x' } }, true);
  p.pass();
  assert.equal(p.sent.length, 1);
});

test('published: outputs that cannot read typed data yet hold the follow, said once; it goes when they can', () => {
  const p = page({ published: true });
  p.hear({ t: 'update', data: {}, typed: envelope({ title: 'Final', round: 2 }) }, true);
  p.state.presence = { ...joined, status: 'joining' };
  p.pass();
  assert.deepEqual(p.refused, [], 'nothing moved: nothing to say');
  p.state.tree = { match: { round: 7 } };
  p.pass();
  p.pass();
  assert.deepEqual(p.refused, ['Results: Typed data waits until this page can see its outputs.']);
  assert.deepEqual(p.sent, []);
  p.state.presence = joined;
  p.pass();
  assert.deepEqual(p.sent.map((s) => s.typed.values.round), [7]);
  // A tree still loading is nothing to follow.
  p.state.treeRead = false;
  p.state.tree = {};
  p.pass();
  assert.equal(p.sent.length, 1);
});

test('published: a send that airs only at its echo is not sent again meanwhile; one that did not leave is tried again', async () => {
  const p = page({ published: true });
  p.hear({ t: 'update', data: {}, typed: envelope({ title: 'Final', round: 2 }) }, true);
  p.state.airsAtSend = false;
  p.state.tree = { match: { round: 3 } };
  p.pass();
  p.pass();
  assert.equal(p.sent.length, 1, 'in flight: the same values go once');
  p.state.typedAired = { Results: p.sent[0].typed };
  p.pass();
  assert.equal(p.sent.length, 1);
  p.state.leaves = false;
  p.state.tree = { match: { round: 4 } };
  p.pass();
  await new Promise((r) => setTimeout(r));
  p.pass();
  assert.deepEqual(p.sent.map((s) => s.typed.values.round), [3, 4, 4], 'a send that did not leave goes again');
});

test('published: a command heard again on its second road does not undo a newer hand-over', () => {
  const p = page({ published: true });
  const mineMsg = { t: 'update', data: {}, oid: 'a1', typed: envelope({ title: 'Final', round: 2 }) };
  p.hear(mineMsg, true);
  p.hear({ t: 'update', data: {}, oid: 'b1', typed: envelope({ title: 'Final', round: 2 }) }, false);
  p.hear({ ...mineMsg }, true); // the durable row of this page's own command, after the other's
  p.state.tree = { match: { round: 5 } };
  p.pass();
  assert.deepEqual(p.sent, [], 'the other page follows it now');
});
