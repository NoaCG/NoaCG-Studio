// guards: src/control/cueDraft.ts, src/model/cueDraftCommit.ts
//
// The cue being typed (production-page refactor spec §2 and D12, phase 13b): an edit echoes in the
// session's `draft` part at once and is saved once, with the latest text, on a 300 ms idle or when
// flushed; a verb that waits for the flush then reads the draft or the record, never older text;
// the page going saves at once; cancel drops it; the session's end saves what is owed and drops every
// later answer; and what is unsent is judged against what air was sent. Fakes stand in for the
// history's write, the store, the account gate, the timers and the browser's events.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayoutSession } from '../src/control/playoutSession.ts';
import { FLUSH_DELAY_MS, FLUSH_LATEST_MS, PRESS_HOLD_MAX_MS, createCueDraft, editGroup, unsentFields, unsentNow, viewOf } from '../src/control/cueDraft.ts';
import { recoveredCueFields as recoveredWith } from '../src/model/cueDraftCommit.ts';

const OPENER = { id: 'c1', label: 'Opener', note: null, values: { f0: 'Anna Riva', f1: 'Host' } };
const CLOSER = { id: 'c2', label: 'Closer', note: 'last', values: { f0: 'Ben Lund', f1: 'Guest' } };

/** A draft over fakes. `writes` holds every save sent through the history, each answerable with
 *  `answer(true | false)`; `retained` the synchronous saves; `timers` the live timers. */
function harness(commitStore, practice) {
  const session = createPlayoutSession('prod-1');
  const records = new Map([OPENER, CLOSER].map((c) => [c.id, c]));
  const writes = [];
  const retained = [];
  const groups = [];
  const freshCues = [];
  const timers = new Map();
  const listeners = { hide: new Set(), shown: new Set(), flush: new Set(), press: new Set() };
  let nextTimer = 1;
  const h = {
    session,
    records,
    writes,
    retained,
    groups,
    freshCues,
    timers,
    listeners,
    canWrite: true,
    retainOk: true,
    /** The owed-edit record (model/owedCueEdit.ts). */
    owed: null,
    /** Run every live timer, as the clock passing them would. */
    tick() {
      for (const [id, t] of [...timers]) {
        timers.delete(id);
        t.run();
      }
    },
  };
  h.draft = createCueDraft(session, {
    canWrite: () => h.canWrite,
    editing: (group, freshCue) => {
      groups.push(group);
      freshCues.push(freshCue);
    },
    writeCue: (cueId, fields, _recoveredFrom, confirm, commit, laterSaves) => {
      if (h.writeThrows) throw new Error(h.writeThrows);
      return new Promise(resolve => writes.push(Object.defineProperty({
        cueId, fields: structuredClone(fields), ...(commit && { commit }),
        answer: (saved, record) => {
          if (record) confirm?.(record);
          resolve(saved);
        },
      }, 'laterSaves', { value: laterSaves })));
    },
    retainCue: (cueId, fields) => {
      retained.push({ cueId, fields: structuredClone(fields) });
      return h.retainOk;
    },
    record: (cueId) => records.get(cueId),
    commit: commitStore && { unused: stream => h.owed?.commit?.stream !== stream, ...commitStore },
    owed: {
      keep: (edit) => {
        h.owed = structuredClone(edit);
      },
      read: () => h.owed,
      forget: () => {
        h.owed = null;
      },
    },
    practice,
    savesWhileTyping: () => h.savesWhileTyping === true,
    setTimeout: (run, ms) => {
      const id = nextTimer++;
      timers.set(id, { run, ms });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
  });
  h.adapters = {
    onPageHide: (run) => {
      listeners.hide.add(run);
      return () => listeners.hide.delete(run);
    },
    onPageShown: (run) => {
      listeners.shown.add(run);
      return () => listeners.shown.delete(run);
    },
    onFlushAsked: (run) => {
      listeners.flush.add(run);
      return () => listeners.flush.delete(run);
    },
    onSendsFirstPress: (run) => {
      listeners.press.add(run);
      return () => listeners.press.delete(run);
    },
  };
  /** A pointer goes down on a control that sends first (`true`), or comes up (`false`). */
  h.press = (down) => {
    for (const run of listeners.press) run(down);
  };
  return h;
}
const type = (h, cue, field, text) => {
  for (let i = 1; i <= text.length; i += 1) h.draft.edit(cue, { values: { [field]: text.slice(0, i) } });
};
const settle = () => new Promise((resolve) => setImmediate(resolve));
/** Run the live timers set for `ms`, as the clock reaching them would. */
const runTimers = (h, ms) => {
  for (const [id, t] of [...h.timers]) {
    if (t.ms !== ms) continue;
    h.timers.delete(id);
    t.run();
  }
};

test('an edit echoes in the draft part at once, over the record it started from', () => {
  const h = harness();
  assert.equal(h.session.draft.get(), null);
  h.draft.edit(OPENER, { values: { f0: 'Anna R.' } });
  assert.deepEqual(h.session.draft.get(), { cueId: 'c1', label: 'Opener', note: '', values: { f0: 'Anna R.', f1: 'Host' } });
  assert.deepEqual(h.draft.view(OPENER), { cueId: 'c1', label: 'Opener', note: '', values: { f0: 'Anna R.', f1: 'Host' } });
  assert.deepEqual(h.draft.view(CLOSER), { label: 'Closer', note: 'last', values: { f0: 'Ben Lund', f1: 'Guest' } }, 'another cue reads its record');
  assert.equal(h.writes.length, 0, 'nothing is saved per keystroke');
  assert.deepEqual(OPENER.values, { f0: 'Anna Riva', f1: 'Host' }, 'the record is not touched');
});

test('ten keystrokes then a flush save once, with the latest text, through the history', async () => {
  const h = harness();
  type(h, OPENER, 'f0', 'Typed text');
  assert.equal(h.writes.length, 0);
  const flushed = h.draft.flush();
  assert.equal(h.writes.length, 1);
  assert.deepEqual(h.writes[0], { cueId: 'c1', fields: { label: 'Opener', note: null, values: { f0: 'Typed text', f1: 'Host' } }, answer: h.writes[0].answer });
  assert.equal(h.timers.size, 0, 'the idle save is not also owed');
  assert.equal(await Promise.race([flushed.then(() => 'answered'), settle().then(() => 'waiting')]), 'waiting', 'the flush waits for the save');
  assert.equal(await h.draft.flush(), true, 'a second flush owes nothing while the save is out');
  assert.equal(h.writes.length, 1);
  h.writes[0].answer(true);
  assert.equal(await flushed, true);
  assert.equal(h.writes.length, 1, 'written once');
});

test('only a fresh draft reports the cue it started from, even in the same edit group', async () => {
  const h = harness();
  h.draft.edit(OPENER, { values: { f0: 'Typed' } });
  const refused = h.draft.flush();
  h.draft.edit(OPENER, { label: 'Typed label' });
  h.writes[0].answer(false);
  assert.equal(await refused, false);
  h.draft.edit(OPENER, { values: { f0: 'Edited' } });
  const accepted = h.draft.flush();
  h.writes[1].answer(true);
  assert.equal(await accepted, true);

  const liveCue = { ...OPENER, label: 'Typed label', values: { ...OPENER.values, f0: 'Live action' } };
  h.records.set(OPENER.id, liveCue);
  h.draft.edit(liveCue, { values: { f0: 'Fresh edit' } });
  assert.equal(h.groups.at(-1), h.groups.at(-2));
  assert.deepEqual(h.freshCues, [OPENER, null, null, liveCue]);
});

test('the idle save comes 300 ms after the LAST keystroke, once', () => {
  const h = harness();
  assert.equal(FLUSH_DELAY_MS, 300);
  h.draft.edit(OPENER, { values: { f0: 'A' } });
  assert.deepEqual([...h.timers.values()].map((t) => t.ms), [300]);
  h.draft.edit(OPENER, { values: { f0: 'An' } });
  h.draft.edit(OPENER, { values: { f0: 'Ann' } });
  assert.deepEqual([...h.timers.values()].map((t) => t.ms), [300], 'each keystroke restarts the one timer');
  h.tick();
  assert.equal(h.writes.length, 1);
  assert.deepEqual(h.writes[0].fields.values, { f0: 'Ann', f1: 'Host' });
  h.tick();
  assert.equal(h.writes.length, 1, 'no second save');
});

test('a confirmed save drops the draft and the record answers; a refused one keeps it owed', async () => {
  const h = harness();
  h.draft.edit(OPENER, { label: 'Opening' });
  const first = h.draft.flush();
  h.writes[0].answer(false);
  assert.equal(await first, false);
  assert.equal(h.session.draft.get().label, 'Opening', 'a refused save keeps what was typed');
  const second = h.draft.flush();
  assert.equal(h.writes.length, 2, 'and it is owed again');
  // The history hands the store's new record to the page before the store confirms the save.
  h.records.set('c1', { ...OPENER, label: 'Opening' });
  h.writes[1].answer(true);
  assert.equal(await second, true);
  assert.equal(h.session.draft.get(), null);
  assert.equal(h.draft.view(OPENER).label, 'Opening', 'the newest record, not the cue the caller held');
  assert.equal(await h.draft.flush(), true);
  assert.equal(h.writes.length, 2, 'nothing owed after a confirmed save');
});

test('typing during the save keeps the newer draft and owes it', async () => {
  const h = harness();
  h.draft.edit(OPENER, { values: { f0: 'One' } });
  const first = h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: 'Two' } });
  h.writes[0].answer(true);
  await first;
  assert.equal(h.session.draft.get().values.f0, 'Two', 'the answer for "One" does not drop "Two"');
  await Promise.resolve();
  h.draft.flush();
  assert.equal(h.writes.length, 2);
  assert.equal(h.writes[1].fields.values.f0, 'Two');
});

test('Take waits for the flush, then reads what was typed: the draft while the save is out, the record after', async () => {
  // What graphicVerbs' Take does with this module (spec §4.1 R2): `await flush()`, then `view(cue)`.
  const h = harness();
  const take = async () => {
    await h.draft.flush();
    return h.draft.view(OPENER).values.f0;
  };
  h.draft.edit(OPENER, { values: { f0: 'Typed then taken' } });
  const aired = take();
  assert.equal(h.writes.length, 1, 'the Take starts the save at once, not on the idle timer');
  assert.equal(await Promise.race([aired.then(() => 'read'), settle().then(() => 'waiting')]), 'waiting', 'Take reads nothing before the save answers');
  h.records.set('c1', { ...OPENER, values: { f0: 'Typed then taken', f1: 'Host' } });
  h.writes[0].answer(true);
  assert.equal(await aired, 'Typed then taken');

  // A save that fails leaves the draft, and Take still airs the typed text.
  h.draft.edit(OPENER, { values: { f0: 'Typed again' } });
  const again = take();
  h.writes[1].answer(false);
  assert.equal(await again, 'Typed again');
});

