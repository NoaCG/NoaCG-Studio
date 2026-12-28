// PRACTICE ANSWERS AS THE BRIDGE DOES (docs/work-specs/practice-run/spec.md Q13, AC-6). One table of requests goes to
// a practice page's pretend studio (src/control/pretendStudio.ts) and to the real Bridge over this
// folder's fakes of CasparCG, vMix, OBS, an OGraf server and Companion, and senders that record. The answers, and what would
// leave the computer, must be the same. The pretend and the fake systems share no code, so an error in one shows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBridgeServer } from '../dist/playout/server.js';
import { createCasparcgAdapter } from '../dist/playout/adapters/casparcg.js';
import { createObsAdapter } from '../dist/playout/adapters/obs.js';
import { createOgrafAdapter } from '../dist/playout/adapters/ograf.js';
import { createVmixAdapter } from '../dist/playout/adapters/vmix.js';
import { createVmixMedia } from '../dist/playout/vmixMedia.js';
import { SlotMemoryBank } from '../dist/playout/slots.js';
import { SequenceRunner, RUNNER_INTERVAL_MS } from '../dist/playout/runner.js';
import { OscSender } from '../dist/playout/osc.js';
import { HttpCueSender } from '../dist/playout/httpCue.js';
import { MidiSender } from '../dist/playout/midi.js';
import { fakeCasparServer, manualClock } from './_fakeCasparServer.mjs';
import { startFakeCompanion } from './_fakeCompanion.mjs';
import { startFakeObs } from './_fakeObs.mjs';
import { startFakeVmix } from './_fakeVmix.mjs';
import { startFakeOgrafServer } from '../../e2e/fixtures/ograf-server/server.mjs';

await import('../../scripts/lib/tsResolve.mjs');
const { pretendStudio } = await import('../../src/control/pretendStudio.ts');
const { emptyMidiControl } = await import('../../src/model/controlCue.ts');
const { holdControl, openedCue } = await import('../../src/model/heldCue.ts');

const MEDIA = {
  OPENER: { kind: 'movie', seconds: 10 },
  'NEWS/INTERVIEW A': { kind: 'movie', seconds: 30 },
  STING: { kind: 'audio', seconds: 4 },
  LOGO: { kind: 'still' },
};
const at = { adapter: 'casparcg', channel: 2, layer: 10 };
const clip = (name) => ({ kind: 'media', name });
const entry = (name, playback) => ({ item: clip(name), cueId: `cue ${name}`, media: { kind: MEDIA[name].kind, seconds: MEDIA[name].seconds }, ...(playback ? { playback } : {}) });

