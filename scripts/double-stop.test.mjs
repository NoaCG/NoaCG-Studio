// gate: factory
// needs: browser
// guards: src/templates/**, src/blocks/presetApply.ts, src/blocks/presetRegistry.ts, src/preview/composeDocument.ts, src/preview/simulatorRuntime.ts, src/blocks/animMigration.ts
//
// A SECOND STOP NEVER FREEZES A GRAPHIC ON AIR (issue #759).
//
// Operators press Stop twice, or press it again while the graphic is still leaving. SPX and
// CasparCG call the template's own `stop()` each time, with nothing in between to swallow the
// repeat. Until 2026-10-12 the infographic and competition scaffolds answered the second call by
// killing the timeline on air - which by then WAS the running exit - and asking the interpreter
// for the exit again, which handed back that same killed timeline. The graphic stopped half-way
// out, at full opacity, and stayed on air.
//
// So this sweeps every catalog design through the real composer, on the shared driven clock
// (scripts/driven-clock.mjs), and holds a repeated Stop to the only answer that is right: the
// graphic ends exactly where a single Stop leaves it. Two repeats are tried, one in the same
// instant as the first Stop (a double click) and one while the exit is moving. The single Stop is
// also held to actually changing a design that is on air, so one whose exit never ran cannot pass
// by staying put in both runs.
//
// After the single Stop, each design is taken again in the same document, the way CasparCG, SPX
// and OGraf hosts call play() after stop(), and must look as its first Take did. A results board's
// Out faded its rows' container, which its entrance never animates, so the second Take aired the
// header over an empty board (#1795; the /output page had its own fix in #1793).
//
// A design SAVED before the fix carries the old `stop()` in its own code. The composer upgrades it
// (blocks/animMigration.ts), so a few designs also run with the guard taken back out of their code,
// the way a saved one reads, and must still exit cleanly.
//
// A REST BETWEEN TAKES KEEPS DRAWN SVG TRANSFORMS. A host rests a graphic between cues through its
// snap, and the editor's monitor through its own reset; both clear every element with GSAP, which
// from the second clear on removes an SVG element's transform attribute. A small graphic no catalog
// design is like is taken three times with a rest after each Out, through both resets.
//
// A RESET KEEPS THE PLACES A DESIGN GAVE ITS PARTS INLINE (#4457). An output that comes back after a
// reload puts the graphic on air with a snap on a fresh document, and the snap's reset cleared every
// style attribute: each part placed by one fell into the corner. A small graphic is reloaded, taken
// and reset through both resets, and two catalog designs that place parts inline are reloaded.
//
// A TAKE RESTS WHERE THE FIRST ONE DID, WHICHEVER WAY IN AND OUT MOVE A PIECE (#4526). Every move is
// one transform, so an exit's slide stayed under an entrance that scales. A small graphic is taken
// three times for each way a rest can be lost, and the In and Out pairs the wizard offers are walked,
// one design per type and pair.
//
// Text is not compared: a frozen exit shows in opacity, visibility and transforms anyway. The time of
// day, which the driven clock leaves real, is held still in the sweep: "11:00" is narrower than
// "10:59", so a minute that turned between two runs of one design moved its clock and failed here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { withBundledPage } from './catalog-emit.mjs';
import { installDrivenPage } from './driven-clock.mjs';
import { parseOnly } from './catalog-scope.mjs';
import { measured } from './measured.mjs';

const SPECS = [
  { entry: fileURLToPath(new URL('../src/templates/catalog.ts', import.meta.url)), globalName: 'NOACG_CATALOG' },
  { entry: fileURLToPath(new URL('../src/preview/composeDocument.ts', import.meta.url)), globalName: 'NOACG_COMPOSE' },
  { entry: fileURLToPath(new URL('../src/templates/shared/animRuntime.ts', import.meta.url)), globalName: 'NOACG_ANIM_RUNTIME' },
  { entry: fileURLToPath(new URL('../src/preview/simulatorRuntime.ts', import.meta.url)), globalName: 'NOACG_SIM' },
  { entry: fileURLToPath(new URL('../src/blocks/presetApply.ts', import.meta.url)), globalName: 'NOACG_PRESETS' },
  { entry: fileURLToPath(new URL('../src/blocks/animData.ts', import.meta.url)), globalName: 'NOACG_ANIM_DATA' },
];