test('cancel drops the draft unsaved, and its idle save with it', async () => {
  const h = harness();
  h.draft.edit(OPENER, { values: { f0: 'Nobody sees this' } });
  h.draft.cancel();
  assert.equal(h.session.draft.get(), null);
  assert.equal(h.timers.size, 0);
  assert.equal(await h.draft.flush(), true);
  h.tick();
  assert.equal(h.writes.length + h.retained.length, 0, 'nothing is saved');
  assert.deepEqual(h.draft.view(OPENER).values, { f0: 'Anna Riva', f1: 'Host' });
});

test('an account that may not write starts no draft, and a draft it may not save stays owed', async () => {
  const h = harness();
  h.canWrite = false;
  h.draft.edit(OPENER, { values: { f0: 'Refused' } });
  assert.equal(h.session.draft.get(), null);
  assert.deepEqual(h.groups, [], 'no history group is opened either');
  h.canWrite = true;
  h.draft.edit(OPENER, { values: { f0: 'Held' } });
  h.canWrite = false;
  assert.equal(await h.draft.flush(), true);
  assert.equal(h.writes.length, 0);
  h.canWrite = true;
  h.draft.flush();
  assert.equal(h.writes.length, 1, 'still owed once the account may write');
  assert.equal(h.writes[0].fields.values.f0, 'Held');
});

test('each edit names its history group: one per cue and per thing typed into', () => {
  const h = harness();
  h.draft.edit(OPENER, { values: { f0: 'x' } });
  h.draft.edit(OPENER, { label: 'L' });
  h.draft.edit(OPENER, { note: 'n' });
  h.draft.edit(OPENER, { values: { f1: 'b', f0: 'a' } });
  h.draft.edit(CLOSER, { values: { f0: 'y' } });
  assert.deepEqual(h.groups, ['c1:f0', 'c1:label', 'c1:note', 'c1:f0,f1', 'c2:f0']);
  assert.equal(editGroup('c9', {}), 'c9:');
});

test('a draft of another cue starts from that cue, leaving the earlier one unsaved here', () => {
  const h = harness();
  h.draft.edit(OPENER, { values: { f0: 'First' } });
  h.draft.edit(CLOSER, { note: 'changed' });
  assert.deepEqual(h.session.draft.get(), { cueId: 'c2', label: 'Closer', note: 'changed', values: { f0: 'Ben Lund', f1: 'Guest' } });
  assert.deepEqual(h.draft.view(OPENER).values, { f0: 'Anna Riva', f1: 'Host' });
});

test('the page hiding saves at once, synchronously, without the history, and keeps the draft', async () => {
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Closing' } });
  for (const run of h.listeners.hide) run(true);
  assert.deepEqual(h.retained, [{ cueId: 'c1', fields: { label: 'Opener', note: null, values: { f0: 'Closing', f1: 'Host' } } }]);
  assert.equal(h.writes.length, 0);
  assert.equal(h.session.draft.get().values.f0, 'Closing', 'the editor still shows it');
  for (const run of h.listeners.hide) run(true);
  assert.equal(h.retained.length, 1, 'saved once: nothing is owed after');
  assert.equal(await h.draft.flush(), true);
  assert.equal(h.writes.length, 0);
  stop();
});

test('the page hiding while a save is out through the history saves it at once, once', async () => {
  // Phase 3 check on 92e581a7: the history writes a flushed draft from its queue, a moment later,
  // so a reload in between lost it. The page going saves it synchronously, and only once.
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Out when hidden' } });
  const out = h.draft.flush();
  assert.equal(h.writes.length, 1, 'the save is out');
  for (const run of h.listeners.hide) run(true);
  assert.deepEqual(h.retained.map((r) => r.fields.values.f0), ['Out when hidden']);
  for (const run of h.listeners.hide) run(true);
  assert.equal(h.retained.length, 1, 'saved once');
  h.writes[0].answer(true);
  assert.equal(await out, true);
  for (const run of h.listeners.hide) run(true);
  assert.equal(h.retained.length, 1, 'nothing owed once confirmed');
  stop();
});

test('a save already confirmed is not saved again when the page hides', async () => {
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Confirmed' } });
  const out = h.draft.flush();
  h.writes[0].answer(true);
  await out;
  for (const run of h.listeners.hide) run(true);
  assert.equal(h.retained.length, 0);
  stop();
});

test('P1: the page going records the owed edit, with the text its cue held when the typing started', () => {
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  type(h, OPENER, 'f0', 'Rec');
  for (const run of h.listeners.hide) run(true);
  assert.deepEqual(h.owed, {
    cueId: 'c1',
    bases: [{ label: 'Opener', note: null, values: { f0: 'Anna Riva', f1: 'Host' } }],
    fields: { label: 'Opener', note: null, values: { f0: 'Rec', f1: 'Host' } },
  });
  assert.equal(h.retained.length, 1, 'and saved to the store as before');
  stop();
});

test('P1: a save out through the history is recorded too when the page goes', () => {
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Out' } });
  void h.draft.flush();
  for (const run of h.listeners.hide) run(true);
  assert.equal(h.owed?.fields.values.f0, 'Out');
  assert.deepEqual(h.owed?.bases.map((b) => b.values.f0), ['Anna Riva', 'Out']);
  stop();
});

test('P1: a draft of another cue records that cue and the text it started from', () => {
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'First' } });
  h.draft.cancel();
  h.draft.edit(CLOSER, { label: 'Ending' });
  for (const run of h.listeners.hide) run(true);
  assert.equal(h.owed?.cueId, 'c2');
  assert.deepEqual(h.owed?.bases, [{ label: 'Closer', note: 'last', values: { f0: 'Ben Lund', f1: 'Guest' } }]);
  assert.equal(h.owed?.fields.label, 'Ending');
  stop();
});

test('P5: the session end and the listening stop save without a record', () => {
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Leaving' } });
  stop();
  assert.equal(h.retained.length, 1);
  assert.equal(h.owed, null);
  const g = harness();
  g.draft.edit(OPENER, { values: { f0: 'Ended' } });
  g.session.dispose();
  assert.equal(g.retained.length, 1);
  assert.equal(g.owed, null);
});

test('P3: a save the store confirms removes the record; a refused one keeps it', async () => {
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Hidden then back' } });
  for (const run of h.listeners.hide) run(true);
  h.draft.edit(OPENER, { values: { f0: 'Typed on' } });
  const refused = h.draft.flush();
  h.writes[0].answer(false);
  await refused;
  assert.notEqual(h.owed, null, 'refused: kept');
  const saved = h.draft.flush();
  h.writes[1].answer(true);
  await saved;
  assert.equal(h.owed, null, 'confirmed: removed');
  stop();
});

test('P3: the record stays when the page comes back; a draft this page recorded and then dropped removes it', () => {
  // The hide's save may still be committing when the operator comes back, so coming back is no
  // proof (PR review of 43bcf60). An undo or another cue drops the draft: the record goes then,
  // so an undone edit never comes back on the next visit.
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Hidden' } });
  for (const run of h.listeners.hide) run(true);
  h.draft.cancel();
  assert.notEqual(h.owed, null, 'dropped while hidden or going (the history resetting): kept');
  h.draft.edit(OPENER, { values: { f0: 'Hidden again' } });
  for (const run of h.listeners.hide) run(true);
  for (const run of h.listeners.shown) run();
  assert.notEqual(h.owed, null, 'kept while the page is back');
  h.draft.cancel();
  assert.equal(h.owed, null, 'dropped by the operator after recording: removed');
  stop();
});

test('P3: a page removes only the record it wrote: another tab of the production may have written its own since', async () => {
  // Final review of 43bcf60: both tabs share one record per production.
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Mine' } });
  for (const run of h.listeners.hide) run(true);
  for (const run of h.listeners.shown) run();
  const theirs = { cueId: 'c2', bases: [{ label: 'Closer', note: 'last', values: { f0: 'Ben Lund', f1: 'Guest' } }], fields: { label: 'Theirs', note: 'last', values: {} } };
  h.owed = structuredClone(theirs);
  h.draft.edit(OPENER, { values: { f0: 'Mine, typed on' } });
  const saved = h.draft.flush();
  h.writes.at(-1).answer(true);
  await saved;
  assert.deepEqual(h.owed, theirs, 'a confirmed save leaves the other tab\'s record');
  h.draft.edit(OPENER, { values: { f0: 'Again' } });
  for (const run of h.listeners.hide) run(true);
  for (const run of h.listeners.shown) run();
  h.owed = structuredClone(theirs);
  h.draft.cancel();
  assert.deepEqual(h.owed, theirs, 'a dropped draft leaves the other tab\'s record');
  stop();
});

test('P3: a page that recorded nothing leaves a record alone when it drops a draft', () => {
  // A page just opened drops a draft while it starts, before `recover`.
  const h = harness();
  h.owed = { cueId: 'c1', bases: [], fields: {} };
  h.draft.edit(OPENER, { values: { f0: 'x' } });
  h.draft.cancel();
  assert.notEqual(h.owed, null);
});

test('a normalized acknowledgement updates the recovery baseline for newer typing', async () => {
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.retainOk = false;
  h.draft.edit(OPENER, { values: { f0: 'Before cleanup' } });
  const saving = h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: 'Newer typing' } });
  for (const run of h.listeners.hide) run(true);
  const actual = { ...OPENER, values: { ...OPENER.values, f0: 'After cleanup' } };
  // The newer mirror can make this save's visible verdict false despite the acknowledged put.
  h.writes[0].answer(false, actual);
  assert.equal(await saving, false);
  assert.deepEqual(h.owed?.bases, [{ label: OPENER.label, note: OPENER.note ?? null, values: actual.values }]);
  assert.equal(h.owed?.fields.values.f0, 'Newer typing');
  stop();
});

const STREAM = '00000000-0000-4000-8000-000000000001';
const tracked = { stream: STREAM, revision: 2 };

