// guards: src/blocks/paints.ts, src/model/paintNames.ts, src/assets/colourUpdate.ts, src/control/localReceiver.ts, src/model/adjust.ts, src/control/cueAdjust.ts, src/model/importTemplate.ts
//
// THE COLORS OF AN IMPORTED DRAWING (docs/work-specs/cue-colors/spec.md, phase 1, R1 to R14): which values get a
// name and which never do, what a mask keeps, that a name comes off again to the same bytes, what the record
// and the wire take, and when an Update that only changes a color leaves the graphic's update() alone.
// The whole SVG corpus goes through the names in scripts/svg-import-passes.test.mjs; the output stage and the relay
// are in scripts/paints-page.test.mjs, and the pages an export writes in e2e/playout-adjust-documents.spec.ts.

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import './lib/tsResolve.mjs';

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
      ['a{/* was */ /* fill:red; */ fill:red}', 'a{/* was */ /* fill:red; */ fill:var(--paint-ffgggg, red)}'],
      ['a{background:#222 url(x.png) left 10px top}', 'a{background:#222 url(x.png) left 10px top}'],
      ['a{background:repeat-x fixed 50% 0/auto 20px #222 border-box}', 'a{background:repeat-x fixed 50% 0/auto 20px var(--paint-iiiiii, #222) border-box}'],
      ['a{background:radial-gradient(circle closest-side at left 20%, #111, #222)}', 'a{background:radial-gradient(circle closest-side at left 20%, var(--paint-hhhhhh, #111), var(--paint-iiiiii, #222))}'],
      ['a{background:linear-gradient(to top right, #111, #222)}', 'a{background:linear-gradient(to top right, var(--paint-hhhhhh, #111), var(--paint-iiiiii, #222))}'],
      ['a{outline:auto #111}', 'a{outline:auto var(--paint-hhhhhh, #111)}'],
      ['@import url(a;b.css); a{fill:red}', '@import url(a;b.css); a{fill:var(--paint-ffgggg, red)}'],
    ]) assert.equal(cssOf(css), want);
    // Left as written beside one that is named, so the graphic itself is not what is left alone.
    for (const css of [
      'a{fill:#111;fill:color(display-p3 1 0 0)}', 'a{fill:url(#g) red}', 'a{background:linear-gradient(in oklch, #111, #222)}', 'a{background:conic-gradient(#111, #222)}',
      'a{background:#111, #222}', 'a{background:linear-gradient(#111)}', 'a{background:linear-gradient(#111, 20%, 30%, #222)}', 'a{border:2px solid wavy #111}', 'a{box-shadow:0 0 2px #111}',
      'a{filter:drop-shadow(0 0 2px #111)}', 'a{--fill:#111}', 'a{fill:transparent}', 'a{fill:#11111100}', 'a{fill:var(--accent, #111)}', 'a{fill:#111/**/}', 'a{content:"fill:#111"}',
      // A browser drops each of these and paints the declaration before it, so none may hold a var().
      ...['left', 'circle', 'to', 'to left right', 'top left', '90deg 10px', 'at center'].map((line) => `a{background:linear-gradient(${line}, #111, #222)}`),
      ...['90deg', 'to left', 'circle 10%', 'circle 1px 2px', 'ellipse 1px', '-1px', 'at left right', 'side', 'circle at'].map((line) => `a{background:radial-gradient(${line}, #111, #222)}`),
      ...['url(x.png) center cover', 'left url(x.png) top', 'left right', 'top 10px', '/ cover', 'center /', 'center / cover 10px', 'center / 1px / 2px', 'repeat-x repeat-y', 'repeat repeat repeat', 'fixed local', '10px 10px 10px', 'none url(x.png)', 'wide'].map((rest) => `a{background:${rest} #111}`),
      'a{background-image:#111 linear-gradient(#111, #222)}', 'a{border:5.px solid #111}', 'a{border:1px auto #111}', 'a{outline:1px hidden #111}', 'a{background:linear-gradient(#111 calc(1px+2px), #222)}', 'a{color:rgb(1.,2,3)}',
      '@font-face{font-family:x;src:url(#111)}', '@page{color:#111}',
    ]) {
      const only = css.replace('fill:#111;fill:color', 'fill:var(--paint-hhhhhh, #111);fill:color');
      assert.equal(cssOf(`${css} b{fill:#abc}`), `${only} b{fill:var(--paint-aabbcc, #abc)}`, css);
    }
  });

  test('in the markup: paint attributes inside an <svg>, style attributes and <style>, and nothing else', () => {
    const html = '<!-- <rect fill="red"/> --><font color="red">x</font><script>var s = \'<rect fill="red"/>\';</script><svg><!-- fill="red" --><style><![CDATA[.a{fill:red}]]></style><g data-fill="red" fill=red stroke=\'red\'><image href="data:,fill=red"/></g></svg><p style="color:red">y</p><font color="red">z</font>';
    assert.equal(named({ html }).html, '<!-- <rect fill="red"/> --><font color="red">x</font><script>var s = \'<rect fill="red"/>\';</script><svg><!-- fill="red" --><style><![CDATA[.a{fill:var(--paint-ffgggg, red)}]]></style><g data-fill="red" fill=red stroke=\'var(--paint-ffgggg, red)\'><image href="data:,fill=red"/></g></svg><p style="color:var(--ink-ffgggg, red)">y</p><font color="red">z</font>');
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
    ['text behind the last rule', { css: 'a{fill:red};' }, 'unsure'],
    ['a mask in a group with a color', { html: svg('<g fill="#fff"><mask id="m"><rect/></mask></g>') }, 'unsure'],
    ...['.art{fill:#fff}', 'svg{stroke:#fff}', 'p > svg.art:not(.b){fill:#fff}', '[data-name="Art"]{fill:#fff}', '#Art\\ work{fill:#fff}', '.x{animation:k 1s}@keyframes k{from, 50%{fill:#fff}}']
      .map((css) => [`a mask in an <svg> with a color, by ${css}`, { css, html: '<svg id="Art work" data-name="Art" class="art"><mask id="m"/></svg>' }, 'unsure']),
    ['a mask under a text color', { css: 'body{color:#fff}', html: `<body>${svg('<mask id="m"><rect fill="currentColor"/></mask>')}</body>` }, 'unsure'],
    ['a tag cut off', { ...red, html: '<svg><rect fill="red' }, 'unsure'],
    ['a selector that looks for a color', { css: '[fill="red"]{stroke:red}' }, 'looks at a color'],
    ['a script that reads a color', { ...red, js: `${JS}\nvar c = el.getAttribute('fill');` }, 'looks at a color'],
    ...["el.getAttribute('style')", "el.style['fill']", 'el.getAttribute(name)', 'el.style.cssText', 'el.outerHTML', 'el.attributes.fill', 'el.getAttribute(`fill`)', "el.innerHTML.indexOf('#fff')", 'gsap.to(a, { attr: { fill: TEAM } })']
      .map((read) => [`a script with ${read}`, { ...red, js: `${JS}\nvar c = ${read};` }, 'looks at a color']),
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

test('a stylesheet with many comments is read at once', () => {
  const css = `a{fill:red;${' /* fill:blue; */'.repeat(5000)}*zoom:1} b{${'/* x */'.repeat(5000)}}`;
  const started = performance.now();
  assert.equal(cssOf(css), css.replace('fill:red', 'fill:var(--paint-ffgggg, red)'));
  assert.ok(performance.now() - started < 2000);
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
  test('a clip and a filter show no color, and a rule about something else hands none down', () => {
    for (const [css, body] of [['', '<g fill="#fff"><clipPath id="c"/><filter id="f"/></g>'], ['.big{fill:#fff} .g{fill:#fff} text{fill:#fff}', '<g class="b"><mask id="m"/></g>']]) assert.equal(P.paintsHeld({ css, html: svg(body), js: JS }), null);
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
