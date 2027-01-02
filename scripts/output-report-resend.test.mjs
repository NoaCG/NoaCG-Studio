// guards: src/output/reportResend.ts, src/control/failedSends.ts, src/output/main.ts
//
// A report of an output that was not stored is written again (#5338), with the clock, the timers
// and the database faked. That the page then shows it is e2e/configured/ograf-rundown.spec.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { createReportResend, FIRST_WAIT_MS, LONGEST_WAIT_MS, NEXT_WAIT_MS } = await import('../src/output/reportResend.ts');
const { reportAnswer } = await import('../src/control/failedSends.ts');

/** An output page with its graphics, and a database that answers what `db` says. */
function rig() {
  let t = 0;
  let turns = 0;
  const turn = () => (turns += 1);
  let timers = [];
  const page = {
    db: 'stored', // or 'busy', 'unanswered', 'refused', or 'hang': the test answers it
    may: new Set(), // graphics that may not report now
    state: new Map(), // what each graphic holds
    ran: new Map(),
    wrote: [], // [time, graphic, state]
    stored: new Map(), // the database
    hung: [],
  };
  const flush = async () => { for (let i = 0; i < 6; i += 1) await null; };
  const write = (graphic) => {
    if (page.may.has(graphic)) return false;
    const state = page.state.get(graphic);
    page.wrote.push([t, graphic, state]);
    let answer;
    if (page.db === 'hang') answer = new Promise((done) => page.hung.push((said) => { if (said === 'stored') page.stored.set(graphic, state); done(said); return flush(); }));
    else {
      if (page.db === 'stored') page.stored.set(graphic, state);
      answer = Promise.resolve(page.db);
    }
    resend.sent(graphic, page.ran.get(graphic) ?? 0, answer);
    return true;
  };
  const resend = createReportResend({
    write,
    turn,
    later: (run, ms) => void timers.push({ at: t + ms, run }),
    random: () => 0.5,
  });
  /** A read of the log that reaches its end; `ask` leaves it out, and answers with what ends it. */
  const ask = () => { const asked = turn(); resend.reading(); return () => resend.level(asked); };
  const read = () => ask()();
  const join = () => resend.joined(turn());
  join();
  read();
  return {
    page, resend, read, ask, join,
    /** The graphic changes, and the page writes its ordinary report. */
    change: async (graphic, state, ran = 1) => { page.state.set(graphic, state); page.ran.set(graphic, ran); write(graphic); await flush(); },
    pass: async (ms) => {
      const end = t + ms;
      for (;;) {
        const due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((x) => x !== due);
        t = due.at;
        due.run();
        await flush();
      }
      t = end;
    },
    timers: () => timers.length,
  };
}

test('a stored report is followed by nothing', async () => {
  const r = rig();
  await r.change('Poll', 'on');
  assert.equal(r.timers(), 0);
  await r.pass(600_000);
  assert.deepEqual(r.page.wrote, [[0, 'Poll', 'on']]);
});

test('a refused report is written again two seconds later', async () => {
  const r = rig();
  r.page.db = 'busy';
  await r.change('Poll', 'refused the Take');
  r.page.db = 'stored';
  await r.pass(600_000);
  assert.deepEqual(r.page.wrote.map((w) => w[0]), [0, FIRST_WAIT_MS]);
  assert.equal(r.page.stored.get('Poll'), 'refused the Take');
});

test('a report the database will never take is not written again', async () => {
  const r = rig();
  r.page.db = 'refused';
  await r.change('Poll', 'on');
  await r.pass(600_000);
  assert.equal(r.page.wrote.length, 1);
});

test('what is written again is what the page holds then, and a change that reports itself leaves nothing to write again', async () => {
  const r = rig();
  r.page.db = 'busy';
  await r.change('Poll', 'step 1');
  r.page.state.set('Poll', 'step 2');
  r.page.db = 'stored';
  await r.pass(FIRST_WAIT_MS);
  assert.deepEqual(r.page.wrote.map((w) => w[2]), ['step 1', 'step 2']);

  r.page.db = 'busy';
  await r.change('Poll', 'step 3');
  r.page.db = 'stored';
  await r.pass(500);
  await r.change('Poll', 'off');
  await r.pass(600_000);
  assert.deepEqual(r.page.wrote.map((w) => w[2]), ['step 1', 'step 2', 'step 3', 'off']);
});

test('an older report that fails after a newer one was stored is left alone', async () => {
  const r = rig();
  r.page.db = 'hang';
  await r.change('Poll', 'on');
  r.page.db = 'stored';
  await r.change('Poll', 'off');
  await r.page.hung[0]('unanswered');
  r.read();
  await r.pass(600_000);
  assert.equal(r.page.wrote.length, 2);
  assert.equal(r.page.stored.get('Poll'), 'off');
});