test('tracked recovery delegates to storage even when the rendered cue is stale', async () => {
  const requests = [], released = [];
  const h = harness({
    start: () => STREAM, account: () => null,
    recover: async (edit, valid) => { requests.push({ edit, valid: valid() }); return true; },
    forget: (id, canRelease) => { if (canRelease()) released.push(id); },
  });
  const before = { label: 'Earlier durable cue', note: null, values: {} };
  h.owed = { cueId: 'c1', bases: [before], fields: { ...before, label: 'Later draft' }, commit: tracked, retired: true };
  const expected = structuredClone(h.owed);
  h.draft.recover();
  await settle();
  assert.deepEqual(requests, [{ edit: expected, valid: true }]);
  assert.equal(h.writes.length, 0);
  assert.equal(h.owed, null);
  assert.deepEqual(released, [tracked]);
});

for (const interruption of ['type and cancel', 'hide and show', 'replacement', 'account changed']) {
  test('a delayed tracked recovery loses authority after ' + interruption, async () => {
    let ready, validAtWrite, account = null;
    const h = harness({
      start: () => STREAM, account: () => account, forget: () => assert.fail('unsettled recovery released proof'),
      recover: (_edit, valid) => new Promise(resolve => { ready = () => { validAtWrite = valid(); resolve(validAtWrite); }; }),
    });
    h.owed = { cueId: 'c1', bases: [OPENER], fields: { ...OPENER, label: 'Recover this' }, commit: tracked };
    const stop = h.draft.listen(h.adapters);
    h.draft.recover();
    if (interruption === 'type and cancel') {
      h.draft.edit(OPENER, { label: 'Started another draft' });
      h.draft.cancel();
    } else if (interruption === 'hide and show') {
      for (const hide of h.listeners.hide) hide(true);
      for (const shown of h.listeners.shown) shown();
    } else if (interruption === 'replacement') {
      h.owed = { ...h.owed, commit: { ...tracked, revision: 3 } };
    } else account = 'another account';
    const owed = structuredClone(h.owed);
    ready();
    await settle();
    assert.equal(validAtWrite, false);
    assert.deepEqual(h.owed, owed);
    stop();
  });
}

test('a trackable save on temporary hide keeps the receipt until the draft stream is disposed', async () => {
  const released = [];
  const h = harness({
    start: () => STREAM, account: () => null, recover: async () => false,
    forget: (id, canRelease) => { if (canRelease()) released.push(id); },
  });
  let accepted;
  h.retainOk = new Promise(resolve => { accepted = resolve; });
  h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { label: 'Retained' });
  for (const hide of h.listeners.hide) hide(true);
  assert.equal(h.owed.commit.revision, 1);
  assert.equal(h.owed.retired, undefined);
  h.session.dispose();
  assert.equal(h.owed.retired, true);
  assert.deepEqual(released, []);
  accepted(true);
  await settle();
  assert.equal(h.owed, null);
  assert.deepEqual(released, [{ stream: STREAM, revision: 1 }]);
});

test('retries of a personal edit reuse their revision and persist only the original uncommitted baseline', async () => {
  const h = harness({ start: () => STREAM, account: () => null, recover: async () => false, forget: () => {} });
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { label: 'First edit' });
  const saving = h.draft.flush();
  for (const hide of h.listeners.hide) hide(true);
  assert.deepEqual(h.owed.commit, h.writes[0].commit);
  assert.deepEqual(h.owed.bases.map(base => base.label), ['Opener']);
  h.writes[0].answer(false);
  assert.equal(await saving, false);
  stop();
});

test('P1: a save handed to the history is listed under the edit before the store confirms it', () => {
  // PR review of 43bcf60: a team production's outbox holds it before the server answers.
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'B' } });
  void h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: 'C' } });
  for (const run of h.listeners.hide) run(true);
  assert.deepEqual(h.owed?.bases.map((b) => b.values.f0), ['Anna Riva', 'B']);
  assert.equal(h.owed?.fields.values.f0, 'C');
  stop();
});

test('P1: the account pausing saves as before and keeps no record', () => {
  // Final review of 7901c00: the page stays, so nothing would ever remove such a record, and an
  // undo after it would come back on the next visit.
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Paused' } });
  for (const run of h.listeners.hide) run(false);
  assert.equal(h.retained.length, 1);
  assert.equal(h.owed, null);
  stop();
});

test('P1: after a hide the page came back from, typing on is applied over the text that hide saved', () => {
  // Final review of 7901c00: type, switch tab and back, type on, then the page goes.
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'A' } });
  for (const run of h.listeners.hide) run(true);
  for (const run of h.listeners.shown) run();
  h.draft.edit(OPENER, { values: { f0: 'AB' } });
  for (const run of h.listeners.hide) run(true);
  assert.deepEqual(h.owed?.bases.map((b) => b.values.f0), ['Anna Riva', 'A']);
  assert.equal(h.owed?.fields.values.f0, 'AB');
  stop();
});

const owedOver = (base) => ({ cueId: 'c1', bases: [base], fields: { label: 'Opener', note: null, values: { f0: 'From the record', f1: 'Host' } } });
const ASTYPED = { label: 'Opener', note: null, values: { f0: 'Anna Riva', f1: 'Host' } };

test('P2: a record over the text the cue still holds is written through the history, and goes once confirmed', async () => {
  const h = harness();
  h.owed = owedOver(ASTYPED);
  h.draft.recover();
  assert.deepEqual(h.writes.map((w) => [w.cueId, w.fields]), [['c1', owedOver(ASTYPED).fields]]);
  assert.equal(h.retained.length, 0);
  assert.notEqual(h.owed, null, 'kept until the store confirms');
  h.writes[0].answer(true);
  await settle();
  assert.equal(h.owed, null);
});

test('P2: an unconfirmed recovery keeps the record for the next visit', async () => {
  const h = harness();
  h.owed = owedOver(ASTYPED);
  h.draft.recover();
  h.writes[0].answer(false);
  await settle();
  assert.notEqual(h.owed, null);
});

test('P2: a newer record written while the recovery is out is not removed by its confirmation', async () => {
  const h = harness();
  h.owed = owedOver(ASTYPED);
  h.draft.recover();
  const newer = { cueId: 'c1', bases: [ASTYPED], fields: { ...ASTYPED, label: 'Newer' } };
  h.owed = newer;
  h.writes[0].answer(true);
  await settle();
  assert.deepEqual(h.owed, newer);
});

test('P2: a cue changed since the typing started keeps what it holds, and the record goes', () => {
  const h = harness();
  h.owed = owedOver({ ...ASTYPED, values: { f0: 'Someone else', f1: 'Host' } });
  h.draft.recover();
  assert.equal(h.writes.length, 0);
  assert.equal(h.owed, null);
  const g = harness();
  g.owed = owedOver({ ...ASTYPED, label: 'Renamed since' });
  g.draft.recover();
  assert.equal(g.writes.length, 0);
  assert.equal(g.owed, null);
});

test('P2: a record applies over any text listed under it: the start, or a part handed to the store', () => {
  const h = harness();
  h.owed = { ...owedOver({ ...ASTYPED, values: { f0: 'Start', f1: 'Host' } }), bases: [{ ...ASTYPED, values: { f0: 'Start', f1: 'Host' } }, ASTYPED] };
  h.draft.recover();
  assert.equal(h.writes.length, 1, 'the cue holds the second listed text');
});

test('P2: a record for a cue that is gone, or that the cue already holds, writes nothing and goes', () => {
  const h = harness();
  h.owed = { ...owedOver(ASTYPED), cueId: 'gone' };
  h.draft.recover();
  assert.equal(h.writes.length, 0);
  assert.equal(h.owed, null);
  const g = harness();
  g.owed = { cueId: 'c1', bases: [{ ...ASTYPED, values: { f0: 'Older' } }], fields: ASTYPED };
  g.draft.recover();
  assert.equal(g.writes.length, 0);
  assert.equal(g.owed, null);
});

test('P2: a page takes the record only at its start: never after it hid or recorded, never twice', async () => {
  // A page's own hide writes the record and its cue then holds the typed text: taking it then
  // would remove the record the next visit needs.
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.recover();
  h.draft.edit(OPENER, { values: { f0: 'Mine' } });
  for (const run of h.listeners.hide) run(true);
  const mine = structuredClone(h.owed);
  h.draft.recover();
  assert.deepEqual(h.owed, mine, 'kept for the next visit');
  stop();
  const g = harness();
  g.owed = owedOver(ASTYPED);
  g.draft.recover();
  g.writes[0].answer(true);
  await settle();
  g.owed = owedOver(ASTYPED);
  g.draft.recover();
  assert.equal(g.writes.length, 1, 'taken once');
});

test('P2: recovery asked again before its write is confirmed writes again; after, never', async () => {
  // The first write can be dropped (a remount moves the history on), so asking again writes again.
  const h = harness();
  h.owed = owedOver(ASTYPED);
  h.draft.recover();
  h.draft.recover();
  assert.equal(h.writes.length, 2);
  h.writes[0].answer(false);
  h.writes[1].answer(true);
  await settle();
  assert.equal(h.owed, null);
  h.owed = owedOver(ASTYPED);
  h.draft.recover();
  assert.equal(h.writes.length, 2, 'taken: never again on this page');
});

test('P2: while the account may not write, the record stays for a later visit', () => {
  const h = harness();
  h.owed = owedOver(ASTYPED);
  h.canWrite = false;
  h.draft.recover();
  assert.equal(h.writes.length, 0);
  assert.notEqual(h.owed, null);
  h.canWrite = true;
  h.draft.recover();
  assert.equal(h.writes.length, 1);
});

test('P1: every save handed over and not yet confirmed stays listed, however many', () => {
  // PR review of b584860: a team production's saves can wait on the server while each is already
  // in its local outbox, so none of them may fall off the list before a later one is confirmed.
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  for (let i = 1; i <= 10; i++) {
    h.draft.edit(OPENER, { values: { f0: `T${i}` } });
    void h.draft.flush();
  }
  h.draft.edit(OPENER, { values: { f0: 'Last' } });
  for (const run of h.listeners.hide) run(true);
  assert.deepEqual(h.owed?.bases.map((b) => b.values.f0), ['Anna Riva', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10']);
  stop();
});

test('P1: a confirmed save keeps every text handed over after it listed', async () => {
  // Delta review of 6a53c40: T2 may still wait in a team outbox when T1 is confirmed.
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'T1' } });
  const first = h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: 'T2' } });
  void h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: 'T3' } });
  h.writes[0].answer(true);
  await first;
  for (const run of h.listeners.hide) run(true);
  assert.deepEqual(h.owed?.bases.map((b) => b.values.f0), ['T1', 'T2']);
  assert.equal(h.owed?.fields.values.f0, 'T3');
  stop();
});

