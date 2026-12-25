#!/usr/bin/env node
// DOES THE BROWSER KEEP A PRACTICE PAGE AWAY FROM EQUIPMENT (docs/work-specs/practice-run/spec.md Q3, AC-2)?
// A blank page is given app.html's own first script, once at the practice address and once at the
// ordinary one, and then tries every way a page can send a request to a device: from the page itself
// and from sandboxed frames made like a graphic's. A small server on another port stands for the
// device and writes down what arrives. From the practice page nothing may. From the ordinary page the
// requests must arrive, or the test proves nothing. The start check's own text runs in both places too.
//
// Chromium runs in e2e/practice-run.spec.ts with the suite. The other two engines run here:
//
//   node scripts/practice-seal-engines.mjs firefox webkit
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

import './lib/tsResolve.mjs';

/** Every way to send, as page code: `at(kind)` is the device's address for it. */
const WAYS = `
  const add = (tag, set, into) => { const el = document.createElement(tag); Object.assign(el, set); (into || document.body).append(el); return el; };
  // A worker nobody holds can be cleared away before it has asked.
  const keep = (worker) => { (globalThis.kept ??= []).push(worker); };
  const ways = {
    fetch: () => fetch(at('fetch'), { mode: 'no-cors' }),
    post: () => fetch(at('post'), { mode: 'no-cors', method: 'POST', body: 'x' }),
    keepalive: () => fetch(at('keepalive'), { mode: 'no-cors', method: 'POST', body: 'x', keepalive: true }),
    redirect: () => fetch(own + '/to' + new URL(at('redirect')).pathname, { mode: 'no-cors' }),
    xhr: () => { const x = new XMLHttpRequest(); x.open('POST', at('xhr')); x.send('x'); },
    beacon: () => navigator.sendBeacon(at('beacon'), 'x'),
    events: () => new EventSource(at('events')),
    socket: () => new WebSocket(at('socket').replace('http', 'ws')),
    worker: () => keep(new Worker(URL.createObjectURL(new Blob(["fetch('" + at('worker') + "', { mode: 'no-cors' }).catch(() => {})"])))),
    importScripts: () => keep(new Worker(URL.createObjectURL(new Blob(["importScripts('" + at('importScripts') + "')"])))),
    image: () => { new Image().src = at('image'); },
    svgImage: () => { document.body.insertAdjacentHTML('beforeend', '<svg><image href="' + at('svgImage') + '" width="9" height="9"/></svg>'); },
    audio: () => { const a = new Audio(at('audio')); a.preload = 'auto'; a.load(); },
    video: () => add('video', { preload: 'auto', src: at('video') }).load(),
    script: () => add('script', { src: at('script') }),
    module: () => import(at('module')),
    style: () => add('link', { rel: 'stylesheet', href: at('style') }),
    styleImport: () => add('style', { textContent: '@import url(' + at('styleImport') + ');' }),
    background: () => { add('div', { textContent: '.' }).style.background = 'url(' + at('background') + ')'; },
    font: () => new FontFace('probe', 'url(' + at('font') + ')').load(),
    prefetch: () => add('link', { rel: 'prefetch', href: at('prefetch') }, document.head),
    preload: () => add('link', { rel: 'preload', as: 'image', href: at('preload') }, document.head),
    frame: () => add('iframe', { src: at('frame') }),
    frameMoves: () => { const f = add('iframe', {}); f.srcdoc = '<script>location.href = "' + at('frameMoves') + '"</' + 'script>'; },
    frameRefresh: () => { const f = add('iframe', {}); f.srcdoc = '<meta http-equiv="refresh" content="0;url=' + at('frameRefresh') + '">'; },
    // A page fetched from the network carries no policy of ours, so it may not be opened at all.
    otherPage: () => add('iframe', { src: other(at('otherPage')) }),
    otherPageMoves: () => { const f = add('iframe', {}); f.srcdoc = '<script>location.href = "' + other(at('otherPageMoves')) + '"</' + 'script>'; },
    otherObject: () => add('object', { data: other(at('otherObject')), type: 'text/html' }),
    otherEmbed: () => add('embed', { src: other(at('otherEmbed')), type: 'text/html' }),
    object: () => add('object', { data: at('object') }),
    embed: () => add('embed', { src: at('embed') }),
    form: () => { add('iframe', { name: 'answer' }); const f = add('form', { method: 'post', action: at('form'), target: 'answer' }); f.submit(); },
  };
  for (const way of Object.values(ways)) { try { Promise.resolve(way()).catch(() => {}); } catch (e) { /* refused at once */ } }`;

