/* global heard, n, told -- names of the pages under test */
// A short walk in the REAL Safari, through the driver Apple ships with it (macOS only), with a
// picture of each stop. Started by hand, by .github/workflows/webkit.yml. The browser suite in
// Safari's engine is playwright.webkit.config.ts; this is for what only Safari itself can show.
//
//   sudo safaridriver --enable && node scripts/safari-walk.mjs <base URL of the e2e build> <pictures folder> [only the steps with this in their name]
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [base = 'http://127.0.0.1:4173', out = 'safari-pictures', only] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const PORT = 4799;
const driver = process.platform === 'darwin'
  ? { command: 'safaridriver', args: ['-p', String(PORT)], capabilities: { browserName: 'safari' } }
  : { command: 'WebKitWebDriver', args: [`--port=${PORT}`], capabilities: { 'webkitgtk:browserOptions': { binary: process.env.MINIBROWSER, args: ['--automation'] } } };
const child = spawn(driver.command, driver.args, { stdio: 'inherit' });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(method, path, body) {
  const response = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, body: body && JSON.stringify(body) });
  const { value } = await response.json();
  if (value?.error) throw new Error(`${value.error}: ${value.message}`);
  return value;
}
await wait(1500);
const session = await call('POST', '/session', { capabilities: { alwaysMatch: driver.capabilities } });
const S = `/session/${session.sessionId}`;
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const go = (url) => call('POST', `${S}/url`, { url });
const js = (fn, ...args) => call('POST', `${S}/execute/async`, {
  script: `const done = arguments[arguments.length - 1]; Promise.resolve((${fn}).apply(null, [].slice.call(arguments, 0, -1))).then((v) => done({ v }), (e) => done({ e: String(e && e.message || e) }))`,
  args,
}).then((r) => { if (r?.e) throw new Error(r.e); return r?.v; });
const picture = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from(await call('GET', `${S}/screenshot`), 'base64'));
async function find(css, ms = 15_000) {
  for (const end = Date.now() + ms; ; await wait(200)) {
    try { return (await call('POST', `${S}/element`, { using: 'css selector', value: css }))[ELEMENT]; }
    catch (error) { if (Date.now() > end) throw new Error(`${css}: ${error.message}`, { cause: error }); }
  }
}
const click = async (css) => call('POST', `${S}/element/${await find(css)}/click`, {});
const type = async (css, text) => call('POST', `${S}/element/${await find(css)}/value`, { text });
const test = (id) => `[data-testid="${id}"]`;

/** Copy `text` from a plain box and paste it over what stands in `css`, with the keys a person uses. */
async function paste(css, text) {
  await js((words) => {
    document.querySelector('#walk-from')?.remove();
    document.body.insertAdjacentHTML('beforeend', '<input id="walk-from" style="position:fixed;top:40px;left:0;z-index:99999">');
    document.querySelector('#walk-from').value = words;
  }, text);
  await type('#walk-from', '\uE03Dac');
  await js((box) => { document.querySelector(box).focus(); document.querySelector(box).select(); }, css);
  await type(css, '\uE03Dav');
  await js(() => document.querySelector('#walk-from').remove());
}
const PASTED = ['39,4', '39.4', '1 234,5', '1,234'];

const results = [];
async function step(name, run) {
  if (only && !name.includes(only)) return;
  const started = Date.now();
  try { results.push({ name, ok: true, ms: 0, saw: await run() }); }
  catch (error) { results.push({ name, ok: false, saw: String(error.message) }); }
  results.at(-1).ms = Date.now() - started;
  await picture(`${results.length}-${name.replaceAll(/\W+/g, '-')}`).catch((error) => { results.at(-1).picture = error.message; });
  console.log(JSON.stringify(results.at(-1)));
}