test('P1: an earlier save of the same cue confirmed while typing went on replaces the texts listed before it', async () => {
  // PR review of 7901c00: the store then holds that save's text, so the newer typing must be applied
  // over it, not over the text before it.
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'B' } });
  const first = h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: 'C' } });
  h.writes[0].answer(true);
  await first;
  for (const run of h.listeners.hide) run(true);
  assert.deepEqual(h.owed?.bases.map((b) => b.values.f0), ['B']);
  assert.equal(h.owed?.fields.values.f0, 'C');
  stop();
});

test('the page hiding saves nothing while the account may not write, and the edit stays owed', () => {
  const h = harness();
  h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Paused' } });
  h.canWrite = false;
  for (const run of h.listeners.hide) run(true);
  assert.equal(h.retained.length, 0);
  h.canWrite = true;
  for (const run of h.listeners.hide) run(true);
  assert.deepEqual(h.retained.map((r) => r.fields.values.f0), ['Paused']);
});

test('a refused synchronous save stays owed', () => {
  const h = harness();
  h.draft.listen(h.adapters);
  h.retainOk = false;
  h.draft.edit(OPENER, { values: { f0: 'Refused' } });
  for (const run of h.listeners.hide) run(true);
  h.retainOk = true;
  for (const run of h.listeners.hide) run(true);
  assert.equal(h.retained.length, 2);
});

test('the account asking for a save flushes through the history', () => {
  const h = harness();
  h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Asked' } });
  for (const run of h.listeners.flush) run();
  assert.equal(h.writes.length, 1);
  assert.equal(h.timers.size, 0);
});

test('the listening stops with its stop, which also saves what is owed at once', () => {
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Leaving' } });
  stop();
  assert.equal(h.listeners.hide.size + h.listeners.flush.size, 0);
  assert.equal(h.retained.length, 1);
  assert.equal(h.retained[0].fields.values.f0, 'Leaving');
  const again = h.draft.listen(h.adapters);
  again();
  assert.equal(h.retained.length, 1, 'nothing owed: the next stop saves nothing');
});

test("the session's end saves what is owed, drops the idle save, and every later answer", async () => {
  const h = harness();
  h.draft.edit(OPENER, { values: { f0: 'In flight' } });
  const out = h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: 'Owed at the end' } });
  h.session.dispose();
  assert.deepEqual(h.retained.map((r) => r.fields.values.f0), ['Owed at the end'], 'saved at once');
  assert.equal(h.timers.size, 0, 'the idle save never comes');
  h.writes[0].answer(false);
  await out;
  assert.equal(h.session.draft.get().values.f0, 'Owed at the end', 'a late answer changes nothing');
  assert.equal(await h.draft.flush(), true);
  assert.equal(h.writes.length, 1, 'nothing is written after the end');
  const groups = h.groups.length;
  h.draft.edit(OPENER, { values: { f0: 'After' } });
  assert.equal(h.groups.length, groups, 'no history group opens');
  assert.equal(h.timers.size, 0, 'and no idle save is owed');
  h.draft.cancel();
  assert.equal(h.session.draft.get().values.f0, 'Owed at the end', 'nor typed or cancelled');
  assert.equal(h.timers.size, 0);
  assert.equal(h.retained.length, 1);
});

test("a confirmed save that lands after the session's end does not drop the draft", async () => {
  const h = harness();
  h.draft.edit(OPENER, { values: { f0: 'Saving' } });
  const out = h.draft.flush();
  h.session.dispose();
  assert.equal(h.retained.length, 0, 'nothing was owed: the save was already out');
  h.writes[0].answer(true);
  assert.equal(await out, true);
  assert.equal(h.session.draft.get().values.f0, 'Saving');
});

test('label: the draft wins for its cue, the newest record for the rest, null for no cue', () => {
  const h = harness();
  h.draft.edit(OPENER, { label: 'Renamed' });
  assert.equal(h.draft.label('c1'), 'Renamed');
  assert.equal(h.draft.label('c2'), 'Closer');
  h.records.set('c2', { ...CLOSER, label: 'Closing' });
  assert.equal(h.draft.label('c2'), 'Closing');
  assert.equal(h.draft.label('gone'), null);
});

test('unsent: a typed field differs from what air was sent until it matches again; a bound field never', () => {
  const h = harness();
  const aired = { f0: 'Anna Riva', f1: 'Host' };
  assert.deepEqual(h.draft.unsent(OPENER, aired, {}), []);
  h.draft.edit(OPENER, { values: { f0: 'Anna Rivas' } });
  assert.deepEqual(h.draft.unsent(OPENER, aired, {}), ['f0']);
  h.draft.edit(OPENER, { values: { f1: 'Hostess' } });
  assert.deepEqual(h.draft.unsent(OPENER, aired, {}), ['f0', 'f1']);
  assert.deepEqual(h.draft.unsent(OPENER, aired, { f1: 'show.role' }), ['f0'], 'a bound field is the tree’s, never unsent');
  h.draft.edit(OPENER, { values: { f0: 'Anna Riva', f1: 'Host' } });
  assert.deepEqual(h.draft.unsent(OPENER, aired, {}), []);
  assert.deepEqual(unsentFields({ f0: '' }, undefined, {}), [], 'nothing sent reads as empty');
  assert.deepEqual(unsentFields({ f0: 'x' }, {}, {}), ['f0']);
});

test('the page’s selection changes on the FIRST keystroke into a field and not on the nine after it', () => {
  const h = harness();
  const aired = { G: { f0: 'Anna Riva', f1: 'Host' }, H: { f0: 'Ben Lund', f1: 'Guest' } };
  const boundOf = () => ({});
  const select = () =>
    JSON.stringify(
      unsentNow(h.draft, { cue: OPENER, graphic: 'G' }, [{ cue: OPENER, graphic: 'G' }, { cue: CLOSER, graphic: 'H' }], aired, boundOf),
    );
  const seen = [select()];
  for (const text of ['X', 'XY', 'XYZ', 'XYZW', 'XYZWV', 'XYZWVU', 'XYZWVUT', 'XYZWVUTS', 'XYZWVUTSR', 'XYZWVUTSRQ']) {
    h.draft.edit(OPENER, { values: { f0: text } });
    seen.push(select());
  }
  assert.deepEqual([...new Set(seen)], ['{"fields":[],"cues":[]}', '{"fields":["f0"],"cues":["c1"]}']);
  h.draft.edit(OPENER, { values: { f0: 'Anna Riva' } });
  assert.equal(select(), '{"fields":[],"cues":[]}', 'and back when the field matches air again');
  assert.deepEqual(unsentNow(h.draft, null, [], aired, boundOf), { fields: [], cues: [] }, 'nothing edited live, nothing said');
});

test('viewOf reads the draft only for its own cue', () => {
  const draft = { cueId: 'c1', label: 'D', note: 'n', values: { f0: 'd' } };
  assert.equal(viewOf(draft, OPENER), draft);
  assert.deepEqual(viewOf(draft, CLOSER), { label: 'Closer', note: 'last', values: { f0: 'Ben Lund', f1: 'Guest' } });
  assert.deepEqual(viewOf(null, OPENER), { label: 'Opener', note: '', values: { f0: 'Anna Riva', f1: 'Host' } });
});

// #2388: a Take pressed right after an unsaved edit. The press's pointer-down takes the focus, and
// the editor's blur owes the save; that save rewrites the stored productions synchronously, so it
// runs only once the press is over and its handler has sent.

test('a blur saves at once when no press that sends first took the focus', () => {
  const h = harness();
  h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Tabbed away' } });
  const saves = [];
  h.draft.blurred(() => saves.push('save'));
  assert.deepEqual(saves, ['save']);
  h.press(false);
  h.draft.blurred(() => saves.push('again'));
  assert.deepEqual(saves, ['save', 'again'], 'a press elsewhere is no press that sends first');
});

test('a blur by a press that sends first saves after the press, once, and keeps the edit owed meanwhile', () => {
  const h = harness();
  h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Typed then Take' } });
  const saves = [];
  h.press(true);
  h.draft.blurred(() => saves.push(h.draft.view(OPENER).values.f0));
  assert.deepEqual(saves, [], 'the press runs before the save');
  assert.ok(![...h.timers.values()].some((t) => t.ms === FLUSH_DELAY_MS), 'the idle save does not land on the press');
  assert.deepEqual(h.draft.view(OPENER).values.f0, 'Typed then Take', 'the press reads the edit from memory');
  h.press(false);
  assert.deepEqual(saves, [], 'not inside the release: its click is dispatched in the same task');
  // A second fast press inside the idle delay: the save waits for it too.
  h.press(true);
  runTimers(h, FLUSH_DELAY_MS);
  assert.deepEqual(saves, [], 'never during a press');
  h.press(false);
  assert.deepEqual(saves, []);
  runTimers(h, FLUSH_DELAY_MS);
  assert.deepEqual(saves, ['Typed then Take'], 'once presses pause for the idle delay');
  h.tick();
  assert.equal(saves.length, 1, 'once');
  assert.equal(h.timers.size, 0, 'the cap goes with it');
});

test('the page closing during the press saves the edit at once', () => {
  const h = harness();
  h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Closed after Take' } });
  h.press(true);
  h.draft.blurred(() => void h.draft.flush());
  for (const run of h.listeners.hide) run(true);
  assert.deepEqual(h.retained.map((r) => r.fields.values.f0), ['Closed after Take']);
});

test('the idle save that falls during a press that sends first waits for its release', () => {
  const h = harness();
  h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Idle' } });
  h.press(true);
  h.tick();
  assert.equal(h.writes.length, 0, 'not during the press');
  h.press(false);
  h.tick();
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].fields.values.f0, 'Idle');
});

test('a press held past the cap no longer holds the save', () => {
  const h = harness();
  h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Held' } });
  const saves = [];
  h.press(true);
  h.draft.blurred(() => saves.push('save'));
  const cap = [...h.timers].find(([, t]) => t.ms === PRESS_HOLD_MAX_MS);
  assert.ok(cap, 'capped');
  h.timers.delete(cap[0]);
  cap[1].run();
  h.tick();
  assert.deepEqual(saves, ['save']);
});