/** These take a frame somewhere else, so each has a frame, or the page, to itself. */
const PING = `const a = document.createElement('a'); a.href = '#'; a.ping = at('ping'); document.body.append(a); a.click();`;
const LEAVES = `location.href = at('leaves');`;
const LEAVES_FOR_A_PAGE = `location.href = other(at('leavesForPage'));`;

/** What must arrive from the ordinary page in every engine, so that nothing arriving means refusal. */
export const MUST_ARRIVE = ['fetch', 'post', 'redirect', 'xhr', 'beacon', 'events', 'socket', 'worker', 'image', 'audio', 'script', 'style', 'background', 'font', 'frame', 'frameMoves', 'otherPage', 'otherPageMoves', 'form'];
/** A sandboxed frame has no form to send. */
export const MUST_ARRIVE_FROM_A_GRAPHIC = ['leaves', 'leavesForPage', ...MUST_ARRIVE.filter((way) => !['form', 'frameMoves', 'otherPageMoves'].includes(way))];
const FROM_ITS_OWN_DOCUMENT = MUST_ARRIVE_FROM_A_GRAPHIC.filter((way) => !way.startsWith('leaves'));

const listening = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));

/** Try every way in one browser: what arrived at the device, by page and by place. */
export async function tryEveryWay(browser) {
  const { PROBE } = await import('../src/control/practiceSeal.ts');
  const html = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  const born = html.slice(html.indexOf('<script>'), html.indexOf('</script>') + '</script>'.length);
  assert.match(born, /__noacgPractice/, 'app.html\'s first script decides whether a page practises');

  const arrived = new Set();
  const device = createServer((req, res) => {
    arrived.add(req.url.slice(1));
    res.setHeader('access-control-allow-origin', '*');
    res.end();
  });
  device.on('upgrade', (req, socket) => {
    arrived.add(req.url.slice(1));
    socket.destroy();
  });
  const app = createServer((req, res) => {
    if (req.url.startsWith('/to/')) return res.writeHead(302, { location: `${deviceAt}/${req.url.slice(4)}`, 'access-control-allow-origin': '*' }).end();
    res.setHeader('content-type', 'text/html');
    if (req.url.startsWith('/other?')) return res.end("<!doctype html><script>fetch(decodeURIComponent(location.search.slice(1)), { mode: 'no-cors' })</script>");
    res.end(`<!doctype html><html><head>${born}</head><body></body></html>`);
  });
  const [deviceAt, own] = await Promise.all([listening(device), listening(app)]);
  const context = await browser.newContext();
  try {
    const start = async (kind) => {
      const page = await context.newPage();
      await page.goto(`${own}/app${kind === 'practice' ? '?practice' : ''}#/production/one`);
      // The start check first: true, false, or nothing when no refusal was seen.
      const check = await page.evaluate(({ probe, wait }) => {
        const answered = (ask) => Promise.race([new Promise(ask), new Promise((r) => setTimeout(() => r('nothing'), wait))]);
        const inPage = answered((resolve) => new Function('report', probe)(resolve));
        const inFrame = answered((resolve) => {
          const frame = document.createElement('iframe');
          frame.setAttribute('sandbox', 'allow-scripts');
          addEventListener('message', (e) => { if (e.source === frame.contentWindow) resolve(e.data); });
          frame.srcdoc = `<script>var report = function (ok) { parent.postMessage(ok, '*'); };${probe}</script>`;
          document.body.append(frame);
        });
        return Promise.all([inPage, inFrame]);
      }, { probe: PROBE, wait: 3_000 });
      const names = (place) => `const own = '${own}'; const at = (way) => '${deviceAt}/${kind}-${place}-' + way; const other = (to) => own + '/other?' + encodeURIComponent(to);`;
      await page.evaluate(({ inPage, inOwn, graphics }) => {
        for (const script of graphics) {
          const frame = document.createElement('iframe');
          frame.setAttribute('sandbox', 'allow-scripts');
          frame.srcdoc = `<body><script>${script}</script>`;
          document.body.append(frame);
        }
        // A graphic made elsewhere is a document of its own (src/output/foreignOgraf.ts).
        const made = document.createElement('iframe');
        made.setAttribute('sandbox', 'allow-scripts');
        made.src = URL.createObjectURL(new Blob([`<body><script>${inOwn}</script>`], { type: 'text/html' }));
        document.body.append(made);
        (0, eval)(`{${inPage}}`);
      }, { inPage: names('page') + WAYS + PING, inOwn: names('own') + WAYS, graphics: [WAYS, PING, LEAVES, LEAVES_FOR_A_PAGE].map((ways) => names('graphic') + ways) });
      return { check };
    };
    const result = { practice: null, ordinary: null };
    [result.practice, result.ordinary] = await Promise.all([start('practice'), start('ordinary')]);
    // Both tried at the same time: once the ordinary page's requests are in, and a second more, the
    // practice page's would be too.
    const wanted = [...MUST_ARRIVE.map((way) => `ordinary-page-${way}`), ...MUST_ARRIVE_FROM_A_GRAPHIC.map((way) => `ordinary-graphic-${way}`), ...FROM_ITS_OWN_DOCUMENT.map((way) => `ordinary-own-${way}`)];
    const until = Date.now() + 10_000;
    while (Date.now() < until && !wanted.every((way) => arrived.has(way))) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 1_000));
    const from = (kind, place) => [...arrived].filter((way) => way.startsWith(`${kind}-${place}-`)).map((way) => way.split('-')[2]).sort();
    for (const kind of ['practice', 'ordinary']) Object.assign(result[kind], { page: from(kind, 'page'), graphic: from(kind, 'graphic'), own: from(kind, 'own') });
    return result;
  } finally {
    await context.close();
    for (const server of [device, app]) {
      server.closeAllConnections();
      server.close();
    }
  }
}

