// guards: src/blocks/paints.ts, src/model/paintNames.ts, src/assets/colourUpdate.ts, src/control/localReceiver.ts, src/model/adjust.ts, src/control/cueAdjust.ts, src/output/stage.ts, src/preview/composeDocument.ts
//
// THE COLORS OF AN IMPORTED DRAWING (docs/work-specs/cue-colors/spec.md, phase 1, R1 to R14): which values get a
// name and which never do, what a mask keeps, that a name comes off again to the same bytes, what the record
// and the wire take, and when an Update that only changes a color leaves the graphic's update() alone.
// The whole SVG corpus goes through the names in scripts/svg-import-passes.test.mjs; the pages an export
// writes are in e2e/playout-adjust-documents.spec.ts.

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import './lib/tsResolve.mjs';
import { withBundledPage } from './catalog-emit.mjs';

const N = await import('../src/model/paintNames.ts');
const P = await import('../src/blocks/paints.ts');
const A = await import('../src/control/cueAdjust.ts');
const adjust = await import('../src/model/adjust.ts');
const { COLOUR_UPDATE_JS } = await import('../src/assets/colourUpdate.ts');
const { importHtmlTemplate } = await import('../src/model/importTemplate.ts');
const { localReceiverJs } = await import('../src/control/localReceiver.ts');

const JS = 'function fitSvgText() {}\nfunction update() {}';
const svg = (body) => `<div><svg viewBox="0 0 100 100">${body}</svg></div>`;
/** A graphic, and the same with its colors named. */
const named = ({ css = '', html = svg(''), js = JS }) => P.namePaints({ css, html, js });
const cssOf = (css) => named({ css }).css.split('\n/* The drawing')[0];

describe('a written color', () => {
  test('is read as the browser reads it: every name, hex, rgb() and hsl()', () => {
    for (const [word, [r, g, b]] of Object.entries(createRequire(import.meta.url)('color-name'))) assert.deepEqual(N.readColour(word), { r, g, b, a: 1 }, word);
    for (const [written, plain] of [
      ['#E4002B', '#e4002b'], ['#fff', '#ffffff'], ['#0008', 'rgba(0, 0, 0, 0.533)'], ['RED', '#ff0000'],
      ['rgb(228, 0, 43)', '#e4002b'], ['rgb(228 0 43 / 50%)', 'rgba(228, 0, 43, 0.5)'], ['rgba(100%, 0%, 0%, .25)', 'rgba(255, 0, 0, 0.25)'],
      ['hsl(0, 100%, 50%)', '#ff0000'], ['hsla(120deg 100% 25% / 1)', '#008000'], ['rgb(300, -5, 0)', '#ff0000'],
    ]) assert.equal(N.plainColour(written), plain, written);
    for (const no of ['', 'none', 'inherit', 'currentColor', 'transparent', '#12', '#12345', 'rgb(1, 2)', 'rgb(1 2, 3)', 'rgb(10%, 2, 3)', 'oklch(0.5 0.2 20)', 'color-mix(in srgb, red, blue)', 'hsl(0, 100, 50)', 'url(#g)', 'var(--accent)', 'constructor']) assert.equal(N.plainColour(no), null, no);
  });

  test('gives its own name, in letters an exported package takes', () => {
    const name = `paint-${N.colourLetters(N.readColour('#E4002B'))}`;
    assert.equal(name, 'paint-ekggib');
    assert.notEqual(N.colourLetters(N.readColour('rgba(0,0,0,.5)')), N.colourLetters(N.readColour('rgba(0,0,0,.25)')), 'two alphas of one color are two colors');
    for (const one of [name, `ink-${N.colourLetters(N.readColour('rgba(12, 34, 56, 0.5)'))}`]) {
      assert.match(one, /^[a-z][a-z-]{0,40}$/, 'control/appearanceRuntime.ts varsReadable, in every package out there');
      assert.ok(N.isPaintVar(one) && N.isColourVar(one));
    }
    for (const no of ['paint-', 'paint-ekggi', 'paint-ekggibz', 'paint-E4002B', 'paint-e4002b', 'font-heading', 'paint-ekggibx']) assert.ok(!N.isPaintVar(no), no);
  });
});