test("the session's end during a press saves the edit and drops the held save", () => {
  const h = harness();
  h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Ended' } });
  const saves = [];
  h.press(true);
  h.draft.blurred(() => saves.push('save'));
  h.session.dispose();
  assert.deepEqual(h.retained.map((r) => r.fields.values.f0), ['Ended']);
  h.press(false);
  h.tick();
  assert.deepEqual(saves, []);
});

test('typing again before the held save ran carries on in the same draft and group, and starts no write', () => {
  const h = harness();
  h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Before' } });
  const saves = [];
  h.press(true);
  h.draft.blurred(() => saves.push('held save'));
  h.press(false);
  h.draft.edit(OPENER, { values: { f0: 'After' } });
  assert.equal(h.writes.length, 0, 'no write starts inside an edit');
  assert.deepEqual(h.groups, ['c1:f0', 'c1:f0'], 'the same group carries on');
  runTimers(h, FLUSH_DELAY_MS);
  assert.deepEqual(saves, [], 'the held save is dropped');
  assert.deepEqual(h.writes.map((w) => w.fields.values.f0), ['After'], 'the idle save writes the latest text once');
  assert.equal(h.timers.size, 0);
});

test('the editor moving to another cue starts the save of the draft it left, once, and keeps it until confirmed', async () => {
  const h = harness();
  h.draft.listen(h.adapters);
  h.draft.showing('c1', () => assert.fail('no draft yet'));
  h.draft.edit(OPENER, { values: { f0: 'Typed on air' } });
  h.draft.showing('c1', () => assert.fail('still this cue'));
  h.draft.showing('c2', () => void h.draft.flush());
  assert.deepEqual(h.writes.map((w) => [w.cueId, w.fields.values.f0]), [['c1', 'Typed on air']], 'saved as it stood');
  h.draft.showing('c2', () => assert.fail('only when the cue changes'));
  assert.deepEqual(h.draft.view(CLOSER).values, CLOSER.values, 'the new cue reads its record');
  h.writes[0].answer(false);
  await settle();
  assert.equal(h.session.draft.get().values.f0, 'Typed on air', 'a failed save keeps the draft');
  for (const run of h.listeners.hide) run(true);
  assert.deepEqual(h.retained.map((r) => r.fields.values.f0), ['Typed on air'], 'and the page going saves it');
});

/** The history's queue as it treats draft saves: one at a time, in order, and a save followed only
 *  by later saves of the same typing writes nothing when its turn comes (`writeDraft` with
 *  `draftSaveOvertaken`, #2589); nothing else is queued between them here. */
async function drainLikeTheHistory(h, written) {
  for (let i = 0; i < h.writes.length; i++) {
    const w = h.writes[i];
    if (w.laterSaves?.() > 0) { w.answer(false); continue; }
    written.push(w.fields.values.f0 ?? w.fields.label);
    w.answer(true);
    await new Promise(resolve => setImmediate(resolve));
  }
}

test('#2589 D9: texts typed while a slow save is out are written once, as the newest text', async () => {
  // Seven people saving one team production: each save waits through refusals and merges and can
  // take longer than the typing gap. Each typed text queued its own save behind it, and the record
  // walked through every old text long after the typing stopped.
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  for (let i = 1; i <= 6; i++) {
    h.draft.edit(OPENER, { values: { f0: `#${i}` } });
    h.tick(); // the idle save falls due while the saves before it are still queued
  }
  assert.deepEqual(h.writes.map(w => w.fields.values.f0), ['#1', '#2', '#3', '#4', '#5', '#6'], 'every save is handed over at once');
  assert.deepEqual(h.writes.map(w => w.laterSaves?.()), [5, 4, 3, 2, 1, 0]);
  const written = [];
  // #1 is already out: it was handed over first and the history started it then.
  written.push('#1'); h.writes[0].answer(true); await new Promise(resolve => setImmediate(resolve));
  await drainLikeTheHistory({ writes: h.writes.slice(1) }, written);
  assert.deepEqual(written, ['#1', '#6'], 'the newest text goes next, alone');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.session.draft.get(), null, 'nothing is owed');
  stop();
});

test('#2589 D9: another cue selected right after typing still writes the typed text (Codex P1)', async () => {
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: '#1' } });
  void h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: '#2' } });
  // selectCue: the save, then the draft cleared, in one call.
  void h.draft.flush();
  h.draft.cancel();
  // Typing in the next cue never overtakes the last cue's save.
  h.draft.edit(CLOSER, { label: 'Closer edited' });
  void h.draft.flush();
  assert.deepEqual(h.writes.map(w => [w.cueId, w.cueId === 'c1' ? w.fields.values.f0 : w.fields.label, w.laterSaves?.()]),
    [['c1', '#1', 1], ['c1', '#2', 0], ['c2', 'Closer edited', 0]]);
  stop();
});

test('#2589 D9: a save of the same text handed over again after a refusal still goes once', async () => {
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: '#1' } });
  void h.draft.flush();
  h.writes[0].answer(false);
  await new Promise(resolve => setImmediate(resolve));
  void h.draft.flush();
  assert.deepEqual(h.writes.map(w => [w.fields.values.f0, w.laterSaves?.()]), [['#1', 1], ['#1', 0]]);
  stop();
});

test('#2589 D9: a draft dropped a task after its save, or left for another cue on air, keeps its typed text (final /so)', async () => {
  // dropDraft: flush, then cancel after a task, before a slow save before it answers.
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: '#1' } });
  void h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: '#2' } });
  void h.draft.flush();
  await new Promise(resolve => setImmediate(resolve));
  h.draft.cancel();
  // The editor follows air to the other cue and typing starts there while #1 is still out.
  h.draft.edit(OPENER, { values: { f0: '#3' } });
  h.draft.showing('c2', () => void h.draft.flush());
  h.draft.edit(CLOSER, { label: 'On air next' });
  assert.deepEqual(h.writes.map(w => [w.cueId, w.cueId === 'c1' ? w.fields.values.f0 : w.fields.label]),
    [['c1', '#1'], ['c1', '#2'], ['c1', '#3']], 'each text is handed over before its draft goes');
  assert.deepEqual(h.writes.map(w => w.laterSaves?.()), [1, 0, 0], 'only a later save of the same typing counts');
  stop();
});

test('#2589 D9: whoever waits on an overtaken save is answered by the save that carries its text (final /so)', async () => {
  // A move or an Undo pressed just after typing awaits the save; typing on overtook it in the queue.
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: '#1' } });
  void h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: '#2' } });
  const awaited = h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: '#3' } });
  const newest = h.draft.flush();
  h.writes[0].answer(true);
  h.writes[1].answer(false); // overtaken: the history wrote nothing for it
  h.writes[2].answer(true);
  assert.equal(await awaited, true, 'its text went with #3');
  assert.equal(await newest, true);
  stop();
});

test('#2589 D9: an overtaken save that the later save fails to carry answers that failure', async () => {
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: '#1' } });
  const first = h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: '#2' } });
  void h.draft.flush();
  h.writes[0].answer(false);
  h.writes[1].answer(false);
  assert.equal(await first, false);
  stop();
});

test('#2593 D9: a failed save with a later save of its typing is answered by that save', async () => {
  // Not skipped: the history tried it and the store refused. The later save carries its text.
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: '#1' } });
  const first = h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: '#2' } });
  void h.draft.flush();
  h.writes[0].answer(false);
  h.writes[1].answer(true);
  assert.equal(await first, true, 'its text is in the store');
  stop();
});

test('#2593: a save the history threw on synchronously takes no place and stays owed, and the save before it answers its own failure', async () => {
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: '#1' } });
  const first = h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: '#2' } });
  h.writeThrows = 'refused at once';
  assert.throws(() => h.draft.flush(), /refused at once/);
  h.writeThrows = null;
  assert.equal(h.writes[0].laterSaves(), 0, 'the thrown save is not counted as a later one');
  h.writes[0].answer(false);
  assert.equal(await first, false);
  void h.draft.flush();
  assert.deepEqual(h.writes.map(w => w.fields.values.f0), ['#1', '#2'], 'the text it never handed over is still owed');
  stop();
});

// #2885: a write that was not the typing's own (a recovery) moved its cue under it, and the history
// moved the typing with it (#2839). A reload before the typing's own save lands must still find a
// base the store holds.
const RECOVERED = { ...OPENER, values: { ...OPENER.values, f0: 'Recovered' } };
const tracking = () => ({ start: () => STREAM, account: () => null, recover: async () => false, forget: () => {} });

test('#2885: a tracked typing whose cue a recovery moved records the recovered text as its base', () => {
  const h = harness(tracking());
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { label: 'Typed' });
  h.draft.rebased(OPENER, RECOVERED);
  for (const hide of h.listeners.hide) hide(true);
  assert.deepEqual(h.owed.bases, [{ label: 'Opener', note: null, values: { f0: 'Recovered', f1: 'Host' } }],
    'the next visit recovers over the text the store holds');
  assert.equal(h.owed.fields.label, 'Typed');
  stop();
});

test('#2885: an untracked typing lists the recovered text under its edit, and the next visit writes over it', () => {
  const h = harness();
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { label: 'Typed' });
  h.draft.rebased(OPENER, RECOVERED);
  for (const hide of h.listeners.hide) hide(true);
  assert.deepEqual(h.owed.bases.map(base => base.values.f0), ['Anna Riva', 'Recovered']);
  stop();
  // The tab died before the save landed: the store holds the recovered text.
  const next = harness();
  next.owed = structuredClone(h.owed);
  next.records.set('c1', RECOVERED);
  next.draft.recover();
  assert.deepEqual(next.writes.map(w => [w.cueId, w.fields.label]), [['c1', 'Typed']], 'the typing is not lost');
});

test('#2885: a record this page wrote on a hide before the move is moved with it', () => {
  for (const store of [undefined, tracking()]) {
    const h = harness(store);
    h.retainOk = new Promise(() => {});
    const stop = h.draft.listen(h.adapters);
    h.draft.edit(OPENER, { label: 'Typed' });
    for (const hide of h.listeners.hide) hide(true);
    for (const shown of h.listeners.shown) shown();
    h.draft.rebased(OPENER, RECOVERED);
    assert.equal(h.owed.bases.at(-1).values.f0, 'Recovered');
    stop();
  }
});

