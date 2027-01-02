// The closed window that reads Illustrator and PDF files, with files that are fine, broken, and up to no good. A program
// for Electron, which test/window-pages.mjs starts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { app, BrowserWindow, protocol } from 'electron';
import { readPage, SCHEME } from '../app/pages.mjs';
import { checked } from '../src/pages.mjs';
import { BAD, GOOD, pdf, SLY, STRAP } from './pdfs.mjs';

const root = process.env.CREATOR_TEST;
const out = process.env.CREATOR_PICTURES;
let now = 'start';
const write = (name, bytes) => { const file = path.join(root, name); fs.writeFileSync(file, bytes); return file; };
const calm = () => new AbortController().signal;
const read = async (name, bytes, how) => { now = name; return readPage(write(name, bytes), { page: null, signal: calm(), ...how }); };
const layersOf = async (name, bytes, how) => {
  const made = checked(await read(name, bytes, how), { label: name, page: null });
  if (out) { fs.writeFileSync(path.join(out, `${name}.svg`), made.drawing); fs.writeFileSync(path.join(out, `${name}.png`), made.picture); }
  return made;
};
const fails = async (name, bytes, why, how) => assert.rejects(read(name, bytes, how), (error) => { assert.match(String(error.why), why, name); return true; });

async function all() {
  const made = {};
  for (const [name, bytes] of Object.entries(GOOD)) made[name] = await layersOf(name, bytes());
  const has = (name, ...parts) => { for (const part of parts) assert.match(made[name].drawing, part, name); };
  has('strap.ai', /<rect x="140" y="820" width="900" height="150" fill="#1a3380"\/>/, /<text id="Aino Virtanen" font-family="&quot;Helvetica&quot;, Arial, sans-serif" font-weight="700" font-size="60" [^>]*text-anchor="start"[^>]* x="190" y="895">Aino Virtanen<\/text>/, />HOST<\/text>/);
  assert.deepEqual(made['strap.ai'].report.texts, ['Aino Virtanen', 'HOST']);
  has('layers.ai', /<g id="Bar">\s*<rect/, /<g id="Texts &quot;1&quot; &lt;b&gt;&amp;amp;">\s*<text/);
  assert.doesNotMatch(made['layers.ai'].drawing, /SECRET/);
  assert.deepEqual(made['layers.ai'].report.layers, [{ name: 'Notes', path: [], state: 'not kept', notes: ['this layer is hidden in the file'] }]);
  // A bar that fades out is a picture of just that bar.
  has('soft.ai', /<image x="140" y="820" width="\d+" height="150" href="data:image\/png/, /<text/);
  has('gradient.ai', /<linearGradient [^>]*><stop offset="0" stop-color="#ff0000"\/><stop offset="1" stop-color="#0000ff"\/>/, /<rect [^>]*fill="url\(#noacg-colour-1\)"/);
  has('cut.ai', /<clipPath id="noacg-cut-1"[^>]*><path d="M300 970L1040 970L900 820L140 820Z"\/>/, /stroke-dasharray="30 12"/);
  has('faint.ai', /<g opacity="0.5" style="mix-blend-mode:multiply">\s*<rect[^>]*>\s*<rect[^>]*>\s*<\/g>/);
  has('photo.ai', /<image x="1200" y="380" width="300" height="300"/, /<image x="200" y="380" width="200" height="200"/);
  has('pushed in.ai', /x="233.36" y="280">NAME</, /x="233.36" y="480">ROLE</, /<tspan x="233.36" y="680">Anna Smith<\/tspan><tspan [^>]*x="233.36" y="728">Ben Jones</);
  has('set apart.ai', /letter-spacing="12px"[^>]*>ABC</, /letter-spacing="12px"[^>]*>HO ME</, />KERNED words</, />ROLE HERE</);
  assert.match(made['set apart.ai'].report.layers.flatMap(({ notes }) => notes).join(), /another distance/);
  has('turned.ai', /transform="rotate\(-90 1500 780\)"[^>]*>UPWARDS</);
  assert.deepEqual(made['turned.ai'].report.layers.map(({ name, state }) => [name, state]), [['LEANING', 'picture']]);
  has('lines.ai', /<tspan x="200" y="480">A long first line of words<\/tspan><tspan data-noacg-line="break" x="200" y="528">/, /letter-spacing="12px"[^>]*>SPACED OUT</);
  assert.deepEqual([made['small logo.ai'].report.width, made['small logo.ai'].report.texts], [100, []]);

  assert.deepEqual(made['neighbours.ai'].report.texts, ['ABCD', 'EFGHIJ', 'First line', 'SECOND', 'Plain', 'Outlined', 'Anna Smith', 'Ben Jones']);
  has('neighbours.ai', /<text id="ABCD"[^>]*clip-path/, /<text id="Outlined"[^>]*stroke="#ff0000"/);
  assert.doesNotMatch(made['neighbours.ai'].drawing, /<text id="(EFGHIJ|SECOND|Plain)"[^>]*(clip-path|stroke=)/);
  assert.deepEqual(made['one of each.ai'].report.texts, ['Hello going home', 'Welcome to To', '12 000 for you']);
  const hardly = made['hardly there.ai'].report;
  assert.deepEqual([hardly.texts.slice(0, 2), hardly.layers.map(({ name }) => name)], [['WATERMARK', 'Visible words'], ['Set wide apart']]);
  assert.deepEqual([made['own letters.ai'].report.texts, made['own letters.ai'].report.pictures], [['AAA', 'ABA'], 1]);
  has('by steps.ai', /x="100" y="380">First</, /x="200" y="880">Second</);
  assert.deepEqual(made['ticker.ai'].report.texts, [Array.from({ length: 12 }, (_, i) => `Headline ${i + 1}`).join(' '), 'HOST', 'Anna Smith']);
  assert.deepEqual([made['cut upwards.ai'].report.texts, made['cut upwards.ai'].report.layers.map(({ name }) => name)], [['HOST'], ['UPWARDS GOING']]);
  has('small gradient.ai', /x1="0.48491"[^>]*x2="0.48512"/);

  for (const [name, [bytes, why]] of Object.entries(BAD)) {
    if (why) await fails(name, bytes(), why);
    else {
      const { texts, layers } = (await layersOf(name, bytes())).report;
      assert.deepEqual([texts, layers.map(({ state }) => state)], [[], ['picture']], name);
    }
  }
  assert.deepEqual(await read('three.pdf', pdf([STRAP, '', STRAP])), { pages: ['Page 1', 'Page 2', 'Page 3'] });
  assert.equal((await layersOf('third.pdf', pdf([STRAP, '', STRAP]), { page: 2 })).report.texts.length, 2);

  // Nothing that a file asks for is done.
  const asked = [];
  const server = http.createServer((request, answer) => { asked.push(request.url); answer.end(); });
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  const sly = await layersOf('sly.ai', SLY(`http://127.0.0.1:${server.address().port}/`));
  assert.deepEqual(sly.report.texts, ['Aino Virtanen', 'HOST']);
  await new Promise((done) => { setTimeout(done, 300); });
  assert.deepEqual(asked, []);
  server.close();

  // Too long, too much, and not wanted any more. The process ends each time.
  const unfolds = BAD['unfolds.ai'][0]();
  await fails('slow.ai', unfolds, /^slow$/, { patience: 1500 });
  await fails('hungry.ai', unfolds, /^memory$/, { memory: 300_000 });
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 1000);
  const begun = Date.now();
  await fails('stopped.ai', unfolds, /^stopped$/, { signal: stop.signal });
  assert.ok(Date.now() - begun < 4000);
  // Its process can be gone at any time.
  for (const pause of [1, 15, 30, 45, 60, 80, 100, 150, 200, 700]) {
    const crash = setInterval(() => {
      // Ended from outside. One that is told to crash itself can hang while it does, and is then slow, not gone.
      for (const pid of BrowserWindow.getAllWindows().map((one) => one.webContents.getOSProcessId())) if (pid) try { process.kill(pid, 'SIGKILL'); } catch { /* it ended just now */ }
    }, pause);
    await fails(`crashed after ${pause}.ai`, unfolds, /^(gone|other)$/, { patience: 15_000 });
    clearInterval(crash);
  }
  await layersOf('after all that.ai', GOOD['strap.ai']());
  now = 'the end';
  assert.equal(BrowserWindow.getAllWindows().length, 0);
  for (let left = 50; ; left -= 1) {
    const open = app.getAppMetrics().filter(({ type }) => type === 'Tab');
    if (!open.length) break;
    assert.ok(left, `${open.length} processes are left`);
    await new Promise((done) => { setTimeout(done, 100); });
  }
}

protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.on('session-created', (one) => one.setSpellCheckerLanguages([]));
app.on('window-all-closed', () => {});
app.whenReady().then(all).then(() => app.exit(0), (error) => { console.error(`${now}:`, error); app.exit(1); });