/** Long enough for every catalog entrance to land and every exit to finish. */
const ON_AIR_MS = 6000;
const EXIT_MS = 8000;
/** The two repeats: a double click, and a press while the exit is moving. */
const REPEATS_MS = [0, 120];
/** One infographic and one competition design, also run as a design saved before the fix. */
const SAVED_BEFORE_FIX = ['ig01', 'es01'];
/** The guard line the fix added (templates/shared/animRuntime.ts STOP_AGAIN_GUARD_JS). */
const GUARD_LINE = /^ {2}if \(typeof noacgOutActive === 'function'[^\n]*\n/m;

/** Holds `new Date()` at one moment in a composed design, so every run of it reads the same time.
 *  `Date.now` stays the driven clock's. Goes in the document's head, after that clock. */
const ONE_TIME_OF_DAY = `<script>
(function () {
  var Real = Date, at = new Real(2026, 0, 15, 20, 14, 0).getTime();
  window.Date = new Proxy(Real, { construct: function (target, args) { return args.length ? Reflect.construct(target, args) : new Real(at); } });
})();
</script>`;

/** Play one design, Stop it once or twice, and report what is left. Runs in the browser. */
const PLAY_AND_STOP = async ({ id, repeatsMs, onAirMs, exitMs, savedBeforeFix, head }) => {
  const variant = window.NOACG_CATALOG.variantById(id);
  const template = variant.create({});
  let unguarded = false;
  if (savedBeforeFix) {
    const stripped = template.js.replace(new RegExp(savedBeforeFix.source, savedBeforeFix.flags), '');
    unguarded = stripped !== template.js;
    template.js = stripped;
  }
  const data = {};
  for (const f of template.fields || []) if (f.field && f.value !== undefined) data[f.field] = String(f.value);
  const { width, height } = template.resolution;
  const elements = (w) => [...w.document.body.querySelectorAll('*')].filter((el) => el.tagName !== 'SCRIPT' && el.tagName !== 'STYLE');
  const label = (el) => el.id || el.className?.baseVal || el.className || el.tagName;
  // Every element's paint-relevant state. Opacity, visibility and the transform are where a
  // frozen exit shows; text is left out (see the header).
  // An endless CSS animation (a dot's twinkle) runs on real time, which the driven clock does not
  // move, so where it stands is the machine's speed: it is held at its start.
  const holdLoops = (w) => w.document.getAnimations().forEach((a) => {
    if (a.effect.getComputedTiming().endTime !== Infinity) return;
    a.pause();
    a.currentTime = 0;
  });
  const pose = (w) => (holdLoops(w), elements(w)).map((el) => {
    const s = w.getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return [
      label(el),
      Math.round(Number(s.opacity) * 100) / 100,
      s.visibility,
      s.display,
      s.transform.replace(/-?\d+\.\d+/g, (n) => String(Math.round(Number(n) * 10) / 10)),
      Math.round(r.x), Math.round(r.y),
    ].join('|');
  });
  // What a viewer could see: elements that paint something themselves (text, a picture, a fill),
  // inside the frame, with no ancestor hiding them. Clipping by an ancestor is not modelled, so
  // this can only over-count.
  const visible = (w) => {
    const opacity = new Map(); // element -> opacity including its ancestors'
    const opacityOf = (el) => {
      if (!el || el === w.document.documentElement) return 1;
      if (!opacity.has(el)) opacity.set(el, Number(w.getComputedStyle(el).opacity) * opacityOf(el.parentElement));
      return opacity.get(el);
    };
    return elements(w).filter((el) => {
      const s = w.getComputedStyle(el);
      const paints = ['IMG', 'svg', 'CANVAS', 'VIDEO'].includes(el.tagName)
        || [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
        || !/rgba\([^)]*,\s*0\)|transparent/.test(s.backgroundColor) || s.backgroundImage !== 'none';
      if (!paints || s.visibility !== 'visible') return false;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.right <= 0 || r.bottom <= 0 || r.left >= width || r.top >= height) return false;
      return opacityOf(el) > 0.01;
    }).map(label);
  };
  // A sponsor rotation shows the wall clock's partner (docs/work-specs/obs-scenes/spec.md, OS4), so
  // which slot shows a Take later is a different partner by design; everything around the slots
  // is still held to the first Take.
  const besidePartner = (w) => {
    const all = elements(w);
    return pose(w).filter((_, i) => !all[i].closest('.corner-bug-media'));
  };
  const rootOpacity = (w) => {
    const sel = w.NOACG_ANIM && w.NOACG_ANIM.root;
    const el = sel && w.document.querySelector(sel);
    return el ? w.getComputedStyle(el).opacity : null;
  };
  const session = async (repeatMs) => {
    const w = await window.__mountDesign(template, head);
    if (typeof w.update === 'function') w.update(JSON.stringify(data));
    w.play();
    w.__advance(onAirMs);
    // The on-air reading is the single Stop's; a repeat only needs where it ends.
    const before = repeatMs === null ? { onAir: pose(w), seenOnAir: visible(w), onAirBesidePartner: besidePartner(w) } : {};
    w.stop();
    w.__advance(repeatMs ?? 0);
    if (repeatMs !== null) w.stop();
    w.__advance(exitMs);
    const ended = { ...before, after: pose(w), seenAfter: visible(w), root: rootOpacity(w) };
    if (repeatMs !== null) return ended;
    // Taken again in the same loaded document, the way CasparCG, SPX and OGraf hosts call it.
    w.play();
    w.__advance(onAirMs);
    return { ...ended, again: pose(w), againBesidePartner: besidePartner(w) };
  };

  const single = await session(null);
  const repeats = [];
  for (const ms of repeatsMs) repeats.push({ ms, ...(await session(ms)) });
  document.getElementById('fx')?.remove();
  // A rotating ticker takes its rotation up at the next story on a new Take (tickerIndex is data,
  // never a state), so its picture a moment into the second Take is a different story by design.
  const rotates = /var TICKER_ROTATE = true;/.test(template.js);
  const followsWallClock = /function sponsorFollowWallClock\(/.test(template.js);
  return { id, single, repeats, unguarded, rotates, followsWallClock };
};

/** A graphic no catalog design is like: its Out fades a panel the entrance never animates, and
 *  moves an SVG group whose markup places it with a transform attribute, which is where GSAP
 *  writes an SVG element's transform. Taken, stopped and taken again. Runs in the browser. */
const OUT_RESIDUE_PROBE = async () => {
  const fade = [{ time: 0, value: 1 }, { time: 0.4, value: 0 }];
  const data = { version: 2, root: '.probe', speed: 1, steps: [
    { name: 'In', duration: 0.4, ease: 'none', layers: {} },
    { name: 'Out', duration: 0.4, ease: 'none', layers: { '#panel': { opacity: fade }, '#mark': { opacity: fade, y: [{ time: 0, value: 30 }, { time: 0.4, value: 50 }] } } },
  ] };
  const w = await window.__mountDesign({
    html: '<div class="probe"><div id="panel">P</div><svg width="200" height="120"><g id="mark" transform="translate(40,30)"><rect width="20" height="20" fill="#fff"/></g></svg></div>',
    css: '.probe { opacity: 0; }', fields: [], assets: [], fps: 25, settings: {}, resolution: { width: 400, height: 200 },
    js: window.NOACG_ANIM_RUNTIME.emitAnimRegion(data) + '\nfunction play() { return buildInTimeline(); }\nfunction stop() { return buildOutTimeline(); }\n',
  });
  w.play(); w.__advance(1000); w.stop(); w.__advance(1000); w.play(); w.__advance(1000);
  const mark = w.document.getElementById('mark');
  const panel = w.document.getElementById('panel');
  const read = { panel: w.getComputedStyle(panel).opacity, mark: w.getComputedStyle(mark).opacity, transform: mark.getAttribute('transform') };
  document.getElementById('fx')?.remove();
  return read;
};

/** Artwork whose markup places its groups with transform attributes: two no cue touches, one the
 *  entrance moves, one drawn turned about an origin its stylesheet gives it, one a cue turns about
 *  such an origin, and one the design's own code places between Takes. Taken three times with a reset after each Out, the way a host rests
 *  a graphic: once through the graphic's own snap, once through the preview's reset. Runs in the
 *  browser. */
const DRAWN_TRANSFORM_PROBE = async () => {
  const ids = ['still', 'twin', 'moved', 'spun', 'turned', 'placed'];
  const data = { version: 2, root: '.probe', speed: 1, steps: [
    { name: 'In', duration: 0.4, ease: 'none', layers: { '#moved': { x: [{ time: 0, value: -50 }, { time: 0.4, value: 20 }], rotation: [{ time: 0, value: 0 }, { time: 0.4, value: 20 }] }, '#turned': { rotation: [{ time: 0, value: 0 }, { time: 0.4, value: 45 }] } } },
    { name: 'Out', duration: 0.4, ease: 'none', layers: {} },
  ] };
  const square = '<rect width="40" height="40" fill="#fff"/>';
  const template = {
    html: '<div class="probe"><svg width="800" height="400">'
      + `<g id="still" transform="translate(400 200) scale(0.8)">${square}</g>`
      + `<g id="twin" transform="translate(400 200) scale(0.8)"><rect x="60" width="40" height="40" fill="#fff"/></g>`
      + `<g id="moved" transform="translate(100 40) scale(0.5)">${square}</g>`
      + `<g id="spun" transform="rotate(30)"><rect x="600" y="100" width="40" height="40" fill="#fff"/></g>`
      + `<g id="turned" transform="translate(0 200)"><rect x="200" y="0" width="60" height="20" fill="#fff"/></g>`
      + `<g id="placed" transform="translate(20 300)">${square}</g>`
      + '</svg></div>',
    css: '.probe { opacity: 0; } #spun { transform-origin: 620px 120px; } #turned { transform-origin: 230px 10px; }', fields: [], assets: [], fps: 25, settings: {}, resolution: { width: 800, height: 400 },
    js: window.NOACG_ANIM_RUNTIME.emitAnimRegion(data) + '\nfunction play() { return buildInTimeline(); }\nfunction stop() { return buildOutTimeline(); }\n',
  };
  const read = (w) => Object.fromEntries(ids.map((id) => {
    const el = w.document.getElementById(id), r = el.getBoundingClientRect();
    return [id, { transform: el.getAttribute('transform'), box: [r.x, r.y, r.width, r.height].map(Math.round).join(' ') }];
  }));
  const session = async (rest) => {
    const w = await window.__mountDesign(template);
    const drawn = read(w), takes = [];
    for (let take = 0; take < 3; take++) {
      w.play(); w.__advance(1000);
      takes.push(read(w));
      w.stop(); w.__advance(1000);
      if (take === 1) w.document.getElementById('placed').setAttribute('transform', 'translate(300 250)');
      rest(w);
    }
    return { drawn, takes, rested: read(w) };
  };
  const results = {
    snap: await session((w) => w.noacgSnap(null)),
    preview: await session((w) => { window.NOACG_SIM.killAllTimelines(w); window.NOACG_SIM.resetGraphicInline(w); }),
  };
  document.getElementById('fx')?.remove();
  return results;
};

/** Parts placed with style attributes: one no cue touches, one the entrance moves from its place,
 *  one GSAP only fades, one a design's builder widens, ones update() moves, eases and shows, ones a
 *  state's call shows at once and later, one a later state's builder sizes, and a row the design's
 *  code builds at load. Put on air as an output does after a reload, and taken and reset. Runs in
 *  the browser.
 */
const OWN_INLINE_PROBE = async () => {
  const to = (a, b) => [{ time: 0, value: a }, { time: 0.4, value: b }];
  const template = {
    html: '<div class="probe" style="--gap: 30px"><b id="still" style="left:210px;top:var(--gap);background:var(--ink);--i:3">S</b>'
      + '<b id="moved" style="left:100px;top:60px">M</b><b id="faded" style="left:50px;top:90px;opacity:0.5">F</b>'
      + '<b id="grown" style="left:20px;top:120px;width:40px">G</b><b id="told" style="left:10px;top:150px">T</b>'
      + '<b id="shown" style="left:10px;top:180px;display:none">D</b><b id="bare">B</b>'
      + '<b id="answer" style="left:10px;top:260px;display:none">A</b><b id="late" style="display:none">L</b><b id="eased" style="left:0px;top:320px">E</b><b id="sized" style="left:10px;top:290px;width:300px">Z</b>'
      + '<svg style="left:0;top:200px" width="100" height="40"><rect id="ink" width="20" height="20" style="fill:rgb(1, 2, 3)"/></svg><div id="rows"></div></div>',
    css: '.probe { opacity: 0; --ink: rgb(9, 8, 7); } #late { display: none; } b, svg, i { position: absolute; }', fields: [], assets: [], fps: 25, settings: {}, resolution: { width: 800, height: 400 },
    js: window.NOACG_ANIM_RUNTIME.emitAnimRegion({ version: 2, root: '.probe', speed: 1, steps: [
      { name: 'In', duration: 0.4, ease: 'none', layers: { '#moved': { left: to('0px', '300px') }, '#faded': { opacity: to(0, 1) }, '#told': { y: to(20, 0) }, '#bare': { left: to('0px', '70px') } }, dynamics: [{ build: 'grow', target: '#grown', time: 0 }] },
      { name: 'Reveal', duration: 0.4, ease: 'none', layers: {}, calls: [{ call: 'reveal', time: 0.1 }], dynamics: [{ build: 'size', target: '#sized', time: 0 }] },
      { name: 'Out', duration: 0.4, ease: 'none', layers: {} },
    ] })
      + "\nfunction reveal() { document.getElementById('answer').style.display = 'block'; gsap.delayedCall(0.2, function () { document.getElementById('late').style.display = 'block'; }); }"
      + "\nfunction size(t) { return gsap.to(t, { keyframes: [{ width: 20, duration: 0.2 }, { width: 60, duration: 0.2 }] }); }"
      + "\nfunction grow(t) { return gsap.fromTo(t, { width: 0 }, { width: 90, duration: 0.4 }); }"
      + "\nfunction update(data) { gsap.to('#eased', { left: data, duration: 0.2 }); document.getElementById('told').style.left = data; document.getElementById('told').style.visibility = data === '10px' ? 'hidden' : ''; document.getElementById('shown').style.display = ''; }"
      + "\nfunction buildRow() { document.getElementById('rows').innerHTML = '<i id=row style=left:77px;top:230px>R</i>'; }"
      + "\nif (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildRow); else buildRow();"
      + '\nfunction play() { return buildInTimeline(); }\nfunction stop() { return buildOutTimeline(); }\n',
  };
  const read = (w) => Object.fromEntries(['still', 'moved', 'faded', 'grown', 'told', 'shown', 'bare', 'ink', 'row', 'answer', 'sized', 'late', 'eased'].map((id) => {
    const el = w.document.getElementById(id), c = w.getComputedStyle(el);
    return [id, [c.left, c.top, c.width, c.display, c.visibility, c.opacity, c.backgroundColor, c.fill, c.getPropertyValue('--i')].join(' ')];
  }));
  const snapOn = (w) => w.noacgSnap(Object.assign({}, w.noacgCurrent, { [w.noacgMachine.groups[0].id]: w.noacgMachine.groups[0].defaultPath[0] }), { timers: false });
  let w = await window.__mountDesign(template);
  const drawn = read(w);
  w.update('10px'); w.play(); w.__advance(1000);
  w.update('400px'); w.__advance(1000);
  const taken = read(w);
  snapOn(w); w.__advance(100);
  const snapped = read(w);
  w.revealNextStep(); w.__advance(1000);
  const revealed = read(w);
  snapOn(w); w.__advance(100);
  const back = read(w);
  w.noacgSnap(null); w.__advance(100);
  const rested = read(w);
  w.play(); w.__advance(1000);
  window.NOACG_SIM.killAllTimelines(w); window.NOACG_SIM.resetGraphicInline(w);
  const parked = read(w);
  w = await window.__mountDesign(template);
  w.update('400px'); w.__advance(1000); snapOn(w); w.__advance(100);
  const reloaded = read(w);
  // Catalog designs that place parts inline: the majority line on its track, the ruler's minutes.
  const designs = {};
  for (const [id, part] of [['ig35', '#infographic-majority'], ['ss21', '.starting-soon-tick:nth-child(4)']]) {
    const design = window.NOACG_CATALOG.variantById(id).create({});
    w = await window.__mountDesign(design);
    const place = () => w.document.querySelector(part).style.left;
    const before = place();
    snapOn(w); w.__advance(100);
    designs[id] = { before, after: place() };
  }
  document.getElementById('fx')?.remove();
  return { drawn, taken, snapped, revealed, back, rested, parked, reloaded, designs };
};

/** Where the note of those inline places must give way, and what lies at its edge. `sent` and `pushed` are moved and `shown` is lit
 *  by the design's own code when a logo arrives: all stay so through later resets and data without the logo,
 *  though a cue moves `pushed` and Out fades `shown`. `dim` keeps the opacity its markup gives when Out hides it. `extra` is
 *  revealed by a step and lies outside the root, and the root is placed by a transform that a push
 *  takes over. Runs in the browser. */
const OWN_INLINE_EDGES_PROBE = async () => {
  const fade = [{ time: 0, value: 1 }, { time: 0.3, value: 0 }];
  const steps = [
    { name: 'In', duration: 0.3, ease: 'none', layers: { '#pushed': { y: [{ time: 0, value: 30 }, { time: 0.3, value: 0 }] } } },
    { name: 'More', duration: 0.3, ease: 'none', reveals: ['#extra'], layers: {} },
    { name: 'Out', duration: 0.3, ease: 'none', hides: ['#dim'], layers: { '.probe': { opacity: fade }, '#shown': { opacity: fade } } },
  ];
  const machine = { groups: [{ id: 'main', initial: 'off', defaultPath: ['in', 'more', 'out'],
    states: [{ id: 'off' }, { id: 'in' }, { id: 'more' }, { id: 'out' }, { id: 'b', timeline: { name: 'B', duration: 0.3, ease: 'none', layers: {} } }],
    transitions: [{ from: 'in', to: 'b', trigger: 'operator', event: 'go', style: 'push' }, { from: 'b', to: 'in', trigger: 'operator', event: 'back', style: 'fade' }] }] };
  const w = await window.__mountDesign({
    html: '<div class="probe" style="opacity:0;transform:translate(40px,20px)"><div id="sent" style="transform:translateX(-900px)">A</div>'
      + '<div id="pushed" style="transform:translateX(-900px)">P</div><div id="shown" style="opacity:0">B</div><div id="dim" style="opacity:0.4">C</div></div><div id="extra" style="position:absolute;left:210px;top:120px">D</div>',
    css: '', fields: [], assets: [], fps: 25, settings: {}, resolution: { width: 800, height: 400 },
    js: window.NOACG_ANIM_RUNTIME.emitAnimRegion({ version: 2, root: '.probe', speed: 1, steps, machine })
      + '\nfunction update(data) { if (!JSON.parse(data).logo) return; ["sent", "pushed"].forEach(function (id) { document.getElementById(id).style.transform = "none"; }); document.getElementById("shown").style.opacity = "1"; }'
      + '\nfunction play() { return buildInTimeline(); }\nfunction next() { return revealNextStep(); }\nfunction stop() { return buildOutTimeline(); }\n',
  });
  const css = (id) => w.getComputedStyle(w.document.getElementById(id));
  const shift = (el) => (/matrix\(([^)]+)/.exec(w.getComputedStyle(el).transform)?.[1] ?? '1, 0, 0, 1, 0, 0').split(', ').slice(4).join(' ');
  const seen = {};
  const read = (when) => { seen[when] = { sent: shift(w.document.getElementById('sent')).split(' ')[0], pushed: shift(w.document.getElementById('pushed')), shown: css('shown').opacity, dim: css('dim').opacity, extra: css('extra').left, root: shift(w.document.querySelector('.probe')) }; };
  const settle = () => { w.noacgSnap(Object.assign({}, w.noacgCurrent)); w.update('{}'); };
  w.update('{"logo":1}');
  w.play(); w.__advance(1000); read('Take');
  settle(); settle(); read('reloaded twice');
  for (const event of ['go', 'back', 'go', 'back']) { w.noacgDispatch(event); w.__advance(2000); }
  read('styled changes');
  w.next(); w.__advance(1000); settle(); read('revealed, reloaded');
  w.stop(); w.__advance(1000); w.noacgSnap(null);
  const rest = w.getComputedStyle(w.document.querySelector('.probe')).opacity;
  w.play(); w.__advance(1000); settle(); read('second Take, reloaded');
  w.noacgDispatch('go'); w.__advance(150); w.play(); w.__advance(1000); read('Take during a push');
  document.getElementById('fx')?.remove();
  return { seen, rest };
};

/** A Take re-arms what a step after the entrance left (#3212). A judging graphic fades a "waiting"
 *  placeholder out as each score lands; after the reveals, Out and a second Take its slots aired
 *  empty. Here a step hides one layer, turns a second the entrance only slides, fades a third
 *  through autoAlpha and moves an SVG group its markup places; a machine state hides a fourth.
 *  Each road is taken, walked, and taken again, with and without an Out between. Runs in the
 *  browser. */
const STEP_REST_PROBE = async () => {
  const fade = [{ time: 0, value: 1 }, { time: 0.3, value: 0 }];
  const steps = [
    { name: 'In', duration: 0.3, ease: 'none', layers: { '#chip': { x: [{ time: 0, value: -40 }, { time: 0.3, value: 0 }] } } },
    { name: 'Reveal', duration: 0.3, ease: 'none', hides: ['#wait'], layers: {
      '#wait': { opacity: fade },
      '#chip': { rotation: [{ time: 0, value: 0 }, { time: 0.3, value: 30 }] },
      '#flag': { autoAlpha: fade },
      '#mark': { y: [{ time: 0, value: 30 }, { time: 0.3, value: 90 }] },
      '#bar': { width: [{ time: 0, value: '50%' }, { time: 0.3, value: '80%' }], '--pad': [{ time: 0, value: '12px' }, { time: 0.3, value: '30px' }] },
    } },
    { name: 'Out', duration: 0.3, ease: 'none', layers: {} },
  ];
  const machine = { groups: [{ id: 'main', initial: 'off', defaultPath: ['in', 'reveal', 'out'],
    states: [{ id: 'off' }, { id: 'in' }, { id: 'reveal' }, { id: 'out' },
      { id: 'scored', timeline: { name: 'Scored', duration: 0.3, ease: 'none', layers: { '#wait2': { opacity: fade } } } }],
    transitions: [{ from: 'in', to: 'scored', trigger: 'operator', event: 'score' }] }] };
  const template = (data) => ({
    html: '<div class="probe"><div id="wait">W</div><div id="wait2">V</div><div id="chip">C</div><div id="flag">F</div><div id="bar" style="width: 50%; --pad: 12px">B</div>'
      + '<svg width="200" height="200"><g id="mark" transform="translate(40,30)"><rect width="20" height="20" fill="#fff"/></g></svg></div>',
    css: '.probe { opacity: 0; } #chip { transform: translateY(5px); }', fields: [], assets: [], fps: 25, settings: {}, resolution: { width: 400, height: 300 },
    js: window.NOACG_ANIM_RUNTIME.emitAnimRegion(data) + '\nfunction play() { return buildInTimeline(); }\nfunction next() { return revealNextStep(); }\nfunction stop() { return buildOutTimeline(); }\n',
  });
  const read = (w) => {
    const css = (id) => w.getComputedStyle(w.document.getElementById(id));
    return { wait: css('wait').opacity, wait2: css('wait2').opacity, chip: css('chip').transform, flag: `${css('flag').opacity} ${css('flag').visibility}`,
      bar: `${w.document.getElementById('bar').style.width} ${w.document.getElementById('bar').style.getPropertyValue('--pad')}`,
      mark: (({ x, y }) => `${Math.round(x)} ${Math.round(y)}`)(w.document.getElementById('mark').getBoundingClientRect()) };
  };
  const run = async (data, walk, out) => {
    const w = await window.__mountDesign(template(data));
    w.play(); w.__advance(1000);
    const first = read(w);
    walk(w); w.__advance(1000);
    const walked = read(w);
    if (out) { w.stop(); w.__advance(1000); }
    w.play(); w.__advance(1000);
    return { first, walked, again: read(w) };
  };
  const results = {};
  for (const out of [true, false]) {
    const tag = out ? 'Out then Take' : 'Take on air';
    results[`linear, ${tag}`] = await run({ version: 2, root: '.probe', speed: 1, steps }, (w) => w.next(), out);
    results[`machine path, ${tag}`] = await run({ version: 2, root: '.probe', speed: 1, steps, machine }, (w) => w.next(), out);
    results[`machine state, ${tag}`] = await run({ version: 2, root: '.probe', speed: 1, steps, machine }, (w) => w.noacgDispatch('score'), out);
  }
  document.getElementById('fx')?.remove();
  return results;
};

/** The edges of that rule. An arrow back to the first waypoint on air re-enters a state, not a
 *  Take, so another group keeps what its state shows. A settle (a snap to where the graphic is)
 *  keeps the rest of a layer outside the root, which its clear does not reach. And an SVG group the
 *  entrance moves and a later step turns is back where its markup drew it after a final rest.
 *  Runs in the browser. */
const STEP_REST_EDGES_PROBE = async () => {
  const fade = [{ time: 0, value: 1 }, { time: 0.3, value: 0 }];
  const steps = [
    { name: 'In', duration: 0.3, ease: 'none', layers: { '#g2': { x: [{ time: 0, value: -20 }, { time: 0.3, value: 0 }] } } },
    { name: 'Reveal', duration: 0.3, ease: 'none', hides: ['#strip'], layers: { '#strip': { opacity: fade }, '#g2': { rotation: [{ time: 0, value: 0 }, { time: 0.3, value: 40 }] } } },
    { name: 'Out', duration: 0.3, ease: 'none', layers: {} },
  ];
  const machine = { groups: [
    { id: 'main', initial: 'off', defaultPath: ['in', 'reveal', 'out'], states: [{ id: 'off' }, { id: 'in' }, { id: 'reveal' }, { id: 'out' }],
      transitions: [{ from: 'reveal', to: 'in', trigger: 'operator', event: 'again' }] },
    { id: 'side', initial: 'hidden', states: [{ id: 'hidden' },
      { id: 'shown', timeline: { name: 'Shown', duration: 0.3, ease: 'none', layers: { '#badge': { opacity: [{ time: 0, value: 0 }, { time: 0.3, value: 1 }] } } } }],
      transitions: [{ from: 'hidden', to: 'shown', trigger: 'operator', event: 'show' }] },
  ] };
  const w = await window.__mountDesign({
    html: '<div id="strip">S</div><div class="probe"><div id="badge">B</div>'
      + '<svg width="200" height="200"><g id="g2" transform="translate(60,50)"><rect width="20" height="20" fill="#fff"/></g></svg></div>',
    css: '.probe { opacity: 0; } #badge { opacity: 0; }', fields: [], assets: [], fps: 25, settings: {}, resolution: { width: 400, height: 300 },
    js: window.NOACG_ANIM_RUNTIME.emitAnimRegion({ version: 2, root: '.probe', speed: 1, steps, machine })
      + '\nfunction play() { return buildInTimeline(); }\nfunction next() { return revealNextStep(); }\nfunction stop() { return buildOutTimeline(); }\n',
  });
  const opacity = (id) => w.getComputedStyle(w.document.getElementById(id)).opacity;
  w.play(); w.__advance(1000);
  w.noacgDispatch('show'); w.__advance(1000);
  w.next(); w.__advance(1000);
  w.noacgDispatch('again'); w.__advance(1000);
  const backToFirst = { badge: opacity('badge'), side: w.noacgMachineState().groups.side };
  w.next(); w.__advance(1000);
  const hidden = opacity('strip');
  w.noacgSnap(w.noacgMachineState().groups, { timers: false }); w.__advance(1000);
  w.stop(); w.__advance(1000);
  w.play(); w.__advance(1000);
  const afterSettle = opacity('strip');
  w.stop(); w.__advance(1000);
  w.noacgSnap(null); w.__advance(100);
  const rested = w.document.getElementById('g2').getAttribute('transform');
  document.getElementById('fx')?.remove();
  return { backToFirst, hidden, afterSettle, rested };
};

/** One small graphic per way a rest can be lost between two Takes, each taken three times. Every
 *  `expect` is where the piece stands on air, as x y width height. Runs in the browser. */
const MOVES_BACK_PROBE = async () => {
  const to = (a, b) => [{ time: 0, value: a }, { time: 0.4, value: b }];
  const step = (name, layers, more = {}) => ({ name, duration: 0.4, ease: 'none', layers, ...more });
  const css = '.probe { opacity: 0; } #p { position: absolute; left: 100px; top: 100px; width: 100px; height: 40px; }';
  const html = (style = '') => `<div class="probe"><div id="p" style="${style}"></div></div>`;
  const drawn = (transform) => `<div class="probe" style="position:absolute;left:0;top:0"><svg style="display:block" width="800" height="400"><g id="p" transform="${transform}"><rect width="40" height="40"/></g></svg></div>`;
  const fade = { opacity: to(0, 1) }, grow = { scale: to(0.8, 1) }, slide = { y: to(0, 18) };
  const svgCss = '.probe { opacity: 0; }';
  const pushed = { js: "function update(x) { gsap.set('#p', { x: Number(x) }); }", before: '5', offAir: '30', expect: '130 100 100 40', first: '105 100 100 40' };
  const late = { out: { opacity: [{ time: 0, value: 1 }, { time: 0.8, value: 0 }], y: [{ time: 0.4, value: 0 }, { time: 0.8, value: 18 }] }, outMore: { duration: 0.8 }, firstOut: 200, firstAgainAt: 200 };
  const cases = {
    'scale in, y out': { in: grow, out: slide, expect: '100 100 100 40' },
    'x in, y out': { in: { x: to(-50, 0) }, out: slide, expect: '100 100 100 40' },
    'scaleX in, x out': { in: { scaleX: to(0, 1) }, out: { x: to(0, 30) }, expect: '100 100 100 40' },
    'y in, yPercent out': { in: { y: to(9, 0) }, out: { yPercent: to(0, 110) }, expect: '100 100 100 40' },
    'y in, scale out': { in: { y: to(9, 0) }, out: { scale: to(1, 0.5) }, expect: '100 100 100 40' },
    'scale in, x out in percent': { in: grow, out: { x: to('0%', '-110%') }, expect: '100 100 100 40' },
    'a builder brings it in': { in: {}, builder: "function build(t) { return gsap.fromTo(t, { scale: 0.5 }, { scale: 1, duration: 0.3 }); }", out: slide, expect: '100 100 100 40' },
    'the root itself': { root: '#p', in: grow, out: slide, expect: '100 100 100 40' },
    'placed by its stylesheet': { css: css + ' #p { transform: translate(-50%, -50%); }', in: grow, out: slide, expect: '50 80 100 40' },
    'placed by a style attribute, only Out moves it': { html: html('transform: translateX(50px)'), in: fade, out: slide, expect: '150 100 100 40' },
    'a drawn SVG group': { html: drawn('translate(100.3 100.7)'), css: svgCss, in: grow, out: { y: to(100.7, 118) }, expect: '100.3 100.7 40 40' },
    'a drawn SVG group only Out moves': { html: drawn('translate(100 100)'), css: svgCss, in: fade, out: { y: to(100, 118) }, expect: '100 100 40 40' },
    'a Next moves it the way Out does': { in: grow, next: step('Next', { '#p': { y: to(0, 50) } }), out: { y: to(50, 80) }, expect: '100 150 100 40' },
    'a call of a Next moves it': { in: grow, next: step('Next', {}, { calls: [{ call: 'go', time: 0 }] }), js: "function go() { gsap.to('#p', { x: 200, duration: 0.2 }); }", out: { x: to(200, 0) }, expect: '300 100 100 40' },
    'Out cuts the entrance short': { in: grow, out: slide, firstOut: 200, expect: '100 100 100 40' },
    'a Take cuts Out short': { in: grow, out: slide, againAt: 200, expect: '100 100 100 40' },
    'a drawn SVG group, a Take cuts Out before it moves': { html: drawn('translate(100 100)'), css: svgCss, in: fade, ...late, expect: '100 100 40 40' },
    'placed by a style attribute, a Take cuts Out before it moves': { html: html('transform: translateX(50px)'), in: fade, ...late, expect: '150 100 100 40' },
    'outside the root': { html: '<div class="probe">r</div><div id="p"></div>', in: grow, out: slide, expect: '100 100 100 40' },
    'outside the root, a Take cuts Out short': { html: '<div class="probe">r</div><div id="p"></div>', in: grow, out: slide, againAt: 200, expect: '100 100 100 40' },
    'a Next moves it another way': { in: grow, next: step('Next', { '#p': { x: to(0, 50) } }), out: slide, expect: '150 100 100 40' },
    'a Next moves it another way and a Take cuts Out short': { in: grow, next: step('Next', { '#p': { x: to(0, 50) } }), out: slide, againAt: 200, expect: '150 100 100 40' },
    'outside the root, after a Next that moves it another way': { html: '<div class="probe">r</div><div id="p"></div>', in: grow, next: step('Next', { '#p': { x: to(0, 50) } }), out: slide, expect: '150 100 100 40' },
    'a drawn SVG group a Next moves another way': { html: drawn('translate(100 100)'), css: svgCss, in: fade, next: step('Next', { '#p': { x: to(100, 150) } }), out: { y: to(100, 118) }, expect: '150 100 40 40' },
    'placed by the translate property, only Out moves it': { css: css + ' #p { translate: 50px 0; }', in: fade, out: slide, expect: '150 100 100 40' },
    'a second Take on air, after a call moved it': { in: grow, next: step('Next', {}, { calls: [{ call: 'go', time: 0 }] }), js: "function go() { gsap.to('#p', { x: 200, duration: 0.2 }); }", out: { x: to(200, 0) }, takeOnAir: true, beforeNext: true, expect: '100 100 100 40', first: '300 100 100 40' },
    'a reset on air, after a call moved a piece outside the root': { html: '<div class="probe">r</div><div id="p"></div>', in: grow, next: step('Next', {}, { calls: [{ call: 'go', time: 0 }] }), js: "function go() { gsap.to('#p', { x: 200, duration: 0.2 }); }", out: { x: to(200, 0) }, resetOnAir: true, beforeNext: true, expect: '100 100 100 40', first: '300 100 100 40' },
    'an Out no browser can select from still airs': { in: grow, out: {}, badOut: true, expect: '100 100 100 40' },
    'an Out of no length, then an update off air': { in: grow, out: { y: [{ time: 0, value: 18 }] }, outMore: { duration: 0 }, ...pushed },
    'a snap to Out, then an update off air': { in: grow, out: slide, snapOut: true, ...pushed },
    'a styled Take': { in: grow, out: slide, style: 'push-left', expect: '100 100 100 40' },
    // What the design's own code writes is not the exit's to undo.
    'update() moves it off air, past GSAP': { in: fade, out: slide, js: "function update(x) { document.getElementById('p').style.transform = 'translateX(' + x + 'px)'; }", before: '5', offAir: '300', expect: '400 100 100 40', first: '105 100 100 40' },
    'update() moves it while Out still fades': { in: grow, out: { y: to(0, 18), opacity: [{ time: 0, value: 1 }, { time: 0.8, value: 0 }] }, outMore: { duration: 0.8 }, js: "function update(y) { gsap.set('#p', { y: Number(y) }); }", inOut: '50', expect: '100 150 100 40', first: '100 100 100 40' },
    'update() moves the root while Out still runs': { root: '#p', in: grow, out: slide, outMore: { duration: 0.8 }, js: "function update(y) { gsap.set('#p', { y: Number(y) }); }", inOut: '50', expect: '100 150 100 40', first: '100 100 100 40' },
    "update() writes off air what Out ended on": { in: { y: to(9, 0) }, out: { scaleX: to(0.6, 0) }, js: "function update(x) { gsap.set('#p', { scaleX: Number(x), transformOrigin: '0 0' }); }", before: '0.6', offAir: '0', expect: '100 100 0 40', first: '100 100 60 40' },
  };
  const results = {};
  const mount = (c, data) => window.__mountDesign({
    html: c.html ?? html(), css: c.css ?? css, fields: [], assets: [], fps: 25, settings: {}, resolution: { width: 800, height: 400 },
    js: window.NOACG_ANIM_RUNTIME.emitAnimRegion(data) + `\n${c.js ?? ''}\n${c.builder ?? ''}`
      + '\nfunction play() { return buildInTimeline(); }\nfunction next() { return revealNextStep(); }\nfunction stop() { return buildOutTimeline(); }\n',
  });
  const box = (w) => {
    const r = w.document.getElementById('p').getBoundingClientRect();
    return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10).join(' ');
  };
  for (const [name, c] of Object.entries(cases)) {
    const data = { version: 2, root: c.root ?? '.probe', speed: 1, steps: [
      step('In', { '#p': c.in }, c.builder ? { dynamics: [{ build: 'build', target: '#p', time: 0 }] } : {}), ...(c.next ? [c.next] : []), step('Out', { [c.badOut ? '#1bad' : '#p']: c.badOut ? slide : c.out }, c.outMore),
    ] };
    if (c.style) data.machine = { groups: [{ id: 'main', initial: 'off', defaultPath: ['in', 'out'], states: [{ id: 'off' }, { id: 'in' }, { id: 'out' }],
      transitions: [{ from: 'off', to: 'in', trigger: 'operator', event: 'play', style: c.style, duration: 0.4 }] }] };
    const w = await mount(c, data), seen = [];
    if (c.before) w.update(c.before);
    for (let take = 0; take < 3; take++) {
      if (take && c.offAir) w.update(c.offAir);
      w.play();
      const cut = take === 0 && c.firstOut;
      w.__advance(cut || 1500);
      if (c.beforeNext && take) seen.push(box(w));
      if (c.next) { w.next(); w.__advance(1000); }
      if (c.takeOnAir && take === 0) { w.play(); w.__advance(1500); }
      if (c.resetOnAir && take === 0) { w.noacgSnap({ main: 'in' }); w.__advance(500); }
      if (!cut && !(c.beforeNext && take)) seen.push(box(w));
      if (c.badOut) break; // its Out never worked: the Take must
      if (c.snapOut) w.noacgSnap({ main: 'out' }); else w.stop();
      if (c.inOut) { w.__advance(600); w.update(c.inOut); }
      w.__advance((take === 0 && c.firstAgainAt) || c.againAt || 1500);
    }
    results[name] = { seen, expect: seen.map((_, i) => (i === 0 && c.first) || c.expect) };
  }
  // Seeking the exit back over its end shows the exit again (the editor's playhead).
  const w = await mount({}, { version: 2, root: '.probe', speed: 1, steps: [step('In', { '#p': grow }), { ...step('Out', { '#p': slide }), duration: 0.8 }] });
  w.play(); w.__advance(1000);
  const out = w.stop().pause(), seek = [];
  const at = (time, silent) => { out.time(time, silent); seek.push(box(w).split(' ')[1]); };
  for (const time of [0.6, 0.8, 0.6, 0.8]) at(time);
  // A silent seek runs no call: the last frame is the one Out drew, and the next Take still rests.
  at(0.6, true); at(0.8, true); at(0.6, true); at(0.8, true);
  w.play(); w.__advance(1000); seek.push(box(w).split(' ')[1]);
  document.getElementById('fx')?.remove();
  return { results, seek };
};

