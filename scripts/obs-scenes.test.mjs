// guards: src/model/obsScenes.ts, src/output/sceneScope.ts, src/control/readiness.ts, src/control/livePath.ts, src/control/presenceGate.ts, src/output/obsRoad.ts
//
// OBS SCENES, THE SCENE LINK (docs/work-specs/obs-scenes/spec.md OS1a, R1 to R12): which graphics a
// scene is, what a scene link builds from a payload, the READY issue of a link whose scene is
// unknown, and the Presence word a scene link carries from OBS's own events. Pure, in Node.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { obsScenesOf, sceneLink } = await import('../src/model/obsScenes.ts');
const { sceneParam, scopePayload, keepLookFiles, obsEvent, obsState, createObsReport } = await import('../src/output/sceneScope.ts');
const { createPresenceGate } = await import('../src/control/presenceGate.ts');
const { outputReadiness, outputStateWords, readOutputReady } = await import('../src/control/readiness.ts');
const { createPositions, POSITIONS_MAX, readLiveEntry, readScenePosition, withPosition } = await import('../src/control/livePath.ts');
const { createObsRoad } = await import('../src/output/obsRoad.ts');

const pool = (id, name) => ({ id, name, template: {} });
const cue = (id, sourceId, folderId) => ({ id, sourceId, label: id, values: {}, ...(folderId ? { folderId } : {}) });

/** Three scenes of two graphics each, a plain folder, a hand cue and a server cue. */
function production(over = {}) {
  return {
    obsScenes: true,
    graphics: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'Hand'].map((n) => pool(`p-${n}`, n)),
    folders: [
      { id: 'scA', name: 'Gameplay', mode: 'manual', obsScene: true },
      { id: 'scB', name: 'Desk', mode: 'manual', obsScene: true },
      { id: 'scC', name: 'Break', mode: 'manual', obsScene: true },
      { id: 'plain', name: 'Plain', mode: 'manual' },
    ],
    cues: [
      cue('a1', 'p-A1', 'scA'),
      cue('a2', 'p-A2', 'scA'),
      // A second cue of a graphic already in the scene names it once.
      cue('a1b', 'p-A1', 'scA'),
      { ...cue('srv', 'item1', 'scA'), source: 'playout' },
      cue('b1', 'p-B1', 'scB'),
      cue('b2', 'p-B2', 'scB'),
      cue('c1', 'p-C1', 'scC'),
      cue('c2', 'p-C2', 'scC'),
      cue('h', 'p-Hand', 'plain'),
    ],
    ...over,
  };
}

test('R1, R3: each scene folder is a scene of its own graphics, in rundown order, once each', () => {
  assert.deepEqual(obsScenesOf(production()), [
    { id: 'scA', name: 'Gameplay', graphics: ['A1', 'A2'] },
    { id: 'scB', name: 'Desk', graphics: ['B1', 'B2'] },
    { id: 'scC', name: 'Break', graphics: ['C1', 'C2'] },
  ]);
  // Renaming the folder keeps its id, so the link keeps working.
  const renamed = production();
  renamed.folders[0].name = 'Game';
  assert.equal(obsScenesOf(renamed)[0].id, 'scA');
  // A scene made empty (#3382) is a scene with nothing yet, after the others, so its link can be
  // set up in OBS before its graphics exist. An unmarked folder no cue names is still none.
  const empty = production();
  empty.folders.push({ id: 'scE', name: 'Later', mode: 'manual', obsScene: true, empty: true }, { id: 'scGone', name: 'Gone', mode: 'manual', obsScene: true });
  assert.deepEqual(obsScenesOf(empty).map((s) => [s.id, s.graphics]), [['scA', ['A1', 'A2']], ['scB', ['B1', 'B2']], ['scC', ['C1', 'C2']], ['scE', []]]);
});

test('R2, R3, R10: with the switch off there are no scenes, and the flags are kept for later', () => {
  const off = production({ obsScenes: undefined });
  assert.deepEqual(obsScenesOf(off), []);
  assert.equal(off.folders[0].obsScene, true);
  // No folder flagged: no scenes either, so the payload is exactly today's.
  assert.deepEqual(obsScenesOf(production({ folders: production().folders.map((f) => ({ ...f, obsScene: undefined })) })), []);
});