// What a secure page may reach on this computer: the question behind "Safari cannot connect to NoaCG Bridge".
const reached = [];
const local = createServer((request, response) => {
  reached.push(`${request.method} ${request.headers.host}${request.url}`);
  response.setHeader('access-control-allow-origin', '*');
  response.setHeader('access-control-allow-private-network', 'true');
  const pages = {
    '/number': '<input id="n" type="number" step="any"><script>told = []; n.addEventListener("beforeinput", (e) => told.push(`${e.inputType}: ${e.data} / ${e.dataTransfer && e.dataTransfer.getData("text/plain")}`))</script>',
    '/window': '<script>opener.postMessage("from this computer", "*"); addEventListener("message", (e) => opener.postMessage("answer to " + e.data, "*"))</script>',
  };
  response.setHeader('content-type', pages[request.url] ? 'text/html' : 'text/plain');
  response.end(pages[request.url] ?? 'here');
}).on('upgrade', (request, socket) => { reached.push('websocket'); socket.destroy(); }).listen(4798, '127.0.0.1');

await call('POST', `${S}/window/rect`, { x: 0, y: 0, width: 1366, height: 900 }).catch(() => undefined);
await step('versions', () => js(() => [navigator.userAgent, innerWidth, innerHeight, devicePixelRatio, !!window.showOpenFilePicker, !!window.requestIdleCallback, !!navigator.locks, !!navigator.requestMIDIAccess, !!window.EyeDropper, CSS.supports('field-sizing: content')]));
await step('secure page to this computer', async () => {
  await go('https://example.com/');
  const seen = await js(async () => {
    const attempt = (url, options) => fetch(url, options).then((r) => r.text(), (e) => `refused: ${e.message}`);
    const socket = new Promise((resolve) => {
      try { const s = new WebSocket('ws://127.0.0.1:4798'); s.onerror = () => resolve('reached or refused (error event)'); s.onopen = () => resolve('open'); }
      catch (e) { resolve(`refused: ${e.message}`); }
    });
    return {
      secure: isSecureContext,
      plain: await attempt('http://127.0.0.1:4798/'),
      localhost: await attempt('http://localhost:4798/'),
      loopback: await attempt('http://127.0.0.1:4798/', { targetAddressSpace: 'loopback' }),
      socket: await Promise.race([socket, new Promise((r) => setTimeout(() => r('silent'), 3000))]),
    };
  });
  return { ...seen, reached: reached.splice(0) };
});
await step('secure page to a window from this computer', async () => {
  await js(() => {
    window.heard = [];
    addEventListener('message', (e) => { heard.push(`${e.origin}: ${e.data}`); if (heard.length === 1) e.source.postMessage('hello', '*'); });
    document.body.insertAdjacentHTML('afterbegin', '<button id="open">Open</button>');
    document.querySelector('#open').onclick = () => { heard.opened = !!window.open('http://127.0.0.1:4798/window', 'here', 'width=400,height=300'); };
  });
  await type('#open', '\uE007'); // a key, so that the window opens by a person's act
  await wait(3000);
  return { opened: await js(() => heard.opened), heard: await js(() => heard.slice()), reached: reached.splice(0) };
});
// What a number box keeps of a typed comma and point, and what the page is told (#4944).
await step('a number box alone', async () => {
  await go('http://127.0.0.1:4798/number');
  const kept = { language: await js(() => navigator.language) };
  for (const typed of ['52,3', '52.3', '1,234', '1,2.5', '5,,3', '5,.3', '1.234,5', '1.2.3']) {
    await js(() => { n.value = ''; told.length = 0; });
    await type('#n', typed);
    kept[typed] = await js(() => [n.value, ...told]);
  }
  for (const text of PASTED) {
    await js(() => { n.value = '10'; told.length = 0; });
    await paste('#n', text);
    kept[`pasted ${text}`] = await js(() => [n.value, ...told]);
  }
  return kept;
});

