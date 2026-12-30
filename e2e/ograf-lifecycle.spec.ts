// covers: src/export/targets/ograf.ts
// focus
// critical: export-portability
//
// AN OGRAF GRAPHIC RUNS ITS TEMPLATE'S LIFECYCLE AS A PAGE DOES. Under SPX and CasparCG the
// template IS a page: its DOM-ready code waits for DOMContentLoaded, which fires once its whole
// script has run, and its timers end with the page. Inside an OGraf renderer the same code runs
// as a component of a page that loaded long ago and outlives it, so graphic.mjs gives the
// template both halves back: its DOM-ready code runs after its whole script (#964), and dispose()
// stops the timers its code started (#989) and removes the listeners and observers it added (#998).
// A graphic set to leave by itself after N ms leaves after its entrance and that hold, as it does
// in the studio preview, SPX and the HTML overlay, unless a later action or dispose() cancels it
// (#1012).
//
// Every package is built by the real OGraf target from a template the real generators made, and
// mounted the way a renderer mounts it: import graphic.mjs, define the element, append it, load().
// The renderer page runs on Playwright's paused clock, so time moves only when a case moves it.

import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { installGraphicBody } from './_graphicBody';
import { graphicTemplate, ografFiles, type GraphicSource } from './_ografBuild';
import { dropSvg, intoProduction } from './_svg-import';
import { installDoor } from './_door';
import { TEXT_FIT_RUNTIME_JS } from '../src/templates/shared/textFit';

// This file serves documents the app does not boot; they need the door too (e2e/_door.ts).
test.beforeEach(({ context }) => installDoor(context));

const ORIGIN = 'http://ograf-lifecycle.local';
const START = new Date('2026-10-11T12:00:00Z');
const PAUSED_AT = new Date('2026-10-11T12:00:30Z');

type Result = { statusCode: number; statusMessage?: string; currentStep?: number };
type Action = 'load' | 'playAction' | 'stopAction' | 'updateAction' | 'customAction' | 'dispose';
type Driver = HTMLElement & Record<Action, (p: unknown) => Promise<Result>>;
/** A graphic to build, or one the import road already made, with its SPX `out` setting when the case sets one. */
type Source = (GraphicSource | { kind: 'made'; template: unknown }) & { out?: string };

/**
 * Build each source's package in the app, then open a bare renderer page serving each under
 * `/<key>/`. Answers the packages' files by key.
 */
async function openRenderer(page: Page, sources: Record<string, Source>) {
  await page.goto('/app');
  const packages = new Map<string, Map<string, Buffer>>();
  for (const [key, source] of Object.entries(sources)) {
    const template = (source.kind === 'made' ? source.template : await graphicTemplate(page, source)) as { settings: Record<string, string> };
    const files = await ografFiles(page, source.out ? { ...template, settings: { ...template.settings, out: source.out } } : template);
    if (typeof files !== 'object') throw new Error(`${key} did not build: ${files}`);
    packages.set(key, files);
  }
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\//, '');
    if (path === '') return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><head><meta charset="utf-8"><title>Renderer</title></head><body></body></html>' });
    const [key, ...rest] = path.split('/');
    const body = packages.get(key)?.get(rest.join('/'));
    if (body == null) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, contentType: /\.m?js$/.test(path) ? 'application/javascript' : 'application/octet-stream', body });
  });
  await installGraphicBody(page);
  await page.clock.install({ time: START });
  await page.goto(`${ORIGIN}/`);
  await page.clock.pauseAt(PAUSED_AT);
  return packages;
}

/** Mount one package and call `action` on it; `load` mounts it first. Answers the ReturnPayload. */
async function act(page: Page, key: string, action: Action, given?: unknown): Promise<Result> {
  return page.evaluate(async ({ origin, key, action, given }) => {
    let el = document.querySelector(`[data-key="${key}"]`) as Driver | null;
    if (!el) {
      const mod = await import(`${origin}/${key}/graphic.mjs`);
      customElements.define(`lifecycle-${key}`, mod.default);
      el = document.createElement(`lifecycle-${key}`) as Driver;
      el.dataset.key = key;
      document.body.appendChild(el);
    }
    const params = given ?? (action === 'load' ? { data: {}, renderType: 'realtime', renderCharacteristics: {} } : {});
    const { statusCode, statusMessage, currentStep } = await el[action](params);
    return { statusCode, statusMessage, currentStep };
  }, { origin: ORIGIN, key, action, given });
}

/**
 * The DOM-ready pattern every generated runtime uses, with a variable assigned BELOW it, where
 * sb21's animation region sets its machine. On a page the DOM-ready code sees the variable set.
 */
const READY_PROBE_JS = `
function readyProbe() {
  var probe = document.getElementById('ready-probe');
  probe.setAttribute('data-runs', String(Number(probe.getAttribute('data-runs') || 0) + 1));
  probe.setAttribute('data-later', String(readyProbeLater));
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', readyProbe);
} else {
  readyProbe();
}
var readyProbeLater = 'set';`;

