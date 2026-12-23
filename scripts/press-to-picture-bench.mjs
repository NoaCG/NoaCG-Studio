// PRESS TO PICTURE, hop by hop, on this machine (issue #2089).
//
// The hosted path a Stream Deck press takes (Companion -> cloud -> the production page -> the
// command log -> the output page) is timed by e2e/instruments/press-latency.ts (PR #2100) against
// staging. This script times the LOCAL paths a press can take to an overlay in OBS or CasparCG,
// with the real code at every hop this machine has and a stand-in where it has none:
//
//   relay      An exported overlay in a browser source, driven through the package's local relay:
//              POST /relay/send to the real relay.py, and the overlay's real relay block
//              (src/control/localReceiver.ts) polling /relay/log. On Windows it is relay.ps1 under
//              Windows PowerShell, as the package's launcher starts it (--relay py|ps1 picks one).
//              --sources N opens N more copies of the overlay in one page, all following the log:
//              a controller's monitors and the other browser sources share the relay, and a
//              browser's six connections to one address, with the graphic being pressed.
//              --rows N starts from a log of N older rows, a package that has run shows before.
//              --poll N times another interval than the block's own. The relay's processor time over
//              the presses is printed as a share of one core.
//   obs        The same overlay driven by NoaCG Bridge's OBS adapter: POST /act to the real Bridge
//              server (cli/src/playout/server.ts, adapters/obs.ts) over obs-websocket to the fake
//              OBS (cli/test/_fakeObs.mjs). The fake hands obs-browser's `emit_event` to the page
//              as the `noacg` DOM event, which the overlay's real OBS event block
//              (src/control/obsEventReceiver.ts) applies. Cases: a take on a shown source, a take
//              on a hidden source (the picture needs the SetSceneItemEnabled after the event), the
//              out that follows (another code path), and the first press of a session (connect,
//              Hello/Identify and the page read), reported alone.
//   caspar     A CasparCG template cued through the Bridge: POST /act to the real CasparCG adapter
//              and the fake CasparCG server (cli/test/_fakeCasparServer.mjs) receiving the AMCP line.
//
// The page is Chromium (Playwright), the graphic a stub whose play() stamps the time and the next
// animation frame: the first frame of an entrance, not the finished picture. Every stamp is
// `performance.timeOrigin + performance.now()`, in Node and in the page, on one machine.
//
// Presses are spaced by a random 300 to 700 ms, so where a press lands against the relay's poll
// timer varies the way a person's press does; a fixed pace would measure one phase of it.
//
// NOT MEASURED HERE (no such thing on this machine), each to be timed in the studio:
//   - the cloud trips (Companion -> page, page -> output): the press-latency instrument above;
//   - real OBS: its handling of each obs-websocket request, obs-browser's hand-over of the event to
//     the browser source's renderer, and compositing the source into the program;
//   - real CasparCG: the AMCP handling, the HTML producer, the mixer and the consumer's buffer.
//
//   npm --prefix cli run build      (once: the Bridge is imported from cli/dist)
//   node scripts/press-to-picture-bench.mjs [--n 40] [--paths relay,obs,caspar] [--json out.json]
//        [--relay py|ps1] [--sources 0] [--rows 0] [--poll ms]
//
// It drives a browser, and its name puts it in the `*bench*` family of SWEEP_SCRIPTS
// (scripts/command-match.mjs). Queue it rather than running it beside a suite:
//   node scripts/jobs.mjs add "node scripts/press-to-picture-bench.mjs" --cost 0.5

import { chromium } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { localReceiverJs } from '../src/control/localReceiver.ts';
import { obsEventReceiverJs } from '../src/control/obsEventReceiver.ts';
import { percentile } from './live-path-stall.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = (p) => pathToFileURL(path.join(root, 'cli', 'dist', p)).href;
const test = (p) => pathToFileURL(path.join(root, 'cli', 'test', p)).href;

