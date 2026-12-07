// guards: src/control/typedFollow.ts, src/control/typedSend.ts
//
// A TYPED OGRAF GRAPHIC ON AIR FOLLOWS ITS BOUND VALUES (#1760), in Node: the follow sends the
// envelope the graphic aired again, with the tree's new typed values at its bound fields, only when
// the tree moved there; never text, never the cue's unsent edits, never an older tree back. The
// browser walk is e2e/ograf-controls.spec.ts (unpublished) and e2e/configured/ograf-typed-data.spec.ts
// (a published source on the real log).

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { OGRAF_STANDARD, TYPED_VERSION, TYPED_READER, describeOgraf, readOgrafDeclared } = await import('../src/model/ografTyped.ts');
const { typedSendFor, typedBoundValues } = await import('../src/control/typedSend.ts');
const { createTypedFollow } = await import('../src/control/typedFollow.ts');

const stranger = { id: 'stranger-score', name: 'Score', main: 'graphic.mjs', supportsRealTime: true, supportsNonRealTime: false, schema: { type: 'object', required: ['title'], properties: { title: { type: 'string' }, round: { type: 'integer', minimum: 0 } } } };
const declared = readOgrafDeclared({ v: 1, manifest: stranger });
const schema = describeOgraf(stranger).schema;
const envelope = (values) => ({ v: TYPED_VERSION, kind: 'values', standard: OGRAF_STANDARD.commit, schema, values });
const bindings = { Results: { round: 'match.round' } };
const presence = { showId: 's1', status: 'joined', peers: [{ kind: 'output', name: 'A', typed: TYPED_READER }] };

/** A page: its tree, what each graphic aired, and the follow's sends and refusals. */
function page({ published = false } = {}) {
  const follow = createTypedFollow();
  const sent = [];
  const refused = [];
  const state = { tree: { match: { round: 2 } }, treeRead: true, typedAired: { Results: envelope({ title: 'Final', round: 2 }) } };
  const pass = () =>
    follow.pass(
      {
        typedAired: state.typedAired,
        readable: !published || state.treeRead,
        boundOf: (graphic) => typedBoundValues(declared, bindings[graphic], state.tree),
        decide: (graphic, aired) => typedSendFor({ typed: aired }, { declared, bindings: bindings[graphic], tree: state.tree, treeRead: state.treeRead, published, presence, showId: 's1' }),
      },
      { send: (graphic, typed) => sent.push({ graphic, typed }), refused: (graphic, reason) => refused.push(`${graphic}: ${reason}`) },
    );
  return { state, pass, sent, refused };
}

test('a moved bound number airs as a number in the aired envelope; the first look and an unmoved tree send nothing', () => {
  const p = page();
  p.pass();
  assert.deepEqual(p.sent, [], 'the first look is the baseline: its Take carried that tree');
  p.state.tree = { match: { round: 3 } };
  p.pass();
  assert.equal(p.sent.length, 1);
  assert.equal(p.sent[0].graphic, 'Results');
  assert.deepEqual(p.sent[0].typed.values, { title: 'Final', round: 3 });
  assert.equal(typeof p.sent[0].typed.values.round, 'number');
  // The same tree again (another render) sends nothing more.
  p.state.tree = { match: { round: 3 } };
  p.pass();
  assert.equal(p.sent.length, 1);
  // An unbound part of the tree moving sends nothing.
  p.state.tree = { match: { round: 3 }, other: 1 };
  p.pass();
  assert.equal(p.sent.length, 1);
});

test('the base is what the graphic aired, never its cue now; air already holding the values sends nothing', () => {
  const p = page();
  p.pass();
  // Another page's follow was heard first: air holds round 4 already.
  p.state.typedAired = { Results: envelope({ title: 'Final', round: 4 }) };
  p.state.tree = { match: { round: 4 } };
  p.pass();
  assert.deepEqual(p.sent, []);
  // A page whose tree is older than what it heard does not send it back: only a tree move sends.
  p.state.typedAired = { Results: envelope({ title: 'Final', round: 5 }) };
  p.pass();
  assert.deepEqual(p.sent, []);
});

test('a value the schema refuses sends nothing and says so once; a graphic off air is forgotten', () => {
  const p = page();
  p.pass();
  p.state.tree = { match: { round: 'three' } };
  p.pass();
  p.state.tree = { match: { round: 'four' } };
  p.pass();
  assert.deepEqual(p.sent, []);
  assert.equal(p.refused.length, 1);
  assert.match(p.refused[0], /^Results: round/);
  p.state.tree = { match: { round: 6 } };
  p.pass();
  assert.deepEqual(p.sent.map((s) => s.typed.values.round), [6]);
  // Off air: the next Take sets a new baseline, nothing is sent on the first look.
  p.state.typedAired = {};
  p.pass();
  p.state.typedAired = { Results: envelope({ title: 'Final', round: 6 }) };
  p.state.tree = { match: { round: 8 } };
  p.pass();
  assert.equal(p.sent.length, 1);
});

test('a published tree still loading is no change', () => {
  const p = page({ published: true });
  p.state.treeRead = false;
  p.state.tree = {};
  p.pass();
  p.state.treeRead = true;
  p.state.tree = { match: { round: 2 } };
  p.pass();
  assert.deepEqual(p.sent, [], 'the first readable tree is the baseline');
  p.state.tree = { match: { round: 9 } };
  p.pass();
  assert.deepEqual(p.sent.map((s) => s.typed.values.round), [9]);
});

test('only declared fields count as bound', () => {
  assert.equal(typedBoundValues(declared, { f9: 'x' }, { x: 1 }), null);
  assert.equal(typedBoundValues({ status: 'absent' }, { round: 'x' }, { x: 1 }), null);
  assert.deepEqual(typedBoundValues(declared, { round: 'm.r', f9: 'x' }, { m: { r: 1 } }), { round: 1 });
});
