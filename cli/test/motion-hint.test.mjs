// The hint about a cheap-looking entrance (cli/src/motionHint.ts): when it speaks, and above all when it does not.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { motionHint } from '../dist/motionHint.js';

const LINE = { ftype: 'textfield' };
const move = (prop, from, to, start, end, ease) => ({ [prop]: [{ time: start, value: from }, { time: end, value: to, ...(ease && { ease }) }] });
/** A graphic with these layers in its first step. */
const graphic = (layers, { step = {}, fields = [LINE, LINE], css = '', ...rest } = {}) => ({
  js: `// <<<ANIMATION\nvar NOACG_ANIM = ${JSON.stringify({ root: '#stage', speed: 1, steps: [{ name: 'In', duration: 1, ease: 'power3.out', layers, ...step }, { name: 'Out', duration: 0.4, ease: 'power2.in', layers: {} }] })};\n// ANIMATION>>>`,
  css, fields, ...rest,
});
const fades = { '#panel': move('opacity', 0, 1, 0, 0.4), '#name': move('opacity', 0, 1, 0, 0.4) };
const block = { '#panel': move('x', -400, 0, 0, 0.5), '#name': { ...move('x', -80, 0, 0, 0.5), ...move('opacity', 0, 1, 0, 0.5) } };

test('it names what looks cheap, in one line, and says how to be left alone', () => {
  assert.match(motionHint(graphic(fades)), /^Motion: +a hint, not a fault: everything only fades in, at the same moment\./);
  assert.match(motionHint(graphic(block)), /everything arrives as one block/);
  const even = { '#panel': move('x', -400, 0, 0, 0.5, 'none'), '#name': move('y', 40, 0, 0.3, 0.8, 'linear') };
  assert.match(motionHint(graphic(even)), /one even speed/);
  for (const layers of [fades, block, even]) {
    const line = motionHint(graphic(layers));
    assert.ok(!line.includes('\n'));
    assert.match(line, /write "motion: quiet" in a comment of its stylesheet/);
  }
});

test('a graphic that is meant to be quiet says so once', () => {
  for (const css of ['/* motion: quiet */', '/* motion : quiet */', '/* Look: calm.\n   Motion: still, as the show asked */\n.a{}']) assert.equal(motionHint(graphic(fades, { css })), null);
  // Only a comment counts, and only one that says it.
  for (const css of ['.motion{color:red}', '/* emotion: quietly */', '/* honours prefers-reduced-motion: still image */', '/* motion: lively */ .quiet{}', '/* a */ .x{--motion: quiet} /* b */']) assert.ok(motionHint(graphic(fades, { css })), css);
});

test('it is silent when the parts take turns, and when nothing moves', () => {
  assert.equal(motionHint(graphic({ '#panel': move('opacity', 0, 1, 0, 0.4), '#name': move('opacity', 0, 1, 0.2, 0.6) })), null);
  assert.equal(motionHint(graphic({ '#panel': move('x', -400, 0, 0, 0.5), '#name': move('x', -80, 0, 0.12, 0.6) })), null);
  // Same start, but the words land after the panel.
  assert.equal(motionHint(graphic({ '#panel': move('x', -400, 0, 0, 0.4), '#name': move('x', -80, 0, 0, 0.7) })), null);
  assert.equal(motionHint(graphic({})), null);
  assert.equal(motionHint(graphic({ '#panel': move('opacity', 1, 1, 0, 0.4) })), null);
});

test('it is silent where the animation data cannot tell', () => {
  const quiet = {
    'a mark, a clock or a list, with too few lines to put in an order': graphic(fades, { fields: [LINE, { ftype: 'number' }] }),
    'a stinger': graphic(block, { type: 'transition' }),
    'a builder of its own that moves it': graphic(fades, { step: { dynamics: [{ time: 0, target: '#row' }] } }),
    'a call of its own that may move it': graphic(block, { step: { calls: [{ time: 0.2, call: 'typeName' }] } }),
    'parts that appear in turn through spans': graphic(block, { step: { spans: { '#name': [{ start: 0.7, end: null }] } } }),
    'a loop': graphic(fades, { step: { loops: { '#panel': { opacity: {} }, '#name': { opacity: {} } } } }),
    'an entrance with a style of its own': { ...graphic(fades), js: graphic(fades).js.replace('"root"', '"machine":{"groups":[{"transitions":[{"event":"play","style":"wipe"}]}]},"root"') },
    'no animation data': { js: 'function play(){}', css: '', fields: [LINE, LINE] },
    'data that is not strict JSON': { js: "var NOACG_ANIM = { steps: [ x ] };", css: '', fields: [LINE, LINE] },
  };
  for (const [what, template] of Object.entries(quiet)) assert.equal(motionHint(template), null, what);
});

test('even speed is right for a countdown bar, a drift and a curve drawn with keys', () => {
  const inTurn = { '#name': move('opacity', 0, 1, 0, 0.4), '#title': move('opacity', 0, 1, 0.2, 0.6) };
  assert.equal(motionHint(graphic({ ...inTurn, '#bar': move('scaleX', 1, 0, 0, 10, 'none') })), null);
  assert.equal(motionHint(graphic({ ...inTurn, '#ground': move('scale', 1, 1.08, 0, 8, 'none') })), null);
  assert.equal(motionHint(graphic({ '#bar': move('scaleX', 1, 0, 0, 10, 'none') })), null);
  // They hide nothing about the entrance beside them.
  const bar = { '#bar': move('scaleX', 1, 0, 0, 10, 'none') };
  assert.match(motionHint(graphic({ '#panel': move('x', -400, 0, 0, 0.5, 'none'), '#name': move('x', -400, 0, 0, 0.5, 'none'), ...bar })), /one even speed/);
  assert.match(motionHint(graphic({ ...fades, ...bar })), /only fades in/);
  // A long move that slows down is the entrance.
  assert.equal(motionHint(graphic({ ...fades, '#panel': move('x', -400, 0, 0, 2) })), null);
  const curve = { x: [[0, -400], [0.1, -150], [0.2, -50], [0.35, -10], [0.5, 0]].map(([time, value]) => ({ time, value, ease: 'none' })) };
  assert.equal(motionHint(graphic({ ...inTurn, '#panel': curve })), null);
});

test('a cut is no fade, and moments are counted in seconds on air', () => {
  assert.equal(motionHint(graphic({ '#panel': move('opacity', 0, 1, 0, 0), '#name': move('opacity', 0, 1, 0, 0) })), null);
  const near = graphic({ '#panel': move('x', -400, 0, 0, 0.5), '#name': move('x', -80, 0, 0.04, 0.54) });
  assert.match(motionHint(near), /one block/);
  assert.equal(motionHint({ ...near, js: near.js.replace('"speed":1', '"speed":0.25') }), null);
});

test('broken animation data is left to the validator, which says what is wrong with it', () => {
  const machine = (transitions) => ({ ...graphic(fades), js: graphic(fades).js.replace('"root"', `"machine":{"groups":[{"transitions":${transitions}}]},"root"`) });
  for (const template of [machine('{}'), machine('[null]'), graphic({ ...fades, '#name': null }), graphic({ ...fades, '#name': { opacity: [null, { time: 1, value: 1 }] } })]) assert.doesNotThrow(() => motionHint(template));
});
