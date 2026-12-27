// guards: src/control/**, src/model/**, cli/src/playout/**
// The list a practice shows (docs/work-specs/practice-run/spec.md Q10, Q11, Q15, AC-6): for every kind of message its
// words and what the Bridge's own code would have put on the wire say the same, a refused press is there with its
// reason, what practice could not know is said, and nothing reads as on air or sent.
import test from 'node:test';
import assert from 'node:assert/strict';

import './lib/tsResolve.mjs';

const { createPracticeList, deviceRow, listText, serverRows } = await import('../src/control/practiceList.ts');
const { practiceWords, said } = await import('../src/control/practiceWords.ts');
const { ografCueIdentity } = await import('../src/control/ografCues.ts');
const { vmixCueIdentity } = await import('../src/control/serverState.ts');
const { pretendStudio } = await import('../src/control/pretendStudio.ts');
const { oscRequest } = await import('../src/control/oscSend.ts');
const { httpRequest } = await import('../src/control/httpSend.ts');
const { midiTake } = await import('../src/control/midiSend.ts');
const { companionTake } = await import('../src/control/companionSend.ts');
const { obsSceneTake } = await import('../src/control/obsSceneSend.ts');
const { folderAirWords } = await import('../src/control/folderAir.ts');
const { oscTags } = await import('../src/control/oscMarks.ts');

const DESK = [{ id: 'desk', name: 'Lighting desk', host: '192.168.1.40', port: 8830 }];
const control = (record, label = 'Lights') => ({ id: 'c', sourceId: '', source: 'control', label, values: {}, control: { v: 1, ...record } });
const OSC = control({ kind: 'osc', destinationId: 'desk', address: '/go', args: [{ type: 's', value: 'A' }, { type: 'i', value: '5' }], out: { address: '/release', args: [] } });
const sent = { ok: true, note: '✓' };

/** What a request puts on the wire, by the Bridge's own code. */
async function wire(route, body, show = {}) {
  const left = [];
  const studio = pretendStudio({ show: () => show, leaves: (what) => left.push(what) });
  const { reply } = await studio.ask(route, body);
  return { left, reply };
}

test('a device cue\'s row says what its message puts on the wire', async () => {
  for (const [which, address] of [['take', '/go'], ['out', '/release']]) {
    const { left: [{ to, packet }] } = await wire('/osc', oscRequest(OSC, DESK, 's:1:c', which).request);
    const row = deviceRow(OSC, which, DESK, false, sent);
    assert.equal(row.to, `Lighting desk ${to}`);
    const bytes = Buffer.from(packet);
    assert.equal(bytes.toString('latin1').split('\0')[0], address);
    assert.equal(row.what, which === 'take' ? '/go "A" 5' : '/release');
    if (which === 'take') assert.equal(bytes.readInt32BE(bytes.length - 4), 5);
    assert.equal(row.cue, which === 'take' ? 'Lights' : 'Lights, On Out');
  }
  const post = control({ kind: 'http', method: 'POST', url: 'http://192.168.1.50:8080/mark?a=1', body: '{"on":true}' }, 'Marker');
  const { left: [http] } = await wire('/http', httpRequest(post, 's:2:c').request);
  const row = deviceRow(post, 'take', [], false, sent);
  assert.deepEqual([row.to, row.what], [http.url, `${http.method}\n${http.body}`]);
});

test('a MIDI message and a Companion press are listed as what leaves', async () => {
  const note = control({ kind: 'midi', port: 'QLab', type: 'note-on', channel: '1', data1: '60', data2: '100' }, 'Applause');
  let left = [];
  const ask = (route) => async (request) => { const got = await wire(route, request); left = got.left; return { state: got.reply.ok ? 'sent' : 'refused', detail: JSON.stringify(got.reply) }; };
  assert.deepEqual(await midiTake(note, 'Take', 'take', { sendId: () => 's:3:c', send: ask('/midi') }).then((d) => [d.ok, d.ok ? '' : d.note]), [true, '']);
  assert.deepEqual([left[0].to, [...left[0].bytes]], ['QLab', [0x90, 60, 100]]);
  const midi = deviceRow(note, 'take', [], false, sent);
  assert.deepEqual([midi.to, midi.what], ['QLab', 'Note on, 60, 100, channel 1']);

  const press = control({ kind: 'companion', address: '127.0.0.1:8000', page: 1, row: 0, column: 2, name: 'WIDE', pageName: 'Cameras' }, 'Wide');
  const show = { cues: [press] };
  const asked = async (request) => { const got = await wire('/companion/press', request, show); left = got.left; return { state: got.reply.ok ? 'sent' : 'refused', detail: JSON.stringify(got.reply) }; };
  assert.equal((await companionTake(press, 'Take', 'take', { sendId: () => 's:4:c', send: asked })).ok, true);
  assert.deepEqual([left[0].to, left[0].press.page, left[0].press.row, left[0].press.column], ['127.0.0.1:8000', 1, 0, 2]);
  assert.match(deviceRow(press, 'take', [], false, sent).what, /button 1\/0\/2$/);
});