const GRAPHIC = 'Press bench';
const TOKEN = 'b'.repeat(64);
const now = () => performance.timeOrigin + performance.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gap = () => sleep(300 + Math.random() * 400);

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

/** p50, p95 and max per hop over a list of samples, each `{ hop: ms }`. */
function summarize(samples) {
  const hops = [...new Set(samples.flatMap((s) => Object.keys(s)))];
  return Object.fromEntries(hops.map((h) => {
    const v = samples.map((s) => s[h]).filter((x) => typeof x === 'number');
    return [h, { n: v.length, p50: percentile(v, 50), p95: percentile(v, 95), max: Math.max(...v) }];
  }));
}

// ── The overlay page ─────────────────────────────────────────────────────────────────────────
// A stub graphic with both blocks an exported overlay carries, in the export's order. Before them,
// a fetch wrapper stamps the /relay/log read that carried a row, and a `noacg` listener stamps the
// event's arrival (it is added first, so it runs before the block's own).
function pageHtml(pollMs) {
  const receiver = localReceiverJs(GRAPHIC);
  const timed = pollMs ? receiver.replace(/setInterval\(poll, [^)]+\)/g, `setInterval(poll, ${pollMs})`) : receiver;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="noacg-graphic" content="${GRAPHIC}"></head>
<body><div id="g" style="opacity:0">bench</div>
<script>
var T = () => performance.timeOrigin + performance.now();
window.__marks = [];
window.__lastLog = null;
window.__caughtUp = false;
var realFetch = window.fetch.bind(window);
window.fetch = function (u, o) {
  var issued = T();
  return realFetch(u, o).then(function (r) {
    if (String(u).indexOf('/relay/log') < 0) return r;
    var headers = T(), json = r.json.bind(r);
    r.json = function () { return json().then(function (d) { if (d && d.rows && d.rows.length < 500) window.__caughtUp = true; if (d && d.rows && d.rows.length) window.__lastLog = { issued: issued, headers: headers, parsed: T() }; return d; }); };
    return r;
  });
};
window.__event = null;
window.addEventListener('noacg', function () { window.__event = T(); });
function mark(verb) {
  var m = { verb: verb, at: T(), log: window.__lastLog, event: window.__event };
  window.__marks.push(m);
  requestAnimationFrame(function () { m.frame = T(); });
}
function play() { document.getElementById('g').style.opacity = 1; mark('play'); }
function stop() { document.getElementById('g').style.opacity = 0; mark('stop'); }
function update() {}
function next() {}
</script>
<script>${timed}</script>
<script>${obsEventReceiverJs(GRAPHIC)}</script>
</body></html>`;
}

/** The next mark after `count` marks, with its frame stamped. */
async function nextMark(page, count) {
  await page.waitForFunction((c) => window.__marks.length > c && window.__marks[c].frame, count, { timeout: 5000, polling: 'raf' });
  return page.evaluate((c) => window.__marks[c], count);
}

async function startRelay(dir, kind) {
  const port = 18700 + Math.floor(Math.random() * 1000);
  const file = path.join(dir, `relay.${kind}`);
  const [cmd, args] = kind === 'ps1'
    ? [process.platform === 'win32' ? 'powershell' : 'pwsh', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, '-Port', String(port)]]
    : ['python3', ['-u', file, String(port)]];
  const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`relay.${kind} did not start`)), 60000);
    proc.stdout.on('data', (d) => {
      const m = /http:\/\/localhost:(\d+)\//.exec(String(d));
      if (m) { clearTimeout(timer); resolve(`http://localhost:${m[1]}`); }
    });
    proc.on('error', reject);
    proc.on('exit', (code) => reject(new Error(`relay.${kind} exited ${code}`)));
  });
  return { base, cpuSeconds: () => cpuSeconds(proc.pid), stop: () => proc.kill() };
}