test('the scene link is the output link with &scene=<id>', () => {
  assert.equal(sceneLink('https://noacg.studio/output?production=abc', 'scA'), 'https://noacg.studio/output?production=abc&scene=scA');
  assert.equal(sceneParam('?production=abc&scene=scA'), 'scA');
  assert.equal(sceneParam('?production=abc'), null);
  // An empty or odd id is still a scene link, never the whole production.
  assert.equal(sceneParam('?production=abc&scene='), '');
});

/** A published payload of that production: every graphic, its cues, the scenes. */
function payload(scenes = obsScenesOf(production())) {
  const keys = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'Hand'];
  return {
    v: 1,
    resolution: { width: 1920, height: 1080, label: '1080p' },
    graphics: keys.map((key) => ({ key, html: '', css: '', js: '', assets: [], resolution: { width: 1280, height: 720 }, fps: 50 })),
    cues: keys.map((k) => ({ id: k.toLowerCase(), graphic: k, label: k, values: {} })),
    ver: { n: 3, at: '', h: 'hh', g: Object.fromEntries(keys.map((k) => [k, `d-${k}`])) },
    ...(scenes.length ? { scenes } : {}),
  };
}

test('AC-1, R5: a scene link builds two graphics of its scene; the ordinary link is untouched', () => {
  for (const [id, keys] of [['scA', ['A1', 'A2']], ['scB', ['B1', 'B2']], ['scC', ['C1', 'C2']]]) {
    const scope = scopePayload(payload(), id);
    assert.equal(scope.known, true);
    assert.deepEqual(scope.payload.graphics.map((g) => g.key), keys);
    assert.deepEqual(scope.payload.cues.map((c) => c.graphic), keys);
    assert.deepEqual([...scope.keys], keys);
    assert.equal(scope.faces.size, 0);
    // The stage keeps the production's resolution and the one version stamp.
    assert.deepEqual(scope.payload.resolution, payload().resolution);
    assert.deepEqual(scope.payload.ver, payload().ver);
  }
});

test('AC-1, R5: an unknown, deleted, malformed or switched-off scene builds nothing, never the whole production', () => {
  for (const [p, id] of [
    [payload(), 'nope'],
    [payload(), ''],
    [payload(), 'a/../b'],
    [payload(obsScenesOf(production()).filter((s) => s.id !== 'scB')), 'scB'],
    [payload([]), 'scA'],
  ]) {
    const scope = scopePayload(p, id);
    assert.equal(scope.known, false, `${id} is not known`);
    assert.deepEqual(scope.payload.graphics, []);
    assert.deepEqual(scope.payload.cues, []);
    assert.equal(scope.keys.size, 0);
  }
});

test('a production face shipped with a graphic of another scene is still found by the scene link', () => {
  const p = payload();
  p.graphics[0] = { ...p.graphics[0], assets: [{ path: 'fonts/house.woff2', data: 'data:font/woff2;base64,AA' }, { path: 'img/logo.png', data: 'data:image/png;base64,AA' }] };
  const scope = scopePayload(p, 'scB');
  assert.deepEqual([...scope.faces], [['fonts/house.woff2', 'data:font/woff2;base64,AA']]);
  // The scene's own graphics keep their own files; nothing else of another graphic is held.
  assert.equal(scopePayload(p, 'scA').faces.size, 0);
});