describe('what gets a name', () => {
  test('a text takes its own, a shape its own, and the color written stays in the text', () => {
    const out = named({ css: '.a { fill: #E4002B; stroke:#fff !important }', html: svg('<rect fill="white"/><text style="fill:#FFF; font-size: 3px">x</text>') });
    assert.ok(out.css.startsWith('.a { fill: var(--paint-ekggib, #E4002B); stroke:var(--paint-ffffff, #fff) !important }'));
    assert.ok(out.html.includes('<rect fill="var(--paint-ffffff, white)"/><text style="fill:var(--paint-ffffff, #FFF); font-size: 3px">x</text>'));
    assert.ok(out.css.includes('text, tspan, textPath { --paint-ekggib: var(--ink-ekggib); --paint-ffffff: var(--ink-ffffff); }'));
  });

  test('a value is named only where every part of it is known', () => {
    for (const [css, want] of [
      ['a{color:red}', 'a{color:var(--ink-ffgggg, red)}'],
      ['a{border:2px solid #111}', 'a{border:2px solid var(--paint-hhhhhh, #111)}'],
      ['a{border-color:#111 transparent}', 'a{border-color:var(--paint-hhhhhh, #111) transparent}'],
      ['a{background:url("x.png") no-repeat center / cover, #222}', 'a{background:url("x.png") no-repeat center / cover, var(--paint-iiiiii, #222)}'],
      ['a{background-image:linear-gradient(90deg, #111 0%, 50%, rgba(0, 0, 0, .5) 100%)}', 'a{background-image:linear-gradient(90deg, var(--paint-hhhhhh, #111) 0%, 50%, var(--paint-ggggggog, rgba(0, 0, 0, .5)) 100%)}'],
      ['@media print{@supports (fill: red){a{fill:red}}}', '@media print{@supports (fill: red){a{fill:var(--paint-ffgggg, red)}}}'],
      ['@keyframes k{from{fill:#111}50%{fill:#222}}', '@keyframes k{from{fill:var(--paint-hhhhhh, #111)}50%{fill:var(--paint-iiiiii, #222)}}'],
      ['/* fill:red; */ a{/* { */fill:red}', '/* fill:red; */ a{/* { */fill:var(--paint-ffgggg, red)}'],
      ['@import url(a;b.css); a{fill:red}', '@import url(a;b.css); a{fill:var(--paint-ffgggg, red)}'],
    ]) assert.equal(cssOf(css), want);
    // Left as written beside one that is named, so the graphic itself is not what is left alone.
    for (const css of [
      'a{fill:#111;fill:color(display-p3 1 0 0)}', 'a{fill:url(#g) red}', 'a{background:linear-gradient(in oklch, #111, #222)}', 'a{background:conic-gradient(#111, #222)}',
      'a{background:#111, #222}', 'a{background:linear-gradient(#111)}', 'a{background:linear-gradient(#111, 20%, 30%, #222)}', 'a{border:2px solid wavy #111}', 'a{box-shadow:0 0 2px #111}',
      'a{filter:drop-shadow(0 0 2px #111)}', 'a{--fill:#111}', 'a{fill:transparent}', 'a{fill:#11111100}', 'a{fill:var(--accent, #111)}', 'a{fill:#111/**/}', 'a{content:"fill:#111"}',
      '@font-face{font-family:x;src:url(#111)}', '@page{color:#111}',
    ]) {
      const only = css.replace('fill:#111;fill:color', 'fill:var(--paint-hhhhhh, #111);fill:color');
      assert.equal(cssOf(`${css} b{fill:#abc}`), `${only} b{fill:var(--paint-aabbcc, #abc)}`, css);
    }
  });

  test('in the markup: paint attributes inside an <svg>, style attributes and <style>, and nothing else', () => {
    const html = '<!-- <rect fill="red"/> --><font color="red">x</font><script>var s = \'<rect fill="red"/>\';</script><svg><!-- fill="red" --><style><![CDATA[.a{fill:red}]]></style><g data-fill="red" fill=red stroke=\'red\'><image href="data:,fill=red"/></g></svg><p style="color:red">y</p><font color="red">z</font>';
    assert.equal(named({ html }).html, '<!-- <rect fill="red"/> --><font color="red">x</font><script>var s = \'<rect fill="red"/>\';</script><svg><!-- fill="red" --><style><![CDATA[.a{fill:var(--paint-ffgggg, red)}]]></style><g data-fill="red" fill="var(--paint-ffgggg, red)" stroke=\'var(--paint-ffgggg, red)\'><image href="data:,fill=red"/></g></svg><p style="color:var(--ink-ffgggg, red)">y</p><font color="red">z</font>');
    // An entity may be a quote or a semicolon.
    const entity = svg('<text style="font-family:&quot;A;B&quot;;fill:red">x</text><rect fill="blue"/>');
    assert.ok(named({ html: entity }).html.includes('style="font-family:&quot;A;B&quot;;fill:red"'));
  });
});

