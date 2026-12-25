// node legit.mjs <py|ps1> <channel?>
import { spawn } from 'node:child_process'; import path from 'node:path'; import { rmSync } from 'node:fs'; import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PW ?? import.meta.url)('playwright');
const [kind, channel] = process.argv.slice(2); const here = import.meta.dirname; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const start = (d) => kind === 'ps1' ? spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, d, 'relay.ps1')], { stdio: 'ignore' }) : spawn('python3', [path.join(here, d, 'relay.py')], { stdio: 'ignore', env: { ...process.env, BROWSER: 'true' } });
const until = async (f) => { for (let i = 0; i < 300; i++) { if (await f().catch(() => false)) return true; await sleep(100); } return false; };
const ping = async (p) => (await fetch(`http://localhost:${p}/relay/ping`)).json();
let bad = 0; const say = (n, ok) => { console.log(ok ? 'ok  ' : 'FAIL', n); if (!ok) bad++; };
const names = kind === 'ps1' ? ['localhost'] : ['localhost', '127.0.0.1'];
for (const [a, b] of [['old', 'new'], ['new', 'old']]) {
  for (const d of [a, b]) for (const f of ['relay-log.jsonl', 'relay-port.txt', 'relay-log.previous.jsonl']) rmSync(path.join(here, d, f), { force: true });
  const kids = [start(a)]; say(`${a} starts on 8787`, await until(() => ping(8787)));
  kids.push(start(b)); say(`${b} beside it starts on 8788`, await until(() => ping(8788)));
  const [air, op] = await Promise.all([0, 1].map(() => chromium.launch({ channel, args: ['--no-proxy-server'] })));
  for (const [d, port] of [[a, 8787], [b, 8788]]) for (const host of names) {
    const base = `http://${host}:${port}`; const errs = [];
    const out = await air.newPage(); await out.goto(`${base}/guest_strap/guest_strap.html?stream=program`);
    const panel = await op.newPage(); panel.on('response', (r) => r.status() === 403 && errs.push(r.url())); out.on('response', (r) => r.status() === 403 && errs.push(r.url()));
    await panel.goto(`${base}/controller.html`);
    const text = (t) => () => out.evaluate((t) => { const n = document.getElementById('f0'); return n.textContent.trim() === t && n.checkVisibility({ opacityProperty: true, visibilityProperty: true }); }, t);
    await panel.click('#v-take'); say(`${d} ${base} Take`, await until(text('Anna')));
    // A script: no Origin, as curl and Node send it.
    const r = await fetch(`http://localhost:${port}/relay/send`, { method: 'POST', body: JSON.stringify({ graphic: 'Guest strap', msg: { t: 'update', data: { f0: 'Script' } } }) });
    say(`${d} ${base} a script without Origin`, r.ok && await until(text('Script')));
    await out.reload(); say(`${d} ${base} reload while on air`, await until(text('Script')));
    await panel.click('#v-out'); say(`${d} ${base} Out`, await until(async () => !(await text('Script')())));
    say(`${d} ${base} nothing refused`, errs.length === 0); await out.close(); await panel.close();
  }
  const again = start(a); say(`${a} started twice opens the first`, await Promise.race([new Promise((r) => again.on('exit', (c) => r(c === 0))), sleep(15000)]) === true); again.kill();
  await air.close(); await op.close(); kids.forEach((k) => k.kill()); await sleep(1000);
}
console.log(bad ? `${bad} FAILED` : 'ALL OK'); process.exit(bad ? 1 : 0);
