// A short walk through Studio in the REAL Safari, through the driver Apple ships with it, with a
// picture of each stop. Every step says what it should see, and the run fails when it sees
// something else. .github/workflows/safari.yml runs it once a week; no landing waits for it.
//
//   sudo safaridriver --enable && node scripts/safari-walk.mjs <base URL of the e2e build> <pictures folder>
//
// With a public https address as a third argument it also walks to NoaCG Bridge through Safari's small
// window (docs/BRIDGE.md §1e). The address must lead to this computer with a certificate it trusts, whose
// key.pem and cert.pem lie in the folder named fourth; the built Bridge (cli/dist) runs in this process.
import { execFileSync, spawn } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join } from 'node:path';

const [base = 'http://127.0.0.1:4173', out = 'safari-pictures', site, keys] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const PORT = 4799;
const child = spawn('safaridriver', ['-p', String(PORT)], { stdio: 'inherit', windowsHide: true });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(method, path, body) {
  const response = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, body: body && JSON.stringify(body) });
  const { value } = await response.json();
  if (value?.error) throw new Error(`${value.error}: ${value.message}`);
  return value;
}
await wait(1500);
const session = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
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

/** Paste `text` over what stands in `css`, with the keys a person uses. */
async function paste(css, text) {
  execFileSync('pbcopy', { input: text, windowsHide: true, env: { ...process.env, LC_ALL: 'en_US.UTF-8' } });
  await js((box) => { document.querySelector(box).focus(); document.querySelector(box).select(); }, css);
  const key = (type, value) => ({ type, value });
  await call('POST', `${S}/actions`, { actions: [{ type: 'key', id: 'keys', actions: [key('keyDown', '\uE03D'), key('keyDown', 'v'), key('keyUp', 'v'), key('keyUp', '\uE03D')] }] });
  await wait(300);
}
const results = [];
/** Run one step. `expected` is what it must see, or a question asked of it; without one, not failing is enough. */
async function step(name, run, expected) {
  const result = { name, ok: false };
  try {
    result.saw = await run();
    result.ok = expected === undefined || (typeof expected === 'function' ? expected(result.saw) : isDeepStrictEqual(result.saw, expected));
    if (!result.ok && typeof expected !== 'function') result.expected = expected;
  } catch (error) { result.saw = String(error.message); }
  results.push(result);
  await picture(`${results.length}-${name.replaceAll(/\W+/g, '-')}`).catch((error) => { result.picture = error.message; });
  console.log(JSON.stringify(result));
}