describe('a graphic left exactly as it is', () => {
  const red = { css: 'a{fill:red}' };
  for (const [what, template, why] of [
    ['no imported drawing', { ...red, js: 'function update() {}' }, 'not a drawing'],
    ['no color written', { css: 'a{fill:none}' }, 'no colors'],
    ['a stylesheet cut off', { css: 'a{fill:red} b{' }, 'unsure'],
    ['a string cut off', { css: 'a{fill:red} b{content:"x}' }, 'unsure'],
    ['a rule in a rule', { css: 'a{fill:red; b{fill:blue}}' }, 'unsure'],
    ['a tag cut off', { ...red, html: '<svg><rect fill="red' }, 'unsure'],
    ['a selector that looks for a color', { css: '[fill="red"]{stroke:red}' }, 'looks at a color'],
    ['a script that reads a color', { ...red, js: `${JS}\nvar c = el.getAttribute('fill');` }, 'looks at a color'],
    ['a script that animates one', { ...red, js: `${JS}\ngsap.to('#a', { fill: '#00f' });` }, 'looks at a color'],
    ['a script in the drawing that does', { ...red, html: svg('<script>x.style.fill = "red"</script>') }, 'looks at a color'],
    ['credits', { ...red, js: `${JS}\nfunction stopCreditsRoll() {}` }, 'remembers a color'],
    ['a table no one can read', { ...red, js: `${JS}\nvar NOACG_BEHAVIOUR = build();` }, 'remembers a color'],
  ]) test(what, () => {
    const full = { css: '', html: svg(''), js: JS, ...template };
    assert.equal(P.namePaints(full), full, 'the same object');
    assert.equal(P.paintsHeld(full), why);
  });
});

describe('graphics saved by earlier builds', () => {
  for (const [name, held] of [['pre-tl5-rows/meter', null], ['pre-tl5-rows/quiz', null], ['pre-tl2/countdown', null], ['pre-tl2/vote', 'remembers a color']]) {
    test(name, () => {
      const t = JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
      assert.equal(P.paintsHeld(t), held);
      const out = P.namePaints(t);
      assert.equal(out.js, t.js);
      assert.deepEqual([N.unnamePaints(out.html), N.unnamePaints(out.css)], [t.html, t.css], 'the names come off to the bytes before');
    });
  }
});

describe('what a mask shows keeps its color', () => {
  const body = '<defs><style>.k{fill:url(#byclass)}</style><linearGradient id="deep"><stop stop-color="#fff"/></linearGradient><linearGradient id="shared" href="#deep"/><linearGradient id="byclass"><stop stop-color="#fff"/></linearGradient><linearGradient id="free"><stop stop-color="#fff"/></linearGradient><mask id="m"><rect fill="url(#shared)"/><circle class="k"/></mask><clipPath id="c"/></defs><rect mask="url(#m)" fill="url(#free)"/><path fill="url(#shared)"/>';
  const out = named({ html: svg(body) });
  test('it and every gradient it reaches is marked, through a chain and by a class', () => {
    const marked = [...out.html.matchAll(/<(\w+) data-noacg-as-drawn(?: id="(\w+)")?/g)].map((m) => m[2]);
    assert.deepEqual(marked.sort(), ['byclass', 'c', 'deep', 'm', 'shared']);
    assert.ok(out.css.trimEnd().endsWith('[data-noacg-as-drawn], [data-noacg-as-drawn] * { --paint-ffffff: initial; --ink-ffffff: initial; }'), 'after the rule for texts');
  });
  test('and it all comes off again; twice is once', () => {
    assert.equal(N.unnamePaints(out.html), svg(body));
    assert.equal(N.unnamePaints(out.css), '');
    assert.deepEqual([named(out).html, named(out).css], [out.html, out.css]);
  });
});

