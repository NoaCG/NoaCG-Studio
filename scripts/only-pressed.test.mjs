// guards: src/model/onlyPressed.ts, src/model/cueEnd.ts, src/control/serverPlayout.ts, src/control/folderAir.ts, src/model/cueClipboard.ts, src/control/productionControllerHtml.ts
//
// A CUE THAT GOES ONLY WHEN PRESSED (docs/work-specs/dashboard-pages/pressed-rules.md): everything
// that advances by itself or by one step passes it by, and an Out still reaches it. The timed end
// that was armed before the mark is in cue-arm-engine.test.mjs, the folder's step in
// folder-playout.test.mjs.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { firstCue, inOrder, onlyPressed, ONLY_PRESSED_FOLDER, walkRows } = await import('../src/model/onlyPressed.ts');
const { nextGraphicCue } = await import('../src/model/cueEnd.ts');
const { folderRun, folderTakeBlocker, playNextTarget, takeBlocker, throughFolderOf, throughPlaces, togetherPlan } = await import('../src/control/serverPlayout.ts');
const { folderAir, folderAirWords, folderOrderUp } = await import('../src/control/folderAir.ts');
const { copyClip, pasteCopies } = await import('../src/model/cueClipboard.ts');

const vt = (id) => ({ id, adapter: 'casparcg', kind: 'media', name: id, layer: 10, channel: 2, mediaKind: 'movie', frames: 250, fps: 25 });
const clip = (id, folderId, more = {}) => ({ id, sourceId: id, source: 'playout', label: id, values: {}, ...(folderId ? { folderId } : {}), ...more });
const graphic = (id, folderId, more = {}) => ({ id, sourceId: `g-${id}`, label: id, values: {}, ...(folderId ? { folderId } : {}), ...more });
const pressed = { onlyPressed: true };
const address = (item) => `${item.channel}-${item.layer}`;
const ABILITY = { state: 'ok', features: ['state', 'playback', 'sequence', 'sequence-loop'], capabilities: ['state', 'end', 'fade', 'trim', 'level', 'sequence'], version: '2.5.0' };
const folder = (mode, more = {}) => ({ id: 'F', name: 'F', mode, ...more });
const ids = (r) => r.run.members.map((m) => m.cue.id);
const rundown = (items) => ({ items, addressOf: address, graphicOf: (c) => ({ name: c.sourceId, layer: 20 }), ability: ABILITY, blockerOf: () => null });

test('the mark is read safely: absent, null and false are not marked, a later value is', () => {
  assert.deepEqual([{}, { onlyPressed: null }, { onlyPressed: false }].map(onlyPressed), [false, false, false]);
  assert.deepEqual([pressed, { onlyPressed: { v: 2 } }].map(onlyPressed), [true, true]);
  const plain = [{ id: 'a' }];
  assert.equal(inOrder(plain), plain, 'a rundown without the mark is the same list');
  // What a page stands on with none picked.
  assert.deepEqual([firstCue([{ id: 'p', ...pressed }, { id: 'a' }]).id, firstCue([{ id: 'p', ...pressed }]).id, firstCue([])], ['a', 'p', null]);
});

test('a timed end looks past it, takes nothing when only such cues follow, and none follows one', () => {
  const cues = [graphic('a'), graphic('b', undefined, pressed), graphic('c'), graphic('d', undefined, pressed)];
  assert.equal(nextGraphicCue(cues, 'a'), 'c');
  assert.equal(nextGraphicCue(cues, 'c'), null);
  assert.equal(nextGraphicCue(cues, 'b'), null);
});

test('Play next looks past it, and one of its own is refused with the reason', () => {
  const items = ['a', 'b', 'c'].map(vt);
  const cues = [clip('a', undefined, { playback: { end: 'next' } }), clip('b', undefined, { ...pressed, playback: { end: 'next' } }), clip('c')];
  assert.equal(playNextTarget(cues, items, 'a', address).next.cue.id, 'c');
  assert.deepEqual(playNextTarget(cues, items, 'b', address), { ok: false, reason: 'this cue goes on air only when pressed' });
  assert.equal(takeBlocker(cues[1], cues, items, address, ABILITY), 'This cue plays the next clip, but this cue goes on air only when pressed. Set another ending to take it.');
});

test('Play through plays the others, loops past it, and plays it alone on its own place', () => {
  const items = ['a', 'b', 'c'].map(vt);
  const cues = [clip('a', 'F'), clip('b', 'F', pressed), graphic('g', 'F', pressed), clip('c', 'F')];
  assert.deepEqual(ids(folderRun(folder('through'), cues, items)), ['a', 'c']);
  assert.deepEqual(ids(folderRun(folder('through', { end: 'loop' }), cues, items, 'c')), ['c', 'a']);
  assert.equal(folderTakeBlocker(folder('through'), cues, rundown(items)), null);
  assert.equal(throughFolderOf(cues[1], cues, items, [folder('through')]), undefined);
  assert.deepEqual([...throughPlaces(cues, items, [folder('through')])].map(([id, p]) => [id, p.role]), [['a', 'middle'], ['c', 'last']]);
});

