// PRACTICE ANSWERS AS THE BRIDGE DOES (docs/work-specs/practice-run/spec.md Q13, AC-6). One table of requests goes to
// a practice page's pretend studio (src/control/pretendStudio.ts) and to the real Bridge over this
// folder's fake CasparCG, its fake Companion and senders that record. The answers, and what would
// leave the computer, must be the same. The two CasparCG models share no code, so an error in one shows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBridgeServer } from '../dist/playout/server.js';
import { createCasparcgAdapter } from '../dist/playout/adapters/casparcg.js';
import { SlotMemoryBank } from '../dist/playout/slots.js';
import { SequenceRunner, RUNNER_INTERVAL_MS } from '../dist/playout/runner.js';
import { OscSender } from '../dist/playout/osc.js';
import { HttpCueSender } from '../dist/playout/httpCue.js';
import { MidiSender } from '../dist/playout/midi.js';
import { fakeCasparServer, manualClock } from './_fakeCasparServer.mjs';
import { startFakeCompanion } from './_fakeCompanion.mjs';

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

test('a file the show knows no length of plays ten seconds, and systems practice lacks say so', async () => {
  let ms = 0;
  const studio = pretendStudio({ show: () => ({ playoutItems: [{ id: 'a', kind: 'media', name: 'NEW', layer: 10 }] }), now: () => ms });
  const target = { adapter: 'casparcg', host: 'x', port: 1 };
  await studio.ask('/act', { target, action: { verb: 'take', item: clip('NEW'), slot: at } });
  ms = 4_000;
  const { slots } = (await studio.ask('/state', { target, channel: 2 })).reply;
  assert.deepEqual([slots[0].segment.length, slots[0].position], [10, 4]);
  for (const [adapter, name] of [['vmix', 'vMix'], ['obs', 'OBS'], ['ograf', 'OGraf server']]) {
    const { reply } = await studio.ask('/act', { target: { adapter }, action: {} });
    assert.equal(reply.error.detail, `Practice has no ${name} yet, so nothing was tried.`);
  }
});