/** Processor time a process has used, or null where this machine does not say. */
function cpuSeconds(pid) {
  if (process.platform === 'win32') {
    const r = spawnSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).TotalProcessorTime.TotalMilliseconds`], { encoding: 'utf8', windowsHide: true });
    return parseFloat(r.stdout.replace(',', '.')) / 1000;
  }
  if (process.platform !== 'linux') return null;
  const f = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
  return (Number(f[11]) + Number(f[12])) / 100;
}

// ── Path: the local relay ────────────────────────────────────────────────────────────────────
async function relayPath(page, base, n) {
  const samples = [];
  for (let i = 0; i < 2 * n; i++) {
    await gap();
    const verb = i % 2 === 0 ? 'play' : 'stop';
    const count = await page.evaluate(() => window.__marks.length);
    const sent = now();
    const r = await fetch(`${base}/relay/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ graphic: GRAPHIC, msg: { t: verb } }) });
    const answered = now();
    if (!r.ok) throw new Error(`relay answered ${r.status}`);
    const m = await nextMark(page, count);
    if (m.verb !== verb) throw new Error(`relay: expected ${verb}, page ran ${m.verb}`);
    const pollStart = Math.max(m.log.issued, answered);
    samples.push({
      verb,
      'press -> relay answered': answered - sent,
      'relay answered -> next poll': Math.max(0, m.log.issued - answered),
      'poll -> rows read': m.log.parsed - pollStart,
      'rows read -> play()': m.at - m.log.parsed,
      'play() -> next frame': m.frame - m.at,
      'press -> frame': m.frame - sent,
    });
  }
  return samples;
}

// ── Bridge plumbing ──────────────────────────────────────────────────────────────────────────
async function startBridge(adapters, lastLines) {
  const { createBridgeServer } = await import(dist('playout/server.js'));
  const server = createBridgeServer({ token: TOKEN, origins: [], adapters, version: 'bench', audio: async () => null }, () => {});
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const act = async (body) => {
    const r = await fetch(`${base}/act`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(body) });
    const reply = await r.json();
    if (!reply.ok) throw new Error(`/act refused: ${JSON.stringify(reply)}${lastLines ? ` after ${JSON.stringify(lastLines())}` : ''}`);
    return reply;
  };
  return { act, close: () => server.close() };
}

