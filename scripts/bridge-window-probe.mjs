// Throwaway: what a small window at http://127.0.0.1 can do for a secure page in the real Safari.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const WINDOW = `<!doctype html><title>w</title><p id=s>small window</p><script>
let n=0;const o=['https://noacg.studio'];
addEventListener('message',async e=>{if(e.source!==opener||!o.includes(e.origin))return;const got=Date.now();
 const r=await fetch('/echo',{method:'POST',body:JSON.stringify(e.data)});const t=await r.json();
 opener.postMessage({id:e.data.id,sent:e.data.sent,got,t,vis:document.visibilityState,focus:document.hasFocus()},e.origin)});
const hi=()=>{for(const x of o)try{opener&&opener.postMessage({hi:++n,at:Date.now()},x)}catch(e){}};hi();setInterval(hi,1000);
addEventListener('pagehide',()=>opener&&opener.postMessage({bye:1},o[0]));
setInterval(()=>fetch('/note?closed='+(opener?opener.closed:'none')+'&vis='+document.visibilityState,{method:'POST'}),1000);
</script>`;
let notes = [];
createServer((q, s) => {
  if (q.method === 'GET') { s.setHeader('content-type', 'text/html'); s.setHeader('content-security-policy', "frame-ancestors 'none'"); return s.end(WINDOW); }
  if (q.url.startsWith('/note')) { notes.push([Date.now(), q.url]); return s.end('{}'); }
  let b = ''; q.on('data', (c) => b += c).on('end', () => s.end(JSON.stringify({ at: Date.now(), origin: q.headers.origin })));
}).listen(8899, '127.0.0.1');
const PORT = 4799;
spawn('safaridriver', ['-p', String(PORT)], { stdio: 'inherit', windowsHide: true });
await wait(1500);
async function call(m, p, b) { const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method: m, body: b && JSON.stringify(b) }); const { value } = await r.json(); if (value?.error) throw new Error(`${value.error}: ${value.message}`); return value; }
const S = `/session/${(await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } })).sessionId}`;
const js = async (fn, ...args) => { const r = await call('POST', `${S}/execute/async`, { script: `const d=arguments[arguments.length-1];Promise.resolve((${fn}).apply(null,[].slice.call(arguments,0,-1))).then(v=>d({v}),e=>d({e:String(e)}))`, args }); if (r?.e) throw new Error(r.e); return r?.v; };
const say = (name, v) => console.log(`PROBE ${name} ${JSON.stringify(v)}`);
const step = async (name, run) => { try { say(name, await run()); } catch (e) { say(name, `FAILED ${e.message}`); } };
await call('POST', `${S}/timeouts`, { script: 400_000 });
const setup = () => js(() => {
  window.hi = []; window.bye = 0; window.open_ = {}; window.w = window.w || null;
  addEventListener('message', (e) => { if (e.origin !== 'http://127.0.0.1:8899') return; if (e.data.hi) { window.hi.push([Date.now(), e.data.at]); window.w = e.source; } else if (e.data.bye) window.bye = Date.now(); else window.open_[e.data.id]?.({ ...e.data, back: Date.now() }); });
  const b = document.createElement('button'); b.id = 'go'; b.textContent = 'open'; b.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;width:200px;height:60px';
  b.onclick = () => { window.w = window.open('http://127.0.0.1:8899/window', 'noacg-bridge', 'popup,width=380,height=220'); window.opened = !!window.w; }; document.body.append(b); return navigator.userAgent;
});
const run = (seconds, every) => js(async (s, ev) => {
  const out = []; const end = Date.now() + s * 1000; let lost = 0;
  while (Date.now() < end) { const id = Math.random(); const sent = Date.now();
    const r = await new Promise((ok) => { window.open_[id] = ok; setTimeout(() => ok(null), 5000); window.w.postMessage({ id, sent }, 'http://127.0.0.1:8899'); });
    if (r) out.push([r.back - sent, r.got - sent, r.vis, r.focus]); else lost++; await new Promise((k) => setTimeout(k, ev)); }
  const t = out.map((x) => x[0]).sort((a, b) => a - b); const gaps = window.hi.slice(-60).map((x, i, a) => i ? x[1] - a[i - 1][1] : 0);
  return { n: out.length, lost, median: t[t.length >> 1], p95: t[Math.floor(t.length * .95)], max: t.at(-1), last: out.at(-1), hiGapMax: Math.max(...gaps), hiGapLast: gaps.slice(-5), page: document.visibilityState };
}, seconds, every);
const handles = () => call('GET', `${S}/window/handles`);
await call('POST', `${S}/url`, { url: 'https://noacg.studio/tools.html' }); await wait(3000);
const main = await call('GET', `${S}/window`);
await step('setup', setup);
await step('direct fetch', () => js(() => fetch('http://127.0.0.1:8899/echo', { method: 'POST', body: '{}' }).then(() => 'reached', (e) => String(e))));
await step('open without a press', () => js(() => { const x = window.open('http://127.0.0.1:8899/window', 'other', 'popup,width=300,height=200'); const r = !!x; if (x) x.close(); return r; }));
const press = async () => { const el = Object.values(await call('POST', `${S}/element`, { using: 'css selector', value: '#go' }))[0]; await call('POST', `${S}/element/${el}/click`, {}); await wait(3000); return js(() => ({ opened: window.opened, hi: window.hi.length, closed: window.w?.closed })); };
await step('open with a press', press);
await step('handles', async () => (await handles()).length);
await step('popup in front', () => run(15, 200));
await call('POST', `${S}/window`, { handle: main });
await step('page over the window', async () => { await call('POST', `${S}/window/rect`, { x: 0, y: 0, width: 1500, height: 1000 }); await js(() => window.focus()); return run(90, 500); });
const other = (await handles()).find((h) => h !== main);
await step('window minimised', async () => { await call('POST', `${S}/window`, { handle: other }); await call('POST', `${S}/window/minimize`, {}).catch((e) => say('minimise', e.message)); await call('POST', `${S}/window`, { handle: main }); return run(60, 500); });
await step('after two quiet minutes', async () => { await wait(120_000); return run(3, 300); });
await step('hello gaps in that time', () => js(() => window.hi.slice(-130).map((x, i, a) => i ? x[1] - a[i - 1][1] : 0).filter((g) => g > 1100)));
await step('reload', async () => { await call('POST', `${S}/refresh`, {}); const t = Date.now(); await setup(); const r = await js(async () => { const s = Date.now(); while (!window.w && Date.now() - s < 40000) await new Promise((k) => setTimeout(k, 20)); return { found: !!window.w, ms: Date.now() - s }; }); return { ...r, since: Date.now() - t }; });
await step('works after reload', () => run(3, 200));
await step('another site and back', async () => { await call('POST', `${S}/url`, { url: 'https://github.com/about' }); await wait(4000); say('notes', notes.slice(-3)); await call('POST', `${S}/url`, { url: 'https://noacg.studio/docs.html' }); await setup(); const f = await js(async () => { const s = Date.now(); while (!window.w && Date.now() - s < 40000) await new Promise((k) => setTimeout(k, 20)); return { found: !!window.w, ms: Date.now() - s }; }); return f; });
await step('open by name without a press', () => js(() => { const x = window.open('', 'noacg-bridge'); return { got: !!x, same: x === window.w }; }));
await step('window closed', async () => { const h = (await handles()).find((x) => x !== main); await call('POST', `${S}/window`, { handle: h }); await call('DELETE', `${S}/window`); const at = Date.now(); await call('POST', `${S}/window`, { handle: main }); return js((t) => ({ closed: window.w.closed, byeAfter: window.bye ? window.bye - t : null }), at); });
await step('open again', press);
await step('page closed', async () => { await call('POST', `${S}/window`, { handle: main }); await call('DELETE', `${S}/window`); notes = []; await wait(6000); return notes.map((x) => x[1]); });
await call('DELETE', S).catch(() => undefined);
process.exit(0);