describe('the record and the wire', () => {
  const red = 'paint-ffgggg';
  test('a record holds a color or "as designed", in a form every engine reads', () => {
    assert.deepEqual(adjust.patchAdjust(undefined, { vars: { [red]: 'hsl(0 100% 50%)', 'ink-ffgggg': '', 'paint-nope': 'red', 'paint-gggggg': 'calc(1px)' } }), { v: 1, vars: { [red]: '#ff0000', 'ink-ffgggg': '' } });
    const read = adjust.readAdjust({ v: 1, x: 4, vars: { [red]: 'url(x)', accent: '#123456' } });
    assert.deepEqual([read.record.x, read.record.vars], [4, { accent: '#123456' }]);
  });
  test('a cue masks the graphic\'s color', () => {
    const eff = A.effectiveAdjust({ v: 1, vars: { [red]: '#00ff00' } }, { v: 1, vars: { [red]: '' } });
    assert.ok(!eff.vars?.[red]);
    assert.equal(A.adjustedSays({ v: 1, vars: { [red]: '#00ff00' } }, undefined), 'Adjusted: colour');
    assert.deepEqual(A.ownStyle({ v: 1, vars: { [red]: '' } }), ['colour']);
  });
  test('on the wire a value that is no color is dropped alone', () => {
    const frame = { dx: 1, dy: 2, s: 1, ox: 0, oy: 0 };
    assert.deepEqual(A.readAppearance({ v: 1, frame, vars: { [red]: 'nonsense', 'ink-ffgggg': 'Blue' } }), { v: 1, frame, vars: { 'ink-ffgggg': '#0000ff' } });
  });
  test('only colors differ, and at least one does', () => {
    const look = (vars, frame) => ({ v: 1, ...(frame ? { frame } : {}), vars });
    const frame = { dx: 1, dy: 2, s: 1, ox: 0, oy: 0 };
    assert.ok(A.onlyColours(look({ [red]: '#00ff00' }), null));
    assert.ok(A.onlyColours(look({ accent: '#00ff00', 'display-weight': '700' }, frame), look({ 'display-weight': '700' }, frame)));
    assert.ok(!A.onlyColours(look({ [red]: '#00ff00' }), look({ [red]: '#00ff00' })), 'nothing new');
    assert.ok(!A.onlyColours(look({ [red]: '#00ff00', 'display-weight': '700' }), null), 'a weight with it');
    assert.ok(!A.onlyColours(look({ [red]: '#00ff00' }, frame), null), 'a place with it');
  });
});

/** A page with a graphic that counts its update() calls, and the block. */
function page({ machine = false } = {}) {
  const w = vm.createContext({ calls: [] });
  w.window = w;
  vm.runInContext(`function update(d) { calls.push(typeof d === 'string' ? JSON.parse(d) : d); if (String(d).indexOf('bad') >= 0) throw new Error('bad'); }
    function play() {} function stop() {} function noacgSnap() {} function noacgApplyPayload() {}
    ${machine ? "var noacgMachine = { groups: [{ id: 'main', initial: 'off' }, { id: 'clock', initial: 'idle' }] }; var noacgCurrent = { main: 'off', clock: 'idle' };" : ''}
    ${COLOUR_UPDATE_JS}`, w);
  const give = (v) => vm.runInContext(`update(${JSON.stringify(JSON.stringify(v))})`, w);
  return { w, give, run: (js) => vm.runInContext(js, w), skips: (v) => vm.runInContext(`colourUpdate.nothingNew(${JSON.stringify(JSON.stringify(v))})`, w) };
}

