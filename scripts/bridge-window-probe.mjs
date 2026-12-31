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

const wk=new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(1),1000)'])));wk.onmessage=()=>opener&&opener.postMessage({tick:Date.now(),vis:document.visibilityState,focus:document.hasFocus()},o[0]);
addEventListener('message',e=>{const p=e.ports[0];if(!p)return;p.onmessage=m=>p.postMessage({pong:m.data});p.addEventListener('close',()=>fetch('/note?port-close-event',{method:'POST'}));});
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
  addEventListener('message', (e) => { if (e.origin !== 'http://127.0.0.1:8899') return; if (e.data.tick) { (window.ticks ||= []).push([Date.now(), e.data.tick, e.data.vis, e.data.focus]); window.w ||= e.source; } else if (e.data.hi) { window.hi.push([Date.now(), e.data.at]); window.w = e.source; } else if (e.data.bye) window.bye = Date.now(); else window.open_[e.data.id]?.({ ...e.data, back: Date.now() }); });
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
const other = (await handles()).find((h) => h !== main);
const mini = async () => { await call('POST', `${S}/window`, { handle: other }); await call('POST', `${S}/window/minimize`, {}).catch((e) => say('minimise', e.message)); await call('POST', `${S}/window`, { handle: main }); };
await step('minimise', mini);
await step('worker ticks minimised', async () => { await js(() => { window.ticks = []; }); await wait(150_000); return js(() => { const g = window.ticks.map((x, i, a) => i ? x[1] - a[i - 1][1] : 0); return { n: g.length, max: Math.max(...g), last: window.ticks.at(-1) }; }); });
await step('port', () => js(() => new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = (e) => ok(e.data); window.keep = c; window.w.postMessage({ id: 1 }, 'http://127.0.0.1:8899', [c.port2]); setTimeout(() => ok('silent'), 3000); c.port1.postMessage('ping'); })));
notes = [];
await step('reload', async () => { await call('POST', `${S}/refresh`, {}); await setup(); return js(async () => { window.w = null; const s = Date.now(); while (!window.w && Date.now() - s < 40000) await new Promise((k) => setTimeout(k, 20)); return { found: !!window.w, ms: Date.now() - s, state: window.ticks?.at(-1), pageFocus: document.hasFocus() }; }); });
say('port close seen', notes.map((x) => x[1]));
await step('by name', () => js(async () => { const x = window.open('', 'noacg-bridge'); const r = { got: !!x, same: x === window.w }; window.ticks = []; await new Promise((k) => setTimeout(k, 4000)); return { ...r, after: window.ticks.at(-1), pageFocus: document.hasFocus(), page: document.visibilityState }; }));
await step('by name again after closing it', async () => { await call('POST', `${S}/window`, { handle: other }); await call('DELETE', `${S}/window`); await call('POST', `${S}/window`, { handle: main }); return js(async () => { const x = window.open('', 'noacg-bridge'); let at; try { at = x && x.location.href; } catch (e) { at = String(e); } if (x) x.close(); return { got: !!x, at }; }); });
await call('DELETE', S).catch(() => undefined);
process.exit(0);
