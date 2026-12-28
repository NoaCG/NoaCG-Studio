// guards: src/components/draw/marks.ts, src/components/draw/pictureLink.ts
//
// DRAW ON A PICTURE (docs/work-specs/draw-on-picture/spec.md): what a stroke becomes (AC-4), and that the
// picture window changes on Take and Marks off alone, says so honestly, and is given back what it held
// after its own reload (AC-1 to AC-3).

import test from 'node:test';
import assert from 'node:assert/strict';

const { addStroke, readStroke, markAt, markLines, moved, pulled } = await import('../src/components/draw/marks.ts');
const { ANSWER_MS, createDrawEnd, createPictureEnd, windowWords } = await import('../src/components/draw/pictureLink.ts');

const YELLOW = '#ffe23d';
// A first real drawing by a finger on a small phone: two open circles and an arrow in two strokes.
const HAND = [
  [[1228, 317], [1190, 322], [1150, 334], [1120, 353], [1106, 380], [1110, 410], [1128, 442], [1154, 468], [1185, 483], [1215, 485], [1245, 475], [1264, 458], [1270, 430], [1267, 400], [1254, 374], [1228, 350]],
  [[1568, 540], [1530, 541], [1496, 551], [1468, 578], [1448, 615], [1440, 655], [1447, 695], [1468, 727], [1500, 746], [1525, 747], [1543, 735], [1553, 700], [1560, 640], [1563, 590], [1562, 556]],
  [[603, 740], [650, 748], [710, 742], [790, 722], [880, 688], [980, 656], [1090, 624], [1190, 588], [1290, 540], [1410, 490], [1480, 450], [1545, 401]],
  [[1460, 386], [1500, 362], [1540, 345], [1564, 343], [1576, 360], [1580, 400], [1583, 454]],
];
const tidy = (strokes, soon = true) => strokes.reduce((marks, s) => addStroke(marks, s, 'tidy', YELLOW, soon), []);

test('a real hand drawing becomes two circles and one arrow that points where the hand did', () => {
  const marks = tidy(HAND);
  assert.deepEqual(marks.map((m) => m.kind), ['ring', 'ring', 'arrow']);
  const arrow = marks[2];
  assert.ok(arrow.head);
  assert.ok(arrow.x1 < 700 && arrow.x2 > 1500, 'tail left, tip right');
});

test('a circle drawn backwards is a circle, a wave stays a free line', () => {
  assert.equal(readStroke([...HAND[0]].reverse(), YELLOW).kind, 'ring');
  const wave = Array.from({ length: 61 }, (_, i) => [400 + i * 9, 540 + Math.sin((i / 60) * 6.283 * 2) * 120]);
  assert.equal(readStroke(wave, YELLOW).kind, 'free');
});

test('a head drawn long after its line is a mark of its own; an arrow drawn from the tip turns round', () => {
  assert.equal(tidy([HAND[2], HAND[3]], false).length, 2);
  const [arrow] = tidy([[...HAND[2]].reverse(), HAND[3]]);
  assert.ok(arrow.x2 > arrow.x1);
});

test('the shortest stroke and one far out of the picture give marks with finite lines', () => {
  for (const tool of ['ring', 'arrow', 'free', 'tidy']) {
    for (const stroke of [[[5, 5], [14, 5]], [[5, 5], [5, 5], [6, 5]], [[100, 100], [-900, 4000], [5000, -20]]]) {
      const [mark] = addStroke([], stroke, tool, YELLOW, false);
      for (const line of markLines(mark)) assert.doesNotMatch(line.d, /NaN|Infinity|undefined/, `${tool}: ${line.d}`);
    }
  }
});

test('a mark is found by its line, moved whole and changed by one end', () => {
  const [ring, arrow] = [...addStroke([], [[500, 500], [600, 500]], 'ring', YELLOW, false), ...addStroke([], [[900, 100], [1200, 100]], 'arrow', YELLOW, false)];
  assert.equal(markAt([ring, arrow], [602, 500], 24), 0);
  assert.equal(markAt([ring, arrow], [1000, 105], 24), 1);
  assert.equal(markAt([ring, arrow], [1500, 900], 24), -1);
  assert.deepEqual([moved(arrow, 10, 20).x2, moved(arrow, 10, 20).y1], [1210, 120]);
  const tip = pulled(arrow, 'tip', 0, 300);
  assert.deepEqual([tip.x1, tip.y1, tip.x2, tip.y2], [900, 100, 1200, 400]);
});

// ── The line between the page and the window ──

const settle = async () => { for (let i = 0; i < 30; i += 1) await null; };

/** A browser's BroadcastChannel: every end but the sender hears a message, later. */
function browser() {
  const ends = new Set();
  return () => {
    const end = {
      onmessage: null,
      postMessage: (data) => { if (ends.has(end)) for (const other of ends) if (other !== end) queueMicrotask(() => ends.has(other) && other.onmessage?.({ data })); },
      close: () => ends.delete(end),
    };
    ends.add(end);
    return end;
  };
}