test('the production look\'s files are kept from every version, whichever graphic or scene carries them (#4758)', () => {
  const p = (assets) => { const x = payload(); x.graphics[0] = { ...x.graphics[0], assets }; return x; };
  const held = new Map();
  keepLookFiles(held, p([{ path: 'images/look/a/mark.png', data: 'A' }, { path: 'fonts/look/a/face.woff2', data: 'F' }, { path: 'images/own.png', data: 'O' }]));
  assert.deepEqual([...held.keys()], ['images/look/a/mark.png', 'fonts/look/a/face.woff2'], 'the look\'s own, never a graphic\'s');
  // Replaced: the graphic on air may still wear the old one.
  keepLookFiles(held, p([{ path: 'images/look/b/mark.png', data: 'B' }]));
  assert.equal(held.get('images/look/a/mark.png'), 'A');
  for (let i = 0; i < 20; i++) keepLookFiles(held, p([{ path: 'images/look/b/mark.png', data: 'B' }, { path: `images/look/n${i}/mark.png`, data: 'N' }]));
  assert.equal(held.size, 8, 'bounded');
  assert.equal(held.get('images/look/b/mark.png'), 'B', 'and what the newest version carries is never the one let go');
  // An imported package is not composed, so a file at such a path in it is its own.
  const pkg = payload();
  pkg.graphics[0] = { ...pkg.graphics[0], ograf: { revision: 'r' }, assets: [{ path: 'images/look/z/mark.png', data: 'Z' }] };
  keepLookFiles(held, pkg);
  assert.equal(held.has('images/look/z/mark.png'), false);
});

test('AC-1, R6: a graphic removed from the scene leaves its scope at the next publish', () => {
  const before = scopePayload(payload(), 'scA');
  const moved = production();
  moved.cues = moved.cues.map((c) => (c.id === 'a2' ? { ...c, folderId: 'plain' } : c));
  const after = scopePayload(payload(obsScenesOf(moved)), 'scA');
  assert.deepEqual([...before.keys], ['A1', 'A2']);
  assert.deepEqual([...after.keys], ['A1']);
  assert.deepEqual(after.payload.graphics.map((g) => g.key), ['A1']);
});

test('R8: READY of a link whose scene is unknown is not ready, in words, and survives the wire', () => {
  const ready = outputReadiness({ graphics: [], checks: new Map(), version: { n: 3, h: 'hh' }, unknownScene: 'nope' });
  assert.deepEqual(ready.is, [{ k: 'scene', g: 'Scene link', d: 'nope' }]);
  assert.match(outputStateWords(ready), /^Not ready: Scene link \(no such OBS scene\)/);
  assert.deepEqual(readOutputReady(JSON.parse(JSON.stringify(ready))).is, ready.is);
  // A known scene, or the ordinary link, says nothing of the kind.
  assert.deepEqual(outputReadiness({ graphics: [], checks: new Map(), version: null }).is, []);
});

test('R8: OBS events say where the source is; unknown before the first; the last program scene', () => {
  // OBS's own order (docs/OBS_ON_A_REAL_HOST.md §5), each event at a time in ms.
  let t = 0;
  let where = {};
  const hear = (event, after = 50) => {
    t += after;
    where = obsEvent(where, event, t);
  };
  assert.equal(obsState(where), undefined);
  // Onto program: visible, active, then the scene's name.
  hear({ type: 'visible', on: true });
  assert.equal(obsState(where), 'preview');
  hear({ type: 'active', on: true });
  hear({ type: 'scene', name: 'Gameplay' });
  assert.equal(obsState(where), 'program');
  assert.equal(where.last, 'Gameplay');
  // A cut away, much later: the new scene's name first, then visible and active false. The source
  // never aired in Desk, so its last program scene stays Gameplay.
  hear({ type: 'scene', name: 'Desk' }, 60_000);
  assert.equal(where.last, 'Gameplay');
  hear({ type: 'visible', on: false });
  hear({ type: 'active', on: false });
  assert.equal(obsState(where), 'hidden');
  assert.equal(where.last, 'Gameplay');
  // Back on program in another scene holding it.
  hear({ type: 'visible', on: true }, 5000);
  hear({ type: 'active', on: true });
  hear({ type: 'scene', name: 'Replay' });
  assert.equal(where.last, 'Replay');
  // Shown inside the scene already on program, no name following, then cut away later.
  hear({ type: 'active', on: false }, 5000);
  hear({ type: 'active', on: true }, 5000);
  assert.equal(where.last, 'Replay');
  hear({ type: 'scene', name: 'Break' }, 30_000);
  assert.equal(where.last, 'Replay');
});

/** Scene links on one fake clock, each a page with its own Presence gate, as in OBS: what each
 *  page's Presence entry said, and when it went out, is what the dock and the panel read. */