test('a database that is down gets one request at a time, further and further apart, and every graphic once it is back', async () => {
  const r = rig();
  r.page.db = 'busy';
  const names = Array.from({ length: 40 }, (_, i) => `G${i}`);
  for (const name of names) await r.change(name, 'on');
  await r.pass(119_000);
  const times = r.page.wrote.slice(40).map((w) => w[0]);
  assert.deepEqual(times.map((at, i) => at - (times[i - 1] ?? 0)), [2_000, 4_000, 8_000, 16_000, LONGEST_WAIT_MS, LONGEST_WAIT_MS]);
  // A day of it: two a minute, after four in the first half minute.
  await r.pass(86_400_000);
  assert.equal(r.page.wrote.length - 40, 4 + Math.floor((119_000 + 86_400_000 - 30_000) / LONGEST_WAIT_MS));
  assert.equal(r.timers(), 1);
  r.page.db = 'stored';
  const before = r.page.wrote.length;
  await r.pass(LONGEST_WAIT_MS + 39 * NEXT_WAIT_MS);
  assert.equal(r.page.wrote.length - before, 40);
  assert.deepEqual([...r.page.stored.keys()].sort(), [...names].sort());
  assert.equal(r.timers(), 0);
});

test('nothing else is asked while one is without an answer', async () => {
  const r = rig();
  r.page.db = 'busy';
  await r.change('A', 'on');
  await r.change('B', 'on');
  r.page.db = 'hang';
  await r.pass(75_000);
  assert.equal(r.page.wrote.length, 3);
  await r.page.hung[0]('unanswered');
  r.read();
  r.page.db = 'stored';
  await r.pass(60_000);
  assert.deepEqual([...r.page.stored.keys()].sort(), ['A', 'B']);
});

test('an output back from a broken connection writes nothing before it has read the log since', async () => {
  const r = rig();
  r.page.db = 'unanswered';
  await r.pass(1_000);
  await r.change('Poll', 'cue 1', 5);
  r.page.db = 'stored';
  // It read the log before the failure, and is reading now.
  await r.pass(20_000);
  const end = r.ask();
  await r.pass(20_000);
  assert.equal(r.page.wrote.length, 1);
  // The read brought the Take it missed.
  r.page.state.set('Poll', 'cue 2');
  end();
  await r.pass(10_000);
  assert.deepEqual(r.page.wrote.map((w) => w[2]), ['cue 1', 'cue 2']);
});

test('an output whose live channel was down writes nothing again until it has read the log since it joined', async () => {
  const r = rig();
  r.page.db = 'busy';
  await r.change('Poll', 'on');
  r.page.db = 'stored';
  r.resend.joined(null);
  await r.pass(600_000);
  // It polls the log meanwhile, and that read is still out when the channel joins.
  r.read();
  const end = r.ask();
  await r.pass(60_000);
  r.join();
  end();
  await r.pass(60_000);
  assert.equal(r.page.wrote.length, 1);
  r.read();
  await r.pass(LONGEST_WAIT_MS);
  assert.equal(r.page.wrote.length, 2);
});

test('another output\'s report from as far in the log stands, whether it comes before or after the failure', async () => {
  for (const first of [true, false]) {
    const r = rig();
    r.page.db = 'hang';
    await r.change('Poll', 'on', 7);
    if (first) r.resend.heard('Poll', 7);
    await r.page.hung[0]('busy');
    if (!first) r.resend.heard('Poll', 8);
    await r.pass(600_000);
    assert.equal(r.page.wrote.length, 1);
  }
  // One from before it does not.
  const r = rig();
  r.page.db = 'busy';
  await r.change('Poll', 'on', 7);
  r.resend.heard('Poll', 6);
  r.page.db = 'stored';
  await r.pass(600_000);
  assert.equal(r.page.wrote.length, 2);
});

test('a change written while a resend is out is written once more after both, whichever is stored last', async () => {
  for (const order of [[0, 1], [1, 0]]) {
    const r = rig();
    r.page.db = 'busy';
    await r.change('Poll', 'on');
    r.page.db = 'hang';
    await r.pass(FIRST_WAIT_MS);
    await r.change('Poll', 'off', 2);
    for (const i of order) await r.page.hung[i]('stored');
    r.page.db = 'stored';
    await r.pass(600_000);
    assert.equal(r.page.stored.get('Poll'), 'off');
    assert.equal(r.page.wrote.length, 4);
  }
});