/** Every In and Out pair the wizard can make whose Out moves a piece another way than its In, one
 *  design per type and pair, taken twice in one document. Runs in the browser. */
const WIZARD_PAIRS = async ({ onAirMs, exitMs }) => {
  const { presetDonor, applyPresetData } = window.NOACG_PRESETS, { parseAnimData, spliceAnimData } = window.NOACG_ANIM_DATA;
  const move = /^(x|y|xPercent|yPercent|scale|scaleX|scaleY|rotation|rotationX|rotationY|skewX|skewY)$/;
  const seen = new Set(), differ = [];
  for (const variant of Object.values(window.NOACG_CATALOG.CATALOG).flat().filter(Boolean)) {
    const presets = variant.animationPresets ?? [], template = variant.create({}), data = parseAnimData(template.js);
    if (!data) continue;
    const donors = Object.fromEntries(presets.map((id) => [id, presetDonor(template, data, id)]));
    for (const from of presets) for (const to of presets) {
      const key = `${template.type}: ${from} in, ${to} out`;
      if (from === to || seen.has(key) || !donors[from] || !donors[to]) continue;
      const entered = applyPresetData(data, donors[from], 'in', 'all'), mixed = entered && applyPresetData(entered, donors[to], 'out', 'all');
      if (!mixed) continue;
      const first = mixed.steps[0].layers, last = mixed.steps.at(-1).layers;
      const moved = Object.keys(last).filter((selector) => Object.keys(first[selector] ?? {}).some((prop) => move.test(prop))
        && Object.keys(last[selector]).some((prop) => move.test(prop) && !first[selector][prop]));
      if (!moved.length) continue;
      seen.add(key);
      const w = await window.__mountDesign({ ...template, js: spliceAnimData(template.js, mixed) });
      const values = Object.fromEntries((template.fields ?? []).filter((f) => f.field).map((f) => [f.field, String(f.value ?? '')]));
      if (typeof w.update === 'function') w.update(JSON.stringify(values));
      const boxes = () => moved.flatMap((selector) => [...w.document.querySelectorAll(selector)].map((el) => {
        const r = el.getBoundingClientRect();
        return `${selector} ${[r.x, r.y, r.width, r.height].map(Math.round).join(' ')}`;
      }));
      w.play(); w.__advance(onAirMs);
      const one = boxes();
      w.stop(); w.__advance(exitMs);
      w.play(); w.__advance(onAirMs);
      const two = boxes(), at = one.findIndex((box, i) => box !== two[i]);
      if (at >= 0) differ.push(`${variant.id}, ${key}: ${one[at]}  vs  ${two[at]}`);
    }
  }
  document.getElementById('fx')?.remove();
  return { pairs: seen.size, differ };
};