function obsRig() {
  let clock = 1_000_000;
  let timers = [];
  const setTimer = (run, ms) => {
    const t = { at: clock + ms, run };
    timers.push(t);
    return t;
  };
  const clearTimer = (t) => {
    timers = timers.filter((x) => x !== t);
  };
  const advance = (ms) => {
    const until = clock + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > until) break;
      timers.shift();
      clock = next.at;
      next.run();
    }
    clock = until;
  };
  const link = () => {
    const gate = createPresenceGate({ now: () => clock, setTimer, clearTimer });
    const sent = [];
    let last = '';
    // livePath.ts `track`: the entry as it is when the gate lets the call through; the same entry
    // twice is not sent.
    const track = () => {
      const w = report.where();
      const key = JSON.stringify([obsState(w), w.last, w.seen]);
      if (key === last) return false;
      last = key;
      sent.push({ at: clock, obs: obsState(w) ?? 'unknown', seen: w.seen ?? [] });
      return true;
    };
    const report = createObsReport({ now: () => clock, touch: (urgent) => gate.request('live', track, urgent), setTimer, clearTimer });
    // The join announces at once.
    gate.request('live', () => {
      sent.push({ at: clock, obs: 'unknown', seen: [] });
      return true;
    });
    const obs = (...events) => events.forEach((e) => report.heard(e));
    return { sent, obs, said: () => sent.at(-1)?.obs, seen: () => report.where().seen };
  };
  return { link, advance, now: () => clock };
}

const arrive = (name) => [{ type: 'visible', on: true }, { type: 'active', on: true }, { type: 'scene', name }];
const leave = (name) => [{ type: 'scene', name }, { type: 'visible', on: false }, { type: 'active', on: false }];

test('#3364: a plain cut with Studio Mode off reaches Presence at once, as Program, with no Preview on the way', () => {
  const { link, advance, now } = obsRig();
  const desk = link();
  const game = link();
  // Desk on program; the Gameplay link is in a scene OBS is not showing, and hears only the name.
  desk.obs(...arrive('Desk'));
  game.obs({ type: 'scene', name: 'Desk' });
  // Past the join's Presence window: links in OBS have been loaded a while.
  advance(31_000);
  assert.equal(desk.said(), 'program');
  const cuts = [
    ['Gameplay', game, desk],
    ['Desk', desk, game],
    ['Gameplay', game, desk],
  ];
  for (const [name, to, from] of cuts) {
    // Three seconds after the last report: inside the old 10 s spacing. (Three cuts each way in
    // 30 s is what the Presence budget carries at once; the storm below is past it.)
    advance(3_000);
    const at = now();
    const before = to.sent.length;
    // OBS's order (docs/OBS_ON_A_REAL_HOST.md §3): coming on, visible, active, then the name; going
    // off, the name, then visible and active false, at the end of a 300 ms fade.
    to.obs(...arrive(name));
    from.obs({ type: 'scene', name });
    advance(300);
    from.obs({ type: 'visible', on: false }, { type: 'active', on: false });
    advance(50);
    assert.equal(to.said(), 'program', `${name} reads Program at once`);
    assert.equal(from.said(), 'hidden', `the scene cut away from reads hidden at once`);
    assert.ok(to.sent.slice(before).every((r) => r.obs === 'program'), `no Preview on the way: ${JSON.stringify(to.sent.slice(before))}`);
    assert.ok(to.sent.findLast((r) => r.obs === 'program').at - at <= 50);
  }
  // The walk-through ticks only the scene each link is in, once the budget allows.
  advance(40_000);
  assert.deepEqual(desk.sent.at(-1).seen, ['Desk']);
  assert.deepEqual(game.sent.at(-1).seen, ['Gameplay']);
});

test('#3364: Studio Mode preview, alone, still reads Preview, and a cut storm never breaks the Presence budget', () => {
  const { link, advance } = obsRig();
  const game = link();
  advance(500);
  game.obs({ type: 'visible', on: true });
  advance(200);
  assert.equal(game.said(), 'preview');
  // Twenty cuts a second apart: never more than three calls in any 30 s, and the last state wins.
  for (let i = 0; i < 20; i++) {
    game.obs(...(i % 2 === 0 ? arrive('Gameplay') : leave('Desk')));
    advance(1_000);
  }
  advance(40_000);
  for (const first of game.sent) assert.ok(game.sent.filter((c) => c.at >= first.at && c.at < first.at + 30_000).length <= 3);
  assert.equal(game.said(), 'hidden');
});