test("a template's DOM-ready code runs once its whole script has, as on a page (#964)", async ({ page }) => {
  await openRenderer(page, {
    probe: { kind: 'probe', name: 'Ready Probe', html: '<div id="ready-probe"></div>', css: '', js: READY_PROBE_JS },
    sb21: { kind: 'design', id: 'sb21' },
    sb22: { kind: 'design', id: 'sb22' },
  });
  expect(await act(page, 'probe', 'load')).toEqual({ statusCode: 200 });
  const probe = await page.evaluate(() => {
    const el = graphicBody(document.querySelector('[data-key="probe"]')!).querySelector('#ready-probe')!;
    return { runs: el.getAttribute('data-runs'), later: el.getAttribute('data-later') };
  });
  expect.soft(probe, 'the DOM-ready code ran before the rest of the script, or not exactly once').toEqual({ runs: '1', later: 'set' });
  // The designs the issue reported: their DOM-ready repaint reads the machine their animation region sets.
  for (const key of ['sb21', 'sb22']) {
    expect(await act(page, key, 'load'), `${key} did not load`).toEqual({ statusCode: 200 });
    expect(await act(page, key, 'playAction'), `${key} did not play`).toMatchObject({ statusCode: 200 });
  }
});

/**
 * One timer of each kind, each counting into the probe for as long as it runs: two by bare call,
 * as the generated runtimes write them, and the frames through `window` under a binding of the
 * template's own named like the timer, as hand-written code may (it must neither stop the package
 * from parsing nor escape dispose()).
 */
const TIMER_PROBE_JS = `
function timerProbe(kind) {
  var probe = document.getElementById('timer-probe');
  probe.setAttribute('data-' + kind, String(Number(probe.getAttribute('data-' + kind) || 0) + 1));
}
setInterval(function () { timerProbe('interval'); }, 100);
(function again() { timerProbe('timeout'); setTimeout(again, 100); })();
const requestAnimationFrame = window.requestAnimationFrame;
(function frame() { timerProbe('frame'); requestAnimationFrame(frame); })();`;

test('dispose() stops the timers the template started, so a countdown stops counting (#989)', async ({ page }) => {
  await openRenderer(page, {
    gt09: { kind: 'design', id: 'gt09' },
    probe: { kind: 'probe', name: 'Timer Probe', html: '<div id="timer-probe"></div>', css: '', js: TIMER_PROBE_JS },
  });
  for (const key of ['gt09', 'probe']) {
    expect(await act(page, key, 'load'), `${key} did not load`).toEqual({ statusCode: 200 });
    expect(await act(page, key, 'playAction'), `${key} did not play`).toMatchObject({ statusCode: 200 });
  }
  // What each one's timers write, read off its canvas, which stays readable once it is off the page.
  const canvases = await page.evaluateHandle(() => {
    const canvas = (key: string) => graphicBody(document.querySelector(`[data-key="${key}"]`)!);
    return { gt09: canvas('gt09'), probe: canvas('probe') };
  });
  const counts = () => canvases.evaluate(({ gt09, probe }) => {
    const p = probe.querySelector('#timer-probe')!;
    return {
      clock: gt09.querySelector('.game-timer-clock')!.textContent,
      interval: p.getAttribute('data-interval'),
      timeout: p.getAttribute('data-timeout'),
      frame: p.getAttribute('data-frame'),
    };
  });
  const started = await counts();
  await page.clock.runFor(1_500);
  const running = await counts();
  for (const key of ['clock', 'interval', 'timeout', 'frame'] as const) {
    expect(running[key], `the ${key} was not running before dispose() - nothing was proven`).not.toBe(started[key]);
  }
  for (const key of ['gt09', 'probe']) expect(await act(page, key, 'dispose')).toEqual({ statusCode: 200 });
  const disposed = await counts();
  await page.clock.runFor(1_500);
  expect(await counts(), "a timer the template started still runs after dispose()").toEqual(disposed);
});

/**
 * One listener on each object the renderer owns, added the ways the runtimes add them (the
 * document, the page's font set, the window) and the way hand-written code may (a bare call), and
 * a ResizeObserver on the probe itself, each counting into the probe for as long as it is attached.
 * The probe is held from the start, so it can still count once dispose() has taken it off the page.
 */
const LISTENER_PROBE_JS = `
var listenerProbeEl = document.getElementById('listener-probe');
function listenerProbe(kind) {
  listenerProbeEl.setAttribute('data-' + kind, String(Number(listenerProbeEl.getAttribute('data-' + kind) || 0) + 1));
}
document.addEventListener('probe', function () { listenerProbe('document'); });
document.fonts.addEventListener('loadingdone', function () { listenerProbe('fonts'); });
window.addEventListener('probe', function () { listenerProbe('window'); });
addEventListener('bare-probe', function () { listenerProbe('bare'); });
new ResizeObserver(function () { listenerProbe('resize'); }).observe(listenerProbeEl);`;