await call('POST', `${S}/window/rect`, { x: 0, y: 0, width: 1366, height: 900 }).catch(() => undefined);
await step('versions', () => js(() => [navigator.userAgent, navigator.language]));
const boot = async () => { await go(`${base}/app#/home`); await find(test('home-page'), 40_000); };
await step('home', boot);
// What each figure leaves in a box that held 10 (#4944, #5230, #5233). An unclear one is refused.
const TYPED = { '52,3': '52.3', '52.3': '52.3', '1,234': '10', '1,2.5': '10', '5,,3': '10', '1.234,5': '10', '1.2.3': '10', '5..3': '10', '1.2e.3': '10' };
const PASTED = { '39,4': '39.4', '1 234,5': '1234.5', '1,234': '10', '1.2.3': '10' };
// The same over a selected 52.3, which a Finnish Mac shows as 52,3 (#5232).
const OVER = { typed: { ',5': '.5', '.5': '.5', '39,4': '39.4' }, pasted: { '39,4': '39.4', '39.4': '39.4' } };
await step('a typed or pasted number', async () => {
  await js(() => { document.body.insertAdjacentHTML('beforeend', '<input id="walk-n" type="number" step="any" style="position:fixed;top:0;left:0;z-index:99999">'); });
  const over = async (put, text, from = '10') => {
    await js((from) => { const box = document.querySelector('#walk-n'); box.blur(); box.value = from; box.focus(); box.select(); }, from);
    await put('#walk-n', text);
    return js(() => document.querySelector('#walk-n').value);
  };
  const kept = { typed: {}, pasted: {}, over: { typed: {}, pasted: {} } };
  for (const text of Object.keys(TYPED)) kept.typed[text] = await over(type, text);
  for (const text of Object.keys(PASTED)) kept.pasted[text] = await over(paste, text);
  for (const text of Object.keys(OVER.typed)) kept.over.typed[text] = await over(type, text, '52.3');
  for (const text of Object.keys(OVER.pasted)) kept.over.pasted[text] = await over(paste, text, '52.3');
  await js(() => document.querySelector('#walk-n').remove());
  return kept;
}, { typed: TYPED, pasted: PASTED, over: OVER });
await step('the check of a new graphic finishes', () => js(async () => {
  const { CATALOG } = await window.__noacgImport('/src/templates/catalog.ts');
  const { benchTemplateRuntime } = await window.__noacgImport('/src/validation/runtimeBench.ts');
  const { ok, errors } = await benchTemplateRuntime(CATALOG['lower-third'][0].create({}));
  return { ok, errors: errors.map((e) => e.message) };
}), { ok: true, errors: [] });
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
}), ({ lt07, ls10, card83 }) => lt07[0] > 200 && lt07[1] < 90 && ls10[0] > 200 && ls10[1] < 70 && card83[0] >= 30);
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
await step('take the first cue', async () => { await click('.pd-cue'); await click(test('verb-take')); await wait(2500); return js(() => document.querySelectorAll('.pd-cue.on-air, .pd-cue.up-here').length); }, 1);
await step('reload keeps the production', async () => { await call('POST', `${S}/refresh`, {}); await find(test('cue-list')); await wait(1500); return js(() => document.querySelectorAll('.pd-cue').length); }, 4);
for (const form of ['records', 'text', 'records', 'text']) await step(`the library moves to ${form} and is the same after a reload`, async () => {
  const library = () => js(async () => {
    const { loadAllShows } = await window.__noacgImport('/src/model/shows.ts');
    const { loadAllGraphics } = await window.__noacgImport('/src/model/library.ts');
    const { libraryStoredByRecord } = await window.__noacgImport('/src/model/durableStore.ts');
    return { text: JSON.stringify([loadAllShows(), loadAllGraphics()]), byRecord: libraryStoredByRecord() };
  });
  await go(`${base}/app#/home`);
  await call('POST', `${S}/refresh`, {});
  await wait(1500);
  const before = await library();
  const moved = await js(async (wanted) => (await window.__noacgImport('/src/model/durableStore.ts')).moveLibrary(wanted), form);
  await call('POST', `${S}/refresh`, {});
  await wait(1500);
  const after = await library();
  return { moved, same: after.text === before.text && after.text.length > 1000, byRecord: after.byRecord };
}, { moved: 'done', same: true, byRecord: form === 'records' });
await step('editor', async () => { await go(`${base}/app?editor=foundation#/editor-foundation`); await find('.ef-shell'); return true; });
for (const page of ['', 'tools.html', 'docs.html', 'templates.html', 'whats-new.html']) await step(`website ${page || 'front page'}`, async () => { await go(`${base}/${page}`); await wait(1500); return js(() => document.documentElement.scrollWidth <= innerWidth); }, true);

