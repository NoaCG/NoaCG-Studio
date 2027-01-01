// Scratch, never merged: does a graphic whose script never ends freeze Studio in this browser (#5433)?
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const [browser, base] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const pack = (loop) => { const p = JSON.parse(readFileSync('public/packs/uutishuone.noacgpack.json', 'utf8')); p.graphics = p.graphics.slice(0, 1); if (loop) p.graphics[0].js += '\nfunction neverEnds() { while (true) { document.body.offsetWidth; } }\nneverEnds();\n'; return JSON.stringify(p); };
writeFileSync('dist-e2e/zz-plain.json', pack(false)); writeFileSync('dist-e2e/zz-endless.json', pack(true));
const D = { safari: ['safaridriver', ['-p', '4799'], {}], firefox: ['geckodriver', ['--port', '4799'], { 'moz:firefoxOptions': { args: ['-headless'] } }], chrome: ['chromedriver', ['--port=4799'], { 'goog:chromeOptions': { args: ['--headless=new', '--no-sandbox'] } }] }[browser];
spawn(D[0], D[1], { stdio: 'inherit' }); await wait(2500);
async function call(method, path, body, ms = 60_000) {
  const res = await fetch('http://127.0.0.1:4799' + path, { method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  const { value } = await res.json(); if (value?.error) throw new Error(`${value.error}: ${String(value.message).slice(0, 200)}`); return value;
}
const session = async () => { const s = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: browser, ...D[2] } } }); console.log(browser, s.capabilities.browserVersion, s.capabilities['moz:buildID'] ?? ''); return '/session/' + s.sessionId; };
const ask = (S, script, args = [], ms) => call('POST', S + '/execute/sync', { script, args }, ms);
const alive = async (S, ms = 10_000) => { const t = Date.now(); try { const v = await ask(S, 'return location.hash + " | " + document.body.innerText.slice(0, 120).replace(/\\s+/g, " ")', [], ms); return `answers in ${Date.now() - t} ms: ${v}`; } catch (e) { return `NO ANSWER in ${Date.now() - t} ms (${String(e.message).slice(0, 120)})`; } };
for (const kind of ['plain', 'endless']) {
  let S; const say = (what, v) => console.log(`RESULT ${browser} ${kind} ${what}: ${v}`);
  try {
    S = await session();
    await call('POST', S + '/url', { url: base + '/app#/home/productions' });
    for (let i = 0; i < 100 && !(await ask(S, 'return !!document.querySelector("[data-testid=import-pack-file]")')); i += 1) await wait(300);
    const text = readFileSync(`dist-e2e/zz-${kind}.json`, 'utf8');
    await ask(S, 'const d = new DataTransfer(); d.items.add(new File([arguments[0]], "x.noacgpack.json", { type: "application/json" })); const i = document.querySelector("[data-testid=import-pack-file]"); i.files = d.files; i.dispatchEvent(new Event("change", { bubbles: true }));', [text]);
    await wait(6000);
    say('after the import', await alive(S));
    if (kind === 'plain') say('frames', await ask(S, 'return [...document.querySelectorAll("iframe")].map(f => f.title + " sandbox=" + f.getAttribute("sandbox")).join("; ")'));
    await wait(25_000);
    say('25 s later', await alive(S));
    try {
      const w = await call('POST', S + '/window/new', { type: 'tab' }, 15_000);
      await call('POST', S + '/window', { handle: w.handle }, 15_000);
      await call('POST', S + '/url', { url: base + '/app#/home' }, 20_000).catch((e) => say('opening Home', e.message.slice(0, 120)));
      await wait(8000); say('a new tab at Home', await alive(S));
    } catch (e) { say('a new tab at Home', 'could not be opened: ' + e.message.slice(0, 160)); }
  } catch (e) { say('failed', String(e.message).slice(0, 300)); }
  if (S) await call('DELETE', S, undefined, 10_000).catch((e) => console.log('session end', e.message.slice(0, 100)));
}
process.exit(0);