// ── Path: NoaCG Bridge -> OBS ────────────────────────────────────────────────────────────────
async function obsPath(page, pageUrl, n) {
  const { startFakeObs } = await import(test('_fakeObs.mjs'));
  const { createObsAdapter } = await import(dist('playout/adapters/obs.js'));
  const PASSWORD = 'bench';
  let arrivals = [];
  const obs = await startFakeObs({
    password: PASSWORD,
    scenes: [{ name: 'Scene', items: [{ source: 'Graphic', enabled: true }] }],
    inputs: { Graphic: { settings: { url: pageUrl } } },
    hook: (req) => {
      arrivals.push({ type: req.type, at: now() });
      // obs-browser's part: the event reaches the browser source's page.
      if (req.type === 'CallVendorRequest') {
        const detail = req.data.requestData.event_data;
        page.evaluate((d) => window.dispatchEvent(new CustomEvent('noacg', { detail: d })), detail).catch(() => {});
      }
      return undefined;
    },
  });
  const adapter = createObsAdapter({ readSettings: () => ({ found: true, settings: { file: 'bench', enabled: true, port: obs.port, authRequired: true, password: PASSWORD } }) });
  const bridge = await startBridge([adapter]);
  const slot = { adapter: 'obs', scene: 'Scene', source: 'Graphic' };
  const target = { adapter: 'obs' };
  const at = (type) => arrivals.find((a) => a.type === type)?.at;

  async function press(action, expect) {
    arrivals = [];
    const count = await page.evaluate(() => window.__marks.length);
    const sent = now();
    await bridge.act({ target, action: { ...action, slot } });
    const answered = now();
    const m = expect ? await nextMark(page, count) : null;
    return { sent, answered, m, first: arrivals[0]?.at, emit: at('CallVendorRequest'), shown: at('SetSceneItemEnabled') };
  }
  const take = { verb: 'take', item: { kind: 'template', name: GRAPHIC }, data: { f0: 'x' } };
  const toPicture = (p) => ({
    'press -> first OBS request': p.first - p.sent,
    'first request -> emit_event': p.emit - p.first,
    'emit_event -> page event': p.m.event - p.emit,
    'page event -> play()': p.m.at - p.m.event,
    'play() -> next frame': p.m.frame - p.m.at,
    'press -> frame': p.m.frame - p.sent,
    'press -> Bridge answered': p.answered - p.sent,
  });

  try {
    // The first press of a session: connect, Identify, and (for an out) the page read.
    const cold = await press(take, true);
    const coldOut = await press({ verb: 'out' }, true);
    const samples = { 'obs take, first of session': [toPicture(cold)], 'obs out, first of session': [toPicture(coldOut)] };
    samples['obs take'] = [];
    samples['obs out'] = [];
    samples['obs take, hidden source'] = [];
    for (let i = 0; i < n; i++) {
      await gap();
      samples['obs take'].push(toPicture(await press(take, true)));
      await gap();
      samples['obs out'].push(toPicture(await press({ verb: 'out' }, true)));
    }
    for (let i = 0; i < n; i++) {
      await gap();
      await press({ verb: 'clear' }, true);
      await gap();
      const p = await press(take, true);
      // In OBS the picture can only show once the source is shown again, after the event.
      samples['obs take, hidden source'].push({ ...toPicture(p), 'emit_event -> SetSceneItemEnabled': p.shown - p.emit, 'press -> source shown': p.shown - p.sent });
    }
    return samples;
  } finally {
    bridge.close();
    adapter.close();
    await obs.close();
  }
}

// ── Path: NoaCG Bridge -> CasparCG template ──────────────────────────────────────────────────
async function casparPath(n) {
  const { fakeCasparServer } = await import(test('_fakeCasparServer.mjs'));
  const { casparcgAdapter } = await import(dist('playout/adapters/casparcg.js'));
  let lines = [];
  const caspar = await fakeCasparServer({ templates: ['BENCH/STRAP'], intercept: (line) => {
      lines.push({ line, at: now() });
      // The fake reads a CG line's verb one token late, so it answers each one here as the server does.
      return /^CG\s/i.test(line) ? `202 ${line.split(/\s+/).slice(0, 3).join(' ').replace(/^CG \S+ /i, 'CG ')} OK\r\n` : undefined;
    },
  });
  const bridge = await startBridge([casparcgAdapter], () => lines.map((l) => l.line));
  const target = { adapter: 'casparcg', host: '127.0.0.1', port: caspar.port };
  const slot = { adapter: 'casparcg', channel: 1, layer: 20 };
  async function press(action) {
    lines = [];
    const sent = now();
    await bridge.act({ target, action: { ...action, slot } });
    const answered = now();
    const cue = lines.find((l) => /^(CG \S+ (ADD|PLAY|STOP)|PLAY|STOP)\b/i.test(l.line));
    if (!cue) throw new Error(`caspar: no cue line in ${JSON.stringify(lines.map((l) => l.line))}`);
    return { 'press -> AMCP cue line': cue.at - sent, 'AMCP lines per press': lines.length, 'press -> Bridge answered': answered - sent };
  }
  const take = { verb: 'take', item: { kind: 'template', name: 'BENCH/STRAP' }, data: { f0: 'x' } };
  try {
    const samples = { 'caspar take, first of session': [await press(take)] };
    await press({ verb: 'out', item: take.item });
    samples['caspar take'] = [];
    samples['caspar out'] = [];
    for (let i = 0; i < n; i++) {
      await gap();
      samples['caspar take'].push(await press(take));
      await gap();
      samples['caspar out'].push(await press({ verb: 'out', item: take.item }));
    }
    return samples;
  } finally {
    bridge.close();
    await caspar.close();
  }
}