test('a scene change in OBS is listed as what leaves, whichever scene is on program', async () => {
  const goal = control({ kind: 'obs-scene', scene: 'Camera 2', transition: 'Goal' }, 'To camera 2');
  let got;
  const send = async (request) => { got = await wire('/obs/scene', { target: { adapter: 'obs' }, ...request }, { cues: [goal] }); return { state: got.reply.ok ? 'sent' : 'refused', detail: JSON.stringify(got.reply), ...got.reply.sent }; };
  const done = await obsSceneTake(goal, 'Take', 'take', { sendId: () => 's:5:c', send });
  assert.deepEqual([done.ok, got.reply.sent], [true, { to: 'Camera 2' }]);
  assert.deepEqual(got.left.map((l) => l.type), ['SetSceneSceneTransitionOverride', 'SetCurrentProgramScene', 'SetSceneSceneTransitionOverride']);
  const row = deviceRow(goal, 'take', [], false, done);
  assert.deepEqual([row.to, row.what], ['OBS on this computer', 'scene "Camera 2", with "Goal"']);
});

test('a clip\'s row says its file, place and settings, and an Out names the cue it takes off', async () => {
  const show = {
    id: 's',
    cues: [{ id: 'a', label: 'Opening film' }, { id: 'b', label: 'Report' }],
    playoutItems: [{ id: 'i', kind: 'media', name: 'OPENER', mediaKind: 'movie', frames: 500, fps: 25 }, { id: 'j', kind: 'media', name: 'REPORT', mediaKind: 'movie' }],
  };
  const target = { adapter: 'casparcg', host: '127.0.0.1', port: 5250 };
  const slot = { adapter: 'casparcg', channel: 2, layer: 10 };
  const rowOf = serverRows();
  const run = async (action) => {
    const { left, reply } = await wire('/act', { target, action }, show);
    return { line: left.map((l) => l.line).join('\n'), row: rowOf(target, action, show, reply.ok ? undefined : reply.error.detail) };
  };
  const film = await run({ verb: 'take', item: { kind: 'media', name: 'OPENER' }, slot, cueId: 'a', playback: { end: 'loop', gain: 0.5 } });
  assert.match(film.line, /2-10 .*OPENER.*LOOP/);
  assert.deepEqual(film.row, { cueIds: ['a'], cue: 'Opening film', to: 'CasparCG 127.0.0.1, channel 2, layer 10', what: 'Play OPENER, level -6 dB, loops until Out', notes: [] });
  const out = await run({ verb: 'out', slot, fadeOut: 0.5 });
  assert.deepEqual([out.row.cue, out.row.what], ['Opening film', 'Take off, fade out 0.5 s']);
  assert.equal((await run({ verb: 'clear', slot })).row.cue, '', 'the layer is empty by then');

  const report = await run({ verb: 'take', item: { kind: 'media', name: 'REPORT' }, slot, cueId: 'b' });
  assert.deepEqual(report.row.notes, ['Length not known, 10 s here']);
  const both = await run({ verb: 'sequence', slot, entries: [
    { item: { kind: 'media', name: 'OPENER' }, cueId: 'a', media: { kind: 'movie', seconds: 20 } },
    { item: { kind: 'media', name: 'REPORT' }, cueId: 'b', media: { kind: 'movie', seconds: 10 }, playback: { end: 'clear' } },
  ] });
  assert.deepEqual([both.row.cueIds, both.row.what, both.row.notes], [['a', 'b'], 'Play OPENER, then REPORT, clears at its end', ['REPORT: length not known, 10 s here']]);

  // Play next switched on while a clip plays: what follows it is tried, and the layer holds both.
  rowOf(target, { verb: 'take', item: { kind: 'media', name: 'OPENER' }, slot, cueId: 'a' }, show);
  const then = rowOf(target, { verb: 'ending', slot, item: { kind: 'media', name: 'OPENER' }, then: [{ item: { kind: 'media', name: 'REPORT' }, cueId: 'b', media: { kind: 'movie', seconds: 10 } }] }, show);
  assert.deepEqual([then.cue, then.cueIds, then.what], ['Opening film', ['a', 'b'], 'Then play REPORT']);
  assert.equal(rowOf(target, { verb: 'out', slot }, show).cue, 'Opening film, Report');

  const refused = await run({ verb: 'ending', slot, item: { kind: 'media', name: 'OPENER' }, playback: { end: 'loop' } });
  assert.equal(refused.line, '');
  assert.ok(refused.row.refused, 'the Bridge changes the ending only of a clip it started');
});