test('the player of a Play through folder is that of the clips it plays, not of a marked one', async () => {
  const { throughPlayer, throughRefusal } = await import('../src/model/showFolders.ts');
  const media = (id, mediaKind, adapter = 'vmix') => ({ id, kind: 'media', mediaKind, adapter });
  const items = [media('song', 'audio'), media('v1', 'movie'), media('v2', 'movie'), media('caspar', 'movie', 'casparcg')];
  const on = (id, more) => ({ id, label: id, source: 'playout', sourceId: id, folderId: 'F', ...more });
  const videos = [on('v1'), on('v2')];
  assert.equal(throughPlayer([on('song', { onlyPressed: true }), ...videos], items), 'clips');
  assert.equal(throughPlayer([on('caspar', { onlyPressed: true }), ...videos], items), 'clips');
  assert.equal(throughPlayer([on('v1', { onlyPressed: true }), on('caspar')], items), null);
  assert.equal(throughPlayer([on('song'), ...videos], items), 'audio', 'unmarked, the first still decides');
  assert.equal(throughRefusal(on('v2'), items, [on('song', { onlyPressed: true }), ...videos]), null, 'a video may still join');
  const song = on('song', { onlyPressed: true });
  assert.equal(throughPlayer([song], items), 'audio', 'a folder of only such clips shows their own player');
  assert.equal(throughRefusal(on('v1'), items, [song]), null);
  assert.equal(throughRefusal(song, items, videos), null, 'and what may join is never what Undo or a change of mode refuses');
});

test('All together goes without it, also when it would have shared a layer', () => {
  const plan = togetherPlan([graphic('a', 'F'), graphic('b', 'F', pressed)], rundown([]));
  assert.deepEqual([plan.ok, plan.graphics.map((g) => g.cue.id)], [true, ['a']]);
});

test('a folder with only such cues has no Take, in any mode', () => {
  for (const mode of ['manual', 'together', 'through']) assert.equal(folderTakeBlocker(folder(mode), [graphic('a', 'F', pressed)], rundown([])), ONLY_PRESSED_FOLDER);
});

test('its folder is on air while it is up, counts it only then, and names it for the Out', () => {
  const cues = [graphic('a', 'F'), graphic('b', 'F'), graphic('p', 'F', pressed)];
  const air = (...up) => folderAir({ folders: [folder('together')], cues, items: [], ownership: { onAir: {}, unidentified: [], sequences: {}, replaced: {} }, liveCue: Object.fromEntries(up.map((id) => [`g-${id}`, id])), graphicName: (c) => c.sourceId }).F;
  assert.deepEqual([air('a', 'b').lit, air('a', 'b').holds], ['on', 2]);
  assert.deepEqual([air('p').lit, air('p').holds, air('p').onAir], ['partial', 3, ['p']]);
  assert.deepEqual([air('a', 'b', 'p').lit, air().lit], ['on', 'off']);
  // Whether the folder's own Take is up is another question.
  assert.deepEqual([air('p'), air('a', 'p'), air('a'), undefined].map(folderOrderUp), [false, true, true, false]);
});

test('a Play through folder with only such a clip up says so, and no slot or following clip of its own', () => {
  const items = ['a', 'p', 'c'].map(vt);
  const live = { cueId: 'p', slot: { channel: 2, layer: 10 } };
  const air = folderAir({ folders: [folder('through')], cues: [clip('a', 'F'), clip('p', 'F', pressed), clip('c', 'F')], items, ownership: { onAir: { p: live }, unidentified: [], sequences: {}, replaced: {} }, liveCue: {}, graphicName: () => null }).F;
  assert.deepEqual([air.slot, air.following, air.extra], [undefined, 0, 1]);
  assert.deepEqual(folderAirWords(air, 0), { tag: '1 ON AIR', tone: 'air', title: '1 cue of this folder is on air. Out takes it off.' });
});

test('the arrows step over it and over a folder of only such cues, and leave from it', () => {
  const cueRow = (id, more) => ({ kind: 'cue', id, cues: [{ id, ...more }] });
  const rows = [cueRow('a'), cueRow('p', pressed), cueRow('b'), { kind: 'folder', id: 'empty', cues: [] }, { kind: 'folder', id: 'F', cues: [pressed] }, cueRow('q', pressed)];
  const walk = (from) => walkRows(rows, from, (r) => r.cues).map((r) => r.id);
  assert.deepEqual(walk('a'), ['a', 'b', 'empty']);
  assert.deepEqual(walk('p'), ['a', 'p', 'b', 'empty']);
  assert.deepEqual(walk('q'), ['a', 'b', 'empty', 'q']);
});

test('a downloaded control page steps over it and opens on a cue of the order', () => {
  const src = readFileSync(new URL('../src/control/productionControllerHtml.ts', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('function stepSelection(by) {'), src.indexOf("document.getElementById('v-preview').onclick"));
  const run = new Function('PAYLOAD', 'selectedId', 'by', `var picked = selectedId; var document = { getElementById: function () { return null; } }; function selectCue(id) { picked = id; } ${body} stepSelection(by); return picked;`);
  const PAYLOAD = { cues: [{ id: 'a' }, { id: 'p', onlyPressed: true }, { id: 'b' }, { id: 'q', onlyPressed: true }] };
  assert.deepEqual([run(PAYLOAD, 'a', 1), run(PAYLOAD, 'b', 1), run(PAYLOAD, 'q', -1), run(PAYLOAD, null, -1)], ['b', 'b', 'b', 'b']);
});

test('a copy keeps the mark', () => {
  const show = { id: 's', graphics: [{ id: 'g-a' }], cues: [graphic('a', undefined, pressed)], folders: [] };
  const clip = copyClip(show, ['a']);
  let n = 0;
  const pasted = pasteCopies(show, clip, { end: true }, () => `new-${(n += 1)}`);
  assert.deepEqual(pasted.cues.map((c) => [c.id, c.onlyPressed]), [['a', true], ['new-1', true]]);
});