function rig() {
  const channel = browser();
  const timers = [];
  let clock = 1_000_000;
  const page = (sends = true) => {
    const p = { sends };
    p.end = createDrawEnd({ channel: channel(), sends: () => p.sends, changed: () => {}, now: () => clock, later: (run, ms) => timers.push({ run, ms }) });
    return p;
  };
  const picture = (win, kept = { n: null }) => {
    const w = { painted: [], kept, visible: true, full: true, hold: null, painting: true, frames: [], channel: channel() };
    w.end = createPictureEnd({
      channel: w.channel, win,
      paint: async (p) => { if (w.hold) await w.hold; if (w.broken) throw new Error('decode'); w.painted.push(p); },
      look: () => ({ visible: w.visible, full: w.full }),
      framed: (run) => { w.frames.push(run); if (w.painting) w.frames.splice(0).forEach((f) => queueMicrotask(f)); },
      memory: { read: () => kept.n, write: (n) => { kept.n = n; } },
    });
    return w;
  };
  return { page, picture, timers, tick: (ms) => { clock += ms; }, late: () => timers.splice(0).forEach((t) => t.run()) };
}
const MARKS = addStroke([], [[500, 500], [600, 500]], 'ring', YELLOW, false);
const still = (name) => new Blob([name]);

test('Take puts up the picture and its marks, and until it is answered the page shows what the window holds', async () => {
  const r = rig();
  const page = r.page();
  const win = r.picture('a');
  await settle();
  const file = still('one');
  page.end.take(file, MARKS);
  assert.equal(page.end.view().press, 'waiting');
  await settle();
  assert.equal(page.end.view().press, 'up');
  win.hold = new Promise(() => {});
  page.end.take(still('two'), []);
  await settle();
  assert.equal(await page.end.view().held.still.text(), 'one', 'an unanswered Take: the window still holds the one before');
  r.late();
  assert.equal(await page.end.view().held.still.text(), 'one');
});

test('Marks off keeps the picture and the time of its Take', async () => {
  const r = rig();
  const page = r.page();
  const win = r.picture('a');
  await settle();
  const file = still('one');
  page.end.take(file, MARKS);
  await settle();
  const at = page.end.view().held.at;
  r.tick(5000);
  page.end.marksOff();
  await settle();
  assert.deepEqual(win.painted.map((p) => [p.still, p.marks.length, p.shown]), [[file, 1, true], [file, 1, false]]);
  assert.equal(page.end.view().held.at, at, 'Marks off keeps the time of the Take');
  page.end.marksOff();
  await settle();
  assert.equal(win.painted.length, 2, 'a second Marks off does nothing');
});

test('opening, pinging, reloading and closing the drawing page never change the window', async () => {
  const r = rig();
  const page = r.page();
  const win = r.picture('a');
  await settle();
  page.end.take(still('one'), MARKS);
  await settle();
  page.end.close();
  const again = r.page();
  for (let i = 0; i < 5; i += 1) { again.end.ping(); await settle(); }
  assert.equal(win.painted.length, 1);
  assert.equal(await again.end.view().held.still.text(), 'one', 'the new page knows what the window holds');
  again.end.marksOff();
  await settle();
  assert.equal(win.painted.at(-1).shown, false);
});

test('a reloaded window is given exactly what it held, a new one stays black', async () => {
  const r = rig();
  const page = r.page();
  const kept = { n: null };
  const first = r.picture('a', kept);
  await settle();
  page.end.take(still('one'), MARKS);
  await settle();
  page.end.marksOff();
  await settle();
  first.end.close();
  await settle();
  assert.equal(page.end.view().windows.length, 0);
  const reloaded = r.picture('b', kept);
  await settle();
  assert.deepEqual(reloaded.painted.map((p) => p.shown), [false]);
  const fresh = r.picture('c');
  await settle();
  page.end.ping();
  await settle();
  assert.equal(fresh.painted.length, 0);
  assert.equal(reloaded.painted.length, 1, 'given back once');
});

test('a window that was reloaded with nobody to give it back stays black and says it is empty', async () => {
  const r = rig();
  const win = r.picture('a', { n: 77 });
  const page = r.page();
  await settle();
  assert.equal(win.painted.length, 0);
  assert.equal(page.end.view().held, null);
  assert.equal(page.end.view().windows[0].n, null);
});

test('no answer is never called a success, and a late answer corrects it', async () => {
  const r = rig();
  const page = r.page();
  const win = r.picture('a');
  await settle();
  let release;
  win.hold = new Promise((go) => { release = go; });
  page.end.take(still('one'), []);
  await settle();
  assert.equal(r.timers.at(-1).ms, ANSWER_MS);
  r.late();
  assert.equal(page.end.view().press, 'silent');
  assert.match(windowWords(page.end.view(), true, 'no').join(' '), /did not answer/);
  release();
  await settle();
  assert.equal(page.end.view().press, 'up');
});