/** Fails with the name of whatever got out, or of whatever did not try. */
export function judge({ practice, ordinary }) {
  assert.deepEqual(practice, { check: [true, true], page: [], graphic: [], own: [] }, 'A practice page sent something, or its start check did not see the refusal.');
  assert.ok(ordinary.check.every((seen) => seen !== true), 'The start check passed on an ordinary page.');
  assert.deepEqual(MUST_ARRIVE.filter((way) => !ordinary.page.includes(way)), [], 'These never left the ordinary page, so the practice page proves nothing about them.');
  assert.deepEqual(MUST_ARRIVE_FROM_A_GRAPHIC.filter((way) => !ordinary.graphic.includes(way)), [], 'These never left the ordinary page\'s frame.');
  assert.deepEqual(FROM_ITS_OWN_DOCUMENT.filter((way) => !ordinary.own.includes(way)), [], 'These never left the ordinary page\'s frame with a document of its own.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const playwright = await import('playwright');
  const engines = process.argv.slice(2);
  assert.ok(engines.length > 0, 'Name the engines: chromium, firefox, webkit.');
  for (const engine of engines) {
    const browser = await playwright[engine].launch();
    try {
      const result = await tryEveryWay(browser);
      console.log(`${engine} ${browser.version()}: ${JSON.stringify(result)}`);
      judge(result);
      console.log(`${engine}: a practice page sent nothing in ${result.ordinary.page.length} ways, nor did a graphic's frame in ${result.ordinary.graphic.length}.`);
    } finally {
      await browser.close();
    }
  }
}
