// What NoaCG Bridge reads off the server for the clip clock (docs/CLIP_PLAYBACK_PLAN.md §6.7,
// phase 2): INFO read into the protocol's words, the slot memory that makes a reading usable, and
// the `/state` route, token and origin rules included. The parser is pinned against INFO answers
// captured from the real CasparCG 2.5.0 and 2.3 (cli/test/fixtures/info/), never against the fake; the
// route runs the real Bridge against the stateful fake. Run `npm run build` first.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { test } from 'node:test';
import { casparcgAdapter, framesAt, readsState, slotReading } from '../dist/playout/adapters/casparcg.js';
import { parseInfo } from '../dist/playout/info.js';
import { amcpSend } from '../dist/playout/amcp.js';
import { createBridgeServer } from '../dist/playout/server.js';
import { LOADING_GRACE_MS, PENDING_MS, playsItem, SlotMemoryBank } from '../dist/playout/slots.js';
import { ServerLinks } from '../dist/playout/links.js';
import { fakeCasparServer } from './_fakeCasparServer.mjs';

const FIXTURES = new URL('./fixtures/info/', import.meta.url);

/** One captured reply: the XML that followed `201 INFO OK`, and what made it. */
function fixture(name) {
  const f = JSON.parse(readFileSync(new URL(`${name}.json`, FIXTURES), 'utf8'));
  const body = f.reply.slice(f.reply.indexOf('\r\n') + 2).replace(/\r\n$/, '');
  return { ...f, body, slots: parseInfo(body).layers.map(slotReading) };
}

/** What INFO's `framerate` reads for each channel format captured (§18 case 7, measured
 *  2026-09-28): for an interlaced format it is already the FIELD rate, which is what MIX, SEEK and
 *  LENGTH count, so seconds are multiplied by it as it stands. */
const RATES = { '1080p5000': 50, '1080i5000': 50, '1080p2997': 30000 / 1001, '1080i5994': 60000 / 1001 };

test('every captured INFO answer parses, and the channel says its own rate', () => {
  const names = readdirSync(FIXTURES).filter((f) => f.endsWith('.json') && f !== 'info-timing.json');
  assert.ok(names.length >= 33, `only ${names.length} fixtures`);
  for (const name of names) {
    const f = fixture(name.replace(/\.json$/, ''));
    assert.ok(['2.5.0 69e8ad5 Stable', '2.3.2 4de6d18f Dev'].includes(f.server), `${name}: ${f.server}`);
    const info = parseInfo(f.body);
    // 2.3 writes no <format>; both write the rate.
    if (f.server.startsWith('2.5')) assert.equal(info.format, f.channelFormat, name);
    assert.ok(Math.abs(info.fps - RATES[f.channelFormat]) < 1e-9, `${name}: ${info.fps}`);
  }
  assert.deepEqual(fixture('empty-channel').slots, []);
});

test('a fade or a trim counts at the rate INFO reports, interlaced or not', () => {
  // MIX 50 took about a second on 1080p50 and 1080i50 alike, 1.67 s at 29.97 and 0.83 s at 59.94;
  // `SEEK 250 LENGTH 100` read back 5 s and 2 s at 50, 8.34 s and 3.34 s at 29.97.
  assert.deepEqual(fixture('format-1080i5000').slots[0].segment, { start: 5, length: 2 });
  assert.deepEqual(fixture('format-1080p2997').slots[0].segment, { start: 8.342, length: 3.337 });
  assert.deepEqual(fixture('format-1080i5994').slots[0].segment, { start: 4.171, length: 1.668 });
  for (const [name, rate] of [['format-1080i5000', 50], ['format-1080p2997', 30000 / 1001], ['format-1080i5994', 60000 / 1001]]) {
    const { fps } = parseInfo(fixture(name).body);
    assert.equal(framesAt(1, fps), Math.round(rate), name);
  }
});

test("phase 3's captures: every parameter, a clear with a fade, a disarmed follower, a trimmed one", () => {
  // `PLAY … IN 50 OUT 400 MIX 25 AF "volume=0.5012" LOOP` and its LOADBG twin were accepted by both
  // versions and read back as the segment they name, at 50p.
  assert.deepEqual(fixture('p3-full-play').slots[0].segment, { start: 1, length: 7 });
  assert.equal(fixture('p3-full-play').slots[0].loop, true);
  for (const name of ['p3-full-loadbg', 'p3-v2.3-full-loadbg']) {
    const [s] = fixture(name).slots;
    assert.deepEqual([s.segment, s.loop, s.queued.auto], [{ start: 1, length: 7 }, true, true], name);
  }
  // Clear with a fade: the outgoing clip's fields are gone the moment the fade starts, and the layer
  // is the empty colour - on 2.3 too, whose transition names no producer.
  for (const name of ['p3-clear-fade-mid', 'p3-v2.3-clear-fade-mid']) {
    assert.deepEqual(fixture(name).slots[0], { layer: 10, producer: 'colour', paused: false, loop: false, transition: { progress: 0.24 } }, name);
  }
  assert.equal(fixture('p3-clear-fade-after').slots[0].producer, 'colour');
  // A pause inside a follower's MIX freezes the MIX; 2.3 reads the same once its unnamed transition
  // is read by the file it carries.
  for (const name of ['p3-paused-inside-window', 'p3-v2.3-paused-inside-window']) {
    const [s] = fixture(name).slots;
    assert.deepEqual([s.producer, s.paused, s.transition], ['video', true, { progress: 0.52 }], name);
    assert.ok(playsItem({ kind: 'media', name: 'NOACG_FIXTURE/B10' }, s.file), name);
  }
  // A follower queued with IN airs at its trimmed start.
  assert.deepEqual(fixture('p3-trimmed-follower-airing').slots[0].segment, { start: 5, length: 3 });
  // `LOADBG c-l EMPTY` without AUTO: the follower is gone and nothing waits to play by itself.
  assert.equal(fixture('p3-disarmed').slots[0].queued, undefined);
});

