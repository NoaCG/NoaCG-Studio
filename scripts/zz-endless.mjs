// Scratch, never merged: does a graphic whose script never ends freeze Studio in this browser (#5433)?
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
const [browser, base] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const pack = (loop) => { const p = JSON.parse(readFileSync('public/packs/uutishuone.noacgpack.json', 'utf8')); p.graphics = p.graphics.slice(0, 1); if (loop) p.graphics[0].js += '\nfunction neverEnds() { while (true) { document.body.offsetWidth; } }\nneverEnds();\n'; return JSON.stringify(p); };
// Studio's own page says twice a second that it runs. Asking through the driver will not do: it waits for every frame to load.
const beats = [];
createServer((q, res) => { beats.push({ t: Date.now(), ...Object.fromEntries(new URL(q.url, 'http://x').searchParams) }); res.writeHead(204, { 'access-control-allow-origin': '*' }); res.end(); }).listen(4800, '127.0.0.1');
const html = readFileSync('dist-e2e/app.html', 'utf8');
if (!html.includes('zz-beat')) writeFileSync('dist-e2e/app.html', html.replace('<head>', '<head><script id="zz-beat">(function(){var id=Math.random().toString(36).slice(2,7);setInterval(function(){fetch("http://127.0.0.1:4800/?id="+id+"&at="+encodeURIComponent(location.hash.slice(0,18))+"&saw="+encodeURIComponent([].map.call(document.querySelectorAll("[data-testid=home-page],[data-testid=production-page]"),function(e){return e.dataset.testid}).join())).catch(function(){})},500)})()</script>'));
const listen = async (ms) => { const from = Date.now(); await wait(ms); const by = {}; for (const b of beats.filter((b) => b.t >= from)) (by[b.id] ??= []).push(b); return Object.entries(by).map(([id, l]) => `page ${id} ${l.length} signals, last ${Date.now() - l.at(-1).t} ms ago at ${l.at(-1).at} (${l.at(-1).saw})`).join('; ') || 'NO SIGNAL from any page'; };
writeFileSync('dist-e2e/zz-plain.json', pack(false)); writeFileSync('dist-e2e/zz-endless.json', pack(true));
const D = { safari: ['safaridriver', ['-p', '4799'], {}], firefox: ['geckodriver', ['--port', '4799'], { 'moz:firefoxOptions': { args: ['-headless'] } }], chrome: ['chromedriver', ['--port=4799'], { 'goog:chromeOptions': { args: ['--headless=new', '--no-sandbox'] } }] }[browser];
spawn(D[0], D[1], { stdio: 'inherit' }); await wait(2500);
async function call(method, path, body, ms = 60_000) {
  const res = await fetch('http://127.0.0.1:4799' + path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  const { value } = await res.json(); if (value?.error) throw new Error(`${value.error}: ${String(value.message).slice(0, 200)}`); return value;
}
const session = async () => { const s = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: browser, pageLoadStrategy: 'none', ...D[2] } } }); console.log(browser, s.capabilities.browserVersion, s.capabilities['moz:buildID'] ?? ''); return '/session/' + s.sessionId; };
const ask = (S, script, args = [], ms) => call('POST', S + '/execute/sync', { script, args }, ms);
for (const kind of ['plain', 'endless']) {
  let S; const say = (what, v) => console.log(`RESULT ${browser} ${kind} ${what}: ${v}`);
  try {
    S = await session();
    await call('POST', S + '/url', { url: base + '/app#/home/productions' });
    for (let i = 0; i < 100 && !(await ask(S, 'return !!document.querySelector("[data-testid=import-pack-file]")').catch(() => false)); i += 1) await wait(300);
    say('before the import', await listen(4000));
    const text = readFileSync(`dist-e2e/zz-${kind}.json`, 'utf8');
    await ask(S, 'const d = new DataTransfer(); d.items.add(new File([arguments[0]], "x.noacgpack.json", { type: "application/json" })); const i = document.querySelector("[data-testid=import-pack-file]"); i.files = d.files; i.dispatchEvent(new Event("change", { bubbles: true }));', [text]);
    await wait(4000);
    say('after the import', await listen(10_000));
    const look = (what, script) => ask(S, script, [], 30_000).then((v) => say(what, JSON.stringify(v)), (e) => say(what, 'NO ANSWER ' + e.message.slice(0, 100)));
    const click = (sel) => ask(S, 'const e = document.querySelector(arguments[0]); if (e) e.click(); return !!e;', [sel], 30_000);
    const id = await ask(S, 'return location.hash', [], 30_000).catch((e) => 'NO ANSWER ' + e.message.slice(0, 80));
    say('address', id);
    await call('POST', S + '/url', { url: base + '/app?again=1#/home/graphics' }); await wait(9000);
    say('Home after a reload', await listen(5000));
    await look('Home says', 'return [document.querySelectorAll("[data-testid=graphic-thumb]").length, [...document.querySelectorAll("[data-testid=thumb-stopped]")].map((e) => e.textContent)]');
    await call('POST', S + '/url', { url: base + '/app?again=2#/home/productions' }); await wait(6000);
    const href = await ask(S, 'return [...document.querySelectorAll("a[href*=\\"#/production/\\"]")].map((a) => a.getAttribute("href"))[0] ?? null', [], 30_000).catch(() => null);
    say('production', href);
    if (href) { await call('POST', S + '/url', { url: base + '/app?again=3' + href.slice(href.indexOf('#')) }); } else { say('opened', await ask(S, 'const b = [...document.querySelectorAll("[data-testid=home-page] button, [data-testid=home-page] a")].find((e) => /^Open/.test(e.textContent.trim())); b?.click(); return b?.outerHTML ?? null', [], 30_000).catch((e) => e.message.slice(0, 80))); }
    await wait(12_000);
    say('production page', await listen(5000));
    await look('production page says', 'return [location.hash, [...document.querySelectorAll("[data-testid=preview-stopped] span")].map((e) => e.textContent)]');
    await click('[data-testid=verb-take]'); await wait(3000);
    await look('after Take', 'return document.querySelector("[data-testid=program-monitor] .pd-what")?.textContent');
    await click('[data-testid=verb-out]'); await wait(2000);
    await look('after Out', 'return document.querySelector("[data-testid=program-monitor] .pd-what")?.textContent');
    await call('POST', S + '/url', { url: base + '/app?again=4#/home/graphics' }); await wait(8000);
    await look('delete', 'document.querySelector("[data-testid^=graphic-row] [aria-haspopup], .row-menu button, [data-testid=row-menu]")?.click(); return [...document.querySelectorAll("[data-testid]")].filter((e) => /more|menu|delete/.test(e.dataset.testid)).map((e) => e.dataset.testid).slice(0, 12)');
    await wait(500); await click('[data-testid=delete-graphic]'); await wait(500); await click('[data-testid=delete-graphic]'); await wait(2000);
    await look('graphics left', 'return document.querySelectorAll("[data-testid=graphic-thumb]").length');
  } catch (e) { say('failed', String(e.message).slice(0, 300)); }
  if (S) await call('DELETE', S, undefined, 10_000).catch((e) => console.log('session end', e.message.slice(0, 100)));
}
process.exit(0);