test('#2885: a move of another cue, or from a text the typing did not start from, changes no base', () => {
  for (const [from, to] of [[CLOSER, { ...CLOSER, label: 'Moved' }], [{ ...OPENER, label: 'Elsewhere' }, RECOVERED]]) {
    for (const store of [undefined, tracking()]) {
      const h = harness(store);
      const stop = h.draft.listen(h.adapters);
      h.draft.edit(OPENER, { label: 'Typed' });
      h.draft.rebased(from, to);
      for (const hide of h.listeners.hide) hide(true);
      assert.deepEqual(h.owed.bases.map(base => base.values.f0), ['Anna Riva']);
      stop();
    }
  }
});

// #2885: a tracked typing whose own save already committed is recovered over that save's text. A
// write that was not its own moved the cue from there while typing went on, and the tab died
// before the next save landed: the next visit must find the moved text listed under the edit.
const fieldsOf = cue => ({ label: cue.label, note: cue.note ?? null, values: { ...cue.values } });
/** A cue's text as model/shows.ts compares it (rundownHistory `cueFieldsKey`). */
const cueFieldsKey = text => JSON.stringify([text.label, text.note || null, Object.entries(text.values).sort()]);
const recoveredCueFields = (edit, prior, actual) => recoveredWith(edit, prior, actual, cueFieldsKey);
const committedSave = (h, label, typedOn) => {
  h.draft.edit(OPENER, { label: 'x' });
  h.draft.edit(OPENER, { label });
  void h.draft.flush();
  h.draft.edit(OPENER, { label: typedOn });
  const saved = { ...OPENER, label };
  h.writes.at(-1).answer(true, saved);
  return saved;
};

test('#2885: a move of a committed save\'s text is listed after the first base, and the next visit writes over it', async () => {
  const h = harness(tracking());
  const stop = h.draft.listen(h.adapters);
  const saved = committedSave(h, 'One', 'Two');
  await settle();
  const moved = { ...saved, values: { ...saved.values, f0: 'Moved' } };
  h.draft.rebased(saved, moved);
  for (const hide of h.listeners.hide) hide(true);
  assert.deepEqual(h.owed.bases, [fieldsOf(OPENER), fieldsOf(moved)]);
  assert.equal(h.owed.fields.label, 'Two');
  // The tab died before the hide's save landed: the store holds the moved text, the receipt the save.
  const prior = { cueId: 'c1', revision: h.writes[0].commit.revision, text: fieldsOf(saved), submitted: fieldsOf(saved) };
  assert.deepEqual(recoveredCueFields(h.owed, prior, cueFieldsKey(moved)), h.owed.fields, 'the typing is not lost');
  assert.deepEqual(recoveredCueFields(h.owed, prior, cueFieldsKey(saved)), h.owed.fields, 'over the save\'s own text as before');
  assert.equal(recoveredCueFields(h.owed, prior, cueFieldsKey({ ...moved, label: 'Elsewhere' })), null, 'never over an unlisted text');
  assert.equal(recoveredCueFields(h.owed, undefined, cueFieldsKey(moved)), null, 'with no committed save, over the first text alone');
  assert.deepEqual(recoveredCueFields(h.owed, undefined, cueFieldsKey(OPENER)), h.owed.fields);
  stop();
});

test('#2885: a later move replaces the earlier one, and a save confirmed after the move drops it from the record', async () => {
  const h = harness(tracking());
  h.retainOk = new Promise(() => {});
  const stop = h.draft.listen(h.adapters);
  const saved = committedSave(h, 'One', 'Two');
  await settle();
  const moved = { ...saved, values: { ...saved.values, f0: 'Moved' } }, again = { ...moved, note: 'again' };
  h.draft.rebased(saved, moved);
  h.draft.rebased(moved, again);
  for (const hide of h.listeners.hide) hide(true);
  assert.deepEqual(h.owed.bases, [fieldsOf(OPENER), fieldsOf(again)]);
  for (const shown of h.listeners.shown) shown();
  h.draft.edit(OPENER, { label: 'Three' });
  void h.draft.flush();
  h.draft.edit(OPENER, { label: 'Four' });
  h.writes.at(-1).answer(true, { ...again, label: 'Three' });
  await settle();
  assert.deepEqual(h.owed.bases, [fieldsOf(OPENER)], 'the moved text is no longer a base once a later save landed');
  stop();
});

test('#2885: a move seen after a newer save was handed goes with the older save when the newer one lands', async () => {
  for (const receipt of [true, false]) {
    const h = harness(tracking());
    h.retainOk = new Promise(() => {});
    const stop = h.draft.listen(h.adapters);
    const saved = committedSave(h, 'One', 'Two');
    await settle();
    void h.draft.flush();
    h.draft.edit(OPENER, { label: 'Three' });
    // The move of the first save's text is written before the newer save, which lands over it.
    const moved = { ...saved, values: { ...saved.values, f0: 'Moved' } };
    h.draft.rebased(saved, moved);
    for (const hide of h.listeners.hide) hide(true);
    assert.deepEqual(h.owed.bases, [fieldsOf(OPENER), fieldsOf(moved)]);
    for (const shown of h.listeners.shown) shown();
    // Confirmed by its receipt, or by its answer alone.
    h.writes.at(-1).answer(true, receipt ? { ...moved, label: 'Two' } : undefined);
    await settle();
    assert.deepEqual(h.owed.bases, [fieldsOf(OPENER)], 'the record no longer lists the move the newer save landed over');
    stop();
  }
});

test('#2885: a move of a committed save that held the first text again moves both', async () => {
  const h = harness(tracking());
  const stop = h.draft.listen(h.adapters);
  const saved = committedSave(h, 'Opener', 'Two');
  await settle();
  const moved = { ...saved, values: { ...saved.values, f0: 'Moved' } };
  h.draft.rebased(saved, moved);
  for (const hide of h.listeners.hide) hide(true);
  assert.deepEqual(h.owed.bases, [fieldsOf(moved), fieldsOf(moved)]);
  const prior = { cueId: 'c1', revision: 1, text: fieldsOf(saved), submitted: fieldsOf(saved) };
  assert.deepEqual(recoveredCueFields(h.owed, prior, cueFieldsKey(moved)), h.owed.fields);
  stop();
});

test('#4125: a teammate\'s change to another field moves the draft onto their text; to the same field it answers false', async () => {
  const h = harness();
  const held = (values) => ({ label: 'Opener', note: null, values: { ...OPENER.values, ...values } });
  h.draft.edit(OPENER, { values: { f0: 'Cleo' } });
  assert.equal(h.draft.carried('c1', held({}), held({ f1: 'Guest' })), true);
  assert.deepEqual(h.session.draft.get().values, { f0: 'Cleo', f1: 'Guest' });
  assert.equal(h.draft.carried('c1', held({ f1: 'Guest' }), held({ f0: 'Dan', f1: 'Guest' })), false);
  assert.deepEqual(h.session.draft.get().values, { f0: 'Cleo', f1: 'Guest' }, 'a refusal changes nothing');
  assert.equal(h.draft.carried('c2', held({}), held({ f0: 'Dan' })), true, 'another cue is not typed in');

  // While its save is out: the save still answers for the draft, so nothing is left over the record.
  void h.draft.flush();
  assert.equal(h.draft.carried('c1', held({ f0: 'Cleo', f1: 'Guest' }), held({ f0: 'Cleo', f1: 'Host again' })), true);
  h.writes[0].answer(true);
  await settle();
  assert.equal(h.session.draft.get(), null);
});

test('#5476: in a tracked typing a change taken in gets a revision of its own, and is listed for a reload', async () => {
  const h = harness(tracking());
  const stop = h.draft.listen(h.adapters);
  const saved = committedSave(h, 'Opener', 'Two');
  await settle();
  const counted = { ...saved, values: { ...saved.values, f1: 'Guest' } };
  assert.equal(h.draft.carried('c1', fieldsOf(saved), fieldsOf(counted)), true);
  const text = { ...h.session.draft.get() };
  assert.equal(text.values.f1, 'Guest');
  for (const hide of h.listeners.hide) hide(true);
  assert.equal(h.owed.commit.revision, 4, 'later than the revision the typing had');
  const prior = { cueId: 'c1', revision: 1, text: fieldsOf(saved), submitted: fieldsOf(saved) };
  assert.deepEqual(recoveredCueFields(h.owed, prior, cueFieldsKey(counted)), h.owed.fields, 'recovered over the changed cue');
  assert.equal(recoveredCueFields(h.owed, prior, cueFieldsKey({ ...counted, label: 'Theirs' })), null, 'never over a text not known');
  stop();
});

test('#5476: once the save out at a change has landed over it, the text before is no longer one to write over', async () => {
  const h = harness(tracking());
  const stop = h.draft.listen(h.adapters);
  const held = (values) => ({ label: 'Opener', note: null, values: { ...OPENER.values, ...values } });
  h.draft.edit(OPENER, { values: { f0: 'Cleo' } });
  void h.draft.flush();
  assert.equal(h.draft.carried('c1', held({}), held({ f1: 'Guest' })), true);
  const landed = held({ f0: 'Cleo', f1: 'Guest' });
  h.draft.edit(OPENER, { values: { f0: 'Cleo w' } });
  h.writes[0].answer(true, { ...OPENER, ...landed });
  await settle();
  for (const hide of h.listeners.hide) hide(true);
  const prior = { cueId: 'c1', revision: 1, text: landed, submitted: landed };
  assert.deepEqual(recoveredCueFields(h.owed, prior, cueFieldsKey(landed)).values, { f0: 'Cleo w', f1: 'Guest' });
  assert.equal(recoveredCueFields(h.owed, prior, cueFieldsKey(held({ f1: 'Guest' }))), null, 'somebody put the old name back');
  stop();
});