test('2.3 answers INFO in the same shape, and names a clip WITH its extension', () => {
  // The same trim as 2.5.0's `video-trimmed`, so the segment arithmetic holds on both.
  const [trimmed] = fixture('v2.3-trimmed').slots;
  assert.deepEqual(trimmed.segment, { start: 5, length: 7.5 });
  assert.equal(trimmed.position, 0.94);
  assert.equal(trimmed.file, 'NOACG_FIXTURE/COUNT30.mp4');
  assert.equal(playsItem({ kind: 'media', name: 'NOACG_FIXTURE/COUNT30' }, trimmed.file), true);
  const [looping] = fixture('v2.3-looping-queued').slots;
  assert.equal(looping.loop, true);
  assert.deepEqual(looping.queued, { file: 'NOACG_FIXTURE/COUNT30.mp4', auto: true });
});

test('the wrap of a looping folder, read on both servers (phase 4, 2026-09-28)', () => {
  for (const v of ['', 'v2.3-']) {
    // The very first reading after an AUTO switch into a clip queued with IN already reads its trimmed
    // start: never a position before the segment, which would make the runner queue the next file early.
    const [into] = fixture(`p4-${v}auto-into-in`).slots;
    assert.deepEqual([into.segment, into.position], [{ start: 1, length: 3 }, 0], v || '2.5.0');
    assert.ok(playsItem({ kind: 'media', name: 'NOACG_FIXTURE/T5' }, into.file), v || '2.5.0');
    // The last clip on air with the first queued behind it, as the runner leaves a wrap.
    const [wrap] = fixture(`p4-${v}wrap-queued`).slots;
    assert.ok(playsItem({ kind: 'media', name: 'NOACG_FIXTURE/C3' }, wrap.file), v || '2.5.0');
    assert.equal(wrap.queued.auto, true, v || '2.5.0');
    assert.ok(playsItem({ kind: 'media', name: 'NOACG_FIXTURE/A3' }, wrap.queued.file), v || '2.5.0');
  }
});

test('a playing clip: the segment, and the position INTO it', () => {
  assert.deepEqual(fixture('video-playing').slots, [
    { layer: 10, producer: 'video', file: 'NOACG_FIXTURE/COUNT30', segment: { start: 0, length: 30 }, position: 1.08, paused: false, loop: false },
  ]);
  // An audio file is the same producer as a clip on 2.5.0: the page tells them apart by its list.
  assert.deepEqual(fixture('audio').slots, [
    { layer: 5, producer: 'video', file: 'NOACG_FIXTURE/SILENCE20', segment: { start: 0, length: 20 }, position: 1.12, paused: false, loop: false },
  ]);
});

test('THE SEGMENT ARITHMETIC: a trimmed clip counts its own length, never the file\'s', () => {
  // `SEEK 250 LENGTH 375` on a 25 fps file in a 50p channel: file/time [6.04, 30], file/clip
  // [5, 7.5]. 1.04 s into a 7.5 s segment, so 6.46 s remain - not 30 - 6.04 = 23.96.
  const [trimmed] = fixture('video-trimmed').slots;
  assert.deepEqual(trimmed.segment, { start: 5, length: 7.5 });
  assert.equal(trimmed.position, 1.04);
  assert.equal(Math.round((trimmed.segment.length - trimmed.position) * 100) / 100, 6.46);
  // `IN 250 OUT 625` reads back the same: OUT is a frame of the file, not a length.
  assert.deepEqual(fixture('video-in-out').slots[0].segment, { start: 5, length: 7.5 });
  // A segment that has played out holds its last frame, and its position sits at its length.
  const [held] = fixture('video-ended-holding').slots;
  assert.deepEqual(held.segment, { start: 2, length: 0.5 });
  assert.equal(held.position, 0.5);
});

test('paused, looping, and what waits behind a clip - with AUTO or without', () => {
  assert.equal(fixture('video-paused').slots[0].paused, true);
  assert.equal(fixture('video-looping').slots[0].loop, true);
  assert.deepEqual(fixture('video-queued-background').slots[0].queued, { file: 'NOACG_FIXTURE/COUNT30', auto: true });
  assert.deepEqual(fixture('video-queued-no-auto').slots[0].queued, { file: 'NOACG_FIXTURE/COUNT30', auto: false });
  const [pq] = fixture('video-paused-queued').slots;
  assert.equal(pq.paused, true);
  assert.deepEqual(pq.queued, { file: 'NOACG_FIXTURE/COUNT30', auto: true });
});

test('a MIX under way reads as the incoming clip, with how far the mix has got', () => {
  assert.deepEqual(fixture('video-mix-in-progress').slots, [
    {
      layer: 10,
      producer: 'video',
      file: 'NOACG_FIXTURE/COUNT30',
      segment: { start: 10, length: 20 },
      position: 0.6,
      paused: false,
      loop: false,
      transition: { progress: 0.32 },
    },
  ]);
});

test('a still, a web page, the empty colour, and a stopped layer each say what they are', () => {
  assert.deepEqual(fixture('still').slots, [{ layer: 10, producer: 'still', file: 'media\\giorno.jpg', paused: false, loop: false }]);
  assert.deepEqual(fixture('html').slots, [{ layer: 20, producer: 'html', file: 'about:blank', paused: false, loop: false }]);
  assert.deepEqual(fixture('colour-empty').slots, [{ layer: 10, producer: 'colour', paused: false, loop: false }]);
  assert.deepEqual(fixture('video-stopped').slots, [{ layer: 10, producer: 'empty', paused: false, loop: false }]);
  assert.deepEqual(
    fixture('clip-and-audio').slots.map((s) => [s.layer, s.file]),
    [
      [5, 'NOACG_FIXTURE/SILENCE20'],
      [10, 'NOACG_FIXTURE/COUNT30'],
    ],
  );
});

test('XML the Bridge cannot read is refused, never read as an empty channel', () => {
  assert.throws(() => parseInfo('<channel><stage><layer>'), /unclosed/);
  assert.throws(() => parseInfo('<channel></stage>'), /mismatched/);
  assert.throws(() => parseInfo('<?xml version="1.0"?><nothing/>'), /<channel>/);
  // Entities are decoded: a file name with an ampersand in it.
  const [l] = parseInfo('<channel><stage><layer><layer_1><foreground><file><name>A &amp; B</name></file><producer>ffmpeg</producer></foreground></layer_1></layer></stage></channel>')
    .layers.map(slotReading);
  assert.equal(l.file, 'A & B');
});