test('dispose() removes the listeners and observers the template added (#998)', async ({ page }) => {
  await openRenderer(page, {
    svg01: { kind: 'design', id: 'svg01' },
    probe: { kind: 'probe', name: 'Listener Probe', html: '<div id="listener-probe"></div>', css: '#listener-probe { width: 10px; height: 10px; }', js: LISTENER_PROBE_JS },
  });
  // The page's own font set, counting what is listening on it: svg01 refits its text on `loadingdone`.
  await page.evaluate(() => {
    const fonts = document.fonts as FontFaceSet & { listening?: Set<unknown> };
    const listening = (fonts.listening = new Set());
    const add = fonts.addEventListener.bind(fonts);
    const remove = fonts.removeEventListener.bind(fonts);
    fonts.addEventListener = (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => { listening.add(listener); add(type, listener, options); };
    fonts.removeEventListener = (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) => { listening.delete(listener); remove(type, listener, options); };
  });
  const fontListeners = () => page.evaluate(() => (document.fonts as FontFaceSet & { listening: Set<unknown> }).listening.size);
  for (const key of ['svg01', 'probe']) {
    expect(await act(page, key, 'load'), `${key} did not load`).toEqual({ statusCode: 200 });
    expect(await act(page, key, 'playAction'), `${key} did not play`).toMatchObject({ statusCode: 200 });
  }
  expect(await fontListeners(), 'svg01 and the probe did not both listen on the font set - nothing was proven').toBeGreaterThanOrEqual(2);
  const probe = await page.evaluateHandle(() => graphicBody(document.querySelector('[data-key="probe"]')!).querySelector('#listener-probe')!);
  const counts = () => probe.evaluate((el) => Object.fromEntries(['document', 'fonts', 'window', 'bare', 'resize'].map((kind) => [kind, el.getAttribute(`data-${kind}`)])));
  // Each event once, and a resize of the probe, put back on the page if dispose() took it off. A
  // fresh observer's first answer marks the rendering step every observer still attached answers in.
  const fire = () => probe.evaluate(async (el) => {
    document.dispatchEvent(new Event('probe'));
    document.fonts.dispatchEvent(new Event('loadingdone'));
    window.dispatchEvent(new Event('probe'));
    window.dispatchEvent(new Event('bare-probe'));
    if (!el.isConnected) document.body.appendChild(el);
    el.style.width = `${el.offsetWidth + 7}px`;
    el.style.height = '10px';
    await new Promise<void>((resolve) => new ResizeObserver((_, observer) => { observer.disconnect(); resolve(); }).observe(el));
  });
  const started = await counts();
  await fire();
  const attached = await counts();
  for (const kind of Object.keys(attached)) {
    expect(attached[kind], `the ${kind} listener was not attached before dispose() - nothing was proven`).not.toBe(started[kind]);
  }
  for (const key of ['svg01', 'probe']) expect(await act(page, key, 'dispose')).toEqual({ statusCode: 200 });
  expect.soft(await fontListeners(), 'a graphic still listens on the font set after dispose()').toBe(0);
  const disposed = await counts();
  await fire();
  expect(await counts(), 'a listener or observer the template added still answers after dispose()').toEqual(disposed);
});

/**
 * The placed-text fit, as a design with a shrink line carries it, and a count of its fits kept on a
 * probe held from the start. update() calls `fitPlacedText` by name, as the late-face refit does.
 */
const PLACED_FIT_PROBE_JS = `${TEXT_FIT_RUNTIME_JS}
var placedFitProbeEl = document.getElementById('placed-fit-probe');
var placedFitProbeFit = fitPlacedText;
fitPlacedText = function () {
  placedFitProbeEl.setAttribute('data-fits', String(Number(placedFitProbeEl.getAttribute('data-fits') || 0) + 1));
  placedFitProbeFit();
};`;

test('a graphic disposed before the fonts are ready leaves no late-face refit behind (#3034)', async ({ page }) => {
  await openRenderer(page, {
    fit: { kind: 'probe', name: 'Placed Fit Probe', html: '<div style="width:200px"><span id="placed-fit-probe" data-fit="shrink">Maximilian Oberhausen</span></div>', css: '', js: PLACED_FIT_PROBE_JS },
  });
  // Another graphic's face is still loading, so the page's fonts are not ready: its file is held.
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(`${ORIGIN}/held-face.woff2`, async (route) => { await held; await route.fulfill({ status: 404, body: '' }); });
  await page.evaluate(() => {
    const fonts = document.fonts as FontFaceSet & { listening?: Set<unknown> };
    const listening = (fonts.listening = new Set());
    const add = fonts.addEventListener.bind(fonts);
    const remove = fonts.removeEventListener.bind(fonts);
    fonts.addEventListener = (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => { if (type === 'loadingdone') listening.add(listener); add(type, listener, options); };
    fonts.removeEventListener = (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) => { listening.delete(listener); remove(type, listener, options); };
    const face = new FontFace('HeldFace', 'url(/held-face.woff2)');
    fonts.add(face);
    void face.load().catch(() => {});
  });
  const fontListeners = () => page.evaluate(() => (document.fonts as FontFaceSet & { listening: Set<unknown> }).listening.size);
  expect(await page.evaluate(() => document.fonts.status), 'the fonts were ready before the graphic loaded - nothing was proven').toBe('loading');
  expect(await act(page, 'fit', 'load', { data: { f0: 'Maximilian Oberhausen' }, renderType: 'realtime', renderCharacteristics: {} })).toEqual({ statusCode: 200 });
  const probe = await page.evaluateHandle(() => graphicBody(document.querySelector('[data-key="fit"]')!).querySelector('#placed-fit-probe')!);
  const fits = () => probe.evaluate((el) => Number(el.getAttribute('data-fits') || 0));
  expect(await fits(), 'update() did not reach the counted fit - nothing was proven').toBeGreaterThan(0);
  expect(await act(page, 'fit', 'dispose')).toEqual({ statusCode: 200 });
  // The held face fails, so the fonts are ready, and the fit's own ready pass has had its turn.
  release();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  expect.soft(await fontListeners(), 'the disposed graphic still listens for faces landing').toBe(0);
  const disposed = await fits();
  // A face another graphic loads later.
  await page.evaluate(() => document.fonts.dispatchEvent(new Event('loadingdone')));
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  expect(await fits(), 'a later face refit the disposed graphic').toBe(disposed);
});

/** Counts each exit the graphic plays: the template's own stop(), wrapped where it is declared. */
const EXIT_PROBE_JS = `
var exitProbeStop = stop;
stop = function () {
  var probe = document.getElementById('exit-probe');
  probe.setAttribute('data-exits', String(Number(probe.getAttribute('data-exits') || 0) + 1));
  return exitProbeStop.apply(this, arguments);
};`;

test('a graphic set to leave by itself leaves after its entrance and hold, unless a later action cancels it (#1012)', async ({ page }) => {
  const HOLD = 3_000;
  const outs: Record<string, string> = { timed: String(HOLD), manual: 'manual', stopped: String(HOLD), replayed: String(HOLD), disposed: String(HOLD) };
  const keys = Object.keys(outs);
  const packages = await openRenderer(page, Object.fromEntries(keys.map((key): [string, Source] => [
    key,
    { kind: 'probe', name: `Exit Probe ${key}`, html: '<div id="exit-probe"></div>', css: '', js: EXIT_PROBE_JS, out: outs[key] },
  ])));
  // The entrance, read off the manifest: a timed playAction lasts the entrance, the hold and the exit.
  const manifestOf = (key: string) => {
    const files = packages.get(key)!;
    const name = [...files.keys()].find((file) => file.endsWith('.ograf.json'))!;
    return JSON.parse(files.get(name)!.toString('utf8')) as { stepCount: number; actionDurations: Array<{ type: string; duration: number }> };
  };
  const timed = manifestOf('timed');
  const duration = (type: string) => timed.actionDurations.find((d) => d.type === type)!.duration;
  const entrance = duration('playAction') - HOLD - duration('stopAction');
  expect(timed.stepCount, 'a timed graphic plays in and out by itself').toBe(0);
  expect(manifestOf('manual').stepCount).toBe(1);
  expect(entrance, 'the probe has no entrance, so nothing proves the hold starts after it').toBeGreaterThan(0);

  for (const key of keys) expect(await act(page, key, 'load'), `${key} did not load`).toEqual({ statusCode: 200 });
  // Each probe element is held from the start, so it can still count once dispose() has taken it off the page.
  const probes = await page.evaluateHandle((keys) => keys.map((key) => graphicBody(document.querySelector(`[data-key="${key}"]`)!).querySelector('#exit-probe')!), keys);
  const exits = () => probes.evaluate((els, keys) => Object.fromEntries(els.map((el, i) => [keys[i], Number(el.getAttribute('data-exits') || 0)])), keys);

  expect(await act(page, 'timed', 'playAction'), 'a timed graphic has no step to report').toEqual({ statusCode: 200 });
  expect(await act(page, 'manual', 'playAction')).toEqual({ statusCode: 200, currentStep: 0 });
  for (const key of ['stopped', 'replayed', 'disposed']) expect(await act(page, key, 'playAction')).toEqual({ statusCode: 200 });
  await page.clock.runFor(1_000);
  expect(await act(page, 'stopped', 'stopAction')).toEqual({ statusCode: 200 });
  expect(await act(page, 'disposed', 'dispose')).toEqual({ statusCode: 200 });
  await page.clock.runFor(1_000);
  expect(await act(page, 'replayed', 'playAction')).toEqual({ statusCode: 200 });
  // 2 s in. The first plays' holds end HOLD after their entrances have landed.
  await page.clock.runFor(entrance + HOLD - 2_000 - 50);
  expect(await exits(), 'a timed graphic left before its entrance and hold were over').toEqual({ timed: 0, manual: 0, stopped: 1, replayed: 0, disposed: 0 });
  await page.clock.runFor(100);
  expect(await exits(), 'the timed graphic did not leave by itself, or a cancelled exit still ran').toEqual({ timed: 1, manual: 0, stopped: 1, replayed: 0, disposed: 0 });
  // The second play scheduled an exit of its own, 2 s after the first one's.
  await page.clock.runFor(2_000);
  expect(await exits(), 'a replayed graphic did not leave after its second hold').toEqual({ timed: 1, manual: 0, stopped: 1, replayed: 1, disposed: 0 });
  await page.clock.runFor(10_000);
  expect(await exits(), 'a graphic waiting for Stop left by itself, or an exit ran twice').toEqual({ timed: 1, manual: 0, stopped: 1, replayed: 1, disposed: 0 });
});

/** A hand-written entrance the export cannot read: one second, counting how often it is built.
 *  Before #3534 the Graphic built a second copy after play() to measure it. */
const HANDWRITTEN_JS = `
function handProbe() { return document.getElementById('hand-probe'); }
function handCount(name) { handProbe().setAttribute(name, String(Number(handProbe().getAttribute(name) || 0) + 1)); }
function buildInTimeline() {
  handCount('data-builds');
  var tl = gsap.timeline();
  tl.to(handProbe(), { x: 100, duration: 1 });
  return tl;
}
function play() { buildInTimeline(); }
function stop() { handCount('data-exits'); }
function update() {}
function next() { return null; }`;

/** The same entrance built before Play, at load, and only restarted by play(): nothing to keep, so it is measured as before. */
const PREBUILT_JS = HANDWRITTEN_JS.replace('function play() { buildInTimeline(); }', 'var handEntrance = null;\nfunction play() { handEntrance.restart(); }')
  .replace('function update() {}', 'function update() { if (!handEntrance) handEntrance = buildInTimeline().pause(); }');

test('a timed graphic measures the entrance its play built, so a ticker keeps its live speed and the hold is unchanged (#3534)', async ({ page }) => {
  await page.goto('/app');
  const { ticker, hand, prebuilt, speedField } = await page.evaluate(async ({ js, prebuiltJs }) => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const ticker = variantById('tk01')!.create({} as never);
    const base = variantById('lt01')!.create({} as never);
    const speed = ticker.fields.find((f) => /speed/i.test(f.title ?? ''))!;
    return {
      ticker: { ...ticker, settings: { ...ticker.settings, out: '60000' } },
      hand: { ...base, name: 'Hand Probe', html: base.html.replace('</body>', '<div id="hand-probe"></div></body>'), js, settings: { ...base.settings, out: '1500' } },
      prebuilt: { ...base, name: 'Prebuilt Probe', html: base.html.replace('</body>', '<div id="hand-probe"></div></body>'), js: prebuiltJs, settings: { ...base.settings, out: '1500' } },
      speedField: speed.field,
    };
  }, { js: HANDWRITTEN_JS, prebuiltJs: PREBUILT_JS });
  await openRenderer(page, { ticker: { kind: 'made', template: ticker }, hand: { kind: 'made', template: hand }, prebuilt: { kind: 'made', template: prebuilt } });
  for (const key of ['ticker', 'hand', 'prebuilt']) {
    expect(await act(page, key, 'load'), `${key} did not load`).toEqual({ statusCode: 200 });
    expect(await act(page, key, 'playAction'), `${key} did not play`).toEqual({ statusCode: 200 });
  }
  const counts = (key: string) => page.evaluate((key) => {
    const el = graphicBody(document.querySelector(`[data-key="${key}"]`)!).querySelector('#hand-probe')!;
    return { builds: Number(el.getAttribute('data-builds') || 0), exits: Number(el.getAttribute('data-exits') || 0) };
  }, key);
  const handCounts = () => counts('hand');
  const prebuiltExits = async () => (await counts('prebuilt')).exits;
  // The hold starts once the one-second entrance has landed, measured off the timeline play() built.
  await page.clock.runFor(2_450);
  expect(await handCounts(), 'built once by play(), and still on air before entrance plus hold').toEqual({ builds: 1, exits: 0 });
  expect(await prebuiltExits(), 'an entrance built before Play still holds after it').toBe(0);
  await page.clock.runFor(100);
  expect(await handCounts(), 'left by itself after entrance plus hold').toEqual({ builds: 1, exits: 1 });
  expect(await prebuiltExits(), 'an entrance built before Play leaves after entrance plus hold').toBe(1);

  // The ticker's strip, read off its live transform: a speed change on air reaches the marquee.
  // A catalog ticker's entrance is read at export time, so this half guards the Graphic's timed
  // play path; the hand-written half above is the one the old second build fails.
  const trackX = () => page.evaluate(() => {
    const track = graphicBody(document.querySelector('[data-key="ticker"]')!).querySelector('#ticker-track')!;
    return new DOMMatrix(getComputedStyle(track).transform).m41;
  });
  const travel = async () => {
    const from = await trackX();
    await page.clock.runFor(500);
    return Math.abs((await trackX()) - from);
  };
  const before = await travel();
  expect(before).toBeGreaterThan(10);
  expect(await act(page, 'ticker', 'updateAction', { data: { [speedField]: '400' } })).toMatchObject({ statusCode: 200 });
  const after = await travel();
  expect(after, `travel per half second: ${before.toFixed(0)}px before, ${after.toFixed(0)}px after 400%`).toBeGreaterThan(before * 2.5);
});

// ── GENERATED IMPORTED PACKAGES IN A HOST WITH NO WIRE (docs/work-specs/jev-svg-import row 29, AC-16) ──
//
// Standalone-host capability, not hosted recovery: the package is the one the import road saved,
// built by the real OGraf target, and nothing but the renderer's own calls reaches it. No server
// stamps its clock, so a Start, a Take or a correction counts from the renderer's own clock, and
// there is no log to rejoin after a reboot. Hosted recovery is e2e/configured/scorebug-output.spec.ts.
// Physical studio acceptance is not claimed here.

const SCORE_CLOCK_SVG = fileURLToPath(new URL('./fixtures/jev-svg/dev/score-clock-1.svg', import.meta.url));
const CREDITS_SVG = fileURLToPath(new URL('./fixtures/jev-svg/dev/credits-1.svg', import.meta.url));

/** Import `svg` through the wizard, let `choose` set its behaviour, finish it into a new
 *  production, and answer the graphic the library saved. */
async function imported(page: Page, svg: string, name: string, choose: () => Promise<void>): Promise<unknown> {
  await page.goto('/app');
  await dropSvg(page, svg);
  await choose();
  await intoProduction(page, name, `${name} Show`);
  return page.evaluate(async (name) => {
    const { loadGraphics } = await __noacgImport('/src/model/library.ts');
    return loadGraphics().find((g) => g.name === name)!.template;
  }, name);
}

/** The text a mounted package shows in `selector`, inside its own body. */
const shown = (page: Page, key: string, selector: string) =>
  page.evaluate(({ key, selector }) => Array.from(graphicBody(document.querySelector(`[data-key="${key}"]`)!).querySelectorAll(selector)).map((el) => (el.textContent ?? '').trim()), { key, selector });
const clockOf = async (page: Page, key: string) => (await shown(page, key, '.imported-design-clock'))[0];

test('an imported clock made by the import road starts, holds, takes a correction and resets on OGraf custom actions', async ({ page }) => {
  const choose = (mode: string) => async () => {
    // The drawing reads as a scoreboard, whose buttons are not what this is about.
    const kind = page.getByTestId('map-svg-behaviour-kind');
    await expect(kind).toHaveValue('score');
    await kind.selectOption('none');
    await page.getByTestId('map-svg-clock-mode').selectOption(mode);
  };
  const countUp = await imported(page, SCORE_CLOCK_SVG, 'Host Count Up', choose('count-up'));
  const duration = await imported(page, SCORE_CLOCK_SVG, 'Host Duration', choose('duration'));
  const packages = await openRenderer(page, { up: { kind: 'made', template: countUp }, down: { kind: 'made', template: duration } });
  // The operator's clock buttons are the manifest's custom actions, so any OGraf host offers them.
  const manifest = JSON.parse([...packages.get('up')!].find(([name]) => name.endsWith('.ograf.json'))![1].toString('utf8')) as { customActions: Array<{ id: string }> };
  expect(manifest.customActions.map((a) => a.id)).toEqual(['clock_start', 'clock_pause', 'clock_reset']);
  const custom = (key: string, id: string) => act(page, key, 'customAction', { id });

  // COUNTING UP waits for Start: a Take shows the drawn time and holds it.
  expect(await act(page, 'up', 'load')).toEqual({ statusCode: 200 });
  expect(await act(page, 'up', 'playAction')).toMatchObject({ statusCode: 200 });
  await page.clock.runFor(3_000);
  expect(await clockOf(page, 'up')).toBe('12:08');
  // Half a second over each whole count: an event fires a frame after its call, as on any host.
  expect(await custom('up', 'clock_start')).toMatchObject({ statusCode: 200 });
  await page.clock.runFor(3_500);
  expect(await clockOf(page, 'up'), 'Start counts on the renderer\'s own clock').toBe('12:11');
  expect(await custom('up', 'clock_pause')).toMatchObject({ statusCode: 200 });
  await page.clock.runFor(5_000);
  expect(await clockOf(page, 'up'), 'Pause holds').toBe('12:11');
  // A correction typed while held is the time shown, and Start counts on from it.
  expect(await act(page, 'up', 'updateAction', { data: { f2: '5:00' } })).toMatchObject({ statusCode: 200 });
  await page.clock.runFor(1_000);
  expect(await clockOf(page, 'up')).toBe('5:00');
  await custom('up', 'clock_start');
  await page.clock.runFor(2_500);
  expect(await clockOf(page, 'up')).toBe('5:02');
  // A score sent while it runs leaves the clock alone.
  await act(page, 'up', 'updateAction', { data: { f1: 7 } });
  await page.clock.runFor(1_000);
  expect(await shown(page, 'up', '#f1')).toEqual(['7']);
  expect(await clockOf(page, 'up')).toBe('5:03');
  // Reset is the drawn time, held; the score stays.
  await custom('up', 'clock_reset');
  await page.clock.runFor(2_000);
  expect(await clockOf(page, 'up')).toBe('12:08');
  expect(await shown(page, 'up', '#f1')).toEqual(['7']);

  // A DURATION starts on the Take, counted from the renderer's own Take with no wire to stamp it.
  expect(await act(page, 'down', 'load')).toEqual({ statusCode: 200 });
  await page.clock.runFor(2_000);
  expect(await clockOf(page, 'down'), 'off air it waits').toBe('12:08');
  expect(await act(page, 'down', 'playAction')).toMatchObject({ statusCode: 200 });
  await page.clock.runFor(3_500);
  expect(await clockOf(page, 'down')).toBe('12:05');
  await custom('down', 'clock_pause');
  await page.clock.runFor(4_000);
  expect(await clockOf(page, 'down')).toBe('12:05');
  await custom('down', 'clock_reset');
  await page.clock.runFor(1_000);
  expect(await clockOf(page, 'down')).toBe('12:08');
  // Out and a fresh Take: a new count of its length, from this Take.
  await act(page, 'down', 'stopAction');
  await page.clock.runFor(2_000);
  await act(page, 'down', 'playAction');
  await page.clock.runFor(2_500);
  expect(await clockOf(page, 'down')).toBe('12:06');
  expect(await act(page, 'down', 'dispose')).toEqual({ statusCode: 200 });
});

test('imported credits made by the import road roll, take a new list on the next Take and change cards on Next card in an OGraf host', async ({ page }) => {
  const credits = (playback: 'roll' | 'cards') => async () => {
    await page.getByTestId('map-svg-behaviour-kind').selectOption('credits');
    const picker = page.getByTestId('map-svg-recipe-credits');
    const role = await picker.locator('option').evaluateAll((options) => (options as HTMLOptionElement[]).map((o) => o.value).filter(Boolean)[1]);
    await picker.selectOption(role);
    await page.getByTestId('map-svg-credits-playback').selectOption(playback);
  };
  const roll = await imported(page, CREDITS_SVG, 'Host Roll', credits('roll'));
  const cards = await imported(page, CREDITS_SVG, 'Host Cards', credits('cards'));
  const packages = await openRenderer(page, { roll: { kind: 'made', template: roll }, cards: { kind: 'made', template: cards } });
  const manifestOf = (key: string) => JSON.parse([...packages.get(key)!].find(([name]) => name.endsWith('.ograf.json'))![1].toString('utf8')) as { customActions?: Array<{ id: string }>; schema: { properties: Record<string, { default?: unknown }> } };
  expect(manifestOf('cards').customActions!.map((a) => a.id)).toEqual(['nextCard']);
  // The list's field, as an OGraf host reads it: the one whose default is the drawn list.
  const listField = (key: string) => Object.entries(manifestOf(key).schema.properties).find(([, p]) => String(p.default ?? '').includes('Research'))![0];
  const rows = (key: string) => shown(page, key, '.imported-design-credits-row');

  // CARDS: the list arrives as data, the Take shows the first card, Next card the second, and
  // the last one holds.
  expect(await act(page, 'cards', 'load', { data: { [listField('cards')]: 'Research:\nNia Vale\nTomas Fen\n\nSound:\nAri Moss' }, renderType: 'realtime', renderCharacteristics: {} })).toEqual({ statusCode: 200 });
  expect(await act(page, 'cards', 'playAction')).toMatchObject({ statusCode: 200 });
  await page.clock.runFor(2_000);
  expect(await rows('cards')).toEqual(['Research', 'Nia Vale', 'Tomas Fen']);
  await page.clock.runFor(5_000);
  expect(await rows('cards'), 'with no card time a card waits for Next card').toEqual(['Research', 'Nia Vale', 'Tomas Fen']);
  expect(await act(page, 'cards', 'customAction', { id: 'nextCard' })).toMatchObject({ statusCode: 200 });
  await page.clock.runFor(2_000);
  expect(await rows('cards')).toEqual(['Sound', 'Ari Moss']);
  await act(page, 'cards', 'customAction', { id: 'nextCard' });
  await page.clock.runFor(2_000);
  expect(await rows('cards'), 'the last card holds').toEqual(['Sound', 'Ari Moss']);

  // ROLL: the list moves up through the frame on the renderer's clock, and a new list sent on
  // air is the list the next Take rolls.
  expect(await act(page, 'roll', 'load')).toEqual({ statusCode: 200 });
  expect(await act(page, 'roll', 'playAction')).toMatchObject({ statusCode: 200 });
  const top = () => page.evaluate(() => graphicBody(document.querySelector('[data-key="roll"]')!).querySelector('.imported-design-credits-rows')!.getBoundingClientRect().top);
  await page.clock.runFor(1_000);
  const early = await top();
  await page.clock.runFor(3_000);
  expect(await top(), 'the roll moves up').toBeLessThan(early - 10);
  expect(await act(page, 'roll', 'updateAction', { data: { [listField('roll')]: 'Director:\nAlex Rivera\nProducer:\nSam Chen' } })).toMatchObject({ statusCode: 200 });
  await page.clock.runFor(2_000);
  // A roll on air keeps the list it took (row 24); the new one rolls from the next Take. The list
  // it took is the drawn one, which starts with the drawn show title.
  const taken = ['PRODUCTION', 'Research', 'Nia Vale', 'Tomas Fen', 'Sound', 'Ari Moss'];
  expect(await rows('roll'), 'a list sent on air waits for the next Take').toEqual(taken);
  expect(await act(page, 'roll', 'stopAction')).toMatchObject({ statusCode: 200 });
  await page.clock.runFor(2_000);
  expect(await act(page, 'roll', 'playAction')).toMatchObject({ statusCode: 200 });
  await page.clock.runFor(2_000);
  expect(await rows('roll')).toEqual(['Director', 'Alex Rivera', 'Producer', 'Sam Chen']);
  expect(await act(page, 'roll', 'dispose')).toEqual({ statusCode: 200 });
});

test('updateAction moves a data board to its new values, and skipAnimation lands it at once (#973)', async ({ page }) => {
  await openRenderer(page, { board: { kind: 'design', id: 'ig34' } });
  const figure = () => page.evaluate(() => graphicBody(document.querySelector('[data-key="board"]')!).querySelector('.infographic-bar-num')!.textContent);
  expect(await act(page, 'board', 'load', { data: { f0: 'Reds | 40' }, renderType: 'realtime', renderCharacteristics: {} })).toEqual({ statusCode: 200 });
  await act(page, 'board', 'playAction');
  await page.clock.runFor(4_000);
  expect(await figure()).toBe('40');
  await act(page, 'board', 'updateAction', { data: { f0: 'Reds | 90' } });
  await page.clock.runFor(160);
  const middle = Number(await figure());
  expect(middle).toBeGreaterThan(40);
  expect(middle).toBeLessThan(90);
  await page.clock.runFor(1_200);
  expect(await figure()).toBe('90');
  await act(page, 'board', 'updateAction', { data: { f0: 'Reds | 20' }, skipAnimation: true });
  expect(await figure()).toBe('20');
});

test('an updateAction during the entrance lets the parts it does not draw arrive (#973)', async ({ page }) => {
  await openRenderer(page, { days: { kind: 'design', id: 'ig37' } });
  await act(page, 'days', 'load', { data: {}, renderType: 'realtime', renderCharacteristics: {} });
  await act(page, 'days', 'playAction');
  await page.clock.runFor(500);
  await act(page, 'days', 'updateAction', { data: { f0: 'TOMORROW' } });
  await page.clock.runFor(3_000);
  const shown = await page.evaluate(() => [...graphicBody(document.querySelector('[data-key="days"]')!).querySelectorAll('.infographic-day')].map((el) => getComputedStyle(el).opacity));
  expect(shown).toEqual(['1', '1', '1']);
});

// A text sent with load() used to be measured as if it were the design, so it kept its full size and was
// cut or took more rows, and no updateAction put it right (#5140).
test('a long text sent with load() is fitted as one sent later is (#5140)', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const long = 'Those who wait for the Lord of the Wisniewska Konstantinopolitan Federation shall renew their strength and mount up with wings as eagles over the harbour';
  const data = { card35: { f1: long }, qz01: { f0: long, f1: long.slice(0, 90) } } as Record<string, Record<string, string>>;
  const sources = Object.keys(data).flatMap((id) => ['own', 'early', 'late'].map((when) => [`${id}-${when}`, { kind: 'design', id }] as [string, Source]));
  await openRenderer(page, Object.fromEntries(sources));
  const load = (values: object) => ({ data: values, renderType: 'realtime', renderCharacteristics: {} });
  const fitted = async () => { await page.evaluate(() => document.fonts.ready.then(() => {})); await page.clock.runFor(200); };
  for (const id of Object.keys(data)) {
    for (const when of ['own', 'early', 'late']) {
      expect(await act(page, `${id}-${when}`, 'load', load(when === 'early' ? data[id] : {}))).toEqual({ statusCode: 200 });
      await fitted();
    }
    await act(page, `${id}-late`, 'updateAction', { data: data[id] });
    for (const when of ['own', 'early', 'late']) await act(page, `${id}-${when}`, 'playAction');
    await page.clock.runFor(4_000);
    const read = (when: string) => page.evaluate(({ key, field }) => {
      const body = graphicBody(document.querySelector(`[data-key="${key}"]`)!);
      const line = body.querySelector<HTMLElement>(`#${field}`)!;
      return { fields: body.querySelectorAll(`#${field}`).length, size: parseFloat(getComputedStyle(line).fontSize), height: line.offsetHeight, panel: line.closest<HTMLElement>('[class$="-box"]')!.offsetHeight };
    }, { key: `${id}-${when}`, field: Object.keys(data[id])[0] });
    const [own, early, late] = [await read('own'), await read('early'), await read('late')];
    expect(early, `${id}: sent with load(), against sent later`).toEqual(late);
    expect(early.size, `${id}: the long text gets smaller`).toBeLessThan(own.size);
    // Not qz01: where its example question takes one row, this one needs two at the smallest size.
    if (id === 'card35') expect(early.panel, `${id}: inside the panel's drawn height`).toBeLessThanOrEqual(own.panel + 1);
    expect(early.fields, `${id}: nothing of the design's copy is left`).toBe(1);
  }
});