if (site) {
  const { createBridgeServer } = await import('../cli/dist/playout/server.js');
  const { casparcgAdapter } = await import('../cli/dist/playout/adapters/casparcg.js');
  const { PairingCodes } = await import('../cli/dist/playout/token.js');
  const { fakeCasparServer } = await import('../cli/test/_fakeCasparServer.mjs');
  createServer({ key: readFileSync(join(keys, 'key.pem')), cert: readFileSync(join(keys, 'cert.pem')) }, async (ask, answer) => {
    const page = await fetch(base + ask.url);
    answer.writeHead(page.status, { 'content-type': page.headers.get('content-type') ?? '' });
    answer.end(Buffer.from(await page.arrayBuffer()));
  }).listen(Number(new URL(site).port), '127.0.0.1');
  const pairings = new PairingCodes();
  const caspar = await fakeCasparServer({ media: { WALK: { kind: 'movie', seconds: 60, fps: 25 } } });
  createBridgeServer({ token: 'safari-walk', origins: [new URL(site).origin], adapters: [casparcgAdapter], version: 'walk', pairings }, console.log).listen(8899, '127.0.0.1');
  const reads = (css, ms) => find(css, ms).then((element) => call('GET', `${S}/element/${element}/text`));
  const windows = () => call('GET', `${S}/window/handles`);
  const page = await call('GET', `${S}/window`);
  const settings = async () => {
    await go(`${site}/app#/home`);
    await call('POST', `${S}/refresh`, {});
    await click(test('home-settings'));
    await click(test('settings-nav-playout'));
    await find(test('settings-playout'));
  };
  /** What "Test connection" comes to. What the Bridge answers makes the panel above the button grow, and the
   *  driver presses where the button stood a moment ago: it is pressed once it has stood still. */
  const asks = async () => {
    await find(test('playout-test'));
    const place = () => js((css) => { const { top } = document.querySelector(css).getBoundingClientRect(); return top; }, test('playout-test'));
    for (let still = 0, last = await place(), tries = 0; still < 4 && tries < 40; tries += 1) {
      await wait(200);
      const now = await place();
      still = now === last ? still + 1 : 0;
      last = now;
    }
    await click(test('playout-test'));
    return call('GET', `${S}/element/${await find(test('playout-result'), 5000)}/attribute/data-state`);
  };
  await step('Safari keeps a secure page from the Bridge', async () => {
    await go(`${site}/tools.html`);
    return js(() => fetch('http://127.0.0.1:8899/health').then(() => 'reached', () => 'refused'));
  }, 'refused');
  await step('pairing through the small window', async () => {
    await go(`${site}/app?bridge=8899&code=${pairings.mint().code}&window=1`);
    await click(test('bridge-pair-connect'));
    const said = await reads(test('bridge-pair-done'));
    await js((port) => {
      const kept = JSON.parse(localStorage.getItem('spx-gfx-caspar'));
      localStorage.setItem('spx-gfx-caspar', JSON.stringify({ ...kept, host: '127.0.0.1', amcpPort: port }));
    }, caspar.port);
    return [said, (await windows()).length];
  }, ([said, open]) => Boolean(said) && open === 2);
  const small = (await windows()).find((handle) => handle !== page);
  await step('the server answers after a reload, without a press', async () => { await settings(); return [await asks(), (await windows()).length]; }, ['ok', 2]);
  await step('and with the small window minimised', async () => {
    await call('POST', `${S}/window`, { handle: small });
    await call('POST', `${S}/window/minimize`, {});
    await call('POST', `${S}/window`, { handle: page });
    await wait(5000);
    return asks();
  }, 'ok');
  await step('an action reaches the server once', async () => {
    const before = caspar.seen.length;
    const said = await js(async () => {
      const { act, loadPlayoutSettings } = await window.__noacgImport('/src/control/playoutLink.ts');
      const { state } = await act(loadPlayoutSettings(), { verb: 'take', slot: { adapter: 'casparcg', channel: 1, layer: 30 }, item: { kind: 'media', name: 'WALK' } });
      return state;
    });
    return [said, caspar.seen.slice(before).filter((line) => /WALK/.test(line)).length];
  }, ['ok', 1]);
  await step('closed, it is offered, and one press brings it back', async () => {
    await call('POST', `${S}/window`, { handle: small });
    await call('DELETE', `${S}/window`);
    await call('POST', `${S}/window`, { handle: page });
    const closed = Date.now();
    await find(test('bridge-window-open'));
    const offered = Date.now() - closed;
    const without = await asks();
    await click(test('bridge-window-open'));
    await wait(2500);
    return { offered, without, again: await asks() };
  }, ({ offered, without, again }) => offered < 5000 && without === 'permission' && again === 'ok');
}

writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 1));
await call('DELETE', S).catch(() => undefined);
child.kill();
process.exit(results.every((result) => result.ok) ? 0 : 1);