test('#5476: text taken over a change is saved once more with no further typing, and a store that refuses again starts no loop', async () => {
  const h = harness(tracking());
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Cleo' } });
  // The page hides; its closing save is refused, for a change that the typing then goes on over.
  const closing = Promise.withResolvers();
  h.retainOk = closing.promise;
  for (const hide of h.listeners.hide) hide(true);
  assert.equal(h.timers.size, 0, 'the closing save took the idle one');
  const counted = { ...fieldsOf(OPENER), values: { ...OPENER.values, f1: 'Guest' } };
  assert.equal(h.draft.carried('c1', fieldsOf(OPENER), counted), true);
  closing.resolve(false);
  await settle();
  const writes = h.writes.length;
  assert.equal(h.timers.size, 1);
  h.tick();
  assert.equal(h.writes.length, writes + 1);
  assert.deepEqual(h.writes.at(-1).fields.values, { ...counted.values, f0: 'Cleo' });
  // Refused for another reason: owed, and not tried again by itself.
  h.writes.at(-1).answer(false);
  await settle();
  assert.equal(h.timers.size, 0);
  assert.equal(h.session.draft.get().values.f0, 'Cleo');
  // One more change elsewhere is one more try.
  assert.equal(h.draft.carried('c1', counted, { ...counted, values: { ...counted.values, f1: 'Two' } }), true);
  assert.equal(h.timers.size, 1);
  h.retainOk = true;
  stop();
});

test('#4125: a hide while the save is out, then a teammate\'s change: the confirmed draft goes, a refused hide stays owed', async () => {
  const held = (values) => ({ label: 'Opener', note: null, values: { ...OPENER.values, ...values } });
  for (const stored of [true, false]) {
    const h = harness();
    const answer = Promise.withResolvers();
    h.retainOk = answer.promise;
    const stop = h.draft.listen(h.adapters);
    h.draft.edit(OPENER, { values: { f0: 'Cleo' } });
    if (stored) void h.draft.flush();
    for (const run of h.listeners.hide) run(true);
    for (const run of h.listeners.shown) run();
    assert.equal(h.draft.carried('c1', held(stored ? { f0: 'Cleo' } : {}), held({ ...(stored ? { f0: 'Cleo' } : {}), f1: 'Guest' })), true);
    answer.resolve(stored);
    if (stored) h.writes[0].answer(true);
    await settle();
    if (stored) {
      assert.equal(h.session.draft.get(), null, 'nothing is left over the record');
      assert.equal(h.owed, null);
    } else {
      void h.draft.flush();
      assert.deepEqual(h.writes[0].fields.values, { f0: 'Cleo', f1: 'Guest' }, 'the refused save is owed again');
    }
    h.retainOk = true;
    stop();
  }
});

test('#4125: an edit recorded for a reload takes the teammate\'s change in, and stays applicable over a queued save', async () => {
  const held = (values) => ({ label: 'Opener', note: null, values: { ...OPENER.values, ...values } });
  const h = harness();
  h.retainOk = false;
  h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'One' } });
  void h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: 'Two' } });
  void h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: 'Three' } });
  for (const run of h.listeners.hide) run(true);
  // The first save came back joined with their change.
  assert.equal(h.draft.carried('c1', held({ f0: 'One' }), held({ f0: 'One', f1: 'Guest' })), true);
  assert.deepEqual(h.owed.fields.values, { f0: 'Three', f1: 'Guest' });
  assert.ok(h.owed.bases.some(({ values }) => values.f0 === 'Two' && values.f1 === 'Guest'), 'the queued save, once it lands');
  assert.ok(h.owed.bases.every(({ values }) => values.f1 === 'Guest'));
});

test('#4200: a hide whose own save is read back before the reload keeps the text the store had: the next page writes the typing over it', async () => {
  const held = (values) => ({ label: 'Opener', note: null, values: { ...OPENER.values, ...values } });
  const h = harness();
  h.retainOk = new Promise(() => {});
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Typed' } });
  for (const run of h.listeners.hide) run(true);
  // The page reads its own save as a change made elsewhere, and the reload drops the store's write.
  assert.equal(h.draft.carried('c1', held({}), held({ f0: 'Typed' })), true);
  const { owed } = h;
  assert.deepEqual(owed.fields.values, held({ f0: 'Typed' }).values);
  stop();

  const next = harness();
  next.owed = owed;
  next.draft.recover();
  assert.deepEqual(next.writes.map((write) => write.fields.values.f0), ['Typed']);
});

test('#4200: a teammate putting back a text typed here earlier is their change, carried into every text of the typing', () => {
  const held = (values) => ({ label: 'Opener', note: null, values: { ...OPENER.values, ...values } });
  const h = harness();
  h.retainOk = false;
  h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f1: 'X' } });
  void h.draft.flush();
  h.draft.edit(OPENER, { values: { f0: 'One', f1: OPENER.values.f1 } });
  void h.draft.flush();
  assert.equal(h.draft.carried('c1', held({}), held({ f1: 'X' })), true);
  h.draft.edit(OPENER, { values: { f0: 'Two' } });
  for (const run of h.listeners.hide) run(true);
  assert.deepEqual(h.owed.fields.values, held({ f0: 'Two', f1: 'X' }).values);
  assert.ok(h.owed.bases.some(({ values }) => values.f0 === 'One' && values.f1 === 'X'), 'the queued save once it lands beside their change');
  assert.ok(h.owed.bases.every(({ values }) => values.f1 === 'X'), 'never over the text from before their change');
});

test('#4200: a teammate\'s change carried into the typing and then taken back by them is never written again after a reload', async () => {
  const held = (values) => ({ label: 'Opener', note: null, values: { ...OPENER.values, ...values } });
  const h = harness();
  h.retainOk = new Promise(() => {});
  const stop = h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Typed' } });
  assert.equal(h.draft.carried('c1', held({}), held({ f1: 'Guest' })), true);
  for (const run of h.listeners.hide) run(true);
  const { owed } = h;
  assert.equal(owed.fields.values.f1, 'Guest');
  stop();
  // The next page finds the cue as they set it back.
  const next = harness();
  next.owed = owed;
  next.draft.recover();
  assert.deepEqual(next.writes, []);
});

test('#4125: on a question\'s result cue only the note goes on beside a teammate\'s new results', () => {
  const held = (values) => ({ label: 'Opener', note: null, values: { ...OPENER.values, ...values } });
  const typing = (patch) => { const h = harness(); h.draft.edit(OPENER, patch); return h.draft.carried('c1', held({}), held({ f1: '60%' }), true) && h.session.draft.get(); };
  assert.deepEqual(typing({ note: 'late' }), { cueId: 'c1', label: 'Opener', note: 'late', values: { ...OPENER.values, f1: '60%' } });
  assert.equal(typing({ values: { f0: 'Typed' } }), false);
});

test('a press of this page into the typed cue: the typing goes on over it, and a field typed since keeps what was typed (#4592)', async () => {
  const goal = (h, was, value) => {
    const from = h.records.get('c1'), to = { ...from, values: { ...from.values, f1: value } };
    h.records.set('c1', to);
    h.draft.pressed({ cueId: 'c1', values: { f1: value }, was: { f1: was } }, from, to);
  };
  const h = harness();
  h.draft.listen(h.adapters);
  type(h, OPENER, 'f0', 'Typed');
  // The page hides first, so the record for a reload takes the value as well.
  for (const run of h.listeners.hide) run(true);
  assert.equal(h.owed.fields.values.f1, 'Host');
  goal(h, 'Host', '1');
  assert.deepEqual(h.session.draft.get().values, { f0: 'Typed', f1: '1' });
  assert.deepEqual(h.owed.fields.values, { f0: 'Typed', f1: '1' });
  assert.ok(h.owed.bases.some(base => base.values.f1 === '1' && base.values.f0 === OPENER.values.f0), 'the record applies over the pressed cue');
  h.draft.edit(h.records.get('c1'), { values: { f0: 'Typed on' } });
  const saved = h.draft.flush();
  assert.deepEqual(h.writes.at(-1).fields.values, { f0: 'Typed on', f1: '1' });
  h.writes.at(-1).answer(true, { ...OPENER, values: { f0: 'Typed on', f1: '1' } });
  await saved;

  const own = harness();
  type(own, OPENER, 'f1', '7');
  goal(own, 'Host', '1');
  assert.equal(own.session.draft.get().values.f1, '7');
});

/** A draft whose saves may land between two letters (#4629). */
function typingHarness() {
  const h = harness();
  h.savesWhileTyping = true;
  h.draft.listen(h.adapters);
  return h;
}
const letter = (h, f0, cue = OPENER) => h.draft.edit(cue, { values: { f0 } });
const saved = (h) => h.writes.map((w) => w.fields.values.f0);

test('#4629: typing that never pauses is saved after a while, once, and again a while after the next letter', async () => {
  const h = typingHarness();
  type(h, OPENER, 'f0', 'Never');
  assert.deepEqual([...h.timers.values()].map((t) => t.ms).sort((a, b) => a - b), [FLUSH_DELAY_MS, FLUSH_LATEST_MS], 'one of each, however many letters');
  runTimers(h, FLUSH_LATEST_MS);
  assert.deepEqual(saved(h), ['Never']);
  assert.equal(h.timers.size, 0, 'the pause that follows has nothing left to save');
  letter(h, 'Never pauses');
  h.writes[0].answer(true);
  await settle();
  assert.equal(h.session.draft.get().values.f0, 'Never pauses', 'the letter typed during the save stays');
  runTimers(h, FLUSH_LATEST_MS);
  assert.deepEqual(saved(h), ['Never', 'Never pauses']);
  assert.deepEqual(new Set(h.groups), new Set(['c1:f0']), 'one undo group throughout');
});

test('#4629: where a save may not land between letters, only the pause saves', () => {
  const h = harness();
  type(h, OPENER, 'f0', 'Team');
  assert.deepEqual([...h.timers.values()].map((t) => t.ms), [FLUSH_DELAY_MS]);
});

test('#4629: a save for any other reason starts the wait again with the next letter', () => {
  for (const [why, save] of [
    ['a pause', (h) => runTimers(h, FLUSH_DELAY_MS)],
    ['a blur', (h) => h.draft.blurred(() => void h.draft.flush())],
    ['another cue', (h) => { h.draft.showing('c1', () => {}); h.draft.showing('c2', () => void h.draft.flush()); }],
    ['the page hiding', (h) => { for (const run of h.listeners.hide) run(true); }],
    ['an undo', (h) => h.draft.cancel()],
    ['the end of the session', (h) => h.session.dispose()],
  ]) {
    const h = typingHarness();
    letter(h, 'Typed');
    save(h);
    assert.equal(h.timers.size, 0, why);
    assert.ok(h.writes.length + h.retained.length <= 1, why);
  }
});