function print(name, samples) {
  const s = summarize(samples.map((x) => Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'verb'))));
  console.log(`\n${name} (N=${samples.length})`);
  console.log(`  ${'hop'.padEnd(38)} ${'p50'.padStart(7)} ${'p95'.padStart(7)} ${'max'.padStart(7)}`);
  for (const [hop, v] of Object.entries(s)) {
    const f = (x) => (x === null ? '-' : x.toFixed(1)).padStart(7);
    console.log(`  ${hop.padEnd(38)} ${f(v.p50)} ${f(v.p95)} ${f(v.max)}`);
  }
  return s;
}

async function main() {
  const n = Number(arg('n', '40'));
  const paths = arg('paths', 'relay,obs,caspar').split(',');
  const out = {};
  const kind = arg('relay', process.platform === 'win32' ? 'ps1' : 'py');
  const sources = Number(arg('sources', '0'));
  const rows = Number(arg('rows', '0'));
  const dir = mkdtempSync(path.join(tmpdir(), 'noacg-press-bench-'));
  copyFileSync(path.join(root, 'src', 'export', 'local-relay', `relay.${kind}`), path.join(dir, `relay.${kind}`));
  writeFileSync(path.join(dir, 'graphic.html'), pageHtml(Number(arg('poll', '0'))));
  writeFileSync(path.join(dir, 'others.html'), '<!doctype html>' + '<iframe src="graphic.html" width="160" height="90"></iframe>'.repeat(sources));
  if (rows) {
    const older = Array.from({ length: rows }, (_, i) => JSON.stringify({ id: i + 1, graphic: 'Another graphic', stream: 'program', msg: { t: 'update', data: { f0: `Older row ${i + 1}`, f1: 'Reporter, City Hall' } } }));
    writeFileSync(path.join(dir, 'relay-log.jsonl'), older.join('\n') + '\n');
  }
  const relay = await startRelay(dir, kind);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.error('page error:', e.message));
    const pageUrl = `${relay.base}/graphic.html`;
    await page.goto(pageUrl);
    await page.waitForLoadState('load');
    const others = await context.newPage();
    if (sources) await others.goto(`${relay.base}/others.html`);
    for (const f of [page.mainFrame(), ...others.frames().slice(1)]) await f.waitForFunction(() => window.__caughtUp, null, { timeout: 300000 });
    await sleep(1500); // both blocks past their start: the relay's boot read, the OBS block's ready
    console.log(`press to picture, ${new Date().toISOString()}, node ${process.version}, Chromium ${browser.version()}`);
    if (paths.includes('relay')) {
      console.log(`relay.${kind}, ${sources} more sources, a log of ${rows} rows, poll ${arg('poll', "the block's own")}`);
      const cpu = relay.cpuSeconds(), from = now();
      const all = await relayPath(page, relay.base, n);
      const used = cpu === null ? null : (relay.cpuSeconds() - cpu) / ((now() - from) / 1000);
      out['relay core share'] = used;
      if (used !== null) console.log(`relay processor use: ${(used * 100).toFixed(1)}% of one core`);
      out['relay play'] = print('relay play', all.filter((s) => s.verb === 'play'));
      out['relay stop'] = print('relay stop', all.filter((s) => s.verb === 'stop'));
    }
    if (paths.includes('obs')) for (const [k, v] of Object.entries(await obsPath(page, pageUrl, n))) out[k] = print(k, v);
    if (paths.includes('caspar')) for (const [k, v] of Object.entries(await casparPath(n))) out[k] = print(k, v);
  } finally {
    await browser.close();
    relay.stop();
    rmSync(dir, { recursive: true, force: true });
  }
  const json = arg('json');
  if (json) writeFileSync(json, JSON.stringify(out, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