test('which servers can be read: 2.3 and later', () => {
  assert.equal(readsState('2.5.0 69e8ad5 Stable'), true);
  assert.equal(readsState('2.3.2 4de6d18f Dev'), true);
  assert.equal(readsState('2.2.0'), false);
  assert.equal(readsState(''), false);
  // Everything phase 3 plays needs INFO read in this shape too: a fade or a trim is counted in the
  // channel's frames, read from INFO, and a sequence is run by watching it. A Clear at the end is a
  // plain `LOADBG … EMPTY AUTO`, which every version has.
  assert.deepEqual(casparcgAdapter.capabilities('2.5.0 69e8ad5 Stable').target, ['state', 'end', 'fade', 'trim', 'level', 'sequence', 'image-fit']);
  assert.deepEqual(casparcgAdapter.capabilities('2.3.2 4de6d18f Dev').target, ['state', 'end', 'fade', 'trim', 'level', 'sequence']);
  assert.deepEqual(casparcgAdapter.capabilities('2.0.7').target, ['end']);
});

// ── The slot memory ─────────────────────────────────────────────────────────────────────────

const target = { adapter: 'casparcg', host: '127.0.0.1', port: 5250 };
const slot = (channel, layer) => ({ adapter: 'casparcg', channel, layer });
const clip = { kind: 'media', name: 'NOACG_FIXTURE/COUNT30' };
const reading = (over = {}) => ({ layer: 10, producer: 'video', file: 'NOACG_FIXTURE/COUNT30', segment: { start: 0, length: 30 }, position: 1, paused: false, loop: false, ...over });

test('the original studio Insert 2 keeps its significant filename space and ownership', () => {
  const [s] = fixture('studio-insert2-whitespace').slots;
  const item = { kind: 'media', name: 'STREAMS-5-10/G1/INSERT 2 ' };
  assert.equal(s.file, item.name);
  assert.equal(playsItem(item, s.file), true);
  assert.equal(playsItem({ ...item, name: item.name.trim() }, s.file), false);
  let now = 0;
  const memory = new SlotMemoryBank('studio', () => now);
  memory.advance(target, slot(2, 10));
  memory.settled(target, slot(2, 10));
  const instance = memory.started(target, slot(2, 10), item, 'insert-2');
  for (const position of [2, 3, 4, 20]) {
    now += LOADING_GRACE_MS + 1;
    const [owned] = memory.annotate(target, 2, [{ ...s, position }]);
    assert.deepEqual([owned.instance, owned.cueId], [instance, 'insert-2']);
  }
});

test('INFO preserves significant whitespace in file paths and queued names', () => {
  const info = parseInfo('<channel><stage><layer><layer_10><foreground><file><path> media\\still .png </path></file><producer>image</producer></foreground><background><file><name> INSERT 2 </name></file><producer>ffmpeg</producer></background></layer_10></layer></stage></channel>');
  assert.equal(info.layers[0].foreground.path, ' media\\still .png ');
  assert.equal(info.layers[0].background.name, ' INSERT 2 ');
});

test('a still and a template match by their path on the server; a clip by its name', () => {
  assert.equal(playsItem({ kind: 'media', name: 'GIORNO' }, 'media\\giorno.jpg'), true);
  assert.equal(playsItem({ kind: 'media', name: 'SPORTS/GOAL' }, 'media/SPORTS/goal.mov'), true);
  assert.equal(playsItem({ kind: 'template', name: 'HOUSE_STRAP/HOUSE_STRAP' }, 'template/HOUSE_STRAP/HOUSE_STRAP.html'), true);
  assert.equal(playsItem(clip, 'NOACG_FIXTURE/COUNT30'), true);
  assert.equal(playsItem(clip, 'NOACG_FIXTURE/COUNT300'), false);
  assert.equal(playsItem({ kind: 'url', name: 'https://x/output' }, 'https://x/output'), true);
});

/** A take as the server route runs one: the generation moves, the command is answered, and an
 *  accepted take is recorded. */
function takeOn(m, cueId) {
  m.advance(target, slot(2, 10));
  m.settled(target, slot(2, 10));
  return m.started(target, slot(2, 10), clip, cueId);
}

/** A take as the server route runs one when the server did not answer it in time (#2811). */
function uncertainTake(m, cueId, item = clip, at = slot(2, 10)) {
  m.advance(target, at);
  m.acted(target, at, { verb: 'take', item, slot: at, cueId }, { ok: false, error: { hop: 'target', code: 'uncertain', detail: 'late' } });
  m.settled(target, at);
}

test('a Take not answered in time is this Bridge\'s clip once a reading shows it on air, and not before (#2811)', () => {
  let now = 50_000;
  const m = new SlotMemoryBank('s1', () => now);
  const other = { kind: 'media', name: 'OTHER' };
  // The old clip, this Bridge's, plays on; the new Take is sent and not answered.
  m.advance(target, slot(2, 10));
  m.settled(target, slot(2, 10));
  m.started(target, slot(2, 10), other, 'cue-old');
  now += LOADING_GRACE_MS + 1;
  uncertainTake(m, 'cue-big');
  let [s] = m.annotate(target, 2, [reading({ file: 'OTHER', position: 8 })]);
  assert.equal(s.cueId, 'cue-old', 'until it airs, what plays is what played');
  assert.notEqual(s.instance, undefined);
  assert.equal(m.plays(target, slot(2, 10), clip), false, 'its ending cannot be changed yet');
  // It airs late: from that reading on it is this Bridge's, and its ending may be changed.
  now += 2000;
  [s] = m.annotate(target, 2, [reading({ position: 1.2 })]);
  assert.equal(s.cueId, 'cue-big');
  assert.match(s.instance, /^s1\./);
  assert.equal(m.plays(target, slot(2, 10), clip), true);
  // And it stays so as it plays on.
  now += 1000;
  [s] = m.annotate(target, 2, [reading({ position: 2.2 })]);
  assert.equal(s.cueId, 'cue-big');
});