test('#4761: the page ticks the scene a stinger arrives in a second after it ends, on its own timers', () => {
  for (const length of [2_100, 4_200]) {
    const { link, advance } = obsRig();
    const desk = link();
    desk.obs({ type: 'scene', name: 'Gameplay' });
    advance(60_000);
    desk.obs({ type: 'visible', on: true }, { type: 'active', on: true });
    advance(length);
    desk.obs({ type: 'scene', name: 'Desk' });
    advance(900);
    assert.equal(desk.seen(), undefined, `${length} ms: not before the source has stayed`);
    advance(200);
    assert.deepEqual(desk.seen(), ['Desk'], `${length} ms`);
  }
});

test('#4761: a source shown inside the scene on program is ticked there once no name can follow', () => {
  const { link, advance } = obsRig();
  const logo = link();
  logo.obs({ type: 'scene', name: 'Break' });
  advance(60_000);
  logo.obs({ type: 'visible', on: true }, { type: 'active', on: true });
  advance(4_900);
  assert.equal(logo.seen(), undefined);
  advance(200);
  assert.deepEqual(logo.seen(), ['Break']);
});

/** A page showing the marks and scene links in one OBS, each with its own gate and road: what the
 *  page reads is the Presence entry it last got, under the newest broadcast (livePath.ts). */
function marksRig(send, heardByAll = () => true) {
  let clock = 0;
  let timers = [];
  const setTimer = (run, ms) => {
    const timer = { at: clock + ms, run };
    timers.push(timer);
    return timer;
  };
  const clearTimer = (timer) => void (timers = timers.filter((t) => t !== timer));
  /** Runs the timers due in `ms`, and the promises between them. */
  const advance = async (ms) => {
    const until = clock + ms;
    for (;;) {
      await new Promise((r) => setImmediate(r));
      timers.sort((a, b) => a.at - b.at);
      if (!timers[0] || timers[0].at > until) break;
      const next = timers.shift();
      clock = next.at;
      next.run();
    }
    clock = until;
  };
  const link = (id) => {
    const gate = createPresenceGate({ now: () => clock, setTimer, clearTimer });
    const calls = [];
    let entry = { kind: 'output', id, scene: { id: `s-${id}`, known: true, l: 'one', n: 0 } };
    const positions = createPositions();
    let ran = 0;
    let last = '';
    const track = () => {
      const obs = obsState(report.where());
      const next = { kind: 'output', id, ran, scene: { id: `s-${id}`, known: true, ...(obs ? { obs } : {}), l: 'one', n: report.changes() } };
      if (JSON.stringify(next) === last) return false;
      last = JSON.stringify(next);
      entry = next;
      calls.push(clock);
      return true;
    };
    const touch = (urgent) => gate.request('live', track, urgent);
    const road = createObsRoad({
      send: () => {
        const frame = { id, scene: `s-${id}`, obs: obsState(report.where()), l: 'one', n: report.changes() };
        return send({ clock, setTimer }).then((answer) => {
          if (answer === 'ok') positions.hear(frame);
          return answer;
        });
      },
      touch, heardByAll, now: () => clock, setTimer, clearTimer,
    });
    const report = createObsReport({ now: () => clock, touch: (urgent) => (urgent ? road.changed() : touch(false)), setTimer, clearTimer });
    touch(false);
    return {
      obs: (...events) => events.forEach((e) => report.heard(e)),
      mark: () => positions.over(entry).scene.obs,
      presence: () => entry.scene.obs,
      ran: () => entry.ran ?? 0,
      run: () => { ran += 1; touch(false); },
      calls,
    };
  };
  return { link, advance };
}
const answered = (answer, ms) => ({ setTimer }) => new Promise((resolve) => setTimer(() => resolve(answer), ms));