const { ids: only } = parseOnly(process.argv.slice(2));

const started = Date.now();
const runs = await withBundledPage(SPECS, async (page) => {
  await installDrivenPage(page);
  const shipped = await page.evaluate(() =>
    Object.values(window.NOACG_CATALOG.CATALOG).flatMap((variants) => (variants ?? []).map((v) => v.id)).sort());
  // A mistyped id must not read as "swept, nothing wrong" (scripts/catalog-scope.mjs).
  const unknown = (only ?? []).filter((id) => !shipped.includes(id));
  if (unknown.length) throw new Error(`--only named id(s) the catalog does not ship: ${unknown.join(', ')}`);
  const ids = only ? shipped.filter((id) => only.includes(id)) : shipped;
  const run = (id, savedBeforeFix = null) =>
    page.evaluate(PLAY_AND_STOP, { id, repeatsMs: REPEATS_MS, onAirMs: ON_AIR_MS, exitMs: EXIT_MS, savedBeforeFix, head: ONE_TIME_OF_DAY });
  const current = [];
  for (const id of ids) current.push(await run(id));
  const saved = [];
  for (const id of SAVED_BEFORE_FIX) {
    if (ids.includes(id)) saved.push({ ...(await run(id, { source: GUARD_LINE.source, flags: GUARD_LINE.flags })), id: `${id} saved before the fix` });
  }
  return { current, saved, movesBack: await page.evaluate(MOVES_BACK_PROBE), wizard: await page.evaluate(WIZARD_PAIRS, { onAirMs: ON_AIR_MS, exitMs: EXIT_MS }), probe: await page.evaluate(OUT_RESIDUE_PROBE), drawn: await page.evaluate(DRAWN_TRANSFORM_PROBE), ownInline: await page.evaluate(OWN_INLINE_PROBE), ownInlineEdges: await page.evaluate(OWN_INLINE_EDGES_PROBE), stepRest: await page.evaluate(STEP_REST_PROBE), stepRestEdges: await page.evaluate(STEP_REST_EDGES_PROBE) };
});
const results = [...runs.current, ...runs.saved];