test('a Take not answered in time: a re-take of the same file is confirmed by the new copy, never the old one; a still has no position', () => {
  let now = 50_000;
  const m = new SlotMemoryBank('s1', () => now);
  takeOn(m, 'cue-1');
  now += 20_000;
  uncertainTake(m, 'cue-1b');
  // The old copy, 20 s in: not the new Take.
  let [s] = m.annotate(target, 2, [reading({ position: 20 })]);
  assert.equal(s.cueId, 'cue-1');
  now += 1500;
  [s] = m.annotate(target, 2, [reading({ position: 0.8 })]);
  assert.equal(s.cueId, 'cue-1b', 'the new copy from its start');
  // A still reads no position: what shows it is enough, and its count is no NaN.
  const still = { kind: 'media', name: 'PHOTO' };
  const p = new SlotMemoryBank('s2', () => now);
  uncertainTake(p, 'cue-still', still);
  [s] = p.annotate(target, 2, [reading({ producer: 'still', file: 'PHOTO', position: undefined, segment: undefined })]);
  assert.equal(s.cueId, 'cue-still');
  now += LOADING_GRACE_MS + 1;
  [s] = p.annotate(target, 2, [reading({ producer: 'still', file: 'PHOTO', position: undefined, segment: undefined })]);
  assert.equal(s.cueId, 'cue-still');
  // A re-take of that same still cannot be told from the one up: it stays the clip it was.
  uncertainTake(p, 'cue-still-2', still);
  [s] = p.annotate(target, 2, [reading({ producer: 'still', file: 'PHOTO', position: undefined, segment: undefined })]);
  assert.equal(s.cueId, 'cue-still');
  // Nor is a paused old copy, however long the wait has run.
  const paused = new SlotMemoryBank('s3', () => now);
  takeOn(paused, 'cue-1');
  now += 10_000;
  paused.annotate(target, 2, [reading({ position: 10, paused: true })]);
  uncertainTake(paused, 'cue-1b');
  now += 9_800;
  [s] = paused.annotate(target, 2, [reading({ position: 10, paused: true })]);
  assert.equal(s.cueId, 'cue-1');
});

test('a Take not answered in time that never airs is dropped after its bound; Out, a new Take or another layer\'s silence end it', () => {
  let now = 50_000;
  const m = new SlotMemoryBank('s1', () => now);
  uncertainTake(m, 'cue-big');
  // The layer is not listed yet (a cleared channel): it may still come.
  let [s] = m.annotate(target, 2, []);
  assert.equal(s.instance, undefined);
  now += 3000;
  [s] = m.annotate(target, 2, [reading({ position: 0.5 })]);
  assert.equal(s.cueId, 'cue-big', 'a layer listed late still confirms it');
  // Past its bound it is no longer waited for.
  const late = new SlotMemoryBank('s2', () => now);
  uncertainTake(late, 'cue-big');
  late.annotate(target, 2, [reading({ file: 'OTHER', position: 4 })]);
  now += PENDING_MS;
  late.annotate(target, 2, [reading({ file: 'OTHER', position: 34 })]);
  [s] = late.annotate(target, 2, [reading({ position: 0.5 })]);
  assert.equal(s.instance, undefined, 'dropped');
  // Out ends it: a clip that airs after an Out is not taken as this Bridge's.
  const out = new SlotMemoryBank('s3', () => now);
  uncertainTake(out, 'cue-big');
  out.advance(target, slot(2, 10));
  out.acted(target, slot(2, 10), { verb: 'out', item: clip, slot: slot(2, 10) }, { ok: true, raw: '202', value: {} });
  out.settled(target, slot(2, 10));
  [s] = out.annotate(target, 2, [reading({ position: 0.5 })]);
  assert.equal(s.instance, undefined);
  // Only CasparCG's readings can confirm it, so nothing waits on another adapter's slot.
  const vmix = new SlotMemoryBank('s4', () => now);
  const player = { adapter: 'vmix', player: 1 };
  vmix.acted(target, player, { verb: 'take', item: clip, slot: player, cueId: 'v' }, { ok: false, error: { hop: 'target', code: 'uncertain', detail: 'late' } });
  assert.equal(vmix.plays(target, player, clip), false);
});

test('generations move before a command, and an instance lives only while its clip plays', () => {
  let now = 0;
  const m = new SlotMemoryBank('s1', () => now);
  assert.equal(m.generation(target, slot(2, 10)), 0);
  assert.equal(m.advance(target, slot(2, 10)), 1);
  m.settled(target, slot(2, 10));
  const id = m.started(target, slot(2, 10), clip, 'cue-7');
  assert.equal(id, 's1.1');
  now += LOADING_GRACE_MS + 1;

  let [s] = m.annotate(target, 2, [reading({ position: 1 })]);
  assert.deepEqual([s.generation, s.instance, s.cueId], [1, 's1.1', 'cue-7']);
  // Still the same clip, moving on: still this Bridge's.
  [s] = m.annotate(target, 2, [reading({ position: 1.5 })]);
  assert.equal(s.instance, 's1.1');
  // Somebody else played the same file again from the top: the position jumped BACK.
  [s] = m.annotate(target, 2, [reading({ position: 0.2 })]);
  assert.equal(s.instance, undefined, 'a restart by another client is not this Bridge\'s clip');
  assert.equal(s.generation, 1);
});