test('a cue on vMix, OBS or an OGraf server is listed as what leaves', async () => {
  const place = { rendererId: 'r', rendererName: 'Studio A', renderTarget: { layerId: '2' }, targetName: 'Layer 2' };
  const show = {
    id: 's',
    cues: [{ id: 'a', sourceId: 'v', label: 'Film' }, { id: 'b', sourceId: 'o', label: 'Vote' }, { id: 'c', sourceId: 'g', label: 'Strap' }],
    playoutItems: [
      { id: 'v', adapter: 'vmix', kind: 'media', name: 'film.mp4', mediaKind: 'movie', layer: 0 },
      { id: 'o', adapter: 'obs', kind: 'template', name: 'Map vote', layer: 0, obs: { scene: 'Game', source: 'Vote' } },
      { id: 'g', adapter: 'ograf', kind: 'template', name: 'strap', layer: -1, ograf: { ...place, manifest: { id: 'strap', name: 'Strap', stepCount: 1 } } },
    ],
  };
  const rowOf = serverRows();
  const studio = pretendStudio({ show: () => show, wait: () => new Promise(() => {}), leaves: (what) => left.push(what) });
  let left = [];
  const run = async (target, action) => {
    left = [];
    const { reply } = await studio.ask('/act', { target, action });
    return rowOf(target, action, show, reply.ok ? undefined : reply.error.detail);
  };
  const vmix = await run({ adapter: 'vmix' }, { verb: 'take', slot: { adapter: 'vmix', player: 'clips' }, item: { kind: 'media', name: 'film.mp4' }, cueId: vmixCueIdentity('s', 'a', 'v') });
  assert.deepEqual(vmix, { cueIds: ['a'], cue: 'Film', to: 'vMix, NoaCG Clips', what: 'Play film.mp4', notes: ['Length not known, 10 s here'] });
  assert.ok(left.some(({ line }) => /ListAdd.*film\.mp4/.test(line)));
  const obs = await run({ adapter: 'obs' }, { verb: 'take', slot: { adapter: 'obs', scene: 'Game', source: 'Vote' }, item: { kind: 'template', name: 'Map vote' }, data: { f0: 'Ada' }, cueId: 'b' });
  assert.deepEqual(obs, { cueIds: ['b'], cue: 'Vote', to: 'OBS, scene Game, source Vote', what: 'Play Map vote, f0: Ada', notes: [] });
  assert.ok(left.some(({ type, data }) => type === 'SetSceneItemEnabled' && data.sceneName === 'Game' && data.sceneItemEnabled));
  const server = { adapter: 'ograf', baseUrl: 'http://10.0.0.7:8080' };
  const slot = { adapter: 'ograf', rendererId: 'r', renderTarget: { layerId: '2' } };
  const ograf = await run(server, { verb: 'take', slot, item: { kind: 'template', name: 'strap' }, data: { on: true }, cueId: ografCueIdentity('s', 'c', 'g') });
  assert.deepEqual(ograf, { cueIds: ['c'], cue: 'Strap', to: 'OGraf server http://10.0.0.7:8080, Studio A · Layer 2', what: 'Play strap, on: true', notes: [] });
  assert.deepEqual(left.map(({ path }) => path.split('/').at(-1)), ['clear', 'load', 'playAction']);
  assert.deepEqual((({ cue, what }) => [cue, what])(await run(server, { verb: 'clear', slot })), ['Strap', 'Clear the place']);
});