test('that one goes out though another output reported the change meanwhile', async () => {
  const r = rig();
  r.page.db = 'busy';
  await r.change('Poll', 'on', 5);
  r.page.db = 'hang';
  await r.pass(FIRST_WAIT_MS);
  await r.change('Poll', 'off', 6);
  await r.page.hung[1]('stored');
  r.resend.heard('Poll', 6);
  await r.page.hung[0]('stored'); // the older one, last
  assert.equal(r.page.stored.get('Poll'), 'on');
  r.page.db = 'stored';
  await r.pass(600_000);
  assert.equal(r.page.stored.get('Poll'), 'off');
});

test('a lost answer holds back every report until the log is read again, whichever report it was for', async () => {
  const r = rig();
  r.page.db = 'busy';
  await r.change('Poll', 'on');
  await r.change('Clock', 'on');
  r.page.db = 'hang';
  await r.pass(FIRST_WAIT_MS);
  await r.change('Poll', 'off', 2);
  await r.page.hung[1]('stored');
  await r.page.hung[0]('unanswered'); // the resend, no longer the newest of its graphic
  r.page.db = 'stored';
  const before = r.page.wrote.length;
  await r.pass(600_000);
  assert.equal(r.page.wrote.length, before);
  r.read();
  await r.pass(600_000);
  assert.deepEqual(r.page.wrote.slice(before).map(([, graphic, state]) => [graphic, state]).sort(), [['Clock', 'on'], ['Poll', 'off']]);
});

test('a graphic whose report cannot be built holds up no other', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const r = rig();
  r.page.db = 'busy';
  await r.change('Broken', 'on');
  await r.change('Fine', 'on');
  r.page.db = 'stored';
  const has = r.page.may.has;
  r.page.may.has = (graphic) => { if (graphic === 'Broken') throw new Error('no report'); return has.call(r.page.may, graphic); };
  await r.pass(60_000);
  assert.deepEqual([...r.page.stored.keys()], ['Fine']);
  assert.equal(r.timers(), 1);
});

test('a graphic that may not report now waits, and holds up no other', async () => {
  const r = rig();
  r.page.db = 'busy';
  await r.change('Held', 'on');
  await r.change('Free', 'on');
  r.page.db = 'stored';
  r.page.may.add('Held');
  await r.pass(60_000);
  assert.deepEqual([...r.page.stored.keys()], ['Free']);
  r.page.may.delete('Held');
  await r.pass(FIRST_WAIT_MS);
  assert.deepEqual([...r.page.stored.keys()], ['Free', 'Held']);
});

test('a graphic removed or a production republished while its report waits, or is out, is left alone', async () => {
  for (const end of [(r) => r.resend.forget('Poll'), (r) => r.resend.reset()]) {
    for (const out of [false, true]) {
      const r = rig();
      r.page.db = out ? 'hang' : 'busy';
      await r.change('Poll', 'on');
      end(r);
      if (out) await r.page.hung[0]('busy');
      await r.pass(600_000);
      assert.equal(r.page.wrote.length, 1);
    }
  }
});

test('an answer is passing only when the same report may be taken later', () => {
  const said = (code, status) => reportAnswer({ message: '', code }, status);
  assert.equal(reportAnswer(null, 204), 'stored');
  for (const code of ['55P03', '57014', '23514', '40001', '40P01', '53300']) assert.equal(said(code, 500), 'busy');
  for (const code of ['PGRST000', 'PGRST003', '', undefined]) assert.equal(said(code, 503), 'unanswered');
  assert.equal(said('', 0), 'unanswered');
  assert.equal(said(undefined, 429), 'unanswered');
  for (const [code, status] of [['42501', 403], ['P0001', 400], ['PGRST202', 404], ['22023', 400]]) assert.equal(said(code, status), 'refused');
});

test('the output page wires it as these tests do', () => {
  const main = readFileSync(new URL('../src/output/main.ts', import.meta.url), 'utf8');
  const removed = main.slice(main.indexOf('onRemoved: (graphic) => {'), main.indexOf('changed: () => preparer.refresh()'));
  assert.match(removed, /resend\.forget\(graphic\);/);
  const republished = main.slice(main.indexOf('onEpoch: (epoch, reset) => {'), main.indexOf('republished: following the new log'));
  assert.match(republished, /if \(!reset\) return;[\s\S]*resend\.reset\(\);/);
  // A change on its way carries the report itself; a graphic that may not report waits.
  assert.match(main, /write: \(graphic\) => !changedReports\.has\(graphic\) && reportable\(graphic\) && writeReport\(graphic, true\),/);
  // Another output's word only, and only of the log this page follows.
  assert.match(main, /run\.o !== identity\.id && run\.e === epochTag\(followEpoch\)\) resend\.heard\(row\.graphic, ranFor\(run, row\.graphic\)\);/);
  assert.match(main, /logJoined = status === 'SUBSCRIBED';\s*resend\.joined\(logJoined \? joinedAt : null\);/);
});