measured(runs.current.length, 'catalog designs stopped twice');
console.error(`[double-stop] ${results.length} designs, each stopped ${REPEATS_MS.length + 1} ways, in ${((Date.now() - started) / 1000).toFixed(1)} s`);

/** The first element whose pose differs, for a failure message a person can act on. */
function firstDifference(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return `${a[i]}  vs  ${b[i]}`;
  return null;
}

test('a design saved before the fix really had the guard taken out', () => {
  for (const r of runs.saved) assert.ok(r.unguarded, `${r.id}: its code carries no guard line to take out`);
});

// A stinger (the transitions) plays through and leaves by itself, so by the time Stop comes there
// is nothing on air for it to move.
test('a single Stop moves every design that is on air (the comparison below is not vacuous)', () => {
  const onAir = results.filter((r) => r.single.seenOnAir.length);
  // A slice can be all stingers; the whole catalog cannot.
  if (!only) assert.ok(onAir.length > results.length / 2, `only ${onAir.length} of ${results.length} designs were on air before Stop`);
  const still = onAir.filter((r) => !firstDifference(r.single.onAir, r.single.after)).map((r) => r.id);
  assert.deepEqual(still, [], `These designs looked the same before and after Stop: ${still.join(', ')}`);
});

test('an interpreter design is fully off air after a single Stop', () => {
  const up = results.filter((r) => r.single.root !== null && r.single.root !== '0').map((r) => `${r.id} (root opacity ${r.single.root})`);
  assert.deepEqual(up, []);
});

