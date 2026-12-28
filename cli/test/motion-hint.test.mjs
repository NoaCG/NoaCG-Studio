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
  for (const css of ['/* motion: quiet */', '/* Look: calm.\n   Motion: still, as the show asked */\n.a{}']) assert.equal(motionHint(graphic(fades, { css })), null);
  // Only a comment counts, and only one that says it.
  for (const css of ['.motion{color:red}', '/* emotion: quietly */', '/* motion: lively */ .quiet{}', '/* a */ .x{--motion: quiet} /* b */']) assert.ok(motionHint(graphic(fades, { css })), css);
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
    'no animation data': { js: 'function play(){}', css: '', fields: [LINE, LINE] },
    'data that is not strict JSON': { js: "var NOACG_ANIM = { steps: [ x ] };", css: '', fields: [LINE, LINE] },
  };
  for (const [what, template] of Object.entries(quiet)) assert.equal(motionHint(template), null, what);
});