test('nine cuts in 15 s: each mark follows within half a second, and a command run after them is confirmed in 10 s', async () => {
  const { link, advance } = marksRig(answered('ok', 150));
  const links = { Desk: link('desk'), Interview: link('interview'), Scores: link('scores') };
  links.Desk.obs(...arrive('Desk'));
  await advance(40_000);
  let on = 'Desk';
  for (const to of ['Interview', 'Scores', 'Desk', 'Interview', 'Scores', 'Desk', 'Interview', 'Scores', 'Desk']) {
    links[to].obs(...arrive(to));
    links[on].obs(...leave(to));
    on = to;
    await advance(500);
    for (const [name, l] of Object.entries(links)) assert.equal(l.mark() === 'program', name === to, `${name} after the cut to ${to}`);
    await advance(1_200);
  }
  links.Desk.run();
  await advance(10_000);
  assert.equal(links.Desk.ran(), 1, 'the command is confirmed, not held behind the cuts');
  for (const l of Object.values(links)) {
    for (const at of l.calls) assert.ok(l.calls.filter((c) => c >= at && c < at + 30_000).length <= 3, 'the Presence budget holds');
  }
});

test('a server without the function, one that fails and one that never answers: Presence says it at once, as before', async () => {
  for (const [name, send] of [['absent', answered('absent', 100)], ['failed', answered('failed', 100)], ['silent', () => new Promise(() => {})]]) {
    const { link, advance } = marksRig(send);
    const desk = link('desk');
    await advance(31_000);
    desk.obs(...arrive('Desk'));
    await advance(1_000);
    assert.equal(desk.mark(), 'program', name);
    desk.obs(...leave('Scores'));
    await advance(5_000);
    assert.equal(desk.mark(), 'hidden', name);
  }
});

test('a cut storm on a slow server sends one at a time and ends on the last position', async () => {
  let open = 0;
  let most = 0;
  let sent = 0;
  const { link, advance } = marksRig(({ setTimer }) => {
    most = Math.max(most, (open += 1));
    sent += 1;
    return new Promise((resolve) => setTimer(() => { open -= 1; resolve('ok'); }, 900));
  });
  const desk = link('desk');
  for (let i = 0; i < 41; i++) {
    desk.obs(...(i % 2 === 0 ? arrive('Desk') : leave('Scores')));
    await advance(200);
  }
  await advance(2_000);
  assert.equal(most, 1);
  assert.ok(sent <= 12, `${sent} sends`);
  assert.equal(desk.mark(), 'program');
});

test('an operator page from before the broadcast is open: Presence still says a cut at once', async () => {
  const { link, advance } = marksRig(answered('ok', 100), () => false);
  const desk = link('desk');
  await advance(31_000);
  desk.run();
  await advance(1_000);
  desk.obs(...arrive('Desk'));
  await advance(200);
  assert.equal(desk.presence(), 'program');
});

test('a send that never answers with a cut behind it: the cut is sent as soon as the wait ends', async () => {
  let sends = 0;
  const { link, advance } = marksRig(({ setTimer }) => {
    sends += 1;
    return sends === 5 ? new Promise(() => {}) : new Promise((resolve) => setTimer(() => resolve('ok'), 50));
  });
  const desk = link('desk');
  await advance(31_000);
  // Presence's three calls are spent on earlier cuts, so only the road can say the last one soon.
  for (const cut of [arrive('Desk'), leave('Scores'), arrive('Desk'), leave('Scores'), arrive('Desk')]) {
    desk.obs(...cut);
    await advance(500);
  }
  desk.obs(...leave('Scores'));
  await advance(4_000);
  assert.equal(sends, 6);
  assert.equal(desk.mark(), 'hidden');
});