/** Both studios, and one way to put a request to them. */
async function both(t) {
  const clock = manualClock(50_000);
  const companion = await startFakeCompanion({ pages: { 2: { name: 'Mixer', buttons: { '0/0': { text: 'Logo on' }, '1/3': { text: 'Cut' } } }, 4: { name: '', buttons: { '0/1': { text: 'Fog' } } } } });
  const button = (row, column, name, more) => ({ v: 1, kind: 'companion', address: companion.address, page: 2, row, column, name, pageName: 'Mixer', ...more });
  const show = {
    playoutItems: [
      ...Object.entries(MEDIA).map(([name, { kind, seconds }], i) => ({ id: `i${i}`, kind: 'media', name, layer: 10, mediaKind: kind, ...(seconds ? { frames: seconds * 25, fps: 25 } : {}) })),
      { id: 't', kind: 'template', name: 'HOUSE_STRAP/HOUSE_STRAP', layer: 20 },
    ],
    // One of its cues is still locked: practice opens it, so its button is known too.
    cues: [{ control: button(0, 0, 'Logo on') }, { control: holdControl(button(1, 3, 'Cut')) }, { control: button(0, 1, 'Fog', { page: 4, pageName: '' }) }, { control: { ...emptyMidiControl(), port: 'Desk' } }].map(openedCue),
  };

  const caspar = await fakeCasparServer({ clock, media: MEDIA, templates: ['HOUSE_STRAP/HOUSE_STRAP'], channels: { 2: { fps: 50 } }, version: '2.5.0 fake' });
  const real = [];
  const resolve = async (host) => (/^[\d.]+$/.test(host) ? host : '10.0.0.1');
  const memory = new SlotMemoryBank('real', clock.now);
  const adapter = createCasparcgAdapter(clock.now);
  const runner = new SequenceRunner({ memory, adapters: [adapter] });
  const server = createBridgeServer({
    token: 'tok', origins: [], adapters: [adapter], version: '0', memory, runner,
    osc: new OscSender(false, { resolve, send: async (packet, ip, port) => void real.push({ kind: 'osc', to: `${ip}:${port}`, packet }) }),
    http: new HttpCueSender(false, { resolve, send: async ({ method, url, body }) => (real.push({ kind: 'http', to: new URL(url).host, method, url, ...(body === undefined ? {} : { body }) }), { status: 200, statusText: 'OK' }) }),
    midi: new MidiSender({ ports: async () => ['Desk'], send: async (to, bytes) => (real.push({ kind: 'midi', to, bytes }), { sent: true }), close() {} }),
  }, () => {});
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => {
    companion.close();
    await new Promise((r) => server.close(r));
    await caspar.close();
  });

  const pretend = [];
  const studio = pretendStudio({ show: () => show, now: clock.now, leaves: (what) => pretend.push(what) });

  /** What each side sent since last asked, a CasparCG line as its text. */
  const said = { real: 0 };
  const sent = () => {
    const lines = caspar.seen.slice(said.real).filter((l) => !/^(INFO|VERSION|CLS|TLS|THUMBNAIL)\b/.test(l));
    said.real = caspar.seen.length;
    const out = { real: [...lines, ...real.splice(0), ...companion.pressed.splice(0)], practice: pretend.splice(0).map((w) => (w.kind === 'casparcg' ? w.line : w.kind === 'companion' ? `${w.press.page}/${w.press.row}/${w.press.column}` : w)) };
    return JSON.parse(JSON.stringify(out, (_k, v) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v?.type === 'Buffer' ? Buffer.from(v.data).toString('hex') : v)));
  };
  /** What may differ: who answers, when it read by its own clock, and a file's size and date. */
  const plain = ({ status, body }) => {
    const { observedAt, link, version, ...rest } = body;
    for (const file of rest.items ?? []) { delete file.bytes; delete file.changed; }
    return { status, body: JSON.parse(JSON.stringify(rest).replaceAll(body.session ?? '-', 'S')), read: observedAt !== undefined, linked: link !== undefined, version: version !== undefined };
  };
  const target = { adapter: 'casparcg', host: '127.0.0.1', port: caspar.port };
  async function ask(route, body, note = route) {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer tok', connection: 'close' }, body: JSON.stringify({ target, ...body }) });
    const theirs = { status: res.status, body: await res.json() };
    const { status, reply } = await studio.ask(route, JSON.parse(JSON.stringify({ target, ...body })));
    assert.deepEqual(plain({ status, body: reply }), plain(theirs), note);
    const out = sent();
    assert.deepEqual(out.practice, out.real, `${note}: what leaves`);
    return { reply, sent: out.practice };
  }
  const act = (action, note) => ask('/act', { action: { slot: at, ...action } }, note ?? JSON.stringify(action));
  const state = async (note) => (await ask('/state', { channel: 2 }, note)).reply.slots;
  /** Time passes for both, with the runners' rounds on the Bridge's beat. */
  const wait = async (ms, note) => {
    for (let left = ms; left > 0; left -= RUNNER_INTERVAL_MS) {
      clock.advance(Math.min(RUNNER_INTERVAL_MS, left));
      await runner.round();
      await studio.runner.round();
      const out = sent();
      assert.deepEqual(out.practice, out.real, `${note ?? 'waiting'}, ${ms - left} ms in`);
    }
    return state(note);
  };
  return { ask, act, state, wait, address: companion.address, clock, studio };
}

test('a clip: taken, counted down, paused, looped, ended and taken off', async (t) => {
  const { act, state, wait, ask } = await both(t);
  await ask('/status', {});
  await ask('/list', { kind: 'media' });
  await ask('/list', { kind: 'template' });
  await state('nothing yet');

  const take = await act({ verb: 'take', item: clip('OPENER'), cueId: 'c1', playback: { end: 'clear', fadeIn: 0.5, fadeOut: 1, gain: 0.5 } });
  assert.deepEqual(take.sent, ['PLAY 2-10 "OPENER" MIX 25 AF "volume=0.5000"', 'LOADBG 2-10 EMPTY MIX 50 AUTO']);
  const [slot] = await wait(3_000, 'three seconds in');
  assert.deepEqual([slot.file, slot.position, slot.cueId], ['OPENER', 3, 'c1']);
  await act({ verb: 'pause' });
  await wait(5_000, 'paused');
  await act({ verb: 'resume' });
  assert.equal((await wait(1_000, 'resumed'))[0].position, 4);
  await act({ verb: 'ending', item: clip('OPENER'), playback: { end: 'loop' } });
  assert.equal((await wait(9_000, 'in its second pass'))[0].position, 3);
  await act({ verb: 'ending', item: clip('OPENER'), playback: { end: 'hold' } });
  assert.equal((await wait(20_000, 'held on its last frame'))[0].position, 10);
  await act({ verb: 'ending', item: clip('STING'), playback: { end: 'hold' } }, 'not the clip that is on');
  await act({ verb: 'out', item: clip('OPENER'), fadeOut: 0.4 });
  await act({ verb: 'take', item: clip('OPENER'), playback: { end: 'clear' } });
  assert.equal((await wait(11_000, 'cleared at its end'))[0].producer, 'colour');

  await act({ verb: 'take', item: clip('NEWS/INTERVIEW A'), playback: { trim: { in: 5, out: 12.5 }, end: 'clear' } });
  await state('not in its part yet');
  assert.equal((await wait(2_000, 'a trimmed clip'))[0].position, 2);
  await wait(6_000, 'and its end');
  await act({ verb: 'take', item: clip('LOGO') });
  await wait(60_000, 'a still never ends');
  await act({ verb: 'out', item: clip('LOGO') });
  await act({ verb: 'clear' });
  await state('empty');
});