const boot = async () => { await go(`${base}/app#/home`); await find(test('home-page'), 40_000); };
await step('home', boot);
await step('the number boxes of Studio', async () => {
  await js(() => { document.body.insertAdjacentHTML('beforeend', '<input id="walk-n" type="number" step="any" style="position:fixed;top:0;left:0;z-index:99999">'); });
  const kept = {};
  for (const typed of ['52,3', '52.3', '1,234', '1,2.5', '5,,3', '5,.3', '1.234,5', '1.2.3']) {
    await js(() => { const box = document.querySelector('#walk-n'); box.blur(); box.value = '10'; box.focus(); box.select(); });
    await type('#walk-n', typed);
    kept[typed] = await js(() => document.querySelector('#walk-n').value);
  }
  for (const text of PASTED) {
    await js(() => { const box = document.querySelector('#walk-n'); box.blur(); box.value = '10'; });
    await paste('#walk-n', text);
    kept[`pasted ${text}`] = await js(() => document.querySelector('#walk-n').value);
  }
  await js(() => document.querySelector('#walk-n').remove());
  return kept;
});
await step('the check of a new graphic finishes', () => js(async () => {
  const { CATALOG } = await window.__noacgImport('/src/templates/catalog.ts');
  const { benchTemplateRuntime } = await window.__noacgImport('/src/validation/runtimeBench.ts');
  const { ok, errors } = await benchTemplateRuntime(CATALOG['lower-third'][0].create({}));
  return { ok, errors: errors.map((e) => e.message) };
}));
await step('names and an upright line have room', () => js(async () => {
  const { CATALOG } = await window.__noacgImport('/src/templates/catalog.ts');
  const { composeDocument } = await window.__noacgImport('/src/preview/composeDocument.ts');
  const room = {};
  for (const [id, part] of [['lt07', '.lower-third-name'], ['ls10', '.lower-third-name'], ['card83', '.info-card-rail > .info-card-mask']]) {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px;opacity:0;pointer-events:none';
    frame.srcdoc = composeDocument(Object.values(CATALOG).flat().find((v) => v.id === id).create({}));
    await new Promise((resolve) => { frame.onload = resolve; document.body.append(frame); });
    await frame.contentDocument.fonts.ready;
    const { width, height } = frame.contentDocument.querySelector(part).getBoundingClientRect();
    room[id] = [Math.round(width), Math.round(height)];
    frame.remove();
  }
  return room;
}));
let show;
await step('a production with four graphics', async () => {
  show = await js(async () => {
    const load = window.__noacgImport;
    const { CATALOG } = await load('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await load('/src/components/wizard/draft.ts');
    const { formatTemplate } = await load('/src/format/formatCode.ts');
    const { createShowNamedChecked, addGraphicToShow } = await load('/src/model/shows.ts');
    const { commitDurableWrites } = await load('/src/model/durableStore.ts');
    const { useRouter } = await load('/src/app/router.ts');
    const { show: made, error } = createShowNamedChecked('Safari walk');
    if (error) throw new Error(error);
    const all = Object.values(CATALOG).flat();
    for (const name of ['Hairline', 'Match Strip', 'Glass Mark', 'Arena Quiz']) {
      const variant = all.find((v) => v.name === name);
      const draft = mergeDraft(initialDraft(), { variantId: variant.id, lines: variant.suggestedLines.map((l) => ({ ...l })), zone: null, logoEnabled: null, animation: { presetId: null, outPresetId: null }, paletteId: null, customPalette: null, fontId: null });
      const added = addGraphicToShow(made.id, await formatTemplate(buildDraftTemplate(variant, draft)));
      if (added.error) throw new Error(added.error);
    }
    await commitDurableWrites();
    useRouter.getState().navigate({ view: 'production', id: made.id });
    return made.id;
  });
  await find(test('production-page'));
  await wait(3000);
  return show;
});
await step('take the first cue', async () => { await click('.pd-cue'); await click(test('verb-take')); await wait(2500); return js(() => document.querySelectorAll('.pd-cue.on-air, .pd-cue.up-here').length); });
await step('reload keeps the production', async () => { await call('POST', `${S}/refresh`, {}); await find(test('cue-list')); await wait(1500); return js(() => document.querySelectorAll('.pd-cue').length); });
await step('browse templates', async () => { await go(`${base}/app#/new`); await wait(4000); return js(() => document.title); });
await step('editor', async () => { await go(`${base}/app?editor=foundation#/editor-foundation`); await wait(5000); return js(() => document.body.innerText.slice(0, 120)); });
for (const page of ['', 'tools.html', 'docs.html', 'templates.html', 'whats-new.html']) await step(`website ${page || 'front page'}`, async () => { await go(`${base}/${page}`); await wait(1500); return js(() => [document.title, document.documentElement.scrollWidth, innerWidth]); });

writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 1));
await call('DELETE', S).catch(() => undefined);
local.close();
child.kill();
process.exit(0);