test('a broadcast position counts only as a later change of the same load and scene, and one before its entry waits', () => {
  const read = (scene) => readLiveEntry({ kind: 'output', id: 'o1', scene });
  const entry = read({ id: 'a', known: true, obs: 'hidden', last: 'Desk', l: 'one', n: 5 });
  const at = (n, over) => ({ id: 'o1', scene: 'a', obs: 'program', l: 'one', n, ...over });
  const over = (e, ...frames) => {
    const positions = createPositions();
    frames.forEach((f) => positions.hear(f));
    return positions.over(e);
  };
  assert.deepEqual(over(entry, at(6)).scene, { id: 'a', known: true, obs: 'program', last: 'Desk', l: 'one', n: 6 });
  assert.equal(over(entry, at(5)), entry);
  assert.equal(over(entry, at(6, { scene: 'b' })), entry);
  assert.equal(over(entry), entry);
  assert.equal(over(entry, at(7), at(6, { obs: 'preview' })).scene.obs, 'program', 'a late frame never moves it back');
  // Loaded again under the same id: the last load's frames say nothing, however far it had counted.
  const reloaded = read({ id: 'a', known: true, l: 'two', n: 0 });
  assert.equal(over(reloaded, at(900)), reloaded);
  assert.equal(over(reloaded, at(900), at(1, { l: 'two', obs: 'preview' })).scene.obs, 'preview');
  assert.equal(over(reloaded, at(1, { l: 'two' }), at(901, { obs: 'hidden' })).scene.obs, 'program', 'nor does a late one take the new load\'s place');
  // A link built before the broadcast.
  const old = read({ id: 'a', known: true, obs: 'hidden' });
  assert.equal(over(old, at(6)), old);
  assert.equal(withPosition(old, undefined), old);
  for (const bad of [null, 3, {}, at('1'), at(1, { obs: 'sideways' }), at(1, { l: 4 })]) assert.equal(readScenePosition(bad), null);
  // The list is bounded, the oldest dropped first.
  const positions = createPositions();
  positions.hear(at(6));
  for (let i = 0; i < POSITIONS_MAX; i++) positions.hear(at(1, { id: `p${i}` }));
  assert.equal(positions.over(entry), entry);
});

test('R8: a Presence entry carries the scene report, read back like any other input', () => {
  const entry = readLiveEntry({ kind: 'output', id: 'o1', scene: { id: 'scA', known: true, obs: 'program', last: 'Gameplay' } });
  assert.deepEqual(entry.scene, { id: 'scA', known: true, obs: 'program', last: 'Gameplay' });
  assert.deepEqual(readLiveEntry({ kind: 'output', id: 'o1', scene: { id: 'x', known: false, obs: 'sideways' } }).scene, { id: 'x', known: false });
  assert.equal(readLiveEntry({ kind: 'output', id: 'o1', scene: { id: 3 } }).scene, undefined);
  assert.equal('scene' in readLiveEntry({ kind: 'output', id: 'o1' }), false);
});

test('obs-overlay-default AC-5: a cue in two scenes is published in both, each scene link builds it, and leaving one drops it there only', () => {
  const show = production();
  const a1 = show.cues.find((c) => c.id === 'a1');
  a1.alsoIn = ['scB', 'scC', 'nope', 'scA'];
  const scenes = obsScenesOf(show);
  for (const id of ['scA', 'scB', 'scC']) assert.ok(scenes.find((s) => s.id === id).graphics.includes('A1'), `${id} names A1`);
  // One graphic, one key: every link's Take, Out and update of A1 is the one command for it.
  for (const id of ['scA', 'scB', 'scC']) {
    const scope = scopePayload(payload(scenes), id);
    assert.ok(scope.keys.has('A1'));
    assert.deepEqual(scope.payload.cues.filter((c) => c.graphic === 'A1').map((c) => c.id), ['a1']);
  }
  a1.alsoIn = ['scC'];
  const after = obsScenesOf(show);
  assert.equal(scopePayload(payload(after), 'scB').keys.has('A1'), false, 'out of Desk: its link drops it');
  assert.equal(scopePayload(payload(after), 'scC').keys.has('A1'), true);
  assert.equal(scopePayload(payload(after), 'scA').keys.has('A1'), true, 'its home keeps it');
  // D8: a home that is no longer a scene ends its further memberships; the switch off ends all.
  show.folders.find((f) => f.id === a1.folderId).obsScene = false;
  assert.ok(!obsScenesOf(show).some((s) => s.graphics.includes('A1')));
  assert.deepEqual(obsScenesOf({ ...production(), obsScenes: false }), []);
});