test('a sequence follows on, loops, and stops at Out', async (t) => {
  const { act, wait } = await both(t);
  await act({ verb: 'sequence', entries: [entry('OPENER'), entry('STING', { fadeIn: 1 }), entry('NEWS/INTERVIEW A', { trim: { in: 20 }, end: 'clear' })] });
  const files = [];
  for (let s = 0; s < 26; s++) files.push((await wait(1_000, `sequence, ${s + 1} s`))[0].file ?? 'nothing');
  assert.deepEqual([...new Set(files)], ['OPENER', 'STING', 'NEWS/INTERVIEW A', 'nothing']);

  await act({ verb: 'sequence', loop: true, entries: [entry('OPENER'), entry('STING')] });
  await wait(30_000, 'round and round');
  await act({ verb: 'out', item: clip('OPENER') });
  await wait(20_000, 'nothing plays after Out');

  await act({ verb: 'take', item: clip('OPENER') });
  await act({ verb: 'ending', item: clip('OPENER'), then: [entry('STING')] });
  await wait(12_000, 'play next, set while it runs');
});

test('an Out that names its clip leaves another person\'s clip on', async (t) => {
  const { act, wait } = await both(t);
  await act({ verb: 'take', item: clip('OPENER'), cueId: 'c1' });
  await act({ verb: 'take', item: clip('LOGO'), cueId: 'c2' });
  await wait(2_000);
  const named = await act({ verb: 'out', item: clip('OPENER'), expectedCue: 'c1' });
  assert.deepEqual([named.reply.error.code, named.sent], ['replaced', []]);
  assert.equal((await act({ verb: 'out', item: clip('LOGO'), expectedCue: 'c2' })).reply.ok, true);
});

test('a template and a web page', async (t) => {
  const { act, wait } = await both(t);
  const template = { kind: 'template', name: 'HOUSE_STRAP/HOUSE_STRAP' };
  await act({ verb: 'take', item: template, data: { f0: 'Jääskeläinen "A"\nLine two' } });
  await act({ verb: 'update', data: { f0: 'B' } });
  await act({ verb: 'next' });
  await wait(1_000);
  await act({ verb: 'out', item: template });
  await act({ verb: 'take', item: { kind: 'url', name: 'https://noacg.studio/output/x' } });
  await wait(1_000);
});

test('what the Bridge refuses to play, practice refuses in the same words', async (t) => {
  const { act, ask } = await both(t);
  for (const action of [
    { verb: 'fly' }, { verb: 'take' }, { verb: 'take', item: clip('') }, { verb: 'take', item: clip('OPENER'), slot: { adapter: 'casparcg', channel: 'two', layer: 1 } },
    { verb: 'take', item: clip('OPENER'), slot: { adapter: 'vmix', overlay: 9 } }, { verb: 'take', item: clip('OPENER'), playback: { speed: 2 } },
    { verb: 'take', item: clip('OPENER'), playback: { fadeIn: 60 } }, { verb: 'update' }, { verb: 'pause', playback: {} },
    { verb: 'sequence', entries: [entry('OPENER')] }, { verb: 'sequence', entries: [entry('OPENER'), { ...entry('LOGO'), media: { kind: 'still' } }] },
    { verb: 'take', item: clip('OPENER'), imageFit: 'fit', loop: true }, { verb: 'ending', item: clip('OPENER'), playback: { end: 'loop' } },
    { verb: 'take', item: clip('two\rlines') },
  ]) assert.equal((await act(action)).reply.ok, false);
  await ask('/state', { channel: 0 });
  await ask('/list', { kind: 'pictures' });
  await ask('/act', { target: { adapter: 'casparcg' }, action: { verb: 'clear', slot: at } });
});

