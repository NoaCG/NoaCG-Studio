// AN OUT THAT NAMES ITS PLAYBACK never stops a clip another person took on the layer meanwhile (#4863,
// docs/work-specs/live-publishing/evidence/fix-4863.md C3 to C9). The real Bridge over the stateful fake
// CasparCG. Run `npm run build` first.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { casparcgAdapter } from '../dist/playout/adapters/casparcg.js';
import { OUT_READING_MS } from '../dist/playout/act.js';
import { amcpSend } from '../dist/playout/amcp.js';
import { createBridgeServer } from '../dist/playout/server.js';
import { SequenceRunner } from '../dist/playout/runner.js';
import { PENDING_MS, SlotMemoryBank } from '../dist/playout/slots.js';
import { fakeCasparServer } from './_fakeCasparServer.mjs';

const clip = (name) => ({ kind: 'media', name });
const at = { adapter: 'casparcg', channel: 2, layer: 10 };
const movie = (seconds) => ({ kind: 'movie', seconds, fps: 25 });

/** One CasparCG and as many Bridges as `sessions`, each on its own computer. */
async function studio(t, sessions = ['b1'], extra = {}) {
  const caspar = await fakeCasparServer({ media: { A: movie(60), B: movie(60), C: movie(5), D: movie(60) }, templates: ['STRAP'], channels: { 2: { fps: 50 } }, ...extra });
  t.after(() => caspar.close());
  const bridge = async (session) => {
    const memory = new SlotMemoryBank(session, () => caspar.clock.now());
    const runner = new SequenceRunner({ memory, adapters: [casparcgAdapter] });
    const server = createBridgeServer({ token: 'tok', origins: [], adapters: [casparcgAdapter], version: '0', memory, runner, audio: async () => null }, () => {});
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    const ask = async (route, body) => {
      const res = await fetch(`http://127.0.0.1:${server.address().port}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer tok', connection: 'close' }, body: JSON.stringify({ target: { adapter: 'casparcg', host: '127.0.0.1', port: caspar.port }, ...body }) });
      return res.json();
    };
    const act = (action) => ask('/act', { action: { slot: at, ...action } });
    return {
      act,
      ask,
      runner,
      take: (name, cueId = name.toLowerCase(), slot = at) => act({ verb: 'take', item: clip(name), cueId, slot }),
      out: (cue, instance, more = {}) => act({ verb: 'out', item: clip(cue.toUpperCase()), expectedCue: cue, ...(instance ? { expectedInstance: instance } : {}), ...more }),
      read: () => ask('/state', { channel: 2 }),
    };
  };
  const on = () => caspar.layer(2, 10)?.foreground?.name ?? caspar.layer(2, 10)?.file ?? null;
  return { caspar, bridges: await Promise.all(sessions.map(bridge)), on };
}
const replaced = (reply) => {
  assert.deepEqual([reply.ok, reply.error?.code, reply.error?.detail], [false, 'replaced', 'Another clip is on 2-10 now.']);
};
const outs = (caspar) => caspar.seen.filter((l) => /^(STOP|CLEAR|PLAY 2-10 EMPTY)/.test(l));

test('another person\'s clip stays on, at one Bridge and at one per computer, also once a reading has shown it', async (t) => {
  for (const sessions of [['b1'], ['b1', 'b2']]) {
    for (const polled of [false, true]) {
      const { caspar, bridges } = await studio(t, sessions);
      const [mine, theirs = mine] = bridges;
      const { instance } = await mine.take('A');
      caspar.advance(5_000);
      await theirs.take('B');
      caspar.advance(2_000);
      if (polled) await mine.read();
      replaced(await mine.out('a', instance));
      replaced(await mine.out('a', instance));
      replaced(await mine.out('a'));
      assert.deepEqual(outs(caspar), [], `${sessions.length} Bridge(s), polled: ${polled}`);
    }
  }
});

test('a refused Out leaves the other clip\'s list running to its next file', async (t) => {
  const { caspar, bridges: [b] } = await studio(t);
  const { instance } = await b.take('A');
  caspar.advance(3_000);
  await b.act({ verb: 'sequence', entries: ['C', 'D'].map((n) => ({ item: clip(n), cueId: n.toLowerCase(), media: { kind: 'movie', seconds: n === 'C' ? 5 : 60 } })) });
  await b.runner.round();
  caspar.advance(2_000);
  replaced(await b.out('a', instance));
  for (let s = 0; s < 6; s += 1) { caspar.advance(1_000); await b.runner.round(); }
  const [slot] = (await b.read()).slots;
  assert.deepEqual([slot.file, slot.cueId], ['D', 'd']);
  // The page still names the clip the list started with: the list is one playback, and all of it goes.
  assert.equal((await b.out('c', slot.instance)).ok, true);
  assert.equal((await b.read()).slots[0].producer, 'empty');
});

test('with nothing else there the Out goes as it always did', async (t) => {
  const { caspar, bridges: [b, restarted] } = await studio(t, ['b1', 'b9']);
  const first = await b.take('A');
  caspar.advance(3_000);
  assert.equal((await b.out('a', first.instance)).ok, true);
  assert.equal(caspar.seen.at(-1), 'STOP 2-10');
  const second = await b.take('A');
  assert.equal((await b.out('a', second.instance, { fadeOut: 1 })).ok, true, 'just taken');
  assert.equal(caspar.seen.at(-1), 'PLAY 2-10 EMPTY MIX 50');
  // An id from before a restart, or a Bridge that remembers nothing.
  const third = await b.take('A');
  caspar.advance(3_000);
  assert.equal((await restarted.out('a', third.instance)).ok, true);
  // A re-take of the same cue by somebody else is still that cue; and a layer gone empty.
  const before = await b.take('A');
  await b.take('A');
  caspar.advance(3_000);
  assert.equal((await b.out('a', before.instance)).ok, true);
  assert.equal((await b.out('a', before.instance)).ok, true);
  // A template.
  const strap = await b.act({ verb: 'take', item: { kind: 'template', name: 'STRAP' }, cueId: 's' });
  caspar.advance(3_000);
  assert.equal((await b.act({ verb: 'out', item: { kind: 'template', name: 'STRAP' }, expectedCue: 's', expectedInstance: strap.instance })).ok, true);
});

test('a clip another program started there stays on, and the named one goes once the layer reads as its own again', async (t) => {
  const { caspar, bridges: [b] } = await studio(t);
  const { instance } = await b.take('A');
  caspar.advance(3_000);
  await amcpSend({ adapter: 'casparcg', host: '127.0.0.1', port: caspar.port }, 'PLAY 2-10 "B"');
  replaced(await b.out('a', instance));
  await amcpSend({ adapter: 'casparcg', host: '127.0.0.1', port: caspar.port }, 'PLAY 2-10 "A"');
  assert.equal((await b.out('a', instance)).ok, true);
});

test('a cue\'s file that another program put where this Bridge had another cue goes; any other stays on', async (t) => {
  const { caspar, bridges: [b] } = await studio(t);
  const elsewhere = async (name) => {
    await b.take('B');
    caspar.advance(3_000);
    await amcpSend({ adapter: 'casparcg', host: '127.0.0.1', port: caspar.port }, name === 'STRAP' ? 'CG 2-10 ADD 1 "STRAP" 1' : `PLAY 2-10 "${name}"`);
  };
  await elsewhere('A');
  replaced(await b.out('a'));
  await b.read();
  assert.equal((await b.out('a')).ok, true, 'once a reading showed that B is gone');
  await elsewhere('D');
  await b.read();
  replaced(await b.out('a'));
  assert.equal(outs(caspar).length, 1);
});

test('an Out for a cue alone, where this Bridge last had another: held back while that one is there, else judged by the file on the layer', () => {
  let now = 0;
  const target = { adapter: 'casparcg', host: 'h', port: 1 };
  const bank = new SlotMemoryBank('b1', () => now);
  bank.started(target, at, clip('B'), 'b');
  const ofA = { item: clip('A'), expectedCue: 'a' };
  assert.equal(bank.outMeansAnother(target, at, ofA), true);
  now += 5_000;
  const read = (more) => ({ layer: 10, producer: 'video', paused: false, loop: false, ...more });
  bank.annotate(target, 2, [read({ file: 'D' })]);
  assert.equal(bank.outMeansAnother(target, at, ofA), 'read');
  assert.equal(bank.outMeansAnother(target, at, ofA, read({ file: 'D' })), true);
  assert.equal(bank.outMeansAnother(target, at, ofA, read({ file: 'A' })), false);
  assert.equal(bank.outMeansAnother(target, at, ofA, read({ producer: 'other' })), false, 'the server names no file');
  assert.equal(bank.outMeansAnother(target, at, ofA, null), false, 'no answer in time');
  assert.equal(bank.outMeansAnother(target, at, { expectedCue: 'a' }, read({ file: 'D' })), false, 'the Out names no file');
  assert.equal(bank.outMeansAnother(target, at, { ...ofA, expectedInstance: 'b1.0' }), true, 'its own playback was replaced');
});

test('an Out without a name, and Clear, take off whatever is there', async (t) => {
  const { caspar, bridges: [b] } = await studio(t);
  await b.take('A');
  await b.take('B');
  caspar.advance(2_000);
  assert.equal((await b.act({ verb: 'out', item: clip('A') })).ok, true);
  await b.take('B');
  assert.equal((await b.act({ verb: 'clear' })).ok, true);
});

test('an Out the server refuses has still ended the list, as one without a name does', async (t) => {
  const { caspar, bridges: [b] } = await studio(t, ['b1'], { intercept: (line) => (/^(STOP|CLEAR)/.test(line) ? '502 FAILED\r\n' : undefined) });
  const { instance } = await b.act({ verb: 'sequence', entries: ['C', 'D'].map((n) => ({ item: clip(n), cueId: n.toLowerCase(), media: { kind: 'movie', seconds: n === 'C' ? 5 : 60 } })) });
  caspar.advance(2_000);
  assert.equal((await b.out('c', instance)).ok, false);
  assert.equal((await b.read()).slots[0].sequence, undefined);
});

for (const ms of [120, 900]) test(`a slow reading (${ms} ms) is waited for once: the Outs of a folder's clips go, and none is asked for again at once`, async (t) => {
  let slow = false;
  const { caspar, bridges: [b] } = await studio(t, ['b1'], { intercept: (line, { answer }) => (slow && line.startsWith('INFO') ? new Promise((r) => setTimeout(() => r(answer()), ms)) : undefined) });
  const layers = [10, 11, 12].map((layer) => ({ ...at, layer }));
  const taken = [];
  for (const slot of layers) taken.push(await b.take('A', 'a', slot));
  caspar.advance(3_000);
  slow = true;
  const from = performance.now();
  for (const [i, slot] of layers.entries()) assert.equal((await b.out('a', taken[i].instance, { slot })).ok, true);
  const took = performance.now() - from;
  const waits = Math.min(ms, OUT_READING_MS);
  assert.ok(took >= waits - 5 && took < waits + 450, `${Math.round(took)} ms`);
  assert.equal(caspar.seen.filter((l) => l.startsWith('INFO')).length, 1);
});

test('a Take not answered in time: its own Out goes, and another cue\'s is judged by what the layer shows for as long as it may land', async () => {
  let now = 0;
  const target = { adapter: 'casparcg', host: 'h', port: 1 };
  const bank = new SlotMemoryBank('b1', () => now);
  const a = bank.started(target, at, clip('A'), 'a');
  bank.mayStart(target, at, clip('B'), 'b');
  assert.equal(bank.outMeansAnother(target, at, { expectedCue: 'b' }), false);
  const a1 = { expectedInstance: a, expectedCue: 'a' };
  assert.equal(bank.outMeansAnother(target, at, a1), 'read', 'only a reading that shows it lets it go');
  assert.equal(bank.outMeansAnother(target, at, a1, { layer: 10, producer: 'video', file: 'A' }), false);
  assert.equal(bank.outMeansAnother(target, at, a1, { layer: 10, producer: 'video', file: 'B' }), true);
  assert.equal(bank.outMeansAnother(target, at, a1, null), true, 'no answer: the server is still busy with B');
  assert.equal(bank.outMeansAnother(target, at, { expectedCue: 'c' }), true);
  now += PENDING_MS + 1;
  assert.equal(bank.outMeansAnother(target, at, { expectedInstance: a, expectedCue: 'a' }), 'read');
});

test('with a Take of B unanswered through the server: Out of A goes while A is still on, and not once B landed; B\'s own Out takes the late clip off', async (t) => {
  /** `lands`: B's PLAY is carried out after the Bridge stopped waiting; else never. */
  const run = async (lands) => {
    let done;
    const played = new Promise((r) => (done = r));
    const intercept = (line, { answer }) => (line.startsWith('PLAY 2-10 "B"') ? new Promise((r) => setTimeout(() => { r(lands ? answer() : '502 PLAY FAILED\r\n'); done(); }, 4_300)) : undefined);
    const { caspar, bridges: [b] } = await studio(t, ['b1'], { intercept });
    const { instance } = await b.take('A');
    caspar.advance(3_000);
    assert.equal((await b.take('B')).error.code, 'uncertain');
    if (lands) await played;
    return { caspar, b, instance };
  };
  const [never, late] = await Promise.all([run(false), run(true)]);
  assert.equal((await never.b.out('a', never.instance)).ok, true, 'A is on, so it goes');
  assert.equal(outs(never.caspar).length, 1);
  replaced(await late.b.out('a', late.instance));
  assert.equal(outs(late.caspar).length, 0);
  assert.equal((await late.b.out('b')).ok, true);
  assert.equal(outs(late.caspar).length, 1);
});

test('beside an unanswered Take a slow reading is waited for longer, and none at all is said as such', async (t) => {
  let ms = 0;
  const intercept = (line, { answer }) => (line.startsWith('PLAY 2-10 "B"') ? new Promise((r) => setTimeout(() => r('502 PLAY FAILED\r\n'), 4_300)) : ms && line.startsWith('INFO') ? new Promise((r) => setTimeout(() => r(answer()), ms)) : undefined);
  const { caspar, bridges: [b] } = await studio(t, ['b1'], { intercept });
  const { instance } = await b.take('A');
  caspar.advance(3_000);
  assert.equal((await b.take('B')).error.code, 'uncertain');
  ms = 1_600;
  const { error } = await b.out('a', instance);
  assert.deepEqual([error.code, error.detail], ['replaced', 'Another Take on 2-10 has no answer yet.']);
  assert.equal((await b.out('c')).error.detail, 'Another Take on 2-10 has no answer yet.', 'a cue this Bridge never had there');
  ms = 500;
  assert.equal((await b.out('a', instance)).ok, true, 'A is on');
});

test('an Out the server does not answer has ended the list too', async (t) => {
  const { caspar, bridges: [b] } = await studio(t, ['b1'], { intercept: (line) => (/^(STOP|CLEAR)/.test(line) ? new Promise((r) => setTimeout(() => r('202 STOP OK\r\n'), 4_300)) : undefined) });
  const { instance } = await b.act({ verb: 'sequence', entries: ['C', 'D'].map((n) => ({ item: clip(n), cueId: n.toLowerCase(), media: { kind: 'movie', seconds: n === 'C' ? 5 : 60 } })) });
  caspar.advance(2_000);
  assert.equal((await b.out('c', instance)).error.code, 'uncertain');
  assert.equal((await b.read()).slots[0].sequence, undefined);
});

test('the names are read field by field, on a CasparCG Out alone', async (t) => {
  const { bridges: [b] } = await studio(t);
  for (const action of [
    { verb: 'out', item: clip('A'), expectedInstance: 'no spaces' }, { verb: 'pause', expectedInstance: 'b1.1' },
    { verb: 'take', item: clip('A'), expectedCue: 'a' },
  ]) assert.equal((await b.act(action)).error?.code, 'usage', JSON.stringify(action));
});

// docs/work-specs/live-publishing/evidence/fix-4919.md B1.
test('within 1.5 s of its own Take, a clip seen on the layer has arrived: another program\'s clip there after that stays on', async (t) => {
  const { caspar, bridges: [b] } = await studio(t);
  const theirs = () => amcpSend({ adapter: 'casparcg', host: '127.0.0.1', port: caspar.port }, 'PLAY 2-10 "B"');
  for (const seen of [true, false]) {
    const { instance } = await b.take('A');
    caspar.advance(300);
    if (seen) await b.read();
    await theirs();
    caspar.advance(200);
    const out = await b.out('a', instance);
    if (seen) replaced(out);
    else assert.equal(out.ok, true, 'never seen: the layer may still show what it held before');
  }
  // Any file of a list counts, and a Take again of the same file still goes off.
  const list = await b.act({ verb: 'sequence', entries: ['C', 'D'].map((n) => ({ item: clip(n), cueId: n.toLowerCase(), media: { kind: 'movie', seconds: n === 'C' ? 5 : 60 } })) });
  caspar.advance(300);
  await b.read();
  assert.equal((await b.out('d', list.instance)).ok, true);
  await b.take('A');
  caspar.advance(300);
  await b.read();
  const again = await b.take('A');
  await b.read();
  assert.equal((await b.out('a', again.instance)).ok, true);
});

test('only a reading begun after the Take was answered shows that its clip has arrived', () => {
  let now = 1_000;
  const target = { adapter: 'casparcg', host: 'h', port: 1 };
  const bank = new SlotMemoryBank('b1', () => now);
  const read = (file, position) => ({ layer: 10, producer: 'video', paused: false, loop: false, file, position });
  const ofA = { item: clip('A'), expectedCue: 'a' };
  const asked = bank.clock() - 50;
  bank.started(target, at, clip('A'), 'a');
  now += 100;
  bank.annotate(target, 2, [read('A', 0.1)], asked);
  bank.annotate(target, 2, [read('A', 0.1)]);
  assert.equal(bank.outMeansAnother(target, at, ofA), false);
  bank.annotate(target, 2, [read('B', 0.1)], bank.clock());
  assert.equal(bank.outMeansAnother(target, at, ofA), false, 'another file proves nothing');
  bank.annotate(target, 2, [read('A', 0.1)], bank.clock());
  assert.equal(bank.outMeansAnother(target, at, ofA), 'read');
  // A new Take starts over; one not answered in time counts by the reading that finds it.
  bank.started(target, at, clip('A'), 'a');
  assert.equal(bank.outMeansAnother(target, at, ofA), false);
  bank.mayStart(target, at, clip('D'), 'd');
  now += 5_000;
  bank.annotate(target, 2, [read('D', 0.2)], bank.clock());
  assert.equal(bank.outMeansAnother(target, at, { item: clip('D'), expectedCue: 'd' }), 'read');
});