test('a second Stop, in the same instant or during the exit, ends where a single Stop does', () => {
  const frozen = [];
  for (const r of results) {
    for (const rep of r.repeats) {
      const diff = firstDifference(r.single.after, rep.after);
      if (diff) frozen.push(`${r.id} (second Stop at +${rep.ms} ms, root opacity ${rep.root}): ${diff}`);
    }
  }
  assert.deepEqual(frozen, [], `${frozen.length} repeated Stop(s) left a design somewhere a single Stop does not:\n${frozen.join('\n')}`);
});

test('a Take after the Out looks as the first Take did (#1795)', () => {
  const differ = [];
  for (const r of results.filter((x) => !x.rotates)) {
    const diff = r.followsWallClock
      ? firstDifference(r.single.onAirBesidePartner, r.single.againBesidePartner)
      : firstDifference(r.single.onAir, r.single.again);
    if (diff) differ.push(`${r.id}: ${diff}`);
  }
  assert.deepEqual(differ, [], `${differ.length} design(s) came back different after Out and Take:\n${differ.join('\n')}`);
});

test('a Take after the Out undoes what the Out wrote, and leaves an SVG group where its markup put it', () => {
  assert.equal(runs.probe.panel, '1', 'the panel the Out faded is back');
  assert.equal(runs.probe.mark, '1', 'the group the Out faded is back');
  assert.equal(runs.probe.transform, 'translate(40,30)', 'the group is back where its transform attribute put it');
});