test('OSC, HTTP and MIDI: the same bytes leave, and the same sends are refused', async (t) => {
  const { ask } = await both(t);
  const osc = { sendId: 'o1', host: '10.0.0.5', port: 8000, address: '/cue/go', args: [{ type: 'i', value: '7' }, { type: 'f', value: '0.5' }, { type: 's', value: 'Jää' }] };
  assert.equal((await ask('/osc', osc)).sent[0].kind, 'osc');
  assert.deepEqual((await ask('/osc', osc, 'the same press again')).sent, []);
  await ask('/osc', { ...osc, sendId: 'o2', host: 'desk.local' });
  for (const [i, bad] of [{ host: '' }, { host: '8.8.8.8' }, { host: '255.255.255.255' }, { host: 'fe80::1' }, { host: '[::1]' }, { port: 0 }, { address: 'cue' }, { args: [{ type: 'i', value: 'x' }] }, { sendId: '' }].entries()) {
    assert.equal((await ask('/osc', { ...osc, sendId: `bad${i}`, ...bad }, JSON.stringify(bad))).reply.ok, false);
  }
  const http = { sendId: 'h1', method: 'POST', url: 'http://10.0.0.6:8080/scene?key=1', body: '{"on":true}' };
  assert.equal((await ask('/http', http)).sent[0].kind, 'http');
  await ask('/http', { sendId: 'h2', method: 'GET', url: 'http://lights.local/on' });
  for (const [i, bad] of [{ url: 'ftp://x' }, { url: 'http://8.8.4.4/' }, { url: 'http://169.254.169.254/' }, { method: 'BREW' }].entries()) {
    assert.equal((await ask('/http', { ...http, sendId: `hbad${i}`, ...bad }, JSON.stringify(bad))).reply.ok, false);
  }
  await ask('/midi/ports', {});
  const midi = { sendId: 'm1', port: 'Desk', message: { type: 'note-on', channel: 1, data1: 60, data2: 127 } };
  assert.deepEqual((await ask('/midi', midi)).sent, [{ kind: 'midi', to: 'Desk', bytes: [0x90, 60, 127] }]);
  await ask('/midi', { ...midi, sendId: 'm2', message: { type: 'show', device: 127, format: 'lighting', command: 'go', cue: '12.5', list: '' } });
  assert.equal((await ask('/midi', { ...midi, sendId: 'm3', message: { ...midi.message, data1: 200 } })).reply.ok, false);
});

test('Companion: the buttons the show names, pressed and refused as the real one', async (t) => {
  const { ask, address, studio } = await both(t);
  const press = { sendId: 'c1', address, page: 2, row: 0, column: 0, name: 'Logo on', pageName: 'Mixer' };
  await ask('/companion/look', { address, places: [{ page: 2, row: 0, column: 0 }, { page: 2, row: 1, column: 3 }, { page: 2, row: 3, column: 3 }, { page: 5, row: 0, column: 0 }] });
  assert.deepEqual((await ask('/companion/press', press)).sent, ['2/0/0']);
  assert.deepEqual((await ask('/companion/press', press, 'the same press again')).sent, []);
  await ask('/companion/press', { ...press, sendId: 'c2', row: 1, column: 3, name: undefined });
  assert.deepEqual((await ask('/companion/press', { ...press, sendId: 'c3', page: 4, column: 1, name: 'Fog', pageName: '' }, 'a page without a name')).sent, ['4/0/1']);
  for (const [i, other] of [{ name: 'Logo off' }, { pageName: 'Lights' }, { row: 3 }, { page: 5 }, { page: 0 }, { address: 'http://x/' }].entries()) {
    assert.equal((await ask('/companion/press', { ...press, sendId: `cbad${i}`, ...other }, JSON.stringify(other))).reply.ok, false);
  }
  const { reply } = await studio.ask('/companion/page', { address, page: 2 });
  assert.deepEqual(reply.companionPage.buttons.map((b) => b.text), ['Logo on', 'Cut']);
});

test('a still fitted to the picture is on under its own name', async () => {
  // The Bridge's fake server knows no fitting, so this is practice's alone.
  const leaves = [];
  const studio = pretendStudio({ show: () => ({ playoutItems: [{ id: 'a', kind: 'media', name: 'LOGO', layer: 10, mediaKind: 'still' }] }), leaves: (w) => leaves.push(w.line) });
  const target = { adapter: 'casparcg', host: 'x', port: 1 };
  const { reply } = await studio.ask('/act', { target, action: { verb: 'take', item: clip('LOGO'), slot: at, imageFit: 'fit' } });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  assert.match(leaves.at(-1), /^PLAY 2-10 "file:\/\/\/practice\/media\/LOGO\.png" VF /);
  const { slots } = (await studio.ask('/state', { target, channel: 2 })).reply;
  assert.deepEqual([slots[0].file, slots[0].producer], ['LOGO', 'still']);
});