test('just after a take the layer may not hold the clip yet: that is arriving, not gone', () => {
  // The real 2.5.0 answers `202 PLAY OK` before the clip is on the layer: an INFO a few
  // milliseconds later showed the layer empty (measured 2026-09-28). The instance stands through
  // that, and only through that.
  let now = 10_000;
  const m = new SlotMemoryBank('s1', () => now);
  const empty = reading({ producer: 'empty', file: undefined, segment: undefined, position: undefined });
  takeOn(m, 'cue-1');
  let [s] = m.annotate(target, 2, [empty]);
  assert.deepEqual([s.producer, s.instance, s.cueId, s.arriving], ['empty', 's1.1', 'cue-1', true], 'still arriving');
  // The cut into it, from the capture: the clip is there, and it is this Bridge's.
  now += 130;
  const [cut] = parseInfo(fixture('video-just-played').body).layers.map(slotReading);
  [s] = m.annotate(target, 2, [cut]);
  assert.deepEqual([s.producer, s.file, s.instance, s.arriving], ['video', 'NOACG_FIXTURE/COUNT30', 's1.1', undefined]);
  // Once the grace is spent, an empty layer means it is gone.
  now += LOADING_GRACE_MS;
  [s] = m.annotate(target, 2, [empty]);
  assert.equal(s.instance, undefined);

  // A RE-TAKE of the same file: for a moment the layer still shows it at its END. That reading
  // cannot be the new clip yet (it is further in than the time since the take), so it is arriving
  // - and the jump back to the start that follows is the take itself, not somebody else's.
  takeOn(m, 'cue-1');
  [s] = m.annotate(target, 2, [reading({ file: 'NOACG_FIXTURE/COUNT30', position: 30, segment: { start: 0, length: 30 } })]);
  assert.deepEqual([s.instance, s.arriving], ['s1.2', true]);
  now += 200;
  [s] = m.annotate(target, 2, [reading({ file: 'NOACG_FIXTURE/COUNT30', position: 0.2, segment: { start: 0, length: 30 } })]);
  assert.deepEqual([s.instance, s.arriving], ['s1.2', undefined]);

  // And a clip that never arrives is gone once the grace is spent.
  takeOn(m);
  now += LOADING_GRACE_MS + 1;
  [s] = m.annotate(target, 2, [empty]);
  assert.equal(s.instance, undefined);
});

test('the old copy of a file still on the layer after a take is not the new copy switching to the next entry', () => {
  // A sequence [A, A] taken while an earlier take of A is still up, a third of a second in. Until the
  // new PLAY lands, the layer shows the OLD copy moving on from there - not far enough ahead of the
  // time since the take to read as arriving. Its position must not be taken for the new copy's: the new
  // copy's start at 0 would then look like the server switching to the queued second A, and the run
  // would be one entry ahead of the server from then on.
  let now = 10_000;
  const m = new SlotMemoryBank('s1', () => now);
  takeOn(m, 'cue-old');
  now += 300;
  m.annotate(target, 2, [reading({ position: 0.3 })]);
  // The sequence: PLAY A, and the second A queued behind it with AUTO.
  m.advance(target, slot(2, 10));
  m.settled(target, slot(2, 10));
  m.started(target, slot(2, 10), clip, 'cue-1');
  m.sequenceStarted(target, slot(2, 10), [{ item: clip, cueId: 'cue-1' }, { item: clip, cueId: 'cue-2' }], true);
  // The old copy, 0.3 s + 0.25 s in, a quarter of a second after the take: it reads as this take.
  now += 250;
  let [s] = m.annotate(target, 2, [reading({ position: 0.55 })]);
  assert.equal(s.instance, 's1.2');
  // The new copy lands at its start: still the FIRST entry, with the second still to play.
  now += 100;
  [s] = m.annotate(target, 2, [reading({ position: 0.02 })]);
  assert.deepEqual([s.instance, s.cueId, s.sequence?.next.map((e) => e.cueId)], ['s1.2', 'cue-1', ['cue-2']]);
  // And the real switch, at the end of the first copy, is still seen.
  now += 9_000;
  [s] = m.annotate(target, 2, [reading({ position: 9.02 })]);
  now += 1_000;
  [s] = m.annotate(target, 2, [reading({ position: 0.05 })]);
  assert.deepEqual([s.cueId, s.sequence?.next ?? []], ['cue-2', []]);
});

test('another file, an empty layer or a cleared one ends the instance; a loop may wrap', () => {
  // Every reading here comes well after its take: each look at the clock moves it past the grace.
  let t = 0;
  const m = new SlotMemoryBank('s1', () => (t += LOADING_GRACE_MS + 1));
  takeOn(m);
  // A loop wraps to its start every time round: that is not a restart.
  let [s] = m.annotate(target, 2, [reading({ position: 29, loop: true })]);
  [s] = m.annotate(target, 2, [reading({ position: 0.1, loop: true })]);
  assert.equal(s.instance, 's1.1');
  [s] = m.annotate(target, 2, [reading({ file: 'OTHER' })]);
  assert.equal(s.instance, undefined);

  takeOn(m);
  [s] = m.annotate(target, 2, [reading({ producer: 'empty', file: undefined })]);
  assert.equal(s.instance, undefined);

  // The server no longer reports the layer at all: it is reported empty, with its generation, so
  // a page still learns the slot moved on.
  takeOn(m);
  assert.deepEqual(m.annotate(target, 2, []), [{ layer: 10, producer: 'empty', paused: false, loop: false, generation: 3 }]);
  // Nothing of another channel leaks into this one.
  assert.deepEqual(m.annotate(target, 20, []), []);
});

// ── The route, against the stateful fake ────────────────────────────────────────────────────

const TOKEN = 'a'.repeat(64);