for (const [name, { seen, expect }] of Object.entries(runs.movesBack.results)) {
  test(`three Takes rest at the same place: ${name} (#4526)`, () => assert.deepEqual(seen, expect));
}

test('a seek back over the end of Out shows the exit, not the rest it left behind (#4526)', () => {
  assert.deepEqual(runs.movesBack.seek, ['118', '100', '118', '100', '118', '118', '118', '118', '100']);
});

test('every In and Out pair the wizard offers rests where its first Take did (#4526)', () => {
  assert.ok(runs.wizard.pairs > 150, `only ${runs.wizard.pairs} pairs were walked`);
  assert.deepEqual(runs.wizard.differ, []);
});

for (const [road, { first, walked, again }] of Object.entries(runs.stepRest ?? {})) {
  test(`a Take re-arms what a step left: ${road} (#3212)`, () => {
    assert.notDeepEqual(walked, first, 'the walk changed the graphic (the comparison below is not vacuous)');
    assert.deepEqual(again, first, 'the second Take looks as the first did');
  });
}

test('an arrow back to the first waypoint on air is not a Take: another group keeps its look', () => {
  assert.deepEqual(runs.stepRestEdges.backToFirst, { badge: '1', side: 'shown' });
});

test('a settle keeps the rest of a layer outside the root, so the next Take still puts it back', () => {
  assert.equal(runs.stepRestEdges.hidden, '0', 'the step hid it (the comparison below is not vacuous)');
  assert.equal(runs.stepRestEdges.afterSettle, '1');
});