test('a refused press is listed once, with its reason', async () => {
  let at = 0;
  const list = createPracticeList(() => (at += 1000));
  const noAddress = [{ ...DESK[0], host: '' }];
  list.add(deviceRow(OSC, 'take', noAddress, true, { ok: false, note: 'Take of Lights was not sent: Lighting desk has no address yet.' }));
  assert.equal(list.rows.get()[0].refused, 'Lighting desk has no address yet.');
  assert.deepEqual(list.rows.get()[0].notes, ['Locked in the show']);

  const clip = { id: 'k', label: 'Clip' };
  await list.pressed(clip, 'OPENER', async () => ({ ok: false, note: 'Take was not sent: CasparCG is off for this production.' }));
  assert.deepEqual(list.rows.get().at(-1), { n: 2, at: 2000, cueIds: ['k'], cue: 'Clip', to: 'OPENER', what: '', refused: 'CasparCG is off for this production.', notes: [] });
  // One whose request reached the pretend server has its row from there.
  await list.pressed(clip, 'OPENER', async () => {
    list.add({ cueIds: ['k'], cue: 'Clip', to: 'CasparCG', what: 'Play OPENER', refused: 'no such file', notes: [] });
    return { ok: false, note: 'Take failed: no such file' };
  });
  assert.equal(list.rows.get().length, 3);
  await list.pressed(clip, 'OPENER', async () => null);
  assert.equal(list.rows.get().length, 3, 'a press nothing was done for');
  const gone = { ok: false, note: 'Out was not sent: This cue is no longer on its vMix player.', unheld: true };
  await list.pressed(clip, 'OPENER', async () => gone, (done) => !!done.unheld);
  assert.equal(list.rows.get().length, 3, 'a folder\'s late Out that had nothing left to take off');
  list.took(['g']);
  assert.deepEqual([...list.tried.get()], ['c', 'k', 'g']);
  assert.match(listText(list.rows.get()).split('\n').at(-1), /^\d\d:\d\d:\d\d\tLights\tLighting desk\t\/go "A" 5\tRefused: Lighting desk has no address yet\.\tLocked in the show$/);
});

test('a name nobody looked up is said, and an address in numbers is not', () => {
  const named = [{ ...DESK[0], host: 'desk.local' }];
  assert.deepEqual(deviceRow(OSC, 'take', named, false, sent).notes, ['Name not looked up']);
  assert.deepEqual(deviceRow(OSC, 'take', DESK, false, sent).notes, []);
  const companion = control({ kind: 'companion', address: '127.0.0.1:8000', page: 1, row: 0, column: 2, name: 'WIDE', pageName: 'Cameras' }, 'Wide');
  const row = deviceRow(companion, 'take', [], false, sent);
  assert.deepEqual([row.to, row.what, row.notes], ['Companion 127.0.0.1:8000', '"WIDE", on Cameras, button 1/0/2', []]);
});

test('nothing in a practice reads as on air or sent, and an ordinary page\'s words stay', () => {
  const air = { mode: 'together', total: 3, onAir: ['a', 'b'], lit: [], following: 0, looping: false, stopped: false };
  const mark = { which: 'take', state: 'sent', at: 0, seq: 1 };
  const words = [
    folderAirWords(air, 0).tag, folderAirWords({ ...air, mode: 'manual' }, 0).title, folderAirWords({ ...air, onAir: [] }, 1).title,
    ...['sent', 'refused', 'sending'].flatMap((state) => oscTags({ ...mark, state }, false).flatMap((t) => [t.text, t.title])),
    ...oscTags(mark, true).flatMap((t) => [t.text, t.title]),
    '✓ Lights: OSC sent to Lighting desk', '✓ Take: Winner moment, 1 of 1 on air, 2 of 2 sent to devices', 'Everything in Break is on air. 0 takes it off.', 'nothing on air',
  ];
  for (const text of words) {
    assert.equal(said(text), text);
    assert.doesNotMatch(practiceWords(text).replaceAll('would not be sent', ''), /on air|\bsent\b|sending/i, text);
  }
  assert.equal(practiceWords('2 OF 3 ON AIR'), '2 OF 3 PLAYING');
  assert.equal(practiceWords('SENT 14:02:31'), 'TRIED');
  assert.equal(practiceWords('Take of Lights was not sent: Lighting desk has no address yet.'), 'Take of Lights would not be sent: Lighting desk has no address yet.');
  assert.equal(practiceWords('✓ Lights: OSC sent to Lighting desk'), '✓ Lights: OSC tried on Lighting desk');
  // Nothing answered and nothing was pressed.
  assert.equal(practiceWords('✓ Marker: 10.0.0.6:8080 answered 200'), '✓ Marker: tried on 10.0.0.6:8080');
  assert.equal(practiceWords('Companion pressed "WIDE". It does not say whether the device obeyed.'), 'Companion would press "WIDE".');
  assert.equal(practiceWords('✓ Take: SENT OFF and on air.mov, 2 of 2 on air', ['SENT OFF', 'on air.mov', 'Lights']), '✓ Take: SENT OFF and on air.mov, 2 of 2 up', 'the user\'s own names stay');
});