async function bridge(t, caspar, extra = {}) {
  // The Bridge's clock is the fake server's, so a test that moves the server's time moves the
  // Bridge's with it: a reading four seconds into a clip comes four seconds after its take.
  const server = createBridgeServer(
    {
      token: TOKEN,
      origins: ['https://noacg.studio'],
      adapters: [casparcgAdapter],
      version: '0.4.2',
      memory: new SlotMemoryBank('b1', () => caspar.clock.now()),
      // No audio reader: the feature list below must not depend on the machine.
      audio: async () => null,
      ...extra,
    },
    () => {},
  );
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const port = server.address().port;
  const call = (path, body, headers = {}) =>
    new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path,
          method: data === undefined ? 'GET' : 'POST',
          headers: {
            host: `127.0.0.1:${port}`,
            ...(data === undefined ? {} : { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` }),
            ...headers,
          },
        },
        (res) => {
          let raw = '';
          res.on('data', (c) => (raw += c));
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: raw ? JSON.parse(raw) : null }));
        },
      );
      req.on('error', reject);
      req.end(data);
    });
  const casparTarget = { adapter: 'casparcg', host: '127.0.0.1', port: caspar.port };
  return { call, casparTarget };
}

test('/health says what the Bridge understands; /status says what this server can do', async (t) => {
  const caspar = await fakeCasparServer({ media: { GIORNO: { kind: 'movie', seconds: 60, fps: 25 } }, channels: { 2: { fps: 50 } } });
  t.after(() => caspar.close());
  const { call, casparTarget } = await bridge(t, caspar);
  const health = await call('/health');
  assert.deepEqual(health.body.features, ['state', 'playback', 'sequence', 'sequence-loop', 'servers', 'studio', 'pair-link', 'ending', 'channels', 'image-fit', 'gain-20', 'media-folder', 'osc', 'http', 'companion', 'out-guard', 'window', 'midi', 'media-copy']);
  const status = await call('/status', { target: casparTarget });
  assert.deepEqual(status.body.capabilities, ['state', 'end', 'fade', 'trim', 'level', 'sequence', 'image-fit']);
});

test('/channels reads the server\'s channels off a bare INFO, and touches no layer', async (t) => {
  const caspar = await fakeCasparServer({ channels: { 1: { fps: 50, mode: '1080i5000' }, 2: { fps: 50, mode: '720p5000' } } });
  t.after(() => caspar.close());
  const { call, casparTarget } = await bridge(t, caspar);
  const r = await call('/channels', { target: casparTarget });
  assert.deepEqual(r.body.channels, [
    { channel: 1, mode: '1080i5000' },
    { channel: 2, mode: '720p5000' },
  ]);
  assert.deepEqual(caspar.seen, ['INFO']);
});

test('/channels from a server that cannot say is an error, so the page keeps the channels it has', async (t) => {
  // A reply with no channel line in it (a build that answers INFO otherwise), then no server at all.
  const caspar = await fakeCasparServer({ intercept: (line) => (line === 'INFO' ? '200 INFO OK\r\n\r\n' : undefined) });
  const { call, casparTarget } = await bridge(t, caspar);
  const odd = await call('/channels', { target: casparTarget });
  assert.deepEqual([odd.body.ok, odd.body.error.hop, odd.body.error.code], [false, 'target', 'unsupported']);
  await caspar.close();
  const gone = await call('/channels', { target: casparTarget });
  assert.deepEqual([gone.body.ok, gone.body.error.code], [false, 'unreachable']);
});

test('/state names the Bridge\'s link to the server, which a restart changes and a CLEAR does not (#2252)', async (t) => {
  const caspar = await fakeCasparServer({ channels: { 1: { fps: 50 } } });
  t.after(() => caspar.close());
  // Reconnecting within the wait a reading gives it (server.ts RE_READ_BY_MS).
  const links = new ServerLinks('b1', { retryMs: 100 });
  t.after(() => links.stop());
  const { call, casparTarget } = await bridge(t, caspar, { links });
  const link = async () => (await call('/state', { target: casparTarget, channel: 1 })).body.link;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (done) => {
    for (let i = 0; i < 200 && !(await done()); i += 1) await wait(5);
  };
  const opening = await link();
  assert.match(opening, /^b1\./, 'the first reading starts the watch');
  await until(() => links.peek('127.0.0.1', caspar.port) !== opening);
  // Connected: one stretch, one id, whatever the slot does.
  const first = await link();
  assert.equal(await link(), first, 'unchanged while the server stays up');
  const clear = await call('/act', { target: casparTarget, action: { verb: 'clear', slot: { adapter: 'casparcg', channel: 1, layer: 20 } } });
  assert.equal(clear.body.ok, true);
  assert.equal(await link(), first, 'a CLEAR is not a restart');
  // CasparCG restarts: every connection drops, and the id changes at once. A reading taken right
  // after waits a moment for the watch to connect again, so it carries the link that lasts, not one
  // the reconnect would change.
  caspar.dropConnections();
  // The fake is back the same instant; a real server answers only after the drop has arrived.
  await until(() => links.peek('127.0.0.1', caspar.port) !== first);
  const back = await link();
  assert.notEqual(back, first, 'a restart changes it');
  await wait(250); // the watch is surely connected again by now
  assert.equal(await link(), back, 'and a reading after the reconnect carries the same');
  // Nothing is ever sent on the watch's connection: every line the server got is a request's.
  assert.ok(caspar.seen.every((l) => /^(INFO|CLEAR|VERSION)\b/.test(l)), caspar.seen.join(' | '));
});

test('a reading the server restarted during is read again, and carries the link after it', async (t) => {
  let restartDuring = false;
  const caspar = await fakeCasparServer({
    channels: { 1: { fps: 50 } },
    intercept: async (line, { answer, dropOthers }) => {
      if (!restartDuring || line !== 'INFO 1') return undefined;
      restartDuring = false;
      // The slots are read; then every other connection, the watch's among them, drops.
      // The reply goes out at once, with the drop: the Bridge must count the drop first.
      const reply = answer();
      dropOthers();
      return reply;
    },
  });
  t.after(() => caspar.close());
  const links = new ServerLinks('b1', { retryMs: 1000 });
  t.after(() => links.stop());
  const { call, casparTarget } = await bridge(t, caspar, { links });
  const link = async () => (await call('/state', { target: casparTarget, channel: 1 })).body.link;
  const before = await link();
  restartDuring = true;
  const reads = caspar.seen.length;
  const during = await link();
  assert.notEqual(during, before, 'not the link the slots could be from before');
  assert.equal(caspar.seen.slice(reads).filter((l) => l === 'INFO 1').length, 2, 'read once more under the link that lasts');
  assert.equal(await link(), during, 'which the next reading carries too');
});

test('a slow server never keeps a reading past the page timeout: no second read, no link', async (t) => {
  let slow = false;
  const caspar = await fakeCasparServer({
    channels: { 1: { fps: 50 } },
    intercept: async (line, { answer, dropOthers }) => {
      if (!slow || line !== 'INFO 1') return undefined;
      // The watch drops, and the server takes a second to answer.
      dropOthers();
      await new Promise((r) => setTimeout(r, 1000));
      return answer();
    },
  });
  t.after(() => caspar.close());
  const links = new ServerLinks('b1', { retryMs: 50 });
  t.after(() => links.stop());
  const { call, casparTarget } = await bridge(t, caspar, { links });
  await call('/state', { target: casparTarget, channel: 1 });
  for (let i = 0; i < 100 && !links.connected('127.0.0.1', caspar.port); i += 1) await new Promise((r) => setTimeout(r, 10));
  slow = true;
  const t0 = Date.now();
  const r = await call('/state', { target: casparTarget, channel: 1 });
  const took = Date.now() - t0;
  assert.equal(r.body.ok, true);
  assert.ok(took < 1400, `answered in ${took} ms, inside the page's 1500`);
  assert.equal(r.body.link, undefined, 'unsettled and too late to read again: no link');
});

test('a reading that gave up waiting leaves the watch at its own pace', async (t) => {
  const { createServer, Socket } = await import('node:net');
  // A port nobody listens on: every try is refused.
  const probe = createServer();
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  let tries = 0;
  const connect = Socket.prototype.connect;
  Socket.prototype.connect = function (...args) {
    tries += 1;
    return connect.apply(this, args);
  };
  t.after(() => {
    Socket.prototype.connect = connect;
  });
  const links = new ServerLinks('b1', { retryMs: 400 });
  t.after(() => links.stop());
  links.id('127.0.0.1', port);
  await links.ready('127.0.0.1', port, 100);
  const after = tries;
  await new Promise((r) => setTimeout(r, 1000));
  assert.ok(tries - after <= 4, `${tries - after} tries in a second at a 400 ms pace`);
});

test('a lost watch nobody reads stops trying; a connected one is kept however idle', async (t) => {
  const caspar = await fakeCasparServer({ channels: { 1: { fps: 50 } } });
  let now = 0;
  const links = new ServerLinks('b1', { retryMs: 20, idleMs: 50, now: () => now });
  t.after(() => links.stop());
  links.id('127.0.0.1', caspar.port);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 50 && caspar.open === 0; i += 1) await wait(10);
  assert.equal(caspar.open, 1, 'the watch is connected');
  const connected = links.peek('127.0.0.1', caspar.port);
  now = 1000;
  await wait(150);
  assert.equal(links.size, 1, 'connected: kept, so its id never changes without a lost connection');
  assert.equal(links.peek('127.0.0.1', caspar.port), connected);
  // The server goes away for good: the watch retries, and nobody reads it any more.
  await caspar.close();
  for (let i = 0; i < 50 && links.size > 0; i += 1) await wait(10);
  assert.equal(links.size, 0, 'let go');
});

test('/state reads a channel, and every action\'s reply carries the slot\'s generation', async (t) => {
  const caspar = await fakeCasparServer({ media: { GIORNO: { kind: 'movie', seconds: 60, fps: 25 } }, channels: { 2: { fps: 50 } } });
  t.after(() => caspar.close());
  const { call, casparTarget } = await bridge(t, caspar);
  const at = { adapter: 'casparcg', channel: 2, layer: 10 };

  const take = await call('/act', { target: casparTarget, action: { verb: 'take', item: { kind: 'media', name: 'GIORNO' }, slot: at, cueId: 'cue-1' } });
  assert.deepEqual([take.body.ok, take.body.generation, take.body.session, take.body.instance], [true, 1, 'b1', 'b1.1']);
  caspar.advance(4_000);
  let state = await call('/state', { target: casparTarget, channel: 2 });
  assert.equal(state.body.ok, true);
  assert.equal(state.body.session, 'b1');
  assert.equal(typeof state.body.observedAt, 'number');
  assert.deepEqual(state.body.slots, [
    { layer: 10, producer: 'video', file: 'GIORNO', segment: { start: 0, length: 60 }, position: 4, paused: false, loop: false, generation: 1, instance: 'b1.1', cueId: 'cue-1' },
  ]);

  // Pause and Resume move the generation too - a reading from before a Pause must not start the
  // clock again - and keep the instance: it is still this Bridge's clip. Out moves it and ends the
  // instance.
  const pause = await call('/act', { target: casparTarget, action: { verb: 'pause', slot: at } });
  assert.deepEqual([pause.body.generation, pause.body.instance], [2, undefined]);
  state = await call('/state', { target: casparTarget, channel: 2 });
  assert.deepEqual([state.body.slots[0].paused, state.body.slots[0].generation, state.body.slots[0].instance], [true, 2, 'b1.1']);
  const resume = await call('/act', { target: casparTarget, action: { verb: 'resume', slot: at } });
  assert.equal(resume.body.generation, 3);
  const out = await call('/act', { target: casparTarget, action: { verb: 'out', slot: at, item: { kind: 'media', name: 'GIORNO' } } });
  assert.deepEqual([out.body.generation, out.body.instance], [4, undefined]);
  state = await call('/state', { target: casparTarget, channel: 2 });
  assert.deepEqual(state.body.slots, [{ layer: 10, producer: 'empty', paused: false, loop: false, generation: 4 }]);

  // A take the server refuses still moved the generation: whatever reading was on its way is older.
  const refused = await call('/act', { target: casparTarget, action: { verb: 'take', item: { kind: 'media', name: 'NOT_THERE' }, slot: at } });
  assert.equal(refused.body.ok, false);
  state = await call('/state', { target: casparTarget, channel: 2 });
  assert.equal(state.body.slots[0].generation, 5);
});

test('a Take answered after the wait airs late as this Bridge\'s clip: the next reading names its cue and its ending can be changed (#2811)', async (t) => {
  // CasparCG answers PLAY only once the file is open; this one opens after the Bridge's 4 s wait.
  let aired;
  const opened = new Promise((r) => (aired = r));
  const caspar = await fakeCasparServer({
    media: { BIG: { kind: 'movie', seconds: 60, fps: 25 } },
    channels: { 2: { fps: 50 } },
    intercept: (line, { answer }) => (line.startsWith('PLAY 2-10 "BIG"') ? new Promise((r) => setTimeout(() => { const reply = answer(); aired(); r(reply); }, 4_300)) : undefined),
  });
  t.after(() => caspar.close());
  const { call, casparTarget } = await bridge(t, caspar);
  const at = { adapter: 'casparcg', channel: 2, layer: 10 };
  const take = await call('/act', { target: casparTarget, action: { verb: 'take', item: { kind: 'media', name: 'BIG' }, slot: at, cueId: 'cue-big' } });
  assert.deepEqual([take.body.ok, take.body.error.code], [false, 'uncertain']);
  await opened;
  caspar.advance(1_000);
  const state = await call('/state', { target: casparTarget, channel: 2 });
  const [slot] = state.body.slots;
  assert.deepEqual([slot.file, slot.cueId], ['BIG', 'cue-big']);
  assert.match(slot.instance, /^b1\./, 'this Bridge\'s clip, so the page draws it ON AIR');
  const ending = await call('/act', { target: casparTarget, action: { verb: 'ending', slot: at, item: { kind: 'media', name: 'BIG' }, playback: { end: 'loop' } } });
  assert.equal(ending.body.ok, true, JSON.stringify(ending.body));
});

test('immediate Clear removes owned or external media and its queue, keeping other slots', async (t) => {
  const caspar = await fakeCasparServer({ media: { A: { kind: 'movie', seconds: 2, fps: 25 }, B: { kind: 'movie', seconds: 10, fps: 25 }, SOUND: { kind: 'movie', seconds: 30, fps: 25 } }, channels: { 2: { fps: 50 } } });
  t.after(() => caspar.close());
  const { call, casparTarget } = await bridge(t, caspar);
  const at = { adapter: 'casparcg', channel: 2, layer: 10 };
  await call('/act', { target: casparTarget, action: { verb: 'take', slot: { ...at, layer: 5 }, item: { kind: 'media', name: 'SOUND' } } });
  for (const owned of [true, false]) {
    if (owned) await call('/act', { target: casparTarget, action: { verb: 'take', slot: at, item: { kind: 'media', name: 'A' }, cueId: 'cue-a' } });
    else await amcpSend(casparTarget, 'PLAY 2-10 "A"');
    await amcpSend(casparTarget, 'LOADBG 2-10 "B" AUTO');
    const cleared = await call('/act', { target: casparTarget, action: { verb: 'clear', slot: at } });
    assert.equal(cleared.body.ok, true, JSON.stringify(cleared.body));
    assert.equal(cleared.body.instance, undefined);
    caspar.advance(3000);
    const state = await call('/state', { target: casparTarget, channel: 2 });
    const empty = state.body.slots.find(s => s.layer === 10);
    assert.equal(empty.producer, 'empty');
    assert.equal(empty.instance, undefined);
    assert.equal(empty.queued, undefined, 'queued B cannot air after Clear');
    assert.equal(state.body.slots.find(s => s.layer === 5).file, 'SOUND');
  }
  assert.equal(caspar.seen.filter(line => line === 'CLEAR 2-10').length, 2);
});

test('a reading taken while a take is still in flight counts as from before it', async (t) => {
  // The page's poll can reach the Bridge between a Take's generation moving and its instance being
  // recorded. That reading must carry the OLD generation, or the page reads "your clip is not
  // there" under the new number and takes a clip that just went on air off its rows.
  let release;
  const caspar = await fakeCasparServer({
    media: { GIORNO: { kind: 'movie', seconds: 60, fps: 25 } },
    channels: { 2: { fps: 50 } },
    intercept: async (line) => {
      if (line.startsWith('PLAY')) await new Promise((r) => (release = r));
      return undefined;
    },
  });
  t.after(() => caspar.close());
  const { call, casparTarget } = await bridge(t, caspar);
  const at = { adapter: 'casparcg', channel: 2, layer: 10 };
  const taking = call('/act', { target: casparTarget, action: { verb: 'take', item: { kind: 'media', name: 'GIORNO' }, slot: at, cueId: 'cue-1' } });
  while (!release) await new Promise((r) => setTimeout(r, 5));
  const during = await call('/state', { target: casparTarget, channel: 2 });
  assert.deepEqual(during.body.slots, [{ layer: 10, producer: 'empty', paused: false, loop: false, generation: 0 }]);
  release();
  const take = await taking;
  assert.deepEqual([take.body.generation, take.body.instance], [1, 'b1.1']);
  const after = await call('/state', { target: casparTarget, channel: 2 });
  assert.deepEqual([after.body.slots[0].generation, after.body.slots[0].instance], [1, 'b1.1']);
});

test('/state is token-checked and origin-checked like every other route, and asks for a channel', async (t) => {
  const caspar = await fakeCasparServer({ channels: { 2: { fps: 50 } } });
  t.after(() => caspar.close());
  const { call, casparTarget } = await bridge(t, caspar);
  const noToken = await call('/state', { target: casparTarget, channel: 2 }, { authorization: '' });
  assert.equal(noToken.status, 401);
  const foreign = await call('/state', { target: casparTarget, channel: 2 }, { origin: 'https://evil.example' });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.headers['access-control-allow-origin'], undefined);
  const noChannel = await call('/state', { target: casparTarget });
  assert.equal(noChannel.status, 400);
  assert.match(noChannel.body.error.detail, /whole channel/);
});

test('a target that cannot report its state says so, on the Bridge\'s own hop', async (t) => {
  const caspar = await fakeCasparServer({ channels: { 2: { fps: 50 } } });
  t.after(() => caspar.close());
  const server = createBridgeServer(
    { token: TOKEN, origins: [], adapters: [{ ...casparcgAdapter, state: undefined }], version: '0.4.2' },
    () => {},
  );
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const port = server.address().port;
  const reply = await fetch(`http://127.0.0.1:${port}/state`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ target: { adapter: 'casparcg', host: '127.0.0.1', port: caspar.port }, channel: 2 }),
  }).then((r) => r.json());
  assert.deepEqual(reply.error, { hop: 'agent', code: 'unsupported', detail: 'A casparcg target cannot report what it is playing.' });
});