test('#4629: due during a press that sends first, it waits for the release and goes once', () => {
  const h = typingHarness();
  letter(h, 'Pressed');
  h.press(true);
  runTimers(h, FLUSH_LATEST_MS);
  runTimers(h, FLUSH_DELAY_MS);
  assert.equal(h.writes.length, 0, 'not during the press');
  h.press(false);
  h.tick();
  assert.deepEqual(saved(h), ['Pressed']);
  h.tick();
  assert.equal(h.writes.length, 1);
});

test('#4629: due during a press held past the cap, it goes once', () => {
  const h = typingHarness();
  letter(h, 'Held');
  h.press(true);
  runTimers(h, FLUSH_LATEST_MS);
  runTimers(h, PRESS_HOLD_MAX_MS);
  assert.deepEqual(saved(h), ['Held']);
  h.press(false);
  h.tick();
  assert.equal(h.writes.length, 1);
});

test('#4629: due just after a press, while a blurred save still waits, it leaves the save to that wait', () => {
  const h = typingHarness();
  letter(h, 'Blurred');
  h.press(true);
  h.draft.blurred(() => void h.draft.flush());
  h.press(false);
  runTimers(h, FLUSH_LATEST_MS);
  assert.equal(h.writes.length, 0, 'a second fast press does not wait for a save');
  h.tick();
  assert.deepEqual(saved(h), ['Blurred']);
});

test('#4629: due during a press, then typing on before the held save ran: saved soon, though typing never pauses', () => {
  const h = typingHarness();
  letter(h, 'A');
  h.press(true);
  runTimers(h, FLUSH_LATEST_MS);
  h.press(false);
  letter(h, 'AB');
  assert.equal(h.writes.length, 0, 'no write starts inside an edit');
  const [first] = [...h.timers].filter(([, t]) => t.ms === FLUSH_DELAY_MS).slice(-1);
  letter(h, 'ABC');
  assert.ok(h.timers.has(first[0]), 'the next letter does not put it off');
  h.timers.delete(first[0]);
  first[1].run();
  assert.deepEqual(saved(h), ['ABC']);
  assert.equal(h.timers.size, 0);
  letter(h, 'ABCD');
  assert.ok([...h.timers.values()].some((t) => t.ms === FLUSH_LATEST_MS), 'the next wait is a full one');
});

test('#4629: a refused save, or one that threw, leaves the text owed, and the next letter starts a new wait', async () => {
  const h = typingHarness();
  letter(h, 'Refused');
  runTimers(h, FLUSH_LATEST_MS);
  h.writes[0].answer(false);
  await settle();
  letter(h, 'Refused again');
  runTimers(h, FLUSH_LATEST_MS);
  assert.deepEqual(saved(h), ['Refused', 'Refused again']);
  h.retainOk = false;
  letter(h, 'Hidden');
  for (const run of h.listeners.hide) run(true);
  letter(h, 'Hidden, back');
  runTimers(h, FLUSH_LATEST_MS);
  assert.equal(saved(h).at(-1), 'Hidden, back');
});

test('#4629: a teammate\'s or a press\'s change into the cue while the wait runs is saved with the text', () => {
  const h = typingHarness();
  letter(h, 'Mine');
  const to = { label: 'Opener', note: null, values: { f0: 'Anna Riva', f1: 'Judge' } };
  assert.equal(h.draft.carried('c1', { label: 'Opener', note: null, values: OPENER.values }, to), true);
  runTimers(h, FLUSH_LATEST_MS);
  assert.deepEqual(h.writes.map((w) => w.fields.values), [{ f0: 'Mine', f1: 'Judge' }]);
});

// #2933: a recovery's write is committing, a key is pressed on its cue, and the page reloads before
// anything can move the typing. The store then holds the recovered text, or, had the write been
// dropped, the text before it. The next visit keeps what was recovered and what was typed, either way.
const committing = async (practice) => {
  let answer;
  const h = harness({ start: () => STREAM, account: () => null, forget: () => {},
    recover: (_edit, _valid, writing) => { writing(fieldsOf(OPENER), fieldsOf(RECOVERED)); return new Promise(resolve => { answer = resolve; }); } }, practice);
  h.owed = { cueId: 'c1', bases: [fieldsOf(OPENER)], fields: fieldsOf(RECOVERED), commit: { stream: STREAM, revision: 1 } };
  const stop = h.draft.listen(h.adapters);
  h.draft.recover();
  return { h, stop, hide: () => { for (const run of h.listeners.hide) run(true); }, answer: async settled => { answer(settled); await settle(); await settle(); } };
};

test('#2933: typing begun while a recovery commits is kept over a reload, with what was recovered', async () => {
  const { h, stop, hide } = await committing();
  h.draft.edit(OPENER, { label: 'Typed' });
  hide();
  const both = { ...fieldsOf(RECOVERED), label: 'Typed' };
  assert.deepEqual(recoveredCueFields(h.owed, undefined, cueFieldsKey(RECOVERED)), both, 'the recovery landed');
  assert.deepEqual(recoveredCueFields(h.owed, undefined, cueFieldsKey(OPENER)), both, 'the recovery was dropped');
  assert.equal(recoveredCueFields(h.owed, undefined, cueFieldsKey({ ...RECOVERED, label: 'Elsewhere' })), null, 'never over a third text');
  hide();
  assert.deepEqual(h.owed.recovering, fieldsOf(RECOVERED), 'a second hide before the answer keeps it');
  stop();
});

test('#2933: the same field typed again wins over the recovered one', async () => {
  const { h, stop, hide } = await committing();
  h.draft.edit(OPENER, { values: { f0: 'Newer' } });
  hide();
  for (const stored of [OPENER, RECOVERED]) assert.equal(recoveredCueFields(h.owed, undefined, cueFieldsKey(stored)).values.f0, 'Newer');
  stop();
});

test('#2933: typing that ends where it began still keeps what was recovered', async () => {
  const { h, stop, hide } = await committing();
  h.draft.edit(OPENER, { label: 'x' });
  h.draft.edit(OPENER, { label: OPENER.label });
  hide();
  assert.deepEqual(recoveredCueFields(h.owed, undefined, cueFieldsKey(OPENER)), fieldsOf(RECOVERED), 'the recovery was dropped');
  assert.equal(recoveredCueFields(h.owed, undefined, cueFieldsKey(RECOVERED)), null, 'the recovery landed: nothing to write');
  stop();
});

test('#2933: a committed save of the typing decides as before', async () => {
  const { h, stop, hide } = await committing();
  h.draft.edit(OPENER, { label: 'Typed' });
  hide();
  const saved = { ...OPENER, label: 'Typed' };
  const prior = { cueId: 'c1', revision: 1, text: fieldsOf(saved), submitted: fieldsOf(saved) };
  assert.equal(recoveredCueFields(h.owed, prior, cueFieldsKey(saved)), null);
  assert.equal(recoveredCueFields(h.owed, prior, cueFieldsKey(RECOVERED)), null);
  stop();
});

test('#2933: once the typing has moved to the recovered text, the record names that text alone', async () => {
  const { h, stop, hide, answer } = await committing();
  h.draft.edit(OPENER, { label: 'Typed' });
  hide();
  h.draft.rebased(OPENER, RECOVERED);
  assert.equal(h.owed.recovering, undefined);
  assert.deepEqual(h.owed.bases, [fieldsOf(RECOVERED)]);
  await answer(true);
  stop();
});

for (const settled of [true, false]) {
  test(`#2933: typing begun after a recovery was answered (${settled}) names no recovery`, async () => {
    const { h, stop, hide, answer } = await committing();
    await answer(settled);
    // The cue is back at the text the recovery had found: an undo, or a write that was dropped.
    h.draft.edit(OPENER, { label: 'Typed' });
    hide();
    assert.equal(h.owed.fields.label, 'Typed');
    assert.equal(h.owed.recovering, undefined);
    stop();
  });
}

test('#2933: typing in another cue, or begun on another text, names no recovery', async () => {
  for (const cue of [CLOSER, { ...OPENER, label: 'Elsewhere' }]) {
    const { h, stop, hide } = await committing();
    h.draft.edit(cue, { note: 'Typed' });
    hide();
    assert.equal(h.owed.recovering, undefined);
    stop();
  }
});

test('#2933: a practice page compares and records the texts the store holds, not the practised ones', async () => {
  const practised = { ...OPENER, values: { ...OPENER.values, f1: 'Practised' } };
  const { h, stop, hide } = await committing({
    typed: () => {},
    toSave: (_cueId, typed) => ({ ...typed, values: { ...typed.values, f1: OPENER.values.f1 } }),
    stored: (_cueId, base) => ({ ...base, values: { ...base.values, f1: OPENER.values.f1 } }),
  });
  h.draft.edit(practised, { label: 'Typed' });
  hide();
  assert.deepEqual(h.owed.recovering, fieldsOf(RECOVERED));
  assert.deepEqual(recoveredCueFields(h.owed, undefined, cueFieldsKey(RECOVERED)), { ...fieldsOf(RECOVERED), label: 'Typed' });
  stop();
});

test('what is typed is stored only once the save before is answered, which a flush alone does not say', async () => {
  const h = harness();
  type(h, OPENER, 'f0', 'Bo');
  void h.draft.flush();
  assert.equal(await h.draft.flush(), true, 'nothing left to hand over');
  let stored = false;
  void h.draft.stored('c1').then(() => { stored = true; });
  await h.draft.stored('c2');
  await settle();
  assert.equal(stored, false);
  h.records.set('c1', { ...OPENER, values: { ...OPENER.values, f0: 'Bo' } });
  h.writes[0].answer(true);
  await settle();
  assert.equal(stored, true);
});

test('a row chosen on the dashboard goes over what is typed in its fields, and the rest of the typing stays', () => {
  const h = harness();
  h.draft.listen(h.adapters);
  h.draft.edit(OPENER, { values: { f0: 'Typed', f1: '7' } });
  for (const run of h.listeners.hide) run(true);
  const from = h.records.get('c1'), to = { ...from, values: { ...from.values, f1: '90' } };
  h.records.set('c1', to);
  h.draft.pressed({ cueId: 'c1', values: { f1: '90' }, was: { f1: 'Host' }, over: true }, from, to);
  assert.deepEqual(h.session.draft.get().values, { f0: 'Typed', f1: '90' });
  assert.deepEqual(h.owed.fields.values, { f0: 'Typed', f1: '90' }, 'also over a reload');
});