describe('an Update that only changes a color', () => {
  const up = (o) => { const p = page(o); p.give({ f0: 'Ada', f1: '05:00' }); p.run('play()'); return p; };
  test('leaves update() alone while the graphic is up and the values are the ones it has, twice in a row too', () => {
    const p = up();
    assert.ok(p.skips({ f0: 'Ada' }));
    assert.ok(p.skips({ f0: 'Ada', f1: '05:00' }));
    assert.ok(p.skips({}), 'a look sent alone carries no values');
    assert.ok(!p.skips({ f0: 'Bo' }));
    assert.ok(!p.skips({ f0: 'Ada', f2: 'new' }), 'a field it was never given');
  });
  test('the graphic is down: before a Take, after an Out, in the state it starts in', () => {
    const p = page();
    p.give({ f0: 'Ada' });
    assert.ok(!p.skips({ f0: 'Ada' }));
    p.run('play(); stop()');
    assert.ok(!p.skips({ f0: 'Ada' }));
    const m = up({ machine: true });
    assert.ok(!m.skips({ f0: 'Ada' }), 'its main group never left the start');
    m.run("noacgCurrent.main = 'on'");
    assert.ok(m.skips({ f0: 'Ada' }));
    m.run("noacgCurrent.main = 'off'; noacgCurrent.clock = 'running'");
    assert.ok(!m.skips({ f0: 'Ada' }), 'an event took it off while its clock goes on');
  });
  test('what an event wrote is fitted by the next Update, and then known', () => {
    const p = up();
    p.run("noacgApplyPayload({ f0: 'A much longer name' })");
    assert.ok(!p.skips({ f0: 'A much longer name' }));
    assert.ok(!p.skips({ f0: 'Ada' }), 'nor is the value from before it there any more');
    assert.ok(p.skips({ f1: '05:00' }), 'the other fields are');
    p.give({ f0: 'A much longer name' });
    assert.ok(p.skips({ f0: 'A much longer name' }));
  });
  test('a Take does not bring back a value from before an event', () => {
    const p = up();
    assert.ok(p.skips({ f0: 'Ada' }));
    p.run("noacgApplyPayload({ f0: 'Bo' }); play()");
    assert.equal(p.w.calls.length, 1);
  });
  test('after a snap nothing is known until it is given again', () => {
    const p = up();
    p.run("noacgSnap({ main: 'on' })");
    assert.ok(!p.skips({ f0: 'Ada' }));
    p.give({ f0: 'Ada' });
    assert.ok(p.skips({ f0: 'Ada' }), 'a graphic put back on air by a snap is up');
    p.run('noacgSnap(null)');
    p.give({ f0: 'Ada' });
    assert.ok(!p.skips({ f0: 'Ada' }), 'one snapped to its start is not');
  });
  test('a value from the host or a part of the values counts as given; one it can\'t read ends this', () => {
    const p = up();
    p.run("update({ f0: 'Host' })");
    assert.ok(p.skips({ f0: 'Host', f1: '05:00' }));
    p.run("update('<templateData/>')".replace('update(', 'try { update(').replace(')', ') } catch (e) {}'));
    p.give({ f0: 'Ada' });
    assert.ok(!p.skips({ f0: 'Ada' }));
  });
  test('a style that moves text is owed its fit, and a value that threw is not there', () => {
    const p = up();
    p.run('colourUpdate.owe()');
    assert.ok(!p.skips({ f0: 'Ada' }));
    p.give({ f0: 'Ada' });
    assert.ok(p.skips({ f0: 'Ada' }));
    assert.throws(() => p.give({ f0: 'bad' }));
    assert.ok(!p.skips({ f0: 'bad' }));
  });
  test('a Take right behind it starts from update(), as every Take does', () => {
    const p = up();
    assert.ok(p.skips({ f0: 'Ada' }));
    const before = p.w.calls.length;
    p.run('play()');
    assert.deepEqual(JSON.parse(JSON.stringify(p.w.calls.slice(before))), [{ f0: 'Ada' }]);
    p.run('play()');
    assert.equal(p.w.calls.length, before + 1, 'once');
  });
});

test('an exported file that comes back in has its colors as they were drawn', () => {
  const t = JSON.parse(readFileSync(new URL('./fixtures/pre-tl2/countdown.json', import.meta.url), 'utf8'));
  const brought = ({ html, css }) => importHtmlTemplate('back.html', html.replace('</head>', () => `<style>${css}</style></head>`)).template;
  const out = P.namePaints(t);
  assert.ok(out.css !== t.css && out.html !== t.html);
  assert.deepEqual([brought(out).html, brought(out).css], [brought(t).html, brought(t).css]);
});