test('a file the show knows no length of plays ten seconds', async () => {
  let ms = 0;
  const studio = pretendStudio({ show: () => ({ playoutItems: [{ id: 'a', kind: 'media', name: 'NEW', layer: 10 }, { id: 'b', adapter: 'vmix', kind: 'media', name: 'NEW.mp4', layer: 0 }] }), now: () => ms, wait: () => new Promise(() => {}) });
  const target = { adapter: 'casparcg', host: 'x', port: 1 };
  await studio.ask('/act', { target, action: { verb: 'take', item: clip('NEW'), slot: at } });
  // Nothing knows its real length, so a part beyond the ten seconds is no fault of the cue.
  for (const playback of [{ trim: { in: 20 } }, { trim: { in: 12, out: 20 }, fadeIn: 1 }, { trim: { in: 8 }, fadeIn: 6 }, { trim: { in: 8 }, fadeOut: 6, end: 'clear' }]) {
    const { reply } = await studio.ask('/act', { target: { adapter: 'vmix' }, action: { verb: 'take', item: clip('NEW.mp4'), slot: { adapter: 'vmix', player: 'clips' }, playback } });
    assert.equal(reply.ok, true, JSON.stringify([playback, reply]));
  }
  const taken = await studio.ask('/act', { target: { adapter: 'vmix' }, action: { verb: 'take', item: clip('NEW.mp4'), slot: { adapter: 'vmix', player: 'clips' } } });
  assert.equal(taken.reply.ok, true, JSON.stringify(taken.reply));
  ms = 4_000;
  const { slots } = (await studio.ask('/state', { target, channel: 2 })).reply;
  assert.deepEqual([slots[0].segment.length, slots[0].position], [10, 4]);
  const { players } = (await studio.ask('/state', { target: { adapter: 'vmix' } })).reply;
  assert.equal(players[0].position, 4);
});

// ── vMix, OBS and an OGraf server ───────────────────────────────────────────────────────────

/** Time that both sides' timed steps wait on. */
function sharedClock() {
  let now = 1_000;
  const waiters = [];
  return {
    now: () => now,
    wait: (ms) => new Promise((resolve) => waiters.push({ at: now + ms, resolve })),
    async advance(ms, settled) {
      const end = now + ms;
      for (;;) {
        for (let i = 0; i < 5; i++) {
          await new Promise((r) => setImmediate(r));
          await settled();
        }
        waiters.sort((a, b) => a.at - b.at);
        if (!waiters.length || waiters[0].at > end) break;
        const next = waiters.shift();
        now = Math.max(now, next.at);
        next.resolve();
      }
      now = end;
    },
  };
}

/** Names what each side made up for itself by the order it came in: vMix's input keys. */
function named(value) {
  const keys = [];
  return JSON.parse(JSON.stringify(value ?? null).replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (key) => `K${(keys.includes(key) ? keys.indexOf(key) : keys.push(key) - 1) + 1}`));
}

/** The real Bridge with one adapter, and the pretend studio over the same show. `sent`: what the
 *  real side has sent since last asked, written as the pretend side's `leaves` writes it. */
async function beside(t, { adapter, playoutItems, target, sent, clock = manualClock(1_000), leaves = (what) => what, plain = (body) => body }) {
  const memory = new SlotMemoryBank('real', clock.now);
  const server = createBridgeServer({ token: 'tok', origins: [], adapters: [adapter], version: '0', memory }, () => {});
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const pretend = [];
  const studio = pretendStudio({ show: () => ({ playoutItems }), now: clock.now, wait: clock.wait, leaves: ({ kind, ...what }) => pretend.push(leaves(what)) });
  const same = (note) => {
    const real = named(sent());
    const practice = named(pretend.splice(0));
    assert.deepEqual(practice, real, `${note}: what leaves`);
    return practice;
  };
  const shown = ({ status, body }) => {
    const { observedAt, link, version, raw, ...rest } = body;
    return { status, read: observedAt !== undefined, linked: link !== undefined, version: version !== undefined, body: named(JSON.parse(JSON.stringify(plain(rest)).replaceAll(body.session ?? 'no session', 'S'))) };
  };
  async function ask(route, body, note = `${route} ${JSON.stringify(body)}`) {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer tok', connection: 'close' }, body: JSON.stringify({ target, ...body }) });
    const theirs = { status: res.status, body: await res.json() };
    const { status, reply } = await studio.ask(route, JSON.parse(JSON.stringify({ target, ...body })));
    assert.deepEqual(shown({ status, body: reply }), shown(theirs), note);
    return { reply, sent: same(note) };
  }
  const wait = async (ms, note) => {
    await clock.advance(ms, () => adapter.settled?.());
    same(note ?? `${ms} ms later`);
  };
  return { ask, wait, studio, act: (action, note) => ask('/act', { action }, note) };
}