test('an SVG group the entrance moves and a later step turns rests where its markup drew it', () => {
  assert.equal(runs.stepRestEdges.rested, 'translate(60,50)');
});

// GSAP writes an SVG element's transform into its transform ATTRIBUTE and, from the second time
// it clears the element, removes that attribute: a frame's decorations, each a group placed by
// translate() and scale(), all landed on the artwork's corner the second time the graphic was
// rested. One reset keeps the attribute, so only a third Take shows it.
for (const [road, name] of [['snap', "the graphic's own snap"], ['preview', "the preview's reset"]]) {
  test(`${name} leaves an SVG group where its markup drew it, and puts back the one a cue moved`, () => {
    const { drawn, takes, rested } = runs.drawn[road];
    assert.notEqual(takes[0].moved.transform, drawn.moved.transform, 'the entrance moved the group (the comparison below is not vacuous)');
    for (const id of ['still', 'twin', 'moved', 'spun', 'turned']) {
      assert.equal(rested[id].transform, drawn[id].transform, `${id}: at rest after three resets, the transform its markup gave it`);
      assert.equal(rested[id].box, drawn[id].box, `${id}: at rest, drawn where it was at load`);
      for (const take of [1, 2]) assert.equal(takes[take][id].box, takes[0][id].box, `${id}: Take ${take + 1} looks as the first did`);
    }
    assert.equal(rested.placed.transform, 'translate(300 250)', 'a group the design placed itself stays where that put it');
  });
}

test('parts placed with style attributes stay in place when an output reloads or a snap comes (#4457)', () => {
  const { drawn, taken, snapped, revealed, back, rested, parked, reloaded, designs } = runs.ownInline;
  assert.match(taken.still, /^210px 30px .* rgb\(9, 8, 7\) .* 3$/, 'the part is placed by its style attribute');
  assert.match(taken.told, /^400px 150px /, 'update() moved a part');
  assert.deepEqual(snapped, taken, 'a snap on air moves nothing');
  assert.match(revealed.answer, / block /, 'a call showed the answer');
  assert.match(revealed.late, / block /, 'and later another part');
  assert.match(taken.eased, /^400px /, 'update() eased a part to its place');
  assert.match(revealed.sized, /^10px 290px 60px /, 'a builder sized a part');
  assert.deepEqual(back, taken, 'going back hides the answer again and undoes the builder');
  assert.deepEqual(reloaded, taken, 'neither does the output reloading');
  for (const [road, now] of [['the snap', rested], ["the preview's reset", parked]]) {
    for (const id of ['still', 'moved', 'faded', 'grown', 'bare', 'ink', 'row']) assert.equal(now[id], drawn[id], `${id}: ${road} rests it as it was drawn`);
    assert.equal(now.told, taken.told, `${road} keeps what update() wrote`);
    assert.equal(now.shown, taken.shown, `${road} does not hide a part update() showed`);
  }
  for (const [id, { before, after }] of Object.entries(designs)) {
    assert.match(before, /%$/, `${id} places the part inline`);
    assert.equal(after, before, `${id}: the part is where it was`);
  }
});

test("what the design's code changed is never put back, and the edges of the note keep their place", () => {
  for (const [when, look] of Object.entries(runs.ownInlineEdges.seen)) {
    assert.deepEqual(look, { sent: '0', pushed: '0 0', shown: '1', dim: '0.4', extra: '210px', root: '40 20' }, when);
  }
  assert.equal(runs.ownInlineEdges.rest, '0', 'a root its markup hides is hidden at rest');
});

test('nothing a viewer could see is left on air after Stop', () => {
  const left = [];
  for (const r of results) {
    if (r.single.seenAfter.length) left.push(`${r.id} (one Stop): ${r.single.seenAfter.slice(0, 4).join(', ')}`);
    for (const rep of r.repeats) {
      if (rep.seenAfter.length) left.push(`${r.id} (second Stop at +${rep.ms} ms): ${rep.seenAfter.slice(0, 4).join(', ')}`);
    }
  }
  assert.deepEqual(left, []);
});