test('a picture that cannot be drawn leaves the old one, and the page shows the old one', async () => {
  const r = rig();
  const page = r.page();
  const win = r.picture('a');
  await settle();
  page.end.take(still('one'), []);
  await settle();
  win.broken = true;
  page.end.take(still('two'), []);
  await settle();
  r.late();
  page.end.ping();
  await settle();
  assert.equal(win.painted.length, 1);
  assert.equal(page.end.view().press, 'silent');
  assert.equal(await page.end.view().held.still.text(), 'one');
});

test('two quick Takes end on the later one', async () => {
  const r = rig();
  const page = r.page();
  const win = r.picture('a');
  await settle();
  page.end.take(still('one'), []);
  page.end.take(still('two'), []);
  await settle();
  assert.equal(await win.painted.at(-1).still.text(), 'two');
  assert.equal(page.end.view().press, 'up');
});

test('a covered window is said to be covered, and a picture put up in it is not called done', async () => {
  const r = rig();
  const page = r.page();
  const win = r.picture('a');
  await settle();
  win.visible = false;
  win.painting = false;
  page.end.take(still('one'), []);
  await settle();
  assert.equal(page.end.view().press, 'covered');
  assert.match(windowWords(page.end.view(), true, 'no').join(' '), /may still show the old picture/);
  win.visible = true;
  win.frames.splice(0).forEach((f) => f());
  await settle();
  assert.equal(page.end.view().press, 'up');
  assert.deepEqual(windowWords(page.end.view(), true, 'no'), []);
});

test('a Take lost in the reload of its window is not passed over in silence', async () => {
  const r = rig();
  const page = r.page();
  const kept = { n: null };
  const win = r.picture('a', kept);
  await settle();
  page.end.take(still('one'), []);
  await settle();
  win.hold = new Promise(() => {});
  page.end.take(still('two'), []);
  await settle();
  win.end.close();
  const again = r.picture('b', kept);
  await settle();
  assert.equal(await again.painted[0].still.text(), 'one');
  assert.match(windowWords(page.end.view(), true, 'no').join(' '), /did not answer/);
  page.end.take(still('two'), []);
  await settle();
  assert.equal(page.end.view().press, 'up');
});

test('a window that is called visible but gets no frame is not called up', async () => {
  const r = rig();
  const page = r.page();
  const win = r.picture('a');
  await settle();
  win.painting = false;
  page.end.take(still('one'), []);
  await settle();
  assert.equal(page.end.view().press, 'waiting');
  r.late();
  assert.equal(page.end.view().press, 'covered');
  win.frames.splice(0).forEach((f) => f());
  await settle();
  assert.equal(page.end.view().press, 'up');
});

test('a page that may not send sends nothing', async () => {
  const r = rig();
  const page = r.page(false);
  const win = r.picture('a', { n: 5 });
  await settle();
  page.end.take(still('one'), []);
  page.end.marksOff();
  await settle();
  assert.equal(win.painted.length, 0);
});

test('two windows show the same Take, and a crashed one is gone after its missed answers', async () => {
  const r = rig();
  const page = r.page();
  const [a, b] = [r.picture('a'), r.picture('b')];
  await settle();
  page.end.take(still('one'), MARKS);
  await settle();
  assert.deepEqual([a.painted.length, b.painted.length], [1, 1]);
  assert.match(windowWords(page.end.view(), true, 'no').join(' '), /2 picture windows/);
  // One of the two that is covered, or does not answer, is never hidden by the other.
  b.visible = false;
  b.painting = false;
  page.end.take(still('two'), MARKS);
  await settle();
  assert.equal(page.end.view().press, 'covered');
  assert.match(windowWords(page.end.view(), true, 'no').join(' '), /A picture window is covered/);
  b.visible = true;
  b.painting = true;
  b.broken = true;
  page.end.take(still('three'), MARKS);
  await settle();
  assert.equal(page.end.view().press, 'waiting');
  r.late();
  assert.equal(page.end.view().press, 'silent');
  // A crash says nothing: the window's channel is simply gone, and with it what was said of it.
  b.channel.close();
  for (let i = 0; i < 3; i += 1) { page.end.ping(); await settle(); }
  assert.equal(page.end.view().windows.length, 2, 'a few late answers are forgiven');
  page.end.ping();
  await settle();
  assert.deepEqual(page.end.view().windows.map((w) => w.win), ['a']);
  assert.equal(page.end.view().press, 'up');
});

test('the words say when no window opened and when one was closed', () => {
  const none = { windows: [], held: null, press: 'none' };
  assert.deepEqual(windowWords(none, false, 'no'), []);
  assert.deepEqual(windowWords(none, false, 'waiting'), []);
  assert.match(windowWords(none, false, 'failed')[0], /Allow pop-ups/);
  assert.match(windowWords(none, true, 'no')[0], /closed/);
});