test('vMix: clips and audio in its two players, timed, followed on and refused as the Bridge does', async (t) => {
  const FILES = { 'opener.mp4': 10, 'news/interview.mp4': 30, 'logo.png': 0, 'sting.wav': 4 };
  const root = await realpath(await mkdtemp(join(tmpdir(), 'noacg-practice-')));
  await mkdir(join(root, 'news'));
  for (const name of Object.keys(FILES)) await writeFile(join(root, name), 'x');
  const clock = sharedClock();
  const files = Object.fromEntries(Object.entries(FILES).map(([name, s]) => [join(root, name), s * 1000]));
  const fake = await startFakeVmix({ now: clock.now, files });
  const media = createVmixMedia({ defaultFolder: async () => root });
  const adapter = createVmixAdapter({ port: fake.port, media, clock, clipLength: async (file) => files[file] });
  t.after(async () => { adapter.close(); await fake.stop(); await rm(root, { recursive: true, force: true }); });
  // Each side has its own media folder.
  const folder = (text) => decodeURIComponent(text).replaceAll(root + '/', '').replaceAll('C:\\Practice\\', '').replaceAll('\\', '/');
  const { ask, act, wait } = await beside(t, {
    adapter, clock, target: { adapter: 'vmix' },
    playoutItems: Object.entries(FILES).map(([name, s], i) => ({ id: `i${i}`, adapter: 'vmix', kind: 'media', name, layer: 0, mediaKind: name.endsWith('png') ? 'still' : name.endsWith('wav') ? 'audio' : 'movie', ...(s ? { frames: s * 25, fps: 25 } : {}) })),
    sent: () => fake.lines.splice(0).filter((l) => l.startsWith('FUNCTION')).map((line) => ({ line: folder(line) })),
    leaves: ({ line }) => ({ line: folder(line) }),
    plain: ({ vmix, mediaFolder, items, error, ...rest }) => ({ ...rest, ...(error ? { error: { ...error, detail: folder(error.detail), raw: error.raw && folder(error.raw) } } : {}), ...(vmix ? { vmix: { ...vmix, edition: 'E' } } : {}), ...(mediaFolder ? { mediaFolder: true } : {}), ...(items ? { items: items.map(({ frames, fps, bytes, changed, ...item }) => item) } : {}) }),
  });
  const entryOf = (name, seconds, playback) => ({ item: clip(name), cueId: `cue ${name}`, media: { kind: 'movie', seconds }, ...(playback ? { playback } : {}) });
  const on = (player = 'clips') => ({ adapter: 'vmix', player });
  const take = (name, playback, player) => act({ verb: 'take', slot: on(player), item: clip(name), cueId: `cue ${name}`, ...(playback ? { playback } : {}) });
  const players = async (note) => (await ask('/state', {}, note)).reply.players;

  await ask('/status', {});
  await ask('/studio', {});
  await ask('/list', { kind: 'media' });
  await ask('/list', { kind: 'media', path: 'news' });
  await ask('/list', { kind: 'template' });
  await players('before anything');
  assert.equal((await take('opener.mp4')).reply.ok, true);
  await wait(3_000);
  assert.equal((await players('running'))[0].position, 3);
  await act({ verb: 'pause', slot: on() });
  await wait(2_000);
  await act({ verb: 'resume', slot: on() });
  await wait(12_000);
  await players('at its end');
  await take('news/interview.mp4', { trim: { in: 2, out: 6 }, fadeIn: 0.4, fadeOut: 0.4, gain: 0.5, end: 'clear' });
  await wait(1_000);
  await players('in its part');
  await wait(5_000);
  assert.equal((await players('cleared at its end'))[0].producer, 'empty');
  await take('opener.mp4', { trim: { in: 1, out: 3 }, end: 'loop' });
  await wait(5_000);
  await act({ verb: 'ending', slot: on(), item: clip('opener.mp4'), playback: { trim: { in: 1, out: 3 }, end: 'hold' } });
  await wait(5_000);
  await players('held');
  await act({ verb: 'sequence', slot: on(), entries: [entryOf('opener.mp4', 10), entryOf('news/interview.mp4', 30, { trim: { out: 4 } })] });
  await wait(12_000);
  await players('the second of two');
  await act({ verb: 'out', slot: on(), item: clip('news/interview.mp4'), fadeOut: 0.2 });
  await wait(1_000);
  await take('logo.png');
  await take('sting.wav', undefined, 'audio');
  await wait(1_000);
  await players('a still and a sound');
  for (const [name, playback, player] of [['missing.mp4'], ['../opener.mp4'], ['opener.mp4', { trim: { in: 20 } }], ['opener.mp4', { fadeIn: 60 }], ['opener.mp4', undefined, 'audio'], ['opener.mp4', { gain: 100 }]]) {
    assert.equal((await take(name, playback, player)).reply.ok, false, JSON.stringify([name, playback, player]));
  }
  await act({ verb: 'next', slot: on() });
  await act({ verb: 'take', slot: on('screen'), item: clip('opener.mp4') });
  await act({ verb: 'clear', slot: on() });
  await act({ verb: 'clear', slot: on('audio') });
  await players('empty');
});