describe('the relay receiver of an exported overlay', () => {
  test('carries it only where the package\'s colors are named and a look is applied', () => {
    const looks = localReceiverJs('X', { appearance: true });
    assert.equal(localReceiverJs('X', { appearance: true, colours: false }), looks);
    assert.equal(localReceiverJs('X', { colours: true }), localReceiverJs('X'));
    assert.ok(!looks.includes('colourUpdate'));
    const js = localReceiverJs('X', { appearance: true, colours: true });
    assert.doesNotMatch(js, /=>|\blet\b|\bconst\b|`|\?\./, 'ES5, for Chromium 71');
  });
});

// ── In the page: the output stage and an exported overlay behind its relay ──────────────────

const src = (rel) => fileURLToPath(new URL(`../src/${rel}`, import.meta.url));
const ORIGIN = 'http://paints.test';
/** A drawing whose update() counts itself. */
const DRAWN = {
  html: '<!DOCTYPE html><html><head></head><body><svg id="art" width="400" height="100"><rect id="plate" width="400" height="100" fill="#ff0000"/><text id="f0" y="50" fill="#ff0000">x</text></svg></body></html>',
  css: '',
  js: `function fitSvgText() {}
var calls = [];
function update(d) { calls.push(d); var v = JSON.parse(d); if (v.f0 !== undefined) document.getElementById('f0').textContent = v.f0; }
function play() {} function stop() {} function next() {}`,
};
const [PAINT, INK] = ['paint-ffgggg', 'ink-ffgggg'];

test('on the output stage and behind the relay, a color reaches the drawing and update() is left alone', async () => {
  await withBundledPage([{ entry: src('output/stage.ts'), globalName: 'STAGE' }, { entry: src('blocks/paints.ts'), globalName: 'PAINTS' }], async (page) => {
    await page.evaluate(({ drawn }) => {
      const root = document.createElement('div');
      document.body.appendChild(root);
      const size = { width: 400, height: 100, label: 'test' };
      window.stage = window.STAGE.createOutputStage(root, { v: 1, resolution: size, graphics: [{ key: 'G', ...drawn, assets: [], resolution: size, fps: 50, layer: 1 }], cues: [] }, { fit: () => size });
    }, { drawn: DRAWN });
    await page.waitForFunction(() => document.querySelector('iframe')?.style.visibility === 'visible');
    const frame = page.frames()[1];
    const look = (vars, frameOf) => ({ v: 1, ...(frameOf ? { frame: frameOf } : {}), vars });
    const seen = () => frame.evaluate(() => ({ calls: window.calls.splice(0).map((d) => JSON.parse(d)), plate: getComputedStyle(document.getElementById('plate')).fill, text: getComputedStyle(document.getElementById('f0')).fill }));
    /** What the document holds once it has run the message: the stage asks for its state behind every one. */
    const after = async (msg) => {
      await page.evaluate((m) => new Promise((done) => {
        const heard = (e) => { if (e.data?.type === 'spx-preview-state') { window.removeEventListener('message', heard); done(); } };
        window.addEventListener('message', heard);
        window.stage.apply('G', m);
      }), msg);
      return seen();
    };
    const [RED, GREEN, BLUE] = ['rgb(255, 0, 0)', 'rgb(0, 255, 0)', 'rgb(0, 0, 255)'];

    assert.deepEqual(await after({ t: 'update', data: { f0: 'Ada' }, appearance: look({ [INK]: '#00ff00' }) }), { calls: [{ f0: 'Ada' }], plate: RED, text: GREEN }, 'a Take\'s own Update runs, and a text has a color of its own');
    await after({ t: 'play' });
    assert.deepEqual(await after({ t: 'update', data: { f0: 'Ada' }, appearance: look({ [PAINT]: '#0000ff' }) }), { calls: [], plate: BLUE, text: RED });
    assert.deepEqual(await after({ t: 'update', data: {}, appearance: look({ [PAINT]: '#00ff00' }) }), { calls: [], plate: GREEN, text: RED }, 'a look sent alone');
    assert.deepEqual((await after({ t: 'update', data: { f0: 'Ada' } })).calls, [{ f0: 'Ada' }], 'an Update without a color change runs as always');
    assert.deepEqual((await after({ t: 'update', data: { f0: 'Bo' }, appearance: look({ [PAINT]: '#0000ff' }) })).calls, [{ f0: 'Bo' }], 'a value with the color');
    assert.deepEqual((await after({ t: 'update', data: { f0: 'Bo' }, settle: true, appearance: look({ [PAINT]: '#00ff00' }) })).calls, [{ f0: 'Bo' }], 'a value sent right behind a press');
    assert.deepEqual((await after({ t: 'update', data: { f0: 'Bo' }, appearance: look({ [PAINT]: '#0000ff' }, { dx: 4, dy: 0, s: 1, ox: 0, oy: 0 }) })).calls, [{ f0: 'Bo' }], 'a place with the color');
    assert.deepEqual((await after({ t: 'update', data: { f0: 'Bo' }, appearance: look({ [PAINT]: '#00ff00', 'display-weight': '700' }, { dx: 4, dy: 0, s: 1, ox: 0, oy: 0 }) })).calls, [{ f0: 'Bo' }], 'a weight with the color');
    // A typeface whose file never comes, and a color after the wait for it: its fit is still owed, so update() runs.
    await page.route(`${ORIGIN}/never.woff2`, () => {});
    const faces = `@font-face { font-family: "Never"; src: url("${ORIGIN}/never.woff2"); }`;
    const tell = (cmd) => page.evaluate((c) => document.querySelector('iframe').contentWindow.postMessage({ type: 'spx-preview-cmd', ...c }, '*'), cmd);
    for (const vars of [{ 'font-heading': 'Never' }, { 'font-heading': 'Never', [PAINT]: '#0000ff' }]) {
      await tell({ cmd: 'style', vars, faces });
      await tell({ cmd: 'update', data: '{"f0":"Bo"}', paint: true });
    }
    await frame.waitForFunction(() => window.calls.length >= 2);
    await seen();
    await after({ t: 'stop' });
    assert.deepEqual((await after({ t: 'update', data: { f0: 'Bo' }, appearance: look({ [PAINT]: '#0000ff' }) })).calls, [{ f0: 'Bo' }], 'down again: a Take\'s Update');

    // THE RELAY: a page of its own, with the log served beside it.
    const overlay = await page.context().browser().newPage();
    const drawn = await page.evaluate((t) => window.PAINTS.namePaints(t), DRAWN);
    const rows = [];
    let read = 0;
    await overlay.route(`${ORIGIN}/**`, (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/relay/ping') return route.fulfill({ json: { ok: true, relay: true, head: rows.length, log: 1 } });
      if (url.pathname === '/relay/log') read = Number(url.searchParams.get('after'));
      if (url.pathname === '/relay/log') return route.fulfill({ json: { rows: rows.filter((r) => r.id > Number(url.searchParams.get('after'))), head: rows.length, log: 1 } });
      return route.fulfill({ contentType: 'text/html', body: drawn.html.replace('</head>', () => `<style>${drawn.css}</style></head>`).replace('</body>', () => `<script>${DRAWN.js}</script><script>${localReceiverJs('G', { appearance: true, colours: true })}</script></body>`) });
    });
    await overlay.goto(`${ORIGIN}/g.html`);
    const relay = async (msg) => {
      rows.push({ id: rows.length + 1, graphic: 'G', stream: 'program', at: Date.now(), msg });
      // It asks for what comes after this row once it has run it.
      while (read < rows.length) await overlay.waitForTimeout(20);
      return overlay.evaluate(() => ({ calls: window.calls.splice(0).map((d) => JSON.parse(d)), plate: getComputedStyle(document.getElementById('plate')).fill }));
    };
    assert.deepEqual(await relay({ t: 'update', data: { f0: 'Ada' }, appearance: look({ [PAINT]: '#00ff00' }) }), { calls: [{ f0: 'Ada' }], plate: GREEN });
    await relay({ t: 'play' });
    assert.deepEqual(await relay({ t: 'update', data: { f0: 'Ada' }, appearance: look({ [PAINT]: '#0000ff' }) }), { calls: [], plate: BLUE });
    assert.deepEqual((await relay({ t: 'update', data: { f0: 'Ada' }, appearance: look({ [PAINT]: '#0000ff' }) })).calls, [{ f0: 'Ada' }], 'nothing new in the look');
    assert.deepEqual((await relay({ t: 'update', data: { f0: 'Ada' }, appearance: look({ [PAINT]: '#00ff00' }, { dx: 4, dy: 0, s: 1, ox: 0, oy: 0 }) })).calls, [{ f0: 'Ada' }], 'a place with the color');
  });
});