test('OBS: each graphic shown, changed and hidden in its scene', async (t) => {
  const pages = { 'http://p/strap': 'House "strap" & <co>', 'http://p/bug': 'Bug' };
  const fake = await startFakeObs({
    scenes: [{ name: 'Show', items: [{ source: 'Strap', enabled: false }, { source: 'Bug', enabled: false }] }, { name: 'Break', items: [{ source: 'Bug', enabled: false }] }],
    inputs: { Strap: { settings: { url: 'http://p/strap' } }, Bug: { settings: { url: 'http://p/bug' } } },
    transitions: [{ name: 'Cut', kind: 'cut_transition' }, { name: 'Fade', kind: 'fade_transition' }],
  });
  const escaped = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const adapter = createObsAdapter({
    readSettings: () => ({ found: true, settings: { file: 'x', enabled: true, port: fake.port, authRequired: false } }),
    readPage: async (page) => (pages[page] ? `<meta name="noacg-graphic" content="${escaped(pages[page])}">` : null),
  });
  t.after(async () => { adapter.close(); await fake.close(); });
  const { ask, act } = await beside(t, {
    adapter, target: { adapter: 'obs' },
    playoutItems: [['Show', 'Strap', pages['http://p/strap']], ['Show', 'Bug', 'Bug'], ['Break', 'Bug', 'Bug']].map(([scene, source, name], i) => ({ id: `o${i}`, adapter: 'obs', kind: 'template', name, layer: 0, obs: { scene, source } })),
    sent: () => fake.requests.splice(0).filter((r) => /^(Set|Call|Create)/.test(r.type)),
    // Which scene is in Preview or on program, and where a page is, are the real one's own: practice
    // cannot know them, and counts every scene as on program.
    plain: ({ obs, onPreview, onProgram, slots, ...rest }) => ({ ...rest, ...(slots ? { slots: slots.map(({ page, ...slot }) => ({ ...slot, paged: !!page })) } : {}), ...(obs ? { obs: { ...obs, previewScene: undefined } } : {}) }),
  });
  const on = (source, scene = 'Show') => ({ adapter: 'obs', scene, source });
  const strap = { kind: 'template', name: pages['http://p/strap'] };
  const shown = async (scene = 'Show') => (await ask('/state', { scene })).reply.slots;
  await ask('/status', {});
  await ask('/connect', {});
  await ask('/list', { kind: 'template' });
  await ask('/list', { kind: 'media' });
  await shown();
  assert.equal((await act({ verb: 'take', slot: on('Strap'), item: strap, data: { f0: 'Ada' } })).reply.ok, true);
  await shown();
  await act({ verb: 'update', slot: on('Strap'), data: { f0: 'Bo' } });
  await act({ verb: 'next', slot: on('Strap') });
  await act({ verb: 'take', slot: on('Bug', 'Break'), item: { kind: 'template', name: 'Bug' } });
  assert.equal((await ask('/state', { scene: 'Break' })).reply.onProgram, true);
  await act({ verb: 'out', slot: on('Strap'), item: strap });
  await shown();
  await act({ verb: 'clear', slot: on('Strap') });
  await act({ verb: 'take', slot: on('Strap'), item: { kind: 'template', name: 'Another' } });
  assert.equal((await act({ verb: 'take', slot: on('Gone'), item: strap })).reply.ok, false);
  assert.equal((await act({ verb: 'take', slot: on('Strap', 'Gone'), item: strap })).reply.ok, false);
  await act({ verb: 'pause', slot: on('Strap') });
  await act({ verb: 'take', slot: on('Strap'), item: { kind: 'media', name: 'x' } });
  await act({ verb: 'take', slot: at, item: strap });
  await ask('/state', {});

  // A scene change, for a cue made for it (docs/work-specs/obs-scene-cues).
  const change = (scene, sendId, more) => ask('/obs/scene', { scene, sendId, ...more });
  assert.equal((await change('Break', 'o1', { transition: 'Fade' })).sent.length, 3);
  assert.equal((await change('Break', 'o1', { transition: 'Fade' })).sent.length, 0);
  assert.equal((await change('Break', 'o2')).reply.sent.already, true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal((await change('Show', 'o3')).sent.length, 1);
  assert.equal((await change('Gone', 'o4')).reply.ok, false);
  assert.equal((await change('Show', 'o5', { transition: 'Gone' })).reply.ok, false);
  await change('', 'o6');
  await change('Show', '');
});

test('an OGraf server: graphics loaded, stepped and stopped on their places', async (t) => {
  const manifests = [{ id: 'strap', name: 'Strap', stepCount: 2, schema: { type: 'object' } }, { id: 'loop', name: 'Loop', stepCount: -1 }];
  const places = ['1', '2'].map((layerId) => ({ renderTarget: { layerId }, name: `Layer ${layerId}` }));
  const fake = await startFakeOgrafServer({ graphics: manifests, renderers: [{ id: 'r', name: 'Studio A', targets: places }] });
  t.after(() => fake.close());
  const { ask, act } = await beside(t, {
    adapter: createOgrafAdapter(), target: { adapter: 'ograf', baseUrl: fake.url },
    playoutItems: manifests.map((manifest, i) => ({ id: `g${i}`, adapter: 'ograf', kind: 'template', name: manifest.id, layer: 0, ograf: { rendererId: 'r', rendererName: 'Studio A', renderTarget: places[i].renderTarget, targetName: places[i].name, manifest } })),
    sent: () => fake.requests.splice(0).filter((r) => r.method !== 'GET').map(({ method, path, body }) => ({ method, path, body })),
    // The real server names a place while it holds something; practice names the show's places.
    plain: ({ renderers, manifest, ...rest }) => ({ ...rest, ...(renderers ? { renderers: renderers.map(({ id, name }) => ({ id, name })) } : {}), ...(manifest ? { manifest: { id: manifest.id, name: manifest.name } } : {}) }),
  });
  const on = (layerId, rendererId = 'r') => ({ adapter: 'ograf', rendererId, renderTarget: { layerId } });
  const item = (name) => ({ kind: 'template', name });
  const held = async () => (await ask('/state', { slots: [on('1'), on('2')] })).reply.slots;
  await ask('/status', {});
  await ask('/connect', {});
  await ask('/list', { kind: 'template' });
  await ask('/graphic', { name: 'strap' });
  await ask('/graphic', { name: 'gone' });
  await held();
  assert.equal((await act({ verb: 'take', slot: on('1'), item: item('strap'), data: { f0: 'Ada', live: true } })).reply.ok, true);
  await act({ verb: 'take', slot: on('2'), item: item('loop') });
  await held();
  await act({ verb: 'update', slot: on('1'), data: { f0: 'Bo' } });
  await act({ verb: 'next', slot: on('1') });
  await act({ verb: 'next', slot: on('1') }, 'past its last step');
  await held();
  for (let i = 0; i < 4; i++) await act({ verb: 'next', slot: on('2') });
  await act({ verb: 'take', slot: on('1'), item: item('loop') });
  await act({ verb: 'out', slot: on('1'), item: item('loop') });
  await act({ verb: 'clear', slot: on('2') });
  await held();
  assert.equal((await act({ verb: 'take', slot: on('1'), item: item('gone') })).reply.ok, false);
  assert.equal((await act({ verb: 'take', slot: on('9'), item: item('strap') })).reply.ok, false);
  assert.equal((await act({ verb: 'take', slot: on('1', 'nobody'), item: item('strap') })).reply.ok, false);
  await act({ verb: 'update', slot: on('2'), data: {} });
  await act({ verb: 'pause', slot: on('1') });
});

test('the output goes to no vMix or OBS in practice, and says so', async () => {
  const left = [];
  const studio = pretendStudio({ show: () => ({}), leaves: (what) => left.push(what) });
  for (const [adapter, name, slot] of [['vmix', 'vMix', { adapter: 'vmix', overlay: 1 }], ['obs', 'OBS', { adapter: 'obs', scene: 'Show', source: 'NoaCG' }]]) {
    const { reply } = await studio.ask('/act', { target: { adapter }, action: { verb: 'take', slot, item: { kind: 'url', name: 'https://noacg.studio/output/x', label: 'X' } } });
    assert.equal(reply.error.detail, `Practice does not put the output in ${name}, so nothing was tried.`);
  }
  assert.deepEqual(left, []);
});
